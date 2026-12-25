import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ScoreboardPageClient } from '@/components/scoreboard/scoreboard-page-client';
import { buildNoIndexMetadata, fetchPublicV1 } from '@/lib/seo';
import { parseScoreboardParams } from '@/lib/scoreboard-route';
import type { V1TournamentDetail } from '@/types/api';

type SearchParams = Record<string, string | string[] | undefined>;

const fetchTournament = (id: string) =>
  fetchPublicV1<V1TournamentDetail>(`/tournaments/${encodeURIComponent(id)}`, { cache: 'no-store' });

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const tournament = await fetchTournament(id);
  return buildNoIndexMetadata(tournament ? `${tournament.title} 전광판` : '공개된 대회·리그만 볼 수 있어요');
}

export default async function ScoreboardPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<SearchParams>;
}) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  // 일정은 서버 HTML 에 싣지 않는다 — 화면이 마운트된 뒤 받아 첫 응답을 이벤트 비교의 기준으로 삼는다.
  const tournament = await fetchTournament(id);
  if (!tournament) notFound();

  const first = (name: string) => {
    const value = query[name];
    return (Array.isArray(value) ? value[0] : value) ?? null;
  };
  return <ScoreboardPageClient tournamentId={id} seed={tournament} params={parseScoreboardParams({ get: first })} />;
}
