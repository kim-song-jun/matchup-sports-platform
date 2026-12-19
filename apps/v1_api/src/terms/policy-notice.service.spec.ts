import { ConflictException, InternalServerErrorException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { setMemberAccessIdentity } from '../auth/request-identity-override';
import { PrismaService } from '../prisma/prisma.service';
import { ManagedTermsRuntimeService } from './managed-terms-runtime.service';
import { PolicyNoticeService } from './policy-notice.service';
import { TermsController } from './terms.controller';

const now = new Date('2026-12-20T03:00:00.000Z');
const SERVICE_DOC = '11111111-1111-4111-8111-111111111111';
const PRIVACY_V18 = '22222222-2222-4222-8222-222222222218';
const PRIVACY_V17 = '22222222-2222-4222-8222-222222222217';
const PRIVACY_V19 = '22222222-2222-4222-8222-222222222219';
const NOTICE_ITEMS = [
  { icon: 'shield', title: '부정 이용 방지 기록', body: '인증번호 발송 횟수와 로그인 시도를 30일 보관해요.' },
  { icon: 'megaphone', title: '광고성 정보는 선택', body: '내 정보 > 알림 설정에서 언제든 끌 수 있어요.' },
];
const POLICY_OF: Record<string, string> = {
  [SERVICE_DOC]: 'policy-service', [PRIVACY_V17]: 'policy-privacy', [PRIVACY_V18]: 'policy-privacy', [PRIVACY_V19]: 'policy-privacy',
};

type Event = { userId: string; documentId: string; decision: 'accepted' | 'not_accepted' | 'revoked'; at: Date };
type Ack = { id: string; userId: string; documentId: string; acknowledgedAt: Date };
type AckLookup = { where: { userId_documentId: { userId: string; documentId: string } } };

/** Policies and consent events in the shape the real ManagedTermsRuntimeService reads, plus the acknowledgement table. */
function createStore() {
  const events: Event[] = [];
  const acks: Ack[] = [];
  let privacyRequiresReconsent = false;
  let noticeItems: unknown = NOTICE_ITEMS;
  let clock = now.getTime();
  const policy = (code: string, id: string, documentId: string, order: number, requiresReconsent: boolean) => ({
    id, code, name: code, isActive: true,
    placements: [{ id: `${id}-signup`, policyId: id, context: 'signup', requirement: 'required', displayOrder: order, isActive: true }],
    documents: [{
      id: documentId, policyId: id, version: code === 'privacy_policy' ? 'v1.9' : 'v1.1', title: code, subtitle: null,
      content: `${code} content`, contentHash: 'hash', changeSummary: `${code} summary`, requiresReconsent,
      enforcementAt: null, status: 'published', effectiveAt: new Date('2026-12-19T15:00:00.000Z'), publishedAt: now,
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
      findMany: jest.fn(async () => [
        policy('service_terms', 'policy-service', SERVICE_DOC, 0, true),
        policy('privacy_policy', 'policy-privacy', PRIVACY_V19, 1, privacyRequiresReconsent),
      ]),
    },
    v1ManagedTermsConsentEvent: {
      findMany: jest.fn(async ({ where }: { where: Parameters<typeof matches>[1] }) => events
        .filter((event) => matches(event, where))
        .map((event) => ({ ...event, context: 'signup', decidedAt: event.at, recordedAt: event.at, document: { policyId: POLICY_OF[event.documentId] } }))),
    },
    v1ManagedTermsNotice: {
      findUnique: jest.fn(async ({ where }: { where: { documentId: string } }) =>
        (where.documentId === PRIVACY_V19 && noticeItems !== null ? { items: noticeItems } : null)),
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
    agree: (userId: string, ...documentIds: string[]) => documentIds.forEach((documentId) => events.push({ userId, documentId, decision: 'accepted', at: now })),
    setPrivacyRequiresReconsent: (value: boolean) => { privacyRequiresReconsent = value; },
    setNoticeItems: (value: unknown) => { noticeItems = value; },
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
    // Two members on each side of the rule.
    store.agree('legacy-a', SERVICE_DOC, PRIVACY_V18);
    store.agree('legacy-b', SERVICE_DOC, PRIVACY_V17);
    store.agree('joined-v19', SERVICE_DOC, PRIVACY_V19);
    store.agree('acknowledged', SERVICE_DOC, PRIVACY_V18);
    store.acks.push({ id: 'ack-seed', userId: 'acknowledged', documentId: PRIVACY_V19, acknowledgedAt: now });
    store.agree('owes-service-terms', PRIVACY_V18); // the current required service terms were never accepted
  });

  it('asks members who only agreed to an earlier version, with the version data and summary items', async () => {
    for (const userId of ['legacy-a', 'legacy-b']) {
      await expect(service.privacyNotice(userId)).resolves.toEqual({
        required: true,
        notice: {
          documentId: PRIVACY_V19,
          policyCode: 'privacy_policy',
          version: 'v1.9',
          title: 'privacy_policy',
          effectiveAt: '2026-12-19T15:00:00.000Z',
          changeSummary: 'privacy_policy summary',
          items: NOTICE_ITEMS,
        },
      });
    }
  });

  it.each([
    ['a member who agreed to the current version at signup', 'joined-v19'],
    ['a member who already acknowledged it', 'acknowledged'],
    ['a member who owes a re-consent', 'owes-service-terms'],
  ])('does not ask %s', async (_label, userId) => {
    await expect(service.privacyNotice(userId)).resolves.toEqual({ required: false, notice: null });
  });

  it('does not ask anyone when the current version requires re-consent (the renewal screen covers it)', async () => {
    store.setPrivacyRequiresReconsent(true);
    store.agree('legacy-a', PRIVACY_V19);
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
    expect(after.items.find((item) => item.code === 'privacy_policy')).toMatchObject({ accepted: true, requiresAction: false });
  });

  it('refuses to acknowledge a version that is not the current notice', async () => {
    await expect(service.acknowledgePrivacyNotice('legacy-a', PRIVACY_V18)).rejects.toThrow(ConflictException);
    store.setPrivacyRequiresReconsent(true);
    await expect(service.acknowledgePrivacyNotice('legacy-a', PRIVACY_V19)).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'POLICY_NOTICE_DOCUMENT_STALE' }),
    });
    expect(store.acks.filter((ack) => ack.userId === 'legacy-a')).toHaveLength(0);
  });

  it('shows no items for a version without a prepared summary and fails loudly on a malformed one', async () => {
    store.setNoticeItems(null);
    await expect(service.privacyNotice('legacy-a')).resolves.toMatchObject({ required: true, notice: { items: [] } });
    store.setNoticeItems([{ icon: 'shield', title: '제목만' }]);
    await expect(service.privacyNotice('legacy-a')).rejects.toThrow(InternalServerErrorException);
  });
});
