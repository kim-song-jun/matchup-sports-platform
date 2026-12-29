import { V1GameEventType } from '@prisma/client';
import { GamesService } from './games.service';

/** 연장은 승자를 내야 하는 경기가 동점일 때만 열린다(`start-period` 의 서버 가드). */
describe('GamesService — 연장전 시작 가드', () => {
  const guard = (phase: string, goals: string[]) => {
    const tx = {
      v1TournamentMatchDetails: { findUnique: jest.fn().mockResolvedValue({ group: { phase }, _count: { advancementSources: 0 } }) },
      v1GameSide: { findMany: jest.fn().mockResolvedValue([{ id: 'h', sideKey: 'HOME' }, { id: 'a', sideKey: 'AWAY' }]) },
      v1GameEvent: { findMany: jest.fn().mockResolvedValue(goals.map((sideId, index) => ({ id: `e${index}`, type: V1GameEventType.GOAL, sideId, reversesEventId: null }))) },
    };
    const service = Object.create(GamesService.prototype) as { assertExtraTimeOpen(tx: unknown, game: unknown): Promise<void> };
    return service.assertExtraTimeOpen(tx, { id: 'g', teamMatchId: 'm' });
  };

  it('토너먼트 동점이면 연다', async () => {
    await expect(guard('final', ['h', 'a'])).resolves.toBeUndefined();
  });

  it('승부가 났거나 조별리그면 거절한다', async () => {
    await expect(guard('final', ['h'])).rejects.toMatchObject({ response: { code: 'EXTRA_TIME_NOT_TIED' } });
    await expect(guard('group', [])).rejects.toMatchObject({ response: { code: 'EXTRA_TIME_NOT_ALLOWED' } });
  });
});
