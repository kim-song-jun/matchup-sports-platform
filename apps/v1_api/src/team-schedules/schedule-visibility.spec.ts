import { operatorTeamIds, privateScheduleHiddenWhere } from './schedule-visibility';

/** 일정 공개 범위 읽기 규칙 — 비공개(PRIVATE)는 팀장·매니저에게만 보인다(2026-12-18). */
function prismaWith(operatorTeams: string[]) {
  const findMany = jest.fn().mockResolvedValue(operatorTeams.map((teamId) => ({ teamId })));
  return { prisma: { v1TeamMembership: { findMany } }, findMany };
}

describe('schedule-visibility', () => {
  it('로그인하지 않았으면 DB 를 읽지 않고 운영 팀이 없다', async () => {
    const { prisma, findMany } = prismaWith(['team-1']);
    await expect(operatorTeamIds(prisma as never, null)).resolves.toEqual([]);
    expect(findMany).not.toHaveBeenCalled();
  });

  it('활성 팀장·매니저 멤버십만 운영 팀으로 읽고, 팀 범위를 좁힐 수 있다', async () => {
    const { prisma, findMany } = prismaWith(['team-1']);
    await expect(operatorTeamIds(prisma as never, 'user-1', ['team-1', 'team-2'])).resolves.toEqual(['team-1']);
    expect(findMany).toHaveBeenCalledWith({
      where: { userId: 'user-1', status: 'active', role: { in: ['owner', 'manager'] }, teamId: { in: ['team-1', 'team-2'] } },
      select: { teamId: true },
    });
  });

  it('운영 팀이 없으면 비공개를 전부 숨기고, 있으면 그 팀의 비공개만 보탠다', async () => {
    await expect(privateScheduleHiddenWhere(prismaWith([]).prisma as never, 'member-1')).resolves.toEqual({ visibility: { not: 'PRIVATE' } });
    await expect(privateScheduleHiddenWhere(prismaWith(['team-1']).prisma as never, 'manager-1')).resolves.toEqual({
      OR: [{ visibility: { not: 'PRIVATE' } }, { teamId: { in: ['team-1'] } }],
    });
  });
});
