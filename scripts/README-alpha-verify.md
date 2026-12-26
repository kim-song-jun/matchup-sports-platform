# alpha 실측 검증 스크립트

`scripts/qa/stage-structure-alpha.cjs --before|--after --expected-commit <40자리 SHA>`는 구성 초안 보존 회귀를 Alpha headed 창의390/768/1440에서 확인한다. 자격증명은 JSON stdin으로만 받는다. 실 관리자 API로 별도20팀 비공개 초안을 준비하며 편집·이름 저장·충돌·취소·확인 재조회는 실제 UI로 조작한다. 원본70경기와 초안 설정 복원을 확인하고 소유 브라우저를 종료한다. 대회 DELETE API가 없으므로 선수/경기 없는 비공개 초안을 재사용용으로 보존하며, 재실행 시 `tmp/stage-structure-alpha/fixture.json`의 ID·정확한 제목·draft 상태를 확인한다. 측정/PNG는 같은 tmp 경로의 before/after에 저장한다.

이 문서에 적힌 `scripts/` 의 alpha 스크립트(`verify_alpha_*` · `verify-alpha-*` · `capture*` 등 — 파일명 구분자가
밑줄/하이픈으로 섞여 있으니 표에 적힌 이름 그대로 쓴다)는 **alpha 배포본을 실제 렌더해 관측**하는 회귀 확인용 스크립트다.
단위 테스트가 잡지 못하는 것 — 라우팅이 실제로 이어지는지, 링크가 404 로 죽는지,
computed style 이 요구사항을 만족하는지 — 을 잡으라고 있다.

> 이 저장소의 규율상 **로컬 `next` 서버로 검증하지 않는다.** dev 머지 = 즉시 alpha 실배포이므로
> alpha 가 ground truth 다(`CLAUDE.md` 운영 워크플로 7번). 그래서 이 스크립트들은 전부
> `https://alpha.teameet.co.kr` 을 때린다.

## 자격증명

스크립트에 **비밀번호나 토큰을 절대 적지 않는다.** 세션 쿠키만 환경변수로 넘긴다.

```bash
# 1) 로그인해서 세션 쿠키 발급 (teameet_v1_session)
#    쿠키는 stateless HMAC 이라 DB 에서 못 뽑는다 — login API 가 유일한 발급 경로다.
curl -sS -D- -o/dev/null https://alpha.teameet.co.kr/api/v1/auth/login \
  -H 'content-type: application/json' \
  -d '{"email":"<계정>","password":"<비밀번호>"}' \
  | grep -i '^set-cookie: teameet_v1_session'

# 2) 값만 떼어 환경변수로
export ALPHA_SESSION_TOKEN='v1.<payload>.<signature>'
```

## 스크립트

| 파일 | 무엇을 관측하나 | 인증 |
|---|---|---|
| `verify_alpha_penalty_video_group.mjs` | 공개 화면 — 일정의 승부차기 표기(computed font-size/color 까지), 최종결과의 조별리그 경기 조회, 경기 영상 탭 | 불필요 |
| `verify_alpha_staff_full_walk.mjs` | 대회 스태프 진입 동선 — 담당 대회 목록 → 카드 클릭 → 담당 경기 목록 → 경기 콘솔. **링크를 직접 클릭해 따라가고** 4xx 요청을 모아 보고한다 | 스태프 세션 |
| `capture_alpha_league_audit.mjs` | 정규 리그 화면 — 📱390/📲768/🖥1440 3폭 캡처 + **DOM computed 진단**(가로 오버플로, 표의 scrollWidth/clientWidth, 44px 터치 타겟, 콘솔 에러, 4xx/5xx). `TARGET_SET=main\|series\|extra\|fixture\|dark\|wave4` 로 대상 세트 선택 | 팀장·운영자 |
| `verify_alpha_league_theme_badges.mjs` | 다크 모드(`localStorage 'tm-theme'`) 강제 전환 후 리그 목록·상세의 computed 색 실측. `LEAGUE_IDS` 로 대상 지정 | 불필요 |
| `verify_alpha_league_e2e.mjs` | **리그 운영 전 구간** — 체계 생성 → 시즌 시딩 → 대진 → 몰수 → 승강 preview → commit → 다음 시즌. `STRICT_PICKER=1` 이면 드롭다운이 안 열릴 때 `C-0 미해결` 로 던진다(= 통과 자체가 회귀 증거) | 운영자 |
| `verify_alpha_league_notifications.mjs` | 대진 배정 알림 1종 — 팀장 알림의 **id 차집합**으로 판정 | 운영자+팀장 |
| `verify_alpha_league_notifications_full.mjs` | 알림 3종 전수 — ① 대진 배정 ② 결과 공식 확정 ③ 승격·강등 확정. `SERIES_ID` 를 주면 기존 시리즈를 재사용한다 | 운영자+팀장 |
| `capture-record-consent-screens.mjs` | 기록 공개 설정 화면 — 알림 착지(`?from=tournament`, 맥락 배너 있음) / 파라미터 없는 기본 화면 / 홈 넛지 배너를 3폭 캡처. 캡처 전에 `GET /me/record-consent` 를 찍어 **배너가 안 뜬 이유를 서버 응답으로 남긴다**(스크린샷만 보고 추측하지 않기 위해) | 선수 |
| `capture-claim-my-record.mjs` | 자가 신원 연결 — 경기 상세의 배너와 **모달을 실제로 열어** 3폭 캡처. 후보 0명/N명 두 상태를 각각 찍으라고 만든 것이다(`FIXTURE_ID` 를 바꿔 가며) | 참가팀 멤버 |
| `capture-alpha-bracket-canvas.mjs` | 어드민 대진 화면(대회 `/bracket` · 정규 리그 상세)의 모바일/태블릿/데스크톱 분기 — 📱390/767·📲768/1023·🖥1440 캡처 + **계산값 판정**(라운드 탭 개수·구조 편집 버튼 0개·"큰 화면에서 편집해요" 안내·768~1023 참가팀 트레이 접힘·가로 넘침·44px 미만 터치). `TOURNAMENT_ID`·`LEAGUE_ID`(대진이 있는 것) 필요. 리그 방식 대회 격자 판정(격자·1024+ 옆 순위표·768~1023 「순위표」 시트·「경기 연결」 없음·모바일 순위 접이식)은 `LEAGUE_TOURNAMENT_IDS`(쉼표 구분, format=league 대회 id)로 켠다. 읽기 전용 | 플랫폼 어드민(owner·ops) |
| `capture-public-profile.mjs` | 공개 프로필 + 공개 활동 기록 3폭 캡처. `TARGET_USER_ID` 로 대상 지정 | 선수(타인 프로필도 가능) |
| `verify_alpha_chat_realtime.mjs` | 채팅방 **실시간 수신** — 관찰자가 방을 연 채로 다른 계정이 REST 로 메시지를 보내고, **새로고침 없이** DOM 에 뜨는 시간을 잰다. 30초 staleTime 폴백과 구분하려고 대기 상한을 12초로 둔다(그 안에 뜨면 소켓 경로가 산 것). WebSocket 프레임 수신 여부도 함께 기록 | 같은 방 참가자 2계정(`OBSERVER_TOKEN`/`SENDER_TOKEN`) + `ROOM_ID` |
| `verify_alpha_radius_tokens.mjs` | radius 토큰이 **런타임에 해석되는지** — `:root` 의 `--radius-*` 8개 실측값 대조 + 인라인 `var()` 를 쓰는 요소의 computed borderRadius 가 0px 으로 무너지지 않았는지. `@theme` 가 방출되지 않으면 화면 전체 모서리가 각지는데 유닛 테스트도 정적 대조도 이걸 못 잡는다. 3폭 캡처 + 가로 오버플로·4xx/5xx 동반 기록. `TARGETS` 로 대상 경로 지정 | 선수 |
| `verify_alpha_modal_a11y.mjs` | `useModalA11y` 이관 모달의 **실브라우저 계약** — 포커스가 다이얼로그 안에 있는지, body 스크롤이 잠기는지, Tab 이 트랩되는지(누르는 횟수를 tabbable 수보다 크게 잡아 유효성 확보), ESC 가 document 까지 도달하는지. **닫힘 여부는 훅 성패로 판정하지 않는다** — 라우트 기반 시트는 `onClose` 가 `router.push` 라서 URL 을 되돌리는 다른 코드가 있으면 화면상 '안 닫힘'으로 똑같이 보인다. 그래서 훅과 무관한 백드롭 경로를 **대조군**으로 함께 눌러 `preExistingClosePathBug` 로 구분한다 | 선수 |
| `capture-my-player-card.mjs` | 마이페이지의 **내 선수 카드** 3폭 캡처. `.tm-player-card` 존재 여부를 함께 판정한다 — 카드가 숨김·로딩·실패로 사라져도 화면은 200 이라 스크린샷만으로는 구분되지 않는다 | 본인 |
| `verify-alpha-league-result-flow.mjs` | 리그 결과가 **순위표까지 닿는지** 릴레이 전체(홈팀 작성·제출 → 원정팀 승인 → 공개 순위표 반영)를 밟는다. 각 칸의 유닛 테스트가 전부 통과하는 동안 릴레이가 통째로 끊겨 있던 적이 있어서(2026-08-24 원정팀이 승인 화면에 진입 불가) 이어짐 자체를 본다. `--dry` 는 게이트 값과 순위표만 읽는다 | 홈팀장+원정팀장 |
| `verify-alpha-result-official-notify.mjs` | 대회 결과 확정 알림(회고 REACH-4)이 **팀장에게 실제로 도착하는지** 전 구간을 밟는다: 예정 픽스처 start → end → SUBMITTED 리비전 officialize(previewHash 클라이언트 재구성) → 팀장 계정 알림 폴링. 경기 명단은 참가 명단에서 계산되므로 라인업 단계가 없다(Task 179) | 관리자+팀장 |
| `verify-alpha-og-card.mjs` | 선수 카드 OG 이미지가 **사용자별로 다른 그림**인지 판정. 여러 id 의 응답 바이트를 sha 로 비교해 전원이 같은 폴백을 받는 상태를 잡는다 — HTTP 200·PNG 까지는 통과하므로 상태코드만 보면 못 잡는다 | 불필요 |
| `capture-league-fixture-record.mjs` | 리그 경기 상세의 **대회 패리티 본문**(스코어·정정 배지·경기 기록·정정 이력) — 기록 API(`.../fixtures/:id/record`)의 round/scoreStatus/videos 를 먼저 찍고 예정·완료 경기를 3폭 캡처. `LEAGUE_HINT` 로 대상 리그 지정 | 불필요 |
| `verify-alpha-league-video.mjs` | 리그 경기 영상 **전 구간 릴레이**: 어드민 목록(주차 라벨) → 링크 등록(재실행 시 중복 건너뜀) → 공개 기록 `videos` 반영 → 경기 상세·어드민 화면 캡처. 라우트가 모듈에 등록 안 된 채 배포돼 전부 404 였던 실사고(#755)를 잡으라고 있다 | 플랫폼 관리자 |
| `verify-alpha-league-claim.mjs` | "내 기록 연결(claim)" 리그 확장(#770) 실측: 비인증 401 → 참가팀 멤버 목록 200(`gameId/version/participants` 계약) → **다른 리그 id 교차 조회 404**(스코프 게이트) → 경기 상세 배너 3폭 + 모달 캡처. 계정이 참가팀 멤버인 기록 공개 대진을 자동 탐색한다 | 참가팀 멤버 |
| `verify-alpha-identity-attest.mjs` | 기록 연결 **승인(attest) 전 구간 릴레이**(#774): 팀원 신청 → 확인자 승인함 노출 → 인앱 알림 도착(딥링크는 목록 응답의 `target.route`) → 알림 딥링크 착지(리그 대진은 `/team-matches/:id` 가 리그 상세로 redirect — 브라우저 최종 URL로 판정) → 승인 카드 3폭 캡처 → **거절로 종결**(approve 는 실제 연결을 만들므로 실측 잔여물을 남기지 않는다). 승인 자격은 참가자 사이드 팀 리더에게만 있는데 사이드↔팀 매핑을 공개 API 로 알 수 없어, **양 팀 리더를 받아** 요청을 1건만 만들고 그 요청이 보이는 쪽을 확인자로 삼는다(pending 은 취소 수단이 없어 자격 밖 사이드에 만들면 24h 잔여물이 된다). 캡처 컨텍스트에 로컬 세션 힌트(`teameet.v1.session`)를 심어야 승인함이 조회된다 | 팀원 + 양 팀 리더 3계정 |
| `verify-alpha-motion.mjs` | 모션 변경(탭바·탭 크로스페이드·시트 퇴장·토스트 퇴장)이 alpha 에 **실제로 실렸는지** computed 값으로 판정. 스크린샷으로는 확인되지 않는다 — 움직임은 프레임 *사이*에 있고 끝난 상태는 변경 전과 픽셀 단위로 같다. 진입/퇴장 **방향**(normal vs reverse)까지 본다 | 불필요 |
| `verify-alpha-tablet-blue.mjs` | 태블릿 2열 레이아웃과 브랜드 파랑 단일화를 값으로 판정. 열 수는 카드의 **실제 좌표**로 세고(뷰포트 폭으로 세면 격자 폭과 어긋나 1열인데 2열로 읽는다), 색은 유틸·토큰·투명도 변형이 모두 같은 값인지 본다 — 두 파랑은 육안으로 구분되지 않는다 | 불필요 |
| `wait-alpha-serves-commit.mjs` | alpha 의 `x-teameet-commit` 이 지정 커밋을 **조상으로 포함**할 때까지 대기 — 배포 창(502·구 에셋)에서 측정해 멀쩡한 화면을 결함으로 오진하는 것을 막는 실측 전 게이트. `node scripts/wait-alpha-serves-commit.mjs <commit> [maxPolls] [intervalMs]` | 불필요 |
| `qa/check-crawler-body.py` | 공개 화면 16종의 첫 HTML — **로봇은 본문·h1·JSON-LD 를 숨은 조각 없이 제자리에서** 받는지, 사람은 원래 라우트와 프리페치 뼈대를 그대로 받는지, 없는 주소는 로봇에게도 404 인지. `python3 scripts/qa/check-crawler-body.py --origin <주소> [경로 ...]` | 불필요 |

```bash
# 공개 화면 (기본 대상 대회는 스크립트 상단 TID 상수, 환경변수로 교체 가능)
node scripts/verify_alpha_penalty_video_group.mjs

# 스태프 동선. TARGET_TITLE 로 어느 대회 카드를 밟을지 고른다 —
# 셸 역할이 섞인 대회는 운영 보드로 가는 게 정상이라, 필드 담당자만 있는 대회를 지정해야
# 그 경로가 검증된다.
ALPHA_SESSION_TOKEN="$ALPHA_SESSION_TOKEN" TARGET_TITLE='이승민 test' \
  node scripts/verify_alpha_staff_full_walk.mjs
```

```bash
# 정규 리그 캡처 — 계정은 환경변수로만 넘긴다(스크립트에 리터럴로 적지 않는다).
ALPHA_PASSWORD="$ALPHA_PASSWORD" ALPHA_CAPTAIN_EMAIL='<팀장 계정>' \
  TARGET_SET=main node scripts/capture_alpha_league_audit.mjs

# 다크 캡처. v1_web 은 OS 다크모드를 무시하므로 스크립트가 localStorage 'tm-theme' 를 심는다.
LEAGUE_IDS='{"tier":"<리그 id>"}' TARGET_SET=dark \
  node scripts/capture_alpha_league_audit.mjs

# 리그 운영 전 구간. STRICT_PICKER=1 은 우회 없이 실패시키는 모드다.
ALPHA_PASSWORD="$ALPHA_PASSWORD" ALPHA_ADMIN_EMAIL='<운영자 계정>' \
  STRICT_PICKER=1 node scripts/verify_alpha_league_e2e.mjs

# 알림 3종. 두 번째부터는 SERIES_ID 로 같은 시리즈를 재사용한다.
ALPHA_PASSWORD="$ALPHA_PASSWORD" ALPHA_ADMIN_EMAIL='<운영자>' ALPHA_CAPTAIN_EMAIL='<팀장>' \
  SERIES_ID='<앞서 만든 시리즈 id>' node scripts/verify_alpha_league_notifications_full.mjs
```

> 위 세 개(`capture-record-consent-*`, `capture-claim-*`, `capture-public-profile`)는 Task 154
> 에서 만든 것이고, 셋 다 **각 캡처의 `httpStatus` 를 찍는다.** alpha 는 짧은 시간에 캡처를
> 몰면 전면 403(약 1분)을 거는데, 상태코드를 안 남기면 403 페이지를 정상 화면으로 착각해
> 저장하고 그걸로 "검증 완료" 라고 보고하게 된다(실제로 41장을 통째로 날린 적이 있다).

### mutation 을 보내는가

**읽기 전용** — `verify_alpha_penalty_video_group.mjs`, `verify_alpha_staff_full_walk.mjs`,
`capture_alpha_league_audit.mjs`, `verify_alpha_league_theme_badges.mjs`.
클릭·캡처만 하므로 몇 번을 돌려도 alpha 데이터가 변하지 않는다.

**쓰기 있음** — `verify_alpha_league_e2e.mjs`, `verify_alpha_league_notifications*.mjs`.
alpha 에 `(테스트) …` 로 시작하는 리그 체계·시즌·대진을 **실제로 만든다.** 리그 상태 전이는
운영자 경로를 그대로 밟아야만 재현되기 때문에 읽기만으로는 검증이 불가능하다. 대신:

- 만드는 것은 전부 `(테스트)` 접두사를 달아 실제 운영 데이터와 구분한다.
- 알림 스크립트는 `SERIES_ID` 를 받아 **이미 만든 시리즈를 재사용**한다 — 재실행이 데이터를
  계속 불리지 않게 하려는 것이니, 재현 시엔 새로 만들지 말고 이 환경변수를 쓴다.
- 지우지는 않는다. 정리는 운영자 판단이라 스크립트가 임의로 삭제하지 않는다.

스크린샷은 `OUT_DIR`(기본값은 각 스크립트 상단) 에 남는다.

## 배포 창을 피할 것

alpha 배포 중에는 502 가 뜬다 — 배포 창 안에서 측정하면 멀쩡한 화면을 결함으로 오진한다
(2026-08-13 실사고). 측정 전에 배포가 끝났는지 확인한다.

```bash
gh run list --workflow deploy-alpha.yml --limit 1 \
  --json headSha,status,conclusion --jq '.[0]'
# 그리고 그 SHA 가 내 머지를 포함하는지:
git merge-base --is-ancestor <내 머지 커밋> <배포 SHA> && echo "포함됨"
```

## 요소 확인은 `:visible` 로 좁힌 뒤 판정한다 (2026-08-30 실사고)

**이 앱은 데스크톱/모바일 JSX 를 둘 다 렌더하고 CSS 로 한쪽을 숨긴다**
(`.tm-show-desktop` / `.tm-hide-desktop`, 경계 1024px). 그래서 **숨은 노드가 항상 DOM 에
있다.** 이걸 모르고 쓰면 아래 둘이 **양방향으로 거짓말한다.**

| 쓰면 안 되는 것 | 어떻게 속나 |
|---|---|
| `locator.count()` · `querySelectorAll` | 숨은 노드까지 세서 **없는데 있다고** 한다. 390 뷰포트에서 링크 10개를 세고 "모바일에 진입점 있다"고 판정했는데 그건 데스크톱 노드였다 — 실제로는 모바일에 그 기능으로 가는 길이 아예 없었다. |
| `waitForSelector(sel)` (`state: 'visible'` 포함) | 여러 노드에 맞으면 **DOM 순서상 첫 매치**만 붙잡고 기다린다. 그게 숨은 데스크톱 노드면 뒤쪽 모바일 노드가 멀쩡히 보여도 타임아웃 — **있는데 없다고** 한다. |

**두 세션이 각자 같은 실수를 했다.** 하나는 `count()` 로, 하나는 `waitForSelector` 로.

```js
// 잘못
await page.waitForSelector('a[href*="/tactics/"]');
const n = await page.locator('a[href*="/tactics/"]').count();

// 맞게 — 매칭 단계에서 숨은 노드를 걷어낸다
await page.waitForSelector('a[href*="/tactics/"]:visible', { state: 'visible' });
const n = await page.locator('a[href*="/tactics/"]:visible').count();
```

**고정 대기(`waitForTimeout`)로 화면 준비를 판정하지 않는다.** 조회 중에 스스로 숨는
섹션(빈 카드를 얹지 않으려는 의도)이 있어서 **아직 안 온 것과 아예 없는 것이 화면상
같아 보인다** — 고정 대기는 멀쩡한 기능을 "안 나온다"로 박제하고 진짜 결함을
"느린가 보다"로 넘긴다(3.5초·8초 둘 다 그렇게 실패했다). 요소가 보일 때까지 기다리고,
안 나타나면 **경고를 남기고 진행**한다 — 그 경고가 곧 결함 신호다.

## SCHEDULED 대회 경기 만들기

`verify-alpha-participant-pinning.mjs`(P1-b)·`verify-alpha-card-suspension.mjs`(DISCIPLINE-1)는 Task 179 에서
지웠다 — 둘이 재던 대회 라인업 저장·제출 경로가 없어졌다(대회·리그 명단은 참가 명단에서 계산되고 조정 API 로만
바뀐다). 출전정지는 이제 다음 경기 명단 계산에서 빠지는 것으로 확인한다(`GET /games/:gameId/sides/:sideId/roster` 의
`suspended`).

**함정 — 참가자를 읽는 곳:** `GET /games/:id` 에는 `participants` 가 실리지 않는다. `GET /games/:id/lineups`
(`listLineups()`)만 붙여 준다 — 참가자 수를 세는 검증은 이 소스부터 확인할 것.

### 시작 전 대회 경기가 없을 때

alpha 에는 보통 시작 전 대회 경기가 **하나도 없다**(전수 확인: 전부 종료 또는 팀매치).
"재현 불가"로 접지 말고 만든다:

1. `probe-alpha-tournament-state.mjs` — confirmed 등록이 2건 이상인 대회를 찾는다
2. `add-alpha-fixture-for-pinning.mjs`(이름은 옛 용도) — 그 대회에 fixture 를 붙이고 `publish-bracket`
   (**이걸 해야 공개 API 에 `gameId` 가 생긴다** — 안 하면 계속 404)

새 대회를 만들어 신청·승인까지 밟는 경로는 관문이 많다(대회는 `draft` 로 생기고
`status !== 'open'` 이면 신청이 409, `format` 은 `league|knockout|group_knockout` 뿐,
`GET /sports` 는 없다). 이미 confirmed 등록이 있는 대회에 fixture 만 붙이는 쪽이 훨씬 짧고,
**경기를 시작하지 않으면** 대회에 되돌릴 수 없는 잠금도 안 생긴다.

자격증명은 전부 환경변수로만 받는다(`ALPHA_EMAIL`/`ALPHA_PASSWORD`) — 이 저장소는 PUBLIC 이다.

## 운영 콘솔 체험 수동 캡처

scripts/qa/tournament-ops-demo-browser.cjs는 Alpha headed Chrome을 열어 JSON stdin 명령으로 실제 화면을 클릭·캡처해요. 자격증명은 비에코 stdin으로만 받으며 세션 파일은 만들지 않아요. activity는 API 요청 method/path와 console/pageerror를 관측해요. 종료 명령은 close이며 소유 context/browser/입력을 finally에서 닫아요. 생성 경로는 docs/screenshots/tournament-ops-demo예요.

`scripts/qa/capture-tournament-admin-demo.cjs before|after`는 실제 어드민 재사용 체험의 전용 검증이에요.
Alpha의 익명 샘플만 사용하고 13개 화면을 390/768/1440에서 캡처해요. after는 실제 정보 편집·4팀 확정·대진 생성/배정·점수 확정·새로고침·초기화를 클릭해요.
`PLAYWRIGHT_CORE_MODULE`은 설치된 Playwright 모듈 경로, `QA_BROWSER_EXECUTABLE`은 headed 브라우저 실행 파일 경로예요. 자격증명은 사용하지 않아요.
증거는 `docs/screenshots/tournament-admin-demo-20261105/`에 저장하고, 소유 PID/PPID·console/network·overflow·cleanup을 JSON report로 남겨요.
