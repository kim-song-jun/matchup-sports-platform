import type { Metadata } from 'next';
import { ProfileEditPageClient } from '@/components/my/my-api-clients';

export const metadata: Metadata = { title: '프로필 수정' };

export default function MyProfileEditPage() {
  return <ProfileEditPageClient />;
}
