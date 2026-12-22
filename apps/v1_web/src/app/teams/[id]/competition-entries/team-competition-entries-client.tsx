'use client';

import Link from 'next/link';
import { useMemo } from 'react';
import { Ban } from 'lucide-react';
import { AppBackLink } from '@/components/v1-ui/app-back-link';
import { ChevronLeftIcon } from '@/components/v1-ui/icons';
import { PageSkeleton } from '@/components/v1-ui/page-skeleton';
import { EmptyState, ErrorState } from '@/components/v1-ui/primitives';
import { toCompetitionEntryRows } from '@/components/teams/team-competition-entries-section';
import { TeamParticipationList, type TeamParticipationItem } from '@/components/teams/team-detail-profile';
import { MenuRowBody } from '@/components/teams/team-manage-menu';
import { useV1TeamCompetitionEntries, useV1TeamDetail } from '@/hooks/use-v1-api';
import { useV1TeamGameRosters } from '@/hooks/use-v1-game-roster';
import { V1ApiError } from '@/lib/api-client';
import { extractErrorMessage } from '@/lib/error-message';
import styles from './team-competition-entries.module.css';

/**
 * 대회·리그 관리(팀 관리 시트 "경기" 묶음) — 우리 팀이 신청한 대회·리그를 한곳에 모아 보고,
 * 줄을 누르면 그 대회의 화면(참가 명단·경기별 출전·신청 정보 탭)으로 간다.
 * 맨 위 [결장 기간]은 팀 전체에 걸린 설정이라 대회 화면이 아니라 여기에 둔다(팀장·매니저만).
 * 친선 매치는 여기 없다 — 대회·리그가 아닌 매치는 매치 관리가 맡는다.
 */
export function TeamCompetitionEntriesClient({ teamId }: { teamId: string }) {
  const entries = useV1TeamCompetitionEntries(teamId);
  const team = useV1TeamDetail(teamId);
  const canManage = entries.data?.viewerCanManageRoster === true;
  // 결장 중인 선수 수는 덤이다 — 표를 못 받아도(403·오류) 줄은 그대로 보이고 숫자만 빠진다.
  const matrix = useV1TeamGameRosters(teamId, { enabled: canManage });
  // 끝난 줄을 회색으로 가르는 기준 시각 — 응답이 바뀔 때만 다시 계산한다.
  const rows = useMemo(() => (entries.data ? toCompetitionEntryRows(entries.data) : []), [entries.data]);

  const pageHeader = (
    <div className="tm-desktop-page-head tm-show-desktop">
      <AppBackLink className="tm-desktop-back" fallbackHref={`/teams/${encodeURIComponent(teamId)}`}>
        <ChevronLeftIcon size={22} strokeWidth={2.2} aria-hidden="true" />
      </AppBackLink>
      <h1 className="tm-text-heading" style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
        {team.data?.name ? `${team.data.name} · ` : ''}대회·리그 관리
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
  const unavailableCount = matrix.data?.players.filter((player) => player.cells.some((cell) => cell.status === 'UNAVAILABLE')).length ?? 0;
  const items: TeamParticipationItem[] = rows.map((row) => ({
    key: row.key,
    href: `/teams/${encodeURIComponent(teamId)}/competition-entries/${encodeURIComponent(row.key)}`,
    kind: row.kind,
    title: row.title,
    sub: row.dateLabel,
    status: { label: row.statusLabel, badgeClass: row.badgeClass },
    detail: `선수 ${row.playerCount}명 · ${row.rosterNote}`,
    past: row.ended,
  }));
  return (
    <>
      {pageHeader}
      <div className={styles.body}>
        {canManage ? (
          <div className="tm-team-ops-list">
            <Link className="tm-team-ops-row tm-pressable" href={`/teams/${encodeURIComponent(teamId)}/game-rosters`}>
              <MenuRowBody
                Icon={Ban}
                label="결장 기간"
                sub={unavailableCount > 0 ? `결장 중인 선수 ${unavailableCount}명 · 팀 전체 적용` : '선수별 결장 기간 · 팀 전체 적용'}
              />
            </Link>
          </div>
        ) : null}
        {rows.length === 0 ? (
          <EmptyState
            title="신청한 대회·리그가 없어요"
            sub="대회나 정규 리그에 참가 신청하면 여기서 참가 명단과 경기별 출전을 관리할 수 있어요."
          />
        ) : (
          <>
            <p className="tm-text-caption" style={{ margin: 0 }}>
              {`진행·예정 ${activeCount}개${rows.length > activeCount ? ` · 종료 ${rows.length - activeCount}개` : ''}`}
            </p>
            <TeamParticipationList items={items} />
          </>
        )}
      </div>
    </>
  );
}
