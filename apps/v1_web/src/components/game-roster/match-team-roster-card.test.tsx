/**
 * 경기 상세 "우리 팀 출전" 카드 + 빠른 선택 시트(Task 179 ①③).
 * 실제 훅(내 팀 → 팀·경기 명단)이 MSW 상태형 서버에 보내는 요청과 그 결과 화면을 본다 —
 * 누가 카드를 보는지, 누가 "명단 조정"을 보는지, 시트 저장이 어떤 일괄 요청으로 나가는지.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createV1GameRosterMswHandlers, GAME_ROSTER_MSW } from '@/test/msw/game-roster-handlers';
import { MatchTeamRosterCard } from './match-team-roster-card';
import { useMyMatchRosterTeam } from './use-my-match-roster-team';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));

const { teamId } = GAME_ROSTER_MSW;
const [G1] = GAME_ROSTER_MSW.games;
const NOW = '2026-10-01T00:00:00.000Z';
const BATCH = `/api/v1/teams/${teamId}/game-rosters/batch`;
const rosterPath = (team: string) => `/api/v1/teams/${team}/games/${G1.gameId}/roster`;

let mock: ReturnType<typeof createV1GameRosterMswHandlers>;
let server: ReturnType<typeof setupServer>;
let myTeamIds: string[];
let meTeamsHits: number;

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1');
  window.localStorage.setItem('teameet.v1.userId', GAME_ROSTER_MSW.viewerUserId);
  mock = createV1GameRosterMswHandlers();
  myTeamIds = [teamId];
  meTeamsHits = 0;
  const ok = (data: unknown) => HttpResponse.json({ status: 'success', data, timestamp: NOW });
  // 다가오는 경기·경기 조회 핸들러는 두지 않는다 — 부르면 onUnhandledRequest 로 실패한다.
  server = setupServer(
    ...mock.handlers,
    http.get('*/api/v1/auth/me', () => ok({ user: { id: GAME_ROSTER_MSW.viewerUserId } })),
    http.get('*/api/v1/me/teams', () => {
      meTeamsHits += 1;
      return ok({ items: myTeamIds.map((id) => ({ teamId: id, membershipId: `m-${id}`, name: '우리 팀', role: 'owner', status: 'active' })) });
    }),
    http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })),
  );
  server.listen({ onUnhandledRequest: 'error' });
});

afterEach(() => {
  server.close();
  window.localStorage.clear();
  vi.unstubAllEnvs();
});

/** 경기 상세가 하는 그대로 — 두 팀 id·게임 id 로 우리 팀을 골라 카드에 넘긴다. */
function Harness({ gameId, showRegistrationRosterEntry }: { gameId: string | null; showRegistrationRosterEntry?: boolean }) {
  const team = useMyMatchRosterTeam({ teamIds: [teamId, 'team-2'], gameId });
  return <MatchTeamRosterCard team={team} showRegistrationRosterEntry={showRegistrationRosterEntry} />;
}

function renderCard(gameId: string | null = G1.gameId, showRegistrationRosterEntry?: boolean) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <Harness gameId={gameId} showRegistrationRosterEntry={showRegistrationRosterEntry} />
    </QueryClientProvider>,
  );
}

const rosterRequests = () => mock.requests.filter((r) => r.path.endsWith('/roster'));
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

describe('MatchTeamRosterCard', () => {
  it('대회 경기 상세는 참가 선수 관리 안내 없이 출전 관리를 유지한다', async () => {
    renderCard(G1.gameId, false);
    expect(await screen.findByRole('link', { name: '출전 관리' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '참가 선수 관리' })).not.toBeInTheDocument();
    expect(screen.queryByText('선수·번호·GK는 대회 공통 설정이에요')).not.toBeInTheDocument();
  });
  it('팀장에게 출전 요약과 "명단 조정"을 보여 준다 — 팀·경기 명단 한 번의 조회로', async () => {
    renderCard();
    expect(await screen.findByRole('heading', { name: '이번 경기 출전 명단' })).toBeInTheDocument();
    expect(screen.getByText('3명')).toBeInTheDocument();
    expect(screen.getByText('참가 명단 기준 · 빠진 선수 없음')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '출전 관리' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '이번 경기 출전 관리' })).not.toBeInTheDocument();
    expect(mock.requests.map((r) => `${r.method} ${r.path}`)).toEqual([`GET ${rosterPath(teamId)}`]);
  });

  it('선수 이름은 접혀 있다가 "선수 전체 보기"를 누르면 등번호와 함께 전부 나온다', async () => {
    renderCard();
    const toggle = await screen.findByRole('button', { name: '선수 전체 보기' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('list', { name: '우리 팀 출전 선수' })).not.toBeInTheDocument();
    expect(screen.queryByText('김민재')).not.toBeInTheDocument();

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const list = screen.getByRole('list', { name: '우리 팀 출전 선수' });
    expect(toggle).toHaveAttribute('aria-controls', list.parentElement?.id);
    const names = within(list).getAllByRole('listitem').map((li) => li.textContent);
    expect(names).toEqual(['7김민재', '10박서준', '한도윤']);
    // 빠진 선수가 없으면 "빠진 선수" 구역은 만들지 않는다.
    expect(screen.queryByText(/빠진 선수 \d+명/)).not.toBeInTheDocument();

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('list', { name: '우리 팀 출전 선수' })).not.toBeInTheDocument();
  });

  it('안내 줄이 "선수 전체 보기"보다 위에 있다', async () => {
    renderCard();
    const toggle = await screen.findByRole('button', { name: '선수 전체 보기' });
    const summary = screen.getByText('참가 명단 기준 · 빠진 선수 없음');
    expect(summary.compareDocumentPosition(toggle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('시작된 경기도 팀원에게 요약을 보여 주고 조정 버튼은 없다', async () => {
    mock.setViewerRole('TEAM_MEMBER');
    mock.setGameState(G1.gameId, 'ENDED');
    renderCard();
    expect(await screen.findByRole('heading', { name: '이번 경기 출전 명단' })).toBeInTheDocument();
    expect(screen.getByText('경기가 시작돼 명단을 바꿀 수 없어요.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '출전 명단 조정' })).not.toBeInTheDocument();
  });

  it('팀원에게는 요약만 보여 주고 조정 버튼은 없다', async () => {
    mock.setViewerRole('TEAM_MEMBER');
    renderCard();
    expect(await screen.findByRole('heading', { name: '이번 경기 출전 명단' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '출전 명단 조정' })).not.toBeInTheDocument();
  });

  it('우리 팀이 이 경기 사이드가 아니면(404) 카드를 숨긴다', async () => {
    myTeamIds = ['team-2'];
    renderCard();
    await waitFor(() => expect(rosterRequests().map((r) => r.path)).toEqual([rosterPath('team-2')]));
    await settle();
    expect(screen.queryByRole('heading', { name: '이번 경기 출전 명단' })).not.toBeInTheDocument();
  });

  it('게임이 아직 없으면(gameId 없음) 카드가 없고 명단을 조회하지도 않는다', async () => {
    renderCard(null);
    await waitFor(() => expect(meTeamsHits).toBe(1));
    await settle();
    expect(screen.queryByRole('heading', { name: '이번 경기 출전 명단' })).not.toBeInTheDocument();
    expect(rosterRequests()).toHaveLength(0);
  });

  it('두 팀 어디에도 속하지 않으면 카드가 없고 명단을 조회하지도 않는다', async () => {
    myTeamIds = ['team-other'];
    renderCard();
    await waitFor(() => expect(meTeamsHits).toBe(1));
    await settle();
    expect(screen.queryByRole('heading', { name: '이번 경기 출전 명단' })).not.toBeInTheDocument();
    expect(rosterRequests()).toHaveLength(0);
  });

  it('비로그인(세션 힌트 없음)이면 아무것도 조회하지 않는다', async () => {
    window.localStorage.clear();
    renderCard();
    await settle();
    expect(screen.queryByRole('heading', { name: '이번 경기 출전 명단' })).not.toBeInTheDocument();
    expect(meTeamsHits).toBe(0);
    expect(mock.requests).toHaveLength(0);
  });

  it('빠진 선수가 있으면 요약 줄에 인원만 싣고, 이름과 사유는 펼친 "빠진 선수" 구역에 둔다', async () => {
    mock.excludeAsTeamManager(G1.gameId, 'player-2', 'INJURY');
    renderCard();
    expect(await screen.findByText('참가 명단 기준 · 1명 빠짐')).toBeInTheDocument();
    expect(screen.getByText('2명')).toBeInTheDocument();
    expect(screen.queryByText('빠진 선수 1명')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '선수 전체 보기' }));
    expect(screen.getByText('빠진 선수 1명')).toBeInTheDocument();
    const out = screen.getByRole('list', { name: '우리 팀 빠진 선수' });
    expect(within(out).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['10박서준 · 부상']);
    // 빠진 사람은 출전 선수 목록에 없다.
    const playing = screen.getByRole('list', { name: '우리 팀 출전 선수' });
    expect(within(playing).queryByText('박서준')).not.toBeInTheDocument();
  });

  it('결장·출전정지도 "빠진 선수" 구역에 이유와 함께 보인다', async () => {
    mock.markUnavailable('player-2', '2020-01-01T00:00:00.000Z', '2099-01-01T00:00:00.000Z', 'INJURY');
    mock.suspend('player-1', 'RED_CARD', 2);
    renderCard();
    expect(await screen.findByText('참가 명단 기준 · 빠진 선수 없음 · 결장 1명 · 출전정지 1명')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '선수 전체 보기' }));
    expect(screen.getByText('빠진 선수 2명')).toBeInTheDocument();
    const out = screen.getByRole('list', { name: '우리 팀 빠진 선수' });
    expect(within(out).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      '10박서준 · 결장 (부상)',
      '7김민재 · 출전정지 (2경기 남음)',
    ]);
  });

  it('출전 선수가 0명이어도 빠진 선수는 펼쳐서 볼 수 있다(출전 목록만 없다)', async () => {
    mock.excludeAsTeamManager(G1.gameId, 'player-1', null);
    mock.excludeAsTeamManager(G1.gameId, 'player-2', null);
    mock.excludeAsTeamManager(G1.gameId, 'player-3', null);
    renderCard();
    expect(await screen.findByRole('heading', { name: '이번 경기 출전 명단' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '선수 전체 보기' }));
    expect(screen.queryByRole('list', { name: '우리 팀 출전 선수' })).not.toBeInTheDocument();
    expect(screen.getByText('빠진 선수 3명')).toBeInTheDocument();
  });

  it('경기가 시작되면 조정 버튼 대신 읽기 전용 안내를 보여 준다', async () => {
    mock.setGameState(G1.gameId, 'LIVE');
    renderCard();
    expect(await screen.findByText('경기가 시작돼 명단을 바꿀 수 없어요.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '출전 명단 조정' })).not.toBeInTheDocument();
  });
});

describe('MatchTeamRosterCard — 참가 명단 한 줄(Task 180 R-1 C)', () => {
  it('팀장에게 [명단 조정](이번 경기)과 따로 참가 명단(선수·등번호)으로 가는 한 줄을 준다', async () => {
    renderCard();
    const link = await screen.findByRole('link', { name: '참가 선수 관리' });
    expect(link).toHaveAttribute(
      'href',
      `/tournaments/${GAME_ROSTER_MSW.tournamentId}/registrations/${GAME_ROSTER_MSW.registrationId}/roster?game=${G1.gameId}`,
    );
    expect(screen.getByText('선수·번호·GK는 대회 공통 설정이에요')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '출전 관리' })).toBeInTheDocument();
  });

  it('팀원에게는 보이지 않는다', async () => {
    mock.setViewerRole('TEAM_MEMBER');
    renderCard();
    expect(await screen.findByRole('heading', { name: '이번 경기 출전 명단' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '참가 선수 관리' })).not.toBeInTheDocument();
  });
});

describe('#1538 경기 상세의 실제 inline 참가 명단 안내', () => {
  function leagueStatus(status: string) {
    mock.setCompetitionKind('LEAGUE');
    server.use(http.get('*/api/v1/tournaments/:id', () => HttpResponse.json({
      status: 'success', data: { id: GAME_ROSTER_MSW.tournamentId, kind: 'regular_league', status },
    })));
  }

  it('완료 리그는 inline도 조회 설명과 실제 목적지를 사용한다', async () => {
    leagueStatus('completed');
    mock.setGameState(G1.gameId, 'ENDED');
    renderCard();
    const link = await screen.findByRole('link', { name: '참가 명단 보기' });
    expect(link).toHaveAttribute('href', `/tournaments/${GAME_ROSTER_MSW.tournamentId}/registrations/${GAME_ROSTER_MSW.registrationId}/roster?game=${G1.gameId}`);
    expect(screen.getByText('종료된 리그의 참가 명단은 조회만 할 수 있어요.')).toBeInTheDocument();
    expect(screen.queryByText(/선수 추가·빼기와 등번호는/)).not.toBeInTheDocument();
    expect(mock.requests.filter((r) => r.method !== 'GET')).toHaveLength(0);
  });

  it.each(['SCHEDULED', 'LIVE', 'ENDED'] as const)('진행 리그의 개별 %s와 참가 명단 안내는 별도다', async (gameState) => {
    leagueStatus('in_progress');
    mock.setGameState(G1.gameId, gameState);
    renderCard();
    await screen.findByText('선수·번호·GK는 리그 공통 설정이에요');
    expect(screen.getByRole('link', { name: '참가 선수 관리' })).toBeInTheDocument();
  });

  it('팀원은 참가 명단 편집 안내나 불필요한 리그 상태 조회가 없다', async () => {
    mock.setCompetitionKind('LEAGUE');
    mock.setViewerRole('TEAM_MEMBER');
    let statusHits = 0;
    server.use(http.get('*/api/v1/tournaments/:id', () => { statusHits += 1; return new HttpResponse(null, { status: 500 }); }));
    renderCard();
    await screen.findByRole('heading', { name: '이번 경기 출전 명단' });
    await settle();
    expect(statusHits).toBe(0);
    expect(screen.queryByRole('link', { name: '참가 선수 관리' })).not.toBeInTheDocument();
  });
});
