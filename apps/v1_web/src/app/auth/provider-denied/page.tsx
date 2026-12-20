import type { Metadata } from 'next';
import { AuthExceptionPageView } from '@/components/auth/auth-page';
import { getAuthExceptionViewModel } from '@/components/auth/auth.view-model';

export const metadata: Metadata = { title: '로그인 확인' };

export default function ProviderDeniedPage() {
  return <AuthExceptionPageView model={getAuthExceptionViewModel('provider-denied')} />;
}
