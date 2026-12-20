import { ACTIVITY_PROFILE_REQUIRED_CODE } from '@/lib/activity-profile-required';
import { PHONE_VERIFICATION_REQUIRED_CODE } from '@/lib/phone-verification-required';
import { isKoreanServerMessage, messageForErrorCode } from '@/lib/error-code-messages';

/**
 * 에러 객체에서 일반 사용자 화면에 보일 메시지를 추출해요.
 *
 * 우선순위:
 *   1. 서버가 한국어로 쓴 문장 — Axios 스타일 err.response.data.message·error, 또는 V1ApiError 의 message
 *   2. 서버 문장이 영어·로그용 자리표시일 때 오류 코드별 공통 문구(`lib/error-code-messages.ts`)
 *   3. 직접 message 프로퍼티(API 밖에서 던진 일반 Error)
 *   4. fallback 문자열
 *
 * 운영자 화면(어드민·대회 운영·경기 기록 콘솔)은 `extractOperatorErrorMessage` 를 쓴다.
 */
export function extractErrorMessage(err: unknown, fallback: string): string {
  return pickMessage(err, fallback, false);
}

/**
 * 운영자 화면용 — 서버가 준 4xx 문장은 어느 언어든 그대로 보인다(거절 사유를 운영자가 읽어야 하는데 이 모듈들의 서버 문장은 아직 영어일 수 있다).
 * 5xx·INTERNAL_ERROR 의 영어 기본 문구와 응답이 없는 실패만 fallback 으로 바꾼다. 일반 사용자 화면에는 쓰지 않는다.
 */
export function extractOperatorErrorMessage(err: unknown, fallback: string): string {
  return pickMessage(err, fallback, true);
}

function pickMessage(err: unknown, fallback: string, operator: boolean): string {
  if (!err || typeof err !== 'object') return fallback;
  // V1ApiError.displayableMessage — 서버가 메시지를 주지 않았거나 5xx 영어 기본 문구면 message 는 사람에게 보일 문장이 아니다.
  const displayable = (err as { displayableMessage?: unknown }).displayableMessage;
  const withoutServerSentence = () => (operator ? null : messageForErrorCode(extractErrorCode(err))) ?? fallback;
  if (displayable === false) return withoutServerSentence();

  // Axios-style: err.response.data.message or err.response.data.error
  const maybeAxios = err as {
    response?: {
      data?: {
        message?: unknown;
        error?: unknown;
      };
    };
  };
  const responseData = maybeAxios.response?.data;
  if (responseData) {
    const sentence = [responseData.message, responseData.error].find(
      (value): value is string => typeof value === 'string' && value !== '',
    );
    if (sentence !== undefined) return operator || isKoreanServerMessage(sentence) ? sentence : withoutServerSentence();
  }

  // Direct .message property: a V1ApiError carries the server sentence (displayable is a boolean), anything else is an Error thrown outside the API.
  const maybeError = err as { message?: unknown };
  if (typeof maybeError.message === 'string' && maybeError.message) {
    const isServerSentence = typeof displayable === 'boolean';
    return !operator && isServerSentence && !isKoreanServerMessage(maybeError.message)
      ? withoutServerSentence()
      : maybeError.message;
  }

  return fallback;
}

/**
 * 에러 객체에서 도메인 에러 코드(`VERIFICATION_RESEND_COOLDOWN` 등)를 꺼내요.
 *
 * 같은 catch 블록에서 나온 실패라도 "정말 실패"와 "잠깐 기다려야 함"은 사용자에게
 * 다르게 보여야 하는데, 메시지 문자열 매칭으로 구분하면 카피가 바뀔 때마다 깨져요.
 * 코드로 구분하려고 메시지 추출과 같은 경로(V1ApiError.code → Axios body.code)를 봅니다.
 *
 * 코드를 찾지 못하면 null — 호출부는 "구분 불가"로 보고 기본(에러) 처리를 하면 돼요.
 */
export function extractErrorCode(err: unknown): string | null {
  if (!err || typeof err !== 'object') return null;

  // 응답 본문의 코드를 먼저 본다 — Axios 에러는 최상위 `code` 에 자기 내부 코드
  // (`ERR_BAD_REQUEST` 등)를 담아서, 순서를 바꾸면 그 값이 도메인 코드를 가려 버린다.
  const maybeAxios = err as { response?: { data?: { code?: unknown } } };
  const responseCode = maybeAxios.response?.data?.code;
  if (typeof responseCode === 'string' && responseCode) {
    return responseCode;
  }

  // V1ApiError 는 응답 래퍼 없이 최상위 code 에 도메인 코드를 그대로 담는다.
  const maybeApiError = err as { code?: unknown };
  if (typeof maybeApiError.code === 'string' && maybeApiError.code) {
    return maybeApiError.code;
  }

  return null;
}

/**
 * 에러 객체에서 응답 본문의 `details` 를 꺼내요.
 *
 * `TEAM_CONTACT_ALREADY_ACTIVE` 처럼 code 만으로는 부족하고 부가 데이터(예:
 * `existingContactId`)가 필요한 경우를 위한 것 — extractErrorCode 와 같은 방어적
 * 스타일로, 호출부가 컴포넌트 안에서 직접 타입 단언을 하지 않도록 이 유틸을 거치게 해요.
 *
 * details 가 없거나 에러 형태를 못 찾으면 undefined — 호출부는 "부가 데이터 없음"으로
 * 보고 fallback 문구/링크를 쓰면 돼요.
 */
export function extractErrorDetails(err: unknown): unknown {
  if (!err || typeof err !== 'object') return undefined;

  // 응답 본문의 details 를 먼저 본다 — Axios 에러는 body 안에 담겨 온다.
  const maybeAxios = err as { response?: { data?: { details?: unknown } } };
  const responseDetails = maybeAxios.response?.data?.details;
  if (responseDetails !== undefined) {
    return responseDetails;
  }

  // V1ApiError 는 응답 래퍼 없이 최상위 details 에 부가 데이터를 그대로 담는다.
  const maybeApiError = err as { details?: unknown };
  if (maybeApiError.details !== undefined) {
    return maybeApiError.details;
  }

  return undefined;
}

/**
 * 휴대폰 인증·활동 정보 게이트(안내 창이 필요한 상태)에 막힌 에러인지.
 * 사용자가 누른 요청이면 api-client 가 전역 안내를 이미 띄웠으니 "다시 시도해 주세요" 류 일반 실패 문구를 겹쳐 보여 주지 않는다.
 * `automatic` 요청이면 안내가 뜨지 않으므로 호출부는 오류 문구 대신 "아직 안 된 상태"로 보여 준다.
 */
export function isGloballyHandledError(err: unknown): boolean {
  const code = extractErrorCode(err);
  return code === PHONE_VERIFICATION_REQUIRED_CODE || code === ACTIVITY_PROFILE_REQUIRED_CODE;
}

/**
 * 화면 안 오류 자리(배너·인라인·토스트)에 쓸 메시지. 안내 창이 따로 뜨는 게이트 오류면 null — 같은 뜻을 한 번 더 그리지 않는다.
 * 사용자가 직접 누른 요청에만 쓴다. `automatic` 요청은 창이 뜨지 않아 호출부가 "아직 안 된 상태"를 따로 보여 줘야 한다.
 */
export function extractErrorMessageUnlessGated(err: unknown, fallback: string): string | null {
  return isGloballyHandledError(err) ? null : extractErrorMessage(err, fallback);
}

/** `extractErrorMessageUnlessGated` 의 운영자 화면 판. */
export function extractOperatorErrorMessageUnlessGated(err: unknown, fallback: string): string | null {
  return isGloballyHandledError(err) ? null : extractOperatorErrorMessage(err, fallback);
}
