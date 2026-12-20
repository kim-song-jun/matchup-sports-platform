import { PrismaService } from '../../prisma/prisma.service';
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
const scheduleRow = (id: string, extra: Record<string, unknown> = {}) => ({
  id, teamId: 'team-1', teamMatchId: null, visibility: 'PUBLIC', state: 'SCHEDULED', startAt: hours(24), rsvpDeadlineAt: null, guestRecruitment: null, ...extra,
});
const teamMatchRow = (id: string, extra: Record<string, unknown> = {}) => ({
  id, leagueId: null, tournamentId: null, status: 'recruiting', title: '일요일 친선', startAt: hours(72), endAt: null, deadlineAt: null,
  approvedApplicantTeamId: null, placeName: '잠실', imageUrl: null, listImageUrl: null, game: null, sport: { code: 'futsal' }, ...extra,
});
const teamRow = (id: string, extra: Record<string, unknown> = {}) => ({
  id, name: '번개 FC', status: 'active', deletedAt: null, joinPolicy: 'open', memberCount: 12, sport: { code: 'futsal' }, region: { name: '송파구' },
  profile: { logoUrl: null, coverImageUrl: null, memberGoalCount: 20 }, recruitment: null, ...extra,
});
const hostTally = (n: number) => [{ matchId: 'm1', status: 'active', role: 'host', _count: { _all: 1 } }, { matchId: 'm1', status: 'active', role: 'participant', _count: { _all: n - 1 } }];

type Fixture = {
  matches?: ReturnType<typeof matchRow>[];
  tallies?: { matchId: string; status: string; role: string; _count: { _all: number } }[];
  schedules?: ReturnType<typeof scheduleRow>[];
  liveTeamIds?: string[];
  hiddenTeamMatchIds?: string[];
  operatorOf?: string[];
  teamMatches?: ReturnType<typeof teamMatchRow>[];
  teams?: ReturnType<typeof teamRow>[];
  teamRoles?: { teamId: string; role: string }[];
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
    v1TeamSchedule: { findMany: jest.fn(byId(fixture.schedules)) },
    v1Team: {
      findMany: jest.fn(async ({ where }: { where: { id: { in: string[] } } }) => {
        // 일정 팀 살아 있음 조회(select id 만)와 팀 카드 조회를 가른다.
        const wanted = where.id.in;
        const cards = (fixture.teams ?? []).filter((team) => wanted.includes(team.id));
        return cards.length > 0 ? cards : wanted.filter((id) => (fixture.liveTeamIds ?? ['team-1']).includes(id)).map((id) => ({ id }));
      }),
    },
    v1TeamMatch: {
      findMany: jest.fn(async (args: { where: { AND?: unknown; id?: { in: string[] } } }) =>
        args.where.AND
          ? (fixture.hiddenTeamMatchIds ?? []).map((id) => ({ id }))
          : (fixture.teamMatches ?? []).filter((row) => args.where.id!.in.includes(row.id))),
    },
    v1TeamMembership: {
      findMany: jest.fn(async (args: { where: { role?: unknown } }) =>
        args.where.role
          ? (fixture.operatorOf ?? []).map((teamId) => ({ teamId }))
          : (fixture.teamRoles ?? [])),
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

    it('네 종류가 다 있어도 Prisma 호출은 9번 이하이고, 메시지가 10배가 돼도 같다', async () => {
      const page = (copies: number) => Array.from({ length: copies }, (_, i) => [
        stored('match', `m${i}`), stored('team_schedule', `s${i}`), stored('team_schedule', `sp${i}`, { route: `/team-matches/tm-legacy-${i}` }),
        stored('team_match', `tm${i}`), stored('team', `t${i}`),
      ]).flat().map((card) => ({ card, roomTeamId: 'team-1' }));
      const fixture = (copies: number): Fixture => ({
        matches: Array.from({ length: copies }, (_, i) => matchRow(`m${i}`)),
        schedules: Array.from({ length: copies }, (_, i) => [
          scheduleRow(`s${i}`, { visibility: 'PRIVATE', teamMatchId: `tm-link-${i}` }), scheduleRow(`sp${i}`),
        ]).flat(),
        teamMatches: Array.from({ length: copies }, (_, i) => teamMatchRow(`tm${i}`)),
        teams: Array.from({ length: copies }, (_, i) => teamRow(`t${i}`)),
      });

      const small = build(fixture(3));
      await small.overlay.present(page(3), { viewerId: VIEWER, now: NOW });
      const large = build(fixture(30));
      await large.overlay.present(page(30), { viewerId: VIEWER, now: NOW });

      expect(small.calls()).toBeLessThanOrEqual(9);
      expect(large.calls()).toBe(small.calls());
      // 팀 매치 카드와 옛 /team-matches/:id 경로는 한 번에 묻는다.
      expect(large.prisma.v1TeamMatch.findMany).toHaveBeenCalledTimes(2);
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
      const recruitment = { positions: ['GK'], ageGroups: ['20s'], message: '같이 뛰어요', startedAt: hours(-24), endsAt: hours(24 * 5), closedAt: null };
      const view = await present({ teams: [teamRow('t1', { recruitment })] }, stored('team', 't1'));

      expect(view).toMatchObject({ title: '번개 FC', sub: '송파구', sport: { code: 'futsal' } });
      expect(view.live).toMatchObject({
        state: 'open', collapsed: false, capacity: { filled: 12, total: 20 },
        recruitment: { positions: ['GK'], ageGroups: ['20s'], message: '같이 뛰어요', endsAt: hours(24 * 5).toISOString() },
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
      (await present({ schedules: [scheduleRow('s1', { visibility })], operatorOf: operator ? ['team-1'] : [], ...extra }, stored('team_schedule', 's1'), roomTeamId)).title === '저장된 제목';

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
        const view = await present({ ...fixture, operatorOf: ['team-1'] }, stored('team_schedule', 's1', { sub: '번개 FC 010-1234-5678' }), roomTeamId);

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
});
