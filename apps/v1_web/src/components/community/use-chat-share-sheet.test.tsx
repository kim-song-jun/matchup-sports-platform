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

const teamMatch = (id: string, startsAt: string, status: V1MyTeamMatch['status'] = 'matched'): V1MyTeamMatch => ({
  teamMatchId: id, title: `팀 매치 ${id}`, sportName: '풋살', startsAt, status, relation: 'host_team',
  teamId: 'team-1', teamName: '우리 팀', detailRoute: `/team-matches/${id}`,
});

const past = (count: number, prefix: string) => Array.from({ length: count }, (_, index) => teamMatch(`${prefix}${index}`, `2020-01-${String(index + 1).padStart(2, '0')}T10:00:00.000Z`));

let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());
beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(() => server.resetHandlers());

/** Serves `/me/team-matches` page by page, oldest first like the server; each status gets its own rows. */
function serveTeamMatches(byStatus: Record<string, V1MyTeamMatch[][]>, requests: string[] = []) {
  server.use(
    http.get('*/api/v1/me/schedule', () => ok(emptyPage)),
    http.get('*/api/v1/me/matches', () => ok(emptyPage)),
    http.get('*/api/v1/me/teams', () => ok(emptyPage)),
    http.get('*/api/v1/me/team-matches', ({ request }) => {
      const params = new URL(request.url).searchParams;
      const pages = byStatus[params.get('status') ?? ''] ?? [[]];
      const index = Number(params.get('cursor') ?? 0);
      requests.push(`${params.get('status')}:${index}`);
      return ok({ items: pages[index] ?? [], pageInfo: { nextCursor: String(index + 1), hasNext: index + 1 < pages.length } });
    }),
  );
}

describe('useChatShareCandidates 팀 매치 탭', () => {
  it('첫 쪽이 지난 경기로 가득 차도 다음 쪽의 다가오는 경기를 후보로 보여준다', async () => {
    serveTeamMatches({ matched: [past(50, 'old'), [teamMatch('soon', '2099-01-01T10:00:00.000Z')]] });
    const { result } = renderHook(() => useChatShareCandidates(null), { wrapper });

    act(() => result.current.setOpen(true));

    await waitFor(() => expect(result.current.teamMatches.map((item) => item.targetId)).toEqual(['soon']));
    await waitFor(() => expect(result.current.status).toBe('ready'));
  });

  it('다가오는 경기에 닿으면 더 받지 않는다', async () => {
    const requests: string[] = [];
    serveTeamMatches({ matched: [past(49, 'old').concat(teamMatch('soon', '2099-01-01T10:00:00.000Z')), [teamMatch('later', '2099-02-01T10:00:00.000Z')]] }, requests);
    const { result } = renderHook(() => useChatShareCandidates(null), { wrapper });

    act(() => result.current.setOpen(true));

    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(requests.filter((request) => request.startsWith('matched'))).toEqual(['matched:0']);
    expect(result.current.teamMatches.map((item) => item.targetId)).toEqual(['soon']);
  });

  it('지난 경기만 끝없이 이어져도 쪽 수 상한에서 멈추고 열린 채로 준비 상태가 된다', async () => {
    const requests: string[] = [];
    serveTeamMatches({ matched: Array.from({ length: 30 }, (_, page) => past(50, `p${page}-`)) }, requests);
    const { result } = renderHook(() => useChatShareCandidates(null), { wrapper });

    act(() => result.current.setOpen(true));

    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(requests.filter((request) => request.startsWith('matched'))).toHaveLength(10);
    expect(result.current.teamMatches).toEqual([]);
  });

  it('다음 쪽을 받는 동안은 불러오는 중으로 보이고, 다 받으면 준비된다', async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    server.use(
      http.get('*/api/v1/me/schedule', () => ok(emptyPage)),
      http.get('*/api/v1/me/matches', () => ok(emptyPage)),
      http.get('*/api/v1/me/teams', () => ok(emptyPage)),
      http.get('*/api/v1/me/team-matches', async ({ request }) => {
        const params = new URL(request.url).searchParams;
        if (params.get('status') !== 'matched') return ok(emptyPage);
        if (params.get('cursor') === '1') {
          await gate;
          return ok({ items: [teamMatch('soon', '2099-01-01T10:00:00.000Z')], pageInfo: { nextCursor: null, hasNext: false } });
        }
        return ok({ items: past(50, 'old'), pageInfo: { nextCursor: '1', hasNext: true } });
      }),
    );
    const { result } = renderHook(() => useChatShareCandidates(null), { wrapper });

    act(() => result.current.setOpen(true));
    await waitFor(() => expect(client.isFetching()).toBeGreaterThan(0));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(result.current.status).toBe('loading');
    expect(result.current.teamMatches).toEqual([]);

    release();
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(result.current.teamMatches.map((item) => item.targetId)).toEqual(['soon']);
  });

  it('받는 도중에 시트를 닫으면 다음 쪽을 더 받지 않는다', async () => {
    const requests: string[] = [];
    let release = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    server.use(
      http.get('*/api/v1/me/schedule', () => ok(emptyPage)),
      http.get('*/api/v1/me/matches', () => ok(emptyPage)),
      http.get('*/api/v1/me/teams', () => ok(emptyPage)),
      http.get('*/api/v1/me/team-matches', async ({ request }) => {
        const params = new URL(request.url).searchParams;
        const index = Number(params.get('cursor') ?? 0);
        const isMatched = params.get('status') === 'matched';
        if (isMatched) requests.push(`matched:${index}`);
        if (isMatched && index === 1) await gate;
        return ok({ items: isMatched ? past(50, `p${index}-`) : [], pageInfo: { nextCursor: String(index + 1), hasNext: isMatched } });
      }),
    );
    const { result } = renderHook(() => useChatShareCandidates(null), { wrapper });

    act(() => result.current.setOpen(true));
    await waitFor(() => expect(requests).toEqual(['matched:0', 'matched:1']));
    act(() => result.current.setOpen(false));
    release();
    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(requests).toEqual(['matched:0', 'matched:1']);
  });

  it('닫혀 있으면 아무것도 받지 않는다', async () => {
    const requests: string[] = [];
    serveTeamMatches({ matched: [past(50, 'old'), [teamMatch('soon', '2099-01-01T10:00:00.000Z')]] }, requests);
    renderHook(() => useChatShareCandidates(null), { wrapper });

    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(requests).toEqual([]);
  });
});
