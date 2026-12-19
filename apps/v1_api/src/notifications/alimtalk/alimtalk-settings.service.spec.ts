import type { PrismaService } from '../../prisma/prisma.service';
import { AlimtalkSettingsService } from './alimtalk-settings.service';
import { SolapiAlimtalkSender } from './solapi-alimtalk-sender';

const ENV = {
  SOLAPI_API_KEY: 'key-1',
  SOLAPI_API_SECRET: 'secret-1',
  SOLAPI_SENDER_NUMBER: '0212345678',
  SOLAPI_KAKAO_PF_ID: 'KA01PF-teameet',
  SOLAPI_KAKAO_TEMPLATE_DAY_BEFORE: 'KA01TP-day-before',
  SOLAPI_KAKAO_TEMPLATE_FIXTURE_SCHEDULE: 'KA01TP-schedule',
  V1_PUSH_ENVIRONMENT: 'alpha',
};

interface UserRow {
  phone: string | null;
  phoneVerifiedAt: Date | null;
  accountStatus: string;
  deletedAt: Date | null;
}

interface Rows {
  user?: UserRow | null;
  subscriptions?: Array<{ userId: string }>;
  devices?: Array<{ userId: string; environment: string; revokedAt: Date | null }>;
}

function verifiedUser(overrides: Partial<UserRow> = {}): UserRow {
  return { phone: '01012345678', phoneVerifiedAt: new Date('2026-11-01T00:00:00Z'), accountStatus: 'active', deletedAt: null, ...overrides };
}

/** Rows are filtered by the same `where` the service sends, so a dropped userId/environment/revokedAt condition shows up as a wrong answer. */
function database(rows: Rows) {
  const user = rows.user === undefined ? verifiedUser() : rows.user;
  return {
    v1User: { findUnique: jest.fn(async () => user) },
    v1PushSubscription: {
      findFirst: jest.fn(async ({ where }: { where: { userId: string } }) =>
        (rows.subscriptions ?? []).find((row) => row.userId === where.userId) ?? null),
    },
    v1PushDevice: {
      findFirst: jest.fn(async ({ where }: { where: { userId: string; environment: string; revokedAt: null } }) =>
        (rows.devices ?? []).find(
          (row) => row.userId === where.userId && row.environment === where.environment && row.revokedAt === where.revokedAt,
        ) ?? null),
    },
  };
}

describe('AlimtalkSettingsService — 알림 설정 화면에 주는 알림톡 상태', () => {
  const OLD_ENV = process.env;

  beforeEach(() => {
    process.env = { ...OLD_ENV, ...ENV };
    delete process.env.ALIMTALK_RECIPIENT_ALLOWLIST;
    delete process.env.ALIMTALK_REQUIRE_ALLOWLIST;
  });

  afterAll(() => {
    process.env = OLD_ENV;
  });

  function service(rows: Rows = {}) {
    const prisma = database(rows);
    return { instance: new AlimtalkSettingsService(prisma as unknown as PrismaService, new SolapiAlimtalkSender()), prisma };
  }

  it('켜져 있고 번호가 인증됐고 푸시 수단이 없으면 번호를 가려 알려준다', async () => {
    const { instance } = service();
    await expect(instance.forUser('user-1')).resolves.toEqual({ available: true, maskedPhone: '010-****-5678', hasPushDevice: false });
  });

  it('알림톡 설정(SOLAPI_KAKAO_*)이 없으면 꺼진 값만 돌려주고 DB 는 건드리지 않는다', async () => {
    delete process.env.SOLAPI_KAKAO_PF_ID;
    const { instance, prisma } = service({ subscriptions: [{ userId: 'user-1' }] });
    await expect(instance.forUser('user-1')).resolves.toEqual({ available: false, maskedPhone: null, hasPushDevice: false });
    expect(prisma.v1User.findUnique).not.toHaveBeenCalled();
    expect(prisma.v1PushSubscription.findFirst).not.toHaveBeenCalled();
  });

  it('번호 인증이 없으면 가린 번호를 주지 않는다 — 번호가 저장돼 있어도 마찬가지다', async () => {
    const { instance } = service({ user: verifiedUser({ phoneVerifiedAt: null }) });
    await expect(instance.forUser('user-1')).resolves.toMatchObject({ available: true, maskedPhone: null });
    const none = service({ user: verifiedUser({ phone: null }) });
    await expect(none.instance.forUser('user-1')).resolves.toMatchObject({ maskedPhone: null });
  });

  it.each<[string, Partial<UserRow>]>([
    ['정지된 회원', { accountStatus: 'suspended' }],
    ['탈퇴 대기 회원', { accountStatus: 'withdrawal_pending' }],
    ['삭제된 회원', { deletedAt: new Date('2026-12-01T00:00:00Z') }],
  ])('%s 에게는 알림톡이 가지 않으므로 번호를 보여 주지 않는다', async (_label, overrides) => {
    const { instance } = service({ user: verifiedUser(overrides) });
    await expect(instance.forUser('user-1')).resolves.toMatchObject({ maskedPhone: null });
  });

  it('웹 구독이 하나라도 있으면 푸시 수단이 있다고 답하고, 다른 회원의 구독은 세지 않는다', async () => {
    const own = service({ subscriptions: [{ userId: 'user-1' }] });
    await expect(own.instance.forUser('user-1')).resolves.toMatchObject({ hasPushDevice: true });

    const other = service({ subscriptions: [{ userId: 'user-2' }] });
    await expect(other.instance.forUser('user-1')).resolves.toMatchObject({ hasPushDevice: false });
  });

  it('앱 기기는 이 환경의 회수되지 않은 것만 센다', async () => {
    const active = service({ devices: [{ userId: 'user-1', environment: 'alpha', revokedAt: null }] });
    await expect(active.instance.forUser('user-1')).resolves.toMatchObject({ hasPushDevice: true });

    const revoked = service({ devices: [{ userId: 'user-1', environment: 'alpha', revokedAt: new Date('2026-12-10T00:00:00Z') }] });
    await expect(revoked.instance.forUser('user-1')).resolves.toMatchObject({ hasPushDevice: false });

    const otherEnvironment = service({ devices: [{ userId: 'user-1', environment: 'production', revokedAt: null }] });
    await expect(otherEnvironment.instance.forUser('user-1')).resolves.toMatchObject({ hasPushDevice: false });
  });

  it('앱 푸시 환경(V1_PUSH_ENVIRONMENT)이 없어도 던지지 않는다 — 웹 구독만으로 답한다', async () => {
    delete process.env.V1_PUSH_ENVIRONMENT;
    const { instance, prisma } = service({
      subscriptions: [{ userId: 'user-1' }],
      devices: [{ userId: 'user-1', environment: 'alpha', revokedAt: null }],
    });
    await expect(instance.forUser('user-1')).resolves.toMatchObject({ hasPushDevice: true });
    expect(prisma.v1PushDevice.findFirst).not.toHaveBeenCalled();

    const none = service({ devices: [{ userId: 'user-1', environment: 'alpha', revokedAt: null }] });
    await expect(none.instance.forUser('user-1')).resolves.toMatchObject({ hasPushDevice: false });
  });

  it('허용 목록이 있으면 목록 안 번호만 켜진 것으로 답한다 — 안 가는 번호에 안내를 약속하지 않는다', async () => {
    process.env.ALIMTALK_RECIPIENT_ALLOWLIST = '010-1234-5678';
    const inside = service();
    await expect(inside.instance.forUser('user-1')).resolves.toMatchObject({ available: true, maskedPhone: '010-****-5678' });

    const outside = service({ user: verifiedUser({ phone: '01099998888' }) });
    await expect(outside.instance.forUser('user-1')).resolves.toMatchObject({ available: false });
  });

  it('alpha 강제에 목록이 비어 있으면 모두에게 꺼진 것으로 답한다', async () => {
    process.env.ALIMTALK_REQUIRE_ALLOWLIST = 'true';
    const { instance } = service();
    await expect(instance.forUser('user-1')).resolves.toEqual({ available: false, maskedPhone: null, hasPushDevice: false });
  });

  it('운영 설정(강제 없음·목록 없음)이면 어떤 번호든 켜진 것으로 답한다', async () => {
    const { instance } = service({ user: verifiedUser({ phone: '01077776666' }) });
    await expect(instance.forUser('user-1')).resolves.toMatchObject({ available: true, maskedPhone: '010-****-6666' });
  });
});
