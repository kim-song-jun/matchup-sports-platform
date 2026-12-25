// apps/v1_web/src/components/admin/bracket-canvas/bracket-group-knockout-fields.tsx
'use client';

import { useId, type ChangeEvent } from 'react';

export type GroupKnockoutTemplateValue = {
  groupCount: number;
  teamsPerGroup: number;
  advancePerGroup: 1 | 2;
  legs: 1 | 2;
  thirdPlace: boolean;
  lowerBracket: boolean;
  fifthPlace?: boolean;
  qualificationMode?: 'cross_group_round12';
};

export const DEFAULT_GROUP_KNOCKOUT_VALUE: GroupKnockoutTemplateValue = {
  groupCount: 2,
  teamsPerGroup: 4,
  advancePerGroup: 2,
  legs: 1,
  thirdPlace: false,
  lowerBracket: false,
};

const SUPPORTED_KNOCKOUT_SIZES = [2, 4, 8, 16];

const knockoutSize = (value: GroupKnockoutTemplateValue) => value.groupCount * value.advancePerGroup;

/**
 * 서버가 422 `BRACKET_TEMPLATE_UNSUPPORTED` 로 거절할 조합을 보내기 전에 알린다.
 * 경기 수 상한(240)은 대화상자가 `planBracketTemplateCounts` 로 따로 막는다.
 */
export function groupKnockoutShapeIssue(value: GroupKnockoutTemplateValue): string | null {
  if (value.qualificationMode === 'cross_group_round12') {
    return value.groupCount === 5 && value.teamsPerGroup === 4 && value.advancePerGroup === 2 && value.legs === 1
      ? null : '조 간 비교 12강은 5개 조·4팀·1회전으로 만들어 주세요.';
  }
  const size = knockoutSize(value);
  if (!SUPPORTED_KNOCKOUT_SIZES.includes(size)) {
    return `결선에 올라가는 팀은 2·4·8·16팀이어야 해요. 지금은 ${size}팀이에요.`;
  }
  if (size === 2 && value.thirdPlace) return '결선이 결승 한 경기뿐이면 3·4위전을 만들 수 없어요.';
  if (value.lowerBracket && value.advancePerGroup !== 2) return '상위·하위 결선은 조별 2팀 진출을 선택해 주세요.';
  if (value.lowerBracket && ![2, 4, 8].includes(value.groupCount)) return '상위·하위 결선은 2·4·8개 조에서 만들 수 있어요.';
  if (value.lowerBracket && value.teamsPerGroup < 4) return '상위·하위 결선은 조당 4팀 이상이 필요해요.';
  return null;
}

/** 결선이 결승 한 경기뿐이 되면 3·4위전을 끈다 — 4강이 있어야 패자 둘이 생긴다. */
export function applyGroupKnockoutChange(
  value: GroupKnockoutTemplateValue,
  patch: Partial<GroupKnockoutTemplateValue>,
): GroupKnockoutTemplateValue {
  const next = { ...value, ...patch };
  return knockoutSize(next) === 2 ? { ...next, thirdPlace: false } : next;
}

const SELECT_CLASS =
  'h-[44px] w-full rounded-xl border border-[var(--border)] bg-[var(--card-surface)] px-3 text-[length:var(--font-size-input)] ' +
  'text-[var(--text-strong)] transition-colors focus:outline-none focus:border-[var(--blue500)] disabled:opacity-50';
const LABEL_CLASS = 'tm-text-label font-semibold';

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

export function GroupKnockoutFields({
  value,
  onChange,
  disabled = false,
  allowLowerBracket = false,
  lockShape = false,
  showCrossGroupRound12Preset = true,
}: {
  value: GroupKnockoutTemplateValue;
  onChange: (next: GroupKnockoutTemplateValue) => void;
  disabled?: boolean;
  allowLowerBracket?: boolean;
  lockShape?: boolean;
  showCrossGroupRound12Preset?: boolean;
}) {
  const id = useId();
  const issue = groupKnockoutShapeIssue(value);
  const finalOnly = knockoutSize(value) === 2;
  const numberField = (key: 'groupCount' | 'teamsPerGroup', event: ChangeEvent<HTMLSelectElement>) =>
    onChange(applyGroupKnockoutChange(value, { [key]: Number(event.target.value) }));

  return (
    <div className="flex flex-col gap-4">
      {showCrossGroupRound12Preset ? (
        <label className="tm-text-label flex min-h-[44px] items-center gap-2">
          <input type="checkbox" checked={value.qualificationMode === 'cross_group_round12'} disabled={disabled}
            onChange={(event) => onChange(event.target.checked
              ? { ...value, groupCount: 5, teamsPerGroup: 4, advancePerGroup: 2, legs: 1, lowerBracket: false, qualificationMode: 'cross_group_round12' }
              : { ...DEFAULT_GROUP_KNOCKOUT_VALUE, thirdPlace: value.thirdPlace })} />
          20팀 · 5개 조 → 12강 (3위 상위 2팀 추가)
        </label>
      ) : null}
      {value.qualificationMode === 'cross_group_round12' ? (
        <p className="tm-text-caption text-[var(--text-muted)]">조 1·2위 10팀과 3위 상위 2팀이 진출해요. 조 1위 상위 4팀은 8강으로 직행해요. 팀 미정으로 전체 대진을 만들어요.</p>
      ) : null}
      <div className="grid grid-cols-2 gap-3">
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-groups`} className={LABEL_CLASS} style={{ color: 'var(--text-strong)' }}>조 수</label>
          <select id={`${id}-groups`} className={SELECT_CLASS} value={value.groupCount} disabled={disabled || lockShape || value.qualificationMode === 'cross_group_round12'} onChange={(e) => numberField('groupCount', e)}>
            {range(2, 8).map((n) => <option key={n} value={n}>{n}개 조</option>)}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-teams`} className={LABEL_CLASS} style={{ color: 'var(--text-strong)' }}>조당 팀 수</label>
          <select id={`${id}-teams`} className={SELECT_CLASS} value={value.teamsPerGroup} disabled={disabled || lockShape || value.qualificationMode === 'cross_group_round12'} onChange={(e) => numberField('teamsPerGroup', e)}>
            {range(3, 6).map((n) => <option key={n} value={n}>{n}팀</option>)}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-advance`} className={LABEL_CLASS} style={{ color: 'var(--text-strong)' }}>조별 진출 팀 수</label>
          <select
            id={`${id}-advance`}
            className={SELECT_CLASS}
            value={value.advancePerGroup}
            disabled={disabled || value.qualificationMode === 'cross_group_round12'}
            onChange={(e) => onChange(applyGroupKnockoutChange(value, { advancePerGroup: Number(e.target.value) as 1 | 2 }))}
          >
            <option value={1}>조 1위만</option>
            <option value={2}>조 1·2위</option>
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-legs`} className={LABEL_CLASS} style={{ color: 'var(--text-strong)' }}>조별 회전</label>
          <select
            id={`${id}-legs`}
            className={SELECT_CLASS}
            value={value.legs}
            disabled={disabled || value.qualificationMode === 'cross_group_round12'}
            onChange={(e) => onChange(applyGroupKnockoutChange(value, { legs: Number(e.target.value) as 1 | 2 }))}
          >
            <option value={1}>한 번씩</option>
            <option value={2}>홈·원정 두 번씩</option>
          </select>
        </div>
      </div>

      <div className="flex flex-col">
        <label htmlFor={`${id}-third`} className="tm-text-label flex min-h-[44px] items-center gap-2" style={{ color: 'var(--text-strong)' }}>
          <input
            id={`${id}-third`}
            type="checkbox"
            className="size-5"
            checked={value.thirdPlace}
            disabled={disabled || finalOnly}
            onChange={(e) => onChange(applyGroupKnockoutChange(value, { thirdPlace: e.target.checked }))}
          />
          3·4위전도 만들기
        </label>
        {finalOnly ? (
          <p className="tm-text-caption" style={{ color: 'var(--text-muted)' }}>결선이 결승 한 경기뿐이면 3·4위전을 만들 수 없어요.</p>
        ) : null}
      </div>

      {value.groupCount === 2 && value.advancePerGroup === 2 && !value.lowerBracket && (
        <label className="tm-text-label flex min-h-[44px] items-center gap-2">
          <input type="checkbox" className="size-5" disabled={disabled} checked={Boolean(value.fifthPlace)}
            onChange={(e) => onChange({ ...value, fifthPlace: e.target.checked })} />
          5·6위전도 만들기 (각 조 3위)
        </label>
      )}
      {allowLowerBracket ? (
        <label htmlFor={`${id}-lower-bracket`} className="tm-text-label flex min-h-[44px] items-center gap-2" style={{ color: 'var(--text-strong)' }}>
          <input
            id={`${id}-lower-bracket`}
            type="checkbox"
            className="size-5"
            checked={value.lowerBracket}
            disabled={disabled || value.qualificationMode === 'cross_group_round12'}
            onChange={(e) => onChange({ ...value, lowerBracket: e.target.checked, fifthPlace: false })}
          />
          상위·하위 결선도 만들기
        </label>
      ) : null}
      {allowLowerBracket ? (
        <p className="tm-text-caption" style={{ color: 'var(--text-muted)' }}>
          각 조 1·2위는 상위 결선, 3·4위는 하위 결선에 참가해요.
        </p>
      ) : null}

      {issue !== null ? (
        <p role="alert" className="tm-text-caption" style={{ color: 'var(--red700)' }}>{issue}</p>
      ) : null}
    </div>
  );
}
