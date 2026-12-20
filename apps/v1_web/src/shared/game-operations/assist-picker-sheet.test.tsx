import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActivityProfileRequiredModal } from '@/components/auth/activity-profile-required-modal';
import { PhoneVerificationRequiredModal } from '@/components/auth/phone-verification/phone-verification-required-modal';
import { V1ApiError, v1Post } from '@/lib/api-client';
import { AssistPickerSheet, type AssistPickerSheetProps } from './assist-picker-sheet';
import { extractErrorMessageUnlessGated } from '@/lib/error-message';
import type { GameEventRecord, GameLineupParticipant } from '@/types/game-operations';

function Sheet(props: Omit<AssistPickerSheetProps, 'failureMessage'> & Partial<Pick<AssistPickerSheetProps, 'failureMessage'>>) {
  return <AssistPickerSheet failureMessage={extractErrorMessageUnlessGated} {...props} />;
}

const EVENT: GameEventRecord = {
  id: 'event-1',
  gameId: 'game-1',
  sequence: 1,
  clientEventId: 'client-1',
  payloadHash: 'hash',
  type: 'GOAL',
  sideId: 'side-home',
  participantId: 'p-jung',
  assistParticipantId: null,
  period: 1,
  clockMs: 60000,
  occurredAt: '2026-08-07T00:00:00.000Z',
  receivedAt: '2026-08-07T00:00:00.000Z',
  actorUserId: 'actor-1',
  reversesEventId: null,
  payload: {},
};

const TEAMMATE: GameLineupParticipant = {
  id: 'p-cho',
  gameId: 'game-1',
  sideId: 'side-home',
  lineupId: 'lineup-home',
  userId: null,
  displayNameSnapshot: '조현우',
  jerseyNumber: 9,
  position: null,
  positionX: null,
  positionY: null,
  started: true,
  arrivedAt: null,
  createdAt: '',
  updatedAt: '',
};

describe('AssistPickerSheet', () => {
  it('팀메이트를 고르면 onAttach를 그 선수 id로 호출하고 성공 시 닫는다', async () => {
    const onAttach = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();
    render(
      <Sheet open event={EVENT} scorerName="정우진" teammates={[TEAMMATE]} onAttach={onAttach} onClose={onClose} />,
    );

    await userEvent.click(screen.getByRole('button', { name: /조현우/ }));

    expect(onAttach).toHaveBeenCalledWith('p-cho');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('onAttach가 실패하면 에러 메시지를 보여주고 닫지 않는다', async () => {
    const onAttach = vi.fn().mockRejectedValue(new Error('network down'));
    const onClose = vi.fn();
    render(
      <Sheet open event={EVENT} scorerName="정우진" teammates={[TEAMMATE]} onAttach={onAttach} onClose={onClose} />,
    );

    await userEvent.click(screen.getByRole('button', { name: /조현우/ }));

    expect(await screen.findByRole('alert')).toHaveTextContent('network down');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('호스트의 failureMessage 가 돌려준 문장을 시트 안에 보이고, null 이면 아무것도 그리지 않는다', async () => {
    const failure = new V1ApiError({ status: 'error', statusCode: 422, code: 'ASSIST_INVALID', message: 'An assist can only be attached to a GOAL event', timestamp: '' });
    const failureMessage = vi.fn<NonNullable<AssistPickerSheetProps['failureMessage']>>().mockReturnValueOnce('어시스트로 올릴 수 없는 선수예요.').mockReturnValueOnce(null);
    render(
      <Sheet open event={EVENT} scorerName="정우진" teammates={[TEAMMATE]} onAttach={vi.fn().mockRejectedValue(failure)} failureMessage={failureMessage} onClose={vi.fn()} />,
    );

    await userEvent.click(screen.getByRole('button', { name: /조현우/ }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('어시스트로 올릴 수 없는 선수예요.');
    expect(alert).not.toHaveTextContent('An assist can only be attached');
    expect(failureMessage).toHaveBeenCalledWith(failure, expect.stringContaining('어시스트를 추가하지 못했어요'));

    await userEvent.click(screen.getByRole('button', { name: /조현우/ }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });
});

describe('AssistPickerSheet — 어시스트 없음·맥락·잘림 (2026-08-18 실화면 반영)', () => {
  const base = {
    open: true as const,
    event: EVENT,
    scorerName: '5 정우영',
    onAttach: vi.fn(),
  };

  it('"어시스트 없이 두기"를 눌러 닫을 수 있다 — 골은 이미 기록돼 있으므로 붙이지 않고 끝낸다', async () => {
    const onClose = vi.fn();
    const onAttach = vi.fn();
    render(<Sheet {...base} onAttach={onAttach} teammates={[TEAMMATE]} onClose={onClose} />);

    await userEvent.click(screen.getByRole('button', { name: '어시스트 없이 두기' }));

    expect(onClose).toHaveBeenCalledTimes(1);
    // 어시스트를 "없음"으로 고른 것이지 무언가를 붙인 게 아니다.
    expect(onAttach).not.toHaveBeenCalled();
  });

  it('팀·시각 맥락을 헤더에 보여준다 — 엉뚱한 골에 어시스트를 다는 사고를 막는다', () => {
    render(
      <Sheet
        {...base}
        teamName="송파 풋살 모임"
        whenLabel="전반 01:00"
        teammates={[TEAMMATE]}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByText(/송파 풋살 모임/)).toBeInTheDocument();
    expect(screen.getByText(/전반 01:00/)).toBeInTheDocument();
  });

  /** jsdom 은 레이아웃을 계산하지 않아 scrollHeight/clientHeight 가 항상 0 이다.
   *  "목록이 넘친다/안 넘친다"는 이 컴포넌트가 실제로 분기하는 조건이므로 그 두 값만
   *  직접 세워 두 갈래를 각각 검증한다(넘침 신호는 목록 스크롤 여부의 함수여야 하고,
   *  선수 수 어림짐작이어서는 안 된다 — 4명이 딱 들어맞는 390px 화면에서 마지막
   *  선수가 페이드에 반쯤 지워지던 실제 결함). */
  function stubListMetrics({ scrollHeight, clientHeight }: { scrollHeight: number; clientHeight: number }) {
    const scroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollHeight');
    const client = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');
    Object.defineProperty(HTMLElement.prototype, 'scrollHeight', { configurable: true, value: scrollHeight });
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, value: clientHeight });
    return () => {
      if (scroll) Object.defineProperty(HTMLElement.prototype, 'scrollHeight', scroll);
      if (client) Object.defineProperty(HTMLElement.prototype, 'clientHeight', client);
    };
  }

  const manyTeammates = Array.from({ length: 8 }, (_, i) => ({
    ...TEAMMATE,
    id: `p-${i}`,
    displayNameSnapshot: `선수${i}`,
    jerseyNumber: i === 0 ? null : i,
  }));

  it('목록이 실제로 넘칠 때만 더 있다는 신호를 준다', () => {
    const restore = stubListMetrics({ scrollHeight: 600, clientHeight: 200 });
    try {
      render(<Sheet {...base} teammates={manyTeammates} onClose={vi.fn()} />);
      expect(screen.getByText('아래로 더 있어요')).toBeInTheDocument();
      // 등번호 없는 선수 앞에 "-" 가 붙지 않는다.
      expect(screen.getByRole('button', { name: /선수0/ })).not.toHaveTextContent('-');
    } finally {
      restore();
    }
  });

  it('목록이 다 보이면 신호도 아래쪽 페이드도 없다 — 마지막 선수가 잘린 것처럼 보이면 안 된다', () => {
    const restore = stubListMetrics({ scrollHeight: 200, clientHeight: 200 });
    try {
      const { container } = render(
        <Sheet {...base} teammates={manyTeammates.slice(0, 4)} onClose={vi.fn()} />,
      );
      expect(screen.queryByText('아래로 더 있어요')).not.toBeInTheDocument();
      const list = container.querySelector('[role="list"]');
      expect(list?.className).not.toContain('mask-image');
    } finally {
      restore();
    }
  });
});

describe('AssistPickerSheet — 운영진 실명', () => {
  it.each([
    ['운영진(실명 있음)', { ...TEAMMATE, identity: { realName: '김실명', phone: null } }, '9 김실명 (조현우)'],
    ['권한 없음(identity 키 없음)', TEAMMATE, '9 조현우'],
  ])('%s', (_, teammate, name) => {
    render(<Sheet open event={EVENT} scorerName="정우진" teammates={[teammate]} onAttach={vi.fn()} onClose={vi.fn()} />);

    expect(screen.getByRole('button', { name })).toBeInTheDocument();
  });
});

describe('AssistPickerSheet — 골 시점에 이미 퇴장한 선수는 어시스트로 올리기 전에 한 번 더 확인한다', () => {
  // EVENT 는 전반 1:00(60000ms) 골이다.
  const sentOffBefore = new Map([['p-cho', { period: 1, clockMs: 30_000 }]]);
  const sentOffAfter = new Map([['p-cho', { period: 1, clockMs: 90_000 }]]);
  const base = { open: true as const, event: EVENT, scorerName: '정우진', teammates: [TEAMMATE], periodCount: 2 };

  it('골보다 먼저 퇴장한 선수를 고르면 바로 붙이지 않고 퇴장 사실·시각을 보여 주는 확인을 먼저 띄운다', async () => {
    const onAttach = vi.fn().mockResolvedValue(undefined);
    render(<Sheet {...base} sentOffRedCards={sentOffBefore} onAttach={onAttach} onClose={vi.fn()} />);

    await userEvent.click(screen.getByRole('button', { name: /조현우/ }));

    expect(screen.getByRole('group', { name: '조현우는 퇴장한 선수예요' })).toHaveTextContent(
      '전반 0:30에 레드카드를 받고 퇴장했어요. 그래도 어시스트를 추가할까요?',
    );
    expect(onAttach).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: '다른 선수 고르기' })).toHaveFocus();
  });

  it('"그래도 계속"을 누르면 그 선수로 어시스트를 붙이고 닫는다', async () => {
    const onAttach = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();
    render(<Sheet {...base} sentOffRedCards={sentOffBefore} onAttach={onAttach} onClose={onClose} />);

    await userEvent.click(screen.getByRole('button', { name: /조현우/ }));
    await userEvent.click(screen.getByRole('button', { name: '그래도 계속' }));

    expect(onAttach).toHaveBeenCalledWith('p-cho');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('"다른 선수 고르기"를 누르면 아무것도 붙이지 않고 목록으로 돌아온다', async () => {
    const onAttach = vi.fn();
    render(<Sheet {...base} sentOffRedCards={sentOffBefore} onAttach={onAttach} onClose={vi.fn()} />);

    await userEvent.click(screen.getByRole('button', { name: /조현우/ }));
    await userEvent.click(screen.getByRole('button', { name: '다른 선수 고르기' }));

    expect(onAttach).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: '어시스트 없이 두기' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /조현우/ })).toBeInTheDocument();
  });

  it('"다른 선수 고르기"로 돌아오면 포커스가 body 로 떨어지지 않고 시트를 처음 열었을 때와 같은 첫 컨트롤에 있다', async () => {
    render(<Sheet {...base} sentOffRedCards={sentOffBefore} onAttach={vi.fn()} onClose={vi.fn()} />);
    const dialog = screen.getByRole('dialog');
    // 열릴 때 공용 훅이 60ms 뒤에 잡는 처음 포커스가 끝난 뒤에 시작한다. 그 전에 돌려놓으면 훅이 대신 채워 줘서
    // 이 확인이 고침 없이도 통과한다.
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    expect(screen.getByRole('button', { name: '닫기' })).toHaveFocus();

    await userEvent.click(screen.getByRole('button', { name: /조현우/ }));
    await userEvent.click(screen.getByRole('button', { name: '다른 선수 고르기' }));

    expect(document.body).not.toHaveFocus();
    expect(screen.getByRole('button', { name: '닫기' })).toHaveFocus();
  });

  it('골을 넣은 뒤에 퇴장한 선수는 정상이므로 확인 없이 바로 붙인다', async () => {
    const onAttach = vi.fn().mockResolvedValue(undefined);
    render(<Sheet {...base} sentOffRedCards={sentOffAfter} onAttach={onAttach} onClose={vi.fn()} />);

    await userEvent.click(screen.getByRole('button', { name: /조현우/ }));

    expect(onAttach).toHaveBeenCalledWith('p-cho');
    expect(screen.queryByRole('group', { name: /퇴장한 선수예요/ })).not.toBeInTheDocument();
  });
});

describe('AssistPickerSheet — 어시스트 저장이 활동 정보·휴대폰 인증 게이트에 막힐 때', () => {
  let server: ReturnType<typeof setupServer>;
  beforeEach(() => vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1'));
  afterEach(() => {
    server.close();
    vi.unstubAllEnvs();
  });

  const start = (status: number, code: string, message: string, details: unknown = null) => {
    server = setupServer(
      http.post('*/api/v1/games/game-1/events/event-1/assist', () =>
        HttpResponse.json({ status: 'error', statusCode: status, code, message, details, timestamp: '2026-10-14T01:00:00Z' }, { status }),
      ),
      http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })),
    );
    server.listen({ onUnhandledRequest: 'error' });
  };
  // 콘솔의 assignAssist 와 같은 REST 호출이라 api-client 가 안내 창 신호를 함께 쏜다.
  const onAttach = async (participantId: string) => {
    await v1Post('/games/game-1/events/event-1/assist', { assistParticipantId: participantId });
  };
  const renderSheet = (onClose = vi.fn()) =>
    render(
      <>
        <Sheet open event={EVENT} scorerName="정우진" teammates={[TEAMMATE]} onAttach={onAttach} onClose={onClose} />
        <ActivityProfileRequiredModal />
        <PhoneVerificationRequiredModal />
      </>,
    );

  it.each([
    { code: 'ACTIVITY_PROFILE_REQUIRED', message: '활동하려면 정보를 먼저 입력해 주세요.', details: { missing: ['interestSport'] }, modalTitle: '1가지가 더 필요해요', dismiss: '다음에 할게요' },
    { code: 'PHONE_VERIFICATION_REQUIRED', message: '휴대폰 본인인증을 완료해야 이용할 수 있어요.', details: null, modalTitle: '휴대폰 본인인증이 필요해요', dismiss: '나중에' },
  ])('$code 에 막히면 안내 창만 뜨고, 시트에는 같은 뜻의 오류 안내 없이 선수 버튼이 다시 눌린다', async ({ code, message, details, modalTitle, dismiss }) => {
    start(403, code, message, details);
    const onClose = vi.fn();
    renderSheet(onClose);

    await userEvent.click(screen.getByRole('button', { name: /조현우/ }));
    const gateDialog = await screen.findByRole('dialog', { name: modalTitle });
    await userEvent.click(within(gateDialog).getByRole('button', { name: dismiss }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: modalTitle })).not.toBeInTheDocument());

    await waitFor(() => expect(screen.getByRole('button', { name: /조현우/ })).toBeEnabled());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByText(message)).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('게이트가 아닌 이유로 거절되면 안내 창 없이 시트 안에 이유를 보여 준다', async () => {
    start(409, 'VERSION_CONFLICT', '경기 상태가 변경되어 다시 시도해주세요.');
    renderSheet();

    await userEvent.click(screen.getByRole('button', { name: /조현우/ }));

    expect(await screen.findByRole('alert')).toHaveTextContent('경기 상태가 변경되어 다시 시도해주세요.');
    expect(screen.queryByRole('dialog', { name: '1가지가 더 필요해요' })).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: '휴대폰 본인인증이 필요해요' })).not.toBeInTheDocument();
  });
});
