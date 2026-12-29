import type { Metadata } from 'next';
import { Suspense } from 'react';
import { RentalVenueClient } from '@/components/rentals/rental-venue-client';

export const metadata: Metadata = { title: '구장', robots: { index: false, follow: true } };

export default async function RentalVenuePage({ params }: { params: Promise<{ venueId: string }> }) {
  const { venueId } = await params;
  return (
    <Suspense>
      <RentalVenueClient venueId={venueId} />
    </Suspense>
  );
}
