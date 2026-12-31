/**
 * admin.service.spec.ts
 *
 * Contract test for the realtime side-effect of AdminService.changeUserStatus():
 * transitioning a user to a disable-class accountStatus (suspended/blocked/deleted)
 * must force-disconnect any realtime socket that user already holds, so an
 * already-connected client can't keep receiving notifications/chat past the
 * status change. Reverting to `active` must not touch realtime at all.
 *
 * Each test validates observable behaviour (RealtimeGateway call args, or the
 * resolved changeUserStatus result). No mock is asserted for its own sake.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { getLoggerToken } from 'nestjs-pino';
import { KakaoUnlinkService } from '../auth/kakao-unlink.service';
import { GameResultProjectionWatermarkService } from '../game-operations/game-result-projection-watermark.service';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { AdminService } from './admin.service';

const actorAuthUser = {
  id: 'ops-user-id',
  email: 'ops@teameet.v1',
  accountStatus: 'active' as const,
  onboardingStatus: 'completed' as const,
};

const actorAdminRecord = {
  id: 'ops-admin-record-id',
  userId: 'ops-user-id',
  adminRole: 'ops' as const,
  status: 'active' as const,
  user: { accountStatus: 'active' as const },
};

const targetUserId = 'target-user-id';

describe('AdminService.changeUserStatus — realtime disconnect side effect', () => {
  let service: AdminService;
  let prisma: {
    v1AdminUser: { findUnique: jest.Mock };
    v1User: { findUnique: jest.Mock; update: jest.Mock };
    v1AdminActionLog: { create: jest.Mock };
    v1StatusChangeLog: { create: jest.Mock };
    v1AuthIdentity: { findMany: jest.Mock; update: jest.Mock };
    v1UserProfile: { updateMany: jest.Mock };
    // 계정 비활성화 시 팀 권한 검사·명단 정리가 이 모델들을 쓴다.
    v1TeamMembership: { findFirst: jest.Mock; findMany: jest.Mock; update: jest.Mock };
    v1TournamentPlayer: { findMany: jest.Mock; updateMany: jest.Mock };
    v1ScheduleAttendance: { findMany: jest.Mock };
    v1Team: { update: jest.Mock };
    $transaction: jest.Mock;
    $queryRaw: jest.Mock;
  };
  let realtimeGateway: { forceDisconnectUser: jest.Mock };
  let logger: { warn: jest.Mock };

  // deletedAt 은 deleteUser() 만 기록한다. changeUserStatus(status:'deleted') 로 만들어진
  // 행은 accountStatus 만 'deleted' 이고 deletedAt 은 null 이다 — 두 경우를 구분해야 해서
  // 헬퍼가 deletedAt 을 받는다.
  function targetUser(accountStatus: string, deletedAt: Date | null = null) {
    return { id: targetUserId, accountStatus, deletedAt };
  }

  beforeEach(async () => {
    prisma = {
      v1AdminUser: { findUnique: jest.fn() },
      v1User: { findUnique: jest.fn(), update: jest.fn() },
      v1AdminActionLog: { create: jest.fn().mockResolvedValue({ id: 'action-log-1' }) },
      v1StatusChangeLog: { create: jest.fn().mockResolvedValue({ id: 'status-log-1' }) },
      v1AuthIdentity: { findMany: jest.fn().mockResolvedValue([]), update: jest.fn() },
      v1UserProfile: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      v1TeamMembership: {
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        update: jest.fn().mockResolvedValue({}),
      },
      v1ScheduleAttendance: { findMany: jest.fn().mockResolvedValue([]) },
      v1TournamentPlayer: {
        findMany: jest.fn().mockResolvedValue([]),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      v1Team: { update: jest.fn().mockResolvedValue({}) },
      $transaction: jest.fn(),
      $queryRaw: jest.fn().mockResolvedValue([]),
    };

    const p = prisma;
    prisma.$transaction.mockImplementation(
      (
        cb: (
          tx: Pick<
            typeof p,
            'v1AdminUser' | 'v1User' | 'v1AdminActionLog' | 'v1StatusChangeLog' | 'v1AuthIdentity' | 'v1UserProfile' | 'v1TeamMembership' | 'v1Team' | 'v1TournamentPlayer' | 'v1ScheduleAttendance' | '$queryRaw'
          >,
        ) => Promise<unknown>,
      ) =>
        cb({
          v1AdminUser: p.v1AdminUser,
          v1User: p.v1User,
          v1AdminActionLog: p.v1AdminActionLog,
          v1StatusChangeLog: p.v1StatusChangeLog,
          v1AuthIdentity: p.v1AuthIdentity,
          v1UserProfile: p.v1UserProfile,
          v1TeamMembership: p.v1TeamMembership,
          v1Team: p.v1Team,
          v1TournamentPlayer: p.v1TournamentPlayer,
          v1ScheduleAttendance: p.v1ScheduleAttendance,
          $queryRaw: p.$queryRaw,
        }),
    );

    realtimeGateway = { forceDisconnectUser: jest.fn() };
    logger = { warn: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AdminService,
        { provide: PrismaService, useValue: prisma },
        { provide: RealtimeGateway, useValue: realtimeGateway },
        { provide: getLoggerToken(AdminService.name), useValue: logger },
      ],
    }).compile();

    service = module.get(AdminService);
  });

  afterEach(() => jest.clearAllMocks());

  it('suspending a user force-disconnects that user’s realtime socket after the transaction commits', async () => {
    prisma.v1AdminUser.findUnique
      .mockResolvedValueOnce(actorAdminRecord) // getTransactionMutationAdmin
      .mockResolvedValueOnce(null); // targetAdminRecord — not an admin
    prisma.v1User.findUnique.mockResolvedValue(targetUser('active'));
    prisma.v1User.update.mockResolvedValue(targetUser('suspended'));

    const result = await service.changeUserStatus(actorAuthUser, targetUserId, {
      status: 'suspended',
      reason: '규정 위반',
    });

    expect(result).toMatchObject({ userId: targetUserId, status: 'suspended' });
    expect(realtimeGateway.forceDisconnectUser).toHaveBeenCalledTimes(1);
    expect(realtimeGateway.forceDisconnectUser).toHaveBeenCalledWith(targetUserId);
  });

  it('탈퇴 처리된 계정(deletedAt 기록됨)은 다시 살릴 수 없다', async () => {
    // deleteUser() 의 탈퇴 처리는 이메일·전화번호를 tombstone 값으로 덮고 인증 시각을 지우며
    // deletedAt 을 남긴다. 그 계정을 active 로 올리면 연락처가 없고 인증도 안 된 채 살아 있는
    // 계정이 된다 — 로그인도, 인증번호 재발송도, 연락도 안 되는데 목록에는 정상 회원으로 보인다.
    prisma.v1AdminUser.findUnique.mockResolvedValueOnce(actorAdminRecord).mockResolvedValueOnce(null);
    prisma.v1User.findUnique.mockResolvedValue(targetUser('deleted', new Date('2026-08-01T00:00:00.000Z')));

    await expect(
      service.changeUserStatus(actorAuthUser, targetUserId, { status: 'active', reason: '실수로 삭제' }),
    ).rejects.toMatchObject({ response: { code: 'USER_DELETED_IRREVERSIBLE' } });

    // 막혔다는 것은 곧 계정이 그대로라는 뜻이다.
    expect(prisma.v1User.update).not.toHaveBeenCalled();
  });

  it('상태만 deleted 인 계정(deletedAt 없음)은 active 로 되돌릴 수 있다', async () => {
    // changeUserStatus(status:'deleted') 는 accountStatus 한 줄만 바꾼다 — tombstone 도,
    // 프로필 마스킹도, deletedAt 도 없다. 개인정보가 그대로 남아 있으므로 되살려도
    // "연락 안 되는 유령 계정" 이 되지 않는다. 어드민 모달의 '삭제' 오클릭이 어떤 경로로도
    // 복구 불가가 되면 안 되고, 409 문구("개인정보가 지워져 되살릴 수 없어요")도 이 행에는
    // 거짓이다. 가드가 accountStatus 만 보면 이 테스트는 반드시 실패한다.
    prisma.v1AdminUser.findUnique.mockResolvedValueOnce(actorAdminRecord).mockResolvedValueOnce(null);
    prisma.v1User.findUnique.mockResolvedValue(targetUser('deleted'));
    prisma.v1User.update.mockResolvedValue(targetUser('active'));

    const result = await service.changeUserStatus(actorAuthUser, targetUserId, {
      status: 'active',
      reason: '오클릭 복구',
    });

    expect(result).toMatchObject({ userId: targetUserId, status: 'active' });
    expect(prisma.v1User.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: targetUserId }, data: { accountStatus: 'active' } }),
    );
  });

  it('이미 삭제된 계정을 다시 삭제로 두는 것은 막지 않는다', async () => {
    // 같은 상태로 두는 요청까지 409 로 만들면 재시도가 실패로 보인다.
    prisma.v1AdminUser.findUnique.mockResolvedValueOnce(actorAdminRecord).mockResolvedValueOnce(null);
    prisma.v1User.findUnique.mockResolvedValue(targetUser('deleted', new Date('2026-08-01T00:00:00.000Z')));
    prisma.v1User.update.mockResolvedValue(targetUser('deleted', new Date('2026-08-01T00:00:00.000Z')));

    await expect(
      service.changeUserStatus(actorAuthUser, targetUserId, { status: 'deleted', reason: '재확인' }),
    ).resolves.toMatchObject({ status: 'deleted' });
  });

  it('blocking a user also force-disconnects the realtime socket', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValueOnce(actorAdminRecord).mockResolvedValueOnce(null);
    prisma.v1User.findUnique.mockResolvedValue(targetUser('active'));
    prisma.v1User.update.mockResolvedValue(targetUser('blocked'));

    await service.changeUserStatus(actorAuthUser, targetUserId, { status: 'blocked', reason: '신고 누적' });

    expect(realtimeGateway.forceDisconnectUser).toHaveBeenCalledWith(targetUserId);
  });

  it('deleting a user (via status change) also force-disconnects the realtime socket', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValueOnce(actorAdminRecord).mockResolvedValueOnce(null);
    prisma.v1User.findUnique.mockResolvedValue(targetUser('active'));
    prisma.v1User.update.mockResolvedValue(targetUser('deleted'));

    await service.changeUserStatus(actorAuthUser, targetUserId, { status: 'deleted', reason: '탈퇴 처리' });

    expect(realtimeGateway.forceDisconnectUser).toHaveBeenCalledWith(targetUserId);
  });

  it('restoring a user to active does NOT force-disconnect any realtime socket', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValueOnce(actorAdminRecord).mockResolvedValueOnce(null);
    prisma.v1User.findUnique.mockResolvedValue(targetUser('suspended'));
    prisma.v1User.update.mockResolvedValue(targetUser('active'));

    const result = await service.changeUserStatus(actorAuthUser, targetUserId, {
      status: 'active',
      reason: '이의 제기 수용',
    });

    expect(result).toMatchObject({ userId: targetUserId, status: 'active' });
    expect(realtimeGateway.forceDisconnectUser).not.toHaveBeenCalled();
  });

  it('a realtime gateway failure is swallowed with a structured warn log and does not fail the status change', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValueOnce(actorAdminRecord).mockResolvedValueOnce(null);
    prisma.v1User.findUnique.mockResolvedValue(targetUser('active'));
    prisma.v1User.update.mockResolvedValue(targetUser('suspended'));
    const gatewayError = new Error('socket.io server unavailable');
    realtimeGateway.forceDisconnectUser.mockImplementation(() => {
      throw gatewayError;
    });

    await expect(
      service.changeUserStatus(actorAuthUser, targetUserId, { status: 'suspended', reason: '규정 위반' }),
    ).resolves.toMatchObject({ userId: targetUserId, status: 'suspended' });

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ userId: targetUserId, status: 'suspended', err: gatewayError }),
      expect.any(String),
    );
  });
});

describe('AdminService.changeMatchStatus completion boundary', () => {
  it('rejects direct admin completion before opening a transaction', async () => {
    const prisma = {
      v1AdminUser: { findUnique: jest.fn().mockResolvedValue(actorAdminRecord) },
      $transaction: jest.fn(),
    };
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AdminService,
        { provide: PrismaService, useValue: prisma },
        { provide: RealtimeGateway, useValue: { forceDisconnectUser: jest.fn() } },
        { provide: getLoggerToken(AdminService.name), useValue: { warn: jest.fn() } },
      ],
    }).compile();
    const service = module.get(AdminService);

    await expect(
      service.changeMatchStatus(actorAuthUser, 'match-1', { status: 'completed', reason: 'direct completion' }),
    ).rejects.toMatchObject({
      response: { code: 'MATCH_COMPLETION_ADMIN_FORBIDDEN' },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});

describe('AdminService.deleteUser — realtime disconnect side effect', () => {
  // deleteUser() is a separate mutation path from changeUserStatus() (a distinct
  // controller endpoint) that also lands on the disable-class accountStatus
  // ('deleted') — a Copilot review on PR #98 caught that the force-disconnect
  // fix above was applied to changeUserStatus() but not here, so a deleted
  // account kept receiving realtime notifications/chat until it reconnected.
  let service: AdminService;
  let prisma: {
    v1AdminUser: { findUnique: jest.Mock };
    v1User: { findUnique: jest.Mock; update: jest.Mock };
    v1AdminActionLog: { create: jest.Mock };
    v1StatusChangeLog: { create: jest.Mock };
    v1AuthIdentity: { findMany: jest.Mock; update: jest.Mock };
    v1UserProfile: { updateMany: jest.Mock };
    // finding #39: 탈퇴 시 사용자 단위 공개 기록 동의도 REVOKED로 함께 전환해야
    // 공개 기록 게이트(isParticipantPubliclyEligible)가 자연히 막아준다.
    v1UserRecordConsent: { updateMany: jest.Mock };
    v1PushSubscription: { deleteMany: jest.Mock };
    v1PushDevice: { deleteMany: jest.Mock };
    v1ChatUserBlock: { deleteMany: jest.Mock };
    v1UserRegion: { deleteMany: jest.Mock };
    v1UserSportPreference: { deleteMany: jest.Mock };
    v1SearchHistory: { deleteMany: jest.Mock };
    v1VerificationToken: { deleteMany: jest.Mock };
    v1AccessToken: { deleteMany: jest.Mock };
    v1UserOnboardingProgress: { updateMany: jest.Mock };
    // 계정 비활성화 시 팀 권한 검사·명단 정리가 이 모델들을 쓴다.
    v1TeamMembership: { findFirst: jest.Mock; findMany: jest.Mock; update: jest.Mock };
    v1TournamentPlayer: { findMany: jest.Mock; updateMany: jest.Mock };
    v1ScheduleAttendance: { findMany: jest.Mock };
    v1Team: { update: jest.Mock };
    $transaction: jest.Mock;
    $queryRaw: jest.Mock;
    $executeRaw: jest.Mock;
  };
  let realtimeGateway: { forceDisconnectUser: jest.Mock };
  let logger: { warn: jest.Mock; info: jest.Mock };
  let kakaoUnlink: { unlinkKeys: jest.Mock };

  function targetUser(accountStatus: string) {
    return { id: targetUserId, accountStatus, email: 'target@teameet.v1', phone: null, deletedAt: null };
  }

  beforeEach(async () => {
    prisma = {
      v1AdminUser: { findUnique: jest.fn() },
      v1User: { findUnique: jest.fn(), update: jest.fn() },
      v1AdminActionLog: { create: jest.fn().mockResolvedValue({ id: 'action-log-1' }) },
      v1StatusChangeLog: { create: jest.fn().mockResolvedValue({ id: 'status-log-1' }) },
      v1AuthIdentity: { findMany: jest.fn().mockResolvedValue([]), update: jest.fn() },
      v1UserProfile: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      v1UserRecordConsent: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      v1PushSubscription: { deleteMany: jest.fn().mockResolvedValue({ count: 1 }) },
      v1PushDevice: { deleteMany: jest.fn().mockResolvedValue({ count: 1 }) },
      v1ChatUserBlock: { deleteMany: jest.fn().mockResolvedValue({ count: 2 }) },
      v1UserRegion: { deleteMany: jest.fn().mockResolvedValue({ count: 1 }) },
      v1UserSportPreference: { deleteMany: jest.fn().mockResolvedValue({ count: 1 }) },
      v1SearchHistory: { deleteMany: jest.fn().mockResolvedValue({ count: 1 }) },
      v1VerificationToken: { deleteMany: jest.fn().mockResolvedValue({ count: 1 }) },
      v1AccessToken: { deleteMany: jest.fn().mockResolvedValue({ count: 2 }) },
      v1UserOnboardingProgress: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      v1TeamMembership: {
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        update: jest.fn().mockResolvedValue({}),
      },
      v1ScheduleAttendance: { findMany: jest.fn().mockResolvedValue([]) },
      v1TournamentPlayer: {
        findMany: jest.fn().mockResolvedValue([]),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      v1Team: { update: jest.fn().mockResolvedValue({}) },
      $transaction: jest.fn(),
      $queryRaw: jest.fn().mockResolvedValue([]),
      $executeRaw: jest.fn().mockResolvedValue(1),
    };

    const p = prisma;
    prisma.$transaction.mockImplementation(
      (
        cb: (
          tx: Pick<
            typeof p,
            'v1AdminUser' | 'v1User' | 'v1AdminActionLog' | 'v1StatusChangeLog' | 'v1AuthIdentity' | 'v1UserProfile' | 'v1UserRecordConsent' | 'v1PushSubscription' | 'v1PushDevice' | 'v1ChatUserBlock' | 'v1UserRegion' | 'v1UserSportPreference' | 'v1SearchHistory' | 'v1VerificationToken' | 'v1AccessToken' | 'v1UserOnboardingProgress' | 'v1TeamMembership' | 'v1Team' | 'v1TournamentPlayer' | 'v1ScheduleAttendance' | '$queryRaw' | '$executeRaw'
          >,
        ) => Promise<unknown>,
      ) =>
        cb({
          v1AdminUser: p.v1AdminUser,
          v1User: p.v1User,
          v1AdminActionLog: p.v1AdminActionLog,
          v1StatusChangeLog: p.v1StatusChangeLog,
          v1AuthIdentity: p.v1AuthIdentity,
          v1UserProfile: p.v1UserProfile,
          v1UserRecordConsent: p.v1UserRecordConsent,
          v1PushSubscription: p.v1PushSubscription,
          v1PushDevice: p.v1PushDevice,
          v1ChatUserBlock: p.v1ChatUserBlock,
          v1UserRegion: p.v1UserRegion,
          v1UserSportPreference: p.v1UserSportPreference,
          v1SearchHistory: p.v1SearchHistory,
          v1VerificationToken: p.v1VerificationToken,
          v1AccessToken: p.v1AccessToken,
          v1UserOnboardingProgress: p.v1UserOnboardingProgress,
          v1TeamMembership: p.v1TeamMembership,
          v1Team: p.v1Team,
          v1TournamentPlayer: p.v1TournamentPlayer,
          v1ScheduleAttendance: p.v1ScheduleAttendance,
          $queryRaw: p.$queryRaw,
          $executeRaw: p.$executeRaw,
        }),
    );

    realtimeGateway = { forceDisconnectUser: jest.fn() };
    logger = { warn: jest.fn(), info: jest.fn() };
    kakaoUnlink = { unlinkKeys: jest.fn().mockResolvedValue(undefined) };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AdminService,
        { provide: PrismaService, useValue: prisma },
        { provide: RealtimeGateway, useValue: realtimeGateway },
        { provide: KakaoUnlinkService, useValue: kakaoUnlink },
        { provide: getLoggerToken(AdminService.name), useValue: logger },
      ],
    }).compile();

    service = module.get(AdminService);
  });

  afterEach(() => jest.clearAllMocks());

  it('deleting a user via deleteUser() force-disconnects that user’s realtime socket after the transaction commits', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValueOnce(actorAdminRecord).mockResolvedValueOnce(null);
    prisma.v1User.findUnique.mockResolvedValue(targetUser('active'));
    prisma.v1User.update.mockResolvedValue(targetUser('deleted'));

    const result = await service.deleteUser(actorAuthUser, targetUserId, { reason: '이용약관 위반' });

    expect(result).toMatchObject({ userId: targetUserId, status: 'deleted' });
    expect(realtimeGateway.forceDisconnectUser).toHaveBeenCalledTimes(1);
    expect(realtimeGateway.forceDisconnectUser).toHaveBeenCalledWith(targetUserId);
  });

  it('deleteUser()가 탈퇴 계정의 공개 기록 동의를 REVOKED로 함께 전환한다 (finding #39)', async () => {
    // 동의 상태가 GRANTED로 남아 있으면 공개 기록 게이트(isParticipantPubliclyEligible,
    // public-consent.ts)가 탈퇴 후에도 그 사용자의 경기 기록을 계속 공개 후보로 취급한다.
    prisma.v1AdminUser.findUnique.mockResolvedValueOnce(actorAdminRecord).mockResolvedValueOnce(null);
    prisma.v1User.findUnique.mockResolvedValue(targetUser('active'));
    prisma.v1User.update.mockResolvedValue(targetUser('deleted'));

    await service.deleteUser(actorAuthUser, targetUserId, { reason: '이용약관 위반' });

    expect(prisma.v1UserRecordConsent.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: targetUserId, state: 'GRANTED' },
        data: expect.objectContaining({ state: 'REVOKED' }),
      }),
    );
  });

  it('deleteUser()가 웹 구독과 Android/iOS 기기 토큰을 영구 제거한다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValueOnce(actorAdminRecord).mockResolvedValueOnce(null);
    prisma.v1User.findUnique.mockResolvedValue(targetUser('active'));
    prisma.v1User.update.mockResolvedValue(targetUser('deleted'));

    await service.deleteUser(actorAuthUser, targetUserId, { reason: '계정 삭제 요청 처리' });

    expect(prisma.v1ChatUserBlock.deleteMany).toHaveBeenCalledWith({
      where: { OR: [{ blockerUserId: targetUserId }, { blockedUserId: targetUserId }] },
    });
    expect(prisma.v1PushSubscription.deleteMany).toHaveBeenCalledWith({
      where: { userId: targetUserId },
    });
    expect(prisma.v1PushDevice.deleteMany).toHaveBeenCalledWith({
      where: { userId: targetUserId },
    });
  });

  it('deleteUser()가 계정 운영용 기본 PII와 개인화 데이터를 제거한다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValueOnce(actorAdminRecord).mockResolvedValueOnce(null);
    prisma.v1User.findUnique.mockResolvedValue(targetUser('active'));
    prisma.v1User.update.mockResolvedValue(targetUser('deleted'));

    await service.deleteUser(actorAuthUser, targetUserId, { reason: '계정 삭제 요청 처리' });

    expect(prisma.v1UserProfile.updateMany).toHaveBeenCalledWith({
      where: { userId: targetUserId },
      data: expect.objectContaining({
        realName: null,
        gender: null,
        birthDate: null,
        displayRegion: null,
        profileImageUrl: null,
        visibility: 'private',
        tournamentRealNameVisible: false,
      }),
    });
    for (const model of [
      prisma.v1UserRegion,
      prisma.v1UserSportPreference,
      prisma.v1SearchHistory,
      prisma.v1VerificationToken,
      prisma.v1AccessToken,
    ]) {
      expect(model.deleteMany).toHaveBeenCalledWith({ where: { userId: targetUserId } });
    }
  });

  it('a realtime gateway failure during deleteUser() is swallowed with a structured warn log and does not fail the deletion', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValueOnce(actorAdminRecord).mockResolvedValueOnce(null);
    prisma.v1User.findUnique.mockResolvedValue(targetUser('active'));
    prisma.v1User.update.mockResolvedValue(targetUser('deleted'));
    const gatewayError = new Error('socket.io server unavailable');
    realtimeGateway.forceDisconnectUser.mockImplementation(() => {
      throw gatewayError;
    });

    await expect(
      service.deleteUser(actorAuthUser, targetUserId, { reason: '이용약관 위반' }),
    ).resolves.toMatchObject({ userId: targetUserId, status: 'deleted' });

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ userId: targetUserId, err: gatewayError }),
      expect.any(String),
    );
  });

  // The deletion core is shared with the automatic grace-period job; these pin what an operator's delete leaves behind.
  describe('what an operator delete records', () => {
    it('names the operator on the action log and the status log and answers with the log ids and deletedAt', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValueOnce(actorAdminRecord).mockResolvedValueOnce(null);
      prisma.v1User.findUnique.mockResolvedValue(targetUser('active'));
      prisma.v1User.update.mockResolvedValue(targetUser('deleted'));

      const result = await service.deleteUser(actorAuthUser, targetUserId, { reason: '계정 삭제 요청 처리' });

      expect(prisma.v1AdminActionLog.create).toHaveBeenCalledWith({
        data: {
          adminUserId: actorAdminRecord.id,
          action: 'user.delete',
          targetType: 'user',
          targetId: targetUserId,
          reason: '계정 삭제 요청 처리',
          beforeJson: { accountStatus: 'active', deletedAt: '', hasEmail: 'true', hasPhone: 'false' },
          afterJson: { accountStatus: 'deleted', deletedAt: expect.any(String), personalDataMasked: 'true' },
        },
      });
      expect(prisma.v1StatusChangeLog.create).toHaveBeenCalledWith({
        data: {
          targetType: 'user',
          targetId: targetUserId,
          fromStatus: 'active',
          toStatus: 'deleted',
          actorType: 'admin',
          adminUserId: actorAdminRecord.id,
          reason: '계정 삭제 요청 처리',
        },
      });
      expect(Object.keys(result)).toEqual([
        'userId',
        'previousStatus',
        'status',
        'actionLogId',
        'statusChangeLogId',
        'deletedAt',
      ]);
      expect(result).toMatchObject({
        userId: targetUserId,
        previousStatus: 'active',
        status: 'deleted',
        actionLogId: 'action-log-1',
        statusChangeLogId: 'status-log-1',
      });
    });

    it('clears the Kakao/Apple profile parked on the onboarding progress', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValueOnce(actorAdminRecord).mockResolvedValueOnce(null);
      prisma.v1User.findUnique.mockResolvedValue(targetUser('active'));
      prisma.v1User.update.mockResolvedValue(targetUser('deleted'));

      await service.deleteUser(actorAuthUser, targetUserId, { reason: '계정 삭제 요청 처리' });

      expect(prisma.v1UserOnboardingProgress.updateMany).toHaveBeenCalledWith({
        where: { userId: targetUserId },
        data: { draftJson: {} },
      });
    });

    it('replaces the email with its tombstone and frees the verification times', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValueOnce(actorAdminRecord).mockResolvedValueOnce(null);
      prisma.v1User.findUnique.mockResolvedValue(targetUser('active'));
      prisma.v1User.update.mockResolvedValue(targetUser('deleted'));

      await service.deleteUser(actorAuthUser, targetUserId, { reason: '계정 삭제 요청 처리' });

      expect(prisma.v1User.update).toHaveBeenCalledWith({
        where: { id: targetUserId },
        data: {
          accountStatus: 'deleted',
          deletedAt: expect.any(Date),
          email: `deleted+${targetUserId}@deleted.teameet.local`,
          phone: null,
          emailVerifiedAt: null,
          phoneVerifiedAt: null,
        },
      });
    });

    it('takes the target out of its teams as the operator', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValueOnce(actorAdminRecord).mockResolvedValueOnce(null);
      prisma.v1User.findUnique.mockResolvedValue(targetUser('active'));
      prisma.v1User.update.mockResolvedValue(targetUser('deleted'));
      prisma.v1TeamMembership.findMany.mockResolvedValue([{ id: 'membership-1', teamId: 'team-1', role: 'member' }]);

      await service.deleteUser(actorAuthUser, targetUserId, { reason: '계정 삭제 요청 처리' });

      expect(prisma.v1TeamMembership.update).toHaveBeenCalledWith({
        where: { id: 'membership-1' },
        data: { status: 'removed', removedByUserId: actorAuthUser.id, leftAt: expect.any(Date) },
      });
      expect(prisma.v1StatusChangeLog.create).toHaveBeenCalledWith({
        data: {
          targetType: 'team_membership',
          targetId: 'membership-1',
          fromStatus: 'active',
          toStatus: 'removed',
          actorType: 'admin',
          actorUserId: actorAuthUser.id,
          reason: '계정 삭제 요청 처리',
        },
      });
      expect(logger.info).toHaveBeenCalledWith({ userId: targetUserId, rosters: 0, teams: 1 }, expect.any(String));
    });

    it('refuses while the target still owns or manages a team, and writes nothing', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValueOnce(actorAdminRecord).mockResolvedValueOnce(null);
      prisma.v1User.findUnique.mockResolvedValue(targetUser('active'));
      prisma.v1TeamMembership.findFirst.mockResolvedValue({ role: 'owner', team: { id: 'team-1', name: '한강FC' } });

      await expect(
        service.deleteUser(actorAuthUser, targetUserId, { reason: '계정 삭제 요청 처리' }),
      ).rejects.toMatchObject({ response: { code: 'USER_HAS_TEAM_AUTHORITY' } });

      expect(prisma.v1User.update).not.toHaveBeenCalled();
      expect(prisma.v1AdminActionLog.create).not.toHaveBeenCalled();
      expect(prisma.v1StatusChangeLog.create).not.toHaveBeenCalled();
      expect(realtimeGateway.forceDisconnectUser).not.toHaveBeenCalled();
    });
  });
  describe('Kakao unlink after an operator delete', () => {
    const KAKAO_MEMBER_NUMBER = '9000000001';

    function arrangeDeletableTarget() {
      prisma.v1AdminUser.findUnique.mockResolvedValueOnce(actorAdminRecord).mockResolvedValueOnce(null);
      prisma.v1User.findUnique.mockResolvedValue(targetUser('active'));
      prisma.v1User.update.mockResolvedValue(targetUser('deleted'));
      prisma.v1AuthIdentity.findMany.mockResolvedValue([
        { id: 'identity-kakao', provider: 'kakao', providerUserKey: KAKAO_MEMBER_NUMBER },
        { id: 'identity-apple', provider: 'apple', providerUserKey: 'apple-subject' },
      ]);
    }

    it('asks Kakao once, after the deletion has been written, with the member number read before the key was replaced', async () => {
      arrangeDeletableTarget();
      const writtenWhenAsked: boolean[] = [];
      kakaoUnlink.unlinkKeys.mockImplementation(async () => {
        writtenWhenAsked.push(prisma.v1StatusChangeLog.create.mock.calls.length > 0);
      });

      await service.deleteUser(actorAuthUser, targetUserId, { reason: '계정 삭제 요청 처리' });

      expect(kakaoUnlink.unlinkKeys).toHaveBeenCalledTimes(1);
      expect(kakaoUnlink.unlinkKeys).toHaveBeenCalledWith(
        targetUserId,
        [{ identityId: 'identity-kakao', memberNumber: KAKAO_MEMBER_NUMBER }],
        'account_deleted',
      );
      expect(writtenWhenAsked).toEqual([true]);
      expect(prisma.v1AuthIdentity.update).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'identity-kakao' }, data: expect.objectContaining({ providerUserKey: `deleted:${targetUserId}:identity-kakao` }) }),
      );
    });

    it('keeps the targets out of the operator response', async () => {
      arrangeDeletableTarget();

      const result = await service.deleteUser(actorAuthUser, targetUserId, { reason: '계정 삭제 요청 처리' });

      expect(result).not.toHaveProperty('kakaoUnlinkTargets');
      expect(JSON.stringify(result)).not.toContain(KAKAO_MEMBER_NUMBER);
    });

    it('answers the operator even if the Kakao request never ends', async () => {
      arrangeDeletableTarget();
      kakaoUnlink.unlinkKeys.mockReturnValue(new Promise<void>(() => undefined));

      const outcome = await Promise.race([
        service.deleteUser(actorAuthUser, targetUserId, { reason: '계정 삭제 요청 처리' }),
        new Promise((resolve) => setTimeout(() => resolve('waited'), 100)),
      ]);

      expect(outcome).toMatchObject({ userId: targetUserId, status: 'deleted' });
    });

    it('does not ask Kakao when the deletion is refused', async () => {
      arrangeDeletableTarget();
      prisma.v1TeamMembership.findFirst.mockResolvedValue({ role: 'owner', team: { id: 'team-1', name: '한강FC' } });

      await expect(
        service.deleteUser(actorAuthUser, targetUserId, { reason: '계정 삭제 요청 처리' }),
      ).rejects.toMatchObject({ response: { code: 'USER_HAS_TEAM_AUTHORITY' } });

      expect(kakaoUnlink.unlinkKeys).not.toHaveBeenCalled();
    });
  });
});

// 매치·팀·팀매치 상태 변경은 로그의 "이전 상태"를 트랜잭션 **밖에서** 읽고 있었다 —
// 그 사이에 다른 조작이 커밋되면 실제와 다른 값이 감사 로그에 남는다. changeUserStatus 는
// 이미 트랜잭션 안에서 행을 잠그고 읽는데 이 셋만 빠져 있었다.
describe('AdminService.changeMatchStatus — 이전 상태를 트랜잭션 안에서 읽는다', () => {
  it('잠금 → 읽기 → 쓰기 순서로 진행하고, 읽은 값이 그대로 로그에 실린다', async () => {
    const prisma = {
      v1AdminUser: { findUnique: jest.fn().mockResolvedValue(actorAdminRecord) },
      v1AdminActionLog: { create: jest.fn().mockResolvedValue({ id: 'action-log-1' }) },
      v1StatusChangeLog: { create: jest.fn().mockResolvedValue({ id: 'status-log-1' }) },
      v1Match: {
        findUnique: jest.fn().mockResolvedValue({ id: 'match-1', status: 'recruiting' }),
        update: jest.fn().mockResolvedValue({ id: 'match-1', status: 'closed' }),
      },
      $queryRaw: jest.fn().mockResolvedValue([]),
      $transaction: jest.fn(),
    };
    const p = prisma;
    prisma.$transaction.mockImplementation((cb: (tx: unknown) => Promise<unknown>) =>
      cb({
        v1AdminActionLog: p.v1AdminActionLog,
        v1StatusChangeLog: p.v1StatusChangeLog,
        v1Match: p.v1Match,
        $queryRaw: p.$queryRaw,
      }),
    );

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AdminService,
        { provide: PrismaService, useValue: prisma },
        { provide: RealtimeGateway, useValue: { forceDisconnectUser: jest.fn() } },
        { provide: getLoggerToken(AdminService.name), useValue: { warn: jest.fn() } },
      ],
    }).compile();
    const service = module.get(AdminService);

    await service.changeMatchStatus(actorAuthUser, 'match-1', { status: 'closed', reason: '모집 마감' });

    const lock = prisma.$queryRaw.mock.invocationCallOrder[0];
    const read = prisma.v1Match.findUnique.mock.invocationCallOrder[0];
    const write = prisma.v1Match.update.mock.invocationCallOrder[0];
    expect(lock).toBeLessThan(read);
    expect(read).toBeLessThan(write);
    expect(prisma.v1StatusChangeLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ fromStatus: 'recruiting', toStatus: 'closed' }),
      }),
    );
  });
});

describe('AdminService.setMatchOnline', () => {
  function setup(adminRecord: unknown = actorAdminRecord, deletedAt: Date | null = null) {
    let match = { id: 'match-1', isOnline: false, deletedAt };
    const prisma = {
      v1AdminUser: { findUnique: jest.fn().mockResolvedValue(adminRecord) },
      v1Match: {
        findUnique: jest.fn().mockImplementation(async () => match),
        update: jest.fn().mockImplementation(async ({ data }: { data: { isOnline: boolean } }) => {
          match = { ...match, ...data };
          return match;
        }),
      },
      v1AdminActionLog: { create: jest.fn().mockResolvedValue({ id: 'audit-1' }) },
      $queryRaw: jest.fn().mockResolvedValue([]),
      $transaction: jest.fn(),
    };
    prisma.$transaction.mockImplementation((callback: (tx: unknown) => Promise<unknown>) => callback(prisma));
    return { service: new AdminService(prisma as never), prisma };
  }

  it('locks, updates and records before/after values once; repeating the same value is idempotent', async () => {
    const { service, prisma } = setup();

    await expect(service.setMatchOnline(actorAuthUser, 'match-1', { isOnline: true })).resolves.toMatchObject({
      matchId: 'match-1', isOnline: true, changed: true,
    });
    await expect(service.setMatchOnline(actorAuthUser, 'match-1', { isOnline: true })).resolves.toMatchObject({
      matchId: 'match-1', isOnline: true, changed: false,
    });

    expect(prisma.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(prisma.v1Match.findUnique.mock.invocationCallOrder[0]);
    expect(prisma.v1Match.update).toHaveBeenCalledTimes(1);
    expect(prisma.v1AdminActionLog.create).toHaveBeenCalledTimes(1);
    expect(prisma.v1AdminActionLog.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        action: 'match.online.update', targetType: 'match', targetId: 'match-1',
        beforeJson: { isOnline: false }, afterJson: { isOnline: true },
      }),
    }));
  });

  it('requires an active authorized admin before starting the transaction', async () => {
    const { service, prisma } = setup(null);

    await expect(service.setMatchOnline(actorAuthUser, 'match-1', { isOnline: true })).rejects.toMatchObject({ status: 403 });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('treats a soft-deleted match as missing and does not mutate or audit it', async () => {
    const { service, prisma } = setup(actorAdminRecord, new Date('2026-10-01T00:00:00.000Z'));

    await expect(service.setMatchOnline(actorAuthUser, 'match-1', { isOnline: true })).rejects.toMatchObject({ status: 404 });
    expect(prisma.v1Match.update).not.toHaveBeenCalled();
    expect(prisma.v1AdminActionLog.create).not.toHaveBeenCalled();
  });
});



describe('AdminService.changeTeamMatchStatus — competition ownership', () => {
  function setup(ownership: { leagueId: string | null; tournamentId: string | null }, overrides: Record<string, unknown> = {}) {
    const target = { id: 'fixture-1', status: 'matched', ...ownership, ...overrides };
    const prisma = {
      v1AdminUser: { findUnique: jest.fn().mockResolvedValue(actorAdminRecord) },
      v1TeamMatch: {
        findUnique: jest.fn().mockResolvedValue(target),
        update: jest.fn().mockImplementation(({ data }) => ({ ...target, ...data })),
      },
      v1TeamMatchApplication: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      v1TeamSchedule: { findMany: jest.fn().mockResolvedValue([]) },
      v1Game: { findUnique: jest.fn().mockResolvedValue(null), updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      v1AdminActionLog: { create: jest.fn().mockResolvedValue({ id: 'action-1' }) },
      v1StatusChangeLog: { create: jest.fn().mockResolvedValue({ id: 'status-1' }) },
      $queryRaw: jest.fn().mockResolvedValue([]),
      $transaction: jest.fn(),
    };
    prisma.$transaction.mockImplementation((callback) => callback(prisma));
    const service = new AdminService(prisma as never);
    return { service, prisma, target };
  }

  it.each([
    { leagueId: null, tournamentId: 'cup-1' },
    { leagueId: 'league-1', tournamentId: 'league-1' },
    { leagueId: 'league-1', tournamentId: null },
  ])('competition fixture cannot be reopened/cancelled through generic moderation: %j', async (ownership) => {
    for (const status of ['recruiting', 'cancelled', 'archived'] as const) {
      const { service, prisma, target } = setup(ownership);
      await expect(service.changeTeamMatchStatus(actorAuthUser, target.id, { status, reason: '운영 확인' })).rejects.toMatchObject({
        status: 409, response: { code: 'COMPETITION_TEAM_MATCH_STATUS_MANAGED' },
      });
      expect(target.status).toBe('matched');
      expect(prisma.v1TeamMatch.update).not.toHaveBeenCalled();
      expect(prisma.v1AdminActionLog.create).not.toHaveBeenCalled();
      expect(prisma.v1StatusChangeLog.create).not.toHaveBeenCalled();
    }
  });

  it('friendly moderation keeps both audit records', async () => {
    const { service, prisma } = setup({ leagueId: null, tournamentId: null });
    await expect(service.changeTeamMatchStatus(actorAuthUser, 'fixture-1', { status: 'cancelled', reason: '운영 확인' })).resolves.toMatchObject({
      teamMatchId: 'fixture-1', previousStatus: 'matched', status: 'cancelled', actionLogId: 'action-1', statusChangeLogId: 'status-1',
    });
    expect(prisma.v1StatusChangeLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ fromStatus: 'matched', toStatus: 'cancelled' }) }));
  });

  it('recruiting clears an elapsed deadline so a future unmatched recruitment actually reopens', async () => {
    const deadlineAt = new Date(Date.now() - 60_000);
    const { service, prisma } = setup({ leagueId: null, tournamentId: null }, {
      status: 'closed', startAt: new Date(Date.now() + 86_400_000), deadlineAt, approvedApplicantTeamId: null,
    });
    const result = await service.changeTeamMatchStatus(actorAuthUser, 'fixture-1', { status: 'recruiting', reason: '모집 재개' });
    expect(result).toMatchObject({ status: 'recruiting', previousStatus: 'closed' });
    expect(prisma.v1TeamMatch.update).toHaveBeenCalledWith({ where: { id: 'fixture-1' }, data: { status: 'recruiting', deadlineAt: null } });
    expect(prisma.v1AdminActionLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({
      beforeJson: { status: 'closed', deadlineAt: deadlineAt.toISOString() }, afterJson: { status: 'recruiting', deadlineAt: null },
    }) }));
  });

  it.each([
    { startAt: new Date(Date.now() - 60_000) },
    { status: 'cancelled' },
    { approvedApplicantTeamId: 'away-team' },
  ])('invalid recruiting transition fails without writes: %j', async (overrides) => {
    const { service, prisma } = setup({ leagueId: null, tournamentId: null }, {
      status: 'closed', startAt: new Date(Date.now() + 86_400_000), ...overrides,
    });
    await expect(service.changeTeamMatchStatus(actorAuthUser, 'fixture-1', { status: 'recruiting', reason: '모집 재개' })).rejects.toMatchObject({ response: { code: 'TEAM_MATCH_REOPEN_FORBIDDEN' } });
    expect(prisma.v1TeamMatch.update).not.toHaveBeenCalled();
  });

  it('a generic matched flip cannot fabricate a team assignment', async () => {
    const { service, prisma } = setup({ leagueId: null, tournamentId: null }, { status: 'recruiting' });
    await expect(service.changeTeamMatchStatus(actorAuthUser, 'fixture-1', { status: 'matched', reason: '확정' })).rejects.toMatchObject({ response: { code: 'TEAM_MATCH_ASSIGNMENT_REQUIRED' } });
    expect(prisma.v1TeamMatch.update).not.toHaveBeenCalled();
  });

  it.each([
    [{ state: 'LIVE', currentOfficialRevisionId: null }, 'TEAM_MATCH_ALREADY_STARTED'],
    [{ state: 'ENDED', currentOfficialRevisionId: 'revision-1' }, 'TEAM_MATCH_RESULT_OFFICIAL'],
  ])('game state/result cannot be bypassed by changing only the match status', async (game, code) => {
    const { service, prisma } = setup({ leagueId: null, tournamentId: null }, { status: 'recruiting', startAt: new Date(Date.now() + 86_400_000) });
    prisma.v1Game.findUnique.mockResolvedValue(game);
    await expect(service.changeTeamMatchStatus(actorAuthUser, 'fixture-1', { status: 'cancelled', reason: '운영 확인' })).rejects.toMatchObject({ response: { code } });
    expect(prisma.v1TeamMatch.update).not.toHaveBeenCalled();
  });
});

describe('operation audit lists', () => {
  const row = {
    id: 'audit-1',
    actorUserId: 'actor-1',
    action: 'TOURNAMENT_FIXTURE_RESET',
    resourceType: 'TEAM_MATCH',
    resourceId: 'fixture-1',
    reason: '점수를 잘못 입력했어요',
    before: null,
    after: null,
    createdAt: new Date('2026-05-18T09:00:00.000Z'),
    teamMatch: { title: 'A팀 vs B팀' },
  };

  function setup(audit: Omit<typeof row, 'reason'> & { reason: string | null } = row) {
    const prisma = {
      v1AdminUser: { findUnique: jest.fn().mockResolvedValue(actorAdminRecord) },
      v1OperationAudit: { findMany: jest.fn().mockResolvedValue([audit]), count: jest.fn().mockResolvedValue(1) },
    };
    return new AdminService(prisma as never);
  }

  it.each(['operationAudits', 'gameStartReverts'] as const)(
    '%s returns the recorded reason and the game name as separate fields',
    async (method) => {
      const result = await setup()[method](actorAuthUser, {});

      expect(result.items[0]).toMatchObject({ reason: '점수를 잘못 입력했어요', gameName: 'A팀 vs B팀' });
    },
  );

  it('shows the code the projection repair stores as its reason in words', async () => {
    const tx = { $executeRaw: jest.fn().mockResolvedValue(1) };
    await new GameResultProjectionWatermarkService().writeRepairAudit(
      tx as never,
      { id: 'claim-1' } as never,
      { revisionId: 'revision-1', sourceHash: 'hash-1' } as never,
    );
    const stored = tx.$executeRaw.mock.calls[0].find((value: unknown) => String(value).endsWith('claim-1'));

    const repaired = { ...row, action: 'GAME_PROJECTION_REPAIRED', reason: stored as string };
    const result = await setup(repaired).operationAudits(actorAuthUser, {});

    expect(result.items[0].reason).toBe('자동 처리');
  });

  it('keeps a reason a person typed even when it starts like the repair code', async () => {
    const result = await setup({ ...row, reason: 'outbox: 재처리 요청' }).operationAudits(actorAuthUser, {});

    expect(result.items[0].reason).toBe('outbox: 재처리 요청');
  });

  it('forwards from/to date bounds and case-insensitive q filters across all 4 audit log endpoints', async () => {
    const prisma = {
      v1AdminUser: { findUnique: jest.fn().mockResolvedValue(actorAdminRecord) },
      v1AdminActionLog: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) },
      v1OperationAudit: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) },
      v1StatusChangeLog: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) },
    };
    const service = new AdminService(prisma as never);
    const from = '2026-12-01T00:00:00+09:00';
    const to = '2026-12-31T23:59:59.999+09:00';
    const expectedRange = { gte: new Date(from), lte: new Date(to) };

    await service.actionLogs(actorAuthUser, { from, to, q: '  suspend  ' });
    expect(prisma.v1AdminActionLog.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          createdAt: expectedRange,
          OR: [
            { targetId: { contains: 'suspend', mode: 'insensitive' } },
            { action: { contains: 'suspend', mode: 'insensitive' } },
            { reason: { contains: 'suspend', mode: 'insensitive' } },
          ],
        }),
      }),
    );

    await service.operationAudits(actorAuthUser, { from, to, q: 'fixture-1' });
    expect(prisma.v1OperationAudit.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          createdAt: expectedRange,
          OR: [
            { resourceId: { contains: 'fixture-1', mode: 'insensitive' } },
            { action: { contains: 'fixture-1', mode: 'insensitive' } },
            { reason: { contains: 'fixture-1', mode: 'insensitive' } },
          ],
        }),
      }),
    );

    await service.gameStartReverts(actorAuthUser, { from, to, q: 'game-9' });
    expect(prisma.v1OperationAudit.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          action: 'GAME_REVERT_START',
          resourceType: 'GAME',
          createdAt: expectedRange,
          OR: [
            { resourceId: { contains: 'game-9', mode: 'insensitive' } },
            { reason: { contains: 'game-9', mode: 'insensitive' } },
          ],
        }),
      }),
    );

    await service.statusChangeLogs(actorAuthUser, { from, to, q: 'suspended' });
    expect(prisma.v1StatusChangeLog.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          createdAt: expectedRange,
          OR: [
            { targetId: { contains: 'suspended', mode: 'insensitive' } },
            { reason: { contains: 'suspended', mode: 'insensitive' } },
            { fromStatus: { contains: 'suspended', mode: 'insensitive' } },
            { toStatus: { contains: 'suspended', mode: 'insensitive' } },
          ],
        }),
      }),
    );
  });

  it('omits createdAt and OR filters when from, to, and q are blank', async () => {
    const prisma = {
      v1AdminUser: { findUnique: jest.fn().mockResolvedValue(actorAdminRecord) },
      v1AdminActionLog: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) },
    };
    const service = new AdminService(prisma as never);

    await service.actionLogs(actorAuthUser, { q: '   ' });
    expect(prisma.v1AdminActionLog.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {},
      }),
    );
  });
});
