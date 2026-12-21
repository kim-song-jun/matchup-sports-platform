import type { Metadata } from 'next';
import { ProfileEditPageClient } from '@/components/my/profile-edit-page-client';

export const metadata: Metadata = { title: '프로필 수정' };

export default function MyProfileEditPage() {
  return <ProfileEditPageClient />;
}
