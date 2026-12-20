import type { Metadata } from 'next';
import { AuthExceptionPageView } from '@/components/auth/auth-page';
import { getAuthExceptionViewModel } from '@/components/auth/auth.view-model';

export const metadata: Metadata = { title: '계정 이용 제한' };

export default function BlockedAccountPage() {
  return <AuthExceptionPageView model={getAuthExceptionViewModel('blocked')} />;
}
