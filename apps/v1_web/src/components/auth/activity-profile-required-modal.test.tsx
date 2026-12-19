import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { v1Post } from '@/lib/api-client';
import { __resetNavigationHistoryForTests } from '@/lib/navigation-history';
import { __resetOverlayHistoryForTests } from '@/lib/overlay-history';
import { recordCloseThenNavigateOrder } from '@/test/history-router';
import { ActivityProfileRequiredModal } from './activity-profile-required-modal';

const reportClientError = vi.fn();
vi.mock('@/lib/client-error-reporter', () => ({
  reportClientError: (payload: unknown) => reportClientError(payload),
}));

const assign = vi.fn();

function setLocation(pathname: string, search = '', hash = '') {
  vi.stubGlobal('location', { pathname, search, hash, assign } as unknown as Location);
}

function stubApiError(code: string, details?: unknown) {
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
        details,
        message: '활동하려면 정보를 먼저 입력해 주세요.',
        timestamp: new Date().toISOString(),
      }),
    }),
  );
}

const TITLE = '활동하려면 정보가 필요해요';

describe('ActivityProfileRequiredModal', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    assign.mockReset();
    reportClientError.mockReset();
    __resetOverlayHistoryForTests();
    __resetNavigationHistoryForTests();
    window.sessionStorage.clear();
  });

  it('403 ACTIVITY_PROFILE_REQUIRED 를 받으면 시트를 띄우고 정보 입력으로 안내하며 클라이언트 오류로 올리지 않는다', async () => {
    setLocation('/matches/m-1', '?tab=info', '#roster');
    stubApiError('ACTIVITY_PROFILE_REQUIRED');
    render(<ActivityProfileRequiredModal />);

    await act(async () => {
      await expect(v1Post('/matches/m-1/participants', {})).rejects.toThrow();
    });

    expect(await screen.findByText(TITLE)).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toHaveTextContent('이름·성별·생년월일과 휴대폰 인증을 마치면 돌아와요.');
    expect(reportClientError).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '정보 입력하기' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/signup/social?redirect=%2Fmatches%2Fm-1%3Ftab%3Dinfo%23roster'));
  });

  it('전체화면 모달(--z-top)이 열려 있어도 가려지지 않도록 가장 위 층에 뜬다', async () => {
    setLocation('/tournaments/t-1/awards');
    stubApiError('ACTIVITY_PROFILE_REQUIRED');
    render(<ActivityProfileRequiredModal />);

    await act(async () => {
      await expect(v1Post('/tournaments/t-1/reviews', {})).rejects.toThrow();
    });

    expect((await screen.findByRole('dialog')).parentElement?.style.zIndex).toBe('var(--z-top)');
  });

  it('서버가 알려 준 남은 항목을 체크리스트로 보여 주고 첫 항목 화면으로 보낸 뒤 원래 화면으로 돌아오게 한다', async () => {
    setLocation('/teams/new', '?ref=home');
    stubApiError('ACTIVITY_PROFILE_REQUIRED', { missing: ['interestSport'], next: { route: '/onboarding/sport' } });
    render(<ActivityProfileRequiredModal />);

    await act(async () => {
      await expect(v1Post('/teams', {})).rejects.toThrow();
    });

    expect(await screen.findByText('1가지가 더 필요해요')).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toHaveTextContent('입력을 마치면 이 화면으로 돌아와요.');
    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      '휴대폰 인증완료',
      '이름·성별·생년월일완료',
      '관심 종목필요',
    ]);
    fireEvent.click(screen.getByRole('button', { name: '관심 종목 고르기' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/onboarding/sport?redirect=%2Fteams%2Fnew%3Fref%3Dhome'));
  });

  it('관심 종목 고르기는 모달의 히스토리 항목을 걷어 낸 뒤에 이동한다 — 먼저 이동하면 그 back 이 이동을 취소한다', async () => {
    const { order, restore } = recordCloseThenNavigateOrder('/teams/t-1');
    try {
      stubApiError('ACTIVITY_PROFILE_REQUIRED', { missing: ['interestSport'] });
      render(<ActivityProfileRequiredModal />);
      await act(async () => {
        await expect(v1Post('/chat/rooms/resolve', {})).rejects.toThrow();
      });

      fireEvent.click(await screen.findByRole('button', { name: '관심 종목 고르기' }));

      const navigation = 'assign /onboarding/sport?redirect=%2Fteams%2Ft-1';
      await waitFor(() => expect(order).toContain(navigation));
      expect(order).toEqual(['back', 'pop', navigation]);
      expect(screen.queryByRole('dialog')).toBeNull();
    } finally {
      restore();
    }
  });

  it('휴대폰이 먼저 남았으면 정보 입력 화면으로 보낸다', async () => {
    setLocation('/teams/new');
    stubApiError('ACTIVITY_PROFILE_REQUIRED', { missing: ['phone', 'basicProfile', 'interestSport'] });
    render(<ActivityProfileRequiredModal />);

    await act(async () => {
      await expect(v1Post('/teams', {})).rejects.toThrow();
    });

    expect(await screen.findByText('3가지가 더 필요해요')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '정보 입력하기' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/signup/social?redirect=%2Fteams%2Fnew'));
  });

  it('다음에 할게요로 닫으면 이동하지 않는다', async () => {
    setLocation('/matches/m-1');
    stubApiError('ACTIVITY_PROFILE_REQUIRED');
    render(<ActivityProfileRequiredModal />);

    await act(async () => {
      await expect(v1Post('/matches/m-1/participants', {})).rejects.toThrow();
    });
    fireEvent.click(await screen.findByRole('button', { name: '다음에 할게요' }));

    await waitFor(() => expect(screen.queryByText(TITLE)).not.toBeInTheDocument());
    expect(assign).not.toHaveBeenCalled();
  });

  it('다른 실패에는 뜨지 않고 그 실패는 기존대로 보고한다', async () => {
    setLocation('/matches/m-1');
    stubApiError('MATCH_FULL');
    render(<ActivityProfileRequiredModal />);

    await act(async () => {
      await expect(v1Post('/matches/m-1/participants', {})).rejects.toThrow();
    });

    expect(screen.queryByText(TITLE)).not.toBeInTheDocument();
    expect(reportClientError).toHaveBeenCalledTimes(1);
  });

  it('정보 입력 화면 자신에서 난 실패는 시트로 덮지 않는다', async () => {
    setLocation('/signup/social');
    stubApiError('ACTIVITY_PROFILE_REQUIRED');
    render(<ActivityProfileRequiredModal />);

    await act(async () => {
      await expect(v1Post('/auth/social-profile', {})).rejects.toThrow();
    });

    expect(screen.queryByText(TITLE)).not.toBeInTheDocument();
  });

  it('자동 요청(automatic)이 막히면 시트 없이 오류만 돌려주고, 같은 요청을 직접 하면 시트가 뜬다', async () => {
    setLocation('/teams/t-1');
    stubApiError('ACTIVITY_PROFILE_REQUIRED', { missing: ['interestSport'] });
    render(<ActivityProfileRequiredModal />);

    await act(async () => {
      await expect(v1Post('/chat/rooms/resolve', {}, { automatic: true })).rejects.toMatchObject({ code: 'ACTIVITY_PROFILE_REQUIRED' });
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    // 안내 창이 없어도 제품 상태이지 클라이언트 오류가 아니다.
    expect(reportClientError).not.toHaveBeenCalled();

    await act(async () => {
      await expect(v1Post('/chat/rooms/resolve', {})).rejects.toThrow();
    });
    expect(await screen.findByText('1가지가 더 필요해요')).toBeInTheDocument();
  });
});
