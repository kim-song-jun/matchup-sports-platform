import { PrismaService } from '../../prisma/prisma.service';
import { PUBLIC_PLAYER_CARD_USER_WHERE } from '../../profile/player-card-for-user';
import { ShareCardOverlay } from './share-card.overlay';
import type { ChatShareCardView, StoredShareCard } from './share-card.types';

const NOW = new Date('2026-12-20T12:00:00Z');
const hours = (n: number) => new Date(NOW.getTime() + n * 3_600_000);
const VIEWER = 'viewer';

const stored = (kind: StoredShareCard['kind'], targetId: string, extra: Partial<StoredShareCard> = {}): StoredShareCard => ({
  v: 2, kind, targetId, route: `/${kind}/${targetId}`, title: '저장된 제목', startAt: '2026-01-01T00:00:00.000Z', place: '저장된 장소', sub: '저장된 보조',
  sportCode: 'futsal', imageUrl: null, avatar: false, source: 'pick', ...extra,
});

const matchRow = (id: string, extra: Record<string, unknown> = {}) => ({
  id, hostUserId: 'host', status: 'recruiting', title: '수요일 풋살', startAt: hours(48), endAt: null, deadlineAt: null, proceedConfirmedAt: null,
  maxParticipants: 10, placeName: '성수 풋살파크', imageUrl: null, sport: { code: 'futsal' }, participants: [], applications: [], ...extra,
});
type AttendanceRow = { userId: string; status: string; version: number; waitlistPosition: number | null };
const scheduleRow = (id: string, extra: Record<string, unknown> = {}) => ({
  id, teamId: 'team-1', teamMatchId: null, visibility: 'PUBLIC', state: 'SCHEDULED', startAt: hours(24), endAt: hours(26), rsvpDeadlineAt: null, guestRecruitment: null,
  attendance: [] as AttendanceRow[], ...extra,
});
const teamMatchRow = (id: string, extra: Record<string, unknown> = {}) => ({
  id, leagueId: null, tournamentId: null, status: 'recruiting', title: '일요일 친선', startAt: hours(72), endAt: null, deadlineAt: null,
  approvedApplicantTeamId: null, placeName: '잠실', imageUrl: null, listImageUrl: null, game: null, sport: { code: 'futsal' }, ...extra,
});
const teamRow = (id: string, extra: Record<string, unknown> = {}) => ({
  id, name: '번개 FC', status: 'active', deletedAt: null, joinPolicy: 'open', memberCount: 12, sport: { code: 'futsal' }, region: { name: '송파구' },
  profile: { logoUrl: null, coverImageUrl: null, memberGoalCount: 20 }, recruitment: null, ...extra,
});
const tournamentRow = (id: string, extra: Record<string, unknown> = {}) => ({
  id, title: '송파 컵', kind: 'regular_tournament', status: 'open', scheduledAt: hours(240), venue: '잠실 보조구장', registrationDeadlineAt: null,
  teamCount: 16, maxTeams: null, listImageUrl: null, coverImageUrl: null, sport: { code: 'futsal' }, _count: { registrations: 4 }, ...extra,
});
const fixtureRow = (id: string, extra: Record<string, unknown> = {}) => ({
  id, leagueId: null, tournamentId: 'cup-1', status: 'scheduled', startAt: hours(30), placeName: '잠실 보조구장',
  hostTeam: { name: '번개 FC' }, approvedApplicantTeam: { name: '천둥 FC' }, tournamentDetails: { displayTitle: '8강 1경기' },
  tournament: { title: '송파 컵', status: 'in_progress', kind: 'regular_tournament', listImageUrl: null, coverImageUrl: '/uploads/cover.webp' },
  game: { state: 'SCHEDULED', visibilityPolicy: { mode: 'OFFICIAL_ONLY' }, currentOfficialRevision: null }, ...extra,
});
const INVITE_TOKEN = 'AbCdEfGhIjKlMnOpQrStUvWxYz012345';
const inviteRow = (id: string, extra: Record<string, unknown> = {}, team: Record<string, unknown> = {}) => ({
  id, teamId: 'team-1', expiresAt: hours(72), revokedAt: null,
  team: { name: '번개 FC', status: 'active', deletedAt: null, profile: { logoUrl: '/uploads/logo.webp' }, region: { name: '송파구' }, ...team }, ...extra,
});
const playerRow = (id: string, extra: Record<string, unknown> = {}) => ({ id, profile: { nickname: '번개 010-1234-5678', profileImageUrl: '/uploads/me.webp' }, ...extra });
const hostTally = (n: number) => [{ matchId: 'm1', status: 'active', role: 'host', _count: { _all: 1 } }, { matchId: 'm1', status: 'active', role: 'participant', _count: { _all: n - 1 } }];

type Fixture = {
  matches?: ReturnType<typeof matchRow>[];
  tallies?: { matchId: string; status: string; role: string; _count: { _all: number } }[];
  schedules?: ReturnType<typeof scheduleRow>[];
  liveTeamIds?: string[];
  hiddenTeamMatchIds?: string[];
  teamMatches?: ReturnType<typeof teamMatchRow>[];
  teams?: ReturnType<typeof teamRow>[];
  teamRoles?: { teamId: string; role: string }[];
  tournaments?: ReturnType<typeof tournamentRow>[];
  fixtures?: ReturnType<typeof fixtureRow>[];
  invites?: ReturnType<typeof inviteRow>[];
  players?: ReturnType<typeof playerRow>[];
};

/**
 * 읽기 전용 가짜 DB. `where` 를 해석하지는 않고 id 목록으로만 돌려준다 — 공개 조건 자체는 통합 스펙이 실제 DB 로 본다.
 * `v1TeamMatch.findMany` 는 숨길 팀 매치 조회(`AND`)와 카드·경로용 조회(`OR`)가 같은 모델이라 where 모양으로 가른다.
 */
function build(fixture: Fixture = {}) {
  const byId = <T extends { id: string }>(rows: T[] = []) => async ({ where }: { where: { id: { in: string[] } } }) => rows.filter((row) => where.id.in.includes(row.id));
  const prisma = {
    v1Match: { findMany: jest.fn(byId(fixture.matches)) },
    v1MatchParticipant: { groupBy: jest.fn(async () => fixture.tallies ?? []) },
    // Prisma 는 `select` 한 만큼만 돌려준다: 출석 줄은 `select.attendance` 가 있을 때만, 그 `where.userId` 의 것만 싣는다.
    v1TeamSchedule: {
      findMany: jest.fn(async ({ where, select }: { where: { id: { in: string[] } }; select: { attendance?: { where: { userId: string }; take: number } } }) =>
        (fixture.schedules ?? []).filter((row) => where.id.in.includes(row.id)).map(({ attendance, ...row }) => (
          select.attendance ? { ...row, attendance: attendance.filter((mine) => mine.userId === select.attendance!.where.userId).slice(0, select.attendance.take) } : row
        ))),
    },
    v1Team: {
      findMany: jest.fn(async ({ where }: { where: { id: { in: string[] } } }) => {
        // 일정 팀 살아 있음 조회(select id 만)와 팀 카드 조회를 가른다.
        const wanted = where.id.in;
        const cards = (fixture.teams ?? []).filter((team) => wanted.includes(team.id));
        return cards.length > 0 ? cards : wanted.filter((id) => (fixture.liveTeamIds ?? ['team-1']).includes(id)).map((id) => ({ id }));
      }),
    },
    v1TeamMatch: {
      findMany: jest.fn(async (args: { where: { AND?: { AND?: unknown }[]; id?: { in: string[] } } }) => {
        // 공개 경기 조회(AND 의 첫 조건이 다시 AND)와 숨길 팀 매치 조회(AND 의 첫 조건이 OR)는 AND 로, 카드·경로용 조회는 id 로 가른다.
        if (args.where.AND?.[0]?.AND !== undefined) {
          const wanted = (args.where.AND.find((part) => 'id' in part) as { id: { in: string[] } }).id.in;
          return (fixture.fixtures ?? []).filter((row) => wanted.includes(row.id));
        }
        return args.where.AND
          ? (fixture.hiddenTeamMatchIds ?? []).map((id) => ({ id }))
          : (fixture.teamMatches ?? []).filter((row) => args.where.id!.in.includes(row.id));
      }),
    },
    // 공개 대회 조회는 호출부 조건을 AND 의 마지막에 붙인다.
    v1Tournament: {
      findMany: jest.fn(async ({ where }: { where: { AND: { id?: { in: string[] } }[] } }) => {
        const wanted = where.AND.find((part) => part.id !== undefined)!.id!.in;
        return (fixture.tournaments ?? []).filter((row) => wanted.includes(row.id));
      }),
    },
    v1TeamInviteLink: { findMany: jest.fn(byId(fixture.invites)) },
    v1User: { findMany: jest.fn(byId(fixture.players)) },
    // 팀 카드·초대 카드의 칩은 `OR` 조건으로 한꺼번에, 일정 카드는 일정 팀 id 로 묻는다.
    v1TeamMembership: {
      findMany: jest.fn(async ({ where }: { where: { teamId?: { in: string[] } } }) =>
        (fixture.teamRoles ?? []).filter((row) => where.teamId === undefined || where.teamId.in.includes(row.teamId))),
    },
  };
  const overlay = new ShareCardOverlay(prisma as unknown as PrismaService);
  const calls = () => Object.values(prisma).reduce((sum, model) => sum + Object.values(model).reduce((n, fn) => n + (fn as jest.Mock).mock.calls.length, 0), 0);
  return { prisma, overlay, calls };
}

const present = async (fixture: Fixture, card: StoredShareCard, roomTeamId: string | null = null, lite = false) => {
  const { overlay } = build(fixture);
  const [view] = await overlay.present([{ card, roomTeamId }], { viewerId: VIEWER, now: NOW, lite });
  return view as ChatShareCardView;
};

/** 접힌 「볼 수 없음」 카드가 대상의 제목·일시·장소·이미지·종목을 내리지 않았는지. */
const expectUnavailable = (view: ChatShareCardView, title: string) => {
  expect(view).toMatchObject({ title, startAt: null, place: null, image: null, sport: null, viewer: null, live: { state: 'unavailable', collapsed: true, capacity: null, deadlineAt: null, recruitment: null, guest: null } });
};

describe('ShareCardOverlay', () => {
  describe('페이지 단위 조회', () => {
    it('카드가 없는 페이지는 아무것도 묻지 않는다', async () => {
      const { overlay, calls } = build();

      await expect(overlay.present([{ card: null, roomTeamId: null }, { card: null, roomTeamId: null }], { viewerId: VIEWER, now: NOW })).resolves.toEqual([null, null]);
      expect(calls()).toBe(0);
    });

    it('여덟 종류가 다 있어도 Prisma 호출은 13번 이하이고, 메시지가 10배가 돼도 같다', async () => {
      const page = (copies: number) => Array.from({ length: copies }, (_, i) => [
        stored('match', `m${i}`), stored('team_schedule', `s${i}`), stored('team_schedule', `sp${i}`, { route: `/team-matches/tm-legacy-${i}` }),
        stored('team_match', `tm${i}`), stored('team', `t${i}`), stored('tournament', `to${i}`), stored('fixture', `f${i}`),
        stored('team_invite', `i${i}`, { route: `/invite/${INVITE_TOKEN}` }), stored('player_card', `p${i}`),
      ]).flat().map((card) => ({ card, roomTeamId: 'team-1' }));
      const fixture = (copies: number): Fixture => ({
        matches: Array.from({ length: copies }, (_, i) => matchRow(`m${i}`)),
        schedules: Array.from({ length: copies }, (_, i) => [
          scheduleRow(`s${i}`, { visibility: 'PRIVATE', teamMatchId: `tm-link-${i}` }), scheduleRow(`sp${i}`),
        ]).flat(),
        teamMatches: Array.from({ length: copies }, (_, i) => teamMatchRow(`tm${i}`)),
        teams: Array.from({ length: copies }, (_, i) => teamRow(`t${i}`)),
        tournaments: Array.from({ length: copies }, (_, i) => tournamentRow(`to${i}`)),
        fixtures: Array.from({ length: copies }, (_, i) => fixtureRow(`f${i}`)),
        invites: Array.from({ length: copies }, (_, i) => inviteRow(`i${i}`)),
        players: Array.from({ length: copies }, (_, i) => playerRow(`p${i}`)),
      });

      const small = build(fixture(3));
      await small.overlay.present(page(3), { viewerId: VIEWER, now: NOW });
      const large = build(fixture(30));
      await large.overlay.present(page(30), { viewerId: VIEWER, now: NOW });

      expect(small.calls()).toBeLessThanOrEqual(13);
      expect(large.calls()).toBe(small.calls());
      // 팀 매치 카드와 옛 /team-matches/:id 경로는 한 번에, 숨겨진 팀 매치와 공개 경기는 각각 한 번에 묻는다.
      expect(large.prisma.v1TeamMatch.findMany).toHaveBeenCalledTimes(3);
      for (const model of [large.prisma.v1Tournament, large.prisma.v1TeamInviteLink, large.prisma.v1User]) expect(model.findMany).toHaveBeenCalledTimes(1);
    });

    it('route 는 어떤 카드에서도 같은 출처 경로 문자열이다 — 현재 웹 번들이 링크로 바로 쓰고 null 이면 렌더가 깨진다', async () => {
      const cards = [
        stored('match', 'm-live'), stored('match', 'm-gone'), stored('team_match', 'tm-live'), stored('team_match', 'tm-gone'),
        stored('team', 't-live'), stored('team', 't-gone'), stored('team_schedule', 's-public'), stored('team_schedule', 's-team'), stored('team_schedule', 's-gone'),
      ];
      const fixture: Fixture = {
        matches: [matchRow('m-live')], teamMatches: [teamMatchRow('tm-live')], teams: [teamRow('t-live')],
        schedules: [scheduleRow('s-public'), scheduleRow('s-team', { visibility: 'TEAM' })],
      };
      for (const lite of [false, true]) {
        const { overlay } = build(fixture);
        const views = await overlay.present(cards.map((card) => ({ card, roomTeamId: null })), { viewerId: VIEWER, now: NOW, lite });

        for (const view of views) {
          expect(typeof view?.route).toBe('string');
          expect(view?.route).toMatch(/^\/(?!\/)/);
          expect(typeof view?.title).toBe('string');
        }
        // 대조: 일부는 열려 있고(미리보기는 상태 칸 없이) 나머지는 접힌 한 줄이다 — 위 경로 검사가 두 쪽 모두를 지난다.
        expect(views.map((view) => view?.live?.state ?? 'open-no-live')).toEqual(lite
          ? ['open-no-live', 'unavailable', 'open-no-live', 'unavailable', 'open-no-live', 'unavailable', 'open-no-live', 'unavailable', 'unavailable']
          : ['open', 'unavailable', 'open', 'unavailable', 'open', 'unavailable', 'scheduled', 'unavailable', 'unavailable']);
      }
    });

    it('미리보기(lite)는 인원 집계·보는 사람 칩·모집을 묻지 않는다', async () => {
      const { overlay, prisma } = build({ matches: [matchRow('m1')], teams: [teamRow('t1')], teamMatches: [teamMatchRow('tm1')], schedules: [scheduleRow('s1')] });

      const views = await overlay.present(
        [stored('match', 'm1'), stored('team', 't1'), stored('team_match', 'tm1'), stored('team_schedule', 's1')].map((card) => ({ card, roomTeamId: null })),
        { viewerId: VIEWER, now: NOW, lite: true },
      );

      expect(prisma.v1MatchParticipant.groupBy).not.toHaveBeenCalled();
      expect(prisma.v1TeamMembership.findMany).not.toHaveBeenCalled();
      expect((prisma.v1Match.findMany.mock.calls as unknown as [{ select: Record<string, unknown> }][])[0][0].select).not.toHaveProperty('participants');
      // 보이는지는 본문과 같은 기준이다 — 제목은 살아 있는 대상의 것이고, 상태 칸은 비어 있다.
      expect(views.map((view) => [view?.title, view?.live])).toEqual([['수요일 풋살', null], ['번개 FC', null], ['일요일 친선', null], ['저장된 제목', null]]);
    });
  });

  describe('개인 매치', () => {
    it.each([
      ['모집 중 · 자리 여유', {}, 3, 'open'],
      ['자리가 2개 이하', {}, 8, 'closing_soon'],
      ['신청 마감이 하루 안', { deadlineAt: hours(5) }, 3, 'closing_soon'],
      ['정원이 참', {}, 10, 'closed'],
      ['호스트가 직접 마감(시작 전)', { status: 'closed' }, 3, 'closed'],
      ['마감이 지나 보류(시작 전)', { deadlineAt: hours(-1) }, 3, 'closed'],
      ['진행 확정', { proceedConfirmedAt: hours(-2) }, 5, 'scheduled'],
      ['경기 중', { startAt: hours(-1), endAt: hours(1) }, 10, 'live'],
      ['시작이 지나도록 열리지 못함', { startAt: hours(-1), endAt: hours(1) }, 3, 'ended'],
      ['종료', { status: 'completed' }, 10, 'ended'],
      ['취소', { status: 'cancelled' }, 3, 'cancelled'],
    ])('%s → %s', async (_label, extra, participants, state) => {
      const view = await present({ matches: [matchRow('m1', extra)], tallies: hostTally(participants) }, stored('match', 'm1'));

      expect(view.live).toMatchObject({ state, collapsed: ['closed', 'cancelled'].includes(state as string), capacity: { filled: participants, total: 10 } });
    });

    it('제목·일시·장소는 지금 값이고 저장된 보조 줄은 그대로다', async () => {
      const view = await present({ matches: [matchRow('m1', { title: '바뀐 제목 010-1234-5678', placeName: '새 구장' })], tallies: hostTally(3) }, stored('match', 'm1'));

      expect(view).toMatchObject({ title: '바뀐 제목 ***-****-****', place: '새 구장', startAt: hours(48).toISOString(), sub: '저장된 보조', sport: { code: 'futsal' } });
    });

    it('지워진 매치는 접힌 「볼 수 없는 매치」 한 줄이고 경로도 내리지 않는다', async () => {
      const view = await present({}, stored('match', 'gone'));

      expectUnavailable(view, '볼 수 없는 매치');
      expect(view.route).toBe('/matches');
      expect(view.sub).toBeNull();
    });

    it.each([
      ['호스트', { hostUserId: VIEWER }, 'host'],
      ['확정 참가자', { participants: [{ status: 'active' }] }, 'participant'],
      ['종료된 매치의 참가자', { participants: [{ status: 'completed' }] }, 'participant'],
      ['신청 대기', { applications: [{ status: 'requested' }] }, 'requested'],
      ['신청 승인', { applications: [{ status: 'approved' }] }, 'approved'],
      ['신청 거절', { applications: [{ status: 'rejected' }] }, 'rejected'],
    ])('보는 사람 칩 — %s → %s', async (_label, extra, code) => {
      const view = await present({ matches: [matchRow('m1', extra)], tallies: hostTally(3) }, stored('match', 'm1'));

      expect(view.viewer).toEqual({ code });
    });

    it.each([
      ['참여와 무관한 사람', {}],
      ['신청을 거두었거나 참가를 취소한 사람', { participants: [{ status: 'cancelled' }], applications: [{ status: 'withdrawn' }] }],
    ])('보는 사람 칩 — %s 는 없다', async (_label, extra) => {
      const view = await present({ matches: [matchRow('m1', extra)], tallies: hostTally(3) }, stored('match', 'm1'));

      expect(view.viewer).toBeNull();
    });
  });

  describe('친선 팀 매치', () => {
    it.each([
      ['모집 중', {}, 'open'],
      ['신청 마감이 하루 안', { deadlineAt: hours(3) }, 'closing_soon'],
      ['상대 확정 · 시작 전', { status: 'matched', approvedApplicantTeamId: 'team-2' }, 'matched'],
      ['경기 중', { status: 'matched', approvedApplicantTeamId: 'team-2', game: { state: 'LIVE' } }, 'live'],
      ['경기 기록 종료', { status: 'matched', approvedApplicantTeamId: 'team-2', game: { state: 'ENDED' } }, 'ended'],
      ['모집이 닫힘', { status: 'closed' }, 'closed'],
      ['일시 미정', { startAt: null }, 'scheduled'],
    ])('%s → %s', async (_label, extra, state) => {
      const view = await present({ teamMatches: [teamMatchRow('tm1', extra)] }, stored('team_match', 'tm1'));

      expect(view.live).toMatchObject({ state, collapsed: state === 'closed' });
      expect(view).toMatchObject({ title: '일요일 친선', place: '잠실' });
    });

    it('공개 조건을 못 넘은 팀 매치(취소·보관·삭제)는 조회에서 빠져 접힌 「볼 수 없는 팀 매치」가 된다', async () => {
      const view = await present({ teamMatches: [] }, stored('team_match', 'tm-cancelled'));

      expectUnavailable(view, '볼 수 없는 팀 매치');
      expect(view.route).toBe('/team-matches');
    });

    it.each([
      ['리그', { leagueId: 'league-1', tournamentId: 'league-1' }],
      ['대회', { tournamentId: 'cup-1' }],
    ])('%s 경기가 팀 매치 카드의 대상이면 제목·장소를 내리지 않고 가린다', async (_label, extra) => {
      const view = await present({ teamMatches: [teamMatchRow('tm1', extra)] }, stored('team_match', 'tm1'));

      expectUnavailable(view, '볼 수 없는 팀 매치');
    });

    it('목록 이미지를 우선하고, 같은 출처가 아닌 주소는 싣지 않는다', async () => {
      const own = await present({ teamMatches: [teamMatchRow('tm1', { listImageUrl: '/uploads/list.webp', imageUrl: '/uploads/full.webp' })] }, stored('team_match', 'tm1'));
      const external = await present({ teamMatches: [teamMatchRow('tm1', { imageUrl: 'https://evil.example/x.png' })] }, stored('team_match', 'tm1'));

      expect(own.image).toEqual({ url: '/uploads/list.webp', shape: 'wide' });
      expect(external.image).toBeNull();
    });

    it.each([
      ['백슬래시로 시작', '/\\evil.example/x.png'],
      ['탭이 낀 경로', '/\t/evil.example/x.png'],
      ['프로토콜 상대 주소', '//evil.example/x.png'],
      ['업로드 밖의 같은 출처 경로', '/api/v1/auth/logout'],
    ])('매치·팀 매치·팀의 이미지가 %s 이면 싣지 않는다', async (_label, hostile) => {
      const match = await present({ matches: [matchRow('m1', { imageUrl: hostile })] }, stored('match', 'm1'));
      const teamMatch = await present({ teamMatches: [teamMatchRow('tm1', { listImageUrl: hostile })] }, stored('team_match', 'tm1'));
      const team = await present({ teams: [teamRow('t1', { profile: { logoUrl: hostile, coverImageUrl: hostile, memberGoalCount: null } })] }, stored('team', 't1'));

      expect([match.image, teamMatch.image, team.image]).toEqual([null, null, null]);
    });
  });

  describe('팀', () => {
    it('모집 중이면 모집 정보와 인원(현재/목표)을 싣는다', async () => {
      const recruitment = { positions: ['GK'], ageGroups: ['20s'], gender: 'female', message: '같이 뛰어요', startedAt: hours(-24), endsAt: hours(24 * 5), closedAt: null };
      const view = await present({ teams: [teamRow('t1', { recruitment })] }, stored('team', 't1'));

      expect(view).toMatchObject({ title: '번개 FC', sub: '송파구', sport: { code: 'futsal' } });
      expect(view.live).toMatchObject({
        state: 'open', collapsed: false, capacity: { filled: 12, total: 20 },
        recruitment: { positions: ['GK'], ageGroups: ['20s'], gender: 'female', message: '같이 뛰어요', endsAt: hours(24 * 5).toISOString() },
      });
    });

    it('모집 문구의 전화번호는 가린다', async () => {
      const recruitment = { positions: [], ageGroups: [], message: '문의는 010-1234-5678 로 주세요', startedAt: hours(-24), endsAt: hours(24 * 5), closedAt: null };
      const view = await present({ teams: [teamRow('t1', { recruitment })] }, stored('team', 't1'));

      expect(view.live?.recruitment?.message).toBe('문의는 ***-****-**** 로 주세요');
      expect(JSON.stringify(view)).not.toContain('1234');
    });

    it('모집 문구가 없으면 null 이다', async () => {
      const recruitment = { positions: [], ageGroups: [], message: null, startedAt: hours(-24), endsAt: hours(24 * 5), closedAt: null };

      expect((await present({ teams: [teamRow('t1', { recruitment })] }, stored('team', 't1'))).live?.recruitment?.message).toBeNull();
    });

    it('모집 마감이 하루 안이면 마감 임박, 모집을 안 하면 모집 칸이 없다', async () => {
      const soon = { positions: [], ageGroups: [], message: null, startedAt: hours(-24), endsAt: hours(6), closedAt: null };
      const closing = await present({ teams: [teamRow('t1', { recruitment: soon })] }, stored('team', 't1'));
      const quiet = await present({ teams: [teamRow('t1')] }, stored('team', 't1'));

      expect(closing.live).toMatchObject({ state: 'closing_soon', deadlineAt: hours(6).toISOString() });
      expect(quiet.live).toMatchObject({ state: 'open', recruitment: null });
    });

    it('목표 인원이 없으면 total 은 null 이다', async () => {
      const view = await present({ teams: [teamRow('t1', { profile: { logoUrl: null, coverImageUrl: null, memberGoalCount: null } })] }, stored('team', 't1'));

      expect(view.live?.capacity).toEqual({ filled: 12, total: null });
    });

    it('해체된 팀은 접지 않고 「해체됨」으로, 없는(정지·삭제) 팀은 접힌 한 줄로 가린다', async () => {
      const dissolved = await present({ teams: [teamRow('t1', { status: 'archived' })] }, stored('team', 't1'));
      const gone = await present({ teams: [] }, stored('team', 't-suspended'));

      expect(dissolved.live).toMatchObject({ state: 'dissolved', collapsed: false, recruitment: null });
      expect(dissolved.title).toBe('번개 FC');
      expectUnavailable(gone, '볼 수 없는 팀');
      expect(gone.route).toBe('/teams');
    });

    it('커버가 있으면 2:1 커버, 로고만 있으면 아바타형, 둘 다 같은 출처가 아니면 이미지 없음', async () => {
      const cover = await present({ teams: [teamRow('t1', { profile: { logoUrl: '/uploads/logo.webp', coverImageUrl: '/uploads/cover.webp', memberGoalCount: null } })] }, stored('team', 't1'));
      const logo = await present({ teams: [teamRow('t1', { profile: { logoUrl: '/uploads/logo.webp', coverImageUrl: null, memberGoalCount: null } })] }, stored('team', 't1'));
      const none = await present({ teams: [teamRow('t1', { profile: { logoUrl: 'https://evil.example/l.png', coverImageUrl: null, memberGoalCount: null } })] }, stored('team', 't1'));

      expect(cover.image).toEqual({ url: '/uploads/cover.webp', shape: 'wide' });
      expect(logo.image).toEqual({ url: '/uploads/logo.webp', shape: 'avatar' });
      expect(none.image).toBeNull();
    });

    it.each([
      ['팀장', 'owner', 'team_operator'],
      ['매니저', 'manager', 'team_operator'],
      ['일반 팀원', 'member', 'team_member'],
    ])('보는 사람 칩 — %s → %s', async (_label, role, code) => {
      const view = await present({ teams: [teamRow('t1')], teamRoles: [{ teamId: 't1', role }] }, stored('team', 't1'));

      expect(view.viewer).toEqual({ code });
    });

    it('팀원이 아닌 사람에게는 칩이 없다', async () => {
      expect((await present({ teams: [teamRow('t1')], teamRoles: [] }, stored('team', 't1'))).viewer).toBeNull();
    });
  });

  describe('팀 일정 — 읽는 방과 보는 사람에 따라 내용을 가린다', () => {
    const visibleIn = async (visibility: string, roomTeamId: string | null, operator = false, extra: Fixture = {}) =>
      (await present({ schedules: [scheduleRow('s1', { visibility })], teamRoles: operator ? [{ teamId: 'team-1', role: 'manager' }] : [], ...extra }, stored('team_schedule', 's1'), roomTeamId)).title === '저장된 제목';

    it.each([
      ['공개 일정 · 방 없음(매치·컨택 방)', 'PUBLIC', null, false],
      ['공개 일정 · 다른 팀의 방', 'PUBLIC', 'team-9', false],
      ['팀 내 공개(TEAM) · 그 팀의 방', 'TEAM', 'team-1', false],
      ['팀 내 공개(MEMBERS) · 그 팀의 방', 'MEMBERS', 'team-1', false],
      ['비공개 · 그 팀의 방 · 팀장·매니저', 'PRIVATE', 'team-1', true],
    ])('보인다: %s', async (_label, visibility, room, operator) => {
      expect(await visibleIn(visibility, room, operator)).toBe(true);
    });

    it.each([
      ['팀 내 공개(TEAM) · 방 없음', 'TEAM', null, false],
      ['팀 내 공개(TEAM) · 다른 팀의 방', 'TEAM', 'team-9', false],
      ['팀 내 공개(MEMBERS) · 다른 팀의 방', 'MEMBERS', 'team-9', false],
      ['비공개 · 그 팀의 방 · 일반 팀원', 'PRIVATE', 'team-1', false],
      ['비공개 · 방 없음 · 팀장이어도', 'PRIVATE', null, true],
      ['비공개 · 다른 팀의 방 · 팀장이어도', 'PRIVATE', 'team-9', true],
    ])('가려진다: %s', async (_label, visibility, room, operator) => {
      expect(await visibleIn(visibility, room, operator)).toBe(false);
    });

    it('가려진 카드는 접힌 「팀 일정」 한 줄이고 경로·보조 줄만 남는다(전화번호는 가려서)', async () => {
      const view = await present({ schedules: [scheduleRow('s1', { visibility: 'TEAM' })] }, stored('team_schedule', 's1', { sub: '번개 FC 010-1234-5678' }), null);

      expectUnavailable(view, '팀 일정');
      expect(view).toMatchObject({ sub: '번개 FC ***-****-****', route: '/team_schedule/s1' });
    });

    it.each([
      ['일정이 지워짐', { schedules: [] }],
      ['일정의 팀이 살아 있지 않음', { schedules: [scheduleRow('s1')], liveTeamIds: [] }],
      ['팀 매치가 숨겨짐', { schedules: [scheduleRow('s1', { teamMatchId: 'tm-1' })], hiddenTeamMatchIds: ['tm-1'] }],
    ] as [string, Fixture][])('모두에게 사라진 일정은 공개·팀 방·팀장이어도 보조 줄·경로까지 내린다: %s', async (_label, fixture) => {
      for (const roomTeamId of [null, 'team-1']) {
        const view = await present({ ...fixture, teamRoles: [{ teamId: 'team-1', role: 'owner' }] }, stored('team_schedule', 's1', { sub: '번개 FC 010-1234-5678' }), roomTeamId);

        expectUnavailable(view, '팀 일정');
        expect(view).toMatchObject({ sub: null, route: '/teams' });
      }
    });

    it('대조: 숨겨지지 않은 같은 일정은 그대로 보이고, 청중 때문에만 가린 일정은 보조 줄·경로를 남긴다', async () => {
      expect((await present({ schedules: [scheduleRow('s1', { teamMatchId: 'tm-1' })] }, stored('team_schedule', 's1'))).live?.state).toBe('scheduled');

      const audienceOnly = await present({ schedules: [scheduleRow('s1', { visibility: 'TEAM' })] }, stored('team_schedule', 's1', { sub: '번개 FC' }), 'team-9');
      expectUnavailable(audienceOnly, '팀 일정');
      expect(audienceOnly).toMatchObject({ sub: '번개 FC', route: '/team_schedule/s1' });
    });

    it.each([
      ['SCHEDULED', 'scheduled', false],
      ['CANCELLED', 'cancelled', true],
      ['COMPLETED', 'ended', false],
    ])('일정 상태 %s → %s', async (state, expected, collapsed) => {
      const view = await present({ schedules: [scheduleRow('s1', { state, rsvpDeadlineAt: hours(10) })] }, stored('team_schedule', 's1'));

      expect(view.live).toMatchObject({ state: expected, collapsed, deadlineAt: hours(10).toISOString() });
    });

    it.each([
      ['시작 전', { startAt: hours(1), endAt: hours(3) }, 'scheduled'],
      ['시작했지만 끝나지 않음', { startAt: hours(-1), endAt: hours(1) }, 'scheduled'],
      ['종료 시각이 바로 지금', { startAt: hours(-2), endAt: NOW }, 'ended'],
      ['끝났지만 아직 완료 처리되지 않음', { startAt: hours(-50), endAt: hours(-48) }, 'ended'],
      ['끝난 뒤에도 취소는 취소', { state: 'CANCELLED', startAt: hours(-50), endAt: hours(-48) }, 'cancelled'],
    ])('완료 처리를 기다리는 일정은 종료 시각으로 가른다: %s → %s', async (_label, extra, expected) => {
      const view = await present({ schedules: [scheduleRow('s1', extra)] }, stored('team_schedule', 's1'));

      expect(view.live?.state).toBe(expected);
    });

    it('일시는 지금 일정 값이고 제목·장소는 저장된 값이다', async () => {
      const view = await present({ schedules: [scheduleRow('s1', { startAt: hours(30) })] }, stored('team_schedule', 's1'));

      expect(view).toMatchObject({ startAt: hours(30).toISOString(), title: '저장된 제목', place: '저장된 장소' });
    });

    it('옛 /team-matches/:id 경로는 대회·리그 경기 상세로 바꾸고, 친선·일반 일정은 그대로 둔다', async () => {
      const rows = [teamMatchRow('tm-league', { leagueId: 'league-1', tournamentId: 'league-1' }), teamMatchRow('tm-cup', { tournamentId: 'cup-1' }), teamMatchRow('tm-friendly')];
      const { overlay } = build({ schedules: ['a', 'b', 'c', 'd'].map((id) => scheduleRow(id)), teamMatches: rows });
      const cards = [
        stored('team_schedule', 'a', { route: '/team-matches/tm-league' }), stored('team_schedule', 'b', { route: '/team-matches/tm-cup' }),
        stored('team_schedule', 'c', { route: '/team-matches/tm-friendly' }), stored('team_schedule', 'd', { route: '/teams/team-1/schedules/d' }),
      ];

      const views = await overlay.present(cards.map((card) => ({ card, roomTeamId: null })), { viewerId: VIEWER, now: NOW });

      expect(views.map((view) => view?.route)).toEqual([
        '/league-matches/league-1/fixtures/tm-league', '/tournaments/cup-1/matches/tm-cup', '/team-matches/tm-friendly', '/teams/team-1/schedules/d',
      ]);
    });

    describe('참석 응답(rsvp) — 팀 방에서 읽는 활성 팀원만, 읽는 사람 본인의 답만', () => {
      const MEMBER = [{ teamId: 'team-1', role: 'member' }];
      const answer = (userId: string, status: string, version = 3, waitlistPosition: number | null = null): AttendanceRow => ({ userId, status, version, waitlistPosition });
      const rsvpOf = async (fixture: Fixture, roomTeamId: string | null = 'team-1', viewerId = VIEWER, lite = false) => {
        const { overlay } = build(fixture);
        const [view] = await overlay.present([{ card: stored('team_schedule', 's1'), roomTeamId }], { viewerId, now: NOW, lite });
        return view?.rsvp ?? null;
      };

      it('팀 방의 활성 팀원은 내 답과 그 출석 행의 버전을 받고, 응답은 열려 있다', async () => {
        const schedules = [scheduleRow('s1', { attendance: [answer(VIEWER, 'NOT_GOING', 4)] })];

        expect(await rsvpOf({ schedules, teamRoles: MEMBER })).toEqual({ teamId: 'team-1', open: true, response: { status: 'NOT_GOING', version: 4, waitlistPosition: null } });
      });

      it('아직 답하지 않았으면 response 는 null 이다(첫 응답은 버전 0)', async () => {
        expect(await rsvpOf({ schedules: [scheduleRow('s1')], teamRoles: MEMBER })).toEqual({ teamId: 'team-1', open: true, response: null });
      });

      it('정원이 차서 대기 중이면 대기 순번을 그대로 싣는다', async () => {
        const schedules = [scheduleRow('s1', { attendance: [answer(VIEWER, 'WAITLISTED', 1, 2)] })];

        expect((await rsvpOf({ schedules, teamRoles: MEMBER }))?.response).toEqual({ status: 'WAITLISTED', version: 1, waitlistPosition: 2 });
      });

      it('같은 일정을 읽어도 두 팀원은 각자 자기 답만 받는다', async () => {
        const schedules = [scheduleRow('s1', { attendance: [answer(VIEWER, 'GOING', 2), answer('other', 'NOT_GOING', 7)] })];
        const teamRoles = [...MEMBER];

        expect((await rsvpOf({ schedules, teamRoles }, 'team-1', VIEWER))?.response).toEqual({ status: 'GOING', version: 2, waitlistPosition: null });
        expect((await rsvpOf({ schedules, teamRoles }, 'team-1', 'other'))?.response).toEqual({ status: 'NOT_GOING', version: 7, waitlistPosition: null });
        expect((await rsvpOf({ schedules, teamRoles }, 'team-1', 'no-answer'))?.response).toBeNull();
      });

      it.each([
        ['응답 마감이 지났다', { rsvpDeadlineAt: hours(-1) }, false],
        ['응답 마감이 남았다', { rsvpDeadlineAt: hours(1) }, true],
        ['응답 마감이 없다', { rsvpDeadlineAt: null }, true],
        ['마감 시각이 바로 지금이다', { rsvpDeadlineAt: NOW }, true],
        ['취소된 일정이다', { state: 'CANCELLED' }, false],
        ['종료된 일정이다', { state: 'COMPLETED' }, false],
      ])('열림 여부는 출석 쓰기 규칙과 같다: %s → open=%s', async (_label, extra, open) => {
        const rsvp = await rsvpOf({ schedules: [scheduleRow('s1', { ...extra, attendance: [answer(VIEWER, 'GOING')] })], teamRoles: MEMBER });

        // 닫혀도 내 답은 그대로 보여 준다.
        expect(rsvp).toMatchObject({ open, response: { status: 'GOING' } });
      });

      it.each([
        ['팀원이 아니다', [], 'team-1'],
        ['팀원이지만 다른 팀의 방이다', MEMBER, 'team-9'],
        ['팀원이지만 방이 없다(매치·컨택 방)', MEMBER, null],
      ] as [string, { teamId: string; role: string }[], string | null][])('응답 칸이 없다: %s', async (_label, teamRoles, roomTeamId) => {
        expect(await rsvpOf({ schedules: [scheduleRow('s1')], teamRoles }, roomTeamId)).toBeNull();
      });

      it('다른 팀의 방에 놓인 공개 일정은 그 팀의 팀원이어도 카드만 보인다', async () => {
        const { overlay } = build({ schedules: [scheduleRow('s1')], teamRoles: MEMBER });
        const [view] = await overlay.present([{ card: stored('team_schedule', 's1'), roomTeamId: 'team-9' }], { viewerId: VIEWER, now: NOW });

        expect(view).toMatchObject({ title: '저장된 제목', rsvp: null });
      });

      it('비공개 일정은 팀장·매니저의 팀 방에서만 응답 칸이 있고, 일반 팀원에게는 카드째 가려진다', async () => {
        const schedules = [scheduleRow('s1', { visibility: 'PRIVATE' })];

        expect(await rsvpOf({ schedules, teamRoles: [{ teamId: 'team-1', role: 'manager' }] })).toMatchObject({ open: true });
        const hidden = await present({ schedules, teamRoles: MEMBER }, stored('team_schedule', 's1'), 'team-1');
        expect(hidden).toMatchObject({ live: { state: 'unavailable' }, rsvp: null });
      });

      it('미리보기(lite)는 출석 줄도 팀 역할도 묻지 않는다', async () => {
        const { overlay, prisma } = build({ schedules: [scheduleRow('s1', { attendance: [answer(VIEWER, 'GOING')] })], teamRoles: MEMBER });

        const [view] = await overlay.present([{ card: stored('team_schedule', 's1'), roomTeamId: 'team-1' }], { viewerId: VIEWER, now: NOW, lite: true });

        expect(view?.rsvp).toBeNull();
        expect(prisma.v1TeamMembership.findMany).not.toHaveBeenCalled();
        expect((prisma.v1TeamSchedule.findMany.mock.calls as unknown as [{ select: Record<string, unknown> }][])[0][0].select).not.toHaveProperty('attendance');
      });

      it('일정이 몇 개든 출석·역할은 한 번씩만 묻는다(출석은 일정 행의 한 관계다)', async () => {
        const schedules = Array.from({ length: 20 }, (_, i) => scheduleRow(`s${i}`, { attendance: [answer(VIEWER, 'GOING')] }));
        const { overlay, prisma } = build({ schedules, teamRoles: MEMBER });

        const views = await overlay.present(schedules.map((row) => ({ card: stored('team_schedule', row.id), roomTeamId: 'team-1' })), { viewerId: VIEWER, now: NOW });

        expect(views.every((view) => view?.rsvp?.response?.status === 'GOING')).toBe(true);
        expect(prisma.v1TeamSchedule.findMany).toHaveBeenCalledTimes(1);
        expect(prisma.v1TeamMembership.findMany).toHaveBeenCalledTimes(1);
      });
    });

    describe('용병 모집', () => {
      const guest = (visibility: string) => ({ state: 'OPEN', slots: 2, closesAt: hours(20), visibility });
      const guestOf = async (visibility: string, roomTeamId: string | null, lite = false) =>
        (await present({ schedules: [scheduleRow('s1', { guestRecruitment: guest(visibility) })] }, stored('team_schedule', 's1'), roomTeamId, lite)).live?.guest ?? null;

      it('그 팀의 방이거나 모집이 공개일 때만 싣는다', async () => {
        const open = { state: 'OPEN', slots: 2, closesAt: hours(20).toISOString() };
        expect(await guestOf('TEAM', 'team-1')).toEqual(open);
        expect(await guestOf('PUBLIC', 'team-1')).toEqual(open);
        expect(await guestOf('PUBLIC', 'team-9')).toEqual(open);
        expect(await guestOf('PUBLIC', null)).toEqual(open);
        expect(await guestOf('TEAM', 'team-9')).toBeNull();
        expect(await guestOf('TEAM', null)).toBeNull();
      });

      it('미리보기는 싣지 않는다', async () => {
        expect(await guestOf('PUBLIC', 'team-1', true)).toBeNull();
      });
    });
  });

  describe('대회·리그', () => {
    it.each([
      ['초안', { status: 'draft' }, 'scheduled', false],
      ['접수 중 · 자리 여유', {}, 'open', false],
      ['접수 중 · 자리가 2팀 이하', { _count: { registrations: 14 } }, 'closing_soon', false],
      ['접수 중 · 마감이 하루 안', { registrationDeadlineAt: hours(5) }, 'closing_soon', false],
      ['접수 중 · 마감이 지남', { registrationDeadlineAt: hours(-1) }, 'closed', true],
      ['접수 중 · 정원이 참', { _count: { registrations: 16 } }, 'closed', true],
      ['접수 마감', { status: 'closed' }, 'closed', true],
      ['진행 중', { status: 'in_progress' }, 'live', false],
      ['종료', { status: 'completed' }, 'ended', false],
      ['취소', { status: 'cancelled' }, 'cancelled', true],
    ])('%s → %s', async (_label, extra, state, collapsed) => {
      const view = await present({ tournaments: [tournamentRow('to1', extra)] }, stored('tournament', 'to1'));

      expect(view.live).toMatchObject({ state, collapsed });
    });

    it('제목·일시·장소는 지금 값이고 대회는 정원이 팀 수, 리그는 최대 팀 수이며 확정된 팀만 센다', async () => {
      const cup = await present({ tournaments: [tournamentRow('to1', { title: '바뀐 이름 010-1234-5678' })] }, stored('tournament', 'to1'));
      const league = await present({ tournaments: [tournamentRow('to1', { kind: 'regular_league', maxTeams: 12, teamCount: 99, _count: { registrations: 5 } })] }, stored('tournament', 'to1'));

      expect(cup).toMatchObject({ title: '바뀐 이름 ***-****-****', place: '잠실 보조구장', startAt: hours(240).toISOString(), route: '/tournaments/to1', sport: { code: 'futsal' } });
      expect(cup.live?.capacity).toEqual({ filled: 4, total: 16 });
      expect(league.live?.capacity).toEqual({ filled: 5, total: 12 });
      expect(league.route).toBe('/league-matches/to1');
    });

    it('목록 이미지를 우선하고 같은 출처가 아닌 주소는 싣지 않는다', async () => {
      const list = await present({ tournaments: [tournamentRow('to1', { listImageUrl: '/uploads/list.webp', coverImageUrl: '/uploads/cover.webp' })] }, stored('tournament', 'to1'));
      const cover = await present({ tournaments: [tournamentRow('to1', { coverImageUrl: '/uploads/cover.webp' })] }, stored('tournament', 'to1'));
      const hostile = await present({ tournaments: [tournamentRow('to1', { listImageUrl: 'https://evil.example/x.png' })] }, stored('tournament', 'to1'));

      expect([list.image, cover.image, hostile.image]).toEqual([{ url: '/uploads/list.webp', shape: 'wide' }, { url: '/uploads/cover.webp', shape: 'wide' }, null]);
    });

    it('미리보기(lite)는 상태 칸 없이 제목만 싣고 팀 수를 세지 않는다', async () => {
      const { overlay, prisma } = build({ tournaments: [tournamentRow('to1')] });

      const [view] = await overlay.present([{ card: stored('tournament', 'to1'), roomTeamId: null }], { viewerId: VIEWER, now: NOW, lite: true });

      expect(view).toMatchObject({ title: '송파 컵', live: null });
      expect((prisma.v1Tournament.findMany.mock.calls as unknown as [{ select: Record<string, unknown> }][])[0][0].select).not.toHaveProperty('_count');
    });

    it('공개 조건을 못 넘은 대회는 접힌 「볼 수 없는 대회」이고 저장된 제목·일시·장소를 내리지 않는다', async () => {
      const view = await present({ tournaments: [] }, stored('tournament', 'gone'));

      expectUnavailable(view, '볼 수 없는 대회');
      expect(view).toMatchObject({ route: '/tournaments', sub: null });
    });
  });

  describe('대회·리그 경기', () => {
    it('팀 이름이 든 제목·일시·장소·대회 이름·대회 이미지는 지금 값이다', async () => {
      const view = await present({ fixtures: [fixtureRow('f1', { placeName: '새 구장 010-1234-5678' })] }, stored('fixture', 'f1', { sub: '옛 대회 이름' }));

      expect(view).toMatchObject({
        title: '번개 FC vs 천둥 FC', place: '새 구장 ***-****-****', startAt: hours(30).toISOString(), sub: '송파 컵', sport: { code: 'futsal' },
        image: { url: '/uploads/cover.webp', shape: 'wide' }, route: '/fixture/f1',
      });
      expect(view.live).toMatchObject({ state: 'scheduled', collapsed: false, score: null });
    });

    it.each([
      ['참가팀을 감추는 대회(접수 중)', { tournament: { title: '송파 컵', status: 'open', kind: 'regular_tournament', listImageUrl: null, coverImageUrl: null } }],
      ['참가팀을 감추는 리그(준비 중)', { leagueId: 'l1', tournament: { title: '주말 리그', status: 'draft', kind: 'regular_league', listImageUrl: null, coverImageUrl: null } }],
    ])('팀 이름이 제목에 들어가지 않는다: %s', async (_label, extra) => {
      const view = await present({ fixtures: [fixtureRow('f1', extra)] }, stored('fixture', 'f1'));

      expect(view.title).toBe('8강 1경기');
      expect(JSON.stringify(view)).not.toContain('번개');
    });

    it('대조: 팀을 보여 주는 리그(진행 중)는 팀 이름이 든다', async () => {
      const view = await present({ fixtures: [fixtureRow('f1', { leagueId: 'l1', tournament: { title: '주말 리그', status: 'in_progress', kind: 'regular_league', listImageUrl: null, coverImageUrl: null } })] }, stored('fixture', 'f1'));

      expect(view.title).toBe('번개 FC vs 천둥 FC');
    });

    it.each([
      ['경기 전', 'SCHEDULED', 'scheduled', false],
      ['경기 중', 'LIVE', 'live', false],
      ['일시정지도 경기 중', 'PAUSED', 'live', false],
      ['종료', 'ENDED', 'ended', false],
      ['취소', 'CANCELLED', 'cancelled', true],
    ])('경기 상태: %s → %s', async (_label, gameState, state, collapsed) => {
      const view = await present({ fixtures: [fixtureRow('f1', { game: { state: gameState, visibilityPolicy: { mode: 'LIVE' }, currentOfficialRevision: null } })] }, stored('fixture', 'f1'));

      expect(view.live).toMatchObject({ state, collapsed });
    });

    it('운영자가 취소한 대진은 게임이 진행 중이어도 취소다', async () => {
      const view = await present({ fixtures: [fixtureRow('f1', { status: 'cancelled', game: { state: 'LIVE', visibilityPolicy: { mode: 'LIVE' }, currentOfficialRevision: null } })] }, stored('fixture', 'f1'));

      expect(view.live).toMatchObject({ state: 'cancelled', collapsed: true });
    });

    describe('점수는 공식 결과만, 공개 정책이 허락할 때만', () => {
      const game = (mode: string, revision: Record<string, unknown> | null) => ({ state: 'ENDED', visibilityPolicy: { mode }, currentOfficialRevision: revision });
      const official = { state: 'OFFICIAL', score: { home: 3, away: 1 }, officialAt: hours(-1) };
      const scoreOf = async (mode: string, revision: Record<string, unknown> | null) =>
        (await present({ fixtures: [fixtureRow('f1', { game: game(mode, revision) })] }, stored('fixture', 'f1'))).live?.score;

      it('확정된 결과가 있으면 점수를 싣는다(중첩 형태로 저장된 옛 결과도)', async () => {
        expect(await scoreOf('OFFICIAL_ONLY', official)).toEqual({ home: 3, away: 1 });
        expect(await scoreOf('LIVE', { ...official, score: { regulation: { home: 2, away: 2 }, penalty: { home: 4, away: 3 } } })).toEqual({ home: 2, away: 2 });
      });

      it.each([
        ['숨김 정책(조회에서 이미 걸러지지만 점수는 새지 않는다)', 'HIDDEN', official],
        ['상태만 공개하는 정책', 'STATUS_ONLY', official],
        ['확정되지 않은 제출본', 'LIVE', { ...official, state: 'SUBMITTED' }],
        ['확정 시각이 없는 결과', 'OFFICIAL_ONLY', { ...official, officialAt: null }],
        ['점수를 읽을 수 없는 결과', 'OFFICIAL_ONLY', { ...official, score: { incomplete: true } }],
        ['결과 없음', 'OFFICIAL_ONLY', null],
      ])('싣지 않는다: %s', async (_label, mode, revision) => {
        expect(await scoreOf(mode, revision)).toBeNull();
      });
    });

    it('미리보기(lite)는 제목만 싣고 상태 칸이 없다', async () => {
      const { overlay } = build({ fixtures: [fixtureRow('f1')] });

      const [view] = await overlay.present([{ card: stored('fixture', 'f1'), roomTeamId: null }], { viewerId: VIEWER, now: NOW, lite: true });

      expect(view).toMatchObject({ title: '번개 FC vs 천둥 FC', live: null });
    });

    it('공개 조건을 못 넘은 경기는 접힌 「볼 수 없는 경기」이고 팀 이름·장소를 내리지 않는다', async () => {
      const view = await present({ fixtures: [] }, stored('fixture', 'gone', { title: '번개 FC vs 천둥 FC', place: '잠실 보조구장', sub: '송파 컵' }));

      expectUnavailable(view, '볼 수 없는 경기');
      expect(view).toMatchObject({ route: '/tournaments', sub: null });
      expect(JSON.stringify(view)).not.toContain('번개');
    });
  });

  describe('팀 초대', () => {
    const inviteCard = (extra: Partial<StoredShareCard> = {}) => stored('team_invite', 'i1', { route: `/invite/${INVITE_TOKEN}`, sub: '저장된 보조', ...extra });

    it('쓸 수 있는 링크는 지금 팀 이름·지역·로고와 만료 시각으로, 토큰이 든 경로로 열린다', async () => {
      const view = await present({ invites: [inviteRow('i1')] }, inviteCard());

      expect(view).toMatchObject({
        title: '번개 FC', sub: '송파구', route: `/invite/${INVITE_TOKEN}`, image: { url: '/uploads/logo.webp', shape: 'avatar' }, sport: { code: 'futsal' },
      });
      expect(view.live).toEqual(expect.objectContaining({
        state: 'open', collapsed: false, deadlineAt: hours(72).toISOString(), extra: { overall: null, appearances: 0, tier: null, expiresAt: hours(72).toISOString() },
      }));
    });

    it('만료가 없는 링크는 마감 시각 없이 열려 있다', async () => {
      const view = await present({ invites: [inviteRow('i1', { expiresAt: null })] }, inviteCard());

      expect(view.live).toEqual(expect.objectContaining({
        state: 'open', collapsed: false, deadlineAt: null, extra: { overall: null, appearances: 0, tier: null, expiresAt: null },
      }));
    });

    it('만료가 하루 안이면 마감 임박이다', async () => {
      const view = await present({ invites: [inviteRow('i1', { expiresAt: hours(5) })] }, inviteCard());

      expect(view.live?.state).toBe('closing_soon');
    });

    it.each([
      ['만료', { expiresAt: hours(-1) }, 'expired'],
      ['재발급으로 폐기', { revokedAt: hours(-2) }, 'revoked'],
    ])('죽은 링크(%s)는 팀 이름이 든 접힌 한 줄이고 토큰이 든 경로를 다시 내리지 않는다', async (_label, extra, state) => {
      const view = await present({ invites: [inviteRow('i1', extra)] }, inviteCard());

      expect(view).toMatchObject({ title: '번개 FC', route: '/teams', live: { state, collapsed: true } });
      expect(JSON.stringify(view)).not.toContain(INVITE_TOKEN);
    });

    it.each([
      ['해체된 팀', { status: 'archived' }],
      ['삭제된 팀', { deletedAt: hours(-1) }],
    ])('%s 의 링크는 팀 이름도 내리지 않는 「볼 수 없는 초대」다 — 죽은 링크보다 팀 해체가 먼저다', async (_label, team) => {
      const view = await present({ invites: [inviteRow('i1', { expiresAt: hours(-1) }, team)] }, inviteCard());

      expectUnavailable(view, '볼 수 없는 초대');
      expect(view.route).toBe('/teams');
      expect(JSON.stringify(view)).not.toContain('번개');
      expect(JSON.stringify(view)).not.toContain(INVITE_TOKEN);
    });

    it('행이 없는 링크도 「볼 수 없는 초대」다', async () => {
      const view = await present({ invites: [] }, inviteCard());

      expectUnavailable(view, '볼 수 없는 초대');
      expect(JSON.stringify(view)).not.toContain(INVITE_TOKEN);
    });

    it.each([
      ['팀장', 'owner', 'team_operator'],
      ['일반 팀원', 'member', 'team_member'],
    ])('보는 사람이 그 팀의 %s 이면 칩 %s', async (_label, role, code) => {
      const view = await present({ invites: [inviteRow('i1')], teamRoles: [{ teamId: 'team-1', role }] }, inviteCard());

      expect(view.viewer).toEqual({ code });
    });

    it('다른 팀의 팀원이거나 팀원이 아니면 칩이 없다', async () => {
      const other = await present({ invites: [inviteRow('i1')], teamRoles: [{ teamId: 'team-9', role: 'owner' }] }, inviteCard());
      const outsider = await present({ invites: [inviteRow('i1')], teamRoles: [] }, inviteCard());

      expect([other.viewer, outsider.viewer]).toEqual([null, null]);
    });

    it('미리보기(lite)는 칩·만료 칸을 묻지 않고 팀 이름만 싣는다', async () => {
      const { overlay, prisma } = build({ invites: [inviteRow('i1')], teamRoles: [{ teamId: 'team-1', role: 'owner' }] });

      const [view] = await overlay.present([{ card: inviteCard(), roomTeamId: null }], { viewerId: VIEWER, now: NOW, lite: true });

      expect(view).toMatchObject({ title: '번개 FC', live: null, viewer: null });
      expect(prisma.v1TeamMembership.findMany).not.toHaveBeenCalled();
    });

    it('초대 카드의 팀 칩은 링크의 팀으로 묻는다(팀 카드와 한 번에)', async () => {
      const { overlay, prisma } = build({ invites: [inviteRow('i1')], teams: [teamRow('t1')] });

      await overlay.present([{ card: inviteCard(), roomTeamId: null }, { card: stored('team', 't1'), roomTeamId: null }], { viewerId: VIEWER, now: NOW });

      expect(prisma.v1TeamMembership.findMany).toHaveBeenCalledTimes(1);
      expect(prisma.v1TeamMembership.findMany.mock.calls[0][0]).toMatchObject({
        where: { userId: VIEWER, status: 'active', OR: [{ teamId: { in: ['t1'] } }, { team: { inviteLinks: { some: { id: { in: ['i1'] } } } } }] },
      });
    });
  });

  describe('선수 카드', () => {
    const playerCard = (extra: Partial<StoredShareCard> = {}) => stored('player_card', 'p1', { route: '/users/p1/card', extra: { overall: 77, appearances: 12, tier: 'silver' }, sportCode: null, ...extra });

    it('활성·미삭제이면서 카드를 숨기지 않은 사용자만 묻는다 — 보낼 때와 같은 조건', async () => {
      const { overlay, prisma } = build({ players: [playerRow('p1')] });

      await overlay.present([{ card: playerCard(), roomTeamId: null }], { viewerId: VIEWER, now: NOW });

      expect(prisma.v1User.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: { in: ['p1'] }, ...PUBLIC_PLAYER_CARD_USER_WHERE } }));
    });

    it('이름·사진은 지금 값이고 점수·출전 수·등급은 보낼 때의 값이다', async () => {
      const view = await present({ players: [playerRow('p1')] }, playerCard());

      expect(view).toMatchObject({ title: '번개 ***-****-****', route: '/users/p1/card', sport: null, image: { url: '/uploads/me.webp', shape: 'avatar' } });
      expect(view.live).toMatchObject({ state: 'open', collapsed: false, extra: { overall: 77, appearances: 12, tier: 'silver', expiresAt: null } });
    });

    it('별명이 없으면 「사용자」, 같은 출처가 아닌 사진은 싣지 않는다', async () => {
      const view = await present({ players: [playerRow('p1', { profile: { nickname: null, profileImageUrl: 'https://evil.example/x.png' } })] }, playerCard());

      expect(view).toMatchObject({ title: '사용자', image: null });
    });

    it('옛 행처럼 보낼 때의 수치가 없으면 수치 칸만 비운다', async () => {
      const view = await present({ players: [playerRow('p1')] }, playerCard({ extra: undefined }));

      expect(view.live).toMatchObject({ state: 'open', extra: null });
    });

    it('카드를 숨겼거나 탈퇴·정지한 사람은 접힌 「볼 수 없는 선수 카드」이고 수치·사진·이름을 내리지 않는다', async () => {
      const view = await present({ players: [] }, playerCard({ title: '번개' }));

      expectUnavailable(view, '볼 수 없는 선수 카드');
      expect(view).toMatchObject({ route: '/home', sub: null });
      expect(JSON.stringify(view)).not.toContain('77');
    });

    it('미리보기(lite)는 이름만 싣고 수치 칸이 없다', async () => {
      const { overlay } = build({ players: [playerRow('p1')] });

      const [view] = await overlay.present([{ card: playerCard(), roomTeamId: null }], { viewerId: VIEWER, now: NOW, lite: true });

      expect(view).toMatchObject({ title: '번개 ***-****-****', live: null });
    });
  });

  describe('새 종류의 route', () => {
    it('열려 있든 가려졌든 같은 출처 경로 문자열이다 — 가려진 초대는 토큰을 싣지 않는다', async () => {
      const cards = [
        stored('tournament', 'to-live', { route: '/tournaments/to-live' }), stored('tournament', 'to-gone'),
        stored('fixture', 'f-live'), stored('fixture', 'f-gone'),
        stored('team_invite', 'i-live', { route: `/invite/${INVITE_TOKEN}` }), stored('team_invite', 'i-expired', { route: `/invite/${INVITE_TOKEN}` }),
        stored('team_invite', 'i-gone', { route: `/invite/${INVITE_TOKEN}` }), stored('team_invite', 'i-team-gone', { route: `/invite/${INVITE_TOKEN}` }),
        stored('player_card', 'p-live'), stored('player_card', 'p-gone'),
      ];
      const fixture: Fixture = {
        tournaments: [tournamentRow('to-live')], fixtures: [fixtureRow('f-live')],
        invites: [inviteRow('i-live'), inviteRow('i-expired', { expiresAt: hours(-1) }), inviteRow('i-team-gone', {}, { status: 'archived' })],
        players: [playerRow('p-live')],
      };
      for (const lite of [false, true]) {
        const { overlay } = build(fixture);
        const views = await overlay.present(cards.map((card) => ({ card, roomTeamId: null })), { viewerId: VIEWER, now: NOW, lite });

        for (const view of views) {
          expect(typeof view?.route).toBe('string');
          expect(view?.route).toMatch(/^\/(?!\/)/);
        }
        expect(views.map((view) => view?.route.startsWith('/invite/'))).toEqual([false, false, false, false, true, false, false, false, false, false]);
        expect(views.map((view) => view?.title)).toEqual([
          '송파 컵', '볼 수 없는 대회', '번개 FC vs 천둥 FC', '볼 수 없는 경기', '번개 FC', '번개 FC', '볼 수 없는 초대', '볼 수 없는 초대', '번개 ***-****-****', '볼 수 없는 선수 카드',
        ]);
      }
    });
  });
});
