import type { CSSProperties } from 'react';
import { Card } from '@/components/v1-ui/primitives';
import { HOME_CHAT_ROW_LIMIT } from '@/lib/home-layout-hint';

/**
 * 홈 맨 위 카드(다음 경기 · 남은 후기)의 자리표시.
 *
 * 높이를 숫자로 박지 않고 실제 카드와 **같은 글자 클래스·여백·버튼 높이**로 줄을 쌓는다 — 줄 높이는 글자 클래스의
 * line-height 가 정하므로, 실제 카드의 줄 구성이 바뀌면 여기도 같이 바꿔야 자리가 맞는다(`NextGameCard`,
 * `PendingReviewsCard layout="row"`). 보일지 말지는 `<html>` 속성 + `tm-home-reserve-*` CSS 가 정한다
 * (`lib/home-layout-hint.ts`) — 하이드레이션 전 서버 HTML 에서도 맞아야 해서다. 서브트리는 `aria-hidden` 이다.
 */
export function NextGameCardSkeleton() {
  return (
    <div className="tm-home-reserve-next" data-home-slot="next-game" aria-hidden="true">
      <Card pad={16} style={{ minWidth: 0, marginBottom: 16 }}>
        <SkeletonLine className="tm-text-label" width="45%" />
        <SkeletonLine className="tm-text-body-lg" width="65%" style={{ marginTop: 10 }} />
        <SkeletonLine className="tm-text-caption" width="55%" style={{ marginTop: 2 }} />
        {/* 팀 줄 — 출전하는 사람에겐 「내 출전」 칩(24px)이 함께 서서 글자 줄(16px)보다 높다. */}
        <SkeletonLine className="tm-text-caption" width="75%" style={{ marginTop: 12, minHeight: 24, display: 'flex', alignItems: 'center' }} />
        <SkeletonButton style={{ marginTop: 12 }} />
      </Card>
    </div>
  );
}

/** 남은 후기 카드 자리 — 버튼 하나/둘 두 모양을 다 담고 지난 방문의 모양만 보인다. */
export function PendingReviewsSkeletonSlot() {
  return (
    <>
      <PendingReviewsCardSkeleton actions="single" />
      <PendingReviewsCardSkeleton actions="double" />
    </>
  );
}

function PendingReviewsCardSkeleton({ actions }: { actions: 'single' | 'double' }) {
  const single = actions === 'single';
  return (
    <div className={`tm-home-reserve-reviews-${actions}`} data-home-slot="pending-reviews" aria-hidden="true">
      <Card pad={16} style={{ marginBottom: 16, minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <span className="tm-skeleton" style={{ flexShrink: 0, width: 36, height: 36, borderRadius: 'var(--radius-control)' }} />
          <div style={{ flex: '1 1 120px', minWidth: 0 }}>
            <SkeletonLine className="tm-text-label" width="55%" />
            <SkeletonLine className="tm-text-caption" width="80%" style={{ marginTop: 2 }} />
          </div>
          {single ? <SkeletonButton style={{ width: 96, flexShrink: 0 }} /> : null}
        </div>
        {single ? null : <SkeletonButton style={{ marginTop: 12 }} />}
      </Card>
    </div>
  );
}

/**
 * 「최근 채팅」이 불러와지는 동안의 자리 — 줄 수는 지난 방문이 정한다(`data-home-chat`, `tm-home-reserve-chat-*`).
 * 방이 있었으면 실제 줄과 같은 `.tm-home-chat-row`(min-height 72)를 그 수만큼, 0개였으면 빈 상태 카드와 같은 클래스로
 * 쌓는다. 스크린 리더에는 서브트리를 숨기고 한 줄 안내만 읽힌다.
 */
export function HomeChatSkeleton() {
  return (
    <div aria-busy="true">
      <span className="sr-only" role="status">채팅방을 불러오고 있어요</span>
      <div className="tm-home-chat-list tm-home-reserve-chat-rows" aria-hidden="true">
        {Array.from({ length: HOME_CHAT_ROW_LIMIT }, (_, index) => (
          <div key={index} className={`tm-home-chat-row tm-home-reserve-chat-${index + 1}`}>
            <span className="tm-skeleton" style={{ flex: '0 0 38px', width: 38, height: 38, borderRadius: 'var(--radius-control)' }} />
            <div className="tm-home-chat-copy">
              <SkeletonLine className="tm-text-card-title" width="45%" />
              <SkeletonLine className="tm-text-caption" width="70%" style={{ marginTop: 2 }} />
            </div>
          </div>
        ))}
      </div>
      <div className="tm-empty-state tm-home-reserve-chat-empty" aria-hidden="true">
        <div className="tm-skeleton tm-empty-illustration" style={{ borderRadius: 'var(--radius-field)' }} />
        <SkeletonLine className="tm-text-body-lg" width={180} />
        <SkeletonLine className="tm-text-label" width={220} style={{ marginTop: 8, lineHeight: 1.5 }} />
        <SkeletonButton style={{ marginTop: 24, width: 120 }} />
      </div>
    </div>
  );
}

/** 인사 한 줄(`tm-text-label`)과 같은 높이의 막대. */
export function GreetingSkeleton({ className }: { className?: string }) {
  return <SkeletonLine className={`tm-text-label ${className ?? ''}`.trim()} width={120} />;
}

/** 줄 높이는 `className` 의 line-height 가 정하고, 막대는 그 안에서 글자 높이만큼만 칠한다. */
function SkeletonLine({ className, width, style }: { className: string; width: number | string; style?: CSSProperties }) {
  return (
    <div className={className} style={style} aria-hidden="true">
      <span
        className="tm-skeleton"
        style={{ display: 'inline-block', verticalAlign: 'middle', width, maxWidth: '100%', height: '0.8em', borderRadius: 'var(--radius-tight)' }}
      />
    </div>
  );
}

/** `.tm-btn-sm` 의 최소 높이(44px)와 같은 버튼 자리. */
function SkeletonButton({ style }: { style?: CSSProperties }) {
  return <div className="tm-skeleton" style={{ height: 'var(--size-control-sm)', borderRadius: 'var(--radius-control)', ...style }} />;
}
