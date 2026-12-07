/**
 * admin-registrations.service.spec.ts
 *
 * Contract tests for admin registration management: admin-role gates, status
 * transition guards, confirm-payment atomic pair update, confirm/waitlist
 * idempotency, cancel with payment cascade, and roster lock/unlock rules.
 * Tests assert observable behaviour (return shape or thrown error), never mocks
 * for their own sake.
 */
import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AdminContextService } from '../common/admin-context.service';
import { NotificationsService } from '../notifications/notifications.service';
import { TournamentSlotService } from './slots/tournament-slot.service';
import { AdminRegistrationListQueryDto } from './dto/admin-registration.dto';
import { AdminRegistrationsService } from './admin-registrations.service';
import { kindAwareFindFirst } from '../../test/helpers/kind-aware-find-first';
import { teamMembershipCountFake, teamProfileGenderRuleFake, type FakeTeamMember } from '../../test/helpers/team-membership-gender-fake';

const opsAuth = { id: 'ops-user-id', email: 'ops@teameet.v1', accountStatus: 'active' as const, onboardingStatus: 'completed' as const };
const supportAuth = { id: 'support-user-id', email: 'support@teameet.v1', accountStatus: 'active' as const, onboardingStatus: 'completed' as const };
const nonAdminAuth = { id: 'plain-user-id', email: 'user@teameet.v1', accountStatus: 'active' as const, onboardingStatus: 'completed' as const };

const opsAdminRecord = { id: 'ops-admin-id', userId: 'ops-user-id', adminRole: 'ops' as const, status: 'active' as const, user: { accountStatus: 'active' as const } };
const supportAdminRecord = { id: 'support-admin-id', userId: 'support-user-id', adminRole: 'support' as const, status: 'active' as const, user: { accountStatus: 'active' as const } };

function registrationRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'reg-1',
    tournamentId: 'tournament-1',
    tournament: { title: '테스트대회', kind: 'regular_tournament' },
    teamId: 'team-1',
    team: { name: '성수FC' },
    appliedByUserId: 'manager-user',
    status: 'awaiting_payment',
    depositorName: '홍길동',
    agreedRules: true,
    agreedPrivacy: true,
    agreedRefund: true,
    agreedMediaConsent: false,
    confirmedByAdminUserId: null,
    confirmedAt: null,
    rosterLockedAt: null,
    rosterDeadlineOverrideAt: null,
    cancelRequestedAt: null,
    cancelReason: null,
    adminCancelReason: null,
    cancelOutcome: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function paymentRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'pay-1',
    registrationId: 'reg-1',
    method: 'bank_transfer',
    provider: null,
    providerTxId: null,
    amount: 120000,
    status: 'ready',
    paidAt: null,
    cancelledAt: null,
    refundedAt: null,
    confirmedByAdminUserId: null,
    rawWebhookRef: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

describe('AdminRegistrationsService', () => {
  let service: AdminRegistrationsService;
  let notifications: { emitNotification: jest.Mock };
  let slots: { releaseForRegistrationInTx: jest.Mock };
  let prisma: {
    v1AdminUser: { findUnique: jest.Mock };

    v1TournamentStaffAssignment: { findFirst: jest.Mock };
    v1Team: { findFirst: jest.Mock };
    v1TeamMembership: { count: jest.Mock };
    v1TeamProfile: { findUnique: jest.Mock };
    v1Tournament: { findFirst: jest.Mock };
    v1TournamentRegistration: { findUnique: jest.Mock; findFirst: jest.Mock; findMany: jest.Mock; update: jest.Mock; count: jest.Mock };
    v1TournamentPayment: { findUnique: jest.Mock; update: jest.Mock; updateMany: jest.Mock };
    v1TournamentPlayer: { count: jest.Mock; findMany: jest.Mock };
    $executeRaw: jest.Mock;
    v1AdminActionLog: { create: jest.Mock };
    v1StatusChangeLog: { create: jest.Mock };
    $transaction: jest.Mock;
    $queryRaw: jest.Mock;
  };

  beforeEach(async () => {
    prisma = {
      v1AdminUser: { findUnique: jest.fn() },

      v1TournamentStaffAssignment: { findFirst: jest.fn().mockResolvedValue(null) },
      v1Team: { findFirst: jest.fn().mockResolvedValue({ id: 'team-1', sportId: 'sport-futsal' }) },
      v1TeamMembership: { count: jest.fn() },
      v1TeamProfile: { findUnique: jest.fn().mockResolvedValue({ genderRule: '성별 무관' }) },
      v1Tournament: { findFirst: jest.fn() },
      v1TournamentRegistration: { findUnique: jest.fn(), findFirst: jest.fn().mockResolvedValue(null), findMany: jest.fn(), update: jest.fn(), count: jest.fn().mockResolvedValue(0) },
      v1TournamentPayment: { findUnique: jest.fn(), update: jest.fn(), updateMany: jest.fn() },
      v1TournamentPlayer: {
        count: jest.fn().mockResolvedValue(0),
        findMany: jest.fn().mockResolvedValue([]),
      },
      // roster_lock 이 경기 명단 재계산 이벤트(outbox)를 남긴다. 실제 재계산은
      // test/tournaments/tournament-roster-sync.integration-spec.ts.
      $executeRaw: jest.fn().mockResolvedValue(1),
      v1AdminActionLog: { create: jest.fn().mockResolvedValue({ id: 'action-log-1' }) },
      v1StatusChangeLog: { create: jest.fn().mockResolvedValue({ id: 'status-log-1' }) },
      $transaction: jest.fn(),
      $queryRaw: jest.fn().mockResolvedValue([]),
    };
    const p = prisma;
    (prisma.$transaction as jest.Mock).mockImplementation((cb: (tx: typeof p) => Promise<unknown>) => cb(p));

    // 기본: 정원(teamCount=8) 충분, 현재 confirmed=0 → AREG-03 통과
    prisma.v1Tournament.findFirst.mockImplementation(
      kindAwareFindFirst({ id: 'tournament-1', teamCount: 8, kind: 'regular_tournament', status: 'open' }),
    );

    notifications = { emitNotification: jest.fn().mockResolvedValue(undefined) };
    slots = { releaseForRegistrationInTx: jest.fn().mockResolvedValue(undefined) };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AdminRegistrationsService,
        AdminContextService,
        { provide: PrismaService, useValue: prisma },
        { provide: NotificationsService, useValue: notifications },
        { provide: TournamentSlotService, useValue: slots },
      ],
    }).compile();

    service = module.get(AdminRegistrationsService);
  });

  afterEach(() => jest.clearAllMocks());

  // ─── admin-role gates ───────────────────────────────────────────────────────

  it('confirmPayment: non-admin → 403 PERMISSION_DENIED', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(null);
    await expect(service.confirmPayment(nonAdminAuth, 'reg-1', {})).rejects.toThrow(ForbiddenException);
  });

  it('confirmPayment: support admin cannot mutate → 403', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(supportAdminRecord);
    await expect(service.confirmPayment(supportAuth, 'reg-1', {})).rejects.toMatchObject({
      response: { code: 'PERMISSION_DENIED' },
    });
  });

  it('confirm: support admin → 403', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(supportAdminRecord);
    await expect(service.confirm(supportAuth, 'reg-1', { decision: 'confirm' })).rejects.toThrow(ForbiddenException);
  });

  // ─── confirmPayment ─────────────────────────────────────────────────────────

  it('confirmPayment: registration not found → 404', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
    prisma.v1TournamentRegistration.findUnique.mockResolvedValue(null);
    await expect(service.confirmPayment(opsAuth, 'ghost', {})).rejects.toThrow(NotFoundException);
  });

  it('confirmPayment: wrong registration status → 409 REGISTRATION_STATUS_INVALID', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
    prisma.v1TournamentRegistration.findUnique.mockResolvedValue(registrationRow({ status: 'payment_checking' }));
    await expect(service.confirmPayment(opsAuth, 'reg-1', {})).rejects.toMatchObject({
      response: { code: 'REGISTRATION_STATUS_INVALID' },
    });
    expect(prisma.v1TournamentPayment.update).not.toHaveBeenCalled();
  });

  it('confirmPayment: awaiting_payment → payment paid + registration payment_checking atomically', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
    prisma.v1TournamentRegistration.findUnique.mockResolvedValue(registrationRow({ status: 'awaiting_payment' }));
    prisma.v1TournamentPayment.findUnique.mockResolvedValue(paymentRow({ status: 'ready' }));
    prisma.v1TournamentPayment.update.mockResolvedValue(paymentRow({ status: 'paid', paidAt: new Date(), confirmedByAdminUserId: 'ops-admin-id' }));
    prisma.v1TournamentRegistration.update.mockResolvedValue(registrationRow({ status: 'payment_checking' }));

    const result = await service.confirmPayment(opsAuth, 'reg-1', { note: '입금 확인' });

    expect(result).toMatchObject({ status: 'payment_checking', payment: { status: 'paid' } });
    expect(prisma.v1TournamentRegistration.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'payment_checking' }) }),
    );
    expect(prisma.v1AdminActionLog.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ action: 'registration.confirm_payment' }) }),
    );
  });

  it('confirmPayment: 입금 안내 후 오래 지난 awaiting_payment 신청도 자동 취소 없이 정상 확인된다', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-06-20T00:00:00.000Z'));
    const createdAt = new Date('2026-06-14T00:00:00.000Z');
    prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
    prisma.v1TournamentRegistration.findUnique.mockResolvedValue(registrationRow({ status: 'awaiting_payment' }));
    prisma.v1TournamentPayment.findUnique.mockResolvedValue(paymentRow({ status: 'ready', createdAt }));
    prisma.v1TournamentPayment.update.mockResolvedValue(
      paymentRow({ status: 'paid', createdAt, paidAt: new Date(), confirmedByAdminUserId: 'ops-admin-id' }),
    );
    prisma.v1TournamentRegistration.update.mockResolvedValue(registrationRow({ status: 'payment_checking' }));

    const result = await service.confirmPayment(opsAuth, 'reg-1', { note: '입금 확인' });

    expect(result).toMatchObject({ status: 'payment_checking', payment: { status: 'paid' } });
    expect(prisma.v1TournamentRegistration.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'payment_checking' } ) }),
    );
    jest.useRealTimers();
  });

  // ─── confirm ────────────────────────────────────────────────────────────────

  it('confirm: wrong status → 409 REGISTRATION_STATUS_INVALID', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
    prisma.v1TournamentRegistration.findUnique.mockResolvedValue(registrationRow({ status: 'awaiting_payment' }));
    await expect(service.confirm(opsAuth, 'reg-1', { decision: 'confirm' })).rejects.toMatchObject({
      response: { code: 'REGISTRATION_STATUS_INVALID' },
    });
  });

  it.each(['completed', 'cancelled'] as const)('confirm: %s 대회의 확정·대기 처리를 모두 차단한다', async (status) => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
    prisma.v1TournamentRegistration.findUnique.mockResolvedValue(registrationRow({ status: 'payment_checking' }));
    prisma.v1Tournament.findFirst.mockImplementation(kindAwareFindFirst({ id: 'tournament-1', teamCount: 8, kind: 'regular_tournament', status }));
    for (const decision of ['confirm', 'waitlist'] as const) {
      await expect(service.confirm(opsAuth, 'reg-1', { decision })).rejects.toMatchObject({ response: { code: 'TOURNAMENT_REGISTRATION_CLOSED' } });
    }
    expect(prisma.v1TournamentRegistration.update).not.toHaveBeenCalled();
    expect(notifications.emitNotification).not.toHaveBeenCalled();
  });

  it('confirm: payment_checking + decision=confirm → confirmed + alreadyProcessed false', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
    prisma.v1TournamentRegistration.findUnique.mockResolvedValue(registrationRow({ status: 'payment_checking' }));
    prisma.v1TournamentRegistration.update.mockResolvedValue(registrationRow({ status: 'confirmed', confirmedAt: new Date() }));
    prisma.v1TournamentPayment.findUnique.mockResolvedValue(paymentRow({ status: 'paid' }));

    const result = await service.confirm(opsAuth, 'reg-1', { decision: 'confirm' });

    expect(result).toMatchObject({ status: 'confirmed', alreadyProcessed: false });
    expect(prisma.v1StatusChangeLog.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ toStatus: 'confirmed' }) }),
    );
  });

  it('confirm: already confirmed → alreadyProcessed true (idempotent, no write)', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
    prisma.v1TournamentRegistration.findUnique.mockResolvedValue(registrationRow({ status: 'confirmed' }));
    prisma.v1TournamentPayment.findUnique.mockResolvedValue(paymentRow({ status: 'paid' }));

    const result = await service.confirm(opsAuth, 'reg-1', { decision: 'confirm' });

    expect(result).toMatchObject({ status: 'confirmed', alreadyProcessed: true });
    expect(prisma.v1TournamentRegistration.update).not.toHaveBeenCalled();
  });

  it('confirm: paid + decision=waitlist → waitlisted', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
    prisma.v1TournamentRegistration.findUnique.mockResolvedValue(registrationRow({ status: 'paid' }));
    prisma.v1TournamentRegistration.update.mockResolvedValue(registrationRow({ status: 'waitlisted', confirmedAt: new Date() }));
    prisma.v1TournamentPayment.findUnique.mockResolvedValue(paymentRow({ status: 'paid' }));

    const result = await service.confirm(opsAuth, 'reg-1', { decision: 'waitlist' });
    expect(result).toMatchObject({ status: 'waitlisted', alreadyProcessed: false });
  });

  // 감사 finding(reg-confirm-reapply-state-machine #1): ADMIN_CONFIRMABLE_STATUSES에
  // waitlisted가 빠져 있어 대기 팀은 정원에 자리가 나도 취소 후 재신청 말고는 확정될
  // 방법이 없었다. waitlisted 신청건에 decision=confirm을 걸면 confirmed로 승격돼야 한다
  // (대기 승격, "자리가 나서 대기 팀을 confirmed로 올리는 것").
  it('confirm: waitlisted + decision=confirm → 대기 승격으로 confirmed', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
    prisma.v1TournamentRegistration.findUnique.mockResolvedValue(registrationRow({ status: 'waitlisted' }));
    prisma.v1TournamentRegistration.update.mockResolvedValue(
      registrationRow({ status: 'confirmed', confirmedAt: new Date(), confirmedByAdminUserId: opsAdminRecord.id }),
    );
    prisma.v1TournamentPayment.findUnique.mockResolvedValue(paymentRow({ status: 'paid' }));

    const result = await service.confirm(opsAuth, 'reg-1', { decision: 'confirm' });

    expect(result).toMatchObject({ status: 'confirmed', alreadyProcessed: false });
    const call = prisma.v1TournamentRegistration.update.mock.calls[0][0];
    expect(call.data.status).toBe('confirmed');
    expect(call.data.confirmedAt).toBeInstanceOf(Date);
    expect(call.data.confirmedByAdminUserId).toBe(opsAdminRecord.id);
  });

  // AREG-03 정원 가드
  it('confirm: decision=confirm but capacity full → 409 TOURNAMENT_CAPACITY_FULL', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
    prisma.v1TournamentRegistration.findUnique.mockResolvedValue(registrationRow({ status: 'payment_checking' }));
    // 정원 8, 이미 confirmed 8팀 → 초과
    prisma.v1TournamentRegistration.count.mockResolvedValue(8);
    prisma.v1Tournament.findFirst.mockImplementation(
      kindAwareFindFirst({ id: 'tournament-1', teamCount: 8, kind: 'regular_tournament' }),
    );

    await expect(service.confirm(opsAuth, 'reg-1', { decision: 'confirm' })).rejects.toMatchObject({
      response: { code: 'TOURNAMENT_CAPACITY_FULL' },
    });
    expect(prisma.v1TournamentRegistration.update).not.toHaveBeenCalled();
  });

  it('confirm: decision=waitlist is NOT blocked by capacity check', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
    prisma.v1TournamentRegistration.findUnique.mockResolvedValue(registrationRow({ status: 'paid' }));
    // 정원 초과 상태라도 waitlist는 통과
    prisma.v1TournamentRegistration.count.mockResolvedValue(8);
    prisma.v1Tournament.findFirst.mockImplementation(
      kindAwareFindFirst({ id: 'tournament-1', teamCount: 8, kind: 'regular_tournament' }),
    );
    prisma.v1TournamentRegistration.update.mockResolvedValue(registrationRow({ status: 'waitlisted', confirmedAt: new Date() }));
    prisma.v1TournamentPayment.findUnique.mockResolvedValue(paymentRow({ status: 'paid' }));

    const result = await service.confirm(opsAuth, 'reg-1', { decision: 'waitlist' });
    expect(result).toMatchObject({ status: 'waitlisted', alreadyProcessed: false });
  });

  // 감사 finding #47: decision과 무관하게 confirmedAt이 항상 채워져, 대기(waitlisted) 처리된
  // 팀도 참가 화면에 "확정일"이 함께 떴다. 실제 update() 호출 인자를 직접 검사한다 — 이
  // spec 파일의 기존 테스트들은 update.mockResolvedValue()로 반환값을 고정해 두고 있어서,
  // 호출 인자를 보지 않으면 confirmedAt이 잘못 채워져도 통과해 버린다.
  it('confirm: decision=waitlist does NOT set confirmedAt/confirmedByAdminUserId', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
    prisma.v1TournamentRegistration.findUnique.mockResolvedValue(registrationRow({ status: 'paid' }));
    prisma.v1TournamentRegistration.update.mockResolvedValue(registrationRow({ status: 'waitlisted' }));
    prisma.v1TournamentPayment.findUnique.mockResolvedValue(paymentRow({ status: 'paid' }));

    await service.confirm(opsAuth, 'reg-1', { decision: 'waitlist' });

    const call = prisma.v1TournamentRegistration.update.mock.calls[0][0];
    expect(call.data.status).toBe('waitlisted');
    expect(call.data).not.toHaveProperty('confirmedAt');
    expect(call.data).not.toHaveProperty('confirmedByAdminUserId');
  });

  it('confirm: decision=confirm DOES set confirmedAt/confirmedByAdminUserId', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
    prisma.v1TournamentRegistration.findUnique.mockResolvedValue(registrationRow({ status: 'payment_checking' }));
    prisma.v1TournamentRegistration.update.mockResolvedValue(registrationRow({ status: 'confirmed', confirmedAt: new Date() }));
    prisma.v1TournamentPayment.findUnique.mockResolvedValue(paymentRow({ status: 'paid' }));

    await service.confirm(opsAuth, 'reg-1', { decision: 'confirm' });

    const call = prisma.v1TournamentRegistration.update.mock.calls[0][0];
    expect(call.data.status).toBe('confirmed');
    expect(call.data.confirmedAt).toBeInstanceOf(Date);
    expect(call.data.confirmedByAdminUserId).toBe(opsAdminRecord.id);
  });

  // ─── rejectCancelRequest (취소 요청 거부/잔류) ─────────────────────────────────
  // 감사 finding #48: 팀 자진 철회(withdrawCancelRequest, tournament-registrations.service.ts)엔
  // 이미 정원 재검증 가드가 있었는데 운영자 잔류 처리엔 빠져 있어, 정원을 넘는 확정 팀이
  // 생길 수 있었다.

  it('rejectCancelRequest: not cancel_requested → 409 NOT_CANCEL_REQUESTED', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
    prisma.v1TournamentRegistration.findUnique.mockResolvedValue(registrationRow({ status: 'confirmed' }));

    await expect(service.rejectCancelRequest(opsAuth, 'reg-1')).rejects.toMatchObject({
      response: { code: 'NOT_CANCEL_REQUESTED' },
    });
  });

  it('rejectCancelRequest: restoring to confirmed when capacity is already full → 409 TOURNAMENT_CAPACITY_FULL, no write', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
    prisma.v1TournamentRegistration.findUnique.mockResolvedValue(
      registrationRow({ status: 'cancel_requested', cancelPreviousStatus: 'confirmed' }),
    );
    prisma.v1Tournament.findFirst.mockImplementation(
      kindAwareFindFirst({ teamCount: 8, kind: 'regular_tournament' }),
    );
    // 다른 8팀이 이미 정원 점유 상태(confirmed 등) → 잔류시키면 9번째가 된다.
    prisma.v1TournamentRegistration.count.mockResolvedValue(8);

    await expect(service.rejectCancelRequest(opsAuth, 'reg-1')).rejects.toMatchObject({
      response: { code: 'TOURNAMENT_CAPACITY_FULL' },
    });
    expect(prisma.v1TournamentRegistration.update).not.toHaveBeenCalled();
  });

  it('rejectCancelRequest: restoring to confirmed with room in capacity → succeeds and restores status', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
    prisma.v1TournamentRegistration.findUnique.mockResolvedValue(
      registrationRow({ status: 'cancel_requested', cancelPreviousStatus: 'confirmed' }),
    );
    prisma.v1Tournament.findFirst.mockImplementation(
      kindAwareFindFirst({ teamCount: 8, kind: 'regular_tournament' }),
    );
    prisma.v1TournamentRegistration.count.mockResolvedValue(6);
    prisma.v1TournamentRegistration.update.mockResolvedValue(registrationRow({ status: 'confirmed' }));

    const result = await service.rejectCancelRequest(opsAuth, 'reg-1');

    expect(result.status).toBe('confirmed');
    expect(prisma.v1TournamentRegistration.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'confirmed' }) }),
    );
  });

  it('rejectCancelRequest: restoring to a non-capacity-hold status (e.g. draft) skips the capacity check entirely', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
    prisma.v1TournamentRegistration.findUnique.mockResolvedValue(
      registrationRow({ status: 'cancel_requested', cancelPreviousStatus: 'draft' }),
    );
    prisma.v1TournamentRegistration.update.mockResolvedValue(registrationRow({ status: 'draft' }));

    const result = await service.rejectCancelRequest(opsAuth, 'reg-1');

    expect(result.status).toBe('draft');
    // draft는 정원을 점유하지 않으므로 대회 조회/카운트 없이 바로 복원돼야 한다.
    expect(prisma.v1Tournament.findFirst).not.toHaveBeenCalled();
  });

  // ─── cancel ─────────────────────────────────────────────────────────────────

  it('cancel: draft status → 409 REGISTRATION_NOT_CANCELLABLE', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
    prisma.v1TournamentRegistration.findUnique.mockResolvedValue(registrationRow({ status: 'draft' }));
    await expect(service.cancel(opsAuth, 'reg-1', {})).rejects.toMatchObject({
      response: { code: 'REGISTRATION_NOT_CANCELLABLE' },
    });
  });

  it('cancel: 확정이었던 팀(confirmed·취소 요청 전 confirmed)은 등록을 바꾸기 전에 자리를 비운다', async () => {
    for (const row of [
      registrationRow({ status: 'confirmed' }),
      registrationRow({ status: 'cancel_requested', cancelPreviousStatus: 'confirmed' }),
    ]) {
      slots.releaseForRegistrationInTx.mockClear();
      prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
      prisma.v1TournamentRegistration.findUnique.mockResolvedValue(row);
      prisma.v1TournamentRegistration.update.mockClear();
      prisma.v1TournamentRegistration.update.mockResolvedValue(registrationRow({ status: 'cancelled' }));
      prisma.v1TournamentPayment.findUnique.mockResolvedValue(null);

      await service.cancel(opsAuth, 'reg-1', {});

      expect(slots.releaseForRegistrationInTx).toHaveBeenCalledTimes(1);
      expect(slots.releaseForRegistrationInTx).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ id: 'ops-admin-id' }), 'reg-1');
      expect(slots.releaseForRegistrationInTx.mock.invocationCallOrder[0])
        .toBeLessThan(prisma.v1TournamentRegistration.update.mock.invocationCallOrder[0]);
    }
  });

  it('cancel: 확정된 적 없는 신청(대조군)은 자리 해제를 부르지 않는다', async () => {
    for (const row of [
      registrationRow({ status: 'awaiting_payment' }),
      registrationRow({ status: 'cancel_requested', cancelPreviousStatus: 'paid' }),
    ]) {
      slots.releaseForRegistrationInTx.mockClear();
      prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
      prisma.v1TournamentRegistration.findUnique.mockResolvedValue(row);
      prisma.v1TournamentRegistration.update.mockResolvedValue(registrationRow({ status: 'cancelled' }));
      prisma.v1TournamentPayment.findUnique.mockResolvedValue(null);
      await service.cancel(opsAuth, 'reg-1', {});
      expect(slots.releaseForRegistrationInTx).not.toHaveBeenCalled();
    }
  });

  it('cancel: cancel_requested → cancelled + payment cancelled', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
    prisma.v1TournamentRegistration.findUnique.mockResolvedValue(registrationRow({ status: 'cancel_requested' }));
    prisma.v1TournamentRegistration.update.mockResolvedValue(registrationRow({ status: 'cancelled' }));
    prisma.v1TournamentPayment.findUnique.mockResolvedValue(paymentRow({ status: 'paid' }));
    prisma.v1TournamentPayment.update.mockResolvedValue(paymentRow({ status: 'cancelled', cancelledAt: new Date() }));

    const result = await service.cancel(opsAuth, 'reg-1', { reason: '운영 취소' });

    expect(result).toMatchObject({ status: 'cancelled' });
    expect(prisma.v1TournamentPayment.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'cancelled' }) }),
    );
    expect(prisma.v1AdminActionLog.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ action: 'registration.cancel' }) }),
    );
  });

  it('cancel: 판정 뒤 팀이 요청을 철회했다면 승인으로 기록하지 않고 409 로 막는다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
    prisma.v1TournamentRegistration.findUnique.mockResolvedValue(
      registrationRow({ status: 'cancel_requested', cancelPreviousStatus: 'paid', cancelRequestedAt: new Date() }),
    );
    prisma.v1TournamentRegistration.update.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Record not found', { code: 'P2025', clientVersion: 'test' }),
    );
    prisma.v1TournamentPayment.findUnique.mockResolvedValue(null);
    notifications.emitNotification.mockClear();

    await expect(service.cancel(opsAuth, 'reg-1', {})).rejects.toMatchObject({
      response: { code: 'REGISTRATION_STATUS_CHANGED' },
    });

    // 분류했던 상태(cancel_requested)를 where 에 걸어야 철회 뒤 갱신이 거부된다.
    expect(prisma.v1TournamentRegistration.update.mock.calls[0][0].where).toEqual({ id: 'reg-1', status: 'cancel_requested' });
    expect(notifications.emitNotification).not.toHaveBeenCalled();
  });

  it('cancel: 취소 요청 승인은 팀 사유를 보존하고 어드민 사유·승인 결과를 따로 남긴다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
    prisma.v1TournamentRegistration.findUnique.mockResolvedValue(
      registrationRow({ status: 'cancel_requested', cancelPreviousStatus: 'paid', cancelRequestedAt: new Date(), cancelReason: '팀 사정으로 불참' }),
    );
    prisma.v1TournamentRegistration.update.mockResolvedValue(registrationRow({ status: 'cancelled' }));
    prisma.v1TournamentPayment.findUnique.mockResolvedValue(null);

    await service.cancel(opsAuth, 'reg-1', { reason: '환불 접수함' });

    const { data } = prisma.v1TournamentRegistration.update.mock.calls[0][0];
    expect(data).toMatchObject({ status: 'cancelled', cancelOutcome: 'approved', adminCancelReason: '환불 접수함' });
    // 팀 사유는 같은 컬럼을 덮어쓰지 않는다 — 쓰기 자체가 없어야 한다.
    expect(data).not.toHaveProperty('cancelReason');
  });

  it('cancel: 취소 요청이 없던 신청을 물리면 거부로 기록된다 (승인과 구분)', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
    prisma.v1TournamentRegistration.findUnique.mockResolvedValue(registrationRow({ status: 'confirmed' }));
    prisma.v1TournamentRegistration.update.mockResolvedValue(registrationRow({ status: 'cancelled' }));
    prisma.v1TournamentPayment.findUnique.mockResolvedValue(null);

    await service.cancel(opsAuth, 'reg-1', { reason: '자격 미달' });

    const { data } = prisma.v1TournamentRegistration.update.mock.calls[0][0];
    expect(data).toMatchObject({ cancelOutcome: 'rejected', adminCancelReason: '자격 미달' });
  });

  it('cancel: 리그라도 팀이 낸 취소 요청의 승인은 사유 없이 처리된다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
    prisma.v1TournamentRegistration.findUnique.mockResolvedValue(
      registrationRow({ status: 'cancel_requested', tournament: { title: '리그', kind: 'regular_league' } }),
    );
    prisma.v1TournamentRegistration.update.mockResolvedValue(registrationRow({ status: 'cancelled' }));
    prisma.v1TournamentPayment.findUnique.mockResolvedValue(null);

    await expect(service.cancel(opsAuth, 'reg-1', {})).resolves.toMatchObject({ status: 'cancelled' });
    expect(prisma.v1TournamentRegistration.update.mock.calls[0][0].data).toMatchObject({
      cancelOutcome: 'approved',
      adminCancelReason: null,
    });
  });

  it('cancel: 리그 거부는 사유가 없으면 400 — 팀에게 시즌을 못 뛰게 하는 조치다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
    prisma.v1TournamentRegistration.findUnique.mockResolvedValue(
      registrationRow({ status: 'confirmed', tournament: { title: '리그', kind: 'regular_league' } }),
    );

    await expect(service.cancel(opsAuth, 'reg-1', {})).rejects.toMatchObject({
      response: { code: 'LEAGUE_CANCEL_REASON_REQUIRED' },
    });
    // 막았으면 **아무것도 쓰지 않아야** 한다 — 던지기 전에 갱신이 나가면 사유 없는 취소가
    // 그대로 남는다.
    expect(prisma.v1TournamentRegistration.update).not.toHaveBeenCalled();
  });

  it('cancel: 공백만 있는 사유도 사유가 아니다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
    prisma.v1TournamentRegistration.findUnique.mockResolvedValue(
      registrationRow({ status: 'confirmed', tournament: { title: '리그', kind: 'regular_league' } }),
    );

    await expect(service.cancel(opsAuth, 'reg-1', { reason: '   ' })).rejects.toMatchObject({
      response: { code: 'LEAGUE_CANCEL_REASON_REQUIRED' },
    });
  });

  it('cancel: **대회**는 사유 없이도 그대로 취소된다 — 리그 규칙이 대회로 새면 안 된다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
    prisma.v1TournamentRegistration.findUnique.mockResolvedValue(registrationRow({ status: 'cancel_requested' }));
    prisma.v1TournamentRegistration.update.mockResolvedValue(registrationRow({ status: 'cancelled' }));
    prisma.v1TournamentPayment.findUnique.mockResolvedValue(null);

    await expect(service.cancel(opsAuth, 'reg-1', {})).resolves.toMatchObject({ status: 'cancelled' });
  });

  it('cancel: already-refunded payment is not double-cancelled', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
    prisma.v1TournamentRegistration.findUnique.mockResolvedValue(registrationRow({ status: 'confirmed' }));
    prisma.v1TournamentRegistration.update.mockResolvedValue(registrationRow({ status: 'cancelled' }));
    prisma.v1TournamentPayment.findUnique.mockResolvedValue(paymentRow({ status: 'refunded' }));

    await service.cancel(opsAuth, 'reg-1', {});

    // Payment already refunded — should NOT call payment.update
    expect(prisma.v1TournamentPayment.update).not.toHaveBeenCalled();
  });

  // ─── roster lock / unlock ───────────────────────────────────────────────────

  it('rosterLock: non-confirmed registration → 409 REGISTRATION_NOT_CONFIRMED', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
    prisma.v1TournamentRegistration.findUnique.mockResolvedValue(registrationRow({ status: 'waitlisted' }));
    await expect(service.rosterLock(opsAuth, 'reg-1', {})).rejects.toMatchObject({
      response: { code: 'REGISTRATION_NOT_CONFIRMED' },
    });
  });

  it('rosterLock: confirmed → rosterLockedAt set + audit log', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
    prisma.v1TournamentRegistration.findUnique.mockResolvedValue(registrationRow({ status: 'confirmed' }));
    const lockedAt = new Date();
    prisma.v1TournamentRegistration.update.mockResolvedValue(registrationRow({ status: 'confirmed', rosterLockedAt: lockedAt }));
    prisma.v1TournamentPayment.findUnique.mockResolvedValue(null);

    const result = await service.rosterLock(opsAuth, 'reg-1', { note: '명단 잠금' });

    expect(result.rosterLockedAt).toBe(lockedAt.toISOString());
    expect(prisma.v1AdminActionLog.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ action: 'registration.roster_lock' }) }),
    );
    const resync = prisma.$executeRaw.mock.calls.filter((call: unknown[]) => call[5] === 'COMPETITION_ROSTER_RESYNC');
    expect(resync.map((call: unknown[]) => JSON.parse(String(call[6])))).toEqual([
      { scope: 'competitionTeam', competitionId: registrationRow().tournamentId, teamId: registrationRow().teamId },
    ]);
  });

  it('rosterLock: mixed quota failure returns counts and does not lock', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
    prisma.v1TournamentRegistration.findUnique.mockResolvedValue(
      registrationRow({ status: 'confirmed' }),
    );
    prisma.v1Tournament.findFirst.mockResolvedValue({
      genderCategory: 'mixed',
      genderMinMale: 2,
      genderMaxMale: 4,
      genderMinFemale: 2,
      genderMaxFemale: 4,
    });
    prisma.v1TournamentPlayer.findMany.mockResolvedValue([
      { genderSnapshot: 'male' },
      { genderSnapshot: 'male' },
      { genderSnapshot: 'male' },
      { genderSnapshot: 'male' },
      { genderSnapshot: 'male' },
      { genderSnapshot: 'female' },
    ]);

    await expect(service.rosterLock(opsAuth, 'reg-1', {})).rejects.toMatchObject({
      response: {
        code: 'TOURNAMENT_GENDER_QUOTA_NOT_MET',
        details: {
          male: { count: 5, min: 2, max: 4, ok: false },
          female: { count: 1, min: 2, max: 4, ok: false },
        },
      },
    });
    expect(prisma.v1TournamentRegistration.update).not.toHaveBeenCalled();
  });

  it('rosterLock: mixed quota success locks inside the serialized transaction', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
    prisma.v1TournamentRegistration.findUnique.mockResolvedValue(
      registrationRow({ status: 'confirmed' }),
    );
    prisma.v1Tournament.findFirst.mockResolvedValue({
      genderCategory: 'mixed',
      genderMinMale: 2,
      genderMaxMale: 4,
      genderMinFemale: 2,
      genderMaxFemale: 4,
    });
    prisma.v1TournamentPlayer.findMany.mockResolvedValue([
      { genderSnapshot: 'male' },
      { genderSnapshot: 'male' },
      { genderSnapshot: 'female' },
      { genderSnapshot: 'female' },
    ]);
    const lockedAt = new Date();
    prisma.v1TournamentRegistration.update.mockResolvedValue(
      registrationRow({ status: 'confirmed', rosterLockedAt: lockedAt }),
    );
    prisma.v1TournamentPayment.findUnique.mockResolvedValue(null);

    await expect(service.rosterLock(opsAuth, 'reg-1', {})).resolves.toMatchObject({
      rosterLockedAt: lockedAt.toISOString(),
    });
    expect(prisma.$queryRaw).toHaveBeenCalled();
  });

  it('rosterUnlock: removes rosterLockedAt', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
    prisma.v1TournamentRegistration.findUnique.mockResolvedValue(registrationRow({ status: 'confirmed', rosterLockedAt: new Date() }));
    prisma.v1TournamentRegistration.update.mockResolvedValue(registrationRow({ status: 'confirmed', rosterLockedAt: null }));
    prisma.v1TournamentPayment.findUnique.mockResolvedValue(null);

    const result = await service.rosterUnlock(opsAuth, 'reg-1');
    expect(result.rosterLockedAt).toBeNull();
  });

  // ─── roster deadline override (grant / revoke) ─────────────────────────────

  it('grantRosterDeadlineOverride: sets rosterDeadlineOverrideAt + audit log', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
    prisma.v1TournamentRegistration.findUnique.mockResolvedValue(registrationRow({ status: 'confirmed' }));
    const overrideAt = new Date();
    prisma.v1TournamentRegistration.update.mockResolvedValue(
      registrationRow({ status: 'confirmed', rosterDeadlineOverrideAt: overrideAt }),
    );
    prisma.v1TournamentPayment.findUnique.mockResolvedValue(null);

    const result = await service.grantRosterDeadlineOverride(opsAuth, 'reg-1');

    expect(result.rosterDeadlineOverrideAt).toBe(overrideAt.toISOString());
    expect(prisma.v1AdminActionLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ action: 'registration.roster_deadline_override_grant' }),
      }),
    );
  });

  it('grantRosterDeadlineOverride: unknown registration → 404 REGISTRATION_NOT_FOUND', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
    prisma.v1TournamentRegistration.findUnique.mockResolvedValue(null);

    await expect(service.grantRosterDeadlineOverride(opsAuth, 'ghost-reg')).rejects.toMatchObject({
      response: { code: 'REGISTRATION_NOT_FOUND' },
    });
    expect(prisma.v1TournamentRegistration.update).not.toHaveBeenCalled();
  });

  it('revokeRosterDeadlineOverride: clears rosterDeadlineOverrideAt + audit log', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
    prisma.v1TournamentRegistration.findUnique.mockResolvedValue(
      registrationRow({ status: 'confirmed', rosterDeadlineOverrideAt: new Date() }),
    );
    prisma.v1TournamentRegistration.update.mockResolvedValue(
      registrationRow({ status: 'confirmed', rosterDeadlineOverrideAt: null }),
    );
    prisma.v1TournamentPayment.findUnique.mockResolvedValue(null);

    const result = await service.revokeRosterDeadlineOverride(opsAuth, 'reg-1');

    expect(result.rosterDeadlineOverrideAt).toBeNull();
    expect(prisma.v1AdminActionLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ action: 'registration.roster_deadline_override_revoke' }),
      }),
    );
  });

  it('revokeRosterDeadlineOverride: unknown registration → 404 REGISTRATION_NOT_FOUND', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
    prisma.v1TournamentRegistration.findUnique.mockResolvedValue(null);

    await expect(service.revokeRosterDeadlineOverride(opsAuth, 'ghost-reg')).rejects.toMatchObject({
      response: { code: 'REGISTRATION_NOT_FOUND' },
    });
    expect(prisma.v1TournamentRegistration.update).not.toHaveBeenCalled();
  });

  // ─── list ───────────────────────────────────────────────────────────────────

  // 대회 표면 봉쇄 — 리그 id 는 어드민 신청 목록으로 열리지 않는다.
  it('list: 리그 id 도 열린다 (D7) — 운영자가 리그 신청을 볼 수 있어야 확정할 수 있다', async () => {
    // 예전엔 여기서 404 로 막았다. 신청자 경로만 열고 이걸 닫아 두면 팀은 신청할 수 있는데
    // **운영자가 그 신청을 보지도 확정하지도 못한다** — 신청이 영영 미확정으로 쌓인다.
    prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
    prisma.v1Tournament.findFirst.mockImplementation(
      kindAwareFindFirst({ id: 'league-1', kind: 'regular_league' }),
    );
    prisma.v1TournamentRegistration.findMany.mockResolvedValue([]);

    await expect(service.list(opsAuth, 'league-1', {})).resolves.toBeDefined();
    expect(prisma.v1TournamentRegistration.findMany).toHaveBeenCalled();
  });

  // ─── 자동 확정 명단 표시 (FE-4, 결함 #21) ────────────────────────────────────
  //
  // 시즌 시작까지 명단을 안 낸 팀은 잡이 현재 멤버로 명단을 만들고 `rosterAutoConfirmedAt`
  // 을 남기는데, 그 값이 **어떤 응답에도 실리지 않아** 운영자가 "팀이 낸 명단" 과
  // "시스템이 만든 명단" 을 구분할 수 없었다.

  /** 신청 1건짜리 목록을 세팅한다. */
  function arrangeOneRegistration() {
    prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
    prisma.v1Tournament.findFirst.mockImplementation(
      kindAwareFindFirst({ id: 'league-1', kind: 'regular_league' }),
    );
    prisma.v1TournamentRegistration.findMany.mockResolvedValue([
      {
        id: 'reg-1',
        tournamentId: 'league-1',
        teamId: 'team-1',
        appliedByUserId: 'user-1',
        status: 'confirmed',
        depositorName: null,
        agreedRules: true,
        agreedPrivacy: true,
        agreedRefund: true,
        agreedMediaConsent: true,
        confirmedByAdminUserId: null,
        confirmedAt: null,
        rosterLockedAt: null,
        rosterDeadlineOverrideAt: null,
        cancelRequestedAt: null,
        cancelReason: null,
        adminCancelReason: null,
        cancelOutcome: null,
        createdAt: new Date('2026-08-01T00:00:00.000Z'),
        updatedAt: new Date('2026-08-01T00:00:00.000Z'),
        payment: null,
        team: { name: 'A팀' },
        _count: { players: 6 },
      },
    ]);
  }

  it('list: 자동 확정된 명단이면 그 시각을 함께 준다', async () => {
    arrangeOneRegistration();
    prisma.$queryRaw.mockResolvedValue([
      { id: 'reg-1', roster_auto_confirmed_at: new Date('2026-09-01T00:00:00.000Z') },
    ]);

    const result = await service.list(opsAuth, 'league-1', {});
    expect(result.items[0]).toMatchObject({
      id: 'reg-1',
      rosterAutoConfirmedAt: '2026-09-01T00:00:00.000Z',
    });
  });

  it('list: 팀이 직접 낸 명단은 null 이다 — 배지가 잘못 붙으면 안 된다', async () => {
    arrangeOneRegistration();
    // 자동 확정 행이 없으면 raw 조회가 빈 배열을 준다(쿼리가 `IS NOT NULL` 로 거른다).
    prisma.$queryRaw.mockResolvedValue([]);

    const result = await service.list(opsAuth, 'league-1', {});
    expect(result.items[0].rosterAutoConfirmedAt).toBeNull();
  });

  it('list: 팀 취소 사유와 어드민 사유·처리 결과를 각각 내려준다', async () => {
    arrangeOneRegistration();
    prisma.$queryRaw.mockResolvedValue([]);
    const [row] = await prisma.v1TournamentRegistration.findMany();
    prisma.v1TournamentRegistration.findMany.mockResolvedValue([
      { ...row, status: 'cancelled', cancelReason: '팀 사유', adminCancelReason: '어드민 사유', cancelOutcome: 'approved' },
    ]);

    const result = await service.list(opsAuth, 'league-1', {});
    expect(result.items[0]).toMatchObject({
      cancelReason: '팀 사유',
      adminCancelReason: '어드민 사유',
      cancelOutcome: 'approved',
    });
  });

  it('list: 신청이 하나도 없으면 자동 확정 조회를 아예 하지 않는다', async () => {
    // 빈 배열로 `= ANY(...)` 를 만들면 헛돈다 — 물어볼 것이 없으면 묻지 않는다.
    prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
    prisma.v1Tournament.findFirst.mockImplementation(
      kindAwareFindFirst({ id: 'league-1', kind: 'regular_league' }),
    );
    prisma.v1TournamentRegistration.findMany.mockResolvedValue([]);
    prisma.$queryRaw.mockClear();

    await service.list(opsAuth, 'league-1', {});
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('list: 없는 id 는 여전히 404 — 조회가 사라진 것은 아니다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
    prisma.v1Tournament.findFirst.mockImplementation(kindAwareFindFirst(null));
    prisma.v1TournamentRegistration.findMany.mockResolvedValue([]);

    await expect(service.list(opsAuth, 'missing-1', {})).rejects.toMatchObject({
      response: { code: 'TOURNAMENT_NOT_FOUND' },
    });
    expect(prisma.v1TournamentRegistration.findMany).not.toHaveBeenCalled();
  });

  it('list: 대회 id 와 kind=null(R1 이전 행)은 그대로 열린다', async () => {
    for (const kind of ['regular_tournament', null]) {
      jest.clearAllMocks();
      prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
      prisma.v1Tournament.findFirst.mockImplementation(
        kindAwareFindFirst({ id: 'tournament-1', kind }),
      );
      prisma.v1TournamentRegistration.findMany.mockResolvedValue([]);
      await expect(service.list(opsAuth, 'tournament-1', {})).resolves.toBeDefined();
    }
  });

  it('list: tournament not found → 404', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
    prisma.v1Tournament.findFirst.mockResolvedValue(null);
    await expect(service.list(opsAuth, 'ghost-tournament', {})).rejects.toThrow(NotFoundException);
  });

  it('list: returns items with payment + playerCount + pageInfo', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
    prisma.v1Tournament.findFirst.mockResolvedValue({ id: 'tournament-1' });
    const row = {
      ...registrationRow(),
      payment: paymentRow({ status: 'paid' }),
      _count: { players: 7 },
    };
    prisma.v1TournamentRegistration.findMany.mockResolvedValue([row]);

    const result = await service.list(opsAuth, 'tournament-1', { limit: 20 });

    expect(result.items[0]).toMatchObject({
      id: 'reg-1',
      playerCount: 7,
      payment: { method: 'bank_transfer', status: 'paid', amount: 120000 },
    });
    expect(result.pageInfo).toMatchObject({ hasNext: false, nextCursor: null });
  });

  it('list: defaults to limit 20, accepts limit=200, and caps internal limit at 200', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
    prisma.v1Tournament.findFirst.mockResolvedValue({ id: 'tournament-1' });
    prisma.v1TournamentRegistration.findMany.mockResolvedValue([]);

    await service.list(opsAuth, 'tournament-1', {});
    expect(prisma.v1TournamentRegistration.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ take: 21 }),
    );

    await service.list(opsAuth, 'tournament-1', { limit: 200 });
    expect(prisma.v1TournamentRegistration.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ take: 201 }),
    );

    await service.list(opsAuth, 'tournament-1', { limit: 250 });
    expect(prisma.v1TournamentRegistration.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ take: 201 }),
    );
  });

  it('AdminRegistrationListQueryDto: accepts limit=200 and rejects limit=201', async () => {
    const valid = plainToInstance(AdminRegistrationListQueryDto, { limit: '200' });
    await expect(validate(valid)).resolves.toHaveLength(0);
    expect(valid.limit).toBe(200);

    const tooLarge = plainToInstance(AdminRegistrationListQueryDto, { limit: '201' });
    const errors = await validate(tooLarge);
    expect(errors.some((error) => error.property === 'limit')).toBe(true);
  });

  // ─── notification emissions ──────────────────────────────────────────────────

  it('confirmPayment: emits tournament_payment_confirmed to registrant', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
    prisma.v1TournamentRegistration.findUnique.mockResolvedValue(
      registrationRow({ status: 'awaiting_payment', appliedByUserId: 'manager-user', tournamentId: 'tournament-1' }),
    );
    prisma.v1TournamentPayment.findUnique.mockResolvedValue(paymentRow({ status: 'ready' }));
    prisma.v1TournamentPayment.update.mockResolvedValue(paymentRow({ status: 'paid', paidAt: new Date() }));
    prisma.v1TournamentRegistration.update.mockResolvedValue(registrationRow({ status: 'payment_checking' }));

    await service.confirmPayment(opsAuth, 'reg-1', { note: '입금 확인' });

    expect(notifications.emitNotification).toHaveBeenCalledWith(
      'manager-user',
      'tournament_payment_confirmed',
      'tournament-1',
      expect.stringContaining('테스트대회" 대회 운영진'),
      { competitionKind: 'regular_tournament' },
    );
  });

  it('정규 리그 신청의 입금 확인 알림은 본문과 종류 표시를 리그 기준으로 보낸다', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
    prisma.v1TournamentRegistration.findUnique.mockResolvedValue(
      registrationRow({
        status: 'awaiting_payment',
        appliedByUserId: 'manager-user',
        tournament: { title: '테스트리그', kind: 'regular_league' },
      }),
    );
    prisma.v1TournamentPayment.findUnique.mockResolvedValue(paymentRow({ status: 'ready' }));
    prisma.v1TournamentPayment.update.mockResolvedValue(paymentRow({ status: 'paid', paidAt: new Date() }));
    prisma.v1TournamentRegistration.update.mockResolvedValue(registrationRow({ status: 'payment_checking' }));

    await service.confirmPayment(opsAuth, 'reg-1', { note: '입금 확인' });

    expect(notifications.emitNotification).toHaveBeenCalledWith(
      'manager-user',
      'tournament_payment_confirmed',
      'tournament-1',
      '"테스트리그" 리그 운영진 확정을 기다려 주세요.',
      { competitionKind: 'regular_league' },
    );
  });

  it('confirm: decision=confirm emits tournament_registration_confirmed to registrant', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
    prisma.v1TournamentRegistration.findUnique.mockResolvedValue(
      registrationRow({ status: 'payment_checking', appliedByUserId: 'manager-user', tournamentId: 'tournament-1' }),
    );
    prisma.v1TournamentRegistration.update.mockResolvedValue(
      registrationRow({ status: 'confirmed', confirmedAt: new Date() }),
    );
    prisma.v1TournamentPayment.findUnique.mockResolvedValue(paymentRow({ status: 'paid' }));

    await service.confirm(opsAuth, 'reg-1', { decision: 'confirm' });

    expect(notifications.emitNotification).toHaveBeenCalledWith(
      'manager-user',
      'tournament_registration_confirmed',
      'tournament-1',
      expect.stringContaining('테스트대회" 대회 참가가'),
      { competitionKind: 'regular_tournament' },
    );
  });

  it('confirm: decision=waitlist emits tournament_registration_waitlisted to registrant', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
    prisma.v1TournamentRegistration.findUnique.mockResolvedValue(
      registrationRow({ status: 'paid', appliedByUserId: 'manager-user', tournamentId: 'tournament-1' }),
    );
    prisma.v1TournamentRegistration.update.mockResolvedValue(
      registrationRow({ status: 'waitlisted', confirmedAt: new Date() }),
    );
    prisma.v1TournamentPayment.findUnique.mockResolvedValue(paymentRow({ status: 'paid' }));

    await service.confirm(opsAuth, 'reg-1', { decision: 'waitlist' });

    expect(notifications.emitNotification).toHaveBeenCalledWith(
      'manager-user',
      'tournament_registration_waitlisted',
      'tournament-1',
      expect.stringContaining('테스트대회" 대회 대기자'),
      { competitionKind: 'regular_tournament' },
    );
  });

  it('cancel: emits tournament_registration_cancelled to registrant', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
    prisma.v1TournamentRegistration.findUnique.mockResolvedValue(
      registrationRow({ status: 'confirmed', appliedByUserId: 'manager-user', tournamentId: 'tournament-1' }),
    );
    prisma.v1TournamentRegistration.update.mockResolvedValue(registrationRow({ status: 'cancelled' }));
    prisma.v1TournamentPayment.findUnique.mockResolvedValue(paymentRow({ status: 'paid' }));
    prisma.v1TournamentPayment.update.mockResolvedValue(paymentRow({ status: 'cancelled', cancelledAt: new Date() }));

    await service.cancel(opsAuth, 'reg-1', { reason: '운영 취소' });

    expect(notifications.emitNotification).toHaveBeenCalledWith(
      'manager-user',
      'tournament_registration_cancelled',
      'tournament-1',
      expect.stringContaining('테스트대회" 대회 참가 신청'),
      { competitionKind: 'regular_tournament' },
    );
  });

  // MD-QA #79 — 팀을 여러 개 가진 팀장은 대회명만으로 어느 팀 신청인지, 왜 취소됐는지 알 수 없었다.
  describe('cancel 알림 본문은 팀명과 사유를 싣는다', () => {
    async function cancelWith(dto: { reason?: string }, row: Record<string, unknown> = {}) {
      prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
      prisma.v1TournamentRegistration.findUnique.mockResolvedValue(
        registrationRow({ status: 'confirmed', appliedByUserId: 'manager-user', tournamentId: 'tournament-1', ...row }),
      );
      prisma.v1TournamentRegistration.update.mockResolvedValue(registrationRow({ status: 'cancelled' }));
      prisma.v1TournamentPayment.findUnique.mockResolvedValue(null);
      await service.cancel(opsAuth, 'reg-1', dto);
      return notifications.emitNotification.mock.calls[0][3] as string;
    }

    it('팀명·대회명과 어드민이 적은 사유를 함께 보낸다', async () => {
      expect(await cancelWith({ reason: '입금 기한 초과' })).toBe(
        '"성수FC" 팀의 "테스트대회" 대회 참가 신청이 거부돼 취소됐어요. 사유: 입금 기한 초과',
      );
    });

    it('사유가 없으면 사유 문장을 붙이지 않는다', async () => {
      expect(await cancelWith({})).toBe('"성수FC" 팀의 "테스트대회" 대회 참가 신청이 거부돼 취소됐어요.');
    });

    it('어드민 사유가 공백뿐이면 없는 것으로 본다', async () => {
      expect(await cancelWith({ reason: '   ' })).toBe('"성수FC" 팀의 "테스트대회" 대회 참가 신청이 거부돼 취소됐어요.');
    });

    it('어드민이 사유를 안 적으면 팀이 취소 요청 때 남긴 사유를 쓴다', async () => {
      expect(await cancelWith({}, { status: 'cancel_requested', cancelReason: '일정이 겹쳐요' })).toBe(
        '"성수FC" 팀의 "테스트대회" 대회 참가 취소 요청이 승인됐어요. 사유: 일정이 겹쳐요',
      );
    });

    it('어드민 사유가 있으면 팀의 취소 요청 사유보다 우선한다', async () => {
      expect(await cancelWith({ reason: '운영 사정' }, { status: 'cancel_requested', cancelReason: '일정이 겹쳐요' })).toBe(
        '"성수FC" 팀의 "테스트대회" 대회 참가 취소 요청이 승인됐어요. 사유: 운영 사정',
      );
    });
  });

  it('confirm: alreadyProcessed idempotent path does NOT emit notification', async () => {
    prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
    prisma.v1TournamentRegistration.findUnique.mockResolvedValue(
      registrationRow({ status: 'confirmed', appliedByUserId: 'manager-user' }),
    );
    prisma.v1TournamentPayment.findUnique.mockResolvedValue(paymentRow({ status: 'paid' }));

    const result = await service.confirm(opsAuth, 'reg-1', { decision: 'confirm' });

    expect(result.alreadyProcessed).toBe(true);
    expect(notifications.emitNotification).not.toHaveBeenCalled();
  });

  describe('MD-QA #145 stale cancellation guards', () => {
    it.each(['confirm', 'waitlist'] as const)(
      'confirm: current %s target reached after preload is an idempotent no-op',
      async (decision) => {
        const targetStatus = decision === 'confirm' ? 'confirmed' : 'waitlisted';
        let currentRegistration = registrationRow({ status: 'payment_checking',
          tournament: { title: '리그', kind: 'regular_league' } });
        prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
        prisma.v1TournamentRegistration.findUnique.mockImplementation(async () => ({ ...currentRegistration }));
        prisma.v1TournamentRegistration.findFirst.mockImplementation(async ({ where }: { where: Prisma.V1TournamentRegistrationWhereInput }) =>
          where.id === 'reg-1' ? { ...currentRegistration } : null);
        prisma.v1TournamentPayment.findUnique.mockResolvedValue(paymentRow({ status: 'paid' }));
        prisma.v1Tournament.findFirst.mockImplementation(kindAwareFindFirst({
          id: 'tournament-1', kind: 'regular_league', teamCount: 8, maxTeams: 3,
          sportId: 'sport-futsal', seriesId: null, seasonNo: null,
        }));
        prisma.v1TournamentRegistration.count.mockResolvedValue(2);
        prisma.v1TournamentRegistration.update.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => {
          currentRegistration = registrationRow({ ...currentRegistration, ...data });
          return currentRegistration;
        });
        prisma.$transaction.mockImplementation(async (callback: (tx: typeof prisma) => Promise<unknown>) => {
          // Another valid decision already committed before this caller acquires the canonical lock.
          currentRegistration = registrationRow({ ...currentRegistration, status: targetStatus });
          return callback(prisma);
        });
        const result = await service.confirm(opsAuth, 'reg-1', { decision });
        expect(result).toMatchObject({ status: targetStatus, alreadyProcessed: true });
        expect(prisma.v1TournamentRegistration.update).not.toHaveBeenCalled();
        expect(prisma.v1TournamentPayment.update).not.toHaveBeenCalled();
        expect(prisma.v1AdminActionLog.create).not.toHaveBeenCalled();
        expect(prisma.v1StatusChangeLog.create).not.toHaveBeenCalled();
        expect(notifications.emitNotification).not.toHaveBeenCalled();
      },
    );

    it.each([
      ['payment_checking', 'confirm'], ['paid', 'confirm'],
      ['payment_checking', 'waitlist'], ['paid', 'waitlist'],
    ] as const)(
      'confirm: stale %s cannot apply %s after final admin cancellation even with room',
      async (sourceStatus, decision) => {
        // Given: a valid admin decision was preloaded before a competing final cancellation committed.
        let currentRegistration = registrationRow({ status: sourceStatus,
          tournament: { title: '리그', kind: 'regular_league' } });
        let currentPayment = paymentRow({ status: 'paid' });
        prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
        prisma.v1TournamentRegistration.findUnique.mockImplementation(async () => ({ ...currentRegistration }));
        prisma.v1TournamentRegistration.findFirst.mockImplementation(async ({ where }: { where: Prisma.V1TournamentRegistrationWhereInput }) =>
          where.id === 'reg-1' ? { ...currentRegistration } : null);
        prisma.v1TournamentPayment.findUnique.mockImplementation(async () => ({ ...currentPayment }));
        prisma.v1Tournament.findFirst.mockImplementation(kindAwareFindFirst({
          id: 'tournament-1', kind: 'regular_league', teamCount: 8, maxTeams: 3,
          sportId: 'sport-futsal', seriesId: null, seasonNo: null,
        }));
        prisma.v1TournamentRegistration.count.mockResolvedValue(2);
        prisma.v1TournamentRegistration.update.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => {
          currentRegistration = registrationRow({ ...currentRegistration, ...data });
          return currentRegistration;
        });
        prisma.$transaction.mockImplementation(async (callback: (tx: typeof prisma) => Promise<unknown>) => {
          currentRegistration = registrationRow({ ...currentRegistration, status: 'cancelled',
            cancelPreviousStatus: null, cancelOutcome: 'rejected' });
          currentPayment = paymentRow({ ...currentPayment, status: 'cancelled' });
          return callback(prisma);
        });
        // When / Then: available capacity must not authorize undoing the completed cancellation.
        await expect(service.confirm(opsAuth, 'reg-1', { decision })).rejects.toMatchObject({
          status: 409, response: { code: 'REGISTRATION_STATUS_INVALID' },
        });
        expect(currentRegistration.status).toBe('cancelled');
        expect(currentPayment.status).toBe('cancelled');
        expect(prisma.v1TournamentRegistration.update).not.toHaveBeenCalled();
        expect(prisma.v1TournamentPayment.update).not.toHaveBeenCalled();
        expect(prisma.v1AdminActionLog.create).not.toHaveBeenCalled();
        expect(prisma.v1StatusChangeLog.create).not.toHaveBeenCalled();
        expect(notifications.emitNotification).not.toHaveBeenCalled();
      },
    );

    it.each(['cancel_requested', 'cancelled'] as const)(
      'confirmPayment: stale awaiting_payment cannot resurrect %s after another team fills the last place',
      async (cancelledStatus) => {
        // Given: the real service preloads A's reservation and ready payment before another cancellation commits.
        let currentRegistration = registrationRow({
          status: 'awaiting_payment', tournament: { title: '리그', kind: 'regular_league' },
        });
        let currentPayment = paymentRow();
        prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
        prisma.v1TournamentRegistration.findUnique.mockImplementation(async () => ({ ...currentRegistration }));
        prisma.v1TournamentRegistration.findFirst.mockImplementation(async () => ({ ...currentRegistration }));
        prisma.v1TournamentPayment.findUnique.mockImplementation(async () => ({ ...currentPayment }));
        prisma.v1Tournament.findFirst.mockImplementation(kindAwareFindFirst({
          id: 'tournament-1', kind: 'regular_league', teamCount: 8, maxTeams: 3,
        }));
        prisma.v1TournamentRegistration.count.mockResolvedValue(3);
        prisma.v1TournamentRegistration.update.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => {
          currentRegistration = registrationRow({ ...currentRegistration, ...data });
          return currentRegistration;
        });
        prisma.v1TournamentPayment.update.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => {
          currentPayment = paymentRow({ ...currentPayment, ...data });
          return currentPayment;
        });
        prisma.$transaction.mockImplementation(async (callback: (tx: typeof prisma) => Promise<unknown>) => {
          // Team cancel-request preserves ready payment; admin cancellation also cancels its payment.
          currentRegistration = registrationRow({ ...currentRegistration, status: cancelledStatus,
            cancelPreviousStatus: cancelledStatus === 'cancel_requested' ? 'awaiting_payment' : null });
          currentPayment = paymentRow({ ...currentPayment, status: cancelledStatus === 'cancelled' ? 'cancelled' : 'ready' });
          return callback(prisma);
        });
        // When / Then: the stale operation must reject, preserving cancellation and B's third reservation.
        await expect(service.confirmPayment(opsAuth, 'reg-1', {})).rejects.toMatchObject({
          status: 409, response: { code: 'REGISTRATION_STATUS_INVALID' },
        });
        expect(currentRegistration.status).toBe(cancelledStatus);
        expect(currentPayment.status).toBe(cancelledStatus === 'cancelled' ? 'cancelled' : 'ready');
        expect(prisma.v1TournamentRegistration.update).not.toHaveBeenCalled();
        expect(prisma.v1TournamentPayment.update).not.toHaveBeenCalled();
        expect(prisma.v1AdminActionLog.create).not.toHaveBeenCalled();
        expect(prisma.v1StatusChangeLog.create).not.toHaveBeenCalled();
        expect(notifications.emitNotification).not.toHaveBeenCalled();
      },
    );

    it.each(['confirmed', 'awaiting_payment'] as const)(
      'rejectCancelRequest: stale cancel_requested cannot restore %s after final admin cancellation even with room',
      async (previousStatus) => {
        // Given: the cancellation approval wins after the old cancel-request was preloaded.
        let currentRegistration = registrationRow({ status: 'cancel_requested', cancelPreviousStatus: previousStatus,
          tournament: { title: '리그', kind: 'regular_league' } });
        prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
        prisma.v1TournamentRegistration.findUnique.mockImplementation(async () => ({ ...currentRegistration }));
        prisma.v1TournamentRegistration.findFirst.mockImplementation(async () => ({ ...currentRegistration }));
        prisma.v1TournamentPayment.findUnique.mockResolvedValue(paymentRow({ status: 'cancelled' }));
        prisma.v1Tournament.findFirst.mockImplementation(kindAwareFindFirst({
          id: 'tournament-1', kind: 'regular_league', teamCount: 8, maxTeams: 3,
        }));
        prisma.v1TournamentRegistration.count.mockResolvedValue(2);
        prisma.v1TournamentRegistration.update.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => {
          currentRegistration = registrationRow({ ...currentRegistration, ...data });
          return currentRegistration;
        });
        prisma.$transaction.mockImplementation(async (callback: (tx: typeof prisma) => Promise<unknown>) => {
          currentRegistration = registrationRow({ ...currentRegistration, status: 'cancelled',
            cancelPreviousStatus: null, cancelOutcome: 'approved' });
          return callback(prisma);
        });
        // When / Then: capacity availability cannot authorize undoing a completed cancellation.
        await expect(service.rejectCancelRequest(opsAuth, 'reg-1')).rejects.toMatchObject({
          status: 409, response: { code: 'NOT_CANCEL_REQUESTED' },
        });
        expect(currentRegistration.status).toBe('cancelled');
        expect(prisma.v1TournamentRegistration.update).not.toHaveBeenCalled();
        expect(prisma.v1TournamentPayment.update).not.toHaveBeenCalled();
        expect(prisma.v1AdminActionLog.create).not.toHaveBeenCalled();
        expect(prisma.v1StatusChangeLog.create).not.toHaveBeenCalled();
        expect(notifications.emitNotification).not.toHaveBeenCalled();
      },
    );
  });

  describe('MD-QA #145 — 리그 참가팀 정원', () => {
    it('confirm: 자신의 결제 대기 예약은 중복 계산하지 않고 확정한다', async () => {
      // Given: this payment-stage application already owns the third and final place.
      prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
      prisma.v1TournamentRegistration.findUnique.mockResolvedValue(registrationRow({
        status: 'payment_checking', tournament: { title: '리그', kind: 'regular_league' },
      }));
      prisma.v1Tournament.findFirst.mockImplementation(kindAwareFindFirst({
        id: 'tournament-1', kind: 'regular_league', teamCount: 8, maxTeams: 3, maxPlayers: 20,
        sportId: 'sport-futsal', seriesId: null, seasonNo: null,
      }));
      prisma.v1TournamentRegistration.count.mockImplementation(async ({ where }: { where: Prisma.V1TournamentRegistrationWhereInput }) =>
        typeof where.id === 'object' && where.id.not === 'reg-1' ? 2 : 3);
      prisma.v1TournamentRegistration.update.mockResolvedValue(registrationRow({ status: 'confirmed' }));
      // When: the actual admin mutation confirms the existing reservation.
      const result = await service.confirm(opsAuth, 'reg-1', { decision: 'confirm' });
      // Then: it succeeds without inventing a fourth place or a capacity error.
      expect(result).toMatchObject({ status: 'confirmed', alreadyProcessed: false });
      expect(prisma.v1AdminActionLog.create).toHaveBeenCalledTimes(1);
      expect(notifications.emitNotification).toHaveBeenCalledTimes(1);
    });

    it('confirm: payment-stage 예약이 찬 리그의 대기팀을 확정하지 않는다', async () => {
      // Given: all three slots are reserved, even though only two teams are confirmed.
      prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
      prisma.v1TournamentRegistration.findUnique.mockResolvedValue(registrationRow({
        status: 'waitlisted', tournament: { title: '리그', kind: 'regular_league' },
      }));
      prisma.v1Tournament.findFirst.mockImplementation(kindAwareFindFirst({
        id: 'tournament-1', kind: 'regular_league', teamCount: 8, maxTeams: 3, maxPlayers: 20,
        sportId: 'sport-futsal', seriesId: null, seasonNo: null,
      }));
      prisma.v1TournamentRegistration.count.mockImplementation(async ({ where }: { where: Prisma.V1TournamentRegistrationWhereInput }) =>
        where.status === 'confirmed' ? 2 : 3);
      prisma.v1TournamentRegistration.update.mockResolvedValue(registrationRow({ status: 'confirmed' }));
      // When / Then: actual confirm must reject without registration, audit or notification writes.
      await expect(service.confirm(opsAuth, 'reg-1', { decision: 'confirm' })).rejects.toMatchObject({
        response: { code: 'TOURNAMENT_CAPACITY_FULL' },
      });
      expect(prisma.v1TournamentRegistration.update).not.toHaveBeenCalled();
      expect(prisma.v1AdminActionLog.create).not.toHaveBeenCalled();
      expect(notifications.emitNotification).not.toHaveBeenCalled();
    });

    it('rejectCancelRequest: 찬 리그의 확정 상태를 복원하지 않는다', async () => {
      // Given: the request no longer holds capacity and another three teams reserve all slots.
      prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
      prisma.v1TournamentRegistration.findUnique.mockResolvedValue(registrationRow({
        status: 'cancel_requested', cancelPreviousStatus: 'confirmed',
        tournament: { title: '리그', kind: 'regular_league' },
      }));
      prisma.v1Tournament.findFirst.mockImplementation(kindAwareFindFirst({
        id: 'tournament-1', kind: 'regular_league', teamCount: 8, maxTeams: 3, maxPlayers: 20,
        sportId: 'sport-futsal', seriesId: null, seasonNo: null,
      }));
      prisma.v1TournamentRegistration.count.mockResolvedValue(3);
      prisma.v1TournamentRegistration.update.mockResolvedValue(registrationRow({ status: 'confirmed' }));
      // When / Then: actual reject-cancel cannot create another reservation.
      await expect(service.rejectCancelRequest(opsAuth, 'reg-1')).rejects.toMatchObject({
        response: { code: 'TOURNAMENT_CAPACITY_FULL' },
      });
      expect(prisma.v1TournamentRegistration.update).not.toHaveBeenCalled();
      expect(prisma.v1AdminActionLog.create).not.toHaveBeenCalled();
    });
  });
  // 성별 부문(QC1106 T4): 신청·제출을 통과해 들어온 옛 신청, 또는 확정 전에 그 성별 팀원이 나간 팀을 확정 단계에서 막는다.
  describe('confirm: 성별 부문의 팀 자격', () => {
    const maleOnlyTeam: FakeTeamMember[] = Array.from({ length: 5 }, () => ({ teamId: 'team-1', status: 'active', gender: 'male' }));

    function arrange(
      kind: 'regular_tournament' | 'regular_league',
      genderCategory: string | null,
      members: FakeTeamMember[],
      registrationStatus = 'payment_checking',
      teamGenderRule: string | null = '남',
    ) {
      prisma.v1AdminUser.findUnique.mockResolvedValue(opsAdminRecord);
      prisma.v1TournamentRegistration.findUnique.mockResolvedValue(
        registrationRow({ status: registrationStatus, tournament: { title: '테스트', kind } }),
      );
      prisma.v1TournamentRegistration.update.mockResolvedValue(registrationRow({ status: 'confirmed', confirmedAt: new Date() }));
      prisma.v1TournamentPayment.findUnique.mockResolvedValue(paymentRow({ status: 'paid' }));
      prisma.v1Tournament.findFirst.mockImplementation(
        kindAwareFindFirst({
          id: 'tournament-1', kind, teamCount: 8, maxTeams: null, genderCategory,
          sportId: 'sport-futsal', seriesId: null, seasonNo: null,
        }),
      );
      prisma.v1TeamMembership.count = teamMembershipCountFake(members);
      prisma.v1TeamProfile.findUnique = teamProfileGenderRuleFake({ 'team-1': teamGenderRule });
    }

    it('여성부 대회에 남성팀은 확정되지 않는다', async () => {
      arrange('regular_tournament', 'female', maleOnlyTeam);
      await expect(service.confirm(opsAuth, 'reg-1', { decision: 'confirm' })).rejects.toMatchObject({
        status: 409,
        response: { code: 'TEAM_GENDER_INELIGIBLE', message: '여성부 대회에는 남성팀이 참가할 수 없어요.' },
      });
      expect(prisma.v1TournamentRegistration.update).not.toHaveBeenCalled();
    });

    it('성별 무관 팀은 여성부에도 확정된다', async () => {
      arrange('regular_tournament', 'female', [...maleOnlyTeam, { teamId: 'team-1', status: 'active', gender: 'female' }], 'payment_checking', '성별 무관');
      await expect(service.confirm(opsAuth, 'reg-1', { decision: 'confirm' })).resolves.toMatchObject({ status: 'confirmed' });
    });

    it('팀 성별이 여성으로 설정된 팀은 팀원 프로필에 성별이 없어도 확정된다 — 신청을 받은 팀을 확정에서 다시 막지 않는다', async () => {
      arrange('regular_tournament', 'female', [{ teamId: 'team-1', status: 'active', gender: null }], 'payment_checking', '여');
      await expect(service.confirm(opsAuth, 'reg-1', { decision: 'confirm' })).resolves.toMatchObject({ status: 'confirmed' });
    });

    it('팀 성별이 남성으로 설정된 팀은 여성부 대회에서 확정되지 않는다', async () => {
      arrange('regular_tournament', 'female', [], 'payment_checking', '남');
      await expect(service.confirm(opsAuth, 'reg-1', { decision: 'confirm' })).rejects.toMatchObject({
        response: { code: 'TEAM_GENDER_INELIGIBLE' },
      });
    });

    it('여성 팀원의 탈퇴 상태와 무관하게 남성팀은 확정되지 않는다', async () => {
      arrange('regular_tournament', 'female', [...maleOnlyTeam, { teamId: 'team-1', status: 'left', gender: 'female' }]);
      await expect(service.confirm(opsAuth, 'reg-1', { decision: 'confirm' })).rejects.toMatchObject({
        response: { code: 'TEAM_GENDER_INELIGIBLE' },
      });
    });

    it('대기자를 확정으로 올릴 때도 같은 판정을 거친다', async () => {
      arrange('regular_tournament', 'female', maleOnlyTeam, 'waitlisted');
      await expect(service.confirm(opsAuth, 'reg-1', { decision: 'confirm' })).rejects.toMatchObject({
        response: { code: 'TEAM_GENDER_INELIGIBLE' },
      });
    });

    it('대기 처리는 막지 않는다 — 참가를 확정하는 일이 아니다', async () => {
      arrange('regular_tournament', 'female', maleOnlyTeam);
      prisma.v1TournamentRegistration.update.mockResolvedValue(registrationRow({ status: 'waitlisted' }));
      await expect(service.confirm(opsAuth, 'reg-1', { decision: 'waitlist' })).resolves.toMatchObject({ status: 'waitlisted' });
    });

    it.each([['mixed'], [null]])('부문이 %s 이면 남자 팀도 확정된다', async (genderCategory) => {
      arrange('regular_tournament', genderCategory, maleOnlyTeam);
      await expect(service.confirm(opsAuth, 'reg-1', { decision: 'confirm' })).resolves.toMatchObject({ status: 'confirmed' });
    });

    it('여성부 리그도 같은 판정이고 문구는 리그다', async () => {
      arrange('regular_league', 'female', maleOnlyTeam);
      await expect(service.confirm(opsAuth, 'reg-1', { decision: 'confirm' })).rejects.toMatchObject({
        status: 409,
        response: { code: 'TEAM_GENDER_INELIGIBLE', message: '여성부 리그에는 남성팀이 참가할 수 없어요.' },
      });
      expect(prisma.v1TournamentRegistration.update).not.toHaveBeenCalled();
    });

    it('성별 무관 팀은 여성부 리그에서도 확정된다', async () => {
      arrange('regular_league', 'female', [{ teamId: 'team-1', status: 'active', gender: 'female' }], 'payment_checking', '성별 무관');
      await expect(service.confirm(opsAuth, 'reg-1', { decision: 'confirm' })).resolves.toMatchObject({ status: 'confirmed' });
    });
  });
});
