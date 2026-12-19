import { LeagueOverviewClient } from './league-overview-client';

interface Props {
  params: Promise<{ leagueId: string }>;
}

/** 리그 운영 개요 — 대회 상세 `/overview` 와 같은 틀이다. */
export default async function AdminLeagueOverviewPage({ params }: Props) {
  const { leagueId } = await params;
  return <LeagueOverviewClient leagueId={leagueId} />;
}
