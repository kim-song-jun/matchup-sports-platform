/**
 * 대회·리그 관리 화면(팀 관리 시트 "경기" 묶음) — 신청한 대회·리그 목록, 맨 위 결장 기간 줄, 빈 목록, 조회 실패·권한 없음.
 * 줄 모양·명단 문구 규칙은 components/teams/team-competition-entries-section.test.tsx 가 본다.
 * 대회 화면(탭)은 [registrationId]/team-competition-entry-client.test.tsx 가 본다.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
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
let matrixStatus = 200;

/** 결장 중인 선수 한 명이 있는 표 — 결장 기간 줄의 숫자를 본다. */
const matrixBody = {
  teamId: 'team-1',
  viewerRole: 'TEAM_MANAGER',
  games: [{ gameId: 'g1', competitionId: 'league-1' }],
  players: [
    { userId: 'u1', displayName: '김민재', accountLinked: true, cells: [{ gameId: 'g1', status: 'UNAVAILABLE' }] },
    { userId: 'u2', displayName: '박지성', accountLinked: true, cells: [{ gameId: 'g1', status: 'PARTICIPATING' }] },
  ],
};

const server = setupServer(
  http.get(`${api}/teams/team-1/competition-entries`, () =>
    entriesStatus === 200
      ? HttpResponse.json({ status: 'success', data: entriesBody })
      : HttpResponse.json({ status: 'error', statusCode: entriesStatus, code: 'X', message: '서버 응답' }, { status: entriesStatus }),
  ),
  http.get(`${api}/teams/team-1/game-rosters`, () =>
    matrixStatus === 200
      ? HttpResponse.json({ status: 'success', data: matrixBody })
      : HttpResponse.json({ status: 'error', statusCode: matrixStatus, code: 'X', message: '서버 응답' }, { status: matrixStatus }),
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
  matrixStatus = 200;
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

describe('대회·리그 관리 화면', () => {
  it('신청한 대회·리그가 줄로 나오고, 줄을 누르면 그 신청의 대회 화면으로 간다', async () => {
    renderPage();
    expect(await screen.findByText('가을 정규 리그')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: '성수 풋살 크루 · 대회·리그 관리' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /가을 정규 리그/ })).toHaveAttribute('href', '/teams/team-1/competition-entries/registration-league-1');
    expect(screen.getByRole('link', { name: /성수 풋살컵/ })).toHaveAttribute('href', '/teams/team-1/competition-entries/registration-1');
    expect(screen.getByText(/선수 10명/)).toBeInTheDocument();
    expect(screen.getByText(/진행·예정 \d+개/)).toBeInTheDocument();
    // 줄마다 따로 있던 [참가 선수 관리/보기] 버튼은 없다 — 대회 화면이 맡는다.
    expect(screen.queryByRole('link', { name: /참가 선수 (관리|보기)$/ })).toBeNull();
  });

  it('팀장·매니저에게는 맨 위에 결장 기간 줄이 있고, 결장 중인 선수 수를 보여 준다', async () => {
    renderPage();
    const row = await screen.findByRole('link', { name: /^결장 기간/ });
    expect(row).toHaveAttribute('href', '/teams/team-1/game-rosters');
    expect(await within(row).findByText('결장 중인 선수 1명 · 팀 전체 적용')).toBeInTheDocument();
  });

  it('결장 표를 못 받아도 결장 기간 줄은 남고 숫자만 빠진다', async () => {
    matrixStatus = 503;
    renderPage();
    const row = await screen.findByRole('link', { name: /^결장 기간/ });
    expect(within(row).getByText('선수별 결장 기간 · 팀 전체 적용')).toBeInTheDocument();
  });

  it('고칠 권한이 없는 팀원에게는 결장 기간 줄이 없다', async () => {
    entriesBody = { ...v1TeamCompetitionEntriesFixture, viewerCanManageRoster: false };
    renderPage();
    expect(await screen.findByText('가을 정규 리그')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /^결장 기간/ })).toBeNull();
  });

  it('신청한 대회·리그가 없으면 이유와 다음 행동을 안내한다', async () => {
    entriesBody = { teamId: 'team-1', viewerCanManageRoster: true, items: [] };
    renderPage();
    expect(await screen.findByText('신청한 대회·리그가 없어요')).toBeInTheDocument();
    expect(screen.getByText(/참가 신청하면 여기서 참가 명단과 경기별 출전을 관리할 수 있어요/)).toBeInTheDocument();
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
