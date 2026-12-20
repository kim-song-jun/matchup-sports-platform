import type { Metadata } from 'next';
import { WithdrawalCancelClient } from '@/components/auth/withdrawal-cancel-client';

export const metadata: Metadata = { title: '탈퇴 철회' };

export default function WithdrawalCancelPage() {
  return <WithdrawalCancelClient />;
}
