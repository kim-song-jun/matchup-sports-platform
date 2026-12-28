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
/** 추천 칸까지 기억이 있는 재방문 — 채팅 칸을 비워 두지 않는 보통의 화면. */
const rememberKnownLayout = () =>
  window.localStorage.setItem(LAYOUT_KEY, JSON.stringify({ nextGame: true, pendingReviews: 'double', featured: true }));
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
  /** 기록 공개 안내를 띄울지 정하는 답(동의 상태·내 기록)이 아직 오지 않았는지. */
  consentPending: false,
  chatRooms: [] as Array<{ enabled?: boolean; expectUnauthenticated?: boolean }>,
  /** 채팅방 목록 응답 — undefined 는 응답 전, 배열은 도착한 방 수. */
  chatRoomCount: undefined as number | undefined,
  /** 「오늘의 추천」 재료(대회·리그·팀매치 조회)의 상태 — pending 은 응답 전, team-matches-pending 은 팀매치만 응답 전, none 은 끝났는데 추천 0건, some 은 끝나고 팀매치 1건, leagues-error·team-matches-error 는 그 조회만 실패. */
  recommendations: 'pending' as 'pending' | 'team-matches-pending' | 'none' | 'some' | 'leagues-error' | 'team-matches-error',
}));

const TEAM_MATCH = {
  teamMatchId: 'tm-1',
  title: '토요일 친선전',
  sport: { sportId: 's1', name: '풋살' },
  place: { name: '마포 풋살장' },
  hostTeam: { teamId: 't1', name: 'FC 번개' },
  startsAt: '2099-11-02T10:00:00.000Z',
  imageUrl: null,
};

function chatRoom(index: number) {
  const sentAt = new Date(Date.UTC(2026, 0, 1, index)).toISOString();
  return {
    roomId: `room-${index}`,
    roomType: 'team',
    title: `팀 채팅 ${index}`,
    status: 'active',
    teamContact: null,
    linkedTarget: { type: null, id: null, title: '', route: null },
    linkedTargetCancelled: false,
    createdAt: '2026-12-01T00:00:00.000Z',
    lastMessageAt: sentAt,
    lastMessage: { messageId: `m-${index}`, contentPreview: '안녕하세요', sentAt },
    unreadCount: 0,
    pinned: false,
    muted: false,
    canLeave: false,
  };
}

/** 추천 재료 조회를 상태 하나로 움직인다 — 훅 구성이 렌더마다 같아야 하므로 실제 훅과 섞지 않고 항상 이 모양으로 돌려준다. */
function recommendationQuery<T>(settledData: T, pendingStates: Array<typeof state.recommendations> = ['pending'], errorState?: typeof state.recommendations) {
  const pending = pendingStates.includes(state.recommendations);
  const failed = errorState !== undefined && state.recommendations === errorState;
  return { data: pending || failed ? undefined : settledData, isPending: pending, isLoading: false, isError: failed, refetch: vi.fn() };
}

vi.mock('@/hooks/use-v1-api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/hooks/use-v1-api')>();
  return {
    ...actual,
    useV1Home: () => ({ data: state.home, isError: false, refetch: vi.fn() }),
    useV1ChatRooms: (options?: { enabled?: boolean; expectUnauthenticated?: boolean }) => {
      state.chatRooms.push({ enabled: options?.enabled, expectUnauthenticated: options?.expectUnauthenticated });
      const count = state.chatRoomCount;
      return {
        data: count === undefined ? undefined : { items: Array.from({ length: count }, (_, index) => chatRoom(index)) },
        isPending: count === undefined,
        isError: false,
        refetch: vi.fn(),
      };
    },
    useV1AllTournaments: () => recommendationQuery([]),
    useV1Tournaments: () => recommendationQuery({ items: [] }, ['pending'], 'leagues-error'),
    useV1LeagueMatches: () => recommendationQuery({ items: [] }),
    useV1TeamMatches: () => recommendationQuery({ items: state.recommendations === 'some' ? [TEAM_MATCH] : [] }, ['pending', 'team-matches-pending'], 'team-matches-error'),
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
/** 자리까지 빠지는 규칙(display:none)과 자리는 남기고 안 보이게만 하는 규칙(visibility:hidden). */
const REMOVE_SELECTORS = htmlAttributeSelectors(/([^{}]+)\{\s*display:\s*none;?\s*\}/g);
const INVISIBLE_SELECTORS = htmlAttributeSelectors(/([^{}]+)\{\s*visibility:\s*hidden;?\s*\}/g);
if (REMOVE_SELECTORS.length === 0 && INVISIBLE_SELECTORS.length === 0) throw new Error('home.css 에 <html> 속성으로 숨기는 규칙이 없어요');

const matchesAny = (element: Element, selectors: string[]) => selectors.some((selector) => element.closest(selector) !== null);
function isShown(element: Element) {
  return !matchesAny(element, REMOVE_SELECTORS) && !matchesAny(element, INVISIBLE_SELECTORS);
}
/** 보이지 않더라도 레이아웃에서 자리를 차지하는가 — 풀릴 때 아래 요소가 움직이지 않으려면 차지해야 한다. */
function occupiesSpace(element: Element) {
  return !matchesAny(element, REMOVE_SELECTORS);
}

function shownByText(container: HTMLElement, text: string) {
  return [...container.querySelectorAll('*')].filter((el) => el.children.length === 0 && el.textContent === text).filter(isShown);
}

/** 맨 위부터 화면에 보이는 블록 이름. 뼈대와 완성 화면이 같은 이름을 같은 순서로 가져야 아래가 밀리지 않는다. */
function shownTopBlocks(container: HTMLElement, options: { featured?: boolean } = {}) {
  const candidates: Array<[string, Element]> = [
    ...[...container.querySelectorAll('[data-home-slot]')].map((el) => [el.getAttribute('data-home-slot') ?? '', el] as [string, Element]),
    ...[...container.querySelectorAll('h2,h3,div')]
      .filter((el) => el.children.length === 0 && /^vs /.test(el.textContent ?? ''))
      .map((el) => ['next-game', el] as [string, Element]),
    ...within(container).queryAllByText(/^남은 후기/).map((el) => ['pending-reviews', el] as [string, Element]),
    ...[...container.querySelectorAll('.tm-home-greeting-block')].map((el) => ['greeting', el] as [string, Element]),
    ...[...container.querySelectorAll('.tm-home-chat-block')].map((el) => ['chat', el] as [string, Element]),
    ...(options.featured ? [...container.querySelectorAll('.tm-home-featured-block')].map((el) => ['featured', el] as [string, Element]) : []),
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

const HTML_ATTRIBUTES = [TEAMS_MY_TEAMS_ATTRIBUTE, 'data-v1-session', 'data-home-next', 'data-home-reviews', 'data-home-featured', 'data-home-match', 'data-home-chat', 'data-home-hold-released', 'style'];

beforeEach(() => {
  window.localStorage.clear();
  for (const name of HTML_ATTRIBUTES) document.documentElement.removeAttribute(name);
  state.home = undefined;
  state.reviews = undefined;
  state.tournamentReviews = undefined;
  state.consentPending = false;
  state.chatRooms = [];
  state.chatRoomCount = undefined;
  state.recommendations = 'pending';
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
    rememberKnownLayout();
    const host = firstPaint();

    expect(shownTopBlocks(host)).toEqual(['next-game', 'pending-reviews', 'greeting', 'chat']);
    expect(shownByText(host, GUEST_CHAT_COPY)).toHaveLength(0);
    expect(shownByText(host, '안녕하세요')).toHaveLength(0);
    expect(shownByText(host, CHAT_LOADING_COPY)).toHaveLength(1);
  });

  it('지난 방문의 모양을 첫 페인트부터 따른다 — 카드가 없었으면 자리를 잡지 않고, 후기 버튼 수에 맞는 높이만 보인다', () => {
    window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');
    window.localStorage.setItem(LAYOUT_KEY, JSON.stringify({ nextGame: false, pendingReviews: null, featured: true }));
    expect(shownTopBlocks(firstPaint())).toEqual(['greeting', 'chat']);

    document.body.innerHTML = '';
    window.localStorage.setItem(LAYOUT_KEY, JSON.stringify({ nextGame: true, pendingReviews: 'single', featured: true }));
    const host = firstPaint();
    const shownReviewSlots = [...host.querySelectorAll('[data-home-slot="pending-reviews"]')].filter(isShown);
    expect(shownReviewSlots.map((el) => el.className)).toEqual(['tm-home-reserve-reviews-single']);
    expect(shownTopBlocks(host)).toEqual(['next-game', 'pending-reviews', 'greeting', 'chat']);
  });
});

describe('로그인 홈 로딩 뼈대(D6=A) — 마운트 뒤', () => {
  it('뼈대가 완성 화면과 같은 순서(다음 경기 → 남은 후기 → 인사 → 채팅)로 자리를 잡는다', async () => {
    window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');
    rememberKnownLayout();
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
    rememberKnownLayout();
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

    await waitFor(() => expect(JSON.parse(window.localStorage.getItem(LAYOUT_KEY) ?? 'null')).toEqual({ nextGame: false, pendingReviews: null, featured: null, featuredMatch: true, chatRooms: 3, heights: {} }));
    expect(document.documentElement.getAttribute('data-home-next')).toBe('0');
    expect(document.documentElement.getAttribute('data-home-reviews')).toBe('none');
    first.unmount();

    state.home = memberHome(true);
    state.reviews = { items: [{ remainingCount: 1 }] };
    const second = render(tree());
    await second.findByRole('heading', { name: 'vs 합정 유나이티드' });
    await waitFor(() => expect(JSON.parse(window.localStorage.getItem(LAYOUT_KEY) ?? 'null')).toEqual({ nextGame: true, pendingReviews: 'single', featured: null, featuredMatch: true, chatRooms: 3, heights: {} }));
    expect(document.documentElement.getAttribute('data-home-reviews')).toBe('single');
  });
});

describe('오늘의 추천 자리 — 추천이 없는 계정은 로딩 중에도 자리를 잡지 않는다', () => {
  const remember = (featured?: boolean) =>
    window.localStorage.setItem(LAYOUT_KEY, JSON.stringify({ nextGame: false, pendingReviews: null, ...(featured === undefined ? {} : { featured }) }));
  const settleHome = () => {
    state.home = memberHome(false);
    state.reviews = { items: [] };
    state.tournamentReviews = [];
  };

  it('첫 페인트는 지난 방문을 따른다 — 기억이 없거나 예전 모양(featured 없음)이면 자리는 잡되 그 아래는 비우고, 추천이 없었다면 잡지 않는다', () => {
    window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');
    expect(shownTopBlocks(firstPaint(), { featured: true })).toEqual(['next-game', 'pending-reviews', 'greeting', 'featured']);

    document.body.innerHTML = '';
    remember();
    expect(shownTopBlocks(firstPaint(), { featured: true })).toEqual(['greeting', 'featured']);

    document.body.innerHTML = '';
    remember(true);
    expect(shownTopBlocks(firstPaint(), { featured: true })).toEqual(['greeting', 'featured', 'chat']);

    document.body.innerHTML = '';
    remember(false);
    expect(shownTopBlocks(firstPaint(), { featured: true })).toEqual(['greeting', 'chat']);
  });

  it('추천이 없던 계정 — 불러오는 동안도 다 불러온 뒤도 같은 블록만 보인다(밀림 0)', async () => {
    window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');
    remember(false);
    new Function(HOME_LAYOUT_INIT_SCRIPT)();
    const { container, rerender } = render(tree());

    const loading = shownTopBlocks(container, { featured: true });
    expect(loading).toEqual(['greeting', 'chat']);

    settleHome();
    state.recommendations = 'none';
    rerender(tree());

    await waitFor(() => expect(container.querySelector('.tm-home-featured-block')).toBeNull());
    expect(shownTopBlocks(container, { featured: true })).toEqual(loading);
    expect(JSON.parse(window.localStorage.getItem(LAYOUT_KEY) ?? 'null')).toMatchObject({ featured: false });
  });

  it('추천이 있던 계정 — 불러오는 동안 잡은 자리가 그대로 진짜 추천이 되고, 기억도 유지된다', async () => {
    window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');
    remember(true);
    new Function(HOME_LAYOUT_INIT_SCRIPT)();
    const { container, rerender } = render(tree());

    const loading = shownTopBlocks(container, { featured: true });
    expect(loading).toEqual(['greeting', 'featured', 'chat']);
    const reserved = container.querySelector('.tm-home-featured-block');
    expect(reserved).toHaveClass('tm-home-reserve-featured');

    settleHome();
    state.recommendations = 'some';
    rerender(tree());

    await screen.findByText('토요일 친선전');
    // 요소가 바뀌지 않았다 — 새로 끼어드는 게 아니라 잡아 둔 자리가 채워진다.
    expect(container.querySelector('.tm-home-featured-block')).toBe(reserved);
    expect(reserved).not.toHaveClass('tm-home-reserve-featured');
    expect(shownTopBlocks(container, { featured: true })).toEqual(loading);
    expect(JSON.parse(window.localStorage.getItem(LAYOUT_KEY) ?? 'null')).toMatchObject({ featured: true });
  });

  it('첫 방문의 추천 없는 계정 — 그 방문이 기억되어 다음 방문의 첫 페인트는 자리를 잡지 않는다', async () => {
    window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');
    new Function(HOME_LAYOUT_INIT_SCRIPT)();
    const first = render(tree());
    expect(shownTopBlocks(first.container, { featured: true })).toContain('featured');

    settleHome();
    state.recommendations = 'none';
    first.rerender(tree());
    await waitFor(() => expect(document.documentElement.getAttribute('data-home-featured')).toBe('0'));
    first.unmount();
    document.body.innerHTML = '';

    state.home = undefined;
    state.recommendations = 'pending';
    expect(shownTopBlocks(firstPaint(), { featured: true })).not.toContain('featured');
  });

  it('추천 재료 중 하나(리그·팀매치)가 아직 오지 않았으면 접지 않고 기다린다 — 늦게 끼어들며 아래를 밀지 않게', () => {
    window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');
    remember(true);
    new Function(HOME_LAYOUT_INIT_SCRIPT)();
    settleHome();
    state.recommendations = 'team-matches-pending';
    const { container } = render(tree());

    expect(container.querySelector('.tm-home-featured-block')).toHaveClass('tm-home-reserve-featured');
    expect(JSON.parse(window.localStorage.getItem(LAYOUT_KEY) ?? 'null')).toMatchObject({ featured: true });
  });

  it('잡아 둔 블록은 리그·팀매치만 남은 동안 제목만 남지 않고 카드 한 칸 높이의 자리표시를 그린다', () => {
    window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');
    remember(true);
    new Function(HOME_LAYOUT_INIT_SCRIPT)();
    settleHome();
    state.recommendations = 'team-matches-pending';
    const { container } = render(tree());

    const block = container.querySelector('.tm-home-featured-block');
    expect(block?.querySelectorAll('.tm-featured-skeleton')).toHaveLength(1);
    expect(block).toHaveTextContent('추천을 가져오고 있어요');
  });

  it('자리표시는 한 칸만 — 홈 응답이 아직이면 그 쪽 자리표시가 이미 있어 더하지 않고, 카드가 도착하면 사라진다', async () => {
    window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');
    remember(true);
    new Function(HOME_LAYOUT_INIT_SCRIPT)();
    const { container, rerender } = render(tree());

    // 전부 응답 전: 추천 매치 자리표시 하나뿐이다.
    expect(container.querySelectorAll('.tm-home-featured-block .tm-featured-skeleton')).toHaveLength(1);

    settleHome();
    state.recommendations = 'some';
    rerender(tree());
    await screen.findByText('토요일 친선전');
    expect(container.querySelectorAll('.tm-home-featured-block .tm-featured-skeleton')).toHaveLength(0);
  });

  it('손님·로그아웃 직후의 응답은 이 기기의 추천 기억을 바꾸지 않는다', async () => {
    remember(true);
    new Function(HOME_LAYOUT_INIT_SCRIPT)();
    state.home = { viewer: { authenticated: false }, teamActivity: null };
    state.recommendations = 'none';
    const { container } = render(tree());

    await waitFor(() => expect(container.querySelector('.tm-home-featured-block')).toBeNull());
    expect(JSON.parse(window.localStorage.getItem(LAYOUT_KEY) ?? 'null')).toMatchObject({ featured: true });
  });

  it.each(['leagues-error', 'team-matches-error'] as const)('%s — 실패한 조회는 「추천 없음」으로 기억하지 않는다', async (failure) => {
    window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');
    remember(true);
    new Function(HOME_LAYOUT_INIT_SCRIPT)();
    settleHome();
    state.recommendations = failure;
    const { container } = render(tree());

    await waitFor(() => expect(container.querySelector('.tm-home-featured-block')).toBeNull());
    expect(JSON.parse(window.localStorage.getItem(LAYOUT_KEY) ?? 'null')).toMatchObject({ featured: true });
    expect(document.documentElement.getAttribute('data-home-featured')).toBe('1');
  });
});

describe('맨 위 안내 카드 — 정하는 답이 다 오기 전에는 고르지 않는다', () => {
  const mount = (memory: Record<string, unknown> = { nextGame: false, pendingReviews: 'double', featured: true }) => {
    window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');
    window.localStorage.setItem(LAYOUT_KEY, JSON.stringify(memory));
    new Function(HOME_LAYOUT_INIT_SCRIPT)();
    return render(tree());
  };
  const reviewSlots = (container: HTMLElement) =>
    [...container.querySelectorAll('[data-home-slot="pending-reviews"]')].filter(isShown).map((el) => el.className);
  const remembered = () => JSON.parse(window.localStorage.getItem(LAYOUT_KEY) ?? 'null');

  it('후기 두 종류 중 하나만 왔으면 버튼 하나짜리 카드를 그렸다가 바꾸지 않고, 잡아 둔 자리를 지킨다', async () => {
    const { container, rerender } = mount();
    expect(reviewSlots(container)).toEqual(['tm-home-reserve-reviews-double']);

    state.home = memberHome(false);
    state.tournamentReviews = [{ tournamentId: 't-1', tournamentTitle: '겨울 컵' }];
    rerender(tree());

    await screen.findByText('안녕하세요, 테스터님');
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
    const { container, rerender } = mount({ nextGame: false, pendingReviews: 'single', featured: true });

    await screen.findByText('안녕하세요, 테스터님');
    expect(reviewSlots(container)).toEqual(['tm-home-reserve-reviews-single']);
    expect(screen.queryByText(/^남은 후기/)).toBeNull();

    state.consentPending = false;
    rerender(tree());
    expect(await screen.findByText(/^남은 후기/)).toBeInTheDocument();
  });

  it('답이 다 있는 채로 홈에 돌아오면 자리표시를 거치지 않고 바로 카드를 그린다', async () => {
    const memory = { nextGame: false, pendingReviews: 'single', featured: true };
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
    await screen.findByText('안녕하세요, 테스터님');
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
    const first = mount({ nextGame: false, pendingReviews: null, featured: true });
    await screen.findByText('가입 신청 1건이 기다려요');
    await waitFor(() => expect(remembered()).toMatchObject({ pendingReviews: 'single' }));
    first.unmount();
    document.body.innerHTML = '';

    state.home = undefined;
    expect(reviewSlots(firstPaint())).toEqual(['tm-home-reserve-reviews-single']);
  });
});

describe('추천 첫 칸 — 개인 매치 추천이 없던 계정은 빈 첫 칸을 세우지 않는다', () => {
  const cards = (container: HTMLElement) => [...container.querySelectorAll('.tm-home-featured-carousel > *')].filter(isShown);
  const mount = (featuredMatch?: boolean) => {
    window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');
    window.localStorage.setItem(LAYOUT_KEY, JSON.stringify({ nextGame: false, pendingReviews: null, featured: true, featuredMatch }));
    new Function(HOME_LAYOUT_INIT_SCRIPT)();
    state.recommendations = 'some';
    return render(tree());
  };
  const settleHome = () => {
    state.home = memberHome(false);
    state.reviews = { items: [] };
    state.tournamentReviews = [];
  };

  it('홈 응답보다 먼저 온 팀매치 카드가 처음부터 첫 칸에 서고, 응답이 와도 옆으로 움직이지 않는다', async () => {
    const { container, rerender } = mount(false);
    await waitFor(() => expect(container.querySelectorAll('.tm-home-featured-carousel > *')).toHaveLength(1));
    const [card] = cards(container);
    expect(card).toHaveTextContent('토요일 친선전');

    settleHome();
    rerender(tree());
    await screen.findByText('안녕하세요, 테스터님');
    expect(cards(container)).toHaveLength(1);
    expect(cards(container)[0]).toBe(card);
  });

  it('하이드레이션 전에도 카드 자리가 하나는 남는다', () => {
    window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');
    const shownTitles = (featuredMatch: boolean) => {
      document.body.innerHTML = '';
      window.localStorage.setItem(LAYOUT_KEY, JSON.stringify({ nextGame: false, pendingReviews: null, featured: true, featuredMatch }));
      return cards(firstPaint()).map((card) => card.textContent);
    };

    expect(shownTitles(true)).toEqual([expect.stringContaining('추천 매치를 가져오고 있어요')]);
    // 그 자리표시가 유일한 카드면 남긴다 — 제목만 있는 빈 블록이 되지 않게.
    expect(shownTitles(false)).toEqual([expect.stringContaining('추천 매치를 가져오고 있어요')]);
  });

  it('기억이 없으면 지금처럼 첫 칸을 잡아 두고, 추천 매치가 없었다는 것을 기억한다', async () => {
    const { container, rerender } = mount();
    expect(cards(container)[0]).toHaveTextContent('추천 매치를 가져오고 있어요');

    settleHome();
    rerender(tree());
    await waitFor(() => expect(document.documentElement.getAttribute('data-home-match')).toBe('0'));
  });
});

describe('블록 높이 — 완성 화면에서 재어 두고 다음 방문의 불러오는 동안 지킨다', () => {
  const HEIGHT = 370;
  // 공지·대회·리그 사이드 위젯은 없어졌다 — 화면이 그리는 블록은 둘이다(HOME_HEIGHT_BLOCKS 의 나머지는 남은 항목).
  const RENDERED_BLOCKS = ['top', 'featured'];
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
    expect(reservedBlocks(container)).toEqual(RENDERED_BLOCKS);
    expect(JSON.parse(window.localStorage.getItem(LAYOUT_KEY) ?? 'null').heights ?? {}).toEqual({});

    state.home = memberHome(true);
    state.reviews = { items: [{ remainingCount: 2 }] };
    state.recommendations = 'some';
    rerender(tree());
    await screen.findByText('토요일 친선전');
    // 후기 한 종류가 아직이라 맨 위 묶음은 정해지지 않았다.
    expect(reservedBlocks(container)).toEqual(['top']);
    expect(document.documentElement.style.getPropertyValue('--tm-home-height-top')).toBe('');
    expect(document.documentElement.style.getPropertyValue('--tm-home-height-featured')).toBe(`${HEIGHT}px`);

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
    window.localStorage.setItem(LAYOUT_KEY, JSON.stringify({ nextGame: true, pendingReviews: 'double', featured: true, heights: { width: window.innerWidth, top: HEIGHT } }));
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

  const rememberedBlocks = () => Object.keys(JSON.parse(window.localStorage.getItem(LAYOUT_KEY) ?? 'null').heights ?? {}).filter((key) => key !== 'width').sort();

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
      state.recommendations = 'some';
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

  it('실패한 조회의 블록은 빼고 기억한다 — 오류 안내의 높이가 다음 방문의 자리가 되지 않게', async () => {
    state.home = memberHome(true);
    state.reviews = { items: [] };
    state.tournamentReviews = [];
    state.recommendations = 'leagues-error';
    render(tree());

    await waitFor(() => expect(rememberedBlocks()).toEqual(['top']));
  });

  it('손님 화면의 높이는 기억하지 않는다', async () => {
    state.home = { viewer: { authenticated: false }, teamActivity: null };
    state.recommendations = 'some';
    const { container } = render(tree());

    await waitFor(() => expect(reservedBlocks(container)).toEqual([]));
    expect(rememberedBlocks()).toEqual([]);
  });
});

describe('첫 방문(추천 기억 없음) — 추천이 있을지 정해질 때까지 그 아래를 보이지 않게 둔다', () => {
  const settleTopCards = () => {
    state.home = memberHome(true);
    state.reviews = { items: [{ remainingCount: 2 }] };
    state.tournamentReviews = [{ tournamentId: 't-1', tournamentTitle: '겨울 컵' }];
  };
  const mountFirstVisit = () => {
    window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');
    new Function(HOME_LAYOUT_INIT_SCRIPT)();
    return render(tree());
  };
  const sidebarShown = (container: HTMLElement) => isShown(container.querySelector('.tm-home-sidebar') as Element);

  it('서버 HTML 의 첫 페인트부터 추천 자리는 잡고 그 아래(채팅·모바일 사이드바)는 보이지 않는다', () => {
    window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');
    const host = firstPaint();

    expect(shownTopBlocks(host, { featured: true })).toEqual(['next-game', 'pending-reviews', 'greeting', 'featured']);
    expect(sidebarShown(host)).toBe(false);
    expect(shownByText(host, CHAT_LOADING_COPY)).toHaveLength(0);
  });

  it('보이지 않을 뿐 자리는 그대로 차지한다 — 풀릴 때 데스크톱 푸터 같은 아래 요소가 움직이지 않는다', () => {
    window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');
    const host = firstPaint();
    const chat = host.querySelector('.tm-home-chat-block') as Element;
    const sidebar = host.querySelector('.tm-home-sidebar') as Element;

    expect(isShown(chat)).toBe(false);
    expect(occupiesSpace(chat)).toBe(true);
    expect(isShown(sidebar)).toBe(false);
    expect(occupiesSpace(sidebar)).toBe(true);
  });

  it('React 가 뜨기 전에도 3초가 지나면 풀린다 — 하이드레이션이 늦거나 실패해도 영영 비어 있지 않다', () => {
    vi.useFakeTimers();
    try {
      window.history.pushState({}, '', '/home');
      window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');
      const host = firstPaint();
      expect(shownTopBlocks(host, { featured: true })).not.toContain('chat');

      vi.advanceTimersByTime(2999);
      expect(shownTopBlocks(host, { featured: true })).not.toContain('chat');
      expect(sidebarShown(host)).toBe(false);

      vi.advanceTimersByTime(1);
      expect(shownTopBlocks(host, { featured: true })).toContain('chat');
      expect(sidebarShown(host)).toBe(true);
    } finally {
      vi.useRealTimers();
      window.history.pushState({}, '', '/');
    }
  });

  it('추천이 없는 계정 — 보이던 블록은 하나도 밀리지 않고, 접히는 추천 자리는 맨 아래라 끌어올릴 것이 없다', async () => {
    const { container, rerender } = mountFirstVisit();
    const before = shownTopBlocks(container, { featured: true });
    expect(before.at(-1)).toBe('featured');

    settleTopCards();
    state.recommendations = 'none';
    rerender(tree());

    await waitFor(() => expect(container.querySelector('.tm-home-featured-block')).toBeNull());
    expect(shownTopBlocks(container, { featured: true })).toEqual([...before.slice(0, -1), 'chat']);
    expect(sidebarShown(container)).toBe(true);
    expect(document.documentElement.getAttribute('data-home-featured')).toBe('0');
  });

  it('추천이 있는 계정 — 잡아 둔 자리가 그대로 진짜 추천이 되고 그 아래가 이어서 나타난다', async () => {
    const { container, rerender } = mountFirstVisit();
    const before = shownTopBlocks(container, { featured: true });
    const reserved = container.querySelector('.tm-home-featured-block');

    settleTopCards();
    state.recommendations = 'some';
    rerender(tree());

    await screen.findByText('토요일 친선전');
    expect(container.querySelector('.tm-home-featured-block')).toBe(reserved);
    expect(shownTopBlocks(container, { featured: true })).toEqual([...before, 'chat']);
    expect(sidebarShown(container)).toBe(true);
    expect(document.documentElement.getAttribute('data-home-featured')).toBe('1');
  });

  it('추천 재료 하나라도 먼저 도착해 블록이 확실히 남게 되면, 홈 응답을 기다리지 않고 바로 푼다', () => {
    state.recommendations = 'some';
    const { container } = mountFirstVisit();

    expect(shownTopBlocks(container, { featured: true })).toContain('chat');
  });

  it('조회가 실패해도 영원히 비워 두지 않는다 — 정해지지 않은 것이 아니라 끝난 것이다', () => {
    settleTopCards();
    state.recommendations = 'leagues-error';
    const { container } = mountFirstVisit();

    expect(shownTopBlocks(container, { featured: true })).toContain('chat');
  });

  it('앱 안에서 넘어와 홈이 새로 그려질 때는 React 타이머가 3초에 푼다', () => {
    vi.useFakeTimers();
    try {
      const { container } = mountFirstVisit();
      expect(shownTopBlocks(container, { featured: true })).not.toContain('chat');

      act(() => {
        vi.advanceTimersByTime(2999);
      });
      expect(shownTopBlocks(container, { featured: true })).not.toContain('chat');

      act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(shownTopBlocks(container, { featured: true })).toContain('chat');
      expect(sidebarShown(container)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('추천 기억이 있는 재방문은 비우지 않는다 — 기억한 자리가 이미 맞다', () => {
    window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');
    rememberKnownLayout();
    const host = firstPaint();

    expect(shownTopBlocks(host, { featured: true })).toEqual(['next-game', 'pending-reviews', 'greeting', 'featured', 'chat']);
    expect(sidebarShown(host)).toBe(true);
  });

  it('손님은 비우지 않는다 — 기억을 저장하지 않아 늘 「모름」이라 첫 페인트가 늦어지면 안 된다', () => {
    const host = firstPaint();

    expect(document.documentElement.getAttribute('data-v1-session')).toBe('guest');
    expect(shownTopBlocks(host, { featured: true })).toEqual(['greeting', 'featured', 'chat']);
    expect(sidebarShown(host)).toBe(true);
  });
});

describe('최근 채팅 자리 — 불러오는 동안 지난 방문의 줄 수만큼 자리를 잡는다', () => {
  const remember = (chatRooms?: number) =>
    window.localStorage.setItem(LAYOUT_KEY, JSON.stringify({ nextGame: false, pendingReviews: null, featured: false, ...(chatRooms === undefined ? {} : { chatRooms }) }));
  const settleHome = () => {
    state.home = memberHome(false);
    state.reviews = { items: [] };
    state.tournamentReviews = [];
    state.recommendations = 'none';
  };
  /** 채팅 칸에서 보이는 줄 수와 빈 상태 카드 여부. 자리표시와 실제 화면이 같은 클래스를 쓰므로 둘이 같아야 높이가 같다. */
  const chatShape = (container: HTMLElement) => ({
    rows: [...container.querySelectorAll('.tm-home-chat-block .tm-home-chat-row')].filter(isShown).length,
    empty: [...container.querySelectorAll('.tm-home-chat-block .tm-empty-state')].filter(isShown).length === 1,
  });
  const shapeOf = (rooms: number) => ({ rows: rooms, empty: rooms === 0 });

  it.each([0, 1, 2, 3])('첫 페인트는 지난 방문의 방 %i개 모양을 따른다', (rooms) => {
    window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');
    remember(rooms);
    expect(chatShape(firstPaint())).toEqual(shapeOf(rooms));
  });

  it('기억이 없거나 채팅 칸이 없는 예전 기억이면 가장 흔한 3줄을 잡는다', () => {
    window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');
    firstPaint();
    expect(document.documentElement.getAttribute('data-home-chat')).toBe('3');

    document.body.innerHTML = '';
    remember();
    expect(chatShape(firstPaint())).toEqual(shapeOf(3));
  });

  it.each([0, 1, 2, 3])('방 %i개였던 계정 — 방 목록이 도착해도 같은 줄 수·같은 모양이다(밀림 0)', async (rooms) => {
    window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');
    remember(rooms);
    new Function(HOME_LAYOUT_INIT_SCRIPT)();
    const { container, rerender } = render(tree());

    const loading = chatShape(container);
    expect(loading).toEqual(shapeOf(rooms));
    expect(shownByText(container, CHAT_LOADING_COPY)).toHaveLength(1);

    settleHome();
    state.chatRoomCount = rooms;
    rerender(tree());

    await waitFor(() => expect(shownByText(container, CHAT_LOADING_COPY)).toHaveLength(0));
    expect(chatShape(container)).toEqual(loading);
    expect(JSON.parse(window.localStorage.getItem(LAYOUT_KEY) ?? 'null')).toMatchObject({ chatRooms: rooms });
  });

  it('방 수가 바뀐 계정은 한 번 어긋나지만 그 방문이 기억되어 다음 방문의 첫 페인트는 맞다', async () => {
    window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');
    remember(3);
    new Function(HOME_LAYOUT_INIT_SCRIPT)();
    const first = render(tree());
    expect(chatShape(first.container)).toEqual(shapeOf(3));

    settleHome();
    state.chatRoomCount = 1;
    first.rerender(tree());
    await waitFor(() => expect(document.documentElement.getAttribute('data-home-chat')).toBe('1'));
    first.unmount();
    document.body.innerHTML = '';

    state.home = undefined;
    state.chatRoomCount = undefined;
    expect(chatShape(firstPaint())).toEqual(shapeOf(1));
  });

  it('방이 상한보다 많아도 기억은 보여 준 줄 수(3)까지만이다', async () => {
    window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');
    remember(0);
    new Function(HOME_LAYOUT_INIT_SCRIPT)();
    const { container, rerender } = render(tree());

    settleHome();
    state.chatRoomCount = 7;
    rerender(tree());

    await waitFor(() => expect(JSON.parse(window.localStorage.getItem(LAYOUT_KEY) ?? 'null')).toMatchObject({ chatRooms: 3 }));
    expect(chatShape(container)).toEqual(shapeOf(3));
  });

  it('방 목록이 아직 안 왔으면 기억을 바꾸지 않는다 — 모름이 「방 0개」로 저장되지 않게', async () => {
    window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');
    remember(2);
    new Function(HOME_LAYOUT_INIT_SCRIPT)();
    const { container, rerender } = render(tree());

    settleHome();
    rerender(tree());

    await waitFor(() => expect(state.chatRooms.at(-1)?.enabled).toBe(true));
    expect(JSON.parse(window.localStorage.getItem(LAYOUT_KEY) ?? 'null')).toMatchObject({ chatRooms: 2 });
    expect(chatShape(container)).toEqual(shapeOf(2));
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
