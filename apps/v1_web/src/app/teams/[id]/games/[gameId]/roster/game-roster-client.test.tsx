/**
 * 경기 명단 화면(Task 179 ②④) — 실제 훅이 MSW 상태형 서버에 보내는 요청과 그 결과 화면을 본다.
 * 권한별로 무엇이 보이는지, 저장이 어떤 일괄 요청으로 나가는지, 시작 후·마감 충돌에서 읽기 전용이 되는지.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActivityProfileRequiredModal } from '@/components/auth/activity-profile-required-modal';
import { PhoneVerificationRequiredModal } from '@/components/auth/phone-verification/phone-verification-required-modal';
import { createV1GameRosterMswHandlers, GAME_ROSTER_MSW } from '@/test/msw/game-roster-handlers';
import { GameRosterClient } from './game-roster-client';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/teams/team-1/games/roster-game-1/roster',
}));

const { teamId } = GAME_ROSTER_MSW;
const [G1] = GAME_ROSTER_MSW.games;
const BATCH = `/api/v1/teams/${teamId}/game-rosters/batch`;
const ROSTER = `/api/v1/teams/${teamId}/games/${G1.gameId}/roster`;
const HISTORY = `/api/v1/games/${G1.gameId}/sides/${G1.sideId}/roster-adjustments`;

let mock: ReturnType<typeof createV1GameRosterMswHandlers>;
let server: ReturnType<typeof setupServer>;

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1');
  mock = createV1GameRosterMswHandlers();
  // 다가오는 경기·경기 조회 핸들러는 두지 않는다 — 사이드를 따로 찾으러 가면 onUnhandledRequest 로 실패한다.
  server = setupServer(...mock.handlers, http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })));
  server.listen({ onUnhandledRequest: 'error' });
});

afterEach(() => {
  server.close();
  vi.unstubAllEnvs();
});

function renderScreen(screenTeamId: string = teamId) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <GameRosterClient teamId={screenTeamId} gameId={G1.gameId} />
    </QueryClientProvider>,
  );
}

const getPaths = () => mock.requests.filter((r) => r.method === 'GET').map((r) => r.path);

function batchBodies() {
  return mock.requests.filter((r) => r.method === 'POST' && r.path === BATCH).map((r) => r.body);
}

function section(title: RegExp) {
  return screen.getByRole('heading', { name: title }).closest('.tm-card') as HTMLElement;
}

describe('팀장 — 모아서 저장', () => {
  it('체크를 풀고 사유를 고르면 저장할 때 한 번의 일괄 요청으로 빠지고, 빠짐 섹션으로 옮겨진다', async () => {
    renderScreen();
    expect(await screen.findByRole('heading', { name: '출전 3명' })).toBeInTheDocument();
    // 경기 선택이 상대를 말하므로 요약 카드(vs 상대)는 두지 않는다.
    expect(screen.queryByText(`vs ${G1.opponentName}`)).toBeNull();
    expect(screen.getByText('수정 가능')).toBeInTheDocument();
    const save = screen.getByRole('button', { name: '변경사항 저장' });
    expect(save).toBeDisabled();
    expect(within(section(/출전 3명/)).getByText(/^체크된 선수가 출전해요\./)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('checkbox', { name: '박서준 이번 경기 출전' }));
    expect(screen.getByRole('heading', { name: '출전 2명' })).toBeInTheDocument();
    const chips = screen.getByRole('group', { name: '박서준 빠지는 사유(선택)' });
    fireEvent.click(within(chips).getByRole('button', { name: '부상' }));
    expect(within(chips).getByRole('button', { name: '부상' })).toHaveAttribute('aria-pressed', 'true');
    expect(batchBodies()).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: '변경사항 저장 (1건)' }));

    await screen.findByText('명단을 저장했어요.');
    expect(batchBodies()).toEqual([
      { changes: [{ gameId: G1.gameId, userId: 'player-2', op: 'EXCLUDE', reason: 'INJURY' }] },
    ]);
    const excluded = await waitFor(() => section(/출전 2명/));
    expect(within(excluded).getByText('박서준')).toBeInTheDocument();
    expect(within(excluded).getByText('빠짐 · 부상')).toBeInTheDocument();
    expect(within(excluded).getByText('팀장 처리')).toBeInTheDocument();
  });

  it('사유를 고르지 않아도 빠지고, 다시 체크하면 요청할 변경이 사라진다', async () => {
    renderScreen();
    const box = await screen.findByRole('checkbox', { name: '김민재 이번 경기 출전' });
    fireEvent.click(box);
    fireEvent.click(box);
    expect(screen.getByRole('button', { name: '변경사항 저장' })).toBeDisabled();

    fireEvent.click(screen.getByRole('checkbox', { name: '김민재 이번 경기 출전' }));
    fireEvent.click(screen.getByRole('button', { name: '변경사항 저장 (1건)' }));
    await screen.findByText('명단을 저장했어요.');
    expect(batchBodies()).toEqual([{ changes: [{ gameId: G1.gameId, userId: 'player-1', op: 'EXCLUDE' }] }]);
  });

  it('빠진 선수를 되돌리면 REVOKE 로 저장되고 출전으로 돌아온다', async () => {
    mock.excludeAsTeamManager(G1.gameId, 'player-1', 'PERSONAL');
    renderScreen();
    await screen.findByRole('heading', { name: '출전 2명' });
    fireEvent.click(screen.getByRole('checkbox', { name: '김민재 이번 경기 출전' }));
    expect(screen.getByText(/저장하면 출전으로 돌아가요/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '출전 3명' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '변경사항 저장 (1건)' }));
    await screen.findByText('명단을 저장했어요.');
    expect(batchBodies()).toEqual([{ changes: [{ gameId: G1.gameId, userId: 'player-1', op: 'REVOKE' }] }]);
    await waitFor(() => expect(screen.queryByRole('heading', { name: /이번 경기 빠짐/ })).toBeNull());
    expect(screen.getByRole('checkbox', { name: '김민재 이번 경기 출전' })).toBeChecked();
  });

  it('"참가 명단대로"는 확인한 뒤에만 빠진 사람 전원을 되돌린다', async () => {
    mock.excludeAsTeamManager(G1.gameId, 'player-1', null);
    mock.excludeAsTeamManager(G1.gameId, 'player-2', 'INJURY');
    renderScreen();
    fireEvent.click(await screen.findByRole('button', { name: '참가 명단대로' }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/뺀 2명을 모두 출전으로 되돌려요/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: '취소' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(batchBodies()).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: '참가 명단대로' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '되돌리기' }));
    await screen.findByText('참가 명단대로 되돌렸어요.');
    expect(batchBodies()).toEqual([
      {
        changes: [
          { gameId: G1.gameId, userId: 'player-1', op: 'REVOKE' },
          { gameId: G1.gameId, userId: 'player-2', op: 'REVOKE' },
        ],
      },
    ]);
  });

  it('저장 직전에 경기가 시작돼 409 가 오면 안내하고 읽기 전용으로 다시 불러온다', async () => {
    renderScreen();
    fireEvent.click(await screen.findByRole('checkbox', { name: '박서준 이번 경기 출전' }));
    mock.setGameState(G1.gameId, 'LIVE');
    fireEvent.click(screen.getByRole('button', { name: '변경사항 저장 (1건)' }));

    expect(await screen.findByText(/경기가 시작돼서 명단을 바꿀 수 없어요/)).toBeInTheDocument();
    await screen.findByText('경기 시작됨');
    expect(screen.queryByRole('button', { name: /저장/ })).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });
});

describe('열어 둔 사이 바뀐 서버 상태', () => {
  it('저장할 때 권한이 없어졌으면(403) 명단을 다시 받아 읽기 전용으로 바꾼다', async () => {
    renderScreen();
    fireEvent.click(await screen.findByRole('checkbox', { name: '박서준 이번 경기 출전' }));
    mock.setCanWrite(false);
    const rosterGets = () => mock.requests.filter((r) => r.method === 'GET' && r.path.endsWith('/roster')).length;
    const before = rosterGets();

    fireEvent.click(screen.getByRole('button', { name: '변경사항 저장 (1건)' }));
    expect(await screen.findByText('팀장·매니저만 경기 명단을 바꿀 수 있어요.')).toBeInTheDocument();
    await waitFor(() => expect(rosterGets()).toBe(before + 1));
    expect(await screen.findByText('보기 전용')).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('button', { name: /저장/ })).toBeNull();
  });
});

describe('읽기 전용', () => {
  it('팀원에게는 편집 조작이 없고 팀장에게 알리라고 안내한다', async () => {
    mock.setViewerRole('TEAM_MEMBER');
    renderScreen();
    await screen.findByRole('heading', { name: '출전 3명' });
    expect(screen.getByText('보기 전용')).toBeInTheDocument();
    expect(screen.getByText(/명단은 팀장·매니저가 바꿀 수 있어요/)).toBeInTheDocument();
    // 머리 문구도 팀원이 바꿀 수 있는 것처럼 말하지 않는다.
    expect(screen.getByText(/시작 전까지 명단이 바뀔 수 있어요/)).toBeInTheDocument();
    expect(screen.queryByText(/시작 전까지 바꿀 수 있어요/)).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('button', { name: /저장|참가 명단대로/ })).toBeNull();
    expect(screen.getByText('7 김민재')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '우리 팀 다른 경기' })).toBeNull();
  });

  it('운영자에게는 "우리 팀 다른 경기" 링크를 보이지 않는다(그 팀 화면에 다가오는 경기가 없다)', async () => {
    mock.setViewerRole('ADMIN');
    renderScreen();
    await screen.findByRole('heading', { name: '출전 3명' });
    expect(screen.getByRole('checkbox', { name: '김민재 이번 경기 출전' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '우리 팀 다른 경기' })).toBeNull();
  });

  it('시작 후에는 변경 기록을 먼저 펼쳐 누가 무엇을 바꿨는지 보여 준다', async () => {
    mock.excludeAsTeamManager(G1.gameId, 'player-2', 'INJURY');
    mock.setGameState(G1.gameId, 'LIVE');
    renderScreen();
    await screen.findByText('경기 시작됨');
    expect(screen.getByText(/현장 변동은 운영진에게 알려 주세요/)).toBeInTheDocument();
    const history = section(/변경 기록/);
    expect(await within(history).findByText('박서준 빠짐 · 부상')).toBeInTheDocument();
    expect(within(history).getByText(/팀장 김팀장$/)).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('button', { name: /되돌리기/ })).toBeNull();
  });
});

describe('경고 누적 칩', () => {
  it('규정이 있는 대회에서 경고가 쌓인 선수의 출전 줄에만 붙고, 정지 한도에 가까우면 그 사실이 같이 보인다', async () => {
    mock.setDisciplineRules({ yellowAccumulationLimit: 3, redCardSuspensionMatches: 1 });
    mock.setCards('player-1', 2);
    mock.setCards('player-2', 1);
    renderScreen();
    await screen.findByRole('heading', { name: '출전 3명' });
    const playing = section(/출전 3명/);
    expect(within(playing).getByText('경고 2/3장 · 한 장 더 받으면 정지')).toBeInTheDocument();
    expect(within(playing).getByText('경고 1/3장')).toBeInTheDocument();
    expect(within(playing).getAllByText(/경고 \d\/\d장/)).toHaveLength(2);
  });

  it('규정이 없는 대회에서는 카드 기록이 있어도 칩이 없다', async () => {
    mock.setCards('player-1', 2);
    renderScreen();
    await screen.findByRole('heading', { name: '출전 3명' });
    expect(screen.queryByText(/경고 \d\/\d장/)).toBeNull();
  });

  it('맨 위 안내가 정지 선수와 경고 임박 선수를 먼저 알리고, 규정이 없으면 없다', async () => {
    mock.setDisciplineRules({ yellowAccumulationLimit: 2, redCardSuspensionMatches: 1 });
    mock.suspend('player-3', '퇴장 1회', 1);
    mock.setCards('player-2', 1);
    const { unmount } = renderScreen();
    expect(await screen.findByText('출전정지 1명은 이 경기에 나설 수 없어요. 한도윤 — 명단에서 자동으로 빠졌어요.')).toBeInTheDocument();
    expect(screen.getByText('경고 임박 1명 — 박서준. 이번 경기에서 경고를 받으면 다음 경기부터 출전정지예요.')).toBeInTheDocument();
    unmount();

    mock.setDisciplineRules(null);
    renderScreen();
    await screen.findByRole('heading', { name: '출전정지 1명' });
    expect(screen.queryByText(/경고 임박/)).toBeNull();
  });

  it('시작한 경기에서는 칩을 보이지 않는다 — 그 경기 직전 누적이라 경고가 아니다', async () => {
    mock.setDisciplineRules({ yellowAccumulationLimit: 3, redCardSuspensionMatches: 1 });
    mock.setCards('player-1', 2);
    mock.setGameState(G1.gameId, 'LIVE');
    renderScreen();
    await screen.findByText('경기 시작됨');
    expect(screen.queryByText(/경고 \d\/\d장/)).toBeNull();
  });
});

describe('자동으로 빠지거나 들어온 선수', () => {
  it('출전정지는 사유·남은 경기와 함께 따로 보이고 되돌릴 조작이 없다', async () => {
    mock.suspend('player-3', '퇴장 1회', 1);
    renderScreen();
    await screen.findByRole('heading', { name: '출전정지 1명' });
    const suspended = section(/출전정지 1명/);
    expect(within(suspended).getByText('한도윤')).toBeInTheDocument();
    expect(within(suspended).getByText('출전정지 1경기')).toBeInTheDocument();
    expect(within(suspended).getByText(/퇴장 1회/)).toBeInTheDocument();
    expect(within(suspended).queryByRole('button', { name: /되돌리기/ })).toBeNull();
    expect(within(suspended).getByRole('button', { name: '한도윤 골키퍼로 지정' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '출전 2명' })).toBeInTheDocument();
  });

  it('추가된 선수는 출전 목록에 표시하고 별도 추가 안내는 띄우지 않는다', async () => {
    mock.markJoinedAfterFixture('player-3');
    renderScreen();
    await screen.findByRole('heading', { name: '출전 3명' });
    expect(within(section(/출전 3명/)).getByText('한도윤')).toBeInTheDocument();
    expect(screen.queryByText(/선수가 참가 명단에 추가돼 이 경기 출전에 들어갔어요/)).not.toBeInTheDocument();
    expect(screen.getByText('새로 추가')).toBeInTheDocument();
  });

  it('결장 선수는 기간을 보이고 여기서 바꿀 수 없다고 안내한다', async () => {
    // 끝은 미포함 — 10/5 00:00 KST 종료는 10/4 까지로 보인다.
    mock.markUnavailable('player-1', '2026-09-30T15:00:00.000Z', '2026-10-04T15:00:00.000Z', 'INJURY');
    renderScreen();
    await screen.findByRole('heading', { name: '결장 1명' });
    const unavailable = section(/결장 1명/);
    expect(within(unavailable).getByText('결장 · 부상')).toBeInTheDocument();
    expect(within(unavailable).getByText(/10\/1 \(목\)~10\/4 \(일\) 결장/)).toBeInTheDocument();
    expect(within(unavailable).getByText(/기간은 대회·리그 관리의 결장 기간에서 바꿔요/)).toBeInTheDocument();
    expect(within(unavailable).queryByText(/팀 멤버 관리/)).toBeNull();
    expect(within(unavailable).getByRole('link', { name: '결장 기간 관리' })).toHaveAttribute('href', `/teams/${teamId}/game-rosters`);
    expect(within(unavailable).queryByRole('button', { name: /되돌리기|결장.*변경/ })).toBeNull();
    expect(within(unavailable).getByRole('button', { name: '김민재 골키퍼로 지정' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '출전 2명' })).toBeInTheDocument();
  });
});

describe('결장 기간 관리 링크 — 권한별', () => {
  it('팀원에게는 링크 없이 팀장·매니저가 바꾼다고만 알린다', async () => {
    mock.setViewerRole('TEAM_MEMBER');
    mock.markUnavailable('player-1', '2026-09-30T15:00:00.000Z', '2026-10-04T15:00:00.000Z', 'INJURY');
    renderScreen();
    await screen.findByRole('heading', { name: '결장 1명' });
    const unavailable = section(/결장 1명/);
    expect(within(unavailable).getByText(/결장 기간은 팀장·매니저가 바꿀 수 있어요/)).toBeInTheDocument();
    expect(within(unavailable).queryByRole('link', { name: '결장 기간 관리' })).toBeNull();
  });

  it('요약 카드가 없어져 상태 배지와 변경 기록 링크가 경기 선택 줄에 남는다', async () => {
    renderScreen();
    await screen.findByRole('heading', { name: '출전 3명' });
    expect(screen.getByText('수정 가능')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^변경 기록/ })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 1 })).toBeNull();
  });
});

describe('권한별 — 팀·경기 명단 한 번의 조회로 연다', () => {
  it('팀장은 편집 화면으로 열리고, 사이드를 따로 찾지 않는다', async () => {
    renderScreen();
    expect(await screen.findByRole('checkbox', { name: '김민재 이번 경기 출전' })).toBeInTheDocument();
    await waitFor(() => expect(getPaths()).toEqual([ROSTER, HISTORY]));
  });

  it('대회 일반 팀원은 시작된 경기도 읽기 전용으로 본다', async () => {
    mock.setViewerRole('TEAM_MEMBER');
    mock.setGameState(G1.gameId, 'LIVE');
    renderScreen();
    expect(await screen.findByText('경기 시작됨')).toBeInTheDocument();
    expect(screen.queryByText(`vs ${G1.opponentName}`)).toBeNull();
    expect(screen.getByText('7 김민재')).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('button', { name: /저장|참가 명단대로|되돌리기/ })).toBeNull();
    await waitFor(() => expect(getPaths()).toEqual([ROSTER, HISTORY]));
  });

  it('지원(support) 어드민은 보기만 한다', async () => {
    mock.setViewerRole('ADMIN');
    mock.setCanWrite(false);
    renderScreen();
    expect(await screen.findByText('보기 전용')).toBeInTheDocument();
    expect(screen.getByText('이 명단은 볼 수만 있어요.')).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('button', { name: /저장/ })).toBeNull();
    expect(screen.queryByRole('link', { name: '우리 팀 다른 경기' })).toBeNull();
  });

  it.each(['ADMIN', 'STAFF'] as const)('운영자(%s)는 팀원이 아니어도 편집한다', async (role) => {
    mock.setViewerRole(role);
    renderScreen();
    expect(await screen.findByRole('checkbox', { name: '김민재 이번 경기 출전' })).toBeInTheDocument();
    expect(screen.getByText('수정 가능')).toBeInTheDocument();
  });

  it('이 팀이 뛰지 않는 경기(404)는 경기 명단이 없다고 안내하고 변경 기록을 부르지 않는다', async () => {
    renderScreen('team-2');
    expect(await screen.findByText('이 경기는 경기 명단이 없어요')).toBeInTheDocument();
    expect(screen.getByText('이 팀의 경기가 아니거나 아직 확정 전이에요. 친선 경기는 참석명단에서 정해요.')).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(getPaths()).toEqual([`/api/v1/teams/team-2/games/${G1.gameId}/roster`]);
  });
});

describe('참가 명단으로 가는 한 줄(Task 180 R-1 C)', () => {
  it('팀장에게 출전 목록 끝에서 그 신청의 참가 명단 화면으로 바로 가는 길을 준다', async () => {
    renderScreen();
    await screen.findByRole('heading', { name: '출전 3명' });
    const outing = section(/출전 3명/);
    const link = within(outing).getByRole('link', { name: '참가 선수 관리' });
    expect(link).toHaveAttribute(
      'href',
      `/tournaments/${GAME_ROSTER_MSW.tournamentId}/registrations/${GAME_ROSTER_MSW.registrationId}/roster?game=roster-game-1`,
    );
    expect(within(outing).getByText('선수·등번호는 참가 명단에서 바꿔요')).toBeInTheDocument();
    expect(within(outing).queryByText(/시작 전 경기에 반영/)).toBeNull();
    expect(within(outing).queryByText(/출전 체크와는/)).toBeNull();
  });

  it('참가 명단이 없는 팀(팀원 전체 기준)은 내 신청 화면에서 명단을 내러 간다', async () => {
    mock.useTeamMembersFallback();
    renderScreen();
    const link = await screen.findByRole('link', { name: '참가 명단 내러 가기' });
    expect(link).toHaveAttribute('href', `/tournaments/${GAME_ROSTER_MSW.tournamentId}/my`);
    expect(screen.queryByRole('link', { name: '참가 선수 관리' })).toBeNull();
  });

  it.each(['TEAM_MEMBER', 'ADMIN'] as const)('%s 에게는 보이지 않는다 — 참가 명단은 팀장·매니저가 고친다', async (role) => {
    mock.setViewerRole(role);
    renderScreen();
    await screen.findByRole('heading', { name: '출전 3명' });
    expect(screen.queryByRole('link', { name: /참가 명단/ })).toBeNull();
  });
});

describe('#1538 리그 전체 상태에 맞는 실제 명단 화면 entry', () => {
  function leagueStatus(status: string, responseStatus = 200) {
    mock.setCompetitionKind('LEAGUE');
    server.use(http.get('*/api/v1/tournaments/:id', () => HttpResponse.json(
      responseStatus === 200
        ? { status: 'success', data: { id: GAME_ROSTER_MSW.tournamentId, kind: 'regular_league', status } }
        : { status: 'error', statusCode: responseStatus, code: 'FORBIDDEN', message: '조회할 수 없어요.' },
      { status: responseStatus },
    )));
  }
  const readonlyName = '참가 명단 보기';
  const editName = '참가 선수 관리';

  it('완료 리그의 종료 경기에서도 조회 링크/설명을 유지한다', async () => {
    leagueStatus('completed');
    mock.setGameState(G1.gameId, 'ENDED');
    renderScreen();
    const link = await screen.findByRole('link', { name: readonlyName });
    expect(link).toHaveAttribute('href', `/tournaments/${GAME_ROSTER_MSW.tournamentId}/registrations/${GAME_ROSTER_MSW.registrationId}/roster?game=roster-game-1`);
    expect(screen.getByText('종료된 리그의 참가 명단은 조회만 할 수 있어요.')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: editName })).not.toBeInTheDocument();
    expect(screen.queryByText(/바꾸면 시작 전 경기에 모두 반영/)).not.toBeInTheDocument();
    expect(batchBodies()).toHaveLength(0);
  });

  it.each(['SCHEDULED', 'LIVE', 'ENDED'] as const)('진행 리그의 개별 %s 경기는 참가 명단 편집 안내를 유지한다', async (gameState) => {
    leagueStatus('in_progress');
    mock.setGameState(G1.gameId, gameState);
    renderScreen();
    expect(await screen.findByRole('link', { name: editName })).toBeInTheDocument();
    expect(screen.getByText('선수·등번호는 참가 명단에서 바꿔요')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: readonlyName })).not.toBeInTheDocument();
    expect(batchBodies()).toHaveLength(0);
  });

  it.each(['draft', 'open', 'closed'])('목적지가 허용하는 리그 %s도 경기 종료만으로 막지 않는다', async (status) => {
    leagueStatus(status);
    mock.setGameState(G1.gameId, 'ENDED');
    renderScreen();
    expect(await screen.findByRole('link', { name: editName })).toBeInTheDocument();
  });

  it('리그 상태를 받기 전에는 편집을 약속하지 않고 완료 응답 후 조회 안내로 바꾼다', async () => {
    mock.setCompetitionKind('LEAGUE');
    mock.setGameState(G1.gameId, 'ENDED');
    let release!: () => void;
    const pending = new Promise<void>((resolve) => { release = resolve; });
    server.use(http.get('*/api/v1/tournaments/:id', async () => {
      await pending;
      return HttpResponse.json({ status: 'success', data: { id: GAME_ROSTER_MSW.tournamentId, kind: 'regular_league', status: 'completed' } });
    }));
    renderScreen();
    try {
      expect(await screen.findByText('리그 상태를 확인하고 있어요. 참가 명단 화면에서 확인해 주세요.')).toBeInTheDocument();
      expect(screen.getByRole('link', { name: '참가 명단 확인' })).toHaveAttribute('href', `/tournaments/${GAME_ROSTER_MSW.tournamentId}/registrations/${GAME_ROSTER_MSW.registrationId}/roster?game=roster-game-1`);
      expect(screen.queryByRole('link', { name: editName })).not.toBeInTheDocument();
      expect(batchBodies()).toHaveLength(0);
    } finally {
      release();
    }
    expect(await screen.findByRole('link', { name: '참가 명단 보기' })).toBeInTheDocument();
    expect(screen.getByText('종료된 리그의 참가 명단은 조회만 할 수 있어요.')).toBeInTheDocument();
    expect(batchBodies()).toHaveLength(0);
  });

  it('리그 상태 조회 실패는 편집 성공을 가정하지 않고 확인 링크를 유지한다', async () => {
    leagueStatus('draft', 403);
    renderScreen();
    expect(await screen.findByText('리그 상태를 불러오지 못했어요. 조회할 수 없어요. 참가 명단 화면에서 확인해 주세요.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '참가 명단 확인' })).toHaveAttribute('href', `/tournaments/${GAME_ROSTER_MSW.tournamentId}/registrations/${GAME_ROSTER_MSW.registrationId}/roster?game=roster-game-1`);
    expect(screen.queryByRole('link', { name: editName })).not.toBeInTheDocument();
    expect(batchBodies()).toHaveLength(0);
  });

  it('완료 리그에 신청 명단이 없으면 기존 신청 허브를 조회로 안내한다', async () => {
    leagueStatus('completed');
    mock.useTeamMembersFallback();
    mock.setGameState(G1.gameId, 'ENDED');
    renderScreen();
    expect(await screen.findByRole('link', { name: '신청 내역 보기' })).toHaveAttribute('href', `/tournaments/${GAME_ROSTER_MSW.tournamentId}/my`);
    expect(screen.queryByRole('link', { name: '참가 명단 내러 가기' })).not.toBeInTheDocument();
  });
});

describe('게이트에 막힌 명단 저장', () => {
  const GATES = [
    { code: 'ACTIVITY_PROFILE_REQUIRED', message: '활동하려면 정보를 먼저 입력해 주세요.', details: { missing: ['interestSport'] }, modalTitle: '1가지가 더 필요해요', dismiss: '다음에 할게요' },
    { code: 'PHONE_VERIFICATION_REQUIRED', message: '휴대폰 본인인증을 완료해야 이용할 수 있어요.', details: null, modalTitle: '휴대폰 본인인증이 필요해요', dismiss: '나중에' },
  ];
  const errorBody = (statusCode: number, code: string, message: string, details: unknown = null) =>
    HttpResponse.json({ status: 'error', statusCode, code, message, details, timestamp: '2026-10-01T00:00:00.000Z' }, { status: statusCode });
  const WRITES = [
    {
      name: '변경사항 저장',
      act: async () => {
        fireEvent.click(await screen.findByRole('checkbox', { name: '박서준 이번 경기 출전' }));
        fireEvent.click(screen.getByRole('button', { name: '변경사항 저장 (1건)' }));
      },
      kept: () => {
        expect(screen.getByRole('checkbox', { name: '박서준 이번 경기 출전' })).not.toBeChecked();
        expect(screen.getByRole('button', { name: '변경사항 저장 (1건)' })).toBeEnabled();
      },
    },
    {
      name: '참가 명단대로 되돌리기',
      act: async () => {
        mock.excludeAsTeamManager(G1.gameId, 'player-1', null);
        fireEvent.click(await screen.findByRole('button', { name: '참가 명단대로' }));
        fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '되돌리기' }));
      },
      kept: () => {
        expect(screen.getByRole('button', { name: '참가 명단대로' })).toBeEnabled();
        expect(screen.getByRole('checkbox', { name: '김민재 이번 경기 출전' })).not.toBeChecked();
      },
    },
  ];

  function renderWithGateModals() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    return render(
      <QueryClientProvider client={client}>
        <GameRosterClient teamId={teamId} gameId={G1.gameId} />
        <ActivityProfileRequiredModal />
        <PhoneVerificationRequiredModal />
      </QueryClientProvider>,
    );
  }

  describe.each(WRITES)('$name', (write) => {
    it.each(GATES)('$code 에 막히면 창만 뜨고, 화면 안에는 같은 뜻의 오류 안내를 그리지 않은 채 화면이 그대로 남는다', async (gate) => {
      server.use(http.post(`*${BATCH}`, () => errorBody(403, gate.code, gate.message, gate.details)));
      renderWithGateModals();
      await write.act();
      fireEvent.click(within(await screen.findByRole('dialog', { name: gate.modalTitle })).getByRole('button', { name: gate.dismiss }));
      await waitFor(() => expect(screen.queryByText(gate.modalTitle)).not.toBeInTheDocument());

      expect(screen.queryByText(gate.message)).not.toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      write.kept();
    });

    it.each([
      { label: '서버 오류', respond: () => errorBody(500, 'INTERNAL_ERROR', '서버에서 문제가 생겼어요.'), shown: '서버에서 문제가 생겼어요.' },
      { label: '네트워크 끊김', respond: () => HttpResponse.error(), shown: '명단을 저장하지 못했어요. 잠시 후 다시 시도해 주세요.' },
    ])('$label 로 실패하면 창은 뜨지 않고 화면 안에 오류 안내를 보여 준다', async ({ respond, shown }) => {
      server.use(http.post(`*${BATCH}`, respond));
      renderWithGateModals();
      await write.act();

      expect(await screen.findByRole('alert')).toHaveTextContent(shown);
      expect(screen.queryByText(/가지가 더 필요해요|본인인증이 필요해요/)).not.toBeInTheDocument();
    });
  });
});
