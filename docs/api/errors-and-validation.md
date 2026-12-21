# Errors And Validation

> **v0 기준 서술 — v1 확인 필요.** 이 문서의 엔드포인트·에러 코드·상세 계약은 레거시 `apps/api`/`apps/web` 시절에 작성됐다. 파일 경로는 v1(`apps/v1_api`/`apps/v1_web`)로 갱신했지만, 계약 내용 자체가 v1 실제 동작과 일치하는지는 이번 변경에서 검증하지 않았다(2026-09-27, docs/api 레거시 분리 작업).

## 공통 에러 형태

```json
{
  "status": "error",
  "statusCode": 400,
  "message": "오류 메시지 또는 메시지 배열",
  "timestamp": "2026-04-11T12:00:00.000Z"
}
```

## Validation 실패 패턴

전역 `ValidationPipe` 설정 때문에 아래가 핵심이다.

- DTO에 없는 필드 전송 시 실패 가능 (`forbidNonWhitelisted`)
- 타입 변환 실패 시 실패 가능 (`transform`)
- enum 허용값 외 값 전송 시 실패

예시:

```json
{
  "title": "Sunday Game",
  "sportType": "futsal",
  "uiOnlyPreview": true
}
```

`uiOnlyPreview`가 DTO에 없다면 `400` 가능.

## query 파싱 주의점

endpoint마다 구현이 다르다.

- DTO 기반 query (`@Query() Dto`): class-transformer 규칙 적용
- 수동 parse endpoint (`teams` 목록 등): `parseInt + clamp/default` 로직 사용

즉, 동일한 `"limit=abc"`라도 endpoint별 결과가 달라질 수 있다.

## 권한/상태 gate 에러

서비스 계층에서 자주 발생:

- role 부족: `403`
- 상태 전이 불가: `400`
- 중복 신청/중복 생성: `409` 또는 `400` (도메인별 상이)
- 리소스 없음: `404`

## message normalization 가이드 (프론트)

프론트 오류 처리 시 아래 순서를 권장:

1. `error.response?.data?.message` 추출
2. string이면 그대로 표시
3. string[]이면 join해서 표시
4. 그 외는 fallback 메시지 사용

object 형태 예시:

```json
{
  "status": "error",
  "statusCode": 403,
  "message": {
    "code": "CHAT_FORBIDDEN",
    "message": "채팅방 접근 권한이 없습니다."
  },
  "timestamp": "2026-04-11T12:00:00.000Z"
}
```

이 경우 프론트는 `message.message`를 우선 사용하고, 없으면 fallback 문구를 써야 한다.

## 사용자에게 보이는 오류 문장 (2026-12-21)

4xx 응답의 `message` 는 화면이 그대로 보여 주는 문장이다. 아래 규칙을 따른다.

- **서버**: 팀매치(`team-matches`)·매치(`matches`)·팀(`teams`)·프로필(`profile`)·팀 일정(`team-schedules`)·온보딩(`onboarding`)·인증(`auth`)·후기(`reviews`)·채팅(`chat`) 모듈이 던지는 사용자용 4xx 예외의 `message` 는 한국어 해요체로 쓴다. 영어 문장·필드 이름(`sportId must ...`)을 쓰지 않는다. `code`·상태 번호·`details` 는 계약이라 문장과 무관하게 그대로 둔다. 운영자 전용 서비스(`admin-*`)는 대상이 아니다.
  - 새 영어 문장이 들어오면 `apps/v1_api/src/common/user-facing-error-copy.spec.ts` 가 실패한다(CI `v1_api` 단위 시험). 같은 파일의 도우미나 같은 파일에서 만든 상수로 이어진 문장까지 따라가고, 다른 파일에서 만든 문장은 못 본다 — 못 보는 자리는 직접 확인한다.
- **웹(일반 사용자 화면)**: `extractErrorMessage` 는 서버 문장에 한글이 있으면 그대로 보여 준다. 영어 문장이면 오류 코드별 공통 문구(`apps/v1_web/src/lib/error-code-messages.ts`)를, 표에 없는 코드면 화면의 해요체 fallback 을 보여 준다(상태 번호와 무관). 로그에는 영어 원문이 그대로 남는다. 도메인마다 말이 달라야 하는 코드는 그 도메인 표(`team-error-messages.ts`, 일정의 `SCHEDULE_ERROR_MESSAGES`)가 먼저 답한다.
- **웹(운영자 화면)**: 어드민(`app/admin/**`, `components/admin/**`)·대회 운영(`components/tournament-live/**`, `tournament-result-review`, 영상·대진 편집기)은 `extractOperatorErrorMessage` 를 쓴다. 서버가 준 4xx 문장은 언어와 상관없이 그대로 보여 주고(거절 사유를 운영자가 읽어야 한다), 5xx·`INTERNAL_ERROR` 의 영어 기본 문구만 fallback 으로 바꾼다. 단 `components/admin/member-access.tsx` 는 회원 조회 중 모든 사용자 화면에 뜨는 배너를 담고 있어 일반 변형(`extractErrorMessage`)을 쓴다(서버 사유가 이미 한국어라 그대로 보인다). 운영자 서비스의 영어 사유 중 자주 나오는 코드는 `lib/admin-error-messages.ts`(`adminErrorMessage`)가 한국어로 먼저 답한다.
- **웹(경기 기록 콘솔)**: 대회 운영자와 일반 팀장·매니저(팀매치)가 같은 콘솔(`shared/game-operations`)을 쓰므로 호스트가 `OperateConsoleRuntime.errorMessage` 로 정책을 넘긴다 — 팀매치는 `extractErrorMessage`(영어 숨김), 대회 운영은 `extractOperatorErrorMessage`. 기록 권한을 잃은 코드(`TAKEOVER_*`·`STAFF_SCOPE_DENIED`·`INVALID_ACTOR_SCOPE`)와 게임 서비스가 영어로 거절하는 코드(`ASSIST_INVALID`·`EVENT_ALREADY_REVERSED`·`GAME_NOT_FOUND`·`TEAM_MATCH_GENERIC_COMMAND_FORBIDDEN` 등)는 정책과 상관없이 `gameOperationsErrorMessage` 의 코드별 한국어가 먼저 답하고, 다시 보내도 같은 이유로 거절되므로 재시도 안내를 붙이지 않는다(`isRetryableGameOperationsErrorCode` 와 짝).

## 자주 나오는 도메인별 실패 예시

- Auth
  - `400`: 이메일/비밀번호 불일치
  - `409`: 중복 이메일/닉네임
  - `401`: invalid refresh token
- Matches
  - `400`: 모집 상태 아님, 정원 초과, 이미 참가
  - `403`: host 전용 액션을 non-host가 호출
- Teams
  - `403`: owner/manager/member 권한 부족
  - `409`: 이미 멤버, pending 신청/초대 중복
- Team Matches
  - `400`: status gate 불일치, 이미 평가/체크인 완료
  - `404`: team match 또는 팀 없음

## CAUTION

- 일부 endpoint는 도메인 `code` 필드를 message 객체 형태로 던진다.
- 일부 endpoint는 plain string message를 던진다.
- 프론트는 "항상 동일한 스키마"를 가정하지 말고 fallback 처리해야 한다.

## Source References

- `apps/v1_api/src/common/filters/http-exception.filter.ts`
- `apps/v1_api/src/main.ts`
- `apps/v1_api/src/auth/auth.service.ts`
- `apps/v1_api/src/matches/matches.service.ts`
- `apps/v1_api/src/teams/teams.service.ts`
- `apps/v1_api/src/team-matches/team-matches.service.ts`
- `apps/v1_web/src/lib/api-client.ts`
