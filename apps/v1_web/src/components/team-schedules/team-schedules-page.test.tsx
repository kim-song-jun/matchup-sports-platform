import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ScheduleDetailPageView } from './team-schedules-page';
import type { ScheduleDetailViewModel } from './team-schedules.types';

vi.mock('next/navigation', () => ({
  usePathname: () => '/teams/team-1/schedules/schedule-1',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

function renderPage(ui: ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

function buildModel(
  overrides: Partial<ScheduleDetailViewModel['manage']>,
  attendeesOverrides: Partial<ScheduleDetailViewModel['attendees']> = {},
  attendanceOverrides: Partial<ScheduleDetailViewModel['attendance']> = {},
): ScheduleDetailViewModel {
  return {
    teamId: 'team-1',
    scheduleId: 'schedule-1',
    backHref: '/teams/team-1/schedules',
    title: '토요일 정기훈련',
    typeLabel: '정기훈련',
    stateLabel: '예정',
    stateTone: 'default',
    state: 'SCHEDULED',
    dateTimeLabel: '5월 11일 09:00-11:00',
    calendarFileHref: null,
    visibilityLabel: '팀 전체',
    capacityLabel: null,
    opponent: null,
    roster: null,
    version: 1,
    conflictBanner: null,
    onDismissConflict: () => undefined,
    history: [],
    attendance: {
      visible: false,
      myStatus: null,
      waitlistPosition: null,
      counts: { going: 0, waitlisted: 0 },
      deadlineLabel: null,
      deadlinePassed: false,
      disabled: true,
      disabledReason: null,
      absenceNotice: null,
      goingBlocked: false,
      pending: false,
      error: null,
      onSetStatus: () => undefined,
      friendlyMatch: false,
      ...attendanceOverrides,
    },
    attendees: {
      visible: false,
      items: [],
      canProxy: false,
      proxyPending: false,
      proxyError: null,
      viewerUserId: null,
      onSaveProxy: async () => true,
      ...attendeesOverrides,
    },
    manage: {
      visible: true,
      editHref: '/teams/team-1/schedules/schedule-1/edit',
      onCancel: () => undefined,
      onComplete: () => undefined,
      canComplete: false,
      completeDisabledReason: null,
      cancelPending: false,
      completePending: false,
      autoReminderNotice: [],
      ...overrides,
    },
    hidden: { value: false, canChange: false, pending: false, error: null, onToggle: () => undefined },
    cancelModal: {
      open: false,
      noticeLine: '팀원에게 알림이 가요.',
      reason: '',
      hide: false,
      onHideChange: () => undefined,
      onReasonChange: () => undefined,
      onConfirm: () => undefined,
      onDismiss: () => undefined,
      pending: false,
      error: null,
    },
    loading: false,
    error: false,
    inaccessible: false,
    onRetry: () => undefined,
  };
}

describe('일정 상세 — 완료 처리 버튼', () => {
  it('경기가 끝나기 전에는 버튼을 감추지 않고 disabled + 사유로 보여준다', () => {
    const model = buildModel({
      canComplete: false,
      completeDisabledReason: '경기가 끝난 뒤에 완료 처리할 수 있어요.',
    });

    renderPage(<ScheduleDetailPageView model={model} />);

    const button = screen.getByRole('button', { name: '완료 처리' });
    expect(button).toBeDisabled();
    expect(screen.getByText('경기가 끝난 뒤에 완료 처리할 수 있어요.')).toBeInTheDocument();
  });

  it('완료 처리가 가능하면 버튼이 활성화되고 사유 문구는 보이지 않는다', () => {
    const model = buildModel({ canComplete: true, completeDisabledReason: null });

    renderPage(<ScheduleDetailPageView model={model} />);

    const button = screen.getByRole('button', { name: '완료 처리' });
    expect(button).not.toBeDisabled();
    expect(screen.queryByText('경기가 끝난 뒤에 완료 처리할 수 있어요.')).not.toBeInTheDocument();
  });
});

describe('일정 상세 — 결장 기간', () => {
  it('자동 불참 안내를 보여 주고, 경기 일정이면 참석 버튼만 막는다', () => {
    const model = buildModel({}, {}, { visible: true, disabled: false, myStatus: 'NOT_GOING', absenceNotice: '결장 기간(12/20 ~ 1/5)이라 자동으로 불참이 됐어요.', goingBlocked: true });
    renderPage(<ScheduleDetailPageView model={model} />);
    expect(screen.getByText(/자동으로 불참이 됐어요/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '참석' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '불참' })).toBeEnabled();
  });
});

describe('일정 상세 — 미응답 설정', () => {
  type Attendee = ScheduleDetailViewModel['attendees']['items'][number];
  const attendee = (userId: string, nickname: string, status: Attendee['status'], extra: Partial<Attendee> = {}): Attendee => ({
    userId, nickname, profileImageUrl: null, status, ...extra,
  });
  const items = [
    attendee('u-1', '안답한', 'NO_RESPONSE', { version: 0 }),
    attendee('u-2', '직접답한', 'GOING', { proxied: false, version: 2 }),
    attendee('u-3', '대신정한', 'NOT_GOING', { proxied: true, version: 5 }),
  ];
  const open = (overrides: Partial<ScheduleDetailViewModel['attendees']> = {}) => {
    renderPage(<ScheduleDetailPageView model={buildModel({ visible: false }, { visible: true, items, canProxy: true, viewerUserId: 'u-me', ...overrides })} />);
    fireEvent.click(screen.getByRole('button', { name: '미응답 설정' }));
    return screen.getByRole('dialog', { name: '미응답 설정' });
  };
  const choice = (dialog: HTMLElement, name: string, label: string) =>
    within(within(dialog).getByRole('group', { name: `${name} 응답` })).getByRole('button', { name: label });

  it('답하지 않은 사람과 대신 정한 사람만 나오고, 본인이 직접 답한 사람은 없다', () => {
    const dialog = open();
    expect(within(dialog).getAllByRole('group').map((group) => group.getAttribute('aria-label'))).toEqual(['안답한 응답', '대신정한 응답']);
    expect(choice(dialog, '안답한', '미응답')).toHaveAttribute('aria-pressed', 'true');
    expect(choice(dialog, '대신정한', '불참')).toHaveAttribute('aria-pressed', 'true');
    expect(within(dialog).getByText('대신 응답')).toBeInTheDocument();
  });

  it('바꾼 사람만 그 사람의 버전으로 한 번에 저장하고, 저장되면 닫힌다', async () => {
    const onSaveProxy = vi.fn(async () => true);
    const dialog = open({ onSaveProxy });
    expect(within(dialog).getByRole('button', { name: '저장' })).toBeDisabled();

    fireEvent.click(choice(dialog, '안답한', '참석'));
    fireEvent.click(choice(dialog, '대신정한', '미응답'));
    fireEvent.click(within(dialog).getByRole('button', { name: '2명 저장' }));

    expect(onSaveProxy).toHaveBeenCalledExactlyOnceWith([
      { userId: 'u-1', status: 'GOING', expectedVersion: 0 },
      { userId: 'u-3', status: 'NO_RESPONSE', expectedVersion: 5 },
    ]);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByText('2명의 응답을 저장했어요')).toBeInTheDocument();
  });

  it('고른 값을 원래대로 돌리면 저장할 것이 없다', () => {
    const dialog = open();
    fireEvent.click(choice(dialog, '안답한', '참석'));
    fireEvent.click(choice(dialog, '안답한', '미응답'));
    expect(within(dialog).getByRole('button', { name: '저장' })).toBeDisabled();
  });

  it('저장에 실패하면 열린 채로 사유를 알린다', async () => {
    const onSaveProxy = vi.fn(async () => false);
    const dialog = open({ onSaveProxy, proxyError: '안답한님의 응답은 저장하지 못했어요. 팀원이 이미 응답했어요.' });
    fireEvent.click(choice(dialog, '안답한', '불참'));
    fireEvent.click(within(dialog).getByRole('button', { name: '1명 저장' }));
    await waitFor(() => expect(onSaveProxy).toHaveBeenCalled());
    expect(screen.getByRole('dialog', { name: '미응답 설정' })).toBeInTheDocument();
    expect(within(dialog).getByRole('alert')).toHaveTextContent('안답한님의 응답은 저장하지 못했어요.');
  });

  it.each([
    ['권한이 없거나 마감됐으면', { canProxy: false }],
    ['내가 누구인지 아직 모르면', { viewerUserId: null }],
    ['남은 미응답이 나뿐이면', { items: items.slice(0, 2), viewerUserId: 'u-1' }],
  ])('%s 설정 버튼이 없다', (_, overrides) => {
    renderPage(<ScheduleDetailPageView model={buildModel({ visible: false }, { visible: true, items, canProxy: true, viewerUserId: 'u-me', ...overrides })} />);
    expect(screen.queryByRole('button', { name: '미응답 설정' })).toBeNull();
  });

  it('대기자가 있으면 대기 목록도 넘겨 볼 수 있다', () => {
    renderPage(<ScheduleDetailPageView model={buildModel({ visible: false }, { visible: true, items: [...items, attendee('u-4', '기다리는', 'WAITLISTED')] })} />);
    fireEvent.click(screen.getByRole('tab', { name: '대기 1' }));
    expect(within(screen.getByRole('tabpanel', { name: '대기 1' })).getByText('기다리는')).toBeInTheDocument();
  });
});

describe('일정 상세 — 접근 불가', () => {
  it('멤버 전용 일정이 숨겨진 사람에게는 재시도 없이 팀 상세로 돌아갈 길을 준다', () => {
    renderPage(<ScheduleDetailPageView model={{ ...buildModel({}), error: true, inaccessible: true }} />);

    expect(screen.getByText('볼 수 없는 일정이에요')).toBeInTheDocument();
    expect(screen.queryByText(/잠시 후 다시 시도/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '다시 시도하기' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: '팀 상세로 돌아가기' })).toHaveAttribute('href', '/teams/team-1');
  });

  it('일시적인 조회 실패에는 다시 시도하기를 준다', () => {
    const onRetry = vi.fn();
    renderPage(<ScheduleDetailPageView model={{ ...buildModel({}), error: true, inaccessible: false, onRetry }} />);

    fireEvent.click(screen.getByRole('button', { name: '다시 시도하기' }));

    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('볼 수 없는 일정이에요')).not.toBeInTheDocument();
  });
});

describe('일정 상세 — 팀 내 경기 일정', () => {
  it('수정·취소 대신 그 경기로 가는 링크를 둔다', () => {
    const base = buildModel({});
    const href = '/teams/team-1/internal-matches/internal-1';
    renderPage(<ScheduleDetailPageView model={{ ...base, manage: { ...base.manage, internalMatchHref: href } }} />);
    expect(screen.getByRole('link', { name: '팀 내 경기 보기' })).toHaveAttribute('href', href);
    expect(screen.queryByRole('link', { name: '일정 수정' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '일정 취소' })).not.toBeInTheDocument();
  });
});

describe('일정 상세 — 취소 확인 창 (H9 A-3)', () => {
  function withCancel(cancel: Partial<ScheduleDetailViewModel['cancelModal']>) {
    const base = buildModel({});
    return { ...base, cancelModal: { ...base.cancelModal, open: true, ...cancel } };
  }

  it('닫혀 있으면 화면 아래 인라인 패널 없이 운영 관리 버튼만 있다', () => {
    renderPage(<ScheduleDetailPageView model={buildModel({})} />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: '취소 사유' })).not.toBeInTheDocument();
  });

  it('사유가 비어 있으면 일정 취소 버튼이 꺼져 있고, 사유를 쓰면 켜져 요청을 보낸다', () => {
    const onReasonChange = vi.fn();
    const view = renderPage(<ScheduleDetailPageView model={withCancel({ reason: '  ', onReasonChange })} />);

    const dialog = screen.getByRole('dialog', { name: '일정을 취소할까요?' });
    const confirmButton = within(dialog).getByRole('button', { name: '일정 취소' });
    expect(confirmButton).toBeDisabled();
    fireEvent.change(within(dialog).getByRole('textbox', { name: '취소 사유' }), { target: { value: '우천' } });
    expect(onReasonChange).toHaveBeenCalledWith('우천');

    const onConfirm = vi.fn();
    view.rerender(
      <QueryClientProvider client={new QueryClient()}>
        <ScheduleDetailPageView model={withCancel({ reason: '우천', onConfirm })} />
      </QueryClientProvider>,
    );
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '일정 취소' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('취소하면 누구에게 알림이 가는지 확인 창에 한 줄로 알린다', () => {
    renderPage(<ScheduleDetailPageView model={withCancel({})} />);
    expect(screen.getByRole('dialog')).toHaveTextContent('되돌릴 수 없어요. 팀원에게 알림이 가요.');
  });

  it('「일정 목록에서도 숨기기」는 꺼진 채로 열리고, 켜지 않아도 취소할 수 있다', () => {
    const onHideChange = vi.fn();
    renderPage(<ScheduleDetailPageView model={withCancel({ reason: '우천', onHideChange })} />);
    const dialog = screen.getByRole('dialog');
    const option = within(dialog).getByRole('checkbox', { name: '일정 목록에서도 숨기기' });

    expect(option).not.toBeChecked();
    expect(option).toHaveAccessibleDescription('숨겨도 언제든 목록에 다시 표시할 수 있어요.');
    expect(within(dialog).getByRole('button', { name: '일정 취소' })).toBeEnabled();
    fireEvent.click(option);
    expect(onHideChange).toHaveBeenCalledWith(true);
  });

  it('취소 요청이 실패하면 창을 연 채로 사유를 알린다', () => {
    renderPage(<ScheduleDetailPageView model={withCancel({ reason: '우천', error: '이미 다른 사람이 일정을 바꿨어요.' })} />);
    expect(within(screen.getByRole('dialog')).getByRole('alert')).toHaveTextContent('이미 다른 사람이 일정을 바꿨어요.');
  });
});

describe('일정 상세 — 취소 일정 숨기기', () => {
  function cancelled(hidden: Partial<ScheduleDetailViewModel['hidden']>) {
    const base = buildModel({ visible: false });
    return { ...base, hidden: { ...base.hidden, ...hidden } };
  }

  it('팀장·매니저는 취소된 일정을 목록에서 숨긴다', () => {
    const onToggle = vi.fn();
    renderPage(<ScheduleDetailPageView model={cancelled({ canChange: true, onToggle })} />);
    fireEvent.click(screen.getByRole('button', { name: '목록에서 숨기기' }));
    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/목록에서 숨긴 일정이에요/)).not.toBeInTheDocument();
  });

  it('숨긴 일정은 그렇다고 알리고 「목록에 다시 표시」를 준다', () => {
    renderPage(<ScheduleDetailPageView model={cancelled({ canChange: true, value: true })} />);
    expect(screen.getByText('목록에서 숨긴 일정이에요. 링크로는 계속 볼 수 있어요.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '목록에 다시 표시' })).toBeInTheDocument();
  });

  it('팀원에게는 숨김 안내만 보이고 바꾸는 버튼이 없다', () => {
    renderPage(<ScheduleDetailPageView model={cancelled({ value: true })} />);
    expect(screen.getByText(/목록에서 숨긴 일정이에요/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /목록에/ })).not.toBeInTheDocument();
  });
});

describe('일정 상세 — 참석명단 요약 (H9 D-1)', () => {
  function withRoster(roster: ScheduleDetailViewModel['roster']) {
    return { ...buildModel({}), roster };
  }

  it('친선 확정 경기가 아니면 참석명단 줄이 없다', () => {
    renderPage(<ScheduleDetailPageView model={withRoster(null)} />);
    expect(screen.queryByText('참석명단')).not.toBeInTheDocument();
  });

  it('멤버에게는 인원·포함 여부 없이 누가 정하는지와 무엇을 정하는지만 알린다', () => {
    renderPage(<ScheduleDetailPageView model={withRoster({ count: null, viewerIncluded: null, href: null })} />);
    expect(screen.getByText('참석명단')).toBeInTheDocument();
    expect(screen.getByText('팀장·매니저가 정해요')).toBeInTheDocument();
    expect(screen.getByText('경기에 나가는 사람은 이 명단으로 정해져요.')).toBeInTheDocument();
    expect(screen.queryByText(/명단에 (있어요|없어요)/)).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /팀장·매니저가 정해요/ })).not.toBeInTheDocument();
  });

  it('팀장·매니저에게는 인원·내 포함 여부를 보여 주고 참석명단 관리로 잇는다', () => {
    renderPage(
      <ScheduleDetailPageView
        model={withRoster({ count: 8, viewerIncluded: true, href: '/team-matches/tm-1/lineup' })}
      />,
    );
    const link = screen.getByRole('link', { name: /8명 · 팀장·매니저가 정해요/ });
    expect(link).toHaveAttribute('href', '/team-matches/tm-1/lineup');
    expect(link).toHaveTextContent('명단에 있어요');
  });

  it('명단에 빠졌거나 아직 비어 있으면 그대로 말한다', () => {
    const view = renderPage(<ScheduleDetailPageView model={withRoster({ count: 8, viewerIncluded: false, href: '/x' })} />);
    expect(screen.getByText('명단에 없어요')).toBeInTheDocument();

    view.rerender(
      <QueryClientProvider client={new QueryClient()}>
        <ScheduleDetailPageView model={withRoster({ count: 0, viewerIncluded: null, href: '/x' })} />
      </QueryClientProvider>,
    );
    expect(screen.getByText('아직 정하지 않았어요 · 팀장·매니저가 정해요')).toBeInTheDocument();
    expect(screen.queryByText(/명단에 (있어요|없어요)/)).not.toBeInTheDocument();
  });
});

// H5 결정 6 — 친선 경기 일정의 응답은 "올 수 있어요? (팀장 참고용)"으로 참석명단과 이름을 나눈다.
describe('일정 상세 — 친선 경기 응답 이름 (H5 A-3)', () => {
  const attendees = {
    visible: true,
    items: [
      { userId: 'u-1', nickname: '선수01', profileImageUrl: null, status: 'GOING' as const },
      { userId: 'u-2', nickname: '선수02', profileImageUrl: null, status: 'NOT_GOING' as const },
      { userId: 'u-3', nickname: '선수03', profileImageUrl: null, status: 'NO_RESPONSE' as const },
    ],
    canProxy: true,
    viewerUserId: 'u-me',
  };
  const attendance = { visible: true, disabled: false, myStatus: 'GOING' as const, counts: { going: 7, waitlisted: 0 } };

  it('친선 경기면 응답을 "올 수 있어요? (팀장 참고용)"으로 부르고 출전은 참석명단이 정한다고 적는다', () => {
    renderPage(<ScheduleDetailPageView model={buildModel({ visible: false }, attendees, { ...attendance, friendlyMatch: true })} />);

    expect(screen.getByText('올 수 있어요?')).toBeInTheDocument();
    expect(screen.getByText('(팀장 참고용)')).toBeInTheDocument();
    expect(screen.queryByText('내 참석')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '올 수 있어요', pressed: true })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '못 가요', pressed: false })).toBeInTheDocument();
    expect(screen.getByText('이 응답은 출전을 정하지 않아요. 출전 선수는 팀장·매니저가 참석명단으로 정해요.')).toBeInTheDocument();
    expect(screen.getByText('올 수 있어요 7명')).toBeInTheDocument();
    expect(screen.getByText('응답 현황')).toBeInTheDocument();
    for (const name of ['올 수 있어요 1', '미응답 1', '못 가요 1']) expect(screen.getByRole('tab', { name })).toBeInTheDocument();
    // 「미응답 설정」의 선택지도 같은 말을 쓴다.
    fireEvent.click(screen.getByRole('button', { name: '미응답 설정' }));
    expect(within(screen.getByRole('group', { name: '선수03 응답' })).getAllByRole('button').map((button) => button.textContent)).toEqual(['미응답', '올 수 있어요', '못 가요']);
    expect(screen.queryByText(/^참석/)).not.toBeInTheDocument();
  });

  // H9 D-1 요약과 함께 설 때 — "나가는 사람은 명단이 정한다"를 요약 한 곳에서만 말한다.
  it('참석명단 요약이 있으면 응답 칸은 이름만 나누고 같은 설명을 되풀이하지 않는다', () => {
    const model = { ...buildModel({ visible: false }, attendees, { ...attendance, friendlyMatch: true }), roster: { count: 8, viewerIncluded: true, href: null } };
    renderPage(<ScheduleDetailPageView model={model} />);

    expect(screen.getByText('경기에 나가는 사람은 이 명단으로 정해져요.')).toBeInTheDocument();
    expect(screen.getByText('(팀장 참고용)')).toBeInTheDocument();
    expect(screen.queryByText(/출전을 정하지 않아요/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '올 수 있어요', pressed: true })).toBeInTheDocument();
  });

  it('대조군 — 훈련·모임·대회·리그 일정은 "내 참석 · 참석/불참" 그대로다', () => {
    renderPage(<ScheduleDetailPageView model={buildModel({ visible: false }, attendees, { ...attendance, friendlyMatch: false })} />);

    expect(screen.getByText('내 참석')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '참석', pressed: true })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '불참', pressed: false })).toBeInTheDocument();
    expect(screen.getByText('참석 현황')).toBeInTheDocument();
    expect(screen.queryByText(/올 수 있어요/)).not.toBeInTheDocument();
    expect(screen.queryByText(/출전을 정하지 않아요/)).not.toBeInTheDocument();
  });

  // W2-V3 — 잠긴(취소) 일정은 비활성 배경이 선택 색을 덮어 내 응답이 버튼 중 어느 것인지 안 보였다.
  it('잠긴 일정에서도 내 응답은 색이 아니라 체크 표시로 구분된다', () => {
    renderPage(<ScheduleDetailPageView model={buildModel({ visible: false }, {}, { ...attendance, disabled: true, friendlyMatch: false })} />);

    const mine = screen.getByRole('button', { name: '참석', pressed: true });
    expect(mine).toBeDisabled();
    expect(mine.querySelector('svg')).not.toBeNull();
    expect(screen.getByRole('button', { name: '불참' }).querySelector('svg')).toBeNull();
  });
});

describe('일정 상세 — 캘린더에 추가', () => {
  it('팀원에게는 .ics 내려받기 링크가 보이고, 파일 주소가 없으면(팀원이 아니면) 안 보인다', () => {
    const model = { ...buildModel({}), calendarFileHref: '/api/v1/teams/team-1/schedules/schedule-1/calendar.ics' };
    renderPage(<ScheduleDetailPageView model={model} />);
    expect(screen.getAllByRole('link', { name: '캘린더에 추가' })[0]).toHaveAttribute('href', '/api/v1/teams/team-1/schedules/schedule-1/calendar.ics');
    cleanup();
    renderPage(<ScheduleDetailPageView model={buildModel({})} />);
    expect(screen.queryByRole('link', { name: '캘린더에 추가' })).toBeNull();
  });
});
