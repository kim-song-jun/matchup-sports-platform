import { ForbiddenException } from '@nestjs/common';
import type { V1AuthUser } from '../auth/v1-auth-user';
import { MARKETING_CONSENT_RECONFIRM_TYPE } from '../jobs/marketing-consent/marketing-consent-reconfirm.service';
import { notificationCopyFor, type NotificationsService } from '../notifications/notifications.service';
import type { PrismaService } from '../prisma/prisma.service';
import { applyMarketingConsentChange, MarketingConsentService, toMarketingConsentState } from './marketing-consent.service';

const AT = new Date('2026-12-19T05:32:00.000Z'); // 2026-12-19 14:32 KST

type Preference = {
  userId: string;
  marketingEnabled: boolean;
  marketingConsentedAt: Date | null;
  marketingConsentSource: 'signup' | 'settings' | null;
};

/** In-memory stand-in for the tables a consent change touches. */
function createStore(initial: Partial<Preference> | null = null) {
  const state = {
    preference: initial ? { userId: 'user-1', marketingEnabled: false, marketingConsentedAt: null, marketingConsentSource: null, ...initial } as Preference : null,
    events: [] as Array<Record<string, unknown>>,
    termsEvents: [] as Array<{ documentId: string; decision: string; dedupeKey?: string }>,
    outbox: [] as Array<{ businessKey: string; type: string; availableAt: Date }>,
    notices: [] as Array<{ id: string; type: string; title: string; body: string | null }>,
  };
  const tx = {
    v1MarketingConsentEvent: {
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: `consent-event-${state.events.length + 1}`, ...data };
        state.events.push(row);
        return row;
      }),
    },
    v1NotificationPreference: {
      upsert: jest.fn(async ({ update, create }: { update: Partial<Preference>; create: Partial<Preference> }) => {
        state.preference = state.preference
          ? { ...state.preference, ...update }
          : { userId: 'user-1', marketingEnabled: false, marketingConsentedAt: null, marketingConsentSource: null, ...create };
        return state.preference;
      }),
      findUniqueOrThrow: jest.fn(async () => state.preference),
    },
    v1ManagedTermsConsentEvent: {
      findFirst: jest.fn(async () => state.termsEvents.at(-1) ?? null),
      create: jest.fn(async ({ data }: { data: { documentId: string; decision: string; dedupeKey: string } }) => {
        state.termsEvents.push(data);
        return data;
      }),
    },
    $executeRaw: jest.fn(async (_sql: TemplateStringsArray, ...values: unknown[]) => {
      state.outbox.push({ businessKey: values[1] as string, type: values[3] as string, availableAt: values[5] as Date });
      return 1;
    }),
    $queryRaw: jest.fn(async () => []),
  };
  const prisma = { ...tx, $transaction: jest.fn(async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx)) };
  const notifications = {
    createInTransaction: jest.fn(async (_tx: unknown, _userId: string, type: Parameters<typeof notificationCopyFor>[0], options?: { vars?: Record<string, string> }) => {
      const copy = notificationCopyFor(type, 'system', null, options?.vars);
      const row = { id: `notice-${state.notices.length + 1}`, type, targetType: 'system' as const, targetId: null, title: copy.title, body: copy.defaultBody, deepLink: copy.deepLink };
      state.notices.push(row);
      return row;
    }),
    deliverCreated: jest.fn(),
  };
  return { state, tx, prisma, notifications };
}

function serviceFor(store: ReturnType<typeof createStore>) {
  return new MarketingConsentService(
    store.prisma as unknown as PrismaService,
    store.notifications as unknown as NotificationsService,
  );
}

const activeUser = { id: 'user-1', accountStatus: 'active' } as V1AuthUser;

describe('MarketingConsentService (settings toggle)', () => {
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
    jest.setSystemTime(AT);
  });
  afterEach(() => jest.useRealTimers());

  it('consenting records the event, turns sending on with the consent date, schedules the 2-year notice and tells the member', async () => {
    const store = createStore({ marketingEnabled: false });

    const result = await serviceFor(store).update(activeUser, true);

    expect(store.state.events).toEqual([
      expect.objectContaining({ userId: 'user-1', decision: 'granted', source: 'settings', termsDocumentId: null, occurredAt: AT }),
    ]);
    expect(store.state.preference).toMatchObject({ marketingEnabled: true, marketingConsentedAt: AT, marketingConsentSource: 'settings' });
    expect(store.state.outbox).toEqual([
      {
        businessKey: `marketing-consent-reconfirm:user-1:${AT.toISOString()}:1`,
        type: MARKETING_CONSENT_RECONFIRM_TYPE,
        availableAt: new Date('2028-11-19T01:00:00.000Z'),
      },
    ]);
    expect(store.state.notices).toEqual([
      expect.objectContaining({ type: 'marketing_consent_granted', title: '광고성 정보 수신 동의를 처리했어요' }),
    ]);
    expect(store.state.notices[0].body).toContain('팀밋이 2026년 12월 19일 14:32에 앱 푸시 광고 수신 동의를 처리했어요');
    expect(store.notifications.deliverCreated).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      marketingEnabled: true,
      consentedAt: AT.toISOString(),
      source: 'settings',
      nextReconfirmDueAt: '2028-12-18T15:00:00.000Z',
      processedAt: AT.toISOString(),
    });
  });

  it('repeating the current choice records nothing and sends no notice', async () => {
    const consented = createStore({ marketingEnabled: true, marketingConsentedAt: AT, marketingConsentSource: 'signup' });
    await serviceFor(consented).update(activeUser, true);
    const declined = createStore({ marketingEnabled: false });
    await serviceFor(declined).update(activeUser, false);

    for (const store of [consented, declined]) {
      expect(store.state.events).toEqual([]);
      expect(store.state.notices).toEqual([]);
      expect(store.state.outbox).toEqual([]);
      expect(store.notifications.deliverCreated).not.toHaveBeenCalled();
    }
  });

  it('withdrawing clears the consent, closes an accepted signup document and tells the member', async () => {
    const store = createStore({ marketingEnabled: true, marketingConsentedAt: new Date('2026-01-01T00:00:00Z'), marketingConsentSource: 'signup' });
    store.state.termsEvents.push({ documentId: 'marketing-doc', decision: 'accepted' });

    const result = await serviceFor(store).update(activeUser, false);

    expect(store.state.events).toEqual([expect.objectContaining({ decision: 'withdrawn', source: 'settings' })]);
    expect(store.state.preference).toMatchObject({ marketingEnabled: false, marketingConsentedAt: null, marketingConsentSource: null });
    expect(store.state.termsEvents.at(-1)).toMatchObject({ documentId: 'marketing-doc', decision: 'revoked' });
    expect(store.state.outbox).toEqual([]);
    expect(store.state.notices).toEqual([expect.objectContaining({ type: 'marketing_consent_withdrawn' })]);
    expect(store.state.notices[0].body).toContain('2026년 12월 19일 14:32에 앱 푸시 광고 수신 동의 철회를 처리했어요');
    expect(result).toMatchObject({ marketingEnabled: false, consentedAt: null, nextReconfirmDueAt: null });
  });

  it('withdrawing a consent given in settings leaves the terms history alone', async () => {
    const store = createStore({ marketingEnabled: true, marketingConsentedAt: AT, marketingConsentSource: 'settings' });

    await serviceFor(store).update(activeUser, false);

    expect(store.state.termsEvents).toEqual([]);
  });

  it('a flag set without a consent record is not treated as consent: turning it on records a real one', async () => {
    const store = createStore({ marketingEnabled: true, marketingConsentedAt: null });

    await serviceFor(store).update(activeUser, true);

    expect(store.state.events).toEqual([expect.objectContaining({ decision: 'granted' })]);
    expect(store.state.preference).toMatchObject({ marketingConsentedAt: AT });
  });

  it('turning off a flag that never had a consent record is a repeat: nothing is recorded', async () => {
    const store = createStore({ marketingEnabled: true, marketingConsentedAt: null });

    const result = await serviceFor(store).update(activeUser, false);

    expect(store.state.events).toEqual([]);
    expect(store.state.notices).toEqual([]);
    expect(store.notifications.deliverCreated).not.toHaveBeenCalled();
    expect(result.marketingEnabled).toBe(false);
  });

  it('reports a flag set without a consent record as off', () => {
    expect(toMarketingConsentState({ marketingEnabled: true, marketingConsentedAt: null, marketingConsentSource: null }))
      .toEqual({ marketingEnabled: false, consentedAt: null, source: null, nextReconfirmDueAt: null });
  });

  it('refuses a non-active account without writing anything', async () => {
    const store = createStore({ marketingEnabled: false });

    await expect(serviceFor(store).update({ ...activeUser, accountStatus: 'withdrawal_pending' } as V1AuthUser, true))
      .rejects.toBeInstanceOf(ForbiddenException);
    expect(store.prisma.$transaction).not.toHaveBeenCalled();
  });
});

describe('applyMarketingConsentChange (signup)', () => {
  it('records the signup source with the agreed terms document', async () => {
    const store = createStore({ marketingEnabled: false });

    const notice = await applyMarketingConsentChange(store.tx as never, store.notifications, {
      userId: 'user-1',
      enabled: true,
      source: 'signup',
      termsDocumentId: 'marketing-doc',
      at: AT,
    });

    expect(store.state.events).toEqual([
      expect.objectContaining({ decision: 'granted', source: 'signup', termsDocumentId: 'marketing-doc' }),
    ]);
    expect(store.state.preference).toMatchObject({ marketingEnabled: true, marketingConsentSource: 'signup' });
    expect(notice).toMatchObject({ userId: 'user-1', type: 'marketing_consent_granted' });
  });
});
