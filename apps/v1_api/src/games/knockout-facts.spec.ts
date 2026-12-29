import type { Prisma } from '@prisma/client';
import { readTeamMatchKnockoutFacts } from './knockout-facts';
import { entersExtraTime } from './period-transition';

const tx = (details: unknown, match: unknown = null) => ({
  v1TournamentMatchDetails: { findUnique: jest.fn().mockResolvedValue(details) },
  v1TeamMatch: { findUnique: jest.fn().mockResolvedValue(match) },
}) as unknown as Prisma.TransactionClient;
const league = (enabled: boolean) => ({
  leagueId: 'L', game: { competitionConfig: { result: { drawDecider: { enabled, shootoutWinPoints: 2 } } } },
});

describe('readTeamMatchKnockoutFacts', () => {
  it('「승부 가리기」를 켠 리그 경기는 승자를 내야 한다', async () => {
    await expect(readTeamMatchKnockoutFacts(tx(null, league(true)), 'm')).resolves.toMatchObject({ isKnockoutFixture: true });
    await expect(readTeamMatchKnockoutFacts(tx(null, league(false)), 'm')).resolves.toMatchObject({ isKnockoutFixture: false });
  });

  it('친선 경기는 설정이 켜져 있어도 아니다', async () => {
    await expect(readTeamMatchKnockoutFacts(tx(null, { ...league(true), leagueId: null }), 'm')).resolves.toMatchObject({ isKnockoutFixture: false });
  });

  it('대회는 조별리그가 아닌 경기만이다', async () => {
    const details = (phase: string) => ({ group: { phase }, _count: { advancementSources: 0 } });
    await expect(readTeamMatchKnockoutFacts(tx(details('group')), 'm')).resolves.toMatchObject({ isKnockoutFixture: false });
    await expect(readTeamMatchKnockoutFacts(tx(details('final')), 'm')).resolves.toMatchObject({ isKnockoutFixture: true });
  });
});

describe('entersExtraTime', () => {
  const periods = [false, false, true, true].map((extraTime) => ({ durationMinutes: 5, extraTime }));
  const game = { v1Game: { findUnique: jest.fn().mockResolvedValue({ competitionConfig: { periods } }) } } as unknown as Prisma.TransactionClient;

  it('정규 마지막 → 첫 연장 경계에서만 참이다', async () => {
    await expect(Promise.all([1, 2, 3, 4].map((n) => entersExtraTime(game, 'g', n)))).resolves.toEqual([false, true, false, false]);
  });
});
