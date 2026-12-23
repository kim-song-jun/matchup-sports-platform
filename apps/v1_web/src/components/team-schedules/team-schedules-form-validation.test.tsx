import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearStoredV1Session } from '@/lib/session-storage';
import type { V1TeamDetail, V1TeamScheduleDetail, V1TeamScheduleMutationResult } from '@/types/api';
import { TeamScheduleFormPageClient } from './team-schedules-client';

// Only the Next navigation boundary is replaced; the form, validation, unsaved-changes guard and API hooks are real.
const navigation = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: navigation.push, replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
  usePathname: () => '/teams/form-team/schedules/form-schedule/edit',
  useSearchParams: () => new URLSearchParams(),
}));

const TEAM_ID = 'form-team';
const SCHEDULE_ID = 'form-schedule';
const NOW = '2026-10-08T10:00:00.000Z';
const team = {
  teamId: TEAM_ID, name: '합성 폼 검증 팀', status: 'active', visibility: 'public',
  sport: { sportId: 'sport-futsal', name: '풋살' }, region: { regionId: 'region-seoul', name: '서울', parentName: null },
  joinPolicy: 'approval_required', membersVisibilityEnabled: true, canViewMembers: true,
  profile: { logoUrl: null, coverImageUrl: null, introduction: '', activityAreaText: null,
    activityDays: [], activityFrequency: null, activityTimeSlots: [], activityTypes: [], activityMemo: null,
    activitySummary: null, skillLevelText: null, genderRule: '성별 무관', joinPolicy: 'approval_required', memberGoalCount: 20 },
  owner: { userId: 'fixture-owner', displayName: '합성 팀장', profileImageUrl: null },
  membersPreview: [], memberCount: 9, managerCount: 0, trust: { trustState: 'sample', score: null },
  viewer: { role: 'owner', membershipId: 'fixture-owner-member', joinState: 'active', canRequestJoin: false,
    disabledReason: null, manageRoute: `/teams/${TEAM_ID}/manage` },
} as unknown as V1TeamDetail;
let schedule: V1TeamScheduleDetail;
const baseSchedule = (): V1TeamScheduleDetail => ({
  id: SCHEDULE_ID, title: '기존 훈련', type: 'TRAINING',
  startAt: '2026-10-10T01:00:00.000Z', endAt: '2026-10-10T02:00:00.000Z',
  timezone: 'Asia/Seoul', capacity: 8, rsvpDeadlineAt: null, visibility: 'TEAM', state: 'SCHEDULED', version: 7,
  teamMatchId: null, linkedMatch: null, matchConfirmed: null, goingCount: 5, waitlistedCount: 0,
  cancelReason: null, cancelledAt: null, guestRecruitment: null, myAttendance: null, attendees: null,
});
const writes: Array<{ method: string; body: Record<string, unknown> }> = [];
let patchResponse: () => Response = () => ok({ ...schedule, teamId: TEAM_ID, version: 8, replayed: false });
const ok = (data: unknown) => HttpResponse.json({ status: 'success', data, timestamp: NOW });
const result = (): V1TeamScheduleMutationResult => ({ ...schedule, teamId: TEAM_ID, version: 8, replayed: false });
const server = setupServer(
  http.get('*/api/v1/teams/:teamId', () => ok(team)),
  http.get('*/api/v1/teams/:teamId/schedules/:scheduleId', () => ok(schedule)),
  http.post('*/api/v1/teams/:teamId/schedules', async ({ request }) => {
    writes.push({ method: 'POST', body: (await request.json()) as Record<string, unknown> });
    return ok(result());
  }),
  http.patch('*/api/v1/teams/:teamId/schedules/:scheduleId', async ({ request }) => {
    writes.push({ method: 'PATCH', body: (await request.json()) as Record<string, unknown> });
    return patchResponse();
  }),
  http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })),
);
let client: QueryClient;
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());
beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1');
  clearStoredV1Session();
  schedule = baseSchedule();
  patchResponse = () => ok(result());
  writes.length = 0;
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
});
afterEach(() => {
  cleanup();
  client.clear();
  server.resetHandlers();
  vi.clearAllMocks();
  vi.unstubAllEnvs();
});

async function renderForm(mode: 'create' | 'edit') {
  window.history.replaceState({}, '', mode === 'edit' ? `/teams/${TEAM_ID}/schedules/${SCHEDULE_ID}/edit` : `/teams/${TEAM_ID}/schedules/new`);
  render(
    <QueryClientProvider client={client}>
      {/* The guard sees the click first (window capture); this only keeps jsdom from navigating when it lets it through. */}
      <a href={`/teams/${TEAM_ID}/schedules`} onClick={(event) => event.preventDefault()}>일정 목록으로</a>
      <TeamScheduleFormPageClient teamId={TEAM_ID} scheduleId={mode === 'edit' ? SCHEDULE_ID : undefined} />
    </QueryClientProvider>,
  );
  await screen.findByLabelText('제목');
  if (mode === 'edit') await waitFor(() => expect(screen.getByLabelText(/^정원/)).toHaveValue(schedule.capacity));
}
const submitName = (mode: 'create' | 'edit') => (mode === 'edit' ? '저장' : '일정 만들기');

describe('팀 일정 폼 — 칸별 오류', () => {
  it('비운 시각은 칸마다 알리고 첫 오류 칸으로 포커스하며 요청은 보내지 않는다', async () => {
    await renderForm('create');
    await userEvent.type(screen.getByLabelText('제목'), '주말 훈련');

    await userEvent.click(screen.getByRole('button', { name: '일정 만들기' }));

    const start = screen.getByLabelText('시작 시각');
    const end = screen.getByLabelText('종료 시각');
    expect(start).toHaveAttribute('aria-invalid', 'true');
    expect(start).toHaveAccessibleDescription('시작 시각을 입력해 주세요.');
    expect(end).toHaveAccessibleDescription('종료 시각을 입력해 주세요.');
    expect(start).toHaveFocus();
    expect(screen.getByLabelText('제목')).not.toHaveAttribute('aria-invalid');
    expect(writes).toEqual([]);
    expect(navigation.push).not.toHaveBeenCalled();
  });

  it('고친 칸의 오류만 거두고 나머지는 남긴다', async () => {
    await renderForm('create');
    await userEvent.type(screen.getByLabelText('제목'), '주말 훈련');
    await userEvent.click(screen.getByRole('button', { name: '일정 만들기' }));

    fireEvent.change(screen.getByLabelText('시작 시각'), { target: { value: '2030-01-10T10:00' } });

    expect(screen.getByLabelText('시작 시각')).not.toHaveAttribute('aria-invalid');
    expect(screen.getByLabelText('종료 시각')).toHaveAttribute('aria-invalid', 'true');
  });

  it('종료가 시작보다 이르다는 오류는 시작 시각을 고쳐도 풀린다', async () => {
    await renderForm('create');
    fireEvent.change(screen.getByLabelText('제목'), { target: { value: '주말 훈련' } });
    fireEvent.change(screen.getByLabelText('시작 시각'), { target: { value: '2030-01-10T12:00' } });
    fireEvent.change(screen.getByLabelText('종료 시각'), { target: { value: '2030-01-10T10:00' } });
    await userEvent.click(screen.getByRole('button', { name: '일정 만들기' }));
    expect(screen.getByLabelText('종료 시각')).toHaveAccessibleDescription('종료 시각은 시작 시각보다 늦어야 해요.');

    fireEvent.change(screen.getByLabelText('시작 시각'), { target: { value: '2030-01-10T09:00' } });

    expect(screen.getByLabelText('종료 시각')).not.toHaveAttribute('aria-invalid');
  });

  it('수정: 정원을 참석 확정 인원보다 적게 줄이면 인원을 알리고 요청을 보내지 않는다', async () => {
    await renderForm('edit');

    fireEvent.change(screen.getByLabelText(/^정원/), { target: { value: '3' } });
    await userEvent.click(screen.getByRole('button', { name: '저장' }));

    expect(screen.getByLabelText(/^정원/)).toHaveAccessibleDescription('이미 참석을 확정한 5명보다 정원을 적게 줄일 수 없어요.');
    expect(screen.getByLabelText(/^정원/)).toHaveFocus();
    expect(writes).toEqual([]);
  });

  it('수정: 정원을 건드리지 않았으면 참석 확정 인원이 더 많아도 제목만 저장된다', async () => {
    schedule = { ...baseSchedule(), capacity: 4, goingCount: 5 };
    await renderForm('edit');

    fireEvent.change(screen.getByLabelText('제목'), { target: { value: '이름만 바꾼 훈련' } });
    await userEvent.click(screen.getByRole('button', { name: '저장' }));

    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0].body).toMatchObject({ title: '이름만 바꾼 훈련', capacity: 4 });
  });

  it('수정: 화면의 인원이 낡아 서버가 정원을 거절하면 영어 문장 대신 정원 칸에 한국어로 알린다', async () => {
    schedule = { ...baseSchedule(), capacity: 8, goingCount: 2 };
    patchResponse = () => HttpResponse.json({
      status: 'error', statusCode: 409, code: 'SCHEDULE_CAPACITY_BELOW_GOING_COUNT',
      message: 'New capacity is lower than the current number of GOING attendees',
      details: { capacity: 3, goingCount: 6 }, timestamp: NOW,
    }, { status: 409 });
    await renderForm('edit');

    fireEvent.change(screen.getByLabelText(/^정원/), { target: { value: '3' } });
    await userEvent.click(screen.getByRole('button', { name: '저장' }));

    await waitFor(() => expect(screen.getByLabelText(/^정원/)).toHaveAccessibleDescription('이미 참석을 확정한 6명보다 정원을 적게 줄일 수 없어요.'));
    expect(screen.queryByText(/GOING attendees/)).not.toBeInTheDocument();
    expect(navigation.push).not.toHaveBeenCalled();
  });

  it('수정: 화면의 참석 확정 인원이 낡았으면 막기 전에 다시 읽고, 줄어 있으면 그대로 저장한다', async () => {
    await renderForm('edit');
    schedule = { ...schedule, goingCount: 2 };

    fireEvent.change(screen.getByLabelText(/^정원/), { target: { value: '3' } });
    await userEvent.click(screen.getByRole('button', { name: '저장' }));

    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0].body).toMatchObject({ capacity: 3, expectedVersion: 7 });
    expect(screen.getByLabelText(/^정원/)).not.toHaveAttribute('aria-invalid');
  });

  it('수정: 다시 읽어 보니 확정 인원이 더 늘었으면 최신 인원으로 알리고 저장하지 않는다', async () => {
    await renderForm('edit');
    schedule = { ...schedule, goingCount: 6 };

    fireEvent.change(screen.getByLabelText(/^정원/), { target: { value: '3' } });
    await userEvent.click(screen.getByRole('button', { name: '저장' }));

    await waitFor(() => expect(screen.getByLabelText(/^정원/)).toHaveAccessibleDescription('이미 참석을 확정한 6명보다 정원을 적게 줄일 수 없어요.'));
    expect(writes).toEqual([]);
  });

  it('제목은 서버가 세는 글자 수(이모지 하나 = 1자)로 120자까지 저장된다', async () => {
    await renderForm('create');
    fireEvent.change(screen.getByLabelText('시작 시각'), { target: { value: '2030-01-10T10:00' } });
    fireEvent.change(screen.getByLabelText('종료 시각'), { target: { value: '2030-01-10T12:00' } });
    fireEvent.change(screen.getByLabelText('제목'), { target: { value: '😀'.repeat(120) } });

    expect(screen.getByLabelText('제목')).not.toHaveAttribute('aria-invalid');
    await userEvent.click(screen.getByRole('button', { name: '일정 만들기' }));
    await userEvent.click(await screen.findByRole('button', { name: '미정으로 만들기' }));

    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0].body.title).toBe('😀'.repeat(120));
  });

  it('제목이 한도를 넘으면 입력을 자르지 않고(중간에 붙여 넣어도 뒤가 남는다) 오류로 알리고 저장하지 않는다', async () => {
    await renderForm('create');
    fireEvent.change(screen.getByLabelText('시작 시각'), { target: { value: '2030-01-10T10:00' } });
    fireEvent.change(screen.getByLabelText('종료 시각'), { target: { value: '2030-01-10T12:00' } });
    const original = '가'.repeat(120);
    fireEvent.change(screen.getByLabelText('제목'), { target: { value: original } });
    const pasted = original.slice(0, 60) + '붙여넣기' + original.slice(60);

    fireEvent.change(screen.getByLabelText('제목'), { target: { value: pasted } });

    const title = screen.getByLabelText('제목');
    expect(title).toHaveValue(pasted);
    expect(title).toHaveAttribute('aria-invalid', 'true');
    expect(title).toHaveAccessibleDescription('제목은 120자 이내로 적어 주세요.');
    await userEvent.click(screen.getByRole('button', { name: '일정 만들기' }));
    expect(title).toHaveFocus();
    expect(writes).toEqual([]);

    fireEvent.change(title, { target: { value: original } });
    expect(title).not.toHaveAttribute('aria-invalid');
    await userEvent.click(screen.getByRole('button', { name: '일정 만들기' }));
    await userEvent.click(await screen.findByRole('button', { name: '미정으로 만들기' }));
    await waitFor(() => expect(writes).toHaveLength(1));
  });

  it('서버가 입력칸을 가리키지 않는 거절은 폼 아래 배너에 그대로 둔다', async () => {
    patchResponse = () => HttpResponse.json({
      status: 'error', statusCode: 409, code: 'SCHEDULE_TERMINAL', message: '이미 종료된 일정이에요. 새로고침한 뒤 확인해 주세요.', timestamp: NOW,
    }, { status: 409 });
    await renderForm('edit');

    fireEvent.change(screen.getByLabelText('제목'), { target: { value: '바꾼 제목' } });
    await userEvent.click(screen.getByRole('button', { name: '저장' }));

    expect(await screen.findByText('이미 종료된 일정이에요. 새로고침 후 확인해 주세요.')).toBeInTheDocument();
    expect(screen.getByLabelText(/^정원/)).not.toHaveAttribute('aria-invalid');
  });
});

describe('팀 일정 폼 — 제출과 비활성 이유', () => {
  it.each(['create', 'edit'] as const)('%s: 제목이 비면 저장 버튼이 막히고 이유를 알리며, 쓰면 이유가 사라진다', async (mode) => {
    await renderForm(mode);
    fireEvent.change(screen.getByLabelText('제목'), { target: { value: '   ' } });

    const submit = screen.getByRole('button', { name: submitName(mode) });
    expect(submit).toBeDisabled();
    expect(submit).toHaveAccessibleDescription(mode === 'edit' ? '제목을 입력하면 저장할 수 있어요.' : '제목을 입력하면 일정을 만들 수 있어요.');

    fireEvent.change(screen.getByLabelText('제목'), { target: { value: '주말 훈련' } });

    expect(screen.getByRole('button', { name: submitName(mode) })).toBeEnabled();
    expect(screen.queryByText(/제목을 입력하면/)).not.toBeInTheDocument();
  });

  it('입력칸에서 Enter 를 눌러도 저장된다', async () => {
    await renderForm('create');
    fireEvent.change(screen.getByLabelText('시작 시각'), { target: { value: '2030-01-10T10:00' } });
    fireEvent.change(screen.getByLabelText('종료 시각'), { target: { value: '2030-01-10T12:00' } });

    await userEvent.type(screen.getByLabelText('제목'), '엔터로 만든 훈련{Enter}');
    await userEvent.click(await screen.findByRole('button', { name: '미정으로 만들기' }));

    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0].body).toMatchObject({ title: '엔터로 만든 훈련', startAt: '2030-01-10T01:00:00.000Z' });
    await waitFor(() => expect(navigation.push).toHaveBeenCalledWith(`/teams/${TEAM_ID}/schedules/${SCHEDULE_ID}`));
  });

  it('제목이 비었으면 Enter 로도 저장되지 않는다', async () => {
    await renderForm('create');
    fireEvent.change(screen.getByLabelText('시작 시각'), { target: { value: '2030-01-10T10:00' } });
    fireEvent.change(screen.getByLabelText('종료 시각'), { target: { value: '2030-01-10T12:00' } });

    await userEvent.type(screen.getByLabelText('시작 시각'), '{Enter}');

    expect(writes).toEqual([]);
  });
});

describe('팀 일정 폼 — 작성 중 나가기 확인', () => {
  const LEAVE_TITLE = '작성 중인 내용이 사라져요. 나갈까요?';

  it.each(['create', 'edit'] as const)('%s: 아무것도 고치지 않았으면 링크를 눌러도 묻지 않는다', async (mode) => {
    await renderForm(mode);

    fireEvent.click(screen.getByRole('link', { name: '일정 목록으로' }));

    expect(screen.queryByRole('dialog', { name: LEAVE_TITLE })).not.toBeInTheDocument();
  });

  it.each(['create', 'edit'] as const)('%s: 고친 뒤 나가려 하면 묻고, 계속 작성하면 입력을 그대로 둔다', async (mode) => {
    await renderForm(mode);
    fireEvent.change(screen.getByLabelText('제목'), { target: { value: '아직 쓰는 제목' } });

    fireEvent.click(screen.getByRole('link', { name: '일정 목록으로' }));

    const dialog = await screen.findByRole('dialog', { name: LEAVE_TITLE });
    fireEvent.click(within(dialog).getByRole('button', { name: '계속 작성' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByLabelText('제목')).toHaveValue('아직 쓰는 제목');
  });

  it('고쳤던 값을 처음 값으로 되돌리면 더는 묻지 않는다', async () => {
    await renderForm('edit');
    fireEvent.change(screen.getByLabelText('제목'), { target: { value: '잠깐 바꿈' } });
    fireEvent.change(screen.getByLabelText('제목'), { target: { value: '기존 훈련' } });

    fireEvent.click(screen.getByRole('link', { name: '일정 목록으로' }));

    expect(screen.queryByRole('dialog', { name: LEAVE_TITLE })).not.toBeInTheDocument();
  });
});
