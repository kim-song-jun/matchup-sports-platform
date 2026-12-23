import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearStoredV1Session } from '@/lib/session-storage';
import type { V1TeamDetail, V1TeamScheduleDetail, V1TeamScheduleMutationResult } from '@/types/api';
import { TeamScheduleFormPageClient } from './team-schedules-client';
import { scheduleDraftTimesFromDateParam } from './team-schedules.view-model';

// 팀 상세 달력의 [이 날 일정 만들기] → `/schedules/new?date=YYYY-MM-DD` 로 그 날 19:00–21:00 을 채운다(2026-12-04 확정).
// Next 내비게이션 경계만 바꾸고 폼·날짜 변환·API 훅은 실제 것을 쓴다.
const navigation = vi.hoisted(() => ({ push: vi.fn(), query: '' }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: navigation.push, replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
  usePathname: () => '/teams/date-order-team/schedules/new',
  useSearchParams: () => new URLSearchParams(navigation.query),
}));

const TEAM_ID = 'date-order-team';
const SCHEDULE_ID = 'date-order-schedule';
const team: V1TeamDetail = {
  teamId: TEAM_ID, name: '합성 날짜 검증 팀', status: 'active', visibility: 'public',
  sport: { sportId: 'sport-futsal', name: '풋살' }, region: { regionId: 'region-seoul', name: '서울', parentName: null },
  joinPolicy: 'approval_required', membersVisibilityEnabled: true, canViewMembers: true,
  profile: { logoUrl: null, coverImageUrl: null, introduction: '', activityAreaText: null,
    activityDays: [], activityFrequency: null, activityTimeSlots: [], activityTypes: [], activityMemo: null,
    activitySummary: null, skillLevelText: null, genderRule: '성별 무관', joinPolicy: 'approval_required', memberGoalCount: 20 },
  owner: { userId: 'fixture-owner', displayName: '합성 팀장', profileImageUrl: null },
  membersPreview: [], memberCount: 1, managerCount: 0, trust: { trustState: 'sample', score: null },
  viewer: { role: 'owner', membershipId: 'fixture-owner-member', joinState: 'active', canRequestJoin: false,
    disabledReason: null, manageRoute: `/teams/${TEAM_ID}/manage` },
};
const schedule: V1TeamScheduleDetail = {
  id: SCHEDULE_ID, title: '기존 훈련', type: 'TRAINING',
  startAt: '2026-10-10T01:00:00.000Z', endAt: '2026-10-10T02:00:00.000Z',
  timezone: 'Asia/Seoul', capacity: null, rsvpDeadlineAt: null, visibility: 'TEAM', state: 'SCHEDULED', version: 7,
  teamMatchId: null, linkedMatch: null, matchConfirmed: null, goingCount: 0, waitlistedCount: 0,
  cancelReason: null, cancelledAt: null, guestRecruitment: null, myAttendance: null, attendees: null,
};
const mutationResult: V1TeamScheduleMutationResult = { ...schedule, teamId: TEAM_ID, version: 8, replayed: false };
const writes: Array<{ method: string; body: unknown; idempotencyKey: string | null }> = [];
let detailReads = 0;
const ok = (data: unknown) => HttpResponse.json({ status: 'success', data, timestamp: '2026-10-08T10:00:00.000Z' });
async function save({ request }: { request: Request }) {
  writes.push({ method: request.method, body: await request.json(), idempotencyKey: request.headers.get('Idempotency-Key') });
  return ok(mutationResult);
}
const server = setupServer(
  http.get('*/api/v1/teams/:teamId', () => ok(team)),
  http.get('*/api/v1/teams/:teamId/schedules/:scheduleId', () => {
    detailReads += 1;
    return ok(schedule);
  }),
  http.post('*/api/v1/teams/:teamId/schedules', save),
  http.patch('*/api/v1/teams/:teamId/schedules/:scheduleId', save),
  http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })),
);
let client: QueryClient;
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());
beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1');
  clearStoredV1Session();
  writes.length = 0;
  detailReads = 0;
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
});
afterEach(() => {
  cleanup();
  client.clear();
  server.resetHandlers();
  vi.clearAllMocks();
  vi.unstubAllEnvs();
});
async function renderForm(mode: 'create' | 'edit', query = '') {
  navigation.query = query;
  render(<QueryClientProvider client={client}>
    <TeamScheduleFormPageClient teamId={TEAM_ID} scheduleId={mode === 'edit' ? SCHEDULE_ID : undefined} />
  </QueryClientProvider>);
  await screen.findByLabelText('제목');
}

describe('scheduleDraftTimesFromDateParam', () => {
  it('실제 달력 날짜면 그 날 19:00–21:00, 아니면 null', () => {
    expect(scheduleDraftTimesFromDateParam('2026-12-09')).toEqual({ startAt: '2026-12-09T19:00', endAt: '2026-12-09T21:00' });
    for (const bad of [null, undefined, '', '2026-12-9', '2026-02-30', '2026-13-01', '20261209', '2026-12-09T10:00']) {
      expect(scheduleDraftTimesFromDateParam(bad)).toBeNull();
    }
  });
});

describe('새 일정 폼 — ?date= 로 시작·종료 채우기', () => {
  it('고른 날 19:00–21:00 으로 채우고, 그대로 저장하면 KST 그 시각으로 보낸다', async () => {
    await renderForm('create', 'date=2026-12-09');
    expect(screen.getByLabelText('시작 시각')).toHaveValue('2026-12-09T19:00');
    expect(screen.getByLabelText('종료 시각')).toHaveValue('2026-12-09T21:00');

    fireEvent.change(screen.getByLabelText('제목'), { target: { value: '수요 훈련' } });
    fireEvent.click(screen.getByRole('button', { name: '일정 만들기' }));
    fireEvent.click(await screen.findByRole('button', { name: '미정으로 만들기' }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0].body).toMatchObject({ startAt: '2026-12-09T10:00:00.000Z', endAt: '2026-12-09T12:00:00.000Z' });
  });

  it('date 가 없거나 잘못되면 지금처럼 빈 칸', async () => {
    await renderForm('create', 'date=2026-02-30');
    expect(screen.getByLabelText('시작 시각')).toHaveValue('');
    expect(screen.getByLabelText('종료 시각')).toHaveValue('');
  });

  it('수정 화면은 date 를 무시하고 저장된 시각을 쓴다', async () => {
    await renderForm('edit', 'date=2026-12-09');
    await waitFor(() => expect(screen.getByLabelText('시작 시각')).toHaveValue('2026-10-10T10:00'));
  });
});
