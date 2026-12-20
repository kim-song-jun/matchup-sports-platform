import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as clientErrorReporter from '@/lib/client-error-reporter';
import { useV1ChatRooms } from './use-v1-api';

function stubUnauthenticatedFetch() {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({
      ok: false,
      status: 401,
      json: async () => ({
        status: 'error',
        statusCode: 401,
        code: 'UNAUTHENTICATED',
        message: 'V1 authentication is required',
        timestamp: new Date().toISOString(),
      }),
    }),
  );
}

function renderChatRooms(expectUnauthenticated: boolean) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return renderHook(() => useV1ChatRooms({ expectUnauthenticated }), { wrapper });
}

describe('useV1ChatRooms — 로그인 확인 전 먼저 부른 조회의 401', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('expectUnauthenticated 면 만료 쿠키의 401 을 오류로 보고하지 않는다', async () => {
    const report = vi.spyOn(clientErrorReporter, 'reportClientError').mockImplementation(() => {});
    stubUnauthenticatedFetch();

    const { result } = renderChatRooms(true);

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(report).not.toHaveBeenCalled();
  });

  it('대조군 — 로그인을 확인한 뒤의 401 은 그대로 보고한다', async () => {
    const report = vi.spyOn(clientErrorReporter, 'reportClientError').mockImplementation(() => {});
    stubUnauthenticatedFetch();

    const { result } = renderChatRooms(false);

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(report).toHaveBeenCalledWith(expect.objectContaining({ context: expect.objectContaining({ path: '/chat/rooms', code: 'UNAUTHENTICATED' }) }));
  });
});
