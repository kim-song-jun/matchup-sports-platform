import { planBracketTemplate, type BracketTemplateInput } from './bracket-template-plan';

const plan = (input: BracketTemplateInput) => planBracketTemplate(input, { fixtureNumberOffset: 0 });

describe('flexible bracket', () => {
  it('uses each group rotation independently and keeps old global rotations compatible', () => {
    const input = { kind: 'group_knockout' as const, schemaVersion: 2 as const, groupCount: 2,
      teamsPerGroup: 3, advancePerGroup: 1, legs: 2 as const, thirdPlace: false,
      groups: [{ name: 'A', capacity: 3, advanceCount: 1, legs: 1 as const },
        { name: 'B', capacity: 3, advanceCount: 1, legs: 2 as const }] };
    const mixed = plan(input);
    expect(mixed.fixtures.filter(row => row.groupKey === 'group:0')).toHaveLength(3);
    const second = mixed.fixtures.filter(row => row.groupKey === 'group:1');
    expect(second).toHaveLength(6);
    for (const fixture of second) expect(second).toEqual(expect.arrayContaining([
      expect.objectContaining({ homeSlotKey: fixture.awaySlotKey, awaySlotKey: fixture.homeSlotKey }),
    ]));
    expect(mixed.fixtures).toHaveLength(10);
    const legacy = plan({ ...input, groups: input.groups.map(({ legs: _legs, ...group }) => group) });
    expect(legacy.fixtures).toHaveLength(13);
  });

  it('rejects invalid per-group rotations and includes them in the 240-game limit', () => {
    const input = { kind: 'group_knockout' as const, schemaVersion: 2 as const, groupCount: 8,
      teamsPerGroup: 8, advancePerGroup: 2, legs: 1 as const, thirdPlace: true,
      groups: Array.from({ length: 8 }, (_, i) => ({ name: String(i), capacity: 8, advanceCount: 2, legs: 1 as 1 | 2 })) };
    expect(plan(input).fixtures).toHaveLength(240);
    expect(() => plan({ ...input, groups: input.groups.map((group, i) => ({ ...group, legs: i === 0 ? 2 : 1 })) })).toThrow();
    expect(() => plan({ ...input, groups: input.groups.map(group => ({ ...group, legs: 3 as 1 })) })).toThrow();
  });

  it.each(Array.from({ length: 61 }, (_, i) => 4 + i))('%i teams have a complete playable path to the final', (size) => {
    const p = plan({ kind: 'knockout', schemaVersion: 2, size, thirdPlace: true, drawSeed: 7 });
    expect(p.fixtures).toHaveLength(size);
    expect(p.slots).toHaveLength(size);
    expect(p.byeSlots).toHaveLength(2 ** Math.ceil(Math.log2(size)) - size);
    const participants = new Map(p.slots.map((slot, i) => [slot.key, new Set([i])]));
    const winners = new Map<string, Set<number>>();
    for (const fixture of p.fixtures.filter((row) => row.groupKey !== 'ko:third_place')) {
      const sides = (['HOME', 'AWAY'] as const).map((side) => {
        const key = side === 'HOME' ? fixture.homeSlotKey : fixture.awaySlotKey;
        const edges = p.edges.filter((edge) => edge.targetFixtureKey === fixture.key && edge.targetSide === side);
        expect(Number(key !== null) + edges.length).toBe(1);
        return key ? participants.get(key)! : winners.get(edges[0].sourceFixtureKey)!;
      });
      expect([...sides[0]].filter((id) => sides[1].has(id))).toEqual([]);
      winners.set(fixture.key, new Set([...sides[0], ...sides[1]]));
    }
    expect(winners.get('ko:2:0')?.size).toBe(size);
  });

  it('14 teams in unequal groups create 18 group games and a connected 8-team final', () => {
    const input = { kind: 'group_knockout' as const, schemaVersion: 2 as const, participantCount: 14,
      groupCount: 4, teamsPerGroup: 4, advancePerGroup: 2, legs: 1 as const, thirdPlace: false,
      groups: [4, 4, 3, 3].map((capacity, i) => ({ name: `${i}조`, capacity, advanceCount: 2 })) };
    const p = plan(input);
    expect(p.fixtures).toHaveLength(25);
    expect(p.slots.filter((slot) => slot.kind === 'GROUP_RANK')).toHaveLength(8);
    expect(p.slots.filter((slot) => slot.kind === 'GROUP_RANK').every((slot) => slot.sourceGroupKey)).toBe(true);
    for (let i = 0; i < 4; i++) {
      const games = p.fixtures.filter((row) => row.groupKey === `group:${i}`);
      expect(games).toHaveLength(i < 2 ? 6 : 3);
      expect(new Set(games.map((row) => [row.homeSlotKey, row.awaySlotKey].sort().join('|'))).size).toBe(games.length);
    }
    expect(plan(input)).toEqual(p);
  });

  it('5 qualifiers preserve their source ranks even when they get a bye', () => {
    const p = plan({ kind: 'group_knockout', schemaVersion: 2, groupCount: 3, teamsPerGroup: 5, advancePerGroup: 2,
      legs: 1, thirdPlace: false, groups: [5, 5, 4].map((capacity, i) => ({ name: `${i}조`, capacity, advanceCount: i === 2 ? 1 : 2 })) });
    expect(p.fixtures).toHaveLength(30);
    expect(p.byeSlots).toHaveLength(3);
    const byes = p.slots.filter((slot) => slot.byeSortOrder != null);
    expect(byes).toHaveLength(3);
    expect(byes.every((slot) => slot.kind === 'GROUP_RANK' && slot.position === 1 && slot.sourceGroupKey)).toBe(true);
  });

  it('9 teams in 5+4 groups generate only real games and a 5-team final', () => {
    const p = plan({ kind: 'group_knockout', schemaVersion: 2, participantCount: 9,
      groupCount: 2, teamsPerGroup: 5, advancePerGroup: 2, legs: 1, thirdPlace: false,
      groups: [{ name: 'A', capacity: 5, advanceCount: 3 }, { name: 'B', capacity: 4, advanceCount: 2 }] });
    expect(p.fixtures).toHaveLength(20); // 10 + 6 group games, 4 knockout games
    expect(p.byeSlots).toHaveLength(3);
    for (const [index, count] of [5, 4].entries()) {
      const key = `group:${index}`;
      const slots = p.slots.filter(slot => slot.groupKey === key);
      const games = p.fixtures.filter(game => game.groupKey === key);
      expect(games).toHaveLength(count * (count - 1) / 2);
      expect(new Set(games.map(game => [game.homeSlotKey, game.awaySlotKey].sort().join('|'))).size).toBe(games.length);
      for (const game of games) {
        expect(slots.some(slot => slot.key === game.homeSlotKey)).toBe(true);
        expect(slots.some(slot => slot.key === game.awaySlotKey)).toBe(true);
        expect(game.homeSlotKey).not.toBe(game.awaySlotKey);
      }
      for (const slot of slots) expect(games.filter(game => game.homeSlotKey === slot.key || game.awaySlotKey === slot.key)).toHaveLength(count - 1);
    }
  });

  it('enforces the combined 240-game limit', () => {
    const input = { kind: 'group_knockout' as const, schemaVersion: 2 as const, groupCount: 8, teamsPerGroup: 8,
      advancePerGroup: 2, legs: 1 as const, thirdPlace: true };
    expect(plan(input).fixtures).toHaveLength(240);
    expect(() => plan({ ...input, legs: 2 })).toThrow();
  });
  it.each([2, 3, 7])('%i qualifiers retain a complete small or odd final without a third-place match', (size) => {
    const groups = size === 7 ? [{ name: 'A', capacity: 5, advanceCount: 4 }, { name: 'B', capacity: 5, advanceCount: 3 }]
      : [{ name: 'A', capacity: 3, advanceCount: size - 1 }, { name: 'B', capacity: 3, advanceCount: 1 }];
    const p = plan({ kind: 'group_knockout', schemaVersion: 2, groups, groupCount: 2, teamsPerGroup: 3, advancePerGroup: 1, legs: 1, thirdPlace: false });
    expect(p.fixtures.filter(row => row.groupKey.startsWith('ko:'))).toHaveLength(size - 1);
    expect(p.byeSlots).toHaveLength(2 ** Math.ceil(Math.log2(size)) - size);
    expect(p.slots.filter(row => row.kind === 'GROUP_RANK')).toHaveLength(size);
  });

  it.each([0, 1, 129, 130, 4.5])('rejects invalid standalone count %i', (size) => {
    expect(() => plan({ kind: 'knockout', schemaVersion: 2, size, thirdPlace: false })).toThrow();
  });

  it('supports 128-team knockout (round128) with complete playable paths', () => {
    const p = plan({ kind: 'knockout', schemaVersion: 2, size: 128, thirdPlace: true, drawSeed: 7 });
    expect(p.groups.map((g) => g.phase)).toEqual(['round128', 'round64', 'round32', 'round16', 'quarter', 'semi', 'final', 'third_place']);
    expect(p.fixtures).toHaveLength(128);
    expect(p.slots).toHaveLength(128);
    expect(p.byeSlots).toHaveLength(0);
  });

  it('supports v2 lowerBracket across unequal 4+-team groups and rejects < 4 or advanceCount != 2', () => {
    const p = plan({
      kind: 'group_knockout', schemaVersion: 2, groupCount: 3, teamsPerGroup: 4, advancePerGroup: 2,
      legs: 1, thirdPlace: true, lowerBracket: true,
      groups: [{ name: 'A조', capacity: 5, advanceCount: 2 }, { name: 'B조', capacity: 4, advanceCount: 2 }, { name: 'C조', capacity: 4, advanceCount: 2 }],
    });
    expect(p.groups.filter((g) => g.bracketTrack === 'upper').length).toBeGreaterThanOrEqual(4);
    expect(p.groups.filter((g) => g.bracketTrack === 'lower').length).toBeGreaterThanOrEqual(4);
    expect(p.slots.filter((s) => s.groupKey?.startsWith('lower:') && (s.position === 3 || s.position === 4))).toHaveLength(6);
    expect(() => plan({
      kind: 'group_knockout', schemaVersion: 2, groupCount: 2, teamsPerGroup: 3, advancePerGroup: 2,
      legs: 1, thirdPlace: false, lowerBracket: true,
      groups: [{ name: 'A조', capacity: 3, advanceCount: 2 }, { name: 'B조', capacity: 4, advanceCount: 2 }],
    })).toThrow();
  });

  it('2 teams make a single final with no bye', () => {
    const p = plan({ kind: 'knockout', schemaVersion: 2, size: 2, thirdPlace: false, drawSeed: 7 });
    expect(p.groups.map(group => [group.phase, group.name])).toEqual([['final', '결승']]);
    expect(p.fixtures).toHaveLength(1);
    expect(p.fixtures[0]).toMatchObject({ groupKey: 'ko:final', round: '결승' });
    expect(p.fixtures[0].homeSlotKey).not.toBeNull();
    expect(p.fixtures[0].awaySlotKey).not.toBeNull();
    expect(p.slots).toHaveLength(2);
    expect(p.byeSlots).toHaveLength(0);
    expect(p.edges).toHaveLength(0);
  });

  it('3 teams give one team a bye straight into the final', () => {
    const p = plan({ kind: 'knockout', schemaVersion: 2, size: 3, thirdPlace: false, drawSeed: 7 });
    expect(p.groups.map(group => group.phase)).toEqual(['semi', 'final']);
    expect(p.fixtures).toHaveLength(2);
    expect(p.slots).toHaveLength(3);
    expect(p.byeSlots).toHaveLength(1);
    expect(p.slots.filter(slot => slot.byeSortOrder != null)).toHaveLength(1);
    expect(p.edges).toEqual([expect.objectContaining({ outcome: 'WINNER', targetFixtureKey: 'ko:2:0' })]);
  });

  it.each([
    [4, { groups: ['semi', 'final'], fixtures: 3, edges: 2, byes: 0 }],
    [8, { groups: ['quarter', 'semi', 'final'], fixtures: 7, edges: 6, byes: 0 }],
    [12, { groups: ['round16', 'quarter', 'semi', 'final'], fixtures: 11, edges: 10, byes: 4 }],
  ])('%i teams keep the same bracket shape', (size, expected) => {
    const p = plan({ kind: 'knockout', schemaVersion: 2, size, thirdPlace: false, drawSeed: 7 });
    expect(p.groups.map(group => group.phase)).toEqual(expected.groups);
    expect(p.fixtures).toHaveLength(expected.fixtures);
    expect(p.edges).toHaveLength(expected.edges);
    expect(p.byeSlots).toHaveLength(expected.byes);
    expect(p.slots).toHaveLength(size);
  });

  it.each([2, 3])('%i teams cannot have a third-place match', (size) => {
    expect(() => plan({ kind: 'knockout', schemaVersion: 2, size, thirdPlace: true })).toThrow();
  });

  it.each([2, 3])('%i teams have a complete playable path to the final', (size) => {
    const p = plan({ kind: 'knockout', schemaVersion: 2, size, thirdPlace: false, drawSeed: 7 });
    expect(p.fixtures).toHaveLength(size - 1);
    const participants = new Map(p.slots.map((slot, i) => [slot.key, new Set([i])]));
    const winners = new Map<string, Set<number>>();
    for (const fixture of p.fixtures) {
      const sides = (['HOME', 'AWAY'] as const).map((side) => {
        const key = side === 'HOME' ? fixture.homeSlotKey : fixture.awaySlotKey;
        const edges = p.edges.filter((edge) => edge.targetFixtureKey === fixture.key && edge.targetSide === side);
        expect(Number(key !== null) + edges.length).toBe(1);
        return key ? participants.get(key)! : winners.get(edges[0].sourceFixtureKey)!;
      });
      expect([...sides[0]].filter((id) => sides[1].has(id))).toEqual([]);
      winners.set(fixture.key, new Set([...sides[0], ...sides[1]]));
    }
    expect(winners.get('ko:2:0')?.size).toBe(size);
  });
});

it('5·6위전만 선택해도 두 조 3위 자리를 추가한다', () => {
  const p = plan({ kind: 'group_knockout', schemaVersion: 2, groupCount: 2,
    teamsPerGroup: 3, advancePerGroup: 2, legs: 1, thirdPlace: false, fifthPlace: true });
  expect(p.fixtures).toHaveLength(10);
  expect(p.fixtures.at(-1)).toMatchObject({ round: '5·6위전', homeSlotKey: 'rank:0:3', awaySlotKey: 'rank:1:3' });
  expect(p.groups.some(group => group.phase === 'third_place')).toBe(false);
});
