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

/** Serves `/me/team-matches` like the server: oldest first, bounded below by `from`, 50 per page. */
function serveTeamMatches(rows: V1MyTeamMatch[], requests: URLSearchParams[]) {
  server.use(
    http.get('*/api/v1/me/schedule', () => ok(emptyPage)),
    http.get('*/api/v1/me/matches', () => ok(emptyPage)),
    http.get('*/api/v1/me/teams', () => ok(emptyPage)),
    http.get('*/api/v1/me/team-matches', ({ request }) => {
      const params = new URL(request.url).searchParams;
      requests.push(params);
      const from = params.get('from');
      const items = rows.filter((row) => !from || Date.parse(row.startsAt) >= Date.parse(from)).slice(0, 50);
      return ok({ items, pageInfo: { nextCursor: null, hasNext: false } });
    }),
  );
}

describe('useChatShareCandidates 팀 매치 탭', () => {
  it('지난 경기가 아무리 많아도 한 번의 요청에 from=지금 을 실어 다가오는 경기만 받는다', async () => {
    const requests: URLSearchParams[] = [];
    const past = Array.from({ length: 120 }, (_, index) => teamMatch(`old${index}`, `2020-01-01T${String(index % 24).padStart(2, '0')}:00:00.000Z`));
    serveTeamMatches([...past, teamMatch('soon', '2099-01-01T10:00:00.000Z')], requests);
    const { result } = renderHook(() => useChatShareCandidates(null), { wrapper });
    const before = Date.now();

    act(() => result.current.setOpen(true));

    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(requests).toHaveLength(1);
    expect(requests[0].get('scope')).toBe('all');
    expect(requests[0].get('status')).toBeNull();
    const from = Date.parse(requests[0].get('from') ?? '');
    expect(from).toBeGreaterThanOrEqual(before - 1000);
    expect(from).toBeLessThanOrEqual(Date.now());
    expect(result.current.teamMatches.map((item) => item.targetId)).toEqual(['soon']);
  });

  it('마감된 경기도 후보이고, 리그 경기와 신청 중·거절된 경기는 뺀다', async () => {
    serveTeamMatches([
      teamMatch('closed', '2099-01-02T10:00:00.000Z', { status: 'closed' }),
      teamMatch('approved', '2099-01-03T10:00:00.000Z', { relation: 'approved' }),
      teamMatch('league', '2099-01-04T10:00:00.000Z', { league: { leagueId: 'league-1', title: '리그' } }),
      teamMatch('requested', '2099-01-05T10:00:00.000Z', { relation: 'requested' }),
      teamMatch('rejected', '2099-01-06T10:00:00.000Z', { relation: 'rejected' }),
    ], []);
    const { result } = renderHook(() => useChatShareCandidates(null), { wrapper });

    act(() => result.current.setOpen(true));

    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(result.current.teamMatches.map((item) => item.targetId)).toEqual(['closed', 'approved']);
  });

  it('닫혀 있으면 아무것도 받지 않는다', async () => {
    const requests: URLSearchParams[] = [];
    serveTeamMatches([teamMatch('soon', '2099-01-01T10:00:00.000Z')], requests);
    renderHook(() => useChatShareCandidates(null), { wrapper });

    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(requests).toEqual([]);
  });
});
