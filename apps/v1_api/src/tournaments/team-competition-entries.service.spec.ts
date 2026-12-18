/**
 * 팀 상세 "참가 중인 대회·리그"(Task 180 R-1 B) — 누가 보는지, 무엇이 담기는지, 명단 수정 가능 여부가
 * 명단 수정 API(assertRosterMutable)와 같은 판정인지.
 */
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service';
import { TeamCompetitionEntriesService } from './team-competition-entries.service';

const NOW = new Date('2026-10-01T00:00:00.000Z');
const viewer = { id: 'user-1', email: 'u@teameet.v1', accountStatus: 'active' as const, onboardingStatus: 'completed' as const };

type Row = {
  id: string;
  status: string;
  rosterLockedAt: Date | null;
  rosterDeadlineOverrideAt: Date | null;
  tournament: {
    id: string;
    title: string;
    kind: 'regular_tournament' | 'regular_league' | null;
    status: string;
    scheduledAt: Date | null;
    scheduledEndAt: Date | null;
    rosterDeadlineAt: Date | null;
    registrationDeadlineAt: Date | null;
    venue: string | null;
    createdAt: Date;
  };
};

function row(id: string, tournament: Partial<Row['tournament']> = {}, extra: Partial<Row> = {}): Row {
  return {
    id,
    status: 'confirmed',
    rosterLockedAt: null,
    rosterDeadlineOverrideAt: null,
    tournament: {
      id: `t-${id}`,
      title: `대회 ${id}`,
      kind: 'regular_tournament',
      status: 'in_progress',
      scheduledAt: new Date('2026-10-10T00:00:00.000Z'),
      scheduledEndAt: new Date('2026-10-20T00:00:00.000Z'),
      rosterDeadlineAt: null,
      registrationDeadlineAt: null,
      venue: null,
      createdAt: new Date('2026-08-01T00:00:00.000Z'),
      ...tournament,
    },
    ...extra,
  };
}

function setup({ team = true, role = 'member' as string | null, rows = [] as Row[], counts = {} as Record<string, number> } = {}) {
  const prisma = {
    v1Team: { findFirst: jest.fn().mockResolvedValue(team ? { id: 'team-1' } : null) },
    v1TeamMembership: { findFirst: jest.fn().mockResolvedValue(role === null ? null : { role }) },
    v1TournamentRegistration: { findMany: jest.fn().mockResolvedValue(rows) },
    v1TournamentPlayer: {
      groupBy: jest.fn().mockResolvedValue(
        Object.entries(counts).map(([registrationId, n]) => ({ registrationId, _count: { registrationId: n } })),
      ),
    },
  };
  return { prisma, service: new TeamCompetitionEntriesService(prisma as unknown as PrismaService) };
}

describe('TeamCompetitionEntriesService', () => {
  it('팀원이 아니면 403 이고 신청을 읽지도 않는다 — 신청 상태·id 는 팀 내부 정보다', async () => {
    const { prisma, service } = setup({ role: null, rows: [row('a')] });
    await expect(service.list(viewer, 'team-1', NOW)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.list(viewer, 'team-1', NOW)).rejects.toMatchObject({ response: { code: 'PERMISSION_DENIED' } });
    expect(prisma.v1TournamentRegistration.findMany).not.toHaveBeenCalled();
    expect(prisma.v1TeamMembership.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { teamId: 'team-1', userId: 'user-1', status: 'active' } }),
    );
  });

  it('없는 팀은 404', async () => {
    const { service } = setup({ team: false });
    await expect(service.list(viewer, 'team-x', NOW)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('팀원에게 대회·리그를 함께 주고, 팀장·매니저 여부를 알려 준다', async () => {
    const rows = [
      row('league', { kind: 'regular_league', status: 'draft', title: 'QA 0930 test' }),
      row('cup', { title: '명단 재현 대회' }),
    ];
    const member = await setup({ role: 'member', rows, counts: { league: 10, cup: 6 } }).service.list(viewer, 'team-1', NOW);
    expect(member.viewerCanManageRoster).toBe(false);
    expect(member.items.map((item) => [item.competitionKind, item.title, item.playerCount])).toEqual(
      expect.arrayContaining([
        ['regular_league', 'QA 0930 test', 10],
        ['regular_tournament', '명단 재현 대회', 6],
      ]),
    );
    expect(member.items.find((item) => item.registrationId === 'league')).toMatchObject({
      competitionId: 't-league',
      registrationStatus: 'confirmed',
      // 초안 리그는 명단을 받는 중이다(명단 수정 API 와 같은 규칙).
      rosterEditable: true,
      rosterBlockedBy: null,
    });
    for (const role of ['owner', 'manager']) {
      expect((await setup({ role, rows }).service.list(viewer, 'team-1', NOW)).viewerCanManageRoster).toBe(true);
    }
  });

  it('취소된 신청은 빼고, 끝난 대회·리그도 남기되 비회원 목록과 같은 묶음 순서로 맨 아래에 둔다', async () => {
    const rows = [
      row('done', { status: 'completed', scheduledEndAt: new Date('2026-09-01T00:00:00.000Z') }),
      row('recruiting-old', { status: 'open', createdAt: new Date('2026-07-01T00:00:00.000Z') }),
      row('gone', {}, { status: 'cancelled' }),
      row('called-off', { status: 'cancelled' }),
      row('recruiting-new', { status: 'open', createdAt: new Date('2026-09-01T00:00:00.000Z') }),
      row('closed', { status: 'closed' }),
      row('deadline-passed', { status: 'open', registrationDeadlineAt: new Date('2026-09-15T00:00:00.000Z') }),
      row('draft', { status: 'draft', kind: 'regular_league' }),
      row('playing', { status: 'in_progress' }),
      row('done-recent', { status: 'completed', scheduledEndAt: new Date('2026-09-20T00:00:00.000Z') }),
    ];
    const result = await setup({ rows }).service.list(viewer, 'team-1', NOW);
    // 진행 중 → 모집 중(최근 등록 먼저) → 준비 중 → 모집 마감(같은 묶음은 최근 등록·같으면 id 순) → 종료(최근에 끝난 순).
    expect(result.items.map((item) => item.registrationId)).toEqual([
      'playing',
      'recruiting-new',
      'recruiting-old',
      'draft',
      'closed',
      'deadline-passed',
      'done-recent',
      'done',
    ]);
  });

  it('장소(venue)를 함께 준다 — 없으면 null', async () => {
    const rows = [row('with', { venue: '서울 월드컵보조경기장' }), row('without')];
    const result = await setup({ rows }).service.list(viewer, 'team-1', NOW);
    expect(result.items.map((item) => [item.registrationId, item.venue]).sort()).toEqual([
      ['with', '서울 월드컵보조경기장'],
      ['without', null],
    ]);
  });

  it('기간 마지막 날이 지나면 종료 처리 전이어도 종료 묶음으로 보낸다 — 마지막 날 당일(KST)까지는 참가 중이다', async () => {
    // NOW = 2026-10-01 09:00 KST. 9/30 KST 는 어제, 10/1 KST 는 오늘이다.
    const rows = [
      row('ended-yesterday', { scheduledAt: new Date('2026-09-20T00:00:00.000Z'), scheduledEndAt: new Date('2026-09-30T14:00:00.000Z') }),
      row('ends-today', { scheduledAt: new Date('2026-09-20T00:00:00.000Z'), scheduledEndAt: new Date('2026-09-30T15:00:00.000Z') }),
      row('one-day-past', { scheduledAt: new Date('2026-09-29T01:00:00.000Z'), scheduledEndAt: null }),
      row('one-day-today', { scheduledAt: new Date('2026-09-30T16:00:00.000Z'), scheduledEndAt: null }),
    ];
    const result = await setup({ rows }).service.list(viewer, 'team-1', NOW);
    expect(result.items.map((item) => item.registrationId).slice(0, 2).sort()).toEqual(['ends-today', 'one-day-today']);
    expect(result.items.map((item) => item.registrationId).slice(2).sort()).toEqual(['ended-yesterday', 'one-day-past']);
  });

  it('명단 수정 가능 여부는 명단 수정 API 와 같은 판정이다 — 잠금·취소 요청·제출 마감·운영진 예외', async () => {
    const past = new Date('2026-09-26T14:59:00.000Z');
    const rows = [
      row('locked', {}, { rosterLockedAt: new Date('2026-09-20T00:00:00.000Z') }),
      row('cancelling', {}, { status: 'cancel_requested' }),
      row('deadline', { rosterDeadlineAt: past }),
      row('override', { rosterDeadlineAt: past }, { rosterDeadlineOverrideAt: new Date('2026-09-27T00:00:00.000Z') }),
      row('before', { rosterDeadlineAt: new Date('2026-10-08T14:59:00.000Z') }),
      row('draftCup', { status: 'draft' }),
    ];
    const result = await setup({ rows }).service.list(viewer, 'team-1', NOW);
    const blockedBy = Object.fromEntries(result.items.map((item) => [item.registrationId, item.rosterBlockedBy]));
    expect(blockedBy).toEqual({
      locked: 'locked',
      cancelling: 'cancelled',
      deadline: 'deadline',
      override: null,
      before: null,
      draftCup: 'closed',
    });
    expect(result.items.filter((item) => item.rosterEditable).map((item) => item.registrationId).sort()).toEqual([
      'before',
      'override',
    ]);
  });
});
