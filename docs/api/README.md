결과 무효는 `결과 무효` 정확 입력을 요구하며, 대회 경기는 기존 이력을 보존하고 시작 전 대진으로 복구할 수 있다. [결과 무효·복구 계약](./domains/tournament-operations.md#결과-무효-후-대진-복구-2026-11-27).

대회 대진 상단 초기화는 preview snapshot 확인 후 같은 상태만 초기화한다. 참가 신청·설정·등록 시간/구장은 보존하며 진행·기록·결과가 있는 경기는 차단한다. [초기화 계약](./domains/tournaments.md#대진-상단-초기화-2026-11-27).

대회 취소는 공백이 아닌 사유(최대 500자)를 필수로 받고 양쪽 감사 이력에 저장한다. [상태 변경 계약](./domains/tournaments.md).

회원 조회 중 채팅 API 전체는 `403 MEMBER_ACCESS_CHAT_DENIED`이며 알림 설정 GET은 저장 없이 읽는다. [관리자 계약](./domains/admin-and-ops.md#회원-화면-대리-조회-2026-11-19), [알림 설정](./domains/notifications.md#getpatch-notification-preferences).

Alpha 목업 생성에 예선+순위별 결선 리그 카테고리를 추가한다. 기존 팀 수·상태 선택을 유지하며20팀·등록7명·출전설정6명·70경기를 만든다. 실제 신청 검증과 구분하며 환경·권한·오류 계약은 [대회 API](./domains/tournaments.md#alpha-목업-순위별-리그-카테고리-2026-11-19)를 따른다.

대회 생성·접수는 제출 상태 CAS, 종료·취소 후 신규 확정 차단, 과거 마감의 접수 시작 차단을 적용한다. 오류·멱등 계약은 [대회 계약](./domains/tournaments.md#생성접수-상태-보호-2026-11-18)을 따른다.

대회·리그 경기는 빈 출전 명단이어도 시작·익명 팀 득점·종료를 허용한다. 선수별 기록은 현재 유효 명단에 한하며 가상 참가자는 만들지 않는다. [경기 운영 계약](./domains/games.md#tournament-and-league-operation-without-a-roster-2026-11-14).

리그+N개 토너먼트 대진의 시간·구장 독립 배정 및 대회별 재사용 시간 목록은 [대회 계약](./domains/tournaments.md#대진-시간구장-독립-배정-2026-11-12)을 따른다. 실제 경기 값과 기존 수동 편집 경로는 동일하다.
등록 항목의 시간/구장 이름 수정은 [수정 계약](./domains/tournaments.md#등록-항목-수정-2026-11-13)을 따른다. 시간 PATCH는 배정 경기·팀 일정을 함께 이동하며, 구장 이름 동기화는 기존 버전·멱등 API의 명시 옵션이다.

리그+토너먼트의 조 이름 수정은 구조 편집과 분리한다. 저장 이름은 공개 일정·대진·경기 결과에 반영하며 예선 설정과 revision을 원자적으로 갱신한다. 기존 N개 토너먼트의 자동 생성 명칭은 선행 PR #2181의 짝수 6팀 이상 강수 규칙에 맞춰 보정한다. [대회 계약](./domains/tournaments.md#조-이름과-결선-규모-표시-2026-11-06).

배정된 대회의 활성 디렉터는 빠른 결과 입력·공식 확정·무효화도 허용한다. 게임 ID의 실제 소속 대회를 확인하며 리그 디렉터의 별도 제한은 유지한다. [대회 권한 계약](./domains/tournaments.md#scoped-director-management).

리그 + N개 토너먼트는 토너먼트별 독립 진출팀 확정과 공식 순위 기반 추천/4개 조 12팀 교차 배치를 제공한다. 미리보기는 저장하지 않으며 확정은 선택한 결선만 원자적으로 변경한다. [대회 계약](./domains/tournaments.md#토너먼트-하나의-진출팀-확정-2026-11-06).

수상 추천용 관리자 선수 기록 조회는 해당 대회의 활성 디렉터도 허용하며, 다른 대회는 403으로 거부한다. [대회 권한 계약](./domains/tournaments.md#scoped-director-management)을 따른다.

N개 토너먼트 대회의 독립 대진 초기화와 예선 수정도 활성 디렉터의 담당 대회 권한으로 보호한다. 대진이 없는 상태의 예선 수정, 수동·자동·부분 팀 배정은 [대회 계약](./domains/tournaments.md)을 따른다.

토너먼트별 최종 순위는 공식 결승 및 3·4위전 결과를 범위별로 표시한다. N개 결선은 팀 미정 상태로 선생성할 수 있고, 조별 전체 순위·동률을 확인해 후속 배정할 때 같은 구조의 경기 ID와 일정을 유지한다. 미리보기·시상·공용 MSW 계약은 [대회 계약](./domains/tournaments.md)을 따른다.

관리자 대회 CRUD 응답은 저장된 nullable `kind`를 포함하며 대진·시상 기능의 종류 판정에 사용한다. [대회 계약](./domains/tournaments.md)을 따른다.

[6강 결승 직행 API 계약](./domains/tournaments.md#6강-결승-직행-방식-2026-10-28): 6팀 방식 설정, 템플릿 생성, 진출 조회/수동 결정, 공개 대진표 메타데이터.

대진 v2는 조마다 `groups[].legs`로 1·2회전을 따로 설정한다. 기존 최상위 `legs`와 초안 복원은 호환되며 [대회 계약](./domains/tournaments.md#유연한-대진-v2-2026-10-27)을 따른다.

대회 시상 계획은 팀·개인·기타 분류를 명시해 저장하며, 자유 시상명과 우승·1위·1등 별칭을 지원한다. 기존 텍스트와 신규 분류 문자열 포맷은 [시상 계획 계약](./domains/tournaments.md#categorized-prize-plans)을 따른다.

신규 가입자의 경기 기록은 기본 공개이며, 기존 회원은 활성·가입 완료·미설정인 경우에만 공개로 초기화한다. 직접 비공개 선택과 실명·개별 기록 숨김 정책은 유지한다. [가입 계약](./domains/auth.md#signup-flow) · [설정 계약](./domains/users.md#경기-기록-공개-설정).

자책골은 점수가 올라간 팀 영역에 표시한다. 공개 일정·경기 상세의 `side`, 팀 전적의 `own/opponent`, 공식 결과 득점의 `team`은 득점 귀속 `sideId`를 따른다. 선수 이름·프로필과 `OWN_GOAL`/`ownGoal`·OG 표시는 실제 행위 선수를 유지하며 개인 득점에는 합산하지 않는다. 라이브 이벤트와 공식 revision JSON에 동일하게 적용한다. [공개 기록 계약](./domains/public-records.md#own-goal-display-side-2026-10-22).

템플릿 경기 전체 삭제 후에도 조별 자리 비우기가 편성을 정리하며, 조 삭제는 미사용 빈 자리/고아 편성만 원자적으로 정리한다. 실제 배정·경기·참조는 계속 보호한다. [대회 계약](./domains/tournaments.md) 참고.

결선 배정 미리보기의 version/sourceVersion은 동일한 조별 원천의 DB 반환 순서에 영향받지 않는다. 실제 성적·순위·대진 변경과 시작 경기 보호는 유지하며 [대회 계약](./domains/tournaments.md)을 따른다.

리그 표시는 모집완료·진행 중·보류·종료 4개로 통일한다. 호환 `draft`는 저장 상태 `draft/open/closed` 전체를 묶으며 모집 가능 여부·공개 여부는 별도다. 내 담당 대회는 `tournamentKind`로 종류를 구분한다. [리그 표시 계약](./domains/league-matches.md#league-display-states-2026-10-19).

신규 리그는 모집완료(`closed`)로 생성하고 운영자가 명시적으로 시작한다. 관리자 목록·상세는 `lifecycleStatus`를 제공하며, 시작 전 경기 시작·결과 초안 생성·제출은 `409 LEAGUE_NOT_STARTED`다. 생성 정원은 처음 선택한 서로 다른 팀 수 이상이어야 한다. [리그 계약](./domains/league-matches.md#new-league-lifecycle-2026-10-18)을 따른다.

리그 목록/상세 이미지 독립 저장 및 기존 이미지 보존: [이미지 계약](./domains/league-matches.md#cover-image-목록상세-이미지).

경기별 골키퍼 지정 (2026-10-14): 명단 조회에 `goalkeeper`를 추가하고 팀 일괄 명단 API에 복수 지정 `SET_GOALKEEPER`를 지원한다. [Games 계약](./domains/games.md#경기-명단-gk-지정-task-20261082)을 확인한다.

일반 팀매치 경기 운영의 명령·이벤트 요청은 `takeoverToken` 생략을 transport에서 허용한다. 생략 시에도 GamesService의 기존 host/lease 권한 판정이 최종 기준이며, tournament-scoped 운영은 기존 유효 lease를 요구한다. 제공 값은 공백 문자가 아닌 문자를 하나 이상 포함한 문자열이어야 하며 원문 그대로 전달된다. 빈 문자열·공백 전용 문자열·`null`·잘못된 타입은 계속 validation error다. [Games](./domains/games.md) · [Game realtime](./domains/game-realtime.md).

# Teameet v1 API contracts

2개 조 각3팀 진출 결선의 교차 자동 추천은 실제 승자 연결을 따라 조1위와 같은 조2위를 반대편에 배정한다. 미리보기의 `opponentWinnerFixtureId`를 사용하며 수동·시드순 배정은 유지한다. [결선 배정 계약](./domains/tournaments.md).

대회 디렉터의 배정 대회 전체 관리는 [대회 관리 권한 계약](./domains/tournaments.md#scoped-director-management)을 따른다. 기존 관리자 API를 대회 범위로 재사용하며 플랫폼 관리자 계정은 만들지 않는다.

대진 v2는 토너먼트 단독 2~64팀(조별은 합계 4~64팀), 조별 인원·진출 수와 홀수 결선, 서버 미리보기·초안·멱등 생성 계약을 제공한다. 활성화와 수동 결선 진출 표시 규칙은 [대회 v2 계약](./domains/tournaments.md#유연한-대진-v2-2026-10-27)을 따른다.

공개 대회 일정의 결선 기본 문구는 저장된 진출 연결로 보완한다(직접 문구·슬롯·실제 팀 우선). [대회 라벨 계약](./domains/tournaments.md)을 따른다.

대회 진행 중에도 미시작 경기 삭제를 허용한다. 결과·후속 대진 보호는 [대회 삭제 계약](./domains/tournaments.md#시작-전-대진-삭제-2026-10-05)을 따른다.

Personal-match online place classification: public detail includes `isOnline`; the authenticated, audited `PATCH /admin/matches/:matchId/online` sets that factual value without changing publication or search visibility. See [matches](./domains/matches.md) and [admin/ops](./domains/admin-and-ops.md).

12강 부전승 홈·어웨이 교환은 [Tournaments 계약](./domains/tournaments.md)의 `PUT /admin/tournament-slots/:slotId/bye-side`를 따른다. 저장 배치와 승자 연결을 함께 변경한다.

다른 경기로 옮길 때는 `PUT /api/v1/admin/tournament-slots/:slotId/bye-position`에 `sourceFixtureId`, `expectedSide`, `targetFixtureId`, `side`, `expectedOrigin`을 보낸다. 목적지의 기존 슬롯 ID, 승자 원천 경기 ID, 직접 배정한 팀의 참가 ID 또는 빈 자리의 목적지 경기 ID를 검증한다. 수동 부전승 저장 API는 `targetFixtureId`와 `targetSide`를 함께 받아 직행 경기를 연결한다.

Ordinary team-match period rules (MD-QA #141): host-authorized defaults, separate single/two-period selection, immutable pins and pre-play edit gates are documented in [team matches](./domains/team-matches.md#ordinary-team-match-period-rules-md-qa-141).

Public competition overall standings include nullable `teamLogoUrl` under the existing team-identity visibility gate; see [tournaments](./domains/tournaments.md#overall-standings--two-competition-kinds-two-row-shapes).

This directory is the single indexed contract tree for `apps/v1_api` and `apps/v1_web`. Swagger is reference material; the controller, DTO, service gates, integration tests, frontend hooks/types, and these canonical contracts must agree.

For every domain document here, the actual `apps/v1_api/src/**` controller/DTO/service is the
source of truth — a contract doc that disagrees with the running code is wrong and should be fixed
in the same change that discovers the drift.

Team-match lifecycle (2026-10-13): unmatched elapsed recruitment is `closed`; cancelled matches are absent from user routes and retained in admin records. Admin reopening also clears an elapsed deadline. See [team matches](./domains/team-matches.md) and [admin/ops](./domains/admin-and-ops.md).

Competition venue/field selection (2026-10-14): leagues and tournaments share a name-based field catalogue with reusable place snapshots. Existing fixture places/assignments are preserved; field selection saves place and assignment together. See [operations fields](./domains/tournament-operations.md#place-registry-integration-2026-10-14-task-20261082), [league fixtures](./domains/league-matches.md), and [tournament fixtures](./domains/tournaments.md).

## Read order

1. [Global contract](./global-contract.md)
2. Domain contract for the feature being integrated

## Canonical domain index

- [Auth](./domains/auth.md)
- [Users](./domains/users.md)
- [Matches](./domains/matches.md)
- [Teams](./domains/teams.md)
- [Team matches](./domains/team-matches.md)
- [Tournaments](./domains/tournaments.md) — 정규리그 + N개 토너먼트·수동 진출팀·범위별 시상, competition discovery filters/sort and registration capacity — 어드민 선수별 등번호·GK 저장, 대회 형식 수정·잠금 사유, 대진 생성·번호 수정·진출 연결 및 결과 계약, 5조·20팀→12강 추천·일괄 배정
- [League matches](./domains/league-matches.md)
- [Regular league public visibility](./domains/league-matches.md#public-visibility) — publication control, admin access and public read gates.
- [Games](./domains/games.md)
- [Team schedules](./domains/team-schedules.md)
- [Team internal matches](./domains/team-internal-matches.md)
- [Calendar feed](./domains/calendar-feed.md)
- [Widget](./domains/widget.md)
- [Tournament operations](./domains/tournament-operations.md)
- [Tournament operations authorization](./domains/tournament-operations-auth.md)
- [Tournament operations escalations](./domains/tournament-operations-escalations.md)
- [Game realtime](./domains/game-realtime.md)
- [Game migration and cutover](./domains/game-migration.md)
- [Public records](./domains/public-records.md)
- [Chat](./domains/chat.md)
- [Notifications](./domains/notifications.md)
- [Webhooks](./domains/webhooks.md) — Kakao unlink notification: `POST /api/v1/webhooks/kakao/unlink` (Kakao's servers call it with the representative admin key; GET is not served)
- [Home, search, notices, popups, master data](./domains/home-notices-master.md)
- [Admin and operations](./domains/admin-and-ops.md)
- [Ads](./domains/ads.md)
- [Venue rental](./domains/rental.md)
- [Supporting domains](./domains/supporting-domains.md)

Each domain appears exactly once in this index.

**Removed 2026-09-27 (v0-only, no `apps/v1_api` module — PR #1313 deleted the legacy apps that
implemented them):** Venues, Lessons, Marketplace, Payments, Mercenary. Their v0 contract docs are
kept for historical reference under `docs/archive/v0-api/domains/`, not indexed here.

## Canonical sources for the frozen SM New reference (auth/onboarding, terms, games/tournament-ops)

Current Kakao signup and existing-account linking use the [provider contact confirmation contract](./domains/auth.md#kakao-contact-confirmation-and-automatic-account-linking): no duplicate OTP for Kakao-provided contacts, preservation of the member ID, and explicit rejection of conflicting contacts.

- Frozen reference checklist: `docs/reference/sm-new-api-v1-contract-checklist.md`
- State machines: `docs/reference/sm-new-state-machines.md`
- Permissions: `docs/reference/sm-new-permission-matrix.md`
- DB design: `docs/reference/sm-new-db-v1-implementation-design.md`
- Scenario matrix: `docs/scenarios/12-v1-sm-new-e2e-scenarios.md`
- Runtime evidence: `apps/v1_api/src/**` — the frozen reference checklist used `/api/v1/sm-new`
  while the implemented Nest app uses `/api/v1`; the implementation prefix wins for runtime and
  frontend hook work. Terms, OAuth callback, email login, and signup differ from the frozen
  checklist in places where the implementation has since diverged (superseded, not simply pending —
  see [Auth](./domains/auth.md#pending-from-frozen-contract)).

## Cross-cutting references

- [Authentication and session](./auth-and-session.md)
- [Errors and validation](./errors-and-validation.md)
- [Pagination, filtering, and sorting](./pagination-filtering-and-sorting.md)
- [Uploads and media](./uploads-and-media.md)
- [Realtime and notifications](./realtime-and-notifications.md)

## Maintenance

- API prefix: `/api/v1`
- Success envelope: `{status,data,timestamp}`
- Strict input validation: `whitelist + forbidNonWhitelisted + transform`
- A controller, DTO, service, error, permission, pagination, multipart, idempotency, or frontend contract change updates the matching canonical domain file in the same change.
- No canonical index may link to a superseded contract tree.

라운드별 부전승 직접 입력과 대진표 표시 위치 계약은 [Tournaments](./domains/tournaments.md#라운드별-부전승-직접-등록-2026-10-05)에 정리한다.

- 2026-10-05: tournament bye slots allow null registration + byeId reassignment; pre-start fixture deletion archives canonical history. See [tournament contract](domains/tournaments.md).

리그 기본 정보 수정: [league-matches](domains/league-matches.md#basic-information-editing-리그-기본-정보-수정) — 실제 리그 GET/PATCH, updatedAt 충돌 검증, 기간·권한 보호 및 공개 운영 안내.

- Public league notification detail links use `/tournaments/:id?kind=league` (the kind query preserves the league icon/category) (2026-10-14). Historical `/league-matches/:id` and `/leagues/:id` links redirect to the same detail; fixture and API routes retain their existing paths.

- Task 20261083: 대회 참가 명단 GK 유지, 어드민 출전 표 GK 관리와 batch affectedGames 캐시 범위는 [games](domains/games.md)와 [teams](domains/teams.md) 참조.

2026-10-17: Tournament fixture presentation overrides and shared list/canvas schedule semantics are documented in [tournaments](./domains/tournaments.md#bracket-presentation-overrides-2026-10-17).

- 2026-10-18: 공개 대진/일정의 사용자 지정 사이드 문구·BYE 공유 문구 및 canonical 경기장 표시를 동기화했다. 상세 계약은 [tournaments](./domains/tournaments.md) 참고.

선수 추가 성별·골키퍼 (2026-10-20): 대회·리그 `POST …/players`가 선택적 boolean `goalkeeper`를 함께 저장·반환한다(생략 false). 성별은 서버 프로필 snapshot이며 클라이언트 입력을 받지 않는다. 상세 계약은 [tournaments](domains/tournaments.md)를 따른다.

대회 시작 되돌리기 (2026-10-20): 실제 경기 시작·기록·결과 전에는 사유와 함께 `in_progress → closed`를 허용한다. 관리자 상세의 `canRevertStart`를 사용하고 저장 시 잠금 안에서 재검사한다. 시작한 경기가 있으면 `409 TOURNAMENT_ALREADY_STARTED`. 상세는 [tournaments](domains/tournaments.md)를 따른다.

대회 운영콘솔의 경기별 명단 편집은 기존 roster-adjustments API를 재사용한다. 대회·리그 이벤트 및 도움 추가에서 이전 명단 참가자는 422 PARTICIPANT_NOT_IN_CURRENT_ROSTER로 거부한다. [경기 계약](./domains/games.md#운영콘솔-경기-출전-명단-2026-10-20)을 따른다.

- 조별 결과 기반 공통 결선 배정: [tournaments — 공통 결선 진출팀 배정](./domains/tournaments.md#공통-결선-진출팀-배정-2026-10-21). 수동 대진·불균등 조 지원, 기존 12강 규칙 보존.

대회 목록·상세 이미지 2장과 상세 기본 이미지까지 숨기는 `showDetailImage` 설정은 [대회 이미지 계약](./domains/tournaments.md#목록상세-이미지와-상세-숨김-2026-10-22)을 따른다.

대회 이미지 설정의 JSON boolean 검증과 관리자 종목 기본 이미지 선택도 같은 계약에서 관리한다. `showDetailImage`의 문자열/숫자 강제 변환은 허용하지 않는다.

- 2026-10-24: [경기 계약](domains/games.md#어드민-종료-경기의-출전-정정-2026-10-24)에 owner·ops 어드민의 종료 경기 EXCLUDE/REVOKE 예외 및 결과 이력 보존 계약을 반영했다.

## 결과 정정 카드 계약 보완

카드의 기존 합계와 선택적 시간별 기록(`cards.events`), 정정·재제출 검증 및 공개 프로젝션은
[games 도메인 문서](./domains/games.md#결과-정정-카드-타임라인-2026-10-24)를 따른다.

승부차기 정정의 성공·시도 횟수와 명시적 `operatorOverride:false`의 예외 승계 해제는
[대회 운영 계약](./domains/tournament-operations.md)을 따른다. 결과 정정 초안 생성과 공식 확정은 별도 단계다.

- Tournament detail qualification colors and stable named-final identity: see [tournaments](domains/tournaments.md#stable-final-destination-colors).

[단계형 대회 구성](./domains/tournaments.md#단계형-대회-구성-2026-11-09): 별도 생성에서 신규 대회만 단계·편성·진출 출처를 저장한다.
기존 데이터는 변환하지 않으며 단일 본선·복수 리그/토너먼트·3단계 이상을 지원한다.

경기별 제목 `displayTitle` 수정과 목록·그림·공개 일정 동기화: [대회 계약](./domains/tournaments.md#경기별-제목-수정-2026-11-11).

회원 대진표 조회는 관리자 세션을 유지하는 별도 `/admin/users/:id/bracket-preview` 계약이며 회원 세션을 발급하지 않는다. 상세는 [관리자·운영 계약](domains/admin-and-ops.md)의 회원 대진표 조회 절을 따른다.

- Regular league registered times: GET/POST /admin/league-matches/:leagueId/schedule-times; see [league matches](domains/league-matches.md#registered-fixture-times-2026-11-13).

단계형 대회의 자동 진출·초안/예외 배정·편성/경기 복구·단계별 경기 시간·교차 시드/6강/3위전·명시적 전체 순위는 [단계형 운영 확장 계약](./domains/tournaments.md#단계형-대회-운영-동등성-보완--2026-11-16)을 따른다. 개인 기록의 stageKey/poolKey 필터는 [기록 계약](./domains/public-records.md#단계편성별-대회-개인-기록--2026-11-16)을 따른다.

관리자 푸시 발송 캠페인(승인·예약·긴급·광고 틀·결과 집계)은
[Admin & Ops — 발송 캠페인](domains/admin-and-ops.md#발송-캠페인-task-20261219-p2-2)을, 과거 수동 발송 이력의 본문 출처·앱/웹 접수 집계는
[Admin & Ops — 과거 수동 푸시 발송 이력](domains/admin-and-ops.md#과거-수동-푸시-발송-이력-읽기-전용)을 따른다.

회원·팀별 운영 조회 context와 상태 이력·문의·참가/공식 출전 기록은 active admin 전용이며 private/no-store다. 팀 목록은 종목·지역·팀장 검색을 지원한다. [관리자·운영 계약](./domains/admin-and-ops.md#회원팀-운영-정보-2026-11-19)을 따른다.

어드민 사용자 지표(DAU·가입 단계·신청·알림 열람, owner/ops 전용)는 밤 배치 집계 표만 읽는 `GET /admin/metrics?days=7|30|90` 이다. [관리자·운영 계약](./domains/admin-and-ops.md#사용자-지표-2026-12-19-task-20261219-p3-2)을 따른다.

회원 화면 대리 조회는 최근 로그인한 owner/ops가 별도 감사 grant로 시작하는 10분 조회 전용 세션이다. 일반 로그인 쿠키는 유지하며 모든 쓰기·운영 경로·소켓은 차단하고, 종료 시 감사 기록 후 관리자 화면으로 복귀한다. [관리자·운영 계약](./domains/admin-and-ops.md#회원-화면-대리-조회-2026-11-19)을 따른다.

목업 생성의 `format=staged`는 예선·본선 기본 구성을 만든 뒤 기존 단계 편집기로 세부 설정해요. 상태·결과 제한과 응답 계약은 [단계별 목업](./domains/tournaments.md#단계별-기본-목업-staged-2026-11-26)을 따라요.

대진 초기화 POST는 정확한 confirmationText(초기화한다)를 요구하며, 변경 전 전체 대진 상태와 처리 결과 감사가 같은 트랜잭션에 저장된다. 상세는 tournaments 도메인 계약을 따른다.


단계형 대회는 공식 결과가 모두 확정된 풀리그에서 편성 팀의 순서를 운영자가 확정할 수 있다. [대회 API 계약](./domains/tournaments.md)

대진표 엑셀의 빈 대진 생성과 단계별 진출 미리보기 입력·오류 계약은 [대회 API](./domains/tournaments.md#대진표-엑셀)에 있다.

일반 조별 예선의 Excel 진출권 교환 및 특수 결선 양식은 [대회 API](./domains/tournaments.md#대진표-엑셀), 독립 정규 리그 Excel 일정 추가는 [리그 API](./domains/league-matches.md)에 기록한다.

정규리그의 경기 조합 교환 및 결과 무효 후 새 경기 ID는 [정규리그 운영 계약](./domains/league-matches.md#league-fixture-operations-2026-12-17)을 따른다.

- 조별리그 결선 단계 `fifth_place`와 생성 옵션 `fifthPlace`는 [대회 API](domains/tournaments.md)를 따른다.
