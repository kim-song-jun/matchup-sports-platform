import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActivityProfileRequiredModal } from '@/components/auth/activity-profile-required-modal';
import { PhoneVerificationRequiredModal } from '@/components/auth/phone-verification/phone-verification-required-modal';
import { v1Post } from '@/lib/api-client';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));

import { EventTimeCorrectionSheet, type EventTimeCorrectionSheetProps } from './event-time-correction-sheet';

const MIN = 60_000;

function renderSheet(overrides: Partial<EventTimeCorrectionSheetProps> = {}) {
  const onSubmit = vi.fn().mockResolvedValue(undefined);
  const onClose = vi.fn();
  const onRequestCancelRecord = vi.fn();
  render(
    <EventTimeCorrectionSheet
      open
      mode="operator"
      title="옐로카드 기록 고치기"
      summary="2 한달 · 오렌지 FS"
      periodLabel="전반"
      currentClockMs={11 * MIN}
      maxClockMs={22 * MIN + 30_000}
      onSubmit={onSubmit}
      onRequestCancelRecord={onRequestCancelRecord}
      onClose={onClose}
      {...overrides}
    />,
  );
  return { onSubmit, onClose, onRequestCancelRecord };
}

describe('EventTimeCorrectionSheet (MD-QA #187)', () => {
  it('큰 시각과 범위 안내를 보여주고, 바꾸기 전에는 정정 버튼이 비활성이다', () => {
    renderSheet();

    const dialog = screen.getByRole('dialog', { name: '옐로카드 기록 고치기' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(screen.getByRole('button', { name: /고칠 시각 11:00/ })).toBeInTheDocument();
    expect(screen.getByText('전반 0:00–22:30 사이에서 고를 수 있어요. 전·후반은 바꿀 수 없어요.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '시각을 바꾸면 고칠 수 있어요' })).toBeDisabled();
  });

  it('분 ±1, 10초 ±10 버튼으로 맞추고 "11:00 → 9:00으로 고치기"를 보낸다', async () => {
    const user = userEvent.setup();
    const { onSubmit, onClose } = renderSheet();

    await user.click(screen.getByRole('button', { name: '1분 빼기' }));
    await user.click(screen.getByRole('button', { name: '1분 빼기' }));
    expect(screen.getByRole('button', { name: /고칠 시각 9:00/ })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '10초 더하기' }));
    await user.click(screen.getByRole('button', { name: '10초 빼기' }));

    await user.click(screen.getByRole('button', { name: '11:00 → 9:00으로 고치기' }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit).toHaveBeenCalledWith({
      clockMs: 9 * MIN,
      reason: '경기 중 기록 시각 고치기 (11:00 → 9:00)',
    });
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('받침에 맞춰 "로/으로"를 고른다', async () => {
    const user = userEvent.setup();
    renderSheet();

    await user.click(screen.getByRole('button', { name: '1분 빼기' }));
    expect(screen.getByRole('button', { name: '11:00 → 10:00으로 고치기' })).toBeEnabled();
    await user.click(screen.getByRole('button', { name: '10초 더하기' }));
    expect(screen.getByRole('button', { name: '11:00 → 10:10으로 고치기' })).toBeEnabled();
    await user.click(screen.getByRole('button', { name: '10초 더하기' }));
    await user.click(screen.getByRole('button', { name: '10초 더하기' }));
    expect(screen.getByRole('button', { name: '11:00 → 10:30으로 고치기' })).toBeEnabled();
    await user.click(screen.getByRole('button', { name: '10초 더하기' }));
    expect(screen.getByRole('button', { name: '11:00 → 10:40으로 고치기' })).toBeEnabled();
  });

  it('시각을 탭해 숫자로 직접 입력할 수 있다 (inputmode=numeric, Enter 로 확정)', async () => {
    const user = userEvent.setup();
    renderSheet();

    await user.click(screen.getByRole('button', { name: /고칠 시각 11:00/ }));
    const input = screen.getByRole('textbox', { name: /숫자로 입력/ });
    expect(input).toHaveAttribute('inputmode', 'numeric');
    await user.type(input, '930{Enter}');

    expect(screen.getByRole('button', { name: /고칠 시각 9:30/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '11:00 → 9:30으로 고치기' })).toBeEnabled();
  });

  it('초가 59를 넘는 숫자는 받지 않고 이유를 말한다', async () => {
    const user = userEvent.setup();
    renderSheet();

    await user.click(screen.getByRole('button', { name: /고칠 시각 11:00/ }));
    const input = screen.getByRole('textbox', { name: /숫자로 입력/ });
    await user.type(input, '975{Enter}');

    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('초는 59까지만 쓸 수 있어요.')).toBeInTheDocument();
  });

  it('범위 밖이면 안내가 오류 문장으로 바뀌고 고치기 버튼이 막힌다', async () => {
    const user = userEvent.setup();
    const { onSubmit } = renderSheet();

    await user.click(screen.getByRole('button', { name: /고칠 시각 11:00/ }));
    await user.type(screen.getByRole('textbox', { name: /숫자로 입력/ }), '2300{Enter}');

    expect(screen.getByText('전반 0:00–22:30 밖이에요. 범위 안으로 맞춰 주세요.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '11:00 → 23:00으로 고치기' })).toBeDisabled();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('± 버튼은 범위 끝에서 더 나가지 않는다', async () => {
    const user = userEvent.setup();
    renderSheet({ currentClockMs: 20_000, maxClockMs: 40_000 });

    await user.click(screen.getByRole('button', { name: '10초 빼기' }));
    await user.click(screen.getByRole('button', { name: '10초 빼기' }));
    expect(screen.getByRole('button', { name: '10초 빼기' })).toBeDisabled();
    expect(screen.getByRole('button', { name: /고칠 시각 0:00/ })).toBeInTheDocument();

    for (let i = 0; i < 4; i += 1) await user.click(screen.getByRole('button', { name: '10초 더하기' }));
    expect(screen.getByRole('button', { name: '10초 더하기' })).toBeDisabled();
    expect(screen.getByRole('button', { name: /고칠 시각 0:40/ })).toBeInTheDocument();
  });

  it('저장이 실패하면 서버 코드를 해요체로 풀어 보여주고 시트를 열어 둔다', async () => {
    const user = userEvent.setup();
    const onSubmit = vi
      .fn()
      .mockRejectedValue(Object.assign(new Error('x'), { code: 'EVENT_ALREADY_REVERSED' }));
    const { onClose } = renderSheet({ onSubmit });

    await user.click(screen.getByRole('button', { name: '1분 빼기' }));
    await user.click(screen.getByRole('button', { name: '11:00 → 10:00으로 고치기' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('이미 취소된 기록은 시각을 고칠 수 없어요.');
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: '11:00 → 10:00으로 고치기' })).toBeEnabled();
  });

  it('"기록 취소" 탭에서 기존 취소 흐름으로 넘긴다', async () => {
    const user = userEvent.setup();
    const { onRequestCancelRecord } = renderSheet();

    expect(screen.getByRole('tab', { name: '시각 고치기' })).toHaveAttribute('aria-selected', 'true');
    await user.click(screen.getByRole('tab', { name: '기록 취소' }));
    expect(screen.getByRole('tab', { name: '기록 취소' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByRole('button', { name: /으로 고치기$/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '이 기록 취소하기' }));
    expect(onRequestCancelRecord).toHaveBeenCalledTimes(1);
  });

  it('탭은 화살표 키로 옮긴다', async () => {
    const user = userEvent.setup();
    renderSheet();

    screen.getByRole('tab', { name: '시각 고치기' }).focus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: '기록 취소' })).toHaveAttribute('aria-selected', 'true');
  });

  it('ESC 로 닫는다', async () => {
    const user = userEvent.setup();
    const { onClose } = renderSheet();

    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalled();
  });

  it('어드민 모드: 확정된 결과 표시, 사유 필수, 탭 없음', async () => {
    const user = userEvent.setup();
    const { onSubmit } = renderSheet({ mode: 'admin', onRequestCancelRecord: undefined, maxClockMs: null });

    expect(screen.getByText('확정된 결과')).toBeInTheDocument();
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
    expect(screen.getByText('전반 0:00부터 고를 수 있어요. 전·후반은 바꿀 수 없어요.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '1분 빼기' }));
    await user.click(screen.getByRole('button', { name: '1분 빼기' }));
    expect(screen.getByRole('button', { name: '11:00 → 9:00으로 고치기' })).toBeDisabled();

    await user.type(screen.getByLabelText(/고친 이유/), '  심판 기록지 대조 결과 9분 경고  ');
    await user.click(screen.getByRole('button', { name: '11:00 → 9:00으로 고치기' }));

    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith({ clockMs: 9 * MIN, reason: '심판 기록지 대조 결과 9분 경고' }),
    );
  });

  it('어드민 모드: 공백뿐인 사유는 사유 없음과 같다', async () => {
    const user = userEvent.setup();
    renderSheet({ mode: 'admin', onRequestCancelRecord: undefined });

    await user.click(screen.getByRole('button', { name: '1분 빼기' }));
    await user.type(screen.getByLabelText(/고친 이유/), '   ');
    expect(screen.getByRole('button', { name: '11:00 → 10:00으로 고치기' })).toBeDisabled();
  });

  it('모든 조작 버튼은 44px 터치 타깃 클래스를 가진다', () => {
    renderSheet();
    for (const name of ['1분 빼기', '1분 더하기', '10초 빼기', '10초 더하기']) {
      expect(screen.getByRole('button', { name }).className).toContain('h-11 w-11');
    }
    expect(screen.getByRole('tab', { name: '시각 고치기' }).className).toContain('min-h-[44px]');
  });
});

/**
 * globals.css 의 unlayered `button { font: inherit }` 리셋은 Tailwind 레이어 유틸을 이긴다
 * (pagination-bar.test.tsx 참고). 큰 시각·탭 라벨은 인라인 style 로만 크기·굵기가 먹는다.
 */
describe('EventTimeCorrectionSheet — 글자 크기 (리셋에 눌리지 않기)', () => {
  it('큰 시각 버튼이 인라인으로 heading×1.75 / 800 을 지정한다', () => {
    renderSheet();
    const clock = screen.getByRole('button', { name: /고칠 시각 11:00/ });
    expect(clock.style.fontSize).toBe('calc(var(--font-size-heading) * 1.75)');
    expect(clock.style.fontWeight).toBe('800');
    expect(clock.className).not.toContain('font-extrabold');
    expect(clock.className).not.toContain('text-[length:calc');
  });

  it('탭 라벨 버튼이 인라인으로 body-sm / 700 을 지정한다', () => {
    renderSheet();
    for (const name of ['시각 고치기', '기록 취소']) {
      const tab = screen.getByRole('tab', { name });
      expect(tab.style.fontSize).toBe('var(--font-size-body-sm)');
      expect(tab.style.fontWeight).toBe('700');
      expect(tab.className).not.toContain('font-bold');
    }
  });

  it('좁은 화면에서 요약 문구를 말줄임 없이 줄바꿈해 팀 이름까지 보여준다', () => {
    renderSheet({ summary: '옐로카드 · 선수03 (E2E선수03) · E2E 알파 A팀' });
    const summary = screen.getByText('옐로카드 · 선수03 (E2E선수03) · E2E 알파 A팀');
    expect(summary.className).not.toContain('truncate');
    expect(summary.className).toContain('break-keep');
    expect(summary.style.overflowWrap).toBe('anywhere');
  });
});

// 경고 누적 퇴장 합친 줄 — 옐로·레드를 함께 옮긴다는 안내와, 레드만/모두 취소 두 갈래.
describe('EventTimeCorrectionSheet — 함께 옮기는 기록이 있을 때', () => {
  it('함께 옮겨진다는 안내를 요약 줄 아래에 보여준다', () => {
    renderSheet({ linkedNotice: '옐로카드와 레드카드가 함께 옮겨져요.' });

    expect(screen.getByText('옐로카드와 레드카드가 함께 옮겨져요.')).toBeInTheDocument();
  });

  it('안내가 없으면 그 줄이 없다', () => {
    renderSheet();

    expect(screen.queryByText(/함께 옮겨져요/)).not.toBeInTheDocument();
  });

  it('"기록 취소" 탭에 선택지가 있으면 단일 취소 버튼 대신 선택지마다 버튼을 보여주고, 누른 선택지만 부른다', async () => {
    const user = userEvent.setup();
    const onRedOnly = vi.fn();
    const onBoth = vi.fn();
    const { onRequestCancelRecord } = renderSheet({
      cancelOptions: [
        { label: '레드카드만 취소 (퇴장 취소)', onSelect: onRedOnly },
        { label: '옐로·레드 모두 취소', onSelect: onBoth },
      ],
    });

    await user.click(screen.getByRole('tab', { name: '기록 취소' }));
    expect(screen.queryByRole('button', { name: '이 기록 취소하기' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '레드카드만 취소 (퇴장 취소)' }));
    expect(onRedOnly).toHaveBeenCalledTimes(1);
    expect(onBoth).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: '옐로·레드 모두 취소' }));
    expect(onBoth).toHaveBeenCalledTimes(1);
    expect(onRequestCancelRecord).not.toHaveBeenCalled();
  });

  it('취소 선택지만 넘겨도(onRequestCancelRecord 없이) 기록 취소 탭이 열린다', async () => {
    const user = userEvent.setup();
    renderSheet({ onRequestCancelRecord: undefined, cancelOptions: [{ label: '옐로·레드 모두 취소', onSelect: vi.fn() }] });

    expect(screen.getByRole('tab', { name: '기록 취소' })).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: '기록 취소' }));
    expect(screen.getByRole('button', { name: '옐로·레드 모두 취소' })).toBeInTheDocument();
  });
});

describe('EventTimeCorrectionSheet — 시각 정정이 활동 정보·휴대폰 인증 게이트에 막힐 때', () => {
  let server: ReturnType<typeof setupServer>;
  beforeEach(() => vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1'));
  afterEach(() => {
    server.close();
    vi.unstubAllEnvs();
  });

  const start = (respond: () => Response) => {
    server = setupServer(
      http.post('*/api/v1/games/game-1/events/event-1/correct-time', respond),
      http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })),
    );
    server.listen({ onUnhandledRequest: 'error' });
  };
  const reject = (statusCode: number, code: string, message: string, details: unknown = null) => () =>
    HttpResponse.json({ status: 'error', statusCode, code, message, details, timestamp: '2026-11-30T01:00:00Z' }, { status: statusCode });

  // 콘솔의 correctEventTime 과 같은 REST 호출이라 api-client 가 안내 창 신호를 함께 쏜다.
  const renderGated = () => {
    const onClose = vi.fn();
    render(
      <>
        <EventTimeCorrectionSheet
          open
          mode="operator"
          title="옐로카드 기록 고치기"
          summary="2 한달 · 오렌지 FS"
          periodLabel="전반"
          currentClockMs={11 * MIN}
          maxClockMs={22 * MIN + 30_000}
          onSubmit={async ({ clockMs, reason }) => {
            await v1Post('/games/game-1/events/event-1/correct-time', { clockMs, reason });
          }}
          onClose={onClose}
        />
        <ActivityProfileRequiredModal />
        <PhoneVerificationRequiredModal />
      </>,
    );
    return { onClose };
  };
  const submitMinusTwoMinutes = async () => {
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: '1분 빼기' }));
    await user.click(screen.getByRole('button', { name: '1분 빼기' }));
    await user.click(screen.getByRole('button', { name: '11:00 → 9:00으로 고치기' }));
    return user;
  };

  it.each([
    { code: 'ACTIVITY_PROFILE_REQUIRED', message: '활동하려면 정보를 먼저 입력해 주세요.', details: { missing: ['interestSport'] }, modalTitle: '1가지가 더 필요해요', dismiss: '다음에 할게요' },
    { code: 'PHONE_VERIFICATION_REQUIRED', message: '휴대폰 본인인증을 완료해야 이용할 수 있어요.', details: null, modalTitle: '휴대폰 본인인증이 필요해요', dismiss: '나중에' },
  ])('$code 에 막히면 안내 창만 뜨고, 시트에는 같은 뜻의 오류 안내 없이 정정 버튼이 다시 눌린다', async ({ code, message, details, modalTitle, dismiss }) => {
    start(reject(403, code, message, details));
    const { onClose } = renderGated();

    const user = await submitMinusTwoMinutes();
    const gateDialog = await screen.findByRole('dialog', { name: modalTitle });
    await user.click(within(gateDialog).getByRole('button', { name: dismiss }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: modalTitle })).not.toBeInTheDocument());

    await waitFor(() => expect(screen.getByRole('button', { name: '11:00 → 9:00으로 고치기' })).toBeEnabled());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByText(message)).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('게이트가 아닌 이유로 거절되면 안내 창 없이 시트 안에 해요체 이유를 보여 준다', async () => {
    start(reject(409, 'EVENT_ALREADY_REVERSED', 'Event already reversed.'));
    renderGated();

    await submitMinusTwoMinutes();

    expect(await screen.findByRole('alert')).toHaveTextContent('이미 취소된 기록은 시각을 고칠 수 없어요.');
    expect(screen.queryByRole('dialog', { name: '1가지가 더 필요해요' })).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: '휴대폰 본인인증이 필요해요' })).not.toBeInTheDocument();
  });

  it('네트워크가 끊겨 실패하면 시트 안에 다시 시도 안내를 보여 준다', async () => {
    start(() => HttpResponse.error());
    renderGated();

    await submitMinusTwoMinutes();

    expect(await screen.findByRole('alert')).toHaveTextContent('시각을 고치지 못했어요. 잠시 후 다시 시도해 주세요.');
  });
});
