import type { SmsSender } from '../../verification/sms/sms-sender';
import type { GameOperationClaim } from '../v1-game-operations-worker.service';
import {
  buildMarketingReconfirmSmsText,
  MARKETING_CONSENT_RECONFIRM_TYPE,
  MarketingConsentReconfirmService,
  marketingReconfirmSmsEnabled,
} from './marketing-consent-reconfirm.service';

const CONSENTED_AT = new Date('2024-12-19T05:32:00.000Z'); // 2024-12-19 14:32 KST

type UserRow = {
  accountStatus: string;
  phone: string | null;
  notificationPreference: { marketingEnabled: boolean; marketingConsentedAt: Date | null } | null;
};

function createTx(user: UserRow | null) {
  const state = {
    outbox: [] as Array<{ businessKey: string; availableAt: Date }>,
    notifications: [] as Array<Record<string, unknown>>,
  };
  const tx = {
    v1User: { findUnique: jest.fn(async () => user) },
    v1Notification: {
      findUnique: jest.fn(async ({ where }: { where: { businessKey: string } }) =>
        state.notifications.find((row) => row.businessKey === where.businessKey) ?? null),
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: `notification-${state.notifications.length + 1}`, ...data };
        state.notifications.push(row);
        return row;
      }),
    },
    $executeRaw: jest.fn(async (_sql: TemplateStringsArray, ...values: unknown[]) => {
      state.outbox.push({ businessKey: values[1] as string, availableAt: values[5] as Date });
      return 1;
    }),
  };
  return { state, tx };
}

function claim(payload: unknown): GameOperationClaim {
  return {
    id: 'outbox-1',
    businessKey: 'k',
    aggregateType: 'USER',
    aggregateId: 'user-1',
    revisionId: null,
    type: MARKETING_CONSENT_RECONFIRM_TYPE,
    payload,
    attempts: 0,
    retryGeneration: 0,
    version: 0,
    leaseOwner: 'worker',
    leaseUntil: new Date(),
  };
}

const payload = { userId: 'user-1', consentedAt: CONSENTED_AT.toISOString(), cycle: 1 };
const consentedUser: UserRow = {
  accountStatus: 'active',
  phone: '01012345678',
  notificationPreference: { marketingEnabled: true, marketingConsentedAt: CONSENTED_AT },
};

function pushReaching(devices: number) {
  return {
    sendToUser: jest.fn(async () => ({
      subscriptions: devices,
      delivered: devices,
      failed: 0,
      disabled: false,
      native: { devices: 0, delivered: 0, failed: 0, disabled: false },
    })),
  };
}

function smsSender(): SmsSender & { send: jest.Mock } {
  return { enabled: true, send: jest.fn(async () => undefined) };
}

describe('MarketingConsentReconfirmService', () => {
  it('leaves the reconfirmation notice in the inbox, pushes it and queues the next 2-year cycle', async () => {
    const { state, tx } = createTx(consentedUser);
    const push = pushReaching(1);
    const sms = smsSender();

    await new MarketingConsentReconfirmService(push, sms, true).handler(claim(payload), tx as never);

    expect(state.notifications).toEqual([
      expect.objectContaining({
        recipientUserId: 'user-1',
        targetType: 'system',
        title: '광고성 정보 수신 동의를 확인해 주세요',
        deepLink: '/my/settings/notifications?notice=marketing-reconfirm',
      }),
    ]);
    expect(state.notifications[0].body).toContain('2024년 12월 19일 앱 푸시 광고 수신에 동의했어요');
    expect(push.sendToUser).toHaveBeenCalledTimes(1);
    expect(state.outbox).toEqual([
      {
        businessKey: `marketing-consent-reconfirm:user-1:${CONSENTED_AT.toISOString()}:2`,
        availableAt: new Date('2028-11-19T01:00:00.000Z'),
      },
    ]);
    // Push reached a device, so no text message even with the flag on.
    expect(sms.send).not.toHaveBeenCalled();
  });

  it.each([
    ['withdrawn', { ...consentedUser, notificationPreference: { marketingEnabled: false, marketingConsentedAt: null } }],
    ['re-consented later (a newer chain owns it)', { ...consentedUser, notificationPreference: { marketingEnabled: true, marketingConsentedAt: new Date('2025-06-01T00:00:00Z') } }],
    ['account no longer active', { ...consentedUser, accountStatus: 'withdrawal_pending' }],
  ])('sends nothing and ends the chain when the consent is %s', async (_label, user) => {
    const { state, tx } = createTx(user);
    const push = pushReaching(1);

    await new MarketingConsentReconfirmService(push, smsSender(), true).handler(claim(payload), tx as never);

    expect(state.notifications).toEqual([]);
    expect(state.outbox).toEqual([]);
    expect(push.sendToUser).not.toHaveBeenCalled();
  });

  it('tops up with a text message when no push device received it and the flag is on', async () => {
    const { tx } = createTx(consentedUser);
    const sms = smsSender();

    await new MarketingConsentReconfirmService(pushReaching(0), sms, true).handler(claim(payload), tx as never);

    expect(sms.send).toHaveBeenCalledWith('01012345678', buildMarketingReconfirmSmsText(CONSENTED_AT));
  });

  it('keeps the text message off while the flag is off, even with no push device', async () => {
    const { state, tx } = createTx(consentedUser);
    const sms = smsSender();

    await new MarketingConsentReconfirmService(pushReaching(0), sms, false).handler(claim(payload), tx as never);

    expect(sms.send).not.toHaveBeenCalled();
    expect(state.notifications).toHaveLength(1);
  });

  it('a retried claim does not leave a second notice or push again', async () => {
    const { state, tx } = createTx(consentedUser);
    const push = pushReaching(1);
    const service = new MarketingConsentReconfirmService(push, smsSender(), true);

    await service.handler(claim(payload), tx as never);
    await service.handler(claim(payload), tx as never);

    expect(state.notifications).toHaveLength(1);
    expect(push.sendToUser).toHaveBeenCalledTimes(1);
  });

  it('defers the push and text message until the worker commits', async () => {
    const { tx } = createTx(consentedUser);
    const push = pushReaching(1);
    const pending = { ...claim(payload), afterCommit: [] as Array<() => void | Promise<void>> };

    await new MarketingConsentReconfirmService(push, smsSender(), true).handler(pending, tx as never);

    expect(push.sendToUser).not.toHaveBeenCalled();
    expect(pending.afterCommit).toHaveLength(1);
  });

  it('reads the text-message flag as off unless it is exactly "true"', () => {
    expect(marketingReconfirmSmsEnabled({})).toBe(false);
    expect(marketingReconfirmSmsEnabled({ MARKETING_RECONFIRM_SMS_ENABLED: 'false' })).toBe(false);
    expect(marketingReconfirmSmsEnabled({ MARKETING_RECONFIRM_SMS_ENABLED: 'TRUE' })).toBe(true);
  });
});
