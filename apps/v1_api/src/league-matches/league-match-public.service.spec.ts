import { LeagueMatchPublicService } from './league-match-public.service';

describe('LeagueMatchPublicService — standingsBatch & listMine N+1 elimination', () => {
  const futureStart1 = new Date('2099-05-01T10:00:00.000Z');
  const futureStart2 = new Date('2099-05-08T10:00:00.000Z');
  const futureStart3 = new Date('2099-05-15T10:00:00.000Z');
  const pastStart = new Date('2020-01-01T10:00:00.000Z');

  function makeFixturesDataset() {
    const leagues = [
      {
        id: 'lg-1',
        title: '1부 리그',
        status: 'in_progress',
        scheduledAt: new Date('2026-03-01T00:00:00.000Z'),
        scheduledEndAt: new Date('2026-06-30T00:00:00.000Z'),
        tier: 1,
        seasonNo: 1,
        regionId: 'region-1',
        sport: { id: 'sport-1', code: 'futsal', name: '풋살' },
        region: { id: 'region-1', name: '강남구' },
        series: { id: 'series-1', title: '강남 시리즈', tierCount: 2, promotionRuleJson: null },
        registrations: [
          { teamId: 'my-team-1', team: { name: '내 팀 A', profile: { logoUrl: 'https://cdn/a.png' } } },
          { teamId: 'opp-1', team: { name: '상대 팀 1', profile: { logoUrl: null } } },
        ],
        _count: { registrations: 2 },
      },
      {
        id: 'lg-2',
        title: '2부 리그',
        status: 'in_progress',
        scheduledAt: new Date('2026-03-01T00:00:00.000Z'),
        scheduledEndAt: new Date('2026-06-30T00:00:00.000Z'),
        tier: 2,
        seasonNo: 1,
        regionId: 'region-1',
        sport: { id: 'sport-1', code: 'futsal', name: '풋살' },
        region: { id: 'region-1', name: '강남구' },
        series: { id: 'series-1', title: '강남 시리즈', tierCount: 2, promotionRuleJson: null },
        registrations: [
          { teamId: 'my-team-1', team: { name: '내 팀 A', profile: { logoUrl: 'https://cdn/a.png' } } },
          { teamId: 'opp-2', team: { name: '상대 팀 2', profile: { logoUrl: 'https://cdn/2.png' } } },
        ],
        _count: { registrations: 2 },
      },
      {
        id: 'lg-3',
        title: '종료 리그',
        status: 'completed',
        scheduledAt: new Date('2026-01-01T00:00:00.000Z'),
        scheduledEndAt: new Date('2026-02-28T00:00:00.000Z'),
        tier: null,
        seasonNo: null,
        regionId: 'region-2',
        sport: { id: 'sport-1', code: 'futsal', name: '풋살' },
        region: { id: 'region-2', name: '서초구' },
        series: null,
        registrations: [
          { teamId: 'my-team-2', team: { name: '내 팀 B', profile: { logoUrl: null } } },
          { teamId: 'opp-3', team: { name: '상대 팀 3', profile: { logoUrl: null } } },
        ],
        _count: { registrations: 2 },
      },
      {
        id: 'lg-draft',
        title: '준비 중 리그',
        status: 'draft',
        scheduledAt: new Date('2026-07-01T00:00:00.000Z'),
        scheduledEndAt: new Date('2026-09-30T00:00:00.000Z'),
        tier: null,
        seasonNo: null,
        regionId: 'region-1',
        sport: { id: 'sport-1', code: 'futsal', name: '풋살' },
        region: { id: 'region-1', name: '강남구' },
        series: null,
        registrations: [
          { teamId: 'my-team-1', team: { name: '내 팀 A', profile: { logoUrl: 'https://cdn/a.png' } } },
        ],
        _count: { registrations: 1 },
      },
    ];

    const teamMatches = [
      // lg-1: 1 confirmed win (3:1), 1 past pending (ignored for nextFixture), 1 future pending, 1 cancelled
      {
        id: 'tm-1-confirmed',
        leagueId: 'lg-1',
        hostTeamId: 'my-team-1',
        approvedApplicantTeamId: 'opp-1',
        startAt: pastStart,
        status: 'completed',
        game: { id: 'g-1', currentOfficialRevisionId: 'rev-1', currentOfficialRevision: { state: 'OFFICIAL' } },
      },
      {
        id: 'tm-1-past-pending',
        leagueId: 'lg-1',
        hostTeamId: 'my-team-1',
        approvedApplicantTeamId: 'opp-1',
        startAt: pastStart,
        status: 'matched',
        game: { id: 'g-1-past', currentOfficialRevisionId: null, currentOfficialRevision: null },
      },
      {
        id: 'tm-1-next',
        leagueId: 'lg-1',
        hostTeamId: 'opp-1',
        approvedApplicantTeamId: 'my-team-1',
        startAt: futureStart2,
        status: 'matched',
        game: { id: 'g-1-next', currentOfficialRevisionId: null, currentOfficialRevision: null },
      },
      {
        id: 'tm-1-cancelled',
        leagueId: 'lg-1',
        hostTeamId: 'my-team-1',
        approvedApplicantTeamId: 'opp-1',
        startAt: futureStart1,
        status: 'cancelled',
        game: { id: 'g-1-can', currentOfficialRevisionId: null, currentOfficialRevision: null },
      },
      // lg-2: 1 confirmed draw (2:2), 1 voided, 2 future pending (earliest is futureStart1)
      {
        id: 'tm-2-confirmed',
        leagueId: 'lg-2',
        hostTeamId: 'opp-2',
        approvedApplicantTeamId: 'my-team-1',
        startAt: pastStart,
        status: 'completed',
        game: { id: 'g-2', currentOfficialRevisionId: 'rev-2', currentOfficialRevision: { state: 'OFFICIAL' } },
      },
      {
        id: 'tm-2-void',
        leagueId: 'lg-2',
        hostTeamId: 'my-team-1',
        approvedApplicantTeamId: 'opp-2',
        startAt: futureStart1,
        status: 'matched',
        game: { id: 'g-2-void', currentOfficialRevisionId: 'rev-2-void', currentOfficialRevision: { state: 'VOID' } },
      },
      {
        id: 'tm-2-later',
        leagueId: 'lg-2',
        hostTeamId: 'my-team-1',
        approvedApplicantTeamId: 'opp-2',
        startAt: futureStart3,
        status: 'matched',
        game: { id: 'g-2-later', currentOfficialRevisionId: null, currentOfficialRevision: null },
      },
      {
        id: 'tm-2-earliest',
        leagueId: 'lg-2',
        hostTeamId: 'my-team-1',
        approvedApplicantTeamId: 'opp-2',
        startAt: futureStart1,
        status: 'matched',
        game: { id: 'g-2-earliest', currentOfficialRevisionId: null, currentOfficialRevision: null },
      },
      // lg-3: completed 0:2 loss for my-team-2
      {
        id: 'tm-3-confirmed',
        leagueId: 'lg-3',
        hostTeamId: 'my-team-2',
        approvedApplicantTeamId: 'opp-3',
        startAt: pastStart,
        status: 'completed',
        game: { id: 'g-3', currentOfficialRevisionId: 'rev-3', currentOfficialRevision: { state: 'OFFICIAL' } },
      },
    ];

    const facts = [
      { gameId: 'g-1', revisionId: 'rev-1', homeScore: 3, awayScore: 1 },
      { gameId: 'g-2', revisionId: 'rev-2', homeScore: 2, awayScore: 2 },
      { gameId: 'g-3', revisionId: 'rev-3', homeScore: 0, awayScore: 2 },
    ];

    const promotions = [
      { fromLeagueId: 'lg-2', teamId: 'my-team-1', kind: 'promoted', toTier: 1 },
      { fromLeagueId: 'lg-2', teamId: 'opp-2', kind: 'stayed', toTier: 2 },
    ];

    return { leagues, teamMatches, facts, promotions };
  }

  function makePrisma() {
    const data = makeFixturesDataset();
    const myTeamIds = ['my-team-1', 'my-team-2'];

    const v1TeamMembership = {
      findMany: jest.fn(async () => myTeamIds.map((teamId) => ({ teamId }))),
    };

    const v1Tournament = {
      findFirst: jest.fn(async ({ where }: { where: Record<string, unknown> }) => {
        const serialized = JSON.stringify(where);
        const target = data.leagues.find((l) => serialized.includes(`"id":"${l.id}"`));
        return target ?? null;
      }),
      findMany: jest.fn(async ({ where }: { where: Record<string, unknown> }) => {
        const serialized = JSON.stringify(where);
        // Batch standings lookup filters by `id: { in: [...] }`
        const idInMatch = serialized.match(/"id":\{"in":\[([^\]]+)\]\}/);
        if (idInMatch) {
          const ids = JSON.parse(`[${idInMatch[1]}]`) as string[];
          return data.leagues.filter((l) => ids.includes(l.id));
        }
        // listMine mirrors lookup filters registrations by myTeamIds and returns only my registrations
        return data.leagues.map((l) => ({
          ...l,
          registrations: l.registrations
            .filter((r) => myTeamIds.includes(r.teamId))
            .map((r) => ({ teamId: r.teamId, team: { name: r.team.name } })),
        }));
      }),
    };

    const v1TeamMatch = {
      findMany: jest.fn(async ({ where }: { where: Record<string, unknown> }) => {
        if (typeof where.leagueId === 'string') {
          return data.teamMatches.filter((tm) => tm.leagueId === where.leagueId);
        }
        const ids = (where.leagueId as { in: string[] }).in;
        return data.teamMatches.filter((tm) => ids.includes(tm.leagueId));
      }),
    };

    const v1GameOfficialFact = {
      findMany: jest.fn(async ({ where }: { where: { revisionId: { in: string[] } } }) =>
        data.facts.filter((f) => where.revisionId.in.includes(f.revisionId)),
      ),
    };

    const v1LeaguePromotion = {
      findMany: jest.fn(async ({ where }: { where: { fromLeagueId: string | { in: string[] } } }) => {
        if (typeof where.fromLeagueId === 'string') {
          return data.promotions.filter((p) => p.fromLeagueId === where.fromLeagueId);
        }
        const ids = where.fromLeagueId.in;
        return data.promotions.filter((p) => ids.includes(p.fromLeagueId));
      }),
    };

    return {
      prisma: {
        v1TeamMembership,
        v1Tournament,
        v1TeamMatch,
        v1GameOfficialFact,
        v1LeaguePromotion,
      } as never,
      mocks: {
        v1TeamMembership,
        v1Tournament,
        v1TeamMatch,
        v1GameOfficialFact,
        v1LeaguePromotion,
      },
    };
  }

  it('standingsBatch([]) returns empty Map without touching Prisma', async () => {
    const { prisma, mocks } = makePrisma();
    const service = new LeagueMatchPublicService(prisma);

    const result = await service.standingsBatch([]);

    expect(result.size).toBe(0);
    expect(mocks.v1Tournament.findMany).not.toHaveBeenCalled();
    expect(mocks.v1TeamMatch.findMany).not.toHaveBeenCalled();
    expect(mocks.v1GameOfficialFact.findMany).not.toHaveBeenCalled();
    expect(mocks.v1LeaguePromotion.findMany).not.toHaveBeenCalled();
  });

  it('standingsBatch computes identical per-league standings and pendingFixtures in constant batched queries', async () => {
    const { prisma: singlePrisma } = makePrisma();
    const singleService = new LeagueMatchPublicService(singlePrisma);
    const expected1 = await singleService.standings('lg-1');
    const expected2 = await singleService.standings('lg-2');
    const expected3 = await singleService.standings('lg-3');

    const { prisma, mocks } = makePrisma();
    const service = new LeagueMatchPublicService(prisma);
    const batched = await service.standingsBatch(['lg-1', 'lg-2', 'lg-3']);

    // Constant O(1) batched queries regardless of 3 leagues (never per-league N+1)
    expect(mocks.v1Tournament.findFirst).not.toHaveBeenCalled();
    expect(mocks.v1Tournament.findMany).toHaveBeenCalledTimes(1);
    expect(mocks.v1TeamMatch.findMany).toHaveBeenCalledTimes(1);
    expect(mocks.v1LeaguePromotion.findMany).toHaveBeenCalledTimes(1);
    expect(mocks.v1GameOfficialFact.findMany).toHaveBeenCalledTimes(1);

    expect(batched.get('lg-1')).toEqual(expected1);
    expect(batched.get('lg-2')).toEqual(expected2);
    expect(batched.get('lg-3')).toEqual(expected3);
  });

  it('listMine executes constant batched queries across 3 active leagues + 1 draft league with identical standings and nextFixture', async () => {
    const { prisma, mocks } = makePrisma();
    const service = new LeagueMatchPublicService(prisma);
    const standingsSpy = jest.spyOn(service, 'standings');

    const result = await service.listMine('user-1');

    // Never falls back to per-league N+1 standings() calls
    expect(standingsSpy).not.toHaveBeenCalled();
    // Constant query count for 3 active leagues:
    // 1 membership + 2 v1Tournament (mirrors + batch) + 1 v1TeamMatch + 1 v1LeaguePromotion + 1 v1GameOfficialFact
    expect(mocks.v1TeamMembership.findMany).toHaveBeenCalledTimes(1);
    expect(mocks.v1Tournament.findMany).toHaveBeenCalledTimes(2);
    expect(mocks.v1TeamMatch.findMany).toHaveBeenCalledTimes(1);
    expect(mocks.v1LeaguePromotion.findMany).toHaveBeenCalledTimes(1);
    expect(mocks.v1GameOfficialFact.findMany).toHaveBeenCalledTimes(1);

    // Ordered active -> draft -> completed
    expect(result.items.map((item) => item.leagueId)).toEqual(['lg-1', 'lg-2', 'lg-draft', 'lg-3']);

    const lg1 = result.items.find((item) => item.leagueId === 'lg-1')!;
    expect(lg1.myTeams).toEqual([
      {
        teamId: 'my-team-1',
        name: '내 팀 A',
        standing: { position: 1, points: 3, played: 1, wins: 1, draws: 0, losses: 0, goalDifference: 2 },
        nextFixture: {
          teamMatchId: 'tm-1-next',
          startAt: futureStart2,
          opponentTeamId: 'opp-1',
          opponentTeamName: '상대 팀 1',
        },
      },
    ]);

    const lg2 = result.items.find((item) => item.leagueId === 'lg-2')!;
    expect(lg2.myTeams).toEqual([
      {
        teamId: 'my-team-1',
        name: '내 팀 A',
        standing: { position: 1, points: 1, played: 1, wins: 0, draws: 1, losses: 0, goalDifference: 0 },
        nextFixture: {
          teamMatchId: 'tm-2-earliest',
          startAt: futureStart1,
          opponentTeamId: 'opp-2',
          opponentTeamName: '상대 팀 2',
        },
      },
    ]);

    const lgDraft = result.items.find((item) => item.leagueId === 'lg-draft')!;
    expect(lgDraft.myTeams[0]).toMatchObject({ standing: null, nextFixture: null });

    const lg3 = result.items.find((item) => item.leagueId === 'lg-3')!;
    expect(lg3.myTeams).toEqual([
      {
        teamId: 'my-team-2',
        name: '내 팀 B',
        standing: { position: 2, points: 0, played: 1, wins: 0, draws: 0, losses: 1, goalDifference: -2 },
        nextFixture: null,
      },
    ]);
  });
});

describe('LeagueMatchPublicService.list — teamId 는 팀 상세 "참가 중인 경기"', () => {
  function capture() {
    const findMany = jest.fn().mockResolvedValue([]);
    const service = new LeagueMatchPublicService({ v1Tournament: { findMany } } as never);
    return { findMany, service };
  }

  it('끝난 리그(종료·취소, 또는 마지막 날이 오늘(KST) 이전)는 뺀다 — 상태 묶음 조건과 따로 건다', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-07T03:00:00.000Z') });
    try {
      const { findMany, service } = capture();
      await service.list({ teamId: 'team-1' } as never);
      const todayKst = new Date('2026-12-06T15:00:00.000Z');
      for (const [args] of findMany.mock.calls) {
        expect(args.where).toMatchObject({
          registrations: { some: { teamId: 'team-1', status: 'confirmed' } },
          status: { in: expect.any(Array) },
          AND: [
            { status: { notIn: ['draft', 'open'] } },
            { status: { notIn: ['completed', 'cancelled'] } },
            {
              OR: [
                { scheduledEndAt: { gte: todayKst } },
                { scheduledEndAt: null, scheduledAt: { gte: todayKst } },
                { scheduledEndAt: null, scheduledAt: null },
              ],
            },
          ],
        });
      }
      expect(findMany).toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it('teamId 가 없으면 끝난 리그도 그대로 담는다', async () => {
    const { findMany, service } = capture();
    await service.list({} as never);
    for (const [args] of findMany.mock.calls) expect(args.where.AND).toBeUndefined();
  });
});
