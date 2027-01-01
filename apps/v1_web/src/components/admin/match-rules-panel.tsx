'use client';

import { useId, useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { deciderPayloadOf, deciderSummaryText, type deciderFormOf } from '@/lib/match-decider';
import { MatchDeciderFields } from '@/components/admin/match-decider-fields';
import { periodLabels, switchPeriodCount } from '@/lib/tournament-period-phases';
import { ADMIN_INPUT_CLASS } from '@/components/admin/admin-form-styles';
import type { V1LineupSizeOptions, V1SubstitutionMode } from '@/types/api';

type DeciderForm = ReturnType<typeof deciderFormOf>;
type Overrides = { sportId: string; size?: number; mode?: V1SubstitutionMode; maxSubs?: string; windows?: string; halftimeFree?: boolean };
export type MatchRulesInitial = Overrides;

/**
 * 만들기 화면의 출전 인원·교체. 고르지 않은 값은 종목 기본값이고, 종목을 바꾸면 고른 값은 버린다.
 * `payload` 는 기본값과 다를 때만 채워진다 — 안 고르면 요청이 지금과 같다.
 */
export function useMatchRules(options: V1LineupSizeOptions | undefined, sportId: string, initial?: MatchRulesInitial) {
  const [overrides, setOverrides] = useState<Overrides>(initial ?? { sportId });
  const own: Overrides = overrides.sportId === sportId ? overrides : { sportId };
  const defaultSize = options?.defaultMaxPlayers ?? null;
  const defaultMode = options?.defaultSubstitutionMode ?? 'limited';
  const defaultSubs = options?.defaultMaxSubstitutions == null ? '' : String(options.defaultMaxSubstitutions);
  const size = own.size ?? defaultSize;
  const mode = own.mode ?? defaultMode;
  const maxSubs = own.maxSubs ?? defaultSubs;
  const windows = own.windows ?? '';
  const halftimeFree = own.halftimeFree ?? false;
  const useWindows = mode === 'limited' && windows !== '';
  const substitutionChanged = mode !== defaultMode || (mode === 'limited' && maxSubs !== defaultSubs) || useWindows;
  const error = substitutionChanged && mode === 'limited' && !(/^\d+$/.test(maxSubs) && Number(maxSubs) <= 50)
    ? '교체 선수 수는 0~50 사이로 입력해 주세요.'
    : useWindows && !(Number(windows) >= 1 && Number(windows) <= 50)
      ? '교체 기회는 1~50 사이로 입력하거나 비워 주세요.'
      : null;
  return {
    size,
    mode,
    maxSubs,
    windows,
    halftimeFree,
    error,
    set: (next: Omit<Overrides, 'sportId'>) => setOverrides({ ...own, ...next }),
    payload: {
      ...(size !== null && size !== defaultSize ? { lineupMaxPlayers: size } : {}),
      ...(substitutionChanged ? { substitutionMode: mode, ...(mode === 'limited' ? { maxSubstitutions: Number(maxSubs) } : {}) } : {}),
      ...(useWindows ? { maxSubstitutionWindows: Number(windows), ...(halftimeFree ? { halftimeSubstitutionFree: true } : {}) } : {}),
    },
  };
}

export const substitutionText = (mode: V1SubstitutionMode, maxSubs: string) =>
  mode === 'rolling' ? '자유 교체' : `교체 ${maxSubs || '-'}회`;

const chipCls = 'relative tm-admin-hit min-h-[var(--admin-control-h,36px)] rounded-lg border border-[var(--border)] px-3 text-[length:var(--font-size-label)] font-medium text-[var(--text-strong)] aria-pressed:border-[var(--blue500)] aria-pressed:bg-[var(--tint-blue)] aria-pressed:text-[var(--blue700)] disabled:opacity-60';
const inputCls = ADMIN_INPUT_CLASS;
const legendCls = 'mb-1 block text-[length:var(--font-size-caption)] font-semibold text-[var(--text-body)]';

function Chips<T extends string | number>({ legend, options, value, onChange, disabled, children }: {
  legend: string;
  options: ReadonlyArray<{ value: T; label: string }>;
  value: T | null;
  onChange: (value: T) => void;
  disabled?: boolean;
  children?: ReactNode;
}) {
  return (
    <fieldset className="space-y-2">
      <legend className={legendCls}>{legend}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((option) => (
          <button key={option.value} type="button" aria-pressed={value === option.value} disabled={disabled} onClick={() => onChange(option.value)} className={chipCls}>
            {option.label}
          </button>
        ))}
      </div>
      {children}
    </fieldset>
  );
}

/** 출전 인원 + 교체. 만들기 화면의 묶음과 리그 경기 규칙 카드가 같이 쓴다. */
export function LineupRuleFields({ options, rules, idPrefix, disabled, windowRules }: {
  options: V1LineupSizeOptions;
  rules: Pick<ReturnType<typeof useMatchRules>, 'size' | 'mode' | 'maxSubs' | 'error' | 'set'> & Partial<Pick<ReturnType<typeof useMatchRules>, 'windows' | 'halftimeFree'>>;
  /** 교체 기회·하프타임 칸 — 대회만 쓴다(리그 API 는 받지 않는다). */
  windowRules?: boolean;
  idPrefix: string;
  disabled?: boolean;
}) {
  return (
    <>
      <Chips
        legend="출전 인원"
        options={options.options.map((value) => ({ value, label: `${value}명` }))}
        value={rules.size}
        onChange={(size) => rules.set({ size })}
        disabled={disabled}
      />
      <Chips
        legend="교체"
        options={options.substitutionModes.map((value) => ({ value, label: value === 'rolling' ? '자유 교체' : '횟수 제한' }))}
        value={rules.mode}
        onChange={(mode) => rules.set({ mode })}
        disabled={disabled}
      >
        {rules.mode === 'limited' ? (
          <div className="max-w-40">
            <label htmlFor={`${idPrefix}-max-subs`} className="mb-1 block tm-text-caption text-[var(--text-muted)]">교체 선수 수 (명)</label>
            <input
              id={`${idPrefix}-max-subs`}
              inputMode="numeric"
              value={rules.maxSubs}
              disabled={disabled}
              onChange={(event) => rules.set({ maxSubs: event.target.value.replace(/\D/g, '') })}
              aria-invalid={rules.error ? true : undefined}
              className={inputCls}
            />
            {windowRules ? (
              <>
                <label htmlFor={`${idPrefix}-sub-windows`} className="mb-1 mt-2 block tm-text-caption text-[var(--text-muted)]">교체 기회 (비우면 제한 없음)</label>
                <input
                  id={`${idPrefix}-sub-windows`}
                  inputMode="numeric"
                  value={rules.windows ?? ''}
                  disabled={disabled}
                  onChange={(event) => rules.set({ windows: event.target.value.replace(/\D/g, '') })}
                  className={inputCls}
                />
                {rules.windows ? (
                  <label className="mt-1.5 flex min-h-[var(--admin-control-h,36px)] items-center gap-2 text-[length:var(--font-size-label)] text-[var(--text-strong)]">
                    <input type="checkbox" className="h-4 w-4 accent-[var(--blue500)]" checked={rules.halftimeFree ?? false} disabled={disabled} onChange={(event) => rules.set({ halftimeFree: event.target.checked })} />
                    쉬는 시간 교체는 기회에서 빼요
                  </label>
                ) : null}
              </>
            ) : null}
            {rules.error ? <p role="alert" className="mt-1 tm-text-caption text-[var(--red700)]">{rules.error}</p> : null}
          </div>
        ) : null}
      </Chips>
    </>
  );
}

/** 접힌 「경기 규칙」 묶음 — 경기 시간·출전 인원·교체·연장(승부차기). */
export function MatchRulesPanel({ options, rules, periodMinutes, onPeriodsChange, decider, open, onToggle, idPrefix, disabled, windowRules }: {
  windowRules?: boolean;
  options?: V1LineupSizeOptions;
  rules: ReturnType<typeof useMatchRules>;
  periodMinutes: string[];
  onPeriodsChange: (next: string[]) => void;
  decider?: { value: DeciderForm; onChange: (next: DeciderForm) => void; isLeague: boolean; invalidFieldId?: string };
  open: boolean;
  onToggle: () => void;
  idPrefix: string;
  disabled?: boolean;
}) {
  const panelId = useId();
  const names = periodLabels(periodMinutes.length);
  const lineupSupported = Boolean(options?.supported);
  const summary = [
    lineupSupported && rules.size !== null ? `${rules.size}명` : null,
    periodMinutes.length === 0 ? null : periodMinutes.map((value, index) => `${names[index]} ${value}분`).join(' · '),
    lineupSupported ? substitutionText(rules.mode, rules.maxSubs) : null,
    decider ? deciderSummaryText(deciderPayloadOf(decider.value, decider.isLeague), decider.isLeague) : null,
  ].filter(Boolean).join(' · ');
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={onToggle}
        className="relative tm-admin-hit flex min-h-[var(--admin-control-h,36px)] w-full cursor-pointer items-center justify-between gap-3 rounded-lg border border-[var(--list-row-border)] bg-[var(--surface-soft)] px-3 py-2 text-left transition-colors hover:bg-[var(--grey100)] focus-visible:outline-2 focus-visible:outline-[var(--blue500)]"
      >
        <span className="min-w-0">
          <span className="block text-[length:var(--font-size-label)] font-semibold text-[var(--text-strong)]">경기 규칙 (선택)</span>
          <span className="mt-0.5 block text-[length:var(--font-size-caption)] text-[var(--grey700)]">{summary}</span>
        </span>
        <ChevronDown size={16} aria-hidden="true" className={`shrink-0 text-[var(--text-muted)] transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open ? (
        <div id={panelId} className="mt-3 space-y-3.5">
          {periodMinutes.length > 0 ? (
            <Chips
              legend="경기 시간"
              options={[{ value: 2, label: '전·후반' }, { value: 1, label: '단판' }]}
              value={periodMinutes.length}
              onChange={(count) => { if (count !== periodMinutes.length) onPeriodsChange(switchPeriodCount(periodMinutes, count === 1 ? 1 : 2)); }}
              disabled={disabled}
            >
              <div className="grid grid-cols-2 gap-3">
                {periodMinutes.map((value, index) => (
                  <div key={names[index]}>
                    <label htmlFor={`${idPrefix}-period-${index}`} className="mb-1 block tm-text-caption text-[var(--text-muted)]">{names[index]} (분)</label>
                    <input
                      id={`${idPrefix}-period-${index}`}
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={240}
                      value={value}
                      disabled={disabled}
                      onChange={(event) => onPeriodsChange(periodMinutes.map((v, i) => (i === index ? event.target.value : v)))}
                      className={inputCls}
                    />
                  </div>
                ))}
              </div>
            </Chips>
          ) : null}
          {lineupSupported && options ? (
            <LineupRuleFields options={options} rules={rules} idPrefix={idPrefix} disabled={disabled} windowRules={windowRules} />
          ) : null}
          {decider ? (
            <MatchDeciderFields value={decider.value} onChange={decider.onChange} isLeague={decider.isLeague} disabled={disabled ?? false} invalidFieldId={decider.invalidFieldId} />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
