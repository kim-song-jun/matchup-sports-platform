'use client';

import { useState } from 'react';
import { AdminButton, AdminStatusPill } from '@/components/admin';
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
    <RankEditor key={JSON.stringify([pool.key, pool.rankVersion, revision])} pool={pool} teamNames={teamNames}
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
  const confirmedPositions = new Map(confirmed?.map((id, index) => [id, index + 1]));
  const standings = [...pool.standings].sort((a, b) =>
    (confirmedPositions.get(a.registrationId) ?? a.position ?? 0) - (confirmedPositions.get(b.registrationId) ?? b.position ?? 0));
  const ready = ids.every(Boolean) && new Set(ids).size === ids.length && reason.trim() && ids.some((id, index) => id !== confirmed?.[index]);
  const columns = ['순위', '팀', '경기', '승', '무', '패', '득점', '실점', '득실차', '승점', '페어플레이'];

  async function save() {
    setError('');
    try {
      await onConfirm(ids, reason.trim());
    } catch (cause) {
      setError(extractOperatorErrorMessage(cause, '팀 순위를 확정하지 못했어요.'));
    }
  }

  return <div className="space-y-4">
    {standings.length > 0 ? <div className="overflow-x-auto">
      <table className="w-full whitespace-nowrap text-left tm-text-caption" aria-label={`${pool.stageName} ${pool.name} 순위표`}>
        <thead><tr>{columns.map(column => <th key={column} scope="col" className="border-b border-[var(--border)] p-2">{column}</th>)}</tr></thead>
        <tbody>{standings.map(row => {
          const tiedIndex = candidates.findIndex(list => list.length > 1 && list.includes(row.registrationId));
          const position = confirmedPositions.get(row.registrationId) ?? (tiedIndex >= 0 ? `공동 ${tiedIndex + 1}` : row.position ?? '–');
          const values = [position, teamNames.get(row.registrationId) ?? '참가팀', row.wins + row.draws + row.losses,
            row.wins, row.draws, row.losses, row.goalsFor, row.goalsAgainst, row.goalsFor - row.goalsAgainst, row.points, row.fairPlayPoints ?? '–'];
          return <tr key={row.registrationId}>{values.map((value, index) => <td key={columns[index]} className={`border-b border-[var(--border)] p-2 ${index !== 1 ? 'tabular-nums' : ''}`}>{value}</td>)}</tr>;
        })}</tbody>
      </table>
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
