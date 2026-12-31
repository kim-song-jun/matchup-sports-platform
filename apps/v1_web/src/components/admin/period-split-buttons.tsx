'use client';

export const segmentCls = (selected: boolean) =>
  `relative tm-admin-hit inline-flex min-h-[var(--admin-control-h,44px)] flex-1 items-center justify-center rounded-xl border px-3.5 text-[length:var(--font-size-body-sm)] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 disabled:opacity-50 ${
    selected
      ? 'border-blue-500 bg-[var(--blue50)] text-[var(--blue700)]'
      : 'border-[var(--border)] bg-[var(--card-surface)] text-[var(--text-body)] hover:bg-[var(--surface-soft)]'
  }`;

/** 두 가지 중 하나를 고르는 버튼 줄. */
export function SegmentedChoice<T extends string | number | boolean>({
  label,
  value,
  options,
  onChange,
  disabled,
}: {
  label: string;
  value: T;
  options: ReadonlyArray<{ value: T; label: string }>;
  onChange: (value: T) => void;
  disabled: boolean;
}) {
  return (
    <div role="group" aria-label={label} className="flex gap-2">
      {options.map((option) => (
        <button
          key={String(option.value)}
          type="button"
          aria-pressed={value === option.value}
          disabled={disabled}
          onClick={() => onChange(option.value)}
          className={segmentCls(value === option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function SplitButtons({
  label,
  count,
  onChange,
  disabled,
}: {
  label: string;
  count: number;
  onChange: (count: 1 | 2) => void;
  disabled: boolean;
}) {
  return (
    <SegmentedChoice
      label={label}
      value={count}
      options={[{ value: 2, label: '전·후반' }, { value: 1, label: '단판' }]}
      onChange={(next) => onChange(next === 1 ? 1 : 2)}
      disabled={disabled}
    />
  );
}
