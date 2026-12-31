import { bracketBranchOrder } from './bracket-branch-order';
import { tournamentRoundLabel } from '@/lib/tournament-round-label';
import { bracketGroupLabel } from '@/lib/bracket-track';
import type {
  V1AdminBracketFixture,
  V1AdminBracketFixtureGame,
  V1AdminBracketGroup,
  V1AdminBracketSlot,
} from '@/types/api';
import { groupBlockGroups, groupRankAnchorY, layoutGroupBlocks, type GroupBlockLayout } from './bracket-canvas-group-layout';

export const CANVAS_NODE_WIDTH = 232;
export const CANVAS_HEADER_HEIGHT = 44;
export const CANVAS_ROW_HEIGHT = 44;
export const CANVAS_FOOTER_HEIGHT = 48;
export const CANVAS_NODE_HEIGHT = CANVAS_HEADER_HEIGHT + CANVAS_ROW_HEIGHT * 2 + CANVAS_FOOTER_HEIGHT;
export const CANVAS_COLUMN_GAP = 72;
export const CANVAS_ROW_GAP = 24;
export const CANVAS_PADDING = 24;
export const CANVAS_COLUMN_LABEL_HEIGHT = 32;

const FIRST_NODE_Y = CANVAS_PADDING + CANVAS_COLUMN_LABEL_HEIGHT;
/** 연결선이 칸 양쪽 줄 사이(홈/어웨이 경계)에 닿는 칸 안쪽 높이 */
const NODE_ANCHOR_Y = CANVAS_HEADER_HEIGHT + CANVAS_ROW_HEIGHT;

export type SideKey = 'HOME' | 'AWAY';
export type FixtureNodeState = 'scheduled' | 'live' | 'submitted' | 'official' | 'cancelled';

export type CanvasLayoutInput = {
  groups: readonly V1AdminBracketGroup[];
  fixtures: readonly V1AdminBracketFixture[];
  slots: readonly V1AdminBracketSlot[];
};
export type CanvasNodeLayout = { fixtureId: string; columnKey: string; x: number; y: number; width: number; height: number };
export type CanvasColumnLayout = { key: string; groupId: string | null; label: string; x: number; width: number; fixtureIds: string[] };
export type CanvasEdgeKind = 'WINNER' | 'LOSER' | 'BYE' | 'GROUP_RANK';
export type CanvasEdgeLayout = {
  id: string;
  kind: CanvasEdgeKind;
  fromFixtureId: string | null;
  toFixtureId: string;
  side: SideKey;
  path: string;
};
export type CanvasLayout = {
  width: number;
  height: number;
  columns: CanvasColumnLayout[];
  nodes: CanvasNodeLayout[];
  byeNodes: (CanvasNodeLayout & { slotId: string })[];
  manualByes: { id: string; groupId: string; x: number; y: number; height: number }[];
  edges: CanvasEdgeLayout[];
  /** 조별+결선 대진의 조 편성 블록. 순위 자리가 없는 대진은 빈 배열. */
  groupBlocks: GroupBlockLayout[];
};

// 조별리그(group)는 결선보다 앞 열이고, 결선은 round16 > round12 > quarter > semi > third_place > final 순이다(한 대회에 16강·12강이 함께 있지는 않다). 모르는 단계는 맨 뒤.
const PHASE_ORDER: Readonly<Record<string, number>> = { group: 0, round64: 0.25, round32: 0.5, round16: 1, round12: 2, quarter: 3, semi: 4, third_place: 5, fifth_place: 5.5, final: 6 };

type ColumnSeed = { key: string; groupId: string | null; label: string; fixtures: V1AdminBracketFixture[] };

const GROUP_BLOCKS_COLUMN_KEY = 'group-blocks';

/** 순위 자리가 있는 조별+결선 대진은 마지막 조별 열과 결선 첫 열 사이에 조 편성 블록 열을 끼운다. */
function withGroupBlocksColumn(seeds: ColumnSeed[], input: CanvasLayoutInput): ColumnSeed[] {
  if (groupBlockGroups(input.groups, input.slots).length === 0) return seeds;
  const phaseOf = new Map(input.groups.map((group) => [group.id, group.phase]));
  const lastGroupColumn = seeds.reduce(
    (last, seed, index) => (seed.groupId !== null && phaseOf.get(seed.groupId) === 'group' ? index : last),
    -1,
  );
  const column: ColumnSeed = { key: GROUP_BLOCKS_COLUMN_KEY, groupId: null, label: '조 편성', fixtures: [] };
  return [...seeds.slice(0, lastGroupColumn + 1), column, ...seeds.slice(lastGroupColumn + 1)];
}

function compareFixtures(a: V1AdminBracketFixture, b: V1AdminBracketFixture): number {
  return a.fixtureNumber - b.fixtureNumber || a.legNumber - b.legNumber || a.id.localeCompare(b.id);
}

function bracketColumns(groups: readonly V1AdminBracketGroup[], fixtures: readonly V1AdminBracketFixture[]): ColumnSeed[] {
  const seeds: ColumnSeed[] = [...groups]
    .sort((a, b) => (PHASE_ORDER[a.phase] ?? 99) - (PHASE_ORDER[b.phase] ?? 99) || a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'ko', { numeric: true }) || a.id.localeCompare(b.id))
    .map((group) => ({
      key: group.id,
      groupId: group.id,
      label: bracketGroupLabel(group.bracketTrack, group.name),
      fixtures: fixtures.filter((fixture) => fixture.groupId === group.id).sort(compareFixtures),
    }));
  const known = new Set(groups.map((group) => group.id));
  const orphans = fixtures.filter((fixture) => fixture.groupId === null || !known.has(fixture.groupId)).sort(compareFixtures);
  return orphans.length > 0 ? [...seeds, { key: 'ungrouped', groupId: null, label: '조 미정', fixtures: orphans }] : seeds;
}

function sideAnchorY(node: CanvasNodeLayout, side: SideKey): number {
  return node.y + CANVAS_HEADER_HEIGHT + (side === 'HOME' ? CANVAS_ROW_HEIGHT / 2 : CANVAS_ROW_HEIGHT * 1.5);
}

/** 원천 칸 오른쪽 가운데 → 대상 열 바로 앞 간격 가운데에서 꺾어 → 대상 사이드 줄. */
function elbowPath(fromX: number, fromY: number, toX: number, toY: number): string {
  return `M${fromX} ${fromY} H${toX - CANVAS_COLUMN_GAP / 2} V${toY} H${toX}`;
}

export function buildCanvasLayout(input: CanvasLayoutInput): CanvasLayout {
  const baseSeeds = bracketColumns(input.groups, input.fixtures);
  const seeds = withGroupBlocksColumn(baseSeeds, input);
  const slotsById = new Map(input.slots.map((slot) => [slot.id, slot]));
  const placed = new Map<string, CanvasNodeLayout>();
  const byeNodes: (CanvasNodeLayout & { slotId: string })[] = [];
  const manualByes: CanvasLayout['manualByes'] = [];
  const columns: CanvasColumnLayout[] = [];
  const groupBlocks: GroupBlockLayout[] = [];

  seeds.forEach((seed, index) => {
    const x = CANVAS_PADDING + index * (CANVAS_NODE_WIDTH + CANVAS_COLUMN_GAP);
    if (seed.key === GROUP_BLOCKS_COLUMN_KEY) {
      groupBlocks.push(
        ...layoutGroupBlocks({
          groups: input.groups,
          slots: input.slots,
          x,
          top: FIRST_NODE_Y,
          width: CANVAS_NODE_WIDTH,
          headerHeight: CANVAS_HEADER_HEIGHT,
          rowHeight: CANVAS_ROW_HEIGHT,
          gap: CANVAS_ROW_GAP,
        }),
      );
      columns.push({ key: seed.key, groupId: null, label: seed.label, x, width: CANVAS_NODE_WIDTH, fixtureIds: [] });
      return;
    }
    let cursor = FIRST_NODE_Y;
    const placeBye = (slot: V1AdminBracketSlot, target: V1AdminBracketFixture) => {
      byeNodes.push({ slotId: slot.id, fixtureId: target.id, columnKey: seed.key, x, y: cursor, width: CANVAS_NODE_WIDTH, height: 112 });
      cursor += 112 + CANVAS_ROW_GAP;
    };
    const manual = (input.groups.find(g => g.id === seed.groupId)?.groupTeams ?? []).filter(bye =>
      bye.isBye && !input.slots.some(slot => slot.groupId === seed.groupId && slot.byeSortOrder === bye.sortOrder))
      .sort((a, b) => a.sortOrder - b.sortOrder);
    let insertIndex = 0;
    const insertManual = (until: number) => {
      while (manual.length && manual[0].sortOrder <= until + insertIndex) {
        const bye = manual.shift()!;
        manualByes.push({ id: bye.id, groupId: bye.groupId, x, y: cursor, height: 112 });
        cursor += 112 + CANVAS_ROW_GAP;
        insertIndex++;
      }
    };
    for (const [index, fixture] of seed.fixtures.entries()) {
      insertManual(index);
      const y = cursor;
      placed.set(fixture.id, { fixtureId: fixture.id, columnKey: seed.key, x, y, width: CANVAS_NODE_WIDTH, height: CANVAS_NODE_HEIGHT });
      cursor = y + CANVAS_NODE_HEIGHT + CANVAS_ROW_GAP;
    }
    insertManual(Infinity);
    if (input.groups.find(group => group.id === seed.groupId)?.phase !== 'group') {
      for (const slot of input.slots.filter(slot => (slot.kind === 'BYE' || slot.byeSortOrder != null) && (slot.groupId === seed.groupId || (slot.groupId === null && seed.groupId !== null &&
        input.fixtures.some(target => [target.homeSlotId, target.awaySlotId].includes(slot.id) &&
          target.bracketSources?.some(source => seed.fixtures.some(f => f.id === source.fixtureId)))) ) && !byeNodes.some(node => node.slotId === slot.id)).sort((a, b) => (a.byeSortOrder ?? a.position) - (b.byeSortOrder ?? b.position) || a.id.localeCompare(b.id))) {
        const target = input.fixtures.find(f => f.homeSlotId === slot.id || f.awaySlotId === slot.id);
        if (target) placeBye(slot, target);
      }
    }
    columns.push({ key: seed.key, groupId: seed.groupId, label: seed.label, x, width: CANVAS_NODE_WIDTH, fixtureIds: seed.fixtures.map((fixture) => fixture.id) });
  });

  // Pack source branches in the same home/away order as the public graph.
  const cards = new Map<string, { y: number; height: number }>();
  for (const [id, node] of placed) cards.set(id, node);
  for (const node of byeNodes) cards.set(node.slotId, node);
  for (const node of manualByes) cards.set(node.id, node);
  const sources = input.fixtures.flatMap(fixture => [
    ...(fixture.bracketSources ?? []).map(link => ({ source: link.fixtureId, target: fixture.id, side: link.side, outcome: link.outcome })),
    ...(['HOME', 'AWAY'] as const).flatMap(side => {
      const id = side === 'HOME' ? fixture.homeSlotId : fixture.awaySlotId;
      return id && cards.has(id) ? [{ source: id, target: fixture.id, side, outcome: 'BYE' }] : [];
    }),
  ]);
  const ordered = bracketBranchOrder(columns.map(column => [
    ...column.fixtureIds,
    ...byeNodes.filter(node => node.columnKey === column.key).map(node => node.slotId),
    ...manualByes.filter(node => node.groupId === column.groupId).map(node => node.id),
  ].sort((a,b) => cards.get(a)!.y - cards.get(b)!.y)), sources);
  const incoming = new Map<string, number[]>();
  for (const column of ordered) {
    let cursor = FIRST_NODE_Y;
    for (const id of column) {
      const node = cards.get(id)!;
      const anchor = placed.has(id) ? NODE_ANCHOR_Y : node.height / 2;
      const parents = incoming.get(id) ?? [];
      const centre = parents.length ? (Math.min(...parents) + Math.max(...parents)) / 2 : cursor + anchor;
      node.y = Math.max(cursor, Math.round(centre - anchor));
      cursor = node.y + node.height + CANVAS_ROW_GAP;
      for (const link of sources.filter(source => source.source === id)) {
        const anchors = incoming.get(link.target) ?? [];
        anchors.push(node.y + anchor);
        incoming.set(link.target, anchors);
      }
    }
  }
  byeNodes.sort((a,b) => a.x - b.x || a.y - b.y);
  const blockByGroup = new Map(groupBlocks.map((block) => [block.groupId, block]));
  const edges: CanvasEdgeLayout[] = [];
  for (const seed of seeds) {
    for (const fixture of seed.fixtures) {
      const target = placed.get(fixture.id);
      if (target === undefined) continue;
      for (const source of fixture.bracketSources ?? []) {
        const from = placed.get(source.fixtureId);
        if (from === undefined) continue;
        edges.push({
          id: `${source.fixtureId}->${fixture.id}:${source.side}`,
          kind: source.outcome,
          fromFixtureId: source.fixtureId,
          toFixtureId: fixture.id,
          side: source.side,
          path: elbowPath(from.x + CANVAS_NODE_WIDTH, from.y + NODE_ANCHOR_Y, target.x, sideAnchorY(target, source.side)),
        });
      }
      for (const side of ['HOME', 'AWAY'] as const) {
        const slotId = side === 'HOME' ? fixture.homeSlotId : fixture.awaySlotId;
        const slot = slotId === null ? undefined : slotsById.get(slotId);
        if (slot && (slot.kind === 'BYE' || slot.byeSortOrder != null)) {
          const bye = byeNodes.find(node => node.slotId === slot.id);
          edges.push({
            id: `bye:${fixture.id}:${side}`,
            kind: 'BYE',
            fromFixtureId: null,
            toFixtureId: fixture.id,
            side,
            path: bye ? elbowPath(bye.x + bye.width, bye.y + bye.height / 2, target.x, sideAnchorY(target, side)) : `M${target.x - CANVAS_COLUMN_GAP / 2} ${sideAnchorY(target, side)} H${target.x}`,
          });
        }
        const block = slot?.kind === 'GROUP_RANK' && slot.sourceGroupId !== null ? blockByGroup.get(slot.sourceGroupId) : undefined;
        if (slot !== undefined && block !== undefined) {
          const bye = byeNodes.find(node => node.slotId === slot.id);
          edges.push({
            id: `rank:${fixture.id}:${side}`,
            kind: 'GROUP_RANK',
            fromFixtureId: null,
            toFixtureId: fixture.id,
            side,
            path: elbowPath(block.x + block.width, groupRankAnchorY(block, slot.position), bye?.x ?? target.x, bye ? bye.y + bye.height / 2 : sideAnchorY(target, side)),
          });
        }
      }
    }
  }

  const nodes = [...placed.values()];
  const width = seeds.length === 0 ? CANVAS_PADDING * 2 : CANVAS_PADDING * 2 + seeds.length * CANVAS_NODE_WIDTH + (seeds.length - 1) * CANVAS_COLUMN_GAP;
  const nodesBottom = [...nodes, ...byeNodes, ...manualByes].reduce((max, node) => Math.max(max, node.y + node.height), FIRST_NODE_Y);
  const bottom = groupBlocks.reduce((max, block) => Math.max(max, block.y + block.height), nodesBottom);
  return { width, height: bottom + CANVAS_PADDING, columns, nodes, byeNodes, manualByes, edges, groupBlocks };
}

/** 확정 전 결과(제출됨·정정 초안)도 `submitted` — 무효는 다시 입력할 수 있는 `scheduled` 로 돌아간다. */
export function fixtureNodeState(game: V1AdminBracketFixtureGame | null): FixtureNodeState {
  if (game === null) return 'scheduled';
  if (game.state === 'CANCELLED') return 'cancelled';
  if (game.state === 'LIVE' || game.state === 'PAUSED') return 'live';
  const revision = game.latestRevision;
  if (revision === null) return game.state === 'ENDED' ? 'submitted' : 'scheduled';
  if (revision.state === 'OFFICIAL') return 'official';
  if (revision.state === 'VOID') return 'scheduled';
  return 'submitted';
}

/** 서버 `SLOT_LOCKED` 와 같은 기준 — 게임이 예정이고 결과가 없을 때만 자리를 바꿀 수 있다. */
export function isFixtureLocked(fixture: V1AdminBracketFixture): boolean {
  const game = fixture.game;
  return game !== null && (game.state !== 'SCHEDULED' || game.latestRevision !== null);
}

/**
 * 서버 `slot-fixtures.ts`(`SLOT_LOCKED` / `TOURNAMENT_MATCH_GAME_MISSING`) 와 같은 기준.
 * cancelled 경기는 슬롯 잠금·반영 대상에서 제외하고, 활성 경기 중 game 이 없거나 시작·결과가 있으면 그 자리를 잠근다.
 */
export function collectLockedSlotIds(fixtures: readonly V1AdminBracketFixture[]): Set<string> {
  return new Set(
    fixtures
      .filter((fixture) => fixture.status !== 'cancelled' && (fixture.game === null || isFixtureLocked(fixture)))
      .flatMap((fixture) => [fixture.homeSlotId, fixture.awaySlotId].filter((id): id is string => id !== null)),
  );
}

export type FixtureTeamChangeAccess = 'free' | 'started' | 'official' | 'cancelled';

/**
 * 서버 `updateTournamentMatchInTx` 와 같은 기준 — 시작 전(`free`)과 시작 뒤 결과 없음/무효(`started`)는 바꿀 수 있고,
 * 시작 뒤에는 사유와 확인이 필요하다. 제출됐지만 미확정인 결과는 서버가 교체 때 폐기하므로 `started` 다.
 * 공식 결과(`official`)는 무효로 먼저 돌려야 하고, 취소된 경기는 바꿀 수 없다.
 */
export function fixtureTeamChangeAccess(fixture: V1AdminBracketFixture): FixtureTeamChangeAccess {
  const game = fixture.game;
  if (game === null) return 'free';
  if (game.hasOfficialResult) return 'official';
  if (game.state === 'CANCELLED') return 'cancelled';
  return game.state === 'SCHEDULED' ? 'free' : 'started';
}

export type SideSource = 'slot' | 'feeder' | 'direct';

/** 사이드의 팀이 어디서 오는지: 자리(slot) · 이전 경기(feeder) · 경기에 직접 지정(direct). */
export function classifyFixtureSide(
  fixture: V1AdminBracketFixture,
  side: SideKey,
  slotsById: ReadonlyMap<string, V1AdminBracketSlot>,
): SideSource {
  const slotId = side === 'HOME' ? fixture.homeSlotId : fixture.awaySlotId;
  if (slotId !== null && slotsById.has(slotId)) return 'slot';
  return fixture.bracketSources?.some((source) => source.side === side) ? 'feeder' : 'direct';
}

/** 자리 없이 경기에 직접 지정된 팀 id(옛 대진·경기 추가). 취소된 경기는 세지 않는다. */
export function directPlacedRegistrationIds(
  fixtures: readonly V1AdminBracketFixture[],
  slots: readonly V1AdminBracketSlot[],
): Set<string> {
  const slotsById = new Map(slots.map((slot) => [slot.id, slot]));
  const ids = new Set<string>();
  for (const fixture of fixtures) {
    // 게임만 취소돼도(경기 상태는 그대로) 취소로 본다 — 칸의 상태 칩과 같은 기준.
    if (fixture.status === 'cancelled' || fixtureNodeState(fixture.game) === 'cancelled') continue;
    for (const side of ['HOME', 'AWAY'] as const) {
      const id = side === 'HOME' ? fixture.homeRegistrationId : fixture.awayRegistrationId;
      if (id !== null && classifyFixtureSide(fixture, side, slotsById) === 'direct') ids.add(id);
    }
  }
  return ids;
}

export function isSlotAssignable(slot: V1AdminBracketSlot): boolean {
  return slot.kind !== 'GROUP_RANK';
}

export type SideLabelContext = {
  slotsById: ReadonlyMap<string, V1AdminBracketSlot>;
  fixturesById: ReadonlyMap<string, V1AdminBracketFixture>;
  groupsById: ReadonlyMap<string, V1AdminBracketGroup>;
};

export function buildSideLabelContext(
  groups: readonly V1AdminBracketGroup[],
  fixtures: readonly V1AdminBracketFixture[],
  slots: readonly V1AdminBracketSlot[],
): SideLabelContext {
  return {
    slotsById: new Map(slots.map((slot) => [slot.id, slot])),
    fixturesById: new Map(fixtures.map((fixture) => [fixture.id, fixture])),
    groupsById: new Map(groups.map((group) => [group.id, group])),
  };
}

export function fixtureSideLabel(fixture: V1AdminBracketFixture, side: SideKey, ctx: SideLabelContext): string {
  const registrationId = side === 'HOME' ? fixture.homeRegistrationId : fixture.awayRegistrationId;
  if (registrationId !== null) return side === 'HOME' ? fixture.homeTeamName : fixture.awayTeamName;
  return fixtureSideDisplayLabel(fixture, side, ctx);
}

/** Presentation text independent of the current team; automatic labels remain live after source renumbering. */
export function fixtureSideDisplayLabel(fixture: V1AdminBracketFixture, side: SideKey, ctx: SideLabelContext): string {
  const override = side === 'HOME' ? fixture.homeDisplayLabel : fixture.awayDisplayLabel;
  if (override?.trim()) return override.trim();
  const slotId = side === 'HOME' ? fixture.homeSlotId : fixture.awaySlotId;
  const slot = slotId === null ? undefined : ctx.slotsById.get(slotId);
  return slot?.label ?? automaticFixtureSideLabel(fixture, side, ctx);
}

export function automaticFixtureSideLabel(fixture: V1AdminBracketFixture, side: SideKey, ctx: SideLabelContext): string {
  const slotId = side === 'HOME' ? fixture.homeSlotId : fixture.awaySlotId;
  const slot = slotId === null ? undefined : ctx.slotsById.get(slotId);
  if (slot !== undefined) return slot.automaticLabel ?? slot.label;
  const source = fixture.bracketSources?.find((candidate) => candidate.side === side);
  const sourceFixture = source === undefined ? undefined : ctx.fixturesById.get(source.fixtureId);
  if (source !== undefined && sourceFixture !== undefined) {
    const groupName = sourceFixture.groupId === null ? undefined : ctx.groupsById.get(sourceFixture.groupId)?.name;
    return `${groupName ?? tournamentRoundLabel(sourceFixture.round)} ${sourceFixture.fixtureNumber}번 경기 ${source.outcome === 'LOSER' ? '패자' : '승자'}`;
  }
  return '미정';
}
