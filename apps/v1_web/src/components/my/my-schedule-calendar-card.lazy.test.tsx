import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MyScheduleCalendarCard } from './my-schedule-calendar-card';

const monthCardLoaded = vi.fn();
const monthPanelLoaded = vi.fn();

// The factory runs only when the module is first imported.
vi.mock('./my-schedule-month-card', () => {
  monthCardLoaded();
  return { MyScheduleMonthCard: () => <div data-testid="month-card" /> };
});

vi.mock('./my-schedule-month-panel', () => {
  monthPanelLoaded();
  return { MyScheduleMonthPanel: () => <div data-testid="month-panel" /> };
});

vi.mock('@/hooks/use-v1-api', async (original) => ({
  ...(await original<typeof import('@/hooks/use-v1-api')>()),
  useV1MySchedule: () => ({ data: { items: [], nextCursor: null }, isLoading: false, isError: false }),
}));

const renderCard = () => render(
  <QueryClientProvider client={new QueryClient()}>
    <MyScheduleCalendarCard now={new Date('2026-12-05T00:00:00Z')} />
  </QueryClientProvider>,
);

const stubViewport = (wide: boolean) => vi.stubGlobal('matchMedia', (query: string) => ({
  matches: wide && query === '(min-width: 1024px)', addEventListener: () => {}, removeEventListener: () => {},
}));

afterEach(() => vi.unstubAllGlobals());

describe('MyScheduleCalendarCard month chunk', () => {
  it('폰 폭에서는 월 달력 모듈을 불러오지 않고 한 주 카드만 그린다', () => {
    stubViewport(false);
    renderCard();
    expect(screen.getByRole('heading', { name: '이번 주 일정' })).toBeInTheDocument();
    expect(monthCardLoaded).not.toHaveBeenCalled();
    expect(monthPanelLoaded).not.toHaveBeenCalled();
  });

  it('폰 폭에서는 [달력 펼치기]를 누를 때 처음으로 한 달 달력 모듈을 불러온다', async () => {
    stubViewport(false);
    renderCard();
    expect(monthPanelLoaded).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '달력 펼치기' }));
    expect(await screen.findByTestId('month-panel')).toBeInTheDocument();
    expect(monthPanelLoaded).toHaveBeenCalledTimes(1);
    expect(monthCardLoaded).not.toHaveBeenCalled();
  });

  it('넓은 폭에서는 월 달력 모듈을 불러온 뒤 그 카드로 바꾼다', async () => {
    stubViewport(true);
    renderCard();
    expect(await screen.findByTestId('month-card')).toBeInTheDocument();
    expect(monthCardLoaded).toHaveBeenCalledTimes(1);
  });
});
