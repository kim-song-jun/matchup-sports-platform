import type { Metadata } from 'next';
import { EmailLoginClient } from '@/components/auth/email-login-client';
import { sanitizeRedirectPath } from '@/lib/session-storage';

export const metadata: Metadata = { title: '이메일 로그인' };

export default async function EmailLoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const redirectPath = sanitizeRedirectPath(typeof params.redirect === 'string' ? params.redirect : null);
  return <EmailLoginClient redirectPath={redirectPath} />;
}
