# 로깅 통합 + GA4 분석 도입 — 설계

- 작성일: 2026-07-18
- 대상 스택: `apps/v1_api` (NestJS), `apps/v1_web` (Next.js) — 실제 프로덕션 배포 대상(`deploy/docker-compose.prod.yml`: `v1_postgres`/`v1_api`/`v1_web`/`nginx`)만 포함. legacy `apps/api`/`apps/web`은 배포되지 않으므로 스코프 제외.
- Base 브랜치: `dev`. 워크트리 분할로 병렬 작업.

## 배경 / 현재 상태

- 백엔드: NestJS 기본 `Logger` 콘솔 출력뿐. `AllExceptionsFilter`(`apps/v1_api/src/common/filters/http-exception.filter.ts`)는 **비-HttpException(500)만 로깅**하고, 4xx 비즈니스 에러(`VALIDATION_ERROR` 등 도메인 에러)는 전혀 로깅되지 않음.
- 프론트엔드: 에러 캡처/전송 인프라 전무. `global-error.tsx`는 사용자에게 재시도 UI만 보여주고 어디에도 리포트하지 않음. `extractErrorMessage()`로 토스트에 노출되는 API 에러도 어디에도 기록되지 않음.
- GA4/analytics: 코드베이스에 전혀 없음(과거 admin 화면의 "GA" 문자열 매치는 오탐 — 실제로는 무관한 주석).
- 쿠키/추적 동의 배너: 없음. 가입 약관에만 일반 동의 문구가 녹아 있음(사용자 확인 — 별도 배너 없이 진행).
- 프로덕션 인프라: EC2 단일 서버 docker-compose. 외부 에러추적 SaaS(Sentry 등) 미도입 상태 유지(사용자 결정 — 자체호스팅 구조화 로그로 진행, 외부 계정 의존 0).

## 결정 사항 (사용자 확정)

1. GA4 Measurement ID는 아직 없음 → **env var로만 주입**, 미설정 시 완전 no-op으로 준비. 실제 GA 속성 생성은 사용자가 추후 진행.
2. 에러 수집은 **자체호스팅 구조화 로그**(pino, JSON, stdout). 외부 SaaS(Sentry 등) 도입하지 않음.
3. GA 추적 동의 배너는 **생략**. (법무 검토는 코드 작업 범위 밖 — 별도 트랙)

## 아키텍처

### 1. 백엔드 구조화 로깅 (`apps/v1_api`)

- `nestjs-pino` 도입: `app.useLogger(app.get(Logger))`로 NestJS 전역 로그(부트스트랩 로그 포함)를 JSON 구조화 출력으로 전환. 요청마다 `req.id`(requestId) 자동 부여 → 프론트 에러 리포트와 상관관계 추적 가능하도록 응답 헤더/에러 바디에 `requestId` 포함 검토.
- `AllExceptionsFilter` 보강:
  - HttpException(4xx)도 **warn 레벨로 로깅** — `{ code, statusCode, route, method, userId?, message }`. 현재 완전히 로깅되지 않는 구멍을 메움.
  - 500(비-HttpException)은 기존처럼 error 레벨 + stack.
  - `userId`는 `req.headers['x-v1-user-id']` 또는 인증된 `req.user`에서 추출(있을 때만, 없으면 생략 — PII 최소화).
- 로그 레벨: `LOG_LEVEL` env var (`debug` dev 기본값 / `info` prod 기본값).
- 출력: stdout (JSON) → Docker 기본 `json-file` 드라이버가 수집 → `docker logs v1_api`로 조회.
- **로그 로테이션**: `deploy/docker-compose.prod.yml`의 `v1_api`/`v1_web` 서비스에 `logging: driver: json-file, options: { max-size: "10m", max-file: "5" }` 추가. 로테이션 미설정 시 EC2 디스크가 무제한으로 참(기존 host-starvation 사고 재발 방지 — 인프라 세이프가드로 필수 포함).

### 2. 프론트엔드 에러 캡처 (`apps/v1_web`)

- 신규 엔드포인트 `POST /v1/logs/client-error` (BE, `apps/v1_api`):
  - 인증 불필요(로그인 페이지 등 비로그인 상태 에러도 잡아야 함), `@Throttle` 적용(예: `20/60s`, `HostThrottlerGuard` 없이 IP 기준 — 로그인 전이라 userId 트래킹 불가하므로 push-subscribe와 다르게 IP 또는 세션ID 기준).
  - Body DTO: `{ message: string, stack?: string, url: string, userAgent?: string, level: 'error'|'warn', context?: Record<string, unknown> }` — `class-validator`로 길이 제한(과도한 payload 방어, 예: message/stack 각 4000자 cap).
  - 동일 pino 파이프라인에 `[client]` 태그로 적재.
- 프론트 캡처 지점 3곳 (신규 `lib/client-error-reporter.ts`):
  1. `lib/api-client.ts`의 `v1Api()` — `catch` 블록에서 `V1ApiError` 발생 시(4xx/5xx 응답 또는 파싱 실패) fire-and-forget으로 리포트 후 기존처럼 rethrow. **이게 "사용자에게 노출되는 API 에러 전부"를 잡는 단일 진입점**(개별 화면마다 후킹할 필요 없음).
  2. `window.addEventListener('error', ...)` / `window.addEventListener('unhandledrejection', ...)` — `providers.tsx`에서 마운트 시 1회 등록.
  3. `global-error.tsx` — `useEffect`로 마운트 시 에러 리포트(React 렌더 예외).
  - 무한루프 방지: 리포터 자체 요청 실패는 `console.debug`만(재귀 리포트 금지), 5xx 폭주 방지용 클라이언트 사이드 rate-limit(예: 같은 message 10초 내 1회로 dedupe).

### 3. GA4 기반 통합 (`apps/v1_web`)

- `NEXT_PUBLIC_GA_MEASUREMENT_ID` env var. 미설정 시 스크립트 자체를 로드하지 않음(완전 no-op — 기존 `WebPushService` graceful-disable 패턴과 동일 철학).
- `next/script`(`strategy="afterInteractive"`)로 gtag.js 로드. 별도 `@next/third-parties` 의존성 추가하지 않음(경량화).
- `GoogleAnalytics`가 초기 `config`를 한 번 큐에 넣고, GA4 향상된 측정의 페이지 로드·브라우저 방문 기록 측정이 `page_view`를 보낸다. 별도 수동 `page_view`는 중복을 만들므로 보내지 않는다. 운영 스트림의 두 옵션이 켜져 있음을 2026-10-12 실제 UI에서 확인했다.
- `lib/analytics.ts`: 단일 공개 API.
  ```ts
  export function trackEvent(name: string, params?: Record<string, string | number | boolean>): void
  ```
  `window.gtag`가 없으면(=ID 미설정) 즉시 return하는 no-op. GA 이벤트와 백엔드 구조화 로그는 **완전히 분리된 시스템** — 이벤트를 백엔드에 이중 적재하지 않음(단순성 우선).

### 4. GA 이벤트 택소노미

GA4 명명 규칙(snake_case) 준수. 카테고리별 이벤트 카탈로그:

**계정**
- `sign_up_start { method }` / `sign_up_complete { method, sportType? }`
- `login { method }` / `login_failed { method, reason }`
- `login_start { method, login_path, sdk_ready? }` — 카카오 로그인 버튼을 누를 때마다 한 번. `login_path` 는 `talk`(카카오톡으로 넘어가는 간편로그인) / `sdk_account`(SDK 가 여는 카카오계정 화면) / `account_url`(인가 주소로 직접 이동) / `native`(앱 셸의 네이티브 토큰) 중 하나이고, `sdk_ready`(boolean)는 탭 시점에 SDK 가 이미 준비돼 있었는지이며 `native` 에서는 보내지 않는다. state·경로·오류·주소는 보내지 않는다. `login_path`·`sdk_ready` 는 맞춤 측정기준으로 등록하기 전에는 이벤트 수만 보인다.
- `logout {}`
- `session_expired { gate, app_shell }` — 이 브라우저에 로그인 표시가 켜져 있는데 서버가 401 로 답해 웹이 표시를 지울 때 한 번. `gate` 는 먼저 본 자리로 `app_gate`(앱 전체 문지기) / `require_auth`(보호 화면) / `entry_gate`(로그인 진입 화면) / `chat_room`(채팅방) 중 하나이고, `app_shell` 은 `ios` / `android` / `web` 이다. 사용자·주소·돌아갈 경로·오류 내용은 보내지 않는다. 직접 로그아웃·탈퇴, 401 이 아닌 실패, 표시가 꺼져 있던 방문자는 보내지 않는다. 브라우저 저장소 정리로 표시가 먼저 사라진 사람은 빠지고, 비밀번호 재설정이나 다른 기기 로그아웃처럼 계정 쪽에서 끊긴 경우는 같은 숫자에 섞인다. `gate`·`app_shell` 은 맞춤 측정기준으로 등록하기 전에는 이벤트 수만 보인다.

**온보딩**
- `onboarding_step_complete { step, sportType? }`
- `onboarding_complete {}`

**유입/탐색**
- `landing_cta_click { cta }`
- `search { queryLength, resultCount, domain }` — 실제 전송 필드는 `query`가 아니라 `queryLength`(문자 길이, PII 방지)다. `domain`은 검색 결과가 있었던 도메인들을 결과 칸의 순서대로 콤마로 join한 문자열(`tournament`/`match`/`team_match`/`team`/`league` 중 0개 이상 조합, 전부 0건이면 빈 문자열 — `league`는 리그 발견성 감사, Task 153 Wave 3에서, `tournament`는 2026-12-21 통합검색에 「대회」 묶음이 생기며 추가). 이전 값에는 `tournament`가 없었으므로 그 값이 없는 조합의 순서는 그대로다 (구현: `apps/v1_web/src/components/search/search-experience.tsx`의 `trackEvent('search', { queryLength, resultCount, domain })`)
- `home_view {}`
- `home_navigation_click { destination, destination_type }` — 홈에서 내부 링크를 누른 이동 의도. `destination`은 정해진 경로 종류만, `destination_type`은 `list`/`detail`/`create`/`page`만 보낸다. ID·이름·링크 문구·쿼리·해시는 보내지 않는다. 가입·신청 완료 지표로 사용하지 않는다.

2026-10-12 운영 GA4(속성 448147119)에 `cta`, `destination`, `destination_type`을 이벤트 범위 맞춤 측정기준으로 등록했다. `teameet-prod`만 포함하는 저장된 비교 **운영 사이트만 · teameet-prod**를 사용하면 같은 속성의 `alpha-teameet` 데이터가 섞이지 않는다. 이 설정은 기존 데이터를 삭제하거나 재수집하지 않는다. 새 홈 클릭 이벤트는 코드 배포 후부터 수집된다.

**매칭(개인)**
- `match_view { matchId, sportType }`
- `match_join_complete { matchId, sportType }`
- `match_leave { matchId }`
- `match_create_complete { sportType }`

**팀**
- `team_create_complete { sportType }`
- `team_apply_complete { teamId }`
- `team_application_accept { teamId }` / `team_application_reject { teamId }`

**팀매칭**
- `team_match_create_complete {}`
- `team_match_apply_complete { teamMatchId }`
- `team_match_check_in { teamMatchId }`
- `team_match_result_submit { teamMatchId }`
- `team_match_evaluate_complete { teamMatchId }`

**대회**
- `tournament_view { tournamentId }`
- `tournament_apply_complete { tournamentId }`
- `tournament_share { channel }`

**인게이지먼트**
- `chat_room_start { type }` (direct|team_match)
- `review_submit { targetType }`
- `notification_click { type }`
- `push_subscribe_complete {}`
- Android 앱 알림 안내 창: `push_prompt_view` · `push_prompt_accept` · `push_prompt_defer` · `push_prompt_open_settings` `{ attempt, permission }`, `push_prompt_result { attempt, permission, outcome }` (`attempt` 몇 번째로 물었는지, `permission` default|granted|denied, `outcome` enabled|denied|failed)

#### 버튼 클릭 (2026-12-20 사용자 결정: B안 · 이름=C · 값=b)

이름표가 붙은 버튼만 기록한다. 버튼에 `{...gaClick('<control>', { option, position, section })}`(`lib/click-analytics.ts`)를 펼쳐 붙이면, `GoogleAnalytics` 가 등록한 문서 전체 클릭 감시자(capture 단계) 하나가 이벤트를 보낸다. 이름표 목록·허용 값·화면 이름이 모두 `lib/click-analytics.ts` 한 곳에 있다.

- 신청·만들기를 **시작하는** 버튼은 자기 이름으로 보낸다(주요 이벤트 지정용): `match_create_start` · `match_apply_start` · `team_match_create_start` · `team_match_apply_start` · `team_create_start` · `team_join_start { option: signed_in|signed_out }` · `tournament_apply_start { option: first|retry }`. 모두 `screen` 을 함께 보낸다.
- 나머지는 `ui_click { screen, control, option?, position?, section? }` 하나다. `control` 은 필터·탭·카드·더 보기·공유·채팅 전송 등 등록된 이름, `option` 은 등록된 값(종목 키, 탭 이름, 필터 **종류**)만, `position` 은 목록 카드 순서·신청 단계 번호(1~500 정수), `section` 은 카드가 놓인 곳이다.
- `screen` 은 주소를 정해진 화면 이름(`team_matches`·`team_detail`…)으로 바꾼 값이고, 주소·ID 는 보내지 않는다. 어드민·대회 운영 콘솔(`/admin`·`/tournament-ops`)은 보내지 않는다.
- 목록에 없는 이름·값은 버린다. 이름·연락처·입력한 글·채팅 내용·내부 ID 는 보내지 않는다. GA 가 금액용으로 예약한 `value` 는 쓰지 않는다.
- 값이 바뀔 때만 의미가 있는 것(정렬 `<select>`, 쪽 번호, 대회 필터의 「결과 보기」처럼 검증을 통과해야 적용되는 것)은 클릭이 아니라 `trackControl()` 로 그 순간에 보낸다. 입력칸(날짜·금액)은 기록하지 않는다.
- 등록된 이름이 어느 화면에도 붙어 있지 않으면 `click-analytics.test.ts` 가 실패한다(버튼에서 이름표가 빠진 것을 잡는다).
- `search` 이벤트에는 `search_source`(`typed` 직접 입력 / `recent` 최근 검색어 칩 / `url` 주소로 들어옴)를 더한다.
- 검색어 자체는 GA 향상된 측정의 사이트 검색이 `/search?q=` 에서 읽어 `view_search_results { search_term }` 으로 보낸다(2026-12-20 alpha 실측). 인기 검색어는 이 「검색어」 보고서로 본다. 이 경로로는 검색어 원문이 GA 에 남는다 — 이번 변경 전부터 그랬고, 결정 ⑤ a안(원문을 가리는 c안 대신)으로 유지한다. 클릭 이벤트 자체에는 원문을 싣지 않는다.

각 이벤트는 클릭/의도(예: `_click`)와 완료(`_complete`)를 구분해 퍼널 분석이 가능하도록 함. 실패 이벤트(`_failed`)는 계정 도메인에만 우선 적용(가장 분석 가치 높음), 나머지 도메인은 필요 시 후속 확장.

## 워크트리 / Phase 분할 (base: `dev`)

| Phase | 워크트리 | 범위 | 의존성 |
|---|---|---|---|
| 0 | `observability-skeleton` | BE: nestjs-pino, 필터 보강, `/logs/client-error` 엔드포인트, docker-compose 로그 로테이션. FE: GA 로더, `lib/analytics.ts`, `client-error-reporter.ts` 3개 캡처 지점 | 없음(선행) |
| 1 | `ga-events-auth-home` | 계정/온보딩/유입 도메인 `trackEvent` 삽입 | Phase 0 dev 머지 후 |
| 1 | `ga-events-matching` | 매치/팀매칭 도메인 `trackEvent` 삽입 | Phase 0 dev 머지 후 |
| 1 | `ga-events-teams-tournaments` | 팀/대회 도메인 `trackEvent` 삽입 | Phase 0 dev 머지 후 |
| 1 | `ga-events-engagement` | 채팅/알림/리뷰/마이페이지 `trackEvent` 삽입 | Phase 0 dev 머지 후 |

Phase 1의 4개 워크트리는 서로 다른 파일(도메인별 클라이언트 컴포넌트)만 건드리므로 병합 충돌 위험이 낮음. 각 워크트리는 독립 PR(base=`dev`)로 마무리.

## 테스트 계획

- BE: `apps/v1_api/src/**/*.spec.ts` — `AllExceptionsFilter`가 4xx도 로깅하는지(logger spy), `/logs/client-error` 엔드포인트 DTO 검증 + throttle 동작.
- FE: `apps/v1_web/src/**/*.test.{ts,tsx}` — `v1Api()` 에러 발생 시 리포터 호출되는지(fetch mock), `trackEvent()`가 `window.gtag` 없을 때 no-op인지 / 있을 때 올바른 인자로 호출되는지.
- 실제 "동작 확인"은 라이브 스크린샷이 아니라(순수 계측 코드라 시각 변경 없음) 네트워크 탭/콘솔 로그로 이벤트 발화 확인(v1 스택 기동 후 Playwright `read_console_messages`/`read_network_requests` 활용).

## 기술부채 / 리스크

- `LOG_LEVEL`/`NEXT_PUBLIC_GA_MEASUREMENT_ID` 등 신규 env var는 `.env.example`, `configuration.ts`, `docker-compose.prod.yml`, GitHub Actions secrets 경로에 모두 반영(기존 VAPID 선례와 동일 — 운영자가 실제 값 등록은 별도 수동 작업으로 Known Blockers에 기록).
- client-error 엔드포인트는 미인증 공개 API이므로 스팸/남용 방지가 필수 — Throttle + payload 길이 제한을 스코프에 포함(빠뜨리면 보안 리뷰에서 Critical).
- GA 이벤트 파라미터에 PII(이메일, 실명, 전화번호) 절대 포함 금지 — sportType/teamId/matchId 등 식별자만 사용.

## Ambiguity Log

- GA4 실측 ID·GA 속성 자체 생성: 코드 작업 범위 밖, 사용자가 직접 처리(2026-07-18 확인).
- 동의 배너: 이번 스코프에서 생략(2026-07-18 확인). 법무 검토 필요 시 별도 트랙.
