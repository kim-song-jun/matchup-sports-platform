import type { INestApplication } from '@nestjs/common';
import request = require('supertest');
import { kstCalendarDate } from '../src/common/kst-datetime';
import { PrismaService } from '../src/prisma/prisma.service';
import { SMS_DAILY_CAP, SmsDailyCapService, smsSendCapKeys } from '../src/verification/sms-daily-cap.service';
import { SmsEventLogService } from '../src/verification/sms-event-log.service';
import { createV1IntegrationApp } from './integration/integration-app';

// 2026-03-31 23:59:59.999 KST and the first instant of 2026-04-01 KST — days in the past, so the route tests below
// (which count on the real today) never share a row with these.
const LAST_MOMENT_OF_DAY = new Date('2026-03-31T14:59:59.999Z');
const NEXT_KST_DAY = new Date('2026-03-31T15:00:00.000Z');
const DAY = '2026-03-31';
const NEXT_DAY = '2026-04-01';

const ENV_KEYS = ['V1_SESSION_SECRET', 'V1_VERIFICATION_DEV_ECHO', 'SOLAPI_API_KEY', 'SOLAPI_API_SECRET', 'SOLAPI_SENDER_NUMBER'] as const;
const savedEnv: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};

beforeAll(() => {
  for (const key of ENV_KEYS) savedEnv[key] = process.env[key];
  process.env.V1_SESSION_SECRET = 'integration-sms-daily-cap-session-secret-0123456789';
});

afterAll(() => {
  for (const key of ENV_KEYS) {
    const value = savedEnv[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

function newCap(prisma: PrismaService): SmsDailyCapService {
  return new SmsDailyCapService(prisma, new SmsEventLogService(prisma));
}

async function sendCount(prisma: PrismaService, scope: 'phone' | 'ip', value: string, kstDate: string): Promise<number> {
  const key = smsSendCapKeys(value, value)[scope === 'phone' ? 0 : 1];
  const row = await prisma.v1SmsDailySendCount.findUnique({
    where: { scope_keyHash_kstDate: { scope, keyHash: key.keyHash, kstDate: new Date(`${kstDate}T00:00:00.000Z`) } },
  });
  return row?.sendCount ?? 0;
}

describe('SMS daily send cap on PostgreSQL', () => {
  let prisma: PrismaService;
  let otherConnection: PrismaService;

  beforeAll(async () => {
    prisma = new PrismaService();
    otherConnection = new PrismaService();
    await Promise.all([prisma.$connect(), otherConnection.$connect()]);
  });

  afterAll(async () => {
    await Promise.all([prisma?.$disconnect(), otherConnection?.$disconnect()]);
  });

  it('lets a number receive the cap and refuses the next one, leaving other numbers and the next KST day alone', async () => {
    const cap = newCap(prisma);
    const capped = '01055500101';
    const neighbour = '01055500002';

    for (let sent = 0; sent < SMS_DAILY_CAP.perPhone; sent += 1) {
      await cap.reserve(capped, null, LAST_MOMENT_OF_DAY);
    }

    await expect(cap.reserve(capped, null, LAST_MOMENT_OF_DAY)).rejects.toMatchObject({
      status: 429,
      response: { code: 'SMS_DAILY_LIMIT_EXCEEDED' },
    });
    expect(await sendCount(prisma, 'phone', capped, DAY)).toBe(SMS_DAILY_CAP.perPhone);

    await expect(cap.reserve(neighbour, null, LAST_MOMENT_OF_DAY)).resolves.toBeDefined();
    await expect(cap.reserve(capped, null, NEXT_KST_DAY)).resolves.toBeDefined();
    expect(await sendCount(prisma, 'phone', neighbour, DAY)).toBe(1);
    expect(await sendCount(prisma, 'phone', capped, NEXT_DAY)).toBe(1);

    const refusals = await prisma.v1SmsEventLog.findMany({ where: { eventType: 'SMS_DAILY_LIMIT_EXCEEDED', phoneMasked: '0101' } });
    expect(refusals).toHaveLength(1);
    expect(refusals[0].detail).toBe(`휴대폰 · 하루 상한 ${SMS_DAILY_CAP.perPhone}통 도달`);
  });

  it('refuses an IP at its cap without counting the new number, and leaves other IPs alone', async () => {
    const cap = newCap(prisma);
    const busyIp = '198.51.100.10';
    const quietIp = '198.51.100.11';

    for (let sent = 0; sent < SMS_DAILY_CAP.perIp; sent += 1) {
      await cap.reserve(`0105560${String(sent).padStart(4, '0')}`, busyIp, LAST_MOMENT_OF_DAY);
    }

    const freshNumber = '01055619999';
    await expect(cap.reserve(freshNumber, busyIp, LAST_MOMENT_OF_DAY)).rejects.toMatchObject({
      status: 429,
      response: { code: 'SMS_DAILY_LIMIT_EXCEEDED' },
    });
    expect(await sendCount(prisma, 'phone', freshNumber, DAY)).toBe(0);
    expect(await sendCount(prisma, 'ip', busyIp, DAY)).toBe(SMS_DAILY_CAP.perIp);

    await expect(cap.reserve(freshNumber, quietIp, LAST_MOMENT_OF_DAY)).resolves.toBeDefined();
    await expect(cap.reserve('01055619998', busyIp, NEXT_KST_DAY)).resolves.toBeDefined();
    expect(await sendCount(prisma, 'phone', freshNumber, DAY)).toBe(1);
    expect(await sendCount(prisma, 'ip', quietIp, DAY)).toBe(1);
  });

  it('never counts past the cap when requests race on two connections', async () => {
    const first = newCap(prisma);
    const second = newCap(otherConnection);
    const phone = '01055700001';
    for (let sent = 0; sent < SMS_DAILY_CAP.perPhone - 1; sent += 1) {
      await first.reserve(phone, null, LAST_MOMENT_OF_DAY);
    }

    const results = await Promise.allSettled(
      Array.from({ length: 6 }, (_, index) => (index % 2 === 0 ? first : second).reserve(phone, null, LAST_MOMENT_OF_DAY)),
    );

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const refused = results.filter((result): result is PromiseRejectedResult => result.status === 'rejected');
    expect(refused).toHaveLength(5);
    for (const { reason } of refused) expect(reason).toMatchObject({ status: 429 });
    expect(await sendCount(prisma, 'phone', phone, DAY)).toBe(SMS_DAILY_CAP.perPhone);
  });

  it('counts both of two first requests for a new number on two connections', async () => {
    const phone = '01055700002';

    await Promise.all([
      newCap(prisma).reserve(phone, '198.51.100.20', LAST_MOMENT_OF_DAY),
      newCap(otherConnection).reserve(phone, '198.51.100.20', LAST_MOMENT_OF_DAY),
    ]);

    expect(await sendCount(prisma, 'phone', phone, DAY)).toBe(2);
    expect(await sendCount(prisma, 'ip', '198.51.100.20', DAY)).toBe(2);
  });

  it('gives back a slot that was not sent, on the day it was counted', async () => {
    const cap = newCap(prisma);
    const phone = '01055800001';
    const ip = '198.51.100.30';
    await cap.reserve(phone, ip, LAST_MOMENT_OF_DAY);
    const unsent = await cap.reserve(phone, ip, LAST_MOMENT_OF_DAY);
    await cap.reserve(phone, ip, NEXT_KST_DAY);

    await cap.release(unsent);
    await cap.release(unsent);
    await cap.release(unsent);

    expect(await sendCount(prisma, 'phone', phone, DAY)).toBe(0);
    expect(await sendCount(prisma, 'ip', ip, DAY)).toBe(0);
    expect(await sendCount(prisma, 'phone', phone, NEXT_DAY)).toBe(1);
  });
});

describe('SMS daily send cap through the phone code routes', () => {
  let app: INestApplication;
  let cleanup: (() => Promise<void>) | undefined;
  let prisma: PrismaService;

  beforeAll(async () => {
    process.env.V1_VERIFICATION_DEV_ECHO = 'true';
    delete process.env.SOLAPI_API_KEY;
    delete process.env.SOLAPI_API_SECRET;
    delete process.env.SOLAPI_SENDER_NUMBER;
    ({ app, cleanup } = await createV1IntegrationApp());
    prisma = app.get(PrismaService);
  });

  afterAll(async () => cleanup?.());

  const kstToday = () => kstCalendarDate(new Date());
  const issue = (phone: string) => request(app.getHttpServer()).post('/api/v1/auth/phone/issue').send({ phone });

  it('answers 429 SMS_DAILY_LIMIT_EXCEEDED for a number at its cap and leaves the code it already received usable', async () => {
    const phone = '01000005501';
    const issued = await issue(phone).expect(200);
    const code = issued.body.data.devCode as string;
    const [phoneKey] = smsSendCapKeys(phone, null);
    await prisma.v1SmsDailySendCount.update({
      where: { scope_keyHash_kstDate: { scope: 'phone', keyHash: phoneKey.keyHash, kstDate: kstToday() } },
      data: { sendCount: SMS_DAILY_CAP.perPhone },
    });
    // Past the 30 s resend cooldown, so the cap is what answers.
    await prisma.v1PhoneVerificationChallenge.update({ where: { phone }, data: { expiresAt: new Date(Date.now() + 4 * 60_000) } });

    const response = await issue(phone).expect(429);

    expect(response.body).toMatchObject({ code: 'SMS_DAILY_LIMIT_EXCEEDED', message: '오늘은 인증번호를 더 못 받아요. 자정 뒤에 다시 받아요.' });
    await request(app.getHttpServer()).post('/api/v1/auth/phone/verify').send({ phone, code }).expect(200);
  });

  it('counts the caller IP across numbers and refuses a new number once that IP is at its cap', async () => {
    await issue('01000005502').expect(200);
    const ipRows = await prisma.v1SmsDailySendCount.findMany({ where: { scope: 'ip', kstDate: kstToday() } });
    expect(ipRows).toHaveLength(1);
    expect(ipRows[0].sendCount).toBe(2); // this number and the one in the test above, from the same caller

    await prisma.v1SmsDailySendCount.update({
      where: { scope_keyHash_kstDate: { scope: 'ip', keyHash: ipRows[0].keyHash, kstDate: ipRows[0].kstDate } },
      data: { sendCount: SMS_DAILY_CAP.perIp },
    });

    const response = await issue('01000005503').expect(429);
    expect(response.body).toMatchObject({ code: 'SMS_DAILY_LIMIT_EXCEEDED' });
    expect(await prisma.v1PhoneVerificationChallenge.findUnique({ where: { phone: '01000005503' } })).toBeNull();
  });
});
