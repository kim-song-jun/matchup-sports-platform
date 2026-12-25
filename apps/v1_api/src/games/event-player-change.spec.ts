import { HttpException } from '@nestjs/common';
import type { Prisma, V1GameState } from '@prisma/client';
import { changeEventPlayer } from './event-player-change';
import { gameAuthorizationAction } from './games.service';

type Row = Record<string, unknown>;

const goal: Row = {
  id: 'goal-1', gameId: 'game-1', sequence: 3, type: 'GOAL', sideId: 'home',
  participantId: 'p-1', assistParticipantId: 'p-2', period: 1, clockMs: 60_000, payload: {},
};
const sides: Record<string, string> = { 'p-1': 'home', 'p-2': 'home', 'p-3': 'home', 'q-1': 'away' };

function harness(options: { target?: Row | null; reversed?: boolean; otherCards?: number; reversedCards?: number } = {}) {
  const updates: Row[] = [];
  const target = options.target === undefined ? goal : options.target;
  const tx = {
    v1GameEvent: {
      findFirst: async (args: { where: Row }) =>
        'reversesEventId' in args.where ? (options.reversed ? { id: 'reversal' } : null) : target,
      findMany: async () => Array.from({ length: options.otherCards ?? 0 }, (_, index) => ({ id: `card-${index}` })),
      count: async () => options.reversedCards ?? 0,
      update: async (args: { data: Row }) => {
        updates.push(args.data);
        return { ...target, ...args.data };
      },
    },
    v1GameParticipant: {
      findFirst: async (args: { where: { id: string } }) =>
        sides[args.where.id] === undefined ? null : { sideId: sides[args.where.id] },
    },
    v1Game: { update: async () => ({ version: 9, state: 'LIVE' }) },
  } as unknown as Prisma.TransactionClient;
  const roster = jest.fn().mockResolvedValue(undefined);
  const run = (participantId: string, gameState: V1GameState = 'LIVE') =>
    changeEventPlayer(tx, {
      gameId: 'game-1', gameState, eventId: 'goal-1', participantId, assertInCurrentRoster: roster,
      now: new Date('2026-12-24T06:00:00.000Z'),
    });
  return { run, updates, roster };
}

async function code(operation: Promise<unknown>): Promise<unknown> {
  try {
    await operation;
  } catch (error) {
    return ((error as HttpException).getResponse() as { code: string }).code;
  }
  return null;
}

describe('changeEventPlayer', () => {
  it('선수만 바꾸고 이전 선수를 이력에 남긴다', async () => {
    const { run, updates, roster } = harness();
    const result = await run('p-3');
    expect(updates).toEqual([
      {
        participantId: 'p-3',
        payload: { playerChanges: [{ previousParticipantId: 'p-1', changedAt: '2026-12-24T06:00:00.000Z' }] },
      },
    ]);
    expect(result.version).toBe(9);
    expect(roster).toHaveBeenCalledWith('p-3');
  });

  it('어시스트한 선수로 바꾸면 그 골의 어시스트를 비운다', async () => {
    const { run, updates } = harness();
    const result = await run('p-2');
    expect(updates[0]).toMatchObject({ participantId: 'p-2', assistParticipantId: null });
    expect(result.change).toMatchObject({ previousParticipantId: 'p-1', clearedAssistParticipantId: 'p-2' });
  });

  it('선수 모름 골에 선수를 넣으면 모름 표시를 지우고 앞선 이력은 지킨다', async () => {
    const earlier = { previousParticipantId: 'p-9', changedAt: 'x' };
    const { run, updates } = harness({
      target: { ...goal, participantId: null, assistParticipantId: null, payload: { anonymous: true, playerChanges: [earlier] } },
    });
    await run('p-3');
    expect(updates[0].payload).toEqual({
      playerChanges: [earlier, { previousParticipantId: null, changedAt: '2026-12-24T06:00:00.000Z' }],
    });
  });

  it.each<V1GameState>(['SCHEDULED', 'ENDED', 'CANCELLED'])('%s 경기는 거절한다', async (state) => {
    expect(await code(harness().run('p-3', state))).toBe('EVENT_PLAYER_CHANGE_NOT_LIVE');
  });

  it('일시 중지한 경기는 바꿀 수 있다', async () => {
    expect(await code(harness().run('p-3', 'PAUSED'))).toBeNull();
  });

  it('없는 기록·교체·취소한 기록·같은 선수·상대 팀 선수를 거절한다', async () => {
    expect(await code(harness({ target: null }).run('p-3'))).toBe('GAME_EVENT_NOT_FOUND');
    expect(await code(harness({ target: { ...goal, type: 'SUBSTITUTION' } }).run('p-3'))).toBe('EVENT_PLAYER_NOT_CHANGEABLE');
    expect(await code(harness({ reversed: true }).run('p-3'))).toBe('EVENT_ALREADY_REVERSED');
    expect(await code(harness().run('p-1'))).toBe('EVENT_PLAYER_UNCHANGED');
    expect(await code(harness().run('q-1'))).toBe('PARTICIPANT_SIDE_MISMATCH');
  });

  it('자책골은 점수를 얻은 팀의 상대 팀 선수만 받는다', async () => {
    const target = { ...goal, type: 'OWN_GOAL', participantId: null, assistParticipantId: null };
    expect(await code(harness({ target }).run('q-1'))).toBeNull();
    expect(await code(harness({ target }).run('p-3'))).toBe('PARTICIPANT_SIDE_MISMATCH');
  });

  it('다른 카드가 살아 있는 선수의 카드는 막고, 그 카드가 취소됐으면 허용한다', async () => {
    const target = { ...goal, type: 'CARD', assistParticipantId: null, payload: { card: 'YELLOW' } };
    expect(await code(harness({ target, otherCards: 1 }).run('p-3'))).toBe('EVENT_PLAYER_CARD_CONFLICT');
    expect(await code(harness({ target, otherCards: 1, reversedCards: 1 }).run('p-3'))).toBeNull();
  });

  it('기록 취소와 같은 권한을 쓴다', () => {
    expect(gameAuthorizationAction('event_player_change')).toBe('event_reverse');
  });
});
