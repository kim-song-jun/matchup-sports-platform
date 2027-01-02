'use client';

import { useMemo, useState } from 'react';
import { AdminButton } from '../admin-button';
import { AdminStatusPill } from '../admin-status-pill';
import { AdminInteractiveTh, AdminTableColumnPopover } from '../admin-table-column-popover';
import { sortAdminRows, useAdminTableState } from '../admin-table-state';
import { ErrorState } from '@/components/v1-ui/primitives';
import { useStagePlan } from '@/hooks/use-stage-plan';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import type { StagePoolView } from '@/types/stage-plan';

export function StageRankConfirmation({ tournamentId, canWrite, onSaved }: {
  tournamentId: string;
  canWrite: boolean;
  onSaved: () => void;
}) {
  const { view, confirmRanks } = useStagePlan(tournamentId);
  const [poolKey, setPoolKey] = useState('');
  if (view.isError) return <ErrorState message={extractOperatorErrorMessage(view.error, '순위표를 불러오지 못했어요.')} onRetry={() => void view.refetch()} />;
  if (!view.data) return <p role="status">순위표를 불러오는 중이에요.</p>;

  const { config, pools, registrations, revision } = view.data;
  const leaguePools = pools.filter(pool => pool.format === 'league');
  const pool = leaguePools.find(item => item.key === poolKey) ?? leaguePools[0];
  if (!pool) return <p>순위를 확인할 풀리그 편성이 없어요.</p>;
  const teamNames = new Map(registrations.map(({ id, team }) => [id, team.name]));

  return <div className="space-y-4">
    <div className="flex flex-wrap items-end justify-between gap-2">
      <label className="grid flex-1 gap-1 tm-text-label">
        단계·편성
        <select className="tm-input" data-stage-rank-pool="" data-stage-nav="" value={pool.key} disabled={confirmRanks.isPending} onChange={event => setPoolKey(event.target.value)}>
          {config.stages.filter(stage => leaguePools.some(item => item.stageKey === stage.key)).map(stage =>
            <optgroup key={stage.key} label={stage.name}>
              {leaguePools.filter(item => item.stageKey === stage.key).map(item => <option key={item.key} value={item.key}>{item.name}</option>)}
            </optgroup>,
          )}
        </select>
      </label>
      <AdminStatusPill
        status={pool.confirmedRankRegistrationIds ? 'confirmed' : pool.complete && !pool.stale ? 'result_not_entered' : 'result_draft'}
        label={pool.confirmedRankRegistrationIds ? '순위 확정됨' : pool.complete && !pool.stale ? '순위 확인 필요' : '경기 진행 중'}
      />
    </div>
    <RankEditor key={`${pool.key}:${pool.rankVersion ?? ''}:${revision}`} pool={pool} teamNames={teamNames}
      canWrite={canWrite} saving={confirmRanks.isPending}
      onConfirm={async (registrationIds, reason) => {
        if (!pool.rankVersion) return;
        await confirmRanks.mutateAsync({ poolKey: pool.key, rankVersion: pool.rankVersion, registrationIds, reason, expectedRevision: revision });
        onSaved();
      }} />
  </div>;
}

function RankEditor({ pool, teamNames, canWrite, saving, onConfirm }: {
  pool: StagePoolView;
  teamNames: Map<string, string>;
  canWrite: boolean;
  saving: boolean;
  onConfirm: (registrationIds: string[], reason: string) => Promise<void>;
}) {
  const candidates = pool.rankCandidates ?? [];
  const confirmed = pool.confirmedRankRegistrationIds;
  const [ids, setIds] = useState(() => confirmed ?? candidates.map(list => list.length === 1 ? list[0] : ''));
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const canSelectRanks = pool.complete && !pool.stale && candidates.length === pool.capacity && candidates.every(list => list.length > 0);
  const eligibleTeams = pool.registrationIds.filter((id): id is string => id !== null);
  const confirmedPositions = useMemo(
    () => new Map(confirmed?.map((id, index) => [id, index + 1])),
    [confirmed],
  );
  const standings = useMemo(
    () =>
      [...pool.standings].sort((a, b) =>
        (confirmedPositions.get(a.registrationId) ?? a.position ?? 0) -
        (confirmedPositions.get(b.registrationId) ?? b.position ?? 0)),
    [pool.standings, confirmedPositions],
  );
  const ready = ids.every(Boolean) && new Set(ids).size === ids.length && reason.trim() && ids.some((id, index) => id !== confirmed?.[index]);
  const rankColumns = useMemo(
    () => [
      { key: 'rank', header: '순위', numeric: true },
      { key: 'team', header: '팀', numeric: false },
      { key: 'played', header: '경기', numeric: true },
      { key: 'wins', header: '승', numeric: true },
      { key: 'draws', header: '무', numeric: true },
      { key: 'losses', header: '패', numeric: true },
      { key: 'gf', header: '득점', numeric: true },
      { key: 'ga', header: '실점', numeric: true },
      { key: 'gd', header: '득실차', numeric: true },
      { key: 'points', header: '승점', numeric: true },
      { key: 'fairPlay', header: '페어플레이', numeric: true },
    ],
    [],
  );
  const tableState = useAdminTableState({
    tableId: `stage-rank:${pool.key}`,
    columns: rankColumns,
  });
  const displayStandings = useMemo(() => {
    if (!tableState.internalSort) return standings;
    const { key, direction } = tableState.internalSort;
    return sortAdminRows(
      standings,
      (row) => {
        if (key === 'rank') return confirmedPositions.get(row.registrationId) ?? row.position ?? null;
        if (key === 'team') return teamNames.get(row.registrationId) ?? '참가팀';
        if (key === 'played') return row.wins + row.draws + row.losses;
        if (key === 'wins') return row.wins;
        if (key === 'draws') return row.draws;
        if (key === 'losses') return row.losses;
        if (key === 'gf') return row.goalsFor;
        if (key === 'ga') return row.goalsAgainst;
        if (key === 'gd') return row.goalsFor - row.goalsAgainst;
        if (key === 'points') return row.points;
        return row.fairPlayPoints ?? null;
      },
      direction,
    );
  }, [standings, tableState.internalSort, confirmedPositions, teamNames]);

  async function save() {
    setError('');
    try {
      await onConfirm(ids, reason.trim());
    } catch (cause) {
      setError(extractOperatorErrorMessage(cause, '팀 순위를 확정하지 못했어요.'));
    }
  }

  return <div className="space-y-4">
    {standings.length > 0 ? <div className="space-y-1.5">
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
      <div className="relative overflow-x-auto">
        <table className="w-full whitespace-nowrap text-left tm-text-caption" aria-label={`${pool.stageName} ${pool.name} 순위표`}>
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
            <tr>
              {tableState.visibleColumns.map((col) => (
                <AdminInteractiveTh
                  key={col.key}
                  colKey={col.key}
                  header={col.header}
                  align="left"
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
                  className="border-b border-[var(--border)] p-2"
                />
              ))}
            </tr>
          </thead>
          <tbody>{displayStandings.map(row => {
            const tiedIndex = candidates.findIndex(list => list.length > 1 && list.includes(row.registrationId));
            const position = confirmedPositions.get(row.registrationId) ?? (tiedIndex >= 0 ? `공동 ${tiedIndex + 1}` : row.position ?? '–');
            const cellMap: Record<string, string | number> = {
              rank: position,
              team: teamNames.get(row.registrationId) ?? '참가팀',
              played: row.wins + row.draws + row.losses,
              wins: row.wins,
              draws: row.draws,
              losses: row.losses,
              gf: row.goalsFor,
              ga: row.goalsAgainst,
              gd: row.goalsFor - row.goalsAgainst,
              points: row.points,
              fairPlay: row.fairPlayPoints ?? '–',
            };
            return <tr key={row.registrationId}>{tableState.visibleColumns.map((col) => {
              const customWidth = tableState.columnWidths[col.key];
              return <td
                key={col.key}
                style={typeof customWidth === 'number' ? { width: `${customWidth}px`, minWidth: `${customWidth}px`, maxWidth: `${customWidth}px` } : undefined}
                className={`border-b border-[var(--border)] p-2 ${col.numeric ? 'tabular-nums' : ''} ${customWidth ? 'overflow-hidden' : ''}`}
              >{cellMap[col.key]}</td>;
            })}</tr>;
          })}</tbody>
        </table>
      </div>
    </div> : <p>표시할 순위가 없어요.</p>}
    {!pool.complete || pool.stale ? <p>이 편성의 공식 결과가 모두 확정되면 순위를 정할 수 있어요.</p> : null}
    {pool.complete && !canSelectRanks ? <p>이 편성의 순위표가 준비되면 순위를 정할 수 있어요.</p> : null}
    {confirmed && <p role="status">팀 순위가 확정됐어요.</p>}
    {canSelectRanks && canWrite && <div className="space-y-3">
      {candidates.map((_, index) => <label key={index} className="grid gap-1 tm-text-label">
        {index + 1}위{pool.overallRankStart !== undefined ? ` · 전체 ${pool.overallRankStart + index}위` : ''}
        <select className="tm-input" disabled={saving} value={ids[index]} onChange={event => {
          const value = event.target.value;
          setIds(previous => {
            const from = value ? previous.indexOf(value) : -1;
            return previous.map((id, position) => position === index ? value : position === from ? previous[index] : id);
          });
        }}>
          <option value="">팀 선택</option>
          {eligibleTeams.map(id => <option value={id} key={id}>{teamNames.get(id) ?? '참가팀'}</option>)}
        </select>
      </label>)}
      <label className="grid gap-1 tm-text-label">
        결정 사유
        <textarea className="tm-input" maxLength={500} value={reason} disabled={saving} onChange={event => setReason(event.target.value)} />
      </label>
      {error && <p role="alert">{error}</p>}
      <AdminButton variant="primary" disabled={!ready || saving} onClick={() => void save()}>{saving ? '확정 중…' : '팀 순위 확정'}</AdminButton>
    </div>}
  </div>;
}
