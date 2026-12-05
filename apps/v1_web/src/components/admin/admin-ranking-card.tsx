import type { ReactNode } from 'react';
import { AdminEmpty } from './admin-empty';

export interface AdminRankingRow {
  key: string;
  name: string;
  sub?: ReactNode;
  played?: number;
  value: number;
  displayValue: string;
  /** 0~100 비례 막대 너비(%). 미전달 시 숫자만 표시한다. */
  barPercent?: number;
}

export type AdminRankingBarTone = 'blue' | 'green' | 'amber';

const BAR_FILL: Record<AdminRankingBarTone, string> = {
  blue: 'bg-blue-500',
  green: 'bg-emerald-500',
  amber: 'bg-amber-500',
};

function rankBadgeClass(index: number): string {
  if (index === 0) return 'bg-[var(--blue50)] text-[var(--blue700)] font-bold';
  if (index <= 2) return 'bg-[var(--surface-soft)] text-[var(--text-strong)] font-semibold';
  return 'text-[var(--text-muted)] font-semibold';
}

interface AdminRankingCardProps {
  title: string;
  description?: string;
  badge?: string;
  icon?: ReactNode;
  rows: readonly AdminRankingRow[];
  valueLabel: string;
  showPlayed?: boolean;
  barTone?: AdminRankingBarTone;
  emptyTitle?: string;
  emptyDescription?: string;
  compactEmpty?: boolean;
}

/**
 * 어드민 공용 순위·집계 카드 — 상단 헤더 + 비례 막대(desktop) + 단일 테이블(테스트/a11y 단일 DOM 유지).
 */
export function AdminRankingCard({
  title,
  description,
  badge,
  icon,
  rows,
  valueLabel,
  showPlayed = true,
  barTone = 'blue',
  emptyTitle = '아직 집계할 기록이 없어요.',
  emptyDescription,
  compactEmpty = false,
}: AdminRankingCardProps) {
  return (
    <section className="rounded-2xl border border-[var(--border)] bg-[var(--card-surface)] shadow-[var(--shadow-card)] overflow-hidden">
      <div className="px-4 py-3.5 border-b border-[var(--border)] flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            {icon && (
              <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-[var(--surface-soft)] text-[var(--text-body)]" aria-hidden="true">
                {icon}
              </span>
            )}
            <h3 className="text-[length:var(--font-size-body)] font-bold text-[var(--text-strong)]">{title}</h3>
          </div>
          {description ? (
            <p className="mt-1 text-[length:var(--font-size-caption)] leading-relaxed text-[var(--text-muted)]">{description}</p>
          ) : null}
        </div>
        {badge ? (
          <span className="shrink-0 rounded-full bg-[var(--surface-soft)] px-2.5 py-1 text-[length:var(--font-size-micro)] font-semibold text-[var(--text-muted)]">
            {badge}
          </span>
        ) : null}
      </div>

      {rows.length === 0 ? (
        compactEmpty ? (
          <div className="px-4 py-6 text-center">
            <p className="text-[length:var(--font-size-body-sm)] font-medium text-[var(--text-muted)]">{emptyTitle}</p>
            {emptyDescription ? (
              <p className="mt-1 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">{emptyDescription}</p>
            ) : null}
          </div>
        ) : (
          <div className="p-4">
            <AdminEmpty title={emptyTitle} description={emptyDescription} />
          </div>
        )
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[340px] text-[length:var(--font-size-label)] text-[var(--text-body)]">
            <thead className="sticky top-0 bg-[var(--grey100)] border-b border-[var(--border)] text-[length:var(--font-size-caption)] text-[var(--text-body)]">
              <tr>
                <th scope="col" className="w-12 px-3 py-2 text-center font-semibold whitespace-nowrap">순위</th>
                <th scope="col" className="px-3 py-2 text-left font-semibold whitespace-nowrap">이름</th>
                {showPlayed && (
                  <th scope="col" className="w-16 px-3 py-2 text-center font-semibold whitespace-nowrap">경기</th>
                )}
                <th scope="col" className="w-36 px-3.5 py-2 text-right font-semibold whitespace-nowrap">{valueLabel}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {rows.map((row, index) => (
                <tr key={row.key} className="even:bg-[var(--surface-soft)]/45 hover:bg-[var(--blue50)]/50 transition-colors">
                  <td className="px-3 py-2.5 text-center tabular-nums align-middle">
                    <span className={`inline-flex h-6 min-w-6 items-center justify-center rounded-md px-1.5 text-[length:var(--font-size-caption)] ${rankBadgeClass(index)}`}>
                      {index + 1}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 align-middle min-w-0">
                    <div className="font-semibold text-[var(--text-strong)]">{row.name}</div>
                    {row.sub ? (
                      <div className="mt-0.5 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">{row.sub}</div>
                    ) : null}
                  </td>
                  {showPlayed && (
                    <td className="px-3 py-2.5 text-center tabular-nums text-[var(--text-muted)] align-middle">{row.played ?? 0}</td>
                  )}
                  <td className="px-3.5 py-2.5 text-right tabular-nums align-middle">
                    <div className="inline-flex items-center justify-end gap-2">
                      {typeof row.barPercent === 'number' ? (
                        <span
                          aria-hidden="true"
                          className="hidden sm:inline-block h-1.5 w-16 overflow-hidden rounded-full bg-[var(--surface-soft)]"
                        >
                          <span
                            className={`block h-full rounded-full ${BAR_FILL[barTone]}`}
                            style={{ width: `${Math.max(8, Math.min(100, row.barPercent))}%` }}
                          />
                        </span>
                      ) : null}
                      <span className="font-bold whitespace-nowrap text-[var(--text-strong)]">{row.displayValue}</span>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
