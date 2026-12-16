'use client';

import Link from 'next/link';
import { useId, useState, type ReactNode } from 'react';
import { Card, EmptyState, ErrorState } from '@/components/v1-ui/primitives';
import { AwardPodium, type AwardPodiumPosition, type AwardPodiumSlot } from '@/components/v1-ui/award-podium';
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

/** 순위 기준 값 — 0 이면 순위·단상에 올리지 않는다. */
function primaryValue(player: TeamPlayerRecordRow, sort: TeamPlayerSortKey): number {
  return player[sort];
}

/**
 * 정렬마다 동점을 가르는 기준(2026-12-06 사용자 확정, 프로 리그 득점왕 규칙과 같은 방향). 앞에서부터
 * 비교하고, 모두 같아야 같은 순위다 — 단상도 목록도 이 순위를 쓴다.
 * - 득점: 골 → 출전 적은 순(경기당 골이 많은 쪽) → 도움
 * - 도움: 도움 → 출전 적은 순 → 골
 * - 출전: 출전 → 공격 포인트(골+도움). 출전 시간은 결과 입력에서 거의 비어 있어 기준으로 쓰지 않는다.
 */
const RANK_KEYS: Record<TeamPlayerSortKey, (player: TeamPlayerRecordRow) => readonly number[]> = {
  goals: (player) => [player.goals, -player.appearances, player.assists],
  assists: (player) => [player.assists, -player.appearances, player.goals],
  appearances: (player) => [player.appearances, player.goals + player.assists],
};

/** 순위 비교 — 음수면 a 가 위. 0 이면 같은 순위. */
export function compareTeamPlayers(a: TeamPlayerRecordRow, b: TeamPlayerRecordRow, sort: TeamPlayerSortKey): number {
  const left = RANK_KEYS[sort](a);
  const right = RANK_KEYS[sort](b);
  for (let index = 0; index < left.length; index += 1) {
    const diff = (right[index] ?? 0) - (left[index] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/** 정렬: 순위 기준 → (같은 순위끼리는 보기 순서만) 이름순. */
export function sortTeamPlayers(players: readonly TeamPlayerRecordRow[], sort: TeamPlayerSortKey): TeamPlayerRecordRow[] {
  return [...players].sort(
    (a, b) => compareTeamPlayers(a, b, sort) || (a.nickname ?? '').localeCompare(b.nickname ?? '', 'ko'),
  );
}

/** 정렬된 목록의 순위 — 기준을 모두 써도 같으면 같은 순위, 다음 순위는 그 수만큼 건너뛴다(1·1·3). */
export function rankTeamPlayers(sorted: readonly TeamPlayerRecordRow[], sort: TeamPlayerSortKey): number[] {
  const ranks: number[] = [];
  sorted.forEach((player, index) => {
    const previous = sorted[index - 1];
    ranks.push(previous && compareTeamPlayers(previous, player, sort) === 0 ? ranks[index - 1] : index + 1);
  });
  return ranks;
}

const AWARD_COPY: Record<TeamPlayerSortKey, { award: string; unit: string; need: string }> = {
  goals: { award: '득점왕', unit: '골', need: '1골이면 올라가요' },
  assists: { award: '도움왕', unit: '도움', need: '1도움이면 올라가요' },
  appearances: { award: '출전왕', unit: '경기', need: '1경기면 올라가요' },
};

function PlayerName({ player }: { player: TeamPlayerRecordRow }) {
  const name = player.nickname ?? '이름 없는 선수';
  return player.profileHref ? <Link href={player.profileHref}>{name}</Link> : <>{name}</>;
}

/** 한 단의 이름 — 기준을 다 써도 같은 선수가 여럿이면 첫 사람 + [외 N명] 을 눌러 나머지를 펼친다. */
function PodiumNames({ players }: { players: readonly TeamPlayerRecordRow[] }) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  const [first, ...rest] = players;
  if (!first) return null;
  if (rest.length === 0) return <PlayerName player={first} />;
  return (
    <>
      <PlayerName player={first} />
      <button
        type="button"
        className="tm-awards-podium-more"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((value) => !value)}
      >
        {`외 ${rest.length}명`}
      </button>
      <span id={listId} className="tm-awards-podium-more-list" hidden={!open}>
        {rest.map((player) => (
          <PlayerName key={player.userId} player={player} />
        ))}
      </span>
    </>
  );
}

/**
 * 고른 정렬의 1·2·3위를 대회 시상대와 같은 금·은·동 단상에 세운다(2026-12-06 사용자 확정). 기록이 0 인
 * 사람은 올리지 않고, 비는 단에는 오르는 조건("1골이면 올라가요")을 적는다. 공동 순위 때문에 건너뛴
 * 순위(1·1·3 의 2위)는 단을 그리지 않는다.
 */
function TeamPlayerPodium({ sorted, ranks, sort }: { sorted: readonly TeamPlayerRecordRow[]; ranks: readonly number[]; sort: TeamPlayerSortKey }) {
  const copy = AWARD_COPY[sort];
  const groups = new Map<AwardPodiumPosition, TeamPlayerRecordRow[]>();
  let ranked = 0;
  sorted.forEach((player, index) => {
    if (primaryValue(player, sort) <= 0) return;
    ranked += 1;
    const rank = ranks[index];
    if (rank === 1 || rank === 2 || rank === 3) groups.set(rank, [...(groups.get(rank) ?? []), player]);
  });
  const slots: AwardPodiumSlot[] = [];
  for (const pos of [1, 2, 3] as const) {
    const group = groups.get(pos);
    if (group) {
      slots.push({ pos, name: <PodiumNames players={group} />, sub: `${primaryValue(group[0], sort)}${copy.unit}` });
    } else if (ranked < pos) {
      // 기록이 있는 사람이 이 순위까지 모자라 비는 단. 공동 순위로 건너뛴 순위는 그리지 않는다.
      slots.push({ pos, emptyLabel: copy.need });
    }
  }
  const champions = groups.get(1) ?? [];
  const champion = champions[0];
  return (
    <div className="tm-team-player-podium">
      <p className="tm-awards-podium-caption">
        {champion === undefined ? (
          `아직 ${copy.award}이 없어요.`
        ) : champions.length > 1 ? (
          <>
            <strong>{`${champion.nickname ?? '이름 없는 선수'} 외 ${champions.length - 1}명`}</strong>
            {`, 공동 ${copy.award}이에요.`}
          </>
        ) : (
          <>
            <strong>{champion.nickname ?? '이름 없는 선수'}</strong>
            {`, ${copy.award}이에요! 🎉`}
          </>
        )}
      </p>
      <AwardPodium key={sort} slots={slots} label={`${copy.award} 단상`} announceRank />
    </div>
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
    const ranks = rankTeamPlayers(sorted, sort);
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
        <TeamPlayerPodium sorted={sorted} ranks={ranks} sort={sort} />
        <Card pad={0}>
          <ul className="tm-team-player-list" aria-label="선수 순위">
            {sorted.map((player, index) => {
              const rank = ranks[index];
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
