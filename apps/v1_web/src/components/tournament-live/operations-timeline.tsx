'use client';

import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Clock3 } from 'lucide-react';
import { type BoardCard, type FieldColumn } from './ops-board-model';

interface OperationsTimelineProps {
  columns: readonly FieldColumn[];
  /** 선택한 날의 카드. 열에 없는 구장의 카드는 그리지 않는다. */
  cards: readonly BoardCard[];
  /** 선택한 날이 오늘일 때만 `HH:mm` 을 준다. */
  nowTimeLabel: string | null;
  /** 선택한 날짜 키 (스크롤 초기 위치 동기화용). */
  dayKey?: string | null;
  renderCard: (card: BoardCard) => ReactNode;
}

const TIME_COLUMN_PX = 56;
/** 카드 제목과 상태 배지가 한 줄에 들어가는 최소 폭. 판이 이보다 좁아지면 열을 줄이지 않고 가로로 민다. */
const MIN_FIELD_COLUMN_PX = 240;
const COLUMN_GAP_PX = 8;
const ROW_PADDING_PX = 24;

const DEFAULT_START_HOUR = 8;
const DEFAULT_END_HOUR = 22;
const HOUR_HEIGHT_PX = 88;
const PX_PER_MIN = HOUR_HEIGHT_PX / 60;
const MIN_SLOT_DURATION_MIN = 54; // ~79px visual card slot so 2 lines + action pill never clip

function parseMinutes(hhmm: string | null | undefined): number | null {
  if (!hhmm) return null;
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

function formatHour(hour: number): string {
  return `${String(hour).padStart(2, '0')}:00`;
}

interface PositionedEvent {
  card: BoardCard;
  topPx: number;
  heightPx: number;
  lane: number;
  laneCount: number;
}

/**
 * 구글 캘린더처럼 같은 구장 열에서 시각이 겹치는 경기들을 나란히(lane) 배치한다.
 */
function layoutColumnEvents(columnCards: readonly BoardCard[], startMin: number, endMin: number): PositionedEvent[] {
  const parsed = columnCards
    .map((card) => {
      const m = parseMinutes(card.timeLabel);
      if (m === null) return null;
      return { card, start: m, end: m + MIN_SLOT_DURATION_MIN };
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
      const clampedStart = Math.max(startMin, Math.min(endMin - MIN_SLOT_DURATION_MIN, ev.start));
      result.push({
        card: ev.card,
        topPx: Math.round((clampedStart - startMin) * PX_PER_MIN) + 2,
        heightPx: Math.round(MIN_SLOT_DURATION_MIN * PX_PER_MIN) - 4,
        lane: ev.lane,
        laneCount,
      });
    }
  }
  return result;
}

/** 구장(가로 열) × 연속 하루 시간대(세로 축) 구글 캘린더형 운영 시간표. */
export function OperationsTimeline({ columns, cards, nowTimeLabel, dayKey, renderCard }: OperationsTimelineProps) {
  const [showFullDay, setShowFullDay] = useState(false);
  const bodyScrollRef = useRef<HTMLDivElement>(null);

  const timedMinutes = useMemo(
    () => cards.map((card) => parseMinutes(card.timeLabel)).filter((m): m is number => m !== null),
    [cards],
  );
  const nowMinutes = parseMinutes(nowTimeLabel);

  const { startHour, endHour } = useMemo(() => {
    if (showFullDay) return { startHour: 0, endHour: 24 };
    let minH = DEFAULT_START_HOUR;
    let maxH = DEFAULT_END_HOUR;
    for (const m of timedMinutes) {
      const h = Math.floor(m / 60);
      const endH = Math.min(24, Math.ceil((m + MIN_SLOT_DURATION_MIN) / 60) + 1);
      if (h < minH) minH = Math.max(0, h);
      if (endH > maxH) maxH = Math.min(24, endH);
    }
    if (nowMinutes !== null) {
      const nh = Math.floor(nowMinutes / 60);
      if (nh < minH) minH = Math.max(0, nh);
      if (nh + 1 > maxH) maxH = Math.min(24, nh + 1);
    }
    return { startHour: minH, endHour: maxH };
  }, [showFullDay, timedMinutes, nowMinutes]);

  const hours = useMemo(
    () => Array.from({ length: Math.max(1, endHour - startHour) }, (_, i) => startHour + i),
    [startHour, endHour],
  );

  // Scroll the calendar viewport so the earliest scheduled match (or current hour) starts comfortably in view.
  useEffect(() => {
    const scroller = bodyScrollRef.current;
    if (!scroller) return;
    const focusMin = timedMinutes.length > 0 ? Math.min(...timedMinutes) : (nowMinutes ?? 9 * 60);
    const offsetPx = Math.max(0, Math.round((focusMin / 60 - startHour) * HOUR_HEIGHT_PX - 32));
    scroller.scrollTop = offsetPx;
  }, [dayKey, startHour, showFullDay]); // eslint-disable-line react-hooks/exhaustive-deps

  if (columns.length === 0) return null;

  const startMin = startHour * 60;
  const endMin = endHour * 60;
  const totalHeightPx = hours.length * HOUR_HEIGHT_PX;

  const rowStyle: CSSProperties = {
    gridTemplateColumns: `${TIME_COLUMN_PX}px repeat(${columns.length}, minmax(${MIN_FIELD_COLUMN_PX}px, 1fr))`,
    minWidth: `${TIME_COLUMN_PX + ROW_PADDING_PX + columns.length * (MIN_FIELD_COLUMN_PX + COLUMN_GAP_PX)}px`,
  };

  const showNowLine = nowTimeLabel !== null && nowMinutes !== null && nowMinutes >= startMin && nowMinutes <= endMin;
  const nowTopPx = showNowLine && nowMinutes !== null ? Math.round((nowMinutes - startMin) * PX_PER_MIN) : 0;

  return (
    <div className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--card-surface)] shadow-[var(--shadow-card)]">
      {/* ── Top calendar range bar ─────────────────────────────────────── */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--surface-soft)] px-3.5 py-2">
        <div className="flex items-center gap-2 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
          <Clock3 size={14} aria-hidden="true" className="text-[var(--blue600)]" />
          <span className="font-semibold text-[var(--text-strong)]">
            {formatHour(startHour)} ~ {formatHour(endHour)} 타임라인
          </span>
          <span className="tabular-nums">· 경기 {timedMinutes.length}건</span>
        </div>
        <button
          type="button"
          aria-pressed={showFullDay}
          onClick={() => setShowFullDay((prev) => !prev)}
          className="inline-flex h-7 items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--card-surface)] px-2.5 text-[length:var(--font-size-micro)] font-semibold text-[var(--text-body)] hover:bg-[var(--blue50)] hover:text-[var(--blue700)] transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
        >
          {showFullDay ? '운영 시간대(08~22시)만 보기' : '24시간 전체 보기 (00~24시)'}
        </button>
      </div>

      {/* ── Horizontal scroll table (Court columns × Hourly vertical axis) */}
      <div
        role="table"
        aria-label="구장별 경기 시간표"
        tabIndex={0}
        className="overflow-x-auto focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
      >
        {/* Column Headers */}
        <div role="row" style={rowStyle} className="grid gap-2 border-b border-[var(--border)] bg-[var(--grey100)] px-3 py-2">
          <div role="columnheader" className="flex items-center justify-end border-r border-[var(--border)] pr-2">
            <span className="text-[length:var(--font-size-micro)] font-semibold text-[var(--text-body)]">시간</span>
          </div>
          {columns.map((column) => (
            <div key={column.key} role="columnheader" className="min-w-0 border-r border-[var(--border)]/60 pr-2 last:border-r-0 last:pr-0">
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
            <div role="rowheader" className="relative border-r border-[var(--border)] pr-2 select-none">
              {hours.map((h, i) => (
                <div
                  key={h}
                  style={{ top: `${i * HOUR_HEIGHT_PX}px`, height: `${HOUR_HEIGHT_PX}px` }}
                  className="absolute left-0 right-2 flex items-start justify-end pt-1"
                >
                  <span className="text-[length:var(--font-size-micro)] font-semibold tabular-nums text-[var(--text-muted)]">
                    {formatHour(h)}
                  </span>
                </div>
              ))}
            </div>

            {/* Court columns with hour background lines + positioned events */}
            {columns.map((column) => {
              const colCards = cards.filter((card) => card.fieldKey === column.key);
              const positioned = layoutColumnEvents(colCards, startMin, endMin);
              return (
                <div
                  key={column.key}
                  role="cell"
                  className="relative min-w-0 border-r border-[var(--border)]/60 pr-2 last:border-r-0 last:pr-0"
                >
                  {/* Hour & 30-min grid lines */}
                  {hours.map((h, i) => (
                    <div
                      key={h}
                      style={{ top: `${i * HOUR_HEIGHT_PX}px`, height: `${HOUR_HEIGHT_PX}px` }}
                      className={`pointer-events-none absolute left-0 right-0 ${i > 0 ? 'border-t border-[var(--border)]/80' : ''}`}
                    >
                      <div
                        style={{ top: `${Math.round(HOUR_HEIGHT_PX / 2)}px` }}
                        className="absolute left-0 right-0 border-t border-dashed border-[var(--border)]/45"
                      />
                    </div>
                  ))}

                  {/* Event blocks */}
                  {positioned.map((ev) => {
                    const widthPct = 100 / ev.laneCount;
                    const leftPct = ev.lane * widthPct;
                    return (
                      <div
                        key={ev.card.fixtureId}
                        style={{
                          top: `${ev.topPx}px`,
                          height: `${ev.heightPx}px`,
                          left: `${leftPct}%`,
                          width: `calc(${widthPct}% - 4px)`,
                        }}
                        className="absolute z-10"
                      >
                        {renderCard(ev.card)}
                      </div>
                    );
                  })}
                </div>
              );
            })}

            {/* Google Calendar style Current Time indicator */}
            {showNowLine ? (
              <div
                role="separator"
                aria-label={`지금 ${nowTimeLabel}`}
                style={{ top: `${nowTopPx}px` }}
                className="pointer-events-none absolute left-0 right-0 z-20 flex items-center"
              >
                <span
                  className="ml-1 inline-flex items-center gap-1 rounded-full bg-[var(--blue500)] px-2 py-0.5 text-[length:var(--font-size-micro)] font-bold tabular-nums text-white shadow-sm"
                  style={{ color: 'var(--static-white)' }}
                >
                  <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-white" />
                  지금 {nowTimeLabel}
                </span>
                <span aria-hidden="true" className="h-0.5 flex-1 bg-[var(--blue500)]" />
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
