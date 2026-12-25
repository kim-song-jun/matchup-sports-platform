import type { Metadata } from 'next';
import { AccountRecoveryClient } from '@/components/auth/account-recovery-client';
import { sanitizeRedirectPath } from '@/lib/session-storage';

export const metadata: Metadata = { title: '계정 찾기' };

export default async function FindAccountPage({ searchParams }: {
  searchParams: Promise<{ mode?: string | string[]; redirect?: string | string[] }>;
}) {
  const query = await searchParams;
  return <AccountRecoveryClient
    initialMode={query.mode === 'reset-password' ? 'reset-password' : undefined}
    redirectPath={sanitizeRedirectPath(typeof query.redirect === 'string' ? query.redirect : null)}
  />;
}
