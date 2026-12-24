import { Test } from '@nestjs/testing';
import {
  Prisma,
  V1AccountStatus,
  V1GameEventType,
  V1GameSourceType,
  V1GameState,
  V1OnboardingStatus,
} from '@prisma/client';
import type { V1AuthUser } from '../auth/v1-auth-user';
import { OperationAuditWriterService } from '../common/audit/operation-audit-writer.service';
import { PrismaService } from '../prisma/prisma.service';
import { TournamentStaffAccessService } from '../tournaments/staff/tournament-staff-access.service';
import { AppendGameEventDto } from './dto/game-event.dto';
import { GameTakeoverService } from './game-takeover.service';
import { canonicalGameCommandPayloadHash, GamesService } from './games.service';

const reader: V1AuthUser = {
  id: 'task8-retry-reader',
  email: null,
  accountStatus: V1AccountStatus.active,
  onboardingStatus: V1OnboardingStatus.completed,
};

type ImmutableEvent = Omit<
  AppendGameEventDto,
  'expectedVersion' | 'clientEventId' | 'takeoverToken'
>;

type RetryInput = {
  rebasedExpectedVersion: number;
  clientEventId: string;
  takeoverToken: string;
  payloadHash: string;
  event: ImmutableEvent;
};

function immutableEvent(payload: Record<string, unknown>): ImmutableEvent {
  return {
    type: V1GameEventType.PERIOD_START,
    sideId: 'task8-side',
    period: 1,
    clockMs: 0,
    // Fresh, call-time occurredAt: this helper is only for events that go
    // through the *live* appendEvent path, where Task 20's 30s server-clock
    // drift guard legitimately requires the client clock to agree with the
    // server right now.
    occurredAt: new Date().toISOString(),
    payload,
  };
}

/**
 * An event captured `minutesAgo` in the past and only ever submitted through
 * retryEvent (offline rebase), never through the live appendEvent path. This
 * simulates a genuine offline capture-then-sync gap: the client froze this
 * event's occurredAt while offline and is only now (minutes later) able to
 * reach the server. retryEvent must accept it -- the 30s clock-drift guard
 * applies to live captures only, not to replay of an already-frozen,
 * hash-pinned historical event.
 */
function offlineImmutableEvent(payload: Record<string, unknown>, minutesAgo = 5): ImmutableEvent {
  return {
    type: V1GameEventType.PERIOD_START,
    sideId: 'task8-side',
    period: 1,
    clockMs: 0,
    occurredAt: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
    payload,
  };
}

async function grantTakeover(service: GamesService, gameId: string): Promise<string> {
  const grant = await service.requestTakeover(reader, gameId, {
    clientInstanceId: 'task8-retry-client',
    lastSequence: 0,
  });
  return grant.takeoverToken;
}

function appendInput(
  clientEventId: string,
  event: ImmutableEvent,
  expectedVersion: number,
  takeoverToken: string,
): AppendGameEventDto {
  return { expectedVersion, clientEventId, takeoverToken, ...event };
}

function retryInput(
  clientEventId: string,
  event: ImmutableEvent,
  rebasedExpectedVersion: number,
  takeoverToken: string,
): RetryInput {
  return {
    rebasedExpectedVersion,
    clientEventId,
    takeoverToken,
    payloadHash: canonicalGameCommandPayloadHash(event),
    event,
  };
}

function requireRetryEvent(service: GamesService) {
  const retry = Reflect.get(service, 'retryEvent');
  if (typeof retry !== 'function') {
    throw new Error('Task 8 missing retryEvent service seam for offline rebase');
  }
  return retry;
}

async function retryEvent(
  service: GamesService,
  gameId: string,
  input: RetryInput,
): Promise<unknown> {
  const retry = requireRetryEvent(service);
  return Reflect.apply(retry, service, [reader, gameId, input]);
}

async function createTask8RetryService(lineupReady = true) {
  const state = {
    events: [] as Array<{
      id: string;
      gameId: string;
      sequence: number;
      clientEventId: string;
      payloadHash: string;
    }>,
    game: {
      id: 'task8-retry-game',
      sourceType: V1GameSourceType.TEAM_MATCH,
      teamMatchId: '80000000-0000-4000-8000-000000000002',
      state: V1GameState.LIVE as V1GameState,
      version: 0,
      lastSequence: 0,
      competitionConfigVersionId: 'task8-config',
    },
    idempotency: new Map<
      string,
      { payloadHash: string; responseStatus: number; responseBody: Record<string, unknown> }
    >(),
    /** When set, every transaction rejects with it before running any callback. */
    transactionError: null as Error | null,
  };

  const database = {
    async $transaction(callback: (transaction: unknown) => Promise<unknown>) {
      if (state.transactionError !== null) throw state.transactionError;
      return callback(database);
    },
    async $queryRaw(_query: TemplateStringsArray, ..._values: unknown[]) {
      return [];
    },
    v1Game: {
      async findUnique({ select, include }: { select?: Record<string, unknown>; include?: Record<string, unknown> }) {
        if (select?.lastSequence === true && Object.keys(select).length === 1) {
          return { lastSequence: state.game.lastSequence };
        }
        if (select?.teamMatch !== undefined) {
          return {
            sourceType: state.game.sourceType,
            teamMatch: {
              id: state.game.teamMatchId,
              tournamentId: null,
              leagueId: null,
              deletedAt: null,
              fieldId: null,
              status: 'matched',
              tournament: null,
              league: null,
              tournamentDetails: null,
            },
          };
        }
        if (include !== undefined) return {
          ...state.game, teamMatch: { leagueId: null, tournamentId: null },
          sides: [{ id: 'task8-side', teamId: 'task8-team' }, { id: 'task8-away-side', teamId: 'task8-away-team' }],
          lineups: (lineupReady ? ['task8-side', 'task8-away-side'] : ['task8-side']).map((sideId) => ({
            id: `${sideId}-lineup`, sideId, revision: 1, state: 'SUBMITTED', submittedAt: new Date(), invalidatedAt: null,
          })),
          participants: (lineupReady ? ['task8-side', 'task8-away-side'] : ['task8-side']).map((sideId) => ({
            id: `${sideId}-participant`, gameId: state.game.id, lineupId: `${sideId}-lineup`, sideId, userId: null,
            displayNameSnapshot: sideId, jerseyNumber: null, position: null, positionX: null, positionY: null,
            started: true, arrivedAt: null, createdAt: new Date(), updatedAt: new Date(),
          })),
          sharedRecord: null, resultRevisions: [],
        };
        return { ...state.game };
      },
      async update({ data }: { data: { lastSequence: number; version: { increment: number } } }) {
        state.game.lastSequence = data.lastSequence;
        state.game.version += data.version.increment;
        return { ...state.game };
      },
    },
    v1TeamMatch: {
      async findUnique() {
        return {
          id: state.game.teamMatchId,
          tournamentId: null,
          leagueId: null,
          deletedAt: null,
          fieldId: null,
          status: 'matched',
          hostTeamId: 'task8-team',
          approvedApplicantTeamId: 'task8-away-team',
          tournament: null,
          league: null,
          tournamentDetails: null,
        };
      },
    },
    v1GameEvent: {
      async findMany({ where }: { where: { gameId: string } }) {
        return state.events.filter((event) => event.gameId === where.gameId);
      },
      async create({
        data,
      }: {
        data: {
          gameId: string;
          sequence: number;
          clientEventId: string;
          payloadHash: string;
        };
      }) {
        // `receivedAt`/`reversesEventId` are never in `data` (the former is
        // a DB-side `@default(now())`, the latter simply isn't set on a
        // fresh append) — mirror what the REAL Prisma client returns for
        // them so this fake behaves like a genuine `.create()` call.
        // `GamesService.appendEvent`/`retryEvent` now read the created row
        // back (`toPersistedGameEvent`) to build the realtime broadcast
        // payload, and that read assumes real Prisma defaults are present.
        const event = { id: `event-${data.sequence}`, receivedAt: new Date(), reversesEventId: null, ...data };
        state.events.push(event);
        return event;
      },
    },
    v1AdminUser: {
      async findUnique() {
        return {
          adminRole: 'owner',
          status: 'active',
          revokedAt: null,
          updatedAt: new Date('2026-08-01T00:00:00.000Z'),
          user: { accountStatus: 'active' },
        };
      },
    },
    v1GamePeriod: {
      async findFirst() {
        return { id: 'task8-period' };
      },
    },
    v1GameSide: {
      async findFirst() {
        return { id: 'task8-side' };
      },
      async findMany() {
        return [{ id: 'task8-side' }, { id: 'task8-away-side' }];
      },
    },
    v1GameLineup: {
      async findMany() {
        return lineupReady
          ? [
              { id: 'task8-home-lineup', sideId: 'task8-side' },
              { id: 'task8-away-lineup', sideId: 'task8-away-side' },
            ]
          : [{ id: 'task8-home-lineup', sideId: 'task8-side' }];
      },
    },
    v1GameParticipant: {
      async findMany() {
        return lineupReady
          ? [{ sideId: 'task8-side' }, { sideId: 'task8-away-side' }]
          : [{ sideId: 'task8-side' }];
      },
    },
    v1IdempotencyRecord: {
      async findUnique({
        where,
      }: {
        where: {
          actorUserId_action_resourceType_resourceId_idempotencyKey: { idempotencyKey: string };
        };
      }) {
        return (
          state.idempotency.get(
            where.actorUserId_action_resourceType_resourceId_idempotencyKey.idempotencyKey,
          ) ?? null
        );
      },
      async create({
        data,
      }: {
        data: {
          idempotencyKey: string;
          payloadHash: string;
          responseStatus: number;
          responseBody: Record<string, unknown>;
        };
      }) {
        state.idempotency.set(data.idempotencyKey, {
          payloadHash: data.payloadHash,
          responseStatus: data.responseStatus,
          responseBody: data.responseBody,
        });
        return { id: data.idempotencyKey };
      },
    },
    v1OutboxEvent: {
      async create() {
        return { id: 'task8-outbox' };
      },
    },
    v1OperationAudit: {
      async findMany() {
        return [];
      },
      async create() {
        return { id: 'task8-audit' };
      },
    },
  };

  const moduleRef = await Test.createTestingModule({
    providers: [
      GamesService,
      GameTakeoverService,
      TournamentStaffAccessService,
      { provide: PrismaService, useValue: database },
      { provide: OperationAuditWriterService, useValue: new OperationAuditWriterService() },
    ],
  }).compile();

  return {
    service: moduleRef.get(GamesService),
    state,
    close: () => moduleRef.close(),
  };
}

describe('Task 8 offline event retry service contract', () => {
  it('rejects a live roster-dependent event while either lineup is incomplete', async () => {
    const fixture = await createTask8RetryService(false);
    const event: ImmutableEvent = {
      ...immutableEvent({ anonymous: true }),
      type: V1GameEventType.GOAL,
    };
    const takeoverToken = await grantTakeover(fixture.service, 'task8-retry-game');

    try {
      await expect(
        fixture.service.appendEvent(
          reader,
          'task8-retry-game',
          'task8-incomplete-roster-live-goal',
          appendInput('task8-incomplete-roster-live-goal', event, 0, takeoverToken),
        ),
      ).rejects.toMatchObject({
        status: 409,
        response: { code: 'ROSTER_INCOMPLETE' },
      });
      expect(fixture.state.events).toHaveLength(0);
    } finally {
      await fixture.close();
    }
  });

  it('rejects an unseen roster-dependent offline event while either lineup is incomplete', async () => {
    const fixture = await createTask8RetryService(false);
    const event: ImmutableEvent = {
      ...offlineImmutableEvent({ anonymous: true }),
      type: V1GameEventType.GOAL,
    };
    const takeoverToken = await grantTakeover(fixture.service, 'task8-retry-game');

    try {
      await expect(
        retryEvent(
          fixture.service,
          'task8-retry-game',
          retryInput('task8-incomplete-roster-goal', event, 0, takeoverToken),
        ),
      ).rejects.toMatchObject({
        status: 409,
        response: { code: 'ROSTER_INCOMPLETE' },
      });
      expect(fixture.state.events).toHaveLength(0);
    } finally {
      await fixture.close();
    }
  });

  it('Task 8 PIN replays an identical ordinary append once and conflicts on a changed payload', async () => {
    const fixture = await createTask8RetryService();
    const event = immutableEvent({ source: 'offline' });
    const initialToken = await grantTakeover(fixture.service, 'task8-retry-game');
    const original = appendInput('task8-pin-client-event', event, 0, initialToken);

    try {
      const first = await fixture.service.appendEvent(
        reader,
        'task8-retry-game',
        original.clientEventId,
        original,
      );
      const replay = await fixture.service.appendEvent(
        reader,
        'task8-retry-game',
        original.clientEventId,
        original,
      );

      expect(first).toEqual(
        expect.objectContaining({ clientEventId: original.clientEventId, sequence: 1, replayed: false }),
      );
      expect(replay).toEqual({ ...first, replayed: true });
      expect(fixture.state.events.map((stored) => stored.sequence)).toEqual([1]);
      await expect(
        fixture.service.appendEvent(
          reader,
          'task8-retry-game',
          original.clientEventId,
          appendInput(
            original.clientEventId,
            immutableEvent({ source: 'changed' }),
            1,
            'initial-token',
          ),
        ),
      ).rejects.toMatchObject({
        status: 409,
        response: { code: 'IDEMPOTENCY_PAYLOAD_CONFLICT' },
      });
      expect(fixture.state.events.map((stored) => stored.sequence)).toEqual([1]);
    } finally {
      await fixture.close();
    }
  });

  it('Task 8 RED replays an existing immutable offline event at the rebased version despite a fresh takeover token', async () => {
    const fixture = await createTask8RetryService();
    const event = immutableEvent({ source: 'offline' });
    const initialToken = await grantTakeover(fixture.service, 'task8-retry-game');
    const original = appendInput('task8-retry-existing', event, 0, initialToken);

    try {
      const initial = await fixture.service.appendEvent(
        reader,
        'task8-retry-game',
        original.clientEventId,
        original,
      );
      const replay = await retryEvent(
        fixture.service,
        'task8-retry-game',
        retryInput(original.clientEventId, event, 1, 'fresh-reacquired-token'),
      );

      expect(replay).toEqual(
        expect.objectContaining({
          clientEventId: original.clientEventId,
          sequence: initial.sequence,
          version: initial.version,
          replayed: true,
        }),
      );
      expect(fixture.state.events.map((stored) => stored.sequence)).toEqual([1]);
      expect(fixture.state.game.version).toBe(1);
      await expect(
        retryEvent(
          fixture.service,
          'task8-retry-game',
          retryInput(
            original.clientEventId,
            immutableEvent({ source: 'changed' }),
            1,
            'fresh-reacquired-token',
          ),
        ),
      ).rejects.toMatchObject({
        status: 409,
        response: { code: 'IDEMPOTENCY_PAYLOAD_CONFLICT' },
      });
      expect(fixture.state.events.map((stored) => stored.sequence)).toEqual([1]);
      expect(fixture.state.game.version).toBe(1);
    } finally {
      await fixture.close();
    }
  });

  it('Task 8 RED appends one unseen immutable offline event (captured minutes ago, a real offline gap) at the rebased version and replays its fresh-token retry', async () => {
    const fixture = await createTask8RetryService();
    const initialEvent = immutableEvent({ source: 'online' });
    // Captured 5 minutes before this retry -- a real offline gap, not a
    // fresh call-time timestamp. This is the shape of a genuine offline
    // recovery: the guard must not reject it (Task 20 regression coverage).
    const unseenEvent = offlineImmutableEvent({ source: 'offline-unseen' }, 5);
    const initialToken = await grantTakeover(fixture.service, 'task8-retry-game');

    try {
      await fixture.service.appendEvent(
        reader,
        'task8-retry-game',
        'task8-retry-preexisting',
        appendInput('task8-retry-preexisting', initialEvent, 0, initialToken),
      );
      requireRetryEvent(fixture.service);
      await expect(
        retryEvent(
          fixture.service,
          'task8-retry-game',
          retryInput('task8-retry-unseen', unseenEvent, 0, 'fresh-stale-token'),
        ),
      ).rejects.toMatchObject({
        status: 409,
        response: { code: 'OFFLINE_EVENT_REBASE_CONFLICT' },
      });
      expect(fixture.state.events.map((stored) => stored.sequence)).toEqual([1]);
      expect(fixture.state.game.version).toBe(1);
      const rebasedToken = await grantTakeover(fixture.service, 'task8-retry-game');
      const firstRetry = await retryEvent(
        fixture.service,
        'task8-retry-game',
        retryInput('task8-retry-unseen', unseenEvent, 1, rebasedToken),
      );
      const replay = await retryEvent(
        fixture.service,
        'task8-retry-game',
        retryInput('task8-retry-unseen', unseenEvent, 2, 'fresh-token-two'),
      );

      expect(firstRetry).toEqual(
        expect.objectContaining({
          clientEventId: 'task8-retry-unseen',
          sequence: 2,
          version: 2,
          replayed: false,
        }),
      );
      expect(replay).toEqual(
        expect.objectContaining({
          clientEventId: 'task8-retry-unseen',
          sequence: 2,
          version: 2,
          replayed: true,
        }),
      );
      expect(fixture.state.events.map((stored) => stored.sequence)).toEqual([1, 2]);
      expect(fixture.state.game.version).toBe(2);
    } finally {
      await fixture.close();
    }
  });

  it('Task 20 accepts a long-delayed offline replay: retryEvent must not reject an event whose occurredAt is minutes in the past', async () => {
    // Regression for the Task 20 clock-drift guard being misapplied to
    // retryEvent. If assertClockNotDrifted() is ever reintroduced against
    // the immutable event's frozen occurredAt in retryEvent, this throws a
    // 422 CLOCK_DRIFT here instead of succeeding, since 10 minutes exceeds
    // the 30s live-capture tolerance -- offline recovery would be broken.
    const fixture = await createTask8RetryService();
    const capturedOffline = offlineImmutableEvent({ source: 'offline-recovery' }, 10);
    const takeoverToken = await grantTakeover(fixture.service, 'task8-retry-game');

    try {
      const result = await retryEvent(
        fixture.service,
        'task8-retry-game',
        retryInput('task8-offline-recovery', capturedOffline, 0, takeoverToken),
      );

      expect(result).toEqual(
        expect.objectContaining({
          clientEventId: 'task8-offline-recovery',
          sequence: 1,
          replayed: false,
        }),
      );
      expect(fixture.state.events.map((stored) => stored.sequence)).toEqual([1]);
    } finally {
      await fixture.close();
    }
  });

  it('끊겼다가 다시 보낸 기록도 팀 파울 여부는 카드에만 받는다', async () => {
    const fixture = await createTask8RetryService();
    const token = await grantTakeover(fixture.service, 'task8-retry-game');
    try {
      await expect(
        retryEvent(
          fixture.service,
          'task8-retry-game',
          retryInput('task8-team-foul', offlineImmutableEvent({ teamFoul: false }), 0, token),
        ),
      ).rejects.toMatchObject({ status: 422, response: { code: 'EVENT_INVALID' } });
      expect(fixture.state.events).toEqual([]);
    } finally {
      await fixture.close();
    }
  });

  it('Task 8 RED rejects a changed event with the original hash as OFFLINE_EVENT_REBASE_CONFLICT without mutation', async () => {
    const fixture = await createTask8RetryService();
    const originalEvent = immutableEvent({ source: 'offline' });
    const changedEvent = immutableEvent({ source: 'tampered' });
    const initialToken = await grantTakeover(fixture.service, 'task8-retry-game');

    try {
      await fixture.service.appendEvent(
        reader,
        'task8-retry-game',
        'task8-retry-conflict',
        appendInput('task8-retry-conflict', originalEvent, 0, initialToken),
      );
      const malformedRetry = retryInput(
        'task8-retry-conflict',
        changedEvent,
        1,
        'fresh-reacquired-token',
      );
      malformedRetry.payloadHash = canonicalGameCommandPayloadHash(originalEvent);

      requireRetryEvent(fixture.service);
      await expect(
        retryEvent(fixture.service, 'task8-retry-game', malformedRetry),
      ).rejects.toMatchObject({
        status: 409,
        response: { code: 'OFFLINE_EVENT_REBASE_CONFLICT' },
      });
      expect(fixture.state.events.map((stored) => stored.sequence)).toEqual([1]);
      expect(fixture.state.game.version).toBe(1);
    } finally {
      await fixture.close();
    }
  });
});

/**
 * 사용자에게 그대로 보이는 거절 문구. 코드는 클라이언트가 분기하는 계약이고,
 * 문구는 운영 콘솔이 REST 실패를 `extractErrorMessage` 로 그대로 띄우는 화면의 계약이다.
 */
describe('거절 응답 문구 — 운영 콘솔이 그대로 보여 주는 한국어 안내', () => {
  const CONCURRENCY_MESSAGE = '동시에 처리된 요청이 있어요. 최신 상태를 다시 불러와 주세요.';
  const writeConflict = () =>
    new Prisma.PrismaClientKnownRequestError('Transaction failed due to a write conflict', {
      code: 'P2034',
      clientVersion: 'test',
    });

  it('이벤트 기록이 동시 커맨드와 부딪히면 409 COMMAND_CONCURRENCY_CONFLICT 를 한국어로 돌려준다', async () => {
    const fixture = await createTask8RetryService();
    const takeoverToken = await grantTakeover(fixture.service, 'task8-retry-game');
    fixture.state.transactionError = writeConflict();

    try {
      await expect(
        fixture.service.appendEvent(
          reader,
          'task8-retry-game',
          'task8-concurrent-append',
          appendInput('task8-concurrent-append', immutableEvent({}), 0, takeoverToken),
        ),
      ).rejects.toMatchObject({
        status: 409,
        response: { code: 'COMMAND_CONCURRENCY_CONFLICT', message: CONCURRENCY_MESSAGE },
      });
    } finally {
      await fixture.close();
    }
  });

  it('오프라인 이벤트 재전송이 동시 커맨드와 부딪혀도 같은 코드와 한국어 안내다', async () => {
    const fixture = await createTask8RetryService();
    const takeoverToken = await grantTakeover(fixture.service, 'task8-retry-game');
    fixture.state.transactionError = writeConflict();

    try {
      await expect(
        retryEvent(
          fixture.service,
          'task8-retry-game',
          retryInput('task8-concurrent-retry', offlineImmutableEvent({}), 0, takeoverToken),
        ),
      ).rejects.toMatchObject({
        status: 409,
        response: { code: 'COMMAND_CONCURRENCY_CONFLICT', message: CONCURRENCY_MESSAGE },
      });
    } finally {
      await fixture.close();
    }
  });

  it('참가자 신원 커맨드가 동시 커맨드와 부딪혀도 같은 코드와 한국어 안내다', async () => {
    const fixture = await createTask8RetryService();
    fixture.state.transactionError = writeConflict();
    const withParticipantCommand = Reflect.get(fixture.service, 'withParticipantCommand');

    try {
      await expect(
        Reflect.apply(withParticipantCommand, fixture.service, [
          {
            gameId: 'task8-retry-game',
            action: 'participant_identity',
            resourceId: 'task8-participant',
            expectedVersion: 0,
            headerIdempotencyKey: 'task8-concurrent-identity',
            bodyCommandId: 'task8-concurrent-identity',
            payload: {},
            resolveActor: async () => {
              throw new Error('transaction must fail before the actor is resolved');
            },
          },
          async () => ({}),
        ]),
      ).rejects.toMatchObject({
        status: 409,
        response: { code: 'COMMAND_CONCURRENCY_CONFLICT', message: CONCURRENCY_MESSAGE },
      });
    } finally {
      await fixture.close();
    }
  });

  it('서버 시각과 30초 넘게 어긋난 이벤트는 422 CLOCK_DRIFT 를 한국어로 돌려준다', async () => {
    const fixture = await createTask8RetryService();
    const takeoverToken = await grantTakeover(fixture.service, 'task8-retry-game');
    const stale = { ...offlineImmutableEvent({}, 2), type: V1GameEventType.PERIOD_START };

    try {
      await expect(
        fixture.service.appendEvent(
          reader,
          'task8-retry-game',
          'task8-clock-drift',
          appendInput('task8-clock-drift', stale, 0, takeoverToken),
        ),
      ).rejects.toMatchObject({
        status: 422,
        response: {
          code: 'CLOCK_DRIFT',
          message: '기록 시각이 서버 시각과 30초 넘게 차이 나요. 다시 시도해 주세요. 계속 같은 안내가 나오면 기기의 날짜와 시간을 확인해 주세요.',
        },
      });
      expect(fixture.state.events).toHaveLength(0);
    } finally {
      await fixture.close();
    }
  });

  it('끝난 경기에 이벤트를 기록하면 409 TERMINAL_GAME_IMMUTABLE 을 한국어로 돌려준다', async () => {
    const fixture = await createTask8RetryService();
    const takeoverToken = await grantTakeover(fixture.service, 'task8-retry-game');
    fixture.state.game.state = V1GameState.ENDED;

    try {
      await expect(
        fixture.service.appendEvent(
          reader,
          'task8-retry-game',
          'task8-terminal-append',
          appendInput('task8-terminal-append', immutableEvent({}), 0, takeoverToken),
        ),
      ).rejects.toMatchObject({
        status: 409,
        response: {
          code: 'TERMINAL_GAME_IMMUTABLE',
          message: '이미 끝났거나 취소된 경기는 기록을 바꿀 수 없어요.',
        },
      });
      expect(fixture.state.events).toHaveLength(0);
    } finally {
      await fixture.close();
    }
  });
});
