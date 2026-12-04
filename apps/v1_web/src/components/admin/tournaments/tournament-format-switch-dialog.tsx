'use client';

import { useEffect, useId, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Check, GitBranch, Users, X } from 'lucide-react';
import { useModalA11y } from '@/components/v1-ui/use-modal-a11y';
import { useSwitchV1AdminTournamentFormat } from '@/hooks/use-v1-api';
import { extractErrorMessage } from '@/lib/error-message';
import {
  TOURNAMENT_SWITCH_MODE_OPTIONS,
  resolveTournamentSwitchMode,
  type TournamentSwitchMode,
} from '@/lib/tournament-format-labels';
import type { V1Tournament } from '@/types/api';

interface TournamentFormatSwitchDialogProps {
  open: boolean;
  onClose: () => void;
  tournament: V1Tournament;
  hasExistingBracket: boolean;
  onSwitched?: (updated: V1Tournament) => void;
}

export function TournamentFormatSwitchDialog({
  open,
  onClose,
  tournament,
  hasExistingBracket,
  onSwitched,
}: TournamentFormatSwitchDialogProps) {
  const titleId = useId();
  const teamInputId = useId();
  const currentMode = resolveTournamentSwitchMode(tournament.format, Boolean(tournament.stagePlan));
  const [selectedMode, setSelectedMode] = useState<TournamentSwitchMode>(currentMode);
  const [teamCountInput, setTeamCountInput] = useState<string>(String(tournament.teamCount));
  const [confirmClear, setConfirmClear] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const switchMutation = useSwitchV1AdminTournamentFormat(tournament.id);

  useEffect(() => {
    if (!open) return;
    setSelectedMode(resolveTournamentSwitchMode(tournament.format, Boolean(tournament.stagePlan)));
    setTeamCountInput(String(tournament.teamCount));
    setConfirmClear(false);
    setError(null);
  }, [open, tournament.format, tournament.stagePlan, tournament.teamCount]);

  const activeMeta = TOURNAMENT_SWITCH_MODE_OPTIONS.find((item) => item.mode === selectedMode) ?? TOURNAMENT_SWITCH_MODE_OPTIONS[0];
  const parsedTeamCount = Number(teamCountInput);
  const teamCountValid =
    Number.isInteger(parsedTeamCount) &&
    parsedTeamCount >= 2 &&
    parsedTeamCount <= activeMeta.maxTeams;

  const { dialogRef, mounted, onBackdropClick } = useModalA11y({
    open,
    onClose,
    pending: switchMutation.isPending,
  });

  async function handleSubmit() {
    if (!teamCountValid) {
      setError(`모집 팀 수는 2~${activeMeta.maxTeams}팀 사이의 정수로 입력해 주세요.`);
      return;
    }
    if (hasExistingBracket && !confirmClear) {
      setError('만들어진 조나 대진을 비우고 방식을 바꾸려면 아래 확인에 체크해 주세요.');
      return;
    }
    setError(null);
    try {
      const updated = await switchMutation.mutateAsync({
        mode: selectedMode,
        teamCount: parsedTeamCount,
        clearExistingBracket: hasExistingBracket ? true : undefined,
      });
      onSwitched?.(updated);
      onClose();
    } catch (cause) {
      setError(extractErrorMessage(cause, '대회 방식을 바꾸지 못했어요. 잠시 뒤 다시 시도해 주세요.'));
    }
  }

  if (!mounted || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="tm-modal-scrim fixed inset-0 flex items-end justify-center bg-[var(--scrim-dark-32)] sm:items-center sm:p-4"
      style={{ zIndex: 'var(--z-modal)' }}
      onClick={onBackdropClick}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="tm-modal-panel flex max-h-[90dvh] w-full max-w-2xl flex-col rounded-t-2xl bg-[var(--card-surface)] pb-[var(--v1-shell-safe-bottom,0px)] sm:rounded-2xl shadow-xl border border-[var(--border)]"
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--border)] px-5 py-3.5">
          <div className="flex items-center gap-2 min-w-0">
            <GitBranch size={18} className="text-[var(--blue600)] shrink-0" aria-hidden="true" />
            <h2 id={titleId} className="truncate text-[length:var(--font-size-body-lg)] font-bold text-[var(--text-strong)]">
              대회 방식 · 팀 수 자유 변경
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={switchMutation.isPending}
            aria-label="방식 변경 창 닫기"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--surface-soft)] hover:text-[var(--text-strong)] transition-colors focus-visible:outline-2 focus-visible:outline-blue-500"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4 space-y-4">
          <p className="text-[length:var(--font-size-label)] text-[var(--text-muted)]">
            경기 시작 전까지는 토너먼트, 리그전, 조별+토너먼트, 다단계 조합을 언제든 자유롭게 바꿀 수 있어요.
          </p>

          <div role="radiogroup" aria-label="대회 진행 방식 선택" className="grid gap-2 sm:grid-cols-2">
            {TOURNAMENT_SWITCH_MODE_OPTIONS.map((option) => {
              const selected = selectedMode === option.mode;
              const isCurrent = currentMode === option.mode;
              return (
                <button
                  key={option.mode}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  disabled={switchMutation.isPending}
                  onClick={() => {
                    setSelectedMode(option.mode);
                    setError(null);
                  }}
                  className={[
                    'flex flex-col items-start gap-1 rounded-xl border p-3 text-left transition-colors',
                    'focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2',
                    selected
                      ? 'border-blue-500 bg-[var(--blue50)]/70'
                      : 'border-[var(--border)] bg-[var(--card-surface)] hover:bg-[var(--surface-soft)]/70',
                  ].join(' ')}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="text-[length:var(--font-size-body-sm)] font-bold text-[var(--text-strong)]">
                      {option.label}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      {isCurrent ? (
                        <span className="rounded-md bg-[var(--surface-soft)] px-1.5 py-0.5 text-[length:var(--font-size-micro)] font-semibold text-[var(--text-muted)]">
                          현재
                        </span>
                      ) : null}
                      {selected ? <Check size={15} className="text-[var(--blue600)]" aria-hidden="true" /> : null}
                    </span>
                  </div>
                  <span className="inline-flex rounded-md bg-[var(--tint-blue)] px-1.5 py-0.5 text-[length:var(--font-size-micro)] font-semibold text-[var(--blue700)]">
                    {option.flow}
                  </span>
                  <span className="text-[length:var(--font-size-micro)] text-[var(--text-muted)] leading-snug">
                    {option.description}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-soft)]/60 p-3.5">
            <label htmlFor={teamInputId} className="flex flex-wrap items-center justify-between gap-3">
              <span className="flex items-center gap-1.5 text-[length:var(--font-size-body-sm)] font-semibold text-[var(--text-strong)]">
                <Users size={15} className="text-[var(--text-muted)]" aria-hidden="true" />
                모집 팀 수 (정원)
              </span>
              <span className="flex items-center gap-2">
                <input
                  id={teamInputId}
                  type="number"
                  inputMode="numeric"
                  min={2}
                  max={activeMeta.maxTeams}
                  value={teamCountInput}
                  disabled={switchMutation.isPending}
                  onChange={(e) => {
                    setTeamCountInput(e.target.value);
                    setError(null);
                  }}
                  className="w-24 h-9 rounded-lg border border-[var(--border)] bg-[var(--card-surface)] px-2.5 text-right text-[length:var(--font-size-body-sm)] font-bold tabular-nums text-[var(--text-strong)] focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                />
                <span className="text-[length:var(--font-size-label)] text-[var(--text-muted)]">
                  팀 (2~{activeMeta.maxTeams})
                </span>
              </span>
            </label>
          </div>

          {hasExistingBracket && (
            <div className="rounded-xl border border-[var(--tint-orange-border)] bg-[var(--tint-orange)] p-3.5 space-y-2">
              <div className="flex items-start gap-2">
                <AlertTriangle size={16} className="mt-0.5 shrink-0 text-[var(--orange700)]" aria-hidden="true" />
                <div className="min-w-0 text-[length:var(--font-size-caption)] text-[var(--orange700)]">
                  <p className="font-bold">기존 조·대진이 있어요.</p>
                  <p className="mt-0.5">
                    시작하지 않은 기존 조·경기 대진을 비운 뒤 새 방식으로 전환해요. 이미 신청한 참가팀 목록은 그대로 유지돼요.
                  </p>
                </div>
              </div>
              <label className="flex min-h-9 cursor-pointer items-center gap-2 text-[length:var(--font-size-caption)] font-semibold text-[var(--text-strong)]">
                <input
                  type="checkbox"
                  checked={confirmClear}
                  onChange={(e) => {
                    setConfirmClear(e.target.checked);
                    setError(null);
                  }}
                />
                기존 조·대진을 비우고 새 방식으로 변경할게요
              </label>
            </div>
          )}

          {error && (
            <p role="alert" className="rounded-xl bg-[var(--red50)] px-3 py-2 text-[length:var(--font-size-caption)] font-medium text-[var(--red700)]">
              {error}
            </p>
          )}
        </div>

        {/* Footer */}
        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-[var(--border)] px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            disabled={switchMutation.isPending}
            className="h-9 rounded-xl border border-[var(--border)] bg-[var(--card-surface)] px-3.5 text-[length:var(--font-size-label)] font-semibold text-[var(--text-body)] hover:bg-[var(--surface-soft)] transition-colors"
          >
            취소
          </button>
          <button
            type="button"
            onClick={() => void handleSubmit()}
            disabled={switchMutation.isPending || !teamCountValid || (hasExistingBracket && !confirmClear)}
            className="h-9 rounded-xl bg-blue-500 px-4 text-[length:var(--font-size-label)] font-semibold text-white hover:bg-blue-600 disabled:opacity-50 transition-colors"
            style={{ color: 'var(--static-white)' }}
          >
            {switchMutation.isPending ? '변경 중…' : '적용하기'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
