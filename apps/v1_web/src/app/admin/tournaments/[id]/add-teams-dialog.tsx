'use client';

import { useId, useState } from 'react';
import { AdminSearchInput } from '@/components/admin';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { useV1AdminTeams } from '@/hooks/admin/use-v1-admin-moderation';
import {
  useV1AddTournamentTeams,
  useV1AdminTournamentRegistrations,
  useV1AdminTournaments,
} from '@/hooks/admin/use-v1-admin-tournaments';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import type { ShowToast } from './registrations-model';
import { SimpleModal } from './tournament-detail-shared';

type Mode = 'previous' | 'search';
type Row = { teamId: string; name: string; detail: string };

/** 운영자가 신청 없이 팀을 참가 확정 상태로 넣는 창. 지난 대회에서 가져오기 · 팀 검색 두 갈래다. */
export function AddTeamsDialog({
  open,
  onClose,
  tournamentId,
  sportId,
  registeredTeamIds,
  showToast,
}: {
  open: boolean;
  onClose: () => void;
  tournamentId: string;
  sportId: string;
  /** 이미 신청·참가 중인 팀 — 다시 고를 수 없게 표시한다. */
  registeredTeamIds: ReadonlySet<string>;
  showToast: ShowToast;
}) {
  const addTeams = useV1AddTournamentTeams(tournamentId);
  return (
    <SimpleModal open={open} title="팀 추가" onClose={onClose} pending={addTeams.isPending}>
      {open ? (
        <AddTeamsBody
          tournamentId={tournamentId}
          sportId={sportId}
          registeredTeamIds={registeredTeamIds}
          pending={addTeams.isPending}
          errorMessage={addTeams.error ? extractOperatorErrorMessage(addTeams.error, '팀을 추가하지 못했어요.') : null}
          onSelectionChange={() => addTeams.reset()}
          onSubmit={(body) =>
            addTeams.mutate(body, {
              onSuccess: (result) => {
                const skipped = result.added.reduce((sum, team) => sum + team.skippedPlayerCount, 0);
                showToast(
                  `${result.added.length}팀을 추가했어요.${skipped > 0 ? ` 명단에 못 넣은 팀원 ${skipped}명은 확인해 주세요.` : ''}`,
                  'success',
                );
                onClose();
              },
            })
          }
        />
      ) : null}
    </SimpleModal>
  );
}

function AddTeamsBody({
  tournamentId,
  sportId,
  registeredTeamIds,
  pending,
  errorMessage,
  onSelectionChange,
  onSubmit,
}: {
  tournamentId: string;
  sportId: string;
  registeredTeamIds: ReadonlySet<string>;
  pending: boolean;
  errorMessage: string | null;
  onSelectionChange: () => void;
  onSubmit: (body: { teamIds: string[]; sourceTournamentId?: string }) => void;
}) {
  const sourceSelectId = useId();
  const [mode, setMode] = useState<Mode>('previous');
  const [sourceId, setSourceId] = useState('');
  const [query, setQuery] = useState('');
  const debouncedQuery = useDebouncedValue(query.trim(), 250);
  const [selected, setSelected] = useState<ReadonlyMap<string, string>>(new Map());

  const tournaments = useV1AdminTournaments({ sportId, limit: 50 });
  const sources = (tournaments.data?.items ?? []).filter((item) => item.id !== tournamentId);
  const previous = useV1AdminTournamentRegistrations(sourceId);
  const search = useV1AdminTeams({ sportId, status: 'active', limit: 20, ...(debouncedQuery ? { q: debouncedQuery } : {}) });

  const rows: Row[] =
    mode === 'previous'
      ? (previous.data?.items ?? [])
          .filter((reg) => reg.status === 'confirmed')
          .map((reg) => ({ teamId: reg.teamId, name: reg.teamName ?? reg.teamId, detail: `지난 명단 ${reg.playerCount ?? 0}명` }))
      : (search.data?.items ?? []).map((team) => ({ teamId: team.teamId, name: team.name, detail: `팀원 ${team.memberCount}명` }));
  const selectable = rows.filter((row) => !registeredTeamIds.has(row.teamId));
  const allSelected = selectable.length > 0 && selectable.every((row) => selected.has(row.teamId));
  const loading = mode === 'previous' ? sourceId !== '' && previous.isPending : search.isPending;
  const loadError = mode === 'previous' ? previous.error ?? tournaments.error : search.error;

  const change = (next: ReadonlyMap<string, string>) => {
    onSelectionChange();
    setSelected(next);
  };
  const toggle = (row: Row) => {
    const next = new Map(selected);
    if (next.has(row.teamId)) next.delete(row.teamId);
    else next.set(row.teamId, row.name);
    change(next);
  };
  const switchMode = (next: Mode) => {
    setMode(next);
    change(new Map());
  };

  const tabCls = (active: boolean) =>
    `flex-1 min-h-[44px] rounded-lg text-[length:var(--font-size-body-sm)] transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 ${
      active ? 'bg-[var(--card-surface)] font-bold text-[var(--text-strong)]' : 'text-[var(--text-muted)]'
    }`;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex gap-1 rounded-xl bg-[var(--surface-soft)] p-1" role="group" aria-label="팀을 고르는 방법">
        <button type="button" className={tabCls(mode === 'previous')} aria-pressed={mode === 'previous'} onClick={() => switchMode('previous')}>
          지난 대회
        </button>
        <button type="button" className={tabCls(mode === 'search')} aria-pressed={mode === 'search'} onClick={() => switchMode('search')}>
          팀 검색
        </button>
      </div>

      {mode === 'previous' ? (
        <div className="flex flex-col gap-1">
          <label htmlFor={sourceSelectId} className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
            팀과 명단을 가져올 대회
          </label>
          <select
            id={sourceSelectId}
            value={sourceId}
            onChange={(event) => {
              setSourceId(event.target.value);
              change(new Map());
            }}
            className="min-h-[44px] w-full rounded-xl border border-[var(--list-row-border)] bg-[var(--card-surface)] px-3 text-[length:var(--font-size-body-sm)] text-[var(--text-strong)]"
          >
            <option value="">대회를 골라 주세요</option>
            {sources.map((item) => (
              <option key={item.id} value={item.id}>
                {item.title}
              </option>
            ))}
          </select>
        </div>
      ) : (
        <AdminSearchInput label="팀 검색" placeholder="팀명으로 검색" value={query} onChange={setQuery} className="w-full" />
      )}

      {loadError ? (
        <p role="alert" className="text-[length:var(--font-size-body-sm)] text-[var(--red700)]">
          {extractOperatorErrorMessage(loadError, '팀 목록을 불러오지 못했어요.')}
        </p>
      ) : loading ? (
        <p role="status" className="py-4 text-center text-[length:var(--font-size-body-sm)] text-[var(--text-muted)]">불러오는 중이에요…</p>
      ) : mode === 'previous' && sourceId === '' ? null : rows.length === 0 ? (
        <p className="py-4 text-center text-[length:var(--font-size-body-sm)] text-[var(--text-muted)]">
          {mode === 'previous' ? '이 대회에 확정된 팀이 없어요.' : '검색 결과가 없어요.'}
        </p>
      ) : (
        <ul className="flex flex-col">
          {mode === 'previous' && selectable.length > 1 ? (
            <li className="border-b border-[var(--list-row-border)]">
              <label className="flex min-h-[44px] items-center gap-3 text-[length:var(--font-size-body-sm)] font-medium text-[var(--text-strong)]">
                <input
                  type="checkbox"
                  className="size-5"
                  checked={allSelected}
                  onChange={() => change(allSelected ? new Map() : new Map(selectable.map((row) => [row.teamId, row.name])))}
                />
                전체 선택 ({selectable.length}팀)
              </label>
            </li>
          ) : null}
          {rows.map((row) => {
            const registered = registeredTeamIds.has(row.teamId);
            return (
              <li key={row.teamId} className="border-b border-[var(--list-row-border)]">
                <label className="flex min-h-[52px] items-center gap-3 py-1">
                  <input
                    type="checkbox"
                    className="size-5"
                    checked={registered || selected.has(row.teamId)}
                    disabled={registered}
                    onChange={() => toggle(row)}
                  />
                  <span className="min-w-0">
                    <span className="block text-[length:var(--font-size-body-sm)] text-[var(--text-strong)]">{row.name}</span>
                    <span className="block text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
                      {registered ? '이미 참가 목록에 있어요' : row.detail}
                    </span>
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      )}

      <p className="text-[length:var(--font-size-caption)] text-[var(--text-muted)] [word-break:keep-all]">
        {mode === 'previous'
          ? '추가하면 바로 참가 확정돼요. 지난 명단 중 지금도 팀에 있는 선수만 가져와요.'
          : '추가하면 바로 참가 확정돼요. 명단은 실명이 등록된 현재 팀원으로 채워요.'}
      </p>
      {errorMessage ? (
        <p role="alert" className="text-[length:var(--font-size-body-sm)] text-[var(--red700)]">{errorMessage}</p>
      ) : null}
      <button
        type="button"
        disabled={selected.size === 0 || pending}
        onClick={() =>
          onSubmit({ teamIds: [...selected.keys()], ...(mode === 'previous' ? { sourceTournamentId: sourceId } : {}) })
        }
        className="min-h-[44px] rounded-xl bg-[var(--blue600)] px-4 text-[length:var(--font-size-body-sm)] font-bold text-white disabled:opacity-40"
      >
        {pending ? '추가하는 중…' : selected.size === 0 ? '팀을 골라 주세요' : `${selected.size}팀 추가`}
      </button>
    </div>
  );
}
