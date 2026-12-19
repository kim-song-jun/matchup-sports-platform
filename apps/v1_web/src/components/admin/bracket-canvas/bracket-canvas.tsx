'use client';

import { useEffect, useId, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { AdminButton } from '@/components/admin';
import {
  CANVAS_PADDING,
  buildCanvasLayout,
  buildSideLabelContext,
  fixtureSideLabel,
  isFixtureLocked,
  isSlotAssignable,
  type CanvasEdgeKind,
  type SideKey,
} from '@/lib/bracket-canvas-layout';
import { REGISTRATION_DRAG_MIME, SOURCE_SLOT_DRAG_MIME } from './bracket-canvas-dnd';
import { competitionMatchLabel } from '@/lib/tournament-round-label';
import type { V1AdminBracketFixture, V1AdminBracketGroup, V1AdminBracketSlot, V1AdminTournamentRegistration, V1SixTeamBracket } from '@/types/api';
import { SixTeamAdminBracket } from './six-team-admin-bracket';
import { bracketTrackLabel } from '@/lib/bracket-track';
import { BracketCanvasNode } from './bracket-canvas-node';
import { BracketGroupBlock } from './bracket-group-block';

export type BracketCanvasProps = {
  sixTeamState?: V1SixTeamBracket | null;
  /** Full context preserves source labels and shared-slot locks in isolated diagrams. */
  scopedPool?: boolean;
  labelGroups?: V1AdminBracketGroup[];
  labelFixtures?: V1AdminBracketFixture[];
  registrations?: readonly V1AdminTournamentRegistration[];
  groups: V1AdminBracketGroup[];
  fixtures: V1AdminBracketFixture[];
  slots: V1AdminBracketSlot[];
  selectedFixtureId: string | null;
  /** 필터(「시간 미정 경기만 보기」)가 켜졌을 때 해당하는 경기 id. 생략하면 필터가 없다. */
  filterMatchIds?: ReadonlySet<string>;
  pendingRegistrationId: string | null;
  canWrite: boolean;
  onSelectFixture: (fixtureId: string) => void;
  onSelectManualBye?: (groupId: string, id: string) => void;
  onSelectBye?: (slotId: string) => void;
  onAssignSlot: (slotId: string, registrationId: string, sourceSlotId?: string) => void;
  onAssignDirect: (fixtureId: string, side: SideKey, registrationId: string) => void;
};

export function fixtureTitle(
  fixture: V1AdminBracketFixture,
  groups: readonly V1AdminBracketGroup[] | ReadonlyMap<string, V1AdminBracketGroup>,
): string {
  if (fixture.displayTitle?.trim()) return fixture.displayTitle;
  const group =
    fixture.groupId === null
      ? undefined
      : 'get' in groups
        ? groups.get(fixture.groupId)
        : groups.find((candidate) => candidate.id === fixture.groupId);
  const groupName = group?.name ?? null;
  const trackLabel = bracketTrackLabel(group?.bracketTrack);
  const title = `${competitionMatchLabel({ groupName, round: fixture.round, legNumber: fixture.legNumber })} ${fixture.fixtureNumber}번 경기`;
  return trackLabel && !title.startsWith(trackLabel + ' · ') ? `${trackLabel} · ${title}` : title;
}

// 선 모양으로도 종류를 구분한다 — 색만으로 전달하지 않는다.
const EDGE_STYLE: Record<CanvasEdgeKind, { dash: string | undefined }> = {
  WINNER: { dash: undefined },
  LOSER: { dash: '6 4' },
  BYE: { dash: '2 3' },
  GROUP_RANK: { dash: '10 4 2 4' },
};

const ZOOM_MIN = 0.4;
const ZOOM_MAX = 1.5;
const ZOOM_STEP = 0.15;

function clampZoom(value: number): number {
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(value * 100) / 100));
}

function isEditableElement(node: EventTarget | null): boolean {
  if (!(node instanceof Element)) return false;
  if (node.closest('input, textarea, select')) return true;
  const contentEditable = node.closest('[contenteditable]');
  return contentEditable !== null && contentEditable.getAttribute('contenteditable') !== 'false';
}

function isTextEntryTarget(target: EventTarget | null): boolean {
  return isEditableElement(target) || isEditableElement(typeof document !== 'undefined' ? document.activeElement : null);
}

function SingleBracketCanvas({
  labelGroups,
  labelFixtures,
  sixTeamState,
  registrations,
  groups,
  fixtures,
  slots,
  selectedFixtureId,
  filterMatchIds,
  pendingRegistrationId,
  canWrite,
  onSelectFixture,
  onSelectBye,
  onSelectManualBye,
  onAssignSlot,
  onAssignDirect,
}: BracketCanvasProps) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const panState = useRef<{ x: number; y: number; scrollLeft: number; scrollTop: number } | null>(null);
  const [scale, setScale] = useState(1);
  const [fullscreen, setFullscreen] = useState(false);
  const [panning, setPanning] = useState(false);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (fullscreen) setFullscreen(false);
        return;
      }
      if (sixTeamState) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (isTextEntryTarget(event.target)) return;
      if (event.key === '+' || event.key === '=') {
        event.preventDefault();
        setScale((current) => clampZoom(current + ZOOM_STEP));
      } else if (event.key === '-') {
        event.preventDefault();
        setScale((current) => clampZoom(current - ZOOM_STEP));
      } else if (event.key === '0') {
        event.preventDefault();
        setScale(1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [fullscreen, sixTeamState]);

  const hasViewport = !sixTeamState;
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return undefined;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const delta = event.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP;
      setScale((current) => clampZoom(current + delta));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [hasViewport]);

  const layout = useMemo(() => buildCanvasLayout({ groups, fixtures, slots }), [groups, fixtures, slots]);
  const autoFittedRef = useRef(false);
  useEffect(() => {
    if (autoFittedRef.current) return;
    const el = viewportRef.current;
    if (!el || el.clientWidth <= 0 || layout.width <= 0) return;
    autoFittedRef.current = true;
    if (layout.width > el.clientWidth) {
      setScale(clampZoom(Math.min(1, (el.clientWidth - 24) / layout.width)));
    }
  }, [layout.width]);
  const effectiveLabelGroups = labelGroups ?? groups;
  const labelGroupsById = useMemo(
    () => new Map(effectiveLabelGroups.map((group) => [group.id, group])),
    [effectiveLabelGroups],
  );
  const groupsById = useMemo(() => new Map(groups.map((group) => [group.id, group])), [groups]);
  const lockedTrackGroupIds = useMemo(
    () =>
      new Set(
        groups
          .filter(
            (group) =>
              group.bracketTrack &&
              !group.bracketTrack.startsWith('stage:') &&
              !['overall', 'upper', 'lower'].includes(group.bracketTrack),
          )
          .map((group) => group.id),
      ),
    [groups],
  );
  const lowerGroupRankSourceIds = useMemo(
    () =>
      new Set(
        slots
          .filter((slot) => slot.kind === 'GROUP_RANK' && slot.bracketTrack === 'lower' && slot.sourceGroupId !== null)
          .map((slot) => slot.sourceGroupId!),
      ),
    [slots],
  );
  const labelContext = useMemo(
    () => buildSideLabelContext(effectiveLabelGroups, labelFixtures ?? fixtures, slots),
    [effectiveLabelGroups, labelFixtures, fixtures, slots],
  );
  const fixturesById = useMemo(() => new Map(fixtures.map((fixture) => [fixture.id, fixture])), [fixtures]);
  const slotsById = useMemo(() => new Map(slots.map((slot) => [slot.id, slot])), [slots]);
  const nodeDecorationsByFixtureId = useMemo(() => {
    const map = new Map<
      string,
      {
        title: string;
        sideLabels: Record<SideKey, string>;
        slots: { HOME: V1AdminBracketSlot | null; AWAY: V1AdminBracketSlot | null };
      }
    >();
    for (const fixture of fixtures) {
      map.set(fixture.id, {
        title: fixtureTitle(fixture, labelGroupsById),
        sideLabels: {
          HOME: fixtureSideLabel(fixture, 'HOME', labelContext),
          AWAY: fixtureSideLabel(fixture, 'AWAY', labelContext),
        },
        slots: {
          HOME: fixture.homeSlotId === null ? null : (slotsById.get(fixture.homeSlotId) ?? null),
          AWAY: fixture.awaySlotId === null ? null : (slotsById.get(fixture.awaySlotId) ?? null),
        },
      });
    }
    return map;
  }, [fixtures, labelGroupsById, labelContext, slotsById]);
  // A group-block slot is locked once any fixture using it has started (same rule as the server's SLOT_LOCKED);
  // pressing a slot without a picked team opens the lowest-numbered fixture that uses it.
  const { lockedSlotIds, firstFixtureBySlot } = useMemo(() => {
    const locked = new Set<string>();
    const first = new Map<string, string>();
    for (const fixture of [...(labelFixtures ?? fixtures)].sort((a, b) => a.fixtureNumber - b.fixtureNumber || a.legNumber - b.legNumber)) {
      for (const slotId of [fixture.homeSlotId, fixture.awaySlotId]) {
        if (slotId === null) continue;
        if (!first.has(slotId)) first.set(slotId, fixture.id);
        if (isFixtureLocked(fixture)) locked.add(slotId);
      }
    }
    return { lockedSlotIds: locked, firstFixtureBySlot: first };
  }, [fixtures, labelFixtures]);
  const hasBracketEdges = layout.edges.some((edge) => edge.kind !== 'GROUP_RANK');
  const hasRankEdges = layout.edges.some((edge) => edge.kind === 'GROUP_RANK');

  if (sixTeamState) return <SixTeamAdminBracket canWrite={canWrite} state={sixTeamState} fixtures={fixtures} groups={groups} registrations={registrations} renderFixture={(fixture, labels) => {
    const decorations = nodeDecorationsByFixtureId.get(fixture.id);
    return (
      <BracketCanvasNode
        fixture={fixture}
        title={`${fixture.fixtureNumber}번 경기`}
        fullTitle={decorations?.title ?? fixtureTitle(fixture, labelGroupsById)}
        sideLabels={labels ?? decorations?.sideLabels ?? { HOME: fixtureSideLabel(fixture, 'HOME', labelContext), AWAY: fixtureSideLabel(fixture, 'AWAY', labelContext) }}
        slots={decorations?.slots ?? { HOME: fixture.homeSlotId ? slotsById.get(fixture.homeSlotId) ?? null : null, AWAY: fixture.awaySlotId ? slotsById.get(fixture.awaySlotId) ?? null : null }}
        selected={fixture.id === selectedFixtureId}
        filterMatch={filterMatchIds?.has(fixture.id)}
        canWrite={canWrite}
        pendingRegistrationId={pendingRegistrationId}
        onSelect={onSelectFixture}
        onAssign={onAssignSlot}
        onAssignDirect={onAssignDirect}
      />
    );
  }} />;

  const fitToViewport = () => {
    const el = viewportRef.current;
    if (!el || layout.width <= 0) {
      setScale(1);
      return;
    }
    const available = el.clientWidth > 0 ? el.clientWidth - 24 : 960;
    setScale(clampZoom(Math.min(1, available / layout.width)));
    el.scrollTo({ left: 0, top: 0 });
  };

  const jumpToColumn = (x: number) => {
    const el = viewportRef.current;
    if (!el) return;
    const left = Math.max(0, (x - CANVAS_PADDING) * scale);
    el.scrollTo({ left, behavior: 'smooth' });
  };

  const onViewportPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest('button, a, input, select, textarea, label, [role="button"], summary')) return;
    const el = viewportRef.current;
    if (!el) return;
    panState.current = { x: event.clientX, y: event.clientY, scrollLeft: el.scrollLeft, scrollTop: el.scrollTop };
    setPanning(true);
  };

  const onViewportPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = panState.current;
    const el = viewportRef.current;
    if (!drag || !el) return;
    el.scrollLeft = drag.scrollLeft - (event.clientX - drag.x);
    el.scrollTop = drag.scrollTop - (event.clientY - drag.y);
  };

  const stopPan = () => {
    panState.current = null;
    setPanning(false);
  };

  const scaledWidth = Math.round(layout.width * scale);
  const scaledHeight = Math.round(layout.height * scale);

  return (
    <div
      role="region"
      aria-label="대진 그림"
      className={
        fullscreen
          ? 'tm-on-tint fixed inset-0 z-[var(--z-modal)] flex flex-col gap-2 bg-[var(--card-surface)] p-4'
          : 'tm-on-tint flex flex-col overflow-hidden'
      }
      style={fullscreen ? undefined : { border: '1px solid var(--border)', borderRadius: 'var(--radius-container)', background: 'var(--card-surface-muted)' }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--card-surface)] px-3 py-2">
        {layout.columns.length > 1 ? (
          <nav className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto" aria-label="라운드 바로가기">
            {layout.columns.map((column) => (
              <button
                key={column.key}
                type="button"
                onClick={() => jumpToColumn(column.x)}
                className="tm-chip min-h-[44px] shrink-0 cursor-pointer"
              >
                {column.label}
              </button>
            ))}
          </nav>
        ) : (
          <span className="tm-text-caption text-[var(--text-muted)]">빈 곳을 끌어 이동하거나 Ctrl+휠로 확대·축소할 수 있어요</span>
        )}
        <div className="flex shrink-0 items-center gap-1" role="toolbar" aria-label="대진 보기 배율">
          <AdminButton
            type="button"
            variant="ghost"
            size="sm"
            aria-label="대진 축소"
            onClick={() => setScale((current) => clampZoom(current - ZOOM_STEP))}
            className="min-w-[44px] px-2"
          >
            −
          </AdminButton>
          <AdminButton
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setScale(1)}
            aria-label="배율 100%로 재설정"
            className="px-2 tabular-nums"
          >
            {Math.round(scale * 100)}%
          </AdminButton>
          <AdminButton
            type="button"
            variant="ghost"
            size="sm"
            aria-label="대진 확대"
            onClick={() => setScale((current) => clampZoom(current + ZOOM_STEP))}
            className="min-w-[44px] px-2"
          >
            +
          </AdminButton>
          <AdminButton
            type="button"
            variant="secondary"
            size="sm"
            onClick={fitToViewport}
            aria-label="화면에 맞추기"
            className="px-3"
          >
            맞춤
          </AdminButton>
          <AdminButton
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => setFullscreen((current) => !current)}
            aria-pressed={fullscreen}
            aria-label={fullscreen ? '전체화면 닫기' : '대진 전체화면'}
            className="px-3"
          >
            {fullscreen ? '닫기' : '전체화면'}
          </AdminButton>
        </div>
      </div>

      <div
        ref={viewportRef}
        data-testid="bracket-canvas-viewport"
        onPointerDown={onViewportPointerDown}
        onPointerMove={onViewportPointerMove}
        onPointerUp={stopPan}
        onPointerCancel={stopPan}
        onPointerLeave={stopPan}
        className={`overflow-auto overscroll-contain ${
          fullscreen ? 'min-h-0 flex-1' : 'max-h-[min(76dvh,780px)]'
        } ${panning ? 'cursor-grabbing select-none' : 'cursor-grab'}`}
        style={fullscreen ? undefined : { minHeight: Math.min(520, layout.height + 24) }}
      >
        <div style={{ position: 'relative', width: scaledWidth, height: scaledHeight }}>
          <div
            data-testid="bracket-canvas-stage"
            style={{
              position: 'relative',
              width: layout.width,
              height: layout.height,
              transform: scale === 1 ? undefined : `scale(${scale})`,
              transformOrigin: 'top left',
            }}
          >
        {layout.columns.map((column) => (
          <h3
            key={column.key}
            className="tm-text-caption-strong absolute"
            style={{ left: column.x, top: CANVAS_PADDING, width: column.width }}
          >
            {column.label}
          </h3>
        ))}
        <svg aria-hidden="true" width={layout.width} height={layout.height} className="pointer-events-none absolute left-0 top-0">
          {layout.edges.map((edge) => (
            <path
              key={edge.id}
              d={edge.path}
              fill="none"
              stroke="var(--grey500)"
              strokeWidth={2}
              strokeDasharray={EDGE_STYLE[edge.kind].dash}
            />
          ))}
        </svg>
        {layout.manualByes.map(position => {
          const bye = groupsById.get(position.groupId)?.groupTeams.find(row => row.id === position.id);
          return <button key={position.id} type="button" disabled={!onSelectManualBye}
            onClick={() => onSelectManualBye?.(position.groupId, position.id)}
            className="tm-on-tint absolute flex flex-col justify-center gap-1 rounded-2xl border border-dashed border-[var(--blue500)] bg-[var(--card-surface)] p-3 text-left focus-visible:outline-2 focus-visible:outline-blue-500"
            style={{ left: position.x, top: position.y, width: 232, height: position.height, background: bye?.registrationId ? 'var(--blue50)' : undefined }}>
            <span className="inline-flex w-fit items-center rounded-md bg-[var(--tint-blue)] px-1.5 py-0.5 text-[length:var(--font-size-micro)] font-bold text-[var(--blue700)]">부전승</span>
            <span className="tm-text-label truncate font-semibold">{bye?.teamName ?? '팀 미정'} · {Number(bye?.sortOrder) + 1}번</span>
          </button>;
        })}
        {layout.byeNodes.map(position => {
          const slot = slotsById.get(position.slotId);
          if (!slot) return null;
          const assignable = canWrite && !lockedSlotIds.has(slot.id) && isSlotAssignable(slot);
          const draggable = assignable && slot.registrationId !== null;
          return <button key={slot.id} type="button" aria-label={`부전승 ${slot.teamName ?? slot.label} 편집`}
            draggable={draggable}
            onDragStart={draggable ? (event) => {
              event.dataTransfer.setData(REGISTRATION_DRAG_MIME, slot.registrationId!);
              event.dataTransfer.setData(SOURCE_SLOT_DRAG_MIME, slot.id);
              event.dataTransfer.effectAllowed = 'move';
            } : undefined}
            onClick={() => {
              if (assignable && pendingRegistrationId !== null && pendingRegistrationId !== slot.registrationId) { onAssignSlot(slot.id, pendingRegistrationId); return; }
              if (onSelectBye) onSelectBye(slot.id); else onSelectFixture(position.fixtureId);
            }}
            onDragOver={assignable ? (event) => event.preventDefault() : undefined}
            onDrop={assignable ? (event) => {
              event.preventDefault();
              const registrationId = event.dataTransfer.getData(REGISTRATION_DRAG_MIME);
              const sourceSlotId = event.dataTransfer.getData(SOURCE_SLOT_DRAG_MIME);
              if (registrationId !== '') {
                if (sourceSlotId) onAssignSlot(slot.id, registrationId, sourceSlotId);
                else onAssignSlot(slot.id, registrationId);
              }
            } : undefined}
            className={`tm-on-tint absolute flex flex-col justify-center gap-1 rounded-2xl border border-dashed border-[var(--blue500)] bg-[var(--card-surface)] p-3 text-left focus-visible:outline-2 focus-visible:outline-blue-500${draggable ? ' cursor-grab' : ''}`}
            style={{ left: position.x, top: position.y, width: position.width, height: position.height, background: slot.registrationId !== null ? 'var(--blue50)' : undefined }}>
            <span className="inline-flex w-fit items-center rounded-md bg-[var(--tint-blue)] px-1.5 py-0.5 text-[length:var(--font-size-micro)] font-bold text-[var(--blue700)]">부전승</span><span className="tm-text-label truncate font-semibold">{slot.teamName ?? slot.label}</span>
          </button>;
        })}
        {layout.nodes.map((position) => {
          const fixture = fixturesById.get(position.fixtureId);
          if (fixture === undefined) return null;
          const decorations = nodeDecorationsByFixtureId.get(fixture.id)!;
          return (
            <BracketCanvasNode
              key={fixture.id}
              fixture={fixture}
              position={position}
              title={decorations.title}
              sideLabels={decorations.sideLabels}
              slots={decorations.slots}
              selected={fixture.id === selectedFixtureId}
              filterMatch={filterMatchIds?.has(fixture.id)}
              canWrite={canWrite && !(fixture.groupId !== null && lockedTrackGroupIds.has(fixture.groupId))}
              pendingRegistrationId={pendingRegistrationId}
              onSelect={onSelectFixture}
              onAssign={onAssignSlot}
              onAssignDirect={onAssignDirect}
            />
          );
        })}
        {layout.groupBlocks.map((block) => (
          <BracketGroupBlock
            key={block.groupId}
            block={block}
            hasSplitQualification={lowerGroupRankSourceIds.has(block.groupId)}
            canWrite={canWrite}
            lockedSlotIds={lockedSlotIds}
            pendingRegistrationId={pendingRegistrationId}
            onPlace={onAssignSlot}
            onOpenSlot={(slotId) => {
              const fixtureId = firstFixtureBySlot.get(slotId);
              if (fixtureId !== undefined) onSelectFixture(fixtureId);
            }}
          />
        ))}
        </div>
        </div>
      </div>
      {hasBracketEdges || hasRankEdges ? (
        <div className="flex flex-wrap gap-3 border-t border-[var(--border)] bg-[var(--card-surface)] px-4 py-2">
          {hasBracketEdges ? (
            <p className="tm-text-caption" style={{ color: 'var(--text-muted)' }}>
              실선은 승자, 점선은 패자가 가는 곳이에요.
            </p>
          ) : null}
          {hasRankEdges ? (
            <p className="tm-text-caption" style={{ color: 'var(--text-muted)' }}>
              선과 점이 번갈아 나오는 점선은 조 순위로 올라오는 곳이에요.
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** Named finals have independent geometry: no cross-tournament lines or shared vertical origin. */
export function BracketCanvas(props: BracketCanvasProps) {
  const sectionId = useId();
  const tracks = [...new Set([...props.groups]
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .filter(group => group.phase !== 'group' && group.bracketTrack && !['overall', 'upper', 'lower'].includes(group.bracketTrack))
    .map(group => group.bracketTrack!))];
  if (props.scopedPool || props.sixTeamState || tracks.length === 0) return <SingleBracketCanvas {...props} />;
  const namedGroupIds = new Set(props.groups.filter(group => group.phase !== 'group' && tracks.includes(group.bracketTrack ?? '')).map(group => group.id));
  const sections = [
    { name: '예선·기타 대진', groups: props.groups.filter(group => !namedGroupIds.has(group.id)), fixtures: props.fixtures.filter(fixture => !fixture.groupId || !namedGroupIds.has(fixture.groupId)), preliminary: true },
    ...tracks.map(track => {
      const groups = props.groups.filter(group => group.phase !== 'group' && group.bracketTrack === track);
      const ids = new Set(groups.map(group => group.id));
      return { name: track, groups, fixtures: props.fixtures.filter(fixture => fixture.groupId && ids.has(fixture.groupId)), preliminary: false };
    }),
  ].filter(section => section.groups.length || section.fixtures.length).map(section => ({ ...section, name: section.preliminary && section.groups.every(group => group.phase === 'group') && section.fixtures.every(fixture => section.groups.some(group => group.id === fixture.groupId && group.phase === 'group')) ? '예선 조별리그' : section.name }));
  return <div className="min-w-0 space-y-6">
    <nav aria-label="토너먼트 그림 바로가기" className="tm-bracket-filter-scroll">
      {sections.map((section, index) => <button key={(section.preliminary ? 'preliminary:' : 'final:')+section.name} type="button" className="tm-chip" aria-controls={sectionId+'-'+index} onClick={() => {
        const target = document.getElementById(sectionId+'-'+index);
        if (target instanceof HTMLDetailsElement) {
          target.open = true;
          target.querySelector('summary')?.focus({ preventScroll: true });
        }
        target?.scrollIntoView?.({ block: 'start', behavior: 'auto' });
      }}>{section.name}</button>)}
    </nav>
    {sections.map((section, index) => {
      const ids = new Set(section.groups.map(group => group.id));
      const fixtureSlotIds = new Set(section.fixtures.flatMap(fixture => [fixture.homeSlotId, fixture.awaySlotId]));
      const slots = section.preliminary ? props.slots : props.slots.filter(slot => (slot.groupId !== null && ids.has(slot.groupId)) || fixtureSlotIds.has(slot.id));
      const colorIndex = section.groups.find(group => group.bracketColorIndex !== undefined)?.bracketColorIndex;
      const name = section.name;
      return <details key={(section.preliminary ? 'preliminary:' : 'final:')+section.name} id={sectionId+'-'+index} open className="tm-admin-final-section">
        <summary className="tm-admin-final-summary">
          <span>{colorIndex !== undefined ? <span aria-hidden="true" className={'tm-bracket-filter-dot tm-final-color-'+(colorIndex % 10)} /> : null}{name}</span>
          <span className="tm-text-caption text-[var(--text-muted)]">{section.fixtures.length}경기 · 접기/펼치기</span>
        </summary>
        <SingleBracketCanvas {...props} sixTeamState={null} labelGroups={props.groups} labelFixtures={props.fixtures} groups={section.groups} fixtures={section.fixtures} slots={slots} />
      </details>;
    })}
  </div>;
}
