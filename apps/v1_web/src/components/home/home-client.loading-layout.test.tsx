import { render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Providers } from '@/app/providers';
import { HOME_LAYOUT_INIT_SCRIPT } from '@/lib/home-layout-init-script';
import { V1_USER_ID_KEY } from '@/lib/session-storage';
import { TEAMS_MY_TEAMS_ATTRIBUTE, TEAMS_MY_TEAMS_INIT_SCRIPT, TEAMS_MY_TEAMS_MEMORY_KEY } from '@/lib/teams-my-teams-hint';
import { HomePageClient } from './home-client';

// 날짜별 목록은 자기 테스트(home-match-feed)에서 본다 — 여기서는 홈의 나머지 블록만 확인한다.
vi.mock('@/components/home/home-match-feed', () => ({ HomeMatchFeed: () => null }));
vi.mock('next/navigation', () => ({
  usePathname: () => '/home',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock('@/lib/analytics', () => ({ trackEvent: vi.fn(), getGaMeasurementId: () => undefined }));

const state = vi.hoisted(() => ({
  home: undefined as unknown,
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

// 뜰지 정하는 규칙은 이 훅의 테스트가 지킨다.
vi.mock('./use-record-consent-nudge', () => ({ useRecordConsentNudge: () => ({ nudge: undefined, pending: false }) }));

const memberHome = () => ({
  viewer: { authenticated: true, onboardingStatus: 'pending', displayName: '테스터' },
  teamActivity: { hasTeam: true, nextGame: null, pendingInvitations: null, pendingJoinRequests: null },
});

const tree = () => (
  <Providers>
    <HomePageClient />
  </Providers>
);

beforeEach(() => {
  window.localStorage.clear();
  for (const name of [TEAMS_MY_TEAMS_ATTRIBUTE, 'data-v1-session']) document.documentElement.removeAttribute(name);
  state.home = undefined;
  state.chatRooms = [];
});

afterEach(() => {
  document.body.innerHTML = '';
});

describe('홈 — 세션 힌트', () => {
  it('홈 응답을 기다리지 않고 세션 힌트만으로 채팅방 조회가 출발하고, 만료 쿠키의 401 은 예상한 답으로 둔다(W7)', async () => {
    window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');
    const { rerender } = render(tree());

    await waitFor(() => expect(state.chatRooms.at(-1)).toEqual({ enabled: true, expectUnauthenticated: true }));
    expect(state.home).toBeUndefined();

    // 홈이 로그인을 확인한 뒤의 401 은 진짜 이상이라 다시 보고 대상이다.
    state.home = memberHome();
    rerender(tree());
    await waitFor(() => expect(state.chatRooms.at(-1)).toEqual({ enabled: true, expectUnauthenticated: false }));
  });

  it('대조군 — 손님은 채팅방을 조회하지 않는다', async () => {
    new Function(HOME_LAYOUT_INIT_SCRIPT)();
    render(tree());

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
