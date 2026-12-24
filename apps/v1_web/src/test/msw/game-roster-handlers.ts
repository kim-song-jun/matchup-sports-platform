import { http, HttpResponse } from 'msw';
import type {
  V1AdminRegistrationRosterMatrix,
  V1GameRosterViewerRole,
  V1GameRosterHistoryEvent,
  V1GameRosterView,
  V1MemberUnavailability,
  V1TeamRosterCell,
  V1TeamRosterMatrix,
  V1TeamRosterMatrixGame,
} from '@/hooks/use-v1-game-roster';
import type { V1GameState } from '@/types/api';

/**
 * Task 179 경기별 출전 명단 MSW — 서버 계약(`apps/v1_api/src/games/roster/*`)을 흉내 낸 상태형 핸들러.
 * 팀 1개 · 대회 경기 2개 · 선수 3명. 계산식은 서버와 같다: 기준 − 빼기 − 결장(시작 시각이 기간 안).
 * 팩토리마다 상태가 새로 생기고, `requests` 에 요청 경로·바디가 쌓인다(테스트가 호출 인자를 본다).
 */

const api = '*/api/v1';
const NOW = '2026-10-01T00:00:00.000Z';

export const GAME_ROSTER_MSW = {
  teamId: 'team-1',
  tournamentId: 'tournament-1',
  registrationId: 'registration-1',
  viewerUserId: 'user-1',
  games: [
    { gameId: 'roster-game-1', sideId: 'roster-side-1', startAt: '2026-10-04T01:00:00.000Z', opponentName: '마포 FC' },
    { gameId: 'roster-game-2', sideId: 'roster-side-2', startAt: '2026-10-11T01:00:00.000Z', opponentName: '강남 유나이티드' },
  ],
  players: [
    { userId: 'player-1', participantId: 'tournament-player-1', displayName: '김민재', jerseyNumber: 7 },
    { userId: 'player-2', participantId: 'tournament-player-2', displayName: '박서준', jerseyNumber: 10 },
    { userId: 'player-3', participantId: 'tournament-player-3', displayName: '한도윤', jerseyNumber: null },
  ],
} as const;

const NAMES: Record<string, string> = {
  'user-1': '김팀장',
  ...Object.fromEntries(GAME_ROSTER_MSW.players.map((p) => [p.userId, p.displayName])),
};

type Adjustment = {
  id: string;
  gameId: string;
  userId: string;
  reason: string | null;
  actorUserId: string;
  actorRole: string;
  createdAt: string;
  revokedAt: string | null;
  revokedByUserId: string | null;
  revokedByRole: string | null;
};

type Unavailability = Omit<V1MemberUnavailability, 'actor'> & { actorUserId: string; actorRole: string };

export type GameRosterMswRequest = { method: string; path: string; body: unknown };

function ok<T>(data: T) {
  return HttpResponse.json({ status: 'success', data, timestamp: NOW });
}

function fail(statusCode: number, code: string, message: string, details?: unknown) {
  return HttpResponse.json({ status: 'error', statusCode, code, message, details, timestamp: NOW }, { status: statusCode });
}

export function createV1GameRosterMswHandlers() {
  const state = {
    gameStates: new Map<string, V1GameState>(GAME_ROSTER_MSW.games.map((g) => [g.gameId, 'SCHEDULED'])),
    adjustments: [] as Adjustment[],
    unavailabilities: [] as Unavailability[],
    requests: [] as GameRosterMswRequest[],
    seq: 0,
    viewerRole: 'TEAM_MANAGER' as V1GameRosterViewerRole,
    /** 리그 전체 상태와 개별 경기 state를 독립적으로 검증하기 위한 대회 종류. */
    competitionKind: 'TOURNAMENT' as V1GameRosterView['competitionKind'],
    /** 등번호의 원본은 참가 명단이다 — 저장(PATCH)이 여기를 바꾸고, 명단 응답은 여기서 읽는다. */
    goalkeepers: new Map<string, boolean>(),
    jerseys: new Map<string, number | null>(GAME_ROSTER_MSW.players.map((p) => [p.userId, p.jerseyNumber])),
    /** TEAM_MEMBERS = 참가 명단이 없는 리그 팀(팀원 전체가 기준 — 번호 원본·선수 id 가 없다). */
    baseSource: 'REGISTRATION' as 'REGISTRATION' | 'TEAM_MEMBERS',
    /** true = 운영진이 명단을 잠갔다(등번호 저장이 409 ROSTER_LOCKED). */
    rosterLocked: false,
    /** false = 보기만 하는 운영자(지원 계정·명단 권한 없는 스태프) — 서버의 `canWrite`/`writeRole null`. */
    canWrite: true,
    goalkeeperWritable: true,
    /** 출전정지(규정 있는 대회) — userId → 사유·남은 경기. 모든 경기에 같이 건다. */
    suspensions: new Map<string, { reason: string; remainingMatches: number }>(),
    /** 정지 규정과 선수별 카드 누적. 규정이 null 이면(규정 없는 대회·리그) 서버처럼 카드도 싣지 않는다. */
    disciplineRules: null as V1GameRosterView['disciplineRules'],
    cards: new Map<string, { yellowTotal: number; redTotal: number }>(),
    /** 대진 뒤 참가 명단에 추가돼 들어온 선수. */
    joinedAfter: new Set<string>(),
    /** 계정 실명 — 서버처럼 운영진(ADMIN·STAFF) 응답에만 싣는다. */
    realNames: new Map<string, string>(),
    /** 정지 규정이 없는 다른 대회에 속한 경기 — 규정·카드 누적이 null 이고 대회 id 가 다르다. */
    rulelessGames: new Set<string>(),
    /** 같은 규정을 쓰지만 다른 대회에 속한 경기 — 대회 id·이름만 다르다. */
    otherCompetitionGames: new Set<string>(),
    /** 대진 수정으로 이 팀이 더는 뛰지 않는 경기 — 표에서 빠지고 일괄 저장은 404 GAME_SIDE_NOT_FOUND. */
    detached: new Set<string>(),
  };

  const nextId = (prefix: string) => `${prefix}-${++state.seq}`;
  const at = () => new Date(Date.parse(NOW) + state.seq * 60_000).toISOString();
  const findGame = (gameId: string, sideId?: string) =>
    GAME_ROSTER_MSW.games.find((g) => g.gameId === gameId && (sideId === undefined || g.sideId === sideId));
  const activeAdjustment = (gameId: string, userId: string) =>
    state.adjustments.find((a) => a.gameId === gameId && a.userId === userId && a.revokedAt === null);
  const coveringUnavailability = (userId: string, startAt: string) =>
    state.unavailabilities.find(
      (u) => u.userId === userId && u.revokedAt === null && u.startsAt <= startAt && startAt < u.endsAt,
    );
  // 서버와 같이 되돌린 사람이 없는 기록(사이드 팀이 바뀌어 자동으로 닫힘)은 '시스템'.
  const actor = (userId: string | null, role: string | null) => ({
    userId,
    displayName: userId === null ? '시스템' : (NAMES[userId] ?? '알 수 없음'),
    role,
  });
  const fallback = () => state.baseSource === 'TEAM_MEMBERS';
  const person = ({ participantId, ...p }: (typeof GAME_ROSTER_MSW.players)[number], gameId: string) => ({
    goalkeeper: state.goalkeepers.get(p.userId) ?? false,
    ...p,
    ...(['ADMIN', 'STAFF'].includes(state.viewerRole) && state.realNames.has(p.userId)
      ? { realName: state.realNames.get(p.userId) }
      : {}),
    jerseyNumber: fallback() ? null : (state.jerseys.get(p.userId) ?? null),
    accountLinked: !fallback(),
    participantId: fallback() ? null : participantId,
  });
  // 서버와 같은 명단 순서 — 등번호 오름차순, 번호 없는 선수는 뒤에 이름순.
  const orderedPlayers = () =>
    [...GAME_ROSTER_MSW.players].sort((a, b) => {
      const x = fallback() ? null : (state.jerseys.get(a.userId) ?? null);
      const y = fallback() ? null : (state.jerseys.get(b.userId) ?? null);
      if (x !== null && y !== null && x !== y) return x - y;
      if ((x === null) !== (y === null)) return x === null ? 1 : -1;
      return a.displayName.localeCompare(b.displayName, 'ko');
    });
  const canWrite = () => state.viewerRole !== 'TEAM_MEMBER' && state.canWrite;

  async function record(request: Request, path: string) {
    const text = request.method === 'GET' ? '' : await request.text();
    state.requests.push({ method: request.method, path, body: text === '' ? undefined : JSON.parse(text) });
  }

  const cardsOf = (userId: string) => (state.disciplineRules === null ? null : (state.cards.get(userId) ?? null));

  function view(game: (typeof GAME_ROSTER_MSW.games)[number]): V1GameRosterView {
    const gameState = state.gameStates.get(game.gameId)!;
    const base = orderedPlayers().map((p) => {
      const status = state.suspensions.has(p.userId)
        ? ('SUSPENDED' as const)
        : coveringUnavailability(p.userId, game.startAt)
        ? ('UNAVAILABLE' as const)
        : activeAdjustment(game.gameId, p.userId)
          ? ('EXCLUDED' as const)
          : ('PARTICIPATING' as const);
      return { ...person(p, game.gameId), status, cards: cardsOf(p.userId) };
    });
    const excluded = orderedPlayers().flatMap((p) => {
      const adj = activeAdjustment(game.gameId, p.userId);
      if (!adj || state.suspensions.has(p.userId) || coveringUnavailability(p.userId, game.startAt)) return [];
      return [{ ...person(p, game.gameId), adjustmentId: adj.id, reason: adj.reason, excludedAt: adj.createdAt, actor: actor(adj.actorUserId, adj.actorRole) }];
    });
    const unavailable = orderedPlayers().flatMap((p) => {
      const u = coveringUnavailability(p.userId, game.startAt);
      if (!u || state.suspensions.has(p.userId)) return [];
      return [{ ...person(p, game.gameId), unavailabilityId: u.id, reason: u.reason, startsAt: u.startsAt, endsAt: u.endsAt, actor: actor(u.actorUserId, u.actorRole) }];
    });
    const participants = base
      .filter((p) => p.status === 'PARTICIPATING')
      .map(({ status: _status, cards: _cards, ...p }) => ({ ...p, joinedAfterFixtureCreated: state.joinedAfter.has(p.userId) }));
    const suspended = orderedPlayers().flatMap((p) => {
      const s = state.suspensions.get(p.userId);
      return s ? [{ ...person(p, game.gameId), reason: s.reason, remainingMatches: s.remainingMatches, cards: cardsOf(p.userId) }] : [];
    });
    return {
      gameId: game.gameId,
      sideId: game.sideId,
      teamId: GAME_ROSTER_MSW.teamId,
      teamMatchId: `team-match-${game.gameId}`,
      competitionId: GAME_ROSTER_MSW.tournamentId,
      competitionKind: state.competitionKind,
      gameState,
      deadline: game.startAt,
      editable: gameState === 'SCHEDULED' && canWrite(),
      goalkeeperEditable: gameState === 'SCHEDULED' && canWrite() && state.goalkeeperWritable,
      viewerRole: state.viewerRole,
      baseSource: state.baseSource,
      jerseyRegistrationId:
        state.viewerRole === 'TEAM_MANAGER' && !fallback() ? GAME_ROSTER_MSW.registrationId : null,
      registrationId: !fallback() && ['TEAM_MANAGER', 'TEAM_MEMBER'].includes(state.viewerRole) ? GAME_ROSTER_MSW.registrationId : null,
      jerseyEditable: state.viewerRole === 'TEAM_MANAGER' && !fallback() && !state.rosterLocked,
      disciplineRules: state.disciplineRules,
      base,
      participants,
      excluded,
      suspended,
      unavailable,
      counts: {
        base: base.length,
        participating: participants.length,
        excluded: excluded.length,
        unavailable: unavailable.length,
        suspended: suspended.length,
      },
      legacyLineupPending: false,
    };
  }

  function matrix(): Pick<V1TeamRosterMatrix, 'games' | 'players'> {
    const views = GAME_ROSTER_MSW.games.filter((g) => !state.detached.has(g.gameId)).map((g) => ({ game: g, roster: view(g) }));
    const games: V1TeamRosterMatrixGame[] = views.map(({ game, roster }) => ({
      gameId: game.gameId,
      sideId: game.sideId,
      teamMatchId: roster.teamMatchId,
      competitionId: state.rulelessGames.has(game.gameId)
        ? 'ruleless-competition'
        : state.otherCompetitionGames.has(game.gameId)
          ? 'other-competition'
          : roster.competitionId,
      competitionKind: roster.competitionKind,
      competitionTitle: state.rulelessGames.has(game.gameId) || state.otherCompetitionGames.has(game.gameId) ? '다른 풋살컵' : '성수 풋살컵',
      opponentName: game.opponentName,
      scheduledAt: game.startAt,
      gameState: roster.gameState,
      editable: roster.editable || (roster.gameState === 'ENDED' && state.viewerRole === 'ADMIN' && canWrite()),
      goalkeeperEditable: roster.goalkeeperEditable,
      disciplineRules: state.rulelessGames.has(game.gameId) ? null : roster.disciplineRules,
      summary: {
        participating: roster.counts.participating,
        excluded: roster.counts.excluded,
        unavailable: roster.counts.unavailable,
        suspended: roster.counts.suspended,
      },
    }));
    const players = GAME_ROSTER_MSW.players.map((p) => ({
      userId: p.userId,
      displayName: p.displayName,
      // 서버와 같다 — 어드민 출전 표는 운영진(ADMIN·STAFF)에게만 실명을 싣는다.
      ...(['ADMIN', 'STAFF'].includes(state.viewerRole) && state.realNames.has(p.userId) ? { realName: state.realNames.get(p.userId) } : {}),
      accountLinked: true,
      cells: views.map(({ roster }): V1TeamRosterCell => {
        const empty = { reason: null, actorRole: null, adjustmentId: null, unavailabilityId: null, remainingMatches: null, cards: state.rulelessGames.has(roster.gameId) ? null : cardsOf(p.userId), goalkeeper: state.goalkeepers.get(p.userId) ?? false };
        const ex = roster.excluded.find((e) => e.userId === p.userId);
        if (ex) return { ...empty, gameId: roster.gameId, status: 'EXCLUDED', reason: ex.reason, actorRole: ex.actor.role, adjustmentId: ex.adjustmentId };
        const un = roster.unavailable.find((u) => u.userId === p.userId);
        if (un) return { ...empty, gameId: roster.gameId, status: 'UNAVAILABLE', reason: un.reason, actorRole: un.actor.role, unavailabilityId: un.unavailabilityId };
        const su = roster.suspended.find((row) => row.userId === p.userId);
        if (su) return { ...empty, gameId: roster.gameId, status: 'SUSPENDED', reason: su.reason, remainingMatches: su.remainingMatches };
        return { ...empty, gameId: roster.gameId, status: 'PARTICIPATING' };
      }),
    }));
    return { games, players };
  }

  // 기록의 역할은 쓴 사람의 권한 — 운영자(어드민·스태프)가 빼면 "운영자"로 남는다.
  const writerRole = () => (state.viewerRole === 'ADMIN' || state.viewerRole === 'STAFF' ? state.viewerRole : 'TEAM_MANAGER');

  function exclude(gameId: string, userId: string, reason: string | null, actorRole: string = writerRole()): boolean {
    if (activeAdjustment(gameId, userId)) return true;
    state.adjustments.push({
      id: nextId('adjustment'),
      gameId,
      userId,
      reason,
      actorUserId: GAME_ROSTER_MSW.viewerUserId,
      actorRole,
      createdAt: at(),
      revokedAt: null,
      revokedByUserId: null,
      revokedByRole: null,
    });
    return false;
  }

  function revoke(gameId: string, userId: string): boolean {
    const adj = activeAdjustment(gameId, userId);
    if (!adj) return true;
    adj.revokedAt = at();
    adj.revokedByUserId = GAME_ROSTER_MSW.viewerUserId;
    adj.revokedByRole = writerRole();
    return false;
  }

  const forbidden = (message: string) => fail(403, 'PERMISSION_DENIED', message);
  const inRoster = (userId: string) => GAME_ROSTER_MSW.players.some((p) => p.userId === userId);
  const deadlinePassed = (gameIds: string[]) =>
    fail(409, 'LINEUP_DEADLINE_PASSED', '경기가 시작돼 명단을 바꿀 수 없어요.', { gameIds });
  const unavailabilityView = (u: Unavailability): V1MemberUnavailability => {
    const { actorUserId, actorRole, ...rest } = u;
    return { ...rest, actor: { userId: actorUserId, displayName: NAMES[actorUserId] ?? '알 수 없음', role: actorRole } };
  };

  const sidePath = `${api}/games/:gameId/sides/:sideId`;
  const handlers = [
    http.post(`${sidePath}/roster-adjustments`, async ({ request, params }) => {
      await record(request, new URL(request.url).pathname);
      const game = findGame(String(params.gameId), String(params.sideId));
      if (!game || state.detached.has(game.gameId)) return fail(404, 'GAME_ROSTER_NOT_AVAILABLE', '이 팀이 뛰는 경기가 아니에요.');
      if (!canWrite()) return forbidden('명단을 바꿀 권한이 없어요.');
      if (state.gameStates.get(game.gameId) !== 'SCHEDULED') return deadlinePassed([game.gameId]);
      const { userId, reason } = state.requests.at(-1)!.body as { userId: string; reason?: string };
      if (!inRoster(userId)) return fail(422, 'ROSTER_ADJUSTMENT_NOT_IN_ROSTER', '기준 명단에 없는 선수예요.');
      const alreadyApplied = exclude(game.gameId, userId, reason ?? null);
      return ok({ alreadyApplied, roster: view(game) });
    }),
    http.delete(`${sidePath}/roster-adjustments/:userId`, async ({ request, params }) => {
      await record(request, new URL(request.url).pathname);
      const game = findGame(String(params.gameId), String(params.sideId));
      if (!game || state.detached.has(game.gameId)) return fail(404, 'GAME_ROSTER_NOT_AVAILABLE', '이 팀이 뛰는 경기가 아니에요.');
      if (!canWrite()) return forbidden('명단을 바꿀 권한이 없어요.');
      if (state.gameStates.get(game.gameId) !== 'SCHEDULED') return deadlinePassed([game.gameId]);
      const alreadyApplied = revoke(game.gameId, String(params.userId));
      return ok({ alreadyApplied, roster: view(game) });
    }),
    // 사이드는 팀으로 찾는다 — 그 팀이 사이드가 아닌 경기(다른 팀·대진이 바뀐 경기)는 명단 없음과 같은 404.
    http.get(`${api}/teams/:teamId/games/:gameId/roster`, async ({ request, params }) => {
      await record(request, new URL(request.url).pathname);
      const game = findGame(String(params.gameId));
      if (!game || params.teamId !== GAME_ROSTER_MSW.teamId || state.detached.has(game.gameId)) {
        return fail(404, 'GAME_ROSTER_NOT_AVAILABLE', '이 경기는 명단을 조정할 수 없어요.');
      }
      return ok({ ...view(game), opponentName: game.opponentName });
    }),
    http.get(`${sidePath}/roster-adjustments`, async ({ request, params }) => {
      await record(request, new URL(request.url).pathname);
      const game = findGame(String(params.gameId), String(params.sideId));
      if (!game) return fail(404, 'GAME_ROSTER_NOT_AVAILABLE', '이 경기는 명단을 조정할 수 없어요.');
      const events: V1GameRosterHistoryEvent[] = state.adjustments
        .filter((a) => a.gameId === game.gameId)
        .flatMap((a) => {
          const common = { adjustmentId: a.id, userId: a.userId, displayName: NAMES[a.userId], reason: a.reason };
          const rows: V1GameRosterHistoryEvent[] = [
            { ...common, type: 'EXCLUDE', actor: actor(a.actorUserId, a.actorRole), at: a.createdAt },
          ];
          if (a.revokedAt !== null) {
            rows.push({ ...common, type: 'REVOKE', actor: actor(a.revokedByUserId, a.revokedByRole), at: a.revokedAt });
          }
          return rows;
        })
        .sort((x, y) => x.at.localeCompare(y.at));
      return ok({ gameId: game.gameId, sideId: game.sideId, teamId: GAME_ROSTER_MSW.teamId, events });
    }),
    http.get(`${api}/teams/:teamId/game-rosters`, async ({ request, params }) => {
      await record(request, new URL(request.url).pathname);
      if (state.viewerRole === 'TEAM_MEMBER') return forbidden('팀장·매니저만 경기 명단을 관리할 수 있어요.');
      const result: V1TeamRosterMatrix = { teamId: String(params.teamId), viewerRole: 'TEAM_MANAGER', ...matrix() };
      return ok(result);
    }),
    http.post(`${api}/teams/:teamId/game-rosters/batch`, async ({ request, params }) => {
      await record(request, new URL(request.url).pathname);
      const { changes } = state.requests.at(-1)!.body as {
        changes: { gameId: string; userId: string; op: 'EXCLUDE' | 'REVOKE' | 'SET_GOALKEEPER'; reason?: string; goalkeeper?: boolean }[];
      };
      if (!canWrite()) return forbidden('팀장·매니저만 경기 명단을 바꿀 수 있어요.');
      const detached = [...new Set(changes.map((c) => c.gameId))].filter((id) => state.detached.has(id));
      if (detached.length > 0) return fail(404, 'GAME_SIDE_NOT_FOUND', '이 팀이 뛰는 경기가 아니에요.', { gameIds: detached });
      const started = [...new Set(changes.map((c) => c.gameId))].filter((id) => state.gameStates.get(id) !== 'SCHEDULED' && !(state.gameStates.get(id) === 'ENDED' && state.viewerRole === 'ADMIN' && !changes.some((c) => c.gameId === id && c.op === 'SET_GOALKEEPER')));
      if (started.length > 0) return deadlinePassed(started);
      if (changes.some((c) => !inRoster(c.userId))) return fail(422, 'ROSTER_ADJUSTMENT_NOT_IN_ROSTER', '기준 명단에 없는 선수예요.');
      const results = changes.map((c) => {
        const game = findGame(c.gameId)!;
        const key = c.gameId + ':' + c.userId;
        const alreadyApplied = c.op === 'SET_GOALKEEPER'
          ? (state.goalkeepers.get(c.userId) ?? false) === c.goalkeeper
          : c.op === 'EXCLUDE' ? exclude(c.gameId, c.userId, c.reason ?? null) : revoke(c.gameId, c.userId);
        if (c.op === 'SET_GOALKEEPER') state.goalkeepers.set(c.userId, c.goalkeeper!);
        return { gameId: c.gameId, sideId: game.sideId, userId: c.userId, op: c.op, alreadyApplied };
      });
      return ok({ teamId: String(params.teamId), results });
    }),
    // 참가 명단 등번호 API — 팀장·매니저만, 팀 안에서 번호가 겹치면 409(서버 assertJerseyAvailable 과 같다).
    http.patch(
      `${api}/tournaments/:tournamentId/registrations/:registrationId/players/:playerId/jersey-number`,
      async ({ request, params }) => {
        await record(request, new URL(request.url).pathname);
        const { jerseyNumber } = state.requests.at(-1)!.body as { jerseyNumber: number | null };
        if (state.viewerRole !== 'TEAM_MANAGER') return forbidden('팀장 또는 매니저만 명단을 관리할 수 있어요.');
        if (params.tournamentId !== GAME_ROSTER_MSW.tournamentId || params.registrationId !== GAME_ROSTER_MSW.registrationId) {
          return fail(404, 'REGISTRATION_NOT_FOUND', '신청 내역을 찾을 수 없어요.');
        }
        const player = GAME_ROSTER_MSW.players.find((p) => p.participantId === params.playerId);
        if (!player) return fail(404, 'PLAYER_NOT_FOUND', '선수를 찾을 수 없어요.');
        if (jerseyNumber !== null && !(Number.isInteger(jerseyNumber) && jerseyNumber >= 0 && jerseyNumber <= 99)) {
          return fail(400, 'VALIDATION_ERROR', '등번호는 0에서 99 사이로 입력해 주세요.');
        }
        if (state.rosterLocked) return fail(409, 'ROSTER_LOCKED', '명단이 잠겼어요. 운영진에게 문의해 주세요.');
        const holder = GAME_ROSTER_MSW.players.find(
          (p) => p.userId !== player.userId && jerseyNumber !== null && state.jerseys.get(p.userId) === jerseyNumber,
        );
        if (holder) return fail(409, 'ROSTER_DUPLICATE_JERSEY_NUMBER', `${jerseyNumber}번은 이미 다른 선수가 달고 있어요.`);
        state.jerseys.set(player.userId, jerseyNumber);
        return ok({ id: player.participantId, userId: player.userId, jerseyNumber });
      },
    ),
    http.get(`${api}/teams/:teamId/unavailability`, async ({ request, params }) => {
      const url = new URL(request.url);
      await record(request, `${url.pathname}${url.search}`);
      const activeAt = url.searchParams.get('activeAt') ?? NOW;
      if (Number.isNaN(Date.parse(activeAt))) return fail(400, 'VALIDATION_ERROR', 'activeAt 형식이 올바르지 않아요.');
      const items = state.unavailabilities
        .filter((u) => u.teamId === params.teamId && u.revokedAt === null)
        .filter((u) => (url.searchParams.get('scope') === 'upcoming' ? u.endsAt > new Date().toISOString() : u.startsAt <= activeAt && activeAt < u.endsAt))
        .map(({ id, userId, reason, startsAt, endsAt, actorRole }) => ({ id, userId, reason, startsAt, endsAt, actorRole }));
      return ok({ items });
    }),
    http.get(`${api}/teams/:teamId/members/:userId/unavailability`, async ({ request, params }) => {
      await record(request, new URL(request.url).pathname);
      const items = state.unavailabilities
        .filter((u) => u.teamId === params.teamId && u.userId === params.userId)
        .sort((a, b) => b.startsAt.localeCompare(a.startsAt))
        .map(unavailabilityView);
      return ok({ teamId: String(params.teamId), userId: String(params.userId), items });
    }),
    http.post(`${api}/teams/:teamId/members/:userId/unavailability`, async ({ request, params }) => {
      await record(request, new URL(request.url).pathname);
      const body = state.requests.at(-1)!.body as { startsAt: string; endsAt: string; reason?: string };
      // 결장 기간은 팀 단위 권한 — 대회 스태프는 열지 않는다(서버 team-roster-access).
      if (!canWrite() || state.viewerRole === 'STAFF') return forbidden('팀장·매니저만 결장 기간을 등록할 수 있어요.');
      if (params.userId === GAME_ROSTER_MSW.viewerUserId) return forbidden('내 결장 기간은 다른 팀장·매니저가 등록해요.');
      const created: Unavailability = {
        id: nextId('unavailability'),
        teamId: String(params.teamId),
        userId: String(params.userId),
        startsAt: new Date(body.startsAt).toISOString(),
        endsAt: new Date(body.endsAt).toISOString(),
        reason: body.reason ?? null,
        actorUserId: GAME_ROSTER_MSW.viewerUserId,
        actorRole: writerRole(),
        createdAt: at(),
        revokedAt: null,
      };
      state.unavailabilities.push(created);
      return HttpResponse.json(
        { status: 'success', data: { unavailability: unavailabilityView(created) }, timestamp: NOW },
        { status: 201 },
      );
    }),
    http.delete(`${api}/teams/:teamId/members/:userId/unavailability/:unavailabilityId`, async ({ request, params }) => {
      await record(request, new URL(request.url).pathname);
      const row = state.unavailabilities.find((u) => u.id === params.unavailabilityId && u.userId === params.userId);
      if (!row) return fail(404, 'UNAVAILABILITY_NOT_FOUND', '결장 기간을 찾을 수 없어요.');
      const alreadyApplied = row.revokedAt !== null;
      if (!alreadyApplied) row.revokedAt = at();
      return ok({ alreadyApplied, unavailability: unavailabilityView(row) });
    }),
    http.get(`${api}/admin/tournaments/:tournamentId/registrations/:registrationId/game-rosters`, async ({ request, params }) => {
      await record(request, new URL(request.url).pathname);
      const result: V1AdminRegistrationRosterMatrix = {
        registrationId: String(params.registrationId),
        teamId: GAME_ROSTER_MSW.teamId,
        competitionId: String(params.tournamentId),
        viewerRole: state.viewerRole === 'STAFF' ? 'STAFF' : 'ADMIN',
        ...matrix(),
      };
      return ok(result);
    }),
  ];

  return {
    handlers,
    requests: state.requests,
    setGameState(gameId: string, gameState: V1GameState) {
      state.gameStates.set(gameId, gameState);
    },
    setViewerRole(role: V1GameRosterViewerRole) {
      state.viewerRole = role;
    },
    setRealName(userId: string, realName: string) {
      state.realNames.set(userId, realName);
    },
    setCompetitionKind(kind: V1GameRosterView['competitionKind']) {
      state.competitionKind = kind;
    },
    /** 참가 명단이 없는 리그 팀으로 — 번호 원본·선수 id 가 없고 계정 없이 기록된다. */
    useTeamMembersFallback() {
      state.baseSource = 'TEAM_MEMBERS';
    },
    lockRoster() {
      state.rosterLocked = true;
    },
    /** 다른 운영진이 먼저 번호를 바꾼 것처럼 서버 상태만 바꾼다. */
    setJersey(userId: string, jerseyNumber: number | null) {
      state.jerseys.set(userId, jerseyNumber);
    },
    setGoalkeeper(userId: string, goalkeeper: boolean) { state.goalkeepers.set(userId, goalkeeper); },
    readRoster(gameId = GAME_ROSTER_MSW.games[0].gameId as string) {
      const game = findGame(gameId);
      if (!game) throw new Error('Unknown fixture game');
      return view(game);
    },
    /** 보기만 하는 운영자로 — 표의 `editable` 이 전부 false, 쓰기는 403. */
    setGoalkeeperWritable(value: boolean) { state.goalkeeperWritable = value; },
    setCanWrite(value: boolean) {
      state.canWrite = value;
    },
    suspend(userId: string, reason: string, remainingMatches: number) {
      state.suspensions.set(userId, { reason, remainingMatches });
    },
    /** 규정이 있는 대회·리그로 — 선수별 카드 누적(`cards`)은 이 규정이 있을 때만 응답에 실린다. */
    setDisciplineRules(rules: NonNullable<V1GameRosterView['disciplineRules']> | null) {
      state.disciplineRules = rules;
    },
    setCards(userId: string, yellowTotal: number, redTotal = 0) {
      state.cards.set(userId, { yellowTotal, redTotal });
    },
    /** 이 경기를 규정 없는 다른 대회 소속으로 — 팀 경기 목록에서 규정 있는 대회 경기보다 앞에 놓을 때 쓴다. */
    setGameWithoutRules(gameId: string) {
      state.rulelessGames.add(gameId);
    },
    /** 이 경기를 규정은 같고 대회만 다른 경기로 — 한 선수에게 대회별 경고 칩이 둘 생기는 상황을 만든다. */
    setGameInOtherCompetition(gameId: string) {
      state.otherCompetitionGames.add(gameId);
    },
    markJoinedAfterFixture(userId: string) {
      state.joinedAfter.add(userId);
    },
    detachGame(gameId: string) {
      state.detached.add(gameId);
    },
    markUnavailable(userId: string, startsAt: string, endsAt: string, reason: string | null) {
      state.unavailabilities.push({
        id: nextId('unavailability'),
        teamId: GAME_ROSTER_MSW.teamId,
        userId,
        startsAt,
        endsAt,
        reason,
        actorUserId: GAME_ROSTER_MSW.viewerUserId,
        actorRole: 'TEAM_MANAGER',
        createdAt: at(),
        revokedAt: null,
      });
    },
    /** 다른 운영진이 먼저 뺀 것처럼 서버 상태만 바꾼다. */
    excludeAsTeamManager(gameId: string, userId: string, reason: string | null) {
      exclude(gameId, userId, reason, 'TEAM_MANAGER');
    },
  };
}

export const v1GameRosterMswHandlers = createV1GameRosterMswHandlers().handlers;
