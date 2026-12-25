import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HttpResponse, http } from 'msw';
import { setupServer } from 'msw/node';
import { useEffect, useState } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { v1MswHandlers } from '@/test/msw/handlers';
import { __resetNavigationHistoryForTests, currentOriginUrl, installNavigationHistory } from '@/lib/navigation-history';
import { __resetOverlayHistoryForTests } from '@/lib/overlay-history';
import { enterFrom, openColdTab } from '@/test/back-origin';
import type { V1Team, V1TeamDetail } from '@/types/api';
import { TeamDetailPageClient, TeamListPageClient, TeamMembersPageClient } from './teams-client';

const navigation = vi.hoisted(() => ({
  href: '/teams',
  params: new URLSearchParams(),
  navigate: (_href: string, _mode: 'push' | 'replace') => {},
}));
const router = vi.hoisted(() => ({
  push: (href: string) => navigation.navigate(href, 'push'),
  replace: (href: string) => navigation.navigate(href, 'replace'),
  back: () => window.history.back(),
  prefetch: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  usePathname: () => new URL(navigation.href, 'http://localhost').pathname,
  useSearchParams: () => navigation.params,
  useRouter: () => router,
}));

const teamId = '00620e9d-b432-4a59-98ef-68afcac31c8b';
const teamName = 'E2E 알파 A팀';
const teamPath = `/teams/${teamId}`;
const queryString = new URLSearchParams({ q: teamName }).toString();
const searchedHref = `/teams?${queryString}`;
const team: V1Team = {
  id: teamId, teamId, name: teamName, sportName: '풋살', regionName: '서울 강동',
  memberCount: 2, trustState: 'sample', joinPolicy: 'approval_required',
  minLevel: { code: 'novice', name: '초보' }, maxLevel: { code: 'intermediate', name: '중수' },
};
const detail: V1TeamDetail = {
  ...team, teamId, status: 'active', visibility: 'public',
  sport: { sportId: 'sport-futsal', name: '풋살' },
  region: { regionId: 'region-seoul-gangdong', name: '서울 강동' },
  membersVisibilityEnabled: true, canViewMembers: true,
  profile: {
    logoUrl: null, coverImageUrl: null, introduction: null, activityAreaText: null,
    activityDays: [], activityFrequency: null, activityTimeSlots: [], activityTypes: [],
    activityMemo: null, activitySummary: null, skillLevelText: '초보-중수',
    joinPolicy: 'approval_required', memberGoalCount: 20,
  },
  owner: { userId: 'user-1', displayName: '김도윤', profileImageUrl: null },
  membersPreview: [{ membershipId: 'membership-1', userId: 'user-1', displayName: '김도윤', role: 'owner' }],
  managerCount: 0, trust: { trustState: 'sample', score: null },
  viewer: { role: 'none', membershipId: null, joinState: 'none', canRequestJoin: false, disabledReason: 'LOGIN_REQUIRED', manageRoute: null },
};
const allTeams = [team, ...Array.from({ length: 19 }, (_, index) => ({
  ...team, id: `other-${index}`, teamId: `other-${index}`, name: `다른 팀 ${index}`,
}))];
const ok = (data: unknown) => HttpResponse.json({ status: 'success', data, timestamp: '2026-10-06T03:00:00.000Z' });
const server = setupServer(
  http.get('*/api/v1/teams', ({ request }) => {
    const items = new URL(request.url).searchParams.get('query') === teamName ? [team] : allTeams;
    return ok({ items, pageInfo: { totalCount: items.length, nextCursor: null, hasNext: false } });
  }),
  http.get(`*/api/v1/teams/${teamId}`, () => ok(detail)),
  http.get(`*/api/v1/teams/${teamId}/reviews`, () => ok({ bySport: [], highlight: null })),
  // 홈 탭의 팀 일정 달력 — 비회원에게는 서버가 공개 일정만 내려 준다(여기서는 비어 있다).
  http.get(`*/api/v1/teams/${teamId}/schedules`, () => ok({ items: [], pageInfo: { nextCursor: null, hasNext: false } })),
  http.get('*/api/v1/league-matches', () => ok({ items: [], pageInfo: { nextCursor: null, hasNext: false } })),
  // 비회원 "참가 중인 경기 > 대회" 탭(GET /tournaments?kind=tournament&teamId=).
  http.get('*/api/v1/tournaments', () => ok({ items: [], pageInfo: { nextCursor: null, hasNext: false } })),
  http.get('*/api/v1/auth/me', () => HttpResponse.json({ status: 'error', statusCode: 401, code: 'UNAUTHENTICATED', message: '로그인이 필요해요.' }, { status: 401 })),
  ...v1MswHandlers,
);
const clients: QueryClient[] = [];

// Next의 화면 전환만 대체한다 — 이동은 실제 history 로 하고(추적기가 들어온 화면을 기록한다), 화면 쪽은 그 주소를 따라간다.
// 카드 href, API 훅, AppBackLink 클릭 처리는 실제 구현을 쓴다.
function RouteHarness({ initialHref }: { initialHref: string }) {
  const [href, setHref] = useState(initialHref);
  navigation.href = href;
  const location = new URL(href, 'http://localhost');
  navigation.params = new URLSearchParams(location.search);
  navigation.navigate = (target, mode) => {
    if (mode === 'push') window.history.pushState({}, '', target);
    else window.history.replaceState(window.history.state, '', target);
    setHref(target);
  };
  useEffect(() => {
    const follow = () => setHref(`${window.location.pathname}${window.location.search}`);
    window.addEventListener('popstate', follow);
    return () => window.removeEventListener('popstate', follow);
  }, []);
  return (
    <div onClickCapture={(event) => {
      const anchor = event.target instanceof Element ? event.target.closest('a') : null;
      const target = anchor?.getAttribute('href');
      // 뒤로가기 링크는 자체 실제 onClick을 통해 router.back/replace를 실행한다.
      if (!target || anchor?.hasAttribute('data-nav-back')) return;
      event.preventDefault();
      navigation.navigate(target, 'push');
    }}>
      {location.pathname === '/teams' ? <TeamListPageClient />
        : location.pathname.endsWith('/members') ? <TeamMembersPageClient teamId={teamId} />
          : <TeamDetailPageClient teamId={teamId} />}
    </div>
  );
}

/** `origin` 화면에서 `initialHref` 로 들어온 것처럼, 없으면 새 탭의 첫 화면으로 연다. */
function renderRoute(initialHref = '/teams', origin?: string) {
  if (origin) enterFrom(origin, initialHref);
  else {
    openColdTab(initialHref);
    installNavigationHistory();
  }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } } });
  clients.push(client);
  return render(<QueryClientProvider client={client}><RouteHarness initialHref={initialHref} /></QueryClientProvider>);
}

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  server.resetHandlers();
  __resetNavigationHistoryForTests();
  __resetOverlayHistoryForTests();
});
afterAll(() => server.close());

describe('팀 검색 목록 상세 복귀 (MD-QA #24)', () => {
  it.each(['/teams', '/teams?filter=1'])('보존할 조건이 없는 목록의 실제 카드는 기본 상세 경로를 유지한다 (%s)', async (initialHref) => {
    // Given: 기본 목록 또는 필터 시트만 열린 목록에는 보존할 검색·필터 조건이 없어요.
    const rendered = renderRoute(initialHref);
    // When: 실제 API 목록을 받아 카드가 렌더돼요. 시트 뒤 본문도 실제 DOM에서 확인해요.
    await waitFor(() => expect(rendered.container.querySelectorAll('a.tm-team-card')).toHaveLength(20));
    // Then: 상세의 기본 뒤로가기 /teams와 같은 출처를 중복해서 붙이지 않아요.
    expect(rendered.container.querySelector('a.tm-team-card')).toHaveAttribute('href', teamPath);
  });

  it('내 팀에서 들어온 목록도 상세 뒤로가기로 목록에 돌아오고, 목록의 들어온 화면은 그대로다', async () => {
    // Given: 내 팀 화면에서 팀 목록으로 들어왔어요.
    const user = userEvent.setup();
    renderRoute('/teams', '/my/teams');
    const card = await screen.findByRole('link', { name: /E2E 알파 A팀/ });
    expect(card).toHaveAttribute('href', teamPath);
    // When: 실제 카드를 열고 실제 앱 뒤로가기를 눌러요.
    await user.click(card);
    const back = await screen.findByRole('link', { name: '뒤로가기' });
    expect(back).toHaveAttribute('href', '/teams');
    await user.click(back);
    // Then: 목록으로 돌아오고, 목록은 여전히 내 팀에서 들어온 화면이에요.
    await waitFor(() => expect(navigation.href).toBe('/teams'));
    expect(await screen.findByRole('textbox', { name: '팀 검색어' })).toHaveValue('');
    expect(currentOriginUrl()).toBe('/my/teams');
  });

  it.each(['', 'sportId=sport-futsal&regionId=region-seoul-gangdong&sort=latest&levelCodes=novice'])('확정 검색 뒤 상세에서 앱 뒤로가기를 누르면 검색어·조건과 1팀 결과를 보존한다 (%s)', async (filters) => {
    // Given: 검색 전 목록은 20팀이고, 검색 제출 후 q가 실제 URL에 반영돼요.
    const user = userEvent.setup();
    const rendered = renderRoute(filters ? `/teams?${filters}` : '/teams');
    await screen.findByRole('link', { name: /다른 팀 18/ });
    await user.type(screen.getByRole('textbox', { name: '팀 검색어' }), teamName);
    await user.click(screen.getByRole('button', { name: '검색' }));
    const expectedHref = filters ? `/teams?${filters}&${queryString}` : searchedHref;
    await waitFor(() => expect(navigation.href).toBe(expectedHref));
    const card = await screen.findByRole('link', { name: /E2E 알파 A팀/ });
    await waitFor(() => expect(rendered.container.querySelectorAll('.tm-team-card')).toHaveLength(1));
    // When: 실제 상세를 열고 실제 AppBackLink를 클릭해요.
    await user.click(card);
    await user.click(await screen.findByRole('link', { name: '뒤로가기' }));
    // Then: 같은 확정 URL에서 입력과 서버 검색 결과가 복원돼요.
    await waitFor(() => expect(navigation.href).toBe(expectedHref));
    expect(await screen.findByRole('textbox', { name: '팀 검색어' })).toHaveValue(teamName);
    await waitFor(() => expect(rendered.container.querySelectorAll('.tm-team-card')).toHaveLength(1));
    expect(screen.queryByRole('link', { name: /다른 팀 18/ })).not.toBeInTheDocument();
  });

  it('검색 결과에서 들어온 상세의 멤버·프로필·팀매치 링크는 꼬리가 없고, 뒤로가기는 한 칸씩 되돌아간다', async () => {
    // Given: 검색 결과 목록에서 들어온 실제 팀 상세예요.
    renderRoute(teamPath, searchedHref);
    const user = userEvent.setup();
    // 멤버·참가 경기는 정보 탭에 있다(2026-12-18 홈·기록·정보 개편).
    await user.click((await screen.findAllByRole('tab', { name: '정보' }))[0]);
    const memberLink = (await screen.findAllByRole('link', { name: /김도윤/ }))[0];
    expect(memberLink).toHaveAttribute('href', '/users/user-1');
    const matchLink = (await screen.findAllByRole('link', { name: /마포 FC 상대팀 모집/ }))[0];
    expect(matchLink).toHaveAttribute('href', '/team-matches/team-match-1');
    // When: 전체 멤버로 들어가요.
    await user.click((await screen.findAllByRole('link', { name: /1명 더보기/ }))[0]);
    const membersHref = `${teamPath}/members`;
    await waitFor(() => expect(navigation.href).toBe(membersHref));
    // Then: 멤버 프로필 링크도 꼬리가 없고, 뒤로가기는 상세로, 상세의 뒤로가기는 검색 결과로 가요.
    expect(await screen.findByRole('link', { name: /김도윤 팀장/ })).toHaveAttribute('href', '/users/user-1');
    await user.click(screen.getByRole('link', { name: '뒤로가기' }));
    // 정보 탭을 열어 둔 채 나왔으므로 되돌아온 주소에는 그 탭이 남는다(탭은 주소에 기억된다).
    await waitFor(() => expect(navigation.href).toBe(`${teamPath}?tab=info`));
    expect(await screen.findByRole('link', { name: '뒤로가기' })).toHaveAttribute('href', searchedHref);
  });

  it('직접 진입하면(들어온 화면이 없으면) 기본 팀 목록으로 돌아간다', async () => {
    // Given: 새 탭이나 공유 링크로 상세에 바로 들어왔어요.
    renderRoute(teamPath);
    // When: 실제 화면의 뒤로가기를 눌러요.
    await userEvent.setup().click(await screen.findByRole('link', { name: '뒤로가기' }));
    // Then: 기본 목록 20팀을 표시해요.
    await waitFor(() => expect(navigation.href).toBe('/teams'));
    expect(await screen.findByRole('textbox', { name: '팀 검색어' })).toHaveValue('');
    expect(await screen.findByRole('link', { name: /다른 팀 18/ })).toBeInTheDocument();
  });
});
