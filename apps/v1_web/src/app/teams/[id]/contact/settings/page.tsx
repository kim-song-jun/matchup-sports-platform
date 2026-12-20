import type { Metadata } from 'next';
import { TeamContactSettingsPageClient } from './team-contact-settings-client';

export const metadata: Metadata = { title: '컨택 설정' };

export default async function TeamContactSettingsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <TeamContactSettingsPageClient teamId={id} />;
}
