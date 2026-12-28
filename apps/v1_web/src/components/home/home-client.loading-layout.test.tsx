import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Providers } from '@/app/providers';
import { HOME_HEIGHT_BLOCKS } from '@/lib/home-layout-hint';
import { HOME_LAYOUT_INIT_SCRIPT } from '@/lib/home-layout-init-script';
import { clearStoredV1Session, V1_USER_ID_KEY } from '@/lib/session-storage';
import { TEAMS_MY_TEAMS_ATTRIBUTE, TEAMS_MY_TEAMS_INIT_SCRIPT, TEAMS_MY_TEAMS_MEMORY_KEY } from '@/lib/teams-my-teams-hint';
import type { V1HomeNextGame } from '@/types/api';
import { HomePageClient } from './home-client';

// 날짜별 목록은 자기 테스트(home-match-feed)에서 본다 — 여기서는 홈의 나머지 블록만 확인한다.
vi.mock('@/components/home/home-match-feed', () => ({ HomeMatchFeed: () => null }));
vi.mock('next/navigation', () => ({
  usePathname: () => '/home',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock('@/lib/analytics', () => ({ trackEvent: vi.fn(), getGaMeasurementId: () => undefined }));

const LAYOUT_KEY = 'teameet.home.layout';
const rememberKnownLayout = () =>
  window.localStorage.setItem(LAYOUT_KEY, JSON.stringify({ nextGame: true, pendingReviews: 'double' }));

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
  /** 기록 공개 안내를 띄울지 정하는 답(동의 상태·내 기록)이 아직 오지 않았는지. */
  consentPending: false,
  chatRooms: [] as Array<{ enabled?: boolean; expectUnauthenticated?: boolean }>,
}));

vi.mock('@/hooks/use-v1-api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/hooks/use-v1-api')>();
  const settled = <T,>(data: T) => ({ data, isPending: false, isLoading: false, isError: false, refetch: vi.fn() });
  return {
    ...actual,
    useV1Home: () => ({ data: state.home, isError: false, refetch: vi.fn() }),
    useV1ChatRooms: (options?: { enabled?: boolean; expectUnauthenticated?: boolean }) => {
      state.chatRooms.push({ enabled: options?.enabled, expectUnauthenticated: options?.expectUnauthenticated });
      return settled(undefined);
    },
    useV1AllTournaments: () => settled([]),
    useV1Tournaments: () => settled({ items: [] }),
    useV1LeagueMatches: () => settled({ items: [] }),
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

// 뜰지 정하는 규칙은 이 훅의 테스트가 지킨다 — 여기서는 그 답이 늦을 때 홈이 무엇을 그리는지만 본다.
vi.mock('./use-record-consent-nudge', () => ({ useRecordConsentNudge: () => ({ nudge: undefined, pending: state.consentPending }) }));

/**
 * 하이드레이션 전 무엇이 보일지는 home.css 의 `<html>` 속성 규칙이 정한다. jsdom 은 스타일시트로 display 를 계산하지
 * 않으므로, 그 규칙의 선택자를 파일에서 그대로 읽어 요소(또는 조상)가 걸리는지로 판정한다 — 규칙을 지우거나 바꾸면 여기서 깨진다.
 */
const HOME_CSS = readFileSync(resolve(process.cwd(), 'src/app/desktop/home.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const htmlAttributeSelectors = (declaration: RegExp) =>
  [...HOME_CSS.matchAll(declaration)]
    .flatMap((match) => match[1].split(','))
    .map((selector) => selector.trim())
    .filter((selector) => selector.startsWith('html') && selector.includes('[data-'));
const REMOVE_SELECTORS = htmlAttributeSelectors(/([^{}]+)\{\s*display:\s*none;?\s*\}/g);
if (REMOVE_SELECTORS.length === 0) throw new Error('home.css 에 <html> 속성으로 숨기는 규칙이 없어요');

function isShown(element: Element) {
  return !REMOVE_SELECTORS.some((selector) => element.closest(selector) !== null);
}

/** 맨 위부터 화면에 보이는 블록 이름. 뼈대와 완성 화면이 같은 이름을 같은 순서로 가져야 아래가 밀리지 않는다. */
function shownTopBlocks(container: HTMLElement) {
  const candidates: Array<[string, Element]> = [
    ...[...container.querySelectorAll('[data-home-slot]')].map((el) => [el.getAttribute('data-home-slot') ?? '', el] as [string, Element]),
    ...[...container.querySelectorAll('h2,h3,div')]
      .filter((el) => el.children.length === 0 && /^vs /.test(el.textContent ?? ''))
      .map((el) => ['next-game', el] as [string, Element]),
    ...within(container).queryAllByText(/^남은 후기/).map((el) => ['pending-reviews', el] as [string, Element]),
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

const HTML_ATTRIBUTES = [TEAMS_MY_TEAMS_ATTRIBUTE, 'data-v1-session', 'data-home-next', 'data-home-reviews', 'style'];

beforeEach(() => {
  window.localStorage.clear();
  for (const name of HTML_ATTRIBUTES) document.documentElement.removeAttribute(name);
  state.home = undefined;
  state.reviews = undefined;
  state.tournamentReviews = undefined;
  state.consentPending = false;
  state.chatRooms = [];
});

afterEach(() => {
  document.body.innerHTML = '';
});

describe('하이드레이션 전 화면 — 서버 HTML + <html> 속성 CSS', () => {
  it('손님은 서버 HTML 에서부터 로그인 뼈대가 비치지 않는다', () => {
    const host = firstPaint();

    expect(document.documentElement.getAttribute('data-v1-session')).toBe('guest');
    expect(shownTopBlocks(host)).toEqual([]);
  });

  it('로그인 힌트가 있으면 첫 페인트부터 로그인 뼈대', () => {
    window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');
    rememberKnownLayout();
    const host = firstPaint();

    expect(shownTopBlocks(host)).toEqual(['next-game', 'pending-reviews']);
  });

  it('지난 방문의 모양을 첫 페인트부터 따른다 — 카드가 없었으면 자리를 잡지 않고, 후기 버튼 수에 맞는 높이만 보인다', () => {
    window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');
    window.localStorage.setItem(LAYOUT_KEY, JSON.stringify({ nextGame: false, pendingReviews: null }));
    expect(shownTopBlocks(firstPaint())).toEqual([]);

    document.body.innerHTML = '';
    window.localStorage.setItem(LAYOUT_KEY, JSON.stringify({ nextGame: true, pendingReviews: 'single' }));
    const host = firstPaint();
    const shownReviewSlots = [...host.querySelectorAll('[data-home-slot="pending-reviews"]')].filter(isShown);
    expect(shownReviewSlots.map((el) => el.className)).toEqual(['tm-home-reserve-reviews-single']);
    expect(shownTopBlocks(host)).toEqual(['next-game', 'pending-reviews']);
  });
});

describe('로그인 홈 로딩 뼈대(D6=A) — 마운트 뒤', () => {
  it('뼈대가 완성 화면과 같은 순서(다음 경기 → 남은 후기)로 자리를 잡는다', async () => {
    window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');
    rememberKnownLayout();
    new Function(HOME_LAYOUT_INIT_SCRIPT)();
    const { container, rerender } = render(tree());

    const loadingOrder = shownTopBlocks(container);
    expect(loadingOrder).toEqual(['next-game', 'pending-reviews']);

    state.home = memberHome(true);
    state.reviews = { items: [{ remainingCount: 2 }] };
    state.tournamentReviews = [{ tournamentId: 't-1', tournamentTitle: '겨울 컵' }];
    rerender(tree());

    await screen.findByRole('heading', { name: 'vs 합정 유나이티드' });
    expect(container.querySelector('[data-home-slot]')).toBeNull();
    expect(shownTopBlocks(container)).toEqual(loadingOrder);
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

  it('대조군 — 손님은 뼈대를 보지 않고 채팅방을 조회하지 않는다', async () => {
    new Function(HOME_LAYOUT_INIT_SCRIPT)();
    const { container } = render(tree());

    expect(shownTopBlocks(container)).toEqual([]);
    await waitFor(() => expect(state.chatRooms.length).toBeGreaterThan(0));
    expect(state.chatRooms.every((call) => call.enabled === false)).toBe(true);
  });

  it('다른 탭에서 로그인해 속성이 낡았어도(손님) 홈에 들어오면 로그인으로 다시 맞춘다', async () => {
    new Function(HOME_LAYOUT_INIT_SCRIPT)();
    expect(document.documentElement.getAttribute('data-v1-session')).toBe('guest');
    window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');

    render(tree());

    await waitFor(() => expect(document.documentElement.getAttribute('data-v1-session')).toBe('member'));
  });

  it('완성 화면을 본 뒤 그 모양을 기억하고 <html> 속성도 바로 고친다', async () => {
    window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');
    state.home = memberHome(false);
    state.reviews = { items: [] };
    state.tournamentReviews = [];
    const first = render(tree());

    await waitFor(() => expect(JSON.parse(window.localStorage.getItem(LAYOUT_KEY) ?? 'null')).toEqual({ nextGame: false, pendingReviews: null, heights: {} }));
    expect(document.documentElement.getAttribute('data-home-next')).toBe('0');
    expect(document.documentElement.getAttribute('data-home-reviews')).toBe('none');
    first.unmount();

    state.home = memberHome(true);
    state.reviews = { items: [{ remainingCount: 1 }] };
    const second = render(tree());
    await second.findByRole('heading', { name: 'vs 합정 유나이티드' });
    await waitFor(() => expect(JSON.parse(window.localStorage.getItem(LAYOUT_KEY) ?? 'null')).toEqual({ nextGame: true, pendingReviews: 'single', heights: {} }));
    expect(document.documentElement.getAttribute('data-home-reviews')).toBe('single');
  });
});

describe('맨 위 안내 카드 — 정하는 답이 다 오기 전에는 고르지 않는다', () => {
  const mount = (memory: Record<string, unknown> = { nextGame: false, pendingReviews: 'double' }) => {
    window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');
    window.localStorage.setItem(LAYOUT_KEY, JSON.stringify(memory));
    new Function(HOME_LAYOUT_INIT_SCRIPT)();
    return render(tree());
  };
  const reviewSlots = (container: HTMLElement) =>
    [...container.querySelectorAll('[data-home-slot="pending-reviews"]')].filter(isShown).map((el) => el.className);
  const homeArrived = () => waitFor(() => expect(document.querySelector('[data-home-slot="next-game"]')).toBeNull());
  const remembered = () => JSON.parse(window.localStorage.getItem(LAYOUT_KEY) ?? 'null');

  it('후기 두 종류 중 하나만 왔으면 버튼 하나짜리 카드를 그렸다가 바꾸지 않고, 잡아 둔 자리를 지킨다', async () => {
    const { container, rerender } = mount();
    expect(reviewSlots(container)).toEqual(['tm-home-reserve-reviews-double']);

    state.home = memberHome(false);
    state.tournamentReviews = [{ tournamentId: 't-1', tournamentTitle: '겨울 컵' }];
    rerender(tree());

    await homeArrived();
    expect(reviewSlots(container)).toEqual(['tm-home-reserve-reviews-double']);
    expect(screen.queryByText(/^남은 후기/)).toBeNull();
    expect(remembered()).toMatchObject({ pendingReviews: 'double' });

    state.reviews = { items: [{ remainingCount: 2 }] };
    rerender(tree());
    expect(await screen.findByText(/^남은 후기/)).toBeInTheDocument();
    expect(reviewSlots(container)).toEqual([]);
    expect(remembered()).toMatchObject({ pendingReviews: 'double' });
  });

  it('후기는 다 왔어도 앞 순위인 기록 공개 안내의 답이 아직이면 기다린다', async () => {
    state.consentPending = true;
    state.home = memberHome(false);
    state.reviews = { items: [{ remainingCount: 2 }] };
    state.tournamentReviews = [];
    const { container, rerender } = mount({ nextGame: false, pendingReviews: 'single' });

    await homeArrived();
    expect(reviewSlots(container)).toEqual(['tm-home-reserve-reviews-single']);
    expect(screen.queryByText(/^남은 후기/)).toBeNull();

    state.consentPending = false;
    rerender(tree());
    expect(await screen.findByText(/^남은 후기/)).toBeInTheDocument();
  });

  it('답이 다 있는 채로 홈에 돌아오면 자리표시를 거치지 않고 바로 카드를 그린다', async () => {
    const memory = { nextGame: false, pendingReviews: 'single' };
    // 자리표시가 한 커밋만 스쳐도 DOM 에서 빠진 기록이 남는다.
    const records: MutationRecord[] = [];
    const observer = new MutationObserver((batch) => records.push(...batch));
    observer.observe(document.body, { childList: true, subtree: true });
    const droppedSlots = () => {
      const dropped = [...records.splice(0), ...observer.takeRecords()].flatMap((record) => [...record.removedNodes]);
      return dropped.filter((node) => node instanceof Element && (node.matches('[data-home-slot="pending-reviews"]') || node.querySelector('[data-home-slot="pending-reviews"]') !== null));
    };
    state.home = memberHome(false);
    state.tournamentReviews = [];

    const waiting = mount(memory);
    await homeArrived();
    state.reviews = { items: [{ remainingCount: 2 }] };
    waiting.rerender(tree());
    await screen.findByText(/^남은 후기/);
    expect(droppedSlots()).not.toHaveLength(0);
    waiting.unmount();
    droppedSlots();

    mount(memory);
    await screen.findByText(/^남은 후기/);
    expect(droppedSlots()).toHaveLength(0);
    observer.disconnect();
  });

  it('답 하나가 끝내 안 와도 3초 뒤에는 온 답으로 그린다. 그 모양은 기억하지 않는다', () => {
    vi.useFakeTimers();
    try {
      state.home = memberHome(false);
      state.tournamentReviews = [{ tournamentId: 't-1', tournamentTitle: '겨울 컵' }];
      const { container } = mount();

      act(() => {
        vi.advanceTimersByTime(2999);
      });
      expect(reviewSlots(container)).toEqual(['tm-home-reserve-reviews-double']);

      act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(reviewSlots(container)).toEqual([]);
      expect(screen.getByText(/^남은 후기/)).toBeInTheDocument();
      expect(remembered()).toMatchObject({ pendingReviews: 'double' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('가입 신청 안내가 뜨던 팀장은 다음 방문의 첫 페인트부터 그 한 줄 카드 자리를 잡는다', async () => {
    const home = memberHome(false);
    state.home = { ...home, teamActivity: { ...home.teamActivity, pendingJoinRequests: { count: 1, teamId: 'team-a', teamName: '마포 FC', otherTeamCount: 0 } } };
    state.reviews = { items: [{ remainingCount: 2 }] };
    state.tournamentReviews = [{ tournamentId: 't-1', tournamentTitle: '겨울 컵' }];
    const first = mount({ nextGame: false, pendingReviews: null });
    await screen.findByText('가입 신청 1건이 기다려요');
    await waitFor(() => expect(remembered()).toMatchObject({ pendingReviews: 'single' }));
    first.unmount();
    document.body.innerHTML = '';

    state.home = undefined;
    expect(reviewSlots(firstPaint())).toEqual(['tm-home-reserve-reviews-single']);
  });
});

describe('블록 높이 — 완성 화면에서 재어 두고 다음 방문의 불러오는 동안 지킨다', () => {
  const HEIGHT = 370;
  const reservedBlocks = (container: HTMLElement) => [...container.querySelectorAll('[data-home-reserve]')].map((el) => el.getAttribute('data-home-reserve'));

  beforeEach(() => {
    // jsdom 에는 레이아웃이 없어 높이와 ResizeObserver 만 대신한다(브라우저 API).
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ height: HEIGHT } as DOMRect);
    vi.stubGlobal('ResizeObserver', class {
      constructor(private readonly callback: () => void) {}
      observe() { this.callback(); }
      unobserve() {}
      disconnect() {}
    });
    window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');
    rememberKnownLayout();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('불러오는 동안은 재지 않고, 다 정해진 블록의 높이만 기억해 다음 첫 페인트에 붙인다', async () => {
    new Function(HOME_LAYOUT_INIT_SCRIPT)();
    const { container, rerender, unmount } = render(tree());
    expect(reservedBlocks(container)).toEqual(['top']);
    expect(JSON.parse(window.localStorage.getItem(LAYOUT_KEY) ?? 'null').heights ?? {}).toEqual({});

    state.home = memberHome(true);
    state.reviews = { items: [{ remainingCount: 2 }] };
    rerender(tree());
    await screen.findByRole('heading', { name: 'vs 합정 유나이티드' });
    // 후기 한 종류가 아직이라 맨 위 묶음은 정해지지 않았다.
    expect(reservedBlocks(container)).toEqual(['top']);
    expect(document.documentElement.style.getPropertyValue('--tm-home-height-top')).toBe('');

    state.tournamentReviews = [{ tournamentId: 't-1', tournamentTitle: '겨울 컵' }];
    rerender(tree());
    await waitFor(() => expect(reservedBlocks(container)).toEqual([]));
    unmount();

    document.documentElement.removeAttribute('style');
    new Function(HOME_LAYOUT_INIT_SCRIPT)();
    expect(document.documentElement.style.getPropertyValue('--tm-home-height-top')).toBe(`${HEIGHT}px`);
  });

  it('앱 안에서 홈으로 돌아왔을 때 창 폭이 달라졌으면 옛 폭의 높이로 자리를 잡지 않는다', () => {
    const topHeight = () => document.documentElement.style.getPropertyValue('--tm-home-height-top');
    window.localStorage.setItem(LAYOUT_KEY, JSON.stringify({ nextGame: true, pendingReviews: 'double', heights: { width: window.innerWidth, top: HEIGHT } }));
    new Function(HOME_LAYOUT_INIT_SCRIPT)();
    const same = render(tree());
    expect(topHeight()).toBe(`${HEIGHT}px`);
    same.unmount();

    vi.stubGlobal('innerWidth', window.innerWidth + 100);
    render(tree());
    expect(topHeight()).toBe('');
  });

  it.each([...HOME_HEIGHT_BLOCKS])('%s — 스타일시트가 그 변수를 최소 높이로 쓴다', (block) => {
    expect(HOME_CSS).toContain(`[data-home-reserve="${block}"] { min-height: var(--tm-home-height-${block}, auto); }`);
  });

  const rememberedBlocks = () => Object.keys(JSON.parse(window.localStorage.getItem(LAYOUT_KEY) ?? 'null')?.heights ?? {}).filter((key) => key !== 'width').sort();

  describe('다 뜬 홈을 떠나거나 로그아웃할 때', () => {
    /** 맨 위 묶음을 지켜보는 관찰자에게 크기 변화를 알린다. 끊긴 뒤에는 비어 있다. */
    const notifyTop = new Map<object, () => void>();
    const topHeight = () => JSON.parse(window.localStorage.getItem(LAYOUT_KEY) ?? 'null')?.heights?.top;

    async function openSettledHome() {
      notifyTop.clear();
      vi.stubGlobal('ResizeObserver', class {
        constructor(private readonly callback: () => void) {}
        observe(target: Element) {
          if (target.matches('.tm-home-banner-slot')) notifyTop.set(this, this.callback);
          this.callback();
        }
        unobserve() {}
        disconnect() { notifyTop.delete(this); }
      });
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
        return { height: this.isConnected ? HEIGHT : 0 } as DOMRect;
      });
      state.home = memberHome(true);
      state.reviews = { items: [] };
      state.tournamentReviews = [];
      const view = render(tree());
      await waitFor(() => expect(topHeight()).toBe(HEIGHT));
      expect(notifyTop.size).toBe(1);
      return view;
    }

    it('떠나는 순간 사라진 요소의 높이(0)를 기억하지 않는다', async () => {
      const { unmount } = await openSettledHome();
      // 브라우저는 지켜보던 요소가 문서에서 빠지면 바로 알린다.
      const removeChild = Node.prototype.removeChild;
      vi.spyOn(Node.prototype, 'removeChild').mockImplementation(function (this: Node, child: Node) {
        const removed = removeChild.call(this, child);
        notifyTop.forEach((notify) => notify());
        return removed;
      });
      unmount();
      expect(topHeight()).toBe(HEIGHT);
    });

    it('로그아웃이 기억을 지운 뒤에는 높이가 바뀌어도 다시 만들지 않는다', async () => {
      await openSettledHome();
      clearStoredV1Session();
      notifyTop.forEach((notify) => notify());
      expect(window.localStorage.getItem(LAYOUT_KEY)).toBeNull();
    });
  });

  it('손님 화면의 높이는 기억하지 않는다', async () => {
    state.home = { viewer: { authenticated: false }, teamActivity: null };
    const { container } = render(tree());

    await waitFor(() => expect(reservedBlocks(container)).toEqual([]));
    expect(rememberedBlocks()).toEqual([]);
  });
});

describe('팀 목록의 「내 팀」 줄 자리 — 홈이 먼저 기억한다', () => {
  const reserved = () => {
    document.documentElement.removeAttribute(TEAMS_MY_TEAMS_ATTRIBUTE);
    new Function(TEAMS_MY_TEAMS_INIT_SCRIPT)();
    return document.documentElement.getAttribute(TEAMS_MY_TEAMS_ATTRIBUTE);
  };
  const homeOf = (authenticated: boolean, teamActivity: { hasTeam: boolean } | null) => ({
    viewer: { authenticated, onboardingStatus: 'pending', displayName: null },
    teamActivity: teamActivity && { ...teamActivity, nextGame: null, pendingInvitations: null, pendingJoinRequests: null },
  });

  it('팀이 있는 회원이 홈을 열면, 이 기기에서 처음 여는 팀 목록도 첫 페인트부터 자리를 잡는다', async () => {
    window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');
    state.home = homeOf(true, { hasTeam: true });
    render(tree());

    await waitFor(() => expect(document.documentElement.getAttribute(TEAMS_MY_TEAMS_ATTRIBUTE)).toBe('1'));
    expect(reserved()).toBe('1');
  });

  it('팀을 나와 하나도 없으면 다음 팀 목록은 자리를 잡지 않는다', async () => {
    window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');
    window.localStorage.setItem(TEAMS_MY_TEAMS_MEMORY_KEY, '1');
    state.home = homeOf(true, { hasTeam: false });
    render(tree());

    await waitFor(() => expect(document.documentElement.getAttribute(TEAMS_MY_TEAMS_ATTRIBUTE)).toBe('0'));
    expect(reserved()).toBe('0');
  });

  it.each([
    ['서버가 팀 정보를 계산하지 못한 응답', homeOf(true, null)],
    ['로그인 확인 전에 온 손님 응답', homeOf(false, { hasTeam: false })],
  ])('%s은 기억을 바꾸지 않는다', async (_name, home) => {
    window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');
    window.localStorage.setItem(TEAMS_MY_TEAMS_MEMORY_KEY, '1');
    state.home = home;
    render(tree());

    await waitFor(() => expect(document.documentElement.getAttribute('data-v1-session')).toBe('member'));
    expect(reserved()).toBe('1');
  });
});
