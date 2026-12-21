import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useMyScheduleMonthPreload } from './my-schedule-calendar-card';

const monthCardLoaded = vi.fn();

// The factory runs only when the module is first imported.
vi.mock('./my-schedule-month-card', () => {
  monthCardLoaded();
  return { MyScheduleMonthCard: () => null };
});

const stubViewport = (wide: boolean) => vi.stubGlobal('matchMedia', (query: string) => ({
  matches: wide && query === '(min-width: 1024px)', addEventListener: () => {}, removeEventListener: () => {},
}));

afterEach(() => vi.unstubAllGlobals());

describe('useMyScheduleMonthPreload', () => {
  it('does not touch the month chunk on a phone', () => {
    stubViewport(false);
    renderHook(() => useMyScheduleMonthPreload());
    expect(monthCardLoaded).not.toHaveBeenCalled();
  });

  it('downloads the month chunk on a wide screen before any calendar is rendered', async () => {
    stubViewport(true);
    renderHook(() => useMyScheduleMonthPreload());
    await vi.waitFor(() => expect(monthCardLoaded).toHaveBeenCalledTimes(1));
  });
});
