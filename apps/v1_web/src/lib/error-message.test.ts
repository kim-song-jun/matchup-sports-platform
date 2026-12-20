import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  V1ApiError,
  V1_OFFLINE_WRITE_MESSAGE,
  isV1NetworkError,
  retryTransientFailure,
  v1Get,
  v1MultipartPost,
  v1Post,
} from './api-client';
import * as clientErrorReporter from './client-error-reporter';
import {
  extractErrorCode,
  extractErrorMessage,
  extractErrorMessageUnlessGated,
  extractOperatorErrorMessage,
  extractOperatorErrorMessageUnlessGated,
} from './error-message';

// W4-V7: 배포 교체 중 502(본문 HTML)가 오면 해체 화면에 영어 "Request failed" 가 그대로 떴다.
describe('extractErrorMessage — 서버가 메시지를 주지 않은 실패만 해요체 fallback', () => {
  const FALLBACK = '팀을 해체하지 못했어요. 잠시 후 다시 시도해 주세요.';
  type FakeResponse = { ok: boolean; status: number; statusText?: string; json: () => Promise<unknown> };

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function stubFetch(response: FakeResponse) {
    const report = vi.spyOn(clientErrorReporter, 'reportClientError').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));
    return report;
  }
  const rejection = (promise: Promise<unknown>) => promise.then(() => { throw new Error('실패해야 한다'); }, (error: unknown) => error);
  const htmlBody = async () => { throw new SyntaxError('Unexpected token <'); };
  const envelope = (statusCode: number, message?: unknown) => async () => ({
    status: 'error', statusCode, code: 'SOME_CODE', timestamp: '2026-10-01T00:00:00.000Z', ...(message === undefined ? {} : { message }),
  });

  it('본문 없는 502 는 fallback 을 보여 주고, 로그에는 진단용 자리표시를 그대로 남긴다', async () => {
    const report = stubFetch({ ok: false, status: 502, statusText: '', json: htmlBody });
    const error = await rejection(v1Post('/teams/team-1/dissolve', {}));

    expect(extractErrorMessage(error, FALLBACK)).toBe(FALLBACK);
    expect(report).toHaveBeenCalledWith(expect.objectContaining({ message: 'Request failed' }));
  });

  it('HTTP 상태 문구(Bad Gateway)나 message 없는 에러 봉투도 서버 메시지가 아니다', async () => {
    stubFetch({ ok: false, status: 502, statusText: 'Bad Gateway', json: htmlBody });
    expect(extractErrorMessage(await rejection(v1Post('/teams/team-1/dissolve', {})), FALLBACK)).toBe(FALLBACK);

    stubFetch({ ok: false, status: 500, json: envelope(500) });
    expect(extractErrorMessage(await rejection(v1Post('/teams/team-1/dissolve', {})), FALLBACK)).toBe(FALLBACK);
  });

  it('업로드도 에러 봉투가 아닌 실패면 fallback 이다', async () => {
    stubFetch({ ok: false, status: 502, statusText: 'Bad Gateway', json: htmlBody });
    expect(extractErrorMessage(await rejection(v1MultipartPost('/uploads', new FormData())), FALLBACK)).toBe(FALLBACK);
  });

  it('응답이 아예 없으면(fetch reject) "Failed to fetch" 대신 fallback 이고, 원래 오류는 cause 로 남는다', async () => {
    const offline = new TypeError('Failed to fetch');
    vi.spyOn(clientErrorReporter, 'reportClientError').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(offline));

    const error = await rejection(v1Post('/teams/team-1/dissolve', {}));
    expect(error).toBeInstanceOf(V1ApiError);
    expect(error).toMatchObject({ statusCode: 0, code: 'NETWORK_ERROR', cause: offline });
    expect(extractErrorMessage(error, FALLBACK)).toBe(FALLBACK);
    expect(extractErrorMessage(await rejection(v1MultipartPost('/uploads', new FormData())), FALLBACK)).toBe(FALLBACK);
  });

  // W6-V1: 오프라인 쓰기는 기다리지 않고 바로 실패한다 — 그 실패가 이유와 할 일을 말해야 한다.
  it('브라우저가 오프라인이면 응답 없는 쓰기 실패는 연결 문구를 보여 주고, 네트워크 실패 분류는 그대로다', async () => {
    const offline = new TypeError('Failed to fetch');
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(offline));

    const error = await rejection(v1Post('/teams/team-1/dissolve', {}));
    expect(extractErrorMessage(error, FALLBACK)).toBe(V1_OFFLINE_WRITE_MESSAGE);
    expect(error).toMatchObject({ statusCode: 0, code: 'NETWORK_ERROR', cause: offline });
    expect(isV1NetworkError(error)).toBe(true);
    expect(retryTransientFailure(0, error)).toBe(true);
    expect(extractErrorMessage(await rejection(v1MultipartPost('/uploads', new FormData())), FALLBACK)).toBe(V1_OFFLINE_WRITE_MESSAGE);
  });

  it('대조군 — 오프라인이어도 조회 실패, 응답이 온 실패(본문 없는 502·서버 메시지)는 종전대로다', async () => {
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    expect(extractErrorMessage(await rejection(v1Get('/teams/team-1')), FALLBACK)).toBe(FALLBACK);

    stubFetch({ ok: false, status: 502, statusText: 'Bad Gateway', json: htmlBody });
    expect(extractErrorMessage(await rejection(v1Post('/teams/team-1/dissolve', {})), FALLBACK)).toBe(FALLBACK);

    stubFetch({ ok: false, status: 403, json: envelope(403, '팀장만 팀을 해체하거나 복구할 수 있어요.') });
    expect(extractErrorMessage(await rejection(v1Post('/teams/team-1/dissolve', {})), FALLBACK)).toBe('팀장만 팀을 해체하거나 복구할 수 있어요.');
  });

  it('대조군 — 요청 취소(AbortError·취소된 signal)는 감싸지 않고 그대로 던진다', async () => {
    const abort = new DOMException('The operation was aborted.', 'AbortError');
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(abort));
    expect(await rejection(v1Post('/teams/team-1/dissolve', {}))).toBe(abort);
    expect(await rejection(v1MultipartPost('/uploads', new FormData()))).toBe(abort);

    const controller = new AbortController();
    const reason = new Error('명령 응답 제한 시간 초과');
    controller.abort(reason);
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(reason));
    expect(await rejection(v1Post('/games/g-1/commands/end', {}, { signal: controller.signal }))).toBe(reason);
  });

  it('대조군 — 서버가 준 메시지(문장·검증 메시지 배열)는 종전대로 그대로 보여 준다', async () => {
    stubFetch({ ok: false, status: 403, json: envelope(403, '팀장만 팀을 해체하거나 복구할 수 있어요.') });
    expect(extractErrorMessage(await rejection(v1Post('/teams/team-1/dissolve', {})), FALLBACK)).toBe('팀장만 팀을 해체하거나 복구할 수 있어요.');

    stubFetch({ ok: false, status: 400, json: envelope(400, ['이름을 입력해 주세요', '사유를 입력해 주세요']) });
    expect(extractErrorMessage(await rejection(v1Post('/teams/team-1/dissolve', {})), FALLBACK)).toBe('이름을 입력해 주세요, 사유를 입력해 주세요');

    stubFetch({ ok: false, status: 413, json: envelope(413, '파일이 너무 커요.') });
    expect(extractErrorMessage(await rejection(v1MultipartPost('/uploads', new FormData())), FALLBACK)).toBe('파일이 너무 커요.');
  });

  it('대조군 — API 밖에서 던진 일반 Error 의 문장은 종전대로 보여 준다', () => {
    expect(extractErrorMessage(new Error('사진은 10MB 이하만 올릴 수 있어요.'), FALLBACK)).toBe('사진은 10MB 이하만 올릴 수 있어요.');
  });
});

// 서버가 영어로 돌려준 문장(어느 상태 번호든)은 사용자에게 보일 뜻이 없다 — 코드별 공통 문구, 없으면 화면 fallback.
describe('extractErrorMessage — 서버의 영어 문장은 화면에 그대로 나오지 않는다', () => {
  const FALLBACK = '초대 링크를 만들지 못했어요. 잠시 후 다시 시도해 주세요.';
  const envelope = (statusCode: number, code: string, message: unknown) => async () => ({
    status: 'error', statusCode, code, message, timestamp: '2026-11-30T00:00:00.000Z',
  });
  const rejection = (promise: Promise<unknown>) => promise.then(() => { throw new Error('실패해야 한다'); }, (error: unknown) => error);

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function failWith(status: number, code: string, message: unknown) {
    const report = vi.spyOn(clientErrorReporter, 'reportClientError').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status, json: envelope(status, code, message) }));
    const error = await rejection(v1Post('/teams/team-1/invite-link', {}));
    return { error, report };
  }

  it('500 "Internal server error" 는 fallback 을 보여 주고, 로그에는 원문을 그대로 남긴다', async () => {
    const { error, report } = await failWith(500, 'INTERNAL_ERROR', 'Internal server error');
    expect(extractErrorMessage(error, FALLBACK)).toBe(FALLBACK);
    expect(report).toHaveBeenCalledWith(expect.objectContaining({ message: 'Internal server error', level: 'error' }));
  });

  it('코드 없이 던져 INTERNAL_ERROR 로 분류된 영어 4xx(검증 메시지 배열 포함)도 fallback 이다', async () => {
    expect(extractErrorMessage((await failWith(404, 'INTERNAL_ERROR', 'Notice not found')).error, FALLBACK)).toBe(FALLBACK);
    expect(extractErrorMessage((await failWith(400, 'INTERNAL_ERROR', ['teamId must be a UUID', 'name must be a string'])).error, FALLBACK)).toBe(FALLBACK);
  });

  it('도메인 코드가 있어도 5xx 영어 문구는 사용자에게 보일 뜻이 없다', async () => {
    expect(extractErrorMessage((await failWith(503, 'KAKAO_UNAVAILABLE', 'Kakao is temporarily unavailable')).error, FALLBACK)).toBe(FALLBACK);
  });

  it('대조군 — 한국어로 쓴 안내는 5xx·INTERNAL_ERROR 여도 그대로 보여 준다', async () => {
    expect(extractErrorMessage((await failWith(500, 'INTERNAL_ERROR', '파일 저장에 실패했어요. 다시 시도해주세요.')).error, FALLBACK)).toBe('파일 저장에 실패했어요. 다시 시도해주세요.');
    expect(extractErrorMessage((await failWith(503, 'PRISMA_AVAILABILITY', '요청이 몰려 잠시 처리할 수 없어요. 잠깐 뒤에 다시 시도해 주세요.')).error, FALLBACK)).toBe('요청이 몰려 잠시 처리할 수 없어요. 잠깐 뒤에 다시 시도해 주세요.');
    expect(extractErrorMessage((await failWith(404, 'INTERNAL_ERROR', '공지를 찾을 수 없어요.')).error, FALLBACK)).toBe('공지를 찾을 수 없어요.');
  });

  it('대조군 — 도메인 코드가 있는 4xx 의 한국어 문구는 서버가 준 그대로 보여 준다', async () => {
    expect(extractErrorMessage((await failWith(403, 'PERMISSION_DENIED', '팀장만 할 수 있어요.')).error, FALLBACK)).toBe('팀장만 할 수 있어요.');
  });

  it('영어 4xx 는 코드별 공통 문구로 바뀌고, 로그에는 영어 원문이 그대로 남는다', async () => {
    const { error, report } = await failWith(409, 'ALREADY_PROCESSED', 'Only requested team match applications can be withdrawn');
    expect(extractErrorMessage(error, FALLBACK)).toBe('이미 처리된 요청이에요. 새로고침해서 확인해 주세요.');
    expect(report).toHaveBeenCalledWith(expect.objectContaining({ message: 'Only requested team match applications can be withdrawn' }));

    expect(extractErrorMessage((await failWith(404, 'NOT_FOUND_OR_ARCHIVED', 'Team match was not found')).error, FALLBACK)).toBe('이미 삭제됐거나 볼 수 없는 항목이에요.');
    expect(extractErrorMessage((await failWith(404, 'NOT_FOUND', 'Invitation was not found')).error, FALLBACK)).toBe('찾을 수 없는 항목이에요. 삭제됐을 수 있어요.');
    expect(extractErrorMessage((await failWith(403, 'PERMISSION_DENIED', 'Only team owners or managers can manage team matches')).error, FALLBACK)).toBe('이 작업을 할 권한이 없어요.');
    expect(extractErrorMessage((await failWith(409, 'VERSION_CONFLICT', 'Team match version is stale')).error, FALLBACK)).toBe('다른 곳에서 먼저 바뀐 내용이에요. 새로고침한 뒤 다시 시도해 주세요.');
  });

  it('표에 없는 코드의 영어 4xx 는 영어 대신 화면 fallback 이다', async () => {
    expect(extractErrorMessage((await failWith(409, 'TEAM_NAME_TAKEN', 'Team name is already taken')).error, FALLBACK)).toBe(FALLBACK);
  });

  it('영어 문장에 코드 문구 표가 한국어 서버 문장을 덮어쓰지는 않는다', async () => {
    expect(extractErrorMessage((await failWith(409, 'ALREADY_PROCESSED', '이미 처리된 가입 신청이에요. 팀장이 먼저 승인하거나 거절했을 수 있어요.')).error, FALLBACK))
      .toBe('이미 처리된 가입 신청이에요. 팀장이 먼저 승인하거나 거절했을 수 있어요.');
  });

  it('Axios 형태 응답도 영어 문장이면 코드 문구, 한국어면 그대로 보여 준다', () => {
    const axiosLike = (message: string) => ({ response: { data: { code: 'NOT_FOUND_OR_ARCHIVED', message } } });
    expect(extractErrorMessage(axiosLike('Match was not found'), FALLBACK)).toBe('이미 삭제됐거나 볼 수 없는 항목이에요.');
    expect(extractErrorMessage(axiosLike('매치를 찾을 수 없어요.'), FALLBACK)).toBe('매치를 찾을 수 없어요.');
    expect(extractErrorMessage({ response: { data: { message: 'Not found' } } }, FALLBACK)).toBe(FALLBACK);
  });

  it('INTERNAL_ERROR 와 코드 없는 영어 오류는 표를 거치지 않고 fallback 이다', () => {
    const apiError = (code: string) => new V1ApiError({ status: 'error', statusCode: 500, code, message: 'Internal server error', timestamp: '2026-12-21T00:00:00.000Z' });
    expect(extractErrorMessage(apiError('INTERNAL_ERROR'), FALLBACK)).toBe(FALLBACK);
    expect(extractErrorMessage(apiError('constructor'), FALLBACK)).toBe(FALLBACK);
  });
});

// 운영자 화면은 거절 사유를 읽어야 하는데 어드민·콘솔 쪽 서버 문장은 아직 영어일 수 있다 — 4xx 문장은 그대로, 5xx·INTERNAL_ERROR 영어 기본 문구만 가린다.
describe('extractOperatorErrorMessage — 운영자 화면은 4xx 서버 문장을 언어와 무관하게 보여 준다', () => {
  const FALLBACK = '처리하지 못했어요. 잠시 후 다시 시도해 주세요.';
  const apiError = (statusCode: number, code: string, message: string) =>
    new V1ApiError({ status: 'error', statusCode, code, message, timestamp: '2026-12-21T00:00:00.000Z' });

  it('영어 4xx 사유는 그대로 보이고, 같은 오류가 일반 화면에서는 코드 문구로 바뀐다', () => {
    const error = apiError(409, 'ALREADY_PROCESSED', 'Cannot demote the last active owner');
    expect(extractOperatorErrorMessage(error, FALLBACK)).toBe('Cannot demote the last active owner');
    expect(extractErrorMessage(error, FALLBACK)).toBe('이미 처리된 요청이에요. 새로고침해서 확인해 주세요.');
  });

  it('코드 문구 표에 없는 영어 4xx 도 운영자에게는 사유로 보인다', () => {
    const error = apiError(400, 'SELF_LOCKOUT', 'You cannot suspend your own account');
    expect(extractOperatorErrorMessage(error, FALLBACK)).toBe('You cannot suspend your own account');
    expect(extractErrorMessage(error, FALLBACK)).toBe(FALLBACK);
  });

  it('5xx·INTERNAL_ERROR 의 영어 기본 문구는 운영자 화면에서도 가려 fallback 이다 (코드 문구 표도 쓰지 않는다)', () => {
    expect(extractOperatorErrorMessage(apiError(500, 'INTERNAL_ERROR', 'Internal server error'), FALLBACK)).toBe(FALLBACK);
    expect(extractOperatorErrorMessage(apiError(404, 'INTERNAL_ERROR', 'Notice not found'), FALLBACK)).toBe(FALLBACK);
    expect(extractOperatorErrorMessage(apiError(503, 'KAKAO_UNAVAILABLE', 'Kakao is temporarily unavailable'), FALLBACK)).toBe(FALLBACK);
  });

  it('한국어 서버 문장은 상태 번호와 상관없이 두 화면 모두 그대로 보인다', () => {
    const error = apiError(500, 'INTERNAL_ERROR', '파일 저장에 실패했어요. 다시 시도해주세요.');
    expect(extractOperatorErrorMessage(error, FALLBACK)).toBe('파일 저장에 실패했어요. 다시 시도해주세요.');
    expect(extractErrorMessage(error, FALLBACK)).toBe('파일 저장에 실패했어요. 다시 시도해주세요.');
  });

  it('Axios 형태 응답과 일반 Error 의 영어 문장도 운영자 화면에는 그대로 보인다', () => {
    expect(extractOperatorErrorMessage({ response: { data: { message: 'Staff scope is not active' } } }, FALLBACK)).toBe('Staff scope is not active');
    expect(extractOperatorErrorMessage(new Error('Network down'), FALLBACK)).toBe('Network down');
    expect(extractOperatorErrorMessage(null, FALLBACK)).toBe(FALLBACK);
  });

  it('UnlessGated 판은 안내 창이 따로 뜨는 게이트 오류면 null, 아니면 운영자 문장이다', () => {
    expect(extractOperatorErrorMessageUnlessGated(apiError(409, 'TEAM_FROZEN', 'Team is frozen'), FALLBACK)).toBe('Team is frozen');
    expect(extractOperatorErrorMessageUnlessGated(apiError(403, 'ACTIVITY_PROFILE_REQUIRED', 'Activity profile required'), FALLBACK)).toBeNull();
  });
});

describe('extractErrorCode', () => {
  it('V1ApiError 처럼 최상위 code 만 있는 에러는 그 값을 돌려준다', () => {
    expect(extractErrorCode({ code: 'VERIFICATION_RESEND_COOLDOWN' })).toBe(
      'VERIFICATION_RESEND_COOLDOWN',
    );
  });

  it('Axios 에러는 최상위 code(ERR_BAD_REQUEST) 가 아니라 응답 본문의 도메인 코드를 돌려준다', () => {
    // 순서를 뒤집으면 쿨다운을 오류로 오판해 빨간 배너가 뜬다 — 그 회귀를 여기서 고정한다.
    const axiosLike = {
      code: 'ERR_BAD_REQUEST',
      response: { data: { code: 'VERIFICATION_RESEND_COOLDOWN' } },
    };
    expect(extractErrorCode(axiosLike)).toBe('VERIFICATION_RESEND_COOLDOWN');
  });

  it('응답 본문에 코드가 없으면 최상위 code 로 폴백한다', () => {
    expect(extractErrorCode({ code: 'ECONNABORTED', response: { data: {} } })).toBe('ECONNABORTED');
  });

  it('코드를 찾을 수 없으면 null 이다 (호출부는 기본 오류 처리로 간다)', () => {
    expect(extractErrorCode(new Error('boom'))).toBeNull();
    expect(extractErrorCode(null)).toBeNull();
    expect(extractErrorCode('문자열 에러')).toBeNull();
  });
});

describe('extractErrorMessageUnlessGated — 안내 창이 따로 뜨는 게이트 오류는 화면 안에 다시 그리지 않는다', () => {
  const FALLBACK = '저장하지 못했어요. 잠시 후 다시 시도해 주세요.';
  const apiError = (statusCode: number, code: string, message: string) =>
    new V1ApiError({ status: 'error', statusCode, code, message, timestamp: '2026-11-30T00:00:00.000Z' });

  it('활동 정보·휴대폰 인증 게이트 403 은 null 이라 호출부가 배너·토스트를 그리지 않는다', () => {
    expect(extractErrorMessageUnlessGated(apiError(403, 'ACTIVITY_PROFILE_REQUIRED', '활동하려면 정보를 먼저 입력해 주세요.'), FALLBACK)).toBeNull();
    expect(extractErrorMessageUnlessGated(apiError(403, 'PHONE_VERIFICATION_REQUIRED', '휴대폰 본인인증을 완료해야 이용할 수 있어요.'), FALLBACK)).toBeNull();
  });

  it('게이트가 아닌 4xx 는 서버가 준 한국어 안내를 그대로 돌려준다', () => {
    expect(extractErrorMessageUnlessGated(apiError(403, 'PERMISSION_DENIED', '팀장만 할 수 있어요.'), FALLBACK)).toBe('팀장만 할 수 있어요.');
  });

  it('서버 오류·응답 없는 실패도 extractErrorMessage 와 같은 문구를 돌려준다', () => {
    const noBody = new V1ApiError({ status: 'error', statusCode: 502, code: 'NETWORK_OR_PARSE_ERROR', message: 'Bad Gateway', timestamp: '2026-11-30T00:00:00.000Z' }, { displayableMessage: false });
    expect(extractErrorMessageUnlessGated(noBody, FALLBACK)).toBe(FALLBACK);
    expect(extractErrorMessageUnlessGated(new Error('boom'), FALLBACK)).toBe(extractErrorMessage(new Error('boom'), FALLBACK));
  });
});
