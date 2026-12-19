import { AdminContextService } from '../common/admin-context.service';
import { AdminMetricsService } from './admin-metrics.service';
import { DAILY_METRIC_KEYS } from './daily-metrics';

// 2026-12-19 12:00 KST — "어제까지"는 12/18 이다.
const NOW = new Date('2026-12-19T03:00:00.000Z');
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

function setup(adminRole: 'owner' | 'ops' | 'support' | null, metricRows: Array<{ date: string; key: string; value: number }> = []) {
  const findMany = jest.fn(async ({ where }: { where: { date: { gte: Date; lt: Date } } }) =>
    metricRows
      .map((row) => ({ date: day(row.date), key: row.key, value: row.value, updatedAt: new Date('2026-12-18T15:10:00.000Z') }))
      .filter((row) => row.date >= where.date.gte && row.date < where.date.lt),
  );
  const prisma = {
    v1AdminUser: {
      findUnique: jest.fn().mockResolvedValue(
        adminRole ? { id: 'admin-1', userId: 'actor', adminRole, status: 'active', user: { accountStatus: 'active' } } : null,
      ),
    },
    v1DailyMetric: { findMany },
  };
  const service = new AdminMetricsService(prisma as never, new AdminContextService(prisma as never));
  return { service, findMany };
}

describe('AdminMetricsService', () => {
  it.each(['owner', 'ops'] as const)('lets %s read the metrics', async (role) => {
    const { service } = setup(role);
    await expect(service.getMetrics('actor', 7, NOW)).resolves.toMatchObject({ days: 7 });
  });

  it.each([['support', 'support'], ['a member who is not an admin', null]] as const)('refuses %s before reading anything', async (_label, role) => {
    const { service, findMany } = setup(role);
    await expect(service.getMetrics('actor', 30, NOW)).rejects.toMatchObject({ response: { code: 'PERMISSION_DENIED' } });
    expect(findMany).not.toHaveBeenCalled();
  });

  it('reads only the aggregate table for the period and the one before it, ending yesterday in KST', async () => {
    const { service, findMany } = setup('ops');
    const result = await service.getMetrics('actor', 7, NOW);

    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { date: { gte: day('2026-12-05'), lt: day('2026-12-19') } } }));
    expect(result.daily.map((entry) => entry.date)).toEqual([
      '2026-12-12', '2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18',
    ]);
    expect(result.current).toMatchObject({ from: '2026-12-12', to: '2026-12-18' });
    expect(result.previous).toMatchObject({ from: '2026-12-05', to: '2026-12-11' });
  });

  it('leaves a day without an aggregate as null instead of 0, and averages active users over recorded days only', async () => {
    const { service } = setup('owner', [
      { date: '2026-12-17', key: DAILY_METRIC_KEYS.activeUsers, value: 10 },
      { date: '2026-12-18', key: DAILY_METRIC_KEYS.activeUsers, value: 21 },
      { date: '2026-12-18', key: DAILY_METRIC_KEYS.applicationsMatch, value: 4 },
      { date: '2026-12-18', key: DAILY_METRIC_KEYS.applicationsTournament, value: 0 },
      { date: '2026-12-18', key: DAILY_METRIC_KEYS.notificationsSent, value: 8 },
      { date: '2026-12-18', key: DAILY_METRIC_KEYS.notificationsRead, value: 5 },
      { date: '2026-12-11', key: DAILY_METRIC_KEYS.applicationsMatch, value: 9 },
    ]);
    const result = await service.getMetrics('actor', 7, NOW);

    expect(result.daily[0]).toEqual({
      date: '2026-12-12',
      activeUsers: null,
      applications: { match: null, teamMatch: null, tournament: null },
      signup: { completed: null, onboardingCompleted: null, firstApplication: null },
      notifications: { sent: null, read: null },
    });
    expect(result.daily[6]).toMatchObject({ activeUsers: 21, applications: { match: 4, teamMatch: null, tournament: 0 } });
    expect(result.current).toMatchObject({
      activeUsersAverage: 16,
      applications: { match: 4, teamMatch: null, tournament: 0, total: 4 },
      notifications: { sent: 8, read: 5 },
    });
    expect(result.previous).toMatchObject({ activeUsersAverage: null, applications: { match: 9, total: 9 } });
    expect(result.aggregatedAt).toBe('2026-12-18T15:10:00.000Z');
  });

  it('defaults to 30 days', async () => {
    const { service } = setup('ops');
    const result = await service.getMetrics('actor', undefined, NOW);
    expect(result.days).toBe(30);
    expect(result.daily).toHaveLength(30);
  });
});
