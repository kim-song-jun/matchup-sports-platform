import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { RequireAuth } from '@/components/auth/require-auth';
import { AdminGate } from './_gate';

export const metadata: Metadata = { title: '관리자' };

export default function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <RequireAuth>
      <AdminGate>{children}</AdminGate>
    </RequireAuth>
  );
}
