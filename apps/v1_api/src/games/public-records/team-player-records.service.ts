import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, V1AttendanceStatus, V1ScheduleState, V1ScheduleVisibility } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { visibleTeamMatchScheduleWhere } from '../../team-schedules/team-schedules.service';
import { TeamPlayerRecordsQueryDto } from './dto/public-records-query.dto';
import {
  isParticipantPubliclyEligible,
  loadParticipantConsentEligibility,
  type ParticipantConsentEligibility,
} from './public-consent';
import { resolveParticipantProfileHref } from './participant-name-gating';
import { seasonBounds } from './public-team-records.service';
import {
  PUBLIC_OFFICIAL_TEAM_FACT_FILTER,
  PUBLIC_OFFICIAL_TEAM_FACT_JOINS,
  teamRecordCategoryFilterSql,
} from './team-record-public-sql';

export interface TeamPlayerRecordRow {
  readonly userId: string;
  readonly nickname: string | null;
  readonly profileImageUrl: string | null;
  readonly profileHref: string | null;
  readonly appearances: number;
  readonly goals: number;
  readonly assists: number;
  readonly yellowCards: number;
  readonly redCards: number;
}

export interface TeamPlayerRecordsResponse {
  readonly teamId: string;
  readonly players: readonly TeamPlayerRecordRow[];
  /** 기록은 있지만 공개 동의가 없어 목록에서 뺀 사람 수. 계정 없는 선수는 이름 하나를 한 사람으로 센다. */
  readonly hiddenPlayerCount: number;
  readonly attendance: readonly TeamAttendanceRow[];
  /** 참석은 했지만 공개 동의가 없어 `attendance` 에서 뺀 사람 수. */
  readonly hiddenAttendeeCount: number;
  /** 보는 사람이 이 팀의 활동 멤버일 때만. 아니면 `null`. */
  readonly member: TeamPlayerRecordsMember | null;
}

export interface TeamAttendanceRow {
  readonly userId: string;
  readonly nickname: string | null;
  readonly profileImageUrl: string | null;
  readonly profileHref: string;
  readonly count: number;
}

export interface TeamPlayerRecordsMember {
  readonly viewerUserId: string;
  /** 보는 사람의 경기 기록이 공개 동의가 없어 `players` 에서 빠졌는지. */
  readonly viewerRecordHidden: boolean;
  /** 보는 사람이 공개 동의가 없어 `attendance` 에 오르지 않는지. */
  readonly viewerAttendanceHidden: boolean;
}

type PublicProfile = { readonly nickname: string | null; readonly profileImageUrl: string | null };

type GameRecords = Pick<TeamPlayerRecordsResponse, 'players' | 'hiddenPlayerCount'> & { readonly hiddenUserIds: ReadonlySet<string> };

type Totals = { consent: ParticipantConsentEligibility; games: Set<string>; goals: number; assists: number; yellowCards: number; redCards: number };

/**
 * 팀 상세 기록 탭의 **선수 기록**(2026-12-05 사용자 확정 A안) — `GET /teams/:id/player-records`.
 *
 * 세는 경기는 팀 전적 요약(`PublicTeamRecordsService.fetchSummary`)과 같다: 이 팀의
 * `v1_team_record_facts` 중 현재 공식 리비전이고, 숨김·결과 비공개가 아니며, 비공개 대회가 아닌 것
 * (`team-record-public-sql.ts`). 구분·시즌 필터도 같은 SQL 을 쓴다 — 두 화면의 "14경기"가 갈리지 않게.
 *
 * 선수 숫자는 그 경기 공식 리비전의 결과 행(`V1GameResultParticipant`) 중 **이 팀 쪽**만 더한다.
 * 몰수 경기도 센다(정본 2026-11-09 — 기권 전 실제 개인 기록은 남긴다).
 *
 * 공개 동의는 대회·리그 득점 순위와 같은 규칙(`isParticipantPubliclyEligible`)이다. 동의 규칙에
 * 팀원 예외를 만들지 않았다(사용자 확정) — 동의하지 않은 사람은 목록에서 빼고 `hiddenPlayerCount` 로만 센다.
 *
 * **참석 기록**(`attendance`)은 고른 시즌의 끝난 팀 일정(취소·비공개 제외)에 '참석'으로 응답한 수이고 현재 활동
 * 멤버만 센다. 일정에는 대회·리그 구분이 없어 `type` 은 보지 않는다. 보는 사람 범위와 공개 동의는 득점·도움과
 * 같다(2026-12-25 사용자 확정 — 그 전에는 팀원에게만 줬다): 동의하지 않은 사람은 팀원에게도 빼고
 * `hiddenAttendeeCount` 로만 센다.
 *
 * 누가 볼 수 있는지(기록 탭의 명예의 전당·전체 순위가 이 API 를 쓴다): 팀이 기록을 끄면(`recordsVisible`) 그 팀
 * 활동 멤버만 본다(`403 TEAM_RECORDS_HIDDEN`, 팀 전적과 같다). 기록을 공개해도 멤버를 공개하지 않는
 * 팀(`membersVisible=false`)은 활동 멤버만 본다(`403 TEAM_MEMBERS_HIDDEN`, 2026-12-26) — 순위에 이름·사진이
 * 실려 사실상 명단이기 때문이다. 팀 전적(점수)은 이 설정을 따르지 않는다.
 */
@Injectable()
export class TeamPlayerRecordsService {
  constructor(private readonly prisma: PrismaService) {}

  async getPlayerRecords(
    viewerId: string | undefined,
    teamId: string,
    query: TeamPlayerRecordsQueryDto,
  ): Promise<TeamPlayerRecordsResponse> {
    const isMember = await this.assertCanView(viewerId, teamId);
    const { hiddenUserIds, ...records } = await this.fetchGameRecords(teamId, query);
    const { consentedUserIds, ...attendanceRecords } = await this.fetchAttendance(teamId, query.season);
    return {
      teamId,
      ...records,
      ...attendanceRecords,
      member:
        isMember && viewerId !== undefined
          ? {
              viewerUserId: viewerId,
              viewerRecordHidden: hiddenUserIds.has(viewerId),
              viewerAttendanceHidden: !consentedUserIds.has(viewerId),
            }
          : null,
    };
  }

  private async fetchGameRecords(teamId: string, query: TeamPlayerRecordsQueryDto): Promise<GameRecords> {
    const empty: GameRecords = { players: [], hiddenPlayerCount: 0, hiddenUserIds: new Set() };

    const facts = await this.fetchOfficialGames(teamId, query);
    if (facts.length === 0) return empty;

    const gameIds = facts.map((fact) => fact.gameId);
    const ownSides = await this.prisma.v1GameSide.findMany({
      where: { gameId: { in: gameIds }, teamId },
      select: { id: true, gameId: true },
    });
    if (ownSides.length === 0) return empty;

    const results = await this.prisma.v1GameResultParticipant.findMany({
      where: {
        resultRevisionId: { in: facts.map((fact) => fact.revisionId) },
        sideId: { in: ownSides.map((side) => side.id) },
      },
      select: {
        participantId: true,
        goals: true,
        assists: true,
        cards: true,
        resultRevision: { select: { officialAt: true, gameId: true } },
      },
    });
    const officialResults = results.filter((row) => row.resultRevision.officialAt !== null);
    if (officialResults.length === 0) return empty;

    const eligibility = await loadParticipantConsentEligibility(
      this.prisma,
      officialResults.map((row) => row.participantId),
    );

    const totalsByUserId = new Map<string, Totals>();
    const hiddenUserIds = new Set<string>();
    const hiddenUnlinkedParticipantIds = new Set<string>();
    for (const row of officialResults) {
      const consent = eligibility.get(row.participantId);
      if (consent === undefined || !isParticipantPubliclyEligible(consent)) {
        if (consent?.linkedUserId) hiddenUserIds.add(consent.linkedUserId);
        else hiddenUnlinkedParticipantIds.add(row.participantId);
        continue;
      }
      const userId = consent.linkedUserId as string;
      const totals = totalsByUserId.get(userId) ?? { consent, games: new Set<string>(), goals: 0, assists: 0, yellowCards: 0, redCards: 0 };
      const cards = countCards(row.cards);
      totals.games.add(row.resultRevision.gameId);
      totals.goals += row.goals;
      totals.assists += row.assists;
      totals.yellowCards += cards.yellow;
      totals.redCards += cards.red;
      totalsByUserId.set(userId, totals);
    }
    // 한 경기는 공개하고 다른 경기는 숨긴 사람(경기 단위 숨김)은 목록에 남아 있으므로 숨긴 사람으로 다시 세지 않는다.
    for (const userId of totalsByUserId.keys()) hiddenUserIds.delete(userId);

    const [profileByUserId, hiddenGuestNames] = await Promise.all([
      this.loadProfiles([...totalsByUserId.keys()]),
      this.loadGuestNames([...hiddenUnlinkedParticipantIds]),
    ]);

    const players = [...totalsByUserId.entries()].map(([userId, totals]) => ({
      userId,
      nickname: profileByUserId.get(userId)?.nickname ?? null,
      profileImageUrl: profileByUserId.get(userId)?.profileImageUrl ?? null,
      profileHref: resolveParticipantProfileHref(userId, totals.consent),
      appearances: totals.games.size,
      goals: totals.goals,
      assists: totals.assists,
      yellowCards: totals.yellowCards,
      redCards: totals.redCards,
    }));
    players.sort(
      (a, b) =>
        b.goals - a.goals ||
        a.appearances - b.appearances ||
        (a.nickname ?? '').localeCompare(b.nickname ?? '', 'ko'),
    );

    return { players, hiddenPlayerCount: hiddenUserIds.size + hiddenGuestNames.size, hiddenUserIds };
  }

  private async fetchAttendance(
    teamId: string,
    season: string | undefined,
  ): Promise<Pick<TeamPlayerRecordsResponse, 'attendance' | 'hiddenAttendeeCount'> & { readonly consentedUserIds: ReadonlySet<string> }> {
    const members = await this.prisma.v1TeamMembership.findMany({
      where: { teamId, status: 'active' },
      select: { userId: true },
    });
    const memberIds = members.map((member) => member.userId);
    const consents = await this.prisma.v1UserRecordConsent.findMany({
      where: { userId: { in: memberIds }, state: 'GRANTED' },
      select: { userId: true },
    });
    const consentedUserIds = new Set(consents.map((consent) => consent.userId));
    const range = seasonBounds(season);
    const counts = await this.prisma.v1ScheduleAttendance.groupBy({
      by: ['userId'],
      where: {
        status: V1AttendanceStatus.GOING,
        userId: { in: memberIds },
        schedule: {
          teamId,
          state: { not: V1ScheduleState.CANCELLED },
          visibility: { not: V1ScheduleVisibility.PRIVATE },
          endAt: { lt: new Date() },
          ...(range ? { startAt: range } : {}),
          // 일정 화면에서 감추는 경기(취소·삭제·보류)의 참석은 세지 않는다.
          AND: [await visibleTeamMatchScheduleWhere(this.prisma, [teamId])],
        },
      },
      _count: { _all: true },
    });
    const shown = counts.filter((row) => consentedUserIds.has(row.userId));
    const profiles = await this.loadProfiles(shown.map((row) => row.userId));
    const attendance = shown
      .map((row) => ({
        userId: row.userId,
        nickname: profiles.get(row.userId)?.nickname ?? null,
        profileImageUrl: profiles.get(row.userId)?.profileImageUrl ?? null,
        profileHref: `/users/${encodeURIComponent(row.userId)}`,
        count: row._count._all,
      }))
      .sort((a, b) => b.count - a.count || (a.nickname ?? '').localeCompare(b.nickname ?? '', 'ko'));
    return { attendance, hiddenAttendeeCount: counts.length - shown.length, consentedUserIds };
  }

  /** 볼 수 없으면 던지고, 보는 사람이 활동 멤버인지 돌려준다. */
  private async assertCanView(viewerId: string | undefined, teamId: string): Promise<boolean> {
    const team = await this.prisma.v1Team.findFirst({
      where: { id: teamId, status: 'active', deletedAt: null },
      select: { id: true, recordsVisible: true, membersVisible: true },
    });
    if (team === null) {
      throw new NotFoundException({ code: 'TEAM_NOT_FOUND', message: '팀을 찾을 수 없어요.' });
    }
    // 비로그인이면 멤버십을 찾지 않는다 — `userId: undefined` 조건은 Prisma 가 지워 아무 멤버나 맞는다.
    const membership =
      viewerId === undefined
        ? null
        : await this.prisma.v1TeamMembership.findFirst({
            where: { teamId, userId: viewerId, status: 'active' },
            select: { id: true },
          });
    if (membership === null && !team.recordsVisible) {
      throw new ForbiddenException({ code: 'TEAM_RECORDS_HIDDEN', message: '기록은 팀원에게만 공개돼요.' });
    }
    if (membership === null && !team.membersVisible) {
      throw new ForbiddenException({ code: 'TEAM_MEMBERS_HIDDEN', message: '명예의 전당은 팀원에게만 공개돼요.' });
    }
    return membership !== null;
  }

  private fetchOfficialGames(
    teamId: string,
    query: TeamPlayerRecordsQueryDto,
  ): Promise<{ readonly gameId: string; readonly revisionId: string }[]> {
    const seasonRange = seasonBounds(query.season);
    const seasonSql = seasonRange
      ? Prisma.sql`AND trf.played_at >= ${seasonRange.gte} AND trf.played_at < ${seasonRange.lt}`
      : Prisma.empty;
    return this.prisma.$queryRaw<{ readonly gameId: string; readonly revisionId: string }[]>(Prisma.sql`
      SELECT trf.game_id AS "gameId", trf.revision_id AS "revisionId"
      FROM v1_team_record_facts trf
      ${PUBLIC_OFFICIAL_TEAM_FACT_JOINS}
      WHERE trf.team_id = ${teamId}
      AND ${PUBLIC_OFFICIAL_TEAM_FACT_FILTER}
      ${seasonSql}
      ${teamRecordCategoryFilterSql(query.type)}
    `);
  }

  /** 대회 득점 순위와 같은 닉네임 규칙 — 탈퇴 회원은 `deleted_…` 식별자 대신 '탈퇴 회원'이고 사진은 주지 않는다. */
  private async loadProfiles(
    userIds: readonly string[],
  ): Promise<ReadonlyMap<string, PublicProfile>> {
    if (userIds.length === 0) return new Map();
    const users = await this.prisma.v1User.findMany({
      where: { id: { in: [...userIds] } },
      select: { id: true, profile: { select: { nickname: true, displayName: true, deletedAt: true, profileImageUrl: true } } },
    });
    return new Map(
      users.map(({ id, profile }): [string, PublicProfile] => {
        const deleted = profile !== null && profile.deletedAt !== null;
        const nickname = deleted ? (profile.displayName ?? profile.nickname) : profile?.nickname;
        return [id, { nickname: nickname ?? null, profileImageUrl: deleted ? null : (profile?.profileImageUrl ?? null) }];
      }),
    );
  }

  /** 계정 없는 선수는 경기마다 참가 행이 새로 생기므로, 숨긴 사람 수는 이름으로 묶어 센다. */
  private async loadGuestNames(participantIds: readonly string[]): Promise<ReadonlySet<string>> {
    if (participantIds.length === 0) return new Set();
    const participants = await this.prisma.v1GameParticipant.findMany({
      where: { id: { in: [...participantIds] } },
      select: { id: true, displayNameSnapshot: true },
    });
    const names = new Set(participants.map((participant) => participant.displayNameSnapshot.trim()));
    // 이름을 못 찾은 행도 한 사람으로 센다 — 빼면 숨긴 기록이 없는 것처럼 보인다.
    const found = new Set(participants.map((participant) => participant.id));
    for (const id of participantIds) if (!found.has(id)) names.add(`#${id}`);
    return names;
  }
}

/** 결과 행의 카드 JSON — 새 형식은 `events` 배열, 옛 형식은 `yellow`/`red` 숫자(`resolveResultCardEvents` 와 같은 우선순위). */
function countCards(raw: Prisma.JsonValue): { yellow: number; red: number } {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return { yellow: 0, red: 0 };
  const cards = raw as { yellow?: unknown; red?: unknown; events?: unknown };
  if (Array.isArray(cards.events)) {
    let yellow = 0;
    let red = 0;
    for (const event of cards.events) {
      const card = (event as { card?: unknown } | null)?.card;
      if (card === 'YELLOW') yellow += 1;
      else if (card === 'RED') red += 1;
    }
    return { yellow, red };
  }
  return {
    yellow: typeof cards.yellow === 'number' && cards.yellow > 0 ? cards.yellow : 0,
    red: typeof cards.red === 'number' && cards.red > 0 ? cards.red : 0,
  };
}
