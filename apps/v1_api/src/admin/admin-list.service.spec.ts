/**
 * admin-list.service.spec.ts
 *
 * Contract tests for the new read endpoints (listUsers, getUser, listMatches,
 * getMatch, listTeams, getTeam, listTeamMatches). Each test exercises:
 *   (a) non-admin → ForbiddenException (403 code)
 *   (b) active admin → correct shape + pageInfo
 *   (c) status filter narrows the Prisma `where` arg
 *   (d) q search passes correct Prisma `where` OR conditions
 *   (e) cursor pagination: hasNext=true when rows > limit, nextCursor is last item id
 *   (f) NOT_FOUND 404 on detail when row missing
 *
 * No mocks are asserted for their own sake — every assertion validates
 * observable behaviour of the service (returned data shape or thrown error).
 */

import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { TOURNAMENT_SURFACE_KIND } from '../tournaments/tournament-surface';
import { AdminService } from './admin.service';

// ─── Shared fixtures ──────────────────────────────────────────────────────────

const adminAuthUser = {
  id: 'admin-user-id',
  email: 'admin@teameet.v1',
  accountStatus: 'active' as const,
  onboardingStatus: 'completed' as const,
};

const nonAdminAuthUser = {
  id: 'regular-user-id',
  email: 'regular@teameet.v1',
  accountStatus: 'active' as const,
  onboardingStatus: 'completed' as const,
};

const activeAdminRecord = {
  id: 'admin-record-id',
  userId: 'admin-user-id',
  adminRole: 'owner' as const,
  status: 'active' as const,
  user: { accountStatus: 'active' as const },
};

// A minimal seeded V1User row shape that Prisma returns for list queries
function makeUserRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'u-1',
    email: 'host@teameet.v1',
    phone: '01012345678',
    emailVerifiedAt: new Date('2026-05-18T00:00:00.000Z'),
    phoneVerifiedAt: new Date('2026-05-18T00:00:00.000Z'),
    accountStatus: 'active',
    onboardingStatus: 'completed',
    lastLoginAt: null,
    createdAt: new Date('2026-05-18T00:00:00.000Z'),
    deletedAt: null,
    profile: { nickname: '호스트민', displayName: '호스트민', realName: '호스트민', gender: 'male', birthDate: '1990-01-02', displayRegion: '서울', bio: '풋살을 좋아해요.' },
    authIdentities: [{ provider: 'kakao' }],
    adminUser: null,
    teamMemberships: [{ role: 'owner' }, { role: 'member' }],
    _count: { hostedMatches: 3, ownedTeams: 1, teamMemberships: 2 },
    ...overrides,
  };
}

function makeMatchRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'm-1',
    title: '강남 저녁 러닝',
    placeName: '강남역',
    startAt: new Date('2026-06-20T10:00:00.000Z'),
    status: 'recruiting',
    maxParticipants: 6,
    createdAt: new Date('2026-05-18T00:00:00.000Z'),
    hostUserId: 'u-1',
    sport: { name: '러닝', code: 'running' },
    hostUser: { profile: { nickname: '호스트민' } },
    _count: { participants: 1 },
    ...overrides,
  };
}

function makeTeamRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 't-1',
    name: '강남 러닝 크루',
    status: 'active',
    memberCount: 3,
    managerCount: 1,
    createdAt: new Date('2026-05-18T00:00:00.000Z'),
    ownerUserId: 'u-1',
    sport: { id: 'sport-running', name: '러닝' },
    region: { id: 'region-gangnam', name: '강남구' },
    ownerUser: { profile: { nickname: '팀장원' } },
    memberships: [],
    ...overrides,
  };
}

function makeTeamMatchRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'tm-1',
    title: '토요일 풋살 상대팀 모집',
    startAt: new Date('2026-05-23T05:00:00.000Z'),
    status: 'recruiting',
    platformManaged: false,
    createdAt: new Date('2026-05-18T00:00:00.000Z'),
    hostTeamId: 't-1',
    hostTeam: { name: '강남 러닝 크루' },
    approvedApplicantTeamId: null,
    approvedApplicantTeam: null,
    applications: [],
    sport: { name: '풋살' },
    _count: { applications: 0 },
    ...overrides,
  };
}

function makeInquiryRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'inq-1',
    category: 'account',
    title: '로그인 문의',
    status: 'received',
    relatedType: null,
    relatedId: null,
    createdAt: new Date('2026-07-18T00:00:00.000Z'),
    updatedAt: new Date('2026-07-18T00:00:00.000Z'),
    closedAt: null,
    userId: 'u-1',
    user: { email: 'user@teameet.v1', profile: { nickname: '문의자', displayName: '문의자' } },
    _count: { replies: 0 },
    ...overrides,
  };
}

// getInquiry()의 select 는 목록보다 필드가 많다(body/contact/replies + reportedTeam 관계).
function makeInquiryDetailRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'inq-1',
    userId: 'u-1',
    guestEmail: null,
    guestPhone: null,
    category: 'account',
    title: '로그인 문의',
    body: '문의 본문입니다.',
    contact: null,
    relatedType: null,
    relatedId: null,
    reportReason: null,
    reportedTeamId: null,
    reportedTeam: null,
    status: 'received',
    closedAt: null,
    createdAt: new Date('2026-07-18T00:00:00.000Z'),
    updatedAt: new Date('2026-07-18T00:00:00.000Z'),
    user: { email: 'user@teameet.v1', profile: { nickname: '문의자', displayName: '문의자' } },
    replies: [],
    ...overrides,
  };
}

// ─── Test setup ───────────────────────────────────────────────────────────────

describe('AdminService — list/detail endpoints', () => {
  let service: AdminService;
  let prisma: {
    v1AdminUser: { findUnique: jest.Mock };
    v1User: { findMany: jest.Mock; findUnique: jest.Mock; groupBy: jest.Mock; count: jest.Mock };
    v1AuthIdentity: { groupBy: jest.Mock };
    v1Match: { findMany: jest.Mock; findUnique: jest.Mock; groupBy: jest.Mock };
    v1MatchParticipant: { count: jest.Mock };
    v1MatchApplication: { count: jest.Mock };
    v1Team: { findMany: jest.Mock; findUnique: jest.Mock; groupBy: jest.Mock };
    v1Region: { findMany: jest.Mock };
    v1TeamMatch: { findMany: jest.Mock; findUnique: jest.Mock; groupBy: jest.Mock };
    v1Inquiry: { findMany: jest.Mock; findUnique: jest.Mock; groupBy: jest.Mock; count: jest.Mock };
    v1TeamContact: { findUnique: jest.Mock };
    v1TeamContactBlock: { create: jest.Mock };
    v1AdminActionLog: { create: jest.Mock; findMany: jest.Mock };
    v1StatusChangeLog: { create: jest.Mock };
    v1Tournament: { count: jest.Mock; findMany: jest.Mock };
    v1TournamentRegistration: { groupBy: jest.Mock };
    v1PostEventReview: { findMany: jest.Mock };
    v1Venue: { findMany: jest.Mock };
    v1VenueBooking: { findMany: jest.Mock };
  };

  beforeEach(async () => {
    prisma = {
      v1AdminUser: { findUnique: jest.fn() },
      v1User: { findMany: jest.fn(), findUnique: jest.fn(), groupBy: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) },
      v1AuthIdentity: { groupBy: jest.fn().mockResolvedValue([]) },
      v1Match: { findMany: jest.fn(), findUnique: jest.fn(), groupBy: jest.fn().mockResolvedValue([]) },
      v1MatchParticipant: { count: jest.fn().mockResolvedValue(0) },
      v1MatchApplication: { count: jest.fn().mockResolvedValue(0) },
      v1Team: { findMany: jest.fn(), findUnique: jest.fn(), groupBy: jest.fn().mockResolvedValue([]) },
      v1Region: { findMany: jest.fn().mockResolvedValue([{ id: 'parent' }, { id: 'child' }]) },
      v1TeamMatch: { findMany: jest.fn().mockResolvedValue([]), findUnique: jest.fn(), groupBy: jest.fn().mockResolvedValue([]) },
      v1Inquiry: {
        findMany: jest.fn().mockResolvedValue([]),
        findUnique: jest.fn(),
        groupBy: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
      },
      v1TeamContact: { findUnique: jest.fn() },
      v1TeamContactBlock: { create: jest.fn() },
      v1AdminActionLog: { create: jest.fn().mockResolvedValue({ id: 'action-log-1' }), findMany: jest.fn().mockResolvedValue([]) },
      v1StatusChangeLog: { create: jest.fn().mockResolvedValue({ id: 'status-log-1' }) },
      v1Tournament: { count: jest.fn().mockResolvedValue(0), findMany: jest.fn().mockResolvedValue([]) },
      v1TournamentRegistration: { groupBy: jest.fn().mockResolvedValue([]) },
      // getTeam() live-recalculates trustScore via computeRevealedTeamTrustBatch(); default to
      // "no submitted reviews" so tests that don't care about trust reveal math still resolve.
      v1PostEventReview: { findMany: jest.fn().mockResolvedValue([]) },
      v1Venue: { findMany: jest.fn().mockResolvedValue([]) },
      v1VenueBooking: { findMany: jest.fn().mockResolvedValue([]) },
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [AdminService, { provide: PrismaService, useValue: prisma }],
    }).compile();

    service = module.get(AdminService);
  });

  afterEach(() => jest.clearAllMocks());

  // ─── Shared auth guard behaviour ─────────────────────────────────────────

  describe('auth guard (ForbiddenException for non-admins)', () => {
    beforeEach(() => {
      // non-admin: no v1AdminUser row found
      prisma.v1AdminUser.findUnique.mockResolvedValue(null);
    });

    it('listUsers throws 403 for non-admin', async () => {
      await expect(service.listUsers(nonAdminAuthUser, {})).rejects.toThrow(ForbiddenException);
    });

    it('getUser throws 403 for non-admin', async () => {
      await expect(service.getUser(nonAdminAuthUser, 'u-1')).rejects.toThrow(ForbiddenException);
    });

    it('listMatches throws 403 for non-admin', async () => {
      await expect(service.listMatches(nonAdminAuthUser, {})).rejects.toThrow(ForbiddenException);
    });

    it('getMatch throws 403 for non-admin', async () => {
      await expect(service.getMatch(nonAdminAuthUser, 'm-1')).rejects.toThrow(ForbiddenException);
    });

    it('listTeams throws 403 for non-admin', async () => {
      await expect(service.listTeams(nonAdminAuthUser, {})).rejects.toThrow(ForbiddenException);
    });

    it('getTeam throws 403 for non-admin', async () => {
      await expect(service.getTeam(nonAdminAuthUser, 't-1')).rejects.toThrow(ForbiddenException);
    });

    it('listTeamMatches throws 403 for non-admin', async () => {
      await expect(service.listTeamMatches(nonAdminAuthUser, {})).rejects.toThrow(ForbiddenException);
    });
  });

  // ─── listUsers ────────────────────────────────────────────────────────────

  describe('listUsers', () => {
    beforeEach(() => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(activeAdminRecord);
    });

    it.each([
      ['left-only history', [], 1],
      ['removed-only history', [], 1],
      ['active roles with left/removed history', ['owner', 'manager', 'member'], 5],
    ])('counts only active memberships for %s', async (_name, roles, historicalCount) => {
      const activeRoles = roles as string[];
      const row = makeUserRow({
        _count: { hostedMatches: 3, ownedTeams: 1, teamMemberships: historicalCount },
        teamMemberships: activeRoles.map((role, index) => ({
          id: `tm-${index}`,
          role,
          status: 'active',
          joinedAt: new Date('2026-05-18T00:00:00.000Z'),
          team: { id: `t-${index}`, name: '현재 소속팀', status: 'active', memberCount: 3 },
        })),
        reputationSummary: null,
        hostedMatches: [],
        ownedTeams: [],
        statusLogs: [],
      });
      prisma.v1User.findMany.mockResolvedValue([row]);

      const result = await service.listUsers(adminAuthUser, {});
      const item = result.items[0];

      expect(item.membershipCount).toBe(activeRoles.length);
      expect(item.teamRoleCounts).toEqual({
        owner: activeRoles.filter((role) => role === 'owner').length,
        manager: activeRoles.filter((role) => role === 'manager').length,
        member: activeRoles.filter((role) => role === 'member').length,
      });
      expect(item.membershipCount).toBe(
        Object.values(item.teamRoleCounts).reduce((total, count) => total + count, 0),
      );
      expect(prisma.v1User.findMany.mock.calls[0][0].select.teamMemberships.where).toEqual({ status: 'active' });
    });

    it('returns items and pageInfo with correct shape for active admin', async () => {
      const row = makeUserRow();
      prisma.v1User.findMany.mockResolvedValue([row]);
      prisma.v1User.count.mockResolvedValue(23);
      prisma.v1User.groupBy.mockResolvedValue([
        { accountStatus: 'active', _count: { _all: 21 } },
        { accountStatus: 'suspended', _count: { _all: 2 } },
      ]);

      const result = await service.listUsers(adminAuthUser, {});

      expect(result.items).toHaveLength(1);
      const item = result.items[0];
      expect(item).toMatchObject({
        userId: 'u-1',
        nickname: '호스트민',
        displayName: '호스트민',
        email: 'host@teameet.v1',
        authProviders: ['kakao'],
        accountStatus: 'active',
        onboardingStatus: 'completed',
        gender: 'male',
        hostedMatchCount: 3,
        ownedTeamCount: 1,
        membershipCount: 2,
        teamRoleCounts: { owner: 1, manager: 0, member: 1 },
        adminRole: null,
      });
      expect(result.pageInfo).toEqual({
        nextCursor: null,
        hasNext: false,
        hasPrev: false,
        page: 1,
        limit: 20,
        total: 23,
        totalPages: 2,
      });
      expect(result.summary).toMatchObject({
        total: 23,
        byStatus: { active: 21, suspended: 2, blocked: 0, withdrawal_pending: 0, deleted: 0 },
      });
    });

    it('passes status filter to Prisma where clause', async () => {
      prisma.v1User.findMany.mockResolvedValue([]);
      await service.listUsers(adminAuthUser, { status: 'suspended' });

      const call = prisma.v1User.findMany.mock.calls[0][0] as { where: Record<string, unknown> };
      expect(call.where).toMatchObject({ AND: expect.arrayContaining([{ accountStatus: 'suspended' }]) });
    });

    it('passes q search as OR on nickname/realName/displayName/email', async () => {
      prisma.v1User.findMany.mockResolvedValue([]);
      await service.listUsers(adminAuthUser, { q: '호스트' });

      const call = prisma.v1User.findMany.mock.calls[0][0] as { where: Record<string, unknown> };
      const where = call.where as { AND: Array<{ OR?: unknown[] }> };
      expect(where.AND[0].OR).toHaveLength(4);
    });

    it.each(['010-0000-1234', '01000001234', '010 0000 1234'])('adds a phone contains clause with hyphen-free digits for "%s"', async (q) => {
      prisma.v1User.findMany.mockResolvedValue([]);
      await service.listUsers(adminAuthUser, { q });

      const call = prisma.v1User.findMany.mock.calls[0][0] as { where: Record<string, unknown> };
      const where = call.where as { AND: Array<{ OR?: unknown[] }> };
      expect(where.AND[0].OR).toHaveLength(5);
      expect(where.AND[0].OR).toContainEqual({ phone: { contains: '01000001234' } });
    });

    it('does not search phone for a name or a short digit query', async () => {
      prisma.v1User.findMany.mockResolvedValue([]);
      await service.listUsers(adminAuthUser, { q: '123' });

      const call = prisma.v1User.findMany.mock.calls[0][0] as { where: Record<string, unknown> };
      const where = call.where as { AND: Array<{ OR?: unknown[] }> };
      expect(where.AND[0].OR).toHaveLength(4);
    });

    it('returns realName separately and null when blank or missing', async () => {
      prisma.v1User.findMany.mockResolvedValue([
        makeUserRow({ id: 'u-a', profile: { nickname: '닉', displayName: null, realName: '테스트회원', gender: null } }),
        makeUserRow({ id: 'u-b', profile: { nickname: '닉', displayName: null, realName: '  ', gender: null } }),
        makeUserRow({ id: 'u-c', profile: { nickname: '닉', displayName: null, realName: null, gender: null } }),
        makeUserRow({ id: 'u-d', profile: null }),
      ]);

      const result = await service.listUsers(adminAuthUser, {});

      expect(result.items.map((item) => item.realName)).toEqual(['테스트회원', null, null, null]);
      expect(result.items[0]).not.toHaveProperty('phone');
    });

    it('returns hasNext=true and nextCursor when rows exceed limit', async () => {
      // limit default=20; return 21 rows to trigger next page
      const rows = Array.from({ length: 21 }, (_, i) => makeUserRow({ id: `u-${i + 1}` }));
      prisma.v1User.findMany.mockResolvedValue(rows);

      const result = await service.listUsers(adminAuthUser, { limit: 20 });

      expect(result.pageInfo.hasNext).toBe(true);
      expect(result.pageInfo.nextCursor).toBe('u-20');
      expect(result.items).toHaveLength(20);
    });

    it('passes cursor to Prisma when provided', async () => {
      prisma.v1User.findMany.mockResolvedValue([]);
      await service.listUsers(adminAuthUser, { cursor: 'some-cursor-id' });

      const call = prisma.v1User.findMany.mock.calls[0][0] as Record<string, unknown>;
      expect(call).toMatchObject({ cursor: { id: 'some-cursor-id' }, skip: 1 });
    });

    it('reuses total for signupTotal/providerTotal when filters are empty and groups providers once via v1AuthIdentity', async () => {
      prisma.v1User.findMany.mockResolvedValue([]);
      prisma.v1User.count.mockResolvedValue(42);
      prisma.v1AuthIdentity.groupBy.mockResolvedValue([
        { provider: 'email', _count: { _all: 15 } },
        { provider: 'kakao', _count: { _all: 22 } },
      ]);

      const result = await service.listUsers(adminAuthUser, { status: 'active' });

      expect(result.summary.signupTotal).toBe(42);
      expect(result.summary.providerTotal).toBe(42);
      expect(result.summary.byProvider).toEqual({ email: 15, kakao: 22, apple: 0 });
      // 1 query for total + 6 signup facet counts (no redundant signupBase/providerBase/provider-relation counts)
      expect(prisma.v1User.count).toHaveBeenCalledTimes(7);
      expect(prisma.v1AuthIdentity.groupBy).toHaveBeenCalledTimes(1);
      expect(prisma.v1AuthIdentity.groupBy).toHaveBeenCalledWith({
        by: ['provider'],
        where: {
          status: 'active',
          provider: { in: ['email', 'kakao', 'apple'] },
          user: { AND: [{}, { accountStatus: 'active' }, {}] },
        },
        _count: { _all: true },
      });
    });

    it('queries signupBase and providerBase totals separately when signup and providers filters are active', async () => {
      prisma.v1User.findMany.mockResolvedValue([]);
      prisma.v1User.count
        .mockResolvedValueOnce(5) // total
        .mockResolvedValueOnce(9) // signupTotal
        .mockResolvedValueOnce(7); // providerTotal
      prisma.v1AuthIdentity.groupBy.mockResolvedValue([{ provider: 'apple', _count: { _all: 4 } }]);

      const result = await service.listUsers(adminAuthUser, {
        signup: ['incomplete'],
        providers: ['kakao'],
      });

      expect(result.pageInfo.total).toBe(5);
      expect(result.summary.signupTotal).toBe(9);
      expect(result.summary.providerTotal).toBe(7);
      expect(result.summary.byProvider).toEqual({ email: 0, kakao: 0, apple: 4 });
      expect(prisma.v1User.count).toHaveBeenCalledTimes(9);
      expect(prisma.v1AuthIdentity.groupBy).toHaveBeenCalledTimes(1);
    });
  });

  // ─── overview ────────────────────────────────────────────────────────────

  describe('overview', () => {
    it('throws 403 for non-admin', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(null);
      await expect(service.overview(nonAdminAuthUser, {})).rejects.toThrow(ForbiddenException);
    });

    it('aggregates user, match, team, and teamMatch counts via 4 groupBy queries', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(activeAdminRecord);
      prisma.v1User.groupBy.mockResolvedValue([
        { accountStatus: 'active', _count: { _all: 10 } },
        { accountStatus: 'blocked', _count: { _all: 2 } },
      ]);
      prisma.v1Match.groupBy.mockResolvedValue([
        { status: 'recruiting', _count: { _all: 4 } },
        { status: 'completed', _count: { _all: 7 } },
      ]);
      prisma.v1Team.groupBy.mockResolvedValue([
        { status: 'active', _count: { _all: 6 } },
        { status: 'archived', _count: { _all: 1 } },
      ]);
      prisma.v1TeamMatch.groupBy.mockResolvedValue([
        { status: 'matched', _count: { _all: 3 } },
      ]);
      const createdAt = new Date('2026-07-01T00:00:00.000Z');
      prisma.v1AdminActionLog.findMany.mockResolvedValue([
        { id: 'log-1', action: 'user.suspend', targetType: 'user', createdAt },
      ]);

      const result = await service.overview(adminAuthUser, {});

      expect(result).toEqual({
        users: { active: 10, suspended: 0, blocked: 2, withdrawalPending: 0 },
        matches: { recruiting: 4, cancelled: 0, completed: 7 },
        teams: { active: 6, suspended: 0, archived: 1 },
        teamMatches: { recruiting: 0, matched: 3, cancelled: 0 },
        recentActions: [
          { actionLogId: 'log-1', actionType: 'user.suspend', targetType: 'user', createdAt },
        ],
      });
      expect(prisma.v1User.count).not.toHaveBeenCalled();
      expect(prisma.v1User.groupBy).toHaveBeenCalledTimes(1);
      expect(prisma.v1Match.groupBy).toHaveBeenCalledTimes(1);
      expect(prisma.v1Team.groupBy).toHaveBeenCalledTimes(1);
      expect(prisma.v1TeamMatch.groupBy).toHaveBeenCalledTimes(1);
    });
  });

  // ─── getUser ─────────────────────────────────────────────────────────────

  describe('getUser', () => {
    beforeEach(() => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(activeAdminRecord);
    });

    it('throws 404 with code NOT_FOUND when user missing', async () => {
      prisma.v1User.findUnique.mockResolvedValue(null);
      await expect(service.getUser(adminAuthUser, 'missing-id')).rejects.toThrow(NotFoundException);
      await expect(service.getUser(adminAuthUser, 'missing-id')).rejects.toMatchObject({
        response: { code: 'NOT_FOUND' },
      });
    });

    it.each([
      ['left-only history', [], 1],
      ['removed-only history', [], 1],
      ['active roles with left/removed history', ['owner', 'manager', 'member'], 5],
    ])('counts only active memberships for %s', async (_name, roles, historicalCount) => {
      const activeRoles = roles as string[];
      const row = makeUserRow({
        _count: { hostedMatches: 3, ownedTeams: 1, teamMemberships: historicalCount },
        teamMemberships: activeRoles.map((role, index) => ({
          id: `tm-${index}`,
          role,
          status: 'active',
          joinedAt: new Date('2026-05-18T00:00:00.000Z'),
          team: { id: `t-${index}`, name: '현재 소속팀', status: 'active', memberCount: 3 },
        })),
        reputationSummary: null,
        hostedMatches: [],
        ownedTeams: [],
        statusLogs: [],
      });
      prisma.v1User.findUnique.mockResolvedValue(row);

      const item = await service.getUser(adminAuthUser, 'u-1');

      expect(item.membershipCount).toBe(activeRoles.length);
      expect(item.teamRoleCounts).toEqual({
        owner: activeRoles.filter((role) => role === 'owner').length,
        manager: activeRoles.filter((role) => role === 'manager').length,
        member: activeRoles.filter((role) => role === 'member').length,
      });
      expect(item.membershipCount).toBe(
        Object.values(item.teamRoleCounts).reduce((total, count) => total + count, 0),
      );
      expect(prisma.v1User.findUnique.mock.calls[0][0].select.teamMemberships.where).toEqual({ status: 'active' });
      expect(item.teamMemberships).toHaveLength(item.membershipCount);
    });

    it('returns full detail shape including optional reputationSummary', async () => {
      prisma.v1User.findUnique.mockResolvedValue({
        ...makeUserRow({ accountStatus: 'withdrawal_pending' }),
        reputationSummary: {
          trustState: 'estimated',
          mannerScore: 4.5,
          reviewCount: 2,
          calculatedAt: new Date('2026-05-18T00:00:00.000Z'),
        },
        hostedMatches: [{ id: 'm-1', title: '강남 러닝', status: 'recruiting', startAt: new Date() }],
        ownedTeams: [{ id: 't-1', name: '강남 크루', status: 'active', memberCount: 3 }],
        teamMemberships: [
          {
            id: 'tm-1',
            role: 'owner',
            status: 'active',
            joinedAt: new Date('2026-05-18T00:00:00.000Z'),
            team: { id: 't-1', name: '강남 크루', status: 'active', memberCount: 3 },
          },
          {
            id: 'tm-2',
            role: 'member',
            status: 'active',
            joinedAt: new Date('2026-05-19T00:00:00.000Z'),
            team: { id: 't-2', name: '서초 풋살', status: 'active', memberCount: 8 },
          },
        ],
        statusLogs: [
          {
            reason: '잠시 쉬고 싶어요',
            createdAt: new Date('2026-05-20T00:00:00.000Z'),
          },
        ],
      });

      const result = await service.getUser(adminAuthUser, 'u-1');

      expect(result.gender).toBe('male');
      expect(result).toMatchObject({
        phone: '01012345678',
        birthDate: '1990-01-02',
        displayRegion: '서울',
        bio: '풋살을 좋아해요.',
      });
      expect(result.phoneVerifiedAt).toEqual(new Date('2026-05-18T00:00:00.000Z'));
      expect(result.authProviders).toEqual(['kakao']);
      expect(result.reputationSummary).not.toBeNull();
      expect(result.reputationSummary?.trustState).toBe('estimated');
      expect(result.hostedMatches).toHaveLength(1);
      expect(result.hostedMatches[0]).toMatchObject({ matchId: 'm-1', title: '강남 러닝' });
      expect(result.ownedTeams).toHaveLength(1);
      expect(result.ownedTeams[0]).toMatchObject({ teamId: 't-1', name: '강남 크루' });
      expect(result.teamRoleCounts).toEqual({ owner: 1, manager: 0, member: 1 });
      expect(result.teamMemberships).toHaveLength(2);
      expect(result.withdrawalRequest).toMatchObject({ reason: '잠시 쉬고 싶어요' });
    });

    // 철회로 다시 active 가 된 계정의 옛 탈퇴 요청 로그가 상세 화면에 '탈퇴 요청 메시지' 로 남으면 안 된다.
    it.each([
      ['withdrawal_pending', true],
      ['deleted', true],
      ['active', false],
    ])('shows the latest withdrawal request only while the account is %s -> %s', async (accountStatus, shown) => {
      prisma.v1User.findUnique.mockResolvedValue({
        ...makeUserRow({ accountStatus }),
        reputationSummary: null,
        hostedMatches: [],
        ownedTeams: [],
        teamMemberships: [],
        statusLogs: [{ reason: '잠시 쉬고 싶어요', createdAt: new Date('2026-05-20T00:00:00.000Z') }],
      });

      const result = await service.getUser(adminAuthUser, 'u-1');

      expect(result.withdrawalRequest !== null).toBe(shown);
    });

    it('returns null gender for a legacy member without a saved gender', async () => {
      prisma.v1User.findUnique.mockResolvedValue({
        ...makeUserRow({ profile: { nickname: '레거시 회원', displayName: '레거시 회원', gender: null } }),
        reputationSummary: null,
        hostedMatches: [],
        ownedTeams: [],
        teamMemberships: [],
        statusLogs: [],
      });

      const result = await service.getUser(adminAuthUser, 'u-1');

      expect(result.gender).toBeNull();
    });

    it('returns reputationSummary=null when absent', async () => {
      prisma.v1User.findUnique.mockResolvedValue({
        ...makeUserRow(),
        reputationSummary: null,
        hostedMatches: [],
        ownedTeams: [],
        teamMemberships: [],
        statusLogs: [],
      });

      const result = await service.getUser(adminAuthUser, 'u-1');
      expect(result.reputationSummary).toBeNull();
    });
  });

  // ─── listMatches ─────────────────────────────────────────────────────────

  describe('listMatches', () => {
    beforeEach(() => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(activeAdminRecord);
    });

    it('returns items with correct shape', async () => {
      prisma.v1Match.findMany.mockResolvedValue([makeMatchRow()]);
      prisma.v1Match.groupBy.mockResolvedValue([
        { status: 'recruiting', _count: { _all: 8 } },
        { status: 'completed', _count: { _all: 4 } },
      ]);

      const result = await service.listMatches(adminAuthUser, {});

      expect(result.items).toHaveLength(1);
      expect(result.items[0]).toMatchObject({
        matchId: 'm-1',
        title: '강남 저녁 러닝',
        sportName: '러닝',
        sportCode: 'running',
        hostUserId: 'u-1',
        hostName: '호스트민',
        placeName: '강남역',
        status: 'recruiting',
        participantCount: 1,
        maxParticipants: 6,
      });
      expect(result.pageInfo).toEqual({
        nextCursor: null,
        hasNext: false,
        hasPrev: false,
        page: 1,
        limit: 20,
        total: 12,
        totalPages: 1,
      });
      expect(result.summary).toEqual({
        total: 12,
        byStatus: { recruiting: 8, closed: 0, cancelled: 0, completed: 4, archived: 0 },
      });
    });

    it('passes status filter to where', async () => {
      prisma.v1Match.findMany.mockResolvedValue([]);
      await service.listMatches(adminAuthUser, { status: 'cancelled' });

      const call = prisma.v1Match.findMany.mock.calls[0][0] as { where: Record<string, unknown> };
      expect(call.where).toMatchObject({ status: 'cancelled' });
    });

    it('passes sportId filter to where', async () => {
      prisma.v1Match.findMany.mockResolvedValue([]);
      await service.listMatches(adminAuthUser, { sportId: 'sport-uuid' });

      const call = prisma.v1Match.findMany.mock.calls[0][0] as { where: Record<string, unknown> };
      expect(call.where).toMatchObject({ sportId: 'sport-uuid' });
    });

    it('passes q search as OR on title/placeName', async () => {
      prisma.v1Match.findMany.mockResolvedValue([]);
      await service.listMatches(adminAuthUser, { q: '강남' });

      const call = prisma.v1Match.findMany.mock.calls[0][0] as { where: Record<string, unknown> };
      const where = call.where as { OR?: unknown[] };
      expect(Array.isArray(where.OR)).toBe(true);
      expect(where.OR).toHaveLength(2);
    });

    it('returns hasNext=true and nextCursor when rows exceed limit', async () => {
      const rows = Array.from({ length: 11 }, (_, i) => makeMatchRow({ id: `m-${i + 1}` }));
      prisma.v1Match.findMany.mockResolvedValue(rows);

      const result = await service.listMatches(adminAuthUser, { limit: 10 });

      expect(result.pageInfo.hasNext).toBe(true);
      expect(result.pageInfo.nextCursor).toBe('m-10');
      expect(result.items).toHaveLength(10);
    });
  });

  // ─── getMatch ─────────────────────────────────────────────────────────────

  describe('getMatch', () => {
    beforeEach(() => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(activeAdminRecord);
    });

    it('throws 404 with code NOT_FOUND when match missing', async () => {
      prisma.v1Match.findUnique.mockResolvedValue(null);
      await expect(service.getMatch(adminAuthUser, 'missing')).rejects.toThrow(NotFoundException);
      await expect(service.getMatch(adminAuthUser, 'missing')).rejects.toMatchObject({
        response: { code: 'NOT_FOUND' },
      });
    });

    it('returns full detail shape', async () => {
      prisma.v1Match.findUnique.mockResolvedValue({
        ...makeMatchRow(),
        description: '가볍게 5km',
        deadlineAt: null,
        region: { name: '강남구' },
        _count: { participants: 1, applications: 2 },
      });

      const result = await service.getMatch(adminAuthUser, 'm-1');

      expect(result).toMatchObject({
        matchId: 'm-1',
        description: '가볍게 5km',
        regionName: '강남구',
        applicationCount: 2,
        participantCount: 1,
      });
    });
  });

  // ─── listTeams ───────────────────────────────────────────────────────────

  describe('listTeams', () => {
    beforeEach(() => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(activeAdminRecord);
    });

    it('returns items with correct shape', async () => {
      prisma.v1Team.findMany.mockResolvedValue([makeTeamRow()]);
      prisma.v1Team.groupBy.mockResolvedValue([
        { status: 'active', _count: { _all: 7 } },
        { status: 'archived', _count: { _all: 1 } },
      ]);

      const result = await service.listTeams(adminAuthUser, {});

      expect(result.items).toHaveLength(1);
      expect(result.items[0]).toMatchObject({
        teamId: 't-1',
        name: '강남 러닝 크루',
        sportId: 'sport-running',
        sportName: '러닝',
        ownerUserId: 'u-1',
        ownerName: '팀장원',
        memberCount: 3,
        managerCount: 1,
        status: 'active',
      });
      expect(result.summary).toEqual({
        total: 8,
        byStatus: { active: 7, suspended: 0, archived: 1 },
      });
    });

    it('passes status filter to where', async () => {
      prisma.v1Team.findMany.mockResolvedValue([]);
      await service.listTeams(adminAuthUser, { status: 'suspended' });

      const call = prisma.v1Team.findMany.mock.calls[0][0] as { where: Record<string, unknown> };
      expect(call.where).toMatchObject({ status: 'suspended' });
    });

    it('combines sport and descendant region filters, including the status facet', async () => {
      prisma.v1Team.findMany.mockResolvedValue([makeTeamRow()]);
      const result = await service.listTeams(adminAuthUser, { sportId: 'sport-running', regionId: 'parent', status: 'active' });
      expect(result.items[0]).toMatchObject({ regionId: 'region-gangnam', regionName: '강남구' });
      expect(prisma.v1Team.findMany.mock.calls[0][0].where).toMatchObject({ sportId: 'sport-running', regionId: { in: ['parent', 'child'] }, status: 'active' });
      expect(prisma.v1Team.groupBy.mock.calls[0][0].where).toEqual({ sportId: 'sport-running', regionId: { in: ['parent', 'child'] } });
    });

    it('searches team name and owner identities', async () => {
      prisma.v1Team.findMany.mockResolvedValue([]);
      await service.listTeams(adminAuthUser, { q: '러닝' });

      const call = prisma.v1Team.findMany.mock.calls[0][0] as { where: Record<string, unknown> };
      expect(call.where).toMatchObject({ OR: expect.arrayContaining([
        { name: { contains: '러닝', mode: 'insensitive' } },
        { ownerUser: { profile: { realName: { contains: '러닝', mode: 'insensitive' } } } },
      ]) });
    });

    it('pagination: second page differs from first when nextCursor used', async () => {
      // Simulate page 1: 3 rows when limit=2 → hasNext=true, cursor=t-2
      const page1Rows = [makeTeamRow({ id: 't-1' }), makeTeamRow({ id: 't-2' }), makeTeamRow({ id: 't-3' })];
      prisma.v1Team.findMany.mockResolvedValueOnce(page1Rows);

      const page1 = await service.listTeams(adminAuthUser, { limit: 2 });
      expect(page1.pageInfo.hasNext).toBe(true);
      expect(page1.pageInfo.nextCursor).toBe('t-2');

      // Simulate page 2: 1 row (beyond cursor)
      const page2Rows = [makeTeamRow({ id: 't-3' })];
      prisma.v1Team.findMany.mockResolvedValueOnce(page2Rows);

      const page2 = await service.listTeams(adminAuthUser, { limit: 2, cursor: 't-2' });
      expect(page2.pageInfo.hasNext).toBe(false);
      expect(page2.items[0].teamId).toBe('t-3');

      // page 1 ids and page 2 ids must differ
      const p1Ids = page1.items.map((i) => i.teamId);
      const p2Ids = page2.items.map((i) => i.teamId);
      expect(p1Ids).not.toEqual(p2Ids);
    });
  });

  // ─── getTeam ─────────────────────────────────────────────────────────────

  describe('getTeam', () => {
    beforeEach(() => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(activeAdminRecord);
    });

    it('throws 404 with code NOT_FOUND when team missing', async () => {
      prisma.v1Team.findUnique.mockResolvedValue(null);
      await expect(service.getTeam(adminAuthUser, 'missing')).rejects.toThrow(NotFoundException);
      await expect(service.getTeam(adminAuthUser, 'missing')).rejects.toMatchObject({
        response: { code: 'NOT_FOUND' },
      });
    });

    it('returns trustScore and recentHostedTeamMatches in detail', async () => {
      prisma.v1Team.findUnique.mockResolvedValue({
        ...makeTeamRow(),
        region: { name: '강남구' },
        trustScore: {
          trustState: 'sample',
          mannerScore: 4.6,
          matchCount: 8,
          calculatedAt: new Date('2026-05-18T00:00:00.000Z'),
        },
        hostedTeamMatches: [
          { id: 'tm-1', title: '토요일 풋살', status: 'recruiting', startAt: new Date('2026-05-23T05:00:00.000Z') },
        ],
        memberships: [
          {
            id: 'membership-1',
            role: 'owner',
            joinedAt: new Date('2026-05-18T00:00:00.000Z'),
            user: {
              id: 'u-1',
              email: 'owner@teameet.v1',
              phone: '01012345678',
              profile: { nickname: '팀장원', realName: '김팀장', displayName: null },
            },
          },
        ],
      });

      const result = await service.getTeam(adminAuthUser, 't-1');

      expect(result.regionName).toBe('강남구');
      expect(result.trustScore).not.toBeNull();
      expect(result.trustScore?.matchCount).toBe(8);
      expect(result.recentHostedTeamMatches).toHaveLength(1);
      expect(result.recentHostedTeamMatches[0]).toMatchObject({ teamMatchId: 'tm-1' });
      expect(result.members).toEqual([
        expect.objectContaining({
          membershipId: 'membership-1',
          userId: 'u-1',
          name: '김팀장',
          nickname: '팀장원',
          email: 'owner@teameet.v1',
          phone: '01012345678',
          role: 'owner',
        }),
      ]);
    });

    it('recalculates trustState/mannerScore live from submitted reviews instead of trusting the stale cache', async () => {
      // Cache says 'sample'/null (never evaluated), but 3 submitted reviews (>72h old, so
      // auto-revealed by the fallback window) exist for this team — live recalculation must
      // win over the stale cache and report 'verified' with the actual average rating.
      const longAgo = new Date(Date.now() - 100 * 60 * 60 * 1000);
      prisma.v1Team.findUnique.mockResolvedValue({
        ...makeTeamRow(),
        region: { name: '강남구' },
        trustScore: {
          matchCount: 8,
          calculatedAt: new Date('2026-05-18T00:00:00.000Z'),
        },
        hostedTeamMatches: [],
      });
      prisma.v1PostEventReview.findMany
        .mockResolvedValueOnce([
          // 평가팀을 t-2/t-3/t-4로 나눈다 — 집계가 "팀 평균 1표"라서 같은 팀이 3경기에서 준 것이면
          // 1표로 접혀 estimated가 된다. 3팀이 각각 5/4/5를 주면 평균의 평균도 4.67로 같다.
          { targetTeamId: 't-1', sourceId: 's-1', reviewerTeamId: 't-2', rating: 5, submittedAt: longAgo },
          { targetTeamId: 't-1', sourceId: 's-2', reviewerTeamId: 't-3', rating: 4, submittedAt: longAgo },
          { targetTeamId: 't-1', sourceId: 's-3', reviewerTeamId: 't-4', rating: 5, submittedAt: longAgo },
        ])
        .mockResolvedValueOnce([]); // reverse-review lookup: not needed, fallback window already elapsed

      const result = await service.getTeam(adminAuthUser, 't-1');

      expect(result.trustScore?.trustState).toBe('verified');
      expect(result.trustScore?.mannerScore).toBeCloseTo(4.67, 2);
      // matchCount/calculatedAt are out of scope for this fix — they stay cache-sourced.
      expect(result.trustScore?.matchCount).toBe(8);
    });

    it('returns trustScore=null when absent', async () => {
      prisma.v1Team.findUnique.mockResolvedValue({
        ...makeTeamRow(),
        region: { name: '강남구' },
        trustScore: null,
        hostedTeamMatches: [],
      });

      const result = await service.getTeam(adminAuthUser, 't-1');
      expect(result.trustScore).toBeNull();
    });
  });

  // ─── listTeamMatches ─────────────────────────────────────────────────────

  describe('listTeamMatches', () => {
    beforeEach(() => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(activeAdminRecord);
    });

    it.each(['friendly', 'league', 'tournament'] as const)('kind=%s filters both rows and status facets with league precedence', async (kind) => {
      const rows = [
        makeTeamMatchRow({ id: 'friendly', leagueId: null, tournamentId: null, status: 'recruiting' }),
        makeTeamMatchRow({ id: 'league', leagueId: 'lg-1', tournamentId: 'lg-1', status: 'matched' }),
        makeTeamMatchRow({ id: 'tournament', leagueId: null, tournamentId: 'cup-1', status: 'completed' }),
      ];
      const match = (where: Record<string, unknown>, row: Record<string, unknown>) => Object.entries(where).every(([key, expected]) =>
        expected && typeof expected === 'object' && 'not' in expected ? row[key] !== expected.not : row[key] === expected,
      );
      prisma.v1TeamMatch.findMany.mockImplementation(async ({ where }) => rows.filter((row) => match(where, row)));
      prisma.v1TeamMatch.groupBy.mockImplementation(async ({ where }) => rows.filter((row) => match(where, row)).map((row) => ({ status: row.status, _count: { _all: 1 } })));
      const result = await service.listTeamMatches(adminAuthUser, { kind });
      expect(result.items.map((row) => row.teamMatchId)).toEqual([kind]);
      expect(result.summary.total).toBe(1);
      expect(result.pageInfo.total).toBe(1);
    });

    it('returns items with correct shape', async () => {
      prisma.v1TeamMatch.findMany.mockResolvedValue([makeTeamMatchRow()]);
      prisma.v1TeamMatch.groupBy.mockResolvedValue([
        { status: 'recruiting', _count: { _all: 5 } },
        { status: 'matched', _count: { _all: 3 } },
      ]);

      const result = await service.listTeamMatches(adminAuthUser, {});

      expect(result.items).toHaveLength(1);
      expect(result.items[0]).toMatchObject({
        teamMatchId: 'tm-1',
        title: '토요일 풋살 상대팀 모집',
        hostTeamId: 't-1',
        hostTeamName: '강남 러닝 크루',
        approvedApplicantTeamId: null,
        approvedApplicantTeamName: null,
        sportName: '풋살',
        platformManaged: false,
        pendingApplicationCount: 0,
        status: 'recruiting',
      });
      expect(result.summary).toEqual({
        total: 8,
        byStatus: { recruiting: 5, closed: 0, matched: 3, cancelled: 0, completed: 0, archived: 0 },
      });
    });

    it('shows the first approved team before the second team confirms the match', async () => {
      prisma.v1TeamMatch.findMany.mockResolvedValue([
        makeTeamMatchRow({
          platformManaged: true,
          hostTeamId: null,
          hostTeam: null,
          applications: [{ applicantTeam: { id: 'approved-team', name: '첫 승인 팀' } }],
        }),
      ]);

      const result = await service.listTeamMatches(adminAuthUser, {});

      expect(result.items[0]).toMatchObject({
        hostTeamId: null,
        approvedApplicantTeamId: 'approved-team',
        approvedApplicantTeamName: '첫 승인 팀',
      });
    });

    it('passes status filter to where', async () => {
      prisma.v1TeamMatch.findMany.mockResolvedValue([]);
      await service.listTeamMatches(adminAuthUser, { status: 'matched' });

      const call = prisma.v1TeamMatch.findMany.mock.calls[0][0] as { where: Record<string, unknown> };
      expect(call.where).toMatchObject({ status: 'matched' });
    });

    it('passes q as title and participant-team OR filters to findMany and the status facet groupBy', async () => {
      prisma.v1TeamMatch.findMany.mockResolvedValue([]);
      await service.listTeamMatches(adminAuthUser, { q: '풋살' });

      const expectedOr = [
        { title: { contains: '풋살', mode: 'insensitive' } },
        { hostTeam: { name: { contains: '풋살', mode: 'insensitive' } } },
        { approvedApplicantTeam: { name: { contains: '풋살', mode: 'insensitive' } } },
        {
          applications: {
            some: {
              status: 'approved',
              applicantTeam: { name: { contains: '풋살', mode: 'insensitive' } },
            },
          },
        },
      ];
      const findCall = prisma.v1TeamMatch.findMany.mock.calls[0][0] as { where: { OR?: unknown[] } };
      expect(findCall.where.OR).toEqual(expectedOr);
      // 상태 칩 카운트도 검색어가 반영된 값이어야 한다 (listMatches와 동일 계약)
      const groupCall = prisma.v1TeamMatch.groupBy.mock.calls[0][0] as { where: { OR?: unknown[] } };
      expect(groupCall.where.OR).toEqual(expectedOr);
    });

    it('returns hasNext=true and nextCursor when rows exceed limit', async () => {
      const rows = Array.from({ length: 6 }, (_, i) => makeTeamMatchRow({ id: `tm-${i + 1}` }));
      prisma.v1TeamMatch.findMany.mockResolvedValue(rows);

      const result = await service.listTeamMatches(adminAuthUser, { limit: 5 });

      expect(result.pageInfo.hasNext).toBe(true);
      expect(result.pageInfo.nextCursor).toBe('tm-5');
      expect(result.items).toHaveLength(5);
    });

    it('page 1 wins over a cursor sent with it; without a page the cursor keys the window', async () => {
      prisma.v1TeamMatch.findMany.mockResolvedValue([]);
      prisma.v1TeamMatch.findUnique.mockResolvedValue({ id: 'tm-3', createdAt: new Date('2026-10-01T00:00:00Z'), startAt: null });

      await service.listTeamMatches(adminAuthUser, { page: 1, cursor: 'tm-3', limit: 5 });
      expect(prisma.v1TeamMatch.findUnique).not.toHaveBeenCalled();
      expect(prisma.v1TeamMatch.findMany.mock.calls[0][0].where).not.toHaveProperty('AND');

      await service.listTeamMatches(adminAuthUser, { cursor: 'tm-3', limit: 5 });
      expect(prisma.v1TeamMatch.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'tm-3' } }));
      expect(prisma.v1TeamMatch.findMany.mock.calls[1][0].where).toHaveProperty('AND');
    });
  });

  describe('listInquiries', () => {
    it('returns status and category facets without cursor truncation', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(activeAdminRecord);
      prisma.v1Inquiry.findMany.mockResolvedValue([makeInquiryRow()]);
      prisma.v1Inquiry.groupBy
        .mockResolvedValueOnce([
          { status: 'received', _count: { _all: 9 } },
          { status: 'answered', _count: { _all: 4 } },
        ])
        .mockResolvedValueOnce([
          { category: 'account', _count: { _all: 3 } },
          { category: 'report', _count: { _all: 2 } },
        ])
        .mockResolvedValueOnce([
          // 신고가 아닌 문의는 reportReason 이 null 이라 groupBy 결과에 null 키로 섞여 들어온다.
          { reportReason: null, _count: { _all: 11 } },
          { reportReason: 'spam', _count: { _all: 2 } },
        ]);

      const result = await service.listInquiries(adminAuthUser, { q: '로그인' });

      expect(result.items[0]).toMatchObject({ inquiryId: 'inq-1', status: 'received', category: 'account' });
      expect(result.summary).toEqual({
        total: 13,
        byStatus: { received: 9, reviewing: 0, answered: 4, closed: 0 },
        byCategory: {
          account: 3,
          match: 0,
          team: 0,
          tournament: 0,
          payment_refund: 0,
          report: 2,
          other: 0,
          tournament_hosting: 0,
          partnership: 0,
        },
        // null 그룹(신고 아닌 문의 11건)은 사유 칩에 넣지 않는다 — "사유 미상 11건" 칩이 생기면 오해를 부른다.
        byReportReason: {
          spam: 2,
          harassment: 0,
          impersonation: 0,
          inappropriate: 0,
          other: 0,
        },
        // '전체 사유' 건수는 null 그룹까지 합친 같은 필터의 총 건수다.
        reportReasonTotal: 13,
      });
    });

    // facet 규칙: 각 칩의 건수는 "자기 자신을 뺀 나머지 필터" 로 집계해야 "이걸 고르면 몇 건이
    // 되는지" 를 뜻한다. reportReason 이 자기 facet 집계에 섞여 들어가면 고른 사유만 남아
    // 다른 사유 칩이 전부 0 이 된다.
    it('reportReason 필터는 목록에는 걸리지만 자기 facet 집계에는 걸리지 않는다', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(activeAdminRecord);
      prisma.v1Inquiry.findMany.mockResolvedValue([makeInquiryRow()]);
      prisma.v1Inquiry.groupBy
        .mockResolvedValueOnce([{ status: 'received', _count: { _all: 2 } }])
        .mockResolvedValueOnce([{ category: 'report', _count: { _all: 2 } }])
        .mockResolvedValueOnce([
          { reportReason: 'spam', _count: { _all: 2 } },
          { reportReason: 'harassment', _count: { _all: 5 } },
        ]);

      const result = await service.listInquiries(adminAuthUser, {
        category: 'report',
        reportReason: 'spam',
      });

      // 목록 조회에는 사유가 걸린다.
      expect(prisma.v1Inquiry.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ reportReason: 'spam' }),
        }),
      );
      // 사유 facet 집계에는 사유가 빠진다 — 세 번째 groupBy 호출이 그것이다.
      const reportReasonGroupByArgs = prisma.v1Inquiry.groupBy.mock.calls[2][0];
      expect(reportReasonGroupByArgs.by).toEqual(['reportReason']);
      expect(reportReasonGroupByArgs.where).not.toHaveProperty('reportReason');
      // 그래서 고르지 않은 사유의 건수도 그대로 보인다.
      expect(result.summary.byReportReason).toMatchObject({ spam: 2, harassment: 5 });
    });
  });

  describe('listInquiries 전체 사유 건수', () => {
    it('사유 미지정 신고(null)도 reportReasonTotal 에 포함되고 사유 칩은 지정된 사유만 센다', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(activeAdminRecord);
      prisma.v1Inquiry.findMany.mockResolvedValue([makeInquiryRow()]);
      prisma.v1Inquiry.groupBy
        .mockResolvedValueOnce([{ status: 'received', _count: { _all: 4 } }])
        .mockResolvedValueOnce([{ category: 'report', _count: { _all: 4 } }])
        .mockResolvedValueOnce([
          { reportReason: null, _count: { _all: 1 } },
          { reportReason: 'spam', _count: { _all: 2 } },
          { reportReason: 'harassment', _count: { _all: 1 } },
        ]);

      const result = await service.listInquiries(adminAuthUser, { category: 'report' });

      expect(result.summary.total).toBe(4);
      expect(result.summary.reportReasonTotal).toBe(4);
      expect(result.summary.byReportReason).toMatchObject({ spam: 2, harassment: 1 });
    });
  });

  // ─── 신고 롤업 집계 ─────────────────────────────────────────────────────────

  describe('신고 롤업', () => {
    it('신고 상세에 대상 팀의 최근 30일 신고 요약이 붙는다', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(activeAdminRecord);
      prisma.v1Inquiry.findUnique.mockResolvedValue({
        ...makeInquiryDetailRow(),
        category: 'report',
        reportedTeamId: 'team-x',
        reportedTeam: { id: 'team-x', name: '문제팀', status: 'active' },
      });
      prisma.v1Inquiry.count.mockResolvedValue(3);
      prisma.v1Inquiry.groupBy.mockResolvedValue([
        { reportReason: 'spam', _count: { _all: 2 } },
        { reportReason: 'harassment', _count: { _all: 1 } },
      ]);

      const result = await service.getInquiry(adminAuthUser, 'inq-1');

      expect(result.reportedTeam).toMatchObject({
        teamId: 'team-x',
        name: '문제팀',
        status: 'active',
        recentReportCount: 3,
      });
      expect(result.reportedTeam?.reasonBreakdown).toEqual({ spam: 2, harassment: 1 });
    });

    it('대상 팀이 없는 문의는 요약이 null 이다', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(activeAdminRecord);
      prisma.v1Inquiry.findUnique.mockResolvedValue({
        ...makeInquiryDetailRow(),
        category: 'account',
        reportedTeamId: null,
        reportedTeam: null,
      });

      const result = await service.getInquiry(adminAuthUser, 'inq-1');

      expect(result.reportedTeam).toBeNull();
      // 대상이 없으면 집계 쿼리를 아예 돌리지 않는다 — 모든 문의 상세가 비용을 치르면 안 된다.
      expect(prisma.v1Inquiry.count).not.toHaveBeenCalled();
    });

    it('reportedTeamId 필터가 목록 조회에 걸린다', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(activeAdminRecord);
      prisma.v1Inquiry.findMany.mockResolvedValue([makeInquiryRow()]);
      prisma.v1Inquiry.groupBy.mockResolvedValue([]);

      await service.listInquiries(adminAuthUser, { reportedTeamId: 'team-x' } as any);

      expect(prisma.v1Inquiry.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ reportedTeamId: 'team-x' }) }),
      );
    });

    it('신고 누적 팀 목록은 건수 내림차순으로 돌려준다', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(activeAdminRecord);
      prisma.v1Inquiry.groupBy.mockResolvedValue([
        { reportedTeamId: 'team-a', _count: { _all: 5 }, _max: { createdAt: new Date('2026-08-20') } },
        { reportedTeamId: 'team-b', _count: { _all: 2 }, _max: { createdAt: new Date('2026-08-22') } },
      ]);
      prisma.v1Team.findMany.mockResolvedValue([
        { id: 'team-a', name: 'A팀', status: 'active' },
        { id: 'team-b', name: 'B팀', status: 'suspended' },
      ]);

      const result = await service.listReportedTeams(adminAuthUser, {} as any);

      expect(result.items.map((i: any) => i.teamId)).toEqual(['team-a', 'team-b']);
      expect(result.items[0]).toMatchObject({ name: 'A팀', status: 'active', totalCount: 5 });
    });
  });

  // ─── 대리 차단 ──────────────────────────────────────────────────────────────

  describe('대리 차단', () => {
    function reportRow() {
      return {
        id: 'inq-1',
        userId: 'reporter',
        category: 'report',
        relatedType: 'team_contact',
        relatedId: 'c1',
        reportedTeamId: 'B',
      };
    }

    // 차단당한 팀의 운영진이 자기 설정 화면에서 이 사유를 본다. 문의 UUID 를 넣으면 아무
    // 의미도 전달하지 못하면서 좁은 화면에서 두 줄로 접혀 해제 버튼까지 밀어낸다.
    // 추적용 id 는 감사 로그가 따로 들고 있어야 한다 — 읽는 사람이 다르다.
    it('팀에 보이는 차단 사유에는 문의 id 가 들어가지 않는다', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(activeAdminRecord);
      prisma.v1Inquiry.findUnique.mockResolvedValue({
        id: 'inq-1', userId: 'reporter', category: 'report',
        relatedType: 'team_contact', relatedId: 'c1', reportedTeamId: 'B',
      });
      prisma.v1TeamContact.findUnique.mockResolvedValue({ fromTeamId: 'A', toTeamId: 'B' });
      prisma.v1TeamContactBlock.create.mockResolvedValue({ id: 'b1' });

      await service.blockReportedTeam(adminAuthUser, 'inq-1');

      const blockReason = prisma.v1TeamContactBlock.create.mock.calls[0][0].data.reason;
      expect(blockReason).not.toContain('inq-1');
      expect(blockReason).toContain('신고');

      // 감사 로그의 **reason** 에 추적용 id 가 남아야 한다.
      // JSON.stringify(logArgs) 로 훑으면 targetId 가 이미 'inq-1' 이라 reason 이 id 를
      // 잃어도 통과한다 — 검증한다고 주장하는 것을 실제로는 검증하지 못한다.
      const logArgs = prisma.v1AdminActionLog.create.mock.calls[0][0].data;
      expect(logArgs.reason).toContain('inq-1');
    });

    it('신고자 팀 명의로 대상 팀을 차단하고 사유를 남긴다', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(activeAdminRecord);
      prisma.v1Inquiry.findUnique.mockResolvedValue(reportRow());
      prisma.v1TeamContact.findUnique.mockResolvedValue({ fromTeamId: 'A', toTeamId: 'B' });
      prisma.v1TeamContactBlock.create.mockResolvedValue({ id: 'b1' });

      const result = await service.blockReportedTeam(adminAuthUser, 'inq-1');

      expect(prisma.v1TeamContactBlock.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            teamId: 'A',
            blockedTeamId: 'B',
            // 팀에 보이는 사유다 — 문의 id 가 아니라 사람이 읽는 문장이어야 한다.
          // (추적용 id 는 감사 로그가 따로 들고 있고, 바로 아래 테스트가 그것을 단언한다.)
          reason: expect.stringContaining('신고'),
          }),
        }),
      );
      expect(result).toMatchObject({ alreadyBlocked: false, teamId: 'A', blockedTeamId: 'B' });
    });

    // Phase 2·3 과 같은 함정: 이 저장소엔 전역 P2002 필터가 없다.
    it('이미 차단돼 있으면 500 이 아니라 멱등하게 통과한다', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(activeAdminRecord);
      prisma.v1Inquiry.findUnique.mockResolvedValue(reportRow());
      prisma.v1TeamContact.findUnique.mockResolvedValue({ fromTeamId: 'A', toTeamId: 'B' });
      prisma.v1TeamContactBlock.create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'x' }),
      );

      const result = await service.blockReportedTeam(adminAuthUser, 'inq-1');

      expect(result).toMatchObject({ alreadyBlocked: true });
    });

    it('대상 팀이 없는 신고는 409 로 거부한다', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(activeAdminRecord);
      prisma.v1Inquiry.findUnique.mockResolvedValue({ ...reportRow(), reportedTeamId: null });

      await expect(service.blockReportedTeam(adminAuthUser, 'inq-1')).rejects.toMatchObject({
        response: { code: 'REPORT_TARGET_UNKNOWN' },
      });
    });

    it('support 관리자는 403 이다', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue({ ...activeAdminRecord, adminRole: 'support' });

      await expect(service.blockReportedTeam(adminAuthUser, 'inq-1')).rejects.toMatchObject({
        response: { code: 'PERMISSION_DENIED' },
      });
    });
  });

  // ─── globalSearch (커맨드 팔레트 전역 검색) ────────────────────────────────

  describe('globalSearch', () => {
    it('throws 403 for non-admin', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(null);
      await expect(service.globalSearch(nonAdminAuthUser, { q: 'kim' })).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('returns empty domains for blank q without touching the DB', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(activeAdminRecord);
      const result = await service.globalSearch(adminAuthUser, { q: '   ' });
      expect(result).toEqual({
        users: [],
        teams: [],
        tournaments: [],
        leagues: [],
        matches: [],
        teamMatches: [],
        venues: [],
        rentalBookings: [],
        inquiries: [],
      });
      expect(prisma.v1User.findMany).not.toHaveBeenCalled();
      expect(prisma.v1Team.findMany).not.toHaveBeenCalled();
      expect(prisma.v1Tournament.findMany).not.toHaveBeenCalled();
      expect(prisma.v1Match.findMany).not.toHaveBeenCalled();
      expect(prisma.v1TeamMatch.findMany).not.toHaveBeenCalled();
      expect(prisma.v1Venue.findMany).not.toHaveBeenCalled();
      expect(prisma.v1VenueBooking.findMany).not.toHaveBeenCalled();
      expect(prisma.v1Inquiry.findMany).not.toHaveBeenCalled();
    });

    it('searches teamMatches, venues, rentalBookings (including TM-XXXX seq), and inquiries', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(activeAdminRecord);
      prisma.v1User.findMany.mockResolvedValue([]);
      prisma.v1Team.findMany.mockResolvedValue([]);
      prisma.v1Tournament.findMany.mockResolvedValue([]);
      prisma.v1Match.findMany.mockResolvedValue([]);
      prisma.v1TeamMatch.findMany.mockResolvedValue([
        { id: 'tm-1', title: '광교 팀매치', placeName: '케이풋살파크', status: 'recruiting' },
      ]);
      prisma.v1Venue.findMany.mockResolvedValue([
        { id: 'v-1', name: '케이풋살파크 광교점', address: '수원시 영통구', status: 'published' },
      ]);
      prisma.v1VenueBooking.findMany.mockResolvedValue([
        {
          id: 'b-1',
          seq: 12,
          status: 'requested',
          guestName: null,
          court: { name: 'C코트', venue: { name: '케이풋살파크 광교점' } },
        },
      ]);
      prisma.v1Inquiry.findMany.mockResolvedValue([
        { id: 'inq-1', title: 'TM-1012 환불 문의', category: 'payment', status: 'received' },
      ]);

      const result = await service.globalSearch(adminAuthUser, { q: 'TM-1012' });

      expect(prisma.v1TeamMatch.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ tournamentId: null, deletedAt: null }),
          take: 5,
        }),
      );
      expect(prisma.v1Venue.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ deletedAt: null }),
          take: 5,
        }),
      );
      expect(prisma.v1VenueBooking.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            deletedAt: null,
            court: { deletedAt: null, venue: { deletedAt: null } },
            OR: expect.arrayContaining([{ seq: 12 }]),
          }),
          take: 5,
        }),
      );
      expect(result.teamMatches).toEqual([
        { teamMatchId: 'tm-1', label: '광교 팀매치', sublabel: '케이풋살파크', status: 'recruiting' },
      ]);
      expect(result.venues).toEqual([
        { venueId: 'v-1', label: '케이풋살파크 광교점', sublabel: '수원시 영통구', status: 'published' },
      ]);
      expect(result.rentalBookings).toEqual([
        {
          bookingId: 'b-1',
          bookingNo: 'TM-1012',
          label: 'TM-1012',
          sublabel: '케이풋살파크 광교점 · C코트',
          status: 'requested',
        },
      ]);
      expect(result.inquiries).toEqual([
        { inquiryId: 'inq-1', label: 'TM-1012 환불 문의', sublabel: 'payment', status: 'received' },
      ]);
    });

    it('omits seq filter when numeric query exceeds PostgreSQL INT4 max (avoids 500 overflow)', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(activeAdminRecord);
      prisma.v1User.findMany.mockResolvedValue([]);
      prisma.v1Team.findMany.mockResolvedValue([]);
      prisma.v1Tournament.findMany.mockResolvedValue([]);
      prisma.v1Match.findMany.mockResolvedValue([]);
      prisma.v1TeamMatch.findMany.mockResolvedValue([]);
      prisma.v1Venue.findMany.mockResolvedValue([]);
      prisma.v1VenueBooking.findMany.mockResolvedValue([]);
      prisma.v1Inquiry.findMany.mockResolvedValue([]);

      await service.globalSearch(adminAuthUser, { q: '202612310001' });

      const bookingCall = prisma.v1VenueBooking.findMany.mock.calls[0][0] as {
        where: { OR: Array<Record<string, unknown>> };
      };
      expect(bookingCall.where.OR.some((clause) => 'seq' in clause)).toBe(false);
    });

    it('me() returns admin displayName from profile realName/nickname and email', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(activeAdminRecord);
      prisma.v1User.findUnique.mockResolvedValue({
        email: 'admin@teameet.v1',
        profile: { realName: '박성준', nickname: '운영닉', displayName: '표시명' },
      });

      const me = await service.me(adminAuthUser);

      expect(me).toMatchObject({
        userId: 'admin-user-id',
        adminRole: 'owner',
        displayName: '박성준',
        email: 'admin@teameet.v1',
      });
    });

    it('finds tournaments by title within the admin tournament list scope', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(activeAdminRecord);
      prisma.v1User.findMany.mockResolvedValue([]);
      prisma.v1Team.findMany.mockResolvedValue([]);
      prisma.v1Match.findMany.mockResolvedValue([]);
      prisma.v1Tournament.findMany.mockResolvedValue([
        { id: 'tour-1', title: 'KUFF 대학왕중왕전', venue: 'KUFF 중앙 풋살 스타디움', status: 'in_progress' },
      ]);

      const result = await service.globalSearch(adminAuthUser, { q: ' kuff ' });

      // 대회 목록과 같은 범위: 정규 리그·지운 대회는 제외한다.
      expect(prisma.v1Tournament.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            ...TOURNAMENT_SURFACE_KIND,
            deletedAt: null,
            title: { contains: 'kuff', mode: 'insensitive' },
          },
          take: 5,
        }),
      );
      expect(result.tournaments).toEqual([
        {
          tournamentId: 'tour-1',
          label: 'KUFF 대학왕중왕전',
          sublabel: 'KUFF 중앙 풋살 스타디움',
          status: 'in_progress',
        },
      ]);
    });

    it('finds regular leagues by league or series title, separately from tournaments', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(activeAdminRecord);
      prisma.v1User.findMany.mockResolvedValue([]);
      prisma.v1Team.findMany.mockResolvedValue([]);
      prisma.v1Match.findMany.mockResolvedValue([]);
      prisma.v1Tournament.findMany.mockImplementation(async (args: { where: { kind?: string } }) =>
        args.where.kind === 'regular_league'
          ? [{ id: 'lg-1', title: 'KUFF 정규 리그', status: 'in_progress', series: { title: 'KUFF 체계' } }]
          : [],
      );

      const result = await service.globalSearch(adminAuthUser, { q: 'kuff' });

      const contains = { contains: 'kuff', mode: 'insensitive' };
      expect(prisma.v1Tournament.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            kind: 'regular_league',
            deletedAt: null,
            OR: [{ title: contains }, { series: { title: contains } }],
          }),
          take: 5,
        }),
      );
      expect(result.tournaments).toEqual([]);
      expect(result.leagues).toEqual([
        { leagueId: 'lg-1', label: 'KUFF 정규 리그', sublabel: 'KUFF 체계', status: 'in_progress' },
      ]);
    });

    it('queries the same q fields as the list endpoints and maps slim palette rows', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(activeAdminRecord);
      prisma.v1User.findMany.mockResolvedValue([
        {
          id: 'u-1',
          email: 'host@teameet.v1',
          accountStatus: 'active',
          profile: { nickname: '호스트민', displayName: '호스트민' },
        },
      ]);
      prisma.v1Team.findMany.mockResolvedValue([
        { id: 't-1', name: '민FC', status: 'active' },
      ]);
      prisma.v1Match.findMany.mockResolvedValue([
        { id: 'm-1', title: '민 매치', placeName: '서울 풋살장', status: 'open' },
      ]);

      const result = await service.globalSearch(adminAuthUser, { q: ' 민 ' });

      // 회원 검색은 목록 API와 동일한 4개 필드 OR (nickname/realName/displayName/email)
      const userWhere = prisma.v1User.findMany.mock.calls[0][0].where;
      expect(userWhere.OR).toHaveLength(4);
      expect(userWhere.OR).toEqual(
        expect.arrayContaining([
          { profile: { nickname: { contains: '민', mode: 'insensitive' } } },
          { email: { contains: '민', mode: 'insensitive' } },
        ]),
      );
      // 도메인당 최대 5건
      expect(prisma.v1User.findMany.mock.calls[0][0].take).toBe(5);
      expect(prisma.v1Team.findMany.mock.calls[0][0].take).toBe(5);
      expect(prisma.v1Match.findMany.mock.calls[0][0].take).toBe(5);

      expect(result.users).toEqual([
        { userId: 'u-1', label: '호스트민', sublabel: 'host@teameet.v1', status: 'active' },
      ]);
      expect(result.teams).toEqual([{ teamId: 't-1', label: '민FC', status: 'active' }]);
      expect(result.matches).toEqual([
        { matchId: 'm-1', label: '민 매치', sublabel: '서울 풋살장', status: 'open' },
      ]);
    });

    it('falls back to displayName then email when nickname is missing', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(activeAdminRecord);
      prisma.v1User.findMany.mockResolvedValue([
        { id: 'u-2', email: 'no-nick@teameet.v1', accountStatus: 'active', profile: null },
      ]);
      prisma.v1Team.findMany.mockResolvedValue([]);
      prisma.v1Match.findMany.mockResolvedValue([]);

      const result = await service.globalSearch(adminAuthUser, { q: 'no-nick' });
      expect(result.users[0].label).toBe('no-nick@teameet.v1');
    });
  });


  // ─── hubInbox (할 일 인박스 집계) ──────────────────────────────────────────

  describe('hubInbox', () => {
    it('throws 403 for non-admin', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(null);
      await expect(service.hubInbox(nonAdminAuthUser)).rejects.toThrow(ForbiddenException);
    });

    it('aggregates actionable registrations and review-pending fixtures per tournament with titles', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(activeAdminRecord);
      prisma.v1TournamentRegistration.groupBy.mockResolvedValue([
        { tournamentId: 'tour-1', _count: { _all: 3 } },
        { tournamentId: 'tour-2', _count: { _all: 7 } },
      ]);
      prisma.v1TeamMatch.groupBy.mockResolvedValue([
        { tournamentId: 'tour-1', _count: { _all: 2 } },
        { tournamentId: 'tour-3', _count: { _all: 1 } },
        { tournamentId: null, _count: { _all: 99 } },
      ]);
      prisma.v1Inquiry.count.mockResolvedValue(4);
      prisma.v1Tournament.count.mockResolvedValue(2);
      prisma.v1Tournament.findMany.mockResolvedValue([
        { id: 'tour-1', title: '가을 풋살컵' },
        { id: 'tour-2', title: '주말 리그' },
        { id: 'tour-3', title: '신년 대회' },
      ]);

      const result = await service.hubInbox(adminAuthUser);

      // 처리 대기 신청 상태 4종만 센다 (입금확인/확정대기/취소요청)
      const regWhere = prisma.v1TournamentRegistration.groupBy.mock.calls[0][0].where;
      expect(regWhere.status.in).toEqual([
        'awaiting_payment',
        'payment_checking',
        'paid',
        'cancel_requested',
      ]);
      expect(regWhere.tournament).toEqual({
        OR: [{ kind: 'regular_tournament' }, { kind: null }],
        deletedAt: null,
      });

      // 검토 대기 = ENDED + (공식 리비전 없음 OR 열린 에스컬레이션) — result-review 화면과 동일 정의
      const teamMatchCall = prisma.v1TeamMatch.groupBy.mock.calls[0][0];
      // JS 재집계 대신 DB groupBy로 바로 센다 (Copilot 리뷰 반영)
      expect(teamMatchCall.by).toEqual(['tournamentId']);
      const teamMatchWhere = teamMatchCall.where;
      expect(teamMatchWhere.leagueId).toBeNull();
      expect(teamMatchWhere.tournamentDetails).toEqual({ isNot: null });
      expect(teamMatchWhere.game.is.sourceType).toBe('TEAM_MATCH');
      expect(teamMatchWhere.game.is.state).toBe('ENDED');
      expect(teamMatchWhere.game.is.OR).toEqual([
        { currentOfficialRevisionId: null },
        {
          resultRevisions: {
            some: { resultEscalations: { some: { status: { in: ['PENDING', 'ACKNOWLEDGED'] } } } },
          },
        },
      ]);

      expect(result.pendingRegistrations.total).toBe(10);
      // 건수 내림차순 정렬
      expect(result.pendingRegistrations.tournaments).toEqual([
        { tournamentId: 'tour-2', title: '주말 리그', count: 7 },
        { tournamentId: 'tour-1', title: '가을 풋살컵', count: 3 },
      ]);
      expect(result.resultReviewPending.total).toBe(3);
      expect(result.resultReviewPending.tournaments).toEqual([
        { tournamentId: 'tour-1', title: '가을 풋살컵', count: 2 },
        { tournamentId: 'tour-3', title: '신년 대회', count: 1 },
      ]);
      expect(result.pendingInquiries).toBe(4);
      expect(result.tournamentsInProgress).toBe(2);
    });

    it('returns zeroed inbox without a title lookup when nothing is pending', async () => {
      prisma.v1AdminUser.findUnique.mockResolvedValue(activeAdminRecord);

      const result = await service.hubInbox(adminAuthUser);

      expect(result).toEqual({
        pendingRegistrations: { total: 0, tournaments: [] },
        resultReviewPending: { total: 0, tournaments: [] },
        pendingInquiries: 0,
        tournamentsInProgress: 0,
      });
      expect(prisma.v1Tournament.findMany).not.toHaveBeenCalled();
    });
  });

});
