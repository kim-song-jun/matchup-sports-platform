import { HttpException } from '@nestjs/common';
import type { Prisma, V1GameEventType, V1GameState } from '@prisma/client';
import { assertCardTeamFoulPayload, changeCardTeamFoul } from './event-team-foul-change';
import { gameAuthorizationAction } from './games.service';

type Row = Record<string, unknown>;

const yellow: Row = {
  id: 'card-1', gameId: 'game-1', sequence: 5, type: 'CARD', sideId: 'home',
  participantId: 'p-1', assistParticipantId: null, period: 1, clockMs: 60_000, payload: { card: 'YELLOW', teamFoul: true },
};

function harness(options: { target?: Row | null; reversed?: boolean; earlierCards?: Row[]; reversedYellows?: number } = {}) {
  const updates: Row[] = [];
  const target = options.target === undefined ? yellow : options.target;
  const tx = {
    v1GameEvent: {
      findFirst: async (args: { where: Row }) =>
        'reversesEventId' in args.where ? (options.reversed ? { id: 'reversal' } : null) : target,
      findMany: async () => options.earlierCards ?? [],
      count: async () => options.reversedYellows ?? 0,
      update: async (args: { data: Row }) => {
        updates.push(args.data);
        return { ...target, ...args.data };
      },
    },
    v1Game: { update: async () => ({ version: 9, state: 'LIVE' }) },
  } as unknown as Prisma.TransactionClient;
  const run = (teamFoul: boolean, gameState: V1GameState = 'LIVE') =>
    changeCardTeamFoul(tx, {
      gameId: 'game-1', gameState, eventId: 'card-1', teamFoul, now: new Date('2026-12-24T11:00:00.000Z'),
    });
  return { run, updates };
}

async function code(operation: Promise<unknown>): Promise<unknown> {
  try {
    await operation;
  } catch (error) {
    return ((error as HttpException).getResponse() as { code: string }).code;
  }
  return null;
}

const changedAt = '2026-12-24T11:00:00.000Z';
const red = { ...yellow, payload: { card: 'RED' } };
const earlierYellow = (id: string) => ({ id, payload: { card: 'YELLOW' } });

describe('changeCardTeamFoul', () => {
  it('카드의 다른 값은 그대로 두고 팀 파울 여부만 바꾸며 이력을 남긴다', async () => {
    const { run, updates } = harness();
    const result = await run(false);
    expect(updates).toEqual([
      { payload: { card: 'YELLOW', teamFoul: false, teamFoulChanges: [{ previousTeamFoul: true, changedAt }] } },
    ]);
    expect(result).toMatchObject({ version: 9, state: 'LIVE', change: { previousTeamFoul: true } });
  });

  it('이미 있던 이력과 선수 바꾸기 이력에 덧붙인다', async () => {
    const first = { previousTeamFoul: null, changedAt: '2026-12-24T10:00:00.000Z' };
    const playerChanges = [{ previousParticipantId: 'p-9', changedAt: '2026-12-24T10:00:00.000Z' }];
    const { run, updates } = harness({ target: { ...yellow, payload: { card: 'YELLOW', teamFoul: false, teamFoulChanges: [first], playerChanges } } });
    await run(true);
    expect(updates[0]).toEqual({
      payload: { card: 'YELLOW', teamFoul: true, teamFoulChanges: [first, { previousTeamFoul: false, changedAt }], playerChanges },
    });
  });

  it('고른 적 없는 카드(이전 기록)도 바꿀 수 있고 이전 값은 null 로 남는다', async () => {
    const { run, updates } = harness({ target: { ...yellow, payload: { card: 'YELLOW' } } });
    await run(false);
    expect(updates[0]).toEqual({ payload: { card: 'YELLOW', teamFoul: false, teamFoulChanges: [{ previousTeamFoul: null, changedAt }] } });
  });

  it.each(['SCHEDULED', 'ENDED', 'CANCELLED'] as V1GameState[])('%s 경기에서는 바꿀 수 없다', async (state) => {
    const { run, updates } = harness();
    expect(await code(run(false, state))).toBe('EVENT_TEAM_FOUL_CHANGE_NOT_LIVE');
    expect(updates).toEqual([]);
  });

  it('일시 중지한 경기에서는 바꿀 수 있다', async () => {
    const { run, updates } = harness();
    await run(false, 'PAUSED');
    expect(updates).toHaveLength(1);
  });

  it('없는 기록·카드가 아닌 기록·취소한 기록·같은 값은 거절한다', async () => {
    expect(await code(harness({ target: null }).run(false))).toBe('GAME_EVENT_NOT_FOUND');
    expect(await code(harness({ target: { ...yellow, type: 'FOUL' } }).run(false))).toBe('EVENT_TEAM_FOUL_NOT_CHANGEABLE');
    expect(await code(harness({ reversed: true }).run(false))).toBe('EVENT_ALREADY_REVERSED');
    expect(await code(harness().run(true))).toBe('EVENT_TEAM_FOUL_UNCHANGED');
  });

  it('옐로 2장 뒤의 레드는 거절하고, 그 옐로가 취소돼 1장이면 바꿀 수 있다', async () => {
    const earlierCards = [earlierYellow('y-1'), earlierYellow('y-2')];
    expect(await code(harness({ target: red, earlierCards }).run(false))).toBe('EVENT_TEAM_FOUL_NOT_CHANGEABLE');
    expect(await code(harness({ target: red, earlierCards, reversedYellows: 1 }).run(false))).toBeNull();
    expect(await code(harness({ target: red, earlierCards: [earlierYellow('y-1')] }).run(false))).toBeNull();
  });

  it('취소·선수 바꾸기와 같은 권한으로 판정한다', () => {
    expect(gameAuthorizationAction('event_team_foul_change')).toBe('event_reverse');
  });
});

describe('assertCardTeamFoulPayload', () => {
  const type = (value: string) => value as V1GameEventType;

  it('값이 없거나 카드의 참·거짓이면 통과한다', () => {
    expect(() => assertCardTeamFoulPayload(type('GOAL'), {})).not.toThrow();
    expect(() => assertCardTeamFoulPayload(type('CARD'), { card: 'YELLOW' })).not.toThrow();
    expect(() => assertCardTeamFoulPayload(type('CARD'), { card: 'YELLOW', teamFoul: false })).not.toThrow();
  });

  it('카드가 아니거나 참·거짓이 아니면 거절한다', () => {
    expect(() => assertCardTeamFoulPayload(type('FOUL'), { teamFoul: false })).toThrow(HttpException);
    expect(() => assertCardTeamFoulPayload(type('CARD'), { card: 'RED', teamFoul: 'no' })).toThrow(HttpException);
    expect(() => assertCardTeamFoulPayload(type('CARD'), { card: 'RED', teamFoul: null })).toThrow(HttpException);
  });
});
