import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../../prisma/prisma.service';
import { TeamPlayerRecordsService } from './team-player-records.service';

const viewer = 'viewer-1';
const official = new Date('2026-11-01T10:00:00.000Z');

type ResultRow = {
  participantId: string;
  goals: number;
  assists: number;
  cards: unknown;
  officialAt?: Date | null;
  gameId: string;
};

function buildPrisma(options: {
  team?: { id: string; recordsVisible: boolean; membersVisible?: boolean } | null;
  membership?: { id: string } | null;
  memberIds?: string[];
  attendance?: { userId: string; count: number }[];
  hiddenMatchIds?: string[];
  facts?: { gameId: string; revisionId: string }[];
  sides?: { id: string; gameId: string }[];
  results?: ResultRow[];
  links?: { participantId: string; userId: string }[];
  consents?: { userId: string; state: 'GRANTED' | 'REVOKED' }[];
  snapshots?: { participantId: string; state: 'GRANTED' | 'REVOKED' }[];
  participants?: { id: string; displayNameSnapshot: string }[];
  users?: { id: string; profile: { nickname: string; displayName: string | null; deletedAt: Date | null; profileImageUrl?: string | null } | null }[];
}) {
  const queryRaw = jest.fn().mockResolvedValue(options.facts ?? []);
  const resultFindMany = jest.fn().mockResolvedValue(
    (options.results ?? []).map((row) => ({
      participantId: row.participantId,
      goals: row.goals,
      assists: row.assists,
      cards: row.cards,
      resultRevision: { officialAt: row.officialAt === undefined ? official : row.officialAt, gameId: row.gameId },
    })),
  );
  const sideFindMany = jest.fn().mockResolvedValue(options.sides ?? []);
  const attendanceGroupBy = jest.fn().mockResolvedValue(
    (options.attendance ?? []).map((row) => ({ userId: row.userId, _count: { _all: row.count } })),
  );
  const prisma = {
    v1Team: {
      findFirst: jest.fn().mockResolvedValue(
        options.team === undefined ? { id: 'team-1', recordsVisible: true, membersVisible: true } : options.team,
      ),
    },
    v1TeamMembership: {
      findFirst: jest.fn().mockResolvedValue(options.membership === undefined ? { id: 'membership-1' } : options.membership),
      findMany: jest.fn().mockResolvedValue((options.memberIds ?? []).map((userId) => ({ userId }))),
    },
    v1ScheduleAttendance: { groupBy: attendanceGroupBy },
    v1TeamMatch: { findMany: jest.fn().mockResolvedValue((options.hiddenMatchIds ?? []).map((id) => ({ id }))) },
    $queryRaw: queryRaw,
    v1GameSide: { findMany: sideFindMany },
    v1GameResultParticipant: { findMany: resultFindMany },
    v1ParticipantIdentityLinkCurrent: {
      findMany: jest.fn().mockResolvedValue(
        (options.links ?? []).map((link) => ({ ...link, linkId: `link-${link.participantId}` })),
      ),
    },
    v1UserRecordConsent: {
      findMany: jest.fn().mockImplementation(({ where }: { where: { state?: string } }) =>
        Promise.resolve((options.consents ?? []).filter((row) => !where.state || row.state === where.state)),
      ),
    },
    v1ParticipantConsentSnapshot: {
      findMany: jest.fn().mockResolvedValue(
        (options.snapshots ?? []).map((row) => ({ linkId: `link-${row.participantId}`, state: row.state })),
      ),
    },
    v1GameParticipant: { findMany: jest.fn().mockResolvedValue(options.participants ?? []) },
    v1User: { findMany: jest.fn().mockResolvedValue(options.users ?? []) },
  };
  return {
    prisma: prisma as unknown as PrismaService,
    queryRaw,
    resultFindMany,
    sideFindMany,
    membershipFindFirst: prisma.v1TeamMembership.findFirst,
    attendanceGroupBy,
  };
}

function sqlText(call: unknown[]): string {
  const sql = call[0] as { strings?: readonly string[]; sql?: string };
  return sql.sql ?? (sql.strings ?? []).join('?');
}

describe('TeamPlayerRecordsService', () => {
  it('끝난 일정의 참석 수를 많은 순으로 준다 — 취소·비공개·안 끝난 일정은 빼고 현재 멤버만, 구분은 보지 않는다', async () => {
    const { prisma, attendanceGroupBy } = buildPrisma({
      memberIds: [viewer, 'u-2'],
      attendance: [{ userId: viewer, count: 3 }, { userId: 'u-2', count: 7 }],
      hiddenMatchIds: ['match-held'],
      consents: [{ userId: viewer, state: 'GRANTED' }, { userId: 'u-2', state: 'GRANTED' }],
      users: [{ id: 'u-2', profile: { nickname: '나래', displayName: null, deletedAt: null, profileImageUrl: '/uploads/u-2.webp' } }],
    });
    const result = await new TeamPlayerRecordsService(prisma).getPlayerRecords(viewer, 'team-1', { season: '2026', type: 'league' });

    expect(result.attendance.map((row) => [row.userId, row.count])).toEqual([['u-2', 7], [viewer, 3]]);
    expect(result.attendance[0]?.profileImageUrl).toBe('/uploads/u-2.webp');
    expect(result.hiddenAttendeeCount).toBe(0);
    expect(result.member).toMatchObject({ viewerUserId: viewer, viewerRecordHidden: false, viewerAttendanceHidden: false });
    expect(attendanceGroupBy.mock.calls[0][0].where).toEqual({
      status: 'GOING',
      userId: { in: [viewer, 'u-2'] },
      schedule: {
        teamId: 'team-1',
        state: { not: 'CANCELLED' },
        visibility: { not: 'PRIVATE' },
        endAt: { lt: expect.any(Date) },
        startAt: { gte: new Date('2025-12-31T15:00:00.000Z'), lt: new Date('2026-12-31T15:00:00.000Z') },
        AND: [{ OR: [{ teamMatchId: null }, { teamMatchId: { notIn: ['match-held'] } }] }],
      },
    });
  });

  it('팀이 없으면 404 를 돌려준다', async () => {
    const { prisma } = buildPrisma({ team: null });
    await expect(new TeamPlayerRecordsService(prisma).getPlayerRecords(viewer, 'team-1', {})).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('공개 동의하지 않은 팀원의 참석은 팀원에게도 빼고 사람 수로만 센다', async () => {
    const { prisma } = buildPrisma({
      memberIds: [viewer, 'u-off', 'u-none'],
      attendance: [{ userId: viewer, count: 2 }, { userId: 'u-off', count: 9 }, { userId: 'u-none', count: 1 }],
      // u-off 는 끈 사람, u-none 은 동의 행이 없는 사람 — 둘 다 득점·도움과 같이 빠진다.
      consents: [{ userId: viewer, state: 'REVOKED' }, { userId: 'u-off', state: 'REVOKED' }],
    });
    const result = await new TeamPlayerRecordsService(prisma).getPlayerRecords(viewer, 'team-1', {});

    expect(result.attendance).toEqual([]);
    expect(result.hiddenAttendeeCount).toBe(3);
    expect(result.member?.viewerAttendanceHidden).toBe(true);
  });

  it('기록을 공개한 팀이면 비로그인·비회원도 참석 기록까지 본다 — 내 정보는 없다', async () => {
    const { prisma, membershipFindFirst } = buildPrisma({
      membership: null,
      facts: [],
      memberIds: ['u-2'],
      attendance: [{ userId: 'u-2', count: 4 }],
      consents: [{ userId: 'u-2', state: 'GRANTED' }],
    });
    const service = new TeamPlayerRecordsService(prisma);
    await expect(service.getPlayerRecords(undefined, 'team-1', {})).resolves.toMatchObject({
      attendance: [{ userId: 'u-2', count: 4 }],
      member: null,
    });
    expect(membershipFindFirst).not.toHaveBeenCalled();
    await expect(service.getPlayerRecords(viewer, 'team-1', {})).resolves.toMatchObject({ member: null });
  });

  it('기록을 끈 팀이면 활동 팀원이 아닌 사람에게 403 TEAM_RECORDS_HIDDEN 을 돌려주고 기록을 읽지 않는다', async () => {
    const { prisma, queryRaw, membershipFindFirst } = buildPrisma({
      team: { id: 'team-1', recordsVisible: false },
      membership: null,
    });
    const service = new TeamPlayerRecordsService(prisma);
    const outsider = service.getPlayerRecords(viewer, 'team-1', {});
    await expect(outsider).rejects.toBeInstanceOf(ForbiddenException);
    await expect(outsider).rejects.toMatchObject({ response: { code: 'TEAM_RECORDS_HIDDEN' } });
    expect(membershipFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { teamId: 'team-1', userId: viewer, status: 'active' } }),
    );
    // 비로그인은 멤버십 조회 없이 바로 막는다(userId 가 빠진 조건이 아무 멤버나 맞추지 않게).
    membershipFindFirst.mockClear();
    await expect(service.getPlayerRecords(undefined, 'team-1', {})).rejects.toMatchObject({
      response: { code: 'TEAM_RECORDS_HIDDEN' },
    });
    expect(membershipFindFirst).not.toHaveBeenCalled();
    expect(queryRaw).not.toHaveBeenCalled();
  });

  it('멤버를 공개하지 않는 팀은 팀 밖(비로그인·비회원)에 403 TEAM_MEMBERS_HIDDEN 을 돌려주고, 활동 팀원은 본다', async () => {
    const team = { id: 'team-1', recordsVisible: true, membersVisible: false };
    const outsider = buildPrisma({ team, membership: null });
    for (const who of [undefined, viewer]) {
      await expect(new TeamPlayerRecordsService(outsider.prisma).getPlayerRecords(who, 'team-1', {})).rejects.toMatchObject({
        response: { code: 'TEAM_MEMBERS_HIDDEN' },
      });
    }
    expect(outsider.queryRaw).not.toHaveBeenCalled();

    const inside = buildPrisma({ team, facts: [] });
    await expect(new TeamPlayerRecordsService(inside.prisma).getPlayerRecords(viewer, 'team-1', {})).resolves.toMatchObject({
      players: [],
    });
  });

  it('기록을 끈 팀이어도 활동 팀원은 본다', async () => {
    const { prisma } = buildPrisma({ team: { id: 'team-1', recordsVisible: false }, facts: [] });
    await expect(new TeamPlayerRecordsService(prisma).getPlayerRecords(viewer, 'team-1', {})).resolves.toMatchObject({
      players: [],
    });
  });

  it('공식 경기가 없으면 빈 목록을 돌려준다', async () => {
    const { prisma, resultFindMany } = buildPrisma({ facts: [] });
    await expect(new TeamPlayerRecordsService(prisma).getPlayerRecords(viewer, 'team-1', {})).resolves.toEqual({
      teamId: 'team-1',
      players: [],
      hiddenPlayerCount: 0,
      attendance: [],
      hiddenAttendeeCount: 0,
      member: expect.objectContaining({ viewerUserId: viewer }),
    });
    expect(resultFindMany).not.toHaveBeenCalled();
  });

  it('이 팀 쪽 선수의 출전·골·도움·카드를 경기마다 더하고, 골 많은 순 → 출전 적은 순 → 이름순으로 정렬한다', async () => {
    const { prisma, resultFindMany, sideFindMany } = buildPrisma({
      facts: [
        { gameId: 'game-1', revisionId: 'rev-1' },
        { gameId: 'game-2', revisionId: 'rev-2' },
      ],
      sides: [
        { id: 'side-1', gameId: 'game-1' },
        { id: 'side-2', gameId: 'game-2' },
      ],
      results: [
        // 같은 선수가 두 경기에 나왔다 — 새 형식(cards.events)과 옛 형식(yellow/red 숫자)이 섞여 있다.
        { participantId: 'p-a1', gameId: 'game-1', goals: 2, assists: 1, cards: { events: [{ id: 'c1', card: 'YELLOW' }] } },
        { participantId: 'p-a2', gameId: 'game-2', goals: 1, assists: 0, cards: { yellow: 1, red: 1 } },
        { participantId: 'p-b1', gameId: 'game-1', goals: 3, assists: 0, cards: {} },
        { participantId: 'p-c1', gameId: 'game-1', goals: 3, assists: 2, cards: null },
        { participantId: 'p-c2', gameId: 'game-2', goals: 0, assists: 0, cards: {} },
        // 출전만 한 선수도 목록에 남는다.
        { participantId: 'p-d1', gameId: 'game-2', goals: 0, assists: 0, cards: {} },
      ],
      links: [
        { participantId: 'p-a1', userId: 'user-a' },
        { participantId: 'p-a2', userId: 'user-a' },
        { participantId: 'p-b1', userId: 'user-b' },
        { participantId: 'p-c1', userId: 'user-c' },
        { participantId: 'p-c2', userId: 'user-c' },
        { participantId: 'p-d1', userId: 'user-d' },
      ],
      consents: ['user-a', 'user-b', 'user-c', 'user-d'].map((userId) => ({ userId, state: 'GRANTED' as const })),
      users: [
        { id: 'user-a', profile: { nickname: '가람', displayName: null, deletedAt: null, profileImageUrl: '/uploads/a.webp' } },
        { id: 'user-b', profile: { nickname: '다온', displayName: null, deletedAt: null } },
        { id: 'user-c', profile: { nickname: '나래', displayName: null, deletedAt: null } },
        { id: 'user-d', profile: { nickname: 'deleted_ab12cd34', displayName: '탈퇴 회원', deletedAt: official, profileImageUrl: '/uploads/old.webp' } },
      ],
    });

    const result = await new TeamPlayerRecordsService(prisma).getPlayerRecords(viewer, 'team-1', {});

    expect(sideFindMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { gameId: { in: ['game-1', 'game-2'] }, teamId: 'team-1' } }),
    );
    expect(resultFindMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { resultRevisionId: { in: ['rev-1', 'rev-2'] }, sideId: { in: ['side-1', 'side-2'] } } }),
    );
    expect(result.hiddenPlayerCount).toBe(0);
    expect(result.players).toEqual([
      // 3골 동률: 출전 1경기인 다온이 먼저, 출전도 같은 가람·나래는 이름순.
      { userId: 'user-b', nickname: '다온', profileImageUrl: null, profileHref: '/users/user-b', appearances: 1, goals: 3, assists: 0, yellowCards: 0, redCards: 0 },
      { userId: 'user-a', nickname: '가람', profileImageUrl: '/uploads/a.webp', profileHref: '/users/user-a', appearances: 2, goals: 3, assists: 1, yellowCards: 2, redCards: 1 },
      { userId: 'user-c', nickname: '나래', profileImageUrl: null, profileHref: '/users/user-c', appearances: 2, goals: 3, assists: 2, yellowCards: 0, redCards: 0 },
      { userId: 'user-d', nickname: '탈퇴 회원', profileImageUrl: null, profileHref: '/users/user-d', appearances: 1, goals: 0, assists: 0, yellowCards: 0, redCards: 0 },
    ]);
  });

  it('기록 공개에 동의하지 않은 선수는 목록에서 빼고 사람 수로만 센다 — 계정 없는 선수는 이름으로 한 번만 센다', async () => {
    const { prisma } = buildPrisma({
      facts: [
        { gameId: 'game-1', revisionId: 'rev-1' },
        { gameId: 'game-2', revisionId: 'rev-2' },
      ],
      sides: [
        { id: 'side-1', gameId: 'game-1' },
        { id: 'side-2', gameId: 'game-2' },
      ],
      results: [
        { participantId: 'p-open', gameId: 'game-1', goals: 1, assists: 0, cards: {} },
        { participantId: 'p-closed-1', gameId: 'game-1', goals: 2, assists: 0, cards: {} },
        { participantId: 'p-closed-2', gameId: 'game-2', goals: 0, assists: 0, cards: {} },
        { participantId: 'p-snapshot', gameId: 'game-1', goals: 0, assists: 1, cards: {} },
        { participantId: 'p-guest-1', gameId: 'game-1', goals: 0, assists: 0, cards: {} },
        { participantId: 'p-guest-2', gameId: 'game-2', goals: 0, assists: 0, cards: {} },
      ],
      links: [
        { participantId: 'p-open', userId: 'user-open' },
        { participantId: 'p-closed-1', userId: 'user-closed' },
        { participantId: 'p-closed-2', userId: 'user-closed' },
        { participantId: 'p-snapshot', userId: 'user-snapshot' },
      ],
      consents: [
        { userId: 'user-open', state: 'GRANTED' },
        { userId: 'user-snapshot', state: 'GRANTED' },
      ],
      // 이 경기 하나만 숨긴 선수 — 사용자 동의가 켜져 있어도 그 경기 기록은 공개하지 않는다.
      snapshots: [{ participantId: 'p-snapshot', state: 'REVOKED' }],
      participants: [
        { id: 'p-guest-1', displayNameSnapshot: '용병 김' },
        { id: 'p-guest-2', displayNameSnapshot: '용병 김' },
      ],
      users: [{ id: 'user-open', profile: { nickname: '공개', displayName: null, deletedAt: null } }],
    });

    const result = await new TeamPlayerRecordsService(prisma).getPlayerRecords(viewer, 'team-1', {});

    expect(result.players.map((player) => player.userId)).toEqual(['user-open']);
    // user-closed 1명 + user-snapshot 1명 + 계정 없는 '용병 김' 1명.
    expect(result.hiddenPlayerCount).toBe(3);
  });

  it('공식 확정 전 결과 행은 세지 않는다', async () => {
    const { prisma } = buildPrisma({
      facts: [{ gameId: 'game-1', revisionId: 'rev-1' }],
      sides: [{ id: 'side-1', gameId: 'game-1' }],
      results: [{ participantId: 'p-a', gameId: 'game-1', goals: 1, assists: 0, cards: {}, officialAt: null }],
      links: [{ participantId: 'p-a', userId: 'user-a' }],
      consents: [{ userId: 'user-a', state: 'GRANTED' }],
    });
    const result = await new TeamPlayerRecordsService(prisma).getPlayerRecords(viewer, 'team-1', {});
    expect(result.players).toEqual([]);
    expect(result.hiddenPlayerCount).toBe(0);
  });

  it('구분·시즌 필터를 공식 경기 조회 조건에 싣는다', async () => {
    const { prisma, queryRaw } = buildPrisma({ facts: [] });
    const service = new TeamPlayerRecordsService(prisma);

    await service.getPlayerRecords(viewer, 'team-1', { type: 'league', season: '2026' });
    const leagueSql = sqlText(queryRaw.mock.calls[0]);
    expect(leagueSql).toContain('trf.tournament_id IS NULL AND tm.league_id IS NOT NULL');
    expect(leagueSql).toContain('trf.played_at >=');
    // 숨김·결과 비공개 경기는 팀 전적 요약과 같은 기준으로 뺀다.
    expect(leagueSql).toContain("vp.mode IN ('LIVE', 'OFFICIAL_ONLY')");
    const values = (queryRaw.mock.calls[0][0] as { values: unknown[] }).values;
    expect(values).toEqual(
      expect.arrayContaining([new Date('2025-12-31T15:00:00.000Z'), new Date('2026-12-31T15:00:00.000Z')]),
    );

    await service.getPlayerRecords(viewer, 'team-1', { type: 'friendly' });
    expect(sqlText(queryRaw.mock.calls[1])).toContain('trf.tournament_id IS NULL AND tm.league_id IS NULL');
    expect(sqlText(queryRaw.mock.calls[1])).not.toContain('trf.played_at >=');
  });
});
