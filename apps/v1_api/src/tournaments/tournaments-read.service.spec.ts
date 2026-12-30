/**
 * tournaments-read.service.spec.ts
 *
 * Contract tests for the consumer-facing tournament read service.
 * Verifies: public status filter (draft/cancelled excluded), cursor pagination,
 * 404 on hidden statuses, detail structure (groups/groupTeams/standings/fixtures/
 * result/announcements), and TBD team name fallback for unassigned fixture slots.
 * Asserts observable behaviour only — no mock-for-mock assertions.
 */
import { NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { PrismaService } from '../prisma/prisma.service';
import { TournamentStaffAccessService } from './staff/tournament-staff-access.service';
import { TournamentsReadService } from './tournaments-read.service';
import type { GroupStandingSummary } from './slots/group-rank-preview';
import { loadGroupStandingSummaries } from './slots/load-group-rank-preview';

// 로더 자체는 load-group-rank-preview.spec.ts 가 본다 — 여기서는 서비스가 언제 부르고 응답에 어떻게 싣는지만 본다.
jest.mock('./slots/load-group-rank-preview', () => ({ loadGroupStandingSummaries: jest.fn() }));
const loadSummaries = loadGroupStandingSummaries as jest.MockedFunction<typeof loadGroupStandingSummaries>;

const authUser = {
  id: 'user-1',
  email: 'user@teameet.v1',
  accountStatus: 'active' as const,
  onboardingStatus: 'completed' as const,
};

function tournamentCard(overrides: Record<string, unknown> = {}) {
  return {
    id: 'tournament-1',
    sportId: 'sport-1',
    sport: { code: 'futsal', name: '풋살' },
    title: '봄 풋살 대회',
    status: 'open',
    registrationDeadlineAt: null,
    scheduledAt: new Date('2026-07-01T09:00:00.000Z'),
    scheduledEndAt: null,
    venue: '서울 풋살장',
    coverImageUrl: '/uploads/tournaments/spring-cup.webp',
    listImageUrl: null,
    showDetailImage: true,
    teamCount: 8,
    entryFee: 60000,
    bankName: '국민은행',
    bankAccount: '123-456-789',
    bankHolder: '팀밋',
    prizePool: null,
    prizeSummary: null,
    prizeBreakdown: null,
    promoHomeEnabled: false,
    promoHomeTitle: null,
    promoHomeSubtitle: null,
    promoHomeImageUrl: null,
    promoHomeBadgeText: null,
    promoHomeDateText: null,
    promoHomeTeamsText: null,
    promoHomeLocationText: null,
    promoHomePrizeText: null,
    promoHomePriority: 0,
    promoListEnabled: false,
    promoListTitle: null,
    promoListSubtitle: null,
    promoListImageUrl: null,
    promoListBadgeText: null,
    promoListDateText: null,
    promoListTeamsText: null,
    promoListLocationText: null,
    promoListPrizeText: null,
    promoListPriority: 0,
    createdAt: new Date('2026-06-01T00:00:00.000Z'),
    updatedAt: new Date('2026-06-01T00:00:00.000Z'),
    deletedAt: null,
    _count: { registrations: 3 },
    registrations: [{ status: 'awaiting_payment' }, { status: 'payment_checking' }],
    ...overrides,
  };
}

function fullTournamentRow(overrides: Record<string, unknown> = {}) {
  const {
    detailSeeds: rawDetailSeeds,
    tournamentMatchDetails: suppliedDetails,
    ...rowOverrides
  } = overrides;
  const detailSeeds = (rawDetailSeeds as Array<Record<string, unknown>> | undefined) ?? [];
  const canonicalDetails = detailSeeds.map((fixture) => ({
    tournamentId: 'tournament-1',
    teamMatchId: fixture.id,
    groupId: fixture.groupId ?? null,
    round: fixture.round,
    fixtureNumber: fixture.fixtureNumber,
    legNumber: fixture.legNumber,
    parentTeamMatchId: fixture.parentFixtureId ?? null,
    homeRegistrationId: fixture.homeRegistrationId ?? null,
    awayRegistrationId: fixture.awayRegistrationId ?? null,
    homeRegistration: fixture.homeRegistration,
    awayRegistration: fixture.awayRegistration,
    createdAt: fixture.createdAt ?? new Date('2026-06-01T00:00:00.000Z'),
    updatedAt: fixture.updatedAt ?? new Date('2026-06-01T00:00:00.000Z'),
      teamMatch: {
        deletedAt: null,
        startAt: fixture.scheduledAt ?? null,
        updatedAt: fixture.updatedAt ?? new Date('2026-06-01T00:00:00.000Z'),
      fieldId: fixture.fieldId ?? null,
      placeName: fixture.venue ?? null,
      status: fixture.status === 'completed' ? 'completed' : fixture.status === 'cancelled' ? 'cancelled' : 'scheduled',
      competitionConfigVersionId: fixture.competitionConfigVersionId ?? 'config-1',
        game: fixture.game === null
          ? null
          : {
              sourceType: 'TEAM_MATCH',
              visibilityPolicy: { mode: 'LIVE' },
              state: 'SCHEDULED',
              sides: [],
              participants: [],
              currentOfficialRevision: null,
              events: [],
              ...fixture.game,
            },
      videos: fixture.videos ?? [],
    },
  }));
  return {
    id: 'tournament-1',
    sportId: 'sport-1',
    sport: { code: 'futsal', name: '풋살' },
    title: '봄 풋살 대회',
    status: 'open',
    registrationDeadlineAt: null,
    // 기본값: 대진표 공개 완료 상태(대부분 테스트가 groups/fixtures 노출을 검증하므로).
    // 비공개 게이트 자체를 검증하는 테스트는 bracketPublishedAt: null로 override.
    bracketPublishedAt: new Date('2026-06-20T00:00:00.000Z'),
    scheduledAt: new Date('2026-07-01T09:00:00.000Z'),
    scheduledEndAt: null,
    venue: '서울 풋살장',
    parkingInfo: '지하 주차장 2시간 무료',
    coverImageUrl: '/uploads/tournaments/spring-cup.webp',
    listImageUrl: null,
    showDetailImage: true,
    teamCount: 8,
    minPlayers: 6,
    maxPlayers: 10,
    entryFee: 60000,
    rulesText: null,
    refundPolicyText: null,
    prizePool: null,
    prizeSummary: null,
    prizeBreakdown: null,
    promoHomeEnabled: false,
    promoHomeTitle: null,
    promoHomeSubtitle: null,
    promoHomeImageUrl: null,
    promoHomeBadgeText: null,
    promoHomeDateText: null,
    promoHomeTeamsText: null,
    promoHomeLocationText: null,
    promoHomePrizeText: null,
    promoHomePriority: 0,
    promoListEnabled: false,
    promoListTitle: null,
    promoListSubtitle: null,
    promoListImageUrl: null,
    promoListBadgeText: null,
    promoListDateText: null,
    promoListTeamsText: null,
    promoListLocationText: null,
    promoListPrizeText: null,
    promoListPriority: 0,
    deletedAt: null,
    createdAt: new Date('2026-06-01T00:00:00.000Z'),
    updatedAt: new Date('2026-06-01T00:00:00.000Z'),
    _count: { registrations: 4 },
    registrations: [{ status: 'awaiting_payment' }],
    groups: [],
    announcements: [],
    sponsors: [],
    ...rowOverrides,
    tournamentMatchDetails: suppliedDetails ?? canonicalDetails,
  };
}

/**
 * 상태 조건의 `OR` 절을 찾는다 — **위치가 아니라 모양으로** 찾는다.
 *
 * 조건이 `findTournamentOnSurface` 의 종류 조건과 `AND` 로 겹겹이 묶이므로 인덱스로 집으면
 * 헬퍼가 절을 하나 더 붙이는 날 조용히 깨진다. 실제로 이 스펙이 그렇게 한 번 깨졌다.
 */
function findStatusOr(node: unknown): Array<Record<string, unknown>> | null {
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findStatusOr(item);
      if (found) return found;
    }
    return null;
  }
  if (node !== null && typeof node === 'object') {
    const obj = node as Record<string, unknown>;
    if (Array.isArray(obj.OR) && obj.OR.some((c) => c !== null && typeof c === 'object' && 'status' in c)) {
      return obj.OR as Array<Record<string, unknown>>;
    }
    for (const value of Object.values(obj)) {
      const found = findStatusOr(value);
      if (found) return found;
    }
  }
  return null;
}

/** 조건에 등장하는 모든 상태값. `{in: [...]}` 와 `'draft'` 두 모양을 다 편다. */
function statusesIn(or: Array<Record<string, unknown>>): string[] {
  return or.flatMap((clause) => {
    const status = clause.status;
    if (typeof status === 'string') return [status];
    const inList = (status as { in?: string[] } | undefined)?.in;
    return inList ?? [];
  });
}

describe('TournamentsReadService', () => {
  let service: TournamentsReadService;
  let prisma: {
    v1Tournament: {
      findMany: jest.Mock;
      findFirst: jest.Mock;
      count: jest.Mock;
    };
    /** 공개 명단 등번호는 raw 로 읽는다(생성 클라이언트에 컬럼이 없다). */
    $queryRaw: jest.Mock;
    // 참가팀 식별 정보 통일 정책(fix/v1-publish)의 운영자·스태프 우회는
    // TournamentStaffAccessService(실제 구현)를 그대로 배선하므로, 그게 의존하는
    // v1AdminUser/v1TournamentStaffAssignment도 이 같은 fake PrismaService 위에
    // 함께 둔다 — mock-for-mock이 아니라 실제 decideTournamentStaffAccess 정책을
    // 거치는 계약 테스트로 만들기 위함(PublicTournamentRecordsService 스펙과 동일 패턴).
    v1AdminUser: {
      findUnique: jest.Mock;
    };
    v1TournamentStaffAssignment: {
      findMany: jest.Mock;
    };
    v1TournamentOverallStanding: {
      findMany: jest.Mock;
    };
    v1TournamentMatchDetails: {
      findMany: jest.Mock;
    };
    v1TeamMatch: { findMany: jest.Mock };
    v1Region: { findMany: jest.Mock };
    v1GameParticipant: { findMany: jest.Mock };
    v1GameEvent: { findMany: jest.Mock };
    v1GameOperationFlag: {
      findUnique: jest.Mock;
    };
  };

  beforeEach(async () => {
    prisma = {
      v1Tournament: {
        findMany: jest.fn(),
        findFirst: jest.fn(),
        count: jest.fn().mockResolvedValue(0),
      },
      // 기본은 "아무도 번호를 안 달았다" — 행 배열을 준다. `undefined` 로 두면 결과를
      // 순회하는 코드가 mock 에서만 터진다.
      $queryRaw: jest.fn().mockResolvedValue([]),
      v1AdminUser: {
        findUnique: jest.fn().mockResolvedValue(null),
      },
      v1TournamentStaffAssignment: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      v1TournamentOverallStanding: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      v1TournamentMatchDetails: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      v1TeamMatch: { findMany: jest.fn().mockResolvedValue([]) },
      v1Region: { findMany: jest.fn().mockResolvedValue([]) },
      v1GameParticipant: { findMany: jest.fn().mockResolvedValue([]) },
      v1GameEvent: { findMany: jest.fn().mockResolvedValue([]) },
      // PUBLIC_LIVE 켜짐 - 이 스펙의 대진은 전부 `visibilityPolicy.mode = 'LIVE'` 다.
      // 꺼진 값을 줘도 확정 결과는 `official_only` 로 남지만, 진행 중 점수를 보는
      // 케이스가 갈리므로 실제 운영 기본값(켜짐)으로 고정한다.
      v1GameOperationFlag: {
        findUnique: jest.fn().mockResolvedValue({ value: 'on' }),
      },
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TournamentsReadService,
        TournamentStaffAccessService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();

    service = module.get(TournamentsReadService);
  });

  afterEach(() => jest.clearAllMocks());

  // ─── list ─────────────────────────────────────────────────────────────────────
  // Filtering, group order and keyset/offset paging run in SQL (`tournament-list-query.ts`) and are
  // pinned against a real database by `test/tournaments/tournament-list-db-order.integration-spec.ts`.
  // These specs cover what the service does with the ids the query returns.

  /** Routes `$queryRaw` calls: id-window queries get `ids`, COUNT queries get `total`. */
  function mockListQueries(ids: string[], total = ids.length) {
    prisma.$queryRaw.mockImplementation(async (strings: TemplateStringsArray) =>
      strings.join('?').includes('COUNT(*)') ? [{ grp: 0, total: BigInt(total) }] : ids.map((id) => ({ id, grp: 0, pref: 0, sort_key: '1793523600000000', tie_key: '-5' })),
    );
    prisma.v1Tournament.findMany.mockImplementation(async (args: { where: { id: { in: string[] } } }) =>
      args.where.id.in.map((id) => tournamentCard({ id })),
    );
  }

  it('list: returns the page in the order the query gave, with confirmedCount and pageInfo', async () => {
    mockListQueries(['t-b', 't-a']);
    // The database returns rows in arbitrary order; the service must restore the id order.
    prisma.v1Tournament.findMany.mockImplementation(async () => [
      tournamentCard({ id: 't-a' }),
      tournamentCard({ id: 't-b' }),
    ]);

    const result = await service.list({});

    expect(result.items.map((i) => i.id)).toEqual(['t-b', 't-a']);
    expect(result.items[0]).toMatchObject({
      sportId: 'sport-1',
      sport: { code: 'futsal', name: '풋살' },
      status: 'open',
      confirmedCount: 3,
      pendingPaymentCount: 2,
      entryFee: 60000,
    });
    expect(result.pageInfo).toEqual({ nextCursor: null, hasNext: false });
  });

  it.each([
    ['regular_league', '/uploads/list.webp'], ['regular_league', null],
    ['regular_tournament', '/uploads/list.webp'], ['regular_tournament', null],
  ])('list: %s 목록 이미지를 우선하고 한 장만 있으면 상세 이미지를 쓴다 (%s)', async (kind, listImageUrl) => {
    mockListQueries(['league-1']);
    prisma.v1Tournament.findMany.mockResolvedValueOnce([
      tournamentCard({ id: 'league-1', kind, coverImageUrl: '/uploads/detail.webp', listImageUrl }),
    ]);
    const result = await service.list({});
    expect(result.items[0].coverImageUrl).toBe(listImageUrl ?? '/uploads/detail.webp');
  });

  it('list: one lookahead row beyond the limit sets hasNext; the cursor resumes after the last returned row with its sort key', async () => {
    mockListQueries(['t-1', 't-2', 't-3']);

    const result = await service.list({ limit: 2 });

    expect(result.items.map((i) => i.id)).toEqual(['t-1', 't-2']);
    expect(result.pageInfo).toMatchObject({ hasNext: true });
    expect(prisma.v1Tournament.findMany.mock.calls[0][0].where).toEqual({ id: { in: ['t-1', 't-2'] } });

    // Feeding the cursor back must key the next query on t-2 and the group/date it had on this page.
    prisma.$queryRaw.mockClear();
    mockListQueries([]);
    await service.list({ cursor: result.pageInfo.nextCursor as string, limit: 2 });
    const [, ...params] = prisma.$queryRaw.mock.calls[0];
    expect(params).toEqual(expect.arrayContaining([0, '1793523600000000', '-5', 't-2']));
  });

  it('list: an empty window loads nothing and returns an empty page', async () => {
    mockListQueries([]);

    const result = await service.list({ limit: 5 });

    expect(result.items).toEqual([]);
    expect(result.pageInfo).toEqual({ nextCursor: null, hasNext: false });
    expect(prisma.v1Tournament.findMany).not.toHaveBeenCalled();
  });

  it('list: page requests count the total with a separate query and fill totalPages/hasPrev', async () => {
    mockListQueries(Array.from({ length: 21 }, (_, i) => `t-${i}`), 42);

    const result = await service.list({ page: 2, limit: 20 });

    expect(result.pageInfo).toMatchObject({ page: 2, total: 42, totalPages: 3, hasPrev: true });
    expect(result.stageCounts).toEqual({ recruiting: 42, ongoing: 0, recruit_closed: 0, preparing: 0, completed: 0 });
    expect(result.items[0].stage).toBe('recruiting');
  });

  it('list: page 1 wins over a cursor sent with it — the window is the top of the list, not the rows after the cursor', async () => {
    mockListQueries(['t-1', 't-2']);
    const first = await service.list({ limit: 1 });
    prisma.$queryRaw.mockClear();
    mockListQueries(['t-1', 't-2'], 2);

    const result = await service.list({ page: 1, cursor: first.pageInfo.nextCursor as string, limit: 1 });

    const windowCall = prisma.$queryRaw.mock.calls.find(
      ([strings]) => !(strings as TemplateStringsArray).join('?').includes('COUNT(*)'),
    );
    const [strings, ...params] = windowCall as [TemplateStringsArray, ...unknown[]];
    expect(strings.join('?')).toContain('OFFSET');
    expect(params.at(-1)).toBe(0);
    expect(result.pageInfo).toMatchObject({ page: 1, total: 2, hasPrev: false });
  });

  it('list: cursor requests never run the COUNT query and keep the two-field pageInfo', async () => {
    mockListQueries(['t-1', 't-2']);
    const first = await service.list({ limit: 1 });
    prisma.$queryRaw.mockClear();
    mockListQueries([]);

    const result = await service.list({ cursor: first.pageInfo.nextCursor as string, limit: 20 });

    const sql = prisma.$queryRaw.mock.calls.map(([strings]) => (strings as TemplateStringsArray).join('?'));
    expect(sql.some((text) => text.includes('COUNT(*)'))).toBe(false);
    // Reported as-is by the integration contract: no `total: 0` lie when nothing was counted.
    expect(result.pageInfo).toEqual({ nextCursor: null, hasNext: false });
  });

  // ─── get — not found / hidden ────────────────────────────────────────────────

  it('get: tournament not found → 404 TOURNAMENT_NOT_FOUND', async () => {
    prisma.v1Tournament.findFirst.mockResolvedValue(null);

    await expect(service.get('ghost')).rejects.toThrow(NotFoundException);
    await expect(service.get('ghost2')).rejects.toMatchObject({
      response: { code: 'TOURNAMENT_NOT_FOUND' },
    });
  });

  /**
   * **상세 화면은 통합 순위를 항상 함께 부른다.** 상세만 열고 여기를 닫으면 화면이 열리자마자
   * 순위 섹션이 에러가 된다 — 실측(2026-09-01)에서 진행 리그는 상세·일정·통합순위가 다 200
   * 인데 **예정 리그만 상세·통합순위가 404** 였다.
   *
   * 이 게이트가 있는 자리는 정확히 셋(목록·상세·통합순위)이고 **셋이 같은 조건이어야 한다.**
   * 하나라도 좁으면 그 경로만 죽는다.
   */
  it('getOverallStandings: 목록·상세와 같은 조건이다 — 한 화면이 부르는 경로는 하나가 아니다', async () => {
    prisma.v1Tournament.findFirst.mockResolvedValue(null);

    await service.getOverallStandings('t-1').catch(() => {});

    const callArgs = prisma.v1Tournament.findFirst.mock.calls[0][0];
    const or = findStatusOr(callArgs.where);
    expect(or).not.toBeNull();

    expect(or).toEqual(expect.arrayContaining([{ kind: 'regular_league', status: 'draft' }]));

    // 대조군 — 대회의 draft 는 통합 순위에서도 계속 막힌다.
    const tournamentClause = or!.find((clause) => !('kind' in clause)) as {
      status: { in: string[] };
    };
    expect(tournamentClause.status.in).not.toContain('draft');
    expect(statusesIn(or!)).not.toContain('cancelled');
  });

  it('get: 목록과 같은 조건 — 리그 draft 는 열리고 대회 draft·cancelled 는 막힌다', async () => {
    prisma.v1Tournament.findFirst.mockResolvedValue(null);

    await service.get('t-1').catch(() => {});

    const callArgs = prisma.v1Tournament.findFirst.mock.calls[0][0];
    const or = findStatusOr(callArgs.where);
    expect(or).not.toBeNull();

    // **목록과 같은 조건이어야 한다.** 상세만 좁으면 목록에 뜬 카드를 눌러서 못 연다.
    expect(or).toEqual(expect.arrayContaining([{ kind: 'regular_league', status: 'draft' }]));

    const tournamentClause = or!.find((clause) => !('kind' in clause)) as {
      status: { in: string[] };
    };
    expect(tournamentClause.status.in).toEqual(
      expect.arrayContaining(['open', 'in_progress', 'completed']),
    );
    expect(tournamentClause.status.in).not.toContain('draft');
    expect(statusesIn(or!)).not.toContain('cancelled');
  });

  it('get: public detail only includes published public announcements', async () => {
    prisma.v1Tournament.findFirst.mockResolvedValue(null);

    await service.get('t-1').catch(() => {});

    const callArgs = prisma.v1Tournament.findFirst.mock.calls[0][0];
    expect(callArgs.include.announcements.where).toEqual({
      audience: 'public',
      publishedAt: { not: null },
    });
  });

  // ─── get — detail shape ──────────────────────────────────────────────────────

  it('get: returns full detail with groups, fixtures, announcements', async () => {
    // status를 명시적으로 모집 마감 이후로 둔다 — 이 테스트는 groups/fixtures의 팀명
    // "직렬화 형태"를 검증하는 것이 목적이고, 모집 중(open) 팀명 비공개 정책은
    // 아래 "참가팀 식별 정보 통일 정책" describe 블록에서 별도로 검증한다. 기본값
    // (fullTournamentRow의 status: 'open')을 그대로 두면 이 테스트가 검증하려는
    // 팀명이 정책에 의해 null로 가려져 목적과 다른 이유로 실패한다.
    const row = fullTournamentRow({
      status: 'closed',
      groups: [
        {
          id: 'group-1',
          name: 'A조',
          phase: 'group',
          sortOrder: 0,
          groupTeams: [
            {
              id: 'gt-1',
              registrationId: 'reg-1',
              sortOrder: 0,
              registration: {
                team: { id: 'team-1', name: 'FC 서울', profile: { logoUrl: '/uploads/teams/fc-seoul.png' } },
              },
            },
          ],
          standings: [
            {
              registrationId: 'reg-1',
              position: 1,
              points: 9,
              wins: 3,
              draws: 0,
              losses: 0,
              goalsFor: 10,
              goalsAgainst: 2,
              recalculatedAt: new Date('2026-06-14T00:00:00Z'),
              registration: {
                team: { id: 'team-1', name: 'FC 서울', profile: { logoUrl: '/uploads/teams/fc-seoul.png' } },
              },
            },
          ],
        },
      ],
      detailSeeds: [
        {
          id: 'fixture-1',
          groupId: 'group-1',
          round: 'group',
          fixtureNumber: 1,
          legNumber: 1,
          scheduledAt: new Date('2026-07-01T10:00:00Z'),
          venue: null,
          status: 'scheduled',
          homeRegistrationId: 'reg-1',
          awayRegistrationId: null,
          homeRegistration: {
            team: { id: 'team-1', name: 'FC 서울', profile: { logoUrl: '/uploads/teams/fc-seoul.png' } },
          },
          awayRegistration: null,
          videos: [],
          result: null,
        },
      ],
      announcements: [
        {
          id: 'ann-1',
          title: '경기 일정 공지',
          body: '7월 1일 오전 10시 시작',
          category: 'venue',
          audience: 'public',
          publishedAt: new Date('2026-06-10T00:00:00Z'),
          createdAt: new Date('2026-06-10T00:00:00Z'),
          updatedAt: new Date('2026-06-10T00:00:00Z'),
        },
      ],
    });
    prisma.v1Tournament.findFirst.mockResolvedValue(row);

    const result = await service.get('tournament-1');
    const detailQuery = prisma.v1Tournament.findFirst.mock.calls.at(-1)?.[0];
    expect(detailQuery.include).not.toHaveProperty('fixtures');
    expect(detailQuery.include.tournamentMatchDetails.where).toEqual({
      teamMatch: { deletedAt: null, game: { sourceType: 'TEAM_MATCH' } },
    });
    expect(detailQuery.include.tournamentMatchDetails.include.teamMatch.select).toMatchObject({
      startAt: true,
      updatedAt: true,
      fieldId: true,
      placeName: true,
      status: true,
      competitionConfigVersionId: true,
    });

    expect(result).toMatchObject({
      id: 'tournament-1',
      sportId: 'sport-1',
      sport: { code: 'futsal', name: '풋살' },
      coverImageUrl: '/uploads/tournaments/spring-cup.webp',
      listImageUrl: null,
      showDetailImage: true,
      parkingInfo: '지하 주차장 2시간 무료',
      confirmedCount: 4,
      pendingPaymentCount: 1,
    });
    expect(result).not.toHaveProperty('bankName');
    expect(result).not.toHaveProperty('bankAccount');
    expect(result).not.toHaveProperty('bankHolder');
    expect(result.groups).toHaveLength(1);
    expect(result.groups[0].groupTeams[0]).toMatchObject({
      teamName: 'FC 서울',
    });
    expect(result.groups[0].standings[0]).toMatchObject({
      teamName: 'FC 서울',
      teamLogoUrl: '/uploads/teams/fc-seoul.png',
      position: 1,
      points: 9,
    });
    expect(result.fixtures[0]).toMatchObject({
      id: 'fixture-1',
      scheduledAt: '2026-07-01T10:00:00.000Z',
      status: 'scheduled',
      homeTeamId: 'team-1',
      homeTeamName: 'FC 서울',
      homeTeamLogoUrl: '/uploads/teams/fc-seoul.png',
      awayTeamId: null,
      awayTeamName: 'TBD',
      awayTeamLogoUrl: null,
      result: null,
    });
    expect(result.announcements[0]).toMatchObject({
      id: 'ann-1',
      title: '경기 일정 공지',
      category: 'venue',
    });
  });

  // ─── bracket publish gate (Task 109 Track 6) ────────────────────────────────

  it('get: bracketPublishedAt=null → groups/fixtures hidden, other fields still returned', async () => {
    const row = fullTournamentRow({
      bracketPublishedAt: null,
      groups: [
        {
          id: 'group-1',
          name: 'A조',
          phase: 'group',
          sortOrder: 0,
          groupTeams: [],
          standings: [],
        },
      ],
      detailSeeds: [
        {
          id: 'fixture-1',
          groupId: 'group-1',
          round: 'group',
          fixtureNumber: 1,
          legNumber: 1,
          scheduledAt: null,
          venue: null,
          status: 'scheduled',
          homeRegistrationId: 'reg-1',
          awayRegistrationId: null,
          homeRegistration: { team: { id: 'team-1', name: 'FC 서울' } },
          awayRegistration: null,
          videos: [],
          result: null,
        },
      ],
    });
    prisma.v1Tournament.findFirst.mockResolvedValue(row);

    const result = await service.get('tournament-1');

    expect(result.groups).toEqual([]);
    expect(result.fixtures).toEqual([]);
    expect(result.bracketPublishedAt).toBeNull();
    // 대진표만 게이트 — 나머지 대회 정보는 그대로 노출.
    expect(result).toMatchObject({ id: 'tournament-1', title: '봄 풋살 대회', confirmedCount: 4 });
  });

  it('get: bracketPublishedAt set → groups/fixtures included and ISO-serialized', async () => {
    const publishedAt = new Date('2026-06-20T00:00:00.000Z');
    const row = fullTournamentRow({
      bracketPublishedAt: publishedAt,
      groups: [
        {
          id: 'group-1',
          name: 'A조',
          phase: 'group',
          sortOrder: 0,
          groupTeams: [],
          standings: [],
        },
      ],
      detailSeeds: [],
    });
    prisma.v1Tournament.findFirst.mockResolvedValue(row);

    const result = await service.get('tournament-1');

    expect(result.bracketPublishedAt).toBe(publishedAt.toISOString());
    expect(result.groups).toHaveLength(1);
  });

  describe('get: 조별 공개 순위표 요약(공동 순위·진출 팀)', () => {
    const standingRow = (registrationId: string, position: number) => ({
      registrationId,
      position,
      points: 3,
      wins: 1,
      draws: 0,
      losses: 0,
      goalsFor: 1,
      goalsAgainst: 0,
      recalculatedAt: null,
      registration: { team: { id: `team-${registrationId}`, name: `${registrationId}팀`, profile: null } },
    });
    const groupRow = (id: string, registrationIds: string[]) => ({
      id,
      name: id,
      phase: 'group',
      sortOrder: 0,
      advanceCount: 2,
      groupTeams: [],
      standings: registrationIds.map((registrationId, index) => standingRow(registrationId, index + 1)),
    });
    const summaries = new Map<string, GroupStandingSummary>([
      [
        'g-tie',
        {
          sharedRankByRegistrationId: new Map([['a', 1], ['b', 1], ['c', 1]]),
          qualification: { advancingRegistrationIds: [], undecided: true },
        },
      ],
    ]);
    const tournament = (overrides: Record<string, unknown> = {}) =>
      fullTournamentRow({
        kind: 'regular_tournament',
        format: 'group_knockout',
        groups: [groupRow('g-tie', ['a', 'b', 'c']), groupRow('g-clean', ['d', 'e', 'f'])],
        ...overrides,
      });

    beforeEach(() => loadSummaries.mockReset().mockResolvedValue(summaries));

    it('조별+결선 대회는 로더 결과를 조별로 싣는다 — 요약이 없는 조는 sharedRank·qualification 이 null(대조)', async () => {
      prisma.v1Tournament.findFirst.mockResolvedValue(tournament());

      const result = await service.get('tournament-1');

      expect(loadSummaries).toHaveBeenCalledTimes(1);
      const [tie, clean] = result.groups;
      expect(tie.qualification).toEqual({ advancingRegistrationIds: [], undecided: true });
      expect(tie.standings.map((row) => row.sharedRank)).toEqual([1, 1, 1]);
      expect(clean.qualification).toBeNull();
      expect(clean.standings.map((row) => row.sharedRank)).toEqual([null, null, null]);
    });

    it.each([
      ['리그 방식 대회', { format: 'league' }],
      ['토너먼트 방식 대회', { format: 'knockout' }],
      ['정규 리그 거울 행', { kind: 'regular_league' }],
      ['대진표 비공개', { bracketPublishedAt: null }],
    ])('%s 은 로더를 부르지 않는다', async (_label, overrides) => {
      prisma.v1Tournament.findFirst.mockResolvedValue(tournament(overrides));
      // 거울 행의 리그 대진 조회는 이 케이스의 관심사가 아니다.
      jest.spyOn(service as unknown as { leagueCompetitionFixtures: () => Promise<unknown[]> }, 'leagueCompetitionFixtures').mockResolvedValue([]);

      const result = await service.get('tournament-1');

      expect(loadSummaries).not.toHaveBeenCalled();
      for (const group of result.groups) {
        expect(group.qualification).toBeNull();
        expect(group.standings.every((row) => row.sharedRank === null)).toBe(true);
      }
    });
  });

  it('get: returns public participant teams and filters to active registration statuses (status=closed, post-recruiting)', async () => {
    // **명단은 raw 한 번으로 읽는다.** 빈 배열을 돌려주면 아래 `players` 단언이 전부
    // "빈 명단이 맞다" 가 되어 아무것도 증명하지 않는다 — 등번호를 **단 선수와 안 단 선수**를
    // 섞어 돌려준다(안 단 선수가 사라지지 않는지가 이 픽스처의 핵심이다).
    prisma.$queryRaw.mockResolvedValue([
      { id: 'player-1', registration_id: 'reg-confirmed', jersey_number: 7, nickname: '길동이' },
      { id: 'player-2', registration_id: 'reg-confirmed', jersey_number: null, nickname: null },
    ]);
    const row = fullTournamentRow({
      status: 'closed',
      registrations: [
        {
          id: 'reg-confirmed',
          status: 'confirmed',
          confirmedAt: new Date('2026-06-20T00:00:00Z'),
          team: {
            id: 'team-confirmed',
            name: '확정 FC',
            profile: { logoUrl: 'https://cdn.teammeet.test/teams/confirmed-logo.png' },
            region: { name: '서울 강남구' },
          },
        },
        {
          id: 'reg-waitlisted',
          status: 'waitlisted',
          confirmedAt: null,
          team: { id: 'team-waitlisted', name: '대기 FC', profile: null, region: null },
        },
        {
          // 조회에는 실리지만 **화면에는 안 그려지는** 상태 — 이 등록의 명단은 읽지 않아야 한다.
          id: 'reg-awaiting-payment',
          status: 'awaiting_payment',
          confirmedAt: null,
          team: { id: 'team-awaiting', name: '입금대기 FC', profile: null, region: null },
        },
      ],
    });
    prisma.v1Tournament.findFirst.mockResolvedValue(row);

    const result = await service.get('tournament-1');

    expect(result.participantTeams).toEqual([
      {
        registrationId: 'reg-confirmed',
        teamId: 'team-confirmed',
        teamName: '확정 FC',
        teamLogoUrl: 'https://cdn.teammeet.test/teams/confirmed-logo.png',
        teamRegionName: '서울 강남구',
        status: 'confirmed',
        confirmedAt: '2026-06-20T00:00:00.000Z',
        // 공개 명단 — 등번호를 안 단 선수도 **남는다**. 조회에 `jersey_number IS NOT NULL`
        // 을 걸면 `player-2` 가 통째로 사라지는데, 그건 화면에서 선수가 없어지는 결함이다.
        players: [
          { id: 'player-1', jerseyNumber: 7, nickname: '길동이' },
          { id: 'player-2', jerseyNumber: null, nickname: null },
        ],
      },
      {
        registrationId: 'reg-waitlisted',
        teamId: 'team-waitlisted',
        teamName: '대기 FC',
        teamLogoUrl: null,
        teamRegionName: null,
        status: 'waitlisted',
        confirmedAt: null,
        // 이 등록에는 명단 행이 없다 — 맵에 키가 없으면 빈 배열이다.
        players: [],
      },
    ]);

    // **공개면 명단 조회가 정확히 한 번.** 팀마다 물으면 N+1 이고, 두 번이면 등번호를
    // 따로 읽던 옛 구조로 되돌아간 것이다.
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    // **화면에 그려지는 등록만 넘긴다.** 조회에는 결제 진행 중 상태까지 실리지만 presenter 는
    // `confirmed`/`waitlisted` 두 개만 그린다 — 안 그리는 등록의 명단을 읽으면 이 변경이
    // 없앤 "읽고 버린다" 가 규모만 작아진 채 남는다.
    const rosterArgs = JSON.stringify(prisma.$queryRaw.mock.calls[0]);
    expect(rosterArgs).toContain('reg-confirmed');
    expect(rosterArgs).not.toContain('reg-awaiting-payment');

    const callArgs = prisma.v1Tournament.findFirst.mock.calls[0][0];
    // Merged registration lifecycle: 결제 진행(awaiting_payment/payment_checking/paid) 팀도 공개 참가팀에 포함.
    expect(callArgs.include.registrations.where.status.in).toEqual([
      'confirmed',
      'waitlisted',
      'awaiting_payment',
      'payment_checking',
      'paid',
    ]);
    expect(callArgs.include.registrations.where.status.in).not.toContain('draft');
    expect(callArgs.include.registrations.where.status.in).not.toContain('cancelled');
  });

  // ─── participant privacy during recruiting (open) ───────────────────────────

  it('get: status=open → participantTeams hidden but confirmedCount stays exact', async () => {
    const row = fullTournamentRow({
      status: 'open',
      _count: { registrations: 4 },
      registrations: [
        {
          id: 'reg-confirmed',
          status: 'confirmed',
          confirmedAt: new Date('2026-06-20T00:00:00Z'),
          team: {
            id: 'team-confirmed',
            name: '확정 FC',
            profile: { logoUrl: 'https://cdn.teammeet.test/teams/confirmed-logo.png' },
            region: { name: '서울 강남구' },
          },
        },
        {
          id: 'reg-waitlisted',
          status: 'waitlisted',
          confirmedAt: null,
          team: { id: 'team-waitlisted', name: '대기 FC', profile: null, region: null },
        },
      ],
    });
    prisma.v1Tournament.findFirst.mockResolvedValue(row);

    const result = await service.get('tournament-1');

    expect(result.participantTeams).toEqual([]);
    // 모집 중에도 확정 인원수는 그대로 노출 — "그냥 다 숨겨버리는" 구현이면 이 값도 0이 되어 잡힌다.
    expect(result.confirmedCount).toBe(4);
    // **숨김이면 명단을 아예 안 읽는다.** 예전엔 기본 조회의 include 가 무조건 명단 행과
    // 닉네임 조인을 읽고 presenter 가 통째로 버렸다 — 안 쓰는 PII 인접 필드를 응답 경로에
    // 싣지 않는다는 원칙은 "읽지도 않는다" 까지 가는 것이 일관된다.
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it.each(['closed', 'in_progress', 'completed'] as const)(
    'get: status=%s → participantTeams remains public (regression, unaffected by the open-only privacy gate)',
    async (status) => {
      const row = fullTournamentRow({
        status,
        registrations: [
          {
            id: 'reg-confirmed',
            status: 'confirmed',
            confirmedAt: new Date('2026-06-20T00:00:00Z'),
            team: {
              id: 'team-confirmed',
              name: '확정 FC',
              profile: { logoUrl: 'https://cdn.teammeet.test/teams/confirmed-logo.png' },
              region: { name: '서울 강남구' },
            },
          },
          {
            id: 'reg-waitlisted',
            status: 'waitlisted',
            confirmedAt: null,
            team: { id: 'team-waitlisted', name: '대기 FC', profile: null, region: null },
          },
        ],
      });
      prisma.v1Tournament.findFirst.mockResolvedValue(row);

      const result = await service.get('tournament-1');

      expect(result.participantTeams.map((team: { teamName: string }) => team.teamName)).toEqual([
        '확정 FC',
        '대기 FC',
      ]);
    },
  );

  // ─── groups/fixtures 팀 식별 정보 통일 정책 (fix/v1-publish) ────────────────────
  // participantTeams만 감추던 모집 중(open) 게이트를 groups/fixtures 안의 팀명·로고·
  // 팀ID에도 동일하게 적용한다 — 대진표가 공개돼도(구조는 보여도) 모집 중이면 그 안의
  // 팀 식별 정보는 가려야 "모집 마감 후 공개" 문구와 어긋나지 않는다. tournamentId는
  // UUID 형태여야 한다 — decideTournamentStaffAccess가 stable-id 검증을 하므로
  // 'tournament-1' 같은 임의 문자열은 스태프 우회 케이스를 전부 INVALID_INPUT으로
  // 잘못 거부한다(실제 정책이 아니라 id 형태 때문에 실패하는 거짓 결과를 피하려는 것).
  describe('groups/fixtures 팀 식별 정보 통일 정책', () => {
    const TOURNAMENT_UUID = 'b2000000-0000-4000-8000-000000000001';

    function openRowWithNamedGroupsAndFixtures(overrides: Record<string, unknown> = {}) {
      return fullTournamentRow({
        id: TOURNAMENT_UUID,
        status: 'open',
        groups: [
          {
            id: 'group-1',
            name: 'A조',
            phase: 'group',
            sortOrder: 0,
            advanceCount: 2,
            groupTeams: [
              {
                id: 'gt-1',
                registrationId: 'reg-1',
                sortOrder: 0,
                registration: {
                  team: { id: 'team-1', name: 'FC 서울', profile: { logoUrl: '/uploads/teams/fc-seoul.png' } },
                },
              },
            ],
            standings: [
              {
                registrationId: 'reg-1',
                position: 1,
                points: 3,
                wins: 1,
                draws: 0,
                losses: 0,
                goalsFor: 2,
                goalsAgainst: 0,
                recalculatedAt: new Date('2026-06-14T00:00:00Z'),
                registration: {
                  team: { id: 'team-1', name: 'FC 서울', profile: { logoUrl: '/uploads/teams/fc-seoul.png' } },
                },
              },
            ],
          },
        ],
        detailSeeds: [
          {
            id: 'fixture-1',
            groupId: 'group-1',
            round: 'group',
            fixtureNumber: 1,
            legNumber: 1,
            scheduledAt: new Date('2026-07-01T10:00:00Z'),
            venue: '1경기장',
            status: 'scheduled',
            homeRegistrationId: 'reg-1',
            awayRegistrationId: 'reg-2',
            homeRegistration: {
              team: { id: 'team-1', name: 'FC 서울', profile: { logoUrl: '/uploads/teams/fc-seoul.png' } },
            },
            awayRegistration: {
              team: { id: 'team-2', name: '부산 SC', profile: null },
            },
            videos: [],
            result: null,
          },
        ],
        ...overrides,
      });
    }

    it('관전자(비로그인)에게는 모집 중 groups/fixtures 팀명·로고·팀ID가 가려진다', async () => {
      prisma.v1Tournament.findFirst.mockResolvedValue(openRowWithNamedGroupsAndFixtures());

      const result = await service.get(TOURNAMENT_UUID);

      expect(result.groups[0].groupTeams[0]).toMatchObject({
        teamId: null,
        teamName: null,
        teamLogoUrl: null,
      });
      expect(result.groups[0].standings[0]).toMatchObject({
        teamId: null,
        teamName: null,
        teamLogoUrl: null,
        // 성적 집계는 팀 식별 정보와 무관하게 그대로 노출 — 정직한 비공개.
        points: 3,
        wins: 1,
      });
      expect(result.fixtures[0]).toMatchObject({
        homeTeamId: null,
        homeTeamName: null,
        homeTeamLogoUrl: null,
        awayTeamId: null,
        awayTeamName: null,
        awayTeamLogoUrl: null,
      });
    });

    it('팀명은 가려도 조 수·팀 수·경기 일정 같은 구조/집계는 유지된다 — 없는 척하지 않는다', async () => {
      prisma.v1Tournament.findFirst.mockResolvedValue(openRowWithNamedGroupsAndFixtures());

      const result = await service.get(TOURNAMENT_UUID);

      expect(result.groups).toHaveLength(1);
      expect(result.groups[0].name).toBe('A조');
      expect(result.groups[0].groupTeams).toHaveLength(1);
      expect(result.fixtures).toHaveLength(1);
      expect(result.fixtures[0].scheduledAt).toBe(new Date('2026-07-01T10:00:00Z').toISOString());
      expect(result.fixtures[0].venue).toBe('1경기장');
      expect(result.fixtures[0].homeRegistrationId).toBe('reg-1');
      expect(result.fixtures[0].awayRegistrationId).toBe('reg-2');
    });

    it('팀 미정 부전승도 공개 대진 응답에서 독립적인 자리를 유지한다', async () => {
      const row = openRowWithNamedGroupsAndFixtures({ groups: [{ id: 'group-1', name: '12강', phase: 'round12', sortOrder: 0, advanceCount: null, standings: [], groupTeams: [], byeSlots: [{ id: 'bye-slot-1', groupId: 'group-1', sortOrder: 3, createdAt: new Date() }] }] });
      prisma.v1Tournament.findFirst.mockResolvedValue(row);
      const result = await service.get(TOURNAMENT_UUID);
      expect(result.groups[0].groupTeams[0]).toMatchObject({ id: 'bye-slot-1', registrationId: null, teamId: null, teamName: null, teamLogoUrl: null, isBye: true, sortOrder: 3 });
    });

    it('로그인했지만 이 대회 스태프가 아닌 사용자에게도 그대로 가려진다', async () => {
      prisma.v1Tournament.findFirst.mockResolvedValue(openRowWithNamedGroupsAndFixtures());
      // v1TournamentStaffAssignment.findMany는 beforeEach 기본값([])을 그대로 사용 —
      // 이 대회에 배정이 전혀 없는 로그인 사용자.

      const result = await service.get(TOURNAMENT_UUID, authUser);

      expect(result.groups[0].groupTeams[0].teamName).toBeNull();
      expect(result.fixtures[0].homeTeamName).toBeNull();
    });

    it('대회 운영진(TOURNAMENT_DIRECTOR)에게는 모집 중에도 groups/fixtures 팀명이 그대로 보인다', async () => {
      prisma.v1Tournament.findFirst.mockResolvedValue(openRowWithNamedGroupsAndFixtures());
      prisma.v1TournamentStaffAssignment.findMany.mockResolvedValue([
        {
          id: 'assignment-1',
          tournamentId: TOURNAMENT_UUID,
          role: 'TOURNAMENT_DIRECTOR',
          fieldId: null,
          version: 1,
          createdAt: new Date('2026-01-01T00:00:00.000Z'),
          expiresAt: null,
          revokedAt: null,
          fixtureScopes: [],
        },
      ]);

      const result = await service.get(TOURNAMENT_UUID, authUser);

      expect(result.groups[0].groupTeams[0]).toMatchObject({ teamId: 'team-1', teamName: 'FC 서울' });
      expect(result.fixtures[0]).toMatchObject({ homeTeamName: 'FC 서울', awayTeamName: '부산 SC' });
      // participantTeams도 같은 우회를 받는다 — 정책이 통일됐으므로 한쪽만 우회되면 안 된다.
      expect(prisma.v1TournamentStaffAssignment.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { tournamentId: TOURNAMENT_UUID, userId: authUser.id } }),
      );
    });

    it('특정 fixture/field로만 배정된 FIELD_OPERATOR는 대회 전체 조회에서는 우회 대상이 아니다 — least-privilege, 새 로직 아님', async () => {
      prisma.v1Tournament.findFirst.mockResolvedValue(openRowWithNamedGroupsAndFixtures());
      prisma.v1TournamentStaffAssignment.findMany.mockResolvedValue([
        {
          id: 'assignment-1',
          tournamentId: TOURNAMENT_UUID,
          role: 'FIELD_OPERATOR',
          fieldId: null,
          version: 1,
          createdAt: new Date('2026-01-01T00:00:00.000Z'),
          expiresAt: null,
          revokedAt: null,
          // 이 스태프는 특정 경기에만 배정됨(UUID 형태 — decideTournamentStaffAccess의
          // stable-id 검증 대상) — 이 조회는 fixtureId를 전혀 넘기지 않는(대회 전체
          // 상세) resource이므로 FIXTURE_SCOPE_REQUIRED로 거부된다.
          fixtureScopes: [{ fixtureId: 'b2000000-0000-4000-8000-000000000099' }],
        },
      ]);

      const result = await service.get(TOURNAMENT_UUID, authUser);

      expect(result.fixtures[0].homeTeamName).toBeNull();
    });

    it('모집이 끝나면(closed) 관전자에게도 groups/fixtures 팀명이 다시 공개된다', async () => {
      prisma.v1Tournament.findFirst.mockResolvedValue(
        openRowWithNamedGroupsAndFixtures({ status: 'closed' }),
      );

      const result = await service.get(TOURNAMENT_UUID);

      expect(result.groups[0].groupTeams[0].teamName).toBe('FC 서울');
      expect(result.fixtures[0]).toMatchObject({ homeTeamName: 'FC 서울', awayTeamName: '부산 SC' });
    });
  });

  it('get: includes active tournament-scoped sponsor and event data', async () => {
    const row = fullTournamentRow({
      sponsors: [
        {
          id: 'sponsor-main',
          tournamentId: 'tournament-1',
          name: '서울 스포츠랩',
          description: '풋살 장비 파트너',
          logoUrl: 'https://cdn.teammeet.test/sponsors/sportslab.png',
          websiteUrl: 'https://sportslab.example.com',
          instagramUrl: 'https://instagram.com/sportslab',
          benefitText: '리뷰 참여자 3팀에게 풋살공 제공',
          boothText: '본부석 옆 체험 부스 운영',
          eventTitle: '매너 리뷰 이벤트',
          eventDescription: '상대팀 리뷰를 남긴 참가팀 중 추첨으로 협찬품을 지급해요.',
          eventResultText: null,
          sortOrder: 10,
          isActive: true,
          createdAt: new Date('2026-06-12T00:00:00.000Z'),
          updatedAt: new Date('2026-06-12T00:00:00.000Z'),
        },
      ],
    });
    prisma.v1Tournament.findFirst.mockResolvedValue(row);

    const result = await service.get('tournament-1');

    expect(result.sponsors).toEqual([
      {
        id: 'sponsor-main',
        name: '서울 스포츠랩',
        description: '풋살 장비 파트너',
        logoUrl: 'https://cdn.teammeet.test/sponsors/sportslab.png',
        websiteUrl: 'https://sportslab.example.com',
        instagramUrl: 'https://instagram.com/sportslab',
        benefitText: '리뷰 참여자 3팀에게 풋살공 제공',
        boothText: '본부석 옆 체험 부스 운영',
        eventTitle: '매너 리뷰 이벤트',
        eventDescription: '상대팀 리뷰를 남긴 참가팀 중 추첨으로 협찬품을 지급해요.',
        eventResultText: null,
        sortOrder: 10,
      },
    ]);

    const callArgs = prisma.v1Tournament.findFirst.mock.calls[0][0];
    expect(callArgs.include.sponsors).toMatchObject({
      where: { isActive: true },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
  });

  // R3 §4-3단계: 이 결과는 이제 레거시 legacy result row가 아니라
  // V1Game.currentOfficialRevision(신규 경로)에서 조립된다 -- fixture.result는 더 이상
  // 읽지 않는다. note도 현재 공식 리비전의 outcomeNote만 사용하며, 이전 레거시 결과의
  // 메모를 정정 후 다시 노출하지 않는다. playerId 없는 골의 playerName은 레거시가 남긴
  // 자유 텍스트("대타 선수")를 보존하지 못하고 고정 플레이스홀더로 대체된다(참가자를
  // 특정할 수 없을 때의 신규 경로 한계).
  it('get: fixture with official result(신규 경로) is serialized correctly', async () => {
    // status='closed' — 위 "returns full detail" 테스트와 동일한 이유(팀명 비공개
    // 정책과 무관하게 result 조립 로직만 검증).
    const row = fullTournamentRow({
      status: 'closed',
      detailSeeds: [
        {
          id: 'fixture-2',
          groupId: null,
          round: 'final',
          fixtureNumber: 1,
          legNumber: 1,
          scheduledAt: new Date('2026-07-01T16:00:00Z'),
          venue: '결승 구장',
          status: 'completed',
          homeRegistrationId: 'reg-1',
          awayRegistrationId: 'reg-2',
          homeRegistration: { team: { id: 'team-1', name: 'FC 서울' } },
          awayRegistration: { team: { id: 'team-2', name: '부산 아이파크' } },
          videos: [],
          result: null,
          game: {
            sides: [
              { id: 'side-home', sideKey: 'HOME' },
              { id: 'side-away', sideKey: 'AWAY' },
            ],
            participants: [{ id: 'player-1', sideId: 'side-home', displayNameSnapshot: '홍길동' }],
            events: [
              {
                id: 'goal-1',
                type: 'GOAL',
                sideId: 'side-home',
                participantId: 'player-1',
                clockMs: 45 * 60_000,
                reversesEventId: null,
              },
              {
                id: 'goal-2',
                type: 'GOAL',
                sideId: 'side-away',
                participantId: null,
                clockMs: 10 * 60_000,
                reversesEventId: null,
              },
            ],
            currentOfficialRevision: {
              id: 'revision-fixture-2',
              state: 'OFFICIAL',
              score: { regulation: { home: 3, away: 2 }, penalty: null, goals: [], incomplete: false },
              tournamentResultLineages: [{ note: '현재 공식 메모' }],
              officialAt: new Date('2026-07-01T17:30:00Z'),
              createdAt: new Date('2026-07-01T17:30:00Z'),
              updatedAt: new Date('2026-07-01T17:30:00Z'),
            },
          },
        },
      ],
    });
    prisma.v1Tournament.findFirst.mockResolvedValue(row);

    const result = await service.get('tournament-1');

    expect(result.fixtures[0]).toMatchObject({
      homeTeamName: 'FC 서울',
      awayTeamName: '부산 아이파크',
      result: {
        homeScore: 3,
        awayScore: 2,
        hasPenalty: false,
        note: '현재 공식 메모',
        recordedAt: '2026-07-01T17:30:00.000Z',
        goals: [
          { id: 'goal-1', team: 'home', playerId: 'player-1', playerName: '홍길동', minute: 45 },
          { id: 'goal-2', team: 'away', playerId: null, playerName: '선수 정보 없음', minute: 10 },
        ],
      },
    });
  });

  it('get: VOID current revision suppresses result and never falls back to legacy result', async () => {
    const row = fullTournamentRow({
      status: 'closed',
      detailSeeds: [
        {
          id: 'fixture-void',
          groupId: null,
          round: 'final',
          fixtureNumber: 2,
          legNumber: 1,
          scheduledAt: new Date('2026-07-01T18:00:00Z'),
          venue: '결승 구장',
          status: 'completed',
          homeRegistrationId: 'reg-1',
          awayRegistrationId: 'reg-2',
          homeRegistration: { team: { id: 'team-1', name: 'FC 서울' } },
          awayRegistration: { team: { id: 'team-2', name: '부산 아이파크' } },
          videos: [],
          result: {
            homeScore: 9,
            awayScore: 0,
            hasPenalty: false,
            homePenaltyScore: null,
            awayPenaltyScore: null,
            note: 'legacy must not leak',
            recordedAt: new Date('2026-07-01T18:30:00Z'),
            goals: [],
          },
          game: {
            state: 'ENDED',
            sides: [],
            participants: [],
            events: [],
            currentOfficialRevision: {
              id: 'revision-void',
              state: 'VOID',
              score: { regulation: { home: 9, away: 0 }, penalty: null, goals: [], incomplete: false },
              officialAt: new Date('2026-07-01T18:30:00Z'),
              createdAt: new Date('2026-07-01T18:30:00Z'),
              updatedAt: new Date('2026-07-01T18:30:00Z'),
            },
          },
        },
      ],
    });
    prisma.v1Tournament.findFirst.mockResolvedValue(row);

    const result = await service.get('tournament-1');

    expect(result.fixtures[0].result).toBeNull();
  });

  it.each([
    ['regular_league', '/uploads/detail.webp', '/uploads/list.webp', '/uploads/detail.webp'],
    ['regular_league', null, '/uploads/list.webp', '/uploads/list.webp'],
    ['regular_league', null, null, null],
    ['regular_tournament', null, '/uploads/list.webp', null],
    ['regular_tournament', '/uploads/detail.webp', '/uploads/list.webp', '/uploads/detail.webp'],
    ['regular_tournament', null, null, null],
  ])('get: %s detail image resolves independently (%s, %s)', async (kind, coverImageUrl, listImageUrl, expected) => {
    prisma.v1Tournament.findFirst.mockResolvedValue(fullTournamentRow({ kind, coverImageUrl, listImageUrl }));
    jest.spyOn(service as unknown as { leagueCompetitionFixtures: () => Promise<unknown[]> }, 'leagueCompetitionFixtures').mockResolvedValue([]);

    const result = await service.get('tournament-1');

    expect(result.coverImageUrl).toBe(expected);
    expect(result.listImageUrl).toBe(listImageUrl);
    expect(result.showDetailImage).toBe(true);
  });
  it.each([true, false])('get: 대회 상세 표시 %s를 두 사진과 함께 그대로 반환한다', async (showDetailImage) => {
    prisma.v1Tournament.findFirst.mockResolvedValue(fullTournamentRow({
      kind: 'regular_tournament', coverImageUrl: '/uploads/detail.webp', listImageUrl: '/uploads/list.webp', showDetailImage,
    }));
    expect(await service.get('tournament-1')).toMatchObject({
      coverImageUrl: '/uploads/detail.webp', listImageUrl: '/uploads/list.webp', showDetailImage,
    });
  });

  it('get: DateTime fields are serialized as ISO strings', async () => {
    const scheduledDate = new Date('2026-07-01T09:00:00.000Z');
    const scheduledEndDate = new Date('2026-07-02T09:00:00.000Z');
    const row = fullTournamentRow({ scheduledAt: scheduledDate, scheduledEndAt: scheduledEndDate });
    prisma.v1Tournament.findFirst.mockResolvedValue(row);

    const result = await service.get('tournament-1');

    expect(result.scheduledAt).toBe(scheduledDate.toISOString());
    expect(result.scheduledEndAt).toBe(scheduledEndDate.toISOString());
    expect(result.createdAt).toBe(new Date('2026-06-01T00:00:00.000Z').toISOString());
  });

  // ─── getOverallStandings (Task 8, §6.2) ──────────────────────────────────────

  describe('getOverallStandings', () => {
    const tournamentId = 'tournament-1';

    it.each(['in_progress', 'closed', 'draft', 'open'])('정규 리그 %s 순위 로고가 참가팀 신원 공개 게이트를 따른다', async (status) => {
      prisma.v1Tournament.findFirst
        .mockResolvedValueOnce({ id: tournamentId, kind: 'regular_league', status })
        .mockResolvedValueOnce({ id: tournamentId, title: '리그', registrations: [
          { id: 'reg-1', teamId: 'team-1', team: { name: 'FC 서울', profile: { logoUrl: '/uploads/teams/seoul.webp' } } },
          { id: 'reg-2', teamId: 'team-2', team: { name: 'FC 부산', profile: null } },
        ] });
      const result = await service.getOverallStandings(tournamentId);
      if (status === 'open' || status === 'draft') {
        // 접수 전(초안)·접수 중에는 이름 없는 줄도 내려주지 않는다 — 참가팀 수·구성이 공개 화면에 드러나지 않는다.
        expect(result.standings).toEqual([]);
      } else {
        expect(result.standings).toHaveLength(2);
        expect(result.standings).toEqual(expect.arrayContaining([
          expect.objectContaining({ teamId: 'team-1', teamName: 'FC 서울', teamLogoUrl: '/uploads/teams/seoul.webp' }),
          expect.objectContaining({ teamId: 'team-2', teamName: 'FC 부산', teamLogoUrl: null }),
        ]));
      }
    });

    beforeEach(() => {
      prisma.v1Tournament.findFirst.mockResolvedValue({
        id: tournamentId,
        status: 'closed',
        competitionConfig: { tieBreak: { points: { win: 3, draw: 1, loss: 0 } } },
      });
      prisma.v1TournamentOverallStanding.findMany.mockResolvedValue([
        {
          registrationId: 'reg-1',
          position: 1,
          points: 18,
          wins: 6,
          draws: 0,
          losses: 1,
          goalsFor: 22,
          goalsAgainst: 9,
          fairPlayPoints: 3,
          recalculatedAt: new Date('2026-08-17T10:00:00.000Z'),
          registration: {
            team: { name: 'FC 서울', profile: { logoUrl: '/uploads/teams/seoul.webp' } },
            // 실제 select에는 없는 필드지만, 이후 실수로 select를 넓혀도 응답에
            // 새지 않는지 방어적으로 검증하기 위해 mock에 PII를 함께 심어 둔다.
            appliedByUser: {
              profile: { realName: '홍길동', phone: '010-1234-5678', birthDate: '1990-01-01' },
            },
          },
        },
        {
          registrationId: 'reg-2',
          position: 2,
          points: 10,
          wins: 3,
          draws: 1,
          losses: 3,
          goalsFor: 12,
          goalsAgainst: 15,
          fairPlayPoints: 5,
          recalculatedAt: new Date('2026-08-17T10:00:00.000Z'),
          registration: { team: { name: 'FC 부산' } },
        },
      ]);
      prisma.v1TournamentMatchDetails.findMany.mockResolvedValue([
        {
          homeRegistrationId: 'reg-1',
          awayRegistrationId: 'reg-2',
          teamMatch: { game: { currentOfficialRevision: { state: 'OFFICIAL' } } },
        },
        {
          homeRegistrationId: 'reg-1',
          awayRegistrationId: 'reg-2',
          teamMatch: { game: null },
        },
      ]);
    });

    it('통합 순위·진행률·매직넘버를 반환한다', async () => {
      const result = await service.getOverallStandings(tournamentId);

      expect(result.standings).toHaveLength(2);
      expect(result.standings[0]).toMatchObject({
        registrationId: 'reg-1',
        teamName: 'FC 서울',
        teamLogoUrl: '/uploads/teams/seoul.webp',
        position: 1,
        points: 18,
      });
      expect(result.standings[1]).toMatchObject({ registrationId: 'reg-2', teamName: 'FC 부산', teamLogoUrl: null });
      expect(result.progress).toEqual({ total: 2, played: 1, remaining: 1, percent: 50 });
      expect(prisma.v1TournamentMatchDetails.findMany).toHaveBeenCalled();
      // 2위(reg-2) 최대 = 10 + 1(잔여) * 3(승점) = 13, 1위(reg-1) 현재 18 → 확정
      expect(result.magicNumber).toEqual({ registrationId: 'reg-1', value: 0, clinched: true });
      expect(result.recalculatedAt).toBe('2026-08-17T10:00:00.000Z');
    });

    it('모집 중 익명 조회는 순위 구조를 유지하면서 팀 식별자를 숨긴다', async () => {
      prisma.v1Tournament.findFirst.mockResolvedValue({
        id: tournamentId,
        kind: 'regular_tournament',
        status: 'open',
        competitionConfig: { tieBreak: { points: { win: 3, draw: 1, loss: 0 } } },
      });

      const result = await service.getOverallStandings(tournamentId);

      expect(result.standings).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ registrationId: 'reg-1', teamName: null, teamLogoUrl: null, points: 18 }),
          expect.objectContaining({ registrationId: 'reg-2', teamName: null, teamLogoUrl: null, points: 10 }),
        ]),
      );
    });

    it('대회를 찾을 수 없으면 404 TOURNAMENT_NOT_FOUND를 던진다', async () => {
      prisma.v1Tournament.findFirst.mockResolvedValue(null);

      await expect(service.getOverallStandings('ghost')).rejects.toMatchObject({
        response: { code: 'TOURNAMENT_NOT_FOUND' },
      });
    });

    it('통합 순위 응답에 선수 개인정보가 포함되지 않는다', async () => {
      const result = await service.getOverallStandings(tournamentId);
      const serialized = JSON.stringify(result);
      expect(serialized).not.toContain('realName');
      expect(serialized).not.toContain('birthDate');
      expect(serialized).not.toContain('phone');
    });
  });

  describe('get — slimmer batched participant/event hydration', () => {
    it('skips participant/event queries for SCHEDULED games and hydrates needed games in single batched findMany calls', async () => {
      const row = fullTournamentRow({
        status: 'closed',
        tournamentMatchDetails: [
          {
            tournamentId: 'tournament-1',
            teamMatchId: 'fx-scheduled',
            groupId: null,
            round: 'quarter',
            fixtureNumber: 1,
            legNumber: 1,
            parentTeamMatchId: null,
            homeRegistrationId: 'reg-1',
            awayRegistrationId: 'reg-2',
            homeRegistration: { team: { id: 'team-1', name: 'FC 서울' } },
            awayRegistration: { team: { id: 'team-2', name: '부산 아이파크' } },
            createdAt: new Date('2026-06-01T00:00:00Z'),
            updatedAt: new Date('2026-06-01T00:00:00Z'),
            teamMatch: {
              deletedAt: null,
              startAt: null,
              updatedAt: new Date('2026-06-01T00:00:00Z'),
              fieldId: null,
              placeName: null,
              status: 'scheduled',
              competitionConfigVersionId: 'config-1',
              videos: [],
              game: {
                id: 'game-scheduled',
                sourceType: 'TEAM_MATCH',
                visibilityPolicy: { mode: 'LIVE' },
                state: 'SCHEDULED',
                sides: [],
                currentOfficialRevision: null,
              },
            },
          },
          {
            tournamentId: 'tournament-1',
            teamMatchId: 'fx-goal-snapshot',
            groupId: null,
            round: 'quarter',
            fixtureNumber: 2,
            legNumber: 1,
            parentTeamMatchId: null,
            homeRegistrationId: 'reg-1',
            awayRegistrationId: 'reg-2',
            homeRegistration: { team: { id: 'team-1', name: 'FC 서울' } },
            awayRegistration: { team: { id: 'team-2', name: '부산 아이파크' } },
            createdAt: new Date('2026-06-01T00:00:00Z'),
            updatedAt: new Date('2026-06-01T00:00:00Z'),
            teamMatch: {
              deletedAt: null,
              startAt: null,
              updatedAt: new Date('2026-06-01T00:00:00Z'),
              fieldId: null,
              placeName: null,
              status: 'completed',
              competitionConfigVersionId: 'config-1',
              videos: [],
              game: {
                id: 'game-snapshot',
                sourceType: 'TEAM_MATCH',
                visibilityPolicy: { mode: 'LIVE' },
                state: 'ENDED',
                sides: [
                  { id: 's-h', sideKey: 'HOME' },
                  { id: 's-a', sideKey: 'AWAY' },
                ],
                currentOfficialRevision: {
                  id: 'rev-snap',
                  state: 'OFFICIAL',
                  score: { home: 1, away: 0 },
                  goalEvents: [
                    { id: 'ge-1', sideId: 's-h', participantId: 'part-1', minute: 14, period: 1, ownGoal: false, playerNameSnapshot: null },
                  ],
                  tournamentResultLineages: [],
                  officialAt: new Date('2026-07-01T17:30:00Z'),
                  createdAt: new Date('2026-07-01T17:30:00Z'),
                  updatedAt: new Date('2026-07-01T17:30:00Z'),
                },
              },
            },
          },
          {
            tournamentId: 'tournament-1',
            teamMatchId: 'fx-legacy',
            groupId: null,
            round: 'semi',
            fixtureNumber: 3,
            legNumber: 1,
            parentTeamMatchId: null,
            homeRegistrationId: 'reg-1',
            awayRegistrationId: 'reg-2',
            homeRegistration: { team: { id: 'team-1', name: 'FC 서울' } },
            awayRegistration: { team: { id: 'team-2', name: '부산 아이파크' } },
            createdAt: new Date('2026-06-01T00:00:00Z'),
            updatedAt: new Date('2026-06-01T00:00:00Z'),
            teamMatch: {
              deletedAt: null,
              startAt: null,
              updatedAt: new Date('2026-06-01T00:00:00Z'),
              fieldId: null,
              placeName: null,
              status: 'completed',
              competitionConfigVersionId: 'config-1',
              videos: [],
              game: {
                id: 'game-legacy',
                sourceType: 'TEAM_MATCH',
                visibilityPolicy: { mode: 'LIVE' },
                state: 'ENDED',
                sides: [
                  { id: 's-h2', sideKey: 'HOME' },
                  { id: 's-a2', sideKey: 'AWAY' },
                ],
                currentOfficialRevision: {
                  id: 'rev-leg',
                  state: 'OFFICIAL',
                  score: { home: 0, away: 1 },
                  goalEvents: null,
                  tournamentResultLineages: [],
                  officialAt: new Date('2026-07-01T18:30:00Z'),
                  createdAt: new Date('2026-07-01T18:30:00Z'),
                  updatedAt: new Date('2026-07-01T18:30:00Z'),
                },
              },
            },
          },
        ],
      });
      prisma.v1Tournament.findFirst.mockResolvedValue(row);
      prisma.v1GameParticipant.findMany.mockResolvedValue([
        { id: 'part-1', gameId: 'game-snapshot', sideId: 's-h', userId: 'u-1', displayNameSnapshot: '김스냅' },
        { id: 'part-2', gameId: 'game-legacy', sideId: 's-a2', userId: 'u-2', displayNameSnapshot: '이레거시' },
      ]);
      prisma.v1GameEvent.findMany.mockResolvedValue([
        {
          id: 'ev-leg-1',
          gameId: 'game-legacy',
          type: 'GOAL',
          sideId: 's-a2',
          participantId: 'part-2',
          clockMs: 600_000,
          reversesEventId: null,
          payload: null,
          sequence: 1,
          correctsEventId: null,
        },
      ]);

      const result = await service.get('tournament-1');

      expect(prisma.v1GameParticipant.findMany).toHaveBeenCalledTimes(1);
      expect(prisma.v1GameParticipant.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { gameId: { in: ['game-snapshot', 'game-legacy'] } },
        }),
      );
      expect(prisma.v1GameEvent.findMany).toHaveBeenCalledTimes(1);
      expect(prisma.v1GameEvent.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ gameId: { in: ['game-legacy'] } }),
        }),
      );
      expect(result.fixtures.find((f) => f.id === 'fx-scheduled')?.result).toBeNull();
      expect(result.fixtures.find((f) => f.id === 'fx-goal-snapshot')?.result?.goals).toEqual([
        { id: 'ge-1', team: 'home', playerId: 'part-1', playerName: '김스냅', playerUserId: null, minute: 14 },
      ]);
      expect(result.fixtures.find((f) => f.id === 'fx-legacy')?.result?.goals).toEqual([
        { id: 'ev-leg-1', team: 'away', playerId: 'part-2', playerName: '이레거시', playerUserId: null, minute: 10 },
      ]);
    });
  });
});
