'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { bracketConnectionPath } from '@/lib/tournament-bracket-graph';
import { SCOREBOARD_LAYOUT } from './scoreboard-constants';
import { bracketPageEdges, type BracketMatch, type RightPanelPage } from './scoreboard-model';
import styles from './scoreboard.module.css';

type BracketPage = Extract<RightPanelPage, { kind: 'bracket' }>;

interface ConnectorPath {
  id: string;
  d: string;
  decided: boolean;
}

function BracketCard({ match }: { match: BracketMatch }) {
  const side = (which: 'home' | 'away') => (
    <div className={styles.cCardSide} data-side={which} data-winner={match.winner === which ? 'true' : undefined}>
      <span className={styles.cCardName} data-tbd={match[which] === 'TBD' ? 'true' : undefined}>
        {match[which]}
      </span>
      {match.score === null ? null : (
        <span className={styles.cCardScore} data-sb-card-score>
          {match.score[which]}
        </span>
      )}
    </div>
  );
  return (
    <li className={styles.cCard} data-fixture-id={match.fixtureId} data-state={match.state}>
      {side('home')}
      {side('away')}
      {match.penalties === null ? null : (
        <span className={styles.cCardPenalty}>{`(${match.penalties.home} : ${match.penalties.away})`}</span>
      )}
      {match.state === 'live' ? (
        <span className={styles.cCardLiveDot} role="img" aria-label="진행 중" />
      ) : null}
    </li>
  );
}

/** 결선 조 하나가 한 칸 — 칸 안은 경기 번호 순 두 줄 카드. 승자는 굵게, 라운드 간 연결선 포함. */
export function BracketPanel({ page }: { page: BracketPage }) {
  const roomy = page.columns.every((column) => column.matches.length <= SCOREBOARD_LAYOUT.bracketRoomyMatches);
  const edges = useMemo(() => bracketPageEdges(page.columns), [page.columns]);
  const containerRef = useRef<HTMLDivElement>(null);
  const [paths, setPaths] = useState<ConnectorPath[]>([]);

  useEffect(() => {
    const element = containerRef.current;
    if (!element || edges.length === 0) {
      setPaths([]);
      return;
    }

    const measure = () => {
      const bounds = element.getBoundingClientRect();
      if (bounds.width <= 0 || bounds.height <= 0) {
        setPaths([]);
        return;
      }

      const cards = new Map<string, HTMLElement>();
      element.querySelectorAll<HTMLElement>('[data-fixture-id]').forEach((card) => {
        const id = card.dataset.fixtureId;
        if (id) cards.set(id, card);
      });

      const next: ConnectorPath[] = [];
      for (const edge of edges) {
        const sourceEl = cards.get(edge.sourceFixtureId);
        const targetEl = cards.get(edge.targetFixtureId);
        if (!sourceEl || !targetEl) continue;

        const targetRowEl = targetEl.querySelector<HTMLElement>(`[data-side="${edge.side}"]`) ?? targetEl;
        const sourceRect = sourceEl.getBoundingClientRect();
        const targetCardRect = targetEl.getBoundingClientRect();
        const targetRowRect = targetRowEl.getBoundingClientRect();

        if (sourceRect.width <= 0 || targetCardRect.width <= 0 || targetCardRect.left <= sourceRect.right) {
          continue;
        }

        const start = {
          x: sourceRect.right - bounds.left,
          y: sourceRect.top + sourceRect.height / 2 - bounds.top,
        };
        const end = {
          x: targetCardRect.left - bounds.left,
          y: targetRowRect.top + targetRowRect.height / 2 - bounds.top,
        };
        next.push({ id: edge.id, d: bracketConnectionPath(start, end), decided: edge.decided });
      }
      setPaths(next);
    };

    measure();
    const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(measure) : 0;
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    if (observer) {
      observer.observe(element);
      element.querySelectorAll('[data-fixture-id]').forEach((card) => observer.observe(card));
    }
    window.addEventListener('resize', measure);

    return () => {
      if (typeof cancelAnimationFrame === 'function' && raf) cancelAnimationFrame(raf);
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [edges]);

  return (
    <div
      ref={containerRef}
      className={styles.cBracket}
      data-cols={page.columns.length}
      data-density={roomy ? 'roomy' : 'dense'}
      data-connector-count={edges.length}
    >
      {paths.length > 0 ? (
        <svg className={styles.cBracketLines} aria-hidden="true">
          {paths.map((connector) => (
            <path
              key={connector.id}
              d={connector.d}
              className={styles.cBracketLine}
              data-decided={connector.decided ? 'true' : undefined}
            />
          ))}
        </svg>
      ) : null}
      {page.columns.map((column) => (
        <section key={column.groupId} className={styles.cBracketCol}>
          <h3 className={styles.cBracketTitle}>{column.title}</h3>
          <ul className={styles.cBracketList}>
            {column.matches.map((match) => (
              <BracketCard key={match.fixtureId} match={match} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
