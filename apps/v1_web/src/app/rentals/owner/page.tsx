'use client';

import { Suspense } from 'react';
import { OwnerBookings } from '@/components/rentals/owner/owner-bookings';
import { OwnerShell } from '@/components/rentals/owner/owner-shell';

export default function Page() {
  return (
    <Suspense>
      <OwnerShell path="/rentals/owner" title="예약 현황">
        {(venue) => <OwnerBookings key={venue.id} venue={venue} />}
      </OwnerShell>
    </Suspense>
  );
}
