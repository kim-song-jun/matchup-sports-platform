import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import type { ReactNode } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { server } from '@/test/msw/server';
import type { V1MyTeamMatch } from '@/types/api';
import { useChatShareCandidates } from './use-chat-share-sheet';

const timestamp = '2026-12-21T00:00:00.000Z';
const ok = (data: unknown) => HttpResponse.json({ status: 'success', data, timestamp });
const emptyPage = { items: [], pageInfo: { nextCursor: null, hasNext: false } };

const teamMatch = (id: string, startsAt: string, overrides: Partial<V1MyTeamMatch> = {}): V1MyTeamMatch => ({
  teamMatchId: id, title: `팀 매치 ${id}`, sportName: '풋살', startsAt, status: 'matched', relation: 'host_team',
  teamId: 'team-1', teamName: '우리 팀', detailRoute: `/team-matches/${id}`, ...overrides,
});

let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());
beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(() => server.resetHandlers());

/** Serves `/me/team-matches` like the server: oldest first, filtered by scope, `kind`, `status` and `from`, 50 per page. */
function serveTeamMatches(rows: V1MyTeamMatch[], requests: URLSearchParams[]) {
  server.use(
    http.get('*/api/v1/me/schedule', () => ok(emptyPage)),
    http.get('*/api/v1/me/matches', () => ok(emptyPage)),
    http.get('*/api/v1/me/teams', () => ok(emptyPage)),
    http.get('*/api/v1/me/team-matches', ({ request }) => {
      const params = new URL(request.url).searchParams;
      requests.push(params);
      const scope = params.get('scope');
      const from = params.get('from');
      const status = params.get('status');
      const items = rows
        .filter((row) => (scope === 'hosted' ? row.relation === 'host_team' : scope === 'applied' ? row.relation !== 'host_team' : true))
        .filter((row) => !status || row.relation === status)
        .filter((row) => params.get('kind') !== 'friendly' || !row.league)
        .filter((row): row is typeof row & { startsAt: string } => row.startsAt !== null)
        .filter((row) => !from || Date.parse(row.startsAt) >= Date.parse(from))
        .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
        .slice(0, 50);
      return ok({ items, pageInfo: { nextCursor: null, hasNext: false } });
    }),
  );
}

const leagueRow = (index: number) => teamMatch(`league${index}`, `2098-01-01T${String(index % 24).padStart(2, '0')}:00:00.000Z`, { league: { leagueId: 'league-1', title: '리그' } });
const requestedRow = (index: number) => teamMatch(`req${index}`, `2098-02-01T${String(index % 24).padStart(2, '0')}:00:00.000Z`, { relation: 'requested' });

describe('useChatShareCandidates 팀 매치 탭', () => {
  it('첫 쪽을 채우고도 남을 만큼 부적격 경기(지난·리그·신청 중)가 많아도 보낼 수 있는 경기가 후보로 보인다', async () => {
    const requests: URLSearchParams[] = [];
    const past = Array.from({ length: 60 }, (_, index) => teamMatch(`old${index}`, `2020-01-01T${String(index % 24).padStart(2, '0')}:00:00.000Z`));
    serveTeamMatches([
      ...past,
      ...Array.from({ length: 60 }, (_, index) => leagueRow(index)),
      ...Array.from({ length: 60 }, (_, index) => requestedRow(index)),
      teamMatch('hosted', '2099-01-02T10:00:00.000Z'),
      teamMatch('approved', '2099-01-01T10:00:00.000Z', { relation: 'approved' }),
    ], requests);
    const { result } = renderHook(() => useChatShareCandidates(null), { wrapper });
    const before = Date.now();

    act(() => result.current.setOpen(true));

    await waitFor(() => expect(result.current.status).toBe('ready'));
    // Soonest first across both requests, not hosted-then-approved.
    expect(result.current.teamMatches.map((item) => item.targetId)).toEqual(['approved', 'hosted']);
    const asked = requests.map((params) => `${params.get('scope')}|${params.get('status')}|${params.get('kind')}`).sort();
    expect(asked).toEqual(['applied|approved|friendly', 'hosted|null|friendly']);
    for (const params of requests) {
      expect(Date.parse(params.get('from') ?? '')).toBeGreaterThanOrEqual(before - 1000);
      expect(Date.parse(params.get('from') ?? '')).toBeLessThanOrEqual(Date.now());
    }
  });

  it('마감된 경기도 후보이고, 두 요청에 같은 경기가 있어도 한 번만 보인다', async () => {
    serveTeamMatches([
      teamMatch('closed', '2099-01-02T10:00:00.000Z', { status: 'closed' }),
      teamMatch('both', '2099-01-03T10:00:00.000Z', { relation: 'approved' }),
      teamMatch('both', '2099-01-03T10:00:00.000Z'),
    ], []);
    const { result } = renderHook(() => useChatShareCandidates(null), { wrapper });

    act(() => result.current.setOpen(true));

    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(result.current.teamMatches.map((item) => item.targetId)).toEqual(['closed', 'both']);
  });

  it('닫혀 있으면 아무것도 받지 않는다', async () => {
    const requests: URLSearchParams[] = [];
    serveTeamMatches([teamMatch('soon', '2099-01-01T10:00:00.000Z')], requests);
    renderHook(() => useChatShareCandidates(null), { wrapper });

    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(requests).toEqual([]);
  });
});
