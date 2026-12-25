'use client';

import { use } from 'react';
import { AdminPageHeader } from '@/components/admin';
import { useRentalVenue } from '@/hooks/use-v1-rental';
import { VenueForm } from '../venue-form';

export default function VenueDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { data, isLoading, isError } = useRentalVenue(id);
  return (
    <>
      <AdminPageHeader title={data?.venue.name ?? '구장'} description={data ? `코트 ${data.venue.courts.length}개 · ${data.venue.status === 'published' ? '공개 중' : '준비 중'}` : undefined} back={{ fallbackHref: '/admin/venues', label: '구장 목록' }} />
      {isLoading && <p className="text-[var(--text-muted)]">불러오는 중…</p>}
      {isError && <p role="alert" className="text-[var(--red700)]">구장을 불러오지 못했어요.</p>}
      {/* key: 저장 뒤 서버 값으로 폼을 다시 채운다. */}
      {data && <VenueForm key={JSON.stringify(data.venue)} venue={data.venue} />}
    </>
  );
}
