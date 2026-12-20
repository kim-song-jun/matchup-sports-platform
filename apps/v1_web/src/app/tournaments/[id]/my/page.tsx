import type { Metadata } from 'next';
import { RequireAuth } from '@/components/auth/require-auth';
import { MyRegistrationPageClient } from './my-registration-client';

export const metadata: Metadata = { title: '내 대회 참가' };

export default async function MyRegistrationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <RequireAuth>
      <MyRegistrationPageClient tournamentId={id} />
    </RequireAuth>
  );
}
