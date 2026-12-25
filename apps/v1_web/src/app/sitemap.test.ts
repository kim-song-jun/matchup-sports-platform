import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PUBLIC_SITE_ROUTES } from '@/lib/public-site/routes';
import { fetchPublicV1 } from '@/lib/seo';

vi.mock('@/lib/seo', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/seo')>()),
  fetchPublicV1: vi.fn(),
}));

const emptyPage = { items: [], nextCursor: null, pageInfo: { hasNext: false, nextCursor: null } };

// 공개 목록이 비어 있는 정상 응답. 상세 엔드포인트는 이 기본값에서 404(null)다.
function emptyApi(path: string) {
  if (path.startsWith('/notices')) return { notices: [] };
  if (/^\/(matches|team-matches|teams|tournaments|league-matches)\?/.test(path)) return emptyPage;
  return null;
}

const { default: sitemap } = await import('./sitemap');

describe('sitemap', () => {
  it('기존 대회 유형별 대표 주소는 싣고, 빈 후기와 통합 전 리그 중복은 싣지 않는다', async () => {
    vi.mocked(fetchPublicV1).mockImplementation(async (path) => {
      if (path.startsWith('/tournaments?')) return {
        // 실제 API는 kind가 없으면 정규 대회만 반환한다.
        items: [{ id: 'cup' }, { id: 'empty' }, ...(new URL(path, 'https://api.test').searchParams.get('kind') === 'all'
          ? [{ id: 'league', kind: 'regular_league' }] : [])],
        pageInfo: { hasNext: false, nextCursor: null },
      };
      if (path.startsWith('/league-matches?')) return {
        items: [{ leagueId: 'league' }], pageInfo: { hasNext: false, nextCursor: null },
      };
      if (path === '/tournaments/cup') return { fixtures: [], reviewsTotalCount: 2 };
      if (path === '/tournaments/empty') return { fixtures: [], reviewsTotalCount: 0 };
      if (path === '/tournaments/league') return { fixtures: [], reviewsTotalCount: 1 };
      return emptyApi(path);
    });
    const urls = (await sitemap()).map((entry) => entry.url);
    expect(urls).toContain('https://teameet.co.kr/tournaments');
    expect(urls.filter((url) => url.includes('?'))).toEqual([]);
    expect(urls).toContain('https://teameet.co.kr/tournaments/cup/reviews');
    expect(urls).not.toContain('https://teameet.co.kr/tournaments/empty/reviews');
    expect(urls).toContain('https://teameet.co.kr/tournaments/league/reviews');
    for (const subroute of ['bracket', 'results', 'awards']) {
      expect(urls).not.toContain(`https://teameet.co.kr/tournaments/league/${subroute}`);
    }
    expect(urls.filter((url) => url === 'https://teameet.co.kr/tournaments/league')).toHaveLength(1);
    for (const id of ['cup', 'empty', 'league']) {
      const reads = vi.mocked(fetchPublicV1).mock.calls.filter(([path]) => path === `/tournaments/${id}`);
      expect(reads, `${id} 상세를 대진·후기 확인에 중복 조회하면 안 된다`).toHaveLength(1);
    }
  });
  it('indexes canonical league detail without historical aliases', async () => {
    vi.mocked(fetchPublicV1).mockImplementation(async (path) => path.startsWith('/league-matches?')
      ? { items: [{ leagueId: 'league-1' }], pageInfo: { hasNext: false, nextCursor: null } } : emptyApi(path));
    const urls = (await sitemap()).map(entry => entry.url);
    expect(urls).toContain('https://teameet.co.kr/tournaments/league-1');
    expect(urls).not.toContain('https://teameet.co.kr/league-matches/league-1');
  });
  beforeEach(() => {
    vi.mocked(fetchPublicV1).mockReset().mockImplementation(async (path) => emptyApi(path));
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it('공개 리그의 경기는 최종 상세 주소로 싣고 친선 경기는 기존 주소를 유지한다', async () => {
    vi.mocked(fetchPublicV1).mockImplementation(async (path) => {
      if (path.startsWith('/league-matches?')) return page([{ leagueId: 'league-1' }]);
      if (path.startsWith('/team-matches?')) return {
        items: [
          { teamMatchId: 'fixture-1', league: { leagueId: 'league-1' } },
          { teamMatchId: 'friendly-1', league: null },
        ], nextCursor: null,
      };
      return emptyApi(path);
    });
    const urls = (await sitemap()).map((entry) => entry.url);
    expect(urls).toContain('https://teameet.co.kr/league-matches/league-1/fixtures/fixture-1');
    expect(urls).not.toContain('https://teameet.co.kr/team-matches/fixture-1');
    expect(urls).toContain('https://teameet.co.kr/team-matches/friendly-1');
  });

  it('공개 페이지가 없는 리그의 경기는 리그 경기 주소로도 팀 매치 주소로도 싣지 않는다', async () => {
    vi.mocked(fetchPublicV1).mockImplementation(async (path) => {
      if (path.startsWith('/league-matches?')) return page([{ leagueId: 'public-a' }, { leagueId: 'public-b' }]);
      if (path.startsWith('/team-matches?')) return page([
        { teamMatchId: 'fx-a', league: { leagueId: 'public-a' } },
        { teamMatchId: 'fx-b', league: { leagueId: 'public-b' } },
        { teamMatchId: 'fx-c', league: { leagueId: 'hidden-c' } },
        { teamMatchId: 'fx-d', league: { leagueId: 'hidden-d' } },
        { teamMatchId: 'friendly-1', league: null },
        { teamMatchId: 'friendly-2', league: null },
      ]);
      return emptyApi(path);
    });
    const urls = (await sitemap()).map((entry) => entry.url);
    for (const [league, fixture] of [['public-a', 'fx-a'], ['public-b', 'fx-b']]) {
      expect(urls).toContain(siteUrl(`/league-matches/${league}/fixtures/${fixture}`));
    }
    for (const [league, fixture] of [['hidden-c', 'fx-c'], ['hidden-d', 'fx-d']]) {
      expect(urls).not.toContain(siteUrl(`/league-matches/${league}/fixtures/${fixture}`));
      expect(urls).not.toContain(siteUrl(`/team-matches/${fixture}`));
    }
    expect(urls).toContain(siteUrl('/team-matches/friendly-1'));
    expect(urls).toContain(siteUrl('/team-matches/friendly-2'));
  });

  it('공개 대회에 실제 생성된 경기만 기존 상세 주소로 싣는다', async () => {
    vi.mocked(fetchPublicV1).mockImplementation(async (path) => {
      if (path.startsWith('/tournaments?')) return {
        items: [{ id: 'cup-1', title: '풋살컵', sport: { name: '풋살' }, kind: 'regular_tournament', status: 'completed' }],
        pageInfo: { hasNext: false, nextCursor: null },
      };
      if (path === '/tournaments/cup-1') return { fixtures: [{ id: 'game-1' }] };
      return emptyApi(path);
    });
    expect((await sitemap()).map((entry) => entry.url)).toContain('https://teameet.co.kr/tournaments/cup-1/matches/game-1');
  });

  it('도움말·이용 대상·문의 페이지를 전부 싣고, 콘텐츠 갱신일을 lastModified 로 준다', async () => {
    const entries = await sitemap();
    const byUrl = new Map(entries.map((entry) => [entry.url, entry]));

    for (const route of PUBLIC_SITE_ROUTES) {
      const entry = byUrl.get(`https://teameet.co.kr${route.path}`);
      expect(entry, `${route.path} 가 sitemap 에 없다`).toBeDefined();
      if (route.lastModified) expect(entry!.lastModified).toEqual(new Date(route.lastModified));
      else expect(entry).not.toHaveProperty('lastModified');
    }
  });
});

describe('sitemap lastModified (팀·경기)', () => {
  const byUrl = async () => new Map((await sitemap()).map((entry) => [entry.url, entry]));
  const lastModifiedOf = (entries: Map<string, { lastModified?: unknown }>, path: string) => {
    const entry = entries.get(siteUrl(path));
    expect(entry, `${path} 가 sitemap 에 없다`).toBeDefined();
    return entry!.lastModified;
  };

  beforeEach(() => {
    vi.mocked(fetchPublicV1).mockReset().mockImplementation(async (path) => emptyApi(path));
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it('팀은 목록의 updatedAt 을 lastModified 로 주고, 시각이 없는 팀은 lastModified 를 싣지 않는다', async () => {
    vi.mocked(fetchPublicV1).mockImplementation(async (path) => path.startsWith('/teams?')
      ? page([
        { id: 'team-a', updatedAt: '2026-11-20T01:02:03.000Z' },
        { id: 'team-b', updatedAt: '2026-10-05T07:08:09.000Z' },
        { id: 'team-old' },
      ])
      : emptyApi(path));
    const entries = await byUrl();

    expect(lastModifiedOf(entries, '/teams/team-a')).toEqual(new Date('2026-11-20T01:02:03.000Z'));
    expect(lastModifiedOf(entries, '/teams/team-b')).toEqual(new Date('2026-10-05T07:08:09.000Z'));
    expect(entries.get(siteUrl('/teams/team-old'))).not.toHaveProperty('lastModified');
  });

  it('개인 매치·친선 경기·리그 경기는 완료 시각을 우선하고 없으면 updatedAt, 둘 다 없으면 싣지 않는다', async () => {
    vi.mocked(fetchPublicV1).mockImplementation(async (path) => {
      if (path.startsWith('/league-matches?')) return page([{ leagueId: 'league-1' }]);
      if (path.startsWith('/matches?')) return page([
        { matchId: 'm-done', completedAt: '2026-11-01T10:00:00.000Z', updatedAt: '2026-11-03T00:00:00.000Z' },
        { matchId: 'm-open', completedAt: null, updatedAt: '2026-11-10T00:00:00.000Z' },
        { matchId: 'm-bare' },
      ]);
      if (path.startsWith('/team-matches?')) return page([
        { teamMatchId: 'f-done', league: null, completedAt: '2026-11-02T10:00:00.000Z', updatedAt: '2026-11-04T00:00:00.000Z' },
        { teamMatchId: 'f-open', league: null, completedAt: null, updatedAt: '2026-11-11T00:00:00.000Z' },
        { teamMatchId: 'f-bare', league: null },
        { teamMatchId: 'lg-done', league: { leagueId: 'league-1' }, completedAt: '2026-11-05T10:00:00.000Z', updatedAt: '2026-11-06T00:00:00.000Z' },
        { teamMatchId: 'lg-bare', league: { leagueId: 'league-1' } },
      ]);
      return emptyApi(path);
    });
    const entries = await byUrl();

    expect(lastModifiedOf(entries, '/matches/m-done')).toEqual(new Date('2026-11-01T10:00:00.000Z'));
    expect(lastModifiedOf(entries, '/matches/m-open')).toEqual(new Date('2026-11-10T00:00:00.000Z'));
    expect(entries.get(siteUrl('/matches/m-bare'))).not.toHaveProperty('lastModified');
    expect(lastModifiedOf(entries, '/team-matches/f-done')).toEqual(new Date('2026-11-02T10:00:00.000Z'));
    expect(lastModifiedOf(entries, '/team-matches/f-open')).toEqual(new Date('2026-11-11T00:00:00.000Z'));
    expect(entries.get(siteUrl('/team-matches/f-bare'))).not.toHaveProperty('lastModified');
    expect(lastModifiedOf(entries, '/league-matches/league-1/fixtures/lg-done')).toEqual(new Date('2026-11-05T10:00:00.000Z'));
    expect(entries.get(siteUrl('/league-matches/league-1/fixtures/lg-bare'))).not.toHaveProperty('lastModified');
  });

  it('대회 경기는 결과 확정 시각을 우선하고 없으면 경기 updatedAt, 둘 다 없으면 싣지 않는다', async () => {
    vi.mocked(fetchPublicV1).mockImplementation(async (path) => {
      if (path.startsWith('/tournaments?')) return page([
        { id: 'cup-1', title: '풋살컵', sport: { name: '풋살' }, kind: 'regular_tournament', status: 'completed' },
      ]);
      if (path === '/tournaments/cup-1') return { reviewsTotalCount: 0, fixtures: [
        { id: 'g-done', result: { recordedAt: '2026-11-07T12:00:00.000Z' }, updatedAt: '2026-11-08T00:00:00.000Z' },
        { id: 'g-open', result: null, updatedAt: '2026-11-09T00:00:00.000Z' },
        { id: 'g-bare', result: null },
      ] };
      return emptyApi(path);
    });
    const entries = await byUrl();

    expect(lastModifiedOf(entries, '/tournaments/cup-1/matches/g-done')).toEqual(new Date('2026-11-07T12:00:00.000Z'));
    expect(lastModifiedOf(entries, '/tournaments/cup-1/matches/g-open')).toEqual(new Date('2026-11-09T00:00:00.000Z'));
    expect(entries.get(siteUrl('/tournaments/cup-1/matches/g-bare'))).not.toHaveProperty('lastModified');
  });
});

const page = (items: unknown[]) => ({ items, nextCursor: null, pageInfo: { hasNext: false, nextCursor: null } });
const siteUrl = (path: string) => `https://teameet.co.kr${path}`;

function apiFailing(isFailing: (path: string) => boolean, mode: 'throw' | '404') {
  vi.mocked(fetchPublicV1).mockImplementation(async (path) => {
    if (!isFailing(path)) return emptyApi(path);
    if (mode === 'throw') throw new Error(`SEO metadata request failed: ${path} (500)`);
    return null;
  });
}

describe('sitemap 공개 목록 조회 실패', () => {
  beforeEach(() => {
    vi.mocked(fetchPublicV1).mockReset().mockImplementation(async (path) => emptyApi(path));
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  const sources: Array<[string, (path: string) => boolean]> = [
    ['매치', (path) => path.startsWith('/matches?')],
    ['팀', (path) => path.startsWith('/teams?')],
    ['팀 매치', (path) => path.startsWith('/team-matches?')],
    ['대회', (path) => path.startsWith('/tournaments?')],
    ['공지', (path) => path.startsWith('/notices')],
    ['리그', (path) => path.startsWith('/league-matches?')],
  ];

  it.each(sources)('%s 목록 조회가 예외를 던지면 일부만 담은 사이트맵을 내지 않고 실패한다', async (_name, isFailing) => {
    apiFailing(isFailing, 'throw');
    await expect(sitemap()).rejects.toThrow();
  });

  it.each(sources)('%s 목록 엔드포인트의 404 는 빈 목록이 아니라 오류다', async (_name, isFailing) => {
    apiFailing(isFailing, '404');
    await expect(sitemap()).rejects.toThrow();
  });

  it('매치 상태별 조회 하나만 실패해도 나머지 상태 결과로 대신하지 않는다', async () => {
    apiFailing((path) => path.startsWith('/matches?') && path.includes('status=expired'), 'throw');
    await expect(sitemap()).rejects.toThrow();
  });

  it('전부 성공하면 정적 주소와 공개 도움말 주소가 나온다', async () => {
    const urls = (await sitemap()).map((entry) => entry.url);
    expect(urls).toContain(siteUrl('/landing'));
    for (const route of PUBLIC_SITE_ROUTES) expect(urls).toContain(siteUrl(route.path));
  });
});

describe('sitemap 대회 상세 조회 재시도', () => {
  const tournament = (id: string) => ({ id, kind: 'regular_tournament', status: 'open' });
  const detailReads = (id: string) =>
    vi.mocked(fetchPublicV1).mock.calls.filter(([path]) => path === `/tournaments/${id}`);

  function flakyDetail(failuresBeforeSuccess: number) {
    let failures = 0;
    vi.mocked(fetchPublicV1).mockImplementation(async (path) => {
      if (path.startsWith('/tournaments?')) return page([tournament('a'), tournament('b'), tournament('c')]);
      if (path === '/tournaments/b' && failures < failuresBeforeSuccess) {
        failures += 1;
        throw new Error('SEO metadata request failed: /tournaments/b (503)');
      }
      if (path.startsWith('/tournaments/')) return { fixtures: [], reviewsTotalCount: 1 };
      return emptyApi(path);
    });
  }

  beforeEach(() => {
    vi.mocked(fetchPublicV1).mockReset().mockImplementation(async (path) => emptyApi(path));
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it('상세 한 건이 한 번 실패했다 성공하면 정상 목록을 내고 그 한 건만 다시 읽는다', async () => {
    flakyDetail(1);
    const urls = (await sitemap()).map((entry) => entry.url);
    for (const id of ['a', 'b', 'c']) expect(urls).toContain(siteUrl(`/tournaments/${id}/reviews`));
    expect(detailReads('b')).toHaveLength(2);
    expect(detailReads('a')).toHaveLength(1);
    expect(detailReads('c')).toHaveLength(1);
  });

  it('다시 읽어도 실패하면 일부만 담지 않고 실패한다', async () => {
    flakyDetail(2);
    await expect(sitemap()).rejects.toThrow();
    expect(detailReads('b')).toHaveLength(2);
  });

  it('상세가 404 인 대회는 실패가 아니다 — 다시 읽지 않고 대회·대진 주소는 싣고 후기 주소만 뺀다', async () => {
    vi.mocked(fetchPublicV1).mockImplementation(async (path) => {
      if (path.startsWith('/tournaments?')) return page([tournament('a'), tournament('b')]);
      if (path === '/tournaments/a') return { fixtures: [], reviewsTotalCount: 1 };
      return emptyApi(path);
    });
    const urls = (await sitemap()).map((entry) => entry.url);
    expect(urls).toContain(siteUrl('/tournaments/b'));
    expect(urls).toContain(siteUrl('/tournaments/b/bracket'));
    expect(urls).not.toContain(siteUrl('/tournaments/b/reviews'));
    expect(urls).toContain(siteUrl('/tournaments/a/reviews'));
    expect(detailReads('b')).toHaveLength(1);
  });
});

describe('sitemap 대회 하위 주소와 갱신 시각', () => {
  beforeEach(() => {
    vi.mocked(fetchPublicV1).mockReset().mockImplementation(async (path) => emptyApi(path));
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it('결과·시상 주소는 끝난 대회에만 싣고 대진은 모두 싣는다', async () => {
    vi.mocked(fetchPublicV1).mockImplementation(async (path) => {
      if (path.startsWith('/tournaments?')) return page([
        { id: 'done', kind: 'regular_tournament', status: 'completed' },
        { id: 'live', kind: 'regular_tournament', status: 'in_progress' },
        { id: 'open', kind: 'regular_tournament', status: 'open' },
      ]);
      if (path.startsWith('/tournaments/')) return { fixtures: [], reviewsTotalCount: 0 };
      return emptyApi(path);
    });
    const urls = (await sitemap()).map((entry) => entry.url);
    for (const id of ['done', 'live', 'open']) {
      expect(urls).toContain(siteUrl(`/tournaments/${id}`));
      expect(urls).toContain(siteUrl(`/tournaments/${id}/bracket`));
    }
    for (const subroute of ['results', 'awards']) {
      expect(urls).toContain(siteUrl(`/tournaments/done/${subroute}`));
      expect(urls).not.toContain(siteUrl(`/tournaments/live/${subroute}`));
      expect(urls).not.toContain(siteUrl(`/tournaments/open/${subroute}`));
    }
  });

  it('목록 응답이 갱신 시각을 주는 대회에만 lastModified 를 싣고 주지 않는 팀·매치·리그에는 지어내 싣지 않는다', async () => {
    vi.mocked(fetchPublicV1).mockImplementation(async (path) => {
      if (path.startsWith('/tournaments?')) return page([
        { id: 'cup', kind: 'regular_tournament', status: 'open', updatedAt: '2026-11-01T03:00:00.000Z' },
      ]);
      if (path.startsWith('/teams?')) return page([{ id: 'team-1' }]);
      if (path.startsWith('/matches?')) return page([{ id: 'match-1' }]);
      if (path.startsWith('/team-matches?')) return page([{ teamMatchId: 'tm-1', league: null }]);
      if (path.startsWith('/league-matches?')) return page([{ leagueId: 'league-1' }]);
      if (path.startsWith('/tournaments/')) return { fixtures: [], reviewsTotalCount: 0 };
      return emptyApi(path);
    });
    const byUrl = new Map((await sitemap()).map((entry) => [entry.url, entry]));
    expect(byUrl.get(siteUrl('/tournaments/cup'))?.lastModified).toEqual(new Date('2026-11-01T03:00:00.000Z'));
    for (const path of ['/teams/team-1', '/matches/match-1', '/team-matches/tm-1', '/tournaments/league-1']) {
      expect(byUrl.get(siteUrl(path)), `${path} 가 사이트맵에 없다`).toBeDefined();
      expect(byUrl.get(siteUrl(path))).not.toHaveProperty('lastModified');
    }
  });
});
