## 2026-11-29 — 모든 조별 경기 팀 변경·교환 (PR 준비)

[시나리오](./all-group-team-controls.md) · [작업](../../.github/tasks/20261144-all-group-team-controls.md). 사용자 A안: 상단 교환 유지 + 데스크톱 상세·모바일 시트·목록 수정창 공통 교환. 모든 group phase 및 단계형/순위별 결선 포함, 상대 부족·시작/기록 상태의 이유와 단계 관리 안내를 제공한다. 실제 확인·취소·409·재조회 및 소비부 회귀를 검증한다. Alpha after 0/30이며 dev 머지 후 ego-browser로 측정한다.

## 2026-11-27 — 결과 무효 후 시작 전 복구 (검증 중)

[시나리오](./void-result-reset.md). `결과 무효` 정확 입력과 사유를 요구하고 기존 Game 이력은 보존하며 새 예정 경기로 대진을 복구한다. 부전승·시간·구장·진출 연결 보존, 하류/단계 잠금, 멱등 재전송, 감사 실패 rollback을 검증한다. 실제 PostgreSQL은 CI, Alpha 실행과3폭 화면은 미완료다.

## 2026-11-27 — 초기화 직접 입력 확인·감사 상세 (후속 검증 중)

[시나리오](./bracket-reset-button.md) · [작업](../../.github/tasks/20261111-preliminary-edit-reset.md). `초기화한다` 정확 입력 후 실행, 서버 동일 검증, 변경 전 전체 대진/편성/순위와 처리 결과 감사의 원자적 저장. API22/Web23 및 타입/정책 PASS. 최종 감사 실패 rollback 실DB·새 PR/Alpha3폭은 진행 중이다.

## 2026-11-27 — 대진 상단 초기화 버튼 (PR #2553 검증 중)

[시나리오](./bracket-reset-button.md) · [작업](../../.github/tasks/20261111-preliminary-edit-reset.md) · [PR #2553](https://github.com/kim-song-jun/matchup-sports-platform/pull/2553). 사용자 A안 상단 독립 버튼. 네 대회 형식·단계형 preview snapshot 검증, 실제 soft-delete·일정 취소·공개 해제·설정 보존을 하나의 tx로 처리한다. API36/Web31·양쪽 타입/정책 PASS, 실제 PostgreSQL11건은 CI 대상. Alpha 0/15(인증 자료 미확인·미배포), 사용자 대회 초기화는 실행하지 않았다.

## 2026-11-19 — 회원·팀 운영 정보와 회원 화면 조회 (PR 검증 중)

[시나리오](./admin-member-team-operations.md) · [작업](../../.github/tasks/20261136-admin-member-team-operations.md) · [PR #2447](https://github.com/kim-song-jun/matchup-sports-platform/pull/2447). 목록/상세 4/4 구현, 조회 전용 10분 회원 접속과 시작·종료 감사 및 복귀 기능 추가. 리뷰에서 발견한 쿠키 헤더 처리·모달 선택값·복귀 이동 충돌 3건을 RED→GREEN 회귀로 수정했다. 로컬 UI/HTTP/인증·소켓 회귀를 검증했으며 실제 DB 통합 3건은 별도 실행 증거가 필요하다. Alpha 브라우저 0/4·viewport 0/3은 ego-lite 미노출로 미실행이며 배포·시각 합격으로 표시하지 않는다.

## 2026-11-19 — 20팀 정식 신청부터 결과까지 재검증 (70/70 완료 / 출전 제한 FAIL)

[실행 결과](./ranked-leagues-full-flow-20261119.md). Alpha 신청20/20·명단140/140·접수20/20·예선30/30·결선40/40 공식 결과·대회 종료·3폭 공개 화면 확인. 팀당7경기와9개조/리그 승점·득실 재검산 PASS. 최대6명 설정인데 양 팀7명 모두 started=true인 상태에서 경기 시작 허용: BLOCKING FAIL. 신규 가입/OTP·벤치/교체·개인 이벤트는 통과 범위에 포함하지 않는다. 구성 버튼 폼 제출 수정은 PR #2453, 미병합.
2026-11-18 생성·접수 추가 5건은 [단계형 시나리오](./competition-stage-composition.md)와 PR #2442에서 추적한다. 서버360·Web181 tests PASS, API/Web 타입 검사 PASS, 신규 head Alpha 0/18·DB 실측 미실행.

## 2026-11-11 — 경기별 제목 수정

[시나리오](./fixture-display-title.md). 경기 제목을 개별 저장하고 목록·그림에 함께 표시한다. 최신 dev 기준 PR 검증 및 alpha 배포 진행 중.

## 2026-11-12 — 시간·구장 독립 배정 (PR 준비)

2026-11-27 [PR #2546](https://github.com/kim-song-jun/matchup-sports-platform/pull/2546) 후속: 대회 네 형식과 별도 정규 리그로 확대. 최신 dev 단계 툴바 보존·중복 mock 정리, 팀 미정 저장/재조회·충돌 확인/취소·구장 실패 보존 검증 추가. 상세는 [전체 유형 시나리오](./fixture-time-court-assignment.md). Alpha 신규 0/15(로그인 필요), PostgreSQL 네 형식 회귀는 CI 대상이며 이전 Alpha 합격과 구분한다.

[시나리오](./fixture-time-court-assignment.md) · [작업](../../.github/tasks/20261132-fixture-time-court-assignment.md). 기존 배정의 핵심 Alpha QA와 3폭 근거는 [#2356 기록](https://github.com/kim-song-jun/matchup-sports-platform/pull/2356#issuecomment-6845422443)을 따른다(세부 권한 예외는 당시 후보 한정). 2026-11-13 후속은 사용자 A안인 항목 내부 시간·등록 구장 이름 수정이며, 새 inline 기능은 #2364 dev/Alpha 7c288bd0985b에서 실제 저장·취소·중복/stale/401/404와 2패널×3폭 before/after 6/6 PASS. 실제 팀 일정·핀·rollback 등은 PostgreSQL CI로 구분해 검증했다. [현행 근거](../ops/release-readiness-1.20.0-2026-11-13.md), 테스트 cancelled/private·브라우저 종료.

## 2026-11-09 — 단계형 대회 구성 (추가 리뷰 검증 완료)

2026-11-18 입력 동등성 후속 [PR #2442](https://github.com/kim-song-jun/matchup-sports-platform/pull/2442): 시간 편집 CAS·형식/정원 제어와 라벨·상속 안내·시간 입력 범위 네 결함 수정, 로컬217 tests·Web 타입/패턴 PASS. 원격CI/리뷰는 별도 gate다. 이번 변경의 Alpha 4 routes×3폭은 0/12이며, 아래 이전42/42를 이번 after 증거로 사용하지 않는다. 최신 계약·검증은 [시나리오 후속 절](./competition-stage-composition.md#2026-11-18--입력-동등성-리뷰-후속-pr-준비)을 따른다.

최신 추가 리뷰 보완 완료(2026-11-17): PR #2427 dev 반영, Alpha dbea6a5f5에서 구성3+기존39=42/42 PASS. 초안·사유 보존/충돌 차단·확인 재조회와 필수 조작 기록 누락 시 실제 관리자3개 재실행을 확인했다. 70경기·20팀140계정 보존, 구조 PNG9개와 기존 after78개 갱신. [최신 검증](./competition-stage-composition.md#2026-11-17--구성-초안재개-조작-증거-보완).

최초 동등성 수정 당시 기록 [PR #2419](https://github.com/kim-song-jun/matchup-sports-platform/pull/2419): 감사40/40 추적, 실제DB15건+worker1건·6강 정정RED→GREEN, 최종Web65건·타입/규칙 PASS. 당시 Alpha 시각0/3 차단은 이후 사용자 승인 headed Playwright 검증으로 해소했고 최신 결과는 위 기록을 따른다. Copilot 자격 차단은 수동 검토+전체CI 대체로 명시했다.

[시나리오](./competition-stage-composition.md) · [작업](../../.github/tasks/20261130-competition-stage-composition.md).
기존 생성·데이터를 보존하고 별도 생성 진입에서 단일 본선 또는 여러 리그/토너먼트 단계를 구성한다.
최초 실행 기록(수정 전): 2026-11-16 Alpha에서 사용자 지정20팀×7명·예선5조→순위별 본선4리그를 실제 신청·접수·Game 운영으로70경기 공식 확정하고completed까지 확인했다. 공개 순위·팀당7경기·개인70골·결과/시상HTTP200 및 시상 서버HTML 검증. 완전자동 배정은 없고 후보 추천 뒤4편성 확정 필요. 브라우저 접근 실패로viewport0/3·클릭/console/network는 미검증. [실측 증거/한계](./competition-stage-composition.md#2026-11-16-최신-실행-결과-앞선-대기-cursor-대체).

## 2026-11-08 — 필드 담당자 운영콘솔 체험과 오버레이 안내

[시나리오](./field-console-demo.md) · [작업](../../.github/tasks/20261108-field-console-demo.md). 상단 체험 링크를 `/field-console-demo`로 연결하고 실제 현장 콘솔 위에 회색 반투명 덮개·영역 강조·화살표 5단계 안내를 구현했다. 신규6/영향119 tests·tsc·pattern PASS, 실제 경기 API 호출0을 단위 UI에서 확인했다. 미커밋/미배포이며 alpha after0/3폭·브라우저 console/network는 미검증이다. 기존 대회 관리 체험은 별도로 유지한다.

## 2026-11-06 — 결선 실제 강수·조 이름 수정·종료 화면 (검증/배포 대기)

[시나리오](./multi-finals-deferred-teams-20261104.md#2026-11-06--실제-강수조-이름-수정종료-화면-후속) · [task](../../.github/tasks/20261113-bracket-group-name-filters.md). 선행 #2181의 강수 생성 규칙에 맞춘 기존 자동 명칭 보정, 구조 보호를 유지한 조 이름 수정 및 예선 설정·revision 동기화, 공개 명칭 반영, 토너먼트별 기존 최종결과 UI 재사용을 구현했다. #2181 통합 회귀 API335/Web398 PASS, 격리 PostgreSQL 보정10시나리오/재실행 PASS. 생성기 중복 수정은 제외하고 #2181 의존 Draft PR로 제출한다. alpha before 공개6/6(console/network/overflow0), after 공개0/6·admin0/3폭(미배포/관리자 인증 미제공). CI/전체 migration replay 미실행, 실환경 데이터 변경 없음.

## 2026-11-06 — N개 토너먼트별 독립 진출팀 확정 (진행 중)

[task](../../.github/tasks/20261057-admin-bracket-canvas.md#2026-11-06-extension--n개-토너먼트별-독립-진출팀-확정). 최신 dev에서 격리 구현. 토너먼트 한 곳의 확정 API 및 CAS/권한/예선 완료/기록/중복/자리 수 보호를 추가했다. 사용자 A안 및 1위 부전승/2위 교차 고정/3위 같은 조 회피 배치 확인 완료. API101/Web16 회귀·양쪽 typecheck/규칙 검사 PASS. Docker 대안인 격리 PostgreSQL16.15에서 신규 통합2/2와 교차 배정/그래프 훼손 거절을 실제 검증했다(최신 스키마 기능 검증; migration replay는 원격 CI 별도). [시나리오](./multi-finals-deferred-teams-20261104.md#2026-11-06--토너먼트별-독립-확정과-교차-시드-배치). 변경 전 alpha3폭은 console/network0오류로 캡처했으며 변경 후 기능0/7·viewport0/3은 CI/리뷰·머지·배포 대기다.

## 2026-10-30 — 배정 대회 디렉터 전체 관리

[시나리오](./scoped-tournament-director-management.md) · [Task 20261122](../../.github/tasks/20261122-scoped-tournament-director-management.md).
A안(기존 관리 화면 재사용) 선택. 전용 담당 목록과 관리 10개 섹션, 대회/하위 리소스 스코프와 사용자·배정 감사 구현.
2026-11-04 사용자 요청으로 배정 대회는 결과 공식 확정·무효화까지 허용하고 리그 제한은 유지. 로컬 계약 검증 PASS(API 관련 25 suite, Web 63 tests, 양쪽 tsc·규칙 검사), alpha 수동 0/10 섹션·0/3 viewport(미배포).

## 2026-11-04 — 독립 대진 초기화와 예선 수정·팀 배정

[작업](../../.github/tasks/20261111-preliminary-edit-reset.md) · PR #2151. 예선·결선 대진 초기화와 예선 편집을 독립 처리한다. 대진이 없는 상태에서 조별리그 편성 및 확정팀 수동/무작위/부분 배정을 저장한다. API28/Web22·양쪽 타입검사 PASS, 실제 DB 시나리오 추가 후 CI 대기. Alpha before 3/3·오류/실패 응답0, 변경 후 기능 0/5(초기화/차단/편성 수정/수동 배정/자동 배정)·viewport 0/3. 본인 소유 임시 대회 취소·비공개/QA 팀2개 해체·브라우저 종료 완료. 기존 사용자 대회 초기화는 실행하지 않았다. PR #2151은 dev `0eed744874`에 반영됐다. #2101에서는 담당 디렉터 권한 통합과 회귀를 추가 검증한다.

## 2026-11-04 — 미정 결선 선생성과 별도 진출팀 배정

[시나리오](./multi-finals-deferred-teams-20261104.md) · [task](../../.github/tasks/20261057-admin-bracket-canvas.md). 사용자 B안: 대진 생성과 배정 화면 분리. API15/Web146/실제PG10 tests, 양쪽 typecheck·surface/pattern PASS. 미정 시드 선생성, 전체 순위/동률 수동 선택, 기존 경기 ID/일정 보존을 검증했다. alpha 기능0/7·viewport0/3이며 브라우저 도구 초기화 오류와 미배포가 blocker다.

사용자 공개 순위표 후속: league_knockouts의 조별/결선 표시 gate 누락 수정. 신규 회귀 RED3→신규5개 포함 공개177/177·Web tsc/pattern PASS. 실제 alpha 공개 API는 예선3조·42경기/결선8편성을 제공하지만 예선 배정팀·순위행·완료0이다. API 읽기와 브라우저 검증을 구분하며 신규 화면 검증은 여전히 미실행이다.

## 2026-11-02 — 정규리그 + N개 토너먼트 확장

[작업 문서](../../.github/tasks/20261057-admin-bracket-canvas.md#2026-11-02-extension--정규리그--n개-토너먼트) · [시나리오](./18-regular-tournament-split-finals.md#2026-11-02-extension--n개-토너먼트와-진출팀-직접-선택). PR1858 고정 두 결선을 별도 format으로 일반화. 순위 제안 뒤 참가팀 추가·제외·이동, 예선 보존, N개 결선/범위 시상. 구현·로컬 검증 진행, alpha0/10·after0/3이며 배포/운영 변경 없음.

## 2026-10-12 — 정규대회 상·하위 결선과 시상

[작업 문서](../../.github/tasks/20261057-admin-bracket-canvas.md#2026-10-12-extension-정규대회-하나--상위하위-결선--시상-두-세트) · [실행 시나리오](./18-regular-tournament-split-finals.md). 하나의 대회에서 조 1·2위는 상위, 3·4위는 하위 결선으로 배정한다. 팀 시상 안내와 개인상 범위는 어드민이 설정한다. Backend521·Web226·스키마 바인딩7개 계약은 좁은 재실행을 포함해 통과했다. 독립 Sol static review의 모바일 단계 순서·읽기 권한 두 결함은 수정·재검토 PASS. PR#1858 커밋본 CI와 변경 후 alpha/3폭 QA는 대기 중이며 전체 완료를 의미하지 않는다.
## 2026-11-05 — 실제 어드민을 사용하는 대회 운영 체험

[시나리오](./tournament-ops-demo.md) · [Task20261123](../../.github/tasks/archive/20261123-tournament-ops-demo.md) · PR #2168·#2170 dev 머지 및 Alpha `a8cb59951` 검증 완료. 13/13개 화면·3/3폭(39/39), 주요 편집·신청 확정·대진·점수·복원·초기화·공유 실패 안내 PASS. iframe 관리자 요청 결함 수정 후 계정/엔티티 API·console/network 오류·가로 넘침0. [갤러리](../screenshots/tournament-admin-demo-20261105/index.html), 최종 after-report.json 및 최초 실패 증거 보존.

## 2026-10-28 — 결과·운영 결선 표시 순서와 단판 합산

[시나리오](./tournament-round-display.md) · [Task20261119](../../.github/tasks/20261119-tournament-round-display.md).
종료결과는 결승→3위전, 운영은3위전→결승. 단판4강의 가짜 합산 제거, 실제2차전 유지.
저장데이터·진출·일정 변경0. API221/Web203 PASS, alpha0/3(미배포).

## 2026-10-30 — 단계·조·경기별 시간 편집 리뷰 후속

[Task 20261029](../../.github/tasks/20261029-tournament-stage-period-settings.md) · [시나리오](./tournament-period-overrides.md) · PR #2091. 설정 우선순위·상속·시작 잠금과 취소 후 재진입·운영자 간 단계 시간 충돌을 검증한다. 신규8개 RED → 관련5개 파일 고유187개 GREEN·Web 타입 검사 PASS. 변경 후 alpha 0/9·after viewport 0/3이며 커밋·push·배포는 하지 않았다.

## 2026-10-28 — 6강 결승 직행 토너먼트

[시나리오](./six-team-knockout.md) · [Task 20261118](../../.github/tasks/20261118-six-team-knockout.md).
A안 코드 구현: 정원6/토너먼트 선택·확정6팀 생성·공식 성적 비교·운영자 진출 지정·전용 공개 대진표.
API212/Web116·격리 DB 통합4·양쪽 타입/표면·패턴·schema drift0 PASS. Alpha after0/3(미배포), 커밋/PR/배포 없음.

## 2026-10-28 — 운영 콘솔 팀 파울 안내 (MD-QA #189)

[Task 20261122](../../.github/tasks/20261122-mdqa-189-team-foul-display.md) · [OPS-FOUL-189](./19-game-operations-result-correction.md#ops-foul-189-팀-파울-피리어드-안내) · PR #2087. 집계 규칙을 유지하고 피리어드 이름·다음 피리어드의 다시 세기만 안내한다. 전반/하프타임/후반·단판·추가 피리어드의 alpha 실행 0/4, after viewport 0/3이다. 기존 결과 정정 화면의 과거 증거와 구분한다.

## 2026-10-23 — 경기 기록 기본 공개

[시나리오](./default-public-player-records.md) · [Task 20261106](../../.github/tasks/20261106-default-public-player-records.md).
신규 가입 기본 공개·약관 CTA 위 안내 및 기존 미설정 활성 회원만 전환하는 migration 구현. API114/Web106·migration 재생218·DB통합2·양쪽 타입/surface/pattern·migration gate PASS. 명시적 비공개·개별 숨김 유지. PR2049 dev/alpha 배포 완료. alpha 미설정629명 전환·기존 비공개6명 원형 보존, 실제 가입·선수 설정/익명 조회·before/after3폭 PASS. 외부 OAuth 신규 인증 자체는 재실행하지 않음. 버전1.11.6/main 승격 준비 중.

## 2026-10-28 — 6강 연결형 대진표 후속

[시나리오](./six-team-knockout.md) · [Task20261118](../../.github/tasks/20261118-six-team-knockout.md).
사용자 승인: 6강·준결승·결승을 한 가로 대진표에 배치, 준결승 경기와 부전승 자리에서 결승으로만 연결.
공개 상세/대진표, 관리자 desktop/mobile 및 생성 미리보기 공통 적용. Web211·타입·패턴 PASS.
실제 alpha before3/3, after0/3(미배포). 기존 대회 데이터 변경0. [증거](../screenshots/six-team-connected/README.md).

## 2026-10-22 — 대회·리그 필터·정렬

[시나리오](./competition-discovery-filters-2026-10-22.md) · [Task 20261103](../../.github/tasks/20261103-competition-discovery-filters.md).
진행·모집 상태 분리, 종목·기간 및 대회 부문/방식/참가비, 신청 접수 퀵 필터와 우측 정렬을 구현했다.
최신 dev 기반 단위·SSR·MSW 및 양쪽 타입/표면·패턴 검사 PASS. 실제 DB0/5·alpha0/8·after viewport0/3.
사용자 요청으로 dev 대상 PR을 생성한다. 머지·배포 및 alpha 실측은 후속이다.

PR #2094 후속: [레벨·지역 검색·개최순·필터 오류 회귀](./competition-discovery-filters-2026-10-22.md#pr-2094-회귀-시나리오)를 추가했다. KST 오늘/진행 중/날짜 미정 유지·종료 직접 선택 예외와 입력칸 오류·최소 금액 요약을 포함한다. 위 수치는 최초 구현의 과거 증거이며 새 후속 alpha는 0/7·viewport 0/3이다.

[빈 템플릿 조 정리](./empty-template-group-cleanup.md) · Task20261100/PR2019. 로컬 DB·단위·타입 검증 완료, hotfix CI/alpha/main/production 진행 중. 운영 대회는 조회만 수행.

## 2026-10-21 — 결선 경기일정 기본 문구

[Task](../../.github/tasks/20261021-finalist-schedule-labels.md). `/tournaments/:id/bracket` 경기 일정의 미배정 홈·어웨이를 저장된 진출 연결의 승자/패자로 표시한다. 예정·시간 미정·직접/슬롯 문구·실제 팀명 및 리그 회귀59 PASS. DB 통합 회귀는 로컬 Docker 엔진 미가동으로 CI 대기. Alpha after 390/768/1440 0/3(미배포). 배포 후 결승/3위전·원천 경기 번호 변경·연결 없는 빈 경기와 console/network를 확인한다. 원격 데이터 변경0.

## 2026-10-21 — 수동 대진의 공통 결선 진출팀 배정

[시나리오](./finalist-assignment.md) · [Task 20261099](../../.github/tasks/20261099-finalist-assignment.md). 조별 공식 순위 확인/배정안 조정/자동·수동 배정, 14·15팀 불균등 조 지원 및 기존12강 유지. API36·Web121·실제 임시 DB7 및 양쪽 타입/표면·패턴 PASS. Alpha before3/3(실제 로그인), after0/3(미배포). 지정 대회 데이터 변경 없음.

신규 리그 명시적 시작: [시나리오](./league-explicit-start.md). **PR #2065 / 2026-10-27 결정으로 새 리그는 초안(draft), 신청은 접수 중(open)에서만 허용한다.** 옛 모집 마감 생성·진행 중 접수 기대를 시나리오에서 교체했다. API192·DB68·Web38은 2026-10-18 명시적 시작 구현의 과거 증거이며 #2065의 새 검증 수치가 아니다. 변경 후 alpha 390/768/1440 검증은 0/3이다.

## 2026-10-17 — 대진 표시 문구·경기 정보 편집

[시나리오](./bracket-display-edit.md) · [Task 20261057](../../.github/tasks/20261057-admin-bracket-canvas.md). 목록/그림/모바일 공통 저장과 12강 부전승 편집. 변경 후 alpha 실측 0/3(PR 미배포), DB integration 미실행(Docker 미가동). 자동 회귀 결과는 task 최신 기록 참고.

리그 목록/상세 이미지 분리(2026-10-16): [후속 QA](./league-detail-media.md). API85/Web10·타입/패턴 PASS, DB integration은 Docker 미실행, alpha 3폭은 미배포로 0/3.

## 2026-10-14 — 리그 상세 대표 이미지·통합 순위 팀 마크

[시나리오](./league-detail-media.md) · [Task 20261081](../../.github/tasks/20261081-league-detail-media.md). Web49/API40·양쪽 타입/패턴 PASS. 실제 alpha before 3폭 확인, after 배포 검증 대기. 제공 리그의 저장 대표 이미지는 null이며 참가 명단은 등록 선수 6/6/5명이다.

## 2026-10-12 — 대진 목록 5조·20팀→12강 자동 배정

[Task 20261057 후속](../../.github/tasks/20261057-admin-bracket-canvas.md): 빈 목록의 전체 대진 생성(조별30+결선11), 조별 자리 편집/무작위 배정, 12강 성적 비교·동률 확인·팀 교환·일괄 저장 구현. 실제 임시 PostgreSQL 신규3+기존슬롯44=47/47, Web114/114, API 타입/surface·Web 패턴 통과. 최초 로컬 의존성 불일치로 보였던 leave-team 타입 오류2개는 lockfile TanStack 5.102.8 일치 후 해소, 신규 테스트 role 옵션 수정 후 Web 전체 타입 검사 0. Headed 합성 컴포넌트 390/768/1440 3/3, overflow·JS/console/network 오류0, [증거](../screenshots/round12-list/evidence.json). Alpha 대상 URL은 로그인 이동(auth/me401); **실제 Alpha 기능 QA 0/3, 배포/실제 대회 데이터 변경 없음**. 합성 화면은 실제 Alpha 검증으로 계산하지 않는다.

## 2026-10-05 — Android Alpha QA 후속 수정

[Task 156](../../.github/tasks/156-android-app-fcm-foundation.md#android-alpha-physical-qa-and-fixes--2026-10-05) · [Android 실행 기록](./android-device-ui-audit.md#2026-10-05--latest-alpha-continuation-and-android-fixes): 최신 Alpha 실기기 16화면·실제 FCM 3상태·권한/로그아웃·PDF 업로드 확인. TXT 선택 제한, 한글 다운로드 표시명, 회전 inset 초기화 오류 수정안과 회귀 11+2 통과. 수정 APK 빌드·실기기 after QA 및 dev 반영 대기. 전체 기능/모든 라우트 통과를 의미하지 않는다.

## 2026-10-05 — 4강·8강·12강 경기별 연결선

[작업 문서](../../.github/tasks/20261004-tournament-round12-quarter.md): 기존 canonical 진출 edge 관리·공개 응답 + SVG 경기별 연결선 + desktop 전체 행/모바일 단계 이동. API150·Web116·실제 DB2 통과, 양쪽 타입 및 패턴/surface PASS. 사용자 지정 상세 shell에서 명시적인 browser-local 예시 9/9 확인(4/8/12×390/768/1440, 카드/aside 겹침0, overflow0, JS error0). 비로그인 auth/me401은 기록. [12강 모습](../screenshots/tournament-connected-bracket/12-desktop.png). **실제 alpha 변경 후 QA 0/3, push 승인 대기로 배포 전.**

## 2026-10-04 — 12강·8강 수동 대진 관리

[작업 문서](../../.github/tasks/20261004-tournament-round12-quarter.md): 관리자 정식 단계·부전승 저장·사용자 결선 표시 확장. API 128/128·Web 64/64, 실제 PostgreSQL 통합 1/1, 192 migration 재생·드리프트 0. 원격 push가 자동 승인 검토에서 차단되어 PR/alpha 배포 및 변경 후 3폭 QA는 미실행. 실제 대회 데이터 변경 없음.

# Teameet QA Scenario Index

## 2026-10-13 — Play Android first-launch crash on Windows

[Task 156](../../.github/tasks/156-android-app-fcm-foundation.md#play-release-first-launch-crash--2026-10-13) · [Windows release startup evidence](./android-release-startup-20261013.md): production AAB `0.1.1`/code 2 reproduces a Kakao/Retrofit R8 generic-return crash on Android 14/API 34. Regression RED → optimized `0.1.2`/code 3 GREEN; units 42/42, release build, first launch/home, cold relaunch and background/resume PASS. Emulator cache warnings and physical/Play signing limits are recorded. Dev/main/Play rollout pending.

## 2026-10-03 — 종료 팀매치 카드 전체 dim / DEV 요청

이미지와 카드 전체에 동일한 dim 적용; 완료·취소·만료된 리그 포함. 진행 중/종료 확인 중/예정 리그는 유지.
회귀 7/7, Web 타입 검사 PASS, headed fixture 6/6(390/768/1440), console/network/overflow 0.
DEV 배포 요청은 접수했으나 schema binding 4파일 수정이 자동 승인 검토에서 다시 거절됨. 구체적인 승인 대상과 증거는 [Task 149](../../.github/tasks/149-admin-assigned-team-match.md)에 기록. 배포 미실행.

## 2026-10-03 — 팀매치 목록/상세 이미지 입력

[Task 149 후속](../../.github/tasks/149-admin-assigned-team-match.md): 일반·관리자 생성/수정의 선택 이미지 두 슬롯, 한 장 공유, 종목 기본 이미지, 기존 사진 호환. [시나리오](./05-team-match-flows.md).
API 99/99, Web 200/200, 두 패키지 타입 검사 PASS. Headed 컴포넌트 fixture 전후 21/21(390/768/1440), console/network/overflow 0.
실제 DB 적용·HTTP 저장/재조회 및 alpha QA 미실행. 배포 스키마 pin 갱신은 자동 승인 검토가 별도 승인 대상으로 거절하여 보류했고, 구체적인 4개 파일 변경안을 Task 149에 남겼다.

## 2026-10-02 — 팀매치 이미지 밝기

[Task 132 후속](../../.github/tasks/archive/132-v1-team-match-full-edit-and-image-contract.md):
목록·상세의 전체 사진 암막 제거, 상세 텍스트/버튼에만 대비 배경 적용.
실제 컴포넌트 회귀 124/124, headed fixture 전후 캡처 12/12 (390/768/1440), 오류·overflow 0.
[시나리오/이미지 비교](./05-team-match-flows.md). 실제 업로드·API 생성 흐름 및 Alpha 배포는 미실행.
## 2026-10-03 — 대회·리그 팀매치 관리 경계 수정

[감사 및 후속 작업](../../.github/tasks/20261003-competition-team-match-surface-audit.md): 기존 감사 20/20에서 발견한 관리자 분류·상태 변경, 사용자 공동 기록 이동, 조건부 컨택 판정·해체 리그 링크를 최신 dev에서 수정한다. [관리자 시나리오](./10-profile-settings-admin.md), [팀매치 시나리오](./05-team-match-flows.md). 회귀·타입 검사, dev PR 리뷰·CI, Alpha 배포·3폭 실제 화면 확인 진행 중.

## 2026-10-02 — 플랫폼 주관 채팅 자동 참여

[Task 149](../../.github/tasks/149-admin-assigned-team-match.md)의 채팅 후속 작업:
모집 생성 시 운영자 참여, 각 팀 승인 시 운영진 참여, 기존 매치 data-only backfill 구현.
[시나리오](./05-team-match-flows.md)는 실제 PostgreSQL 및 headed QA 미실행 상태로 유지한다.
운영 DB 적용과 main 승격은 아직 하지 않았다.
범위 회귀: API 126/126, Web 89/89, 양쪽 타입 검사 0. 실제 DB 테스트는
`DATABASE_URL is required for isolated integration suites`로 실행 전 차단됐다.


## 2026-10-02 — 승격 보류 후 Alpha QA

[Task 182](../../.github/tasks/182-alpha-qa-continuation.md) · [실행 기록](./alpha-qa-continuation-2026-10-02.md): 관리자 전용 경기 운영 API와 공식 1:0 화면 확인. 1명 팀 편집의 정원 저장 오류 수정안은 회귀 31/31 통과, dev CI·Alpha 재검증 진행 중. 실제 Kakao OAuth·Android·역할별 명단 QA와 최신 외부 clean 리뷰는 미완. main·Production 승격은 보류.

2026-10-01 마이페이지 수정: 생년월일 저장·출발 화면 복귀·비밀번호 재설정 진입 구현 및 회귀 148개 통과. dev 리뷰/배포·Alpha 재검증 대기. [MY 실행 기록](executions/my-flow-execution.md).

## 2026-09-30 — 플랫폼 팀매치 공동 운영

[Task 149](../../.github/tasks/149-admin-assigned-team-match.md) · [검증 시나리오](./friendly-team-match-screen-flow.md): 기존 양 팀 협업을 유지하며 운영자 공동 기록·단방향 운영 리뷰 추가. 로컬 회귀/타입 검사 진행, 실제 DB CI 및 Alpha 시각 검증 대기. DEV만 배포하며 main은 변경하지 않는다.

## 2026-09-22 — 팀매치 참석명단 경기 전 Alpha QA

[팀매치 참석명단 경기 전 갤러리](./team-match-attendance-roster-pre-match-gallery.md): 마포 레인저스 모집 → 송파 유나이티드 신청·승인 → 양 팀 6명 참석 확정 → 양 팀 참석명단 등록·GK 지정·제출을 실제 Alpha에서 완료했다. 1440×900/390×844 스크린샷 20장, console/page/API 오류와 가로 넘침 0건. 팀매치 전용 문구만 `참석명단`으로 바뀌며 대회·리그의 `라인업`은 유지된다.

## 2026-09-19 — Android 실기기 전체 화면 감사

[Android UI 감사](./android-device-ui-audit.md): Task 156, 180/180 경로 처리. 일반/관리자 계정 실기기 캡처와 390/768/1440 비교. 캡처·권한 차단·데이터 부재 및 배포 상태는 해당 문서와 Task 156에서 구분한다.

## 2026-09-15 갱신 — 아래 41/42 기록은 M11 마이그레이션+alpha 데이터 전체 재생성 이전 상태다

**A-M을 현재 alpha 위에서 재실측했다(Task 168 문서 참조).** 주 흐름(결과 정정→공식화→공개/양팀 전적 반영)·멱등 재실행·비관리자 403 모두 PASS. 개인 기록 반영은 대상 픽스처에 라인업 연결 골이 없어 미시도. 아래 "기본29/30 + 경계12/12"는 재생성 이전 alpha를 기준으로 한 것이라 **그 42흐름 전체가 지금 alpha에도 유효하다고 보증되지 않는다** — 이 파일은 그 재검증 전까지 참고용으로만 쓴다.

## 현재 진행(구) — 41/42

- **기본29/30 + 경계12/12**. S-T 실제 배정 경기 진입·도착 확인6명·시작·득점/도움·전후반·종료를 실행했다. Game ENDED v7, 결과 revision SUBMITTED/1:0/참가자6명, API3역할과 DB가 일치하며3viewport·기존 X10/S-R 증거를 합쳐 Sol PASS. 근거 `output/qa/task168/staff-tournament-runtime-review-20260912.md`.
- PR1176은 dev03bc025 및 Alpha34664688509 SUCCESS,3viewport 신청/확인/완료 UI Sol PASS. 취소된 RSC GET3건을 기록했고 API 오류/런타임 예외는 관측되지 않았다. 열린 dev 대상 PR0.
- 잔여 **A-M**, Phase3 최종 전환과 Task168 본체 dev·Alpha는 미완. S-T 비공개 대회의 본인 배정 Game projection 수정은 API10/Web16 및 실제 화면 PASS. 소유 런타임42722/API42780/Web42781은 S-T 후 TERM 종료,8121/3013 비점유·원본 DB연결0 확인. 테스트 launcher/child52336/52414,54169/54246,54723/54825,62893/62950도 종료 확인했다. A-M 복제 환경 준비 도구는 Sol 실행 전 검토에서 발견된 계약·보존 검사 오류를 수정 중이며 아직 실행하지 않았다.
- 검증 한계: 최초2회 scheduled preflight는 API에 없는 필드 검사로 쓰기 전 중단했다. 성공한6개403의 이벤트 collection hash 누락은 별도 명시하고, 최종 durable verifier가 실제 이벤트 envelope/DB를 대조했다. 득점 POST 본문은 미캡처이며 실제 UI와 후속 영속 조회로 증명했다. 종료 뒤 잘못된 문구 대기 timeout은201 응답과 ENDED 상태로 구분했으며 mutation을 반복하지 않았다.
- 아래 시점별 기록은 당시 상태다.

2026-09-12 10:24 최신 집계: **39/42 = 기본27/30 + 경계12/12**. L-T는 기존 무료6명 명단/전체 출전/중복/역할 경계와 실제 유료·무료 신청201×4, 유료 확정200/DB paid, 마감409/선수 불변, 최종 확정·마감3viewport를 합쳐 Sol PASS로 완료했다. 초기 권한 로딩 안내는 정착된 권한 오류로 확대하지 않고 별도 검토한다. 근거 `output/qa/task168/leader-paid-tournament-final-review-20260912.md`. 잔여 **S-T/A-T/A-M**, Phase3 최종 전환과 Task168 본체 dev·Alpha는 미완. PR1175 dev/Alpha PASS, PR1176 CI34664210238 PASS·머지 전 Alpha 화면 확보 중. 아래 시점별 기록은 당시 상태다.

2026-09-12 10:22 최신 Task168: **38/42 유지**. L-T 실제 유료/무료 신청 POST201 네 건, 입금확인200·참가확정200 및 마감 명단409/데이터 불변은 Sol PASS. 확정 내 신청/마감 명단의3viewport 최종 증거를 저장했다. 초기 권한 로딩 중 “팀장에게 요청” 표시는 실제 owner 응답 후 “제출 마감”으로 정상 전환되므로 영속적인 권한 오류와 구분해 검토 중이다. PR1175 dev/Alpha 검증 완료, PR1176(head503fba225, dev base)은7CTA 대비 수정으로 CI34664210238 진행 중이다. S-T 실행 준비 보완, A-T/A-M 및 Phase3 retirement/Task168 본체 dev·Alpha는 미완. 위09:52 문단과 아래 기록은 과거 상태이며 Task168의 최신 Progress Snapshot과 각 QA 보고서를 기준으로 한다.

2026-09-12 09:40 최신 Task168: **37/42(기본25/30, 경계12/12)**. M-L은 Alpha 일반 팀원 실제 동선·읽기 전용 목록·후보 구분과 이전 로컬 탈퇴/권한/기록 보존의 복합 증거로 Sol PASS. Alpha 탈퇴/기록 연결 쓰기는 수행하지 않았다. PR1174 dev9ebb1177·Alpha 배포 및3viewport 검수 완료. 열린 dev PR은1175 하나이며 후속 수정 검증 중이다. 잔여 L-T,S-T,A-T,A-L,A-M 및 Phase3 retirement/Task168 본체 dev·Alpha는 미완. 근거 Task168 09:40 항목, `output/qa/task168/pr1174-alpha-review-20260912.md`. 아래는 과거 기록이다.

2026-09-12 09:12 후속: **36/42 유지**. PR1174 dev9ebb1177 머지 완료, Alpha 배포/팀원 after 검증 진행 중. A-T 정보수정 24필드 hydration 및 3viewport/hover/disabled 시각검증, 대비5.41 보정은 Sol scoped PASS로 PR1175에 분리했으며 미머지다. 저장 지속성과 A-T 전체동선 증거는 아니다. 최신 진행은 Task168의 09:12 항목 및 `output/qa/task168/pr1174-progress-20260912.md`.

2026-09-12 최신 Task168: **36/42(기본24/30, 경계12/12)**. L-L 마지막 공식 이력 팀 삭제 경계는 실제 관리자409 및 예상 오류 로그 한 행 외 123개 public 테이블 불변으로 통과했다. 기존 신청/중복/명단/알림/관리자 권한 증거와 Sol 최종 대조 완료, 전용 clone API/DB 정리 완료. 근거 `output/qa/task168/official-removal-final-proof-20260912.md`. 잔여 기본6개(M-L,L-T,S-T,A-T,A-L,A-M), Phase3최종retirement, Task168본체dev/alpha는 미완이다. 아래집계는과거기록이다.

2026-09-11 운영자 후속 검증: **31/42 유지**. Field 실제 종료→SUBMITTED12명, owner UI 공식확정→정상worker 결과2건 COMPLETED→공개1:0/팀1승/개인1골 재조회. readonly/공식화 버튼·모바일배치 등 수정, Sol4이미지PASS. S-T/S-R 잔여 offline/event-CAS/역할별 허용 경로 및 Task168 본체 dev/alpha는 미완. 근거 `output/qa/task168/staff-execution-proof-20260911.md`.

2026-09-11 최신 Task168: **31/42 = 기본19/30 + 경계12/12**. L-R 팀장 명단·공식 결과·팀/개인 전적 연결과 terminal 차단을 실제 Ego/API/PG로 확인했다. 개인전적17+1, 라인업55+21, 실제PG5PASS, Sol 최종PASS. 근거 `output/qa/task168/leader-records-proof.md`. 기본11개·최종schema retirement·Task168 본체 dev/alpha는 미완이며 아래는 과거 기록이다.

2026-09-10 최신 Task168: **30/42 = 기본18/30 + 경계12/12**. S-A/S-V 실제 운영자 시상·후기 읽기/쓰기권한 분리와 DB불변, UI 전후3폭 검증/Sol blocker0. 기본12개·Phase3 최종 retirement·dev merge/alpha는 미완. 상세는 [Task168 문서](../../.github/tasks/168-competition-phase3-full-flow-verification.md) 참조(별도 증거 문서는 커밋되지 않았다); 아래는 과거 기록이다.

2026-09-10 최신 Task168: **28/42 = 기본16/30 + 경계12/12**. L-M 기존 Ego 여정에 실제 PostgreSQL 동시 승인/신청·중복·취소/삭제·비호스트 승인 거부와 DB 불변 검증을 추가했다. 기존8 PASS + 추가2 PASS/8skip, Sol blocker0. `output/qa/task168/leader-match-proof.md`와 Task168 참조. 기본14개·Phase3 최종 retirement·dev merge/alpha는 미완이다. 아래 집계는 과거 시점 기록이다.

2026-09-10 19:00 Task168: **23/42 유지**, Phase3 write seal·첫 snapshot 전 잠금·진출 edge 원본 ID/시각 보존 보강. 실제 PG 봉인2/2+full-cutover6/6+삭제 조회1/1, presenter38/38·read service45/45·backfill9/9 통과. 실제 clone CLI 봉인/재실행 및 Game/audit/fact hash 불변 확인. 사용자 흐름 추가 완료와 혼동하지 않는다. 최종 schema 제거·dev/alpha 미완; 상세 Task168 최신 기록 참조.

2026-09-10 18:41 최신 Task168: **23/42 = 기본11/30 + 경계12/12**. G-R 공개 일정→정정/확정 전 경기 기록 실제 Ego 클릭, HIDDEN/동의 철회 계약, 390/768/1440px 시각 검증 완료. 익명 my-fixtures401 수정 후 console/network 오류0, 회귀3/3 및 Sol blocker0. 나머지 기본19개·Phase3 최종 retirement·dev 반영/alpha는 미완. 아래는 시점별 과거 기록이다.

2026-09-10 17:34 최신 Task168: **22/42 = 기본10/30 + 경계12/12**. G-L은 실제 clone DB worker→공식fact/teamfact→public API draws1/points1→비로그인 Ego 목록/상세/일정/순위와390/768/1440px 확인으로 로컬 완료. 원본DBhash불변, 정확한 persona 재확인 증거는 Task168 참조. dev/alpha 및 Phase3 retirement는 미완.

2026-09-10 17:04 Task168: **21/42 유지**. Ego로 리그 준비/진행/종료 필터와 상세 이동을 확인했고 draft desktop 빈 오른쪽 열·일정 누락을 수정하여390/768/1440px 재검증했다. 개인 기록 canonical 조회 unit17/17+actual PG3/3, 상세UI5/5 및 Sol blocker0. 정규리그 공식 결과 준비는 현재 운영 명령 계약에 맞게 수정 중이므로 G-L 전체 PASS가 아니다. dev/alpha 미반영.

2026-09-10 16:44 최신 Task168 집계: **21/42 = 기본9/30 + 경계12/12**. X06 실제 Ego 응답 유실·동일 요청 재시도·DB 전체 행 불변 검증 완료. local actual API/DB 결과이며 dev merge/alpha 및 나머지 기본21흐름·Phase3 최종 retirement는 미완이다.

2026-09-10 Task168: 기본 9/30 + 경계 11/12 = 20/42 유지. G-L 공개 상태·상세·빈 순위 경로와 로컬 runtime cutover를 추가 검증했으며 populated 순위 및 전체 E2E는 미완이다. dev merge/alpha 검증 완료 아님.

이 문서는 실제 검증의 허브다. 개별 시나리오 체크는 각 문서에서 진행하고, 전체 상태 집계와 discussion은 이 파일에서 관리한다.

## Status Convention

- `[ ]` 미실행
- `[x]` 통과
- 체크박스를 유지한 채 이슈가 있으면 옆에 짧게 메모를 남긴다.
- `Implemented`: 코드 surface와 라우트/API는 존재하지만 최신 시나리오 검증 증거는 아직 정리되지 않음
- `Verified`: 시나리오 문서 또는 자동화 결과에 현재 검증 증거가 있음
- `Partial`: 같은 여정 안에 `Verified`와 `Implemented` 또는 미검증 항목이 함께 섞여 있음
- `Unsupported`: 화면은 존재하지만 저장/거래/영속성 계약이 아직 연결되지 않아 통과로 취급하지 않음
- `Follow-up`: 다음 task 또는 런타임 재검증이 필요함

## Canonical Documents

- 상세 초안: [real-flow plan](./../archive/v0-plans/2026-04-07-real-flow-qa-scenarios.md)
- 기술 계획 보고서: [tech-planner remediation report](./../archive/v0-plans/2026-04-07-tech-planner-qa-remediation-report.md)
- 실제 실행 허브: 이 문서

## Preflight

- Shared stack path:
  - Playwright가 API/Web를 자동 기동하지 않는다. `make dev`를 먼저 띄운다.
  - shared dev stack은 single active Playwright runner only다.
  - 기본 확인:
    - Web: `http://localhost:3013`
    - API: `http://localhost:8121/api/v1/health`
    - Docker Postgres runtime: `docker compose exec -T postgres psql -U teameet_user -d teameet_dev -c 'SELECT 1;'`
  - 현재 full Playwright bundle은 `make dev-local`을 공식 지원하지 않는다. 다만 non-admin shared attach/debug에서는 docker-postgres check를 best-effort로만 본다.
- Isolated stack path:
  - concurrent local runner가 필요하면 `make e2e-isolated-up RUN=<id>` / `make test-e2e-isolated RUN=<id>` / `make test-e2e-isolated-spec RUN=<id> SPEC=<path> [PROJECT="Desktop Chrome"] [GREP="..."]` / `make e2e-isolated-down RUN=<id>`를 사용한다.
  - isolated helper가 run별 compose project, web/api port, auth dir, docker-postgres runtime을 직접 관리한다. shared `localhost:3013/8121` preflight를 재사용하지 않는다.
  - 상세 절차·병렬 실행 패턴·`make e2e-isolated-*`/`qa-visual-audit-*` 트러블슈팅은
    `docs/archive/v0-reports/playwright-e2e-runbook.md`에 있었으나 **레거시(삭제됨 — legacy-v0-final)**
    다 — 그 Makefile 타깃·스크립트는 더 이상 존재하지 않는다. 현재 v1 E2E는 `pnpm test:e2e:v1`
    (`e2e/v1.config.ts`, `e2e/v1-tests/`)만 지원한다.
- E2E preflight 정책:
  - 기본: strict fail-fast (`global-setup`에서 API/Web/dev-login/docker-postgres 실패 시 즉시 종료)
  - 예외: 런타임 디버깅 목적일 때만 `E2E_ALLOW_OFFLINE=1`로 완화 실행한다. 단, 이 모드는 full suite 보장용이 아니라 page/debug 용도다.
  - 로컬 기본값은 `workers=1`, `fullyParallel=false`, `test timeout=120_000`, `navigationTimeout=120_000`, `line` reporter
  - 병렬도를 높일 때는 `PW_WORKERS`, `PLAYWRIGHT_REPORTER`를 명시적으로 override한다.
  - shared attach 경로에서는 `global-setup`/`global-teardown`의 docker-postgres mutation을 best-effort로 본다. isolated run과 admin-required run은 docker-postgres access를 strict하게 요구한다.
  - isolated compose에서 `/app/apps/web/.next`를 stack-local volume으로 분리하지 않으면 runner끼리 Next dev artifact를 덮어써 `Cannot find module './*.js'`, React Client Manifest mismatch, `/landing` 500이 발생한다.

## Auth Wall Contract

- 비로그인 보호 경로 판정은 아래 둘 중 하나면 통과로 본다.
  - `/login` 리다이렉트
  - canonical auth wall 렌더링 (`data-testid="auth-wall"` + `data-testid="auth-wall-login-link"`)
- 단순 `a[href="/login"]` 존재 여부만으로 판정하지 않는다. 반드시 visible 상태를 확인한다.

## Master Checklist

- [x] [01-auth-and-session.md](./01-auth-and-session.md) - Verified: 기존 session/auth wall/admin matrix와 신규 가입 required-profile, social required-step 409/no-write contract가 focused/live evidence로 갱신됨
- [ ] [02-home-and-discovery.md](./02-home-and-discovery.md)
- [x] [03-match-flows.md](./03-match-flows.md) - `MATCH-001/002/003/004` verified; 개인 친선매치 신청·승인·채팅·참여 기록 27상태/81스크린샷
- [x] [04-team-and-membership.md](./04-team-and-membership.md) - Legacy stack (`apps/api`/`apps/web`): `TEAM-001-A~D`, `TEAM-002-A~C`, `TEAM-004-A`, `TEAM-005-A/B` verified. **v1 stack (Task 26, 2026-08-04)**: `TeamsController` route table documented; `e2e/v1-tests/team-join.spec.ts` + `team-management.spec.ts` cover list/detail/owner-menu render only, deeper apply/role-change round trip unverified
- [ ] [05-team-match-flows.md](./05-team-match-flows.md) - Legacy stack remains partial. **v1 stack:** `E2E-TEAM-01`/`E2E-TEAM-02` remain pending; Task 149's `E2E-TEAM-03` platform recruitment -> public same-ID listing -> real manager application -> admin persisted receipt is verified. The 2026-09-21 condition-parity follow-up passed headed Chrome 4/4 and captured empty/filled/detail evidence at desktop/tablet/mobile.
- [ ] [06-mercenary-flows.md](./06-mercenary-flows.md) - not implemented in active v1: prior checked lifecycle evidence belonged to legacy `apps/api` + `apps/web`; v1 DB/API/list-create-detail flow is gated by the new-page A/B/C decision
- [ ] [07-chat-and-notifications.md](./07-chat-and-notifications.md) - partial: `NOTI-001` verified, chat realtime/unread scenarios pending
- [ ] [08-marketplace-and-lessons.md](./08-marketplace-and-lessons.md) - partial: `MKT-003` / `LES-003` verified, lesson user-side purchase/ownership is implemented via Task 42, but live smoke is blocked by current dev runtime and host-side reflection remains follow-up
- [ ] [09-payment-review-badge.md](./09-payment-review-badge.md) - partial: Task 89 post-event review API/UI validation and route smoke complete; payment/badge verification still pending
- [ ] [10-profile-settings-admin.md](./10-profile-settings-admin.md) - partial: admin smoke spec exists, dashboard/users/payments/reviews honest-data runtime is verified, `SET-001` server sync is implemented but live protected-route smoke is blocked by current dev runtime instability
- [ ] [11-team-and-venue-hubs.md](./11-team-and-venue-hubs.md) - Legacy stack: partial, team/venue hub aggregate payload, flat-list affiliation context, tournaments surface, route/API smoke are verified; owner/admin interactive browser smoke remains follow-up. **v1 stack (Task 26, 2026-08-04)**: v1 has no hub/venue domain at all (confirmed by source read); closest v1 equivalents mapped to Tasks 12/18/22/24; owns `E2E-PUBLIC-01` (unimplemented in `e2e/v1-tests/tournament.spec.ts` as of this revision)
- [ ] [12-v1-sm-new-e2e-scenarios.md](./12-v1-sm-new-e2e-scenarios.md) - partial: SM New v1 E2E 시나리오 매트릭스. Task 135의 V1-14-008 진행 중 대회 fixture 리뷰는 역할별 대상·개인화 CTA·승부차기 표시와 member-light/owner-dark 390/768/1440 실제 브라우저 6/6 증거까지 Verified
- [ ] [19-game-operations-result-correction.md](./19-game-operations-result-correction.md) - live event correction, own goals, official timeline, penalty correction, reconnect/jersey/minute regression; headed evidence pending
- [x] `13-v1-open-design-recovery-from-zero.md`(문서 삭제됨 — git 이력 참고) - Verified: Open Design Recovery From Zero completed for 109-page export, current 87-route feature implementation audit, Task 11 full parity evidence, and 2026-06-05 ULW full visual QA with 522/522 live captures plus 348/348 wide desktop captures passing
- [x] [14-policy-hardening-rules.md](./14-policy-hardening-rules.md) - Verified: POSCO MDS-derived QA policy hardening rules, GREEN contract test, CLI manual evidence, and tmux unavailable error record captured on 2026-06-07
- [ ] [Task168 문서](../../.github/tasks/168-competition-phase3-full-flow-verification.md)(별도 시나리오 문서 없음) - 2026-09-11 Task168: **35/42 = 기본23/30 + 경계12/12**. 완료 기본: G-T·G-L·G-M·G-R·G-A·G-V·M-T·M-M·M-R·M-A·M-V·L-M·L-R·L-A·L-V·S-L·S-M·S-R·S-A·S-V·A-R·A-A·A-V. 기본7개·Phase3 최종 retirement·committed-tree/Task168 dev merge/alpha는 미완; 전체 PASS 아님. 상세 근거와 과거 진행 이력은 링크 문서 및 Task168 참조.
- [ ] [15-focused-full-flow-test-matrix.md](./15-focused-full-flow-test-matrix.md) - in progress: Task 122가 alpha 프로필·대회 persona E2E를 canonical v1 route와 6개 상태 fixture로 좁혔고, completed detail→results→영상 tab→awards 실제 이동과 awards mobile/tablet overflow 0을 확인했다. Awards 높이 수정은 alpha 배포됐고 after 캡처가 남았다. 영상 제어·profile/upload·registration/admin permission과 exact-ID cleanup은 남음
- [x] [16-tournament-campaigns.md](./16-tournament-campaigns.md) - Verified: API/DB/role/migration, dev lifecycle/public-admin UI/real 404/exact cleanup, campaign story·prize·motion, 375/768/1280 final alpha visual review까지 완료
- [ ] [17-tournament-gender-wizard.md](./17-tournament-gender-wizard.md) - Implemented: 성별 카테고리·혼성 쿼터와 4단계 생성/공용 편집 계약 구현, host-gated focused/live/visual verification pending. **Task 26 (2026-08-04)**: cross-linked to `E2E-AUTH-01` (staff actor-authorization matrix, `docs/api/domains/tournament-operations-auth.md`), which this file does not itself cover
- [x] [18-managed-terms-v11-data-migration.md](./18-managed-terms-v11-data-migration.md) - Verified: 고정 약관 11건을 독립 v1.1 문서로 등록하고 기존 회원·대회 동의 원본/false 보존과 백필 멱등성을 검증했다. owner/ops 관리·감사, support read-only, 회원가입 정확 문서 ID 바인딩, 기존 사용자 새 필수 약관 차단/재동의, `/admin/terms` 및 재동의 화면 1440/768/390 실제 브라우저 QA까지 통과
- [x] Task 100 네이티브(Expo) 트랙 Wave 0–8 시나리오 9개 — 트랙 반려로 `apps/v1_mobile` 와 문서가 모두 제거됐다(기록은 git 이력).

## v1 Team & Tournament Operations Scenario Ledger (Task 26)

Todo 26 of `.omo/plans/teameet-team-tournament-operations-v1.md` requires this index to name all seven v1 E2E scenario IDs Tasks 12-24 introduced, with a pointer to their home suite. All seven live under `e2e/v1-tests/` (config `e2e/v1.config.ts`), never under the legacy `e2e/tests/` suite. As of this revision (2026-08-04), **none of the seven IDs has any implementation** in `e2e/v1-tests/*.spec.ts` — confirmed by grepping the entire `e2e/`, `docs/`, and `.omo/` trees for each literal ID string (zero hits anywhere except this table and the domain scenario files below). Do not read a row below as `Verified`; every row is `Unimplemented` until a later pass adds the actual Playwright assertions to its primary spec.

| ID | Covers | Primary spec (home suite) | Owning scenario doc |
|---|---|---|---|
| `E2E-TEAM-01` | Opponent lineup-change authorization on a team match (`POST /team-matches/:teamMatchId/lineup/change-request` reachable only by the approved opponent). | `e2e/v1-tests/team-match.spec.ts` | [05-team-match-flows.md](./05-team-match-flows.md) |
| `E2E-TEAM-02` | Host result submit → opponent decision round trip via the Game result-revision routes (`POST /games/:gameId/result-revisions[/:revisionId/submit\|/decision]`), including the `matched → completed` transition. | `e2e/v1-tests/team-match.spec.ts` | [05-team-match-flows.md](./05-team-match-flows.md) |
| `E2E-TOUR-01` | Result review flow: rejected/supplement-requested → supersede-and-submit, wrong-base rejection, atomic successor rollback (Task 22 `tournament-result-review` routes). | `e2e/v1-tests/tournament.spec.ts` | not yet a dedicated section — see `docs/api/domains/tournament-operations.md#result-review-officialize-correction-and-void-task-22` for the backend contract |
| `E2E-TOUR-02` | Headed, controlled-network live tournament commands: end→submitted atomicity/recovery, clock drift, duplicate/late events, 5-minute offline token reacquire/rebase, takeover/revoke (Task 20/21 live-ops surface). Per the plan (line ~550), this is executed later by V26 as a headed, controlled-network run — it is not a standard CI-parallel spec. | `e2e/v1-tests/tournament.spec.ts` (headed/controlled-network variant, not the default CI project) | not yet a dedicated section — see `docs/api/domains/games.md` (event/command routes) and `docs/api/domains/tournament-operations.md` (operations board) |
| `E2E-CORR-01` | `platform_ops` void plus `DIRECTOR_OFFICIALIZE` flag off→on→off UI/API behavior (Task 22 correction/officialize/void routes). | `e2e/v1-tests/tournament.spec.ts` | not yet a dedicated section — see `docs/api/domains/tournament-operations.md#result-review-officialize-correction-and-void-task-22` |
| `E2E-AUTH-01` | Tournament staff actor-authorization matrix (`public`/`authenticated_user`/`member`/`team_manager`/`team_owner`/`opponent_manager`/`platform_ops`/`tournament_director`/`field_operator`/`support_readonly`) per `docs/api/domains/tournament-operations-auth.md`. Named by Todo 26 itself — no other todo in the plan defines its content. | `e2e/v1-tests/tournament.spec.ts` | [17-tournament-gender-wizard.md](./17-tournament-gender-wizard.md) (`## Related` section) |
| `E2E-PUBLIC-01` | Public visibility matrix (`hidden`/`status_only`/`live`/`official_only`) plus consent revoke/regrant on the Task 24 public-records routes (`GET /tournaments/:id/schedule`, `.../matches/:fixtureId`, `GET /teams/:id/records`, `GET /users/:id/records`). Per the plan, headed 390×844/1440×900 evidence is also owned and executed later by V26. | `e2e/v1-tests/tournament.spec.ts` | [11-team-and-venue-hubs.md](./11-team-and-venue-hubs.md) |

**Screen ledger (18 screen IDs `T-01`-`T-09`/`A-01`-`A-05`/`P-01`-`P-04`) status**: the plan file (`.omo/plans/teameet-team-tournament-operations-v1.md`) states the total count (18) twice but contains no table binding each individual ID to a route/actor/backend-contract/wave/scenario/owner — that binding was Todo 1's job ("create the canonical task/screen ledger") and, if it exists, lives in a separate ledger artifact not present in the plan file itself or anywhere under `docs/scenarios/`, `docs/api/`, or `.omo/` as of this revision (grepped for literal `T-01`, `A-01`, `P-01` and markdown table rows matching them; zero hits outside the plan's two summary-count lines). This index cannot claim "screen ledger is 18/18" without that artifact; it is recorded here as **unresolved**, not silently assumed complete.

## Recommended Execution Order

### 개인 매치 호스트 처리 보완 — 2026-09-19

V1-03-007 승인 취소 / V1-03-008 불참 처리 2/2 구현·검증.
확정 명단의 기존 참가자 메뉴에서 필수 사유와 확인 모달을 사용한다.
실DB 통합 9/9, 화면 단위 8/8, headed 390/768/1440px 캡처 14장과 동작 8/8 통과.
콘솔 error/pageerror/requestfailed/API HTTP 오류 각각 0건.
범위·대표 스크린샷·남은 분석 항목은 [Task 130](../../.github/tasks/130-v1-match-create-edit-contract-audit.md#progress-snapshot--host-actions).
이 결과는 개인 매치 전체 기능의 전수 완료 판정이 아니다.

후속 최종 코드/계약 점검은 Task 130의 17개 항목을 확인했다. 모집 재개의 취소/완료 덮어쓰기와
수정 저장의 버전·정원 경합을 수정했고 서비스 34/34, 실제 DB 13/13 + 추가 편집 제한 1/1 통과.
검증 수준(코드/단위/DB/기존 브라우저/alpha 미검증)을 구분한 표를 Task 130에 유지한다.
dev 머지와 alpha 최종 검증은 필수 리뷰 게이트 미충족으로 아직 완료하지 않았다.

1. 인증 / 세션 / 권한
2. 개인 매치
3. 팀 / 팀 권한
4. 팀 매치
5. 채팅 / 알림
6. 용병
7. 장터 / 레슨
8. 결제 / 리뷰 / 배지
9. 프로필 / 설정 / 관리자

## Coverage Matrix

| Area | Single Tab | Multi Tab | Multi Browser | Persistence | Notes |
|------|------------|-----------|---------------|-------------|-------|
| Auth / Session | Yes | Yes | Yes | Yes | |
| Home / Discovery | Yes | No | No | Yes | |
| Match | Yes | Yes | Yes | Yes | |
| Team / Membership | Yes | No | Yes | Yes | |
| Team Match | Yes | No | Yes | Yes | |
| Mercenary | Yes | No | Yes | Yes | |
| Chat / Notification | Yes | Yes | Yes | Yes | |
| Marketplace / Lesson | Yes | No | Yes | Yes | |
| Payment / Review / Badge | Yes | No | Yes | Yes | |
| Profile / Settings / Admin | Yes | Yes | Yes | Yes | |

## Automation Mapping

| Scenario File | Primary Spec | Status |
|---------------|--------------|--------|
| `01-auth-and-session.md` | `e2e/tests/auth-session-matrix.spec.ts`(레거시·삭제됨), API/Web focused signup/onboarding suites | Verified: 기존 session matrix `Desktop Chrome 7/7`, `Mobile Chrome 7/7`; required signup API 55/55, Web 28/28, MSW 14/14; onboarding required-step/no-write 14/14; signup 390/768/1440 live evidence (레거시·삭제됨 — legacy-v0-final) |
| `02-home-and-discovery.md` | `e2e/tests/home.spec.ts`(레거시·삭제됨), `e2e/tests/match-discovery.spec.ts`(레거시·삭제됨) | Home smoke passed (`Desktop Chrome`, `Mobile Chrome`), discovery deep-link/url persistence `Desktop Chrome 3/3`, `HOME-002` pending (레거시·삭제됨 — legacy-v0-final) |
| `03-match-flows.md` | `e2e/tests/match-join-flow.spec.ts`(레거시·삭제됨), `scripts/docs/capture-individual-friendly-match-flow.mjs` | Verified: `MATCH-001/002/003/004`; 개인 친선매치 27상태 × 3 viewport = 81/81, runtime issue 0 (레거시·삭제됨 — legacy-v0-final) |
| `04-team-and-membership.md` | `e2e/tests/team-owner-flow.spec.ts`(레거시·삭제됨), `e2e/tests/team-manager-membership.spec.ts`(레거시·삭제됨) | TDD pack verified: `TEAM-001-A~D`, `TEAM-002-A~C`, `TEAM-004-A`, `TEAM-005-A/B` passed. `TEAM-003` and `TEAM-004-B/TEAM-005-C` are planned. `TM-SMOKE-001` skip lives in the same spec file but belongs to `05-team-match-flows.md`. (레거시·삭제됨 — legacy-v0-final) |
| `05-team-match-flows.md` | `e2e/tests/team-owner-flow.spec.ts`(레거시·삭제됨), `e2e/tests/team-match-operations.spec.ts`(레거시·삭제됨), `e2e/v1-tests/admin-platform-team-match-flow.spec.ts` | Partial overall: legacy and `E2E-TEAM-01/02` remain pending; v1 platform recruitment public listing/application/admin receipt is verified against isolated PostgreSQL/API/Web, Playwright desktop 1/1, and headed Chrome at 1440×900/834×1112/390×844. |
| `06-mercenary-flows.md` | `e2e/tests/mercenary-flow.spec.ts`(레거시·삭제됨) | Partial: create -> detail redirect, unauthenticated apply redirect, apply -> host accept -> applicant status flow verified in targeted automation, but explicit reload/API-restart persistence and local Next `webServer` cold-boot instability (`.next/routes-manifest.json` / `app-paths-manifest.json` ENOENT) remain (레거시·삭제됨 — legacy-v0-final) |
| `07-chat-and-notifications.md` | `e2e/tests/chat-realtime.spec.ts`(레거시·삭제됨), `e2e/tests/notification-center.spec.ts`(레거시·삭제됨) | Partial: chat room smoke verified, notification center `Desktop Chrome 3/3` verified (`match_created`, `player_joined`, `payment_confirmed`) (레거시·삭제됨 — legacy-v0-final) |
| `08-marketplace-and-lessons.md` | `e2e/tests/marketplace-flow.spec.ts`(레거시·삭제됨) | Partial: marketplace browse smoke exists, `MKT-003` / `LES-003` visual fallback verified, lesson user-side purchase/ownership contract is implemented in Task 42, but live browser smoke is blocked by current dev runtime and host-side reflection remains follow-up (레거시·삭제됨 — legacy-v0-final) |
| `09-payment-review-badge.md` | TBD review spec, `V1-14-*` in `12-v1-sm-new-e2e-scenarios.md` | Partial: Task 89 post-event review API/UI validation and route smoke complete; payment/badge verification still pending |
| `10-profile-settings-admin.md` | `e2e/tests/admin-dashboard.spec.ts`(레거시·삭제됨) | Partial: admin dashboard smoke exists, dashboard/users/payments/reviews honest-data runtime verified on 2026-04-11, profile/onboarding verification pending, notification preference server sync implemented with unit coverage, but live protected-route smoke is blocked by current dev runtime instability (레거시·삭제됨 — legacy-v0-final) |
| `11-team-and-venue-hubs.md` | Manual API/runtime smoke + targeted unit/typecheck | Partial: `/teams/:id/hub`, `/venues/:id/hub`, `/tournaments`, `/teams/:id`, `/venues/:id`, `/venues/:id/edit` runtime smoke and targeted tests passed on 2026-04-11, but owner/admin interactive browser flow is still follow-up |
| Task 100 네이티브(Expo) 트랙 9개 + `13-v1-open-design-recovery-from-zero.md` | (제거됨 — 문서·검증 스크립트 모두 git 이력에만 있음) | 트랙 반려·문서 삭제 |
| `15-focused-full-flow-test-matrix.md` | Manual route/API matrix + Task 122 alpha persona execution | In progress: canonical `/my`·`/my/profile/edit`와 6개 alpha 대회 상태를 고정했다. Completed detail→results→영상 tab→awards live evidence와 awards 390/768 overflow 0은 확보했다. Awards layout fix는 alpha에 배포됐고 after 캡처가 남았다. profile/upload/role mutation/media controls/admin과 exact-ID cleanup은 남았다. |
| `16-tournament-campaigns.md` | focused campaign suites + existing dev API/DB/browser lifecycle | Verified: API/DB/role/retention/concurrency, public/admin UI, reload persistence, proxy GET/HEAD real 404, exact QA cleanup, final 375/768/1280 story·prize·CTA visual review complete |
| `17-tournament-gender-wizard.md` | focused tournament admin/player suites + existing dev API/DB/browser lifecycle | Implemented: schema/API/wizard/shared editing and Pretendard default landed; serial focused tests and 390/768/1440 live evidence pending |

## Discussion

이 섹션은 시나리오 설계 변경, 테스트 우선순위, 재현 이슈를 논의하는 단일 장소다.

### Open Questions

| Date | Scenario | Question | Owner | Status |
|------|----------|----------|-------|--------|
| 2026-04-07 | Global | 결제/환불은 외부 PG mock 기준으로 어디까지 자동화할지 확정 필요 | TBD | Open |

### Decisions

| Date | Decision |
|------|----------|
| 2026-04-07 | 시나리오 문서는 기능 영역별 파일로 관리하고, 진행 상태와 discussion은 `index.md`에 집중한다. |
| 2026-04-07 | Playwright 자동화는 `Auth -> Match -> Team Match -> Chat/Notification` 순서로 확장한다. |
| 2026-04-07 | QA remediation 실행 순서는 `runtime source of truth -> Docker bootstrap -> API health -> E2E DB topology -> Playwright dependency -> selector stabilization`으로 고정한다. |
| 2026-04-07 | 이번 QA remediation round는 `Conditional`로 진행하며, 기능 확장보다 `Runtime -> DB topology -> Playwright runtime -> Harness fail-fast -> Priority spec rerun` 순서를 우선한다. |
| 2026-04-07 | 당시 로컬 Next dev 기반 Playwright는 `workers=1`, `fullyParallel=false`, `navigationTimeout=60_000`, `line` reporter로 직렬화해 false negative를 줄였다. 이 값은 2026-04-11 계약으로 superseded되었다. |
| 2026-04-11 | 현재 로컬 기본 Playwright contract는 `workers=1`, `fullyParallel=false`, `navigationTimeout=120_000`, `line` reporter다. concurrent local runner는 shared `make dev`가 아니라 isolated compose 경로만 지원하며, isolated web은 stack-local `.next` volume을 유지해야 한다. |
| 2026-04-08 | `matches` 생성/참가 deep flow는 우선 `reload-based persistence`까지 검증하고, 호스트 상세의 새로고침 없는 실시간 sync는 별도 follow-up으로 분리한다. |
| 2026-04-08 | `MATCH-003`는 당시 테스트 미작성보다 기능 공백에 가까웠다. 현재는 backend `PATCH /matches/:id`와 lifecycle spec이 존재하므로 blocked가 아니라 verified + follow-up 상태로 재분류한다. |
| 2026-04-10 | Team/Membership 시나리오는 `TEAM-001/002`를 Given/When/Then + Case Matrix로 고정하고, Playwright 테스트명도 동일 시나리오 ID(`TEAM-001-A` 등)를 사용한다. |
| 2026-04-08 | photoreal fallback QA는 사용자 노출 image slot 중 `mock/local fallback`이 발생하는 표면을 인스코프로 본다. 업로드 원본과 관리자 전용 이미지는 제외하되, 사용자-facing 생성/수정 폼의 빈 업로드 슬롯은 예외적으로 포함한다. |
| 2026-04-08 | query-sync discovery 화면은 URL만 단일 source로 두더라도 빠른 입력/연속 토글이 있는 경우 pending local filter state를 같이 유지해야 한다. stale query snapshot 병합은 실제 필터 유실 버그를 만든다. |
| 2026-04-08 | notification center v1은 설정 영속화보다 `producer wiring -> action center -> read sync -> deep link`를 우선한다. `/settings/notifications`는 device-local 명시를 유지하고 false affordance를 만들지 않는다. |
| 2026-04-08 | notification card는 읽음 mutation과 라우팅을 같은 `Link` 기본 동작에 맡기지 않는다. in-app navigation이 필요한 카드 액션은 explicit handler와 connect-time backfill을 같이 둬서 websocket late-connect race를 막는다. |
| 2026-04-10 | 현재 full Playwright harness는 Docker dev stack을 기준 런타임으로 본다. `global-setup`/`global-teardown`가 `docker compose exec postgres psql`로 E2E user restore와 admin promotion을 수행하므로, `make dev-local`은 full suite 지원 범위에 넣지 않는다. |
| 2026-04-11 | Task 40 truth sync 기준으로 `MATCH-003 blocked`, `/mercenary/[id] 미존재`, `/settings/notifications device-local 저장 완료` 같은 stale 표현은 더 이상 현재 상태로 쓰지 않는다. 현재 기준은 `Implemented / Verified / Partial / Unsupported / Follow-up` 언어로 정리한다. |
| 2026-04-11 | Task 39 기준으로 `/settings/notifications`는 `match/team/chat/payment` 4개만 서버 동기화하고, 브라우저 권한/DND는 device-local, email/marketing/master는 미지원으로 분리한다. |

### Findings Log

| Date | Scenario | Result | Summary | Follow-up |
|------|----------|--------|---------|-----------|
| 2026-09-19 | Personal match participation lifecycle | Passed | 호스트 완료·채팅, 승인 참가자의 시작 전 철회, 완료 후 후기 진입, 확정 명단/전체 이력, 내 매치 cursor pagination을 실DB와 headed Chromium 390/768/1440에서 검증했다. API unit 52/52, Web focused 53/53, integration 5/5, 21 screenshots, 7 actions, console/network 오류 0건이다. | PR에서 `docs/screenshots/personal-match-participation/` 대표 이미지와 Task 130 계약을 검토 |
| 2026-04-07 | Initial | Drafted | 시나리오 문서 구조 생성 완료 | 실제 실행 후 업데이트 |
| 2026-04-07 | Auth + Home + Match + Team + Chat | Failed | 96 tests run, 3 passed, 93 failed. Main blockers were API container health failure, host Prisma DB access mismatch, and Playwright worker dependency instability. | `docs/archive/v0-plans/2026-04-07-qa-remediation-plan.md` 기준으로 runtime → harness → suite rerun 순서로 수정 |
| 2026-04-07 | Auth / Home / Match / Team / Chat | Failed | Playwright 데스크톱 스모크 실행 48건 중 11건 통과, 37건 실패. 핵심 장애는 API 컨테이너 비정상, DB 포트 드리프트, Playwright 의존성 해상 실패, 일부 brittle selector. | `docs/archive/v0-plans/2026-04-07-agent-all-qa-remediation-plan.md` 기준으로 정리 및 수정 |
| 2026-04-07 | Harness hardening | Updated | `expectLoginRedirectOrLink`를 visible/canonical contract로 강화하고, `global-setup` preflight를 strict fail-fast 기본으로 전환했다. | 런타임 복구 후 auth/team/chat 묶음 재실행으로 false negative 감소 확인 |
| 2026-04-07 | Teams unauth single run | Blocked | `E2E_ALLOW_OFFLINE=1`로 단건 실행 시도했지만 `global-setup/global-teardown`에서 `Cannot find module '@prisma/client'`로 시작 전 실패. | e2e hook의 Prisma 의존 해상 경로를 런타임 복구 단계에서 우선 정리 |
| 2026-04-07 | Planning | Updated | tech-planner 보고서에서 dev runtime instability, API health, DB topology mismatch, Playwright drift, selector brittleness의 root cause와 수정 순서를 고정했다. | `docs/archive/v0-plans/2026-04-07-tech-planner-qa-remediation-report.md`를 기준선으로 build/review/QA 진행 |
| 2026-04-07 | Project-Director Round Gate | Planned | 이번 라운드 종료 기준을 `gate 통과 + priority rerun + 결과 재분류 + docs write-back`으로 고정했다. | runtime gate부터 순차 복구 후 findings 갱신 |
| 2026-04-07 | Runtime recovery | Updated | API health, host Playwright resolution, DB setup/teardown topology, auth storage injection, home/chat selector 안정화를 반영했다. | priority bundle 재실행 결과를 기준으로 remaining scenario expansion 계획 수립 |
| 2026-04-07 | Auth / Home / Match / Team / Chat | Passed | 로컬 기본 Playwright 설정을 직렬화한 뒤 Desktop Chrome priority bundle `48/48` 통과. 이전 `36/48` 및 `11/48` 실패는 주로 dev-server compile saturation과 brittle selector에서 발생한 false negative로 재분류했다. | Mobile Chrome 재실행, multi-browser matrix 확대, deeper create/join/notification flow 자동화 추가 |
| 2026-04-07 | Auth mobile cross-check | Passed | `auth-session-matrix`를 `Mobile Chrome`에서 `7/7` 통과시켰다. hidden desktop/mobile DOM이 섞이는 화면은 `:visible` selector와 stable `data-testid`를 기본 계약으로 삼는다. | 다음 mobile spec 작성 시 동일 selector 규칙 재사용 |
| 2026-04-07 | Home mobile cross-check | Passed | `home.spec.ts`를 `Mobile Chrome`에서 `14/14` 통과시켰다. 종목 칩 클릭은 모바일 숨김 중복 DOM을 피하도록 `button:visible` 계약으로 보정했다. | match/team/chat mobile coverage 확대 |
| 2026-04-07 | Backend auth unit | Passed | `pnpm --filter api test -- auth.service.spec.ts` 재검증 후 `242/242` 통과. `findUnique` mock 누락을 수정하고 soft-delete 사용자 `dev-login` 복구 케이스를 회귀 테스트로 고정했다. | auth integration/e2e와 연결된 soft-delete edge case 추가 검토 |
| 2026-04-07 | Persona QA | Passed | Beginner/Regular/Power/UIUX 모두 현재 validated scope에서 blocking issue를 보고하지 않았다. 남은 이슈는 deep flow coverage와 소규모 UX polish다. | `MATCH-001~003`, `TM-002~004`, `NOTI-001`, unread/read sync, restart persistence 자동화 확장 |
| 2026-04-08 | Match deep flow | Passed with follow-up | `e2e/tests/match-join-flow.spec.ts`에서 `MATCH-001` 생성->목록/상세/내 매치/새 탭/새로고침과 `MATCH-002` 다중 컨텍스트 참가/정원 초과 차단을 Desktop Chrome `13/13`, Mobile Chrome deep `2/2`로 검증했다. 실행 중 `/matches/new`가 UI 전용 필드를 DTO 그대로 POST해 실패하던 버그를 수정했다. | `MATCH-003`용 backend patch route 추가, custom venue 지원 여부 결정, host detail live sync 검증 (레거시·삭제됨 — legacy-v0-final) |
| 2026-04-08 | Photoreal fallback rollout | Passed | `/home`, `/marketplace/new`, `/my/listings`, `/matches/[id]`, `/lessons/[id]`, `/venues`, `/matches/new`, `/matches/[id]/edit`까지 실사형 로컬 fallback이 정리됐다. `sport-image` unit `21/21`, `tsc --noEmit`, 주요 페이지 `200 OK`, 디자인 `🔴 0 / 🟡 0`, QA 4개 페르소나에서 검증된 26개 체크 무실패를 확인했다. | 보호 경로 auth-injected visual smoke와 `/venues` skeleton 이후 이미지 대기 조건 보강 |
| 2026-04-08 | Trust / Transaction / Admin remediation | Passed with scoped gaps | 결제 상세/환불은 owner-bound real data로 바뀌었고, 리뷰/뱃지에는 trust signal이 추가됐다. 유료 매치 결제는 `join -> participant -> prepare/confirm` 순서로 정렬했고, lesson/marketplace commerce는 fake success 없이 명시적 미지원으로 전환했다. 관리자 쪽은 user moderation audit log, dispute history, settlement partial-failure flow, admin team-match shell continuity를 반영했다. Backend service tests `247/247`, web `tsc --noEmit` 통과. | payment/review/badge 및 admin 시나리오의 실제 Playwright coverage 확장, lesson/marketplace commerce backend 구현 시 unsupported state 해제 |
| 2026-04-08 | Shared media lightbox rollout | Passed with follow-up | `MediaLightbox`를 추가해 `matches/[id]`, `lessons/[id]`, `marketplace/[id]`, `teams/[id]`, `venues/[id]` 상세 이미지에서 full-screen viewer, index, keyboard navigation, backdrop close, swipe를 공통화했다. `media-lightbox` unit `7/7`, web `tsc --noEmit`, `venue` detail browser smoke(`open -> Escape close`) 통과. dedicated Playwright spec은 아직 없어 follow-up으로 남긴다. | detail image lightbox Playwright spec 추가, mobile/desktop smoke 고정 |
| 2026-04-08 | Match discovery 2.0 v1 | Passed with scoped gaps | `/matches`가 URL 기반 필터 상태를 읽고 quick filter, 지역/레벨/정렬 패널을 유지하도록 바뀌었다. backend는 `q/city/district/freeOnly/availableOnly/beginnerFriendly/sort`를 지원하고, discovery helper unit `6/6`, backend match spec `252/252`, Playwright discovery subset `Desktop Chrome 3/3`를 통과했다. saved search와 recommendation reason badge는 이번 범위에서 제외했다. | saved search, personalized recommendation reason, distance/GPS filtering, multi-tab query-state matrix |
| 2026-04-08 | Discovery live-contract rerun | Passed with runtime note | DTO/query 변경 후 `localhost:8111`이 stale contract를 계속 서빙할 수 있어 `curl`로 먼저 검증했고, dev compose `api` watch compile blocker를 우회해 transpile-only runtime에서 `e2e/tests/match-discovery.spec.ts` `Desktop Chrome 3/3`를 다시 확인했다. | dev compose `api` watch 정상화, `teams` seed/create runtime drift 정리 (레거시·삭제됨 — legacy-v0-final) |
| 2026-04-08 | Notification center v1 | Passed | `match_created`, `player_joined`, `payment_confirmed`, `payment_refunded` producer를 backend에 연결했고, `/notifications`를 API + websocket action center로 전환했다. `Desktop Chrome`에서 `notification-center.spec.ts` 전체 `3/3`를 통과했고, explicit in-app navigation, socket connect backfill, focus/visibility backfill, lighter `global-setup` bootstrap, fresh mutation token 패턴까지 고정했다. | chat-origin notification producer, `/settings/notifications` 영속화, unrelated `teams` seed drift 정리 |
| 2026-04-10 | Team/Membership TDD pack | Passed with scoped skips | `04-team-and-membership.md`를 Given/When/Then + Case Matrix 형식으로 정리하고, `/teams/new` payload를 실제 저장 필드 기준으로 정렬했다. `/my/teams`, `/teams/[id]`의 unsupported edit/delete CTA를 제거했고, owner row action menu를 row-scoped outside-click 기준으로 고쳐 `TEAM-005-A` role-change persistence까지 복구했다. Docker dev stack 기준 Desktop Chrome에서 team bundle `10 passed / 1 skipped`를 확인했다. `04` 시나리오 범위로는 `TEAM-001-A~D`, `TEAM-002-A~C`, `TEAM-004-A`, `TEAM-005-A/B`가 통과했다. | TEAM-003 media fallback automation, `TEAM-004-B`, `TEAM-005-C`, `TM-SMOKE-001 /team-matches/new` owner smoke, `make dev-local` 지원용 DB runtime abstraction |
| 2026-04-11 | Scenario/doc truth sync | Updated | Task 40에서 시나리오 허브와 backlog 문구를 현재 코드 사실에 맞춰 재분류했다. `MATCH-003`는 blocked가 아니라 implemented + spec 존재 상태로, `/mercenary/[id]`는 existing route로, `/settings/notifications`는 persistence unsupported 상태로 정리했다. | Docker dev stack 정상화 후 `MATCH-003`와 settings notification follow-up을 런타임 기준으로 재검증 |
| 2026-04-11 | Admin honest-data and audit persistence | Passed with follow-up | Task 37에서 admin audit를 Prisma persistence로 전환했고, `admin/payments`, `admin/reviews`, `admin/mercenary`, `admin/statistics`, `admin/teams/[id]`, `admin/venues/[id]`의 mock/sample fallback을 제거했다. `pnpm --filter api test -- admin`, `pnpm --filter api build`, `pnpm --filter web exec tsc --noEmit`가 통과했고, browser smoke로 `/admin/dashboard`, `/admin/users/:id`, `/admin/reviews`, `/admin/payments`를 열었다. live API smoke에서 `warn -> suspend -> reactivate`가 재조회에 그대로 남고 최종 상태를 `active`로 복구하는 것을 확인했고, Docker dev API restart smoke에서도 `warn -> suspend -> api restart -> detail refetch -> reactivate`가 그대로 유지되는 것을 검증했다. | payments/reviews/user moderation까지 포함한 Playwright spec 확장, admin disputes/settlements 시나리오 재검증 |
| 2026-04-11 | Notification preference server sync | Passed with runtime follow-up | Task 39에서 `/settings/notifications`를 서버 동기화 category, device-local 항목, 미지원 범위로 재구성했고 `useNotificationPreferences()` freshness를 mount/focus refetch로 보강했다. `pnpm --filter api test -- notifications.service.spec.ts`, `pnpm --filter web exec tsc --noEmit`, `pnpm --filter web test`는 통과했다. live protected-route browser smoke는 stale API process의 `dev-login` `500`과 이후 web restart의 `@swc/helpers` 누락이 연속으로 겹치며 마무리하지 못했다. | dev runtime 안정화 후 `/settings/notifications` reload / 재로그인 persistence smoke 재실행, multi-tab/rapid-toggle Playwright coverage 추가 |
| 2026-04-11 | Upload UI rollout | Passed with runtime follow-up | Task 38에서 `ImageUpload` shared UI와 `/uploads` helper를 `matches`, `marketplace`, `lessons`, venue review form에 연결하고, match image update / marketplace edit-delete / upload delete hardening / prod uploads volume+rate-limit까지 닫았다. `image-upload` vitest `12/12`, web `tsc --noEmit`, api targeted unit `90/90`, prod compose config 검증이 통과했고 route smoke는 `matches edit`, `marketplace edit`, `venue review`를 열었다. create-route upload completion과 `lessons/new` live smoke는 current dev compose bootstrap instability(`deps` 137)와 unrelated API watch compile blockers가 겹쳐 follow-up으로 남겼다. | stabilized dev runtime에서 `matches new`, `marketplace new`, `lessons new` live upload smoke 재실행 및 product/env 분리 판정 |
| 2026-04-11 | Lesson ticket purchase and ownership closure | Passed with runtime follow-up | Task 42에서 `lessons/[id]` fake enroll을 제거하고 real `ticketPlan -> checkout(source=lesson) -> confirm -> /my/lesson-tickets` 흐름으로 연결했다. backend는 active `ticketPlans`, `upcomingSchedules`, paid-only ticket ownership read model, host self-purchase guard를 반영했고, `pnpm --filter api test -- lessons.service.spec.ts`, `pnpm --filter web exec tsc --noEmit`, `pnpm --filter web exec vitest run src/hooks/__tests__/use-api-lessons.test.tsx`가 통과했다. live browser smoke는 host `api`의 `RealtimeGateway` 초기화 오류와 host `web`의 upstream API 부재 500 때문에 마무리하지 못했다. | dev runtime 안정화 후 `/lessons/[id]`, `/payments/checkout?source=lesson...`, `/my/lesson-tickets` browser smoke 재실행, 강사 측 roster 반영은 Task 43에서 검증 |
| 2026-04-11 | Team/Venue hub rollout | Passed with runtime follow-up | Task 48에서 team/venue detail을 허브 landing으로 재구성하고, owner-scoped goods/passes/events 집계 read model과 전역 flat list affiliation context를 추가했다. 최소 tournament domain(`list/detail/create`)과 venue edit real contract도 함께 연결했고, `api db:generate`, `api tsc`, targeted backend unit, `api build`, `web tsc`, targeted hooks vitest, `/api/v1/health`, `/teams/:id`, `/venues/:id`, `/tournaments` route smoke까지 확인했다. | owner/admin interactive browser smoke, seeded owner venue edit happy-path 검증 |
| 2026-06-03 | Post-event reviews Task 89 docs sync | Updated | `V1-14-*` 시나리오를 completed personal match user review와 completed team match opposing-team review 계약으로 확장했다. `/my/reviews`, source review page, received page, `/api/v1/reviews*`, duplicate `alreadySubmitted: true`, user reputation/team trust recalculation을 검증 기준으로 고정했다. | Task 89 `89-11`에서 backend/frontend tests, typecheck, route smoke 또는 E2E 실행 |
| 2026-06-05 | Post-event reviews Task 89 validation | Passed | Task 89 `89-11` completed: Prisma Client regenerated, API/Web typecheck passed, backend unit suite 87/87 passed, targeted review view-model test 1/1 passed, and review route responsive smoke passed for 29 routes x 3 viewports with 0 issues. | Payment and badge scenarios remain pending in `09-payment-review-badge.md` |
| 2026-06-04 | V1 responsive route matrix | Passed with local API fixtures | `plans/v1-natural-responsive-pages.md` 기준으로 `320..480`, `768`, `1024`, `1280`, `1440` matrix harness와 route-family responsive pass를 정리했다. `corepack pnpm --filter v1_web dev:e2e` on `http://localhost:3013`에서 `/chat/room-1`, `/notifications`, `/matches`, `/team-matches`, `/teams`, `/matches/match-1` browser DOM metrics를 저장했고, 주요 증거는 `evidence/task-8-chat-input.json`, `evidence/task-9-list-desktop-grid.json`, `evidence/task-9-mobile-regression.json`, `output/playwright/visual-audit/v1-responsive-task-9/`다. | Final full matrix/build verification in Task 10/final wave |
| 2026-06-05 | Open Design recovery matrix | Passed | `plans/v1-open-design-recovery-from-zero.md` 기준으로 Open Design export 109개, current v1 route 87개, feature implementation audit 166 rows를 고정했고, `task-11-full-parity`에서 348 route/viewport captures가 zero live failures로 통과했다. 이 recovery는 stale Task 84/88 visual assumptions를 supersedes한다. | Design-only backlog는 v1 route/API contract를 먼저 정의한 뒤 별도 task로 진행 |
| 2026-06-05 | `/home` Open Design desktop remake | Passed | `plans/v1-home-open-design-desktop-remake.md` 기준으로 `/home`을 Open Design `home.html` desktop 구조에 맞춰 재구성했다. RED/GREEN component tests, runtime/mobile regression tests, `v1_web` full test/build, browser QA `1280x900`, `1440x900`, `375x812`, `390x844`가 통과했다. | Backlog page 확대는 별도 v1 route/API contract 후 진행 |
| 2026-06-05 | Open Design full visual QA sweep | Passed | 사용자 재지적에 따라 87개 current v1 routes 전체를 `375x812`, `390x844`, `1280x900`, `1440x900`, `1680x1000`, `1920x1080`에서 live capture해 522/522 PASS를 확인했고, 별도 wide desktop sweep은 87 routes x 4 desktop viewports = 348 results / 0 failures로 통과했다. Route matrix 166 rows와 route manifest 87 routes도 재검증했다. | Pinned external export의 `notifications.html` 누락으로 생긴 12 static-reference gap은 `full-parity-static-reference-gaps.txt`에 기록; live v1 notification routes는 PASS |
| 2026-06-05 | Task 95 route-by-route visual/function QA | Passed | 87개 current v1 routes를 route-by-route로 `390x844`, `1440x900`, `1920x1080`에서 재실행했다. Final sequential evidence는 `final-seq-community-admin-utility.json`, `final-seq-personal-match.json`, `final-seq-team-match.json`, `final-seq-teams-account-reviews.json`, `final-seq-public-auth-discovery.json`이며 `final-seq-all-routes-summary.json`에 87 routes / 261 viewport results / 0 failures를 기록했다. Focused Node contracts `25/25`, CSS contract `7 tokens / 14 selectors`, `v1_web` test `16 files / 28 tests`, build `77 static pages`, reviewer gate code/hands-on/security PASS. | Design-only routes는 v1 route/API contract 전까지 unsupported로 유지 |
| 2026-06-06 | Task 96 desktop family QA loop | Passed | 사용자 재지적에 따라 match, team-match, team, my family 53개 unique target routes를 `1280x900`, `1440x900`, `1920x1080`에서 다시 캡처했다. `final-family-all-v3.json`은 159 viewport results / route findings 0 / viewport findings 0 / overflow 0 / desktop bottom nav 0 / desktop nav missing 0을 기록했다. Focused responsive scripts `15/15`, `v1_web` Vitest `16 files / 33 tests`, `v1_web` build PASS. 1440 contact sheet는 `output/playwright/visual-audit/desktop-family-qa-20260606/contact-sheets/final-family-all-v3-1440.png`에 있다. | Design-only routes는 v1 route/API contract 전까지 unsupported로 유지 |
| 2026-06-06 | Task 97 desktop fluid width/function QA | Passed | 사용자 재지적에 따라 `/matches`, `/team-matches`, `/teams`, `/my/matches/created`의 1440/1680/1920 desktop fluid width와 실제 search/filter/sport/create/card action/detail 동작을 재검증했다. `final-interactions.json`은 3개 리스트 도메인 각각 7단계 상호작용 PASS를 기록했고, `post-fix-fluid-metrics.json`은 `/matches` 1920 4열, `/team-matches` 1920 2열, `/teams` 1440/1680/1920 2/3/4열과 clipping 0, overflow 0을 기록했다. 53-route full matrix에서 발견된 `/teams` 1440 title clipping은 grid 조정 후 `final-fluid-routes-teams-rerun.json`으로 PASS 재확인했다. `v1_web` Vitest `16 files / 33 tests`, build PASS. | Full matrix JSON에는 pre-fix `/teams` failure가 남아 있고 corrected rerun JSON을 함께 source of truth로 본다. |
| 2026-06-06 | Task 98 intermediate breakpoint responsive QA | Passed | `/matches`, `/team-matches`, `/teams`, `/my/matches/created`를 `768/900/1023/1024/1180/1280/1440/1920`에서 재검증했다. `768/900/1023`은 mobile-linear no-rail + visible card actions, `1024/1180`은 desktop chrome + no-rail constrained columns, `1280+`은 desktop rail/fluid grid로 확인됐다. Reviewer NON-OK였던 card action hit-target, filter overlay bottom gap, focus-contained modal dialog, initial dialog focus, inert background, 44px touch target도 재검증했다. Node contracts `27/27`, browser intermediate matrix PASS, accessibility browser PASS, `v1_web` Vitest `16 files / 33 tests`, build PASS, final 5-reviewer gate OK. | Evidence: `evidence/desktop-fluid-qa-20260606/intermediate-viewport-qa.json`, `evidence/desktop-fluid-qa-20260606/intermediate-auth-my-qa.json`, `evidence/desktop-fluid-qa-20260606/intermediate-interactions.json`, `evidence/desktop-fluid-qa-20260606/intermediate-accessibility-qa.json`, screenshots under `output/playwright/visual-audit/desktop-fluid-qa-20260606/intermediate/`. |
| 2026-06-06 | Task 99 full responsive visual/function QA | Passed | 87개 current v1 route 전체를 `390/768/900/1023/1024/1180/1280/1440/1920`에서 route-family full browser matrix로 재검증했다. RED family JSON에서 tablet `480px` fixed app frame과 desktop mobile chrome findings를 기록한 뒤, shared `AppChrome`를 `tm-app-frame-wide` 기본 shell로 고정했다. Final recheck `evidence/task99-full-responsive-qa-20260606/final-full-responsive.RECHECK.json`은 87 routes / 783 viewport results / 0 failures를 기록했고, executive/deep evidence는 `evidence/task99-full-responsive-qa-20260606/README.md`에 정리했다. Contract tests `14/14`, `v1_web` Vitest `16 files / 34 tests`, `v1_web` build, `git diff --check` PASS. Five-reviewer gate도 goal/code/security/context/hands-on QA 모두 PASS. | Design-only routes는 v1 route/API contract 전까지 unsupported로 유지 |
| 2026-06-06 | Task 101 no-fallback Storybook functional/UI QA | Passed | Task 99 full matrix를 Storybook-like per-route gallery로 확장했다. `evidence/task101-no-fallback-storybook-qa-20260606/page-storybook-full.json`은 87 routes / 783 stories / 0 failures / 0 page errors / 0 response errors / 0 failed requests를 기록했고, HTML integrity check에서 783/783 screenshots loaded, error cards 0, horizontal overflow 0을 확인했다. Admin focused run은 `/admin`, `/admin/audit`를 `1024/1180/1280/1440/1920`에서 10/10 PASS로 확인했으며, 추가 desktop visual review에서 사용자 rail(`마이`, `매치 만들기`)이 남은 것을 제거하고 `admin-desktop-final.json/html`로 admin-only rail(`운영 상태`, `감사 로그`) 10/10 PASS를 재확인했다. Contract tests `27/27`, `v1_web` Vitest `16 files / 34 tests`, `v1_web` build PASS. | QA report runner now treats missing screenshots, HTTP 400+, `requestfailed`, browser errors, and functional/actionability findings as blocking raw evidence instead of fallback success. |
| 2026-06-06 | Task 100 native platform Wave 0 | Passed | Expo 기반 native app 전환의 첫 실행 wave로 current v1 web route 87개를 `nativeSurface`, `backendOwner`, `webReference`, `implementationWave` 계약에 모두 매핑했다. Route parity contract와 backend/app/web/macOS architecture regression script가 모두 PASS하며, 이후 Wave 1+ 구현은 이 계약을 기준으로 진행한다. | Expo app scaffold, backend BFF/read-model gap audit, shared web/app token extraction, iOS glass chrome prototype, Android Material surface prototype |
| 2026-06-06 | Task 100 native platform Wave 1 | Passed | `native-route-parity-contract.md`의 모든 `backendOwner` token을 live v1 API file, `docs/api/v1` contract, 또는 native-local/deferred decision으로 매핑했다. `search/recent` 문서 drift와 `reviews` v1 API 문서를 보강했고, payment/upload/push/APNs/DM/file attachment 같은 deferred boundary를 native UX rule로 고정했다. | Wave 2 Expo app foundation, secure native auth storage, route manifest generation, API client contract tests |
| 2026-06-06 | Task 100 native platform Wave 2 | Passed | `apps/v1_mobile` Expo SDK 56 foundation을 추가했다. Expo Router tab shell, `SecureStore` 기반 native session boundary, `/api/v1` envelope client, iOS/Android platform chrome tokens, 87-route native manifest, package-level `test`/`typecheck` scripts가 검증됐다. | Wave 3 platform UI shell, auth/onboarding/home/search/matches/teams/my first flow implementation, iOS glass chrome visual QA, Android Material chrome QA |
| 2026-06-06 | Task 100 native platform Wave 3 | Passed | Expo native core shell을 `/login`, `/onboarding/sport`, `/onboarding/region`, `/onboarding/confirm`, `/home`, `/matches`, `/teams`, `/search`, `/my`에 연결했다. `corepack pnpm --filter v1_mobile test`, route/backend/foundation/core-flow regression, malformed core-flow RED, Expo Web browser smoke가 통과했고 7개 핵심 루트 스크린샷을 `.omo/ulw-loop/evidence/native-mobile-web-smoke-wave3/`에 저장했다. | Remaining 87-route feature implementation, route-family native detail/create/edit flows, simulator/device QA, macOS proof gate |
| 2026-06-06 | Task 100 native platform Wave 4 | Passed | `apps/v1_mobile/app/[...route].tsx` catch-all과 manifest matcher를 추가해 current 87-route manifest 전체가 네이티브 shell로 열리도록 했다. `native-route-shell-contract`는 `manifestRoutes=87`, `handledRoutes=87`, `missingHandledRoutes=[]`를 검증하며 fallback copy는 business-specific integration deferred 상태를 명시한다. | Wave 5 auth/onboarding/public native data flows, Wave 6 discovery/detail integration, Wave 7 create/edit/account/realtime integration |
| 2026-06-06 | Task 100 native platform Wave 5 | Passed | `apps/v1_mobile/src/features/auth/auth-flow-data.ts`와 `native-auth-flow-contract`를 추가해 `/landing`, auth blocked/error, Kakao callback, onboarding 18개 route가 native flow-specific data를 사용하도록 했다. Expo Web browser smoke는 18 screenshots / failures 0 / consoleErrors 0을 기록했다. | Wave 6 discovery/detail integration, Wave 7 create/edit/account/realtime integration, Wave 8 simulator/macOS proof |
| 2026-06-06 | Task 100 native platform Wave 6 | Passed | `apps/v1_mobile/src/features/discovery/discovery-flow-data.ts`와 `native-discovery-flow-contract`를 추가해 matches, team-matches, teams, search, notices의 23개 route pattern이 API boundary, loading/empty/error state, dynamic detail matcher를 갖도록 했다. Expo Web browser smoke는 23 screenshots / failures 0 / consoleErrors 0을 기록했다. | Wave 7 create/edit/account/realtime integration, Wave 8 simulator/macOS proof |
| 2026-06-06 | Task 100 native platform Wave 7 | Passed | `apps/v1_mobile/src/features/operations/operations-flow-data.ts`와 `native-operations-flow-contract`를 추가해 matches/team-matches create/edit, team management, my/profile/settings/reviews, chat, notifications의 41개 route pattern이 API boundary, permission/transaction honesty, realtime reconnect, dynamic matcher를 갖도록 했다. Expo Web browser smoke는 41 screenshots / failures 0 / consoleErrors 0을 기록했다. | Wave 8 simulator/device QA, macOS proof, final quality gate |
| 2026-06-06 | Task 100 native platform Wave 8 | Passed | 현재 Mac은 full Xcode/simctl과 Android SDK/ADB가 없어 iOS/Android simulator runtime을 `Blocked`로 기록했고, readiness guard가 unsupported `Verified` claim을 실패시키도록 했다. macOS desktop proof는 Expo Web `1280x800` browser smoke로 대표 route families를 검증한다. | Full Xcode + Android SDK 설치 후 실제 simulator/device QA 재실행, desktop target은 RN macOS/Electron/Tauri 중 별도 decision |
| 2026-07-13 | Task 109 tournament promo surfaces | Passed with runtime follow-up | 홈과 대회 전체 조회가 첫 홍보 대회만 고르던 로직을 제거했다. 공개 cursor pagination 전체를 수집해 홈은 모든 `promoHomeEnabled` 대회를 우선순위 순으로 노출하고, 대회 목록은 모든 `promoListEnabled` 대회를 카드뉴스 캐러셀로 제공한다. Web unit 23 files / 88 tests, typecheck, pattern check가 통과했다. | Node 22 환경에서 `/home`, `/tournaments` mobile/tablet/desktop screenshot, carousel swipe/buttons, console/network를 재검증 |
| 2026-07-14 | Task 110 admin tournament roster access | Passed with runtime follow-up | 팀 비소속 관리자와 support가 읽을 수 있는 관리자 전용 명단 API를 추가하고, 일반 사용자의 PII 접근은 403 전에 차단했다. 성별 snapshot 저장·기존 행 backfill·UI/CSV 표시와 오류/빈 상태 분리를 구현했다. API 501 tests, Web 93 tests, 양쪽 build, Web lint, Prisma/DB guardrail이 통과했다. | QA DB에 migration 적용 후 owner/ops/support 실제 브라우저 screenshot·console·network 재검증 |
| 2026-07-14 | Task 87 required profile gender | Passed | DB remains nullable for legacy rows; email/social signup and profile save require male/female. Self, authorized team member, admin user, and tournament roster surfaces display gender. API 121 focused tests, Web 95 tests, both builds, and 6 desktop/mobile browser checks passed. | Existing null users must choose gender on their next profile save; public profiles remain gender-private. |
| 2026-07-15 | Task 94 required signup profile | Passed with final integration gate pending | Email/social signup requires trimmed visible name, 11-digit phone, real `YYYYMMDD` birth date, and male/female gender; image remains optional. Focused API 55/55, Web 28/28, MSW 14/14, onboarding barrier 14/14, signup 390/768/1440 live QA, overlength email/social 390/768 checks passed. | Repository-wide typecheck/full tests/build run once at the final integration gate. |
| 2026-07-15 | Browser root promotion | Passed | Existing Web/API returned `/home` 200, legacy browser `/v1/home` 404, and `/api/v1/health` 200. Web pages/assets/uploads use root paths while backend `/api/v1` remains canonical. | Deployment health contract must retain the negative `/v1/*` 404 check. |
| 2026-07-19 | Dynamic tournament campaign lifecycle | Passed | Existing dev Web/API/PostgreSQL lifecycle, public/admin/archive behavior, exact cleanup, hero/fact/story/highlight/prize/sponsor/FAQ/CTA polish, 375/768/1280 responsive evidence and clone-fidelity re-review passed. Final CTA is natural-flow and does not obscure prize rows or mobile navigation. | Production header-auth posture remains an infrastructure/security release gate, not a campaign UI gap. |
| 2026-08-04 | Todo 26 scenario doc reconciliation (04/05/11/17 + index) | Updated | `04-team-and-membership.md`, `05-team-match-flows.md`, `11-team-and-venue-hubs.md` described only the legacy `apps/api`/`apps/web` stack (team hub, `/team-matches/:id/result`+`check-in`+`evaluate`, `/teams/:id/hub`+`/venues/:id/hub`) with no v1-stack section at all — none of that legacy prose was found false for the stack it describes, but reading it as v1 coverage would have been wrong (v1 has a different `TeamsController`/`TeamMatchesController`, a Game-aggregate result model per Task 16, and no hub/venue domain at all). Added a `## v1 stack (Tasks 12-24)` section to each of the three files, verified directly against the live controllers (`apps/v1_api/src/teams/teams.controller.ts`, `apps/v1_api/src/team-matches/team-matches.controller.ts`) and `docs/api/domains/{team-schedules,games,tournament-operations,public-records}.md`, plus a `## Related` cross-link in `17-tournament-gender-wizard.md` to `E2E-AUTH-01`. Added the `## v1 Team & Tournament Operations Scenario Ledger` section naming all 7 v1 E2E IDs (`E2E-TEAM-01/02`, `E2E-TOUR-01/02`, `E2E-CORR-01`, `E2E-AUTH-01`, `E2E-PUBLIC-01`) with a pointer to `e2e/v1-tests/` and their owning scenario doc. | None of the 7 E2E IDs has Playwright coverage yet (grepped `e2e/v1-tests/*.spec.ts` for each literal ID, zero hits) — implementing them, and resolving the 18-screen-ID ledger (also confirmed absent from the plan file and `docs/`), remain follow-up work this doc-reconciliation pass does not itself close. |

### 2026-07-19 Admin rich-content image matrix

- Status: Passed
- Coverage: focused automation 71/71, full API 578/578, full Web 139/139, browser 14/14, live API/DB lifecycle 6/6
- Scenario: [16-admin-rich-content-images.md](./16-admin-rich-content-images.md)
- Browser evidence: output/playwright/visual-audit/rich-content-image-matrix-2026-07-19/report.json
- Finding fixed during QA: selecting multiple images inserted only one image; the editor now inserts the ordered image node array in one Tiptap transaction.

## Historical Run Summary

- 2026-04 priority QA remediation 실행 명령:
  - `pnpm --filter api test -- teams.service.spec.ts`
  - `pnpm --filter web exec tsc --noEmit`
  - `pnpm exec playwright test e2e/tests/team-owner-flow.spec.ts e2e/tests/team-manager-membership.spec.ts --config=e2e/playwright.config.ts --project='Desktop Chrome' --workers=1 --reporter=line` (레거시·삭제됨 — legacy-v0-final)
  - `pnpm --filter api test -- auth.service.spec.ts`
  - `pnpm --filter web test -- src/stores/__tests__/auth-store.test.ts`
  - `pnpm exec playwright test e2e/tests/match-join-flow.spec.ts e2e/tests/team-owner-flow.spec.ts --config=e2e/playwright.config.ts --project='Desktop Chrome' --workers=1 --reporter=line` (레거시·삭제됨 — legacy-v0-final)
  - `pnpm exec playwright test e2e/tests/auth-session-matrix.spec.ts e2e/tests/home.spec.ts e2e/tests/match-join-flow.spec.ts e2e/tests/team-owner-flow.spec.ts e2e/tests/chat-realtime.spec.ts --config=e2e/playwright.config.ts --project='Desktop Chrome'` (레거시·삭제됨 — legacy-v0-final)
  - `pnpm exec playwright test e2e/tests/auth-session-matrix.spec.ts e2e/tests/home.spec.ts --config=e2e/playwright.config.ts --project='Mobile Chrome'` (레거시·삭제됨 — legacy-v0-final)
  - `pnpm exec playwright test e2e/tests/match-join-flow.spec.ts --config=e2e/playwright.config.ts --project='Desktop Chrome' --workers=1 --reporter=line` (레거시·삭제됨 — legacy-v0-final)
  - `pnpm exec playwright test e2e/tests/match-join-flow.spec.ts --config=e2e/playwright.config.ts --project='Mobile Chrome' --workers=1 --reporter=line --grep 'Deep match flows'` (레거시·삭제됨 — legacy-v0-final)
  - `pnpm --filter api test -- notifications.service.spec.ts matches.service.spec.ts payments.service.spec.ts`
  - `pnpm --filter api test -- notifications.service.spec.ts`
  - `pnpm --filter web test`
  - `pnpm --filter web test -- src/lib/__tests__/notification-center.test.ts`
  - `pnpm --filter web test -- src/hooks/__tests__/use-realtime.test.tsx`
  - `pnpm exec playwright test e2e/tests/notification-center.spec.ts --config=e2e/playwright.config.ts --project='Desktop Chrome' -g 'payment-confirmed notification opens the payment detail route' --workers=1` (레거시·삭제됨 — legacy-v0-final)
  - `pnpm exec playwright test e2e/tests/notification-center.spec.ts --config=e2e/playwright.config.ts --project='Desktop Chrome' --workers=1` (레거시·삭제됨 — legacy-v0-final)
  - targeted browser smoke on `/settings/notifications` (stale API process와 web restart instability로 completion blocked)
- 결과:
  - runtime matrix: Docker dev stack (`make dev`), `localhost:3003`, `localhost:8111`, `docker compose exec postgres ...`
  - team service unit bundle: `491/491` passed
  - web typecheck: passed
  - team/membership Playwright bundle: `10 passed / 1 skipped`
  - `04-team-and-membership` strict scope: `TEAM-001-A~D`, `TEAM-002-A~C`, `TEAM-004-A`, `TEAM-005-A/B` passed
  - backend auth unit: `242/242` passed
  - `auth-store` unit: `6/6` passed
  - `match-join-flow + team-owner-flow` diagnostic rerun: `20/20` passed with `--workers=1`
  - priority desktop bundle: `48/48` passed
  - auth + home mobile bundle: `21/21` passed
  - match flow desktop full file: `13/13` passed
  - match flow mobile deep: `2/2` passed
  - notification center backend/unit bundle: `253/253` passed
  - notification preference backend unit bundle: `27 suites / 516 tests` passed
  - web unit bundle: `29 files / 270 tests` passed
  - `notification-center` unit: `5/5` passed
  - `use-realtime` unit: `8/8` passed
  - notification center payment deep-link rerun: `Desktop Chrome 1/1` passed
  - notification center full-file rerun: `Desktop Chrome 3/3` passed
  - `/settings/notifications` live protected-route browser smoke: stale API process의 `dev-login` `500` 이후 web restart에서 `@swc/helpers` 누락이 겹쳐 completion blocked
- 재분류:
  - 해결된 제품 문제: `/teams/new`가 실제 persistence contract에 없는 UI 필드를 전송하던 버그
  - 해결된 UX 계약 문제: `/my/teams`, `/teams/[id]`의 unsupported edit/delete false affordance
  - 해결된 환경 블로커: API `:8111` health, host Playwright module resolution, E2E DB setup/teardown topology
  - 해결된 스펙 품질 문제: broad selector, auth wall 판정, bottom-nav contract, chat room response shape, hidden duplicate DOM 대응
  - 해결된 제품 문제: `/matches/new` create payload가 DTO에 없는 UI 필드를 전송하던 버그
  - 남은 갭: `TEAM-003`, `TEAM-004-B`, `TEAM-005-C`, `TM-SMOKE-001`, mercenary flow automation, chat unread/realtime depth expansion, marketplace/lesson CRUD + commerce automation, payment/review/badge/admin Playwright coverage, `/settings/notifications` protected-route live smoke rerun after dev-login recovery, `make dev-local` 대응 DB runtime abstraction, multi-browser 확대

## 2026-08-19 — Team records and public profile integration

- Status: PASS, 2 routes x 3 viewports.
- Routes: team records and public user profile.
- Verified penalty-decided outcomes, the separate shootout scoreline, the
  removed corrected badges, tournament activity counts, and responsive
  overflow at 390 / 768 / 1440.
- All intercepted contract APIs returned 200. Console errors, page errors,
  and request failures were zero.
- Screenshots and the run manifest are under
  docs/screenshots/task-127-records-profile. The team-record captures predate
  the goal/card accordion that landed separately on `dev`, so treat them as
  evidence for the outcome and shootout rows only.

## How To Use

## 2026-09-03 — Android Play policy follow-up (items 2-6)

- Status: local implementation/validation PASS; Play Console and physical-device gates remain external.
- Covered: Data safety wording, withdrawal/final-deletion cleanup, minimal permissions, hardened WebView
  source contracts, target SDK/release gates, and the public account-deletion surface.
- Explicitly excluded: reviewer/test credentials and closed-testing cohort management.
- Canonical task: `.github/tasks/156-android-app-fcm-foundation.md`.
- Evidence: policy source gate PASS; backend 48/48, public-page 1/1, API/Web typechecks PASS; Android
  JVM/AAB build PASS; AAB 16 KB alignment PASS; headed public-route QA 3/3 with zero runtime errors.

1. `index.md`에서 현재 우선순위와 열린 논점을 확인한다.
2. 해당 기능 문서로 이동해 체크박스를 직접 갱신한다.
3. 이슈가 생기면 개별 문서에도 적고, 최종 판단/논의는 `Discussion`에 요약한다.
4. Playwright 구현이 시작되면 시나리오 ID를 테스트 파일명 또는 테스트 제목에 그대로 반영한다.

## 세션 3 — 라우팅·SEO·알림·위치·QA (2026-07-15)

### 작업 완료

| 항목 | 상태 | 커밋 |
|------|------|------|
| nginx: /v1/* → 404, /* → v1_web 루트 라우팅 | ✅ Done | `70bf2431` |
| nginx: /api/v1/auth/* 10r/m, /api/* 60r/m rate limit | ✅ Done | `70bf2431` |
| next.config.ts: basePath · /v1/:path* alias 제거 | ✅ Done | `70bf2431` |
| Dockerfile.v1-web: NEXT_PUBLIC_BASE_PATH 제거 | ✅ Done | `70bf2431` |
| docker-compose.prod.yml: BASE_PATH 제거, API_URL=/api/v1, healthcheck /landing | ✅ Done | `70bf2431` |
| SEO: robots.ts, sitemap.ts, manifest.ts, seo.ts (+tests) | ✅ Done | `70bf2431` |
| layout.tsx: canonical/OG metadata, manifest link | ✅ Done | `70bf2431` |
| notification-route.ts: same-origin guard + /v1/* migration helper | ✅ Done | `70bf2431` |
| community-api-clients.tsx: normalizeNotificationHref → safeNotificationHref | ✅ Done | `70bf2431` |
| home-client.tsx: 자동 geolocation useEffect 제거 | ✅ Done | `70bf2431` |
| app-route.ts: /v1 핸들링 제거, 루트 정규화만 유지 | ✅ Done | `70bf2431` |
| docs/security/v1-deploy-security-hardening.md: 라우팅 변경 §8 추가 | ✅ Done | `70bf2431` |
| 25 unit tests pass (app-route, notification-route, seo) | ✅ Done | `70bf2431` |

### 미검증 (CI 담당 또는 다음 세션)

| 항목 | 이유 |
|------|------|
| Visual QA 390/768/1440 viewport | 서버 부하로 Playwright 미실시 |
| /v1/home live 404 확인 | prod 배포 후 확인 필요 |
| Kakao OAuth /callback/kakao 경로 동작 | 실 OAuth 앱 redirect_uri 수정 필요 (운영자) |
| notification href DB migration | 기존 DB의 /v1/* route는 runtime migrateV1NotificationHref로 자동 처리됨 |
| 세션 1 (backend security) · 세션 2 (campaign/tournament) 커밋 | 아직 미커밋 working tree 상태 |

## Android Play readiness — 2026-09-19

Task 156 continuation: [scenario](./android-play-readiness.md). Organization D-U-N-S pending.
Implementation and isolated API/browser evidence tracked in Task 156; production and Play/device gates remain separate.

### 2026-09-21 — Task 172 친선 팀매치 공동 경기 기록

- 대상: [팀매치 시나리오](./05-team-match-flows.md#v1-공동-경기-기록--task-172) TM-SHARED-01..12.
- 구현/검증 상태: [Task 172](../../.github/tasks/172-team-match-shared-record.md)의 Progress Snapshot과 PR 갤러리가 현재 결과의 정본.
- 양 팀 일반 선수 / 비참가자, 실제 API·격리 PostgreSQL, headed Chromium 390/768/1440 흐름 검증.

- Task 172 [공동 경기 기록 화면별 플로우·42개 스크린샷](team-match-shared-record-gallery.md) — 390/768/1440, 실제 API·양 팀 일반 참가자 검증.

## Task 149 condition parity — 2026-09-21

- Admin platform recruitment now uses the ordinary team-match image, level, format, style, uniform, gender, cost, place, schedule, and optional deadline contract.
- Focused API tests `6/6`, Web tests `13/13`, API/Web typecheck, and headed Chrome condition-parity E2E `4/4` passed.
- Canonical evidence: `docs/screenshots/task149-admin-team-match-condition-parity/` (`desktop`/`tablet`/`mobile` × empty form/filled form/detail) and `report.json`.
- Platform provenance is now persisted independently of team assignment; public list/detail keep the `플랫폼 주관` badge while showing assigned home/away teams. Headed Chrome provenance E2E passed 2/2 and added desktop/tablet/mobile public-list screenshots to the canonical Task 149 evidence directory.
### 2026-09-21 Task 149 일반/관리자 팀매치 parity 보완

- [TM-149-P](05-team-match-flows.md#tm-149-p-일반관리자-모집-조건-parity): 6/6 viewport/persona journeys PASS; actual API/DB create, elapsed deadline intake vs confirmation, Game/schedules and DB CHECK verified.
- Before/after screenshot + reports: [Task 149](../../.github/tasks/149-admin-assigned-team-match.md#follow-up-verification-evidence).
- New migration fixes the hostless platform recruitment 500 reproduced on a fresh migrated DB. Existing ordinary-friendly host/metadata constraints remain enforced.

## Task 173 — 팀매치 공동 기록 서브매치 (PR #1249)

- PR #1243의 양 팀 라인업 참가자 공동 기록에 선택적인 서브매치를 추가한다.
- 최상단 점수와 공식 결과는 모든 서브매치 득점의 합이며 팀매치 한 경기로 한 번만 집계한다.
- [시나리오](05-team-match-flows.md#v1-공동-경기-기록-서브매치--task-173) · [선수 사진·이름 변경 포함 30장 갤러리](team-match-shared-submatches-gallery.md)

## 2026-09-30 — 팀매치 종료 확인 표시·자책골 귀속 보완

- 친선 팀매치가 지정 종료 시각을 지났지만 양 팀 확인 전이면 목록과 상세에 `종료 확인 중`을 표시한다.
- 이 표시는 자동 완료나 편집 잠금이 아니며, 점수·공동 기록 수정과 기존 종료 확인 동작을 유지한다.
- 자책골은 선수 또는 익명 팀으로 자책한 쪽을 고르고 상대 팀 점수에 귀속한다.
- 정본: [Task 172](../../.github/tasks/172-team-match-shared-record.md), [팀매치 시나리오](./05-team-match-flows.md), [경기 기록 시나리오](./19-game-operations-result-correction.md).


### 2026-10-01 — Task 181 매치 보류 후속 조치

개인·팀매치 보류와 주최자 후속 조치. [Task 181](../../.github/tasks/181-match-on-hold-lifecycle.md)에서 배포 및 검증 진행 상태를 관리한다.

## 2026-10-13 — 팀매치 마감·취소 비노출·어드민 상태 수정

[Task 181](../../.github/tasks/181-match-on-hold-lifecycle.md#2026-10-13-team-match-policy-override-active-follow-up) / [팀매치 시나리오](./05-team-match-flows.md#task-181--미매칭-마감취소-비노출어드민-상태-변경-2026-10-13-개정): 보류를 마감으로 통일, 취소는 사용자 목록·내 매치·상세·연결 일정에서 숨기고 어드민 이력 유지, 어드민 모집 재개 시 지난 마감일 해제 및 캐시 갱신. 구현은 별도 최신 dev 기반 작업트리에 있으며 운영 데이터 변경 없음. 관련 API 단위 168/168, Web 135/135 통과. 최종 타입/범위 점검 진행 중. 신규 HTTP/DB 회귀는 PostgreSQL 미가동으로 미실행; Alpha after QA 및 배포 미완료. 브라우저 커넥터는 kernel reset 오류로 시작 실패. 테스트 통과를 배포·실사용 QA 완료로 계산하지 않는다.

- 최종 로컬 검증: 관련 API 297/297, Web 225/225; 양 앱 lint(타입+표면/패턴) 통과, diff --check 통과. 참석명단·기록 직접 URL의 사용자 비노출과 활성 관리자 기록 유지도 반영. 실제 DB/Alpha 배포/실화면 390·768·1440 검증은 여전히 미완료이며 운영 데이터는 변경하지 않았다.
- [어드민 리그 기본 정보 수정](admin-league-basic-edit.md): Task 20261075, 로컬 190개 테스트·타입·표면/패턴 PASS. Alpha 390/768/1440 및 실제 로그인 흐름 대기.

## 2026-10-14 — 리그 경기 일정 전체/내 팀 필터

- [전체/내 팀 필터 시나리오](league-schedule-team-filter.md): Task 20261081, 별도 최신 dev 기반 `feat/league-schedule-filter` 브랜치. active 소속 팀 전체·복수 팀·live/종료/시간 미정·로그인 redirect·URL 복귀·페이지/팀 오류 처리. 로컬 관련 테스트 125개·타입·패턴 PASS (패턴 검사는 Git Bash 실행). alpha 미배포, 브라우저 커넥터 초기화 오류로 390/768/1440 before/after·console/network·실제 로그인 흐름 미검증.

## 2026-10-14 — 리그·대회 장소와 필드 연결

- [경기장 등록·선택 시나리오](competition-place-field-registry.md): Task 20261082, 같은 dev 기반 작업 브랜치. 후속 “싹 다 해줘” 승인으로 기존 미배정 경기 연결, 새 경기·장소 수정 자동 필드 등록·배정, 공개 이름 단일 표시까지 확장. 역사적 장소/좌표와 기존 배정 보존. 로컬 unit PASS. DB migration/round-trip과 alpha 실화면 390/768/1440 QA 대기; 운영 DB·main 변경 없음.
- [리그 상세 진입 통일](./league-detail-routes.md): 14/14 코드 정리, dev/alpha 검증 진행 — Task 20261080 후속.

- 2026-10-16: [참가팀 상세 우측 안내와 참가 카드](./tournament-participant-sidebar.md) — 로컬 검증 완료, Alpha 배포/실제 로그인 검증 대기.

- [League registered time choices](league-schedule-time-picker.md): local API/Web checks; alpha 0/10 flows and 0/3 viewports pending deployment.

2026-11-16 후속: 사용자 승인으로 동등성 감사40항목 전체를 수정·확장했다. 새20팀 자동 본선/70경기/전체1~20위·종료 실제DB 및 운영 UI125건 검증. 기존 Alpha70경기는 그대로다. 당시 브라우저 host 차단은 사용자 승인 headed Playwright로 해소했고 최종39/39 증거는 위 최신 UI 후속과 현행 시나리오를 참조한다. [수정 cursor](./competition-stage-composition.md#2026-11-16-동등성-전체-수정--최신-cursor).

## 2026-11-26 단계별 목업 기본 형식
- 사용자 선택: 목업 형식에 ‘단계별 대회’를 추가하고 기본 구성으로 만든 뒤 세부 설정은 나중에 진행해요.
- 대상: `/admin/tournaments` 목업 패널 → `staged` 생성 → `/admin/tournaments/:id/bracket` → 단계·진출팀 관리/구성 수정, 시간·구장 배정.
- 구현/검증 기록: [.github/tasks/20261130-competition-stage-composition.md](../../.github/tasks/20261130-competition-stage-composition.md)의 2026-11-26 후속 절. Alpha after/실제 DB 미검증이며 기존 증거를 재사용하지 않아요.

- 2026-11-27: [iOS 홈 위젯 PR-A](ios-widget-base.md) — Alpha unsigned 앱+확장 컴파일, 단위 8/8, 고정 샘플 7/7. 실제 alpha API·위젯 호스트 검증 대기.

- 2026-11-27: [iOS 잠금화면 PR-B 및 로고 후속](ios-widget-lock-screen.md) — Alpha 앱+확장 unsigned, 13/13 단위 PASS. 고정 샘플 7/7, 실제 alpha/WidgetKit 호스트 검증 대기.

- 2026-11-27: [iOS Live Activity PR-C](ios-live-activity.md) — PR-B 위 stacked 변경. 17/17 단위·실제 ActivityKit 합성 데이터 UI 검증, 실제 alpha API는 별도 대기.

- 2026-11-27: [iOS Live Activity 푸시 앱 연동 PR-D](ios-live-activity-push.md) — 서버 별도 PR 초안 계약, 토큰 갱신·폐기 및 endedAt 고정 기한. Alpha 관련24개 단위/앱+확장 컴파일·Production unsigned PASS. 실제 alpha/APNs 검증 대기.

## 대회 대진표 엑셀 검증

대회 관리자는 일반 대회의 빈 대진에 준결승 두 경기와 승자 연결 결승을 만들고, 다시 내려받아 시간·구장을 변경한다. 단계형 대회에서는 두 조의 2위를 비교해 결선 자리에 배정하고, 동일 순위·해결되지 않은 동률·오래된 양식의 결과를 확인한다. 작업 범위와 검증 상태는 [대진표 엑셀 작업 문서](../../.github/tasks/20261145-bracket-excel.md)에 기록한다.
