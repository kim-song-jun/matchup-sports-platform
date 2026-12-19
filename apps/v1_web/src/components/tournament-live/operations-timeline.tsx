'use client';

import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type MouseEvent, type ReactNode } from 'react';
import { Clock3, Move, Plus } from 'lucide-react';
import { AdminButton, AdminLinkButton } from '@/components/admin';
import { kstTimeLabel, type BoardCard, type FieldColumn } from './ops-board-model';
import type { CalendarSlotTarget } from './ops-calendar-slot-sheet';

interface OperationsTimelineProps {
  columns: readonly FieldColumn[];
  /** 선택한 날의 카드. 열에 없는 구장의 카드는 그리지 않는다. */
  cards: readonly BoardCard[];
  /** 선택한 날이 오늘일 때만 `HH:mm` 을 준다. */
  nowTimeLabel: string | null;
  /** 선택한 날짜 키 (스크롤 초기 위치 동기화용). */
  dayKey?: string | null;
  /** 경기 슬롯 기본 길이(분). 미지정 시 같은 구장의 연속 경기 간격(15~60분)으로 자동 계산한다. */
  slotDurationMinutes?: number;
  /** 캘린더 위 카드 드래그 이동 및 빈 시간 칸 클릭 배정 허용 여부. */
  canQuickEdit?: boolean;
  /** 구장 추가·담당자 설정 링크(운영 관리자용). */
  manageFieldsHref?: string;
  onRescheduleCard?: (fixtureId: string, target: { fieldKey: string; timeLabel: string }) => void;
  onSlotClick?: (target: CalendarSlotTarget) => void;
  renderCard: (card: BoardCard) => ReactNode;
}

const TIME_COLUMN_PX = 56;
/** 카드 제목과 상태 배지가 한 줄에 들어가는 최소 폭. 판이 이보다 좁아지면 열을 줄이지 않고 가로로 민다. */
const MIN_FIELD_COLUMN_PX = 240;
const COLUMN_GAP_PX = 8;
const ROW_PADDING_PX = 24;

const DEFAULT_START_HOUR = 8;
const DEFAULT_END_HOUR = 22;
const DEFAULT_HOUR_HEIGHT_PX = 112;
const DEFAULT_SLOT_DURATION_MIN = 60;
const MIN_SLOT_DURATION_MIN = 15;
const MAX_SLOT_DURATION_MIN = 60;
const SNAP_STEP_MIN = 5;

function parseMinutes(hhmm: string | null | undefined): number | null {
  if (!hhmm) return null;
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

function formatHour(hour: number): string {
  return `${String(hour).padStart(2, '0')}:00`;
}

function formatMinutes(totalMin: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, totalMin));
  const hh = Math.floor(clamped / 60);
  const mm = clamped % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function deriveSlotDurationMin(cards: readonly BoardCard[], explicit?: number): number {
  if (typeof explicit === 'number' && Number.isFinite(explicit) && explicit > 0) {
    return Math.max(MIN_SLOT_DURATION_MIN, Math.min(MAX_SLOT_DURATION_MIN, Math.round(explicit)));
  }
  const byField = new Map<string, number[]>();
  for (const card of cards) {
    const m = parseMinutes(card.timeLabel);
    if (m === null) continue;
    const list = byField.get(card.fieldKey);
    if (list) list.push(m);
    else byField.set(card.fieldKey, [m]);
  }
  let minGap = DEFAULT_SLOT_DURATION_MIN;
  for (const mins of byField.values()) {
    const sorted = [...new Set(mins)].sort((a, b) => a - b);
    for (let i = 1; i < sorted.length; i += 1) {
      const gap = sorted[i] - sorted[i - 1];
      if (gap > 0 && gap < minGap) minGap = gap;
    }
  }
  return Math.max(MIN_SLOT_DURATION_MIN, Math.min(MAX_SLOT_DURATION_MIN, minGap));
}

function snapPointerMinutes(
  clientY: number,
  element: HTMLElement,
  startMin: number,
  endMin: number,
  pxPerMin: number,
): number {
  const rect = element.getBoundingClientRect();
  const relY = Math.max(0, clientY - rect.top);
  const rawMin = startMin + relY / pxPerMin;
  const snapped = Math.floor(rawMin / SNAP_STEP_MIN) * SNAP_STEP_MIN;
  return Math.max(startMin, Math.min(endMin - SNAP_STEP_MIN, snapped));
}

interface PositionedEvent {
  card: BoardCard;
  startMin: number;
  topPx: number;
  heightPx: number;
  lane: number;
  laneCount: number;
}

/**
 * 구글 캘린더처럼 같은 구장 열에서 시각이 겹치는 경기들을 나란히(lane) 배치한다.
 */
function layoutColumnEvents(
  columnCards: readonly BoardCard[],
  startMin: number,
  endMin: number,
  slotDurationMin: number,
  pxPerMin: number,
): PositionedEvent[] {
  const parsed = columnCards
    .map((card) => {
      const m = parseMinutes(card.timeLabel);
      if (m === null) return null;
      return { card, start: m, end: m + slotDurationMin };
    })
    .filter((entry): entry is { card: BoardCard; start: number; end: number } => entry !== null)
    .sort((a, b) => a.start - b.start || a.card.fixtureId.localeCompare(b.card.fixtureId));

  if (parsed.length === 0) return [];

  // Cluster overlapping events so connected overlap groups share the same laneCount cleanly.
  const clusters: Array<Array<{ card: BoardCard; start: number; end: number; lane: number }>> = [];
  let activeCluster: Array<{ card: BoardCard; start: number; end: number; lane: number }> = [];
  let clusterEnd = -1;

  for (const item of parsed) {
    if (activeCluster.length === 0 || item.start < clusterEnd) {
      activeCluster.push({ ...item, lane: 0 });
      clusterEnd = Math.max(clusterEnd, item.end);
    } else {
      clusters.push(activeCluster);
      activeCluster = [{ ...item, lane: 0 }];
      clusterEnd = item.end;
    }
  }
  if (activeCluster.length > 0) clusters.push(activeCluster);

  const result: PositionedEvent[] = [];
  for (const cluster of clusters) {
    const laneEnds: number[] = [];
    for (const ev of cluster) {
      let assigned = laneEnds.findIndex((endTime) => endTime <= ev.start);
      if (assigned === -1) {
        assigned = laneEnds.length;
        laneEnds.push(ev.end);
      } else {
        laneEnds[assigned] = ev.end;
      }
      ev.lane = assigned;
    }
    const laneCount = Math.max(1, laneEnds.length);
    for (const ev of cluster) {
      const clampedStart = Math.max(startMin, Math.min(endMin - slotDurationMin, ev.start));
      result.push({
        card: ev.card,
        startMin: ev.start,
        topPx: Math.round((clampedStart - startMin) * pxPerMin) + 3,
        heightPx: Math.max(48, Math.round(slotDurationMin * pxPerMin) - 6),
        lane: ev.lane,
        laneCount,
      });
    }
  }
  return result;
}

/** 구장(가로 열) × 연속 하루 시간대(세로 축) 구글 캘린더형 운영 시간표. */
export function OperationsTimeline({
  columns,
  cards,
  nowTimeLabel,
  dayKey,
  slotDurationMinutes,
  canQuickEdit = false,
  manageFieldsHref,
  onRescheduleCard,
  onSlotClick,
  renderCard,
}: OperationsTimelineProps) {
  const [showFullDay, setShowFullDay] = useState(false);
  const [dropPreview, setDropPreview] = useState<{ fieldKey: string; snapMin: number } | null>(null);
  const bodyScrollRef = useRef<HTMLDivElement>(null);

  const slotDurationMin = useMemo(
    () => deriveSlotDurationMin(cards, slotDurationMinutes),
    [cards, slotDurationMinutes],
  );
  const hourHeightPx = useMemo(
    () => (slotDurationMin < 60 ? Math.round((DEFAULT_HOUR_HEIGHT_PX * 60) / slotDurationMin) : DEFAULT_HOUR_HEIGHT_PX),
    [slotDurationMin],
  );
  const pxPerMin = hourHeightPx / 60;

  const timedMinutes = useMemo(
    () => cards.map((card) => parseMinutes(card.timeLabel)).filter((m): m is number => m !== null),
    [cards],
  );
  const liveMinutes = useMemo(
    () =>
      cards
        .filter((card) => card.state === 'live')
        .map((card) => parseMinutes(card.timeLabel))
        .filter((m): m is number => m !== null),
    [cards],
  );
  const nowMinutes = parseMinutes(nowTimeLabel);

  const { startHour, endHour } = useMemo(() => {
    if (showFullDay) return { startHour: 0, endHour: 24 };
    let minH = DEFAULT_START_HOUR;
    let maxH = DEFAULT_END_HOUR;
    for (const m of timedMinutes) {
      const h = Math.floor(m / 60);
      const endH = Math.min(24, Math.ceil((m + slotDurationMin) / 60) + 1);
      if (h < minH) minH = Math.max(0, h);
      if (endH > maxH) maxH = Math.min(24, endH);
    }
    if (nowMinutes !== null) {
      const nh = Math.floor(nowMinutes / 60);
      if (nh < minH) minH = Math.max(0, nh);
      if (nh + 1 > maxH) maxH = Math.min(24, nh + 1);
    }
    return { startHour: minH, endHour: maxH };
  }, [showFullDay, timedMinutes, nowMinutes, slotDurationMin]);

  const hours = useMemo(
    () => Array.from({ length: Math.max(1, endHour - startHour) }, (_, i) => startHour + i),
    [startHour, endHour],
  );

  // Scroll the calendar viewport to current time (or live match) on today, or earliest scheduled match on other days.
  // Guarded with didAutoScrollRef so background polls never yank the operator's scroll position.
  const didAutoScrollRef = useRef(false);
  const prevDayKeyRef = useRef(dayKey);
  if (prevDayKeyRef.current !== dayKey) {
    prevDayKeyRef.current = dayKey;
    didAutoScrollRef.current = false;
  }

  useEffect(() => {
    if (didAutoScrollRef.current) return;
    const scroller = bodyScrollRef.current;
    if (!scroller) return;
    didAutoScrollRef.current = true;
    let focusMin: number;
    if (nowMinutes !== null) {
      const nowTarget = Math.max(startHour * 60, nowMinutes - 30);
      focusMin = liveMinutes.length > 0 ? Math.min(Math.min(...liveMinutes), nowTarget) : nowTarget;
    } else {
      focusMin = timedMinutes.length > 0 ? Math.min(...timedMinutes) : 9 * 60;
    }
    const offsetPx = Math.max(0, Math.round((focusMin - startHour * 60) * pxPerMin - 32));
    scroller.scrollTop = offsetPx;
  }, [dayKey, startHour, showFullDay, hourHeightPx]); // eslint-disable-line react-hooks/exhaustive-deps

  const startMin = startHour * 60;
  const endMin = endHour * 60;

  const positionedByColumn = useMemo(() => {
    const grouped = new Map<string, BoardCard[]>();
    for (const card of cards) {
      const list = grouped.get(card.fieldKey);
      if (list) list.push(card);
      else grouped.set(card.fieldKey, [card]);
    }
    const result = new Map<string, PositionedEvent[]>();
    for (const column of columns) {
      const colCards = grouped.get(column.key) ?? [];
      result.set(column.key, layoutColumnEvents(colCards, startMin, endMin, slotDurationMin, pxPerMin));
    }
    return result;
  }, [cards, columns, startMin, endMin, slotDurationMin, pxPerMin]);

  const subHourFractions = useMemo(
    () =>
      slotDurationMin === 15
        ? [0.25, 0.5, 0.75]
        : slotDurationMin <= 20
          ? [1 / 3, 2 / 3]
          : [0.5],
    [slotDurationMin],
  );

  const resolveDragSnapMin = useCallback(
    (e: DragEvent<HTMLDivElement>) => {
      const eventTime = (e.target as HTMLElement).closest<HTMLElement>('[data-calendar-event="true"]')?.dataset.eventTime;
      const eventMin = parseMinutes(eventTime);
      if (eventMin !== null) {
        return Math.max(startMin, Math.min(endMin - SNAP_STEP_MIN, eventMin));
      }
      return snapPointerMinutes(e.clientY, e.currentTarget, startMin, endMin, pxPerMin);
    },
    [startMin, endMin, pxPerMin],
  );

  const handleColumnDragOver = useCallback(
    (e: DragEvent<HTMLDivElement>, fieldKey: string) => {
      if (!canQuickEdit || !onRescheduleCard) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      const snapMin = resolveDragSnapMin(e);
      setDropPreview((prev) => (prev?.fieldKey === fieldKey && prev.snapMin === snapMin ? prev : { fieldKey, snapMin }));
    },
    [canQuickEdit, onRescheduleCard, resolveDragSnapMin],
  );

  const handleColumnDragLeave = useCallback((e: DragEvent<HTMLDivElement>, fieldKey: string) => {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    setDropPreview((prev) => (prev?.fieldKey === fieldKey ? null : prev));
  }, []);

  const handleColumnDrop = useCallback(
    (e: DragEvent<HTMLDivElement>, fieldKey: string) => {
      if (!canQuickEdit || !onRescheduleCard) return;
      e.preventDefault();
      const fixtureId = e.dataTransfer.getData('text/plain').trim();
      const snapMin = resolveDragSnapMin(e);
      setDropPreview(null);
      if (!fixtureId) return;
      onRescheduleCard(fixtureId, { fieldKey, timeLabel: formatMinutes(snapMin) });
    },
    [canQuickEdit, onRescheduleCard, resolveDragSnapMin],
  );

  const handleColumnClick = useCallback(
    (e: MouseEvent<HTMLDivElement>, column: FieldColumn) => {
      if (!canQuickEdit || !onSlotClick) return;
      if ((e.target as HTMLElement).closest('[data-calendar-event="true"], [data-slot-add="true"]')) return;
      const snapMin = snapPointerMinutes(e.clientY, e.currentTarget, startMin, endMin, pxPerMin);
      onSlotClick({ fieldKey: column.key, fieldName: column.name, timeLabel: formatMinutes(snapMin) });
    },
    [canQuickEdit, onSlotClick, startMin, endMin, pxPerMin],
  );

  const handleClearDropPreview = useCallback(() => setDropPreview(null), []);

  if (columns.length === 0) return null;

  const totalHeightPx = hours.length * hourHeightPx;

  const scrollToNow = () => {
    const scroller = bodyScrollRef.current;
    if (!scroller || nowMinutes === null) return;
    didAutoScrollRef.current = true;
    const targetMin = Math.max(startMin, nowMinutes - 30);
    const offsetPx = Math.max(0, Math.round((targetMin - startMin) * pxPerMin));
    scroller.scrollTop = offsetPx;
  };

  const rowStyle: CSSProperties = {
    gridTemplateColumns: `${TIME_COLUMN_PX}px repeat(${columns.length}, minmax(${MIN_FIELD_COLUMN_PX}px, 1fr))`,
    minWidth: `${TIME_COLUMN_PX + ROW_PADDING_PX + columns.length * (MIN_FIELD_COLUMN_PX + COLUMN_GAP_PX)}px`,
  };

  return (
    <div className="overflow-hidden rounded-2xl border border-[var(--list-row-border)] bg-[var(--card-surface)]">
      {/* ── Top calendar range bar ─────────────────────────────────────── */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--list-row-border)] bg-[var(--card-surface)] px-3.5 py-2.5">
        <div className="flex flex-wrap items-center gap-2 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
          <Clock3 size={14} aria-hidden="true" className="text-[var(--blue600)]" />
          <span className="font-semibold text-[var(--text-strong)]">
            {formatHour(startHour)} ~ {formatHour(endHour)} 타임라인
          </span>
          <span className="tabular-nums">· 경기 {timedMinutes.length}건</span>
          {canQuickEdit ? (
            <span className="hidden md:inline-flex items-center gap-1 text-[length:var(--font-size-micro)] text-[var(--text-muted)]">
              <Move size={11} aria-hidden="true" className="text-[var(--blue600)]" />
              카드를 끌어 시간·구장을 옮기거나 빈 칸을 눌러 경기를 배정해요
            </span>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {manageFieldsHref ? (
            <AdminLinkButton href={manageFieldsHref} variant="secondary" size="sm">
              구장 관리
            </AdminLinkButton>
          ) : null}
          {nowMinutes !== null ? (
            <AdminButton
              variant="secondary"
              size="sm"
              onClick={scrollToNow}
              icon={<Clock3 size={13} aria-hidden="true" />}
            >
              지금 시각
            </AdminButton>
          ) : null}
          <button
            type="button"
            aria-pressed={showFullDay}
            onClick={() => setShowFullDay((prev) => !prev)}
            className="inline-flex min-h-[36px] md:min-h-[32px] md:h-[32px] items-center gap-1 rounded-lg border border-[var(--list-row-border)] bg-[var(--card-surface)] px-3 text-[length:var(--font-size-caption)] font-semibold text-[var(--text-body)] hover:bg-[var(--surface-soft)] transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
          >
            {showFullDay ? '운영 시간대(08~22시)만 보기' : '24시간 전체 보기 (00~24시)'}
          </button>
        </div>
      </div>

      {/* ── Horizontal scroll table (Court columns × Hourly vertical axis) */}
      <div
        role="table"
        aria-label="구장별 경기 시간표"
        tabIndex={0}
        className="overflow-x-auto focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
      >
        {/* Column Headers */}
        <div role="row" style={rowStyle} className="grid gap-2 border-b border-[var(--list-row-border)] bg-[var(--card-surface)] px-3 py-2">
          <div role="columnheader" className="flex items-center justify-end border-r border-[var(--list-row-border)] pr-2">
            <span className="text-[length:var(--font-size-micro)] font-semibold text-[var(--text-body)]">시간</span>
          </div>
          {columns.map((column) => (
            <div key={column.key} role="columnheader" className="min-w-0 border-r border-[var(--list-row-border)] pr-2 last:border-r-0 last:pr-0">
              <p className="text-[length:var(--font-size-body-sm)] font-bold text-[var(--text-strong)]">{column.name}</p>
              <p className="text-[length:var(--font-size-micro)] text-[var(--text-muted)]">
                {column.staffLine}
                {column.expiresLabel === null ? null : (
                  <>
                    {' · '}
                    <span className="font-semibold text-[var(--orange700)]">{column.expiresLabel}</span>
                  </>
                )}
                {` · 경기 ${column.count}`}
              </p>
            </div>
          ))}
        </div>

        {/* Continuous Scrollable Time-Grid */}
        <div ref={bodyScrollRef} className="max-h-[620px] overflow-y-auto overscroll-contain">
          <div
            role="row"
            style={{ ...rowStyle, height: `${totalHeightPx}px` }}
            className="relative grid gap-2 px-3"
          >
            {/* Left vertical hour axis */}
            <div role="rowheader" className="relative border-r border-[var(--list-row-border)] pr-2 select-none">
              {hours.map((h, i) => (
                <div
                  key={h}
                  style={{ top: `${i * hourHeightPx}px`, height: `${hourHeightPx}px` }}
                  className="absolute left-0 right-2 flex items-start justify-end pt-1"
                >
                  <span className="text-[length:var(--font-size-micro)] font-semibold tabular-nums text-[var(--text-muted)]">
                    {formatHour(h)}
                  </span>
                </div>
              ))}
            </div>

            {/* Court columns with hour background lines + positioned events + drag/click targets */}
            {columns.map((column) => (
              <TimelineColumn
                key={column.key}
                column={column}
                positioned={positionedByColumn.get(column.key) ?? EMPTY_POSITIONED}
                colPreview={dropPreview?.fieldKey === column.key ? dropPreview.snapMin : null}
                hours={hours}
                hourHeightPx={hourHeightPx}
                subHourFractions={subHourFractions}
                startMin={startMin}
                pxPerMin={pxPerMin}
                canQuickEdit={canQuickEdit}
                hasRescheduleCard={Boolean(onRescheduleCard)}
                renderCard={renderCard}
                onColumnDragOver={handleColumnDragOver}
                onColumnDragLeave={handleColumnDragLeave}
                onColumnDrop={handleColumnDrop}
                onColumnClick={handleColumnClick}
                onSlotClick={onSlotClick}
                onDragEnd={handleClearDropPreview}
              />
            ))}

            {/* Google Calendar style Current Time indicator */}
            <TimelineNowLine
              nowTimeLabel={nowTimeLabel}
              startMin={startMin}
              endMin={endMin}
              pxPerMin={pxPerMin}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

const EMPTY_POSITIONED: PositionedEvent[] = [];

interface TimelineColumnProps {
  column: FieldColumn;
  positioned: readonly PositionedEvent[];
  colPreview: number | null;
  hours: readonly number[];
  hourHeightPx: number;
  subHourFractions: readonly number[];
  startMin: number;
  pxPerMin: number;
  canQuickEdit: boolean;
  hasRescheduleCard: boolean;
  renderCard: (card: BoardCard) => ReactNode;
  onColumnDragOver: (e: DragEvent<HTMLDivElement>, fieldKey: string) => void;
  onColumnDragLeave: (e: DragEvent<HTMLDivElement>, fieldKey: string) => void;
  onColumnDrop: (e: DragEvent<HTMLDivElement>, fieldKey: string) => void;
  onColumnClick: (e: MouseEvent<HTMLDivElement>, column: FieldColumn) => void;
  onSlotClick?: (target: CalendarSlotTarget) => void;
  onDragEnd: () => void;
}

const TimelineColumn = memo(function TimelineColumn({
  column,
  positioned,
  colPreview,
  hours,
  hourHeightPx,
  subHourFractions,
  startMin,
  pxPerMin,
  canQuickEdit,
  hasRescheduleCard,
  renderCard,
  onColumnDragOver,
  onColumnDragLeave,
  onColumnDrop,
  onColumnClick,
  onSlotClick,
  onDragEnd,
}: TimelineColumnProps) {
  const showSameTimeButtons = Boolean(canQuickEdit && onSlotClick);
  const gutterPx = showSameTimeButtons ? 32 : 0;
  const occupiedSlots = useMemo(() => {
    if (!showSameTimeButtons) return [];
    const seen = new Set<string>();
    const list: Array<{ timeLabel: string; topPx: number }> = [];
    for (const ev of positioned) {
      if (!ev.card.timeLabel || seen.has(ev.card.timeLabel)) continue;
      seen.add(ev.card.timeLabel);
      list.push({ timeLabel: ev.card.timeLabel, topPx: ev.topPx });
    }
    return list;
  }, [positioned, showSameTimeButtons]);
  const hasSameTimeCollision = colPreview !== null && positioned.some((ev) => ev.startMin === colPreview);

  return (
    <div
      role="cell"
      aria-label={canQuickEdit ? `${column.name} 시간표 (클릭하여 경기 배정)` : undefined}
      onDragOver={(e) => onColumnDragOver(e, column.key)}
      onDragLeave={(e) => onColumnDragLeave(e, column.key)}
      onDrop={(e) => onColumnDrop(e, column.key)}
      onClick={(e) => onColumnClick(e, column)}
      className={`relative min-w-0 border-r border-[var(--list-row-border)] pr-2 last:border-r-0 last:pr-0 ${
        canQuickEdit ? 'cursor-pointer' : ''
      }`}
    >
      {/* Hour & sub-hour grid lines */}
      {hours.map((h, i) => (
        <div
          key={h}
          style={{ top: `${i * hourHeightPx}px`, height: `${hourHeightPx}px` }}
          className={`pointer-events-none absolute left-0 right-0 ${i > 0 ? 'border-t border-[var(--list-row-border)]' : ''}`}
        >
          {subHourFractions.map((frac) => (
            <div
              key={frac}
              style={{ top: `${Math.round(hourHeightPx * frac)}px` }}
              className="absolute left-0 right-0 border-t border-dashed border-[var(--list-row-border)]/70"
            />
          ))}
        </div>
      ))}

      {/* Drag-over drop preview */}
      {colPreview !== null ? (
        <div
          aria-hidden="true"
          style={{
            top: `${Math.round((colPreview - startMin) * pxPerMin) + 2}px`,
            height: `${Math.max(24, Math.round(SNAP_STEP_MIN * pxPerMin) - 4)}px`,
            left: '0px',
            right: '4px',
          }}
          className="pointer-events-none absolute z-30 flex items-center justify-center rounded-xl border border-dashed border-[var(--blue500)] bg-[var(--tint-blue)] px-2 text-[length:var(--font-size-micro)] font-bold tabular-nums text-[var(--blue700)]"
        >
          {formatMinutes(colPreview)} · {column.name}{hasSameTimeCollision ? ' (동시 배치)' : '(으)로 이동'}
        </div>
      ) : null}

      {/* Event blocks */}
      {positioned.map((ev) => {
        const canDrag = Boolean(
          canQuickEdit &&
            hasRescheduleCard &&
            ev.card.state !== 'cancelled' &&
            ev.card.state !== 'result-done' &&
            ev.card.state !== 'result-void',
        );
        return (
          <div
            key={ev.card.fixtureId}
            data-calendar-event="true"
            data-event-time={ev.card.timeLabel ?? ''}
            draggable={canDrag}
            onDragStart={(e) => {
              if (!canDrag) return;
              e.dataTransfer.setData('text/plain', ev.card.fixtureId);
              e.dataTransfer.effectAllowed = 'move';
            }}
            onDragEnd={onDragEnd}
            style={{
              top: `${ev.topPx}px`,
              height: `${ev.heightPx}px`,
              left: gutterPx > 0 ? `calc((100% - ${gutterPx}px) * ${ev.lane} / ${ev.laneCount})` : `${(ev.lane * 100) / ev.laneCount}%`,
              width:
                gutterPx > 0
                  ? `calc((100% - ${gutterPx}px) / ${ev.laneCount} - ${ev.laneCount > 1 ? 2 : 4}px)`
                  : `calc(${100 / ev.laneCount}% - ${ev.laneCount > 1 ? 2 : 4}px)`,
            }}
            className={`absolute z-10 ${canDrag ? 'cursor-grab active:cursor-grabbing' : ''}`}
          >
            {renderCard(ev.card)}
          </div>
        );
      })}

      {/* Simultaneous same-time add buttons in reserved right gutter */}
      {showSameTimeButtons && onSlotClick
        ? occupiedSlots.map((slot) => (
            <button
              key={slot.timeLabel}
              type="button"
              data-slot-add="true"
              aria-label={`${column.name} ${slot.timeLabel} 같은 시간에 경기 추가`}
              title={`${slot.timeLabel} 같은 시간에 경기 추가`}
              onClick={(e) => {
                e.stopPropagation();
                onSlotClick({ fieldKey: column.key, fieldName: column.name, timeLabel: slot.timeLabel });
              }}
              style={{ top: `${Math.max(4, slot.topPx + 4)}px`, right: '4px' }}
              className="absolute z-20 inline-flex h-6 w-6 items-center justify-center rounded-lg after:absolute after:left-1/2 after:top-1/2 after:size-11 after:-translate-x-1/2 after:-translate-y-1/2 after:content-[''] border border-[var(--border-strong)] bg-[var(--card-surface)] text-[var(--blue600)] transition-colors hover:border-[var(--blue500)] hover:bg-[var(--tint-blue)] focus-visible:outline-2 focus-visible:outline-blue-500"
            >
              <Plus size={13} aria-hidden="true" />
            </button>
          ))
        : null}
    </div>
  );
});

function TimelineNowLine({
  nowTimeLabel,
  startMin,
  endMin,
  pxPerMin,
}: {
  nowTimeLabel: string | null;
  startMin: number;
  endMin: number;
  pxPerMin: number;
}) {
  const [liveState, setLiveState] = useState<{ base: string | null; label: string | null }>({
    base: nowTimeLabel,
    label: nowTimeLabel,
  });

  useEffect(() => {
    setLiveState({ base: nowTimeLabel, label: nowTimeLabel });
    if (nowTimeLabel === null) return;
    const timer = setInterval(() => {
      setLiveState({ base: nowTimeLabel, label: kstTimeLabel(new Date().toISOString()) });
    }, 30_000);
    return () => clearInterval(timer);
  }, [nowTimeLabel]);

  const activeLabel = liveState.base === nowTimeLabel ? liveState.label : nowTimeLabel;
  const nowMinutes = parseMinutes(activeLabel);
  if (activeLabel === null || nowMinutes === null || nowMinutes < startMin || nowMinutes > endMin) {
    return null;
  }
  const nowTopPx = Math.round((nowMinutes - startMin) * pxPerMin);

  return (
    <div
      role="separator"
      aria-label={`지금 ${activeLabel}`}
      style={{ top: `${nowTopPx}px` }}
      className="pointer-events-none absolute left-0 right-0 z-20 flex items-center"
    >
      <span
        className="ml-1 inline-flex items-center gap-1 rounded-full bg-[var(--blue500)] px-2 py-0.5 text-[length:var(--font-size-micro)] font-bold tabular-nums text-white shadow-sm"
        style={{ color: 'var(--static-white)' }}
      >
        <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-white" />
        지금 {activeLabel}
      </span>
      <span aria-hidden="true" className="h-0.5 flex-1 bg-[var(--blue500)]" />
    </div>
  );
}
