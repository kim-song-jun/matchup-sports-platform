/**
 * 운영 메뉴 '팀원 모집' 줄과 설정 시트(2026-12-07 시안 확정) — 꺼짐·채움·모집 중·잠김 네 모양과
 * 시작·저장·연장·끝내기가 서버 값으로 바뀌는지 본다.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createTeamRecruitmentMswHandlers,
  TEAM_RECRUITMENT_MSW,
  teamRecruitmentFixture,
} from '@/test/msw/team-recruitment-handlers';
import type { V1TeamRecruitmentManager } from '@/types/api';
import {
  clampRecruitmentMessage,
  initialRecruitmentSelection,
  recruitmentDaysLeft,
  recruitmentRowSub,
  selectionToPositions,
  RECRUITMENT_ROW_ERROR_COPY,
  RECRUITMENT_ROW_LOADING_COPY,
  RECRUITMENT_ROW_OFF_COPY,
  TeamRecruitmentOperationRow,
  toggleRecruitmentPosition,
} from './team-recruitment-sheet';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }) }));

const { teamId, now } = TEAM_RECRUITMENT_MSW;
const NOW = new Date(now);
const OPEN = teamRecruitmentFixture({
  status: 'open',
  positions: ['ala', 'pivo'],
  message: '평일 저녁에 같이 뛸 아라 구해요',
  startedAt: '2026-11-30T03:00:00.000Z',
  endsAt: '2026-12-30T03:00:00.000Z',
  pendingJoinApplicationCount: 2,
});

let server: ReturnType<typeof setupServer>;
let mock: ReturnType<typeof createTeamRecruitmentMswHandlers>;

function start(initial: V1TeamRecruitmentManager) {
  mock = createTeamRecruitmentMswHandlers(initial);
  server = setupServer(...mock.handlers, http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })));
  server.listen({ onUnhandledRequest: 'error' });
}

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1');
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  server?.close();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

function renderRow(operation = { teamId, memberCount: 12, memberGoalCount: 20 }) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <TeamRecruitmentOperationRow operation={operation} />
    </QueryClientProvider>,
  );
}

const row = () => screen.getByRole('button', { name: /팀원 모집/ });
const requests = (method: string, suffix = '') =>
  mock.state.requests.filter((r) => r.method === method && r.path === `/api/v1/teams/${teamId}/recruitment${suffix}`);

describe('모집 규칙 도우미', () => {
  it('포지션 무관은 다른 포지션과 함께 고를 수 없다', () => {
    expect(toggleRecruitmentPosition(null, 'ala')).toEqual(['ala']);
    expect(toggleRecruitmentPosition(['ala'], 'any')).toBe('any');
    expect(toggleRecruitmentPosition('any', 'pivo')).toEqual(['pivo']);
    expect(toggleRecruitmentPosition(['ala'], 'ala')).toBeNull();
    expect(selectionToPositions(['ala', 'pivo'], ['goleiro', 'fixo', 'ala', 'pivo'])).toEqual(['ala', 'pivo']);
    expect(selectionToPositions(['pivo', 'ala', 'fixo', 'goleiro'], ['goleiro', 'fixo', 'ala', 'pivo'])).toEqual([]);
    expect(selectionToPositions('any')).toEqual([]);
    expect(selectionToPositions(null)).toBeNull();
  });

  it('한 줄 소개는 한 줄로 만들고 40자(이모지 한 글자)에서 자른다', () => {
    expect(clampRecruitmentMessage('가\n나')).toBe('가 나');
    expect([...clampRecruitmentMessage('⚽'.repeat(45))]).toHaveLength(40);
  });

  it('남은 날은 올림하고 끝나는 날에도 1일로 센다', () => {
    expect(recruitmentDaysLeft('2026-12-30T03:00:00.000Z', NOW)).toBe(23);
    expect(recruitmentDaysLeft('2026-12-07T04:00:00.000Z', NOW)).toBe(1);
  });

  it('처음 쓰는 팀은 아무것도 고르지 않은 채로, 포지션 없는 종목은 바로 시작할 수 있게 연다', () => {
    expect(initialRecruitmentSelection(teamRecruitmentFixture())).toBeNull();
    expect(initialRecruitmentSelection(teamRecruitmentFixture({ positionOptions: [] }))).toBe('any');
    expect(initialRecruitmentSelection(OPEN)).toEqual(['ala', 'pivo']);
    expect(initialRecruitmentSelection(teamRecruitmentFixture({ startedAt: OPEN.startedAt, positions: [] }))).toBe('any');
  });

  it('운영 메뉴 줄 설명은 상태마다 다르다', () => {
    expect(recruitmentRowSub(undefined, NOW)).toEqual({ rest: RECRUITMENT_ROW_LOADING_COPY });
    expect(recruitmentRowSub(undefined, NOW, true)).toEqual({ rest: RECRUITMENT_ROW_ERROR_COPY });
    expect(recruitmentRowSub(teamRecruitmentFixture(), NOW)).toEqual({ rest: RECRUITMENT_ROW_OFF_COPY });
    expect(recruitmentRowSub(OPEN, NOW)).toEqual({ strong: '아라·피보 모집 중', rest: ' · 23일 남음' });
    expect(recruitmentRowSub({ ...OPEN, positions: [] }, NOW).strong).toBe('포지션 무관 모집 중');
    expect(recruitmentRowSub(teamRecruitmentFixture({ lockedReason: 'TEAM_FULL' }), NOW).rest).toBe('정원이 차서 모집할 수 없어요');
  });
});

describe('팀원 모집 설정 시트', () => {
  it('꺼진 팀은 포지션을 골라야 시작할 수 있고, 시작하면 시트가 닫히며 줄 설명이 바뀐다', async () => {
    const user = userEvent.setup();
    start(teamRecruitmentFixture());
    renderRow();

    expect(await screen.findByText(RECRUITMENT_ROW_OFF_COPY)).toBeInTheDocument();
    await user.click(row());
    const sheet = await screen.findByRole('dialog', { name: '팀원 모집' });
    expect(within(sheet).getByRole('switch', { name: '팀원 모집 중' })).toHaveAttribute('aria-checked', 'false');
    expect(within(sheet).getByRole('button', { name: '포지션을 골라 주세요' })).toBeDisabled();
    expect(within(sheet).getByText(/30일 동안/)).toBeInTheDocument();

    await user.click(within(sheet).getByRole('button', { name: '아라' }));
    await user.click(within(sheet).getByRole('button', { name: '피보' }));
    await user.type(within(sheet).getByLabelText(/한 줄 소개/), '평일 저녁');
    expect(within(sheet).getByText('5/40')).toBeInTheDocument();
    expect(within(sheet).getByText(/끝나기 3일 전에 알려 드릴게요/)).toBeInTheDocument();
    await user.click(within(sheet).getByRole('button', { name: '모집 시작하기' }));

    expect(await screen.findByText('모집을 시작했어요. 팀 목록에 우리 팀이 보여요.')).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: '팀원 모집' })).not.toBeInTheDocument();
    expect(requests('POST')[0]?.body).toEqual({ positions: ['ala', 'pivo'], message: '평일 저녁' });
    expect(await screen.findByText('아라·피보 모집 중')).toBeInTheDocument();
    expect(row()).toHaveTextContent('아라·피보 모집 중 · 30일 남음');
  });

  it('포지션 무관을 고르면 빈 포지션으로 시작한다', async () => {
    const user = userEvent.setup();
    start(teamRecruitmentFixture());
    renderRow();
    await user.click(await screen.findByRole('button', { name: /팀원 모집/ }));
    const sheet = await screen.findByRole('dialog', { name: '팀원 모집' });
    await user.click(within(sheet).getByRole('button', { name: '포지션 무관' }));
    await user.click(within(sheet).getByRole('button', { name: '모집 시작하기' }));
    await waitFor(() => expect(requests('POST')).toHaveLength(1));
    expect(requests('POST')[0]?.body).toEqual({ positions: [], message: null });
  });

  it('모집 중이면 상태 상자에서 연장하고, 고친 내용만 저장할 수 있다', async () => {
    const user = userEvent.setup();
    start(OPEN);
    renderRow();
    await user.click(await screen.findByRole('button', { name: /팀원 모집/ }));
    const sheet = await screen.findByRole('dialog', { name: '팀원 모집' });

    expect(within(sheet).getByRole('switch', { name: '팀원 모집 중' })).toHaveAttribute('aria-checked', 'true');
    expect(within(sheet).getByText('23일 남음')).toBeInTheDocument();
    expect(within(sheet).getByText('기다리는 가입 신청 2명')).toBeInTheDocument();
    expect(within(sheet).getByRole('link', { name: '가입 신청 보기' })).toHaveAttribute('href', `/teams/${teamId}/members?tab=requests`);
    expect(within(sheet).getByRole('button', { name: '저장하기' })).toBeDisabled();

    await user.click(within(sheet).getByRole('button', { name: '오늘부터 30일로 연장' }));
    expect(await screen.findByText('1월 6일까지 모집해요.')).toBeInTheDocument();
    expect(within(sheet).getByText('30일 남음')).toBeInTheDocument();

    await user.click(within(sheet).getByRole('button', { name: '피보' }));
    await user.click(within(sheet).getByRole('button', { name: '저장하기' }));
    expect(await screen.findByText('모집 내용을 저장했어요.')).toBeInTheDocument();
    expect(requests('PATCH')[0]?.body).toEqual({ positions: ['ala'], message: '평일 저녁에 같이 뛸 아라 구해요' });
  });

  it('포지션을 전부 골라 저장하면 포지션 무관으로 저장되고 [저장하기]가 다시 꺼진다', async () => {
    const user = userEvent.setup();
    start(OPEN);
    renderRow();
    await user.click(await screen.findByRole('button', { name: /팀원 모집/ }));
    const sheet = await screen.findByRole('dialog', { name: '팀원 모집' });

    await user.click(within(sheet).getByRole('button', { name: '골레이로' }));
    await user.click(within(sheet).getByRole('button', { name: '픽소' }));
    await user.click(within(sheet).getByRole('button', { name: '저장하기' }));

    expect(await screen.findByText('모집 내용을 저장했어요.')).toBeInTheDocument();
    expect(requests('PATCH')[0]?.body).toEqual({ positions: [], message: '평일 저녁에 같이 뛸 아라 구해요' });
    expect(within(sheet).getByRole('button', { name: '저장하기' })).toBeDisabled();
    expect(within(sheet).getByRole('button', { name: '포지션 무관' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(sheet).getByRole('button', { name: '아라' })).toHaveAttribute('aria-pressed', 'false');
    expect(row()).toHaveTextContent('포지션 무관 모집 중');
  });

  it('모집 끝내기는 확인 창을 거치고, 끝내면 꺼진 상태로 돌아간다', async () => {
    const user = userEvent.setup();
    start(OPEN);
    renderRow();
    await user.click(await screen.findByRole('button', { name: /팀원 모집/ }));
    const sheet = await screen.findByRole('dialog', { name: '팀원 모집' });

    await user.click(within(sheet).getByRole('button', { name: '모집 끝내기' }));
    const confirmDialog = await screen.findByRole('dialog', { name: '모집을 끝낼까요?' });
    await user.click(within(confirmDialog).getByRole('button', { name: '모집 끝내기' }));

    expect(await screen.findByText('모집을 끝냈어요.')).toBeInTheDocument();
    expect(requests('POST', '/close')).toHaveLength(1);
    expect(await screen.findByText(RECRUITMENT_ROW_OFF_COPY)).toBeInTheDocument();
  });

  it('정원이 찬 팀은 입력이 잠기고 이유와 팀 정보 수정 링크를 보여 준다', async () => {
    const user = userEvent.setup();
    start(teamRecruitmentFixture({ lockedReason: 'TEAM_FULL' }));
    renderRow({ teamId, memberCount: 20, memberGoalCount: 20 });

    expect(await screen.findByText('정원이 차서 모집할 수 없어요')).toBeInTheDocument();
    await user.click(row());
    const sheet = await screen.findByRole('dialog', { name: '팀원 모집' });
    expect(within(sheet).getByText(/정원이 다 찼어요\(20\/20명\)/)).toBeInTheDocument();
    expect(within(sheet).getByRole('link', { name: '팀 정보 수정 ›' })).toHaveAttribute('href', `/teams/${teamId}/edit`);
    expect(within(sheet).getByRole('switch', { name: '팀원 모집 중' })).toBeDisabled();
    expect(within(sheet).getByRole('button', { name: '아라' })).toBeDisabled();
    expect(within(sheet).getByLabelText(/한 줄 소개/)).toBeDisabled();
    expect(within(sheet).getByRole('button', { name: '모집할 수 없어요' })).toBeDisabled();
  });

  it('포지션이 없는 종목은 포지션 칸 없이 바로 시작할 수 있다', async () => {
    const user = userEvent.setup();
    start(teamRecruitmentFixture({ positionOptions: [] }));
    renderRow();
    await user.click(await screen.findByRole('button', { name: /팀원 모집/ }));
    const sheet = await screen.findByRole('dialog', { name: '팀원 모집' });
    expect(within(sheet).queryByText('구하는 포지션')).not.toBeInTheDocument();
    await user.click(within(sheet).getByRole('button', { name: '모집 시작하기' }));
    await waitFor(() => expect(requests('POST')).toHaveLength(1));
    expect(requests('POST')[0]?.body).toEqual({ positions: [], message: null });
  });

  it('다른 운영진이 먼저 켰으면(409) 이유를 보여 주고 지금 상태를 다시 읽는다', async () => {
    const user = userEvent.setup();
    start(teamRecruitmentFixture());
    renderRow();
    await user.click(await screen.findByRole('button', { name: /팀원 모집/ }));
    const sheet = await screen.findByRole('dialog', { name: '팀원 모집' });
    await user.click(within(sheet).getByRole('button', { name: '아라' }));
    mock.state.current = { ...OPEN };
    await user.click(within(sheet).getByRole('button', { name: '모집 시작하기' }));

    expect(await within(screen.getByRole('dialog', { name: '팀원 모집' })).findByRole('switch', { name: '팀원 모집 중' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    expect(requests('GET').length).toBeGreaterThanOrEqual(2);
  });
});
