import { createLoginSecurityFakePrisma } from '../../../test/helpers/login-security-fake-prisma';
import {
  LOGIN_SECURITY_RETENTION_SCAN_TYPE,
  LoginSecurityRetentionService,
  purgeLoginSecurityRecords,
  scheduleNextLoginSecurityRetentionScan,
} from './login-security-retention.service';

const NOW = new Date('2026-10-21T12:00:00.000Z');
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 24 * 60 * 60_000);

describe('purgeLoginSecurityRecords', () => {
  it('deletes attempts older than 30 days, challenges expired more than 7 days ago and SMS counts of KST days over 30 days old, keeping everything newer', async () => {
    const { prisma, state } = createLoginSecurityFakePrisma();
    state.attempts.push(
      { id: 'old-attempt', createdAt: daysAgo(30.01) },
      { id: 'new-attempt', createdAt: daysAgo(29.99) },
    );
    state.challenges.push(
      { id: 'long-expired', expiresAt: daysAgo(7.01), usedAt: null },
      { id: 'recently-expired', expiresAt: daysAgo(6.99), usedAt: null },
      { id: 'still-live', expiresAt: new Date(NOW.getTime() + 60_000), usedAt: null },
      { id: 'used-but-recent', expiresAt: daysAgo(2), usedAt: daysAgo(2) },
    );
    // NOW is 2026-10-21 21:00 KST, so the oldest KST day still kept is 2026-09-21.
    state.smsSendCounts.push(
      { id: 'kst-day-31-ago', scope: 'phone', kstDate: new Date('2026-09-20T00:00:00.000Z'), sendCount: 3 },
      { id: 'kst-day-30-ago', scope: 'ip', kstDate: new Date('2026-09-21T00:00:00.000Z'), sendCount: 3 },
      { id: 'kst-today', scope: 'phone', kstDate: new Date('2026-10-21T00:00:00.000Z'), sendCount: 1 },
    );

    const purged = await purgeLoginSecurityRecords(prisma as never, NOW);

    expect(purged).toEqual({ attempts: 1, challenges: 1, smsSendCounts: 1 });
    expect(state.smsSendCounts.map((row) => row.id)).toEqual(['kst-day-30-ago', 'kst-today']);
    expect(state.attempts.map((row) => row.id)).toEqual(['new-attempt']);
    expect(state.challenges.map((row) => row.id)).toEqual(['recently-expired', 'still-live', 'used-but-recent']);
  });
});

describe('revoked access token retention', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: NOW });
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('deletes tokens revoked more than 30 days ago for every user and keeps active and recently revoked ones', async () => {
    const { prisma, state } = createLoginSecurityFakePrisma();
    state.accessTokens.push(
      { id: 'revoked-30.01d', userId: 'user-a', kind: 'calendar_feed', revokedAt: daysAgo(30.01) },
      { id: 'revoked-29.99d', userId: 'user-a', kind: 'widget', revokedAt: daysAgo(29.99) },
      { id: 'revoked-long-ago-other-user', userId: 'user-b', kind: 'widget', revokedAt: daysAgo(200) },
      { id: 'active', userId: 'user-b', kind: 'calendar_feed', revokedAt: null },
    );

    await new LoginSecurityRetentionService(prisma as never).scanHandler({} as never, prisma as never);

    expect(state.accessTokens.map((row) => row.id)).toEqual(['revoked-29.99d', 'active']);
  });
});

describe('login security retention scan chain', () => {
  it('books the next 6-hour slot once, however many workers ask', async () => {
    const { prisma, state } = createLoginSecurityFakePrisma();

    await scheduleNextLoginSecurityRetentionScan(prisma as never, NOW);
    await scheduleNextLoginSecurityRetentionScan(prisma as never, new Date(NOW.getTime() + 60_000));

    expect(state.outbox).toHaveLength(1);
    expect(state.outbox[0]).toMatchObject({
      type: LOGIN_SECURITY_RETENTION_SCAN_TYPE,
      availableAt: new Date('2026-10-21T18:00:00.000Z'),
      businessKey: 'login-security-retention-scan:2026-10-21T18:00:00.000Z',
    });
  });

  it('keeps the chain alive even when the purge itself fails', async () => {
    const { prisma, state } = createLoginSecurityFakePrisma();
    const failingTx = {
      v1LoginAttempt: { deleteMany: jest.fn().mockRejectedValue(new Error('db down')) },
      v1LoginStepUpChallenge: { deleteMany: jest.fn() },
    };
    const service = new LoginSecurityRetentionService(prisma as never);

    await expect(service.scanHandler({} as never, failingTx as never)).rejects.toThrow('db down');

    expect(state.outbox.map((row) => row.type)).toEqual([LOGIN_SECURITY_RETENTION_SCAN_TYPE]);
  });
});
