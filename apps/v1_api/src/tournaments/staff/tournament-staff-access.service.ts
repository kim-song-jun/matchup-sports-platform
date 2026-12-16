import { ForbiddenException, Inject, Injectable, Optional } from '@nestjs/common';
import type { Prisma, V1TournamentStaffRole } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import {
  decideTournamentStaffAccess,
  type TournamentStaffAction,
  type TournamentStaffDecisionReason,
  type TournamentStaffRole,
} from './tournament-staff-policy';
import { findOwnTeamFixtureIds } from './own-team-fixture';

export const TOURNAMENT_STAFF_CLOCK = Symbol('TOURNAMENT_STAFF_CLOCK');
export type TournamentStaffClock = () => Date;

export type TournamentStaffResource = {
  readonly tournamentId: string;
  readonly fixtureId?: string;
  readonly fieldId?: string;
  readonly courtId?: string;
};

export type TournamentStaffAccessInput = {
  readonly userId: string;
  readonly action: TournamentStaffAction;
  readonly resource: TournamentStaffResource;
  readonly expectedAssignmentVersion?: number;
};

export type TournamentStaffAccessOptions = {
  /** Skip mutation-protection row locks for read actions only. */
  readonly lockMode?: 'required' | 'read_only';
};

export type TournamentStaffPrincipal = {
  readonly userId: string;
  readonly role: Exclude<TournamentStaffRole, 'public' | 'team_manager'>;
  readonly tournamentId: string;
  readonly fixtureId: string | null;
  readonly fieldOrCourtId: string | null;
  readonly authorizationSubject: string;
  readonly assignmentId: string | null;
  readonly assignmentVersion: number | null;
  /** The lease selected for this decision; null means non-expiring platform access. */
  readonly expiresAt: Date | null;
};

export type TournamentStaffRuntimeDenialReason =
  | Exclude<TournamentStaffDecisionReason, 'ALLOWED'>
  | 'STALE_ASSIGNMENT_VERSION'
  | 'OWN_TEAM_FIXTURE';

type AssignmentRecord = {
  readonly id: string;
  readonly tournamentId: string;
  readonly role: V1TournamentStaffRole;
  readonly fieldId: string | null;
  readonly version: number;
  readonly createdAt: Date;
  readonly expiresAt: Date | null;
  readonly revokedAt: Date | null;
  readonly fixtureScopes: readonly {
    readonly teamMatchId: string | null;
  }[];
};

function scopeIdentifier(scope: { readonly teamMatchId: string | null }): string {
  const id = scope.teamMatchId;
  if (id === null) throw new Error('STAFF_SCOPE_SOURCE_MISSING');
  return id;
}

@Injectable()
export class TournamentStaffAccessService {
  private readonly now: TournamentStaffClock;

  constructor(
    private readonly prisma: PrismaService,
    @Optional() @Inject(TOURNAMENT_STAFF_CLOCK) now?: TournamentStaffClock,
  ) {
    this.now = now ?? (() => new Date());
  }

  /**
   * `client` (Task 18 review P0-3): callers that immediately follow this check with a mutation
   * inside their OWN `$transaction` (e.g. `TournamentOperationsFieldsService`) should pass that
   * `tx` here instead of relying on the default (root `PrismaService`) client. By default, passing
   * `tx` keeps the admin/assignment reads on the SAME connection as the caller's subsequent write
   * and takes `FOR SHARE` locks on the candidate rows BEFORE reading them. A concurrent revoke's
   * `UPDATE` must then wait until the caller's transaction commits or rolls back, so it cannot race
   * the window between this decision and the caller's write with unordered outcomes. Either the
   * revoke commits first (and this recheck sees it and denies), or this decision's lock is acquired
   * first (and the revoke takes effect only after this transaction finishes).
   *
   * An explicitly marked `read_only` lookup can skip those mutation-protection locks while still
   * using the caller's transaction connection. That mode is restricted to the `read` action; all
   * omitted options preserve the existing locking behavior.
   *
   * Only takes the lock when `client` is EXPLICITLY supplied and `lockMode` is not `read_only`:
   * the guard's own single, standalone call (no caller transaction to protect) and this file's
   * characterization unit tests (whose fake `PrismaService` stub does not implement `$queryRaw`)
   * both omit it and are completely unaffected -- `db` still defaults to `this.prisma` and behaves
   * exactly as before.
   */
  async assertAccess(
    input: TournamentStaffAccessInput,
    client?: Prisma.TransactionClient,
    options: TournamentStaffAccessOptions = {},
  ): Promise<TournamentStaffPrincipal> {
    const now = this.now();
    const db = client ?? this.prisma;
    if (options.lockMode === 'read_only' && input.action !== 'read') {
      throw new Error('STAFF_ACCESS_READ_ONLY_LOCK_MODE_REQUIRES_READ_ACTION');
    }
    if (client !== undefined && options.lockMode !== 'read_only') {
      await client.$queryRaw`SELECT 1 FROM v1_admin_users WHERE user_id = ${input.userId} FOR SHARE`;
      await client.$queryRaw`SELECT 1 FROM v1_tournament_staff_assignments WHERE tournament_id = ${input.resource.tournamentId} AND user_id = ${input.userId} FOR SHARE`;
    }
    const admin = await db.v1AdminUser.findUnique({
      where: { userId: input.userId },
      select: {
        adminRole: true,
        status: true,
        revokedAt: true,
        updatedAt: true,
        user: { select: { accountStatus: true } },
      },
    });
    if (
      admin !== null &&
      admin.status === 'active' &&
      admin.revokedAt === null &&
      admin.user.accountStatus === 'active' &&
      (admin.adminRole === 'owner' || admin.adminRole === 'ops')
    ) {
      const decision = decideTournamentStaffAccess({
        role: 'platform_ops',
        action: input.action,
        now: now.toISOString(),
        resource: input.resource,
      });
      if (!decision.allowed) {
        this.deny(decision.reason);
      }
      return this.principal(input, {
        role: 'platform_ops',
        authorizationSubject: `platform_ops:${input.userId}@${admin.updatedAt.getTime()}`,
        assignmentId: null,
        assignmentVersion: null,
        expiresAt: null,
      });
    }

    const assignments: readonly AssignmentRecord[] =
      await db.v1TournamentStaffAssignment.findMany({
        where: {
          tournamentId: input.resource.tournamentId,
          userId: input.userId,
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          tournamentId: true,
          role: true,
          fieldId: true,
          version: true,
          createdAt: true,
          expiresAt: true,
          revokedAt: true,
          fixtureScopes: { select: { teamMatchId: true } },
        },
      });

    if (
      input.expectedAssignmentVersion !== undefined &&
      !assignments.some((assignment) => assignment.version === input.expectedAssignmentVersion)
    ) {
      this.deny('STALE_ASSIGNMENT_VERSION');
    }

    let denialReason: TournamentStaffRuntimeDenialReason = 'ASSIGNMENT_REQUIRED';
    for (const assignment of assignments) {
      if (
        input.expectedAssignmentVersion !== undefined &&
        assignment.version !== input.expectedAssignmentVersion
      ) {
        continue;
      }
      const role = this.role(assignment.role);
      const decision = decideTournamentStaffAccess({
        role,
        action: input.action,
        now: now.toISOString(),
        resource: input.resource,
        assignment: {
          role,
          tournamentId: assignment.tournamentId,
          startsAt: assignment.createdAt.toISOString(),
          expiresAt: assignment.expiresAt?.toISOString() ?? null,
          revokedAt: assignment.revokedAt?.toISOString() ?? null,
          fixtureIds: assignment.fixtureScopes.map(scopeIdentifier),
          ...(assignment.fieldId === null ? {} : { fieldId: assignment.fieldId }),
        },
      });
      if (
        decision.allowed &&
        role === 'field_operator' &&
        input.resource.fixtureId !== undefined &&
        (await findOwnTeamFixtureIds(db, input.userId, [input.resource.fixtureId])).size > 0
      ) {
        // 필드 단위 배정이 자기 팀 경기까지 덮거나 배정 뒤 그 팀에 들어온 경우(MD-QA #193).
        denialReason = 'OWN_TEAM_FIXTURE';
        continue;
      }
      if (decision.allowed) {
        return this.principal(input, {
          role,
          authorizationSubject: `assignment:${assignment.id}@${assignment.version}`,
          assignmentId: assignment.id,
          assignmentVersion: assignment.version,
          expiresAt: assignment.expiresAt,
        });
      }
      denialReason = decision.reason;
    }
    this.deny(denialReason);
  }

  /**
   * Resolves which fixtures in a tournament a user can read in a single pass
   * (1 admin check + at most 1 assignment query + at most 1 own-team lookup),
   * avoiding per-fixture `assertAccess` N+1 queries on schedule listings.
   */
  async resolveReadableFixtureIds(input: {
    readonly userId: string;
    readonly tournamentId: string;
    readonly fixtures: readonly { readonly id: string; readonly fieldId?: string | null }[];
  }): Promise<ReadonlySet<string>> {
    if (input.fixtures.length === 0) return new Set();
    const now = this.now().toISOString();
    const admin = await this.prisma.v1AdminUser.findUnique({
      where: { userId: input.userId },
      select: {
        adminRole: true,
        status: true,
        revokedAt: true,
        updatedAt: true,
        user: { select: { accountStatus: true } },
      },
    });
    if (
      admin !== null &&
      admin.status === 'active' &&
      admin.revokedAt === null &&
      admin.user.accountStatus === 'active' &&
      (admin.adminRole === 'owner' || admin.adminRole === 'ops')
    ) {
      const allowedIds = new Set<string>();
      for (const fixture of input.fixtures) {
        const decision = decideTournamentStaffAccess({
          role: 'platform_ops',
          action: 'read',
          now,
          resource: {
            tournamentId: input.tournamentId,
            fixtureId: fixture.id,
            ...(fixture.fieldId == null ? {} : { fieldId: fixture.fieldId }),
          },
        });
        if (decision.allowed) allowedIds.add(fixture.id);
      }
      return allowedIds;
    }

    const assignments: readonly AssignmentRecord[] =
      await this.prisma.v1TournamentStaffAssignment.findMany({
        where: {
          tournamentId: input.tournamentId,
          userId: input.userId,
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          tournamentId: true,
          role: true,
          fieldId: true,
          version: true,
          createdAt: true,
          expiresAt: true,
          revokedAt: true,
          fixtureScopes: { select: { teamMatchId: true } },
        },
      });

    const allowedIds = new Set<string>();
    const fieldOperatorCandidateIds = new Set<string>();
    for (const assignment of assignments) {
      // Preserve assertAccess short-circuiting on invalid PLATFORM_OPS assignment rows.
      if (assignment.role === 'PLATFORM_OPS') break;
      const role = this.role(assignment.role);
      const assignmentInput = {
        role,
        tournamentId: assignment.tournamentId,
        startsAt: assignment.createdAt.toISOString(),
        expiresAt: assignment.expiresAt?.toISOString() ?? null,
        revokedAt: assignment.revokedAt?.toISOString() ?? null,
        fixtureIds: assignment.fixtureScopes.map(scopeIdentifier),
        ...(assignment.fieldId === null ? {} : { fieldId: assignment.fieldId }),
      };
      for (const fixture of input.fixtures) {
        if (allowedIds.has(fixture.id)) continue;
        const decision = decideTournamentStaffAccess({
          role,
          action: 'read',
          now,
          resource: {
            tournamentId: input.tournamentId,
            fixtureId: fixture.id,
            ...(fixture.fieldId == null ? {} : { fieldId: fixture.fieldId }),
          },
          assignment: assignmentInput,
        });
        if (!decision.allowed) continue;
        if (role === 'field_operator') {
          fieldOperatorCandidateIds.add(fixture.id);
        } else {
          allowedIds.add(fixture.id);
        }
      }
    }

    const uncheckedFieldOperatorIds = [...fieldOperatorCandidateIds].filter((id) => !allowedIds.has(id));
    if (uncheckedFieldOperatorIds.length > 0) {
      const ownTeamFixtureIds = await findOwnTeamFixtureIds(this.prisma, input.userId, uncheckedFieldOperatorIds);
      for (const id of uncheckedFieldOperatorIds) {
        if (!ownTeamFixtureIds.has(id)) allowedIds.add(id);
      }
    }

    return allowedIds;
  }

  private role(role: V1TournamentStaffRole): Extract<
    TournamentStaffRole,
    'field_operator' | 'support_readonly' | 'tournament_director'
  > {
    switch (role) {
      case 'FIELD_OPERATOR':
        return 'field_operator';
      case 'SUPPORT_READONLY':
        return 'support_readonly';
      case 'TOURNAMENT_DIRECTOR':
        return 'tournament_director';
      case 'PLATFORM_OPS':
        throw new ForbiddenException({
          code: 'STAFF_SCOPE_DENIED',
          message: 'Platform operations access requires an active admin grant',
          details: { reason: 'ASSIGNMENT_ROLE_MISMATCH' },
        });
    }
  }

  private principal(
    input: TournamentStaffAccessInput,
    authority: Pick<
      TournamentStaffPrincipal,
      'role' | 'authorizationSubject' | 'assignmentId' | 'assignmentVersion'
      | 'expiresAt'
    >,
  ): TournamentStaffPrincipal {
    return {
      userId: input.userId,
      role: authority.role,
      tournamentId: input.resource.tournamentId,
      fixtureId: input.resource.fixtureId ?? null,
      fieldOrCourtId: input.resource.fieldId ?? input.resource.courtId ?? null,
      authorizationSubject: authority.authorizationSubject,
      assignmentId: authority.assignmentId,
      assignmentVersion: authority.assignmentVersion,
      expiresAt: authority.expiresAt,
    };
  }

  private deny(reason: TournamentStaffRuntimeDenialReason): never {
    throw new ForbiddenException({
      code: 'STAFF_SCOPE_DENIED',
      message: 'Tournament staff scope is denied',
      details: { reason },
    });
  }
}
