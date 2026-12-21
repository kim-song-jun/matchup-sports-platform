'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { Shield, Trophy } from 'lucide-react';
import { BottomSheet } from '@/components/v1-ui/bottom-sheet';
import { ErrorState } from '@/components/v1-ui/primitives';
import { SegmentedTabs } from '@/components/v1-ui/segmented-tabs';
import { extractErrorMessage } from '@/lib/error-message';
import { overlayLinkClick } from '@/lib/overlay-history';
import { useTeamPlayerRecords } from '@/components/public-game-records/use-public-game-records';
import type { TeamPlayerRecordRow } from '@/components/public-game-records/types';
import { TeamParticipationSkeleton } from './team-participation-skeleton';
import { teamRecordScopeLabel, type TeamRecordFilterValue } from './team-records-filter';

export type TeamPlayerSortKey = 'goals' | 'assists' | 'appearances';

/**
 * 동점을 가르는 기준(2026-12-06 사용자 확정, 프로 리그 득점왕 규칙과 같은 방향). 앞에서부터 비교하고,
 * 모두 같아야 같은 순위다 — 명예의 전당도 전체 순위도 이 순위를 쓴다.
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

/** 한 줄의 순위. 기준 값이 0 이면 순위를 매기지 않는다(`null` → '–'). */
interface RankedPlayer {
  readonly player: TeamPlayerRecordRow;
  readonly value: number;
  readonly rank: number | null;
}

/** 고른 상의 전체 순위. 고른 범위에서 출전이 없는 선수는 서버가 주지 않는다. */
export function rankedTeamPlayers(players: readonly TeamPlayerRecordRow[], sort: TeamPlayerSortKey): RankedPlayer[] {
  const sorted = sortTeamPlayers(players, sort);
  const ranks = rankTeamPlayers(sorted, sort);
  return sorted.map((player, index) => ({
    player,
    value: player[sort],
    rank: player[sort] > 0 ? ranks[index] : null,
  }));
}

type AwardTone = 'gold' | 'blue' | 'green';

const AWARDS: readonly { key: TeamPlayerSortKey; award: string; tab: string; unit: string; need: string; tone: AwardTone }[] = [
  { key: 'goals', award: '득점왕', tab: '득점', unit: '골', need: '1골이면 올라가요', tone: 'gold' },
  { key: 'assists', award: '도움왕', tab: '도움', unit: '도움', need: '1도움이면 올라가요', tone: 'blue' },
  // 철강왕 = 출전 수(2026-12-19 사용자 확정).
  { key: 'appearances', award: '철강왕', tab: '출전', unit: '경기', need: '1경기면 올라가요', tone: 'green' },
];

/** 축구공 — lucide 에 축구공이 없어 같은 선 굵기로 그린다. */
function BallIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7.5l4 2.9-1.5 4.7h-5L8 10.4z" />
      <path d="M12 3v4.5M21 10.4h-5M3 10.4h5M14.5 15.1l2.5 4.4M9.5 15.1L7 19.5" />
    </svg>
  );
}

/** 도움 — 공을 건네는 화살표. */
function AssistIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 18c4-1 7-4 9-9" />
      <path d="M9 7h5v5" />
      <circle cx="18.5" cy="5.5" r="2" />
    </svg>
  );
}

function AwardIcon({ sort }: { sort: TeamPlayerSortKey }) {
  if (sort === 'goals') return <BallIcon />;
  if (sort === 'assists') return <AssistIcon />;
  return <Shield size={16} strokeWidth={2} aria-hidden="true" />;
}

/** 사진이 오지 않는 응답이라 이름 첫 글자를 연한 색 원에 넣는다. 색은 사람마다 고정(userId 기준)이고 뜻은 없다. */
const AVATAR_TONES = ['blue', 'green', 'yellow', 'orange', 'grey'] as const;

function avatarTone(userId: string): (typeof AVATAR_TONES)[number] {
  let hash = 0;
  for (const char of userId) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return AVATAR_TONES[hash % AVATAR_TONES.length];
}

function PlayerInitial({ player, size }: { player: TeamPlayerRecordRow; size: 'lg' | 'sm' }) {
  const name = player.nickname ?? '?';
  return (
    <span className={`tm-hof-avatar tm-hof-avatar-${size} tm-hof-avatar-${avatarTone(player.userId)}`} aria-hidden="true">
      {Array.from(name)[0] ?? '?'}
    </span>
  );
}

function displayName(player: TeamPlayerRecordRow): string {
  return player.nickname ?? '이름 없는 선수';
}

/**
 * 명예의 전당 한 칸(2026-12-19 사용자 확정 '색 머리띠'). 1위를 크게, 2·3위를 아래 두 줄로 둔다. 칸 전체가 버튼이라
 * 누르면 그 상의 전체 순위 시트가 열린다 — 그래서 칸 안 이름은 링크가 아니고, 프로필은 시트에서 연다.
 */
function HallOfFameColumn({
  award,
  ranked,
  onOpen,
}: {
  award: (typeof AWARDS)[number];
  ranked: readonly RankedPlayer[];
  onOpen: () => void;
}) {
  const withRank = ranked.filter((row) => row.rank !== null);
  const tops = withRank.filter((row) => row.rank === 1);
  const rest = withRank.filter((row) => row.rank !== null && row.rank > 1 && row.rank <= 3).slice(0, 2);
  const title = `${tops.length > 1 ? '공동 ' : ''}${award.award}`;
  const head = (
    <span className="tm-hof-head">
      <AwardIcon sort={award.key} />
      <span>{title}</span>
    </span>
  );
  const foot = (
    <span className="tm-hof-foot">
      전체 순위 <span aria-hidden="true">›</span>
    </span>
  );
  const first = tops[0];
  if (!first) {
    return (
      <button type="button" className={`tm-hof-col tm-hof-col-${award.tone}`} onClick={onOpen} aria-label={`${award.award} — 아직 없어요. 전체 순위 보기`}>
        {head}
        <span className="tm-hof-top">
          <span className="tm-hof-avatar tm-hof-avatar-lg tm-hof-avatar-empty" aria-hidden="true">?</span>
          <span className="tm-hof-name tm-hof-name-empty">아직 없어요</span>
          <span className="tm-hof-need">{award.need}</span>
        </span>
        {foot}
      </button>
    );
  }
  const topLabel = tops.length > 1 ? `${displayName(first.player)} 외 ${tops.length - 1}명` : displayName(first.player);
  return (
    <button
      type="button"
      className={`tm-hof-col tm-hof-col-${award.tone}`}
      onClick={onOpen}
      aria-label={`${title} ${topLabel}, ${first.value}${award.unit}. 전체 순위 보기`}
    >
      {head}
      <span className="tm-hof-top" aria-hidden="true">
        <span className="tm-hof-avatar-wrap">
          <PlayerInitial player={first.player} size="lg" />
          <span className="tm-hof-medal">1</span>
        </span>
        <span className="tm-hof-name">{displayName(first.player)}</span>
        {tops.length > 1 ? <span className="tm-hof-also">{`외 ${tops.length - 1}명`}</span> : null}
        <span className="tm-hof-value tab-num">
          {first.value}
          <small>{award.unit}</small>
        </span>
      </span>
      {rest.length > 0 ? (
        <span className="tm-hof-rest" aria-hidden="true">
          {rest.map((row) => (
            <span key={row.player.userId} className="tm-hof-rest-row">
              <span className={`tm-hof-rank tm-hof-rank-${row.rank}`}>{row.rank}</span>
              <span className="tm-hof-rest-name">{displayName(row.player)}</span>
              <b className="tab-num">{row.value}</b>
            </span>
          ))}
        </span>
      ) : null}
      {foot}
    </button>
  );
}

/**
 * 기록 탭의 **명예의 전당**(2026-12-19 사용자 확정) — 득점왕·도움왕·철강왕 세 칸. 위 필터(구분·시즌)를 그대로 따른다.
 * 칸을 누르면 그 상의 전체 순위 시트가 열린다. 기록 공개에 동의하지 않은 선수는 서버가 빼고 수만 준다.
 */
export function TeamHallOfFame({ teamId, filter }: { teamId: string; filter: TeamRecordFilterValue }) {
  const [sheet, setSheet] = useState<TeamPlayerSortKey | null>(null);
  const { data, isPending, isError, error, refetch } = useTeamPlayerRecords(
    teamId,
    filter.season,
    filter.type === 'all' ? undefined : filter.type,
  );
  const scope = teamRecordScopeLabel(filter);

  let body: ReactNode;
  if (isPending) {
    body = <TeamParticipationSkeleton label="명예의 전당 불러오는 중" />;
  } else if (isError || !data) {
    body = <ErrorState message={extractErrorMessage(error, '선수 기록을 불러오지 못했어요.')} onRetry={() => void refetch()} />;
  } else {
    body = (
      <>
        <div className="tm-hof-grid">
          {AWARDS.map((award) => (
            <HallOfFameColumn
              key={award.key}
              award={award}
              ranked={rankedTeamPlayers(data.players, award.key)}
              onOpen={() => setSheet(award.key)}
            />
          ))}
        </div>
        <HiddenNote count={data.hiddenPlayerCount} />
        {sheet !== null ? (
          <TeamRankingSheet
            players={data.players}
            hiddenPlayerCount={data.hiddenPlayerCount}
            scope={scope}
            sort={sheet}
            onChangeSort={setSheet}
            onClose={() => setSheet(null)}
          />
        ) : null}
      </>
    );
  }

  return (
    <section className="tm-hof" aria-labelledby={`${teamId}-hof-title`}>
      <div className="tm-hof-section-head">
        <h3 id={`${teamId}-hof-title`} className="tm-hub-section-title tm-hof-title">
          <Trophy size={18} strokeWidth={2} aria-hidden="true" className="tm-hof-title-icon" />
          명예의 전당
        </h3>
        <span className="tm-hof-scope">{scope}</span>
      </div>
      {body}
    </section>
  );
}

/** 전체 순위 시트 — [득점·도움·출전]으로 기준을 바꾼다. 기준 값이 0 인 선수는 아래에 '–'로 둔다. */
function TeamRankingSheet({
  players,
  hiddenPlayerCount,
  scope,
  sort,
  onChangeSort,
  onClose,
}: {
  players: readonly TeamPlayerRecordRow[];
  hiddenPlayerCount: number;
  scope: string;
  sort: TeamPlayerSortKey;
  onChangeSort: (sort: TeamPlayerSortKey) => void;
  onClose: () => void;
}) {
  const pathname = usePathname();
  const award = AWARDS.find((item) => item.key === sort) ?? AWARDS[0];
  const ranked = rankedTeamPlayers(players, sort);
  return (
    <BottomSheet open onClose={onClose} title="전체 순위">
      <p className="tm-rank-sheet-scope">{`${scope} · 선수 ${players.length}명`}</p>
      <SegmentedTabs
        items={AWARDS.map((item) => ({ id: item.key, label: item.tab }))}
        activeId={sort}
        onSelect={(id) => onChangeSort(id as TeamPlayerSortKey)}
        ariaLabel="순위 기준"
        role="tablist"
      />
      {ranked.length === 0 ? (
        <p className="tm-rank-sheet-empty">{`아직 기록이 없어요. ${award.need}.`}</p>
      ) : (
        <ol className="tm-rank-sheet-list" aria-label={`${award.tab} 순위`}>
          {ranked.map(({ player, value, rank }) => (
            <li key={player.userId} className="tm-rank-sheet-row">
              <span className={`tm-hof-rank tm-rank-sheet-rank${rank !== null && rank <= 3 ? ` tm-hof-rank-${rank}` : ''}`}>
                {rank ?? '–'}
              </span>
              <PlayerInitial player={player} size="sm" />
              <span className="tm-rank-sheet-mid">
                {player.profileHref ? (
                  // 시트가 쌓은 뒤로가기 항목을 프로필로 바꿔 끼운다 — 돌아오면 시트 없이 기록 탭이다.
                  <Link
                    className="tm-rank-sheet-name"
                    href={player.profileHref}
                    onClick={overlayLinkClick(player.profileHref, pathname, onClose)}
                  >
                    {displayName(player)}
                  </Link>
                ) : (
                  <span className="tm-rank-sheet-name">{displayName(player)}</span>
                )}
                <span className="tm-rank-sheet-sub">{rankSubLine(player, sort)}</span>
              </span>
              <span className={`tm-rank-sheet-value tab-num${value > 0 ? '' : ' is-zero'}`}>
                {value}
                <small>{award.unit}</small>
              </span>
            </li>
          ))}
        </ol>
      )}
      <HiddenNote count={hiddenPlayerCount} />
    </BottomSheet>
  );
}

/** 순위 줄의 보조 정보 — 기준이 아닌 숫자를 보여 준다. 경고·퇴장은 보이지 않는다(2026-12-19 사용자 결정). */
function rankSubLine(player: TeamPlayerRecordRow, sort: TeamPlayerSortKey): string {
  if (sort === 'appearances') return `골 ${player.goals} · 도움 ${player.assists}`;
  const other = sort === 'goals' ? `도움 ${player.assists}` : `골 ${player.goals}`;
  return `${player.appearances}경기 출전 · ${other}`;
}

/** 계정이 없어 동의할 수 없는 선수(용병·비회원)도 함께 센 수라 '동의하지 않은'이 아니라 '공개하지 않은'이라고 쓴다. */
function HiddenNote({ count }: { count: number }) {
  if (count <= 0) return null;
  return <p className="tm-hof-note">{`기록을 공개하지 않은 선수 ${count}명은 순위에서 뺐어요.`}</p>;
}
