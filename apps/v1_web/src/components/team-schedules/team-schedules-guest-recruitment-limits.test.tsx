import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearStoredV1Session } from '@/lib/session-storage';
import type { V1TeamDetail, V1TeamScheduleDetail } from '@/types/api';
import { TeamScheduleDetailPageClient } from './team-schedules-client';

vi.mock('next/navigation', () => ({
  usePathname: () => '/teams/limits-team/schedules/limits-schedule',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));

const TEAM_ID = 'limits-team';
const SCHEDULE_ID = 'limits-schedule';
const SCHEDULE_API = `*/api/v1/teams/${TEAM_ID}/schedules/${SCHEDULE_ID}`;
const NOW = '2026-10-01T00:00:00.000Z';
const ok = (data: unknown) => HttpResponse.json({ status: 'success', data, timestamp: NOW });

type Role = 'none' | 'manager';
let role: Role = 'manager';
let approvedCount = 2;
let patchResponse: () => Response;
const patches: Array<Record<string, unknown>> = [];

function team(): V1TeamDetail {
  return {
    teamId: TEAM_ID, name: '용병 한도 시험 팀', status: 'active', visibility: 'public',
    sport: { sportId: 'sport-futsal', name: '풋살' }, region: { regionId: 'region-seoul', name: '서울', parentName: null },
    joinPolicy: 'approval_required', membersVisibilityEnabled: true, canViewMembers: true,
    profile: {
      logoUrl: null, coverImageUrl: null, introduction: '', activityAreaText: null,
      activityDays: [], activityFrequency: null, activityTimeSlots: [], activityTypes: [], activityMemo: null,
      activitySummary: null, skillLevelText: null, genderRule: '성별 무관', joinPolicy: 'approval_required', memberGoalCount: 20,
    },
    owner: { userId: 'user-owner', displayName: '합성 팀장', profileImageUrl: null },
    membersPreview: [], memberCount: 7, managerCount: 1, trust: { trustState: 'sample', score: null },
    viewer: { role, membershipId: role === 'none' ? null : 'membership-me', joinState: role === 'none' ? 'none' : 'active', canRequestJoin: false, disabledReason: null, manageRoute: null },
  } as unknown as V1TeamDetail;
}

function schedule(): V1TeamScheduleDetail {
  return {
    id: SCHEDULE_ID, title: '용병 한도 훈련', type: 'TRAINING',
    startAt: '2030-01-10T01:00:00Z', endAt: '2030-01-10T02:00:00Z', timezone: 'Asia/Seoul',
    capacity: null, rsvpDeadlineAt: null, visibility: 'PUBLIC', state: 'SCHEDULED', version: 1,
    teamMatchId: null, linkedMatch: null, matchConfirmed: null, goingCount: 0, waitlistedCount: 0,
    cancelReason: null, cancelledAt: null, myAttendance: null, attendees: null,
    guestRecruitment: {
      id: 'recruitment-1', scheduleId: SCHEDULE_ID, slots: 3, closesAt: '2030-01-09T01:00:00Z', note: null,
      visibility: 'PUBLIC', state: 'OPEN', version: 1, applicantCount: approvedCount, approvedCount,
    },
  };
}

const server = setupServer(
  http.get(`*/api/v1/teams/${TEAM_ID}`, () => ok(team())),
  http.get(SCHEDULE_API, () => ok(schedule())),
  http.get(`${SCHEDULE_API}/guest-recruitment/applications`, () => ok({ items: [] })),
  http.get('*/api/v1/auth/me', () => ok({ user: { id: 'user-me', displayName: '나' } })),
  http.patch(`${SCHEDULE_API}/guest-recruitment`, async ({ request }) => {
    patches.push((await request.json()) as Record<string, unknown>);
    return patchResponse();
  }),
  http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })),
);

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());
beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1');
  clearStoredV1Session();
  role = 'manager';
  approvedCount = 2;
  patches.length = 0;
  patchResponse = () => ok({ ...schedule().guestRecruitment, teamId: TEAM_ID, replayed: false });
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
  vi.unstubAllEnvs();
});

async function open() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(<QueryClientProvider client={client}><TeamScheduleDetailPageClient teamId={TEAM_ID} scheduleId={SCHEDULE_ID} /></QueryClientProvider>);
  await screen.findByText('용병 한도 훈련', { selector: 'div' });
}

async function openRecruitmentEdit() {
  await open();
  fireEvent.click(await screen.findByRole('button', { name: '모집 정보 수정' }));
  return screen.getByLabelText('모집 인원');
}

describe('용병 모집 정보 수정 — 모집 인원 하한', () => {
  it('이미 승인한 용병 수보다 적게 줄이면 인원을 알리고 요청을 보내지 않는다', async () => {
    const slots = await openRecruitmentEdit();

    fireEvent.change(slots, { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: '저장' }));

    expect(await screen.findByText('이미 승인한 용병 2명보다 모집 인원을 적게 줄일 수 없어요.')).toBeInTheDocument();
    expect(patches).toEqual([]);
  });

  it('승인한 수와 같게는 줄일 수 있다', async () => {
    const slots = await openRecruitmentEdit();

    fireEvent.change(slots, { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: '저장' }));

    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0]).toMatchObject({ slots: 2 });
  });

  it('화면의 승인 수가 낡았으면 막기 전에 다시 읽고, 줄어 있으면 그대로 저장한다', async () => {
    const slots = await openRecruitmentEdit();
    approvedCount = 0;

    fireEvent.change(slots, { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: '저장' }));

    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0]).toMatchObject({ slots: 1, expectedVersion: 1 });
    expect(screen.queryByText(/적게 줄일 수 없어요/)).not.toBeInTheDocument();
  });

  it('다시 읽어 보니 승인 수가 더 늘었으면 최신 인원으로 알리고 저장하지 않는다', async () => {
    const slots = await openRecruitmentEdit();
    approvedCount = 3;

    fireEvent.change(slots, { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: '저장' }));

    expect(await screen.findByText('이미 승인한 용병 3명보다 모집 인원을 적게 줄일 수 없어요.')).toBeInTheDocument();
    expect(patches).toEqual([]);
  });

  it('화면의 승인 수가 낡아 서버가 거절하면 영어 문장 대신 최신 인원을 넣은 한국어로 알린다', async () => {
    approvedCount = 0;
    patchResponse = () => HttpResponse.json({
      status: 'error', statusCode: 409, code: 'GUEST_RECRUITMENT_SLOTS_BELOW_APPROVED_COUNT',
      message: 'New slots is lower than the current number of approved applicants',
      details: { slots: 1, approvedCount: 3 }, timestamp: NOW,
    }, { status: 409 });
    const slots = await openRecruitmentEdit();

    fireEvent.change(slots, { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: '저장' }));

    expect(await screen.findByText('이미 승인한 용병 3명보다 모집 인원을 적게 줄일 수 없어요.')).toBeInTheDocument();
    expect(screen.queryByText(/approved applicants/)).not.toBeInTheDocument();
  });
});

describe('용병 입력칸 글자 수 한도 — 서버 DTO 와 같고, 이모지 하나를 1자로 센다', () => {
  it('안내 메모가 500자(이모지 포함)까지면 저장되고, 넘으면 자르지 않고 오류로 알리며 저장을 막는다', async () => {
    await openRecruitmentEdit();
    const note = screen.getByLabelText(/^안내 메모/);

    fireEvent.change(note, { target: { value: '😀'.repeat(500) } });
    expect(note).not.toHaveAttribute('aria-invalid');
    expect(screen.getByRole('button', { name: '저장' })).toBeEnabled();

    const original = '가'.repeat(500);
    fireEvent.change(note, { target: { value: original.slice(0, 250) + '붙여넣기' + original.slice(250) } });
    expect(note).toHaveValue(original.slice(0, 250) + '붙여넣기' + original.slice(250));
    expect(note).toHaveAccessibleDescription('안내 메모는 500자 이내로 적어 주세요.');
    expect(screen.getByRole('button', { name: '저장' })).toBeDisabled();
    expect(patches).toEqual([]);

    fireEvent.change(note, { target: { value: '😀'.repeat(500) } });
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0].note).toBe('😀'.repeat(500));
  });

  it('용병 신청은 표시 이름 50자·메모 300자(이모지 하나 = 1자)까지 가능하고, 넘으면 오류로 알리며 신청을 막는다', async () => {
    role = 'none';
    await open();
    const name = await screen.findByLabelText('표시 이름');
    const note = screen.getByLabelText(/^메모/);
    const apply = screen.getByRole('button', { name: '신청하기' });

    fireEvent.change(name, { target: { value: '😀'.repeat(50) } });
    fireEvent.change(note, { target: { value: '😀'.repeat(300) } });
    expect(apply).toBeEnabled();

    fireEvent.change(name, { target: { value: '😀'.repeat(50) + '가' } });
    expect(name).toHaveAccessibleDescription('표시 이름은 50자 이내로 적어 주세요.');
    expect(apply).toBeDisabled();

    fireEvent.change(name, { target: { value: '😀'.repeat(50) } });
    fireEvent.change(note, { target: { value: '가'.repeat(301) } });
    expect(note).toHaveAccessibleDescription('메모는 300자 이내로 적어 주세요.');
    expect(apply).toBeDisabled();
  });
});
