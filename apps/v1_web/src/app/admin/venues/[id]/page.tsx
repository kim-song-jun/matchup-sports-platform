'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, use, useState } from 'react';
import {
  AdminButton,
  AdminDetailSkeleton,
  AdminEmpty,
  AdminLinkButton,
  AdminPageHeader,
  AdminToasts,
  AdminUnderlineTabs,
  useAdminToast,
} from '@/components/admin';
import { useRentalVenue } from '@/hooks/use-v1-rental';
import { VenueForm } from '../venue-form';
import { VenueCourtsPanel } from './venue-courts-panel';
import { VenueOpenTimesPanel } from './venue-open-times-panel';

type VenueDetailTab = 'info' | 'courts' | 'times';

function parseTab(value: string | null): VenueDetailTab {
  if (value === 'courts' || value === 'times') return value;
  return 'info';
}

function VenueDetailContent({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const activeTab = parseTab(searchParams.get('tab'));
  const [selectedCourtId, setSelectedCourtId] = useState<string | null>(null);
  const { toasts, showToast, dismiss } = useAdminToast();
  const { data, isLoading, isError, refetch } = useRentalVenue(id);

  function handleTabChange(next: VenueDetailTab) {
    const params = new URLSearchParams(searchParams.toString());
    if (next === 'info') params.delete('tab');
    else params.set('tab', next);
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }

  function openCourtTimes(courtId: string) {
    setSelectedCourtId(courtId);
    handleTabChange('times');
  }

  const venue = data?.venue;
  const totalOpenTimes = venue ? venue.courts.reduce((sum, c) => sum + c.openTimes.length, 0) : 0;

  return (
    <div className="space-y-4">
      <AdminPageHeader
        eyebrow="구장"
        title={venue?.name ?? '구장'}
        description={
          venue
            ? `코트 ${venue.courts.length}개 · ${venue.status === 'published' ? '공개 중' : '준비 중'}`
            : undefined
        }
        back={{ fallbackHref: '/admin/venues', label: '구장 목록' }}
        action={
          venue ? (
            <AdminLinkButton
              href={`/admin/venues/bookings?q=${encodeURIComponent(venue.name)}`}
              size="sm"
              variant="secondary"
            >
              이 구장 예약 보기
            </AdminLinkButton>
          ) : undefined
        }
      />

      {isLoading ? (
        <AdminDetailSkeleton />
      ) : isError || !venue ? (
        <AdminEmpty
          role="alert"
          title="구장을 불러오지 못했어요"
          description="잠시 후 다시 시도해 주세요."
          action={
            <AdminButton size="sm" variant="secondary" onClick={() => void refetch()}>
              다시 시도
            </AdminButton>
          }
        />
      ) : (
        <>
          <AdminUnderlineTabs
            ariaLabel="구장 상세 섹션"
            idPrefix="venue-detail"
            activeKey={activeTab}
            onChange={handleTabChange}
            items={[
              { key: 'info', label: '구장 정보' },
              { key: 'courts', label: '코트 관리', badge: venue.courts.length },
              { key: 'times', label: '영업시간·가격', badge: totalOpenTimes },
            ]}
          />

          <div
            role="tabpanel"
            id={`venue-detail-panel-${activeTab}`}
            aria-labelledby={`venue-detail-tab-${activeTab}`}
          >
            {activeTab === 'info' ? (
              /* key: 저장 뒤 서버 값으로 폼을 다시 채운다. */
              <VenueForm key={JSON.stringify(venue)} venue={venue} onToast={showToast} />
            ) : activeTab === 'courts' ? (
              <VenueCourtsPanel
                venue={venue}
                onToast={showToast}
                onSelectCourtTimes={openCourtTimes}
              />
            ) : (
              <VenueOpenTimesPanel
                venue={venue}
                selectedCourtId={selectedCourtId}
                onSelectCourt={setSelectedCourtId}
                onToast={showToast}
                onGoToCourts={() => handleTabChange('courts')}
              />
            )}
          </div>
        </>
      )}

      <AdminToasts toasts={toasts} onDismiss={dismiss} />
    </div>
  );
}

export default function VenueDetailPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<AdminDetailSkeleton />}>
      <VenueDetailContent params={params} />
    </Suspense>
  );
}
