import { randomUUID } from 'node:crypto';
import { NotFoundException } from '@nestjs/common';
import type { PinoLogger } from 'nestjs-pino';
import { NotificationsService } from '../../src/notifications/notifications.service';
import type { RealtimeNotifierPort } from '../../src/notifications/realtime-notifier.port';
import type { WebPushService } from '../../src/notifications/web-push.service';
import { PrismaService } from '../../src/prisma/prisma.service';

/** 푸시 열람 기록이 실제 DB 에서 소유자만·처음 한 번만 남는지. */
const prisma = new PrismaService();
const service = new NotificationsService(
  prisma,
  { emitToUser: () => undefined } as unknown as RealtimeNotifierPort,
  { sendToUser: async () => undefined } as unknown as WebPushService,
  { warn: () => undefined } as unknown as PinoLogger,
);

const owner = randomUUID();
const stranger = randomUUID();
const actor = (id: string) => ({ id, email: `${id}@example.test`, accountStatus: 'active' as const, onboardingStatus: 'completed' as const });

describe('푸시 열람 기록(실제 DB)', () => {
  beforeAll(async () => {
    if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required for push open integration verification');
    await prisma.$connect();
    await prisma.v1User.createMany({
      data: [owner, stranger].map((id) => ({ id, email: `${id}@example.test`, accountStatus: 'active', onboardingStatus: 'completed' })),
    });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  const inbox = (recipientUserId: string, readAt: Date | null = null) =>
    prisma.v1Notification.create({ data: { recipientUserId, targetType: 'team', title: '경기 일정이 바뀌었어요', deepLink: '/teams/x', readAt } });

  it('첫 열람은 열람·읽음 시각을 남기고, 두 번째 열람은 아무것도 바꾸지 않는다', async () => {
    const row = await inbox(owner);

    const first = await service.recordPushOpen(actor(owner), row.id);
    expect(first.pushOpenedAt).not.toBeNull();
    expect(first.readAt).toEqual(first.pushOpenedAt);

    const second = await service.recordPushOpen(actor(owner), row.id);
    expect(second).toEqual(first);
    expect(await prisma.v1Notification.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({
      pushOpenedAt: first.pushOpenedAt,
      readAt: first.readAt,
    });
  });

  it('재알림으로 안 읽음이 된 알림을 다시 열면 읽음만 채우고 처음 열람 시각은 지킨다', async () => {
    const row = await inbox(owner);
    const first = await service.recordPushOpen(actor(owner), row.id);
    await prisma.v1Notification.update({ where: { id: row.id }, data: { readAt: null } });

    const reopened = await service.recordPushOpen(actor(owner), row.id);

    expect(reopened.pushOpenedAt).toEqual(first.pushOpenedAt);
    expect(reopened.readAt).not.toBeNull();
  });

  it('이미 읽은 알림은 읽은 시각을 유지한다', async () => {
    const readAt = new Date(Date.now() - 60_000);
    const row = await inbox(owner, readAt);

    const result = await service.recordPushOpen(actor(owner), row.id);

    expect(result.readAt).toEqual(readAt);
    expect(result.pushOpenedAt).not.toBeNull();
  });

  it('남의 알림 id 는 없는 id 와 같은 404 이고 그 알림에는 아무것도 남지 않는다', async () => {
    const theirs = await inbox(stranger);

    await expect(service.recordPushOpen(actor(owner), theirs.id)).rejects.toThrow(NotFoundException);
    await expect(service.recordPushOpen(actor(owner), randomUUID())).rejects.toThrow(NotFoundException);
    expect(await prisma.v1Notification.findUniqueOrThrow({ where: { id: theirs.id } })).toMatchObject({ pushOpenedAt: null, readAt: null });
  });
});
