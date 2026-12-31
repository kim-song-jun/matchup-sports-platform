import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useRef, useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { CompetitionDiscoveryFilters } from '@/lib/competition-discovery';
import { CompetitionDatePicker } from './competition-date-picker';

const tournaments = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/use-v1-api', () => ({ useV1AllTournaments: tournaments }));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-29T03:00:00Z'));
  // 1월 2일 0시(KST)에 시작해 18일까지 이어지는 대회.
  tournaments.mockReturnValue({ data: [{ id: 'long', scheduledAt: '2027-01-01T15:00:00.000Z', scheduledEndAt: '2027-01-18T09:00:00.000Z' }, { id: 'undated', scheduledAt: null }] });
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

const onPick = vi.fn();
/** 목록처럼 날짜가 바뀔 때마다 다시 마운트한다. */
function Picker({ initial = {} }: { initial?: Partial<CompetitionDiscoveryFilters> }) {
  const [filters, setFilters] = useState<CompetitionDiscoveryFilters>({ kind: 'league', sportId: 'sport-1', ...initial });
  const [open, setOpen] = useState(false);
  const picked = useRef(false);
  return <CompetitionDatePicker key={filters.dateFrom ?? 'all'} filters={filters} calendarOpen={open} onCalendarOpen={setOpen} picked={picked}
    onPick={(day) => { onPick(day); setFilters({ ...filters, dateFrom: day, dateTo: day }); }} />;
}
const pressed = () => screen.getAllByRole('button', { pressed: true }).map((button) => button.textContent);

it('처음은 전체이고, 하루를 고르거나 풀면 알리고 초점을 누른 자리에 둔다', () => {
  render(<Picker />);
  expect(pressed()).toEqual(['전체']);
  expect(document.body).toHaveFocus();
  fireEvent.click(screen.getByRole('button', { name: /^수\s*30/ }));
  expect(onPick).toHaveBeenLastCalledWith('2026-12-30');
  expect(screen.getByRole('button', { pressed: true })).toHaveFocus();
  // 고른 날을 다시 누르면 홈의 날짜 줄처럼 풀린다.
  fireEvent.click(screen.getByRole('button', { pressed: true }));
  expect(onPick).toHaveBeenLastCalledWith(undefined);
  expect(pressed()).toEqual(['전체']);
});

it('점은 지금 조건에 맞는 대회·리그가 시작하는 날에만 찍는다', () => {
  render(<Picker />);
  expect(tournaments).toHaveBeenLastCalledWith({ kind: 'league', sportId: 'sport-1', dateFrom: '2026-12-29', dateTo: undefined });
  expect(screen.getAllByRole('button', { name: /일정 있음/ }).map((button) => button.querySelector('strong')?.textContent)).toEqual(['2']);
});

it('달력에서 2주 밖의 날을 고르면 달력은 열린 채고, 닫으면 줄 끝에 달과 함께 남는다', () => {
  render(<Picker />);
  fireEvent.click(screen.getByRole('button', { name: '달력에서 날짜 고르기' }));
  const day = (name: RegExp) => within(screen.getByRole('group', { name: '날짜 고르기' })).getByRole('button', { name });
  expect(screen.getByRole('button', { name: '이전 달' })).toBeDisabled();
  expect(screen.getByRole('button', { name: '다음 달' })).toHaveFocus();
  expect(day(/12월 28일/)).toBeDisabled();
  expect(day(/12월 29일.*오늘/)).toBeEnabled();
  fireEvent.click(screen.getByRole('button', { name: '다음 달' }));
  expect(day(/1월 2일.*시작하는 대회/)).toBeInTheDocument();
  expect(day(/1월 3일/)).not.toHaveAccessibleName(/시작하는/);
  fireEvent.click(screen.getByRole('button', { name: '다음 달' }));
  fireEvent.click(day(/2월 10일/));
  expect(onPick).toHaveBeenLastCalledWith('2027-02-10');
  expect(day(/2월 10일/)).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(screen.getByRole('button', { name: '달력 닫기' }));
  expect(pressed()).toEqual(['2월10']);
  expect(screen.getByRole('button', { pressed: true })).toHaveFocus();
});
