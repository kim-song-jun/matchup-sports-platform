import { Test } from '@nestjs/testing';
import { V1AuthGuard } from '../auth/v1-auth.guard';
import { PrismaService } from '../prisma/prisma.service';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';

const user = {
  id: 'admin-user-1',
  email: 'admin@teameet.v1',
  accountStatus: 'active' as const,
  onboardingStatus: 'completed' as const,
};

describe('AdminController', () => {
  const adminService = {
    me: jest.fn(),
    shellBadges: jest.fn(),
    overview: jest.fn(),
    changeUserStatus: jest.fn(),
    changeMatchStatus: jest.fn(),
    setMatchOnline: jest.fn(),
    changeTeamStatus: jest.fn(),
    changeTeamMatchStatus: jest.fn(),
    actionLogs: jest.fn(),
    gameStartReverts: jest.fn(),
    operationAudits: jest.fn(),
    statusChangeLogs: jest.fn(),
    listUsers: jest.fn(),
    getUser: jest.fn(),
    deleteUser: jest.fn(),
    listMatches: jest.fn(),
    getMatch: jest.fn(),
    listTeams: jest.fn(),
    getTeam: jest.fn(),
    listPopups: jest.fn(),
    getPopup: jest.fn(),
    createPopup: jest.fn(),
    updatePopup: jest.fn(),
    deletePopup: jest.fn(),
    listNotices: jest.fn(),
    getNotice: jest.fn(),
    createNotice: jest.fn(),
    updateNotice: jest.fn(),
    deleteNotice: jest.fn(),
    listTeamMatches: jest.fn(),
    listAdmins: jest.fn(),
    grantAdmin: jest.fn(),
    updateAdmin: jest.fn(),
  };

  let controller: AdminController;

  beforeEach(async () => {
    jest.clearAllMocks();
    const moduleRef = await Test.createTestingModule({
      controllers: [AdminController],
      providers: [
        { provide: AdminService, useValue: adminService },
        { provide: PrismaService, useValue: {} },
        { provide: V1AuthGuard, useValue: { canActivate: jest.fn(() => true) } },
      ],
    }).compile();
    controller = moduleRef.get(AdminController);
  });

  it('returns admin me', async () => {
    adminService.me.mockResolvedValue({ userId: 'admin-user-1', adminRole: 'owner' });
    await expect(controller.me(user)).resolves.toEqual({ userId: 'admin-user-1', adminRole: 'owner' });
  });

  it('delegates shellBadges to adminService', async () => {
    const badges = { registrations: 3, inquiries: 2, teamMatchApplications: 1, pushApprovals: 4 };
    adminService.shellBadges.mockResolvedValue(badges);
    await expect(controller.shellBadges(user)).resolves.toEqual(badges);
    expect(adminService.shellBadges).toHaveBeenCalledWith(user);
  });

  it('returns admin overview', async () => {
    const query = { from: '2026-05-01', to: '2026-05-18' };
    adminService.overview.mockResolvedValue({ users: { active: 10 } });
    await expect(controller.overview(user, query)).resolves.toEqual({ users: { active: 10 } });
    expect(adminService.overview).toHaveBeenCalledWith(user, query);
  });

  it('delegates operationAudits to adminService', async () => {
    const query = { targetType: 'game', limit: 20 };
    const expected = { items: [], pageInfo: { hasNext: false, nextCursor: null } };
    adminService.operationAudits.mockResolvedValue(expected);
    await expect(controller.operationAudits(user, query)).resolves.toEqual(expected);
    expect(adminService.operationAudits).toHaveBeenCalledWith(user, query);
  });

  it('changes user status', async () => {
    const dto = { status: 'suspended' as const, reason: '운영 정책 위반' };
    adminService.changeUserStatus.mockResolvedValue({ userId: 'user-1', status: 'suspended' });
    await expect(controller.changeUserStatus(user, 'user-1', dto)).resolves.toEqual({
      userId: 'user-1',
      status: 'suspended',
    });
  });

  it('changes match status', async () => {
    const dto = { status: 'closed' as const, reason: '모집 마감' };
    adminService.changeMatchStatus.mockResolvedValue({ matchId: 'match-1', status: 'closed' });
    await expect(controller.changeMatchStatus(user, 'match-1', dto)).resolves.toEqual({
      matchId: 'match-1',
      status: 'closed',
    });
  });

  it('sets a match online classification through the admin service', async () => {
    const dto = { isOnline: true };
    adminService.setMatchOnline.mockResolvedValue({ matchId: 'match-1', isOnline: true, changed: true });
    await expect(controller.setMatchOnline(user, 'match-1', dto)).resolves.toEqual({
      matchId: 'match-1', isOnline: true, changed: true,
    });
    expect(adminService.setMatchOnline).toHaveBeenCalledWith(user, 'match-1', dto);
  });

  it('changes team status', async () => {
    const dto = { status: 'archived' as const, reason: '비활성 팀 정리' };
    adminService.changeTeamStatus.mockResolvedValue({ teamId: 'team-1', status: 'archived' });
    await expect(controller.changeTeamStatus(user, 'team-1', dto)).resolves.toEqual({
      teamId: 'team-1',
      status: 'archived',
    });
  });

  it('changes team match status', async () => {
    const dto = { status: 'cancelled' as const, reason: '운영 취소' };
    adminService.changeTeamMatchStatus.mockResolvedValue({
      teamMatchId: 'team-match-1',
      status: 'cancelled',
    });
    await expect(controller.changeTeamMatchStatus(user, 'team-match-1', dto)).resolves.toEqual({
      teamMatchId: 'team-match-1',
      status: 'cancelled',
    });
  });

  it('returns admin action logs', async () => {
    const query = { targetType: 'match', limit: 10 };
    adminService.actionLogs.mockResolvedValue({ items: [], nextCursor: null });
    await expect(controller.actionLogs(user, query)).resolves.toEqual({ items: [], nextCursor: null });
  });

  it('returns status change logs', async () => {
    const query = { targetType: 'user', targetId: 'user-1' };
    adminService.statusChangeLogs.mockResolvedValue({ items: [], nextCursor: null });
    await expect(controller.statusChangeLogs(user, query)).resolves.toEqual({
      items: [],
      nextCursor: null,
    });
  });

  // ─── User list / detail ────────────────────────────────────────────────────

  it('lists users and returns items + pageInfo', async () => {
    const query = { limit: 20 };
    const payload = {
      items: [
        {
          userId: 'u-1',
          nickname: '호스트민',
          displayName: '호스트민',
          email: 'host@teameet.v1',
          accountStatus: 'active',
          onboardingStatus: 'completed',
          lastLoginAt: null,
          createdAt: new Date('2026-05-18T00:00:00.000Z'),
          hostedMatchCount: 3,
          ownedTeamCount: 1,
          membershipCount: 2,
          adminRole: null,
        },
      ],
      pageInfo: { nextCursor: null, hasNext: false },
    };
    adminService.listUsers.mockResolvedValue(payload);
    await expect(controller.listUsers(user, query)).resolves.toEqual(payload);
    expect(adminService.listUsers).toHaveBeenCalledWith(user, query);
  });

  it('gets a single user detail', async () => {
    const payload = {
      userId: 'u-1',
      nickname: '호스트민',
      displayName: '호스트민',
      email: 'host@teameet.v1',
      accountStatus: 'active',
      onboardingStatus: 'completed',
      lastLoginAt: null,
      createdAt: new Date('2026-05-18T00:00:00.000Z'),
      hostedMatchCount: 3,
      ownedTeamCount: 1,
      membershipCount: 2,
      adminRole: null,
      deletedAt: null,
      withdrawalRequest: null,
      teamRoleCounts: { owner: 1, manager: 0, member: 1 },
      reputationSummary: null,
      hostedMatches: [],
      ownedTeams: [],
      teamMemberships: [],
    };
    adminService.getUser.mockResolvedValue(payload);
    await expect(controller.getUser(user, 'u-1')).resolves.toEqual(payload);
    expect(adminService.getUser).toHaveBeenCalledWith(user, 'u-1');
  });

  it('deletes a user', async () => {
    const dto = { reason: '사용자 탈퇴 요청 처리' };
    adminService.deleteUser.mockResolvedValue({ userId: 'u-1', status: 'deleted' });
    await expect(controller.deleteUser(user, 'u-1', dto)).resolves.toEqual({
      userId: 'u-1',
      status: 'deleted',
    });
    expect(adminService.deleteUser).toHaveBeenCalledWith(user, 'u-1', dto);
  });

  // ─── Match list / detail ────────────────────────────────────────────────────

  it('lists matches and returns items + pageInfo', async () => {
    const query = { status: 'recruiting' as const, limit: 10 };
    const payload = {
      items: [
        {
          matchId: 'm-1',
          title: '강남 저녁 러닝',
          sportName: '러닝',
          sportCode: 'running',
          hostUserId: 'u-1',
          hostName: '호스트민',
          placeName: '강남역',
          startAt: new Date('2026-06-20T10:00:00.000Z'),
          status: 'recruiting',
          participantCount: 1,
          maxParticipants: 6,
          createdAt: new Date('2026-05-18T00:00:00.000Z'),
        },
      ],
      pageInfo: { nextCursor: null, hasNext: false },
    };
    adminService.listMatches.mockResolvedValue(payload);
    await expect(controller.listMatches(user, query)).resolves.toEqual(payload);
    expect(adminService.listMatches).toHaveBeenCalledWith(user, query);
  });

  it('gets a single match detail', async () => {
    const payload = {
      matchId: 'm-1',
      title: '강남 저녁 러닝',
      description: '가볍게 5km',
      sportName: '러닝',
      sportCode: 'running',
      hostUserId: 'u-1',
      hostName: '호스트민',
      regionName: '강남구',
      placeName: '강남역',
      startAt: new Date('2026-06-20T10:00:00.000Z'),
      deadlineAt: null,
      status: 'recruiting',
      participantCount: 1,
      applicationCount: 0,
      maxParticipants: 6,
      createdAt: new Date('2026-05-18T00:00:00.000Z'),
    };
    adminService.getMatch.mockResolvedValue(payload);
    await expect(controller.getMatch(user, 'm-1')).resolves.toEqual(payload);
    expect(adminService.getMatch).toHaveBeenCalledWith(user, 'm-1');
  });

  // ─── Team list / detail ────────────────────────────────────────────────────

  it('lists teams and returns items + pageInfo', async () => {
    const query = { status: 'active' as const };
    const payload = {
      items: [
        {
          teamId: 't-1',
          name: '강남 러닝 크루',
          sportName: '러닝',
          ownerUserId: 'u-1',
          ownerName: '팀장원',
          memberCount: 3,
          managerCount: 1,
          status: 'active',
          createdAt: new Date('2026-05-18T00:00:00.000Z'),
        },
      ],
      pageInfo: { nextCursor: null, hasNext: false },
    };
    adminService.listTeams.mockResolvedValue(payload);
    await expect(controller.listTeams(user, query)).resolves.toEqual(payload);
    expect(adminService.listTeams).toHaveBeenCalledWith(user, query);
  });

  it('gets a single team detail', async () => {
    const payload = {
      teamId: 't-1',
      name: '강남 러닝 크루',
      sportName: '러닝',
      regionName: '강남구',
      ownerUserId: 'u-1',
      ownerName: '팀장원',
      memberCount: 3,
      managerCount: 1,
      status: 'active',
      createdAt: new Date('2026-05-18T00:00:00.000Z'),
      trustScore: null,
      recentHostedTeamMatches: [],
    };
    adminService.getTeam.mockResolvedValue(payload);
    await expect(controller.getTeam(user, 't-1')).resolves.toEqual(payload);
    expect(adminService.getTeam).toHaveBeenCalledWith(user, 't-1');
  });

  // ─── Notice list / create ─────────────────────────────────────────────────

  it('lists and creates popups through the independent popup contract', async () => {
    const query = { status: 'published' as const };
    const listPayload = {
      items: [{ popupId: 'p-1', title: '서비스 점검', status: 'published' }],
      pageInfo: { nextCursor: null, hasNext: false },
    };
    adminService.listPopups.mockResolvedValue(listPayload);
    await expect(controller.listPopups(user, query)).resolves.toEqual(listPayload);
    expect(adminService.listPopups).toHaveBeenCalledWith(user, query);

    const dto = {
      audience: 'public' as const,
      title: '서비스 점검',
      body: '점검 내용',
      targetScreens: ['home' as const],
      linkUrl: '/matches',
      linkLabel: '확인하기',
      status: 'published' as const,
      displayStartAt: null,
      displayEndAt: null,
    };
    const createPayload = { popup: { popupId: 'p-1', ...dto } };
    adminService.createPopup.mockResolvedValue(createPayload);
    await expect(controller.createPopup(user, dto)).resolves.toEqual(createPayload);
    expect(adminService.createPopup).toHaveBeenCalledWith(user, dto);
  });
  it('lists notices and returns items + pageInfo', async () => {
    const query = { status: 'published' as const, category: '안내' as const };
    const payload = {
      items: [
        {
          noticeId: 'n-1',
          title: '이번 주 이용 안내',
          body: '체크인 안내',
          audience: 'public',
          category: '안내',
          status: 'published',
          publishedAt: new Date('2026-05-18T00:00:00.000Z'),
          archivedAt: null,
          createdAt: new Date('2026-05-18T00:00:00.000Z'),
          updatedAt: new Date('2026-05-18T00:00:00.000Z'),
        },
      ],
      pageInfo: { nextCursor: null, hasNext: false },
    };
    adminService.listNotices.mockResolvedValue(payload);
    await expect(controller.listNotices(user, query)).resolves.toEqual(payload);
    expect(adminService.listNotices).toHaveBeenCalledWith(user, query);
  });

  it('creates a notice', async () => {
    const dto = {
      audience: 'public' as const,
      category: '안내' as const,
      title: '새 공지',
      body: '공지 내용',
      status: 'published' as const,
    };
    const payload = {
      notice: {
        noticeId: 'n-2',
        title: '새 공지',
        body: '공지 내용',
        audience: 'public',
        category: '안내',
        status: 'published',
      },
    };
    adminService.createNotice.mockResolvedValue(payload);
    await expect(controller.createNotice(user, dto)).resolves.toEqual(payload);
    expect(adminService.createNotice).toHaveBeenCalledWith(user, dto);
  });

  it('gets a notice', async () => {
    const payload = { notice: { noticeId: 'n-1', title: '일반 공지', body: '내용' } };
    adminService.getNotice.mockResolvedValue(payload);
    await expect(controller.getNotice(user, 'n-1')).resolves.toEqual(payload);
    expect(adminService.getNotice).toHaveBeenCalledWith(user, 'n-1');
  });

  it('updates a notice', async () => {
    const dto = {
      audience: 'public' as const,
      category: '안내' as const,
      title: '수정 공지',
      body: '수정 내용',
      status: 'draft' as const,
    };
    const payload = {
      notice: {
        noticeId: 'n-2',
        title: '수정 공지',
        body: '수정 내용',
        audience: 'public',
        category: '안내',
        status: 'draft',
      },
    };
    adminService.updateNotice.mockResolvedValue(payload);
    await expect(controller.updateNotice(user, 'n-2', dto)).resolves.toEqual(payload);
    expect(adminService.updateNotice).toHaveBeenCalledWith(user, 'n-2', dto);
  });

  it('deletes a notice', async () => {
    const payload = { noticeId: 'n-2', deleted: true };
    adminService.deleteNotice.mockResolvedValue(payload);
    await expect(controller.deleteNotice(user, 'n-2')).resolves.toEqual(payload);
    expect(adminService.deleteNotice).toHaveBeenCalledWith(user, 'n-2');
  });

  // ─── Team-match list ───────────────────────────────────────────────────────

  it('lists team-matches and returns items + pageInfo', async () => {
    const query = { status: 'recruiting' as const };
    const payload = {
      items: [
        {
          teamMatchId: 'tm-1',
          title: '토요일 풋살 상대팀 모집',
          hostTeamId: 't-1',
          hostTeamName: '강남 러닝 크루',
          sportName: '풋살',
          startAt: new Date('2026-05-23T05:00:00.000Z'),
          status: 'recruiting',
          createdAt: new Date('2026-05-18T00:00:00.000Z'),
        },
      ],
      pageInfo: { nextCursor: null, hasNext: false },
    };
    adminService.listTeamMatches.mockResolvedValue(payload);
    await expect(controller.listTeamMatches(user, query)).resolves.toEqual(payload);
    expect(adminService.listTeamMatches).toHaveBeenCalledWith(user, query);
  });

  // ─── Admin management (owner-only) ────────────────────────────────────────

  it('lists admins and returns items + pageInfo', async () => {
    const query = { status: 'active' as const };
    const payload = {
      items: [
        {
          adminUserId: 'au-1',
          userId: 'u-1',
          nickname: '어드민',
          displayName: '어드민',
          email: 'admin@teameet.v1',
          adminRole: 'owner',
          status: 'active',
          grantedByAdminUserId: null,
          grantedAt: new Date('2026-01-01T00:00:00.000Z'),
          revokedAt: null,
        },
      ],
      pageInfo: { nextCursor: null, hasNext: false },
    };
    adminService.listAdmins.mockResolvedValue(payload);
    await expect(controller.listAdmins(user, query)).resolves.toEqual(payload);
    expect(adminService.listAdmins).toHaveBeenCalledWith(user, query);
  });

  it('grants admin and returns the created row', async () => {
    const dto = { userId: 'u-2', adminRole: 'ops' as const, reason: '운영팀 합류' };
    const payload = {
      adminUserId: 'au-2',
      userId: 'u-2',
      nickname: '운영자1',
      displayName: '운영자1',
      email: 'ops@teameet.v1',
      adminRole: 'ops',
      status: 'active',
      grantedByAdminUserId: 'u-owner',
      grantedAt: new Date('2026-06-12T00:00:00.000Z'),
      revokedAt: null,
    };
    adminService.grantAdmin.mockResolvedValue(payload);
    await expect(controller.grantAdmin(user, dto)).resolves.toEqual(payload);
    expect(adminService.grantAdmin).toHaveBeenCalledWith(user, dto);
  });

  it('updates admin role and returns the updated row', async () => {
    const dto = { adminRole: 'support' as const, reason: '역할 조정' };
    const payload = {
      adminUserId: 'au-2',
      userId: 'u-2',
      nickname: '운영자1',
      displayName: '운영자1',
      email: 'ops@teameet.v1',
      adminRole: 'support',
      status: 'active',
      grantedByAdminUserId: 'u-owner',
      grantedAt: new Date('2026-06-12T00:00:00.000Z'),
      revokedAt: null,
    };
    adminService.updateAdmin.mockResolvedValue(payload);
    await expect(controller.updateAdmin(user, 'u-2', dto)).resolves.toEqual(payload);
    expect(adminService.updateAdmin).toHaveBeenCalledWith(user, 'u-2', dto);
  });
});
