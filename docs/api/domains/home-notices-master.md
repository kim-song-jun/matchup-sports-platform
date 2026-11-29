# Domain Contract — Home, Search, Notices, Popups, Master Data

## Source Of Truth Priority

1. `apps/v1_api/src/home/home.controller.ts`, `apps/v1_api/src/notices/notices.controller.ts`,
   `apps/v1_api/src/popups/popups.controller.ts`, `apps/v1_api/src/master/master.controller.ts`,
   `apps/v1_api/src/search/search.controller.ts`, `apps/v1_api/src/health/health.controller.ts`
2. `apps/v1_api/src/admin/admin.controller.ts` (notices/popups/content-assets admin CRUD)
3. `apps/v1_api/src/admin/dto/*.ts`

## Endpoint Matrix

| Method | Path | Auth | Query / Body | Response |
|---|---|---|---|---|
| GET | `/api/v1/health` | public | none | runtime health |
| GET | `/api/v1/master/sports` | public | none | sports and levels |
| GET | `/api/v1/master/regions` | public | none | region tree/list |
| POST | `/api/v1/master/regions/resolve-location` | public | `{ locationConsentAccepted: true, latitude, longitude }` | `{ region, source: 'kakao' \| 'nearest' \| 'none', distanceMeters? }` |
| GET | `/api/v1/home` | optional user | `sportId?`, `regionId?` | aggregate with independent popup and notices |
| GET | `/api/v1/home/recommendations` | optional user | `sportId?`, `regionId?`, `limit?` max 20 | recommendation list |
| GET | `/api/v1/popups/active` | public | `screen`, `path?` | `{ popup: active popup or null }` |
| GET | `/api/v1/notices` | public | service-defined list filters | published notice list |
| GET | `/api/v1/notices/:noticeId` | visibility-dependent | path id | notice detail (includes `updatedAt`, used as Article `dateModified`) |
| GET | `/api/v1/search/recent` | optional user | `x-v1-search-session-id` header | recent search history for the user/session |
| POST | `/api/v1/search/recent` | optional user | `x-v1-search-session-id` header + `RecordSearchDto` | records one search term |
| GET | `/api/v1/admin/notices` | active admin | `status?`, `category?`, `audience?`, `q?`, `cursor?`, `limit?` | notice cursor page |
| POST | `/api/v1/admin/notices` | owner/ops | `{ audience, category, title, content, status }` | created notice with content + derived body |
| PATCH | `/api/v1/admin/notices/:noticeId` | owner/ops | same notice payload | updated notice |
| DELETE | `/api/v1/admin/notices/:noticeId` | owner/ops | path id | `{ noticeId, deleted: true }` |
| GET | `/api/v1/admin/popups` | active admin | `status?`, `q?`, `cursor?`, `limit?` | popup cursor page |
| GET | `/api/v1/admin/popups/:popupId` | active admin | path id | popup detail |
| POST | `/api/v1/admin/popups` | owner/ops | `{ audience, title, content, status, targetScreens[], targetPaths[], linkUrl?, linkLabel?, displayStartAt?, displayEndAt? }` | created popup with content + derived body |
| PATCH | `/api/v1/admin/popups/:popupId` | owner/ops | same popup payload | updated popup |
| DELETE | `/api/v1/admin/popups/:popupId` | owner/ops | path id | `{ popupId, deleted: true }` |
| POST | `/api/v1/admin/content-assets` | owner/ops | multipart file (JPEG/PNG/WebP, max 5MB) | `{ assetId, url, status, width, height }` temporary managed asset |
| DELETE | `/api/v1/admin/content-assets/:assetId` | owner/ops | temporary asset id | `{ assetId, deleted: true }` |

`GET /api/v1/popups/active?screen={screen}&path={exactPath}`는 활성 exact-path 팝업을 우선하고,
없으면 기존 screen 팝업을 반환한다. `path`는 query/hash 없는 내부 사용자 경로만 허용한다.

## Contract Notes

- `v1_notices`와 `v1_popups`는 독립된 콘텐츠 소스다.
- 공지·팝업 콘텐츠는 정본 Tiptap JSON이다. `body`는 검색·요약·레거시 행을 위해 서버가 파생한 평문 투영이다.
- 허용 콘텐츠: 문단, 2~3단계 헤딩, 불릿/순서 목록, 인용, 구분선, 줄바꿈, 좌/중/우 정렬, 굵게/기울임/밑줄/취소선, 안전한 링크, 관리형 이미지.
- Tiptap이 정렬 없는 문단/헤딩을 `textAlign=null`로 직렬화할 수 있다 — API는 이를 기본 정렬로 취급하고 저장 전 속성을 제거한다. 다른 정렬 값은 그대로면 무효다.
- Tiptap Image는 `title`/`width`/`height`를 `null`로 직렬화할 수 있다 — 이 기본 전송 속성은 저장 전 제거된다. 이미지 `width`/`height`는 화면 크기(px)이고, 둘 다 1~65535 정수일 때만 저장된다(한쪽만·0·소수·문자열은 무효). 알 수 없는 이미지 속성은 무효다.
- 업로드 응답의 `width`/`height`는 서버가 파일 머리(PNG IHDR·JPEG 프레임 머리·WebP VP8/VP8L/VP8X)에서 읽은 화면 크기다. JPEG EXIF 방향 5~8은 가로·세로를 바꾼다. 읽지 못하면 둘 다 `null`. 편집기는 이 값을 이미지 노드에 실어 저장하고, 웹은 그 크기로 그림이 오기 전에 자리를 잡는다.
- 공개 팝업(`GET /popups/active`)·공지 상세(`GET /notices/:id`)·어드민 팝업/공지 목록·상세·생성·수정 응답은 크기 없이 저장된 관리형 이미지 노드에 파일에서 읽은 `width`/`height`를 채워 보낸다(저장값은 바꾸지 않음, 결과는 URL 별로 프로세스 메모리에 기억). 파일이 없거나 읽지 못하면 크기 없이 보내고, 웹은 그 그림을 3:2 고정 자리에 그린다.
- 빈 문단/헤딩 노드는 `content`를 생략할 수 있고 빈 배열로 정규화된다. Tiptap Link의 기본 target/rel/class/title 전송 속성은 제거되고, 커스텀 링크 표시 속성은 여전히 무효다.
- Raw HTML, 알 수 없는 노드/속성, 안전하지 않은 링크, base64/외부 이미지, alt 텍스트 없는 이미지, 서버 한도 초과 콘텐츠는 `400 INVALID_RICH_CONTENT`.
- 관리형 이미지는 같은 관리자가 업로드한 임시 asset을 참조해야 한다. 저장하면 그 공지/팝업이 소유권을 갖고, 참조를 제거하면 미참조 asset 레코드와 파일이 삭제된다.
- 에디터에서 명시적으로 취소/전환하면 그 세션에서 올린 임시 asset을 삭제한다. 브라우저·탭이 정리 전에 종료되면 API가 24시간 뒤 시작 시점 + 매시간 sweep으로 여전히 미부착인 임시 asset을 제거한다.
- Stale cleanup은 레코드와 저장 파일을 지우기 전에 임시 상태·나이·공지/팝업 소유권 부재를 원자적으로 검증한다 — 동시에 소유권이 생긴 asset은 삭제하지 않는다.
- Admin mutation DTO가 받는 공지 카테고리는 `안내 | 업데이트`다. `pinned`는 공지 필드가 아니다.
- 팝업 상태 라벨은 UI 전용 매핑이다: `published`=공개, `archived`=비공개, `draft`=초안.
- 팝업 노출 종료는 시작보다 늦어야 한다. 잘못된 범위는 `400 INVALID_DISPLAY_WINDOW`.
- 팝업 타깃 화면은 `home, matches, team_matches, teams, tournaments, lessons, marketplace, mercenary, venues, community, chat, notifications, profile, my`다. 최소 1개 필수.
- 팝업 링크는 root-relative 내부 경로 또는 HTTPS URL만 허용한다. URL 없는 label, 안전하지 않은 scheme은 `400 INVALID_POPUP_LINK`.
- 활성 팝업 조회는 요청 화면을 타깃하는 published + public 팝업 중 가장 최근 것을, 선택적 시작이 지금 이전이고 선택적 종료가 지금 이후인 것만 선택한다.
- 홈 팝업은 하위호환을 위해 `screen=home`으로 같은 조회를 쓴다.
- 홈 공지는 최근 published + public 공지를 담으며 팝업 콘텐츠는 함께 제공하지 않는다.
- 팝업 삭제는 `popup.delete`, 공지 삭제는 `notice.delete` 감사 이벤트를 남긴다.
- 마스터 데이터(`master/sports`, `master/regions`)는 v1 사용자 API에서 read-only다.
- `POST /master/regions/resolve-location`은 DB를 쓰지 않는다. 좌표를 지역으로 바꿀 때 카카오 로컬 API(`coord2regioncode`)를 부르는 키는 장소 검색과 같은 출처인 `IntegrationSettingsService.getKakaoRestApiKey()`(어드민 연동 설정 값, 없으면 `KAKAO_REST_API_KEY`)다. 로그인용 `KAKAO_CLIENT_ID`는 쓰지 않는다. 키가 없으면 카카오를 부르지 않고 가장 가까운 지역 계산으로 답하며(`source: 'nearest'`, 가까운 지역도 없으면 `'none'`), 호출이 3초 안에 끝나지 않거나 실패해도 같은 경로로 답하고 서버 로그에 warn 한 줄(상태 코드·사유, 좌표와 키는 남기지 않음)을 남긴다.

## `GET /api/v1/home` — `summary.monthlyMatches` (Task 180 F85)

"이번 달 경기" — 마이 `GET /me/activity-summary` 의 `monthly.matchCount` 와 같은 집계 함수로 센다(끝난 개인 매치
참가 + 공식 팀매치 출전, KST 달). 신청만 한 매치는 세지 않고 `pendingLabel`("대기 중인 신청 N건")로 따로 싣는다.

## `GET /api/v1/home` — `teamActivity` (Task 180 G7)

로그인 사용자에게 홈 맨 위 "다음 경기" 카드와 팀 유도 배너의 재료를 싣는다. 비로그인은
`{ hasTeam: false, nextGame: null, pendingInvitations: null, pendingJoinRequests: null }`.
계산이 실패하면 홈 전체를 죽이지 않고 `teamActivity: null` 을 준다 — `null` 은 "팀이 없다"가 아니라
"계산하지 못했다"이므로 클라이언트는 그 영역을 그리지 않는다.

- `hasTeam`: 활성 팀(활성 멤버십 + 활성·미삭제 팀)이 하나라도 있는지. `false` 면 그 자리가 "먼저 해 볼 일" 빈 상태다.
- `nextGame`: 내 활성 팀들의 경기(`status=matched`, `startAt >= now - 3시간`, 또는 아래 시각 미정 대회 경기의
  `startAt IS NULL`) 중 가장 가까운 하나 — 리그·대회·친선 팀매치. 수집은 팀 상세
  `GET /teams/:teamId/upcoming-games` 와 같은 경로(`LineupTodoService`)다. 권한 경계는 서비스 계층의 멤버십 조회이며,
  내 팀이 아닌 팀의 경기는 더 가까워도 나오지 않는다.
  - **킥오프 뒤에도 남는다(2026-10-01 결정).** 결과가 나가 팀매치가 `completed` 가 되면(친선 결과 제출·대회·리그
    콘솔 종료) 바로 다음 경기로, 결과가 늦어도 킥오프 + 3시간이 지나면 다음 경기로 넘어간다. `scheduledAt` 이
    지났으면 웹은 "진행 중" 으로 그린다. 이 3시간 유예는 홈 카드만이다 — 할 일·리마인더는 여전히 `startAt >= now` 이고,
    팀 상세 다가오는 경기는 3시간 유예 대신 킥오프가 지났어도 게임이 `SCHEDULED` 인 대회 경기와 시각 미정 대회 경기를
    따로 받는다(`GET /teams/:teamId/upcoming-games`, `games.md`).
  - **시각 미정 대회 경기도 후보다(MD-QA #228, 2026-11-07).** 시각 있는 경기가 하나도 없을 때만, 상대가 정해졌지만
    킥오프 시각이 아직 없는 대회 경기(게임 `SCHEDULED`, 진행 중 대회, 리그·친선 제외, 대진 공개 후 — `bracketPublishedAt` 이 있거나 예약 공개 시각이 지남)가 뽑히고 `scheduledAt` 은 `null`
    이다. 여럿이면 대회 진행 순서(단계 → 라운드 → 대진 번호 → 차수)로 첫 경기다. 웹은 시간 자리에 "일정 미정"을 적는다.
    팀원·팀장 모두 같은 규칙이며 라인업 할 일·알림은 이 범위를 넓히지 않는다.
  `{ gameId, teamMatchId, competitionKind, competitionId(대회 id 또는 리그 id), title, opponentName, scheduledAt(시각 미정이면 null),
  placeName, teamId, teamName, viewerCanManage(owner·manager), viewerParticipating, participantCount }`.
  - `viewerParticipating` 은 서버 판정이다: 대회·리그는 계산된 경기 명단(참가 명단 − 조정 − 결장 − 출전정지)의
    출전자, 친선은 그 사이드의 가장 최근 제출본(SUBMITTED·LOCKED) 참석명단. 제출 뒤 다시 연 초안은 직전 제출본을
    밀어내지 않는다. 빠진 선수는 `false` 일 뿐 "빠졌다"는 별도 값은 없다.
  - `participantCount`: 대회·리그의 계산된 출전 인원. 친선과 기준 명단이 없는 팀은 `null`.
- `pendingInvitations`: 내가 받은 대기 초대 `{ count, latestTeamName }` — 초대함 `GET /me/invitations` 와 같은 조건
  (`invitedUserId = 나`, `status = pending`). 팀이 없어도 실린다. 없으면 `null`.
- `pendingJoinRequests`: 내가 **팀장·매니저**인 활성 팀들의 대기(`requested`) 가입 신청
  `{ count(합계), teamId·teamName(가장 많이 쌓인 팀), otherTeamCount }`. 팀원으로만 있는 팀의 신청은 세지 않는다.
  없으면 `null`. 웹은 홈 유도 배너(상한 1, 팀 초대 → 가입 신청 → 공개 동의 → 남은 후기)로 그린다.

## 통합 검색은 아직 없다

`GET /api/v1/search`(unified search)는 컨트롤러가 없다 — 검색 화면은 도메인별 목록 API를 직접
호출하거나 mock 상태로 남아 있어야 한다. 실제로 존재하는 `search.controller.ts`는 **다른 기능**인
"최근 검색어" 기록(`GET/POST /search/recent`, `x-v1-search-session-id` 헤더로 비로그인 세션도 추적)
이며, 통합 검색 결과 자체를 반환하지 않는다.

## Primary Tables

- `v1_sports`
- `v1_sport_levels`
- `v1_regions`
- `v1_notices`
- `v1_popups`
- `v1_content_assets`
- `v1_matches`
- `v1_teams`
- `v1_team_matches`
- `v1_notifications`
