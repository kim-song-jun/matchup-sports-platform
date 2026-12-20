import { Test } from '@nestjs/testing';
import { V1ScheduleState, V1ScheduleType, V1ScheduleVisibility } from '@prisma/client';
import type { V1AuthUser } from '../auth/v1-auth-user';
import { PrismaService } from '../prisma/prisma.service';
import { TeamSchedulesService } from './team-schedules.service';

/**
 * `GET /me/schedule?status=`: 「예정」은 안 끝난 일정만, 「지난」은 끝났는데 예정으로 남은 일정만 돌려준다.
 * findMany 는 mySchedule 이 쓰는 조건(상태·endAt 경계·startAt 정렬·커서)만 흉내 내는 메모리 대역이다.
 */
const user: V1AuthUser = { id: 'member-1', email: null, accountStatus: 'active', onboardingStatus: 'completed' };
const NOW = Date.now();
const HOUR = 60 * 60 * 1_000;

function row(id: string, state: V1ScheduleState, startOffsetHours: number) {
  const startAt = new Date(NOW + startOffsetHours * HOUR);
  return {
    id, teamId: 'team-1', teamMatchId: null, title: id, type: V1ScheduleType.TRAINING,
    startAt, endAt: new Date(startAt.getTime() + 2 * HOUR), timezone: 'Asia/Seoul',
    capacity: null, rsvpDeadlineAt: null, visibility: V1ScheduleVisibility.TEAM, state,
    version: 0, attendance: [],
  };
}

const ROWS = [
  row('up-1', V1ScheduleState.SCHEDULED, 24),
  row('up-2', V1ScheduleState.SCHEDULED, 48),
  row('up-3', V1ScheduleState.SCHEDULED, 72),
  row('stale-1', V1ScheduleState.SCHEDULED, -72),
  row('stale-2', V1ScheduleState.SCHEDULED, -120),
  row('done', V1ScheduleState.COMPLETED, -200),
  row('cancelled', V1ScheduleState.CANCELLED, -250),
];

type Where = { state: V1ScheduleState; endAt?: { gt?: Date; lte?: Date } };
type FindManyArgs = { where: Where; orderBy: [{ startAt: 'asc' | 'desc' }]; take: number; cursor?: { id: string }; skip?: number };

async function setup() {
  const findMany = jest.fn(async ({ where, orderBy, take, cursor, skip }: FindManyArgs) => {
    const asc = orderBy[0].startAt === 'asc';
    const matched = ROWS
      .filter((r) => r.state === where.state)
      .filter((r) => (where.endAt?.gt ? r.endAt > where.endAt.gt : true) && (where.endAt?.lte ? r.endAt <= where.endAt.lte : true))
      .sort((a, b) => (asc ? 1 : -1) * (a.startAt.getTime() - b.startAt.getTime()));
    const from = cursor ? matched.findIndex((r) => r.id === cursor.id) + (skip ?? 0) : 0;
    return matched.slice(from, from + take);
  });
  const prisma = {
    v1TeamMatch: { findMany: jest.fn().mockResolvedValue([]) },
    v1TeamSchedule: { findMany },
    v1TeamMembership: {
      findMany: jest.fn(async ({ select }: { select: Record<string, unknown> }) =>
        'team' in select
          ? [{ teamId: 'team-1', role: 'member', team: { name: '팀' } }]
          : [{ teamId: 'team-1', userId: user.id }]),
    },
  };
  const module = await Test.createTestingModule({
    providers: [TeamSchedulesService, { provide: PrismaService, useValue: prisma }],
  }).compile();
  return module.get(TeamSchedulesService);
}

async function readPages(service: TeamSchedulesService, status: 'scheduled' | 'past' | undefined, limit: number) {
  const pages: string[][] = [];
  let cursor: string | undefined;
  for (let guard = 0; guard < 10; guard += 1) {
    const page = await service.mySchedule(user, { status, limit, cursor });
    pages.push(page.items.map((item) => item.id));
    if (page.nextCursor === null) return pages;
    cursor = page.nextCursor;
  }
  throw new Error('cursor never ended');
}

describe('TeamSchedulesService.mySchedule — status 예정·지난', () => {
  it('예정은 안 끝난 일정만, 지난은 끝났는데 예정으로 남은 일정만 읽는다', async () => {
    const service = await setup();
    expect(await readPages(service, 'scheduled', 20)).toEqual([['up-1', 'up-2', 'up-3']]);
    expect(await readPages(service, 'past', 20)).toEqual([['stale-1', 'stale-2']]);
  });

  it('예정을 쪽으로 나눠 읽어도 끝난 일정이 이어 붙지 않고, 지난도 완료·취소로 번지지 않는다', async () => {
    const service = await setup();
    expect(await readPages(service, 'scheduled', 2)).toEqual([['up-1', 'up-2'], ['up-3']]);
    expect(await readPages(service, 'past', 1)).toEqual([['stale-1'], ['stale-2']]);
  });

  it('status 가 없으면 예정 → 지난 → 완료 → 취소됨 순으로 전부 읽는다', async () => {
    const service = await setup();
    expect(await readPages(service, undefined, 20)).toEqual([['up-1', 'up-2', 'up-3', 'stale-1', 'stale-2', 'done', 'cancelled']]);
  });
});
