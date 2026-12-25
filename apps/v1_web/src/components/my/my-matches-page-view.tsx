import Link from 'next/link';
import { PageSkeleton } from '@/components/v1-ui/page-skeleton';
import { ChevronLeftIcon } from '@/components/v1-ui/icons';
import { Card, EmptyState, ErrorState } from '@/components/v1-ui/primitives';
import type { MyMatch, MyMatchesViewModel } from './my.types';
import { AppBackLink } from '@/components/v1-ui/app-back-link';
import { gaClick } from '@/lib/click-analytics';

export function MyMatchesPageView({ model }: { model: MyMatchesViewModel }) {
  const joined = model.mode === 'joined';
  // 셸 승격(U36): title/activeTab/bottomNav/backHref는 route-chrome/fragments/my-home.ts로
  // 옮겼다(정적).
  return (
      <div className="tm-my-shell tm-my-matches-desktop tm-content-enter">
        {/* Desktop page head — hidden on mobile via tm-show-desktop */}
        <div className="tm-desktop-page-head tm-show-desktop">
          <AppBackLink className="tm-desktop-back" fallbackHref={"/my"}>
            <ChevronLeftIcon size={22} strokeWidth={2.5} />
          </AppBackLink>
          <h1 className="tm-text-heading">내 매치</h1>
        </div>
        {/* 선택 상태를 primary 로 칠하면 "이 화면의 주요 행동"으로 읽힌다(§14) — 칩으로 표현한다. */}
        <div className="tm-segment-row">
          <Link className={`tm-chip ${joined ? 'tm-chip-active' : ''}`} href={`/my/matches/joined${model.typeFilter === 'all' ? '' : `?type=${model.typeFilter}`}`} aria-current={joined ? 'page' : undefined}>신청·참여 매치</Link>
          <Link className={`tm-chip ${!joined ? 'tm-chip-active' : ''}`} href={`/my/matches/created${model.typeFilter === 'all' ? '' : `?type=${model.typeFilter}`}`} aria-current={!joined ? 'page' : undefined}>생성한 매치</Link>
        </div>
        <div className="tm-team-form-chip-row" role="group" aria-label="매치 유형" style={{ marginTop: 12 }}>
          {model.filters.map((filter) => (
            <Link
              key={filter.key}
              className={`tm-chip ${model.typeFilter === filter.key ? 'tm-chip-active' : ''}`}
              href={filter.href}
              aria-current={model.typeFilter === filter.key ? 'page' : undefined}
            >
              {filter.label}
            </Link>
          ))}
        </div>
        {model.loading ? <PageSkeleton variant="list" /> : null}
        {model.error ? (
          <ErrorState
            title="매치 목록을 불러오지 못했어요"
            message="잠시 후 다시 시도해 주세요."
            onRetry={model.onRetry}
            retryLabel="다시 불러오기"
          />
        ) : null}
        {model.partialError ? (
          <Card pad={16} className="tm-auth-soft-card-warning">
            <div className="tm-text-body">{model.partialError.message}</div>
            <button className="tm-btn tm-btn-sm tm-btn-neutral" style={{ marginTop: 10 }} type="button" onClick={model.partialError.onRetry}>다시 불러오기</button>
          </Card>
        ) : null}
        <div className="tm-my-list-stack">
          {/* 일부 소스라도 조회에 실패했다면 전체가 비었다고 확정하지 않는다. */}
          {!model.loading && !model.error && !model.partialError && model.matches.length === 0 ? (
            <EmptyState
              fill
              illustration={{ name: 'matches-empty' }}
              title={model.emptyState.title}
              sub={model.emptyState.sub}
              cta={model.emptyState.cta}
              ctaHref={model.emptyState.ctaHref}
              ctaTracking={model.emptyState.ctaTracking}
            />
          ) : (
            model.matches.map((match) => <MyMatchCard key={`${match.kind}:${match.id}`} match={match} manage={model.mode === 'created'} />)
          )}
        </div>
        {model.loadMoreError ? <p role="alert" className="tm-text-caption">이전 참여 이력을 불러오지 못했어요. 다시 시도해 주세요.</p> : null}
        {model.hasNext ? <button type="button" className="tm-btn tm-btn-md tm-btn-neutral tm-btn-block" style={{ marginTop: 16 }} disabled={model.loadMorePending} onClick={model.onLoadMore} {...gaClick('load_more')}>{model.loadMorePending ? '불러오는 중' : model.loadMoreError ? '다시 불러오기' : '더 보기'}</button> : null}
      </div>
  );
}

function MyMatchCard({ match, manage }: { match: MyMatch; manage?: boolean }) {
  const canReview = Boolean(match.reviewHref);
  return (
    <Card pad={16}>
      <div className="tm-my-card-context">
        <span className="tm-badge tm-badge-grey">{match.kindLabel}</span>
        {match.contextLabel ? <span className="tm-text-caption tm-my-card-context-label">{match.contextLabel}</span> : null}
      </div>
      <div className="tm-my-card-head">
        <div className="tm-my-card-copy">
          <div className="tm-text-body-lg tm-my-card-title">{match.title}</div>
          <div className="tm-text-caption tm-my-card-meta">{match.meta}</div>
        </div>
        <span className={`tm-badge tm-my-card-status ${match.status === 'pending' ? 'tm-badge-orange' : match.status === 'ended' ? 'tm-badge-grey' : 'tm-badge-blue'}`}>{match.statusLabel}</span>
      </div>
      {match.note ? <p className="tm-text-caption tm-my-card-note">{match.note}</p> : null}
      <div className="tm-my-card-actions">
        <Link className="tm-btn tm-btn-sm tm-btn-neutral" href={match.href}>상세</Link>
        {manage && match.manageHref ? <Link className="tm-btn tm-btn-sm tm-btn-neutral" href={match.manageHref}>{match.manageLabel ?? '참가 관리'}</Link> : !manage && canReview ? <Link className="tm-btn tm-btn-sm tm-btn-primary" href={match.reviewHref ?? '/my/reviews'}>리뷰</Link> : !manage ? <button className="tm-btn tm-btn-sm tm-btn-neutral" type="button" disabled>{match.status === 'ended' ? '리뷰 불가' : '리뷰 대기'}</button> : null}
      </div>
    </Card>
  );
}
