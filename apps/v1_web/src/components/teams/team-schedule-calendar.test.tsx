import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InternalMatchListItem } from '@/hooks/use-team-internal-matches';
import type { V1TeamUpcomingGame } from '@/hooks/use-v1-api';
import type { V1TeamScheduleListItem } from '@/types/api';
import { game, schedule } from './team-schedule-calendar.fixtures';
import { TeamScheduleCalendar } from './team-schedule-calendar';

/**
 * 팀 상세 [일정] 탭 E안(2026-12-03 확정). 기본 한 주 → 펼치면 한 달, 고른 날 목록, 줄에서 바로 응답,
 * 운영진 [일정 만들기] 시트. 예전 "다가오는 경기" 카드의 명단·전술 입구 규칙(Task 179 팀 A, G13 F57)도 여기서 지킨다.
 */

const mocks = vi.hoisted(() => ({
  schedules: vi.fn(),
  games: vi.fn(),
  internal: vi.fn(),
  mutate: vi.fn(),
  voteAnswer: vi.fn(),
  attendanceHookArgs: [] as Array<[string, string]>,
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }) }));
vi.mock('@/hooks/use-v1-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-v1-api')>()),
  useV1TeamSchedules: (...args: unknown[]) => mocks.schedules(...args),
  useV1TeamUpcomingGames: () => mocks.games(),
  useV1SetMyScheduleAttendance: (teamId: string, scheduleId: string) => {
    mocks.attendanceHookArgs.push([teamId, scheduleId]);
    return { mutate: (body: unknown, options: unknown) => mocks.mutate(scheduleId, body, options), isPending: false };
  },
}));
vi.mock('@/hooks/use-team-internal-matches', () => ({
  useTeamInternalMatches: () => mocks.internal(),
  useAnswerInternalMatchVote: () => ({ mutate: (body: unknown, options: unknown) => mocks.voteAnswer(body, options), isPending: false }),
  internalMatchErrorMessageUnlessGated: (_err: unknown, fallback: string) => fallback,
}));

const TEAM_ID = 'team-1';
const NOW = new Date('2026-12-03T03:00:00.000Z'); // 12월 3일(목) 12:00 KST

function data({
  schedules = [],
  games = [],
  internal = [],
}: { schedules?: V1TeamScheduleListItem[]; games?: V1TeamUpcomingGame[]; internal?: InternalMatchListItem[] } = {}) {
  mocks.schedules.mockReturnValue({ isLoading: false, isError: false, data: { items: schedules, nextCursor: null }, refetch: vi.fn() });
  mocks.games.mockReturnValue({ isLoading: false, isError: false, data: { items: games } });
  mocks.internal.mockReturnValue({ isLoading: false, isError: false, data: { items: internal, hasMore: false } });
}

function renderCalendar(props: Partial<{ canManageSchedules: boolean; canManageRosters: boolean; canManageInternalMatches: boolean }> = {}) {
  const client = new QueryClient();
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  const view = render(
    <QueryClientProvider client={client}>
      <TeamScheduleCalendar
        teamId={TEAM_ID}
        canManageSchedules={props.canManageSchedules ?? false}
        canManageRosters={props.canManageRosters ?? false}
        canManageInternalMatches={props.canManageInternalMatches ?? false}
        now={NOW}
      />
    </QueryClientProvider>,
  );
  return { ...view, invalidate };
}

const day = (name: RegExp) => screen.getByRole('button', { name });
const rowOf = (text: string) => screen.getByText(text).closest('li') as HTMLElement;

beforeEach(() => {
  mocks.mutate.mockReset();
  mocks.attendanceHookArgs.length = 0;
  try {
    window.localStorage.clear();
  } catch {
    // 저장소가 없는 환경이면 지울 것도 없다.
  }
});

describe('팀 일정 달력 — 주·달 보기', () => {
  it('공휴일은 일요일처럼 빨간 날로 칠하고, 이름은 읽기 라벨과 고른 날 제목에 붙인다(2026-12-22 A안)', async () => {
    data();
    renderCalendar();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: '달력 펼치기' }));

    const christmas = day(/^12월 25일 \(금\), 성탄절, 일정 없음/);
    expect(christmas).toHaveClass('is-holiday');
    expect(christmas).not.toHaveClass('is-sunday');
    expect(day(/^12월 24일 \(목\), 일정 없음/)).not.toHaveClass('is-holiday');

    await user.click(christmas);
    expect(screen.getByRole('heading', { name: '12월 25일 (금) · 성탄절' })).toBeInTheDocument();
    await user.click(day(/^12월 24일 \(목\)/));
    expect(screen.getByRole('heading', { name: '12월 24일 (목)' })).toBeInTheDocument();
  });

  it('처음엔 오늘이 든 주를 보이고 오늘 목록과 이번 주 남은 일정을 보인다', () => {
    data({ schedules: [schedule({ id: 'today', title: '오늘 훈련', startAt: '2026-12-03T10:00:00.000Z', endAt: '2026-12-03T12:00:00.000Z' }), schedule({ id: 'sat', title: '토요 훈련' })] });
    renderCalendar();

    expect(screen.getByText('11.30 – 12.6')).toBeInTheDocument();
    expect(screen.getByText('11.30 – 12.6').parentElement).toHaveTextContent('12월 1주 11.30 – 12.6');
    expect(within(screen.getByRole('group', { name: '날짜 고르기' })).getAllByRole('button')).toHaveLength(7);
    expect(day(/^12월 3일 \(목\), 오늘, 일정 1개/)).toHaveAttribute('aria-pressed', 'true');
    expect(day(/^12월 5일 \(토\), 일정 1개/)).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('heading', { name: '오늘 · 12월 3일 (목)' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '이번 주 남은 일정' })).toBeInTheDocument();
    expect(screen.getByText('토요 훈련')).toBeInTheDocument();
    // 이번 주 기간으로 묻는 게 아니라, 그 주가 든 달 달력 전체 기간으로 묻는다.
    expect(mocks.schedules).toHaveBeenLastCalledWith(TEAM_ID, { from: '2026-11-29T15:00:00.000Z', to: '2027-01-03T14:59:59.999Z', limit: 100 });
  });

  it('이번 주 남은 일정은 고른 날과 상관없이 오늘 뒤 날짜이고, 고른 날 일정은 위 묶음에만 있다', async () => {
    data({
      schedules: [
        schedule({ id: 'fri', title: '금요 훈련', startAt: '2026-12-04T10:00:00.000Z', endAt: '2026-12-04T12:00:00.000Z' }),
        schedule({ id: 'sat', title: '토요 훈련' }),
        schedule({ id: 'next', title: '다음 주 훈련', startAt: '2026-12-08T10:00:00.000Z', endAt: '2026-12-08T12:00:00.000Z' }),
      ],
    });
    renderCalendar();
    const user = userEvent.setup();
    const restOfWeek = () => screen.getByRole('heading', { name: '이번 주 남은 일정' }).closest('section') as HTMLElement;

    // 이번 주 앞날(화)을 골라도 남은 일정은 오늘(목) 뒤 — 금·토 그대로.
    await user.click(day(/^12월 1일 \(화\)/));
    expect(within(restOfWeek()).getByText('금요 훈련')).toBeInTheDocument();
    expect(within(restOfWeek()).getByText('토요 훈련')).toBeInTheDocument();

    // 남은 날 중 하나(금)를 고르면 그 날은 위 묶음에만 있고 아래에서는 빠진다.
    await user.click(day(/^12월 4일 \(금\)/));
    expect(screen.getAllByText('금요 훈련')).toHaveLength(1);
    expect(within(restOfWeek()).queryByText('금요 훈련')).toBeNull();
    expect(within(restOfWeek()).getByText('토요 훈련')).toBeInTheDocument();

    // 다음 주로 넘어가도 이번 주 남은 일정은 그대로다.
    await user.click(screen.getByRole('button', { name: '다음 주' }));
    await user.click(day(/^12월 8일 \(화\)/));
    expect(screen.getByText('다음 주 훈련')).toBeInTheDocument();
    expect(within(restOfWeek()).getByText('금요 훈련')).toBeInTheDocument();
    expect(within(restOfWeek()).queryByText('다음 주 훈련')).toBeNull();
  });

  it('A안: 오늘은 테두리·고른 날은 채운 원·일요일 표시, 고른 날 제목 옆에 개수, 줄 왼쪽 날짜 기둥과 종류 색 점', async () => {
    data({
      schedules: [
        schedule({ id: 'today', title: '오늘 훈련', startAt: '2026-12-03T10:00:00.000Z', endAt: '2026-12-03T12:00:00.000Z', myAttendanceStatus: 'GOING' }),
        schedule({ id: 'today2', title: '오늘 저녁 훈련', startAt: '2026-12-03T11:00:00.000Z', endAt: '2026-12-03T13:00:00.000Z' }),
      ],
    });
    renderCalendar();

    const today = day(/^12월 3일 \(목\), 오늘/);
    expect(today).toHaveClass('is-today', 'is-selected');
    expect(day(/^12월 6일 \(일\)/)).toHaveClass('is-sunday');
    expect(day(/^12월 5일 \(토\)/)).not.toHaveClass('is-sunday');
    await userEvent.setup().click(day(/^12월 5일 \(토\)/));
    expect(day(/^12월 3일 \(목\), 오늘/)).not.toHaveClass('is-selected');
    expect(day(/^12월 5일 \(토\)/)).toHaveClass('is-selected');
    await userEvent.setup().click(day(/^12월 3일 \(목\), 오늘/));

    const heading = screen.getByRole('heading', { name: '오늘 · 12월 3일 (목)' });
    expect(heading.parentElement).toHaveTextContent('오늘 · 12월 3일 (목)2개');
    const row = rowOf('오늘 훈련');
    expect(row.querySelector('.tm-team-cal-row-meta .tm-team-cal-dot')).toHaveClass('tm-team-cal-dot-teal');
    // 날짜 기둥은 그날 첫 줄에만 보이고, 화면 읽기용 날짜는 줄마다 있다.
    expect(row.querySelector('.tm-team-cal-row-date')).toHaveTextContent('12월 3일 (목)목3');
    expect(rowOf('오늘 저녁 훈련')).toHaveClass('is-same-day');
    expect(rowOf('오늘 저녁 훈련').querySelector('.tm-team-cal-row-date')).toHaveTextContent(/^12월 3일 \(목\)$/);
    expect(within(row).getByText('참석')).toHaveClass('tm-badge-green');
    expect(within(row).getByText('훈련')).toBeInTheDocument();
    // 응답 안 한 일정은 배지 대신 바로 고르는 버튼.
    expect(within(rowOf('오늘 저녁 훈련')).getByRole('button', { name: '오늘 저녁 훈련 참석' })).toBeInTheDocument();
  });

  it('날을 고르면 그날 목록으로 바뀌고, 일정이 없으면 비었다고 말한다', async () => {
    data({ schedules: [schedule({ id: 'sat', title: '토요 훈련' })] });
    renderCalendar();
    const user = userEvent.setup();

    await user.click(day(/^12월 5일 \(토\)/));
    expect(screen.getByRole('heading', { name: '12월 5일 (토)' })).toBeInTheDocument();
    expect(screen.getByText('토요 훈련')).toBeInTheDocument();

    await user.click(day(/^12월 4일 \(금\)/));
    expect(screen.getByText('이 날은 일정이 없어요')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '이 날 일정 만들기' })).toBeNull();
  });

  it('펼친 달력의 칩으로 아래 목록을 고른 날·응답 안 한 일정·날짜 미정 경기로 바꾸고, 날짜를 누르면 고른 날로 돌아간다', async () => {
    data({
      schedules: [
        schedule({ id: 'wed', title: '수요 훈련', startAt: '2026-12-09T10:00:00.000Z', endAt: '2026-12-09T12:00:00.000Z' }),
        schedule({ id: 'sat', title: '토요 훈련' }),
        schedule({ id: 'answered', title: '답한 훈련', startAt: '2026-12-10T10:00:00.000Z', endAt: '2026-12-10T12:00:00.000Z', myAttendanceStatus: 'GOING' }),
      ],
      games: [game({ gameId: 'g-x', opponentName: '번개FC', scheduledAt: null })],
    });
    renderCalendar();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: '달력 펼치기' }));

    const chips = within(screen.getByRole('group', { name: '아래 목록 고르기' }));
    expect(chips.getByRole('button', { name: '오늘' })).toHaveAttribute('aria-pressed', 'true');
    // 펼쳐도 날짜 미정 경기는 묶음 대신 칩으로 찾는다(제보 6번) — 고른 날 목록에는 섞이지 않는다.
    expect(screen.queryByRole('heading', { name: '날짜 미정 경기' })).toBeNull();

    // 제보 7번: 응답 안 한 일정 모음 — 날짜와 함께 보이고 그 자리에서 응답한다.
    await user.click(chips.getByRole('button', { name: '응답 안 한 일정 2개' }));
    expect(chips.getByRole('button', { name: '응답 안 한 일정 2개' })).toHaveAttribute('aria-pressed', 'true');
    const block = screen.getByRole('heading', { name: '응답 안 한 일정' }).closest('section') as HTMLElement;
    expect(within(block).getByText('토요 훈련')).toBeInTheDocument();
    expect(within(block).getByText('수요 훈련')).toBeInTheDocument();
    expect(within(block).queryByText('답한 훈련')).toBeNull();
    expect(within(block).getByText(/12월 9일 \(수\)/)).toBeInTheDocument();
    await user.click(within(block).getByRole('button', { name: '수요 훈련 참석' }));
    expect(mocks.mutate).toHaveBeenCalledWith('wed', { status: 'GOING', expectedVersion: 0 }, expect.anything());

    await user.click(chips.getByRole('button', { name: '날짜 미정 경기 1개' }));
    expect(screen.getByRole('heading', { name: '날짜 미정 경기' })).toBeInTheDocument();
    expect(screen.getByText('vs 번개FC')).toBeInTheDocument();

    // 날짜를 누르면 목록은 그 날로 돌아간다 — 칩도 그 날 이름으로 바뀐다.
    await user.click(day(/^12월 9일 \(수\)/));
    expect(within(screen.getByRole('group', { name: '아래 목록 고르기' })).getByRole('button', { name: '12월 9일 (수)' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('heading', { name: '12월 9일 (수)' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: '날짜 미정 경기' })).toBeNull();
  });

  it('[달력 펼치기]는 한 달 달력·색 설명·요약을 보이고, 펼친 상태를 이 기기에 기억한다', async () => {
    data({ schedules: [schedule({ id: 'sat' }), schedule({ id: 'answered', startAt: '2026-12-09T10:00:00.000Z', endAt: '2026-12-09T12:00:00.000Z', myAttendanceStatus: 'GOING' })] });
    const { unmount } = renderCalendar();
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: '달력 펼치기' }));
    expect(screen.getByText('2026년 12월')).toBeInTheDocument();
    expect(within(screen.getByRole('group', { name: '날짜 고르기' })).getAllByRole('button')).toHaveLength(35);
    // 색 설명 줄은 없애고 제목 옆 [?] 로 옮겼다(2026-12-18).
    expect(screen.queryByRole('list', { name: '일정 종류 색' })).toBeNull();
    expect(screen.getByRole('button', { name: '일정 색 안내' })).toHaveClass('tm-tap-44');
    expect(screen.getByText('12월 일정 2개')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '응답 안 한 일정 1개' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: '달력 접기' })).toHaveAttribute('aria-expanded', 'true');
    unmount();

    renderCalendar();
    expect(await screen.findByText('2026년 12월')).toBeInTheDocument();
  });

  it('[?] 를 누르면 점 색 안내가 뜨고, 다시 누르거나 Esc 를 누르면 닫힌다', async () => {
    data();
    renderCalendar();
    const user = userEvent.setup();
    expect(screen.queryByRole('region', { name: '달력 점 색 안내' })).toBeNull();
    const help = screen.getByRole('button', { name: '일정 색 안내' });
    await user.click(help);
    const pop = screen.getByRole('region', { name: '달력 점 색 안내' });
    expect(pop).toHaveTextContent('리그리그 경기');
    expect(pop).toHaveTextContent('자체전팀 내 경기(자체전)');
    expect(pop).toHaveTextContent('이벤트모임·행사 등');
    expect(help).toHaveAttribute('aria-expanded', 'true');
    await user.unhover(help); // 마우스가 버튼 위에 있으면 올려 둔 동안은 계속 보인다.
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('region', { name: '달력 점 색 안내' })).toBeNull();
    await user.hover(help);
    expect(screen.getByRole('region', { name: '달력 점 색 안내' })).toBeInTheDocument();
  });

  it('펼친 달력에서 고른 날은 접어도 그 날이 든 주로 이어진다', async () => {
    data();
    renderCalendar();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: '달력 펼치기' }));
    await user.click(screen.getByRole('button', { name: '다음 달' }));
    expect(screen.getByText('2027년 1월')).toBeInTheDocument();
    await user.click(day(/^1월 14일 \(목\)/));
    await user.click(screen.getByRole('button', { name: '달력 접기' }));
    expect(screen.getByText('1.11 – 1.17').parentElement).toHaveTextContent('1월 2주 1.11 – 1.17');
    expect(day(/^1월 14일 \(목\)/)).toHaveAttribute('aria-pressed', 'true');
  });

  it('한 주 보기도 오늘이 아닌 날을 보면 [오늘]이 생기고, 누르면 오늘이 든 주로 돌아온다', async () => {
    data();
    renderCalendar();
    const user = userEvent.setup();
    // 오늘을 보고 있으면 [오늘]은 없다.
    expect(screen.queryByRole('button', { name: '오늘' })).toBeNull();

    await user.click(screen.getByRole('button', { name: '다음 주' }));
    await user.click(screen.getByRole('button', { name: '다음 주' }));
    expect(screen.getByText('12.14 – 12.20').parentElement).toHaveTextContent('12월 3주 12.14 – 12.20');
    await user.click(screen.getByRole('button', { name: '오늘' }));
    expect(screen.getByText('11.30 – 12.6')).toBeInTheDocument();
    expect(day(/^12월 3일 \(목\), 오늘/)).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('button', { name: '오늘' })).toBeNull();

    // 같은 주의 다른 날만 골라도 [오늘]이 생긴다.
    await user.click(day(/^12월 5일 \(토\)/));
    expect(screen.getByRole('button', { name: '오늘' })).toBeInTheDocument();
  });
});

describe('팀 일정 달력 — 줄 상태와 응답', () => {
  it('응답하지 않은 일정은 줄에서 [참석]·[불참]을 고르고, 출석 행이 없으니 버전 0 으로 보낸다', async () => {
    data({ schedules: [schedule({ id: 'sc-1', title: '정기 훈련', startAt: '2026-12-03T10:00:00.000Z', endAt: '2026-12-03T12:00:00.000Z' })] });
    renderCalendar();

    const row = within(rowOf('정기 훈련'));
    // 줄 아래 나눔 바가 응답 전임을 알린다 — 질문 문장도, "응답 전" 배지도 없다.
    expect(row.getByRole('group', { name: '정기 훈련 참석 응답' })).toHaveClass('tm-team-cal-split');
    expect(row.queryByText('참석할 수 있어요?')).toBeNull();
    expect(row.queryByText('응답 전')).toBeNull();
    // 두 버튼은 같은 무게 — 어느 쪽도 먼저 칠하지 않아 이미 고른 것처럼 보이지 않는다(제보 1번).
    expect(row.getByRole('button', { name: '정기 훈련 참석' })).toHaveClass('tm-btn-ghost');
    expect(row.getByRole('button', { name: '정기 훈련 불참' })).toHaveClass('tm-btn-ghost');
    expect(row.getByRole('button', { name: '정기 훈련 참석' })).not.toHaveClass('tm-btn-primary');
    await userEvent.setup().click(row.getByRole('button', { name: '정기 훈련 참석' }));
    expect(mocks.mutate).toHaveBeenCalledWith('sc-1', { status: 'GOING', expectedVersion: 0 }, expect.anything());
    expect(row.getByRole('button', { name: '정기 훈련 불참' })).toBeInTheDocument();
  });

  it('이미 응답했으면 내 응답만, 취소된 일정은 보조색 줄에 "취소됨", 지난 일정은 "완료" — 둘 다 버튼 없이', async () => {
    data({
      schedules: [
        schedule({ id: 'answered', title: '답한 훈련', myAttendanceStatus: 'NOT_GOING' }),
        schedule({ id: 'cancelled', title: '취소된 훈련', state: 'CANCELLED', startAt: '2026-12-05T13:00:00.000Z', endAt: '2026-12-05T14:00:00.000Z' }),
        schedule({ id: 'past', title: '지난 훈련', startAt: '2026-12-01T10:00:00.000Z', endAt: '2026-12-01T12:00:00.000Z' }),
      ],
    });
    renderCalendar();
    const user = userEvent.setup();

    await user.click(day(/^12월 5일 \(토\), 일정 1개/)); // 취소된 일정은 달력 개수에 들지 않는다.
    expect(within(rowOf('답한 훈련')).getByText('불참')).toHaveClass('tm-badge-red');
    expect(within(rowOf('답한 훈련')).getByText('불참')).toHaveTextContent('내 응답 · 불참');
    expect(within(rowOf('답한 훈련')).queryByRole('button')).toBeNull();
    const cancelled = rowOf('취소된 훈련');
    expect(cancelled).toHaveClass('is-muted');
    expect(within(cancelled).getByText('취소됨')).toBeInTheDocument();
    expect(within(cancelled).queryByRole('button')).toBeNull();

    await user.click(day(/^12월 1일 \(화\)/));
    expect(within(rowOf('지난 훈련')).getByText('완료')).toBeInTheDocument();
    expect(within(rowOf('지난 훈련')).queryByRole('button')).toBeNull();
  });

  it('취소된 줄은 시간·"취소됨"·사유만 보이고 취소선·종류·공개 범위는 없다. 내부 코드는 문장으로 풀고, 자체전 고정 사유는 뺀다', async () => {
    const cancelled = { state: 'CANCELLED' as const, visibility: 'MEMBERS' as const, startAt: '2026-12-03T10:00:00.000Z', endAt: '2026-12-03T12:00:00.000Z' };
    data({
      schedules: [
        schedule({ ...cancelled, id: 'typed', title: '비 온 훈련', cancelReason: '비 예보가 있어요' }),
        schedule({ ...cancelled, id: 'code', title: '빠진 경기', cancelReason: 'BRACKET_TEAM_CHANGED' }),
        schedule({ ...cancelled, id: 'internal', title: '지운 자체전', isInternalMatch: true, cancelReason: '팀 내 경기가 취소됐어요' }),
      ],
    });
    renderCalendar();

    const typed = within(rowOf('비 온 훈련'));
    expect(typed.getByText('취소됨')).toBeInTheDocument();
    expect(typed.getByText('사유 · 비 예보가 있어요')).toBeInTheDocument();
    expect(typed.queryByText('훈련')).toBeNull();
    expect(typed.queryByText('팀 내 공개')).toBeNull();
    expect(screen.getByText('비 온 훈련')).toHaveClass('tm-team-cal-row-title', { exact: true });
    expect(within(rowOf('빠진 경기')).getByText('사유 · 대진이 바뀌어 이 팀은 이 경기에서 빠졌어요.')).toBeInTheDocument();
    expect(within(rowOf('지운 자체전')).queryByText(/^사유/)).toBeNull();
  });

  // #2666 리뷰 P3: 마감이 지난 일정은 눌러도 서버가 늘 거절했다.
  it('참석 신청 마감이 지났으면 버튼 대신 "응답 마감"을 보이고, 응답 안 한 일정 개수에도 넣지 않는다', async () => {
    data({ schedules: [schedule({ id: 'closed', title: '마감 지난 훈련', startAt: '2026-12-03T10:00:00.000Z', endAt: '2026-12-03T12:00:00.000Z', rsvpDeadlineAt: '2026-12-03T01:00:00.000Z' })] });
    renderCalendar();

    const row = within(rowOf('마감 지난 훈련'));
    expect(row.getByText('응답 마감')).toBeInTheDocument();
    expect(row.getByText('투표 마감이 지났어요')).toBeInTheDocument();
    expect(row.queryByRole('button')).toBeNull();
    expect(row.queryByText('응답 전')).toBeNull();

    await userEvent.setup().click(screen.getByRole('button', { name: '달력 펼치기' }));
    expect(screen.getByText('12월 일정 1개')).toBeInTheDocument();
    expect(screen.queryByText(/응답 안 한 일정/)).toBeNull();
  });

  it('다른 기기에서 먼저 응답해 버전이 어긋나면 팀 일정 목록을 다시 읽는다', async () => {
    data({ schedules: [schedule({ id: 'sc-1', title: '정기 훈련', startAt: '2026-12-03T10:00:00.000Z', endAt: '2026-12-03T12:00:00.000Z' })] });
    mocks.mutate.mockImplementation((_id: string, _body: unknown, options: { onError: (err: unknown) => void }) =>
      options.onError({ code: 'VERSION_CONFLICT', message: '다른 곳에서 먼저 바뀌었어요.' }),
    );
    const { invalidate } = renderCalendar();

    await userEvent.setup().click(screen.getByRole('button', { name: '정기 훈련 참석' }));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['v1', 'teams', TEAM_ID, 'schedules'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['v1', 'me', 'schedule'] });
    expect(screen.getByRole('alert')).toBeInTheDocument();
  });

  it('충돌이 아닌 실패(마감 등)는 문구만 보이고 목록을 다시 읽지 않는다', async () => {
    data({ schedules: [schedule({ id: 'sc-1', title: '정기 훈련', startAt: '2026-12-03T10:00:00.000Z', endAt: '2026-12-03T12:00:00.000Z' })] });
    mocks.mutate.mockImplementation((_id: string, _body: unknown, options: { onError: (err: unknown) => void }) =>
      options.onError({ code: 'RSVP_DEADLINE_PASSED', message: '마감' }),
    );
    const { invalidate } = renderCalendar();

    await userEvent.setup().click(screen.getByRole('button', { name: '정기 훈련 참석' }));
    expect(screen.getByRole('alert')).toHaveTextContent('투표 마감 시간이 지났어요');
    expect(invalidate).not.toHaveBeenCalled();
  });

  it('친선 매치는 경기 줄 하나로 보이고, 이어진 일정으로 다른 일정과 같은 말(참석·불참)로 묻는다', async () => {
    data({
      games: [game({ gameId: 'g-f', competitionKind: 'FRIENDLY', opponentName: '성수FS', teamMatchId: 'tm-f', sideId: null, rosterSummary: null, scheduledAt: '2026-12-03T10:00:00.000Z' })],
      schedules: [schedule({ id: 'sc-f', type: 'MATCH', title: '성수FS 친선', teamMatchId: 'tm-f', linkedMatch: { teamMatchId: 'tm-f', tournamentId: null, leagueId: null }, startAt: '2026-12-03T10:00:00.000Z', endAt: '2026-12-03T12:00:00.000Z' })],
    });
    renderCalendar();

    expect(screen.queryByText('성수FS 친선')).toBeNull();
    const row = within(rowOf('vs 성수FS'));
    expect(row.getByText('친선')).toBeInTheDocument();
    // 친선은 보라 점(회색은 비활성처럼 읽혔다 — 제보 4번).
    expect(rowOf('vs 성수FS').querySelector('.tm-team-cal-row-meta .tm-team-cal-dot')).toHaveClass('tm-team-cal-dot-purple');
    expect(row.queryByText(/올 수 있어요|못 가요/)).toBeNull();
    // 응답 전에는 응답만 — 명단 상태·명단·전술은 응답한 뒤에 나온다(제보 2번).
    expect(row.queryByText(/명단 제출/)).toBeNull();
    expect(row.queryByRole('link', { name: /전술$/ })).toBeNull();
    await userEvent.setup().click(row.getByRole('button', { name: 'vs 성수FS 참석' }));
    expect(mocks.mutate).toHaveBeenCalledWith('sc-f', { status: 'GOING', expectedVersion: 0 }, expect.anything());
  });

  it('응답한 친선 매치는 내 응답 배지와 함께 명단 상태·명단·전술을 보인다', () => {
    data({
      games: [game({ gameId: 'g-f', competitionKind: 'FRIENDLY', opponentName: '성수FS', teamMatchId: 'tm-f', sideId: null, rosterSummary: null, lineupState: 'DONE', scheduledAt: '2026-12-03T10:00:00.000Z' })],
      schedules: [schedule({ id: 'sc-f', type: 'MATCH', title: '성수FS 친선', teamMatchId: 'tm-f', linkedMatch: { teamMatchId: 'tm-f', tournamentId: null, leagueId: null }, startAt: '2026-12-03T10:00:00.000Z', endAt: '2026-12-03T12:00:00.000Z', myAttendanceStatus: 'GOING' })],
    });
    renderCalendar({ canManageRosters: true });

    const row = within(rowOf('vs 성수FS'));
    expect(row.getByText('참석')).toHaveClass('tm-badge-green');
    expect(row.queryByRole('group', { name: 'vs 성수FS 참석 응답' })).toBeNull();
    expect(row.getByText('명단 제출 완료')).toBeInTheDocument();
    expect(row.getByRole('link', { name: 'vs 성수FS 명단' }).parentElement).toHaveClass('tm-team-cal-split');
    expect(row.getByRole('link', { name: 'vs 성수FS 전술' })).toBeInTheDocument();
  });

  it('팀 내 경기는 점수·내 팀과 함께 상세로 이어진다', () => {
    data({ internal: [{ id: 'im-1', playedAt: '2026-12-03T01:00:00.000Z', status: 'formed', scheduleId: null, vote: null, resultRecorded: true, viewerSideNumber: 1, sides: [{ sideNumber: 1, name: '1팀', score: 3, playerCount: 5 }, { sideNumber: 2, name: '2팀', score: 2, playerCount: 5 }] }] });
    renderCalendar();
    const link = screen.getByRole('link', { name: /팀 내 경기/ });
    expect(link).toHaveAttribute('href', `/teams/${TEAM_ID}/internal-matches/im-1`);
    expect(link).toHaveTextContent('내 팀 1팀');
    expect(link).toHaveTextContent('1팀 3 : 2팀 2');
    expect(within(link).getByText('자체전')).toBeInTheDocument();
  });

  const votingMatch = (vote: Partial<NonNullable<InternalMatchListItem['vote']>> = {}): InternalMatchListItem => ({
    id: 'im-v', playedAt: '2026-12-03T10:00:00.000Z', status: 'voting', scheduleId: 'sc-vote', resultRecorded: false, viewerSideNumber: null, sides: [],
    vote: { scheduleId: 'sc-vote', rsvpDeadlineAt: '2026-12-03T08:00:00.000Z', closed: false, counts: { going: 14, notGoing: 3, noResponse: 5 }, myStatus: null, myVersion: 2, attendees: null, ...vote },
  });

  it('참석 투표 중인 팀 내 경기도 다른 일정과 같은 나눔 바로 답하고, 투표 배지·응답 현황은 없으며 같은 일정이 두 번 나오지 않는다', () => {
    data({
      schedules: [schedule({ id: 'sc-vote', type: 'EVENT', title: '팀 내 경기', startAt: '2026-12-03T10:00:00.000Z', endAt: '2026-12-03T12:00:00.000Z' })],
      internal: [votingMatch()],
    });
    renderCalendar();
    expect(screen.getAllByText('팀 내 경기')).toHaveLength(1);
    const link = screen.getByRole('link', { name: /팀 내 경기/ });
    expect(link).toHaveAttribute('href', `/teams/${TEAM_ID}/internal-matches/im-v`);
    expect(rowOf('팀 내 경기')).not.toHaveTextContent(/참석 투표 중|참석 14|불참 3|미응답|응답 마감/);

    fireEvent.click(screen.getByRole('button', { name: '팀 내 경기 참석' }));
    expect(mocks.voteAnswer).toHaveBeenCalledWith({ scheduleId: 'sc-vote', status: 'GOING', expectedVersion: 2 }, expect.anything());
  });

  it('자체전에 답했으면 내 응답 배지만, 안 답한 채 마감이면 마감 안내만 — 둘 다 버튼 없이', () => {
    data({ internal: [votingMatch({ myStatus: 'NOT_GOING' })] });
    const { unmount } = renderCalendar();
    expect(within(rowOf('팀 내 경기')).getByText('불참')).toHaveClass('tm-badge-red');
    expect(within(rowOf('팀 내 경기')).queryByRole('button')).toBeNull();
    unmount();

    data({ internal: [votingMatch({ closed: true, myStatus: 'NO_RESPONSE' })] });
    renderCalendar();
    expect(within(rowOf('팀 내 경기')).getByText('투표 마감이 지났어요')).toBeInTheDocument();
    expect(within(rowOf('팀 내 경기')).queryByRole('button')).toBeNull();
  });

  it('팀 일정을 못 불러오면 다시 시도할 수 있다', () => {
    data();
    const refetch = vi.fn();
    mocks.schedules.mockReturnValue({ isLoading: false, isError: true, data: undefined, refetch });
    renderCalendar();
    expect(screen.getByText('팀 일정을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.')).toBeInTheDocument();
  });
});

describe('팀 일정 달력 — 숨긴 취소 일정', () => {
  it('목록에서 빼 두고, 「숨긴 취소 일정 N개 보기」를 눌러야 보인다', async () => {
    data({
      schedules: [
        schedule({ id: 'kept', title: '남은 훈련', state: 'CANCELLED', startAt: '2026-12-03T11:00:00.000Z', endAt: '2026-12-03T13:00:00.000Z' }),
        schedule({ id: 'hidden', title: '숨긴 훈련', state: 'CANCELLED', hidden: true, startAt: '2026-12-03T11:00:00.000Z', endAt: '2026-12-03T13:00:00.000Z' }),
      ],
    });
    renderCalendar();
    const user = userEvent.setup();

    expect(screen.getByText('남은 훈련')).toBeInTheDocument();
    expect(screen.queryByText('숨긴 훈련')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '숨긴 취소 일정 1개 보기' }));
    expect(rowOf('숨긴 훈련')).toHaveClass('is-muted');
    await user.click(screen.getByRole('button', { name: '숨긴 취소 일정 접기' }));
    expect(screen.queryByText('숨긴 훈련')).not.toBeInTheDocument();
  });
});

describe('팀 일정 달력 — 운영진', () => {
  it('운영진은 [일정 만들기]로 종류를 고르고, 빈 날에는 [이 날 일정 만들기]가 있다', async () => {
    data();
    renderCalendar({ canManageSchedules: true, canManageInternalMatches: true });
    const user = userEvent.setup();

    // 빈 날의 [이 날 일정 만들기]는 링크가 아니라 같은 종류 고르기 시트를 연다(고른 날은 시트의 훈련·이벤트 링크가 넘긴다).
    expect(screen.queryByRole('link', { name: '이 날 일정 만들기' })).toBeNull();
    // [만들기]는 제목 줄 안의 작은 버튼이다(큰 파란 버튼 아님).
    const create = screen.getByRole('button', { name: '일정 만들기' });
    expect(create.closest('.tm-section-title')).not.toBeNull();
    expect(create).toHaveTextContent('만들기');
    expect(create).not.toHaveClass('tm-btn-block');
    await user.click(create);
    const sheet = screen.getByRole('dialog', { name: '만들기' });
    // 시트의 훈련·이벤트도 고른 날을 실어 보낸다 — 시작·종료가 빈 칸이 아니라 그 날로 채워진다.
    expect(within(sheet).getByRole('link', { name: /훈련·이벤트/ })).toHaveAttribute('href', `/teams/${TEAM_ID}/schedules/new?date=2026-12-03`);
    expect(within(sheet).getByRole('link', { name: /팀 내 경기\(자체전\)/ })).toHaveAttribute('href', `/teams/${TEAM_ID}/internal-matches/new`);
    // 팀매치는 운영 메뉴에서 이 시트로 옮겼다(2026-12-21) — 팀 id 를 실어 생성 화면으로 간다.
    expect(within(sheet).getByRole('link', { name: /팀매치/ })).toHaveAttribute('href', `/team-matches/new/team?teamId=${TEAM_ID}`);
    expect(within(sheet).getByText('상대 팀 모집')).toBeInTheDocument();
  });

  it('빈 날의 [이 날 일정 만들기]도 제목 줄 [만들기]와 같은 종류 고르기 시트를 연다', async () => {
    data();
    renderCalendar({ canManageSchedules: true, canManageInternalMatches: true });
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: '이 날 일정 만들기' }));
    const sheet = screen.getByRole('dialog', { name: '만들기' });
    expect(within(sheet).getByRole('link', { name: /훈련·이벤트/ })).toHaveAttribute('href', `/teams/${TEAM_ID}/schedules/new?date=2026-12-03`);
    expect(within(sheet).getByRole('link', { name: /팀 내 경기\(자체전\)/ })).toBeInTheDocument();
    expect(within(sheet).getByRole('link', { name: /팀매치/ })).toBeInTheDocument();
  });

  it('자체전 권한이 없으면 만들기 시트에는 훈련·이벤트와 팀매치만 있다', async () => {
    data();
    renderCalendar({ canManageSchedules: true, canManageInternalMatches: false });
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: '일정 만들기' }));
    const sheet = screen.getByRole('dialog', { name: '만들기' });
    expect(within(sheet).getAllByRole('link').map((link) => link.querySelector('.tm-text-label')?.textContent?.replace('상대 팀 모집', '').trim())).toEqual(['훈련·이벤트', '팀매치']);
  });

  it('팀원에게는 만들기 버튼이 없고, 팀 일정 전체 보기는 누구에게나 있다', () => {
    data();
    renderCalendar();
    expect(screen.queryByRole('button', { name: '일정 만들기' })).toBeNull();
    expect(screen.getByRole('link', { name: '팀 일정 전체 보기' })).toHaveAttribute('href', `/teams/${TEAM_ID}/schedules`);
    expect(screen.getByRole('link', { name: '팀 일정 전체 보기' })).toHaveTextContent('전체');
    // 세로선은 [만들기]가 있을 때만 둘을 가른다.
    expect(document.querySelector('.tm-team-cal-title-sep')).toBeNull();
  });

  it('B안: 운영진 제목 줄은 [만들기]·세로선·[전체] 순서다', () => {
    data();
    renderCalendar({ canManageSchedules: true });
    const actions = screen.getByRole('button', { name: '일정 만들기' }).parentElement as HTMLElement;
    expect([...actions.children].map((el) => el.className)).toEqual([
      'tm-team-cal-create',
      'tm-team-cal-title-sep',
      'tm-team-detail-more-link',
    ]);
    expect(actions.querySelector('.tm-team-cal-title-sep')).toHaveAttribute('aria-hidden', 'true');
  });
});

/** 예전 "다가오는 경기" 카드에서 옮겨 온 규칙(Task 179 팀 A, Task 180 G7, G13 F57). */
describe('팀 일정 달력 — 경기 줄의 명단·전술 입구', () => {
  const thisWeek = '2026-12-03T10:00:00.000Z';
  const items = [
    game({ gameId: 'g-t', competitionKind: 'TOURNAMENT', opponentName: '번개FC', scheduledAt: thisWeek, rosterSummary: { participating: 10, excluded: 1, unavailable: 0, suspended: 0 } }),
    game({ gameId: 'g-l', competitionKind: 'LEAGUE', opponentName: '한강유나이티드', scheduledAt: thisWeek, rosterSummary: { participating: 9, excluded: 0, unavailable: 1, suspended: 1 } }),
    game({ gameId: 'g-f', competitionKind: 'FRIENDLY', opponentName: '성수FS', scheduledAt: thisWeek, teamMatchId: 'tm-f', sideId: null, rosterSummary: null, lineupState: 'MISSING' }),
  ];

  it('팀장·매니저는 대회·리그는 경기 명단, 친선은 참석 명단 화면으로 — 버튼 이름은 모두 「명단」', () => {
    data({ games: items });
    renderCalendar({ canManageRosters: true });

    const tournament = within(rowOf('vs 번개FC'));
    expect(tournament.getByText('대회')).toBeInTheDocument();
    expect(tournament.getByText('10명 출전 · 1명 빠짐')).toBeInTheDocument();
    expect(tournament.getByRole('link', { name: 'vs 번개FC 명단' })).toHaveAttribute('href', `/teams/${TEAM_ID}/games/g-t/roster`);
    expect(tournament.getByRole('link', { name: 'vs 번개FC 전술' })).toHaveAttribute('href', `/teams/${TEAM_ID}/tactics/g-t`);

    const league = within(rowOf('vs 한강유나이티드'));
    expect(league.getByText('리그')).toBeInTheDocument();
    expect(league.getByText('9명 출전 · 결장 1명 · 출전정지 1명')).toBeInTheDocument();
    expect(league.getByRole('link', { name: 'vs 한강유나이티드 명단' })).toHaveAttribute('href', `/teams/${TEAM_ID}/games/g-l/roster`);

    const friendly = within(rowOf('vs 성수FS'));
    expect(friendly.getByText('명단 제출 전')).toBeInTheDocument();
    expect(friendly.getByRole('link', { name: 'vs 성수FS 명단' })).toHaveAttribute('href', '/team-matches/tm-f/lineup');
    expect(friendly.getByRole('link', { name: 'vs 성수FS 명단' }).parentElement).toHaveClass('tm-team-cal-split');
    expect(friendly.queryByText(/참석명단/)).toBeNull();
  });

  it('팀원도 경기 상세·명단 보기로 들어간다 — 팀장 전용인 친선 명단만 없고, 누가 바꾸는지 알린다', () => {
    data({ games: items });
    renderCalendar({ canManageRosters: false });

    expect(within(rowOf('vs 번개FC')).getByRole('link', { name: 'vs 번개FC 경기 상세' })).toHaveAttribute('href', '/tournaments/league-1/matches/tm-1');
    expect(within(rowOf('vs 번개FC')).getByRole('link', { name: 'vs 번개FC 명단 보기' })).toHaveAttribute('href', `/teams/${TEAM_ID}/games/g-t/roster`);
    expect(within(rowOf('vs 한강유나이티드')).getByRole('link', { name: 'vs 한강유나이티드 경기 상세' })).toHaveAttribute('href', '/league-matches/league-1/fixtures/tm-1');
    const friendly = within(rowOf('vs 성수FS'));
    expect(friendly.getByRole('link', { name: 'vs 성수FS 경기 상세' })).toHaveAttribute('href', '/team-matches/tm-f');
    expect(friendly.queryByRole('link', { name: /명단/ })).toBeNull();
    expect(screen.getAllByRole('link', { name: /전술$/ })).toHaveLength(3);
    expect(screen.getByText('팀장·매니저만 명단을 바꿀 수 있어요.')).toBeInTheDocument();
  });

  it('팀장·매니저에게는 명단 권한 안내가 없다', () => {
    data({ games: items });
    renderCalendar({ canManageRosters: true });
    expect(screen.queryByText('팀장·매니저만 명단을 바꿀 수 있어요.')).toBeNull();
  });

  it('"내 출전" 칩은 출전하는 경기에만, 제출한 친선은 "명단 제출 완료", 확정 전 대회는 명단 버튼 없이', () => {
    data({
      games: [
        game({ gameId: 'g-in', opponentName: '번개FC', scheduledAt: thisWeek, viewerParticipating: true }),
        game({ gameId: 'g-f', competitionKind: 'FRIENDLY', opponentName: '성수FS', scheduledAt: thisWeek, rosterSummary: null, lineupState: 'DONE', teamMatchId: 'tm-f' }),
        game({ gameId: 'g-t', competitionKind: 'TOURNAMENT', opponentName: '합정FC', scheduledAt: thisWeek, rosterSummary: null }),
      ],
    });
    renderCalendar({ canManageRosters: true });

    expect(within(rowOf('vs 번개FC')).getByText('내 출전')).toBeInTheDocument();
    expect(within(rowOf('vs 성수FS')).queryByText('내 출전')).toBeNull();
    expect(within(rowOf('vs 성수FS')).getByText('명단 제출 완료')).toBeInTheDocument();
    expect(within(rowOf('vs 합정FC')).getByText('참가 명단 확정 전')).toBeInTheDocument();
    expect(within(rowOf('vs 합정FC')).queryByRole('link', { name: 'vs 합정FC 명단' })).toBeNull();
  });

  it('시각이 아직 없는 경기는 "날짜 미정 경기" 한 줄을 펼치면 "일정 미정"으로, 상대가 없으면 경기 제목으로 보인다', async () => {
    data({ games: [game({ gameId: 'g-x', opponentName: null, scheduledAt: null })] });
    renderCalendar();
    await userEvent.setup().click(screen.getByRole('button', { name: '날짜 미정 경기가 1개 있어요' }));
    expect(screen.getByText('(테스트) 겨울 리그 2R')).toBeInTheDocument();
    expect(screen.getByText('일정 미정')).toBeInTheDocument();
  });

  it('날짜 미정 경기는 「날짜 미정 경기가 N개 있어요」 한 줄로 접혀 있다가 누르면 제자리에서 펼치고 접는다(2026-12-22 A안)', async () => {
    data({ games: [1, 2, 3, 4, 5].map((n) => game({ gameId: `g-${n}`, sideId: `side-${n}`, opponentName: `상대${n}`, scheduledAt: null })) });
    renderCalendar();
    const user = userEvent.setup();
    const block = screen.getByRole('region', { name: '날짜 미정 경기' });

    // 접힌 상태 — 경기 줄은 하나도 그리지 않는다.
    const bar = within(block).getByRole('button', { name: '날짜 미정 경기가 5개 있어요' });
    expect(bar).toHaveAttribute('aria-expanded', 'false');
    expect(within(block).queryByRole('list')).toBeNull();
    expect(screen.queryByText('vs 상대1')).toBeNull();

    await user.click(bar);
    expect(bar).toHaveAttribute('aria-expanded', 'true');
    const list = within(block).getByRole('list');
    expect(bar).toHaveAttribute('aria-controls', list.parentElement?.id);
    expect(within(list).getAllByRole('listitem')).toHaveLength(5);
    expect(within(block).getByText('vs 상대5')).toBeInTheDocument();

    // 아래 [접기]로도, 한 줄을 다시 눌러도 접힌다.
    await user.click(within(block).getByRole('button', { name: '접기' }));
    expect(bar).toHaveAttribute('aria-expanded', 'false');
    expect(within(block).queryByRole('list')).toBeNull();
    await user.click(bar);
    await user.click(bar);
    expect(within(block).queryByRole('list')).toBeNull();
  });
});
