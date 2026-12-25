/**
 * 사용자 프로필의 신고 진입 — 모바일은 머리줄(알림 옆), 데스크톱은 제목 줄 오른쪽에 같은 ⋯ 메뉴가 놓인다.
 * 셸이 읽는 override 값을 그대로 꺼내 그려서, 화면이 셸에 실제로 무엇을 게시하는지 본다.
 */
import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useShellOverrideForRoute } from '@/components/v1-ui/shell-override';
import { installMatchMedia } from '@/test/match-media';
import { useV1PublicProfile } from '@/hooks/use-v1-api';
import { useV1AuthMe } from '@/hooks/use-v1-app-shell';
import type { V1PublicProfile } from '@/types/api';
import { PublicProfilePageClient } from './public-profile-client';

vi.mock('next/navigation', () => ({
  usePathname: () => '/users/user-2',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/hooks/use-v1-api', () => ({ useV1PublicProfile: vi.fn() }));
vi.mock('@/hooks/use-v1-app-shell', () => ({
  useV1AuthMe: vi.fn(),
  useV1NotificationUnreadSummary: () => ({ data: undefined }),
}));

const useV1PublicProfileMock = vi.mocked(useV1PublicProfile);
const useV1AuthMeMock = vi.mocked(useV1AuthMe);

const loaded = {
  userId: 'user-2',
  displayName: '성수 FC 스트라이커',
  nickname: '스트라이커',
  profileImageUrl: null,
  bio: null,
  teams: [],
  recentActivity: null,
  reputation: { trustState: 'estimated', mannerScore: null, activityCount: 3, reviewCount: 0, highlight: null },
  playerCard: null,
  activitySummary: null,
} as unknown as V1PublicProfile;

/** 셸이 머리줄·제목 줄에 그릴 값을 대신 그린다. */
function ShellSlots() {
  const override = useShellOverrideForRoute('/users/user-2');
  return (
    <>
      <div data-testid="topbar">{override.topbarActions}</div>
      <div data-testid="desktop-head">{override.desktopHeadAction}</div>
    </>
  );
}

function renderProfile() {
  return render(
    <>
      <PublicProfilePageClient userId="user-2" />
      <ShellSlots />
    </>,
  );
}

let media: ReturnType<typeof installMatchMedia>;
beforeEach(() => {
  media = installMatchMedia(390);
  useV1PublicProfileMock.mockReturnValue({ isLoading: false, isError: false, data: loaded } as never);
  useV1AuthMeMock.mockReturnValue({ data: { user: { id: 'me' } } } as never);
});
afterEach(() => media.restore());

describe('사용자 프로필 신고 진입', () => {
  it('머리줄에는 알림과 ⋯ 신고 메뉴가 함께 있다 — 머리줄을 넘기면 기본 알림이 사라지기 때문이다', () => {
    renderProfile();

    const topbar = screen.getByTestId('topbar');
    expect(within(topbar).getByRole('link', { name: /알림/ })).toHaveAttribute('href', '/notifications');
    fireEvent.click(within(topbar).getByRole('button', { name: '더보기' }));
    expect(screen.getByRole('menuitem', { name: '이 사용자 신고하기' })).toHaveAttribute(
      'href',
      '/my/inquiries/new?category=report&relatedType=user&relatedId=user-2',
    );
  });

  it('데스크톱 제목 줄 오른쪽에도 같은 신고 메뉴가 붙는다', () => {
    renderProfile();

    expect(within(screen.getByTestId('desktop-head')).getByRole('button', { name: '더보기' })).toBeInTheDocument();
  });

  it('내 프로필에는 신고 메뉴가 없고 알림은 그대로 남는다', () => {
    useV1AuthMeMock.mockReturnValue({ data: { user: { id: 'user-2' } } } as never);
    renderProfile();

    expect(screen.queryByRole('button', { name: '더보기' })).not.toBeInTheDocument();
    expect(within(screen.getByTestId('topbar')).getByRole('link', { name: /알림/ })).toBeInTheDocument();
  });

  it('내가 누구인지 확인하는 동안에는 ⋯ 가 없다 — 내 프로필에서 깜빡이지 않게', () => {
    useV1AuthMeMock.mockReturnValue({ data: undefined, isPending: true } as never);
    renderProfile();

    expect(screen.queryByRole('button', { name: '더보기' })).not.toBeInTheDocument();
    expect(within(screen.getByTestId('topbar')).getByRole('link', { name: /알림/ })).toBeInTheDocument();
  });

  it('프로필을 아직 못 불러왔으면 셸에 아무것도 게시하지 않는다', () => {
    useV1PublicProfileMock.mockReturnValue({ isLoading: true, isError: false, data: undefined } as never);
    renderProfile();

    expect(screen.queryByRole('button', { name: '더보기' })).not.toBeInTheDocument();
    expect(screen.getByTestId('topbar')).toBeEmptyDOMElement();
  });
});
