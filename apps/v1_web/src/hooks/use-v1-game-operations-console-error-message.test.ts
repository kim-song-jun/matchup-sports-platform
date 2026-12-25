import { describe, expect, it } from 'vitest';
import { gameOperationsErrorMessage, isRetryableGameOperationsErrorCode } from './use-v1-game-operations-console';

/**
 * 실측 사고(alpha, 6건 기록 시도 중 2건 실패) 사후조사에서 드러난 요구:
 * 서버(games.service.ts)가 던질 수 있는 코드인데 콘솔이 매핑을 두지 않아
 * 전부 default("이벤트를 기록하지 못했어요. 다시 시도해 주세요.")로 뭉개고
 * 있었다. 이 테스트는
 *  1) 그 미매핑 코드들이 이제 default가 아닌 자기 문구를 갖는지,
 *  2) 재시도가 무의미한 코드에서 "다시 시도해 주세요"라는 문구를 쓰지 않는지,
 *  3) 문구와 `isRetryableGameOperationsErrorCode`의 재시도 가능 여부가 서로
 *     모순되지 않는지(재시도 불가인데 "다시 시도"라고 말하거나, 그 반대)를
 *     실제로 깨질 수 있는 계약으로 검증한다.
 */

const PREVIOUSLY_UNMAPPED_CODES = [
  'TERMINAL_GAME_IMMUTABLE',
  'EVENT_INVALID',
  'PARTICIPANT_SIDE_MISMATCH',
  'SCORER_REQUIRED',
  'COMMAND_IDEMPOTENCY_KEY_MISMATCH',
  'IDEMPOTENCY_PAYLOAD_CONFLICT',
  'INVALID_ACTOR_SCOPE',
  'COMMAND_CONCURRENCY_CONFLICT',
  'INTERNAL_ERROR',
  'ASSIST_INVALID',
  'EVENT_ALREADY_REVERSED',
  'GAME_EVENT_NOT_FOUND',
  'GAME_PARTICIPANT_NOT_FOUND',
  'GAME_SIDE_NOT_FOUND',
  'GAME_NOT_FOUND',
  'GAME_OUTCOME_REASON_INVALID',
  'TEAM_MATCH_GENERIC_COMMAND_FORBIDDEN',
  'TEAM_MATCH_GENERIC_LINEUP_FORBIDDEN',
];

const NON_RETRYABLE_CODES = [
  'STAFF_SCOPE_DENIED',
  'INVALID_ACTOR_SCOPE',
  'TERMINAL_GAME_IMMUTABLE',
  'PERIOD_ALREADY_ENDED',
  'NO_NEXT_PERIOD',
  'EVENT_LATE',
  'EVENT_INVALID',
  'PARTICIPANT_SIDE_MISMATCH',
  'SCORER_REQUIRED',
  'COMMAND_IDEMPOTENCY_KEY_MISMATCH',
  'IDEMPOTENCY_PAYLOAD_CONFLICT',
  'ASSIST_INVALID',
  'EVENT_ALREADY_REVERSED',
  'GAME_EVENT_NOT_FOUND',
  'GAME_PARTICIPANT_NOT_FOUND',
  'GAME_SIDE_NOT_FOUND',
  'GAME_NOT_FOUND',
  'GAME_OUTCOME_REASON_INVALID',
  'TEAM_MATCH_GENERIC_COMMAND_FORBIDDEN',
  'TEAM_MATCH_GENERIC_LINEUP_FORBIDDEN',
];

describe('gameOperationsErrorMessage — 미매핑 코드', () => {
  it('예전엔 전부 default 문구로 뭉개졌던 코드마다 자기만의 문구를 갖는다', () => {
    const genericDefault = gameOperationsErrorMessage('__NOT_A_REAL_CODE__');
    for (const code of PREVIOUSLY_UNMAPPED_CODES) {
      expect(gameOperationsErrorMessage(code)).not.toBe(genericDefault);
    }
  });

  it('재시도가 불가능한 코드는 "다시 시도" 문구를 쓰지 않는다', () => {
    for (const code of NON_RETRYABLE_CODES) {
      expect(gameOperationsErrorMessage(code)).not.toContain('다시 시도');
    }
  });

  // alpha 실사고(2026-08) 근본 원인: 옐로카드/파울 기록이 VALIDATION_ERROR로
  // 거부됐는데 매핑이 없어 default("이벤트를 기록하지 못했어요")로 뭉개졌다.
  // 실제 원인은 `medianOffsetMs()`가 반환하던 소수 offset이 `clockMs`까지
  // 전파돼 서버의 정수 요구를 어긴 것(`game-operations-clock.ts`에서 고침) —
  // `retryFailedEvent`가 재시도 시점에 정수로 보정 + payloadHash 재계산까지
  // 하므로(`use-v1-game-operations-console.ts`) 이 코드는 재시도가 실제로
  // 의미 있다. 고유 문구 + 재시도 가능 판정을 계약으로 고정한다.
  it('VALIDATION_ERROR는 default가 아닌 자기 문구를 갖고 재시도 가능으로 분류된다', () => {
    const genericDefault = gameOperationsErrorMessage('__NOT_A_REAL_CODE__');
    expect(gameOperationsErrorMessage('VALIDATION_ERROR')).not.toBe(genericDefault);
    expect(isRetryableGameOperationsErrorCode('VALIDATION_ERROR')).toBe(true);
  });
});

// 서버(games.service.ts)가 영어 문장으로 거절하는 코드 — 팀매치 콘솔의 일반 사용자도 만난다.
describe('영어로 거절되는 게임 커맨드 코드', () => {
  const ENGLISH_SERVER_CODES = [
    'ASSIST_INVALID', 'EVENT_ALREADY_REVERSED', 'GAME_EVENT_NOT_FOUND', 'GAME_PARTICIPANT_NOT_FOUND', 'GAME_SIDE_NOT_FOUND',
    'GAME_NOT_FOUND', 'GAME_OUTCOME_REASON_INVALID', 'TEAM_MATCH_GENERIC_COMMAND_FORBIDDEN', 'TEAM_MATCH_GENERIC_LINEUP_FORBIDDEN',
  ];

  it.each(ENGLISH_SERVER_CODES)('%s 는 영어가 없는 해요체 안내를 갖고 재시도 불가로 분류된다', (code) => {
    const message = gameOperationsErrorMessage(code);
    expect(message).toMatch(/[가-힣]/);
    expect(message).not.toMatch(/[A-Za-z]{2,}/);
    expect(message).not.toBe(gameOperationsErrorMessage('__NOT_A_REAL_CODE__'));
    expect(message).not.toContain('다시 시도');
    expect(isRetryableGameOperationsErrorCode(code)).toBe(false);
  });
});

describe('isRetryableGameOperationsErrorCode — 문구와의 정합성', () => {
  it('버전 불일치는 재시도 가능이다 — 재접속하면 풀리는 원인이라 버튼을 숨기면 안 된다', () => {
    // `STAFF_SCOPE_DENIED` 하나에 구조적으로 다른 원인이 겹쳐 있다. 코드만 보면
    // **재접속하면 풀리는 것**과 **진짜 권한 거부**가 구분되지 않아, 운영자가 할 수 있는
    // 유일한 행동(다시 시도)이 막혔다.
    expect(isRetryableGameOperationsErrorCode('STAFF_SCOPE_DENIED', 'AUTHORIZATION_SUBJECT_STALE')).toBe(true);
  });

  it('다른 코드에 같은 reason 이 실려도 재시도 가능이 되지 않는다 — 예외는 그 코드 안에서만', () => {
    // 이 reason 집합은 `STAFF_SCOPE_DENIED` 의 원인 구분이다. 코드를 안 보면 오배선 하나로
    // 엉뚱한 실패가 재시도 가능으로 분류된다.
    expect(isRetryableGameOperationsErrorCode('TERMINAL_GAME_IMMUTABLE', 'AUTHORIZATION_SUBJECT_STALE')).toBe(false);
  });

  it('진짜 권한 거부는 그대로 재시도 불가다 (회귀)', () => {
    expect(isRetryableGameOperationsErrorCode('STAFF_SCOPE_DENIED', 'ASSIGNMENT_REQUIRED')).toBe(false);
    // reason 이 없던 옛 호출도 그대로 동작해야 한다.
    expect(isRetryableGameOperationsErrorCode('STAFF_SCOPE_DENIED')).toBe(false);
  });

  it('비재시도 코드 목록과 실제 판정이 일치한다', () => {
    for (const code of NON_RETRYABLE_CODES) {
      expect(isRetryableGameOperationsErrorCode(code)).toBe(false);
    }
  });

  it('버전/토큰/동시성처럼 조건이 바뀌면 풀리는 코드는 재시도 가능으로 남는다', () => {
    for (const code of [
      'VERSION_CONFLICT',
      'OFFLINE_EVENT_REBASE_CONFLICT',
      'TAKEOVER_TOKEN_EXPIRED',
      'TAKEOVER_UNAVAILABLE',
      'CLOCK_DRIFT',
      'COMMAND_CONCURRENCY_CONFLICT',
      'PERIOD_NOT_STARTED',
      'INTERNAL_ERROR',
    ]) {
      expect(isRetryableGameOperationsErrorCode(code)).toBe(true);
    }
  });
});

describe('SUBSTITUTION_NOT_TRACKED — 롤링 교체 종목의 교체 커맨드', () => {
  // 콘솔은 롤링 종목에서 교체 버튼을 숨기지만, **대기열에 남아 있던 재전송**과
  // **옛 클라이언트**는 여전히 이 커맨드를 보낸다. 그때 매핑이 없으면 기본 문구가 뜨고
  // (운영자는 왜 안 되는지 모른다), 재시도 분류에도 없으면 영영 성공하지 않을 요청을
  // 계속 재전송한다 — 형제 코드 4개(SUBSTITUTION_INVALID·OUT_NOT_ON_PITCH·
  // IN_ALREADY_ON_PITCH·LIMIT_REACHED)는 이미 둘 다 갖고 있었다.
  it('자기 문구를 갖고, 그 문구가 이유를 말한다', () => {
    const message = gameOperationsErrorMessage('SUBSTITUTION_NOT_TRACKED');
    expect(message).not.toBe(gameOperationsErrorMessage('__NOT_A_REAL_CODE__'));
    expect(message).toContain('교체');
  });

  it('재시도해도 항상 같은 이유로 거부되므로 비재시도로 분류된다', () => {
    expect(isRetryableGameOperationsErrorCode('SUBSTITUTION_NOT_TRACKED')).toBe(false);
  });

  it('비재시도이므로 "다시 시도" 를 권하지 않는다', () => {
    expect(gameOperationsErrorMessage('SUBSTITUTION_NOT_TRACKED')).not.toContain('다시 시도');
  });
});

describe('ACTIVITY_PROFILE_REQUIRED — 활동 정보 입력을 미룬 계정의 소켓 쓰기 거절', () => {
  it('자기 문구로 입력 필요를 안내하고', () => {
    const message = gameOperationsErrorMessage('ACTIVITY_PROFILE_REQUIRED');
    expect(message).toBe('활동 정보를 입력해야 경기를 운영할 수 있어요.');
  });

  it('정보를 입력하기 전엔 같은 요청이 항상 거부되므로 재시도 대상이 아니다', () => {
    expect(isRetryableGameOperationsErrorCode('ACTIVITY_PROFILE_REQUIRED')).toBe(false);
  });
});

describe('콘솔에 보이는 안내는 용어표의 말을 쓴다 — 「기록 권한」·「경기 시간」', () => {
  it.each([
    ['TAKEOVER_TOKEN_EXPIRED', '기록 권한이 만료됐어요. 다시 가져오는 중이에요.'],
    ['TAKEOVER_SUPERSEDED', '다른 화면에서 이 경기 기록 권한을 가져갔어요. 지금은 보기만 할 수 있어요.'],
    ['TAKEOVER_UNAVAILABLE', '경기 기록 권한을 가져오지 못했어요. 새로고침 후 다시 시도해 주세요.'],
    ['PERIOD_ALREADY_ENDED', '이미 종료된 경기 시간이에요. 새로고침 후 다시 확인해 주세요.'],
    ['NO_NEXT_PERIOD', '마지막 경기 시간이에요. 경기를 종료해 주세요.'],
    ['EVENT_LATE', '기록하려는 시점이 이미 지난 경기 시간이에요. 새로고침 후 다시 확인해 주세요.'],
  ])('%s', (code, message) => {
    expect(gameOperationsErrorMessage(code)).toBe(message);
  });

  it.each([
    'TAKEOVER_TOKEN_EXPIRED', 'TAKEOVER_SUPERSEDED', 'TAKEOVER_HELD', 'TAKEOVER_UNAVAILABLE', 'STAFF_SCOPE_DENIED',
    'ACTIVITY_PROFILE_REQUIRED', 'VERSION_CONFLICT', 'CLOCK_DRIFT', 'VALIDATION_ERROR', 'SEND_TIMEOUT',
    'OFFLINE_EVENT_REBASE_CONFLICT', 'PERIOD_NOT_STARTED', 'PERIOD_ALREADY_ENDED', 'NO_NEXT_PERIOD', 'EVENT_LATE',
    'TERMINAL_GAME_IMMUTABLE', 'EVENT_INVALID', 'PARTICIPANT_SIDE_MISMATCH', 'SCORER_REQUIRED', 'SUBSTITUTION_INVALID',
    'SUBSTITUTION_OUT_NOT_ON_PITCH', 'SUBSTITUTION_IN_ALREADY_ON_PITCH', 'SUBSTITUTION_LIMIT_REACHED',
    'SUBSTITUTION_NOT_TRACKED', 'COMMAND_IDEMPOTENCY_KEY_MISMATCH', 'IDEMPOTENCY_PAYLOAD_CONFLICT', 'INVALID_ACTOR_SCOPE',
    'COMMAND_CONCURRENCY_CONFLICT', 'INTERNAL_ERROR', 'SOME_UNKNOWN_CODE',
    'ASSIST_INVALID', 'EVENT_ALREADY_REVERSED', 'GAME_EVENT_NOT_FOUND', 'GAME_PARTICIPANT_NOT_FOUND', 'GAME_SIDE_NOT_FOUND',
    'GAME_NOT_FOUND', 'GAME_OUTCOME_REASON_INVALID', 'TEAM_MATCH_GENERIC_COMMAND_FORBIDDEN', 'TEAM_MATCH_GENERIC_LINEUP_FORBIDDEN',
  ])('%s 안내에 「피리어드」·「운영 권한」·「정정」이 없다', (code) => {
    expect(gameOperationsErrorMessage(code)).not.toMatch(/피리어드|운영 권한|정정/);
  });
});
