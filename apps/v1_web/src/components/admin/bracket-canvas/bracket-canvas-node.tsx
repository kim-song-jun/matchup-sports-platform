'use client';

import { memo, type DragEvent } from 'react';
import { formatKstDateShort, formatKstTime } from '@/lib/date-utils';
import { Zap } from 'lucide-react';
import { StatusChip } from '@/components/v1-ui/status-chip';
import { bracketNodeStateChip } from '@/lib/competition-status';
import {
  CANVAS_FOOTER_HEIGHT,
  CANVAS_HEADER_HEIGHT,
  CANVAS_NODE_HEIGHT,
  CANVAS_ROW_HEIGHT,
  classifyFixtureSide,
  fixtureNodeState,
  isFixtureLocked,
  isSlotAssignable,
  type CanvasNodeLayout,
  type SideKey,
} from '@/lib/bracket-canvas-layout';
import type { V1AdminBracketFixture, V1AdminBracketSlot } from '@/types/api';
import { REGISTRATION_DRAG_MIME, SOURCE_SLOT_DRAG_MIME } from './bracket-canvas-dnd';
import { fixtureOpenerProps } from './fixture-opener-focus';

const SIDE_NAME: Record<SideKey, string> = { HOME: '홈', AWAY: '원정' };

export type BracketCanvasNodeProps = {
  fixture: V1AdminBracketFixture;
  /** Absolute canvas placement; omitted when the node fills a parent grid cell. */
  position?: CanvasNodeLayout;
  title: string;
  /** Accessible name when the visible title is short because the grid cell already conveys group/round. */
  fullTitle?: string;
  sideLabels: Record<SideKey, string>;
  slots: { HOME: V1AdminBracketSlot | null; AWAY: V1AdminBracketSlot | null };
  selected: boolean;
  /** 「시간 미정만 보기」 같은 필터가 켜졌을 때 이 칸이 해당하는지. 생략하면 필터가 없다. 글자 대비는 그대로 두고 지면·테두리·푸터 글자로만 구분한다. */
  filterMatch?: boolean;
  canWrite: boolean;
  pendingRegistrationId: string | null;
  onSelect: (fixtureId: string) => void;
  onAssign: (slotId: string, registrationId: string, sourceSlotId?: string) => void;
  onAssignDirect: (fixtureId: string, side: SideKey, registrationId: string) => void;
};

export const BracketCanvasNode = memo(function BracketCanvasNode({
  fixture,
  position,
  title,
  fullTitle,
  sideLabels,
  slots,
  selected,
  filterMatch,
  canWrite,
  pendingRegistrationId,
  onSelect,
  onAssign,
  onAssignDirect,
}: BracketCanvasNodeProps) {
  const accessibleTitle = fullTitle ?? title;
  const placement =
    position === undefined
      ? { position: 'relative' as const, width: '100%', height: CANVAS_NODE_HEIGHT }
      : { left: position.x, top: position.y, width: position.width, height: position.height };
  const state = fixtureNodeState(fixture.game);
  const chip = bracketNodeStateChip(state);
  const locked = isFixtureLocked(fixture);
  const revision = fixture.game?.latestRevision ?? null;
  const voided = revision?.state === 'VOID';
  const score = voided ? null : (revision?.score ?? null);
  const quick = !voided && revision?.entryMethod === 'quick';
  const penalty = score?.penalties ? `PK ${score.penalties.home}:${score.penalties.away}` : null;
  const when = `${fixture.scheduledAt ? `${formatKstDateShort(fixture.scheduledAt)} ${formatKstTime(fixture.scheduledAt)}` : '시간 미정'}`;
  const footer = [voided ? '무효 처리됨' : quick ? '빠른 점수 입력' : null, penalty].filter((part): part is string => part !== null);

  const resolvedSlots = new Map([slots.HOME, slots.AWAY].filter((slot): slot is V1AdminBracketSlot => slot !== null).map((slot) => [slot.id, slot]));

  const renderSide = (side: SideKey) => {
    const slot = slots[side];
    const direct = classifyFixtureSide(fixture, side, resolvedSlots) === 'direct';
    const assignable = canWrite && !locked && (direct || (slot !== null && isSlotAssignable(slot)));
    const filled = (side === 'HOME' ? fixture.homeRegistrationId : fixture.awayRegistrationId) !== null;
    const currentRegId = slot?.registrationId ?? (side === 'HOME' ? fixture.homeRegistrationId : fixture.awayRegistrationId);
    const placing = assignable && pendingRegistrationId !== null && pendingRegistrationId !== currentRegId;
    const dragRegId = assignable && filled ? currentRegId : null;
    const place = (registrationId: string, sourceSlotId?: string) =>
      direct
        ? onAssignDirect(fixture.id, side, registrationId)
        : slot !== null && (sourceSlotId ? onAssign(slot.id, registrationId, sourceSlotId) : onAssign(slot.id, registrationId));
    const sideScore = score === null ? null : side === 'HOME' ? score.home : score.away;
    return (
      <div
        key={side}
        data-side={side}
        draggable={dragRegId !== null}
        // The divider is drawn over the row instead of being a border, so the team button fills the full 44px row.
        className={`tm-on-tint relative before:pointer-events-none before:absolute before:inset-x-0 before:top-0 before:h-px before:bg-[var(--border)]${dragRegId !== null ? ' cursor-grab' : ''}`}
        style={{ height: CANVAS_ROW_HEIGHT, background: filled && slot?.kind === 'BYE' ? 'var(--blue50)' : undefined }}
        onDragStart={
          dragRegId !== null
            ? (event: DragEvent) => {
                event.dataTransfer.setData(REGISTRATION_DRAG_MIME, dragRegId);
                if (slot !== null) event.dataTransfer.setData(SOURCE_SLOT_DRAG_MIME, slot.id);
                event.dataTransfer.effectAllowed = 'move';
              }
            : undefined
        }
        onDragOver={assignable ? (event: DragEvent) => event.preventDefault() : undefined}
        onDrop={
          assignable
            ? (event: DragEvent) => {
                event.preventDefault();
                const registrationId = event.dataTransfer.getData(REGISTRATION_DRAG_MIME);
                const sourceSlotId = event.dataTransfer.getData(SOURCE_SLOT_DRAG_MIME);
                if (registrationId !== '') place(registrationId, sourceSlotId || undefined);
              }
            : undefined
        }
      >
        <button
          type="button"
          aria-label={`${SIDE_NAME[side]} ${sideLabels[side]}${placing ? ', 선택한 팀을 여기에 넣어요' : ''}`}
          onClick={() => (placing ? place(pendingRegistrationId) : onSelect(fixture.id))}
          className={`flex h-full w-full items-center justify-between gap-2 px-3 text-left transition-colors hover:bg-[var(--surface-soft)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-blue-500${placing ? ' tm-on-tint bg-[var(--blue50)]' : ''}`}
        >
          <span
            className={`tm-text-label min-w-0 flex-1 truncate${filled ? ' font-semibold' : ''}`}
            style={{ color: filled || placing ? 'var(--text-strong)' : 'var(--text-muted)' }}
          >
            {sideLabels[side]}
          </span>
          {placing ? (
            <span className="tm-text-caption-strong shrink-0" style={{ color: 'var(--blue700)' }}>
              {filled ? '자리 바꾸기' : '여기에 넣기'}
            </span>
          ) : sideScore !== null ? (
            <span className="tab-num tm-text-body-lg shrink-0 font-bold" style={{ color: 'var(--text-strong)' }}>
              {sideScore}
            </span>
          ) : null}
        </button>
      </div>
    );
  };

  return (
    <div
      role="group"
      aria-label={`${accessibleTitle}, ${chip.label}`}
      data-fixture-id={fixture.id}
      data-state={state}
      data-filter-match={filterMatch === undefined ? undefined : String(filterMatch)}
      className={`tm-on-tint ${position === undefined ? '' : 'absolute '}overflow-hidden bg-[var(--card-surface)]`}
      style={{
        ...placement,
        borderRadius: 'var(--radius-container)',
        // 선택은 옅은 배경 + 1px 테두리 색이다. 두꺼운 색 테두리는 쓰지 않는다.
        border: selected ? '1px solid var(--blue500)' : filterMatch === false ? '1px solid var(--border)' : '1px solid var(--border-strong)',
        background: selected ? 'var(--blue50)' : filterMatch === false ? 'var(--surface-soft)' : undefined,
      }}
    >
      <button
        type="button"
        aria-pressed={selected}
        aria-label={`${accessibleTitle} 열기`}
        {...fixtureOpenerProps(fixture.id)}
        onClick={() => onSelect(fixture.id)}
        className="flex w-full items-center justify-between gap-2 px-3 text-left transition-colors hover:bg-[var(--surface-soft)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-blue-500"
        style={{ height: CANVAS_HEADER_HEIGHT }}
      >
        <span className="tm-text-label min-w-0 truncate font-semibold" style={{ color: 'var(--text-strong)' }}>
          {title}
        </span>
        <StatusChip chip={chip} />
      </button>
      {renderSide('HOME')}
      {renderSide('AWAY')}
      <div
        className="tm-text-caption flex items-center justify-between gap-2 whitespace-nowrap border-t border-[var(--border)] px-2"
        style={{ height: CANVAS_FOOTER_HEIGHT, color: 'var(--text-muted)' }}
      >
        <button type="button" className={`h-full min-w-0 flex-1 truncate text-left${filterMatch === true ? ' font-semibold' : ''}`}
          style={filterMatch === true ? { color: 'var(--text-strong)' } : undefined} onClick={() => onSelect(fixture.id)}
          title={`${when} · ${fixture.venue || '구장 미정'}`}>{when} · {fixture.venue || '구장 미정'}</button>
        {footer.length ? <span className="flex min-w-0 items-center gap-1" title={footer.join(' · ')}>{quick ? <Zap size={12} aria-label="빠른 점수 입력" className="shrink-0" /> : null}<span className="shrink-0">{voided ? '무효 처리됨' : penalty}</span></span> : null}
      </div>
    </div>
  );
});
