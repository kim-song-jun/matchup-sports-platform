'use client';

import Link from 'next/link';
import { useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useSearchParams } from 'next/navigation';
import { AppBackLink } from '@/components/v1-ui/app-back-link';
import { ChevronLeftIcon, ChevronRightIcon } from '@/components/v1-ui/icons';
import { PageSkeleton } from '@/components/v1-ui/page-skeleton';
import { EmptyState, ErrorState } from '@/components/v1-ui/primitives';
import {
  toCompetitionEntryRows,
  type TeamCompetitionEntryRow,
} from '@/components/teams/team-competition-entries-section';
import { useParticipationPreview } from '@/components/teams/team-detail-profile';
import { TeamGameKindBadge } from '@/components/teams/team-game-kind-badge';
import { useV1TeamCompetitionEntries, useV1TeamDetail, useV1TournamentPlayers } from '@/hooks/use-v1-api';
import { useV1TeamGameRosters, type V1TeamRosterMatrixGame } from '@/hooks/use-v1-game-roster';
import { V1ApiError } from '@/lib/api-client';
import { formatKstMonthDaySlash, formatKstTime } from '@/lib/date-utils';
import { extractErrorMessage } from '@/lib/error-message';
import { registrationRosterPath } from '@/lib/game-roster-routes';
import styles from './team-competition-entry.module.css';

type TabKey = 'roster' | 'games' | 'info';

const TABS: readonly { key: TabKey; label: string }[] = [
  { key: 'roster', label: '참가 명단' },
  { key: 'games', label: '경기별 출전' },
  { key: 'info', label: '신청 정보' },
];

function parseTab(value: string | null): TabKey {
  return TABS.some((tab) => tab.key === value) ? (value as TabKey) : 'roster';
}

/**
 * 대회·리그 관리의 대회 화면 — 신청 하나의 참가 명단·경기별 출전·신청 정보를 탭으로 본다.
 * 여기서는 보고 길을 열어 줄 뿐이고, 고치는 일은 기존 화면이 한다: 참가 명단은 명단 화면,
 * 경기마다 빠질 선수는 선수별 출전·결장 기간 화면(이 대회 경기만 걸러서), 결제·취소는 내 참가 신청 화면.
 * 탭은 주소(`?tab=`)에 남겨 둬서, 고치러 갔다 돌아와도 보던 탭으로 온다.
 */
export function TeamCompetitionEntryClient({ teamId, registrationId }: { teamId: string; registrationId: string }) {
  const entries = useV1TeamCompetitionEntries(teamId);
  const team = useV1TeamDetail(teamId);
  const searchParams = useSearchParams();
  const [tab, setTab] = useState<TabKey>(() => parseTab(searchParams.get('tab')));
  const baseId = useId();
  const tabRefs = useRef(new Map<TabKey, HTMLButtonElement>());
  const rows = useMemo(() => (entries.data ? toCompetitionEntryRows(entries.data) : []), [entries.data]);
  const row = rows.find((candidate) => candidate.key === registrationId);
  const entry = entries.data?.items.find((candidate) => candidate.registrationId === registrationId);

  const listHref = `/teams/${encodeURIComponent(teamId)}/competition-entries`;
  const pageHeader = (
    <div className="tm-desktop-page-head tm-show-desktop">
      <AppBackLink className="tm-desktop-back" fallbackHref={listHref}>
        <ChevronLeftIcon size={22} strokeWidth={2.2} aria-hidden="true" />
      </AppBackLink>
      <h1 className="tm-text-heading" style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
        {team.data?.name ? `${team.data.name} · ` : ''}{row?.title ?? '대회·리그 관리'}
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
  if (row === undefined || entry === undefined) {
    return (
      <>
        {pageHeader}
        <div className={styles.body}>
          <EmptyState title="찾을 수 없는 신청이에요" sub="취소됐거나 우리 팀의 신청이 아니에요. 목록에서 다시 골라 주세요." />
          <Link className="tm-btn tm-btn-md tm-btn-neutral tm-btn-block" href={listHref}>대회·리그 관리로</Link>
        </div>
      </>
    );
  }

  function select(next: TabKey) {
    setTab(next);
    // 주소만 바꾼다(라우터 이동 없음) — 고치러 갔다 돌아오면 이 탭으로 온다.
    const url = new URL(window.location.href);
    url.searchParams.set('tab', next);
    window.history.replaceState(window.history.state, '', url);
  }

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    event.preventDefault();
    const next = TABS[(index + (event.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length];
    select(next.key);
    tabRefs.current.get(next.key)?.focus();
  }

  return (
    <>
      {pageHeader}
      <div className={styles.body}>
        <div className={styles.context}>
          <div className={styles.contextTitle}>
            <TeamGameKindBadge kind={row.kind} />
            <span className="tm-text-label">{row.title}</span>
          </div>
          <p className="tm-text-caption" style={{ margin: 0 }}>
            <span className={`tm-badge tm-badge-sm ${row.badgeClass}`}>{row.statusLabel}</span>
            {` · 선수 ${row.playerCount}명 · ${row.rosterNote}`}
          </p>
        </div>
        <div className={styles.tabs} role="tablist" aria-label="대회·리그 관리 메뉴">
          {TABS.map((item, index) => (
            <button
              key={item.key}
              ref={(node) => {
                if (node) tabRefs.current.set(item.key, node);
                else tabRefs.current.delete(item.key);
              }}
              type="button"
              role="tab"
              id={`${baseId}-${item.key}`}
              aria-controls={`${baseId}-panel`}
              aria-selected={tab === item.key}
              tabIndex={tab === item.key ? 0 : -1}
              onClick={() => select(item.key)}
              onKeyDown={(event) => onKeyDown(event, index)}
            >
              {item.label}
            </button>
          ))}
        </div>
        <div className={styles.panel} role="tabpanel" id={`${baseId}-panel`} aria-labelledby={`${baseId}-${tab}`}>
          {tab === 'roster' ? (
            <RosterPanel competitionId={entry.competitionId} registrationId={registrationId} row={row} />
          ) : tab === 'games' ? (
            <GamesPanel teamId={teamId} competitionId={entry.competitionId} canManage={entries.data.viewerCanManageRoster} />
          ) : (
            <InfoPanel competitionId={entry.competitionId} row={row} />
          )}
        </div>
      </div>
    </>
  );
}

/** 참가 명단 — 등번호 + 이름. 고칠 수 있을 때만 [참가 명단 수정]이 보인다(팀장·매니저, 마감 전). */
function RosterPanel({ competitionId, registrationId, row }: { competitionId: string; registrationId: string; row: TeamCompetitionEntryRow }) {
  const players = useV1TournamentPlayers(competitionId, registrationId);
  const active = useMemo(() => (players.data?.players ?? []).filter((player) => player.removedAt === null), [players.data]);
  const { listId, shown, toggle } = useParticipationPreview(active);
  if (players.isError) {
    return (
      <ErrorState
        title="참가 명단을 불러오지 못했어요"
        message={extractErrorMessage(players.error, '잠시 후 다시 시도해 주세요.')}
        onRetry={() => void players.refetch()}
      />
    );
  }
  if (players.data === undefined) return <PageSkeleton variant="list" />;
  return (
    <>
      {active.length === 0 ? (
        <EmptyState title="등록된 선수가 없어요" sub={row.canEdit ? '[참가 명단 수정]에서 선수를 추가해 주세요.' : '팀장·매니저가 참가 명단을 등록해요.'} />
      ) : (
        <>
          <div className="tm-card" style={{ overflow: 'hidden', padding: 0 }}>
            <ul id={listId} className={styles.list} aria-label="참가 선수">
              {shown.map((player) => (
                <li key={player.id} className={styles.playerRow}>
                  <span className={styles.jersey} aria-label={player.jerseyNumber === null ? '등번호 없음' : `등번호 ${player.jerseyNumber}`}>
                    {player.jerseyNumber === null ? '-' : player.jerseyNumber}
                  </span>
                  <span className="tm-text-label" style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                    {player.displayName ?? player.nickname ?? player.realName ?? '선수'}
                  </span>
                </li>
              ))}
            </ul>
          </div>
          {toggle}
        </>
      )}
      {row.canEdit ? (
        <Link className="tm-btn tm-btn-md tm-btn-primary tm-btn-block" href={row.rosterHref}>참가 명단 수정</Link>
      ) : null}
    </>
  );
}

/** 이 대회·리그의 시작 전 경기마다 출전 현황. 고치는 화면은 선수별 출전·결장 기간을 이 대회 경기만 걸러서 연다. */
function GamesPanel({ teamId, competitionId, canManage }: { teamId: string; competitionId: string; canManage: boolean }) {
  const matrix = useV1TeamGameRosters(teamId, { enabled: canManage });
  const games = useMemo(() => (matrix.data?.games ?? []).filter((game) => game.competitionId === competitionId), [matrix.data, competitionId]);
  if (!canManage) {
    return <EmptyState title="팀장·매니저만 볼 수 있어요" sub="경기마다 빠질 선수는 팀장·매니저가 정해요. 빠져야 하면 팀장에게 알려 주세요." />;
  }
  if (matrix.isError) {
    return (
      <ErrorState
        title="경기 출전을 불러오지 못했어요"
        message={extractErrorMessage(matrix.error, '잠시 후 다시 시도해 주세요.')}
        onRetry={() => void matrix.refetch()}
      />
    );
  }
  if (matrix.data === undefined) return <PageSkeleton variant="list" />;
  if (games.length === 0) {
    return <EmptyState title="아직 경기가 없어요" sub="참가가 확정되고 대진이 나오면 여기서 경기마다 출전을 조정할 수 있어요." />;
  }
  const href = `/teams/${encodeURIComponent(teamId)}/game-rosters?competition=${encodeURIComponent(competitionId)}`;
  return (
    <>
      <p className="tm-text-caption" style={{ margin: 0 }}>{`시작 전 경기 ${games.length}개`}</p>
      <div className="tm-card" style={{ overflow: 'hidden', padding: 0 }}>
        <ul className={styles.list} aria-label="시작 전 경기">
          {games.map((game) => (
            <li key={game.gameId}>
              <Link className={`${styles.gameRow} tm-pressable`} href={href}>
                <span className={styles.gameText}>
                  <span className="tm-text-label">{gameTitle(game)}</span>
                  <span className="tm-text-caption">{gameSummary(game)}</span>
                </span>
                <span className="tm-btn tm-btn-sm tm-btn-outline" aria-hidden="true">{game.editable ? '출전 조정' : '출전 보기'}</span>
                <ChevronRightIcon size={18} stroke="var(--text-caption)" strokeWidth={2} aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
      </div>
      <p className="tm-text-caption" style={{ margin: 0 }}>결장 기간은 대회·리그 관리 맨 위에서 바꿔요.</p>
    </>
  );
}

function gameTitle(game: V1TeamRosterMatrixGame): string {
  const day = formatKstMonthDaySlash(game.scheduledAt) ?? '날짜 미정';
  const time = game.scheduledAt === null ? '' : ` ${formatKstTime(game.scheduledAt)}`;
  return `${day}${time} · ${game.opponentName ?? '상대 미정'}`;
}

function gameSummary(game: V1TeamRosterMatrixGame): string {
  const summary = game.summary;
  if (summary === null) return '명단 확정 전';
  return [
    `출전 ${summary.participating}`,
    summary.excluded > 0 ? `빠짐 ${summary.excluded}` : null,
    summary.unavailable > 0 ? `결장 ${summary.unavailable}` : null,
    summary.suspended > 0 ? `출전정지 ${summary.suspended}` : null,
  ].filter((part): part is string => part !== null).join(' · ');
}

/** 신청 정보 — 신청 목록 응답에 있는 사실만 보이고, 결제·취소 요청은 내 참가 신청 화면이 맡는다. */
function InfoPanel({ competitionId, row }: { competitionId: string; row: TeamCompetitionEntryRow }) {
  const facts: { label: string; value: string }[] = [
    { label: '상태', value: row.statusLabel },
    ...(row.dateLabel ? [{ label: '일정', value: row.dateLabel }] : []),
    ...(row.venue ? [{ label: '장소', value: row.venue }] : []),
    { label: '참가 명단', value: `선수 ${row.playerCount}명 · ${row.rosterNote}` },
  ];
  return (
    <>
      <div className="tm-card" style={{ overflow: 'hidden', padding: 0 }}>
        {facts.map((fact) => (
          <div key={fact.label} className={`${styles.fact} tm-text-label`}>
            <span className="tm-text-caption">{fact.label}</span>
            <span className={styles.factValue}>{fact.value}</span>
          </div>
        ))}
      </div>
      <Link className="tm-btn tm-btn-md tm-btn-neutral tm-btn-block" href={registrationRosterPath(competitionId, null)}>신청 상세 보기</Link>
      <Link className="tm-btn tm-btn-md tm-btn-outline tm-btn-block" href={row.href}>{row.kind === 'LEAGUE' ? '리그 상세 보기' : '대회 상세 보기'}</Link>
    </>
  );
}
