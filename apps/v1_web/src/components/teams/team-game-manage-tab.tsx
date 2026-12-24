'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { Button } from '@/components/v1-ui/button';
import { AlertBanner, EmptyState, ErrorState } from '@/components/v1-ui/primitives';
import { useV1MyTeamMatchesInfinite, useV1TeamCompetitionEntries, useV1TeamUpcomingGames } from '@/hooks/use-v1-api';
import { extractErrorMessage } from '@/lib/error-message';
import {
  groupGameManageRows,
  toCompetitionManageRows,
  toMatchManageRows,
  type GameManageKind,
  type GameManageRow,
} from './team-game-manage';
import { TeamParticipationSkeleton } from './team-participation-skeleton';
import styles from './team-game-list.module.css';

const PAST_PREVIEW = 3;
/** 지난 매치는 오래된 것까지 끌어오지 않는다 — 두 달 안의 매치만 불러온다. */
const LOOKBACK_MS = 60 * 24 * 60 * 60 * 1000;
const KINDS: readonly GameManageKind[] = ['대회', '리그', '매치'];

/**
 * 팀 상세의 경기 관리 탭(2026-12-24 사용자 확정) — 팀장·매니저에게만 보인다. ⋯ 시트에 있던 대회·리그 관리와 매치 관리를
 * 한 목록으로 합치고, 종류는 필터로 가른다. 매치를 새로 만드는 입구는 일정 달력의 [+ 만들기]에 그대로 있다.
 */
export function TeamGameManageTab({ teamId }: { teamId: string }) {
  const entries = useV1TeamCompetitionEntries(teamId);
  // 끝난 지 오래된 매치는 목록 첫 쪽을 채우지 않게 서버가 거른다(오래된 순 목록이라서).
  const [from] = useState(() => new Date(Date.now() - LOOKBACK_MS).toISOString());
  const matches = useV1MyTeamMatchesInfinite('all', { teamId, kind: 'friendly', from });
  const games = useV1TeamUpcomingGames(teamId);
  const [picked, setPicked] = useState<GameManageKind | null>(null);
  const [showAllPast, setShowAllPast] = useState(false);

  const rows = useMemo(() => {
    const now = new Date();
    return [
      ...(entries.data ? toCompetitionManageRows(teamId, entries.data, now) : []),
      ...toMatchManageRows({
        matches: matches.data?.pages.flatMap((page) => page.items) ?? [],
        upcomingGames: games.data?.items ?? [],
        now,
      }),
    ];
  }, [teamId, entries.data, matches.data, games.data]);

  if (entries.isPending || matches.isPending) return <TeamParticipationSkeleton label="경기 불러오는 중" />;
  const entriesFailed = entries.data === undefined;
  const matchesFailed = matches.data === undefined;
  if (entriesFailed && matchesFailed) {
    return (
      <ErrorState
        title="경기를 불러오지 못했어요"
        message={extractErrorMessage(entries.error, '잠시 후 다시 시도해 주세요.')}
        onRetry={() => void Promise.all([entries.refetch(), matches.refetch()])}
      />
    );
  }

  const kinds = KINDS.filter((kind) => rows.some((row) => row.kind === kind));
  const kind = picked !== null && kinds.includes(picked) ? picked : null;
  const grouped = groupGameManageRows(kind ? rows.filter((row) => row.kind === kind) : rows);
  const pastTitle = `지난 ${kind ?? '경기'}`;
  const pastShown = showAllPast ? grouped.past : grouped.past.slice(0, PAST_PREVIEW);

  return (
    <div className={styles.panel}>
      <p className={`${styles.caption} tm-text-caption`}>팀장·매니저에게만 보이는 탭이에요.</p>
      {entriesFailed ? <LoadNotice message="대회·리그를 불러오지 못했어요." onRetry={() => void entries.refetch()} /> : null}
      {matchesFailed ? <LoadNotice message="매치를 불러오지 못했어요." onRetry={() => void matches.refetch()} /> : null}
      {games.isError && !matchesFailed ? (
        <LoadNotice
          message="참석 명단 상태를 불러오지 못했어요. 명단을 안 낸 매치도 '명단 확인'으로 보일 수 있어요."
          onRetry={() => void games.refetch()}
        />
      ) : null}
      {kinds.length > 1 ? (
        <div className={styles.filters} role="group" aria-label="경기 종류 필터">
          {[null, ...kinds].map((option) => (
            <button
              key={option ?? 'all'}
              type="button"
              className={`tm-chip${option === kind ? ' tm-chip-active' : ''}`}
              aria-pressed={option === kind}
              onClick={() => setPicked(option)}
            >
              {option ?? '전체'}
            </button>
          ))}
        </div>
      ) : null}
      {rows.length === 0 && !entriesFailed && !matchesFailed && !matches.hasNextPage ? (
        <EmptyState
          title="관리할 경기가 없어요"
          sub="대회·리그에 참가 신청하거나 친선 매치를 열면 여기서 명단과 결과를 관리할 수 있어요."
        />
      ) : null}
      <GameSection title="처리할 일" count={grouped.todo.length} rows={grouped.todo} />
      <GameSection title="진행·예정" count={grouped.active.length} rows={grouped.active} />
      <GameSection title={pastTitle} count={grouped.past.length} rows={pastShown} past>
        {grouped.past.length > PAST_PREVIEW ? (
          <Button variant="neutral" size="md" block aria-expanded={showAllPast} onClick={() => setShowAllPast((value) => !value)}>
            {showAllPast ? '접기' : `${pastTitle} 더 보기 (+${grouped.past.length - PAST_PREVIEW})`}
          </Button>
        ) : null}
      </GameSection>
      {matches.hasNextPage && (kind === null || kind === '매치') ? (
        <Button variant="outline" size="md" block loading={matches.isFetchingNextPage} onClick={() => void matches.fetchNextPage()}>
          매치 더 불러오기
        </Button>
      ) : null}
    </div>
  );
}

function LoadNotice({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className={styles.notice}>
      <AlertBanner tone="warning" message={message} />
      <Button variant="outline" size="sm" onClick={onRetry}>다시 시도</Button>
    </div>
  );
}

function GameSection({ title, count, rows, past = false, children }: {
  title: string; count: number; rows: readonly GameManageRow[]; past?: boolean; children?: React.ReactNode;
}) {
  if (count === 0) return null;
  return (
    <section className={styles.section} aria-label={title}>
      <h2 className={`${styles.sectionHead} tm-text-label`}>
        {title}
        <span className="tm-text-caption">{count}</span>
      </h2>
      <ul className={styles.list}>
        {rows.map((row) => (
          <li key={row.key} className={`${styles.row} ${styles.rowTight}${past ? ` ${styles.rowPast}` : ''}`}>
            <Link className={styles.rowLink} href={row.href}>
              <span className={`${styles.rowOneLine} tm-text-label`}>
                <span className={styles.rowName}>{row.title}</span>
                {row.status ? <span className={`tm-badge tm-badge-sm ${row.status.badgeClass}`}>{row.status.label}</span> : null}
              </span>
              <span className="tm-text-caption">{row.dateLabel}</span>
              <span className="tm-text-caption">{row.note}</span>
            </Link>
            <Link className={`tm-btn tm-btn-sm tm-btn-outline ${styles.rowAction}`} href={row.action.href} aria-label={`${row.title} ${row.action.label}`}>
              {row.action.label}
            </Link>
          </li>
        ))}
      </ul>
      {children}
    </section>
  );
}
