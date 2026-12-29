'use client';

import type { ReactNode } from 'react';
import { MatchTypeSegment } from '@/components/v1-ui/match-type-segment';
import { EmptyState } from '@/components/v1-ui/primitives';
import { useRentalStatus } from '@/hooks/use-v1-rental';

/** 대관을 연 환경에서만 화면을 그린다. 운영처럼 아직 안 연 곳과 상태를 못 읽은 경우는 「추후 공개 예정」이다. */
export function RentalGate({ children }: { children: ReactNode }) {
  const status = useRentalStatus();
  if (status.isPending) return <div className="tm-skeleton" style={{ height: 240, margin: 20 }} aria-hidden="true" />;
  if (!status.data?.enabled) {
    return (
      <>
        <h1 className="sr-only">대관</h1>
        <MatchTypeSegment active="rental" />
        <EmptyState title="대관" sub="추후 공개 예정이에요" cta="홈으로" ctaHref="/home" />
      </>
    );
  }
  return <>{children}</>;
}
