import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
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
      pending: false,
      error: null,
      onSetStatus: () => undefined,
      friendlyMatch: false,
      ...attendanceOverrides,
    },
    attendees: {
      visible: false,
      items: [],
      counts: { all: 0, going: 0, noResponse: 0 },
      canProxy: false,
      proxyPendingUserId: null,
      proxyError: null,
      viewerUserId: null,
      onProxyGoing: () => undefined,
      ...attendeesOverrides,
    },
    guestRecruitment: {
      visible: false,
      slots: 0,
      applicantCount: 0,
      approvedCount: 0,
      closesAtLabel: '',
      note: null,
      stateLabel: '',
      visibilityLabel: '',
      isOpen: false,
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
    cancelModal: {
      open: false,
      noticeLine: '팀원에게 알림이 가요.',
      reason: '',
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

describe('일정 상세 — 팀장 대리 참석 표시', () => {
  const attendee = (userId: string, nickname: string, status: 'GOING' | 'NO_RESPONSE') => ({
    userId,
    nickname,
    profileImageUrl: null,
    status,
  });

  function renderAttendees(overrides: Partial<ScheduleDetailViewModel['attendees']>) {
    const model = buildModel({ visible: false }, {
      visible: true,
      items: [attendee('u-1', '미응답이', 'NO_RESPONSE'), attendee('u-2', '참석했다', 'GOING')],
      counts: { all: 2, going: 1, noResponse: 1 },
      ...overrides,
    });
    renderPage(<ScheduleDetailPageView model={model} />);
    return model;
  }

  it('팀장에게는 미응답 팀원에만 대리 표시 버튼이 뜬다', () => {
    // 뷰어는 목록에 없는 제3자(팀장) — 자기 줄 규칙과 섞이지 않게 명시한다.
    renderAttendees({ canProxy: true, viewerUserId: 'u-me' });
    // 이미 응답한 사람의 의사를 팀장이 덮어쓰지 않는다.
    expect(screen.getByRole('button', { name: '미응답이 참석으로 대신 표시' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '참석했다 참석으로 대신 표시' })).toBeNull();
  });

  it('보고 있는 본인의 줄에는 대리 버튼이 뜨지 않는다', () => {
    // 참석자 목록은 active 멤버 전원이라 팀장 자신의 줄도 거기 있다. 자기 줄에까지
    // "대신 표시"가 뜨면 위쪽 "내 참석"과 같은 일을 하는 버튼이 두 개가 된다
    // (alpha 실화면에서 확인).
    renderAttendees({ canProxy: true, viewerUserId: 'u-1' });
    expect(screen.queryByRole('button', { name: '미응답이 참석으로 대신 표시' })).toBeNull();
  });

  it('viewerUserId 를 아직 모르면 어느 줄에도 버튼을 내지 않는다', () => {
    // 잠깐 안 보이는 쪽이, 자기 줄에 잘못 떴다가 사라지는 쪽보다 낫다.
    renderAttendees({ canProxy: true, viewerUserId: null });
    expect(screen.queryByRole('button', { name: /참석으로 대신 표시/ })).toBeNull();
  });

  it('권한이 없으면 버튼 자체가 렌더되지 않는다', () => {
    // 서버도 403 으로 막지만, 누를 수 없는 버튼을 보여주고 눌러서 실패하게 두지 않는다.
    renderAttendees({ canProxy: false });
    expect(screen.queryByRole('button', { name: /참석으로 대신 표시/ })).toBeNull();
    // 누를 버튼이 없으면 그 버튼을 설명하는 줄도 없다(W4-V2).
    expect(screen.queryByText(/\[대신 표시\]를 누르면/)).toBeNull();
  });

  it('대리 표시 중에는 버튼이 비활성화되고 진행 상태를 알린다', () => {
    renderAttendees({ canProxy: true, viewerUserId: 'u-me', proxyPendingUserId: 'u-1' });
    const button = screen.getByRole('button', { name: '미응답이 참석으로 대신 표시' });
    expect(button).toBeDisabled();
    expect(button).toHaveTextContent('처리 중…');
  });

  it('대리 표시가 실패하면 사유를 알리되 목록은 그대로 둔다', () => {
    renderAttendees({ canProxy: true, viewerUserId: 'u-me', proxyError: '참석을 대신 표시하지 못했어요.' });
    expect(screen.getByRole('alert')).toHaveTextContent('참석을 대신 표시하지 못했어요.');
    expect(screen.getByText('미응답이')).toBeInTheDocument();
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
  function withCancel(cancel: Partial<ScheduleDetailViewModel['cancelModal']>, recruitmentOpen = false) {
    const base = buildModel({});
    return {
      ...base,
      guestRecruitment: { ...base.guestRecruitment, isOpen: recruitmentOpen },
      cancelModal: { ...base.cancelModal, open: true, ...cancel },
    };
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

  it('용병 모집이 열려 있을 때만 함께 닫힌다고 알린다', () => {
    const view = renderPage(<ScheduleDetailPageView model={withCancel({}, true)} />);
    expect(screen.getByRole('dialog')).toHaveTextContent('열려 있는 용병 모집도 함께 닫혀요');

    view.rerender(
      <QueryClientProvider client={new QueryClient()}>
        <ScheduleDetailPageView model={withCancel({}, false)} />
      </QueryClientProvider>,
    );
    expect(screen.getByRole('dialog')).not.toHaveTextContent('용병 모집');
  });

  it('취소하면 누구에게 알림이 가는지 확인 창에 한 줄로 알린다', () => {
    const view = renderPage(<ScheduleDetailPageView model={withCancel({})} />);
    expect(screen.getByRole('dialog')).toHaveTextContent('되돌릴 수 없어요. 팀원에게 알림이 가요.');

    view.rerender(
      <QueryClientProvider client={new QueryClient()}>
        <ScheduleDetailPageView model={withCancel({ noticeLine: '팀원과 승인된 용병에게 알림이 가요.' }, true)} />
      </QueryClientProvider>,
    );
    expect(screen.getByRole('dialog')).toHaveTextContent('함께 닫혀요. 팀원과 승인된 용병에게 알림이 가요.');
  });

  it('취소 요청이 실패하면 창을 연 채로 사유를 알린다', () => {
    renderPage(<ScheduleDetailPageView model={withCancel({ reason: '우천', error: '이미 다른 사람이 일정을 바꿨어요.' })} />);
    expect(within(screen.getByRole('dialog')).getByRole('alert')).toHaveTextContent('이미 다른 사람이 일정을 바꿨어요.');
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

describe('일정 상세 — 용병 모집 열기', () => {
  function withRecruitment(scheduleActive: boolean, recruitment: Partial<ScheduleDetailViewModel['guestRecruitment']> = {}) {
    const base = buildModel({});
    const exists = recruitment.visible ?? false;
    return {
      ...base,
      guestRecruitment: {
        ...base.guestRecruitment,
        ...recruitment,
        manage: {
          onCreate: () => undefined,
          onToggleOpen: () => undefined,
          onEdit: () => undefined,
          pending: false,
          exists,
          scheduleActive,
          applications: { items: [], loading: false, error: null, onApprove: () => undefined, onReject: () => undefined, pendingApplicationId: null },
        },
      },
    };
  }
  const closedRecruitment = { visible: true, slots: 3, applicantCount: 1, approvedCount: 0, stateLabel: '마감', closesAtLabel: '10월 7일 20:00 마감' };

  it('예정된 일정에서만 모집을 열 수 있다', () => {
    renderPage(<ScheduleDetailPageView model={withRecruitment(true)} />);
    expect(screen.getByText('아직 용병 모집이 열려 있지 않아요.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '용병 모집 열기' })).toBeInTheDocument();
  });

  // W2-V4 — 취소된 일정에 "아직 … 열려 있지 않아요"만 남으면 앞으로 열릴 것처럼 읽혔다.
  it('취소·종료된 일정에 열린 적 없는 모집은 칸째 없다', () => {
    renderPage(<ScheduleDetailPageView model={withRecruitment(false)} />);
    expect(screen.queryByText('용병 모집')).not.toBeInTheDocument();
    expect(screen.queryByText(/아직 용병 모집이/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '용병 모집 열기' })).not.toBeInTheDocument();
    // 모집이 없으면 보조 영역에는 실제 운영 섹션만 남고 수정 동선이 유지돼요.
    const management = screen.getByRole('complementary', { name: '모집 및 운영' });
    expect(within(management).getAllByRole('region')).toHaveLength(1);
    expect(within(management).getByRole('region', { name: '운영 관리' })).toContainElement(screen.getByRole('link', { name: '일정 수정' }));
  });

  it('취소된 일정의 모집 기록은 읽기만 남고, 서버가 거절할 수정·마감 버튼은 없다', () => {
    renderPage(<ScheduleDetailPageView model={withRecruitment(false, closedRecruitment)} />);
    expect(screen.getByText('용병 모집')).toBeInTheDocument();
    expect(screen.getByText(/1\/3명 신청 · 승인 0명 · 마감/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '모집 정보 수정' })).not.toBeInTheDocument();

    cleanup();
    renderPage(<ScheduleDetailPageView model={withRecruitment(true, closedRecruitment)} />);
    expect(screen.getByRole('button', { name: '모집 정보 수정' })).toBeInTheDocument();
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
    counts: { all: 3, going: 1, noResponse: 1 },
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
    expect(screen.getByRole('button', { name: '올 수 있어요 1' })).toBeInTheDocument();
    // W4-V2 — 버튼 글자는 짧게(390 에서 한 줄), 무엇으로 남는지는 목록 위 한 줄과 버튼 이름이 말한다.
    expect(screen.getByRole('button', { name: '선수03 올 수 있어요로 대신 표시' })).toHaveTextContent(/^대신 표시$/);
    expect(screen.getByText("미응답 팀원은 [대신 표시]를 누르면 '올 수 있어요'로 남겨요.")).toBeInTheDocument();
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

  it('대조군 — 훈련·모임·대회·리그 일정은 "내 참석 · 참석/미정/불참" 그대로다', () => {
    renderPage(<ScheduleDetailPageView model={buildModel({ visible: false }, attendees, { ...attendance, friendlyMatch: false })} />);

    expect(screen.getByText('내 참석')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '참석', pressed: true })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '불참', pressed: false })).toBeInTheDocument();
    expect(screen.getByText('참석 현황')).toBeInTheDocument();
    expect(screen.queryByText(/올 수 있어요/)).not.toBeInTheDocument();
    // 같은 버튼·같은 설명 틀 — 조사는 이름을 따른다('참석'으로).
    expect(screen.getByText("미응답 팀원은 [대신 표시]를 누르면 '참석'으로 남겨요.")).toBeInTheDocument();
    expect(screen.queryByText(/출전을 정하지 않아요/)).not.toBeInTheDocument();
  });

  // W2-V3 — 잠긴(취소) 일정은 비활성 배경이 선택 색을 덮어 내 응답이 세 버튼 중 어느 것인지 안 보였다.
  it('잠긴 일정에서도 내 응답은 색이 아니라 체크 표시로 구분된다', () => {
    renderPage(<ScheduleDetailPageView model={buildModel({ visible: false }, {}, { ...attendance, disabled: true, friendlyMatch: false })} />);

    const mine = screen.getByRole('button', { name: '참석', pressed: true });
    expect(mine).toBeDisabled();
    expect(mine.querySelector('svg')).not.toBeNull();
    for (const other of ['미정', '불참']) {
      expect(screen.getByRole('button', { name: other }).querySelector('svg')).toBeNull();
    }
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
