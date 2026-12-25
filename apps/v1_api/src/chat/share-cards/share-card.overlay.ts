import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { maskContactNumbers } from '../../common/public-text';
import { MatchParticipantTally, tallyParticipantsByMatch } from '../../matches/match-list-group';
import { PrismaService } from '../../prisma/prisma.service';
import { PUBLIC_PLAYER_CARD_USER_WHERE } from '../../profile/player-card-for-user';
import { friendlyTeamMatchWhere } from '../../team-matches/team-match-public-where';
import { ANSWERED_ATTENDANCE, answeredStatus } from '../../team-schedules/answered-attendance';
import { hiddenTeamMatchIds, SCHEDULE_OPERATOR_ROLES } from '../../team-schedules/schedule-visibility';
import { inviteLinkState } from '../../teams/team-invite-link-state';
import { recruitmentSummary } from '../../teams/team-recruitment';
import { publicTeamWhere } from '../../teams/team-public-where';
import { findPublicCompetitionDetails } from '../../tournaments/tournament-surface-lookup';
import {
  CONFIRMED_REGISTRATION_COUNT, FIXTURE_SELECT, fixtureOfficialScore, fixtureShareState, fixtureTitle, publicFixtureWhere,
  TOURNAMENT_SELECT, tournamentCapacity, tournamentRoute, tournamentShareState,
} from './share-card.competition';
import type { FixtureRow, TournamentRow } from './share-card.competition';
import { internalImageUrl, snapshotShareCardView, teamMatchShareRoute } from './share-card.snapshot';
import { matchShareState, openShareState, scheduleShareState, teamMatchShareState } from './share-card.state';
import { COLLAPSED_SHARE_STATES } from './share-card.types';
import type { ChatShareCardLive, ChatShareCardView, ChatShareKind, ChatShareLiveState, ChatShareRsvp, ChatShareViewerCode, StoredShareCard } from './share-card.types';

/** 읽을 카드와 그 카드가 놓인 방의 팀 id(팀 방이 아니면 null). 방 목록은 방마다 다른 팀 id 로 한 번에 묻는다. */
export type ShareCardEntry = { card: StoredShareCard | null; roomTeamId: string | null };

export type ShareCardOverlayContext = {
  viewerId: string;
  now: Date;
  /** 방 목록 미리보기·신고 스냅숏처럼 카드 본문이 아니라 「보이는가」만 필요할 때 — 인원·보는 사람 칩·모집·용병 쿼리를 건너뛴다. */
  lite?: boolean;
};

/** 읽는 방이 카드가 가리키는 일정의 팀 방이 아닐 때 카드에 남기는 제목. */
const REDACTED_SCHEDULE_TITLE = '팀 일정';
const UNAVAILABLE_TITLE: Record<Exclude<ChatShareKind, 'team_schedule'>, string> = {
  match: '볼 수 없는 매치',
  team_match: '볼 수 없는 팀 매치',
  team: '볼 수 없는 팀',
  team_invite: '볼 수 없는 초대',
  tournament: '볼 수 없는 대회',
  fixture: '볼 수 없는 경기',
  player_card: '볼 수 없는 선수 카드',
};
/** 볼 수 없는 카드가 가리키는 곳 — 대상을 드러내지 않는 종류별 목록 화면. `route` 는 응답에서 늘 문자열이라 열리는 링크를 받는 쪽이 null 을 따로 다루지 않는다. */
const UNAVAILABLE_ROUTE: Record<ChatShareKind, string> = {
  team_schedule: '/teams',
  match: '/matches',
  team_match: '/team-matches',
  team: '/teams',
  team_invite: '/teams',
  tournament: '/tournaments',
  fixture: '/tournaments',
  player_card: '/home',
};

/** 대회·리그 경기 일정을 `/team-matches/:id` 로 담아 보낸 옛 카드의 경로. */
const LEGACY_TEAM_MATCH_ROUTE = /^\/team-matches\/([^/?#]+)$/;

const MATCH_SELECT = {
  id: true, hostUserId: true, status: true, title: true, startAt: true, endAt: true, deadlineAt: true, proceedConfirmedAt: true,
  maxParticipants: true, placeName: true, imageUrl: true, sport: { select: { code: true } },
} satisfies Prisma.V1MatchSelect;

/** 보는 사람 본인의 참가·신청 한 줄씩(칩). 본문 카드에서만 읽는다. */
const matchViewerSelect = (viewerId: string) => ({
  participants: { where: { userId: viewerId }, take: 1, select: { status: true } },
  applications: { where: { applicantUserId: viewerId }, orderBy: { createdAt: 'desc' as const }, take: 1, select: { status: true } },
}) satisfies Prisma.V1MatchSelect;

const SCHEDULE_SELECT = {
  id: true, teamId: true, teamMatchId: true, visibility: true, state: true, startAt: true, endAt: true, rsvpDeadlineAt: true,
  guestRecruitment: { select: { state: true, slots: true, closesAt: true, visibility: true } },
} satisfies Prisma.V1TeamScheduleSelect;

/** 보는 사람 본인의 출석 한 줄(팀 방 참석 응답). 본문 카드에서만 읽는다. */
const scheduleViewerSelect = (viewerId: string) => ({
  attendance: { where: { userId: viewerId, ...ANSWERED_ATTENDANCE }, take: 1, select: { status: true, version: true, waitlistPosition: true } },
}) satisfies Prisma.V1TeamScheduleSelect;

const TEAM_MATCH_SELECT = {
  id: true, leagueId: true, tournamentId: true, status: true, title: true, startAt: true, endAt: true, deadlineAt: true,
  approvedApplicantTeamId: true, placeName: true, imageUrl: true, listImageUrl: true,
  game: { select: { state: true } }, sport: { select: { code: true } },
} satisfies Prisma.V1TeamMatchSelect;

const TEAM_SELECT = {
  id: true, name: true, status: true, deletedAt: true, joinPolicy: true, memberCount: true,
  sport: { select: { code: true } }, region: { select: { name: true } },
  profile: { select: { logoUrl: true, coverImageUrl: true, memberGoalCount: true } },
  recruitment: { select: { positions: true, ageGroups: true, gender: true, message: true, startedAt: true, endsAt: true, closedAt: true } },
} satisfies Prisma.V1TeamSelect;

type MatchRow = Prisma.V1MatchGetPayload<{ select: typeof MATCH_SELECT }>
  & Partial<Prisma.V1MatchGetPayload<{ select: ReturnType<typeof matchViewerSelect> }>>;
type ScheduleRow = Prisma.V1TeamScheduleGetPayload<{ select: typeof SCHEDULE_SELECT }>
  & Partial<Prisma.V1TeamScheduleGetPayload<{ select: ReturnType<typeof scheduleViewerSelect> }>>;
type TeamMatchRow = Prisma.V1TeamMatchGetPayload<{ select: typeof TEAM_MATCH_SELECT }>;
type TeamRow = Prisma.V1TeamGetPayload<{ select: typeof TEAM_SELECT }>;

const INVITE_SELECT = {
  id: true, teamId: true, expiresAt: true, revokedAt: true,
  team: { select: { name: true, status: true, deletedAt: true, profile: { select: { logoUrl: true } }, region: { select: { name: true } } } },
} satisfies Prisma.V1TeamInviteLinkSelect;

const PLAYER_SELECT = { id: true, profile: { select: { nickname: true, profileImageUrl: true } } } satisfies Prisma.V1UserSelect;

type InviteRow = Prisma.V1TeamInviteLinkGetPayload<{ select: typeof INVITE_SELECT }>;
type PlayerRow = Prisma.V1UserGetPayload<{ select: typeof PLAYER_SELECT }>;

/** `memberRoles`: 보는 사람의 활성 팀 역할(팀 id → role). 비공개 일정이 섞였거나 본문 카드일 때만 읽는다. */
type ScheduleLookup = { schedules: ReadonlyMap<string, ScheduleRow>; hiddenFromEveryone: ReadonlySet<string>; memberRoles: ReadonlyMap<string, string> };
type Lookups = {
  matches: ReadonlyMap<string, { row: MatchRow; tally: MatchParticipantTally | null }>;
  teamMatches: ReadonlyMap<string, TeamMatchRow>;
  teams: ReadonlyMap<string, TeamRow>;
  teamRoles: ReadonlyMap<string, string>;
  schedules: ScheduleLookup;
  tournaments: ReadonlyMap<string, TournamentRow>;
  fixtures: ReadonlyMap<string, FixtureRow>;
  invites: ReadonlyMap<string, InviteRow>;
  players: ReadonlyMap<string, PlayerRow>;
};

const toIso = (date: Date | null) => (date ? date.toISOString() : null);

function liveOf(state: ChatShareLiveState, parts: Partial<Omit<ChatShareCardLive, 'state' | 'collapsed'>> = {}): ChatShareCardLive {
  return {
    state,
    collapsed: COLLAPSED_SHARE_STATES.has(state),
    capacity: null,
    deadlineAt: null,
    score: null,
    recruitment: null,
    guest: null,
    extra: null,
    ...parts,
  };
}

/**
 * 저장된 카드 스냅숏에 읽을 때의 최신 상태를 덧입히고, 읽는 방·읽는 사람이 볼 수 있는 모습으로 내린다(메시지 목록·방 목록 미리보기·
 * 신고 스냅숏 공용). 페이지에 있는 종류마다 쿼리를 한 번씩 묶어 돌리므로 메시지 수와 무관하다 — 종류가 다 있어도 Prisma 호출은 13번이
 * 상한이다(개인 매치 2·일정 1·일정이 걸린 팀 살아 있음 1·숨겨진 팀 매치 1·팀 매치 1·팀 1·팀 칩 1·일정 팀의 내 역할 1·대회 1·경기 1·초대 1·선수 1).
 *
 * 규칙은 상세 화면과 같은 함수를 쓴다: 팀 매치는 `friendlyTeamMatchWhere`, 팀은 `publicTeamWhere`, 일정은 `hiddenTeamMatchIds`·
 * `SCHEDULE_OPERATOR_ROLES`, 대회는 `findPublicCompetitionDetails`, 경기는 `publicFixtureWhere`, 초대는 `inviteLinkState`, 선수 카드는
 * `PUBLIC_PLAYER_CARD_USER_WHERE`. 못 보는 카드는 존재를 드러내지 않는 `unavailable` 한 줄로 내린다.
 */
@Injectable()
export class ShareCardOverlay {
  constructor(private readonly prisma: PrismaService) {}

  async present(entries: ShareCardEntry[], ctx: ShareCardOverlayContext): Promise<(ChatShareCardView | null)[]> {
    const cards = entries.flatMap(({ card }) => (card ? [card] : []));
    if (cards.length === 0) return entries.map(() => null);
    const lookups = await this.lookup(cards, ctx);
    return entries.map(({ card, roomTeamId }) => (card ? this.view(card, roomTeamId, ctx, lookups) : null));
  }

  private async lookup(cards: StoredShareCard[], ctx: ShareCardOverlayContext): Promise<Lookups> {
    const ids = (kind: ChatShareKind) => [...new Set(cards.filter((card) => card.kind === kind).map((card) => card.targetId))];
    const legacyRouteIds = [...new Set(cards.flatMap((card) => {
      const id = card.kind === 'team_schedule' ? LEGACY_TEAM_MATCH_ROUTE.exec(card.route)?.[1] : undefined;
      return id === undefined ? [] : [id];
    }))];
    const teamCardIds = ids('team');
    const inviteIds = ids('team_invite');
    const [matches, teamMatches, teams, teamRoles, schedules, tournaments, fixtures, invites, players] = await Promise.all([
      this.matches(ids('match'), ctx),
      this.teamMatches([...new Set([...ids('team_match'), ...legacyRouteIds])]),
      this.teams(teamCardIds),
      this.teamRoles(teamCardIds, inviteIds, ctx),
      this.schedules(ids('team_schedule'), ctx),
      this.tournaments(ids('tournament'), ctx),
      this.fixtures(ids('fixture'), ctx),
      this.invites(inviteIds),
      this.players(ids('player_card')),
    ]);
    return { matches, teamMatches, teams, teamRoles, schedules, tournaments, fixtures, invites, players };
  }

  private async matches(ids: string[], ctx: ShareCardOverlayContext): Promise<Lookups['matches']> {
    if (ids.length === 0) return new Map();
    const [rows, counts] = await Promise.all([
      this.prisma.v1Match.findMany({
        where: { id: { in: ids }, deletedAt: null },
        select: ctx.lite ? MATCH_SELECT : { ...MATCH_SELECT, ...matchViewerSelect(ctx.viewerId) },
      }),
      ctx.lite
        ? Promise.resolve(null)
        : this.prisma.v1MatchParticipant.groupBy({ by: ['matchId', 'status', 'role'], where: { matchId: { in: ids } }, _count: { _all: true } }),
    ]);
    const tallies = counts ? tallyParticipantsByMatch(counts) : null;
    return new Map(rows.map((row) => [row.id, { row, tally: tallies ? (tallies.get(row.id) ?? { counted: 0, noShow: 0, hostCounted: false }) : null }]));
  }

  /**
   * 친선 팀 매치는 상세가 열리는 것만(`friendlyTeamMatchWhere`), 대회·리그 경기는 옛 일정 카드의 경로를 경기 상세로 바꾸는 데만 쓴다.
   * 한 쿼리에 담아 가려 읽으므로, 친선 행이 돌아왔다면 공개 조건을 통과한 것이다.
   */
  private async teamMatches(ids: string[]): Promise<Lookups['teamMatches']> {
    if (ids.length === 0) return new Map();
    const rows = await this.prisma.v1TeamMatch.findMany({
      where: {
        id: { in: ids },
        OR: [friendlyTeamMatchWhere(), { leagueId: { not: null } }, { tournamentId: { not: null } }],
      },
      select: TEAM_MATCH_SELECT,
    });
    return new Map(rows.map((row) => [row.id, row]));
  }

  private async teams(ids: string[]): Promise<Lookups['teams']> {
    if (ids.length === 0) return new Map();
    const rows = await this.prisma.v1Team.findMany({ where: { id: { in: ids }, ...publicTeamWhere({ includeDissolved: true }) }, select: TEAM_SELECT });
    return new Map(rows.map((row) => [row.id, row]));
  }

  /**
   * 읽는 사람의 팀 역할(「내 팀」·「이미 팀원」 칩). 팀·초대 카드가 있는 페이지에서만, 미리보기에서는 묻지 않는다.
   * 초대 카드의 팀은 링크 조회와 같이 도는 이 쿼리에서 알 수 없어 링크 행의 관계로 건다.
   */
  private async teamRoles(teamIds: string[], inviteIds: string[], ctx: ShareCardOverlayContext): Promise<Lookups['teamRoles']> {
    if (ctx.lite || (teamIds.length === 0 && inviteIds.length === 0)) return new Map();
    const rows = await this.prisma.v1TeamMembership.findMany({
      where: {
        userId: ctx.viewerId,
        status: 'active',
        OR: [
          ...(teamIds.length > 0 ? [{ teamId: { in: teamIds } }] : []),
          ...(inviteIds.length > 0 ? [{ team: { inviteLinks: { some: { id: { in: inviteIds } } } } }] : []),
        ],
      },
      select: { teamId: true, role: true },
    });
    return new Map(rows.map((row) => [row.teamId, row.role]));
  }

  /** 상세가 열리는 대회·리그만(`findPublicCompetitionDetails`). 팀 수는 본문 카드에서만 센다. */
  private async tournaments(ids: string[], ctx: ShareCardOverlayContext): Promise<Lookups['tournaments']> {
    if (ids.length === 0) return new Map();
    const rows = await findPublicCompetitionDetails(this.prisma, {
      where: { id: { in: ids } },
      select: ctx.lite ? TOURNAMENT_SELECT : { ...TOURNAMENT_SELECT, ...CONFIRMED_REGISTRATION_COUNT },
    });
    return new Map(rows.map((row) => [row.id, row]));
  }

  /** 공개 경기 화면이 열리는 경기만(`publicFixtureWhere`). */
  private async fixtures(ids: string[], ctx: ShareCardOverlayContext): Promise<Lookups['fixtures']> {
    if (ids.length === 0) return new Map();
    const rows = await this.prisma.v1TeamMatch.findMany({ where: { AND: [publicFixtureWhere(ctx.now), { id: { in: ids } }] }, select: FIXTURE_SELECT });
    return new Map(rows.map((row) => [row.id, row]));
  }

  private async invites(ids: string[]): Promise<Lookups['invites']> {
    if (ids.length === 0) return new Map();
    const rows = await this.prisma.v1TeamInviteLink.findMany({ where: { id: { in: ids } }, select: INVITE_SELECT });
    return new Map(rows.map((row) => [row.id, row]));
  }

  /** 활성·미삭제 사용자 가운데 카드를 숨기지 않은 사람만. */
  private async players(ids: string[]): Promise<Lookups['players']> {
    if (ids.length === 0) return new Map();
    const rows = await this.prisma.v1User.findMany({ where: { id: { in: ids }, ...PUBLIC_PLAYER_CARD_USER_WHERE }, select: PLAYER_SELECT });
    return new Map(rows.map((row) => [row.id, row]));
  }

  /**
   * 일정 상세가 못 찾는 일정(팀이 보관·정지·삭제됨, 취소·삭제된 팀 매치나 삭제·보류된 대회·리그 경기의 일정)은 삭제된 일정처럼
   * 빼서 카드를 가린다. 팀·팀 매치 조회는 일정과 relation 이 없어 따로 하되 페이지당 한 번씩 묶어 한다. 읽는 사람의 팀 역할은 본문
   * 카드의 참석 응답(`rsvp`)과 비공개 일정의 팀장·매니저 판정이 같이 쓰는 한 쿼리이고, 미리보기에서는 비공개 일정이 섞였을 때만 읽는다.
   */
  private async schedules(ids: string[], ctx: ShareCardOverlayContext): Promise<ScheduleLookup> {
    const empty: ScheduleLookup = { schedules: new Map(), hiddenFromEveryone: new Set(), memberRoles: new Map() };
    if (ids.length === 0) return empty;
    const rows = await this.prisma.v1TeamSchedule.findMany({
      where: { id: { in: ids } },
      select: ctx.lite ? SCHEDULE_SELECT : { ...SCHEDULE_SELECT, ...scheduleViewerSelect(ctx.viewerId) },
    });
    const teamIds = [...new Set(rows.map((row) => row.teamId))];
    const teamMatchIds = [...new Set(rows.flatMap((row) => (row.teamMatchId ? [row.teamMatchId] : [])))];
    const roleTeamIds = ctx.lite ? [...new Set(rows.filter((row) => row.visibility === 'PRIVATE').map((row) => row.teamId))] : teamIds;
    const [liveTeams, hiddenTeamMatches, memberships] = await Promise.all([
      teamIds.length > 0 ? this.prisma.v1Team.findMany({ where: { id: { in: teamIds }, ...publicTeamWhere() }, select: { id: true } }) : [],
      teamMatchIds.length > 0 ? hiddenTeamMatchIds(this.prisma, teamIds, teamMatchIds) : [],
      roleTeamIds.length > 0
        ? this.prisma.v1TeamMembership.findMany({ where: { userId: ctx.viewerId, status: 'active', teamId: { in: roleTeamIds } }, select: { teamId: true, role: true } })
        : [],
    ]);
    const liveTeamIds = new Set(liveTeams.map((team) => team.id));
    const hiddenMatchIds = new Set(hiddenTeamMatches);
    const hiddenFromEveryone = new Set(rows.filter((row) => !liveTeamIds.has(row.teamId) || (row.teamMatchId && hiddenMatchIds.has(row.teamMatchId))).map((row) => row.id));
    return { schedules: new Map(rows.map((row) => [row.id, row])), hiddenFromEveryone, memberRoles: new Map(memberships.map((row) => [row.teamId, row.role])) };
  }

  private view(card: StoredShareCard, roomTeamId: string | null, ctx: ShareCardOverlayContext, lookups: Lookups): ChatShareCardView {
    switch (card.kind) {
      case 'team_schedule':
        return this.scheduleView(card, roomTeamId, ctx, lookups);
      case 'match':
        return this.matchView(card, ctx, lookups);
      case 'team_match':
        return this.teamMatchView(card, ctx, lookups);
      case 'team':
        return this.teamView(card, ctx, lookups);
      case 'tournament':
        return this.tournamentView(card, ctx, lookups);
      case 'fixture':
        return this.fixtureView(card, ctx, lookups);
      case 'team_invite':
        return this.inviteView(card, ctx, lookups);
      case 'player_card':
        return this.playerCardView(card, ctx, lookups);
    }
  }

  /**
   * 공개가 아닌 팀 일정은 그 팀의 방에서만 제목·일시·장소를 보이고(비공개 PRIVATE 는 그 방에서도 팀장·매니저에게만), 그 밖에는
   * 이름 없는 카드로 내린다 — 팀 이름(보조 줄)과 경로는 그대로라 팀원은 카드로 일정 화면을 열 수 있고, 열람 권한은 그 화면이 따로 본다.
   * 일정이 모두에게 사라졌으면(지워짐·팀 보관/정지/삭제·숨겨진 팀 매치) 일정 화면도 팀 화면도 없을 수 있어 보조 줄·경로도 내리지 않는다.
   */
  private scheduleView(card: StoredShareCard, roomTeamId: string | null, ctx: ShareCardOverlayContext, lookups: Lookups): ChatShareCardView {
    const { schedules, hiddenFromEveryone, memberRoles } = lookups.schedules;
    const schedule = schedules.get(card.targetId);
    if (schedule === undefined || hiddenFromEveryone.has(schedule.id)) {
      return unavailableView(card, REDACTED_SCHEDULE_TITLE, UNAVAILABLE_ROUTE.team_schedule);
    }
    const role = memberRoles.get(schedule.teamId);
    const visible = schedule.visibility === 'PUBLIC'
      || (schedule.teamId === roomTeamId && (schedule.visibility !== 'PRIVATE' || isOperatorRole(role)));
    if (!visible) {
      return { ...unavailableView(card, REDACTED_SCHEDULE_TITLE, card.route), sub: card.sub === null ? null : maskContactNumbers(card.sub) };
    }
    const legacyMatchId = LEGACY_TEAM_MATCH_ROUTE.exec(card.route)?.[1];
    const teamMatch = legacyMatchId === undefined ? undefined : lookups.teamMatches.get(legacyMatchId);
    const base = { ...snapshotShareCardView(card), route: teamMatch ? teamMatchShareRoute(teamMatch) : card.route, startAt: toIso(schedule.startAt) };
    if (ctx.lite) return base;
    const guest = schedule.guestRecruitment;
    // 용병 모집은 팀원 전용이 기본이라 그 팀의 방이거나 모집이 공개일 때만 싣는다.
    const guestShown = guest !== null && (schedule.teamId === roomTeamId || guest.visibility === 'PUBLIC');
    return {
      ...base,
      live: liveOf(scheduleShareState(schedule, ctx.now), {
        deadlineAt: toIso(schedule.rsvpDeadlineAt),
        guest: guestShown ? { state: guest.state, slots: guest.slots, closesAt: guest.closesAt.toISOString() } : null,
      }),
      // 응답은 그 팀의 방에서 읽는 활성 팀원만 한다 — 다른 팀 방에 놓인 공개 일정은 카드를 열어 보는 데까지다.
      rsvp: schedule.teamId === roomTeamId && role !== undefined ? scheduleRsvp(schedule, ctx.now) : null,
    };
  }

  private matchView(card: StoredShareCard, ctx: ShareCardOverlayContext, lookups: Lookups): ChatShareCardView {
    const found = lookups.matches.get(card.targetId);
    if (!found) return unavailableView(card, UNAVAILABLE_TITLE.match, UNAVAILABLE_ROUTE.match);
    const { row, tally } = found;
    const base = liveFields(card, {
      title: row.title, startAt: row.startAt, place: row.placeName, sportCode: row.sport.code, imageUrl: row.imageUrl, avatar: false,
    });
    if (!tally) return base;
    const state = matchShareState(row, tally, ctx.now);
    return {
      ...base,
      live: liveOf(state, { capacity: { filled: tally.counted, total: row.maxParticipants }, deadlineAt: toIso(row.deadlineAt) }),
      viewer: matchViewer(row, ctx.viewerId),
    };
  }

  private teamMatchView(card: StoredShareCard, ctx: ShareCardOverlayContext, lookups: Lookups): ChatShareCardView {
    const row = lookups.teamMatches.get(card.targetId);
    if (!row || row.leagueId !== null || row.tournamentId !== null) return unavailableView(card, UNAVAILABLE_TITLE.team_match, UNAVAILABLE_ROUTE.team_match);
    const base = liveFields(card, {
      title: row.title, startAt: row.startAt, place: row.placeName, sportCode: row.sport.code, imageUrl: row.listImageUrl ?? row.imageUrl, avatar: false,
    });
    if (ctx.lite) return base;
    return { ...base, live: liveOf(teamMatchShareState(row, ctx.now), { deadlineAt: toIso(row.deadlineAt) }) };
  }

  private teamView(card: StoredShareCard, ctx: ShareCardOverlayContext, lookups: Lookups): ChatShareCardView {
    const row = lookups.teams.get(card.targetId);
    if (!row) return unavailableView(card, UNAVAILABLE_TITLE.team, UNAVAILABLE_ROUTE.team);
    const cover = internalImageUrl(row.profile?.coverImageUrl);
    const logo = internalImageUrl(row.profile?.logoUrl);
    const base = liveFields(card, {
      title: row.name, startAt: null, place: null, sportCode: row.sport.code, imageUrl: cover ?? logo, avatar: cover === null && logo !== null,
    });
    const withRegion = { ...base, sub: maskContactNumbers(row.region.name) };
    if (ctx.lite) return withRegion;
    if (row.status === 'archived') return { ...withRegion, live: liveOf('dissolved', { capacity: { filled: row.memberCount, total: null } }) };
    const recruitment = recruitmentSummary(row.recruitment, row, ctx.now);
    return {
      ...withRegion,
      live: liveOf(openShareState(null, recruitment && row.recruitment ? row.recruitment.endsAt : null, ctx.now), {
        capacity: { filled: row.memberCount, total: row.profile?.memberGoalCount ?? null },
        deadlineAt: recruitment?.endsAt ?? null,
        recruitment: recruitment ? { positions: recruitment.positions, ageGroups: recruitment.ageGroups, gender: recruitment.gender, message: recruitment.message === null ? null : maskContactNumbers(recruitment.message), endsAt: recruitment.endsAt } : null,
      }),
      viewer: teamViewer(lookups.teamRoles.get(row.id)),
    };
  }

  private tournamentView(card: StoredShareCard, ctx: ShareCardOverlayContext, lookups: Lookups): ChatShareCardView {
    const row = lookups.tournaments.get(card.targetId);
    if (!row) return unavailableView(card, UNAVAILABLE_TITLE.tournament, UNAVAILABLE_ROUTE.tournament);
    const base = {
      ...liveFields(card, {
        title: row.title, startAt: row.scheduledAt, place: row.venue, sportCode: row.sport.code, imageUrl: row.listImageUrl ?? row.coverImageUrl, avatar: false,
      }),
      route: tournamentRoute(row),
    };
    if (ctx.lite) return base;
    return { ...base, live: liveOf(tournamentShareState(row, ctx.now), { capacity: tournamentCapacity(row), deadlineAt: toIso(row.registrationDeadlineAt) }) };
  }

  /** 경기 카드는 공식 결과만 싣는다 — 진행 중 점수와 확정 전 점수, 명단·선수 이름은 내리지 않는다. */
  private fixtureView(card: StoredShareCard, ctx: ShareCardOverlayContext, lookups: Lookups): ChatShareCardView {
    const row = lookups.fixtures.get(card.targetId);
    if (!row) return unavailableView(card, UNAVAILABLE_TITLE.fixture, UNAVAILABLE_ROUTE.fixture);
    const base = {
      ...liveFields(card, {
        title: fixtureTitle(row), startAt: row.startAt, place: row.placeName, sportCode: card.sportCode,
        imageUrl: row.tournament?.listImageUrl ?? row.tournament?.coverImageUrl ?? null, avatar: false,
      }),
      sub: row.tournament ? maskContactNumbers(row.tournament.title) : null,
    };
    if (ctx.lite) return base;
    return { ...base, live: liveOf(fixtureShareState(row), { score: fixtureOfficialScore(row) }) };
  }

  /**
   * 죽은 링크(만료·폐기)는 팀 이름이 든 접힌 한 줄로 남기되 토큰이 든 경로를 다시 내리지 않는다. 팀이 더는 열려 있지 않으면
   * 팀 이름도 내리지 않는다.
   */
  private inviteView(card: StoredShareCard, ctx: ShareCardOverlayContext, lookups: Lookups): ChatShareCardView {
    const link = lookups.invites.get(card.targetId);
    const state = link ? inviteLinkState(link, ctx.now) : 'team_inactive';
    if (!link || state === 'team_inactive') return unavailableView(card, UNAVAILABLE_TITLE.team_invite, UNAVAILABLE_ROUTE.team_invite);
    const logo = internalImageUrl(link.team.profile?.logoUrl);
    const base = {
      ...liveFields(card, { title: link.team.name, startAt: null, place: null, sportCode: card.sportCode, imageUrl: logo, avatar: logo !== null }),
      sub: maskContactNumbers(link.team.region.name),
      route: state === 'active' ? card.route : UNAVAILABLE_ROUTE.team_invite,
    };
    if (ctx.lite) return base;
    const expiresAt = link.expiresAt?.toISOString() ?? null;
    return {
      ...base,
      live: liveOf(state === 'active' ? openShareState(null, link.expiresAt, ctx.now) : state, {
        deadlineAt: expiresAt,
        extra: { overall: null, appearances: 0, tier: null, expiresAt },
      }),
      viewer: teamViewer(lookups.teamRoles.get(link.teamId)),
    };
  }

  /** 선수 카드의 기록 수치는 보낼 때의 값이다 — 읽을 때 다시 계산하지 않고, 사용자가 카드를 숨겼는지만 본다. */
  private playerCardView(card: StoredShareCard, ctx: ShareCardOverlayContext, lookups: Lookups): ChatShareCardView {
    const user = lookups.players.get(card.targetId);
    if (!user) return unavailableView(card, UNAVAILABLE_TITLE.player_card, UNAVAILABLE_ROUTE.player_card);
    const avatar = internalImageUrl(user.profile?.profileImageUrl);
    const base = liveFields(card, { title: user.profile?.nickname ?? '사용자', startAt: null, place: null, sportCode: null, imageUrl: avatar, avatar: avatar !== null });
    if (ctx.lite) return base;
    return { ...base, live: liveOf('open', { extra: card.extra ? { ...card.extra, expiresAt: null } : null }) };
  }
}

/** 스냅숏 위에 읽을 때의 제목·일시·장소·이미지를 얹는다(상태·칩은 호출자가 채운다). */
function liveFields(
  card: StoredShareCard,
  live: { title: string; startAt: Date | null; place: string | null; sportCode: string | null; imageUrl: string | null; avatar: boolean },
): ChatShareCardView {
  const imageUrl = internalImageUrl(live.imageUrl);
  return {
    ...snapshotShareCardView(card),
    title: maskContactNumbers(live.title),
    startAt: toIso(live.startAt),
    place: live.place === null ? null : maskContactNumbers(live.place),
    sport: live.sportCode === null ? null : { code: live.sportCode },
    image: imageUrl === null ? null : { url: imageUrl, shape: live.avatar ? 'avatar' : 'wide' },
  };
}

/** 이름 없는 한 줄 카드 — 제목·일시·장소·이미지·상태를 내리지 않는다. `route` 는 대상 화면이 아니라 호출자가 주는 열어도 되는 곳이다. */
function unavailableView(card: StoredShareCard, title: string, route: string): ChatShareCardView {
  return {
    kind: card.kind,
    targetId: card.targetId,
    title,
    startAt: null,
    place: null,
    sub: null,
    route,
    source: card.source,
    sport: null,
    image: null,
    live: liveOf('unavailable'),
    viewer: null,
    rsvp: null,
  };
}

function matchViewer(row: MatchRow, viewerId: string): { code: ChatShareViewerCode } | null {
  if (row.hostUserId === viewerId) return { code: 'host' };
  const participant = row.participants?.[0];
  if (participant && (participant.status === 'active' || participant.status === 'completed')) return { code: 'participant' };
  const application = row.applications?.[0];
  if (application && (application.status === 'requested' || application.status === 'approved' || application.status === 'rejected')) {
    return { code: application.status };
  }
  return null;
}

/** 출석 쓰기(`ScheduleAttendanceService`)가 받는 조건과 같다: 일정이 예정이고 응답 마감 시각이 지나지 않았다. */
function scheduleRsvp(schedule: ScheduleRow, now: Date): ChatShareRsvp {
  const mine = schedule.attendance?.[0];
  const status = answeredStatus(mine?.status);
  const deadlinePassed = schedule.rsvpDeadlineAt !== null && schedule.rsvpDeadlineAt.getTime() < now.getTime();
  return {
    teamId: schedule.teamId,
    open: schedule.state === 'SCHEDULED' && !deadlinePassed,
    response: mine && status ? { status, version: mine.version, waitlistPosition: mine.waitlistPosition } : null,
  };
}

function isOperatorRole(role: string | undefined): boolean {
  return role !== undefined && (SCHEDULE_OPERATOR_ROLES as readonly string[]).includes(role);
}

function teamViewer(role: string | undefined): { code: ChatShareViewerCode } | null {
  if (!role) return null;
  return { code: isOperatorRole(role) ? 'team_operator' : 'team_member' };
}
