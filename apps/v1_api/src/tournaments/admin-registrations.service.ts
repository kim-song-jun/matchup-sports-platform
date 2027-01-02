import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, V1CompetitionKind, V1TournamentPayment, V1TournamentRegistration } from '@prisma/client';
import { AdminContextService } from '../common/admin-context.service';
import { competitionNounFor, NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { V1AuthUser } from '../auth/v1-auth-user';
import {
  AdminAddTeamsDto,
  AdminBulkConfirmPaymentDto,
  AdminCancelRegistrationDto,
  AdminConfirmPaymentDto,
  AdminConfirmRegistrationDto,
  AdminGlobalRegistrationListQueryDto,
  AdminRegistrationListQueryDto,
  AdminRosterLockDto,
} from './dto/admin-registration.dto';
import {
  findLeagueAdmissionBlocker,
  leagueAdmissionBlockerCode,
  leagueAdmissionBlockerMessage,
} from '../league-matches/league-team-admission';
import { addTeamsByAdmin } from './admin-team-add';
import { assertTeamGenderEligible } from './team-gender-eligibility';
import { CAPACITY_HOLD_STATUSES, capacityLimitOf, countCapacityReservations, isCapacityFull } from './registration-capacity';
import { ALL_COMPETITION_KINDS, findTournamentOnSurface, LEAGUE_KINDS } from './tournament-surface-lookup';
import { TournamentSlotService } from './slots/tournament-slot.service';
import { readRosterAutoConfirmedAt } from './registration-auto-confirm';
import { competitionTeamTargets, enqueueRosterResync } from '../games/roster/roster-resync-events';

/** 어드민이 취소 처리할 수 있는 신청 상태 목록. */
const ADMIN_CANCELLABLE_STATUSES: V1TournamentRegistration['status'][] = [
  'cancel_requested',
  'awaiting_payment',
  'payment_checking',
  'paid',
  'confirmed',
  'waitlisted',
];

/**
 * 확정/대기 처리 가능 상태 목록. `waitlisted`가 포함돼야 대기 승격(자리가 나서 대기 팀을
 * confirmed로 올리는 것)이 가능하다 — 감사 finding(reg-confirm-reapply-state-machine #1):
 * 이 배열에 waitlisted가 빠져 있어 대기 팀은 취소 후 재신청 말고는 확정될 방법이 없었다.
 */
const ADMIN_CONFIRMABLE_STATUSES: V1TournamentRegistration['status'][] = [
  'payment_checking',
  'paid',
  'waitlisted',
];

/** 통합 신청·입금 심사함 기본 대기 상태 4종 (대회·정규 리그 전체 대상). */
const ACTIONABLE_REGISTRATION_STATUSES: V1TournamentRegistration['status'][] = [
  'awaiting_payment',
  'payment_checking',
  'paid',
  'cancel_requested',
];

@Injectable()
export class AdminRegistrationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly adminContext: AdminContextService,
    private readonly notifications: NotificationsService,
    private readonly slots: TournamentSlotService,
  ) {}

  async pendingCount(user: V1AuthUser) {
    await this.adminContext.getActiveAdmin(user.id);
    const count = await this.prisma.v1TournamentRegistration.count({
      where: {
        tournament: { deletedAt: null },
        status: { in: ACTIONABLE_REGISTRATION_STATUSES },
      },
    });
    return { count };
  }

  async listGlobal(user: V1AuthUser, query: AdminGlobalRegistrationListQueryDto) {
    await this.adminContext.getActiveAdmin(user.id);
    const limit = Math.min(Math.max(query.limit ?? 30, 1), 100);
    const trimmedQ = query.q?.trim() ?? '';
    const contains = trimmedQ ? { contains: trimmedQ, mode: 'insensitive' as const } : null;

    const tournamentWhere: Prisma.V1TournamentWhereInput = {
      deletedAt: null,
      ...(query.kind === 'league'
        ? { kind: V1CompetitionKind.regular_league }
        : query.kind === 'tournament'
          ? { OR: [{ kind: V1CompetitionKind.regular_tournament }, { kind: null }] }
          : {}),
    };

    const baseWhere: Prisma.V1TournamentRegistrationWhereInput = {
      tournament: tournamentWhere,
      ...(query.tournamentId ? { tournamentId: query.tournamentId } : {}),
      ...(contains
        ? {
            OR: [
              { team: { name: contains } },
              { depositorName: contains },
              { tournament: { title: contains } },
            ],
          }
        : {}),
    };

    const statusWhere: Prisma.V1TournamentRegistrationWhereInput = query.status
      ? { status: query.status }
      : query.scope === 'all'
        ? { status: { not: 'draft' } }
        : { status: { in: ACTIONABLE_REGISTRATION_STATUSES } };

    const [rows, statusGroups] = await Promise.all([
      this.prisma.v1TournamentRegistration.findMany({
        where: { ...baseWhere, ...statusWhere },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit + 1,
        ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
        include: {
          payment: true,
          team: { select: { name: true } },
          tournament: {
            select: {
              id: true,
              title: true,
              kind: true,
              status: true,
              entryFee: true,
              teamCount: true,
              maxTeams: true,
              minPlayers: true,
              rosterDeadlineAt: true,
            },
          },
          _count: { select: { players: { where: { removedAt: null } } } },
        },
      }),
      this.prisma.v1TournamentRegistration.groupBy({
        by: ['status'],
        where: { ...baseWhere, status: { not: 'draft' } },
        _count: { _all: true },
      }),
    ]);

    const hasNext = rows.length > limit;
    const pageItems = hasNext ? rows.slice(0, limit) : rows;

    const pageTournamentIds = Array.from(new Set(pageItems.map((row) => row.tournamentId)));
    const capacityGroups =
      pageTournamentIds.length > 0
        ? await this.prisma.v1TournamentRegistration.groupBy({
            by: ['tournamentId', 'status'],
            where: {
              tournamentId: { in: pageTournamentIds },
              status: { in: [...CAPACITY_HOLD_STATUSES] },
            },
            _count: { _all: true },
          })
        : [];
    const confirmedCountByTournament = new Map<string, number>();
    const reservedCountByTournament = new Map<string, number>();
    for (const group of capacityGroups) {
      const prevReserved = reservedCountByTournament.get(group.tournamentId) ?? 0;
      reservedCountByTournament.set(group.tournamentId, prevReserved + group._count._all);
      if (group.status === 'confirmed') {
        confirmedCountByTournament.set(group.tournamentId, group._count._all);
      }
    }

    const countOf = (st: V1TournamentRegistration['status']) =>
      statusGroups.find((g) => g.status === st)?._count._all ?? 0;
    const awaitingPayment = countOf('awaiting_payment');
    const paymentChecking = countOf('payment_checking');
    const paid = countOf('paid');
    const cancelRequested = countOf('cancel_requested');
    const confirmed = countOf('confirmed');
    const waitlisted = countOf('waitlisted');
    const total = statusGroups.reduce((sum, group) => sum + group._count._all, 0);

    return {
      items: pageItems.map((row) => {
        const isLeague = row.tournament.kind === V1CompetitionKind.regular_league;
        return {
          ...this.serialize(row, row.payment ?? null, row._count.players),
          teamName: row.team?.name ?? null,
          tournamentTitle: row.tournament.title,
          tournamentStatus: row.tournament.status,
          competitionKind: isLeague ? ('league' as const) : ('tournament' as const),
          tournamentEntryFee: row.tournament.entryFee ?? 0,
          tournamentTeamCount: capacityLimitOf(row.tournament),
          tournamentConfirmedCount: confirmedCountByTournament.get(row.tournamentId) ?? 0,
          tournamentReservedCount: reservedCountByTournament.get(row.tournamentId) ?? 0,
          tournamentMinPlayers: row.tournament.minPlayers ?? null,
          tournamentRosterDeadlineAt: row.tournament.rosterDeadlineAt?.toISOString() ?? null,
        };
      }),
      summary: {
        total,
        actionableTotal: awaitingPayment + paymentChecking + paid + cancelRequested,
        awaitingPayment,
        paymentChecking,
        paid,
        cancelRequested,
        confirmed,
        waitlisted,
      },
      pageInfo: {
        nextCursor: hasNext ? (pageItems.at(-1)?.id ?? null) : null,
        hasNext,
      },
    };
  }

  async list(user: V1AuthUser, tournamentId: string, query: AdminRegistrationListQueryDto) {
    await this.adminContext.getTournamentAdmin(user.id, { tournamentId });
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 200);

    // 대회 존재 여부 간단 확인 (deleted 포함 어드민은 볼 수 있어야 함).
    const tournament = await findTournamentOnSurface(this.prisma, ALL_COMPETITION_KINDS, { where: { id: tournamentId } });
    if (!tournament) {
      throw new NotFoundException({ code: 'TOURNAMENT_NOT_FOUND', message: '대회를 찾을 수 없어요.' });
    }

    const where: Prisma.V1TournamentRegistrationWhereInput = {
      tournamentId,
      ...(query.status ? { status: query.status } : {}),
    };

    const rows = await this.prisma.v1TournamentRegistration.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      include: {
        payment: true,
        team: { select: { name: true } },
        _count: { select: { players: { where: { removedAt: null } } } },
      },
    });

    const hasNext = rows.length > limit;
    const pageItems = hasNext ? rows.slice(0, limit) : rows;

    // **자동 확정 명단인지 알려 준다.** 시즌 시작까지 명단을 안 낸 팀은 잡이 현재 멤버로
    // 명단을 만드는데(`rosterAutoConfirmedAt`), 그 값이 어떤 응답에도 없어서 운영자는
    // 눈앞의 명단이 팀이 낸 것인지 시스템이 만든 것인지 구분할 수 없었다 — 자동 확정
    // 명단은 "팀이 검토한 적 없는 명단" 이라 운영 판단이 달라진다.
    //
    // **리그일 때만 묻는다.** 자동 확정 잡은 리그 전용이라 대회 신청에는 이 값이 절대
    // 없는데, 그때도 raw 쿼리를 돌리면 목록을 열 때마다 헛도는 왕복이 하나씩 붙는다.
    // 종류는 위에서 이미 읽었다 — 새로 조회하지 않는다.
    const autoConfirmedAt =
      tournament.kind === V1CompetitionKind.regular_league
        ? await readRosterAutoConfirmedAt(
            this.prisma,
            pageItems.map((row) => row.id),
          )
        : new Map<string, string>();

    return {
      items: pageItems.map((row) => ({
        ...this.serialize(row, row.payment ?? null, row._count.players),
        teamName: row.team?.name ?? null,
        // 자동 확정이 아니면 `null` — 맵에 없는 것이 곧 "팀이 직접 낸 명단" 이다.
        rosterAutoConfirmedAt: autoConfirmedAt.get(row.id) ?? null,
      })),
      pageInfo: {
        nextCursor: hasNext ? (pageItems.at(-1)?.id ?? null) : null,
        hasNext,
      },
    };
  }

  /**
   * 신청 없이 팀을 확정 상태로 넣는다. 팀 동의 없이 참가시키는 동작이라 대회 운영자(director)가 아닌
   * 플랫폼 owner·ops 만 할 수 있다.
   */
  async addTeams(user: V1AuthUser, tournamentId: string, dto: AdminAddTeamsDto) {
    const admin = await this.adminContext.getMutationAdmin(user.id);
    return this.prisma.$transaction(async (tx) => {
      const result = await addTeamsByAdmin(tx, {
        tournamentId,
        teamIds: dto.teamIds,
        sourceTournamentId: dto.sourceTournamentId,
        adminUserId: admin.id,
      });
      for (const team of result.added) {
        await this.adminContext.logAdminAction(
          admin,
          {
            action: 'registration.admin_add',
            targetType: 'tournament_registration',
            targetId: team.registrationId,
            afterJson: {
              status: 'confirmed',
              teamId: team.teamId,
              rosterSource: team.rosterSource,
              playerCount: team.playerCount,
              sourceTournamentId: dto.sourceTournamentId ?? null,
            },
            toStatus: 'confirmed',
          },
          tx,
        );
      }
      return result;
    }, { timeout: 60_000 });
  }

  async confirmPaymentsBulk(user: V1AuthUser, dto: AdminBulkConfirmPaymentDto) {
    await this.adminContext.getMutationAdmin(user.id);
    const uniqueIds = Array.from(new Set(dto.registrationIds));
    if (uniqueIds.length === 0) {
      return { confirmedIds: [] as string[], failed: [] as Array<{ registrationId: string; code: string; message: string }> };
    }

    const { confirmedIds, failed, notifyTargets } = await this.prisma.$transaction(async (tx) => {
      // 1) 대상 신청이 속한 대회 id를 읽어 정렬된 순서로 잠가 교착을 방지한다.
      const preliminary = await tx.v1TournamentRegistration.findMany({
        where: { id: { in: uniqueIds } },
        select: { id: true, tournamentId: true },
      });
      const sortedTournamentIds = Array.from(new Set(preliminary.map((row) => row.tournamentId))).sort();
      if (sortedTournamentIds.length > 0) {
        await tx.$queryRaw`
          SELECT id
          FROM "v1_tournaments"
          WHERE id = ANY(${sortedTournamentIds}::text[])
          ORDER BY id ASC
          FOR UPDATE
        `;
      }

      // 잠금 획득 후 트랜잭션 안에서 운영자 권한을 재검증한다(단건 confirmPayment와 동일 계약).
      const txAdmin = await this.adminContext.getMutationAdmin(user.id, tx);

      // 2) 잠금 획득 후 신청·결제·대회 상태를 일괄 재조회해 부분 성공·실패를 안전하게 판정한다.
      const lockedRows = await tx.v1TournamentRegistration.findMany({
        where: { id: { in: uniqueIds } },
        include: {
          payment: true,
          tournament: { select: { title: true, kind: true } },
        },
      });
      const byId = new Map(lockedRows.map((row) => [row.id, row]));

      const eligible: typeof lockedRows = [];
      const failedItems: Array<{ registrationId: string; code: string; message: string }> = [];

      for (const id of uniqueIds) {
        const current = byId.get(id);
        if (!current) {
          failedItems.push({ registrationId: id, code: 'REGISTRATION_NOT_FOUND', message: '신청 내역을 찾을 수 없어요.' });
          continue;
        }
        if (current.status !== 'awaiting_payment') {
          failedItems.push({ registrationId: id, code: 'REGISTRATION_STATUS_INVALID', message: '현재 상태에서는 입금 확인을 할 수 없어요.' });
          continue;
        }
        if (!current.payment) {
          failedItems.push({ registrationId: id, code: 'PAYMENT_NOT_FOUND', message: '결제 정보를 찾을 수 없어요.' });
          continue;
        }
        if (current.payment.status !== 'ready') {
          failedItems.push({ registrationId: id, code: 'PAYMENT_STATUS_INVALID', message: '이미 처리된 결제예요.' });
          continue;
        }
        eligible.push(current);
      }

      if (eligible.length === 0) {
        return { confirmedIds: [] as string[], failed: failedItems, notifyTargets: [] as typeof lockedRows };
      }

      const eligibleIds = eligible.map((row) => row.id);
      const now = new Date();
      const note = dto.note ?? null;

      // requestCancel 등 대회 락을 잡지 않는 동시 변경과의 split-brain 방지를 위해
      // 실제 전이된 id 만 RETURNING 으로 돌려받아 그 집합에만 결제·감사·알림을 기록한다.
      const transitioned = await tx.$queryRaw<Array<{ id: string }>>`
        UPDATE "v1_tournament_registrations"
        SET status = 'payment_checking'::"V1TournamentRegistrationStatus",
            updated_at = ${now}
        WHERE id = ANY(${eligibleIds}::text[])
          AND status = 'awaiting_payment'::"V1TournamentRegistrationStatus"
        RETURNING id
      `;
      const transitionedSet = new Set(transitioned.map((row) => row.id));
      const transitionedRows = eligible.filter((row) => transitionedSet.has(row.id));
      for (const row of eligible) {
        if (!transitionedSet.has(row.id)) {
          failedItems.push({
            registrationId: row.id,
            code: 'REGISTRATION_STATUS_INVALID',
            message: '현재 상태에서는 입금 확인을 할 수 없어요.',
          });
        }
      }

      if (transitionedRows.length === 0) {
        return { confirmedIds: [] as string[], failed: failedItems, notifyTargets: [] as typeof lockedRows };
      }

      const transitionedIds = transitionedRows.map((row) => row.id);
      const paymentResult = await tx.v1TournamentPayment.updateMany({
        where: { registrationId: { in: transitionedIds }, status: 'ready' },
        data: { status: 'paid', paidAt: now, confirmedByAdminUserId: txAdmin.id },
      });
      if (paymentResult.count !== transitionedIds.length) {
        throw new ConflictException({
          code: 'PAYMENT_STATUS_INVALID',
          message: '결제 상태가 동시에 변경되었어요. 다시 시도해 주세요.',
        });
      }

      await tx.v1AdminActionLog.createMany({
        data: transitionedRows.map((row) => ({
          adminUserId: txAdmin.id,
          action: 'registration.confirm_payment',
          targetType: 'tournament_registration',
          targetId: row.id,
          reason: note,
          beforeJson: { registrationStatus: row.status, paymentStatus: row.payment!.status },
          afterJson: { registrationStatus: 'payment_checking', paymentStatus: 'paid' },
        })),
      });
      await tx.v1StatusChangeLog.createMany({
        data: transitionedRows.map((row) => ({
          targetType: 'tournament_registration',
          targetId: row.id,
          fromStatus: row.status,
          toStatus: 'payment_checking',
          actorType: 'admin' as const,
          actorUserId: txAdmin.userId,
          adminUserId: txAdmin.id,
          reason: note,
        })),
      });

      return { confirmedIds: transitionedIds, failed: failedItems, notifyTargets: transitionedRows };
    });

    for (const row of notifyTargets) {
      void this.notifications.emitNotification(
        row.appliedByUserId,
        'tournament_payment_confirmed',
        row.tournamentId,
        `"${row.tournament.title}" ${competitionNounFor(row.tournament.kind)} 운영진 확정을 기다려 주세요.`,
        { competitionKind: row.tournament.kind },
      );
    }

    return { confirmedIds, failed };
  }

  async confirmPayment(user: V1AuthUser, registrationId: string, dto: AdminConfirmPaymentDto) {
    await this.adminContext.getTournamentMutationAdmin(user.id, { registrationId });
    const registration = await this.loadRegistration(registrationId);

    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "v1_tournaments" WHERE id = ${registration.tournamentId} FOR UPDATE`;
      const admin = await this.adminContext.getTournamentMutationAdmin(user.id, { registrationId }, tx);
      const current = await tx.v1TournamentRegistration.findUnique({
        where: { id: registrationId, tournamentId: registration.tournamentId },
      });
      if (!current || current.status !== 'awaiting_payment') {
        throw new ConflictException({ code: 'REGISTRATION_STATUS_INVALID', message: '현재 상태에서는 입금 확인을 할 수 없어요.' });
      }
      const payment = await tx.v1TournamentPayment.findUnique({ where: { registrationId } });
      if (!payment) {
        throw new ConflictException({ code: 'PAYMENT_NOT_FOUND', message: '결제 정보를 찾을 수 없어요.' });
      }
      if (payment.status !== 'ready') {
        throw new ConflictException({ code: 'PAYMENT_STATUS_INVALID', message: '이미 처리된 결제예요.' });
      }
      // 취소는 정원을 반환하므로 잠금 전의 awaiting_payment를 복원하면 안 된다.
      // 등록 → 결제 순서로 잠그고 CAS하여, 재조회 직후의 최종 취소도 덮어쓰지 않는다.
      const updatedRegistration = await tx.v1TournamentRegistration.update({
        where: { id: registrationId, status: 'awaiting_payment', updatedAt: current.updatedAt },
        data: { status: 'payment_checking' },
      }).catch((error: unknown) => {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
          throw new ConflictException({ code: 'REGISTRATION_STATUS_INVALID', message: '현재 상태에서는 입금 확인을 할 수 없어요.' });
        }
        throw error;
      });
      const updatedPayment = await tx.v1TournamentPayment.update({
        where: { registrationId, status: 'ready', updatedAt: payment.updatedAt },
        data: {
          status: 'paid',
          paidAt: new Date(),
          confirmedByAdminUserId: admin.id,
        },
      }).catch((error: unknown) => {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
          throw new ConflictException({ code: 'PAYMENT_STATUS_INVALID', message: '이미 처리된 결제예요.' });
        }
        throw error;
      });
      await this.adminContext.logAdminAction(
        admin,
        {
          action: 'registration.confirm_payment',
          targetType: 'tournament_registration',
          targetId: registrationId,
          reason: dto.note ?? null,
          beforeJson: { registrationStatus: current.status, paymentStatus: payment.status },
          afterJson: { registrationStatus: 'payment_checking', paymentStatus: 'paid' },
          fromStatus: current.status,
          toStatus: 'payment_checking',
        },
        tx,
      );
      return { updatedRegistration, updatedPayment };
    });

    // 알림: 신청자에게 입금 확인 안내 (fire-and-forget — 트랜잭션 실패와 무관)
    void this.notifications.emitNotification(
      registration.appliedByUserId,
      'tournament_payment_confirmed',
      registration.tournamentId,
      `"${registration.tournament.title}" ${competitionNounFor(registration.tournament.kind)} 운영진 확정을 기다려 주세요.`,
      { competitionKind: registration.tournament.kind },
    );

    const playerCount = await this.countPlayers(registrationId);
    return this.serialize(result.updatedRegistration, result.updatedPayment, playerCount);
  }

  async confirm(user: V1AuthUser, registrationId: string, dto: AdminConfirmRegistrationDto) {
    await this.adminContext.getTournamentMutationAdmin(user.id, { registrationId });
    const registration = await this.loadRegistration(registrationId);

    // 멱등: 이미 목표 상태이면 alreadyProcessed 반환.
    const targetStatus = dto.decision === 'confirm' ? 'confirmed' : 'waitlisted';
    if (registration.status === targetStatus) {
      const payment = await this.prisma.v1TournamentPayment.findUnique({ where: { registrationId } });
      const playerCount = await this.countPlayers(registrationId);
      return { alreadyProcessed: true, ...this.serialize(registration, payment ?? null, playerCount) };
    }

    if (!ADMIN_CONFIRMABLE_STATUSES.includes(registration.status)) {
      throw new ConflictException({
        code: 'REGISTRATION_STATUS_INVALID',
        message: '현재 상태에서는 확정·대기 처리를 할 수 없어요.',
      });
    }

    const result = await this.prisma.$transaction(async (tx) => {
      // 확정·대기 승격도 제출/직접 추가와 같은 행을 먼저 잠가 마지막 자리를 직렬화한다.
      await tx.$queryRaw`SELECT id FROM "v1_tournaments" WHERE id = ${registration.tournamentId} FOR UPDATE`;
      const admin = await this.adminContext.getTournamentMutationAdmin(user.id, { registrationId }, tx);
      const current = await tx.v1TournamentRegistration.findUnique({
        where: { id: registrationId, tournamentId: registration.tournamentId },
      });
      if (!current) {
        throw new ConflictException({ code: 'REGISTRATION_STATUS_INVALID', message: '현재 상태에서는 확정·대기 처리를 할 수 없어요.' });
      }
      if (current.status === targetStatus) return { updated: current, alreadyProcessed: true };
      if (!ADMIN_CONFIRMABLE_STATUSES.includes(current.status)) {
        throw new ConflictException({ code: 'REGISTRATION_STATUS_INVALID', message: '현재 상태에서는 확정·대기 처리를 할 수 없어요.' });
      }
      const tournament = await findTournamentOnSurface(tx, ALL_COMPETITION_KINDS, {
        where: { id: current.tournamentId, deletedAt: null },
        select: { teamCount: true, maxTeams: true, kind: true, genderCategory: true, status: true },
      });
      if (!tournament || tournament.status === 'completed' || tournament.status === 'cancelled') {
        throw new ConflictException({ code: 'TOURNAMENT_REGISTRATION_CLOSED', message: '종료·취소된 대회에서는 참가 확정·대기 처리를 할 수 없어요.' });
      }
      if (dto.decision === 'confirm') {
        const reservedCount =
          tournament === null || capacityLimitOf(tournament) === null
            ? 0
            // 자신의 payment_checking/paid 예약은 추가 자리가 아니다. 대기에서 확정할 때만 한 자리가 늘어난다.
            : await countCapacityReservations(tx, current.tournamentId, registrationId);
        if (tournament && isCapacityFull(tournament, reservedCount)) {
          throw new ConflictException({
            code: 'TOURNAMENT_CAPACITY_FULL',
            message: '정원이 모두 찼어요. 더 확정할 수 없어요.',
          });
        }
        // 신청 뒤 팀 성별 설정이 바뀌었을 수 있다. 리그는 아래 `findLeagueAdmissionBlocker` 가 같은 판정을 한다.
        if (tournament && tournament.kind !== V1CompetitionKind.regular_league) {
          await assertTeamGenderEligible(tx, {
            teamId: current.teamId,
            genderCategory: tournament.genderCategory,
            noun: competitionNounFor(tournament.kind),
            verb: '참가',
          });
        }
      }

      // 리그 확정은 **리그 축 로스터도 만든다** (D7, contract 전까지 역방향 dual-write).
      //
      // 리그 순위·대진·승강은 전부 `V1LeagueTeam` 을 읽는다 — 통합 축 등록만 `confirmed` 로
      // 두면 운영자 화면엔 "확정" 이 뜨는데 **그 팀은 순위표에도 대진 생성 대상에도 없다.**
      // 에러가 아니라 조용한 누락이라 대진을 짜고 나서야 드러난다.
      //
      // 판정은 `findLeagueAdmissionBlocker` 를 지난다 — 어드민 `addTeam` 과 같은 함수다.
      // 신청 시점에 통과했어도 확정까지 사이에 팀이 해체되거나 형제 티어에 들어갈 수
      // 있으므로 **여기서 다시** 본다.
      if (dto.decision === 'confirm') {
        const leagueMirror = await findTournamentOnSurface(tx, LEAGUE_KINDS, {
          where: { id: current.tournamentId },
          select: { id: true },
        });
        if (leagueMirror !== null) {
          const blocker = await findLeagueAdmissionBlocker(tx, {
            leagueId: current.tournamentId,
            teamId: current.teamId,
          });
          // 이미 로스터에 있으면 통과시킨다 — 백필로 들어온 팀이나 어드민이 손으로 넣은
          // 팀의 신청을 확정하는 것은 정상이고, 그때 막으면 확정 자체가 불가능해진다.
          if (blocker !== null && blocker.kind !== 'ALREADY_IN_LEAGUE') {
            throw new ConflictException({
              code: leagueAdmissionBlockerCode(blocker),
              message: leagueAdmissionBlockerMessage(blocker),
            });
          }
          // BE-5 drop: 예전엔 확정과 함께 레거시 로스터 행을 만들었다. 이제 로스터 =
          // confirmed 등록이라, 바로 아래에서 이 등록의 status 를 confirmed 로 옮기는 것이
          // 곧 참가다 — 여기서 따로 만들 것이 없다. (`blocker` 검사는 그대로 남는다:
          // 확정 직전에 팀이 해체됐거나 형제 티어에 들어간 경우를 여기서 막는다.)
        }
      }

      const updated = await tx.v1TournamentRegistration.update({
        where: { id: registrationId, status: current.status, updatedAt: current.updatedAt },
        data: {
          status: targetStatus,
          // 감사 finding #47: 이전에는 decision과 무관하게 항상 confirmedAt을 채워, '대기(waitlist)'
          // 처리된 팀도 참가 화면에 "확정일"이 표시됐다 — 팀이 대회 참가가 확정된 줄 알고 선수
          // 소집·이동을 준비하게 된다. confirmedAt은 실제로 '확정'된 경우에만 의미가 있다.
          ...(dto.decision === 'confirm'
            ? { confirmedAt: new Date(), confirmedByAdminUserId: admin.id }
            : {}),
        },
      });
      await this.adminContext.logAdminAction(
        admin,
        {
          action: 'registration.confirm',
          targetType: 'tournament_registration',
          targetId: registrationId,
          reason: dto.note ?? null,
          beforeJson: { status: current.status },
          afterJson: { status: targetStatus, decision: dto.decision },
          fromStatus: current.status,
          toStatus: targetStatus,
        },
        tx,
      );
      return { updated, alreadyProcessed: false };
    }).catch((error: unknown) => {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
        throw new ConflictException({ code: 'REGISTRATION_STATUS_INVALID', message: '현재 상태에서는 확정·대기 처리를 할 수 없어요.' });
      }
      throw error;
    });

    // 알림: 신청자에게 확정/대기 결과 안내 (fire-and-forget — 트랜잭션 실패와 무관)
    if (!result.alreadyProcessed) {
      void this.notifications.emitNotification(
        registration.appliedByUserId,
        dto.decision === 'confirm'
          ? 'tournament_registration_confirmed'
          : 'tournament_registration_waitlisted',
        registration.tournamentId,
        dto.decision === 'confirm'
          ? `"${registration.tournament.title}" ${competitionNounFor(registration.tournament.kind)} 참가가 확정됐어요.`
          : `"${registration.tournament.title}" ${competitionNounFor(registration.tournament.kind)} 대기자 명단에 등록됐어요.`,
        { competitionKind: registration.tournament.kind },
      );
    }

    const payment = await this.prisma.v1TournamentPayment.findUnique({ where: { registrationId } });
    const playerCount = await this.countPlayers(registrationId);
    return { alreadyProcessed: result.alreadyProcessed, ...this.serialize(result.updated, payment ?? null, playerCount) };
  }

  async cancel(user: V1AuthUser, registrationId: string, dto: AdminCancelRegistrationDto) {
    const admin = await this.adminContext.getTournamentMutationAdmin(user.id, { registrationId });
    const registration = await this.loadRegistration(registrationId);

    if (!ADMIN_CANCELLABLE_STATUSES.includes(registration.status)) {
      throw new ConflictException({
        code: 'REGISTRATION_NOT_CANCELLABLE',
        message: '현재 상태에서는 취소할 수 없어요.',
      });
    }

    // 취소 요청 중인 신청을 받아 주면 승인, 그 외에는 운영자가 신청을 물리는 거부다.
    const isApproval = registration.status === 'cancel_requested';

    // ## 정규 리그의 거부는 사유가 필수다 (D9) — 대회는 선택 그대로
    // DTO 에서 `@IsNotEmpty()` 로 막지 않는 이유는 **같은 DTO 를 대회도 쓰기 때문**이다.
    // 리그 거부는 팀이 그 시즌을 통째로 못 뛰게 되는 조치라 "왜 떨어졌나" 를 답할 수 있어야 한다.
    // 팀이 스스로 요청한 취소를 승인할 땐 물릴 이유가 없어서 사유를 요구하지 않는다.
    if (
      !isApproval
      && registration.tournament.kind === V1CompetitionKind.regular_league
      && !dto.reason?.trim()
    ) {
      throw new BadRequestException({
        code: 'LEAGUE_CANCEL_REASON_REQUIRED',
        message: '리그 참가를 거부하려면 사유를 입력해 주세요.',
      });
    }
    const cancelOutcome = isApproval ? 'approved' : 'rejected';

    const result = await this.prisma.$transaction(async (tx) => {
      // 확정이었던 팀(취소 요청 중이던 확정 팀 포함)은 대진 자리에서 먼저 뺀다. 잠금 순서(대회 → 등록 행)를 자리 배정과 맞추려고 등록을 바꾸기 전에 한다.
      const wasConfirmed = registration.status === 'confirmed'
        || (registration.status === 'cancel_requested' && registration.cancelPreviousStatus === 'confirmed');
      if (wasConfirmed) await this.slots.releaseForRegistrationInTx(tx, admin, registrationId);
      const updated = await tx.v1TournamentRegistration.update({
        // `cancelReason` 은 팀이 취소 요청에 남긴 사유라 건드리지 않는다. 어드민 사유는 따로 담는다.
        // status 를 where 에 걸어, 판정(승인/거부) 이후 팀이 요청을 철회했다면 P2025 로 막는다.
        where: { id: registrationId, status: registration.status },
        data: { status: 'cancelled', cancelPreviousStatus: null, cancelOutcome, adminCancelReason: dto.reason ?? null },
      });

      // 결제가 있고 아직 cancelled 아니면 payment도 cancelled로 변경.
      // refund는 운영 수동 처리 — refundedAt 설정 안 함.
      const payment = await tx.v1TournamentPayment.findUnique({ where: { registrationId } });
      let updatedPayment: V1TournamentPayment | null = null;
      if (payment && payment.status !== 'cancelled' && payment.status !== 'refunded') {
        updatedPayment = await tx.v1TournamentPayment.update({
          where: { registrationId },
          data: { status: 'cancelled', cancelledAt: new Date() },
        });
      } else {
        updatedPayment = payment;
      }

      await this.adminContext.logAdminAction(
        admin,
        {
          action: 'registration.cancel',
          targetType: 'tournament_registration',
          targetId: registrationId,
          reason: dto.reason ?? null,
          beforeJson: { status: registration.status },
          afterJson: { status: 'cancelled', cancelOutcome },
          fromStatus: registration.status,
          toStatus: 'cancelled',
        },
        tx,
      );
      return { updated, updatedPayment };
    }).catch((error: unknown) => {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
        throw new ConflictException({
          code: 'REGISTRATION_STATUS_CHANGED',
          message: '그 사이 신청 상태가 바뀌었어요. 새로고침한 뒤 다시 처리해 주세요.',
        });
      }
      throw error;
    });

    // 알림: 신청자에게 취소 안내 (fire-and-forget — 트랜잭션 실패와 무관)
    // 팀을 여러 개 가진 팀장이 어느 팀 신청인지, 왜 취소됐는지 알 수 있게 팀명과 사유를 싣는다(MD-QA #79).
    // 사유는 어드민이 적은 것을 먼저, 없으면 팀이 취소 요청 때 남긴 것을 쓴다 — 신청 상세의 '취소 사유'와 같은 값이다.
    const reason = dto.reason?.trim() || registration.cancelReason?.trim();
    void this.notifications.emitNotification(
      registration.appliedByUserId,
      'tournament_registration_cancelled',
      registration.tournamentId,
      isApproval
        ? `"${registration.team.name}" 팀의 "${registration.tournament.title}" ${competitionNounFor(registration.tournament.kind)} 참가 취소 요청이 승인됐어요.${reason ? ` 사유: ${reason}` : ''}`
        : `"${registration.team.name}" 팀의 "${registration.tournament.title}" ${competitionNounFor(registration.tournament.kind)} 참가 신청이 거부돼 취소됐어요.${reason ? ` 사유: ${reason}` : ''}`,
      { competitionKind: registration.tournament.kind },
    );

    const playerCount = await this.countPlayers(registrationId);
    return this.serialize(result.updated, result.updatedPayment ?? null, playerCount);
  }

  /**
   * 취소 요청 거부(잔류) — cancel_requested 상태의 신청을 이전 상태로 되돌린다.
   * cancelReason은 감사 추적을 위해 유지한다(팀이 왜 취소하려 했는지 보존).
   * cancelRequestedAt은 초기화한다 — 남겨두면 목록 UI가 되돌린 이후에도 "취소 요청" 배지를 계속 표시함.
   */
  async rejectCancelRequest(user: V1AuthUser, registrationId: string) {
    await this.adminContext.getTournamentMutationAdmin(user.id, { registrationId });
    const registration = await this.loadRegistration(registrationId);

    if (registration.status !== 'cancel_requested') {
      throw new ConflictException({
        code: 'NOT_CANCEL_REQUESTED',
        message: '취소 요청 상태가 아니에요.',
      });
    }

    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "v1_tournaments" WHERE id = ${registration.tournamentId} FOR UPDATE`;
      const admin = await this.adminContext.getTournamentMutationAdmin(user.id, { registrationId }, tx);
      const current = await tx.v1TournamentRegistration.findUnique({
        where: { id: registrationId, tournamentId: registration.tournamentId },
      });
      if (!current || current.status !== 'cancel_requested') {
        throw new ConflictException({ code: 'NOT_CANCEL_REQUESTED', message: '취소 요청 상태가 아니에요.' });
      }
      const restoredStatus = current.cancelPreviousStatus ?? 'confirmed';
      // 감사 finding #48: 잔류 처리도 팀 자진 철회(withdrawCancelRequest)와 같은 '이전 상태로
      // 복원' 동작이라 같은 위험(정원 초과)을 안는다 — R17-006과 동일한 가드를 여기도 건다.
      // FOR UPDATE로 대회 row를 잠가 두 관리자가 동시에 마지막 자리를 처리해도 안전하게 만든다.
      if (CAPACITY_HOLD_STATUSES.includes(restoredStatus)) {
        const tournament = await findTournamentOnSurface(tx, ALL_COMPETITION_KINDS, {
          where: { id: registration.tournamentId, deletedAt: null },
          select: { teamCount: true, maxTeams: true, kind: true },
        });
        if (!tournament) {
          throw new NotFoundException({ code: 'TOURNAMENT_NOT_FOUND', message: '대회를 찾을 수 없어요.' });
        }
        const reservedCount =
          capacityLimitOf(tournament) === null
            ? 0
            : await countCapacityReservations(tx, registration.tournamentId, registrationId);
        if (isCapacityFull(tournament, reservedCount)) {
          throw new ConflictException({
            code: 'TOURNAMENT_CAPACITY_FULL',
            message: '정원이 가득 차 취소 요청을 잔류 처리할 수 없어요.',
          });
        }
      }

      const updated = await tx.v1TournamentRegistration.update({
        where: { id: registrationId, status: 'cancel_requested', updatedAt: current.updatedAt },
        data: {
          status: restoredStatus,
          cancelPreviousStatus: null,
          cancelRequestedAt: null,
        },
      });
      await this.adminContext.logAdminAction(
        admin,
        {
          action: 'tournament.registration.cancel_reject',
          targetType: 'tournament_registration',
          targetId: registrationId,
          beforeJson: { status: current.status },
          afterJson: { status: restoredStatus },
          fromStatus: current.status,
          toStatus: restoredStatus,
        },
        tx,
      );
      return updated;
    }).catch((error: unknown) => {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
        throw new ConflictException({ code: 'NOT_CANCEL_REQUESTED', message: '취소 요청 상태가 아니에요.' });
      }
      throw error;
    });

    const payment = await this.prisma.v1TournamentPayment.findUnique({ where: { registrationId } });
    const playerCount = await this.countPlayers(registrationId);
    return this.serialize(result, payment ?? null, playerCount);
  }

  async rosterLock(user: V1AuthUser, registrationId: string, dto: AdminRosterLockDto) {
    const admin = await this.adminContext.getTournamentMutationAdmin(user.id, { registrationId });
    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT id
        FROM "v1_tournament_registrations"
        WHERE id = ${registrationId}
        FOR UPDATE
      `;
      const registration = await tx.v1TournamentRegistration.findUnique({
        where: { id: registrationId },
      });
      if (!registration) {
        throw new NotFoundException({
          code: 'REGISTRATION_NOT_FOUND',
          message: '신청 내역을 찾을 수 없어요.',
        });
      }
      if (registration.status !== 'confirmed') {
        throw new ConflictException({
          code: 'REGISTRATION_NOT_CONFIRMED',
          message: '확정된 신청만 명단을 잠글 수 있어요.',
        });
      }

      const tournament = await findTournamentOnSurface(tx, ALL_COMPETITION_KINDS, {
        where: { id: registration.tournamentId },
        select: {
          genderCategory: true,
          genderMinMale: true,
          genderMaxMale: true,
          genderMinFemale: true,
          genderMaxFemale: true,
        },
      });
      if (!tournament) {
        throw new NotFoundException({
          code: 'TOURNAMENT_NOT_FOUND',
          message: '대회를 찾을 수 없어요.',
        });
      }

      if (tournament.genderCategory === 'mixed') {
        const roster = await tx.v1TournamentPlayer.findMany({
          where: { registrationId, removedAt: null },
          select: { genderSnapshot: true },
        });
        const maleCount = roster.filter((player) => player.genderSnapshot === 'male').length;
        const femaleCount = roster.filter((player) => player.genderSnapshot === 'female').length;
        const male = this.genderQuotaVerdict(
          maleCount,
          tournament.genderMinMale,
          tournament.genderMaxMale,
        );
        const female = this.genderQuotaVerdict(
          femaleCount,
          tournament.genderMinFemale,
          tournament.genderMaxFemale,
        );

        if (!male.ok || !female.ok) {
          throw new ConflictException({
            code: 'TOURNAMENT_GENDER_QUOTA_NOT_MET',
            message: '성별 인원 조건을 충족하지 않아 명단을 확정할 수 없어요.',
            details: { male, female },
          });
        }
      }

      const updated = await tx.v1TournamentRegistration.update({
        where: { id: registrationId },
        data: { rosterLockedAt: new Date() },
      });
      // 대진이 이미 만들어진 뒤 명단을 잠그는 흐름(신청 확정 → 대진 생성 → 명단 잠금)에서는
      // 대진 생성 시점 스냅샷이 지금 잠그는 명단과 다를 수 있다 — 잠그는 순간 재계산 이벤트를 남긴다.
      await enqueueRosterResync(tx, competitionTeamTargets(registration.tournamentId, [registration.teamId]));
      await this.adminContext.logAdminAction(
        admin,
        {
          action: 'registration.roster_lock',
          targetType: 'tournament_registration',
          targetId: registrationId,
          reason: dto.note ?? null,
          afterJson: { rosterLockedAt: updated.rosterLockedAt?.toISOString() },
        },
        tx,
      );
      return updated;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });

    const payment = await this.prisma.v1TournamentPayment.findUnique({ where: { registrationId } });
    const playerCount = await this.countPlayers(registrationId);
    return this.serialize(result, payment ?? null, playerCount);
  }

  private genderQuotaVerdict(count: number, min: number | null, max: number | null) {
    return {
      count,
      min,
      max,
      ok: (min === null || count >= min) && (max === null || count <= max),
    };
  }

  async rosterUnlock(user: V1AuthUser, registrationId: string) {
    const admin = await this.adminContext.getTournamentMutationAdmin(user.id, { registrationId });
    const registration = await this.loadRegistration(registrationId);

    const result = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.v1TournamentRegistration.update({
        where: { id: registrationId },
        data: { rosterLockedAt: null },
      });
      await this.adminContext.logAdminAction(
        admin,
        {
          action: 'registration.roster_unlock',
          targetType: 'tournament_registration',
          targetId: registrationId,
          afterJson: { rosterLockedAt: null },
        },
        tx,
      );
      return updated;
    });

    const payment = await this.prisma.v1TournamentPayment.findUnique({ where: { registrationId } });
    const playerCount = await this.countPlayers(registrationId);
    return this.serialize(result, payment ?? null, playerCount);
  }

  /**
   * 명단 제출 마감 예외 부여 — 대회 rosterDeadlineAt이 지나도 이 팀(신청건)은 명단을 계속 수정할 수 있게 한다.
   * status 제약 없음(취소된 신청에도 기술적으로 부여 가능하나 실무상 무해).
   */
  async grantRosterDeadlineOverride(user: V1AuthUser, registrationId: string) {
    const admin = await this.adminContext.getTournamentMutationAdmin(user.id, { registrationId });
    await this.loadRegistration(registrationId);

    const result = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.v1TournamentRegistration.update({
        where: { id: registrationId },
        data: { rosterDeadlineOverrideAt: new Date() },
      });
      await this.adminContext.logAdminAction(
        admin,
        {
          action: 'registration.roster_deadline_override_grant',
          targetType: 'tournament_registration',
          targetId: registrationId,
          afterJson: { rosterDeadlineOverrideAt: updated.rosterDeadlineOverrideAt?.toISOString() },
        },
        tx,
      );
      return updated;
    });

    const payment = await this.prisma.v1TournamentPayment.findUnique({ where: { registrationId } });
    const playerCount = await this.countPlayers(registrationId);
    return this.serialize(result, payment ?? null, playerCount);
  }

  /** 명단 제출 마감 예외 취소(rosterDeadlineOverrideAt = null). */
  async revokeRosterDeadlineOverride(user: V1AuthUser, registrationId: string) {
    const admin = await this.adminContext.getTournamentMutationAdmin(user.id, { registrationId });
    await this.loadRegistration(registrationId);

    const result = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.v1TournamentRegistration.update({
        where: { id: registrationId },
        data: { rosterDeadlineOverrideAt: null },
      });
      await this.adminContext.logAdminAction(
        admin,
        {
          action: 'registration.roster_deadline_override_revoke',
          targetType: 'tournament_registration',
          targetId: registrationId,
          afterJson: { rosterDeadlineOverrideAt: null },
        },
        tx,
      );
      return updated;
    });

    const payment = await this.prisma.v1TournamentPayment.findUnique({ where: { registrationId } });
    const playerCount = await this.countPlayers(registrationId);
    return this.serialize(result, payment ?? null, playerCount);
  }

  private async loadRegistration(
    registrationId: string,
  ): Promise<
    V1TournamentRegistration & {
      tournament: { title: string; kind: V1CompetitionKind | null };
      team: { name: string };
    }
  > {
    const registration = await this.prisma.v1TournamentRegistration.findUnique({
      where: { id: registrationId },
      // `kind` 를 함께 싣는다 — 리그에만 걸리는 규칙(D9 거부 사유)이 이 값을 봐야 하는데,
      // 따로 조회하면 왕복이 하나 늘고 표면 게이트에 자리가 하나 더 생긴다. 이 조회는
      // 등록 id 로 시작하므로 **종류를 게이트로 쓰는 자리가 아니다**(무엇인지만 묻는다).
      // 팀명은 신청자 알림 본문용이다 — 팀을 여럿 가진 팀장이 어느 팀 신청인지 알아야 한다.
      include: { tournament: { select: { title: true, kind: true } }, team: { select: { name: true } } },
    });
    if (!registration) {
      throw new NotFoundException({
        code: 'REGISTRATION_NOT_FOUND',
        message: '신청 내역을 찾을 수 없어요.',
      });
    }
    return registration;
  }

  private countPlayers(registrationId: string) {
    return this.prisma.v1TournamentPlayer.count({ where: { registrationId, removedAt: null } });
  }

  private serialize(
    row: V1TournamentRegistration,
    payment: V1TournamentPayment | null,
    playerCount: number,
  ) {
    return {
      id: row.id,
      tournamentId: row.tournamentId,
      teamId: row.teamId,
      appliedByUserId: row.appliedByUserId,
      status: row.status,
      depositorName: row.depositorName,
      agreedRules: row.agreedRules,
      agreedPrivacy: row.agreedPrivacy,
      agreedRefund: row.agreedRefund,
      agreedMediaConsent: row.agreedMediaConsent,
      confirmedByAdminUserId: row.confirmedByAdminUserId,
      confirmedAt: row.confirmedAt?.toISOString() ?? null,
      rosterLockedAt: row.rosterLockedAt?.toISOString() ?? null,
      rosterDeadlineOverrideAt: row.rosterDeadlineOverrideAt?.toISOString() ?? null,
      cancelRequestedAt: row.cancelRequestedAt?.toISOString() ?? null,
      cancelReason: row.cancelReason,
      adminCancelReason: row.adminCancelReason,
      cancelOutcome: row.cancelOutcome,
      playerCount,
      payment: payment
        ? {
            method: payment.method,
            status: payment.status,
            amount: payment.amount,
            paidAt: payment.paidAt?.toISOString() ?? null,
            confirmedByAdminUserId: payment.confirmedByAdminUserId,
          }
        : null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}
