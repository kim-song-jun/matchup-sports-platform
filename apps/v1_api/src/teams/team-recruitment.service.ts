import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { V1AuthUser } from '../auth/v1-auth-user';
import { isInPreferredRegion, PREFERRED_REGION_SELECT } from '../common/region/preferred-region';
import { PrismaService } from '../prisma/prisma.service';
import { tryNormalizeCompetitionSportCode } from '../tournaments/competition-config/competition-config.validator';
import { canonicalCompetitionConfigForSport } from '../tournaments/competition-config/lineup-size';
import { positionCodesForSport, positionOptionsForSport } from '../users/preferred-position';
import { RecruitingTeamsQueryDto, SaveTeamRecruitmentDto } from './dto/team-recruitment.dto';
import {
  compareRecruiting,
  effectiveClosedReason,
  isRecruitmentOpen,
  matchesPreferredPosition,
  nextStartedAt,
  normalizeRecruitmentMessage,
  normalizeRecruitmentPositions,
  parseCodeList,
  passesPositionFilter,
  recruitmentEndsAt,
  recruitmentLockReason,
  type RecruitingCandidate,
  type RecruitmentClosedReason,
  type RecruitmentLockReason,
} from './team-recruitment';
import { TeamsService } from './teams.service';

const POSITION_DEPS = { tryNormalize: tryNormalizeCompetitionSportCode, canonicalConfig: canonicalCompetitionConfigForSport };
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

const LOCK_MESSAGES: Record<RecruitmentLockReason, { code: string; message: string }> = {
  TEAM_FULL: { code: 'TEAM_FULL', message: '정원이 다 찬 팀은 모집을 켤 수 없어요. 정원을 늘리면 켤 수 있어요.' },
  JOIN_CLOSED: { code: 'JOIN_CLOSED', message: '가입 신청을 닫은 팀은 모집을 켤 수 없어요. 가입 신청을 열면 켤 수 있어요.' },
  TEAM_NOT_ACTIVE: { code: 'TEAM_NOT_ACTIVE', message: '지금은 모집을 켤 수 없는 팀이에요.' },
};

const MANAGED_TEAM_SELECT = {
  id: true,
  status: true,
  deletedAt: true,
  joinPolicy: true,
  memberCount: true,
  sport: { select: { code: true } },
  profile: { select: { memberGoalCount: true } },
  recruitment: true,
} satisfies Prisma.V1TeamSelect;

type ManagedTeam = Prisma.V1TeamGetPayload<{ select: typeof MANAGED_TEAM_SELECT }>;

/**
 * 팀원 모집(2026-12-07 기획) — 팀장·매니저가 켜고, 30일 뒤 끝나고, 정원이 차거나 가입을 닫으면 끝난다.
 * 끝남 처리·알림은 워커 스캔(jobs/team-recruitment)이 하고, 여기서는 켜기·고치기·연장·끄기와 모집 목록을 맡는다.
 */
@Injectable()
export class TeamRecruitmentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly teams: TeamsService,
  ) {}

  /** 운영 메뉴의 모집 설정 시트가 읽는 값. 꺼져 있어도 지난 포지션·문구를 채워 준다. */
  async getForManager(user: V1AuthUser, teamId: string) {
    await this.teams.assertManagerOrOwner(user, teamId);
    return this.managerView(await this.loadTeam(this.prisma, teamId), new Date());
  }

  async start(user: V1AuthUser, teamId: string, dto: SaveTeamRecruitmentDto) {
    const actorRole = await this.assertCanMutate(user, teamId);
    return this.prisma.$transaction(async (tx) => {
      const team = await this.lockTeam(tx, teamId);
      const now = new Date();
      const lock = recruitmentLockReason(team);
      if (lock) throw new ConflictException(LOCK_MESSAGES[lock]);
      if (isRecruitmentOpen(team.recruitment, team, now)) {
        throw new ConflictException({ code: 'RECRUITMENT_ALREADY_OPEN', message: '이미 모집 중이에요.' });
      }
      const content = this.validContent(team, dto);
      const data = {
        ...content,
        startedAt: nextStartedAt(team.recruitment, now),
        endsAt: recruitmentEndsAt(now),
        reminderSentAt: null,
        closedAt: null,
        closedReason: null,
      };
      const saved = await tx.v1TeamRecruitment.upsert({ where: { teamId }, update: data, create: { teamId, ...data } });
      await this.audit(tx, saved.id, 'closed', 'open', user.id, `recruitment_started_by_${actorRole}`);
      return this.managerView({ ...team, recruitment: saved }, now, tx);
    });
  }

  /** 모집 중인 포지션·문구만 고친다. 기간은 그대로다. */
  async update(user: V1AuthUser, teamId: string, dto: SaveTeamRecruitmentDto) {
    await this.assertCanMutate(user, teamId);
    return this.prisma.$transaction(async (tx) => {
      const team = await this.lockTeam(tx, teamId);
      const now = new Date();
      const current = this.requireOpen(team, now);
      const saved = await tx.v1TeamRecruitment.update({ where: { id: current.id }, data: this.validContent(team, dto) });
      return this.managerView({ ...team, recruitment: saved }, now, tx);
    });
  }

  /** 오늘부터 30일로 연장한다. 처음 켠 날은 그대로라 목록 순서가 바뀌지 않는다. */
  async extend(user: V1AuthUser, teamId: string) {
    const actorRole = await this.assertCanMutate(user, teamId);
    return this.prisma.$transaction(async (tx) => {
      const team = await this.lockTeam(tx, teamId);
      const now = new Date();
      const current = this.requireOpen(team, now);
      const saved = await tx.v1TeamRecruitment.update({
        where: { id: current.id },
        data: { endsAt: recruitmentEndsAt(now), reminderSentAt: null },
      });
      await this.audit(tx, saved.id, 'open', 'open', user.id, `recruitment_extended_by_${actorRole}`);
      return this.managerView({ ...team, recruitment: saved }, now, tx);
    });
  }

  /** 모집을 끝낸다. 이미 끝났으면 그대로 돌려준다(두 운영진이 동시에 눌러도 오류가 아니다). */
  async close(user: V1AuthUser, teamId: string) {
    const actorRole = await this.assertCanMutate(user, teamId);
    return this.prisma.$transaction(async (tx) => {
      const team = await this.lockTeam(tx, teamId);
      const now = new Date();
      const current = team.recruitment;
      if (!current || current.closedAt !== null) return this.managerView(team, now, tx);
      // 기간이 이미 지났거나 팀 사정으로 닫힌 모집은 그 이유를 남긴다 — 워커가 늦게 닫는 것과 같은 결과다.
      const reason: RecruitmentClosedReason = isRecruitmentOpen(current, team, now) ? 'manual' : effectiveClosedReason(current, team, now);
      const saved = await tx.v1TeamRecruitment.update({ where: { id: current.id }, data: { closedAt: now, closedReason: reason } });
      await this.audit(tx, saved.id, 'open', 'closed', user.id, `recruitment_closed_by_${actorRole}`);
      return this.managerView({ ...team, recruitment: saved }, now, tx);
    });
  }

  /**
   * 팀원 모집 중인 팀 목록(/teams 가로 줄·/teams/recruiting). 정원·가입 정책 판정과 정렬을 메모리에서 한다.
   * ponytail: 모집 중인 팀 전체를 한 번에 읽는다. 모집 행이 수천 개를 넘으면 SQL 정렬·커서로 바꾼다.
   */
  async listRecruiting(user: V1AuthUser | null, query: RecruitingTeamsQueryDto) {
    const now = new Date();
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 50);
    const positionFilter = parseCodeList(query.positions);
    const preferPositions = parseCodeList(query.preferPositions);
    const rows = await this.prisma.v1TeamRecruitment.findMany({
      where: {
        closedAt: null,
        endsAt: { gt: now, ...(query.deadline === 'within_7_days' ? { lte: new Date(now.getTime() + SEVEN_DAYS_MS) } : {}) },
        team: {
          status: 'active',
          deletedAt: null,
          joinPolicy: { not: 'closed' },
          ...(query.sportId ? { sportId: query.sportId } : {}),
          ...(query.regionId ? { region: { OR: [{ id: query.regionId }, { parentId: query.regionId }] } } : {}),
        },
      },
      select: {
        teamId: true,
        positions: true,
        message: true,
        startedAt: true,
        endsAt: true,
        closedAt: true,
        team: {
          select: {
            status: true,
            deletedAt: true,
            joinPolicy: true,
            memberCount: true,
            profile: { select: { memberGoalCount: true } },
            ...PREFERRED_REGION_SELECT,
          },
        },
      },
    });
    const candidates: RecruitingCandidate[] = rows
      .filter((row) => isRecruitmentOpen(row, row.team, now) && passesPositionFilter(row.positions, positionFilter))
      .map((row) => ({
        teamId: row.teamId,
        positions: row.positions,
        startedAt: row.startedAt,
        endsAt: row.endsAt,
        inPreferredRegion: isInPreferredRegion(row.team, query.preferRegionId),
      }))
      .sort(compareRecruiting(query.sort ?? 'my_position', preferPositions));

    const start = query.cursor ? candidates.findIndex((candidate) => candidate.teamId === query.cursor) + 1 || candidates.length : 0;
    const page = candidates.slice(start, start + limit);
    const hasNext = start + limit < candidates.length;
    const items = await this.teams.listItemsInOrder(user, page.map((candidate) => candidate.teamId));
    return {
      items: items.map((item) => ({
        ...item,
        recruitment: item.recruitment
          ? { ...item.recruitment, myPositionMatch: matchesPreferredPosition(item.recruitment.positions, preferPositions) }
          : null,
      })),
      pageInfo: { nextCursor: hasNext ? page.at(-1)?.teamId ?? null : null, hasNext, totalCount: candidates.length },
    };
  }

  private async assertCanMutate(user: V1AuthUser, teamId: string) {
    if (user.accountStatus !== 'active') {
      throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: 'Account cannot mutate teams' });
    }
    return this.teams.assertManagerOrOwner(user, teamId);
  }

  private async loadTeam(db: Prisma.TransactionClient | PrismaService, teamId: string): Promise<ManagedTeam> {
    const team = await db.v1Team.findUnique({ where: { id: teamId }, select: MANAGED_TEAM_SELECT });
    if (!team) throw new NotFoundException({ code: 'TEAM_NOT_FOUND', message: '팀을 찾을 수 없어요.' });
    return team;
  }

  /** 같은 팀의 모집 변경을 줄 세운다 — 두 운영진이 동시에 켜도 행이 하나만 남고, 승인·정원 변경과 겹쳐도 최신 정원으로 판정한다. */
  private async lockTeam(tx: Prisma.TransactionClient, teamId: string): Promise<ManagedTeam> {
    await tx.$queryRaw`SELECT id FROM v1_teams WHERE id = ${teamId} FOR UPDATE`;
    return this.loadTeam(tx, teamId);
  }

  private requireOpen(team: ManagedTeam, now: Date) {
    if (!isRecruitmentOpen(team.recruitment, team, now)) {
      throw new ConflictException({ code: 'RECRUITMENT_NOT_OPEN', message: '모집 중이 아니에요. 다시 시작해 주세요.' });
    }
    return team.recruitment as NonNullable<ManagedTeam['recruitment']>;
  }

  private validContent(team: ManagedTeam, dto: SaveTeamRecruitmentDto) {
    const positions = normalizeRecruitmentPositions(dto.positions, positionCodesForSport(team.sport.code, POSITION_DEPS));
    if (!positions.ok) throw validationError(positions.reason, 'positions');
    const message = normalizeRecruitmentMessage(dto.message);
    if (!message.ok) throw validationError(message.reason, 'message');
    return { positions: positions.value, message: message.value };
  }

  private async audit(tx: Prisma.TransactionClient, recruitmentId: string, from: string, to: string, actorUserId: string, reason: string) {
    await tx.v1StatusChangeLog.create({
      data: { targetType: 'team_recruitment', targetId: recruitmentId, fromStatus: from, toStatus: to, actorType: 'user', actorUserId, reason },
    });
  }

  private async managerView(team: ManagedTeam, now: Date, db: Prisma.TransactionClient | PrismaService = this.prisma) {
    const row = team.recruitment;
    const open = isRecruitmentOpen(row, team, now);
    const pendingJoinApplicationCount = await db.v1TeamJoinApplication.count({ where: { teamId: team.id, status: 'requested' } });
    return {
      teamId: team.id,
      status: open ? ('open' as const) : ('closed' as const),
      // 켤 수 없는 이유(정원 마감·가입 닫힘). 있으면 화면이 스위치를 잠그고 이유와 [팀 정보 수정]을 보여 준다.
      lockedReason: recruitmentLockReason(team),
      positions: row ? [...row.positions] : [],
      message: row?.message ?? null,
      startedAt: row?.startedAt.toISOString() ?? null,
      endsAt: row?.endsAt.toISOString() ?? null,
      closedAt: open || !row ? null : (row.closedAt ?? row.endsAt).toISOString(),
      closedReason: open || !row ? null : (row.closedReason as RecruitmentClosedReason | null) ?? effectiveClosedReason(row, team, now),
      positionOptions: positionOptionsForSport(team.sport.code, POSITION_DEPS),
      pendingJoinApplicationCount,
    };
  }
}

function validationError(message: string, field: string) {
  return new BadRequestException({ code: 'VALIDATION_FAILED', message, details: { field } });
}
