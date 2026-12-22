import { render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MyTeamsPageClient } from './my-teams-page-client';

const mocks = vi.hoisted(() => ({
  useV1Profile: vi.fn(),
  usePublicUserRecordsOverview: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/my/teams',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/hooks/use-v1-api', () => ({
  useV1MyTeams: () => ({
    data: { items: [{ teamId: 'team-1', name: '성수 풋살', sport: { name: '풋살' }, role: 'member', memberCount: 8 }] },
    isPending: false,
    isError: false,
    refetch: vi.fn(),
  }),
  useV1Profile: mocks.useV1Profile,
}));
vi.mock('@/components/public-game-records/use-public-game-records', () => ({
  usePublicUserRecordsOverview: mocks.usePublicUserRecordsOverview,
}));
vi.mock('./my-dissolved-teams-section', () => ({ MyDissolvedTeamsSection: () => null }));

const skeleton = (container: HTMLElement) => container.querySelector('.tm-my-team-record-skeleton');

describe('MyTeamsPageClient — 「내 기록」 줄 자리', () => {
  beforeEach(() => {
    // 사용자 ID 를 모르면 기록 조회는 꺼진 채 pending 이다.
    mocks.usePublicUserRecordsOverview.mockReturnValue({ data: undefined, isPending: true, isError: false });
  });

  it('팀 목록이 먼저 오고 프로필을 기다리는 동안 줄 자리를 잡는다', () => {
    mocks.useV1Profile.mockReturnValue({ data: undefined, isPending: true, isError: false });

    const { container } = render(<MyTeamsPageClient />);

    expect(skeleton(container)).not.toBeNull();
  });

  it.each([
    ['프로필 조회 실패', { data: undefined, isPending: false, isError: true }],
    ['사용자 없음', { data: null, isPending: false, isError: false }],
  ])('%s 이면 자리를 남기지 않는다', (_label, profile) => {
    mocks.useV1Profile.mockReturnValue(profile);

    const { container } = render(<MyTeamsPageClient />);

    expect(skeleton(container)).toBeNull();
  });
});
