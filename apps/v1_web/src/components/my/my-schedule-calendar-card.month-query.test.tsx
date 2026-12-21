import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { monthGridRange } from '@/components/teams/team-schedule-calendar.model';
import { createV1QueryClient } from '@/lib/query-client';
import { MyScheduleCalendarCard } from './my-schedule-calendar-card';

const chunk = vi.hoisted(() => {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => { open = resolve; });
  return { opened, open };
});
const requests = vi.hoisted(() => [] as Array<{ path: string; query: { from: string; to: string; limit: number } }>);

vi.mock('@/lib/api-client', async (original) => ({
  ...(await original<typeof import('@/lib/api-client')>()),
  v1Get: async (path: string, query: { from: string; to: string; limit: number }) => {
    requests.push({ path, query });
    return { items: [], nextCursor: null };
  },
}));

// The month card's module resolves only when the test opens the gate, like a chunk still downloading.
vi.mock('./my-schedule-month-card', async (original) => {
  await chunk.opened;
  return original();
});

const NOW = new Date('2026-12-05T00:00:00Z');
const DAY_MS = 86_400_000;

const renderCard = (reveal = true, now = NOW) => {
  const client = createV1QueryClient();
  const tree = (show: boolean) => (
    <QueryClientProvider client={client}>
      <MyScheduleCalendarCard now={now} reveal={show} />
    </QueryClientProvider>
  );
  const view = render(tree(reveal));
  return { ...view, setReveal: (show: boolean) => view.rerender(tree(show)) };
};

beforeEach(() => {
  requests.length = 0;
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === '(min-width: 1024px)', addEventListener: () => {}, removeEventListener: () => {},
  }));
});
afterEach(() => vi.unstubAllGlobals());

describe('MyScheduleCalendarCard on a wide screen while the month chunk loads', () => {
  it('holds the slot with a month-sized skeleton, never the week card, and requests only the month range', async () => {
    const { container, setReveal } = renderCard(false);
    // Not revealed yet: nothing is drawn, but the month request is already on its way.
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(container.querySelector('.tm-my-month')).toBeNull();

    setReveal(true);
    expect(await screen.findByText('내 일정을 불러오는 중이에요.')).toBeInTheDocument();
    expect(container.querySelector('.tm-my-month .tm-my-month-skeleton-grid')).not.toBeNull();
    expect(screen.queryByRole('heading', { name: '이번 주 일정' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '다음 주' })).not.toBeInTheDocument();

    // One request, covering the whole month grid — a week-range request would span 7 days.
    const expected = monthGridRange('2026-12-05');
    expect(requests).toEqual([{ path: '/me/schedule', query: { from: expected.from, to: expected.to, limit: 100 } }]);
    expect((Date.parse(requests[0].query.to) - Date.parse(requests[0].query.from)) / DAY_MS).toBeGreaterThan(27);
  }, 30_000);

  // The grid column of the real card is 4, 5 or 6 weeks tall; the placeholder must be as tall as that month's card.
  it.each([
    ['2027-02-10T00:00:00Z', 4],
    ['2026-12-05T00:00:00Z', 5],
    ['2027-05-15T00:00:00Z', 6],
  ])('sizes the skeleton grid for the month of %s to %i weeks', async (isoNow, weeks) => {
    const { container } = renderCard(true, new Date(isoNow));
    await screen.findByText('내 일정을 불러오는 중이에요.');
    const grid = container.querySelector<HTMLElement>('.tm-my-month-skeleton-grid');
    expect(grid?.style.getPropertyValue('--weeks')).toBe(String(weeks));
    // Same frame as the real card, so the placeholder's margins and gaps match too.
    expect(container.querySelector('.tm-my-month .tm-team-cal .tm-my-month-skeleton-head')).not.toBeNull();
  }, 30_000);

  // Opens the chunk gate: keep it after the tests that need the chunk still loading.
  it('hands the request it started to the month card instead of issuing a second one', async () => {
    renderCard();
    await waitFor(() => expect(requests).toHaveLength(1));

    chunk.open();
    expect(await screen.findByRole('heading', { name: '내 일정' }, { timeout: 8000 })).toBeInTheDocument();
    expect(await screen.findByText('이 날은 일정이 없어요')).toBeInTheDocument();
    expect(requests).toHaveLength(1);
  }, 30_000);
});
