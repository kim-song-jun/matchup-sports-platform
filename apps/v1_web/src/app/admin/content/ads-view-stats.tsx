'use client';

import { useMemo } from 'react';
import {
  AdminInteractiveTh,
  AdminTableColumnPopover,
  sortAdminRows,
  useAdminTableState,
} from '@/components/admin';
import { adChannelLabel } from '@/lib/admin-labels';
import type { V1AdCampaignDetail, V1AdChannel, V1AdChannelTotals } from '@/types/ads';
import { formatCount, formatCtr, formatKstDateTime, todayStats } from './ads-view-model';

function Stat({ label, value, wide = false }: { label: string; value: string; wide?: boolean }) {
  return (
    <div className={wide ? 'col-span-2' : undefined}>
      <dt className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">{label}</dt>
      <dd className="mt-1 text-[length:var(--font-size-body)] font-bold tabular-nums text-[var(--text-strong)]">{value}</dd>
    </div>
  );
}

function ChannelStats({ channel, totals, today }: { channel: V1AdChannel; totals: V1AdChannelTotals; today: V1AdChannelTotals }) {
  const name = adChannelLabel(channel);
  return (
    <section aria-label={`${name} 성과`} className="flex flex-col gap-2 border-t border-[var(--list-row-border)] pt-3">
      <h3 className="text-[length:var(--font-size-body-sm)] font-bold text-[var(--text-strong)]">{name} 성과</h3>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5">
        <Stat label="누적 노출" value={formatCount(totals.impressions)} />
        <Stat label="누적 클릭" value={formatCount(totals.clicks)} />
        <Stat label="오늘 노출" value={formatCount(today.impressions)} />
        <Stat label="오늘 클릭" value={formatCount(today.clicks)} />
        <Stat label="CTR (클릭 ÷ 노출)" value={formatCtr(totals.impressions, totals.clicks)} wide />
      </dl>
    </section>
  );
}

const DAILY_COLUMNS = [
  { key: 'date', header: '날짜', align: 'left' as const },
  { key: 'channel', header: '채널', align: 'left' as const },
  { key: 'impressions', header: '노출', align: 'right' as const },
  { key: 'clicks', header: '클릭', align: 'right' as const },
  { key: 'ctr', header: 'CTR', align: 'right' as const },
] as const;

const EMPTY_DAILY: V1AdCampaignDetail['stats']['daily'] = [];

/**
 * Cumulative and today's counters per configured channel, the daily table, and the measurement caveat.
 * Counts are reported by readers' browsers, so the panel says what they can miss instead of presenting them as exact.
 */
export function AdStatsPanel({
  channels,
  detail,
  today,
  loading,
  error,
  showDaily,
  dailyId,
}: {
  channels: V1AdChannel[];
  detail: V1AdCampaignDetail | undefined;
  /** KST calendar date, `YYYY-MM-DD`. */
  today: string;
  loading: boolean;
  error?: string;
  showDaily: boolean;
  dailyId: string;
}) {
  const tableState = useAdminTableState({
    tableId: 'ads:daily-stats',
    columns: DAILY_COLUMNS,
  });

  const dailyRows = detail?.stats.daily ?? EMPTY_DAILY;
  const sortedDaily = useMemo(() => {
    if (!tableState.internalSort) return dailyRows;
    const { key, direction } = tableState.internalSort;
    return sortAdminRows(
      dailyRows,
      (row) => {
        if (key === 'date') return row.date;
        if (key === 'channel') return adChannelLabel(row.channel);
        if (key === 'impressions') return row.impressions;
        if (key === 'clicks') return row.clicks;
        return row.impressions > 0 ? row.clicks / row.impressions : null;
      },
      direction,
    );
  }, [dailyRows, tableState.internalSort]);

  if (!detail) {
    return (
      <p role={error ? 'alert' : 'status'} className={`text-[length:var(--font-size-body-sm)] ${error ? 'font-medium text-[var(--red700)]' : 'text-[var(--text-muted)]'}`}>
        {error ?? (loading ? '성과를 불러오고 있어요.' : '')}
      </p>
    );
  }

  const { stats } = detail;
  return (
    <>
      {channels.map((channel) => (
        <ChannelStats key={channel} channel={channel} totals={stats[channel]} today={todayStats(stats.daily, channel, today)} />
      ))}

      <div id={dailyId} hidden={!showDaily}>
        {stats.daily.length === 0 ? (
          <p className="text-[length:var(--font-size-body-sm)] text-[var(--text-muted)]">아직 집계된 날이 없어요.</p>
        ) : (
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-end">
              <AdminTableColumnPopover
                orderedColumns={tableState.orderedColumns}
                hiddenSet={tableState.hiddenSet}
                columnWidths={tableState.columnWidths}
                isCustomized={tableState.isCustomized}
                onToggleVisibility={tableState.toggleColumnVisibility}
                onMoveByStep={tableState.moveColumnByStep}
                onResetColumnWidth={tableState.resetColumnWidth}
                onResetAll={tableState.resetAll}
              />
            </div>
            <div className="relative max-h-[320px] overflow-auto border-y border-[var(--list-row-border)] bg-[var(--card-surface)]">
              <table className="w-full min-w-[320px] text-left text-[length:var(--font-size-label)] text-[var(--text-body)]">
                <caption className="sr-only">일별 노출·클릭 (한국 시간 기준, 최신 날짜 먼저)</caption>
                <colgroup>
                  {tableState.visibleColumns.map((col) => {
                    const customWidth = tableState.columnWidths[col.key];
                    return (
                      <col
                        key={col.key}
                        data-col-key={col.key}
                        style={typeof customWidth === 'number' ? { width: `${customWidth}px` } : undefined}
                      />
                    );
                  })}
                </colgroup>
                <thead className="sticky top-0 z-10 bg-[var(--card-surface)] border-b border-[var(--list-row-border)] text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
                  <tr>
                    {tableState.visibleColumns.map((col) => (
                      <AdminInteractiveTh
                        key={col.key}
                        colKey={col.key}
                        header={col.header}
                        align={col.align}
                        customWidth={tableState.columnWidths[col.key]}
                        isSorted={tableState.internalSort?.key === col.key}
                        sortDirection={tableState.internalSort?.direction ?? 'asc'}
                        onSortClick={() => tableState.toggleInternalSort(col.key)}
                        canReorder={tableState.visibleColumns.length > 1}
                        onDragStart={(event) => tableState.onHeaderDragStart(col.key, event)}
                        onDragOver={(event) => tableState.onHeaderDragOver(col.key, event)}
                        onDragLeave={(event) => tableState.onHeaderDragLeave(col.key, event)}
                        onDrop={(event) => tableState.onHeaderDrop(col.key, event)}
                        onDragEnd={tableState.onHeaderDragEnd}
                        onStartResize={(x, w, thEl) => tableState.startResize(col.key, x, w, thEl)}
                        onResetWidth={() => tableState.resetColumnWidth(col.key)}
                        className="px-3 py-2 font-semibold"
                      />
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--list-row-border)]">
                  {sortedDaily.map((row) => (
                    <tr key={`${row.date}-${row.channel}`} className="hover:bg-[var(--card-surface-muted)] transition-colors text-[var(--text-body)]">
                      {tableState.visibleColumns.map((col) => {
                        const customWidth = tableState.columnWidths[col.key];
                        const widthStyle =
                          typeof customWidth === 'number'
                            ? { width: `${customWidth}px`, minWidth: `${customWidth}px`, maxWidth: `${customWidth}px` }
                            : undefined;
                        if (col.key === 'date') {
                          return <td key={col.key} style={widthStyle} className="px-3 py-2 tabular-nums align-middle">{row.date}</td>;
                        }
                        if (col.key === 'channel') {
                          return <td key={col.key} style={widthStyle} className="px-3 py-2 align-middle">{adChannelLabel(row.channel)}</td>;
                        }
                        if (col.key === 'impressions') {
                          return <td key={col.key} style={widthStyle} className="px-3 py-2 text-right tabular-nums align-middle">{formatCount(row.impressions)}</td>;
                        }
                        if (col.key === 'clicks') {
                          return <td key={col.key} style={widthStyle} className="px-3 py-2 text-right tabular-nums align-middle">{formatCount(row.clicks)}</td>;
                        }
                        return <td key={col.key} style={widthStyle} className="px-3 py-2 text-right font-semibold tabular-nums align-middle">{formatCtr(row.impressions, row.clicks)}</td>;
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      <p className="text-[length:var(--font-size-caption)] leading-5 text-[var(--text-muted)]">
        집계는 네트워크 오류·호출 제한으로 일부 누락될 수 있어요. 브라우저가 보낸 값이라 부풀려질 수도 있어서 청구 근거로 쓰지 않아요.{' '}
        {stats.updatedAt ? `집계 갱신: ${formatKstDateTime(stats.updatedAt)}` : '아직 집계된 이벤트가 없어요.'}
      </p>
    </>
  );
}
