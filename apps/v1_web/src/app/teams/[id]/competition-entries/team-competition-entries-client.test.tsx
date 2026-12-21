/**
 * 참가 선수 관리 화면(팀 관리 시트 "경기" 묶음) — 신청한 대회·리그 목록, 빈 목록, 조회 실패·권한 없음.
 * 줄 모양·명단 문구 규칙은 components/teams/team-competition-entries-section.test.tsx 가 본다.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { v1TeamCompetitionEntriesFixture } from '@/test/msw/fixtures';
import { TeamCompetitionEntriesClient } from './team-competition-entries-client';

vi.mock('next/navigation', () => ({
  usePathname: () => '/teams/team-1/competition-entries',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));

const api = 'http://localhost/api/v1';
let entriesStatus = 200;
let entriesBody: unknown = v1TeamCompetitionEntriesFixture;

const server = setupServer(
  http.get(`${api}/teams/team-1/competition-entries`, () =>
    entriesStatus === 200
      ? HttpResponse.json({ status: 'success', data: entriesBody })
      : HttpResponse.json({ status: 'error', statusCode: entriesStatus, code: 'X', message: '서버 응답' }, { status: entriesStatus }),
  ),
  http.get(`${api}/teams/team-1`, () => HttpResponse.json({ status: 'success', data: { teamId: 'team-1', name: '성수 풋살 크루' } })),
  http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })),
);

beforeAll(() => server.listen({ onUnhandledRequest: 'bypass' }));
afterAll(() => server.close());
beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_API_URL', api);
  entriesStatus = 200;
  entriesBody = v1TeamCompetitionEntriesFixture;
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
  vi.unstubAllEnvs();
});

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <TeamCompetitionEntriesClient teamId="team-1" />
    </QueryClientProvider>,
  );
}

describe('참가 선수 관리 화면', () => {
  it('신청한 대회·리그가 줄로 나오고, 줄 오른쪽 버튼이 그 신청의 참가 명단으로 간다', async () => {
    renderPage();
    expect(await screen.findByText('가을 정규 리그')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: '성수 풋살 크루 · 참가 선수 관리' })).toBeInTheDocument();
    const manage = screen.getByRole('link', { name: '가을 정규 리그 참가 선수 관리' });
    expect(manage).toHaveAttribute('href', '/tournaments/league-1/registrations/registration-league-1/roster');
    // 제출 마감이 지난 신청은 고칠 수 없어 [참가 선수 보기]다.
    expect(screen.getAllByRole('link', { name: /참가 선수 보기$/ }).length).toBeGreaterThan(0);
    expect(screen.getByText(/진행·예정 \d+개/)).toBeInTheDocument();
  });

  it('신청한 대회·리그가 없으면 이유와 다음 행동을 안내한다', async () => {
    entriesBody = { teamId: 'team-1', viewerCanManageRoster: true, items: [] };
    renderPage();
    expect(await screen.findByText('신청한 대회·리그가 없어요')).toBeInTheDocument();
    expect(screen.getByText(/참가 신청하면 여기서 참가 선수 명단을 관리할 수 있어요/)).toBeInTheDocument();
  });

  it('조회에 실패하면 다시 불러오기를 보이고, 누르면 다시 요청한다', async () => {
    entriesStatus = 503;
    const user = userEvent.setup();
    renderPage();
    expect(await screen.findByText('참가 중인 대회·리그를 불러오지 못했어요')).toBeInTheDocument();
    entriesStatus = 200;
    await user.click(screen.getByRole('button', { name: /다시/ }));
    expect(await screen.findByText('가을 정규 리그')).toBeInTheDocument();
  });

  it('팀원이 아니면 다시 시도 없이 안내만 보인다', async () => {
    entriesStatus = 403;
    renderPage();
    expect(await screen.findByText('팀원만 볼 수 있어요')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /다시/ })).toBeNull();
  });
});
