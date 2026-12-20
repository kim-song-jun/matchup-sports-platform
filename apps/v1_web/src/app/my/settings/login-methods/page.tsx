import type { Metadata } from 'next';
import { LoginMethodsPageClient } from '@/components/my/login-methods-page-client';

export const metadata: Metadata = { title: '로그인 방법' };

export default function MyLoginMethodsPage() {
  return <LoginMethodsPageClient />;
}
