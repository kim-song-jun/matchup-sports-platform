'use client';

import { useId } from 'react';
import type { V1ScoreboardDisplayOptions } from '@/types/api';

export const SCOREBOARD_DISPLAY_OPTION_ITEMS: ReadonlyArray<{
  key: keyof V1ScoreboardDisplayOptions;
  label: string;
}> = [
  { key: 'standing', label: '순위 · 골득실' },
  { key: 'fouls', label: '팀 파울' },
  { key: 'cards', label: '경고 · 퇴장' },
  { key: 'scorers', label: '득점자' },
  { key: 'clock', label: '경기 시계' },
];

export const DEFAULT_V1_SCOREBOARD_DISPLAY_OPTIONS: Required<V1ScoreboardDisplayOptions> = {
  standing: true,
  fouls: true,
  cards: true,
  scorers: true,
  clock: true,
};

export function toScoreboardDisplayOptionsDraft(
  value?: V1ScoreboardDisplayOptions | null,
): Required<V1ScoreboardDisplayOptions> {
  return {
    standing: value?.standing ?? DEFAULT_V1_SCOREBOARD_DISPLAY_OPTIONS.standing,
    fouls: value?.fouls ?? DEFAULT_V1_SCOREBOARD_DISPLAY_OPTIONS.fouls,
    cards: value?.cards ?? DEFAULT_V1_SCOREBOARD_DISPLAY_OPTIONS.cards,
    scorers: value?.scorers ?? DEFAULT_V1_SCOREBOARD_DISPLAY_OPTIONS.scorers,
    clock: value?.clock ?? DEFAULT_V1_SCOREBOARD_DISPLAY_OPTIONS.clock,
  };
}

export function isDefaultScoreboardDisplayOptions(
  value?: V1ScoreboardDisplayOptions | null,
): boolean {
  const resolved = toScoreboardDisplayOptionsDraft(value);
  return SCOREBOARD_DISPLAY_OPTION_ITEMS.every(({ key }) => resolved[key]);
}

export function summarizeScoreboardDisplayOptions(
  value?: V1ScoreboardDisplayOptions | null,
): string {
  const resolved = toScoreboardDisplayOptionsDraft(value);
  const enabledLabels = SCOREBOARD_DISPLAY_OPTION_ITEMS.filter(({ key }) => resolved[key]).map(({ label }) => label);
  if (enabledLabels.length === SCOREBOARD_DISPLAY_OPTION_ITEMS.length) return '전체 허용';
  if (enabledLabels.length === 0) return '모두 숨김';
  return enabledLabels.join(' · ');
}

export interface ScoreboardDisplayOptionsFieldProps {
  value: V1ScoreboardDisplayOptions;
  onChange: (next: Required<V1ScoreboardDisplayOptions>) => void;
  disabled?: boolean;
  sportCode?: string | null;
  isKnockoutOnly?: boolean;
  showTeamFouls?: boolean;
  /** 기본값 `'전광판 표시 항목'`. 상위 `FormGroup` 이 제목을 그릴 때는 `null` 로 중복을 피한다. */
  label?: string | null;
  hint?: string;
}

/**
 * 대회·리그 어드민이 공유하는 전광판 표시 항목 토글 5종.
 * 끈 항목은 관전 전광판 본문과 전광판 설정 메뉴 양쪽에서 숨겨진다.
 */
export function ScoreboardDisplayOptionsField({
  value,
  onChange,
  disabled = false,
  sportCode,
  isKnockoutOnly = false,
  showTeamFouls,
  label = '전광판 표시 항목',
  hint,
}: ScoreboardDisplayOptionsFieldProps) {
  const baseId = useId();

  const contextHintFor = (key: keyof V1ScoreboardDisplayOptions): string | null => {
    if (key === 'standing' && isKnockoutOnly) return '(단판 토너먼트 미지원)';
    if (key === 'fouls' && (showTeamFouls === false || Boolean(sportCode && sportCode !== 'futsal'))) {
      return '(비공개·풋살 외 미사용)';
    }
    return null;
  };

  const content = (
    <div className="@container">
      <div className="grid grid-cols-1 gap-2 @lg:grid-cols-2">
        {SCOREBOARD_DISPLAY_OPTION_ITEMS.map((item) => {
          const checked = value[item.key] ?? true;
          const contextHint = contextHintFor(item.key);
          const labelId = `${baseId}-${item.key}-label`;
          const hintId = `${baseId}-${item.key}-hint`;

          return (
            <label
              key={item.key}
              className={[
                'flex min-h-[44px] items-center justify-between gap-3 rounded-xl border px-3 py-2 text-[length:var(--font-size-body-sm)] transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--blue500)]',
                disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer',
                checked
                  ? 'tm-on-tint border-[var(--blue500)] bg-[var(--blue50)]/45 font-semibold text-[var(--blue700)]'
                  : 'border-[var(--list-row-border)] bg-[var(--card-surface)] font-medium text-[var(--text-body)] hover:bg-[var(--surface-soft)]/50',
              ].join(' ')}
            >
              <span className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
                <span id={labelId}>{item.label}</span>
                {contextHint ? (
                  <span
                    id={hintId}
                    className="text-[length:var(--font-size-caption)] font-normal text-[var(--text-muted)]"
                  >
                    {contextHint}
                  </span>
                ) : null}
              </span>
              <input
                type="checkbox"
                role="switch"
                aria-checked={checked}
                aria-labelledby={labelId}
                aria-describedby={contextHint ? hintId : undefined}
                checked={checked}
                disabled={disabled}
                onChange={(event) => {
                  if (!disabled) {
                    onChange(toScoreboardDisplayOptionsDraft({ ...value, [item.key]: event.target.checked }));
                  }
                }}
                className="h-4 w-4 shrink-0 accent-[var(--blue500)]"
              />
            </label>
          );
        })}
      </div>
      <p className="mt-2 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
        전광판(전체 화면 보기)에서 관전자에게 허용할 표시 항목을 정해요. 여기서 끈 항목은 전광판과 표시 설정에서 숨겨져요.
      </p>
      {hint ? (
        <p className="mt-1 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">{hint}</p>
      ) : null}
    </div>
  );

  if (label === null) {
    return (
      <div role="group" aria-label="전광판 표시 항목" className="min-w-0">
        {content}
      </div>
    );
  }

  return (
    <fieldset className="min-w-0" disabled={disabled}>
      <legend className="mb-2 text-[length:var(--font-size-body-sm)] font-medium text-[var(--text-strong)]">
        {label}
      </legend>
      {content}
    </fieldset>
  );
}
