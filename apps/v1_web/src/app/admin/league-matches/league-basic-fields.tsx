'use client';

import { useId } from 'react';
import { AdminSelect } from '@/components/admin';
import { DATE_INPUT_MAX } from '@/lib/kst-calendar';

export const leagueInputClass =
  'h-[44px] w-full rounded-xl border border-[var(--list-row-border)] bg-[var(--card-surface)] px-3 text-[length:var(--font-size-input)] text-[var(--text-strong)] placeholder:text-[var(--text-muted)] focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 disabled:opacity-50';
export const leagueLabelClass = 'mb-1 block text-[length:var(--font-size-body-sm)] font-medium text-[var(--text-strong)]';

export interface LeagueBasicValue {
  title: string;
  sportId: string;
  regionId: string;
  startsOn: string;
  endsOn: string;
}

/** 생성·수정의 기본 입력 순서, 스타일과 날짜 범위 검증을 공유한다. */
export function LeagueBasicFields({ value, onChange, sports, regions, sportLocked, sportHint, disabled, periodDisabled }: {
  value: LeagueBasicValue;
  onChange: (field: keyof LeagueBasicValue, value: string) => void;
  sports: { id: string; name: string }[];
  regions: { id: string; name: string }[];
  sportLocked?: boolean;
  sportHint?: string;
  disabled?: boolean;
  /** 시작일·종료일만 따로 잠근다(끝난 리그에서 이름·지역은 고칠 수 있다). */
  periodDisabled?: boolean;
}) {
  const id = useId();
  const rangeError = value.startsOn && value.endsOn && value.endsOn < value.startsOn
    ? '종료일은 시작일보다 빠를 수 없어요.' : null;
  const regionSelectOptions = [
    { value: '', label: '지역 선택' },
    ...(value.regionId && !regions.some((region) => region.id === value.regionId)
      ? [{ value: value.regionId, label: '현재 저장된 지역' }]
      : []),
    ...regions.map((region) => ({ value: region.id, label: region.name })),
  ];
  return <fieldset disabled={disabled} className="min-w-0 space-y-5" aria-label="기본 정보">
    <div>
      <label htmlFor={`${id}-title`} className={leagueLabelClass}>리그 이름</label>
      <input id={`${id}-title`} value={value.title} onChange={e => onChange('title', e.target.value)} maxLength={100} required className={leagueInputClass} />
    </div>
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <div>
        <label htmlFor={`${id}-sport`} className={leagueLabelClass}>종목</label>
        <AdminSelect
          id={`${id}-sport`}
          value={value.sportId}
          onChange={(nextValue) => onChange('sportId', nextValue)}
          disabled={disabled || sportLocked}
          fullWidth
          options={[
            { value: '', label: '종목 선택' },
            ...sports.map((sport) => ({ value: sport.id, label: sport.name })),
          ]}
        />
        {sportHint && <p className="mt-1 tm-text-caption text-[var(--text-muted)]">{sportHint}</p>}
      </div>
      <div>
        <label htmlFor={`${id}-region`} className={leagueLabelClass}>지역</label>
        <AdminSelect
          id={`${id}-region`}
          value={value.regionId}
          onChange={(nextValue) => onChange('regionId', nextValue)}
          disabled={disabled}
          required
          fullWidth
          options={regionSelectOptions}
        />
      </div>
    </div>
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <div>
        <label htmlFor={`${id}-start`} className={leagueLabelClass}>시작일</label>
        <input id={`${id}-start`} type="date" max={DATE_INPUT_MAX} required value={value.startsOn} onChange={e => onChange('startsOn', e.target.value)} disabled={periodDisabled} className={leagueInputClass} />
      </div>
      <div>
        <label htmlFor={`${id}-end`} className={leagueLabelClass}>종료일</label>
        <input id={`${id}-end`} type="date" min={value.startsOn || undefined} max={DATE_INPUT_MAX} required value={value.endsOn} onChange={e => onChange('endsOn', e.target.value)} disabled={periodDisabled} aria-invalid={rangeError ? true : undefined} aria-describedby={rangeError ? `${id}-range-error` : undefined} className={leagueInputClass} />
      </div>
    </div>
    {rangeError && <p id={`${id}-range-error`} role="alert" className="tm-text-caption font-medium text-[var(--red700)]">{rangeError}</p>}
  </fieldset>;
}
