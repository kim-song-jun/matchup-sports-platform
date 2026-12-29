import { ForbiddenException, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ACTIVITY_RELATION_COUNTS } from '../auth/empty-signup-account';
import { issueEmailLinkToken } from '../auth/email-link-token';
import { LIVE_COMPETITION_TEAM_MATCH_WHERE, PUBLIC_COMPETITION_TEAM_MATCH_WHERE } from '../common/competition/competition-visibility';
import { PrismaService } from '../prisma/prisma.service';
import { issuePhoneProofToken } from '../verification/phone-proof-token';
import { issueEmailChangeToken } from './email-change-token';
import { ProfileService } from './profile.service';
import type { NotificationsService } from '../notifications/notifications.service';
import type { RealtimeGateway } from '../realtime/realtime.gateway';

function createProfileService(
  prisma: unknown,
  realtimeGateway: Pick<RealtimeGateway, 'forceDisconnectUser'> = { forceDisconnectUser: jest.fn() },
  notifications: Pick<NotificationsService, 'createInTransaction' | 'deliverCreated'> = { createInTransaction: jest.fn(), deliverCreated: jest.fn() },
): ProfileService {
  return new ProfileService(prisma as PrismaService, realtimeGateway, notifications as NotificationsService);
}

const user = {
  id: 'user-1',
  email: 'old@teameet.test',
  accountStatus: 'active' as const,
  onboardingStatus: 'completed' as const,
};

describe('ProfileService email change proof gate', () => {
  const NEW_EMAIL = 'new@teameet.test';
  const profile = {
    displayName: '테스트 사용자',
    nickname: '테스트닉',
    profileImageUrl: null,
    birthDate: null,
    gender: 'male',
    updatedAt: new Date(),
  };

  function buildPrisma(overrides: { hasPassword?: boolean; currentEmail?: string | null } = {}) {
    const hasPassword = overrides.hasPassword ?? true;
    const prisma = {
      v1User: {
        findUnique: jest.fn().mockResolvedValue({
          email: overrides.currentEmail === undefined ? user.email : overrides.currentEmail,
          phone: '01011112222',
          authIdentities: hasPassword ? [{ provider: 'email', passwordHash: 'hash' }] : [{ provider: 'kakao', passwordHash: null }],
          profile,
        }),
        findFirst: jest.fn().mockResolvedValue(null),
        update: jest.fn().mockResolvedValue({}),
      },
      v1AuthIdentity: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      v1UserProfile: {
        findFirst: jest.fn().mockResolvedValue(null),
        upsert: jest.fn().mockResolvedValue(profile),
      },
      v1StatusChangeLog: { create: jest.fn().mockResolvedValue({}) },
      $executeRaw: jest.fn().mockResolvedValue(1),
      $transaction: jest.fn(),
    };
    prisma.$transaction.mockImplementation((callback: (tx: typeof prisma) => Promise<unknown>) => callback(prisma));
    return prisma;
  }

  /** The lookups for another account holding an address (the phone and nickname lookups share `findFirst` but have no `OR`). */
  const holderLookups = (prisma: ReturnType<typeof buildPrisma>) =>
    prisma.v1User.findFirst.mock.calls.filter(([args]: [{ where: { OR?: unknown } }]) => args.where.OR !== undefined);

  function buildNotifications() {
    const created = { id: 'notification-1', targetType: 'system', targetId: null, title: '계정 이메일이 바뀌었어요', body: null, deepLink: '/my/settings' };
    return {
      created,
      service: { createInTransaction: jest.fn().mockResolvedValue(created), deliverCreated: jest.fn() },
    };
  }

  function payload(overrides: Record<string, unknown> = {}) {
    return {
      displayName: profile.displayName,
      nickname: profile.nickname,
      email: NEW_EMAIL,
      // 번호는 그대로 둔다 — 번호 변경은 본인인증 증명을 요구하므로 별도 describe 에서 다룬다.
      phone: '01011112222',
      profileImageUrl: null,
      birthDate: null,
      gender: 'male' as const,
      ...overrides,
    };
  }

  const originalSecret = process.env.V1_SESSION_SECRET;
  beforeEach(() => {
    process.env.V1_SESSION_SECRET = 'test-proof-secret';
  });
  afterEach(() => {
    if (originalSecret === undefined) delete process.env.V1_SESSION_SECRET;
    else process.env.V1_SESSION_SECRET = originalSecret;
  });

  it('marks the new address verified, moves the password login key and tells the owner', async () => {
    const prisma = buildPrisma();
    const notifications = buildNotifications();
    const service = createProfileService(prisma, undefined, notifications.service);

    const saved = await service.updateMe(user, payload({ emailChangeToken: issueEmailChangeToken(user.id, NEW_EMAIL) }));

    // The web patches its cached account email from this response, so it must carry the address that was stored.
    expect(saved).toMatchObject({ email: NEW_EMAIL, phone: '01011112222' });
    expect(prisma.v1User.update).toHaveBeenCalledWith({
      where: { id: user.id },
      data: { email: NEW_EMAIL, phone: '01011112222', emailVerifiedAt: expect.any(Date) },
    });
    expect(prisma.v1AuthIdentity.updateMany).toHaveBeenCalledWith({
      where: { userId: user.id, provider: 'email', status: 'active' },
      data: { email: NEW_EMAIL, providerUserKey: NEW_EMAIL },
    });
    expect(prisma.v1StatusChangeLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ targetType: 'user', targetId: user.id, actorUserId: user.id, reason: 'email_changed' }),
    });
    // The notice names the address masked, is created with the change and pushed only after it commits.
    expect(notifications.service.createInTransaction).toHaveBeenCalledWith(prisma, user.id, 'email_changed', { vars: { name: 'ne***@teameet.test' } });
    expect(notifications.service.deliverCreated).toHaveBeenCalledWith(user.id, 'email_changed', notifications.created);
  });

  it('leaves a social account without an email login key and still verifies its new contact address', async () => {
    const prisma = buildPrisma({ hasPassword: false, currentEmail: null });
    const service = createProfileService(prisma);

    await service.updateMe(user, payload({ emailChangeToken: issueEmailChangeToken(user.id, NEW_EMAIL) }));

    expect(prisma.v1User.update).toHaveBeenCalledWith({
      where: { id: user.id },
      data: expect.objectContaining({ email: NEW_EMAIL, emailVerifiedAt: expect.any(Date) }),
    });
    expect(prisma.v1AuthIdentity.updateMany).not.toHaveBeenCalled();
  });

  it('refuses a change with no token and saves nothing', async () => {
    const prisma = buildPrisma();
    const notifications = buildNotifications();
    const service = createProfileService(prisma, undefined, notifications.service);

    await expect(service.updateMe(user, payload())).rejects.toMatchObject({ response: { code: 'EMAIL_CHANGE_PROOF_REQUIRED' }, status: 400 });

    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.v1User.update).not.toHaveBeenCalled();
    expect(notifications.service.createInTransaction).not.toHaveBeenCalled();
  });

  it('refuses a token minted for another address, another account, the email login link or after it expired', async () => {
    const prisma = buildPrisma();
    const service = createProfileService(prisma);
    const tokens = {
      otherAddress: issueEmailChangeToken(user.id, 'someone-else@teameet.test'),
      otherAccount: issueEmailChangeToken('user-2', NEW_EMAIL),
      loginLink: issueEmailLinkToken(user.id, NEW_EMAIL),
      expired: issueEmailChangeToken(user.id, NEW_EMAIL, Date.now() - 11 * 60_000),
      garbage: 'not-a-token',
    };

    for (const [name, emailChangeToken] of Object.entries(tokens)) {
      await expect(service.updateMe(user, payload({ emailChangeToken }))).rejects.toMatchObject({
        response: { code: 'EMAIL_CHANGE_PROOF_REQUIRED' },
        status: 400,
      });
      expect({ name, saved: prisma.v1User.update.mock.calls.length }).toEqual({ name, saved: 0 });
    }
  });

  it('asks for the proof before it says whether the address is taken', async () => {
    const prisma = buildPrisma();
    prisma.v1User.findFirst.mockResolvedValue({ id: 'someone-else' });
    const service = createProfileService(prisma);

    await expect(service.updateMe(user, payload())).rejects.toMatchObject({ response: { code: 'EMAIL_CHANGE_PROOF_REQUIRED' } });

    expect(holderLookups(prisma)).toHaveLength(0);
  });

  it('answers EMAIL_CONFLICT when another account holds the address, even with a valid token', async () => {
    const prisma = buildPrisma();
    prisma.v1User.findFirst.mockResolvedValue({ id: 'someone-else' });
    const service = createProfileService(prisma);

    await expect(service.updateMe(user, payload({ emailChangeToken: issueEmailChangeToken(user.id, NEW_EMAIL) }))).rejects.toMatchObject({
      response: { code: 'EMAIL_CONFLICT' },
      status: 409,
    });
    expect(prisma.v1User.update).not.toHaveBeenCalled();
  });

  it('re-checks the address inside the transaction, where the address lock is held', async () => {
    const prisma = buildPrisma();
    // Free when first asked, taken by the time the transaction looks again.
    let holderLookupCount = 0;
    prisma.v1User.findFirst.mockImplementation(({ where }: { where: { OR?: unknown } }) =>
      Promise.resolve(where.OR !== undefined && ++holderLookupCount === 2 ? { id: 'someone-else' } : null),
    );
    const notifications = buildNotifications();
    const service = createProfileService(prisma, undefined, notifications.service);

    await expect(service.updateMe(user, payload({ emailChangeToken: issueEmailChangeToken(user.id, NEW_EMAIL) }))).rejects.toMatchObject({
      response: { code: 'EMAIL_CONFLICT' },
    });
    expect(holderLookupCount).toBe(2);
    expect(prisma.$executeRaw).toHaveBeenCalled();
    expect(prisma.v1User.update).not.toHaveBeenCalled();
    expect(notifications.service.deliverCreated).not.toHaveBeenCalled();
  });

  it('maps a unique-index violation on the address to EMAIL_CONFLICT, and leaves other violations alone', async () => {
    const violation = (target: string[]) =>
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', { code: 'P2002', clientVersion: 'test', meta: { target } });
    const emailTaken = buildPrisma();
    emailTaken.$transaction.mockRejectedValue(violation(['email']));
    const phoneTaken = buildPrisma();
    phoneTaken.$transaction.mockRejectedValue(violation(['phone']));
    const token = issueEmailChangeToken(user.id, NEW_EMAIL);

    await expect(createProfileService(emailTaken).updateMe(user, payload({ emailChangeToken: token }))).rejects.toMatchObject({
      response: { code: 'EMAIL_CONFLICT' },
    });
    await expect(createProfileService(phoneTaken).updateMe(user, payload({ emailChangeToken: token }))).rejects.toBeInstanceOf(
      Prisma.PrismaClientKnownRequestError,
    );
  });

  it('needs no token when the address is the same, however it is written', async () => {
    const prisma = buildPrisma();
    const notifications = buildNotifications();
    const service = createProfileService(prisma, undefined, notifications.service);

    const saved = await service.updateMe(user, payload({ email: ' OLD@Teameet.test ' }));

    expect(saved).toMatchObject({ email: user.email });
    expect(prisma.v1User.update).toHaveBeenCalledWith({
      where: { id: user.id },
      data: { email: user.email, phone: '01011112222' },
    });
    expect(holderLookups(prisma)).toHaveLength(0);
    expect(notifications.service.createInTransaction).not.toHaveBeenCalled();
  });

  it('treats an address stored in another letter case as the same address, so saving needs no token and keeps it verified', async () => {
    const prisma = buildPrisma({ currentEmail: 'Old@Teameet.test' });
    const notifications = buildNotifications();
    const service = createProfileService(prisma, undefined, notifications.service);

    await service.updateMe(user, payload({ email: 'old@teameet.test' }));

    expect(prisma.v1User.update).toHaveBeenCalledWith({ where: { id: user.id }, data: { email: 'old@teameet.test', phone: '01011112222' } });
    expect(notifications.service.createInTransaction).not.toHaveBeenCalled();
  });

  it('lets a social account clear its contact email without a token, leaving nothing verified', async () => {
    const prisma = buildPrisma({ hasPassword: false });
    const notifications = buildNotifications();
    const service = createProfileService(prisma, undefined, notifications.service);

    const saved = await service.updateMe(user, payload({ email: null }));

    expect(saved).toMatchObject({ email: null });
    expect(prisma.v1User.update).toHaveBeenCalledWith({
      where: { id: user.id },
      data: { email: null, phone: '01011112222', emailVerifiedAt: null },
    });
    expect(notifications.service.createInTransaction).not.toHaveBeenCalled();
  });

  it('keeps the password account email when the request leaves it out', async () => {
    const prisma = buildPrisma();
    const service = createProfileService(prisma);

    const saved = await service.updateMe(user, payload({ email: undefined }));

    // A client that left the email out learns the kept address from the response instead of guessing it.
    expect(saved).toMatchObject({ email: user.email });
    expect(prisma.v1User.update).toHaveBeenCalledWith({ where: { id: user.id }, data: { email: user.email, phone: '01011112222' } });
  });
});

describe('ProfileService settings theme preference', () => {
  function buildPrisma(overrides: {
    updateResolvedTheme?: 'light' | 'dark' | 'system';
    findUniqueResolvedTheme?: 'light' | 'dark' | 'system';
  } = {}) {
    const prisma = {
      v1User: {
        findUnique: jest.fn().mockResolvedValue({ themePreference: overrides.findUniqueResolvedTheme ?? 'light' }),
        update: jest.fn().mockResolvedValue({ themePreference: overrides.updateResolvedTheme ?? 'dark' }),
      },
      v1UserProfile: {
        findUnique: jest.fn().mockResolvedValue({ nickname: '테스트닉' }),
      },
      v1NotificationPreference: {
        upsert: jest.fn().mockResolvedValue({
          activityEnabled: true,
          marketingEnabled: false,
          updatedAt: new Date('2026-08-10T00:00:00Z'),
        }),
        findUnique: jest.fn().mockResolvedValue({
          activityEnabled: true,
          matchEnabled: true,
          teamEnabled: true,
          teamMatchEnabled: true,
          chatEnabled: true,
          noticeEnabled: true,
          marketingEnabled: false,
          updatedAt: new Date('2026-08-01T00:00:00Z'),
        }),
      },
      v1StatusChangeLog: { create: jest.fn().mockResolvedValue({}) },
      $transaction: jest.fn(),
    };
    prisma.$transaction.mockImplementation((callback: (tx: typeof prisma) => Promise<unknown>) => callback(prisma));
    return prisma;
  }

  it('persists an explicit theme choice and echoes it back without touching notifications', async () => {
    const prisma = buildPrisma({ updateResolvedTheme: 'dark' });
    const service = createProfileService(prisma as unknown as PrismaService);

    const result = await service.updateSettings(user, { theme: 'dark' });

    expect(prisma.v1User.update).toHaveBeenCalledWith({
      where: { id: user.id },
      data: { themePreference: 'dark' },
    });
    expect(prisma.v1User.findUnique).not.toHaveBeenCalled();
    expect(result.theme).toBe('dark');
  });

  // Copilot 리뷰 지적: 테마만 바꾸는 요청에서 알림설정 row에 불필요한 write(upsert)가
  // 나가면 @updatedAt만 갱신되는 무의미한 쓰기가 발생한다 — 읽기만 해야 한다.
  it('테마만 바꿀 때는 알림설정 row에 쓰지 않고 읽기만 한다', async () => {
    const prisma = buildPrisma({ updateResolvedTheme: 'dark' });
    const service = createProfileService(prisma as unknown as PrismaService);

    await service.updateSettings(user, { theme: 'dark' });

    expect(prisma.v1NotificationPreference.upsert).not.toHaveBeenCalled();
    expect(prisma.v1NotificationPreference.findUnique).toHaveBeenCalledWith({ where: { userId: user.id } });
  });

  it('leaves the stored theme untouched and echoes the current value when the request omits theme', async () => {
    const prisma = buildPrisma({ findUniqueResolvedTheme: 'system' });
    const service = createProfileService(prisma as unknown as PrismaService);

    const result = await service.updateSettings(user, { notifications: { chatEnabled: false } });

    expect(prisma.v1User.update).not.toHaveBeenCalled();
    expect(prisma.v1User.findUnique).toHaveBeenCalledWith({
      where: { id: user.id },
      select: { themePreference: true },
    });
    expect(result.theme).toBe('system');
  });


  it('persists activityEnabled so the grouped 경기·대회 setting controls tournament notifications', async () => {
    const prisma = buildPrisma();
    const service = createProfileService(prisma as unknown as PrismaService);

    await service.updateSettings(user, { notifications: { activityEnabled: false } });

    expect(prisma.v1NotificationPreference.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({ activityEnabled: false }),
        create: expect.objectContaining({ activityEnabled: false }),
      }),
    );
  });

  // Copilot 리뷰 지적: ThemeProvider가 앱 루트에서 GET /me/settings를 상시 호출하게
  // 되면서, settings()가 upsert(update:{})로 알림설정을 읽으면 요청마다 불필요한
  // UPDATE(@updatedAt 갱신 포함)가 발생한다 — GET은 순수 읽기여야 한다.
  it('settings() GET은 알림설정 row에 절대 쓰지 않는다', async () => {
    const prisma = {
      v1User: {
        findUnique: jest.fn().mockResolvedValue({
          email: user.email,
          phone: null,
          accountStatus: 'active',
          themePreference: 'dark',
          authIdentities: [{ provider: 'email', passwordHash: 'hash' }],
          profile: { nickname: '테스트닉' },
        }),
      },
      v1NotificationPreference: {
        upsert: jest.fn(),
        findUnique: jest.fn().mockResolvedValue(null),
      },
    };
    const service = createProfileService(prisma as unknown as PrismaService);

    const result = await service.settings(user);

    expect(prisma.v1NotificationPreference.upsert).not.toHaveBeenCalled();
    expect(prisma.v1NotificationPreference.findUnique).toHaveBeenCalledWith({ where: { userId: user.id } });
    expect(result.theme).toBe('dark');
    // row가 아직 없는 사용자 — 기본값(전부 켜짐, marketing만 꺼짐)이 write 없이 그대로 응답된다.
    expect(result.notifications).toMatchObject({ matchEnabled: true, marketingEnabled: false });
  });

  it.each([
    ['동의 기록 없이 켜져만 있던 옛 행', null, false],
    ['동의 기록이 있는 행', new Date('2026-12-19T05:32:00Z'), true],
  ])('settings() 는 %s 의 광고 수신을 두 필드에서 같은 값(%s → %s)으로 답한다', async (_label, consentedAt, expected) => {
    const prisma = {
      v1User: {
        findUnique: jest.fn().mockResolvedValue({
          email: user.email, phone: null, accountStatus: 'active', themePreference: 'light',
          authIdentities: [{ provider: 'email', passwordHash: 'hash' }], profile: { nickname: '테스트닉' },
        }),
      },
      v1NotificationPreference: {
        upsert: jest.fn(),
        findUnique: jest.fn().mockResolvedValue({
          activityEnabled: true, marketingEnabled: true, marketingConsentedAt: consentedAt,
          marketingConsentSource: consentedAt ? 'signup' : null, updatedAt: new Date('2026-12-19T05:32:00Z'),
        }),
      },
    };
    const result = await createProfileService(prisma as unknown as PrismaService).settings(user);

    expect(result.notifications.marketingEnabled).toBe(expected);
    expect(result.marketingConsent.marketingEnabled).toBe(expected);
  });
});

describe('ProfileService phone change proof gate', () => {
  const OLD_PHONE = '01011112222';
  const NEW_PHONE = '01033334444';

  function buildPrisma() {
    const profile = {
      displayName: '테스트 사용자',
      nickname: '테스트닉',
      profileImageUrl: null,
      birthDate: null,
      gender: 'male',
      updatedAt: new Date(),
    };
    const prisma = {
      v1User: {
        findUnique: jest.fn().mockResolvedValue({
          email: user.email,
          phone: OLD_PHONE,
          authIdentities: [{ provider: 'email', passwordHash: 'hash' }],
          profile,
        }),
        findFirst: jest.fn().mockResolvedValue(null),
        update: jest.fn().mockResolvedValue({}),
      },
      v1AuthIdentity: {
        findFirst: jest.fn().mockResolvedValue(null),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      v1UserProfile: {
        findFirst: jest.fn().mockResolvedValue(null),
        upsert: jest.fn().mockResolvedValue(profile),
      },
      v1StatusChangeLog: { create: jest.fn().mockResolvedValue({}) },
      v1TournamentPlayer: { findMany: jest.fn().mockResolvedValue([]), updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      v1ScheduleAttendance: { findMany: jest.fn().mockResolvedValue([]) },
      $executeRaw: jest.fn().mockResolvedValue(1),
      $transaction: jest.fn(),
    };
    prisma.$transaction.mockImplementation((callback: (tx: typeof prisma) => Promise<unknown>) => callback(prisma));
    return { prisma, profile };
  }

  function payload(phone: string, phoneProofToken?: string) {
    return {
      displayName: '테스트 사용자',
      nickname: '테스트닉',
      email: user.email,
      phone,
      phoneProofToken,
      profileImageUrl: null,
      birthDate: null,
      gender: 'male' as const,
    };
  }

  const originalSecret = process.env.V1_SESSION_SECRET;

  beforeEach(() => {
    process.env.V1_SESSION_SECRET = 'test-proof-secret';
    delete process.env.V1_PHONE_VERIFICATION_DISABLED;
  });

  afterEach(() => {
    if (originalSecret === undefined) delete process.env.V1_SESSION_SECRET;
    else process.env.V1_SESSION_SECRET = originalSecret;
    delete process.env.V1_PHONE_VERIFICATION_DISABLED;
  });

  it('증명 없이 번호를 바꾸려 하면 400 PHONE_NOT_VERIFIED 로 막고 아무것도 저장하지 않는다', async () => {
    const { prisma } = buildPrisma();
    const service = createProfileService(prisma as unknown as PrismaService);

    await expect(service.updateMe(user, payload(NEW_PHONE))).rejects.toMatchObject({
      response: { code: 'PHONE_NOT_VERIFIED' },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.v1User.update).not.toHaveBeenCalled();
  });

  it('다른 번호로 발급된 증명은 거부한다 (토큰 재사용 차단)', async () => {
    const { prisma } = buildPrisma();
    const service = createProfileService(prisma as unknown as PrismaService);
    const tokenForOtherPhone = issuePhoneProofToken('01099998888');

    await expect(service.updateMe(user, payload(NEW_PHONE, tokenForOtherPhone))).rejects.toMatchObject({
      response: { code: 'PHONE_NOT_VERIFIED' },
    });
    expect(prisma.v1User.update).not.toHaveBeenCalled();
  });

  it('유효한 증명이면 번호를 바꾸고 phoneVerifiedAt 을 새로 세운다 (인증 직후 미인증으로 떨어지지 않음)', async () => {
    const { prisma } = buildPrisma();
    const service = createProfileService(prisma as unknown as PrismaService);

    const saved = await service.updateMe(user, payload(NEW_PHONE, issuePhoneProofToken(NEW_PHONE)));

    expect(saved).toMatchObject({ phone: NEW_PHONE });
    expect(prisma.v1User.update).toHaveBeenCalledTimes(1);
    const data = prisma.v1User.update.mock.calls[0][0].data;
    expect(data.phone).toBe(NEW_PHONE);
    expect(data.phoneVerifiedAt).toBeInstanceOf(Date);
  });

  it('번호를 바꾸지 않는 저장은 증명 없이 통과하고 phoneVerifiedAt 을 건드리지 않는다', async () => {
    const { prisma } = buildPrisma();
    const service = createProfileService(prisma as unknown as PrismaService);

    await service.updateMe(user, payload(OLD_PHONE));

    expect(prisma.v1User.update).toHaveBeenCalledTimes(1);
    expect(prisma.v1User.update.mock.calls[0][0].data).not.toHaveProperty('phoneVerifiedAt');
  });

  it('인증 강제가 꺼진 환경(V1_PHONE_VERIFICATION_DISABLED=true)에서는 증명 없이 바꾸되 미인증으로 떨어뜨린다', async () => {
    process.env.V1_PHONE_VERIFICATION_DISABLED = 'true';
    const { prisma } = buildPrisma();
    const service = createProfileService(prisma as unknown as PrismaService);

    await service.updateMe(user, payload(NEW_PHONE));

    expect(prisma.v1User.update.mock.calls[0][0].data.phoneVerifiedAt).toBeNull();
  });
});

describe('ProfileService birth date age gate', () => {
  // Cutoff for an age-14 birthday today is 20121107.
  const NOW = new Date('2026-11-07T03:00:00Z');
  const AGE_RESTRICTED = {
    response: {
      code: 'SIGNUP_AGE_RESTRICTED',
      message: '만 14세 이상만 가입할 수 있어요. 생년월일을 확인해 주세요.',
    },
  };

  function buildPrisma(storedBirthDate: string | null) {
    const profile = {
      displayName: '테스트 사용자',
      nickname: '테스트닉',
      profileImageUrl: null,
      birthDate: storedBirthDate,
      gender: 'male',
      updatedAt: new Date(),
    };
    const prisma = {
      v1User: {
        findUnique: jest.fn().mockResolvedValue({
          email: user.email,
          phone: '01011112222',
          authIdentities: [{ provider: 'email', passwordHash: 'hash' }],
          profile,
        }),
        findFirst: jest.fn().mockResolvedValue(null),
        update: jest.fn().mockResolvedValue({}),
      },
      v1AuthIdentity: {
        findFirst: jest.fn().mockResolvedValue(null),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      v1UserProfile: {
        findFirst: jest.fn().mockResolvedValue(null),
        upsert: jest.fn().mockResolvedValue(profile),
      },
      v1StatusChangeLog: { create: jest.fn().mockResolvedValue({}) },
      v1TournamentPlayer: { findMany: jest.fn().mockResolvedValue([]), updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      v1ScheduleAttendance: { findMany: jest.fn().mockResolvedValue([]) },
      $executeRaw: jest.fn().mockResolvedValue(1),
      $transaction: jest.fn(),
    };
    prisma.$transaction.mockImplementation((callback: (tx: typeof prisma) => Promise<unknown>) => callback(prisma));
    return prisma;
  }

  function payload(birthDate: string | null | undefined) {
    return {
      displayName: '테스트 사용자',
      nickname: '테스트닉',
      email: user.email,
      phone: '01011112222',
      profileImageUrl: null,
      birthDate,
      gender: 'male' as const,
    };
  }

  beforeEach(() => {
    jest.useFakeTimers({ now: NOW });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it.each([
    ['13세가 되는 날', '20131107'],
    ['14세 생일 하루 전', '20121108'],
    ['미래 날짜', '20301231'],
  ])('성인 값에서 %s(%s)로 바꾸면 가입과 같은 코드·문구로 거절하고 아무것도 저장하지 않는다', async (_label, next) => {
    const prisma = buildPrisma('19900101');
    const service = createProfileService(prisma);

    await expect(service.updateMe(user, payload(next))).rejects.toMatchObject(AGE_RESTRICTED);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.v1User.update).not.toHaveBeenCalled();
    expect(prisma.v1UserProfile.upsert).not.toHaveBeenCalled();
  });

  it('저장된 생년월일이 없는 계정이 처음 넣는 값도 같은 기준으로 거절한다', async () => {
    const prisma = buildPrisma(null);
    const service = createProfileService(prisma);

    await expect(service.updateMe(user, payload('20131107'))).rejects.toMatchObject(AGE_RESTRICTED);
    expect(prisma.v1UserProfile.upsert).not.toHaveBeenCalled();
  });

  it('14세 생일 당일로 바꾸는 저장은 통과한다', async () => {
    const prisma = buildPrisma('19900101');
    const service = createProfileService(prisma);

    await service.updateMe(user, payload('20121107'));

    expect(prisma.v1UserProfile.upsert.mock.calls[0][0].update.birthDate).toBe('20121107');
  });

  it('이미 만 14세 미만으로 저장된 계정이 성인 생년월일로 고치는 저장은 통과한다', async () => {
    const prisma = buildPrisma('20131107');
    const service = createProfileService(prisma);

    await service.updateMe(user, payload('19900101'));

    expect(prisma.v1UserProfile.upsert.mock.calls[0][0].update.birthDate).toBe('19900101');
  });

  it.each([
    ['숫자만 저장된 값', '20131107'],
    ['하이픈이 섞인 옛 저장값', '2013-11-07'],
  ])('만 14세 미만으로 저장된 계정이 같은 날짜를 다시 보내면(%s) 변경이 아니므로 막지 않는다', async (_label, stored) => {
    const prisma = buildPrisma(stored);
    const service = createProfileService(prisma);

    await service.updateMe(user, payload('20131107'));

    expect(prisma.v1UserProfile.upsert).toHaveBeenCalledTimes(1);
  });

  it('생년월일을 보내지 않는 수정은 저장값이 만 14세 미만이어도 나이 검사를 타지 않는다', async () => {
    const prisma = buildPrisma('20131107');
    const service = createProfileService(prisma);

    await service.updateMe(user, payload(undefined));

    expect(prisma.v1UserProfile.upsert).toHaveBeenCalledTimes(1);
  });

  it('달력에 없는 날짜는 나이 거절이 아니라 기존 형식 검증 오류로 남는다', async () => {
    const prisma = buildPrisma('19900101');
    const service = createProfileService(prisma);

    await expect(service.updateMe(user, payload('20230230'))).rejects.toMatchObject({
      response: { code: 'VALIDATION_FAILED' },
    });
  });
});

describe('ProfileService activitySummary', () => {
  it('mannerScore를 V1UserReputationSummary 캐시 대신 v1PostEventReview를 매번 live로 재집계한다 (reveal 필터 적용)', async () => {
    const now = new Date('2026-08-15T12:00:00Z');
    jest.useFakeTimers().setSystemTime(now);

    try {
      // revealed: 상대(reviewer-a)가 반대 방향 리뷰를 이미 제출해서 즉시 공개됨
      const revealedReview = {
        sourceId: 'source-a',
        reviewerUserId: 'reviewer-a',
        targetUserId: user.id,
        rating: 5,
        submittedAt: now,
      };
      // hidden: 방금 제출됐고(72시간 미경과) 상대도 아직 제출 안 함 — 아직 비공개, 평균 계산에서 제외돼야 함
      const hiddenReview = {
        sourceId: 'source-b',
        reviewerUserId: 'reviewer-b',
        targetUserId: user.id,
        rating: 1,
        submittedAt: now,
      };
      const reverseReview = { sourceId: 'source-a', reviewerUserId: user.id, targetUserId: 'reviewer-a' };

      const findMany = jest
        .fn()
        .mockResolvedValueOnce([revealedReview, hiddenReview])
        .mockResolvedValueOnce([reverseReview]);

      const prisma = {
        // Task 155: publicProfile() 이 선수 카드를 함께 만든다 -- 카드 입력을 목에 두지
        // 않으면 이 스펙이 검증하는 것과 무관한 이유로 죽는다. null 은 '카드는 만들어지되
        // 아무 능력치도 열리지 않는' 최소 상태다.
        v1UserReputationSummary: { findUnique: jest.fn().mockResolvedValue(null) },
        v1UserRecordConsent: { findUnique: jest.fn().mockResolvedValue(null) },
        v1TeamMembership: { findMany: jest.fn().mockResolvedValue([{ teamId: 'team-1' }]) },
        v1PostEventReview: { findMany },
        v1MatchParticipant: {
          count: jest.fn().mockResolvedValueOnce(7).mockResolvedValueOnce(2),
        },
        v1ParticipantIdentityLinkCurrent: { findMany: jest.fn().mockResolvedValue([]) },
      };
      const service = createProfileService(prisma as never);

      const result = await service.activitySummary(user);

      // 개인 매치와 공식 팀 매치의 개인 후기는 같은 사용자 평판 모집단이다.
      // 대회 개인 후기(tournament_fixture)는 별도 tournament_* 집계이므로 포함하지 않는다.
      expect(findMany).toHaveBeenNthCalledWith(1, {
        where: { targetUserId: user.id, targetType: 'user', status: 'submitted', sourceType: { in: ['match', 'team_match'] } },
        select: {
          sourceId: true,
          reviewerUserId: true,
          targetUserId: true,
          rating: true,
          submittedAt: true,
          tags: { select: { tagCode: true, labelSnapshot: true } },
        },
      });
      expect(findMany).toHaveBeenNthCalledWith(2, {
        where: { reviewerUserId: user.id, sourceType: { in: ['match', 'team_match'] }, sourceId: { in: ['source-a', 'source-b'] }, status: 'submitted' },
        select: { sourceId: true, reviewerUserId: true, targetUserId: true },
      });
      expect(result.totals).toEqual({ activityCount: 7, teamCount: 1, mannerScore: 5 });
      expect(result.monthly).toEqual({ matchCount: 2, mannerScore: 5, winRate: null });
    } finally {
      jest.useRealTimers();
    }
  });

  it('상대가 반대 방향 리뷰를 제출하지 않았고 72시간도 경과하지 않은 리뷰는 제외한다 (전부 비공개)', async () => {
    const now = new Date('2026-08-15T12:00:00Z');
    jest.useFakeTimers().setSystemTime(now);

    try {
      const hiddenReview = {
        sourceId: 'source-c',
        reviewerUserId: 'reviewer-c',
        targetUserId: user.id,
        rating: 3,
        submittedAt: now,
      };
      const findMany = jest.fn().mockResolvedValueOnce([hiddenReview]).mockResolvedValueOnce([]);
      const prisma = {
        // Task 155: publicProfile() 이 선수 카드를 함께 만든다 -- 카드 입력을 목에 두지
        // 않으면 이 스펙이 검증하는 것과 무관한 이유로 죽는다. null 은 '카드는 만들어지되
        // 아무 능력치도 열리지 않는' 최소 상태다.
        v1UserReputationSummary: { findUnique: jest.fn().mockResolvedValue(null) },
        v1UserRecordConsent: { findUnique: jest.fn().mockResolvedValue(null) },
        v1TeamMembership: { findMany: jest.fn().mockResolvedValue([]) },
        v1PostEventReview: { findMany },
        v1MatchParticipant: { count: jest.fn().mockResolvedValue(0) },
        v1ParticipantIdentityLinkCurrent: { findMany: jest.fn().mockResolvedValue([]) },
      };
      const service = createProfileService(prisma as never);

      const result = await service.activitySummary(user);

      expect(result.totals.mannerScore).toBeNull();
      expect(result.monthly.mannerScore).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });

  it('72시간이 경과했지만 그 이후 새 리뷰 이벤트가 전혀 없었던 리뷰도 캐시 갱신 트리거 없이 매 요청마다 포함된다', async () => {
    // 이번 수정의 핵심 시나리오: 캐시(V1UserReputationSummary)는 submitPersonalReview/submitTeamReview
    // 안에서만 갱신되므로, 리뷰 R 하나를 받은 뒤 새 리뷰가 전혀 없으면 R이 72시간 경과로 reveal 가능해져도
    // 캐시는 영원히 갱신 안 될 수 있다. 이 메서드는 캐시를 읽지 않고 매번 live로 재계산하므로 정상 반영돼야 한다.
    const submittedAt = new Date('2026-08-01T00:00:00Z');
    const now = new Date('2026-08-15T12:00:00Z'); // submittedAt으로부터 72시간 훨씬 이상 경과
    jest.useFakeTimers().setSystemTime(now);

    try {
      const staleRevealedReview = {
        sourceId: 'source-stale',
        reviewerUserId: 'reviewer-stale',
        targetUserId: user.id,
        rating: 4,
        submittedAt,
      };
      // reverse 조회 결과는 비어있음 — 상대가 끝까지 반대 방향 리뷰를 제출하지 않았지만, 시간 경과만으로 공개됨
      const findMany = jest.fn().mockResolvedValueOnce([staleRevealedReview]).mockResolvedValueOnce([]);
      const prisma = {
        // Task 155: publicProfile() 이 선수 카드를 함께 만든다 -- 카드 입력을 목에 두지
        // 않으면 이 스펙이 검증하는 것과 무관한 이유로 죽는다. null 은 '카드는 만들어지되
        // 아무 능력치도 열리지 않는' 최소 상태다.
        v1UserReputationSummary: { findUnique: jest.fn().mockResolvedValue(null) },
        v1UserRecordConsent: { findUnique: jest.fn().mockResolvedValue(null) },
        v1TeamMembership: { findMany: jest.fn().mockResolvedValue([]) },
        v1PostEventReview: { findMany },
        v1MatchParticipant: { count: jest.fn().mockResolvedValue(0) },
        v1ParticipantIdentityLinkCurrent: { findMany: jest.fn().mockResolvedValue([]) },
      };
      const service = createProfileService(prisma as never);

      const result = await service.activitySummary(user);

      expect(result.totals.mannerScore).toBe(4);
      expect(result.monthly.mannerScore).toBe(4);
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('ProfileService tournament appearance aggregation', () => {
  const now = new Date('2026-08-15T12:00:00Z');
  const monthStart = new Date('2026-08-01T00:00:00Z');

  // countTournamentAppearances()가 읽는 shape을 그대로 흉내낸다: participantId로 연결된
  // V1GameResultParticipant 행 각각이 하나의 resultRevision(+game)에 속한다.
  function gameResultRow(config: {
    gameId: string;
    revisionId: string;
    currentOfficialRevisionId: string | null;
    officialAt: Date | null;
    tournamentId?: string | null;
    canonicalTournamentId?: string | null;
    canonicalLeagueId?: string | null;
    canonicalKind?: 'regular_tournament' | 'regular_league' | null;
    legacy?: boolean;
  }) {
    const sourceType = config.legacy === true ? 'TOURNAMENT_FIXTURE' : 'TEAM_MATCH';
    const canonicalTournamentId = config.canonicalTournamentId === undefined
      ? `${config.gameId}-tournament`
      : config.canonicalTournamentId;
    const tournamentId = config.tournamentId === undefined ? `${config.gameId}-tournament` : config.tournamentId;
    return {
      resultRevision: {
        id: config.revisionId,
        gameId: config.gameId,
        officialAt: config.officialAt,
        game: {
          currentOfficialRevisionId: config.currentOfficialRevisionId,
          sourceType,
          teamMatch: config.legacy === true
            ? undefined
            : {
                id: `${config.gameId}-team-match`,
                leagueId: config.canonicalLeagueId ?? null,
                tournamentId: canonicalTournamentId,
                tournament: canonicalTournamentId === null
                  ? null
                  : { kind: config.canonicalKind ?? 'regular_tournament' },
                tournamentDetails: canonicalTournamentId === null
                  ? null
                  : {
                      teamMatchId: `${config.gameId}-team-match`,
                      tournamentId: canonicalTournamentId,
                    },
              },
          tournamentFixture: config.legacy === true && tournamentId !== null ? { tournamentId } : undefined,
        },
      },
    };
  }

  it('activitySummary(): 신원 연결이 없으면 대회 출전 쿼리를 건너뛰고 레거시 매치 수만 반환한다', async () => {
    jest.useFakeTimers().setSystemTime(now);
    try {
      const gameResultParticipantFindMany = jest.fn();
      const prisma = {
        // Task 155: publicProfile() 이 선수 카드를 함께 만든다 -- 카드 입력을 목에 두지
        // 않으면 이 스펙이 검증하는 것과 무관한 이유로 죽는다. null 은 '카드는 만들어지되
        // 아무 능력치도 열리지 않는' 최소 상태다.
        v1UserReputationSummary: { findUnique: jest.fn().mockResolvedValue(null) },
        v1UserRecordConsent: { findUnique: jest.fn().mockResolvedValue(null) },
        v1TeamMembership: { findMany: jest.fn().mockResolvedValue([]) },
        v1PostEventReview: { findMany: jest.fn().mockResolvedValue([]) },
        v1MatchParticipant: { count: jest.fn().mockResolvedValueOnce(3).mockResolvedValueOnce(1) },
        v1ParticipantIdentityLinkCurrent: { findMany: jest.fn().mockResolvedValue([]) },
        v1GameResultParticipant: { findMany: gameResultParticipantFindMany },
      };
      const service = createProfileService(prisma as never);

      const result = await service.activitySummary(user);

      expect(gameResultParticipantFindMany).not.toHaveBeenCalled();
      expect(result.totals.activityCount).toBe(3);
      expect(result.monthly.matchCount).toBe(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('activitySummary(): 현재 공식 리비전 + officialAt 있는 대회 출전만 세어 레거시 매치 수에 더한다', async () => {
    jest.useFakeTimers().setSystemTime(now);
    try {
      const rows = [
        // 현재 공식 리비전 + 이번 달 → total, monthly 모두 카운트
        gameResultRow({
        gameId: 'game-1',
          revisionId: 'revision-1-current',
          currentOfficialRevisionId: 'revision-1-current',
          officialAt: new Date('2026-08-10T00:00:00Z'),
        }),
        // 정정으로 superseded된(구) 리비전 — game.currentOfficialRevisionId가 다른 값을 가리키므로 제외
        gameResultRow({
          gameId: 'game-2',
          revisionId: 'revision-2-old',
          currentOfficialRevisionId: 'revision-2-new',
          officialAt: new Date('2026-08-11T00:00:00Z'),
        }),
        // officialAt이 아직 없는(미확정) 리비전 — 제외
        gameResultRow({
          gameId: 'game-3',
          revisionId: 'revision-3-current',
          currentOfficialRevisionId: 'revision-3-current',
          officialAt: null,
        }),
        // 현재 공식 리비전이지만 지난달 경기 — total에는 포함, monthly에서는 제외
        gameResultRow({
          gameId: 'game-4',
          revisionId: 'revision-4-current',
          currentOfficialRevisionId: 'revision-4-current',
          officialAt: new Date('2026-07-20T00:00:00Z'),
        }),
        // legacy fixture rows are still present in the transitional database, but must not
        // re-enter the canonical profile activity aggregate.
        gameResultRow({
          gameId: 'game-legacy-fixture',
          revisionId: 'revision-legacy-current',
          currentOfficialRevisionId: 'revision-legacy-current',
          officialAt: new Date('2026-08-12T00:00:00Z'),
          legacy: true,
        }),
      ];
      const prisma = {
        // Task 155: publicProfile() 이 선수 카드를 함께 만든다 -- 카드 입력을 목에 두지
        // 않으면 이 스펙이 검증하는 것과 무관한 이유로 죽는다. null 은 '카드는 만들어지되
        // 아무 능력치도 열리지 않는' 최소 상태다.
        v1UserReputationSummary: { findUnique: jest.fn().mockResolvedValue(null) },
        v1UserRecordConsent: { findUnique: jest.fn().mockResolvedValue(null) },
        v1TeamMembership: { findMany: jest.fn().mockResolvedValue([]) },
        v1PostEventReview: { findMany: jest.fn().mockResolvedValue([]) },
        v1MatchParticipant: { count: jest.fn().mockResolvedValueOnce(0).mockResolvedValueOnce(0) },
        v1ParticipantIdentityLinkCurrent: {
          findMany: jest.fn().mockResolvedValue([{ participantId: 'participant-1' }]),
        },
        v1GameResultParticipant: { findMany: jest.fn().mockResolvedValue(rows) },
      };
      const service = createProfileService(prisma as never);

      const result = await service.activitySummary(user);

      // total: game-1, game-4 (2건) — game-2(superseded), game-3(officialAt null)는 제외
      expect(result.totals.activityCount).toBe(2);
      // monthly: game-1만 (1건) — game-4는 지난달
      expect(result.monthly.matchCount).toBe(1);
      expect(prisma.v1GameResultParticipant.findMany).toHaveBeenCalledWith({
        where: {
          participantId: { in: ['participant-1'] },
          resultRevision: {
            officialAt: { not: null },
            game: { sourceType: 'TEAM_MATCH', teamMatch: { is: LIVE_COMPETITION_TEAM_MATCH_WHERE } },
          },
        },
        select: {
          resultRevision: {
            select: {
              id: true,
              gameId: true,
              officialAt: true,
              game: {
                select: {
                  currentOfficialRevisionId: true,
                  sourceType: true,
                  teamMatch: {
                    select: {
                      id: true,
                      leagueId: true,
                      tournamentId: true,
                      tournament: { select: { kind: true } },
                      tournamentDetails: { select: { teamMatchId: true, tournamentId: true } },
                    },
                  },
                },
              },
            },
          },
        },
      });
    } finally {
      jest.useRealTimers();
    }
  });

  it('activitySummary(): 공식 대회와 TEAM_MATCH 결과를 같은 개인 활동 경기로 집계한다', async () => {
    // 공개 개인 기록과 마이페이지 활동의 경기 수가 서로 달라지지 않도록 두 공식 게임
    // sourceType을 같은 쿼리 모집단으로 고정한다.
    jest.useFakeTimers().setSystemTime(now);
    try {
      const rows = [
        gameResultRow({
          gameId: 'game-tournament',
          revisionId: 'revision-tournament-current',
          currentOfficialRevisionId: 'revision-tournament-current',
          officialAt: new Date('2026-08-10T00:00:00Z'),
        }),
      ];
      const prisma = {
        // Task 155: publicProfile() 이 선수 카드를 함께 만든다 -- 카드 입력을 목에 두지
        // 않으면 이 스펙이 검증하는 것과 무관한 이유로 죽는다. null 은 '카드는 만들어지되
        // 아무 능력치도 열리지 않는' 최소 상태다.
        v1UserReputationSummary: { findUnique: jest.fn().mockResolvedValue(null) },
        v1UserRecordConsent: { findUnique: jest.fn().mockResolvedValue(null) },
        v1TeamMembership: { findMany: jest.fn().mockResolvedValue([]) },
        v1PostEventReview: { findMany: jest.fn().mockResolvedValue([]) },
        v1MatchParticipant: { count: jest.fn().mockResolvedValueOnce(0).mockResolvedValueOnce(0) },
        v1ParticipantIdentityLinkCurrent: {
          findMany: jest.fn().mockResolvedValue([{ participantId: 'participant-1' }]),
        },
        v1GameResultParticipant: { findMany: jest.fn().mockResolvedValue(rows) },
      };
      const service = createProfileService(prisma as never);

      const result = await service.activitySummary(user);

      expect(result.totals.activityCount).toBe(1);
      expect(result.monthly.matchCount).toBe(1);
      expect(prisma.v1GameResultParticipant.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            resultRevision: {
              officialAt: { not: null },
              game: { sourceType: 'TEAM_MATCH', teamMatch: { is: LIVE_COMPETITION_TEAM_MATCH_WHERE } },
            },
          }),
        }),
      );
    } finally {
      jest.useRealTimers();
    }
  });

  it('activitySummary(): 같은 gameId가 여러 participant 행으로 잡혀도 gameId 기준으로 한 번만 센다', async () => {
    jest.useFakeTimers().setSystemTime(now);
    try {
      const rows = [
        gameResultRow({
          gameId: 'game-1',
          revisionId: 'revision-1-current',
          currentOfficialRevisionId: 'revision-1-current',
          officialAt: new Date('2026-08-10T00:00:00Z'),
        }),
        // 로스터 교체 등으로 같은 게임에 두 번째 participant 행이 잡혀도 gameId가 같으면 1건으로 처리
        gameResultRow({
          gameId: 'game-1',
          revisionId: 'revision-1-current',
          currentOfficialRevisionId: 'revision-1-current',
          officialAt: new Date('2026-08-10T00:00:00Z'),
        }),
      ];
      const prisma = {
        // Task 155: publicProfile() 이 선수 카드를 함께 만든다 -- 카드 입력을 목에 두지
        // 않으면 이 스펙이 검증하는 것과 무관한 이유로 죽는다. null 은 '카드는 만들어지되
        // 아무 능력치도 열리지 않는' 최소 상태다.
        v1UserReputationSummary: { findUnique: jest.fn().mockResolvedValue(null) },
        v1UserRecordConsent: { findUnique: jest.fn().mockResolvedValue(null) },
        v1TeamMembership: { findMany: jest.fn().mockResolvedValue([]) },
        v1PostEventReview: { findMany: jest.fn().mockResolvedValue([]) },
        v1MatchParticipant: { count: jest.fn().mockResolvedValue(0) },
        v1ParticipantIdentityLinkCurrent: {
          findMany: jest.fn().mockResolvedValue([
            { participantId: 'participant-1' },
            { participantId: 'participant-2' },
          ]),
        },
        v1GameResultParticipant: { findMany: jest.fn().mockResolvedValue(rows) },
      };
      const service = createProfileService(prisma as never);

      const result = await service.activitySummary(user);

      expect(result.totals.activityCount).toBe(1);
      expect(result.monthly.matchCount).toBe(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('publicProfile(): 대회 출전 수가 동의 게이트 없이 레거시 매치 수에 합산된다', async () => {
    jest.useFakeTimers().setSystemTime(now);
    try {
      const targetUserId = 'user-public-tournament';
      const baseUser = {
        id: targetUserId,
        deletedAt: null,
        accountStatus: 'active',
        profile: { nickname: '대회러' },
        reputationSummary: { trustState: 'sample', mannerScore: null, reviewCount: 0 },
      };
      const rows = [
        gameResultRow({
          gameId: 'game-1',
          revisionId: 'revision-1-current',
          currentOfficialRevisionId: 'revision-1-current',
          officialAt: new Date('2026-08-10T00:00:00Z'),
          tournamentId: null,
          canonicalTournamentId: 'canonical-tournament-1',
        }),
        gameResultRow({
          gameId: 'game-malformed-league-details',
          revisionId: 'revision-malformed-league-details',
          currentOfficialRevisionId: 'revision-malformed-league-details',
          officialAt: new Date('2026-08-10T00:00:00Z'),
          tournamentId: null,
          canonicalTournamentId: 'canonical-tournament-1',
          canonicalLeagueId: 'canonical-tournament-1',
          canonicalKind: 'regular_league',
        }),
        gameResultRow({
          gameId: 'game-friendly-team-match',
          revisionId: 'revision-friendly-current',
          currentOfficialRevisionId: 'revision-friendly-current',
          officialAt: new Date('2026-08-11T00:00:00Z'),
          tournamentId: null,
          canonicalTournamentId: null,
          canonicalKind: null,
        }),
      ];
      const prisma = {
        // Task 155: publicProfile() 이 선수 카드를 함께 만든다 -- 카드 입력을 목에 두지
        // 않으면 이 스펙이 검증하는 것과 무관한 이유로 죽는다. null 은 '카드는 만들어지되
        // 아무 능력치도 열리지 않는' 최소 상태다.
        v1UserReputationSummary: { findUnique: jest.fn().mockResolvedValue(null) },
        v1User: { findFirst: jest.fn().mockResolvedValue(baseUser) },
        v1MatchParticipant: { count: jest.fn().mockResolvedValue(0) },
        v1TeamMembership: { count: jest.fn().mockResolvedValue(0), findMany: jest.fn().mockResolvedValue([]) },
        v1PostEventReview: { findMany: jest.fn().mockResolvedValue([]) },
        v1ParticipantIdentityLinkCurrent: {
          findMany: jest
            .fn()
            .mockResolvedValue([{ participantId: 'participant-1', linkId: 'link-1', userId: targetUserId }]),
        },
        v1GameResultParticipant: { findMany: jest.fn().mockResolvedValue(rows) },
        // Task 154 P2: publicProfile 이 최근 활동(경기별 상세)을 위해 동의를 **조회하게** 됐다.
        // 그래서 "동의를 호출하지 않는다"는 예전 단언은 더 이상 계약을 정확히 표현하지 않는다 --
        // 진짜 계약은 "출전 **횟수** 집계가 동의에 좌우되지 않는다" 이므로, 호출 여부(mechanism)
        // 대신 결과(outcome)로 검증한다: 동의를 REVOKED 로 두고도 matchCount 가 그대로인지 본다.
        // 이 편이 예전 단언보다 강하다 -- 구현이 동의를 조회하든 말든 집계가 흔들리면 잡힌다.
        v1UserRecordConsent: {
          // Task 155: 선수 카드가 동의 상태를 findUnique 로 읽는다(이 스펙의 findMany 와 별개 경로).
          findUnique: jest.fn().mockResolvedValue(null),
          findMany: jest.fn().mockResolvedValue([{ userId: targetUserId, state: 'REVOKED' }]),
        },
        v1ParticipantConsentSnapshot: { findMany: jest.fn().mockResolvedValue([]) },
        v1GameParticipant: { findUnique: jest.fn().mockResolvedValue(null) },
        v1GameSide: { findUnique: jest.fn().mockResolvedValue(null) },
      };
      const service = createProfileService(prisma as never);

      const result = await service.publicProfile(null, targetUserId);

      // 동의가 REVOKED 인데도 출전 **횟수**는 그대로다 -- 이 집계는 게이트 대상이 아니다
      // (사용자 결정: 총계 숫자 하나는 개별 경기 상세와 노출 수준이 다르다).
      expect(result.activitySummary.totals.matchCount).toBe(3);
      expect(result.activitySummary.monthly.matchCount).toBe(3);
      expect(result.activitySummary.totals.tournamentCount).toBe(1);
      expect(result.activitySummary.monthly.tournamentCount).toBe(1);
      expect(prisma.v1GameResultParticipant.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            resultRevision: expect.objectContaining({
              game: expect.objectContaining({
                teamMatch: {
                  is: PUBLIC_COMPETITION_TEAM_MATCH_WHERE,
                },
              }),
            }),
          }),
        }),
      );
      // 반대로 경기별 상세(최근 활동)는 같은 REVOKED 에 막혀야 한다 -- 두 노출 수준이
      // 실제로 분리돼 있음을 여기서 함께 고정한다.
      expect(result.recentActivity).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });
});

/**
 * alpha 실측(2026-08-24)에서 잡은 회귀. bio 는 DB 에 저장됐는데 `toProfilePayload` 가
 * 그 필드를 안 실어 보내서, `PATCH /me/profile` 응답과 `GET /me/profile` 둘 다 값을
 * 돌려주지 않았다. 프론트는 그 응답으로 캐시를 갱신하고 편집 폼 초깃값을 채우므로,
 * **저장 직후 편집 화면에 다시 들어가면 방금 쓴 소개가 비어 보였다**(DB 엔 남아 있는데).
 *
 * 공개 프로필에는 별도 경로로 나갔기 때문에 "저장은 됐다"는 착시가 생겨 더 늦게 발견된다.
 */
describe('ProfileService 내 프로필 응답의 bio 왕복', () => {
  function buildMePrisma(bio: string | null) {
    return {
      v1TeamMembership: { findMany: jest.fn().mockResolvedValue([]) },
      v1MatchParticipant: { count: jest.fn().mockResolvedValue(0) },
      v1User: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'user-1',
          email: 'a@b.test',
          phone: null,
          emailVerifiedAt: null,
          phoneVerifiedAt: null,
          accountStatus: 'active',
          onboardingStatus: 'completed',
          themePreference: 'system',
          profile: {
            nickname: '테스트닉',
            displayName: null,
            realName: null,
            profileImageUrl: null,
            birthDate: null,
            gender: 'male',
            bio,
          },
          regions: [],
          sportPreferences: [],
          reputationSummary: null,
          authIdentities: [],
        }),
      },
    };
  }

  const authUser = {
    id: 'user-1',
    email: 'a@b.test',
    accountStatus: 'active',
    onboardingStatus: 'completed',
  } as never;

  it('저장한 bio 를 응답으로 다시 돌려준다', async () => {
    const service = createProfileService(buildMePrisma('풋살 좋아하는 미드필더예요.') as never);
    const result = await service.me(authUser);
    expect(result.profile.bio).toBe('풋살 좋아하는 미드필더예요.');
  });

  it('bio 가 없으면 키를 빼지 않고 null 로 내려준다', async () => {
    // undefined 로 새면 JSON 직렬화에서 키 자체가 사라져, 클라이언트가 "필드를 모르는
    // 옛 서버"와 "값이 비어 있음"을 구분하지 못한다.
    const service = createProfileService(buildMePrisma(null) as never);
    const result = await service.me(authUser);
    expect(result.profile).toHaveProperty('bio');
    expect(result.profile.bio).toBeNull();
  });
});

/**
 * 선수 카드가 설 **자리**만 내려주는 필드(2026-09-20).
 *
 * 마이페이지는 이 응답으로 먼저 그려지고 카드는 `/users/:id/public-profile` 로 한 홉 뒤에
 * 온다. 그 사이 자리를 비워 두면 카드가 삽입되며 아래 내용을 통째로 민다. 그래서 "카드가
 * 올 것인가·어떤 모양인가"를 여기서 미리 알려주되, **카드 산식(기록 3~4쿼리)은 타지 않는다**.
 */
describe('ProfileService 내 프로필의 선수 카드 자리', () => {
  const authUser = {
    id: 'user-1',
    email: 'a@b.test',
    accountStatus: 'active',
    onboardingStatus: 'completed',
  } as never;

  function buildPrisma(profileOverrides: Record<string, unknown>, reviewCount: number | null) {
    return {
      v1User: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'user-1',
          email: 'a@b.test',
          phone: null,
          accountStatus: 'active',
          onboardingStatus: 'completed',
          profile: {
            nickname: '테스트닉',
            displayName: null,
            realName: null,
            profileImageUrl: null,
            birthDate: null,
            gender: 'male',
            bio: null,
            ...profileOverrides,
          },
          regions: [],
          sportPreferences: [],
          reputationSummary:
            reviewCount === null ? null : { trustState: 'estimated', mannerScore: null, reviewCount },
          authIdentities: [],
        }),
      },
      // 카드 산식이 쓰는 모델은 **일부러 주지 않는다**. me() 가 이것들을 건드리면
      // TypeError 로 죽으므로, 이 describe 가 통과한다는 것 자체가 "프로필 조회는
      // 카드를 계산하지 않는다"는 계약의 증거다.
    };
  }

  it('숨기지 않은 사용자에게는 카드가 올 자리를 알려준다', async () => {
    const service = createProfileService(buildPrisma({ playerCardHidden: false, playerCardShape: 'rect' }, 3) as never);

    const result = await service.me(authUser);

    expect(result.playerCardSlot).toEqual({ hidden: false, shape: 'rect' });
  });

  it('카드를 숨긴 사용자는 hidden 으로 내려 프론트가 자리를 잡지 않게 한다', async () => {
    const service = createProfileService(buildPrisma({ playerCardHidden: true, playerCardShape: 'shield' }, 30) as never);

    const result = await service.me(authUser);

    expect(result.playerCardSlot.hidden).toBe(true);
  });

  it('저장된 모양이 아니라 **지금 적용되는** 모양을 내려준다', async () => {
    // 방패는 후기 10건부터 열린다. 조건이 깨졌는데 저장값 그대로 내려주면 프론트가
    // 488px 를 예약했다가 424px 짜리 카드를 받아, 없애려던 시프트가 반대로 생긴다.
    const service = createProfileService(buildPrisma({ playerCardHidden: false, playerCardShape: 'shield' }, 3) as never);

    const result = await service.me(authUser);

    expect(result.playerCardSlot.shape).toBe('rect');
  });

  it('후기가 충분하면 저장된 방패 모양을 그대로 쓴다', async () => {
    const service = createProfileService(buildPrisma({ playerCardHidden: false, playerCardShape: 'shield' }, 10) as never);

    const result = await service.me(authUser);

    expect(result.playerCardSlot.shape).toBe('shield');
  });

  it('평판 캐시가 아직 없는 계정도 자리를 계산할 수 있다', async () => {
    const service = createProfileService(buildPrisma({ playerCardHidden: false, playerCardShape: null }, null) as never);

    const result = await service.me(authUser);

    expect(result.playerCardSlot).toEqual({ hidden: false, shape: 'rect' });
  });
});

describe('ProfileService public profile moderation', () => {
  it('queries only publicly available account states', async () => {
    const prisma = {
      v1User: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const service = createProfileService(prisma as unknown as PrismaService);

    await expect(service.publicProfile(null, 'blocked-user')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.v1User.findFirst).toHaveBeenCalledWith({
      where: {
        id: 'blocked-user',
        deletedAt: null,
        accountStatus: 'active',
      },
      include: { profile: true, reputationSummary: true },
    });
  });
});

describe('ProfileService public profile activity summary (reveal filtering)', () => {
  const targetUserId = 'user-public-1';
  const baseUser = {
    id: targetUserId,
    deletedAt: null,
    accountStatus: 'active',
    profile: { nickname: '테스트' },
    reputationSummary: { trustState: 'sample', mannerScore: null, reviewCount: 5 },
  };

  // where.targetType 존재 여부로 candidates 쿼리(전체 기간 또는 이번 달 한정)와 reverse 쿼리를 구분하고,
  // candidates 쿼리는 where.submittedAt 존재 여부로 "전체 기간(totals)"과 "이번 달(monthly)"을 구분한다.
  // 각 테스트는 한쪽 candidates를 빈 배열로 둬서 그쪽의 reverse 호출 자체가 발생하지 않도록 해 순서 의존을 없앤다.
  function buildPrisma(config: {
    allTimeCandidates?: unknown[];
    monthlyCandidates?: unknown[];
    reverse?: unknown[];
  } = {}) {
    const allTimeCandidates = config.allTimeCandidates ?? [];
    const monthlyCandidates = config.monthlyCandidates ?? [];
    const reverse = config.reverse ?? [];

    const findMany = jest.fn().mockImplementation((args: { where: Record<string, unknown> }) => {
      const { where } = args;
      if ('targetType' in where) {
        return Promise.resolve(where.submittedAt ? monthlyCandidates : allTimeCandidates);
      }
      return Promise.resolve(reverse);
    });

    return {
      v1User: { findFirst: jest.fn().mockResolvedValue(baseUser) },
      v1MatchParticipant: { count: jest.fn().mockResolvedValue(0) },
      v1TeamMembership: { count: jest.fn().mockResolvedValue(0), findMany: jest.fn().mockResolvedValue([]) },
      v1PostEventReview: { findMany },
      v1ParticipantIdentityLinkCurrent: { findMany: jest.fn().mockResolvedValue([]) },
      // Task 154 P2: 연결이 0개면 최근 활동 조회는 즉시 null 로 끝나지만, 방어적으로 둔다.
      v1GameResultParticipant: { findMany: jest.fn().mockResolvedValue([]) },
      // Task 155: publicProfile() 이 선수 카드도 함께 만든다. 이 describe 가 검증하는 것은
      // 후기 reveal 필터라 카드는 무관하지만, 입력이 없으면 카드 계산에서 죽는다.
      // null 은 '카드는 만들어지되 아무 능력치도 열리지 않는' 최소 상태다.
      v1UserReputationSummary: { findUnique: jest.fn().mockResolvedValue(null) },
      v1UserRecordConsent: { findUnique: jest.fn().mockResolvedValue(null) },
    };
  }

  it('totals.reviewCount는 캐시(V1UserReputationSummary) 대신 reveal 필터를 통과한 리뷰만 live로 재계산해 반환한다', async () => {
    const now = new Date('2026-08-15T12:00:00Z');
    jest.useFakeTimers().setSystemTime(now);

    try {
      // revealed-by-partner: 상대가 반대 방향 리뷰를 제출해서 즉시 공개됨
      const revealedByPartner = {
        sourceId: 'source-a',
        reviewerUserId: 'reviewer-a',
        targetUserId,
        rating: 5,
        submittedAt: now,
      };
      // hidden: 방금 제출됐고 상대도 아직 제출 안 함 — 72시간 미경과라 아직 비공개, count에서 제외돼야 함
      const hidden = {
        sourceId: 'source-b',
        reviewerUserId: 'reviewer-b',
        targetUserId,
        rating: 1,
        submittedAt: now,
      };
      const reverse = [{ sourceId: 'source-a', reviewerUserId: targetUserId, targetUserId: 'reviewer-a' }];

      const prisma = buildPrisma({ allTimeCandidates: [revealedByPartner, hidden], reverse });
      const service = createProfileService(prisma as never);

      const result = await service.publicProfile(null, targetUserId);

      expect(result.activitySummary.totals.reviewCount).toBe(1);
    } finally {
      jest.useRealTimers();
    }
  });

  // The public sentence must come from the same revealed reviews as the manner score — a review the
  // target can't see yet must not surface to strangers through its tag.
  it('reputation.highlight counts only revealed reviews, and stays empty below three', async () => {
    const now = new Date('2026-08-15T12:00:00Z');
    const old = new Date('2026-08-01T00:00:00Z');
    jest.useFakeTimers().setSystemTime(now);
    const tag = (tagCode: string) => [{ tagCode, labelSnapshot: `label:${tagCode}` }];
    const review = (id: string, submittedAt: Date, tags: unknown[]) => ({
      sourceId: `source-${id}`, reviewerUserId: `reviewer-${id}`, targetUserId, rating: 5, submittedAt, tags,
    });
    try {
      const revealed = [review('a', old, tag('manner')), review('b', old, tag('manner')), review('c', old, tag('punctual'))];
      const hidden = [review('d', now, tag('punctual')), review('e', now, tag('punctual'))];
      const service = createProfileService(buildPrisma({ allTimeCandidates: [...revealed, ...hidden] }) as never);
      const result = await service.publicProfile(null, targetUserId);
      expect(result.reputation.highlight).toEqual({ tagCode: 'manner', label: 'label:manner', rate: 0.67, reviewCount: 3 });

      const few = createProfileService(buildPrisma({ allTimeCandidates: revealed.slice(0, 2) }) as never);
      expect((await few.publicProfile(null, targetUserId)).reputation.highlight).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });

  it('72시간이 경과했지만 그 이후 새 리뷰 이벤트가 전혀 없었던 리뷰도 totals.reviewCount에 포함된다 (캐시 갱신 트리거 부재 대응)', async () => {
    const submittedAt = new Date('2026-08-01T00:00:00Z');
    const now = new Date('2026-08-15T12:00:00Z'); // 72시간 훨씬 이상 경과
    jest.useFakeTimers().setSystemTime(now);

    try {
      const staleRevealed = {
        sourceId: 'source-stale',
        reviewerUserId: 'reviewer-stale',
        targetUserId,
        rating: 4,
        submittedAt,
      };
      // reverse가 비어있어도(상대가 끝까지 반대 방향 리뷰를 제출하지 않아도) 시간 경과만으로 공개돼야 한다
      const prisma = buildPrisma({ allTimeCandidates: [staleRevealed], reverse: [] });
      const service = createProfileService(prisma as never);

      const result = await service.publicProfile(null, targetUserId);

      expect(result.activitySummary.totals.reviewCount).toBe(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('monthly.reviewCount는 이번 달 제출된 리뷰 중 아직 공개(reveal)되지 않은 리뷰를 제외한다', async () => {
    const now = new Date('2026-08-15T12:00:00Z');
    jest.useFakeTimers().setSystemTime(now);

    try {
      // revealed: 상대(reviewer-a)가 이미 반대 방향 리뷰를 제출해서 즉시 공개됨
      const revealedReview = {
        sourceId: 'source-a',
        reviewerUserId: 'reviewer-a',
        targetUserId,
        submittedAt: now,
      };
      // hidden: 방금 제출됐고(72시간 미경과) 상대도 아직 제출 안 함 — 아직 비공개
      const hiddenReview = {
        sourceId: 'source-b',
        reviewerUserId: 'reviewer-b',
        targetUserId,
        submittedAt: now,
      };
      const reverseReview = { sourceId: 'source-a', reviewerUserId: targetUserId, targetUserId: 'reviewer-a' };

      const prisma = buildPrisma({
        monthlyCandidates: [revealedReview, hiddenReview],
        reverse: [reverseReview],
      });
      const service = createProfileService(prisma as never);

      const result = await service.publicProfile(null, targetUserId);

      expect(result.activitySummary.monthly.reviewCount).toBe(1);
      expect(prisma.v1PostEventReview.findMany).toHaveBeenCalledWith({
        // 월별 개수도 헤드라인 평점과 같은 모집단(개인/공식 팀 매치)이어야 한다 — 한쪽만 대회 후기를
        // 더하면 "이번 달 3건인데 누적은 1건" 같은 어긋난 숫자가 한 화면에 함께 나온다.
        where: { reviewerUserId: targetUserId, sourceType: { in: ['match', 'team_match'] }, sourceId: { in: ['source-a', 'source-b'] }, status: 'submitted' },
        select: { sourceId: true, reviewerUserId: true, targetUserId: true },
      });
    } finally {
      jest.useRealTimers();
    }
  });

  it('reputation.mannerScore/reviewCount는 캐시(reputationSummary) 값이 아니라 reveal 필터를 통과한 live 재계산 값을 반환한다', async () => {
    const now = new Date('2026-08-15T12:00:00Z');
    jest.useFakeTimers().setSystemTime(now);

    try {
      // baseUser.reputationSummary(캐시)는 reviewCount: 5, mannerScore: null — 이번 테스트는 이 캐시값이
      // 무시되고 live 재계산 결과(revealed 리뷰 1건, 평점 5)가 반환되는지 검증한다.
      const revealedByPartner = {
        sourceId: 'source-a',
        reviewerUserId: 'reviewer-a',
        targetUserId,
        rating: 5,
        submittedAt: now,
      };
      const reverse = [{ sourceId: 'source-a', reviewerUserId: targetUserId, targetUserId: 'reviewer-a' }];
      const prisma = buildPrisma({ allTimeCandidates: [revealedByPartner], reverse });
      const service = createProfileService(prisma as never);

      const result = await service.publicProfile(null, targetUserId);

      expect(result.reputation.reviewCount).toBe(1);
      expect(result.reputation.mannerScore).toBe(5);
    } finally {
      jest.useRealTimers();
    }
  });

  it('같은 대회에서 두 경기를 뛰면 경기 수는 2, 대회 수는 1로 센다', async () => {
    const now = new Date('2026-08-15T12:00:00Z');
    jest.useFakeTimers().setSystemTime(now);

    try {
      // 한 대회(tournament-1)에서 두 경기, 다른 대회(tournament-2)에서 한 경기.
      // 경기 수만 보면 3인데 대회 수는 2여야 한다 -- 두 값이 같은 카운터에서 나오므로
      // 여기서 갈라지지 않으면 "대회 수"가 사실상 경기 수의 복사본이 된다.
      function row(gameId: string, tournamentId: string) {
        return {
          resultRevision: {
            id: `${gameId}-revision`,
            gameId,
            officialAt: now,
            game: {
              currentOfficialRevisionId: `${gameId}-revision`,
              sourceType: 'TEAM_MATCH',
              teamMatch: {
                id: `${gameId}-team-match`,
                leagueId: null,
                tournamentId,
                tournament: { kind: 'regular_tournament' },
                tournamentDetails: {
                  teamMatchId: `${gameId}-team-match`,
                  tournamentId,
                },
              },
            },
          },
        };
      }
      const prisma = {
        // 카드 입력(v1UserReputationSummary/v1UserRecordConsent)은 buildPrisma() 가 이미 준다.
        ...buildPrisma(),
        v1ParticipantIdentityLinkCurrent: {
          // linkId/userId 는 최근 활동 조회(loadParticipantConsentEligibility)가 select 한다.
          findMany: jest
            .fn()
            .mockResolvedValue([{ participantId: 'participant-1', linkId: 'link-1', userId: targetUserId }]),
        },
        // Task 154 P2: 최근 활동은 동의 게이트를 탄다. 이 스펙의 관심사는 출전 수 집계이므로
        // 동의 없음(=최근 활동 null)으로 두고 집계만 본다.
        // Task 155: 선수 카드는 동의 상태를 findUnique 로 읽는다(참가자 스냅샷용 findMany 와 별개 경로).
        v1UserRecordConsent: {
          findMany: jest.fn().mockResolvedValue([]),
          findUnique: jest.fn().mockResolvedValue(null),
        },
        v1ParticipantConsentSnapshot: { findMany: jest.fn().mockResolvedValue([]) },
        v1GameResultParticipant: {
          findMany: jest.fn().mockResolvedValue([
            row('game-1', 'tournament-1'),
            row('game-2', 'tournament-1'),
            row('game-3', 'tournament-2'),
          ]),
        },
      };
      const service = createProfileService(prisma as never);

      const result = await service.publicProfile(null, targetUserId);

      expect(result.activitySummary.totals).toMatchObject({ matchCount: 3, tournamentCount: 2 });
      expect(result.activitySummary.monthly).toMatchObject({ matchCount: 3, tournamentCount: 2 });
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('ProfileService withdrawal admin lockout', () => {
  function createPrisma(activeAdmin: { id: string } | null) {
    const prisma = {
      v1User: {
        findUnique: jest.fn().mockResolvedValue({ accountStatus: 'active' }),
        update: jest.fn().mockResolvedValue({
          id: user.id,
          accountStatus: 'withdrawal_pending',
          updatedAt: new Date('2026-07-19T00:00:00.000Z'),
        }),
      },
      v1AdminUser: {
        findUnique: jest.fn().mockResolvedValue(activeAdmin ? { status: 'active' } : null),
      },
      v1MatchParticipant: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      v1TeamMembership: {
        findFirst: jest.fn().mockResolvedValue(null),
        // 탈퇴 시 남은 일반 멤버십을 left 로 정리한다.
        findMany: jest.fn().mockResolvedValue([]),
        update: jest.fn().mockResolvedValue({}),
      },
      v1Team: { update: jest.fn().mockResolvedValue({}) },
      v1StatusChangeLog: { create: jest.fn().mockResolvedValue({ id: 'status-log-1' }) },
      v1PushSubscription: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
      v1PushDevice: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      $queryRaw: jest.fn().mockResolvedValue([]),
      v1TournamentPlayer: { findMany: jest.fn().mockResolvedValue([]), updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      v1ScheduleAttendance: { findMany: jest.fn().mockResolvedValue([]) },
      $executeRaw: jest.fn().mockResolvedValue(1),
      $transaction: jest.fn(),
    };
    prisma.$transaction.mockImplementation((callback: (tx: typeof prisma) => Promise<unknown>) => callback(prisma));
    return prisma;
  }

  // 순서가 뒤집히면(정리 → 멤버십 off) 그 사이에 다른 트랜잭션이 이 사람을 대회 명단에
  // 추가할 수 있고, 그러면 탈퇴한 사람이 명단에 활성으로 남는다 — 2026-08-03 유령 명단
  // 사고와 같은 상태다. 명단 추가 경로는 멤버십 행을 FOR UPDATE 로 잡지만, 정리가 먼저
  // 돌면 그 시점엔 아무도 그 행을 잠그지 않아 lock 이 아무것도 막지 못한다.
  it('탈퇴는 멤버십을 먼저 끄고 그다음 대회 명단을 정리한다', async () => {
    const prisma = createPrisma(null);
    prisma.v1TeamMembership.findMany.mockResolvedValue([{ id: 'membership-1', teamId: 'team-1' }]);
    prisma.v1TournamentPlayer.findMany.mockResolvedValue([
      {
        id: 'player-1',
        registrationId: 'reg-1',
        registration: { rosterLockedAt: null, tournamentId: 'tournament-1', teamId: 'team-1' },
      },
    ]);
    prisma.v1TournamentPlayer.updateMany.mockResolvedValue({ count: 1 });

    const order: string[] = [];
    prisma.v1TeamMembership.update.mockImplementation(async () => {
      order.push('membership-off');
      return {};
    });
    prisma.v1TournamentPlayer.updateMany.mockImplementation(async () => {
      order.push('roster-cleanup');
      return { count: 1 };
    });

    const service = createProfileService(prisma as unknown as PrismaService);
    await service.withdrawalRequest(user, { reason: 'leave' });

    expect(order).toEqual(['membership-off', 'roster-cleanup']);
    // 경기 명단은 이 트랜잭션에서 잠그지 않고 후속 이벤트로 — 참가 명단 팀과 팀원 기준(폴백) 리그 양쪽.
    const resync = prisma.$executeRaw.mock.calls.filter((call: unknown[]) => call[5] === 'COMPETITION_ROSTER_RESYNC');
    expect(resync.map((call: unknown[]) => JSON.parse(String(call[6])))).toEqual([
      { scope: 'competitionTeam', competitionId: 'tournament-1', teamId: 'team-1' },
      { scope: 'teamMembers', teamId: 'team-1' },
    ]);
  });

  it('fails closed with a stable error before mutating an active admin account', async () => {
    const prisma = createPrisma({ id: 'admin-record-1' });
    const service = createProfileService(prisma as unknown as PrismaService);
    const request = service.withdrawalRequest(user, { reason: 'leave' });

    await expect(request).rejects.toBeInstanceOf(ForbiddenException);
    await expect(request).rejects.toMatchObject({
      response: { code: 'ADMIN_WITHDRAWAL_FORBIDDEN' },
    });
    expect(prisma.v1AdminUser.findUnique).toHaveBeenCalledWith({
      where: { userId: user.id },
      select: { status: true },
    });
    expect(prisma.v1User.update).not.toHaveBeenCalled();
    expect(prisma.v1StatusChangeLog.create).not.toHaveBeenCalled();
  });

  it('allows a non-admin active user to request withdrawal after the locked-state check', async () => {
    const prisma = createPrisma(null);
    let transactionCommitted = false;
    prisma.$transaction.mockImplementation(async (callback: (tx: typeof prisma) => Promise<unknown>) => {
      const result = await callback(prisma);
      transactionCommitted = true;
      return result;
    });
    const realtimeGateway = {
      forceDisconnectUser: jest.fn(() => {
        expect(transactionCommitted).toBe(true);
      }),
    };
    const service = createProfileService(prisma, realtimeGateway);

    await expect(service.withdrawalRequest(user, { reason: 'leave' })).resolves.toMatchObject({
      userId: user.id,
      accountStatus: 'withdrawal_pending',
    });
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    expect(prisma.v1User.update).toHaveBeenCalledWith({
      where: { id: user.id },
      data: { accountStatus: 'withdrawal_pending', sessionEpoch: { increment: 1 } },
    });
    expect(prisma.v1PushSubscription.deleteMany).toHaveBeenCalledWith({
      where: { userId: user.id },
    });
    expect(prisma.v1PushDevice.updateMany).toHaveBeenCalledWith({
      where: { userId: user.id, revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
    expect(realtimeGateway.forceDisconnectUser).toHaveBeenCalledWith(user.id);
  });

  it('does not disconnect user sockets when the withdrawal transaction fails', async () => {
    const prisma = createPrisma(null);
    prisma.$transaction.mockRejectedValue(new Error('transaction failed'));
    const realtimeGateway = { forceDisconnectUser: jest.fn() };
    const service = createProfileService(prisma, realtimeGateway);

    await expect(service.withdrawalRequest(user, { reason: 'leave' })).rejects.toThrow('transaction failed');
    expect(realtimeGateway.forceDisconnectUser).not.toHaveBeenCalled();
  });

  it('keeps a committed withdrawal successful and logs a socket disconnect failure with its cause', async () => {
    const prisma = createPrisma(null);
    let transactionCommitted = false;
    prisma.$transaction.mockImplementation(async (callback: (tx: typeof prisma) => Promise<unknown>) => {
      const result = await callback(prisma);
      transactionCommitted = true;
      return result;
    });
    const socketError = new Error('socket transport unavailable');
    const realtimeGateway = {
      forceDisconnectUser: jest.fn(() => {
        expect(transactionCommitted).toBe(true);
        throw socketError;
      }),
    };
    const service = createProfileService(prisma, realtimeGateway);
    const logger = (service as unknown as { logger: { error: jest.Mock } }).logger;
    const logError = jest.spyOn(logger, 'error');

    await expect(service.withdrawalRequest(user, { reason: 'leave' })).resolves.toMatchObject({
      userId: user.id,
      accountStatus: 'withdrawal_pending',
    });
    expect(logError).toHaveBeenCalledWith(
      expect.stringContaining(user.id),
      socketError.stack,
    );
  });

  it('rejects when the transaction-time account status is no longer active', async () => {
    const prisma = createPrisma(null);
    prisma.v1User.findUnique.mockResolvedValue({ accountStatus: 'suspended' });
    const service = createProfileService(prisma as unknown as PrismaService);

    await expect(service.withdrawalRequest(user, { reason: 'stale auth' })).rejects.toMatchObject({
      response: { code: 'PERMISSION_DENIED' },
    });
    expect(prisma.v1AdminUser.findUnique).not.toHaveBeenCalled();
    expect(prisma.v1User.update).not.toHaveBeenCalled();
    expect(prisma.v1StatusChangeLog.create).not.toHaveBeenCalled();
  });

  it('진행 중인 매치가 있으면 409 WITHDRAWAL_BLOCKED_ACTIVE_MATCH — 트랜잭션 진입 전 차단, soft-delete된 매치는 제외 조회', async () => {
    const prisma = createPrisma(null);
    prisma.v1MatchParticipant.findMany.mockResolvedValue([{ role: 'participant' }]);
    const service = createProfileService(prisma as unknown as PrismaService);

    await expect(service.withdrawalRequest(user, { reason: 'leave' })).rejects.toMatchObject({
      status: 409,
      response: { code: 'WITHDRAWAL_BLOCKED_ACTIVE_MATCH' },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.v1User.update).not.toHaveBeenCalled();
    expect(prisma.v1MatchParticipant.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          match: expect.objectContaining({ deletedAt: null }),
        }),
      }),
    );
  });

  // 호스트와 참가자의 매치는 서로 다른 목록(만든 매치 / 신청·참여 매치)에 나와서, 클라이언트가 어느 쪽으로 보낼지 역할을 알아야 한다.
  it.each([
    ['호스트로만 막힘', [{ role: 'host' }], ['host']],
    ['참가자로만 막힘', [{ role: 'participant' }], ['participant']],
    ['호스트와 참가자 둘 다로 막힘(순서와 무관하게 정렬)', [{ role: 'participant' }, { role: 'host' }], ['host', 'participant']],
  ])('WITHDRAWAL_BLOCKED_ACTIVE_MATCH 는 막는 역할을 details.roles 로 알린다: %s', async (_name, rows, roles) => {
    const prisma = createPrisma(null);
    prisma.v1MatchParticipant.findMany.mockResolvedValue(rows);
    const service = createProfileService(prisma as unknown as PrismaService);

    await expect(service.withdrawalRequest(user, { reason: 'leave' })).rejects.toMatchObject({
      status: 409,
      response: {
        code: 'WITHDRAWAL_BLOCKED_ACTIVE_MATCH',
        message: '진행 중인 매치가 있어 탈퇴할 수 없어요. 매치를 종료하거나 나간 뒤 다시 시도해주세요.',
        details: { roles },
      },
    });
  });

  it('운영 중인 팀(owner/manager)이 있으면 409 WITHDRAWAL_BLOCKED_TEAM_AUTHORITY — 트랜잭션 진입 전 차단, soft-delete/비활성 팀은 제외 조회', async () => {
    const prisma = createPrisma(null);
    prisma.v1TeamMembership.findFirst.mockResolvedValue({ id: 'membership-1' });
    const service = createProfileService(prisma as unknown as PrismaService);

    await expect(service.withdrawalRequest(user, { reason: 'leave' })).rejects.toMatchObject({
      status: 409,
      response: { code: 'WITHDRAWAL_BLOCKED_TEAM_AUTHORITY' },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.v1User.update).not.toHaveBeenCalled();
    expect(prisma.v1TeamMembership.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          team: { status: 'active', deletedAt: null },
        }),
      }),
    );
  });
});

describe('ProfileService logout — 웹 푸시 구독 정리', () => {
  // 로그아웃이 서버 쪽 V1PushSubscription row 를 지우지 않으면, 로그아웃한 계정 앞으로
  // 오는 알림(채팅 원문 포함)이 그 기기에 계속 도착하고, 같은 기기에 다음에 로그인한
  // 사용자는 서버 구독이 없는데도 브라우저 pushManager 구독이 남아 '켜짐'으로 보인다.
  function createPrisma() {
    return {
      v1PushSubscription: {
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
    };
  }

  it('인증된 사용자로 로그아웃하면 그 사용자의 모든 웹 푸시 구독을 지운다', async () => {
    const prisma = createPrisma();
    const service = createProfileService(prisma as unknown as PrismaService);

    await expect(service.logout(user)).resolves.toEqual({ ok: true });

    expect(prisma.v1PushSubscription.deleteMany).toHaveBeenCalledWith({ where: { userId: user.id } });
  });

  it('세션이 이미 무효라 사용자를 식별할 수 없어도(OptionalV1AuthGuard 결과 undefined) 에러 없이 성공한다', async () => {
    const prisma = createPrisma();
    const service = createProfileService(prisma as unknown as PrismaService);

    await expect(service.logout(undefined)).resolves.toEqual({ ok: true });

    expect(prisma.v1PushSubscription.deleteMany).not.toHaveBeenCalled();
  });

  describe('가입 그만두기 — 가입 대기 계정이 저장해 둔 번호', () => {
    const signupHolder = {
      id: 'identity-1', status: 'active', passwordHash: null,
      user: {
        accountStatus: 'active', onboardingStatus: 'social_profile_required', phone: '01012345678',
        adminUser: null, authIdentities: [{ id: 'identity-1' }],
        _count: Object.fromEntries(Object.keys(ACTIVITY_RELATION_COUNTS).map((key) => [key, 0])),
      },
    };
    const createSignupPrisma = (holder: unknown) => {
      const prisma = {
        ...createPrisma(),
        v1AuthIdentity: { findFirst: jest.fn().mockResolvedValue(holder) },
        v1User: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
        v1StatusChangeLog: { create: jest.fn().mockResolvedValue({}) },
        $transaction: jest.fn(),
      };
      prisma.$transaction.mockImplementation(async (run: (tx: typeof prisma) => unknown) => run(prisma));
      return prisma;
    };

    it.each(['social_terms_required', 'social_profile_required'] as const)(
      '%s 단계의 가입 대기 계정이 로그아웃하면 번호를 비워 다른 사람이 쓸 수 있게 한다',
      async (onboardingStatus) => {
        const prisma = createSignupPrisma({ ...signupHolder, user: { ...signupHolder.user, onboardingStatus } });
        const service = createProfileService(prisma as unknown as PrismaService);

        await expect(service.logout({ ...user, onboardingStatus })).resolves.toEqual({ ok: true });

        expect(prisma.v1User.updateMany).toHaveBeenCalledWith({
          where: {
            id: user.id, accountStatus: 'active',
            onboardingStatus: { in: ['social_terms_required', 'social_profile_required'] }, phone: { not: null },
          },
          data: { phone: null, phoneVerifiedAt: null },
        });
        expect(prisma.v1StatusChangeLog.create).toHaveBeenCalledWith({
          data: {
            targetType: 'user_phone', targetId: user.id, fromStatus: 'signup', toStatus: 'released',
            actorType: 'user', actorUserId: user.id, reason: 'abandoned_signup',
          },
        });
      },
    );

    it('번호를 비우다 실패해도 로그아웃은 성공하고, 실패는 경고 로그로 남긴다', async () => {
      const prisma = createSignupPrisma(signupHolder);
      prisma.v1User.updateMany.mockRejectedValue(new Error('connection reset'));
      const service = createProfileService(prisma as unknown as PrismaService);
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

      await expect(service.logout({ ...user, onboardingStatus: 'social_profile_required' })).resolves.toEqual({ ok: true });

      expect(prisma.v1PushSubscription.deleteMany).toHaveBeenCalled();
      expect(prisma.v1StatusChangeLog.create).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('connection reset'));
      warn.mockRestore();
    });

    it('가입을 마친 계정의 로그아웃은 번호를 조회하지도 건드리지도 않는다', async () => {
      const prisma = createSignupPrisma(signupHolder);
      const service = createProfileService(prisma as unknown as PrismaService);

      await service.logout(user);

      expect(prisma.v1AuthIdentity.findFirst).not.toHaveBeenCalled();
      expect(prisma.v1User.updateMany).not.toHaveBeenCalled();
      expect(prisma.v1StatusChangeLog.create).not.toHaveBeenCalled();
    });

    it('프로필 입력을 미룬 계정은 이미 쓰는 중이라 로그아웃해도 번호를 그대로 둔다', async () => {
      const prisma = createSignupPrisma({ ...signupHolder, user: { ...signupHolder.user, onboardingStatus: 'social_profile_deferred' } });
      const service = createProfileService(prisma as unknown as PrismaService);

      await service.logout({ ...user, onboardingStatus: 'social_profile_deferred' });

      expect(prisma.v1User.updateMany).not.toHaveBeenCalled();
      expect(prisma.v1StatusChangeLog.create).not.toHaveBeenCalled();
    });
  });
});

describe('ProfileService 보류된 소셜 프로필 해제', () => {
  const NOW = new Date();
  const baseProfile = {
    realName: '홍길동',
    nickname: '테스트닉',
    profileImageUrl: null,
    birthDate: '19900101',
    gender: 'male',
    bio: null,
    updatedAt: NOW,
  };

  function build(opts: {
    status?: string;
    profile?: Partial<{ [K in keyof typeof baseProfile]: (typeof baseProfile)[K] | null }>;
    phoneVerifiedAt?: Date | null;
    releasedCount?: number;
  } = {}) {
    const profile = { ...baseProfile, ...opts.profile };
    const prisma = {
      v1User: {
        findUnique: jest.fn().mockResolvedValue({
          email: null,
          phone: '01011112222',
          onboardingStatus: opts.status ?? 'social_profile_deferred',
          phoneVerifiedAt: opts.phoneVerifiedAt === undefined ? NOW : opts.phoneVerifiedAt,
          authIdentities: [{ provider: 'kakao', passwordHash: null }],
          profile,
        }),
        findFirst: jest.fn().mockResolvedValue(null),
        update: jest.fn().mockResolvedValue({}),
        updateMany: jest.fn().mockResolvedValue({ count: opts.releasedCount ?? 1 }),
      },
      v1AuthIdentity: { updateMany: jest.fn() },
      v1UserProfile: { findFirst: jest.fn().mockResolvedValue(null), upsert: jest.fn().mockResolvedValue(profile) },
      v1StatusChangeLog: { create: jest.fn().mockResolvedValue({}) },
      $executeRaw: jest.fn().mockResolvedValue(1),
      $transaction: jest.fn(),
    };
    prisma.$transaction.mockImplementation((cb: (tx: typeof prisma) => Promise<unknown>) => cb(prisma));
    return prisma;
  }

  const dto = {
    realName: '홍길동',
    nickname: '테스트닉',
    phone: '01011112222',
    birthDate: '19900101',
    gender: 'male' as const,
  };
  const deferredUser = { ...user, onboardingStatus: 'social_profile_deferred' as const };
  const release = { where: { id: 'user-1', onboardingStatus: 'social_profile_deferred' }, data: { onboardingStatus: 'deferred' } };

  afterEach(() => {
    delete process.env.V1_PHONE_VERIFICATION_DISABLED;
    jest.restoreAllMocks();
  });

  it('필수 항목이 모두 채워지고 번호가 인증됐으면 조건부로 deferred 로 바꾸고 로그를 남긴다', async () => {
    const logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation();
    const prisma = build();
    await createProfileService(prisma).updateMe(deferredUser, dto);
    expect(prisma.v1User.updateMany).toHaveBeenCalledWith(release);
    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('profile_update_completes_deferred_profile'));
  });

  it('필수 항목이 비어 있으면 해제하지 않는다', async () => {
    const prisma = build({ profile: { birthDate: null } });
    await createProfileService(prisma).updateMe(deferredUser, { ...dto, birthDate: undefined });
    expect(prisma.v1User.updateMany).not.toHaveBeenCalled();
  });

  it('번호가 인증되지 않았으면 해제하지 않는다', async () => {
    const prisma = build({ phoneVerifiedAt: null });
    await createProfileService(prisma).updateMe(deferredUser, dto);
    expect(prisma.v1User.updateMany).not.toHaveBeenCalled();
  });

  it('보류 상태가 아니면 건드리지 않는다', async () => {
    const prisma = build({ status: 'completed' });
    await createProfileService(prisma).updateMe(user, dto);
    expect(prisma.v1User.updateMany).not.toHaveBeenCalled();
  });

  it('동시에 상태가 바뀌어 0건이면 로그 없이 조용히 넘어간다', async () => {
    const logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation();
    const prisma = build({ releasedCount: 0 });
    await expect(createProfileService(prisma).updateMe(deferredUser, dto)).resolves.toBeDefined();
    expect(prisma.v1User.updateMany).toHaveBeenCalledWith(release);
    expect(logSpy).not.toHaveBeenCalled();
  });

  it('인증 강제가 꺼진 환경에서는 번호만 있으면 미인증이어도 해제한다', async () => {
    process.env.V1_PHONE_VERIFICATION_DISABLED = 'true';
    const prisma = build({ phoneVerifiedAt: null });
    await createProfileService(prisma).updateMe(deferredUser, dto);
    expect(prisma.v1User.updateMany).toHaveBeenCalledWith(release);
  });
});
