/**
 * 팀 관리 시트의 '팀원 모집' 줄과 설정 시트(2026-12-07 시안, 2026-12-19 나이대·기간 달력·필수 소개 개편) —
 * 꺼짐·모집 중·예정·잠김 모양과 시작·저장(마감일 바꾸기)·끝내기가 서버 값으로 바뀌는지 본다.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';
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
  ageGroupFromBirthDate,
  clampRecruitmentMessage,
  initialRecruitmentPeriod,
  initialRecruitmentSelection,
  isPeriodDateSelectable,
  pickPeriodDate,
  recruitmentAgeLabel,
  recruitmentDaysLeft,
  recruitmentRowSub,
  selectionToAgeGroups,
  selectionToPositions,
  toggleRecruitmentAge,
  RECRUITMENT_ROW_ERROR_COPY,
  RECRUITMENT_ROW_LOADING_COPY,
  RECRUITMENT_ROW_OFF_COPY,
  TeamRecruitmentMenuRow,
  TeamRecruitmentSheetHost,
  toggleRecruitmentPosition,
} from './team-recruitment-sheet';
import { periodDays } from '@/components/v1-ui/period-field';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }) }));

const { teamId, now } = TEAM_RECRUITMENT_MSW;
const NOW = new Date(now);
const OPEN = teamRecruitmentFixture({
  status: 'open',
  positions: ['ala', 'pivo'],
  message: '평일 저녁에 같이 뛸 아라 구해요',
  startedAt: '2026-11-29T15:00:00.000Z',
  endsAt: '2026-12-29T15:00:00.000Z',
  startDate: '2026-11-30',
  endDate: '2026-12-29',
  pendingJoinApplicationCount: 2,
});
const SCHEDULED = teamRecruitmentFixture({
  status: 'scheduled',
  positions: [],
  ageGroups: ['20s', '30s'],
  message: '주말 아침 풋살',
  startedAt: '2026-12-09T15:00:00.000Z',
  endsAt: '2026-12-20T15:00:00.000Z',
  startDate: '2026-12-10',
  endDate: '2026-12-20',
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

/** 팀 관리 시트의 줄 + 항상 그려 두는 설정 시트(실제로는 시트가 줄을 감싸지만, 여기선 두 조각의 이어짐만 본다). */
function RowWithSheet({ operation }: { operation: { teamId: string; memberCount: number; memberGoalCount: number | null } }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <TeamRecruitmentMenuRow operation={operation} onOpen={() => setOpen(true)} />
      <TeamRecruitmentSheetHost operation={operation} open={open} onClose={() => setOpen(false)} />
    </>
  );
}

function renderRow(operation = { teamId, memberCount: 12, memberGoalCount: 20 }) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <RowWithSheet operation={operation} />
    </QueryClientProvider>,
  );
}

const row = () => screen.getByRole('button', { name: /팀원 모집/ });
const requests = (method: string, suffix = '') =>
  mock.state.requests.filter((r) => r.method === method && r.path === `/api/v1/teams/${teamId}/recruitment${suffix}`);

describe('모집 규칙 도우미', () => {
  it('나이대를 짧게 쓴다 — 이어지면 ~, 떨어지면 ·, 무관이면 쓰지 않는다', () => {
    expect(recruitmentAgeLabel([])).toBeNull();
    expect(recruitmentAgeLabel(['teens', '20s', '30s', '40s', '50_plus'])).toBeNull();
    expect(recruitmentAgeLabel(['20s'])).toBe('20대');
    expect(recruitmentAgeLabel(['50_plus'])).toBe('50대+');
    expect(recruitmentAgeLabel(['30s', '20s'])).toBe('20~30대');
    expect(recruitmentAgeLabel(['40s', '50_plus'])).toBe('40대 이상');
    expect(recruitmentAgeLabel(['teens', '20s', '40s'])).toBe('10·20·40대');
    expect(recruitmentAgeLabel(['20s', '50_plus'])).toBe('20·50대+');
  });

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

  it('나이대는 무관이 기본이고, 다 풀면 무관으로 돌아가며, 다 고르면 무관으로 보낸다', () => {
    expect(toggleRecruitmentAge('any', '20s')).toEqual(['20s']);
    expect(toggleRecruitmentAge(['20s'], '20s')).toBe('any');
    expect(toggleRecruitmentAge(['20s'], 'any')).toBe('any');
    expect(selectionToAgeGroups(['30s', '20s'])).toEqual(['20s', '30s']);
    expect(selectionToAgeGroups(['teens', '20s', '30s', '40s', '50_plus'])).toEqual([]);
    expect(selectionToAgeGroups('any')).toEqual([]);
  });

  it('달력은 시작일 → 마감일 순서로 고르고, 시작보다 앞을 누르면 새 시작일이다', () => {
    const empty = { start: null, end: null };
    expect(pickPeriodDate(empty, '2026-12-10')).toEqual({ start: '2026-12-10', end: null });
    expect(pickPeriodDate({ start: '2026-12-10', end: null }, '2026-12-20')).toEqual({ start: '2026-12-10', end: '2026-12-20' });
    expect(pickPeriodDate({ start: '2026-12-10', end: null }, '2026-12-08')).toEqual({ start: '2026-12-08', end: null });
    expect(pickPeriodDate({ start: '2026-12-10', end: '2026-12-20' }, '2026-12-15')).toEqual({ start: '2026-12-15', end: null });
    // 이미 시작한 모집은 시작일이 고정이고 마감일만 바뀐다.
    expect(pickPeriodDate({ start: '2026-11-30', end: '2026-12-29' }, '2026-12-25', '2026-11-30')).toEqual({ start: '2026-11-30', end: '2026-12-25' });
    expect(periodDays('2026-12-19', '2026-12-31')).toBe(13);
  });

  it('지난 날과 30일을 넘는 날은 누를 수 없다', () => {
    const today = '2026-12-07';
    expect(isPeriodDateSelectable({ start: null, end: null }, '2026-12-06', today)).toBe(false);
    expect(isPeriodDateSelectable({ start: null, end: null }, '2027-03-01', today)).toBe(true);
    expect(isPeriodDateSelectable({ start: '2026-12-07', end: null }, '2027-01-05', today)).toBe(true);
    expect(isPeriodDateSelectable({ start: '2026-12-07', end: null }, '2027-01-06', today)).toBe(false);
    // 이미 시작한 모집은 오늘부터 30일까지 — 시작일부터 30일(12-29)을 넘어 마감일을 늘릴 수 있다.
    expect(isPeriodDateSelectable({ start: '2026-11-30', end: '2026-12-29' }, '2026-12-30', today, '2026-11-30')).toBe(true);
    expect(isPeriodDateSelectable({ start: '2026-11-30', end: '2026-12-29' }, '2027-01-05', today, '2026-11-30')).toBe(true);
    expect(isPeriodDateSelectable({ start: '2026-11-30', end: '2026-12-29' }, '2027-01-06', today, '2026-11-30')).toBe(false);
    expect(isPeriodDateSelectable({ start: '2026-11-30', end: '2026-12-29' }, '2026-12-06', today, '2026-11-30')).toBe(false);
  });

  it('생년월일로 만 나이대를 센다 — 모르면 거르지 않는다', () => {
    expect(ageGroupFromBirthDate('19950101', '2026-12-07')).toBe('30s');
    expect(ageGroupFromBirthDate('19961208', '2026-12-07')).toBe('20s');
    expect(ageGroupFromBirthDate('1996-12-07', '2026-12-07')).toBe('30s');
    expect(ageGroupFromBirthDate('20100101', '2026-12-07')).toBe('teens');
    expect(ageGroupFromBirthDate('19600101', '2026-12-07')).toBe('50_plus');
    expect(ageGroupFromBirthDate(null, '2026-12-07')).toBeUndefined();
    expect(ageGroupFromBirthDate('abc', '2026-12-07')).toBeUndefined();
  });

  it('한 줄 소개는 한 줄로 만들고 40자(이모지 한 글자)에서 자른다', () => {
    expect(clampRecruitmentMessage('가\n나')).toBe('가 나');
    expect([...clampRecruitmentMessage('⚽'.repeat(45))]).toHaveLength(40);
  });

  it('남은 날은 올림하고 끝나는 날에도 1일로 센다', () => {
    expect(recruitmentDaysLeft('2026-12-30T03:00:00.000Z', NOW)).toBe(23);
    expect(recruitmentDaysLeft('2026-12-07T04:00:00.000Z', NOW)).toBe(1);
  });

  it('처음 쓰는 팀은 아무것도 고르지 않은 채로, 기간은 비워서 연다 — 모집 중·예정이면 지금 기간을 채운다', () => {
    expect(initialRecruitmentSelection(teamRecruitmentFixture())).toBeNull();
    expect(initialRecruitmentSelection(teamRecruitmentFixture({ positionOptions: [] }))).toBe('any');
    expect(initialRecruitmentSelection(OPEN)).toEqual(['ala', 'pivo']);
    expect(initialRecruitmentSelection(teamRecruitmentFixture({ startedAt: OPEN.startedAt, positions: [] }))).toBe('any');
    expect(initialRecruitmentPeriod(teamRecruitmentFixture({ startedAt: OPEN.startedAt }))).toEqual({ start: null, end: null });
    expect(initialRecruitmentPeriod(OPEN)).toEqual({ start: '2026-11-30', end: '2026-12-29' });
  });

  it('운영 메뉴 줄 설명은 상태마다 다르다', () => {
    expect(recruitmentRowSub(undefined, NOW)).toEqual({ rest: RECRUITMENT_ROW_LOADING_COPY });
    expect(recruitmentRowSub(undefined, NOW, true)).toEqual({ rest: RECRUITMENT_ROW_ERROR_COPY });
    expect(recruitmentRowSub(teamRecruitmentFixture(), NOW)).toEqual({ rest: RECRUITMENT_ROW_OFF_COPY });
    expect(recruitmentRowSub(OPEN, NOW)).toEqual({ strong: '아라·피보 모집 중', rest: ' · 23일 남음' });
    expect(recruitmentRowSub({ ...OPEN, positions: [] }, NOW).strong).toBe('포지션 무관 모집 중');
    expect(recruitmentRowSub(SCHEDULED, NOW)).toEqual({ strong: '모집 예정', rest: ' · 12월 10일(목) 시작' });
    expect(recruitmentRowSub(teamRecruitmentFixture({ lockedReason: 'TEAM_FULL' }), NOW).rest).toBe('정원이 차서 모집할 수 없어요');
  });
});

async function openSheet() {
  await userEvent.setup().click(await screen.findByRole('button', { name: /팀원 모집/ }));
  return screen.findByRole('dialog', { name: '팀원 모집' });
}

describe('팀원 모집 설정 시트', () => {
  it('닫기 버튼·켜기 스위치·안내 글 없이 포지션·나이대·기간·한 줄 소개를 채워 시작한다', async () => {
    const user = userEvent.setup();
    start(teamRecruitmentFixture());
    renderRow();

    expect(await screen.findByText(RECRUITMENT_ROW_OFF_COPY)).toBeInTheDocument();
    await user.click(row());
    const sheet = await screen.findByRole('dialog', { name: '팀원 모집' });
    expect(within(sheet).queryByRole('button', { name: '닫기' })).not.toBeInTheDocument();
    expect(within(sheet).queryByRole('switch')).not.toBeInTheDocument();
    expect(within(sheet).queryByText(/알려 드릴게요/)).not.toBeInTheDocument();
    expect(within(sheet).getByRole('button', { name: '무관', pressed: false, description: undefined })).toBeDefined();
    expect(within(sheet).getByText('시작일과 마감일을 골라 주세요')).toBeInTheDocument();

    // 아무것도 안 고르고 누르면 빠진 칸을 알려 준다(요청은 보내지 않는다).
    await user.click(within(sheet).getByRole('button', { name: '모집 시작하기' }));
    expect(within(sheet).getByText('구하는 포지션을 골라 주세요.')).toBeInTheDocument();
    expect(within(sheet).getByText('모집 기간을 골라 주세요.')).toBeInTheDocument();
    expect(within(sheet).getByText('한 줄 소개를 적어 주세요.')).toBeInTheDocument();
    expect(requests('POST')).toHaveLength(0);

    await user.click(within(sheet).getByRole('button', { name: '아라' }));
    await user.click(within(sheet).getByRole('button', { name: '피보' }));
    await user.click(within(sheet).getByRole('button', { name: '20대' }));
    await user.click(within(sheet).getByRole('button', { name: '30대' }));
    await user.click(within(sheet).getByRole('button', { name: '여성' }));
    await user.click(within(sheet).getByRole('button', { name: '모집 기간' }));
    expect(within(sheet).getByRole('button', { name: '12월 6일(일)' })).toBeDisabled();
    await user.click(within(sheet).getByRole('button', { name: '12월 7일(월)' }));
    await user.click(within(sheet).getByRole('button', { name: '12월 20일(일)' }));
    await user.click(within(sheet).getByRole('button', { name: '완료' }));
    expect(within(sheet).getByText('14일')).toBeInTheDocument();
    await user.type(within(sheet).getByLabelText(/한 줄 소개/), '평일 저녁{Enter}');
    expect(within(sheet).getByText('5/40')).toBeInTheDocument();
    await user.click(within(sheet).getByRole('button', { name: '모집 시작하기' }));

    expect(await screen.findByText('모집을 시작했어요. 팀 목록에 우리 팀이 보여요.')).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: '팀원 모집' })).not.toBeInTheDocument();
    expect(requests('POST')[0]?.body).toEqual({
      positions: ['ala', 'pivo'],
      ageGroups: ['20s', '30s'],
      gender: 'female',
      message: '평일 저녁',
      startDate: '2026-12-07',
      endDate: '2026-12-20',
    });
    expect(row()).toHaveTextContent('아라·피보 모집 중 · 14일 남음');
  });

  it('무관을 고르고 시작일을 뒤로 잡으면 예정으로 시작한다', async () => {
    const user = userEvent.setup();
    start(teamRecruitmentFixture());
    renderRow();
    const sheet = await openSheet();
    await user.click(within(sheet).getAllByRole('button', { name: '무관' })[0]);
    await user.click(within(sheet).getByRole('button', { name: /^모집 기간/ }));
    await user.click(within(sheet).getByRole('button', { name: '12월 10일(목)' }));
    await user.click(within(sheet).getByRole('button', { name: '12월 20일(일)' }));
    await user.type(within(sheet).getByLabelText(/한 줄 소개/), '같이 뛰어요');
    await user.click(within(sheet).getByRole('button', { name: '모집 시작하기' }));

    expect(await screen.findByText('12월 10일(목)부터 팀 목록에 우리 팀이 보여요.')).toBeInTheDocument();
    expect(requests('POST')[0]?.body).toEqual({ positions: [], ageGroups: [], gender: 'any', message: '같이 뛰어요', startDate: '2026-12-10', endDate: '2026-12-20' });
    expect(row()).toHaveTextContent('모집 예정 · 12월 10일(목) 시작');
  });

  it('모집 중이면 시작일은 그대로 두고 마감일만 바꿔 저장한다 — 연장 버튼은 없다', async () => {
    const user = userEvent.setup();
    start(OPEN);
    renderRow();
    const sheet = await openSheet();

    expect(within(sheet).getByText('23일 남음')).toBeInTheDocument();
    expect(within(sheet).getByText('기다리는 가입 신청 2명')).toBeInTheDocument();
    expect(within(sheet).getByRole('link', { name: '가입 신청 보기' })).toHaveAttribute('href', `/teams/${teamId}/members?tab=requests`);
    expect(within(sheet).queryByRole('button', { name: /연장/ })).not.toBeInTheDocument();
    expect(within(sheet).getByText('마감일만 바꿀 수 있어요')).toBeInTheDocument();
    expect(within(sheet).getByRole('button', { name: '저장하기' })).toBeDisabled();

    await user.click(within(sheet).getByRole('button', { name: /^모집 기간/ }));
    // 공휴일은 일요일처럼 빨간 날이고 읽기 라벨에 이름이 붙는다(2026-12-22 A안).
    expect(within(sheet).getByRole('button', { name: /^12월 25일\(금\), 성탄절/ })).toHaveClass('is-holiday');
    await user.click(within(sheet).getByRole('button', { name: /12월 25일\(금\)/ }));
    await user.click(within(sheet).getByRole('button', { name: '피보' }));
    await user.click(within(sheet).getByRole('button', { name: '저장하기' }));
    expect(await screen.findByText('모집 내용을 저장했어요.')).toBeInTheDocument();
    expect(requests('PATCH')[0]?.body).toEqual({
      positions: ['ala'],
      ageGroups: [],
      gender: 'any',
      message: '평일 저녁에 같이 뛸 아라 구해요',
      startDate: '2026-11-30',
      endDate: '2026-12-25',
    });
    expect(within(sheet).getByRole('button', { name: '저장하기' })).toBeDisabled();
  });

  it('포지션을 전부 골라 저장하면 무관으로 저장되고 [저장하기]가 다시 꺼진다', async () => {
    const user = userEvent.setup();
    start(OPEN);
    renderRow();
    const sheet = await openSheet();

    await user.click(within(sheet).getByRole('button', { name: '골레이로' }));
    await user.click(within(sheet).getByRole('button', { name: '픽소' }));
    await user.click(within(sheet).getByRole('button', { name: '저장하기' }));

    expect(await screen.findByText('모집 내용을 저장했어요.')).toBeInTheDocument();
    expect(requests('PATCH')[0]?.body).toMatchObject({ positions: [] });
    expect(within(sheet).getByRole('button', { name: '저장하기' })).toBeDisabled();
    expect(within(sheet).getAllByRole('button', { name: '무관' })[0]).toHaveAttribute('aria-pressed', 'true');
    expect(within(sheet).getByRole('button', { name: '아라' })).toHaveAttribute('aria-pressed', 'false');
    expect(row()).toHaveTextContent('포지션 무관 모집 중');
  });

  it('예정인 모집은 나이대를 채워 열고, 끝내기는 확인 창을 거쳐 꺼진 상태로 돌아간다', async () => {
    const user = userEvent.setup();
    start(SCHEDULED);
    renderRow();
    const sheet = await openSheet();
    expect(within(sheet).getByText(/12월 10일\(목\)부터 팀 목록에 보여요/)).toBeInTheDocument();
    expect(within(sheet).getByRole('button', { name: '20대' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(sheet).getAllByRole('button', { name: '무관' })[1]).toHaveAttribute('aria-pressed', 'false');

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
    expect(within(sheet).getByRole('button', { name: '아라' })).toBeDisabled();
    expect(within(sheet).getByRole('button', { name: '20대' })).toBeDisabled();
    expect(within(sheet).getByRole('button', { name: /^모집 기간/ })).toBeDisabled();
    expect(within(sheet).getByLabelText(/한 줄 소개/)).toBeDisabled();
    expect(within(sheet).getByRole('button', { name: '모집할 수 없어요' })).toBeDisabled();
  });

  it('포지션이 없는 종목은 포지션 칸 없이 나이대부터 보인다', async () => {
    start(teamRecruitmentFixture({ positionOptions: [] }));
    renderRow();
    const sheet = await openSheet();
    expect(within(sheet).queryByText('구하는 포지션')).not.toBeInTheDocument();
    expect(within(sheet).getByText('나이대')).toBeInTheDocument();
  });

  it('다른 운영진이 먼저 켰으면(409) 이유를 보여 주고 지금 상태를 다시 읽는다', async () => {
    const user = userEvent.setup();
    start(teamRecruitmentFixture());
    renderRow();
    const sheet = await openSheet();
    await user.click(within(sheet).getByRole('button', { name: '아라' }));
    await user.click(within(sheet).getByRole('button', { name: /^모집 기간/ }));
    await user.click(within(sheet).getByRole('button', { name: '12월 7일(월)' }));
    await user.click(within(sheet).getByRole('button', { name: '12월 8일(화)' }));
    await user.type(within(sheet).getByLabelText(/한 줄 소개/), '구해요');
    mock.state.current = { ...OPEN };
    await user.click(within(sheet).getByRole('button', { name: '모집 시작하기' }));

    expect(await within(screen.getByRole('dialog', { name: '팀원 모집' })).findByText('기다리는 가입 신청 2명')).toBeInTheDocument();
    expect(requests('GET').length).toBeGreaterThanOrEqual(2);
  });
});
