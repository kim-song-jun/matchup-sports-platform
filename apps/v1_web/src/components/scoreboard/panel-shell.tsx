import type { ReactNode } from 'react';
import styles from './scoreboard.module.css';

export interface PanelPager {
  titles: readonly string[];
  activeIndex: number;
  /** 지금 쪽에서 15초 중 얼마나 지났나, 0~1 */
  progress?: number;
}

/** C 오른쪽 판의 겉틀 — 쪽 제목, 쪽이 여럿일 때만 머리 오른쪽에 다음 화면 배지. 순위·대진·그날 경기 쪽이 같은 머리를 쓴다. */
export function PanelShell({
  title,
  sub,
  pager,
  children,
}: {
  title: string;
  sub: string | null;
  pager: PanelPager | null;
  children: ReactNode;
}) {
  const nextTitle =
    pager !== null && pager.titles.length > 1
      ? pager.titles[(pager.activeIndex + 1) % pager.titles.length]
      : null;

  return (
    <section className={styles.cPanel} aria-label={title} data-sb-right>
      <div className={styles.cPanelHead}>
        <div className={styles.cPanelTitleGroup}>
          <h2 className={styles.cPanelTitle}>{title}</h2>
          {sub === null ? null : <span className={styles.cPanelSub}>{sub}</span>}
        </div>
      </div>
      {pager !== null && nextTitle !== null ? (
        <p className={styles.cHeadNext} data-testid="c-rot-next">
          {`${pager.activeIndex + 1} / ${pager.titles.length} · 다음: ${nextTitle}`}
        </p>
      ) : null}
      <div className={styles.cPanelBody}>{children}</div>
    </section>
  );
}
