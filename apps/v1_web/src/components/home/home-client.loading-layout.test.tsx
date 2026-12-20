import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render, screen, waitFor, within } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Providers } from '@/app/providers';
import { HOME_LAYOUT_INIT_SCRIPT } from '@/lib/home-layout-init-script';
import { V1_USER_ID_KEY } from '@/lib/session-storage';
import type { V1HomeNextGame } from '@/types/api';
import { HomePageClient } from './home-client';

vi.mock('next/navigation', () => ({
  usePathname: () => '/home',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock('@/lib/analytics', () => ({ trackEvent: vi.fn(), getGaMeasurementId: () => undefined }));

const LAYOUT_KEY = 'teameet.home.layout';
const GUEST_CHAT_COPY = '로그인하면 매치와 팀 채팅을 이어볼 수 있어요.';
const CHAT_LOADING_COPY = '채팅방을 불러오고 있어요';

const nextGame: V1HomeNextGame = {
  gameId: 'game-1',
  teamMatchId: 'tm-1',
  competitionKind: 'LEAGUE',
  competitionId: 'league-1',
  title: '마포 주말 리그 1주차',
  opponentName: '합정 유나이티드',
  scheduledAt: new Date(Date.now() + 3 * 86_400_000).toISOString(),
  placeName: '망원 유수지 풋살장',
  teamId: 'team-a',
  teamName: '마포 FC',
  viewerCanManage: false,
  viewerParticipating: true,
  participantCount: 10,
};

const state = vi.hoisted(() => ({
  home: undefined as unknown,
  reviews: undefined as unknown,
  tournamentReviews: undefined as unknown,
  chatRooms: [] as Array<{ enabled?: boolean; expectUnauthenticated?: boolean }>,
}));

vi.mock('@/hooks/use-v1-api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/hooks/use-v1-api')>();
  return {
    ...actual,
    useV1Home: () => ({ data: state.home, isError: false, refetch: vi.fn() }),
    useV1ChatRooms: (options?: { enabled?: boolean; expectUnauthenticated?: boolean }) => {
      state.chatRooms.push({ enabled: options?.enabled, expectUnauthenticated: options?.expectUnauthenticated });
      return { data: undefined, isPending: true, isError: false, refetch: vi.fn() };
    },
    useV1PendingTournamentReviews: () => ({ data: state.tournamentReviews, isPending: state.tournamentReviews === undefined }),
    useV1Reviews: () => ({ data: state.reviews, isPending: state.reviews === undefined }),
  };
});

vi.mock('@/hooks/use-v1-app-shell', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/hooks/use-v1-app-shell')>();
  return {
    ...actual,
    useV1AuthMe: () => {
      // 앱 셸의 세션 게이트도 이 훅을 부른다 — 확인이 끝난 계정으로 돌려줘야 홈이 그려진다.
      return {
        data: {
          user: { id: 'user-1', email: 'user@example.com', onboardingStatus: 'completed' },
          profile: { displayName: '테스터' },
          termsCompliance: { compliant: true, pendingRequiredDocumentIds: [], nextRoute: null },
          verification: { emailVerified: true, phoneVerified: true },
        },
        isError: false,
        isFetching: false,
        isSuccess: true,
        error: null,
        refetch: vi.fn(),
      };
    },
  };
});

/**
 * 하이드레이션 전 무엇이 보일지는 home.css 의 `<html>` 속성 규칙이 정한다. jsdom 은 스타일시트로 display 를 계산하지
 * 않으므로, 그 규칙의 선택자를 파일에서 그대로 읽어 요소(또는 조상)가 걸리는지로 판정한다 — 규칙을 지우거나 바꾸면 여기서 깨진다.
 */
const HIDE_SELECTORS = (() => {
  const css = readFileSync(resolve(process.cwd(), 'src/app/desktop/home.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const selectors = [...css.matchAll(/([^{}]+)\{\s*display:\s*none;?\s*\}/g)]
    .flatMap((match) => match[1].split(','))
    .map((selector) => selector.trim())
    .filter((selector) => selector.startsWith('html') && selector.includes('[data-'));
  if (selectors.length === 0) throw new Error('home.css 에 <html> 속성으로 숨기는 규칙이 없어요');
  return selectors;
})();

function isShown(element: Element) {
  return !HIDE_SELECTORS.some((selector) => element.closest(selector) !== null);
}

function shownByText(container: HTMLElement, text: string) {
  return [...container.querySelectorAll('*')].filter((el) => el.children.length === 0 && el.textContent === text).filter(isShown);
}

/** 맨 위부터 화면에 보이는 블록 이름. 뼈대와 완성 화면이 같은 이름을 같은 순서로 가져야 아래가 밀리지 않는다. */
function shownTopBlocks(container: HTMLElement) {
  const candidates: Array<[string, Element]> = [
    ...[...container.querySelectorAll('[data-home-slot]')].map((el) => [el.getAttribute('data-home-slot') ?? '', el] as [string, Element]),
    ...[...container.querySelectorAll('h2,h3,div')]
      .filter((el) => el.children.length === 0 && /^vs /.test(el.textContent ?? ''))
      .map((el) => ['next-game', el] as [string, Element]),
    ...within(container).queryAllByText(/^남은 후기/).map((el) => ['pending-reviews', el] as [string, Element]),
    ...[...container.querySelectorAll('.tm-home-greeting-block')].map((el) => ['greeting', el] as [string, Element]),
    ...[...container.querySelectorAll('.tm-home-chat-block')].map((el) => ['chat', el] as [string, Element]),
  ];
  return candidates
    .filter(([, el]) => isShown(el))
    .sort(([, a], [, b]) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
    .map(([name]) => name);
}

const memberHome = (withNextGame: boolean) => ({
  viewer: { authenticated: true, onboardingStatus: 'pending', displayName: '테스터' },
  teamActivity: { hasTeam: true, nextGame: withNextGame ? nextGame : null, pendingInvitations: null, pendingJoinRequests: null },
});

const tree = () => (
  <Providers>
    <HomePageClient />
  </Providers>
);

/** 서버 HTML 을 붙이고 첫 페인트 전 스크립트를 돌린 상태 — 하이드레이션 전 사용자가 보는 화면이다. */
function firstPaint() {
  const markup = renderToStaticMarkup(tree());
  new Function(HOME_LAYOUT_INIT_SCRIPT)();
  const host = document.createElement('div');
  host.innerHTML = markup;
  document.body.appendChild(host);
  return host;
}

const HTML_ATTRIBUTES = ['data-v1-session', 'data-home-next', 'data-home-reviews'];

beforeEach(() => {
  window.localStorage.clear();
  for (const name of HTML_ATTRIBUTES) document.documentElement.removeAttribute(name);
  state.home = undefined;
  state.reviews = undefined;
  state.tournamentReviews = undefined;
  state.chatRooms = [];
});

afterEach(() => {
  document.body.innerHTML = '';
});

describe('하이드레이션 전 화면 — 서버 HTML + <html> 속성 CSS', () => {
  it('손님은 서버 HTML 에서부터 지금의 손님 홈 — 로그인 뼈대가 비치지 않는다', () => {
    const host = firstPaint();

    expect(document.documentElement.getAttribute('data-v1-session')).toBe('guest');
    expect(shownTopBlocks(host)).toEqual(['greeting', 'chat']);
    expect(shownByText(host, GUEST_CHAT_COPY)).toHaveLength(1);
    expect(shownByText(host, '안녕하세요')).toHaveLength(1);
    expect(shownByText(host, CHAT_LOADING_COPY)).toHaveLength(0);
  });

  it('로그인 힌트가 있으면 첫 페인트부터 로그인 뼈대 — 손님 문구는 보이지 않는다', () => {
    window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');
    const host = firstPaint();

    expect(shownTopBlocks(host)).toEqual(['next-game', 'pending-reviews', 'greeting', 'chat']);
    expect(shownByText(host, GUEST_CHAT_COPY)).toHaveLength(0);
    expect(shownByText(host, '안녕하세요')).toHaveLength(0);
    expect(shownByText(host, CHAT_LOADING_COPY)).toHaveLength(1);
  });

  it('지난 방문의 모양을 첫 페인트부터 따른다 — 카드가 없었으면 자리를 잡지 않고, 후기 버튼 수에 맞는 높이만 보인다', () => {
    window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');
    window.localStorage.setItem(LAYOUT_KEY, JSON.stringify({ nextGame: false, pendingReviews: null }));
    expect(shownTopBlocks(firstPaint())).toEqual(['greeting', 'chat']);

    document.body.innerHTML = '';
    window.localStorage.setItem(LAYOUT_KEY, JSON.stringify({ nextGame: true, pendingReviews: 'single' }));
    const host = firstPaint();
    const shownReviewSlots = [...host.querySelectorAll('[data-home-slot="pending-reviews"]')].filter(isShown);
    expect(shownReviewSlots.map((el) => el.className)).toEqual(['tm-home-reserve-reviews-single']);
    expect(shownTopBlocks(host)).toEqual(['next-game', 'pending-reviews', 'greeting', 'chat']);
  });
});

describe('로그인 홈 로딩 뼈대(D6=A) — 마운트 뒤', () => {
  it('뼈대가 완성 화면과 같은 순서(다음 경기 → 남은 후기 → 인사 → 채팅)로 자리를 잡는다', async () => {
    window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');
    new Function(HOME_LAYOUT_INIT_SCRIPT)();
    const { container, rerender } = render(tree());

    const loadingOrder = shownTopBlocks(container);
    expect(loadingOrder).toEqual(['next-game', 'pending-reviews', 'greeting', 'chat']);

    state.home = memberHome(true);
    state.reviews = { items: [{ remainingCount: 2 }] };
    state.tournamentReviews = [{ tournamentId: 't-1', tournamentTitle: '겨울 컵' }];
    rerender(tree());

    await screen.findByRole('heading', { name: 'vs 합정 유나이티드' });
    expect(container.querySelector('[data-home-slot]')).toBeNull();
    expect(shownTopBlocks(container)).toEqual(loadingOrder);
  });

  it('홈 응답을 기다리는 동안 손님 문구는 한 번도 보이지 않는다', async () => {
    window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');
    new Function(HOME_LAYOUT_INIT_SCRIPT)();
    const { container } = render(tree());

    expect(shownByText(container, GUEST_CHAT_COPY)).toHaveLength(0);
    await waitFor(() => expect(state.chatRooms.at(-1)?.enabled).toBe(true));
    expect(shownByText(container, GUEST_CHAT_COPY)).toHaveLength(0);
    expect(shownByText(container, '안녕하세요')).toHaveLength(0);
    expect(shownByText(container, CHAT_LOADING_COPY)).toHaveLength(1);
  });

  it('홈 응답을 기다리지 않고 세션 힌트만으로 채팅방 조회가 출발하고, 만료 쿠키의 401 은 예상한 답으로 둔다(W7)', async () => {
    window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');
    const { rerender } = render(tree());

    await waitFor(() => expect(state.chatRooms.at(-1)).toEqual({ enabled: true, expectUnauthenticated: true }));
    expect(state.home).toBeUndefined();

    // 홈이 로그인을 확인한 뒤의 401 은 진짜 이상이라 다시 보고 대상이다.
    state.home = memberHome(false);
    rerender(tree());
    await waitFor(() => expect(state.chatRooms.at(-1)).toEqual({ enabled: true, expectUnauthenticated: false }));
  });

  it('대조군 — 손님은 지금의 손님 홈을 그대로 보고 채팅방을 조회하지 않는다', async () => {
    new Function(HOME_LAYOUT_INIT_SCRIPT)();
    const { container } = render(tree());

    await waitFor(() => expect(shownByText(container, GUEST_CHAT_COPY)).toHaveLength(1));
    expect(shownTopBlocks(container)).toEqual(['greeting', 'chat']);
    expect(shownByText(container, '안녕하세요')).toHaveLength(1);
    expect(state.chatRooms.every((call) => call.enabled === false)).toBe(true);
  });

  it('다른 탭에서 로그인해 속성이 낡았어도(손님) 홈에 들어오면 로그인으로 다시 맞춘다', async () => {
    new Function(HOME_LAYOUT_INIT_SCRIPT)();
    expect(document.documentElement.getAttribute('data-v1-session')).toBe('guest');
    window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');

    const { container } = render(tree());

    await waitFor(() => expect(document.documentElement.getAttribute('data-v1-session')).toBe('member'));
    expect(shownByText(container, GUEST_CHAT_COPY)).toHaveLength(0);
  });

  it('완성 화면을 본 뒤 그 모양을 기억하고 <html> 속성도 바로 고친다', async () => {
    window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');
    state.home = memberHome(false);
    state.reviews = { items: [] };
    state.tournamentReviews = [];
    const first = render(tree());

    await waitFor(() => expect(JSON.parse(window.localStorage.getItem(LAYOUT_KEY) ?? 'null')).toEqual({ nextGame: false, pendingReviews: null }));
    expect(document.documentElement.getAttribute('data-home-next')).toBe('0');
    expect(document.documentElement.getAttribute('data-home-reviews')).toBe('none');
    first.unmount();

    state.home = memberHome(true);
    state.reviews = { items: [{ remainingCount: 1 }] };
    const second = render(tree());
    await second.findByRole('heading', { name: 'vs 합정 유나이티드' });
    await waitFor(() => expect(JSON.parse(window.localStorage.getItem(LAYOUT_KEY) ?? 'null')).toEqual({ nextGame: true, pendingReviews: 'single' }));
    expect(document.documentElement.getAttribute('data-home-reviews')).toBe('single');
  });
});
