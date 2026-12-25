import Link from 'next/link';
import type { ReactNode } from 'react';

interface AdminKpiCardProps {
  label: string;
  value: string | number;
  sub?: string;
  /** sub 아래에 한 줄씩 덧붙는 보조 수치. 값이 길면 카드 안에서 줄바꿈된다. */
  details?: string[];
  tone?: 'neutral' | 'positive' | 'warning' | 'danger';
  icon?: ReactNode;
  href?: string;
  /** 페이지 이동(href) 대신 화면 안 동작(탭 전환 등)을 걸 때. href 가 있으면 href 가 우선. */
  onClick?: () => void;
  /** Accessible label for screen readers (falls back to label + value) */
  ariaLabel?: string;
  /** 통합 헤어라인 스트립 내부에 넣을 때 외곽 카드 테두리/라운드를 생략한다. */
  flat?: boolean;
}

const TONE_VALUE: Record<NonNullable<AdminKpiCardProps['tone']>, string> = {
  neutral: 'text-[var(--text-strong)]',
  positive: 'text-[var(--text-strong)]',
  warning: 'text-[var(--orange700)]',
  danger: 'text-[var(--red700)]',
};

const TONE_ICON: Record<NonNullable<AdminKpiCardProps['tone']>, string> = {
  neutral: 'text-[var(--text-muted)]',
  positive: 'text-[var(--blue600)]',
  warning: 'text-[var(--orange700)]',
  danger: 'text-[var(--red700)]',
};

const TONE_WRAPPER: Record<NonNullable<AdminKpiCardProps['tone']>, string> = {
  neutral: 'bg-[var(--card-surface)] border-[var(--list-row-border)]',
  positive: 'bg-[var(--card-surface)] border-[var(--list-row-border)]',
  // tm-on-tint: 틴트 지면 위 muted 캡션을 grey700 으로(grey600 은 tint-orange 4.27 · red50 4.02 로 AA 미달)
  warning: 'tm-on-tint bg-[var(--tint-orange)] border-[var(--tint-orange-border)]',
  danger: 'tm-on-tint bg-[var(--red50)] border-[var(--tint-red-border)]',
};

function KpiCardInner({
  label,
  value,
  sub,
  details,
  tone = 'neutral',
  icon,
  flat = false,
}: Omit<AdminKpiCardProps, 'href' | 'ariaLabel' | 'onClick'>) {
  return (
    // h-full: 같은 그리드 줄의 카드는 보조 줄 수가 달라도 높이를 맞춘다. 늘어난 높이는 값과 보조 줄 사이(mt-auto)에만
    // 생겨야 값이 줄의 모든 카드에서 같은 높이에 선다.
    <div
      className={[
        flat ? 'bg-[var(--card-surface)] p-4 md:p-5' : `${TONE_WRAPPER[tone]} rounded-2xl border p-4 md:p-5`,
        'min-h-[80px] h-full flex flex-col',
      ].join(' ')}
    >
      <div className="flex items-start justify-between gap-2">
        <p className="text-[length:var(--font-size-caption)] md:text-[length:var(--font-size-label)] font-medium text-[var(--text-muted)] leading-tight">{label}</p>
        {icon && (
          <span className={`flex-shrink-0 ${TONE_ICON[tone]}`} aria-hidden="true">
            {icon}
          </span>
        )}
      </div>
      <p className={`text-[length:var(--font-size-heading)] md:text-[length:var(--font-size-kpi)] font-bold tracking-[-0.03em] leading-tight tabular-nums mt-2 ${TONE_VALUE[tone]}`}>
        {value}
      </p>
      {sub || details?.length ? (
        <div className="mt-auto pt-1.5">
          {sub && <p className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">{sub}</p>}
          {details?.map((line) => (
            <p key={line} className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">{line}</p>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function AdminKpiCard({
  label,
  value,
  sub,
  details,
  tone = 'neutral',
  icon,
  href,
  onClick,
  ariaLabel,
  flat = false,
}: AdminKpiCardProps) {
  const derivedAriaLabel = ariaLabel ?? `${label}: ${value}`;

  if (!href && onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        aria-label={derivedAriaLabel}
        className={`block w-full h-full min-h-[44px] ${flat ? '' : 'rounded-2xl'} text-left active:opacity-70 transition-opacity focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2`}
      >
        <KpiCardInner label={label} value={value} sub={sub} details={details} tone={tone} icon={icon} flat={flat} />
      </button>
    );
  }

  if (href) {
    return (
      <Link
        href={href}
        aria-label={derivedAriaLabel}
        className={`block h-full min-h-[44px] ${flat ? '' : 'rounded-2xl'} active:opacity-70 transition-opacity focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2`}
      >
        <KpiCardInner label={label} value={value} sub={sub} details={details} tone={tone} icon={icon} flat={flat} />
      </Link>
    );
  }

  return (
    // role=group: 이름(aria-label)을 가질 수 있는 역할이 없으면 스크린리더가 무시한다.
    <div role="group" aria-label={derivedAriaLabel} className="h-full">
      <KpiCardInner label={label} value={value} sub={sub} details={details} tone={tone} icon={icon} flat={flat} />
    </div>
  );
}
