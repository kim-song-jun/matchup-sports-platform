'use client';

import { useId, useState } from 'react';
import { AdminButton, AdminDialog } from '@/components/admin';
import { useV1AssignTeamsByName } from '@/hooks/use-v1-bracket-canvas';
import { describeBracketCanvasError } from '@/lib/bracket-canvas-errors';
import type { BracketNameSlot } from '@/lib/bracket-name-slots';
import type { V1AdminTournamentRegistration } from '@/types/api';
import type { RegistrationsLoadState } from './bracket-team-tray';

/** 임시 이름(「대전」 같은 표시 이름)마다 팀을 골라, 그 이름의 빈 칸에 한 번에 넣는다. */
export function BracketNameTeamsDialog({ tournamentId, names, teams, placedIds, teamsStatus, onClose, showToast }: {
  tournamentId: string;
  names: BracketNameSlot[];
  teams: V1AdminTournamentRegistration[];
  /** 이미 대진에 들어간 팀. 다른 이름에 또 넣는 실수를 막게 표시만 하고, 고를 수는 있다. */
  placedIds: ReadonlySet<string>;
  teamsStatus: RegistrationsLoadState['status'];
  onClose: () => void;
  showToast: (message: string, variant?: 'success' | 'error') => void;
}) {
  const baseId = useId();
  const assign = useV1AssignTeamsByName(tournamentId);
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const pending = assign.isPending;
  const chosen = names.filter((name) => picks[name.label]);
  const sideCount = chosen.reduce((sum, name) => sum + name.count, 0);
  const picked = new Set(Object.values(picks));
  const notice = teamsStatus === 'pending' ? '참가팀을 불러오는 중이에요.'
    : teamsStatus === 'error' ? '참가팀을 불러오지 못했어요.'
      : teams.length === 0 ? '확정된 팀이 아직 없어요.'
        : null;

  async function handleSubmit() {
    setError(null);
    try {
      const result = await assign.mutateAsync(chosen.map((name) => ({ label: name.label, registrationId: picks[name.label] })));
      showToast(`${result.sideCount}곳에 팀을 넣었어요.`, 'success');
      onClose();
    } catch (err) {
      setError(describeBracketCanvasError(err, '팀을 넣지 못했어요. 잠시 후 다시 시도해 주세요.'));
    }
  }

  return (
    <AdminDialog
      open
      title="임시 이름에 팀 넣기"
      size="md"
      className="max-w-[520px]"
      pending={pending}
      closeLabel="닫기"
      onClose={onClose}
      footer={
        <div className="flex w-full flex-col gap-2">
          {error ? (
            <p role="alert" className="rounded-xl bg-[var(--red50)] px-3 py-3 text-[length:var(--font-size-caption)] text-[var(--red700)]">{error}</p>
          ) : null}
          <div className="flex gap-2">
            <AdminButton type="button" variant="secondary" size="md" className="flex-1" onClick={onClose} disabled={pending}>
              취소
            </AdminButton>
            <AdminButton type="button" variant="primary" size="md" className="flex-1" disabled={chosen.length === 0 || pending} onClick={() => void handleSubmit()}>
              {pending ? '넣는 중…' : chosen.length === 0 ? '팀을 골라 주세요' : `${chosen.length}개 이름 · ${sideCount}곳에 넣기`}
            </AdminButton>
          </div>
        </div>
      }
    >
      <p className="text-[length:var(--font-size-body)] text-[var(--text-muted)]">
        이름마다 팀을 골라 주세요. 고른 이름만 채워져요. 시작 전 경기의 빈 칸만 바꿔요.
      </p>
      {notice ? <p role="status" className="mt-3 text-[length:var(--font-size-body)] text-[var(--text-muted)]">{notice}</p> : null}
      <ul className="mt-3 divide-y divide-[var(--border)] border-y border-[var(--border)]">
        {names.map((name, index) => {
          const selectId = `${baseId}-${index}`;
          return (
            <li key={name.label} className="flex items-center gap-3 py-2">
              <label htmlFor={selectId} className="w-24 shrink-0 break-words">
                <span className="block text-[length:var(--font-size-body)] font-bold text-[var(--text-strong)]">{name.label}</span>
                <span className="block text-[length:var(--font-size-caption)] text-[var(--text-muted)]">{name.count}곳</span>
              </label>
              <select
                id={selectId}
                value={picks[name.label] ?? ''}
                disabled={pending || notice !== null || name.spansGroups}
                onChange={(event) => setPicks((previous) => ({ ...previous, [name.label]: event.target.value }))}
                className="h-[44px] min-w-0 flex-1 rounded-xl border border-[var(--border)] bg-[var(--card-surface)] px-3 text-[length:var(--font-size-input)] text-[var(--text-strong)] transition-colors focus:border-[var(--blue500)] focus:outline-none disabled:opacity-50"
              >
                <option value="">{name.spansGroups ? '여러 조에 있어 넣을 수 없어요' : '팀 선택'}</option>
                {teams.map((team) => {
                  const taken = picks[name.label] !== team.id && picked.has(team.id);
                  const otherGroup = name.blockedIds.has(team.id);
                  const note = otherGroup ? ' (다른 조)' : taken ? ' (선택됨)' : placedIds.has(team.id) ? ' (이미 대진에 있음)' : '';
                  return (
                    <option key={team.id} value={team.id} disabled={taken || otherGroup}>
                      {(team.teamName ?? '이름을 알 수 없는 팀') + note}
                    </option>
                  );
                })}
              </select>
            </li>
          );
        })}
      </ul>
    </AdminDialog>
  );
}
