import type { ReactNode } from 'react';
import styles from './scoreboard.module.css';

export interface PanelPager {
  titles: readonly string[];
  activeIndex: number;
  /** 지금 쪽에서 15초 중 얼마나 지났나, 0~1 */
  progress: number;
}

function scaleX(ratio: number): string {
  return `scaleX(${Math.round(ratio * 1000) / 1000})`;
}

/** C 오른쪽 판의 겉틀 — 쪽 제목, 쪽이 여럿일 때만 알약 줄과 15초 막대. 순위·대진·그날 경기 쪽이 같은 머리를 쓴다. */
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
  return (
    <section className={styles.cPanel} aria-label={title} data-sb-right>
      <div className={styles.cPanelHead}>
        <div className={styles.cPanelTitleGroup}>
          <h2 className={styles.cPanelTitle}>{title}</h2>
          {sub === null ? null : <span className={styles.cPanelSub}>{sub}</span>}
        </div>
      </div>
      {pager === null ? null : (
        <>
          <div className={styles.cRot} data-testid="c-rot" aria-hidden="true">
            {pager.titles.map((name, index) => (
              <span key={`${index}-${name}`} className={styles.cRotPill} data-active={index === pager.activeIndex}>
                {name}
              </span>
            ))}
          </div>
          <div className={styles.cTimer} aria-hidden="true">
            <span key={pager.activeIndex} className={styles.cTimerFill} data-sb-timer style={{ transform: scaleX(pager.progress) }} />
          </div>
        </>
      )}
      <div className={styles.cPanelBody}>{children}</div>
    </section>
  );
}
