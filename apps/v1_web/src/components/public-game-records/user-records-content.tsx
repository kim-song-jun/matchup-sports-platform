'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { EyeOff, Info } from 'lucide-react';
import { Card, EmptyState, KPIStat } from '@/components/v1-ui/primitives';
import { formatTournamentDateShort } from '@/lib/date-utils';
import { TournamentAwardIcon } from '@/components/tournaments/tournament-award-icon';
import { userRecordResultLabel } from './result-label';
import { resultChipStyle } from './result-emphasis';
import { recordEmptyCopy, type RecordTypeFilter } from './record-category-tabs';
import { PersonalMatchRecordsSection } from './personal-match-records-section';
import { competitionLabel, matchupLabel } from './record-consent-preview';
import { bracketTrackLabel } from '@/lib/bracket-track';
import { FORFEIT_RECORD_STAT_TAG } from '@/lib/match-outcome';
import type { PublicUserRecordItem, PublicUserRecordsResponse } from './types';

/**
 * "개인"(개인매치) 탭 -- 팀 전적 4탭(RECORD_TYPE_TABS)과 달리 이 화면(개인 활동 기록)에만
 * 있고, 본인 페이지에서만 보인다(아래 tabItems). team-records-content.tsx와 공유하는
 * `TeamRecordCategory`에는 넣지 않는다 -- 팀 전적에는 개인매치 개념 자체가 없다.
 */
export type UserRecordTabFilter = RecordTypeFilter | 'personal';

/** 필터에서 고른 팀 — 이름·소속 여부로 안내 문구와 팀 기록 링크를 그린다. */
export interface UserRecordsSelectedTeam {
  readonly id: string;
  readonly name: string;
  /** 기록 주인이 지금도 그 팀의 활동 멤버인가. */
  readonly currentMember: boolean;
  /** `false` 면 팀 기록 링크를 그리지 않는다 — 기록 목록에 없는 팀(옛 주소 등)이라 어떤 팀인지 모를 때. */
  readonly linkable?: boolean;
}

/**
 * `viewerIsOwner && !consentGranted`일 때만 뜬다 — 본인은 동의 없이도 자기 기록을
 * 볼 수 있지만(서버 게이팅 우회), 그 상태는 "남에게는 아직 안 보이는 상태"다. 그
 * 사실과 해결 경로(공개 동의 설정)를 색만이 아니라 아이콘+텍스트로 함께 전달한다.
 */
function OwnerVisibilityBanner() {
  return (
    <Card
      style={{
        display: 'flex',
        alignItems: 'flex-start',
        gap: 12,
        background: 'var(--blue50)',
      }}
    >
      <EyeOff size={20} strokeWidth={2} color="var(--blue700)" aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 4 }}>
        <div className="tm-text-body-lg" style={{ color: 'var(--blue700)', fontWeight: 700 }}>
          이 기록은 아직 나에게만 보여요
        </div>
        <div className="tm-text-label" style={{ color: 'var(--blue700)', lineHeight: 1.5 }}>
          경기 기록 공개를 켜면 다른 사람도 내 활동 기록을 볼 수 있어요.
        </div>
        <Link
          href="/my/settings/record-consent"
          className="tm-btn tm-btn-md tm-btn-primary"
          style={{
            marginTop: 8,
            alignSelf: 'flex-start',
            background: 'var(--static-blue)',
            color: 'var(--static-white)',
          }}
        >
          경기 기록 공개 설정하기
        </Link>
      </div>
    </Card>
  );
}

/** 골·도움·카드 중 하나라도 있어야 "몰수 전에 남은 기록"이라는 설명이 가리킬 대상이 있다. */
function hasStatRecords(item: PublicUserRecordItem): boolean {
  return item.goals + item.assists + item.cards.yellow + item.cards.red > 0;
}

function userRecordHref(item: PublicUserRecordItem): string | null {
  if (item.leagueId && item.teamMatchId) {
    return `/league-matches/${item.leagueId}/fixtures/${item.teamMatchId}`;
  }
  if (item.tournamentId && item.teamMatchId) {
    return `/tournaments/${item.tournamentId}/matches/${item.teamMatchId}`;
  }
  // 리그·대회 대진(위 두 분기)은 각 상세 화면이 곧 스코어·기록 전체화면이라 한 번에 들어간다.
  // 친선 팀매치만 매치 상세(관리용 요약)를 거쳐야 경기 기록에 닿는 구조였는데, 이 목록은
  // "경기 기록"을 보러 오는 화면이라 여기서도 곧장 전체화면 경기 기록으로 보내야 한다.
  if (item.teamMatchId) return `/team-matches/${item.teamMatchId}/record`;
  if (item.tournamentId) return `/tournaments/${item.tournamentId}`;
  return null;
}

/**
 * `privateBadge` 는 아직 공개되지 않은 내 기록에 "나만 보여요"를 붙이는 자리다 -- 공개 동의를
 * 묻는 화면(설정)이 같은 행을 재사용하면서 이 기록이 지금 남에게 안 보인다는 사실을 색이 아니라
 * 아이콘+글자로 함께 전한다.
 */
export function UserRecordRow({ item, privateBadge = false }: { item: PublicUserRecordItem; privateBadge?: boolean }) {
  const competition = competitionLabel(item);
  return (
    <div
      style={{
        padding: '12px 16px',
        borderTop: '1px solid var(--grey100)',
      }}
    >
      {/* [R-T2] 고정폭 없는 텍스트/배지 — 아래 span 모두 12로 상향.
          '정정됨' 배지 제거 후 재균형: 우측에 남는 배지는 MVP 하나뿐이라 고정폭
          `justify-content: space-between` 대신 날짜/대회명 span이 `flex:1`로 남은
          폭을 모두 차지하게 하고(대회명이 길어도 줄임표 전까지 더 길게 보임),
          MVP가 없는 행은 우측 슬롯 자체를 렌더하지 않는다. */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
        <span
          style={{
            fontSize: 12,
            color: 'var(--text-caption)',
            flex: 1,
            minWidth: 0,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {formatTournamentDateShort(item.officialAt) ?? ''}
          {competition ? ` · ${competition}` : ''}
        </span>
        {privateBadge ? (
          <span
            className="tm-on-tint"
            style={{
              flexShrink: 0,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              fontSize: 'var(--font-size-caption)',
              fontWeight: 700,
              color: 'var(--blue700)',
              background: 'var(--blue50)',
              borderRadius: 'var(--radius-tight)',
              padding: '2px 8px',
            }}
          >
            <EyeOff size={12} strokeWidth={2} aria-hidden="true" />
            나만 보여요
          </span>
        ) : null}
        {item.mvp ? (
          <span
            style={{
              flexShrink: 0,
              fontSize: 12,
              fontWeight: 700,
              color: 'var(--orange700, #a36100)',
              background: 'var(--orange50)',
              borderRadius: 6,
              padding: '2px 8px',
            }}
          >
            MVP
          </span>
        ) : null}
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 4 }}>
        <span style={resultChipStyle(item.result)}>{userRecordResultLabel(item.result)}</span>
        <span style={{ flex: 1, fontSize: 14, fontWeight: 600, color: 'var(--text-strong)' }}>
          {matchupLabel(item)}
        </span>
      </div>
      <div style={{ fontSize: 12, color: 'var(--text-caption)' }}>
        {item.goals}골 · {item.assists}도움 · 경고 {item.cards.yellow} · 퇴장 {item.cards.red}
        {item.goalkeeper ? ' · 골키퍼' : ''}
        {item.started ? '' : ' · 교체 출전'}
        {item.isForfeit && hasStatRecords(item) ? ` · ${FORFEIT_RECORD_STAT_TAG}` : ''}
      </div>
    </div>
  );
}

export function UserRecordsContent({
  data,
  hasNextPage,
  isFetchingNextPage,
  onLoadMore,
  activeType,
  filterBar,
  selectedTeam = null,
  season,
}: {
  data: PublicUserRecordsResponse;
  hasNextPage?: boolean;
  isFetchingNextPage?: boolean;
  onLoadMore?: () => void;
  /** 고른 구분. 미전달이면 '전체'. KPI 와 빈 상태 문구가 이 값을 따른다. */
  activeType?: UserRecordTabFilter;
  /** 필터 한 줄(구분·팀·시즌, 2026-12-21). 미전달이면 그리지 않는다. */
  filterBar?: ReactNode;
  /** 필터에서 고른 팀. 없으면 전체 팀이다. */
  selectedTeam?: UserRecordsSelectedTeam | null;
  /** 필터에서 고른 시즌(YYYY). 서버 목록은 서버가 이미 좁혔고, 개인 매치 목록(서버 응답 밖)은 이 값으로 좁힌다. */
  season?: string;
}) {
  // 기록이 0건이면(대회 라인업에 아직 연결된 적 없음) 배너의 "이 기록은 아직 나에게만
  // 보여요" 문구가 바로 아래 EmptyState("아직 등록된 경기 기록이 없어요")와 모순된다 —
  // 숨겨진 기록이 실제로 있을 때만 보여준다.
  //
  // **`items.length` 가 아니라 `summary.appearances` 로 센다.** 탭이 생기면서
  // `items` 는 *현재 탭으로 걸러진* 목록이 됐다 — 친선 경기만 있는 사람이 '리그' 탭을
  // 누르면 items 가 0이 되고, 그러면 숨김 상태는 그대로인데 배너만 사라진다(탭을 옮겼을
  // 뿐인데 "공개 여부" 안내가 깜빡이는 셈). 공개 여부는 탭과 무관한 계정 단위 사실이므로
  // 탭에 흔들리지 않는 전체 집계로 판정한다.
  const showOwnerVisibilityBanner =
    data.viewerIsOwner && !data.consentGranted && data.summary.appearances > 0;
  const resolvedActiveType: UserRecordTabFilter = activeType ?? 'all';
  // 개인매치 참여 내역은 본인에게만 노출한다 -- 팀 전적과 달리 공개 동의 개념 자체가
  // 없고, 지금까지 한 번도 타인에게 공개된 적 없는 데이터라 이번에 조용히 넓히지 않는다.
  // (「개인」 구분은 필터 시트가 본인 페이지에서만 보여 준다.)
  // 탭별 KPI 는 서버가 이미 계산해 보낸 `summary.byType[종류]` 를 읽는다 — 팀 전적과
  // 같은 계약이라 탭을 바꿔도 KPI 를 다시 받지 않는다. '전체'만 최상위 summary 다.
  //
  // **`byType` 이 없을 수 있다.** 타입은 non-optional 이지만 그건 *새* 서버의 계약이고,
  // 배포 롤링 창에서는 새 화면이 **옛 응답**(byType 없음)을 받는다 — 그때 첨자 접근이
  // `undefined` 를 주고 아래 KPI 렌더가 통째로 크래시한다. 전체 summary 로 떨어뜨리면
  // 숫자가 잠깐 탭과 어긋날 뿐 화면은 산다(그 창은 배포가 끝나면 닫힌다).
  // '개인' 탭은 아래에서 이 값 자체를 쓰지 않는 별도 분기로 렌더한다 — 'all'과 함께
  // byType 인덱싱에서 걸러 TeamRecordCategory 로 좁힌다(byType에 'personal' 키가 없다).
  const activeTotals =
    resolvedActiveType === 'all' || resolvedActiveType === 'personal'
      ? data.summary
      : (data.summary.byType?.[resolvedActiveType] ?? data.summary);

  return (
    <div style={{ padding: '16px 20px 40px', display: 'flex', flexDirection: 'column', gap: 20 }}>
      {showOwnerVisibilityBanner && resolvedActiveType !== 'personal' ? <OwnerVisibilityBanner /> : null}

      {filterBar}

      {resolvedActiveType === 'personal' ? (
        <PersonalMatchRecordsSection season={season} />
      ) : (
        <>
          {selectedTeam && !selectedTeam.currentMember ? (
            <div className="tm-record-left-note" role="note">
              <Info size={16} aria-hidden="true" style={{ flexShrink: 0 }} />
              {data.viewerIsOwner
                ? '지금은 소속이 아닌 팀이에요. 이 팀에서 뛴 기록은 그대로 남아요.'
                : '지금은 이 선수가 소속되지 않은 팀이에요.'}
            </div>
          ) : null}

          <Card>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(88px, 1fr))', gap: 12 }}>
              {/* "출전"이 아니라 "엔트리" — 이 숫자는 **명단에 이름이 오른 경기 수**다.
                  명단에 오르면 곧 참가자로 집계되므로(D3), 벤치에 있었어도 세어진다.
                  "출전"이라 부르면 뛰지 않은 경기까지 뛴 것처럼 말하게 된다. */}
              <KPIStat label="엔트리" value={activeTotals.appearances} unit="경기" />
              <KPIStat label="골" value={activeTotals.goals} unit="골" />
              <KPIStat label="도움" value={activeTotals.assists} unit="회" />
              {/* 매치 MVP·대회 수상은 탭과 무관하게 **전체 기준**이다 — 대회 수상은 애초에
                  대회에만 있고, 매치 MVP 를 탭별로 쪼개면 '친선 MVP 0회' 같은 칸이 생긴다. */}
              <KPIStat label="매치 MVP" value={data.summary.matchMvpCount} unit="회" />
              <KPIStat label="대회 수상" value={data.summary.tournamentAwardCount} unit="회" />
            </div>
          </Card>

          {data.tournamentAwards.length > 0 ? (
            <section aria-labelledby="tournament-awards-title">
              <h3 id="tournament-awards-title" className="tm-hub-section-title" style={{ marginBottom: 12 }}>대회 수상</h3>
              <Card pad={0}>
                {data.tournamentAwards.map((award) => {
                  const trackLabel = bracketTrackLabel(award.bracketTrack);
                  return (
                    <Link
                      key={award.id}
                      href={`/tournaments/${award.tournamentId}`}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 12,
                        padding: '16px 16px',
                        borderTop: '1px solid var(--grey100)',
                        color: 'inherit',
                        textDecoration: 'none',
                      }}
                    >
                      <span
                        aria-hidden="true"
                        style={{
                          display: 'inline-flex',
                          width: 40,
                          height: 40,
                          flexShrink: 0,
                          alignItems: 'center',
                          justifyContent: 'center',
                          borderRadius: 'var(--radius-control)',
                          background: 'var(--surface-soft)',
                        }}
                      >
                        <TournamentAwardIcon iconKey={award.iconKey} awardType={award.awardType} size={20} />
                      </span>
                      <span style={{ minWidth: 0, flex: 1 }}>
                        <span style={{ display: 'block', fontSize: 14, fontWeight: 700, color: 'var(--text-strong)' }}>
                          {trackLabel ? `${trackLabel} · ` : ''}{award.awardLabel}
                        </span>
                        <span style={{ display: 'block', marginTop: 2, fontSize: 12, color: 'var(--text-caption)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {award.tournamentTitle}
                          {award.teamName ? ` · ${award.teamName}` : ''}
                          {formatTournamentDateShort(award.awardedAt) ? ` · ${formatTournamentDateShort(award.awardedAt)}` : ''}
                        </span>
                        {award.note ? (
                          <span style={{ display: 'block', marginTop: 4, fontSize: 12, color: 'var(--text-muted)' }}>
                            {award.note}
                          </span>
                        ) : null}
                      </span>
                    </Link>
                  );
                })}
              </Card>
            </section>
          ) : null}

          <section>
            <h3 className="tm-hub-section-title" style={{ marginBottom: 12 }}>활동 기록</h3>
            {data.items.length === 0 ? (
              // 팀·시즌을 골랐으면 "그 조건에 없다" 가 정확한 설명이다. 구분만 골랐으면 아래 "이 종류가 없다" 문구다.
              selectedTeam && resolvedActiveType === 'all' && season === undefined ? (
                <EmptyState
                  illustration={{ name: 'journey-done' }}
                  title={`${selectedTeam.name}에서 뛴 공식 경기가 아직 없어요`}
                  sub="경기 결과가 확정되면 이곳에 쌓여요."
                />
              ) : selectedTeam || season !== undefined ? (
                <EmptyState
                  illustration={{ name: 'journey-done' }}
                  title="조건에 맞는 경기 기록이 없어요"
                  sub="필터를 바꾸거나 초기화해 보세요."
                />
              ) : resolvedActiveType !== 'all' ? (
                <EmptyState illustration={{ name: 'journey-done' }} {...recordEmptyCopy(resolvedActiveType, { title: '', sub: '' })} />
              ) : data.viewerIsOwner ? (
                // 본인 페이지에서 0건이면 본인은 동의 여부와 무관하게 이미 자기 기록을 볼 수
                // 있으므로(showOwnerVisibilityBanner가 그 상태를 별도로 알린다), 남는 원인은
                // "대회 등록 명단에 아직 팀원으로 연결되지 않음" 하나뿐이다.
                <EmptyState
                  illustration={{ name: 'journey-done' }}
                  title="아직 등록된 경기 기록이 없어요"
                  sub="팀 매니저가 대회 등록 명단에 회원님을 팀원으로 연결하고, 대회 결과가 확정되면 이곳에 표시돼요."
                />
              ) : (
                // 타인이 보는 페이지에서 0건이면 원인이 신원 연결 미완료·결과 미확정·공개 동의
                // 미완료 중 무엇이든 될 수 있고, 서버는 어느 쪽인지 구분해 내려주지 않는다.
                //
                // 2026-08-24 프로덕션 실측으로 문구 순서를 바꿨다. 이전 문구는 "팀 매니저가
                // 연결해야 하고" 를 **먼저** 말했는데, 실제로는 신원 연결이 1,384건 이미 쌓여
                // 있고 공개 동의를 켠 사람이 0명이었다 -- 즉 압도적 다수의 원인은 동의 쪽이다.
                // 이미 끝난 조건을 먼저 안내하니 사용자가 엉뚱한 곳을 확인하다 "오류인가?" 로
                // 되물었다(이 태스크의 출발점이 그 문의였다).
                //
                // 그렇다고 "동의를 안 켰다"고 단정하지는 않는다 -- 서버가 원인을 구분해 주지
                // 않으므로 단정은 틀릴 수 있다. 가장 흔한 원인을 앞에 두되 나머지도 함께 적는다.
                <EmptyState
                  illustration={{ name: 'journey-done' }}
                  title="공개된 경기 기록이 없어요"
                  sub="이 선수가 경기 기록 공개를 켜면 이곳에 표시돼요. 대회 결과가 확정되기 전이거나 대회 등록 명단에 연결되지 않은 경기는 표시되지 않아요."
                />
              )
            ) : (
              <Card pad={0}>
                {data.items.map((item) => {
                  const href = userRecordHref(item);
                  return href ? (
                    <Link
                      key={item.id}
                      href={href}
                      style={{ display: 'block', textDecoration: 'none', color: 'inherit' }}
                    >
                      <UserRecordRow item={item} privateBadge={item.hiddenFromOthersByTeam === true} />
                    </Link>
                  ) : (
                    <div key={item.id}>
                      <UserRecordRow item={item} privateBadge={item.hiddenFromOthersByTeam === true} />
                    </div>
                  );
                })}
              </Card>
            )}
            {hasNextPage ? (
              <button
                type="button"
                className="tm-btn tm-btn-md tm-btn-neutral tm-btn-block"
                style={{ marginTop: 12 }}
                disabled={isFetchingNextPage}
                onClick={onLoadMore}
              >
                {isFetchingNextPage ? '불러오는 중…' : '더 보기'}
              </button>
            ) : null}
          </section>

          {selectedTeam?.currentMember && selectedTeam.linkable !== false ? (
            <Link className="tm-record-team-link tm-pressable" href={`/teams/${encodeURIComponent(selectedTeam.id)}?tab=records`}>
              {`${selectedTeam.name} 팀 기록 보기 ›`}
            </Link>
          ) : null}
        </>
      )}
    </div>
  );
}
