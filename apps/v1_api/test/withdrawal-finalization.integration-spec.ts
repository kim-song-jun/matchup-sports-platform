import { randomInt, randomUUID } from 'node:crypto';
import { KAKAO_ADMIN_KEY_ENV, KAKAO_UNLINK_URL, KakaoUnlinkService } from '../src/auth/kakao-unlink.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { buildDeletedProviderUserKey } from '../src/users/final-account-deletion';
import { WithdrawalFinalizationService } from '../src/users/withdrawal-finalization.service';
import { WITHDRAWAL_FINALIZATION_REPORT_TYPE } from '../src/users/withdrawal-finalization-report';

const DAY_MS = 24 * 60 * 60 * 1000;

// The integration runner clones the approved disposable database for this file.
describe('withdrawal grace finalization against PostgreSQL', () => {
  const prisma = new PrismaService();
  const logger = { info: jest.fn(), error: jest.fn(), warn: jest.fn() };
  // The unlink service reads the admin key on its first call, so set the environment before building a service.
  const newService = () => new WithdrawalFinalizationService(prisma, logger as never, new KakaoUnlinkService(prisma));
  const prefix = `wgf-${randomUUID().slice(0, 8)}`;
  // Midday UTC keeps the hourly re-run below on the same report day whenever this file runs.
  const NOW = new Date(`${new Date().toISOString().slice(0, 10)}T12:00:00.000Z`);
  const ids: Record<string, string> = {};
  let phoneSeq = 0;
  const uniquePhone = () => `0100${String(Date.now()).slice(-4)}${String(++phoneSeq).padStart(3, '0')}`.slice(0, 11);

  async function withdrawingUser(key: string, requestedAgoMs: number | null) {
    const user = await prisma.v1User.create({
      data: {
        email: `${prefix}-${key}@example.test`,
        phone: uniquePhone(),
        emailVerifiedAt: NOW,
        phoneVerifiedAt: NOW,
        accountStatus: 'withdrawal_pending',
        onboardingStatus: 'completed',
        profile: { create: { nickname: `${prefix}-${key}`, realName: '홍길동' } },
        authIdentities: { create: [{ provider: 'email', providerUserKey: `${prefix}-${key}@example.test`, passwordHash: 'hash' }] },
        onboardingProgress: { create: { currentStep: 'signup', draftJson: { kakaoName: '홍길동', kakaoPhone: '01011112222', kakaoGender: 'male' } } },
      },
    });
    ids[key] = user.id;
    if (requestedAgoMs !== null) {
      await prisma.v1StatusChangeLog.create({
        data: {
          targetType: 'user',
          targetId: user.id,
          fromStatus: 'active',
          toStatus: 'withdrawal_pending',
          actorType: 'user',
          actorUserId: user.id,
          createdAt: new Date(NOW.getTime() - requestedAgoMs),
        },
      });
    }
    return user;
  }

  /** Both kinds of read-only token (one of them revoked) and a Live Activity push token on the widget token. */
  async function givePersonalTokens(userId: string) {
    await prisma.v1AccessToken.create({ data: { userId, kind: 'calendar_feed' } });
    await prisma.v1AccessToken.create({ data: { userId, kind: 'widget', revokedAt: new Date(NOW.getTime() - DAY_MS) } });
    const widget = await prisma.v1AccessToken.create({ data: { userId, kind: 'widget' } });
    await prisma.v1WidgetLiveActivity.create({ data: { tokenId: widget.id, userId, gameId: randomUUID(), pushToken: `${prefix}-${userId}` } });
  }

  async function tokenRowsOf(userId: string) {
    const [tokens, liveActivities] = await Promise.all([
      prisma.v1AccessToken.count({ where: { userId } }),
      prisma.v1WidgetLiveActivity.count({ where: { userId } }),
    ]);
    return { tokens, liveActivities };
  }

  afterAll(async () => {
    const userIds = Object.values(ids);
    await prisma.v1OutboxEvent.deleteMany({ where: { type: WITHDRAWAL_FINALIZATION_REPORT_TYPE } });
    await prisma.v1WidgetLiveActivity.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.v1AccessToken.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.v1StatusChangeLog.deleteMany({ where: { targetId: { in: userIds } } });
    await prisma.v1AdminUser.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.v1User.deleteMany({ where: { id: { in: userIds } } });
    await prisma.$disconnect();
  });

  it('keeps an account inside the 30 days, destroys one past them, and frees the phone number', async () => {
    const inside = await withdrawingUser('inside', 30 * DAY_MS - 60 * 60_000);
    const past = await withdrawingUser('past', 30 * DAY_MS + 60_000);
    const bystander = await prisma.v1User.create({ data: { onboardingStatus: 'completed' } });
    ids.bystander = bystander.id;
    for (const user of [inside, past, bystander]) await givePersonalTokens(user.id);

    const result = await newService().finalizeDue(NOW);

    expect(result.finalizedUserIds).toEqual([past.id]);
    expect(result.skipped).toEqual([]);

    const kept = await prisma.v1User.findUniqueOrThrow({ where: { id: inside.id }, include: { authIdentities: true, profile: true } });
    expect(kept).toMatchObject({ accountStatus: 'withdrawal_pending', email: inside.email, phone: inside.phone, deletedAt: null });
    expect(kept.authIdentities[0]).toMatchObject({ status: 'active', passwordHash: 'hash' });
    expect(kept.profile).toMatchObject({ realName: '홍길동', deletedAt: null });

    await expect(prisma.v1UserOnboardingProgress.findUniqueOrThrow({ where: { userId: inside.id } })).resolves.toMatchObject({
      draftJson: { kakaoName: '홍길동' },
    });
    expect((await prisma.v1UserOnboardingProgress.findUniqueOrThrow({ where: { userId: past.id } })).draftJson).toEqual({});

    const gone = await prisma.v1User.findUniqueOrThrow({ where: { id: past.id }, include: { authIdentities: true, profile: true } });
    expect(gone).toMatchObject({
      accountStatus: 'deleted',
      email: `deleted+${past.id}@deleted.teameet.local`,
      phone: `deleted-${past.id}`,
      emailVerifiedAt: null,
      phoneVerifiedAt: null,
    });
    expect(gone.deletedAt).toEqual(NOW);
    expect(gone.authIdentities[0]).toMatchObject({ status: 'unlinked', passwordHash: null });
    expect(gone.profile).toMatchObject({ realName: null, displayName: '탈퇴 회원' });

    const log = await prisma.v1StatusChangeLog.findFirstOrThrow({ where: { targetId: past.id, toStatus: 'deleted' } });
    expect(log).toMatchObject({
      fromStatus: 'withdrawal_pending',
      actorType: 'system',
      actorUserId: null,
      adminUserId: null,
      reason: 'withdrawal_grace_elapsed',
    });

    // The destroyed account's tokens go with it, Live Activity push tokens included; nobody else's are touched.
    await expect(tokenRowsOf(past.id)).resolves.toEqual({ tokens: 0, liveActivities: 0 });
    await expect(tokenRowsOf(inside.id)).resolves.toEqual({ tokens: 3, liveActivities: 1 });
    await expect(tokenRowsOf(bystander.id)).resolves.toEqual({ tokens: 3, liveActivities: 1 });

    // The number the destroyed account held can be registered again.
    const reused = await prisma.v1User.create({ data: { phone: past.phone, onboardingStatus: 'completed' } });
    ids.reuse = reused.id;
    expect(reused.phone).toBe(past.phone);
  });

  it('leaves accounts that need a person alone, says why, and reports them once a day', async () => {
    const adminUser = await withdrawingUser('admin', 40 * DAY_MS);
    await prisma.v1AdminUser.create({ data: { userId: adminUser.id, adminRole: 'ops' } });
    const noLog = await withdrawingUser('nolog', null);

    const first = await newService().finalizeDue(NOW);
    const second = await newService().finalizeDue(new Date(NOW.getTime() + 30 * 60_000));

    const expected = [
      { userId: adminUser.id, reason: 'active_admin' },
      { userId: noLog.id, reason: 'no_request_log' },
    ].sort((a, b) => a.userId.localeCompare(b.userId));
    expect([...first.skipped].sort((a, b) => a.userId.localeCompare(b.userId))).toEqual(expected);
    expect(second.skipped.length).toBe(2);
    for (const user of [adminUser, noLog]) {
      await expect(prisma.v1User.findUniqueOrThrow({ where: { id: user.id } })).resolves.toMatchObject({
        accountStatus: 'withdrawal_pending',
        email: user.email,
        deletedAt: null,
      });
    }

    const reports = await prisma.v1OutboxEvent.findMany({
      where: { type: WITHDRAWAL_FINALIZATION_REPORT_TYPE, businessKey: { startsWith: `withdrawal-finalization:${NOW.toISOString().slice(0, 10)}` } },
    });
    const skippedReports = reports.filter((row) => (row.payload as { finalizedCount: number }).finalizedCount === 0);
    expect(skippedReports).toHaveLength(1);
    expect(skippedReports[0].payload).toMatchObject({ finalizedCount: 0, skipped: expected });
    expect(JSON.stringify(skippedReports[0].payload)).not.toContain('example.test');
  });

  it('counts a request cancelled and re-filed from the latest one, and ignores logs that are not about the user', async () => {
    const refiled = await withdrawingUser('refiled', 40 * DAY_MS);
    const log = (targetType: string, toStatus: string, agoMs: number, fromStatus: string) =>
      prisma.v1StatusChangeLog.create({
        data: { targetType, targetId: refiled.id, fromStatus, toStatus, actorType: 'user', actorUserId: refiled.id, createdAt: new Date(NOW.getTime() - agoMs) },
      });
    await log('user', 'active', 35 * DAY_MS, 'withdrawal_pending');
    await log('user', 'withdrawal_pending', 2 * DAY_MS, 'active');
    const stray = await withdrawingUser('stray', 40 * DAY_MS);
    await prisma.v1StatusChangeLog.create({
      data: { targetType: 'team_membership', targetId: stray.id, fromStatus: 'active', toStatus: 'withdrawal_pending', actorType: 'system', createdAt: new Date(NOW.getTime() - DAY_MS) },
    });

    const result = await newService().finalizeDue(NOW);

    expect(result.finalizedUserIds).toContain(stray.id);
    expect(result.finalizedUserIds).not.toContain(refiled.id);
    await expect(prisma.v1User.findUniqueOrThrow({ where: { id: refiled.id } })).resolves.toMatchObject({ accountStatus: 'withdrawal_pending', deletedAt: null });

    const later = await newService().finalizeDue(new Date(NOW.getTime() + 29 * DAY_MS));
    expect(later.finalizedUserIds).toContain(refiled.id);
  });

  it('lets two instances race over the same accounts and deletes each one once', async () => {
    const racers = await Promise.all(['r1', 'r2', 'r3'].map((key) => withdrawingUser(key, 31 * DAY_MS)));

    const [one, two] = await Promise.all([newService().finalizeDue(NOW), newService().finalizeDue(NOW)]);

    expect([...one.finalizedUserIds, ...two.finalizedUserIds].sort()).toEqual(racers.map((row) => row.id).sort());
    for (const racer of racers) {
      await expect(prisma.v1StatusChangeLog.count({ where: { targetId: racer.id, toStatus: 'deleted' } })).resolves.toBe(1);
      await expect(prisma.v1User.findUniqueOrThrow({ where: { id: racer.id } })).resolves.toMatchObject({ accountStatus: 'deleted' });
    }
  });

  describe('Kakao connection after the deletion', () => {
    const savedKey = process.env[KAKAO_ADMIN_KEY_ENV];
    let kakaoCalls: () => RequestInit[];

    // Invented member numbers: they never match a real Kakao account.
    async function kakaoMember(key: string) {
      const memberNumber = `9${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
      const user = await withdrawingUser(key, 31 * DAY_MS);
      const login = await prisma.v1AuthIdentity.create({ data: { userId: user.id, provider: 'kakao', providerUserKey: memberNumber } });
      return { user, login, memberNumber };
    }

    beforeEach(() => {
      const realFetch = globalThis.fetch.bind(globalThis);
      const spy = jest.spyOn(globalThis, 'fetch').mockImplementation((input, init) =>
        String(input) === KAKAO_UNLINK_URL ? Promise.resolve(new Response('{}', { status: 200 })) : realFetch(input, init),
      );
      kakaoCalls = () => spy.mock.calls.filter(([input]) => String(input) === KAKAO_UNLINK_URL).map(([, init]) => init ?? {});
    });

    afterEach(() => {
      jest.restoreAllMocks();
      if (savedKey === undefined) delete process.env[KAKAO_ADMIN_KEY_ENV];
      else process.env[KAKAO_ADMIN_KEY_ENV] = savedKey;
    });

    it('asks Kakao to unlink the member number the deletion replaced', async () => {
      process.env[KAKAO_ADMIN_KEY_ENV] = 'test-admin-key';
      const { user, login, memberNumber } = await kakaoMember('kakao-keyed');

      const result = await newService().finalizeDue(NOW);

      expect(result.finalizedUserIds).toContain(user.id);
      const calls = kakaoCalls();
      expect(calls).toHaveLength(1);
      expect(new URLSearchParams(String(calls[0].body)).get('target_id')).toBe(memberNumber);
      await expect(prisma.v1AuthIdentity.findUniqueOrThrow({ where: { id: login.id } })).resolves.toMatchObject({
        status: 'unlinked',
        providerUserKey: buildDeletedProviderUserKey(user.id, login.id),
      });
    });

    it('deletes the account and sends nothing to Kakao without the admin key', async () => {
      delete process.env[KAKAO_ADMIN_KEY_ENV];
      const { user, login } = await kakaoMember('kakao-keyless');

      const result = await newService().finalizeDue(NOW);

      expect(result.finalizedUserIds).toContain(user.id);
      expect(kakaoCalls()).toHaveLength(0);
      await expect(prisma.v1User.findUniqueOrThrow({ where: { id: user.id } })).resolves.toMatchObject({ accountStatus: 'deleted' });
      await expect(prisma.v1AuthIdentity.findUniqueOrThrow({ where: { id: login.id } })).resolves.toMatchObject({
        providerUserKey: buildDeletedProviderUserKey(user.id, login.id),
      });
    });
  });
});
