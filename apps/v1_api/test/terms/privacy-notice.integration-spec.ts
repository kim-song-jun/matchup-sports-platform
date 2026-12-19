import type { INestApplication } from '@nestjs/common';
import request = require('supertest');
import { PrismaService } from '../../src/prisma/prisma.service';
import { ManagedTermsRuntimeService } from '../../src/terms/managed-terms-runtime.service';
import { createV1IntegrationApp } from '../integration/integration-app';

// Runs against the migrated database: the current privacy policy is v1.9 (no re-consent), a display-only footer
// document nobody consents to. The notice goes to members who joined before it took effect.
const PRIVACY_V18 = 'a1190000-0000-4000-8000-000000000004';
const PRIVACY_V19 = 'a1200000-0000-4000-8000-000000000004';

const ids = {
  legacyA: '20261220-0000-4000-8000-000000000001',
  legacyB: '20261220-0000-4000-8000-000000000002',
  joinedAfter: '20261220-0000-4000-8000-000000000003',
  atEffective: '20261220-0000-4000-8000-000000000005',
  owesRenewal: '20261220-0000-4000-8000-000000000004',
} as const;

describe('privacy policy change notice', () => {
  let app: INestApplication;
  let cleanupApp: (() => Promise<void>) | undefined;
  let prisma: PrismaService;

  const notice = (userId: string) => request(app.getHttpServer()).get('/api/v1/terms/privacy-notice').set('x-v1-user-id', userId);
  const acknowledge = (userId: string, documentId = PRIVACY_V19) => request(app.getHttpServer())
    .post('/api/v1/terms/privacy-notice/acknowledge')
    .set('x-v1-user-id', userId)
    .send({ documentId });
  const compliance = async (userId: string) =>
    (await request(app.getHttpServer()).get('/api/v1/auth/me').set('x-v1-user-id', userId).expect(200)).body.data.termsCompliance;
  const rows = (userId: string) => prisma.v1PolicyNoticeAcknowledgement.count({ where: { userId } });
  const userIds = Object.values(ids);
  // Daily activity rows cascade with the user.
  async function cleanupFixtures() {
    await prisma.v1PolicyNoticeAcknowledgement.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.v1ManagedTermsConsentEvent.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.v1User.deleteMany({ where: { id: { in: userIds } } });
  }

  beforeAll(async () => {
    ({ app, cleanup: cleanupApp } = await createV1IntegrationApp());
    prisma = app.get(PrismaService);
    await cleanupFixtures();
    const terms = app.get(ManagedTermsRuntimeService);
    const privacy = (await terms.currentTerms('footer')).items.find((item) => item.code === 'privacy_policy');
    expect(privacy).toMatchObject({ documentId: PRIVACY_V19, requiresReconsent: false, requirement: 'display_only' });
    const effectiveAt = (await prisma.v1ManagedTermsDocument.findUniqueOrThrow({ where: { id: PRIVACY_V19 } })).effectiveAt!;
    const joined: Record<string, Date> = {
      [ids.legacyA]: new Date('2026-11-01T00:00:00.000Z'),
      [ids.legacyB]: new Date('2025-06-01T00:00:00.000Z'),
      [ids.joinedAfter]: new Date(effectiveAt.getTime() + 60 * 60 * 1000),
      [ids.atEffective]: effectiveAt,
      [ids.owesRenewal]: new Date('2026-11-01T00:00:00.000Z'),
    };
    await prisma.v1User.createMany({
      data: userIds.map((id) => ({
        id,
        email: `${id}@example.test`,
        accountStatus: 'active',
        onboardingStatus: 'completed',
        phoneVerifiedAt: new Date('2026-01-01T00:00:00.000Z'),
        createdAt: joined[id],
      })),
    });
    const required = (await terms.currentSignupTerms()).items
      .filter((item) => item.requirement === 'required')
      .map((item) => item.documentId);
    for (const userId of [ids.legacyA, ids.legacyB, ids.joinedAfter, ids.atEffective]) {
      await terms.acceptSignupTerms(userId, required);
    }
  });

  afterAll(async () => {
    try {
      if (prisma) await cleanupFixtures();
    } finally {
      await cleanupApp?.();
    }
  });

  it('asks members who joined before v1.9 took effect and leaves out later joiners and members owing a renewal', async () => {
    for (const userId of [ids.legacyA, ids.legacyB]) {
      const body = (await notice(userId).expect(200)).body.data;
      expect(body.required).toBe(true);
      expect(body.notice).toMatchObject({ documentId: PRIVACY_V19, policyCode: 'privacy_policy', version: 'v1.9' });
      expect(body.notice.items).toHaveLength(5);
      expect(body.notice.items[0]).toEqual(expect.objectContaining({ icon: 'shield', title: '부정 이용 방지 기록' }));
    }
    for (const userId of [ids.joinedAfter, ids.atEffective, ids.owesRenewal]) {
      expect((await notice(userId).expect(200)).body.data).toEqual({ required: false, notice: null });
    }
  });

  it('records the acknowledgement once, keeps the first time, and does not change the consent judgment', async () => {
    const before = await compliance(ids.legacyA);
    expect(before.compliant).toBe(true);

    const first = (await acknowledge(ids.legacyA).expect(200)).body.data;
    const second = (await acknowledge(ids.legacyA).expect(200)).body.data;

    expect(second).toEqual(first);
    expect(await rows(ids.legacyA)).toBe(1);
    expect((await notice(ids.legacyA).expect(200)).body.data.required).toBe(false);
    expect((await notice(ids.legacyB).expect(200)).body.data.required).toBe(true);
    expect(await compliance(ids.legacyA)).toEqual(before);
  });

  it('refuses a member owing a renewal and a version that is not the current notice', async () => {
    const blocked = await acknowledge(ids.owesRenewal).expect(403);
    expect(blocked.body.code).toBe('TERMS_RECONSENT_REQUIRED');
    expect(await rows(ids.owesRenewal)).toBe(0);

    const stale = await acknowledge(ids.legacyB, PRIVACY_V18).expect(409);
    expect(stale.body.code).toBe('POLICY_NOTICE_DOCUMENT_STALE');
    expect(await rows(ids.legacyB)).toBe(0);
  });
});
