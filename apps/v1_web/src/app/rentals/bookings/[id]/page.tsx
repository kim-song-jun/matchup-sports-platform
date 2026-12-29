import type { Metadata } from 'next';
import { RentalBookingClient } from '@/components/rentals/rental-booking-client';

export const metadata: Metadata = { title: '예약', robots: { index: false, follow: false } };

export default async function RentalBookingPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <RentalBookingClient bookingId={id} />;
}
