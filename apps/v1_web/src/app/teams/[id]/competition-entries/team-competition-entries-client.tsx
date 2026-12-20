'use client';

import { useMemo } from 'react';
import { AppBackLink } from '@/components/v1-ui/app-back-link';
import { ChevronLeftIcon } from '@/components/v1-ui/icons';
import { PageSkeleton } from '@/components/v1-ui/page-skeleton';
import { EmptyState, ErrorState } from '@/components/v1-ui/primitives';
import { TeamCompetitionEntryList, toCompetitionEntryRows } from '@/components/teams/team-competition-entries-section';
import { useV1TeamCompetitionEntries, useV1TeamDetail } from '@/hooks/use-v1-api';
import { V1ApiError } from '@/lib/api-client';
import { extractErrorMessage } from '@/lib/error-message';
import styles from './team-competition-entries.module.css';

/**
 * 참가 선수 관리(팀 관리 시트 "경기" 묶음) — 우리 팀이 신청한 대회·리그를 한곳에 모아 보고,
 * 줄마다 참가 선수 명단 화면으로 바로 간다. 명단을 고칠 수 있으면(팀장·매니저, 마감 전) [참가 선수 관리],
 * 아니면 [참가 선수 보기]다. 경기마다 빠질 선수를 정하는 "경기 명단 관리"와는 다른 화면이다.
 */
export function TeamCompetitionEntriesClient({ teamId }: { teamId: string }) {
  const entries = useV1TeamCompetitionEntries(teamId);
  const team = useV1TeamDetail(teamId);
  // 끝난 줄을 회색으로 가르는 기준 시각 — 응답이 바뀔 때만 다시 계산한다.
  const rows = useMemo(() => (entries.data ? toCompetitionEntryRows(entries.data) : []), [entries.data]);

  const pageHeader = (
    <div className="tm-desktop-page-head tm-show-desktop">
      <AppBackLink className="tm-desktop-back" fallbackHref={`/teams/${encodeURIComponent(teamId)}`}>
        <ChevronLeftIcon size={22} strokeWidth={2.2} aria-hidden="true" />
      </AppBackLink>
      <h1 className="tm-text-heading" style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
        {team.data?.name ? `${team.data.name} · ` : ''}참가 선수 관리
      </h1>
    </div>
  );

  if (entries.isError) {
    const forbidden = entries.error instanceof V1ApiError && entries.error.statusCode === 403;
    return (
      <>
        {pageHeader}
        <div className={styles.body}>
          <ErrorState
            title={forbidden ? '팀원만 볼 수 있어요' : '참가 중인 대회·리그를 불러오지 못했어요'}
            message={extractErrorMessage(entries.error, '잠시 후 다시 시도해 주세요.')}
            onRetry={forbidden ? undefined : () => void entries.refetch()}
          />
        </div>
      </>
    );
  }
  if (entries.data === undefined) return <>{pageHeader}<PageSkeleton variant="detail" /></>;

  const activeCount = rows.filter((row) => !row.ended).length;
  return (
    <>
      {pageHeader}
      <div className={styles.body}>
        {rows.length === 0 ? (
          <EmptyState
            title="신청한 대회·리그가 없어요"
            sub="대회나 정규 리그에 참가 신청하면 여기서 참가 선수 명단을 관리할 수 있어요."
          />
        ) : (
          <>
            <p className="tm-text-caption" style={{ margin: 0 }}>
              {`진행·예정 ${activeCount}개${rows.length > activeCount ? ` · 종료 ${rows.length - activeCount}개` : ''} · 줄 오른쪽 버튼으로 참가 선수 명단을 열어요`}
            </p>
            <TeamCompetitionEntryList rows={rows} />
          </>
        )}
      </div>
    </>
  );
}
