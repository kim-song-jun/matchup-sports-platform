import type { ReactNode } from 'react';
import { RentalGate } from '@/components/rentals/rental-gate';

export default function RentalsLayout({ children }: { children: ReactNode }) {
  return <RentalGate>{children}</RentalGate>;
}
