'use client';

import { Suspense } from 'react';
import { OwnerTimes } from '@/components/rentals/owner/owner-times';
import { OwnerShell } from '@/components/rentals/owner/owner-shell';

export default function Page() {
  return (
    <Suspense>
      <OwnerShell path="/rentals/owner/times" title="시간표·가격 관리">
        {(venue) => <OwnerTimes key={venue.id} venue={venue} />}
      </OwnerShell>
    </Suspense>
  );
}
