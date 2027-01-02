## 6강 결승 직행 방식 (2026-10-28)

## 대진 상단 초기화 (2026-11-27)

대회 어드민 `/admin/tournaments/:id/bracket`의 그림·목록 상단 독립 버튼으로 초기화한다. `league`, `knockout`, `group_knockout`, `league_knockouts`와 단계형 대회를 지원한다. 별도 정규 리그 surface는 대상이 아니다.

| Method | Path | 계약 |
|---|---|---|
| GET | `/api/v1/admin/tournaments/:id/bracket/reset-preview` | `{ snapshot, fixtureCount, groupCount, canReset, blockedReason, stageBased, preservesPreliminaryGroups }` |
| POST | `/api/v1/admin/tournaments/:id/bracket/reset` | 입력 `{ expectedSnapshot: SHA256 hex 64자, confirmed: true, confirmationText: "초기화한다" }`, 응답 `{ deletedFixtureCount }` |

- 확인창에 `초기화한다`를 공백까지 정확히 입력해야 실행 버튼이 활성화된다. 취소/닫기 뒤 재진입하면 입력은 비운다. 서버 DTO와 service 모두 같은 문구를 검증하며 누락·다른 문구·문자열 boolean은 400이다. 구버전 클라이언트의 문구 없는 요청도 거절한다.
- 복수 결선 설정창의 기존 `POST /admin/tournaments/:id/bracket/multi-finals/reset`도 `{ expectedRevision, confirmationText: "초기화한다" }`를 요구한다. 같은 직접 입력 모달과 서버 검증을 적용해 설정창으로 우회할 수 없다. `tournament.multi_finals.reset`은 기존 config 필드를 유지하면서 `beforeJson.bracketState`에 공통 전체 상태와 대회 정보를 저장하고, 결과에 처리자·확인 문구·보관 경기 ID를 남긴다. 상단 초기화와 같은 상태 캡처 함수를 사용하며 모두 같은 tx에서 기록한다.
- 공통 감사 상태는 원본 TeamMatch(홈/원정 자리 연결 포함)와 Game/공개 정책, 초기화가 함께 취소하는 예정 팀 일정 및 게스트 모집 원본도 보존한다. 결과에는 취소 일정 ID도 남긴다. 실제 PostgreSQL 검증은 초기화 후 일정 CANCELLED·모집 CLOSED·공개 정책 STATUS_ONLY/lineupAt 해제와 해당 이전 값의 감사 보존을 함께 확인한다.
- 성공 감사는 기존 `tournament.bracket.reset` 로그에 처리자(admin FK 또는 총괄 actor/배정 권한), DB 처리 시각, 대상 대회, 확인 문구, 초기화 전 tournament/config·fixtures/Game 상태·groups·slots·groupTeams·edges·조별/통합 standings·byes 전체와 처리 결과·보관 경기/삭제 그룹/해제 slot·edge ID를 남긴다. 기존 경기별 보관/일정 취소 로그도 유지한다. 감사 저장과 초기화는 같은 트랜잭션이므로 최종 감사 실패도 전체 rollback한다. 입력 취소/DTO 거절을 초기화 성공으로 기록하지 않는다.

- 기존 success/error envelope 적용. UUID path 및 DTO whitelist/forbidNonWhitelisted 적용. offset/시각 입력은 없으며 잘못된 hash·확인 누락/false·추가 필드는 400. 비인증 401, support 쓰기·철회/만료/타 대회 총괄은 403. 조회는 기존 대회 관리 읽기 권한. 없는/삭제된 대회·다른 surface는 404 `TOURNAMENT_NOT_FOUND`.
- preview는 RepeatableRead로 조회하며 쓰기하지 않는다. 대회/설정 revision·활성 경기/일정/버전·조·자리/팀 선택·진출 연결을 hash로 묶는다. POST는 대회 advisory/행 → Game → TeamMatch 순서로 잠그고 snapshot과 권한·상태를 다시 검증한다. 확인 이후 변경은 409 `BRACKET_RESET_STALE`. 이전 hash 재시도는 멱등 성공으로 가장하지 않고 현재 보호/stale 오류를 반환한다.
- 진행/이벤트/어떤 상태의 결과 revision/시작된 피리어드가 있거나 정본 Game이 없으면 409 `BRACKET_RESET_BLOCKED`. 종료·취소·보관 대회와 초기화할 내용이 없는 대진도 같은 코드로 사유를 제공한다. 출전 명단만 있는 예정 경기는 기존 삭제 계약대로 처리한다.
- 경기는 canonical soft-delete 경로로 보관한다. Game/감사는 삭제하지 않고 Game은 CANCELLED, TeamMatch는 archived/deletedAt, 노출은 STATUS_ONLY로 바꾸며 관련 팀 일정을 취소한다. 하위/후속 경기를 먼저 처리하고 자리·진출 연결·순위·공개/예약 공개·6강 런타임 상태를 함께 정리한다. 실패 시 전체 tx rollback.
- 참가 신청·대회/경기 규칙·저장된 생성 초안·등록 시간/구장은 보존한다. 리그/조별리그+토너먼트는 예선 조와 팀 선택을 보존하고 결선 그룹/선택을 정리한다. 단독 토너먼트와 아직 설정되지 않은 복수 결선은 생성 그룹도 비운다. 설정된 복수 결선은 기존 reset InTx를 재사용해 예선 설정·팀 선택·결선 규칙을 보존한다. 단계형은 단계 정의·period/autoAdvance 설정을 보존하고 생성 그룹/자리 및 assignments/removedFixtures/sixTeamSelections를 비워 재생성 가능하게 한다. 관련 revision을 증가시킨다.
- `tournament.bracket.reset` 감사에 수행자·이전 snapshot·형식·보관 경기 ID·공개 해제·설정 보존을 남긴다. 기존 개별 삭제·복수 결선 감사도 유지한다.
- UI는 매 클릭 최신 preview를 읽고 실제 경기 수와 보존/삭제 범위·되돌릴 수 없음을 기존 danger 확인 모달로 안내한다. 취소는 POST 없음, 다른 mutation/진행 중 중복 실행 차단. 저장 후 조회 실패는 ‘초기화됐지만 최신 화면 조회 실패’로 분리하며 성공 toast로 숨기지 않는다.
- 공유 MSW에는 정본 게임·일정·tx가 없으므로 두 endpoint를 503 `BRACKET_RESET_REQUIRES_REAL_API`로 명시한다. 버튼 HTTP 회귀는 별도의 stateful handler로 저장·재조회/실패 보존을 확인한다.

## 생성·접수 상태 보호 (2026-11-18)

- 신청 제출은 대회 행 잠금 후 신청을 다시 읽고 `draft`만 처리한다. 실제 쓰기는 `status=draft`와 현재 `updatedAt`을 함께 검증한다. 중복 제출·제출 전 취소 경합은 `409 REGISTRATION_NOT_DRAFT`이며 결제 upsert·약관 기록·알림을 다시 수행하지 않는다. 일반 대회·단계형 대회·정규 리그의 공유 신청 경로에 적용한다.
- 관리자 `PATCH /api/v1/admin/registrations/:registrationId/confirm`의 새 확정/대기 처리는 잠금 이후 대회가 `completed`/`cancelled`이거나 삭제된 경우 `409 TOURNAMENT_REGISTRATION_CLOSED`다. 이미 목표 상태인 요청의 읽기 전용 `alreadyProcessed` 응답은 유지한다. 환불·취소·기존 명단 관리는 이 새 참가 차단과 별개다.
- 관리자 대회 상태를 `open`으로 바꿀 때 마감이 현재 시각보다 과거면 `409 REGISTRATION_DEADLINE_PASSED`다. 최초 접수·재개·동일 상태 재요청에 적용하며, 마감 null은 허용한다. 마감 일시를 바꾸고 다시 요청해야 한다.
- `/admin/tournaments/new?draftId=<id>` 형태의 옛 주소는 폼을 그리거나 새 POST 를 보내지 않고 그 대회의 개요(`/admin/tournaments/<id>/overview`)로 이동한다. DB 필드·DTO·응답 shape 변경은 없다.


- 대회 create/update DTO의 `sixTeamMode?: boolean`: true는 정원6 + format=knockout만 허용. 기존 대회 기본 false.
  생성된 6강 대진이 있으면 정원/형식/방식 변경은 `409 SIX_TEAM_SETTINGS_LOCKED`.
- 기존 template capabilities에 `sixTeamEligible` 추가. 정원6 토너먼트에서만 true.
- template preview/apply 입력: `{ schemaVersion:2, kind:'knockout', size:6, participantCount:6, sixTeamMode:true, thirdPlace:false, registrationIds:[6개] }`.
  apply는 기존 `previewHash`/`requestId` 필수. 확정 참가팀이 정확히6팀이며 중복 없는6자리 배정 필요.
  일반 v2 rollout flag와 별개로 위 조건이 게이트다. 일반6팀 템플릿과 결과 비교형6강은 별도 선택이다.
- 생성: 6강3/준결승1/결승1, 정확히5개 TeamMatch/Game. V1Tournament.sixTeamBracket에 경기 식별자/진출 선택/직행 출처/기준 버전 저장.
- `GET /admin/tournaments/:id/bracket/six-team`: active admin, state/results/teams/candidates/automaticBye/directFinalOrder/version 조회.
- 결승 직행 비교 순서(2026-11-11, MD-QA #186): `PATCH /admin/tournaments/:id` 의 `sixTeamDirectFinalOrder: string[] | null` — `goals_for`·`goal_difference`·`fewest_goals_against` 를 한 번씩(운영자 선택은 언제나 마지막이라 배열에 없다). 생략 = 유지, `null` = 기본(다득점 → 득실차 → 최소 실점, `null` 로 저장). 6강 방식이 아니면 `400 SIX_TEAM_ORDER_INVALID`, 6강 첫 세 경기 중 하나라도 공식 결과가 있으면 `409 SIX_TEAM_ORDER_LOCKED`(같은 순서 재전송은 허용). 관리자 상세는 `sixTeamDirectFinalOrder`(항상 3칸)·`sixTeamDirectFinalOrderBlockedReason`, 공개 상세는 6강 방식일 때 `sixTeamDirectFinalOrder`(아니면 `null`). 감사 `tournament.update` before/after 에 `sixTeamDirectFinalOrder`.
- 출전정지 규정(2026-12-25): `PATCH /admin/tournaments/:id` 의 `yellowAccumulationLimit`·`redCardSuspensionMatches`(1~20 정수, `null` = 끄기, 생략 = 유지)는 대회 중에도 바꿀 수 있다. 값이 실제로 바뀌면 같은 트랜잭션에서 시작 전 경기가 있는 팀마다 `COMPETITION_ROSTER_RESYNC` 이벤트를 남기고, 워커가 그 경기들의 명단을 새 규정으로 다시 계산한다. 이미 시작한 경기의 명단과 치른 경기의 카드 기록은 그대로다.
- `PUT /admin/tournaments/:id/bracket/six-team`: mutation admin(owner/ops), `{version,reason,manual,bye?,swapSemi?,swapFinal?,winners:{[fixtureId]:registrationId}}`.
  사유 필수. winners는 각 경기 참가팀 내 선택, bye는6강 진출팀3팀 내 선택. 외부팀/중복/구버전 거절.
  `manual:false`는 직행 성적 자동 선정, winners override는 그대로 유지(각 경기 선택에서 공식 결과 따르기로 해제).
- 공식 결과3건의 승리팀 기준 다득점→득실차→최소실점. PK 점수 제외, 공식 점수에 포함된 연장 득점 포함.
  완전 동률/비교 가능한 공식 점수 미비는 자동 대기. 운영자가 수동 진출/직행 지정 가능.
- 수동 결과는 실제 점수/개인전적을 위조하지 않음. 사유/처리자/이전·이후값은 감사 action `tournament.six_team.decide`.
  수동 선정 후 근거 결과 정정은 needsReview=true. 자동 재계산이 수동 선택을 덮어쓰지 않음.
- 부분 배정 없음: 같은 tx에서 Details/TeamMatch/GameSide/명단무효화/일정 동기화.
  후속 시작 상태는 `409 NEXT_FIXTURE_CONFLICT`; 구버전 `409 SIX_TEAM_STALE`; 경합 `409 SIX_TEAM_BUSY`; 후보 오류422.
- 공개 detail의 `sixTeamMode`는 방식 설명용. `sixTeamBracket`는 대진 공개 이후만 `{rounds,bye,manual,swapSemi,swapFinal,winners,needsReview}`.
  공개 응답에 사유/처리자/원시 비교점수 없음. 비교표는 기존 공개 fixtures.result만 사용, 숨긴 점수 재노출 금지.
- Mock: MSW capabilities 기본 sixTeamEligible=false, 공개표 테스트 inline fixture 및 실제 DB 통합 fixture로 별도6강 계약 검증.
- schema migration 20261028000000_six_team_bracket / 20261028000001_six_team_mode 필요.

# V1 Tournaments API

## Scoped director management

- 수상 추천용 `GET /admin/tournaments/:tournamentId/player-records`도 활성 관리자 또는 해당 대회 디렉터만 조회한다. 타 대회는 `403 PERMISSION_DENIED`이며 기록 집계 전에 거부한다. 공개 랭킹의 동의 필터를 대신 사용하지 않는다.

Task 20261122: `/tournament-management`는 디렉터 전용 담당 대회 목록이고 `/tournament-management/tournaments/:id/{section}`은 기존 관리자 상세의 10개 섹션을 재사용한다. 공개 대회 탐색 목록은 유지한다.

- 기존 `/admin/tournaments` 목록은 플랫폼 관리자의 경우 기존 범위, 일반 스태프의 경우 활성 디렉터 배정 대회로 제한한다. 상태별 합계에도 같은 범위를 적용한다. 배정이 전혀 없는 일반 계정은 `403 PERMISSION_DENIED`다.
- 대회 상세·설정·공개 설정·상태/대진 공개·신청/입금확인/취소·명단/자격심사/CSV·대진/자리/편성·공지·협찬·캠페인·후기/시상/통계는 해당 대회의 활성 디렉터가 기존 관리자 API로 수행할 수 있다. DTO·응답·pagination·상태 전이·멱등성·경기 시작 후 변경 보호는 유지한다.
- 배정은 사용자 계정 활성, 대회 미삭제, regular_tournament 또는 호환 null kind, 시작 시각 도달, 미해제, 미만료를 모두 요구한다. 일반 현장/조회 스태프는 관리 권한을 얻지 않는다. 플랫폼 support는 읽기 전용을 유지한다(별도의 디렉터 배정이 있으면 그 대회의 배정 권한을 사용한다).
- 신청·선수·경기·조·조편성·자리·공지 ID만 받는 액션은 DB에서 실제 소속 대회를 확인한다. 잘못된 대회 및 타 대회 하위 ID 접근은 `403 PERMISSION_DENIED`다.
- 디렉터를 플랫폼 관리자처럼 가장하지 않는다. 변경은 `V1OperationAudit`에 실제 `actorUserId`, `tournamentId`, `_authorization`의 역할/배정 ID/배정 버전을 기록하고 상태 이력은 user actor로 남긴다. 대진 생성 재시도·결선 배정·선출 심사는 관리자와 디렉터 양쪽 감사 이력을 조회한다. 관리자 FK가 없는 입금 확인은 기존 nullable 관리자 FK와 실제 사용자 운영 감사 기록을 함께 사용한다. 스키마/마이그레이션 변경은 없다.
- 대회 생성, mock seed, 공통 경기 설정의 외부 변경, 플랫폼 전역 팝업/회원/리그 관리 권한은 추가하지 않는다. 공통 불변 경기 설정의 조회는 디렉터도 가능하며 대회 편집의 내부 경로에서 필요한 새 불변 버전을 생성할 수 있다.
- **2026-11-04 변경: 배정된 대회의 활성 디렉터는 결과 공식 확정·무효화와 빠른 결과 입력까지 허용한다. `DIRECTOR_OFFICIALIZE`는 리그 디렉터에만 적용하며 리그 거부 감사는 유지한다.** 디렉터 추가/해제의 기존 플랫폼 권한 경계, takeover 및 경기별 커맨드 검증도 유지한다.
- 웹은 `마이페이지 → 담당 대회 → 대회 관리`로 진입한다. 운영 보드/스태프 링크와 관리 복귀는 같은 대회를 유지한다. 권한 조회 실패는 재시도, 배정 없음은 접근 거부를 보여준다. UI 숨김에 의존하지 않고 API가 최종 권한을 판정한다.

## 유연한 대진 v2 (2026-10-27)

모든 경로의 prefix는 `/api/v1/admin/tournaments/:tournamentId/bracket/template`이다. V1AuthGuard와 mutation admin(owner/ops)을 요구하며 support와 비관리자는 거절한다.

| Method / suffix | 계약 |
|---|---|
| GET `/capabilities` | `{ flexibleEnabled, schemaVersion: 2 }`. Web은 서버 활성화 상태에 따라 단계별 설정 또는 기존 템플릿을 연다. 조회 실패는 오류와 재시도를 표시한다. |
| POST `/preview` | 정규화된 입력으로 groups/slots/fixtures/edges/byeSlots/warnings/counts와 `previewHash`, `confirmedTeamCount`를 반환한다. 저장하지 않는다. |
| GET `/draft` | `{ input, revision }`. 초안이 없으면 input=null, revision=0. |
| PUT `/draft` | 설정과 `expectedRevision`으로 유효한 초안을 저장한다. revision 불일치는 409 `BRACKET_DRAFT_STALE`. |
| POST (suffix 없음) | 설정 + `previewHash` + `requestId` + 선택 `replaceExisting`, `acknowledgeRematches`. 실제 생성은 하나의 대회 잠금/트랜잭션 안에서 수행한다. |
| GET `/requests/:requestId` | `{ completed, result }`. 감사 로그에 커밋된 생성 결과가 있으면 completed=true. false는 진행 중/미완료를 구분하지 않으며 동일 키로 재시도할 수 있다. |

설정은 `schemaVersion: 2`, `kind: knockout | group_knockout`, `participantCount`, `drawSeed`(uint32), `seedPolicy: random | seeded`, 선택 `registrationIds`, `thirdPlace`를 받는다. 단독은 `size`와 participantCount가 동일한 2~64 정수다(2팀은 결승 1경기, 3팀은 한 팀이 부전승으로 결승에 올라간다). 조별은 `groups: [{ name, capacity, advanceCount, legs?: 1 | 2 }]`로 각 조의 회전 수를 따로 정한다. 조별 `legs`가 우선하며, 생략하면 기존 최상위 `legs`를 사용하고 둘 다 없으면 1회전이다. v1·리그 계약의 최상위 `legs` 필수 조건은 유지한다. 초안·미리보기·생성·240경기 상한 계산 모두 동일한 조별 회전 수를 사용한다. 조는 2~16개, capacity 2~8, advanceCount 1~capacity−1이며 합계는 참가 수(4~64 정수)와 같아야 한다. 홀수 조도 실제 팀 간 경기만 생성하며 별도 휴식 경기는 만들지 않는다. 결선은 2팀 이상이며 홀수도 가능하고 3·4위전은 4팀 이상에서만 허용한다. 조별+결선 실제 경기는 합계 240개 이하다.

배정 배열은 단독에서는 position(시드 번호) 순서, 조별에서는 조 배열과 조 안 자리 순서다. 제공 시 모든 자리에 서로 다른 confirmed 등록을 넣어야 한다. 생략하면 빈 골격을 생성한다. 조별 결선은 높은 조별 순위를 우선하여 부전승을 주며 동일 순위는 drawSeed로 추첨한다. 같은 조 분리는 128회 이내 결정적 탐색으로 개선하고, 첫 경기 재대결 가능성은 warnings로 알려 확인 후 생성한다.

부전승에는 가짜 경기를 만들지 않는다. 조별 진출 슬롯은 `GROUP_RANK + sourceGroupId + position`을 유지하며 부전승일 때 `byeSortOrder`도 저장한다. 첫 라운드 phase는 2의 거듭제곱 크기(round64/round32/round16/quarter/semi/final), 불완전 첫 라운드 이름은 `N팀 첫 라운드`다. 예: 10팀은 round16의 실제 2경기+부전승 6자리에서 8강으로 연결된다. 기존 v1 4/8/12/16팀과 특수 20팀, 정규 리그 계약은 유지한다.

previewHash는 입력과 대회 규칙 pin·조·슬롯·경기 상태·등록 상태·진출 연결을 묶는다. 적용 직전 재검증하며 변경 시 409 `BRACKET_PREVIEW_STALE`, 누락 시 `BRACKET_PREVIEW_REQUIRED`다. 같은 requestId와 입력은 기존 결과를 돌려주며 입력이 다르면 `BRACKET_REQUEST_CONFLICT`다. 감사 로그와 생성이 같은 트랜잭션에 커밋되므로 부분 생성과 중복 생성이 없다. 기존 `BRACKET_NOT_EMPTY`/`BRACKET_LOCKED` 교체 보호를 유지한다.

수동 조의 advanceCount=null은 자동 2팀으로 추측하지 않는다. 조별 공식 결과가 완료된 경우 실제 결선에 배정된 해당 조 팀을 qualification에 반환하여 공개 진출 강조에 사용한다. 미완료 조는 강조하지 않는다. 신규 순위 출처가 있는 결선은 실제 순위 또는 동률 후보와 일치해야 배정된다.

출시 순서는 migration → API/Web → 테스트 대회 활성화 → alpha 확인 → 전체 활성화다. `V1_FLEXIBLE_BRACKETS_ENABLED=true`는 전체 활성화, `V1_FLEXIBLE_BRACKET_TOURNAMENT_IDS`는 쉼표로 구분한 허용 대회 ID다. 둘 다 미설정이면 비활성이다. 비활성 시 v2 preview/save/apply는 `BRACKET_V2_DISABLED`이며 기존 v2 조회·경기 운영은 유지한다. Web 빌드 플래그는 필요 없다. 모델 변경은 V1Tournament.bracketDraft/bracketDraftRevision, V1TournamentGroupPhase의 round64/round32 추가이며 기존 데이터 재생성은 없다.

Tournament PATCH composes format, lineup configuration pin, untouched-fixture repointing and
ordinary metadata/audit writes in one transaction. Format/lineup edits acquire the same structural
advisory lock as group/fixture writers before changing either setting. If a concurrent group writer
wins and the format is rejected with `409 TOURNAMENT_FORMAT_LOCKED`, the prior config pin and
tournament version remain unchanged; no config-change audit is committed.

League compatibility (2026-10-19): public `status=draft` with `kind=league` or `kind=all` selects league storage statuses `draft | open | closed`, all displayed as **모집완료**. This matches `GET /league-matches?state=draft` and existing list redirects. Regular tournament drafts remain hidden.

## 부전승 홈·어웨이 (2026-10-27 확장)

- `PUT /api/v1/admin/tournament-slots/:slotId/bye-side`: `{ side: 'HOME' | 'AWAY', expectedSide: 'HOME' | 'AWAY' }`.
- 다른 경기로 옮길 때는 `PUT /api/v1/admin/tournament-slots/:slotId/bye-position`에 `sourceFixtureId`, `expectedSide`, `targetFixtureId`, `side`, `expectedOrigin`을 보낸다. 목적지의 기존 슬롯 ID, 승자 원천 경기 ID, 직접 배정한 팀의 참가 ID 또는 빈 자리의 목적지 경기 ID를 검증한다. 수동 부전승 저장 API는 `targetFixtureId`와 `targetSide`를 함께 받아 직행 경기를 연결한다.
  V1AuthGuard + mutation admin(owner/ops), support/비관리자 403. `side`는 원하는 최종 자리이며 같은 요청을 재전송해도 다시 뒤집지 않는다.
- 부전승 슬롯과 바로 이전 라운드 WINNER 연결 하나를 가진 경기에서 허용한다. GROUP_RANK 부전승도 포함한다. 다른 경기로 이동하거나 상대를 바꾸지 않는다.
  슬롯 FK, 실제 경기/게임의 홈·어웨이 팀, 승자 edge의 targetSide, 부전승 sortOrder를 대회 잠금+게임 행 잠금 안의 단일 트랜잭션으로 교환한다.
  이후 4강 진출 edge 및 원천 12강 경기 ID는 유지한다. 12강 결과가 이미 있어도 8강과 이후 경기가 시작 전이면 이동할 수 있다.
  홈·어웨이를 교환해도 양 팀의 같은 경기 일정은 활성 상태와 기존 시각을 유지한다. 팀 교체 시에는 경기에서 빠진 팀의 일정만 취소한다.
- 응답 data: `{ affectedTeamMatchIds: string[], side, sortOrder }`. `sortOrder`는 0부터 시작하는 표시 위치다.
  어드민 slot의 `position`은 참가 순번 또는 원천 조 순위, `byeSortOrder: number | null`은 부전승 표시 위치다. v1 round12는 방향에 맞춰 위치를 바꾸고 v2는 원래 첫 라운드 가지 번호를 보존한다.
- 409: `BYE_SIDE_INVALID`(구조/소속 불일치), `BYE_SIDE_STALE`(현재 방향 불일치), `SLOT_LOCKED`(대상 또는 후속 경기 시작·기록·미무효 결과),
  `BYE_POSITION_OCCUPIED`(위치 충돌), `COMMAND_CONCURRENCY_CONFLICT`(게임 잠금 경합). 잘못된 DTO/추가 필드는 400, 없는 슬롯은 404.
  실패하면 전체 롤백한다. 감사 action은 `tournament.bracket.bye.side`이며 이전/이후 방향·위치·대상/원천 경기 ID를 남긴다.
- 새 12강 템플릿은 부전승 표시 위치 1·3·5·7(저장 0·2·4·6), 8강 HOME 배정으로 시작한다. 기존 템플릿은 migration에서 연결된 HOME/AWAY에 맞춰 표시 위치만 보정한다.
  표시 좌표 보정 후에는 대응 API를 함께 배포해야 한다. 이전 고정 인덱스 부전승 배정 API로 롤백하면 쓰기 좌표가 어긋나므로 장애 시 forward fix한다.
  공개 그림은 저장된 첫 라운드 순서를 유지한다. 연결된 부전승의 임의 숫자 이동/삭제는 계속 거절하고 어드민 그림·목록의 홈·어웨이 선택기를 사용한다.
- 검증: API `slots/bye-side.spec.ts`, `test/tournaments/tournament-slots.integration-spec.ts`, 웹 `bye-side-control.test.tsx`와 `tournament-bracket-graph.test.ts`.

## 임시 이름에 팀 한 번에 넣기 (2026-12-31)

`POST /api/v1/admin/tournaments/:tournamentId/fixtures/assign-labels` — 인증 + mutation admin. 받은 일정표를 임시 이름(홈·원정 표시 이름)으로 올린 대진에 팀을 연결한다.

- 요청: `{ "assignments": [{ "label": "대전", "registrationId": "<확정 신청 UUID>" }] }` (1~64개, 이름 중복 불가)
- 대상: 조별·리그 단계의 시작 전 경기에서 팀도 자리(slot)도 없이 그 이름만 적힌 칸. 이미 팀이 있는 칸, 자리 연결 칸, 결선 경기는 바꾸지 않는다.
- 응답: `{ "fixtureCount": 4, "sideCount": 4 }`. 한 트랜잭션이라 한 칸이라도 막히면 전부 저장하지 않는다.
- 오류: `400 LABEL_DUPLICATED` · `400 LABEL_REGISTRATION_INVALID` · `400 FIXTURE_SAME_TEAM` · `409 LABEL_NOTHING_TO_FILL` · `409 STAGE_MANAGEMENT_REQUIRED`(단계형 대회)

## Read Endpoints

Regular-league list cards expose the effective list image as `coverImageUrl` (`listImageUrl ?? coverImageUrl` in storage). Detail exposes the effective detail image as `coverImageUrl` and the stored `listImageUrl`; a missing detail image uses the list image. Regular-tournament images are unchanged. See [league image mutations](./league-matches.md#cover-image-목록상세-이미지).

Publication of both regular tournaments and regular leagues is independently
controlled by `V1Tournament.isPublic` (default `true`). Unpublished competitions are
excluded from public tournament lists (every `kind`), direct detail, overall standings,
schedule, match detail, player records, public reviews and published campaigns
(`GET /tournaments/:id/announcements/me` returns `404 TOURNAMENT_NOT_FOUND` unless the
caller has an active registration; active participants keep their audience-scoped
announcements), and
their fixtures are excluded from public team/user records (list, summary, season
options, the team card's recent-match count, awards), profile activity counts, the
player card and the public game record (`GET /games/:id/visibility`,
`GET /team-matches/:id/record`; active admins still read the record). Soft-deleted and
held (`on_hold`) competitions are hidden from all of these the same way. Their fixtures
also leave member surfaces — team and my schedules, calendar feeds, widgets, the home
next game, lineup todos — and scheduled reminders, while a private but live
competition stays there for its participants (and its result-entry reminder still
reaches admins). One module holds the rule:
`src/common/competition/competition-visibility.ts` (`PUBLIC_*` for public pages,
`LIVE_*` for member and notification surfaces). Admin operations remain available, and
the gate does not change lifecycle, registrations, fixtures or bracket publication.

`PATCH /api/v1/admin/tournaments/:tournamentId/visibility` accepts only
`{ "isPublic": boolean }` (same validation as the league endpoint — non-boolean JSON
values return `400`) and returns `{ tournamentId, isPublic }`. It requires an active
mutation administrator, is a no-op without audit when the value is unchanged, records
`tournament.visibility` in the admin audit otherwise, and returns
`409 TOURNAMENT_VERSION_CONFLICT` if a concurrent request changed the value first.
Admin tournament list/create/detail/update responses include the stored nullable `kind` discriminator (`regular_tournament` for regular tournaments; historical rows may be `null`). Bracket and award management use this field to determine available actions. The admin tournament detail includes `isPublic`.
`GET /api/v1/admin/tournaments` accepts an optional `visibility=public|hidden` filter
(any other value returns `400`); it narrows the rows, `pageInfo` and the `summary` status
counts together, and omitting it keeps every row. `public` means published (`isPublic`) and
not `cancelled`; `hidden` is every other row (unpublished or cancelled), matching the row badge.
See [the league visibility contract](./league-matches.md#public-visibility).

| Method | Path | Auth | Request | Response |
|---|---|---|---|---|
| `GET` | `/api/v1/tournaments` | optional user | `TournamentListQueryDto` | public tournament list page |
| `GET` | `/api/v1/tournaments/:tournamentId` | optional user | path id | public tournament detail |
| `GET` | `/api/v1/tournaments/:tournamentId/standings/overall` | optional user | path id | overall standings + progress + magic number |
| `GET` | `/api/v1/tournaments/campaigns/:slug` | public | lowercase kebab slug | published campaign + safe tournament facts |

Tournament list/detail reads are public. Clients may call them without a stored v1 session; authenticated-only state such as the caller's registrations must use the registration endpoints below and should only be queried after login. Public read endpoints expose only tournaments with `open`, `closed`, `in_progress`, or `completed` status and `deletedAt = null`. Registration, roster, and admin tournament routes remain authenticated.

Public list/detail items include `campaignSlug` only while the related campaign is `published`; otherwise the field is `null`. The slug endpoint also requires a published campaign and a non-deleted tournament in `open`, `closed`, `in_progress`, or `completed`. Its tournament projection contains display facts, rules/refund policy, active sponsors, confirmed count, and public confirmed/waitlisted team summaries. It never returns bank account fields, player/contact PII, creator/admin identity, or deleted-row metadata.

### Competition reviews

Public review lists, submission and pending-review lists share the unified
`V1Tournament` identity used by the public detail page: both `regular_tournament`
and `regular_league` are supported. Historical rows with `kind = null` retain
tournament compatibility. Other kinds are excluded from those lookups.

| Method | Path | Auth | Contract |
|---|---|---|---|
| `GET` | `/api/v1/tournaments/:tournamentId/reviews` | optional user | public visible reviews; `page`, `pageSize`, `search` |
| `POST` | `/api/v1/tournaments/:tournamentId/reviews` | user | submit a completed competition review |
| `GET` | `/api/v1/tournaments/:tournamentId/reviews/me` | user | caller-authored review or `null` |
| `GET` | `/api/v1/tournaments/:tournamentId/participant-check` | user | `{ isParticipant }` for review eligibility |
| `GET` | `/api/v1/tournaments/me/pending-reviews` | user | eligible public completed competitions the caller has not reviewed |

Public review lookup requires `isPublic = true` and `deletedAt = null`; private,
deleted, unknown and unsupported competitions return `404 TOURNAMENT_NOT_FOUND`
before review rows are queried. A valid competition with no visible reviews returns
`{ items: [], total: 0, page, pageSize }`. Defaults are `page = 1`, `pageSize = 10`,
with page size limited to 50 and `page` limited to 1–10,000 (`MAX_PAGE_NUMBER`; larger is 400). Reviews are newest first. Search is case-insensitive
over team name, comment and author nickname; hidden reviews are excluded from both
items and total. Public items contain only `id`, `authorId`, `authorNickname`,
`authorProfileImageUrl`, `teamName`, `rating`, `comment`, `photoUrls` and `createdAt`.

Submission accepts `rating` (integer 1–5), optional `comment` (at most 500 characters),
up to three uploaded image `photoUrls`, and optional `teamId`. It requires a
non-deleted supported competition in `completed` state, a `confirmed` registration,
and the caller's active `owner` or `manager` membership in an active, non-deleted team.
Incomplete competitions return `400 TOURNAMENT_NOT_COMPLETED`; ineligible callers
return `403 NOT_PARTICIPANT`. Participant-check uses the same registration/team
eligibility predicate; the client also checks completion and prior authorship before
offering submission. Publication controls public reads; eligible participants retain
the existing submission contract for non-public competitions.

Reviews are unique per competition and author (`400 ALREADY_REVIEWED`), so another
manager's review does not count as the caller's review. When more than one team is
eligible, omitted `teamId` returns `400 TEAM_SELECTION_REQUIRED` with eligible teams
in `details.teams`; an ineligible selection in that case returns `403 NOT_PARTICIPANT`.
Each photo must be an image in the caller's upload ledger, otherwise submission
returns `400 REVIEW_PHOTO_UPLOAD_NOT_FOUND`. Pending reviews include both supported
kinds, require `isPublic = true`, exclude deleted/incomplete competitions and
caller-authored reviews, and sort by scheduled end time (falling back to updated
time). The home/my pending card links to the public `/tournaments/:id/awards`
page, so unpublished tournaments and leagues are omitted to avoid a 404 destination.
Eligible participants retain direct submission access to unpublished competitions.

Admin review reads require an active administrator and include hidden rows with
`hiddenAt`/`hiddenReason`. Hide/unhide requires a mutation administrator, verifies
the review belongs to the requested competition, and records the change atomically
with its audit log. Support administrators remain read-only.

These shared admin review endpoints accept either kind's competition UUID without
requiring the tournament-only admin detail endpoint:

| Method | Path | Permission |
|---|---|---|
| `GET` | `/api/v1/admin/tournaments/:tournamentId/reviews` | active `owner`, `ops` or `support` administrator (supports `page`, `pageSize`, `search`, `visibility=all\|visible\|hidden`) |
| `PATCH` | `/api/v1/admin/tournaments/:tournamentId/reviews/:reviewId/hide` | active `owner` or `ops` administrator |
| `PATCH` | `/api/v1/admin/tournaments/:tournamentId/reviews/:reviewId/unhide` | active `owner` or `ops` administrator |

Publication does not limit admin review reads or moderation. A review outside the
requested competition returns `404 REVIEW_NOT_FOUND` for hide/unhide without a
mutation or audit record. The common review audit actions are
`tournament.review_hide` and `tournament.review_unhide`, with target type
`tournament_review`; both record the acting admin and before/after moderation values.

Public detail applies the D-06 visibility matrix (see `docs/api/domains/public-records.md`) to both result lanes, but the two lanes drop and keep rows differently:

- `fixtures[]` (tournament lane): a `hidden` fixture **is omitted entirely** -- there is no row with a null result. A `status_only` fixture **keeps its row** ("lifecycle only") with `result: null`.
- `leagueFixtures[]` (league schedule lane): **no row is ever omitted**, because week labels and the "next match" pointer derive from this array's length and order. A `hidden` or `status_only` fixture keeps its row with null scores and `scoreHidden: true`.

`scoreHidden` means "confirmed but withheld", so it is `true` only when an official result exists. A fixture that has not been played yet reports `scoreHidden: false` -- it is not hidden, it simply has no result.

Each `leagueFixtures[]` row also carries `gameState` (`SCHEDULED|LIVE|PAUSED|ENDED|CANCELLED`): `null` when the fixture has no game or its effective visibility is `hidden` (the match detail is a 404 there), otherwise the game's state even under `status_only`. Screens read it before the kickoff time so a match that started early is not shown as upcoming (Task 180 W4-V13).

`PUBLIC_LIVE=off` demotes a `live` policy to `official_only`, which is not a gated state -- confirmed results stay visible while the kill-switch is off. Staff bypass is unchanged. Standings and overall aggregates are not gated.

After bracket publication, each public `groups[].standings[]` row includes nullable `teamLogoUrl` from the registered team's current profile. Tournament detail and bracket clients render it through the shared team-avatar fallback contract, so a missing or failed image remains distinguishable without replacing valid saved logos.

### Overall standings — two competition kinds, two row shapes

Each `standings[]` row includes nullable `teamLogoUrl` from the team's current profile, for both competition kinds. It follows the same participant-identity gate as `teamName`: hidden identities return `null`. The public table uses the shared `TeamAvatar` fallback for missing or failed logos. Participant `players[]` are active registered competition roster rows (`v1_tournament_players`, `removed_at IS NULL`), not the team's entire membership list; only jersey number and nickname are public.

`v1_tournaments` holds both single tournaments (`kind = regular_tournament`) and the mirror rows of
regular league seasons (`kind = regular_league`, whose id equals the league id). This endpoint serves
both, but a mirror row has no groups and no tournament fixtures — those are created only on the
tournament axis — so its standings are computed from the league axis instead. The response envelope is
identical; the fields below differ:

| Field | Regular tournament | Regular league | Why |
|---|---|---|---|
| `registrationId` | present | **absent** | league standings are computed on the league axis (`v1_league_teams`), which does not carry a registration id — see the note below |
| `teamId` | absent | **present** | the team id is the row's identity on the league axis |
| `fairPlayPoints` | present | **absent** | the league standings engine has no fair-play criterion at all — there is no input slot for penalty points (`league-vs-competition-standings.spec.ts`, case ④). `0` would read as "no penalties", so the field is omitted rather than zero-filled |
| `magicNumber` | computed | `null` | the magic number is tied to the tournament axis's remaining-fixture count; the league equivalent is a separate decision and is not invented here |
| `recalculatedAt` | last recalculation | `null` | league standings are computed per request, not persisted |

The handler reads no caller identity, so the response carries no viewer-dependent fields; the
optional-auth guard is inherited from the controller.

> **`registrationId` about the mirror row — a correction.** An earlier version of this table said
> *"a league has no entry-registration concept"*. That is **not true**: a mirror row does carry
> `v1_tournament_registrations` (measured on alpha — a 2-team league season had two `confirmed`
> registrations whose team ids matched the league's teams exactly, and the detail response's
> `participantTeams` is built from them). The accurate reason is narrower: the **standings
> computation** runs on the league axis and never has a registration id in hand. The field is
> omitted because that code path cannot produce it, not because the concept is absent.

Clients must key each row on **whichever identity field is present** (`registrationId ?? teamId`);
exactly one of the two is always populated, and treating either as required breaks the other kind.

For a league, `progress` counts only fixtures that can still be played: cancelled and voided fixtures
are excluded from `played`, `remaining`, **and `total`**. Counting a fixture that will never be played
as "remaining" would keep progress permanently below 100%.


## Competition discovery filters (Task 20261103)

`GET /api/v1/tournaments` retains the public surface: regular tournaments expose only
`open/closed/in_progress/completed`; regular leagues also expose `draft`. Cancelled, on_hold, deleted, and isPublic=false rows remain hidden. `kind=all|tournament|league` defaults to `tournament` at the API;
the web explicitly requests `all` for its default tab.

| Query | Values / behavior |
|---|---|
| `stage` | The state the card shows (one badge): `preparing` = draft (regular leagues only; a tournament draft stays hidden), `recruiting` = `open`, deadline not passed, capacity left, `recruit_closed` = stored `closed`, or `open` whose deadline passed or capacity is full, `ongoing` = in_progress, `completed` = completed. It filters on the same group rank the list order uses, so badge, filter and order cannot disagree |
| `preferRegionId` | Floats rows in this region (a province also covers its districts) to the top of **each state group** — the group order and the order inside a group are unchanged, nothing is filtered out, and a row with no region is never preferred. The cursor of a list read this way carries a different version tag (`v5` instead of `v4`), so a cursor must be continued with the same `preferRegionId`; a cursor with the other tag returns an empty page. The server never reads the signed-in user's activity region — the caller sends it, so one URL is one result and response caches are not shared across users. An empty value means none |
| `sportId` | UUID, existing sport filter |
| `sido` | Added 2026-12-30. One or more of the 17 short province names (「서울」, 「경기」 …), comma-separated (`sido=서울,경기`, several since 2027-01-02); a row matching **any** of them is kept, and any other value is a 400. A province matches the linked region (the province itself or a district under it) or, for a row with no linked region, an address that starts with that province |
| `completedPreview` | Added 2026-12-30. Literal string `true`: only the first two finished rows are served and the list ends there; read the rest with `stage=completed`. `pageInfo.total` counts the served rows, `stageCounts.completed` counts all of them |
| `query` | Text search (added 2026-12-21; the unified search's 「대회」 group uses it with `kind=tournament`). Case-insensitive substring match on the title, the league series title, the venue name, the venue address, or the linked region (district name or province name) — the same rule as `GET /league-matches?query=`. The value is split on whitespace (first 5 words count) and **every** word must match one of those fields; an alternative province name (「경기도」, 「서울특별시」, 「서울시」) also matches addresses that start with that province and regions under it; the value is trimmed, and a blank one adds no condition. More than 50 characters (counted before trimming), a NUL character, or a repeated parameter is a 400. `%`, `_` and `\` match literally. It is one more condition on top of the public surface gates above, so a private, deleted, cancelled or tournament-draft row never appears even when the text matches, and the group order and `withTotal` count follow the filtered set. The name is the same `query` the match, team-match, team and league lists take. |
| `promo` | `home`/`list` (added 2026-12-20). Keeps only rows whose admin promotion for that surface is on (`promoHomeEnabled` = home "오늘의 추천", `promoListEnabled` = tournament list carousel). It is one more condition on top of the public surface gates above, so a private, deleted, cancelled or tournament-draft row never appears even with promotion on, and the rows keep the list order — the web sorts by `promoHomePriority`/`promoListPriority` and applies the "recruiting now" gate itself. Home and the tournament list use it instead of paging through every open row; any other value is a 400 |
| `teamId` | UUID. Only competitions this team is **confirmed** in (`v1_tournament_registrations.status = confirmed`); submitted, waitlisted and cancelled registrations do not count. The public surface gates above still apply. Same rule as the public league list's `teamId` (`GET /league-matches?teamId=`), so it exposes nothing the public participant list does not already show. Team detail's "참가 중인 경기 > 대회" tab uses it with `kind=tournament`. It drops **cancelled** competitions only; finished ones (`completed`, or past their last day) stay and sort into the last group (changed 2026-12-19 — they used to be dropped), so every caller that passes `teamId` now receives them. The default list order is unchanged |
| `genderCategory` | mixed/male/female. A tournament or league whose gender is empty (`null` — no gender split) is not selectable here and appears only while no gender filter is set; `unspecified` was removed on 2026-11-06 and is now a 400 |
| `format` | league/knockout/group_knockout; format is not competition kind |
| `feeMin`, `feeMax` | integer KRW, inclusive 0–2147483647; max=0 selects free |
| `dateFrom`, `dateTo` | real calendar date YYYY-MM-DD, inclusive Asia/Seoul day boundaries; period overlap; undated rows excluded |
| `withTotal` | literal string true adds actual total to cursor pageInfo; numbered pages already include total |

**Order (2026-12-29).** There is no `sort` parameter; the list has one fixed order: recruiting → in progress → recruitment closed → preparing → finished. Inside a group: recruiting = nearest `registrationDeadlineAt`; in progress = a match being played now, then the nearest next match; recruitment closed and preparing = nearest `scheduledAt`; finished = most recently ended (`scheduledEndAt ?? scheduledAt`). Rows without that date sort last in their group; the most recently registered row (`createdAt`), then `id` (byte order), breaks ties. The old `phase`, `registration` and `sort` parameters are removed; the global `forbidNonWhitelisted` pipe answers them with 400, and the web no longer sends them.

Tournament admission requires status=open,
no expired deadline (null is permitted), and confirmed + awaiting_payment + payment_checking +
paid registrations below teamCount. Leagues require a non-null unexpired deadline and a
nonterminal lifecycle; optional maxTeams is checked against the same reserved registrations (null means unlimited), and in_progress leagues can still accept entries.
The deadline equality instant is open. `registrationOpen` on every list item uses the same
window/capacity semantics, independent of the viewer's individual team eligibility.

All conditions apply before pagination in the existing SQL keyset query. The cursor carries `["v4", group, preference, sortKey, tieKey, id]` (`v5` with `preferRegionId`); both keys are bigint text. A cursor with an older tag (`v2`, `v3` or none) is rejected as an empty window, because its group numbers and sort key mean something else now; bump the tag whenever the meaning of `group` or a key changes again. The next-match key moves while matches start and end, so a row can shift between two page reads.
Legacy `status` is retained and intersects new filters. Contradictory filters return an empty
list. Reversed date or fee ranges return 400 `INVALID_FILTER_RANGE`; malformed/unknown inputs
are rejected by the existing DTO validation pipe. Format/fee conditions narrow to
regular tournaments (including legacy null kind) and the web only offers them in the tournament tab.
The gender condition applies to every kind (a league picks a gender at creation too, 2026-11-03), so the
web offers it in the all, tournament and league tabs; a row whose gender is empty never matches it.

For dates, scheduledAt must exist. The interval end is scheduledEndAt or scheduledAt when
end is absent. Date filters do not change lifecycle status. `upcoming` is an operational stage,
not a deduction from the first fixture's actual kickoff.

Frontend: applied filters live in URL, sheet choices remain local until submit, compatible
filters survive kind changes. New hook/type modules are `use-competition-discovery.ts` and
`lib/competition-discovery.ts`; the existing shared API files contain unrelated WIP and are
preserved. Test MSW factory: `src/test/msw/competition-discovery-handlers.ts` (test fixtures only;
not a runtime fallback). Real PostgreSQL query behavior is covered by
`test/tournaments/competition-discovery.integration-spec.ts`; execution requires the isolated
integration database. Unit/UI/MSW checks do not replace that verification or alpha browser QA.


**Fields for the grouped list (added 2026-12-30).** Every list item carries `stage` (the group above, or `null`), `nextMatch: { startAt, live, label } | null` (in-progress rows; `label` is 「2주차」 for a league and the round, e.g. 「8강」, for a tournament) and `championName: string | null` (finished rows with one public champion). A response that counts (`withTotal=true` or `page`) also has `stageCounts: { preparing, recruiting, recruit_closed, ongoing, completed }` for the current filters.

**`GET /api/v1/tournaments/match-day?kind=all|tournament|league`** (public, added 2026-12-30; `kind` defaults to `all`). Today's matches (KST) of the public tournaments and leagues, or, when there are none, those of the nearest later day that still has a match to play (finished matches are left out of a later day, since 2027-01-02): `{ date: 'YYYY-MM-DD' | null, isToday, matches: [{ id, competition: { id, title, kind }, startAt, state: 'live' | 'scheduled' | 'ended', home: { name, logoUrl }, away, score: { home, away, penalties: { home, away } | null } | null, placeName }] }`. Order: live, scheduled, ended. Matches with a `HIDDEN` visibility policy, cancelled matches, league fixtures with an unfilled slot and matches of a competition that is still recruiting (`open`) are left out; `score` follows the match's own visibility policy.

**`GET /api/v1/tournaments/match-dates?month=YYYY-MM&kind=`** (public, added 2026-12-30). `{ dates: string[] }` — the KST days of that month with at least one such match (it drew the dots in the old filter calendar; since 2027-01-01 the web list picks one day from a date strip and no longer calls it).

**`region`.** Every list item and the detail response carry `region: { code, sidoName, sigunguName } | null`. It comes from the competition's `regionId`; without one it is read from the start of `venueAddress` (「경기 수원시 …」) against the region table. A district that is not in the table gives `sigunguName: null` with the province `code`; an address whose first word is not a province gives `null`. `region` is display data only: `preferRegionId` and `regionId` filters still use the stored `regionId`, while `query` matches the stored region and the raw address text.

## Individual awards

Individual award items also carry `bracketTrack: 'overall' | 'upper' | 'lower'`. Omitted write scope defaults to `overall`; historical rows are preserved as `overall`. Award types are unique within `(tournamentId, bracketTrack)`, so one regular tournament may award the same MVP type separately in its upper and lower finals. A repeated type within one scope is rejected, and so is the same `awardLabel` for the same `recipientUserId` within one scope; different recipients may share a label (co-winners). Split scopes require `kind=regular_tournament`; other competition kinds retain overall awards. Notification identity includes the track, so moving the same recipient/type to a different scope creates the appropriate new award notification. Public award snapshots include the scope while retaining the existing recipient-account privacy gate.

## Team award announcements

`GET /api/v1/admin/tournaments/:tournamentId/award-sets` reads per-final prize announcements; `PUT` replaces them atomically with `{ awardSets: [{ bracketTrack: 'upper' | 'lower', prizePool?: number | null, prizeSummary?: string | null, prizeBreakdown?: string | null }] }`. The list has at most two entries and each track appears once. `[]` clears the split announcements. `prizePool` is an integer from 0 to 2147483647. These routes apply only to regular tournaments. Read access permits an active support admin; writes require an active mutation-capable admin and record an audit entry in the replacement transaction. Prize and personal-award replacement transactions share the competition lock with bracket changes.

The existing tournament-level prize fields remain the overall announcement. Split announcements are stored separately; editing or clearing them does not overwrite overall prize fields. Public tournament detail includes `awardSets[]` with `bracketTrack` and nullable prize fields; admin GET/PUT additionally returns each row's `id`. Overall and split announcements can both be displayed with their scope labels. These are announcements, with each final's official result supplying its winning teams; they do not trigger a payment.

## Award recipient and fixture contracts

`GET /api/v1/admin/tournaments/:tournamentId/awards` returns the saved award list, and `PUT` to the same path replaces it atomically. Each admin item contains `awardType`, `awardLabel`, nullable `iconKey`, `recipientName`, nullable `recipientUserId`, nullable `teamName`, nullable `note`, and optional `sortOrder` on writes. New writes require a UUID `recipientUserId`; the nullable admin read shape only accommodates historical rows that could not be linked without ambiguity. `iconKey` accepts `trophy`, `crown`, `goal`, `shield`, `glove`, `handshake`, `sparkles`, `medal`, or `star`; unknown values are rejected by DTO validation. Public `GET /api/v1/tournaments/:id` keeps the display snapshot but deliberately omits `recipientUserId`, so a public award cannot bypass the user's record-consent gate to reveal account linkage. Existing rows with `iconKey=null` retain the legacy `awardType`-based icon mapping in the Web client.

Award mutations require a mutation-capable active admin. The submitted `recipientUserId` (with optional `teamName` as a tie-breaker when the same user appears on more than one roster) must resolve to exactly one active player row under a confirmed registration. `recipientName` is not an identity key — recommendation chips send the account display name, which may differ from the roster real name — so the server persists the roster's canonical real-name and team snapshots rather than trusting the submitted text. The mutation replaces awards and writes its admin audit record in one transaction. Schema migration remains additive-only; the post-migrate `tournament-award-recipient-backfill.cli.ts` links historical rows only when tournament/team/name matching produces exactly one distinct user. It is idempotent, supports `--dry-run`, and leaves ambiguous rows null for manual reselection.

Published `fixtures[]` also includes nullable `homeTeamId`, `homeTeamLogoUrl`, `awayTeamId`, and `awayTeamLogoUrl`. Bracket match cards use these identity fields for saved team logos and reserve the generated fallback only for missing, undecided, or failed images.

Each published fixture carries two distinct status fields, and public surfaces must not confuse them:

- `status` — the raw `V1TournamentFixture.status` column. The enum has four values (`scheduled | in_progress | completed | cancelled`), but only two are ever written: `scheduled` at bracket creation and `completed` when a result is officialized. **No writer advances it to `in_progress` or `cancelled`**, so it stays `scheduled` for the entire duration of a live match. Treat it as "has this fixture's result been decided", never as "is this match live".
- `liveStatus` — required, one of `scheduled | live | ended | cancelled`. Derived by `publicFixtureStatus()` (`PublicFixtureStatus`), which prefers the authoritative `V1Game.state` and falls back to the column only when no game row exists yet. This is the same vocabulary and the same function that `GET /api/v1/tournaments/:id/schedule` and `GET /api/v1/tournaments/:id/matches/:fixtureId` already return, so all three public reads agree. **Every live-state decision — LIVE badges, bracket/stepper progress, spectator polling gates — must read `liveStatus`.**
- `updatedAt` — required ISO 8601 UTC string: the last update of the fixture's TeamMatch row (schedule, venue, status). The web sitemap uses `result.recordedAt` (the confirmed result time) when the fixture has a public result and this value otherwise as the fixture page's `lastmod`.

## Tournament staff runtime boundary

Task 7 wires the scoped tournament-staff access, guard, and management services into
`TournamentsModule`. Active assignments are evaluated against tournament, fixture, and field/court
scope; expired, revoked, stale-version, or cross-scope authority fails with
`403 STAFF_SCOPE_DENIED`. Staff management mutations share the append-only operation audit writer,
and a committed revoke immediately disconnects the affected user's realtime sockets.

No tournament-staff HTTP endpoint is part of Task 7. Task 18 owns the future list, bootstrap,
grant, and revoke controllers/DTOs. Existing `/api/v1/admin/**` routes and their active-admin
authorization remain unchanged; a tournament assignment is never a global Admin grant.

## Tournament Campaign Endpoints

| Method | Path | Auth | Request | Response |
|---|---|---|---|---|
| `GET` | `/api/v1/admin/tournaments/:tournamentId/campaign` | active admin; support read allowed | path id | campaign in any state |
| `GET` | `/api/v1/admin/tournaments/:tournamentId/campaign/preview` | active admin; support read allowed | path id | public-safe campaign projection in its actual state |
| `POST` | `/api/v1/admin/tournaments/:tournamentId/campaign` | owner/ops | `CreateTournamentCampaignDto` | created draft campaign |
| `PATCH` | `/api/v1/admin/tournaments/:tournamentId/campaign` | owner/ops | `UpdateTournamentCampaignDto` | edited campaign |
| `POST` | `/api/v1/admin/tournaments/:tournamentId/campaign/status` | owner/ops | `ChangeTournamentCampaignStatusDto` | updated campaign or idempotent status result |

Each tournament has at most one persistent `V1TournamentCampaign`. Its slug is globally unique, 3–80 characters, and lowercase kebab-case. A draft slug may be corrected before first publication; after `publishedAt` is first set, the slug is permanently locked, including after moving back to draft or archiving. Archived rows and slugs are retained. There is no campaign delete endpoint and the migration performs no backfill. `archivedAt` is set when entering `archived` and cleared when returning to `draft`; the original `publishedAt` remains permanent.

Campaign content is one versioned JSON object. Version `1` accepts only `hero`, `intro`, `highlightsSectionTitle`, `highlights`, `faqSectionTitle`, and `faq`: hero title/summary/image, intro title/body, required editable highlights and FAQ section titles, up to 8 highlights, and up to 12 FAQ items. Both section titles are plain text with a 1–120 character bound. Images accept canonical local `/uploads/...` paths or normalized public HTTPS URLs; credentials, control/quote/backslash characters, traversal, and literal loopback/private/link-local hosts are rejected. Text and URL lengths are bounded by `TournamentCampaignContentDto`; missing required nested objects or section titles, whitespace-only text, unknown nested fields, raw HTML/CSS/JavaScript markers, and any version other than `1` are rejected by the global strict validation pipe. Stored JSON is revalidated on every admin/public read and invalid rows fail explicitly with `TOURNAMENT_CAMPAIGN_CONTENT_INVALID` instead of falling back.

The dedicated admin preview endpoint is not an alias for the public slug route. After active-admin authorization, including the read-only `support` role, it reads a campaign by tournament id without filtering out `draft` or `archived` status. Its response is `{ id, slug, status, content, publishedAt, updatedAt, tournament }`; `status` is the row's actual `draft | published | archived` value and `tournament` is generated by the same public-safe projection used by the published slug endpoint. The preview never adds bank account fields, player/contact PII, creator/admin identity, or deleted-row metadata. Preview access does not relax public visibility: `GET /tournaments/campaigns/:slug` remains published-only and returns `TOURNAMENT_CAMPAIGN_NOT_FOUND` for draft or archived campaigns.

The campaign tournament projection includes `confirmedCount`, `pendingPaymentCount`, and `registrationAvailability`. `pendingPaymentCount` counts capacity-holding `awaiting_payment`, `payment_checking`, and `paid` registrations without exposing those teams in `participantTeams`. `registrationAvailability` is server-derived as `available | deadline_passed | full | started | closed`, using the tournament status, scheduled start, registration deadline, and confirmed-plus-pending capacity. Campaign clients must expose the application CTA only for `available`; a stale `open` status cannot override a passed deadline, started event, or full capacity.

The Web campaign route is `/tournaments/campaigns/:slug` with no browser `/v1` prefix. Its server loader calls the API through `INTERNAL_API_ORIGIN`, maps only an upstream campaign `404` to Next.js `notFound()` so the browser response is a real HTTP 404, and surfaces non-404 upstream failures as load errors instead of a soft-404 or empty fallback.

Status transitions are `draft -> published | archived`, `published -> draft | archived`, and `archived -> draft`. Repeating the current status is an idempotent no-op. Every status request requires a non-empty audit `reason`. Publishing additionally requires the related tournament to be non-deleted and in a public status. Update/status reads, compare-and-swap writes, and admin audit logs run in serializable transactions; stale concurrent mutations return `TOURNAMENT_CAMPAIGN_CONCURRENT_UPDATE`. Empty or identical PATCH requests return `TOURNAMENT_CAMPAIGN_NO_CHANGES`. Other contract errors are `TOURNAMENT_CAMPAIGN_NOT_FOUND`, `TOURNAMENT_CAMPAIGN_EXISTS`, `TOURNAMENT_CAMPAIGN_SLUG_TAKEN`, `TOURNAMENT_CAMPAIGN_SLUG_LOCKED`, and `NOT_PUBLISHABLE`.

Campaign admin routes inherit `V1AuthGuard`. Production accepts only the signed HttpOnly v1 session, reloads current account status, ignores caller-controlled `x-v1-user-*` headers, and fails startup without a strong session secret. Development/test may retain persona headers for local QA only.

## Admin tournament status transitions (2026-10-09)

`GET /admin/tournaments/:id` includes `canRevertStart` (boolean). It is true only for an `in_progress` tournament without a started/recorded/result-bearing fixture. Automatic submitted lineups alone do not count as kickoff. The UI exposes the existing reason-based reverse action only when true; a stale client cannot bypass the server recheck. `in_progress -> closed` takes the tournament advisory/row lock, then Game and TeamMatch locks in the existing order and rechecks fixture state/period timestamps/events/result revisions before updating status and audit in one transaction. Any started/recorded fixture returns `409 TOURNAMENT_ALREADY_STARTED`; blank reason returns `400 TOURNAMENT_STATUS_REASON_REQUIRED`. Scheduled fixtures and untouched cancelled fixtures are preserved, as are registrations and rosters. This does not reopen registration (`closed -> open` remains a separate action), and the tournament endpoint continues to reject league IDs.


`POST /admin/tournaments/:id/status` `{ status, reason? }` follows this table (`TOURNAMENT_TRANSITIONS` in `tournaments-admin.service.ts`):

| from | to |
|---|---|
| draft | open, cancelled |
| open | closed, cancelled |
| closed | open, in_progress, cancelled |
| in_progress | closed (only before any fixture has started or acquired records/results), completed, cancelled |
| completed | **in_progress** (revert completion) |
| cancelled | **draft** (restore) |

- All three reverse transitions (`in_progress -> closed`, `completed -> in_progress`, `cancelled -> draft`) require a non-blank `reason` (`400 TOURNAMENT_STATUS_REASON_REQUIRED`); it is stored on the `tournament.status` admin action log and the status change log.
- Cancellation from `draft`, `open`, `closed`, or `in_progress` also requires a non-blank `reason` (maximum 500 characters). Missing, empty, or whitespace-only reasons return `400 TOURNAMENT_STATUS_REASON_REQUIRED` before any status/audit writes. The trimmed reason is stored in both audit logs. Repeating an already-cancelled status remains an idempotent no-op.
- Everything else, including `in_progress -> open`, still returns `409 TOURNAMENT_STATUS_TRANSITION_INVALID`.
- Reverting completion changes only `status`. Awards, standings and reviews are derived from `status === 'completed'`, so they are hidden again until the tournament is completed again. Review-request notifications are sent on the first completion only (a prior `completed` status log suppresses re-sending).
- A restored draft is not publicly listed or readable (draft/cancelled return 404 to consumers) until it is opened again, which re-runs the paid-tournament payment-instruction check.

## Admin registration counts (MD-QA #88)

`GET /admin/tournaments` rows' `registrationCount` and `GET /admin/tournaments/:id` `operationCounts.registrations` count registrations whose status is **not** `draft` or `cancelled` (unsubmitted drafts and cancelled/rejected applications). They are not the total number of registration rows; use `GET /admin/tournaments/:id/registrations` for the full set. The `ACTIVE_REGISTRATION_COUNT` filter in `tournaments-admin.service.ts` is the single source for both.

## Admin Tournament Creation

Admin-created tournaments require `teamCount` per tournament. The API does not treat an omitted team count as unlimited; missing `teamCount` is rejected with `400 TOURNAMENT_TEAM_COUNT_REQUIRED`. Public capacity, registration blocking, and progress bars must use the saved tournament `teamCount`, not a hard-coded default.

The create response returns `minMatchesPerTeam` from the saved tournament row, including `null` when no minimum is configured. Send `null` to clear a previously configured minimum; omitting the field leaves it unchanged on update.

`teamFoulThreshold` (1–20 integer, optional) is the team-foul warning count: when a team's fouls in a period reach it, the operator console shows "다음부터 세컨 페널티킥" (notice) at that count and "세컨 페널티킥" for every foul beyond it — with 5, from the 6th —. Omitting it on create, or sending `null`, means the default (5, applied by the server — the column stays `NULL`); on update, omitting leaves it unchanged and `null` resets to the default. Unlike the card-suspension rules it is **not locked** once games start, so an operator can change it mid-tournament; it only changes the on-screen warning and never rewrites recorded fouls or results. The admin detail response returns the stored value (`null` = default). `GET /api/v1/games/:gameId` carries the resolved number as `teamFoulThreshold`.

`showTeamFouls` (boolean, optional; 2026-11-28) decides whether the spectator match page draws the live team-foul bars (`GET /tournaments/:id/matches/:fixtureId` → `teamFouls`, see `public-records.md`). Omitting it on create means off (the column default is `FALSE` since 2026-11-30; rows created before that keep the stored value, normally `TRUE`); on update, omitting leaves it unchanged. `null` is rejected with `400` (the column is `NOT NULL`). Like the threshold it is **not locked** once games start — the operator can switch it mid-tournament; it only hides or shows the bars on the spectator page and never touches the operator console's fouls/warnings or any record. The admin detail response returns the stored value.

After creation, the response's `competitionConfigVersionId`, lineup size, and substitution policy describe the configuration version actually pinned to the new tournament. The lineup and substitution values are read from that saved version; they are `null` when no version is pinned. This lets the create flow continue from the server's persisted state.

On update, `null` clears nullable bank details when the resulting `entryFee` is zero (paid tournaments still require complete bank details), card-suspension limits, rules and refund text, prize fields, mixed-gender quotas, or the minimum-match setting; omitting a field preserves its current value. Sending `venue: null` clears the complete saved venue snapshot, including its address and map pin. On create, omitted or `null` values for these optional fields are stored as empty (`null`) values where applicable.

정규 리그(`kind=regular_league`)는 별도 [리그 생성·정원 계약](./league-matches.md#participant-team-capacity-참가팀-정원)을
따른다. 참가팀 정원은 nullable `maxTeams`이며 `maxPlayers`는 팀당 선수 명단 정원이다.
일반 대회(`kind=regular_tournament` 및 기존 `kind=null` 행)와 리그 방식 일반 대회
(`format=league`)는 계속 `teamCount`로 참가팀 정원을 판단한다. `format`으로 두 종류를 구분하지 않는다.

경기 시간(피리어드): `GET /api/v1/admin/competition-configs/lineup-size-options?sportId=` 응답의 `defaultPeriods`(`[{ label, durationMinutes }]`, 연장 제외)가 종목 기본값이다 — 축구 전반 45·후반 45, 풋살 20·20, 미지원 종목 `[]`. 대회 만들기는 경기 시간을 받지 않고 생성 API 가 종목 기본 피리어드로 만든다. 전·후반 또는 단판(피리어드 1개)으로 고치는 곳은 초안 뒤 대회 정보 탭의 「경기 규칙」 섹션 시트(경기 시간 칸)이며, 고친 경우에만 `PATCH /api/v1/admin/tournaments/:tournamentId/periods`(피리어드 설정)로 저장한다.

피리어드 설정 저장은 새 설정 버전을 대회(리그)에 연결하면서 **끝나지 않았고 시작 전인 경기**(게임 `SCHEDULED`, 이벤트·결과·시작된 피리어드 없음 — 라인업 제출은 무관)도 같은 버전으로 옮기고 경기 피리어드 행 수를 맞춘다. 옮기는 대상은 피리어드 말고는 현재 설정과 같은 버전을 따르던 경기뿐이다(라인업·결과 규칙이 다른 버전으로 남은 경기는 그대로). 같은 피리어드를 다시 저장하면 버전은 바뀌지 않고(`changed: false`) 예전 버전에 남은 시작 전 경기만 따라온다. 응답 `fixturesRepointed`가 옮긴 경기 수다. 시작했거나 끝난 경기는 만든 때의 피리어드 그대로다. 경기 종료 예정 시각(`endAt`)은 바꾸지 않는다.

정규 대회는 기본 피리어드에 더해 단계별 재정의를 저장할 수 있다. `GET /api/v1/admin/tournaments/:tournamentId/periods`의 `stageOverrides[]`는 `phase`(`group|round64|round32|round16|round12|quarter|semi|final|third_place`)와 그 단계의 피리어드를 반환한다. 같은 PATCH에 `phase`를 보내면 해당 단계만 저장하고, `phase`와 `inheritDefault: true`를 보내면 재정의를 삭제해 대회 기본값을 다시 상속한다. 단계 재정의가 없는 새 경기는 기본 설정을 고정하고, 재정의가 있으면 해당 단계 설정을 고정한다. 단계 변경은 그 단계의 시작 전 경기만 옮기며 다른 단계·시작한 경기·완료 경기는 그대로다. 대회 기본값 변경도 명시적 단계 재정의를 덮어쓰지 않는다. 종목을 바꾸면(대진이 없을 때만 가능) 단계 재정의는 이전 종목 규칙을 가리키므로 함께 지운다. 정규 리그는 단계 재정의를 지원하지 않는다.

단계 설정은 피리어드만 소유한다. 출전 인원·이벤트·결과 정책 같은 대회 기본 경기 규칙이 다른 버전으로 바뀌면 단계 설정 버전도 같은 트랜잭션에서 새 기본 규칙에 재기반(rebase)하고 자기 피리어드만 유지한다. 따라서 단계 재정의가 다른 규칙을 과거 버전에 고정하지 않는다. 기존 대회에는 단계 행이 없으므로 배포 후에도 지금과 동일하게 기본 설정만 사용한다.

조·경기별 재정의(2026-10-29): 경기 시간은 대회 기본값 → 단계 → 조 → 경기 순서로 좁아지고, 좁은 설정이 있으면 넓은 설정이 바뀌어도 그 범위의 경기는 따라가지 않는다. 어느 범위를 저장해도 대회 기본 설정(`competitionConfigVersionId`)은 바뀌지 않는다. 같은 PATCH에 `phase`·`groupId`·`teamMatchId` 중 **하나만** 보낸다(둘 이상이면 `400 TOURNAMENT_PERIOD_SCOPE_CONFLICT`). `inheritDefault: true`는 그 범위의 재정의를 지우고 바로 위 피리어드를 다시 따른다. 경기별 재정의를 지울 때는 경기의 현재 출전 인원·결과 규칙을 보존하고 위 설정의 피리어드만 적용한다.

연장전·승부차기(2026-12-29): `GET`·`PATCH …/periods` 의 `periods`·`stageOverrides[].periods` 등은 **정규 구간만** 담고, 동점일 때의 설정은 `decider: { extraTimeMinutes: number[], shootoutKicks }` 로 따로 준다(정규 리그는 `decideDraws`, `shootoutWinPoints: 2|3` 추가). PATCH 의 `decider` 는 기본값 저장(`phase`·`stageKey`·`poolKey`·`groupId`·`teamMatchId` 없음)에만 적용하고 `periods` 와 함께 보낸다. `extraTimeMinutes` 는 0개(연장 없음)·1개(단판 연장)·2개(연장 전·후반), `shootoutKicks` 는 1~11(기본 3)이다. `decideDraws` 를 정규 대회에 보내면 `400 TOURNAMENT_DRAW_DECIDER_LEAGUE_ONLY`. 저장하면 따로 정한 단계·조·경기 설정에도 같은 연장·승부차기를 반영하고(경기 시간은 유지), 시작 전 경기만 옮긴다. 설정은 competition config 의 `periods[].extraTime`, `result.penaltyShootout.initialKicks`, `result.drawDecider` 에 저장하며 DB 마이그레이션은 없다. 대회는 결선 단계(`group.phase !== 'group'`) 경기에만 적용한다.
- `groupId`: 조별리그 조(`phase=group`) 하나. 강 단계 조는 블록이 보통 하나라 단계 설정 한 곳에서만 바꾼다(`400 TOURNAMENT_GROUP_PERIODS_UNSUPPORTED`, 정규 리그도 같은 코드). GET 응답의 `groupOverrides[]`(`groupId`, `name`, `competitionConfigVersionId`, `periods`)로 돌려준다. 조 설정이 있는 조에 새 경기를 만들면 그 조 설정을 고정한다. 대회 기본 규칙이 바뀌면 단계 설정처럼 피리어드만 지켜 재기반한다. 종목을 바꾸면 단계 재정의와 함께 지운다.
- `teamMatchId`: 대회·정규 리그의 시작 전 경기 하나. 그 경기가 지금 따르는 규칙에서 피리어드만 바꾼 버전으로 옮기고 `V1TeamMatch.periodOverride=true`로 표시한다. 시작했거나 끝난 경기는 `409 TEAM_MATCH_PERIODS_LOCKED`. 대회 버전(`expectedVersion`)을 올리지 않아 여러 경기를 이어서 고쳐도 충돌하지 않는다. 설정 GET 응답의 `matchOverrideCount`는 현재 경기별 재정의 수다.
- `GET /api/v1/admin/tournaments/:tournamentId/periods/matches/:teamMatchId`: 경기 수정 화면용. `{ teamMatchId, expectedVersion, overridden, editable, periods, legacyPeriodCount, inherited: { source: group|stage|default, phase, groupName, periods } }` — `periods`는 경기가 지금 쓰는 값, `inherited`는 경기 설정을 지우면 따를 위 설정이다.

피리어드 이름: 요청은 시간만 보내고 이름·코드는 서버가 정한다. 전·후반을 하나로 줄이면 `SINGLE_PERIOD`(단일), 단판을 다시 둘로 나누면 `FIRST_HALF`·`SECOND_HALF`(전반·후반)로 저장한다(MD-QA #159). 단판을 세 개 이상으로 나누면 이전 `SINGLE_PERIOD`(단일)를 이어 받지 않고 모든 행을 `PERIOD_N`(N피리어드)으로 새로 정한다. 그 밖에는 같은 순서의 기존 이름을 유지하고, 새로 붙는 피리어드만 `PERIOD_N`(N피리어드)이다.

초안 재저장: `PATCH /api/v1/admin/tournaments/:tournamentId`에 출전 인원·교체 정책을 다시 보내거나 변경해도 현재 고정된 설정의 피리어드·이벤트·결과·순위·공개 정책은 유지한다. 별도 이름으로 등록한 설정도 현재 종목/이름 계열에서 동일 버전을 재사용하고, 실제 라인업 변경은 같은 계열의 다른 섹션을 보존한 불변 새 버전으로 처리한다. 기존 v1 설정에서 `lineup.positions/formations` 키가 없으면 버전 쓰기도 부재를 유지한다(읽기 응답은 `[]`로 정규화). 명시적으로 잘못된 포지션/대형 목록의 검증은 그대로 적용한다.

출전 인원·교체 설정만 보내는 PATCH도 제목 등 다른 필드가 필요하지 않다. 동일 설정 재저장에도 원자적 CAS와 감사 로그를 적용하고 새 `updatedAt`을 반환한다. 후속 요청은 이 버전을 사용해야 하며 이전 버전은 `409 TOURNAMENT_VERSION_CONFLICT`로 거절한다.

대회 형식 변경: 관리자 상세 응답의 `formatChangeBlockedReason`은 변경 가능하면 `null`, 제한 중이면 한국어 사유다. `PATCH /api/v1/admin/tournaments/:tournamentId`의 `format`은 `league` / `knockout` / `group_knockout`을 받으며, 참가 신청만 있으면 변경 가능하다. 조 또는 삭제되지 않은 경기가 있거나 상태가 `in_progress` / `completed`이면 실제 형식 변경은 `409 TOURNAMENT_FORMAT_LOCKED`로 거절한다. 같은 형식 재전송과 다른 정보 수정은 허용한다. 조/대진 생성과 같은 잠금 안에서 구조를 재검사하고 CAS로 저장하며 감사 로그의 before/after에 형식을 남긴다. 형식 변경은 대진을 자동 삭제·변환하지 않는다.

동점일 때 순서(2026-11-07): `POST`·`PATCH /api/v1/admin/tournaments`의 `tieBreakOrder: string[] | null`은 정규 대회의 조별 순위 동점 순서다. 7칸 배열로 `points`가 처음, `seeded_draw`가 마지막이고 사이에 `head_to_head`·`goal_difference`·`goals_for`·`fewest_goals_against`(최소 실점, 2026-11-11 MD-QA #186)·`fair_play`를 한 번씩 놓는다(칸 구성이 틀리면 `400 TIE_BREAK_ORDER_INVALID`). MD-QA #186 전의 6칸 배열(최소 실점 없음)도 받고, 추첨 바로 앞에 최소 실점을 넣은 7칸으로 저장한다 — 득실차·다득점 뒤라 순위는 바뀌지 않는다. 생략하면 생성은 기본 순서, 수정은 변경 없음이고 `null`은 기본 순서로 되돌린다. 기본 순서(`points, head_to_head, goal_difference, goals_for, fair_play, fewest_goals_against, seeded_draw`)는 `null`로 저장하므로 순서를 안 건드린 대회와 같다. `head_to_head`는 앞 칸으로 이미 갈린 팀을 뺀 나머지 팀들끼리의 직접 경기(승점·득실·득점)로 가른다 — 승점 바로 다음 칸이면 승점이 같은 모든 팀의 맞대결 성적표다. 관리자 상세·생성 응답과 공개 상세(`GET /tournaments/:id`)는 지금 쓰는 순서를 `tieBreakOrder`(항상 7칸, 저장돼 있던 6칸도 7칸으로 읽는다)로 싣는다. 정규 리그(`kind = regular_league`) 응답은 리그 고유 순서를 쓰므로 `null`이다. 관리자 상세의 `tieBreakOrderBlockedReason`은 바꿀 수 있으면 `null`, 대회 설정을 따르는 예선(`phase = group`) 경기에 공식 결과가 하나라도 있으면 한국어 사유다(2026-11-11부터 단계 설정이 있는 단계의 조는 제외). 그 상태에서 지금과 다른 순서를 보내면 `409 TIE_BREAK_ORDER_LOCKED`로 거절하고(같은 순서 재전송은 허용), 조/대진 변경과 같은 대회 잠금에 이 대회의 경기 행 잠금을 더해, 커밋 전인 결과 확정이 끝나길 기다린 뒤 한 번 더 검사한다. 순서가 바뀌면 감사 로그(`tournament.update`)의 before/after에 `tieBreakOrder`를 남긴다. 이 순서는 저장 순위(조별·통합)의 계산, 공개 「공동 n위」, 조별 진출 판정, N개 토너먼트의 동률 감지, 5개 조 12강 배정의 조 간 비교(득실차·다득점만)가 함께 쓴다 — 저장은 `v1_tournaments.tie_break_order`(JSONB)이며 공유 경기 규정 판은 건드리지 않는다.

프리셋(2026-11-11, MD-QA #186): 어드민 화면은 프리셋 `head_to_head_first`(맞대결 우선, 기본값) · `goal_difference_first`(득실차 우선) · `goals_for_first`(다득점 우선) 중 하나를 고르거나 직접 순서를 정한다. API 는 언제나 순서 배열만 주고받는다 — 프리셋 정의는 `apps/v1_api/src/tournaments/competition-config/tournament-tie-break-presets.ts` 한 곳이고 웹 사본은 이 파일을 읽는 테스트로 대조한다.

단계별 동점 순서(2026-11-11, MD-QA #186): 단계형 대회(`stagePlan` 이 있는 대회)는 풀리그 편성이 있는 단계마다 순서를 따로 둘 수 있다. 해석 순서는 단계 설정(`v1_tournament_stage_tie_break_settings`, 대회·단계 키당 한 행) → 대회 `tieBreakOrder` → 기본값이다.
- `PUT /api/v1/admin/tournaments/:tournamentId/stages/:stageKey/tie-break-order`: 플랫폼 owner·ops 만(support·대회 디렉터는 `403 PERMISSION_DENIED`). 본문 `{ expectedRevision: number, order: string[] | null }` — `expectedRevision` 은 단계 구성의 `stagePlanRevision`, `order: null` 은 대회 설정 따름(행 삭제)이다. 응답 `{ revision, stageTieBreak }`. 같은 값 재전송은 아무것도 바꾸지 않는다(revision 그대로). 오류: 구버전 `409 STAGE_PLAN_STALE`, 그 단계 조별 경기에 공식 결과가 있으면 `409 TIE_BREAK_ORDER_LOCKED`, 없는 단계·토너먼트만 있는 단계 `422 STAGE_PLAN_INVALID`, 칸 구성 오류 `400 TIE_BREAK_ORDER_INVALID`. 대회 잠금 + 경기 행 잠금 뒤 다시 확인한다. 감사 `tournament.stage_tie_break.update` 의 before/after 에 `{ stageKey, inherit, order, resolvedOrder }`.
- 관리자 상세(`GET /admin/tournaments/:id`)는 단계형 대회에 `stageTieBreak: { tournamentOrder, stages: [{ stageKey, stageName, ranked, order, resolvedOrder, lockedReason }] }` 를 싣는다(`ranked=false` 는 토너먼트만 있는 단계, `order=null` 은 대회 설정 따름).
- 공개 상세(`GET /tournaments/:id`)는 단계형 대회에 `stageTieBreakOrders: { [stageKey]: string[] }`(풀리그 단계마다 실제로 쓰는 7칸 순서)를 싣는다.
- 저장 순위 계산(결과 확정 자동 반영·어드민 재계산)·조별 순위 미리보기·공개 「공동 n위」·12강 교차 비교가 조의 `stageKey` 로 같은 순서를 쓴다.

종목 변경: 관리자 상세 응답의 `sportChangeBlockedReason`은 변경 가능하면 `null`, 제한 중이면 한국어 사유다(시작/완료 상태 또는 삭제되지 않은 경기 존재 시 제한). `PATCH /api/v1/admin/tournaments/:tournamentId`에 현재와 다른 `sportId`를 보내면 같은 CAS 트랜잭션에서 `competitionConfigVersionId`를 새 종목의 기본 규정 버전(생성과 같은 경로, 규정을 쓰지 않는 종목은 `null`)으로 다시 연결하고, 감사 로그(`tournament.update`)의 before/after에 `sportId`·`competitionConfigVersionId`를 남긴다. 직전에 고친 경기 시간·출전 인원은 새 종목 기본값으로 돌아간다. 삭제되지 않은 대진이 하나라도 있거나 상태가 `in_progress`/`completed`이면 `409 TOURNAMENT_SPORT_LOCKED`(변경 없음). 같은 종목 재전송은 pin을 건드리지 않는다. 출전 인원·교체 필드와 함께 보내면 `400 TOURNAMENT_LINEUP_SIZE_SPORT_CHANGE_CONFLICT`이므로 종목을 먼저 저장한 뒤 설정한다.

`PATCH`는 변경하지 않은 `sportId`가 함께 와도 받는다(웹의 대회 정보 섹션 시트는 바뀐 칸만 보낸다). 동일 종목의 초안 재저장은 정상 저장하며, 실제 종목 변경은 존재 여부 검증 후 처리한다. 종목 ID는 원자적 CAS `updateMany`에 scalar FK로 전달한다(중첩 relation `connect`는 이 연산에서 지원하지 않는다). 같은 종목 재저장도 사용자 지정 피리어드와 최신 버전·감사로그 계약을 유지한다.

경기 종료 시각 기본값: 대회·리그 대진을 만들거나 일정을 옮길 때 종료 시각(`endAt`)을 받지 않았으면 **시작 + 그 경기가 쓰는 경기 설정의 정규 시간**(연장 제외 피리어드 합계 — 전·후반이면 둘의 합, 단판이면 그 한 피리어드)으로 채운다. 길이를 아는 경기를 옮기면 기존 길이를 그대로 옮긴다. 피리어드 길이를 모르는 레거시 설정(`{ count }`)이면 지어내지 않고 `null` 로 둔다.

종료 시각이 없는 기존 대진을 장소·번호만 PATCH해 기본 종료가 보충되는 경우에도 같은 트랜잭션에서 양 팀 캘린더의 종료 시각을 함께 갱신한다. 시작 시각 변경 여부와 무관하게 경기와 팀 일정의 시간 계약을 유지한다.

## Competition Configuration

| Method | Path | Auth | Request | Response |
|---|---|---|---|---|
| `GET` | `/api/v1/admin/competition-configs` | active admin; support read allowed | optional `sportCode`, `version` | deterministic version list |
| `POST` | `/api/v1/admin/competition-configs` | owner/ops | `CreateCompetitionConfigDto` | new named config at version `1` |
| `GET` | `/api/v1/admin/competition-configs/:configId/versions` | active admin; support read allowed | path id | versions for the source config's sport/name |
| `POST` | `/api/v1/admin/competition-configs/:configId/versions` | owner/ops | `CreateCompetitionConfigVersionDto` | next immutable version |
| `PATCH` | `/api/v1/admin/tournaments/:tournamentId/competition-config` | owner/ops | `ChangeTournamentCompetitionConfigDto` | preview or confirmed pin change |

Every persisted tournament, tournament fixture, and team match stores a non-null `competitionConfigVersionId`. Inserts resolve the preset from the persisted `sportId` in the database transaction; reads never infer a config. Canonical v1 presets are `football-v1` for sport codes `soccer` or `football`, and `futsal-v1` for `futsal`. A missing sport fails with `COMPETITION_CONFIG_SPORT_REQUIRED`; any other sport fails with `COMPETITION_CONFIG_SPORT_UNSUPPORTED`. Migration backfill checks every tournament and team match before updating any row and aborts its single transaction on the first unsupported or missing source.

The v1 config document fixes periods, supported events, lineup/substitution bounds, tournament and ordinary-match scorer policy, zero-or-one MVP, visibility states, points, and this exact standings tie-break order: points, head-to-head, goal difference, goals for, fair play, seeded draw. Seeded draw uses SHA-256 over `tournamentId + ":" + configVersionId + ":" + sortedRegistrationIds`; no registration insertion order or random runtime value is used. Invalid documents fail with `COMPETITION_CONFIG_INVALID`.

Config rows are append-only once referenced by a game, tournament, team match, or fixture. Updating or deleting a used row fails with `COMPETITION_CONFIG_VERSION_IN_USE`; operators create a new version instead. A tournament config change uses `expectedVersion` equal to the current tournament `updatedAt` ISO timestamp. If completed fixtures or standings exist, the first request returns `confirmationRequired=true`, `impact`, and the selected config's `previewHash` without changing data. The confirming request must repeat the current `expectedVersion`, set `confirmRecalculation=true`, and return the same `previewHash`. Scheduled fixtures move to the new pin; completed fixtures keep their historical pin. Standings recalculation reads the tournament's persisted config and returns the applied config version id.

Paid tournaments (`entryFee > 0`) require `bankName`, `bankAccount`, and `bankHolder`. Create/update rejects incomplete payment instructions with `400 TOURNAMENT_PAYMENT_INSTRUCTIONS_REQUIRED`, and a draft cannot transition to `open` until the same invariant is satisfied. The Web create form validates this before submission so applicants are never placed on a payment-expiry clock without usable transfer instructions.

## Task 6 fixture Game and result gate

`POST /api/v1/admin/tournaments/:tournamentId/fixtures` uses `CreateFixtureDto` and requires an
authenticated mutation-capable admin. In its source transaction, it resolves the effective
group → stage → tournament-default `competitionConfigVersionId` for the new fixture and creates exactly one `TEAM_MATCH`
Game with HOME/AWAY side snapshots and the registered participant snapshots. A missing or
inactive pin fails with `409 COMPETITION_CONFIG_REQUIRED` and rolls back both fixture and Game.
The deterministic fixture command is derived from tournament, round, fixture number, and leg;
an occupied coordinate with the same payload returns its current canonical fixture, while a changed payload at that coordinate returns
`409 COMMAND_IDEMPOTENCY_PAYLOAD_REUSE`.

생성 응답은 `SerializedCanonicalFixture` 형태의 요약(`id`, 대회·조·라운드·번호,
등록 ID, 시각·장소·field, 상태·생성/수정 시각)이다. `game`, `result`, `videos`,
팀 이름, `homeSlotId`/`awaySlotId`, 진출 연결은 상세 대진 조회 응답에만 있다.
웹 생성 훅은 `V1CreateFixtureResponse`로 구분한다. 생성 후 수정창을 열려면
`GET /admin/tournaments/:tournamentId/bracket`에서 같은 경기 ID의 상세 정보를 다시 조회한다.
생성 성공 뒤 이 조회가 실패한 경우는 생성 실패가 아니며, 자동으로 생성 요청을 재전송하지 않는다.

### 경기 추가 요청 고유 키 (`clientCommandId`)

번호를 서버가 정하는 요청은 응답이 끊겨 다시 보내면 새 번호로 빈 경기가 하나 더 생긴다(좌표 멱등이 번호에 묶여 있다).
`clientCommandId`(UUID, 선택)를 보내면 이를 막는다. 웹은 제출마다 하나를 만들어 재시도에도 유지한다.

- 같은 대회·같은 관리자·같은 키로 다시 오면 번호를 정하기 전에 **처음 돌려준 응답 본문을 그대로** 재생한다(전역 계약: 같은 키·같은 내용이면 원래 응답). 그 사이 경기 번호·일정이 바뀌어도 본문은 처음과 같다. 새 경기·감사·알림은 없다.
- 재생은 조·홈/어웨이 등록 같은 바뀔 수 있는 상태의 검증보다 먼저 한다(잠금 없는 사전 조회). 처음 만든 뒤 등록이 취소돼도 같은 키 재전송은 검증 오류가 아니라 첫 경기를 돌려준다. 동시에 들어온 첫 요청은 트랜잭션 안의 같은 조회(대회 락 뒤)가 직렬화한다.
- 같은 키에 요청 내용(조·라운드·레그·상위 경기·홈/어웨이·일정·장소 이름·주소·좌표·출처·핀 id, 보낸 번호)이 다르면 `409 COMMAND_IDEMPOTENCY_PAYLOAD_REUSE`. 내용 해시에는 요청이 보낸 값만 들어가며, 요청이 장소를 생략했을 때의 대회 기본 장소는 들어가지 않는다(그 사이 대회 장소가 바뀌어도 같은 요청은 재생된다).
- 원래 응답 재생의 의도된 예외: 처음 만든 경기가 그 사이 삭제됐으면 옛 본문 대신 `409 COMMAND_IDEMPOTENCY_RESOURCE_GONE`("이 요청으로 만든 경기가 이미 지워졌어요. 다시 추가해 주세요.").
- 키는 경기 생성과 같은 트랜잭션에서 `v1IdempotencyRecord`(action `tournament_fixture_client_create`)에 전역 계약과 같은 30일 동안 기록된다. 번호를 함께 보내 기존 경기가 좌표로 재생된 경우에도 키를 그 경기에 묶어 기록한다(그때 돌려준 본문을 저장). 같은 (경기, 키) 기록이 이미 있으면(만료 포함) 새 기록으로 갱신한다. 30일이 지난 기록은 없는 것으로 보고, 같은 키라도 새 경기를 만든다. 키가 없으면 동작은 이전과 같다.
- UUID 가 아니면 `400`.

| Method | Path | DTO | Result |
|---|---|---|---|
| `POST` | `/api/v1/admin/tournaments/:tournamentId/fixtures` | `CreateFixtureDto` | active admin fixture/Game source creation or the explicit pin/idempotency conflict above. `fixtureNumber` is optional: when omitted the server assigns the tournament-wide max (archived fixtures included) + 1 inside the creation transaction, under the same `league-fixture-generation` lock, and the durable command id uses the assigned number. A sent number keeps the existing idempotency behaviour. Optional `clientCommandId` (UUID, one per submission; see [요청 고유 키](#경기-추가-요청-고유-키-clientcommandid)). |
| `PATCH` | `/api/v1/admin/fixtures/:fixtureId` | `UpdateFixtureDto` | fixture metadata including optional positive integer `fixtureNumber`; duplicate round/leg number returns `409 FIXTURE_NUMBER_CONFLICT`. See [대진 번호 수정](#대진-번호-수정-2026-10-05). |

Task 20261082: fixture PATCH accepts `fieldId?: UUID | null`. A UUID selects an active same-tournament field and saves place + assignment in the locked transaction; omitted keeps assignment unless venue is edited, null resolves/registers the retained/submitted venue. Field selection plus `venue` returns `400 FIELD_PLACE_INPUT_CONFLICT`. Fixture creation/standalone venue editing automatically register/select a scoped field. Same-name conflicting locations return `400 FIELD_PLACE_CONFLICT`. Admin responses carry `fieldId`. Existing same-field/name-matched pins are preserved; public names prefer the field. Field operators cannot use the admin edit route. [Shared catalogue/import/migration contract](./tournament-operations.md#place-registry-integration-2026-10-14-task-20261082).

The legacy generic result paths remain registered only to reject unsafe writes:

| Method | Path | DTO | Result |
|---|---|---|---|
| `POST` | `/api/v1/admin/fixtures/:fixtureId/result` | `RecordResultDto` | authenticated admin reaches the handler and receives `409 TOURNAMENT_RESULT_DERIVED_ONLY`; it creates no legacy result, Game revision, or event. |
| `DELETE` | `/api/v1/admin/fixtures/:fixtureId/result` | none | authenticated admin reaches the handler and receives `409 TOURNAMENT_RESULT_DERIVED_ONLY`; it deletes nothing. |

Tournament results are produced through the corresponding Game command/result-revision flow:
the normal tournament `end` command derives and submits the revision atomically, and generic
fixture result writes cannot bypass that append-only history. Fixture/scorer examples used by
tests are deterministic non-verified fixtures, never real tournament standings or player proof.

Admin create/update accepts `rulesText` up to 10,000 characters. `refundPolicyText` remains a separate field with a 2,000-character limit.

Tournament schedule stores a start datetime in `scheduledAt` and an optional end datetime in `scheduledEndAt`. Admin create/update rejects `scheduledEndAt` when it is earlier than the final `scheduledAt` with `400 TOURNAMENT_SCHEDULE_RANGE_INVALID`. `rosterDeadlineAt` is optional (`null` = no roster deadline; rosters stay editable while the tournament is roster-mutable). When both deadlines are set, admin create/update rejects a `rosterDeadlineAt` earlier than `registrationDeadlineAt` with `400 ROSTER_DEADLINE_BEFORE_REGISTRATION_DEADLINE` (equal is allowed). Update checks the merged values only when the request touches either deadline, so editing other fields of an existing tournament is not blocked. Public list/detail/admin responses include both fields; clients render a single date when `scheduledEndAt` is empty or the same calendar label, and a range when it spans multiple dates.

Tournament gender classification uses `genderCategory = mixed | male | female | null`. `null` means no gender split (shown to operators as 「구분 없음」): admin create may omit the field, and admin update (`PATCH /admin/tournaments/:id`) accepts an explicit `genderCategory: null` to clear a saved category, while omitting the field keeps the saved value. The four nullable mixed-roster bounds are `genderMinMale`, `genderMaxMale`, `genderMinFemale`, and `genderMaxFemale`. Bounds are stored only for `mixed`; changing a tournament to `male`, `female` or `null` clears them. Create/update rejects a minimum above its matching maximum, a combined minimum above `maxPlayers`, or an individual maximum above `maxPlayers` with `400 TOURNAMENT_GENDER_QUOTA_CONFIG_INVALID`. Public list items expose the category, while public/admin detail responses expose the category and all four bounds.

The admin creation surface is a single-screen form that collects only the fields needed to make a draft: sport, name, format, team count, gender, start, and registration deadline. It uses native `datetime-local` inputs and suggests registration deadline D-3 23:59 until the operator manually edits it; venue, roster deadline, participation requirements, prize, rules, and promotion are filled in afterwards on the 대회 정보 tab. After creation, the 대회 정보 tab edits one section at a time (기본 · 일정·장소 · 참가 · 경기 규칙 · 공개 화면 · 홍보) in a side sheet that reuses the same date, cover, prize-breakdown, and promotion-card components and sends only the fields that changed. On update, clearing an optional schedule, venue, bank, rules, or refund field sends `null` and persists the cleared state instead of silently omitting the field.

Admin-facing prize entry is text-first. `prizeSummary` is the public "상품 및 상금" display string and clients must render that text as entered instead of deriving `총 N원` or `최대 N원` copy from `prizePool`. `prizeBreakdown` accepts legacy delimiter-separated text and versioned categorized prize rows; public readers use the shared parser and grouped prize presentation. See [Categorized prize plans](#categorized-prize-plans).

Tournament promo cards are separate from prize fields and are edited in the 「홍보」 section sheet of the 대회 정보 tab. Admin update/create accepts independent home promo fields (`promoHomeEnabled`, `promoHomeTitle`, `promoHomeSubtitle`, `promoHomeImageUrl`, `promoHomeBadgeText`, `promoHomeDateText`, `promoHomeTeamsText`, `promoHomeLocationText`, `promoHomePrizeText`, `promoHomePriority`) and list promo fields (`promoListEnabled`, `promoListTitle`, `promoListSubtitle`, `promoListImageUrl`, `promoListBadgeText`, `promoListDateText`, `promoListTeamsText`, `promoListLocationText`, `promoListPrizeText`, `promoListPriority`); public list/detail responses include the same fields. `promoHomeEnabled` controls the home "오늘의 추천" tournament cards and `promoListEnabled` controls the tournament-list carousel. The home section shows only promos that accept registration right now (the registration gate — status, deadline, capacity — is open and `scheduledAt` has not passed); closed promos are dropped instead of staying as "모집 마감" cards. The same section also adds, without a promo toggle, the open regular league with the nearest registration deadline (`GET /tournaments?kind=league&status=open`, same gate) and the nearest recruiting friendly team match (`GET /team-matches?status=recruiting&kind=friendly&sort=recommended&limit=1`). Clients expose every enabled open tournament in ascending priority order (smaller numbers first), with the earliest `createdAt` first for ties. When a published `campaignSlug` exists, both promo surfaces link to `/tournaments/campaigns/:slug`; otherwise they link to the normal tournament detail. Promo images are uploaded through the shared upload endpoint first, then the returned URL is saved in the corresponding promo image field.

## Admin Announcement Endpoints

| Method | Path | Auth | Request | Response |
|---|---|---|---|---|
| `GET` | `/api/v1/admin/tournaments/:tournamentId/announcements` | active admin, read-only support allowed | path id | `{ items: V1AdminTournamentAnnouncement[] }` |
| `POST` | `/api/v1/admin/tournaments/:tournamentId/announcements` | mutation-capable admin | `CreateAnnouncementDto` | created announcement |
| `PATCH` | `/api/v1/admin/announcements/:announcementId` | mutation-capable admin | `UpdateAnnouncementDto` | updated announcement |
| `PATCH` | `/api/v1/admin/announcements/:announcementId/publish` | mutation-capable admin | empty body | updated announcement plus `alreadyPublished` |
| `DELETE` | `/api/v1/admin/announcements/:announcementId` | mutation-capable admin | path id | `{ id, tournamentId, deleted: true }` |

`UpdateAnnouncementDto` edits `title`, `body`, and `audience`. `publish=true` publishes a draft or keeps a published row published; `publish=false` clears `publishedAt` and removes the announcement from public tournament detail. Update and delete write admin action logs with `targetType=tournament_announcement`.

Tournament announcement `audience` values are `public`, `all_registered`, `confirmed_only`, and `waitlist`. `public` means the announcement is visible on public tournament detail to logged-out users as soon as it is published. Public tournament detail (`GET /api/v1/tournaments/:tournamentId`) returns only announcements where `audience=public` and `publishedAt` is not null; team-scoped announcement values are retained for admin operations and targeted follow-up delivery.

## Entry fee configured flag

The list (`GET /api/v1/tournaments`) and detail (`GET /api/v1/tournaments/:tournamentId`) responses include `entryFeeConfigured: boolean`. For regular leagues it is `entryFeeConfiguredAt != null` — `false` means the fee has not been set yet and clients must not show `entryFee: 0` as "무료". For regular tournaments it is always `true`. `entryFee` keeps its numeric type, and bank account fields are not part of either response. Registration screens read the amount from the registration's own `payment.amount` (the snapshot at submit time), not from the tournament's current `entryFee`.

## Registration Endpoints

| Method | Path | Auth | Request | Response |
|---|---|---|---|---|
| `POST` | `/api/v1/tournaments/:tournamentId/registrations` | user, team manager+ | `CreateRegistrationDto` | registration in `draft` |
| `GET` | `/api/v1/tournaments/:tournamentId/registrations/my-registration` | user | path ids | caller's latest registration |
| `GET` | `/api/v1/tournaments/:tournamentId/registrations/my-registration?scope=teams` | user, active team member | path ids | registrations for teams the caller belongs to |
| `GET` | `/api/v1/tournaments/:tournamentId/registrations/my-registrations` | user, active team member | path ids | registrations for teams the caller belongs to |
| `GET` | `/api/v1/tournaments/:tournamentId/registrations/:registrationId` | user, active team member | path ids | registration detail |
| `POST` | `/api/v1/tournaments/:tournamentId/registrations/:registrationId/submit` | user, team manager+ | `SubmitRegistrationDto` | paid entry: `awaiting_payment`; free entry: `payment_checking` with paid zero-amount payment |
| `POST` | `/api/v1/tournaments/:tournamentId/registrations/:registrationId/cancel-request` | user, team manager+ | `CancelRegistrationRequestDto` | `draft` becomes `cancelled`; active statuses become `cancel_requested` |
| `POST` | `/api/v1/tournaments/:tournamentId/registrations/:registrationId/cancel-request/withdraw` | user, team manager+ | empty body | `cancel_requested` returns to its saved previous status |

일반 대회와 정규 리그는 이 신청 경로를 공유한다. 신청은 둘 다 상태가 `open`(접수 중)이고 마감 전일 때만 받는다(2026-10-27 — 리그도 마감 시각만으로 열리지 않는다). 아니면 `409 TOURNAMENT_NOT_OPEN`, 마감이 지났으면 `409 REGISTRATION_DEADLINE_PASSED`이고 판정은 `src/tournaments/registration-window.ts` 하나다. 운영자 신청 관리도 같은 등록을 다룬다:

| Method | Path | Auth | Request | Response |
|---|---|---|---|---|
| `GET` | `/api/v1/admin/registrations` | active admin (owner/ops/support) | `scope? ('actionable'\|'all')`, `status?`, `kind? ('tournament'\|'league')`, `tournamentId?`, `q?`, `cursor?`, `limit? (1..100, 기본 30)` | `{ items: [{ ...registration, teamName, tournamentTitle, tournamentStatus, competitionKind, tournamentEntryFee, tournamentTeamCount, tournamentConfirmedCount, tournamentReservedCount, tournamentMinPlayers, tournamentRosterDeadlineAt }], summary: { total, actionableTotal, awaitingPayment, paymentChecking, paid, cancelRequested, confirmed, waitlisted }, pageInfo: { hasNext, nextCursor } }` — 삭제되지 않은 대회·정규 리그 통합 신청·입금 심사함(기본 `scope=actionable`은 `awaiting_payment`·`payment_checking`·`paid`·`cancel_requested`, `scope=all`은 `draft` 제외). `tournamentTeamCount`는 대회 `teamCount`, 리그 `maxTeams ?? null`, `tournamentReservedCount`는 `CAPACITY_HOLD_STATUSES` 합계 |
| `GET` | `/api/v1/admin/registrations/pending-count` | active admin (owner/ops/support) | — | `{ count }` — 삭제되지 않은 대회·정규 리그 전체의 처리 대기 신청 건수(레거시 개별 배지 집계; 셸은 `/api/v1/admin/shell-badges` 사용) |
| `POST` | `/api/v1/admin/registrations/confirm-payments` | owner/ops admin | `{ registrationIds: uuid[1..100], note? }` | `{ confirmedIds: string[], failed: [{ registrationId, code, message }] }` — 통합 심사함 일괄 입금 확인(정렬된 부모 대회 `FOR UPDATE` 잠금, 벌크 `updateMany` + 감사/상태 로그 `createMany`, 부분 실패 안전 처리) |
| `GET` | `/api/v1/admin/tournaments/:tournamentId/registrations` | active admin | `status?`, `cursor?`, `limit?` | `items`, `pageInfo: { hasNext, nextCursor }` |
| `POST` | `/api/v1/admin/tournaments/:tournamentId/registrations` | owner/ops admin | `{ teamIds: uuid[1..64], sourceTournamentId? }` | `{ added: [{ registrationId, teamId, teamName, playerCount, rosterSource, skippedPlayerCount }], alreadyRegisteredTeamIds }` — 신청 없이 `confirmed`·`entrySource: seeded` 로 추가. 대회 전용(리그는 404), 종료·취소 대회·종목 불일치·정원 초과는 409, 전부 성공하거나 전부 실패. 명단은 `sourceTournamentId` 의 같은 팀 명단 중 현재 팀원, 없으면 실명 있는 현재 팀원 |
| `GET` | `/api/v1/admin/tournaments/:tournamentId/discipline` | **플랫폼 어드민(owner·ops·support) 전용** — 대회 스태프·팀 역할은 `403 PERMISSION_DENIED`. 리그 id 도 같은 경로 | — | `{ competitionId, title, kind: TOURNAMENT\|LEAGUE, rules: { yellowAccumulationLimit, redCardSuspensionMatches } \| null, summary: { suspended, imminent, withCards }, players[] }`. `rules` 가 null 이면(정지 규정 둘 다 꺼짐) `players` 는 빈 배열. `players[]` = `{ userId, displayName, realName?, teamId, teamName, status: SUSPENDED\|IMMINENT\|CARDS, yellowTotal, redTotal, remainingMatches, reason, nextGame: { teamMatchId, gameId, startAt, opponentName } \| null }` — 정지 중 → 경고 임박 → 카드만 받은 순, 팀·이름순. 판정은 경기 명단과 같은 `evaluateSuspension` 이고 각 팀의 다음 경기(아직 시작하지 않은 가장 이른 경기)가 기준이다. 남은 경기가 없는 팀은 `nextGame: null` 이고 카드 누적만 싣는다(`CARDS`). 카드 기록이 없는 선수와 계정 없는 참가자는 싣지 않는다. |
| `PATCH` | `/api/v1/admin/registrations/:registrationId/confirm` | owner/ops admin | `{ decision: 'confirm' \| 'waitlist', note? }` | registration; already at the target status adds `alreadyProcessed: true` |
| `PATCH` | `/api/v1/admin/registrations/:registrationId/reject-cancel` | owner/ops admin | empty body | restored registration |

신청 목록은 `createdAt` 내림차순 cursor 페이지네이션이고 `limit`은 1~50(기본 20)이다.
`waitlisted`도 기존 상태 필터로 조회하며 `note`는 선택 문자열(최대 500자)이다.
정원 때문에 자동 대기 등록을 만들거나 신청 실패를 성공으로 돌려주지 않는다. 확정·대기 처리의
허용 진입 상태는 `payment_checking`·`paid`·`waitlisted`다. 대기에서 확정할 때도 서버가 현재
정원을 확인하며 `409 TOURNAMENT_CAPACITY_FULL`이면 대기 등록을 보존한다.

`cancel-request` stores the status that existed before `cancel_requested`. It is rejected with `409 TOURNAMENT_ENDED` (registration unchanged) when the tournament or league is `completed` or `cancelled` — terminal states have nothing left to cancel; this applies to `draft` registrations too. Other non-cancellable registration statuses keep returning `409 REGISTRATION_NOT_CANCELLABLE`. `cancel-request/withdraw` is allowed only while the registration status is `cancel_requested`; it clears `cancelRequestedAt`, `cancelReason`, and the stored previous status after restoring the registration.

Registration responses carry `cancelReason` (the team's reason from `cancel-request`), `adminCancelReason` (the reason an admin gave when processing the cancellation) and `cancelOutcome` (`approved` when an admin accepted a `cancel_requested` registration, `rejected` when an admin turned down a registration that had no cancel request, `null` for a draft the team cancelled itself and for rows older than the column). `PATCH /admin/registrations/:registrationId/cancel` writes the admin reason and outcome without touching `cancelReason`; the regular-league `400 LEAGUE_CANCEL_REASON_REQUIRED` applies only to a rejection, not to approving a team's own cancel request.

`cancel-request/withdraw` re-reads the tournament under a row lock before restoring the registration, so it can reject after the outer checks passed. **Three** conflicts are possible there:

| code | when | what the client should do |
|---|---|---|
| `409 TOURNAMENT_STATE_CHANGED` | the tournament is no longer reachable on the tournament surface at that moment (deleted, or its kind moved off the surface) | refresh and retry — **not** a dead link |
| `409 TOURNAMENT_ALREADY_CANCELLED` | the tournament was cancelled meanwhile | refresh; the withdrawal can never succeed now |
| `409 TOURNAMENT_CAPACITY_FULL` | the restored status holds a slot and other reservations already fill the ordinary tournament's `teamCount` or a regular league's non-null `maxTeams` | refresh; retrying only helps if a slot is freed or the operator raises/removes the league cap |

The first two mean *the tournament changed while the request was in flight* — not *the tournament does not exist*, which is a `404 TOURNAMENT_NOT_FOUND` from the entry check. The third is different in kind: the tournament is fine, but **someone else took the slot this registration gave up**, so a withdrawal must not push the tournament over its limit. Retrying without a freed slot returns the same `409`.

`POST /registrations` is resumable for the same tournament/team while the existing registration is still `draft`. This covers users leaving the apply flow before final submit; the endpoint returns the existing draft instead of `ALREADY_REGISTERED`. A saved draft does not reserve a slot, so it can still be read after capacity fills, provided the registration-window, team-permission and sport checks pass. Final submit rechecks capacity under the tournament row lock and returns `409 TOURNAMENT_CAPACITY_FULL` while full; resuming the draft does not promise admission.

Registration create and submit both require the team's current `sportId` to match the tournament `sportId`. A mismatch is rejected with `409 TEAM_SPORT_MISMATCH`; clients must only offer same-sport teams as new registration candidates. Submit repeats the check so a saved draft cannot bypass a later team or tournament sport change.

Team admission uses only `V1TeamProfile.genderRule`: male divisions reject female teams (`여`), female divisions reject male teams (`남`), and every division rejects missing/unrecognized team gender settings. `성별 무관` teams (including stored aliases `무관`/`any`) may apply to every division; male and female teams may both apply to mixed/unset divisions. Member profile genders never override the team setting. Registration create (new/reactivated), submit under the tournament row lock, and admin confirm share this gate (`409 TEAM_GENDER_INELIGIBLE`); existing registrations remain readable and waitlist decisions are unchanged. Example: `여성부 대회에는 남성팀이 신청할 수 없어요.` Missing settings explain how to set the team gender. Leagues use `리그`, operator actions use `참가`. Individual roster eligibility, quotas, sport, deadlines, capacity and permissions remain unchanged; an empty roster or one below `minPlayers` is still accepted at submit.

Registration uniqueness is `tournamentId + teamId`. If the database still has an older user-scoped or tournament-scoped unique index, creating another team registration may fail with `409 TOURNAMENT_REGISTRATION_UNIQUE_SCOPE_MISMATCH`; apply the v1 tournament registration team-unique migration before treating the API as ready.

Tournament registration ownership is team-scoped, not user-singleton. A user can belong to multiple teams, so `my-registrations` is the canonical frontend entry point for "내 신청 보기"; it returns every registration for the tournament where the caller has active membership on the registered team. `my-registration?scope=teams` remains an equivalent compatibility route, and plain `my-registration` remains for backward compatibility with one caller-created registration. Create, submit, cancel, and roster mutations remain owner/manager-only.

`GET /tournaments/:id` is anonymous and never returns bank account fields. For a bank-transfer registration whose payment is still `ready`, the guarded registration response includes `paymentInstructions: { bankName, bankAccount, bankHolder }`. The field is `null` for drafts, PG payments, completed/cancelled/refunded payments, and registrations the caller cannot access. The apply and `/tournaments/:id/my` surfaces must render account details only from this authorized registration contract.

Submission repeats the paid-tournament account invariant under the tournament row lock. A paid `bank_transfer` submission with missing bank details is rejected with `409 TOURNAMENT_PAYMENT_INSTRUCTIONS_MISSING` before the registration enters `awaiting_payment`, so the two-hour payment-expiry clock never starts without usable instructions.

`SubmitRegistrationDto.termsDocumentIds` is the accepted current managed-document UUID list. The service rejects stale IDs and missing required current documents before the registration transaction. In the same transaction as the legacy agreement booleans and payment row, it appends verified `web` consent events with registration/team/applicant provenance; unchecked optional documents become `not_accepted`. The four legacy boolean columns remain populated from the canonical tournament policy codes for compatibility.

Public tournament list/detail responses include both `confirmedCount` and `pendingPaymentCount`.
`pendingPaymentCount` counts registrations in payment-stage statuses (`awaiting_payment`,
`payment_checking`, `paid`); these and `confirmed` reserve capacity across all entry sources,
including operator-seeded and promoted teams. `draft`, `submitted`, `waitlisted`,
`cancel_requested` and `cancelled` do not reserve capacity.

정원은 일반 대회의 `teamCount`, 정규 리그의 `maxTeams`로 판정한다. 리그의 `maxTeams`가
`null`이거나 미설정이면 무제한이고, 선수 명단 `maxPlayers`·대진 템플릿 `teamCount`·현재
등록 수로 대신 채우지 않는다. `/tournaments` 목록은 정규 리그 항목에 `maxTeams`를 싣고
`teamCount`를 생략한다. 단건 상세는 리그에도 기존 `teamCount`·`minPlayers`·`maxPlayers`를
유지하며 `maxTeams`를 추가하므로, 클라이언트는 `kind`를 보고 참가팀 정원을 선택해야 한다.
카드 목록에는 `maxPlayers`가 없다.

`POST /registrations`의 신규 초안 생성·취소 신청 재활성화와
`POST /registrations/:registrationId/submit`은 현재 점유가 유한 정원에 도달했으면
`409 TOURNAMENT_CAPACITY_FULL`로 거절한다. 초안 생성은 자리를 예약하지 않으며,
같은 팀의 기존 초안 조회·재개는 정원이 찬 뒤에도 허용한다. 제출은 대회 행을 잠근 뒤 정원·점유와
신청 마감·상태를 다시 확인하고 결제/등록을 같은 트랜잭션에 저장한다. 확정·대기 승격,
팀의 취소 요청 철회, 운영자의 취소 요청 거부(잔류), 리그 직접 팀 추가도 같은 행 잠금 아래
점유를 다시 센다. 자기 등록이 이미 점유한 자리는 확정 시 중복 계산하지 않는다.

정규 리그 설정 저장에서 점유보다 작은 `maxTeams`를 보내면
`409 LEAGUE_CAPACITY_BELOW_OCCUPANCY`다. 공개 응답의 `confirmedCount + pendingPaymentCount`는
화면 안내에 사용하고, 최종 판단은 저장 트랜잭션의 현재 점유다. MSW 정원 fixture는 웹의
유한 정원·무제한·오류 표시에 쓰며 실제 PostgreSQL 경합이나 alpha 검증을 대신하지 않는다.

## Roster Endpoints

| Method | Path | Auth | Request | Response |
|---|---|---|---|---|
| `GET` | `/api/v1/tournaments/:tournamentId/registrations/:registrationId/players` | user, active team member (owner/manager, and a member's own row, also get personal info) | path ids | roster players (each with `personalInfoVisible`) and `belowMinimum` — see Roster Read Contract |
| `POST` | `/api/v1/tournaments/:tournamentId/registrations/:registrationId/players` | user, team manager+ | `AddPlayerDto` | created or restored player — 재추가의 경기 명단 반영은 아래 비동기 계약 참고 |
| `PATCH` | `/api/v1/tournaments/:tournamentId/registrations/:registrationId/players/:playerId` | user, team manager+ | `UpdatePlayerEligibilityDto` | updated player |
| `PATCH` | `/api/v1/tournaments/:tournamentId/registrations/:registrationId/players/:playerId/roster-settings` | user, team manager+ | `UpdatePlayerRosterSettingsDto`: optional `jerseyNumber` (integer 0–99 or null), optional boolean `goalkeeper`; at least one field required | updated player and `goalkeeper`; does not change eligibility |
| `DELETE` | `/api/v1/tournaments/:tournamentId/registrations/:registrationId/players/:playerId` | user, team manager+ | path ids | removed player |
| `GET` | `/api/v1/admin/registrations/:registrationId/players` | active admin | path id | admin roster detail including stored `realName`, current nullable `nickname`, gender snapshot, current phone, `isTeamCaptain`, captain-first ordering, and minimum check |
| `GET` | `/api/v1/admin/registrations/:registrationId/players/export` | active admin | path id | `{ filename, csv }` team roster export — columns `realName,birthDate,gender,eligibility,nickname,jerseyNumber,phone,verificationMethod,verifiedAt` (`phone` hyphenated `010-1234-5678` so Excel keeps the leading 0; blank when unset or the account is deleted; `verificationMethod` raw enum and `verifiedAt` KST `YYYY-MM-DD`, blank before an admin ruling — MD-QA #192); audit `player.export` (targetType `tournament_registration`, row count only) |
| `GET` | `/api/v1/admin/tournaments/:tournamentId/players/export` | active admin | path id (tournament or league) | `{ filename, csv }` full roster for Excel, split into **team blocks**: 3 summary lines (title · KST download time · team/player counts), then per registration (except `draft`/`cancelled`, registration order) a blank line + `[n] 팀명 · 신청 상태 · N명|명단 미등록` title row + Korean header `순번,등번호,이름,생년월일,성별,선출 여부,닉네임,비고,전화번호,확인 방법,확인일` + player rows (jersey asc, nulls last; Korean labels for status/gender/eligibility — `needs_review` is `확인 중`, the same label as the web; `팀장` in 비고; 전화번호 formatted like the team export, blank when unset/deleted; 확인 방법 Korean method label and 확인일 KST `YYYY-MM-DD`, blank before an admin ruling). Filename `<title>_전체명단_<YYYYMMDD>.csv`; audit `player.export` (targetType `tournament`, row count only); `404 TOURNAMENT_NOT_FOUND` |
| `PATCH` | `/api/v1/admin/players/:playerId/eligibility` | owner/ops admin or assigned tournament director | `UpdatePlayerEligibilityDto`: `eligibilityStatus`, `verificationMethod` (`joinkfa`·`certificate`·`self_presented`·`self_declared`·`other`; **required** for `non_pro`/`pro`), optional `note` (≤500) | updated player; server sets `eligibilityVerifiedAt`/`eligibilityVerifiedByUserId`; audit `player.eligibility` with the full evidence in `beforeJson`/`afterJson`; `400 ELIGIBILITY_METHOD_REQUIRED`. See "선출 여부 판정 근거" below |
| `POST` | `/api/v1/admin/players/:playerId/eligibility/carry-over` | owner/ops admin or assigned tournament director | `CarryOverPlayerEligibilityDto { sourcePlayerId }` | copies a previous ruling of the **same user account** from another competition roster; `400 ELIGIBILITY_PREVIOUS_RULING_NOT_FOUND` |
| `PATCH` | `/api/v1/tournaments/:tournamentId/registrations/:registrationId/players/:playerId/self-declaration` | user, **the roster row's own account only** | `SelfDeclarePlayerEligibilityDto { selfDeclaredStatus: non_pro\|pro, consent: true }` | `{ id, selfDeclaredStatus, selfDeclaredAt }`; `403 PERMISSION_DENIED` (not the row owner), `409 ELIGIBILITY_ADMIN_REVIEWED`, `409 SELF_DECLARATION_CLOSED` (cancelled registration or closed competition) |

## Player Add Contract

`POST /players` only accepts an active member of the registration team.

`AddPlayerDto.goalkeeper` is an optional boolean (not null); omitted means `false`. Create and restore persist the selected value in the existing `V1TournamentPlayer.goalkeeper` column in the same transaction. The response includes `goalkeeper` (boolean). The existing roster-resync outbox applies it to unstarted tournament/league games; started games keep their snapshots. In the add-player UI it is labelled **골키퍼(GK)로 등록해요**. The read-only gender field comes from the selected member profile and is never submitted as client-authored gender. Existing profile/gender eligibility and roster permission/lock/deadline gates are unchanged.


The service reads the selected member's profile and phone from the team membership user record. A member can be added only when all required source fields exist:

- `profile.displayName` as real name
- `profile.birthDate`
- `user.phone`

If any required source field is missing, the API rejects the request with `400 PLAYER_REQUIRED_PROFILE_MISSING`. The message names exactly the missing fields and where they are filled (for example `이 팀원의 프로필에 생년월일·휴대폰 번호가 없어 선수로 등록할 수 없어요. 팀원이 마이 > 프로필 수정에서 입력하면 등록할 수 있어요.`), and the candidate list reason is `<fields> 미입력`. `PLAYER_PHONE_NOT_VERIFIED` likewise tells the member to finish phone verification in profile edit.

The stored roster snapshot uses the server-side member profile values for `realName`, `birthDateSnapshot`, and nullable `genderSnapshot`; clients must not treat editable form values as the source of truth. Gender accepts the profile contract values `male` and `female`. A `mixed` tournament requires a profile gender when a player is added; missing gender is rejected with `400 PLAYER_REQUIRED_PROFILE_MISSING`. Legacy or non-mixed roster snapshots may still be `null` and are shown as `미등록`.

`POST /api/v1/admin/registrations/:registrationId/roster-lock` locks the registration row and validates a mixed tournament's active-player `genderSnapshot` counts in the same serializable transaction. A violated minimum or maximum returns `409 TOURNAMENT_GENDER_QUOTA_NOT_MET` with `details.male` and `details.female`, each containing `count`, `min`, `max`, and `ok`; the roster remains unlocked. Male/female tournament categories are labels only and do not enforce a player-gender match.

### 참가 선수 재추가와 경기 명단 반영

제외했던 동일 선수를 같은 참가 신청에 다시 추가하면, 등록 트랜잭션에서 그 대회·리그/팀/선수의 활성 경기별 `EXCLUDE` ID를 포착한다. 이때 `SCHEDULED`이고 공식 결과가 없으며 취소·삭제되지 않은 경기의 조정만 담아 `COMPETITION_ROSTER_RESYNC`의 `competitionPlayerReadded` 대상으로 남긴다. 응답은 복구한 참가 선수이며, 경기 명단 재계산은 후속 워커가 처리한다.

워커는 기존 경기 잠금을 얻은 뒤 [경기 명단의 시작 전 범위](games.md), 현재 팀·사이드, 공식 결과 없음 조건을 다시 확인한다. 그 범위에서 포착한 ID와 선수·팀·사이드가 모두 일치하는 활성 제외만 `revokedByRole=SYSTEM`으로 되돌리고 유효 명단을 다시 계산한다. 조정 행과 되돌리기 이력은 보존한다. 포착 목록에 없는 새 제외 ID, 다른 선수·팀·대회·리그의 조정, 이미 시작·종료·취소된 경기와 공식 결과 이력은 바꾸지 않는다. 최종 출전 여부에는 현재 결장·출전정지 등 나머지 명단 규칙도 적용된다.

## 선출 여부 판정 근거 (MD-QA #192)

선출 기준은 대회마다 다르므로 코드에 등급·기간을 넣지 않는다. 화면 문구는 사용자 확정(2026-11-11) **"KFA 등록 이력(JoinKFA)으로 확인하고, 세부 기준은 대회 요강을 따라요."** 이고, Teameet 은 JoinKFA 와 **링크로만** 이어진다 — 서버·클라이언트 어디서도 joinkfa.com 에 요청을 보내지 않는다(공식 API 없음, robots.txt 전면 차단). 화면은 루트 `https://www.joinkfa.com` 을 새 탭(`rel="noopener noreferrer"`)으로 열고 "Teameet은 JoinKFA에 선수 정보를 보내지 않아요." 를 함께 적는다. KFA 로고는 쓰지 않는다. 증빙 파일 업로드도 없다(텍스트 메모까지만).

**증명서 위치 안내**(MD-QA #192 후속): 팀장·선수 기준 안내(`EligibilityCriteriaHelp` — 팀장 명단 수정·경기 명단·본인 신고 카드)와 어드민 명단 모달 하단·선출 판정 패널에 같은 한 줄 **"선수 본인이 JoinKFA에 로그인한 뒤 상단 '증명서 → 증명서 신청'에서 경력·실적 증명서를 받을 수 있어요."** 를 보여 준다(`JOINKFA_CERTIFICATE_GUIDE`, `apps/v1_web/src/components/tournaments/player-eligibility.tsx`). 메뉴 경로는 2026-11-11 joinkfa.com 실측이고 회원 전용(비로그인 시 "회원전용 페이지입니다.")이라 선수 본인만 발급한다. KFA 쪽 메뉴가 바뀌면 이 문구만 고친다 — 링크는 여전히 루트 주소만 열고, 하위 경로로 딥링크하지 않는다.

`V1TournamentPlayer` 의 nullable 컬럼(마이그레이션 `20261111090000_v1_tournament_player_eligibility_evidence`, expand-only):

| Column | Writer | Meaning |
|---|---|---|
| `eligibilityVerificationMethod` | admin/director ruling, carry-over | `joinkfa` · `certificate`(경력·실적 증명서) · `self_presented`(본인 화면 제시) · `self_declared`(본인 신고만) · `other` |
| `eligibilityVerifiedAt` / `eligibilityVerifiedByUserId` | server, on ruling | 확인일과 확인한 사람의 **사용자 계정**(대회 운영자는 `V1AdminUser` 행이 없어 사용자 FK, `ON DELETE SET NULL`) |
| `selfDeclaredStatus` / `selfDeclaredAt` | the player (self-declaration) | 본인 신고(`non_pro`·`pro`). 판정(`eligibilityStatus`)을 바꾸지 않는 참고 기록 |

- **판정**(`PATCH /admin/players/:playerId/eligibility`): `note` 는 **보낸 경우에만** 덮어쓴다(생략하면 기존 메모 유지, 빈 문자열은 지우기). 예전에는 생략 시 `null` 로 지워졌다. `needs_review` 로 되돌리면 확인일·확인자를 비운다. 감사 로그(`player.eligibility`)는 판정 여부의 정본이라 되돌려도 팀장 잠금은 유지된다.
- **이전 판정 이어 쓰기**: 어드민 명단 응답(`GET /admin/registrations/:registrationId/players`)의 판정 전 선수에게 `previousEligibilityRuling { sourcePlayerId, eligibilityStatus, verificationMethod, verifiedAt, competitionId, competitionTitle }` 가 실린다 — **같은 `userId`** 의 다른 명단 행 중 `eligibilityVerifiedAt` 이 있는 가장 최근 판정이다. 이름·생년월일로 사람을 추정하지 않는다. 근거 컬럼 이전의 판정(감사 로그에만 있음)은 확인 방법을 모르므로 대상이 아니다. 자동 적용하지 않고, 운영자가 `POST …/eligibility/carry-over` 를 눌러야 판정·확인 방법이 복사되고 메모가 `이전 대회(<대회명>) 판정 유지` 가 된다. 확인일·확인자는 누른 사람이고 감사 `afterJson.carriedOverFromPlayerId` 에 원본이 남는다.
- **어드민 명단 응답 추가 필드**: `eligibilityAdminReviewed`, `eligibilityVerifiedByName`(확인자 프로필 닉네임), `previousEligibilityRuling`, 그리고 위 근거·본인 신고 필드 전부.
- **본인 신고**: 명단 행의 계정 주인만 부를 수 있다(팀장·매니저도 대신 못 한다). 허위 신고 고지 동의(`consent: true`) 필수, 운영진 판정 뒤에는 `409 ELIGIBILITY_ADMIN_REVIEWED`. 어드민 화면은 판정 전이면 "팀장 선택"과 "본인 신고"를, 판정 뒤면 판정과 본인 신고를 나란히 보여 주고 다르면 표시한다(판정 뒤에는 팀장 선택이 판정으로 덮여 남지 않는다).

## Roster Read Contract

`GET /tournaments/:tournamentId/registrations/:registrationId/players` is open to every active member of the registration team, but what each row carries depends on the caller's team role. The rule is evaluated per row and each player carries `personalInfoVisible` (there is no top-level flag):

| Caller | Row | `realName` / `birthDateSnapshot` / `genderSnapshot` | `eligibilityNote` | `personalInfoVisible` |
|---|---|---|---|---|
| team `owner`, team `manager` | every row | stored snapshot values | stored value | `true` |
| team `member` | the caller's own row | stored snapshot values | `null` | `true` |
| team `member` | any other row | `null` (keys stay in the response) | `null` | `false` |

MD-QA #192 evidence fields follow the same lines: `eligibilityVerificationMethod` and `eligibilityVerifiedAt` follow `eligibilityNote` (owner/manager only), `selfDeclaredStatus`/`selfDeclaredAt` follow the personal-info line (owner/manager and the caller's own row). Every row also carries `eligibilityAdminReviewed` (boolean, true once an admin/director ruling exists — status badges are visible to all members) and `isViewer` (true only on the caller's own row). The verifier's identity is never sent on this endpoint.

The own-row exception matches `GET /teams/:teamId/members`, which also shows a member their own details. `eligibilityNote` is the admin review memo, so a member never gets it, even on their own row. Every caller gets `nickname` (the profile nickname, `null` when the profile is gone — never replaced with the real name), `jerseyNumber`, `userId`, `eligibilityStatus`, `addedAt` and `removedAt` on every row. `displayName` uses the same public name as the game roster: profile nickname → profile displayName → `팀원`; it never falls back to the registration realName. The UI orders players by jersey number (null last), displayName (ko), then userId. Clients must use the row's `personalInfoVisible`, not a `null` birth date, to tell "hidden" from "not entered". The caller's role is read with an active membership of an active, non-deleted registration team; a non-member, a former (`left`/`removed`) manager, or a manager of a suspended/deleted team gets `403 PERMISSION_DENIED` and no roster is read.

Endpoints that return a team's real names or birth dates and who can call them: `POST`/`PATCH`/`DELETE` under the same prefix are team manager+ only; every `/admin/...` player endpoint (list, export, tournament export, eligible-players, eligibility, add, remove) requires an active admin; `GET /teams/:teamId/members` already returns `realName`, `phone`, `birthDate`, `gender` as `null` to a plain member (except their own row). The public tournament detail roster carries `jerseyNumber` and `nickname` only.

Admin roster reads use the dedicated `/admin/registrations/:registrationId/players` endpoint. They must not reuse the team-member endpoint because active admins are not necessarily members of the registered team. Owner, ops, and support admins may read the roster; eligibility mutation remains owner/ops-only.

The admin-only roster response keeps the submitted `realName` snapshot and joins the player's current `user.profile.nickname` as nullable `nickname`, so admins can distinguish the registered real name from the player's current display name. When the profile is gone or either the user or profile has a recorded `deletedAt`, `nickname` is `null`; anonymized deletion identifiers are not displayed as current nicknames. It is never replaced with `realName` or `displayName`. Nickname changes are reflected on the next roster read without changing the stored real name. The public tournament detail roster remains `jerseyNumber` + `nickname` only, with no real-name fallback.

The admin-only response also joins the player's current `user.phone` as nullable `phone` for operational contact. This is not a roster-time snapshot and is not exposed by the team-member roster endpoint.

The admin response derives `isTeamCaptain` from the registration team's canonical `ownerUserId`. When that owner is present in the submitted roster, the response places them first; other players retain their existing `addedAt` order. The admin modal renders a `팀장` badge next to that player.

`PATCH /players/:playerId` is available only before `rosterLockedAt`. It lets team managers correct the player's `eligibilityStatus` only (`UpdateTeamPlayerEligibilityDto` — `verificationMethod`/`note` are rejected as non-whitelisted, so a team cannot write admin evidence). After an admin ruling it returns `409 ELIGIBILITY_ADMIN_REVIEWED`. The already stored roster snapshots (`realName`, `birthDateSnapshot`, `genderSnapshot`) are not refreshed by eligibility edits, and the current member profile/phone is not revalidated on this path.

`PATCH /players/:playerId/roster-settings` is shared by league and tournament participant management, including before fixtures exist. It checks the registration's team manager permission, then rechecks competition status, cancellation, roster lock, deadline/override and active player ownership under the registration lock. Omitted fields are preserved; `jerseyNumber: null` clears the number. Duplicate numbers reject the whole player update. GK changes produce an operation audit and enqueue the existing competition-team roster resync for unstarted games; completed match snapshots remain unchanged. Empty input returns `400 ROSTER_SETTINGS_EMPTY`. Roster reads expose the common `goalkeeper` flag (legacy null is shown as false).

All team roster mutations lock the registration row and re-read `rosterLockedAt`, registration status, tournament roster deadline, and `rosterDeadlineOverrideAt` inside the same transaction as the player write. A concurrent admin lock or deadline-override revocation wins before a later player mutation can commit.


## 12강·8강 수동 결선 (2026-10-04)

- `CreateGroupDto.phase`: `group | round16 | round12 | quarter | semi | final | third_place`.
- `POST /admin/tournaments/:id/group-teams`의 `isBye?: boolean`은 명시적인 12강 부전승이다. 생략하면 false. 다른 단계에서 true는 `BYE_PHASE_INVALID`(400).
- 12강은 최대 12팀·부전승 최대 4팀이며 초과는 `ROUND12_CAPACITY`(409). 기존 12강 경기에 배정된 팀의 부전승 지정 및 부전승팀을 같은 단계 경기로 추가/수정하면 `BYE_TEAM_HAS_MATCH`(409).
- 관리자/공개 `groups[].groupTeams[].isBye`는 저장된 명시적 부전승을 전달한다. 공개 여부와 팀 신원 공개 게이트는 기존 정책을 유지한다.
- 관리자 자동 생성은 12팀/부전승 4팀 편성 시 나머지 8팀의 4경기를 생성한다. 부전승에는 TeamMatch/Game/점수를 만들지 않는다. 8강 슬롯은 기존처럼 관리자가 직접 배정한다.
- 예선 종료 자동 생성·부전승팀 자동 8강 배정·신규 진출 연결 API는 이번 계약에 포함하지 않는다.

### 경기별 진출 연결 (12강·8강·4강)

- `PATCH /admin/fixtures/:fixtureId/bracket-sources`: 인증 + mutation admin 필요. `{ homeSourceFixtureId?: UUID | null, awaySourceFixtureId?: UUID | null }`. 생략한 쪽은 유지, null은 해제. 결과 `{ fixtureId, bracketSources }`. 감사 action은 `tournament.bracket.sources.update`.
- source는 같은 대회의 바로 이전 group.phase: round16 또는 round12 → quarter → semi → final(16강과 12강은 둘 다 8강의 앞 단계, 한 대회에 함께 쓰지 않는다). third_place는 semi의 LOSER. 다른 단계·같은 소스를 양쪽에 쓰면 400 `BRACKET_SOURCE_PHASE_INVALID`/`BRACKET_SOURCE_INVALID`.
- 연결 자리는 팀이 미정이어야 함(409 `BRACKET_SOURCE_SLOT_ASSIGNED`). 하나의 source+outcome은 하나의 target만 허용(409 `BRACKET_SOURCE_ALREADY_LINKED`). 현재/기존/신규 source 모두 Game SCHEDULED + TeamMatch matched + official revision 없음 + 1차전이어야 함(409 `BRACKET_SOURCE_LOCKED`).
- 참가팀 변경은 연결된 자리에 409 `BRACKET_SOURCE_SLOT_LINKED`; 먼저 연결 해제 후 직접 배정. 경기 삭제는 시작 전만 허용하며 미정 다음 경기 연결은 해제하고 배정/시작된 다음 경기가 있으면 거절한다.
- 결과 확정 후 팀 배정은 기존 canonical advancement projection의 책임. 새 endpoint는 기록/점수를 만들거나 이미 끝난 경기의 결과를 추정하지 않음.
- 공개 상세 `fixtures[].bracketSources`와 관리자 bracket fixture에 `[{ fixtureId, outcome: WINNER|LOSER, side: HOME|AWAY }]`를 반환. 대진표 비공개 게이트와 source 삭제 필터 유지. 공개되지 않은 대회에는 fixture 및 연결 전체를 노출하지 않음.
- 부전승 선은 round12 groupTeam.isBye + quarter 슬롯의 같은 registrationId로 렌더. 별도 경기·가짜 승점 없음. 연결이 없는 수동 대진은 번호 순서로 추정하지 않음.


### 진출 연결 동시성 보호 (2026-10-05)

- 연결 PATCH는 잠금 전에 동일 대회·이전 단계 출처를 검증하고, 결과 확정과 동일하게 출처 Game → 대상 Game 순서로 잠급니다. 단계 사이에는 UUID순 잠금을 사용하지 않습니다.
- 명단 재계산은 Game UUID순으로 잠그되 `NOWAIT`를 사용합니다. 출처→대상 순서의 결과 확정·대진 PATCH가 Game을 점유하면 명단 트랜잭션 전체를 롤백하고 `COMMAND_CONCURRENCY_CONFLICT`(409)를 반환합니다. 결과 명단 워커는 기존 outbox 재시도로 돌아가며, 양 경로가 서로의 Game을 기다리는 교착을 만들지 않습니다.
- 팀 변경 PATCH의 `BRACKET_SOURCE_SLOT_LINKED`(409)는 대상 Game/Details 잠금 후 최신 배정 ID와 비교합니다. 최초 조회 뒤 결과 확정으로 승자가 배정된 자리를 과거 `null`로 덮어쓸 수 없습니다. 현재 배정과 같은 ID를 보내거나 장소·일정만 바꾸는 요청은 허용됩니다.
- 공개 3·4위전의 미정 슬롯도 저장된 LOSER 출처를 `4강 N경기 패자`로 표시합니다.
### 라운드별 부전승 직접 등록 (2026-10-05)

- `POST /admin/tournaments/:tournamentId/byes`: 인증 + mutation admin. 입력 `{ groupId: UUID, registrationId?: UUID | null, byeId?: UUID, sortOrder: integer(0..7) }`, 반환은 groupTeam. 감사 action `tournament.bracket.bye.save`.
- 그룹 phase로 12강·8강·4강을 구분한다. 팀 미정은 registrationId 생략/null로 저장하며, 팀을 선택하면 해당 대회의 confirmed 등록이어야 한다. 홈·어웨이 또는 경기 생성 없이 저장한다. byeId를 보내면 해당 조의 기존 부전승 id와 위치를 유지하며 팀 배정/미정 전환/위치 수정을 저장한다. byeId 생략 시 새 자리 생성 또는 기존 일반 배정을 변환한다.
- 템플릿이 만든 12강 BYE 자리(`V1TournamentSlot kind=BYE`, position 1~4 ↔ sortOrder 0·3·4·7)에 연결된 부전승은 같은 위치에서 팀을 바꾸거나 `registrationId: null` 로 비우는 요청을 자리 배정 트랜잭션(`assignSlotInTx`)에 위임한다 — 자리 `registrationId`·부전승 행·8강 홈 사이드가 함께 바뀌고 응답 형태는 그대로다. 위치를 옮기는 요청, 그리고 `DELETE /admin/group-teams/:id` 로 연결된 부전승 행을 지우는 요청은 `409 SLOT_LINKED`(삭제는 위치 자체를 없애 자리↔위치 대응을 깨므로 위임하지 않고 거절하며, 비우기는 수정 요청이 맡는다). 자리에 연결되지 않은 부전승은 기존 동작 그대로다.
- 정원/부전승 상한: 64강 64/32, 32강 32/16, 16강 16/8, 12강 12/4, 8강 8/4, 4강 4/2. 초과 `409 BYE_CAPACITY`; group/final/third_place는 `400 BYE_PHASE_INVALID`. v2 확장으로 64·32·16강 부전승도 허용한다.
- 다른 조의 같은 단계 부전승 중복 `409 BYE_ALREADY_IN_ROUND`; 같은 단계 경기 참가 중인 팀 `409 BYE_TEAM_HAS_MATCH`. 기존 경기 생성/수정도 해당 단계 부전승팀을 거절한다.
- 4강 위치는 0..3이며 초과는 `400 BYE_POSITION_INVALID`. 중복 위치는 `409 BYE_POSITION_OCCUPIED`, 다른 조/없는 byeId는 `404 BYE_NOT_FOUND`. 이전 명단 순번이 위치 범위를 벗어난 기존 부전승은 읽기 렌더링에서 경기 사이 위치로 호환하고 DB 값은 변경하지 않는다.
- 부전승 groupTeam의 `sortOrder`는 해당 열의 일반 경기와 부전승을 합친 0부터의 삽입 위치다. UI에서는 1부터 표시한다. 예시 이미지의 12강은 위치 1·4·5·8에 부전승을 놓을 수 있다. 기존 일반 팀의 sortOrder 의미는 유지한다.
- 저장된 경기 진출 연결과 다음 단계 실제 registrationId 자리 배정이 있으면 HOME/AWAY 가지를 우선한다. 부전승은 12강→8강, 8강→4강, 4강→결승으로 표시하며 미연결 항목도 지정 위치에서 표시한다. 결과에 따라 다음 경기 팀은 운영자가 직접 배정할 수 있고 이 API는 자동 배정하지 않는다.
- 기존 `POST .../group-teams`의 isBye 입력은 12강 전용 호환 경로를 유지한다. 신규 직접 입력 UI는 위 byes 경로를 사용한다.

### 시작 전 대진 삭제 (2026-10-05)

- `DELETE /admin/fixtures/:fixtureId`: V1AuthGuard + mutation admin. tournament draft/open/closed/in_progress, TeamMatch matched, Game SCHEDULED, 결과 리비전 없음일 때 `{ deleted: true }`. 대회가 시작되어도 경기 자체가 미시작이면 삭제 가능하다.
- Game은 CANCELLED, 공개 정책 STATUS_ONLY, TeamMatch는 archived/deletedAt으로 숨긴다. Game·감사·스태프 이력을 물리 삭제하지 않는다. 일정/용병 모집은 취소한다.
- 원래 라운드/번호는 관리자 감사에 남기고 Details는 group/parent를 해제하고 round를 <originalRound>:deleted:<fixtureId>로 보관해 같은 대진 번호 재등록 및 빈 조 삭제를 허용한다.
- 대회 종료·취소/허용 외 상태 또는 경기 미시작 조건 불충족 `409 FIXTURE_ALREADY_STARTED`, 결과 `409 FIXTURE_HAS_RESULT`(경기 수정 PATCH 는 아래 `FIXTURE_RESULT_MUST_BE_VOIDED` 로 바뀜), 연결된 다음 경기 팀 배정/시작 `409 FIXTURE_DOWNSTREAM_ASSIGNED`, 하위 경기 `409 FIXTURE_HAS_CHILDREN`. 미정 다음 경기 연결은 원자적으로 해제한다.
- TBD 부전승은 Game/TeamMatch를 만들지 않으며 `DELETE /admin/group-teams/:id`로 자리 삭제. 미정 자리는 별도 V1TournamentByeSlot에 저장하고 응답에서 registrationId=null, isBye=true로 표시한다. 기존 GroupTeam의 필수 등록 계약은 유지한다. 팀 배정/미정 전환은 같은 id를 유지하며 두 저장소 사이에서 원자적으로 이동한다. 공개 신원/대진 게이트 유지.

### 대진 번호 수정 (2026-10-05)

- `PATCH /api/v1/admin/fixtures/:fixtureId`는 기존 일정·장소·팀 필드와 함께 `fixtureNumber?: number`를 받는다. 인증 및 mutation admin 검증을 유지한다.
- 번호는 JSON 숫자 정수 1..2147483647이다. 생략하면 유지하며 null/문자열/boolean/0/소수/범위 초과는 400이다.
- 같은 대회·round·legNumber의 다른 경기와 번호가 겹치면 `409 FIXTURE_NUMBER_CONFLICT`다. 조가 달라도 같은 round/leg에서는 번호를 공유하지 않는다. 변경은 기존 생성 잠금 및 DB 유일성으로 보호하며 실패 시 전체 트랜잭션을 되돌린다.
- 응답의 fixtureNumber, TeamMatch 제목, 연결된 팀 일정 제목에 새 번호가 반영된다. 번호가 출전정지 경기 순서에 영향을 주므로 관련 팀의 시작 전 명단 재계산 이벤트를 남긴다. 일정 상태는 번호 변경만으로 되살리지 않는다.
- **경기 순서 = 단계 순서 (MD-QA #76)**: 출전정지가 "그 팀의 다음 경기"를 셀 때 대회 경기는 단계(조별리그 → 16강/12강 → 8강 → 4강 → 3·4위전·결승)를 먼저 보고, 같은 단계 안에서만 시각 → 라운드 → 대진 번호 → 레그 순으로 센다. 예정 시각이 단계와 어긋나도 결승이 조별 경기보다 먼저 "다음 경기"가 되지 않는다. `PATCH /admin/fixtures/:fixtureId` 가 `scheduledAt` 을 **바꾸면** 같은 대회의 다른 경기와 단계 순서가 뒤집히는지 검사해(앞 단계 경기보다 이르거나 뒤 단계 경기보다 늦으면) `409 FIXTURE_SCHEDULE_STAGE_ORDER` 로 거절한다. 시각을 비우거나 저장된 값을 그대로 보내는 요청, 단계를 알 수 없는 운영자 입력 라운드, 같은 단계끼리는 검사하지 않는다. `POST` 경기 추가도 새 경기의 단계와 시각으로 같은 검사를 한다(멱등 재생은 제외). 대진 템플릿·리그 대진 생성기가 일괄로 넣는 시각은 검사 대상이 아니다 — 운영자가 단계별 시각을 고르는 경로가 아니라 한 번에 짜인 일정을 그대로 만드는 경로이고, 이후 수정은 위 PATCH 검사를 받는다.
- 경기 UUID, 팀 배정, 진출 edge, parent ID 및 Game 결과/리비전은 유지한다. 결과 확정 경기에서도 번호만 수정할 수 있으며 팀 변경의 기존 결과 잠금은 유지한다. 감사 `tournament.bracket.fixture.update`에 변경 전·후 번호를 기록한다.
- 번호 이동 후 비워진 옛 좌표에서 새 경기 생성은 다음 creation generation을 사용한다. 이전 멱등 기록 및 경기 UUID를 덮어쓰거나 옛 경기를 replay하지 않는다. 기존 좌표의 동일 요청 재시도 계약은 유지한다.
- 관리자 경기 수정 모달에서 현재 번호를 채우고 실제 API로 저장한다. 오류 시 입력/모달 유지, 성공 후 관리자 및 공개 상세 캐시를 갱신한다. 기존 프론트 MSW에는 이 PATCH 핸들러가 없으며 번호가 없는 기존 수정 payload는 계속 유효하다.

### 조별리그 경기와 조 편성 정합 (2026-10-08)

- 조 순위는 조 편성(`groups[].groupTeams`)을 기준으로 계산·표시한다. 순위 행(`V1TournamentStanding`)은 결과 확정 뒤 재계산 때 만들어진다. 순위 행이 하나도 없는 조는 공개 일정·기록 API(`public-tournament-records.service.ts`)가 편성 팀으로 0값 `baselineStandings`를 서버에서 내리고, 웹 대진 페이지도 `groupTeams`로 같은 0값 기준선을 만든다. 순위 행이 있는 조는 행만 내려서, 새로 편성된 팀은 재계산 전까지 표에서 빠진다.
- 조별+결선(`format = group_knockout` 또는 정규리그+N개 토너먼트 `format = league_knockouts`, `kind ≠ regular_league`) 대회의 공개 상세는 대진표가 공개된 뒤 조별 공개 순위표 요약을 싣는다. `groups[].standings[].sharedRank: number | null` 은 그 대회의 동점 순서(`tieBreakOrder`)를 다 쓰고도 시드 추첨으로만 갈린 팀에만 값이 있다(그 동률 묶음 팀들의 저장 `position` 중 최솟값 — 묶음 전원이 같은 값, "공동 n위"). 판정은 저장 순위 비교기를 그대로 되돌려 보는 것이라 맞대결·페어플레이로 갈린 쌍은 공동이 아니다. `groups[].qualification: { advancingRegistrationIds: string[]; undecided: boolean } | null` 은 진출 팀이다: 결선 경기(조별 단계가 아닌 비취소·비보관·비삭제 경기)에 이미 배정된 이 조 팀은 대진이 정답이라 그대로 싣고(진출 수보다 많아도), 남은 자리는 순위로 확정된 팀(동률 없는 자리의 팀, 진출선 안쪽 동률 묶음 전원)으로 순위 순서대로 진출 수까지 채운다 — 일부만 배정됐거나 결선 자리가 진출 수보다 적어도 확정 팀이 빠지지 않는다. 진출선에 걸친 동률 팀은 운영자가 고를 때까지 넣지 않고, 그래서 진출 수를 다 못 채우면 `undecided = true`. 어드민이 자리에 순위와 다른 팀을 넣었으면 그 팀이 먼저 들어가 확정 팀 하나가 밀려날 수 있다(자리를 다 채우면 대진과 같아진다). `advanceCount` 가 조 팀 수 이상이면 조 전체가 진출이고 `undecided = false`. 조 경기가 덜 끝났거나 순위표가 낡았거나(확정 경기 수가 어긋나거나, 결과 정정으로 공식 리비전 시각이 조 순위 행의 재계산 시각보다 뒤인 경우 — 재계산 시각이 없는 옛 행이 있으면 경기 수만 본다) `advanceCount` 가 null 이면 `qualification = null`, `sharedRank` 는 null. 어드민 미리보기와 같은 판정(`group-rank-preview.ts`)에서 나오며, 팀 식별 정보가 아니라 구조 정보라 모집 중 마스킹 대상이 아니다.
- `POST /admin/tournaments/:id/fixtures`(그리고 팀을 바꾸는 `PATCH /admin/fixtures/:id`)는 `phase = group` 조 안의 경기에 들어가는 팀이 그 조에 편성돼 있지 않으면 같은 트랜잭션에서 편성한다. `sortOrder`는 조의 현재 최댓값 + 1이고 이미 편성된 팀은 건드리지 않는다. 결선 단계(`round12`~`third_place`) 조와 조 없는 경기는 편성을 바꾸지 않는다. 감사 `tournament.bracket.group_team.create`(`afterJson.auto = "fixture"`). 자동 편성으로 새 편성이 생겼고 그 조에 순위 행이 이미 있으면 같은 트랜잭션에서 `recalculateStandings`와 같은 계산(조별 + 통합)을 돌리고 감사 `tournament.bracket.standings.recalculate_auto`를 남긴다. 순위 행이 없는 조는 재계산하지 않는다.
- **한 팀 한 조 (2026-10-10, 결정 4)**: 위 자동 편성은 그 팀이 **같은 대회의 다른 `phase = group` 조에 이미 편성돼 있지 않을 때만** 일어난다. 이 조에 없는 신청이 다른 조별 조에 있으면 `POST /admin/tournaments/:id/fixtures`·`PATCH /admin/fixtures/:id`·`POST /admin/tournaments/:id/group-teams` 는 `409 TEAM_IN_OTHER_GROUP`("다른 조에 있는 팀은 이 조에 넣을 수 없어요. 그 조에서 먼저 빼 주세요.")로 거절하고 아무것도 쓰지 않는다(상대 팀 자동 편성 포함). 응답 `details` 에 겹친 `registrationId` 와 들어가려던 `groupId` 가 담긴다. 자리 배정(`PUT /admin/tournament-slots/:slotId/assignment`·배치 변경·무작위 채우기)도 같은 코드로 거절하되, 맞바꾸기 도중의 일시적 겹침을 허용하려고 **트랜잭션 끝에서 이전 팀의 편성을 푼 뒤 이번 요청이 새로 만든 편성만** 검사한다(거절되면 자리 변경 전체가 롤백). 이미 이 조에도 편성된 팀은 다른 조와 겹쳐 있어도 허용하고(이미 겹친 데이터는 그대로), 결선 단계 조·조 없는 경기는 이 검사를 하지 않는다. 다른 조로 옮기려면 먼저 `DELETE /admin/group-teams/:id` 로 옛 조 편성을 뺀다(그 조에 경기가 남아 있으면 `GROUP_TEAM_HAS_FIXTURES`).
- **경기 시간·구장 겹침 (2026-11-30)**: `PATCH /admin/fixtures/:fixtureId`(`scheduledAt`·`fieldId`), 시간 일괄 배정(`schedule-times`)처럼 `updateTournamentMatchInTx` 를 거치는 모든 길과 `PATCH /tournament-ops/tournaments/:id/fixtures/:fixtureId/field`(구장 배정)가 시간대가 겹치는지 본다(`tournament-schedule-conflict.ts`). 시간대는 `[시작, 종료)` 이고 앞 경기가 끝나는 순간 시작하는 경기는 겹침이 아니다. 종료 시각을 모르는 경기(경기 설정이 없어 길이를 알 수 없는 경기)는 길이를 지어내지 않고 시작 순간만 차지하는 것으로 본다 — 시작이 같거나 다른 경기의 시간대 안에 있을 때만 겹친다. ① **같은 팀**이 시간이 겹치는 다른 경기에 있으면 `409 FIXTURE_SCHEDULE_TEAM_CONFLICT`(시간을 바꿀 때만 본다). ② **운영자가 만든 구장**(`scopeKey` 가 `place-` 로 시작하지 않는 경기장)에 시간이 겹치는 다른 경기가 있으면 `409 FIXTURE_SCHEDULE_FIELD_CONFLICT`. 경기 장소를 적어 자동으로 만들어진 경기장(`place-…`)은 한 시설을 뜻해 그 안에서 여러 경기가 동시에 열릴 수 있으므로 막지 않는다. 시각이 없는 경기, 팀이 아직 정해지지 않은 경기(진출 대기), 이미 겹쳐 저장된 일정을 시간·구장 변경 없이 고치는 요청은 검사하지 않는다. 리그 대진 생성기가 미리 짜인 일정을 옮기는 경로(`skipScheduleConflictCheck`)는 운영자가 시간을 고르는 길이 아니라 검사하지 않는다. 같은 대회의 검사는 `pg_advisory_xact_lock` 으로 줄을 세워 동시에 들어온 두 요청이 모두 통과하지 못하게 한다. 한계: 팀만 바꾸는 길(진출·부전승·팀 교체·자리 배정)은 이 검사를 하지 않는다 — 시간이 정해진 뒤 팀을 옮겨 생기는 겹침은 다음 시간 변경 때 잡힌다.
- **접수 전·접수 중 리그의 참가팀 비공개 (2026-12-01)**: 정규 리그가 접수 전(`draft`)이거나 접수 중(`open`)이면 일반 방문자(비로그인 포함)에게 참가팀을 어디에서도 내보내지 않는다 — `shouldHideLeagueParticipants`(운영자·스태프는 예외). 대회는 초안이 공개 목록에 나오지 않아 `shouldHideParticipantIdentity`(접수 중만)를 그대로 쓰지만, 초안 리그는 공개 목록에 나오므로(`PUBLIC_COMPETITION_STATUS_WHERE`) 초안도 가린다. `GET /tournaments/:id/standings/overall` 은 이름 없는 줄도 주지 않고 `standings: []` 를 준다(대회는 이름만 가리고 줄은 그대로). `GET /tournaments/:id` 의 `leagueFixtures[].homeTeamId/awayTeamId` 는 `null`. 리그 전용 `GET /league-matches/:id/standings` 는 `standings: []`·`pendingFixtures: []`, `GET /league-matches/:id` 는 `teamIds: []`·대진의 `homeTeamId`/`awayTeamId: null` 을 준다(이 두 경로는 운영자 예외 없이 모두 가린다). `confirmedCount`(팀 수)는 그대로다. 이어진 다음 시즌·리그 체계 전환 첫 시즌 티어가 같은 상태(초안·접수 중)이면 `GET /league-matches/:id` 의 `nextRound.teamIds`·`nextSeasonTiers[].teamIds` 는 로그인한 사람의 활성 소속 팀만 담고(비로그인은 `[]`, 화면이 "우리 팀은 이미 참가 확정" 을 가르는 데 쓴다), `GET /league-matches?teamId=` 는 초안·접수 중 리그를 결과에서 뺀다(팀이 비공개 리그에 들어 있는지 물을 수 없다). 접수를 마감해 상태가 `closed` 이후가 되면 모두 보인다. 같은 상태의 리그는 아래 경로도 같이 감춘다. `GET /tournaments/:id/schedule` 은 `standings: []`, 경기의 `home`/`away` 는 `teamId`·`teamName: null` 이고 `registrationId` 는 팀과 무관한 `<fixtureId>:home|away`, `scorers`·`cards` 는 빈 배열이다(운영자·스태프는 예외). `GET /league-matches/:id/fixtures/:teamMatchId/record` 는 404. `GET /team-matches` 목록·건수와 `GET /team-matches/:teamMatchId/record` 는 그 경기 두 팀의 활성 팀원이 아니면 그 대진을 내보내지 않는다(기록 조회의 플랫폼 관리자는 예외). `GET /team-matches/:teamMatchId` 는 팀원이 아니면 200 을 유지하되 `hostTeam`·`approvedOpponentTeam`·`gameId` 가 `null`. `GET /tournaments?teamId=` 는 초안·접수 중 리그를 뺀다. 이전에는 리그 전용 API 가 이 정책을 타지 않아 접수 중에도 비로그인으로 팀 이름이 그대로 나갔다.
- **결승 · 3·4위전 같은 팀 금지 (MD-QA #77)**: 같은 대회의 `phase = third_place` 조에 속한 경기·편성(조 없는 경기는 `round` 가 `3·4위전`/`third_place`·`결승`/`final` 인 것)에 `phase = final` 조의 경기 사이드나 편성에 이미 있는 팀을 넣으면 `409 FINALIST_IN_THIRD_PLACE`, 반대로 결승 조에 3·4위전의 팀을 넣으면 `409 THIRD_PLACE_TEAM_IN_FINAL` 로 거절한다(`POST /admin/tournaments/:id/fixtures`·`PATCH /admin/fixtures/:id`·`POST /admin/tournaments/:id/group-teams`). 응답 `details.registrationId` 에 겹친 신청이 담긴다. 이 경기가 이미 갖고 있는 팀을 그대로 다시 보내는 요청과 삭제된 경기는 검사하지 않는다. 4강 패자가 3·4위전으로 올라가는 자동 진출은 이 검사를 거치지 않는다. 자리(slot)는 1회전 경기에만 연결되므로 자리 배정은 결승·3·4위전 사이드에 닿지 않고, 두 단계 사이를 오가는 팀 교체는 한 경기씩 비운 뒤 넣는 두 단계로 한다.
- `DELETE /admin/group-teams/:id`는 `phase = group` 조에서 삭제되지 않은 경기가 남아 있는 팀이면 `409 GROUP_TEAM_HAS_FIXTURES`로 거부한다. 경기가 없는 팀, 결선 단계 조와 미정 부전승 자리는 기존대로 해제된다.
- 공개 상세 `leagueFixtures[]`는 여전히 `kind = regular_league`에서만 채워진다. 리그 방식 일반 대회(`format = league`)의 일정은 `fixtures[]`로 그린다.

### 대진 자리(slot) 응답 (2026-10-09, 어드민 대진 그림 편집기 PR-1a)

- 새 표 `v1_tournament_slots`(`V1TournamentSlot`)는 팀이 들어갈 칸의 정본이다. 대회·정규 리그가 같은 표를 쓴다(`kind`: `ENTRY`·`BYE`·`GROUP_RANK`). `V1TeamMatch.homeSlotId`·`awaySlotId` 가 경기와 자리를 잇는다. 이 PR 은 스키마와 응답만 더하고 자리를 만드는 엔드포인트는 후속 PR 이다.
- `GET /admin/tournaments/:tournamentId/bracket` 최상위에 `slots[]` 가 추가된다: `{ id, kind, groupId, sourceGroupId, position, label, registrationId, teamName }`. `label` 은 저장하지 않고 읽을 때 계산한다 — 조별 그룹의 `ENTRY` "A조 1번", 결선 그룹·정규 리그의 `ENTRY` "1번 자리", `BYE` "부전승 1", `GROUP_RANK` "A조 1위". 빈 자리는 `registrationId`·`teamName` 이 null.
- 같은 응답의 `fixtures[]` 에 `homeSlotId`·`awaySlotId`(자리 없는 기존 경기는 null)와 `game` 이 추가된다: `{ id, state, version, hasLiveRecords, hasOnlyCancelledRecords, hasOfficialResult, latestRevision: { id, state, score, entryMethod } | null }`. `hasLiveRecords` 는 취소되지 않은 게임 이벤트(정정 행과 되돌린 원본 제외)가 1건 이상이다(빠른 결과를 못 쓰는 조건과 같다). `hasOnlyCancelledRecords` 는 「경기 시작 취소」 등으로 되돌린 기록만 남은 상태다 — 빠른 결과와 홈·원정 교환(기록의 `sideId` 도 팀을 따라 옮긴다)은 받고, 다른 경기와의 팀 조합 교환·부전승 이동·결선 배정은 409 로 막는다. `hasOfficialResult` 는 공식 결과 포인터(`currentOfficialRevision`)가 `OFFICIAL` 이다(진행 중인 정정 초안이 있어도 true — 시작된 경기 팀 교체 거절 조건과 같다). `latestRevision` 은 상태와 무관한 가장 최근 리비전(DRAFT·SUBMITTED·CHANGE_REQUESTED·OFFICIAL·VOID)이고 `score` 는 `{ home, away, penalties? }`, 읽을 수 없는 값이면 null. `entryMethod` 는 `reason` 이 `[quick-result]` 로 시작하면 `quick`, 앞 리비전을 대체한 것이면 `correction`, 그 밖은 `console` 이다. 정정·무효에 필요한 리비전 상세(참가자·eventsHash·goalEvents)는 싣지 않는다 — 결과 리비전 API 로 읽는다.
- 공개 상세 `fixtures[]` 에 `homeSlotLabel`·`awaySlotLabel` 이 추가된다. **그 사이드에 팀이 없을 때** 사용자 지정 문구를 우선 내리고, 비어 있으면 자동 자리 문구를 내린다. BYE는 연결 슬롯의 `displayLabel`이 단일 정본이며 이전 side 복사값으로 되돌아가지 않는다. 팀이 있으면 null 이고 실제 팀 이름을 우선한다. `homeTeamName`·`awayTeamName` 의 `'TBD'` 규칙은 바뀌지 않는다. 공개 일정 `GET /tournaments/:id/schedule` 의 `items[]`·`unscheduled[]` 항목에도 같은 두 필드가 같은 규칙으로 추가된다(리그 경기는 항상 null). 경기 단건 상세(`/matches/:fixtureId`)에는 라벨이 없다.
- `PATCH /admin/fixtures/:fixtureId` 는 자리에 연결된 사이드의 팀을 현재 값과 다르게 바꾸거나 비우려 하면 `409 SLOT_LINKED` 를 돌려준다. 같은 값을 보내거나 보내지 않은 쪽, 자리에 연결되지 않은 쪽은 그대로 바꿀 수 있다.
- `PATCH /admin/fixtures/:fixtureId` 는 **시작된 경기의 팀도 바꾼다**(2026-10-09, `docs/design/competition-canonical-flow.md` §4). 게임이 `SCHEDULED` 가 아니어도(진행 중·일시정지·종료됐지만 공식 결과 없음·결과가 `VOID` 로 돌려진 경기) 공식 결과가 없으면(제출됐지만 미확정인 `DRAFT`·`SUBMITTED`·`CHANGE_REQUESTED` 결과 포함) 교체되고, 이때 body 의 `teamChangeReason`(1~200자, 공백 제외)이 필수다(없으면 `400 TEAM_CHANGE_REASON_REQUIRED`). 시작 전 경기는 `teamChangeReason` 을 무시한다. 한 트랜잭션에서 ① 바뀐 사이드의 옛 팀 이벤트(그 사이드의 득점·자책골·카드·반칙·교체와 취소 이벤트, 그 사이드 선수가 참조된 이벤트 — 옛 팀 선수의 자책골은 상대 득점이었어도 함께)를 삭제하고 상대 팀 이벤트·피리어드/시계 이벤트는 남기며 점수는 남은 이벤트로 다시 센다, ②′ 미확정 결과 리비전은 사유와 함께 `VOID` 로 폐기하고(`CHANGE_REQUESTED` 는 불변이라 `VOID` 후속만 추가) `currentOfficialRevisionId` 를 결과 없는 `VOID` 리비전으로 옮긴다(공식 무효와 같은 상태 — 이후 `VOID_REENTRY` 정정으로 새 팀 기준 결과를 다시 입력, 폐기된 리비전은 공개 결과·순위·기록에 집계되지 않음), ② 옛 라인업을 무효화하고 새 팀 참가 명단으로 다시 계산하는 후속 이벤트(`COMPETITION_ROSTER_RESYNC` 의 `startedGameSide`, 바뀐 사이드만)를 남기고, ③ 게임 `version` 을 올려 열려 있던 콘솔의 `expectedVersion` 이 낡게 한다(`VERSION_CONFLICT`). 감사 `tournament.bracket.fixture.started_team_change`(`reason`=사유, `beforeJson.{gameState,score}`, `afterJson.{sides[].removedEventCount,removedEventCount,score,discardedRevisions[]{id,state}}`). 응답은 기존 경기 필드에 `startedTeamChange: { removedEventCount, score } | null` 을 더한다(시작 전 교체·팀 미변경이면 null). 거절: 공식 결과 `409 FIXTURE_RESULT_MUST_BE_VOIDED`(결과를 먼저 무효로 돌린 뒤 교체, 자동 무효화 없음), 취소된 경기 `409 FIXTURE_CANCELLED`, 진출 연결 자리 `409 BRACKET_SOURCE_SLOT_LINKED`/`SLOT_LINKED`. 같은 가드를 쓰는 다른 호출자(리그 대진 재조정·자리 배정)는 시작된 경기에서 여전히 `409 FIXTURE_HAS_RESULT` 다. 정규 리그(`kind=regular_league`)의 사이드 배정 가드는 범위 밖이다.
- `DELETE /admin/fixtures/:fixtureId` 는 경기를 숨기면서 `homeSlotId`·`awaySlotId` 도 같이 비운다. `DELETE /admin/groups/:groupId` 는 실제 팀 배정·경기·참조된 자리를 보호한다. 조/원천 조의 자리가 모두 팀 미정이고 어느 경기에서도 참조하지 않으며 조 경기와 부전승 행이 없으면, 미사용 빈 자리를 같은 트랜잭션에서 정리해 조 삭제를 허용한다. 조별 ENTRY 템플릿에만 남은 고아 편성도 함께 정리하고 조별·통합 순위를 재계산한다. 수동 편성이나 실제 ENTRY 팀 배정은 `409 GROUP_HAS_TEAMS`, 조 경기 잔존은 `GROUP_HAS_FIXTURES`, 다른 경기의 참조 또는 비어 있지 않은 순위 자리 잔존은 `GROUP_HAS_SLOTS`로 막는다. 취소/보관 경기도 슬롯 참조가 남아 있으면 보호한다. 정리한 슬롯 ID/고아 편성 수를 감사에 남기고 중간 실패 시 전체 롤백한다.

### 대진 템플릿과 자리 배정 (2026-10-08)

모두 `V1AuthGuard` + `getMutationAdmin`(support 어드민 403). 대회 레인은 `league-fixture-generation:{tournamentId}` advisory lock, 정규 리그 레인은 `v1_tournaments` 행 `FOR UPDATE` + 보류 판정 — 이번 범위에서 정규 리그 자리는 만들어지지 않는다.

- `POST /admin/tournaments/:tournamentId/bracket/template` — 본문 `{ kind: 'knockout' | 'group_knockout' | 'league', … , registrationIds?: Array<string | null>, replaceExisting?: boolean }`. `knockout`: `size` 4·8·12·16(유연 대진 `schemaVersion: 2` 는 2~64), `thirdPlace`. `league`(리그 방식 대회): `teamCount` 3~20, `legs` 1·2. 한 트랜잭션(45초)에서 조·자리·빈 경기(팀 미정)·승자/패자 연결을 만든다. 응답 `{ groups, slots, fixtures, edges }`.
  - `schemaVersion: 2`(6강 직행 포함) 에서 `registrationIds` 를 실으면 자리 수와 같은 길이의 `(string | null)[]` 를 받으며 `null` 은 미정 자리로 남긴다(중복·미확정 팀은 422 `BRACKET_ASSIGNMENT_INVALID`). 6강 직행(`sixTeamMode: true`) 도 정원 6팀이면 확정 참가팀이 6팀 미만일 때 부분 배정·빈 대진으로 생성할 수 있다.
  - 12강은 ENTRY 자리 8 + BYE 자리 4(position 1~4 ↔ `V1TournamentByeSlot.sortOrder` 0·3·4·7), 8강 i번 홈 = BYE 자리 i · 어웨이 = 12강 i번 WINNER 연결.
  - 16강은 ENTRY 자리 16(16강 8경기, 2i-1·2i 번 승자 → 8강 i 번 홈·어웨이), BYE 자리·ByeSlot 없음. 조 이름·round 는 '16강'(phase round16).
  - `GET /admin/tournaments/:id/bracket`·공개 상세의 `groups[]` 는 `phase` enum 순서(조별 → 16강 → 12강 → 8강 → 4강 → 결승 → 3·4위전)로 나온다.
  - 오류: 422 `BRACKET_TEMPLATE_UNSUPPORTED`(범위 밖·필수 필드 누락)·`BRACKET_TEMPLATE_FORMAT_MISMATCH`·`BRACKET_TEMPLATE_TOO_LARGE`(경기 240 초과), 409 `COMPETITION_CONFIG_REQUIRED`·`BRACKET_NOT_EMPTY`(비삭제 경기·조·자리가 있음)·`BRACKET_LOCKED`(`replaceExisting` 인데 시작·결과가 있는 경기가 있음).
  - `replaceExisting`: 모든 경기가 시작 전·결과 없음일 때만. 하류 경기부터 소프트 삭제 → 자리 → GroupTeam·Standing·ByeSlot → 조 순으로 지우고 새로 만든다(경기 번호는 1부터 다시, 생성 키는 소프트 삭제 이력 수를 반영).
- `PUT /admin/tournament-slots/:slotId/assignment` — 본문 `{ registrationId: uuid | null }`(null = 비우기). 응답 `{ slot: { id, kind, groupId, sourceGroupId, position, label, registrationId, teamName }, affectedTeamMatchIds }`.
  - 그 자리를 쓰는 경기(`deletedAt IS NULL AND status <> 'cancelled'`) 전부에 사이드를 반영한다. `phase = group` 조에서는 조 편성(`V1TournamentGroupTeam`)을 만들고, 교체·비우기 때 그 조의 다른 경기에 더 이상 없는 이전 팀의 편성·순위 행을 지운 뒤 순위를 다시 계산한다. 새로 만든 편성이 같은 대회의 다른 `phase = group` 조 편성과 겹치면 `409 TEAM_IN_OTHER_GROUP` — 위 한 팀 한 조 문단. BYE 자리는 `ByeSlot` ↔ `GroupTeam(isBye)` 를 전환한다(`createBye` 와 같은 의미).
  - 오류: 404 `SLOT_NOT_FOUND`, 422 `SLOT_REGISTRATION_INVALID`(다른 대회·미확정 등록), 409 `SLOT_TEAM_ALREADY_PLACED`(ENTRY·BYE 교차 포함)·`SLOT_LOCKED`(자리를 쓰는 경기 중 시작·결과 있음).
- `POST /admin/tournaments/:tournamentId/slots/random-fill` — 본문 없음. 잠금 안에서 다시 읽은 미시작 빈 ENTRY·BYE 자리(`group_knockout`·`league_knockouts` 는 조별 ENTRY 자리만)에, 아직 어느 자리에도 없는 확정 등록을 서버가 무작위로 배정한다(조가 여러 개면 조마다 채워진 팀 수 차이를 최소화해 균형 배정하고, 시작·결과가 있는 경기에 물린 빈 자리는 건너뛰며 남는 쪽은 그대로 둔다). 응답 `{ assignments: [{ slotId, registrationId }] }`.
- `PATCH /admin/fixtures/:id` 로 자리에 연결된 사이드의 팀을 바꾸면 409 `SLOT_LINKED`(일정·장소·번호 수정은 그대로).
- `POST /admin/tournaments/:tournamentId/league/fixtures/generate` 의 `replaceExisting` 가 자리에 연결된 경기를 덮어쓰려 하면 409 `LEAGUE_SLOT_FIXTURES_USE_TEMPLATE` — 템플릿 교체를 쓴다.
- `PATCH /admin/registrations/:registrationId/cancel`(참가 취소 요청 승인 포함)은 확정이었던 팀의 자리를 비운다. 자리를 쓰는 경기 중 시작된 것이 있으면 자리를 그대로 두고 등록만 취소한다. 팀이 보낸 취소 요청(`cancel_requested`)은 자리를 비우지 않는다 — 운영자가 승인할 때 비운다.

### 조별+결선 템플릿과 순위대로 채우기 (2026-10)

- `fifthPlace: true` adds a separate `fifth_place` group and one 5·6위전 fixture to both standard and schemaVersion 2 group_knockout templates. Requires two groups of at least three teams with two qualifiers each, without lowerBracket or cross_group_round12. Invalid combinations return 422. Rank 3 of each group fills the two GROUP_RANK slots. No semifinal edges are added. Existing finalist confirmation, tie review and started-game locks apply.
- Optional `lowerBracket: true` creates both upper and lower finals inside the same regular tournament. It requires `groupCount: 2 | 4 | 8`, `teamsPerGroup: 4..6`, and `advancePerGroup: 2`; other combinations are rejected with `BRACKET_TEMPLATE_UNSUPPORTED`. Omitted/false retains the existing single-final template, including three-team groups. Group-stage groups have `bracketTrack: 'overall'`; knockout groups carry `upper` or `lower`. Upper slots reference ranks 1/2, lower slots 3/4, with the same cross-group pairing pattern. Ranks 5/6 do not enter either final. `thirdPlace` adds a third-place game to both tracks. Fixture numbers remain unique across the whole event and the 240-fixture limit still applies.
- Admin/public group projections include `bracketTrack`. Split group-stage standings include `qualificationByTrack: { upper, lower }`, each using the existing qualification shape; legacy `qualification` continues to describe the upper track. Actual lower-slot placements must not enter the upper qualifiers. Manual winner/loser links require matching tracks; cross-track links, including split-to-overall links, return `BRACKET_TRACK_MISMATCH`.
- A split `GROUP_RANK` slot whose rank is resolved accepts only that resolved team, including manual overrides. Legacy overall slots retain the existing same-source-group override contract. A source group feeding split rank slots must retain `advanceCount: 2`; changing it returns `BRACKET_TRACK_ADVANCE_COUNT_LOCKED`.
- Direct slot assignment, group-team placement, and fixture participant creation/editing also validate official group-rank eligibility for the destination track. Incomplete ranks return `BRACKET_TRACK_RANK_UNRESOLVED`; a wrong rank or an existing opposite-track placement returns `BRACKET_TRACK_RANK_MISMATCH`. A replacement that removes split finals while scoped team or personal awards remain returns `BRACKET_TRACK_AWARDS_REQUIRE_RESCOPING` before teardown; the operator must clear or re-scope the awards first.
- `fill-from-standings.overrides` supports at most **32** entries to cover ranks 1–4 from eight groups. The completeness, tie, locking, registration, and duplicate-team contracts below still apply to both tracks.

- `POST /admin/tournaments/:tournamentId/bracket/template` 에 `kind: 'group_knockout'` 이 추가됐다: `{ kind, groupCount: 2..8, teamsPerGroup: 3..6, advancePerGroup: 1|2, legs: 1|2, thirdPlace: boolean, replaceExisting? }`. 대회 `format` 이 `group_knockout` 이어야 한다(아니면 422 `BRACKET_TEMPLATE_FORMAT_MISMATCH`). 결선 크기 `groupCount × advancePerGroup` 는 2·4·8·16 만 가능하고(그 밖은 422 `BRACKET_TEMPLATE_UNSUPPORTED`) 결승 한 경기뿐(2조×1팀)이면 `thirdPlace` 를 켤 수 없다(422 같은 코드). 계획 경기 수가 240 을 넘으면 422 `BRACKET_TEMPLATE_TOO_LARGE`.
- 만들어지는 것: 조 `A조…`(`advanceCount` = advancePerGroup) · 조마다 ENTRY 자리와 라운드로빈 빈 경기(`league_r{n}`, 회전 `legs`) · 결선 그룹(16강/8강/4강/결승/3위 결정전 — 16강은 8조×2 일 때만, 결승 다음이 3위 결정전)과 빈 경기 · 결선 첫 라운드 사이드에 GROUP_RANK 자리(교차 대진: 2조×1 A1–B1 / 2조×2 A1–B2·B1–A2 / 4조×1 A1–D1·B1–C1 / 4조×2 A1–B2·C1–D2·B1–A2·D1–C2 / 8조×1 A1–H1·D1–E1·B1–G1·C1–F1 / 8조×2 16강 A1–B2·C1–D2·E1–F2·G1–H2·B1–A2·D1–C2·F1–E2·H1–G2) · 이후 라운드 WINNER 연결(3·4위전은 4강 LOSER).
- `GET /admin/tournaments/:tournamentId/slots/standings-preview`: 어드민(support 포함). 응답 `{ slots: [{ slotId, label, state: 'ready'|'tied'|'group_incomplete', candidateRegistrationId, candidateTeamName, tiedRegistrationIds, currentRegistrationId }] }`, 올라올 조 순서 → 순위 순. 조의 비삭제·비취소 경기가 전부 OFFICIAL 이고 조 순위표가 그 결과를 반영했을 때만 `ready`/`tied`. 정본 §5 동점 처리(승점 → 득실 → 다득점 → 맞대결 → 적은 실점)를 다 쓰고도 갈리지 않은 완전 동률 구간에 그 순위가 걸리면 `tied`(`tiedRegistrationIds` = 동률 팀 전체, 후보 없음). 대회 설정 규칙의 저장 순위와 §5 가 어긋나는 자리도 `tied`. 정규 리그 id 는 404 `TOURNAMENT_NOT_FOUND`.
- `POST /admin/tournaments/:tournamentId/slots/fill-from-standings` `{ overrides?: [{ slotId, registrationId }] }`(최대 32개, uuid): mutation admin. 응답 `{ assignments: [{ slotId, registrationId }], skipped: [{ slotId, reason: 'tied'|'group_incomplete' }] }`. `ready` 자리 + override 를 한 트랜잭션에서 배정한다 — 바뀔 자리를 먼저 모두 비운 뒤 넣어 A1↔A2 맞바꾸기가 유일 제약에 걸리지 않는다. override 허용 범위: `tied` 자리는 `tiedRegistrationIds` 안의 팀, `ready` 자리는 그 조 소속 팀, `group_incomplete` 자리는 불가(422 `SLOT_REGISTRATION_INVALID`). 같은 팀이 두 자리에 배정되면 409 `SLOT_TEAM_ALREADY_PLACED`, 결선 경기가 시작된 자리가 바뀌어야 하면 409 `SLOT_LOCKED`(이미 맞게 들어 있는 자리는 건드리지 않는다). 시작 전이면 다시 채울 수 있다. 감사 `tournament.slots.fill_from_standings`.

### 5조·20팀 → 12강 성적 비교 배정

- 위 조별+결선 템플릿에 `qualificationMode: 'cross_group_round12'`를 보내면 기존 결선 크기 제한 대신 정확히 `groupCount: 5, teamsPerGroup: 4, advancePerGroup: 2, legs: 1`을 요구한다. 조별 30경기 + 결선 11경기, ENTRY 20 + GROUP_RANK 8 + BYE 4자리, 진출 연결 10개를 만든다. `thirdPlace: true`면 경기 1개·연결 2개 추가. 모든 팀은 미정으로 생성한다.
- `qualificationMode: 'cross_group_round12'`와 `lowerBracket: true`는 함께 지원하지 않아 422 `BRACKET_TEMPLATE_UNSUPPORTED`를 반환한다. `qualificationMode`를 생략하면 기존 조별+결선 템플릿과 상·하위 결선 입력 계약이 유지된다.
- 목록과 그림 모두 같은 템플릿 API를 사용한다. 조별 ENTRY 자리 편집은 연결된 조별 경기 전체에 반영된다. `group_knockout`의 `slots/random-fill`은 조별 ENTRY만 채우며 결선 BYE를 무작위로 채우지 않는다.
- `GET /admin/tournaments/:tournamentId/bracket/round12-preview`: active admin(support 포함). 응답 `{ version, tieBreakOrder, teams, ranks, targets }`. `tieBreakOrder`는 이 대회의 동점 순서(항상 6칸)이고, `teams[]`는 등록 ID·팀명·조·승점·득점·실점, `ranks[]`는 각 조 1~3위의 후보 등록 ID, `targets[]`는 시드·표시명·경기 ID·HOME/AWAY·slotId(없으면 null)·현재 등록·부전승 위치를 제공한다.
- 조별 4팀·서로 한 번씩 6경기, 확정 참가 20팀, 모든 조별 결과 OFFICIAL 및 순위 반영이 필요하다. 조 내 순위는 기존 공통 규칙과 동률 후보를 사용한다. 같은 순위끼리 조 간 비교는 승점이 먼저이고, 그다음은 `tieBreakOrder`에서 득실차·다득점만 그 순서대로 쓴다(기본 순서면 승점→득실→다득점). 서로 다른 조의 팀에는 맞대결을 쓰지 않고 조 간 성적에는 페어플레이가 없어 두 기준은 건너뛴다. 완전 동률은 운영자가 결정한다. 정렬 검증도 응답의 `tieBreakOrder`를 쓴다.
- 추천 순서: 조 1위 5팀, 조 2위 5팀, 조 3위 5팀을 각각 비교한다. 앞의 12팀만 진출한다. 시드 1~4는 부전승(8강 직행), 12강은 5–12·6–11·7–10·8–9. 따라서 진출한 3위 두 팀은 최하위 조 1위 및 최상위 조 2위와 만난다. 같은 조 재대결은 UI 경고로 알리며 시드 순서를 자동 변경하지 않는다.
- `POST /admin/tournaments/:tournamentId/bracket/round12-assignments`: mutation admin. 본문 `{ version: 64자리 SHA256, rankPicks: uuid[15], rankingOrder: uuid[15], assignments: uuid[12], reason: string(1..500) }`. `rankPicks`는 응답 ranks 순서, `rankingOrder`는 1위5→2위5→3위5. 후보 범위·중복·성적 정렬·진출 12팀 집합을 서버가 검증한다. 동률 안의 순서 변경과 진출 12팀 사이의 수동 자리 교환은 허용한다. 응답 `{ assignments: [{ slotId, registrationId }] }`.
- 네 12강 경기와 네 8강 경기 사이의 WINNER 연결 및 부전승 네 위치가 있어야 한다. 슬롯 없는 수동 대진도 해당 구조가 맞으면 저장 시 자리를 생성한다. 결선 ENTRY는 sourceGroupId 없는 GROUP_RANK로 전환한다. 특정 조와 연결되지 않은 이 자리는 기존 `fill-from-standings` 대상이 아니다. 조별 ENTRY와 결선 BYE는 같은 팀을 가질 수 있으나 결선 GROUP_RANK·BYE 사이 중복은 금지한다.
- 조별 성적·대진을 동일 잠금 아래 재조회하고 `version`을 비교한다. 변경은 `409 ROUND12_PREVIEW_STALE`, 조별 미확정·순위 미반영·구조 불일치·결선 시작/결과/기록 존재는 `409 ROUND12_NOT_READY`, 잘못된 후보·정렬·배정은 `422 ROUND12_SELECTION_INVALID`이다. DTO 형식 오류는 기존 400 계약을 따른다. 12자리, 부전승 편성, 연결된 8강 팀, 감사 `tournament.bracket.cross_group_round12`는 단일 트랜잭션으로 저장한다.

### Venue snapshot (Task 20261070)

- Admin create/update accept `venue` + `venueAddress`, `venueLatitude`, `venueLongitude`, `venueProvider`, `venueProviderId`; responses add `venueAddress`, `venueProvider`, `venueProviderId` next to `venue`, `latitude`, `longitude`. The server no longer geocodes `venue`. On update (tournament `PATCH` and fixture `PATCH /admin/fixtures/:id`), sending any address/pin field without `venue` is 400 `PLACE_NAME_REQUIRED` — the snapshot is replaced only as a whole.
- PATCH: when the `venue` key is present the whole snapshot is replaced (a name-only PATCH clears coordinates and provider).
- Bracket fixtures: `venue` + the same five `venue*` fields on create/update fixture DTOs map to the fixture's `place*` columns; fixtures created without a venue inherit the tournament's snapshot. Fixture responses keep `venue` and add `place: V1PlaceView | null`.

## Public list default order (2026-10-10)

`GET /tournaments` orders by status group (in progress, recruiting, recruitment closed, finished), then date, then `id` ascending as the tie-breaker. "Recruitment closed" includes stored `closed`, plus a stored-`open` competition or stored-`draft` regular league whose capacity is full; ordinary tournaments also move into this display group when their `registrationDeadlineAt` has passed. Capacity is confirmed + awaiting_payment/payment_checking/paid registrations across all entry sources, compared with `teamCount` for an ordinary tournament or non-null `maxTeams` for a regular league. A league's null `maxTeams` cannot make it full. This display ordering does not change the stored lifecycle status or replace the league's separate deadline gate. The server is the only place this order is defined; clients render `items[]` as received. The order, the cursor comparison and the `page` offset are all computed in the database (one `ORDER BY` over the status group, the group's date key and `id`), so request cost depends on the page size, not on how many tournaments exist. A `cursor` is an opaque token (`pageInfo.nextCursor`) that carries the sort key its row had on the page that issued it, so a row that turns into 모집 마감 mid-scroll does not make the next page skip rows; a token the list did not issue returns an empty page. When `page` is present (including `page=1`) it wins and any `cursor` sent with it is ignored; `total` is counted only for `page` requests. `page` is capped at 10,000 (`MAX_PAGE_NUMBER`); a larger value is a 400 instead of an overflowing offset.

1. `in_progress` - `scheduledAt` ascending (2026-10-13: moved to the front; it used to come third)
2. Recruiting (`open`, plus regular-league `draft` with room or null `maxTeams`) - `scheduledAt` ascending
3. Recruitment closed (stored `closed`, blocked `open`, and capacity-full regular-league `draft`) - `scheduledAt` ascending
4. `completed` - most recently finished first (`scheduledEndAt` descending, falling back to `scheduledAt`)

Rows without a date sort last inside their group. `page` is an offset into the same order, so page-number paging uses the same sorted rows. Passing `status` filters the stored lifecycle status; an `open` result or regular-league `draft` result can still span recruiting and recruitment-closed display groups. Regular tournament `draft`/`cancelled` rows stay hidden, while regular-league `draft` rows remain public with their capacity-derived display group.

## Bracket presentation overrides (2026-10-17)

`PATCH /admin/fixtures/:fixtureId` accepts `homeDisplayLabel` / `awayDisplayLabel`: optional nullable strings, trimmed, maximum 120 characters. Omission preserves the override; null or whitespace restores automatic text. Only presentation changes: registration IDs, fixture ID, advancement edges and results remain unchanged. Text-only requests use the existing mutation-admin gate and competition/fixture locks, and append a display-label audit action without invoking roster/result synchronization. Support/non-admin writes remain forbidden.

Admin bracket fixtures expose both nullable overrides. Slots expose `automaticLabel`, nullable `displayLabel`, and effective `label`. A BYE override is stored only on its slot; the linked quarter-final side reads/writes that same value. Assigned team names take display priority; BYE text remains secondary. Automatic source labels use the current source fixture number, while a custom override remains unchanged. Responses sort by phase/group order, fixture number, leg, stable ID; labels never affect ordering.

List/canvas/mobile share the same TeamMatch `startAt` (response `scheduledAt`), place snapshot and `fieldId`. Existing values require no migration or reentry. `scheduledAt: null` clears time; omission preserves it. Registered-field assignment sends `fieldId` without a simultaneous place replacement. Unassignment sends `fieldId: null` and `venue: ''` to clear the previous snapshot. BYE slots have no independent fixture number/time/field; edit those on the actual quarter-final. Slot team assignment still uses the existing slot endpoint and started/result lock. Saving labels and assigning a BYE team are separate explicit actions.

Schema migration `20261017010000_bracket_display_labels` adds nullable varchar(120) presentation columns without changing existing data. Regression and pending alpha evidence: [scenario](../../scenarios/bracket-display-edit.md).

### 2026-10-18 공개 대진 표시 후속

공개 상세와 공개 일정은 관리자와 동일한 side override/BYE 슬롯 값을 읽는다. 공개 일정 `GET /tournaments/:id/schedule`의 `items[]`·`unscheduled[]`는 팀·직접 입력 문구·슬롯 문구가 없는 사이드에도 저장된 진출 연결의 원천 라운드·현재 경기 번호·WINNER/LOSER를 읽어 `4강 1경기 승자`·`4강 2경기 패자`를 기존 `homeSlotLabel`·`awaySlotLabel`에 제공한다. 원천 경기가 현재 필터·페이지 밖이거나 시간 미정이어도 동일하다. 삭제된 원천은 제외하고, 연결 자체가 없으면 추정하지 않는다. 실제 팀 배정과 팀명 비공개 정책은 유지한다.

`groups[].groupTeams[].displayLabel`은 BYE의 저장 문구(그 외 null)로 팀 확정 후에도 보조 표시한다. 공개 `fixtures[].fieldId`는 canonical TeamMatch의 등록 경기장 ID다. 그림의 시각·경기장 표시는 같은 경기 ID의 `scheduledAt`·`venue`이며, venue는 등록된 field 이름을 우선하고 미등록 장소 snapshot을 다음으로 사용한다. null은 시간 미정/경기장 미정이다. 번호·문구 수정으로 실제 팀 배정·승자/패자 edge는 바뀌지 않는다.


공개 상세 `groups[].groupTeams[].byeTarget`은 BYE 슬롯이 연결된 `{ fixtureId, side: 'HOME' | 'AWAY' }` 또는 null이다. 팀 미배정·문구 변경과 무관하게 canonical TeamMatch의 homeSlotId/awaySlotId로 조회하며, 비부전승·미연결은 null이다. 대진 비공개 시 groups/fixtures 숨김 정책은 그대로다. 공개 그림은 이 명시적 연결을 우선하며 슬롯 없는 기존 대진은 기존 registration 배정 연결을 유지한다. 번호·정렬로 진출 관계를 추정하지 않는다.


### Admin roster player settings (2026-10-20)

`PATCH /api/v1/admin/registrations/:registrationId/players/:playerId/settings` accepts required
`jerseyNumber: number | null` and optional `goalkeeper: boolean`. Omitted GK preserves the stored value, including legacy null. Number is an integer 0–99; null clears it.
Owner/ops admins only (`getMutationAdmin`); support receives 403. Registration and active player must match
(404 otherwise). Existing admin roster mutability gates apply: lock/deadline can be bypassed, cancelled/terminal
competition states cannot. Active jersey duplicates within a registration return
409 `ROSTER_DUPLICATE_JERSEY_NUMBER`. The registration row lock serializes concurrent roster changes.
Number, goalkeeper, `player.settings` audit before/after, and roster resync outbox commit atomically.
Response is the serialized player; admin GET includes `jerseyNumber`, `goalkeeper`, and the existing nickname.
Eligibility is unchanged. Both tournaments and leagues use the same endpoint.
Uses the existing nullable goalkeeper column and scheduled-game roster synchronization; no new migration.
Existing competition-level GK precedence, legacy per-game roles and sport-specific goalkeeper codes are preserved. Live/final snapshots
are not rewritten. UI uses per-player edit/save/cancel; errors preserve the draft, and a blank number clears it. The UI sends GK only when changed, so a number-only edit does not erase legacy per-game roles.

## 공통 결선 진출팀 배정 (2026-10-21)

템플릿 없이 직접 만든 결선 및 불균등 조(14팀 4/4/3/3, 15팀 4/4/4/3 포함)를 지원한다. 기존 12강 전용 `round12-preview` / `round12-assignments`의 조 간 비교·선발·부전승 규칙은 변경하지 않는다. 관리자 목록/그림의 **결선 진출팀 배정**에서 일반 배정 또는 기존 12강 전용 배정을 연다.

- `GET /admin/tournaments/:tournamentId/bracket/finalist-preview`: `V1AuthGuard` + active admin(support 포함). 대회만 허용(정규 리그 404), format은 `group_knockout`이어야 한다. 응답 `{ version, sourceVersion, standingsChanged, groups, targets, blockedReason }`. `standingsChanged`는 마지막 공통 배정 감사 기록의 조별 성적 fingerprint와 현재 값을 비교한다. 바뀌면 재확인 안내를 표시하고 현재 결선 배정은 유지한다.
  - `groups[]`: `{ id, name, advanceCount, complete, teams, ranks }`. `teams[]`는 `{ registrationId, teamName, position, points, goalsFor, goalsAgainst }`, `ranks[]`는 `{ rank, state, registrationId? , tiedRegistrationIds? }`. 공식 순위를 읽기만 하며, 동률은 기존 조 순위 판정과 동일하다. 확정 등록이 아닌 팀은 후보가 아니다.
  - `targets[]`: `{ fixtureId, side: HOME|AWAY, label, groupId, slotId, currentRegistrationId }`. 첫 결선의 직접 배정 자리 및 후속 경기의 직행 자리만 반환하고, 기존 승자/패자 연결이 있는 자리는 제외한다. 후속 결선·3위전의 진출 연결이 빠졌으면 저장을 막는다. 조별 ENTRY를 공유하거나 자리와 경기의 등록이 어긋나면 `409 FINALIST_NOT_READY`.
  - 모든 조의 공식 결과/순위 반영이 끝나기 전에는 순위 정보와 차단 사유를 보여준다. 결선 시작·결과·기록 존재, 종료/취소/보관 대회도 차단한다.
- `POST /admin/tournaments/:tournamentId/bracket/finalist-assignments`: mutation admin만 허용. `{ version: SHA256(64), reason: string(1..500, 공백만 불가), assignments: [{ fixtureId: uuid, side: HOME|AWAY, registrationId: uuid }] }`(1..128자리). 공통 결선 수동 배정에서 템플릿의 조·순위는 기본 추천값이며 다른 조의 확정 참가팀도 경기 자리에 지정할 수 있다.
  - 전체 대상 자리 각각에 조별 참가 확정팀 한 팀씩 지정한다. 모든 자리 채움, 자리/팀 중복, 다른 대회·미확정·조별 외 팀, 승자 연결 자리 침범을 서버에서 검증한다. 운영자 배정안은 공식 순위와 다르게 선택할 수 있으며 원본 순위는 변경하지 않는다.
  - 공식 결과와 같은 대회→게임→팀매치 잠금 아래 미리보기를 다시 계산하고 버전을 비교한다. `409 FINALIST_PREVIEW_STALE`이면 다시 불러와 확인한다. 미리보기 `version`/`sourceVersion`은 조별 원천의 DB 반환 순서에 영향받지 않으며 같은 내용은 같은 fingerprint를 유지한다. 실제 공식 결과·순위·대진·시작 상태 변경은 계속 검출한다. 미완료/시작/구조 오류는 `409 FINALIST_NOT_READY`, 후보/중복 오류는 `422 FINALIST_ASSIGNMENT_INVALID`, DTO 형식/추가 필드는 공통 400 계약.
  - 자리가 없는 수동 대진에는 결선 GROUP_RANK 자리를 만들고 기존 결선 ENTRY는 sourceGroupId 없는 GROUP_RANK로 전환한다. BYE는 기존 동기화 경로를 유지한다. 공유 자리는 거부한다. 기존 조별 ENTRY, 경기 시간·장소, 승자/패자 연결은 보존한다. 팀 교환은 기존 batch assign 경로로 슬롯·경기·게임 사이드·일정·명단 재동기화를 처리한다.
  - 응답 `{ assignments: [{ slotId, registrationId }] }`. 전체 저장과 감사 `tournament.bracket.assign_finalists`(사유, 이전 배정, 이후 배정, preview version)는 한 트랜잭션이며 부분 성공은 없다. 동일 미리보기 버전은 저장 후 재사용할 수 없다.
- 화면의 자동 추천은 조별 진출 수 및 운영자가 조정한 조 내 순서를 사용한다. 교차 배정은 다른 조를 우선하며, 시드순은 조별 배정 순위→조 표시 순서 후 상하위 페어링이다. 조 간 승점 비교는 일반 자동 배정에 적용하지 않는다(조별 경기 수가 다른 경우 포함). 모든 초안은 수동 변경 가능하며 같은 조 재대결을 경고한다. 동률/운영자 조정은 명시 확인 후 저장한다.
- 2개 조 각3팀 진출·첫 경기2개·직행2자리의 교차 자동 추천은 A1-[B2/A3 승자], B1-[A2/B3 승자]로 배정한다. target의 `opponentWinnerFixtureId: string | null`은 직접 배정 자리의 상대가 단일 WINNER edge에서 오는 경우 그 source 경기 ID를 반환한다. 프런트는 실제 연결을 따라 배정하므로 경기 조회 순서나 직행 홈/원정에 의존하지 않는다. 연결 누락·중복은 추천 오류로 표시한다. sourceGroup/sourceRank 템플릿 바인딩보다 이 교차 규칙이 우선하며, 시드순·수동 선택/교환·명시 저장은 유지한다. 조1위와 같은 조3위의4강 재대결까지 금지하는 규칙은 아니다. 기존 데이터·시간·장소·승자 edge를 자동으로 변경하지 않는다.
- 저장된 배정은 공식 결과 정정으로 자동 덮어쓰지 않는다. 다시 열거나 **순위 다시 불러오기**로 최신 공식 순위와 현재 배정의 차이를 확인해 저장한다. 배정 초안은 서버에 저장되지 않으며 새 preview를 불러오면 운영자 확인 후 초기화한다. `standings-preview`의 기존 sourceGroupId 기반 채우기는 별도 호환 경로로 유지한다.
- DB schema/migration 변경 없음. 관련 모델은 `V1TournamentGroup`, `V1TournamentStanding`, `V1TournamentSlot`, `V1TournamentMatchDetails`, `V1TeamMatch`, `V1Game`, 진출 edge 및 관리자 감사 로그다. destructive seed/backfill은 없다.

경기0인 조별 ENTRY 배정 변경도 자리의 groupId를 기준으로 조 편성을 생성/해제한다. 최종 ENTRY 또는 비삭제·비취소 경기에 남은 팀은 해제하지 않으며 배치 교환은 모든 자리 변경 후 정리한다. 참가 신청/확정 상태와 팀 선수 명단은 변경하지 않는다. (2026-10-21, Task20261100)

## 목록·상세 이미지와 상세 숨김 (2026-10-22)

`POST /admin/tournaments`와 `PATCH /admin/tournaments/:id`는 `coverImageUrl`(상세용), `listImageUrl`(목록용) 및 `showDetailImage`(boolean, 기본 true)를 받는다. 두 URL은 각각 최대 1000자이며 null로 해당 사진만 제거할 수 있다. 생략한 PATCH 필드는 보존된다. `showDetailImage: false`는 사진을 삭제하지 않는다. 기존 mutation-admin 권한, PATCH `expectedVersion` CAS 및 감사 계약을 그대로 사용하며 충돌은 `409 TOURNAMENT_VERSION_CONFLICT`다. 업로드는 기존 이미지 업로드 API를 이용하며 업로드 성공만으로 대회 설정 저장 성공을 표시하지 않는다.

`showDetailImage`는 JSON boolean만 받으며 문자열 `"false"`·`"true"`, 숫자, 객체, 배열은 `400 VALIDATION_ERROR`의 `details.field=showDetailImage`로 거절한다. 전역 implicit conversion으로 이 값들을 boolean으로 강제 변환하지 않는다. 생략과 null은 기존 optional 계약대로 생성 시 기본 true, PATCH 시 변경 없음으로 처리한다. 관리자 이미지 미리보기는 마스터 종목의 표시 이름으로 기존 종목 기본 그래픽을 선택한다.

관리자 응답은 원본 두 URL과 `showDetailImage`를 반환한다. 공개 상세도 이를 반환한다(리그 거울의 기존 cover fallback 유지). 공개 목록의 `coverImageUrl`은 기존 소비자 호환을 위해 `listImageUrl ?? coverImageUrl`이며 `listImageUrl`도 포함한다. 프론트 기본 목록은 목록 사진을 우선한다. 상세는 상세 사진→목록 사진→종목 기본 그래픽 순으로 표시하며 `showDetailImage: false`면 업로드·기본 이미지와 전체 영역을 렌더하지 않는다. 제목·본문·목록·홍보 노출은 유지된다. 새 설정은 정규 대회용이며 정규 리그의 기존 표시 정책은 유지한다.

DB는 기존 `V1Tournament.listImageUrl`을 재사용하고 `v1_tournaments.show_detail_image BOOLEAN NOT NULL DEFAULT true`를 migration으로 추가한다. 기존 행은 true다. 홈/목록 홍보 카드의 기존 전용 이미지와 문구는 호환 유지하며, 기본 사진을 사용할 때 목록→상세 사진을 따른다. 상세는 홍보 전용 이미지를 fallback으로 사용하지 않는다.


### Categorized prize plans

`prizeBreakdown` remains a nullable string stored on `V1Tournament`; no schema migration is required. Create/update DTOs accept up to 4,000 characters (previously 500) to accommodate the existing 12-row editor plus category metadata. This is the prize plan, separate from actual award recipients.

Legacy delimiter-separated text remains readable. New admin saves use `@teameet/prizes/v1:` followed by a JSON array of `{ category, label, amount }`. Category is one of `팀 시상`, `개인 시상`, `기타 시상`. Readers must use `parsePrizeRows` / `splitPrizeSegments` instead of rendering the encoded field directly. Explicit category wins over label inference, including arbitrary or multiword personal award names. Unclassified legacy rows use name-based inference; former raffle/event rows belong to `기타 시상`. Team aliases `우승/1위/1등`, `준우승/2위/2등`, and numeric `N위/N등` map to the same position for grouping and winner links. Separate categories never merge, and personal awards never acquire a team winner through a rank-like name. Empty saved rows clear the field with `null` on the info editor.


## 대회 결선 표시 순서 (2026-10-28)

`GET /admin/tournaments/:id/bracket`의 groups 및 fixtures 기본 표시 순서는 조별/이전 라운드 → 4강 → 3·4위전 → 결승이다.
기존 group.sortOrder, fixtureNumber, legNumber, 참가 등록, 점수, 경기 시각 및 승자·패자 연결은 변경하지 않는다.
조회 배열의 표시 정렬만 바뀌며 저장·마이그레이션은 없다. 어드민 desktop/mobile도 같은 기본 순서를 사용한다.
실제 시각으로 정렬하는 일정 API/화면은 기존 시간순을 유지한다.
공개 종료 결과는 결승 → 3·4위전 → 4강 → 이전 라운드로 읽는다.
단판은 단일 경기로 표시하며, 합산은 같은 단계/편성·경기번호의1·2차전이 모두 공식 점수와 같은 참가팀 식별자를 가질 때만 보여준다.
팀명으로 같은 대진이라고 추정하거나 미확정 점수를0점으로 합산하지 않는다.

### 정규리그 + N개 토너먼트 (`league_knockouts`)

#### 토너먼트 하나의 진출팀 확정 (2026-11-06)

`PUT /api/v1/admin/tournaments/:tournamentId/bracket/multi-finals/assignment`

- body: `{ expectedRevision: number, finalName: string, registrationIds: UUID[], assignmentPolicy?: "rank_order" | "cross_group_top3", sourceVersion?: string, tiePicks?: { groupId: string, rank: number, registrationId: UUID }[] }`. `tiePicks`는 아래 "동률"의 선택이다. 이름은 저장된 토너먼트 이름과 정확히 일치하며 배열 순서가 시드 순서다.
- 기존 `V1AuthGuard`와 `getTournamentMutationAdmin`을 적용한다. owner/ops 또는 해당 대회 디렉터만 쓰며 support/조회 역할/타 대회 배정은 거절한다.
- 예선 공식 결과와 순위 반영 완료 후 생성된 해당 결선의 모든 GROUP_RANK 자리를 원자적으로 채운다. 자리 수는 기존 대진과 같아야 한다. 임의의 크기 변경·대진 재생성·일정 변경은 하지 않는다.
- 다른 토너먼트의 설정/명단/경기는 유지한다. 다른 토너먼트가 LIVE여도 선택한 토너먼트가 시작 전이면 배정할 수 있다. 같은 팀은 두 결선에 중복 배정하지 않는다. 다른 결선에 저장된 명단의 참가 상태는 이 요청에서 수정하지 않는다.
- stale revision은 `409 MULTI_FINAL_STALE`, 미완료 예선은 `409 MULTI_FINAL_PRELIMINARY_INCOMPLETE`, 없는/불일치 대진은 `409 MULTI_FINAL_BRACKET_REQUIRED`, 선택한 결선의 시작·기록·결과는 `409 BRACKET_LOCKED`, 잘못된 팀/중복/자리 수/이름은 `422 MULTI_FINAL_INVALID`다. CAS 실패 후 새 명단을 다시 조회해야 한다.
- 잠금은 대회 bracket advisory lock → 선택 결선 Game id 순서이며, 실제 슬롯 변경과 JSON 명단/revision 증가 및 `tournament.multi_finals.assign` 감사는 한 트랜잭션이다. 응답은 최신 multi-finals GET과 같은 view다. 명시적으로 선택한 팀은 이후 예선 결과 재계산으로 덮어쓰지 않는다.
- `finals[].standingsChanged`(boolean, 2026-11-07): 확정한 배정 이후 그 토너먼트가 쓰는 예선 조의 **순위 순서**가 바뀌었는지다. 확정 때 `tournament.multi_finals.assign` 감사 `afterJson.standingsSnapshot`(`[{ groupId, registrationIds }]`, 진출 규칙이 가리키는 조마다 저장 순위 순서)을 남기고, GET은 같은 토너먼트의 가장 최근 확정 기록과 지금 저장 순위를 비교하되, 그 토너먼트 진출 규칙 `{ groupId, rank }`가 가리키는 순위의 팀만 본다(저장 때와 지금 해당 순위의 팀이 다르거나 한쪽에만 팀이 있으면 바뀐 것. 확정 뒤 규칙이 저장 때 없던 조를 가리키면 그 순위는 바뀐 것으로 본다). 그래서 1~3위를 쓰는 토너먼트와 4~6위를 쓰는 토너먼트는 1·2위가 바뀌면 앞쪽만, 3·4위가 바뀌면 둘 다 알린다. 순서만 비교하므로 승점·득점만 바뀌고 순서가 같으면 `false`다. 명단이 없는(미배정) 토너먼트, `standingsSnapshot`이 없는 옛 확정, 감사 기록의 명단이 지금 저장 명단(순서 포함)과 다른 경우(확정 뒤 다른 경로로 명단을 바꾼 경우)는 비교하지 않고 `false`다. 이 값은 안내용이며 저장된 배정을 자동으로 바꾸지 않는다. 대진 생성 미리보기와 저장 설정(`multiFinals`)에는 싣지 않는다.
- `finals[].tiePicks`(`{ groupId, rank, registrationId }[]`, 2026-11-07): 그 토너먼트의 가장 최근 확정(`tournament.multi_finals.assign`)에서 운영자가 동률 자리마다 고른 팀이다. 확정 때 감사 기록 `afterJson.tiePicks`에 남기고(`standingsSnapshot`과 같은 감사 기록), GET은 감사 기록의 명단이 지금 저장 명단(순서 포함)과 같을 때만 돌려준다. 고른 팀이 없던 확정, `tiePicks`가 없는 옛 확정, 명단을 다른 경로로 바꾼 경우, 모양이 어긋난 기록은 `[]`다. 대진 생성 미리보기와 저장 설정(`multiFinals`)에는 싣지 않는다.
- **동률(2026-11-07)**: 저장 순위 비교기(승점 → 맞대결 → 득실 → 득점 → 페어플레이)가 마지막 시드 추첨 단계까지 가서야 갈린 팀들만 동률이다. 맞대결·페어플레이로 갈린 쌍은 동률이 아니고 리그 계산기로는 판정하지 않는다. GET은 동률 팀의 `groupStandings[].rows[].tiedRegistrationIds`에 같은 묶음 팀 전체를 싣는다(동률 아니면 `[]`). 진출 규칙이 가리키는 순위가 동률 묶음에 속하면 그 규칙은 `finals[].unresolved`에 `{ groupId, rank, state: 'tied', tiedRegistrationIds }`로 들어가고 `suggestedRegistrationIds`에서 빠진다. 규칙이 가리키는 순위만 비우므로 토너먼트에 걸친 동률(3위는 프리미어, 4위는 챌린지)과 같은 토너먼트 안에서 시드가 달라지는 동률(1·2위) 모두 해당하며, 어느 규칙도 가리키지 않는 순위의 동률은 배지만 보인다. `assignment-preview`는 동률 자리를 `null`로 비운 채 `sourceVersion`과 함께 성공하고(409로 막지 않는다), 운영자가 동률 팀 중 하나를 골라 채운 전체 명단을 `PUT /assignment`로 확정한다. 동률 판정에는 저장된 페어플레이 점수와 대회 경기 규칙의 승점이 쓰인다. `cross_group_top3`는 누가 몇 위인지 정해져야 하므로 그 토너먼트의 동률 자리마다 `tiePicks`로 팀을 골라야 하고(아래), 하나라도 비면 미리보기와 확정 모두 `409 MULTI_FINAL_RANK_TIED`("동률 자리에 올릴 팀을 먼저 골라 주세요.")다. 결과가 덜 끝난 조는 동률이 아니라 `group_incomplete`로 남아 `409 MULTI_FINAL_PRELIMINARY_INCOMPLETE`다.
- `finals[].capacity`는 선택적인 명시적 자리 수(정수≥2)다. 신규 생성 UI는 `capacity`와 빈 `rules`로 팀 미정 대진을 먼저 만들고, 별도 규칙 UI에서 각 조 순위별 목적지를 연결한다. rules 수가 capacity를 넘거나 명시 명단 길이가 capacity와 다르면 422다. 이전 저장 데이터와 클라이언트의 capacity 생략은 기존 `registrationIds.length` 또는 `rules.length`를 사용하며 슬롯/일정을 마이그레이션하지 않는다. 규칙 편집 UI는 이 크기와 기존 승인 명단을 고정해 순위 연결 변경만으로 실제 팀/대진 크기가 바뀌지 않도록 한다. 새 추천 명단의 적용은 별도 assignment 확정이다.
- **진출 규칙의 시드 순서 (2026-11-07)**: `finals[].rules`의 배열 순서가 곧 추천 시드 순서(앞이 높은 시드, 짧은 대진의 부전승은 시드 1부터)다. 서버는 `POST /setup`·`PUT /preliminary`·`PUT /selection`이 규칙을 저장할 때 **순위가 높은 규칙을 앞에, 같은 순위끼리는 예선 조 순서(setup/preliminary는 `groups` 배열 순서, selection은 저장된 조 순서)로** 정렬해 저장하고 응답의 `rules`도 정렬된 순서다. 요청한 배열 순서는 시드에 영향이 없다(A1·A2·A3·B1·B2·B3로 보내도 A1·B1·A2·B2·A3·B3로 저장). 같은 순위끼리 조 순서를 따르는 것은 임시 기본값이며, 시드를 바꾸려면 위 assignment의 `registrationIds` 순서를 직접 정한다. 이미 저장된 대회의 규칙은 다시 저장하기 전까지 저장된 순서 그대로이고, GET의 추천은 읽을 때 재정렬하지 않는다. 웹의 토너먼트 배정 규칙 화면은 저장된 순서가 순위 순이 아니면 바꾼 것이 없어도 저장 버튼을 켜고, 저장하면 `PUT /selection`으로 같은 규칙을 다시 보내 서버가 새 순서로 저장한다.
- `POST /assignment-preview`: `{ expectedRevision, finalName, assignmentPolicy?: 'rank_order' | 'cross_group_top3', tiePicks?: { groupId, rank, registrationId }[] }` → `{ revision, finalName, assignmentPolicy, registrationIds, sourceVersion }`. 관리자/디렉터 전용 읽기 미리보기로 명단/대진을 저장하지 않는다. 기본값 `rank_order`는 저장된 진출 규칙 순서(아래 "진출 규칙의 시드 순서")대로 늘어놓은 공식 저장 순위, `cross_group_top3`는 아래 교차 배치다. `registrationIds`는 시드 순서의 `(string | null)[]`이고 `null`은 그 규칙의 순위가 동률이라 비워 둔 자리다(아래 `unresolved`·동률 규칙). `sourceVersion`은 공식 순위 원천을 해시하며 확정 시 달라지면 `409 MULTI_FINAL_STALE`다. 미리보기/확정 사이 예선 정정은 게임 행 잠금 후 재검증한다.
- `cross_group_top3`는 예선 4개 조 각각의 1~3위가 한 결선의 12개 규칙 자리를 구성할 때만 GET의 `crossGroupTopThreeAvailable=true`로 제공한다. config의 조 순서 A/B/C/D에서 1위는 시드1/2/3/4(12강 부전승)이고, 해당 8강 상대 쪽의 2위는 B/C/D/A로 고정한다. 3위는 해당 12강의 2위 및 다음 8강의 1위와 같은 조가 되지 않는 모든 유효 순열 중 균등 추첨한다. 동일 조 회피는 12강·8강에 한정하며 4강부터는 같은 조 팀이 다시 만날 수 있다(1위와 2위 쌍 포함). 배치 규칙은 바꾸지 않고 확인 단계에서 안내한다. 확정은 미리 본 배열을 그대로 사용하며 재추첨하지 않는다. 서버는 시드 배열과 실제 저장된 12강→8강 연결까지 검사해 같은 조 회피가 깨지는 편집 대진을 422로 거절하고 선택 정책을 JSON 명단 및 감사에 보존한다. 팀/시드를 직접 바꾸면 UI는 `rank_order` 수동 배치로 전환한다.
- **동률 팀 고르기(`tiePicks`, 2026-11-07)**: `assignment-preview`와 `assignment` 요청이 받는 선택적 배열(최대 64개)로, 한 항목이 "그 조의 그 순위 자리에 이 팀을 올린다"(`groupId`·`rank`·`registrationId`(UUID v4))이다. 항목은 그 토너먼트의 `unresolved` 중 `state: 'tied'`인 자리여야 하고 팀은 그 자리의 `tiedRegistrationIds`에 있어야 하며, 같은 자리를 두 번 고르거나 같은 팀을 두 자리에 고르면 `422 MULTI_FINAL_INVALID`다. `cross_group_top3`는 동률이 아닌 순위는 공식 저장 순위로, 동률인 순위는 `tiePicks`로 조별 1~3위를 정해 같은 교차 규칙(1위 부전승·2위 교차 고정·3위 동일 조 회피)으로 추첨한다. 이 토너먼트의 동률 자리를 모두 고르지 않으면 `409 MULTI_FINAL_RANK_TIED`, 동률이 없으면 `tiePicks` 없이 전과 같다. `rank_order`는 고르지 않아도 되고(보내면 같은 규칙으로 검증만 한다) 미리보기 응답은 그대로 동률 자리를 `null`로 둔다. `assignment`는 `tiePicks`의 모든 팀이 `registrationIds`에 있어야 하고(아니면 `422`), 교차 배치는 `registrationIds`가 `tiePicks`를 반영한 조별 1~3위로 만든 시드와 맞아야 한다. 확정하면 `tiePicks`가 감사 기록에 남고 `finals[].tiePicks`로 조회된다. 같은 예선 동률이 다른 토너먼트에도 걸리면(3위는 프리미어, 4위는 챌린지) 토너먼트마다 따로 고른다.
- `preview`/`generate`는 결과가 모두 나왔어도 추천만으로 자동 명단을 확정하지 않는다. 미승인 결선은 명시 capacity(생략한 이전 계약은 규칙 자리 수)를 유지한 빈 대진이며 실제 팀 반영은 위 확정 API로 분리한다. 이미 승인된 명단은 유지한다.
- 결과를 포함하는 관리자 목업 생성도 빈 대진 생성 후 결선별 `assignment-preview` → `assignment`를 순서대로 수행한다. 각 확정의 최신 revision과 sourceVersion을 사용하고, 모든 결선 확정 뒤 명단을 동기화한다. 배정 실패를 빈 결선 생성 성공으로 숨기지 않는다.
- 화면은 기존 모달 재사용(A안)으로 대진 생성, 토너먼트 배정 규칙, 토너먼트별 진출팀 배정을 별도 진입점으로 제공한다. 확정 전 대진 확인은 저장하지 않으며 확정 후 모달에서 다른 토너먼트를 이어서 선택할 수 있다. 모달 위쪽에는 `standingsChanged`인 토너먼트에 "마지막 배정 이후 조별 순위나 결과가 바뀌었어요" 안내가 뜬다. 대진 확인 단계에서는 `cross_group_top3` 확정에 "4강에서는 같은 조 팀이 다시 만날 수 있어요"를, `rank_order` 확정에는 결승·3·4위전을 뺀 경기 줄마다 "같은 조 재대결 가능: 팀 vs 팀"을 붙인다. 후자는 서버가 저장한 대진 연결(미정 승자 쪽은 이길 수 있는 모든 팀)과 지금 시드 순서로 화면이 계산하며 배치를 바꾸지 않는다.


PR1858의 정규대회 분리 결선을 일반화한 별도 `format`이다. `kind=regular_tournament`이며 시즌 승강 정규리그가 아니다. 기존 `group_knockout`은 유지한다.

인증은 `V1AuthGuard`; GET은 활성 관리자(support 포함) 또는 해당 대회의 활성 디렉터, 모든 쓰기·미리보기는 owner/ops 또는 해당 대회의 활성 디렉터를 요구한다. `reset`과 예선 편집도 같은 대회 범위 검사와 사용자·배정 감사 경로를 사용하며, 타 대회·해제·만료 배정·조회 역할은 403이다. 기존 시작/이벤트/결과 보호, revision·잠금·원자성은 유지한다. prefix는 `/api/v1/admin/tournaments/:tournamentId/bracket/multi-finals`이다.

| Method/path | Contract |
|---|---|
| GET `/` | `revision`, 예선 `groups`, 이름·규칙·저장 명단·`suggestedRegistrationIds`·`unresolved`·`manual`·`standingsChanged`·`tiePicks`를 포함한 `finals`, 확정 참가팀 `registrations`, `generated`, 조별 전체 `groupStandings`(groupId/name/complete/rows). rows는 registrationId/teamName/position/points/wins/draws/losses/goalsFor/goalsAgainst/tiedRegistrationIds. complete는 모든 자리 배정·공식 결과·최신 순위 반영까지 확인한다. |
| POST `/setup` | `{ expectedRevision, groups:[{name,capacity,legs,registrationIds?}], finals:[{name,rules:[{groupId,rank}],thirdPlace,registrationIds?}] }`. 초기 `groupId`는 groups 배열의 0부터 시작하는 인덱스 문자열. 예선 조·자리·풀리그만 생성하고 반환 시 실제 group UUID로 바꾼다. 이미 예선이 있으면 409. |
| POST `/reset` | `{ expectedRevision }`. 독립 액션으로 모든 예선·결선 대진과 일정·자리·순위·결선 팀 선택을 초기화한다. 참가 신청, 예선 조 UUID/설정/팀 선택, 결선 이름·진출 규칙은 유지한다. 시작/이벤트/공식 결과/누락 Game이 하나라도 있거나 대회 종료·취소·보관 상태면 `409 BRACKET_LOCKED`. 경기 행 잠금 후 검사하고 전체 정리·revision 증가·감사를 같은 트랜잭션에서 처리한다. 성공 응답은 GET view. |
| PUT `/preliminary` | setup과 동일 payload. 기존 설정이 있고 대회 전체에 살아 있는 대진이 하나도 없을 때만 예선 편성을 재생성한다. 기존 대진이 있으면 자동 초기화하지 않고 `409 BRACKET_NOT_EMPTY`. 규칙 groupId는 편집한 groups 배열 인덱스 문자열이며 저장 시 새 UUID로 연결한다. 시상 범위의 결선 삭제/이름 변경은 기존 rescoping 보호를 적용한다. 성공 응답은 GET view. |
| PUT `/selection` | `{ expectedRevision, finals }`. 이후 `rule.groupId`는 실제 예선 UUID. 같은 이름·순서·참가 자리 수·3/4위전 구조면 기존 대진을 보존하고 명단만 저장한다. 구조가 달라지면 시작 전 결선만 비운다. 시작/결과/이벤트가 있는 결선은 409. |
| POST `/preview` | 저장된 승인 명단만 반영해 `plan`, 결선별 명단, `counts`, `revision`, `previewHash`를 반환. 승인 전 명단은 예선 완료 여부와 관계없이 registrationIds=null로 유지하고 rules.length만큼 실제 미정 시드를 만든다. 경기 번호는 살아 있는 예선 최대 번호 다음부터 시작한다. |
| POST `/generate` | `{ expectedRevision, previewHash, requestId }`. 대회 잠금 안에서 재검증 후 N개 결선과 부전승/승자·패자 연결을 원자적으로 생성. 미정 명단은 슬롯을 비운 상태로 생성한다. 같은 구조의 후속 배정은 기존 경기 ID·일정·장소·진출 연결을 유지하고 시드를 일괄 교체한다. 같은 requestId/hash는 기존 결과 반환; hash가 다르면 409. |

`registrationIds` 생략/null은 순위 기반 제안이다. 팀이 아직 미정이면 명시 capacity 또는 이전 계약의 진출 규칙 수로 대진을 먼저 만들며, 미정 자리를 부전승으로 취급하지 않는다. 실제 참가팀을 배정한 뒤에는 승인 명단을 저장하므로 순위 재계산으로 덮어쓰지 않는다. 명시적인 배열은 수동 명단이며 빈 배열도 초안으로 저장할 수 있지만 명시적 2팀 미만 결선은 생성할 수 없다. 규칙과 팀이 모두 없는 결선도 규모를 추측하지 않고 422로 거절한다. 같은 대회 확정팀의 수동 교체·이동과 한 팀/순위 출처당 한 결선 제한은 유지한다. 순위 채우기 API는 이 결선의 직접 선택 시드를 변경하지 않는다.

관리자 UI는 대진 생성(예선 편성→토너먼트 규칙→미리보기)과 진출팀 배정(전체 순위/동률·자동 선택/수동 변경→미리보기)을 분리한다. 배정 UI는 전체 예선 공식 순위 반영 뒤 활성화하며 기존 자리 수에 맞는 명단을 요구한다. 동률은 후보를 보여주되 임의 확정하지 않는다 — 배정 화면은 동률 팀에 배지를 달고, 걸친 자리는 비워 둔 채 창 안에서 운영자가 동률 팀 중 하나를 고르게 한다.

GET은 살아 있는 전체 경기 수 `fixtureCount`, 예선 경기 수 `preliminaryFixtureCount`, 각 예선 `groups[].registrationIds`를 함께 반환한다. 조 밖의 수동 경기까지 전체 경기 수로 편집 잠금을 판정한다. 팀 선택은 실제 ENTRY 자리 순서이며 초기화 뒤에도 보존한다. 예선 단계의 초기화와 편성 수정은 독립 액션이다. 기존 대진이 있으면 편성은 읽기 전용이며 초기화를 자동 실행하지 않는다. 대진이 없으면 조 수·이름·정원·회전과 확정 참가팀의 수동/무작위 배정을 편집한다. 예선 그룹 registrationIds는 정원 이하의 부분 배열도 허용하며 나머지는 미정 자리다. 같은 팀의 조 간/조 내 중복, 정원 초과, 미확정/다른 대회 팀은 422다. UI는 빈 선택을 제거한 DTO 호환 배열을 보내고 자동 배정 뒤 미배정 팀 수를 표시한다. 초기화 실패를 성공 처리하지 않는다.

공개 `/tournaments/:id/bracket`의 순위·대진표는 `league_knockouts`에도 조별리그/결선 보기를 제공한다. 공개 상세의 `groups[].phase`, `standings`, `qualificationByTrack`, `bracketTrack`, `fixtures`를 그대로 사용하며 팀 미정 결선도 표시한다. 예선에 아직 팀·성적이 없으면 조별 영역을 유지하고 순위 행은 지어내지 않는다. 기존 대진 공개 시각·신원 가림 계약은 유지한다.

결선 라운드 이름(2026-11-06): 부전승이 있는 첫 라운드는 틀 칸 수가 아니라 실제 팀 수로 부른다(12팀 `12강`, 6팀 `6강`, 짝수 6팀 이상이고 2의 제곱이 아닐 때만). 결선 그룹 이름(`프리미어 · 12강`)과 경기 `round` 값에 들어가고, 그룹 `phase`(round16·quarter…)는 틀 기준 그대로다 — 순서·시드 검증·단계별 경기 방식이 그 코드를 쓴다. 홀수 팀(5·7·9…)은 틀 기준 이름을 유지한다. 단 3팀 토너먼트의 첫 라운드(2·3위전, 1위는 부전승)는 `4강` 대신 `준결승`이다(2026-11-13, 그룹 `phase`는 `semi` 그대로). 이미 생성된 결선은 이름이 그대로라 대진 초기화 후 다시 만들어야 바뀐다(다시 생성은 기존 슬롯을 `bracketTrack + phase + position` 으로 짝지어 이름이 달라도 기존 대진·일정을 지우지 않는다).

예선 조 수·팀 수에 기존 8/16/64팀 또는 240경기 템플릿 상한을 적용하지 않는다. 최소 조당 2팀, 1/2회전이다. 서버/DB의 정수·요청 및 트랜잭션 자원 한계는 여전히 적용되며 실패를 부분 성공으로 처리하지 않는다. 결선은 2팀 이상이며 3·4위전은 4팀 이상에서 가능하다.

결선 범위 `bracketTrack`은 이 방식에서 토너먼트 이름(중복 불가)이다. `overall/upper/lower`는 기존 범위를 위해 예약한다. 대진 그룹·시상·개인상 유일키·알림 identity가 이 범위를 사용한다. 토너먼트 삭제/이름 변경 시 연결된 시상을 먼저 재지정해야 한다. 결선 참가팀을 바꾸는 일반 자리/직접 경기 편집 대신 위 selection API를 사용한다. 기존 slot 배정 API로 예선 빈 자리는 배정할 수 있다.

오류: `MULTI_FINAL_INVALID`(422: 잘못된 순위/중복/다른 대회·미확정 팀/자리 수 부족), `MULTI_FINAL_STALE`(409: revision/preview 변경), `MULTI_FINAL_RANK_TIED`(409: 교차 배치인데 동률 자리를 `tiePicks`로 다 고르지 않음), `MULTI_FINAL_SELECTION_REQUIRED`(409: 전용 편집 필요), `BRACKET_LOCKED`, `BRACKET_TRACK_AWARDS_REQUIRE_RESCOPING`. 미확정 순위는 더 이상 대진 선생성을 409로 막지 않는다. 기존 응답 envelope/권한 오류 계약은 동일하다. 운영자 변경 전후 명단·규칙과 생성 요청을 감사 로그로 남긴다.


### 토너먼트별 최종 순위와 공용 mock 계약 (2026-11-03)

분리·이름 결선의 공개 결과 화면은 각 `groups[].bracketTrack` 안에서 공식 완료된 `final` 및 `third_place` 경기만 사용한다. 단 결승 이전 경기가 정확히 1개인 3팀 토너먼트(1위 부전승, 3·4위전 없음)는 그 준결승에서 진 팀을 3위로 함께 싣는다(웹 계산 — 응답 필드는 그대로). 4팀 이상 대진에 3·4위전이 없으면 3위 이하는 싣지 않는다. 결승의 우승/준우승과 3·4위전의 3/4위를 각각 표시하며 정규 점수가 같으면 공식 승부차기 점수를 따른다. 표시용 round 이름이 달라도 group phase가 판정 기준이며 다른 토너먼트의 결과와 섞지 않는다.

공용 MSW의 named-finals fixture는 샘플 4팀·예선 2개 조로 이미 설정된 대회다. `named-finals-fixtures.ts`와 `named-finals-handlers.ts`가 시상 GET/PUT 및 공개 상세를 같은 상태로 제공하며 빈 배열 저장은 두 응답 모두 초기화한다. 실제 api-client wire 검증은 MSW 공용 등록을 사용해 실패 시 이전 상태 보존·권한·시상 범위·수동 명단·stale preview·중복 생성 재생을 확인한다. 미확정 순위는 성공으로 꾸미지 않고 409로 반환한다. 샘플에는 새 예선 생성이 없으며 setup은 실제 이미 설정된 대회처럼 409다. 이는 실제 DB/alpha QA를 대체하지 않는다.


### 디렉터 관리와 최신 대회 기능 통합 — 2026-11-04
담당 대회의 활성 디렉터는 다중 결선 조회·설정·선택·미리보기·생성, 결선별 시상 세트, 단계·조·경기 시간 설정과 개별 경기 시간 조회도 사용할 수 있다. 다른 대회·해제 배정은 도메인 읽기/쓰기 전에 403이다. 생성 요청 재시도는 관리자와 디렉터의 감사 이력을 함께 조회하고, 파생 경기 설정 버전의 생성 감사도 실제 디렉터 사용자·배정으로 기록한다. 전역 경기 설정 카탈로그 작성·대회 생성 권한은 확장하지 않는다.

### Stable final destination colors
- `NamedFinalDto.id` is an optional UUID returned by multi-finals GET/setup/selection. Editors must round-trip it when renaming or reordering. Unknown or duplicate IDs are rejected. New finals omit it. Legacy requests without IDs match by unchanged name; renaming without an ID creates a new destination.
- Admin final responses include server-owned `colorIndex`; do not submit it. The JSON config persists final identity, colorIndex and monotonic nextColorIndex (no schema migration). Existing configs derive colors from stored order and persist on mutation. Generate/reset/assignment retain identity and color.
- Public tournament detail `groups[].qualificationByTrack[track].colorIndex` identifies the stable destination color. Null qualification stays null; completion/publication/privacy gates are unchanged. Built-in upper/lower use 0/1. Palette order: blue, orange, teal, purple, rose, ochre, indigo, brown, olive, mauve. Indices beyond 9 cycle the palette; destination text remains present. Deleted indices are not compacted.

- Public `groups[].bracketColorIndex` exposes the stored named-final color on knockout groups independently of preliminary completion, allowing consistent filter dots before teams qualify.

- Admin GET bracket `groups[].bracketColorIndex` mirrors the server-owned named-final color so vertically separated admin diagram sections use the same destination colors as public standings and filters. No additional query or migration.


### 조 이름과 결선 규모 표시 (2026-11-06)

`PATCH /admin/groups/:groupId`의 `name`은 `league_knockouts`에서도 구조/경기 진행 상태를 바꾸지 않고 수정할 수 있다. 공백 이름은 400 `GROUP_NAME_REQUIRED`, 진출 수 동시 수정은 409 `MULTI_FINAL_SELECTION_REQUIRED`다. 기존 관리자 mutation 권한과 대진 advisory lock·감사 로그를 적용한다. 예선 이름은 `multiFinals.groups[].name`에 원자적으로 동기화하고 이름 변경 시 `multiFinalsRevision`을 증가시켜 기존 진출팀 편집의 revision 검증을 유지한다. 결선 단계 조 이름 변경은 토너먼트 identity/bracketTrack/규칙/팀 배정/시상 범위를 바꾸지 않는다.

새 N개 토너먼트의 강수 생성 규칙은 선행 PR #2181이 담당한다(짝수 6팀 이상, 2의 제곱 제외; 홀수는 기존 명칭 유지). 이 후속 변경에는 생성기 중복 수정을 포함하지 않는다. 12팀의 대진은 내부 round16 구조·4팀 부전승·8강 연결을 유지하면서 표시 round/name만 12강으로 저장한다. 기존 대진의 자동 생성 이름/round는 migration으로 보정하며 운영자 지정 이름과 phase·경기 ID·결과·edge·slot은 보존한다. 사용자 일정·대진·경기 이름은 저장한 그룹 이름을 우선하며 단계 판정은 이름 변경과 분리한다.

## 단계형 대회 구성 (2026-11-09)

기존 생성 형식·데이터는 유지한다. `/admin/tournaments/new` 에서 진행 방식 「여러 단계」를 고른 경우에만 `stagePlan`(팀 수에 맞춘 기본 예선 구성)을 함께 보낸다. 옛 `/new-staged` 는 `/new?format=staged` 로 이동한다. 단계 구성은 초안 뒤 대진 탭에서 바꾼다.
DB `format`은 호환용 `league_knockouts`를 사용하며 새 엔진 판정은 `stagePlan != null`이다. 이를 기존 N개 토너먼트로 재해석하지 않는다.

### 생성·초안 변경
- 기존 `POST /admin/tournaments`에 선택 입력 `stagePlan: {version:1, stages:[{key,name,pools:[{key,name,format,capacity,legs,sources:[{poolKey,rank}]}]}]}`.
- `format=league_knockouts`, `sixTeamMode=false`, 첫 단계 정원 합계=`teamCount`가 필수다. 기존 입력에 `stagePlan`을 자동 추가하지 않는다.
- 1~8단계, 단계당1~16편성, 편성당2~64팀, 총240경기 이하. 리그1/2회전, 토너먼트는 단판(3·4위전 없음).
- 첫 단계는 sources=[]이고 참가팀을 직접 배정한다. 이후 단계의 sources는 정원만큼 지정한다.
  이전 단계의 리그 모든 순위 또는 토너먼트1/2위만 출처로 지원한다. 같은 출처 순위는 같은 대상 단계에서 중복할 수 없다.
- 단계·편성의 안정 key를 연결에 사용하고 이름은 표시용이다. 동일 단계의 편성 이름과 단계 이름은 각각 중복을 거부한다.
- 일반 `PATCH /admin/tournaments/:id`의 기존 `expectedVersion` CAS로 대진 생성 전 구성 변경 가능.
  기존 대회에 stagePlan 추가, stagePlan 제거(null), 생성 후 구조 변경은 거부한다. 같은 구성을 재전송하면 확정 스냅샷을 덮어쓰지 않는다.
- 관리자 조회에는 단계형 행에만 `stagePlan`(구조 정의)과 `stagePlanRevision`이 추가된다. 원시 확정 사유/내부 스냅샷은 내보내지 않는다.

### 단계별 관리 API
| 경로 | 계약 |
|---|---|
| GET /admin/tournaments/:id/stages | 대회별 admin/director 조회 권한. config, revision, pools, 확정 참가팀 목록 반환 |
| POST /admin/tournaments/:id/stages/generate | 대회 mutation 권한. `{expectedRevision}`. 미정 대진 전체 생성; 이미 대진이 있으면 거부 |
| PUT /admin/tournaments/:id/stages/assignment | 대회 mutation 권한. `{expectedRevision,poolKey,registrationIds,sourceVersion,reason?}`. 해당 편성 전체 참가팀만 원자적 확정. 이미 확정해 낡지 않은 배정(자리 순서·reason·`overrideCandidates`·`sourceVersion` 모두 같음)을 다시 보내면 `expectedRevision`이 옛 값이어도(재시도·두 번 누르기) 아무것도 바꾸지 않고 200으로 현재 상태를 돌려준다(revision·감사 기록·진출 알림 그대로). 값이 하나라도 다르면 옛 revision은 `STAGE_PLAN_STALE` 409다. 초안·낡은 확정은 같은 팀이어도 새로 확정한다 |

- 조회 pool: stageKey/stageName/stageIndex, generated/assigned/complete/started/stale, slots,
  registrationIds, candidates(자리별 가능한 팀), sourceVersion, standings, fixtureIds를 제공한다.
- 서로 다른 단계에서 동일 참가팀이 다시 참가하는 것은 허용하며, 같은 단계의 편성 간 중복은 거부한다.
- 이전 편성의 모든 공식 결과가 반영돼야 추천 후보를 반환한다. 동률은 후보 중 선택하고 reason이 필수다.
  순위 출처 밖 배정은 아래 명시적 `overrideCandidates` 계약으로만 허용한다.
- expectedRevision/sourceVersion으로 409 STAGE_PLAN_STALE, 잘못된 구성/출처/팀은 422 STAGE_PLAN_INVALID,
  시작/기록 있는 편성은 409 BRACKET_LOCKED, 단계 전용 API를 거치지 않는 팀·구조 변경은 409 STAGE_MANAGEMENT_REQUIRED.
- mutation은 competition advisory lock과 Game 행 순서 잠금으로 직렬화한다. 배정 확정(`stages/assignment`)을 같은 값으로
  다시 보내면(중복 클릭·구버전 재시도) 200으로 현재 상태를 돌려주고, 값이 다른 구버전 요청은 409이며 클라이언트는 GET으로
  현재 확정 결과를 확인한다. 재전송이 될 수 없는 구버전 요청(초안·정정 확인·확정이 없거나 초안만 저장된 편성)은 Game 행 잠금 전에 409다.
  성공한 쓰기 결과의 조회도 같은 tx에서 수행한다.
- 예선 결과 정정은 저장한 참가팀을 자동 교체하지 않는다. sourceVersion이 달라지면 stale로 표시하고
  시작 전 편성은 최신 후보로 재확정한다. 시작한 편성의 배정은 유지하고 운영자가 정정 영향을 확인한다.
- 경기 시작은 해당 편성 배정 확정·유효성을 검증하며, 미확정/철회 팀/정정 stale은409 STAGE_ASSIGNMENT_REQUIRED.
- 대회 종료는 모든 편성의 공식 경기 완료 및 유효 배정을 확인한다. 미완료는409 STAGE_RESULTS_INCOMPLETE.
- 그룹 순위는 편성별 독립 계산(승점/페어플레이도 해당 편성만). 대회 전체 승점 합산을 최종 순위로 제공하지 않는다.
- 경기 일정은 기존 PATCH /admin/fixtures/:id를 재사용한다. 단계 순서 및 같은 토너먼트 라운드 순서를 검증한다.
- 시상 범위는 overall 또는 `stage:<poolKey>`이며 존재하는 편성만 허용한다. 표시명은 단계·편성 이름에서 계산한다.

### 공개·호환·검증
- 공개 대회 카드에 단계형만 isStaged=true. 공개 상세에 구조 정의 stagePlan 및 공개된 그룹의 stageKey/poolKey가 추가된다.
  그룹·경기·팀 신원·공식 점수의 기존 공개/개인정보 게이트는 그대로 적용한다.
- 공개 대진/결과는 단계와 편성으로 분리한다. 전역 우승팀을 예선 결승에서 임의 선택하지 않으며 마지막 단계의 편성별 시상만 표시한다.
- 기존 TeamMatch/Details/Game과 운영/결과/감사 정본을 재사용한다. 경기 재생성이나 기존 대회 자동 변환은 없다.
- migration `20261109020000_staged_tournament_composition`: nullable stage_plan, revision,
  그룹 stage_key/pool_key, 슬롯 entry_scope(default legacy)와 단계별 unique. 기존 행은 기존 scope로 유지한다.
- 새 단계형 데이터 생성 후에는 이를 모르는 구버전으로의 단순 rollback을 피해야 한다. 복구 시 신규 생성 노출을 닫고
  stage_plan 데이터 지원 버전을 유지하거나 전진 수정한다. 이미 생성된 데이터의 운영/조회는 숨기지 않는다.
- API actual-DB fixture: test/tournaments/stage-plan.integration-spec.ts. 웹 MSW 계약은
  stage-plan-manager.test.tsx의 scoped handlers에서 확정·오류를 검증하며, 실제 규칙/저장은 DB 테스트로 증명한다.

단계형 기능은 Alpha tournament runtime epoch 3을 사용한다. manifest 생성·실제 rollback·실패 후보 복구가 epoch 2 이하 이미지를 호환 대상으로 인정하지 않는다. 기존 대회 데이터는 유지하지만 신규 단계형 데이터를 구버전 API로 운영하는 것을 막는다.

### 시작 후 결과 정정 확인
`PUT .../stages/assignment`에 `acknowledgeStartedCorrection: true`를 명시하면 시작된 stale 편성의 참가팀을 유지한 채 정정 영향을 확인한다. 기존 자리 순서와 registrationIds가 완전히 같고, 앞 단계 공식 결과가 준비되어 있으며, reason이 있어야 한다. 참가팀·경기·결과는 수정하지 않고 sourceVersion/감사 기록/구성 revision만 갱신한다. reason 누락, 팀 교체, 미시작/비stale 편성, 앞 단계 미확정은422다. 일반 배정은 시작 후 계속409다. 조회 스태프는 사용할 수 없다. 화면의 '현재 참가팀 유지 · 정정 확인'이 이 동작을 수행하며 후속 경기 시작·대회 종료의 영구 차단을 해소한다.

### 경기별 제목 수정 (2026-11-11)

`PATCH /admin/fixtures/:fixtureId`의 `displayTitle`은 경기별 표시 제목(선택, nullable string, trim 후 최대120자)이다. 생략은 보존, null/빈 문구는 자동 제목 복원이다. 기존 관리자 쓰기 권한과 대회/경기 잠금·감사를 적용하고, 제목만 변경하면 팀·진출 연결·결과를 변경하지 않는다. `V1TournamentMatchDetails.displayTitle` (`v1_tournament_match_details.display_title`)에 저장하며 additive migration을 동반한다. 관리자 bracket·수정 응답과 공개 detail/schedule에 동일 값을 반환한다. 목록 수정창과 그림/모바일 편집은 같은 폼·PATCH 및 bracket query invalidation을 사용한다.

## 대진 시간·구장 독립 배정 (2026-11-12)

모든 대회 형식의 어드민 대진에서 시간/구장을 독립 배정한다. 실제 일정·장소·필드는 기존 `V1TeamMatch.startAt`, `fieldId`, 장소 스냅샷이 정본이다. 목록·그림·수동 편집·배정 패널은 기존 `GET /admin/tournaments/:id/bracket`을 읽으며 배정도 기존 `PATCH /admin/fixtures/:fixtureId`를 사용한다.

| Method | Path | 계약 |
|---|---|---|
| GET | `/api/v1/admin/tournaments/:tournamentId/schedule-times` | `{ items: [{ id, tournamentId, scheduledAt, createdAt }] }`, scheduledAt 오름차순 |
| POST | 같은 경로 | `{ scheduledAt: ISO8601-with-offset }` → `{ item }`. 기본 POST 201, 같은 instant 재요청도 같은 행 반환 |
| PATCH | 같은 경로 | `{ expectedScheduleTimeId, expectedScheduledAt, scheduledAt, expectedFixtureIds? }`(둘 다 offset 포함 ISO8601) → `{ item, affectedFixtureCount }`. 항목과 같은 기존 시각에 배정된 경기·팀 일정을 한 트랜잭션에서 이동 |

### 등록 항목 수정 (2026-11-13)

- expectedScheduleTimeId는 편집 시작 시 조회한 preset UUID이며 필수다. preset 없이 경기에서 파생된 항목은 명시적으로 null과 당시 경기 UUID 목록 expectedFixtureIds(1개 이상)를 보낸다. 같은 이전 시각에 다른 preset이나 경기 그룹이 재생성됐어도 409 SCHEDULE_TIME_STALE로 거절한다. 저장 직전에 최신 ID로 덮어쓰거나 자동 재시도하지 않는다.

- PATCH는 등록된 preset뿐 아니라 실제 경기에서 직접 입력한 시간 항목도 수정한다. 기존 preset ID는 유지하며 직접 입력 항목은 성공 시 새 preset을 저장한다. 새 시각이 같으면 데이터·감사를 추가하지 않는 no-op다.
- 기존 시각에 더 이상 preset/경기가 없으면 `409 SCHEDULE_TIME_STALE`. 다른 preset 또는 경기에서 쓰는 새 시각은 `409 SCHEDULE_TIME_DUPLICATE`로 거절하며 자동 합치지 않는다. 클라이언트 자동 재시도는 하지 않으며 응답 유실/충돌 때 목록을 다시 조회한다.
- 배정된 경기 중 SCHEDULED가 아닌 게임이 있으면 `409 SCHEDULE_TIME_FIXTURE_STARTED`로 전체 거절한다. 정본 게임이 없으면 `409 TOURNAMENT_MATCH_GAME_MISSING`. 기존 단계 순서 위반은 `FIXTURE_SCHEDULE_STAGE_ORDER`. Game → TeamMatch 잠금과 기존 대진 advisory lock을 사용하며 같은 시각 전체 이동의 최종 위치를 기준으로 순서를 검증한다.
- 기존 정본 match updater로 경기 길이·팀 일정·명단 재계산 이벤트를 유지한다. fieldId/장소/팀/결과는 변경하지 않는다. 최종 `tournament.schedule_time.update` 감사 실패를 포함해 모두 rollback한다. 등록/수정 모두 같은 대회 잠금으로 직렬화한다. 조회/등록과 같은 auth/권한/format/DTO 검증을 적용한다.
- 구장 이름 수정은 기존 `PATCH /api/v1/tournament-ops/tournaments/:id/fields/:fieldId`에 `{ expectedVersion, name, syncAssignedFixtures: true }`를 전달한다. 기존 플랫폼 구장 관리 권한과 버전·멱등 키·중복 이름 계약을 유지한다. 명시 flag가 있으면 같은 대회·fieldId의 미삭제 경기 placeName만 원자적으로 동기화하며 주소·좌표·시간과 fieldId는 보존한다. 감사에 반영 경기 수를 기록한다. flag 없는 기존 수정 동작은 유지된다.
- UI는 사용자 선택 A안(항목 내부 입력/저장/취소)을 사용하고 배정 경기 수를 안내한다. 시간 수정은 대회 쓰기 권한, 등록 구장 이름은 기존 구장 관리 권한이 필요하다. 미등록 레거시 직접 입력 장소는 기존 개별 경기 편집을 사용한다. 서버 실패 시 draft를 유지하고, 저장 후 조회 실패는 별도 경고로 표시한다.
- 공유 MSW는 정본 경기·팀 일정 저장소가 없는 시간 일괄 수정을 가짜 성공으로 만들지 않고 `503 SCHEDULE_TIME_EDIT_REQUIRES_REAL_API`로 명시한다. 컴포넌트 계약 테스트는 별도 stateful HTTP 핸들러로 실제 훅의 요청과 화면 반영·실패 보존을 검증한다. 구장 mock은 목록·연결된 fixture 장소·운영 보드 이름을 함께 갱신한다.

- `V1AuthGuard` 인증 + 서비스 `getTournamentAdmin`(조회)/`getTournamentMutationAdmin`(등록). 활성 owner/ops는 쓰기, support는 조회, 배정된 활성 대회 총괄은 담당 대회만 허용한다. 철회/만료/타 대회는 `403 PERMISSION_DENIED`.
- 대회 종류·미삭제 확인. 대회 없음/다른 종류는 404 `NOT_FOUND`. UUID 경로와 DTO whitelist/forbidNonWhitelisted 적용. offset 없는 날짜/시각·실재하지 않는 날짜·미지정/추가 필드는 400.
- 신규 `V1TournamentScheduleTime`은 재사용 선택지만 저장한다. `(tournamentId, scheduledAt)` unique 및 createMany skipDuplicates로 동시 등록/응답 유실 재시도에도 중복을 만들지 않는다. 실제 새 행만 `tournament.schedule_time.create` 관리자/대회 감사에 기록한다. 시간 목록 등록은 기존 경기 시간을 바꾸지 않는다.
- 시간 배정/해제는 `{ scheduledAt: ISO | null }`만 보내 fieldId/장소를 보존한다. 구장 배정은 `{ fieldId }`, 기존 직접 입력 장소는 `{ fieldId: null, venue, ...snapshot }`, 구장 해제는 `{ fieldId: null, venue: '' }`로 시간을 보존한다. 기존 경기 수정의 권한·필드 범위·단계/경기 상태 검사와 오류를 그대로 적용한다.
- 구장 목록/등록은 기존 `/tournament-ops/tournaments/:id/fields`를 재사용한다. 필드 생성은 기존대로 플랫폼 운영자만, 배정은 owner/ops 및 담당 총괄이다. support/담당자에게 새로운 필드 등록 권한을 주지 않는다.
- 패널은 저장된 시간 선택지와 실제 경기의 수동 입력 시간을 합쳐 표시한다. 구장도 등록 필드와 경기의 기존 장소 스냅샷을 표시하며 서로 다른 주소·좌표를 같은 이름만으로 합치지 않는다. 비활성/목록에서 빠진 필드는 기존 배정 조회·해제만 제공한다.
- 날짜/시각 입력은 한국 시간이며 UTC ISO로 변환한다. 같은 시각에 여러 구장 진행은 허용한다. 동일 시간·동일 구장의 중복은 화면 경고(자동 차단/다른 경기 이동 없음). 저장 실패는 기존 배정 유지와 실제 원인을 표시한다. 저장 후 재조회 실패는 저장 성공 여부와 최신 조회 실패를 구분한다.
- 각 시간/구장 제목의 접기/펼치기는 UI 상태만 변경한다. 경기 데이터·선택지·다른 배정을 변경하지 않는다. 실제 단일 경기 편집의 직접 입력은 유지한다. 새로고침 후에도 저장된 선택지와 실제 경기 값은 서버에서 복원한다.

### 단계형 대회 운영 동등성 보완 — 2026-11-16

이 절은 위 최초 버전의 제한을 확장한다. 기존 대회에 stagePlan을 자동 추가하지 않으며, 일반 대회 PATCH의 생성 후 구조 잠금도 유지한다. 전용 경로만 다음 작업을 허용한다. 모든 쓰기는 담당 대회 mutation 권한(owner/ops 또는 활성 디렉터), expectedRevision, 대회 advisory lock, 필요한 Game→TeamMatch 잠금, 트랜잭션 감사 로그를 사용한다.

| 경로 | 본문과 결과 |
|---|---|
| PUT /admin/tournaments/:id/stages/names | expectedRevision, poolKey, name, stageName?, overallRankStart?(null=해제). 경기 ID·결과를 바꾸지 않는다. 개별 KO 라운드의 사용자 지정 이름은 보존한다. |
| PUT /admin/tournaments/:id/stages/ranks | 대회 변경 권한. `{expectedRevision,poolKey,rankVersion,registrationIds,reason}`. 공식 결과가 모두 확정된 풀리그에서 편성 참가팀 전원을 한 번씩 선택해 순위를 지정한다. 확정 순서는 공개 및 전체 순위에 반영되며 점수와 경기 기록은 보존한다. 결과나 자동 순위가 바뀌면 이전 확정은 적용하지 않는다. 시작한 후속 편성의 배정을 무효로 만드는 선택은 거절한다. |
| PUT /admin/tournaments/:id/stages/structure | expectedRevision, plan, reason. 모집 정원 유지. 방식·정원·회전·3위전·6강 방식이 바뀐 미시작 편성만 보관 후 생성한다. 변경하지 않은 편성의 경기 ID·일정·기록은 보존한다. 연결된 후속 편성이 시작했으면409. 변경한 편성의 배정·일정·경기별 설정은 다시 입력한다. |
| POST /admin/tournaments/:id/stages/randomize | expectedRevision. 첫 단계 모든 편성이 생성·미시작이고 확정 참가팀이 1팀 이상일 때 암호학적 셔플 후 첫 단계 각 편성에 균형 일괄 배정(정원 미만이면 빈 자리는 `null` 초안으로 저장). 자리·경기 ID 보존. |
| PUT /admin/tournaments/:id/stages/automation | expectedRevision, enabled. 자동 진출 설정 운영자도 저장하며 기존 초안·배정을 덮어쓰지 않는다. |
| POST /admin/tournaments/:id/stages/fixtures/repair | expectedRevision, fixtureId, action(remove/restore/replay), reason. 미시작 경기 삭제·삭제 경기 복원·취소/VOID 재경기. 복원/재경기는 replacementId를 추가 반환한다. 옛 Game·이벤트·리비전은 보존하고 새 경기 ID를 사용한다. 다른 경기 ID·일정은 보존한다. 누락 경기가 있으면 편성 완료/자동 진출을 막는다. 진행된 후속 경기와 유효한 공식 결과는 보호한다. |
| PUT /admin/tournaments/:id/stages/six-team | expectedRevision, poolKey, sourceVersion, byeRegistrationId?(null=자동), reason. 6강 공식 승자 3팀 중 결승 직행 결정. 결과 변경 후 수동 결정은 needsReview이며 새 사유로 확인한다. 시작한 후속 경기의 팀을 바꾸는 요청은409. |

assignment 확장: registrationIds는 자리 수만큼의 (UUID|null) 목록이다. draft:true이면 미정 자리를 포함해 저장하지만 경기 시작은 금지된다. 확정은 전원 배정·중복 금지·공식 후보 검증을 유지한다. overrideCandidates:true는 별도 플랫폼 owner/ops 권한과 사유가 필수이고 디렉터/조회 스태프/참가자는 사용할 수 없다. 다른 단계의 재참가는 허용하되 같은 단계의 중복은 거부한다. 진출 확정 후 팀 owner/manager에게 tournament_finals_advanced 알림을 businessKey(대회·편성·등록)로 중복 방지해 발행한다. 알림 전달은 기존 NotificationsService의 커밋 후 best-effort 계약이다.

자동 진출: autoAdvance:true인 새 구성 또는 automation 설정을 사용한다. 공식 결과 projection은 STAGE_AUTO_ADVANCE outbox를 원자적으로 발행하고, 별도 TOURNAMENT aggregate worker가 대회→경기 잠금 후 최신 공식 순위를 다시 읽는다. 모든 자리 후보가 한 팀으로 결정된 미배정 편성만 확정한다. 동률·미완료·stale·초안·기존 배정·시작한 편성은 대기한다. 한 작업은 최대 한 편성을 처리하고 후속 outbox로 이어가며 재처리는 기존 확정을 변경하지 않는다. worker는 GamesModule/RealtimeModule을 import하지 않는다. 6강 편성 내부 승자 비교는 autoAdvance(단계 사이 진출) 설정과 독립적으로 같은 durable 경로를 사용한다.

구성 확장:
- 6강 완료 판정은 모든 공식 결과뿐 아니라 최신 성적에 따른 실제 준결승·결승 참가팀 일치도 요구한다. 종료 후 성적 정정으로 진출팀이 달라지면 검토 전까지 완료·다음 단계 후보로 공개하지 않는다.
- pool.thirdPlace:true: 4팀 이상 KO의 3·4위전 생성, 준결승 LOSER 연결, 공식3·4위 출처 허용.
- pool.sixTeamFinalBye:true: 6팀 KO·3위전 없음. 첫3경기→준결승1경기→결승1경기. 승자3팀의 득점→득실차→최소실점으로 결승 직행을 비교하고 동률은 운영자가 결정한다. pool.sixTeamDirectFinalOrder는 goals_for·goal_difference·fewest_goals_against를 한 번씩 포함한 3칸 배열로 비교 순서를 바꾼다(생략 시 기본 순서). 후속 편성이 시작한 뒤의 변경은 거부한다. sourceVersion은 비교 순서도 포함하며 실제 후속 팀이 맞기 전에는 경기 시작을 막는다.
- pool.seeding:cross_group_top_three: 4개 조 공식1~3위가 진출하는12팀 KO. 조1위4팀 부전승 및 최초 대결에서 같은 조 회피. 이 모드와 6강 모드의 고정 연결은 임의 bracket-sources 변경을 거부한다. 일반 KO 편성은 기존 bracket-sources 경로의 같은 track·바로 이전 round·미시작·중복 연결 검증을 재사용한다.
- source.comparisonPoolKeys + comparisonPosition: 같은 이전 단계의 풀리그에서 같은 rank끼리 비교한다. poolKey는 비교 집합에 포함되어야 한다. 경기당 승점→득실차→득점→최소실점→페어플레이(모두 경기 수로 정규화)를 비교하고 최종 동률은 후보 전체를 반환한다. 직접 진출과 동일 출처를 중복 예약할 수 없다.
- pool.overallRankStart: 마지막 편성만 전체 순위 구간을 명시할 수 있다. 리그 정원 또는 KO2위(3위전이면4위)까지의 구간이 정원 안에서 겹치면 안 된다. 예선 점수를 합산하지 않으며 최종 편성의 공식 순위를 구간에 매핑한다. 동률은 공동 순위를 유지한다. 20팀 템플릿은1~5/6~10/11~15/16~20위로 설정한다.

경기 시간 PATCH /admin/tournaments/:id/periods는 stageKey 또는 poolKey를 추가 지원한다. phase/groupId/teamMatchId/stageKey/poolKey 중 하나만 보내며 expectedVersion은 대회 updatedAt이다. GET은 compositionOverrides[{scope:stage|pool,key,competitionConfigVersionId,periods}]를 추가한다. 우선순위는 경기→조→편성→구성 단계→기존 phase→대회 기본값. inheritDefault:true는 바로 위 설정으로 복원한다. 시작·이벤트·결과가 있는 경기와 별도 규칙에 고정된 경기는 옮기지 않는다. 대회 규칙 변경 시 구성 단계/편성 시간도 피리어드를 유지해 새 규칙에 재기반한다.

표시·공개: 경기 제목/사이드명/번호와 조 이름은 기존 PATCH가 허용되며 팀 교체를 섞으면 거부한다. 관리자 그림/목록/모바일·공개/예약/취소·시간/구장 workspace를 유지하고 단계 배정은 전용 관리에서 수행한다. 일정은 실제 진출 출처의 전이 의존관계와 같은 KO 편성의 라운드 순서를 검사하며 무관한 편성의 시각으로 막지 않는다. 징계 경기 순서도 구성 단계 순서를 우선한다.

공개 상세는 대진 공개 후에만 stageProgress[{poolKey,assigned,stale,complete,sixTeamBracket?}]를 반환한다. 내부 선택 사유·권한 주체·시간 버전 ID·스냅샷은 공개하지 않는다. 결과 화면은 완료 대회에서 마지막 단계를 기본으로 열고 stage/pool/team/round URL 선택, 편성별 우승 요약, 진출 순위 강조를 제공한다. 개인 기록 API의 stageKey/poolKey 필터는 public-records 계약을 따른다.

실제 DB 검증은 test/tournaments/stage-plan.integration-spec.ts, 원래20팀 Alpha 증거와40개 비교 상태는 docs/scenarios/competition-stage-composition.md에 둔다. 새 JSON 옵션·수동 결정이 저장된 뒤에는 이를 지원하지 않는 API로 단순 롤백하지 말고 해당 지원 버전을 유지하거나 전진 수정한다. 이 변경은 기존 데이터를 자동 변환하거나 기존70경기 테스트 결과를 수정하지 않는다.

## Alpha 목업 순위별 리그 카테고리 (2026-11-19)

`POST /api/v1/admin/mock-seed/tournaments`의 `format`에 `ranked_leagues`를 추가한다. 일반 대회 생성 format enum이나 DB enum은 확장하지 않는다. 실제 저장은 `format=league` + 기존 `stagePlan`이며 기존 권한(플랫폼 mutation admin)·환경 플래그·감사 로그를 유지한다. 운영 플래그가 꺼지면404 `MOCK_SEED_DISABLED`다.

- 팀 수 선택 유지: 8~32팀의4배수. 그 외400 `MOCK_SEED_RANKED_TEAM_COUNT`.20팀은 예선5조×4팀30경기, 같은 순위별 결선4리그×5팀40경기다. 각 결선의 전체순위 구간도 저장한다.
- 전원 `@teameet.test`인 활성 팀 중 멤버7명 이상만 선택한다. 팀마다 등록7명, min/maxPlayers=7, 불변 풋살 경기 설정은 maxPlayers=6·rolling으로 pin한다. 선발/후보를 seed 전용 방식으로 조작하지 않는다. 현재 런타임의 동시6명 강제 실패는 별도 QA 결함이며 이 카테고리 추가가 이를 해결하지 않는다.
- 기존 status/withResults/reviewReady/withLineups 선택 유지. 순위별 리그의 팀 배정은 정본 명단 동기화로 제출본을 만들기 때문에 UI에서 라인업 옵션은 켜진 상태로 설명·잠근다. 직접 API에서false를 보내도 단계 배정이 명단을 자동 반영한다.
- withResults 또는 completed/reviewReady는 예선과 결선까지 실제 Game 명령·공식 확정 경로로 채운다.20팀 초과 결과 요청은400 `MOCK_SEED_TOO_MANY_RESULTS`. open+결과는기존400 `MOCK_SEED_STATUS_UNSUPPORTED`. 순위별 리그의reviewReady=true는status=completed를요구하며그외동일코드400과종료상태선택안내로거절한다. 결과 없는 요청은 예선 팀만 배정하고 결선은 공식 순위 확정 대기다.
- 결과 생성 도중은in_progress이며 모든 결과/배정 후에만completed를 저장한다. seed 중에는CAS 기반 순차 배정, 완료 후autoAdvance를 켠다. 실패를 완료로 숨기지 않는다. 네트워크 타임아웃 때는 자동 중복 재시도하지 말고 관리자 목록의 생성 상태부터 확인한다.
- availability 응답에 `rankedLeagueUsableTeamCount`, `rankedLeagueMaxTeamCount`를 추가해7명 팀 기준의 실제 상한을 표시한다. enabled=false/종목·config 부재는 두 필드를 생략할 수 있고UI는0으로 닫는다.
- 응답 format은요청카테고리 ranked_leagues, teamCount/fixtureCount/gamesCreated/lineupsSubmitted/route와 테스트계정 목록을 제공한다. 비밀번호는 응답에 포함하지 않는다. 이 목업은 정식 UI 신청 통과 증거가 아니다.

### 단계별 기본 목업 (`staged`, 2026-11-26)
- `POST /api/v1/admin/mock-seed/tournaments`의 목업 전용 `format=staged`를 지원해요. 일반 대회/DB enum은 그대로 두고 정식 단계형 생성과 같은 `format=league_knockouts` + `stagePlan`으로 저장해요.
- 팀 수 2~32를 유지하며 최대 4팀씩 균등 예선 풀리그 → 각 조 상위 2팀 본선 토너먼트의 기본 두 단계를 만들어요. 정원이 찬 확정 팀을 실제 `StagePlanService.generate`/`randomize` 경로로 배정하고 정본 경기 명단을 동기화해요. 다음 단계는 공식 결과 대기이며 자동 진출은 꺼져 있어요.
- 세부 설정은 생성 후 관리자 대진의 ‘단계·진출팀 관리 → 구성 수정’에서 바꿔요. 시작/결과가 없는 상태를 보존하려고 `withResults=true`, `reviewReady=true`, `status=completed`는 400 `MOCK_SEED_STATUS_UNSUPPORTED`로 저장 전에 거절해요. 기본값과 `open`/`in_progress`는 기존 계약을 따라요.
- 단계 배정으로 경기 명단을 만들기 때문에 `withLineups` 여부와 무관하게 정본 제출본을 반영해요. API 환경 플래그, mutation admin, 감사 로그, 응답 계정 비밀번호 제외 계약은 그대로 적용해요. 응답 `format=staged`이며 일반 목업 응답 필드와 같아요.
- Web은 `stagePlan`이 있으면 DB format이 `league`여도 단계 관리·시간 배정·구장 배정을 그림/목록 보기에서 유지해요. 기존 목업 카테고리의 동작은 바꾸지 않아요.

부전승 팀을 다른 팀과 맞바꾸는 경우 자리 배정 API에 상대 자리의 `swapSlotId`와 현재 부전승 팀의 `expectedRegistrationId`를 함께 보낸다. 두 자리는 같은 결선 조에 속해야 하며 서버가 양쪽 팀을 확인한 뒤 한 트랜잭션에서 교환한다.

### 조별 경기 팀 조합 교환

`POST /admin/tournaments/:tournamentId/group-fixture-team-swap`은 대회 쓰기 권한을 확인하고 같은 조의 예정 경기 두 개의 홈·원정 등록과 슬롯 연결을 한 트랜잭션에서 교환한다. 본문은 `firstFixtureId`, `secondFixtureId`, `firstAssignment`, `secondAssignment`이다. 배정 문자열은 확인 시점의 홈 등록 ID, 원정 등록 ID, 홈 슬롯 ID, 원정 슬롯 ID를 순서대로 파이프로 연결하며 null은 빈 칸이다. 다른 조 또는 동일 경기 선택은 400, 변경된 배정이나 시작·기록된 경기는 409다. 성공 응답 data는 `{ fixtureIds: string[] }`이다.

대회 생성·수정 및 관리자·공개 상세의 `finalRankingLimit`은 최종 시상대 표시 상한이다. 양의 정수는 수동 상한, null은 결선별 또는 전체 팀 시상의 가장 큰 순위(순위 시상이 없으면 3위)를 사용한다. 수정에서 생략하면 기존 값을 유지한다. 경기 결과와 순위 산정은 그대로 유지한다.

## 대진표 엑셀

경로는 모두 `/api/v1/admin/tournaments/:tournamentId` 기준이다. 브라우저가 XLSX를 읽고 검증한 JSON을 전송한다. 파일 업로드나 서버 파일 보관은 없다. 모든 쓰기는 담당 대회 변경 권한을 검사한다.

| 메서드와 상대 경로 | 입력과 결과 |
|---|---|
| POST `bracket/workbook` | `{ requestId: UUID, fixtures: [{ key, phase, group, round, homeSource?, awaySource? }] }` → `{ fixtures: number }`. 일반 리그·토너먼트·조별 후 결선의 빈 대회에서 1~240경기 생성. 코드 참조는 앞선 행의 `경기코드:WINNER` 또는 `경기코드:LOSER`. |
| POST `stages/workbook/preview` | `{ expectedRevision, plan }` → `{ fixtures, stages, pools }`. 단계형 규칙, 정원, 순위 출처 중복과 시작된 편성의 출처 변경을 검증한다. |
| POST `stages/generate` | 기존 `expectedRevision`에 선택적 `plan`을 추가했다. plan을 보내면 빈 대회의 편성 저장과 경기 생성을 같은 트랜잭션에서 처리한다. 기존 호출은 저장된 편성을 사용한다. |
| PUT `stages/structure` | 생성된 단계형 대회의 자리별 진출 변경은 기존 revision·변경 사유·시작 경기 검사를 사용한다. |

일반 생성은 대회 잠금 후 기존 조·자리·경기를 검사한다. 동일한 요청 ID와 내용은 기존 결과를 반환한다. 같은 ID로 다른 내용을 보내면 409 `BRACKET_REQUEST_CONFLICT`, 이미 대진이 있으면 409 `BRACKET_NOT_EMPTY`, 잘못된 행·참조는 422 `WORKBOOK_FIXTURE_INVALID`다. DTO 형식 오류는 400이다. 단계형은 기존 409 `STAGE_PLAN_STALE` 및 422 `STAGE_PLAN_INVALID` 계약을 사용한다.

조 간 비교는 같은 이전 단계의 풀리그만 지원한다. 경기당 승점 → 득실차 → 득점 → 적은 실점 → 낮은 페어플레이 벌점 순으로 비교한다. 경기 수가 0인 팀은 자동 선발하지 않고, 최종 동률은 기존 운영자 결정 흐름을 따른다.

일반 조별리그 후 결선은 `PUT /api/v1/admin/tournaments/:id/bracket/workbook/group-ranks`에 `changes: [{slotId, expectedGroupId, expectedRank, groupId, rank}]`를 전송한다. 대회와 경기 행 잠금 안에서 미배정 GROUP_RANK 자리의 기존 출처 조·순위 조합이 보존되는지 검증하고 한 트랜잭션에서 갱신·감사한다. 변경된 원본은 409 BRACKET_RANK_STALE, 중복·누락된 진출권은 422 BRACKET_RANK_INVALID, 시작한 경기나 다른 진행 방식은 409 BRACKET_LOCKED다. 복수 결선과 6강 시드의 엑셀 입력은 기존 전용 설정·미리보기·생성 API를 사용한다.
