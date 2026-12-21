import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UserRecordsPageClient } from './user-records-page-client';
import { AppBackLink } from '@/components/v1-ui/app-back-link';
import type { PublicUserRecordItem, PublicUserRecordsResponse, TeamRecordCategory } from '@/components/public-game-records/types';
import { __resetNavigationHistoryForTests, decideBackAction } from '@/lib/navigation-history';
import { enterFrom, openColdTab } from '@/test/back-origin';

const boundary = vi.hoisted(() => ({
  records: vi.fn(), personal: vi.fn(), refetch: vi.fn(), more: vi.fn(),
  searchOverride: undefined as string | undefined,
  owner: true, responseUserId: undefined as string | undefined,
  loading: false, failed: false, hasNext: false, emptyPublic: false,
}));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(boundary.searchOverride ?? window.location.search),
  useRouter: () => ({ back: vi.fn(), replace: vi.fn(), push: vi.fn(), prefetch: vi.fn() }),
}));
vi.mock('@/components/v1-ui/shell-override', () => ({ useShellOverride: vi.fn() }));
vi.mock('@/components/public-game-records/use-public-game-records', () => ({
  usePublicUserRecords: (...args: unknown[]) => boundary.records(...args),
  usePublicUserRecordsOverview: () => ({ data: undefined }),
}));
vi.mock('@/hooks/use-v1-api', () => ({
  useV1MyMatchesInfinite: (...args: unknown[]) => boundary.personal(...args),
}));

const recordsPath = '/users/fixture-user/records';
const labels = { all: '전체', league: '리그', tournament: '대회', friendly: '친선', personal: '개인' };
function item(type: TeamRecordCategory, index: number): PublicUserRecordItem {
  return {
    id: `fixture-${type}-${index}`, gameId: `fixture-game-${index}`, teamMatchId: `fixture-match-${type}-${index}`,
    type, matchType: type === 'tournament' ? 'tournament' : 'team_match',
    tournamentId: type === 'tournament' ? 'fixture-tournament' : null,
    tournamentTitle: type === 'tournament' ? '합성 대회' : null,
    leagueId: type === 'league' ? 'fixture-league' : null, leagueTitle: type === 'league' ? '합성 리그' : null,
    round: null, teamId: 'fixture-team', teamName: '합성 홈팀', opponentTeamId: 'fixture-opponent', opponentTeamName: '합성 원정팀',
    result: 'WON', goals: 1, assists: 0, cards: { yellow: 0, red: 0 }, minutesPlayed: 90,
    started: true, goalkeeper: false, mvp: false, isForfeit: false, officialAt: '2026-09-20T00:00:00.000Z',
  };
}
const allItems = [item('league', 1), item('tournament', 2), item('tournament', 3), item('friendly', 4), item('friendly', 5)];
function totals(appearances: number) {
  return { appearances, goals: appearances, assists: 0, yellowCards: 0, redCards: 0, mvpCount: 0 };
}
function response(userId: string, type?: TeamRecordCategory): PublicUserRecordsResponse {
  return {
    userId: boundary.responseUserId ?? userId, nickname: '합성 사용자', viewerIsOwner: boundary.owner,
    ...(boundary.owner ? { consentGranted: false } : {}),
    summary: {
      ...totals(boundary.emptyPublic ? 0 : 5), matchMvpCount: 0, tournamentAwardCount: 0, byType: { league: totals(1), tournament: totals(2), friendly: totals(2) },
      byTeam: [{ ...totals(5), teamId: 'fixture-team', teamName: '합성 홈팀', currentMember: true, appearancesByType: { league: 1, tournament: 2, friendly: 2 }, lastPlayedAt: '2026-09-20T00:00:00.000Z' }],
    },
    seasonCounts: [{ season: '2026', played: 5, byType: { league: 1, tournament: 2, friendly: 2 } }],
    tournamentAwards: [], items: boundary.emptyPublic ? [] : type ? allItems.filter((entry) => entry.type === type) : allItems, nextCursor: null,
  };
}
function pageUi(userId = 'fixture-user') {
  return <><AppBackLink fallbackHref={`/users/${userId}`}>기록 뒤로가기</AppBackLink><UserRecordsPageClient userId={userId} /></>;
}
function renderPage(userId = 'fixture-user') { return render(pageUi(userId)); }
// 2026-12-21 — 구분은 탭이 아니라 필터 시트에서 고른다. 필터 버튼의 이름에 지금 고른 구분이 적힌다.
function filterButton() { return screen.getByRole('button', { name: /^기록 필터:/ }); }
function choose(key: keyof typeof labels) {
  fireEvent.click(filterButton());
  fireEvent.click(screen.getByRole('radio', { name: labels[key] }));
  fireEvent.click(screen.getByRole('button', { name: '적용하기' }));
}
function selected(key: keyof typeof labels) {
  const name = filterButton().getAttribute('aria-label') ?? '';
  if (key === 'all') expect(name).toBe('기록 필터: 전체 팀 · 전체 시즌. 바꾸기');
  else if (key === 'personal') expect(name).toContain('개인 매치');
  else expect(name).toContain(` · ${labels[key]} · `);
}
function recordLinks() {
  return screen.getAllByRole('link').filter((link) => /^\/(league-matches|tournaments|team-matches)\//.test(link.getAttribute('href') ?? ''));
}
function currentUrl() { return `${window.location.pathname}${window.location.search}`; }
function currentType() { return new URLSearchParams(window.location.search).get('type'); }
async function traverse(method: 'back' | 'forward') {
  await act(async () => {
    const pop = new Promise<void>((resolve) => window.addEventListener('popstate', () => resolve(), { once: true }));
    window.history[method]();
    await pop;
  });
}

describe('활동 기록 실제 client의 URL·상세 복귀 계약', () => {
  beforeEach(() => {
    __resetNavigationHistoryForTests();
    openColdTab(recordsPath);
    boundary.searchOverride = undefined; boundary.owner = true; boundary.responseUserId = undefined;
    boundary.loading = false; boundary.failed = false; boundary.hasNext = false; boundary.emptyPublic = false;
    boundary.refetch.mockReset(); boundary.more.mockReset();
    boundary.records.mockReset().mockImplementation((userId: string, _season: unknown, type?: TeamRecordCategory, _teamId?: unknown) => ({
      data: boundary.loading ? undefined : { pages: [response(userId, type)] },
      isLoading: boundary.loading, isError: boundary.failed, error: boundary.failed ? new Error('합성 조회 오류') : null,
      refetch: boundary.refetch, hasNextPage: boundary.hasNext, isFetchingNextPage: false, fetchNextPage: boundary.more,
    }));
    boundary.personal.mockReset().mockImplementation((mode: 'joined' | 'created') => ({
      isLoading: false, isError: false, hasNextPage: false,
      data: { pages: [{ items: mode === 'joined' ? [{
        id: 'fixture-personal', title: '합성 개인 매치', startsAt: '2026-09-20T09:00:00.000Z',
        status: 'completed', displayState: 'completed', viewer: { participantStatus: 'active' },
        host: { displayName: '합성 호스트' }, hostParticipates: true,
      }] : [] }] },
    }));
  });

  it.each(['league', 'tournament', 'friendly'] as const)('%s URL 진입의 탭·조회 조건·목록이 일치하고 상세 링크에 출처 꼬리가 없다', (type) => {
    enterFrom('/my', `${recordsPath}?type=${type}`);
    renderPage();
    selected(type);
    expect(boundary.records).toHaveBeenLastCalledWith('fixture-user', undefined, type, undefined);
    expect(recordLinks()).toHaveLength(type === 'league' ? 1 : 2);
    for (const link of recordLinks()) expect(link.getAttribute('href')).toMatch(/^\/[^?#]+$/);
    expect(screen.getByRole('link', { name: '뒤로가기' })).toHaveAttribute('href', '/my');
  });

  it('탭 선택 → 상세로 갔다 실제 뒤로가기로 돌아와도 리그 1건과 마이 복귀를 유지한다', async () => {
    enterFrom('/my', recordsPath);
    const page = renderPage();
    choose('league');
    const listUrl = currentUrl();
    expect(listUrl).toBe(`${recordsPath}?type=league`);
    const detailHref = recordLinks()[0]!.getAttribute('href')!;
    page.unmount();
    window.history.pushState(null, '', detailHref);

    // 상세의 뒤로가기는 선택한 탭이 반영된 목록 주소이고, 바로 앞 항목이라 실제 back 이다.
    const detailBack = render(<AppBackLink fallbackHref="/">상세 뒤로</AppBackLink>);
    expect(screen.getByRole('link', { name: '뒤로가기' })).toHaveAttribute('href', listUrl);
    expect(decideBackAction(listUrl)).toBe('back');
    detailBack.unmount();

    await traverse('back');
    renderPage();
    selected('league'); expect(recordLinks()).toHaveLength(1);
    expect(screen.getByRole('link', { name: '뒤로가기' })).toHaveAttribute('href', '/my');
  });

  it('실제 native Back/Forward 뒤 query snapshot 재렌더가 선택 탭과 조회를 복원한다', async () => {
    window.history.replaceState(null, '', `${recordsPath}?type=league`);
    const page = renderPage();
    window.history.pushState(null, '', `${recordsPath}?type=tournament`);
    page.rerender(pageUi());
    await traverse('back'); page.rerender(pageUi());
    await waitFor(() => selected('league')); expect(recordLinks()).toHaveLength(1);
    await traverse('forward'); page.rerender(pageUi());
    await waitFor(() => selected('tournament')); expect(recordLinks()).toHaveLength(2);
  });

  it('빠른 연속 선택은 현재 query/hash를 보존하며 history 항목을 늘리지 않는다', () => {
    window.history.replaceState(null, '', `${recordsPath}?trace=fixture#records`);
    const pushState = vi.spyOn(window.history, 'pushState');
    renderPage();
    for (const key of ['league', 'friendly', 'tournament', 'all', 'league'] as const) choose(key);
    selected('league'); expect(recordLinks()).toHaveLength(1); expect(currentType()).toBe('league');
    expect(new URLSearchParams(window.location.search).get('trace')).toBe('fixture');
    // 필터를 바꾸는 쪽은 주소만 바꾼다(replaceState) — 항목을 쌓지 않는다. 시트가 열릴 때 앱의 오버레이가 남기는 항목은 필터 변경과 별개다.
    expect(window.location.hash).toBe('#records'); expect(pushState).not.toHaveBeenCalledWith(null, '', expect.stringContaining(recordsPath));
    pushState.mockRestore();
  });

  it('옛 query echo가 늦게 도착해도 마지막 선택을 덮어쓰지 않는다', () => {
    boundary.searchOverride = '';
    const page = renderPage();
    choose('league'); choose('friendly');
    selected('friendly'); expect(currentType()).toBe('friendly'); expect(window.location.pathname).toBe(recordsPath);
    boundary.searchOverride = 'type=league';
    page.rerender(pageUi());
    selected('friendly'); expect(currentType()).toBe('friendly'); expect(recordLinks()).toHaveLength(2);
  });

  it('다른 사용자 route에서는 이전 사용자 선택을 가져오지 않는다', () => {
    const page = renderPage(); choose('league');
    window.history.replaceState(null, '', '/users/fixture-other/records');
    boundary.owner = false;
    page.rerender(pageUi('fixture-other'));
    selected('all'); expect(recordLinks()).toHaveLength(5);
    expect(boundary.records).toHaveBeenLastCalledWith('fixture-other', undefined, undefined, undefined);
    fireEvent.click(filterButton());
    expect(screen.queryByRole('radio', { name: '개인' })).not.toBeInTheDocument();
  });

  it('현재 사용자 본인 확인 후 개인 URL은 실제 기존 내 매치 패널과 꼬리 없는 상세 링크를 사용한다', () => {
    window.history.replaceState(null, '', `${recordsPath}?type=personal`);
    renderPage(); selected('personal');
    expect(screen.getByRole('link', { name: /합성 개인 매치/ })).toBeInTheDocument();
    expect(boundary.personal).toHaveBeenCalledWith('joined'); expect(boundary.personal).toHaveBeenCalledWith('created');
    expect(boundary.records).toHaveBeenLastCalledWith('fixture-user', undefined, undefined, undefined);
    expect(screen.getByRole('link', { name: /합성 개인 매치/ })).toHaveAttribute('href', '/matches/fixture-personal');
  });

  it('타인의 personal URL은 개인 패널을 열거나 내 매치 조회를 시작하지 않는다', () => {
    boundary.owner = false;
    window.history.replaceState(null, '', `${recordsPath}?type=personal`);
    renderPage(); selected('all'); expect(boundary.personal).not.toHaveBeenCalled();
    expect(screen.queryByText('합성 개인 매치')).not.toBeInTheDocument();
  });

  it('본인 미확인 로딩 상태는 personal 패널을 렌더하지 않는다', () => {
    boundary.loading = true;
    window.history.replaceState(null, '', `${recordsPath}?type=personal`);
    renderPage(); expect(boundary.personal).not.toHaveBeenCalled(); expect(screen.queryByRole('button', { name: /^기록 필터:/ })).not.toBeInTheDocument();
  });

  it('이전 사용자 본인 응답으로 새 route의 personal 패널을 열지 않는다', () => {
    boundary.responseUserId = 'fixture-other';
    window.history.replaceState(null, '', `${recordsPath}?type=personal`);
    renderPage(); selected('all'); expect(boundary.personal).not.toHaveBeenCalled();
    fireEvent.click(filterButton()); expect(screen.queryByRole('radio', { name: '개인' })).not.toBeInTheDocument();
    expect(boundary.personal).not.toHaveBeenCalled();
  });

  it.each(['', 'unknown', 'LEAGUE'])('허용하지 않은 type=%s는 전체 대조군을 렌더한다', (type) => {
    window.history.replaceState(null, '', `${recordsPath}?type=${type}`);
    renderPage(); selected('all'); expect(recordLinks()).toHaveLength(5);
    expect(boundary.records).toHaveBeenLastCalledWith('fixture-user', undefined, undefined, undefined);
  });

  it('전체 선택은 type을 제거하고 재마운트에도 전체 5건을 유지한다', () => {
    window.history.replaceState(null, '', `${recordsPath}?type=league`);
    const page = renderPage(); choose('all');
    expect(currentType()).toBeNull(); page.unmount(); renderPage(); selected('all'); expect(recordLinks()).toHaveLength(5);
  });

  it('조회 실패 후 실제 재시도에도 선택과 비공개 안내를 유지한다', () => {
    window.history.replaceState(null, '', `${recordsPath}?type=league`);
    boundary.failed = true;
    const page = renderPage(); fireEvent.click(screen.getByRole('button', { name: '다시 시도하기' }));
    expect(boundary.refetch).toHaveBeenCalledTimes(1); expect(currentType()).toBe('league');
    boundary.failed = false; page.rerender(pageUi());
    selected('league'); expect(screen.getByText('이 기록은 아직 나에게만 보여요')).toBeInTheDocument(); expect(recordLinks()).toHaveLength(1);
  });

  it('주소에 남은 옛 외부 from 꼬리는 뒤로가기 목적지로 쓰지 않고 선택 탭은 유지한다', () => {
    openColdTab(`${recordsPath}?type=league&from=https%3A%2F%2Fevil.example`);
    renderPage(); selected('league');
    expect(screen.getByRole('link', { name: '뒤로가기' })).toHaveAttribute('href', '/users/fixture-user');
  });

  it('주소의 팀·시즌이 그대로 조회 조건이 되고 필터 한 줄에 적힌다', () => {
    window.history.replaceState(null, '', `${recordsPath}?teamId=fixture-team&season=2026&type=league`);
    renderPage();
    expect(boundary.records).toHaveBeenLastCalledWith('fixture-user', '2026', 'league', 'fixture-team');
    expect(filterButton()).toHaveAttribute('aria-label', '기록 필터: 합성 홈팀 · 리그 · 2026 시즌. 바꾸기');
  });

  it('형식이 틀린 시즌·너무 긴 팀 id는 전체로 읽는다', () => {
    window.history.replaceState(null, '', `${recordsPath}?season=abc&teamId=${'x'.repeat(65)}`);
    renderPage();
    expect(boundary.records).toHaveBeenLastCalledWith('fixture-user', undefined, undefined, undefined);
    selected('all');
  });

  it('시트에서 팀·시즌을 고르면 주소(?teamId·season)가 바뀌고 같은 조건으로 다시 조회한다', () => {
    renderPage();
    fireEvent.click(filterButton());
    fireEvent.click(screen.getByRole('button', { name: /^팀:/ }));
    fireEvent.click(screen.getByRole('radio', { name: /^합성 홈팀/ }));
    fireEvent.click(screen.getByRole('button', { name: /^시즌:/ }));
    fireEvent.click(screen.getByRole('radio', { name: /^2026 시즌/ }));
    fireEvent.click(screen.getByRole('button', { name: '적용하기' }));
    const params = new URLSearchParams(window.location.search);
    expect(params.get('teamId')).toBe('fixture-team');
    expect(params.get('season')).toBe('2026');
    expect(boundary.records).toHaveBeenLastCalledWith('fixture-user', '2026', undefined, 'fixture-team');
  });

  it('초기화는 type·teamId·season 을 모두 주소에서 지운다', () => {
    window.history.replaceState(null, '', `${recordsPath}?type=league&teamId=fixture-team&season=2026`);
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: '초기화' }));
    expect(window.location.search).toBe('');
    expect(boundary.records).toHaveBeenLastCalledWith('fixture-user', undefined, undefined, undefined);
  });

  it('개인을 고르면 팀·시즌은 서버 조회에 싣지 않는다 — 개인 매치는 이 응답 밖이다', () => {
    window.history.replaceState(null, '', `${recordsPath}?teamId=fixture-team&season=2026`);
    renderPage();
    choose('personal');
    expect(new URLSearchParams(window.location.search).get('teamId')).toBeNull();
    expect(new URLSearchParams(window.location.search).get('type')).toBe('personal');
    expect(boundary.records).toHaveBeenLastCalledWith('fixture-user', undefined, undefined, undefined);
  });

  it('다른 사람 화면에서 공개된 기록이 하나도 없으면 필터 줄을 그리지 않는다', () => {
    boundary.owner = false;
    boundary.emptyPublic = true;
    renderPage();
    expect(screen.queryByRole('button', { name: /^기록 필터:/ })).not.toBeInTheDocument();
  });

  it('종류 선택 뒤 실제 더 보기 handler와 해당 조회 조건을 유지한다', () => {
    boundary.hasNext = true;
    renderPage(); choose('league'); fireEvent.click(screen.getByRole('button', { name: '더 보기' }));
    expect(boundary.more).toHaveBeenCalledTimes(1); selected('league'); expect(currentType()).toBe('league');
    expect(boundary.records).toHaveBeenLastCalledWith('fixture-user', undefined, 'league', undefined);
  });
});
