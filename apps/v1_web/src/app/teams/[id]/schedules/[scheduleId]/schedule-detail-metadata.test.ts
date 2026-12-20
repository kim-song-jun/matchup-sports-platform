import { afterEach, describe, expect, it, vi } from 'vitest';
import { generateMetadata } from './page';

vi.mock('@/components/team-schedules/team-schedules-client', () => ({ TeamScheduleDetailPageClient: () => null }));

const params = Promise.resolve({ id: 'team-1', scheduleId: 'sch-1' });

const team = { id: 'team-1', name: '한강 FC', dissolution: null, profile: { logoUrl: '/uploads/logo.png', coverImageUrl: null } };
const schedule = {
  id: 'sch-1',
  title: '토요 정기 훈련',
  type: 'TRAINING',
  startAt: '2026-12-26T09:00:00.000Z',
  visibility: 'PUBLIC',
  state: 'SCHEDULED',
  matchConfirmed: null,
  linkedMatch: null,
};

type Route = { status: number; data?: unknown };

function serve(routes: Record<string, Route>) {
  const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
    const route = Object.entries(routes).find(([path]) => String(url).endsWith(path))?.[1] ?? { status: 404 };
    return new Response(JSON.stringify({ data: route.data ?? null }), { status: route.status });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('팀 일정 상세 메타데이터', () => {
  it('공개 일정은 제목·KST 일시·팀 이름을 낸다', async () => {
    serve({ '/teams/team-1': { status: 200, data: team }, '/teams/team-1/schedules/sch-1': { status: 200, data: schedule } });

    const meta = await generateMetadata({ params });

    expect(meta.title).toBe('토요 정기 훈련 · 한강 FC');
    expect(meta.description).toBe('12월 26일 (토) 18:00 · 한강 FC 훈련 일정');
    expect(meta.openGraph?.title).toBe('토요 정기 훈련 · 한강 FC | 팀밋');
  });

  it('일정은 캐시 없이, 로그인 정보 없이 읽는다 — 공개 범위 변경·취소가 바로 반영된다', async () => {
    const fetchMock = serve({ '/teams/team-1': { status: 200, data: team }, '/teams/team-1/schedules/sch-1': { status: 200, data: schedule } });

    await generateMetadata({ params });

    for (const [, init] of fetchMock.mock.calls) {
      expect(Object.keys((init?.headers ?? {}) as Record<string, string>)).toEqual(['accept']);
    }
    const scheduleInit = fetchMock.mock.calls.find(([url]) => url.endsWith('/schedules/sch-1'))?.[1];
    expect(scheduleInit?.cache).toBe('no-store');
  });

  it('상대가 확정된 친선 경기 일정은 연결된 팀 매치의 장소를 붙인다', async () => {
    serve({
      '/teams/team-1': { status: 200, data: team },
      '/teams/team-1/schedules/sch-1': {
        status: 200,
        data: { ...schedule, type: 'MATCH', matchConfirmed: true, linkedMatch: { teamMatchId: 'tm-9', tournamentId: null, leagueId: null } },
      },
      '/team-matches/tm-9': { status: 200, data: { place: { name: '상암 보조구장' } } },
    });

    expect((await generateMetadata({ params })).description).toBe('12월 26일 (토) 18:00 · 상암 보조구장 · 한강 FC 경기 일정');
  });

  it('대회 경기 일정은 그 경기의 구장을 붙인다', async () => {
    serve({
      '/teams/team-1': { status: 200, data: team },
      '/teams/team-1/schedules/sch-1': {
        status: 200,
        data: { ...schedule, type: 'MATCH', matchConfirmed: true, linkedMatch: { teamMatchId: 'fx-1', tournamentId: 'tn-1', leagueId: null } },
      },
      '/tournaments/tn-1/matches/fx-1': { status: 200, data: { venue: '탄천 종합운동장' } },
    });

    expect((await generateMetadata({ params })).description).toContain('탄천 종합운동장');
  });

  it('리그 경기 일정은 대회 경기 주소가 아니라 팀 매치의 장소를 붙인다 — 리그 대진은 tournamentId 에도 리그 id 가 들어 있다', async () => {
    const fetchMock = serve({
      '/teams/team-1': { status: 200, data: team },
      '/teams/team-1/schedules/sch-1': {
        status: 200,
        data: { ...schedule, type: 'MATCH', matchConfirmed: true, linkedMatch: { teamMatchId: 'tm-lg', tournamentId: 'lg-1', leagueId: 'lg-1' } },
      },
      '/team-matches/tm-lg': { status: 200, data: { place: { name: '송파 리그구장' } } },
      // 리그 id 로 대회 경기 주소를 부르면 이 구장이 아니라 다른 값이 돌아오게 해 둔다.
      '/tournaments/lg-1/matches/tm-lg': { status: 200, data: { venue: '엉뚱한 대회 구장' } },
    });

    const meta = await generateMetadata({ params });

    expect(meta.description).toBe('12월 26일 (토) 18:00 · 송파 리그구장 · 한강 FC 경기 일정');
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/tournaments/'))).toBe(false);
  });

  it('상대가 아직 정해지지 않은 경기 일정은 장소를 읽지 않는다', async () => {
    const fetchMock = serve({
      '/teams/team-1': { status: 200, data: team },
      '/teams/team-1/schedules/sch-1': {
        status: 200,
        data: { ...schedule, type: 'MATCH', matchConfirmed: false, linkedMatch: { teamMatchId: 'tm-9', tournamentId: null, leagueId: null } },
      },
    });

    await generateMetadata({ params });

    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/team-matches/'))).toBe(false);
  });

  it('장소만 못 읽으면 나머지는 그대로 내고 원인은 로그로 남긴다', async () => {
    serve({
      '/teams/team-1': { status: 200, data: team },
      '/teams/team-1/schedules/sch-1': {
        status: 200,
        data: { ...schedule, type: 'MATCH', matchConfirmed: true, linkedMatch: { teamMatchId: 'tm-9', tournamentId: null, leagueId: null } },
      },
      '/team-matches/tm-9': { status: 503 },
    });
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const meta = await generateMetadata({ params });

    expect(meta.description).toBe('12월 26일 (토) 18:00 · 한강 FC 경기 일정');
    expect(logged).toHaveBeenCalledWith(expect.stringContaining('team-schedule-metadata'), expect.any(Error));
  });

  it.each([
    ['팀 내 공개', { ...schedule, visibility: 'MEMBERS' }],
    ['비공개', { ...schedule, visibility: 'PRIVATE' }],
    ['취소', { ...schedule, state: 'CANCELLED' }],
  ])('%s 일정은 제목이 새지 않고 팀 일반 미리보기가 된다 — 장소도 읽지 않는다', async (_label, data) => {
    const fetchMock = serve({
      '/teams/team-1': { status: 200, data: team },
      '/teams/team-1/schedules/sch-1': {
        status: 200,
        data: { ...data, type: 'MATCH', matchConfirmed: true, linkedMatch: { teamMatchId: 'tm-9', tournamentId: null, leagueId: null } },
      },
    });

    const meta = await generateMetadata({ params });

    expect(meta.title).toBe('한강 FC 일정');
    expect(JSON.stringify(meta)).not.toContain('토요 정기 훈련');
    expect(meta.robots).toMatchObject({ index: false });
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/team-matches/'))).toBe(false);
  });

  it('로그아웃 방문자에게 404 인 일정(공개 아님·없음)도 팀 일반 미리보기다', async () => {
    serve({ '/teams/team-1': { status: 200, data: team } });

    const meta = await generateMetadata({ params });

    expect(meta.title).toBe('한강 FC 일정');
    expect(meta.robots).toMatchObject({ index: false });
  });

  it('팀이 없으면 색인하지 않는 안내만 낸다', async () => {
    serve({});
    const meta = await generateMetadata({ params });
    expect(meta.title).toBe('팀 일정을 찾을 수 없어요');
    expect(meta.robots).toMatchObject({ index: false });
  });

  it('해체된 팀의 일정은 일정 제목을 내지 않는다', async () => {
    serve({
      '/teams/team-1': { status: 200, data: { ...team, dissolution: { dissolvedAt: '2026-10-01T00:00:00Z' } } },
      '/teams/team-1/schedules/sch-1': { status: 200, data: schedule },
    });

    const meta = await generateMetadata({ params });

    expect(JSON.stringify(meta)).not.toContain('토요 정기 훈련');
    expect(meta.robots).toMatchObject({ index: false });
  });

  describe('조회 장애·요청 한도 — 화면 본문은 클라이언트가 그리므로 페이지가 500 이 되면 안 된다', () => {
    it('일정만 못 읽으면 팀 일반 미리보기로 낮추고, 일정 없음으로 오인하지 않고 원인을 남긴다', async () => {
      serve({ '/teams/team-1': { status: 200, data: team }, '/teams/team-1/schedules/sch-1': { status: 503 } });
      const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);

      const meta = await generateMetadata({ params });

      expect(meta.title).toBe('한강 FC 일정');
      expect(meta.robots).toMatchObject({ index: false });
      expect(logged).toHaveBeenCalledWith(expect.stringContaining('team-schedule-metadata'), expect.any(Error));
    });

    it('팀을 못 읽으면 팀 이름 없는 일반 제목에 색인만 막고, 팀 없음 안내로 굳히지 않는다', async () => {
      serve({ '/teams/team-1': { status: 429 }, '/teams/team-1/schedules/sch-1': { status: 200, data: schedule } });
      const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);

      const meta = await generateMetadata({ params });

      expect(meta.title).toBe('팀 일정');
      expect(meta.robots).toMatchObject({ index: false });
      expect(JSON.stringify(meta)).not.toContain('토요 정기 훈련');
      expect(logged).toHaveBeenCalledWith(expect.stringContaining('team-schedule-metadata'), expect.any(Error));
    });

    it('시간 초과도 같은 경로로 낮춘다', async () => {
      vi.stubGlobal('fetch', vi.fn(async () => {
        throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
      }));
      const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);

      const meta = await generateMetadata({ params });

      expect(meta.title).toBe('팀 일정');
      expect(logged).toHaveBeenCalledTimes(2);
    });
  });

  it('해체된 팀 이름의 전화번호는 제목에서 가린다', async () => {
    serve({
      '/teams/team-1': { status: 200, data: { ...team, name: '한강 FC 010-1234-5678', dissolution: { dissolvedAt: '2026-10-01T00:00:00Z' } } },
      '/teams/team-1/schedules/sch-1': { status: 200, data: schedule },
    });

    const meta = await generateMetadata({ params });

    expect(JSON.stringify(meta)).not.toContain('1234');
    expect(meta.title).toBe('한강 FC ***-****-**** 일정 (해체된 팀)');
  });
});
