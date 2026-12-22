/**
 * 대회·리그 관리의 대회 화면 — 참가 명단·경기별 출전·신청 정보 탭, 탭과 주소(`?tab=`)의 연결, 권한별 모습.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { v1TeamCompetitionEntriesFixture } from '@/test/msw/fixtures';
import { TeamCompetitionEntryClient } from './team-competition-entry-client';

let search = '';
vi.mock('next/navigation', () => ({
  usePathname: () => '/teams/team-1/competition-entries/registration-league-1',
  useSearchParams: () => new URLSearchParams(search),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));

const api = 'http://localhost/api/v1';
let entriesBody: unknown = v1TeamCompetitionEntriesFixture;
let matrixStatus = 200;

const players = Array.from({ length: 7 }, (_, index) => ({
  id: `p${index + 1}`,
  jerseyNumber: index + 1,
  displayName: `선수${index + 1}`,
  nickname: `닉${index + 1}`,
  realName: null,
  personalInfoVisible: false,
  removedAt: null,
}));

const game = (gameId: string, competitionId: string, opponentName: string) => ({
  gameId, sideId: 's', teamMatchId: 'tm', competitionId, competitionKind: 'LEAGUE', competitionTitle: '가을 정규 리그',
  opponentName, scheduledAt: '2026-10-11T10:00:00.000Z', gameState: 'scheduled', editable: true,
  summary: { participating: 9, excluded: 1, unavailable: 0, suspended: 0 },
});

const server = setupServer(
  http.get(`${api}/teams/team-1/competition-entries`, () => HttpResponse.json({ status: 'success', data: entriesBody })),
  http.get(`${api}/teams/team-1`, () => HttpResponse.json({ status: 'success', data: { teamId: 'team-1', name: '성수 풋살 크루' } })),
  http.get(`${api}/tournaments/league-1/registrations/registration-league-1/players`, () =>
    HttpResponse.json({ status: 'success', data: { players, belowMinimum: false } })),
  http.get(`${api}/teams/team-1/game-rosters`, () =>
    matrixStatus === 200
      ? HttpResponse.json({
        status: 'success',
        data: {
          teamId: 'team-1',
          viewerRole: 'TEAM_MANAGER',
          // 다른 대회 경기(other-1)는 이 화면에 나오지 않는다.
          games: [game('g1', 'league-1', '한강 FC'), game('other-1', 'tournament-1', '남산 FC')],
          players: [],
        },
      })
      : HttpResponse.json({ status: 'error', statusCode: matrixStatus, code: 'X', message: '서버 응답' }, { status: matrixStatus })),
  http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })),
);

beforeAll(() => server.listen({ onUnhandledRequest: 'bypass' }));
afterAll(() => server.close());
beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_API_URL', api);
  search = '';
  entriesBody = v1TeamCompetitionEntriesFixture;
  matrixStatus = 200;
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
  vi.unstubAllEnvs();
});

function renderPage(registrationId = 'registration-league-1') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <TeamCompetitionEntryClient teamId="team-1" registrationId={registrationId} />
    </QueryClientProvider>,
  );
}

describe('대회·리그 관리 — 대회 화면', () => {
  it('처음에는 참가 명단 탭이고 등번호+이름을 다섯 명까지 보이며, 더 보기로 펼친다', async () => {
    const user = userEvent.setup();
    renderPage();
    expect(await screen.findByRole('tab', { name: '참가 명단', selected: true })).toBeInTheDocument();
    const list = await screen.findByRole('list', { name: '참가 선수' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(5);
    expect(within(list).getByText('선수1')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '자세히 보기 (+2)' }));
    expect(within(list).getAllByRole('listitem')).toHaveLength(7);
  });

  it('고칠 수 있는 신청에는 [참가 명단 수정]이 있고, 마감이 지난 신청에는 없다', async () => {
    renderPage();
    expect(await screen.findByRole('link', { name: '참가 명단 수정' })).toHaveAttribute('href', '/tournaments/league-1/registrations/registration-league-1/roster');
    cleanup();
    server.use(http.get(`${api}/tournaments/tournament-1/registrations/registration-1/players`, () =>
      HttpResponse.json({ status: 'success', data: { players: players.slice(0, 2), belowMinimum: false } })));
    renderPage('registration-1');
    expect(await screen.findByText('선수1')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '참가 명단 수정' })).toBeNull();
  });

  it('경기별 출전 탭은 이 대회 경기만 보이고, 출전 조정은 대회로 거른 화면으로 간다', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('tab', { name: '경기별 출전' }));
    const list = await screen.findByRole('list', { name: '시작 전 경기' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(1);
    expect(within(list).getByText(/한강 FC/)).toBeInTheDocument();
    expect(within(list).getByText('출전 9 · 빠짐 1')).toBeInTheDocument();
    expect(within(list).getByRole('link')).toHaveAttribute('href', '/teams/team-1/game-rosters?competition=league-1');
    expect(screen.queryByText(/남산 FC/)).toBeNull();
  });

  it('경기가 하나도 없으면 빈 상태를 안내한다', async () => {
    server.use(http.get(`${api}/teams/team-1/game-rosters`, () =>
      HttpResponse.json({ status: 'success', data: { teamId: 'team-1', viewerRole: 'TEAM_MANAGER', games: [], players: [] } })));
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('tab', { name: '경기별 출전' }));
    expect(await screen.findByText('아직 경기가 없어요')).toBeInTheDocument();
  });

  it('팀장·매니저가 아니면 경기별 출전 탭에서 표를 부르지 않고 안내만 한다', async () => {
    entriesBody = { ...v1TeamCompetitionEntriesFixture, viewerCanManageRoster: false };
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('tab', { name: '경기별 출전' }));
    expect(await screen.findByText('팀장·매니저만 볼 수 있어요')).toBeInTheDocument();
  });

  it('경기 출전 조회가 실패하면 다시 불러오기를 보인다', async () => {
    matrixStatus = 503;
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('tab', { name: '경기별 출전' }));
    expect(await screen.findByText('경기 출전을 불러오지 못했어요')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /다시/ })).toBeInTheDocument();
  });

  it('신청 정보 탭은 상태·일정·명단을 보이고 신청 상세·대회 상세로 길을 연다', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('tab', { name: '신청 정보' }));
    const panel = screen.getByRole('tabpanel');
    expect(within(panel).getByText('상태')).toBeInTheDocument();
    expect(within(panel).getByText('참가 명단')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '신청 상세 보기' })).toHaveAttribute('href', '/tournaments/league-1/my');
    expect(screen.getByRole('link', { name: '리그 상세 보기' })).toHaveAttribute('href', '/tournaments/league-1');
  });

  it('주소의 ?tab= 으로 탭을 열고, 탭을 바꾸면 주소에 남긴다', async () => {
    search = 'tab=info';
    const user = userEvent.setup();
    renderPage();
    expect(await screen.findByRole('tab', { name: '신청 정보', selected: true })).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: '참가 명단' }));
    expect(window.location.search).toContain('tab=roster');
  });

  it('방향키로 탭을 옮긴다', async () => {
    const user = userEvent.setup();
    renderPage();
    const first = await screen.findByRole('tab', { name: '참가 명단' });
    first.focus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: '경기별 출전', selected: true })).toHaveFocus();
  });

  it('이 팀의 신청이 아니면 찾을 수 없다고 안내하고 목록으로 돌아가는 길을 준다', async () => {
    renderPage('registration-none');
    expect(await screen.findByText('찾을 수 없는 신청이에요')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '대회·리그 관리로' })).toHaveAttribute('href', '/teams/team-1/competition-entries');
  });
});
