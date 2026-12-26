# Teameet v1 EC2 배포 가이드

이 문서는 `apps/v1_api`와 `apps/v1_web`으로 구성된 v1 운영 스택만 다룬다.

`dev` 전용 alpha는 production 배포와 분리된다. alpha는 GitHub runner에서 만든 ECR digest 이미지와 S3 release manifest를 사용하며, 운영 계약과 rollback 절차는 [`docs/ops/v1-alpha-environment.md`](../docs/ops/v1-alpha-environment.md)를 따른다. 이 가이드의 local image build·production 절차를 alpha에 적용하지 않는다.

## 1. 공개 경로 계약

Nginx는 v1 Web을 별도 브라우저 prefix 없이 루트에 제공한다.

| 공개 경로 | 대상 | 용도 |
|---|---|---|
| `/` 및 페이지 경로 | `v1_web:3013` | Next.js Web. `Cache-Control: no-cache, no-store, must-revalidate`. 단 `/robots.txt`·`/sitemap.xml`·`/llms.txt`·`/llms-full.txt` 는 `public, max-age=300`, `/favicon.ico`·`/apple-touch-icon.png` 는 `public, max-age=86400` (`nginx.conf` 의 `$teameet_page_cache_control`) |
| `/_next/static/*` | `v1_web:3013` | 정적 빌드 자산 |
| `/_next/image` | `v1_web:3013` | 표시 폭에 맞춘 WebP 변환(Next 의 `Cache-Control` 을 그대로 통과). 변환 결과는 `v1_web_image_cache` 볼륨에 남아 배포 뒤에도 다시 변환하지 않는다(상한 256MB) |
| `/brand/*`·`/fonts/*`·`/illustrations/*`·`/images/*`·`/map-apps/*`·`/mock/*`·`/apple/*`·`/favicon.png` | `v1_web:3013` | `public/` 고정 파일. 버전 디렉터리 글꼴(`/fonts/<이름>-<버전>/`)만 200·304 에 `public, max-age=31536000, immutable`(새 버전은 새 디렉터리로), 그 밖은 `Cache-Control: no-cache` — 보관하되 쓸 때마다 ETag 로 확인(304)하므로 같은 이름으로 바꿔도 바로 반영된다. 단 `/_next/image` 로 변환해 쓰는 그림은 변환본이 최대 7일 남으므로 파일 이름을 바꾼다 |
| `/api/v1/*` | `v1_api:8121` | canonical backend API |
| `/uploads/*` | `v1_api:8121/uploads/*` | 업로드 자산 |

브라우저용 API base는 `/api/v1`, 서버 내부 API origin은 `http://v1_api:8121`이다. Web 페이지, 정적 자산, 업로드 자산은 모두 루트 기준 경로를 사용한다.

기존 browser base path `/v1`은 제거됐다. `/v1`, `/v1/home`, `/v1/tournaments` 같은 browser 경로는 직접 서빙되지 않고, 북마크·카카오 OAuth `redirect_uri` 등 레거시 링크 호환을 위해 `/v1` 접두사만 제거한 동일 경로로 308 permanent redirect된다(`apps/v1_web/next.config.ts`의 `redirects()`). 이 redirect 계약은 backend prefix `/api/v1`과 무관하며, `/api/v1/*`는 계속 canonical API 경로다.

## 2. EC2 준비

권장 최소 사양은 서울 리전의 Amazon Linux 2023, `t3.small`(2 vCPU, 2 GB), gp3 20 GB다. 보안 그룹은 SSH 관리 IP의 22번 포트와 공개 80/443 포트만 연다.

```text
22/tcp   관리 IP
80/tcp   0.0.0.0/0
443/tcp  0.0.0.0/0
```

## 3. 초기 배포

EC2에 접속해 초기 설정 스크립트를 실행한다.

```bash
ssh -i teameet-key.pem ec2-user@<EC2_IP>
curl -sL https://raw.githubusercontent.com/kim-song-jun/teameet-sports-platform/main/deploy/setup-ec2.sh | bash
```

스크립트는 Docker, Docker Compose, Git, `jq`를 준비하고 v1 이미지 빌드, v1 PostgreSQL 기동, Prisma migration, 전체 스택 기동, root Web/API health check를 순서대로 수행한다. `deploy/.env`가 이미 있으면 보존한다.

성공 기준은 root Web/API 요청이 성공하고 legacy browser `/v1` 경로가 제거된 상태를 함께 만족하는 것이다.

```bash
curl -fsS http://localhost:8121/api/v1/health | jq -e '.data.checks.db == true'
curl -fsS http://localhost/api/v1/health | jq -e '.data.checks.db == true'
curl -fsS http://localhost/landing > /dev/null
test "$(curl -sS -o /dev/null -w '%{http_code}' http://localhost:3013/v1/home)" = "308"
```

## 4. GitHub Actions 배포

`.github/workflows/deploy.yml`은 main push 또는 수동 dispatch에서 테스트가 통과한 뒤 배포한다.

> 프로덕션 배포는 SSH를 쓰지 않는다. SSH 배포 경로와 `EC2_HOST` · `EC2_SSH_KEY` ·
> `EC2_KNOWN_HOSTS` secret은 폐기됐고 저장소에서 삭제됐으니 다시 등록하지 않는다. 러너는 OIDC로
> 단기 자격증명을 얻어 S3에 릴리스를 올리고 SSM으로 EC2에 명령한다(필요한 repository
> **variable**은 아래 표).

필수 GitHub Actions secret:

| 이름 | 책임 |
|---|---|
| `TOSS_CLIENT_KEY` | 결제 client key, 선택 |
| `TOSS_SECRET_KEY` | 결제 server key, 선택 |
| `TOSS_WEBHOOK_SECRET` | 결제 webhook 검증 key, 선택 |
| `KAKAO_CLIENT_ID` | Kakao OAuth client id, 선택 |
| `KAKAO_CLIENT_SECRET` | Kakao OAuth client secret, 선택 |
| `KAKAO_APP_ID` | 카카오 콘솔 "앱 ID"(숫자), 선택. 네이티브 앱 토큰 로그인(`POST /api/v1/auth/kakao/token`)이 `access_token_info.app_id`와 대조한다. 비면 그 엔드포인트는 400 `OAUTH_NOT_CONFIGURED`. 카카오가 보내는 연결 해제 웹훅(`POST /api/v1/webhooks/kakao/unlink`)도 알림의 `app_id`를 이 값과 대조하며, `KAKAO_APP_ID`와 `KAKAO_ADMIN_KEY` 중 하나라도 비면 웹훅은 503 `KAKAO_WEBHOOK_NOT_CONFIGURED`로 닫힌다 |
| `KAKAO_ADMIN_KEY` | 카카오 콘솔 "대표 어드민 키", 선택. 연결 해제 요청과 카카오가 보내는 연결 해제 웹훅의 인증에 쓴다. 비면 둘 다 꺼진다. **production 환경 secret 으로 넣는 것을 권한다** — 아래 "카카오 관리자 키" |
| `KAKAO_REDIRECT_URI` | Kakao OAuth callback, 선택 |
| `V1_HOST_ADMIN_PASSWORD` | v1 host admin password |
| `GA_PROD` | production GA4 Measurement ID, 선택 |
| `GA_USER_ID_SECRET` | GA4 `user_id` 로 보내는 회원 가명 식별값(`GET /auth/me` 의 `analyticsUserId`)을 만드는 HMAC 키, 32자 이상, 선택. 비면 값이 `null` 이다. **production 환경 secret 으로 넣는 것을 권한다**(`qa:production-deploy-security` 가 승인된 `deploy` job 에서만 읽게 강제). `v1_api` 에만 전달한다. 절차: `docs/ops/ga-user-id-setup.md` |
| `GA_USER_ID_ENABLED` (repository **variable**) | 위 식별값 스위치. 정확히 `true` 일 때만 켜진다. 처리방침에 항목이 게시되기 전에는 켜지 않는다. 끌 때는 비우지 말고 `false` (비우면 동기화가 건너뛰어 서버 값이 남는다) |
| `NAVER_SITE_VERIFICATION` · `GOOGLE_SITE_VERIFICATION` · `BING_SITE_VERIFICATION` (repository **variable**) | 네이버 서치어드바이저·구글 서치콘솔·빙 웹마스터 소유확인 코드, 각각 선택. Web 이미지 build-arg 로만 들어가므로 값을 바꾼 뒤 **새 커밋의 이미지가 빌드돼야** 반영된다. alpha 에는 넘기지 않는다(다른 호스트) |
| `VAPID_PUBLIC_KEY` | Web Push VAPID public key, 선택 (미설정 시 `WebPushService`가 graceful disable) |
| `VAPID_PRIVATE_KEY` | Web Push VAPID private key, 선택 (미설정 시 `WebPushService`가 graceful disable) |
| `VAPID_SUBJECT` | Web Push VAPID subject (`mailto:` 또는 `https:` URI), 선택 |
| `INDEXNOW_KEY` (repository **variable**) | IndexNow 키, 선택. 8~128자 영문·숫자·대시. 사이트 루트의 `/<키>.txt` 로 공개되는 값이라 secret 이 아니다. 웹이 이 값으로 키 파일을 열고, game-operations worker 가 하루 한 번 바뀐 공개 주소를 알린다. 비면 키 파일이 열리지 않고 워커는 경고 로그만 남긴다. alpha 는 비워 둔다(워커도 `V1_PUSH_ENVIRONMENT` 가 `production` 일 때만 보낸다). 절차: `docs/ops/indexnow-setup.md` |
| `V1_PUSH_ENVIRONMENT` | Android 기기 격리 값. Alpha=`alpha`, production=`production` |
| `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` | Android FCM 서버 자격증명. 세 값 전체가 없으면 disabled, 일부만 있으면 fail-fast. `docs/ops/android-fcm-setup.md` 참조 |

**카카오 관리자 키** (`KAKAO_ADMIN_KEY`, alpha 는 `ALPHA_KAKAO_ADMIN_KEY`)

- **어느 키를**: 카카오 콘솔 앱 키의 "대표 어드민 키". 운영에는 운영 앱의 키, alpha 에는 테스트 앱의 키다. 앱마다 회원번호 체계가 달라 바꿔 넣으면 호출이 실패하거나 다른 앱의 회원을 가리킨다.
- **어디에**: 운영은 GitHub **production 환경 secret** `KAKAO_ADMIN_KEY` 를 권한다. 환경 secret 은 승인된 `deploy` job 만 읽고 승인 전 `build-images` job 은 읽지 못한다(`pnpm qa:production-deploy-security` 가 `build-images` 의 참조를 막는다). 저장소 secret 으로 넣으면 `build-images` 도 읽을 수 있다. 값이 비어 있으면 동기화가 이 이름만 건너뛰어 서버의 기존 값을 지우지 않는다.
- **어떤 권한으로**: 어드민 키는 앱 오너만 볼 수 있다. 이 키로는 연결 해제 말고도 사용자 정보·목록 조회와 동의 철회까지 부를 수 있으므로, 카카오 문서가 권하는 대로 콘솔의 "사용 가능 API"를 연결 해제로 좁히고 "호출 허용 IP 주소"에 서버가 나가는 주소를 등록한다. 대표 키에 그대로 걸 수 있는지는 콘솔에서 확인한다. 허용 IP 를 걸면 서버 주소가 바뀔 때 호출이 막힌다.
- **바꿀 때**: 콘솔에서 대표 키를 바꾸면 서버 값을 맞출 때까지 연결 해제 웹훅이 401 로 거절되고, 그 사이 거절된 알림은 다시 오지 않는다. 키를 바꾼 직후 같은 값으로 secret 을 고치고 배포한다.
- **컨테이너**: `v1_api` 에만 전달한다. 연결 해제 호출과 웹훅 수신이 모두 API 프로세스에서 돌아 game-operations worker 에는 주지 않는다.

GitHub Actions의 OAuth·관리자·GA 값은 SSM 명령 문자열(CloudTrail·명령 이력에 남는다)에 싣지 않고 Parameter Store(SecureString)를 거쳐서만 전달한다. EC2는 자기 IAM role로 복호화해 `.env`를 재구성한다.

필수 GitHub Actions repository variable(OIDC + ECR digest 고정 경로용):

| 이름 | 책임 |
|---|---|
| `PROD_BUILD_AWS_ROLE_ARN` | 승인 전 `build-images` job 만 OIDC 로 assume 하는 빌드 전용 IAM role(`teameet-prod-github-build`). trust 는 `repo:kim-song-jun/matchup-sports-platform:ref:refs/heads/main` 뿐이고 ECR push·스캔 조회와 릴리스 소스 S3 업로드 권한만 갖는다 |
| `PROD_AWS_ROLE_ARN` | 승인 후 `deploy`·`rollback` job 이 OIDC 로 assume 하는 IAM role(`teameet-prod-github-deploy`). SSM 명령·Parameter Store·KMS 권한이 있어 승인된 job(`environment:production` subject)에서만 assume 한다. trust 정리는 아래 "역할 분리 적용 순서" 를 따른다 |
| `PROD_AWS_REGION` | ECR/EC2 리전(`ap-northeast-2`) |
| `PROD_EXPECTED_ACCOUNT_ID` | AWS 계정 ID 고정값 — 잘못된 계정으로의 배포를 fail-closed |
| `PROD_DEPLOY_BUCKET` | 릴리스 tarball·manifest 를 올리는 버전드 S3 버킷 |
| `PROD_EC2_INSTANCE_ID` | prod EC2 instance-id — 승인 후 `verify-prod-aws-target.sh` 가 실행 중/태그 일치를 재확인 |

prod EC2 instance profile(`teameet-certbot-route53`)에는 `TeameetProdImmutableImagePull` 인라인 정책이 붙어 있어야 한다(`ecr:GetAuthorizationToken` + 두 prod 리포지토리에 대한 `ecr:BatchGetImage`/`ecr:GetDownloadUrlForLayer`) — 없으면 `deploy-prod.sh`/`rollback-prod.sh`의 `docker login`/`docker pull` 단계에서 배포가 100% 실패한다.

배포는 **승인 게이트를 기준으로 두 job으로 나뉜다**. 빌드·ECR push·스캔·소스 업로드는 게이트 앞에서 끝내고, 승인 뒤에는 서버 상태를 읽는 일(롤백 기준·매니페스트)과 activation(symlink 스왑) + 마이그레이션 + 컨테이너 교체가 남는다 — 승인 대기가 배포 시간의 대부분이었기 때문이다(실측 29분). 이미지는 러너에서 빌드해 ECR 에 **digest 로 고정 push** 하고, EC2 는 그 digest 를 **pull 만** 한다 — `:latest` 태그는 더 이상 쓰지 않는다.

**`build-images` job — 승인 전, 서비스에 영향 없음, 빌드 역할(`PROD_BUILD_AWS_ROLE_ARN`)**

1. OIDC 로 빌드 역할을 assume 하고 계정·ECR 리포지토리를 확인(`verify-prod-registry-target.sh`)한 뒤 ECR 에 로그인한다.
2. v1 API/Web 이미지를 빌드해 ECR 에 **`sha-<커밋SHA>` 태그로 push**한다(IMMUTABLE 리포지토리라 같은 태그 재push 는 불가능 — 이미 존재하면 빌드 자체를 skip해 재실행을 멱등하게 만든다). 웹 이미지에는 서버측 API origin(`http://v1_api:8121`, 워크플로 `PROD_INTERNAL_API_ORIGIN`)을 빌드 인자로 굽는다.
3. ECR 이미지 스캔에서 CRITICAL 취약점이 없는지 확인한다.
4. 저장소 tarball 을 S3 `releases/<sha>.tar.gz` 에 올린다(EC2 는 승인 후 SSM 명령으로 이 객체를 내려받아 스테이징 경로에 푼다).

이 job은 **prod 서버(SSM)·Parameter Store·KMS·EC2·DB·실행 중인 컨테이너·활성 릴리스 심볼릭 링크(`~/teameet`)를 전혀 건드리지 않는다.** 승인이 거부돼도 서비스는 이전 릴리스로 계속 돌아간다. 승인 전 job 은 main 에 push 할 수 있는 누구든 스텝과 스크립트를 바꿔 실행시킬 수 있으므로, 서버에 닿는 동작은 이 job 에 두지 않는다(`pnpm qa:production-deploy-security` 가 강제). **한계:** 저장소 수준 GitHub secret(배포용 `SECRET_*` 원본 다수)은 이 job 도 읽을 수 있다 — 환경 secret 으로 옮기는 것은 별도 후속이다.

**`deploy` job — `production` environment 승인 후, 배포 역할(`PROD_AWS_ROLE_ARN`)**

5. 대상 확인(`verify-prod-aws-target.sh`: 계정·인스턴스·ECR)과 롤백 기준 계산(`resolve-prod-rollback-base.sh`: 서버의 릴리스 상태를 SSM 으로 읽고 expand-contract 호환을 검사)을 한다. 둘 다 아무것도 바꾸기 전에 돈다.
6. 롤백 기준을 담은 release manifest(이미지 digest·소스 체크섬)를 만들어 S3 `manifests/<sha>.json` 에 올린다.
7. GitHub secret·variable 을 고정 런타임 경로(`~/.teameet-prod-runtime/.env`)로 동기화한다. **런타임 설정 변경이 승인 뒤에만 일어나도록 이 단계는 여기 있다** — 승인 전에 바꾸면 그 사이 재기동이 "새 설정 + 옛 이미지" 조합을 띄울 수 있다. 이어서 호스트 `.env` 의 `V1_INTERNAL_API_ORIGIN` 이 웹 이미지에 구워진 값과 다르지 않은지 대조한다(`assert-prod-internal-api-origin.sh`, 값이 비어 있으면 통과).
8. `deploy/deploy-prod.sh` 를 EC2 에서 실행한다 — 이 한 스크립트가 activation(release-sha 디렉터리로 `~/teameet` 심볼릭 링크 원자 스왑) → `docker login`/`pull`(ECR digest) → `prisma migrate deploy`(정확히 1회) → 수상자 연결 CLI(멱등) → API/Web/game-operations worker 컨테이너 교체 → 헬스 계약 확인 → active/previous 상태(`~/.teameet-prod-releases/state.json`) 원자 승격까지 전부 수행한다. 실패하면 ERR trap 이 이전 활성 릴리스로 자동 복구를 시도한다.
9. workflow는 internal API와 game-operations worker, root-origin API, root Web과 legacy browser `/v1/home`이 현재 경로로 308 redirect되는지를 러너에서 한 번 더 health check한다(EC2 로컬은 성공했지만 worker 또는 네트워크 경로가 준비되지 않은 경우를 잡기 위함).

두 역할의 권한이 갈리는 이유: 승인 게이트는 `deploy` job 에만 있으므로, 승인 전 job 이 assume 하는 역할이 SSM `SendCommand` 나 `/teameet/prod/env/*` 쓰기 권한을 가지면 main 에 스크립트만 바꿔 push 해도 승인 없이 prod 서버 명령·운영 비밀값 쓰기가 가능해진다. 그래서 빌드 역할에는 그 권한이 없고, 배포 역할은 승인된 job 에서만 assume 한다.

**역할 분리 적용 순서** (전환이 끝나면 이 표를 지운다):

| 순서 | 할 일 | 상태 |
|---|---|---|
| ① | 빌드 역할 `teameet-prod-github-build` 와 repo 변수 `PROD_BUILD_AWS_ROLE_ARN` 준비 | 완료 |
| ② | 이 변경(`build-images` 가 빌드 역할 사용)을 main 에 승격 | 미완료 — 승격은 사용자만 한다 |
| ③ | ② 의 첫 prod 배포가 성공한 **뒤에만** 기존 배포 역할(`teameet-prod-github-deploy`) trust 에서 `ref:refs/heads/main` 을 빼고 `environment:production` subject 만 남긴다 | 미완료 |

③ 을 ② 보다 먼저 하면, 아직 기존 역할로 `build-images` 를 돌리는 현재 main 의 prod 배포가 assume 단계에서 깨진다.

`build-images`와 `deploy`는 같은 concurrency group(`deploy-production`)을 공유한다. 승인 대기 중인 릴리스가 있으면 다음 릴리스의 빌드도 뒤에 큐잉되므로, 두 릴리스가 같은 호스트를 동시에 건드리지 않는다.

### 4-0. 경기일 배포 게이트

`build-images` 의 첫 스텝(`Match-day deploy gate`)과 `Promote to main` 워크플로가 `scripts/release/check-match-day.mjs` 를 실행한다. 공개 API(`GET /tournaments?kind=all`, `GET /tournaments/:id/schedule`)만 읽어, 끝나지 않은(종료·취소가 아닌) 대회·정규 리그의 경기 가운데 오늘(KST) 시작하는 것 중 `scheduled`·`live` 가 하나라도 있으면 실패한다 — 승인·빌드·승격 준비가 시작되기 전이다. 경기를 읽지 못해도 실패한다(장애가 조용한 날로 보이지 않게).

**한계:** 공개 일정이 숨기는 경기(공개 범위 hidden, 대진표 미공개, 비공개 대회)는 이 게이트도 볼 수 없다. 종료·취소된 대회·리그는 일정을 읽지 않는다. 이런 경기가 있는 날은 운영자가 직접 확인한다.

| 상황 | 통과시키는 법 |
|---|---|
| `workflow_dispatch`(운영 배포 · Promote to main) | `matchday_confirmation` 입력에 `MATCHDAY` |
| main 푸시로 시작된 운영 배포 | 저장소 변수 `PROD_MATCHDAY_OVERRIDE_DATE` 를 오늘 날짜(`YYYY-MM-DD`, KST)로 두고 실패한 작업을 다시 실행. 날짜가 지나면 저절로 무효가 된다 |

경기가 끝난 뒤에는 입력 없이 다시 실행하면 통과한다. 롤백(`rollback-prod.yml`)은 이 게이트 대상이 아니다.

### 4-1. 이전 릴리스로 롤백

`.github/workflows/rollback-prod.yml`을 `workflow_dispatch`로 실행한다(재빌드 없이 즉시 되돌린다). 입력값 `expected_active_sha`는 되돌리기 직전 "현재 active"라고 보는 40자리 커밋 SHA다 — 실제 active 와 다르면 compare-and-swap 안전장치가 배포를 거부한다.

```bash
gh workflow run rollback-prod.yml -f expected_active_sha=<되돌리기 직전 active SHA>
```

이 workflow 도 `environment: production` 승인 게이트를 그대로 거친다. 내부적으로는 `deploy/rollback-prod.sh`가 `~/.teameet-prod-releases/state.json`의 `active`/`previous` 두 세대만 원자적으로 맞바꾸고, ECR 에서 이전 릴리스의 digest 이미지를 pull 해 컨테이너를 교체한다.

**DB 마이그레이션은 되돌아가지 않는다.** `rollback-prod.sh`는 `prisma migrate` 관련 명령을 전혀 실행하지 않는다 — 애플리케이션 이미지(및 소스 트리)만 이전 릴리스로 되돌린다. 이게 안전하려면 모든 마이그레이션이 expand-contract 패턴(하위 호환을 깨는 변경을 같은 배포에서 하지 않음)을 지켜야 한다. `manifest.database.rollbackCompatibleWith`가 직전 릴리스 SHA와 일치하지 않으면 `rollback-prod.sh`가 진행을 거부한다 — "이 배포가 직전 릴리스로 롤백해도 스키마가 안전하다"는 증빙은 배포 시점에 CI(`create-prod-release-manifest.sh`)가 자동 계산해 manifest 에 박아 둔다.

3세대 이전(active/previous 그 이전)으로는 이 경로로 롤백할 수 없다 — history depth 는 정확히 2세대로 고정돼 있다.

## 5. 운영 환경 변수

운영 값은 EC2의 `deploy/.env`에서 관리한다. 파일 권한은 `600`으로 유지하고 내용을 로그나 CI 출력에 노출하지 않는다.

| 이름 | 책임 |
|---|---|
| `V1_DB_USER`, `V1_DB_PASSWORD`, `V1_DB_NAME` | v1 PostgreSQL 연결 |
| `V1_SESSION_SECRET` | v1 HttpOnly 세션 서명 secret(32자 이상); 미설정 시 `V1_JWT_SECRET` 사용 |
| `V1_JWT_SECRET` | 기존 v1 서명 secret 및 `V1_SESSION_SECRET` fallback |
| `FRONTEND_URL` | production CORS 및 브라우저 mutation origin 검증에 쓰는 canonical HTTPS origin; 기본값 `https://teameet.co.kr` |
| `V1_INTERNAL_API_ORIGIN` | Next.js server-side API origin; 기본값 `http://v1_api:8121` |
| `DEPLOY_SYNC_V1_SEED_DATA` | 검토된 v1 seed sync opt-in; 기본 비활성 |
| `KAKAO_CLIENT_ID`, `KAKAO_CLIENT_SECRET`, `KAKAO_REDIRECT_URI`, `KAKAO_APP_ID` | Kakao OAuth |
| `KAKAO_ADMIN_KEY` | 카카오 연결 해제 호출·웹훅 인증(선택, 비면 꺼진다). 4절 "카카오 관리자 키" 참조 |
| `GA_USER_ID_ENABLED`, `GA_USER_ID_SECRET` | GA4 `user_id` 회원 가명 식별값(`analyticsUserId`). 스위치가 정확히 `true` 이고 키가 32자 이상일 때만 값이 나가고 기본은 꺼짐. 4절 표와 `docs/ops/ga-user-id-setup.md` 참조 |
| `TOSS_CLIENT_KEY`, `TOSS_SECRET_KEY`, `TOSS_WEBHOOK_SECRET` | 결제 연동 |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Web Push (`WebPushService`); 셋 중 하나라도 비어 있으면 graceful disable. 생성·회전 절차는 `docs/ops/vapid-setup.md` 참조 |

### 웹 컨테이너 개수(`V1_WEB_REPLICAS`)

| 값 | 동작 |
|---|---|
| 비어 있음 / `1` (운영 기본) | 웹 컨테이너 `v1_web` 하나. 배포 명령·nginx 설정은 개수 도입 전과 같다 |
| `2` (alpha 기본) | `v1_web`, `v1_web_b` 둘. 배포·롤백이 API 를 워커와 따로 먼저 다시 만들고(한 명령이면 compose 가 워커 정지 — 진행 중 일감 정리에 20초까지 — 를 기다린 뒤에야 새 API 를 시작한다) 그 직후 nginx 를 reload 하며(새 API 가 다른 IP 를 받을 수 있다), 웹은 하나씩 다시 만들고 healthy 를 기다린 뒤 reload 해 다음으로 넘어간다 |

- 다른 값과, 메모리가 모자란 호스트(운영 3.5GB 미만 · alpha 1.8GB 미만)의 `2` 는 배포 스크립트가 컨테이너를 건드리기 전에 거절한다.
- 켜는 방법: 운영은 서버를 4GB 로 올린 뒤 `deploy/.env` 에 `V1_WEB_REPLICAS=2` 를 넣고 다음 배포를 한다. 끄는 방법은 값을 지우거나 `1` 로 바꾸는 것이고, 남은 `teameet_v1_web_b` 는 그 배포가 지운다.
- nginx 설정은 배포가 `deploy/nginx-web/<개수>/` 의 `upstream.conf`·`failover.conf`·`static-failover.conf` 를 `nginx-live/web` 에 채우고 `nginx.conf`·`nginx.alpha.conf` 가 include 한다. 개수 2 의 재시도(`proxy_next_upstream`)는 연결 실패·타임아웃·502/503/504 를 다른 웹으로 넘긴다. POST 같은 멱등하지 않은 요청은 upstream 에 보낸 뒤에는 nginx 가 넘기지 않는다.
- 종료·교체 때 요청: 웹 컨테이너는 node 가 PID 1 이라 `docker stop` 의 종료 신호가 그대로 닿고, Next 는 그 신호에서 새 연결을 막은 뒤 진행 중 요청을 끝내고 나간다. `stop_grace_period: 30s` 는 그 기다림의 상한이다. 드레인 뒤 정지는 처리 중 요청 길이로 끝나서(alpha 배포 실측 `compose up -d` 2초) 상한은 비정상적으로 긴 요청에만 쓰인다. 웹이 하나인 운영에서는 기다리는 동안 새 요청이 모두 실패하므로 상한이 곧 최악의 중단 시간이지만, alpha 배포 중 `/landing` 이 부하로 느려진 실측(응답을 받은 요청 중 p99 7초·최대 9.7초, 측정 도구의 10초 제한에 걸려 끝을 못 본 요청 6건)이 있어 더 줄이지 않는다. 서버는 열린 연결이 하나라도 있으면 닫히지 못하므로 Socket.IO(폴링·WebSocket)는 nginx 가 웹을 거치지 않고 API 로 바로 보낸다(`location ^~ /socket.io/`). Node 의 `server.close()` 는 닫는 중에도 다시 쓰이는 keep-alive 연결에 계속 keep-alive 로 답해서, nginx upstream keepalive 나 웹의 fetch 연결 풀처럼 연결을 쉬지 않고 다시 쓰는 쪽이 있으면 웹·API 모두 유예 끝의 SIGKILL 까지 매달린다(Next·Nest 둘 다 운영 모드에서 연결을 강제로 닫지 않는다). 그래서 웹·API 서버 명령은 `deploy/runtime/http-drain-on-shutdown.cjs` 를 먼저 읽는다 — 종료 신호 뒤의 응답에는 `Connection: close` 를 붙이고, 응답을 끝내 쉬게 된 연결은 바로 닫는다. 처리 중 요청은 끝까지 응답한다(`scripts/qa/http-drain-on-shutdown.test.mjs`). 웹이 받는 앱 요청은 GET·HEAD 뿐이라 교체 중의 연결 실패와 502/503/504 는 다른 웹이 이어받는다. 웹으로 POST 를 보내는 경로를 새로 만들면 이 전제가 깨진다 — `non_idempotent` 로 재시도를 켜지 말고 API 경로로 보낸다(`scripts/qa/test-web-pair-config.sh` 가 둘 다 확인한다).
- nginx 설정은 웹 교체가 끝난 뒤에 적용되고, `stop_grace_period` 는 컨테이너를 만들 때 정해진다. 그래서 `/socket.io/` 를 API 로 보내는 설정이 처음 들어가는 배포는 옛 설정(Socket.IO 가 웹을 지난다)과 옛 컨테이너의 유예 시간(기본 10초)으로 웹을 멈추고, 그 정지는 열린 실시간 연결 때문에 유예 시간 끝까지 걸린다(alpha 배포 로그: `compose up -d` 11초). 웹이 하나인 운영에서는 그동안 요청을 못 받는다. 같은 이유로 드레인이 처음 들어가는 배포도 옛 컨테이너(드레인 없음)를 멈추므로 웹은 옛 유예, API 는 60초까지 걸릴 수 있다. 드레인이 든 컨테이너를 멈추는 그다음 배포부터 정지가 처리 중 요청 길이로 줄어든다.
- 앱 컨테이너(웹·API·워커) 건강검사는 이미지의 busybox `wget` 으로 본다(node 를 새로 띄우면 한 번에 CPU 0.24~0.30초, 10초 간격일 때 운영 CPU 의 약 3.8점이었다). 판정은 그대로다: 웹은 `/landing` 2xx, API 는 `/api/v1/health` 2xx 이고 `"db":true`, 운영 워커는 2xx 이고 `"deploymentStatus":"healthy"`, alpha 워커는 2xx. 간격은 `interval 30s`·`retries 4`·`timeout 5s` 이고, 시작 뒤 `start_period 30s` 동안은 `start_interval 2s` 마다 봐서 새 컨테이너가 뜨자마자 healthy 가 된다(Docker Engine 25 이상 필요 — 2026-11-29 운영 25.0.6·alpha 25.0.16). 돌던 컨테이너가 unhealthy 로 바뀌는 데는 예전(10초 × 12번)과 같은 약 2분이 걸린다.
- 배포의 웹·API healthy 대기(`WEB_HEALTH_ATTEMPTS` × `WEB_HEALTH_POLL_SECONDS` = 90 × 2초 = 180초)는 compose healthcheck 가 실패를 확정하는 창(start_period 30초 + interval 30초 × retries 4 = 150초)보다 길어야 한다. 짧으면 늦게 뜨는 정상 컨테이너를 Docker 가 아직 starting 으로 보는 사이에 배포가 먼저 실패한다. 폴링 주기는 `start_interval` 보다 길지 않게 둔다. 정상 배포는 첫 healthy 에서 바로 끝나므로(alpha 배포 로그, 10초 간격·5초 폴링 때: API 11초, 웹 15~16초) 예산은 실패를 알아차리는 시간에만 든다. 배포 로그의 `compose up -d: N초`·`healthy: 대기 N초` 줄이 웹·API 한 개를 올리는 시간이고, healthcheck 값을 바꾸면 위 관계를 `scripts/qa/test-web-pair-config.sh` 가 확인한다.
- 이미지 캐시 볼륨(`v1_web_image_cache`, `v1_web_b_image_cache`)은 컨테이너마다 따로다. Next 이미지 최적화기가 캐시 파일을 잠금 없이 쓰기 때문이다. 업로드 볼륨은 API 만 쓰므로 웹 둘이 공유할 것이 없다.
- nginx 는 배포마다 다시 만들지 않고 reload 한다. compose 가 마운트하는 `deploy/nginx-live` 는 릴리스마다 바뀌지 않는 런타임 폴더(`~/.teameet-{prod,alpha}-runtime/nginx`)를 가리키는 링크이고, 배포는 앱 컨테이너를 바꾸기 전에는 비어 있는 폴더만 채우고(웹 교체 중 reload 는 지금 설정을 읽는다), 웹 교체가 끝나면 이번 릴리스의 설정·릴리스 헤더·정적 파일로 맞춘 뒤 `nginx -t` 와 `nginx -s reload` 를 한다(`deploy/web-replicas-common.sh` 의 `sync_nginx_live_config`·`apply_nginx_config`). nginx 이미지·마운트·포트처럼 서비스 정의가 바뀐 배포, 컨테이너가 멈췄거나 이 폴더를 보지 않는 경우에만 다시 만든다. `nginx-live` 링크가 없는 옛 릴리스 소스로 되돌릴 때도 다시 만든다.
- 남는 끊김(`V1_API_HANDOFF` 가 꺼져 있을 때 — 아래 절): API 는 컨테이너가 하나라 교체 중 새 API 가 뜰 때까지 nginx(오리진)가 `/api` 요청에 502 를 낸다. 사용자는 CloudFront 를 거치므로 503 안내 페이지를 받고, CloudFront 는 그 오류를 10초까지 캐시한다(`docs/ops/edge-cloudfront.md`). alpha 실측(CloudFront 경유 `/api/v1/health` 503 구간): 드레인 전 68초 → 드레인 뒤 9초, 소켓은 11초 뒤 자동 재연결. 웹이 하나인 운영에서는 웹 교체 중 새 웹이 뜰 때까지 페이지도 끊긴다. 웹이 하나일 때는 compose 가 API·웹을 한 명령으로 다시 만들고 nginx 는 그 뒤에 reload 하므로, 새 컨테이너가 다른 IP 를 받으면 reload 까지 그 컨테이너로 가는 요청(API 면 `/api`, 웹이면 페이지)이 더 실패한다.
- 롤백 대상 릴리스가 `v1_web_b` 를 모르는 옛 소스면 스크립트가 그 소스의 서비스만 올리고 남은 `v1_web_b` 컨테이너를 지운다.

### API 를 끊지 않고 바꾸기(`V1_API_HANDOFF`)

| 값 | 동작 |
|---|---|
| 비어 있음(운영) / `0` | API 를 제자리에서 다시 만든다. 새 API 가 뜰 때까지 `/api` 가 502 다 |
| `1`, 비어 있음(alpha, 웹 2개일 때) | 새 이미지로 임시 API(`teameet_v1_api_next`)를 먼저 띄우고, 정식 컨테이너를 바꾸는 동안 임시가 요청을 받는다 |

- 순서: 임시 API healthy(이 이미지가 정상인지 확인) → 임시를 `v1_api` 이름을 붙여 다시 띄우고 healthy → nginx 를 임시로 돌림(reload) → 5초 뒤 정식 `teameet_v1_api` 교체 → healthy → nginx 를 정식으로 돌림 → 5초 뒤 임시 종료·삭제 → 워커 → 웹 하나씩. 임시를 두 번 띄우는 이유: 웹의 서버 렌더는 nginx 를 거치지 않고 `v1_api` 라는 이름으로 API 를 부르므로 정식을 바꾸는 동안 임시도 그 이름이 있어야 하는데, 처음부터 붙이면 확인되지 않은 이미지가 요청을 받고, 떠 있는 컨테이너에는 이름을 더 붙일 수 없다. 마이그레이션·업로드 백업 순서와 정식 컨테이너의 이름·포트(`127.0.0.1:8121`)는 그대로다. 배포가 40초 안팎 길어진다(추정: 임시 시작 약 11초 두 번, 전환 뒤 5초 두 번, 임시 종료).
- API 를 상시 두 개로 돌리지 않는 이유: 실시간 소켓의 방과 경기 콘솔 점유 토큰이 API 프로세스 메모리에 있다. 두 개가 나눠 받으면 한쪽에서 일어난 일이 다른 쪽 소켓에 가지 않는다. 그래서 겹치는 동안에도 nginx 는 한쪽에만 보낸다. 소켓은 교체마다 두 번 다시 이어진다(제자리 교체는 한 번).
- 배포를 멈추는 것은 새 이미지가 healthy 가 되지 않을 때뿐이다. 이미지를 확인하는 첫 임시가 healthy 가 되지 않으면 정식은 건드리지 않고 임시만 지운 뒤 배포가 실패한다(실패한 배포의 복구와 롤백 스크립트에서는 멈추지 않고 제자리에서 바꾼다). 정식을 바꾸다 실패하면 임시가 계속 받고, 이어지는 복구가 새 임시를 띄우지 않고 nginx 가 임시를 보는 것만 다시 확인한 뒤 정식부터 바꾼다.
- 넘기는 것 자체가 안 되면 그 배포만 제자리에서 바꾸고 `WARNING: 이번 API 교체는 잠깐 끊깁니다 — <까닭>` 을 남긴다: nginx 가 `nginx-live` 를 보고 있지 않다, nginx 가 설정을 다시 읽을 수 없다, 남은 메모리가 512MB(임시 API 한도)보다 적다, 이미지는 확인됐는데 이름을 붙인 둘째 임시가 뜨지 않았다, 임시로 넘긴 reload 가 확인되지 않았다. **뜨자마자 죽는 웹을 배포한 뒤의 복구와 다음 배포가 여기에 해당한다** — 죽은 웹의 이름이 풀리지 않는 동안 nginx 는 어떤 설정도 다시 읽지 못하므로, API 를 제자리에서 바꾸고 웹을 고치는 단계까지 간다.
- 임시는 nginx 가 정식만 본다고 확인된 뒤에만 지운다. 확인되지 않으면 임시를 남긴 채 배포를 이어 가고, 마지막 nginx 설정 적용이나 다음 배포·롤백이 확인하고 치운다. **그동안 `teameet_v1_api_next` 를 손으로 지우지 않는다**(nginx 가 보고 있으면 `/api` 가 모두 502 다). Task168 단계 배포는 임시가 떠 있으면 쓰기를 멈췄다고 볼 수 없어 시작하지 않는다 — 일반 배포를 한 번 하면 치워진다.
- 임시에서는 위젯 푸시(`V1_WIDGET_PUSH_ENABLED=false`)와 탈퇴 파기(`V1_WITHDRAWAL_FINALIZATION_ENABLED=false`)를 끈다. 앞은 중복을 프로세스 메모리로 막고, 뒤는 API 가 뜰 때마다 한 번에 지울 수 있는 수(20)까지 지워 배포 한 번에 상한이 세 배가 되기 때문이다. 스위치를 모르는 옛 이미지로 되돌릴 때는 임시에서도 탈퇴 파기가 돈다. API 가 뜰 때 도는 다른 일은 24시간 지난 임시 콘텐츠 이미지 정리뿐이고, 행을 먼저 지운 쪽만 파일을 지워 겹쳐도 된다. **API 가 뜰 때나 주기적으로 도는 일을 새로 만들면 임시와 겹쳐도 되는지 보고, 안 되면 `start_api_handoff_container` 에서 끈다.**
- 배포가 도중에 죽어 임시가 남은 동안에는 `restart-unhealthy`(`docs/ops/restart-unhealthy.md`)와 운영 지표 수집기가 임시도 본다. 두 도구는 서버에 깔린 사본이라, 처음 켜기 전에 서버마다 다시 설치해야 한다.
- 켤 수 있는 조건: `V1_WEB_REPLICAS=2`. 웹이 하나면 배포 스크립트가 컨테이너를 건드리기 전에 `1` 을 거절한다. Task168 단계 배포에서는 항상 꺼진다.
- DB 연결: 프로세스마다 최대 `vCPU × 2 + 1` 개(vCPU 2개면 5)라, 겹치는 동안 API·워커·임시를 합쳐 15개까지 쓴다.
- 운영에서 켜기: alpha 배포 로그의 `nginx 의 API: … → …` 두 줄과 배포 중 502 가 없는 것을 확인한 뒤, 운영 `deploy/.env` 에 `V1_WEB_REPLICAS=2` 와 `V1_API_HANDOFF=1` 을 넣고 다음 배포를 한다. 웹을 처음 두 개로 늘리는 그 배포는 nginx 가 아직 웹 하나만 알고 있어 페이지가 한 번 더 끊기고, 그다음 배포부터 API·페이지 모두 끊기지 않는다.
- 끄기: `V1_API_HANDOFF` 를 지우거나 `0` 으로 바꾸고 다음 배포를 한다. 남은 임시가 있으면 그 배포가 치운다.
- 그래도 남는 끊김: nginx 를 돌린 뒤 5초 안에 본문을 다 보내지 못한 요청(느린 회선의 사진 올리기)은 옛 API 로 가다 실패할 수 있다. 웹의 서버 렌더는 nginx 를 거치지 않으므로, API 컨테이너가 연결을 닫는 바로 그 순간에 보낸 요청은 `ECONNRESET` 으로 끊길 수 있다(로컬 재현: 초당 12건을 보낼 때 정지 70번에 3건). 제자리 교체에도 있는 경합이고, 켜져 있으면 정지가 두 번이다.
- 확인: `scripts/qa/test-api-handoff.sh`(호출 순서·실패·복구), `scripts/qa/test-api-handoff-live.sh`(실제 compose·nginx 로 교체하는 내내 요청 실패 0건, 죽는 웹을 배포한 뒤의 복구).

`v1_web`의 브라우저 API URL은 이미지 빌드 시 `/api/v1`로 고정한다. 배포 환경에 별도 Web base path를 설정하지 않는다.

`VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY`/`VAPID_SUBJECT`는 **production(`deploy.yml`)에서만** GitHub Actions secret → `deploy/.env` 동기화 대상이다(4절 표, `sync_env_from_github_secret` 패턴). **Alpha(`deploy-alpha.yml` / `deploy/deploy-alpha.sh`)에는 의도적으로 배선하지 않는다** — alpha의 `deploy/.env`는 operator-managed 파일이고, CI는 `scripts/release/sync-alpha-*-env.sh`가 맡은 키(문의 Slack·APNs·카카오 로그인 `KAKAO_CLIENT_ID`/`KAKAO_CLIENT_SECRET`/`KAKAO_REDIRECT_URI`/`KAKAO_APP_ID`, 선택으로 `KAKAO_ADMIN_KEY`)만 SSM을 거쳐 고쳐 쓴다. `GA_ALPHA`가 따로인 이유는 Web 빌드 시점에 `NEXT_PUBLIC_GA_MEASUREMENT_ID` build-arg로 번들에 굽기 위해 SSM 파라미터로 직접 전달되는 것일 뿐 `deploy/.env`에 쓰이지 않기 때문이다. VAPID는 build-arg가 아니라 `v1_api` 컨테이너 런타임 secret이므로 이 경로를 재사용할 수 없다. Alpha에서 Web Push를 켜려면 운영자가 alpha EC2의 `~/teameet/deploy/.env`에 `VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY`/`VAPID_SUBJECT`를 직접 추가한다(미설정 시 `WebPushService`가 graceful disable되므로 배포 자체는 안전).

## 6. 컨테이너 구성

```text
Internet :80/:443
        |
      nginx
       |  \
       |   +-- /api/v1/*, /uploads/*, /socket.io/ --> v1_api:8121 --> RDS(V1_DB_HOST):5432
       +------ /, /_next/static/* ------> v1_web:3013 (V1_WEB_REPLICAS=2 이면 v1_web_b:3013 과 나눠 받는다)
```

호스트에는 API `8121`과 Web `3013`이 loopback으로만 노출된다. 외부 요청은 Nginx를 통해서만 받는다.
운영 DB 는 RDS 이고 `docker-compose.prod.yml` 에는 DB 컨테이너가 없다. `deploy/.env` 의 `V1_DB_HOST` 가 비었거나
옛 DB 컨테이너 이름이면 `deploy-prod.sh` 가 컨테이너를 건드리기 전에 멈춘다. alpha 의 DB 컨테이너(`v1_postgres`)는
`docker-compose.alpha.yml` 에 있다.

## 7. 수동 배포

CI를 사용할 수 없을 때만 아래 순서로 실행한다.

```bash
cd ~/teameet
set -a
. deploy/.env
set +a

sudo docker build -f deploy/Dockerfile.v1-api -t teameet-v1-api .
sudo docker build \
  -f deploy/Dockerfile.v1-web \
  --build-arg NEXT_PUBLIC_API_URL=/api/v1 \
  --build-arg INTERNAL_API_ORIGIN="${V1_INTERNAL_API_ORIGIN:-http://v1_api:8121}" \
  --build-arg NEXT_PUBLIC_KAKAO_CLIENT_ID="${KAKAO_CLIENT_ID:-}" \
  --build-arg NEXT_PUBLIC_KAKAO_LOGIN_JS_KEY="${KAKAO_LOGIN_JS_KEY:-}" \
  --build-arg NEXT_PUBLIC_KAKAO_REDIRECT_URI="${KAKAO_REDIRECT_URI:-}" \
  -t teameet-v1-web .

cd deploy
if sudo docker compose version >/dev/null 2>&1; then
  COMPOSE="sudo docker compose"
else
  COMPOSE="sudo docker-compose"
fi

# DB 는 RDS 다 — .env 의 V1_DB_HOST·V1_DB_APP_PASSWORD 가 채워져 있어야 한다.
${COMPOSE} -f docker-compose.prod.yml --env-file .env \
  run --rm --no-deps -T v1_api sh -c \
  "cd /app/apps/v1_api && ./node_modules/.bin/prisma migrate deploy"
${COMPOSE} -f docker-compose.prod.yml --env-file .env up -d

curl -fsS http://localhost:8121/api/v1/health | jq -e '.data.checks.db == true'
curl -fsS http://localhost/api/v1/health | jq -e '.data.checks.db == true'
curl -fsS http://localhost/landing > /dev/null
test "$(curl -sS -o /dev/null -w '%{http_code}' http://localhost:3013/v1/home)" = "308"
```

## 8. 운영 명령

```bash
cd ~/teameet/deploy

sudo docker compose -f docker-compose.prod.yml --env-file .env ps
sudo docker logs teameet_v1_api -f --tail 100
sudo docker logs teameet_v1_game_operations_worker -f --tail 100
sudo docker logs teameet_v1_web -f --tail 100
sudo docker logs teameet_nginx -f --tail 100

sudo docker compose -f docker-compose.prod.yml --env-file .env restart v1_api
sudo docker compose -f docker-compose.prod.yml --env-file .env restart v1_game_operations_worker
sudo docker compose -f docker-compose.prod.yml --env-file .env restart v1_web
sudo docker compose -f docker-compose.prod.yml --env-file .env restart nginx
```

DB 백업·복원·읽기 전용 조회는 `docs/ops/prod-backup.md` 를 따른다. 일일 백업은 RDS 를 일회용 클라이언트
컨테이너로 뜬다(`deploy/backup-prod-db.sh`). 운영 DB 를 조회할 때도 같은 스크립트의 `prod_db_client` 를 쓴다 —
접속 정보를 명령줄에 싣지 않고 세션이 읽기 전용이다.

```bash
sudo bash -c '. /usr/local/bin/teameet-backup-db.sh && prod_db_client psql -X -At -c "select count(*) from v1_users"'
```

nginx 로그는 도커 json-file(`docker logs teameet_nginx`)에만 쌓인다. `teameet-nginx-log-archive.timer` 가 매일 00:15 KST 에
어제 로그를 KST 날짜별 gzip 으로 백업 버킷 `logs/nginx/<env>/` 에 올리고(90일 보관), 올린 것을 확인한 뒤에만 서버 사본을
지운다. 실패가 없을 때만 `/var/lib/teameet-nginx-logs/last-success` 를 남기고, 26시간 동안 그 값이 새로 생기지 않으면
서버 수집기 경보 `teameet-<env>-nginx-log-archive` 가 울린다. 설치·첫 실행·읽는 법·실패했을 때는 `docs/ops/nginx-logs.md` 를 따른다.
접속 로그의 요청 줄·Referer 에서 캘린더 구독 주소·팀 초대 토큰·OAuth 콜백 쿼리는 `[redacted]` 로 가려 적는다(같은 문서 「주소에 든 비밀 가리기」).

## 9. TLS

nginx 가 쓰는 origin 인증서(`teameet.co.kr`, `www.teameet.co.kr`)는 Let's Encrypt 이고, Route53 DNS-01 로
갱신한다(instance profile `teameet-certbot-route53` 의 Route53 권한, 상태 디렉터리는
`/home/ec2-user/.teameet-prod-runtime/certbot`). `deploy/teameet-prod-certbot.timer` 가 매일 갱신 여부를 확인하고,
성공하면 nginx 를 reload 한다. 배포 스크립트는 이 유닛을 설치하지 않으므로 처음 한 번은 직접 설치한다.

```bash
sudo install -m 0644 /home/ec2-user/teameet/deploy/teameet-prod-certbot.service /home/ec2-user/teameet/deploy/teameet-prod-certbot.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now teameet-prod-certbot.timer
sudo systemctl start teameet-prod-certbot.service   # 즉시 한 번 확인
sudo journalctl -u teameet-prod-certbot.service --since today
```

이전 `teameet-cert-renew.timer` 는 존재하지 않는 `deploy/renew-certs.sh` 를 가리켜 한 번도 갱신하지 못했다 — 설치 시
`sudo systemctl disable --now teameet-cert-renew.timer` 로 끈다.

TLS 적용 후에도 `/`, `/api/v1/*`, `/uploads/*`의 공개 경로 계약은 동일하다.

공개 origin에서도 HTTPS 응답이 legacy path를 되살리지 않는지 확인한다. HTTP 80은 HTTPS redirect가 정상이라 301일 수 있으므로 negative path 판정에는 HTTPS를 사용한다.

```bash
test "$(curl -sS --resolve teameet.co.kr:443:127.0.0.1 -o /dev/null -w '%{http_code}' https://teameet.co.kr/v1/home)" = "308"
```

## 10. 트러블슈팅

- Web health가 실패하면 `teameet_v1_web` 로그와 `http://localhost:3013/landing`을 확인한다.
- API health가 실패하면 `teameet_v1_api` 로그, RDS 연결(보안 그룹·`V1_DB_HOST`), Prisma migration 상태를 확인한다.
- Nginx에서만 실패하면 `nginx -t`, upstream container health, root path proxy 순으로 확인한다.
- 업로드 쓰기 실패 시 persistent volume의 owner가 v1 API container UID/GID와 일치하는지 확인한다.
- Web 로그에 `Failed to write image to cache` 가 반복되면 `v1_web_image_cache` 볼륨(`/app/apps/v1_web/.next/cache/images`) 소유자가 UID/GID 1001 인지 확인한다. 쓰기에 실패해도 이미지는 나가고, 요청마다 다시 변환할 뿐이다.
- 변환된 사진 하나가 계속 깨져 보이면(디스크가 가득 찼을 때 쓰다 만 파일이 남은 경우) `docker exec teameet_v1_web sh -c 'rm -rf /app/apps/v1_web/.next/cache/images/*'` 로 변환 저장소를 비운다. 다음 요청부터 다시 변환한다. 빈 파일은 Next(16.3+)가 읽을 때 버리고 다시 만든다.
- 이미지 빌드 중 메모리가 부족하면 인스턴스를 확장하거나 swap을 임시로 추가한다.
- Web 로그에 `Ineffective mark-compacts near heap limit` 이 나오면 컨테이너 메모리 한도를 먼저 본다(`docker inspect teameet_v1_web --format '{{.HostConfig.Memory}}'`). `NODE_OPTIONS` 를 두지 않아 heap 상한이 한도의 약 절반이라 512M 는 259MB, 768M 는 396MB 다. 한도는 compose(`deploy/docker-compose.prod.yml`)가 정하고 `pnpm qa:web-memory-floor` 가 768M 미만을 CI 에서 막는다. `docker update --memory` 로 올려 둔 값은 컨테이너를 다시 만드는 배포·`docker compose up`·서버 재부팅 때 compose 값으로 돌아가므로, compose 에 768M 가 들어간 릴리스가 main 에 승격되기 전에 이런 작업을 했다면 직후 한도를 다시 확인해 `docker update --memory 768m teameet_v1_web` 로 다시 올린다(`--memory-swap` 이 설정돼 있어 거부되면 함께 올린다).
