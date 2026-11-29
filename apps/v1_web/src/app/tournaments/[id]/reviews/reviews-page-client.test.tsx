import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useShellOverrideForRoute } from '@/components/v1-ui/shell-override';
import { TournamentReviewsPageClient } from './reviews-page-client';

const tournamentState = vi.hoisted(() => ({ data: undefined as unknown }));
vi.mock('next/navigation', () => ({
  usePathname: () => '/tournaments/t1/reviews',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

const idle = { isLoading: false, isFetching: false, isError: false, error: null, refetch: vi.fn() };
vi.mock('@/hooks/use-v1-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-v1-api')>()),
  useV1Tournament: () => ({ ...idle, data: tournamentState.data }),
  useV1Reviews: () => ({ ...idle, data: undefined }),
  useV1TournamentReviews: () => ({ ...idle, data: { items: [], total: 0, page: 1, pageSize: 10 } }),
}));

function ShellBackProbe() {
  const { backHref } = useShellOverrideForRoute('/tournaments/t1/reviews');
  return <output data-testid="shell-back">{backHref ?? ''}</output>;
}

function renderReviews() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <TournamentReviewsPageClient tournamentId="t1" />
      <ShellBackProbe />
    </QueryClientProvider>,
  );
}

describe('TournamentReviewsPageClient — 상단 뒤로가기(MD-QA #34)', () => {
  beforeEach(() => {
    tournamentState.data = undefined;
  });

  it('셸 뒤로가기를 덮어쓰지 않는다(들어온 화면과 표의 기본값이 그대로 쓰인다)', () => {
    renderReviews();
    expect(screen.getByTestId('shell-back')).toBeEmptyDOMElement();
  });
});

describe('TournamentReviewsPageClient — 리그 문구(MD-QA #92)', () => {
  it('리그(kind=regular_league)면 안내·빈 상태 문구가 리그 기준이다', () => {
    tournamentState.data = { id: 't1', title: '가을 리그', status: 'in_progress', kind: 'regular_league', fixtures: [], groups: [] };
    renderReviews();
    expect(screen.getByText('이 리그에 참가한 팀의 팀장·매니저가 남긴 후기예요.')).toBeInTheDocument();
    expect(screen.getByText('리그 참가팀의 후기가 등록되면 여기에서 볼 수 있어요.')).toBeInTheDocument();
  });

  it('대회는 기존처럼 대회 문구를 쓴다', () => {
    tournamentState.data = { id: 't1', title: '가을 대회', status: 'in_progress', kind: 'regular_tournament', fixtures: [], groups: [] };
    renderReviews();
    expect(screen.getByText('이 대회에 참가한 팀의 팀장·매니저가 남긴 후기예요.')).toBeInTheDocument();
  });
});
