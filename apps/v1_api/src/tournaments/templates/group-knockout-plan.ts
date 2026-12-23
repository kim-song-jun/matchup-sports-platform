import { appendFifthPlace } from './fifth-place';
import { UnprocessableEntityException } from '@nestjs/common';
import { buildLeagueFixtureRows } from '../league-fixture-generator.service';
import type {
  BracketTemplateInput,
  BracketTemplatePlan,
  PlanEdge,
  PlanFixture,
  PlanGroup,
  PlanSlot,
} from './bracket-template-plan';
import { FIXTURES_IN_PHASE, GROUP_NAME, ROUND_LABEL, type KnockoutPhase } from './knockout-phase-labels';
import { groupRankPairings } from './group-rank-pairings';
import { planKnockout } from './bracket-template-plan';

export type GroupKnockoutTemplateInput = Extract<BracketTemplateInput, { kind: 'group_knockout' }>;

type MainPhase = Extract<KnockoutPhase, 'round16' | 'quarter' | 'semi' | 'final'>;

const MAIN_CHAIN: readonly MainPhase[] = ['round16', 'quarter', 'semi', 'final'];
const FIRST_PHASE_BY_SIZE: Readonly<Record<number, MainPhase>> = { 16: 'round16', 8: 'quarter', 4: 'semi', 2: 'final' };

const stageGroupKey = (index: number) => `group:${index}`;
const entryKey = (group: number, position: number) => `entry:${group}:${position}`;
const rankKey = (group: number, rank: number) => `rank:${group}:${rank}`;
const knockoutGroupKey = (phase: KnockoutPhase) => `ko:${phase}`;
const knockoutFixtureKey = (phase: KnockoutPhase, index: number) => `fx:ko:${phase}:${index}`;

function unsupported(message: string): never {
  throw new UnprocessableEntityException({ code: 'BRACKET_TEMPLATE_UNSUPPORTED', message });
}

function assertSupported(input: GroupKnockoutTemplateInput): void {
  const { groupCount, teamsPerGroup, advancePerGroup, legs, thirdPlace, lowerBracket = false } = input;
  const inRange = (value: number, min: number, max: number) => Number.isInteger(value) && value >= min && value <= max;
  if (
    !inRange(groupCount, 2, 8) ||
    !inRange(teamsPerGroup, 3, 6) ||
    (advancePerGroup !== 1 && advancePerGroup !== 2) ||
    (legs !== 1 && legs !== 2)
  ) {
    unsupported('조는 2~8개, 조당 팀은 3~6팀, 진출은 1~2팀, 회전은 1~2회로 입력해 주세요.');
  }
  if (input.fifthPlace && (groupCount !== 2 || advancePerGroup !== 2 || lowerBracket || input.qualificationMode)) {
    unsupported('5·6위전은 두 조에서 각 2팀이 진출하고 하위 결선이 없을 때 만들 수 있어요.');
  }
  if (lowerBracket && (advancePerGroup !== 2 || ![2, 4, 8].includes(groupCount) || teamsPerGroup < 4)) {
    unsupported('상·하위 결선은 조 2·4·8개, 조당 4팀 이상, 조별 2팀 진출에서만 만들 수 있어요.');
  }
  if (input.qualificationMode === 'cross_group_round12') {
    if (lowerBracket) unsupported('조 간 성적 비교 12강과 상·하위 결선은 함께 만들 수 없어요.');
    if (groupCount !== 5 || teamsPerGroup !== 4 || advancePerGroup !== 2 || legs !== 1) {
      unsupported('조 간 성적 비교 12강은 5개 조·조당 4팀·1회전·조 1·2위 진출로 만들어 주세요.');
    }
  } else {
    groupRankPairings(groupCount, advancePerGroup as 1 | 2);
  }
  if (groupCount * advancePerGroup === 2 && thirdPlace) {
    unsupported('결선이 결승 한 경기뿐이면 3·4위전을 만들 수 없어요.');
  }
}

export function planGroupKnockoutTemplate(
  input: GroupKnockoutTemplateInput,
  ctx: { fixtureNumberOffset: number },
): BracketTemplatePlan {
  assertSupported(input);
  const { groupCount, teamsPerGroup, advancePerGroup, legs, thirdPlace, lowerBracket = false } = input;
  const size = groupCount * advancePerGroup;
  const mainPhases = input.qualificationMode === 'cross_group_round12' ? []
    : MAIN_CHAIN.slice(MAIN_CHAIN.indexOf(FIRST_PHASE_BY_SIZE[size]));
  const tracks = lowerBracket ? (['upper', 'lower'] as const) : (['overall'] as const);
  // 결승 다음이 3·4위전 — PR-1b/1c knockout 템플릿과 같은 번호·그룹 순서
  const phases: KnockoutPhase[] = thirdPlace ? [...mainPhases, 'third_place'] : [...mainPhases];

  const groups: PlanGroup[] = [];
  const slots: PlanSlot[] = [];
  for (let g = 0; g < groupCount; g += 1) {
    groups.push({
      key: stageGroupKey(g),
      name: `${String.fromCharCode(65 + g)}조`,
      phase: 'group',
      sortOrder: g,
      advanceCount: advancePerGroup,
      bracketTrack: 'overall',
    });
    for (let position = 1; position <= teamsPerGroup; position += 1) {
      slots.push({ key: entryKey(g, position), kind: 'ENTRY', groupKey: stageGroupKey(g), position, sourceGroupKey: null });
    }
  }
  if (input.qualificationMode !== 'cross_group_round12') for (const track of tracks) {
    for (const [index, phase] of phases.entries()) {
      const groupKey = track === 'overall' ? knockoutGroupKey(phase) : `${track}:${knockoutGroupKey(phase)}`;
      groups.push({
        key: groupKey,
        name: track === 'overall' ? GROUP_NAME[phase] : `${track === 'upper' ? '상위' : '하위'} ${GROUP_NAME[phase]}`,
        phase,
        sortOrder: index,
        advanceCount: null,
        bracketTrack: track,
      });
    }
    const firstPhase = phases[0];
    const firstGroupKey = track === 'overall' ? knockoutGroupKey(firstPhase) : `${track}:${knockoutGroupKey(firstPhase)}`;
    for (let g = 0; g < groupCount; g += 1) {
      for (let rank = 1; rank <= advancePerGroup; rank += 1) {
        const sourceRank = track === 'lower' ? rank + 2 : rank;
        slots.push({
          key: track === 'overall' ? rankKey(g, sourceRank) : `${track}:${rankKey(g, sourceRank)}`,
          kind: 'GROUP_RANK',
          groupKey: firstGroupKey,
          position: sourceRank,
          sourceGroupKey: stageGroupKey(g),
        });
      }
    }
  }

  const fixtures: PlanFixture[] = [];
  let lastNumber = ctx.fixtureNumberOffset;
  for (let g = 0; g < groupCount; g += 1) {
    const rows = buildLeagueFixtureRows({
      groupId: stageGroupKey(g),
      registrationIds: Array.from({ length: teamsPerGroup }, (_, index) => entryKey(g, index + 1)),
      legs,
      balanceHome: true,
      schedule: null,
      fixtureNumberOffset: lastNumber,
    });
    for (const row of rows) {
      fixtures.push({
        key: `fx:${row.groupId}:${row.fixtureNumber}`,
        groupKey: row.groupId,
        round: row.round,
        fixtureNumber: row.fixtureNumber,
        legNumber: row.legNumber,
        homeSlotKey: row.homeRegistrationId,
        awaySlotKey: row.awayRegistrationId,
      });
    }
    lastNumber += rows.length;
  }

  if (input.qualificationMode === 'cross_group_round12') {
    const knockout = planKnockout({ kind: 'knockout', size: 12, thirdPlace }, lastNumber);
    // 결선 ENTRY는 조별 ENTRY와 다른 진출 자리다. 기존 kind별 유일 제약을 유지한다.
    knockout.slots = knockout.slots.map((slot) => slot.kind === 'ENTRY'
      ? { ...slot, kind: 'GROUP_RANK', position: slot.position + 4 } : slot);
    return { groups: [...groups.filter((group) => group.phase === 'group'), ...knockout.groups],
      slots: [...slots, ...knockout.slots], fixtures: [...fixtures, ...knockout.fixtures],
      edges: knockout.edges, byeSlots: knockout.byeSlots };
  }
  const pairings = groupRankPairings(groupCount, advancePerGroup as 1 | 2);
  const edges: PlanEdge[] = [];
  for (const track of tracks) {
    const trackPrefix = track === 'overall' ? '' : `${track}:`;
    const firstPhase = phases[0];
    for (const phase of phases) {
      for (let index = 1; index <= FIXTURES_IN_PHASE[phase]; index += 1) {
        lastNumber += 1;
        const pair = phase === firstPhase ? pairings[index - 1] : null;
        fixtures.push({
          key: `${trackPrefix}${knockoutFixtureKey(phase, index)}`,
          groupKey: track === 'overall' ? knockoutGroupKey(phase) : `${track}:${knockoutGroupKey(phase)}`,
          round: ROUND_LABEL[phase],
          fixtureNumber: lastNumber,
          legNumber: 1,
          homeSlotKey: pair ? (track === 'overall' ? rankKey(pair[0].group, pair[0].rank) : `${track}:${rankKey(pair[0].group, track === 'lower' ? pair[0].rank + 2 : pair[0].rank)}`) : null,
          awaySlotKey: pair ? (track === 'overall' ? rankKey(pair[1].group, pair[1].rank) : `${track}:${rankKey(pair[1].group, track === 'lower' ? pair[1].rank + 2 : pair[1].rank)}`) : null,
        });
      }
    }
    for (let i = 0; i < mainPhases.length - 1; i += 1) {
      const from = mainPhases[i];
      const to = mainPhases[i + 1];
      for (let j = 1; j <= FIXTURES_IN_PHASE[to]; j += 1) {
        edges.push({ sourceFixtureKey: `${trackPrefix}${knockoutFixtureKey(from, 2 * j - 1)}`, outcome: 'WINNER', targetFixtureKey: `${trackPrefix}${knockoutFixtureKey(to, j)}`, targetSide: 'HOME' });
        edges.push({ sourceFixtureKey: `${trackPrefix}${knockoutFixtureKey(from, 2 * j)}`, outcome: 'WINNER', targetFixtureKey: `${trackPrefix}${knockoutFixtureKey(to, j)}`, targetSide: 'AWAY' });
      }
    }
    if (thirdPlace) {
      edges.push({ sourceFixtureKey: `${trackPrefix}${knockoutFixtureKey('semi', 1)}`, outcome: 'LOSER', targetFixtureKey: `${trackPrefix}${knockoutFixtureKey('third_place', 1)}`, targetSide: 'HOME' });
      edges.push({ sourceFixtureKey: `${trackPrefix}${knockoutFixtureKey('semi', 2)}`, outcome: 'LOSER', targetFixtureKey: `${trackPrefix}${knockoutFixtureKey('third_place', 1)}`, targetSide: 'AWAY' });
    }
  }

  const plan = { groups, slots, fixtures, edges, byeSlots: [] };
  if (input.fifthPlace) appendFifthPlace(plan, lastNumber + 1);
  return plan;
}
