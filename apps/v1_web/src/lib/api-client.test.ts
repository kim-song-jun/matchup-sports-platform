import { afterEach, describe, expect, it, vi } from 'vitest';
import { getV1ApiBaseUrl, getV1DevAuthHeaders, retryTransientFailure, v1Delete, v1Get } from './api-client';
import { V1_USER_EMAIL_KEY, V1_USER_ID_KEY } from './session-storage';
import * as clientErrorReporter from './client-error-reporter';

afterEach(() => {
  window.localStorage.clear();
  vi.unstubAllEnvs();
});

describe('getV1ApiBaseUrl', () => {
  it('uses the root-mounted backend API by default', () => {
    vi.stubEnv('NEXT_PUBLIC_API_URL', '');

    expect(getV1ApiBaseUrl()).toBe('/api/v1');
  });
});

describe('getV1DevAuthHeaders', () => {
  it('never forwards local identity values in production', () => {
    vi.stubEnv('NODE_ENV', 'production');
    window.localStorage.setItem(V1_USER_ID_KEY, 'admin-user');
    window.localStorage.setItem(V1_USER_EMAIL_KEY, 'admin@example.com');

    const headers = getV1DevAuthHeaders() as Record<string, string>;

    expect(headers['x-v1-user-id']).toBeUndefined();
    expect(headers['x-v1-user-email']).toBeUndefined();
    expect(headers['x-v1-search-session-id']).toBeTruthy();
  });
});

describe('v1Api error reporting', () => {
  it('does not report the expected unauthenticated guest /auth/me probe', async () => {
    const reportSpy = vi.spyOn(clientErrorReporter, 'reportClientError').mockImplementation(() => {});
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

    await expect(v1Get('/auth/me')).rejects.toThrow('V1 authentication is required');

    expect(reportSpy).not.toHaveBeenCalled();
  });

  it('still reports a real unauthenticated API failure outside the auth probe', async () => {
    const reportSpy = vi.spyOn(clientErrorReporter, 'reportClientError').mockImplementation(() => {});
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

    await expect(v1Get('/tournaments/public-1')).rejects.toThrow('V1 authentication is required');

    expect(reportSpy).toHaveBeenCalledWith(expect.objectContaining({ level: 'warn' }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each([
    ['PHONE_CONFLICT', null],
    ['SOCIAL_LINK_CONTACT_CONFLICT', { next: 'sign_in_then_link', provider: 'kakao' }],
  ])('does not report the account-exists guidance %s', async (code, details) => {
    const reportSpy = vi.spyOn(clientErrorReporter, 'reportClientError').mockImplementation(() => {});
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 409,
        json: async () => ({ status: 'error', statusCode: 409, code, message: '이미 팀밋 계정이 있어요.', details, timestamp: new Date().toISOString() }),
      }),
    );

    await expect(v1Get('/verification/phone/request')).rejects.toThrow('이미 팀밋 계정이 있어요.');

    expect(reportSpy).not.toHaveBeenCalled();
  });

  async function failWith(statusCode: number, code: string) {
    const reportSpy = vi.spyOn(clientErrorReporter, 'reportClientError').mockImplementation(() => {});
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: statusCode,
        json: async () => ({ status: 'error', statusCode, code, message: 'Designed state.', timestamp: new Date().toISOString() }),
      }),
    );
    await expect(v1Get('/auth/recovery/email/reset-password')).rejects.toThrow('Designed state.');
    return reportSpy;
  }

  it('does not report a code the calling screen declares it explains, but still reports any other code on that call', async () => {
    const reportSpy = vi.spyOn(clientErrorReporter, 'reportClientError').mockImplementation(() => {});
    const respond = (code: string) => vi.fn().mockResolvedValue({
      ok: false,
      status: 404,
      json: async () => ({ status: 'error', statusCode: 404, code, message: 'Not public.', timestamp: new Date().toISOString() }),
    });
    vi.stubGlobal('fetch', respond('TOURNAMENT_NOT_FOUND'));
    await expect(v1Get('/tournaments/t-1', undefined, { expectedErrorCodes: ['TOURNAMENT_NOT_FOUND'] })).rejects.toThrow('Not public.');
    expect(reportSpy).not.toHaveBeenCalled();

    vi.stubGlobal('fetch', respond('ROUTE_NOT_FOUND'));
    await expect(v1Get('/tournaments/t-1', undefined, { expectedErrorCodes: ['TOURNAMENT_NOT_FOUND'] })).rejects.toThrow('Not public.');
    expect(reportSpy).toHaveBeenCalledWith(expect.objectContaining({ context: expect.objectContaining({ code: 'ROUTE_NOT_FOUND' }) }));
  });

  it.each([
    [403, 'ACCOUNT_WITHDRAWAL_PENDING'],
    [400, 'PASSWORD_TOO_COMMON'],
    [429, 'SMS_DAILY_LIMIT_EXCEEDED'],
    [429, 'VERIFICATION_SEND_QUOTA_EXCEEDED'],
    [429, 'TEAM_CONTACT_DAILY_LIMIT_EXCEEDED'],
    [400, 'STEP_UP_CODE_INVALID'],
    [410, 'STEP_UP_EXPIRED'],
    [429, 'STEP_UP_TOO_MANY_ATTEMPTS'],
    [429, 'STEP_UP_RESEND_COOLDOWN'],
    [429, 'STEP_UP_SEND_LIMIT'],
  ])('does not report the designed state %i %s', async (statusCode, code) => {
    expect(await failWith(statusCode, code)).not.toHaveBeenCalled();
  });

  // The same status with another code is a real failure and must keep reaching the error viewer.
  it.each([
    [403, 'PERMISSION_DENIED'],
    [400, 'VALIDATION_ERROR'],
    [429, 'TOO_MANY_REQUESTS'],
    [410, 'GONE'],
  ])('still reports %i %s', async (statusCode, code) => {
    expect(await failWith(statusCode, code)).toHaveBeenCalledWith(expect.objectContaining({ level: 'warn' }));
  });

  // A designed code under another status is a different failure, so the match needs both.
  it('still reports a designed code that arrives with another status', async () => {
    expect(await failWith(400, 'STEP_UP_SEND_LIMIT')).toHaveBeenCalledWith(
      expect.objectContaining({ context: expect.objectContaining({ statusCode: 400, code: 'STEP_UP_SEND_LIMIT' }) }),
    );
  });

  // Missing mail delivery is a server misconfiguration, not guidance the screen can resolve.
  it('still reports STEP_UP_UNAVAILABLE as an error', async () => {
    expect(await failWith(503, 'STEP_UP_UNAVAILABLE')).toHaveBeenCalledWith(
      expect.objectContaining({ level: 'error', context: expect.objectContaining({ code: 'STEP_UP_UNAVAILABLE' }) }),
    );
  });

  it('reports API errors to the client-error reporter before rethrowing', async () => {
    const reportSpy = vi.spyOn(clientErrorReporter, 'reportClientError').mockImplementation(() => {});
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 409,
        json: async () => ({
          status: 'error',
          statusCode: 409,
          code: 'ALREADY_JOINED',
          message: '이미 참가했어요.',
          requestId: 'req-abc',
          timestamp: new Date().toISOString(),
        }),
      }),
    );

    await expect(v1Get('/matches/1')).rejects.toThrow('이미 참가했어요.');

    expect(reportSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        message: '이미 참가했어요.',
        level: 'warn',
        context: expect.objectContaining({ statusCode: 409, code: 'ALREADY_JOINED', requestId: 'req-abc' }),
      }),
    );
  });

  it('strips the query string from the reported path so PII in query params is never sent to the log endpoint', async () => {
    const reportSpy = vi.spyOn(clientErrorReporter, 'reportClientError').mockImplementation(() => {});
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 409,
        json: async () => ({
          status: 'error',
          statusCode: 409,
          code: 'EMAIL_TAKEN',
          message: '이미 사용중인 이메일이에요.',
          timestamp: new Date().toISOString(),
        }),
      }),
    );

    await expect(v1Get('/auth/check-email', { email: 'x@example.com' })).rejects.toThrow();

    expect(reportSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        context: expect.objectContaining({ path: '/auth/check-email' }),
      }),
    );
    const [[reportedPayload]] = reportSpy.mock.calls;
    const reportedContext = reportedPayload.context as Record<string, unknown>;
    expect(String(reportedContext.path)).toBe('/auth/check-email');
    expect(String(reportedContext.path)).not.toContain('?');
    expect(String(reportedContext.path)).not.toContain('x@example.com');
  });

  it('reports 5xx as level "error"', async () => {
    const reportSpy = vi.spyOn(clientErrorReporter, 'reportClientError').mockImplementation(() => {});
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
        json: async () => ({
          status: 'error',
          statusCode: 500,
          code: 'INTERNAL_ERROR',
          message: '서버 오류가 발생했어요.',
          timestamp: new Date().toISOString(),
        }),
      }),
    );

    await expect(v1Get('/matches/1')).rejects.toThrow();

    expect(reportSpy).toHaveBeenCalledWith(expect.objectContaining({ level: 'error' }));
  });

  it('resolves without throwing on a 204 No Content response with an empty body', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 204,
        json: async () => {
          throw new SyntaxError('Unexpected end of JSON input');
        },
      }),
    );

    await expect(v1Delete('/notifications/push-unsubscribe', { endpoint: 'https://fcm.googleapis.com/fcm/send/abc' })).resolves.toBeUndefined();
  });

  // v1Delete 의 2번째 인자는 fetch 의 init 이 아니라 body 다. 이 구분을 놓쳐서
  // { body: JSON.stringify(payload) } 를 넘긴 호출부가 있었고, 값이 한 겹 더 감싸진 채
  // 전송돼 어드민 사용자 삭제가 프로덕션에서 계속 400 을 받았다(2026-08-03, 두 번 다 실패).
  // 타입이 unknown 이라 컴파일러가 잡아 주지 못하므로 전송되는 바이트로 못박아 둔다.
  it('두 번째 인자를 그대로 JSON body 로 보낸다 — 한 겹 더 감싸지 않는다', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ status: 'success', data: { ok: true } }),
    });
    vi.stubGlobal('fetch', fetchMock);

    await v1Delete('/admin/users/user-1', { reason: '이용약관 위반' });

    const sent = fetchMock.mock.calls[0][1];
    expect(sent.method).toBe('DELETE');
    expect(JSON.parse(sent.body as string)).toEqual({ reason: '이용약관 위반' });
    // 회귀 형태를 직접 배제한다 — 감싸졌다면 최상위 키가 body 하나뿐이었을 것이다.
    expect(Object.keys(JSON.parse(sent.body as string))).not.toContain('body');
  });
});

// 응답이 아예 없는 실패는 V1ApiError(NETWORK_ERROR)로 바뀌었다 — 예전처럼 "서버가 밀린 일시 실패"로 재시도돼야 한다.
describe('retryTransientFailure — 응답 없는 실패', () => {
  afterEach(() => vi.unstubAllGlobals());

  async function failureOf(fetchMock: ReturnType<typeof vi.fn>) {
    vi.stubGlobal('fetch', fetchMock);
    return v1Get('/teams').then(() => { throw new Error('실패해야 한다'); }, (error: unknown) => error);
  }

  it('fetch 가 reject 하면 두 번까지 다시 시도한다', async () => {
    const error = await failureOf(vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    expect(retryTransientFailure(0, error)).toBe(true);
    expect(retryTransientFailure(2, error)).toBe(false);
  });

  it('대조군 — 서버가 답한 4xx 는 다시 시도하지 않는다', async () => {
    vi.spyOn(clientErrorReporter, 'reportClientError').mockImplementation(() => {});
    const error = await failureOf(vi.fn().mockResolvedValue({
      ok: false,
      status: 404,
      json: async () => ({ status: 'error', statusCode: 404, code: 'NOT_FOUND', message: '팀을 찾을 수 없어요.', timestamp: '' }),
    }));
    expect(retryTransientFailure(0, error)).toBe(false);
  });
});
