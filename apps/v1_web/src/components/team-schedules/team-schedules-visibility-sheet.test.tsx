import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearStoredV1Session } from '@/lib/session-storage';
import type { V1TeamDetail, V1TeamScheduleDetail, V1TeamScheduleMutationResult } from '@/types/api';
import { TeamScheduleFormPageClient } from './team-schedules-client';

// 일정 만들기 폼 — "기본 정보" 문구 제거, 공개 범위는 입력칸 + 바텀시트(기본 "팀 내 공개").
// Next 내비게이션 경계만 바꾸고 폼·시트·API 훅은 실제 것을 쓴다.
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
  usePathname: () => '/teams/visibility-sheet-team/schedules/new',
  useSearchParams: () => new URLSearchParams(''),
}));

const TEAM_ID = 'visibility-sheet-team';
const team: V1TeamDetail = {
  teamId: TEAM_ID, name: '합성 공개 범위 팀', status: 'active', visibility: 'public',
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
const created: V1TeamScheduleDetail = {
  id: 'created-schedule', title: '수요 훈련', type: 'TRAINING',
  startAt: '2026-12-09T10:00:00.000Z', endAt: '2026-12-09T12:00:00.000Z',
  timezone: 'Asia/Seoul', capacity: null, rsvpDeadlineAt: null, visibility: 'PRIVATE', state: 'SCHEDULED', version: 1,
  teamMatchId: null, linkedMatch: null, matchConfirmed: null, goingCount: 0, waitlistedCount: 0,
  cancelReason: null, cancelledAt: null, guestRecruitment: null, myAttendance: null, attendees: null,
};
const mutationResult: V1TeamScheduleMutationResult = { ...created, teamId: TEAM_ID, replayed: false };
const writes: Array<{ body: unknown }> = [];
const ok = (data: unknown) => HttpResponse.json({ status: 'success', data, timestamp: '2026-12-08T10:00:00.000Z' });
const server = setupServer(
  http.get('*/api/v1/teams/:teamId', () => ok(team)),
  http.post('*/api/v1/teams/:teamId/schedules', async ({ request }) => {
    writes.push({ body: await request.json() });
    return ok(mutationResult);
  }),
  http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })),
);
let client: QueryClient;
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());
beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1');
  clearStoredV1Session();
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

async function renderForm() {
  render(<QueryClientProvider client={client}>
    <TeamScheduleFormPageClient teamId={TEAM_ID} />
  </QueryClientProvider>);
  await screen.findByLabelText('제목');
}

describe('일정 만들기 폼 — 공개 범위 바텀시트', () => {
  it('"기본 정보" 제목 없이 시작하고, 공개 범위 기본값은 팀 내 공개이며 설명이 칸 아래에 붙는다', async () => {
    await renderForm();
    expect(screen.queryByText('기본 정보')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /공개 범위/ })).toHaveTextContent('팀 내 공개');
    expect(screen.getByText('팀원만 볼 수 있어요.')).toBeInTheDocument();
    // 시트는 누르기 전에는 열려 있지 않다.
    expect(screen.queryByRole('dialog', { name: '공개 범위' })).not.toBeInTheDocument();
  });

  it('칸을 누르면 시트에서 설명·예시를 보며 고르고, 고르면 닫히며 저장 값에 반영된다', async () => {
    await renderForm();
    fireEvent.click(screen.getByRole('button', { name: /공개 범위/ }));

    const sheet = await screen.findByRole('dialog', { name: '공개 범위' });
    const radios = within(sheet).getAllByRole('radio');
    expect(radios.map((radio) => radio.textContent)).toEqual([
      '공개팀에 속하지 않은 사람도 팀 홈에서 볼 수 있어요.예) 친선 경기, 신입 환영 모임',
      '팀 내 공개팀원만 볼 수 있어요.예) 정기 훈련, 팀 내 경기',
      '비공개팀장·매니저만 볼 수 있어요.예) 운영진 회의, 준비 중인 일정',
    ]);
    expect(radios[1]).toHaveAttribute('aria-checked', 'true');

    fireEvent.click(radios[2]);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '공개 범위' })).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: /공개 범위/ })).toHaveTextContent('비공개');
    expect(screen.getByText('팀장·매니저만 볼 수 있어요.')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('제목'), { target: { value: '수요 훈련' } });
    fireEvent.change(screen.getByLabelText('시작 시각'), { target: { value: '2026-12-09T19:00' } });
    fireEvent.change(screen.getByLabelText('종료 시각'), { target: { value: '2026-12-09T21:00' } });
    fireEvent.click(screen.getByRole('button', { name: '일정 만들기' }));
    fireEvent.click(await screen.findByRole('button', { name: '미정으로 만들기' }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0].body).toMatchObject({ visibility: 'PRIVATE' });
  });
});

describe('공개 범위 바텀시트 — 키보드', () => {
  async function openSheet() {
    await renderForm();
    fireEvent.click(screen.getByRole('button', { name: /공개 범위/ }));
    const sheet = await screen.findByRole('dialog', { name: '공개 범위' });
    return within(sheet).getAllByRole('radio');
  }

  it('지금 값인 항목만 Tab 정차점이다 — 나머지는 tabindex -1', async () => {
    const radios = await openSheet();
    expect(radios.map((radio) => radio.getAttribute('tabindex'))).toEqual(['-1', '0', '-1']);
  });

  it('↓ 는 포커스만 옮기고 고르지 않는다 — 시트는 열린 채, Enter 를 눌러야 고른다', async () => {
    const user = userEvent.setup();
    const radios = await openSheet();
    radios[1].focus();

    await user.keyboard('{ArrowDown}');

    expect(radios[2]).toHaveFocus();
    expect(screen.getByRole('dialog', { name: '공개 범위' })).toBeInTheDocument();
    expect(radios[1]).toHaveAttribute('aria-checked', 'true');
    expect(radios[2]).toHaveAttribute('aria-checked', 'false');

    await user.keyboard('{Enter}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '공개 범위' })).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: /공개 범위/ })).toHaveTextContent('비공개');
  });

  it('끝에서 ↓ 는 처음으로, 처음에서 ↑ 는 끝으로 돈다', async () => {
    const user = userEvent.setup();
    const radios = await openSheet();
    radios[2].focus();

    await user.keyboard('{ArrowDown}');
    expect(radios[0]).toHaveFocus();

    await user.keyboard('{ArrowUp}');
    expect(radios[2]).toHaveFocus();
  });
});
