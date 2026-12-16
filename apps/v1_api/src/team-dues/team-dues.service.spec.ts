import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { kstPeriod, TeamDuesService } from './team-dues.service';

type Charge = { id: string; teamId: string; kind: string; period: string; amount: number; dueDate: Date };
type Bill = {
  id: string;
  chargeId: string;
  teamId: string;
  userId: string;
  status: 'unpaid' | 'reported' | 'paid';
  reportedAt: Date | null;
  paidAt: Date | null;
  confirmedByUserId: string | null;
};

function matchesStatus(bill: Bill, status: any): boolean {
  if (status === undefined) return true;
  if (typeof status === 'string') return bill.status === status;
  return status.in.includes(bill.status);
}

// 이 레포의 유닛 테스트 관례: Prisma 는 전체 jest.fn() mock. 실 DB 를 쓰지 않는다.
// 청구·납부 행은 서비스가 만들고 다시 읽으므로 메모리 표로 흉내 낸다.
function makePrisma() {
  const charges: Charge[] = [];
  const bills: Bill[] = [];
  const prisma: any = {
    charges,
    bills,
    members: {} as Record<string, { role: string; joinedAt: Date | null; createdAt: Date }>,
    v1Team: {
      findFirst: jest.fn().mockResolvedValue({ id: 'team-1', profile: { membershipFee: 20000 } }),
      findUnique: jest.fn().mockResolvedValue({ name: '마포 FC' }),
    },
    v1TeamMembership: {
      findFirst: jest.fn(),
      findMany: jest.fn().mockImplementation(async ({ where }: any) =>
        Object.entries(prisma.members)
          .filter(([userId, m]: [string, any]) =>
            where.OR === undefined
              ? true
              : where.OR.some((cond: any) => (cond.role !== undefined && cond.role === m.role) || cond.userId === userId),
          )
          .map(([userId, m]: [string, any]) => ({ userId, joinedAt: m.joinedAt, createdAt: m.createdAt })),
      ),
    },
    v1TeamDuesSetting: { findUnique: jest.fn().mockResolvedValue(null), create: jest.fn() },
    v1TeamProfile: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    v1UserProfile: {
      findUnique: jest.fn().mockImplementation(async ({ where }: any) => ({ nickname: `닉-${where.userId}`, displayName: null })),
    },
    v1TeamDuesCharge: {
      findMany: jest.fn().mockImplementation(async ({ where }: any) =>
        charges.filter((c) => c.teamId === where.teamId && where.period.in.includes(c.period)),
      ),
      createMany: jest.fn().mockImplementation(async ({ data }: any) => {
        for (const row of data) {
          if (charges.some((c) => c.teamId === row.teamId && c.period === row.period)) continue;
          charges.push({ id: `charge-${row.period}`, ...row });
        }
        return { count: data.length };
      }),
    },
    v1TeamDuesBill: {
      findMany: jest.fn().mockImplementation(async ({ where }: any) =>
        bills
          .filter((b) => where.chargeId.in.includes(b.chargeId))
          .map((b) => ({
            ...b,
            user: { profile: { nickname: `닉-${b.userId}`, displayName: null, profileImageUrl: null } },
            confirmedBy: b.confirmedByUserId === null ? null : { profile: { nickname: `닉-${b.confirmedByUserId}`, displayName: null } },
          })),
      ),
      createMany: jest.fn().mockImplementation(async ({ data }: any) => {
        for (const row of data) {
          if (bills.some((b) => b.chargeId === row.chargeId && b.userId === row.userId)) continue;
          bills.push({
            id: `bill-${row.chargeId.slice(7)}-${row.userId}`,
            status: 'unpaid',
            reportedAt: null,
            paidAt: null,
            confirmedByUserId: null,
            ...row,
          });
        }
        return { count: data.length };
      }),
      findFirst: jest.fn().mockImplementation(
        async ({ where }: any) => bills.find((b) => b.id === where.id && b.teamId === where.teamId) ?? null,
      ),
      findUnique: jest.fn().mockImplementation(async ({ where }: any) => {
        const bill = bills.find((b) => b.id === where.id);
        const charge = charges.find((c) => c.id === bill?.chargeId);
        return bill && charge ? { charge: { period: charge.period, amount: charge.amount } } : null;
      }),
      updateMany: jest.fn().mockImplementation(async ({ where, data }: any) => {
        const hit = bills.filter((b) => b.id === where.id && matchesStatus(b, where.status));
        for (const bill of hit) Object.assign(bill, data);
        return { count: hit.length };
      }),
    },
  };
  prisma.$transaction = jest.fn().mockImplementation((cb: any) => cb(prisma));
  return prisma;
}

const notifications = () => ({ emitNotificationToMany: jest.fn().mockResolvedValue(undefined) });
const logger = { warn: jest.fn() } as any;

function svc(prisma: any, notify: any = notifications()) {
  return new TeamDuesService(prisma, notify, logger);
}

/** userId → 활성 멤버 역할. 표에 없으면 비회원(null). 가입 시각을 주지 않으면 2026-01 가입. */
function membersAre(
  prisma: any,
  roles: Record<string, 'owner' | 'manager' | 'member'>,
  joined: Record<string, string> = {},
) {
  prisma.members = Object.fromEntries(
    Object.entries(roles).map(([userId, role]) => [
      userId,
      { role, joinedAt: joined[userId] ? new Date(joined[userId]) : null, createdAt: new Date('2026-01-05T00:00:00.000Z') },
    ]),
  );
  prisma.v1TeamMembership.findFirst.mockImplementation(async ({ where }: any) => {
    const role = roles[where.userId];
    return role ? { id: `m-${where.userId}`, role } : null;
  });
}

/** 알림은 fire-and-forget 이라 응답 뒤에 나간다 — 남은 비동기 작업을 비운다. */
const flush = () => new Promise((resolve) => setImmediate(resolve));

const owner = { id: 'owner-1' } as any;
const member = { id: 'member-1' } as any;
const manager = { id: 'manager-1' } as any;

const startedRow = {
  monthlyAmount: 20000,
  dueDay: 10,
  bankName: '카카오뱅크',
  accountNumber: '3333-01-2345678',
  accountHolder: '김총무',
  openingBalance: 350000,
  treasurerUserId: 'member-1',
  firstPeriod: '2026-12',
  startedAt: new Date('2026-12-07T01:00:00.000Z'),
  treasurer: { profile: { nickname: '수용1팀원1', displayName: null } },
};

const validDto = {
  monthlyAmount: 20000,
  dueDay: 10,
  bankName: ' 카카오뱅크 ',
  accountNumber: '3333-01-2345678',
  accountHolder: '김총무',
  openingBalance: 350000,
  treasurerUserId: 'member-1',
};

describe('kstPeriod', () => {
  it('KST 달로 센다 — UTC 11월 30일 15시는 KST 12월 1일 0시', () => {
    expect(kstPeriod(new Date('2026-11-30T14:59:59.000Z'))).toBe('2026-11');
    expect(kstPeriod(new Date('2026-11-30T15:00:00.000Z'))).toBe('2026-12');
  });
});

describe('TeamDuesService.getOverview', () => {
  it('팀이 없으면 404, 팀원이 아니면 403(계좌번호가 실린 응답이라 팀원만)', async () => {
    const prisma = makePrisma();
    prisma.v1Team.findFirst.mockResolvedValueOnce(null);
    await expect(svc(prisma).getOverview(owner, 'team-x')).rejects.toBeInstanceOf(NotFoundException);

    membersAre(prisma, {});
    await expect(svc(prisma).getOverview(member, 'team-1')).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.v1TeamDuesSetting.findUnique).not.toHaveBeenCalled();
  });

  it('시작 전: 팀장만 canStart, 팀 정보 월 회비를 함께 준다', async () => {
    const prisma = makePrisma();
    membersAre(prisma, { 'owner-1': 'owner', 'manager-1': 'manager', 'member-1': 'member' });
    const service = svc(prisma);

    const forOwner = await service.getOverview(owner, 'team-1');
    expect(forOwner).toEqual({
      teamId: 'team-1',
      started: false,
      membershipFee: 20000,
      viewer: { role: 'owner', isTreasurer: false, canStart: true, canManage: false },
      setting: null,
      me: null,
      board: null,
    });
    expect((await service.getOverview(manager, 'team-1')).viewer.canStart).toBe(false);
    expect((await service.getOverview(member, 'team-1')).viewer.canStart).toBe(false);
  });

  it('시작 뒤: 팀장·총무만 canManage, 매니저는 보기만', async () => {
    const prisma = makePrisma();
    prisma.v1TeamDuesSetting.findUnique.mockResolvedValue(startedRow);
    membersAre(prisma, { 'owner-1': 'owner', 'manager-1': 'manager', 'member-1': 'member' });
    const service = svc(prisma);

    const forTreasurer = await service.getOverview(member, 'team-1');
    expect(forTreasurer.viewer).toEqual({ role: 'member', isTreasurer: true, canStart: false, canManage: true });
    expect(forTreasurer.setting).toEqual({
      monthlyAmount: 20000,
      dueDay: 10,
      bankName: '카카오뱅크',
      accountNumber: '3333-01-2345678',
      accountHolder: '김총무',
      openingBalance: 350000,
      treasurer: { userId: 'member-1', displayName: '수용1팀원1' },
      firstPeriod: '2026-12',
      startedAt: '2026-12-07T01:00:00.000Z',
    });
    expect((await service.getOverview(owner, 'team-1')).viewer).toEqual({ role: 'owner', isTreasurer: false, canStart: false, canManage: true });
    expect((await service.getOverview(manager, 'team-1')).viewer).toEqual({ role: 'manager', isTreasurer: false, canStart: false, canManage: false });
  });

  it('총무가 팀을 떠났으면 총무 없음 — 떠난 사람에게 관리 권한이 남지 않는다', async () => {
    const prisma = makePrisma();
    prisma.v1TeamDuesSetting.findUnique.mockResolvedValue(startedRow);
    membersAre(prisma, { 'owner-1': 'owner' });
    const overview = await svc(prisma).getOverview(owner, 'team-1');
    expect(overview.setting?.treasurer).toBeNull();
    expect(overview.viewer.canManage).toBe(true);
  });
});

describe('TeamDuesService.start', () => {
  beforeEach(() => jest.useFakeTimers().setSystemTime(new Date('2026-11-30T16:00:00.000Z')));
  afterEach(() => jest.useRealTimers());

  it('팀장이 아니면 403 — 매니저도 시작할 수 없다', async () => {
    const prisma = makePrisma();
    membersAre(prisma, { 'manager-1': 'manager' });
    await expect(svc(prisma).start(manager, 'team-1', validDto)).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.v1TeamDuesSetting.create).not.toHaveBeenCalled();
  });

  it('설정을 만들고 팀 정보 월 회비를 같은 금액으로 맞춘다 — 시작 달은 KST', async () => {
    const prisma = makePrisma();
    membersAre(prisma, { 'owner-1': 'owner', 'member-1': 'member' });
    prisma.v1TeamDuesSetting.findUnique.mockResolvedValue(null);
    await svc(prisma).start(owner, 'team-1', { ...validDto, monthlyAmount: 25000 });

    expect(prisma.v1TeamDuesSetting.create).toHaveBeenCalledWith({
      data: {
        teamId: 'team-1',
        monthlyAmount: 25000,
        dueDay: 10,
        bankName: '카카오뱅크',
        accountNumber: '3333-01-2345678',
        accountHolder: '김총무',
        openingBalance: 350000,
        treasurerUserId: 'member-1',
        firstPeriod: '2026-12',
        startedByUserId: 'owner-1',
      },
    });
    expect(prisma.v1TeamProfile.updateMany).toHaveBeenCalledWith({ where: { teamId: 'team-1' }, data: { membershipFee: 25000 } });
  });

  it('총무 없이도 시작할 수 있다', async () => {
    const prisma = makePrisma();
    membersAre(prisma, { 'owner-1': 'owner' });
    await svc(prisma).start(owner, 'team-1', { ...validDto, treasurerUserId: null });
    expect(prisma.v1TeamDuesSetting.create.mock.calls[0][0].data.treasurerUserId).toBeNull();
  });

  it.each([
    ['팀장 자신', 'owner-1'],
    ['팀에 없는 사람', 'stranger-1'],
  ])('총무가 %s이면 400', async (_label, treasurerUserId) => {
    const prisma = makePrisma();
    membersAre(prisma, { 'owner-1': 'owner' });
    await expect(svc(prisma).start(owner, 'team-1', { ...validDto, treasurerUserId })).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.v1TeamDuesSetting.create).not.toHaveBeenCalled();
  });

  it('은행·예금주가 공백뿐이면 400', async () => {
    const prisma = makePrisma();
    membersAre(prisma, { 'owner-1': 'owner', 'member-1': 'member' });
    const service = svc(prisma);
    await expect(service.start(owner, 'team-1', { ...validDto, bankName: '   ' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.start(owner, 'team-1', { ...validDto, accountHolder: ' ' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('이미 시작한 팀이면 409', async () => {
    const prisma = makePrisma();
    membersAre(prisma, { 'owner-1': 'owner', 'member-1': 'member' });
    prisma.v1TeamDuesSetting.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', { code: 'P2002', clientVersion: 'test' }),
    );
    await expect(svc(prisma).start(owner, 'team-1', validDto)).rejects.toBeInstanceOf(ConflictException);
  });
});

describe('TeamDuesService 월 회비 청구(조회 때 보정)', () => {
  beforeEach(() => jest.useFakeTimers({ doNotFake: ['setImmediate'] }).setSystemTime(new Date('2027-02-03T03:00:00.000Z')));
  afterEach(() => jest.useRealTimers());

  function started(prisma: any, overrides: Partial<typeof startedRow> = {}) {
    prisma.v1TeamDuesSetting.findUnique.mockResolvedValue({ ...startedRow, firstPeriod: '2026-12', dueDay: 31, ...overrides });
  }

  it('시작 달부터 이번 달까지 청구를 만들고 금액·기한(없는 날은 그 달 말일)을 정한다', async () => {
    const prisma = makePrisma();
    started(prisma);
    membersAre(prisma, { 'owner-1': 'owner', 'member-1': 'member' });
    await svc(prisma).getOverview(owner, 'team-1');

    expect(prisma.charges.map((c: Charge) => [c.period, c.amount, c.dueDate.toISOString().slice(0, 10)])).toEqual([
      ['2026-12', 20000, '2026-12-31'],
      ['2027-01', 20000, '2027-01-31'],
      ['2027-02', 20000, '2027-02-28'],
    ]);
    expect(prisma.bills).toHaveLength(6);
  });

  it('이미 만든 달의 금액은 바꾸지 않는다 — 월 회비를 올려도 지난 달은 그때 금액', async () => {
    const prisma = makePrisma();
    started(prisma);
    membersAre(prisma, { 'owner-1': 'owner' });
    await svc(prisma).getOverview(owner, 'team-1');
    started(prisma, { monthlyAmount: 30000 });
    const overview = await svc(prisma).getOverview(owner, 'team-1');
    expect(prisma.charges.map((c: Charge) => c.amount)).toEqual([20000, 20000, 20000]);
    expect(overview.me?.current?.amount).toBe(20000);
  });

  it('중간에 들어온 사람은 가입 달(KST)부터 청구한다', async () => {
    const prisma = makePrisma();
    started(prisma);
    // 2026-12-31T16:00Z = KST 2027-01-01 01:00 → 1월 가입
    membersAre(prisma, { 'owner-1': 'owner', 'member-1': 'member' }, { 'member-1': '2026-12-31T16:00:00.000Z' });
    const overview = await svc(prisma).getOverview(member, 'team-1');
    expect(prisma.bills.filter((b: Bill) => b.userId === 'member-1').map((b: Bill) => b.chargeId)).toEqual([
      'charge-2027-01',
      'charge-2027-02',
    ]);
    expect(overview.me?.history).toEqual([
      { period: '2026-09', status: 'none' },
      { period: '2026-10', status: 'none' },
      { period: '2026-11', status: 'none' },
      { period: '2026-12', status: 'none' },
      { period: '2027-01', status: 'unpaid' },
      { period: '2027-02', status: 'unpaid' },
    ]);
  });

  it('여러 번 조회해도 청구·납부 행이 늘지 않는다', async () => {
    const prisma = makePrisma();
    started(prisma);
    membersAre(prisma, { 'owner-1': 'owner', 'member-1': 'member' });
    await svc(prisma).getOverview(owner, 'team-1');
    await svc(prisma).getOverview(member, 'team-1');
    expect(prisma.charges).toHaveLength(3);
    expect(prisma.bills).toHaveLength(6);
    expect(prisma.v1TeamDuesBill.createMany).toHaveBeenCalledTimes(1);
  });

  it('오래 열지 않은 팀도 최근 24달까지만 만든다', async () => {
    const prisma = makePrisma();
    started(prisma, { firstPeriod: '2020-01' });
    membersAre(prisma, { 'owner-1': 'owner' });
    await svc(prisma).getOverview(owner, 'team-1');
    expect(prisma.charges).toHaveLength(24);
    expect(prisma.charges[0].period).toBe('2025-03');
  });

  it('회원에게는 내 회비만, 팀장·총무에게는 이번 달 현황(board)까지', async () => {
    const prisma = makePrisma();
    started(prisma);
    membersAre(prisma, { 'owner-1': 'owner', 'manager-1': 'manager', 'member-1': 'member', 'member-2': 'member' });
    const service = svc(prisma);

    const forMember = await service.getOverview({ id: 'member-2' } as any, 'team-1');
    expect(forMember.board).toBeNull();
    expect(forMember.me?.current).toMatchObject({ period: '2027-02', amount: 20000, dueDate: '2027-02-28', status: 'unpaid' });
    expect((await service.getOverview(manager, 'team-1')).board).toBeNull();

    const forOwner = await service.getOverview(owner, 'team-1');
    expect(forOwner.board).toMatchObject({
      period: '2027-02',
      amount: 20000,
      counts: { unpaid: 4, reported: 0, paid: 0 },
      collected: 0,
      expected: 80000,
    });
    expect(forOwner.board?.bills.find((b) => b.userId === 'owner-1')?.isViewer).toBe(true);
    expect((await service.getOverview(member, 'team-1')).board).not.toBeNull();
  });

  it('떠난 사람의 미납은 목록·합계에서 빠지고, 낸 돈은 남는다', async () => {
    const prisma = makePrisma();
    started(prisma);
    membersAre(prisma, { 'owner-1': 'owner', 'member-1': 'member', 'member-2': 'member', 'member-3': 'member' });
    await svc(prisma).getOverview(owner, 'team-1');
    const paid = prisma.bills.find((b: Bill) => b.userId === 'member-3' && b.chargeId === 'charge-2027-02');
    Object.assign(paid, { status: 'paid', paidAt: new Date('2027-02-02T00:00:00.000Z') });
    membersAre(prisma, { 'owner-1': 'owner', 'member-1': 'member' }); // member-2(미납)·member-3(납부) 탈퇴

    const board = (await svc(prisma).getOverview(owner, 'team-1')).board!;
    expect(board.bills.map((b) => b.userId).sort()).toEqual(['member-1', 'member-3', 'owner-1']);
    expect(board.counts).toEqual({ unpaid: 2, reported: 0, paid: 1 });
    expect(board.collected).toBe(20000);
    expect(board.expected).toBe(60000);
  });

  it('목록 순서: 확인 대기(이체한 순) → 미납 → 납부 완료(최근 확인 순)', async () => {
    const prisma = makePrisma();
    started(prisma);
    membersAre(prisma, { 'owner-1': 'owner', a: 'member', b: 'member', c: 'member', d: 'member' });
    await svc(prisma).getOverview(owner, 'team-1');
    const set = (userId: string, data: Partial<Bill>) =>
      Object.assign(prisma.bills.find((x: Bill) => x.userId === userId && x.chargeId === 'charge-2027-02'), data);
    set('a', { status: 'reported', reportedAt: new Date('2027-02-02T05:00:00.000Z') });
    set('b', { status: 'reported', reportedAt: new Date('2027-02-01T05:00:00.000Z') });
    set('c', { status: 'paid', paidAt: new Date('2027-02-01T00:00:00.000Z') });
    set('d', { status: 'paid', paidAt: new Date('2027-02-02T00:00:00.000Z') });
    const board = (await svc(prisma).getOverview(owner, 'team-1')).board!;
    expect(board.bills.map((x) => x.userId)).toEqual(['b', 'a', 'owner-1', 'd', 'c']);
  });
});

describe('TeamDuesService 이체했어요 · 입금 확인', () => {
  beforeEach(() => jest.useFakeTimers({ doNotFake: ['setImmediate'] }).setSystemTime(new Date('2027-02-03T03:00:00.000Z')));
  afterEach(() => jest.useRealTimers());

  async function setup(roles: Record<string, 'owner' | 'manager' | 'member'> = {
    'owner-1': 'owner',
    'manager-1': 'manager',
    'member-1': 'member',
    'member-2': 'member',
  }) {
    const prisma = makePrisma();
    prisma.v1TeamDuesSetting.findUnique.mockResolvedValue({ ...startedRow, firstPeriod: '2027-02' });
    membersAre(prisma, roles);
    const notify = notifications();
    const service = svc(prisma, notify);
    await service.getOverview(owner, 'team-1');
    const billOf = (userId: string) => prisma.bills.find((b: Bill) => b.userId === userId) as Bill;
    return { prisma, notify, service, billOf };
  }

  it('회원이 이체했어요 → 확인 대기, 팀장·총무에게 알림(본인 제외)', async () => {
    const { notify, service, billOf } = await setup();
    const member2 = { id: 'member-2' } as any;
    const overview = await service.reportPayment(member2, 'team-1', billOf('member-2').id);
    await flush();

    expect(overview.me?.current?.status).toBe('reported');
    expect(billOf('member-2').reportedAt).toEqual(new Date('2027-02-03T03:00:00.000Z'));
    expect(notify.emitNotificationToMany).toHaveBeenCalledWith(
      expect.arrayContaining(['owner-1', 'member-1']),
      'team_dues_payment_reported',
      'team-1',
      undefined,
      {
        vars: { name: '닉-member-2', team: '마포 FC', title: '2월 회비 20,000원' },
        businessKey: `team-dues-reported:${billOf('member-2').id}:${new Date('2027-02-03T03:00:00.000Z').getTime()}`,
      },
    );
    expect(notify.emitNotificationToMany.mock.calls[0][0]).toHaveLength(2);
  });

  it('총무 본인이 이체했어요를 누르면 팀장에게만 알린다', async () => {
    const { notify, service, billOf } = await setup();
    await service.reportPayment(member, 'team-1', billOf('member-1').id);
    await flush();
    expect(notify.emitNotificationToMany.mock.calls[0][0]).toEqual(['owner-1']);
  });

  it('남의 청구는 이체했어요·취소할 수 없다(404), 두 번 누르면 409', async () => {
    const { service, billOf } = await setup();
    await expect(service.reportPayment(member, 'team-1', billOf('member-2').id)).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.cancelReport(member, 'team-1', billOf('member-2').id)).rejects.toBeInstanceOf(NotFoundException);
    await service.reportPayment(member, 'team-1', billOf('member-1').id);
    await expect(service.reportPayment(member, 'team-1', billOf('member-1').id)).rejects.toBeInstanceOf(ConflictException);
  });

  it('취소하면 미납으로, 다시 누르면 또 알린다(매번)', async () => {
    const { notify, service, billOf } = await setup();
    const member2 = { id: 'member-2' } as any;
    await service.reportPayment(member2, 'team-1', billOf('member-2').id);
    const cancelled = await service.cancelReport(member2, 'team-1', billOf('member-2').id);
    expect(cancelled.me?.current).toMatchObject({ status: 'unpaid', reportedAt: null });
    jest.setSystemTime(new Date('2027-02-03T04:00:00.000Z'));
    await service.reportPayment(member2, 'team-1', billOf('member-2').id);
    await flush();
    const keys = notify.emitNotificationToMany.mock.calls.map((call: any[]) => call[4].businessKey);
    expect(new Set(keys).size).toBe(2);
  });

  it('입금 확인은 팀장·총무만 — 매니저·일반 회원은 403', async () => {
    const { service, billOf } = await setup();
    await expect(service.confirmPayment(manager, 'team-1', billOf('member-2').id)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.confirmPayment({ id: 'member-2' } as any, 'team-1', billOf('member-2').id)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(service.undoConfirm(manager, 'team-1', billOf('member-2').id)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('총무가 팀을 떠나면 입금 확인 권한도 없다', async () => {
    const { prisma, service, billOf } = await setup();
    const bill = billOf('member-2');
    membersAre(prisma, { 'owner-1': 'owner', 'member-2': 'member' });
    await expect(service.confirmPayment(member, 'team-1', bill.id)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('미납에서 바로 확인할 수 있고, 낸 사람에게 알린다', async () => {
    const { notify, service, billOf } = await setup();
    const overview = await service.confirmPayment(member, 'team-1', billOf('member-2').id);
    await flush();
    expect(billOf('member-2')).toMatchObject({ status: 'paid', confirmedByUserId: 'member-1' });
    expect(overview.board?.bills.find((b) => b.userId === 'member-2')?.confirmedByName).toBe('닉-member-1');
    expect(overview.board?.counts).toEqual({ unpaid: 3, reported: 0, paid: 1 });
    expect(overview.board?.collected).toBe(20000);
    expect(notify.emitNotificationToMany).toHaveBeenCalledWith(
      ['member-2'],
      'team_dues_payment_confirmed',
      'team-1',
      undefined,
      expect.objectContaining({ vars: { team: '마포 FC', title: '2월 회비 20,000원' } }),
    );
  });

  it('팀장이 자기 회비를 확인하면 알림을 보내지 않는다', async () => {
    const { notify, service, billOf } = await setup();
    await service.confirmPayment(owner, 'team-1', billOf('owner-1').id);
    await flush();
    expect(notify.emitNotificationToMany).not.toHaveBeenCalled();
  });

  it('되돌리기: 이체했어요를 눌렀던 행은 확인 대기로, 아니면 미납으로', async () => {
    const { service, billOf } = await setup();
    const member2 = { id: 'member-2' } as any;
    await service.reportPayment(member2, 'team-1', billOf('member-2').id);
    await service.confirmPayment(owner, 'team-1', billOf('member-2').id);
    await service.confirmPayment(owner, 'team-1', billOf('manager-1').id);

    await service.undoConfirm(owner, 'team-1', billOf('member-2').id);
    await service.undoConfirm(owner, 'team-1', billOf('manager-1').id);
    expect(billOf('member-2')).toMatchObject({ status: 'reported', paidAt: null, confirmedByUserId: null });
    expect(billOf('manager-1')).toMatchObject({ status: 'unpaid', paidAt: null, confirmedByUserId: null });
    await expect(service.undoConfirm(owner, 'team-1', billOf('manager-1').id)).rejects.toBeInstanceOf(ConflictException);
  });

  it('이미 확인된 청구를 다시 확인하면 409, 다른 팀 청구는 404', async () => {
    const { service, billOf } = await setup();
    await service.confirmPayment(owner, 'team-1', billOf('member-2').id);
    await expect(service.confirmPayment(owner, 'team-1', billOf('member-2').id)).rejects.toBeInstanceOf(ConflictException);
    await expect(service.cancelReport({ id: 'member-2' } as any, 'team-1', billOf('member-2').id)).rejects.toBeInstanceOf(
      ConflictException,
    );
    await expect(service.confirmPayment(owner, 'team-1', 'missing-bill')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('회비 관리 전 팀이면 409', async () => {
    const prisma = makePrisma();
    membersAre(prisma, { 'owner-1': 'owner' });
    await expect(svc(prisma).confirmPayment(owner, 'team-1', 'bill-x')).rejects.toBeInstanceOf(ConflictException);
  });

  it('알림 조회가 실패해도 납부 처리는 성공한다', async () => {
    const { prisma, service, billOf } = await setup();
    prisma.v1Team.findUnique.mockRejectedValueOnce(new Error('db down'));
    const overview = await service.reportPayment({ id: 'member-2' } as any, 'team-1', billOf('member-2').id);
    await flush();
    expect(overview.me?.current?.status).toBe('reported');
    expect(logger.warn).toHaveBeenCalled();
  });
});
