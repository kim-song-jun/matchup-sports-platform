import type { BracketTemplatePlan } from './bracket-template-plan';

/** Independent of the semifinal loser edges and the championship draw. */
export function appendFifthPlace(plan: BracketTemplatePlan, fixtureNumber: number, name = '5·6위전') {
  const groupKey = 'fifth_place';
  const sources = plan.groups.filter(group => group.phase === 'group');
  plan.groups.push({ key: groupKey, name, phase: 'fifth_place', sortOrder: 11, advanceCount: null, bracketTrack: 'overall' });
  const keys = sources.map((source, index) => {
    const key = `rank:${index}:3`;
    plan.slots.push({ key, kind: 'GROUP_RANK', groupKey, position: 3, sourceGroupKey: source.key });
    return key;
  });
  plan.fixtures.push({ key: 'fifth_place:1', groupKey, round: '5·6위전', fixtureNumber,
    legNumber: 1, homeSlotKey: keys[0], awaySlotKey: keys[1] });
}
