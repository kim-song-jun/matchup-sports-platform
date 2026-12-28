import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Providers } from '@/app/providers';
import { HomePageClient } from './home-client';

// 이 파일이 지키는 것은 하나다 — **추천 대회 슬롯이 서버 렌더에서도 자리를 잡는가**.
//
// alpha 실측(390px · 느린 4G · CPU 4배): /home 의 CLS 가 0.5489("나쁨" 기준의 2.2배)였고,
// 그중 0.319 가 이 슬롯이 하이드레이션 시점(10초)에 통째로 나타나며 아래를 민 것이었다.
// 원인은 조건식이 `tournaments.isLoading` 을 봤다는 것이다 — React Query 에서
// `isLoading = isPending && isFetching` 이라, 쿼리가 돌지 않는 서버 렌더에서는 false 다.
// 즉 조건식이 **"아직 모름"을 "없음"으로** 읽고 섹션을 통째로 뺐다.
//
// 그래서 아래 테스트는 `isPending: true` + `isLoading: false` 라는 **서버 렌더 그대로의
// 상태**를 만들어 둔다. 이 조합에서만 두 플래그가 갈리므로, 누군가 `isPending` 을
// `isLoading` 으로 되돌리면 여기서만 잡힌다.

// 날짜별 목록은 자기 테스트(home-match-feed)에서 본다 — 여기서는 홈의 나머지 블록만 확인한다.
vi.mock('@/components/home/home-match-feed', () => ({ HomeMatchFeed: () => null }));
vi.mock('next/navigation', () => ({
  usePathname: () => '/home',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock('@/lib/analytics', () => ({
  trackEvent: vi.fn(),
  getGaMeasurementId: () => undefined,
}));

const authMe = {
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

// `useV1AllTournaments` 가 돌려주는 것 중 홈이 실제로 읽는 필드만 추린 모양.
// `data` 를 optional 로 두지 않으면 첫 반환값(undefined)에서 타입이 굳어, 나중에
// 빈 배열을 돌려주는 테스트가 tsc 에서 막힌다.
type TournamentsResult = {
  data?: unknown[];
  isPending: boolean;
  isLoading: boolean;
  isError: boolean;
  refetch: () => void;
};

// 서버 렌더 그대로: 데이터 없음 + isPending true + isLoading **false**.
// 홈 응답이 아직 안 온 상태를 만들 수 있게 스위치로 둔다. data 가 없으면 모델이
// `statsLoading: true` 로 떨어지고, 그때 추천 매치 슬롯이 자리를 예약해야 한다.
const HOME_DATA = { viewer: { authenticated: true, onboardingStatus: 'completed', displayName: '테스터' } };
const homeMock = vi.fn<() => { data?: unknown; isError: boolean; refetch: () => void }>(() => ({
  data: HOME_DATA,
  isError: false,
  refetch: vi.fn(),
}));

const SETTLED_LIST = vi.hoisted(() => ({ data: { items: [] }, isPending: false, isLoading: false, isError: false }));

const tournamentsMock = vi.fn<() => TournamentsResult>(() => ({
  data: undefined,
  isPending: true,
  isLoading: false,
  isError: false,
  refetch: vi.fn(),
}));

vi.mock('@/hooks/use-v1-api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/hooks/use-v1-api')>();
  return {
    ...actual,
    useV1Home: () => homeMock(),
    useV1ChatRooms: () => ({ data: { items: [] }, isPending: false, isError: false }),
    useV1PendingTournamentReviews: () => ({ data: undefined }),
    useV1AllTournaments: () => tournamentsMock(),
    // 리그·팀매치 조회도 "아직 모름"(isPending)이면 섹션이 남는다 — 추천이 없는 날을 재현하려면 둘 다 끝나 있어야 한다.
    useV1Tournaments: () => SETTLED_LIST,
    useV1TeamMatches: () => SETTLED_LIST,
    // 옆 "진행 중인 정규 리그" 칸 — 끝나지 않은 채 두면 그 칸의 aria-busy 가 아래 단언에 걸린다.
    useV1LeagueMatches: () => SETTLED_LIST,
  };
});
vi.mock('@/hooks/use-v1-app-shell', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/hooks/use-v1-app-shell')>();
  return {
    ...actual,
    useV1AuthMe: () => authMe,
  };
});

vi.mock('@/hooks/use-v1-push-registration', () => ({
  useV1PushRegistration: () => ({
    subscribe: vi.fn(),
    unsubscribe: vi.fn(),
    permission: 'default',
    isSubscribed: false,
    isSubscriptionKnown: true,
  }),
}));

// 홈은 완성된 모양을 이 기기에 기억한다 — 앞 테스트의 기억이 다음 테스트의 첫 화면을 바꾸지 않게 지운다.
beforeEach(() => {
  window.localStorage.clear();
  document.documentElement.removeAttribute('data-home-match');
});

function renderHome() {
  return render(
    <Providers>
      <HomePageClient />
    </Providers>,
  );
}

const PENDING = { data: undefined, isPending: true, isLoading: false, isError: false, refetch: vi.fn() };

describe('홈 추천 대회 슬롯 — 데이터가 아직 없을 때도 자리를 잡는다', () => {
  // mockReturnValue 는 영구적이라 다음 테스트까지 끌고 간다 — 매번 서버 렌더 상태로 되돌린다.
  afterEach(() => {
    tournamentsMock.mockReturnValue(PENDING);
    homeMock.mockReturnValue({ data: HOME_DATA, isError: false, refetch: vi.fn() });
  });

  it('isPending 이면(= 서버 렌더처럼 isLoading 이 false 여도) 슬롯이 렌더된다', () => {
    const { container } = renderHome();

    // 섹션이 통째로 빠지지 않았다는 것 — 이것이 0.319 를 만들던 결함이다.
    expect(screen.getByText('오늘의 추천')).toBeInTheDocument();
    expect(container.querySelector('.tm-home-featured-carousel')).toBeInTheDocument();
    expect(container.querySelector('.tm-featured-skeleton')).toBeInTheDocument();
  });

  it('스켈레톤이 실제 카드와 같은 뼈대를 쓴다(높이가 어긋나지 않게)', () => {
    const { container } = renderHome();
    const skeleton = container.querySelector('.tm-featured-skeleton');

    // 아래 세 가지가 실제 카드에는 있고 스켈레톤에는 없어서 450px vs 345px 로 갈렸다.
    // 하나라도 빠지면 데이터 도착 순간 그 차이만큼 화면이 다시 밀린다.
    expect(skeleton?.classList.contains('tm-featured-link')).toBe(true);
    expect(skeleton?.querySelector('.tm-featured-content-with-cta')).toBeInTheDocument();
    expect(skeleton?.querySelector('.tm-featured-cta')).toBeInTheDocument();

    // 자리표시 막대·CTA 는 `.tm-skeleton` 이어야 한다. `.tm-review-skeleton` 은 리뷰 카드용
    // 블록이라 `min-height: 92px` 를 갖고 있어 인라인 height 를 조용히 덮어쓴다 — 20px 막대가
    // 92px 이 되어 스켈레톤이 실제 카드보다 188px 커지고, 데이터가 오는 순간 그만큼 밀린다
    // (alpha 실측: 스켈레톤 483px vs 실제 295px). jsdom 에는 레이아웃이 없어 높이로는 못 잡으니
    // 클래스 자체를 계약으로 고정한다.
    expect(skeleton?.querySelectorAll('.tm-review-skeleton')).toHaveLength(0);
    expect(skeleton?.querySelectorAll('.tm-skeleton').length).toBeGreaterThanOrEqual(3);

    // 스켈레톤 자체는 장식이라 숨기고, "로딩 중"은 **바깥 블록**이 알린다.
    // (안쪽에 aria-busy 를 달면 aria-hidden 서브트리라 보조기기에 닿지 않는다)
    expect(skeleton?.getAttribute('aria-hidden')).toBe('true');
    expect(container.querySelector('.tm-home-featured-block')?.getAttribute('aria-busy')).toBe('true');
  });

  it('추천할 대회가 하나도 없으면 슬롯을 접는다(이 안이 감수하기로 한 대가)', () => {
    // mockReturnValueOnce 는 쓰지 않는다 — 훅은 한 번 렌더에 여러 번 불리므로 첫 호출만
    // 바뀌고 나머지는 기본값(isPending)으로 돌아가 테스트가 조용히 무의미해진다.
    tournamentsMock.mockReturnValue({
      data: [],
      isPending: false,
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    });
    const { container } = renderHome();

    // 조건부 단언(`if (block) …`)을 쓰지 않는다 — block 이 null 이면 그냥 통과하는
    // 빈 테스트가 된다. 접히는 것이 이 안의 **의도된 동작**이므로 그대로 못박는다:
    // 슬롯이 사라지고, 따라서 "불러오는 중"이 영원히 남는 일도 없다.
    expect(container.querySelector('.tm-home-featured-block')).toBeNull();
    expect(container.querySelector('[aria-busy="true"]')).toBeNull();
  });
});

describe('추천 매치 슬롯 — 홈 응답이 늦어도 자리를 먼저 잡는다', () => {
  it('홈 데이터가 아직 없으면 캐러셀에 자리표시가 두 칸 생긴다', () => {
    // 추천 매치 카드는 /api/v1/home 응답으로 캐러셀 **0번 자리**에 나타난다. 자리를 미리
    // 잡지 않으면 늦게 끼어들며 이미 자리 잡은 대회 슬롯을 통째로 오른쪽으로 밀어낸다 —
    // alpha 실측에서 남아 있던 CLS 0.1286 이 전부 이것이었다.
    homeMock.mockReturnValue({ data: undefined, isError: false, refetch: vi.fn() });
    const { container } = renderHome();

    const rail = container.querySelector('.tm-home-featured-carousel');
    expect(rail?.querySelectorAll('.tm-featured-skeleton')).toHaveLength(2);
  });

  it('홈 데이터가 도착하고 추천 매치가 없으면 그 칸은 접힌다(감수하기로 한 대가)', () => {
    homeMock.mockReturnValue({ data: HOME_DATA, isError: false, refetch: vi.fn() });
    const { container } = renderHome();

    const rail = container.querySelector('.tm-home-featured-carousel');
    expect(rail?.querySelectorAll('.tm-featured-skeleton')).toHaveLength(1);
  });
});

describe('섹션 자체가 사라지는 경로 — 로컬 캐시 복원 + 홈 응답 지연', () => {
  it('대회가 캐시로 이미 도착(홍보 0건)하고 홈만 늦어도 섹션은 남아 있다', () => {
    // 이게 빠지면 슬롯 안에서 자리를 잡아 봐야 소용없다 — hasFeaturedContent 가 false 라
    // 섹션이 통째로 사라졌다가, 홈 응답이 도착하며 다시 삽입되면서 그대로 이동이 된다.
    // 이 조합(대회 resolved + 홍보 0건 + 홈 pending)에서만 갈리므로 여기서만 잡힌다.
    tournamentsMock.mockReturnValue({ data: [], isPending: false, isLoading: false, isError: false, refetch: vi.fn() });
    homeMock.mockReturnValue({ data: undefined, isError: false, refetch: vi.fn() });
    const { container } = renderHome();

    expect(container.querySelector('.tm-home-featured-block')).toBeInTheDocument();
    expect(container.querySelector('.tm-featured-skeleton')).toBeInTheDocument();
  });
});

// ─── 추천 카드 미디어 밴드 (2026-09-07) ───────────────────────────────────────
//
// alpha 데스크톱 1440 실측에서 같은 행의 두 추천 카드가 미디어 밴드 308px vs 152px 로
// 벌어져 있었다. 사진 없는 카드의 카피를 밴드 **안**에 두는 바람에 밴드가 내용만큼
// 자란 것이다(사진 카드는 흰 글씨 오버레이라 밴드가 안 자란다).
//
// 그래서 계약은 하나다 — **사진이 없으면 카피는 밴드 밖에 있다.** 밴드는 비율만
// 차지하고 그래픽만 담는다. 누군가 카피를 다시 밴드 안으로 넣으면 여기서 잡힌다.

const MATCH_WITHOUT_PHOTO = {
  id: 'match-1',
  title: '토요일 저녁 풋살',
  sportName: '풋살',
  placeName: '성수 풋살장',
  startsAt: '2026-09-12T10:00:00.000Z',
  capacityText: '4/10',
};

function renderWithFeatured(imageUrl: string | null) {
  homeMock.mockReturnValue({
    data: { ...HOME_DATA, recommendedMatches: [{ ...MATCH_WITHOUT_PHOTO, imageUrl }] },
    isError: false,
    refetch: vi.fn(),
  });
  return renderHome();
}

describe('추천 카드 미디어 밴드', () => {
  it('사진이 없으면 카피가 밴드 밖에 있다 — 밴드에는 그래픽만 남는다', () => {
    const { container } = renderWithFeatured(null);

    const media = container.querySelector('.tm-featured-media');
    const copy = container.querySelector('.tm-featured-stack-copy');
    expect(media).not.toBeNull();
    expect(copy).not.toBeNull();

    // 핵심 단언. 밴드가 카피를 품으면 내용만큼 자라 같은 행의 사진 카드와 높이가 벌어진다.
    expect(media?.contains(copy)).toBe(false);
    expect(media?.querySelector('.tm-match-sport-illustration')).not.toBeNull();
    expect(copy?.querySelector('.tm-featured-headline')?.textContent).toBe('토요일 저녁 풋살');
  });

  it('사진이 있으면 카피는 밴드 안 오버레이에 남는다 — 밴드 밖 카피를 만들지 않는다', () => {
    const { container } = renderWithFeatured('/uploads/real.webp');

    const media = container.querySelector('.tm-featured-media');
    expect(media?.querySelector('.tm-featured-overlay .tm-featured-headline')).not.toBeNull();
    expect(container.querySelector('.tm-featured-stack-copy')).toBeNull();
    expect(container.querySelector('.tm-match-sport-illustration')).toBeNull();
  });
});

/**
 * 카드 CTA 위계 (2026-09-07 alpha 실측 · 사용자 확정).
 *
 * 홈 한 페이지에 solid 파란 버튼이 **5개**였다 —
 * `경기 후기 211건 쓰기` / `승인제 신청` / `참가 신청하기` ×3.
 * 추천 매치·추천 대회가 여러 장이라 카드마다 solid 를 두면 primary 가 겹겹이 쌓인다.
 *
 * 그래서 **카드 CTA 는 secondary(outline)** 로 두고, solid 는 화면 최상위 행동
 * (알림 받기·인증하기 같은 nudge) 에만 남긴다. 카드 전체가 이미 상세로 가는 링크라
 * 이 버튼은 행동의 반복이기도 하다.
 */
describe('추천 카드 CTA 위계', () => {
  function renderFeatured(imageUrl: string | null) {
    // 대회 슬롯을 **명시적으로** 접힌 상태로 둔다. 이걸 빼면 이 describe 는 앞선
    // '섹션 자체가 사라지는 경로' 가 남긴 mockReturnValue 에 얹혀 통과한다 —
    // 그 describe 에는 afterEach 초기화가 없어 값이 끝까지 끌려온다. 앞 블록을
    // 손대는 순간 여기가 무너지는데, 그때 뜨는 실패는 CTA 회귀가 아니라
    // 스켈레톤(.tm-featured-cta.tm-skeleton) 이 섞여 든 것이다(실측 확인).
    tournamentsMock.mockReturnValue({
      data: [],
      isPending: false,
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    });
    homeMock.mockReturnValue({
      data: { ...HOME_DATA, recommendedMatches: [{ ...MATCH_WITHOUT_PHOTO, imageUrl }] },
      isError: false,
      refetch: vi.fn(),
    });
    return renderHome();
  }

  it('추천 카드의 CTA 는 solid primary 가 아니라 outline 이다', () => {
    const { container } = renderFeatured(null);

    const ctas = [...container.querySelectorAll('.tm-featured-cta:not(.tm-skeleton)')];
    expect(ctas.length).toBeGreaterThan(0);
    ctas.forEach((cta) => {
      expect(cta.classList.contains('tm-btn-outline')).toBe(true);
      expect(cta.classList.contains('tm-btn-primary')).toBe(false);
    });
  });

  it('사진이 있는 카드도 같은 규칙을 쓴다', () => {
    const { container } = renderFeatured('/uploads/real.webp');

    const ctas = [...container.querySelectorAll('.tm-featured-cta:not(.tm-skeleton)')];
    expect(ctas.length).toBeGreaterThan(0);
    ctas.forEach((cta) => expect(cta.classList.contains('tm-btn-primary')).toBe(false));
  });
});
