import { V1GameEventType } from '@prisma/client';
import { liveGameEvents, loadLiveRecordGameIds } from './live-game-records';

const event = (id: string, type: V1GameEventType, reversesEventId: string | null = null, gameId = 'game-1') =>
  ({ id, gameId, type, reversesEventId });

describe('liveGameEvents', () => {
  it('되돌린 기록·정정 행만 남은 경기는 기록이 없다', () => {
    expect(liveGameEvents([
      event('goal', V1GameEventType.GOAL),
      event('card', V1GameEventType.CARD),
      event('time', V1GameEventType.TIME_CORRECTION),
      event('undo-goal', V1GameEventType.CORRECTION, 'goal'),
      event('undo-card', V1GameEventType.CORRECTION, 'card'),
    ])).toEqual([]);
  });

  it('되돌리지 않은 골이 하나라도 있으면 그 골은 살아 있다', () => {
    expect(liveGameEvents([
      event('cancelled', V1GameEventType.GOAL),
      event('undo', V1GameEventType.CORRECTION, 'cancelled'),
      event('alive', V1GameEventType.GOAL),
    ]).map((row) => row.id)).toEqual(['alive']);
  });
});

describe('loadLiveRecordGameIds', () => {
  it('살아 있는 기록이 있는 게임만 돌려준다', async () => {
    const findMany = jest.fn().mockResolvedValue([
      event('goal', V1GameEventType.GOAL, null, 'reverted'),
      event('undo', V1GameEventType.CORRECTION, 'goal', 'reverted'),
      event('alive', V1GameEventType.GOAL, null, 'recorded'),
    ]);
    const ids = await loadLiveRecordGameIds({ v1GameEvent: { findMany } } as never, ['reverted', 'recorded']);
    expect([...ids]).toEqual(['recorded']);
  });
});
