import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearStoredV1Session } from '@/lib/session-storage';
import { toTeamMatch } from '@/components/team-matches/team-matches.card-model';
import { getTeamMatchDetailViewModel } from '@/components/team-matches/team-matches.view-model';
import type { V1Home, V1TeamMatch } from '@/types/api';
import { toHomeModel, withoutHomeContent } from './home-client-model';
import { HomeMatchFeed } from './home-match-feed';
import { getHomeViewModel } from './home.view-model';

vi.mock('next/navigation', () => ({
  usePathname: () => '/home',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));

const MATCH_ID = '87328d95-dae5-4548-918f-7954a24b7fcd';
const NOW = '2026-10-08T00:00:00.000Z';
const DATES = [
  ['2026-10-09T14:02:00.000Z', '10월 9일 (금)', '23:02'],
  ['2026-10-09T15:02:00.000Z', '10월 10일 (토)', '00:02'],
  ['2026-10-09T07:02:00-07:00', '10월 9일 (금)', '23:02'],
  ['2026-10-10T00:02:00+09:00', '10월 10일 (토)', '00:02'],
] as const;
function teamMatch(startsAt: string): V1TeamMatch {
  return { id: MATCH_ID, teamMatchId: MATCH_ID, title: 'UTC 경계 친선전',
    sportName: '풋살', sport: { sportId: 'futsal', name: '풋살' },
    placeName: '합성 경기장', place: { name: '합성 경기장', address: null, latitude: null, longitude: null, provider: null, providerPlaceId: null },
    hostTeam: { teamId: 'host-team', name: '현재 경기의 팀' },
    startsAt, endsAt: '2026-10-10T14:59:00.000Z', capacityText: '2/12', status: 'recruiting',
    imageUrl: '/uploads/current-match.webp', listImageUrl: '/uploads/current-list.webp' };
}
function homeModel(home: V1Home = {}) {
  return toHomeModel({ viewer: { authenticated: true, displayName: '합성 사용자', onboardingStatus: 'completed' }, ...home },
    withoutHomeContent(getHomeViewModel()), 0);
}

let startsAt: string = DATES[0][0];
const teamRequests: URL[] = [];
const clients: QueryClient[] = [];
const ok = (data: unknown) => HttpResponse.json({ status: 'success', data, timestamp: NOW });
const server = setupServer(
  http.get('*/api/v1/team-matches', ({ request }) => {
    teamRequests.push(new URL(request.url));
    return ok({ items: [teamMatch(startsAt)], pageInfo: { hasNext: false, nextCursor: null } });
  }),
  http.get('*/api/v1/tournaments', () => ok({ items: [], pageInfo: { hasNext: false, nextCursor: null } })),
  http.get('*/api/v1/league-matches', () => ok({ items: [] })),
  http.get('*/api/v1/auth/me', () => ok({})),
  http.get('*/api/v1/rental/status', () => ok({ enabled: false })),
  http.get('*/api/v1/matches', () => ok({ items: [], pageInfo: { hasNext: false, nextCursor: null } })),
  http.get('*/api/v1/master/*', () => ok({ items: [] })),
  http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })),
);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1');
  clearStoredV1Session();
  startsAt = DATES[0][0];
  teamRequests.length = 0;
  server.listen({ onUnhandledRequest: 'error' });
});
afterEach(() => {
  cleanup();
  for (const client of clients.splice(0)) client.clear();
  server.resetHandlers();
  server.close();
  clearStoredV1Session();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe('MD-QA #58 실제 홈 날짜 소비자와 상세 계약', () => {
  it('formatter를 대체하지 않은 실제 프로세스 시간대를 확인한다', () => {
    const timezone = process.env.TZ;
    expect(['UTC', 'America/Los_Angeles', 'Asia/Seoul']).toContain(timezone);
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(timezone);
    expect(new Date(DATES[0][0]).getHours()).toBe(timezone === 'UTC' ? 14 : timezone === 'Asia/Seoul' ? 23 : 7);
  });

  it('공지·팝업도 같은 KST 날짜를 소비한다', () => {
    const [input, date] = DATES[1];
    const model = homeModel({
      notices: [{ noticeId: 'notice-1', title: '공지', publishedAt: input }],
      popup: { popupId: 'popup-1', title: '팝업', body: '본문', targetScreens: ['home'], publishedAt: input, linkUrl: null, linkLabel: null } });
    expect.soft(model.notices[0].trailing).toBe(date);
    expect.soft(model.popup?.trailing).toBe(date);
  });

  it.each(DATES)('홈 날짜별 목록은 팀매치 %s를 상세 model과 같은 KST %s %s 시각으로 표시한다', async (input, date, time) => {
    startsAt = input;
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    clients.push(client);
    const detail = toTeamMatch(teamMatch(input), getTeamMatchDetailViewModel().match);
    expect(detail).toMatchObject({ id: MATCH_ID, date, time });
    render(<QueryClientProvider client={client}><HomeMatchFeed /></QueryClientProvider>);
    const link = await screen.findByRole('link', { name: /UTC 경계 친선전/ });
    expect(link).toHaveAttribute('href', `/team-matches/${MATCH_ID}`);
    expect(within(link).getByText(time)).toBeVisible();
    expect(teamRequests).toHaveLength(1);
    expect(Object.fromEntries(teamRequests[0].searchParams)).toMatchObject({ date: '2026-10-08', kind: 'friendly' });
  });
});
