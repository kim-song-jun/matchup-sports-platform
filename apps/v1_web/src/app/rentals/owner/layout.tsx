import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { RequireAuth } from '@/components/auth/require-auth';

export const metadata: Metadata = { title: '구장 관리', robots: { index: false, follow: false } };

export default function RentalOwnerLayout({ children }: { children: ReactNode }) {
  return <RequireAuth>{children}</RequireAuth>;
}
