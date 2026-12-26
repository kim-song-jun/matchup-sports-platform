import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { AdminScopeWrapper } from '@/components/admin/admin-scope-wrapper';
import { RequireAuth } from '@/components/auth/require-auth';

export const metadata: Metadata = { title: '대회 관리' };

export default function TournamentManagementLayout({ children }: { children: ReactNode }) {
  return (
    <RequireAuth>
      <AdminScopeWrapper>
        <main className="min-h-screen bg-[var(--bg)] px-4 py-6 md:px-6 lg:px-8">{children}</main>
      </AdminScopeWrapper>
    </RequireAuth>
  );
}
