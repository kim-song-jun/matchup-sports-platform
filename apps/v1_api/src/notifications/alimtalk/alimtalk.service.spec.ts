import type { PinoLogger } from 'nestjs-pino';
import type { PrismaService } from '../../prisma/prisma.service';
import type { AlimtalkRequest } from './alimtalk-request';
import { AlimtalkService, type AlimtalkFallbackInput } from './alimtalk.service';
import { SolapiAlimtalkSender } from './solapi-alimtalk-sender';

const ENV = {
  SOLAPI_API_KEY: 'key-1',
  SOLAPI_API_SECRET: 'secret-1',
  SOLAPI_SENDER_NUMBER: '0212345678',
  SOLAPI_KAKAO_PF_ID: 'KA01PF-teameet',
  SOLAPI_KAKAO_TEMPLATE_DAY_BEFORE: 'KA01TP-day-before',
  SOLAPI_KAKAO_TEMPLATE_FIXTURE_SCHEDULE: 'KA01TP-schedule',
};
const DAYTIME = new Date('2026-12-19T03:00:00Z'); // 12:00 KST
const NIGHT = new Date('2026-12-19T13:30:00Z'); // 22:30 KST

type UserRow = {
  phone: string | null;
  phoneVerifiedAt: Date | null;
  accountStatus: string;
  deletedAt: Date | null;
  profile: { nickname: string; displayName: string | null } | null;
  notificationPreference: { matchEnabled: boolean; teamMatchEnabled: boolean } | null;
};

function user(overrides: Partial<UserRow> = {}): UserRow {
  return {
    phone: '010-1234-5678',
    phoneVerifiedAt: new Date('2026-11-01T00:00:00Z'),
    accountStatus: 'active',
    deletedAt: null,
    profile: { nickname: '한강러너', displayName: null },
    notificationPreference: null,
    ...overrides,
  };
}

/** One notification row; `updateMany` applies the claim's `alimtalkAttemptedAt: null` condition like the database. */
function database(row: UserRow | null) {
  const notification = { id: 'n-1', recipientUserId: 'user-1', alimtalkAttemptedAt: null as Date | null, alimtalkResultCode: null as string | null };
  const prisma = {
    v1User: { findUnique: jest.fn(async () => row) },
    v1Notification: {
      updateMany: jest.fn(async ({ where, data }: { where: Record<string, unknown>; data: { alimtalkAttemptedAt: Date; alimtalkResultCode?: string } }) => {
        const unclaimedOnly = 'alimtalkAttemptedAt' in where && where.alimtalkAttemptedAt === null;
        const hit =
          where.id === notification.id &&
          where.recipientUserId === notification.recipientUserId &&
          (!unclaimedOnly || notification.alimtalkAttemptedAt === null);
        if (!hit) return { count: 0 };
        notification.alimtalkAttemptedAt = data.alimtalkAttemptedAt;
        if (data.alimtalkResultCode !== undefined) notification.alimtalkResultCode = data.alimtalkResultCode;
        return { count: 1 };
      }),
      update: jest.fn(async ({ data }: { data: { alimtalkResultCode: string } }) => {
        notification.alimtalkResultCode = data.alimtalkResultCode;
        return notification;
      }),
    },
  };
  return { prisma, notification };
}

const dayBefore: AlimtalkRequest = {
  template: 'day_before',
  prefField: 'teamMatchEnabled',
  match: 'FC 한강 vs 마포 유나이티드',
  when: '12/20 (일) 19:00',
  place: '망원 유수지 풋살장',
};

function input(overrides: Partial<AlimtalkFallbackInput> = {}): AlimtalkFallbackInput {
  return { userId: 'user-1', notificationId: 'n-1', linkPath: '/team-matches/tm-1', pushDelivered: 0, request: dayBefore, now: DAYTIME, ...overrides };
}

function okResponse() {
  return { ok: true, status: 200, json: async () => ({ statusCode: '2000', messageId: 'M1', to: '01012345678' }) };
}

describe('AlimtalkService — 푸시가 닿지 않은 회원에게만 알림톡', () => {
  const OLD_ENV = process.env;
  const OLD_FETCH = global.fetch;
  let fetchMock: jest.Mock;
  const logger = { warn: jest.fn() };

  beforeEach(() => {
    process.env = { ...OLD_ENV, ...ENV };
    fetchMock = jest.fn().mockResolvedValue(okResponse());
    global.fetch = fetchMock as unknown as typeof fetch;
    logger.warn.mockClear();
  });

  afterAll(() => {
    process.env = OLD_ENV;
    global.fetch = OLD_FETCH;
  });

  function service(row: UserRow | null = user()) {
    const db = database(row);
    const instance = new AlimtalkService(db.prisma as unknown as PrismaService, new SolapiAlimtalkSender(), logger as unknown as PinoLogger);
    return { instance, ...db };
  }

  it('푸시가 0건이면 보내고, 1건 이상 닿았으면 보내지 않는다', async () => {
    const missed = service();
    expect(await missed.instance.sendIfPushMissed(input({ pushDelivered: 0 }))).toBe('sent');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(missed.notification.alimtalkResultCode).toBe('200:2000');

    fetchMock.mockClear();
    const reached = service();
    expect(await reached.instance.sendIfPushMissed(input({ pushDelivered: 1 }))).toBe('push_delivered');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(reached.notification.alimtalkAttemptedAt).toBeNull();
  });

  it('솔라피 요청은 문자 대체 없이(disableSms) 그 갈래의 템플릿 id·발신 프로필과 심사본 변수로 간다', async () => {
    await service().instance.sendIfPushMissed(input());

    const [url, init] = fetchMock.mock.calls[0] as [string, { headers: Record<string, string>; body: string }];
    expect(url).toBe('https://api.solapi.com/messages/v4/send');
    expect(init.headers.Authorization).toMatch(/^HMAC-SHA256 apiKey=key-1, date=.+, salt=[0-9a-f]{64}, signature=[0-9a-f]{64}$/);
    expect(JSON.parse(init.body)).toEqual({
      message: {
        to: '01012345678',
        from: '0212345678',
        kakaoOptions: {
          pfId: 'KA01PF-teameet',
          templateId: 'KA01TP-day-before',
          disableSms: true,
          variables: {
            '#{이름}': '한강러너',
            '#{경기명}': 'FC 한강 vs 마포 유나이티드',
            '#{일시}': '12/20 (일) 19:00',
            '#{장소}': '망원 유수지 풋살장',
            '#{링크}': 'team-matches/tm-1',
          },
        },
      },
    });
  });

  it('일정 확정·변경 갈래는 일정 템플릿 id 와 상태·대회명 변수를 쓰고, 장소가 없으면 "미정"이다', async () => {
    const request: AlimtalkRequest = {
      template: 'fixture_schedule',
      prefField: 'teamMatchEnabled',
      changed: true,
      competition: '퀸즈컵',
      match: '마포 FC vs 합정 유나이티드 외 1경기',
      when: '12/7 (월) 19:00',
      place: null,
    };
    await service().instance.sendIfPushMissed(input({ request, linkPath: '/tournaments/comp-1/matches/f1' }));

    const { kakaoOptions } = JSON.parse((fetchMock.mock.calls[0] as [string, { body: string }])[1].body).message;
    expect(kakaoOptions.templateId).toBe('KA01TP-schedule');
    expect(kakaoOptions.disableSms).toBe(true);
    expect(kakaoOptions.variables).toEqual({
      '#{이름}': '한강러너',
      '#{상태}': '바뀌었어요',
      '#{대회명}': '퀸즈컵',
      '#{경기명}': '마포 FC vs 합정 유나이티드 외 1경기',
      '#{일시}': '12/7 (월) 19:00',
      '#{장소}': '미정',
      '#{링크}': 'tournaments/comp-1/matches/f1',
    });

    fetchMock.mockClear();
    await service().instance.sendIfPushMissed(input({ request: { ...request, changed: false } }));
    expect(JSON.parse((fetchMock.mock.calls[0] as [string, { body: string }])[1].body).message.kakaoOptions.variables['#{상태}']).toBe('확정됐어요');
  });

  it.each<[string, UserRow | null]>([
    ['번호 인증이 없으면', user({ phoneVerifiedAt: null })],
    ['번호가 없으면', user({ phone: null })],
    ['그 알림 종류(경기·대회)를 꺼 두었으면', user({ notificationPreference: { matchEnabled: true, teamMatchEnabled: false } })],
    ['정지된 회원이면', user({ accountStatus: 'suspended' })],
    ['탈퇴 대기 회원이면', user({ accountStatus: 'withdrawal_pending' })],
    ['탈퇴(삭제)된 회원이면', user({ deletedAt: new Date('2026-12-01T00:00:00Z') })],
    ['회원이 없으면', null],
  ])('%s 보내지 않고 알림 행도 잡지 않는다', async (_label, row) => {
    const { instance, notification } = service(row);
    expect(await instance.sendIfPushMissed(input())).toBe('ineligible');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(notification.alimtalkAttemptedAt).toBeNull();
  });

  it('수신 설정은 그 알림의 축만 본다 — 개인 매치(매치) 알림은 경기·대회를 꺼도 매치가 켜져 있으면 간다', async () => {
    const row = user({ notificationPreference: { matchEnabled: true, teamMatchEnabled: false } });
    expect(await service(row).instance.sendIfPushMissed(input({ request: { ...dayBefore, prefField: 'matchEnabled' } }))).toBe('sent');
  });

  it.each(['SOLAPI_KAKAO_PF_ID', 'SOLAPI_KAKAO_TEMPLATE_DAY_BEFORE', 'SOLAPI_KAKAO_TEMPLATE_FIXTURE_SCHEDULE', 'SOLAPI_SENDER_NUMBER', 'SOLAPI_API_SECRET'])(
    '%s 가 비면 알림톡 전체가 꺼진다 — 회원 조회도 하지 않는다',
    async (name) => {
      delete process.env[name];
      const { instance, prisma } = service();
      expect(await instance.sendIfPushMissed(input())).toBe('disabled');
      expect(fetchMock).not.toHaveBeenCalled();
      expect(prisma.v1User.findUnique).not.toHaveBeenCalled();
    },
  );

  it('꺼진 환경이면 시작할 때 경고를 한 번 남긴다', () => {
    delete process.env.SOLAPI_KAKAO_PF_ID;
    service().instance.onModuleInit();
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('alimtalk disabled'));
  });

  it('밤 21시~아침 9시에는 보내지 않는다 — 리마인더 스캔 휴식과 같다', async () => {
    const { instance, notification } = service();
    expect(await instance.sendIfPushMissed(input({ now: NIGHT }))).toBe('quiet_hours');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(notification.alimtalkAttemptedAt).toBeNull();
  });

  it('같은 알림 행을 다시 처리해도(워커 재시도) 한 번만 보낸다', async () => {
    const { instance } = service();
    expect(await instance.sendIfPushMissed(input())).toBe('sent');
    expect(await instance.sendIfPushMissed(input())).toBe('already_claimed');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('동시에 두 번 처리해도 조건부 update 를 이긴 쪽만 보낸다', async () => {
    const { instance } = service();
    const outcomes = await Promise.all([instance.sendIfPushMissed(input()), instance.sendIfPushMissed(input())]);
    expect(outcomes.sort()).toEqual(['already_claimed', 'sent']);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('솔라피가 거절하면 결과 코드만 남기고 던지지 않는다 — 번호·본문은 로그에 없다', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 400, json: async () => ({ errorCode: 'ValidationError', errorMessage: '010-1234-5678 템플릿 불일치' }) });
    const { instance, notification } = service();

    expect(await instance.sendIfPushMissed(input())).toBe('failed');
    expect(notification.alimtalkResultCode).toBe('400:ValidationError');
    const logged = JSON.stringify(logger.warn.mock.calls);
    expect(logged).not.toContain('5678');
    expect(logged).not.toContain('FC 한강');
  });

  it('네트워크가 끊겨도 던지지 않고 코드로 남긴다', async () => {
    fetchMock.mockRejectedValue(new Error('socket hang up'));
    const { instance, notification } = service();
    expect(await instance.sendIfPushMissed(input())).toBe('failed');
    expect(notification.alimtalkResultCode).toBe('NETWORK');
  });

  it('DB 오류가 나도 던지지 않는다 — 알림과 잡은 그대로 성공한다', async () => {
    const { instance, prisma } = service();
    prisma.v1User.findUnique.mockRejectedValue(new Error('connection reset'));
    await expect(instance.sendIfPushMissed(input())).resolves.toBe('failed');
    expect(logger.warn).toHaveBeenCalled();
  });

  it('딥링크가 없는 알림은 버튼을 채울 수 없어 보내지 않는다', async () => {
    expect(await service().instance.sendIfPushMissed(input({ linkPath: undefined }))).toBe('no_link');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('AlimtalkService — 수신자 허용 목록(alpha 안전장치)', () => {
  const OLD_ENV = process.env;
  const OLD_FETCH = global.fetch;
  let fetchMock: jest.Mock;
  const logger = { warn: jest.fn() };

  beforeEach(() => {
    process.env = { ...OLD_ENV, ...ENV };
    delete process.env.ALIMTALK_RECIPIENT_ALLOWLIST;
    delete process.env.ALIMTALK_REQUIRE_ALLOWLIST;
    fetchMock = jest.fn().mockResolvedValue(okResponse());
    global.fetch = fetchMock as unknown as typeof fetch;
    logger.warn.mockClear();
  });

  afterAll(() => {
    process.env = OLD_ENV;
    global.fetch = OLD_FETCH;
  });

  function service(row: UserRow | null = user()) {
    const db = database(row);
    const instance = new AlimtalkService(db.prisma as unknown as PrismaService, new SolapiAlimtalkSender(), logger as unknown as PinoLogger);
    return { instance, ...db };
  }

  it('목록이 있으면 목록 안 번호에는 보내고, 밖 번호에는 보내지 않고 「허용 목록 밖」 코드만 남긴다', async () => {
    process.env.ALIMTALK_RECIPIENT_ALLOWLIST = '010-0000-0001, 010-1234-5678';

    const inside = service(user({ phone: '01012345678' }));
    expect(await inside.instance.sendIfPushMissed(input())).toBe('sent');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(inside.notification.alimtalkResultCode).toBe('200:2000');

    fetchMock.mockClear();
    const outside = service(user({ phone: '01099998888' }));
    expect(await outside.instance.sendIfPushMissed(input())).toBe('not_allowlisted');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(outside.notification.alimtalkResultCode).toBe('NOT_ALLOWLISTED');
    expect(outside.notification.alimtalkAttemptedAt).toEqual(DAYTIME);
  });

  it('허용 목록 밖으로 막힌 알림을 다시 처리해도 같은 행을 다시 판정하지 않는다', async () => {
    process.env.ALIMTALK_RECIPIENT_ALLOWLIST = '01000000001';
    const { instance, prisma } = service(user({ phone: '01099998888' }));

    expect(await instance.sendIfPushMissed(input())).toBe('not_allowlisted');
    expect(await instance.sendIfPushMissed(input())).toBe('already_claimed');
    expect(prisma.v1Notification.updateMany).toHaveBeenCalledTimes(2);
    expect(prisma.v1Notification.update).not.toHaveBeenCalled();
  });

  it('번호 인증이 없는 회원은 목록과 무관하게 먼저 걸러진다 — 허용 목록 코드를 남기지 않는다', async () => {
    process.env.ALIMTALK_RECIPIENT_ALLOWLIST = '01000000001';
    const { instance, notification } = service(user({ phone: '01099998888', phoneVerifiedAt: null }));
    expect(await instance.sendIfPushMissed(input())).toBe('ineligible');
    expect(notification.alimtalkResultCode).toBeNull();
  });

  it('값이 있으나 읽을 번호가 하나도 없으면 아무에게도 보내지 않는다 — 오타가 전체 발송으로 열리지 않는다', async () => {
    process.env.ALIMTALK_RECIPIENT_ALLOWLIST = ' , abc ,';
    const { instance, notification } = service(user({ phone: '01012345678' }));
    expect(await instance.sendIfPushMissed(input())).toBe('not_allowlisted');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(notification.alimtalkResultCode).toBe('NOT_ALLOWLISTED');
  });

  it('alpha 강제(ALIMTALK_REQUIRE_ALLOWLIST=true)에 목록이 비어 있으면 0건이다 — 회원 조회도 하지 않는다', async () => {
    process.env.ALIMTALK_REQUIRE_ALLOWLIST = 'true';
    for (const empty of [undefined, '', '   ']) {
      if (empty === undefined) delete process.env.ALIMTALK_RECIPIENT_ALLOWLIST;
      else process.env.ALIMTALK_RECIPIENT_ALLOWLIST = empty;
      const { instance, prisma, notification } = service();
      expect(await instance.sendIfPushMissed(input())).toBe('disabled');
      expect(fetchMock).not.toHaveBeenCalled();
      expect(prisma.v1User.findUnique).not.toHaveBeenCalled();
      expect(notification.alimtalkAttemptedAt).toBeNull();
    }
  });

  it('alpha 강제에 목록이 있으면 목록 안 번호에만 보낸다', async () => {
    process.env.ALIMTALK_REQUIRE_ALLOWLIST = 'true';
    process.env.ALIMTALK_RECIPIENT_ALLOWLIST = '01012345678';

    expect(await service(user({ phone: '010-1234-5678' })).instance.sendIfPushMissed(input())).toBe('sent');
    expect(await service(user({ phone: '010-4321-8765' })).instance.sendIfPushMissed(input())).toBe('not_allowlisted');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('운영 설정(강제 없음·목록 없음)이면 기존 동작 그대로 — 어떤 번호든 보낸다', async () => {
    expect(await service(user({ phone: '01099998888' })).instance.sendIfPushMissed(input())).toBe('sent');
    expect(await service(user({ phone: '01011112222' })).instance.sendIfPushMissed(input())).toBe('sent');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('강제가 아닌 값("false")이면 목록이 비어도 꺼지지 않는다 — 켜는 값은 정확히 "true" 하나다', async () => {
    process.env.ALIMTALK_REQUIRE_ALLOWLIST = 'false';
    expect(await service().instance.sendIfPushMissed(input())).toBe('sent');
  });

  it('강제인데 목록이 비어 꺼진 환경이면 그 사유로 시작 경고를 남긴다', () => {
    process.env.ALIMTALK_REQUIRE_ALLOWLIST = 'true';
    service().instance.onModuleInit();
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('ALIMTALK_RECIPIENT_ALLOWLIST'));
  });

  it('SOLAPI 설정이 빠진 경우의 시작 경고는 그대로다', () => {
    delete process.env.SOLAPI_KAKAO_PF_ID;
    service().instance.onModuleInit();
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('SOLAPI_KAKAO_*'));
  });
});
