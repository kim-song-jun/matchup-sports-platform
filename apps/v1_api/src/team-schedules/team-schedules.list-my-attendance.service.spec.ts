import { Test } from '@nestjs/testing';
import { V1ScheduleState, V1ScheduleType, V1ScheduleVisibility } from '@prisma/client';
import type { V1AuthUser } from '../auth/v1-auth-user';
import { PrismaService } from '../prisma/prisma.service';
import { TeamSchedulesService, INTERNAL_MATCH_CANCEL_REASON } from './team-schedules.service';

/**
 * 팀 일정 목록의 "내 참석 응답"(2026-12-03). 팀 상세 일정 탭이 줄에서 바로 참석/불참을 받으려면 각 줄에
 * 본인 응답이 있어야 한다. 정의는 `/me/schedules` 의 myAttendanceStatus 와 같고, 활성 팀원이 아니면 항상 null.
 */
const member: V1AuthUser = { id: 'member-1', email: null, accountStatus: 'active', onboardingStatus: 'completed' };
const outsider: V1AuthUser = { id: 'outsider-1', email: null, accountStatus: 'active', onboardingStatus: 'completed' };

function row(id: string, attendance: Array<{ userId: string; status: string }>) {
  return {
    id, teamId: 'team-1', teamMatchId: null, title: `일정 ${id}`, type: V1ScheduleType.TRAINING,
    startAt: new Date('2026-12-10T10:00:00Z'), endAt: new Date('2026-12-10T12:00:00Z'), timezone: 'Asia/Seoul',
    capacity: null, rsvpDeadlineAt: null, visibility: V1ScheduleVisibility.PUBLIC, state: V1ScheduleState.SCHEDULED,
    version: 0, attendance,
  };
}

async function setup(activeMemberIds: string[]) {
  const rows = [
    row('answered', [{ userId: 'member-1', status: 'NOT_GOING' }, { userId: 'member-2', status: 'GOING' }]),
    row('unanswered', [{ userId: 'member-2', status: 'GOING' }]),
  ];
  const prisma = {
    v1Team: { findFirst: jest.fn().mockResolvedValue({ id: 'team-1' }) },
    v1TeamMatch: { findMany: jest.fn().mockResolvedValue([]) },
    v1TeamSchedule: { findMany: jest.fn().mockResolvedValue(rows) },
    v1TeamMembership: {
      findFirst: jest.fn(async ({ where }: { where: { userId: string } }) =>
        activeMemberIds.includes(where.userId) ? { id: `membership-${where.userId}` } : null),
      findMany: jest.fn().mockResolvedValue(activeMemberIds.map((userId) => ({ userId }))),
    },
  };
  const module = await Test.createTestingModule({
    providers: [TeamSchedulesService, { provide: PrismaService, useValue: prisma }],
  }).compile();
  return module.get(TeamSchedulesService);
}

describe('TeamSchedulesService.list — myAttendanceStatus', () => {
  it('gives an active member their own answer per row, and null where they did not answer', async () => {
    const service = await setup(['member-1', 'member-2']);
    const page = await service.list(member, 'team-1', {});
    expect(page.items.map((item) => [item.id, item.myAttendanceStatus])).toEqual([
      ['answered', 'NOT_GOING'],
      ['unanswered', null],
    ]);
    // 다른 사람의 응답은 인원 수로만 남고 내 상태로 새지 않는다.
    expect(page.items.find((item) => item.id === 'unanswered')?.goingCount).toBe(1);
  });

  it('is always null for an anonymous caller and for a caller who is not an active member', async () => {
    const service = await setup(['member-1', 'member-2']);
    for (const viewer of [null, outsider]) {
      const page = await service.list(viewer, 'team-1', {});
      expect(page.items.map((item) => item.myAttendanceStatus)).toEqual([null, null]);
    }
  });

  it('is null for a former member whose old attendance row is still stored', async () => {
    const service = await setup(['member-2']);
    const page = await service.list(member, 'team-1', {});
    expect(page.items.find((item) => item.id === 'answered')?.myAttendanceStatus).toBeNull();
  });
});

describe('TeamSchedulesService.list — 자체전 종류', () => {
  it('picks schedules made by an internal match, leaves them out of 이벤트, and returns the match id', async () => {
    const findMany = jest.fn().mockResolvedValue([{ ...row('im', []), type: V1ScheduleType.EVENT, internalMatch: { id: 'im-1' } }]);
    const prisma = {
      v1Team: { findFirst: jest.fn().mockResolvedValue({ id: 'team-1' }) },
      v1TeamMatch: { findMany: jest.fn().mockResolvedValue([]) },
      v1TeamSchedule: { findMany },
      v1TeamMembership: { findFirst: jest.fn().mockResolvedValue({ id: 'm' }), findMany: jest.fn().mockResolvedValue([]) },
    };
    const module = await Test.createTestingModule({ providers: [TeamSchedulesService, { provide: PrismaService, useValue: prisma }] }).compile();
    const service = module.get(TeamSchedulesService);

    const page = await service.list(member, 'team-1', { type: 'INTERNAL' });
    await service.list(member, 'team-1', { type: V1ScheduleType.EVENT });

    expect(page.items[0].internalMatchId).toBe('im-1');
    const typeWhere = (call: number) => findMany.mock.calls[call][0].where.AND.at(-1);
    expect(typeWhere(0).OR).toEqual([{ internalMatch: { isNot: null } }, { type: 'EVENT', state: 'CANCELLED', cancelReason: INTERNAL_MATCH_CANCEL_REASON }]);
    expect(typeWhere(1)).toMatchObject({ type: 'EVENT', internalMatch: { is: null } });
    expect(typeWhere(1).OR).toContainEqual({ cancelReason: null });
  });
});

describe('TeamSchedulesService.list — 지운 자체전의 취소 일정', () => {
  it('keeps the 자체전 mark for an EVENT cancelled by deleting its match, and only for that', async () => {
    const cancelled = { ...row('a', []), type: V1ScheduleType.EVENT, state: V1ScheduleState.CANCELLED, internalMatch: null };
    const findMany = jest.fn().mockResolvedValue([
      { ...cancelled, cancelReason: INTERNAL_MATCH_CANCEL_REASON },
      { ...cancelled, id: 'b', cancelReason: '우천' },
    ]);
    const prisma = {
      v1Team: { findFirst: jest.fn().mockResolvedValue({ id: 'team-1' }) },
      v1TeamMatch: { findMany: jest.fn().mockResolvedValue([]) },
      v1TeamSchedule: { findMany },
      v1TeamMembership: { findFirst: jest.fn().mockResolvedValue({ id: 'm' }), findMany: jest.fn().mockResolvedValue([]) },
    };
    const module = await Test.createTestingModule({ providers: [TeamSchedulesService, { provide: PrismaService, useValue: prisma }] }).compile();

    const page = await module.get(TeamSchedulesService).list(member, 'team-1', {});

    expect(page.items.map((item) => item.isInternalMatch)).toEqual([true, false]);
    // 목록 줄의 「사유 · …」가 읽는 값.
    expect(page.items.map((item) => item.cancelReason)).toEqual([INTERNAL_MATCH_CANCEL_REASON, '우천']);
  });
});

describe('TeamSchedulesService.list — sort=sections', () => {
  async function sectionSetup(open: ReturnType<typeof row>[], past: ReturnType<typeof row>[]) {
    // 안 끝난 예정 조회만 가까운 순이다 — 정렬 방향으로 두 조회를 가른다.
    const findMany = jest.fn(async (args: { orderBy: Array<{ startAt?: string }> }) => (args.orderBy[0].startAt === 'asc' ? open : past));
    const prisma = {
      v1Team: { findFirst: jest.fn().mockResolvedValue({ id: 'team-1' }) },
      v1TeamMatch: { findMany: jest.fn().mockResolvedValue([]) },
      v1TeamSchedule: { findMany },
      v1TeamMembership: { findFirst: jest.fn().mockResolvedValue({ id: 'm' }), findMany: jest.fn().mockResolvedValue([]) },
    };
    const module = await Test.createTestingModule({ providers: [TeamSchedulesService, { provide: PrismaService, useValue: prisma }] }).compile();
    return { service: module.get(TeamSchedulesService), findMany };
  }

  it('puts every unfinished schedule first, then past ones newest first, with a cursor over past only', async () => {
    const { service, findMany } = await sectionSetup([row('next', [])], [row('past-1', []), row('past-2', [])]);
    const page = await service.list(member, 'team-1', { sort: 'sections', limit: 1 });

    expect(page.items.map((item) => item.id)).toEqual(['next', 'past-1']);
    expect(page.nextCursor).toBe('past-1');
    const [open, past] = findMany.mock.calls.map((call) => JSON.stringify(call[0]));
    expect(open).toContain('"state":"SCHEDULED","endAt":{"gt":');
    expect(past).toContain('"OR":[{"state":{"not":"SCHEDULED"}},{"endAt":{"lte":');
    expect(past).toContain('"orderBy":[{"startAt":"desc"},{"id":"desc"}]');
  });

  it('reads only past schedules once a cursor is given', async () => {
    const { service, findMany } = await sectionSetup([row('next', [])], [row('past-2', [])]);
    const page = await service.list(member, 'team-1', { sort: 'sections', limit: 1, cursor: 'past-1' });

    expect(page.items.map((item) => item.id)).toEqual(['past-2']);
    expect(page.nextCursor).toBeNull();
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany.mock.calls[0][0]).toMatchObject({ cursor: { id: 'past-1' }, skip: 1 });
  });
});

describe('TeamSchedulesService — 비공개(PRIVATE) 일정', () => {
  async function privateSetup(role: 'member' | 'manager') {
    const rows = [{ ...row('private-1', []), visibility: V1ScheduleVisibility.PRIVATE }];
    const membershipFindMany = jest.fn().mockResolvedValue(role === 'manager' ? [{ teamId: 'team-1' }] : []);
    const prisma = {
      v1Team: { findFirst: jest.fn().mockResolvedValue({ id: 'team-1' }) },
      v1TeamMatch: { findMany: jest.fn().mockResolvedValue([]) },
      v1TeamSchedule: { findMany: jest.fn().mockResolvedValue(rows), findFirst: jest.fn().mockResolvedValue(rows[0]) },
      v1TeamMembership: { findFirst: jest.fn().mockResolvedValue({ id: 'membership-1' }), findMany: membershipFindMany },
    };
    const module = await Test.createTestingModule({
      providers: [TeamSchedulesService, { provide: PrismaService, useValue: prisma }],
    }).compile();
    return { service: module.get(TeamSchedulesService), prisma };
  }

  it('목록 조회가 일반 팀원에게는 비공개를 걸러 내는 조건을, 팀장·매니저에게는 자기 팀 비공개를 보태는 조건을 붙인다', async () => {
    const asMember = await privateSetup('member');
    await asMember.service.list(member, 'team-1', {});
    expect(JSON.stringify(asMember.prisma.v1TeamSchedule.findMany.mock.calls[0][0].where)).toContain('{"visibility":{"not":"PRIVATE"}}');

    const asManager = await privateSetup('manager');
    await asManager.service.list(member, 'team-1', {});
    expect(JSON.stringify(asManager.prisma.v1TeamSchedule.findMany.mock.calls[0][0].where)).toContain('"teamId":{"in":["team-1"]}');
  });

  it('비회원 조회는 팀원이 아니므로 비공개 조건과 함께 공개 일정만 읽는다', async () => {
    const { service, prisma } = await privateSetup('member');
    prisma.v1TeamMembership.findFirst.mockResolvedValue(null);
    await service.list(outsider, 'team-1', {});
    const where = JSON.stringify(prisma.v1TeamSchedule.findMany.mock.calls[0][0].where);
    expect(where).toContain('PUBLIC');
    expect(where).toContain('{"visibility":{"not":"PRIVATE"}}');
  });
});
