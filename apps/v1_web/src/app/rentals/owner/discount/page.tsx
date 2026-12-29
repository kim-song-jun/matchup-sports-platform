'use client';

import { Suspense } from 'react';
import { OwnerDiscount } from '@/components/rentals/owner/owner-discount';
import { OwnerShell } from '@/components/rentals/owner/owner-shell';

export default function Page() {
  return (
    <Suspense>
      <OwnerShell path="/rentals/owner/discount" title="빈 시간 자동 할인">
        {(venue) => <OwnerDiscount key={venue.id} venue={venue} />}
      </OwnerShell>
    </Suspense>
  );
}
