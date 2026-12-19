import { randomUUID } from 'node:crypto';
import { LoginSecurityRetentionService } from '../src/jobs/login-security-retention/login-security-retention.service';
import { PrismaService } from '../src/prisma/prisma.service';

const DAY_MS = 24 * 60 * 60 * 1000;

// The integration runner clones the approved disposable database for this file.
describe('revoked access token retention against PostgreSQL', () => {
  const prisma = new PrismaService();
  const ago = (ms: number) => new Date(Date.now() - ms);
  const prefix = `atr-${randomUUID().slice(0, 8)}`;
  const userA = `${prefix}-a`;
  const userB = `${prefix}-b`;

  afterAll(async () => {
    await prisma.v1AccessToken.deleteMany({ where: { userId: { in: [userA, userB] } } });
    await prisma.v1OutboxEvent.deleteMany({ where: { type: 'LOGIN_SECURITY_RETENTION_SCAN' } });
    await prisma.$disconnect();
  });

  it('the scheduled scan deletes tokens revoked over 30 days ago, with their Live Activity push tokens, and nothing else', async () => {
    await prisma.v1AccessToken.create({ data: { userId: userA, kind: 'calendar_feed', revokedAt: ago(30 * DAY_MS + 60_000) } });
    const expiredWidget = await prisma.v1AccessToken.create({ data: { userId: userB, kind: 'widget', revokedAt: ago(200 * DAY_MS) } });
    const recentlyRevoked = await prisma.v1AccessToken.create({ data: { userId: userA, kind: 'widget', revokedAt: ago(30 * DAY_MS - 60_000) } });
    const activeButStale = await prisma.v1AccessToken.create({
      data: { userId: userB, kind: 'calendar_feed', createdAt: ago(400 * DAY_MS), lastUsedAt: ago(400 * DAY_MS) },
    });
    await prisma.v1WidgetLiveActivity.createMany({
      data: [expiredWidget, recentlyRevoked, activeButStale].map((token) => ({
        tokenId: token.id,
        userId: token.userId,
        gameId: randomUUID(),
        pushToken: `${prefix}-${token.id}`,
      })),
    });

    await prisma.$transaction((tx) => new LoginSecurityRetentionService(prisma).scanHandler({} as never, tx));

    const survivors = await prisma.v1AccessToken.findMany({ where: { userId: { in: [userA, userB] } }, select: { id: true } });
    expect(survivors.map((row) => row.id).sort()).toEqual([recentlyRevoked.id, activeButStale.id].sort());
    const activities = await prisma.v1WidgetLiveActivity.findMany({ where: { userId: { in: [userA, userB] } }, select: { tokenId: true } });
    expect(activities.map((row) => row.tokenId).sort()).toEqual([recentlyRevoked.id, activeButStale.id].sort());
  });
});
