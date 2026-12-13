import { UnprocessableEntityException } from '@nestjs/common';
import type { WorkbookFixtureDto } from './dto/workbook-fixtures.dto';
import type { BracketTemplatePlan } from './bracket-template-plan';

export function workbookFixturePlan(rows: WorkbookFixtureDto[], format: string): BracketTemplatePlan {
  const plan: BracketTemplatePlan = { groups: [], fixtures: [], slots: [], edges: [], byeSlots: [] };
  const known = new Set<string>(), linked = new Set<string>();
  rows.forEach((row, index) => {
    const fail = (message: string): never => { throw new UnprocessableEntityException({ code: 'WORKBOOK_FIXTURE_INVALID', message: (index + 2) + '행 · ' + message }); };
    const name = row.group.trim(), round = row.round.trim();
    if (!name || !round || known.has(row.key)) fail('조·단계 이름, 라운드, 고유 경기 코드를 확인해 주세요.');
    if (format === 'league' && row.phase !== 'group' || format === 'knockout' && row.phase === 'group') fail('대회 진행 방식과 단계가 맞지 않아요.');
    let group = plan.groups.find(g => g.name === name);
    if (!group) {
      group = { key: 'group-' + plan.groups.length, sortOrder: plan.groups.length, name, phase: row.phase, advanceCount: null };
      plan.groups.push(group);
    }
    if (group.phase !== row.phase) fail('같은 조의 단계 코드를 일치시켜 주세요.');
    const fixture = { key: row.key, groupKey: group.key, round, fixtureNumber: index + 1, legNumber: 1, homeSlotKey: null, awaySlotKey: null };
    for (const side of ['HOME', 'AWAY'] as const) {
      const ref = side === 'HOME' ? row.homeSource : row.awaySource;
      if (!ref) continue;
      const [key, outcome] = ref.split(':');
      if (!known.has(key) || linked.has(ref) || !['WINNER', 'LOSER'].includes(outcome) || row.phase === 'group') fail('선행 경기를 위쪽 행에 두고 승자·패자를 한 자리에만 연결해 주세요.');
      linked.add(ref);
      plan.edges.push({ sourceFixtureKey: key, targetFixtureKey: row.key, targetSide: side, outcome: outcome as 'WINNER' | 'LOSER' });
    }
    plan.fixtures.push(fixture); known.add(row.key);
  });
  return plan;
}
