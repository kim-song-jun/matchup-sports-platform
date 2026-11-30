# 모든 조별 대진의 팀 변경·교환 진입점

Status: Implemented — PR validation in progress; Alpha after pending

## Context
- 사용자: #2572 조별 경기 팀 조합 교환의 X 원인 확인 후, 모든 대회 유형에서 기능 노출을 조사하고 “모든 조별 관련해서 넣어줘야해”라고 요청했다.
- 최신 기준: origin/dev `04bf6a847`. 브랜치 `fix/all-group-team-controls-20261129`, worktree `_worktrees/all-group-team-controls-20261129`.
- 선행 읽기 QA: 최고운영자로 Alpha 8유형 × 390/768/1440 대표 화면 24개에서 진입점 조사. 실제 배정 쓰기 0. 증거는 operator TEMP의 `group-swap-audit-20261129/`에 있으며 커밋하지 않는다.
- 조별 교환은 동일 조의 두 경기 HOME/AWAY 조합 전체를 바꾸는 기존 API 계약이다. 개별 팀을 다른 조로 이동하는 동작과 구분한다.

## Goal
모든 `phase=group` 대진에서 팀 변경·교환을 찾을 수 있게 하고, 불가능한 경우 이유와 실제 관리 경로를 제공한다.

## Original Conditions
- 대상: 조별리그→토너먼트, 리그전, 예선→여러 토너먼트, 단계형 예선/리그, 순위별 결선 리그. 기본 형식 이름이 아닌 실제 group phase로 판단한다.
- 모바일/태블릿/PC, 그림/목록에서 동등한 진입점을 제공한다.
- 기존 권한·경기 시작/결과/기록 보호·동일 조 제한·배정 CAS·일정 보존을 유지한다.
- 기존 자료와 다른 세션 WIP를 보존한다. 실제 사용자 대회에 쓰지 않는다.
- UI A/B/C 제시 후 사용자가 A안(경기 상세 공통 교환 + 상단 유지)을 선택하고 PR 생성을 요청했다.

## User Scenarios
1. 조별 예정 경기에서 교환을 열어 같은 조의 다른 경기를 선택하고 변경 전후를 확인한다.
2. 진행/기록/결과가 있거나 교환 상대가 없는 조에서도 이유를 읽을 수 있다.
3. 단계형 경기에서도 참가팀 관리 경로를 찾을 수 있다.
4. 취소·Escape·권한 없음은 쓰기 없이 종료하고, API 실패는 실제 오류를 보존한다.

## Test Scenarios
- 다섯 조별 유형의 같은 API 계약, 예정/진행/완료/취소/빈 조/상대 없음, stale 배정, 실패/취소.
- 실제 UI consumer와 요청 payload/refresh 경계를 검증한다. 구현을 그대로 따라가는 텍스트 존재 전용 테스트는 피한다.
- Alpha: 다섯 유형 × 3폭 × 그림/목록 = 30개 목표. 없는 뷰는 N/A 근거를 기록하고 분모를 숨기지 않는다.
- 호스트 부하 확인 후 최소 worker focused test. 커밋 직전 변경 범위 lint/typecheck 1회, CI 전체 검증.

## Parallel Work Breakdown
단일 에이전트 순차 수행(사용자가 병렬 에이전트를 요청하지 않음).
- [x] Phase 1: 기존 구현/계약/Alpha 문제 조사, 최신 origin/dev 격리.
- [x] Phase 2: A/B/C 제시 → 사용자 A안 선택 → 공유 진입점과 상태 구현.
- [x] Phase 3: focused 회귀, 접근성/반응형/권한/오류 코드 리뷰, 변경 경로 debt/diff 검사.
- [ ] Phase 4: docs/Changeset, dev 대상 PR·CI·머지, Alpha 실측, 소유 리소스 정리.
- Owned: v1_web bracket-canvas shared controls, 관련 tournament bracket list 소비부와 tests, 필요 시 use-bracket-tools/기존 stage dialog 연결, docs/scenarios/index.md·관련 scenario, 이 task, Changeset.
- Forbidden: main 승격, 다른 worktree/WIP, schema/seed/reset, 정규 리그를 대회 API로 우회, 사용자 대회 변경.
- API 계약 확장이 실제로 필요하면 DTO/service/integration/hooks/types/MSW/API docs를 같은 변경 범위에 추가한다.

## Acceptance Criteria
- [x] UI 선택이 구현보다 먼저 기록됨.
- [x] 모든 group phase에 공유 컨트롤을 연결(실제 Alpha after는 별도).
- [x] 교환 불가 이유와 단계 관리 안내가 모바일에도 노출됨.
- [x] 실제 확인/취소/실패/캐시 갱신·배정 보호 계약 로컬 검증.
- [ ] 코드·디자인·권한 리뷰의 blocking 문제 0.
- [ ] CI 및 Alpha 검증, dev 머지와 소유 리소스 정리.

## Tech Debt Resolved
목표: 교환 가능한 조가 없으면 액션 전체가 사라지는 상태, 모바일 stage 관리 안내 누락, 이미 배정된 팀만 있는 자리의 막힌 변경 경로를 정리한다.

## Security Notes
기존 getTournamentMutationAdmin, SCHEDULED/기록 검사, 동일 조 조건, assignment 비교와 감사 원자성을 우회하지 않는다. 읽기 전용 사용자에게 쓰기 액션을 제공하지 않는다.

## Risks & Dependencies
- 팀 자리 변경은 그 자리가 연결된 여러 경기에 영향을 줄 수 있어 단일 경기 조합 교환과 명시적으로 구분해야 한다.
- UI 선택 대기 중에는 분석/검증 계획만 준비한다.
- Alpha 검증은 ego-browser만 사용한다. 실제 저장은 소유 QA 데이터에서만 수행한다.

## Ambiguity Log
| Date | Raised by | Question | Resolution |
|---|---|---|---|
| 2026-11-29 | root | 모든 조별의 공통 진입점 위치 | A 경기 상세+상단 유지(추천), B 팀 채우기 통합, C 조 제목 관리 버튼 제시 후 사용자 A 선택. |
| 2026-11-29 | root | 배포 범위 | 최신 사용자는 PR 생성까지 요청. dev/main 머지는 실행하지 않고 CI/리뷰 및 Alpha after 대기를 명시한다. |

## Progress Snapshot
Phase 1/2/3 완료. 모든 조별의 공통 교환을 실제 데스크톱·모바일·목록 소비부에 연결했다. 기존 POST·권한·같은 조·CAS 계약을 재사용하며 API 변경 없음. 초기 소비부 테스트에 QueryClientProvider가 없었던 fixture drift 및 모바일 삽입 위치 문법 오류를 수정했다. focused 5파일 209/209 PASS 후 목록 진입점 회귀 1개 추가: 최종 두 파일은 기존71건 PASS, 새1건은 responsive 중복 DOM 선택을 보완한 재실행 PASS(고유 회귀 총210개). Web tsc 0. 패턴 검사는 Windows cmd의 grep/find 부재로 첫 실행 실패 후 해당 프로세스의 셸을 Git Bash로 지정해 원본 검사 그대로 PASS. 기존 테스트의 act 경고는 남아 있으며 새 API 실패 테스트의 로그 handler 누락은 해결했다.

환경: Windows 기본 Node 24.15.0(프로젝트는 Node22); 엔진 버전 차이를 기록하며 CI의 Node22 검증을 별도 gate로 둔다. 기존 공유 Linux 의존성이 Windows에서 해석되지 않아 그 junction 두 개만 검증 후 제거하고, 이 worktree에 frozen lockfile/ignore-scripts로 frontend만 설치했다(365 packages, lockfile 변경 없음). Docker daemon 없음; backend 변경/DB 검증 대상 없음. 사전 부하 CPU4%, 24 logical cores, free RAM 약18GB, Node1이었다.

사용자 요청 범위는 PR 생성까지다. 실제 변경 후 Alpha 0/30. 기존 baseline 24/24를 after 증거로 재사용하지 않는다. 미병합 변경 보존을 위해 PR 브랜치/worktree는 유지한다.

후속 리뷰에서 교환 요청 중 상세의 다른 편집·닫기가 가능했던 문제를 확인했다. 요청과 대진 재조회가 끝날 때까지 데스크톱 패널·모바일 시트·목록 수정창의 편집과 닫기를 잠근다. 모바일 회귀 테스트는 지연된 교환 요청 중 경기 수정·닫기·다른 경기 선택이 차단되고, 실패 뒤 같은 경기에서 편집을 재개하는 흐름을 검증한다. 관련 웹 테스트 6파일 250건 통과.
