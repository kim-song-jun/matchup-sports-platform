import { GameResultBracketProjectionService } from './game-result-bracket-projection.service';
import type { OfficialRevisionRow, OfficialScore } from './game-result-official-projection.types';
import * as sixTeamState from '../tournaments/six-team/six-team-state';
import { notificationInserts } from '../../test/helpers/notification-insert-store';

const SOURCE = 'team-match-source';
const TARGET = 'team-match-target';
const TOURNAMENT = 'tournament-1';
const HOME_REG = 'registration-home';
const AWAY_REG = 'registration-away';

function revisionRow(overrides: Partial<OfficialRevisionRow> = {}): OfficialRevisionRow {
  return {
    revisionId: 'revision-1', gameId: 'game-source', revision: 1,
    score: { home: 1, away: 1 }, sourceHash: 'hash-1', playedAt: new Date('2026-07-31T09:00:00Z'),
    officialAt: new Date('2026-08-01T00:00:00Z'), reason: null, outcomeReason: 'NORMAL', sourceType: 'TEAM_MATCH',
    currentOfficialRevisionId: 'revision-1', tournamentId: TOURNAMENT,
    teamMatchId: SOURCE, tournamentTeamMatchId: SOURCE, teamMatchTournamentId: TOURNAMENT,
    leagueId: null, homeTeamId: 'team-home', awayTeamId: 'team-away', visibility: 'LIVE', ...overrides,
  };
}

type TargetAfterState = { hostTeamId: string | null; approvedApplicantTeamId: string | null; startAt: Date | null };

interface TxOptions {
  /** What the notice reads back for the target fixture after advancement wrote to it. */
  target?: TargetAfterState;
  tournament?: Record<string, unknown>;
  /** Replaces the advancement edge rows; an empty list models a result that feeds no later fixture. */
  edges?: unknown[];
  /** The tournament runs a ranked six-team bracket, whose semifinal and final are recomputed as a whole. */
  sixTeam?: boolean;
}

const KICKOFF = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
const PUBLISHED_TOURNAMENT = {
  id: TOURNAMENT,
  title: '퀸즈컵',
  kind: 'regular_tournament',
  bracketPublishedAt: new Date('2026-11-30T00:00:00Z'),
  bracketPublishScheduledAt: null,
};

function makeTx(options: TxOptions = {}) {
  const target = options.target ?? { hostTeamId: 'team-home', approvedApplicantTeamId: null, startAt: null };
  const created: Array<Record<string, unknown>> = [];
  const inserts = notificationInserts();
  const memberships = [
    { teamId: 'team-home', userId: 'captain-home', role: 'owner' },
    { teamId: 'team-away', userId: 'captain-away', role: 'owner' },
    { teamId: 'team-other', userId: 'captain-other', role: 'owner' },
  ];
  const queryRaw = jest.fn()
    // source lock: Game, Details, TeamMatch, sides
    .mockResolvedValueOnce([{ id: 'game-source', teamMatchId: SOURCE, gameState: 'ENDED' }])
    .mockResolvedValueOnce([{ teamMatchId: SOURCE, tournamentId: TOURNAMENT, homeRegistrationId: HOME_REG, awayRegistrationId: AWAY_REG }])
    .mockResolvedValueOnce([{ teamMatchId: SOURCE, tournamentId: TOURNAMENT, status: 'completed', hostTeamId: 'team-home', approvedApplicantTeamId: 'team-away', title: 'Source', startAt: null, endAt: null }])
    .mockResolvedValueOnce([{ id: 'home-side', gameId: 'game-source', sideKey: 'HOME', teamId: 'team-home', displayName: 'Home' }, { id: 'away-side', gameId: 'game-source', sideKey: 'AWAY', teamId: 'team-away', displayName: 'Away' }])
    // advancement edges
    .mockResolvedValueOnce(options.edges ?? [{ tournamentId: TOURNAMENT, sourceTeamMatchId: SOURCE, sourceOutcome: 'WINNER', targetTeamMatchId: TARGET, targetSide: 'HOME' }])
    // source registrations
    .mockResolvedValueOnce([{ id: HOME_REG, tournamentId: TOURNAMENT, status: 'confirmed', teamId: 'team-home', teamName: 'Home' }, { id: AWAY_REG, tournamentId: TOURNAMENT, status: 'confirmed', teamId: 'team-away', teamName: 'Away' }])
    // target lock: Game, Details, TeamMatch, sides
    .mockResolvedValueOnce([{ id: 'game-target', teamMatchId: TARGET, gameState: 'SCHEDULED' }])
    .mockResolvedValueOnce([{ teamMatchId: TARGET, tournamentId: TOURNAMENT, homeRegistrationId: null, awayRegistrationId: null }])
    .mockResolvedValueOnce([{ teamMatchId: TARGET, tournamentId: TOURNAMENT, status: 'matched', hostTeamId: null, approvedApplicantTeamId: null, title: 'Target', startAt: null, endAt: null }])
    .mockResolvedValueOnce([{ id: 'target-home-side', gameId: 'game-target', sideKey: 'HOME', teamId: null, displayName: null }, { id: 'target-away-side', gameId: 'game-target', sideKey: 'AWAY', teamId: null, displayName: null }])
    // target registration validation
    .mockResolvedValueOnce([{ id: HOME_REG, tournamentId: TOURNAMENT, status: 'confirmed', teamId: 'team-home', teamName: 'Home' }, { id: AWAY_REG, tournamentId: TOURNAMENT, status: 'confirmed', teamId: 'team-away', teamName: 'Away' }]);
  const tx = {
    $queryRaw: queryRaw,
    v1Tournament: {
      // Advancement asks for the six-team flag; the notice asks for the competition row.
      findFirst: jest.fn(async (args: { select?: Record<string, unknown> }) => (args.select?.sixTeamBracket === true ? { sixTeamBracket: options.sixTeam === true ? { rounds: [] } : null } : { ...PUBLISHED_TOURNAMENT, ...options.tournament })),
    },
    v1TeamMatch: {
      update: jest.fn(),
      findMany: jest.fn(async () => [{
        id: TARGET,
        startAt: target.startAt,
        placeName: '상암구장',
        updatedAt: new Date('2026-12-01T00:00:00Z'),
        hostTeamId: target.hostTeamId,
        hostTeam: target.hostTeamId === null ? null : { name: `${target.hostTeamId}-name` },
        approvedApplicantTeamId: target.approvedApplicantTeamId,
        approvedApplicantTeam: target.approvedApplicantTeamId === null ? null : { name: `${target.approvedApplicantTeamId}-name` },
      }]),
    },
    v1TournamentRegistration: { findMany: jest.fn().mockResolvedValue([]) },
    v1TeamMembership: { findMany: jest.fn(async ({ where }: { where: { teamId: { in: string[] } } }) => memberships.filter((row) => where.teamId.in.includes(row.teamId))) },
    v1NotificationPreference: { findMany: jest.fn().mockResolvedValue([]) },
    v1Notification: {
      findMany: jest.fn().mockResolvedValue([]),
      createManyAndReturn: jest.fn(async (args: Parameters<typeof inserts>[0]) => {
        const inserted = await inserts(args);
        created.push(...inserted);
        return inserted;
      }),
    },
    v1TournamentMatchDetails: { update: jest.fn() },
    v1GameLineup: {
      findMany: jest.fn().mockResolvedValue([]),
      updateMany: jest.fn(),
      create: jest.fn(),
    },
    v1TeamTacticsBoard: { deleteMany: jest.fn() },
    v1GameSide: { update: jest.fn() },
    v1GameRosterAdjustment: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
    v1Game: { update: jest.fn() },
    // 진출한 사이드의 명단 재계산 이벤트(outbox). 실제 계산은 통합 스펙.
    $executeRaw: jest.fn().mockResolvedValue(1),
  };
  return Object.assign(tx as never, { created });
}

const noticed = (tx: { created: Array<Record<string, unknown>> }) => tx.created.map((row) => row.recipientUserId).sort();

describe('GameResultBracketProjectionService canonical TeamMatch projection', () => {
  const service = new GameResultBracketProjectionService();

  it('uses the canonical advancement path and applies a regulation winner', async () => {
    const tx = makeTx();
    await service.project(tx, revisionRow(), { home: 2, away: 1 });
    expect((tx as any).v1TournamentMatchDetails.update).toHaveBeenCalledWith(expect.objectContaining({ where: { teamMatchId: TARGET }, data: { homeRegistrationId: HOME_REG } }));
    expect((tx as any).v1TeamMatch.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: TARGET }, data: { hostTeamId: 'team-home' } }));
    // 진출한 경기의 명단 재계산 이벤트를 남긴다 — 운영 콘솔 저장이 막혀 있어 이것이 유일한 채움 경로다.
    // 이 트랜잭션은 원천 경기를 먼저 쥐고 있어 대상 경기 명단을 여기서 계산하지 않는다(교착 방지).
    const events = (tx as any).$executeRaw.mock.calls.map((call: unknown[]) => JSON.parse(String(call[6])));
    expect(events).toEqual([{ scope: 'game', gameId: 'game-target' }]);
    // 진출 팀이 아닌 옛 조정은 닫는다 — 같은 팀이 다시 배정돼도 옛 빼기가 되살아나지 않는다.
    expect((tx as any).v1GameRosterAdjustment.updateMany).toHaveBeenCalledWith({
      where: { gameId: 'game-target', sideId: 'target-home-side', revokedAt: null },
      data: { revokedAt: expect.any(Date), revokedByUserId: null, revokedByRole: 'SYSTEM' },
    });
  });

  it.each<OfficialScore>([
    { home: 1, away: 1 },
    { home: 1, away: 1, penalties: { home: 4, away: 4 } },
  ])('rejects an unresolved draw before assigning the target', async (score) => {
    const tx = makeTx();
    await expect(service.project(tx, revisionRow(), score)).rejects.toThrow('BRACKET_RESULT_DRAW_UNSUPPORTED');
    expect((tx as any).v1TournamentMatchDetails.update).not.toHaveBeenCalled();
  });

  it('uses the penalty winner for a tied canonical knockout match', async () => {
    const tx = makeTx();
    await service.project(tx, revisionRow(), { home: 1, away: 1, penalties: { home: 5, away: 4 } });
    expect((tx as any).v1TournamentMatchDetails.update).toHaveBeenCalledWith(expect.objectContaining({ data: { homeRegistrationId: HOME_REG } }));
  });

  it('fails closed for a noncanonical source', async () => {
    const tx = makeTx();
    await expect(service.project(tx, revisionRow({ sourceType: 'TOURNAMENT_FIXTURE' }), { home: 2, away: 1 })).rejects.toThrow('BRACKET_CANONICAL_SOURCE_REQUIRED');
  });

  it('does not project regular league TeamMatches without bracket Details', async () => {
    const tx = makeTx();
    await service.project(tx, revisionRow({ tournamentTeamMatchId: null, tournamentId: null, teamMatchTournamentId: TOURNAMENT, leagueId: TOURNAMENT }), { home: 2, away: 1 });
    expect((tx as any).$queryRaw).not.toHaveBeenCalled();
  });

  describe('schedule notice for the fixture a result advances into', () => {
    type Tx = { created: Array<Record<string, unknown>> };
    const run = async (options: TxOptions) => {
      const tx = makeTx(options);
      await service.project(tx, revisionRow(), { home: 2, away: 1 });
      return tx as unknown as Tx;
    };

    it('tells both teams when the opponent gets decided, and nobody from an unrelated team', async () => {
      const tx = await run({ target: { hostTeamId: 'team-home', approvedApplicantTeamId: 'team-away', startAt: KICKOFF } });

      expect(noticed(tx)).toEqual(['captain-away', 'captain-home']);
      expect(tx.created.every((row) => row.targetType === 'tournament' && row.targetId === `${TOURNAMENT}:${TARGET}`)).toBe(true);
    });

    it('tells only the advancing team while the opponent is still undecided', async () => {
      const tx = await run({ target: { hostTeamId: 'team-home', approvedApplicantTeamId: null, startAt: KICKOFF } });

      expect(noticed(tx)).toEqual(['captain-home']);
      expect(String(tx.created[0].body)).not.toContain('vs');
    });

    it('stays silent for a fixture that has no start time yet', async () => {
      const tx = await run({ target: { hostTeamId: 'team-home', approvedApplicantTeamId: 'team-away', startAt: null } });
      expect(tx.created).toHaveLength(0);
    });

    it('stays silent while the bracket is still a draft', async () => {
      const tx = await run({
        target: { hostTeamId: 'team-home', approvedApplicantTeamId: 'team-away', startAt: KICKOFF },
        tournament: { bracketPublishedAt: null },
      });
      expect(tx.created).toHaveLength(0);
    });

    it('stays silent for a result that feeds no later fixture', async () => {
      const tx = await run({ edges: [], target: { hostTeamId: 'team-home', approvedApplicantTeamId: 'team-away', startAt: KICKOFF } });
      expect(tx.created).toHaveLength(0);
    });

    describe('six-team bracket', () => {
      let sync: jest.SpyInstance;
      afterEach(() => sync.mockRestore());

      it('tells the teams of the semifinal and final the bracket recomputed, and nobody from an unrelated team', async () => {
        sync = jest.spyOn(sixTeamState, 'syncSixTeamBracket').mockResolvedValue([TARGET]);
        const tx = await run({ sixTeam: true, target: { hostTeamId: 'team-home', approvedApplicantTeamId: 'team-away', startAt: KICKOFF } });
        expect(sync).toHaveBeenCalledTimes(1);
        expect(noticed(tx)).toEqual(['captain-away', 'captain-home']);
      });

      it('stays silent when the bracket recomputed nothing, for example while a manual decision awaits review', async () => {
        sync = jest.spyOn(sixTeamState, 'syncSixTeamBracket').mockResolvedValue([]);
        const tx = await run({ sixTeam: true, target: { hostTeamId: 'team-home', approvedApplicantTeamId: 'team-away', startAt: KICKOFF } });
        expect(sync).toHaveBeenCalledTimes(1);
        expect(tx.created).toHaveLength(0);
      });
    });

    it('queues the push for after commit when the worker claim is given, and not before', async () => {
      const webPush = { sendToUser: jest.fn().mockResolvedValue(undefined) };
      const claim = { afterCommit: [] as Array<() => void> };
      const tx = makeTx({ target: { hostTeamId: 'team-home', approvedApplicantTeamId: 'team-away', startAt: new Date(Date.now() + 60 * 60 * 1000) } });
      jest.useFakeTimers({ now: new Date('2026-12-01T03:00:00Z'), doNotFake: ['nextTick', 'setImmediate'] });
      try {
        await new GameResultBracketProjectionService(webPush as never).project(tx, revisionRow(), { home: 2, away: 1 }, claim as never);
        expect(webPush.sendToUser).not.toHaveBeenCalled();
        expect(claim.afterCommit).toHaveLength(2);
      } finally {
        jest.useRealTimers();
      }
    });
  });
});
