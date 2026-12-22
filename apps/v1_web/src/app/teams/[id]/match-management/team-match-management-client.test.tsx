/**
 * 매치 관리 화면(팀 관리 시트 "경기" 묶음) — 처리할 일 / 예정 / 지난 매치, 줄마다 다음 행동, 권한·빈 목록·조회 실패.
 * 줄을 가르는 규칙은 components/teams/team-match-management.test.ts 가 본다.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { TeamMatchManagementClient } from './team-match-management-client';

vi.mock('next/navigation', () => ({
  usePathname: () => '/teams/team-1/match-management',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));

const api = 'http://localhost/api/v1';
let role = 'manager';
let matchesStatus = 200;
let items: unknown[] = [];
let requests: URL[] = [];

const FUTURE = new Date(Date.now() + 5 * 86_400_000).toISOString();
const FUTURE2 = new Date(Date.now() + 12 * 86_400_000).toISOString();
const PAST = new Date(Date.now() - 6 * 86_400_000).toISOString();
const item = (id: string, overrides: Record<string, unknown> = {}) => ({
  teamMatchId: id, title: `친선 ${id}`, sportName: '풋살', startsAt: FUTURE, status: 'recruiting', relation: 'host_team',
  manageRoute: `/team-matches/${id}`, detailRoute: `/team-matches/${id}`, ...overrides,
});

const server = setupServer(
  http.get(`${api}/me/team-matches`, ({ request }) => {
    requests.push(new URL(request.url));
    return matchesStatus === 200
      ? HttpResponse.json({ status: 'success', data: { items, pageInfo: { nextCursor: null, hasNext: false } } })
      : HttpResponse.json({ status: 'error', statusCode: matchesStatus, code: 'X', message: '서버 응답' }, { status: matchesStatus });
  }),
  http.get(`${api}/teams/team-1/upcoming-games`, () => HttpResponse.json({
    status: 'success',
    data: { items: [{ gameId: 'g1', source: 'TEAM_MATCH', competitionKind: 'FRIENDLY', teamMatchId: 'm-lineup', sideId: 's', title: '친선', opponentName: '상대', scheduledAt: FUTURE, tournamentId: null, tournamentTitle: null, lineupState: 'MISSING', rosterSummary: null, viewerParticipating: false }] },
  })),
  http.get(`${api}/teams/team-1`, () => HttpResponse.json({ status: 'success', data: { teamId: 'team-1', id: 'team-1', name: '성수 풋살 크루', viewer: { role } } })),
  http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })),
);

beforeAll(() => server.listen({ onUnhandledRequest: 'bypass' }));
afterAll(() => server.close());
beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_API_URL', api);
  role = 'manager';
  matchesStatus = 200;
  requests = [];
  items = [
    item('m-recruit'),
    item('m-lineup', { status: 'matched', startsAt: FUTURE }),
    item('m-result', { status: 'matched', startsAt: PAST }),
    item('m-ready', { status: 'matched', startsAt: FUTURE2 }),
    item('m-done1', { status: 'completed', startsAt: PAST }),
    item('m-done2', { status: 'completed', startsAt: new Date(Date.now() - 9 * 86_400_000).toISOString() }),
    item('m-done3', { status: 'completed', startsAt: new Date(Date.now() - 12 * 86_400_000).toISOString() }),
    item('m-done4', { status: 'completed', startsAt: new Date(Date.now() - 15 * 86_400_000).toISOString() }),
  ];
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
      <TeamMatchManagementClient teamId="team-1" />
    </QueryClientProvider>,
  );
}

describe('매치 관리 화면', () => {
  it('처리할 일·예정·지난 매치로 가르고 줄마다 다음 행동 버튼이 하나 있다', async () => {
    renderPage();
    const todo = await screen.findByRole('region', { name: '처리할 일' });
    expect(within(todo).getByText('친선 m-lineup')).toBeInTheDocument();
    expect(within(todo).getByRole('link', { name: '참석 명단' })).toHaveAttribute('href', '/team-matches/m-lineup/lineup');
    expect(within(todo).getByRole('link', { name: '경기 기록' })).toHaveAttribute('href', '/team-matches/m-result/result');

    const upcoming = screen.getByRole('region', { name: '예정' });
    expect(within(upcoming).getByRole('link', { name: '신청 확인' })).toHaveAttribute('href', '/team-matches/m-recruit');
    expect(within(upcoming).getByRole('link', { name: '명단 보기' })).toHaveAttribute('href', '/team-matches/m-ready/lineup');
    expect(screen.getByRole('heading', { level: 1, name: '성수 풋살 크루 · 매치 관리' })).toBeInTheDocument();
  });

  it('팀 경기 목록(명단 상태)을 못 받으면 안내와 다시 시도를 보이고, 명단 상태를 모르는 줄은 명단 확인으로 둔다', async () => {
    server.use(http.get(`${api}/teams/team-1/upcoming-games`, () => HttpResponse.json({ status: 'error', statusCode: 503, code: 'X', message: '서버 응답' }, { status: 503 })));
    renderPage();
    expect(await screen.findByText(/참석 명단 상태를 불러오지 못했어요/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '다시 시도' })).toBeInTheDocument();
    // 명단을 못 받았으니 m-lineup 은 미제출로 올라가지 못하고, 어떤 매치도 '명단 제출'로 보이지 않는다.
    expect(screen.queryByText('명단 제출')).toBeNull();
    expect(screen.queryByRole('region', { name: '처리할 일' })?.textContent ?? '').not.toContain('명단 미제출');
    const upcoming = screen.getByRole('region', { name: '예정' });
    expect(within(upcoming).getAllByText('명단 확인').length).toBeGreaterThan(0);
  });

  it('줄을 누르면 매치 상세로 간다', async () => {
    renderPage();
    const upcoming = await screen.findByRole('region', { name: '예정' });
    expect(within(upcoming).getByRole('link', { name: /친선 m-recruit/ })).toHaveAttribute('href', '/team-matches/m-recruit');
  });

  it('지난 매치는 세 개까지만 보이고 더 보기로 펼친다', async () => {
    const user = userEvent.setup();
    renderPage();
    const past = await screen.findByRole('region', { name: '지난 매치' });
    expect(within(past).getAllByRole('listitem')).toHaveLength(3);
    await user.click(within(past).getByRole('button', { name: '지난 매치 더 보기 (+1)' }));
    expect(within(past).getAllByRole('listitem')).toHaveLength(4);
    expect(within(past).getAllByRole('link', { name: '결과 보기' })[0]).toHaveAttribute('href', '/team-matches/m-done1/result');
  });

  it('이 팀의 친선 매치만 부르고 오래된 매치는 서버가 거르게 한다', async () => {
    renderPage();
    await screen.findByRole('region', { name: '예정' });
    const request = requests[0];
    expect(request.searchParams.get('teamId')).toBe('team-1');
    expect(request.searchParams.get('kind')).toBe('friendly');
    expect(request.searchParams.get('scope')).toBe('all');
    expect(request.searchParams.get('from')).not.toBeNull();
  });

  it('매치가 하나도 없으면 만드는 길을 안내한다', async () => {
    items = [];
    renderPage();
    expect(await screen.findByText('진행 중인 친선 매치가 없어요')).toBeInTheDocument();
    expect(screen.getByText(/\[\+ 만들기\]/)).toBeInTheDocument();
  });

  it('팀장·매니저가 아니면 안내만 보이고 매치 목록을 부르지 않는다', async () => {
    role = 'member';
    renderPage();
    expect(await screen.findByText('팀장·매니저만 볼 수 있어요')).toBeInTheDocument();
    expect(requests).toHaveLength(0);
  });

  it('조회에 실패하면 다시 불러오기를 보이고, 누르면 다시 요청한다', async () => {
    matchesStatus = 503;
    const user = userEvent.setup();
    renderPage();
    expect(await screen.findByText('매치를 불러오지 못했어요')).toBeInTheDocument();
    matchesStatus = 200;
    await user.click(screen.getByRole('button', { name: /다시/ }));
    expect(await screen.findByRole('region', { name: '예정' })).toBeInTheDocument();
  });
});
