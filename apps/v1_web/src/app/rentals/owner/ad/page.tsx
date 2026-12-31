'use client';

import { Suspense } from 'react';
import { OwnerAd } from '@/components/rentals/owner/owner-ad';
import { OwnerShell } from '@/components/rentals/owner/owner-shell';

export default function Page() {
  return (
    <Suspense>
      <OwnerShell path="/rentals/owner/ad" title="대관 목록 광고">
        {(venue) => <OwnerAd key={venue.id} venue={venue} />}
      </OwnerShell>
    </Suspense>
  );
}
