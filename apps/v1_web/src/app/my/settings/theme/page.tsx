import type { Metadata } from 'next';
import { ThemeSettingsPageClient } from '@/components/my/theme-settings-page-client';

export const metadata: Metadata = { title: '화면 테마' };

export default function MyThemeSettingsPage() {
  return <ThemeSettingsPageClient />;
}
