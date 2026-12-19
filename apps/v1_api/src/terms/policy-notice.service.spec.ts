import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { ConflictException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { setMemberAccessIdentity } from '../auth/request-identity-override';
import { PrismaService } from '../prisma/prisma.service';
import { ManagedTermsRuntimeService } from './managed-terms-runtime.service';
import { POLICY_NOTICE_ITEMS } from './policy-notice-items';
import { PolicyNoticeService } from './policy-notice.service';
import { TermsController } from './terms.controller';

const now = new Date('2026-12-20T03:00:00.000Z');
const SERVICE_DOC = '11111111-1111-4111-8111-111111111111';
const PRIVACY_V18 = '22222222-2222-4222-8222-222222222218';
// The real v1.9 id, so the summary comes from POLICY_NOTICE_ITEMS; V20 is a version with no prepared summary.
const PRIVACY_V19 = 'a1200000-0000-4000-8000-000000000004';
const PRIVACY_V20 = '22222222-2222-4222-8222-222222222220';
const EFFECTIVE_AT = new Date('2026-12-19T15:00:00.000Z');
const POLICY_OF: Record<string, string> = {
  [SERVICE_DOC]: 'policy-service', [PRIVACY_V18]: 'policy-privacy', [PRIVACY_V19]: 'policy-privacy', [PRIVACY_V20]: 'policy-privacy',
};

type Event = { userId: string; documentId: string; decision: 'accepted' | 'not_accepted' | 'revoked'; at: Date };
type Ack = { id: string; userId: string; documentId: string; acknowledgedAt: Date };
type AckLookup = { where: { userId_documentId: { userId: string; documentId: string } } };

type Placement = { context: 'signup' | 'footer'; requirement: 'required' | 'display_only'; displayOrder: number };
type PolicyQuery = { where: { placements: { some: { context: string } } } };

/**
 * Policies, consent events and members in the shape the real ManagedTermsRuntimeService reads, plus the
 * acknowledgement table. As in every environment, the privacy policy is a display-only footer document that is
 * never consented to; signup asks only for the service terms here.
 */
function createStore() {
  const events: Event[] = [];
  const acks: Ack[] = [];
  const joinedAt = new Map<string, Date>();
  let privacyRequiresReconsent = false;
  let privacyDocumentId = PRIVACY_V19;
  let privacyEffectiveAt = EFFECTIVE_AT;
  let clock = now.getTime();
  const policy = (code: string, id: string, documentId: string, placement: Placement, requiresReconsent: boolean, effectiveAt: Date) => ({
    id, code, name: code, isActive: true,
    placements: [{ id: `${id}-${placement.context}`, policyId: id, isActive: true, ...placement }],
    documents: [{
      id: documentId, policyId: id, version: code === 'privacy_policy' ? 'v1.9' : 'v1.1', title: code, subtitle: null,
      content: `${code} content`, contentHash: 'hash', changeSummary: `${code} summary`, requiresReconsent,
      enforcementAt: null, status: 'published', effectiveAt, publishedAt: now,
    }],
  });
  const matches = (event: Event, where: { userId?: string; documentId?: string; document?: { policyId: { in: string[] } } }) =>
    (!where.userId || event.userId === where.userId)
    && (!where.documentId || event.documentId === where.documentId)
    && (!where.document || where.document.policyId.in.includes(POLICY_OF[event.documentId]));
  const findAck = (key: { userId: string; documentId: string }) =>
    acks.find((ack) => ack.userId === key.userId && ack.documentId === key.documentId) ?? null;
  const prisma = {
    v1ManagedTermsPolicy: {
      findMany: jest.fn(async ({ where }: PolicyQuery) => [
        policy('service_terms', 'policy-service', SERVICE_DOC, { context: 'signup', requirement: 'required', displayOrder: 0 }, true, new Date('2026-07-22T00:00:00.000Z')),
        policy('privacy_policy', 'policy-privacy', privacyDocumentId, { context: 'footer', requirement: 'display_only', displayOrder: 1 }, privacyRequiresReconsent, privacyEffectiveAt),
      ].filter((row) => row.placements.some((placement) => placement.context === where.placements.some.context))),
    },
    v1User: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => {
        const createdAt = joinedAt.get(where.id);
        return createdAt ? { createdAt } : null;
      }),
    },
    v1ManagedTermsConsentEvent: {
      findMany: jest.fn(async ({ where }: { where: Parameters<typeof matches>[1] }) => events
        .filter((event) => matches(event, where))
        .map((event) => ({ ...event, context: 'signup', decidedAt: event.at, recordedAt: event.at, document: { policyId: POLICY_OF[event.documentId] } }))),
    },
    v1PolicyNoticeAcknowledgement: {
      findUnique: jest.fn(async ({ where }: AckLookup) => findAck(where.userId_documentId)),
      findUniqueOrThrow: jest.fn(async ({ where }: AckLookup) => {
        const row = findAck(where.userId_documentId);
        if (!row) throw new Error('not found');
        return row;
      }),
      // The ("user_id", "document_id") unique index: a duplicate is skipped only with skipDuplicates.
      createMany: jest.fn(async ({ data, skipDuplicates }: { data: Array<{ userId: string; documentId: string }>; skipDuplicates?: boolean }) => {
        let count = 0;
        for (const row of data) {
          if (acks.some((ack) => ack.userId === row.userId && ack.documentId === row.documentId)) {
            if (skipDuplicates) continue;
            throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
          }
          clock += 60_000;
          acks.push({ id: `ack-${acks.length}`, ...row, acknowledgedAt: new Date(clock) });
          count += 1;
        }
        return { count };
      }),
    },
  };
  return {
    prisma,
    acks,
    join: (userId: string, createdAt: Date, ...documentIds: string[]) => {
      joinedAt.set(userId, createdAt);
      documentIds.forEach((documentId) => events.push({ userId, documentId, decision: 'accepted', at: createdAt }));
    },
    setPrivacyRequiresReconsent: (value: boolean) => { privacyRequiresReconsent = value; },
    setPrivacyDocumentId: (value: string) => { privacyDocumentId = value; },
    setPrivacyEffectiveAt: (value: Date) => { privacyEffectiveAt = value; },
  };
}

describe('PolicyNoticeService', () => {
  let store: ReturnType<typeof createStore>;
  let service: PolicyNoticeService;
  let terms: ManagedTermsRuntimeService;
  let controller: TermsController;

  beforeEach(async () => {
    store = createStore();
    const module = await Test.createTestingModule({
      controllers: [TermsController],
      providers: [ManagedTermsRuntimeService, PolicyNoticeService, { provide: PrismaService, useValue: store.prisma }],
    }).compile();
    service = module.get(PolicyNoticeService);
    terms = module.get(ManagedTermsRuntimeService);
    controller = module.get(TermsController);
    // At least two members on each side of the rule, and both sides of the effective time.
    store.join('legacy-a', new Date('2026-11-01T00:00:00.000Z'), SERVICE_DOC);
    store.join('legacy-b', new Date('2025-06-01T00:00:00.000Z'), SERVICE_DOC);
    store.join('just-before', new Date(EFFECTIVE_AT.getTime() - 1), SERVICE_DOC);
    store.join('at-effective', EFFECTIVE_AT, SERVICE_DOC);
    store.join('joined-after', new Date('2026-12-19T16:00:00.000Z'), SERVICE_DOC);
    store.join('acknowledged', new Date('2026-11-01T00:00:00.000Z'), SERVICE_DOC);
    store.acks.push({ id: 'ack-seed', userId: 'acknowledged', documentId: PRIVACY_V19, acknowledgedAt: now });
    store.join('owes-service-terms', new Date('2026-11-01T00:00:00.000Z')); // the required service terms were never accepted
  });

  it('asks members who joined before the current version took effect, with the version data and summary items', async () => {
    for (const userId of ['legacy-a', 'legacy-b', 'just-before']) {
      await expect(service.privacyNotice(userId)).resolves.toEqual({
        required: true,
        notice: {
          documentId: PRIVACY_V19,
          policyCode: 'privacy_policy',
          version: 'v1.9',
          title: 'privacy_policy',
          effectiveAt: '2026-12-19T15:00:00.000Z',
          changeSummary: 'privacy_policy summary',
          items: POLICY_NOTICE_ITEMS[PRIVACY_V19],
        },
      });
    }
  });

  it.each([
    ['a member who joined after the current version took effect', 'joined-after'],
    ['a member who joined at the exact effective time', 'at-effective'],
    ['a member who already acknowledged it', 'acknowledged'],
    ['a member who owes a re-consent', 'owes-service-terms'],
  ])('does not ask %s', async (_label, userId) => {
    await expect(service.privacyNotice(userId)).resolves.toEqual({ required: false, notice: null });
  });

  it('reads the effective time from the published document', async () => {
    store.setPrivacyEffectiveAt(new Date('2026-10-01T00:00:00.000Z'));
    await expect(service.privacyNotice('legacy-a')).resolves.toEqual({ required: false, notice: null });
    await expect(service.privacyNotice('legacy-b')).resolves.toMatchObject({ required: true, notice: { effectiveAt: '2026-10-01T00:00:00.000Z' } });
  });

  it('does not ask anyone when the current version requires re-consent (the renewal screen covers it)', async () => {
    store.setPrivacyRequiresReconsent(true);
    await expect(service.privacyNotice('legacy-a')).resolves.toEqual({ required: false, notice: null });
    await expect(service.privacyNotice('legacy-b')).resolves.toEqual({ required: false, notice: null });
  });

  it('answers "no notice" to an admin viewing a member, without reading the member', async () => {
    const request = {};
    setMemberAccessIdentity(request, { kind: 'user_id', userId: 'legacy-a', sessionEpoch: 0 });
    const user = { id: 'legacy-a' } as Parameters<TermsController['privacyNotice']>[0];

    await expect(Promise.resolve(controller.privacyNotice(user, request as never))).resolves.toEqual({ required: false, notice: null });
    expect(store.prisma.v1ManagedTermsPolicy.findMany).not.toHaveBeenCalled();
    await expect(controller.privacyNotice(user, {} as never)).resolves.toMatchObject({ required: true });
  });

  it('records one acknowledgement per member and version, keeping the first time on a repeat', async () => {
    const first = await service.acknowledgePrivacyNotice('legacy-a', PRIVACY_V19);
    const second = await service.acknowledgePrivacyNotice('legacy-a', PRIVACY_V19);

    expect(second).toEqual(first);
    expect(store.acks.filter((ack) => ack.userId === 'legacy-a')).toHaveLength(1);
    await expect(service.privacyNotice('legacy-a')).resolves.toEqual({ required: false, notice: null });
    await expect(service.privacyNotice('legacy-b')).resolves.toMatchObject({ required: true });
  });

  it('leaves the consent judgment exactly as it was after an acknowledgement', async () => {
    const before = await terms.currentSignupTerms('legacy-a', now);
    await service.acknowledgePrivacyNotice('legacy-a', PRIVACY_V19);
    const after = await terms.currentSignupTerms('legacy-a', now);

    expect(after).toEqual(before);
    expect(after.compliance).toMatchObject({ compliant: true });
  });

  it('refuses to acknowledge a version that is not the current notice', async () => {
    await expect(service.acknowledgePrivacyNotice('legacy-a', PRIVACY_V18)).rejects.toThrow(ConflictException);
    store.setPrivacyRequiresReconsent(true);
    await expect(service.acknowledgePrivacyNotice('legacy-a', PRIVACY_V19)).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'POLICY_NOTICE_DOCUMENT_STALE' }),
    });
    expect(store.acks.filter((ack) => ack.userId === 'legacy-a')).toHaveLength(0);
  });

  it('still announces a version without a prepared summary, with no items', async () => {
    store.setPrivacyDocumentId(PRIVACY_V20);
    await expect(service.privacyNotice('legacy-a')).resolves.toMatchObject({
      required: true,
      notice: { documentId: PRIVACY_V20, changeSummary: 'privacy_policy summary', items: [] },
    });
  });

  it('keys the v1.9 summary to the published v1.9 privacy document', () => {
    const release = JSON.parse(readFileSync(path.resolve(__dirname, '../../prisma/data/managed-terms-privacy-v1.9.json'), 'utf8'));
    const privacy = release.policies.find((policy: { code: string }) => policy.code === 'privacy_policy');
    expect(POLICY_NOTICE_ITEMS[privacy.document.id]).toHaveLength(5);
  });
});
