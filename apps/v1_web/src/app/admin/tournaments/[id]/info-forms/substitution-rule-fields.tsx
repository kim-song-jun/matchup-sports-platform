'use client';

import type { V1SubstitutionRule, V1SubstitutionStage } from '@/types/api';
import { TextField, infoFieldId } from './form-kit';

export const SUBSTITUTION_STAGE_LABEL: Record<V1SubstitutionStage, string> = { group: '조별리그', knockout: '결선' };

/** 입력 중인 규칙 — 숫자 칸은 문자열로 들고 있다가 저장할 때 읽는다. */
export interface SubstitutionRuleDraft {
  maxSubstitutions: string;
  maxSubstitutionWindows: string;
  halftimeSubstitutionFree: boolean;
}

export const toRuleDraft = (rule: V1SubstitutionRule): SubstitutionRuleDraft => ({
  maxSubstitutions: rule.maxSubstitutions === null ? '' : String(rule.maxSubstitutions),
  maxSubstitutionWindows: rule.maxSubstitutionWindows === null ? '' : String(rule.maxSubstitutionWindows),
  halftimeSubstitutionFree: rule.halftimeSubstitutionFree,
});

export const substitutionRuleFieldIds = (scope: 'default' | V1SubstitutionStage) => {
  const suffix = scope === 'default' ? '' : `-${scope}`;
  return {
    maxSubstitutions: infoFieldId(`maxSubstitutions${suffix}`),
    maxSubstitutionWindows: infoFieldId(`maxSubstitutionWindows${suffix}`),
  };
};

export function parseRuleDraft(
  draft: SubstitutionRuleDraft,
  ids: ReturnType<typeof substitutionRuleFieldIds>,
): { ok: true; rule: V1SubstitutionRule } | { ok: false; fieldId: string; message: string } {
  const count = Number(draft.maxSubstitutions);
  if (!/^\d+$/.test(draft.maxSubstitutions) || count > 50) {
    return { ok: false, fieldId: ids.maxSubstitutions, message: '교체 선수 수는 0~50 사이로 입력해 주세요.' };
  }
  const raw = draft.maxSubstitutionWindows.trim();
  const windows = raw === '' ? null : Number(raw);
  if (windows !== null && !(/^\d+$/.test(raw) && windows >= 1 && windows <= 50)) {
    return { ok: false, fieldId: ids.maxSubstitutionWindows, message: '교체 기회는 1~50 사이로 입력하거나 비워 주세요.' };
  }
  return {
    ok: true,
    rule: { maxSubstitutions: count, maxSubstitutionWindows: windows, halftimeSubstitutionFree: windows !== null && draft.halftimeSubstitutionFree },
  };
}

export const sameRule = (a: V1SubstitutionRule, b: V1SubstitutionRule) =>
  a.maxSubstitutions === b.maxSubstitutions &&
  a.maxSubstitutionWindows === b.maxSubstitutionWindows &&
  a.halftimeSubstitutionFree === b.halftimeSubstitutionFree;

export function SubstitutionRuleFields({
  scope,
  value,
  onChange,
  disabled,
  errorFor,
}: {
  scope: 'default' | V1SubstitutionStage;
  value: SubstitutionRuleDraft;
  onChange: (next: SubstitutionRuleDraft) => void;
  disabled?: boolean;
  errorFor: (fieldId: string) => string | undefined;
}) {
  const ids = substitutionRuleFieldIds(scope);
  const prefix = scope === 'default' ? '' : `${SUBSTITUTION_STAGE_LABEL[scope]} `;
  return (
    <>
      <TextField
        id={ids.maxSubstitutions}
        label={`${prefix}교체 선수 수`}
        unit="명"
        inputMode="numeric"
        value={value.maxSubstitutions}
        onChange={(maxSubstitutions) => onChange({ ...value, maxSubstitutions })}
        disabled={disabled}
        error={errorFor(ids.maxSubstitutions)}
      />
      <TextField
        id={ids.maxSubstitutionWindows}
        label={`${prefix}교체 기회`}
        unit="번"
        inputMode="numeric"
        hint="비우면 제한이 없어요. 같은 때 함께 바꾸면 1번이에요."
        value={value.maxSubstitutionWindows}
        onChange={(maxSubstitutionWindows) => onChange({ ...value, maxSubstitutionWindows })}
        disabled={disabled}
        error={errorFor(ids.maxSubstitutionWindows)}
      />
      {value.maxSubstitutionWindows.trim() !== '' ? (
        <label className="flex min-h-[44px] items-center gap-2 text-[length:var(--font-size-label)] text-[var(--text-strong)]">
          <input
            type="checkbox"
            className="h-5 w-5"
            checked={value.halftimeSubstitutionFree}
            onChange={(event) => onChange({ ...value, halftimeSubstitutionFree: event.target.checked })}
            disabled={disabled}
          />
          {prefix}쉬는 시간 교체는 기회에서 빼요
        </label>
      ) : null}
    </>
  );
}
