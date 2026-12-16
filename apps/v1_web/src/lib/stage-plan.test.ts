import { describe, expect, it } from 'vitest';
import type { StagePlan } from '@/types/stage-plan';
import { stageOriginRankLabel, stagePlanCounts, stagePlanError } from './stage-plan';

describe('stage-plan client validation parity', () => {
  it('128강 토너먼트(128정원 · 127경기)를 허용하고 129팀 · 301경기 초과는 거절한다', () => {
    const ko128: StagePlan = {
      version: 1,
      stages: [{ key: 'main', name: '본선', pools: [{ key: 'ko', name: '128강 토너먼트', format: 'knockout', capacity: 128, legs: 1, sources: [] }] }],
    };
    expect(stagePlanCounts(ko128)).toEqual({ teams: 128, fixtures: 127 });
    expect(stagePlanError(ko128)).toBeNull();

    const overCap: StagePlan = {
      version: 1,
      stages: [{ key: 'main', name: '본선', pools: [{ key: 'ko', name: '초과', format: 'knockout', capacity: 129, legs: 1, sources: [] }] }],
    };
    expect(stagePlanError(overCap)).not.toBeNull();

    // 25팀 리그 1회전 = 25*24/2 = 300경기 허용, 26팀 리그 = 325경기 거절
    const league25: StagePlan = {
      version: 1,
      stages: [{ key: 'main', name: '리그', pools: [{ key: 'l', name: '풀리그', format: 'league', capacity: 25, legs: 1, sources: [] }] }],
    };
    expect(stagePlanCounts(league25).fixtures).toBe(300);
    expect(stagePlanError(league25)).toBeNull();

    const league26: StagePlan = {
      version: 1,
      stages: [{ key: 'main', name: '리그', pools: [{ key: 'l', name: '풀리그', format: 'league', capacity: 26, legs: 1, sources: [] }] }],
    };
    expect(stagePlanCounts(league26).fixtures).toBe(325);
    expect(stagePlanError(league26)).toContain('300경기');
  });

  it('knockoutStopAt 중도 종료와 승자·패자(1..capacity) 연결 경기 수를 계산·검증한다', () => {
    const sixStop3: StagePlan = {
      version: 1,
      stages: [
        { key: 's1', name: '1라운드', pools: [{ key: 'ko6', name: '6강 단판', format: 'knockout', capacity: 6, legs: 1, knockoutStopAt: 3, sources: [] }] },
        {
          key: 's2',
          name: '결선',
          pools: [
            { key: 'win', name: '승자 리그', format: 'league', capacity: 3, legs: 1, overallRankStart: 1, sources: [{ poolKey: 'ko6', rank: 1 }, { poolKey: 'ko6', rank: 2 }, { poolKey: 'ko6', rank: 3 }] },
            { key: 'lose', name: '패자 리그', format: 'league', capacity: 3, legs: 1, overallRankStart: 4, sources: [{ poolKey: 'ko6', rank: 4 }, { poolKey: 'ko6', rank: 5 }, { poolKey: 'ko6', rank: 6 }] },
          ],
        },
      ],
    };
    expect(stagePlanCounts(sixStop3)).toEqual({ teams: 6, fixtures: 9 });
    expect(stagePlanError(sixStop3)).toBeNull();

    // knockoutStopAt + thirdPlace 동시 설정은 거절
    const badStop = structuredClone(sixStop3);
    badStop.stages[0].pools[0].thirdPlace = true;
    expect(stagePlanError(badStop)).toContain('중도 종료');

    // knockoutStopAt >= capacity 거절
    const badStopRange = structuredClone(sixStop3);
    badStopRange.stages[0].pools[0].knockoutStopAt = 6;
    expect(stagePlanError(badStopRange)).toContain('중도 종료');
  });

  it('8강 토너먼트 탈락 5~8위 순위 연결과 directEntry 시드 직행 팀 수 합산(stage0 + directEntry === teamCount)을 검증한다', () => {
    const consolation: StagePlan = {
      version: 1,
      stages: [
        { key: 's1', name: '본선', pools: [{ key: 'ko8', name: '8강', format: 'knockout', capacity: 8, legs: 1, thirdPlace: true, sources: [] }] },
        {
          key: 's2',
          name: '순위전',
          pools: [
            { key: 'c58', name: '5~8위 리그', format: 'league', capacity: 4, legs: 1, overallRankStart: 5, sources: [{ poolKey: 'ko8', rank: 5 }, { poolKey: 'ko8', rank: 6 }, { poolKey: 'ko8', rank: 7 }, { poolKey: 'ko8', rank: 8 }] },
          ],
        },
      ],
    };
    expect(stagePlanCounts(consolation)).toEqual({ teams: 8, fixtures: 14 });
    expect(stagePlanError(consolation)).toBeNull();

    const withDirectEntry: StagePlan = {
      version: 1,
      stages: [
        { key: 's1', name: '예선', pools: [{ key: 'q', name: '예선 토너먼트', format: 'knockout', capacity: 4, legs: 1, knockoutStopAt: 2, sources: [] }] },
        {
          key: 's2',
          name: '본선',
          pools: [
            {
              key: 'm',
              name: '본선 4강',
              format: 'knockout',
              capacity: 4,
              legs: 1,
              thirdPlace: true,
              overallRankStart: 1,
              sources: [
                { poolKey: 'q', rank: 1 },
                { poolKey: 'q', rank: 2 },
                { poolKey: '', rank: 1, directEntry: true },
                { poolKey: '', rank: 1, directEntry: true },
              ],
            },
          ],
        },
      ],
    };
    expect(stagePlanCounts(withDirectEntry)).toEqual({ teams: 6, fixtures: 6 });
    expect(stagePlanError(withDirectEntry, 6)).toBeNull();
    expect(stagePlanError(withDirectEntry, 4)).toContain('모집 팀 수');
  });

  it('stageOriginRankLabel 은 토너먼트 순위와 단판·탈락 라운드를 읽기 쉽게 표시한다', () => {
    expect(stageOriginRankLabel({ name: '8강', format: 'knockout', capacity: 8, thirdPlace: true }, 1)).toBe('8강 · 결승 승자 (1위)');
    expect(stageOriginRankLabel({ name: '8강', format: 'knockout', capacity: 8, thirdPlace: true }, 2)).toBe('8강 · 결승 패자 (2위)');
    expect(stageOriginRankLabel({ name: '8강', format: 'knockout', capacity: 8, thirdPlace: true }, 3)).toBe('8강 · 3·4위전 (3위)');
    expect(stageOriginRankLabel({ name: '8강', format: 'knockout', capacity: 8, thirdPlace: true }, 6)).toBe('8강 · 8강 탈락 조 (6위)');
    expect(stageOriginRankLabel({ name: '6강', format: 'knockout', capacity: 6, knockoutStopAt: 3 }, 2)).toBe('6강 · 단판 승자 (2위)');
    expect(stageOriginRankLabel({ name: '6강', format: 'knockout', capacity: 6, knockoutStopAt: 3 }, 5)).toBe('6강 · 단판 패자 (5위)');
  });
});
