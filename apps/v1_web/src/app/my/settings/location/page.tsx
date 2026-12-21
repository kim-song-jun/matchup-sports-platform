import type { Metadata } from 'next';
import { LocationSettingsPageClient } from '@/components/my/location-settings-page-client';

export const metadata: Metadata = { title: '위치 및 활동 지역' };

export default function MyLocationSettingsPage() {
  return <LocationSettingsPageClient />;
}
