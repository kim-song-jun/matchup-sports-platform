'use client';

import Link from 'next/link';
import { useId, type ReactNode } from 'react';
import { Card, EmptyState, ErrorState } from '@/components/v1-ui/primitives';
import { extractErrorMessage } from '@/lib/error-message';
import { useTeamPlayerRecords } from '@/components/public-game-records/use-public-game-records';
import { TeamRecordFilters } from '@/components/public-game-records/team-records-content';
import type { TeamPlayerRecordRow, TeamRecordTypeFilter } from '@/components/public-game-records/types';
import { TeamParticipationSkeleton } from './team-detail-profile';

export type TeamPlayerSortKey = 'goals' | 'assists' | 'appearances';

const SORT_OPTIONS: readonly { key: TeamPlayerSortKey; label: string }[] = [
  { key: 'goals', label: '득점순' },
  { key: 'assists', label: '도움순' },
  { key: 'appearances', label: '출전순' },
];

/** 순위 기준 값 — 같은 값이면 같은 순위다. */
function primaryValue(player: TeamPlayerRecordRow, sort: TeamPlayerSortKey): number {
  return player[sort];
}

/**
 * 정렬: 기준 값이 큰 순 → (출전 순위가 아니면) 출전이 적은 순 → 이름순. 출전이 적은데 같은 기록이면
 * 경기당 기록이 더 좋은 것이라 위에 둔다(서버 기본 정렬과 같은 규칙).
 */
export function sortTeamPlayers(players: readonly TeamPlayerRecordRow[], sort: TeamPlayerSortKey): TeamPlayerRecordRow[] {
  return [...players].sort(
    (a, b) =>
      primaryValue(b, sort) - primaryValue(a, sort) ||
      (sort === 'appearances' ? 0 : a.appearances - b.appearances) ||
      (a.nickname ?? '').localeCompare(b.nickname ?? '', 'ko'),
  );
}

function statsFor(player: TeamPlayerRecordRow, sort: TeamPlayerSortKey) {
  return [
    { label: '골', value: player.goals, active: sort === 'goals' },
    { label: '도움', value: player.assists, active: sort === 'assists' },
  ];
}

/**
 * 받은 카드 — 이름 옆 작은 표시. 기록 화면의 다른 카드 표시처럼 🟨🟥 기호를 쓰고(장식), 뜻은 숨김 라벨로 읽힌다 —
 * 색·모양만으로 전하지 않는다. 카드가 없으면 아무것도 그리지 않는다.
 */
function CardBadges({ yellow, red }: { yellow: number; red: number }) {
  if (yellow <= 0 && red <= 0) return null;
  const label = [yellow > 0 ? `경고 ${yellow}장` : null, red > 0 ? `퇴장 ${red}장` : null].filter(Boolean).join(', ');
  return (
    <span className="tm-team-player-cards">
      {yellow > 0 ? <span aria-hidden="true">{`🟨${yellow}`}</span> : null}
      {red > 0 ? <span aria-hidden="true">{`🟥${red}`}</span> : null}
      <span className="sr-only">{label}</span>
    </span>
  );
}

/**
 * 팀 상세 기록 탭의 **선수 기록**(2026-12-05 사용자 확정 A안). 팀 기록과 같은 구분·시즌 필터를 쓰고,
 * 목록 위 정렬 고르기(득점순·도움순·출전순)로 순위 기준을 바꾼다. 카드는 순위 기준이 아니라 이름 옆 표시다(사용자 결정). 기록 공개에 동의하지 않은 선수는 서버가 목록에서 빼고 수만 준다.
 */
export function TeamPlayerRecordsSection({
  teamId,
  type,
  onChangeType,
  season,
  onChangeSeason,
  availableSeasons,
  sort,
  onChangeSort,
}: {
  teamId: string;
  type: TeamRecordTypeFilter;
  onChangeType: (type: TeamRecordTypeFilter) => void;
  season: string | undefined;
  onChangeSeason: (season: string | undefined) => void;
  availableSeasons: readonly string[];
  /** 정렬은 기록 탭이 들고 있는다 — 이 부분이 다시 그려져도 고른 순서가 남는다. */
  sort: TeamPlayerSortKey;
  onChangeSort: (sort: TeamPlayerSortKey) => void;
}) {
  const sortSelectId = useId();
  const { data, isPending, isError, error, refetch } = useTeamPlayerRecords(teamId, season, type === 'all' ? undefined : type);

  let body: ReactNode;
  if (isPending) {
    body = <TeamParticipationSkeleton label="선수 기록 불러오는 중" />;
  } else if (isError || !data) {
    body = <ErrorState message={extractErrorMessage(error, '선수 기록을 불러오지 못했어요.')} onRetry={() => void refetch()} />;
  } else if (data.players.length === 0) {
    body = (
      <>
        <EmptyState title="아직 선수 기록이 없어요" sub="공식 경기 결과가 확정되면 선수별 출전·골·도움이 여기에 보여요." />
        <HiddenNote count={data.hiddenPlayerCount} />
      </>
    );
  } else {
    const sorted = sortTeamPlayers(data.players, sort);
    let rank = 0;
    body = (
      <>
        <div className="tm-team-player-sort">
          <span className="tm-text-caption">{`선수 ${data.players.length}명`}</span>
          <label className="sr-only" htmlFor={sortSelectId}>정렬</label>
          <select
            id={sortSelectId}
            className="tm-input tm-input-select tm-team-player-sort-select"
            value={sort}
            onChange={(event) => onChangeSort(event.target.value as TeamPlayerSortKey)}
          >
            {SORT_OPTIONS.map((option) => (
              <option key={option.key} value={option.key}>{option.label}</option>
            ))}
          </select>
        </div>
        <Card pad={0}>
          <ul className="tm-team-player-list" aria-label="선수 순위">
            {sorted.map((player, index) => {
              const previous = sorted[index - 1];
              if (!previous || primaryValue(previous, sort) !== primaryValue(player, sort)) rank = index + 1;
              const name = player.nickname ?? '이름 없는 선수';
              // 기준 값이 0 인 선수끼리의 공동 순위는 뜻이 없어 순위 대신 '–' 를 보인다.
              const ranked = primaryValue(player, sort) > 0;
              return (
                <li key={player.userId} className="tm-team-player-row">
                  <span className={ranked && rank <= 3 ? 'tm-team-player-rank tm-team-player-rank-top' : 'tm-team-player-rank'}>{ranked ? rank : '–'}</span>
                  <div className="tm-team-player-name">
                    <span className="tm-team-player-name-line">
                      {player.profileHref ? <Link href={player.profileHref}>{name}</Link> : <strong>{name}</strong>}
                      <CardBadges yellow={player.yellowCards} red={player.redCards} />
                    </span>
                    <span className="tm-text-caption">{`${player.appearances}경기 출전`}</span>
                  </div>
                  <div className="tm-team-player-stats">
                    {statsFor(player, sort).map((stat) => (
                      <span key={stat.label} className={stat.active ? 'tm-team-player-stat tm-team-player-stat-active' : 'tm-team-player-stat'}>
                        <span className="tm-text-caption">{stat.label}</span>
                        <strong className="tab-num">{stat.value}</strong>
                      </span>
                    ))}
                  </div>
                </li>
              );
            })}
          </ul>
        </Card>
        <HiddenNote count={data.hiddenPlayerCount} />
      </>
    );
  }

  return (
    <div className="tm-team-player-records">
      <TeamRecordFilters
        activeType={type}
        onChangeType={onChangeType}
        activeSeason={season}
        onChangeSeason={onChangeSeason}
        availableSeasons={availableSeasons}
      />
      {body}
    </div>
  );
}

/** 계정이 없어 동의할 수 없는 선수(용병·비회원)도 함께 센 수라 '동의하지 않은'이 아니라 '공개하지 않은'이라고 쓴다. */
function HiddenNote({ count }: { count: number }) {
  if (count <= 0) return null;
  return <p className="tm-text-caption" style={{ margin: 0 }}>{`기록을 공개하지 않은 선수 ${count}명은 순위에서 뺐어요.`}</p>;
}
