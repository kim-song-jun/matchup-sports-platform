'use client';

import { useMemo } from 'react';
import { AlertTriangle } from 'lucide-react';
import { AdminInteractiveTh, AdminTableColumnPopover } from '../admin-table-column-popover';
import { sortAdminRows, useAdminTableState } from '../admin-table-state';
import type { LeagueStandingsGroup } from '@/lib/bracket-league-standings-model';

const STANDINGS_COLUMNS = [
  { key: 'rank', header: '순위', align: 'center' as const, defaultWidth: 36 },
  { key: 'team', header: '팀', align: 'left' as const, defaultWidth: undefined },
  { key: 'played', header: '경기', align: 'center' as const, defaultWidth: 32 },
  { key: 'wins', header: '승', align: 'center' as const, defaultWidth: 32 },
  { key: 'draws', header: '무', align: 'center' as const, defaultWidth: 32 },
  { key: 'losses', header: '패', align: 'center' as const, defaultWidth: 32 },
  { key: 'gd', header: '득실', align: 'center' as const, defaultWidth: 32 },
  { key: 'points', header: '승점', align: 'center' as const, defaultWidth: 32 },
] as const;

const signed = (n: number) => (n > 0 ? `+${n}` : String(n));

function GroupStandingsTable({ group }: { group: LeagueStandingsGroup }) {
  const tableState = useAdminTableState({
    tableId: `bracket-standings:${group.groupId}`,
    columns: STANDINGS_COLUMNS,
  });

  const displayRows = useMemo(() => {
    if (!tableState.internalSort) return group.rows;
    const { key, direction } = tableState.internalSort;
    return sortAdminRows(
      group.rows,
      (row) => {
        if (key === 'rank') return row.rankUndecided ? null : row.rank;
        if (key === 'team') return row.teamName;
        if (key === 'played') return row.played;
        if (key === 'wins') return row.wins;
        if (key === 'draws') return row.draws;
        if (key === 'losses') return row.losses;
        if (key === 'gd') return row.goalDifference;
        return row.points;
      },
      direction,
    );
  }, [group.rows, tableState.internalSort]);

  return (
    <section
      aria-label={`${group.name} 순위`}
      style={{ border: '1px solid var(--border)', borderRadius: 'var(--radius-container)', background: 'var(--card-surface)' }}
    >
      <div className="flex items-center justify-between gap-2 px-3 pt-3">
        <h3 className="tm-text-caption-strong">{group.name} 순위</h3>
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
      <div className="relative overflow-x-auto">
        <table className={tableState.hasCustomWidths ? 'w-max min-w-full' : 'w-full table-fixed'}>
          <caption className="sr-only">{group.name} 순위표</caption>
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
          <thead>
            <tr style={{ color: 'var(--text-muted)' }}>
              {tableState.visibleColumns.map((col) => (
                <AdminInteractiveTh
                  key={col.key}
                  colKey={col.key}
                  header={col.header}
                  align={col.align}
                  defaultWidth={col.defaultWidth}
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
                  className="tm-text-caption px-1 py-2 font-medium"
                />
              ))}
            </tr>
          </thead>
          <tbody>
            {displayRows.map((row) => (
              <tr key={row.registrationId} className="border-t border-[var(--border)]">
                {tableState.visibleColumns.map((col) => {
                  const customWidth = tableState.columnWidths[col.key];
                  const widthStyle =
                    typeof customWidth === 'number'
                      ? { width: `${customWidth}px`, minWidth: `${customWidth}px`, maxWidth: `${customWidth}px` }
                      : undefined;
                  if (col.key === 'rank') {
                    return row.rankUndecided ? (
                      <th key={col.key} scope="row" style={widthStyle} className="tm-text-caption px-1 py-2 text-center font-bold text-[var(--orange700)]">동률</th>
                    ) : (
                      <th key={col.key} scope="row" style={widthStyle} className="tab-num tm-text-caption px-1 py-2 text-center font-normal">{row.rank}</th>
                    );
                  }
                  if (col.key === 'team') {
                    return row.tied ? (
                      <td key={col.key} style={widthStyle} className="tm-text-label px-1 py-2 font-semibold" title={row.teamName}>
                        <span className="flex min-w-0 flex-col items-start gap-1">
                          <span className="max-w-full break-keep wrap-anywhere">{row.teamName}</span>
                          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--orange50)] px-2 py-0.5 tm-text-caption font-bold text-[var(--orange700)]">
                            <AlertTriangle size={12} aria-hidden="true" />동률
                          </span>
                        </span>
                      </td>
                    ) : (
                      <td key={col.key} style={widthStyle} className="tm-text-label break-keep wrap-anywhere px-1 py-2 font-semibold" title={row.teamName}>{row.teamName}</td>
                    );
                  }
                  if (col.key === 'played') return <td key={col.key} style={widthStyle} className="tab-num tm-text-caption px-1 py-2 text-center">{row.played}</td>;
                  if (col.key === 'wins') return <td key={col.key} style={widthStyle} className="tab-num tm-text-caption px-1 py-2 text-center">{row.wins}</td>;
                  if (col.key === 'draws') return <td key={col.key} style={widthStyle} className="tab-num tm-text-caption px-1 py-2 text-center">{row.draws}</td>;
                  if (col.key === 'losses') return <td key={col.key} style={widthStyle} className="tab-num tm-text-caption px-1 py-2 text-center">{row.losses}</td>;
                  if (col.key === 'gd') return <td key={col.key} style={widthStyle} className="tab-num tm-text-caption px-1 py-2 text-center">{signed(row.goalDifference)}</td>;
                  return <td key={col.key} style={widthStyle} className="tab-num tm-text-label px-1 py-2 text-center font-bold">{row.points}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function BracketLeagueStandings({ groups }: { groups: LeagueStandingsGroup[] }) {
  return (
    <div className="flex flex-col gap-3">
      {groups.map((group) => (
        <GroupStandingsTable key={group.groupId} group={group} />
      ))}
    </div>
  );
}
