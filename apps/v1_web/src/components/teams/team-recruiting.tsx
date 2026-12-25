'use client';

import Link from 'next/link';
import { useId } from 'react';
import { ChevronUp } from 'lucide-react';
import { EmptyState, ErrorState } from '@/components/v1-ui/primitives';
import { TeamAvatar } from '@/components/v1-ui/team-avatar';
import { ChevronRightIcon } from '@/components/v1-ui/icons';
import { gaClick } from '@/lib/click-analytics';
import { toKstDateString } from '@/lib/kst-calendar';
import type { V1Profile, V1RecruitmentAgeGroup, V1RecruitmentGender, V1RecruitingTeam, V1Sport, V1TeamDetail } from '@/types/api';
import { formatTeamRegion } from './teams.card-model';
import { ageGroupFromBirthDate, recruitmentAgeLabel, recruitmentDaysLeft, recruitmentGenderLabel, recruitmentPositionsLabel } from './team-recruitment-sheet';

/** 타일은 마감이 이만큼(일) 이하로 남았을 때만 D-N 을 단다 — 넉넉히 남은 날은 고를 때 정보가 되지 않는다. */
export const RECRUITING_STRIP_DDAY_DAYS = 7;

/** /teams 가로 줄에 싣는 카드 수. 더 있으면 '전체 보기'가 같은 화면을 '모집 중' 목록으로 바꾼다. */
export const RECRUITING_STRIP_LIMIT = 10;
/** '모집 중' 목록의 한 번에 읽는 수. */
export const RECRUITING_LIST_PAGE_SIZE = 20;

export type RecruitingPreferences = {
  /** 내 주 포지션 코드(종목별, 쉼표로 잇는다). 없으면 undefined. */
  preferPositions?: string;
  /** 내 종목 id(쉼표로 잇는다) — 같은 종목의 '포지션 무관' 팀도 추천이다. 없으면 undefined. */
  preferSportIds?: string;
  /** 생년월일로 센 내 나이대 — 팀이 나이대를 정했으면 그 안일 때만 추천이다. 모르면 undefined. */
  preferAgeGroup?: V1RecruitmentAgeGroup;
  /** 내 성별 — 모집이 성별을 정했으면 같을 때만 추천이다. 없으면 undefined. */
  preferGender?: V1RecruitmentGender;
  /** 내 활동 지역(시/도). 없으면 undefined. */
  preferRegionId?: string;
};

/**
 * 모집 목록의 '추천 먼저' 기준. 서버는 사용자 설정을 읽지 않으므로 화면이 프로필에서 꺼내 쿼리로 보낸다.
 * 종목마다 주 포지션이 따로 있어 전부 보낸다.
 * 2026-12-19: 내 종목(같은 종목의 포지션 무관 팀도 추천)과 나이대(팀이 정한 나이대 안일 때만 추천)도 보낸다.
 */
export function recruitingPreferences({ profileSports, birthDate, gender, provinceId, now = new Date() }: {
  profileSports: V1Profile['sports'] | undefined;
  birthDate?: string | null;
  gender?: V1RecruitmentGender | null;
  now?: Date;
  provinceId?: string;
}): RecruitingPreferences {
  const withPosition = (profileSports ?? []).filter((sport) => Boolean(sport.preferredPosition));
  const codes = [...new Set(withPosition.map((sport) => sport.preferredPosition as string))];
  const sportIds = [...new Set((profileSports ?? []).map((sport) => sport.sportId))];
  return {
    preferPositions: codes.length ? codes.join(',') : undefined,
    preferSportIds: sportIds.length ? sportIds.join(',') : undefined,
    preferAgeGroup: ageGroupFromBirthDate(birthDate, toKstDateString(now)),
    preferGender: gender ?? undefined,
    preferRegionId: provinceId,
  };
}

/**
 * '추천·내 지역 먼저' 기준을 아직 읽는 중인지. 읽는 동안만 기다려 모집 목록을 한 번만 부른다.
 * 프로필 조회 실패·저장 지역을 마스터에서 못 찾음은 기다리지 않는다 — 그 기준만 빼고 기본 순서로 읽는다
 * (공개 목록이 내 정보 때문에 막히면 안 된다).
 */
export function recruitingPreferencesLoading({ authPending, signedIn, profilePending, regionsPending }: {
  authPending: boolean;
  signedIn: boolean;
  profilePending: boolean;
  regionsPending: boolean;
}) {
  return authPending || (signedIn && profilePending) || regionsPending;
}

export type RecruitingCardModel = {
  id: string;
  name: string;
  logoUrl: string | null;
  sport: string;
  region: string;
  myPosition: boolean;
  /** 구하는 포지션 전부('·'로 잇는다). 무관이면 '무관'. */
  positionsLabel: string;
  ageLabel: string;
  genderLabel: string;
  daysLeft: number;
  /** 팀장이 모집을 켤 때 적은 설명(모집 설정의 '한 줄 소개'). 팀 소개로 대신 채우지 않는다 — 없으면 빈 문자열. */
  message: string;
};

export function toRecruitingCard(team: V1RecruitingTeam, masterSports: ReadonlyArray<V1Sport>, now: Date): RecruitingCardModel | null {
  if (!team.recruitment) return null;
  const sportId = team.sport?.sportId;
  const options = masterSports.find((sport) => sport.id === sportId)?.positionOptions ?? [];
  const { positions, ageGroups, gender, message, endsAt, myPositionMatch } = team.recruitment;
  return {
    id: team.teamId ?? team.id,
    name: team.name,
    logoUrl: team.logoUrl ?? null,
    sport: team.sport?.name ?? team.sportName,
    region: formatTeamRegion(team.region, team.regionName),
    myPosition: myPositionMatch,
    positionsLabel: positions.length ? recruitmentPositionsLabel(positions, options) : '무관',
    ageLabel: recruitmentAgeLabel(ageGroups) ?? '무관',
    genderLabel: recruitmentGenderLabel(gender),
    daysLeft: recruitmentDaysLeft(endsAt, now),
    message: message?.trim() ?? '',
  };
}

/**
 * 모집 타일 — /teams 가로 줄(폭 260px)과 '모집 중' 목록(전체 폭)이 같이 쓴다(2026-12-23 시안 확정).
 * 위: 로고·팀 이름·'종목 · 지역', 오른쪽 위에 '추천'·마감 임박 D-N(7일 이하). 가운데: 한 줄 소개 두 줄 자리(비어도 자리는 남겨 아래 줄 위치를 맞춘다).
 * 아래: 포지션·나이·성별 한 줄씩 — 구하는 포지션은 줄이지 않고 전부 적는다.
 */
export function RecruitingTile({ card, position }: { readonly card: RecruitingCardModel; readonly position: number }) {
  const showDday = card.daysLeft <= RECRUITING_STRIP_DDAY_DAYS;
  return (
    <Link className="tm-recruit-tile tm-pressable" href={`/teams/${card.id}`} {...gaClick('list_card', { section: 'recruiting', position })}>
      <span className="tm-recruit-tile-top">
        <TeamAvatar teamId={card.id} name={card.name} logoUrl={card.logoUrl} size="md" />
        <span className="tm-recruit-tile-id">
          <span className="tm-text-body tm-recruit-tile-name">{card.name}</span>
          <span className="tm-text-caption tm-recruit-tile-meta">{card.sport} · {card.region}</span>
        </span>
        {card.myPosition || showDday ? (
          <span className="tm-recruit-tile-badges">
            {card.myPosition ? (
              <span className="tm-badge tm-badge-green tm-recruit-tile-badge">추천</span>
            ) : null}
            {showDday ? (
              <span className="tm-badge tm-badge-orange tm-recruit-tile-badge tab-num">
                <span aria-hidden="true">D-{card.daysLeft}</span>
                <span className="sr-only">마감 {card.daysLeft}일 남음</span>
              </span>
            ) : null}
          </span>
        ) : null}
      </span>
      <span className="tm-text-caption tm-recruit-tile-message">{card.message}</span>
      <span className="tm-text-caption tm-recruit-tile-facts">
        <span className="tm-recruit-tile-label">포지션</span>
        <span className="tm-recruit-tile-value">{card.positionsLabel}</span>
        <span className="tm-recruit-tile-label">나이</span>
        <span className="tm-recruit-tile-value tab-num">{card.ageLabel}</span>
        <span className="tm-recruit-tile-label">성별</span>
        <span className="tm-recruit-tile-value">{card.genderLabel}</span>
      </span>
    </Link>
  );
}

export type RecruitingListModel = {
  total: number | undefined;
  cards: RecruitingCardModel[];
  recommendedFirst: boolean;
  loading: boolean;
  error: boolean;
  onRetry: () => void;
  hasNextPage: boolean;
  loadingMore: boolean;
  loadMoreError: boolean;
  onLoadMore: () => void;
  /** '접기' — 가로 줄과 팀 목록으로 돌아간다. */
  collapseHref: string;
};

/** /teams 의 '모집 중' 보기 — '전체 보기'를 누르면 화면을 옮기지 않고 팀 목록 자리에 이 목록이 온다. */
export function TeamRecruitingList({ list }: { readonly list: RecruitingListModel }) {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className="tm-recruit-list">
      <div className="tm-recruit-strip-head">
        <h2 id={titleId} className="tm-text-body-lg">
          모집 중인 팀{list.total === undefined ? null : <> <span className="tab-num tm-recruit-strip-count">{list.total}</span></>}
        </h2>
        <Link className="tm-recruit-strip-more tm-text-caption" href={list.collapseHref} scroll={false}>
          접기<ChevronUp size={14} aria-hidden="true" />
        </Link>
      </div>
      {list.recommendedFirst ? <p className="tm-text-caption tm-recruit-strip-sub">추천 팀부터 보여 줘요</p> : null}
      {list.loading ? (
        <div className="tm-recruit-list-stack" aria-busy="true" aria-label="모집 중인 팀 불러오는 중">
          {[0, 1, 2].map((index) => <div key={index} className="tm-skeleton tm-recruit-tile-skeleton" aria-hidden="true" />)}
        </div>
      ) : list.error ? (
        <ErrorState message="모집 중인 팀을 불러오지 못했어요." onRetry={list.onRetry} />
      ) : list.cards.length ? (
        <>
          <div className="tm-recruit-list-stack">{list.cards.map((card, index) => <RecruitingTile key={card.id} card={card} position={index + 1} />)}</div>
          {list.hasNextPage ? (
            <>
              {list.loadMoreError ? (
                <p role="alert" className="tm-text-caption tm-load-more-error">다음 목록을 불러오지 못했어요. 다시 시도해 주세요.</p>
              ) : null}
              <button type="button" className="tm-btn tm-btn-md tm-btn-neutral tm-btn-block tm-load-more" disabled={list.loadingMore} onClick={list.onLoadMore}>
                {list.loadingMore ? '불러오는 중…' : list.loadMoreError ? '다시 불러오기' : '더 보기'}
              </button>
            </>
          ) : null}
        </>
      ) : (
        <EmptyState
          illustration={{ name: 'auth-welcome' }}
          title="조건에 맞는 모집 팀이 없어요"
          sub="필터를 줄이거나, 접고 팀 목록에서 가입 가능한 팀에 신청해 보세요."
          cta="전체 팀 보기"
          ctaHref="/teams"
        />
      )}
    </section>
  );
}

export type RecruitingStripModel = {
  total: number;
  cards: RecruitingCardModel[];
  moreHref: string;
  /** 추천 팀이 앞에 있으면 '추천 팀부터' 안내를 붙인다. */
  recommendedFirst?: boolean;
};

/** /teams '팀원 모집 중' 가로 줄. 모집 중인 팀이 없으면 그리지 않는다(부르는 쪽이 판단). */
export function TeamRecruitingStrip({ strip }: { readonly strip: RecruitingStripModel }) {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className="tm-my-team-section tm-recruit-strip">
      <div className="tm-recruit-strip-head">
        <h2 id={titleId} className="tm-text-body-lg">
          팀원 모집 중 <span className="tab-num tm-recruit-strip-count">{strip.total}</span>
        </h2>
        <Link className="tm-recruit-strip-more tm-text-caption" href={strip.moreHref} scroll={false}>
          전체 보기<ChevronRightIcon size={14} aria-hidden="true" />
        </Link>
      </div>
      {strip.recommendedFirst ? <p className="tm-text-caption tm-recruit-strip-sub">추천 팀부터 보여 줘요</p> : null}
      <div className="tm-recruit-strip-row">
        {strip.cards.map((card, index) => <RecruitingTile key={card.id} card={card} position={index + 1} />)}
      </div>
    </section>
  );
}

/**
 * 모집 줄이 도착하기 전의 자리 — 머리(44px)와 타일 한 줄을 같은 칸으로 잡아, 도착하며 아래 목록을 밀지 않게 한다.
 * 「추천 팀부터 보여 줘요」 줄 자리는 잡지 않는다 — 그 줄이 있는지는 모집 답이 와야 알 수 있어, 미리 잡으면 답이 올 때 줄어든다.
 * 지난 방문에 줄이 비어 있었다면 `<html>` 속성이 이 자리를 숨긴다(`lib/teams-recruit-strip-hint.ts`).
 */
export function TeamRecruitingStripSkeleton() {
  return (
    <div className="tm-my-team-section tm-recruit-strip tm-recruit-strip-reserve" aria-hidden="true">
      <div className="tm-recruit-strip-head">
        <div className="tm-skeleton tm-recruit-strip-title-skeleton" />
      </div>
      <div className="tm-recruit-strip-row">
        {[0, 1].map((index) => <div key={index} className="tm-skeleton tm-recruit-tile-skeleton" />)}
      </div>
    </div>
  );
}

export type TeamRecruitStripModel = {
  /** 구하는 포지션 이름. 빈 배열은 '포지션 무관'. */
  positionLabels: string[];
  /** 이번 모집을 시작한 뒤 들어온 가입 신청 수. 옛 응답에는 없을 수 있다(그때 지원 수는 숨긴다). */
  applicantCount?: number;
  /** 구하는 나이대(예: '20~30대'). 무관이면 null. */
  ageLabel?: string | null;
  /** 모집 성별('남성'·'여성'). 무관이면 null. */
  genderLabel?: string | null;
  /** 팀장이 적은 한 줄 소개 전문. 없으면 빈 문자열. */
  message?: string;
  /** 있으면 띠 전체가 이 주소로 가는 링크다 — 팀장·매니저가 누르면 가입 신청 관리로 간다. */
  href?: string;
};

/** 팀 상세 홈 맨 위 '팀원 모집 중' 띠에 쓸 값. 모집 중이 아니면 undefined. */
export function buildTeamRecruitStrip(
  team: Pick<V1TeamDetail, 'recruitment' | 'sport'>,
  masterSports: ReadonlyArray<V1Sport>,
): TeamRecruitStripModel | undefined {
  const recruitment = team.recruitment;
  if (!recruitment) return undefined;
  const options = masterSports.find((sport) => sport.id === team.sport.sportId)?.positionOptions ?? [];
  return {
    positionLabels: recruitment.positions.map((code) => options.find((option) => option.code === code)?.label ?? code),
    applicantCount: recruitment.applicantCount,
    ageLabel: recruitmentAgeLabel(recruitment.ageGroups ?? []),
    genderLabel: recruitment.gender ? recruitmentGenderLabel(recruitment.gender) : null,
    message: recruitment.message?.trim() ?? '',
  };
}

/**
 * 팀 상세 홈 맨 위 띠 — "팀원 모집 중 · 골키퍼·공격수 · 20~30대 · 3명 지원"(2026-12-18 사용자 확정, 나이대는 12-21).
 * 남은 일수는 보이지 않는다. 지원 수가 0이면 "지원 N명" 자리를 비운다.
 * 아래에 한 줄 소개 전문을 둔다 — 목록 타일에서 두 줄로 잘린 글을 여기서 끝까지 본다(2026-12-21 사용자 선택).
 * 누가 보는지는 부르는 쪽이 고른다(2026-12-21 사용자 결정): 가입하지 않은 사람 = 나이대·소개 전문까지,
 * 팀장·매니저 = 예전처럼 포지션·지원 수 한 줄이고 누르면 가입 신청 관리로(href), 일반 팀원 = 띠 없음.
 */
export function TeamRecruitStrip({ strip, bare = false }: { readonly strip: TeamRecruitStripModel; readonly bare?: boolean }) {
  const positions = strip.positionLabels.length === 0 ? '포지션 무관' : strip.positionLabels.join('·');
  const age = strip.ageLabel ? ` · ${strip.ageLabel}` : '';
  const gender = strip.genderLabel ? ` · ${strip.genderLabel}` : '';
  const applicants = strip.applicantCount !== undefined && strip.applicantCount > 0 ? ` · ${strip.applicantCount}명 지원` : '';
  const row = (
    <span className="tm-team-recruit-strip-row">
      <span className="tm-team-recruit-dot" aria-hidden="true" />
      <span className="tm-team-recruit-strip-title">팀원 모집 중</span>
      <span className="tm-team-recruit-strip-sub tab-num">{positions}{age}{gender}{applicants}</span>
      {strip.href ? <ChevronRightIcon size={16} aria-hidden="true" className="tm-team-recruit-strip-chevron" /> : null}
    </span>
  );
  return (
    <section aria-label="팀원 모집" className={`tm-team-recruit-strip${bare ? ' tm-team-recruit-strip-bare' : ''}${strip.href ? ' tm-team-recruit-strip-link' : ''}`}>
      {strip.href ? (
        <Link className="tm-team-recruit-strip-anchor tm-pressable" href={strip.href} aria-label={`팀원 모집 중 · ${positions}${applicants} · 가입 신청 관리로 가기`}>
          {row}
        </Link>
      ) : row}
      {strip.message ? <p className="tm-team-recruit-strip-message">{strip.message}</p> : null}
    </section>
  );
}
