import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { kstPeriod, TeamDuesService } from './team-dues.service';

// 이 레포의 유닛 테스트 관례: Prisma 는 전체 jest.fn() mock. 실 DB 를 쓰지 않는다.
function makePrisma() {
  const prisma: any = {
    v1Team: { findFirst: jest.fn().mockResolvedValue({ id: 'team-1', profile: { membershipFee: 20000 } }) },
    v1TeamMembership: { findFirst: jest.fn() },
    v1TeamDuesSetting: { findUnique: jest.fn().mockResolvedValue(null), create: jest.fn() },
    v1TeamProfile: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
  };
  prisma.$transaction = jest.fn().mockImplementation((cb: any) => cb(prisma));
  return prisma;
}

/** userId → 활성 멤버 역할. 표에 없으면 비회원(null). */
function membersAre(prisma: any, roles: Record<string, 'owner' | 'manager' | 'member'>) {
  prisma.v1TeamMembership.findFirst.mockImplementation(async ({ where }: any) => {
    const role = roles[where.userId];
    return role ? { id: `m-${where.userId}`, role } : null;
  });
}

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
    await expect(new TeamDuesService(prisma).getOverview(owner, 'team-x')).rejects.toBeInstanceOf(NotFoundException);

    membersAre(prisma, {});
    await expect(new TeamDuesService(prisma).getOverview(member, 'team-1')).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.v1TeamDuesSetting.findUnique).not.toHaveBeenCalled();
  });

  it('시작 전: 팀장만 canStart, 팀 정보 월 회비를 함께 준다', async () => {
    const prisma = makePrisma();
    membersAre(prisma, { 'owner-1': 'owner', 'manager-1': 'manager', 'member-1': 'member' });
    const service = new TeamDuesService(prisma);

    const forOwner = await service.getOverview(owner, 'team-1');
    expect(forOwner).toEqual({
      teamId: 'team-1',
      started: false,
      membershipFee: 20000,
      viewer: { role: 'owner', isTreasurer: false, canStart: true, canManage: false },
      setting: null,
    });
    expect((await service.getOverview(manager, 'team-1')).viewer.canStart).toBe(false);
    expect((await service.getOverview(member, 'team-1')).viewer.canStart).toBe(false);
  });

  it('시작 뒤: 팀장·총무만 canManage, 매니저는 보기만', async () => {
    const prisma = makePrisma();
    prisma.v1TeamDuesSetting.findUnique.mockResolvedValue(startedRow);
    membersAre(prisma, { 'owner-1': 'owner', 'manager-1': 'manager', 'member-1': 'member' });
    const service = new TeamDuesService(prisma);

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
    const overview = await new TeamDuesService(prisma).getOverview(owner, 'team-1');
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
    await expect(new TeamDuesService(prisma).start(manager, 'team-1', validDto)).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.v1TeamDuesSetting.create).not.toHaveBeenCalled();
  });

  it('설정을 만들고 팀 정보 월 회비를 같은 금액으로 맞춘다 — 시작 달은 KST', async () => {
    const prisma = makePrisma();
    membersAre(prisma, { 'owner-1': 'owner', 'member-1': 'member' });
    prisma.v1TeamDuesSetting.findUnique.mockResolvedValue(null);
    await new TeamDuesService(prisma).start(owner, 'team-1', { ...validDto, monthlyAmount: 25000 });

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
    await new TeamDuesService(prisma).start(owner, 'team-1', { ...validDto, treasurerUserId: null });
    expect(prisma.v1TeamDuesSetting.create.mock.calls[0][0].data.treasurerUserId).toBeNull();
  });

  it.each([
    ['팀장 자신', 'owner-1'],
    ['팀에 없는 사람', 'stranger-1'],
  ])('총무가 %s이면 400', async (_label, treasurerUserId) => {
    const prisma = makePrisma();
    membersAre(prisma, { 'owner-1': 'owner' });
    await expect(new TeamDuesService(prisma).start(owner, 'team-1', { ...validDto, treasurerUserId })).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.v1TeamDuesSetting.create).not.toHaveBeenCalled();
  });

  it('은행·예금주가 공백뿐이면 400', async () => {
    const prisma = makePrisma();
    membersAre(prisma, { 'owner-1': 'owner', 'member-1': 'member' });
    const service = new TeamDuesService(prisma);
    await expect(service.start(owner, 'team-1', { ...validDto, bankName: '   ' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.start(owner, 'team-1', { ...validDto, accountHolder: ' ' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('이미 시작한 팀이면 409', async () => {
    const prisma = makePrisma();
    membersAre(prisma, { 'owner-1': 'owner', 'member-1': 'member' });
    prisma.v1TeamDuesSetting.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', { code: 'P2002', clientVersion: 'test' }),
    );
    await expect(new TeamDuesService(prisma).start(owner, 'team-1', validDto)).rejects.toBeInstanceOf(ConflictException);
  });
});
