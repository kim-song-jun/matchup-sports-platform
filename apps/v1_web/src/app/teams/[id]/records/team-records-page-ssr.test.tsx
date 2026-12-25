import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PublicTeamRecordsResponse } from '@/components/public-game-records/types';
import { fetchPublicV1 } from '@/lib/seo';
import { parseJsonLd } from '@/test/html-sanitize';
import TeamRecordsPage, { generateMetadata } from './page';
import { TeamRecordsPageClient } from './team-records-page-client';

const navigation = vi.hoisted(() => ({ search: '' }));
const api = vi.hoisted(() => ({ get: vi.fn() }));

vi.mock('next/navigation', () => ({
  notFound: vi.fn(() => { throw new Error('NEXT_NOT_FOUND'); }),
  useSearchParams: () => new URLSearchParams(navigation.search),
}));
vi.mock('next/link', () => ({ default: ({ href, children, ...props }: Record<string, unknown>) => <a href={href as string} {...props}>{children as ReactNode}</a> }));
vi.mock('@/lib/seo', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/seo')>();
  return { ...actual, fetchPublicV1: vi.fn() };
});
vi.mock('@/lib/api-client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api-client')>();
  return { ...actual, v1Get: api.get };
});
vi.mock('@/components/v1-ui/shell-override', () => ({ useShellOverride: vi.fn() }));

const summary = (played: number, won: number, drawn: number, lost: number, goalsFor: number, goalsAgainst: number) => ({
  played, won, drawn, lost, goalsFor, goalsAgainst,
  byType: {
    league: { played: 0, won: 0, drawn: 0, lost: 0, goalsFor: 0, goalsAgainst: 0 },
    tournament: { played, won, drawn, lost, goalsFor, goalsAgainst },
    friendly: { played: 0, won: 0, drawn: 0, lost: 0, goalsFor: 0, goalsAgainst: 0 },
  },
});

function records(overrides: Partial<PublicTeamRecordsResponse> = {}): PublicTeamRecordsResponse {
  return {
    teamId: 'team-real-2041',
    teamName: 'LAW OB',
    teamLogoUrl: null,
    summary: summary(1, 1, 0, 0, 2, 1),
    availableSeasons: ['2026', '2025'], seasonCounts: [{ season: '2026', played: 0, byType: { tournament: 0, league: 0, friendly: 0 } }, { season: '2025', played: 0, byType: { tournament: 0, league: 0, friendly: 0 } }],
    items: [{
      gameId: 'game-real-1', teamMatchId: null, tournamentId: 'cup-1', tournamentTitle: '실제 풋살컵',
      leagueId: null, leagueTitle: null, type: 'tournament', opponentTeamId: 'team-away',
      opponentTeamName: '부산 FC', opponentTeamLogoUrl: null, result: 'WON', goalsFor: 2, goalsAgainst: 1,
      penalties: null, isForfeit: false, events: [], playedAt: '2026-08-10T02:00:00.000Z',
    }],
    nextCursor: null,
    ...overrides,
  };
}

type QueryValues = string | string[];

async function renderPage(searchParams?: { type: QueryValues; season: QueryValues }) {
  const query = new URLSearchParams();
  for (const [key, rawValues] of Object.entries(searchParams ?? {})) {
    for (const value of Array.isArray(rawValues) ? rawValues : [rawValues]) query.append(key, value);
  }
  const serializedQuery = query.toString();
  navigation.search = serializedQuery ? `?${serializedQuery}` : '';
  const page = await TeamRecordsPage({
    params: Promise.resolve({ id: 'team-real-2041' }),
    ...(searchParams ? { searchParams: Promise.resolve(searchParams) } : {}),
  } as never);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderToStaticMarkup(<QueryClientProvider client={queryClient}>{page}</QueryClientProvider>);
}

describe('TeamRecordsPage first HTML', () => {
  const allRecords = records();
  const filteredTournamentRecords = records({
    teamName: 'LAW OB 대회 기록',
    summary: summary(1, 0, 1, 0, 1, 1),
    items: [{
      gameId: 'filtered-game-2026', teamMatchId: null, tournamentId: 'cup-2026', tournamentTitle: '2026 풋살컵',
      leagueId: null, leagueTitle: null, type: 'tournament', opponentTeamId: 'filtered-away',
      opponentTeamName: '수원 FC', opponentTeamLogoUrl: null, result: 'DRAWN', goalsFor: 1, goalsAgainst: 1,
      penalties: null, isForfeit: false, events: [], playedAt: '2026-09-10T02:00:00.000Z',
    }],
  });

  beforeEach(() => {
    navigation.search = '';
    api.get.mockReset();
    vi.mocked(fetchPublicV1).mockReset();
  });

  it('renders server-fetched public totals and a real record row before client hydration', async () => {
    const response = allRecords;
    vi.mocked(fetchPublicV1).mockResolvedValue(response as never);
    api.get.mockResolvedValue(response);

    const html = await renderPage();

    expect(html).toContain('LAW OB');
    expect(html).toContain('1·0·0');
    expect(html).toContain('실제 풋살컵');
    expect(html).toContain('2 : 1');
    expect(html).not.toContain('tm-skeleton');
  });

  it('puts a team > team name > records BreadcrumbList in the first HTML', async () => {
    vi.mocked(fetchPublicV1).mockResolvedValue(allRecords as never);
    api.get.mockResolvedValue(allRecords);

    const ld = parseJsonLd<{ '@type': string; itemListElement: unknown[] }>(await renderPage());

    expect(ld?.['@type']).toBe('BreadcrumbList');
    expect(ld?.itemListElement).toEqual([
      { '@type': 'ListItem', position: 1, name: '팀', item: 'https://teameet.co.kr/teams' },
      { '@type': 'ListItem', position: 2, name: 'LAW OB', item: 'https://teameet.co.kr/teams/team-real-2041' },
      { '@type': 'ListItem', position: 3, name: '전적', item: 'https://teameet.co.kr/teams/team-real-2041/records' },
    ]);
  });

  it('omits the breadcrumb and noindexes records of a dissolved team', async () => {
    const dissolved = { id: 'team-real-2041', name: 'LAW OB', dissolution: { dissolvedAt: '2026-10-01T00:00:00Z' } };
    vi.mocked(fetchPublicV1).mockImplementation(async (path) => (
      path.includes('/records') ? allRecords : dissolved
    ) as never);
    api.get.mockResolvedValue(allRecords);

    const metadata = await generateMetadata({ params: Promise.resolve({ id: 'team-real-2041' }) });
    const html = await renderPage();

    expect(metadata.robots).toMatchObject({ index: false });
    expect(parseJsonLd(html)).toBeNull();
    expect(html).toContain('실제 풋살컵');
  });

  it('omits the breadcrumb when the team detail is not public', async () => {
    vi.mocked(fetchPublicV1).mockImplementation(async (path) => (path.includes('/records') ? allRecords : null) as never);
    api.get.mockResolvedValue(allRecords);

    expect(parseJsonLd(await renderPage())).toBeNull();
  });

  it('seeds first HTML from the exact filtered public response requested by URL', async () => {
    navigation.search = '?type=tournament&season=2026';
    vi.mocked(fetchPublicV1).mockImplementation(async (path) => {
      return (path.includes('type=tournament') && path.includes('season=2026')
        ? filteredTournamentRecords
        : allRecords) as never;
    });
    api.get.mockImplementation(async (path: string, params?: Record<string, string>) => (
      path === '/teams/team-real-2041/records' && params?.type === 'tournament' && params.season === '2026'
        ? filteredTournamentRecords
        : allRecords
    ));

    const html = await renderPage({ type: 'tournament', season: '2026' });

    expect(vi.mocked(fetchPublicV1)).toHaveBeenCalledWith(expect.stringContaining('type=tournament'), { cache: 'no-store' });
    expect(vi.mocked(fetchPublicV1)).toHaveBeenCalledWith(expect.stringContaining('season=2026'), { cache: 'no-store' });
    expect(html).toContain('LAW OB 대회 기록');
    expect(html).toContain('0·1·0');
    expect(html).toContain('2026 풋살컵');
    expect(html).not.toContain('실제 풋살컵');
    expect(html).not.toContain('tm-skeleton');
  });

  it('uses first repeated type and season query values for the server seed and client state', async () => {
    vi.mocked(fetchPublicV1).mockImplementation(async (path) => {
      const url = new URL(path, 'http://localhost');
      return (url.searchParams.get('type') === 'tournament' && url.searchParams.get('season') === '2026'
        ? filteredTournamentRecords
        : allRecords) as never;
    });
    api.get.mockImplementation(async (path: string, params?: Record<string, string>) => {
      const requested = new URLSearchParams(path.split('?')[1] ?? '');
      return (params?.type === 'tournament' && params.season === '2026'
        || requested.get('type') === 'tournament' && requested.get('season') === '2026'
        ? filteredTournamentRecords
        : allRecords);
    });

    const html = await renderPage({ type: ['tournament', 'league'], season: ['2026', '2025'] });

    expect(vi.mocked(fetchPublicV1)).toHaveBeenCalledWith('/teams/team-real-2041/records?season=2026&type=tournament', { cache: 'no-store' });
    expect(html).toContain('LAW OB 대회 기록');
    expect(html).toContain('0·1·0');
    expect(html).toContain('2026 풋살컵');
    expect(html).not.toContain('실제 풋살컵');
    expect(html).not.toContain('tm-skeleton');
  });

  it('bypasses the Next data cache for visibility-gated metadata and server records seeds', async () => {
    const actualSeo = await vi.importActual<typeof import('@/lib/seo')>('@/lib/seo');
    vi.mocked(fetchPublicV1).mockImplementation((path, options) => actualSeo.fetchPublicV1(path, options));

    const redactedRecords = records({
      teamName: '비공개 팀',
      summary: summary(0, 0, 0, 0, 0, 0),
      items: [],
    });
    const originalFetch = globalThis.fetch;
    const upstreamFetch = vi.fn()
      .mockResolvedValueOnce({ status: 404, ok: false })
      .mockResolvedValueOnce({
        status: 200,
        ok: true,
        json: async () => ({ data: redactedRecords }),
      })
      .mockResolvedValueOnce({ status: 404, ok: false });
    globalThis.fetch = upstreamFetch as unknown as typeof fetch;
    api.get.mockResolvedValue(redactedRecords);

    try {
      const metadata = await generateMetadata({ params: Promise.resolve({ id: 'team-real-2041' }) });
      const html = await renderPage();

      expect(metadata.robots).toMatchObject({ index: false, follow: false, nocache: true });
      expect(html).toContain('아직 공식 경기 기록이 없어요');
      expect(html).not.toContain('LAW OB');
      expect(html).not.toContain('실제 풋살컵');
      expect(html).not.toContain('부산 FC');
      expect(html).not.toContain('2 : 1');
      expect(upstreamFetch).toHaveBeenCalledTimes(3);
      const recordsCalls = upstreamFetch.mock.calls.filter(([input]) => String(input).endsWith('/records'));
      expect(recordsCalls).toHaveLength(2);
      for (const [input, init] of recordsCalls) {
        expect(String(input)).toContain('/api/v1/teams/team-real-2041/records');
        expect(init).toMatchObject({ cache: 'no-store' });
        expect(init).not.toHaveProperty('next.revalidate');
      }
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('renders the real zero-record response as an empty state with zero totals', async () => {
    const emptyRecords = records({
      summary: summary(0, 0, 0, 0, 0, 0),
      items: [],
    });
    navigation.search = '?type=tournament&season=2026';
    vi.mocked(fetchPublicV1).mockImplementation(async (path) => (
      path.includes('type=tournament') && path.includes('season=2026') ? emptyRecords : allRecords
    ) as never);
    api.get.mockImplementation(async (_path: string, params?: Record<string, string>) => (
      params?.type === 'tournament' && params.season === '2026' ? emptyRecords : allRecords
    ));

    const html = await renderPage({ type: 'tournament', season: '2026' });

    expect(html).toContain('0·0·0');
    expect(html).toContain('아직 대회 경기가 없어요');
    expect(html).not.toContain('tm-skeleton');
  });

  it('기록 공개를 끈 팀(서버 403)은 404 로 돌리지 않고 시드 없이 클라이언트가 읽게 하며 검색에서 뺀다', async () => {
    vi.mocked(fetchPublicV1).mockRejectedValue(new Error('SEO metadata request failed: /teams/team-real-2041/records (403)'));
    api.get.mockResolvedValue(allRecords);

    const metadata = await generateMetadata({ params: Promise.resolve({ id: 'team-real-2041' }) });
    const html = await renderPage();

    expect(metadata.robots).toMatchObject({ index: false });
    // 서버 렌더에는 전적이 없다 — 팀원이면 클라이언트가 세션으로 읽어 채운다.
    expect(html).not.toContain('실제 풋살컵');
    expect(html).toContain('tm-skeleton');
  });

  it('403 이 아닌 서버 오류는 그대로 던진다', async () => {
    vi.mocked(fetchPublicV1).mockRejectedValue(new Error('SEO metadata request failed: /teams/team-real-2041/records (500)'));

    await expect(renderPage()).rejects.toThrow('(500)');
  });

  it('does not render a server seed belonging to another team while the current team query loads', async () => {
    navigation.search = '';
    const wrongTeamSeed = records({ teamId: 'team-a', teamName: '오염 팀 A' });
    const currentTeamResponse = records({ teamId: 'team-b', teamName: '정상 팀 B' });
    api.get.mockResolvedValue(currentTeamResponse);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(
      <QueryClientProvider client={queryClient}>
        <TeamRecordsPageClient teamId="team-b" seed={wrongTeamSeed} />
      </QueryClientProvider>,
    );

    expect(screen.queryByText('오염 팀 A')).toBeNull();
    expect(await screen.findByText('정상 팀 B')).toBeInTheDocument();
  });
});
