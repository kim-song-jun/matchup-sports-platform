import type { Metadata } from 'next';
import { PhoneVerifyPageClient } from '@/components/auth/phone-verification/phone-verify-page-client';

export const metadata: Metadata = { title: '휴대폰 인증' };

export default function MyPhoneVerifyPage() {
  return <PhoneVerifyPageClient />;
}
