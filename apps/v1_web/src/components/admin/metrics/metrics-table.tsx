import type { ReactNode } from 'react';

export interface MetricsTableColumn<Row> {
  key: string;
  header: string;
  numeric?: boolean;
  render: (row: Row) => ReactNode;
}

interface MetricsTableProps<Row> {
  caption: string;
  columns: readonly MetricsTableColumn<Row>[];
  rows: readonly Row[];
  getKey: (row: Row) => string;
  /** 줄이 많은 표(일별 90줄)가 카드를 밀어내지 않게 높이를 제한한다. */
  scrollable?: boolean;
}

/** 기록 없음('–')은 눈으로는 대시, 스크린리더에는 "기록 없음"으로 읽힌다. 숫자 0 과 섞이지 않는다. */
export function TableValue({ text }: { text: string }) {
  if (text !== '–') return <>{text}</>;
  return (
    <>
      <span aria-hidden="true">–</span>
      <span className="sr-only">기록 없음</span>
    </>
  );
}

export function MetricsTable<Row>({ caption, columns, rows, getKey, scrollable = false }: MetricsTableProps<Row>) {
  return (
    <div
      role="region"
      aria-label={caption}
      tabIndex={0}
      className={`${scrollable ? 'max-h-80' : ''} overflow-auto rounded-chip focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--blue500)]`}
    >
      <table className="w-full border-collapse text-[length:var(--font-size-label)]">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-[var(--border)]">
            {columns.map((column) => (
              <th
                key={column.key}
                scope="col"
                className={`sticky top-0 whitespace-nowrap bg-[var(--card-surface)] px-3 py-2 text-[length:var(--font-size-caption)] font-medium text-[var(--text-muted)] ${column.numeric ? 'text-right' : 'text-left'}`}
              >
                {column.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={getKey(row)} className="border-b border-[var(--list-row-border)] last:border-b-0">
              {columns.map((column) => (
                <td
                  key={column.key}
                  className={`whitespace-nowrap px-3 py-2 text-[var(--text-strong)] ${column.numeric ? 'text-right tabular-nums' : 'text-left'}`}
                >
                  {column.render(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
