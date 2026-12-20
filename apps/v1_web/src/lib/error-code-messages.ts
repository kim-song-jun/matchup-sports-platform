/**
 * 서버가 4xx 로 거절할 때 문장과 함께 보내는 오류 코드(`code`)별 공통 해요체 문구.
 *
 * 서버가 한국어 문장을 주면 화면은 그 문장을 그대로 보이고, 이 표는 영어 문장이 온 경우(서버가 아직 한국어로 안 옮긴 곳)에만 쓴다.
 * 도메인마다 말이 달라야 하는 코드(`TEAM_NAME_TAKEN` 등)는 이 표가 아니라 그 도메인 표(`team-error-messages.ts`,
 * 일정 `SCHEDULE_ERROR_MESSAGES`)가 먼저 답한다.
 */
const ERROR_CODE_MESSAGES: Readonly<Record<string, string>> = {
  ALREADY_PROCESSED: '이미 처리된 요청이에요. 새로고침해서 확인해 주세요.',
  NOT_FOUND_OR_ARCHIVED: '이미 삭제됐거나 볼 수 없는 항목이에요.',
  NOT_FOUND: '찾을 수 없는 항목이에요. 삭제됐을 수 있어요.',
  PERMISSION_DENIED: '이 작업을 할 권한이 없어요.',
  VERSION_CONFLICT: '다른 곳에서 먼저 바뀐 내용이에요. 새로고침한 뒤 다시 시도해 주세요.',
  STATE_CONFLICT: '지금 상태에서는 할 수 없는 작업이에요. 새로고침해서 확인해 주세요.',
  CONCURRENT_UPDATE: '처리하는 사이 상태가 바뀌었어요. 새로고침한 뒤 다시 시도해 주세요.',
  VALIDATION_ERROR: '입력한 내용을 다시 확인해 주세요.',
  VALIDATION_FAILED: '입력한 내용을 다시 확인해 주세요.',
};

/** 코드에 맞는 공통 문구. 표에 없는 코드(INTERNAL_ERROR 포함)는 null — 화면이 자기 fallback 을 쓴다. */
export function messageForErrorCode(code: string | null): string | null {
  return code !== null && Object.hasOwn(ERROR_CODE_MESSAGES, code) ? ERROR_CODE_MESSAGES[code] : null;
}

/** 사람에게 보이게 쓴 서버 문장은 한국어다. 한글이 없으면 영어 기본 문구·개발자용 문구라서 상태 번호와 상관없이 화면에 보이지 않는다. */
export function isKoreanServerMessage(message: string): boolean {
  return /[가-힣]/.test(message);
}
