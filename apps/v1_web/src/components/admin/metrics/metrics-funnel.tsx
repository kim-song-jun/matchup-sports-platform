import styles from './metrics-chart.module.css';

export interface FunnelBarRow {
  key: string;
  label: string;
  count: number | null;
  /** 첫 단계 대비 비율(0~1). 없으면 null. */
  share: number | null;
}

interface MetricsFunnelProps {
  rows: readonly FunnelBarRow[];
  /** 첫 단계 이름 — 나머지 단계의 비율이 무엇 대비인지 말해 준다. */
  baseLabel: string;
  refreshing?: boolean;
}

/** 순서가 있는 단계라 한 가지 색(파랑)만 쓴다. 막대 길이가 값이고, 단계별 비율은 이름 아래 글자로 읽는다. */
export function MetricsFunnel({ rows, baseLabel, refreshing = false }: MetricsFunnelProps) {
  return (
    <ul className={`flex flex-col gap-4 ${refreshing ? styles.refreshing : ''}`} aria-label="가입 퍼널">
      {rows.map((row, index) => {
        const percent = row.share === null ? null : Math.round(row.share * 100);
        const countText = row.count === null ? '기록 없음' : `${row.count.toLocaleString('ko-KR')}명`;
        const sentence = `${row.label} ${countText}${percent !== null && index > 0 ? ` (${baseLabel} 대비 ${percent}%)` : ''}`;
        return (
          <li
            key={row.key}
            title={sentence}
            aria-label={sentence}
            className="grid grid-cols-[minmax(88px,112px)_1fr_auto] items-center gap-3"
          >
            <div>
              <p className="text-[length:var(--font-size-label)] font-medium text-[var(--text-strong)]">{row.label}</p>
              <p className="text-[length:var(--font-size-micro)] text-[var(--text-muted)]">
                {index === 0 ? '기준' : percent === null ? '기록 없음' : `${baseLabel} 대비 ${percent}%`}
              </p>
            </div>
            <div className="h-5 rounded-tight bg-[var(--surface-soft)]" aria-hidden="true">
              {row.share !== null && row.count !== null && row.count > 0 && (
                <div
                  className={`h-5 rounded-r-tight ${styles.keyBlue}`}
                  style={{ width: `${Math.min(100, row.share * 100)}%`, minWidth: 4 }}
                />
              )}
            </div>
            <span className="min-w-[72px] text-right text-[length:var(--font-size-label)] font-semibold tabular-nums text-[var(--text-strong)]">
              {row.count === null ? '–' : `${row.count.toLocaleString('ko-KR')}명`}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
