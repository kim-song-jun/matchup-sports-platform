# GA4 회원 식별값(`user_id`) 연결

같은 회원이 휴대폰·PC를 오가며 쓴 흐름을 GA 보고서에서 한 사람으로 묶기 위해, 웹이 GA4 `user_id` 로 회원 **가명 식별값**을 보낸다. 기본은 **꺼짐**이고, 처리방침에 항목이 게시된 뒤에만 켠다(Task 20261219 P1-3, 결정 P13GA=A).

## 무엇이 나가는가

- 서버가 `GET /api/v1/auth/me`(과 로그인·가입 응답)의 `analyticsUserId` 로 회원 id 의 HMAC-SHA256(hex 64자)을 준다. 구현은 `apps/v1_api/src/auth/analytics-user-id.ts`, 계약은 `docs/api/domains/auth.md`.
- 웹은 그 값이 있을 때만 `gtag('set', { user_id })` 를 부르고(`apps/v1_web/src/lib/analytics.ts`), 로그아웃·세션 만료·다른 계정 로그인에서 지우거나 바꾼다. 자동 page_view 는 건드리지 않는다.
- 회원 UUID·이메일·전화번호는 GA 로 가지 않는다. 키 없이는 GA 쪽에서 우리 DB 와 맞춰 볼 수 없다.
- 회원 대리 조회(운영자가 회원 화면을 보는 중)일 때는 값이 항상 `null` 이라 그 탐색이 회원 기록에 묶이지 않는다.

## 환경 변수

| 이름 | 종류 | 기본 | 의미 |
|---|---|---|---|
| `GA_USER_ID_ENABLED` | GitHub repository **variable** | `false` | 정확히 `true` 일 때만 켜진다(대소문자·앞뒤 공백 무시). 비밀이 아니다 |
| `GA_USER_ID_SECRET` | GitHub **production 환경 secret** | 비어 있음 | HMAC 키, 32자 이상. 짧거나 비면 스위치가 `true` 여도 `null` |

- 운영: `.github/workflows/deploy.yml` 의 Sync runtime env 가 Parameter Store 를 거쳐 서버 `.env` 로 옮기고, `deploy/docker-compose.prod.yml` 이 `v1_api` 에만 전달한다. 워커에는 주지 않는다. 키는 승인된 `deploy` job 만 읽도록 `pnpm qa:production-deploy-security` 가 강제한다(저장소 secret 으로 넣으면 `build-images` 도 읽을 수 있으니 환경 secret 으로 넣는다).
- 값이 비어 있으면 동기화가 그 이름을 건너뛰어 서버의 기존 값을 지우지 않는다. 끌 때는 변수를 비우지 말고 `false` 로 둔다.
- 이 저장소와 PR·로그에는 키 값을 적지 않는다. `.env*` 를 읽거나 출력하지 않는다.

## 켜는 순서 (운영)

1. 처리방침 v1.9(#2622)가 **게시되고 효력일이 지났는지** 확인한다. GA 항목에 「회원 식별값(가명 처리된 번호)」가 들어 있어야 한다. 게시 전에는 아래를 하지 않는다.
2. 키를 만든다: `openssl rand -hex 32`(64자). 비밀번호 관리자에 보관하고 터미널 기록·PR·채팅에 남기지 않는다.
3. GitHub 에 `GA_USER_ID_SECRET`(production 환경 secret)과 `GA_USER_ID_ENABLED=true`(repository variable)를 넣는다.
4. 운영 배포를 한다. 동기화 단계가 두 값을 서버 `.env` 에 반영하고 `v1_api` 가 다시 만들어진다.
5. 확인한다.
   - 로그인한 브라우저의 `GET /api/v1/auth/me` 응답에 `analyticsUserId` 가 64자 hex 로 있다. 로그아웃 상태에서는 401 이라 응답 자체가 없다.
   - 같은 화면의 GA `collect` 요청(개발자도구 네트워크)에 `uid=` 가 있고 값이 그 hex 이다. 회원 UUID·이메일·전화번호는 요청 어디에도 없다.
   - 로그아웃 직후의 `collect` 요청에는 `uid=` 가 없다. 다른 계정으로 로그인하면 `uid=` 가 새 값으로 바뀐다.
   - GA 관리 > 보고 ID 가 「혼합」(기본)이면 `user_id` 가 있는 이벤트를 기기 간에 묶는다.

## 끄기·키 교체

- 끄기: `GA_USER_ID_ENABLED` 를 `false` 로 바꾸고 배포한다. 이미 열린 탭은 다음 `/auth/me` 응답(새로고침·재로그인)까지 이전 값을 들고 있을 수 있다.
- 키 교체: 모든 회원의 값이 바뀌어 GA 에서 이전 흐름과 이어지지 않는다. 키가 새어 나갔다면 교체와 함께 필요하면 스위치를 끈다.

## 알아 둘 점

- 새로고침으로 들어온 첫 화면의 page_view 는 `/auth/me` 응답보다 먼저 나가므로 `user_id` 가 붙지 않는다. 그 뒤 이벤트부터 붙는다.
- alpha 는 `deploy/.env` 를 운영자가 직접 관리한다(`docs/ops/vapid-setup.md` 와 같은 방식). alpha 에서 먼저 확인하려면 alpha 서버 `deploy/.env` 에 두 줄을 직접 넣는다. alpha GA 속성은 운영과 따로(`teameet-alpha`)다.
