import type { Metadata } from 'next';
import { WithdrawalPageClient } from '@/components/my/withdrawal-page-client';

export const metadata: Metadata = { title: '회원 탈퇴' };

export default function MyWithdrawalPage() {
  return <WithdrawalPageClient />;
}
