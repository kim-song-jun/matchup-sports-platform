'use client';

import { useEffect, useId, useState } from 'react';
import { AlertTriangle, Check, GitBranch, Users } from 'lucide-react';
import { AdminButton, AdminDialog } from '@/components/admin';
import { useSwitchV1AdminTournamentFormat } from '@/hooks/admin/use-v1-admin-tournaments';
import { extractOperatorErrorMessage } from '@/lib/error-message';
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
  const teamInputId = useId();
  const teamErrorId = useId();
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
    teamCountInput.trim() !== '' &&
    Number.isInteger(parsedTeamCount) &&
    parsedTeamCount >= 2 &&
    parsedTeamCount <= activeMeta.maxTeams;
  const canSubmit = !switchMutation.isPending && teamCountValid && (!hasExistingBracket || confirmClear);

  async function handleSubmit() {
    if (!canSubmit) return;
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
      setError(extractOperatorErrorMessage(cause, '대회 방식을 바꾸지 못했어요. 잠시 후 다시 시도해 주세요.'));
    }
  }

  return (
    <AdminDialog
      open={open}
      onClose={onClose}
      pending={switchMutation.isPending}
      size="lg"
      closeLabel="방식 변경 창 닫기"
      title={
        <span className="flex items-center gap-2">
          <GitBranch size={18} className="shrink-0 text-[var(--blue600)]" aria-hidden="true" />
          <span>대회 방식 · 팀 수 자유 변경</span>
        </span>
      }
      subtitle="경기 시작 전까지는 토너먼트, 리그전, 조별+토너먼트, 다단계 조합을 언제든 자유롭게 바꿀 수 있어요."
      bodyClassName="space-y-4"
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          {hasExistingBracket && !confirmClear ? (
            <p className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
              기존 조·대진 비우기 확인에 체크해 주세요.
            </p>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-2">
            <AdminButton
              type="button"
              variant="secondary"
              size="md"
              onClick={onClose}
              disabled={switchMutation.isPending}
            >
              취소
            </AdminButton>
            <AdminButton
              type="button"
              variant="primary"
              size="md"
              onClick={() => void handleSubmit()}
              disabled={!canSubmit}
              aria-busy={switchMutation.isPending}
            >
              {switchMutation.isPending ? '변경 중…' : '적용하기'}
            </AdminButton>
          </div>
        </div>
      }
    >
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
                  ? 'border-[var(--blue500)] bg-[var(--blue50)]/70'
                  : 'border-[var(--border)] bg-[var(--card-surface)] hover:bg-[var(--surface-soft)]',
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
              <span className="text-[length:var(--font-size-micro)] leading-snug text-[var(--text-muted)]">
                {option.description}
              </span>
            </button>
          );
        })}
      </div>

      <div className="space-y-2 rounded-xl border border-[var(--border)] bg-[var(--card-surface)] p-3.5">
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
              aria-invalid={!teamCountValid}
              aria-describedby={!teamCountValid ? teamErrorId : undefined}
              onChange={(e) => {
                setTeamCountInput(e.target.value);
                setError(null);
              }}
              className={[
                'h-[44px] w-24 rounded-lg border bg-[var(--card-surface)] px-2.5 text-right text-[length:var(--font-size-input)] font-bold tabular-nums text-[var(--text-strong)] focus:outline-none focus:ring-2 focus:ring-blue-500/20',
                teamCountValid
                  ? 'border-[var(--border)] focus:border-blue-500'
                  : 'border-[var(--red700)] focus:border-[var(--red700)]',
              ].join(' ')}
            />
            <span className="text-[length:var(--font-size-label)] text-[var(--text-muted)]">
              팀 (2~{activeMeta.maxTeams})
            </span>
          </span>
        </label>
        {!teamCountValid ? (
          <p id={teamErrorId} role="alert" className="text-[length:var(--font-size-caption)] text-[var(--red700)]">
            {`모집 팀 수는 2~${activeMeta.maxTeams}팀 사이의 정수로 입력해 주세요.`}
          </p>
        ) : null}
      </div>

      {hasExistingBracket ? (
        <div className="space-y-2 rounded-xl border border-[var(--tint-orange-border)] bg-[var(--tint-orange)] p-3.5">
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
      ) : null}

      {error ? (
        <p role="alert" className="rounded-xl bg-[var(--red50)] px-3 py-2 text-[length:var(--font-size-caption)] font-medium text-[var(--red700)]">
          {error}
        </p>
      ) : null}
    </AdminDialog>
  );
}
