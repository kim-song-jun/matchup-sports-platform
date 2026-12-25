import type { V1LeagueFixture } from '@/types/league-match';

export type LeagueTeamRemovalEffect = {
  /** 경기는 남고 이 팀의 자리만 비워진다. */
  readonly releasedCount: number;
  readonly cancelledCount: number;
};

/** 서버의 시작 판정(`isSlotFixtureStarted`)과 같다 — 게임이 없는 경기도 시작한 것으로 본다. */
function isStarted(fixture: V1LeagueFixture): boolean {
  return fixture.gameState !== 'SCHEDULED' || fixture.resultStage === 'official';
}

/**
 * 팀을 빼면 그 팀의 경기가 어떻게 되는지 센다. 서버는 자리 단위로 정한다 — 자리를 쓰는 경기가 하나라도
 * 시작했으면 그 자리는 비우지 않고 그 자리의 경기를 취소한다. 자리 없는 경기는 항상 취소한다.
 */
export function leagueTeamRemovalEffect(fixtures: readonly V1LeagueFixture[], teamId: string): LeagueTeamRemovalEffect {
  const active = fixtures.filter((fixture) => fixture.status !== 'cancelled');
  const lockedSlotIds = new Set(active.filter(isStarted).flatMap((fixture) => [fixture.homeSlotId, fixture.awaySlotId]));
  let releasedCount = 0;
  let cancelledCount = 0;
  for (const fixture of active) {
    if (fixture.homeTeamId !== teamId && fixture.awayTeamId !== teamId) continue;
    const slotId = fixture.homeTeamId === teamId ? fixture.homeSlotId : fixture.awaySlotId;
    if (slotId != null && !lockedSlotIds.has(slotId)) releasedCount += 1;
    else cancelledCount += 1;
  }
  return { releasedCount, cancelledCount };
}
