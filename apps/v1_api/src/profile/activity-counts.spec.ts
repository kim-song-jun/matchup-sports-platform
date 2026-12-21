import { activityMonth, countMonthlyOfficialGames, countOfficialGameAppearances } from './activity-counts';

describe('activityMonth', () => {
  it('KST 달로 자른다 — KST 10/1 00:30 은 10월, 9/30 23:59 는 9월', () => {
    expect(activityMonth(new Date('2026-09-30T15:30:00Z'))).toEqual({
      monthStart: new Date('2026-09-30T15:00:00Z'),
      nextMonthStart: new Date('2026-10-31T15:00:00Z'),
    });
    expect(activityMonth(new Date('2026-09-30T14:59:00Z'))).toEqual({
      monthStart: new Date('2026-08-31T15:00:00Z'),
      nextMonthStart: new Date('2026-09-30T15:00:00Z'),
    });
  });

  it('12월에서 다음 해 1월로 넘어간다', () => {
    expect(activityMonth(new Date('2026-12-15T03:00:00Z')).nextMonthStart).toEqual(new Date('2026-12-31T15:00:00Z'));
  });
});

describe('countMonthlyOfficialGames', () => {
  const month = activityMonth(new Date('2026-09-20T03:00:00Z'));
  const row = (gameId: string, officialAt: string, current = true) => ({
    resultRevision: {
      id: `rev-${gameId}-${officialAt}`,
      gameId,
      officialAt: new Date(officialAt),
      game: {
        currentOfficialRevisionId: current ? `rev-${gameId}-${officialAt}` : 'rev-other',
        sourceType: 'TEAM_MATCH',
        teamMatch: { id: `tm-${gameId}`, leagueId: 'league-1', tournamentId: null, tournament: null, tournamentDetails: null },
      },
    },
  });
  const prismaWith = (rows: unknown[], links = [{ participantId: 'p-1' }, { participantId: 'p-2' }]) => ({
    v1ParticipantIdentityLinkCurrent: { findMany: jest.fn().mockResolvedValue(links) },
    v1GameResultParticipant: { findMany: jest.fn().mockResolvedValue(rows) },
  });

  it('이번 달의 현재 공식 리비전만 경기 단위로 세고, 같은 경기를 여러 선수 행이 가리켜도 한 번이다', async () => {
    const prisma = prismaWith([
      row('game-a', '2026-09-12T12:00:00.000Z'),
      row('game-a', '2026-09-12T12:00:00.000Z'),
      row('game-b', '2026-09-15T12:00:00.000Z'),
      row('game-stale', '2026-09-16T12:00:00.000Z', false),
      row('game-last-month', '2026-08-30T12:00:00.000Z'),
    ]);

    expect(await countMonthlyOfficialGames(prisma as never, 'user-1', month)).toBe(2);
    const full = await countOfficialGameAppearances(prisma as never, 'user-1', month);
    expect(full.monthly).toBe(2);
  });

  it('연결된 참가자가 없으면 경기 기록을 읽지 않는다', async () => {
    const prisma = prismaWith([row('game-a', '2026-09-12T12:00:00.000Z')], []);

    expect(await countMonthlyOfficialGames(prisma as never, 'user-1', month)).toBe(0);
    expect(prisma.v1GameResultParticipant.findMany).not.toHaveBeenCalled();
  });

  it('팀매치·대회 관계를 읽지 않는다 — 대회 수가 필요한 활동 요약만 그 관계를 읽는다', async () => {
    const prisma = prismaWith([]);

    await countMonthlyOfficialGames(prisma as never, 'user-1', month);
    await countOfficialGameAppearances(prisma as never, 'user-1', month);

    const [lean, full] = prisma.v1GameResultParticipant.findMany.mock.calls.map(([args]) => JSON.stringify(args.select));
    expect(lean).not.toContain('teamMatch');
    expect(full).toContain('teamMatch');
  });
});
