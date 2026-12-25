import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { V1AttendanceSource, V1AttendanceStatus, V1ScheduleState, V1ScheduleType, V1ScheduleVisibility } from '@prisma/client';
import type { Prisma } from '@prisma/client';
import type { V1AuthUser } from '../auth/v1-auth-user';
import { placeColumnsFromFields, toPlaceView } from '../places/place-snapshot';
import { PrismaService } from '../prisma/prisma.service';
import { enqueueAutoRsvpReminder } from '../team-schedules/schedule-auto-reminders';
import { enqueueScheduleChangedNotice, enqueueScheduleNotice, isPlaceChanged, INTERNAL_MATCH_CANCEL_REASON } from '../team-schedules/team-schedules.service';
import type {
  CreateInternalMatchDto,
  FormInternalMatchDto,
  InternalMatchListQueryDto,
  InternalMatchPreviewDto,
  InternalMatchSideInputDto,
  OpenInternalMatchVoteDto,
  RecordInternalMatchResultDto,
  UpdateInternalMatchVoteDto,
  UpdateInternalMatchPlaceDto,
} from './dto/team-internal-match.dto';
import { balanceTeams } from './team-balance';

type Tx = Prisma.TransactionClient;
type Viewer = { role: 'owner' | 'manager' | 'member' };

const sideName = (sideNumber: number) => `${sideNumber}팀`;

/** 참석 투표로 연 자체전이 팀 일정에 올라갈 때의 제목·길이. 일정 종류는 이벤트로 둔다(자체전과는 scheduleId 로 묶인다). */
const VOTE_SCHEDULE_TITLE = '팀 내 경기';
const VOTE_SCHEDULE_DURATION_MS = 2 * 60 * 60 * 1000;
/** 운영진이 편성하며 남기는 참석은 대신 정한 응답이다 — 자기 자신만 본인 응답으로 남는다. */
const answerSource = (actor: V1AuthUser, userId: string) => (userId === actor.id ? V1AttendanceSource.SELF : V1AttendanceSource.MANAGER);
const isDirectMatch = (match: { createdAt: Date; formedAt: Date | null }) => match.formedAt?.getTime() === match.createdAt.getTime();

/**
 * 팀 내 경기(자체전). 읽기는 그 팀의 활성 팀원만, 쓰기(만들기·결과·삭제)는 팀장·매니저만.
 * 팀원이 아니면 목록·상세 모두 403 이다 — 화면에서 숨기는 것만으로는 주소로 열 수 있어서 서버가 막는다.
 */
@Injectable()
export class TeamInternalMatchesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(user: V1AuthUser, teamId: string, query: InternalMatchListQueryDto) {
    await this.requireMember(this.prisma, user, teamId);
    const rows = await this.prisma.v1TeamInternalMatch.findMany({
      where: { teamId },
      orderBy: [{ playedAt: 'desc' }, { id: 'desc' }],
      take: (query.limit ?? 20) + 1,
      include: { sides: { orderBy: { sideNumber: 'asc' } }, players: { select: { userId: true, sideId: true } }, schedule: true },
    });
    const limit = query.limit ?? 20;
    return {
      items: await Promise.all(rows.slice(0, limit).map(async (row) => {
        const mine = row.players.find((player) => player.userId === user.id);
        return {
          id: row.id,
          playedAt: row.playedAt,
          status: row.formedAt === null ? ('voting' as const) : ('formed' as const),
          scheduleId: row.scheduleId,
          place: toPlaceView(row.schedule ?? row),
          resultRecorded: row.resultRecordedAt !== null,
          sides: row.sides.map((side) => ({
            sideNumber: side.sideNumber,
            name: side.name,
            score: side.score,
            playerCount: row.players.filter((player) => player.sideId === side.id).length,
          })),
          viewerSideNumber: row.sides.find((side) => side.id === mine?.sideId)?.sideNumber ?? null,
          /** 투표 중인 경기만 — 달력 카드가 숫자와 내 응답을 그린다(명단은 상세에서 팀장·매니저에게만). */
          vote: row.formedAt === null && row.scheduleId !== null ? await this.readVote(this.prisma, teamId, row.scheduleId, user.id, false) : null,
        };
      })),
      hasMore: rows.length > limit,
    };
  }

  async detail(user: V1AuthUser, teamId: string, matchId: string) {
    const viewer = await this.requireMember(this.prisma, user, teamId);
    return this.readDetail(this.prisma, teamId, matchId, user.id, viewer);
  }

  async preview(user: V1AuthUser, teamId: string, dto: InternalMatchPreviewDto) {
    this.assertActiveAccount(user);
    await this.requireManager(this.prisma, user, teamId);
    if (dto.userIds.length < dto.teamCount) {
      throw new UnprocessableEntityException({ code: 'INTERNAL_MATCH_TOO_FEW_PLAYERS', message: '팀 수보다 선수가 적어요' });
    }
    const members = await this.loadMembers(this.prisma, teamId, dto.userIds);
    const candidates = await this.loadCandidates(this.prisma, teamId, dto.userIds);
    const sides = balanceTeams(candidates, dto.teamCount, dto.seed ?? 0);
    return {
      seed: dto.seed ?? 0,
      sides: sides.map((ids, index) => ({
        sideNumber: index + 1,
        name: sideName(index + 1),
        players: ids.map((id) => ({ userId: id, name: members.get(id) ?? '팀원' })),
      })),
    };
  }

  async create(user: V1AuthUser, teamId: string, dto: CreateInternalMatchDto) {
    this.assertActiveAccount(user);
    const allIds = dto.sides.flatMap((side) => side.userIds);
    if (new Set(allIds).size !== allIds.length) {
      throw new UnprocessableEntityException({ code: 'INTERNAL_MATCH_DUPLICATE_PLAYER', message: '한 선수가 두 팀에 들어갈 수 없어요' });
    }
    const matchId = await this.prisma.$transaction(async (tx) => {
      await this.requireManager(tx, user, teamId);
      await this.loadMembers(tx, teamId, allIds);
      // 바로 짠 경기도 팀 일정에 올린다. 편성이 끝났으니 응답은 받지 않고(마감 = 지금), 뛰는 팀원은 참석으로 남긴다.
      const now = new Date();
      const startAt = new Date(dto.playedAt);
      const endAt = new Date(startAt.getTime() + VOTE_SCHEDULE_DURATION_MS);
      const place = placeColumnsFromFields(dto);
      const schedule = await tx.v1TeamSchedule.create({
        data: {
          teamId,
          title: VOTE_SCHEDULE_TITLE,
          type: V1ScheduleType.EVENT,
          startAt,
          endAt,
          timezone: 'Asia/Seoul',
          rsvpDeadlineAt: startAt < now ? startAt : now,
          visibility: V1ScheduleVisibility.TEAM,
          state: V1ScheduleState.SCHEDULED,
          version: 0,
          ...place,
        },
      });
      await tx.v1ScheduleAttendance.createMany({
        data: allIds.map((userId) => ({ scheduleId: schedule.id, userId, status: V1AttendanceStatus.GOING, source: answerSource(user, userId) })),
      });
      const match = await tx.v1TeamInternalMatch.create({
        // 만드는 순간이 곧 편성 확정이다 — createdAt 과 formedAt 이 같으면 투표 없이 만든 경기다(isDirectMatch).
        data: { teamId, createdByUserId: user.id, playedAt: startAt, scheduleId: schedule.id, createdAt: now, formedAt: now, ...place },
      });
      await this.writeSides(tx, match.id, dto.sides);
      // 이미 끝난 경기를 기록하려고 만든 것이면 알리지 않는다.
      if (endAt > now) await enqueueScheduleNotice(tx, 'created', schedule.id, user.id, { internalMatchId: match.id });
      return match.id;
    });
    return this.readDetail(this.prisma, teamId, matchId, user.id, { role: 'manager' });
  }

  /**
   * 참석 투표 열기 — 팀 일정(이벤트)을 함께 만들어 참석 응답·마감·알림을 그 일정에 맡긴다.
   * 알림(새 일정)과 마감 3시간 전 자동 리마인더는 훈련·이벤트 일정과 같은 경로로 같은 트랜잭션에 예약한다.
   */
  async openVote(user: V1AuthUser, teamId: string, dto: OpenInternalMatchVoteDto) {
    this.assertActiveAccount(user);
    const startAt = new Date(dto.playedAt);
    const deadlineAt = new Date(dto.rsvpDeadlineAt);
    if (deadlineAt.getTime() >= startAt.getTime()) {
      throw new UnprocessableEntityException({ code: 'INTERNAL_MATCH_DEADLINE_AFTER_START', message: '응답 마감은 경기 시작보다 앞이어야 해요' });
    }
    if (deadlineAt.getTime() <= Date.now()) {
      throw new UnprocessableEntityException({ code: 'INTERNAL_MATCH_DEADLINE_PASSED', message: '응답 마감이 이미 지났어요' });
    }
    const matchId = await this.prisma.$transaction(async (tx) => {
      await this.requireManager(tx, user, teamId);
      const schedule = await tx.v1TeamSchedule.create({
        data: {
          teamId,
          title: VOTE_SCHEDULE_TITLE,
          type: V1ScheduleType.EVENT,
          startAt,
          endAt: new Date(startAt.getTime() + VOTE_SCHEDULE_DURATION_MS),
          timezone: 'Asia/Seoul',
          rsvpDeadlineAt: deadlineAt,
          visibility: V1ScheduleVisibility.TEAM,
          state: V1ScheduleState.SCHEDULED,
          version: 0,
          ...placeColumnsFromFields(dto),
        },
      });
      const match = await tx.v1TeamInternalMatch.create({
        data: { teamId, createdByUserId: user.id, playedAt: startAt, scheduleId: schedule.id, formedAt: null },
      });
      await enqueueScheduleNotice(tx, 'created', schedule.id, user.id);
      await enqueueAutoRsvpReminder(tx, schedule.id, deadlineAt);
      return match.id;
    });
    return this.readDetail(this.prisma, teamId, matchId, user.id, { role: 'manager' });
  }

  /**
   * 투표 중인 경기의 시작 시각·응답 마감 고치기. 같은 일정 행을 고치므로 팀원이 이미 낸 응답은 그대로 남고,
   * 시각·마감·장소가 바뀌면 일정 수정과 같은 「일정이 바뀌었어요」 알림이 한 번 나간다(연달아 고치면 한 건으로 합친다).
   * 마감 3시간 전 자동 리마인더는 바뀐 마감 기준으로 다시 예약한다.
   */
  async updateVote(user: V1AuthUser, teamId: string, matchId: string, dto: UpdateInternalMatchVoteDto) {
    this.assertActiveAccount(user);
    const place = placeColumnsFromFields(dto);
    if (dto.playedAt === undefined && dto.rsvpDeadlineAt === undefined && place === undefined) {
      throw new UnprocessableEntityException({ code: 'INTERNAL_MATCH_NOTHING_TO_UPDATE', message: '바꿀 시작 시각, 응답 마감, 장소 중 하나를 보내 주세요' });
    }
    await this.prisma.$transaction(async (tx) => {
      await this.requireManager(tx, user, teamId);
      await tx.$queryRaw`SELECT id FROM "v1_team_internal_matches" WHERE id = ${matchId} FOR UPDATE`;
      const match = await this.findMatch(tx, teamId, matchId);
      if (match.scheduleId === null || match.formedAt !== null) {
        throw new ConflictException({ code: 'INTERNAL_MATCH_NOT_VOTING', message: '참석 투표 중인 경기만 고칠 수 있어요' });
      }
      await tx.$queryRaw`SELECT id FROM "v1_team_schedules" WHERE id = ${match.scheduleId} FOR UPDATE`;
      const schedule = await tx.v1TeamSchedule.findUnique({ where: { id: match.scheduleId } });
      if (schedule === null || schedule.state !== V1ScheduleState.SCHEDULED) {
        throw new ConflictException({ code: 'INTERNAL_MATCH_NOT_VOTING', message: '참석 투표 중인 경기만 고칠 수 있어요' });
      }

      const nextStartAt = dto.playedAt === undefined ? schedule.startAt : new Date(dto.playedAt);
      const nextDeadlineAt = dto.rsvpDeadlineAt === undefined ? schedule.rsvpDeadlineAt : new Date(dto.rsvpDeadlineAt);
      if (nextStartAt.getTime() <= Date.now()) {
        throw new UnprocessableEntityException({ code: 'INTERNAL_MATCH_START_PASSED', message: '경기 시작이 이미 지났어요' });
      }
      if (nextDeadlineAt === null || nextDeadlineAt.getTime() >= nextStartAt.getTime()) {
        throw new UnprocessableEntityException({ code: 'INTERNAL_MATCH_DEADLINE_AFTER_START', message: '응답 마감은 경기 시작보다 앞이어야 해요' });
      }
      // 마감을 새로 정하는 경우에만 미래여야 한다 — 이미 지난 마감 그대로 시작 시각만 늦추는 수정은 막지 않는다.
      if (dto.rsvpDeadlineAt !== undefined && nextDeadlineAt.getTime() <= Date.now()) {
        throw new UnprocessableEntityException({ code: 'INTERNAL_MATCH_DEADLINE_PASSED', message: '응답 마감이 이미 지났어요' });
      }

      const nextEndAt = new Date(nextStartAt.getTime() + VOTE_SCHEDULE_DURATION_MS);
      const changed =
        nextStartAt.getTime() !== schedule.startAt.getTime() || nextDeadlineAt.getTime() !== schedule.rsvpDeadlineAt?.getTime();
      // 장소만 바꿔도 알린다 — 팀원이 옛 장소로 가지 않게.
      const placeChanged = isPlaceChanged(schedule, place);
      if (!changed) {
        if (place) await tx.v1TeamSchedule.update({ where: { id: schedule.id }, data: { ...place, version: schedule.version + 1 } });
        if (placeChanged) {
          const times = { startAt: schedule.startAt, endAt: schedule.endAt, rsvpDeadlineAt: schedule.rsvpDeadlineAt };
          await enqueueScheduleChangedNotice(tx, {
            scheduleId: schedule.id, actorUserId: user.id, version: schedule.version + 1, previous: times, next: times, placeChanged,
          });
        }
        return;
      }

      const nextVersion = schedule.version + 1;
      await tx.v1TeamSchedule.update({
        where: { id: schedule.id },
        data: { startAt: nextStartAt, endAt: nextEndAt, rsvpDeadlineAt: nextDeadlineAt, version: nextVersion, ...place },
      });
      await tx.v1TeamInternalMatch.update({ where: { id: match.id }, data: { playedAt: nextStartAt } });
      await enqueueAutoRsvpReminder(tx, schedule.id, nextDeadlineAt);
      await enqueueScheduleChangedNotice(tx, {
        scheduleId: schedule.id,
        actorUserId: user.id,
        version: nextVersion,
        previous: { startAt: schedule.startAt, endAt: schedule.endAt, rsvpDeadlineAt: schedule.rsvpDeadlineAt },
        next: { startAt: nextStartAt, endAt: nextEndAt, rsvpDeadlineAt: nextDeadlineAt },
        placeChanged,
      });
    });
    return this.readDetail(this.prisma, teamId, matchId, user.id, { role: 'manager' });
  }

  /**
   * 마감하고 팀 짜기 — 투표 중인 경기의 편성을 확정한다. 마감 전에도 할 수 있고, 확정하면 투표는 닫힌다(이후 응답은 받지 않는다).
   * 불참한 팀원은 넣을 수 없다. 참석으로 답하지 않은 팀원(미응답·미정)을 넣으면 그 팀원은 참석으로 함께 기록한다 —
   * 일정의 「대신 표시」와 같은 규칙이라 참석 현황과 편성 인원이 어긋나지 않는다.
   */
  async updatePlace(user: V1AuthUser, teamId: string, matchId: string, dto: UpdateInternalMatchPlaceDto) {
    this.assertActiveAccount(user);
    const place = placeColumnsFromFields(dto);
    if (place === undefined) {
      throw new UnprocessableEntityException({ code: 'INTERNAL_MATCH_NOTHING_TO_UPDATE', message: '바꿀 장소를 보내 주세요' });
    }
    return this.prisma.$transaction(async (tx) => {
      const viewer = await this.requireManager(tx, user, teamId);
      await tx.$queryRaw`SELECT id FROM "v1_team_internal_matches" WHERE id = ${matchId} FOR UPDATE`;
      const match = await this.findMatch(tx, teamId, matchId);
      if (match.formedAt === null) {
        throw new ConflictException({ code: 'INTERNAL_MATCH_NOT_FORMED', message: '팀을 짠 경기만 여기서 장소를 고칠 수 있어요' });
      }
      // 투표로 연 경기의 장소는 연결된 일정이 가진다.
      if (match.scheduleId === null) await tx.v1TeamInternalMatch.update({ where: { id: match.id }, data: place });
      else {
        await tx.$queryRaw`SELECT id FROM "v1_team_schedules" WHERE id = ${match.scheduleId} FOR UPDATE`;
        const previous = await tx.v1TeamSchedule.findUniqueOrThrow({ where: { id: match.scheduleId } });
        const updated = await tx.v1TeamSchedule.update({ where: { id: previous.id }, data: { ...place, version: { increment: 1 } } });
        if (isPlaceChanged(previous, place)) {
          const times = { startAt: previous.startAt, endAt: previous.endAt, rsvpDeadlineAt: previous.rsvpDeadlineAt };
          await enqueueScheduleChangedNotice(tx, {
            scheduleId: previous.id, actorUserId: user.id, version: updated.version, previous: times, next: times, placeChanged: true,
          });
        }
      }
      return this.readDetail(tx, teamId, match.id, user.id, viewer);
    });
  }

  async form(user: V1AuthUser, teamId: string, matchId: string, dto: FormInternalMatchDto) {
    this.assertActiveAccount(user);
    const allIds = dto.sides.flatMap((side) => side.userIds);
    if (new Set(allIds).size !== allIds.length) {
      throw new UnprocessableEntityException({ code: 'INTERNAL_MATCH_DUPLICATE_PLAYER', message: '한 선수가 두 팀에 들어갈 수 없어요' });
    }
    await this.prisma.$transaction(async (tx) => {
      await this.requireManager(tx, user, teamId);
      // 같은 경기를 두 운영진이 동시에 확정하면 편성이 겹쳐 쌓인다 — 경기 행을 잠가 한 명씩 처리한다.
      await tx.$queryRaw`SELECT id FROM "v1_team_internal_matches" WHERE id = ${matchId} FOR UPDATE`;
      const match = await this.findMatch(tx, teamId, matchId);
      if (match.scheduleId === null || match.formedAt !== null) {
        throw new ConflictException({ code: 'INTERNAL_MATCH_NOT_VOTING', message: '참석 투표 중인 경기만 마감할 수 있어요' });
      }
      await this.loadMembers(tx, teamId, allIds);

      const rows = await tx.v1ScheduleAttendance.findMany({ where: { scheduleId: match.scheduleId, userId: { in: allIds } } });
      if (rows.some((row) => row.status === V1AttendanceStatus.NOT_GOING)) {
        throw new UnprocessableEntityException({ code: 'INTERNAL_MATCH_PLAYER_NOT_GOING', message: '불참한 팀원은 팀에 넣을 수 없어요' });
      }
      const going = new Set(rows.filter((row) => row.status === V1AttendanceStatus.GOING).map((row) => row.userId));
      const answered = new Map(rows.map((row) => [row.userId, row.status]));
      for (const userId of allIds) {
        if (going.has(userId)) continue;
        if (answered.has(userId)) {
          await tx.v1ScheduleAttendance.update({
            where: { scheduleId_userId: { scheduleId: match.scheduleId, userId } },
            data: {
              status: V1AttendanceStatus.GOING,
              // 예전 '미정'은 미응답이라 운영진이 대신 정한 것으로 남긴다. 대기자는 본인이 답한 그대로 둔다.
              ...(answered.get(userId) === V1AttendanceStatus.MAYBE ? { source: answerSource(user, userId) } : {}),
              waitlistPosition: null,
              version: { increment: 1 },
            },
          });
        } else {
          await tx.v1ScheduleAttendance.create({ data: { scheduleId: match.scheduleId, userId, status: V1AttendanceStatus.GOING, source: answerSource(user, userId) } });
        }
      }

      await this.writeSides(tx, match.id, dto.sides);
      const now = new Date();
      await tx.v1TeamInternalMatch.update({ where: { id: match.id }, data: { formedAt: now } });
      // 투표 닫기: 마감 시각을 지금으로 당긴다(이미 지났으면 그대로). 일정의 응답 API 가 마감 뒤 응답을 거절하고,
      // 아직 안 간 자동 리마인더는 마감 시각이 달라져 워커가 건너뛴다.
      const schedule = await tx.v1TeamSchedule.findUnique({ where: { id: match.scheduleId }, select: { rsvpDeadlineAt: true } });
      if (schedule && (schedule.rsvpDeadlineAt === null || schedule.rsvpDeadlineAt.getTime() > now.getTime())) {
        await tx.v1TeamSchedule.update({ where: { id: match.scheduleId }, data: { rsvpDeadlineAt: now, version: { increment: 1 } } });
      }
    });
    return this.readDetail(this.prisma, teamId, matchId, user.id, { role: 'manager' });
  }

  /** 편성(1팀·2팀…과 팀원)을 쓴다. 배열 순서가 곧 팀 번호다. */
  private async writeSides(tx: Tx, matchId: string, sides: InternalMatchSideInputDto[]): Promise<void> {
    for (const [index, side] of sides.entries()) {
      const created = await tx.v1TeamInternalMatchSide.create({
        data: { matchId, sideNumber: index + 1, name: sideName(index + 1) },
      });
      await tx.v1TeamInternalMatchPlayer.createMany({
        data: side.userIds.map((userId) => ({ matchId, sideId: created.id, userId })),
      });
    }
  }

  async recordResult(user: V1AuthUser, teamId: string, matchId: string, dto: RecordInternalMatchResultDto) {
    this.assertActiveAccount(user);
    await this.prisma.$transaction(async (tx) => {
      await this.requireManager(tx, user, teamId);
      // 같은 경기의 결과를 두 운영진이 동시에 저장하면 득점(삭제 후 재생성)이 겹쳐 쌓인다 — 경기 행을 잠가 한 명씩 처리한다.
      await tx.$queryRaw`SELECT id FROM "v1_team_internal_matches" WHERE id = ${matchId} FOR UPDATE`;
      const match = await this.findMatch(tx, teamId, matchId);
      if (match.formedAt === null) {
        throw new ConflictException({ code: 'INTERNAL_MATCH_NOT_FORMED', message: '팀을 짠 뒤에 결과를 기록할 수 있어요' });
      }
      const sides = await tx.v1TeamInternalMatchSide.findMany({ where: { matchId }, orderBy: { sideNumber: 'asc' } });
      const players = await tx.v1TeamInternalMatchPlayer.findMany({ where: { matchId } });
      if (dto.scores.length !== sides.length) {
        throw new UnprocessableEntityException({ code: 'INTERNAL_MATCH_SCORE_COUNT', message: '팀 수와 점수 개수가 달라요' });
      }
      const goals = dto.goals ?? [];
      const goalsPerSide = new Map<number, number>();
      for (const goal of goals) {
        const side = sides[goal.sideNumber - 1];
        if (!side) throw new UnprocessableEntityException({ code: 'INTERNAL_MATCH_GOAL_SIDE', message: '없는 팀의 득점이에요' });
        const inSide = (userId: string) => players.some((player) => player.userId === userId && player.sideId === side.id);
        if (!inSide(goal.scorerUserId) || (goal.assistUserId != null && !inSide(goal.assistUserId))) {
          throw new UnprocessableEntityException({ code: 'INTERNAL_MATCH_GOAL_PLAYER', message: '득점·어시스트는 그 팀 선수만 고를 수 있어요' });
        }
        if (goal.assistUserId === goal.scorerUserId) {
          throw new UnprocessableEntityException({ code: 'INTERNAL_MATCH_GOAL_SELF_ASSIST', message: '득점자와 어시스트가 같을 수 없어요' });
        }
        goalsPerSide.set(goal.sideNumber, (goalsPerSide.get(goal.sideNumber) ?? 0) + 1);
      }
      for (const [sideNumber, count] of goalsPerSide) {
        if (count > dto.scores[sideNumber - 1]) {
          throw new UnprocessableEntityException({ code: 'INTERNAL_MATCH_GOAL_EXCEEDS_SCORE', message: `${sideNumber}팀 득점 기록이 점수보다 많아요` });
        }
      }
      for (const [index, side] of sides.entries()) {
        await tx.v1TeamInternalMatchSide.update({ where: { id: side.id }, data: { score: dto.scores[index] } });
      }
      await tx.v1TeamInternalMatchGoal.deleteMany({ where: { matchId } });
      await tx.v1TeamInternalMatchGoal.createMany({
        data: goals.map((goal, index) => ({
          matchId,
          sideId: sides[goal.sideNumber - 1].id,
          scorerUserId: goal.scorerUserId,
          assistUserId: goal.assistUserId ?? null,
          sortOrder: index,
        })),
      });
      await tx.v1TeamInternalMatch.update({
        where: { id: match.id },
        data: { resultRecordedAt: match.resultRecordedAt ?? new Date() },
      });
    });
    return this.readDetail(this.prisma, teamId, matchId, user.id, { role: 'manager' });
  }

  async remove(user: V1AuthUser, teamId: string, matchId: string) {
    this.assertActiveAccount(user);
    await this.prisma.$transaction(async (tx) => {
      await this.requireManager(tx, user, teamId);
      const match = await this.findMatch(tx, teamId, matchId);
      await tx.v1TeamInternalMatch.delete({ where: { id: matchId } });
      if (match.scheduleId !== null) {
        // 아직 열려 있는 일정은 지우지 않고 취소로 바꿔 팀원에게 취소 알림을 보낸다 — 일정 행을 바로 지우면
        // 이미 「새 일정」 알림을 받은 팀원에게 취소가 전해지지 않는다(워커는 CANCELLED 상태일 때만 보낸다).
        const cancelled = await tx.v1TeamSchedule.updateMany({
          where: { id: match.scheduleId, teamId, state: 'SCHEDULED', endAt: { gt: new Date() } },
          data: { state: 'CANCELLED', cancelReason: INTERNAL_MATCH_CANCEL_REASON, version: { increment: 1 } },
        });
        if (cancelled.count === 1) {
          await enqueueScheduleNotice(tx, 'cancelled', match.scheduleId, user.id);
        } else {
          // 이미 끝났거나 닫힌 일정은 알릴 사람이 없다 — 달력에 주인 없는 「팀 내 경기」가 남지 않게 함께 지운다.
          await tx.v1TeamSchedule.deleteMany({ where: { id: match.scheduleId, teamId } });
        }
      }
    });
    return { id: matchId, deleted: true };
  }

  private async readDetail(db: Tx | PrismaService, teamId: string, matchId: string, viewerUserId: string, viewer: Viewer) {
    const match = await db.v1TeamInternalMatch.findFirst({
      where: { id: matchId, teamId },
      include: {
        sides: { orderBy: { sideNumber: 'asc' } },
        players: true,
        goals: { orderBy: { sortOrder: 'asc' } },
        schedule: true,
      },
    });
    if (!match) throw new NotFoundException({ code: 'NOT_FOUND', message: '팀 내 경기를 찾을 수 없어요' });
    const names = await this.userNames(db, [...match.players.map((p) => p.userId)]);
    const name = (userId: string) => names.get(userId) ?? '팀원';
    return {
      id: match.id,
      teamId: match.teamId,
      playedAt: match.playedAt,
      status: match.formedAt === null ? ('voting' as const) : ('formed' as const),
      scheduleId: match.scheduleId,
      place: toPlaceView(match.schedule ?? match),
      /** 참석 투표로 연 경기만. 일반 팀원에게는 숫자와 내 응답만 내려가고 명단(attendees)은 팀장·매니저에게만 간다. */
      vote: match.scheduleId === null || isDirectMatch(match) ? null : await this.readVote(db, teamId, match.scheduleId, viewerUserId, viewer.role !== 'member'),
      resultRecorded: match.resultRecordedAt !== null,
      canManage: viewer.role !== 'member',
      sides: match.sides.map((side) => ({
        sideNumber: side.sideNumber,
        name: side.name,
        score: side.score,
        players: match.players
          .filter((player) => player.sideId === side.id)
          .map((player) => ({ userId: player.userId, name: name(player.userId), isMe: player.userId === viewerUserId })),
      })),
      goals: match.goals.map((goal) => ({
        sideNumber: match.sides.find((side) => side.id === goal.sideId)?.sideNumber ?? 0,
        scorer: { userId: goal.scorerUserId, name: name(goal.scorerUserId) },
        assist: goal.assistUserId ? { userId: goal.assistUserId, name: name(goal.assistUserId) } : null,
      })),
    };
  }

  /**
   * 참석 투표 현황. 집계는 이 팀의 활성 팀원 기준이다(탈퇴한 사람의 옛 응답은 세지 않는다).
   * 참석(GOING)·불참(NOT_GOING)만 응답으로 보고, 미정(MAYBE)·대기 등 나머지는 미응답으로 센다 — 시안이 두 버튼만 둔다.
   * 응답 시각은 내려주지 않는다.
   */
  private async readVote(db: Tx | PrismaService, teamId: string, scheduleId: string, viewerUserId: string, canManage: boolean) {
    const schedule = await db.v1TeamSchedule.findUnique({
      where: { id: scheduleId },
      select: { rsvpDeadlineAt: true, state: true, version: true },
    });
    if (!schedule) return null;
    const memberships = await db.v1TeamMembership.findMany({
      where: { teamId, status: 'active', user: { accountStatus: 'active' } },
      select: { userId: true },
    });
    const rows = await db.v1ScheduleAttendance.findMany({ where: { scheduleId }, select: { userId: true, status: true, version: true } });
    const statusByUser = new Map(rows.map((row) => [row.userId, row.status]));
    const answerOf = (userId: string): 'GOING' | 'NOT_GOING' | 'NO_RESPONSE' => {
      const status = statusByUser.get(userId);
      return status === V1AttendanceStatus.GOING ? 'GOING' : status === V1AttendanceStatus.NOT_GOING ? 'NOT_GOING' : 'NO_RESPONSE';
    };
    const answers = memberships.map((membership) => ({ userId: membership.userId, status: answerOf(membership.userId) }));
    const count = (status: 'GOING' | 'NOT_GOING' | 'NO_RESPONSE') => answers.filter((answer) => answer.status === status).length;

    let attendees: Array<{ userId: string; name: string; status: 'GOING' | 'NOT_GOING' | 'NO_RESPONSE' }> | null = null;
    if (canManage) {
      const names = await this.userNames(db, answers.map((answer) => answer.userId));
      attendees = answers
        .map((answer) => ({ ...answer, name: names.get(answer.userId) ?? '팀원' }))
        .sort((a, b) => a.name.localeCompare(b.name, 'ko'));
    }
    const deadlinePassed = schedule.rsvpDeadlineAt !== null && schedule.rsvpDeadlineAt.getTime() <= Date.now();
    return {
      scheduleId,
      rsvpDeadlineAt: schedule.rsvpDeadlineAt,
      /** 마감이 지났거나 팀을 짜서 닫혔거나 일정이 취소됐다 — 응답을 더 받지 않는다. */
      closed: deadlinePassed || schedule.state !== V1ScheduleState.SCHEDULED,
      counts: { going: count('GOING'), notGoing: count('NOT_GOING'), noResponse: count('NO_RESPONSE') },
      myStatus: statusByUser.has(viewerUserId) ? answerOf(viewerUserId) : null,
      /** 내 응답을 바꿀 때 보내는 expectedVersion(응답한 적 없으면 0). */
      myVersion: rows.find((row) => row.userId === viewerUserId)?.version ?? 0,
      attendees,
    };
  }

  private async findMatch(tx: Tx, teamId: string, matchId: string) {
    const match = await tx.v1TeamInternalMatch.findFirst({ where: { id: matchId, teamId } });
    if (!match) throw new NotFoundException({ code: 'NOT_FOUND', message: '팀 내 경기를 찾을 수 없어요' });
    return match;
  }

  private async requireMember(db: Tx | PrismaService, user: V1AuthUser, teamId: string): Promise<Viewer> {
    const team = await db.v1Team.findFirst({ where: { id: teamId, status: 'active', deletedAt: null }, select: { id: true } });
    if (!team) throw new NotFoundException({ code: 'NOT_FOUND', message: '팀을 찾을 수 없어요' });
    const membership = await db.v1TeamMembership.findFirst({
      where: { teamId, userId: user.id, status: 'active' },
      select: { role: true },
    });
    if (!membership) throw new ForbiddenException({ code: 'TEAM_MEMBER_ONLY', message: '팀원만 볼 수 있어요' });
    return { role: membership.role };
  }

  private async requireManager(db: Tx | PrismaService, user: V1AuthUser, teamId: string): Promise<Viewer> {
    const viewer = await this.requireMember(db, user, teamId);
    if (viewer.role === 'member') {
      throw new ForbiddenException({ code: 'TEAM_MANAGER_ONLY', message: '팀장과 매니저만 할 수 있어요' });
    }
    return viewer;
  }

  /** 전원이 이 팀의 활성 팀원이어야 한다. 이름 맵(userId → 이름)을 돌려준다. */
  private async loadMembers(db: Tx | PrismaService, teamId: string, userIds: string[]) {
    const memberships = await db.v1TeamMembership.findMany({
      where: { teamId, status: 'active', userId: { in: userIds } },
      select: { userId: true },
    });
    if (memberships.length !== new Set(userIds).size) {
      throw new BadRequestException({ code: 'INTERNAL_MATCH_NOT_TEAM_MEMBER', message: '이 팀의 팀원만 고를 수 있어요' });
    }
    return this.userNames(db, userIds);
  }

  private async userNames(db: Tx | PrismaService, userIds: string[]) {
    const profiles = await db.v1UserProfile.findMany({
      where: { userId: { in: userIds } },
      select: { userId: true, nickname: true, displayName: true },
    });
    return new Map(profiles.map((profile) => [profile.userId, profile.nickname ?? profile.displayName ?? '팀원']));
  }

  private async loadCandidates(db: Tx | PrismaService, teamId: string, userIds: string[]) {
    const team = await db.v1Team.findUniqueOrThrow({ where: { id: teamId }, select: { sportId: true } });
    const preferences = await db.v1UserSportPreference.findMany({
      where: { sportId: team.sportId, userId: { in: userIds } },
      select: { userId: true, preferredPosition: true, sportLevel: { select: { sortOrder: true } } },
    });
    const byUser = new Map(preferences.map((pref) => [pref.userId, pref]));
    return userIds.map((userId) => ({
      userId,
      level: byUser.get(userId)?.sportLevel?.sortOrder ?? null,
      position: byUser.get(userId)?.preferredPosition ?? null,
    }));
  }

  private assertActiveAccount(user: V1AuthUser): void {
    if (user.accountStatus !== 'active') {
      throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: '계정 상태 때문에 할 수 없어요' });
    }
  }
}
