import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { TournamentCampaignTemplate } from '@/components/tournaments/tournament-campaign-template';
import { CampaignChromeBridge } from './campaign-chrome-bridge';
import { loadPublicTournamentCampaign } from './load-public-tournament-campaign';
import { buildNoIndexMetadata, buildPublicMetadata, metadataDescription } from '@/lib/seo';

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const result = await loadPublicTournamentCampaign(slug);
  if (result.kind === 'not_found') return buildNoIndexMetadata('대회 캠페인을 찾을 수 없어요');

  return buildPublicMetadata({
    title: result.campaign.content.hero.title || result.campaign.tournament.title,
    description: metadataDescription(
      result.campaign.content.hero.summary || result.campaign.content.intro.body,
      `${result.campaign.tournament.title} 대회 캠페인을 확인해 보세요.`,
    ),
    path: `/tournaments/campaigns/${slug}`,
    image: result.campaign.content.hero.imageUrl || result.campaign.tournament.coverImageUrl,
  });
}

// 뒤로가기는 들어온 화면(origin)으로 가고, 들어온 화면이 없으면(공유 링크·새 탭) 이 backHref 로 간다.
export default async function TournamentCampaignPage({
  params,
}: {
  readonly params: Promise<{ readonly slug: string }>;
}) {
  const { slug } = await params;
  const result = await loadPublicTournamentCampaign(slug);

  if (result.kind === 'not_found') notFound();

  return (
    <CampaignChromeBridge title={result.campaign.tournament.title} backHref="/tournaments">
      <TournamentCampaignTemplate campaign={result.campaign} />
    </CampaignChromeBridge>
  );
}
