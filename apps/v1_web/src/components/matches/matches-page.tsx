'use client';

import { MatchParticipationActions } from './match-participation-actions';
import Link from 'next/link';
import type { ChangeEvent, FocusEvent } from 'react';
import { useRef, useState } from 'react';
import { useShellOverride } from '@/components/v1-ui/shell-override';
import { useCreateCtaSpace } from '@/components/v1-ui/use-create-cta-space';
import { Card, EmptyState, ErrorState, InfoRow, ListItem } from '@/components/v1-ui/primitives';
import { Button } from '@/components/v1-ui/button';
import { ChevronLeftIcon, FilterIcon, PlusIcon, SearchIcon, ShareIcon } from '@/components/v1-ui/icons';
import { PageSkeleton } from '@/components/v1-ui/page-skeleton';
import { optimizedCssUrl, responsiveBackgroundImageVars } from '@/lib/assets';
import { SportIllustration } from '@/components/v1-ui/sport-illustration';
import { MatchTypeSegment } from '@/components/v1-ui/match-type-segment';
import { ListRegionNotice } from '@/components/v1-ui/list-region-notice';
import { ListRegionHold } from '@/components/v1-ui/list-region-hold';
import { ListSummaryCounts } from '@/components/v1-ui/list-summary-counts';
import { BottomSheet } from '@/components/v1-ui/bottom-sheet';
import { CreateField, FieldErrorText, GenderRuleSelector, MissingFieldsBanner } from '@/components/v1-ui/create-form-fields';
import type {
  MatchCardModel,
  MatchCreateViewModel,
  MatchDetailViewModel,
  MatchListViewModel,
  MatchStateViewModel,
} from './matches.types';
import { ReportMenu } from '@/components/report/report-menu';
import { AppBackLink } from '@/components/v1-ui/app-back-link';
import { PlaceCard } from '@/components/v1-ui/place-card';
import { PlacePicker } from '@/components/v1-ui/place-picker';
import { RequiredFieldsNote, RequiredMark } from '@/components/v1-ui/required-mark';
import { MATCH_TEXT_LIMITS } from '@/lib/create-form-limits';
import { PLACE_NAME_MAX_LENGTH } from '@/lib/place';
import type { V1MatchApiStatus, V1PlaceView } from '@/types/api';
import { extractErrorMessage } from '@/lib/error-message';
import { matchGenderRuleLabel } from '@/lib/v1-status-labels';
import { gaClick } from '@/lib/click-analytics';
import { isMatchFieldRequired, type MatchFieldKey } from './matches.validation';

/*
 * 사진이 그려지는 자리의 가장 넓은 CSS 폭(px). optimizedCssUrl 이 2배 밀도 폭으로 올려 받는다.
 * 상세 히어로는 데스크톱에서 1072px 까지 가지만 2배(2144)면 3840 폭으로 올림되므로 1920 폭에 맞춘다(대회 홍보 배너와 같다).
 * 휴대폰·태블릿은 앱 프레임 상한 600px 라 1200 폭으로 충분하다.
 */
const MATCH_ROW_THUMB_PX = 96; // .tm-match-row-thumb
const MATCH_LIST_MEDIA_PX = 320; // .tm-match-rail-h > * (≥1024px)
const MATCH_DETAIL_HERO_NARROW_PX = 600; // .tm-match-detail-hero <1024px → 1200 폭
const MATCH_DETAIL_HERO_WIDE_PX = 960; // .tm-match-detail-hero ≥1024px → 1920 폭
const MATCH_CREATE_PREVIEW_PX = 600; // .tm-match-create-shell 최대 폭

/**
 * 종목 한국어 레이블 → 인디케이터 dot CSS 색상.
 * getSportAccent(code)는 영문 코드 기준이라 여기서 인라인 매핑.
 * 미매핑 종목은 grey400 fallback으로 안전하게 처리한다.
 */
function sportDotColor(sportLabel: string): string {
  const map: Record<string, string> = {
    풋살: 'var(--blue500)',
    축구: 'var(--blue500)',
    수영: 'var(--blue500)',
    배구: 'var(--blue500)',
    농구: 'var(--orange500)',
    야구: 'var(--orange500)',
    러닝: 'var(--green500)',
    배드민턴: 'var(--green500)',
    테니스: 'var(--green500)',
    사이클: 'var(--green500)',
    골프: 'var(--green500)',
  };
  return map[sportLabel] ?? 'var(--grey400)';
}

/**
 * [P2 마이크로인터랙션] 매치 만들기 완료 체크 아이콘 — globals.css .tm-complete-check 키프레임 활용.
 * reduced-motion 환경: 0.18s fade-in만 적용 (globals.css에서 자동 처리).
 */
/**
 * [P0/P1 아이콘+컬러] 상태 아이콘 — 색상만으로 상태를 구분하지 않도록 아이콘+텍스트 병행 (WCAG 1.4.1).
 */
function StatusIcon({ tone }: { tone: 'orange' | 'green' | 'grey' }) {
  if (tone === 'green') {
    return (
      <svg width="15" height="15" viewBox="0 0 15 15" fill="none" aria-hidden="true" style={{ flexShrink: 0 }}>
        <circle cx="7.5" cy="7.5" r="7.5" fill="var(--tint-green)" />
        <path d="M4 7.5L6.5 10L11 5" stroke="var(--green500)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  if (tone === 'grey') {
    return (
      <svg width="15" height="15" viewBox="0 0 15 15" fill="none" aria-hidden="true" style={{ flexShrink: 0 }}>
        <circle cx="7.5" cy="7.5" r="7.5" fill="var(--tint-grey)" />
        <path d="M4.5 7.5H10.5" stroke="var(--text-muted)" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg width="15" height="15" viewBox="0 0 15 15" fill="none" aria-hidden="true" style={{ flexShrink: 0 }}>
      <circle cx="7.5" cy="7.5" r="7.5" fill="var(--tint-orange)" />
      <path d="M7.5 4.5V8" stroke="var(--orange700)" strokeWidth="1.5" strokeLinecap="round" />
      <circle cx="7.5" cy="10.5" r="0.75" fill="var(--orange700)" />
    </svg>
  );
}

export function MatchListPageView({ model }: { model: MatchListViewModel }) {
  // 셸 승격(U27): title/activeTab/topBar는 route-chrome/fragments/matches.ts로 옮겼다.
  // floatingSlot(매치 만들기 FAB)은 이 화면 성공 분기에서만 필요한 런타임 슬롯이라 override로
  // 밀어넣는다(§1b, home-page.tsx의 동일 패턴 참조).
  // 필터 시트가 열려 있으면 FAB 이 시트 하단 버튼·칩을 가리므로 올리지 않는다.
  useShellOverride({ floatingSlot: model.filterSheet?.open ? undefined : <MatchCreateFloatingButton /> });
  return (
    <>
      {/* Desktop-only page header with inline "매치 만들기" CTA */}
      <div className="tm-match-desktop-header tm-show-desktop">
        <h1 className="tm-text-heading tm-match-desktop-header-title">매치</h1>
        <Link className="tm-match-desktop-create-btn" href="/matches/new/sport" aria-label="새 매치 만들기" {...gaClick('match_create_start')}>
          <PlusIcon size={18} strokeWidth={2.5} aria-hidden="true" />
          매치 만들기
        </Link>
      </div>
      <MatchSearchBar query={model.query} filterCount={model.filterCount} search={model.search} filterHref={model.filterHref} />
      <MatchTypeSegment active="personal" personalCount={!model.isLoading ? model.summary.count : undefined} />
      {/* 결과가 0건일 때만 tm-list-empty — 카드가 있는 평소 레이아웃은 건드리지 않는다. */}
      <div className={`tm-match-list${!model.isLoading && model.matches.length === 0 ? ' tm-list-empty' : ''}`}>
        <SportSelector sports={model.sports} />
        <div className="tm-match-summary-row">
          {/* 이 화면의 유일한 헤딩이다 — 데스크톱 전용 헤더(.tm-match-desktop-header)가
              모바일에서 display:none 이라 그 안의 h1 이 접근성 트리에서 빠진다.
              줄을 더하지 않고 요약 행 안에서 제목 역할을 한다(2026-09-07 사용자 확정). */}
          <h2 className="tm-list-scope-heading">{model.summary.label}</h2>
          {/* summary.urgent = status==='open'(모집중) 매치 수 — '마감'은 의미 반대였음(WS11 Rank6) */}
          <ListSummaryCounts summary={model.summary} />
        </div>
        <ListRegionNotice notice={model.regionPriorityNotice} />
        {/* team-matches-page.tsx #5와 동일 — 로딩 중(isLoading)엔 PageSkeleton, 완료 후
            비어 있으면 EmptyState. 이 분기 없이는 필터를 바꿔 새 쿼리가 도는 동안에도
            "조건에 맞는 매치가 없어요"가 잠깐 뜬다(실제로는 아직 응답을 못 받은 상태). */}
        {model.isLoading ? (
          <PageSkeleton />
        ) : model.matches.length ? (
          <MatchListCards model={model} />
        ) : (
          /* EmptyState must be a sibling of .tm-match-card-stack, not nested inside it —
             the stack becomes a 2-up/3-up CSS grid on desktop (matches.css), and a single
             grid-item child gets confined to the first grid cell (~50%/33% width), reading
             as flush-left instead of centered across the full content column. Matches the
             pattern already used by teams-page.tsx / team-matches-page.tsx / tournaments page.tsx. */
          <EmptyState
            fill
            illustration={{ name: 'matches-empty' }}
            title="조건에 맞는 매치가 없어요"
            sub="다른 종목이나 지역을 골라 보세요."
            cta={model.filterCount > 0 || model.sports.some((sport) => sport.active && sport.label !== '전체') ? '전체 매치 보기' : undefined}
            ctaHref="/matches"
            ctaTracking={gaClick('empty_cta')}
          />
        )}
        {/* 서버는 20건씩 커서로 자르는데(matches.service.ts) 예전엔 여기서 더 볼 방법이
            없었다(감사 결함) — tournaments/tournaments-list-client.tsx 와 같은 "더 보기" 누적 패턴. */}
        {!model.isLoading && model.hasNext ? (
          <>
            {model.loadMoreError ? (
              <p role="alert" className="tm-text-caption tm-load-more-error">다음 목록을 불러오지 못했어요. 다시 시도해 주세요.</p>
            ) : null}
            <button
              type="button"
              className="tm-btn tm-btn-md tm-btn-neutral tm-btn-block tm-load-more"
              disabled={model.loadMorePending || model.loadMoreLocked}
              onClick={model.onLoadMore}
              {...gaClick('load_more')}
            >
              {model.loadMorePending ? '불러오는 중…' : model.loadMoreError ? '다시 불러오기' : '더 보기'}
            </button>
          </>
        ) : null}
      </div>
      {model.filterSheet?.open ? <MatchFilterSheet model={model} /> : null}
    </>
  );
}


export function MatchStatePageView({ model }: { model: MatchStateViewModel }) {
  // 셸 승격(U27): 이 화면은 /matches(목록 에러)와 /matches/:id(상세 에러) 두 라우트에서
  // 재사용되는 공유 에러 뷰다(app-shell-promotion.md §1.9 "공유 에러 뷰" 절 — 여러 라우트
  // 재사용은 override 메커니즘엔 영향 없음). title은 에러 상태에 따라 달라지는 런타임 값이라
  // override로 밀어넣는다.
  useShellOverride({ title: model.title });
  // /matches/:id에서 들어왔다면 그 화면(origin)으로, 없으면 전체 목록으로(MD-QA #15 후속).
  const backHref = model.backHref ?? '/matches';
  return (
    <>
      {/* 데스크톱: 기존 자체 헤더(뒤로가기+제목) 유지. AppBackLink가 들어온 화면(origin)으로 가고
          fallback은 들어온 화면이 없을 때의 고정 목적지다. */}
      <div className="tm-desktop-page-head tm-show-desktop">
        <AppBackLink className="tm-desktop-back" fallbackHref="/matches">
          <ChevronLeftIcon size={20} strokeWidth={2.2} aria-hidden="true" />
        </AppBackLink>
        <h1 className="tm-text-heading" style={{ margin: 0 }}>{model.title}</h1>
      </div>
      {/* 모바일: 두 라우트 모두 이 화면의 "성공" 짝(MatchListPageView/MatchDetailPageView)
          기준으로 topBar가 false로 고정돼 있어(route-chrome/fragments/matches.ts) 제너릭
          토픽바의 뒤로가기가 뜨지 않는다 — 이 화면이 원래 거기에 기대고 있던 유일한 곳이라
          직접 그려 넣는다(데스크톱은 위 자체 헤더가 이미 대신함). */}
      <div className="tm-hide-desktop" style={{ padding: '12px 16px 0' }}>
        <Link className="tm-btn tm-btn-icon tm-btn-ghost" href={backHref} aria-label="뒤로가기">
          <ChevronLeftIcon size={22} strokeWidth={2.2} />
        </Link>
      </div>
      <div className="tm-match-list">
        {/* 오류는 ErrorState + 재시도(DESIGN.md §13). 예전엔 EmptyState + "목록으로 돌아가기" 카드뿐이라
            다시 불러올 길이 없었다(2026-09-04 감사). */}
        {model.state === 'error' ? (
          <>
            <ErrorState title={model.title} message={model.description} onRetry={model.retry} retryLabel="다시 불러오기" />
            <Link className="tm-btn tm-btn-md tm-btn-neutral tm-btn-block" href={backHref} style={{ marginTop: 12 }}>{model.backHref ? '돌아가기' : '목록으로 돌아가기'}</Link>
          </>
        ) : (
          <EmptyState title={model.title} sub={model.description} />
        )}
        {model.state === 'joined' ? (
          <div className="tm-match-card-stack" style={{ marginTop: 20 }}>
            {model.matches.map((match, index) => <MatchRowItem key={match.id} match={match} position={index + 1} />)}
          </div>
        ) : null}
      </div>
    </>
  );
}


/** 순서를 따르는 카드 전부(눈에 띄는 매치 · 목록 · 인접 매치) — 지역 순서가 정해지기 전에는 함께 가린다. */
function MatchListCards({ model }: { model: MatchListViewModel }) {
  const cards = (
    <>
      <MatchFeatureRail matches={model.matches.filter((match) => match.image).slice(0, 6)} />
      <div className="tm-match-card-stack">
        {model.matches.map((match, index) => <MatchRowItem key={match.id} match={match} position={index + 1} />)}
      </div>
      <MatchNearbyRail matches={model.nearbyMatches ?? []} />
    </>
  );
  if (!model.regionHold) return cards;
  return (
    <ListRegionHold hold={model.regionHold} skeleton={<MatchRowsSkeleton count={model.matches.length} />}>
      {cards}
    </ListRegionHold>
  );
}

function MatchRowsSkeleton({ count }: { count: number }) {
  return (
    <div className="tm-match-card-stack">
      {Array.from({ length: count }, (_, index) => <div key={index} className="tm-skeleton tm-match-row-skeleton" />)}
    </div>
  );
}

function MatchCreateFloatingButton() {
  return (
    <Link className="tm-floating-fab" href="/matches/new/sport" aria-label="매치 만들기" {...gaClick('match_create_start')}>
      <PlusIcon size={25} strokeWidth={2.2} />
    </Link>
  );
}

function matchStatusBadgeClass(mode: MatchDetailViewModel['mode'], status: MatchDetailViewModel['match']['status'], lifecycleStatus?: V1MatchApiStatus) {
  if (lifecycleStatus === 'in_progress') return 'tm-badge-green';
  if (lifecycleStatus === 'completion_pending') return 'tm-badge-orange';
  if (lifecycleStatus === 'completed') return 'tm-badge-grey';
  if (mode === 'pending') return 'tm-badge-orange';
  if (mode === 'approved') return 'tm-badge-green';
  if (mode === 'mine') return 'tm-badge-blue';
  if (mode === 'closed' || status === 'full') return 'tm-badge-grey';
  return 'tm-badge-grey';
}

function matchStatusBadgeLabel(
  mode: MatchDetailViewModel['mode'],
  status: MatchDetailViewModel['match']['status'],
  completed = false,
  lifecycleStatus?: V1MatchApiStatus,
) {
  if (lifecycleStatus === 'on_hold') return '보류';
  if (lifecycleStatus === 'scheduled') return '진행 확정';
  if (lifecycleStatus === 'in_progress') return '진행중';
  if (lifecycleStatus === 'completion_pending') return mode === 'mine' ? '종료 확인 필요' : '종료 확인 중';
  if (completed || lifecycleStatus === 'completed') return '종료';
  if (mode === 'pending') return '승인 대기';
  if (mode === 'approved') return '승인 완료';
  if (mode === 'mine') return '내 매치';
  if (mode === 'closed' || status === 'full') return '모집 완료';
  return '모집 중';
}

/**
 * 매치 상세 로딩 셸. 데이터가 오기 전 하드코딩 목업(matches.view-model.ts)을 그대로
 * 렌더하던 자리를 대신한다 — 목업 참가자·주소·설명이 실제 매치처럼 보이던 결함을 막는다.
 * 셸 승격(U27) 이후 title/activeTab/bottomNav/topBar 는 route-chrome/fragments/matches.ts
 * 테이블의 '/matches/:id' 항목(title: '매치')이 이미 그린다 — MatchDetailPageView(성공
 * 뷰)도 useShellOverride로 title을 덮어쓰지 않으므로 두 상태가 같은 값을 보여 헤더가
 * 흔들리지 않는다. 그래서 본문 스켈레톤만 렌더한다.
 */
export function MatchDetailPageSkeleton() {
  return (
    <>
      <p className="sr-only" role="status">매치 정보를 불러오는 중이에요.</p>
      <PageSkeleton variant="detail" />
    </>
  );
}

export function MatchDetailPageView({ model, lifecyclePanel }: { model: MatchDetailViewModel; lifecyclePanel?: React.ReactNode }) {
  const { match, mode } = model;
  const [heroMessage, setHeroMessage] = useState('');
  const fixedCtaRef = useRef<HTMLDivElement>(null);
  useCreateCtaSpace(fixedCtaRef);
  const locked = mode === 'pending' || mode === 'approved' || mode === 'closed' || match.status === 'full';
  const canRunAction = Boolean(model.onApply);
  const applyTracking = model.startsApply ? gaClick('match_apply_start') : undefined;
  const cta = model.applyLabel ?? (mode === 'mine' ? '매치 관리' : mode === 'approved' ? '승인 완료' : mode === 'pending' ? '신청 취소' : mode === 'closed' || match.status === 'full' ? '신청 마감' : '참가 신청');
  const ctaTone = mode === 'pending' ? 'tm-btn-warning' : mode === 'approved' ? 'tm-btn-success' : locked ? 'tm-btn-neutral' : 'tm-btn-primary';
  // [P2] 마감 시각이 지나 닫힌 매치(lifecycleStatus==='closed')만 정확히 구분한다 — 정원이
  // 찬 경우(full)·취소·만료는 별개 사유라 기존 문구를 유지한다. 완료는 종료 안내로 구분한다.
  // 이 하나의 신호로 히어로 배지·상태 카드·하단 바 캡션 3곳의 "같은 상태 반복"을 한 자리
  // (본문 상태 카드)로 모은다(P2 A안).
  const isDeadlinePassedClosed = mode === 'closed' && match.lifecycleStatus === 'closed';
  const closedNoticeTitle = match.lifecycleStatus === 'completed' ? '종료된 매치예요' : '모집 완료';
  const showChat = Boolean(model.onChat);
  const timeRange = match.endTime ? `${match.time}-${match.endTime}` : match.time;
  // 경기가 끝난 뒤 후기로 가는 유일한 상세 화면 진입점. 완료 알림도 후기 화면으로 보내지만,
  // 매치 상세에서 직접 들어갈 길이 없으면 알림을 지운 사용자는 후기를 쓸 방법이 사라진다.
  const reviewCard = model.reviewAction ? (
    <Card pad={16} style={{ marginTop: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <div style={{ minWidth: 0 }}>
          <div className="tm-text-body-lg">후기</div>
          <div className="tm-text-caption" style={{ marginTop: 2, color: 'var(--text-muted)' }}>
            함께 뛴 참가자에게 후기를 남겨요.
          </div>
        </div>
        <Link
          className="tm-btn tm-btn-sm tm-btn-outline"
          href={model.reviewAction.href}
          style={{ flexShrink: 0, minHeight: 44, display: 'inline-flex', alignItems: 'center' }}
        >
          {model.reviewAction.label}
        </Link>
      </div>
    </Card>
  ) : null;
  const lifecycleCard = match.lifecycleStatus === 'in_progress'
    ? <StateCard tone="green" title="경기가 진행 중이에요" body="경기가 끝나면 호스트가 참여 여부를 확인하고 매치를 완료해요." />
    : match.lifecycleStatus === 'completion_pending'
      ? <StateCard tone="orange" title={mode === 'mine' ? '종료 확인이 필요해요' : '경기 종료를 확인하고 있어요'} body={mode === 'mine' ? '참여 여부를 확인한 뒤 매치를 완료해 주세요.' : '호스트가 참여 여부를 확인하면 완료 상태로 바뀌어요.'} />
      : null;
  const endedNoticeCard = model.endedNotice ? <StateCard tone="orange" title={model.endedNotice.title} body={model.endedNotice.body} /> : null;
  // 신청 버튼 바로 위 — 본문이 아니라 버튼 옆에 둬야 거절 알림으로 들어온 사람이 스크롤 없이 이유를 보고 누른다.
  const rejectedNoticeCard = model.rejectedNotice
    ? <StateCard tone="orange" title={model.rejectedNotice.title} body={model.rejectedNotice.body} style={{ marginTop: 0, marginBottom: 12 }} />
    : null;
  const isPostStartLifecycle = match.lifecycleStatus === 'in_progress' || match.lifecycleStatus === 'completion_pending';
  const approvedStateCard = model.noShow
    ? <StateCard tone="grey" title="불참으로 기록됐어요" body="호스트가 불참으로 확인한 경기예요. 개인 경기 기록과 후기 대상에서 빠져요." />
    : <StateCard tone="green" title={model.completed ? '참여 완료' : '승인 완료'} body={model.completed ? '함께한 참여 이력이 저장됐어요. 후기를 남겨 보세요.' : '참가를 확정했어요. 경기 당일 늦지 않게 도착해 주세요.'} />;
  const capacitySettled = isPostStartLifecycle || match.lifecycleStatus === 'completed' || match.lifecycleStatus === 'expired' || match.lifecycleStatus === 'cancelled';
  const heroActionBusyRef = useRef(false);
  const runHeroAction = (action: (() => void | string | null | Promise<void | string | null>) | undefined, fallbackMessage: string) => {
    // 로딩 중 재클릭 시 중복 제출 방지 — disabled/loading prop은 리렌더 이후에나 반영되므로
    // 동기적인 ref 락으로 한 번 더 막는다.
    if (!action || heroActionBusyRef.current) return;
    heroActionBusyRef.current = true;
    // action()을 .then() 콜백 안에서 호출 — 동기 throw도 promise rejection으로 변환되어
    // .catch/.finally가 항상 실행되고 락이 풀린다(Promise.resolve(action())은 인자 평가가
    // Promise.resolve 호출보다 먼저라 동기 throw 시 .finally를 건너뛰어 락이 영구 고정됨).
    void Promise.resolve()
      .then(() => action())
      .then((result) => {
        // null = 액션이 UX를 직접 처리(네이티브 공유/취소/prompt 폴백) → 토스트 미표시.
        if (result === null) return;
        const msg = typeof result === 'string' && result ? result : fallbackMessage;
        setHeroMessage(msg);
        window.setTimeout(() => setHeroMessage(''), 1800);
      })
      .catch(() => {
        setHeroMessage('잠깐 문제가 생겼어요. 잠시 후 다시 시도해 주세요.');
        window.setTimeout(() => setHeroMessage(''), 1800);
      })
      .finally(() => {
        heroActionBusyRef.current = false;
      });
  };

  return (
    <>
      {/* Desktop: back link + match title (mobile topbar is hidden on desktop). AppBackLink goes to
          the screen this one was entered from; the fallback is the default when there is none. */}
      <div className="tm-desktop-page-head tm-show-desktop">
        <AppBackLink className="tm-desktop-back" fallbackHref="/matches">
          <ChevronLeftIcon size={20} strokeWidth={2.2} aria-hidden="true" />
        </AppBackLink>
        <h1 className="tm-text-heading" style={{ margin: 0 }}>{match.title}</h1>
      </div>

      <article className="tm-match-detail tm-content-enter">
        {/* 사진이 없으면 그림 칸 없이 배지·제목부터 시작한다(종목은 배지가 말한다).
            뒤로가기·공유는 얹힐 면이 없어 카피 위 첫 줄에 둔다. */}
        <div className={`tm-match-detail-hero${match.image ? ' tm-responsive-bg' : ' tm-match-detail-hero-plain'}`} style={match.image ? responsiveBackgroundImageVars(match.image, MATCH_DETAIL_HERO_NARROW_PX, MATCH_DETAIL_HERO_WIDE_PX) : undefined}>
          <div className="tm-match-detail-overlay">
            <div className="tm-match-hero-actions" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
              {/* Mobile back button — hidden on desktop (desktop back is in the page head above) */}
              <Link className="tm-btn tm-btn-icon tm-btn-ghost tm-hero-button tm-hide-desktop" href={model.backHref ?? '/matches'} aria-label="뒤로가기">
                <ChevronLeftIcon size={22} strokeWidth={2.2} />
              </Link>
              <div style={{ display: 'flex', gap: 4, marginLeft: 'auto' }}>
                <button className="tm-btn tm-btn-icon tm-btn-ghost tm-hero-button" type="button" aria-label="공유" onClick={() => runHeroAction(model.onShare, '링크를 복사했어요')} {...gaClick('detail_share')}><ShareIcon size={20} /></button>
                {model.reportable ? <ReportMenu target={{ type: 'match', id: match.id }} triggerClassName="tm-btn tm-btn-icon tm-btn-ghost tm-hero-button" /> : null}
              </div>
            </div>
            <div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
                {/* 종목 배지: blue solid → sport dot + 텍스트(중립 배지).
                    R-C1 준수: 단일 블루 액센트는 상태 배지에만 예약. */}
                <span className="tm-badge tm-match-detail-sport-badge">
                  <span
                    className="tm-match-detail-sport-dot"
                    style={{ background: sportDotColor(match.sport) }}
                    aria-hidden="true"
                  />
                  {match.sport}
                </span>
                <span className="tm-badge tm-badge-grey">{match.level}</span>
                {match.capacity > 0 && !capacitySettled ? <span className="tm-badge tm-badge-blue">{match.capacity}명 중 {match.current}명 찼어요</span> : null}
                {/* 성별을 안 정한 매치에는 배지를 붙이지 않는다 — 카드 모델이 빈 값을
                    문자열로 채우지 않게 바뀌면서 이 가드가 비로소 의미를 갖는다. */}
                {match.gender ? <span className="tm-badge tm-badge-grey">{match.gender}</span> : null}
                {/* 마감 시각이 지난 경우 상태는 본문 상태 카드가 유일한 자리다 — 여기서 또
                    말하면 "모집 완료" 배지 · 상태 카드 · 하단 바가 같은 뜻을 세 번 반복한다. */}
                {isDeadlinePassedClosed ? null : (
                  <span className={`tm-badge ${matchStatusBadgeClass(mode, match.status, match.lifecycleStatus)}`}>{matchStatusBadgeLabel(mode, match.status, model.completed, match.lifecycleStatus)}</span>
                )}
              </div>
              <h2 className="tm-match-detail-title tm-hide-desktop">{match.title}</h2>
              <div className="tm-text-caption tm-match-detail-meta">{match.host} 호스트</div>
              {heroMessage ? <div className="tm-text-caption tm-match-detail-heromsg" role="status" style={{ marginTop: 8 }}>{heroMessage}</div> : null}
            </div>
          </div>
        </div>

        {lifecyclePanel}

        {/* Desktop: 2-column layout — left body, right sticky CTA card */}
        <div className="tm-match-detail-desktop-layout tm-show-desktop">
          {/* Left column */}
          <div className="tm-match-detail-body">
            <InfoRow label="지역" value={match.region} />
            <InfoRow label="날짜와 시간" value={`${match.date} ${timeRange}`} />
            <InfoRow label="신청 마감" value={match.deadlineDetail ?? match.deadline} sub={match.deadline} />
            <DetailPlace place={match.place} fallbackName={match.venue} isOnline={match.isOnline} />
            {/* [P1 숫자:단위 2:1 + tabular-nums] 인원 — 숫자(subhead/heading 크기) + 단위(body) 2:1 비율 */}
            <CapacityRow current={match.current} capacity={match.capacity} settled={capacitySettled} />
            <InfoRow label="레벨" value={match.level} />
            {/* **빈 값을 그대로 넘기면 값 슬롯이 통째로 빈다.** 공유 `InfoRow`
                (`@/components/v1-ui/primitives`)는 `{value}` 를 그대로 그린다 — 팀매치
                화면의 로컬 InfoRow 와 달리 빈 값 처리가 없다(같은 파일 아래 `isMissing`
                헬퍼가 있는데 쓰지 않는다). 라벨이 있는 자리에서는 "모른다" 를 말로 해야
                한다. */}
            <InfoRow label="성별 조건" value={match.gender} />
            {/* 참가비는 자유 입력(costNote) — 호스트가 안 적었으면 행 자체를 감춘다(비용을
                0원으로 단정하지 않는다, team-matches의 '비용 미정' 관례와 같은 이유). */}
            {match.costNote ? <InfoRow label="참가비" value={match.costNote} /> : null}
            {match.description?.trim() ? (
              <Card pad={16} style={{ marginTop: 12 }}>
                <div className="tm-text-body-lg">매치 소개</div>
                <p className="tm-text-body" style={{ marginTop: 8, color: 'var(--text-body)', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{match.description}</p>
              </Card>
            ) : null}
            {lifecycleCard}
            {endedNoticeCard}
            {mode === 'pending' && !isPostStartLifecycle ? (
              <>
                <StateCard tone="orange" title="승인 대기" body="호스트가 신청을 확인하고 있어요." />
                {/* 신청 후 현황 확인 CTA — '내 신청 현황 보기' (#13) */}
                <Link className="tm-btn tm-btn-md tm-btn-neutral tm-btn-block" href="/my/matches/joined" style={{ marginTop: 12 }}>
                  내 신청 현황 보기
                </Link>
              </>
            ) : null}
            {mode === 'approved' && !isPostStartLifecycle && match.lifecycleStatus !== 'on_hold' ? approvedStateCard : null}
            {/* [P2] 마감 사유를 아는 만큼만 정확히 말한다 — 시각이 지났으면 그 이유를,
                완료면 종료를, 나머지(정원 마감·취소·만료)는 기존 중립 문구를 유지한다. */}
            {mode === 'closed' && !isPostStartLifecycle && match.lifecycleStatus !== 'on_hold' ? (
              isDeadlinePassedClosed
                ? <StateCard tone="grey" title="신청이 마감됐어요" body="마감 시각이 지나 더 이상 신청할 수 없어요. 다른 매치를 둘러봐 주세요." />
                : <StateCard tone="grey" title={closedNoticeTitle} body="이 매치는 신청이 마감됐어요. 다른 매치를 둘러봐 주세요." />
            ) : null}
            {match.rules.length ? <Card pad={16} style={{ marginTop: 12 }}><div className="tm-text-body-lg">규칙</div><div style={{ display: 'grid', gap: 8, marginTop: 12 }}>{match.rules.map((rule) => <div key={rule} className="tm-text-body" style={{ color: 'var(--text-muted)', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{rule}</div>)}</div></Card> : null}
            <Card pad={16} style={{ marginTop: 12 }}>
              <div className="tm-text-body-lg">참가자</div>
              <div style={{ display: 'grid', gap: 8, marginTop: 12 }}>
                {match.participants.map((person) => (
                  <div key={person.name}>
                    {person.href ? (
                      <Link href={person.href} aria-label={`${person.name} 관리 페이지로 이동`}>
                        <ListItem title={person.name} sub={person.meta} trailing={person.status} />
                      </Link>
                    ) : (
                      <ListItem title={person.name} sub={person.meta} trailing={person.status} />
                    )}
                  </div>
                ))}
              </div>
            </Card>
            {model.withdrawApplicationId ? <MatchParticipationActions matchId={match.id} applicationId={model.withdrawApplicationId} /> : null}
            {reviewCard}
          </div>

          {/* Right column: sticky summary + CTA */}
          <div className="tm-match-detail-desktop-cta" role="complementary" aria-label="매치 신청">
            {/* [P2] 마감 시각이 지난 경우 상태는 본문 상태 카드가 이미 말했다 — 여기서
                캡션으로 다시 말하지 않는다. 버튼 문구(cta)가 상태와 같은 말이라 그 자체로
                충분하다. */}
            {isDeadlinePassedClosed ? null : (
              <div className="tm-match-detail-desktop-cta-label">
                <span className="tm-text-caption">{mode === 'mine' ? '내가 만든 매치' : '신청 상태'}</span>
                <span className="tm-text-label">{model.statusLabel ?? (model.completed ? '참여 완료' : match.actionLabel)}</span>
              </div>
            )}
            {rejectedNoticeCard}
            <div className="tm-match-detail-desktop-cta-actions">
              {showChat ? (
                <Button loading={model.chatPending} disabled={!model.onChat} onClick={model.onChat} size="lg" type="button" variant="neutral" {...gaClick('detail_chat')}>
                  {model.chatLabel ?? '채팅'}
                </Button>
              ) : null}
              {mode === 'mine' ? (
                <>
                  <Link className={`tm-btn tm-btn-lg ${model.canComplete ? 'tm-btn-primary' : 'tm-btn-neutral'}`} href={match.applicationsHref ?? `/matches/${match.id}/applications`}>{model.canComplete ? '참여 여부 확인' : '신청자 관리'}</Link>
                  {!model.completed && !model.canComplete && match.editHref ? <Link className="tm-btn tm-btn-lg tm-btn-primary" href={match.editHref}>매치 수정</Link> : null}
                </>
              ) : (
                <Button
                  disabled={!canRunAction}
                  loading={model.applyPending}
                  onClick={() => runHeroAction(model.onApply, mode === 'pending' ? '신청을 취소했어요.' : '신청을 완료했어요.')}
                  size="lg"
                  type="button"
                  variant={ctaTone === 'tm-btn-primary' ? 'primary' : ctaTone === 'tm-btn-warning' ? 'warning' : ctaTone === 'tm-btn-success' ? 'success' : 'neutral'}
                  {...applyTracking}
                >
                  {cta}
                </Button>
              )}
            </div>
            {model.chatError ? <p className="tm-match-detail-chat-error tm-text-caption" role="alert">{model.chatError}</p> : null}
          </div>
        </div>

        {/* Mobile: original single-column body (hidden on desktop) */}
        <div className="tm-match-detail-body tm-hide-desktop">
          <InfoRow label="지역" value={match.region} />
          <InfoRow label="날짜와 시간" value={`${match.date} ${timeRange}`} />
          <InfoRow label="신청 마감" value={match.deadlineDetail ?? match.deadline} sub={match.deadline} />
          <DetailPlace place={match.place} fallbackName={match.venue} isOnline={match.isOnline} />
          {/* [P1 숫자:단위 2:1 + tabular-nums] 인원 (모바일) */}
          <CapacityRow current={match.current} capacity={match.capacity} settled={capacitySettled} />
          <InfoRow label="레벨" value={match.level} />
          {/* 위 상세와 같은 이유 — 공유 InfoRow 는 빈 값을 그대로 그린다. */}
          <InfoRow label="성별 조건" value={match.gender} />
          {match.costNote ? <InfoRow label="참가비" value={match.costNote} /> : null}
          {match.description?.trim() ? (
            <Card pad={16} style={{ marginTop: 12 }}>
              <div className="tm-text-body-lg">매치 소개</div>
              <p className="tm-text-body" style={{ marginTop: 8, color: 'var(--text-body)', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{match.description}</p>
            </Card>
          ) : null}
          {lifecycleCard}
          {endedNoticeCard}
          {mode === 'pending' && !isPostStartLifecycle ? (
            <>
              <StateCard tone="orange" title="승인 대기" body="호스트가 신청을 확인하고 있어요." />
              {/* 신청 후 현황 확인 CTA — '내 신청 현황 보기' (#13) */}
              <Link className="tm-btn tm-btn-md tm-btn-neutral tm-btn-block" href="/my/matches/joined" style={{ marginTop: 12 }}>
                내 신청 현황 보기
              </Link>
            </>
          ) : null}
          {mode === 'approved' && !isPostStartLifecycle && match.lifecycleStatus !== 'on_hold' ? approvedStateCard : null}
          {mode === 'closed' && !isPostStartLifecycle && match.lifecycleStatus !== 'on_hold' ? (
            isDeadlinePassedClosed
              ? <StateCard tone="grey" title="신청이 마감됐어요" body="마감 시각이 지나 더 이상 신청할 수 없어요. 다른 매치를 둘러봐 주세요." />
              : <StateCard tone="grey" title={closedNoticeTitle} body="이 매치는 신청이 마감됐어요. 다른 매치를 둘러봐 주세요." />
          ) : null}
          {match.rules.length ? <Card pad={16} style={{ marginTop: 12 }}><div className="tm-text-body-lg">규칙</div><div style={{ display: 'grid', gap: 8, marginTop: 12 }}>{match.rules.map((rule) => <div key={rule} className="tm-text-body" style={{ color: 'var(--text-muted)', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{rule}</div>)}</div></Card> : null}
          <Card pad={16} style={{ marginTop: 12 }}>
            <div className="tm-text-body-lg">참가자</div>
            <div style={{ display: 'grid', gap: 8, marginTop: 12 }}>
              {match.participants.map((person) => (
                <div key={person.name}>
                  {person.href ? (
                    <Link href={person.href} aria-label={`${person.name} 관리 페이지로 이동`}>
                      <ListItem title={person.name} sub={person.meta} trailing={person.status} />
                    </Link>
                  ) : (
                    <ListItem title={person.name} sub={person.meta} trailing={person.status} />
                  )}
                </div>
              ))}
            </div>
          </Card>
          {model.withdrawApplicationId ? <MatchParticipationActions matchId={match.id} applicationId={model.withdrawApplicationId} /> : null}
            {reviewCard}
        </div>
      </article>

      {/* Mobile-only fixed CTA — hidden on desktop (CSS: .tm-match-detail + .tm-fixed-cta) */}
      <div ref={fixedCtaRef} className="tm-fixed-cta tm-match-detail-fixed-cta tm-hide-desktop">
        {isDeadlinePassedClosed ? null : (
          <div className="tm-match-detail-fixed-cta-state">
            <span className="tm-text-caption">{mode === 'mine' ? '내가 만든 매치' : '신청 상태'}</span>
            {mode === 'mine' && !model.completed && !model.canComplete && match.editHref ? (
              <Link className="tm-match-detail-edit-link tm-text-label" href={match.editHref}>매치 수정</Link>
            ) : (
              <span className="tm-text-label">{model.statusLabel ?? (model.completed ? '참여 완료' : match.actionLabel)}</span>
            )}
          </div>
        )}
        {rejectedNoticeCard}
        <div className={showChat || mode === 'mine' ? 'tm-match-detail-fixed-cta-actions tm-match-detail-fixed-cta-actions-split' : 'tm-match-detail-fixed-cta-actions'}>
          {showChat ? (
            <Button loading={model.chatPending} disabled={!model.onChat} onClick={model.onChat} size="lg" type="button" variant="neutral" {...gaClick('detail_chat')}>
              {model.chatLabel ?? '채팅'}
            </Button>
          ) : null}
          {mode === 'mine' ? (
            <Link className="tm-btn tm-btn-lg tm-btn-primary" href={match.applicationsHref ?? `/matches/${match.id}/applications`}>{model.canComplete ? '참여 여부 확인' : '신청자 관리'}</Link>
          ) : (
            <Button
              disabled={!canRunAction}
              loading={model.applyPending}
              onClick={() => runHeroAction(model.onApply, mode === 'pending' ? '신청을 취소했어요.' : '신청을 완료했어요.')}
              size="lg"
              type="button"
              variant={ctaTone === 'tm-btn-primary' ? 'primary' : ctaTone === 'tm-btn-warning' ? 'warning' : ctaTone === 'tm-btn-success' ? 'success' : 'neutral'}
              {...applyTracking}
            >
              {cta}
            </Button>
          )}
        </div>
        {model.chatError ? <p className="tm-match-detail-chat-error tm-text-caption" role="alert">{model.chatError}</p> : null}
      </div>
    </>
  );
}
export function MatchCreatePageView({ model }: { model: MatchCreateViewModel }) {
  const fixedCtaRef = useRef<HTMLDivElement>(null);
  useCreateCtaSpace(fixedCtaRef);
  const edit = model.mode === 'edit' || model.step === 'edit';
  const wizardStep = model.step === 'edit' ? 'info' : model.step;
  const stepNo = stepToNumber(wizardStep);
  const primaryLabel = wizardStep === 'confirm'
    ? model.form?.submitLabel ?? (edit ? '변경사항 저장' : '매치 만들기')
    : '다음';
  const primaryAction = wizardStep === 'confirm' ? model.form?.onSubmit : model.form?.onNext;
  const secondaryAction = model.form?.onBack;
  const missingFields = model.form?.missingFields ?? [];
  return (
    <>
      {/* Desktop page head */}
      <div className="tm-desktop-page-head tm-show-desktop">
        <AppBackLink className="tm-desktop-back" fallbackHref={edit ? (model.matchId ? `/matches/${model.matchId}` : '/matches') : '/matches'}>
          <ChevronLeftIcon size={20} strokeWidth={2.2} aria-hidden="true" />
        </AppBackLink>
        <h1 className="tm-text-heading" style={{ margin: 0 }}>{edit ? '매치 수정' : '매치 만들기'}</h1>
      </div>
      <div className={`tm-create-shell tm-match-create-shell ${edit ? 'tm-create-shell-edit' : ''} tm-content-enter`}>
        {/* 단계 전환 시 스크린리더에 현재 단계 공지 */}
        <div className="sr-only" aria-live="polite" aria-atomic="true">
          {['종목 선택', '매치 정보', '장소와 시간', '작성 내용 확인'][stepNo - 1]} — {stepNo}단계 / 4단계
        </div>
        <CreateProgress step={stepNo} edit={edit} completeSteps={model.form?.completeSteps?.map(stepToNumber) ?? []} />
        {model.form?.error ? <StateCard tone="orange" title="저장할 수 없어요" body={model.form.error} /> : null}
        {missingFields.length > 0 ? <MissingFieldsBanner missingFields={missingFields} stepHref={matchStepHref} /> : null}
        {model.form?.lockedReason ? <StateCard tone="orange" title="수정이 제한된 매치예요" body={model.form.lockedReason} /> : null}
        {/* The server rejects every field of a locked match, so every control is locked with it. */}
        <fieldset className="tm-create-fieldset" disabled={Boolean(model.form?.lockedReason)}>
          {wizardStep === 'sport' ? <SportStep model={model} /> : null}
          {wizardStep === 'info' ? <InfoStep model={model} /> : null}
          {wizardStep === 'place-time' ? <PlaceTimeStep model={model} /> : null}
          {wizardStep === 'confirm' ? <ConfirmStep model={model} /> : null}
        </fieldset>
        {edit && wizardStep === 'confirm' && (model.form?.recruitingToggle || model.form?.onCancel) ? (
          <section className="tm-match-edit-management" aria-labelledby="match-edit-management-title">
            <div>
              <h2 id="match-edit-management-title" className="tm-text-body-lg" style={{ margin: 0 }}>매치 관리</h2>
              <p className="tm-text-caption" style={{ marginTop: 4 }}>모집 상태를 바꾸거나 매치를 취소할 수 있어요.</p>
            </div>
            {model.form.recruitingToggle ? (
              <div className="tm-match-edit-management-action">
                <button
                  className="tm-btn tm-btn-md tm-btn-neutral tm-btn-block"
                  type="button"
                  disabled={model.form.submitting || model.form.recruitingToggle.pending || Boolean(model.form.lockedReason)}
                  onClick={model.form.recruitingToggle.onClick}
                >
                  {model.form.recruitingToggle.label}
                </button>
                <p className="tm-text-caption" style={{ marginTop: 4 }}>{model.form.recruitingToggle.hint}</p>
              </div>
            ) : null}
            {model.form.onCancel ? (
              <button
                className="tm-btn tm-btn-md tm-btn-danger tm-btn-block"
                type="button"
                disabled={model.form.submitting || Boolean(model.form.lockedReason)}
                onClick={model.form.onCancel}
              >
                매치 취소
              </button>
            ) : null}
          </section>
        ) : null}
      </div>
      <div ref={fixedCtaRef} className="tm-fixed-cta tm-create-fixed-cta">
        <div className="tm-create-fixed-cta-actions">
          {secondaryAction ? (
            <button className="tm-btn tm-btn-lg tm-btn-neutral" type="button" onClick={secondaryAction}>{wizardStep === 'sport' ? (edit ? '변경 취소' : '취소') : '이전'}</button>
          ) : (
            <Link className="tm-btn tm-btn-lg tm-btn-neutral" href={wizardStep === 'sport' ? '/matches' : '/matches/new'}>{wizardStep === 'sport' ? (edit ? '변경 취소' : '취소') : '이전'}</Link>
          )}
          {primaryAction ? (
            <button className="tm-btn tm-btn-lg tm-btn-primary" type="button" disabled={model.form?.submitting || Boolean(model.form?.lockedReason)} onClick={primaryAction}>
              {model.form?.submitting ? '저장 중' : primaryLabel}
            </button>
          ) : (
            <Link className="tm-btn tm-btn-lg tm-btn-primary" href={nextCreateHref(model.step)}>{primaryLabel}</Link>
          )}
        </div>
      </div>
    </>
  );
}

function MatchSearchBar({ query, filterCount, search, filterHref = '/matches?filter=1' }: { query: string; filterCount: number; search?: MatchListViewModel['search']; filterHref?: string }) {
  return (
    <div className="tm-list-searchbar">
      <form
        className="tm-list-search-form"
        onBlur={(event) => {
          if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) {
            search?.onBlur();
          }
        }}
        onSubmit={(event) => {
          event.preventDefault();
          search?.onSubmit();
        }}
      >
        <div className={`tm-list-search-input tm-list-search-input-field ${search?.isOpen ? 'tm-list-search-input-active' : ''}`} aria-label="매치 검색">
          <input
            aria-label="매치 검색어"
            className="tm-list-search-field"
            onChange={(event) => search?.onChange(event.target.value)}
            onFocus={search?.onFocus}
            placeholder={search?.placeholder ?? '지역, 시간, 매치명 검색'}
            value={search?.value ?? query}
          />
          {search?.value ? (
            <button className="tm-list-search-clear" type="button" aria-label="검색어 지우기" onClick={search.onClear}>
              ×
            </button>
          ) : null}
          <button className="tm-list-search-submit" type="submit" aria-label="검색">
            <SearchIcon size={19} strokeWidth={2} />
          </button>
        </div>
        {search?.isOpen ? (
          <div className="tm-list-search-dropdown">
            <div className="tm-list-search-dropdown-title">최근 검색</div>
            {search.isLoading ? <div className="tm-list-search-empty">불러오는 중</div> : null}
            {!search.isLoading && search.recentItems.length === 0 ? <div className="tm-list-search-empty">최근 검색어가 없어요</div> : null}
            {search.recentItems.map((item) => (
              <button key={item.id} className="tm-list-search-recent" type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => search.onSelectRecent(item.query)}>
                <span>{item.query}</span>
                <SearchIcon size={16} strokeWidth={2} />
              </button>
            ))}
          </div>
        ) : null}
      </form>
      <Link className="tm-list-filter-button" href={filterHref} aria-label="필터" {...gaClick('filter_open')}>
        <FilterIcon size={21} strokeWidth={2} />
        {filterCount > 0 ? <span className="tm-list-filter-count tab-num">{filterCount}</span> : null}
      </Link>
    </div>
  );
}

function MatchFilterSheet({ model }: { model: MatchListViewModel }) {
  const sheet = model.filterSheet;
  if (!sheet) return null;

  return (
    <>
      <BottomSheet open={sheet.open} closeHref={sheet.closeHref} ariaLabel="매치 필터">
        <div className="tm-filter-sheet-handle" />
        <div className="tm-filter-sheet-head">
          <div>
            <div className="tm-text-subhead">필터</div>
            <div className="tm-text-caption" style={{ marginTop: 2 }}>원하는 조건으로 매치를 걸러볼 수 있어요</div>
          </div>
          <Link className="tm-btn tm-btn-sm tm-btn-ghost" href={sheet.resetHref} style={{ color: 'var(--text-caption)' }} {...gaClick('filter_reset')}>초기화</Link>
        </div>
        <div className="tm-filter-section">
          <div className="tm-text-label">지역</div>
          <div className="tm-filter-chip-wrap">
            {sheet.regionOptions.map((option) => (
              <Link key={option.value} className={`tm-chip ${option.active ? 'tm-chip-active' : ''}`} href={option.href} aria-current={option.active ? true : undefined} {...gaClick('filter_chip', { option: 'region' })}>{option.label}</Link>
            ))}
          </div>
        </div>
        <div className="tm-filter-section">
          <div className="tm-text-label">정렬</div>
          <div className="tm-filter-chip-wrap">
            {sheet.sortOptions.map((option) => (
              <Link key={option.value} className={`tm-chip ${option.active ? 'tm-chip-active' : ''}`} href={option.href} aria-current={option.active ? true : undefined} {...gaClick('filter_chip', { option: 'sort' })}>{option.label}</Link>
            ))}
          </div>
        </div>
        <div className="tm-filter-section">
          <div className="tm-text-label">성별 조건</div>
          <div className="tm-filter-chip-wrap">
            {sheet.genderOptions.map((option) => (
              <Link key={option.value} className={`tm-chip ${option.active ? 'tm-chip-active' : ''}`} href={option.href} aria-current={option.active ? true : undefined} {...gaClick('filter_chip', { option: 'gender' })}>{option.label}</Link>
            ))}
          </div>
        </div>
        <div className="tm-filter-section">
          <div className="tm-text-label">레벨</div>
          <div className="tm-filter-chip-wrap">
            {sheet.levelOptions.map((option) => (
              <Link key={option.value} className={`tm-chip ${option.active ? 'tm-chip-active' : ''}`} href={option.href} aria-current={option.active ? true : undefined} {...gaClick('filter_chip', { option: 'level' })}>{option.label}</Link>
            ))}
          </div>
        </div>
        <div className="tm-filter-actions">
          <Link className="tm-btn tm-btn-lg tm-btn-neutral" href={sheet.closeHref}>닫기</Link>
          <Link className="tm-btn tm-btn-lg tm-btn-primary" href={sheet.applyHref} {...gaClick('filter_apply')}>적용하기</Link>
        </div>
      </BottomSheet>
    </>
  );
}

function SportSelector({ sports }: { sports: MatchListViewModel['sports'] }) {
  return (
    <div className="tm-sport-chip-row">
      {sports.map((sport) => {
        const className = `tm-chip ${sport.active ? 'tm-chip-active' : ''}`;
        const content = <>{sport.label} <span className="tab-num">{sport.count}</span></>;

        return sport.href ? (
          <Link key={sport.label} className={className} href={sport.href} aria-current={sport.active ? 'page' : undefined} {...gaClick('sport_chip', { option: sport.key })}>
            {content}
          </Link>
        ) : (
          <button key={sport.label} className={className} type="button" aria-pressed={sport.active}>
            {content}
          </button>
        );
      })}
    </div>
  );
}

/**
 * 신청을 더 받지 않는 카드에 붙일 배지 문구. 없으면 null(= 아직 신청할 수 있다).
 *
 * 목록에는 이제 마감된 매치도 경기 시작 전까지 남는다(matches.service.ts list()) — 그래서
 * "신청 가능"과 "신청 마감"이 한 목록에 섞인다. 카드가 둘을 구분해 보여주지 않으면
 * 마감된 매치도 모집 중처럼 보인다(2026-09-07 제보). 정원이 찬 것과 기한이 지난 것은
 * 사용자가 할 수 있는 일이 다르므로(전자는 자리가 날 수 있고 후자는 끝났다) 문구도 가른다.
 */
function matchStateBadge(match: MatchCardModel): { label: string; className: string; subdued: boolean; useDeadline: boolean } | null {
  if (match.lifecycleStatus === 'on_hold') return { label: '보류', className: 'tm-badge-orange', subdued: true, useDeadline: false };
  if (match.lifecycleStatus === 'scheduled') return { label: '진행 확정', className: 'tm-badge-green', subdued: false, useDeadline: false };
  if (match.lifecycleStatus === 'in_progress') return { label: '진행중', className: 'tm-badge-green', subdued: false, useDeadline: false };
  if (match.lifecycleStatus === 'completion_pending') return { label: match.status === 'mine' ? '종료 확인 필요' : '종료 확인 중', className: 'tm-badge-orange', subdued: true, useDeadline: false };
  if (match.lifecycleStatus === 'completed') return { label: '종료', className: 'tm-badge-grey', subdued: true, useDeadline: false };
  if (match.status !== 'full') return null;
  return {
    label: match.current >= match.capacity ? '모집 완료' : '신청 마감',
    className: 'tm-badge-grey',
    subdued: true,
    useDeadline: true,
  };
}

/**
 * 목록의 기본 단위 — 좌측 96px 썸네일 + 비교 축(시간·장소·인원) 한 줄.
 * 배너 카드는 미디어가 카드의 절반(146/286px)을 써서 390 폭에서 2.95장밖에 안 보였다.
 * 목록은 이해시키는 화면이 아니라 비교시키는 화면이라 개수가 먼저다(browse-density 스킬).
 */
function MatchRowItem({ match, position }: { match: MatchCardModel; position: number }) {
  const stateBadge = matchStateBadge(match);
  return (
    <Link className={`tm-match-row tm-card-interactive tm-pressable${stateBadge?.subdued ? ' tm-card-closed' : ''}`} href={`/matches/${match.id}`} {...gaClick('list_card', { position, section: 'list' })}>
      <div className={`tm-match-row-thumb${match.image ? '' : ' tm-match-media-sport'}`} style={match.image ? { backgroundImage: optimizedCssUrl(match.image, MATCH_ROW_THUMB_PX) } : undefined}>
        {match.image ? null : <SportIllustration sport={match.sport} sizes="76px" />}
      </div>
      <div className="tm-match-row-main">
        {/* 빈 값을 그대로 이으면 "풋살 · 3-5 · " 처럼 구분점만 남는다 — 있는 것만 잇는다. */}
        <div className="tm-text-caption tm-match-row-meta">{[match.sport, match.level, match.gender, match.costNote ? `참가비 설명: ${match.costNote}` : null].filter(Boolean).join(' · ')}</div>
        <div className="tm-text-caption tm-match-row-when">
          <strong style={{ fontWeight: 600 }}>{match.date} {match.time}</strong>
          {' · '}{match.venue}
        </div>
        <div className="tm-match-row-headline">
          {stateBadge ? <span className={`tm-badge ${stateBadge.className} tm-card-closed-badge`}>{stateBadge.label}</span> : null}
          <div className="tm-text-body-lg tm-match-row-title">{match.title}</div>
        </div>
        {/* DESIGN.md 11절: 참가 현황은 "숫자를 크게 쓰지 않고 시각적 밀도로 전달" — 오버레이 배지
            아니면 프로그레스 바다. 행 카드엔 오버레이가 없으니 바를 쓴다. 숫자도 남겨 스크린리더와
            정확한 값을 지킨다(바는 aria-hidden).
            정원이 없으면(0·미정) 분모가 없어 채움을 정할 수 없다 — 바를 아예 그리지 않는다.
            Math.max(1, capacity) 로 막으면 "3/0명" 옆에 100% 로 찬 바가 붙는다(#1065 Copilot). */}
        {match.capacity > 0 ? (
          <div
            aria-hidden="true"
            className="tm-match-row-gauge"
            style={{ ['--tm-fill' as string]: `${Math.min(100, Math.max(0, Math.round((match.current / match.capacity) * 100)))}%` }}
          />
        ) : null}
        <div className="tm-match-row-foot">
          {/* [P1 숫자:단위 2:1 + tabular-nums] 배너에 있던 인원 배지를 텍스트로 내렸다 —
              미디어 위에 겹치면 그래픽도 숫자도 안 읽힌다. */}
          <span className="tm-text-caption">
            <strong style={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{match.current}</strong>
            /{match.capacity}명 · {match.host}
          </span>
          {/* [P2] closedLabel 이 있으면 배지가 이미 상태를 말했다 — 여기서 같은 상태
              단어(actionLabel)를 또 붙이지 않고 실제 마감 시각(사실)으로 바꾼다.
              단, deadlineAt 자체가 없는 매치(match.deadline==='')는 deadlineDetail이
              '경기 시작 전까지'로 떨어져 "닫힘"과 모순되는 문구가 되므로 그때는
              actionLabel을 그대로 둔다(Copilot 리뷰 지적). */}
          <span className="tm-text-label tm-match-row-act">{stateBadge?.useDeadline && match.deadline ? match.deadlineDetail : match.actionLabel}</span>
        </div>
      </div>
    </Link>
  );
}

function revealFocusedRailCard(event: FocusEvent<HTMLDivElement>) {
  const rail = event.currentTarget;
  const card = event.target;
  if (!(card instanceof HTMLElement) || card.parentElement !== rail
    || !card.classList.contains('tm-match-list-card') || !card.matches(':focus-visible')) return;

  // 공용 outline 2px + offset 2px을 포함해 rail 안에서만 수평 보정한다.
  const gutter = 4;
  const bounds = rail.getBoundingClientRect();
  const target = card.getBoundingClientRect();
  if (target.width + gutter * 2 > bounds.width) return;
  const left = bounds.left + gutter;
  let right = bounds.right - gutter;
  const fab = rail.closest('.tm-app-frame')?.querySelector<HTMLElement>('.tm-floating-fab');
  const fabBounds = fab?.getBoundingClientRect();
  if (fabBounds && fabBounds.width > 0 && fabBounds.height > 0
    && target.top - gutter < fabBounds.bottom && target.bottom + gutter > fabBounds.top
    && fabBounds.left < bounds.right && fabBounds.right > bounds.left) {
    const clearRight = Math.min(right, fabBounds.left - gutter);
    if (target.width <= clearRight - left) {
      right = clearRight;
    } else {
      // 좁은 폭은 카드+링을 FAB 왼쪽에 넣을 수 없다. 같은 본문만 위로 드러내며,
      // scroll range가 부족하면 상한에서 멈춘다 — 불가능한 전체 표시를 강제하지 않는다.
      const main = rail.closest<HTMLElement>('.tm-scroll-area');
      if (main) {
        const maxTop = Math.max(0, main.scrollHeight - main.clientHeight);
        const top = Math.min(maxTop, Math.max(0, main.scrollTop + target.bottom + gutter - fabBounds.top));
        if (top !== main.scrollTop) main.scrollTo({ top, behavior: 'instant' });
      }
    }
  }
  const delta = target.left < left ? target.left - left : target.right > right ? target.right - right : 0;
  if (delta !== 0) rail.scrollTo({ left: Math.max(0, rail.scrollLeft + delta), behavior: 'instant' });
}

/**
 * 상단 이벤트 레일 — 호스트가 사진을 올린 매치만 가로 스크롤 배너로 띄운다.
 * 배너 카드를 없애지 않고 "몇 개만 눈에 띄는 자리"로 옮긴 것이라, 목록 본문은
 * 행 하나로 통일되면서도 공들인 매치는 그대로 두드러진다.
 */
function MatchFeatureRail({ matches }: { matches: MatchCardModel[] }) {
  if (matches.length === 0) return null;
  return (
    <section className="tm-match-rail-section" aria-labelledby="match-rail-heading">
      {/* 2026-09-07: tm-text-label(13px) → tm-text-body-lg(17px). 섹션 제목인데 그 아래
          카드 제목과 같은 크기라 위계가 서지 않았다 — DESIGN.md §2.1 의 섹션 제목 값. */}
      <h2 className="tm-text-body-lg tm-match-rail-heading" id="match-rail-heading">눈에 띄는 매치</h2>
      <div className="tm-match-rail-h" onFocus={revealFocusedRailCard}>
        {matches.map((match, index) => <MatchCardItem key={`rail-${match.id}`} match={match} position={index + 1} section="feature" />)}
      </div>
    </section>
  );
}

/**
 * 인접 매치 레일 — 결과가 1~2건뿐일 때만 목록 아래에 붙는다(디자인 검수 W-3, B안).
 *
 * 0건은 EmptyState 가 받지만 1건은 그 경로를 타지 않아, 카드 한 장 아래로 화면 끝까지
 * 비어 있었다(alpha 390 실측: 약 500px). 검색 결과와 섞이지 않도록 위쪽 구분선 + 자체
 * 섹션 제목 + "검색 조건 밖" 이라는 문구로 성격을 명시한다 — 이게 B안이 안고 가는
 * 트레이드오프(결과와 추천이 한 스크롤에 있다)를 줄이는 유일한 장치다.
 *
 * 채울 게 없으면 아무것도 그리지 않는다. 빈 레일이나 자리표시를 남기지 않는다.
 */
function MatchNearbyRail({ matches }: { matches: MatchCardModel[] }) {
  if (matches.length === 0) return null;
  return (
    <section className="tm-match-nearby-section" aria-labelledby="match-nearby-heading">
      <h2 className="tm-text-body-lg tm-match-rail-heading" id="match-nearby-heading">이런 매치는 어때요?</h2>
      <p className="tm-text-caption tm-match-nearby-sub">검색 조건 밖이지만 지금 모집 중인 매치예요</p>
      <div className="tm-match-rail-h" onFocus={revealFocusedRailCard}>
        {matches.map((match, index) => <MatchCardItem key={`nearby-${match.id}`} match={match} position={index + 1} section="nearby" />)}
      </div>
    </section>
  );
}

function MatchCardItem({ match, position, section }: { match: MatchCardModel; position: number; section: 'feature' | 'nearby' }) {
  const stateBadge = matchStateBadge(match);
  return (
    <Link className={`tm-match-list-card tm-card-interactive tm-pressable${stateBadge?.subdued ? ' tm-card-closed' : ''}`} href={`/matches/${match.id}`} {...gaClick('list_card', { position, section })}>
      <div className={`tm-match-list-media${match.image ? '' : ' tm-match-media-sport'}`} style={match.image ? { backgroundImage: optimizedCssUrl(match.image, MATCH_LIST_MEDIA_PX) } : undefined}>
        {match.image ? null : <SportIllustration sport={match.sport} sizes="132px" />}
        <span className="tm-badge tm-badge-blue">{match.sport}</span>
        {/* [P1 숫자:단위 2:1 + tabular-nums] 현재/최대 인원 — 숫자(body-lg weight600) : 단위(caption) 2:1 */}
        <span className="tm-match-count-badge" style={{ display: 'flex', alignItems: 'baseline', gap: 1 }}>
          <span style={{ fontVariantNumeric: 'tabular-nums', fontWeight: 600, fontSize: 'var(--font-size-body-lg)' }}>{match.current}</span>
          <span style={{ fontSize: 'var(--font-size-body-sm)', color: 'inherit', opacity: 0.8 }}>/{match.capacity}명</span>
        </span>
      </div>
      <div className="tm-match-list-card-body">
        {/* [격상1] 종목 배지 제거 — 미디어 상단 badge에 이미 표시됨(중복).
            [격상2] 마감 orange 배지 제거 — footer actionLabel로 통합.
            레벨·성별은 pill 배지 → caption 인라인 텍스트로 강등(메타 배지 동등경쟁 해소). */}
        <div className="tm-text-caption" style={{ color: 'var(--text-caption)', marginTop: 2 }}>{[match.level, match.gender, match.costNote ? `참가비 설명: ${match.costNote}` : null].filter(Boolean).join(' · ')}</div>
        <div className="tm-match-row-headline" style={{ marginTop: 8 }}>
          {stateBadge ? <span className={`tm-badge ${stateBadge.className} tm-card-closed-badge`}>{stateBadge.label}</span> : null}
          <div className="tm-text-body-lg">{match.title}</div>
        </div>
        {/* [격상3] 시간만 weight 600으로 강조 — 행동 결정 핵심 정보 분리. 날짜·장소는 caption 유지. */}
        <div className="tm-text-caption" style={{ marginTop: 4 }}>
          <strong style={{ fontWeight: 600 }}>{match.date} {match.time}</strong>
          {' · '}{match.venue}
        </div>
        <div className="tm-match-list-footer">
          <span className="tm-text-caption">{match.region} · {match.host}</span>
          {/* [P2] MatchRowItem과 동일 원칙(deadlineAt 없는 매치는 actionLabel 유지, Copilot 리뷰 지적). */}
          <span className="tm-text-label">{stateBadge?.useDeadline && match.deadline ? match.deadlineDetail : match.actionLabel}</span>
        </div>
      </div>
    </Link>
  );
}

/* #13: 로컬 InfoRow 제거 — 공유 primitives.tsx의 InfoRow로 통합 (sub/badge prop 지원 포함) */

/**
 * [P1 숫자:단위 2:1 + tabular-nums] 인원 행 — 숫자(subhead size, weight700)와 단위(body size)를 2:1로 조판.
 * 잔여 자리 ≤3 시 orange "마감 임박" 배지 병행 (색상 + 텍스트, WCAG 1.4.1).
 */
function CapacityRow({ current, capacity, settled = false }: { current: number; capacity: number; settled?: boolean }) {
  const remaining = Math.max(capacity - current, 0);
  // 시작했거나 끝난 매치는 더 받지 않으므로 남은 자리·마감 임박 안내를 내리고 인원만 보인다.
  const isNearFull = !settled && remaining <= 3 && current < capacity;
  return (
    <div className="tm-info-row">
      <div className="tm-text-caption" style={{ color: 'var(--text-caption)', flexShrink: 0 }}>인원</div>
      <div style={{ textAlign: 'right', minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'flex-end', gap: 4 }}>
          {/* 숫자: subhead 크기 + weight700 + tabular-nums */}
          <span style={{
            fontVariantNumeric: 'tabular-nums',
            fontWeight: 700,
            fontSize: 'var(--font-size-subhead)',
            color: 'var(--text-strong)',
            lineHeight: 1,
          }}>
            {current}
          </span>
          {/* 단위: body 크기 (약 절반) */}
          <span style={{ fontSize: 'var(--font-size-body)', color: 'var(--text-muted)', fontWeight: 500 }}>
            /{capacity}명
          </span>
          {isNearFull ? <span className="tm-badge tm-badge-orange">마감 임박</span> : null}
        </div>
        {settled ? null : (
          <div className="tm-text-micro" style={{ marginTop: 3, color: 'var(--text-caption)' }}>
            {remaining}자리 남았어요
          </div>
        )}
      </div>
    </div>
  );
}

function StateCard({ tone, title, body, style }: { tone: 'orange' | 'green' | 'grey'; title: string; body?: string; style?: React.CSSProperties }) {
  const tint = tone === 'green' ? 'var(--tint-green)' : tone === 'grey' ? 'var(--tint-grey)' : 'var(--tint-orange)';
  const accent = tone === 'green' ? 'var(--green700)' : tone === 'grey' ? 'var(--text-muted)' : 'var(--orange700)';
  return (
    // 세 톤 다 지면에 색을 깐다(--tint-grey/green/orange). 그 위 본문이
    // --text-caption(grey600)이라 tint-grey 에서 4.09:1 로 AA 미달이었다(alpha 실측).
    // 톤이 하나가 아니라 셋이므로 컴포넌트 한 곳에 붙여 함께 닫는다.
    <Card pad={16} className="tm-on-tint" style={{ marginTop: 16, background: tint, ...style }}>
      {/* [P0/P1 아이콘+컬러] 아이콘을 타이틀과 함께 표시해 색상만으로 상태를 구분하지 않음 (WCAG 1.4.1) */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <StatusIcon tone={tone} />
        <div className="tm-text-label" style={{ color: accent }}>{title}</div>
      </div>
      {body ? <div className="tm-text-caption" style={{ marginTop: 4, overflowWrap: 'anywhere' }}>{body}</div> : null}
    </Card>
  );
}

/** Fields with a default value (capacity, levels, gender, host toggle) show neither mark — only blank-able ones do. */
const requirementOf = (field: MatchFieldKey): 'required' | 'optional' => (isMatchFieldRequired(field) ? 'required' : 'optional');

function CreateProgress({ step, edit, completeSteps = [] }: { step: number; edit: boolean; completeSteps?: number[] }) {
  return (
    <div className="tm-create-progress">
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
        <span
          className="tm-badge tm-badge-blue"
          role="progressbar"
          aria-valuenow={step}
          aria-valuemin={1}
          aria-valuemax={4}
          aria-label={`${edit ? '매치 수정' : '매치 만들기'} ${step}단계/4단계`}
        >
          {step}/4단계
        </span>
        <span className="tm-text-caption">{['종목 선택', '매치 정보', '장소와 시간', '작성 내용 확인'][step - 1]}</span>
      </div>
      {/* data-complete: 이미 지나온 스텝 중 필수 필드를 전부 채운 스텝 — CSS가 green으로 표시(#1). */}
      <div className="tm-create-bars" aria-hidden="true">{[1, 2, 3, 4].map((item) => <span key={item} data-active={item <= step} data-complete={completeSteps.includes(item)} />)}</div>
    </div>
  );
}

function SportStep({ model }: { model: MatchCreateViewModel }) {
  return (
    <div>
      <h1 className="tm-text-heading">어떤 종목인가요?</h1>
      <p className="tm-text-body" style={{ marginTop: 8 }}>함께 할 종목을 선택해 주세요.</p>
      <div className="tm-create-sport-grid">
        {model.sports.map((sport) => (
          <button
            key={sport}
            className={`tm-card tm-pressable ${sport === model.selectedSport ? 'tm-create-selected' : ''}`}
            style={{ padding: 16, textAlign: 'left' }}
            type="button"
            aria-pressed={sport === model.selectedSport}
            onClick={() => model.form?.onSelectSport(sport)}
          >
            <div className="tm-text-body-lg">{sport}</div>
            {sport === model.selectedSport ? <div className="tm-text-caption" style={{ marginTop: 4 }}>선택됨</div> : null}
          </button>
        ))}
      </div>
      <FieldErrorText id="field-sportId" message={model.form?.fieldErrors?.sportId} />
    </div>
  );
}

function InfoStep({ model }: { model: MatchCreateViewModel }) {
  const draft = model.draft;
  return (
    <div>
      {/* [P3] 캡션(우상단 "매치 정보")과 h1 이 같은 문구였다 — 1·4단계처럼 h1 은 질문형,
          캡션은 단계 이름으로 역할을 가른다. */}
      <h1 className="tm-text-heading">어떤 매치인가요?</h1>
      <div style={{ marginTop: 8 }}><RequiredFieldsNote /></div>
      <CreateField id="field-title" requirement={requirementOf('title')} error={model.form?.fieldErrors?.title} label="제목" value={draft.title} lengthLimit={MATCH_TEXT_LIMITS.title} placeholder="예: 주말 저녁 풋살 멤버 모집" onChange={(value) => model.form?.onFieldChange('title', value)} />
      <CreateField id="field-description" requirement={requirementOf('description')} error={model.form?.fieldErrors?.description} label="설명" value={draft.description} lengthLimit={MATCH_TEXT_LIMITS.description} placeholder="예: 초보도 편하게 참여할 수 있는 친선 매치예요." multiline onChange={(value) => model.form?.onFieldChange('description', value)} />
      <ImageUploadField image={draft.image} onChange={(value) => model.form?.onFieldChange('image', value)} onUpload={model.form?.uploadImage} />
      <CapacityField value={draft.capacity} min={draft.hostParticipates ? 2 : 1} onChange={(value) => model.form?.onFieldChange('capacity', value)} />
      <Card pad={16} style={{ marginTop: 12 }}>
        <div className="tm-my-toggle-row">
          <div>
            <div className="tm-text-body-lg">나도 참가해요</div>
            <div className="tm-text-caption" style={{ marginTop: 4 }}>
              끄면 주최자는 운영만 하고, 본인은 모집 인원에서 제외돼요.
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={draft.hostParticipates}
            aria-label="나도 참가해요"
            className={`tm-toggle ${draft.hostParticipates ? 'tm-toggle-on' : ''}`}
            onClick={() => {
              const nextHostParticipates = !draft.hostParticipates;
              model.form?.onFieldChange('hostParticipates', nextHostParticipates);
              // 내가 참가하면 최소 정원은 나 + 1명이다 — 이미 1명이던 정원을 그대로 두면
              // 참가 인원을 못 받는 모순이 생긴다.
              if (nextHostParticipates && draft.capacity < 2) {
                model.form?.onFieldChange('capacity', 2);
              }
            }}
          />
        </div>
      </Card>
      <LevelRangeField levels={model.levels} minLevel={draft.minLevel} maxLevel={draft.maxLevel} onChange={(field, value) => model.form?.onFieldChange(field, value)} />
      <GenderRuleSelector value={draft.gender} onChange={(value) => model.form?.onFieldChange('gender', value)} />
      <CreateField id="field-costNote" requirement={requirementOf('costNote')} error={model.form?.fieldErrors?.costNote} label="참가비" value={draft.costNote} lengthLimit={MATCH_TEXT_LIMITS.costNote} placeholder="예: 10,000원/1인, 무료" onChange={(value) => model.form?.onFieldChange('costNote', value)} />
      <CreateField id="field-rules" requirement={requirementOf('rules')} error={model.form?.fieldErrors?.rules} label="규칙" value={draft.rules} lengthLimit={MATCH_TEXT_LIMITS.rulesText} placeholder="예: 풋살화 착용, 지각 시 미리 연락" multiline onChange={(value) => model.form?.onFieldChange('rules', value)} />
    </div>
  );
}

function ImageUploadField({ image, onChange, onUpload }: { image: string; onChange?: (value: string) => void; onUpload?: (file: File) => Promise<string> }) {
  const [fileName, setFileName] = useState('');
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  const handleChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // Reset value so re-selecting the same file (after failure/removal) re-fires onChange.
    event.target.value = '';
    if (!file) return;
    setFileName(file.name);
    setUploadError(null);

    if (onUpload) {
      setUploading(true);
      try {
        const url = await onUpload(file);
        onChange?.(url);
      } catch (err) {
        const msg = extractErrorMessage(err, '이미지 업로드에 실패했어요. 다시 시도해 주세요.');
        setUploadError(msg);
        setFileName('');
      } finally {
        setUploading(false);
      }
    }
  };

  return (
    <Card pad={0} style={{ marginTop: 16, overflow: 'hidden' }}>
      <div className="tm-create-image-preview" style={{ backgroundImage: optimizedCssUrl(image, MATCH_CREATE_PREVIEW_PX) }}>
        <span className="tm-badge tm-badge-grey">대표 이미지 (선택)</span>
      </div>
      <div style={{ padding: 16 }}>
        <label className="tm-btn tm-btn-md tm-btn-neutral tm-btn-block" style={uploading ? { opacity: 0.6 } : undefined}>
          {uploading ? '업로드 중…' : fileName ? '이미지 변경' : '대표 이미지 선택'}
          <input className="sr-only" type="file" accept="image/*" disabled={uploading} onChange={handleChange} />
        </label>
        {uploadError ? <div className="tm-text-caption" role="alert" style={{ marginTop: 8, color: 'var(--orange700)' }}>{uploadError}</div> : null}
        {image && !uploading ? (
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginTop: 12 }}>
            <span className="tm-text-caption" style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{fileName || '현재 대표 이미지'}</span>
            <button className="tm-btn tm-btn-sm tm-btn-ghost" type="button" onClick={() => { setFileName(''); onChange?.(''); }}>제거</button>
          </div>
        ) : null}
      </div>
    </Card>
  );
}

function CapacityField({ value, onChange, min = 1 }: { value: number; onChange?: (value: number) => void; min?: number }) {
  const options = Array.from({ length: 100 - min + 1 }, (_, index) => index + min);
  const normalized = Math.min(100, Math.max(min, Number(value) || min));

  return (
    <div className="tm-create-field">
      <div className="tm-text-label">최대 인원</div>
      <div className="tm-create-stepper">
        <button className="tm-create-stepper-button" type="button" aria-label="인원 줄이기" onClick={() => onChange?.(Math.max(min, normalized - 1))}>-</button>
        <select className="tm-create-input tm-create-select-control" value={normalized} aria-label="최대 인원 선택" onChange={(event) => onChange?.(Number(event.target.value))}>
          {options.map((item) => <option key={item} value={item}>{item}명</option>)}
        </select>
        <button className="tm-create-stepper-button" type="button" aria-label="인원 늘리기" onClick={() => onChange?.(Math.min(100, normalized + 1))}>+</button>
      </div>
    </div>
  );
}

function LevelRangeField({
  levels,
  minLevel,
  maxLevel,
  onChange,
}: {
  levels: string[];
  minLevel: string;
  maxLevel: string;
  onChange?: (field: 'minLevel' | 'maxLevel', value: string) => void;
}) {
  const fallbackLevel = levels[0] ?? '';
  const normalizedMinLevel = levels.includes(minLevel) ? minLevel : fallbackLevel;
  const normalizedMaxLevel = levels.includes(maxLevel) ? maxLevel : normalizedMinLevel;
  const minIndex = Math.max(0, levels.indexOf(normalizedMinLevel));
  const maxIndex = Math.max(minIndex, levels.indexOf(normalizedMaxLevel));
  const minOptions = levels.filter((_, index) => index <= maxIndex);
  const maxOptions = levels.filter((_, index) => index >= minIndex);

  const handleMinChange = (value: string) => {
    const nextIndex = levels.indexOf(value);
    onChange?.('minLevel', value);
    if (nextIndex > maxIndex) onChange?.('maxLevel', value);
  };

  const handleMaxChange = (value: string) => {
    const nextIndex = levels.indexOf(value);
    onChange?.('maxLevel', value);
    if (nextIndex < minIndex) onChange?.('minLevel', value);
  };

  return (
    <div className="tm-create-two-col">
      <CreateSelect label="최소 레벨" value={normalizedMinLevel} options={minOptions} onChange={handleMinChange} />
      <CreateSelect label="최대 레벨" value={normalizedMaxLevel} options={maxOptions} onChange={handleMaxChange} />
    </div>
  );
}

function CreateSelect({ label, value, options, onChange }: { label: string; value: string; options: string[]; onChange?: (value: string) => void }) {
  return (
    <label className="tm-create-field">
      <div className="tm-text-label">{label}</div>
      <select aria-label={label} className="tm-create-input tm-create-select-control" value={value} onChange={(event) => onChange?.(event.target.value)}>
        {options.map((option) => <option key={option} value={option}>{option}</option>)}
      </select>
    </label>
  );
}

function PlaceTimeStep({ model }: { model: MatchCreateViewModel }) {
  return (
    <div>
      {/* [P3] 위 InfoStep 과 동일 — 캡션은 '장소와 시간'(단계 이름)으로 그대로 두고
          h1 만 질문형으로 바꾼다. */}
      <h1 className="tm-text-heading">언제, 어디서 하나요?</h1>
      <div style={{ marginTop: 8 }}><RequiredFieldsNote /></div>
      <PlaceTimeFields model={model} />
    </div>
  );
}

function PlaceTimeFields({ model }: { model: MatchCreateViewModel }) {
  const draft = model.draft;
  const errors = model.form?.fieldErrors;
  const recentVenues = model.form?.recentVenues ?? [];
  return (
    <>
      <RegionSelect value={model.form?.regionId ?? ''} regions={model.form?.regions ?? []} onChange={model.form?.onRegionChange} error={errors?.regionId} />
      <PlacePicker
        maxLength={PLACE_NAME_MAX_LENGTH.match}
        id="field-place"
        label="장소"
        required={isMatchFieldRequired('place')}
        value={draft.place}
        onChange={(place) => model.form?.onFieldChange('place', place)}
        error={errors?.place}
        recentVenues={recentVenues}
      />
      <CreateField id="field-date" requirement={requirementOf('date')} error={errors?.date} label="날짜" value={draft.date} type="date" onChange={(value) => model.form?.onFieldChange('date', value)} />
      <div className="tm-create-two-col">
        <CreateField id="field-startTime" requirement={requirementOf('startTime')} error={errors?.startTime} label="시작 시간" value={draft.startTime} type="time" onChange={(value) => model.form?.onFieldChange('startTime', value)} />
        <CreateField id="field-endTime" requirement={requirementOf('endTime')} error={errors?.endTime} label="종료 시간" value={draft.endTime} type="time" onChange={(value) => model.form?.onFieldChange('endTime', value)} />
      </div>
      <CreateField id="field-endDate" requirement={requirementOf('endDate')} error={errors?.endDate} label="종료 날짜" value={draft.endDate ?? ''} type="date" description="비워두면 시작 날짜와 같아요. 자정을 넘는 경기는 다음 날을 선택해 주세요." onChange={(value) => model.form?.onFieldChange('endDate', value)} />
      <div className="tm-create-two-col">
        <CreateField id="field-deadlineDate" requirement={requirementOf('deadlineDate')} error={errors?.deadlineDate} label="신청 마감일" value={draft.deadlineDate} type="date" onChange={(value) => model.form?.onFieldChange('deadlineDate', value)} />
        <CreateField id="field-deadlineTime" requirement={requirementOf('deadlineTime')} error={errors?.deadlineTime} label="신청 마감시간" value={draft.deadlineTime} type="time" onChange={(value) => model.form?.onFieldChange('deadlineTime', value)} />
      </div>
      <div className="tm-text-caption" style={{ marginTop: 8 }}>둘 다 비워두면 경기 시작 전까지 신청을 받아요.</div>
    </>
  );
}

/** 일정·장소 그룹 안의 장소 행. 이름·주소는 카드가 보여 주므로 InfoRow 와 겹쳐 그리지 않는다. */
function DetailPlace({ place, fallbackName, isOnline }: { place: V1PlaceView | null; fallbackName: string; isOnline: boolean }) {
  if (!place) return <InfoRow label="장소" value={fallbackName} />;
  if (isOnline) return <InfoRow label="장소" value={place.name} sub={place.address ?? undefined} />;
  return (
    // 개인 매치 상세는 카드 없이 행을 나열해 행 좌우 여백이 0 이다(팀매치 상세의 카드형 그룹과 다르다).
    <div className="tm-info-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 4, padding: '14px 0' }}>
      <div className="tm-text-caption" style={{ color: 'var(--text-caption)' }}>장소</div>
      <div style={{ width: '100%' }}>
        <PlaceCard place={place} />
      </div>
    </div>
  );
}

function RegionSelect({ value, regions, onChange, error }: { value: string; regions: Array<{ id: string; name: string }>; onChange?: (regionId: string) => void; error?: string }) {
  const required = isMatchFieldRequired('regionId');
  // A <label> wrapper is inline, so .tm-create-field's margin-top is ignored and the field hugs the note above;
  // keep the same block/flex-row structure as CreateField so spacing and the required mark match the other fields.
  return (
    <div className="tm-create-field">
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 4 }}>
        <label htmlFor="field-regionId" className="tm-text-label">지역</label>
        {required ? <RequiredMark /> : null}
      </div>
      <select id="field-regionId" aria-required={required || undefined} className="tm-create-input tm-create-select-control" value={value} onChange={(event) => onChange?.(event.target.value)}>
        <option value="">시/군/구 선택</option>
        {regions.map((region) => <option key={region.id} value={region.id}>{region.name}</option>)}
      </select>
      <div className="tm-text-caption" style={{ marginTop: 8 }}>지역은 검색·추천에 쓰여요. 장소는 아래에서 검색해 골라 주세요.</div>
      <FieldErrorText message={error} />
    </div>
  );
}

function ConfirmStep({ model }: { model: MatchCreateViewModel }) {
  const draft = model.draft;
  const regionName = model.form?.regions.find((region) => region.id === model.form?.regionId)?.name ?? '지역 선택 필요';
  const deadlineText = draft.deadlineDate && draft.deadlineTime ? `${draft.deadlineDate} ${draft.deadlineTime}` : '경기 시작 전까지';
  const endDate = draft.endDate || draft.date;
  const endText = endDate === draft.date ? draft.endTime : `${endDate} ${draft.endTime}`;
  const timeRangeText = draft.endTime ? `${draft.date} ${draft.startTime}-${endText}` : `${draft.date} ${draft.startTime}`;
  return <div><h1 className="tm-text-heading">입력한 내용을 확인해 주세요</h1><Card pad={0} style={{ marginTop: 16, overflow: 'hidden' }}><div className="tm-create-image-preview" style={{ backgroundImage: optimizedCssUrl(draft.image, MATCH_CREATE_PREVIEW_PX) }} /><div style={{ padding: 16 }}><div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}><span className="tm-badge tm-badge-blue">{model.selectedSport}</span><span className="tm-badge tm-badge-grey">{draft.minLevel}-{draft.maxLevel}</span><span className="tm-badge tm-badge-grey">{matchGenderRuleLabel(draft.gender)}</span></div><div className="tm-text-subhead" style={{ marginTop: 12 }}>{draft.title}</div><div className="tm-text-caption" style={{ marginTop: 8 }}>{draft.description}</div></div></Card><Card pad={16} style={{ marginTop: 12 }}><InfoRow label="지역" value={regionName} sub="검색·추천에 사용돼요" /><InfoRow label="일시" value={timeRangeText} /><InfoRow label="신청 마감" value={deadlineText} /><InfoRow label="장소" value={draft.place?.name ?? ''} sub={draft.place?.address ?? undefined} /><InfoRow label="인원" value={`최대 ${draft.capacity}명`} /><InfoRow label="주최자 참가" value={draft.hostParticipates ? '참가해요' : '참가하지 않아요'} sub={draft.hostParticipates ? '주최자도 모집 인원에 포함돼요' : '용병만 모집하고 주최자는 운영만 해요'} />{draft.costNote ? <InfoRow label="참가비" value={draft.costNote} /> : null}<InfoRow label="이미지" value="대표 이미지" sub="목록과 상세 화면에 표시돼요" /></Card></div>;
}

function stepToNumber(step: MatchCreateViewModel['step']) {
  if (step === 'sport') return 1;
  if (step === 'info') return 2;
  if (step === 'place-time') return 3;
  return 4;
}

/* #2: MissingFieldsBanner가 각 결측 필드를 그 필드가 실제로 사는 스텝으로 링크할 때 쓴다.
 * 'info' 스텝만 라우트가 세그먼트 없는 /matches/new 라 템플릿 하나로 처리할 수 없다. */
function matchStepHref(step: MatchCreateViewModel['step']) {
  if (step === 'info') return '/matches/new';
  return `/matches/new/${step}`;
}

function nextCreateHref(step: MatchCreateViewModel['step']) {
  if (step === 'sport') return '/matches/new';
  if (step === 'info') return '/matches/new/place-time';
  if (step === 'place-time') return '/matches/new/confirm';
  // 확인 단계의 폴백 링크 — 실제 제출은 onSubmit 이 상세로 라우팅한다(완료 라우트는 도달 불가라 삭제).
  if (step === 'confirm') return '/matches';
  // 'edit' 단계에선 이 함수가 호출되지 않음(onSubmit/onCancel 핸들러가 직접 라우팅).
  // 만약 도달하면 안전하게 목록으로 복귀.
  return '/matches';
}

