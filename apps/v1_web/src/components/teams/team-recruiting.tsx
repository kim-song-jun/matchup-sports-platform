'use client';

import Link from 'next/link';
import { useId } from 'react';
import { TeamAvatar } from '@/components/v1-ui/team-avatar';
import { ChevronRightIcon } from '@/components/v1-ui/icons';
import { gaClick } from '@/lib/click-analytics';
import { toKstDateString } from '@/lib/kst-calendar';
import type { V1Profile, V1RecruitmentAgeGroup, V1RecruitingTeam, V1Sport, V1TeamDetail } from '@/types/api';
import { ageGroupFromBirthDate, recruitmentAgeLabel, recruitmentDaysLeft, recruitmentPositionsLabel } from './team-recruitment-sheet';

/** 마감이 이만큼(일) 남으면 남은 날을 주황으로 알린다. */
export const RECRUITING_ENDING_SOON_DAYS = 3;
/** /teams 가로 줄 타일은 마감이 이만큼(일) 이하로 남았을 때만 D-N 을 단다 — 넉넉히 남은 날은 고를 때 정보가 되지 않는다. */
export const RECRUITING_STRIP_DDAY_DAYS = 7;

/** /teams 가로 줄에 싣는 카드 수. 더 있으면 '전체 보기'로 간다. */
export const RECRUITING_STRIP_LIMIT = 10;
export const RECRUITING_LIST_HREF = '/teams/recruiting';

export type RecruitingPreferences = {
  /** 내 주 포지션 코드(종목별, 쉼표로 잇는다). 없으면 undefined. */
  preferPositions?: string;
  /** 내 종목 id(쉼표로 잇는다) — 같은 종목의 '포지션 무관' 팀도 추천이다. 없으면 undefined. */
  preferSportIds?: string;
  /** 생년월일로 센 내 나이대 — 팀이 나이대를 정했으면 그 안일 때만 추천이다. 모르면 undefined. */
  preferAgeGroup?: V1RecruitmentAgeGroup;
  /** 내 활동 지역(시/도). 없으면 undefined. */
  preferRegionId?: string;
};

/**
 * 모집 목록의 '추천 먼저' 기준. 서버는 사용자 설정을 읽지 않으므로 화면이 프로필에서 꺼내 쿼리로 보낸다.
 * 종목마다 주 포지션이 따로 있어 전부 보낸다.
 * 2026-12-19: 내 종목(같은 종목의 포지션 무관 팀도 추천)과 나이대(팀이 정한 나이대 안일 때만 추천)도 보낸다.
 */
export function recruitingPreferences({ profileSports, birthDate, provinceId, now = new Date() }: {
  profileSports: V1Profile['sports'] | undefined;
  birthDate?: string | null;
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
  myPosition: boolean;
  positionsLabel: string;
  /** 가로 줄 타일용 짧은 포지션 — '무관' · '골레이로' · '골레이로 외 1'. */
  positionsShort: string;
  /** 구하는 나이대(예: '20~30대'). 무관이면 null. */
  ageLabel: string | null;
  daysLeft: number;
  endingSoon: boolean;
  /** 셋째 줄 — 한 줄 소개, 비었으면 팀 소개. */
  note: string;
  /** 팀장이 모집을 켤 때 적은 설명(모집 설정의 '한 줄 소개'). 팀 소개로 대신 채우지 않는다 — 없으면 빈 문자열. */
  message: string;
};

export function toRecruitingCard(team: V1RecruitingTeam, masterSports: ReadonlyArray<V1Sport>, now: Date): RecruitingCardModel | null {
  if (!team.recruitment) return null;
  const sportId = team.sport?.sportId;
  const options = masterSports.find((sport) => sport.id === sportId)?.positionOptions ?? [];
  const daysLeft = recruitmentDaysLeft(team.recruitment.endsAt, now);
  return {
    id: team.teamId ?? team.id,
    name: team.name,
    logoUrl: team.logoUrl ?? null,
    myPosition: team.recruitment.myPositionMatch,
    positionsLabel: recruitmentPositionsLabel(team.recruitment.positions, options),
    positionsShort: recruitingPositionsShort(team.recruitment.positions, options),
    ageLabel: recruitmentAgeLabel(team.recruitment.ageGroups),
    daysLeft,
    endingSoon: daysLeft <= RECRUITING_ENDING_SOON_DAYS,
    note: team.recruitment.message?.trim() || team.introductionPreview?.trim() || '',
    message: team.recruitment.message?.trim() ?? '',
  };
}

/**
 * 136px 타일 맨 아래 줄에 쓰는 짧은 포지션 — 무관이면 '무관', 둘 이상이면 '첫 포지션 외 N'(2026-12-21 사용자 선택 A안).
 * 전체 이름은 화면 낭독용 문장과 팀 상세·모집 목록에서 본다.
 */
export function recruitingPositionsShort(positions: readonly string[], options: ReadonlyArray<{ code: string; label: string }>): string {
  if (positions.length === 0) return '무관';
  const first = options.find((option) => option.code === positions[0])?.label ?? positions[0];
  return positions.length === 1 ? first : `${first} 외 ${positions.length - 1}`;
}

/** 구하는 포지션 줄의 문장. 포지션 무관이면 '구해요'를 붙이지 않는다. */
export function recruitingSeekingText(positionsLabel: string) {
  return positionsLabel === '포지션 무관' ? positionsLabel : `${positionsLabel} 구해요`;
}

/** /teams/recruiting 목록 카드. 남은 날은 이름 줄 오른쪽, 끝에 › 가 붙는다. */
export function RecruitingTeamCard({ card, position }: { readonly card: RecruitingCardModel; readonly position: number }) {
  return (
    <Link className="tm-team-card tm-team-card-compact tm-recruit-card tm-recruit-card-list tm-pressable" href={`/teams/${card.id}`} {...gaClick('list_card', { section: 'recruiting', position })}>
      <TeamAvatar teamId={card.id} name={card.name} logoUrl={card.logoUrl} size="lg" />
      <span className="tm-recruit-card-body">
        {/* 남은 날은 이름 줄 오른쪽에 둔다 — 390 폭에서 포지션 줄에 함께 두면 포지션 이름이 잘렸다. */}
        <span className="tm-recruit-card-title">
          <span className="tm-text-body-lg line-clamp-1">{card.name}</span>
          <span className={`tm-text-caption tm-recruit-card-days tab-num${card.endingSoon ? ' tm-recruit-card-days-soon' : ''}`}>{card.daysLeft}일 남음</span>
        </span>
        <span className="tm-recruit-card-seek tm-text-caption">
          {card.myPosition ? <span className="tm-badge tm-badge-green tm-recruit-card-mine">추천</span> : null}
          <span className="tm-recruit-card-seek-text">
            {recruitingSeekingText(card.positionsLabel)}
            {card.ageLabel ? <span className="tab-num"> · {card.ageLabel}</span> : null}
          </span>
        </span>
        <span className="tm-text-caption tm-recruit-card-note line-clamp-1">{card.note}</span>
      </span>
      <ChevronRightIcon size={18} aria-hidden="true" className="tm-recruit-card-chevron" />
    </Link>
  );
}

/**
 * /teams 가로 줄의 작은 세로 타일(폭 고정 — 팀이 하나여도 늘어나지 않는다). 로고·이름 한 줄·구하는 포지션 한 줄이고,
 * 오른쪽 위에 '추천'(내 포지션·같은 종목 무관이고 나이대·활동 시/도가 맞는 팀, 초록)과 마감 임박 D-N(주황, 7일 이하만) 배지를 세로로 쌓는다.
 * 이름 아래에는 팀장이 모집을 켤 때 적은 설명을 두 줄까지 보여 준다 — 팀 소개로 대신 채우지 않고, 없으면 비워 둔다.
 * 맨 아래 줄은 아이콘 없이 '짧은 포지션 · 나이대' 한 줄이다 — '무관 · 10~20대', '아라 외 1 · 20~30대'(2026-12-21 사용자 선택).
 * 160px 로 넓혔더니 옆 타일이 안 보여 넘겨 볼 게 있는지 몰라서 136px 로 되돌렸다. 아주 길면 끝이 …로 잘린다.
 * 윗부분에 로고를 흐리게 깔던 방식은 보기에 별로라 걷어냈다(2026-12-17 사용자 피드백).
 */
export function RecruitingStripTile({ card, position }: { readonly card: RecruitingCardModel; readonly position: number }) {
  const showDday = card.daysLeft <= RECRUITING_STRIP_DDAY_DAYS;
  return (
    <Link className="tm-recruit-tile tm-pressable" href={`/teams/${card.id}`} {...gaClick('list_card', { section: 'recruiting', position })}>
      <span className="tm-recruit-tile-top">
        <TeamAvatar teamId={card.id} name={card.name} logoUrl={card.logoUrl} size="md" />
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
      <span className="tm-text-body tm-recruit-tile-name">{card.name}</span>
      {card.message ? <span className="tm-text-caption tm-recruit-tile-message">{card.message}</span> : null}
      <span className="tm-text-caption tm-recruit-tile-pos">
        <span className="tm-recruit-tile-pos-text tab-num" aria-hidden="true">{card.ageLabel ? `${card.positionsShort} · ${card.ageLabel}` : card.positionsShort}</span>
        <span className="sr-only">{card.ageLabel ? `${card.positionsLabel} · ${card.ageLabel}` : card.positionsLabel}</span>
      </span>
    </Link>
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
        <Link className="tm-recruit-strip-more tm-text-caption" href={strip.moreHref}>
          전체 보기<ChevronRightIcon size={14} aria-hidden="true" />
        </Link>
      </div>
      {strip.recommendedFirst ? <p className="tm-text-caption tm-recruit-strip-sub">추천 팀부터 보여 줘요</p> : null}
      <div className="tm-recruit-strip-row">
        {strip.cards.map((card, index) => <RecruitingStripTile key={card.id} card={card} position={index + 1} />)}
      </div>
    </section>
  );
}

/**
 * 모집 줄이 도착하기 전의 자리 — 머리(44px)와 타일 한 줄을 같은 칸으로 잡아, 도착하며 아래 목록을 밀지 않게 한다.
 * `recommended` 는 「추천 팀부터 보여 줘요」 줄 자리다(내 정보로 추천이 붙을 수 있는 사람에게만).
 * 지난 방문에 줄이 비어 있었다면 `<html>` 속성이 이 자리를 숨긴다(`lib/teams-recruit-strip-hint.ts`).
 */
export function TeamRecruitingStripSkeleton({ recommended }: { readonly recommended: boolean }) {
  return (
    <div className="tm-my-team-section tm-recruit-strip tm-recruit-strip-reserve" aria-hidden="true">
      <div className="tm-recruit-strip-head">
        <div className="tm-skeleton tm-recruit-strip-title-skeleton" />
      </div>
      {recommended ? (
        <p className="tm-text-caption tm-recruit-strip-sub"><span className="tm-skeleton tm-recruit-strip-sub-skeleton" /></p>
      ) : null}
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
  const applicants = strip.applicantCount !== undefined && strip.applicantCount > 0 ? ` · ${strip.applicantCount}명 지원` : '';
  const row = (
    <span className="tm-team-recruit-strip-row">
      <span className="tm-team-recruit-dot" aria-hidden="true" />
      <span className="tm-team-recruit-strip-title">팀원 모집 중</span>
      <span className="tm-team-recruit-strip-sub tab-num">{positions}{age}{applicants}</span>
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
