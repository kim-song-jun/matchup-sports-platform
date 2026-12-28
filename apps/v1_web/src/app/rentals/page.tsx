import type { Metadata } from 'next';
import { EmptyState } from '@/components/v1-ui/primitives';
import { MatchTypeSegment } from '@/components/v1-ui/match-type-segment';

export const metadata: Metadata = { title: '대관', robots: { index: false, follow: true } };

export default function RentalsPage() {
  return (
    <>
      <h1 className="sr-only">대관</h1>
      <MatchTypeSegment active="rental" />
      <EmptyState title="대관" sub="추후 공개 예정이에요" cta="홈으로" ctaHref="/home" />
    </>
  );
}
