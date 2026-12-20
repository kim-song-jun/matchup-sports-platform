import type { Metadata } from 'next';
import { LoginDevicesPageClient } from '@/components/my/login-devices-page-client';

export const metadata: Metadata = { title: '로그인 기기' };

export default function MyLoginDevicesPage() {
  return <LoginDevicesPageClient />;
}
