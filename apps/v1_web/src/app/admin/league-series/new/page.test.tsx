import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Providers } from '@/app/providers';
import { useV1MasterRegions, useV1MasterSports } from '@/hooks/use-v1-api';
import { useV1CreateLeagueSeries } from '@/hooks/admin/use-v1-admin-leagues';
import AdminLeagueSeriesNewPage from './page';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/admin/league-series/new',
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock('@/components/auth/pending-social-signup-gate', () => ({
  PendingSocialSignupGate: ({ children }: { children: React.ReactNode }) => children,
}));

vi.mock('@/hooks/use-v1-api', () => ({
  useV1MasterRegions: vi.fn(),
  useV1MasterSports: vi.fn(),
}));
vi.mock('@/hooks/admin/use-v1-admin-console', () => ({
  useV1AdminMe: () => ({ data: { capabilities: ['status:write'] } }),
}));
vi.mock('@/hooks/admin/use-v1-admin-leagues', () => ({
  useV1CreateLeagueSeries: vi.fn(),
}));
vi.mock('@/hooks/use-v1-app-shell', () => ({
  useV1ActivePopup: vi.fn(() => ({ data: undefined, isPending: false })),
  // GlobalPopup in Providers also asks whether the privacy policy change notice is due.
  useV1AuthMe: vi.fn(() => ({ data: undefined })),
  useV1PrivacyNotice: vi.fn(() => ({ data: undefined })),
  useV1Settings: vi.fn(() => ({ data: undefined, isError: false, refetch: vi.fn() })),
  useV1UpdateSettings: vi.fn(() => ({ mutate: vi.fn(), isPending: false })),
}));

describe('AdminLeagueSeriesNewPage', () => {
  it('제목 아래 설명과 티어 수·승강 규칙 도움말은 결과 한 줄만 말한다', () => {
    vi.mocked(useV1MasterSports, { partial: true }).mockReturnValue({ data: [{ id: 'sport-futsal', name: '풋살', levels: [] }] } as never);
    vi.mocked(useV1MasterRegions, { partial: true }).mockReturnValue({ data: [{ id: 'region-1', name: '서울', parentId: null }] } as never);
    vi.mocked(useV1CreateLeagueSeries, { partial: true }).mockReturnValue({ mutate: vi.fn(), isPending: false } as never);

    render(<Providers><AdminLeagueSeriesNewPage /></Providers>);

    expect(screen.getByRole('heading', { name: '리그 체계 만들기' })).toBeInTheDocument();
    expect(screen.getByText('시즌이 끝나면 순위대로 승격·강등을 계산해요.')).toBeInTheDocument();
    expect(screen.getByText('티어가 많을수록 리그당 팀이 줄어요.')).toBeInTheDocument();
    expect(screen.getByText('계산 결과는 확정 전에 고칠 수 있어요.')).toBeInTheDocument();
    expect(screen.queryByText(/계산해 드려요/)).not.toBeInTheDocument();
    expect(screen.queryByText(/티어를 쪼갤수록/)).not.toBeInTheDocument();
  });
});
