import type { ApiEnvelope, ApiErrorBody } from '@/types/api';
import { getStoredV1Session } from './session-storage';
import { randomUuid } from './uuid';
import { reportClientError } from './client-error-reporter';
import { ACCOUNT_WITHDRAWAL_PENDING_CODE, PHONE_CONFLICT_CODE, SIGN_IN_THEN_LINK_NEXT, SMS_DAILY_LIMIT_EXCEEDED_CODE } from './auth-error-codes';
import { COMMON_PASSWORD_ERROR_CODE } from './account-password-rules';
import {
  PHONE_VERIFICATION_REQUIRED_CODE,
  notifyPhoneVerificationRequired,
} from './phone-verification-required';
import {
  ACTIVITY_PROFILE_REQUIRED_CODE,
  notifyActivityProfileRequired,
  parseActivityMissing,
} from './activity-profile-required';

type QueryValue = string | number | boolean | null | undefined;
type QueryParams = Record<string, QueryValue>;

/** `fetch` 설정에 요청의 의도 하나를 더한 모양. `automatic` 은 서버로 보내지 않는다. */
export type V1RequestInit = RequestInit & {
  /**
   * 사용자가 누르지 않고 화면이 알아서 보내는 요청(진입 시 채팅방 준비·읽음 처리 등)이다.
   * 휴대폰 인증·활동 정보 때문에 막혀도 전역 안내 창을 띄우지 않고 오류만 호출한 쪽에 던진다.
   * 안내 창은 사용자가 직접 한 동작이 막혔을 때만 뜬다.
   */
  automatic?: boolean;
  /** Error codes the calling screen explains itself (a product state, not a client error): not sent to the error log. */
  expectedErrorCodes?: readonly string[];
};

// 사용자에게 보이게 쓴 서버 문장은 한국어다. 5xx 이거나 서버가 분류하지 못한 오류(INTERNAL_ERROR)인데 한글이 없으면 영어 기본 문구·개발자용 문구라서, 내용과 상관없이 화면에 보이지 않는다.
function isServerDefaultMessage(body: ApiErrorBody, message: string): boolean {
  return (body.statusCode >= 500 || body.code === 'INTERNAL_ERROR') && !/[가-힣]/.test(message);
}

export class V1ApiError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details: unknown;
  /** 서버가 준 문장인가 — 아니면 `message` 는 로그용 자리표시(`Request failed`·statusText)이거나 서버의 영어 기본 문구(`Internal server error`)라 화면은 해요체 fallback 을 쓴다. 4xx 의 영어 문장도 true 다 — 일반 화면에 보일지는 `extractErrorMessage` 가 한글 여부로, 운영자 화면은 `extractOperatorErrorMessage` 가 정한다. */
  readonly displayableMessage: boolean;

  constructor(body: ApiErrorBody, options: { displayableMessage?: boolean; cause?: unknown } = {}) {
    const message = toErrorMessage(body.message);
    super(message ?? 'Request failed', options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'V1ApiError';
    this.statusCode = body.statusCode;
    this.code = body.code;
    this.details = body.details;
    this.displayableMessage = options.displayableMessage ?? (message !== null && !isServerDefaultMessage(body, message));
  }
}

// 401(만료·미인증)과 5xx·네트워크 오류는 대응이 정반대다. 전자는 즉시 로그아웃 처리해야
// 하지만 후자는 서버가 잠시 밀린 것이라 재시도해야 한다. 이 구분을 각 화면이 따로 구현하다
// 놓치면, 세션이 멀쩡한데도 로그인이 풀린 것처럼 보인다.
export function isUnauthenticatedError(error: unknown): boolean {
  return error instanceof V1ApiError
    && (error.statusCode === 401 || error.code === 'UNAUTHENTICATED');
}

/** 응답을 하나도 받지 못한 실패(fetch reject). 서버가 처리했는지 알 수 없다 — 재시도·"저장 여부 불확실" 판정이 이 값을 본다. */
export const V1_NETWORK_ERROR_CODE = 'NETWORK_ERROR';

export function isV1NetworkError(error: unknown): boolean {
  return error instanceof V1ApiError && error.code === V1_NETWORK_ERROR_CODE;
}

/** 브라우저가 오프라인이라 쓰기 요청이 나가지 못했을 때 화면(V7 오류 자리)에 그대로 보이는 문구. */
export const V1_OFFLINE_WRITE_MESSAGE = '인터넷에 연결되지 않아 보내지 못했어요. 연결되면 다시 눌러 주세요.';

// 쓰기는 오프라인이면 기다리지 않고 바로 실패한다(lib/query-client.ts) — 그 실패에만 이유를 붙인다.
// navigator.onLine 이 true 인데 응답이 없는 실패(연결은 됐는데 인터넷이 안 됨)는 종전대로 화면별 fallback 이다.
function isOfflineWrite(init: RequestInit): boolean {
  const method = String(init.method ?? 'GET').toUpperCase();
  return method !== 'GET' && method !== 'HEAD' && typeof navigator !== 'undefined' && navigator.onLine === false;
}

/** fetch 가 reject 하면 V1ApiError(statusCode 0)로 바꾼다. 요청 취소는 오류가 아니라서 그대로 다시 던진다. */
async function fetchOrNetworkError(input: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(input, init);
  } catch (error) {
    const aborted = init.signal?.aborted === true
      || (typeof error === 'object' && error !== null && 'name' in error && error.name === 'AbortError');
    if (aborted) throw error;
    const offlineWrite = isOfflineWrite(init);
    throw new V1ApiError(
      {
        status: 'error',
        statusCode: 0,
        code: V1_NETWORK_ERROR_CODE,
        message: offlineWrite ? V1_OFFLINE_WRITE_MESSAGE : error instanceof Error ? error.message : String(error),
        timestamp: new Date().toISOString(),
      },
      { displayableMessage: offlineWrite, cause: error },
    );
  }
}

// React Query의 retry 옵션용. 서버가 잠시 밀린 경우(5xx·요청량 초과·네트워크 단절)만
// 두 번까지 다시 시도한다.
//
// 4xx는 같은 요청을 반복해도 답이 같으므로 재시도하지 않는다 — /auth/me만 해도 401(만료)
// 외에 403이 계정 정지·소셜 가입 미완·약관 재동의로 흔하게 나오는데, 이걸 재시도하면
// 사용자에게는 지수 백오프만큼 지연이 얹히고 서버에는 요청이 3배로 간다. rate limit을
// 고치려는 코드가 스스로 한도를 3배로 소모하는 셈이 된다.
function isExpectedGuestAuthProbe(path: string, init: RequestInit, error: V1ApiError): boolean {
  const method = String(init.method ?? 'GET').toUpperCase();
  return method === 'GET'
    && path.split('?')[0] === '/auth/me'
    && error.statusCode === 401
    && error.code === 'UNAUTHENTICATED';
}

/** 같은 요청을 다시 보내면 결과가 달라질 수 있는 실패인가(서버 지연·요청 시간 초과 408·요청량 초과·네트워크 단절). 4xx 응답은 아니다. */
export function isTransientFailure(error: unknown): boolean {
  if (!(error instanceof V1ApiError)) return true;
  return isV1NetworkError(error) || error.statusCode >= 500 || error.statusCode === 408 || error.statusCode === 429;
}

export function retryTransientFailure(failureCount: number, error: unknown): boolean {
  return failureCount < 2 && isTransientFailure(error);
}

function toErrorMessage(message: unknown): string | null {
  if (typeof message === 'string') return message || null;
  if (Array.isArray(message)) return message.join(', ') || null;
  if (message && typeof message === 'object' && 'message' in message) {
    return toErrorMessage((message as { message: unknown }).message);
  }
  return null;
}

function getDefaultBaseUrl() {
  return '/api/v1';
}

export function getV1ApiBaseUrl() {
  const configured = process.env.NEXT_PUBLIC_API_URL;
  if (!configured) return getDefaultBaseUrl();
  return configured.endsWith('/api/v1') ? configured : `${configured.replace(/\/$/, '')}/api/v1`;
}

export function getV1DevAuthHeaders(): HeadersInit {
  if (typeof window === 'undefined') return {};

  const searchSessionHeader = {
    'x-v1-search-session-id': getV1SearchSessionId(),
  };
  if (process.env.NODE_ENV === 'production') return searchSessionHeader;

  const { userId, userEmail } = getStoredV1Session();
  return {
    ...(userId ? { 'x-v1-user-id': userId } : {}),
    ...(userEmail ? { 'x-v1-user-email': userEmail } : {}),
    ...searchSessionHeader,
  };
}

// Responses a screen turns into guidance instead of an error: withdrawal-pending and common-password
// rejections, send caps, resend cooldowns, mistyped or expired step-up codes. They are matched on status
// and code together, so the same status with another code is still reported. STEP_UP_UNAVAILABLE (503) is
// deliberately absent: it means mail delivery is not configured, which the screen cannot resolve.
const DESIGNED_RESPONSES: ReadonlyArray<readonly [statusCode: number, code: string]> = [
  [403, ACCOUNT_WITHDRAWAL_PENDING_CODE],
  [400, COMMON_PASSWORD_ERROR_CODE],
  [429, SMS_DAILY_LIMIT_EXCEEDED_CODE],
  [429, 'VERIFICATION_SEND_QUOTA_EXCEEDED'],
  [429, 'TEAM_CONTACT_DAILY_LIMIT_EXCEEDED'],
  [400, 'STEP_UP_CODE_INVALID'],
  [410, 'STEP_UP_EXPIRED'],
  [429, 'STEP_UP_TOO_MANY_ATTEMPTS'],
  [429, 'STEP_UP_RESEND_COOLDOWN'],
  [429, 'STEP_UP_SEND_LIMIT'],
];

function isDesignedResponse(error: V1ApiError): boolean {
  return DESIGNED_RESPONSES.some(([statusCode, code]) => error.statusCode === statusCode && error.code === code);
}

export async function v1Api<T>(path: string, requestInit: V1RequestInit = {}): Promise<T> {
  const { automatic = false, expectedErrorCodes = [], ...init } = requestInit;
  const response = await fetchOrNetworkError(`${getV1ApiBaseUrl()}${path}`, {
    ...init,
    credentials: 'include',
    headers: {
      'content-type': 'application/json',
      ...getV1DevAuthHeaders(),
      ...init.headers,
    },
  });

  const body = response.status === 204 ? null : await response.json().catch(() => null);

  if (!response.ok || body?.status === 'error') {
    const errorBody: ApiErrorBody =
      body ?? {
        status: 'error',
        statusCode: response.status,
        code: 'NETWORK_OR_PARSE_ERROR',
        message: response.statusText || 'Request failed',
        timestamp: new Date().toISOString(),
      };
    // 본문이 없으면(배포 중 502 HTML 등) 메시지는 서버가 준 것이 아니다.
    const error = new V1ApiError(errorBody, body ? {} : { displayableMessage: false });
    // 휴대폰 미인증 차단은 설계된 제품 상태이지 클라이언트 오류가 아니다. 리포터의 dedupe 는
    // 10초 창이라 미인증 사용자 수만큼 에러 로그가 실제로 쌓이고, 그러면 어드민 에러 뷰어에서
    // 진짜 장애가 이 잡음에 묻힌다 — 로그는 건너뛰고 안내 신호만 보낸다.
    const phoneVerificationRequired = error.code === PHONE_VERIFICATION_REQUIRED_CODE;
    const activityProfileRequired = error.code === ACTIVITY_PROFILE_REQUIRED_CODE;
    // 번호 중복과 "원래 계정으로 로그인 뒤 연결" 안내도 같은 이유로 제품 상태다.
    const accountExistsGuidance = error.statusCode === 409
      && (error.code === PHONE_CONFLICT_CODE || (error.details as { next?: unknown } | null)?.next === SIGN_IN_THEN_LINK_NEXT);
    if (!phoneVerificationRequired && !activityProfileRequired && !accountExistsGuidance
      && !isDesignedResponse(error) && !isExpectedGuestAuthProbe(path, init, error)
      && !expectedErrorCodes.includes(error.code)) {
      reportClientError({
        message: error.message,
        level: error.statusCode >= 500 ? 'error' : 'warn',
        context: {
          path: path.split('?')[0],
          statusCode: error.statusCode,
          code: error.code,
          requestId: errorBody.requestId,
        },
      });
    }
    // 미인증 계정이 쓰기를 시도한 경우 — 실패 토스트만 남기면 사용자는 이유를 알 수 없다.
    // 전역 모달이 인증 화면으로 안내하도록 여기서 한 번만 신호를 쏜다. 화면이 알아서 보낸
    // 요청(automatic)이면 보기만 한 사용자에게 창이 뜨므로 신호를 쏘지 않는다.
    if (phoneVerificationRequired && !automatic) notifyPhoneVerificationRequired();
    if (activityProfileRequired && !automatic) notifyActivityProfileRequired({ missing: parseActivityMissing(error.details) });
    throw error;
  }

  if (response.status === 204) return undefined as T;

  return (body as ApiEnvelope<T>).data;
}

export function v1Get<T>(path: string, query?: QueryParams, init?: Pick<V1RequestInit, 'expectedErrorCodes'>) {
  return v1Api<T>(withQuery(path, query), { ...init, method: 'GET' });
}

export function v1Post<T>(path: string, body?: unknown, init?: V1RequestInit) {
  return v1Api<T>(path, { ...init, method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) });
}

export function v1Put<T>(path: string, body?: unknown, init?: V1RequestInit) {
  return v1Api<T>(path, { ...init, method: 'PUT', body: body === undefined ? undefined : JSON.stringify(body) });
}

export function v1Patch<T>(path: string, body?: unknown, init?: V1RequestInit) {
  return v1Api<T>(path, { ...init, method: 'PATCH', body: body === undefined ? undefined : JSON.stringify(body) });
}

export function v1Delete<T>(path: string, body?: unknown, init?: V1RequestInit) {
  return v1Api<T>(path, { ...init, method: 'DELETE', body: body === undefined ? undefined : JSON.stringify(body) });
}

/**
 * multipart/form-data POST — 파일 업로드 전용. `v1Api` 와 달리 content-type 을 직접 지정하지
 * 않는다(브라우저가 boundary 를 붙여야 한다). 이미지 업로드 훅이 쓰던 지역 함수를 여기로
 * 옮겼다 — 경기 영상 업로드도 같은 처리가 필요해 두 벌로 갈라두지 않는다.
 */
export async function v1MultipartPost<T>(path: string, formData: FormData): Promise<T> {
  const response = await fetchOrNetworkError(`${getV1ApiBaseUrl()}${path}`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      // intentionally no content-type — browser sets multipart boundary automatically
      ...getV1DevAuthHeaders(),
    },
    body: formData,
  });

  const body: ApiEnvelope<T> | ApiErrorBody | null = await response.json().catch(() => null);

  // `response.json()` can yield a non-object JSON primitive (e.g. a 200 with body "ok").
  // Guard `typeof === 'object'` before `'status' in body` — the `in` operator throws a
  // TypeError on primitives, which would turn upload error handling into a crash.
  if (!response.ok || (typeof body === 'object' && body !== null && 'status' in body && body.status === 'error')) {
    // `??`로는 부족하다 — null/undefined만 걸러내므로 `"오류"` 같은 JSON primitive 바디는
    // 그대로 통과해 V1ApiError가 statusCode/code/message를 undefined로 들고 가게 된다.
    // 그러면 원래의 HTTP 실패 정보(상태코드)를 잃고 호출부의 에러 분기가 전부 빗나간다.
    // 바디가 에러 엔벨로프 모양일 때만 채택하고 나머지는 fallback으로 채운다.
    const isErrorEnvelope = typeof body === 'object' && body !== null && 'status' in body;
    throw new V1ApiError(
      isErrorEnvelope
        ? (body as ApiErrorBody)
        : {
            status: 'error' as const,
            statusCode: response.status,
            code: 'NETWORK_OR_PARSE_ERROR',
            message: response.statusText || '업로드에 실패했어요.',
            timestamp: new Date().toISOString(),
          },
      isErrorEnvelope ? {} : { displayableMessage: false },
    );
  }

  // 200이지만 정상 엔벨로프가 아닌 경우(빈 바디/HTML → null, 또는 "ok" 같은 JSON
  // primitive)를 모두 가드. data 필드를 가진 객체임을 확인한 뒤에만 .data 반환 —
  // primitive를 그대로 통과시키면 .data가 undefined로 호출부에서 크래시한다.
  if (typeof body !== 'object' || body === null || !('data' in body)) {
    throw new V1ApiError({
      status: 'error' as const,
      statusCode: response.status,
      code: 'NETWORK_OR_PARSE_ERROR',
      message: '업로드 응답을 해석하지 못했어요. 다시 시도해 주세요.',
      timestamp: new Date().toISOString(),
    });
  }
  return (body as ApiEnvelope<T>).data;
}

function withQuery(path: string, query?: QueryParams) {
  if (!query) return path;

  const params = new URLSearchParams();
  Object.entries(query).forEach(([key, value]) => {
    if (value !== null && value !== undefined) params.set(key, String(value));
  });

  const serialized = params.toString();
  return serialized ? `${path}?${serialized}` : path;
}

function getV1SearchSessionId() {
  const key = 'v1.search.session';
  const existing = window.localStorage.getItem(key);
  if (existing) return existing;

  const next = randomUuid();
  window.localStorage.setItem(key, next);
  return next;
}
