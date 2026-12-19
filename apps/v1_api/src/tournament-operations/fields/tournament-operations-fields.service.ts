import { createHash } from 'node:crypto';
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma, V1TournamentField } from '@prisma/client';
import {
  OperationAuditWriterService,
  type OperationAuditCreateClient,
} from '../../common/audit/operation-audit-writer.service';
import type { JsonValue, OperationAuditActor } from '../../common/audit/operation-audit.contract';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsService } from '../../notifications/notifications.service';
import {
  captureFixtureScheduleAfter,
  captureFixtureScheduleBefore,
  notifyFixtureSchedule,
  type FixtureScheduleBefore,
  type FixtureScheduleChange,
} from '../../tournaments/fixture-schedule-notice';
import {
  TournamentStaffAccessService,
  type TournamentStaffPrincipal,
} from '../../tournaments/staff/tournament-staff-access.service';
import type {
  AssignTournamentFixtureFieldDto,
  CreateTournamentFieldDto,
  UpdateTournamentFieldDto,
} from './dto/tournament-operations-field.dto';
import { ALL_COMPETITION_KINDS, findTournamentOnSurface } from '../../tournaments/tournament-surface-lookup';
import { assertFixtureScheduleHasNoConflict, lockTournamentFixtureSchedule } from '../../tournaments/tournament-schedule-conflict';
import { fieldPlaceForMatch, lockCompetitionFieldMatches, normalizedFieldName, tournamentFieldPlace } from '../../places/competition-field-place';
import { PLACE_SELECT } from '../../places/place-select';
import { toPlaceColumns, toPlaceView, type PlaceView } from '../../places/place-snapshot';

export type TournamentOperationsFieldAuditContext = {
  readonly requestId: string;
  readonly sourceIp?: string | null;
};

export type TournamentFieldResult = {
  readonly id: string;
  readonly tournamentId: string;
  readonly scopeKey: string;
  readonly name: string;
  readonly sortOrder: number;
  readonly active: boolean;
  readonly version: number;
  readonly place: PlaceView;
};

export type TournamentFixtureFieldResult = {
  readonly fixtureId: string;
  readonly tournamentId: string;
  readonly fieldId: string | null;
};

/**
 * Field/court CRUD + fixture-field assignment (Task 18, this lane's owned
 * scope: apps/v1_api/src/tournament-operations/fields/**).
 *
 * Authorization pattern mirrors the sibling lanes already landed in this
 * worktree (tournament-operations/staff, tournament-operations/lineups):
 * call TournamentStaffAccessService.assertAccess() directly inside the
 * service rather than the declarative TournamentStaffGuard, so this module
 * only needs V1AuthGuard at the controller to establish the authenticated
 * actor.
 *
 * Field CRUD authorization note (contract row 168: "platform_ops;
 * tournament_director read" -- director explicitly excluded from mutation):
 * TOURNAMENT_STAFF_ACTIONS has no action where allowsRoleAction() separates
 * platform_ops from tournament_director (both return true for every action).
 * So field create/update calls assertAccess({action:'tournament_admin'})
 * first (this at least excludes field_operator/support_readonly, who are
 * denied 'tournament_admin'), then layers an explicit `principal.role ===
 * 'platform_ops'` check on top -- the exact reasoning TournamentStaffService
 * already documents for its own grant-authority nuances
 * (apps/v1_api/src/tournaments/staff/tournament-staff.service.ts,
 * assertGrantAuthority).
 *
 * Fixture-field assignment (PATCH/DELETE .../fixtures/:fixtureId/field) has
 * no such carve-out in the frozen contract or the plan -- it is a Task
 * 18-introduced write path (user decision 2). Sensible default: treat it as
 * an operational action available to the same principals as any other
 * 'tournament_admin' action (platform_ops + tournament_director), scoped to the
 * fixture's tournamentId. This does NOT require platform_ops-only, unlike
 * literal field CRUD, because assigning an existing field to a fixture is
 * day-of-tournament operations work, not field inventory management.
 *
 * create()/update()/assignFixtureField()/clearFixtureField() all re-derive
 * the acting principal with TournamentStaffAccessService.assertAccess() as
 * the *first* statement inside the write transaction, passing this
 * method's own `tx` through (Task 18 review findings #8 and P0-3) instead of
 * authorizing before `$transaction` opens (P0-3's specific complaint about
 * the pre-fix create()/update()) or re-running the check on a separate
 * connection from the root PrismaService (P0-3's complaint about the pre-fix
 * assignFixtureField()/clearFixtureField(), which authorized "as late as
 * possible" in the same async continuation but still via `this.prisma`, not
 * `tx` -- a revoke committing in the gap between that separate-connection
 * read and this transaction's own write was still an unordered race).
 * Passing `tx` closes both: `assertAccess()` now takes a `FOR SHARE` row
 * lock on the candidate admin/assignment row(s) as literally its first
 * statement (see that method's doc comment) BEFORE reading them, so a
 * concurrent revoke's `UPDATE` on that same row must wait for this
 * transaction to finish -- there is no longer a window where a write can
 * complete using authorization that a concurrent revoke already committed,
 * nor one where this recheck's own read races that revoke unordered.
 *
 * Both fixture-field writes use a fieldId predicate in the same transaction
 * (`where: {..., fieldId: before}`), rather than a blind update. This protects
 * overlapping server-side reads and writes: Postgres re-validates the UPDATE
 * predicate against the latest committed row and returns a 409 when the value
 * changed before the write. The existing API has no client expectedVersion
 * field, so a stale client request that starts after a prior commit remains
 * last-write-wins by contract.
 *
 * `Idempotency-Key` is enforced as real idempotency, not just an audit
 * correlation id (finding #9): every mutation locks a durable, per-actor
 * scope with `pg_advisory_xact_lock` (mirroring
 * apps/v1_api/src/game-operations/result-escalation-mutation.service.ts),
 * then looks up `V1IdempotencyRecord` (already migrated in
 * 20260729000100_v1_game_operations, no new migration needed here). A replay
 * with the same key and the same request-body hash returns the original,
 * already-committed response without re-applying the mutation; the same key
 * with a different body hash is rejected with 409
 * IDEMPOTENCY_PAYLOAD_CONFLICT instead of silently re-running.
 */
@Injectable()
export class TournamentOperationsFieldsService {
  private readonly logger = new Logger(TournamentOperationsFieldsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: TournamentStaffAccessService,
    private readonly auditWriter: OperationAuditWriterService,
    private readonly notifications: NotificationsService,
  ) {}

  /** Tells the teams on fixtures whose venue a field change moved, once the transaction has committed. */
  private announceVenueChange(tournamentId: string, notice: FixtureScheduleChange | null): void {
    if (notice === null) return;
    notifyFixtureSchedule({ prisma: this.prisma, notifications: this.notifications }, { competitionId: tournamentId, ...notice }, this.logger);
  }

  async list(
    userId: string,
    tournamentId: string,
  ): Promise<{ readonly items: readonly TournamentFieldResult[] }> {
    await this.access.assertAccess({ userId, action: 'read', resource: { tournamentId } });
    await this.assertTournamentExists(tournamentId);

    const fields = await this.prisma.v1TournamentField.findMany({
      where: { tournamentId },
      // `id` is the final tie-breaker so two fields sharing both sortOrder
      // and createdAt still resolve to one total, repeatable order instead
      // of whatever order Postgres happens to return them in (finding #16.2).
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    });
    return { items: fields.map((field) => this.serialize(field)) };
  }

  /** Explicit import is a mutation: list/read must never silently create catalogue entries. */
  async importFixturePlaces(actorUserId: string, tournamentId: string, audit: TournamentOperationsFieldAuditContext) {
    await this.assertTournamentExists(tournamentId);
    const action = 'tournament.field.import_places';
    const resourceType = 'TOURNAMENT_FIELD_IMPORT';
    const payloadHash = this.hashPayload({ tournamentId });
    return this.prisma.$transaction(async (tx) => {
      const principal = await this.authorizeFieldManagement(actorUserId, tournamentId, tx);
      await lockCompetitionFieldMatches(tx, tournamentId);
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`competition-field-names:${tournamentId}`}, 0))`;
      const replay = await this.consumeIdempotency<{ addedCount: number; existingCount: number; updatedCount: number }>(
        tx, actorUserId, action, resourceType, tournamentId, audit.requestId, payloadHash,
      );
      if (replay !== undefined) return replay;
      const rows = await tx.v1TeamMatch.findMany({ where: { tournamentId, deletedAt: null }, orderBy: { id: 'asc' }, select: { ...PLACE_SELECT, id: true, fieldId: true } });
      const existing = await tx.v1TournamentField.findMany({ where: { tournamentId } });
      const names = new Set(existing.map((field) => normalizedFieldName(field.name)));
      const places = new Map<string, { name: string; place: PlaceView | null; fingerprints: Set<string> }>();
      for (const row of rows) {
        const storedPlace = toPlaceView(row);
        if (!storedPlace) continue;
        const name = storedPlace.name.trim();
        const key = normalizedFieldName(name);
        if (!key || ['장소 미정', '미정', 'tbd'].includes(key)) continue;
        const place = tournamentFieldPlace({ name, placeSnapshot: { ...storedPlace } });
        const fingerprint = JSON.stringify({ ...place, name: key });
        const bucket = places.get(key) ?? { name, place: { ...place, name }, fingerprints: new Set<string>() };
        bucket.fingerprints.add(fingerprint);
        if (bucket.fingerprints.size > 1) bucket.place = null;
        places.set(key, bucket);
      }
      let addedCount = 0;
      let existingCount = 0;
      let updatedCount = 0;
      const fingerprint = (place: PlaceView) => JSON.stringify([
        place.address, place.latitude, place.longitude, place.provider, place.providerPlaceId,
      ]);
      for (const field of existing) {
        const candidates = rows.filter((row) => row.fieldId === field.id ||
          (row.placeName != null && normalizedFieldName(row.placeName) === normalizedFieldName(field.name)))
          .map(toPlaceView).filter((place): place is PlaceView => place !== null &&
            !['', '장소 미정', '미정', 'tbd'].includes(normalizedFieldName(place.name)))
          .map((place) => tournamentFieldPlace({ name: place.name, placeSnapshot: { ...place } }));
        if (candidates.length === 0) continue;
        const unique = new Map(candidates.map((place) => [fingerprint(place), place]));
        const next = unique.size === 1 ? { ...unique.values().next().value!, name: field.name } : null;
        const current = field.placeSnapshot == null ? null : tournamentFieldPlace(field);
        if (current === null && next === null || current !== null && next !== null && fingerprint(current) === fingerprint(next)) continue;
        const changed = await tx.v1TournamentField.updateMany({ where: { id: field.id, tournamentId, version: field.version }, data: {
          placeSnapshot: next === null ? Prisma.DbNull : next as unknown as Prisma.InputJsonValue,
          version: { increment: 1 },
        } });
        if (changed.count !== 1) throw new ConflictException({ code: 'STALE_FIELD_VERSION', message: '경기장 정보가 변경됐어요. 다시 시도해 주세요.' });
        updatedCount++;
        await this.writeAudit(tx, principal, audit, { action, targetType: 'TOURNAMENT_FIELD', targetId: field.id,
          tournamentId, fieldId: field.id, before: { version: field.version },
          after: { version: field.version + 1, source: 'fixture_places',
            placeFingerprint: createHash('sha256').update(JSON.stringify(next)).digest('hex') },
        });
      }
      for (const [key, bucket] of places) {
        if (names.has(key)) { existingCount++; continue; }
        const field = await tx.v1TournamentField.create({ data: {
          tournamentId, scopeKey: `place-${createHash('md5').update(key).digest('hex')}`, name: bucket.name,
          sortOrder: existing.length + addedCount,
          ...(bucket.place === null ? {} : { placeSnapshot: bucket.place as unknown as Prisma.InputJsonValue }),
        } });
        names.add(key);
        addedCount++;
        await this.writeAudit(tx, principal, audit, {
          action, targetType: 'TOURNAMENT_FIELD', targetId: field.id, tournamentId, fieldId: field.id,
          before: null, after: { name: field.name, source: 'fixture_places' },
        });
      }
      const catalogue = await tx.v1TournamentField.findMany({ where: { tournamentId }, orderBy: [{ active: 'desc' }, { sortOrder: 'asc' }, { id: 'asc' }] });
      for (const row of rows) {
        if (row.fieldId !== null) continue;
        const field = catalogue.find((entry) => row.placeName != null && normalizedFieldName(entry.name) === normalizedFieldName(row.placeName));
        if (!field) continue;
        const changed = await tx.v1TeamMatch.updateMany({ where: { id: row.id, tournamentId, deletedAt: null, fieldId: null }, data: { fieldId: field.id } });
        if (changed.count !== 1) throw new ConflictException({ code: 'FIXTURE_FIELD_ASSIGNMENT_CONFLICT', message: '경기장 배정이 변경됐어요. 다시 시도해 주세요.' });
        await this.writeAudit(tx, principal, audit, { action, targetType: 'TEAM_MATCH', targetId: row.id,
          tournamentId, teamMatchId: row.id, fieldId: field.id, before: { fieldId: null }, after: { fieldId: field.id } });
      }
      const result = { addedCount, existingCount, updatedCount };
      await this.recordIdempotency(tx, actorUserId, action, resourceType, tournamentId, audit.requestId, payloadHash, 200, result);
      return result;
    });
  }

  async create(
    actorUserId: string,
    tournamentId: string,
    dto: CreateTournamentFieldDto,
    audit: TournamentOperationsFieldAuditContext,
  ): Promise<TournamentFieldResult> {
    await this.assertTournamentExists(tournamentId);

    const action = 'tournament.field.create';
    const resourceType = 'TOURNAMENT_FIELD';
    // No field id exists yet before creation; scope the idempotency record to
    // the tournament instead, disambiguated by the payload hash below (a
    // reused key with a different scopeKey/name/sortOrder is a genuine
    // conflict, not a replay).
    const resourceId = tournamentId;
    const payloadHash = this.hashPayload({
      scopeKey: dto.scopeKey,
      name: dto.name,
      sortOrder: dto.sortOrder ?? 0,
    });

    return this.prisma.$transaction(async (tx) => {
      // Recheck as the first statement inside the transaction (P0-3): authorizing before
      // `$transaction` opened (the pre-fix behavior) left the entire transaction body -- including
      // the create() write below -- unprotected against a revoke committing after the check.
      const principal = await this.authorizeFieldManagement(actorUserId, tournamentId, tx);
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`competition-field-names:${tournamentId}`}, 0))`;
      const replay = await this.consumeIdempotency<TournamentFieldResult>(
        tx,
        actorUserId,
        action,
        resourceType,
        resourceId,
        audit.requestId,
        payloadHash,
      );
      if (replay !== undefined) {
        return replay;
      }

      // finding #76: 이름에는 DB unique 제약이 없다(scopeKey/id만 unique) -- 클라이언트
      // (staff-client.tsx)가 이제 같은 이름을 막지만, API를 직접 호출하는 경로나
      // 클라이언트가 오래된 목록을 들고 있는 경합 상황까지 막으려면 서버도 같은 규칙을
      // 다시 확인해야 한다. 이름이 중복되면 공개 일정의 `fieldId` 매칭(finding #57 fix)
      // 자체는 더 이상 잘못된 경기를 섞지 않지만, 운영자가 배정 드롭다운에서 어느 필드가
      // 어느 필드인지 구분할 수 없게 되는 문제는 여전하므로 생성 단계에서 막는다.
      // 대소문자만 다른 이름도 같은 이름으로 본다(case-insensitive). 앞뒤 공백은 트림해
      // 비교하고 **트림한 값을 그대로 저장한다** -- 비교 기준과 저장값이 다르면 공백 하나로
      // 이 가드를 우회할 수 있다(Copilot 리뷰 지적, PR #805).
      const trimmedName = dto.name.trim();
      if (!trimmedName) throw new UnprocessableEntityException({ code: 'FIELD_NAME_EMPTY', message: '경기장 이름을 입력해 주세요.' });
      const duplicate = await tx.v1TournamentField.findFirst({
        where: { tournamentId, name: { equals: trimmedName, mode: 'insensitive' } },
        select: { id: true },
      });
      if (duplicate !== null) {
        throw new ConflictException({
          code: 'FIELD_NAME_DUPLICATE',
          message: '이미 같은 이름의 경기장이 있어요.',
        });
      }

      let field: V1TournamentField;
      try {
        field = await tx.v1TournamentField.create({
          data: {
            tournamentId,
            scopeKey: dto.scopeKey,
            // **비교와 저장이 같은 값이어야 중복 가드가 성립한다.** 위에서 `trim()` 한 값으로
            // 중복을 찾아 놓고 원문을 저장하면, 앞뒤 공백이 섞인 이름이 통과해 저장된 뒤
            // 다음 요청이 그 공백 이름과 대조하지 못해 같은 이름이 두 번 만들어진다.
            name: trimmedName,
            sortOrder: dto.sortOrder ?? 0,
          },
        });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          throw new ConflictException({
            code: 'FIELD_SCOPE_KEY_DUPLICATE',
            message: '이미 사용 중인 필드 코드예요.',
          });
        }
        throw error;
      }

      await this.writeAudit(tx, principal, audit, {
        action,
        targetType: resourceType,
        targetId: field.id,
        tournamentId,
        fieldId: field.id,
        before: null,
        after: this.auditSnapshot(field),
      });

      const response = this.serialize(field);
      await this.recordIdempotency(
        tx,
        actorUserId,
        action,
        resourceType,
        resourceId,
        audit.requestId,
        payloadHash,
        201,
        response,
      );
      return response;
    });
  }

  async update(
    actorUserId: string,
    tournamentId: string,
    fieldId: string,
    dto: UpdateTournamentFieldDto,
    audit: TournamentOperationsFieldAuditContext,
  ): Promise<TournamentFieldResult> {
    // Reject a no-op patch instead of silently manufacturing a new version
    // and audit row for a request that changes nothing (finding #16.1).
    if (dto.name === undefined && dto.sortOrder === undefined && dto.active === undefined && dto.syncAssignedFixtures !== true) {
      throw new UnprocessableEntityException({
        code: 'FIELD_UPDATE_EMPTY',
        message: '변경할 값을 하나 이상 입력해주세요.',
      });
    }
    const nextName = dto.name?.trim();
    if (nextName === '') throw new UnprocessableEntityException({ code: 'FIELD_NAME_EMPTY', message: '경기장 이름을 입력해 주세요.' });
    if (dto.syncAssignedFixtures && nextName === undefined) throw new UnprocessableEntityException({
      code: 'FIELD_NAME_REQUIRED', message: '경기장 이름을 입력해 주세요.',
    });

    const action = 'tournament.field.update';
    const resourceType = 'TOURNAMENT_FIELD';
    const payloadHash = this.hashPayload({
      expectedVersion: dto.expectedVersion,
      name: dto.name ?? null,
      sortOrder: dto.sortOrder ?? null,
      active: dto.active ?? null,
      ...(dto.syncAssignedFixtures ? { syncAssignedFixtures: true } : {}),
    });

    const { response, notice } = await this.prisma.$transaction(async (tx) => {
      // Recheck as the first statement inside the transaction (P0-3) -- see create()'s comment.
      const principal = await this.authorizeFieldManagement(actorUserId, tournamentId, tx);
      if (dto.syncAssignedFixtures) await lockCompetitionFieldMatches(tx, tournamentId);
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`competition-field-names:${tournamentId}`}, 0))`;
      const replay = await this.consumeIdempotency<TournamentFieldResult>(
        tx,
        actorUserId,
        action,
        resourceType,
        fieldId,
        audit.requestId,
        payloadHash,
      );
      if (replay !== undefined) {
        return { response: replay, notice: null };
      }

      const before = await tx.v1TournamentField.findUnique({
        where: { tournamentId_id: { tournamentId, id: fieldId } },
      });
      if (before === null) {
        throw new NotFoundException({ code: 'FIELD_NOT_FOUND', message: '필드를 찾을 수 없어요.' });
      }
      if (nextName !== undefined && await tx.v1TournamentField.findFirst({ where: {
        tournamentId, id: { not: fieldId }, name: { equals: nextName, mode: 'insensitive' },
      }, select: { id: true } })) {
        throw new ConflictException({ code: 'FIELD_NAME_DUPLICATE', message: '이미 같은 이름의 경기장이 있어요.' });
      }

      const result = await tx.v1TournamentField.updateMany({
        where: { id: fieldId, tournamentId, version: dto.expectedVersion },
        data: {
          ...(nextName === undefined ? {} : { name: nextName }),
          ...(dto.sortOrder === undefined ? {} : { sortOrder: dto.sortOrder }),
          ...(dto.active === undefined ? {} : { active: dto.active }),
          version: { increment: 1 },
        },
      });
      if (result.count !== 1) {
        throw new ConflictException({
          code: 'STALE_FIELD_VERSION',
          message: '필드 정보가 이미 변경됐어요. 새로고침 후 다시 시도해주세요.',
        });
      }

      const after = await tx.v1TournamentField.findUnique({
        where: { tournamentId_id: { tournamentId, id: fieldId } },
      });
      if (after === null) {
        throw new ConflictException({
          code: 'FIELD_NOT_PERSISTED',
          message: '필드 정보를 다시 불러오지 못했어요.',
        });
      }

      let updatedFixtureCount = 0;
      let relabeledFixtureIds: string[] = [];
      let scheduleBefore: ReadonlyMap<string, FixtureScheduleBefore> = new Map();
      if (dto.syncAssignedFixtures && nextName !== undefined && nextName !== before.name) {
        relabeledFixtureIds = (await tx.v1TeamMatch.findMany({ where: { tournamentId, fieldId, deletedAt: null }, select: { id: true } })).map((row) => row.id);
        scheduleBefore = await captureFixtureScheduleBefore(tx, relabeledFixtureIds);
        // Correct only the label. Every game's address, coordinates, assignment and kickoff survive.
        const changed = await tx.v1TeamMatch.updateMany({
          where: { tournamentId, fieldId, deletedAt: null }, data: { placeName: nextName },
        });
        updatedFixtureCount = changed.count;
      }
      await this.writeAudit(tx, principal, audit, {
        action, targetType: resourceType, targetId: fieldId, tournamentId, fieldId,
        before: this.auditSnapshot(before),
        after: { ...this.auditSnapshot(after), ...(dto.syncAssignedFixtures ? { updatedFixtureCount } : {}) },
      });
      const response = this.serialize(after);
      await this.recordIdempotency(
        tx,
        actorUserId,
        action,
        resourceType,
        fieldId,
        audit.requestId,
        payloadHash,
        200,
        response,
      );
      return {
        response,
        notice: relabeledFixtureIds.length === 0 ? null : { before: scheduleBefore, after: await captureFixtureScheduleAfter(tx, relabeledFixtureIds) },
      };
    });
    this.announceVenueChange(tournamentId, notice);
    return response;
  }
  async assignFixtureField(
    actorUserId: string,
    tournamentId: string,
    fixtureId: string,
    dto: AssignTournamentFixtureFieldDto,
    audit: TournamentOperationsFieldAuditContext,
  ): Promise<TournamentFixtureFieldResult> {
    const action = 'tournament.fixture.field_assign';
    const resourceType = 'TOURNAMENT_FIXTURE_FIELD';
    const payloadHash = this.hashPayload({ fieldId: dto.fieldId });

    const { response, notice } = await this.prisma.$transaction(async (tx) => {
      // Recheck as the first statement inside the transaction, passing `tx` through (Task 18
      // review findings #8 and P0-3) -- see the class doc comment. A revoke that already
      // committed is visible to this recheck; a revoke racing this transaction is forced to wait
      // for it via the row lock `assertAccess()` now takes on `tx`, so it can never interleave
      // between this check and the fixture write below with an unordered outcome.
      const principal = await this.access.assertAccess(
        {
          userId: actorUserId,
          action: 'tournament_admin',
          resource: { tournamentId, fixtureId },
        },
        tx,
      );

      const replay = await this.consumeIdempotency<TournamentFixtureFieldResult>(
        tx,
        actorUserId,
        action,
        resourceType,
        fixtureId,
        audit.requestId,
        payloadHash,
      );
      if (replay !== undefined) {
        return { response: replay, notice: null };
      }

      const canonical = await tx.v1TeamMatch.findUnique({
        where: { id: fixtureId },
        select: {
          id: true, tournamentId: true, leagueId: true, fieldId: true, deletedAt: true, startAt: true, endAt: true, ...PLACE_SELECT,
          tournament: { select: { kind: true } },
          tournamentDetails: { select: { tournamentId: true, teamMatchId: true } },
          game: { select: { id: true, sourceType: true } },
        },
      });
      const canonicalOwned = canonical !== null
        && canonical.tournamentId === tournamentId
        && canonical.deletedAt === null
        && ((canonical.tournamentDetails !== null
          && canonical.leagueId === null
          && canonical.tournamentDetails.tournamentId === tournamentId
          && canonical.tournamentDetails.teamMatchId === fixtureId
          && (canonical.tournament?.kind === 'regular_tournament' || canonical.tournament?.kind === null))
          || (canonical.tournamentDetails === null
            && canonical.leagueId === tournamentId
            && canonical.tournament?.kind === 'regular_league'));
      if (canonicalOwned) {
        // 구장 배정은 일정 줄을 경기 잠금보다 먼저 잡는다(`lockTournamentFixtureSchedule` 설명). 대회 경기만 해당.
        if (canonical.tournamentDetails !== null) await lockTournamentFixtureSchedule(tx, tournamentId);
        await tx.$queryRaw`SELECT id FROM v1_games WHERE team_match_id = ${fixtureId} FOR UPDATE`;
        const locked = await tx.$queryRaw<Array<{ fieldId: string | null; deletedAt: Date | null }>>`SELECT field_id AS "fieldId", deleted_at AS "deletedAt" FROM v1_team_matches WHERE id = ${fixtureId} FOR UPDATE`;
        if (locked.length !== 1 || locked[0].deletedAt !== null) {
          throw new NotFoundException({ code: 'TOURNAMENT_FIXTURE_NOT_FOUND', message: '경기를 찾을 수 없어요.' });
        }
        if (canonical.game === null || canonical.game.sourceType !== 'TEAM_MATCH') {
          throw new ConflictException({ code: 'TOURNAMENT_MATCH_GAME_MISSING', message: '대회 경기의 정본 게임을 찾을 수 없어요.' });
        }
        await tx.$queryRaw`SELECT id FROM v1_tournament_fields WHERE id = ${dto.fieldId} AND tournament_id = ${tournamentId} FOR SHARE`;
        const field = await tx.v1TournamentField.findUnique({
          where: { tournamentId_id: { tournamentId, id: dto.fieldId } },
          select: { id: true, name: true, active: true, placeSnapshot: true },
        });
        if (field === null) throw new NotFoundException({ code: 'FIELD_NOT_FOUND', message: '필드를 찾을 수 없어요.' });
        const latest = await tx.v1TeamMatch.findUniqueOrThrow({ where: { id: fixtureId }, select: PLACE_SELECT });
        const currentPlace = toPlaceView(latest);
        const before = canonical.fieldId;
        const place = fieldPlaceForMatch(field, currentPlace);
        if (locked[0].fieldId !== before) {
          throw new ConflictException({ code: 'FIXTURE_FIELD_ASSIGNMENT_CONFLICT', message: '다른 요청이 먼저 경기장을 변경했어요. 새로고침 후 다시 시도해주세요.' });
        }
        if (before === dto.fieldId && JSON.stringify(toPlaceView(latest)) === JSON.stringify(place)) {
          const response: TournamentFixtureFieldResult = { fixtureId, tournamentId, fieldId: before };
          await this.recordIdempotency(tx, actorUserId, action, resourceType, fixtureId, audit.requestId, payloadHash, 200, response);
          return { response, notice: null };
        }
        // 대회 경기만(리그 경기는 이 검사의 대상이 아니다). 구장만 바꾸므로 팀 겹침은 보지 않는다.
        if (canonical.tournamentDetails !== null && canonical.startAt !== null && before !== dto.fieldId) {
          await assertFixtureScheduleHasNoConflict(tx, {
            tournamentId, teamMatchId: fixtureId, startAt: canonical.startAt, endAt: canonical.endAt, fieldId: dto.fieldId, registrationIds: [],
          });
        }
        const scheduleBefore = await captureFixtureScheduleBefore(tx, [fixtureId]);
        const cas = await tx.v1TeamMatch.updateMany({ where: { id: fixtureId, tournamentId, deletedAt: null, fieldId: before }, data: { fieldId: dto.fieldId, ...toPlaceColumns(place) } });
        if (cas.count !== 1) throw new ConflictException({ code: 'FIXTURE_FIELD_ASSIGNMENT_CONFLICT', message: '다른 요청이 먼저 경기장을 변경했어요. 새로고침 후 다시 시도해주세요.' });
        const response: TournamentFixtureFieldResult = { fixtureId, tournamentId, fieldId: dto.fieldId };
        await this.writeAudit(tx, principal, audit, {
          action, targetType: 'TEAM_MATCH', targetId: fixtureId, tournamentId, teamMatchId: fixtureId, fieldId: dto.fieldId,
          before: { fieldId: before, placeName: latest.placeName,
            placeFingerprint: createHash('sha256').update(JSON.stringify(currentPlace)).digest('hex') },
          after: { fieldId: dto.fieldId, placeName: place.name,
            placeFingerprint: createHash('sha256').update(JSON.stringify(place)).digest('hex') },
        });
        await this.recordIdempotency(tx, actorUserId, action, resourceType, fixtureId, audit.requestId, payloadHash, 200, response);
        return { response, notice: { before: scheduleBefore, after: await captureFixtureScheduleAfter(tx, [fixtureId]) } };
      }

      throw new NotFoundException({ code: 'TOURNAMENT_FIXTURE_NOT_FOUND', message: '경기를 찾을 수 없어요.' });
    });
    this.announceVenueChange(tournamentId, notice);
    return response;
  }

  async clearFixtureField(
    actorUserId: string,
    tournamentId: string,
    fixtureId: string,
    audit: TournamentOperationsFieldAuditContext,
  ): Promise<TournamentFixtureFieldResult> {
    const action = 'tournament.fixture.field_clear';
    const resourceType = 'TOURNAMENT_FIXTURE_FIELD';
    const payloadHash = this.hashPayload({ action });

    return this.prisma.$transaction(async (tx) => {
      // Same tx-bound recheck as assignFixtureField() -- see finding #8 / P0-3.
      const principal = await this.access.assertAccess(
        {
          userId: actorUserId,
          action: 'tournament_admin',
          resource: { tournamentId, fixtureId },
        },
        tx,
      );

      const replay = await this.consumeIdempotency<TournamentFixtureFieldResult>(
        tx,
        actorUserId,
        action,
        resourceType,
        fixtureId,
        audit.requestId,
        payloadHash,
      );
      if (replay !== undefined) {
        return replay;
      }

      const canonical = await tx.v1TeamMatch.findUnique({
        where: { id: fixtureId },
        select: {
          id: true, tournamentId: true, leagueId: true, fieldId: true, deletedAt: true,
          tournament: { select: { kind: true } },
          tournamentDetails: { select: { tournamentId: true, teamMatchId: true } },
          game: { select: { id: true, sourceType: true } },
        },
      });
      const canonicalOwned = canonical !== null
        && canonical.tournamentId === tournamentId
        && canonical.deletedAt === null
        && ((canonical.tournamentDetails !== null
          && canonical.leagueId === null
          && canonical.tournamentDetails.tournamentId === tournamentId
          && canonical.tournamentDetails.teamMatchId === fixtureId
          && (canonical.tournament?.kind === 'regular_tournament' || canonical.tournament?.kind === null))
          || (canonical.tournamentDetails === null
            && canonical.leagueId === tournamentId
            && canonical.tournament?.kind === 'regular_league'));
      if (canonicalOwned) {
        await tx.$queryRaw`SELECT id FROM v1_games WHERE team_match_id = ${fixtureId} FOR UPDATE`;
        const locked = await tx.$queryRaw<Array<{ fieldId: string | null; deletedAt: Date | null }>>`SELECT field_id AS "fieldId", deleted_at AS "deletedAt" FROM v1_team_matches WHERE id = ${fixtureId} FOR UPDATE`;
        if (locked.length !== 1 || locked[0].deletedAt !== null) {
          throw new NotFoundException({ code: 'TOURNAMENT_FIXTURE_NOT_FOUND', message: '경기를 찾을 수 없어요.' });
        }
        if (canonical.game === null || canonical.game.sourceType !== 'TEAM_MATCH') {
          throw new ConflictException({ code: 'TOURNAMENT_MATCH_GAME_MISSING', message: '대회 경기의 정본 게임을 찾을 수 없어요.' });
        }
        const before = canonical.fieldId;
        if (locked[0].fieldId !== before) {
          throw new ConflictException({ code: 'FIXTURE_FIELD_ASSIGNMENT_CONFLICT', message: '다른 요청이 먼저 경기장을 변경했어요. 새로고침 후 다시 시도해주세요.' });
        }
        const latest = await tx.v1TeamMatch.findUniqueOrThrow({ where: { id: fixtureId }, select: PLACE_SELECT });
        if (latest.placeName && !['', '장소 미정', '미정', 'tbd'].includes(normalizedFieldName(latest.placeName))) {
          throw new ConflictException({ code: 'FIELD_PLACE_LINK_REQUIRED', message: '장소가 설정된 경기는 경기장 연결을 유지해야 해요. 경기 설정에서 다른 경기장을 선택해 주세요.' });
        }
        if (before === null) {
          const response: TournamentFixtureFieldResult = { fixtureId, tournamentId, fieldId: null };
          await this.recordIdempotency(tx, actorUserId, action, resourceType, fixtureId, audit.requestId, payloadHash, 200, response);
          return response;
        }
        const cas = await tx.v1TeamMatch.updateMany({ where: { id: fixtureId, tournamentId, deletedAt: null, fieldId: before }, data: { fieldId: null } });
        if (cas.count !== 1) throw new ConflictException({ code: 'FIXTURE_FIELD_ASSIGNMENT_CONFLICT', message: '다른 요청이 먼저 경기장을 변경했어요. 새로고침 후 다시 시도해주세요.' });
        const response: TournamentFixtureFieldResult = { fixtureId, tournamentId, fieldId: null };
        await this.writeAudit(tx, principal, audit, {
          action, targetType: 'TEAM_MATCH', targetId: fixtureId, tournamentId, teamMatchId: fixtureId, fieldId: before,
          before: { fieldId: before }, after: { fieldId: null },
        });
        await this.recordIdempotency(tx, actorUserId, action, resourceType, fixtureId, audit.requestId, payloadHash, 200, response);
        return response;
      }

      throw new NotFoundException({ code: 'TOURNAMENT_FIXTURE_NOT_FOUND', message: '경기를 찾을 수 없어요.' });
    });
  }

  // ─── helpers ──────────────────────────────────────────────────────────────

  private async authorizeFieldManagement(
    actorUserId: string,
    tournamentId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<TournamentStaffPrincipal> {
    const principal = await this.access.assertAccess(
      {
        userId: actorUserId,
        action: 'tournament_admin',
        resource: { tournamentId },
      },
      tx,
    );
    if (principal.role !== 'platform_ops') {
      throw new ForbiddenException({
        code: 'FIELD_MANAGEMENT_DENIED',
        message: '필드 관리는 플랫폼 운영자만 할 수 있어요.',
        details: { reason: 'PLATFORM_OPS_REQUIRED' },
      });
    }
    return principal;
  }

  private async assertTournamentExists(tournamentId: string): Promise<void> {
    const tournament = await findTournamentOnSurface(this.prisma, ALL_COMPETITION_KINDS, {
      where: { id: tournamentId, deletedAt: null },
      select: { id: true },
    });
    if (tournament === null) {
      throw new NotFoundException({ code: 'TOURNAMENT_NOT_FOUND', message: '대회를 찾을 수 없어요.' });
    }
  }

  /**
   * Locks a durable, per-(actor, action, resource, key) scope for the
   * remainder of the current transaction and, if a non-expired record
   * already exists for it, returns the original committed response so the
   * caller can replay it instead of re-applying the mutation.
   *
   * The `pg_advisory_xact_lock` (not just the `findUnique` read) is what
   * makes this a durable, race-safe check rather than an application-level
   * TOCTOU: two concurrent requests carrying the same idempotency key
   * serialize on this lock, so the second one always observes whatever the
   * first one committed (or is about to commit) before deciding whether to
   * replay (finding #9).
   *
   * Throws 409 IDEMPOTENCY_PAYLOAD_CONFLICT if the same key is reused with a
   * different request body (`payloadHash` mismatch) instead of silently
   * treating it as a fresh mutation or a valid replay.
   *
   * Task 18 review P1-5: an EXPIRED row (`existing.expiresAt <= now`) makes
   * this method return `undefined` -- correctly telling the caller "proceed
   * as a fresh mutation" -- but the row itself is not deleted here. See
   * `recordIdempotency()`'s doc comment for why that made the expired key
   * permanently unusable before this fix.
   */
  private async consumeIdempotency<T>(
    tx: Prisma.TransactionClient,
    actorUserId: string,
    action: string,
    resourceType: string,
    resourceId: string,
    idempotencyKey: string,
    payloadHash: string,
  ): Promise<T | undefined> {
    const scope = JSON.stringify([actorUserId, action, resourceType, resourceId, idempotencyKey]);
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${scope}, 0))`;

    const existing = await tx.v1IdempotencyRecord.findUnique({
      where: {
        actorUserId_action_resourceType_resourceId_idempotencyKey: {
          actorUserId,
          action,
          resourceType,
          resourceId,
          idempotencyKey,
        },
      },
      select: { payloadHash: true, responseBody: true, expiresAt: true },
    });
    if (existing === null || existing.expiresAt <= new Date()) {
      return undefined;
    }
    if (existing.payloadHash !== payloadHash) {
      throw new ConflictException({
        code: 'IDEMPOTENCY_PAYLOAD_CONFLICT',
        message: '같은 Idempotency-Key가 다른 요청 내용과 함께 재사용됐어요.',
      });
    }
    return existing.responseBody as unknown as T;
  }

  /**
   * Task 18 review P1-5: this used to be a bare `create()`. `consumeIdempotency()` above treats an
   * EXPIRED row as "no existing record" and returns `undefined` so the mutation proceeds fresh --
   * but the expired row is still physically present, still satisfying the unique constraint on
   * `(actorUserId, action, resourceType, resourceId, idempotencyKey)`. A bare `create()` for that
   * same key then always fails with Postgres `P2002`, aborting the ENTIRE transaction (the mutation
   * that was just correctly applied gets rolled back too) -- so once a key's record expired, that
   * exact key became permanently unusable forever, not just for the one replay window.
   *
   * `upsert()` on the same unique key fixes this: a genuinely fresh key hits `create` exactly as
   * before; a key whose only existing row is expired hits `update`, overwriting the stale
   * response/hash/expiry with this mutation's fresh ones instead of colliding with them. The
   * `pg_advisory_xact_lock()` `consumeIdempotency()` already took on this exact scope (before
   * reading `existing`) still serializes this against any concurrent request racing the same key,
   * so this remains race-safe, not just single-request-safe.
   */
  private async recordIdempotency(
    tx: Prisma.TransactionClient,
    actorUserId: string,
    action: string,
    resourceType: string,
    resourceId: string,
    idempotencyKey: string,
    payloadHash: string,
    responseStatus: number,
    responseBody: unknown,
  ): Promise<void> {
    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1_000);
    const responseBodyJson = responseBody as unknown as Prisma.InputJsonValue;
    await tx.v1IdempotencyRecord.upsert({
      where: {
        actorUserId_action_resourceType_resourceId_idempotencyKey: {
          actorUserId,
          action,
          resourceType,
          resourceId,
          idempotencyKey,
        },
      },
      create: {
        actorUserId,
        action,
        resourceType,
        resourceId,
        idempotencyKey,
        payloadHash,
        responseStatus,
        responseBody: responseBodyJson,
        expiresAt,
      },
      update: {
        payloadHash,
        responseStatus,
        responseBody: responseBodyJson,
        expiresAt,
      },
    });
  }

  private hashPayload(payload: unknown): string {
    return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
  }

  private async writeAudit(
    tx: Prisma.TransactionClient,
    principal: TournamentStaffPrincipal,
    audit: TournamentOperationsFieldAuditContext,
    mutation: {
      readonly action: string;
      readonly targetType: string;
      readonly targetId: string;
      readonly tournamentId: string;
      readonly teamMatchId?: string | null;
      readonly fieldId?: string | null;
      readonly before: JsonValue;
      readonly after: JsonValue;
    },
  ): Promise<void> {
    const auditClient: OperationAuditCreateClient = {
      v1OperationAudit: {
        create: ({ data }) => tx.v1OperationAudit.create({ data, select: { id: true } }),
      },
    };
    await this.auditWriter.create(auditClient, {
      actor: this.auditActor(principal),
      requestId: audit.requestId,
      sourceIp: audit.sourceIp,
      action: mutation.action,
      targetType: mutation.targetType,
      targetId: mutation.targetId,
      occurredAt: new Date(),
      before: mutation.before,
      after: mutation.after,
      tournamentId: mutation.tournamentId,
      teamMatchId: mutation.teamMatchId ?? null,
      fieldId: mutation.fieldId ?? null,
    });
  }

  private auditActor(principal: TournamentStaffPrincipal): OperationAuditActor {
    return principal.role === 'platform_ops'
      ? { type: 'PLATFORM_OPS', id: principal.userId }
      : { type: 'TOURNAMENT_STAFF', id: principal.userId };
  }

  private auditSnapshot(field: V1TournamentField) {
    return {
      id: field.id,
      tournamentId: field.tournamentId,
      scopeKey: field.scopeKey,
      name: field.name,
      sortOrder: field.sortOrder,
      active: field.active,
      version: field.version,
    } as const;
  }

  private serialize(field: V1TournamentField): TournamentFieldResult {
    return {
      id: field.id,
      tournamentId: field.tournamentId,
      scopeKey: field.scopeKey,
      name: field.name,
      sortOrder: field.sortOrder,
      active: field.active,
      version: field.version,
      place: tournamentFieldPlace(field),
    };
  }
}
