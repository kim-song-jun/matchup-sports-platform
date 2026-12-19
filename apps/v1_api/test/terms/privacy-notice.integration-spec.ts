import type { INestApplication } from '@nestjs/common';
import request = require('supertest');
import { PrismaService } from '../../src/prisma/prisma.service';
import { ManagedTermsRuntimeService } from '../../src/terms/managed-terms-runtime.service';
import { createV1IntegrationApp } from '../integration/integration-app';

// Runs against the migrated database: the current privacy policy is v1.9 (no re-consent) and v1.8 precedes it.
const PRIVACY_V18 = 'a1190000-0000-4000-8000-000000000004';
const PRIVACY_V19 = 'a1200000-0000-4000-8000-000000000004';

const ids = {
  legacyA: '20261220-0000-4000-8000-000000000001',
  legacyB: '20261220-0000-4000-8000-000000000002',
  joinedV19: '20261220-0000-4000-8000-000000000003',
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

  beforeAll(async () => {
    ({ app, cleanup: cleanupApp } = await createV1IntegrationApp());
    prisma = app.get(PrismaService);
    await prisma.v1User.createMany({
      data: Object.values(ids).map((id) => ({
        id,
        email: `${id}@example.test`,
        accountStatus: 'active',
        onboardingStatus: 'completed',
        phoneVerifiedAt: new Date('2026-01-01T00:00:00.000Z'),
      })),
    });

    const terms = app.get(ManagedTermsRuntimeService);
    const required = (await terms.currentSignupTerms()).items.filter((item) => item.requirement === 'required');
    expect(required.find((item) => item.code === 'privacy_policy')).toMatchObject({ documentId: PRIVACY_V19, requiresReconsent: false });

    // Earlier members: every current required document, but privacy only at v1.8.
    const legacyDocuments = required.map((item) => (item.code === 'privacy_policy' ? PRIVACY_V18 : item.documentId));
    await prisma.v1ManagedTermsConsentEvent.createMany({
      data: [ids.legacyA, ids.legacyB].flatMap((userId) => legacyDocuments.map((documentId) => ({
        documentId, userId, context: 'signup' as const, decision: 'accepted' as const, decidedAt: new Date('2026-11-30T00:00:00.000Z'), source: 'web' as const,
      }))),
    });
    await terms.acceptSignupTerms(ids.joinedV19, required.map((item) => item.documentId));
  });

  afterAll(async () => cleanupApp?.());

  it('asks earlier members with the v1.9 summary and leaves out members who agreed to v1.9 or owe a renewal', async () => {
    for (const userId of [ids.legacyA, ids.legacyB]) {
      const body = (await notice(userId).expect(200)).body.data;
      expect(body.required).toBe(true);
      expect(body.notice).toMatchObject({ documentId: PRIVACY_V19, policyCode: 'privacy_policy', version: 'v1.9' });
      expect(body.notice.items).toHaveLength(5);
      expect(body.notice.items[0]).toEqual(expect.objectContaining({ icon: 'shield', title: '부정 이용 방지 기록' }));
    }
    for (const userId of [ids.joinedV19, ids.owesRenewal]) {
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
