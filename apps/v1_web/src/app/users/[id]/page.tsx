import type { Metadata } from 'next';
import { PublicProfilePageClient } from '@/components/users/public-profile-client';

export const metadata: Metadata = { title: '선수 프로필' };

export default async function PublicUserProfilePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <PublicProfilePageClient userId={id} />;
}
