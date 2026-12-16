import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { V1AuthUser } from '../auth/v1-auth-user';
import { NotificationsService, notificationPersonName } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { StartTeamDuesDto } from './dto/start-team-dues.dto';
import { dateOnly, dueDateFor, kstPeriod, periodsBetween, shiftPeriod } from './team-dues-period';

export { kstPeriod } from './team-dues-period';

type TeamRole = 'owner' | 'manager' | 'member';

/** 회비 탭이 한 번에 받는 요약. 시작 전이면 `setting` 이 null 이다. */
export type TeamDuesOverview = {
  teamId: string;
  started: boolean;
  /** 팀 정보에 적어 둔 월 회비(원). 시작 전 회원 화면의 「월 회비」 한 줄이 이 값을 쓴다. */
  membershipFee: number | null;
  viewer: {
    role: TeamRole;
    isTreasurer: boolean;
    /** 시작 전이고 팀장일 때만 true — 「회비 관리 시작하기」는 팀장만 한다. */
    canStart: boolean;
    /** 시작 뒤 팀장·총무만 true — 입금 확인·장부 쓰기 권한. 매니저는 보기만 한다. */
    canManage: boolean;
  };
  setting: {
    monthlyAmount: number;
    dueDay: number;
    bankName: string;
    accountNumber: string;
    accountHolder: string;
    openingBalance: number;
    treasurer: { userId: string; displayName: string } | null;
    firstPeriod: string;
    startedAt: string;
  } | null;
  /** 내 회비 — 시작 뒤 팀원 누구나(팀장·총무 포함). 시작 전이면 null. */
  me: TeamDuesMine | null;
  /** 이번 달 납부 현황 — 팀장·총무(canManage)만. 그 밖에는 null(남의 미납 여부는 팀장·총무만 본다). */
  board: TeamDuesBoard | null;
};

export type TeamDuesBillStatus = 'unpaid' | 'reported' | 'paid';

export type TeamDuesMine = {
  /** 이번 달(KST) 내 청구. 이번 달에 팀에 없었으면 null. */
  current: {
    billId: string;
    period: string;
    amount: number;
    dueDate: string;
    status: TeamDuesBillStatus;
    reportedAt: string | null;
    paidAt: string | null;
  } | null;
  /** 이번 달까지 최근 6달, 오래된 달부터. `none` = 회비 관리 전이거나 팀에 들어오기 전. */
  history: Array<{ period: string; status: TeamDuesBillStatus | 'none' }>;
};

export type TeamDuesBoardBill = {
  billId: string;
  userId: string;
  displayName: string;
  profileImageUrl: string | null;
  status: TeamDuesBillStatus;
  reportedAt: string | null;
  paidAt: string | null;
  /** 입금을 확인한 사람(팀장·총무). 확인 전이거나 그 사람이 탈퇴해 지워졌으면 null. */
  confirmedByName: string | null;
  isViewer: boolean;
};

export type TeamDuesBoard = {
  period: string;
  amount: number;
  dueDate: string;
  counts: Record<TeamDuesBillStatus, number>;
  /** 납부 완료 합계(원). */
  collected: number;
  /** 이번 달에 걷을 돈 전체(원) — 목록에 보이는 사람 수 × 금액. */
  expected: number;
  /** 확인 대기(이체한 순) → 미납(이름순) → 납부 완료(최근 확인 순). */
  bills: TeamDuesBoardBill[];
};

/** 내 납부 기록 동그라미 수. */
const HISTORY_MONTHS = 6;
/**
 * 조회 한 번에 만들 수 있는 가장 오래된 달. 회비 관리를 오래 전에 시작하고 몇 년 열지 않은 팀이 한 번에 수백 달을
 * 만들지 않게 막는다 — 2년보다 오래된 빈 달은 걷지 않은 것으로 둔다.
 */
const MAX_BACKFILL_MONTHS = 24;

const billSelect = {
  id: true,
  chargeId: true,
  userId: true,
  status: true,
  reportedAt: true,
  paidAt: true,
  user: { select: { profile: { select: { nickname: true, displayName: true, profileImageUrl: true } } } },
  confirmedBy: { select: { profile: { select: { nickname: true, displayName: true } } } },
} satisfies Prisma.V1TeamDuesBillSelect;

type BillRow = Prisma.V1TeamDuesBillGetPayload<{ select: typeof billSelect }>;
type ChargeRow = { id: string; period: string; amount: number; dueDate: Date };

function iso(value: Date | null): string | null {
  return value === null ? null : value.toISOString();
}

function billNotFound() {
  return new NotFoundException({ code: 'DUES_BILL_NOT_FOUND', message: '회비 납부 내역을 찾을 수 없어요.' });
}

function billStateChanged() {
  return new ConflictException({
    code: 'DUES_BILL_STATE_CHANGED',
    message: '그 사이 납부 상태가 바뀌었어요. 화면을 새로 보고 다시 해 주세요.',
  });
}

/** 알림 {title} — 「12월 회비 20,000원」. */
function chargeTitle(period: string, amount: number): string {
  return `${Number(period.slice(5))}월 회비 ${amount.toLocaleString('ko-KR')}원`;
}

const STATUS_ORDER: Record<TeamDuesBillStatus, number> = { reported: 0, unpaid: 1, paid: 2 };

function compareBoardBills(a: TeamDuesBoardBill, b: TeamDuesBoardBill): number {
  if (a.status !== b.status) return STATUS_ORDER[a.status] - STATUS_ORDER[b.status];
  if (a.status === 'reported') return (a.reportedAt ?? '').localeCompare(b.reportedAt ?? '');
  if (a.status === 'paid') return (b.paidAt ?? '').localeCompare(a.paidAt ?? '');
  return a.displayName.localeCompare(b.displayName, 'ko');
}

const settingSelect = {
  monthlyAmount: true,
  dueDay: true,
  bankName: true,
  accountNumber: true,
  accountHolder: true,
  openingBalance: true,
  treasurerUserId: true,
  firstPeriod: true,
  startedAt: true,
  treasurer: { select: { profile: { select: { nickname: true, displayName: true } } } },
} satisfies Prisma.V1TeamDuesSettingSelect;

type SettingRow = Prisma.V1TeamDuesSettingGetPayload<{ select: typeof settingSelect }>;

function badInput(field: string, message: string) {
  return new BadRequestException({ code: 'VALIDATION_FAILED', message, details: { field } });
}

function requiredText(value: string, field: string, label: string): string {
  const trimmed = value.trim();
  if (trimmed.length === 0) throw badInput(field, `${label}을 적어 주세요.`);
  return trimmed;
}

@Injectable()
export class TeamDuesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    @InjectPinoLogger(TeamDuesService.name) private readonly logger: PinoLogger,
  ) {}

  async getOverview(user: V1AuthUser, teamId: string): Promise<TeamDuesOverview> {
    const { team, role } = await this.loadTeamForMember(teamId, user.id);
    const setting = await this.prisma.v1TeamDuesSetting.findUnique({ where: { teamId }, select: settingSelect });
    const overview = await this.toOverview(teamId, user.id, role, team.profile?.membershipFee ?? null, setting);
    if (setting === null) return overview;
    return this.withBills(overview, teamId, user.id, setting);
  }

  /** 회원 「이체했어요」 — 내 미납 청구를 입금 확인 대기로. 팀장·총무(본인 제외)에게 매번 알린다. */
  async reportPayment(user: V1AuthUser, teamId: string, billId: string): Promise<TeamDuesOverview> {
    await this.loadStartedTeam(teamId, user.id);
    const bill = await this.findOwnBill(teamId, billId, user.id);
    const reportedAt = new Date();
    const { count } = await this.prisma.v1TeamDuesBill.updateMany({
      where: { id: bill.id, status: 'unpaid' },
      data: { status: 'reported', reportedAt },
    });
    if (count === 0) throw billStateChanged();
    this.notifyReported(teamId, user.id, bill.id, reportedAt);
    return this.getOverview(user, teamId);
  }

  /** 「이체했어요」 취소 — 확인 전이면 미납으로 되돌린다. 이미 확인됐으면 409. */
  async cancelReport(user: V1AuthUser, teamId: string, billId: string): Promise<TeamDuesOverview> {
    await this.loadStartedTeam(teamId, user.id);
    const bill = await this.findOwnBill(teamId, billId, user.id);
    const { count } = await this.prisma.v1TeamDuesBill.updateMany({
      where: { id: bill.id, status: 'reported' },
      data: { status: 'unpaid', reportedAt: null },
    });
    if (count === 0) throw billStateChanged();
    return this.getOverview(user, teamId);
  }

  /** 팀장·총무 「입금 확인」 — 미납이든 확인 대기든 납부 완료로. 낸 사람에게 알린다(본인이 확인했으면 안 보낸다). */
  async confirmPayment(user: V1AuthUser, teamId: string, billId: string): Promise<TeamDuesOverview> {
    await this.loadManager(teamId, user.id);
    const bill = await this.findTeamBill(teamId, billId);
    const paidAt = new Date();
    const { count } = await this.prisma.v1TeamDuesBill.updateMany({
      where: { id: bill.id, status: { in: ['unpaid', 'reported'] } },
      data: { status: 'paid', paidAt, confirmedByUserId: user.id },
    });
    if (count === 0) throw billStateChanged();
    if (bill.userId !== user.id) this.notifyConfirmed(teamId, bill.userId, bill.id, paidAt);
    return this.getOverview(user, teamId);
  }

  /** 입금 확인 되돌리기 — 회원이 「이체했어요」를 눌렀던 행은 확인 대기로, 아니면 미납으로 돌아간다. */
  async undoConfirm(user: V1AuthUser, teamId: string, billId: string): Promise<TeamDuesOverview> {
    await this.loadManager(teamId, user.id);
    const bill = await this.findTeamBill(teamId, billId);
    if (bill.status !== 'paid') throw billStateChanged();
    const { count } = await this.prisma.v1TeamDuesBill.updateMany({
      where: { id: bill.id, status: 'paid' },
      data: { status: bill.reportedAt === null ? 'unpaid' : 'reported', paidAt: null, confirmedByUserId: null },
    });
    if (count === 0) throw billStateChanged();
    return this.getOverview(user, teamId);
  }

  private async loadStartedTeam(teamId: string, userId: string) {
    const { role } = await this.loadTeamForMember(teamId, userId);
    const setting = await this.prisma.v1TeamDuesSetting.findUnique({
      where: { teamId },
      select: { treasurerUserId: true },
    });
    if (setting === null) {
      throw new ConflictException({ code: 'DUES_NOT_STARTED', message: '아직 회비 관리를 시작하지 않은 팀이에요.' });
    }
    return { role, treasurerUserId: setting.treasurerUserId };
  }

  /** 입금 확인은 팀장과 지금 팀에 있는 총무만 — 매니저는 보기만 한다. */
  private async loadManager(teamId: string, userId: string) {
    const { role, treasurerUserId } = await this.loadStartedTeam(teamId, userId);
    // loadTeamForMember 가 이미 본인이 활성 멤버인지 봤다 — 총무 id 가 본인이면 지금 팀에 있는 총무다.
    if (role !== 'owner' && treasurerUserId !== userId) {
      throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: '팀장과 총무만 입금을 확인할 수 있어요.' });
    }
  }

  private async findTeamBill(teamId: string, billId: string) {
    const bill = await this.prisma.v1TeamDuesBill.findFirst({
      where: { id: billId, teamId },
      select: { id: true, userId: true, status: true, reportedAt: true },
    });
    if (bill === null) throw billNotFound();
    return bill;
  }

  /** 남의 청구는 있어도 없다고 답한다 — 응답 차이로 다른 사람의 납부 내역 id 를 확인할 수 없게. */
  private async findOwnBill(teamId: string, billId: string, userId: string) {
    const bill = await this.findTeamBill(teamId, billId);
    if (bill.userId !== userId) throw billNotFound();
    return bill;
  }

  /**
   * 알림은 응답을 막지 않는다(fire-and-forget) — 상태는 이미 바뀌었으니 알림 조회·발송이 실패해도 요청은 성공이다.
   * 「이체했어요」는 취소 후 다시 눌러도 매번 알린다(사용자 결정 12-07): businessKey 에 누른 시각을 넣는다.
   */
  private notifyReported(teamId: string, reporterId: string, billId: string, reportedAt: Date): void {
    void (async () => {
      const context = await this.notificationContext(teamId, billId, reporterId);
      if (context === null) return;
      const recipients = await this.prisma.v1TeamMembership.findMany({
        where: {
          teamId,
          status: 'active',
          OR: [{ role: 'owner' }, ...(context.treasurerUserId === null ? [] : [{ userId: context.treasurerUserId }])],
        },
        select: { userId: true },
      });
      const userIds = recipients.map((r) => r.userId).filter((id) => id !== reporterId);
      if (userIds.length === 0) return;
      await this.notifications.emitNotificationToMany(userIds, 'team_dues_payment_reported', teamId, undefined, {
        vars: { name: context.name, team: context.team, title: context.title },
        businessKey: `team-dues-reported:${billId}:${reportedAt.getTime()}`,
      });
    })().catch((err: unknown) => this.logger.warn({ teamId, billId, err }, '회비 이체 알림 실패'));
  }

  /** 되돌렸다가 다시 확인하면 다시 알린다 — businessKey 에 확인 시각을 넣는다. */
  private notifyConfirmed(teamId: string, payerId: string, billId: string, paidAt: Date): void {
    void (async () => {
      const context = await this.notificationContext(teamId, billId, payerId);
      if (context === null) return;
      await this.notifications.emitNotificationToMany([payerId], 'team_dues_payment_confirmed', teamId, undefined, {
        vars: { team: context.team, title: context.title },
        businessKey: `team-dues-confirmed:${billId}:${paidAt.getTime()}`,
      });
    })().catch((err: unknown) => this.logger.warn({ teamId, billId, err }, '회비 확인 알림 실패'));
  }

  private async notificationContext(teamId: string, billId: string, personId: string) {
    const [team, bill, person, setting] = await Promise.all([
      this.prisma.v1Team.findUnique({ where: { id: teamId }, select: { name: true } }),
      this.prisma.v1TeamDuesBill.findUnique({ where: { id: billId }, select: { charge: { select: { period: true, amount: true } } } }),
      this.prisma.v1UserProfile.findUnique({ where: { userId: personId }, select: { nickname: true, displayName: true } }),
      this.prisma.v1TeamDuesSetting.findUnique({ where: { teamId }, select: { treasurerUserId: true } }),
    ]);
    if (team === null || bill === null) return null;
    return {
      team: team.name,
      title: chargeTitle(bill.charge.period, bill.charge.amount),
      name: notificationPersonName(person),
      treasurerUserId: setting?.treasurerUserId ?? null,
    };
  }

  /**
   * 회비 관리를 시작한 팀의 달별 청구와 사람별 납부 행을 맞춘다(조회 때 보정). 없는 달은 지금 월 회비로 만들고,
   * 그 달에 팀에 있던 활성 멤버(가입 달부터)에게 납부 행을 만든다. 여러 요청이 겹쳐도 unique + skipDuplicates 라
   * 한 번만 생긴다. 이미 만든 달의 금액은 바꾸지 않는다(그때 금액).
   */
  private async withBills(
    overview: TeamDuesOverview,
    teamId: string,
    viewerUserId: string,
    setting: SettingRow,
  ): Promise<TeamDuesOverview> {
    const current = kstPeriod(new Date());
    const earliest = shiftPeriod(current, -(MAX_BACKFILL_MONTHS - 1));
    const periods = periodsBetween(setting.firstPeriod > earliest ? setting.firstPeriod : earliest, current);

    let charges = await this.findCharges(teamId, periods);
    const missing = periods.filter((period) => !charges.some((c) => c.period === period));
    if (missing.length > 0) {
      await this.prisma.v1TeamDuesCharge.createMany({
        data: missing.map((period) => ({
          teamId,
          kind: 'monthly' as const,
          period,
          amount: setting.monthlyAmount,
          dueDate: dueDateFor(period, setting.dueDay),
        })),
        skipDuplicates: true,
      });
      charges = await this.findCharges(teamId, periods);
    }

    const members = await this.prisma.v1TeamMembership.findMany({
      where: { teamId, status: 'active' },
      select: { userId: true, joinedAt: true, createdAt: true },
    });
    const joinPeriod = new Map(members.map((m) => [m.userId, kstPeriod(m.joinedAt ?? m.createdAt)]));
    const chargeIds = charges.map((c) => c.id);
    let bills = await this.findBills(chargeIds);
    const have = new Set(bills.map((b) => `${b.chargeId}:${b.userId}`));
    const needed = charges.flatMap((charge) =>
      members
        .filter((m) => (joinPeriod.get(m.userId) ?? charge.period) <= charge.period && !have.has(`${charge.id}:${m.userId}`))
        .map((m) => ({ chargeId: charge.id, teamId, userId: m.userId })),
    );
    if (needed.length > 0) {
      await this.prisma.v1TeamDuesBill.createMany({ data: needed, skipDuplicates: true });
      bills = await this.findBills(chargeIds);
    }

    const me = this.buildMine(current, charges, bills, viewerUserId);
    const board = overview.viewer.canManage
      ? this.buildBoard(charges.find((c) => c.period === current) ?? null, bills, new Set(joinPeriod.keys()), viewerUserId)
      : null;
    return { ...overview, me, board };
  }

  private findCharges(teamId: string, periods: string[]): Promise<ChargeRow[]> {
    return this.prisma.v1TeamDuesCharge.findMany({
      where: { teamId, kind: 'monthly', period: { in: periods } },
      select: { id: true, period: true, amount: true, dueDate: true },
    });
  }

  private findBills(chargeIds: string[]): Promise<BillRow[]> {
    if (chargeIds.length === 0) return Promise.resolve([]);
    return this.prisma.v1TeamDuesBill.findMany({ where: { chargeId: { in: chargeIds } }, select: billSelect });
  }

  private buildMine(
    current: string,
    charges: ChargeRow[],
    bills: BillRow[],
    viewerUserId: string,
  ): TeamDuesMine {
    const mine = new Map<string, BillRow>();
    for (const bill of bills) {
      if (bill.userId !== viewerUserId) continue;
      const charge = charges.find((c) => c.id === bill.chargeId);
      if (charge !== undefined) mine.set(charge.period, bill);
    }
    const history = periodsBetween(shiftPeriod(current, -(HISTORY_MONTHS - 1)), current).map((period) => {
      // 납부 행이 없는 달 = 회비 관리 전이거나 팀에 들어오기 전.
      const bill = mine.get(period);
      return { period, status: bill === undefined ? ('none' as const) : bill.status };
    });
    const currentCharge = charges.find((c) => c.period === current);
    const currentBill = mine.get(current);
    return {
      current:
        currentCharge !== undefined && currentBill !== undefined
          ? {
              billId: currentBill.id,
              period: current,
              amount: currentCharge.amount,
              dueDate: dateOnly(currentCharge.dueDate),
              status: currentBill.status,
              reportedAt: iso(currentBill.reportedAt),
              paidAt: iso(currentBill.paidAt),
            }
          : null,
      history,
    };
  }

  /**
   * 팀을 떠난 사람의 미납·확인 대기는 목록과 합계에서 뺀다(사용자 결정 12-07). 낸 돈은 들어온 돈이라 납부 완료는
   * 떠났어도 남긴다.
   */
  private buildBoard(
    charge: ChargeRow | null,
    bills: BillRow[],
    activeUserIds: Set<string>,
    viewerUserId: string,
  ): TeamDuesBoard | null {
    if (charge === null) return null;
    const rows = bills
      .filter((b) => b.chargeId === charge.id && (b.status === 'paid' || activeUserIds.has(b.userId)))
      .map<TeamDuesBoardBill>((b) => ({
        billId: b.id,
        userId: b.userId,
        displayName: notificationPersonName(b.user.profile),
        profileImageUrl: b.user.profile?.profileImageUrl ?? null,
        status: b.status,
        reportedAt: iso(b.reportedAt),
        paidAt: iso(b.paidAt),
        confirmedByName: b.confirmedBy === null ? null : notificationPersonName(b.confirmedBy.profile),
        isViewer: b.userId === viewerUserId,
      }))
      .sort(compareBoardBills);
    const counts: Record<TeamDuesBillStatus, number> = { unpaid: 0, reported: 0, paid: 0 };
    for (const row of rows) counts[row.status] += 1;
    return {
      period: charge.period,
      amount: charge.amount,
      dueDate: dateOnly(charge.dueDate),
      counts,
      collected: counts.paid * charge.amount,
      expected: rows.length * charge.amount,
      bills: rows,
    };
  }


  async start(user: V1AuthUser, teamId: string, dto: StartTeamDuesDto): Promise<TeamDuesOverview> {
    const { role } = await this.loadTeamForMember(teamId, user.id);
    if (role !== 'owner') {
      throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: '팀장만 회비 관리를 시작할 수 있어요.' });
    }

    const bankName = requiredText(dto.bankName, 'bankName', '은행');
    const accountNumber = dto.accountNumber.trim();
    const accountHolder = requiredText(dto.accountHolder, 'accountHolder', '예금주');
    const treasurerUserId = dto.treasurerUserId ?? null;
    if (treasurerUserId !== null) {
      // 팀장은 이미 모든 권한이 있으니 자기 자신을 총무로 고르는 건 「총무 없음」과 같다 — 화면이 그 선택지를
      // 「없어요, 제가 할게요」로 따로 두므로 여기 들어오면 화면 버그다. 조용히 바꾸지 않고 거절한다.
      if (treasurerUserId === user.id) throw badInput('treasurerUserId', '팀장 말고 다른 팀원을 총무로 골라 주세요.');
      const treasurer = await this.prisma.v1TeamMembership.findFirst({
        where: { teamId, userId: treasurerUserId, status: 'active' },
        select: { id: true },
      });
      if (treasurer === null) throw badInput('treasurerUserId', '총무는 지금 팀에 있는 팀원 중에서 골라 주세요.');
    }

    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.v1TeamDuesSetting.create({
          data: {
            teamId,
            monthlyAmount: dto.monthlyAmount,
            dueDay: dto.dueDay,
            bankName,
            accountNumber,
            accountHolder,
            openingBalance: dto.openingBalance,
            treasurerUserId,
            firstPeriod: kstPeriod(new Date()),
            startedByUserId: user.id,
          },
        });
        // 시작한 뒤의 월 회비 기준은 회비 설정이다. 팀 정보의 월 회비 칸이 다른 금액을 말하지 않게 같이 맞춘다
        // (팀 프로필이 없는 팀이면 맞출 칸도 없다 — updateMany 가 0건으로 지나간다).
        await tx.v1TeamProfile.updateMany({ where: { teamId }, data: { membershipFee: dto.monthlyAmount } });
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException({ code: 'DUES_ALREADY_STARTED', message: '이미 회비 관리를 시작한 팀이에요.' });
      }
      throw error;
    }
    return this.getOverview(user, teamId);
  }

  /**
   * 회비 정보는 팀원에게만 보인다(계좌번호가 실려 있다). 팀이 없을 때만 404, 팀원이 아니면 언제나 같은 403 —
   * 응답 차이로 팀 존재 여부를 흘리지 않는 라인업 접근 규칙(`team-lineup-access.ts`)과 같다.
   */
  private async loadTeamForMember(teamId: string, userId: string) {
    const team = await this.prisma.v1Team.findFirst({
      where: { id: teamId, deletedAt: null },
      select: { id: true, profile: { select: { membershipFee: true } } },
    });
    if (team === null) throw new NotFoundException({ code: 'TEAM_NOT_FOUND', message: '팀을 찾을 수 없어요.' });
    const membership = await this.prisma.v1TeamMembership.findFirst({
      where: { teamId, userId, status: 'active' },
      select: { role: true },
    });
    if (membership === null) {
      throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: '팀원만 볼 수 있어요.' });
    }
    return { team, role: membership.role as TeamRole };
  }

  private async toOverview(
    teamId: string,
    viewerUserId: string,
    role: TeamRole,
    membershipFee: number | null,
    setting: SettingRow | null,
  ): Promise<TeamDuesOverview> {
    if (setting === null) {
      return {
        teamId,
        started: false,
        membershipFee,
        viewer: { role, isTreasurer: false, canStart: role === 'owner', canManage: false },
        setting: null,
        me: null,
        board: null,
      };
    }
    // 총무가 팀을 떠났으면 행에 id 가 남아 있어도 총무가 아니다 — 떠난 사람이 계속 입금을 확인하면 안 된다.
    const treasurerActive =
      setting.treasurerUserId !== null &&
      (await this.prisma.v1TeamMembership.findFirst({
        where: { teamId, userId: setting.treasurerUserId, status: 'active' },
        select: { id: true },
      })) !== null;
    const isTreasurer = treasurerActive && setting.treasurerUserId === viewerUserId;
    const profile = setting.treasurer?.profile;
    return {
      teamId,
      started: true,
      membershipFee,
      viewer: { role, isTreasurer, canStart: false, canManage: role === 'owner' || isTreasurer },
      setting: {
        monthlyAmount: setting.monthlyAmount,
        dueDay: setting.dueDay,
        bankName: setting.bankName,
        accountNumber: setting.accountNumber,
        accountHolder: setting.accountHolder,
        openingBalance: setting.openingBalance,
        treasurer:
          treasurerActive && setting.treasurerUserId !== null
            ? { userId: setting.treasurerUserId, displayName: profile?.nickname ?? profile?.displayName ?? '총무' }
            : null,
        firstPeriod: setting.firstPeriod,
        startedAt: setting.startedAt.toISOString(),
      },
      me: null,
      board: null,
    };
  }
}
