import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { V1AdminOpsLauncherItem, V1TournamentStatus } from '@/types/api';
import { TournamentOpsPickerClient } from './tournament-ops-picker-client';

const nav = vi.hoisted(() => ({ replace: vi.fn(), search: '' }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: nav.replace, push: vi.fn(), back: vi.fn() }),
  usePathname: () => '/admin/ops/tournaments',
  useSearchParams: () => new URLSearchParams(nav.search),
}));

const kst = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+09:00`).toISOString();

function tournamentItem(
  id: string,
  title: string,
  status: V1TournamentStatus,
  startsAt: string | null,
  hasTodayGame = false,
  endsAt: string | null = null,
): V1AdminOpsLauncherItem {
  return {
    id,
    kind: 'tournament',
    title,
    venue: null,
    status,
    startsAt,
    endsAt,
    runnable: !['draft', 'completed', 'cancelled'].includes(status),
    hasTodayGame,
  };
}

const LEAGUE_STATE = {
  draft: 'draft',
  open: 'draft',
  closed: 'draft',
  in_progress: 'active',
  on_hold: 'on_hold',
  completed: 'completed',
  cancelled: 'completed',
} as const;

function leagueItem(
  id: string,
  title: string,
  status: keyof typeof LEAGUE_STATE,
  startsAt: string,
  endsAt: string,
  hasTodayGame = false,
): V1AdminOpsLauncherItem {
  return {
    id,
    kind: 'league',
    title,
    venue: null,
    status,
    state: LEAGUE_STATE[status],
    startsAt,
    endsAt,
    runnable: LEAGUE_STATE[status] === 'active',
    hasTodayGame,
  };
}

const TODAY_TOURNAMENT = tournamentItem('t-today', '겨울 풋살컵', 'in_progress', kst('2026-12-20', '09:00'), true);
const OPEN_TOURNAMENT = tournamentItem('t-open', '봄 풋살컵', 'open', kst('2027-03-01', '10:00'), false);
const SPAN_TOURNAMENT = tournamentItem('t-span', '장기 대회', 'in_progress', kst('2026-12-18', '09:00'), false, kst('2026-12-22', '18:00'));
const DRAFT_TOURNAMENT = tournamentItem('t-draft', '초안 대회', 'draft', kst('2026-12-20', '09:00'), false);
const ACTIVE_LEAGUE = leagueItem('l-active', '마포 주말 리그', 'in_progress', '2026-09-30T00:00:00.000Z', '2027-03-01T00:00:00.000Z', false);
const DRAFT_LEAGUE = leagueItem('l-draft', '준비 중 리그', 'draft', '2026-11-01T00:00:00.000Z', '2027-03-01T00:00:00.000Z', false);

let launcherItems: V1AdminOpsLauncherItem[];
let launcherTodayKey: string;
let failLauncher: boolean;
const requestedUrls: string[] = [];

const ok = (data: unknown) => HttpResponse.json({ status: 'success', timestamp: 't', data });

const server = setupServer(
  http.get('*/api/v1/admin/ops/launcher', ({ request }) => {
    requestedUrls.push(new URL(request.url).pathname);
    if (failLauncher) {
      return HttpResponse.json(
        { status: 'error', statusCode: 500, code: 'INTERNAL_ERROR', message: '서버가 응답하지 못했어요.' },
        { status: 500 },
      );
    }
    return ok({ todayKey: launcherTodayKey, items: launcherItems });
  }),
  http.post('*/api/v1/logs/client-error', () => ok(null)),
);

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
});
afterAll(() => server.close());

beforeEach(() => {
  nav.replace.mockReset();
  nav.search = '';
  requestedUrls.length = 0;
  failLauncher = false;
  launcherTodayKey = '2026-12-20';
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1');
  launcherItems = [
    OPEN_TOURNAMENT,
    TODAY_TOURNAMENT,
    SPAN_TOURNAMENT,
    DRAFT_TOURNAMENT,
    DRAFT_LEAGUE,
    ACTIVE_LEAGUE,
  ];
});

function renderPicker() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <TournamentOpsPickerClient />
    </QueryClientProvider>,
  );
}

function linkTargets(name: RegExp): string[] {
  return screen.queryAllByRole('link', { name }).map((link) => link.getAttribute('href') ?? '');
}

const todaySection = () => screen.getByRole('region', { name: /오늘 경기 있는 대회·리그/ });
const allSection = () => screen.getByRole('region', { name: /^전체/ });

describe('TournamentOpsPickerClient (single-request /admin/ops/launcher)', () => {
  it('단일 /admin/ops/launcher 요청 1회로 오늘 경기·전체 목록을 모두 렌더링하고, 오늘 경기 없는 항목은 전체에만 둔다', async () => {
    renderPicker();

    const today = await screen.findByRole('region', { name: '오늘 경기 있는 대회·리그 1' });
    expect(within(today).getAllByText('겨울 풋살컵').length).toBeGreaterThan(0);
    expect(within(today).queryByText('장기 대회')).not.toBeInTheDocument();
    expect(within(today).queryByText('봄 풋살컵')).not.toBeInTheDocument();
    expect(within(allSection()).getAllByText('장기 대회').length).toBeGreaterThan(0);
    expect(within(allSection()).getAllByText('봄 풋살컵').length).toBeGreaterThan(0);
    expect(screen.getByText(/2026\. 12\. 20\.\(일\)/)).toBeInTheDocument();
    // 20~176회 워터폴 없이 정확히 1회 요청
    expect(requestedUrls).toEqual(['/api/v1/admin/ops/launcher']);
  });

  it('오늘 경기가 있는 대회·리그가 8곳을 넘어도 상한 없이 전부 표시한다', async () => {
    launcherItems = Array.from({ length: 12 }, (_, i) =>
      tournamentItem(`t-many-${i}`, `동시 대회 ${i}`, 'in_progress', kst('2026-12-20', '09:00'), true),
    );
    renderPicker();

    const today = await screen.findByRole('region', { name: '오늘 경기 있는 대회·리그 12' });
    expect(within(today).getAllByText(/동시 대회/)).toHaveLength(12);
    expect(screen.queryByText(/8곳까지예요/)).not.toBeInTheDocument();
    expect(requestedUrls).toEqual(['/api/v1/admin/ops/launcher']);
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it('상태 필터 칩으로 대회·리그를 걸러 볼 수 있고, 모집 중·보류·완료(취소 대회 제외) 규칙을 유지한다', async () => {
    launcherItems = [
      ...launcherItems,
      tournamentItem('t-done', '지난 대회', 'completed', kst('2026-10-01', '10:00'), false),
      tournamentItem('t-cancelled', '취소 대회', 'cancelled', kst('2026-10-01', '10:00'), false),
      leagueItem('l-open', '모집 리그', 'open', '2026-11-01T00:00:00.000Z', '2027-03-01T00:00:00.000Z'),
      leagueItem('l-hold', '보류 리그', 'on_hold', '2026-11-01T00:00:00.000Z', '2027-03-01T00:00:00.000Z'),
      leagueItem('l-cancelled', '남은 리그', 'cancelled', '2026-10-01T00:00:00.000Z', '2026-10-02T00:00:00.000Z'),
    ];
    const user = userEvent.setup();
    renderPicker();
    await screen.findByRole('region', { name: '오늘 경기 있는 대회·리그 1' });

    await user.click(screen.getByRole('button', { name: '모집 중' }));
    expect(within(allSection()).getAllByText('봄 풋살컵').length).toBeGreaterThan(0);
    expect(within(allSection()).getAllByText('모집 리그').length).toBeGreaterThan(0);
    expect(within(allSection()).queryByText('초안 대회')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '보류' }));
    expect(within(allSection()).getAllByText('보류 리그').length).toBeGreaterThan(0);
    expect(within(allSection()).queryByText('모집 리그')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '완료' }));
    expect(within(allSection()).getAllByText('지난 대회').length).toBeGreaterThan(0);
    expect(within(allSection()).getAllByText('남은 리그').length).toBeGreaterThan(0);
    expect(within(allSection()).queryByText('취소 대회')).not.toBeInTheDocument();
  });

  it('오늘 경기가 있는 곳이 하나뿐이면 그 운영 보드를 바로 열고, ?pick=1 이거나 둘 이상이면 머문다', async () => {
    const { unmount } = renderPicker();
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith('/admin/live/t-today/operations'));
    unmount();

    nav.replace.mockReset();
    nav.search = 'pick=1';
    const r2 = renderPicker();
    await screen.findByRole('region', { name: '오늘 경기 있는 대회·리그 1' });
    expect(nav.replace).not.toHaveBeenCalled();
    r2.unmount();

    nav.search = '';
    launcherItems = [
      TODAY_TOURNAMENT,
      leagueItem('l-active', '마포 주말 리그', 'in_progress', '2026-09-30T00:00:00.000Z', '2027-03-01T00:00:00.000Z', true),
    ];
    renderPicker();
    await screen.findByRole('region', { name: '오늘 경기 있는 대회·리그 2' });
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it('이름 검색이 오늘 묶음과 전체 묶음을 즉시 모두 거르고, 대회·리그 링크와 알약 규칙을 지킨다', async () => {
    launcherItems = [
      TODAY_TOURNAMENT,
      tournamentItem('t-closed', '여름 풋살컵', 'closed', kst('2027-06-01', '10:00')),
      leagueItem('l-active', '마포 주말 리그', 'in_progress', '2026-09-30T00:00:00.000Z', '2027-03-01T00:00:00.000Z', true),
    ];
    const user = userEvent.setup();
    renderPicker();
    await screen.findByRole('region', { name: '오늘 경기 있는 대회·리그 2' });

    expect(linkTargets(/마포 주말 리그 운영 보드 열기/).every((href) => href === '/admin/live/l-active/operations')).toBe(true);
    const closedRow = within(allSection()).getAllByText('여름 풋살컵')[0].closest('tr') as HTMLElement;
    expect(within(closedRow).getByText('접수 마감')).toBeInTheDocument();

    await user.type(screen.getByRole('searchbox', { name: '대회·리그 이름으로 찾기' }), '마포');
    expect(within(todaySection()).queryByText('겨울 풋살컵')).not.toBeInTheDocument();
    expect(within(todaySection()).getAllByText('마포 주말 리그').length).toBeGreaterThan(0);
    expect(screen.getByRole('region', { name: /^전체 1/ })).toBeInTheDocument();
  });

  it('런처 요청이 실패하면 오류와 다시 시도하기 버튼을 보여 주고 자동 이동하지 않는다', async () => {
    failLauncher = true;
    renderPicker();

    expect(await screen.findByRole('alert')).toHaveTextContent('서버가 응답하지 못했어요.');
    expect(screen.getByRole('button', { name: '다시 시도하기' })).toBeInTheDocument();
    expect(linkTargets(/운영 보드 열기/)).toEqual([]);
    expect(nav.replace).not.toHaveBeenCalled();
  });
});
