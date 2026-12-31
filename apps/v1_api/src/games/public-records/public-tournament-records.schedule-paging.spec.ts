import { ForbiddenException } from '@nestjs/common';
import type { PrismaService } from '../../prisma/prisma.service';
import type { TournamentStaffAccessService } from '../../tournaments/staff/tournament-staff-access.service';
import { decodeRecordCursor } from './public-cursor';
import { PublicTournamentRecordsService } from './public-tournament-records.service';

/**
 * getSchedule paging contract. The fake honours `select` and `teamMatchId: { in }`
 * on V1TournamentMatchDetails, so a field the light paging query forgets to read
 * surfaces as a changed response, and the snapshot pins the full response
 * produced before the two-phase load existed.
 */

const TOURNAMENT_ID = 'tournament-1';
const NOW = new Date('2026-12-20T03:30:00.000Z');

type Row = Record<string, unknown>;

function project(value: unknown, select: Row): unknown {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map((item) => project(item, select));
  const source = value as Row;
  const out: Row = {};
  for (const [key, spec] of Object.entries(select)) {
    if (spec === true) out[key] = source[key];
    else if (spec && typeof spec === 'object' && 'select' in spec) out[key] = project(source[key], (spec as { select: Row }).select);
  }
  return out;
}

const slot = (label: string) => ({
  kind: 'GROUP_RANK',
  displayLabel: label,
  position: 1,
  byeSortOrder: null,
  group: { name: 'A조', phase: 'group' },
  sourceGroup: null,
});

function game(id: string, options: {
  state: string;
  mode: 'LIVE' | 'STATUS_ONLY' | 'HIDDEN' | 'OFFICIAL_ONLY';
  official?: { home: number; away: number };
  periods?: Row[];
}) {
  const sides = [{ id: `${id}-h`, sideKey: 'HOME' }, { id: `${id}-a`, sideKey: 'AWAY' }];
  return {
    id,
    state: options.state,
    visibilityPolicy: { mode: options.mode, lineupAt: null },
    sides,
    lineups: [],
    participants: [
      { id: `${id}-p1`, sideId: `${id}-h`, lineupId: null, userId: `${id}-u1`, displayNameSnapshot: `${id} 홈선수`, jerseyNumber: 7 },
      { id: `${id}-p2`, sideId: `${id}-a`, lineupId: null, userId: null, displayNameSnapshot: `${id} 원정선수`, jerseyNumber: 9 },
    ],
    resultRevisions: options.official ? [{ state: 'OFFICIAL', score: options.official }] : [],
    currentOfficialRevision: options.official
      ? {
          state: 'OFFICIAL',
          supersedesId: null,
          officialAt: new Date('2026-12-20T02:00:00.000Z'),
          score: options.official,
          goalEvents: null,
          resultParticipants: [],
          mvpParticipantId: null,
          outcomeReason: 'NORMAL',
          outcomeNote: null,
          reason: null,
        }
      : null,
    periods: options.periods ?? [],
    competitionConfig: { periods: [{ minutes: 20 }, { minutes: 20 }], lineup: { substitutionMode: 'ROLLING' } },
  };
}

function detail(input: {
  id: string;
  groupId: string | null;
  round: string;
  fixtureNumber: number;
  startAt: string | null;
  fieldId: string | null;
  game: ReturnType<typeof game>;
  status?: string;
  advancementTargets?: Row[];
}): Row {
  const group = input.groupId === null ? null : { name: input.groupId === 'g-a' ? 'A조' : 'B조', phase: 'group' };
  return {
    teamMatchId: input.id,
    tournamentId: TOURNAMENT_ID,
    groupId: input.groupId,
    round: input.round,
    fixtureNumber: input.fixtureNumber,
    legNumber: 1,
    homeRegistrationId: `${input.id}-reg-h`,
    awayRegistrationId: `${input.id}-reg-a`,
    displayTitle: null,
    homeDisplayLabel: null,
    awayDisplayLabel: null,
    advancementTargets: input.advancementTargets ?? [],
    group,
    homeRegistration: { team: { id: `${input.id}-team-h`, name: `${input.id} 홈팀` } },
    awayRegistration: { team: { id: `${input.id}-team-a`, name: `${input.id} 원정팀` } },
    teamMatch: {
      startAt: input.startAt === null ? null : new Date(input.startAt),
      placeName: input.fieldId === null ? '시민운동장' : null,
      placeAddress: null,
      placeLatitude: null,
      placeLongitude: null,
      placeProvider: null,
      placeProviderId: null,
      status: input.status ?? 'scheduled',
      fieldId: input.fieldId,
      homeSlot: slot('A조 1위'),
      awaySlot: null,
      field: input.fieldId === null ? null : { id: input.fieldId, name: `${input.fieldId} 구장` },
      videos: [{ id: `${input.id}-video` }],
      game: input.game,
    },
  };
}

const livePeriods = [{ number: 1, state: 'LIVE', startedAt: new Date('2026-12-20T03:20:00.000Z'), endedAt: null, pausedTotalMs: 0, pausedAt: null }];

const DETAILS: Row[] = [
  detail({ id: 'fx-a2', groupId: 'g-a', round: 'group', fixtureNumber: 2, startAt: '2026-12-20T03:00:00.000Z', fieldId: 'field-1', game: game('game-a2', { state: 'LIVE', mode: 'LIVE', periods: livePeriods }) }),
  detail({ id: 'fx-a1', groupId: 'g-a', round: 'group', fixtureNumber: 1, startAt: '2026-12-20T03:00:00.000Z', fieldId: 'field-2', status: 'completed', game: game('game-a1', { state: 'ENDED', mode: 'LIVE', official: { home: 2, away: 1 } }) }),
  detail({ id: 'fx-b1', groupId: 'g-b', round: 'group', fixtureNumber: 3, startAt: '2026-12-20T04:00:00.000Z', fieldId: 'field-1', game: game('game-b1', { state: 'SCHEDULED', mode: 'OFFICIAL_ONLY' }) }),
  detail({ id: 'fx-b2', groupId: 'g-b', round: 'group', fixtureNumber: 4, startAt: '2026-12-20T04:30:00.000Z', fieldId: 'field-2', game: game('game-b2', { state: 'SCHEDULED', mode: 'HIDDEN' }) }),
  detail({ id: 'fx-c1', groupId: 'g-b', round: 'group', fixtureNumber: 5, startAt: '2026-12-20T05:00:00.000Z', fieldId: null, game: game('game-c1', { state: 'SCHEDULED', mode: 'STATUS_ONLY' }) }),
  detail({ id: 'fx-b3', groupId: 'g-b', round: 'group', fixtureNumber: 6, startAt: '2026-12-20T06:00:00.000Z', fieldId: 'field-2', game: game('game-b3', { state: 'SCHEDULED', mode: 'LIVE' }) }),
  detail({ id: 'fx-a3', groupId: 'g-a', round: 'group', fixtureNumber: 7, startAt: null, fieldId: 'field-1', game: game('game-a3', { state: 'SCHEDULED', mode: 'LIVE' }) }),
  detail({
    id: 'fx-f1',
    groupId: null,
    round: 'final',
    fixtureNumber: 1,
    startAt: null,
    fieldId: null,
    game: game('game-f1', { state: 'SCHEDULED', mode: 'LIVE' }),
    advancementTargets: [{ targetSide: 'HOME', sourceOutcome: 'WINNER', source: { round: 'semi_final', fixtureNumber: 1 } }],
  }),
];

const EVENTS = [
  { id: 'ev-1', gameId: 'game-a2', type: 'GOAL', sideId: 'game-a2-h', participantId: 'game-a2-p1', period: 1, clockMs: 60_000, sequence: 1, reversesEventId: null, correctsEventId: null, payload: null },
  { id: 'ev-2', gameId: 'game-a2', type: 'CARD', sideId: 'game-a2-a', participantId: 'game-a2-p2', period: 1, clockMs: 120_000, sequence: 2, reversesEventId: null, correctsEventId: null, payload: { card: 'YELLOW' } },
  { id: 'ev-3', gameId: 'game-a1', type: 'GOAL', sideId: 'game-a1-h', participantId: 'game-a1-p1', period: 1, clockMs: 30_000, sequence: 1, reversesEventId: null, correctsEventId: null, payload: null },
];

function fakePrisma(status: string, options: { hiddenOnHeavyRead?: string } = {}) {
  const detailCalls: Array<{ where: Row; heavy: boolean }> = [];
  const prisma = {
    v1Tournament: {
      async findFirst() {
        return {
          id: TOURNAMENT_ID,
          title: '페이징 대회',
          kind: 'regular_tournament',
          format: 'group_knockout',
          status,
          bracketPublishedAt: new Date('2026-01-01T00:00:00.000Z'),
          bracketPublishScheduledAt: null,
          showTeamFouls: false,
          teamFoulThreshold: null,
        };
      },
    },
    v1TournamentMatchDetails: {
      async findMany(args: { where: Row & { teamMatchId?: { in: string[] } }; select: Row }) {
        const teamMatchSelect = (args.select.teamMatch as { select: Row }).select;
        const gameSelect = (teamMatchSelect.game as { select: Row } | undefined)?.select;
        detailCalls.push({ where: args.where, heavy: gameSelect !== undefined && 'participants' in gameSelect });
        const ids = args.where.teamMatchId?.in;
        return DETAILS.filter((row) => ids === undefined || ids.includes(row.teamMatchId as string)).map((row) => {
          if (ids === undefined || row.teamMatchId !== options.hiddenOnHeavyRead) return project(row, args.select);
          // Policy flipped to HIDDEN between the paging read and the heavy read.
          const teamMatch = row.teamMatch as Row & { game: Row };
          const hidden = { ...row, teamMatch: { ...teamMatch, game: { ...teamMatch.game, visibilityPolicy: { mode: 'HIDDEN', lineupAt: null } } } };
          return project(hidden, args.select);
        });
      },
    },
    v1GameEvent: {
      async findMany(args: { where: { gameId: { in: string[] } | string; OR?: Array<Row> } }) {
        const gameIds = typeof args.where.gameId === 'string' ? [args.where.gameId] : args.where.gameId.in;
        return EVENTS.filter((event) => gameIds.includes(event.gameId)).filter((event) =>
          args.where.OR === undefined ||
          args.where.OR.some((clause) =>
            ((clause.type as { in?: string[] } | undefined)?.in?.includes(event.type) ?? false) ||
            ('reversesEventId' in clause && event.reversesEventId !== null),
          ),
        );
      },
    },
    v1TournamentStanding: {
      async findMany() {
        return [
          {
            groupId: 'g-a',
            registrationId: 'fx-a1-reg-h',
            points: 3, wins: 1, draws: 0, losses: 0, goalsFor: 2, goalsAgainst: 1, position: 1,
            group: { name: 'A조' },
            registration: { team: { id: 'fx-a1-team-h', name: 'fx-a1 홈팀', profile: { logoUrl: '/logo.png' } } },
          },
        ];
      },
    },
    v1TournamentGroup: {
      async findMany() {
        return [
          {
            id: 'g-b',
            name: 'B조',
            groupTeams: [{ registrationId: 'fx-b1-reg-h', registration: { team: { id: 'fx-b1-team-h', name: 'fx-b1 홈팀', profile: null } } }],
          },
        ];
      },
    },
    v1GameOperationFlag: { async findUnique() { return { value: 'on' }; } },
    v1UserProfile: {
      async findMany() {
        return [{ userId: 'game-a2-u1', realName: '김실명', displayName: null, nickname: '닉', tournamentRealNameVisible: true, deletedAt: null }];
      },
    },
    v1ParticipantIdentityLinkCurrent: { async findMany() { return []; } },
    v1ParticipantConsentSnapshot: { async findMany() { return []; } },
    v1UserRecordConsent: { async findMany() { return []; } },
  };
  return { prisma: prisma as unknown as PrismaService, detailCalls };
}

jest.mock('../../tournaments/slots/load-group-rank-preview', () => ({
  loadGroupStandingSummaries: jest.fn(async () => new Map()),
}));

// Field operator on field-1 only: no tournament-wide bypass, per-fixture bypass for field-1 rows.
const fieldOperatorAccess = {
  async assertAccess() {
    throw new ForbiddenException({ code: 'STAFF_SCOPE_DENIED' });
  },
  async resolveReadableFixtureIds(input: { fixtures: readonly { id: string; fieldId?: string | null }[] }) {
    return new Set(input.fixtures.filter((fixture) => fixture.fieldId === 'field-1').map((fixture) => fixture.id));
  },
} as unknown as TournamentStaffAccessService;

async function allPages(service: PublicTournamentRecordsService, query: { limit?: number; groupId?: string }, user?: { id: string }) {
  const pages = [];
  let cursor: string | undefined;
  do {
    const page = await service.getSchedule(TOURNAMENT_ID, { ...query, cursor }, user as never);
    pages.push(page);
    cursor = page.nextCursor ?? undefined;
  } while (cursor !== undefined && pages.length < 10);
  return pages;
}

describe('PublicTournamentRecordsService.getSchedule paging', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: NOW, doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate', 'setTimeout', 'setInterval'] });
  });
  afterEach(() => jest.useRealTimers());

  it('keeps every page identical to the pre-split response (anonymous, closed tournament)', async () => {
    const { prisma } = fakePrisma('closed');
    const pages = await allPages(new PublicTournamentRecordsService(prisma, {} as TournamentStaffAccessService), { limit: 2 });

    expect(pages).toHaveLength(3);
    expect(pages).toMatchSnapshot();
  });

  it('keeps group-filtered pages identical to the pre-split response', async () => {
    const { prisma } = fakePrisma('closed');
    const pages = await allPages(new PublicTournamentRecordsService(prisma, {} as TournamentStaffAccessService), { limit: 1, groupId: 'g-a' });

    expect(pages).toMatchSnapshot();
  });

  it('keeps field-scoped staff identity bypass identical on an open tournament', async () => {
    const { prisma } = fakePrisma('open');
    const pages = await allPages(new PublicTournamentRecordsService(prisma, fieldOperatorAccess), { limit: 2 }, { id: 'operator-1' });

    expect(pages).toMatchSnapshot();
  });

  it('drops a fixture hidden between the paging and heavy reads, keeping the cursor on the paged rows', async () => {
    const { prisma } = fakePrisma('closed', { hiddenOnHeavyRead: 'fx-a2' });
    const page = await new PublicTournamentRecordsService(prisma, {} as TournamentStaffAccessService).getSchedule(TOURNAMENT_ID, { limit: 2 });

    expect(page.items.map((item) => item.fixtureId)).toEqual(['fx-a1']);
    expect(decodeRecordCursor(page.nextCursor ?? undefined)).toEqual({ key: '2026-12-20T03:00:00.000Z', id: 'fx-a2' });
  });

  it('loads the heavy projection only for the current page plus unscheduled fixtures', async () => {
    const { prisma, detailCalls } = fakePrisma('closed');
    const service = new PublicTournamentRecordsService(prisma, {} as TournamentStaffAccessService);

    const first = await service.getSchedule(TOURNAMENT_ID, { limit: 2 });
    await service.getSchedule(TOURNAMENT_ID, { limit: 2, cursor: first.nextCursor ?? undefined });

    const heavy = detailCalls.filter((call) => call.heavy);
    expect(heavy.map((call) => [...((call.where.teamMatchId as { in: string[] }).in)].sort())).toEqual([
      ['fx-a1', 'fx-a2', 'fx-a3', 'fx-f1'],
      ['fx-a3', 'fx-b1', 'fx-c1', 'fx-f1'],
    ]);
    expect(detailCalls.filter((call) => !call.heavy)).toHaveLength(2);
  });
});
