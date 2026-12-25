import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { v1Post } from '@/lib/api-client';
import { __resetNavigationHistoryForTests } from '@/lib/navigation-history';
import { __resetOverlayHistoryForTests } from '@/lib/overlay-history';
import { recordCloseThenNavigateOrder } from '@/test/history-router';
import { PhoneVerificationRequiredModal } from './phone-verification-required-modal';

const reportClientError = vi.fn();
vi.mock('@/lib/client-error-reporter', () => ({
  reportClientError: (payload: unknown) => reportClientError(payload),
}));

const assign = vi.fn();

function setLocation(pathname: string, search = '') {
  vi.stubGlobal('location', { pathname, search, assign } as unknown as Location);
}

function stubApiError(code: string) {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({
      ok: false,
      status: 403,
      statusText: 'Forbidden',
      json: async () => ({
        status: 'error',
        statusCode: 403,
        code,
        message: '휴대폰 본인인증을 완료해야 이용할 수 있어요.',
        timestamp: new Date().toISOString(),
      }),
    }),
  );
}

describe('PhoneVerificationRequiredModal', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    assign.mockReset();
    reportClientError.mockReset();
    __resetOverlayHistoryForTests();
    __resetNavigationHistoryForTests();
    window.sessionStorage.clear();
  });

  // 미인증 차단은 설계된 제품 상태다. 이걸 클라이언트 에러로 올리면 미인증 사용자 수만큼
  // 로그가 쌓여(리포터 dedupe 는 10초 창) 어드민 에러 뷰어에서 진짜 장애가 묻힌다.
  it('does not report the designed block as a client error, but still reports other failures', async () => {
    setLocation('/tournaments/t-1/apply');
    stubApiError('PHONE_VERIFICATION_REQUIRED');
    render(<PhoneVerificationRequiredModal />);

    await act(async () => {
      await expect(v1Post('/tournaments/t-1/registrations', {})).rejects.toThrow();
    });
    expect(reportClientError).not.toHaveBeenCalled();

    stubApiError('TOURNAMENT_REGISTRATION_CLOSED');
    await act(async () => {
      await expect(v1Post('/tournaments/t-1/registrations', {})).rejects.toThrow();
    });
    expect(reportClientError).toHaveBeenCalledTimes(1);
  });

  it('explains the block and sends the user to verification with a way back', async () => {
    setLocation('/tournaments/t-1/apply');
    stubApiError('PHONE_VERIFICATION_REQUIRED');
    render(<PhoneVerificationRequiredModal />);

    // 모달 상태 갱신이 fetch 거절과 함께 일어난다 — act 밖이면 경고만 남고 단언은 통과해 버린다.
    await act(async () => {
      await expect(v1Post('/tournaments/t-1/registrations', {})).rejects.toThrow();
    });

    expect(await screen.findByText('휴대폰 본인인증이 필요해요')).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toHaveTextContent('신청·등록 전에 한 번, 1분이면 끝나요.');

    fireEvent.click(screen.getByRole('button', { name: '인증하러 가기' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/my/phone-verify?redirect=%2Ftournaments%2Ft-1%2Fapply'));
  });

  it('sits on the topmost layer so a full-screen modal cannot cover it', async () => {
    setLocation('/tournaments/t-1/awards');
    stubApiError('PHONE_VERIFICATION_REQUIRED');
    render(<PhoneVerificationRequiredModal />);

    await act(async () => {
      await expect(v1Post('/tournaments/t-1/reviews', {})).rejects.toThrow();
    });

    expect((await screen.findByRole('dialog')).parentElement?.style.zIndex).toBe('var(--z-top)');
  });

  it('leaves only after the dialog history entry is gone — leaving first lets that back cancel the navigation', async () => {
    const { order, restore } = recordCloseThenNavigateOrder('/tournaments/t-1/apply');
    try {
      stubApiError('PHONE_VERIFICATION_REQUIRED');
      render(<PhoneVerificationRequiredModal />);
      await act(async () => {
        await expect(v1Post('/tournaments/t-1/registrations', {})).rejects.toThrow();
      });

      fireEvent.click(await screen.findByRole('button', { name: '인증하러 가기' }));

      const navigation = 'assign /my/phone-verify?redirect=%2Ftournaments%2Ft-1%2Fapply';
      await waitFor(() => expect(order).toContain(navigation));
      expect(order).toEqual(['back', 'pop', navigation]);
      expect(screen.queryByRole('dialog')).toBeNull();
    } finally {
      restore();
    }
  });

  it('stays closed for unrelated failures', async () => {
    setLocation('/tournaments/t-1/apply');
    stubApiError('TOURNAMENT_REGISTRATION_CLOSED');
    render(<PhoneVerificationRequiredModal />);

    await act(async () => {
      await expect(v1Post('/tournaments/t-1/registrations', {})).rejects.toThrow();
    });

    await waitFor(() => expect(screen.queryByText('휴대폰 본인인증이 필요해요')).not.toBeInTheDocument());
    expect(assign).not.toHaveBeenCalled();
  });

  it('does not cover the verification screen itself', async () => {
    setLocation('/my/phone-verify');
    stubApiError('PHONE_VERIFICATION_REQUIRED');
    render(<PhoneVerificationRequiredModal />);

    await act(async () => {
      await expect(v1Post('/verification/phone/confirm', {})).rejects.toThrow();
    });

    await waitFor(() => expect(screen.queryByText('휴대폰 본인인증이 필요해요')).not.toBeInTheDocument());
  });

  it('stays closed when an automatic request is blocked, and opens for the same request made by the user', async () => {
    setLocation('/teams/t-1');
    stubApiError('PHONE_VERIFICATION_REQUIRED');
    render(<PhoneVerificationRequiredModal />);

    await act(async () => {
      await expect(v1Post('/chat/rooms/resolve', {}, { automatic: true })).rejects.toMatchObject({ code: 'PHONE_VERIFICATION_REQUIRED' });
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(reportClientError).not.toHaveBeenCalled();

    await act(async () => {
      await expect(v1Post('/chat/rooms/resolve', {})).rejects.toThrow();
    });
    expect(await screen.findByText('휴대폰 본인인증이 필요해요')).toBeInTheDocument();
  });
});
