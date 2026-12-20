import type { Metadata } from 'next';
import { EmailChangeClient } from '@/components/my/email-change-client';

export const metadata: Metadata = { title: '이메일 변경' };

export default function MyEmailChangePage() {
  return <EmailChangeClient />;
}
