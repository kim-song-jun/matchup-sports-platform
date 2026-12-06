import { TeamDuesStartPageClient } from '@/components/teams/team-dues-start-client';

export default async function TeamDuesStartPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <TeamDuesStartPageClient teamId={id} />;
}
