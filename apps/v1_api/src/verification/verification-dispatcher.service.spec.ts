import { HttpException, HttpStatus, Logger, ServiceUnavailableException } from '@nestjs/common';
import type { SmsDailyCapService } from './sms-daily-cap.service';
import type { SmsEventLogService } from './sms-event-log.service';
import type { EmailSender } from './email/email-sender';
import type { SmsSender } from './sms/sms-sender';
import { recordEmailDeliveryFailure } from './email/email-delivery-failure';
import { VerificationDispatcherService, isTestAddress } from './verification-dispatcher.service';

// The window folding and payload are covered in email-delivery-failure.spec; here only the hand-off is.
jest.mock('./email/email-delivery-failure', () => ({ recordEmailDeliveryFailure: jest.fn() }));
const recordFailure = recordEmailDeliveryFailure as jest.Mock;

function emailMock(enabled = false, send = jest.fn().mockResolvedValue(undefined)): EmailSender {
  return { enabled, send };
}

function smsMock(enabled: boolean, send = jest.fn().mockResolvedValue(undefined)): SmsSender {
  return { enabled, send };
}

const smsEventLog = { record: jest.fn().mockResolvedValue(undefined) };
const eventLogStub = () => smsEventLog as unknown as SmsEventLogService;

/**
 * Daily cap stand-in that keeps real counts per number: refuses at `limit` and gives a slot back on release.
 * The SQL that makes it atomic is covered by sms-daily-cap.integration-spec.
 */
function capStub(counts = new Map<string, number>(), limit = 10): SmsDailyCapService {
  const refuse = () => new HttpException({ code: 'SMS_DAILY_LIMIT_EXCEEDED' }, HttpStatus.TOO_MANY_REQUESTS);
  return {
    reserve: async (phone: string) => {
      const used = counts.get(phone) ?? 0;
      if (used >= limit) throw refuse();
      counts.set(phone, used + 1);
      return { kstDate: new Date(), keys: [{ scope: 'phone' as const, keyHash: phone }] };
    },
    release: async (slot: { keys: ReadonlyArray<{ keyHash: string }> }) => {
      for (const { keyHash } of slot.keys) counts.set(keyHash, (counts.get(keyHash) ?? 0) - 1);
    },
  } as unknown as SmsDailyCapService;
}

type AdminRow = { userId: string; status: 'active' | 'revoked'; revokedAt: Date | null };
type StaffRow = { userId: string; revokedAt: Date | null; expiresAt: Date | null };

/** Users found by address, plus admin and staff rows the counts filter the way the database would. */
function prismaStub(
  users: Record<string, string> = {},
  rows: { admins?: AdminRow[]; staff?: StaffRow[] } = {},
) {
  return {
    v1User: {
      findFirst: jest.fn(async ({ where }: { where: { email?: string; phone?: string } }) => {
        const id = users[where.email ?? where.phone ?? ''];
        return id ? { id } : null;
      }),
    },
    v1AdminUser: {
      count: jest.fn(async ({ where }: { where: { userId: string; status: string; revokedAt: null } }) =>
        (rows.admins ?? []).filter((row) => row.userId === where.userId && row.status === where.status && row.revokedAt === where.revokedAt).length),
    },
    v1TournamentStaffAssignment: {
      count: jest.fn(async ({ where }: { where: { userId: string; revokedAt: null; OR: [{ expiresAt: null }, { expiresAt: { gt: Date } }] } }) =>
        (rows.staff ?? []).filter((row) =>
          row.userId === where.userId &&
          row.revokedAt === where.revokedAt &&
          (row.expiresAt === null || row.expiresAt.getTime() > where.OR[1].expiresAt.gt.getTime())).length),
    },
  } as never;
}

describe('VerificationDispatcherService', () => {
  const OLD = process.env.V1_VERIFICATION_DEV_ECHO;
  afterEach(() => {
    if (OLD === undefined) delete process.env.V1_VERIFICATION_DEV_ECHO;
    else process.env.V1_VERIFICATION_DEV_ECHO = OLD;
  });

  it('phone + provider enabled → SmsSender.send 로 실제 발송한다', async () => {
    const sms = smsMock(true);
    const d = new VerificationDispatcherService(sms, emailMock(), eventLogStub(), prismaStub(), capStub());
    await d.send('phone', '01012345678', '123456');
    expect(sms.send).toHaveBeenCalledWith('01012345678', expect.stringContaining('123456'));
  });

  it('phone 발송 실패는 ServiceUnavailableException(SMS_SEND_FAILED)로 감싼다', async () => {
    const sms = smsMock(true, jest.fn().mockRejectedValue(new Error('Solapi send failed: 400')));
    const d = new VerificationDispatcherService(sms, emailMock(), eventLogStub(), prismaStub(), capStub());
    await expect(d.send('phone', '01012345678', '123456')).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(d.send('phone', '01012345678', '123456')).rejects.toMatchObject({
      response: { code: 'SMS_SEND_FAILED' },
    });
  });

  it('예약된 테스트 번호만 dev-echo로 처리하고 로그에는 인증번호를 남기지 않는다', async () => {
    process.env.V1_VERIFICATION_DEV_ECHO = 'true';
    const sms = smsMock(false);
    const d = new VerificationDispatcherService(sms, emailMock(), eventLogStub(), prismaStub(), capStub());
    const logs = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    await expect(d.send('phone', '01000001234', '123456')).resolves.toBeUndefined();
    expect(JSON.stringify(logs.mock.calls)).not.toContain('123456');
    logs.mockRestore();
    expect(sms.send).not.toHaveBeenCalled();
    expect(await d.mayEchoCode({ channel: 'phone', address: '01000001234' })).toBe(true);
  });

  it('실제 번호는 dev-echo가 켜져 있어도 문자 발송 수단이 없으면 실패한다', async () => {
    process.env.V1_VERIFICATION_DEV_ECHO = 'true';
    const d = new VerificationDispatcherService(smsMock(false), emailMock(), eventLogStub(), prismaStub(), capStub());
    await expect(d.send('phone', '01012345678', '123456')).rejects.toMatchObject({ response: { code: 'SMS_NOT_CONFIGURED' } });
  });

  it('phone + provider 미설정 + dev-echo off → SMS_NOT_CONFIGURED로 설정오류를 표면화한다', async () => {
    delete process.env.V1_VERIFICATION_DEV_ECHO;
    const sms = smsMock(false);
    const d = new VerificationDispatcherService(sms, emailMock(), eventLogStub(), prismaStub(), capStub());
    await expect(d.send('phone', '01012345678', '123456')).rejects.toMatchObject({
      response: { code: 'SMS_NOT_CONFIGURED' },
    });
    expect(await d.mayEchoCode({ channel: 'phone', address: '01000001234' })).toBe(false);
  });

  it('메일 발송 수단이 없으면 성공으로 가장하지 않고 SMS도 보내지 않는다', async () => {
    const sms = smsMock(true);
    const d = new VerificationDispatcherService(sms, emailMock(), eventLogStub(), prismaStub(), capStub());
    await expect(d.send('email', 'a@b.com', '123456')).rejects.toMatchObject({ response: { code: 'EMAIL_SEND_UNAVAILABLE' } });
    expect(sms.send).not.toHaveBeenCalled();
  });

  it('실제 주소로는 dev-echo가 켜져 있어도 발송 수단이 없으면 실패한다', async () => {
    process.env.V1_VERIFICATION_DEV_ECHO = 'true';
    const d = new VerificationDispatcherService(smsMock(false), emailMock(false), eventLogStub(), prismaStub(), capStub());
    await expect(d.send('email', 'someone@gmail.com', '123456')).rejects.toMatchObject({ response: { code: 'EMAIL_SEND_UNAVAILABLE' } });
  });

  it('실제 발송이 설정된 Alpha에서도 예약된 테스트 주소만 실제 메일 없이 테스트한다', async () => {
    process.env.V1_VERIFICATION_DEV_ECHO = 'true';
    const email = emailMock(true);
    const sms = smsMock(true);
    const d = new VerificationDispatcherService(sms, email, eventLogStub(), prismaStub(), capStub());
    await expect(d.send('email', 'qa@teameet.test', '123456')).resolves.toBeUndefined();
    await expect(d.send('phone', '01000001234', '123456')).resolves.toBeUndefined();
    expect(email.send).not.toHaveBeenCalled();
    expect(sms.send).not.toHaveBeenCalled();
    expect(await d.mayEchoCode({ channel: 'email', address: 'qa@teameet.test' })).toBe(true);
    expect(await d.mayEchoCode({ channel: 'phone', address: '01000001234' })).toBe(true);
    expect(await d.mayEchoCode({ channel: 'email', address: 'user@gmail.com' })).toBe(false);
  });

  // 이메일 채널이 로그 스텁이던 시절엔 코드가 아무 데도 안 가면서 요청은 성공으로 보였다.
  it('email provider 가 설정되면 실제로 메일을 보낸다', async () => {
    const send = jest.fn().mockResolvedValue(undefined);
    const d = new VerificationDispatcherService(smsMock(false), emailMock(true, send), eventLogStub(), prismaStub(), capStub());

    await d.send('email', 'runner@example.com', '123456');

    expect(send).toHaveBeenCalledTimes(1);
    const [to, subject, text] = send.mock.calls[0];
    expect(to).toBe('runner@example.com');
    expect(subject).toContain('인증번호');
    expect(text).toContain('123456');
  });

  it('메일 발송이 실패하면 EMAIL_SEND_FAILED 로 표면화한다', async () => {
    const send = jest.fn().mockRejectedValue(new Error('MessageRejected'));
    const d = new VerificationDispatcherService(smsMock(false), emailMock(true, send), eventLogStub(), prismaStub(), capStub());

    await expect(d.send('email', 'runner@example.com', '123456'))
      .rejects.toMatchObject({ response: { code: 'EMAIL_SEND_FAILED' } });
  });

  describe('메일 발송 실패 알림', () => {
    const failing = (purpose?: 'password_reset' | 'login_step_up') => {
      const error = Object.assign(new Error('not authorized'), { name: 'AccessDeniedException' });
      const send = jest.fn().mockRejectedValue(error);
      const prisma = prismaStub();
      const d = new VerificationDispatcherService(smsMock(false), emailMock(true, send), eventLogStub(), prisma, capStub());
      return { d, error, prisma, run: () => d.send('email', 'runner@example.com', '123456', { emailPurpose: purpose }) };
    };

    beforeEach(() => recordFailure.mockReset());

    it('발송이 실패하면 용도와 오류를 기록하고 호출자에게는 그대로 EMAIL_SEND_FAILED 를 준다', async () => {
      const { run, error, prisma } = failing('password_reset');

      await expect(run()).rejects.toMatchObject({ response: { code: 'EMAIL_SEND_FAILED' } });

      expect(recordFailure).toHaveBeenCalledTimes(1);
      expect(recordFailure).toHaveBeenCalledWith(prisma, { purpose: 'password_reset', error });
    });

    it('용도를 넘기지 않은 호출은 기본 용도(verify)로 기록한다', async () => {
      await expect(failing().run()).rejects.toMatchObject({ response: { code: 'EMAIL_SEND_FAILED' } });

      expect(recordFailure).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ purpose: 'verify' }));
    });

    it('알림 기록이 실패해도 호출자가 받는 오류는 바뀌지 않고, 기록 실패는 로그로 남는다', async () => {
      recordFailure.mockRejectedValue(new Error('db down'));
      const logError = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      const { run } = failing('login_step_up');

      await expect(run()).rejects.toMatchObject({ response: { code: 'EMAIL_SEND_FAILED' } });

      expect(logError).toHaveBeenCalledWith(expect.stringContaining('db down'));
      logError.mockRestore();
    });

    it('발송이 성공하면 아무것도 기록하지 않는다', async () => {
      const d = new VerificationDispatcherService(smsMock(false), emailMock(true), eventLogStub(), prismaStub(), capStub());

      await d.send('email', 'runner@example.com', '123456');

      expect(recordFailure).not.toHaveBeenCalled();
    });

    it('SMS 발송 실패는 메일 알림 대상이 아니다', async () => {
      const sms = smsMock(true, jest.fn().mockRejectedValue(new Error('solapi down')));
      const d = new VerificationDispatcherService(sms, emailMock(), eventLogStub(), prismaStub(), capStub());

      await expect(d.send('phone', '01012345678', '123456')).rejects.toMatchObject({ response: { code: 'SMS_SEND_FAILED' } });

      expect(recordFailure).not.toHaveBeenCalled();
    });
  });

  describe('문자 하루 상한', () => {
    it('보낸 문자는 그 번호의 하루 셈에 한 통을 더하고, 메일은 세지 않는다', async () => {
      const counts = new Map<string, number>();
      const d = new VerificationDispatcherService(smsMock(true), emailMock(true), eventLogStub(), prismaStub(), capStub(counts));

      await d.send('phone', '01012345678', '123456');
      await d.send('phone', '01012345678', '654321');
      await d.send('email', 'runner@example.com', '123456');

      expect(Object.fromEntries(counts)).toEqual({ '01012345678': 2 });
    });

    it('상한이 찬 번호에는 새 코드를 저장하지도 보내지도 않고 429 를 그대로 돌려준다', async () => {
      const sms = smsMock(true);
      const counts = new Map([['01012345678', 1]]);
      const d = new VerificationDispatcherService(sms, emailMock(), eventLogStub(), prismaStub(), capStub(counts, 1));
      const stored: string[] = [];
      const storing = (phone: string) => ({ beforeDelivery: async () => { stored.push(phone); } });

      await expect(d.send('phone', '01012345678', '123456', storing('01012345678'))).rejects.toMatchObject({
        response: { code: 'SMS_DAILY_LIMIT_EXCEEDED' },
      });
      await expect(d.send('phone', '01087654321', '123456', storing('01087654321'))).resolves.toBeUndefined();

      expect(stored).toEqual(['01087654321']);
      expect(sms.send).toHaveBeenCalledTimes(1);
      expect(sms.send).toHaveBeenCalledWith('01087654321', expect.any(String));
    });

    it('새 코드를 저장하지 못하면 문자를 보내지 않고 셈을 되돌린다', async () => {
      const sms = smsMock(true);
      const counts = new Map<string, number>();
      const d = new VerificationDispatcherService(sms, emailMock(), eventLogStub(), prismaStub(), capStub(counts));

      await expect(
        d.send('phone', '01012345678', '123456', { beforeDelivery: async () => { throw new Error('cooldown under lock'); } }),
      ).rejects.toThrow('cooldown under lock');

      expect(sms.send).not.toHaveBeenCalled();
      expect(counts.get('01012345678')).toBe(0);
    });

    it.each([
      ['업체 발송 실패', () => smsMock(true, jest.fn().mockRejectedValue(new Error('solapi down'))), 'SMS_SEND_FAILED'],
      ['발송 설정 없음', () => smsMock(false), 'SMS_NOT_CONFIGURED'],
    ])('보내지 못한 문자(%s)는 셈을 되돌린다', async (_label, sms, code) => {
      const counts = new Map<string, number>();
      const d = new VerificationDispatcherService(sms(), emailMock(), eventLogStub(), prismaStub(), capStub(counts));

      await expect(d.send('phone', '01012345678', '123456')).rejects.toMatchObject({ response: { code } });

      expect(counts.get('01012345678')).toBe(0);
    });

    it('시험 대역 번호도 센다 — 실제 문자 없이 alpha 에서 상한을 확인할 수 있다', async () => {
      process.env.V1_VERIFICATION_DEV_ECHO = 'true';
      const counts = new Map<string, number>();
      const d = new VerificationDispatcherService(smsMock(false), emailMock(), eventLogStub(), prismaStub(), capStub(counts, 1));

      await expect(d.send('phone', '01000001234', '123456')).resolves.toBeUndefined();
      await expect(d.send('phone', '01000001234', '123456')).rejects.toMatchObject({ response: { code: 'SMS_DAILY_LIMIT_EXCEEDED' } });

      expect(counts.get('01000001234')).toBe(1);
    });
  });

  it('email provider가 살아 있어도 dev-echo는 테스트 주소에만 적용된다', async () => {
    process.env.V1_VERIFICATION_DEV_ECHO = 'true';
    const d = new VerificationDispatcherService(smsMock(false), emailMock(true), eventLogStub(), prismaStub(), capStub());

    expect(await d.mayEchoCode({ channel: 'email', address: 'user@gmail.com' })).toBe(false);
  });

  describe('mayEchoCode', () => {
    function echoDispatcher(...stub: Parameters<typeof prismaStub>) {
      process.env.V1_VERIFICATION_DEV_ECHO = 'true';
      return new VerificationDispatcherService(smsMock(false), emailMock(false), eventLogStub(), prismaStub(...stub), capStub());
    }

    it('echoes only to addresses that cannot reach a real person', async () => {
      const d = echoDispatcher();
      expect(await d.mayEchoCode({ channel: 'phone', address: '01000001234' })).toBe(true);
      expect(await d.mayEchoCode({ channel: 'email', address: 'QA.Player@Teameet.Test' })).toBe(true);
      expect(await d.mayEchoCode({ channel: 'email', address: 'signup@example.com' })).toBe(true);
      expect(await d.mayEchoCode({ channel: 'phone', address: '01012345678' })).toBe(false);
      expect(await d.mayEchoCode({ channel: 'email', address: 'someone@gmail.com' })).toBe(false);
    });

    it('never echoes to a real address when a sender is configured', async () => {
      process.env.V1_VERIFICATION_DEV_ECHO = 'true';
      const d = new VerificationDispatcherService(smsMock(false), emailMock(true), eventLogStub(), prismaStub(), capStub());
      expect(await d.mayEchoCode({ channel: 'email', address: 'user@gmail.com' })).toBe(false);
    });

    it('withholds the code from admin and tournament staff accounts, by user id or by the address they own', async () => {
      const d = echoDispatcher(
        { 'admin@teameet.test': 'admin', '01000000001': 'staff', 'player@teameet.test': 'player' },
        {
          admins: [{ userId: 'admin', status: 'active', revokedAt: null }],
          staff: [{ userId: 'staff', revokedAt: null, expiresAt: null }],
        },
      );
      expect(await d.mayEchoCode({ channel: 'email', address: 'Admin@teameet.test' })).toBe(false);
      expect(await d.mayEchoCode({ channel: 'email', address: 'Admin@teameet.test', userId: 'player' })).toBe(false);
      expect(await d.mayEchoCode({ channel: 'phone', address: '01000000001' })).toBe(false);
      expect(await d.mayEchoCode({ channel: 'email', address: 'new@teameet.test', userId: 'staff' })).toBe(false);
      expect(await d.mayEchoCode({ channel: 'email', address: 'player@teameet.test' })).toBe(true);
      expect(await d.mayEchoCode({ channel: 'email', address: 'player@teameet.test', userId: 'player' })).toBe(true);
    });

    it('treats revoked admins and revoked or expired staff assignments as ordinary accounts', async () => {
      const d = echoDispatcher(
        {},
        {
          admins: [{ userId: 'former-admin', status: 'revoked', revokedAt: new Date('2026-01-01') }],
          staff: [
            { userId: 'revoked-staff', revokedAt: new Date('2026-01-01'), expiresAt: null },
            { userId: 'expired-staff', revokedAt: null, expiresAt: new Date(Date.now() - 60_000) },
            { userId: 'current-staff', revokedAt: null, expiresAt: new Date(Date.now() + 60_000) },
          ],
        },
      );
      const echoes = (userId: string) => d.mayEchoCode({ channel: 'email', address: 'qa@teameet.test', userId });
      expect(await echoes('former-admin')).toBe(true);
      expect(await echoes('revoked-staff')).toBe(true);
      expect(await echoes('expired-staff')).toBe(true);
      expect(await echoes('current-staff')).toBe(false);
    });
  });

  it.each([
    ['phone', '01000009999', true],
    ['phone', '0100000123', false],
    ['phone', '01010000000', false],
    ['email', 'a@sub.example.org', true],
    ['email', 'a@test', true],
    ['email', 'a@mytest', false],
    ['email', 'a@example.com.evil.io', false],
    ['email', 'a@teameet.co.kr', false],
  ] as const)('isTestAddress(%s, %s) is %s', (channel, address, expected) => {
    expect(isTestAddress(channel, address)).toBe(expected);
  });
});
