import type { Metadata } from 'next';
import { RentalListClient } from '@/components/rentals/rental-list-client';

export const metadata: Metadata = { title: '대관', robots: { index: false, follow: true } };

export default function RentalsPage() {
  return <RentalListClient />;
}
