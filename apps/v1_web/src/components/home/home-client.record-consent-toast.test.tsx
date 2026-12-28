import { act, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Providers } from '@/app/providers';
import { HomePageClient } from './home-client';

// 날짜별 목록은 자기 테스트(home-match-feed)에서 본다 — 여기서는 홈의 나머지 블록만 확인한다.
vi.mock('@/components/home/home-match-feed', () => ({ HomeMatchFeed: () => null }));
const nudge = vi.hoisted(() => ({
  onGranted: undefined as (() => void) | undefined,
  onDeclined: undefined as (() => void) | undefined,
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/home',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/lib/analytics', () => ({ trackEvent: vi.fn(), getGaMeasurementId: () => undefined }));
// The hook owns the save; this test owns what the home screen does once the hook reports it.
vi.mock('./use-record-consent-nudge', () => ({
  useRecordConsentNudge: (options: { onGranted?: () => void; onDeclined?: () => void }) => {
    nudge.onGranted = options.onGranted;
    nudge.onDeclined = options.onDeclined;
    return { nudge: undefined, pending: false };
  },
}));
vi.mock('@/hooks/use-v1-api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/hooks/use-v1-api')>();
  return {
    ...actual,
    useV1Home: () => ({
      data: { viewer: { authenticated: true, onboardingStatus: 'completed', displayName: '테스터' } },
      isError: false,
      refetch: vi.fn(),
    }),
    useV1ChatRooms: () => ({ data: { items: [] }, isPending: false, isError: false }),
    useV1PendingTournamentReviews: () => ({ data: undefined }),
  };
});
vi.mock('@/hooks/use-v1-app-shell', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/hooks/use-v1-app-shell')>();
  return {
    ...actual,
    useV1AuthMe: () => ({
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
    }),
  };
});

describe('HomePageClient 경기 기록 공개 확인 안내', () => {
  it('공개가 저장되면 배너가 사라진 자리에서 되돌리는 길과 함께 알려 준다', async () => {
    render(
      <Providers>
        <HomePageClient />
      </Providers>,
    );
    await waitFor(() => expect(nudge.onGranted).toBeDefined());
    expect(screen.queryByText(/공개했어요/)).not.toBeInTheDocument();

    act(() => nudge.onGranted?.());

    expect(screen.getByText('공개했어요 · 설정의 경기 기록 공개에서 언제든 끌 수 있어요')).toBeInTheDocument();
    expect(screen.queryByText(/공개하지 않기로/)).not.toBeInTheDocument();
  });

  it('「공개 안 함」이 저장되면 같은 자리에서 설정에서 바꿀 수 있다고 알려 준다', async () => {
    render(
      <Providers>
        <HomePageClient />
      </Providers>,
    );
    await waitFor(() => expect(nudge.onGranted).toBeDefined());
    expect(screen.queryByText(/공개하지 않기로/)).not.toBeInTheDocument();

    act(() => nudge.onDeclined?.());

    expect(screen.getByText('공개하지 않기로 했어요. 설정에서 바꿀 수 있어요')).toBeInTheDocument();
    expect(screen.queryByText(/공개했어요/)).not.toBeInTheDocument();
  });
});
