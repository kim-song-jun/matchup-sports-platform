import { BadRequestException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { V1TournamentStaffRole, V1TournamentStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { TournamentStaffAccessService } from '../../tournaments/staff/tournament-staff-access.service';
import { TournamentStaffService } from '../../tournaments/staff/tournament-staff.service';
import { TournamentOperationsStaffService } from './tournament-operations-staff.service';

const tournamentId = '00000000-0000-4000-8000-000000000001';
const targetUserId = '00000000-0000-4000-8000-000000000002';
const fieldId = '00000000-0000-4000-8000-000000000003';
const fixtureId = '00000000-0000-4000-8000-000000000004';
const assignmentId = '00000000-0000-4000-8000-000000000005';
const actorUserId = 'actor-1';

const audit = (requestId: string) => ({ requestId, sourceIp: null });

async function buildHarness() {
  const bootstrapFirstDirector = jest.fn();
  const grantStaff = jest.fn().mockResolvedValue({ id: 'grant-1' });
  const revokeStaff = jest.fn().mockResolvedValue({
    id: assignmentId,
    tournamentId,
    userId: targetUserId,
    role: V1TournamentStaffRole.FIELD_OPERATOR,
    fieldId: null,
    fixtureIds: [],
    version: 2,
    expiresAt: null,
    revokedAt: new Date('2026-08-03T00:00:00.000Z'),
  });
  const count = jest.fn().mockResolvedValue(0);
  const operationAuditCreate = jest.fn().mockResolvedValue({ id: 'audit-1' });

  const prisma = {
    v1TournamentStaffAssignment: { count, findMany: jest.fn().mockResolvedValue([]) },
    v1OperationAudit: { create: operationAuditCreate },
  };

  const moduleRef = await Test.createTestingModule({
    providers: [
      TournamentOperationsStaffService,
      { provide: PrismaService, useValue: prisma },
      { provide: TournamentStaffAccessService, useValue: { assertAccess: jest.fn() } },
      {
        provide: TournamentStaffService,
        useValue: { bootstrapFirstDirector, grantStaff, revokeStaff },
      },
    ],
  }).compile();

  return {
    service: moduleRef.get(TournamentOperationsStaffService),
    moduleRef,
    bootstrapFirstDirector,
    grantStaff,
    revokeStaff,
    count,
    operationAuditCreate,
  };
}

describe('TournamentOperationsStaffService', () => {
  // Finding #10 -- the first-director bootstrap path must reject an illegal
  // field scope explicitly instead of silently dropping it, with the same
  // STAFF_SCOPE_NOT_ALLOWED contract an ordinary director grant enforces.
  it('grant() rejects a director grant carrying a fieldId before bootstrapping', async () => {
    const { service, moduleRef, bootstrapFirstDirector, count } = await buildHarness();

    try {
      await expect(
        service.grant(
          actorUserId,
          tournamentId,
          { userId: targetUserId, role: V1TournamentStaffRole.TOURNAMENT_DIRECTOR, fieldId },
          audit('req-1'),
        ),
      ).rejects.toMatchObject({
        response: { code: 'STAFF_SCOPE_NOT_ALLOWED' },
      });

      expect(bootstrapFirstDirector).not.toHaveBeenCalled();
      // The illegal scope is rejected before even checking whether a
      // director already exists -- it must never depend on that state.
      expect(count).not.toHaveBeenCalled();
    } finally {
      await moduleRef.close();
    }
  });

  it('grant() rejects a director grant carrying fixtureIds before bootstrapping', async () => {
    const { service, moduleRef, bootstrapFirstDirector } = await buildHarness();

    try {
      await expect(
        service.grant(
          actorUserId,
          tournamentId,
          {
            userId: targetUserId,
            role: V1TournamentStaffRole.TOURNAMENT_DIRECTOR,
            fixtureIds: [fixtureId],
          },
          audit('req-2'),
        ),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(bootstrapFirstDirector).not.toHaveBeenCalled();
    } finally {
      await moduleRef.close();
    }
  });

  it('grant() still bootstraps a scope-free director grant', async () => {
    const { service, moduleRef, bootstrapFirstDirector } = await buildHarness();

    try {
      await service.grant(
        actorUserId,
        tournamentId,
        { userId: targetUserId, role: V1TournamentStaffRole.TOURNAMENT_DIRECTOR },
        audit('req-3'),
      );

      expect(bootstrapFirstDirector).toHaveBeenCalledTimes(1);
    } finally {
      await moduleRef.close();
    }
  });

  // Finding #11 / Task 18 review P1-3 -- a contract-required revoke `reason` must be persisted
  // somewhere the audit trail can show it, not silently discarded, AND it must be forwarded into
  // the SAME revokeStaff() transaction rather than written by a separate follow-up call from this
  // lane (which could commit the revoke while losing the reason if that follow-up write failed).
  // This lane no longer touches `prisma.v1OperationAudit` directly at all for revoke -- the real,
  // atomicity-proving regression test (that the reason lands in the SAME audit row as the revoke,
  // against a real database) lives in
  // test/tournaments/tournament-operations-board.integration-spec.ts, since a mocked
  // `TournamentStaffService` here cannot exercise real transaction atomicity.
  it('revoke() forwards the reason into TournamentStaffService.revokeStaff() instead of writing a separate follow-up audit row itself', async () => {
    const { service, moduleRef, revokeStaff, operationAuditCreate } = await buildHarness();

    try {
      await service.revoke(
        actorUserId,
        tournamentId,
        assignmentId,
        { expectedVersion: 1, reason: 'no longer needed' },
        audit('req-4'),
      );

      expect(revokeStaff).toHaveBeenCalledTimes(1);
      expect(revokeStaff).toHaveBeenCalledWith(
        expect.objectContaining({
          actorUserId,
          tournamentId,
          assignmentId,
          expectedVersion: 1,
          reason: 'no longer needed',
        }),
      );
      // No separate, non-atomic follow-up write from this lane anymore.
      expect(operationAuditCreate).not.toHaveBeenCalled();
    } finally {
      await moduleRef.close();
    }
  });
});

// ── myAssignments() — "내 담당 대회" (마이페이지 진입점) ──────────────────────
type FakeAssignmentRow = {
  id: string;
  tournamentId: string;
  userId: string;
  role: V1TournamentStaffRole;
  fieldId: string | null;
  fieldName?: string | null;
  version: number;
  expiresAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
  tournament: { title: string; status: V1TournamentStatus; kind?: 'regular_league' | 'regular_tournament' | null };
  fixtureScopes: { teamMatchId: string }[];
};

type FakeTeamMatchRow = {
  leagueId?: string | null;
  hostTeamId?: string | null;
  approvedApplicantTeamId?: string | null;
  competitionKind?: string;
  id: string;
  tournamentId: string | null;
  title: string;
  startAt: Date | null;
  status: string;
  fieldId: string | null;
  field: { name: string | null } | null;
  deletedAt: Date | null;
  game: { id: string; state: string; sourceType: string; sides: Array<{ sideKey: 'HOME' | 'AWAY'; displayNameSnapshot: string }> } | null;
  tournamentDetails: {
    tournamentId: string;
    round: string;
    fixtureNumber: number;
    legNumber: number;
    group?: { name: string } | null;
    displayTitle?: string | null;
  } | null;
};

/**
 * findMany()가 실제로 `where`를 평가하도록 흉내낸 fake -- 단순히
 * `toHaveBeenCalledWith`로 인자만 확인하면 서비스 코드에서 필터 조건 자체가 빠져도
 * (예: `revokedAt: null`을 실수로 지워도) 테스트는 여전히 통과한다. 이 fake는
 * `where.revokedAt`/`where.OR`를 행 단위로 실제 적용해서, 그 회귀가 나면 만료·해제된
 * 행이 결과에 섞여 들어와 테스트가 실패하게 만든다.
 */
function buildMyAssignmentsHarness(
  rows: FakeAssignmentRow[],
  admin: { adminRole: 'owner' | 'ops' | 'support'; status: 'active'; revokedAt: Date | null; user: { accountStatus: 'active' | 'suspended' } } | null = null,
  teamMatchRows: FakeTeamMatchRow[] = [],
  /** 조회하는 사용자가 활성 멤버인 팀(자기 팀 경기 제외 판정, MD-QA #193). */
  memberTeamIds: string[] = [],
  /** 공개 상세 조회가 못 찾는(404) 대회. 공개 조건 자체는 `tournament-surface-kind` 통합 스펙이 실제 DB 로 대조한다. */
  hiddenTournamentIds: string[] = [],
) {
  const findMany = jest.fn(async ({ where }: { where: Record<string, unknown> }) => {
    const now = new Date();
    return rows.filter((row) => {
      if (where.userId !== undefined && row.userId !== where.userId) return false;
      if (where.revokedAt === null && row.revokedAt !== null) return false;
      const orClauses = where.OR as Array<{ expiresAt?: null | { gt: Date } }> | undefined;
      if (orClauses) {
        const passes = orClauses.some((clause) => {
          if (clause.expiresAt === null) return row.expiresAt === null;
          if (clause.expiresAt && 'gt' in clause.expiresAt) {
            return row.expiresAt !== null && row.expiresAt.getTime() > clause.expiresAt.gt.getTime();
          }
          return false;
        });
        if (!passes) return false;
      }
      return true;
    }).map((row) => ({
      id: row.id,
      tournamentId: row.tournamentId,
      role: row.role,
      fieldId: row.fieldId,
      version: row.version,
      expiresAt: row.expiresAt,
      tournament: row.tournament,
      field: row.fieldId !== null ? { name: row.fieldName ?? null } : null,
      fixtureScopes: row.fixtureScopes,
    }));
  });

  const prisma = {
    v1AdminUser: { findUnique: jest.fn().mockResolvedValue(admin) },
    v1TournamentStaffAssignment: { findMany, count: jest.fn() },
    v1Tournament: {
      findMany: jest.fn(async ({ where }: { where: unknown }) =>
        askedTournamentIds(where).filter((id) => !hiddenTournamentIds.includes(id)).map((id) => ({ id }))),
    },
    v1TeamMembership: {
      findMany: jest.fn(async ({ where }: { where: { teamId: { in: string[] } } }) =>
        where.teamId.in.filter((teamId) => memberTeamIds.includes(teamId)).map((teamId) => ({ teamId }))),
    },
    v1TeamMatch: {
      findMany: jest.fn(async ({ where, select }: { where: { id?: { in: string[] }; tournamentId: string; deletedAt: null; tournamentDetails?: { isNot: null }; AND?: Array<{ OR: Array<{ leagueId: string | null; tournamentDetails?: { is: { tournamentId: string } }; tournament?: { is: { kind: string } } }> }>; game: { is: { sourceType: string } }; OR?: Array<{ id?: { in: string[] }; fieldId?: { in: string[] } }> }; select: { tournamentDetails: { select: Record<string, unknown> } } }) => {
        // 자기 팀 경기 판정(findOwnTeamFixtureIds)은 id 로만 경기 팀을 읽는다.
        if (where.id !== undefined) {
          return teamMatchRows.filter((row) => where.id?.in.includes(row.id)).map((row) => ({
            id: row.id,
            hostTeamId: row.hostTeamId ?? null,
            approvedApplicantTeamId: row.approvedApplicantTeamId ?? null,
            tournamentDetails: null,
          }));
        }
        const scopedIds = new Set(
          (where.OR ?? []).flatMap((clause) => clause.id?.in ?? []),
        );
        const scopedFieldIds = new Set(
          (where.OR ?? []).flatMap((clause) => clause.fieldId?.in ?? []),
        );
        return teamMatchRows.filter((row) =>
          row.tournamentId === where.tournamentId
          && row.deletedAt === null
          && (where.tournamentDetails ? row.tournamentDetails !== null : (where.AND?.[0]?.OR ?? []).some((clause) =>
            (row.leagueId ?? null) === clause.leagueId &&
            (clause.tournamentDetails ? row.tournamentDetails?.tournamentId === clause.tournamentDetails.is.tournamentId : row.competitionKind === clause.tournament?.is.kind),
          ))
          && row.game?.sourceType === where.game.is.sourceType
          && (scopedIds.has(row.id) || (row.fieldId !== null && scopedFieldIds.has(row.fieldId))),
        ).map((row) => ({
          ...row,
          leagueId: row.leagueId ?? null,
          // select 에 없는 상세 컬럼은 돌려주지 않는다 — 서비스가 `group` 을 안 고르면 조 이름도 없다.
          tournamentDetails: row.tournamentDetails === null
            ? null
            : Object.fromEntries(
              Object.entries(row.tournamentDetails).filter(([key]) => key in select.tournamentDetails.select),
            ),
        }));
      }),
    },
  };

  return {
    prisma,
    findMany,
    service: new TournamentOperationsStaffService(
      prisma as unknown as PrismaService,
      { assertAccess: jest.fn() } as unknown as TournamentStaffAccessService,
      {} as unknown as TournamentStaffService,
    ),
  };
}

/** 공개 상세 조회의 중첩 `where` 에서 묻는 대회 id 목록(`id: { in }`)을 꺼낸다. */
function askedTournamentIds(where: unknown): string[] {
  if (typeof where !== 'object' || where === null) return [];
  const record = where as Record<string, unknown>;
  const id = record.id as { in?: string[] } | undefined;
  if (id?.in !== undefined) return id.in;
  return Object.values(record).flatMap((value) => (Array.isArray(value) ? value.flatMap(askedTournamentIds) : askedTournamentIds(value)));
}

function assignmentRow(overrides: Partial<FakeAssignmentRow> = {}): FakeAssignmentRow {
  return {
    id: 'assignment-1',
    tournamentId,
    userId: targetUserId,
    role: V1TournamentStaffRole.FIELD_OPERATOR,
    fieldId: null,
    version: 0,
    expiresAt: null,
    revokedAt: null,
    createdAt: new Date('2026-08-01T00:00:00.000Z'),
    tournament: { title: '성수 5인제 컵', status: 'open' },
    // 딥링크 진입 판정에 쓰는 담당 경기 스코프. 필드 단위 배정은 빈 배열이다.
    fixtureScopes: [],
    ...overrides,
  };
}

describe('TournamentOperationsStaffService.myAssignments', () => {
  it('리그 담당 목록에 실제 competition kind를 전달해 대회 상태와 구분한다', async () => {
    const { service, findMany } = buildMyAssignmentsHarness([
      assignmentRow({ tournament: { title: '테스트 리그', status: 'closed', kind: 'regular_league' } }),
    ]);
    const result = await service.myAssignments(targetUserId);
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      select: expect.objectContaining({ tournament: { select: { title: true, status: true, kind: true } } }),
    }));
    expect(result.items[0]).toMatchObject({ tournamentStatus: 'closed', tournamentKind: 'regular_league' });
  });

  it('공개 대회 상세가 못 찾는 대회는 tournamentPublic false, 찾는 대회는 true 로 싣는다', async () => {
    const { service, prisma } = buildMyAssignmentsHarness(
      [
        assignmentRow({ id: 'a-public', tournamentId: 'tournament-public' }),
        assignmentRow({ id: 'a-private', tournamentId: 'tournament-private' }),
        assignmentRow({ id: 'a-private-2', tournamentId: 'tournament-private', role: V1TournamentStaffRole.SUPPORT_READONLY }),
      ],
      null,
      [],
      [],
      ['tournament-private'],
    );
    const result = await service.myAssignments(targetUserId);

    expect(result.items.map((item) => [item.tournamentId, item.tournamentPublic]).sort()).toEqual([
      ['tournament-private', false],
      ['tournament-public', true],
    ]);
    // 대회가 여럿이고 같은 대회의 배정이 여럿이어도 공개 상세 조회는 쿼리 한 번이다.
    expect(prisma.v1Tournament.findMany).toHaveBeenCalledTimes(1);
  });

  it('담당 대회가 없으면 공개 상세를 묻지 않는다', async () => {
    const { service, prisma } = buildMyAssignmentsHarness([]);

    await expect(service.myAssignments(targetUserId)).resolves.toMatchObject({ items: [] });

    expect(prisma.v1Tournament.findMany).not.toHaveBeenCalled();
  });

  it('리그 경기장 배정은 Details가 없어도 담당 경기에 표시하고 다른 리그·삭제 경기·잘못된 종류는 제외한다', async () => {
    const field = 'league-field';
    const base: FakeTeamMatchRow = {
      id: 'league-game', tournamentId, leagueId: tournamentId, competitionKind: 'regular_league',
      title: '1주차', startAt: new Date('2026-10-13T01:00:00Z'), status: 'matched',
      fieldId: field, field: { name: '1구장' }, deletedAt: null, tournamentDetails: null,
      game: { id: 'game-1', state: 'SCHEDULED', sourceType: 'TEAM_MATCH', sides: [
        { sideKey: 'HOME', displayNameSnapshot: '홈팀' }, { sideKey: 'AWAY', displayNameSnapshot: '원정팀' },
      ] },
    };
    const { service } = buildMyAssignmentsHarness(
      [assignmentRow({ role: V1TournamentStaffRole.FIELD_OPERATOR, fieldId: field, fixtureScopes: [] })],
      null,
      [base, { ...base, id: 'deleted', deletedAt: new Date() }, { ...base, id: 'foreign', leagueId: 'other' }, { ...base, id: 'wrong-kind', competitionKind: 'tournament' }],
    );
    const result = await service.myAssignments(targetUserId);
    expect(result.items[0].fixtures.map((fixture) => fixture.fixtureId)).toEqual(['league-game']);
    expect(result.items[0].fixtures[0]).toMatchObject({ homeTeamName: '홈팀', awayTeamName: '원정팀', round: null, fixtureNumber: null, fieldName: '1구장' });
  });

  it('reports an active owner/ops admin as platform_ops even when staff assignments are mixed', async () => {
    const { service } = buildMyAssignmentsHarness(
      [assignmentRow({ role: V1TournamentStaffRole.SUPPORT_READONLY })],
      { adminRole: 'ops', status: 'active', revokedAt: null, user: { accountStatus: 'active' } },
    );

    await expect(service.myAssignments(targetUserId)).resolves.toMatchObject({ platformRole: 'PLATFORM_OPS' });
  });

  it('does not report support, revoked, or inactive admins as platform_ops', async () => {
    for (const admin of [
      { adminRole: 'support' as const, status: 'active' as const, revokedAt: null, user: { accountStatus: 'active' as const } },
      { adminRole: 'ops' as const, status: 'active' as const, revokedAt: new Date('2026-08-01T00:00:00.000Z'), user: { accountStatus: 'active' as const } },
      { adminRole: 'ops' as const, status: 'active' as const, revokedAt: null, user: { accountStatus: 'suspended' as const } },
    ]) {
      const { service } = buildMyAssignmentsHarness([], admin);
      await expect(service.myAssignments(targetUserId)).resolves.toMatchObject({ platformRole: null });
    }
  });

  it('담당 경기 스코프를 fixtureIds 로 실어 보낸다 (필드 담당자 딥링크 진입 판정의 유일한 근거)', async () => {
    const { service } = buildMyAssignmentsHarness([
      assignmentRow({ fixtureScopes: [{ teamMatchId: 'fx-1' }, { teamMatchId: 'fx-2' }] }),
    ]);

    const result = await service.myAssignments(targetUserId);

    // 이 값이 빠지면 필드 담당자는 자기 경기 콘솔로 갈 수 없다 — 대회 전역 리소스를 읽을
    // 권한이 없어 셸 진입이 구조적으로 막히므로 이 응답이 담당 경기를 아는 유일한 출처다.
    expect(result.items[0]?.assignments[0]?.fixtureIds).toEqual(['fx-1', 'fx-2']);
  });

  it('canonical team-match predicates exclude a foreign, unassigned, deleted, or non-game fixture', async () => {
    const scopedFixtureId = 'fx-scoped';
    const fieldScopedId = 'field-scoped';
    const foreignTournamentId = '00000000-0000-4000-8000-000000000099';
    const baseFixture = {
      tournamentId,
      title: '담당 경기',
      startAt: new Date('2026-08-03T10:00:00.000Z'),
      status: 'matched',
      fieldId: fieldScopedId,
      field: { name: 'A구장' },
      deletedAt: null,
      game: { id: 'game-1', state: 'SCHEDULED', sourceType: 'TEAM_MATCH', sides: [] },
      tournamentDetails: { tournamentId, round: 'group', fixtureNumber: 1, legNumber: 1 },
    };
    const { service } = buildMyAssignmentsHarness(
      [
        assignmentRow({ id: 'fixture-scope', fieldId: null, fixtureScopes: [{ teamMatchId: scopedFixtureId }] }),
        assignmentRow({ id: 'field-scope', fieldId: fieldScopedId, fixtureScopes: [] }),
      ],
      null,
      [
        { ...baseFixture, id: scopedFixtureId },
        { ...baseFixture, id: 'fx-field', fieldId: fieldScopedId },
        { ...baseFixture, id: 'fx-foreign', tournamentId: foreignTournamentId, tournamentDetails: { ...baseFixture.tournamentDetails, tournamentId: foreignTournamentId } },
        { ...baseFixture, id: 'fx-unassigned', fieldId: 'field-other' },
        { ...baseFixture, id: 'fx-deleted', deletedAt: new Date('2026-08-01T00:00:00.000Z') },
        { ...baseFixture, id: 'fx-no-game', game: null },
      ],
    );

    const result = await service.myAssignments(targetUserId);

    expect(result.items[0]?.fixtures.map((fixture) => fixture.fixtureId)).toEqual(['fx-field', scopedFixtureId]);
  });

  it('필드 단위 배정이어도 자기 팀 경기는 담당 경기에서 뺀다 (MD-QA #193)', async () => {
    const fixture = (id: string, hostTeamId: string): FakeTeamMatchRow => ({
      id,
      tournamentId,
      leagueId: tournamentId,
      competitionKind: 'regular_league',
      hostTeamId,
      approvedApplicantTeamId: 'team-other',
      title: '담당 경기',
      startAt: new Date('2026-10-03T10:00:00.000Z'),
      status: 'matched',
      fieldId: 'field-a',
      field: { name: 'A구장' },
      deletedAt: null,
      game: { id: `game-${id}`, state: 'SCHEDULED', sourceType: 'TEAM_MATCH', sides: [] },
      tournamentDetails: null,
    });
    const { service } = buildMyAssignmentsHarness(
      [assignmentRow({ fieldId: 'field-a', fixtureScopes: [] })],
      null,
      [fixture('fx-mine', 'team-mine'), fixture('fx-others', 'team-x')],
      ['team-mine'],
    );

    const result = await service.myAssignments(targetUserId);

    expect(result.items[0]?.fixtures.map((item) => item.fixtureId)).toEqual(['fx-others']);
  });

  it('담당 경기에 조 이름을 싣는다 — 조에 속하지 않은 결선 경기는 null', async () => {
    const fixture = (id: string, startAt: string, details: FakeTeamMatchRow['tournamentDetails']): FakeTeamMatchRow => ({
      id,
      tournamentId,
      title: '담당 경기',
      startAt: new Date(startAt),
      status: 'matched',
      fieldId: null,
      field: null,
      deletedAt: null,
      game: { id: `game-${id}`, state: 'SCHEDULED', sourceType: 'TEAM_MATCH', sides: [] },
      tournamentDetails: details,
    });
    const { service } = buildMyAssignmentsHarness(
      [assignmentRow({ fixtureScopes: [{ teamMatchId: 'fx-group' }, { teamMatchId: 'fx-final' }] })],
      null,
      [
        fixture('fx-group', '2026-10-03T10:00:00.000Z', { tournamentId, round: 'league_r2', fixtureNumber: 3, legNumber: 1, group: { name: 'A조' } }),
        fixture('fx-final', '2026-10-04T10:00:00.000Z', { tournamentId, round: 'semi', fixtureNumber: 9, legNumber: 1, group: null }),
      ],
    );

    const result = await service.myAssignments(targetUserId);

    expect(result.items[0]?.fixtures.map(({ fixtureId, groupName }) => ({ fixtureId, groupName }))).toEqual([
      { fixtureId: 'fx-group', groupName: 'A조' },
      { fixtureId: 'fx-final', groupName: null },
    ]);
  });

  it('담당 경기에 운영자가 정한 경기 제목을 싣는다 — 정하지 않은 경기는 null', async () => {
    const fixture = (id: string, startAt: string, displayTitle: string | null): FakeTeamMatchRow => ({
      id,
      tournamentId,
      title: '담당 경기',
      startAt: new Date(startAt),
      status: 'matched',
      fieldId: null,
      field: null,
      deletedAt: null,
      game: { id: `game-${id}`, state: 'SCHEDULED', sourceType: 'TEAM_MATCH', sides: [] },
      tournamentDetails: { tournamentId, round: 'league_r5', fixtureNumber: 1, legNumber: 1, group: { name: 'A조' }, displayTitle },
    });
    const { service } = buildMyAssignmentsHarness(
      [assignmentRow({ fixtureScopes: [{ teamMatchId: 'fx-titled' }, { teamMatchId: 'fx-plain' }] })],
      null,
      [fixture('fx-titled', '2026-10-03T10:00:00.000Z', '풀리그 1라운드'), fixture('fx-plain', '2026-10-04T10:00:00.000Z', null)],
    );

    const result = await service.myAssignments(targetUserId);

    expect(result.items[0]?.fixtures.map(({ fixtureId, displayTitle }) => ({ fixtureId, displayTitle }))).toEqual([
      { fixtureId: 'fx-titled', displayTitle: '풀리그 1라운드' },
      { fixtureId: 'fx-plain', displayTitle: null },
    ]);
  });

  it('담당 경기에 홈·원정 팀 이름을 싣는다 — 팀 이름은 경기 콘솔과 같은 게임 사이드에서 읽고, 사이드가 없으면 null', async () => {
    const fixture = (id: string, sides: NonNullable<FakeTeamMatchRow['game']>['sides']): FakeTeamMatchRow => ({
      id,
      tournamentId,
      title: '(테스트)1010 · A조 · 조별리그 3라운드 3',
      startAt: new Date('2026-10-03T10:00:00.000Z'),
      status: 'matched',
      fieldId: null,
      field: null,
      deletedAt: null,
      game: { id: `game-${id}`, state: 'SCHEDULED', sourceType: 'TEAM_MATCH', sides },
      tournamentDetails: { tournamentId, round: 'league_r3', fixtureNumber: 3, legNumber: 1 },
    });
    const { service } = buildMyAssignmentsHarness(
      [assignmentRow({ fixtureScopes: [{ teamMatchId: 'fx-named' }, { teamMatchId: 'fx-empty' }] })],
      null,
      [
        fixture('fx-named', [
          { sideKey: 'AWAY', displayNameSnapshot: '망원 FC' },
          { sideKey: 'HOME', displayNameSnapshot: '성수 FC' },
        ]),
        fixture('fx-empty', []),
      ],
    );

    const result = await service.myAssignments(targetUserId);

    expect(
      result.items[0]?.fixtures.map(({ fixtureId, homeTeamName, awayTeamName }) => ({ fixtureId, homeTeamName, awayTeamName })),
    ).toEqual([
      { fixtureId: 'fx-empty', homeTeamName: null, awayTeamName: null },
      { fixtureId: 'fx-named', homeTeamName: '성수 FC', awayTeamName: '망원 FC' },
    ]);
  });

  it('유효한 배정이 있는 사용자에게 그 대회가 반환된다', async () => {
    const { service } = buildMyAssignmentsHarness([assignmentRow()]);

    const result = await service.myAssignments(targetUserId);

    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({
      tournamentId,
      tournamentTitle: '성수 5인제 컵',
      tournamentStatus: 'open',
    });
    expect(result.items[0].assignments).toHaveLength(1);
  });

  it('만료된 배정은 반환하지 않는다', async () => {
    const { service } = buildMyAssignmentsHarness([
      assignmentRow({ id: 'expired-1', expiresAt: new Date('2020-01-01T00:00:00.000Z') }),
    ]);

    const result = await service.myAssignments(targetUserId);

    expect(result.items).toHaveLength(0);
  });

  it('해제(revoke)된 배정은 반환하지 않는다', async () => {
    const { service } = buildMyAssignmentsHarness([
      assignmentRow({ id: 'revoked-1', revokedAt: new Date('2026-07-01T00:00:00.000Z') }),
    ]);

    const result = await service.myAssignments(targetUserId);

    expect(result.items).toHaveLength(0);
  });

  it('배정이 없는 사용자에게는 빈 목록이 온다', async () => {
    const { service } = buildMyAssignmentsHarness([]);

    const result = await service.myAssignments(targetUserId);

    expect(result.items).toEqual([]);
  });

  it('같은 대회에 여러 배정이 있어도 대회당 하나로 묶여 중복 없이 표현된다', async () => {
    const fieldA = '00000000-0000-4000-8000-0000000000a1';
    const fieldB = '00000000-0000-4000-8000-0000000000a2';
    const { service } = buildMyAssignmentsHarness([
      assignmentRow({ id: 'a1', fieldId: fieldA, fieldName: 'A구장', createdAt: new Date('2026-08-01T00:00:00.000Z') }),
      assignmentRow({ id: 'a2', fieldId: fieldB, fieldName: 'B구장', createdAt: new Date('2026-08-02T00:00:00.000Z') }),
    ]);

    const result = await service.myAssignments(targetUserId);

    expect(result.items).toHaveLength(1);
    expect(result.items[0].assignments.map((assignment) => assignment.fieldName).sort()).toEqual([
      'A구장',
      'B구장',
    ]);
  });

  it('진행 중인 대회를 먼저 보여준다 (상태 정렬)', async () => {
    const otherTournamentId = '00000000-0000-4000-8000-000000000099';
    const { service } = buildMyAssignmentsHarness([
      assignmentRow({ id: 'a1', tournament: { title: '모집 중 대회', status: 'open' } }),
      assignmentRow({
        id: 'a2',
        tournamentId: otherTournamentId,
        tournament: { title: '진행 중 대회', status: 'in_progress' },
      }),
    ]);

    const result = await service.myAssignments(targetUserId);

    expect(result.items.map((item) => item.tournamentStatus)).toEqual(['in_progress', 'open']);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 스태프 배정 후보 검색 (2026-08-13). 배정 폼이 사용자 UUID 직접 입력이라 어드민이 아닌
// 대회 디렉터는 스태프를 배정할 방법이 사실상 없었던 것을 고치며 추가된 경로다. 검색은
// 사용자 명부를 건드리므로 인가 범위와 노출 필드가 곧 개인정보 계약이다.
// ─────────────────────────────────────────────────────────────────────────────

function buildSearchHarness(role: string, rows: unknown[]) {
  const findMany = jest.fn().mockResolvedValue(rows);
  const assertAccess = jest.fn().mockResolvedValue({ role, tournamentId });
  const prisma = { v1User: { findMany } };
  const service = new TournamentOperationsStaffService(
    prisma as never,
    { assertAccess } as never,
    {} as never,
  );
  return { service, findMany, assertAccess };
}

describe('TournamentOperationsStaffService.searchCandidates', () => {
  it('열람 전용 스태프는 후보를 검색할 수 없다 (배정 권한과 같은 범위로 좁힌다)', async () => {
    // assertAccess 의 'read' 만 통과시키면 배정을 할 수 없는 사람에게 검색만 열어 주는
    // 셈이라 개인정보만 새어 나간다. DB 조회 자체가 일어나지 않아야 한다.
    const { service, findMany } = buildSearchHarness('support_readonly', []);

    await expect(service.searchCandidates(actorUserId, tournamentId, { q: '이승민' })).rejects.toMatchObject({
      response: { details: { reason: 'DIRECTOR_AUTHORITY_REQUIRED' } },
    });
    expect(findMany).not.toHaveBeenCalled();
  });

  it('대회 디렉터는 검색할 수 있고, 이메일은 마스킹돼서만 나간다', async () => {
    const { service } = buildSearchHarness('tournament_director', [
      { id: 'u-1', email: 'seungmin@example.com', profile: { nickname: '이승민', displayName: '승민' } },
    ]);

    const result = await service.searchCandidates(actorUserId, tournamentId, { q: '이승' });

    expect(result.items).toEqual([
      { id: 'u-1', nickname: '이승민', displayName: '승민', maskedEmail: 'se***@example.com' },
    ]);
  });

  it('이메일은 정확히 일치할 때만 매칭하고, 실명은 검색 대상이 아니다', async () => {
    // 이메일 부분검색을 허용하면 "@gmail.com" 한 번으로 명부가 열린다. 실명(realName)은
    // 동명이인 구분에 필요하지도 않으면서 닉네임보다 훨씬 민감해 조건에서 제외한다.
    const { service, findMany } = buildSearchHarness('tournament_director', []);

    await service.searchCandidates(actorUserId, tournamentId, { q: 'someone@example.com' });

    const where = findMany.mock.calls[0]?.[0]?.where;
    expect(where.OR).toContainEqual({ email: { equals: 'someone@example.com', mode: 'insensitive' } });
    expect(JSON.stringify(where)).not.toContain('realName');
    expect(findMany.mock.calls[0]?.[0]?.take).toBe(10);
  });

  it('탈퇴·정지 계정은 후보에 오르지 않는다', async () => {
    const { service, findMany } = buildSearchHarness('tournament_director', []);

    await service.searchCandidates(actorUserId, tournamentId, { q: '이승민' });

    const where = findMany.mock.calls[0]?.[0]?.where;
    expect(where.deletedAt).toBeNull();
    expect(where.accountStatus).toBe('active');
  });
});
