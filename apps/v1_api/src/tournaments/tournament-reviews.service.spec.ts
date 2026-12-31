/**
 * tournament-reviews.service.spec.ts
 *
 * Contract tests for the tournament awards admin gate (security fix)
 * and the roster-only recipient enforcement.
 * Verifies: non-admin authenticated users get 403 on both listAwards (GET)
 * and setAwards (PUT), support-role admins cannot mutate via setAwards,
 * a legitimate admin can still read/write awards end-to-end, and setAwards
 * rejects recipients/teams that are not in the tournament roster
 * (400 AWARD_RECIPIENT_NOT_IN_ROSTER, no mutation executed).
 * Forbidden/invalid paths verify "no DB mutation" as behaviour by asserting
 * the Prisma $transaction/deleteMany mocks were not invoked; success paths
 * assert persisted values and the admin audit log record.
 */
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import { AdminContextService } from '../common/admin-context.service';
import { TournamentAwardItemDto, TournamentReviewsService } from './tournament-reviews.service';
import { NotificationsService } from '../notifications/notifications.service';
import { kindAwareFindFirst } from '../../test/helpers/kind-aware-find-first';

const ownerAuthUser = {
  id: 'owner-user-id',
  email: 'admin@teameet.v1',
  accountStatus: 'active' as const,
  onboardingStatus: 'completed' as const,
};
const supportAuthUser = {
  id: 'support-user-id',
  email: 'support@teameet.v1',
  accountStatus: 'active' as const,
  onboardingStatus: 'completed' as const,
};
/**
 * 수상 알림 발송 목. 이 스위트는 DB 없이 도는 서비스 단위 테스트라 실제 발송을
 * 태우지 않는다 — "누구에게 몇 번 보냈는가"만 계약으로 고정한다.
 */
const notifications = { emitNotification: jest.fn() } as unknown as NotificationsService;

const plainUser = {
  id: 'plain-user-id',
  email: 'user@teameet.v1',
  accountStatus: 'active' as const,
  onboardingStatus: 'completed' as const,
};

const ownerAdminRecord = {
  id: 'owner-admin-id',
  userId: 'owner-user-id',
  adminRole: 'owner' as const,
  status: 'active' as const,
  user: { accountStatus: 'active' as const },
};
const supportAdminRecord = {
  id: 'support-admin-id',
  userId: 'support-user-id',
  adminRole: 'support' as const,
  status: 'active' as const,
  user: { accountStatus: 'active' as const },
};

function awardRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'award-1',
    tournamentId: 'tournament-1',
    bracketTrack: 'overall',
    awardType: 'mvp',
    awardLabel: 'MVP',
    iconKey: 'crown',
    recipientName: '김철수',
    recipientUserId: 'user-kim',
    teamName: '레알마드리드',
    note: null,
    sortOrder: 0,
    createdAt: new Date('2026-06-14T00:00:00.000Z'),
    ...overrides,
  };
}

function reviewRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'review-1',
    tournamentId: 'tournament-1',
    authorUserId: 'plain-user-id',
    teamName: '레알마드리드',
    rating: 5,
    comment: '좋은 대회였어요',
    photoUrls: [],
    hiddenAt: null,
    hiddenReason: null,
    createdAt: new Date('2026-06-14T00:00:00.000Z'),
    author: { id: 'plain-user-id', profile: { nickname: '김철수', profileImageUrl: null } },
    ...overrides,
  };
}

type ReviewCompetitionFixture = {
  readonly id: string;
  readonly kind: string | null;
  readonly isPublic: boolean;
  readonly deletedAt: Date | null;
  readonly status: string;
};

type ReviewCompetitionWhere = Omit<Partial<ReviewCompetitionFixture>, 'status'> & {
  status?: string | { not: string };
  AND?: ReviewCompetitionWhere | ReviewCompetitionWhere[];
  OR?: ReviewCompetitionWhere[];
};

// Evaluate the lookup's actual kind, identity, visibility and lifecycle predicates.
// Omitting a predicate must admit its fixture, so the corresponding regression fails.
function matchesReviewCompetition(row: ReviewCompetitionFixture, where: ReviewCompetitionWhere): boolean {
  const and = where.AND === undefined ? [] : Array.isArray(where.AND) ? where.AND : [where.AND];
  return and.every((clause) => matchesReviewCompetition(row, clause))
    && (where.OR === undefined || where.OR.some((clause) => matchesReviewCompetition(row, clause)))
    && (where.id === undefined || row.id === where.id)
    && (where.kind === undefined || row.kind === where.kind)
    && (where.isPublic === undefined || row.isPublic === where.isPublic)
    && (where.deletedAt === undefined || row.deletedAt === where.deletedAt)
    && (where.status === undefined
      || (typeof where.status === 'string' ? row.status === where.status : row.status !== where.status.not));
}

type ReviewRegistrationFixture = {
  readonly tournamentId: string;
  readonly teamId: string;
  readonly status: string;
  readonly team: {
    readonly name: string;
    readonly status: string;
    readonly deletedAt: Date | null;
    readonly memberships: readonly { userId: string; status: string; role: string }[];
  };
};

type ReviewRegistrationWhere = {
  tournamentId?: string;
  status?: string;
  team?: {
    status?: string;
    deletedAt?: Date | null;
    memberships?: { some: { userId?: string; status?: string; role?: { in: string[] } } };
  };
};

function matchesReviewRegistration(row: ReviewRegistrationFixture, where: ReviewRegistrationWhere): boolean {
  const membership = where.team?.memberships?.some;
  return (where.tournamentId === undefined || row.tournamentId === where.tournamentId)
    && (where.status === undefined || row.status === where.status)
    && (where.team?.status === undefined || row.team.status === where.team.status)
    && (where.team?.deletedAt === undefined || row.team.deletedAt === where.team.deletedAt)
    && (membership === undefined || row.team.memberships.some((member) =>
      (membership.userId === undefined || member.userId === membership.userId)
      && (membership.status === undefined || member.status === membership.status)
      && (membership.role === undefined || membership.role.in.includes(member.role))));
}

describe('TournamentReviewsService — public competition reviews', () => {
  let service: TournamentReviewsService;
  let competitions: ReviewCompetitionFixture[];
  let reviews: ReturnType<typeof reviewRow>[];
  let prisma: {
    v1Tournament: { findFirst: jest.Mock };
    v1TournamentReview: { findMany: jest.Mock; count: jest.Mock };
  };

  beforeEach(async () => {
    competitions = [];
    reviews = [];
    const visibleReviews = (where: { tournamentId: string; hiddenAt?: Date | null }) =>
      reviews.filter((review) => review.tournamentId === where.tournamentId
        && (where.hiddenAt === undefined || review.hiddenAt === where.hiddenAt));
    prisma = {
      v1Tournament: {
        findFirst: jest.fn().mockImplementation(({ where }: { where: ReviewCompetitionWhere }) =>
          Promise.resolve(competitions.find((row) => matchesReviewCompetition(row, where)) ?? null)),
      },
      v1TournamentReview: {
        findMany: jest.fn().mockImplementation(({ where, skip, take }) =>
          Promise.resolve(visibleReviews(where).slice(skip, skip + take))),
        count: jest.fn().mockImplementation(({ where }) => Promise.resolve(visibleReviews(where).length)),
      },
    };
    const module = await Test.createTestingModule({
      providers: [
        TournamentReviewsService,
        { provide: PrismaService, useValue: prisma },
        { provide: AdminContextService, useValue: {} },
        { provide: NotificationsService, useValue: notifications },
      ],
    }).compile();
    service = module.get(TournamentReviewsService);
  });

  it.each(['regular_tournament', 'regular_league', null])(
    'returns a genuine empty page for a public completed competition with kind %s',
    async (kind) => {
      // Given
      competitions.push({ id: 'competition-1', kind, isPublic: true, deletedAt: null, status: 'completed' });

      // When
      const result = await service.listReviews('competition-1');

      // Then
      expect(result).toEqual({ items: [], total: 0, page: 1, pageSize: 10 });
    },
  );

  it('returns only the requested league visible reviews and total with pagination', async () => {
    // Given
    competitions.push({ id: 'league-1', kind: 'regular_league', isPublic: true, deletedAt: null, status: 'completed' });
    reviews.push(
      reviewRow({ id: 'league-visible-1', tournamentId: 'league-1' }),
      reviewRow({ id: 'league-visible-2', tournamentId: 'league-1', rating: 4 }),
      reviewRow({ id: 'league-hidden', tournamentId: 'league-1', hiddenAt: new Date('2026-10-01') }),
      reviewRow({ id: 'other-competition-review', tournamentId: 'other-competition' }),
    );

    // When
    const result = await service.listReviews('league-1', { page: 2, pageSize: 1 });

    // Then
    expect(result).toEqual({
      items: [{
        id: 'league-visible-2', authorId: plainUser.id, authorNickname: '김철수',
        authorProfileImageUrl: null, teamName: '레알마드리드', rating: 4,
        comment: '좋은 대회였어요', photoUrls: [], createdAt: '2026-06-14T00:00:00.000Z',
      }],
      total: 2, page: 2, pageSize: 1,
    });
  });

  it.each<{ label: string; overrides: Partial<ReviewCompetitionFixture> }>([
    { label: 'private league', overrides: { kind: 'regular_league', isPublic: false } },
    { label: 'private tournament', overrides: { isPublic: false } },
    { label: 'deleted league', overrides: { kind: 'regular_league', deletedAt: new Date('2026-10-01') } },
    { label: 'deleted tournament', overrides: { deletedAt: new Date('2026-10-01') } },
    { label: 'unsupported kind', overrides: { kind: 'unsupported_kind' } },
    { label: 'unknown id', overrides: { id: 'other-competition' } },
  ])('rejects a $label without querying its reviews', async ({ overrides }) => {
    // Given
    competitions.push({
      id: 'competition-1', kind: 'regular_tournament', isPublic: true,
      deletedAt: null, status: 'completed', ...overrides,
    });

    // When
    const attempt = service.listReviews('competition-1');

    // Then
    await expect(attempt).rejects.toMatchObject({ response: { code: 'TOURNAMENT_NOT_FOUND' } });
    expect(prisma.v1TournamentReview.findMany).not.toHaveBeenCalled();
    expect(prisma.v1TournamentReview.count).not.toHaveBeenCalled();
  });
});

/** confirmed 등록 2건 — '레알마드리드'(김철수·이영희), '바르셀로나'(박지성) */
const confirmedRegistrationRows = [
  {
    teamId: 'team-real',
    team: { name: '레알마드리드' },
    players: [
      { userId: 'user-kim', realName: '김철수' },
      { userId: 'user-lee', realName: '이영희' },
    ],
  },
  {
    teamId: 'team-barca',
    team: { name: '바르셀로나' },
    players: [{ userId: 'user-park', realName: '박지성' }],
  },
];

describe('TournamentReviewsService — awards admin gate', () => {
  it('TournamentAwardItemDto: 이름을 가진 시상 범위를 받고 빈 bracketTrack은 거절한다', () => {
    const validAward = {
      awardType: 'mvp',
      awardLabel: 'MVP',
      recipientName: '김철수',
      recipientUserId: '01900000-0000-7000-8000-000000000001',
    };
    for (const bracketTrack of ['upper', 'lower']) {
      const dto = plainToInstance(TournamentAwardItemDto, { ...validAward, bracketTrack });
      expect(validateSync(dto, { whitelist: true, forbidNonWhitelisted: true })).toHaveLength(0);
    }

    const invalid = plainToInstance(TournamentAwardItemDto, { ...validAward, bracketTrack: '' });
    expect(validateSync(invalid, { whitelist: true, forbidNonWhitelisted: true })).not.toHaveLength(0);
  });

  let service: TournamentReviewsService;
  let prisma: {
    v1AdminUser: { findUnique: jest.Mock };

    v1TournamentStaffAssignment: { findFirst: jest.Mock };
    v1Tournament: { findFirst: jest.Mock };
    v1TournamentAward: {
      findMany: jest.Mock;
      deleteMany: jest.Mock;
      create: jest.Mock;
    };
    v1TournamentRegistration: { findMany: jest.Mock };
    v1TournamentReview: {
      findMany: jest.Mock;
      count: jest.Mock;
      findFirst: jest.Mock;
      update: jest.Mock;
    };
    v1AdminActionLog: { create: jest.Mock };
    $transaction: jest.Mock;
    $executeRaw: jest.Mock;
    $queryRaw: jest.Mock;
  };

  beforeEach(async () => {
    // 알림 목은 스위트 전역이라 테스트마다 초기화하지 않으면 호출 횟수가 누적된다.
    (notifications.emitNotification as jest.Mock).mockClear();
    prisma = {
      v1AdminUser: { findUnique: jest.fn() },

      v1TournamentStaffAssignment: { findFirst: jest.fn().mockResolvedValue(null) },
      v1Tournament: { findFirst: jest.fn() },
      v1TournamentAward: {
        findMany: jest.fn(),
        deleteMany: jest.fn(),
        create: jest.fn(),
      },
      v1TournamentRegistration: { findMany: jest.fn() },
      v1TournamentReview: {
        findMany: jest.fn(),
        count: jest.fn(),
        findFirst: jest.fn(),
        update: jest.fn(),
      },
      v1AdminActionLog: { create: jest.fn().mockResolvedValue({ id: 'action-log-1' }) },
      $transaction: jest.fn(),
      $executeRaw: jest.fn().mockResolvedValue(0),
      $queryRaw: jest.fn().mockResolvedValue([]),
    };
    (prisma.$transaction as jest.Mock).mockImplementation(async (arg: unknown) =>
      Array.isArray(arg)
        ? Promise.all(arg as Promise<unknown>[])
        : (arg as (tx: unknown) => Promise<unknown>)(prisma),
    );

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TournamentReviewsService,
        AdminContextService,
        { provide: PrismaService, useValue: prisma },
        { provide: NotificationsService, useValue: notifications },
      ],
    }).compile();

    service = module.get(TournamentReviewsService);
  });

  afterEach(() => jest.clearAllMocks());

  // ─── listAwards (GET) ───────────────────────────────────────────────────

  it('listAwards: non-admin authenticated user → 403 PERMISSION_DENIED', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(null);

    await expect(
      service.listAwards(plainUser, 'tournament-1'),
    ).rejects.toThrow(ForbiddenException);
    expect(prisma.v1TournamentAward.findMany).not.toHaveBeenCalled();
  });

  it('listAwards: support admin can read (read-only gate)', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(supportAdminRecord);
    prisma.v1TournamentAward.findMany.mockResolvedValue([awardRow()]);

    const result = await service.listAwards(supportAuthUser, 'tournament-1');

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ id: 'award-1', awardType: 'mvp' });
  });

  it('listAwards: owner admin can read', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1TournamentAward.findMany.mockResolvedValue([]);

    const result = await service.listAwards(ownerAuthUser, 'tournament-1');

    expect(result).toEqual([]);
  });

  // ─── listMyPendingReviews (GET) ─────────────────────────────────────────

  it('listMyPendingReviews: advertises only public completed eligible competitions and excludes caller-authored reviews', async () => {
    // Given
    const competition = {
      id: 'league-1', kind: 'regular_league', isPublic: true, deletedAt: null, status: 'completed',
      title: '종료 리그', scheduledEndAt: new Date('2026-10-01'), updatedAt: new Date('2026-10-02'),
    };
    const membership = { userId: plainUser.id, status: 'active', role: 'manager' };
    const registration = {
      tournamentId: competition.id, teamId: 'team-1', status: 'confirmed', tournament: competition,
      team: { name: '참가팀', status: 'active', deletedAt: null, memberships: [membership] },
    };
    const registrations = [
      ...[
        competition,
        { ...competition, id: 'private-league', isPublic: false },
        { ...competition, id: 'private-tournament', kind: 'regular_tournament', isPublic: false },
        { ...competition, id: 'draft-league', status: 'draft' },
        { ...competition, id: 'deleted-league', deletedAt: new Date('2026-10-03') },
        { ...competition, id: 'deleted-tournament', kind: 'regular_tournament', deletedAt: new Date('2026-10-03') },
        { ...competition, id: 'unsupported', kind: 'unsupported_kind' },
        { ...competition, id: 'reviewed-league' },
        { ...competition, id: 'tournament-1', kind: 'regular_tournament', title: '종료 대회', scheduledEndAt: new Date('2026-09-30') },
        { ...competition, id: 'null-kind-tournament', kind: null, title: '기존 대회', scheduledEndAt: new Date('2026-09-29') },
      ].map((tournament) => ({ ...registration, tournament })),
      { ...registration, status: 'pending', tournament: { ...competition, id: 'unconfirmed-league' } },
      { ...registration, team: { ...registration.team, status: 'inactive' }, tournament: { ...competition, id: 'inactive-team-league' } },
      { ...registration, team: { ...registration.team, deletedAt: new Date('2026-10-03') }, tournament: { ...competition, id: 'deleted-team-league' } },
      { ...registration, team: { ...registration.team, memberships: [{ ...membership, role: 'member' }] }, tournament: { ...competition, id: 'ordinary-member-league' } },
      { ...registration, team: { ...registration.team, memberships: [{ ...membership, status: 'inactive' }] }, tournament: { ...competition, id: 'inactive-membership-league' } },
      { ...registration, team: { ...registration.team, memberships: [{ ...membership, userId: 'other-user' }] }, tournament: { ...competition, id: 'other-manager-league' } },
    ].map((row) => ({ ...row, tournamentId: row.tournament.id }));
    prisma.v1TournamentRegistration.findMany.mockImplementation(
      ({ where }: { where: ReviewRegistrationWhere & { tournament: ReviewCompetitionWhere } }) => Promise.resolve(
        registrations.filter((row) => matchesReviewCompetition(row.tournament, where.tournament)
          && matchesReviewRegistration(row, where)),
      ),
    );
    const authoredReviews = [
      { tournamentId: 'reviewed-league', authorUserId: plainUser.id },
      { tournamentId: 'league-1', authorUserId: 'other-manager' },
    ];
    prisma.v1TournamentReview.findMany.mockImplementation(
      ({ where }: { where: { tournamentId: { in: string[] }; authorUserId?: string } }) => Promise.resolve(
        authoredReviews.filter((review) => where.tournamentId.in.includes(review.tournamentId)
          && (where.authorUserId === undefined || review.authorUserId === where.authorUserId)),
      ),
    );

    // When
    const result = await service.listMyPendingReviews(plainUser.id);

    // Then
    expect(result).toEqual([
      { tournamentId: 'league-1', tournamentTitle: '종료 리그', completedAt: '2026-10-01T00:00:00.000Z' },
      { tournamentId: 'tournament-1', tournamentTitle: '종료 대회', completedAt: '2026-09-30T00:00:00.000Z' },
      { tournamentId: 'null-kind-tournament', tournamentTitle: '기존 대회', completedAt: '2026-09-29T00:00:00.000Z' },
    ]);
  });

  // ─── setAwards (PUT) ────────────────────────────────────────────────────

  it('setAwards: non-admin authenticated user → 403 PERMISSION_DENIED, no data mutated', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(null);

    await expect(
      service.setAwards(plainUser, 'tournament-1', { awards: [] }),
    ).rejects.toThrow(ForbiddenException);
    expect(prisma.v1Tournament.findFirst).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('setAwards: support admin cannot mutate → 403 PERMISSION_DENIED', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(supportAdminRecord);

    await expect(
      service.setAwards(supportAuthUser, 'tournament-1', { awards: [] }),
    ).rejects.toMatchObject({ response: { code: 'PERMISSION_DENIED' } });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('setAwards: 리그 id 는 어워드를 만들지 못한다 — 삭제·생성 모두 일어나지 않는다', async () => {
    // 어워드는 공개 사용자 기록(`public-user-records`)으로 흘러나간다 — 리그 id 로 만들어지면
    // 대회 수상 이력에 섞인다. 404 만 보지 않고 **쓰기가 0회**인지 함께 단언한다.
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockImplementation(
      kindAwareFindFirst({ id: 'league-1', deletedAt: null, kind: 'regular_league' }),
    );
    // 봉쇄가 없으면 실제로 성공하도록 채운다.
    prisma.v1TournamentRegistration.findMany.mockResolvedValue(confirmedRegistrationRows);
    prisma.v1TournamentAward.deleteMany.mockResolvedValue({ count: 1 });
    prisma.v1TournamentAward.create.mockResolvedValue(awardRow());

    await expect(
      service.setAwards(ownerAuthUser, 'league-1', { awards: [] }),
    ).rejects.toMatchObject({ response: { code: 'TOURNAMENT_NOT_FOUND' } });

    expect(prisma.v1TournamentAward.deleteMany).not.toHaveBeenCalled();
    expect(prisma.v1TournamentAward.create).not.toHaveBeenCalled();
  });

  it('setAwards: 상위·하위 시상 범위는 정규리그에서 거절한다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockResolvedValue({ id: 'league-1', deletedAt: null, kind: 'regular_league' });

    await expect(service.setAwards(ownerAuthUser, 'league-1', {
      awards: [{
        awardType: 'mvp', awardLabel: 'MVP', bracketTrack: 'upper',
        recipientName: '김철수', recipientUserId: 'user-kim',
      }],
    } as never)).rejects.toMatchObject({ response: { code: 'AWARD_TRACK_UNSUPPORTED' } });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('setAwards: owner admin replaces awards and returns the updated list', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockResolvedValue({ id: 'tournament-1', deletedAt: null });
    prisma.v1TournamentRegistration.findMany.mockResolvedValue(confirmedRegistrationRows);
    prisma.v1TournamentAward.deleteMany.mockResolvedValue({ count: 1 });
    prisma.v1TournamentAward.create.mockResolvedValue(awardRow());
    prisma.v1TournamentAward.findMany.mockResolvedValue([awardRow()]);

    const result = await service.setAwards(ownerAuthUser, 'tournament-1', {
      awards: [
        {
          awardType: 'mvp',
          awardLabel: 'MVP',
          iconKey: 'medal',
          recipientName: '김철수',
          recipientUserId: 'user-kim',
          teamName: '레알마드리드',
        },
      ],
    });

    expect(prisma.v1TournamentAward.deleteMany).toHaveBeenCalledWith({
      where: { tournamentId: 'tournament-1' },
    });
    expect(prisma.v1TournamentAward.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ iconKey: 'medal' }) }),
    );
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ awardType: 'mvp', recipientName: '김철수' });
    expect(prisma.v1AdminActionLog.create).toHaveBeenCalledTimes(1);
    expect(prisma.v1AdminActionLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: 'tournament.awards_replace',
          targetType: 'tournament',
          targetId: 'tournament-1',
        }),
      }),
    );
  });

  // ─── 수상 알림 (1차 대회 회고: "시상식에 딱 1,2,3등 팀만 남음") ──────────────
  //
  // 실은 통지 문제였다 — 수상자가 저장돼도 본인이 알 방법이 없어서, 자리를 뜬 사람은
  // 자기가 받았다는 사실조차 몰랐다.
  //
  // 이 스위트의 핵심 계약은 **재저장 시 중복 발송 금지**다. setAwards 는 전체 교체
  // (deleteMany + 재생성)라 순진하게 걸면 어드민이 오타 하나 고칠 때마다 같은 사람에게
  // 축하 알림이 다시 간다 — 그건 기능이 아니라 스팸이다.

  it('setAwards: 새로 수상한 사람에게만 알림을 보낸다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockResolvedValue({ id: 'tournament-1', title: '테스트 대회', deletedAt: null });
    prisma.v1TournamentRegistration.findMany.mockResolvedValue(confirmedRegistrationRows);
    prisma.v1TournamentAward.findMany.mockResolvedValueOnce([]); // before: 수상 없음
    prisma.v1TournamentAward.deleteMany.mockResolvedValue({ count: 0 });
    prisma.v1TournamentAward.create.mockResolvedValue(awardRow());
    prisma.v1TournamentAward.findMany.mockResolvedValue([awardRow()]);

    await service.setAwards(ownerAuthUser, 'tournament-1', {
      awards: [
        {
          awardType: 'mvp', awardLabel: 'MVP', iconKey: 'medal',
          recipientName: '김철수', recipientUserId: 'user-kim', teamName: '레알마드리드',
        },
      ],
    });

    expect(notifications.emitNotification).toHaveBeenCalledTimes(1);
    expect(notifications.emitNotification).toHaveBeenCalledWith(
      'user-kim',
      'tournament_award_received',
      'tournament-1',
      // 본문에 상 이름이 들어가야 알림만 보고 "무엇을 받았는지"가 전해진다.
      expect.stringContaining('MVP'),
    );
  });

  // 이 스위트에서 가장 중요한 계약.
  it('setAwards: 같은 수상자를 그대로 다시 저장하면 알림을 또 보내지 않는다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockResolvedValue({ id: 'tournament-1', title: '테스트 대회', deletedAt: null });
    prisma.v1TournamentRegistration.findMany.mockResolvedValue(confirmedRegistrationRows);
    // before: 이미 같은 (awardType, recipientUserId) 조합이 저장돼 있다.
    prisma.v1TournamentAward.findMany.mockResolvedValueOnce([
      { ...awardRow(), awardType: 'mvp', recipientUserId: 'user-kim' },
    ]);
    prisma.v1TournamentAward.deleteMany.mockResolvedValue({ count: 1 });
    prisma.v1TournamentAward.create.mockResolvedValue(awardRow());
    prisma.v1TournamentAward.findMany.mockResolvedValue([awardRow()]);

    await service.setAwards(ownerAuthUser, 'tournament-1', {
      awards: [
        {
          awardType: 'mvp', awardLabel: 'MVP', iconKey: 'medal',
          recipientName: '김철수', recipientUserId: 'user-kim', teamName: '레알마드리드',
        },
      ],
    });

    expect(notifications.emitNotification).not.toHaveBeenCalled();
  });

  it('setAwards: 같은 사람이 다른 상을 새로 받으면 그건 새 수상이라 알린다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockResolvedValue({ id: 'tournament-1', title: '테스트 대회', deletedAt: null });
    prisma.v1TournamentRegistration.findMany.mockResolvedValue(confirmedRegistrationRows);
    prisma.v1TournamentAward.findMany.mockResolvedValueOnce([
      { ...awardRow(), awardType: 'mvp', recipientUserId: 'user-kim' },
    ]);
    prisma.v1TournamentAward.deleteMany.mockResolvedValue({ count: 1 });
    prisma.v1TournamentAward.create.mockResolvedValue(awardRow());
    prisma.v1TournamentAward.findMany.mockResolvedValue([awardRow()]);

    await service.setAwards(ownerAuthUser, 'tournament-1', {
      awards: [
        {
          awardType: 'mvp', awardLabel: 'MVP', iconKey: 'medal',
          recipientName: '김철수', recipientUserId: 'user-kim', teamName: '레알마드리드',
        },
        {
          awardType: 'top_scorer', awardLabel: '득점왕', iconKey: 'goal',
          recipientName: '김철수', recipientUserId: 'user-kim', teamName: '레알마드리드',
        },
      ],
    });

    expect(notifications.emitNotification).toHaveBeenCalledTimes(1);
    expect(notifications.emitNotification).toHaveBeenCalledWith(
      'user-kim', 'tournament_award_received', 'tournament-1', expect.stringContaining('득점왕'),
    );
  });

  it('setAwards: 같은 awardType은 서로 다른 bracketTrack에서 허용하고 같은 track 안에서는 거절한다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockResolvedValue({ id: 'tournament-1', title: '테스트 대회', deletedAt: null, kind: 'regular_tournament' });
    prisma.v1TournamentRegistration.findMany.mockResolvedValue(confirmedRegistrationRows);
    prisma.v1TournamentAward.deleteMany.mockResolvedValue({ count: 0 });
    prisma.v1TournamentAward.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
      ...awardRow(),
      ...data,
    }));
    prisma.v1TournamentAward.findMany.mockResolvedValue([]);

    await expect(service.setAwards(ownerAuthUser, 'tournament-1', {
      awards: [
        { awardType: 'mvp', awardLabel: '상위 MVP', bracketTrack: 'upper', recipientName: '김철수', recipientUserId: 'user-kim' },
        { awardType: 'mvp', awardLabel: '하위 MVP', bracketTrack: 'lower', recipientName: '김철수', recipientUserId: 'user-kim' },
      ],
    } as never)).resolves.toHaveLength(0);

    expect(prisma.v1TournamentAward.create).toHaveBeenCalledTimes(2);
    expect(prisma.v1TournamentAward.create).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ data: expect.objectContaining({ awardType: 'mvp', bracketTrack: 'upper' }) }),
    );
    expect(prisma.v1TournamentAward.create).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ data: expect.objectContaining({ awardType: 'mvp', bracketTrack: 'lower' }) }),
    );

    prisma.v1TournamentAward.create.mockClear();
    await expect(service.setAwards(ownerAuthUser, 'tournament-1', {
      awards: [
        { awardType: 'mvp', awardLabel: '상위 MVP', bracketTrack: 'upper', recipientName: '김철수', recipientUserId: 'user-kim' },
        { awardType: 'mvp', awardLabel: '또 다른 상위 MVP', bracketTrack: 'upper', recipientName: '이영희', recipientUserId: 'user-lee' },
      ],
    } as never)).rejects.toMatchObject({ response: { code: 'DUPLICATE_AWARD_TYPE' } });

    // 직접 추가한 상은 awardType 이 줄마다 달라도 같은 범위에서 같은 사람에게 같은 이름의 상을 두 번 주면 막는다.
    await expect(service.setAwards(ownerAuthUser, 'tournament-1', {
      awards: [
        { awardType: 'custom_a', awardLabel: '감투상', bracketTrack: 'upper', recipientName: '김철수', recipientUserId: 'user-kim' },
        { awardType: 'custom_b', awardLabel: '감투상 ', bracketTrack: 'upper', recipientName: '김철수', recipientUserId: 'user-kim' },
      ],
    } as never)).rejects.toMatchObject({ response: { code: 'DUPLICATE_AWARD_TYPE' } });
    expect(prisma.v1TournamentAward.create).not.toHaveBeenCalled();

    // 추천 버튼의 공동 득점왕은 이름이 같고 수상자만 다르다.
    await expect(service.setAwards(ownerAuthUser, 'tournament-1', {
      awards: [
        { awardType: 'custom_a', awardLabel: '득점왕', recipientName: '김철수', recipientUserId: 'user-kim' },
        { awardType: 'custom_b', awardLabel: '득점왕', recipientName: '이영희', recipientUserId: 'user-lee' },
      ],
    } as never)).resolves.toHaveLength(0);
    expect(prisma.v1TournamentAward.create).toHaveBeenCalledTimes(2);
  });

  it('setAwards: 같은 수상자의 같은 awardType도 bracketTrack이 바뀌면 새 수상 알림을 보낸다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockResolvedValue({ id: 'tournament-1', title: '테스트 대회', deletedAt: null, kind: 'regular_tournament' });
    prisma.v1TournamentRegistration.findMany.mockResolvedValue(confirmedRegistrationRows);
    prisma.v1TournamentAward.findMany.mockResolvedValueOnce([
      { ...awardRow(), awardType: 'mvp', bracketTrack: 'upper', recipientUserId: 'user-kim' },
    ]);
    prisma.v1TournamentAward.deleteMany.mockResolvedValue({ count: 1 });
    prisma.v1TournamentAward.create.mockResolvedValue(awardRow({ bracketTrack: 'lower' }));
    prisma.v1TournamentAward.findMany.mockResolvedValue([awardRow({ bracketTrack: 'lower' })]);

    await service.setAwards(ownerAuthUser, 'tournament-1', {
      awards: [{
        awardType: 'mvp', awardLabel: '하위 MVP', bracketTrack: 'lower',
        recipientName: '김철수', recipientUserId: 'user-kim', teamName: '레알마드리드',
      }],
    } as never);

    expect(notifications.emitNotification).toHaveBeenCalledTimes(1);
    expect(notifications.emitNotification).toHaveBeenCalledWith(
      'user-kim', 'tournament_award_received', 'tournament-1', expect.stringContaining('하위 MVP'),
    );
  });

  // 감사 evidence: 대회가 아직 completed 로 전환되지 않은 채(정상 운영 흐름 —
  // "시상식 당일 저장 → 나중에 status 전환") 수상을 저장하면, 알림이 "공개됐어요"라고
  // 단정해도 착지 화면(`/tournaments/:id/awards`)은 `NotCompletedNotice`만 보여줘
  // 알림이 약속을 못 지키는 막다른 길이 됐다. 알림 본문이 그 사실을 미리 알려야 한다.
  it('setAwards: 대회가 completed 가 아니면 알림 본문에 "종료 후 확인" 안내를 덧붙인다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockResolvedValue({
      id: 'tournament-1',
      title: '테스트 대회',
      status: 'in_progress',
      deletedAt: null,
    });
    prisma.v1TournamentRegistration.findMany.mockResolvedValue(confirmedRegistrationRows);
    prisma.v1TournamentAward.findMany.mockResolvedValueOnce([]);
    prisma.v1TournamentAward.deleteMany.mockResolvedValue({ count: 0 });
    prisma.v1TournamentAward.create.mockResolvedValue(awardRow());
    prisma.v1TournamentAward.findMany.mockResolvedValue([awardRow()]);

    await service.setAwards(ownerAuthUser, 'tournament-1', {
      awards: [
        {
          awardType: 'mvp', awardLabel: 'MVP', iconKey: 'medal',
          recipientName: '김철수', recipientUserId: 'user-kim', teamName: '레알마드리드',
        },
      ],
    });

    expect(notifications.emitNotification).toHaveBeenCalledWith(
      'user-kim', 'tournament_award_received', 'tournament-1',
      expect.stringContaining('공식 발표는 대회 종료 후'),
    );
  });

  it('setAwards: 대회가 이미 completed 면 알림 본문에 "종료 후" 안내를 덧붙이지 않는다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockResolvedValue({
      id: 'tournament-1',
      title: '테스트 대회',
      status: 'completed',
      deletedAt: null,
    });
    prisma.v1TournamentRegistration.findMany.mockResolvedValue(confirmedRegistrationRows);
    prisma.v1TournamentAward.findMany.mockResolvedValueOnce([]);
    prisma.v1TournamentAward.deleteMany.mockResolvedValue({ count: 0 });
    prisma.v1TournamentAward.create.mockResolvedValue(awardRow());
    prisma.v1TournamentAward.findMany.mockResolvedValue([awardRow()]);

    await service.setAwards(ownerAuthUser, 'tournament-1', {
      awards: [
        {
          awardType: 'mvp', awardLabel: 'MVP', iconKey: 'medal',
          recipientName: '김철수', recipientUserId: 'user-kim', teamName: '레알마드리드',
        },
      ],
    });

    const [, , , body] = (notifications.emitNotification as jest.Mock).mock.calls[0];
    expect(body).not.toContain('공식 발표는 대회 종료 후');
  });

  // 감사 evidence(정합성 회귀 방지): 예전엔 제출된 teamName이 이 대회의 다른 confirmed
  // 팀 이름과 문자열이 다르기만 해도 400으로 전체 저장을 거부했다. 그런데 신원의
  // 1차 키는 recipientUserId(계정)이지 teamName 문자열이 아니다 — 이 사람이 이 대회에
  // confirmed 팀 하나에만(레알마드리드) 속해 있으면, 제출된 teamName이 낡았든(팀 개명)
  // 잘못 입력됐든 서버는 **그 사람의 실제 라이브 소속 팀**으로 정규화해 저장해야 한다.
  // (다른 후보와 충돌해 진짜 모호한 경우는 아래 "동일 계정이 두 팀에 걸쳐 있으면" 테스트가
  // 커버한다.)
  it('setAwards: userId가 유일하게 일치하면 제출된 teamName이 달라도 실제 소속 팀으로 정규화해 저장한다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockResolvedValue({ id: 'tournament-1', deletedAt: null });
    prisma.v1TournamentRegistration.findMany.mockResolvedValue(confirmedRegistrationRows);
    prisma.v1TournamentAward.deleteMany.mockResolvedValue({ count: 0 });
    prisma.v1TournamentAward.create.mockResolvedValue(awardRow());
    prisma.v1TournamentAward.findMany.mockResolvedValue([awardRow()]);

    await service.setAwards(ownerAuthUser, 'tournament-1', {
      awards: [
        {
          awardType: 'mvp',
          awardLabel: 'MVP',
          recipientName: '김철수', // 실제로는 레알마드리드 소속
          recipientUserId: 'user-kim',
          teamName: '바르셀로나', // 낡았거나 잘못 제출된 값 — 실제 소속이 아니다
        },
      ],
    });

    expect(prisma.v1TournamentAward.create).toHaveBeenCalledWith(
      expect.objectContaining({
        // 제출한 팀명이 낡았어도 팀 id 는 확정 명단의 실제 소속 팀으로 남는다 — 개명해도 이어 붙이는 열쇠다.
        data: expect.objectContaining({ recipientUserId: 'user-kim', teamName: '레알마드리드', teamId: 'team-real' }),
      }),
    );
  });

  // 신규: userId만으로 후보가 둘 이상(같은 사람이 이 대회 confirmed 팀 두 곳에 등록된
  // 드문 경우)이면, 그때는 teamName이 진짜 판별자가 된다 — 둘 다 만족하는 후보가
  // 여전히 둘 이상이면 모호하다고 보고 400.
  it('setAwards: 동일 계정이 두 confirmed 팀에 걸쳐 있고 teamName으로도 못 가르면 400', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockResolvedValue({ id: 'tournament-1', deletedAt: null });
    prisma.v1TournamentRegistration.findMany.mockResolvedValue([
      { teamId: 'team-real', team: { name: '레알마드리드' }, players: [{ userId: 'user-kim', realName: '김철수' }] },
      { teamId: 'team-barca', team: { name: '바르셀로나' }, players: [{ userId: 'user-kim', realName: '김철수' }] },
    ]);

    await expect(
      service.setAwards(ownerAuthUser, 'tournament-1', {
        awards: [
          {
            awardType: 'mvp',
            awardLabel: 'MVP',
            recipientName: '김철수',
            recipientUserId: 'user-kim',
            // teamName 미제출 — award.teamName === null 취급되어 두 후보 모두를 통과시키므로
            // (2차 판별자가 없다) 모호한 채로 남는다.
          },
        ],
      }),
    ).rejects.toMatchObject({ response: { code: 'AWARD_RECIPIENT_NOT_IN_ROSTER' } });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('setAwards: 공백 섞인 수상자·팀명은 trim된 값으로 검증·저장된다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockResolvedValue({ id: 'tournament-1', deletedAt: null });
    prisma.v1TournamentRegistration.findMany.mockResolvedValue(confirmedRegistrationRows);
    prisma.v1TournamentAward.deleteMany.mockResolvedValue({ count: 0 });
    prisma.v1TournamentAward.create.mockResolvedValue(awardRow());
    prisma.v1TournamentAward.findMany.mockResolvedValue([awardRow()]);

    await service.setAwards(ownerAuthUser, 'tournament-1', {
      awards: [
        {
          awardType: 'mvp',
          awardLabel: 'MVP',
          recipientName: '  김철수  ',
          recipientUserId: 'user-kim',
          teamName: ' 레알마드리드 ',
        },
      ],
    });

    expect(prisma.v1TournamentAward.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          recipientName: '김철수',
          teamName: '레알마드리드',
        }),
      }),
    );
  });

  it('setAwards: unknown tournament → 404 TOURNAMENT_NOT_FOUND', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockResolvedValue(null);

    await expect(
      service.setAwards(ownerAuthUser, 'ghost', { awards: [] }),
    ).rejects.toMatchObject({ response: { code: 'TOURNAMENT_NOT_FOUND' } });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  // ─── setAwards 로스터 전용 강제 ─────────────────────────────────────────

  it('setAwards: recipient not in tournament roster → 400 AWARD_RECIPIENT_NOT_IN_ROSTER, no mutation', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockResolvedValue({ id: 'tournament-1', deletedAt: null });
    prisma.v1TournamentRegistration.findMany.mockResolvedValue(confirmedRegistrationRows);

    const attempt = service.setAwards(ownerAuthUser, 'tournament-1', {
      awards: [
        { awardType: 'mvp', awardLabel: 'MVP', recipientName: '외부인', recipientUserId: 'user-external' },
      ],
    });

    await expect(attempt).rejects.toThrow(BadRequestException);
    await expect(attempt).rejects.toMatchObject({
      response: { code: 'AWARD_RECIPIENT_NOT_IN_ROSTER' },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.v1TournamentAward.deleteMany).not.toHaveBeenCalled();
  });

  // 추천 칩은 계정 표시 이름(닉네임)을 보내고 명단은 실명이라 다를 수 있다 — userId가 신원이고
  // 저장 이름은 명단 실명으로 정규화된다.
  it.each([
    ['추천 이름(닉네임)이 명단 실명과 다르면', '김철수지오'],
    ['이름이 명단 실명과 같으면', '김철수'],
  ])('setAwards: %s userId로 확정하고 실명으로 저장', async (_label, submittedName) => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockResolvedValue({ id: 'tournament-1', deletedAt: null });
    prisma.v1TournamentRegistration.findMany.mockResolvedValue(confirmedRegistrationRows);
    prisma.v1TournamentAward.deleteMany.mockResolvedValue({ count: 0 });
    prisma.v1TournamentAward.create.mockResolvedValue(awardRow({ recipientName: '김철수', recipientUserId: 'user-kim' }));
    prisma.v1TournamentAward.findMany.mockResolvedValue([awardRow({ recipientName: '김철수', recipientUserId: 'user-kim' })]);

    await service.setAwards(ownerAuthUser, 'tournament-1', {
      awards: [{ awardType: 'mvp', awardLabel: 'MVP', recipientName: submittedName, recipientUserId: 'user-kim', teamName: '레알마드리드' }],
    });

    expect(prisma.v1TournamentAward.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ recipientName: '김철수', recipientUserId: 'user-kim' }) }),
    );
  });

  it('setAwards: roster recipient without teamName passes validation', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockResolvedValue({ id: 'tournament-1', deletedAt: null });
    prisma.v1TournamentRegistration.findMany.mockResolvedValue(confirmedRegistrationRows);
    prisma.v1TournamentAward.deleteMany.mockResolvedValue({ count: 0 });
    prisma.v1TournamentAward.create.mockResolvedValue(
      awardRow({ recipientName: '이영희', recipientUserId: 'user-lee', teamName: '레알마드리드' }),
    );
    prisma.v1TournamentAward.findMany.mockResolvedValue([
      awardRow({ recipientName: '이영희', recipientUserId: 'user-lee', teamName: '레알마드리드' }),
    ]);

    const result = await service.setAwards(ownerAuthUser, 'tournament-1', {
      awards: [{ awardType: 'mvp', awardLabel: 'MVP', recipientName: '이영희', recipientUserId: 'user-lee' }],
    });

    expect(result[0]).toMatchObject({ recipientName: '이영희', recipientUserId: 'user-lee', teamName: '레알마드리드' });
    expect(prisma.v1TournamentAward.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ recipientUserId: 'user-lee', teamName: '레알마드리드' }),
      }),
    );
  });

  it('setAwards: roster is scoped to confirmed registrations of the tournament', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1Tournament.findFirst.mockResolvedValue({ id: 'tournament-1', deletedAt: null });
    prisma.v1TournamentRegistration.findMany.mockResolvedValue(confirmedRegistrationRows);
    prisma.v1TournamentAward.deleteMany.mockResolvedValue({ count: 0 });
    prisma.v1TournamentAward.create.mockResolvedValue(awardRow());
    prisma.v1TournamentAward.findMany.mockResolvedValue([awardRow()]);

    await service.setAwards(ownerAuthUser, 'tournament-1', {
      awards: [{ awardType: 'mvp', awardLabel: 'MVP', recipientName: '김철수', recipientUserId: 'user-kim' }],
    });

    expect(prisma.v1TournamentRegistration.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tournamentId: 'tournament-1', status: 'confirmed' },
      }),
    );
  });
});

describe('TournamentReviewsService — review hide moderation', () => {
  let service: TournamentReviewsService;
  let prisma: {
    v1AdminUser: { findUnique: jest.Mock };

    v1TournamentStaffAssignment: { findFirst: jest.Mock };
    v1Tournament: { findFirst: jest.Mock };
    v1TournamentReview: {
      findMany: jest.Mock;
      count: jest.Mock;
      findFirst: jest.Mock;
      update: jest.Mock;
    };
    v1AdminActionLog: { create: jest.Mock };
    $transaction: jest.Mock;
  };

  beforeEach(async () => {
    prisma = {
      v1AdminUser: { findUnique: jest.fn() },

      v1TournamentStaffAssignment: { findFirst: jest.fn().mockResolvedValue(null) },
      v1Tournament: { findFirst: jest.fn().mockResolvedValue({ id: 'tournament-1' }) },
      v1TournamentReview: {
        findMany: jest.fn(),
        count: jest.fn(),
        findFirst: jest.fn(),
        update: jest.fn(),
      },
      v1AdminActionLog: { create: jest.fn().mockResolvedValue({ id: 'action-log-1' }) },
      $transaction: jest.fn(),
    };
    (prisma.$transaction as jest.Mock).mockImplementation(async (arg: unknown) =>
      Array.isArray(arg)
        ? Promise.all(arg as Promise<unknown>[])
        : (arg as (tx: unknown) => Promise<unknown>)(prisma),
    );

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TournamentReviewsService,
        AdminContextService,
        { provide: PrismaService, useValue: prisma },
        { provide: NotificationsService, useValue: notifications },
      ],
    }).compile();

    service = module.get(TournamentReviewsService);
  });

  afterEach(() => jest.clearAllMocks());

  // ─── listReviews (공개) — 숨김 리뷰 제외 ───────────────────────────────

  it('listReviews: where절에 hiddenAt: null이 포함되어 숨김 리뷰가 목록/카운트에서 제외된다', async () => {
    prisma.v1TournamentReview.findMany.mockResolvedValue([reviewRow()]);
    prisma.v1TournamentReview.count.mockResolvedValue(1);

    const result = await service.listReviews('tournament-1');

    expect(prisma.v1TournamentReview.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ tournamentId: 'tournament-1', hiddenAt: null }),
      }),
    );
    expect(prisma.v1TournamentReview.count).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ hiddenAt: null }),
      }),
    );
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).not.toHaveProperty('hiddenAt');
  });

  // ─── listReviewsAdmin ───────────────────────────────────────────────────

  it('listReviewsAdmin: non-admin authenticated user → 403 PERMISSION_DENIED', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(null);

    await expect(service.listReviewsAdmin(plainUser, 'tournament-1')).rejects.toThrow(
      ForbiddenException,
    );
    expect(prisma.v1TournamentReview.findMany).not.toHaveBeenCalled();
  });

  it('listReviewsAdmin: 숨김 리뷰도 포함해 조회하고 hiddenAt/hiddenReason을 반환한다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(supportAdminRecord);
    const hidden = reviewRow({
      id: 'review-2',
      hiddenAt: new Date('2026-07-13T00:00:00.000Z'),
      hiddenReason: '부적절한 표현',
    });
    prisma.v1TournamentReview.findMany.mockResolvedValue([reviewRow(), hidden]);
    prisma.v1TournamentReview.count.mockResolvedValue(2);

    const result = await service.listReviewsAdmin(supportAuthUser, 'tournament-1');

    expect(prisma.v1TournamentReview.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tournamentId: 'tournament-1' },
      }),
    );
    expect(result.items).toHaveLength(2);
    expect(result.items[0]).toMatchObject({ hiddenAt: null, hiddenReason: null });
    expect(result.items[1]).toMatchObject({
      hiddenAt: '2026-07-13T00:00:00.000Z',
      hiddenReason: '부적절한 표현',
    });
  });

  it('listReviewsAdmin: visibility=visible 이면 hiddenAt: null 조건으로 서버 필터링한다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(supportAdminRecord);
    prisma.v1TournamentReview.findMany.mockResolvedValue([reviewRow()]);
    prisma.v1TournamentReview.count.mockResolvedValue(1);

    const result = await service.listReviewsAdmin(supportAuthUser, 'tournament-1', { visibility: 'visible' });

    expect(prisma.v1TournamentReview.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tournamentId: 'tournament-1', hiddenAt: null },
      }),
    );
    expect(result.total).toBe(1);
  });

  it('listReviewsAdmin: visibility=hidden 이면 hiddenAt: { not: null } 조건으로 서버 필터링한다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(supportAdminRecord);
    const hidden = reviewRow({
      id: 'review-hidden',
      hiddenAt: new Date('2026-07-13T00:00:00.000Z'),
      hiddenReason: '숨김 테스트',
    });
    prisma.v1TournamentReview.findMany.mockResolvedValue([hidden]);
    prisma.v1TournamentReview.count.mockResolvedValue(1);

    const result = await service.listReviewsAdmin(supportAuthUser, 'tournament-1', { visibility: 'hidden' });

    expect(prisma.v1TournamentReview.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tournamentId: 'tournament-1', hiddenAt: { not: null } },
      }),
    );
    expect(result.items).toHaveLength(1);
    expect(result.items[0].id).toBe('review-hidden');
  });

  // ─── hideReview ─────────────────────────────────────────────────────────

  it('hideReview: non-admin authenticated user → 403, no mutation', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(null);

    await expect(service.hideReview(plainUser, 'tournament-1', 'review-1', {})).rejects.toThrow(
      ForbiddenException,
    );
    expect(prisma.v1TournamentReview.findFirst).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('hideReview: support admin cannot mutate → 403 PERMISSION_DENIED', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(supportAdminRecord);

    await expect(
      service.hideReview(supportAuthUser, 'tournament-1', 'review-1', {}),
    ).rejects.toMatchObject({ response: { code: 'PERMISSION_DENIED' } });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('hideReview: 다른 대회 소속이거나 존재하지 않는 리뷰 → 404 REVIEW_NOT_FOUND', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1TournamentReview.findFirst.mockResolvedValue(null);

    await expect(
      service.hideReview(ownerAuthUser, 'tournament-1', 'ghost-review', {}),
    ).rejects.toMatchObject({ response: { code: 'REVIEW_NOT_FOUND' } });
    expect(prisma.v1TournamentReview.findFirst).toHaveBeenCalledWith({
      where: { id: 'ghost-review', tournamentId: 'tournament-1' },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('hideReview: owner admin이 리뷰를 숨기고 감사 로그를 남긴다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1TournamentReview.findFirst.mockResolvedValue(reviewRow());
    prisma.v1TournamentReview.update.mockResolvedValue(
      reviewRow({ hiddenAt: new Date(), hiddenReason: '욕설 포함' }),
    );

    const result = await service.hideReview(ownerAuthUser, 'tournament-1', 'review-1', {
      reason: '욕설 포함',
    });

    expect(result).toEqual({ alreadyHidden: false });
    expect(prisma.v1TournamentReview.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'review-1' },
        data: expect.objectContaining({ hiddenReason: '욕설 포함' }),
      }),
    );
    expect(prisma.v1AdminActionLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: 'tournament.review_hide',
          targetType: 'tournament_review',
          targetId: 'review-1',
          reason: '욕설 포함',
        }),
      }),
    );
  });

  it('hideReview: 이미 숨김 상태면 alreadyHidden: true를 반환하고 재-mutation하지 않는다 (멱등)', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1TournamentReview.findFirst.mockResolvedValue(
      reviewRow({ hiddenAt: new Date('2026-07-01T00:00:00.000Z'), hiddenReason: '기존 사유' }),
    );

    const result = await service.hideReview(ownerAuthUser, 'tournament-1', 'review-1', {});

    expect(result).toEqual({ alreadyHidden: true });
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.v1TournamentReview.update).not.toHaveBeenCalled();
  });

  // ─── unhideReview ───────────────────────────────────────────────────────

  it('unhideReview: non-admin authenticated user → 403, no mutation', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(null);

    await expect(
      service.unhideReview(plainUser, 'tournament-1', 'review-1'),
    ).rejects.toThrow(ForbiddenException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('unhideReview: 존재하지 않는 리뷰 → 404 REVIEW_NOT_FOUND', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1TournamentReview.findFirst.mockResolvedValue(null);

    await expect(
      service.unhideReview(ownerAuthUser, 'tournament-1', 'ghost-review'),
    ).rejects.toMatchObject({ response: { code: 'REVIEW_NOT_FOUND' } });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('unhideReview: owner admin이 숨김을 해제하고 감사 로그를 남긴다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1TournamentReview.findFirst.mockResolvedValue(
      reviewRow({ hiddenAt: new Date('2026-07-01T00:00:00.000Z'), hiddenReason: '기존 사유' }),
    );
    prisma.v1TournamentReview.update.mockResolvedValue(reviewRow());

    const result = await service.unhideReview(ownerAuthUser, 'tournament-1', 'review-1');

    expect(result).toEqual({ alreadyVisible: false });
    expect(prisma.v1TournamentReview.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'review-1' },
        data: { hiddenAt: null, hiddenReason: null },
      }),
    );
    expect(prisma.v1AdminActionLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: 'tournament.review_unhide',
          targetType: 'tournament_review',
          targetId: 'review-1',
        }),
      }),
    );
  });

  it('unhideReview: 이미 노출 중이면 alreadyVisible: true를 반환하고 재-mutation하지 않는다 (멱등)', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
    prisma.v1TournamentReview.findFirst.mockResolvedValue(reviewRow({ hiddenAt: null }));

    const result = await service.unhideReview(ownerAuthUser, 'tournament-1', 'review-1');

    expect(result).toEqual({ alreadyVisible: true });
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.v1TournamentReview.update).not.toHaveBeenCalled();
  });

  describe('league review moderation', () => {
    type ModerationReview = Omit<ReturnType<typeof reviewRow>, 'hiddenAt' | 'hiddenReason'> & {
      hiddenAt: Date | null;
      hiddenReason: string | null;
    };
    type ReviewWhere = { id?: string; tournamentId?: string; hiddenAt?: Date | null };
    let leagueReview: ModerationReview;
    const admins = [
      { role: 'owner', user: ownerAuthUser, record: ownerAdminRecord },
      { role: 'ops', user: { ...ownerAuthUser, id: 'ops-user' }, record: { ...ownerAdminRecord, id: 'ops-admin-id', userId: 'ops-user', adminRole: 'ops' } },
    ];

    beforeEach(() => {
      leagueReview = { ...reviewRow(), tournamentId: 'league-1' };
      const matchingRows = (where: ReviewWhere) =>
        [leagueReview, reviewRow({ id: 'other-review', tournamentId: 'other-league' })].filter((row) =>
          (where.id === undefined || row.id === where.id)
          && (where.tournamentId === undefined || row.tournamentId === where.tournamentId)
          && (where.hiddenAt === undefined || row.hiddenAt === where.hiddenAt));
      prisma.v1TournamentReview.findMany.mockImplementation(({ where }: { where: ReviewWhere }) => Promise.resolve(matchingRows(where)));
      prisma.v1TournamentReview.count.mockImplementation(({ where }: { where: ReviewWhere }) => Promise.resolve(matchingRows(where).length));
      prisma.v1TournamentReview.findFirst.mockImplementation(({ where }: { where: ReviewWhere }) => Promise.resolve(matchingRows(where)[0] ?? null));
      prisma.v1TournamentReview.update.mockImplementation(({ where, data }: {
        where: { id: string }; data: { hiddenAt: Date | null; hiddenReason: string | null };
      }) => {
        if (where.id !== leagueReview.id) throw new Error('Unknown review fixture');
        leagueReview = { ...leagueReview, ...data };
        return Promise.resolve(leagueReview);
      });
    });

    it('lets a support administrator read only the requested league including hidden reviews', async () => {
      // Given
      prisma.v1AdminUser.findUnique.mockResolvedValue(supportAdminRecord);
      leagueReview = { ...leagueReview, hiddenAt: new Date('2026-10-01'), hiddenReason: '검토 중' };
      // When
      const result = await service.listReviewsAdmin(supportAuthUser, 'league-1');
      // Then
      expect(result).toMatchObject({ total: 1, items: [{ id: 'review-1', hiddenAt: '2026-10-01T00:00:00.000Z', hiddenReason: '검토 중' }] });
    });

    it.each(admins)('lets an active $role administrator hide a league review and records its actor and before/after values', async ({ user, record }) => {
      // Given
      prisma.v1AdminUser.findUnique.mockResolvedValue(record);
      // When
      const result = await service.hideReview(user, 'league-1', 'review-1', { reason: '  욕설 포함  ' });
      // Then
      expect(result).toEqual({ alreadyHidden: false });
      expect(leagueReview.hiddenAt).toBeInstanceOf(Date);
      expect(leagueReview.hiddenReason).toBe('욕설 포함');
      expect(prisma.v1AdminActionLog.create).toHaveBeenCalledWith({ data: {
        adminUserId: record.id, action: 'tournament.review_hide', targetType: 'tournament_review', targetId: 'review-1',
        reason: '욕설 포함', beforeJson: { hiddenAt: null, hiddenReason: null },
        afterJson: { hiddenAt: leagueReview.hiddenAt?.toISOString(), hiddenReason: '욕설 포함' },
      } });
    });

    it.each(admins)('lets an active $role administrator restore a hidden league review with its prior moderation values audited', async ({ user, record }) => {
      // Given
      prisma.v1AdminUser.findUnique.mockResolvedValue(record);
      leagueReview = { ...leagueReview, hiddenAt: new Date('2026-10-01'), hiddenReason: '검토 중' };
      // When
      const result = await service.unhideReview(user, 'league-1', 'review-1');
      // Then
      expect(result).toEqual({ alreadyVisible: false });
      expect(leagueReview).toMatchObject({ hiddenAt: null, hiddenReason: null });
      expect(prisma.v1AdminActionLog.create).toHaveBeenCalledWith({ data: {
        adminUserId: record.id, action: 'tournament.review_unhide', targetType: 'tournament_review', targetId: 'review-1',
        reason: null, beforeJson: { hiddenAt: '2026-10-01T00:00:00.000Z', hiddenReason: '검토 중' },
        afterJson: { hiddenAt: null, hiddenReason: null },
      } });
    });

    const mutations = [
      { action: 'hide', invoke: (user: typeof ownerAuthUser, id: string) => service.hideReview(user, id, 'review-1', {}) },
      { action: 'unhide', invoke: (user: typeof ownerAuthUser, id: string) => service.unhideReview(user, id, 'review-1') },
    ];
    it.each(mutations)('rejects a support administrator attempting to $action a league review', async ({ invoke }) => {
      // Given
      prisma.v1AdminUser.findUnique.mockResolvedValue(supportAdminRecord);
      // When
      const attempt = invoke(supportAuthUser, 'league-1');
      // Then
      await expect(attempt).rejects.toMatchObject({ response: { code: 'PERMISSION_DENIED' } });
      expect(prisma.v1TournamentReview.update).not.toHaveBeenCalled();
      expect(prisma.v1AdminActionLog.create).not.toHaveBeenCalled();
    });

    it.each(mutations)('rejects a $action request whose review belongs to a different league', async ({ invoke }) => {
      // Given
      prisma.v1AdminUser.findUnique.mockResolvedValue(ownerAdminRecord);
      // When
      const attempt = invoke(ownerAuthUser, 'wrong-league');
      // Then
      await expect(attempt).rejects.toMatchObject({ response: { code: 'REVIEW_NOT_FOUND' } });
      expect(prisma.v1TournamentReview.update).not.toHaveBeenCalled();
      expect(prisma.v1AdminActionLog.create).not.toHaveBeenCalled();
    });
  });
});

/**
 * 트랙 B — 대회 후기 작성 권한을 "대회 신청 버튼을 누른 본인(appliedByUserId)" 에서
 * "참가 확정 팀의 팀장·운영진(owner/manager, active membership)" 으로 확장한 계약.
 * findEligibleTeams()가 v1TournamentRegistration.findMany(team: { memberships: { some: ... } })
 * 경유로 판정하므로, 각 테스트는 registration.findMany 목으로 "내가 owner/manager인 팀의
 * confirmed 등록" 존재 여부를 표현한다.
 */
describe('TournamentReviewsService — 팀 후기 권한 (팀장·운영진 manager+)', () => {
  let service: TournamentReviewsService;
  let prisma: {
    v1Tournament: { findFirst: jest.Mock };
    v1TournamentRegistration: { findMany: jest.Mock; findFirst: jest.Mock };
    v1TournamentReview: { findFirst: jest.Mock; create: jest.Mock };
    v1UploadAsset: { findMany: jest.Mock };
  };

  const completedTournament = { id: 'tournament-1', status: 'completed', deletedAt: null };

  beforeEach(async () => {
    prisma = {
      v1Tournament: { findFirst: jest.fn() },
      v1TournamentRegistration: { findMany: jest.fn(), findFirst: jest.fn() },
      v1TournamentReview: { findFirst: jest.fn(), create: jest.fn() },
      v1UploadAsset: { findMany: jest.fn() },
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TournamentReviewsService,
        AdminContextService,
        { provide: PrismaService, useValue: prisma },
        { provide: NotificationsService, useValue: notifications },
      ],
    }).compile();

    service = module.get(TournamentReviewsService);
  });

  afterEach(() => jest.clearAllMocks());

  describe('league review eligibility', () => {
    let competition: ReviewCompetitionFixture;
    let registration: ReviewRegistrationFixture;

    beforeEach(() => {
      competition = { id: 'league-1', kind: 'regular_league', isPublic: true, deletedAt: null, status: 'completed' };
      registration = {
        tournamentId: 'league-1', teamId: 'team-1', status: 'confirmed',
        team: {
          name: '리그 참가팀', status: 'active', deletedAt: null,
          memberships: [{ userId: plainUser.id, status: 'active', role: 'manager' }],
        },
      };
      prisma.v1Tournament.findFirst.mockImplementation(({ where }: { where: ReviewCompetitionWhere }) =>
        Promise.resolve(matchesReviewCompetition(competition, where) ? competition : null));
      prisma.v1TournamentRegistration.findMany.mockImplementation(({ where }: { where: ReviewRegistrationWhere }) =>
        Promise.resolve(matchesReviewRegistration(registration, where) ? [registration] : []));
      prisma.v1TournamentRegistration.findFirst.mockImplementation(({ where }: { where: ReviewRegistrationWhere }) =>
        Promise.resolve(matchesReviewRegistration(registration, where) ? { id: 'registration-1' } : null));
      prisma.v1TournamentReview.findFirst.mockResolvedValue(null);
      prisma.v1TournamentReview.create.mockImplementation(({ data }) => Promise.resolve(reviewRow(data)));
    });

    it.each(['owner', 'manager'])('persists a completed league review from an active confirmed team %s', async (role) => {
      // Given
      registration = { ...registration, team: { ...registration.team, memberships: [{ userId: plainUser.id, status: 'active', role }] } };

      // When
      const result = await service.submitReview('league-1', plainUser, { rating: 4, comment: '좋은 리그였어요' });

      // Then
      expect(result).toMatchObject({ authorId: plainUser.id, teamName: '리그 참가팀', rating: 4, comment: '좋은 리그였어요' });
      expect(prisma.v1TournamentReview.create).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ tournamentId: 'league-1', authorUserId: plainUser.id, teamId: 'team-1' }),
      }));
    });

    it('retains submission access for eligible participants of an unpublished league', async () => {
      // Given
      competition = { ...competition, isPublic: false };
      // When
      const result = await service.submitReview('league-1', plainUser, { rating: 5 });
      // Then
      expect(result).toMatchObject({ authorId: plainUser.id, teamName: '리그 참가팀', rating: 5 });
    });

    it.each<{ label: string; overrides: Partial<ReviewCompetitionFixture>; code: string }>([
      { label: 'draft league', overrides: { status: 'draft' }, code: 'TOURNAMENT_NOT_COMPLETED' },
      { label: 'in progress league', overrides: { status: 'in_progress' }, code: 'TOURNAMENT_NOT_COMPLETED' },
      { label: 'deleted league', overrides: { deletedAt: new Date('2026-10-01') }, code: 'TOURNAMENT_NOT_FOUND' },
      { label: 'unknown league', overrides: { id: 'other-league' }, code: 'TOURNAMENT_NOT_FOUND' },
      { label: 'unsupported kind', overrides: { kind: 'unsupported_kind' }, code: 'TOURNAMENT_NOT_FOUND' },
    ])('rejects a $label without persisting a review', async ({ overrides, code }) => {
      // Given
      competition = { ...competition, ...overrides };

      // When
      const attempt = service.submitReview('league-1', plainUser, { rating: 5 });

      // Then
      await expect(attempt).rejects.toMatchObject({ response: { code } });
      expect(prisma.v1TournamentReview.create).not.toHaveBeenCalled();
    });

    it.each<{
      label: string;
      role?: string;
      membershipStatus?: string;
      userId?: string;
      registrationStatus?: string;
      tournamentId?: string;
      teamStatus?: string;
      teamDeletedAt?: Date;
    }>([
      { label: 'member', role: 'member' },
      { label: 'inactive membership', membershipStatus: 'inactive' },
      { label: 'another user', userId: 'other-user' },
      { label: 'unconfirmed registration', registrationStatus: 'pending' },
      { label: 'another competition registration', tournamentId: 'other-league' },
      { label: 'inactive team', teamStatus: 'inactive' },
      { label: 'deleted team', teamDeletedAt: new Date('2026-10-01') },
    ])('rejects a $label from the completed league review write gate', async (fixture) => {
      // Given
      registration = {
        ...registration, tournamentId: fixture.tournamentId ?? 'league-1', status: fixture.registrationStatus ?? 'confirmed',
        team: {
          ...registration.team, status: fixture.teamStatus ?? 'active', deletedAt: fixture.teamDeletedAt ?? null,
          memberships: [{ userId: fixture.userId ?? plainUser.id, status: fixture.membershipStatus ?? 'active', role: fixture.role ?? 'manager' }],
        },
      };

      // When
      const attempt = service.submitReview('league-1', plainUser, { rating: 5 });

      // Then
      await expect(attempt).rejects.toMatchObject({ response: { code: 'NOT_PARTICIPANT' } });
      expect(prisma.v1TournamentReview.create).not.toHaveBeenCalled();
    });

    it('retains the participant registration gate for a completed league manager', async () => {
      // Given: the active confirmed manager registration above.
      // When
      const result = await service.isParticipant('league-1', plainUser.id);
      // Then
      expect(result).toBe(true);
    });

    it('rejects a duplicate league review from the same author', async () => {
      // Given
      prisma.v1TournamentReview.findFirst.mockResolvedValue(reviewRow({ tournamentId: 'league-1' }));
      // When
      const attempt = service.submitReview('league-1', plainUser, { rating: 5 });
      // Then
      await expect(attempt).rejects.toMatchObject({ response: { code: 'ALREADY_REVIEWED' } });
      expect(prisma.v1TournamentReview.create).not.toHaveBeenCalled();
    });
  });

  // (a) manager가 후기 작성 성공
  it('submitReview: 팀장이 아닌 매니저(manager)도 참가 확정 팀 몫으로 후기를 작성할 수 있다', async () => {
    prisma.v1Tournament.findFirst.mockResolvedValue(completedTournament);
    prisma.v1TournamentRegistration.findMany.mockResolvedValue([
      { teamId: 'team-1', team: { name: '레알마드리드' } },
    ]);
    prisma.v1TournamentReview.findFirst.mockResolvedValue(null); // 중복 없음
    prisma.v1TournamentReview.create.mockResolvedValue(
      reviewRow({ authorUserId: 'manager-user-id', teamName: '레알마드리드' }),
    );

    const result = await service.submitReview(
      'tournament-1',
      { ...plainUser, id: 'manager-user-id' },
      { rating: 5, comment: '좋은 대회였어요' },
    );

    expect(prisma.v1TournamentRegistration.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tournamentId: 'tournament-1',
          status: 'confirmed',
          team: expect.objectContaining({
            memberships: {
              some: { userId: 'manager-user-id', status: 'active', role: { in: ['owner', 'manager'] } },
            },
          }),
        }),
      }),
    );
    expect(prisma.v1TournamentReview.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          tournamentId: 'tournament-1',
          authorUserId: 'manager-user-id',
          teamId: 'team-1',
          teamName: '레알마드리드',
        }),
      }),
    );
    expect(result.teamName).toBe('레알마드리드');
  });

  // 감사 evidence: photoUrls 는 형식·소유 검증이 전혀 없어 임의의 외부 URL이나 남이
  // 올린 업로드 URL을 그대로 저장해 공개 후기 화면(비로그인 방문자 포함)에 노출할 수
  // 있었다. tournament-fixture-videos.service.ts 의 assertOwnUploadedVideo 와 동일한
  // 위협 모델을 후기 사진에도 적용했는지 직접 검증한다.
  it('submitReview: 내가 업로드한 이미지 URL 은 photoUrls 로 그대로 저장된다', async () => {
    prisma.v1Tournament.findFirst.mockResolvedValue(completedTournament);
    prisma.v1TournamentRegistration.findMany.mockResolvedValue([
      { teamId: 'team-1', team: { name: '레알마드리드' } },
    ]);
    prisma.v1TournamentReview.findFirst.mockResolvedValue(null);
    prisma.v1UploadAsset.findMany.mockResolvedValue([
      { url: '/uploads/2026/08/mine.jpg', ownerUserId: 'manager-user-id', kind: 'image' },
    ]);
    prisma.v1TournamentReview.create.mockResolvedValue(
      reviewRow({
        authorUserId: 'manager-user-id',
        teamName: '레알마드리드',
        photoUrls: ['/uploads/2026/08/mine.jpg'],
      }),
    );

    await service.submitReview(
      'tournament-1',
      { ...plainUser, id: 'manager-user-id' },
      { rating: 5, photoUrls: ['/uploads/2026/08/mine.jpg'] },
    );

    expect(prisma.v1UploadAsset.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { url: { in: ['/uploads/2026/08/mine.jpg'] } } }),
    );
    expect(prisma.v1TournamentReview.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ photoUrls: ['/uploads/2026/08/mine.jpg'] }),
      }),
    );
  });

  it('submitReview: 남이 올린 업로드 URL 을 photoUrls 에 넣으면 400, DB 무변경', async () => {
    prisma.v1Tournament.findFirst.mockResolvedValue(completedTournament);
    prisma.v1TournamentRegistration.findMany.mockResolvedValue([
      { teamId: 'team-1', team: { name: '레알마드리드' } },
    ]);
    prisma.v1TournamentReview.findFirst.mockResolvedValue(null);
    // 남의 자산(ownerUserId 불일치)
    prisma.v1UploadAsset.findMany.mockResolvedValue([
      { url: '/uploads/2026/08/someone-else.jpg', ownerUserId: 'other-user-id', kind: 'image' },
    ]);

    await expect(
      service.submitReview(
        'tournament-1',
        { ...plainUser, id: 'manager-user-id' },
        { rating: 5, photoUrls: ['/uploads/2026/08/someone-else.jpg'] },
      ),
    ).rejects.toMatchObject({ response: { code: 'REVIEW_PHOTO_UPLOAD_NOT_FOUND' } });
    expect(prisma.v1TournamentReview.create).not.toHaveBeenCalled();
  });

  it('submitReview: 원장에 없는 임의의 외부 URL 을 photoUrls 에 넣으면 400, DB 무변경', async () => {
    prisma.v1Tournament.findFirst.mockResolvedValue(completedTournament);
    prisma.v1TournamentRegistration.findMany.mockResolvedValue([
      { teamId: 'team-1', team: { name: '레알마드리드' } },
    ]);
    prisma.v1TournamentReview.findFirst.mockResolvedValue(null);
    prisma.v1UploadAsset.findMany.mockResolvedValue([]); // 등록된 적 없는 URL

    await expect(
      service.submitReview(
        'tournament-1',
        { ...plainUser, id: 'manager-user-id' },
        { rating: 5, photoUrls: ['https://attacker.example/nsfw.gif'] },
      ),
    ).rejects.toMatchObject({ response: { code: 'REVIEW_PHOTO_UPLOAD_NOT_FOUND' } });
    expect(prisma.v1TournamentReview.create).not.toHaveBeenCalled();
  });

  // (b) 중복 판정 단위는 팀이 아니라 사람이다 (2026-08-17)
  //     예전엔 팀당 1건이라 팀장이 먼저 쓰면 운영진이 막혔다. 경기 후기는 이미 사람 기준이라
  //     같은 성격의 평가가 두 도메인에서 다르게 동작했다.
  it('submitReview: 같은 팀의 다른 운영진이 이미 썼어도 내 몫은 쓸 수 있다', async () => {
    prisma.v1Tournament.findFirst.mockResolvedValue(completedTournament);
    prisma.v1TournamentRegistration.findMany.mockResolvedValue([
      { teamId: 'team-1', team: { name: '레알마드리드' } },
    ]);
    // 사람 기준 조회라 "내가 쓴 것"이 없으면 null 이 돌아온다.
    prisma.v1TournamentReview.findFirst.mockResolvedValue(null);
    prisma.v1TournamentReview.create.mockResolvedValue(
      reviewRow({ authorUserId: 'manager-user-id', teamId: 'team-1', teamName: '레알마드리드' }),
    );

    await service.submitReview('tournament-1', { ...plainUser, id: 'manager-user-id' }, { rating: 4 });

    expect(prisma.v1TournamentReview.create).toHaveBeenCalled();
    // mock 은 where 를 무시하므로 조회 조건을 직접 단언하지 않으면 팀 기준으로 되돌려도 통과한다.
    expect(prisma.v1TournamentReview.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tournamentId: 'tournament-1', authorUserId: 'manager-user-id' },
      }),
    );
  });

  it('submitReview: 내가 이미 쓴 대회면 ALREADY_REVIEWED, 저장하지 않는다', async () => {
    prisma.v1Tournament.findFirst.mockResolvedValue(completedTournament);
    prisma.v1TournamentRegistration.findMany.mockResolvedValue([
      { teamId: 'team-1', team: { name: '레알마드리드' } },
    ]);
    prisma.v1TournamentReview.findFirst.mockResolvedValue(
      reviewRow({ authorUserId: 'manager-user-id', teamId: 'team-1', teamName: '레알마드리드' }),
    );

    await expect(
      service.submitReview('tournament-1', { ...plainUser, id: 'manager-user-id' }, { rating: 4 }),
    ).rejects.toMatchObject({ response: { code: 'ALREADY_REVIEWED' } });
    expect(prisma.v1TournamentReview.create).not.toHaveBeenCalled();
  });

  // (c) 일반 member는 403
  it('submitReview: 참가 확정 팀 소속이라도 일반 member는 403 NOT_PARTICIPANT', async () => {
    prisma.v1Tournament.findFirst.mockResolvedValue(completedTournament);
    // member는 owner/manager 조건에 걸리지 않으므로 findMany where에 매칭되는 등록이 없다.
    prisma.v1TournamentRegistration.findMany.mockResolvedValue([]);

    await expect(
      service.submitReview(
        'tournament-1',
        { ...plainUser, id: 'member-user-id' },
        { rating: 3 },
      ),
    ).rejects.toMatchObject({ response: { code: 'NOT_PARTICIPANT' } });
    expect(prisma.v1TournamentReview.create).not.toHaveBeenCalled();
  });

  // (e) 두 팀의 팀장·운영진을 겸하고 두 팀 모두 참가 확정 — teamId 없이 제출하면 400
  it('submitReview: 2개 팀 모두 참가 확정인 사용자가 teamId 없이 제출하면 400 TEAM_SELECTION_REQUIRED + details.teams', async () => {
    prisma.v1Tournament.findFirst.mockResolvedValue(completedTournament);
    prisma.v1TournamentRegistration.findMany.mockResolvedValue([
      { teamId: 'team-1', team: { name: '레알마드리드' } },
      { teamId: 'team-2', team: { name: '바르셀로나' } },
    ]);

    await expect(
      service.submitReview(
        'tournament-1',
        { ...plainUser, id: 'dual-manager-user-id' },
        { rating: 5 },
      ),
    ).rejects.toMatchObject({
      response: {
        code: 'TEAM_SELECTION_REQUIRED',
        details: {
          teams: [
            { teamId: 'team-1', teamName: '레알마드리드' },
            { teamId: 'team-2', teamName: '바르셀로나' },
          ],
        },
      },
    });
    expect(prisma.v1TournamentReview.create).not.toHaveBeenCalled();
  });

  // (f) 위와 같은 사용자가 teamId를 명시하면 그 팀 몫으로 정상 저장된다
  it('submitReview: 2개 팀 모두 참가 확정인 사용자가 teamId를 지정하면 그 팀으로 저장한다', async () => {
    prisma.v1Tournament.findFirst.mockResolvedValue(completedTournament);
    prisma.v1TournamentRegistration.findMany.mockResolvedValue([
      { teamId: 'team-1', team: { name: '레알마드리드' } },
      { teamId: 'team-2', team: { name: '바르셀로나' } },
    ]);
    prisma.v1TournamentReview.findFirst.mockResolvedValue(null);
    prisma.v1TournamentReview.create.mockResolvedValue(
      reviewRow({ authorUserId: 'dual-manager-user-id', teamId: 'team-2', teamName: '바르셀로나' }),
    );

    const result = await service.submitReview(
      'tournament-1',
      { ...plainUser, id: 'dual-manager-user-id' },
      { rating: 5, teamId: 'team-2' },
    );

    expect(prisma.v1TournamentReview.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ teamId: 'team-2', teamName: '바르셀로나' }),
      }),
    );
    expect(result.teamName).toBe('바르셀로나');
  });

  // (g) 자격 없는 teamId를 지정하면 403 (다른 팀의 teamId를 끼워 넣는 시도 방어)
  it('submitReview: 자격 목록에 없는 teamId를 지정하면 403 NOT_PARTICIPANT', async () => {
    prisma.v1Tournament.findFirst.mockResolvedValue(completedTournament);
    prisma.v1TournamentRegistration.findMany.mockResolvedValue([
      { teamId: 'team-1', team: { name: '레알마드리드' } },
      { teamId: 'team-2', team: { name: '바르셀로나' } },
    ]);

    await expect(
      service.submitReview(
        'tournament-1',
        { ...plainUser, id: 'dual-manager-user-id' },
        { rating: 5, teamId: 'team-999-not-mine' },
      ),
    ).rejects.toMatchObject({ response: { code: 'NOT_PARTICIPANT' } });
    expect(prisma.v1TournamentReview.create).not.toHaveBeenCalled();
  });

  // (d) 대회 후기는 팀당 1건이 아니라 사람당 1건이다.
  //
  // 이 두 테스트는 원래 반대 계약("팀장이 쓴 후기를 같은 팀 운영진 조회에도 반환한다")을
  // 박제하고 있었다. submitReview 의 중복 검사와 listMyPendingReviews 는 2026-08-17 에
  // 이미 사람(authorUserId) 기준으로 바뀌었는데 getMyReview 만 팀 기준 OR fallback 을
  // 남겨서, 팀장이 먼저 쓰면 같은 팀의 두 번째 운영진 화면이 '이미 작성함'으로 잠기고
  // 그 사람은 후기를 영영 못 쓰게 됐다 — 즉 이 테스트들이 결함 쪽을 지키고 있었다.
  // 단언만 뒤집으면 이름이 옛 정책을 계속 주장하므로 의도까지 새 계약으로 다시 쓴다.
  it('getMyReview: 같은 팀이라도 남이 쓴 후기는 내 후기로 반환하지 않는다', async () => {
    prisma.v1TournamentRegistration.findMany.mockResolvedValue([
      { teamId: 'team-1', team: { name: '레알마드리드' } },
    ]);
    prisma.v1TournamentReview.findFirst.mockResolvedValue(null);

    const result = await service.getMyReview('tournament-1', 'manager-user-id');

    // 팀 기준 OR fallback 이 사라졌다 — 조회 조건은 오직 '내가 쓴 것'이다.
    expect(prisma.v1TournamentReview.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tournamentId: 'tournament-1', authorUserId: 'manager-user-id' },
      }),
    );
    // 팀장이 쓴 후기가 DB 에 있어도(findFirst 가 authorUserId 로 걸러 null 을 준다)
    // 두 번째 운영진에게는 '아직 안 씀'으로 보여야 작성 화면이 열린다.
    expect(result).toBeNull();
  });

  it('getMyReview: 내가 쓴 후기는 그대로 반환한다', async () => {
    prisma.v1TournamentRegistration.findMany.mockResolvedValue([
      { teamId: 'team-1', team: { name: '레알마드리드' } },
    ]);
    prisma.v1TournamentReview.findFirst.mockResolvedValue(
      reviewRow({ id: 'review-9', authorUserId: 'manager-user-id', teamId: 'team-1', rating: 5 }),
    );

    const result = await service.getMyReview('tournament-1', 'manager-user-id');

    expect(result).toMatchObject({ id: 'review-9', rating: 5 });
  });
});
