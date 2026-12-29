import type { Prisma } from '@prisma/client';
import { parseDrawDecider } from '../tournaments/competition-config/competition-config.parse';
import type { KnockoutFixtureFacts } from './core/knockout-penalties';

/**
 * 이 팀 매치가 승자를 반드시 내야 하는 경기인가 — 대회 토너먼트 경기, 또는 「승부 가리기」를 켠 정규 리그 경기.
 * 리그 설정은 경기에 고정된 설정 버전에서 읽는다.
 */
export async function readTeamMatchKnockoutFacts(
  tx: Prisma.TransactionClient,
  teamMatchId: string | null,
): Promise<KnockoutFixtureFacts> {
  if (teamMatchId === null) return { isKnockoutFixture: false, hasAdvancementEdges: false };
  const details = await tx.v1TournamentMatchDetails.findUnique({
    where: { teamMatchId },
    select: { group: { select: { phase: true } }, _count: { select: { advancementSources: true } } },
  });
  if (details === null) {
    const match = await tx.v1TeamMatch.findUnique({
      where: { id: teamMatchId },
      select: { leagueId: true, game: { select: { competitionConfig: { select: { result: true } } } } },
    });
    const isLeagueDecider = Boolean(match?.leagueId) && parseDrawDecider(match?.game?.competitionConfig.result ?? null).enabled;
    return { isKnockoutFixture: isLeagueDecider, hasAdvancementEdges: false, isLeagueDecider };
  }
  return {
    isKnockoutFixture: details.group !== null && details.group.phase !== 'group',
    hasAdvancementEdges: (details._count.advancementSources ?? 0) > 0,
  };
}
