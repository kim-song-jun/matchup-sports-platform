import type { Metadata } from 'next';
import { LocationSettingsPageClient } from '@/components/my/my-api-clients';

export const metadata: Metadata = { title: '위치 및 활동 지역' };

export default function MyLocationSettingsPage() {
  return <LocationSettingsPageClient />;
}
