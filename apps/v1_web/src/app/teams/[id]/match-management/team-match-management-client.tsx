'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { AppBackLink } from '@/components/v1-ui/app-back-link';
import { Button } from '@/components/v1-ui/button';
import { ChevronLeftIcon } from '@/components/v1-ui/icons';
import { PageSkeleton } from '@/components/v1-ui/page-skeleton';
import { AlertBanner, EmptyState, ErrorState } from '@/components/v1-ui/primitives';
import {
  groupMatchManagementRows,
  toMatchManagementRows,
  type MatchManagementRow,
  type MatchManagementSection,
} from '@/components/teams/team-match-management';
import { useV1MyTeamMatchesInfinite, useV1TeamDetail, useV1TeamUpcomingGames } from '@/hooks/use-v1-api';
import { formatTournamentDateTimeShort } from '@/lib/date-utils';
import { extractErrorMessage } from '@/lib/error-message';
import { isTeamOperatorRole } from '@/lib/team-role';
import styles from './team-match-management.module.css';

const PAST_PREVIEW = 3;
/** 지난 매치는 오래된 것까지 끌어오지 않는다 — 두 달 안의 매치만 불러온다. */
const LOOKBACK_MS = 60 * 24 * 60 * 60 * 1000;

const SECTION_TITLE: Record<MatchManagementSection, string> = { todo: '처리할 일', upcoming: '예정', past: '지난 매치' };

/**
 * 매치 관리(팀 관리 시트 "경기" 묶음) — 대회·리그를 뺀 친선 매치를 처리할 일 / 예정 / 지난 매치로 보여 주고,
 * 줄마다 다음 행동 하나(신청 확인·참석 명단·결과 보내기)를 둔다. 매치를 새로 만드는 입구는 일정 달력의 [+ 만들기]에 그대로 있다.
 */
export function TeamMatchManagementClient({ teamId }: { teamId: string }) {
  const team = useV1TeamDetail(teamId);
  const canManage = isTeamOperatorRole(team.data?.viewer.role);
  // 끝난 지 오래된 매치는 목록 첫 쪽을 채우지 않게 서버가 거른다(오래된 순 목록이라서).
  const [from] = useState(() => new Date(Date.now() - LOOKBACK_MS).toISOString());
  const matches = useV1MyTeamMatchesInfinite('all', { teamId, kind: 'friendly', from, enabled: canManage });
  const games = useV1TeamUpcomingGames(teamId, { enabled: canManage });
  const [showAllPast, setShowAllPast] = useState(false);

  const grouped = useMemo(() => {
    const items = matches.data?.pages.flatMap((page) => page.items) ?? [];
    return groupMatchManagementRows(toMatchManagementRows({ matches: items, upcomingGames: games.data?.items ?? [], now: new Date() }));
  }, [matches.data, games.data]);

  const pageHeader = (
    <div className="tm-desktop-page-head tm-show-desktop">
      <AppBackLink className="tm-desktop-back" fallbackHref={`/teams/${encodeURIComponent(teamId)}`}>
        <ChevronLeftIcon size={22} strokeWidth={2.2} aria-hidden="true" />
      </AppBackLink>
      <h1 className="tm-text-heading" style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
        {team.data?.name ? `${team.data.name} · ` : ''}매치 관리
      </h1>
    </div>
  );

  if (team.isError) {
    return (
      <>
        {pageHeader}
        <div className={styles.body}>
          <ErrorState title="팀 정보를 불러오지 못했어요" message={extractErrorMessage(team.error, '잠시 후 다시 시도해 주세요.')} onRetry={() => void team.refetch()} />
        </div>
      </>
    );
  }
  if (team.data === undefined) return <>{pageHeader}<PageSkeleton variant="list" /></>;
  if (!canManage) {
    return (
      <>
        {pageHeader}
        <div className={styles.body}>
          <ErrorState title="팀장·매니저만 볼 수 있어요" message="친선 매치의 신청·명단·결과는 팀장·매니저가 처리해요." />
        </div>
      </>
    );
  }
  if (matches.isError) {
    return (
      <>
        {pageHeader}
        <div className={styles.body}>
          <ErrorState title="매치를 불러오지 못했어요" message={extractErrorMessage(matches.error, '잠시 후 다시 시도해 주세요.')} onRetry={() => void matches.refetch()} />
        </div>
      </>
    );
  }
  if (matches.data === undefined) return <>{pageHeader}<PageSkeleton variant="list" /></>;

  const total = grouped.todo.length + grouped.upcoming.length + grouped.past.length;
  const pastShown = showAllPast ? grouped.past : grouped.past.slice(0, PAST_PREVIEW);
  return (
    <>
      {pageHeader}
      <div className={styles.body}>
        {games.isError ? (
          <div className={styles.notice}>
            <AlertBanner tone="warning" message="참석 명단 상태를 불러오지 못했어요. 명단을 안 낸 매치도 '명단 확인'으로 보일 수 있어요." />
            <Button variant="outline" size="sm" onClick={() => void games.refetch()}>다시 시도</Button>
          </div>
        ) : null}
        {total === 0 ? (
          <EmptyState title="진행 중인 친선 매치가 없어요" sub="일정 탭의 [+ 만들기]에서 친선 매치를 열면 여기서 신청·명단·결과를 처리할 수 있어요." />
        ) : (
          <>
            <MatchSection section="todo" rows={grouped.todo} />
            <MatchSection section="upcoming" rows={grouped.upcoming} />
            <MatchSection section="past" rows={pastShown}>
              {grouped.past.length > PAST_PREVIEW ? (
                <Button variant="neutral" size="md" block aria-expanded={showAllPast} onClick={() => setShowAllPast((value) => !value)}>
                  {showAllPast ? '접기' : `지난 매치 더 보기 (+${grouped.past.length - PAST_PREVIEW})`}
                </Button>
              ) : null}
            </MatchSection>
            {matches.hasNextPage ? (
              <Button variant="outline" size="md" block loading={matches.isFetchingNextPage} onClick={() => void matches.fetchNextPage()}>
                매치 더 불러오기
              </Button>
            ) : null}
          </>
        )}
      </div>
    </>
  );
}

function MatchSection({ section, rows, children }: { section: MatchManagementSection; rows: MatchManagementRow[]; children?: React.ReactNode }) {
  if (rows.length === 0) return null;
  return (
    <section className={styles.section} aria-label={SECTION_TITLE[section]}>
      <h2 className={`${styles.sectionHead} tm-text-label`}>
        {SECTION_TITLE[section]}
        <span className="tm-text-caption">{rows.length}</span>
      </h2>
      <ul className={styles.list}>
        {rows.map((row) => (
          <li key={row.key} className={`${styles.row}${section === 'past' ? ` ${styles.rowPast}` : ''}`}>
            <Link className={styles.rowLink} href={row.detailHref}>
              <span className={`${styles.rowTitle} tm-text-label`}>{row.title}</span>
              <span className={styles.rowMeta}>
                <span className={`tm-badge tm-badge-sm tm-badge-${row.status.tone}`}>{row.status.label}</span>
                <span className="tm-text-caption">{formatTournamentDateTimeShort(row.startsAt) ?? '일시 미정'}</span>
              </span>
              {row.note ? <span className="tm-text-caption">{row.note}</span> : null}
            </Link>
            {row.action ? (
              <Link className="tm-btn tm-btn-sm tm-btn-outline" href={row.action.href}>{row.action.label}</Link>
            ) : null}
          </li>
        ))}
      </ul>
      {children}
    </section>
  );
}
