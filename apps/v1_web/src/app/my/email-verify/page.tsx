import type { Metadata } from 'next';
import { EmailVerifyPageClient } from '@/components/auth/email-verification/email-verify-page-client';

export const metadata: Metadata = { title: '이메일 인증' };

export default function MyEmailVerifyPage() {
  return <EmailVerifyPageClient />;
}
