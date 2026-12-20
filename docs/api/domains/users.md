# Domain Contract — Users

## 범위와 Source of Truth

이 문서는 v1 `ProfileController`가 실제로 노출하는 프로필·설정·탈퇴 계약을 다룬다.

1. `apps/v1_api/src/profile/profile.controller.ts`
2. `apps/v1_api/src/profile/dto/profile.dto.ts`
3. `apps/v1_api/src/profile/profile.service.ts`
4. `apps/v1_web/src/hooks/use-v1-api.ts`
5. `apps/v1_web/src/types/api.ts`

## Endpoint Matrix

| Method | Path | Auth | DTO | 설명 |
|---|---|---|---|---|
| `GET` | `/api/v1/me/profile` | Required | - | 내 전체 프로필 |
| `GET` | `/api/v1/me/activity-summary` | Required | - | 내 활동 요약 |
| `PATCH` | `/api/v1/me/profile` | Required | `UpdateProfileDto` | 내 프로필 수정. 이메일을 바꾸려면 `emailChangeToken` 필요 |
| `POST` | `/api/v1/me/email-change/request` | Required | `EmailChangeRequestDto` | 새 이메일로 인증번호 발송 |
| `POST` | `/api/v1/me/email-change/verify` | Required | `EmailChangeVerifyDto` | 인증번호 확인 → `emailChangeToken` |
| `GET` | `/api/v1/users/:userId/public-profile` | Optional | - | 공개 프로필 |
| `GET` | `/api/v1/me/settings` | Required | - | 계정·알림 설정 |
| `PATCH` | `/api/v1/me/settings` | Required | `UpdateSettingsDto` | 알림 설정 수정 |
| `PUT` | `/api/v1/me/marketing-consent` | Required | `UpdateMarketingConsentDto` | 광고성 정보 수신 동의·철회 |
| `PATCH` | `/api/v1/me/regions` | Required | `UpdateMyRegionsDto` | 대표 활동 지역 수정 |
| `PATCH` | `/api/v1/me/preferences` | Required | `UpdateMyPreferencesDto` | 종목·지역 선호 전체 동기화 |
| `POST` | `/api/v1/auth/logout` | Controller guard 없음 | - | 세션 로그아웃 응답 |
| `POST` | `/api/v1/me/withdrawal-request` | Required | `WithdrawalRequestDto` | 탈퇴 대기 요청 |

## 경기 기록 공개 설정

`GET /me/record-consent`와 `PUT /me/record-consent`는 사용자 단위 경기 기록 공개 상태를 조회·변경한다. 저장 payload는 `{ granted: boolean, policyHash: string }`이며 active 계정만 변경할 수 있다. `granted:false`는 `REVOKED`로 저장된다.

신규 가입 완료(이메일·카카오·Apple 및 소셜 프로필 입력 미루기)는 미설정 상태를 기본 공개로 초기화한다. 기존 회원도 마이그레이션에서 활성·가입 완료·미설정인 경우에만 초기화한다. 기본값 출처는 `policyHash = v1-public-record-default-2`로 명시적 선택과 구분한다. 직접 비공개를 선택한 기존 행은 바꾸지 않는다.

응답의 `hasResponded`는 기존 필드명이며 **설정 행 존재 여부**다(정책 기본값 초기화 포함). 명시적 동의 증거로 사용하지 않는다. `pendingRecordCount`는 비공개일 때 현재 공개 가능한 연결 경기 수이며, 공개 상태에서는 0이다. 기록 공개는 실명 공개와 별개이고 개별 경기 숨김·신원 연결·경기/공식 결과 가시성 규칙을 우회하지 않는다.

## 프로필 조회·수정

### `GET /me/profile`

현재 사용자의 계정, 프로필, 종목 선호, 지역, 평판 snapshot을 반환한다. deleted 계정은 조회 대상이 아니며, mutable profile API는 active 계정만 허용한다.
응답에는 로그인 방식 메타데이터도 포함된다: `authProvider`, `authProviders`, `hasPassword`. 클라이언트는
`hasPassword`로 이메일/비밀번호 계정 컨트롤 노출 여부를 판단해야 한다(카카오 전용 계정은 비밀번호가 없다).

## Creator Profile Gate

`POST /matches`, `POST /teams`, `POST /team-matches`는 프로필에 비어있지 않은 `realName`, 저장된
`phone`, `male`/`female` `gender`가 모두 있어야 한다. 하나라도 없으면 `422
PROFILE_COMPLETION_REQUIRED`와 `details.missingFields`, `details.next.route = "/my/profile/edit"`를
반환한다. 신청·초대·채팅·리뷰·문의·프로필 수정·기존 엔티티 관리 엔드포인트는 이 게이트를 쓰지 않는다.

### `PATCH /me/profile`

`UpdateProfileDto`:

| 필드 | 타입 | 필수 | 규칙 |
|---|---|---|---|
| `realName` | string or null | No | 최대 40자 |
| `displayName` | string or null | No | rolling-deploy 호환용 deprecated 입력, 최대 40자 |
| `nickname` | string | Yes | 2~40자 |
| `email` | string or null | No | 3~320자; password 계정은 최종 email 필수. 지금과 다른 주소면 `emailChangeToken` 필요 |
| `emailChangeToken` | string or null | No | 최대 1024자. 이메일을 바꿀 때만 필요한 소유 증명([계정 이메일 변경](#계정-이메일-변경)) |
| `profileImageUrl` | string or null | No | 문자열 |
| `phone` | string or null | No | 숫자 11자리 |
| `birthDate` | string or null | No | 유효한 `YYYYMMDD` 숫자 8자리 |
| `gender` | `male | female` | Yes | 필수 |

- `realName`이 없으면 호환 입력 `displayName`을 사용한다.
- phone 변경 시 `phoneVerifiedAt`을 비운다(휴대폰 증명이 켜진 환경에서 증명 토큰을 받고 바꾼 번호는 바로 인증된 상태가 된다). email은 아래 [계정 이메일 변경](#계정-이메일-변경)을 따른다.
- 중복 값은 각각 `409 EMAIL_CONFLICT`, `PHONE_CONFLICT`, `NICKNAME_CONFLICT`다.
- 저장된 값과 다른 `birthDate`가 만 14세 미만(미래 날짜 포함)이면 가입과 같은 `400 SIGNUP_AGE_RESTRICTED`로 거절한다. 저장값과 같은 날짜를 다시 보내거나(구분자만 달라도 같은 값) `birthDate`를 보내지 않으면 나이를 검사하지 않아, 이미 미만으로 저장된 계정도 다른 항목은 고칠 수 있다.
- 성공 응답은 `{ profile, email, phone, updatedAt }`이다. `email`·`phone`은 이 저장 뒤 계정에 남은 값(이메일을 안 보낸 요청은 지금 값, 소셜 계정이 지우면 `null`)이라, 클라이언트는 추측하지 않고 이 값으로 프로필 캐시의 계정 이메일·번호를 맞춘다.

### 계정 이메일 변경

`PATCH /me/profile`은 이메일을 **입력만으로 바꾸지 않는다.** 새 주소의 메일함을 증명한 `emailChangeToken`이 있어야 바뀐다(소셜 계정의 연락 이메일도 같다). 이메일 로그인을 더하는 [`/auth/link/email/*`](./auth.md#adding-an-email-login-to-a-social-account)와 같은 모양의 2단계다. 두 단계 모두 `V1AuthGuard`, 응답은 `200`.

1. `POST /me/email-change/request { email }` — 새 주소(`normalizeEmail`: 앞뒤 공백 제거·소문자)로 6자리 인증번호를 보낸다. 메일은 전용 문구("이메일 변경 인증번호")다. 응답 `{ sent: true, maskedTarget, expiresInSeconds: 300, resendAvailableInSeconds: 30 }`(`devCode`는 dev-echo가 허용하는 시험용 주소에서만). 레이트 리밋 5/분.
2. `POST /me/email-change/verify { code }` — 이 계정이 같은 목적으로 받은 가장 최근 코드를 대조해 소비하고 `{ emailChangeToken, expiresInSeconds: 600 }`을 준다. 레이트 리밋 10/분.
3. `PATCH /me/profile { …, email, emailChangeToken }` — 토큰이 그 주소·이 계정의 것일 때만 바뀐다.

- **request 가 거절하는 것**(메일 발송 전): 활성이 아닌 계정 `403 PERMISSION_DENIED`; **모든 계정**(비밀번호·소셜 구분 없이)은 30분보다 오래된 세션이면 `403 RECENT_LOGIN_REQUIRED`(`details: { maxAgeSeconds: 1800 }`, 메시지 "이메일을 바꾸려면 다시 로그인해 주세요.") — 비밀번호 계정은 이 주소가 로그인 ID라서, 소셜 계정은 인증된 이메일이 카카오·Apple 자동 연결의 조건이라 세션을 탈취한 쪽이 자기 메일함을 "인증된 이메일"로 만들어 영구 접근 수단을 붙이는 길을 막기 위해서다. 이 검사는 계정 조회·메일 발송보다 먼저다; 지금 계정의 이메일과 같은 주소 `400 EMAIL_UNCHANGED`; 다른 계정이 `v1_users.email` 또는 이메일 로그인 키로 쓰는 주소 `409 EMAIL_CONFLICT`(그 계정에 대해 다른 말은 하지 않는다); 메일을 보낼 수단이 없으면 `503 EMAIL_SEND_UNAVAILABLE`.
- **코드**는 `/verification/*`·`/auth/link/email/*`와 같은 장치다: 5분 유효, 시도 5회(`VERIFICATION_CODE_MISMATCH`·`VERIFICATION_TOO_MANY_ATTEMPTS`), 없거나 만료면 `400 VERIFICATION_NO_PENDING`, 같은 주소 재발송 쿨다운 30초(`VERIFICATION_RESEND_COOLDOWN`), 24시간 발송 상한 주소당 5·계정당 10(`429 VERIFICATION_SEND_QUOTA_EXCEEDED`; 쿨다운·상한은 코드 목적과 무관하게 센다), 메일 발송 실패 `503 EMAIL_SEND_FAILED`(코드를 남기지 않아 바로 다시 받을 수 있다).
- **목적 분리**: 이 코드는 `purpose = email_change`로 저장된다. `verify`는 `/verification/email/request`의 연락처 코드나 `/auth/link/email/request`의 로그인 연결 코드를 받지 않고(`400 VERIFICATION_NO_PENDING`), 그 둘도 이 코드를 받지 않는다. 이 코드를 새로 요청해도 다른 목적의 대기 코드는 그대로 쓸 수 있다.
- **`emailChangeToken`**: 무상태, 세션 시크릿으로 서명(`profile/email-change-token.ts`, `verification/account-email-proof.ts`), 10분, 계정(키 다이제스트, id 아님)과 주소에 묶인다. 다른 주소·다른 계정·만료·다른 증명 토큰은 통하지 않는다. 에러 로그에서는 마스킹 키다(`common/logging/mask-sensitive.ts`).
- **저장 규칙**(`updateMe`): 이메일이 **실제로 바뀔 때만** 토큰을 요구한다 — 같은 주소(대소문자·공백만 다른 것 포함)를 다시 보내거나 필드를 빼면 토큰이 필요 없다. 토큰이 없거나 다른 주소·다른 계정의 것이면 `400 EMAIL_CHANGE_PROOF_REQUIRED`이고, 이 검사는 주소 충돌 확인보다 **먼저**라 증명 없는 호출자는 누가 그 주소를 쓰는지 알 수 없다. 이메일을 지우는 저장(소셜 계정의 연락 이메일 비우기)은 새 주소를 주장하지 않으므로 토큰 없이 허용하고 `emailVerifiedAt`을 비운다(비밀번호 계정은 지울 수 없다).
- **바뀔 때 한 트랜잭션에서**: 이메일 로그인 키와 같은 advisory lock을 잡고 충돌을 다시 확인한다(그 사이 다른 계정이 가져갔으면 `409 EMAIL_CONFLICT`; 가입처럼 락을 안 잡는 경로는 유니크 인덱스 위반을 `EMAIL_CONFLICT`로 바꾼다); `v1_users.email` = 새 주소, `emailVerifiedAt` = 지금(방금 메일함을 증명했다); 비밀번호 계정은 활성 이메일 신원의 `providerUserKey`·`email`도 새 주소(로그인 ID가 같이 옮겨 간다); `v1_status_change_logs` 한 행(`user`, 사유 `email_changed`); 소유자에게 `email_changed` 보안 알림(targetType `system`, 딥링크 `/my/settings`, 본문에 가린 새 주소 — 알림 설정과 무관하게 변경과 같은 트랜잭션에서 남기고 푸시는 커밋 뒤).
- **한계**: 다른 기기의 세션은 끊지 않는다(`sessionEpoch` 불변). 옛 주소로 보내는 메일은 없다(알림함 보안 알림만).

오류: `401 UNAUTHENTICATED`; `403 PERMISSION_DENIED`; `403 RECENT_LOGIN_REQUIRED`(request, 모든 계정); `400 VALIDATION_ERROR`(주소·6자리 코드); `400 EMAIL_UNCHANGED`; `409 EMAIL_CONFLICT`; `400 VERIFICATION_NO_PENDING` / `VERIFICATION_CODE_MISMATCH` / `VERIFICATION_TOO_MANY_ATTEMPTS` / `VERIFICATION_RESEND_COOLDOWN`; `429 VERIFICATION_SEND_QUOTA_EXCEEDED`; `409 ALREADY_PROCESSED`(병렬 호출이 먼저 쓴 코드); `503 EMAIL_SEND_FAILED` / `EMAIL_SEND_UNAVAILABLE`; `400 EMAIL_CHANGE_PROOF_REQUIRED`(저장).

> 배포 순서: 이 계약이 서버에 들어가면 토큰 없이 이메일을 바꾸는 옛 프로필 화면은 `400 EMAIL_CHANGE_PROOF_REQUIRED`를 받는다. 이메일을 건드리지 않는 저장은 영향이 없다. 화면(2단계 입력)과 같은 배포로 나간다.

## 활동·공개 프로필

- `GET /me/activity-summary`는 `totals: { activityCount, teamCount, mannerScore }`와 `monthly: { matchCount, mannerScore, winRate }`를 반환한다.
  `monthly.matchCount`(이번 KST 달에 끝난 개인 매치 참가 + 현재 공식 리비전의 팀매치 출전)는 홈 `GET /home` 의
  `summary.monthlyMatches` 와 같은 함수(`profile/activity-counts.ts` `countMonthlyGames`)로 센다 — 두 화면의 "이번 달 경기"가
  갈리지 않게 한다(Task 180 F85). 홈의 신청 대기는 숫자에 더하지 않고 `summary.pendingLabel`("대기 중인 신청 N건")로 싣는다.
- `GET /users/:userId/public-profile`은 optional auth이며 active/non-deleted 사용자만 반환한다.
- 공개 응답은 `userId`, `displayName`, `nickname`, `profileImageUrl`, `bio`, 공개 명단의 `teams`, `recentActivity`, `playerCard`, `reputation`, `activitySummary`를 포함한다. email, phone, birthDate, gender, realName은 공개하지 않는다. `displayName`은 공개 닉네임에서만 파생되며 `realName`에서 파생되지 않는다.
- `playerCard`는 카드 숨김을 켜면 `null`이다. 카드가 있으면 `stats[].value`와 `overall`은 1~99 능력치 점수이며 실제 골·도움 개수가 아니다. `records: { appearances, goals, assists } | null`은 카드와 동일한 공식 결과/신원 연결/공개 동의 게이트를 통과한 원본 집계다. 공개 동의가 없으면 `records=null`이며, 1~2경기로 골·도움 능력치가 잠겨 있어도 동의한 원본 집계는 반환한다. `appearances`는 gameId 기준 중복 제거 수다. 본인/타인 모두 같은 카드 계약을 쓰며, 본인 기록 목록의 동의 우회를 카드 원본 집계에 적용하지 않는다. 구 API에 `records` 필드가 없으면 클라이언트는 원본 수치를 추정하거나 0으로 표시하지 않는다.
- `reputation`은 `mannerScore`, `reviewCount`, `trustState`에 더해 `highlight`(`tagCode`, `label`, `rate`
  0-1, `reviewCount`)를 포함한다. `highlight`는 `mannerScore`와 같은 리뷰 중 가장 많이 공개된 태그이며,
  서로 다른 리뷰어 3명 미만이면 `null`이다(2명 이하 평가로 비율을 단정하지 않기 위함). `GET
  /teams/:teamId/reviews`도 팀에 대해 같은 `highlight`를 반환한다.
- 공개 `activitySummary`는 누적 match/team/review 수와 이번 달 match/team join/review 수를 구분한다.
- 사용자가 선택하는 프로필 공개 범위 설정은 v1 계약에 없다 — 클라이언트는 공개 프로필 데이터를
  "필드 단위로 공개 안전"하다고 취급해야지, 사용자가 고른 공개 상태로 취급하면 안 된다.

## 설정·선호

### `GET/PATCH /me/settings`

- 조회 응답은 `account`, `profile`, `notifications`, `marketingConsent`, `alimtalk`를 반환한다.
  `marketingConsent`는 `{ marketingEnabled, consentedAt, source: 'signup'|'settings'|null, nextReconfirmDueAt }`다.
  `notifications.marketingEnabled`와 `marketingConsent.marketingEnabled`는 같은 값이고, 동의 기록 없이 켜져만 있던 옛 행은 `false`다.
- 조회 응답의 `alimtalk`는 `{ available, maskedPhone, hasPushDevice }`다(수정 응답에는 없다).
  - `available`: 카카오 알림톡이 이 회원에게 켜져 있다(서버 설정 `SOLAPI_KAKAO_*` 가 모두 있고, alpha 허용 목록이 있으면 회원 번호가 그 안에 있다). 꺼져 있으면 나머지도 중립값(`null`·`false`)이고 DB 를 더 조회하지 않는다.
  - `maskedPhone`: 인증된 번호를 가린 `010-****-1234`. 번호가 없거나 인증 전이거나 알림톡을 받을 수 없는 계정(정지·탈퇴 대기·삭제)이면 `null`.
  - `hasPushDevice`: 웹 푸시 구독이나 이 환경의 회수되지 않은 앱 기기가 하나라도 있다.
  - 화면은 세 조건(`available`, `maskedPhone` 있음, `hasPushDevice` 없음)이 모두 맞을 때만 알림 설정에 알림톡 안내를 보인다. 설정·알림 규칙은 `docs/ops/kakao-alimtalk.md`.
- `UpdateSettingsDto.notifications`의 선택 boolean 필드: `activityEnabled`, `matchEnabled`, `teamEnabled`, `teamMatchEnabled`, `chatEnabled`, `noticeEnabled`.
  `marketingEnabled`는 받지 않는다(400) — 아래 `PUT /me/marketing-consent`로만 바꾼다.
- 사용자 화면의 경기·대회 스위치는 `matchEnabled`, `teamMatchEnabled`, `activityEnabled`를 함께 갱신한다.
- 수정 응답은 `{ profile, notifications, updatedAt }`이다.

### `PUT /me/marketing-consent`

```json
{ "enabled": true }
```

- 광고성 정보(앱 푸시 광고) 수신 동의·철회. active 계정만(그 밖은 `403 PERMISSION_DENIED`).
- 바뀔 때만 `v1_marketing_consent_events`에 `granted`/`withdrawn`(source `settings`)를 남기고, 알림 설정의
  `marketingEnabled`·`marketingConsentedAt`·`marketingConsentSource`를 같은 트랜잭션에서 맞춘다. 같은 값을 다시 보내면
  아무것도 남기지 않는다.
- 바뀌면 처리 결과(일시·내용)를 알림함에 남기고 푸시한다(`marketing_consent_granted`/`_withdrawn`, 알림 설정과 무관).
- 동의하면 동의일 기준 2년마다(만료 30일 전 10:00 KST) 확인 안내가 예약된다(outbox `MARKETING_CONSENT_RECONFIRM`).
  철회하면 예약된 안내는 실행 때 스스로 끝난다. 가입 때 동의한 약관 문서(`signup_marketing`)가 있으면 철회 때
  그 약관 기록에 `revoked`를 덧붙인다.
- 응답 `data`: `{ marketingEnabled, consentedAt, source, nextReconfirmDueAt, processedAt }`.

### `PATCH /me/regions`

```json
{
  "regionId": "uuid"
}
```

- active 2단계 지역만 허용한다.
- 기존 대표 지역을 해제한 뒤 요청 지역을 대표로 upsert한다.
- 성공 응답은 `{ region: { regionId, name }, updatedAt }`이다.

### `PATCH /me/preferences`

```json
{
  "sports": [
    { "sportId": "uuid", "levelId": "uuid" }
  ],
  "regions": [
    { "regionId": "uuid", "primary": true }
  ]
}
```

- `sports[].sportId`, `regions[].regionId` 중복은 허용하지 않는다.
- `regions[].primary=true`는 최대 1개다. 하나도 없으면 첫 지역이 대표가 된다.
- 요청 배열은 기존 선호를 대체하는 전체 동기화 계약이다.
- 성공 응답은 정규화된 `sports`, `regions`, `updatedAt`이다.

## 탈퇴 요청과 운영자 불변식

`POST /api/v1/me/withdrawal-request` body:

```json
{
  "reason": "서비스를 더 이상 이용하지 않음"
}
```

- `reason`은 선택 문자열 또는 null, 최대 500자다.
- 현재 `accountStatus=active`인 사용자만 `withdrawal_pending`으로 전이할 수 있다.
- 서비스는 사용자 행을 `FOR UPDATE`로 잠근 뒤 최신 계정 상태와 운영자 상태를 다시 확인하고, 상태 변경·활성 멤버십/로스터 정리·웹 Push 구독 삭제·네이티브 Push 기기 revoke·`V1StatusChangeLog` 기록을 같은 트랜잭션에서 처리한다.
- active 운영자는 이 self-service 경로로 사용자 계정을 비활성화할 수 없다. owner가 먼저 운영자 접근을 revoke해야 하며, 위반하면 `403 ADMIN_WITHDRAWAL_FORBIDDEN`이다.
- 진행 중(`recruiting`·`closed`, 삭제되지 않은) 매치에 `active` 참여 행이 있으면 `409 WITHDRAWAL_BLOCKED_ACTIVE_MATCH`이고, 팀 관리 권한(owner·manager)이 있으면 `409 WITHDRAWAL_BLOCKED_TEAM_AUTHORITY`다. 매치 쪽이 먼저 판정된다. 호스트의 매치와 참가한 매치는 다른 목록에 나와서 매치 거절은 `details: { roles: ("host" | "participant")[] }` 를 싣는다 — 막고 있는 참여 행의 역할(중복 없이, `host` → `participant` 순). 클라이언트는 `host` 이면 만든 매치(`/my/matches/created`), `participant` 이면 신청·참여 매치(`/my/matches/joined`)로 보낸다.
- 성공 응답은 `{ userId, accountStatus: "withdrawal_pending", requestedAt }`이다.
- 탈퇴 요청이 성공하면 응답과 함께 `teameet_v1_session` 쿠키를 만료한다. 요청이 거부되거나 실패하면 세션 쿠키는 유지된다.
- 서버 트랜잭션이 성공한 뒤 해당 사용자의 모든 실시간 user-room 연결을 끊는다. 탈퇴 대기 계정의 새 연결은 handshake에서 거부한다. 트랜잭션이 실패하면 기존 연결을 유지한다.
- DB commit 이후 연결 해제가 실패하면 원인을 오류 로그에 남기고 이미 확정된 탈퇴 상태와 성공 응답은 보존한다. 연결 인증 중 탈퇴가 진행되는 경우를 막기 위해 user-room 합류 직후에도 최신 계정 상태를 확인한다.
- 탈퇴 요청이 성공하면 Apple 토큰 폐기에 이어 카카오 쪽 연결 해제(`POST https://kapi.kakao.com/v1/user/unlink`, 카카오 로그인 행마다 한 번)를 요청한다. 응답을 기다리지 않고, 카카오가 거절하거나 응답하지 않아도 탈퇴 결과와 응답은 그대로 성공이다. `KAKAO_ADMIN_KEY` 가 없으면 요청 없이 경고 로그만 남긴다. 연결을 끊으면 같은 계정으로 다시 로그인할 때 카카오 동의 화면을 한 번 더 거친다. 결과가 `refused`(그 밖의 4xx)·`failed`(5xx·시간 초과·네트워크 오류)이면 `V1StatusChangeLog` 에 `targetType=auth_identity`, `toStatus=provider_unlink_failed`, `reason=withdrawal_request:<결과>` 한 줄이 남는다(카카오 회원번호는 기록하지 않는다). 실패분을 다시 부르는 작업은 없다. 카카오가 「이미 연결되지 않음」(-101)·「휴면이거나 없는 계정」(-103)으로 답하면 성공으로 센다.
- 웹 클라이언트는 성공 즉시 세션 힌트·사용자 캐시·소켓을 정리하고 기기의 Push 구독 해제를 시작한다. 서버 트랜잭션이 웹 Push 행을 이미 삭제했으므로 브라우저는 추가 삭제 API를 호출하지 않는다. 구독 해제가 끝나면 `/login` 문서를 새로 열며, 응답이 멈추면 1.5초 타이머가 이동을 실행한다. 이동까지 재요청 버튼은 잠기고, 요청 중 화면을 떠나도 성공 정리는 이어진다. 로컬 정리 실패는 경고로 기록하며 서버의 성공 결과를 탈퇴 실패로 바꾸지 않는다. 로그인 진입 시 만료된 세션을 정리하다 저장소 오류가 발생해도 경고를 기록한 뒤 로그인 폼을 표시한다.
- 탈퇴 응답이 유실되거나 5xx이면 1.5초 제한의 실제 세션 확인을 수행한다. 재시도가 계정 이용 제한 403 `PERMISSION_DENIED`로 거부되어도 같은 확인을 수행하여, 첫 확인 이후 늦게 commit된 탈퇴를 처리한다. 유효 세션이면 기존 계정 정보와 오류·재시도 동선을 유지한다. 미인증 401 또는 계정 이용 제한 403 `PERMISSION_DENIED`가 확인되면 제한 시간 안에 로그아웃을 시도하고 브라우저를 게스트 상태로 정리한다. 이 경로는 탈퇴 상태를 확인했다고 표시하지 않는다. 결과를 확인하지 못하면 경고를 기록하고 기존 세션을 보존한다. 로그인 화면은 해당 계정 제한 코드에서도 폼을 표시하되 가입 미완료·약관 재동의 등 다른 403 상태는 구분한다.
- 관리자 최종 삭제 전에는 본인이 `POST /api/v1/auth/withdrawal/cancel`로 요청을 철회할 수 있다(로그인 자격을 확인한 거절 응답의 `details.withdrawalCancelToken`, 10분). 철회는 계정을 `active`로 돌리고 새 세션을 발급하지만, 요청 때 정리된 팀 멤버십·로스터·Push 등록은 되돌리지 않는다. 계약은 [Auth](./auth.md)의 "Taking a withdrawal back"에 있다.
- 탈퇴 요청 후 30일(`WITHDRAWAL_GRACE_DAYS`)이 지나면 서버가 계정을 자동으로 최종 삭제한다(`WithdrawalFinalizationService`, 매시간 실행). 유예 기산 시각은 `targetType=user`, `toStatus=withdrawal_pending`인 가장 최근 `V1StatusChangeLog`이고, 철회 뒤 다시 신청하면 새 신청부터 센다. 계정 행을 `FOR UPDATE`로 잠근 뒤 상태·유예 경과를 다시 확인하므로 API 인스턴스가 여러 개여도 한 번만 삭제한다. 삭제는 운영자 삭제와 같은 코어를 쓰며 상태 로그의 `actorType=system`, `reason=withdrawal_grace_elapsed`로 남는다. 한 번에 최대 20건(`MAX_FINALIZATIONS_PER_RUN`)까지만 삭제하고 남은 기한 경과 계정 수는 보고에 담아 다음 실행으로 넘긴다. 활성 운영자 기록이 있거나, 보관·삭제되지 않은 팀(정지 포함)의 소유자·매니저이거나, 신청 기록이 없거나, 삭제 중 오류가 난 계정은 삭제하지 않고 건너뛴 뒤 운영 Slack(`WITHDRAWAL_FINALIZATION_REPORT` 아웃박스 이벤트)으로 사용자 id와 사유만 알린다. 같은 결과는 하루에 한 번만 알린다. 삭제가 커밋된 뒤 카카오 로그인 행이 있던 계정마다 카카오 연결 해제를 요청한다(`reason=withdrawal_grace_elapsed`, 삭제 전에 읽어 둔 회원번호 사용). 이 작업은 시간 작업이라 응답을 기다리지만(호출 하나는 5초로 묶인다) 결과는 삭제·건너뜀 목록·보고에 영향을 주지 않고, `KAKAO_ADMIN_KEY` 가 없으면 요청 없이 경고 로그만 남긴다. 실패는 탈퇴 신청 때와 같이 `provider_unlink_failed` 한 줄로 남지만 `reason=withdrawal_grace_elapsed:<결과>` 라서 운영자 삭제(`account_deleted:<결과>`)와 따로 센다.
- 운영자 삭제(`DELETE /admin/users/:userId`)는 트랜잭션이 커밋된 뒤 같은 방식으로 카카오 연결 해제를 요청한다(`reason=account_deleted`). 삭제는 로그인 행의 키를 `deleted:` 값으로 바꾸므로 카카오 회원번호는 삭제 전에 읽어 두며, 관리자 응답에는 싣지 않는다. 삭제 뒤의 실패는 회원번호가 남지 않아 다시 부를 수 없다. 30일 유예 뒤 자동 삭제 시점에도 한 번 더 요청하므로, 신청 때 호출이 실패한 계정이나 키가 없던 때 신청한 계정도 삭제 시점에 다시 시도된다. 남는 한계는 두 가지다. 삭제 시점의 요청이 실패하면 회원번호가 없어 다시 부를 수 없고, 삭제 시점에도 키가 없으면 카카오 연결이 끊기지 않은 채 삭제된다.
- 관리자 최종 삭제는 FCM/APNs 토큰과 웹 Push endpoint를 영구 제거하고, 프로필의 실명·생년월일·성별·표시 지역 및 활동 지역·선호 종목·검색 기록·인증 토큰·캘린더 구독·위젯 토큰(`v1_access_tokens`, 위젯 실시간 카드 푸시 토큰 포함)·카카오/Apple 가입 중 임시 보관한 프로필(`draftJson`)을 삭제 또는 비식별화한다. 이 목록은 운영자 최종 삭제와 탈퇴 유예 만료 삭제, 미완료 가입 정리가 함께 쓴다. 완료 경기·결제·분쟁·감사 기록처럼 별도 보관 근거가 있는 데이터는 해당 정책을 따른다.

## Permission / Error Rules

- `/me/*` 프로필·설정·탈퇴 경로는 `V1AuthGuard` 인증이 필요하다.
- public profile은 `OptionalV1AuthGuard`를 사용한다.
- active가 아닌 계정의 mutable 작업은 `403 PERMISSION_DENIED`다.
- active admin 탈퇴 요청은 `403 ADMIN_WITHDRAWAL_FORBIDDEN`이다.
- 없는/비활성/삭제 사용자의 공개 프로필은 `404 NOT_FOUND`다.
- DTO에 없는 필드는 전역 `whitelist + forbidNonWhitelisted` 정책에 따라 거부된다.

## Frontend Mapping Notes

- 프론트의 profile/settings/preferences/withdrawal 호출은 `apps/v1_web/src/hooks/use-v1-api.ts`의 실제 `/me/*` 경로를 기준으로 한다.
- 내 프로필과 공개 프로필은 응답 shape가 다르므로 동일한 완전 타입으로 가정하지 않는다.
- `PATCH /me/preferences`는 partial patch가 아니라 전체 배열 교체이므로 현재 선택 전체를 전송한다.

## Source References

Public activity summary integration (2026-08-20):

- The totals response distinguishes match, tournament, team, and review
  counts. The monthly response distinguishes match, tournament, team join,
  and review counts.
- `matchCount` counts distinct games and `tournamentCount` counts distinct
  tournaments, both derived from the same single pass over the viewed user's
  current official tournament participant results. A user who played five
  games in one tournament therefore reads as five games and one tournament.
- Both counts follow the identity link (`V1ParticipantIdentityLinkCurrent`)
  only. Unlike `GET /users/:id/records`, they are aggregate counts and are
  **not** filtered by the per-user record consent gate; keep that in mind
  before treating either number as consent-scoped.

- `apps/v1_api/src/profile/profile.controller.ts`
- `apps/v1_api/src/profile/profile.service.ts`
- `apps/v1_api/src/profile/dto/profile.dto.ts`
- `apps/v1_web/src/hooks/use-v1-api.ts`
- `apps/v1_web/src/types/api.ts`
