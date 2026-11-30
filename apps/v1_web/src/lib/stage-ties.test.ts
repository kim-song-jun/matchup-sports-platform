import { describe, expect, it } from 'vitest';
import type { StagePlanView, StagePoolView } from '@/types/stage-plan';
import { pendingStageTieDecisions, unresolvedTiedTeamsByPool } from './stage-ties';

function pool(key: string, name: string, over: Partial<StagePoolView> = {}): StagePoolView {
  return {
    key, name, format: 'league', capacity: 2, legs: 1, sources: [], stageKey: 'main', stageName: '본선', stageIndex: 1,
    generated: true, assigned: false, complete: false, stale: false, started: false, sourceVersion: 'v1', candidates: [],
    registrationIds: [null, null], fixtureIds: [], slots: [], standings: [], ...over,
  };
}

/** 예선 A·E조 → 본선 2위 리그(A조 2위·E조 2위), 3위 리그(A조 3위·E조 3위). E조 2·3위가 완전 동률이다. */
function view(over: { autoAdvance?: boolean; second?: Partial<StagePoolView>; third?: Partial<StagePoolView> } = {}): StagePlanView {
  const a = pool('pre-a', 'A조', { stageKey: 'pre', stageName: '예선', stageIndex: 0, capacity: 4, registrationIds: ['a1', 'a2', 'a3', 'a4'], assigned: true, complete: true });
  const e = pool('pre-e', 'E조', { stageKey: 'pre', stageName: '예선', stageIndex: 0, capacity: 4, registrationIds: ['e1', 'e2', 'e3', 'e4'], assigned: true, complete: true });
  const second = pool('main-2', '2위 리그', { sources: [{ poolKey: 'pre-a', rank: 2 }, { poolKey: 'pre-e', rank: 2 }], candidates: [['a2'], ['e2', 'e3']], ...over.second });
  const third = pool('main-3', '3위 리그', { sources: [{ poolKey: 'pre-a', rank: 3 }, { poolKey: 'pre-e', rank: 3 }], candidates: [['a3'], ['e2', 'e3']], ...over.third });
  const pools = [a, e, second, third];
  return {
    revision: 3,
    config: { version: 1, autoAdvance: over.autoAdvance ?? true, stages: [{ key: 'pre', name: '예선', pools: [a, e] }, { key: 'main', name: '본선', pools: [second, third] }] },
    pools,
    registrations: [],
  };
}

describe('pendingStageTieDecisions — 자동 진출이 완전 동률로 멈춘 편성', () => {
  it('후보가 둘 이상인 자리가 있는 미배정 편성을 편성 이름과 함께 돌려준다', () => {
    expect(pendingStageTieDecisions(view())).toEqual([
      { poolKey: 'main-2', poolName: '2위 리그', stageName: '본선' },
      { poolKey: 'main-3', poolName: '3위 리그', stageName: '본선' },
    ]);
  });

  it('사유와 함께 확정한 편성은 빠지고 남은 편성만 남는다', () => {
    expect(pendingStageTieDecisions(view({ second: { assigned: true, registrationIds: ['a2', 'e2'] } })).map(t => t.poolKey)).toEqual(['main-3']);
  });

  it('초안 저장(미확정)은 결정이 아니라 계속 남는다', () => {
    expect(pendingStageTieDecisions(view({ second: { registrationIds: ['a2', 'e2'] } })).map(t => t.poolKey)).toEqual(['main-2', 'main-3']);
  });

  it('자동 진출이 꺼져 있으면 멈춘 것이 아니므로 없다', () => {
    expect(pendingStageTieDecisions(view({ autoAdvance: false }))).toEqual([]);
  });

  it('후보가 한 팀씩이거나 아직 결과 대기(빈 후보)면 동률이 아니다', () => {
    const settled = view({ second: { candidates: [['a2'], ['e2']] }, third: { candidates: [['a3'], []] } });
    expect(pendingStageTieDecisions(settled)).toEqual([]);
  });

  it('대진을 아직 만들지 않았거나 이미 시작한 편성은 고를 수 없어 알리지 않는다', () => {
    expect(pendingStageTieDecisions(view({ second: { generated: false }, third: { started: true } }))).toEqual([]);
  });
});

describe('unresolvedTiedTeamsByPool — 순위표에 「동률」로 보일 팀', () => {
  it('동률 팀은 그 팀들이 속한 출처 편성(E조)에만 표시하고 다른 편성에는 없다', () => {
    const tied = unresolvedTiedTeamsByPool(view());
    expect([...(tied.get('pre-e') ?? [])].sort()).toEqual(['e2', 'e3']);
    expect(tied.has('pre-a')).toBe(false);
    expect(tied.has('main-2')).toBe(false);
  });

  it('한 편성만 확정해도 다른 편성의 같은 동률이 남아 있으면 계속 동률이다', () => {
    const tied = unresolvedTiedTeamsByPool(view({ second: { assigned: true, registrationIds: ['a2', 'e2'] } }));
    expect([...(tied.get('pre-e') ?? [])].sort()).toEqual(['e2', 'e3']);
  });

  it('동률을 받는 편성을 모두 확정하면 순번으로 돌아간다', () => {
    const tied = unresolvedTiedTeamsByPool(view({ second: { assigned: true }, third: { assigned: true } }));
    expect(tied.size).toBe(0);
  });

  it('여러 조 비교(와일드카드) 동률은 조 안의 순위 동률이 아니라 표시하지 않는다', () => {
    const wildcard = view({ second: { sources: [{ poolKey: 'pre-a', rank: 2 }, { poolKey: 'pre-a', rank: 3, comparisonPoolKeys: ['pre-a', 'pre-e'], comparisonPosition: 1 }], candidates: [['a2'], ['a3', 'e3']] }, third: { candidates: [['a3'], ['e3']] } });
    expect(unresolvedTiedTeamsByPool(wildcard).size).toBe(0);
  });
});
