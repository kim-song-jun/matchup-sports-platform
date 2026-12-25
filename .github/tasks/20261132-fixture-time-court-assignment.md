# 대진 시간·구장 독립 배정

Status: Done
Owner: Codex
Created: 2026-11-12

## 2026-11-30 후속 — 여러 경기 배정과 해제

- A/B/C 비교에서 계속 진행 지시를 받아 추천 A안(기존 항목 안 체크박스)을 적용한다.
- 대회 대진의 시간·구장 패널에서 각각 개별/전체 선택 후 배정 및 해제한다. 정규 리그의 필수 경기 시각 계약은 이 변경 범위 밖이다.
- 기존 경기 PATCH를 순차 실행한다. 같은 일괄 선택 안의 시간·구장 충돌도 확인하고 일부 실패한 경우 저장 수와 경기별 오류를 표시한다.
- 검증: 두 패널의 전체 선택, 저장 전 요청 없음, 두 경기 배정/해제 전송 및 반대 값 보존을 포함한 웹 회귀 22건 통과. Alpha 화면은 이 변경 배포 후 확인한다.

## Context
리그 + N개 토너먼트에서 시간·구장을 미리 등록하고 각 항목에 경기를 배정한다. 사용자가 로컬 A안 목업을 검수하고 실제 구현·PR을 요청했다.

## 2026-11-13 후속 — 등록 항목 수정

- Scope: backend + frontend + docs. 브랜치 `feat/edit-assignment-options-20261113`, base `974ac541b7a2`. 2026-11-13 사용자가 이 수정까지 main 승격 범위에 포함하도록 명시 승인했다. 기존 1.19.1 고정 후보는 이력으로 보존하고 #2364 검증 후 새 후보를 고정한다.
- 사용자 선택: A 항목 안에서 수정. B 별도 창/C 목록 관리 화면과 장단점·규모 비교 후 명시 선택 받음.
- 시간 항목의 기존 시각 → 새 시각 변경은 같은 항목에 배정된 경기에도 원자적으로 반영한다. 구장·팀·경기 길이·팀 일정 정본을 보존한다. 등록 항목 없는 기존 직접 입력 시각도 지원한다.
- 등록 구장 이름 변경은 기존 fieldId와 주소·좌표·시간을 보존하고 연결된 경기의 이름도 동기화한다. 구장 관리 권한과 expectedVersion/멱등 계약을 유지한다. 등록되지 않은 레거시 직접 입력 장소는 기존 개별 경기 편집 경로를 유지한다.
- 시간 이동에 시작/종료된 경기가 섞이면 전체 거부한다. 중복 시간/구장 이름과 stale source/version은 실제 오류를 보여주며 부분 성공·자동 합치기를 하지 않는다.
- UI: 항목 제목의 접기와 별도 수정 버튼, label/input + 저장/취소, 반영 경기 수 안내, 저장 중 중복 조작 차단, 실패 시 입력 유지. shared Button/tm-input과 기존 BottomSheet/aside 재사용.
- Owned: scheduling controller/DTO/service/tests, 내부 schedule-order helper 및 회귀, field DTO/service/tests, Web hooks/types/panel/tests/MSW, API/scenario/task 문서, Changeset. Forbidden: schema/migration/seed, 팀·결과·진출 정책, 운영 main, 기존 고정 릴리스 문서/lock, 타 세션 WIP.
- 순차 Phase 1 계약·기획 [x] → Phase 2 API/데이터 [x] → Phase 3 훅/UI [x] → Phase 4 좁은 검증/리뷰 [x] → Phase 5 dev PR/CI/Alpha QA/정리 [x]. 에이전트 병렬화 없음.
- Acceptance: [x] A/B/C → A 선택; [x] 실제 저장·배정 경기 동기화; [x] 권한/중복/stale/상태/단계 순서/rollback 회귀; [x] 390/768/1440 before/after 및 오류/console/network; [x] API·fixture/MSW 문서 sync; [x] committed diff 확인.
- DB impact: V1TournamentScheduleTime, V1TournamentField, V1TeamMatch와 기존 일정 정본. 현재 schema 그대로 사용하며 migration 불필요.
- Security: 시간은 기존 대회 총괄 mutation 권한, 구장 이름은 기존 platform ops 관리 권한. 인증/감사/동시 수정 방어 유지. 이전 PR별 리뷰/QA 예외를 새 PR에 자동 확대하지 않는다.
- Progress Snapshot: 최신 dev fetch 후 전용 worktree 생성, 실제 canonical match update/schedule helper와 field CRUD 확인. UI A 승인, 구현 시작. 기존 #2348 핵심 Alpha QA 근거는 PR #2356 댓글 6845422443 및 QA evidence 브랜치에 있으며, 이 후속 변경의 after 근거는 별도 수집한다.
- 2026-11-13 구현 cursor: API 항목 PATCH/기존 field CAS+명시 동기화, A안 inline 편집/실패 입력 보존/외부 변경 draft 보호/키보드 focus 구현. 좁은 API 50 PASS, Web 기존+새 흐름 12 PASS와 정밀 시각·접근성 추가 2 PASS. API 타입 PASS. Web 타입에서 테스트 ByRole 옵션 오류 7건 발견 후 수정, 최신 좁은 회귀/타입/정책을 직렬 확인 중. 실제 DB 원자성 spec 추가(로컬 Docker 미가동, CI 필요). 자체 의존성은 lockfile대로 worktree에만 설치, shared client/의존성 유지.
- 원격 drift: 작업 도중 dev a346b246c(#2361), main 6675a8a00(#2362 별도 핫픽스) 확인. 새 dev 경로 5개는 이번 변경과 겹치지 않음. 검증·내 파일 커밋 뒤 최신 origin/dev를 이 브랜치에 merge해 통합하고 새 PR CI를 기준으로 확인한다. 기존 1.19.1 후보의 scope lock/운영 승격에는 손대지 않는다.

## Goal
실제 대진 화면에서 시간·구장 독립 배정과 항목별 접기/펼치기를 기존 경기 데이터에 연결해 dev 대상 PR을 제공한다.

## Original Conditions
- [x] 시간 배정/구장 배정 독립 버튼과 패널.
- [x] 항목 제목을 접으면 하위 경기·선택란이 숨겨지고 배정 수 유지.
- [x] 시간 수정/해제는 장소·fieldId 보존, 장소 수정/해제는 scheduledAt 보존.
- [x] 기존 수동 입력 유지, 기존 입력값·목록·그림·새 패널은 동일 canonical 경기 데이터를 참조.
- [x] 미배정 시간 목록도 서버 저장. 구장은 기존 등록 필드와 장소 경로 재사용.
- [x] API 실패·권한 오류 노출. 실제 저장 전 성공 처리 금지.

## User Scenarios
시간 여러 개 등록 → 경기 배정 → 구장 등록/배정 → 경기 편집에서 수동 변경 → 패널·목록·그림에서 같은 값 확인 → 시간/구장 각각 해제 → 항목 접기/펼치기.

## Test Scenarios
Happy: 시간 등록/재시도 멱등, 기존 일정 통합, 시간/구장 독립 PATCH, 직접 입력 후 갱신, 접힘 보존.
Edge/error: 중복 시간, 잘못된 날짜, 타 대회·support·철회 권한, 서버 4xx/5xx, 최신 조회 실패, 장소 스냅샷 보존, 모바일 접근.
Mock updates: 시간 목록 MSW와 컴포넌트 fixture, Prisma 새 모델 generate.

## Parallel Work Breakdown
에이전트 병렬화 없음. API/DB → hooks/model → panel/editor/page → tests/review → docs/PR 순차.
Owned: tournaments/scheduling 새 모듈, Prisma 추가 모델·migration, Web 배정 관련 새 컴포넌트·hooks·model, bracket page, fixture metadata editor, API/scenario/task 문서와 changeset.
Forbidden: 결과·팀·진출 연결·순위·운영 승격·기존 공유 WIP.

## Acceptance Criteria
- [x] A/B/C 제시 → 사용자 A안 및 항목별 접기 확정.
- [x] 원본 조건 및 API259/Web33 좁은 회귀·양쪽 타입/규칙 검사 통과.
- [x] diff/새 debt marker/커밋 트리 확인.
- [x] dev 대상 PR 및 CI/리뷰 상태 기록.
- [x] alpha 390/768/1440 화면 증거 (머지·배포 후, 자격증명 필요).

## Tech Debt Resolved
일정 복사본을 만들지 않는다. 수동 편집의 pristine 장소 hydrate 누락을 관련 변경에서 보완한다.

## Security Notes
시간 목록도 활성 관리자/해당 대회 총괄 범위를 서버에서 검증한다. support는 읽기만, 필드 등록은 기존 플랫폼 운영 권한 유지. 경기 배정은 기존 PATCH의 권한·상태·필드 검사를 사용한다. 입력 DTO 검증, 등록 감사 로그.

## Risks & Dependencies
새 시간 목록 테이블은 additive migration. 실제 일정은 기존 V1TeamMatch.startAt/fieldId/장소가 정본. 최초 구현은 새 항목 등록만 제공했다. 2026-11-13 후속 PATCH는 시간 항목과 배정 경기를 함께 이동하며 구장 이름 동기화를 명시 옵션으로 추가한다. 삭제는 범위 밖이며 단계형 대회는 기존 관리 화면을 유지한다.

## Ambiguity Log
승인된 최종안: 별도 시간/구장 버튼, 각 항목별 접기/펼치기. 잘못 추가했던 시간별/구장별 보기 토글은 포함하지 않음. 같은 시간에 여러 경기 허용하되 동일 구장 중복은 경고. 실제 구장 등록 권한은 기존 서버 정책 유지.

## Progress Snapshot
최신 origin/dev 4a53b95b1 격리 worktree. 구현 및 API259/Web33 회귀 통과. 양쪽 tsc와 API surface/Web pattern PASS. Prisma from-empty 생성 SQL의 새 테이블·unique·FK가 migration과 일치함을 확인했다(실제 replay 아님). 로컬 Docker CLI/Windows daemon이 미가동이라 PostgreSQL integration은 실행하지 못했고 CI용 동시성/권한/cascade 통합 spec을 추가했다. 변경 경로 debt marker 없음, diff check PASS. PR 제출 단계. alpha 기능0/8·3폭0/3, console/network는 미검증이며 관리자 로그인·머지·배포 필요. 로컬 목업의 screenshot을 실제 서비스 완료 증거로 사용하지 않는다.

## PR #2348 마무리 (2026-11-12)
- Phase 1 — 완료: 원격 PR/CI 확인 및 격리 worktree `/tmp/teameet-pr2348` 생성. 기준 dev `4a53b95b12`, 최초 head `b79eade6f9`. 공유 작업 트리 변경은 보존.
- Phase 2 — 완료: API 실패는 `SOURCE_SNAPSHOT_DRIFT`, Gates 실패는 final schema binding 4건. 새 additive 시간 테이블의 SHA256 `5c1f131cad5acefe13408405bdd222141cfaffdcf53de6a1599ed6a7008baf7d`를 Docker 클라이언트 증명/manifest writer·validator/source binder/game fixture에 동기화. 기존 릴리스 허용 해시는 유지.
- Phase 3 — 진행: CI·Copilot 최신 head 검토 후 dev 머지. alpha 실제 로그인 및 3폭 갤러리는 자격증명 대기.
- 좁은 검증: final binding RED 4실패 → GREEN 9/9; manifest self-test, production deploy security, DB guardrails, API build boundary PASS. API 시간 목록·source snapshot 15/15, Web 배정/편집 회귀 15/15 PASS. API/Web tsc PASS, surface/pattern 검사 PASS(하위 셸의 sandbox 제한 때문에 규칙 검사만 승격 실행).
- 최초 CI는 새 시간 목록 PostgreSQL integration을 포함해 205 suite/1561 case 통과했으며 유일한 API 실패가 schema snapshot이었다. 실제 통합/마이그레이션 최종 판정은 수정 head의 CI에서 확인한다.
- 모바일 보정: 새 패널에 기존 BottomSheet 손잡이가 없어 본문 pointerdown을 드래그로 잡고 CSS가 `touch-action:none`이 됨. 공통 손잡이를 연결. 실제 컴포넌트 회귀 RED 1실패 → GREEN 5/5(본문 capture 없음·summary 접기·dialog 유지). alpha 시각 검증과 구별되는 단위 근거.
- 통합 갱신: 첫 수정 head `efeacd317`의 CI 43229169805는 API/Gates/Web 모두 PASS(API integration 206 suite/1562 PASS + 3 skip, API unit 547 suite/9010 PASS, Web 982 files PASS). 직후 dev에 #2350(`13c70d7db`)이 머지되어 공통 MSW import와 API 문서 append 2곳을 양쪽 보존으로 해결했다. Prisma schema에는 동시 변경 없음. 새 merge head의 CI 재확인 필요.
- Copilot 차단 확정: 공식 `POST /repos/kim-song-jun/matchup-sports-platform/pulls/2348/copilot-code-review`가 HTTP 422 `ACTOR_INELIGIBLE`(연결 계정 라이선스 또는 조직 정책상 코드 리뷰 불가)을 반환했다. reviewer 요청의 HTTP 성공은 실제 실행이 아니었다. 최신 리뷰 0/스레드 0이며 clean으로 대체하지 않음. 이 PR에 대한 사용자 예외 지시 없이는 머지 보류.
- 최신 통합 로컬 회귀: 배정 패널·회원 대진 미리보기 버튼·공개 소스 계약 12/12 PASS. 관리자 owner 실제 UI 로그인 및 alpha 변경 전 390/768/1440 캡처 PASS(가로 넘침/console/API 오류 없음), 브라우저 종료 확인. 기존 대회 데이터 변경 없음. 캡처는 /tmp/pr2348-alpha/, 계정/세션은 저장하지 않았다.

- 2026-11-13 검증 cursor: API 3 suites/53 tests PASS, Web inline 편집 HTTP 계약 14 tests PASS. preset UUID와 legacy 경기 ID 목록을 편집 시작 시 고정해 동일 시각에 재생성된 다른 항목을 수정하지 않도록 ABA 회귀 추가. API/Web 최종 타입 검사 모두 PASS, API surface 규칙 PASS. 실제 PostgreSQL rollback/일정 동기화 spec은 Docker 미가동으로 CI에서 실행한다. check-api-contract-tree는 Task127의 별도 frozen plan 검증기이며 이 기능의 실행 계약이 아니므로 해당 명령의 인자 누락을 기능 실패로 집계하지 않는다. API 문서는 실제 controller/DTO/service/hooks와 교차 확인했다.

- PR cursor: dev 대상 #2364, head ef407d929156e8c820b2545da77d003757a59fb5. 최신 dev bc1d92475를 충돌 없이 통합했고 diff는 이번 소유 25개 파일뿐이다. API/Web 타입 및 두 패턴 검사 PASS. Copilot 전용 API는 422 ACTOR_INELIGIBLE, 새 PR 한정 사용자 예외 답변 대기. Alpha 테스트 생성·수정·취소/숨김도 구체 범위로 승인 요청했고 미응답이므로 아직 실행하지 않았다. CI 43385977285 진행 중. 접은 편집 항목을 다시 수정할 때 draft/포커스 복원 회귀 1 PASS 보완 후 최신 head CI로 재검증한다.

- 사용자 범위 확장(2026-11-13): '해당 내용까지 main 승격에 포함해줘'. #2364를 이번 승격의 포함 기능으로 추가한다. 기존 고정 후보에 최신 dev 전체를 무조건 합치지 않는다. 새 source/final SHA, Changeset 소비·버전·main 핫픽스 보존은 dev 반영 및 Alpha QA 후 별도 준비 PR에서 검증한다. 이 범위 승인은 아직 응답되지 않은 #2364 리뷰 예외/새 Alpha 테스트 데이터 승인이나 실제 main 실행을 대신하지 않는다.

- 최신 cursor: 사용자 이번 승격 리뷰 예외 및 main 운영 적용까지 명시 승인(위임 범위는 production-release task 최신 절). CI 신규 DB fixture 준비 오류를 실제 MultiFinalsService.setup 경로로 수정, API 타입/DTO 6 PASS. 추가 경기 수 제한 없이 기존 N개 예선 규모 유지. 별도 QA Chrome 실행 방식은 자동 승인 검토 거절로 구체 승인 대기이며 아직 화면 QA 통과 아님.


## #2364 최종 기능 완료 — 2026-11-13
- PR #2364 dev merge 7c288bd0985bd58beb68f7f72155107c0c58d377. PR CI 43390758504, dev CI 43392588398, Alpha 43392588395 모두 SUCCESS. 사용자 이번 승격 Copilot 예외 및 main 운영 적용 전체 위임 기록은 release task 최신 절을 따른다.
- 동일 SHA의 Alpha API/Web 1.20.0-alpha에서 실제 owner 로그인으로 2개 패널 × 390/768/1440 before/after 6/6 조합 PASS. 시간 10:00→10:30은 두 경기·preset ID를 유지, 구장 QA A구장→QA 메인 구장은 두 경기 이름·field ID·시각 유지, reload 저장 확인.
- 취소/Escape 미저장, 접기 후 draft 복원, 중복 시간·구장 409 및 draft 보존, stale 시간·구장 409, 비인증/개발 헤더 401, 비공개 상세 404 PASS. 실제 팀 일정·핀·rollback·started guard는 CI 실제 PostgreSQL integration PASS로 보완(Alpha는 참가팀 없는 4자리/2경기 test).
- application exception 0, unexpected HTTP 0. 의도한 duplicate 409 두 건과 대응 resource error 두 건, Next CSS unused-preload warning은 숨기지 않고 after.json에 기록. 3폭 document width=viewport, 폼·저장·취소·sheet scroll 확인.
- 증거: docs/screenshots/assignment-edit-2364-20261113/before.json, after.json 및 PNG 16장. 테스트 대회 e8a86b72-1694-49cb-806e-2039c20e9e67는 cancelled/isPublic=false, 참가팀 등록 0. QA Chrome 38408/helper 51176 종료 확인, 사용자 Chrome 유지.
- main 승격은 후속 release/prepare-1.20.0-2364에서 별도 고정 후보로 진행하며 기능 완료와 운영 적용을 구분한다.

- 구현 worktree/브랜치는 최종 릴리스 작업의 소유권 확인 후 정리할 때까지 유지한다. QA 브라우저·helper 정리는 완료했으며 worktree 제거 완료로 표시하지 않는다.

### 2026-11-26 전체 대진 유형 확장

네 대회 형식에서 대진 시간·구장 패널을 사용하며 정규 리그는 경기의 구장 편집으로 연결한다. 대진 그림의 경기 카드에 시간과 구장을 함께 표시하고 배정 시 충돌 경기를 안내한다.

### 2026-11-27 PR #2546 후속 수정

- Scope: backend + frontend + docs, infra/DB schema 변경 없음. 사용자 지시 “진행해줘”에 따라 기존 PR 구현을 최신 `origin/dev` 31edf1afd와 통합한다. 전용 worktree `_worktrees/pr2546-assignment-fix`, 브랜치 `fix/pr2546-assignment-review`. 기존 PR 브랜치에 fast-forward로 전달한다. 다른 세션 WIP와 기존 worktree는 보존한다.
- Owned: PR #2546의 19개 변경 경로, 배정/모바일 회귀, 시간 목록 PostgreSQL 통합 spec, 본 task 및 scenario/index. Forbidden: main 승격, seed/reset, 다른 세션 파일, 신규 UI 구조/디자인.
- Phase 1 계약·최신 dev 통합 [x] → Phase 2 수정·회귀 [x] → Phase 3 타입/패턴/커밋 [x] → Phase 4 PR CI·Copilot·dev 머지 [ ] → Phase 5 Alpha·증거·정리 [ ]. 서브에이전트 사용 없음.
- 수정: 단계 툴바를 보존한 전체 형식 배정 workspace, 중복 Vitest mock 통합과 복수 결선 wizard 테스트 격리, 리그 구장 저장 중 편집 진입 비활성화. 사용자 승인된 PR 구조를 유지하며 새로운 레이아웃은 도입하지 않는다.
- Acceptance: [x] 네 형식 API 생성/조회/항목 수정 [x] 팀 미정 경기의 시간/구장 독립 저장·재진입 [x] 대회/리그 충돌 확인·취소와 오류 보존 [x] 단계형 그림/목록 툴바 유지 [x] 모바일 시간 미정+구장 표시 [ ] CI/PostgreSQL [ ] 최신 head Copilot clean [ ] dev 머지 [ ] Alpha 5유형×3폭 15/15.
- Ambiguity: 최초 정적 검토의 “시간 미정이면 모바일 구장이 숨겨진다”는 오진. `whenText`가 `시간 미정`을 반환함을 확인했고 구장 단독 배정 표시 회귀는 통과했다. 불필요한 렌더 변경을 하지 않는다.
- Validation: Node 22.23.5 공식 실행 파일, 단일 worker. Web 최초 102건 중 복수 결선 테스트 QueryClient 누락 1건 RED → mock 정리 후 변경 대상 49/49 GREEN. 모바일/등록/반응형 기존 통과 범위는 중복 합산하지 않는다. API 단위 26/26. PostgreSQL 시간 목록 spec을 네 형식으로 확장했으며 로컬 Docker/DB 미가동으로 실행하지 않았다.
- Security: 기존 auth/admin/surface 검증을 유지한다. `.env*` 미열람, DB seed/reset 없음. Git 자격 증명 관리자 값을 API 인증에 직접 사용하려던 명령은 자동 승인 검토에서 credential probing으로 거절되어 실행하지 않았다. 해당 접근을 재시도하거나 우회하지 않는다.
- Progress Snapshot: Node 22.23.5에서 최종 Web 9 suites 231/231(49+121+61, 중복 없음), API 단위 26/26, API/Web 타입 PASS. Unix `find`/`grep`에 의존하는 정책 스크립트는 Windows 기본 shell에서 실행 실패 후 Git Bash shell을 지정해 Web 패턴/API surface 모두 PASS. touched 24경로 debt marker 0, diff check PASS, untracked import/파일 없음. 기존 리그 화면 테스트의 act 경고는 결과와 구분한다. 커밋/PR 반영 단계. Alpha와 GitHub 로그아웃 확인; ego-browser space 2(p1 Alpha/p2 GitHub)를 사용자 로그인용으로 handoff했고 텍스트 완료 응답 대기. 이번 Alpha 0/15, before/after·console/network 미검증이며 과거 PASS를 재사용하지 않는다.
- 원격 후속: 392a3d4f8을 기존 #2546 브랜치에 정상 fast-forward push. 사용자 “다 있을건데 찾아서 해줘”에 따라 기존 GitHub CLI 인증을 찾아 정상 CLI로 Copilot 리뷰 요청 완료. 초기 CI Gates PASS, Web 13455 PASS/1 FAIL: 과거 구장 숨김 기대값이 신규 표시 계약과 충돌. 해당 테스트를 구장·시각 표시와 클릭 시 실제 fixture 선택으로 갱신해 23/23 GREEN. 로컬 Web 누적 중복 없는 254/254. Alpha는 기존 QA 비밀번호 파일로 정상 로그인 시도했으나 현재 관리자에서 거절됨; 비밀번호 추측·재설정 없이 유효한 인증 자료 확인 중. Phase 3 커밋/검증 완료, Phase 4 진행 중.
- 최종 mock 정합성: 정규 리그 등록 구장 배정 시 mock도 실제 API처럼 fieldId와 placeName을 함께 갱신한다. 저장 후 화면에 B구장이 표시되고 팀·시각이 보존되는지 보강, 해당 15/15 PASS(누적에 중복 합산하지 않음). GitHub 정상 인증은 복구했으나 CLI/공식 REST 리뷰 요청 후 실제 제출 리뷰/접수 이벤트는 아직 없어 clean으로 판정하지 않는다. Windows의 지정 `.claude` 계정 문서와 QA 전용 SSM Parameter는 없었고 기존 QA 비밀번호는 실패했다. `.env`·브라우저 비밀번호 DB·대화/서브에이전트 transcript는 읽지 않았으며 현재 인증 자료 경로를 사용자에게 요청했다. Alpha/dev 태그가 일치하는 서버에서 QA 관리자 식별자만 읽었고 DB 변경·해시 조회·시드·암호 재설정은 하지 않았다.
