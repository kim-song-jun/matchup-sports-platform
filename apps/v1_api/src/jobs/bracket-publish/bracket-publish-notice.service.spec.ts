import { V1CompetitionKind } from '@prisma/client';
import { notificationInserts } from '../../../test/helpers/notification-insert-store';
import { BRACKET_PUBLISH_NOTICE_TYPE, BracketPublishNoticeService, scheduleBracketPublishNotice } from './bracket-publish-notice.service';

type Row = Record<string, unknown>;

const TOURNAMENT_ID = 'comp-1';
const SCHEDULED_AT = new Date('2026-12-03T00:00:00.000Z');
const KICKOFF = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000);

/** Evaluates only the where shapes this handler path uses: equality, null, in, notIn, not, AND, OR. */
function matches(row: Row, where: Row): boolean {
  return Object.entries(where).every(([key, expected]) => {
    if (key === 'AND') return (expected as Row[]).every((part) => matches(row, part));
    if (key === 'OR') return (expected as Row[]).some((part) => matches(row, part));
    if (expected instanceof Date) return row[key] instanceof Date && row[key].getTime() === expected.getTime();
    if (expected !== null && typeof expected === 'object') {
      const filter = expected as { in?: unknown[]; notIn?: unknown[]; not?: unknown };
      if (filter.in !== undefined) return filter.in.includes(row[key]);
      if (filter.notIn !== undefined) return !filter.notIn.includes(row[key]);
      if ('not' in filter) return row[key] !== filter.not;
      throw new Error(`unsupported filter on ${key}`);
    }
    return row[key] === expected;
  });
}

function fixture(id: string, host: string, away: string): Row {
  return {
    id,
    startAt: KICKOFF,
    placeName: '상암구장',
    updatedAt: new Date('2026-11-30T00:00:00Z'),
    hostTeamId: host,
    hostTeam: { name: `${host}-name` },
    approvedApplicantTeamId: away,
    approvedApplicantTeam: { name: `${away}-name` },
    deletedAt: null,
    status: 'matched',
    leagueId: null,
    tournamentId: TOURNAMENT_ID,
  };
}

function setup(tournament: Row | null) {
  const created: Row[] = [];
  const inserts = notificationInserts();
  const fixtures = [fixture('f1', 'team-a', 'team-b'), fixture('f2', 'team-c', 'team-d')];
  const memberships = [
    { teamId: 'team-a', userId: 'captain-a', role: 'owner' },
    { teamId: 'team-b', userId: 'captain-b', role: 'owner' },
    { teamId: 'team-c', userId: 'captain-c', role: 'owner' },
    { teamId: 'team-d', userId: 'captain-d', role: 'owner' },
  ];
  const tx = {
    v1Tournament: {
      findFirst: jest.fn(async ({ where }: { where: Row }) => (tournament !== null && matches(tournament, where) ? tournament : null)),
      updateMany: jest.fn(async ({ where }: { where: Row }) => ({ count: tournament !== null && matches(tournament, where) ? 1 : 0 })),
    },
    v1TeamMatch: { findMany: jest.fn(async ({ where }: { where: Row }) => fixtures.filter((row) => matches(row, where))) },
    v1TournamentRegistration: { findMany: jest.fn(async () => []) },
    v1TeamMembership: { findMany: jest.fn(async ({ where }: { where: Row }) => memberships.filter((row) => matches(row, { teamId: where.teamId }))) },
    v1NotificationPreference: { findMany: jest.fn(async () => []) },
    v1Notification: {
      findMany: jest.fn(async () => []),
      createManyAndReturn: jest.fn(async (args: Parameters<typeof inserts>[0]) => {
        const inserted = await inserts(args);
        created.push(...inserted);
        return inserted;
      }),
    },
  };
  return { tx, created };
}

const published = (extra: Row = {}): Row => ({
  id: TOURNAMENT_ID,
  title: '퀸즈컵',
  kind: V1CompetitionKind.regular_tournament,
  status: 'open',
  deletedAt: null,
  bracketPublishedAt: null,
  bracketPublishScheduledAt: SCHEDULED_AT,
  ...extra,
});

const claimFor = (scheduledAt: Date) => ({ payload: { tournamentId: TOURNAMENT_ID, scheduledAt: scheduledAt.toISOString() }, afterCommit: [] as Array<() => void> });

describe('scheduleBracketPublishNotice', () => {
  it('books one outbox row due at the scheduled time, keyed by that time', async () => {
    const tx = { $executeRaw: jest.fn().mockResolvedValue(1) };
    await scheduleBracketPublishNotice(tx as never, { tournamentId: TOURNAMENT_ID, scheduledAt: SCHEDULED_AT });

    const [, ...values] = tx.$executeRaw.mock.calls[0] as [TemplateStringsArray, ...unknown[]];
    expect(values).toContain(`bracket-publish-notice:${TOURNAMENT_ID}:2026-12-03T00:00:00.000Z`);
    expect(values).toContain(BRACKET_PUBLISH_NOTICE_TYPE);
    expect(values).toContain(SCHEDULED_AT);
    expect(JSON.parse(String(values.find((value) => typeof value === 'string' && value.startsWith('{'))))).toEqual({
      tournamentId: TOURNAMENT_ID,
      scheduledAt: '2026-12-03T00:00:00.000Z',
    });
  });

  it('gives a rescheduled time its own key so the old row cannot be mistaken for it', async () => {
    const tx = { $executeRaw: jest.fn().mockResolvedValue(1) };
    await scheduleBracketPublishNotice(tx as never, { tournamentId: TOURNAMENT_ID, scheduledAt: SCHEDULED_AT });
    await scheduleBracketPublishNotice(tx as never, { tournamentId: TOURNAMENT_ID, scheduledAt: new Date('2026-12-04T00:00:00.000Z') });
    await scheduleBracketPublishNotice(tx as never, { tournamentId: TOURNAMENT_ID, scheduledAt: SCHEDULED_AT });

    const keys = tx.$executeRaw.mock.calls.map(([, ...values]) => (values as string[]).find((value) => String(value).startsWith('bracket-publish-notice:')));
    expect(keys[0]).not.toBe(keys[1]);
    expect(keys[0]).toBe(keys[2]);
  });
});

describe('BracketPublishNoticeService handler', () => {
  const run = (tournament: Row | null, claim = claimFor(SCHEDULED_AT)) => {
    const harness = setup(tournament);
    const service = new BracketPublishNoticeService();
    return service.handler(claim as never, harness.tx as never).then(() => harness);
  };

  it('announces every fixture to the teams in it once the scheduled time has come — teams of other fixtures get their own, nobody else gets any', async () => {
    const { created } = await run(published());

    expect(created.map((row) => row.recipientUserId).sort()).toEqual(['captain-a', 'captain-b', 'captain-c', 'captain-d']);
    expect(created.every((row) => String(row.title).includes('정해졌어요'))).toBe(true);
    const targets = created.map((row) => `${String(row.recipientUserId)}:${String(row.targetId)}`).sort();
    expect(targets).toEqual([
      `captain-a:${TOURNAMENT_ID}:f1`,
      `captain-b:${TOURNAMENT_ID}:f1`,
      `captain-c:${TOURNAMENT_ID}:f2`,
      `captain-d:${TOURNAMENT_ID}:f2`,
    ]);
  });

  it('checks the schedule with a same-value write so it holds the tournament row until the delivery commits', async () => {
    const { tx } = await run(published());

    expect(tx.v1Tournament.updateMany).toHaveBeenCalledTimes(1);
    const [{ where, data }] = tx.v1Tournament.updateMany.mock.calls[0] as unknown as [{ where: { AND: Row[] }; data: Row }];
    expect(where.AND[1]).toMatchObject({ id: TOURNAMENT_ID, bracketPublishedAt: null, bracketPublishScheduledAt: SCHEDULED_AT });
    expect(data).toEqual({ bracketPublishScheduledAt: SCHEDULED_AT });
  });

  it('sends nothing for a time that was rescheduled — the old row finds the new time on the tournament', async () => {
    const { created, tx } = await run(published({ bracketPublishScheduledAt: new Date('2026-12-04T00:00:00.000Z') }));

    expect(created).toHaveLength(0);
    expect(tx.v1TeamMatch.findMany).not.toHaveBeenCalled();
  });

  it('sends nothing once the schedule was cancelled', async () => {
    const { created } = await run(published({ bracketPublishScheduledAt: null }));
    expect(created).toHaveLength(0);
  });

  it('sends nothing when the bracket was published immediately in the meantime — that publish already announced it', async () => {
    const { created } = await run(published({ bracketPublishedAt: new Date('2026-12-01T00:00:00Z'), bracketPublishScheduledAt: null }));
    expect(created).toHaveLength(0);
  });

  it('sends nothing for a bracket that carries a publish time even if its schedule is still recorded', async () => {
    const { created } = await run(published({ bracketPublishedAt: new Date('2026-12-01T00:00:00Z') }));
    expect(created).toHaveLength(0);
  });

  it('sends nothing for a tournament that was deleted', async () => {
    expect((await run(published({ deletedAt: new Date('2026-12-02T00:00:00Z') }))).created).toHaveLength(0);
    expect((await run(null)).created).toHaveLength(0);
  });

  it('treats the bracket as published at the scheduled time even if this process clock reads a moment earlier', async () => {
    const future = new Date(Date.now() + 5_000);
    const { created } = await run(published({ bracketPublishScheduledAt: future }), claimFor(future));
    expect(created).toHaveLength(4);
  });

  it('rejects a payload that does not name the tournament and the scheduled time', async () => {
    const service = new BracketPublishNoticeService();
    await expect(service.handler({ payload: { tournamentId: TOURNAMENT_ID } } as never, setup(null).tx as never)).rejects.toThrow('malformed');
  });
});
