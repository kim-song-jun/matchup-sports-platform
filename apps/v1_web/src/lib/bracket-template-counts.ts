import type { BracketTemplateInput } from '@/types/api';

/** 서버 `BRACKET_TEMPLATE_MAX_FIXTURES` 와 같은 값 — 넘으면 422 `BRACKET_TEMPLATE_TOO_LARGE`. */
export const BRACKET_TEMPLATE_MAX_FIXTURES = 240;

/** 유연 토너먼트(2~128팀, 128강 포함) 최대 정원. */
export const FLEXIBLE_KNOCKOUT_MAX_TEAMS = 128;

export type TemplatePlanCounts = { groups: number; slots: number; fixtures: number; edges: number };

export type GroupKnockoutShape = {
  groupCount: number;
  teamsPerGroup: number;
  advancePerGroup: 1 | 2;
};

/** Exact group layouts the server can build for a given registered participant count. */
export function groupKnockoutShapes(teamCount: number): GroupKnockoutShape[] {
  const shapes: GroupKnockoutShape[] = [];
  for (let groupCount = 2; groupCount <= 8; groupCount += 1) {
    for (let teamsPerGroup = 3; teamsPerGroup <= 6; teamsPerGroup += 1) {
      if (groupCount * teamsPerGroup !== teamCount) continue;
      for (const advancePerGroup of [2, 1] as const) {
        const finalists = groupCount * advancePerGroup;
        if ([2, 4, 8, 16].includes(finalists)) {
          shapes.push({ groupCount, teamsPerGroup, advancePerGroup });
        }
      }
    }
  }
  return shapes;
}

/** Return a knockout preset only when the participant count exactly matches an existing format. */
export function recommendedKnockoutSize(teamCount: number): 4 | 8 | 12 | 16 | null {
  return ([4, 8, 12, 16] as const).find((size) => size === teamCount) ?? null;
}

// 첫 라운드부터 결승까지 경기 수.
const KNOCKOUT_ROUNDS: Readonly<Record<4 | 8 | 12 | 16, readonly number[]>> = {
  4: [2, 1],
  8: [4, 2, 1],
  12: [4, 4, 2, 1],
  16: [8, 4, 2, 1],
};

export function planBracketTemplateCounts(input: BracketTemplateInput): TemplatePlanCounts | null {
  if (input.kind === 'knockout') {
    const rounds = KNOCKOUT_ROUNDS[input.size];
    const third = input.thirdPlace ? 1 : 0;
    // 12강 → 8강은 8강 경기마다 12강 승자 한 명만 들어오고 나머지 한 자리는 부전승 자리라 연결이 경기 수와 같다.
    const edges = rounds.reduce((sum, count, index) => {
      if (index === 0) return sum;
      return sum + (input.size === 12 && index === 1 ? count : count * 2);
    }, 0);
    return {
      groups: rounds.length + third,
      slots: input.size,
      fixtures: rounds.reduce((sum, count) => sum + count, 0) + third,
      edges: edges + third * 2,
    };
  }
  if (input.kind === 'league') {
    return { groups: 1, slots: input.teamCount, fixtures: ((input.teamCount * (input.teamCount - 1)) / 2) * input.legs, edges: 0 };
  }
  // 결선 크기(조 수 x 진출 팀 수)가 2·4·8·16 이 아니거나 결승만인데 3·4위전이면 서버가 거절하는 조합 — 미리보기도 없다.
  if (input.qualificationMode === 'cross_group_round12') {
    if (input.groupCount !== 5 || input.teamsPerGroup !== 4 || input.advancePerGroup !== 2 || input.legs !== 1) return null;
    const knockout = planBracketTemplateCounts({ kind: 'knockout', size: 12, thirdPlace: input.thirdPlace })!;
    return { groups: knockout.groups + 5, slots: knockout.slots + 20, fixtures: knockout.fixtures + 30, edges: knockout.edges };
  }
  const size = input.groupCount * input.advancePerGroup;
  if (![2, 4, 8, 16].includes(size) || (size === 2 && input.thirdPlace)) return null;
  const split = input.lowerBracket === true;
  const fifth = input.fifthPlace ? 1 : 0;
  if (fifth && (split || input.groupCount !== 2 || input.advancePerGroup !== 2)) return null;
  if (split && (input.advancePerGroup !== 2 || ![2, 4, 8].includes(input.groupCount) || input.teamsPerGroup < 4)) return null;
  const third = input.thirdPlace ? 1 : 0;
  const bracketCount = split ? 2 : 1;
  const stageFixtures = input.groupCount * ((input.teamsPerGroup * (input.teamsPerGroup - 1)) / 2) * input.legs;
  return {
    groups: input.groupCount + fifth + (Math.log2(size) + third) * bracketCount,
    slots: input.groupCount * input.teamsPerGroup + size * bracketCount + 2 * fifth,
    fixtures: stageFixtures + fifth + (size - 1 + third) * bracketCount,
    // 결선 첫 라운드는 순위 자리가 대신해 연결선이 없다 — 둘째 라운드부터 양쪽 연결(size - 2) + 3·4위전 패자 2.
    edges: (size - 2 + third * 2) * bracketCount,
  };
}

export function exceedsFixtureLimit(counts: TemplatePlanCounts): boolean {
  return counts.fixtures > BRACKET_TEMPLATE_MAX_FIXTURES;
}

/** 2~128팀 자유 토너먼트의 그룹·자리·경기·연결 수를 계산한다. */
export function flexibleKnockoutCounts(teamCount: number, thirdPlace = false): (TemplatePlanCounts & { width: number; byes: number }) | null {
  if (!Number.isInteger(teamCount) || teamCount < 2 || teamCount > FLEXIBLE_KNOCKOUT_MAX_TEAMS) return null;
  const width = 2 ** Math.ceil(Math.log2(teamCount));
  const rounds = Math.log2(width);
  const third = thirdPlace && teamCount >= 4 ? 1 : 0;
  return {
    groups: rounds + third,
    slots: teamCount,
    fixtures: teamCount - 1 + third,
    edges: Math.max(0, teamCount - 2) + third * 2,
    width,
    byes: width - teamCount,
  };
}
