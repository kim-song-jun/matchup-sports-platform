import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearStoredV1Session } from '@/lib/session-storage';
import type { V1TeamDetail, V1TeamScheduleDetail } from '@/types/api';
import { TeamScheduleFormPageClient } from './team-schedules-client';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
  usePathname: () => '/teams/type-team/schedules/type-schedule/edit',
  useSearchParams: () => new URLSearchParams(),
}));

const NOTICE = '참석 응답은 그대로 남고, 종류만 바꾸면 알림은 가지 않아요.';
const team = { teamId: 'type-team', name: '합성 종류 팀', viewer: { role: 'manager' } } as V1TeamDetail;
const training = {
  id: 'type-schedule', title: '화요 훈련', type: 'TRAINING',
  startAt: '2026-10-10T01:00:00.000Z', endAt: '2026-10-10T02:00:00.000Z', timezone: 'Asia/Seoul',
  capacity: null, rsvpDeadlineAt: null, visibility: 'TEAM', state: 'SCHEDULED', version: 3, goingCount: 0,
} as V1TeamScheduleDetail;
let stored = training;
const patches: Array<Record<string, unknown>> = [];
const ok = (data: unknown) => HttpResponse.json({ status: 'success', data, timestamp: '2026-10-08T10:00:00.000Z' });
const server = setupServer(
  http.get('*/api/v1/teams/:teamId', () => ok(team)),
  http.get('*/api/v1/teams/:teamId/schedules/:scheduleId', () => ok(stored)),
  http.patch('*/api/v1/teams/:teamId/schedules/:scheduleId', async ({ request }) => {
    patches.push((await request.json()) as Record<string, unknown>);
    return ok({ ...stored, version: 4, replayed: false });
  }),
  http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })),
);
let client: QueryClient;
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());
beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1');
  clearStoredV1Session();
  stored = training;
  patches.length = 0;
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
});
afterEach(() => {
  cleanup();
  client.clear();
  vi.unstubAllEnvs();
});

async function renderEdit() {
  render(
    <QueryClientProvider client={client}>
      <TeamScheduleFormPageClient teamId="type-team" scheduleId="type-schedule" />
    </QueryClientProvider>,
  );
  await screen.findByDisplayValue('화요 훈련');
}

describe('일정 수정 — 종류 바꾸기', () => {
  it('바꿨을 때만 안내를 보이고, 바꾼 종류를 보낸다', async () => {
    const user = userEvent.setup();
    await renderEdit();
    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '이벤트' }));
    expect(screen.getByText(NOTICE)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '훈련' }));
    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '이벤트' }));
    await user.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0].type).toBe('EVENT');
  });

  it('종류를 그대로 두고 저장하면 type 칸을 보내지 않는다', async () => {
    const user = userEvent.setup();
    await renderEdit();
    await user.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0]).not.toHaveProperty('type');
  });

  it('팀매치가 만든 일정은 종류를 고를 수 없다', async () => {
    stored = { ...training, type: 'MATCH', teamMatchId: 'team-match-1' };
    await renderEdit();
    expect(screen.queryByRole('button', { name: '이벤트' })).not.toBeInTheDocument();
    expect(screen.getByText('(종류는 만든 뒤 바꿀 수 없어요)')).toBeInTheDocument();
  });
});
