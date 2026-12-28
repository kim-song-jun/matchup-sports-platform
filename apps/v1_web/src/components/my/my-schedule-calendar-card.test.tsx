import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { V1MyScheduleItem } from '@/types/api';
import { MyScheduleCalendarCard } from './my-schedule-calendar-card';

const item = (id: string, teamName: string, startAt: string): V1MyScheduleItem => ({
  id, teamId: `team-${id}`, teamName, myRole: 'member', myAttendanceStatus: null,
  title: `훈련 ${id}`, type: 'TRAINING', startAt, endAt: new Date(Date.parse(startAt) + 3600000).toISOString(),
  timezone: 'Asia/Seoul', capacity: null, rsvpDeadlineAt: null, visibility: 'TEAM', state: 'SCHEDULED', version: 1,
  teamMatchId: null, linkedMatch: null, matchConfirmed: null, goingCount: 0, waitlistedCount: 0,
});

vi.mock('@/hooks/use-v1-api', async (original) => ({
  ...(await original<typeof import('@/hooks/use-v1-api')>()),
  useV1MySchedule: () => ({
    data: { items: [item('a', '한강 로버스', '2026-12-05T10:00:00Z'), item('b', '마포 레인저스', '2026-12-12T10:00:00Z')], nextCursor: null },
    isLoading: false,
    isError: false,
  }),
}));

// 2026-12-05 는 토요일 — 이번 주는 11/30(월)~12/6(일).
const renderCard = () => render(
  <QueryClientProvider client={new QueryClient()}>
    <MyScheduleCalendarCard now={new Date('2026-12-05T00:00:00Z')} />
  </QueryClientProvider>,
);

describe('MyScheduleCalendarCard', () => {
  it('넓은 화면에서는 한 주 대신 월 달력을 보인다', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(min-width: 1024px)', addEventListener: () => {}, removeEventListener: () => {},
    }));
    renderCard();
    // The month card is a lazy chunk; its first import transforms the whole calendar module.
    expect(await screen.findByRole('heading', { name: '내 일정' }, { timeout: 8000 })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: '날짜 고르기' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '다음 주' })).not.toBeInTheDocument();
    // 12/5(오늘)의 일정과 다가오는 12/12 일정이 상세로 이어지는 줄로 나온다.
    expect(screen.getByRole('link', { name: /훈련 a/ })).toHaveAttribute('href', '/teams/team-a/schedules/a');
    expect(screen.getByRole('link', { name: /훈련 b/ })).toHaveAttribute('href', '/teams/team-b/schedules/b');
    vi.unstubAllGlobals();
  });

  it('이번 주 일정만 보이고, 화살표로 주를 넘기고 「이번 주로」 없이 되돌아온다', () => {
    renderCard();
    expect(screen.getByRole('heading', { name: '이번 주 일정' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /훈련 a/ })).toHaveAttribute('href', '/teams/team-a/schedules/a');
    expect(screen.queryByRole('link', { name: /훈련 b/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '다음 주' }));
    expect(screen.getByRole('heading', { name: '12/7 ~ 12/13' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /훈련 b/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '이전 주' }));
    expect(screen.getByRole('heading', { name: '이번 주 일정' })).toBeInTheDocument();
  });

  it('왼쪽으로 밀면 다음 주, 오른쪽으로 밀면 이전 주이고 짧게 흔들리면 그대로다', () => {
    const { container } = renderCard();
    const strip = container.querySelector('.tm-my-week-strip') as HTMLElement;
    // jsdom 에는 PointerEvent 가 없어 clientX 가 빠진다 — 같은 이름의 MouseEvent 로 보낸다.
    const drag = (from: number, to: number) => {
      fireEvent(strip, new MouseEvent('pointerdown', { bubbles: true, clientX: from }));
      fireEvent(strip, new MouseEvent('pointerup', { bubbles: true, clientX: to }));
    };

    drag(200, 180);
    expect(screen.getByRole('heading', { name: '이번 주 일정' })).toBeInTheDocument();
    drag(200, 100);
    expect(screen.getByRole('heading', { name: '12/7 ~ 12/13' })).toBeInTheDocument();
    drag(100, 200);
    drag(100, 200);
    expect(screen.getByRole('heading', { name: '11/23 ~ 11/29' })).toBeInTheDocument();

    expect(screen.getByText('이 날은 일정이 없어요')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '이번 주로' }));
    expect(screen.getByRole('heading', { name: '이번 주 일정' })).toBeInTheDocument();
  });

  it('폰에서는 접힌 채로 시작하고, [달력 펼치기]로 한 달 달력을 열어 고른 날 일정을 본 뒤 [달력 접기]로 고른 날의 주로 돌아온다', async () => {
    renderCard();
    const expand = screen.getByRole('button', { name: '달력 펼치기' });
    expect(expand).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('button', { name: /^12월 12일/ })).not.toBeInTheDocument();

    fireEvent.click(expand);
    // The month panel is a lazy chunk; its first import transforms the whole calendar module.
    expect(await screen.findByRole('group', { name: '날짜 고르기' }, { timeout: 8000 })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '내 일정' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '다음 주' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '달력 접기' })).toHaveAttribute('aria-expanded', 'true');
    // 처음 고른 날은 오늘(12/5) — 그날 일정만 나온다.
    expect(screen.getByRole('heading', { name: /^오늘 · / })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /훈련 a/ })).toHaveAttribute('href', '/teams/team-a/schedules/a');
    expect(screen.queryByRole('link', { name: /훈련 b/ })).not.toBeInTheDocument();

    // 다른 날을 고르면 그날 일정으로 바뀐다.
    fireEvent.click(screen.getByRole('button', { name: /^12월 12일/ }));
    expect(screen.getByRole('link', { name: /훈련 b/ })).toHaveAttribute('href', '/teams/team-b/schedules/b');
    expect(screen.queryByRole('link', { name: /훈련 a/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '달력 접기' }));
    expect(screen.getByRole('heading', { name: '12/7 ~ 12/13' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '다음 주' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '달력 펼치기' })).toHaveAttribute('aria-expanded', 'false');
  });

  it('접힌 상태에서도 날짜를 누르면 그날 일정이 나오고, 고른 날은 펼치고 접어도 유지된다', async () => {
    renderCard();
    expect(screen.getByRole('heading', { name: /^오늘 · / })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^12월 3일/ }));
    expect(screen.getByRole('button', { name: /^12월 3일/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('heading', { name: '12월 3일 (목)' })).toBeInTheDocument();
    expect(screen.getByText('이 날은 일정이 없어요')).toBeInTheDocument();
    // 그 주의 다른 일정은 고른 날 아래에 남는다.
    expect(screen.getByRole('heading', { name: '이번 주 다른 일정' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '달력 펼치기' }));
    expect(await screen.findByRole('group', { name: '날짜 고르기' }, { timeout: 8000 })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /^12월 12일/ }, { timeout: 8000 })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^12월 3일/ })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: /^12월 12일/ }));

    fireEvent.click(screen.getByRole('button', { name: '달력 접기' }));
    expect(screen.getByRole('heading', { name: '12/7 ~ 12/13' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^12월 12일/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('link', { name: /훈련 b/ })).toBeInTheDocument();
  });

  it('공휴일은 한 주 줄과 펼친 달력 모두 일요일처럼 빨갛고, 이름은 읽기 라벨과 고른 날 제목에 나온다(2026-12-22 A안)', async () => {
    renderCard();
    for (let i = 0; i < 3; i += 1) fireEvent.click(screen.getByRole('button', { name: '다음 주' }));
    expect(screen.getByRole('heading', { name: '12/21 ~ 12/27' })).toBeInTheDocument();
    const cell = (n: number) => screen.getByRole('button', { name: new RegExp(`^12월 ${n}일`) });
    expect(cell(25)).toHaveClass('is-holiday');
    expect(cell(25)).toHaveAccessibleName('12월 25일 (금), 성탄절, 일정 없음');
    expect(cell(27)).toHaveClass('is-sunday');
    expect(cell(24)).not.toHaveClass('is-holiday');

    fireEvent.click(screen.getByRole('button', { name: '달력 펼치기' }));
    const christmas = await screen.findByRole('button', { name: /^12월 25일 \(금\), 성탄절/ }, { timeout: 8000 });
    expect(christmas).toHaveClass('is-holiday');
    fireEvent.click(christmas);
    expect(screen.getByRole('heading', { name: '12월 25일 (금) · 성탄절' })).toBeInTheDocument();
  });

  it('넓은 화면 월 달력도 고른 공휴일의 이름을 제목에 붙인다', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(min-width: 1024px)', addEventListener: () => {}, removeEventListener: () => {},
    }));
    renderCard();
    const christmas = await screen.findByRole('button', { name: /^12월 25일 \(금\), 성탄절/ }, { timeout: 8000 });
    fireEvent.click(christmas);
    expect(screen.getByRole('heading', { name: '12월 25일 (금) · 성탄절' })).toBeInTheDocument();
    vi.unstubAllGlobals();
  });

  it('? 를 누르면 점 색 설명이 열리고, 더보기는 전체 일정으로 간다', () => {
    renderCard();
    expect(screen.queryByLabelText('일정 종류 색')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '내 일정 설명' }));
    expect(screen.getByLabelText('일정 종류 색')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '내 일정 전체 보기' })).toHaveAttribute('href', '/my/schedule');
  });
});
