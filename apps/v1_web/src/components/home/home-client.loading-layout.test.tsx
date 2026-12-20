import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Providers } from '@/app/providers';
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
  chatRoomsEnabled: [] as boolean[],
}));

vi.mock('@/hooks/use-v1-api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/hooks/use-v1-api')>();
  return {
    ...actual,
    useV1Home: () => ({ data: state.home, isError: false, refetch: vi.fn() }),
    useV1ChatRooms: (options?: { enabled?: boolean }) => {
      state.chatRoomsEnabled.push(options?.enabled ?? true);
      return { data: undefined, isPending: true, isError: false, refetch: vi.fn() };
    },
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
    useV1PendingTournamentReviews: () => ({ data: state.tournamentReviews, isPending: state.tournamentReviews === undefined }),
    useV1Reviews: () => ({ data: state.reviews, isPending: state.reviews === undefined }),
  };
});

const memberHome = (withNextGame: boolean) => ({
  viewer: { authenticated: true, onboardingStatus: 'pending', displayName: '테스터' },
  teamActivity: { hasTeam: true, nextGame: withNextGame ? nextGame : null, pendingInvitations: null, pendingJoinRequests: null },
});

function renderHome() {
  return render(
    <Providers>
      <HomePageClient />
    </Providers>,
  );
}

/** 맨 위부터 화면에 놓인 블록 이름. 뼈대와 완성 화면이 같은 이름을 같은 순서로 가져야 아래가 밀리지 않는다. */
function topBlockOrder(container: HTMLElement) {
  const blocks: Array<[string, Element | null]> = [
    ['next-game', container.querySelector('[data-home-slot="next-game"]') ?? screen.queryByRole('heading', { name: /^vs / })],
    ['pending-reviews', container.querySelector('[data-home-slot="pending-reviews"]') ?? screen.queryByText(/^남은 후기/)],
    ['greeting', container.querySelector('.tm-home-greeting-block')],
    ['chat', container.querySelector('.tm-home-chat-block')],
  ];
  return blocks
    .filter((entry): entry is [string, Element] => entry[1] !== null)
    .sort(([, a], [, b]) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
    .map(([name]) => name);
}

describe('로그인 홈 로딩 뼈대(D6=A)', () => {
  beforeEach(() => {
    window.localStorage.clear();
    state.home = undefined;
    state.reviews = undefined;
    state.tournamentReviews = undefined;
    state.chatRoomsEnabled = [];
  });

  it('세션 힌트가 로그인이면 홈 응답 전 뼈대가 완성 화면과 같은 순서(다음 경기 → 남은 후기 → 인사 → 채팅)로 자리를 잡는다', async () => {
    window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');
    const { container, rerender } = renderHome();

    const loadingOrder = topBlockOrder(container);
    expect(loadingOrder).toEqual(['next-game', 'pending-reviews', 'greeting', 'chat']);
    expect(container.querySelector('[data-home-slot="next-game"]')).not.toBeNull();

    state.home = memberHome(true);
    state.reviews = { items: [{ remainingCount: 2 }] };
    state.tournamentReviews = [{ tournamentId: 't-1', tournamentTitle: '겨울 컵' }];
    rerender(
      <Providers>
        <HomePageClient />
      </Providers>,
    );

    await screen.findByRole('heading', { name: 'vs 합정 유나이티드' });
    expect(container.querySelector('[data-home-slot]')).toBeNull();
    expect(topBlockOrder(container)).toEqual(loadingOrder);
  });

  it('세션 힌트가 로그인이고 데이터를 기다리는 동안 손님 문구는 한 번도 그려지지 않는다', async () => {
    window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');
    renderHome();

    // 마운트 직후(힌트를 읽기 전)와 읽은 뒤 모두.
    expect(screen.queryByText(GUEST_CHAT_COPY)).not.toBeInTheDocument();
    await waitFor(() => expect(state.chatRoomsEnabled.at(-1)).toBe(true));
    expect(screen.queryByText(GUEST_CHAT_COPY)).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '로그인하기' })).not.toBeInTheDocument();
    expect(screen.queryByText('안녕하세요')).not.toBeInTheDocument();
    expect(screen.getByText('채팅방을 불러오고 있어요')).toBeInTheDocument();
  });

  it('홈 응답을 기다리지 않고 세션 힌트만으로 채팅방 조회가 출발한다(W7)', async () => {
    window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');
    renderHome();

    await waitFor(() => expect(state.chatRoomsEnabled.at(-1)).toBe(true));
    expect(state.home).toBeUndefined();
  });

  it('대조군 — 세션 힌트가 없는 손님은 지금의 손님 홈을 그대로 보고 채팅방을 조회하지 않는다', async () => {
    const { container } = renderHome();

    expect(await screen.findByText(GUEST_CHAT_COPY)).toBeInTheDocument();
    expect(container.querySelector('[data-home-slot]')).toBeNull();
    expect(screen.getByText('안녕하세요')).toBeInTheDocument();
    expect(state.chatRoomsEnabled.at(-1)).toBe(false);
  });

  it('지난 방문에 다음 경기·남은 후기가 없었으면 그 자리를 잡지 않는다 — 데이터가 와도 위로 당겨지지 않는다', async () => {
    window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');
    window.localStorage.setItem(LAYOUT_KEY, JSON.stringify({ nextGame: false, pendingReviews: null }));
    const { container } = renderHome();

    await waitFor(() => expect(container.querySelector('[data-home-slot="next-game"]')).toBeNull());
    expect(container.querySelector('[data-home-slot="pending-reviews"]')).toBeNull();
    expect(topBlockOrder(container)).toEqual(['greeting', 'chat']);
    expect(screen.queryByText(GUEST_CHAT_COPY)).not.toBeInTheDocument();
  });

  it('완성 화면을 본 뒤 그 모양을 기억해 다음 방문의 뼈대가 따른다', async () => {
    window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');
    state.home = memberHome(false);
    state.reviews = { items: [] };
    state.tournamentReviews = [];
    const first = renderHome();

    await waitFor(() => expect(JSON.parse(window.localStorage.getItem(LAYOUT_KEY) ?? 'null')).toEqual({ nextGame: false, pendingReviews: null }));
    first.unmount();

    state.home = memberHome(true);
    state.reviews = { items: [{ remainingCount: 1 }] };
    const second = renderHome();
    await second.findByRole('heading', { name: 'vs 합정 유나이티드' });
    await waitFor(() => expect(JSON.parse(window.localStorage.getItem(LAYOUT_KEY) ?? 'null')).toEqual({ nextGame: true, pendingReviews: 'single' }));
  });
});
