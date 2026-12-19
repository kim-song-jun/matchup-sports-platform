import { OperateConsole } from '@/components/tournament-live/operate/operate-console';

interface Props {
  params: Promise<{ id: string; fixtureId: string }>;
  searchParams?: Promise<{ gameId?: string | string[] }>;
}

export default async function AdminTournamentFixtureOperatePage({ params, searchParams }: Props) {
  const [{ id, fixtureId }, resolvedSearchParams] = await Promise.all([
    params,
    searchParams ?? Promise.resolve(undefined),
  ]);
  const rawGameId = typeof resolvedSearchParams?.gameId === 'string' ? resolvedSearchParams.gameId.trim() : '';
  const initialGameId = rawGameId ? rawGameId : null;
  return <OperateConsole tournamentId={id} fixtureId={fixtureId} initialGameId={initialGameId} />;
}
