import type { Metadata } from 'next';
import { EmailLinkClient } from '@/components/my/email-link-client';

export const metadata: Metadata = { title: '이메일 로그인 연결' };

export default function MyEmailLinkPage() {
  return <EmailLinkClient />;
}
