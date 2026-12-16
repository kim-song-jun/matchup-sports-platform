/**
 * admin-mgmt.service.spec.ts
 *
 * Contract tests for owner-only admin management and the owner-access
 * invariants shared with user status/deletion mutations.
 *
 * Each test validates observable behaviour (returned data shape or thrown error).
 * No mock is asserted for its own sake.
 */

import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { PrismaService } from '../prisma/prisma.service';
import { AdminService } from './admin.service';

// ─── Shared fixtures ──────────────────────────────────────────────────────────

const ownerAuthUser = {
  id: 'owner-user-id',
  email: 'admin@teameet.v1',
  accountStatus: 'active' as const,
  onboardingStatus: 'completed' as const,
};

const opsAuthUser = {
  id: 'ops-user-id',
  email: 'ops@teameet.v1',
  accountStatus: 'active' as const,
  onboardingStatus: 'completed' as const,
};

const supportAuthUser = {
  id: 'support-user-id',
  email: 'support@teameet.v1',
  accountStatus: 'active' as const,
  onboardingStatus: 'completed' as const,
};

const ownerAdminRecord = {
  id: 'owner-admin-record-id',
  userId: 'owner-user-id',
  adminRole: 'owner' as const,
  status: 'active' as const,
  grantedByAdminUserId: null,
  grantedAt: new Date('2026-01-01T00:00:00.000Z'),
  revokedAt: null,
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  user: { accountStatus: 'active' as const },
};

const opsAdminRecord = {
  id: 'ops-admin-record-id',
  userId: 'ops-user-id',
  adminRole: 'ops' as const,
  status: 'active' as const,
  grantedByAdminUserId: 'owner-user-id',
  grantedAt: new Date('2026-01-15T00:00:00.000Z'),
  revokedAt: null,
  createdAt: new Date('2026-01-15T00:00:00.000Z'),
  updatedAt: new Date('2026-01-15T00:00:00.000Z'),
  user: { accountStatus: 'active' as const },
};

const supportAdminRecord = {
  id: 'support-admin-record-id',
  userId: 'support-user-id',
  adminRole: 'support' as const,
  status: 'active' as const,
  grantedByAdminUserId: 'owner-user-id',
  grantedAt: new Date('2026-01-20T00:00:00.000Z'),
  revokedAt: null,
  createdAt: new Date('2026-01-20T00:00:00.000Z'),
  updatedAt: new Date('2026-01-20T00:00:00.000Z'),
  user: { accountStatus: 'active' as const },
};

function withUser(
  record: typeof opsAdminRecord | typeof ownerAdminRecord,
  email = 'ops@teameet.v1',
  nickname = '운영자',
) {
  return {
    ...record,
    user: {
      email,
      profile: { nickname, displayName: nickname },
    },
  };
}

// ─── Test setup ───────────────────────────────────────────────────────────────

describe('AdminService — admin-management (owner-only)', () => {
  let service: AdminService;
  let prisma: {
    v1AdminUser: {
      findUnique: jest.Mock;
      findMany: jest.Mock;
      groupBy: jest.Mock;
      count: jest.Mock;
      create: jest.Mock;
      update: jest.Mock;
    };
    v1User: { findUnique: jest.Mock; update: jest.Mock };
    v1AuthIdentity: { findMany: jest.Mock; update: jest.Mock };
    v1UserProfile: { updateMany: jest.Mock };
    v1AdminActionLog: { create: jest.Mock };
    v1Match: { findMany: jest.Mock; findUnique: jest.Mock };
    v1Team: { findMany: jest.Mock; findUnique: jest.Mock; update: jest.Mock };
    // 계정 비활성화 시 팀 권한 검사·명단 정리가 이 모델들을 쓴다.
    v1TeamMembership: { findFirst: jest.Mock; findMany: jest.Mock; update: jest.Mock };
    v1TournamentPlayer: { findMany: jest.Mock; updateMany: jest.Mock };
    v1TeamMatch: { findMany: jest.Mock; findUnique: jest.Mock };
    v1StatusChangeLog: { findMany: jest.Mock; create: jest.Mock };
    $transaction: jest.Mock;
    $queryRaw: jest.Mock;
  };

  beforeEach(async () => {
    prisma = {
      v1AdminUser: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
        groupBy: jest.fn().mockResolvedValue([]),
        count: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
      v1User: { findUnique: jest.fn(), update: jest.fn() },
      v1AuthIdentity: { findMany: jest.fn().mockResolvedValue([]), update: jest.fn() },
      v1UserProfile: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      v1AdminActionLog: { create: jest.fn().mockResolvedValue({ id: 'log-1' }) },
      v1Match: { findMany: jest.fn(), findUnique: jest.fn() },
      v1Team: { findMany: jest.fn(), findUnique: jest.fn(), update: jest.fn().mockResolvedValue({}) },
      v1TeamMembership: {
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        update: jest.fn().mockResolvedValue({}),
      },
      v1TournamentPlayer: {
        findMany: jest.fn().mockResolvedValue([]),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      v1TeamMatch: { findMany: jest.fn(), findUnique: jest.fn() },
      v1StatusChangeLog: { findMany: jest.fn(), create: jest.fn().mockResolvedValue({ id: 'status-log-1' }) },
      $transaction: jest.fn(),
      $queryRaw: jest.fn().mockResolvedValue([]),
    };

    // $transaction executes the callback with a tx proxy that delegates back to
    // the same mock model objects so individual model mock assertions still work.
    const p = prisma;
    (prisma.$transaction as jest.Mock).mockImplementation(
      (
        cb: (
          tx: Pick<
            typeof p,
            | 'v1AdminUser'
            | 'v1User'
            | 'v1AuthIdentity'
            | 'v1UserProfile'
            | 'v1AdminActionLog'
            | 'v1StatusChangeLog'
            | 'v1TeamMembership'
            | 'v1Team'
            | 'v1TournamentPlayer'
            | '$queryRaw'
          >,
        ) => Promise<unknown>,
      ) =>
        cb({
          v1AdminUser: p.v1AdminUser,
          v1User: p.v1User,
          v1AuthIdentity: p.v1AuthIdentity,
          v1UserProfile: p.v1UserProfile,
          v1AdminActionLog: p.v1AdminActionLog,
          v1StatusChangeLog: p.v1StatusChangeLog,
          v1TeamMembership: p.v1TeamMembership,
          v1Team: p.v1Team,
          v1TournamentPlayer: p.v1TournamentPlayer,
          $queryRaw: p.$queryRaw,
        }),
    );

    const module: TestingModule = await Test.createTestingModule({
      providers: [AdminService, { provide: PrismaService, useValue: prisma }],
    }).compile();

    service = module.get(AdminService);
  });

  afterEach(() => jest.clearAllMocks());

  // ─── Owner guard (getOwnerAdmin) ─────────────────────────────────────────

  describe('owner guard rejects non-owner callers', () => {
    it('listAdmins: ops admin → 403 PERMISSION_DENIED', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
      await expect(service.listAdmins(opsAuthUser, {})).rejects.toThrow(ForbiddenException);
      await expect(service.listAdmins(opsAuthUser, {})).rejects.toMatchObject({
        response: { code: 'PERMISSION_DENIED' },
      });
    });

    it('listAdmins: support admin → 403 PERMISSION_DENIED', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(supportAdminRecord);
      await expect(service.listAdmins(supportAuthUser, {})).rejects.toThrow(ForbiddenException);
    });

    it('listAdmins: non-admin → 403 PERMISSION_DENIED', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(null);
      await expect(
        service.listAdmins(
          { id: 'random-id', email: 'x@y.com', accountStatus: 'active', onboardingStatus: 'completed' },
          {},
        ),
      ).rejects.toThrow(ForbiddenException);
    });

    it('listAdmins: active admin row with inactive linked user → 403 PERMISSION_DENIED', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue({
        ...ownerAdminRecord,
        user: { accountStatus: 'withdrawal_pending' },
      });

      await expect(service.listAdmins(ownerAuthUser, {})).rejects.toMatchObject({
        response: { code: 'PERMISSION_DENIED' },
      });
      expect(prisma.v1AdminUser.findMany).not.toHaveBeenCalled();
    });

    it('grantAdmin: ops admin → 403', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
      await expect(
        service.grantAdmin(opsAuthUser, { userId: 'u-new', adminRole: 'support', reason: 'test' }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('updateAdmin: support admin → 403', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(supportAdminRecord);
      await expect(
        service.updateAdmin(supportAuthUser, 'u-ops', { reason: 'test' }),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  // ─── listAdmins ──────────────────────────────────────────────────────────

  describe('listAdmins', () => {
    it('returns items with correct row shape', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
      prisma.v1AdminUser.findMany.mockResolvedValue([withUser(opsAdminRecord)]);
      prisma.v1AdminUser.groupBy.mockResolvedValue([
        { status: 'active', _count: { _all: 3 } },
        { status: 'revoked', _count: { _all: 1 } },
      ]);

      const result = await service.listAdmins(ownerAuthUser, {});

      expect(result.items).toHaveLength(1);
      expect(result.items[0]).toMatchObject({
        adminUserId: 'ops-admin-record-id',
        userId: 'ops-user-id',
        nickname: '운영자',
        displayName: '운영자',
        email: 'ops@teameet.v1',
        adminRole: 'ops',
        status: 'active',
        grantedByAdminUserId: 'owner-user-id',
        revokedAt: null,
      });
      expect(result.pageInfo).toEqual({
        nextCursor: null,
        hasNext: false,
        hasPrev: false,
        page: 1,
        limit: 20,
        total: 4,
        totalPages: 1,
      });
      expect(result.summary).toEqual({
        total: 4,
        byStatus: { active: 3, suspended: 0, revoked: 1 },
      });
    });

    it('passes status filter to Prisma where', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
      prisma.v1AdminUser.findMany.mockResolvedValue([]);
      await service.listAdmins(ownerAuthUser, { status: 'revoked' });

      const call = prisma.v1AdminUser.findMany.mock.calls[0][0] as { where: Record<string, unknown> };
      expect(call.where).toEqual({ status: 'revoked', rosterRemovedAt: null });
      expect(prisma.v1AdminUser.groupBy).toHaveBeenCalledWith(expect.objectContaining({
        where: { rosterRemovedAt: null },
      }));
    });

    it('returns hasNext=true and nextCursor when rows exceed limit', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
      const rows = Array.from({ length: 6 }, (_, i) =>
        withUser({ ...opsAdminRecord, id: `au-${i + 1}` }),
      );
      prisma.v1AdminUser.findMany.mockResolvedValue(rows);

      const result = await service.listAdmins(ownerAuthUser, { limit: 5 });

      expect(result.pageInfo.hasNext).toBe(true);
      expect(result.pageInfo.nextCursor).toBe('au-5');
      expect(result.items).toHaveLength(5);
    });

    it('passes cursor to Prisma when provided', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
      prisma.v1AdminUser.findMany.mockResolvedValue([]);
      await service.listAdmins(ownerAuthUser, { cursor: 'some-cursor-id' });

      const call = prisma.v1AdminUser.findMany.mock.calls[0][0] as Record<string, unknown>;
      expect(call).toMatchObject({ cursor: { id: 'some-cursor-id' }, skip: 1 });
    });
  });

  // ─── grantAdmin ──────────────────────────────────────────────────────────

  describe('removeAdminFromRoster', () => {
    it('records the removal against the target user while retaining the admin row', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValueOnce(ownerAdminRecord)
        .mockResolvedValueOnce({ ...opsAdminRecord, status: 'revoked' });
      await service.removeAdminFromRoster(ownerAuthUser, opsAdminRecord.userId);
      expect(prisma.v1AdminUser.update).toHaveBeenCalledWith({
        where: { id: opsAdminRecord.id }, data: { rosterRemovedAt: expect.any(Date) },
      });
      expect(prisma.v1AdminActionLog.create).toHaveBeenCalledWith({ data: expect.objectContaining({
        action: 'admin.roster.remove', adminUserId: ownerAdminRecord.id, targetId: opsAdminRecord.userId,
      }) });
    });

    it('rejects removal after a concurrent regrant', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValueOnce(ownerAdminRecord).mockResolvedValueOnce(opsAdminRecord);
      await expect(service.removeAdminFromRoster(ownerAuthUser, opsAdminRecord.userId))
        .rejects.toMatchObject({ response: { code: 'ADMIN_ROSTER_REMOVE_DENIED' } });
      expect(prisma.v1AdminUser.update).not.toHaveBeenCalled();
    });
  });

  describe('grantAdmin', () => {
    it('creates a new admin row and returns correct shape', async () => {
      // owner auth check
      prisma.v1AdminUser.findUnique
        .mockResolvedValueOnce(ownerAdminRecord) // getOwnerAdmin
        .mockResolvedValueOnce(null); // existing admin check → no row
      prisma.v1User.findUnique.mockResolvedValue({ id: 'u-new', email: 'new@teameet.v1', accountStatus: 'active' });

      const created = { ...opsAdminRecord, id: 'au-new', userId: 'u-new' };
      prisma.v1AdminUser.create.mockResolvedValue(withUser(created, 'new@teameet.v1', '신규'));

      const result = await service.grantAdmin(ownerAuthUser, {
        userId: 'u-new',
        adminRole: 'ops',
        reason: '운영팀 합류',
      });

      expect(result.adminUserId).toBe('au-new');
      expect(result.adminRole).toBe('ops');
      expect(result.status).toBe('active');
      expect(prisma.v1AdminUser.create).toHaveBeenCalledTimes(1);
      expect(prisma.v1AdminActionLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            action: 'admin.grant',
            targetType: 'admin',
            targetId: 'u-new',
          }),
        }),
      );
    });

    it('returns 404 NOT_FOUND when target user does not exist', async () => {
      // grantAdmin: findUnique(owner check) → ownerAdminRecord, then v1User.findUnique → null → throws
      // The existing admin findUnique is never reached when user is missing.
      prisma.v1AdminUser.findUnique
        .mockResolvedValueOnce(ownerAdminRecord) // getOwnerAdmin (1st call)
        .mockResolvedValueOnce(ownerAdminRecord); // getOwnerAdmin (2nd call)
      prisma.v1User.findUnique.mockResolvedValue(null); // target user missing

      await expect(
        service.grantAdmin(ownerAuthUser, { userId: 'u-ghost', adminRole: 'ops', reason: 'test' }),
      ).rejects.toThrow(NotFoundException);
      await expect(
        service.grantAdmin(ownerAuthUser, { userId: 'u-ghost', adminRole: 'ops', reason: 'test' }),
      ).rejects.toMatchObject({ response: { code: 'NOT_FOUND' } });
    });

    it('rejects granting admin access to an inactive user after locking the user row', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValueOnce(ownerAdminRecord);
      prisma.v1User.findUnique.mockResolvedValue({ id: 'u-pending', accountStatus: 'withdrawal_pending' });

      await expect(
        service.grantAdmin(ownerAuthUser, { userId: 'u-pending', adminRole: 'ops', reason: 'test' }),
      ).rejects.toMatchObject({ response: { code: 'ADMIN_ACCOUNT_INACTIVE' } });
      expect(
        prisma.$queryRaw.mock.calls.some(
          ([sql, userId]: [TemplateStringsArray, string]) =>
            sql.join('').includes('FROM "v1_users"') && userId === 'u-pending',
        ),
      ).toBe(true);
      expect(prisma.v1AdminUser.create).not.toHaveBeenCalled();
      expect(prisma.v1AdminUser.update).not.toHaveBeenCalled();
    });

    it('returns 409 ALREADY_ADMIN when target is already an active admin', async () => {
      prisma.v1AdminUser.findUnique
        .mockResolvedValueOnce(ownerAdminRecord) // getOwnerAdmin
        .mockResolvedValueOnce(opsAdminRecord) // existing → active!
        .mockResolvedValueOnce(ownerAdminRecord) // getOwnerAdmin (second call)
        .mockResolvedValueOnce(opsAdminRecord); // existing → active! (second call)
      prisma.v1User.findUnique.mockResolvedValue({ id: 'ops-user-id', accountStatus: 'active' });

      await expect(
        service.grantAdmin(ownerAuthUser, { userId: 'ops-user-id', adminRole: 'support', reason: 'test' }),
      ).rejects.toThrow(ConflictException);
      await expect(
        service.grantAdmin(ownerAuthUser, { userId: 'ops-user-id', adminRole: 'support', reason: 'test' }),
      ).rejects.toMatchObject({ response: { code: 'ALREADY_ADMIN' } });
    });

    it('reactivates a revoked admin row instead of creating a new one', async () => {
      const revokedRow = { ...opsAdminRecord, status: 'revoked' as const, revokedAt: new Date() };
      prisma.v1AdminUser.findUnique
        .mockResolvedValueOnce(ownerAdminRecord) // getOwnerAdmin
        .mockResolvedValueOnce(revokedRow); // existing → revoked
      prisma.v1User.findUnique.mockResolvedValue({ id: 'ops-user-id', accountStatus: 'active' });

      const reactivated = { ...opsAdminRecord, status: 'active' as const, revokedAt: null };
      prisma.v1AdminUser.update.mockResolvedValue(withUser(reactivated));

      await service.grantAdmin(ownerAuthUser, {
        userId: 'ops-user-id',
        adminRole: 'ops',
        reason: '재활성',
      });

      expect(prisma.v1AdminUser.update).toHaveBeenCalledTimes(1);
      expect(prisma.v1AdminUser.create).not.toHaveBeenCalled();
    });

    it('writes action log with action=admin.grant', async () => {
      prisma.v1AdminUser.findUnique
        .mockResolvedValueOnce(ownerAdminRecord)
        .mockResolvedValueOnce(null);
      prisma.v1User.findUnique.mockResolvedValue({ id: 'u-new', accountStatus: 'active' });
      prisma.v1AdminUser.create.mockResolvedValue(
        withUser({ ...opsAdminRecord, id: 'au-new', userId: 'u-new' }),
      );

      await service.grantAdmin(ownerAuthUser, { userId: 'u-new', adminRole: 'ops', reason: '합류' });

      expect(prisma.v1AdminActionLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ action: 'admin.grant' }),
        }),
      );
    });
  });

  // ─── updateAdmin ─────────────────────────────────────────────────────────

  describe('updateAdmin', () => {
    it('returns 404 NOT_FOUND when target admin does not exist', async () => {
      prisma.v1AdminUser.findUnique
        .mockResolvedValueOnce(ownerAdminRecord) // getOwnerAdmin
        .mockResolvedValueOnce(null) // target lookup → not found
        .mockResolvedValueOnce(ownerAdminRecord) // getOwnerAdmin (second call)
        .mockResolvedValueOnce(null); // target lookup → not found (second call)

      await expect(
        service.updateAdmin(ownerAuthUser, 'ghost-user-id', { reason: 'test' }),
      ).rejects.toThrow(NotFoundException);
      await expect(
        service.updateAdmin(ownerAuthUser, 'ghost-user-id', { reason: 'test' }),
      ).rejects.toMatchObject({ response: { code: 'NOT_FOUND' } });
    });

    it('returns 409 SELF_MODIFICATION when owner tries to modify their own record', async () => {
      prisma.v1AdminUser.findUnique
        .mockResolvedValueOnce(ownerAdminRecord) // getOwnerAdmin (actor)
        .mockResolvedValueOnce(ownerAdminRecord) // target lookup → same userId!
        .mockResolvedValueOnce(ownerAdminRecord)
        .mockResolvedValueOnce(ownerAdminRecord);

      await expect(
        service.updateAdmin(ownerAuthUser, 'owner-user-id', { adminRole: 'ops', reason: 'self' }),
      ).rejects.toThrow(ConflictException);
      await expect(
        service.updateAdmin(ownerAuthUser, 'owner-user-id', { adminRole: 'ops', reason: 'self' }),
      ).rejects.toMatchObject({ response: { code: 'SELF_MODIFICATION' } });
    });

    it('returns 409 LAST_OWNER when attempting to demote the only active owner', async () => {
      const otherOwnerRecord = { ...ownerAdminRecord, id: 'other-owner-id', userId: 'other-owner-uid' };
      prisma.v1AdminUser.findUnique
        .mockResolvedValueOnce(ownerAdminRecord) // actor = owner
        .mockResolvedValueOnce(otherOwnerRecord) // target = also owner
        .mockResolvedValueOnce(ownerAdminRecord)
        .mockResolvedValueOnce(otherOwnerRecord);
      prisma.v1AdminUser.count.mockResolvedValue(0); // no other active owner

      await expect(
        service.updateAdmin(ownerAuthUser, 'other-owner-uid', { adminRole: 'ops', reason: 'demote' }),
      ).rejects.toThrow(ConflictException);
      await expect(
        service.updateAdmin(ownerAuthUser, 'other-owner-uid', { adminRole: 'ops', reason: 'demote' }),
      ).rejects.toMatchObject({ response: { code: 'LAST_OWNER' } });
    });

    it('returns 409 LAST_OWNER when attempting to revoke the only active owner', async () => {
      const otherOwnerRecord = { ...ownerAdminRecord, id: 'other-owner-id', userId: 'other-owner-uid' };
      prisma.v1AdminUser.findUnique
        .mockResolvedValueOnce(ownerAdminRecord)
        .mockResolvedValueOnce(otherOwnerRecord)
        .mockResolvedValueOnce(ownerAdminRecord)
        .mockResolvedValueOnce(otherOwnerRecord);
      prisma.v1AdminUser.count.mockResolvedValue(0);

      await expect(
        service.updateAdmin(ownerAuthUser, 'other-owner-uid', { status: 'revoked', reason: 'revoke' }),
      ).rejects.toThrow(ConflictException);
      await expect(
        service.updateAdmin(ownerAuthUser, 'other-owner-uid', { status: 'revoked', reason: 'revoke' }),
      ).rejects.toMatchObject({ response: { code: 'LAST_OWNER' } });
    });

    it('allows revoking a non-last owner when multiple owners exist', async () => {
      const otherOwnerRecord = { ...ownerAdminRecord, id: 'other-owner-id', userId: 'other-owner-uid' };
      prisma.v1AdminUser.findUnique
        .mockResolvedValueOnce(ownerAdminRecord)
        .mockResolvedValueOnce(otherOwnerRecord);
      prisma.v1AdminUser.count.mockResolvedValue(1); // one other active owner

      const updated = {
        ...otherOwnerRecord,
        status: 'revoked' as const,
        revokedAt: new Date(),
        user: { email: 'other@teameet.v1', profile: { nickname: '기타운영자', displayName: '기타운영자' } },
      };
      prisma.v1AdminUser.update.mockResolvedValue(updated);

      const result = await service.updateAdmin(ownerAuthUser, 'other-owner-uid', {
        status: 'revoked',
        reason: '퇴직',
      });

      expect(result.status).toBe('revoked');
      expect(result.revokedAt).not.toBeNull();
    });

    it('changes role from ops to support and writes admin.update action log', async () => {
      prisma.v1AdminUser.findUnique
        .mockResolvedValueOnce(ownerAdminRecord)
        .mockResolvedValueOnce(opsAdminRecord);

      const updated = {
        ...opsAdminRecord,
        adminRole: 'support' as const,
        user: { email: 'ops@teameet.v1', profile: { nickname: '운영자', displayName: '운영자' } },
      };
      prisma.v1AdminUser.update.mockResolvedValue(updated);

      const result = await service.updateAdmin(ownerAuthUser, 'ops-user-id', {
        adminRole: 'support',
        reason: '역할 조정',
      });

      expect(result.adminRole).toBe('support');
      expect(prisma.v1AdminActionLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ action: 'admin.update' }),
        }),
      );
    });

    it('sets action to admin.revoke when status transitions to revoked', async () => {
      prisma.v1AdminUser.findUnique
        .mockResolvedValueOnce(ownerAdminRecord)
        .mockResolvedValueOnce(opsAdminRecord);

      const revokedRow = {
        ...opsAdminRecord,
        status: 'revoked' as const,
        revokedAt: new Date(),
        user: { email: 'ops@teameet.v1', profile: { nickname: '운영자', displayName: '운영자' } },
      };
      prisma.v1AdminUser.update.mockResolvedValue(revokedRow);

      const result = await service.updateAdmin(ownerAuthUser, 'ops-user-id', {
        status: 'revoked',
        reason: '계약 종료',
      });

      expect(result.status).toBe('revoked');
      expect(result.revokedAt).not.toBeNull();
      expect(prisma.v1AdminActionLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ action: 'admin.revoke' }),
        }),
      );
    });

    it('clears revokedAt when reactivating (status → active)', async () => {
      const revokedOps = { ...opsAdminRecord, status: 'revoked' as const, revokedAt: new Date() };
      prisma.v1AdminUser.findUnique
        .mockResolvedValueOnce(ownerAdminRecord)
        .mockResolvedValueOnce(revokedOps);
      prisma.v1User.findUnique.mockResolvedValue({ id: 'ops-user-id', accountStatus: 'active' });

      const reactivated = {
        ...opsAdminRecord,
        status: 'active' as const,
        revokedAt: null,
        user: { email: 'ops@teameet.v1', profile: { nickname: '운영자', displayName: '운영자' } },
      };
      prisma.v1AdminUser.update.mockResolvedValue(reactivated);

      const result = await service.updateAdmin(ownerAuthUser, 'ops-user-id', {
        status: 'active',
        reason: '복직',
      });

      expect(result.status).toBe('active');
      expect(result.revokedAt).toBeNull();

      const updateCall = prisma.v1AdminUser.update.mock.calls[0][0] as {
        data: { revokedAt?: null };
      };
      expect(updateCall.data.revokedAt).toBeNull();
    });

    it('rejects reactivating admin access while the underlying user is inactive', async () => {
      const revokedOps = { ...opsAdminRecord, status: 'revoked' as const, revokedAt: new Date() };
      prisma.v1AdminUser.findUnique
        .mockResolvedValueOnce(ownerAdminRecord)
        .mockResolvedValueOnce(revokedOps);
      prisma.v1User.findUnique.mockResolvedValue({
        id: 'ops-user-id',
        accountStatus: 'withdrawal_pending',
      });

      await expect(
        service.updateAdmin(ownerAuthUser, 'ops-user-id', { status: 'active', reason: 'reactivate' }),
      ).rejects.toMatchObject({ response: { code: 'ADMIN_ACCOUNT_INACTIVE' } });
      expect(prisma.v1AdminUser.update).not.toHaveBeenCalled();
      expect(prisma.v1AdminActionLog.create).not.toHaveBeenCalled();
    });

    it('rejects when the owner actor was demoted before the locked transaction check', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValueOnce({ ...ownerAdminRecord, adminRole: 'ops' });

      await expect(
        service.updateAdmin(ownerAuthUser, 'ops-user-id', { adminRole: 'support', reason: 'stale actor' }),
      ).rejects.toMatchObject({ response: { code: 'PERMISSION_DENIED' } });
      expect(prisma.v1AdminUser.update).not.toHaveBeenCalled();
      expect(prisma.v1AdminActionLog.create).not.toHaveBeenCalled();
    });

    it('rejects when the actor admin was revoked before the locked transaction check', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValueOnce({ ...ownerAdminRecord, status: 'revoked' });

      await expect(
        service.grantAdmin(ownerAuthUser, { userId: 'u-new', adminRole: 'ops', reason: 'stale actor' }),
      ).rejects.toMatchObject({ response: { code: 'PERMISSION_DENIED' } });
      expect(prisma.v1AdminUser.create).not.toHaveBeenCalled();
      expect(prisma.v1AdminUser.update).not.toHaveBeenCalled();
      expect(prisma.v1AdminActionLog.create).not.toHaveBeenCalled();
    });

    it('rejects when the actor user account is no longer active at transaction time', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValueOnce({
        ...ownerAdminRecord,
        user: { accountStatus: 'withdrawal_pending' },
      });

      await expect(
        service.updateAdmin(ownerAuthUser, 'ops-user-id', { adminRole: 'support', reason: 'stale user' }),
      ).rejects.toMatchObject({ response: { code: 'PERMISSION_DENIED' } });
      expect(prisma.v1AdminUser.update).not.toHaveBeenCalled();
      expect(prisma.v1AdminActionLog.create).not.toHaveBeenCalled();
    });

    it('serializes concurrent demotions so exactly one of two active owners remains', async () => {
      type ConcurrentOwnerRow = Omit<typeof ownerAdminRecord, 'id' | 'userId' | 'adminRole'> & {
        id: string;
        userId: string;
        adminRole: 'owner' | 'ops' | 'support';
      };
      const owners = new Map<string, ConcurrentOwnerRow>([
        ['owner-a', { ...ownerAdminRecord, id: 'owner-a-record', userId: 'owner-a' }],
        ['owner-b', { ...ownerAdminRecord, id: 'owner-b-record', userId: 'owner-b' }],
      ]);
      let lockTail = Promise.resolve();

      prisma.v1AdminUser.findUnique.mockImplementation(({ where }: { where: { userId: string } }) =>
        Promise.resolve(owners.get(where.userId) ?? null),
      );
      prisma.v1AdminUser.count.mockImplementation(({ where }: { where: { userId: { not: string } } }) =>
        Promise.resolve(
          [...owners.values()].filter(
            (row) => row.userId !== where.userId.not && row.adminRole === 'owner' && row.status === 'active',
          ).length,
        ),
      );
      prisma.v1AdminUser.update.mockImplementation(
        ({ where, data }: { where: { userId: string }; data: { adminRole?: 'owner' | 'ops' | 'support' } }) => {
          const current = owners.get(where.userId)!;
          const next = { ...current, ...data };
          owners.set(where.userId, next);
          return Promise.resolve({
            ...next,
            user: { email: `${where.userId}@teameet.v1`, profile: { nickname: where.userId, displayName: where.userId } },
          });
        },
      );
      prisma.$transaction.mockImplementation(async (callback: (tx: typeof prisma) => Promise<unknown>) => {
        let releaseLock: (() => void) | undefined;
        const tx = {
          ...prisma,
          $queryRaw: jest.fn(async (sql: TemplateStringsArray) => {
            if (!sql.join('').includes('"admin_role" = \'owner\'') || releaseLock) return [];
            const previousLock = lockTail;
            lockTail = new Promise<void>((resolve) => {
              releaseLock = resolve;
            });
            await previousLock;
            return [];
          }),
        };
        try {
          return await callback(tx);
        } finally {
          releaseLock?.();
        }
      });

      const results = await Promise.allSettled([
        service.updateAdmin(
          { ...ownerAuthUser, id: 'owner-a', email: 'owner-a@teameet.v1' },
          'owner-b',
          { adminRole: 'ops', reason: 'concurrent-a' },
        ),
        service.updateAdmin(
          { ...ownerAuthUser, id: 'owner-b', email: 'owner-b@teameet.v1' },
          'owner-a',
          { adminRole: 'ops', reason: 'concurrent-b' },
        ),
      ]);

      expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
      const rejected = results.filter((result) => result.status === 'rejected');
      expect(rejected).toHaveLength(1);
      expect(rejected[0]).toMatchObject({ reason: { response: { code: 'PERMISSION_DENIED' } } });
      expect([...owners.values()].filter((row) => row.adminRole === 'owner' && row.status === 'active')).toHaveLength(1);
    });
  });

  describe('underlying user access invariants', () => {
    it('rejects an active admin suspending their own user account', async () => {
      prisma.v1AdminUser.findUnique
        .mockResolvedValueOnce(opsAdminRecord)
        .mockResolvedValueOnce(opsAdminRecord);
      prisma.v1User.findUnique.mockResolvedValue({ ...opsAuthUser, deletedAt: null });

      await expect(
        service.changeUserStatus(opsAuthUser, opsAuthUser.id, { status: 'suspended', reason: 'self' }),
      ).rejects.toMatchObject({ response: { code: 'SELF_LOCKOUT' } });
      expect(prisma.v1User.update).not.toHaveBeenCalled();
    });

    it('rejects an active admin deleting their own user account', async () => {
      prisma.v1AdminUser.findUnique
        .mockResolvedValueOnce(ownerAdminRecord)
        .mockResolvedValueOnce(ownerAdminRecord);
      prisma.v1User.findUnique.mockResolvedValue({ ...ownerAuthUser, deletedAt: null });

      await expect(
        service.deleteUser(ownerAuthUser, ownerAuthUser.id, { reason: 'self' }),
      ).rejects.toMatchObject({ response: { code: 'SELF_LOCKOUT' } });
      expect(prisma.v1User.update).not.toHaveBeenCalled();
    });

    it('rejects disabling another active admin until admin access is revoked', async () => {
      const otherOwner = { ...ownerAdminRecord, id: 'other-owner-record', userId: 'other-owner' };
      prisma.v1AdminUser.findUnique
        .mockResolvedValueOnce(ownerAdminRecord)
        .mockResolvedValueOnce(otherOwner);
      prisma.v1User.findUnique.mockResolvedValue({
        id: 'other-owner',
        accountStatus: 'active',
        deletedAt: null,
      });

      await expect(
        service.changeUserStatus(ownerAuthUser, 'other-owner', { status: 'suspended', reason: 'remove access' }),
      ).rejects.toMatchObject({ response: { code: 'ADMIN_ACCESS_ACTIVE' } });
      expect(prisma.v1User.update).not.toHaveBeenCalled();
      expect(prisma.v1StatusChangeLog.create).not.toHaveBeenCalled();
    });

    it('rejects deleting another active admin until admin access is revoked', async () => {
      prisma.v1AdminUser.findUnique
        .mockResolvedValueOnce(ownerAdminRecord)
        .mockResolvedValueOnce(opsAdminRecord);
      prisma.v1User.findUnique.mockResolvedValue({
        id: 'ops-user-id',
        accountStatus: 'active',
        deletedAt: null,
      });

      await expect(
        service.deleteUser(ownerAuthUser, 'ops-user-id', { reason: 'remove account' }),
      ).rejects.toMatchObject({ response: { code: 'ADMIN_ACCESS_ACTIVE' } });
      expect(prisma.v1User.update).not.toHaveBeenCalled();
      expect(prisma.v1StatusChangeLog.create).not.toHaveBeenCalled();
    });

    it('allows disabling the user after the admin record has been revoked', async () => {
      const revokedOps = { ...opsAdminRecord, status: 'revoked' as const, revokedAt: new Date() };
      prisma.v1AdminUser.findUnique
        .mockResolvedValueOnce(ownerAdminRecord)
        .mockResolvedValueOnce(revokedOps);
      prisma.v1User.findUnique.mockResolvedValue({
        id: 'ops-user-id',
        accountStatus: 'active',
        deletedAt: null,
      });
      prisma.v1User.update.mockResolvedValue({ id: 'ops-user-id', accountStatus: 'suspended' });

      await expect(
        service.changeUserStatus(ownerAuthUser, 'ops-user-id', { status: 'suspended', reason: 'offboarded' }),
      ).resolves.toMatchObject({ userId: 'ops-user-id', status: 'suspended' });
      expect(prisma.v1StatusChangeLog.create).toHaveBeenCalledTimes(1);
    });
  });
});
