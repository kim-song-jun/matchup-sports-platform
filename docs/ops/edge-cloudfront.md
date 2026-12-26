# 앞단(CloudFront · 엣지 WAF · 캐시) — 현재 구조와 설정

> **상태(2026-11-29): 운영 · alpha 모두 `CloudFront + 엣지 WAF → 서버(443)` 하나뿐이에요.**
> ALB · 지역 WAF · 대상 그룹 · ALB 보안그룹은 없어요(2026-11-29 삭제).

이 값들은 **이 저장소 코드로 바꿀 수 없어요.** 저장소에 앞단 IaC 가 없고(terraform/cdk/cfn 0건) 배포 스크립트도
앞단을 건드리지 않아요 — AWS 쪽 수동 작업이에요. 그래서 설정이 바뀌면 이 문서를 같이 고쳐요.

---

## 1. 지금 구조

| 항목 | alpha | 운영 |
|---|---|---|
| DNS | `alpha` → alpha CloudFront 배포(A · AAAA 별칭) | apex · `www` → 운영 CloudFront 배포(A · AAAA 별칭) |
| 오리진 | `origin-alpha` A 레코드 → alpha 서버 고정 IP(TTL 3600) | `origin` A 레코드 → 운영 서버 고정 IP(TTL 3600) |
| 앞단 | CloudFront + 엣지 WAF | CloudFront + 엣지 WAF |
| CloudFront 캐시 | **꺼짐**(기본 동작 `Managed-CachingDisabled`) | **켜짐**(3절) |
| 봇 속도 제한 | 엣지 WAF(운영과 같은 웹 ACL, 4절) | 같음 |
| 오리진 응답 대기 | 60초 | 60초 |
| 서버 보안그룹 | 들어오는 것은 CloudFront 오리진 대역(관리형 prefix list)에서 오는 443 한 줄뿐(80 · 22 없음, 서버 접속은 SSM) | 같음 |
| 서버가 죽었을 때 | 502/504 → 안내 페이지(503, S3 `/_edge/*`) | 같음 |

- **엣지 WAF 는 alpha 와 운영 CloudFront 배포가 함께 써요.** 규칙을 넣을 때 alpha 영향도 같이 봐요(4절).
- 캐시 설정은 **운영 배포에만** 넣었고 alpha 는 꺼 두었어요.
- **서버 IP 를 바꾸는 날에는 그 전날 오리진 레코드 TTL 을 300 으로 낮춰 둬요.** TTL 3600 이라 그냥 바꾸면 반영이 최대
  1시간 늦어요. 끝나면 3600 으로 되돌려요.

```mermaid
graph LR
    U["사용자"] -->|"alpha.teameet.co.kr"| CFA["CloudFront + 엣지 WAF<br/>(캐시 꺼짐)"] -->|"origin-alpha · 443"| A["alpha EC2"]
    U -->|"teameet.co.kr · www"| CFP["CloudFront + 엣지 WAF<br/>(캐시 · 봇 제한)"] -->|"origin · 443"| P["운영 EC2"]
```

## 2. 왜 ALB 를 두지 않나

| | ALB 를 둠 | CloudFront 가 서버로 직행(지금) |
|---|---|---|
| 서버가 한 대일 때 | 나눠 줄 곳이 없어요. 경로 규칙도 없고, 상태 검사는 API 만 봐서 웹이 죽은 것은 몰라요 | 같은 일을 해요 |
| 고정비 | ALB 시간·용량 + 전용 공인 IP 2개 + 지역 WAF(엣지 WAF 와 같은 규칙) — 합쳐 월 수십 달러 | 엣지 WAF 하나만 |
| 서버가 죽으면 | 502 를 그대로 봐요 | CloudFront 사용자 지정 오류 페이지(503 안내)가 떠요 |
| 서버가 2대 이상이 되면 | 필요해요 | **ALB 를 새로 만들어야 해요**(코드로 관리하지 않아 손으로 20~30분) |

ALB 는 **같은 역할의 서버가 2대 이상일 때** 필요한 물건이에요. 서버를 늘리게 되면 CloudFront 뒤에 새로 둬요.
단점도 있어요 — 앞단 설정이 AWS 콘솔에만 있어서(코드로 안 남음) 이 문서가 유일한 기록이에요.

## 3. 캐시 설계 (운영 CloudFront 배포)

### 3.1 전제 — 코드로 확인한 것

| 질문 | 답 | 근거 |
|---|---|---|
| 서버가 그리는 HTML 이 로그인 쿠키에 따라 달라지나 | **아니요** | `apps/v1_web/src` 에 `next/headers`(쿠키·헤더 읽기) import 0건. 로그인한 사람의 내용은 브라우저가 API 로 채워요. 이 import 가 생기면 `apps/v1_web/scripts/v1-pattern-check.mjs` 가 lint 를 실패시켜요 |
| HTML 응답이 쿠키를 심나 | 아니요 | 캐시된 응답에 `set-cookie` 없음(시험) |
| 주소 꼬리 `?from=` 이 내용을 바꾸나 | **아니요**(S07 적용 뒤) | 링크에 `from` 을 싣지 않고 뒤로가기는 브라우저가 기억한 직전 화면을 써요. 서버가 `from` 을 읽는 곳이 없어요(옛 주소의 꼬리는 무시하고 주소창에서 지워요). S07 이전 배포는 `useSearchParams().get('from')` 을 20곳 넘게 써서 서버 렌더 때 링크 주소에 들어갔어요 |
| 봇과 사람의 HTML 이 다른가 | 네(내용은 같고 순서만 달라요) | `next.config.ts` `htmlLimitedBots` — 봇에게는 head 를 먼저 끝낸 HTML. `src/proxy.ts` — 검색·AI 로봇에게는 본문을 제자리에 담은 HTML(사람은 뼈대 먼저, 본문은 문서 끝 조각). 그래서 캐시 키의 `User-Agent` 를 빼면 사람이 로봇용 HTML 을 받아요 |
| 같은 주소가 HTML 과 화면 조각(RSC)을 둘 다 내나 | 네 | 응답 `vary: rsc, next-router-state-tree, next-router-prefetch, next-router-segment-prefetch` |

S07 이전에는 **사람에게 `from` 을 캐시 키에서 빼지 않았어요**(빼면 다른 사람이 연 뒤로가기 링크가 담긴 HTML 을 받아요).
대신 **봇 UA 일 때만** 엣지에서 `from` 을 지워요(봇은 뒤로가기를 쓰지 않아요). S07 이 운영에 반영된 뒤에는 사람 캐시 키에서도 `from` 을 뺄 수 있어요(엣지 변경은 따로 판단해요).

### 3.2 캐시 동작 (위에서부터 먼저 맞아요)

| 경로 | 캐시 정책 | 수명 | 캐시 키 |
|---|---|---|---|
| `/_edge/*` | `CachingOptimized` | — | 오류 안내 페이지(S3) |
| `/api/*` · `/socket.io*` · `/admin*` · `/tournament-ops*` · `/sw-push.js` · `/callback/*` · `/login*` · `/signup*` · `/auth/*` · `/invite/*` · `/onboarding/*` · `/my/email-verify*` · `/my/phone-verify*` · `/my/settings/login-methods*` · `/my/profile/edit/email*` | `CachingDisabled` | 0 | 모든 헤더·쿠키·쿼리를 오리진에 전달 |
| `/_next/static/*` · `/uploads/*` | `teameet-prod-immutable` | 오리진 따름(1년 immutable) | Host + 쿼리 전체 |
| `/_next/image*` | `teameet-prod-next-image` | 오리진 따름(최대 7일) | Host + `Accept`(webp/avif 구분) + 쿼리 전체 |
| `*.png` `*.jpg` `*.jpeg` `*.webp` `*.avif` `*.gif` `*.ico` `*.svg` · `/fonts/*` | `teameet-prod-public-assets` | 5분(오리진은 `no-cache`) | Host + 쿼리 전체 |
| 기본(공개 HTML) | `teameet-prod-html-60s` | **60초 고정**(오리진 `no-store` 를 이 정책만 무시) | Host + `User-Agent` + `RSC` · `Next-Router-State-Tree` · `Next-Router-Prefetch` · `Next-Router-Segment-Prefetch` · `Next-Url` + 쿼리 전체, 쿠키 없음 |

- 오리진 요청 정책은 모든 동작에서 `Managed-AllViewer`(헤더·쿠키·쿼리를 오리진에 그대로 줘요).
- **관리형 캐시 정책을 못 쓴 이유**: `Host` 를 캐시 키에 넣어야 해서예요. 빼면 `www` 의 301 이 apex 에 섞여 무한 이동이 날 수 있어요.
- HTML 키에 `User-Agent` 를 넣은 이유: 봇용·사람용 HTML 이 달라서예요. 봇은 UA 가 고정이라 적중률이 높고, 사람은 같은 주소를 1분 안에 다시 여는 일이 적어(로그상 사람 HTML 적중 약 7%) 잃는 것이 작아요.
- RSC 헤더를 키에 넣은 이유: 같은 주소의 화면 조각(`text/x-component`)이 HTML 자리에 나가면 화면이 깨져요.
- 브라우저 쪽은 바뀌지 않아요: 캐시된 HTML 도 `cache-control: no-cache, no-store, must-revalidate` 를 그대로 내보내요.
- 응답 헤더 정책은 만들지 않았어요 — 보안 헤더는 nginx 가 붙이고 CloudFront 가 그대로 통과시켜요(캐시된 응답에서도 확인).

### 3.3 CloudFront Function · 오류 캐시

- **`teameet-prod-bot-strip-from`** (기본 동작, viewer-request): UA 가 GPTBot · ClaudeBot · Claude-SearchBot · Claude-User · CCBot ·
  OAI-SearchBot · ChatGPT-User · PerplexityBot · Perplexity-User · Applebot · meta-externalagent · Bytespider · Amazonbot ·
  Googlebot · bingbot · Yeti · Daumoa · `Daum/` 이면 쿼리의 `from` 만 지워요. 다른 쿼리(`_rsc` 등)와 사람 UA 는 그대로예요.
- 오류 캐시: 400·403·404·405·414·416 은 **0초**(한 사람의 오류를 다른 사람에게 주지 않아요), 500·501·503 은 5초,
  502·504 는 10초 + 안내 페이지(503).

### 3.4 효과와 한계 (추정)

- 운영 nginx 로그 15.8시간(약 18만 건) 기준: **GPTBot 이 화면 요청의 55%** 였어요. 봇만 `from` 을 빼고 60초 캐시하면 봇 화면 요청이
  오리진에 **약 42% 덜** 가고 오리진 전체 요청은 **약 29% 줄어요**(`from` 을 안 빼면 0%). 낙관적 추정이에요 —
  캐시는 엣지 위치(POP)마다 따로라 실제 적중은 더 낮을 수 있어요.
- 봇에게 1시간 캐시를 주면 약 −88% 인데, nginx 가 화면 응답에 `no-store` 를 강제로 붙여서 **nginx 변경(약 10줄: 봇 UA 일 때만
  `s-maxage` 를 붙임)이 먼저 필요해요.** 이 변경은 아직 안 했어요.
- 사람도 공개 HTML 을 60초 캐시로 받아요(서버가 그린 첫 화면 값이 최대 60초 늦을 수 있어요). 문제가 되면 기본 동작을
  `CachingDisabled` 로 낮추고 봇 캐시는 nginx 변경 뒤에 켜요.

---

## 4. WAF — `teameet-edge-waf`

us-east-1 CLOUDFRONT 범위 웹 ACL 하나를 alpha·운영 두 배포가 공유해요. 다른 WAF 는 없어요. 아래는 2026-11-30 기준 평가 순서예요.

| 순서 | 규칙 | 하는 일 | 동작 | 한도 | 라벨 |
|---|---|---|---|---|---|
| 1 | `GeoBlockHighAbuse` | 지정한 나라에서 오는 요청 | Block | — | — |
| 5 | `teameet-page-write-method` | 방법이 POST · PUT · PATCH · DELETE 이고 경로가 `/api/` · `/socket.io/` 로 시작하지 않음(대소문자 그대로 비교) | **Count** · 12-07 Block 검토 | — | `teameet:page-write` |
| 10 | `AWSCommonRuleSet` | AWS 관리형 Common | Block(세부 2개 Count, 4.1) | — | 관리형 라벨 |
| 20 | `AWSKnownBadInputs` | AWS 관리형 | Block | — | 관리형 라벨 |
| 30 | `AWSSQLiRuleSet` | AWS 관리형 SQLi | Block(세부 2개 Count, 4.1) | — | 관리형 라벨 |
| 35 | `teameet-managed-body-outside-upload` | 10 · 30 의 본문 세부 규칙 라벨(`SizeRestrictions_Body` · `CrossSiteScripting_Body` · `SQLi_Body`) 중 하나가 붙었고 경로가 `/api/v1/uploads` · `/api/v1/admin/` · `/api/v1/tournament-ops/` 로 시작하지 않음(대소문자 그대로). 라벨을 만드는 10 · 30 보다 뒤에 있어야 해요 | **Count** · 12-07 Block 검토 | — | `teameet:managed-body-outside-upload` |
| 40 | `AWSIpReputation` | AWS 관리형 | Block | — | 관리형 라벨 |
| 44 | `teameet-sms-issue-ip-10-5m` | POST 이고 경로(소문자)가 `/api/v1/auth/phone/issue` 로 시작 — 인증번호 문자 요청 | **Count** · 12-07 Block 검토 | IP 별 5분 10건 | `teameet:sms-issue-rate` |
| 45 | `RateLimitAuthEndpoints` | 경로(소문자)가 `/api/v1/auth` 로 시작, `/api/v1/auth/me` 는 뺌 | **Count** · 12-07 Block 검토 | IP 별 5분 100건 | — |
| 50 | `RateLimitPerIp` | 모든 요청 | Block | IP 별 5분 3,000건 | — |
| 55 | `teameet-count-ip-1000-5m` | 경로(소문자)가 `/api/v1/` 로 시작, `/api/v1/auth/me` · `/api/v1/health` 는 뺌 | **Count** · 12-07 Block 검토(4.2) | IP 별 5분 1,000건 | — |
| 56 | `teameet-count-ai-crawler-ua-300-5m` | AI 학습 수집기 UA(아래 목록) | **Block** | UA 문자열 별 5분 300건 | `teameet:ai-crawler` |
| 57 | `teameet-alpha-crawler-ua-block` | Host(소문자)가 `alpha.teameet.co.kr` 이고 UA 가 수집기 목록(아래)에 맞음 | **Block** | — (전부) | — |
| — | 기본 동작 | 위에 안 걸린 요청 | Allow | | |

- **Count 규칙 다섯 개(5 · 35 · 44 · 45 · 55)는 2026-11-30 에 넣거나 범위를 바꿨어요.** 1주(12-07 무렵) WAF 로그로 사람 ·
  앱 요청이 걸리는지 본 뒤 규칙마다 Block 으로 올릴지 사용자가 정해요. 올리면 이 표의 동작 칸을 같이 고쳐요.
- **경로 비교:** API 는 `/API/V1/HEALTH` · 끝에 `/` 붙은 경로도 받아요. 그래서 세는 규칙(44 · 45 · 55)은 소문자로 바꿔
  「~로 시작」으로 비교하고, 빼 주는 조건(5 의 `/api/` · `/socket.io/`, 35 의 업로드 · 운영 콘솔 경로)은 대소문자 그대로 비교해요 —
  대문자로 바꿔 보낸 요청이 예외에 들지 않게요(정상 앱은 소문자만 써요).
- **5 는 웹에 쓰기 요청을 받는 화면이 없다는 전제예요.** 웹에 Server Action(`'use server'`)이나 쓰기 route handler
  (`export function POST` 등)를 넣으면 그 요청이 이 규칙에 걸리고, Block 뒤에는 막혀요. 넣는 변경에서 이 규칙의 예외 경로도 같이 고쳐요.
- **35 의 예외 경로**는 저장소의 파일 업로드 엔드포인트(`uploads` · `admin/content-assets` · 리그 · 대회 영상 업로드)와 7일 오탐
  경로로 정했어요. 이 접두어 밖에 업로드 엔드포인트를 새로 만들면 예외 목록에 더해요.
- **56 이 세는 UA**(소문자 비교): `gptbot|claudebot|meta-externalagent|bytespider|ccbot|amazonbot`. IP 가 아니라 UA 문자열 하나하나를
  alpha · 운영 합쳐 세요. 이름에 `count` 가 남은 것은 지표 · 로그 이름을 바꾸지 않으려고예요.
  - **AI 답변용 로봇(OAI-SearchBot · ChatGPT-User · PerplexityBot)은 대상이 아니에요**(2026-11-29 22:07 에 뺐어요). 속도 규칙은
    막힌 요청도 계속 세서, 한도를 넘긴 UA 는 「한도까지만」이 아니라 통째로 막혀요. 답변 노출(AEO)이 그렇게 끊기지 않게 뺐어요.
    Claude-SearchBot · Claude-User · Perplexity-User 도 대상이 아니에요.
  - 검색 로봇(Googlebot · Bingbot · Yeti · Daumoa · Applebot)과 링크 미리보기(kakaotalk-scrap · facebookexternalhit)도 대상이 아니에요(검색 노출).
  - **GPTBot 은 사실상 전부 403 이에요.** 막힌 뒤에도 5분 300건보다 많이 두드려 한도 아래로 내려가지 않아요. GPTBot 은 OpenAI 학습용
    수집기라 ChatGPT 검색 노출(OAI-SearchBot 이 정해요)과 관계없어요. `robots.txt` 도 GPTBot 에게 `Disallow: /` 를 내요
    (`apps/v1_web/src/app/robots.ts` · `src/lib/crawler-agents.ts`) — WAF 와 robots 가 같은 신호예요. 2026-11-30 기준 이 robots 는
    dev(alpha)에만 있고 운영 robots 는 아직 GPTBot 에게 공개 화면을 Allow 해요(다음 승격 때 맞춰져요).
- **57 은 alpha 만이에요.** 대상 UA: `meta-externalagent|facebookexternalhit|gptbot|claudebot|bytespider|ccbot|amazonbot|perplexitybot|oai-searchbot|chatgpt-user|exasearchbot`.
  alpha 는 검색 · 답변 노출이 필요 없어 답변 로봇과 링크 미리보기까지 막아요. 운영 요청은 Host 조건 때문에 이 규칙과 관계없어요.
- 이력: 55 · 56 은 2026-11-21 에 Count 로 더했어요(GPTBot 은 여러 IP 로 나눠 와서 IP 규칙에 걸리지 않아 UA 별 규칙이 필요했어요.
  숫자는 운영 nginx 로그의 IP당 5분 최대 599 · GPTBot UA 별 5분 중앙값 501). 56 은 2026-11-29 에 Block 으로 바꿨어요.
  45 는 2026-11-30 전까지 경로 값이 깨져 있어 한 번도 걸리지 않았어요(CLI 로 규칙 JSON 을 다시 넣으며 값이 한 번 더 풀림, 4.1).
- 규칙 1개당 월 $1(요청료 100만 건당 $0.60 은 별도)이고 용량 단위(WCU)는 1,240 / 1,500 이에요(넘으면 요청료가 붙어요).

### 4.1 Count 로 남긴 관리형 세부 규칙 — Block 으로 바꾸지 말아요

관리형 규칙 안에서 **세부 규칙만** Count 로 둔 것이 있어요(`RuleActionOverrides`): Common 의 `SizeRestrictions_BODY` ·
`CrossSiteScripting_BODY`, SQLi 의 `SQLi_QUERYARGUMENTS` · `SQLi_BODY`. 기록상 사진 업로드 본문과 Next.js `_rsc` 쿼리 토큰이 오탐에
걸려서예요. **Block 으로 되돌리면 사진 업로드가 깨지거나 화면 이동(`_rsc` 요청)이 막혀요.** 본문 세부 규칙 셋은 35 가 업로드 · 운영
콘솔 밖 요청만 따로 세요 — 막을 때는 이 예외를 풀지 말고 35 를 Block 으로 올려요.

- `SQLiExtendedPatterns_QUERYARGUMENTS` 는 2026-11-30 에 Count 예외에서 빼서 **그룹 기본 Block** 이에요(운영 · alpha `_rsc` 요청이
  막히지 않는 것을 확인했어요). 로그인한 사람이나 `_rsc` 요청이 막히면 이 세부 규칙만 Count 로 되돌려요.
- WAF 규칙을 손볼 때는 변경 전에 현재 상태를 저장해 두고(`get-web-acl`), 변경 전후의 이름 · 순서 · 한도 · 예외를 `diff` 로 맞대요.
- **규칙 JSON 은 SDK(boto3 등)로 읽고 써요.** `aws wafv2 get-web-acl` 이 돌려준 JSON 을 그대로 `update-web-acl` 에 넣으면
  `SearchString` 같은 바이트 칸이 base64 로 한 번 더 풀려 값이 깨져요(45 가 이렇게 망가져 있었어요). 넣은 뒤에는 다시 읽어 바이트 값을 대조해요.

### 4.2 55 를 Block 으로 바꾸는 기준

- **운영 트래픽 3~7일** 관찰한 값으로만 정해요. 55 는 2026-11-30 부터 `/api/v1/` 만 세서, 그 전 지표(모든 경로)와 비교하지 않아요.
- **같은 ACL 을 alpha 가 써요.** Block 으로 바꿀 때 규칙에 호스트 범위 한정(`Host` 가 운영 도메인일 때만)을 붙여 alpha QA(반복 요청·캡처)가
  막히지 않게 해요.
- 합격 기준: Count 에 걸린 요청 중 사람 UA(브라우저 · 앱) 0건, 검색 로봇 0건, 링크 미리보기(카카오톡 Scrap · Facebook ·
  Slack · Twitter) 0건, 통신사 NAT 로 한 IP 에 사람이 몰리는 경우 없음, 우리가 쓰는 점검·모니터링 도구와 UA 겹침 없음.
- 응답은 WAF 기본 차단(403) 대신 규칙의 `Block` 동작에 사용자 지정 응답(`CustomResponse`: 429 + `Retry-After`)을 붙여 줘요
  (56 · 57 은 사용자 지정 응답이 없어 기본 403 이에요). 바꾼 뒤 30분은 차단 건수·5xx·사람 요청을 보고, 사람이 막히면 즉시 Count 로 되돌려요.
  `update-web-acl` 은 `LockToken` 이 매번 바뀌므로 직전에 `get-web-acl` 로 새로 받고, **기존 규칙이 그대로 남는지** 변경 전후를
  `diff` 해요.

### 4.3 로그 · 지표 · 경보

- WAF 로그(us-east-1 로그 그룹 `aws-waf-logs-teameet-edge`, **보존 30일** — 2026-11-30 에 14일에서 늘렸어요)는 필터를 거쳐 남아요:
  맨 앞 「라벨 `teameet:ai-crawler` 가 있으면 버림」, 그다음 BLOCK · COUNT · EXCLUDED_AS_COUNT 는 남기고 나머지는 버려요.
  그래서 **56 에 막힌 AI 수집기 요청은 로그에 낱건이 없어요.** 다른 규칙의 Count · Block 은 낱건이 남아요.
- 로그의 `cookie` · `authorization` 머리글은 값이 `REDACTED` 로 가려져 남아요(로깅 설정 `RedactedFields`, 2026-11-30 부터). 그래서
  **로그로는 로그인 쿠키가 있었는지 알 수 없고**, 그 머리글이 있었는지만 보여요. `put-logging-configuration` 은 설정 전체를 바꾸므로
  다시 넣을 때 `RedactedFields` 를 빠뜨리면 가림이 풀려요 — 지금 설정을 `get-logging-configuration` 으로 받아 그 칸까지 그대로 넣어요.
- 건수는 CloudWatch `AWS/WAFV2` 의 `BlockedRequests` · `CountedRequests` 로 봐요. 차원은 `WebACL=teameet-edge-waf` 와 `Rule=<규칙의 지표 이름>`
  이에요 — 처음부터 있던 규칙은 `edge-` 가 붙고(`edge-RateLimitPerIp` · `edge-RateLimitAuthEndpoints` 등), 2026-11-21 이후 규칙은
  규칙 이름 그대로예요. 낱건은 Logs Insights · `get-sampled-requests` 로 봐요.
- 경보 두 개(us-east-1)가 Slack 으로 알려요: `teameet-edge-waf-ip3000-blocked`(50 이 막은 요청 5분 합 > 0),
  `teameet-edge-waf-auth-rate-matched`(45 의 막힘 + 셈 5분 합 > 0 — 45 가 Count 인 동안에도 울려요). 둘 다 데이터 없음 = 정상이에요.
  정의는 `infra/monitoring/lib/thresholds.mjs` 의 `EDGE_WAF_ALARMS` 이고 `infra/monitoring/install.mjs` 가 만들어요. 받았을 때 볼 것은
  [`ops-alerts.md`](ops-alerts.md) 「엣지 WAF」예요. 규칙 이름이나 지표 이름을 바꾸면 이 정의도 같은 변경에서 고쳐요.

---

## 5. 오리진 인증서 전제

CloudFront 는 **오리진 인증서를 검증해요.** 서버의 Let's Encrypt 인증서가 만료·불일치하면 사용자는 즉시 502 를 봐요(안내 페이지가 떠요).

| 환경 | 갱신 | 방식 |
|---|---|---|
| prod | `teameet-prod-certbot.timer` | Route53 DNS-01 |
| alpha | `teameet-alpha-certbot.timer` | webroot |

- 점검 모드(`docs/ops/maintenance-mode.md`)가 켜져 있으면 ACME 요청도 503 을 받아요. alpha 갱신 시각과 겹치지 않게 짧게 써요.
- 만료 확인은 **서버 안에서**(SSM) 해요 — 보안그룹이 CloudFront 대역만 받아서 밖에서는 오리진에 직접 붙지 못하고, 인증서 이름도
  오리진 호스트명이 아니라 서비스 도메인이에요:
  `echo | openssl s_client -connect 127.0.0.1:443 -servername teameet.co.kr 2>/dev/null | openssl x509 -noout -enddate`
  (alpha 는 `-servername alpha.teameet.co.kr`).
- 갱신 타이머가 돈 뒤에는 위 명령으로 만료일이 늘었는지 확인해요.

## 6. 60초 벽

CloudFront 는 오리진이 **60초 동안 응답 바이트를 보내지 않으면** 연결을 끊고 504 를 줘요. nginx 의 대진 생성 3라우트는 180초까지
기다리지만 **사용자에게 보이는 상한은 60초**예요. 원인·완화책·상향 절차는 `docs/ops/origin-response-timeout.md` 에 있어요.
계정 한도 180초 상향 요청은 2026-11-23 에 넣었고, 배포 설정을 올릴지는 앱 트랜잭션 상한과 함께 검토 중이에요.

---

## 7. DNS 레코드 (Route 53 공개 영역)

| 레코드 | 종류 | 값 |
|---|---|---|
| apex · `www` | A · AAAA 별칭 | 운영 CloudFront 배포(IPv6 켜짐) |
| `alpha` | A · AAAA 별칭 | alpha CloudFront 배포(IPv6 켜짐) |
| `origin` · `origin-alpha` | A, TTL 3600 | 각 서버의 고정 IP(CloudFront 배포의 오리진 도메인) |

- 값(호스팅 영역 ID · 배포 ID · IP)은 AWS 에서 읽어요. 모든 쓰기는 한 번에 하나, **직전 상태 저장 → 변경 → 확인 → 되돌리기 준비**
  순서예요. 레코드 값을 바꿀 때는 삭제 후 생성이 아니라 **UPSERT** 로 바꿔 빈틈이 없게 해요.
- `www` 는 apex 로 301 이에요(nginx).

---

## 8. 확인 명령 (읽기 전용)

```bash
# 앞단 — via 에 cloudfront, 오리진까지 간 응답은 server: nginx
curl -sI --no-keepalive https://teameet.co.kr/landing | grep -i -E '^(server|via|x-cache|x-amz-cf-pop|x-teameet-)'
curl -sI --no-keepalive https://alpha.teameet.co.kr/landing | grep -i -E '^(via|x-cache|x-teameet-)'

# DNS — 서비스 이름은 CloudFront 주소로 풀려요
dig +short teameet.co.kr A
dig +short teameet.co.kr AAAA
dig +short alpha.teameet.co.kr A

# 배포 설정(DISTRIBUTION_ID 는 list-distributions 로 찾아요)
aws cloudfront list-distributions \
  --query 'DistributionList.Items[].{id:Id,aliases:Aliases.Items,status:Status}' --output table
aws cloudfront get-distribution-config --id "$DISTRIBUTION_ID" \
  --query 'DistributionConfig.CacheBehaviors.Items[].{path:PathPattern,policy:CachePolicyId}'

# 오리진 레코드 TTL — ORIGIN_HOST 는 위 배포 설정의 Origins 에서 읽어요
dig +noall +answer "$ORIGIN_HOST" A

# WAF (CLOUDFRONT 범위는 us-east-1 에서만 조회돼요)
aws wafv2 list-web-acls --scope CLOUDFRONT --region us-east-1 --query 'WebACLs[].Name'
```

상태를 확인하는 `curl` 은 `--no-keepalive` 로 새 연결을 써요(`docs/ops/maintenance-mode.md` "해제 확인은 반드시 새 연결로 한다").

## 관련 파일

- `deploy/nginx.conf` · `deploy/nginx.alpha.conf` — realip, 대진 생성 3라우트의 `proxy_read_timeout 180s`, 화면 응답의 `no-store` 강제
- `apps/v1_web/next.config.ts` — `htmlLimitedBots`(봇용 HTML)
- `docs/ops/origin-response-timeout.md` — 60초 벽(CloudFront 오리진 응답 대기)
- `docs/ops/maintenance-mode.md` — 계획 점검(nginx 플래그)과 한계
- `README.md` "인프라 구조"
