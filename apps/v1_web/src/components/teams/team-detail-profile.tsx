'use client';

/**
 * 팀 상세 개편(2026-11-26) 조각들.
 *
 * - `TeamDetailHeader`: 로고·팀명·칩·숫자 3칸. 모바일은 본문 맨 위, 데스크톱은 왼쪽 본문 열 맨 위.
 * - `TeamDetailCompactBar`: 모바일에서 헤더가 상단바 뒤로 지나가면 상단바 바로 아래에 한 줄로 남는다.
 *   헤더 자체를 sticky 로 줄이면 본문 높이가 바뀌어 스크롤 위치가 튄다 — 헤더는 그대로 흐르게 두고
 *   별도의 고정 줄을 띄운다.
 * - `TeamIntroSection` · `TeamJoinConditions` · `TeamActivitySection`: 예전 "팀 기본 정보" 카드를
 *   읽는 순서대로 나눈 것. 헤더에 이미 있는 팀명·종목·지역은 다시 적지 않는다.
 * - `TeamParticipationSection`: 매치·리그·대회를 밑줄 탭 하나로 묶는다.
 */

import Link from 'next/link';
import type { CSSProperties, KeyboardEvent, ReactNode, RefObject } from 'react';
import { useEffect, useId, useRef, useState } from 'react';
import { CalendarDays, MapPin } from 'lucide-react';
import { readTopbarHeight } from '@/components/v1-ui/focus-below-topbar';
import { FitTextLines } from '@/components/v1-ui/fit-text-lines';
import { ShareIcon } from '@/components/v1-ui/icons';
import { SectionTitle } from '@/components/v1-ui/primitives';
import { TeamAvatar } from '@/components/v1-ui/team-avatar';
import { optimizedCssUrl } from '@/lib/assets';
import { resolveTeamLogoUrl } from '@/lib/team-logo-presets';
import { getSportAccent } from '@/lib/v1-sport-accent';

export type TeamDetailStat = {
  key: string;
  value: ReactNode;
  label: string;
  /** 스크린리더용 한 문장 — 숫자와 단위가 시각적으로 나뉘어 있어 그대로 읽히면 어색하다. */
  ariaLabel: string;
  href?: string;
};

type HeaderTeam = {
  id: string;
  name: string;
  logoUrl?: string | null;
  coverImageUrl?: string | null;
  sport: string;
  region: string;
  /** 모바일 축소 상단 바의 바탕색을 고르는 종목 코드. 모르는 값이면 회색. 헤더 띠에는 쓰지 않는다. */
  sportCode?: string;
};

// 헤더 로고(TeamAvatar size="xl")의 높이 — 이름 묶음이 이 높이를 넘지 않게 맞춘다. TeamAvatar 의 xl 과 같은 값이다.
const TEAM_LOGO_SIZE_PX = 72;

// 커버 배너 요청 폭. 데스크톱 본문 열(최대 약 760px)도 600 기준(2배 → 1200 단계)이면 장식용 배너로 충분하고,
// 760 으로 잡으면 2배가 1920 단계로 넘어가 모바일까지 큰 사진을 받는다 — 예전 상세 히어로와 같은 값이다.
const TEAM_COVER_BANNER_WIDTH = 600;

// 사진이 없을 때 헤더 띠에 번지게 까는 팀 로고 요청 폭. 4px 만 흐리고 띠(최대 약 760px)로 늘려 쓰므로 작은 원본이면 충분하다.
const TEAM_LOGO_BACKDROP_WIDTH = 256;

/** 조건 칩 글자를 해시태그로 — 공백은 붙인다(`성별 무관` → `성별무관`). # 는 TeamHashtag 가 따로 그린다. */
export function teamHashtagLabel(text: string): string {
  return text.replace(/\s+/g, '');
}

/** `#글자` 한 칸 — # 는 장식이라 스크린리더가 읽지 않게 한다. */
function TeamHashtag({ text, className }: { text: string; className: string }) {
  return (
    <li className={className}>
      <span aria-hidden="true">#</span>
      {teamHashtagLabel(text)}
    </li>
  );
}

/**
 * 작은 상단 바의 종목 색 — 2026-11-27 사용자 확정 A안으로 배너 종목 색을 옅게 이어받았고, 2026-12-16 헤더 띠에서
 * 종목 색을 뺀 뒤에도 상단 바는 그대로 둔다(사용자 결정). 바탕은 종목 배지 바탕,
 * 요약 줄은 종목 배지 글자색이다(배지와 같은 조합이라 대비가 검증돼 있다).
 */
export function sportCompactBarStyle(sportCode: string | undefined): CSSProperties {
  const accent = getSportAccent(sportCode ?? '');
  return { '--team-accent-soft': accent.badgeBg, '--team-accent-text': accent.badgeText } as CSSProperties;
}

export function TeamDetailHeader({
  team,
  chips,
  stats,
  onShare,
  nameAs = 'div',
  headerRef,
  footnote,
  badge,
  alertChip,
  action,
}: {
  team: HeaderTeam;
  chips: string[];
  stats: TeamDetailStat[];
  onShare: () => void;
  /** 숫자 칸 아래 한 줄 — 받은 후기에서 가장 많이 꼽힌 태그. */
  footnote?: ReactNode;
  /** 조건 칩 맨 앞의 강조 칩 — 만든 지 3개월 미만이면 '신생팀'. */
  badge?: string;
  /**
   * 조건 칩 끝의 주의 칩 — 가입을 받지 않는 예외(모집 마감·정원 마감). 회색 조건 칩과 섞이지 않게 주황으로
   * 둔다(2026-11-27 사용자 확정 A안). 색만으로 말하지 않는다 — 칩은 항상 글자를 담는다.
   */
  alertChip?: string;
  /** 공유 버튼 대신 둘 버튼 — 운영진의 ⋯ 팀 관리 메뉴(공유는 그 메뉴 안으로 들어간다). */
  action?: ReactNode;
  /** 데스크톱은 h2, 모바일은 sr-only h1 과 겹치지 않게 aria-hidden div. */
  nameAs?: 'h2' | 'div';
  headerRef?: RefObject<HTMLElement | null>;
}) {
  // 사진이 없으면 로고(저장한 로고, 없으면 팀 id 로 정해지는 기본 로고)를 번지게 깐다. 로고도 없으면 번짐 없이 중립 면이다.
  const backdropLogoUrl = team.coverImageUrl ? null : resolveTeamLogoUrl({ teamId: team.id, logoUrl: team.logoUrl });
  return (
    <section ref={headerRef} className="tm-team-profile" aria-label="팀 정보">
      {/* 헤더 띠 — 사진 유무와 상관없이 같은 크기이고 종목 색은 쓰지 않는다(2026-12-16 사용자 확정).
          사진이 있으면 사진을 깔고(아래 60% 가 카드 면으로 번짐), 없으면 팀 로고를 조금만 번지게 깐다(아래 60% 번짐). */}
      {team.coverImageUrl ? (
        <div
          className="tm-team-profile-cover tm-team-profile-cover-photo"
          aria-hidden="true"
          style={{ backgroundImage: optimizedCssUrl(team.coverImageUrl, TEAM_COVER_BANNER_WIDTH) }}
        />
      ) : (
        <div className="tm-team-profile-cover tm-team-profile-cover-logo" aria-hidden="true">
          {backdropLogoUrl ? (
            <div className="tm-team-profile-cover-blur" style={{ backgroundImage: optimizedCssUrl(backdropLogoUrl, TEAM_LOGO_BACKDROP_WIDTH) }} />
          ) : null}
        </div>
      )}
      {/* 공유(운영진은 ⋯ 팀 관리 메뉴) — 이름 줄이 아니라 배너 오른쪽 위에 둔다. 이름 줄에 두면 360 폭에서 이름 칸이
          138px만 남아 7글자 이름도 두 줄로 밀렸다(2026-11-30 alpha 실측, 사용자 확정 B안). */}
      <div className="tm-team-profile-corner">
        {action ?? (
          <button className="tm-btn tm-btn-icon tm-btn-ghost tm-team-profile-share" type="button" aria-label="가입 신청 공유하기" title="가입 신청 공유하기" onClick={onShare}>
            <ShareIcon size={20} />
          </button>
        )}
      </div>
      <div className="tm-team-profile-main">
        <div className="tm-team-profile-identity">
          {/* 로고는 배너에 반쯤 걸친다(흰 테두리로 배너와 떼어 낸다). */}
          <span className="tm-team-profile-logo">
            <TeamAvatar teamId={team.id} name={team.name} logoUrl={team.logoUrl} size="xl" />
          </span>
          <div className="tm-team-profile-text">
            {/* 이름은 두 줄까지, 이름·종목/지역·해시태그를 합친 높이가 로고 높이를 넘지 않게 글자 크기를 줄인다. */}
            <FitTextLines as={nameAs} className="tm-team-profile-name" maxLines={2} maxBlockHeightPx={TEAM_LOGO_SIZE_PX} aria-hidden={nameAs === 'div' ? true : undefined}>{team.name}</FitTextLines>
            <div className="tm-text-caption tm-team-profile-meta">{[team.sport, team.region].filter(Boolean).join(' · ')}</div>
            {/* 해시태그는 종목·지역 줄 바로 아래 — 이름 묶음 전체가 로고와 세로 가운데에 놓인다(2026-12-16 사용자 확정 B안). */}
            {chips.length || badge || alertChip ? (
              <ul className="tm-team-profile-chips" aria-label="팀 조건">
                {/* 배지가 아니라 #해시태그 글자다. 신생팀은 파랑, 주의는 주황 굵은 글씨 —
                    색만으로 말하지 않는다(글자가 항상 같이 있다). */}
                {badge ? <TeamHashtag text={badge} className="tm-team-profile-chip tm-team-profile-chip-badge" /> : null}
                {chips.map((chip) => (
                  <TeamHashtag key={chip} text={chip} className="tm-team-profile-chip" />
                ))}
                {alertChip ? <TeamHashtag text={alertChip} className="tm-team-profile-chip tm-team-profile-chip-alert" /> : null}
              </ul>
            ) : null}
          </div>
        </div>
      </div>
      <ul className="tm-team-profile-stats" aria-label="팀 활동 요약">
        {stats.map((stat) => {
          const body = (
            <>
              <span className="tm-team-profile-stat-value" aria-hidden="true">{stat.value}</span>
              <span className="tm-team-profile-stat-label" aria-hidden="true">{stat.label}</span>
              <span className="sr-only">{stat.ariaLabel}</span>
            </>
          );
          return (
            <li key={stat.key}>
              {stat.href ? (
                <Link className="tm-team-profile-stat tm-pressable" href={stat.href}>{body}</Link>
              ) : (
                <div className="tm-team-profile-stat">{body}</div>
              )}
            </li>
          );
        })}
      </ul>
      {footnote ? <p className="tm-text-caption tm-team-profile-footnote">{footnote}</p> : null}
    </section>
  );
}

/**
 * 모바일 축소 헤더. 위 헤더가 상단바 아래로 완전히 지나가면 나타난다. 같은 정보를 한 번 더 읽지 않도록
 * 스크린리더에서는 숨긴다(헤더가 이미 같은 내용을 담고 있다).
 */
export function TeamDetailCompactBar({
  targetRef,
  team,
  summary,
}: {
  targetRef: RefObject<HTMLElement | null>;
  team: Pick<HeaderTeam, 'id' | 'name' | 'logoUrl' | 'sportCode'>;
  summary: string;
}) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const target = targetRef.current;
    if (!target || typeof IntersectionObserver === 'undefined') return;
    // 상단바에 가려진 부분은 보이지 않는 것으로 친다 — rootMargin 은 CSS 변수를 못 읽어 px 로 넘긴다.
    const topbar = readTopbarHeight();
    const observer = new IntersectionObserver(
      ([entry]) => setVisible(!entry.isIntersecting && entry.boundingClientRect.top < topbar),
      { rootMargin: `-${topbar}px 0px 0px 0px`, threshold: 0 },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [targetRef]);
  return (
    <div className="tm-team-compact-bar tm-hide-desktop" style={sportCompactBarStyle(team.sportCode)} data-visible={visible ? 'true' : 'false'} aria-hidden="true">
      <TeamAvatar teamId={team.id} name={team.name} logoUrl={team.logoUrl} size="md" />
      <div className="tm-team-compact-bar-text">
        <div className="tm-team-compact-bar-name">{team.name}</div>
        <div className="tm-text-caption tm-team-compact-bar-summary">{summary}</div>
      </div>
    </div>
  );
}

/** 팀 소개. `clamp` 면 4줄까지만 보이고, 넘칠 때만 더보기를 둔다(모바일). 데스크톱은 전부 보인다. */
export function TeamIntroSection({ text, clamp = false }: { text: string; clamp?: boolean }) {
  const bodyRef = useRef<HTMLParagraphElement>(null);
  const bodyId = useId();
  const [open, setOpen] = useState(false);
  const [overflowing, setOverflowing] = useState(false);
  const trimmed = text.trim();
  useEffect(() => {
    const body = bodyRef.current;
    if (!clamp || !body) return;
    setOverflowing(body.scrollHeight > body.clientHeight + 1);
  }, [clamp, trimmed]);
  return (
    <section className="tm-team-section">
      <SectionTitle title="팀 소개" />
      {trimmed ? (
        <>
          <p
            ref={bodyRef}
            id={bodyId}
            className={`tm-text-body tm-team-intro-text${clamp && !open ? ' tm-team-intro-text-clamped' : ''}`}
          >
            {trimmed}
          </p>
          {clamp && (overflowing || open) ? (
            <button
              type="button"
              className="tm-team-intro-more"
              aria-expanded={open}
              aria-controls={bodyId}
              onClick={() => setOpen((value) => !value)}
            >
              {open ? '접기' : '더보기'}
            </button>
          ) : null}
        </>
      ) : (
        <p className="tm-text-caption">아직 팀 소개가 없어요.</p>
      )}
    </section>
  );
}

export type TeamConditionRow = { label: string; value: string; muted?: boolean };

/** 가입 조건 — 라벨 왼쪽, 값 오른쪽. 데스크톱에서는 오른쪽 고정 카드 안에 들어간다(`bare`). */
export function TeamJoinConditions({ rows, bare = false }: { rows: TeamConditionRow[]; bare?: boolean }) {
  const list = (
    <dl className="tm-team-kv">
      {rows.map((row) => (
        <div key={row.label} className="tm-team-kv-row">
          <dt>{row.label}</dt>
          <dd className={row.muted ? 'tm-team-kv-muted' : undefined}>{row.value}</dd>
        </div>
      ))}
    </dl>
  );
  if (bare) {
    return (
      <div>
        <div className="tm-text-body-lg tm-team-side-title">가입 조건</div>
        {list}
      </div>
    );
  }
  return (
    <section className="tm-team-section">
      <SectionTitle title="가입 조건" />
      {list}
    </section>
  );
}

export type TeamActivityRows = {
  /** 요일 · 시간대 · 빈도. 비어 있으면 '활동 일정 미정'. */
  schedule: string;
  /** 활동 유형(정기 모임, 친선 경기 …). */
  types: string;
  region: string;
  /** 팀이 적은 활동 지역·메모. */
  area: string;
};

/** 활동 정보 — 아이콘 두 줄(언제 / 어디서). 모바일·데스크톱 같은 모양. */
export function TeamActivitySection({ rows }: { rows: TeamActivityRows }) {
  return (
    <section className="tm-team-section">
      <SectionTitle title="활동 정보" />
      <ul className="tm-team-activity">
        <li className="tm-team-activity-row">
          <CalendarDays size={20} aria-hidden="true" className="tm-team-activity-icon" />
          <div>
            <div className={`tm-text-label${rows.schedule ? '' : ' tm-team-kv-muted'}`}>{rows.schedule || '활동 일정 미정'}</div>
            {rows.types ? <div className="tm-text-caption tm-team-activity-sub">{rows.types}</div> : null}
          </div>
        </li>
        <li className="tm-team-activity-row">
          <MapPin size={20} aria-hidden="true" className="tm-team-activity-icon" />
          <div>
            <div className="tm-text-label">{rows.region || '지역 미정'}</div>
            {rows.area ? <div className="tm-text-caption tm-team-activity-sub">{rows.area}</div> : null}
          </div>
        </li>
      </ul>
    </section>
  );
}

export type TeamParticipationItem = {
  key: string;
  href: string;
  title: string;
  sub: string;
  status?: { label: string; badgeClass: string };
};

export type TeamParticipationTab = {
  key: 'match' | 'league' | 'tournament';
  label: string;
  count: number;
  state: 'loading' | 'error' | 'ready';
  content: ReactNode;
  /** 목록 아래 "전체 보기" 같은 링크. */
  footer?: ReactNode;
};

/** 참가 중인 경기 탭은 처음에 이만큼만 보이고 나머지는 [자세히 보기]로 펼친다(2026-11-27 사용자 확정). */
export const PARTICIPATION_PREVIEW_LIMIT = 5;

/**
 * 목록을 앞 5개로 자르고, 넘치면 [자세히 보기 (+N)] / [접기] 버튼을 준다. 공개 목록(TeamParticipationList)과
 * 팀원용 신청 목록(TeamCompetitionEntryList)이 같이 쓴다.
 */
export function useParticipationPreview<T>(items: T[]) {
  const [expanded, setExpanded] = useState(false);
  const listId = useId();
  const hiddenCount = items.length - PARTICIPATION_PREVIEW_LIMIT;
  const shown = expanded || hiddenCount <= 0 ? items : items.slice(0, PARTICIPATION_PREVIEW_LIMIT);
  const toggle =
    hiddenCount > 0 ? (
      <button
        type="button"
        className="tm-btn tm-btn-md tm-btn-neutral tm-btn-block tm-team-participation-more"
        aria-expanded={expanded}
        aria-controls={listId}
        onClick={() => setExpanded((value) => !value)}
      >
        {expanded ? '접기' : `자세히 보기 (+${hiddenCount})`}
      </button>
    ) : null;
  return { listId, shown, toggle };
}

/** 링크 카드 목록 — 매치·공개 리그·공개 대회가 같은 모양을 쓴다. */
export function TeamParticipationList({ items }: { items: TeamParticipationItem[] }) {
  const { listId, shown, toggle } = useParticipationPreview(items);
  return (
    <>
      <ul id={listId} className="tm-team-participation-list">
        {shown.map((item) => (
          <li key={item.key}>
            <Link className="tm-list-row tm-pressable tm-team-participation-row" href={item.href}>
              <span className="tm-team-participation-text">
                <span className="tm-text-label tm-team-participation-title">{item.title}</span>
                {item.sub ? <span className="tm-text-caption">{item.sub}</span> : null}
              </span>
              {item.status ? (
                // 색만으로 상태를 말하지 않는다 — 배지는 항상 글자를 담는다.
                <span className={`tm-badge ${item.status.badgeClass} tm-team-participation-badge`}>{item.status.label}</span>
              ) : null}
            </Link>
          </li>
        ))}
      </ul>
      {toggle}
    </>
  );
}

/** 비어 있는 탭 안에 보이는 안내 — 탭은 항상 셋 다 보이므로 탭마다 따로 말한다. */
const PARTICIPATION_EMPTY: Record<TeamParticipationTab['key'], { title: string; sub: string }> = {
  match: { title: '모집 중인 매치가 없어요', sub: '이 팀이 매치를 열면 여기서 볼 수 있어요.' },
  league: { title: '참가 중인 리그가 없어요', sub: '이 팀이 리그에 참가하면 여기서 볼 수 있어요.' },
  tournament: { title: '참가 중인 대회가 없어요', sub: '이 팀이 대회에 참가하면 여기서 볼 수 있어요.' },
};

/**
 * 참가 중인 경기 — 매치·리그·대회 밑줄 탭. 탭은 비어 있어도 항상 셋 다 보인다(2026-11-27 사용자 확정) —
 * 빈 탭은 탭 안에 안내를 보인다. 처음에는 내용이 있는 첫 탭을, 셋 다 비었으면 첫 탭(매치)을 연다.
 * 탭은 좌우 화살표로도 옮길 수 있다.
 */
export function TeamParticipationSection({ tabs }: { tabs: TeamParticipationTab[] }) {
  const baseId = useId();
  const [selected, setSelected] = useState<TeamParticipationTab['key'] | null>(null);
  const active = tabs.find((tab) => tab.key === selected) ?? tabs.find((tab) => tab.state === 'ready' && tab.count > 0) ?? tabs[0];
  const tabRefs = useRef(new Map<string, HTMLButtonElement>());

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    event.preventDefault();
    const index = tabs.findIndex((tab) => tab.key === active?.key);
    const next = tabs[(index + (event.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
    setSelected(next.key);
    tabRefs.current.get(next.key)?.focus();
  };

  return (
    <section className="tm-team-section">
      <SectionTitle title="참가 중인 경기" />
      {active ? (
        <>
          <div className="tm-team-tabs" role="tablist" aria-label="참가 중인 경기 종류">
            {tabs.map((tab) => {
              const isActive = tab.key === active.key;
              return (
                <button
                  key={tab.key}
                  ref={(node) => {
                    if (node) tabRefs.current.set(tab.key, node);
                    else tabRefs.current.delete(tab.key);
                  }}
                  id={`${baseId}-tab-${tab.key}`}
                  type="button"
                  role="tab"
                  className="tm-team-tab"
                  aria-selected={isActive}
                  aria-controls={`${baseId}-panel-${tab.key}`}
                  tabIndex={isActive ? 0 : -1}
                  onClick={() => setSelected(tab.key)}
                  onKeyDown={onKeyDown}
                >
                  {tab.label}
                  {tab.state === 'ready' ? <span className="tm-team-tab-count">{tab.count}</span> : null}
                </button>
              );
            })}
          </div>
          {/* key — 탭을 바꾸면 패널을 새로 그려 [자세히 보기]로 펼친 상태가 다른 탭으로 옮겨 가지 않게 한다. */}
          <div key={active.key} id={`${baseId}-panel-${active.key}`} role="tabpanel" aria-labelledby={`${baseId}-tab-${active.key}`}>
            {active.state === 'ready' && active.count === 0 ? (
              // grey50 지면 위 캡션 — 다른 틴트 카드처럼 tm-on-tint 로 보조 글자 대비를 올린다.
              <div className="tm-card tm-on-tint tm-team-participation-empty">
                <div className="tm-text-label">{PARTICIPATION_EMPTY[active.key].title}</div>
                <div className="tm-text-caption">{PARTICIPATION_EMPTY[active.key].sub}</div>
              </div>
            ) : (
              <>
                {active.content}
                {active.footer}
              </>
            )}
          </div>
        </>
      ) : null}
    </section>
  );
}

/** 탭 안의 불러오는 중 자리. */
export function TeamParticipationSkeleton({ label }: { label: string }) {
  return (
    <div className="tm-team-participation-list" aria-busy="true" aria-label={label}>
      {[0, 1].map((i) => (
        <div key={i} className="tm-review-skeleton tm-team-participation-skeleton" aria-hidden="true" />
      ))}
    </div>
  );
}
