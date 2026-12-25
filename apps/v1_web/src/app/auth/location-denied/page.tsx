import type { Metadata } from 'next';
import { AuthExceptionPageView } from '@/components/auth/auth-page';
import { getAuthExceptionViewModel } from '@/components/auth/auth.view-model';

export const metadata: Metadata = { title: '위치 권한 안내' };

export default function LocationDeniedPage() {
  return <AuthExceptionPageView model={getAuthExceptionViewModel('location-denied')} />;
}
