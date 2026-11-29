import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { BracketPageClient } from './bracket-page-client';
import { JsonLd } from '@/components/seo/json-ld';
import { isBracketPublished } from '@/lib/bracket-visibility';
import { hasTournamentFixturePages } from '@/lib/public-competition-discovery';
import { buildNoIndexMetadata, buildPublicMetadata, buildTournamentSubpageDescription, fetchPublicV1 } from '@/lib/seo';
import { buildTournamentSubpageBreadcrumbLd } from '@/lib/structured-data';
import { fetchTournamentScheduleSeed } from '@/lib/tournament-schedule-seed';
import { resolveTournamentImage } from '@/lib/tournament-promo';
import type { V1TournamentDetail } from '@/types/api';

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const tournament = await fetchPublicV1<V1TournamentDetail>(`/tournaments/${encodeURIComponent(id)}`, { cache: 'no-store' });
  if (!tournament) return buildNoIndexMetadata('대진표를 찾을 수 없어요');
  return buildPublicMetadata({
    title: `${tournament.title} 대진표`,
    description: buildTournamentSubpageDescription(tournament, 'bracket'),
    path: `/tournaments/${id}/bracket`,
    image: resolveTournamentImage(tournament, 'cover'),
  });
}

export default async function TournamentBracketPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const tournament = await fetchPublicV1<V1TournamentDetail>(`/tournaments/${encodeURIComponent(id)}`, { cache: 'no-store' });
  if (!tournament) notFound();
  // 기본 탭인 경기 일정도 서버 HTML 에 실린다 — 경기 상세로 가는 링크가 크롤러가 받는 첫 HTML 에 들어간다.
  // 일정 탭이 없는 화면(정규 리그·단계형 대회)과 대진 공개 전에는 요청하지 않는다.
  const scheduleSeed = hasTournamentFixturePages(tournament.kind) && !tournament.stagePlan
    && isBracketPublished(tournament.bracketPublishedAt, tournament.bracketPublishScheduledAt)
    ? await fetchTournamentScheduleSeed(id)
    : null;
  // 404 판정에 받은 응답을 첫 화면으로 넘긴다 — 크롤러가 받는 서버 HTML 에 실제 내용이 들어간다.
  return (
    <>
      <JsonLd data={buildTournamentSubpageBreadcrumbLd({ id, title: tournament.title }, { name: '대진표', segment: 'bracket' })} />
      <BracketPageClient tournamentId={id} seed={tournament} scheduleSeed={scheduleSeed ?? undefined} />
    </>
  );
}
