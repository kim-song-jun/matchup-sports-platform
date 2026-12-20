'use client';

import Link from 'next/link';
import { useId } from 'react';
import { UserPlus } from 'lucide-react';
import { TeamAvatar } from '@/components/v1-ui/team-avatar';
import { ChevronRightIcon } from '@/components/v1-ui/icons';
import { gaClick } from '@/lib/click-analytics';
import { toKstDateString } from '@/lib/kst-calendar';
import type { V1Profile, V1RecruitmentAgeGroup, V1RecruitingTeam, V1Sport, V1TeamDetail } from '@/types/api';
import { ageGroupFromBirthDate, recruitmentDaysLeft, recruitmentPositionsLabel } from './team-recruitment-sheet';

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
  /** '내 포지션(아라)을 구하는 팀부터' 의 괄호 안 — 고른 종목(없으면 주 종목)의 주 포지션 이름. */
  myPositionLabel?: string;
};

/**
 * 모집 목록의 '추천 먼저' 기준. 서버는 사용자 설정을 읽지 않으므로 화면이 프로필에서 꺼내 쿼리로 보낸다.
 * 종목마다 주 포지션이 따로 있어 전부 보내고, 안내 문구의 이름은 고른 종목(없으면 주 종목) 것을 쓴다.
 * 2026-12-19: 내 종목(같은 종목의 포지션 무관 팀도 추천)과 나이대(팀이 정한 나이대 안일 때만 추천)도 보낸다.
 */
export function recruitingPreferences({ profileSports, birthDate, masterSports, provinceId, sportId, now = new Date() }: {
  profileSports: V1Profile['sports'] | undefined;
  birthDate?: string | null;
  now?: Date;
  masterSports: ReadonlyArray<V1Sport>;
  provinceId?: string;
  sportId?: string;
}): RecruitingPreferences {
  const withPosition = (profileSports ?? []).filter((sport) => Boolean(sport.preferredPosition));
  const codes = [...new Set(withPosition.map((sport) => sport.preferredPosition as string))];
  const labelSource = sportId
    ? withPosition.find((sport) => sport.sportId === sportId)
    : withPosition.find((sport) => sport.primary) ?? withPosition[0];
  const myPositionLabel = labelSource
    ? masterSports.find((sport) => sport.id === labelSource.sportId)?.positionOptions?.find((option) => option.code === labelSource.preferredPosition)?.label
    : undefined;
  const sportIds = [...new Set((profileSports ?? []).map((sport) => sport.sportId))];
  return {
    preferPositions: codes.length ? codes.join(',') : undefined,
    preferSportIds: sportIds.length ? sportIds.join(',') : undefined,
    preferAgeGroup: ageGroupFromBirthDate(birthDate, toKstDateString(now)),
    preferRegionId: provinceId,
    myPositionLabel,
  };
}

/**
 * '내 포지션·내 지역 먼저' 기준을 아직 읽는 중인지. 읽는 동안만 기다려 모집 목록을 한 번만 부른다.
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
    daysLeft,
    endingSoon: daysLeft <= RECRUITING_ENDING_SOON_DAYS,
    note: team.recruitment.message?.trim() || team.introductionPreview?.trim() || '',
    message: team.recruitment.message?.trim() ?? '',
  };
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
          {card.myPosition ? <span className="tm-badge tm-badge-green tm-recruit-card-mine">내 포지션</span> : null}
          <span className="tm-recruit-card-seek-text">{recruitingSeekingText(card.positionsLabel)}</span>
        </span>
        <span className="tm-text-caption tm-recruit-card-note line-clamp-1">{card.note}</span>
      </span>
      <ChevronRightIcon size={18} aria-hidden="true" className="tm-recruit-card-chevron" />
    </Link>
  );
}

/**
 * /teams 가로 줄의 작은 세로 타일(폭 고정 — 팀이 하나여도 늘어나지 않는다). 로고·이름 한 줄·구하는 포지션 한 줄이고,
 * 오른쪽 위에 '추천'(내 포지션을 구하는 팀, 초록)과 마감 임박 D-N(주황, 7일 이하만) 배지를 세로로 쌓는다.
 * 이름 아래에는 팀장이 모집을 켤 때 적은 설명을 두 줄까지 보여 준다 — 팀 소개로 대신 채우지 않고, 없으면 비워 둔다.
 * 구하는 포지션 줄은 파란 사람+ 아이콘을 앞에 두고 타일 맨 아래에 맞춘다(2026-12-17 사용자 선택).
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
              <span className="tm-badge tm-badge-green tm-recruit-tile-badge">
                <span aria-hidden="true">추천</span>
                <span className="sr-only">내 포지션 추천</span>
              </span>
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
        <UserPlus size={14} strokeWidth={2.4} aria-hidden="true" className="tm-recruit-tile-pos-icon" />
        <span className="tm-recruit-tile-pos-text">{card.positionsLabel}</span>
      </span>
    </Link>
  );
}

export type RecruitingStripModel = {
  total: number;
  cards: RecruitingCardModel[];
  moreHref: string;
  myPositionLabel?: string;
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
      {strip.myPositionLabel ? (
        <p className="tm-text-caption tm-recruit-strip-sub">내 포지션({strip.myPositionLabel})을 구하는 팀부터 보여 줘요</p>
      ) : null}
      <div className="tm-recruit-strip-row">
        {strip.cards.map((card, index) => <RecruitingStripTile key={card.id} card={card} position={index + 1} />)}
      </div>
    </section>
  );
}

export type TeamRecruitStripModel = {
  /** 구하는 포지션 이름. 빈 배열은 '포지션 무관'. */
  positionLabels: string[];
  /** 이번 모집을 시작한 뒤 들어온 가입 신청 수. 옛 응답에는 없을 수 있다(그때 지원 수는 숨긴다). */
  applicantCount?: number;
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
  };
}

/**
 * 팀 상세 홈 맨 위 한 줄 띠 — "팀원 모집 중 · 골키퍼·공격수 · 3명 지원"(2026-12-18 사용자 확정).
 * 큰 카드 대신 한 줄로만 알리고, 남은 일수는 보이지 않는다. 지원 수가 0이면 "지원 N명" 자리를 비운다.
 */
export function TeamRecruitStrip({ strip, bare = false }: { readonly strip: TeamRecruitStripModel; readonly bare?: boolean }) {
  const positions = strip.positionLabels.length === 0 ? '포지션 무관' : strip.positionLabels.join('·');
  const applicants = strip.applicantCount !== undefined && strip.applicantCount > 0 ? ` · ${strip.applicantCount}명 지원` : '';
  return (
    <section aria-label="팀원 모집" className={`tm-team-recruit-strip${bare ? ' tm-team-recruit-strip-bare' : ''}`}>
      <span className="tm-team-recruit-dot" aria-hidden="true" />
      <span className="tm-team-recruit-strip-title">팀원 모집 중</span>
      <span className="tm-team-recruit-strip-sub tab-num">{positions}{applicants}</span>
    </section>
  );
}
