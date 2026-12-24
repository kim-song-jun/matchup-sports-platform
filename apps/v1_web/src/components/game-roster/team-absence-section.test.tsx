/** 멤버 관리 「결장」 탭 — 결장 중·예정 줄, 취소, 본인 줄에는 취소가 없는 것, 일정 수 세기. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createV1GameRosterMswHandlers, GAME_ROSTER_MSW } from '@/test/msw/game-roster-handlers';
import type { V1TeamSchedulesPage } from '@/types/api';
import { countSchedules } from './member-unavailability-sheet';
import { TeamAbsenceSection } from './team-absence-section';

const { teamId, players } = GAME_ROSTER_MSW;
const DAY = 86_400_000;
const inDays = (days: number) => new Date(Date.now() + days * DAY).toISOString();
const item = (type: string, startAt: string, linkedMatch: object | null = null) => ({ id: `${type}-${startAt}`, type, startAt, linkedMatch });
const page = (nextCursor: string | null = null) =>
  ({
    items: [
      item('TRAINING', inDays(1)),
      item('MATCH', inDays(2), { teamMatchId: 'm1', tournamentId: null, leagueId: null }),
      item('MATCH', inDays(3), { teamMatchId: 'm2', tournamentId: null, leagueId: 'l1' }),
    ],
    nextCursor,
  }) as unknown as V1TeamSchedulesPage;

let mock: ReturnType<typeof createV1GameRosterMswHandlers>;
let server: ReturnType<typeof setupServer>;

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1');
  mock = createV1GameRosterMswHandlers();
  server = setupServer(
    ...mock.handlers,
    http.get('*/api/v1/teams/:id/schedules', () => HttpResponse.json({ status: 'success', data: page(), timestamp: inDays(0) })),
  );
  server.listen({ onUnhandledRequest: 'error' });
});
afterEach(() => {
  server.close();
  vi.unstubAllEnvs();
});

function setup(viewerUserId: string | null = null) {
  const onRevoked = vi.fn();
  const onRegister = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TeamAbsenceSection
        teamId={teamId}
        viewerUserId={viewerUserId}
        nameOf={(id) => players.find((player) => player.userId === id)?.displayName ?? '팀원'}
        onRegister={onRegister}
        onRevoked={onRevoked}
      />
    </QueryClientProvider>,
  );
  return { onRevoked, onRegister };
}

describe('TeamAbsenceSection', () => {
  it('결장 중과 예정을 나눠 보여 주고, 취소하면 줄이 사라진다', async () => {
    mock.markUnavailable(players[0].userId, inDays(-1), inDays(4), 'INJURY');
    mock.markUnavailable(players[1].userId, inDays(10), inDays(12), null);
    const { onRevoked } = setup();

    const [now, later] = await screen.findAllByRole('listitem');
    expect(within(now).getByText('결장 중')).toBeInTheDocument();
    expect(await within(now).findByText('부상 · 대회·리그 1개 · 매치 1개 · 팀 활동 1개 불참')).toBeInTheDocument();
    expect(within(later).getByText('예정')).toBeInTheDocument();

    fireEvent.click(within(now).getByRole('button', { name: `${players[0].displayName} 결장 취소` }));
    await waitFor(() => expect(onRevoked).toHaveBeenCalledWith(players[0].displayName));
    await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(1));
  });

  it('내 결장 줄에는 취소 버튼이 없고, 아무도 없으면 빈 안내와 등록 버튼만 있다', async () => {
    mock.markUnavailable(players[0].userId, inDays(-1), inDays(4), null);
    setup(players[0].userId);
    await screen.findByText('결장 중');
    expect(screen.queryByRole('button', { name: /결장 취소$/ })).toBeNull();
  });

  it('결장한 멤버가 없으면 빈 안내를 보여 준다', async () => {
    const { onRegister } = setup();
    expect(await screen.findByText('결장 중인 멤버가 없어요')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '결장 기간 등록' }));
    expect(onRegister).toHaveBeenCalled();
  });
});

describe('countSchedules', () => {
  const period = { startsAtMs: Date.now(), endsAtMs: Date.now() + 2.5 * DAY };
  it('기간 안 일정만 종류별로 센다', () => {
    expect(countSchedules(page(), period)).toBe('매치 1개 · 팀 활동 1개');
    expect(countSchedules(page(), { startsAtMs: Date.now() + 30 * DAY, endsAtMs: Date.now() + 31 * DAY })).toBe('');
  });
  it('일정을 다 못 받은 기간이면 틀린 숫자를 대지 않는다', () => {
    expect(countSchedules(undefined, period)).toBeNull();
    expect(countSchedules(page('next'), { ...period, endsAtMs: Date.now() + 9 * DAY })).toBeNull();
  });
});
