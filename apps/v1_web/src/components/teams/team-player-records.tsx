'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState, type ReactNode, type UIEvent } from 'react';
import { Crown, Lock, Trophy } from 'lucide-react';
import { BottomSheet } from '@/components/v1-ui/bottom-sheet';
import { Card, EmptyState, ErrorState } from '@/components/v1-ui/primitives';
import { UserAvatar } from '@/components/v1-ui/user-avatar';
import { extractErrorCode, extractErrorMessage } from '@/lib/error-message';
import { overlayLinkClick } from '@/lib/overlay-history';
import { useTeamPlayerRecords } from '@/components/public-game-records/use-public-game-records';
import type { TeamPlayerRecordRow, TeamPlayerRecordsResponse } from '@/components/public-game-records/types';
import { TeamParticipationSkeleton } from './team-participation-skeleton';
import { teamRecordScopeLabel, type TeamRecordFilterValue } from './team-records-filter';

export type TeamPlayerSortKey = 'goals' | 'assists';

/**
 * 동점을 가르는 기준(2026-12-06 사용자 확정, 프로 리그 득점왕 규칙과 같은 방향). 앞에서부터 비교하고,
 * 모두 같아야 같은 순위다 — 명예의 전당도 전체 순위도 이 순위를 쓴다. 참석 기록은 횟수만 비교한다.
 * - 득점: 골 → 출전 적은 순(경기당 골이 많은 쪽) → 도움
 * - 도움: 도움 → 출전 적은 순 → 골
 */
const RANK_KEYS: Record<TeamPlayerSortKey, (player: TeamPlayerRecordRow) => readonly number[]> = {
  goals: (player) => [player.goals, -player.appearances, player.assists],
  assists: (player) => [player.assists, -player.appearances, player.goals],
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

type AwardKey = TeamPlayerSortKey | 'attendance';

interface Award {
  readonly key: AwardKey;
  readonly title: string;
  readonly unit: string;
  readonly need: string;
  readonly tone: 'gold' | 'blue' | 'green';
}

const AWARDS: readonly Award[] = [
  { key: 'goals', title: '득점왕', unit: '골', need: '1골이면 올라가요', tone: 'gold' },
  { key: 'assists', title: '도움왕', unit: '도움', need: '1도움이면 올라가요', tone: 'blue' },
  { key: 'attendance', title: '참석왕', unit: '회', need: '일정에 참석하면 올라가요', tone: 'green' },
];

/** 순위 한 줄. 값이 0 이면 순위를 매기지 않는다(`null` → '–'). */
interface Entry {
  readonly userId: string;
  readonly nickname: string | null;
  readonly profileImageUrl: string | null | undefined;
  readonly profileHref: string | null;
  readonly value: number;
  readonly rank: number | null;
  readonly sub: string | null;
}

/**
 * 공동 순위 안의 자리 순서(2026-12-24 사용자 확정): 나 → 참석 많은 순 → 받은 순서(이름순). 첫 사람이 시상대 가운데에 선다.
 * 등수는 바꾸지 않는다.
 */
function orderTies(entries: Entry[], data: TeamPlayerRecordsResponse): Entry[] {
  const attended = new Map(data.attendance?.map((row) => [row.userId, row.count]));
  const isMe = (entry: Entry) => Number(entry.userId === data.member?.viewerUserId);
  const rankOrder = (entry: Entry) => entry.rank ?? Number.MAX_SAFE_INTEGER;
  return [...entries].sort(
    (a, b) => rankOrder(a) - rankOrder(b) || isMe(b) - isMe(a) || (attended.get(b.userId) ?? 0) - (attended.get(a.userId) ?? 0),
  );
}

/** 고른 상의 전체 순위. */
function awardEntries(data: TeamPlayerRecordsResponse, key: AwardKey): Entry[] {
  if (key === 'attendance') {
    // 서버가 횟수 → 이름순으로 준다. 횟수가 같으면 같은 순위.
    const rows = data.attendance ?? [];
    return orderTies(rows.map((row) => ({
      userId: row.userId,
      nickname: row.nickname,
      profileImageUrl: row.profileImageUrl,
      profileHref: row.profileHref,
      value: row.count,
      rank: rows.findIndex((other) => other.count === row.count) + 1,
      sub: null,
    })), data);
  }
  const sorted = sortTeamPlayers(data.players, key);
  const ranks = rankTeamPlayers(sorted, key);
  return orderTies(sorted.map((player, index) => ({
    userId: player.userId,
    nickname: player.nickname,
    profileImageUrl: player.profileImageUrl,
    profileHref: player.profileHref,
    value: player[key],
    rank: player[key] > 0 ? ranks[index] : null,
    sub: rankSubLine(player, key),
  })), data);
}

function displayName(player: Pick<Entry, 'nickname'>): string {
  return player.nickname ?? '이름 없는 선수';
}

function MeTag() {
  return <span className="tm-hof-me">나</span>;
}

/** 시상대 한 단. 화면에는 2·1·3 순서로 놓이고(CSS order), 읽는 순서는 1·2·3 이다. */
function PodiumStep({ entry, place, unit, isMe }: { entry: Entry | undefined; place: 1 | 2 | 3; unit: string; isMe: boolean }) {
  if (!entry || entry.rank === null) {
    return (
      <li className={`tm-hof-step tm-hof-place-${place} tm-hof-step-empty`}>
        <span className="tm-hof-crown" />
        <span className="tm-hof-avatar tm-hof-avatar-lg tm-hof-avatar-empty" aria-hidden="true">
          ?
        </span>
        <span className="tm-hof-name tm-hof-name-empty">빈자리</span>
        <span className="tm-hof-value">&nbsp;</span>
        <span className="tm-hof-block" aria-hidden="true" />
      </li>
    );
  }
  return (
    <li className={`tm-hof-step tm-hof-place-${place} tm-hof-medal-${entry.rank}`}>
      <span className="tm-hof-crown">{entry.rank === 1 ? <Crown size={22} fill="currentColor" aria-hidden="true" /> : null}</span>
      <span className="sr-only">{`${entry.rank}위`}</span>
      <UserAvatar imageUrl={entry.profileImageUrl} size={place === 1 ? 66 : 46} className="tm-hof-avatar" />
      <span className="tm-hof-name-line">
        <span className="tm-hof-name">{displayName(entry)}</span>
        {isMe ? <MeTag /> : null}
      </span>
      <span className="tm-hof-value tab-num">
        {entry.value}
        <small>{unit}</small>
      </span>
      <span className="tm-hof-block" aria-hidden="true">{entry.rank}</span>
    </li>
  );
}

/**
 * 명예의 전당 카드 한 장 — 시상대(2026-12-24 사용자 확정). 1·2·3위는 단상에, 4·5위는 아래 줄에 두고,
 * 팀원 본인이 5위 밖이거나 아직 기록이 없으면 내 줄을 따로 붙인다.
 */
function AwardCard({ award, data, onOpen }: { award: Award; data: TeamPlayerRecordsResponse; onOpen: () => void }) {
  const entries = awardEntries(data, award.key);
  const ranked = entries.filter((entry) => entry.rank !== null);
  const member = data.member;
  const myIndex = member ? ranked.findIndex((entry) => entry.userId === member.viewerUserId) : -1;
  const rows = ranked.slice(3, 5);
  if (myIndex > 4) rows.push(ranked[myIndex]);
  const myMissing = member && myIndex < 0;
  const myHidden = award.key === 'attendance' ? member?.viewerAttendanceHidden : member?.viewerRecordHidden;
  // 참석은 있는데 모두 비공개라 비어 있으면 '기록이 없다'고 말하지 않는다.
  const hiddenAttendees = award.key === 'attendance' ? (data.hiddenAttendeeCount ?? 0) : 0;
  const emptyText =
    hiddenAttendees > 0
      ? `참석한 팀원 ${hiddenAttendees > 1 ? `${hiddenAttendees}명 모두` : '1명이'} 기록을 공개하지 않았어요.`
      : `아직 기록이 없어요. ${award.need}.`;

  return (
    <article className={`tm-hof-card tm-hof-card-${award.tone}`} aria-label={award.title}>
      <h4 className="tm-hof-head">{award.title}</h4>
      <div className="tm-hof-stage">
        <ol className="tm-hof-podium">
          {([1, 2, 3] as const).map((place) => (
            <PodiumStep
              key={place}
              place={place}
              entry={ranked[place - 1]}
              unit={award.unit}
              isMe={ranked[place - 1]?.userId === member?.viewerUserId && member !== undefined && member !== null}
            />
          ))}
        </ol>
      </div>
      {ranked.length === 0 && !(myMissing && myHidden) ? (
        <p className="tm-hof-empty">{emptyText}</p>
      ) : (
        <>
          {rows.length > 0 || myMissing ? (
            <ul className="tm-hof-rows">
              {rows.map((entry) => {
                const mine = entry.userId === member?.viewerUserId;
                return (
                  <li key={entry.userId} className={`tm-hof-row${mine ? ' is-me' : ''}`}>
                    <span className={`tm-hof-rank${entry.rank !== null && entry.rank <= 3 ? ` tm-hof-rank-${entry.rank}` : ''}`}>{entry.rank}</span>
                    <span className="tm-hof-row-name">
                      {displayName(entry)}
                      {mine ? <MeTag /> : null}
                    </span>
                    <b className="tab-num">
                      {entry.value}
                      <small>{award.unit}</small>
                    </b>
                  </li>
                );
              })}
              {myMissing ? (
                <li className="tm-hof-row is-me is-missing">
                  <b>{myHidden ? '기록 공개하고 순위에 도전해 보세요' : award.need}</b>
                </li>
              ) : null}
            </ul>
          ) : null}
          {ranked.length > 0 ? (
            <button type="button" className="tm-hof-all" onClick={onOpen} aria-label={`${award.title} 전체 순위 보기`}>
              전체 순위 보기 <span aria-hidden="true">›</span>
            </button>
          ) : null}
        </>
      )}
    </article>
  );
}

/**
 * 기록 탭의 **명예의 전당**(2026-12-24 사용자 확정) — 득점왕·도움왕·참석왕 카드를 옆으로 넘겨 본다.
 * 득점·도움은 위 필터(구분·시즌)를, 참석 기록은 시즌만 따른다. 기록 공개에 동의하지 않은 선수는 서버가
 * 세 상 모두에서 빼고 수만 준다.
 */
export function TeamHallOfFame({ teamId, filter }: { teamId: string; filter: TeamRecordFilterValue }) {
  const [sheet, setSheet] = useState<AwardKey | null>(null);
  const [page, setPage] = useState(0);
  const { data, isPending, isError, error, refetch } = useTeamPlayerRecords(
    teamId,
    filter.season,
    filter.type === 'all' ? undefined : filter.type,
  );
  const scope = teamRecordScopeLabel(filter);

  // 화면은 볼 수 있다고 봤는데 서버가 막은 경우(팀이 방금 멤버 공개를 껐거나 늦은 갱신)에도 같은 안내를 보인다.
  if (isError && extractErrorCode(error) === 'TEAM_MEMBERS_HIDDEN') return <TeamHallOfFameLocked teamId={teamId} />;

  // 카드 폭 + 간격만큼 넘어갈 때마다 점이 하나 옮겨 간다.
  const onScroll = (event: UIEvent<HTMLDivElement>) => {
    const strip = event.currentTarget;
    const max = strip.scrollWidth - strip.clientWidth;
    if (max > 0) setPage(Math.round((strip.scrollLeft / max) * (AWARDS.length - 1)));
  };

  let body: ReactNode;
  if (isPending) {
    body = <TeamParticipationSkeleton label="명예의 전당 불러오는 중" />;
  } else if (isError || !data) {
    body = <ErrorState message={extractErrorMessage(error, '선수 기록을 불러오지 못했어요.')} onRetry={() => void refetch()} />;
  } else {
    body = (
      <>
        {/* data-no-tab-swipe: 카드를 넘기는 손짓이 팀 상세 탭 전환으로 먹히지 않게 한다. */}
        <div className="tm-hof-strip" data-no-tab-swipe="" role="region" aria-label="명예의 전당 카드, 옆으로 넘기기" tabIndex={0} onScroll={onScroll}>
          {AWARDS.map((award) => (
            <AwardCard key={award.key} award={award} data={data} onOpen={() => setSheet(award.key)} />
          ))}
        </div>
        <div className="tm-hof-dots" aria-hidden="true">
          {AWARDS.map((award, index) => (
            <span key={award.key} className={index === page ? 'is-on' : undefined} />
          ))}
        </div>
        {filter.type !== 'all' ? <p className="tm-hof-note">참석 기록은 구분과 상관없이 시즌의 모든 팀 일정을 세요.</p> : null}
        <HiddenNote count={data.hiddenPlayerCount} />
        {sheet !== null ? (
          <TeamRankingSheet
            award={AWARDS.find((award) => award.key === sheet) ?? AWARDS[0]}
            entries={awardEntries(data, sheet)}
            hiddenPlayerCount={sheet === 'attendance' ? (data.hiddenAttendeeCount ?? 0) : data.hiddenPlayerCount}
            scope={sheet === 'attendance' ? (filter.season ? `${filter.season} 시즌` : '전체 시즌') : scope}
            myUserId={data.member?.viewerUserId}
            onClose={() => setSheet(null)}
          />
        ) : null}
      </>
    );
  }

  return (
    <HallOfFameSection teamId={teamId} scope={scope}>
      {body}
    </HallOfFameSection>
  );
}

/** 멤버를 공개하지 않는 팀을 팀원 아닌 사람이 볼 때 — 순위가 곧 명단이라 시상대 대신 안내만 둔다(2026-12-26 B안). */
export function TeamHallOfFameLocked({ teamId }: { teamId: string }) {
  return (
    <HallOfFameSection teamId={teamId}>
      <Card pad={0}>
        <EmptyState
          icon={<Lock size={36} strokeWidth={1.5} />}
          title="명예의 전당은 팀원에게만 공개돼요"
          sub="팀에 가입하면 선수 기록을 볼 수 있어요."
        />
      </Card>
    </HallOfFameSection>
  );
}

function HallOfFameSection({ teamId, scope, children }: { teamId: string; scope?: string; children: ReactNode }) {
  return (
    <section className="tm-hof" aria-labelledby={`${teamId}-hof-title`}>
      <div className="tm-hof-section-head">
        <h3 id={`${teamId}-hof-title`} className="tm-hub-section-title tm-hof-title">
          <Trophy size={18} strokeWidth={2} aria-hidden="true" className="tm-hof-title-icon" />
          명예의 전당
        </h3>
        {scope ? <span className="tm-hof-scope">{scope}</span> : null}
      </div>
      {children}
    </section>
  );
}

/** 상 하나의 전체 순위 시트. 기준 값이 0 인 선수는 아래에 '–'로 둔다. */
function TeamRankingSheet({
  award,
  entries,
  hiddenPlayerCount,
  scope,
  myUserId,
  onClose,
}: {
  award: Award;
  entries: readonly Entry[];
  hiddenPlayerCount: number;
  scope: string;
  myUserId: string | undefined;
  onClose: () => void;
}) {
  const pathname = usePathname();
  return (
    <BottomSheet open onClose={onClose} title={`${award.title} 전체 순위`}>
      <p className="tm-rank-sheet-scope">{`${scope} · ${entries.length}명`}</p>
      <ol className="tm-rank-sheet-list" aria-label={`${award.title} 순위`}>
        {entries.map((entry) => (
          <li key={entry.userId} className="tm-rank-sheet-row">
            <span className={`tm-hof-rank tm-rank-sheet-rank${entry.rank !== null && entry.rank <= 3 ? ` tm-hof-rank-${entry.rank}` : ''}`}>
              {entry.rank ?? '–'}
            </span>
            <UserAvatar imageUrl={entry.profileImageUrl} size={36} />
            <span className="tm-rank-sheet-mid">
              {entry.profileHref ? (
                // 시트가 쌓은 뒤로가기 항목을 프로필로 바꿔 끼운다 — 돌아오면 시트 없이 기록 탭이다.
                <Link className="tm-rank-sheet-name" href={entry.profileHref} onClick={overlayLinkClick(entry.profileHref, pathname, onClose)}>
                  {displayName(entry)}
                </Link>
              ) : (
                <span className="tm-rank-sheet-name">{displayName(entry)}</span>
              )}
              {entry.userId === myUserId ? <span className="tm-rank-sheet-sub">{entry.sub ? `나 · ${entry.sub}` : '나'}</span> : entry.sub ? <span className="tm-rank-sheet-sub">{entry.sub}</span> : null}
            </span>
            <span className={`tm-rank-sheet-value tab-num${entry.value > 0 ? '' : ' is-zero'}`}>
              {entry.value}
              <small>{award.unit}</small>
            </span>
          </li>
        ))}
      </ol>
      <HiddenNote count={hiddenPlayerCount} />
    </BottomSheet>
  );
}

/** 순위 줄의 보조 정보 — 기준이 아닌 숫자를 보여 준다. 경고·퇴장은 보이지 않는다(2026-12-19 사용자 결정). */
function rankSubLine(player: TeamPlayerRecordRow, sort: TeamPlayerSortKey): string {
  const other = sort === 'goals' ? `도움 ${player.assists}` : `골 ${player.goals}`;
  return `${player.appearances}경기 출전 · ${other}`;
}

/** 계정이 없어 동의할 수 없는 선수(용병·비회원)도 함께 센 수라 '동의하지 않은'이 아니라 '공개하지 않은'이라고 쓴다. */
function HiddenNote({ count }: { count: number }) {
  if (count <= 0) return null;
  return <p className="tm-hof-note">{`기록을 공개하지 않은 선수 ${count}명은 순위에서 뺐어요.`}</p>;
}
