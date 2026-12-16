import { Test } from '@nestjs/testing';
import { V1ScheduleState, V1ScheduleType, V1ScheduleVisibility } from '@prisma/client';
import type { V1AuthUser } from '../auth/v1-auth-user';
import { PrismaService } from '../prisma/prisma.service';
import { TeamSchedulesService } from './team-schedules.service';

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
