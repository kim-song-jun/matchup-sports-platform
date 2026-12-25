/**
 * 알림·딥링크로 상세에 바로 들어오면 첫 뒤로가기가 부모 화면에 닿아야 한다(앱 종료·무반응 대신).
 * 부모는 헤더 뒤로가기와 같은 규칙으로 고르고, 하단 탭 루트에는 끼우지 않는다.
 */
import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { __resetNavigationHistoryForTests } from '@/lib/navigation-history';
import { NavigationHistoryTracker, resolveColdStartParent, withoutLegacyFromParam } from './navigation-history-tracker';

const router = vi.hoisted(() => ({ replace: vi.fn(), back: vi.fn(), push: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));

function openFreshTab(url: string) {
  __resetNavigationHistoryForTests();
  window.sessionStorage.clear();
  window.history.replaceState(null, '', url);
}

beforeEach(() => router.replace.mockReset());
afterEach(() => __resetNavigationHistoryForTests());

describe('resolveColdStartParent', () => {
  it.each([
    ['route-chrome 의 backHref', '/teams/1', '/teams'],
    ['하단 탭 루트(팀 목록)', '/teams', null],
    ['하단 탭 루트(홈)', '/home', null],
    ['부모를 알 수 없는 화면', '/team-matches/5', null],
  ])('%s', (_label, pathname, expected) => {
    expect(resolveColdStartParent(pathname)).toBe(expected);
  });
});

describe('withoutLegacyFromParam', () => {
  it.each([
    ['경로 꼬리만 있으면 쿼리가 비어요', '?from=%2Fmy%2Fteams', ''],
    ['다른 쿼리는 남겨요', '?tab=records&from=%2Fmy%2Fteams&sport=futsal', '?tab=records&sport=futsal'],
    ['중첩된 꼬리도 한 번에 지워요', `?from=${encodeURIComponent('/tournaments/t1?from=%2Ftournaments')}`, ''],
    ['꼬리가 없으면 손대지 않아요', '?tab=records', null],
    ['경로가 아닌 표식(from=admin)은 다른 기능의 키라 남겨요', '?from=admin', null],
    ['외부 주소는 경로가 아니라 남겨요(쓰이지도 않아요)', '?from=%2F..%2F%2Fevil.example', null],
    ['경로와 표식이 같이 있으면 경로 꼬리만 지워요', '?from=%2Fmy&from=staff', '?from=staff'],
  ])('%s', (_label, search, expected) => {
    expect(withoutLegacyFromParam(search)).toBe(expected);
  });
});

function setNativeShell(shell: 'android' | 'ios' | null) {
  const win = window as unknown as Record<string, unknown>;
  delete win.TeameetNative;
  delete win.webkit;
  if (shell === 'android') win.TeameetNative = { postMessage: vi.fn() };
  if (shell === 'ios') win.webkit = { messageHandlers: { TeameetNative: { postMessage: vi.fn() } } };
}
afterEach(() => setNativeShell(null));

describe('NavigationHistoryTracker — 콜드스타트', () => {
  it.each([
    ['앱 셸(Android) · 출처 없음', 'android', '/teams/1', true],
    ['앱 셸(iOS) · 출처 없음', 'ios', '/teams/1', true],
    ['웹 · 출처 없음(검색·공유 링크 등 외부 진입) — 브라우저 뒤로를 빼앗지 않는다', null, '/teams/1', false],
    ['웹 · 옛 주소의 ?from= 꼬리도 부모 항목을 만들지 않는다', null, '/teams/1?from=%2Fmy%2Fteams', false],
  ] as const)('%s', (_label, shell, url, inserts) => {
    setNativeShell(shell);
    openFreshTab(url);
    const lengthBefore = window.history.length;

    render(<NavigationHistoryTracker />);

    expect(window.history.length).toBe(lengthBefore + (inserts ? 1 : 0));
    expect(window.location.pathname).toBe('/teams/1');
  });

  it('하단 탭 루트로 열린 탭엔 끼우지 않는다', () => {
    setNativeShell('android');
    openFreshTab('/home');
    const lengthBefore = window.history.length;

    render(<NavigationHistoryTracker />);

    expect(window.history.length).toBe(lengthBefore);
  });
});

describe('NavigationHistoryTracker — 옛 ?from= 꼬리 정리', () => {
  it('옛 공유 주소로 열면 꼬리를 주소창에서 지운다 — 다른 쿼리·앵커는 그대로', () => {
    openFreshTab('/teams/1?tab=records&from=%2Fmy%2Fteams#members');

    render(<NavigationHistoryTracker />);

    expect(`${window.location.pathname}${window.location.search}${window.location.hash}`).toBe('/teams/1?tab=records#members');
  });

  it('앱 안 이동으로 꼬리가 붙은 주소에 닿아도(서버가 준 옛 링크 등) 지운다', async () => {
    openFreshTab('/home');
    render(<NavigationHistoryTracker />);

    window.history.pushState({}, '', '/tournaments/t1?from=%2Ftournaments');
    await act(async () => {
      await Promise.resolve();
    });

    expect(`${window.location.pathname}${window.location.search}`).toBe('/tournaments/t1');
  });

  it('경로가 아닌 from(from=staff)은 다른 기능의 키라 건드리지 않는다', () => {
    openFreshTab('/tournament-ops/t1/fixtures/f1/operate?from=staff');

    render(<NavigationHistoryTracker />);

    expect(window.location.search).toBe('?from=staff');
  });
});

/**
 * Next app-router 흉내 — 추적기보다 늦게 붙는 popstate 리스너(state 에 __NA 가 없으면 전체 새로고침)와
 * 인스턴스 pushState/replaceState 패치(state 에 __NA·트리를 채운다). 실제 Next 와 같은 순서로 붙인다.
 */
function installNextAppRouterStub(reload: () => void) {
  const history = window.history as History & Record<string, unknown>;
  const push = history.pushState.bind(history);
  const replace = history.replaceState.bind(history);
  const withTree = (data: unknown) => ({ ...(data as object), __NA: true, __PRIVATE_NEXTJS_INTERNALS_TREE: 'tree' });
  history.pushState = (data: unknown, unused: string, url?: string | URL | null) => push(withTree(data), unused, url);
  history.replaceState = (data: unknown, unused: string, url?: string | URL | null) => replace(withTree(data), unused, url);
  history.replaceState(history.state, '');
  const onPop = (event: PopStateEvent) => {
    if (!event.state) return;
    if (!event.state.__NA) reload();
  };
  window.addEventListener('popstate', onPop);
  return () => {
    const own = history as unknown as Record<string, unknown>;
    delete own.pushState;
    delete own.replaceState;
    window.removeEventListener('popstate', onPop);
  };
}

describe('콜드스타트 부모 항목 — Next app-router 와 함께', () => {
  it('부모 항목 pop 은 Next 에 닿기 전에 가로채 router.replace(부모) 로 그린다 — 새로고침 없음', async () => {
    setNativeShell('android');
    openFreshTab('/teams/1');
    render(<NavigationHistoryTracker />);
    const reload = vi.fn();
    const uninstall = installNextAppRouterStub(reload);
    try {
      expect(window.history.state).toMatchObject({ __NA: true, __tmIdx: 1 });

      await new Promise((resolve) => {
        window.addEventListener('popstate', resolve, { once: true, capture: true });
        window.history.back();
      });

      expect(window.location.pathname).toBe('/teams');
      expect(reload).not.toHaveBeenCalled();
      expect(router.replace).toHaveBeenCalledWith('/teams');
    } finally {
      uninstall();
    }
  });
});
