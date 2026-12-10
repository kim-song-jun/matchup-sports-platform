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
    data: { items: [item('past', '지난 팀', '2026-12-03T10:00:00Z'), item('a', '한강 로버스', '2026-12-05T10:00:00Z'), item('b', '마포 레인저스', '2026-12-12T10:00:00Z')], nextCursor: null },
    isLoading: false,
    isError: false,
  }),
}));

describe('MyScheduleCalendarCard', () => {
  it('점 범례 줄은 없고, 내 일정 옆 ? 를 누르면 설명이 열린다', () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MyScheduleCalendarCard now={new Date('2026-12-05T00:00:00Z')} />
      </QueryClientProvider>,
    );
    expect(screen.queryByLabelText('일정 종류 색')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '내 일정 설명' }));
    expect(screen.getByLabelText('일정 종류 색')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '내 일정 설명' }));
    expect(screen.queryByLabelText('일정 종류 색')).not.toBeInTheDocument();
  });

  it('오늘 일정을 그 팀 이름·링크와 함께 보이고, 날짜를 고르면 그 날 일정으로 바뀐다', () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MyScheduleCalendarCard now={new Date('2026-12-05T00:00:00Z')} />
      </QueryClientProvider>,
    );
    expect(screen.getByRole('link', { name: /훈련 a/ })).toHaveAttribute('href', '/teams/team-a/schedules/a');
    expect(screen.getByText('한강 로버스')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '훈련 a 참석' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '다가오는 일정' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '12월 12일 (토), 일정 1개' }));
    expect(screen.queryByRole('link', { name: /훈련 a/ })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /훈련 b/ })).toHaveAttribute('href', '/teams/team-b/schedules/b');
  });

  it('지난 날을 골라도 「다가오는 일정」에는 끝난 일정이 나오지 않는다', () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MyScheduleCalendarCard now={new Date('2026-12-05T00:00:00Z')} />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: '12월 2일 (수), 일정 없음' }));
    expect(screen.queryByRole('link', { name: /훈련 past/ })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /훈련 a/ })).toBeInTheDocument();
  });
});
