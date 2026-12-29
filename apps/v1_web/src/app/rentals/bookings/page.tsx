import type { Metadata } from 'next';
import { RentalMyBookingsClient } from '@/components/rentals/rental-my-bookings-client';

export const metadata: Metadata = { title: '내 예약', robots: { index: false, follow: false } };

export default function RentalBookingsPage() {
  return <RentalMyBookingsClient />;
}
