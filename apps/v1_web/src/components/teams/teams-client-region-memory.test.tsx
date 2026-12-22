/**
 * 지난 방문의 지역 기억으로 /teams 가 무엇을 언제 요청하는지 — API 경계(fetch)만 바꾸고 실제 훅·React Query 로 본다.
 * 서버 HTML 을 만든 뒤 하이드레이션한다(첫 방문 경로). 다른 목록은 같은 훅(`useListRegionPreference`)을 쓴다.
 */
import { QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import { hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { V1Team } from '@/types/api';
import { LIST_REGION_ATTRIBUTE, LIST_REGION_MEMORY_KEY, writeListRegionMemory } from '@/lib/list-region-memory';
import { TEAM_LIST_SEED_PATH } from '@/lib/public-list-seed';
import { createV1QueryClient } from '@/lib/query-client';
import { v1Keys } from '@/lib/query-keys';

const searchParamsState = vi.hoisted(() => ({ value: new URLSearchParams() }));
vi.mock('next/navigation', () => ({
  usePathname: () => '/teams',
  useSearchParams: () => searchParamsState.value,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));

import { TeamListPageClient } from './teams-client';

const team = (name: string) => ({ id: name, teamId: name, name, sportName: '풋살', regionName: '서울 마포구', memberCount: 5 }) as unknown as V1Team;
const pageOf = (items: unknown[]) => ({ items, pageInfo: { nextCursor: null, hasNext: false, totalCount: items.length } });
const regions = [
  { id: 'r-seoul', name: '서울', parentId: null, children: [{ id: 'r-mapo', name: '마포구' }] },
  { id: 'r-gg', name: '경기', parentId: null, children: [] },
];

const reply = (data: unknown) => new Response(JSON.stringify({ status: 'success', data }), { status: 200 });
const fail = (statusCode: number, code: string) =>
  new Response(JSON.stringify({ status: 'error', statusCode, code, message: code }), { status: statusCode });

type Answer = () => Promise<Response>;
const never: Answer = () => new Promise<Response>(() => undefined);
let requested: string[] = [];
let answers: { authMe: Answer; profile: Answer; list: (path: string) => Promise<Response> };

/** 팀 목록(첫 페이지) 요청만 — 모집 줄 같은 다른 /teams 하위 경로는 뺀다. */
const listRequests = () => requested.filter((path) => /^\/teams(\?|$)/.test(path));
const preferred = (path: string) => new URLSearchParams(path.split('?')[1]).get('preferRegionId');
const memory = () => JSON.parse(window.localStorage.getItem(LIST_REGION_MEMORY_KEY) ?? 'null');
const remember = (provinceId: string, provinceName: string) =>
  writeListRegionMemory({ userId: 'u1', status: 'ready', provinceId, provinceName });

let root: Root | undefined;
let container: HTMLDivElement;

async function open(client = createV1QueryClient()) {
  const seed = { query: TEAM_LIST_SEED_PATH, page: pageOf([team('서버 팀')]), fetchedAt: Date.now() } as never;
  const ui = () => (
    <QueryClientProvider client={client}>
      <TeamListPageClient seed={seed} />
    </QueryClientProvider>
  );
  // 서버 렌더는 저장소를 읽지 않는다 — 기억이 있어도 HTML 에는 지역 문구가 없어야 한다.
  const html = renderToString(ui());
  container = document.body.appendChild(document.createElement('div'));
  container.innerHTML = html;
  const recoverable: unknown[] = [];
  await act(async () => {
    root = hydrateRoot(container, ui(), { onRecoverableError: (error) => recoverable.push(error) });
  });
  return { html, recoverable };
}

beforeEach(() => {
  window.localStorage.clear();
  window.localStorage.setItem('teameet.v1.session', 'active');
  window.localStorage.setItem('teameet.v1.userId', 'u1');
  document.documentElement.removeAttribute(LIST_REGION_ATTRIBUTE);
  searchParamsState.value = new URLSearchParams();
  requested = [];
  answers = {
    authMe: async () => reply({ user: { id: 'u1' } }),
    profile: async () => reply({ profile: {}, sports: [], regions: [{ regionId: 'r-mapo', primary: true }] }),
    list: async () => reply(pageOf([team('새 팀')])),
  };
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
    const path = String(input).replace(/^.*\/api\/v1/, '');
    requested.push(path);
    if (path === '/auth/me') return answers.authMe();
    if (path === '/me/profile') return answers.profile();
    if (path === '/master/regions') return reply({ regions });
    if (path === '/master/sports') return reply({ sports: [] });
    if (path === '/me/teams') return reply({ items: [] });
    return answers.list(path);
  }));
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  container?.remove();
  vi.unstubAllGlobals();
});

describe('TeamListPageClient — 지난 방문의 지역 기억', () => {
  it('계정 확인이 끝나기 전에 기억한 지역으로 한 번만 요청한다', async () => {
    remember('r-seoul', '서울');
    answers.authMe = never;
    const { html, recoverable } = await open();

    expect(html).toContain('tm-list-region-reserve');
    expect(html).not.toContain('먼저 보여 줘요');
    await waitFor(() => expect(listRequests()).toHaveLength(1));
    expect(preferred(listRequests()[0])).toBe('r-seoul');
    expect(screen.getByText('내 활동 지역(서울)의 팀을 먼저 보여 줘요')).toBeTruthy();
    expect(document.querySelector('.tm-list-region-reserve')).toBeNull();
    expect(recoverable).toEqual([]);
  });

  it('기억이 맞으면 답이 다 와도 요청이 늘지 않는다', async () => {
    remember('r-seoul', '서울');
    await open();

    await waitFor(() => expect(requested).toContain('/me/profile'));
    await waitFor(() => expect(screen.getByText('새 팀')).toBeTruthy());
    expect(listRequests()).toHaveLength(1);
  });

  it('목록을 보여 주기 전에 실제 지역이 오면 그 지역이 이기고 기억을 고친다', async () => {
    remember('r-gg', '경기');
    answers.list = async (path) => (preferred(path) === 'r-gg' ? never() : reply(pageOf([team('새 팀')])));
    await open();

    await waitFor(() => expect(screen.getByText('내 활동 지역(서울)의 팀을 먼저 보여 줘요')).toBeTruthy());
    expect(listRequests().map(preferred)).toEqual(['r-gg', 'r-seoul']);
    expect(memory()).toEqual({ userId: 'u1', status: 'ready', provinceId: 'r-seoul', provinceName: '서울' });
  });

  it('다른 계정이면 기억을 버리고 그 계정의 지역을 쓴다', async () => {
    remember('r-gg', '경기');
    answers.authMe = async () => reply({ user: { id: 'u2' } });
    await open();

    await waitFor(() => expect(memory()).toEqual({ userId: 'u2', status: 'ready', provinceId: 'r-seoul', provinceName: '서울' }));
    expect(screen.queryByText(/경기/)).toBeNull();
  });

  it('로그아웃 상태면 기억을 지우고 안내를 내지 않는다', async () => {
    remember('r-gg', '경기');
    answers.authMe = async () => fail(401, 'UNAUTHENTICATED');
    await open();

    await waitFor(() => expect(memory()).toBeNull());
    expect(screen.queryByText(/먼저 보여 줘요/)).toBeNull();
    expect(document.documentElement.hasAttribute(LIST_REGION_ATTRIBUTE)).toBe(false);
  });

  it('프로필 조회가 실패해도 같은 계정의 기억은 지우지 않는다', async () => {
    remember('r-seoul', '서울');
    answers.profile = async () => fail(403, 'PERMISSION_DENIED');
    await open();

    await waitFor(() => expect(requested).toContain('/me/profile'));
    await act(async () => undefined);
    expect(memory()?.provinceId).toBe('r-seoul');
    expect(listRequests().map(preferred)).toEqual(['r-seoul']);
  });

  it('열어 둔 화면에서 세션이 끝나면 남은 캐시로 기억을 다시 쓰지 않는다', async () => {
    remember('r-seoul', '서울');
    const client = createV1QueryClient();
    await open(client);
    await waitFor(() => expect(client.getQueryData(v1Keys.profile())).toBeTruthy());
    await waitFor(() => expect(client.getQueryData(v1Keys.masterRegions())).toBeTruthy());

    answers.authMe = async () => fail(401, 'UNAUTHENTICATED');
    await act(() => client.refetchQueries({ queryKey: v1Keys.authMe() }));
    await waitFor(() => expect(memory()).toBeNull());

    act(() => root?.unmount());
    root = undefined;
    requested = [];
    const next = render(
      <QueryClientProvider client={client}>
        <TeamListPageClient />
      </QueryClientProvider>,
    );
    await act(async () => undefined);

    expect(memory()).toBeNull();
    expect(screen.queryByText(/먼저 보여 줘요/)).toBeNull();
    expect(listRequests().filter((path) => preferred(path) !== null)).toEqual([]);
    next.unmount();
  });

  it('지역 목록에 없는 지역이면 기억을 지우고 기본 순서로 돌아간다', async () => {
    remember('r-seoul', '서울');
    answers.list = async (path) => (preferred(path) ? never() : reply(pageOf([team('새 팀')])));
    answers.profile = async () => reply({ profile: {}, sports: [], regions: [{ regionId: 'r-gone', primary: true }] });
    await open();

    await waitFor(() => expect(memory()).toBeNull());
    await waitFor(() => expect(listRequests().map(preferred)).toEqual(['r-seoul', null]));
    expect(screen.queryByText(/먼저 보여 줘요/)).toBeNull();
    expect(document.querySelector('.tm-list-region-notice')).toBeNull();
  });

  it('기억이 없는 기기는 프로필을 받기 전에 지역을 싣지도 안내하지도 않는다', async () => {
    answers.authMe = never;
    await open();

    expect(listRequests().every((path) => preferred(path) === null)).toBe(true);
    expect(document.querySelector('.tm-list-region-notice')).toBeNull();
  });

  it.each([
    ['지역을 직접 고른 목록', 'regionId=r-gg'],
    ['기준 없는 이어 보기', 'cursor=abc'],
  ])('%s에는 자리도 지역도 없다', async (_label, query) => {
    remember('r-seoul', '서울');
    searchParamsState.value = new URLSearchParams(query);
    answers.authMe = never;
    const { html } = await open();

    expect(html).not.toContain('tm-list-region-reserve');
    await waitFor(() => expect(listRequests()).not.toHaveLength(0));
    expect(listRequests().every((path) => preferred(path) === null)).toBe(true);
  });
});
