import { HttpException } from '@nestjs/common';
import { readSocialLinkToken, socialLinkAccountDigest } from '../auth/social-link-token';
import { Prisma } from '@prisma/client';
import { hashPassword } from '../auth/password-hash';
import type { SmsEventLogService } from './sms-event-log.service';
import type { SmsSender } from './sms/sms-sender';
import { VerificationDispatcherService } from './verification-dispatcher.service';
import { VerificationService } from './verification.service';

const authUser = { id: 'u1', email: 'a@b.com', accountStatus: 'active', onboardingStatus: 'completed' } as never;

const smsStub: SmsSender = { enabled: false, send: jest.fn().mockResolvedValue(undefined) };
const smsEventLog = { record: jest.fn().mockResolvedValue(undefined) };
const eventLogStub = () => smsEventLog as unknown as SmsEventLogService;
const emailStub = { enabled: false, send: jest.fn().mockResolvedValue(undefined) };
// The daily SMS cap is its own service (integration spec); here it always has room unless a test says otherwise.
const smsDailyCapStub = {
  reserve: jest.fn().mockResolvedValue({ kstDate: new Date(), keys: [] }),
  release: jest.fn().mockResolvedValue(undefined),
};
const dispatcher = new VerificationDispatcherService(smsStub, emailStub, eventLogStub(), {} as never, smsDailyCapStub as never);

/** Replaces only the delivery: the caller's store step still runs inside `send`, as it does for real. */
function stubDelivery() {
  const delivered: string[] = [];
  const spy = jest.spyOn(dispatcher, 'send').mockImplementation(async (_channel, target, _code, options) => {
    await options?.beforeDelivery?.();
    delivered.push(target);
  });
  return { spy, delivered };
}

function buildPrismaMock() {
  const prisma: Record<string, unknown> = {};
  const findFirst = jest.fn();
  const tokens = {
    findFirst,
    // Same contract as the database: the attemptCount condition is checked and applied in one step, on the
    // row findFirst hands out.
    update: jest.fn(async ({ where }: { where: { attemptCount?: { lt: number } } }) => {
      const row: { attemptCount: number } = await findFirst.getMockImplementation()?.();
      if (where.attemptCount && row.attemptCount >= where.attemptCount.lt) {
        throw new Prisma.PrismaClientKnownRequestError('No record was found for an update.', { code: 'P2025', clientVersion: 'test' });
      }
      row.attemptCount += 1;
      return { attemptCount: row.attemptCount };
    }),
    updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    create: jest.fn().mockResolvedValue({ id: 'tok' }),
    deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
    // 24시간 발송 상한(assertSendQuota)이 세는 값. 기본은 "아직 여유 있음".
    count: jest.fn().mockResolvedValue(0),
  };
  prisma.v1VerificationToken = tokens;
  prisma.v1User = {
    findUnique: jest.fn(),
    findFirst: jest.fn().mockResolvedValue(null),
    update: jest.fn().mockResolvedValue({}),
    updateMany: jest.fn().mockResolvedValue({ count: 1 }),
  };
  prisma.v1AuthIdentity = { updateMany: jest.fn().mockResolvedValue({ count: 1 }) };
  // issue() 가 상한 확인과 토큰 생성을 한 트랜잭션에 묶으면서 대상 기준 advisory lock 을
  // 건다 — mock 에 없으면 그 줄에서 터진다.
  prisma.$executeRaw = jest.fn().mockResolvedValue(1);
  prisma.$transaction = jest.fn((arg: unknown) =>
    Array.isArray(arg) ? Promise.all(arg) : (arg as (tx: unknown) => unknown)(prisma),
  );
  return prisma as never;
}

// Conflict responses carry a signed link token, which needs the session secret.
const savedSessionSecret = process.env.V1_SESSION_SECRET;
beforeAll(() => {
  process.env.V1_SESSION_SECRET = 'x'.repeat(48);
});
afterAll(() => {
  if (savedSessionSecret === undefined) delete process.env.V1_SESSION_SECRET;
  else process.env.V1_SESSION_SECRET = savedSessionSecret;
});

describe('VerificationService.confirm', () => {
  it('rejects when there is no pending token', async () => {
    const prisma = buildPrismaMock();
    (prisma as never as { v1VerificationToken: { findFirst: jest.Mock } }).v1VerificationToken.findFirst.mockResolvedValue(null);
    const service = new VerificationService(prisma, dispatcher, eventLogStub());

    await expect(service.confirm(authUser, 'email', '123456')).rejects.toMatchObject({
      response: { code: 'VERIFICATION_NO_PENDING' },
    });
  });

  it.each(['email', 'phone'] as const)('only looks at codes asked for to verify the account contact (%s)', async (channel) => {
    const prisma = buildPrismaMock();
    const handle = prisma as never as { v1VerificationToken: { findFirst: jest.Mock } };
    handle.v1VerificationToken.findFirst.mockResolvedValue(null);
    const service = new VerificationService(prisma, dispatcher, eventLogStub());

    await expect(service.confirm(authUser, channel, '123456')).rejects.toMatchObject({ response: { code: 'VERIFICATION_NO_PENDING' } });

    expect(handle.v1VerificationToken.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ userId: 'u1', channel, purpose: 'contact', consumedAt: null }) }),
    );
  });

  it('rejects a wrong code and records the attempt', async () => {
    const prisma = buildPrismaMock();
    const codeHash = await hashPassword('123456');
    const token = prisma as never as { v1VerificationToken: { findFirst: jest.Mock; update: jest.Mock } };
    token.v1VerificationToken.findFirst.mockResolvedValue({ id: 't1', channel: 'email', target: 'a@b.com', codeHash, attemptCount: 0 });
    const service = new VerificationService(prisma, dispatcher, eventLogStub());

    smsEventLog.record.mockClear();
    await expect(service.confirm(authUser, 'email', '000000')).rejects.toMatchObject({
      response: { code: 'VERIFICATION_CODE_MISMATCH' },
    });
    expect(smsEventLog.record).toHaveBeenCalledWith(expect.objectContaining({ detail: '이메일 · 인증 시도 1/5' }));
    expect(token.v1VerificationToken.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { attemptCount: { increment: 1 } } }),
    );
  });

  it('rejects once the attempt cap is reached', async () => {
    const prisma = buildPrismaMock();
    const codeHash = await hashPassword('123456');
    (prisma as never as { v1VerificationToken: { findFirst: jest.Mock } }).v1VerificationToken.findFirst.mockResolvedValue({
      id: 't1', channel: 'email', target: 'a@b.com', codeHash, attemptCount: 5,
    });
    const service = new VerificationService(prisma, dispatcher, eventLogStub());

    smsEventLog.record.mockClear();
    await expect(service.confirm(authUser, 'email', '123456')).rejects.toMatchObject({
      response: { code: 'VERIFICATION_TOO_MANY_ATTEMPTS' },
    });
    expect(smsEventLog.record).toHaveBeenCalledWith(expect.objectContaining({ detail: '이메일 · 인증 시도 5회 초과' }));
  });

  it('compares only five of many concurrent guesses', async () => {
    const prisma = buildPrismaMock();
    const codeHash = await hashPassword('123456');
    (prisma as never as { v1VerificationToken: { findFirst: jest.Mock } }).v1VerificationToken.findFirst.mockResolvedValue({
      id: 't1', channel: 'email', target: 'a@b.com', codeHash, attemptCount: 0,
    });
    const service = new VerificationService(prisma, dispatcher, eventLogStub());

    const results = await Promise.allSettled(Array.from({ length: 9 }, () => service.confirm(authUser, 'email', '000000')));
    const codes = results.map((result) => (result as PromiseRejectedResult).reason.getResponse().code);
    expect(codes.filter((code) => code === 'VERIFICATION_CODE_MISMATCH')).toHaveLength(5);
    expect(codes.filter((code) => code === 'VERIFICATION_TOO_MANY_ATTEMPTS')).toHaveLength(4);
  });

  it('verifies email on the correct code and reports verified state', async () => {
    const prisma = buildPrismaMock();
    const codeHash = await hashPassword('123456');
    const handle = prisma as never as {
      v1VerificationToken: { findFirst: jest.Mock };
      v1User: { findUnique: jest.Mock; updateMany: jest.Mock };
      v1AuthIdentity: { updateMany: jest.Mock };
    };
    handle.v1VerificationToken.findFirst.mockResolvedValue({ id: 't1', channel: 'email', target: 'a@b.com', codeHash, attemptCount: 0 });
    handle.v1User.findUnique.mockResolvedValue({ id: 'u1', email: 'a@b.com', phone: null, emailVerifiedAt: new Date(), phoneVerifiedAt: null });
    const service = new VerificationService(prisma, dispatcher, eventLogStub());

    const result = await service.confirm(authUser, 'email', '123456');

    expect(result).toMatchObject({ verified: true, channel: 'email', verification: { emailVerified: true, phoneVerified: false } });
    expect(handle.v1User.updateMany).toHaveBeenCalledWith({
      where: { id: 'u1', email: 'a@b.com' },
      data: { emailVerifiedAt: expect.any(Date) },
    });
    expect(handle.v1AuthIdentity.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { email: 'a@b.com', providerUserKey: 'a@b.com' } }),
    );
  });

  it('verifies phone on the correct code and sets phoneVerifiedAt + phone', async () => {
    const prisma = buildPrismaMock();
    const codeHash = await hashPassword('123456');
    const handle = prisma as never as {
      v1VerificationToken: { findFirst: jest.Mock };
      v1User: { findUnique: jest.Mock; update: jest.Mock };
    };
    handle.v1VerificationToken.findFirst.mockResolvedValue({ id: 't1', channel: 'phone', target: '01012345678', codeHash, attemptCount: 0 });
    handle.v1User.findUnique.mockResolvedValue({ id: 'u1', email: 'a@b.com', phone: '01012345678', emailVerifiedAt: null, phoneVerifiedAt: new Date() });
    const service = new VerificationService(prisma, dispatcher, eventLogStub());

    const result = await service.confirm(authUser, 'phone', '123456');

    expect(result).toMatchObject({ verified: true, channel: 'phone', verification: { phoneVerified: true } });
    expect(handle.v1User.update).toHaveBeenCalledWith({
      where: { id: 'u1' },
      data: { phoneVerifiedAt: expect.any(Date), phone: '01012345678' },
    });
  });

  it('rejects an email code when the profile email changed after the code was issued', async () => {
    const prisma = buildPrismaMock();
    const codeHash = await hashPassword('123456');
    const handle = prisma as never as {
      v1VerificationToken: { findFirst: jest.Mock; updateMany: jest.Mock };
      v1User: { updateMany: jest.Mock };
      v1AuthIdentity: { updateMany: jest.Mock };
    };
    handle.v1VerificationToken.findFirst.mockResolvedValue({
      id: 't1', channel: 'email', target: 'old-target@teameet.test', codeHash, attemptCount: 0,
    });
    handle.v1User.updateMany.mockResolvedValue({ count: 0 });
    const service = new VerificationService(prisma, dispatcher, eventLogStub());

    await expect(service.confirm(authUser, 'email', '123456')).rejects.toMatchObject({
      response: { code: 'VERIFICATION_TARGET_CHANGED' },
    });
    expect(handle.v1AuthIdentity.updateMany).not.toHaveBeenCalled();
  });

  it('rejects when another confirmation already consumed the token', async () => {
    const prisma = buildPrismaMock();
    const codeHash = await hashPassword('123456');
    const handle = prisma as never as {
      v1VerificationToken: { findFirst: jest.Mock; updateMany: jest.Mock };
    };
    handle.v1VerificationToken.findFirst.mockResolvedValue({
      id: 't1', channel: 'email', target: 'a@b.com', codeHash, attemptCount: 0,
    });
    handle.v1VerificationToken.updateMany.mockResolvedValue({ count: 0 });
    const service = new VerificationService(prisma, dispatcher, eventLogStub());

    await expect(service.confirm(authUser, 'email', '123456')).rejects.toMatchObject({
      response: { code: 'ALREADY_PROCESSED' },
    });
  });
});

describe('VerificationService.requestEmail', () => {
  it('does not issue a new code when the email is already verified', async () => {
    const prisma = buildPrismaMock();
    const handle = prisma as never as {
      v1User: { findUnique: jest.Mock };
      v1VerificationToken: { create: jest.Mock };
    };
    handle.v1User.findUnique.mockResolvedValue({ id: 'u1', email: 'a@b.com', phone: null, emailVerifiedAt: new Date(), phoneVerifiedAt: null });
    const service = new VerificationService(prisma, dispatcher, eventLogStub());

    const result = await service.requestEmail(authUser);

    expect(result).toMatchObject({ sent: false, alreadyVerified: true });
    expect(handle.v1VerificationToken.create).not.toHaveBeenCalled();
  });

  function setupUnverified() {
    const prisma = buildPrismaMock();
    const handle = prisma as never as {
      v1User: { findUnique: jest.Mock };
      v1VerificationToken: { create: jest.Mock; findFirst: jest.Mock; count: jest.Mock };
    };
    handle.v1User.findUnique.mockResolvedValue({ id: 'u1', email: 'a@b.com', phone: null, emailVerifiedAt: null, phoneVerifiedAt: null });
    handle.v1VerificationToken.findFirst.mockResolvedValue(null);
    return { prisma, handle };
  }

  it('refuses with EMAIL_SEND_UNAVAILABLE, and creates no token, when this environment cannot deliver mail', async () => {
    const { prisma, handle } = setupUnverified();
    const service = new VerificationService(prisma, dispatcher, eventLogStub());

    await expect(service.requestEmail(authUser)).rejects.toMatchObject({
      status: 503,
      response: { code: 'EMAIL_SEND_UNAVAILABLE' },
    });
    expect(handle.v1VerificationToken.create).not.toHaveBeenCalled();
  });

  it('refuses a real address in a dev-echo environment that has no mail sending, before any token exists', async () => {
    const saved = process.env.V1_VERIFICATION_DEV_ECHO;
    process.env.V1_VERIFICATION_DEV_ECHO = 'true';
    const echoDispatcher = new VerificationDispatcherService(smsStub, emailStub, eventLogStub(), {} as never, smsDailyCapStub as never);
    if (saved === undefined) delete process.env.V1_VERIFICATION_DEV_ECHO;
    else process.env.V1_VERIFICATION_DEV_ECHO = saved;
    const { prisma, handle } = setupUnverified();
    const service = new VerificationService(prisma, echoDispatcher, eventLogStub());

    await expect(service.requestEmail(authUser)).rejects.toMatchObject({ status: 503, response: { code: 'EMAIL_SEND_UNAVAILABLE' } });
    expect(handle.v1VerificationToken.create).not.toHaveBeenCalled();
  });

  it('re-checks the resend cooldown under the issue lock, so two simultaneous requests cannot both send', async () => {
    const { prisma, handle } = setupUnverified();
    // The fast check outside the lock sees nothing; by the time this request holds the lock the other one has issued.
    handle.v1VerificationToken.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ createdAt: new Date(Date.now() - 1_000) });
    const deliverable = jest.spyOn(dispatcher, 'assertDeliveryAvailable').mockImplementation(() => undefined);
    const { spy: send, delivered } = stubDelivery();
    const service = new VerificationService(prisma, dispatcher, eventLogStub());

    await expect(service.requestEmail(authUser)).rejects.toMatchObject({ response: { code: 'VERIFICATION_RESEND_COOLDOWN' } });
    expect(handle.v1VerificationToken.create).not.toHaveBeenCalled();
    expect(delivered).toEqual([]);
    send.mockRestore();
    deliverable.mockRestore();
  });

  it('refuses a second code for the same address inside the resend cooldown', async () => {
    const { prisma, handle } = setupUnverified();
    handle.v1VerificationToken.findFirst.mockResolvedValue({ createdAt: new Date(Date.now() - 5_000) });
    const deliverable = jest.spyOn(dispatcher, 'assertDeliveryAvailable').mockImplementation(() => undefined);
    const service = new VerificationService(prisma, dispatcher, eventLogStub());

    smsEventLog.record.mockClear();
    await expect(service.requestEmail(authUser)).rejects.toMatchObject({
      response: { code: 'VERIFICATION_RESEND_COOLDOWN' },
    });
    expect(smsEventLog.record).toHaveBeenCalledWith(
      expect.objectContaining({ detail: expect.stringMatching(/^이메일 · 재발송 대기 \d+초$/) }),
    );
    expect(handle.v1VerificationToken.create).not.toHaveBeenCalled();
    deliverable.mockRestore();
  });

  it('issues and mails a contact code once the address can be mailed and the cooldown has passed', async () => {
    const { prisma, handle } = setupUnverified();
    handle.v1VerificationToken.findFirst.mockResolvedValue({ createdAt: new Date(Date.now() - 60_000) });
    const deliverable = jest.spyOn(dispatcher, 'assertDeliveryAvailable').mockImplementation(() => undefined);
    const { spy: send } = stubDelivery();
    const service = new VerificationService(prisma, dispatcher, eventLogStub());

    await expect(service.requestEmail(authUser)).resolves.toMatchObject({ sent: true, channel: 'email', target: 'a***@b.com' });
    expect(handle.v1VerificationToken.create).toHaveBeenCalledWith({ data: expect.objectContaining({ channel: 'email', purpose: 'contact', target: 'a@b.com' }) });
    expect(send).toHaveBeenCalledWith('email', 'a@b.com', expect.stringMatching(/^\d{6}$/), expect.objectContaining({ emailPurpose: 'verify', userId: 'u1' }));
    send.mockRestore();
    deliverable.mockRestore();
  });
});

describe('VerificationService 발송 총량 상한', () => {
  // 쿨다운은 간격만 벌릴 뿐 총량을 막지 못한다 — 30초마다 계속 부르면 하루 2,800건이
  // 나간다. requestPhone 은 대상 번호가 요청자 소유인지 확인하지 않으므로(소유 증명은
  // 코드 입력 단계에서만) 계정 하나로 임의의 제3자 번호에 유료 SMS 를 무제한 보낼 수
  // 있었다.
  function setup(counts: { target: number; user: number }) {
    const prisma = buildPrismaMock();
    const handle = prisma as never as {
      v1User: { findUnique: jest.Mock; findFirst: jest.Mock };
      v1VerificationToken: { create: jest.Mock; findFirst: jest.Mock; count: jest.Mock };
    };
    handle.v1User.findUnique.mockResolvedValue({ id: 'u1', email: 'a@b.com', phone: null, emailVerifiedAt: null, phoneVerifiedAt: null });
    handle.v1User.findFirst.mockResolvedValue(null);
    handle.v1VerificationToken.findFirst.mockResolvedValue(null); // 재발송 쿨다운은 통과
    handle.v1VerificationToken.count.mockImplementation((args: { where: Record<string, unknown> }) =>
      Promise.resolve('target' in args.where ? counts.target : counts.user),
    );
    return { prisma, handle };
  }

  it('한 번호에 상한만큼 보냈으면 그 번호로는 더 못 보낸다', async () => {
    const { prisma, handle } = setup({ target: 5, user: 0 });
    smsEventLog.record.mockClear();
    const service = new VerificationService(prisma, dispatcher, eventLogStub());

    await expect(service.requestPhone(authUser, '01012345678')).rejects.toMatchObject({
      status: 429,
      response: { code: 'VERIFICATION_SEND_QUOTA_EXCEEDED' },
    });
    // 토큰을 만들지 않았다는 것이 곧 유료 SMS 가 나가지 않았다는 뜻이다.
    expect(handle.v1VerificationToken.create).not.toHaveBeenCalled();
    // 쿨다운("너무 빨리")과 상한("너무 많이")은 운영에서 다른 신호다 — 같은 타입으로
    // 남기면 알람에서 둘이 섞인다.
    expect(smsEventLog.record).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: 'VERIFICATION_SEND_QUOTA_EXCEEDED',
        detail: '휴대폰 · 24시간 발송 상한 도달 (대상 5/5, 요청자 0/10)',
      }),
    );
  });

  it('요청자가 상한에 닿으면 번호를 바꿔도 막힌다', async () => {
    // 대상만 세면 번호를 갈아 가며 뿌리는 것을 못 막는다.
    const { prisma, handle } = setup({ target: 0, user: 10 });
    const service = new VerificationService(prisma, dispatcher, eventLogStub());

    await expect(service.requestPhone(authUser, '01099998888')).rejects.toMatchObject({
      status: 429,
      response: { code: 'VERIFICATION_SEND_QUOTA_EXCEEDED' },
    });
    expect(handle.v1VerificationToken.create).not.toHaveBeenCalled();
  });

  it('상한 확인과 토큰 생성이 같은 트랜잭션에서 잠금 아래 일어난다', async () => {
    // count 로 확인한 뒤 별도로 create 하면, 병렬 요청이 전부 "아직 여유 있음"을 읽고
    // 통과해 상한이 무의미해진다. 대상 기준 advisory lock 으로 직렬화한다.
    const { prisma, handle } = setup({ target: 0, user: 0 });
    const { spy: sendSpy } = stubDelivery();
    const service = new VerificationService(prisma, dispatcher, eventLogStub());

    await service.requestPhone(authUser, '01012345678');

    const raw = (prisma as never as { $executeRaw: jest.Mock }).$executeRaw;
    // 상한이 둘(대상/요청자)이므로 잠금도 둘이다 — 대상만 잠그면 같은 사용자가 서로
    // 다른 번호로 병렬 요청할 때 요청자 상한이 레이스로 뚫린다. 순서는 항상
    // 요청자 → 대상으로 고정한다(교착 방지).
    expect(raw).toHaveBeenCalledTimes(2);
    const scopes = raw.mock.calls.map((call: unknown[]) => JSON.stringify(call));
    expect(scopes[0]).toContain('verification-send-user');
    expect(scopes[1]).toContain('verification-send-target');
    // 잠금이 세는 것보다 먼저 잡혀야 의미가 있다.
    expect(raw.mock.invocationCallOrder[0]).toBeLessThan(handle.v1VerificationToken.count.mock.invocationCallOrder[0]);
    // 세는 것과 만드는 것이 같은 트랜잭션 안이어야 그 사이에 끼어들 수 없다.
    expect(handle.v1VerificationToken.count.mock.invocationCallOrder[0]).toBeLessThan(
      handle.v1VerificationToken.create.mock.invocationCallOrder[0],
    );
    expect((prisma as never as { $transaction: jest.Mock }).$transaction).toHaveBeenCalledTimes(1);
    sendSpy.mockRestore();
  });

  it('상한 아래면 평소대로 발송한다', async () => {
    const { prisma, handle } = setup({ target: 4, user: 9 });
    const { spy: sendSpy } = stubDelivery();
    const service = new VerificationService(prisma, dispatcher, eventLogStub());

    await expect(service.requestPhone(authUser, '01012345678')).resolves.toMatchObject({ sent: true });
    expect(handle.v1VerificationToken.create).toHaveBeenCalled();
    sendSpy.mockRestore();
  });

  it('이메일 발송에도 같은 상한이 걸린다', async () => {
    const { prisma, handle } = setup({ target: 5, user: 0 });
    const deliverable = jest.spyOn(dispatcher, 'assertDeliveryAvailable').mockImplementation(() => undefined);
    const service = new VerificationService(prisma, dispatcher, eventLogStub());

    await expect(service.requestEmail(authUser)).rejects.toMatchObject({
      status: 429,
      response: { code: 'VERIFICATION_SEND_QUOTA_EXCEEDED' },
    });
    expect(handle.v1VerificationToken.create).not.toHaveBeenCalled();
    deliverable.mockRestore();
  });
});

describe('VerificationService.requestPhone (MT)', () => {
  it('issues a phone token and dispatches a 6-digit code', async () => {
    const prisma = buildPrismaMock();
    const handle = prisma as never as {
      v1User: { findUnique: jest.Mock; findFirst: jest.Mock };
      v1VerificationToken: { create: jest.Mock };
    };
    handle.v1User.findUnique.mockResolvedValue({ id: 'u1', email: 'a@b.com', phone: null, emailVerifiedAt: null, phoneVerifiedAt: null });
    handle.v1User.findFirst.mockResolvedValue(null);
    const { spy: sendSpy } = stubDelivery();
    const echoSpy = jest.spyOn(dispatcher, 'mayEchoCode');
    const service = new VerificationService(prisma, dispatcher, eventLogStub());

    const result = await service.requestPhone(authUser, '01012345678', '203.0.113.7');

    expect(result).toMatchObject({ sent: true, channel: 'phone', expiresAt: expect.any(String) });
    expect(handle.v1VerificationToken.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ channel: 'phone', purpose: 'contact', target: '01012345678' }) }),
    );
    expect(sendSpy).toHaveBeenCalledWith('phone', '01012345678', expect.stringMatching(/^\d{6}$/), expect.objectContaining({
      emailPurpose: 'verify',
      userId: 'u1',
      requesterIp: '203.0.113.7',
    }));
    expect(echoSpy).toHaveBeenCalledWith({ channel: 'phone', address: '01012345678', userId: 'u1' });
    sendSpy.mockRestore();
    echoSpy.mockRestore();
  });

  it('keeps the code already sent usable when the daily SMS cap refuses a new one', async () => {
    const prisma = buildPrismaMock();
    const handle = prisma as never as {
      v1User: { findUnique: jest.Mock; findFirst: jest.Mock };
      v1VerificationToken: { findFirst: jest.Mock; create: jest.Mock; updateMany: jest.Mock };
    };
    handle.v1User.findUnique.mockResolvedValue({ id: 'u1', email: 'a@b.com', phone: null, emailVerifiedAt: null, phoneVerifiedAt: null });
    handle.v1User.findFirst.mockResolvedValue(null);
    handle.v1VerificationToken.findFirst.mockResolvedValue(null);
    smsDailyCapStub.reserve.mockRejectedValueOnce(new HttpException({ code: 'SMS_DAILY_LIMIT_EXCEEDED' }, 429));
    const service = new VerificationService(prisma, dispatcher, eventLogStub());

    await expect(service.requestPhone(authUser, '01012345678')).rejects.toMatchObject({ response: { code: 'SMS_DAILY_LIMIT_EXCEEDED' } });

    expect(handle.v1VerificationToken.updateMany).not.toHaveBeenCalled();
    expect(handle.v1VerificationToken.create).not.toHaveBeenCalled();
  });

  it('deletes the just-created token when SMS dispatch fails (즉시 재요청 가능)', async () => {
    const prisma = buildPrismaMock();
    const handle = prisma as never as {
      v1User: { findUnique: jest.Mock; findFirst: jest.Mock };
      v1VerificationToken: { findFirst: jest.Mock; create: jest.Mock; deleteMany: jest.Mock };
    };
    handle.v1User.findUnique.mockResolvedValue({ id: 'u1', email: 'a@b.com', phone: null, emailVerifiedAt: null, phoneVerifiedAt: null });
    handle.v1User.findFirst.mockResolvedValue(null);
    handle.v1VerificationToken.findFirst.mockResolvedValue(null);
    handle.v1VerificationToken.create.mockResolvedValue({ id: 'tok-new' });
    const sendSpy = jest.spyOn(dispatcher, 'send').mockImplementation(async (_channel, _target, _code, options) => {
      await options?.beforeDelivery?.();
      throw new Error('SMS_NOT_CONFIGURED');
    });
    const service = new VerificationService(prisma, dispatcher, eventLogStub());

    await expect(service.requestPhone(authUser, '01012345678')).rejects.toThrow();
    expect(handle.v1VerificationToken.deleteMany).toHaveBeenCalledWith({ where: { id: 'tok-new' } });
    sendSpy.mockRestore();
  });

  it('rejects when the phone is already owned by a different account', async () => {
    const prisma = buildPrismaMock();
    const handle = prisma as never as {
      v1User: { findUnique: jest.Mock; findFirst: jest.Mock };
      v1VerificationToken: { create: jest.Mock };
    };
    handle.v1User.findUnique.mockResolvedValue({ id: 'u1', email: 'a@b.com', phone: null, emailVerifiedAt: null, phoneVerifiedAt: null });
    handle.v1User.findFirst.mockResolvedValue({ id: 'other-user' });
    const service = new VerificationService(prisma, dispatcher, eventLogStub());

    await expect(service.requestPhone(authUser, '01012345678')).rejects.toMatchObject({
      response: { code: 'PHONE_CONFLICT' },
    });
    expect(handle.v1VerificationToken.create).not.toHaveBeenCalled();
  });

  // A number somebody else holds: a signup that has not finished is told only once its code proved the number.
  describe('PHONE_CONFLICT for a social signup that has not finished', () => {
    const SIGN_IN_THEN_LINK = (provider: 'kakao' | 'apple') => ({
      response: {
        code: 'PHONE_CONFLICT',
        details: { next: 'sign_in_then_link', provider, linkToken: expect.any(String), linkTokenExpiresInSeconds: 1800 },
      },
    });
    const plain = { response: { code: 'PHONE_CONFLICT' } };
    const HOLDER = 'holder-1';

    beforeEach(() => {
      stubDelivery();
    });
    afterEach(() => {
      jest.restoreAllMocks();
    });

    function arrange(user: Record<string, unknown>, holder: { id: string; accountStatus?: string } | null = { id: HOLDER }) {
      const prisma = buildPrismaMock();
      const handle = prisma as never as {
        v1VerificationToken: { findFirst: jest.Mock; create: jest.Mock };
        v1User: { findUnique: jest.Mock; findFirst: jest.Mock; update: jest.Mock };
      };
      handle.v1User.findUnique.mockResolvedValue({ id: 'u1', email: null, phone: null, emailVerifiedAt: null, phoneVerifiedAt: null, ...user });
      handle.v1User.findFirst.mockResolvedValue(holder);
      return { prisma, handle, service: new VerificationService(prisma, dispatcher, eventLogStub()) };
    }

    /** The phone token an `issue()` just stored, and the code that went with it. */
    async function pendingCode(handle: ReturnType<typeof arrange>['handle'], target = '01012345678') {
      const codeHash = await hashPassword('123456');
      handle.v1VerificationToken.findFirst.mockResolvedValue({ id: 't1', channel: 'phone', target, codeHash, attemptCount: 0 });
    }
    const holderOwnsNumber = () => new Prisma.PrismaClientKnownRequestError('Unique constraint failed', { code: 'P2002', clientVersion: 'test' });
    const kakaoSignup = (onboardingStatus = 'social_profile_required') => ({
      onboardingStatus,
      authIdentities: [{ provider: 'kakao', providerUserKey: 'kakao-key-1' }],
    });

    it.each(['social_profile_required', 'social_profile_deferred'])(
      'sends the code for a %s signup even though somebody holds the number, and says nothing about the holder',
      async (onboardingStatus) => {
        const { handle, service } = arrange(kakaoSignup(onboardingStatus));

        const result = await service.requestPhone(authUser, '01012345678');

        expect(result).toMatchObject({ sent: true, channel: 'phone' });
        expect(JSON.stringify(result)).not.toContain('linkToken');
        expect(handle.v1VerificationToken.create).toHaveBeenCalledTimes(1);
        // Whether the number is taken is not looked up, let alone revealed, before the code is entered.
        expect(handle.v1User.findFirst).not.toHaveBeenCalled();
      },
    );

    it('still applies the resend cooldown to that request', async () => {
      const { handle, service } = arrange(kakaoSignup());
      handle.v1VerificationToken.findFirst.mockResolvedValue({ createdAt: new Date() });

      await expect(service.requestPhone(authUser, '01012345678')).rejects.toMatchObject({ response: { code: 'VERIFICATION_RESEND_COOLDOWN' } });
      expect(handle.v1VerificationToken.create).not.toHaveBeenCalled();
    });

    it.each(['kakao', 'apple'] as const)('answers a %s signup with the holder-bound token only after the right code', async (provider) => {
      const { handle, service } = arrange({ onboardingStatus: 'social_profile_required', authIdentities: [{ provider, providerUserKey: `${provider}-key-1` }] });
      await pendingCode(handle);
      handle.v1User.update.mockRejectedValue(holderOwnsNumber());

      const error = await service.confirm(authUser, 'phone', '123456').catch((e) => e);

      expect(error).toMatchObject(SIGN_IN_THEN_LINK(provider));
      expect(readSocialLinkToken(error.getResponse().details.linkToken)).toEqual({
        kind: 'pending_account',
        provider,
        providerUserKey: `${provider}-key-1`,
        pendingAccount: socialLinkAccountDigest('u1'),
        allowedAccounts: [socialLinkAccountDigest(HOLDER)],
      });
    });

    it('gives no token, and does not look the holder up, when the code is wrong', async () => {
      const { handle, service } = arrange(kakaoSignup());
      await pendingCode(handle);

      const error = await service.confirm(authUser, 'phone', '000000').catch((e) => e);

      expect(error).toMatchObject({ response: { code: 'VERIFICATION_CODE_MISMATCH' } });
      expect(JSON.stringify(error.getResponse())).not.toContain('linkToken');
      expect(handle.v1User.findFirst).not.toHaveBeenCalled();
    });

    it('has nobody to link to, so stays plain, when the number has no other holder any more', async () => {
      const { handle, service } = arrange(kakaoSignup(), null);
      await pendingCode(handle);
      handle.v1User.update.mockRejectedValue(holderOwnsNumber());

      const error = await service.confirm(authUser, 'phone', '123456').catch((e) => e);

      expect(error).toMatchObject(plain);
      expect(error.getResponse().details).toBeUndefined();
    });

    describe('when the holder is a withdrawal waiting out its grace period', () => {
      const REQUESTED_AT = new Date('2026-10-01T00:00:00.000Z');
      const GRACE_END = '2026-10-31T00:00:00.000Z';
      const withdrawing = { id: HOLDER, accountStatus: 'withdrawal_pending' };

      function withRequestLog(handle: ReturnType<typeof arrange>['handle'], createdAt: Date | null) {
        const statusLogs = { findFirst: jest.fn().mockResolvedValue(createdAt ? { createdAt } : null) };
        (handle as unknown as { v1StatusChangeLog: unknown }).v1StatusChangeLog = statusLogs;
        // buildPrismaMock hands the same object to the service, so the model is visible to it as well.
        return statusLogs;
      }

      it('adds when the grace ends to the answer given after the right code', async () => {
        const { handle, service } = arrange(kakaoSignup(), withdrawing);
        withRequestLog(handle, REQUESTED_AT);
        await pendingCode(handle);
        handle.v1User.update.mockRejectedValue(holderOwnsNumber());

        const error = await service.confirm(authUser, 'phone', '123456').catch((e) => e);

        expect(error).toMatchObject(SIGN_IN_THEN_LINK('kakao'));
        expect(error.getResponse().details.withdrawalPendingUntil).toBe(GRACE_END);
      });

      it('says null for the end when no request log exists', async () => {
        const { handle, service } = arrange(kakaoSignup(), withdrawing);
        withRequestLog(handle, null);
        await pendingCode(handle);
        handle.v1User.update.mockRejectedValue(holderOwnsNumber());

        const error = await service.confirm(authUser, 'phone', '123456').catch((e) => e);

        expect(error.getResponse().details).toHaveProperty('withdrawalPendingUntil', null);
      });

      it('adds nothing when the holder is an active account', async () => {
        const { handle, service } = arrange(kakaoSignup(), { id: HOLDER, accountStatus: 'active' });
        const statusLogs = withRequestLog(handle, REQUESTED_AT);
        await pendingCode(handle);
        handle.v1User.update.mockRejectedValue(holderOwnsNumber());

        const error = await service.confirm(authUser, 'phone', '123456').catch((e) => e);

        expect(error).toMatchObject(SIGN_IN_THEN_LINK('kakao'));
        expect(error.getResponse().details).not.toHaveProperty('withdrawalPendingUntil');
        expect(statusLogs.findFirst).not.toHaveBeenCalled();
      });

      it('reveals nothing at the request step or after a wrong code, whoever holds the number', async () => {
        for (const user of [kakaoSignup(), { onboardingStatus: 'completed', authIdentities: [{ provider: 'email', providerUserKey: 'a@b.com' }] }]) {
          const { handle, service } = arrange(user, withdrawing);
          const statusLogs = withRequestLog(handle, REQUESTED_AT);

          const requested = await service.requestPhone(authUser, '01012345678').catch((e) => e);
          await pendingCode(handle);
          const wrongCode = await service.confirm(authUser, 'phone', '000000').catch((e) => e);

          expect(JSON.stringify(requested instanceof HttpException ? requested.getResponse() : requested)).not.toContain('withdrawalPendingUntil');
          expect(JSON.stringify(wrongCode.getResponse())).not.toContain('withdrawalPendingUntil');
          expect(statusLogs.findFirst).not.toHaveBeenCalled();
        }
      });
    });

    describe('when the holder is an expired, abandoned signup', () => {
      const expired = () => new Date(Date.now() - 25 * 60 * 60 * 1000);
      const holderRow = (overrides: Record<string, unknown> = {}) => ({
        id: HOLDER, onboardingStatus: 'social_profile_required', createdAt: expired(), updatedAt: expired(), ...overrides,
      });

      function arrangeHolder(row: ReturnType<typeof holderRow>, identityActivity = 0) {
        const { prisma, handle, service } = arrange(kakaoSignup());
        const wired = prisma as never as { v1AuthIdentity: Record<string, jest.Mock>; v1StatusChangeLog: Record<string, jest.Mock> };
        handle.v1User.findUnique.mockImplementation(async ({ where }: { where: Record<string, unknown> }) =>
          'phone' in where ? row : { id: 'u1', email: null, phone: null, emailVerifiedAt: null, phoneVerifiedAt: null, ...kakaoSignup() });
        wired.v1AuthIdentity.findFirst = jest.fn().mockResolvedValue({
          id: 'identity-h', status: 'active', passwordHash: null,
          user: {
            accountStatus: 'active', onboardingStatus: 'social_profile_required', phone: '01012345678', adminUser: null,
            authIdentities: [{ id: 'identity-h' }], _count: { teamMemberships: identityActivity },
          },
        });
        wired.v1StatusChangeLog = { create: jest.fn().mockResolvedValue({}) };
        return { handle, wired, service };
      }

      it('frees the number once the right code proved it, then saves it to the signup', async () => {
        const { handle, wired, service } = arrangeHolder(holderRow());
        await pendingCode(handle);

        const result = await service.confirm(authUser, 'phone', '123456');

        expect(result).toMatchObject({ verified: true, channel: 'phone' });
        expect((handle.v1User as unknown as { updateMany: jest.Mock }).updateMany).toHaveBeenCalledWith(
          expect.objectContaining({ where: expect.objectContaining({ id: HOLDER, updatedAt: { lt: expect.any(Date) } }), data: { phone: null, phoneVerifiedAt: null } }),
        );
        expect(wired.v1StatusChangeLog.create).toHaveBeenCalledWith({
          data: expect.objectContaining({ targetId: HOLDER, reason: 'expired_signup_lazy' }),
        });
        expect(handle.v1User.update).toHaveBeenCalledWith(expect.objectContaining({ data: { phoneVerifiedAt: expect.any(Date), phone: '01012345678' } }));
      });

      it('frees nothing before the code is right', async () => {
        const { handle, wired, service } = arrangeHolder(holderRow());
        await pendingCode(handle);

        await expect(service.confirm(authUser, 'phone', '000000')).rejects.toMatchObject({ response: { code: 'VERIFICATION_CODE_MISMATCH' } });

        expect((handle.v1User as unknown as { updateMany: jest.Mock }).updateMany).not.toHaveBeenCalled();
        expect(wired.v1StatusChangeLog.create).not.toHaveBeenCalled();
      });

      it.each([
        ['a signup still inside its 24h window', { createdAt: new Date(), updatedAt: new Date() }],
        ['a finished account', { onboardingStatus: 'completed' }],
      ])('keeps the number of %s', async (_name, overrides) => {
        const { handle, wired, service } = arrangeHolder(holderRow(overrides));
        await pendingCode(handle);

        await service.confirm(authUser, 'phone', '123456');

        expect((handle.v1User as unknown as { updateMany: jest.Mock }).updateMany).not.toHaveBeenCalled();
        expect(wired.v1StatusChangeLog.create).not.toHaveBeenCalled();
      });

      it('keeps the number of an expired signup that has activity', async () => {
        const { handle, wired, service } = arrangeHolder(holderRow(), 1);
        await pendingCode(handle);

        await service.confirm(authUser, 'phone', '123456');

        expect((handle.v1User as unknown as { updateMany: jest.Mock }).updateMany).not.toHaveBeenCalled();
        expect(wired.v1StatusChangeLog.create).not.toHaveBeenCalled();
      });
    });

    it('keeps the plain answer, at the request, for a finished social account and for an email account', async () => {
      for (const user of [
        { onboardingStatus: 'completed', authIdentities: [{ provider: 'kakao', providerUserKey: 'kakao-key-1' }] },
        { onboardingStatus: 'completed', authIdentities: [{ provider: 'email', providerUserKey: 'a@b.com' }] },
      ]) {
        const { handle, service } = arrange(user);
        const error = await service.requestPhone(authUser, '01012345678').catch((e) => e);
        expect(error).toMatchObject(plain);
        expect(error.getResponse().details).toBeUndefined();
        expect(handle.v1VerificationToken.create).not.toHaveBeenCalled();
      }
    });
  });

  it('rejects a phone resend within the cooldown window (paid-SMS abuse guard)', async () => {
    const prisma = buildPrismaMock();
    const handle = prisma as never as {
      v1User: { findUnique: jest.Mock; findFirst: jest.Mock };
      v1VerificationToken: { findFirst: jest.Mock; create: jest.Mock };
    };
    handle.v1User.findUnique.mockResolvedValue({ id: 'u1', email: 'a@b.com', phone: null, emailVerifiedAt: null, phoneVerifiedAt: null });
    handle.v1User.findFirst.mockResolvedValue(null);
    handle.v1VerificationToken.findFirst.mockResolvedValue({ createdAt: new Date() });
    const service = new VerificationService(prisma, dispatcher, eventLogStub());

    await expect(service.requestPhone(authUser, '01012345678')).rejects.toMatchObject({
      response: { code: 'VERIFICATION_RESEND_COOLDOWN' },
    });
    expect(handle.v1VerificationToken.create).not.toHaveBeenCalled();
  });

  it('does not re-issue when the phone is already verified for this user', async () => {
    const prisma = buildPrismaMock();
    const handle = prisma as never as {
      v1User: { findUnique: jest.Mock; findFirst: jest.Mock };
      v1VerificationToken: { create: jest.Mock };
    };
    handle.v1User.findUnique.mockResolvedValue({ id: 'u1', email: 'a@b.com', phone: '01012345678', emailVerifiedAt: null, phoneVerifiedAt: new Date() });
    handle.v1User.findFirst.mockResolvedValue(null);
    const service = new VerificationService(prisma, dispatcher, eventLogStub());

    const result = await service.requestPhone(authUser, '01012345678');

    expect(result).toMatchObject({ sent: false, alreadyVerified: true, channel: 'phone' });
    expect(handle.v1VerificationToken.create).not.toHaveBeenCalled();
  });
});
