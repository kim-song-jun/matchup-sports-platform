# Domain Contract — Admin & Ops

## 범위와 Source of Truth

이 문서는 v1 관리자·운영 컨트롤러가 실제로 노출하는 `/api/v1/admin/*` 운영 API만 다룬다.

1. `apps/v1_api/src/admin/admin.controller.ts`
2. `apps/v1_api/src/admin/dto/admin.dto.ts`
3. `apps/v1_api/src/admin/admin.service.ts`
4. `apps/v1_web/src/hooks/admin/*.ts`
5. `apps/v1_api/src/admin/admin-ops.controller.ts`, `admin-ops.service.ts`, `push-campaigns.controller.ts`, `admin-push-history.service.ts`

## 공통 인증/권한

- 모든 경로는 `V1AuthGuard`를 통과해야 한다.
- 서비스는 `V1AdminUser.status=active`뿐 아니라 연결된 `V1User.accountStatus=active`도 함께 확인한다. 둘 중 하나라도 active가 아니면 `403 PERMISSION_DENIED`다.
- 조회는 active owner/ops/support가 사용할 수 있다.
- 상태 변경, 팝업·공지·문의 mutation은 owner 또는 ops만 가능하다. support는 `403 PERMISSION_DENIED`다.
- 운영자 목록·부여·변경은 owner 전용이다.

## Endpoint Matrix

### 회원 가입 상태·로그인 수단 필터

`GET /api/v1/admin/users`는 기존 `q`, 단일 `status`, `page`, `cursor`, `limit`와 함께 다음 복수 필터를 받는다.

- `signup`: `required_complete`, `onboarding_complete`, `incomplete`, `terms_required`, `profile_required`, `profile_deferred`의 쉼표 구분 문자열 또는 배열.
- `providers`: `email`, `kakao`, `apple`의 쉼표 구분 문자열 또는 배열. active 인증 identity 기준이며 이메일 주소 존재 여부는 사용하지 않는다.
- 그룹 안은 OR, 그룹 사이는 AND. 가입 완료와 온보딩 완료를 함께 선택하거나 여러 로그인 수단이 연결돼도 회원은 중복되지 않는다.
- `items[].signupStage`는 가입 시 약관·기본 프로필 기준의 분류다. 입력 보류의 자동 생성 프로필은 완료로 세지 않는다. `onboarding_complete`는 `required_complete`의 부분집합이다. 약관 개정 후 재동의 여부와는 별개다.
- 탈퇴로 프로필이 익명화·soft-delete됐어도 저장된 가입 완료 이력은 유지한다. 삭제 계정이라는 이유로 가입 미완료에 합산하지 않는다.
- `summary.bySignup`, `summary.signupTotal`, `summary.byProvider`, `summary.providerTotal`은 자기 그룹 선택만 제외하고 검색어·나머지 필터를 적용한 집계다. 기존 `byStatus`와 `total`도 계정 상태 선택만 제외한다. 겹치는 상태·연결 수단의 수치는 합산하지 않는다.
- `pageInfo.total`은 모든 조건을 적용한 중복 없는 회원 수다. 전체 DB에서 필터·집계 후 페이지를 나눈다. 생성일 동률에서는 ID 내림차순으로 순서를 고정한다.
- `q`는 닉네임·실명·표시 이름·이메일에 더해 **전화번호 부분 일치**로도 찾는다. 검색어가 숫자·하이픈·공백뿐이고 숫자가 4자리 이상일 때만 하이픈을 뺀 숫자로 `v1_users.phone`(하이픈 없는 11자리 평문)을 `contains` 비교하므로 `010-1234-5678`과 `01012345678`은 같은 회원을 찾는다. 번호 원문은 응답에 싣지 않고 검색에만 쓴다. `phone`은 unique 인덱스만 있어 부분 일치는 순차 탐색이며, 회원 수가 크게 늘면 trigram 인덱스를 검토한다.
- `items[].realName`은 프로필 실명(앞뒤 공백 제거, 없으면 `null`)이다. 목록 화면이 `닉네임 (실명)`으로 보여 주는 데 쓰고, 기존 `displayName`(`realName ?? displayName`)은 그대로 둔다.
- 잘못된 필터 값은 DTO 검증 오류이며 관리자 권한은 기존과 동일하다.

| Method | Path | DTO / Query | 권한 | 용도 |
|---|---|---|---|---|
| `GET` | `/api/v1/admin/me` | - | active admin | 내 운영자 역할·capability·실명(`displayName`)·이메일(`email`) (단일 조인 조회) |
| `GET` | `/api/v1/admin/shell-badges` | - | active admin | 어드민 셸 배지·운영 알림 4대 큐 통합 집계 `{ registrations, inquiries, teamMatchApplications, pushApprovals }` (단일 SQL 왕복; `support`는 `pushApprovals: 0`) |
| `GET` | `/api/v1/admin/search` | `AdminGlobalSearchQueryDto` (`q`) | active admin | 어드민 전역 검색(⌘K) — 회원·팀·대회·리그·매치·팀매치·구장·대관 예약(`TM-XXXX` 포함)·문의(제목 기준) 도메인별 최대 5건 (단일 `UNION ALL` 왕복) |
| `GET` | `/api/v1/admin/hub/inbox` | - | active admin | 처리할 대회 신청·결과 검토·문의·진행 중 대회 집계 |
| `GET` | `/api/v1/admin/registrations` | `AdminGlobalRegistrationListQueryDto` (`scope?`, `status?`, `kind?`, `tournamentId?`, `q?`, `cursor?`, `limit?`) | active admin | 전체 대회·정규 리그 통합 신청·입금·명단 심사함 목록 및 상태별 집계(`summary`). 상세 계약은 [Tournaments](./tournaments.md) |
| `POST` | `/api/v1/admin/registrations/confirm-payments` | `AdminBulkConfirmPaymentDto` (`registrationIds[1..100]`, `note?`) | owner/ops | 통합 심사함 일괄 입금 확인(단일 트랜잭션·정렬된 대회 잠금, `{ confirmedIds, failed }`). 상세 계약은 [Tournaments](./tournaments.md) |
| `GET` | `/api/v1/admin/registrations/pending-count` | - | active admin | 전체 대회·정규 리그 처리 대기 신청 건수(`{ count }`, 레거시 개별 배지 엔드포인트) |
| `GET` | `/api/v1/admin/ops/launcher` | - | active admin | 대회·리그 현장 운영 런처(`/admin/ops/tournaments`) 단일 조회 `{ todayKey, items }` — 모든 삭제되지 않은 대회와 완전한 정규 리그 거울을 `startsAt DESC NULLS LAST` 순으로 반환하고, 단일 SQL `EXISTS`(기존 `(tournament_id/league_id, start_at)` 인덱스)로 오늘(KST) 경기 유무(`hasTodayGame`)를 상한 없이 판정 |
| `GET` | `/api/v1/admin/ops/recent-push-failures` | `limit? (1..100)`, `unackedOnly? (boolean)` | active admin | 최근 웹 푸시 실패 목록(미확인 행 우선 정렬 — 100건 초과 확인됨 뒤에 미확인이 매몰되지 않도록 보장) |
| `POST` | `/api/v1/admin/ops/push-failures/ack-all` | - | owner/ops | 미확인 웹 푸시 실패 전체를 단일 트랜잭션으로 일괄 확인(`{ acknowledgedCount }`) + 요약 감사 로그 1건 |
| `GET` | `/api/v1/admin/ops/recent-sms-failures` | `limit? (1..100)`, `unackedOnly? (boolean)` | active admin | 최근 SMS·인증 실패 목록(미확인 행 우선 정렬) |
| `POST` | `/api/v1/admin/ops/sms-failures/ack-all` | - | owner/ops | 미확인 SMS·인증 실패 전체를 단일 트랜잭션으로 일괄 확인(`{ acknowledgedCount }`) + 요약 감사 로그 1건 |
| `GET` | `/api/v1/admin/monitoring/summary` | - | active admin | 모니터링 허브 신호 스트립 `{ errorsLast24h, server5xxToday, lastServerErrorAt, lastClientErrorAt, pushUnacked, smsUnacked, auditToday, loginAnomalies }`. `server5xxToday`는 KST 자정 이후 저장된 서버 5xx 발생 횟수 합계. 최근 서버·브라우저 수신 시각은 ISO 문자열 또는 null. `loginAnomalies = { last24hCount, latest }` — 최근 24시간에 시작된 로그인 실패 급증(password spray) 감지 수와, 시점과 무관한 가장 최근 1건 `{ startedAt, lastDetectedAt, failedCount, accountCount, ipCount, active }`(없으면 `null`). `active` 는 마지막 감지 후 30분 안 = 지금 모든 이메일 로그인이 추가 인증을 요구하는 중. 상세는 [Auth](./auth.md#email-login-step-up) |
| `GET` | `/api/v1/admin/overview` | `AdminOverviewQueryDto` | active admin | 운영 현황 요약 |
| `GET` | `/api/v1/admin/action-logs` | `AdminLogsQueryDto` (`targetType?`, `targetId?`, `actionType?`, `adminUserId?`, `q?`, `from?`, `to?`, `page?`, `cursor?`, `limit?`) | active admin | 관리자 액션 로그 (검색어·기간 필터 지원) |
| `GET` | `/api/v1/admin/status-change-logs` | `AdminLogsQueryDto` (`targetType?`, `targetId?`, `actorUserId?`, `q?`, `from?`, `to?`, `page?`, `cursor?`, `limit?`) | active admin | 상태 변경 로그 (검색어·기간 필터 지원) |
| `GET` | `/api/v1/admin/users` | `AdminUserListQueryDto` | active admin | 사용자 목록 |
| `GET` | `/api/v1/admin/users/:userId` | - | active admin | 사용자 상세·연락처·인증 상태·프로필·탈퇴 사유·팀 역할 요약 |
| `POST` | `/api/v1/admin/users/:userId/status` | `ChangeUserStatusDto` | owner/ops | 사용자 상태 변경 |
| `DELETE` | `/api/v1/admin/users/:userId` | `DeleteAdminUserDto` | owner/ops | 사용자 삭제 처리 |
| `POST` | `/api/v1/admin/users/:userId/phone/release` | `ReleaseAdminUserPhoneDto` | owner/ops | 계정에서 휴대폰 번호만 해제 |
| `GET` | `/api/v1/admin/matches` | `AdminMatchListQueryDto` | active admin | 매치 목록 |
| `GET` | `/api/v1/admin/matches/:matchId` | - | active admin | 매치 상세 |
| `POST` | `/api/v1/admin/matches/:matchId/status` | `ChangeMatchStatusDto` | owner/ops | 매치 상태 변경(숨긴 매치는 409 `MATCH_HIDDEN`) |
| `POST` | `/api/v1/admin/matches/:matchId/hide` | `ChangeMatchVisibilityDto` | owner/ops | 개인 매치 숨김(soft delete) |
| `POST` | `/api/v1/admin/matches/:matchId/unhide` | `ChangeMatchVisibilityDto` | owner/ops | 어드민이 숨긴 개인 매치 다시 공개 |
| `PATCH` | `/api/v1/admin/matches/:matchId/online` | `SetMatchOnlineDto` | owner/ops | 개인 매치 장소의 온라인 여부 분류 |
| `GET` | `/api/v1/admin/teams` | `AdminTeamListQueryDto` | active admin | 팀 목록 |
| `GET` | `/api/v1/admin/teams/:teamId` | - | active admin | 팀 상세·활성 팀원 연락처/역할 목록 |
| `POST` | `/api/v1/admin/teams/:teamId/status` | `ChangeTeamStatusDto` | owner/ops | 팀 상태 변경 |
| `POST` | `/api/v1/admin/teams/:teamId/name` | `RenameArchivedTeamDto` `{ name(≤50), reason(≤500) }` | owner/ops | **보관된 팀만** 이름 변경 → `{ teamId, previousName, name, actionLogId }`. 새 이름은 팀 만들기·수정과 같은 규칙(정규화·같은 종목·지역 중복·팀장 해체 팀의 복구 기간 예약, 자기 자신 제외)이라 겹치면 `409 TEAM_NAME_TAKEN`. 보관 팀이 아니면 `409 TEAM_RENAME_NOT_ARCHIVED`, 앞뒤 공백을 뺀 이름이 비면 `400 TEAM_NAME_REQUIRED`, 지금 이름과 같으면 `400 TEAM_NAME_UNCHANGED`, support 는 `403 PERMISSION_DENIED`. 감사 로그 `team.rename`(before/after `{ name }`)만 남기고 상태 변경 기록은 남기지 않는다 |
| `GET` | `/api/v1/admin/team-matches` | `AdminTeamMatchListQueryDto` | active admin | 팀 매치 목록. 각 행에 `platformManaged`, HOME/승인 팀 ID·이름, `pendingApplicationCount` 포함. 플랫폼 모집은 첫 팀만 승인된 단계에서도 그 팀을 승인 팀 필드에 반환하며, 검색은 제목과 참가·승인 팀명에 적용. `sort`=`created_desc`(기본)·`start_asc`·`start_desc`(startAt 없는 행은 항상 마지막, 동점은 `id`), `regionId`(UUID, 상위 지역은 하위 지역 포함). 각 행에 `region: { regionId, name } \| null`. 커서는 행 id이며 서버가 정렬 키로 위치를 복원하고, 모르는 커서는 400 `INVALID_CURSOR` |
| `GET` | `/api/v1/admin/team-matches/:teamMatchId` | — | active admin | 팀 매치 상세 — 상대팀 신청(최근 50건)·확정 상대팀·소속 리그·대표 이미지·실력·경기 조건 포함. 라이브 경기 상태는 현장 콘솔 소관이라 `hasGame` 여부만 준다 |
| `POST` | `/api/v1/admin/team-matches` | `CreateAdminTeamMatchRecruitmentDto` | owner/ops | 팀을 지정하지 않은 플랫폼 팀매치 모집 생성 |
| `POST` | `/api/v1/admin/team-matches/:teamMatchId/applications/:applicationId/approve` | `ApproveAdminTeamMatchApplicationDto` | owner/ops | 신청 팀을 한 팀씩 승인. 두 번째 승인에서 경기 확정 |
| `POST` | `/api/v1/admin/team-matches/:teamMatchId/applications/:applicationId/reject` | `RejectAdminTeamMatchApplicationDto` | owner/ops | 대기 신청을 필수 사유와 함께 거절하고 감사 로그·팀 알림 기록 |
| `PATCH` | `/api/v1/admin/team-matches/:teamMatchId` | `UpdateAdminTeamMatchRecruitmentDto` | owner/ops | 모집 중/마감된 플랫폼 단발 팀매치를 상태 유지·버전 검사 후 수정, 연결 일정 동기화 |
| `POST` | `/api/v1/admin/team-matches/:teamMatchId/status` | `ChangeTeamMatchStatusDto` | owner/ops | 일반 팀매치 모집/마감/취소/보관 상태 변경. 과거 마감 시각은 모집 재개 시 해제하며 취소 기록은 운영자에게만 남김 |
| `GET` | `/api/v1/admin/popups` | `AdminPopupListQueryDto` | active admin | 팝업 목록 |
| `GET` | `/api/v1/admin/popups/:popupId` | - | active admin | 팝업 상세 |
| `POST` | `/api/v1/admin/popups` | `CreateAdminPopupDto` | owner/ops | 팝업 생성 |
| `PATCH` | `/api/v1/admin/popups/:popupId` | `UpdateAdminPopupDto` | owner/ops | 팝업 전체 필드 수정 |
| `DELETE` | `/api/v1/admin/popups/:popupId` | - | owner/ops | 팝업 삭제 |
| `GET` | `/api/v1/admin/notices` | `AdminNoticeListQueryDto` | active admin | 공지 목록 |
| `GET` | `/api/v1/admin/notices/:noticeId` | - | active admin | 공지 상세 |
| `POST` | `/api/v1/admin/notices` | `CreateAdminNoticeDto` | owner/ops | 공지 생성 |
| `PATCH` | `/api/v1/admin/notices/:noticeId` | `UpdateAdminNoticeDto` | owner/ops | 공지 전체 필드 수정 |
| `DELETE` | `/api/v1/admin/notices/:noticeId` | - | owner/ops | 공지 삭제 |
| `GET` | `/api/v1/admin/inquiries` | `AdminInquiryListQueryDto` | active admin | 문의 목록 |
| `GET` | `/api/v1/admin/team-matches/pending-application-count` | - | active admin | 운영자가 처리할 수 있는 대기(`requested`) 신청 수 — 플랫폼 운영·리그/대회 미연결·모집 중 팀 매치만 집계. 사이드바 '팀매치' 배지용. 응답 `{ count }` |
| `GET` | `/api/v1/admin/inquiries/pending-count` | - | active admin | `received/reviewing` 문의 수 |
| `GET` | `/api/v1/admin/inquiries/:inquiryId` | - | active admin | 문의 및 답변 상세 |
| `POST` | `/api/v1/admin/inquiries/:inquiryId/replies` | `ReplyInquiryDto` | owner/ops | 답변 작성 |
| `PATCH` | `/api/v1/admin/inquiries/:inquiryId/replies/:replyId` | `ReplyInquiryDto` | owner/ops | 답변 수정 |
| `POST` | `/api/v1/admin/inquiries/:inquiryId/status` | `ChangeInquiryStatusDto` | owner/ops | 문의 상태 변경 |
| `GET` | `/api/v1/admin/admins` | `AdminListQueryDto` | owner | 운영자 목록 |
| `POST` | `/api/v1/admin/admins/:userId/remove` | `{ confirmation: "영구 삭제" }` | owner | 회수된 운영·지원 권한을 명단과 집계에서 제외. 회원·작업 이력 보존. 삭제와 admin.roster.remove 감사 로그는 한 트랜잭션. 재부여는 새 grant 필요. |
| `POST` | `/api/v1/admin/admins` | `GrantAdminDto` | owner | 운영자 권한 부여·재부여 |
| `PATCH` | `/api/v1/admin/admins/:userId` | `UpdateAdminDto` | owner | 운영자 역할·상태 변경 |

## 목록 Query 계약

- 사용자: `status=active|suspended|blocked|withdrawal_pending|deleted`, `q`, `cursor`, `limit`(1~50).
- 매치: `status=recruiting|closed|cancelled|completed|archived`, `sportId`, `q`, `cursor`, `limit`(1~50).
- 팀: `status=active|suspended|archived`, `q`, `cursor`, `limit`(1~50).
- 팀 매치: `status=recruiting|closed|matched|cancelled|completed|archived`, `cursor`, `limit`(1~50).
- 팝업: `status=draft|published|archived`, `q`, `cursor`, `limit`(1~50).
- 공지: `status=draft|published|archived`, `audience=public|users|admins`, `category=업데이트|안내`, `q`, `cursor`, `limit`(1~50).
- 문의: `status=received|reviewing|answered|closed`, `category=account|match|team|tournament|payment_refund|report|other`, `q`, `cursor`, `limit`(1~50).
- 운영자: `status=active|suspended|revoked`, `cursor`, `limit`(1~50).
- 목록 응답은 `items`와 `pageInfo: { page, limit, total, totalPages, hasNext, hasPrev, nextCursor }`를 사용한다(`common/pagination/page-args.ts` 의 `buildPageInfo`).
- 페이지 번호 표를 위해 `cursor` 와 함께 `page`(1~10,000, `MAX_PAGE_NUMBER` — 넘으면 400)도 받는 목록은, `page` 가 있으면 `page=1` 이어도 페이지 번호를 따르고 함께 온 `cursor` 는 무시한다(`paginationArgs`, 팀 매치 목록은 같은 규칙을 서비스에서 직접 적용).

## v1 관리자 목록 집계 계약

감사 로그를 제외한 v1 관리자 목록 화면의 필터 숫자는 현재 페이지의 `items.length`가 아니라 서버가 반환하는 전체 검색 결과 집계를 사용한다. 아래 목록 응답은 기존 `items`, `pageInfo`와 함께 다음 `summary`를 반환한다.

```ts
type AdminListSummary = {
  total: number;
  byStatus: Record<string, number>;
  byCategory?: Record<string, number>;
  byAudience?: Record<string, number>;
  byReportReason?: Record<string, number>; // inquiries 전용
  reportReasonTotal?: number; // inquiries 전용
};
```

적용 엔드포인트는 `GET /api/v1/admin/users`, `matches`, `teams`, `team-matches`, `tournaments`, `inquiries`, `notices`, `popups`, `admins`다. `summary`는 cursor와 limit의 영향을 받지 않으므로 첫 페이지와 추가 로드 응답에서 같은 필터 조건이면 동일하다. 검색어나 종목 같은 비상태 조건은 집계에 반영하지만, `byStatus`는 현재 선택한 status를 제외하고 계산하여 모든 상태 칩의 전환 가능 건수를 유지한다.

문의 `byCategory`는 현재 category를 제외하고 검색어와 status를 반영한다. 공지 `byAudience`는 현재 audience를 제외하고 검색어, status, category를 반영한다. 따라서 보조 필터의 `전체` 숫자는 해당 facet map 값의 합으로 계산한다. 알려진 상태·분류·대상 키는 결과가 없어도 `0`을 반환한다.

`byReportReason`과 `reportReasonTotal`은 `GET /api/v1/admin/inquiries`에만 오며, 현재 reportReason을 제외하고 status·category·reportedTeamId·검색어를 반영한다. `byReportReason`은 지정된 사유 5개만 센다. `reportReasonTotal`은 같은 조건의 총 건수로 사유 미지정(null) 신고를 포함하므로 '전체 사유' 숫자는 이 값을 쓴다. 따라서 사유별 건수의 합보다 클 수 있다(사유 없이 접수된 신고, 분류 필터가 없으면 신고가 아닌 문의까지).

## 요청/응답 핵심 계약

### 모니터링 오류 조사

- `GET /admin/monitoring/summary`의 `recentServer5xx`는 현재 구간 포함 12개 5분 구간, `server5xxTrend`는 현재 구간 포함 24개 시간 구간이다. `topServer5xxRoutes`는 같은 24개 시간 구간의 정규화된 경로 상위 5개다. 분 단위 집계는 마이그레이션 이후부터 기록한다.
- `GET /admin/ops/errors?q=...`는 메시지·경로 부분 검색과 요청 ID 일치 검색을 지원한다. 그룹별 최신 요청 표본 16개와 최초 응답에 남은 ID를 검색할 수 있다. 이전 배포의 숫자 ID는 여러 요청에 해당할 수 있다.
- 목록의 `releaseSha`는 해당 시간 그룹 최초 버전, `latestReleaseSha`는 가장 최근 기록 버전이다. `newInCurrentRelease`는 이 오류 지문이 보관 기록에서 현재 릴리스에 처음 등장했고 그룹의 최근 릴리스도 현재 버전일 때만 참이다. 상세의 `requestSamples`에는 요청 ID와 시각만 포함된다.

### 사용자 운영 (REST 엔드포인트 레벨)

- `POST /admin/users/:id/warn`
  - Body: `WarnUserAdminDto`
  - `note` optional (max 500)
- `PATCH /admin/users/:id/status`
  - Body: `UpdateUserStatusAdminDto`
  - `status`: `active | suspended`
  - `status=suspended`일 때 `note` 사실상 필수 (없으면 400)
- `DELETE /admin/users/:id`
  - Body: `{ reason: string }`
  - v1에서는 `accountStatus=deleted`, `deletedAt` 기록, 이메일/전화번호/프로필 마스킹, auth identity unlink, provider key 마스킹, 감사 로그 기록으로 처리한다. 이미 연결된 실시간 소켓도 강제 종료한다.
  - 이메일 계정과 카카오 계정 모두 원본 unique key를 비우므로 같은 이메일/카카오 계정으로 재가입할 수 있다.
  - 삭제 코어(`finalizeAccountDeletion`)는 탈퇴 30일 유예 자동 삭제와 공유한다. 운영자 삭제는 `V1AdminActionLog`(`user.delete`)와 `actorType=admin` 상태 로그를 남기고, 자동 삭제는 `actorType=system` 상태 로그만 남긴다([Users](./users.md)).
  - `GET /admin/users/:id`는 `withdrawalRequest.reason`으로 사용자가 탈퇴 대기 요청 때 작성한 메시지를 노출한다.
  - 팀 정보는 소유 팀(`ownerUserId` 기준, 보관 팀 포함·최근 5건 목록과 전체 개수), 팀장/매니저/멤버 역할 카운트, active 소속팀 목록을 분리해 제공한다. 소유 팀은 소속 팀의 owner(팀장) 역할과 같은 개념이다.
  - 회원 목록·상세의 `membershipCount`는 역할 카운트·상세 소속 배열과 동일한 `V1TeamMembership.status=active` 기준이며 `owner + manager + member` 합계와 같다. 과거 탈퇴(`left`)·제명(`removed`) 이력은 제외하며 현재 소속이 없으면 0이다. 팀 자체 상태는 이 membership 상태 필터를 변경하지 않는다.

### 휴대폰 번호 해제 (`POST /admin/users/:userId/phone/release`)

한 번호는 한 계정만 가질 수 있다(`v1_users.phone` unique). 통신사가 번호를 새 주인에게 다시 배정해도 이전 주인의 계정이 번호를 쥐고 있으면 새 주인은 그 번호로 인증도 가입도 할 수 없다. 새 주인이 고객센터에 문의하면 운영자가 확인한 뒤 이전 계정에서 번호만 떼어 낸다.

- Body: `{ reason: string }` — 앞뒤 공백을 뺀 1~500자. 모르는 필드는 400.
- 권한: owner/ops(support는 403 `PERMISSION_DENIED`). 대상이 활성 운영자 계정이면 owner만 할 수 있다.
- 한 트랜잭션에서 `phone = null`, `phoneVerifiedAt = null`만 바꾼다. 계정 상태·세션·로그인 수단은 그대로다. 실시간 소켓도 끊지 않는다.
- 응답: `{ userId, previousStatus: 'confirmed' | 'unverified', status: 'released', actionLogId, statusChangeLogId }`. `previousStatus`는 해제 직전 `phoneVerifiedAt` 유무다.
- 오류:
  - 409 `PHONE_NOT_SET` — 번호가 없는 계정(동시에 두 번 보내면 하나만 성공하고 나머지가 이 오류).
  - 409 `USER_DELETED_IRREVERSIBLE` — 삭제 처리를 마친 계정(`accountStatus=deleted` + `deletedAt`). 번호는 삭제할 때 이미 풀렸다.
  - 404 `NOT_FOUND` — 없는 회원.
- 감사 기록(같은 트랜잭션): `V1AdminActionLog`(`user.phone.release`, `targetType=user`, `beforeJson={ phoneLast4, phoneVerified }`, `afterJson={ phoneLast4: null, phoneVerified: 'false' }`)와 `V1StatusChangeLog`(`targetType=user_contact`, `confirmed|unverified → released`, `actorType=admin`, 사유). 번호는 끝 4자리만 남기고 전체 번호는 어디에도 쓰지 않는다.
- 알림: 그 계정에 `phone_released_by_operator`(targetType `system`, 딥링크 `/my/phone-verify`)를 남긴다. 보안 알림이라 알림 설정과 무관하고, 알림함 행은 해제와 같은 트랜잭션에서 만든다(실시간·푸시 전달은 커밋 뒤). [Notifications](./notifications.md)
- 이후 그 계정: 세션은 유지된다. `phoneVerifiedAt`이 비었으므로 휴대폰 인증 전역 게이트(`V1AuthGuard`)가 조회는 열어 두고 쓰기를 403 `PHONE_VERIFICATION_REQUIRED`(`details.next.route=/my/phone-verify`)로 막는다. `/verification`·`/auth`·`/me`·`/onboarding`·`/notifications`·`/inquiries` 등 허용 경로와 활성 운영자 계정은 막히지 않는다. 같은 번호를 인증하려 하면, 그 사이 다른 계정이 가져갔다면 409 `PHONE_CONFLICT`다.
- 해제한 번호는 다른 계정이 `POST /verification/phone/request` → `confirm`으로 바로 인증할 수 있다.

아래 "사용자·운영자 접근 불변식" 절은 같은 사용자 상태 변경/삭제 계약을 DTO 레벨(`ChangeUserStatusDto`/`DeleteAdminUserDto`)에서 상세히 다룬다.

## 사용자·운영자 접근 불변식

### 사용자 상태와 삭제

`ChangeUserStatusDto`:

```json
{
  "status": "suspended",
  "reason": "반복 신고로 인한 임시 정지"
}
```

- `status`: `active | suspended | blocked | deleted`
- `reason`: 필수 문자열, 최대 500자
- `DeleteAdminUserDto`도 `reason` 필수, 최대 500자다.
- 삭제는 `accountStatus=deleted`, `deletedAt`, 이메일·전화번호·프로필 마스킹, auth identity unlink/provider key 마스킹, 감사 로그를 하나의 처리로 수행한다.
- active 운영자가 자기 사용자 계정을 비활성화하거나 삭제하면 `409 SELF_LOCKOUT`이다.
- 다른 active 운영자 계정을 비활성화하거나 삭제하려면 owner여야 하며, 먼저 `PATCH /admin/admins/:userId`에서 운영자 상태를 `revoked`로 바꿔야 한다. revoke 전에는 `409 ADMIN_ACCESS_ACTIVE`다.
- 따라서 사용자 계정을 `active`로 되돌려도 revoked 운영자 권한이 자동으로 복구되지 않는다.

### 운영자 부여·변경

`GrantAdminDto`:

```json
{
  "userId": "uuid",
  "adminRole": "ops",
  "reason": "운영 담당자 지정"
}
```

- `adminRole`: `ops | support`. 신규 owner 부여는 이 endpoint의 계약이 아니다.
- 신규 부여와 revoked/suspended 운영자 재활성화는 연결된 사용자 계정이 active일 때만 가능하다. 아니면 `409 ADMIN_ACCOUNT_INACTIVE`다.
- 이미 active인 운영자에게 다시 부여하면 `409 ALREADY_ADMIN`이다.

`UpdateAdminDto`:

```json
{
  "adminRole": "support",
  "status": "active",
  "reason": "담당 업무 변경"
}
```

- `adminRole?`: `owner | ops | support`
- `status?`: `active | revoked`
- `reason`: 필수 문자열, 최대 500자
- 자기 운영자 레코드 변경은 `409 SELF_MODIFICATION`이다.
- active owner를 demote 또는 revoke할 때는 연결된 사용자 계정까지 active인 다른 owner가 최소 1명 남아야 한다. 위반하면 `409 LAST_OWNER`다.
- 구현은 active owner 행을 정렬된 순서로 `FOR UPDATE` 잠금한 뒤 트랜잭션 안에서 남은 owner를 계산한다. 동시 demote/revoke가 owner 0명 상태를 만들 수 없다.

### 배포 마이그레이션 remediation

`apps/v1_api/prisma/migrations/20260719043000_v1_admin_active_account_invariant/migration.sql`은 기존 데이터 중 연결된 `V1User.accountStatus`가 active가 아닌데 `V1AdminUser.status=active`인 행을 `revoked`로 바꾼다. 기존 `revoked_at`은 보존하고, 없으면 마이그레이션 시각을 기록하며 `updated_at`을 갱신한다. 런타임과 같은 owner-first 순서로 행을 잠그고, 각 변경에는 `actorType=system`, `reason=linked_user_account_inactive` 상태 감사 로그를 같은 SQL 문에서 남긴다.

이 remediation 이후 런타임도 운영자 행과 연결 사용자 계정이 모두 active인 경우에만 접근을 허용한다.

## 상태 변경 DTO

### 개인 매치 숨김·다시 공개

- `POST /admin/matches/:matchId/hide`, `POST /admin/matches/:matchId/unhide` body는 `{ reason }`(필수, trim 후 1~500자)다. owner·ops만 호출하고 support는 403 `PERMISSION_DENIED`다.
- 숨김은 `V1Match.deletedAt`만 기록한다(상태 `status`는 그대로). 공개 목록·검색·홈·사이트맵·공개 상세(404)·신청·「내 매치」·채팅·남은 후기·경기 수가 이미 이 값으로 거른다. 알림은 보내지 않는다.
- 시작 전(`recruiting|closed` 이고 `startAt` 이 미래)인데 주최자 말고 확정 참가자 또는 대기·승인 신청이 있으면 409 `MATCH_HIDE_HAS_PARTICIPANTS`. 먼저 매치를 취소(상태 변경)해야 한다. 이미 숨겼으면 409 `MATCH_ALREADY_HIDDEN`, 없는 매치는 404.
- 다시 공개는 `deletedAt` 을 비운다. 숨기지 않은 매치는 409 `MATCH_NOT_HIDDEN`, 가장 최근 숨김 기록이 어드민 `match.hide` 가 아닌 매치(주최자가 직접 삭제)는 409 `MATCH_DELETED_BY_HOST`.
- 응답: 숨김 `{ matchId, hidden: true, hiddenAt, actionLogId }`, 복원 `{ matchId, hidden: false, hiddenAt: null, actionLogId }`. 감사 기록은 `match.hide` / `match.unhide`(`reason`, `beforeJson`·`afterJson` 의 `status`·`deletedAt`, 숨김은 `participantCount`·`applicationCount` 추가).
- `GET /admin/matches` 는 `visibility=public|hidden` 필터를 받는다(생략=숨긴 매치 포함 전체). 목록 행은 `hiddenAt`, 상태 칩 집계도 같은 필터를 따른다. `GET /admin/matches/:matchId` 는 `hiddenAt`·`hiddenBy`(`admin|host|null`)·`hiddenReason`·`hiddenByName`·`canUnhide`·`hideBlocked`(시작 전인데 주최자 말고 확정 참가자나 대기·승인 신청이 있어 숨기기가 409 로 막히는지) 를 더한다.
- 숨긴 매치에는 `POST /admin/matches/:matchId/status` 가 409 `MATCH_HIDDEN` 이다. 후기 쓰기·후기 대상 조회(`/reviews/sources/match/:id`)는 404 `SOURCE_NOT_FOUND` 다.

### 개인 매치 온라인 장소 분류

- `PATCH /admin/matches/:matchId/online` body는 `{ isOnline: boolean }`이다. JSON boolean만 허용하며 문자열 변환을 하지 않는다.
- 응답은 `{ matchId, isOnline, changed }`다. 같은 값을 다시 지정하면 `changed: false`로 반환하고 업데이트·감사 로그를 추가하지 않는다.
- 관리자 권한을 확인한 뒤 매치 행을 잠그고 갱신한다. 실제 변경은 `match.online.update` 관리자 감사 로그에 `beforeJson`/`afterJson`의 `isOnline` 값으로 남긴다.
- 이 값은 개인 매치 상세의 장소 표시를 분류하는 메타데이터다. 공개 여부, 검색 색인 여부, 팀 매치·대회 동작을 바꾸지 않는다.

- 매치 `ChangeMatchStatusDto`: `status=recruiting|closed|cancelled|completed|archived`, `reason` 필수(max 500).
- 개인 매치를 `completed`로 바꾸면 일반 호스트 완료 API와 같은 트랜잭션 계약으로 현재 `active`
  참가자도 `completed` 처리한다. 완료된 매치는 `archived` 외의 비종료 상태로 되돌릴 수 없다.
- 팀 `ChangeTeamStatusDto`: `status=active|suspended|archived`, `reason` 필수(max 500). `archived` 로 바꾸면 팀장의
  해체와 같은 경로다.
  - 진행 중 경기·상대가 정해진 친선 팀매치·끝나지 않은 대회/리그 참가 신청이 있으면 **의도적으로** 거절한다(보관이
    대진·상대 팀 일정을 깨지 않게) — `409 TEAM_DISSOLVE_BLOCKED`, `details.blockers` 는 팀장 해체 미리보기와 같은
    `[{ kind, items[{ id, title, opponentName, startAt, placeName, registrationStatus, route }] }]`. 이때 상태·정리·감사
    로그는 하나도 바뀌지 않는다. 어드민 팀 관리 화면은 이 목록을 상태 변경 모달 안에 항목별로 보여 준다.
  - 막는 조건이 없으면 예정 팀매치·신청·초대·일정·채팅을 정리하고 `deletedAt` 에 해체 시각을 남기며 팀원 전원에게
    `team_dissolved` 를 보낸다. 팀 전이 status log 는 `actorType=admin` 한 벌이고, 이렇게 보관한 팀은 팀장이 30일 안에도
    직접 복구할 수 없다(`403 TEAM_RESTORE_ADMIN_ONLY`).
  - `archived` 에서 벗어나면 `deletedAt` 을 지우고 팀 채팅방을 다시 연다(취소된 것은 되살리지 않음). 운영팀 보관은
    이름을 바로 풀어 주므로, 그 사이 같은 종목·지역에 같은 이름의 활동 중·예약 팀이 생겼으면 팀장 셀프 복구와 같은
    `409 TEAM_RESTORE_NAME_TAKEN`("같은 종목·지역에 같은 이름의 팀이 있어 복구할 수 없어요.")이고 상태·감사 로그를
    바꾸지 않는다(화면은 이 문구를 토스트로 보여 준다). 자세한 계약은 [Teams](./teams.md) "팀 해체(보관)·복구".
- 팀 매치 `ChangeTeamMatchStatusDto`: `status=recruiting|closed|matched|cancelled|completed|archived`, `reason` 필수(max 500).
- 성공 시 대상 ID, 이전/신규 상태, action/status-change log ID를 반환한다.

## 팝업 계약

- 생성·수정 body: `audience=public|users|admins`, `title`(max 120), `body`(max 5000), `targetScreens[]`, `targetPaths[]`, `status=draft|published|archived`, 선택 `linkUrl`, `linkLabel`, `displayStartAt`, `displayEndAt`.
- `targetScreens`: `home`, `matches`, `team_matches`, `teams`, `tournaments`, `league_matches`, `events`, `chat`, `notifications`, `my`.
- `targetPaths`: query/hash 없는 정확한 내부 사용자 경로만 허용한다. `/admin`, 외부 URL, 공백, 역슬래시는 거부한다. `targetScreens`와 `targetPaths` 중 하나 이상이 필요하다.
- 활성 팝업 조회는 `path` 정확 일치를 먼저 찾고, 없을 때 `screen` 대상 최신 팝업으로 fallback한다. 따라서 특정 대회 상세와 `tournaments` 화면 그룹 팝업이 동시에 활성화돼도 한 건만 반환한다.
- `linkUrl`은 `/`로 시작하는 내부 경로 또는 `https://` URL만 허용한다. `linkLabel`만 보내면 `400 INVALID_POPUP_LINK`다.
- 노출 종료 시각은 시작 시각보다 늦어야 한다. 위반하면 `400 INVALID_DISPLAY_WINDOW`다.
- 팝업은 공지의 고정 category가 아니라 독립 `v1_popups` 계약이다.
- 생성·수정·삭제는 각각 `popup.create`, `popup.update`, `popup.delete` 감사 로그를 남긴다.

## 공지 계약

- 생성·수정 body: `audience=public|users|admins`, `category=업데이트|안내`, `title`(max 120), `body`(max 5000), `status=draft|published|archived`.
- `UpdateAdminNoticeDto`는 partial DTO가 아니므로 모든 필드를 보낸다.
- 공지에는 팝업의 `targetScreens`, 링크, 노출 기간 필드를 보내지 않는다.
- 생성·수정·삭제는 각각 `notice.create`, `notice.update`, `notice.delete` 감사 로그를 남긴다.

## 문의 계약

- `ReplyInquiryDto`: `body` 필수(max 2000). trim 후 비어 있으면 `400 INVALID_INQUIRY_REPLY`다.
- 답변 작성은 문의 상태를 `answered`로 바꾸고 `closedAt`을 비운다.
- 답변 수정은 path의 `inquiryId`와 실제 답변 소속이 일치해야 한다.
- `ChangeInquiryStatusDto`: `status=received|reviewing|answered|closed`, 선택 `reason`(max 500).
- `closed` 전환 시 `closedAt`을 기록하고 다른 상태로 전환하면 비운다.

## 주요 오류

| HTTP | Code | 조건 |
|---|---|---|
| `400` | `INVALID_POPUP_LINK` | 팝업 링크 조합/형식 오류 |
| `400` | `INVALID_DISPLAY_WINDOW` | 팝업 노출 기간 오류 |
| `400` | `INVALID_INQUIRY_REPLY` | 공백 답변 |
| `403` | `PERMISSION_DENIED` | inactive 계정/운영자, 역할 부족, support mutation |
| `404` | `NOT_FOUND` | 대상 사용자·운영자·콘텐츠 없음 |
| `409` | `SELF_LOCKOUT` | active 운영자의 자기 사용자 계정 비활성화/삭제 |
| `409` | `ADMIN_ACCESS_ACTIVE` | revoke 전 active 운영자 사용자 계정 비활성화/삭제 |
| `409` | `LAST_OWNER` | 마지막 active-linked owner 접근 제거 |
| `409` | `ADMIN_ACCOUNT_INACTIVE` | inactive 사용자에게 운영자 접근 부여/재활성화 |
| `409` | `SELF_MODIFICATION` | 자기 운영자 레코드 변경 |
| `409` | `ALREADY_ADMIN` | 이미 active인 운영자 재부여 |

## Managed terms administration

- `GET /api/v1/admin/terms` and `GET /api/v1/admin/terms/:policyId` allow active owner, ops, and support admins to read policies, placements, every immutable document version, and per-version consent-event counts.
- `POST /api/v1/admin/terms`, `PATCH /api/v1/admin/terms/:policyId`, `POST /api/v1/admin/terms/:policyId/documents`, `PATCH /api/v1/admin/terms/:policyId/documents/:documentId`, and `POST /api/v1/admin/terms/:policyId/documents/:documentId/status` require owner or ops. Support receives `403 PERMISSION_DENIED` and no write occurs.
- Policy codes are stable and unique. A policy has at most one placement per context. Footer placements must be `display_only`; signup and tournament placements must be `required` or `optional`.
- New documents always start as `draft`. Published and archived documents are immutable; editing requires creating a new version. An immediately effective publication archives the currently effective version; a future-effective publication keeps that version active and replaces only another future schedule, so the runtime never loses a current document before `effectiveAt`.
- `subtitle` is normal list/detail supporting copy. `changeSummary` is version-change copy shown when that version requires user action; the fields are independently editable and returned by admin/current APIs.
- Each document version stores `requiresReconsent` (default `true`) and optional `enforcementAt`. When re-consent is required, existing users must accept that exact published document at or after the enforcement time. When it is disabled, an earlier accepted version of the same policy remains sufficient.
- Publication and archive require a non-empty reason and write admin action/status audit records. There is no delete endpoint for policies, documents, consent events, or historical versions.
- `/admin/terms` exposes context filtering, search, placement activation/order, version history, consent counts, draft editing, re-consent scheduling, publication/archive controls, and a preview rendered from the actual stored document body.

## Notice and popup rich content

- POST /api/v1/admin/content-assets uploads one JPEG, PNG, or WebP image up to 5MB for owner/ops and returns a temporary managed asset.
- DELETE /api/v1/admin/content-assets/:assetId deletes an unused temporary asset owned by the uploader; an owner may delete any temporary asset.
- Notice and popup content is restricted Tiptap JSON; body is the server-derived plain-text projection for search, summaries, and legacy clients.
- Tiptap's default textAlign=null attribute is accepted at the API boundary and omitted from canonical stored JSON. Explicit alignment remains restricted to left, center, or right.
- Tiptap Image's default title/width/height=null attributes are likewise omitted before validation and persistence. Non-null dimensions and arbitrary image attributes are not accepted.
- Empty Tiptap paragraph/heading nodes may omit content and are canonicalized to content=[]. Default Link presentation attrs are stripped; custom target/rel/class/title attrs are not part of the stored contract.
- Tiptap may retain supported text-formatting marks on hardBreak nodes to continue formatting after a soft line break. These marks are accepted and validated with the same allowlist as text-node marks; unknown or unsafe marks remain rejected.
- Only managed /uploads URLs may be used for content images. External URLs, base64 images, raw HTML, unsafe links, and unknown nodes or attributes are rejected.
- Saving a notice or popup claims referenced temporary assets. Removing an unreferenced image deletes its managed asset record and stored file.
- The Web editor deletes its current session's unused temporary assets after save and all session temporary assets on explicit cancel or editor switch.
- The API performs an immediate startup scan and then hourly scans for unattached temporary assets older than 24 hours. It conditionally deletes the still-temporary database row before removing the file, so a concurrently attached asset is preserved.

## Source References

- `apps/v1_api/src/admin/admin.controller.ts`
- `apps/v1_api/src/admin/admin.service.ts`
- `apps/v1_api/src/admin/dto/admin.dto.ts`
- `apps/v1_api/src/admin/admin-terms.controller.ts`
- `apps/v1_api/src/admin/admin-terms.service.ts`
- `apps/v1_api/src/admin/dto/admin-terms.dto.ts`
- `apps/v1_api/prisma/migrations/20260719043000_v1_admin_active_account_invariant/migration.sql`
- `apps/v1_web/src/hooks/admin/*.ts`

## 대시보드 신청 집계

`GET /api/v1/admin/hub/inbox`의 `pendingRegistrations`는 삭제되지 않은 대회(`regular_tournament` 또는 기존 `kind=null`)의 `awaiting_payment`, `payment_checking`, `paid`, `cancel_requested` 신청만 포함한다. 정규 리그 시즌은 `/admin/tournaments/:id/registrations`에서 조회할 수 없으므로 이 대회 전용 집계에 포함하지 않는다. 리그 신청은 `/admin/league-matches/:leagueId/registrations`에서 관리한다. 응답 필드와 관리자 권한 계약은 유지한다.

#### Task 149 — 팀매치 모집 조건 일치

`POST /admin/team-matches`는 일반 생성과 같은 미래 시작/선택 종료/선택 마감 검증을 사용한다. `costNote`의 상대팀 금액이 총비용보다 크면 생성·수정 모두 `400 VALIDATION_FAILED`(`details.field=costNote`)다. 경기 스타일은 직접 입력을 포함해 최대 3개다. 신청 마감 뒤에도 접수된 두 팀은 경기 시작 전까지 확정할 수 있다(raw `recruiting`에 한함). 자세한 계약은 [팀매치](team-matches.md#일반관리자-날짜확정-공통-계약-task-149)를 따른다.

## Competition fixtures in team-match administration (2026-10-03)

`GET /admin/team-matches` and `GET /admin/team-matches/:id` include friendly, league, and tournament fixtures. Use the returned `league` / `tournament` ownership fields to classify rows; `league` takes precedence because a regular league also has a tournament relation. Admin links remain in `/admin/league-matches/:leagueId` or `/admin/tournaments/:tournamentId`.

`POST /admin/team-matches/:id/status` (owner/ops) rejects fixtures with either `leagueId` or `tournamentId` with HTTP 409 `COMPETITION_TEAM_MATCH_STATUS_MANAGED`, after locking and loading the target and before any status/audit write. Manage those fixtures through competition operations; generic status updates would bypass Game/schedule consistency. Friendly updates retain both action and status-change logs. Direct `completed` remains independently forbidden with `TEAM_MATCH_COMPLETION_ADMIN_FORBIDDEN`.

Admin team-match list also accepts optional `kind=friendly|league|tournament`; DTO whitelist rejects other values. Friendly means both IDs null; league means non-null `leagueId`; tournament means null `leagueId` and non-null `tournamentId`. Pagination totals and status facets share this category filter (status itself remains excluded from status facets).
The admin web team-match list sends `kind=friendly` when its URL has no `kind`, and omits `kind` only for its explicit 전체 choice; the API itself is unchanged and a request without `kind` still returns every category.

### Team-match status changes (2026-10-13, Task 181)
- owner/ops only; existing service authorization and row locking remain. League/tournament fixtures return `COMPETITION_TEAM_MATCH_STATUS_MANAGED` (409).
- `recruiting`: future kickoff + no confirmed opponent + not cancelled. An elapsed deadline is cleared atomically, so the public API actually returns recruiting. Future deadlines remain. Before/after audit JSON includes the deadline ISO string or null. Past kickoff returns `TEAM_MATCH_REOPEN_FORBIDDEN`; change schedule first through the recruitment editor.
- `closed`: unmatched, uncancelled recruitment only. Public team-match hold was removed; expired deadline/kickoff maps to closed.
- `matched`: new matching must use participant approval/assignment; generic flips return `TEAM_MATCH_ASSIGNMENT_REQUIRED`. `completed` remains forbidden here (`TEAM_MATCH_COMPLETION_ADMIN_FORBIDDEN`); completed results cannot be reopened.
- `cancelled`: stamp cancelledAt, reject pending applications, cancel SCHEDULED games and connected schedules in the same transaction, then notify team managers. Already-started matched games require the game operations flow. Cancelled matches remain in admin list/detail/audits and are absent from user lists/my matches/detail/eligibility and linked schedules. User direct links return 404.
- `archived`: matched games must first be cancelled. Past cancellation cannot be revived by first archiving it. Existing application/result history is retained.
- Web status mutations invalidate admin list/detail, public team-match list/detail, my team matches, schedules, teams and home query families. The status modal retains recruitment/close/cancel/archive; team confirmation is handled by the existing application approval flow.

## 회원 대진표 조회 (관리자 전용)

- `POST /admin/users/:userId/bracket-preview`: body `{ tournamentId: UUID, reason: string(5..500) }`. 활성 owner/ops만 허용(support 403). 대상 회원 active 및 공개된 대회 대진표를 검증하고 `V1AdminActionLog`에 `user.bracket_preview`를 기록한 뒤 `{ previewId, tournamentId, expiresAt }`를 반환한다. 분당 10회 제한. 회원 세션/토큰 발급·변경 없음.
- `GET /admin/users/:userId/bracket-preview/:previewId`: 관리자 세션 인증과 현재 owner/ops 권한을 매번 확인한다. 감사 기록의 관리자/대상 회원 및 생성 후 10분을 검증한다. 다른 관리자/회원 및 만료는 403 `MEMBER_PREVIEW_EXPIRED`. 대상 active 상태도 매번 검증한다. 반환 `{ tournamentId, member: { id, name }, expiresAt, teamIds, myFixtures }`의 팀·경기는 기존 `TeamsService.myTeams`/`GamesService.listMyTournamentFixtures` 조회를 재사용한다.
- 두 응답 모두 `Cache-Control: private, no-store`. 일반 success/error envelope 적용. 감사 저장 실패 시 조회 ID를 반환하지 않는다. 새 Prisma 모델/마이그레이션 없음(`V1AdminActionLog` 재사용).
- 프론트 `/admin/users/:id/bracket-preview/:previewId`는 독립 메모리 query cache와 기존 `BracketPageClient`를 사용한다. 대상 팀 정보로만 개인화를 주입하고 관리자 `/me/teams`·`my-fixtures` 요청은 비활성화한다. 공개 대회·일정 요청은 `credentials: omit`으로 관리자 staff visibility bypass를 제외한다. 10분 또는 권한 오류 시 콘텐츠를 제거한다. 30초마다 재인가한다.
- 조회 화면은 링크 탐색을 막고 회원 상세 복귀만 제공한다. 회원의 기기/쿠키/브라우저 상태나 가입·인증 게이트 전체를 재현하지 않는다. 원본 링크의 대진표 필터만 허용 목록으로 전달한다. 정규 리그·미공개 대진표는 범위 밖이다.

- MSW/demo에서는 실제 관리자 감사 기록을 만들 수 없으므로 두 endpoint 모두 503 `MEMBER_PREVIEW_REQUIRES_LIVE_API`로 명시적으로 거절한다. 가짜 성공이나 회원 조회 ID를 만들지 않는다.

## 과거 수동 푸시 발송 이력 (읽기 전용)

발송 캠페인이 생기기 전의 즉시 발송 API 와 그 이력 조회 API 는 제거됐다.
그때 남은 감사 로그(`action=push.manual_send`, `targetType=push`)만 읽는다. 정본: `admin/admin-push-history.service.ts`.
화면은 발송 캠페인 보드의 「발송됨」 칸에서 `source:'legacy'` 항목으로 보고(`GET /admin/push-campaigns`),
상세는 `GET /admin/push-campaigns/legacy/:id` 다. 새 감사 로그는 더 만들어지지 않는다.

감사 로그 `afterJson` 은 `{ title, target, sent, skipped, failed }` 에 `gender`, `competitionId`, `competitionTitle`(대회·리그 대상),
`historyVersion:1` 이후 기록에는 `body`, `url`, `push` 를 더 담는다. 대회·리그 발송의 감사 `targetId` 는 `competition:<id>`, 전체는 `broadcast`, 개인은 사용자 id 다.

목록 항목: `{ id, createdAt, title, target, recipientUserId, gender, competition:{id,title}\|null, sender:{name,role}, sent, skipped, failed }`. `gender`·`competition` 은 예전 이력에서 `null` 이다. 시각·ID 내림차순 keyset cursor 이고, 잘못된 cursor 는 400 `INVALID_CURSOR`.
상세는 `content:{source,body,url}`, `delivery:{web,native}` 를 추가한다.
각 channel은 `{total,delivered,failed,disabled}` 또는 `null`(미보관)이다. 없거나 수동 발송이 아닌 로그는 404 `PUSH_HISTORY_NOT_FOUND`.
`sent` 는 **회원 알림함 생성 수**, `delivered` 는 푸시 서비스 접수이며 실제 기기 도착·읽음 증명이 아니다.
기기 토큰·브라우저 구독·관리자 이메일은 응답에 포함하지 않는다.

- `content.source=snapshot`: 신규 발송 원본. `body=null`은 본문 없이 보냈다는 뜻이다.
- `notification`: 과거 원본 미보관. 같은 제목·직전 같은 제목 발송 이후·감사 시각 전 10분 이내의
  `notice/targetId=null` 회원 알림 보관본에서 단일 본문·경로 조합을 확인한 것이다. 개인 발송은 실제 수신자도 제한한다.
  이는 시간대 기반 보관본 대조이며 발송 요청 원본으로 보증하지 않는다. UI는 출처를 명시한다.
- `ambiguous`: 보관본의 본문·경로 조합이 여러 개라 특정할 수 없음. `body/url=null`, 미리보기 없음.
- `unavailable`: 보관본 없음·생성 0건·잘못된 과거 데이터. `body/url=null`, 미리보기 없음.
- 과거 push 집계는 미보관이면 `null`; 현재 기기 상태나 만료/삭제 가능한 멱등 레코드로 과거 통계를 추정하지 않는다.

미리보기는 inert 텍스트이며 발송·경로 이동을 실행하지 않는다. 이동 경로는 상세에 텍스트로만 표시한다.


## 발송 캠페인 (Task 20261219 P2-2)

정본: `admin/push-campaigns.controller.ts`, `admin/push-campaigns.service.ts`, `admin/push-campaign-reader.ts`,
`admin/push-campaign-policy.ts`(시각·광고 틀 규칙), `admin/push-campaign-delivery.ts`(워커), `admin/dto/push-campaign.dto.ts`.
관리자 푸시 발송의 유일한 경로다. 옛 즉시 발송 API 는 제거됐고, 과거 이력은 위 「과거 수동 푸시 발송 이력」으로만 읽는다.

| Method | Path (`/api/v1` prefix) | 권한 | 계약 |
|---|---|---|---|
| GET | `/admin/push-campaigns` | owner/ops/support | `status?`(8상태), `scope?=created\|approval`, `cursor?`, `limit=1..50`(기본 20). `{ items, pageInfo }`. `status=sent` 이고 `scope` 가 없으면 옛 즉시 발송 이력도 `source:'legacy'` 항목으로 같은 (시각, id) 내림차순에 섞는다. 그 외는 만든 시각 내림차순. `scope=approval` 은 이 운영자가 승인할 수 있는 승인 대기 — 남이 만든 것(광고는 owner 에게만), owner 는 자기가 만든 일반 발송도. |
| GET | `/admin/push-campaigns/summary` | owner/ops/support | 보드 칸 숫자 `{ draft, pendingApproval, scheduled, sending, sentLast7Days, awaitingMyApproval, adTemplateApproved }`. `sentLast7Days` 는 최근 7일에 나간 캠페인 발송과 옛 즉시 발송 이력(목록 `status=sent` 가 섞어 주는 두 출처)을 함께 센다. |
| POST | `/admin/push-campaigns/preview` | owner/ops/support | 본문은 대상 조건(아래). `{ audience, noticeOff, recipients }`. 분당 30회. |
| GET | `/admin/push-campaigns/:id` | owner/ops/support | 상세 + `delivered`(광고 틀을 씌운 실제 제목·본문) + `results`(발송 시작 뒤에만: `recipients, skipped, opened, read, push:{web,native}`) + `history`(감사 로그) + `viewer`(`canEdit, canSubmit, canApprove, canCancel, canSendUrgent, canTestSend` — 버튼 표시용, 판정은 서버). |
| GET | `/admin/push-campaigns/:id/audience` | owner/ops/support | 저장된 조건으로 지금 센 `{ audience, noticeOff, recipients }`. |
| GET | `/admin/push-campaigns/legacy/:id` | owner/ops/support | 목록의 `source:'legacy'` 항목 상세(과거 수동 발송 이력, 위 「과거 수동 푸시 발송 이력」의 상세 응답). |
| POST | `/admin/push-campaigns` | owner/ops | 초안 만들기. 광고는 owner 만. |
| PATCH | `/admin/push-campaigns/:id` | 작성자 | `expectedVersion` 필수. 초안·반려·승인 대기·예약됨을 고칠 수 있고, 고치면 초안으로 돌아가 승인이 풀리고 `version` 이 오른다. |
| POST | `/admin/push-campaigns/:id/submit` | 작성자 | `{ expectedVersion }`. 대량은 승인 대기(24시간 또는 예약 시각 중 이른 때 만료). 1명 대상은 승인 없이 바로 발송하고, 같은 사람·같은 제목·본문·링크를 10분 안에 다시 보내면 첫 발송을 `replayed:true` 로 돌려주고 이 초안은 취소한다. `urgentReason` 이 있는 1명 대상은 409 `CAMPAIGN_URGENT_SEND_REQUIRED`(`send-urgent` 로만 보낸다). `urgentReason` 이 있는 대량은 승인 요청이 되고, 승인되면 밤에도 바로 나간다 — 요청·승인 감사 기록에 사유가 남는다. |
| POST | `/admin/push-campaigns/:id/approve` | 작성자가 아닌 owner/ops(광고는 owner). 광고가 아니면 작성자인 owner 도 | `{ expectedVersion, lateSend?: 'now'\|'reschedule', rescheduleAt? }`. 밤에 미룬 9시가 지나 승인하면 409 `CAMPAIGN_SEND_TIME_PASSED`(`details.scheduledAt`) — 승인자가 `lateSend` 를 골라 다시 보낸다. |
| POST | `/admin/push-campaigns/:id/reject` | 작성자가 아닌 owner/ops(광고는 owner) | `{ expectedVersion, reason(1..500) }`. 작성자 알림함에 사유가 간다. |
| POST | `/admin/push-campaigns/:id/cancel` | 예약됨·발송 중: owner/ops(광고는 owner) · 초안·대기·반려: 작성자 | `{ expectedVersion }` 필수 — 화면이 본 판이 아니면 409 `CAMPAIGN_VERSION_CONFLICT`(그 사이 고쳐 다시 승인된 발송을 옛 버튼이 취소하지 못한다). 발송 중이면 남은 청크를 멈춘다(이미 만든 알림은 남는다). |
| POST | `/admin/push-campaigns/:id/send-urgent` | 작성자 | `{ expectedVersion }`. 일반 공지만, 저장된 `urgentReason` 필수, 승인 없이 밤에도 바로. 다른 owner/ops 알림함에 사후 알림. 1명 대상은 `submit` 과 같은 10분 중복 방지를 거쳐 중복이면 첫 발송을 `replayed:true` 로 돌려준다. 만료 시각이 지난 승인 대기는 409 `CAMPAIGN_EXPIRED`. 분당 5회. |
| POST | `/admin/push-campaigns/:id/test-send` | owner/ops(광고는 owner) | 내 기기로만 「[시험] 」 머리를 붙여 보낸다. 알림함 행을 만들지 않는다. 광고 틀 확인 전에도 된다. 분당 5회. 내 웹 구독·앱 기기를 조회하지 못하면 503 `PUSH_TEST_SEND_LOOKUP_FAILED`(일부 기기에 갔을 수 있음). |

쓰기 본문(`POST /`, `PATCH`): `title(1..120)`, `body?(≤2000)`, `deepLink?(≤500, 단일 / 시작)`, `requestedSendAt?`(비우면 「승인되면 바로」),
`urgentReason?(≤500)`, `isAdvertisement?`, 대상 `target: user|broadcast|competition`, `targetUserId?`(user), `competitionId?`(competition),
`gender?`, `sportIds?(≤10)`, `regionIds?(≤30)`, `lastLoginRule?: inactive_over|active_within` + `lastLoginDays(1..3650)`, `joinedFrom?`·`joinedTo?`(ISO).

- 상태: `draft → pending_approval → scheduled → sending → sent`, 끝 상태 `expired`·`cancelled`·`rejected`. 고칠 때마다 `version` 이 올라 옛 예약·만료 일감은 워커가 무시한다.
- 대상: 활성 회원 중 조건을 모두 만족하는 사람. `competition` 은 **참가 확정(`confirmed`) 신청이 있는 활성 팀의 활성 팀원**이다(삭제·정지·보관된 팀 제외, 대회와 리그는 같은 신청 테이블·같은 id 공간). `gender` 를 고르면 그 성별 **또는 성별 미입력**(프로필 없음·빈 값·`male`/`female` 이 아닌 값) 회원이 받는다 — 어느 성별 발송에서도 미입력 회원이 빠지지 않는다(2026-11-25 결정). 계산은 `admin/admin-push-audience.ts` 한 곳이고 확인창의 예상 인원과 실제 발송이 같은 where 를 쓴다. 종목은 선호 종목, 지역은 그 지역과 바로 아래 지역, `inactive_over` 는 로그인 기록이 없는 사람도 포함한다. 광고성은 광고 수신 동의 기록이 있는 회원만(`marketingEnabled=true` 이고 `marketingConsentedAt` 있음, `advertisingRecipientWhere`), 모두 `noticeEnabled=false` 는 발송 때 건너뛴다(`skipped`). 1명 대상에는 조건(400 `CAMPAIGN_SEGMENT_BULK_ONLY`)·광고(400 `CAMPAIGN_AD_BULK_ONLY`)를 붙일 수 없다.
- 2인 승인: 대량은 작성자와 다른 owner/ops 가 승인한다(403 `CAMPAIGN_SELF_APPROVAL`). 예외로 광고가 아닌 발송은 작성자가 owner 면 직접 승인할 수 있다(반려는 본인이 못 한다 — 거둘 때는 취소). 광고는 작성·승인 모두 owner(403 `CAMPAIGN_AD_OWNER_ONLY`)이고, 활성 owner 가 2명 미만이면 409 `CAMPAIGN_AD_NEEDS_TWO_OWNERS`.
- 밤(21~09시 KST): 일반 공지의 「바로」는 다음 9시로 예약된다(`nightDeferred`). 긴급만 밤에 바로 나간다. 광고는 밤에 「바로」(409 `CAMPAIGN_AD_QUIET_HOURS`)도, 9~21시 밖 예약(400 `CAMPAIGN_SCHEDULE_OUT_OF_WINDOW`)도 안 된다. 발송 도중 21시가 되면 일반 공지의 남은 청크는 9시로 미뤄진다.
- 광고 고정 틀: 제목 앞 `(광고) 팀밋 · ` 와 본문 끝 수신거부 안내(`수신거부: 내 정보 › 알림 설정`)를 서버가 붙인다(`marketing-consent/advertising-message.ts` 공용 규칙). 광고는 9~21시(한국 시간)에만 나가고, 워커가 밤에 돌면 다음 9시로 미룬다. 링크는 `/events`·`/tournaments/campaigns/<slug>` 만(400 `CAMPAIGN_AD_LINK_NOT_EVENT_PAGE`). 서버 환경변수 `PUSH_AD_TEMPLATE_APPROVED=true`(운영 compose 가 `v1_api`·워커에 기본 `false` 로 넘긴다) 전에는 승인 요청(409 `CAMPAIGN_AD_TEMPLATE_UNAPPROVED`)과 워커 발송이 막히고 시험 발송만 된다.
- 판 번호가 다르면 409 `CAMPAIGN_VERSION_CONFLICT`, 만료된 대기를 승인하면 409 `CAMPAIGN_EXPIRED`.
- 발송: 워커 일감 `PUSH_CAMPAIGN_DELIVER` 가 100명씩 알림함 행(`targetType=notice`, `pushCampaignId`, 업무 키 `push-campaign:<id>:<userId>`)을 만들고 커밋 뒤 푸시한다. 워커가 죽어도 커서·청크 번호로 이어 가며 같은 사람에게 두 번 가지 않는다. 대상은 시작 때 목록으로 고정하지 않고 회원마다 자기 차례에 조건을 다시 확인한다 — 마지막 로그인 경계 시각만 발송 시작 시각(`sendStartedAt`)으로 고정하므로, 차례 전에 다시 로그인한 `inactive_over` 대상은 빠지고 그 사이 조건을 새로 만족한 회원은 들어간다. `estimatedRecipients` 는 예상치이고 실제 인원은 `recipientCount` 다 — 초안은 저장(생성·수정)할 때 센 값(1명 대상은 1)이고, 승인 요청 때 다시 센 뒤 승인 화면은 `/audience` 로 방금 센 값을 따로 받는다. 이 필드를 저장하기 전에 만든 초안은 `null` 일 수 있다. 승인 대기 만료는 `PUSH_CAMPAIGN_EXPIRE`.
- `targetUserName`(목록·상세 항목): 1명 대상 발송의 받는 회원 닉네임(없으면 표시 이름, 둘 다 없거나 1명 대상이 아니면 `null`). 이메일·전화번호는 내리지 않는다.
- `opened` 는 푸시를 눌러 연 인원(`pushOpenedAt`, 푸시 링크의 `nid` 로 기록), `read` 는 알림함에서 읽은 인원(`readAt`)이다. 푸시로 열면 읽음도 함께 남으므로 `read ⊇ opened`. 목록 항목도 같은 두 값을 내리고, 발송 시작 전·옛 이력 항목은 둘 다 `null`. 캠페인 푸시는 수신자별 알림 행 id 를 실어 보낸다.
- 모든 쓰기는 감사 로그(`targetType=push_campaign`, `push_campaign.*`)를 남긴다.

## 회원·팀 운영 정보 (2026-11-19)

- `GET /api/v1/admin/{users|teams}/:id/operations`: active admin 전용. 대상이 없으면 404, 응답은 `private, no-store`.
- 회원 context: `kind=user`, `signupStage`, `missingItems`(`terms/basicProfile/phone/interestSport`), `pendingRequiredDocumentIds`, `deletionFinalized`, `withdrawalScheduledAt`(현재 탈퇴 대기일 때만 최신 **대상** 상태 로그 기준 30일 후, 로그 없으면 null). 가입 진행 단계와 현재 약관 재동의는 별개이며 missingItems는 현재 보완할 항목을 합친 값이다. 휴대폰 게이트 비활성화/관리자 면제는 기존 공용 판정을 따른다.
- 팀 context: `kind=team`, `ownerAccountStatus`, `ownerLastLoginAt`, `pendingJoinCount`(requested 신청), `lastPlayedAt`(삭제되지 않은 주최/참가 완료 경기의 가장 최근 과거 시작 시각). 생성·수정 시각이나 미래/취소 일정을 최근 활동으로 대신 표시하지 않는다.
- `GET /api/v1/admin/{users|teams}/:id/operations/:section?page=1`: 같은 권한, id UUID, section 허용 목록, page 정수 1~10000. 응답 `{items,pageInfo:{page,pageSize:10,total,hasNext}}`. 모든 목록은 정렬 동점에 id를 적용한다. 항목 `{id,title,href,status,at,description,actor?,fromStatus?,reason?}`. 링크는 관리자 shell 안의 실제 경로다.
- `history`: targetType+targetId로 격리한 상태 변경 로그. 처리 주체의 닉네임/식별자, 이전/이후 상태, 사유와 시각. 회원의 actorUser 관계는 그 회원이 **다른 대상에 행한 기록**도 포함하므로 대상 이력으로 사용하지 않는다.
- `inquiries`: 회원은 본인이 작성한 문의와 relatedType=user 대상 문의를 구분한다. 팀은 reportedTeamId 또는 relatedType=team 연결을 사용한다. 후기 신고(relatedType=review)는 후기 id 를 가리키므로, 그 후기를 쓴 회원(reviewerUserId)·팀(reviewerTeamId)의 문의 목록에도 함께 잡힌다. 문의 제목·현재 처리 상태·상세 링크만 요약하며 답변/처리 결과는 기존 문의 상세에서 확인한다.
- `matches`: 회원은 개인 매치 참가(취소·제외·불참 이력 포함), 팀은 주최/확정 상대 양쪽 경기. `upcoming`은 과거·취소·보관을 제외한 예정 항목이며 회원 참가 상태는 active로 제한한다.
- `competitions`: 팀 참가 등록 또는 회원의 대회/리그 참가 명단. 명단에서 제외된 이력도 표시하며 **등록을 실제 출전으로 세지 않는다**.
- `appearances`: 회원만 허용(팀은 400 INVALID_SECTION). 현재 신원 연결의 참가자에 대해 현재 공식 revision의 출전자 기록만 조회한다. 옛 정정본·초안은 제외하며 개인정보 공개 동의와 무관한 관리자 자료다. 회원·팀 참가 정보는 실제 DB 근거만 사용한다.
- `GET /admin/teams`에 sportId/regionId UUID 필터 추가. regionId는 상위 지역과 바로 하위 지역을 포함한다(기존 공용 지역 해석). q는 팀명·팀장 닉네임/실명/표시명/이메일 부분 검색. 필터는 AND, q의 각 필드는 OR. 상태 facet에도 같은 검색/종목/지역 조건을 적용하며 상태만 제외한다. 목록 행에 regionId/regionName 추가, createdAt desc + id desc로 안정 정렬한다.
- 이 API는 데이터 조회만 하며 스키마 변경/마이그레이션은 없다. 쓰기·multipart·멱등 키 계약 추가 없음. 공통 성공/에러 envelope와 기존 세션 권한 계약 유지.
- MSW에서는 실제 권한·이력을 만들지 않고 `503 ADMIN_OPERATIONS_REQUIRES_LIVE_API`를 표시한다. 테스트용 응답은 명시적 시나리오 fixture로만 제공한다.


## 회원 화면 대리 조회 (2026-11-19)

| Method | 경로 | 권한·입력 | 동작 |
|---|---|---|---|
| POST | `/api/v1/admin/users/:userId/member-access` | 최근 30분 안에 발급된 실제 로그인 쿠키, active owner/ops. UUID, `{reason: 5~500자}` | 10분 조회 grant를 감사 로그에 기록하고 별도 HttpOnly 쿠키 발급. 응답 `{userId,label,expiresAt}`. 토큰은 응답 JSON에 포함하지 않음 |
| GET | `/api/v1/admin/member-access` | 쿠키 없으면 개인 정보 없이 `{active:false}` | 유효 grant는 `{active:true,userId,label,expiresAt}`. 만료/권한 변경/잘못된 쿠키는 `{active:true,unavailable:true,message}`로 복귀 필요 상태를 표시. DB 실패를 inactive로 숨기지 않음 |
| POST | `/api/v1/admin/member-access/stop` | 현재 marker와 원래 세션에 결합된 grant의 종료만 가능 | 종료 감사 기록 후 marker 쿠키만 제거. `{returnPath}`는 대상 회원의 관리자 상세 또는 회원 목록. 감사 기록 실패 시 쿠키를 먼저 지우지 않음 |

- 회원 조회 중 `/api/v1/chat` 및 하위 모든 API는 HTTP method와 관계없이 `403 MEMBER_ACCESS_CHAT_DENIED`다. GET 목록·본문·첨부파일도 차단해 lazy 참가/입장 메시지/컨택 보관을 실행하지 않는다. 원래 관리자/일반 회원의 정상 채팅에는 적용하지 않는다. 대소문자 경계는 Express 라우팅과 동일하게 처리한다.
- `/chat` layout은 조회 상태 확인 전 채팅 자식을 렌더하지 않는다. 활성/만료 조회는 접근 제한, 상태 조회 실패는 재시도로 표시한다. 홈의 채팅 미리보기도 회원 조회 중 제한 안내로 표시한다.
- `GET /notification-preferences`는 기존 행을 읽거나 저장 없는 기본값을 반환한다. 조회가 설정 행이나 `updatedAt`을 변경하지 않는다. [알림 계약](./notifications.md#getpatch-notification-preferences).
- `GET /me/team-contacts/summary`는 회원 조회 중 만료/방 보관을 저장하지 않고 `expiresAt`으로 대기 수를 계산한다. 일반 로그인에서는 기존 lazy 정리 동작을 유지한다.

- 모든 응답은 `Cache-Control: private, no-store`. 원래 `teameet_v1_session`을 덮거나 새 회원 로그인 쿠키를 만들지 않는다. marker `teameet_v1_member_access`는 서명한 grant UUID이며 host-only/HttpOnly/SameSite=Lax/production Secure다. marker는 원래 세션 최대 수명인 7일간 유지되어 10분 grant 만료 후 관리자 신원으로 조용히 돌아가지 않는다.
- grant는 기존 `V1AdminActionLog`의 `user.member_access.start`로 남긴다. 관리자, 대상 회원, 접속 사유, 원래 세션의 SHA-256 결합값(토큰 원문 아님), 양쪽 sessionEpoch, 만료 시각을 기록한다. 관리자/회원 행과 관리자 grant는 트랜잭션에서 잠근 뒤 판정한다. 자기 자신·활성 관리자·비활성 회원은 거부하며 support·dev 헤더만으로 발급할 수 없다.
- 종료는 원본 start 기록을 바꾸지 않고 `user.member_access.end`를 추가한다. `accessId/endReason/endedAt`를 기록한다. 명시 종료·권한/epoch 변경·만료 판정 후 기존 marker를 다시 보내도 사용할 수 없다. 만료의 유효 종료 시각은 start의 expiresAt이며, 다음 조회에서 end 이벤트를 남길 때도 그 시각을 보존한다. 브라우저가 닫혀 이후 요청이 없으면 start의 만료 시각이 유효기간 종료 근거다(별도 만료 cron 없음).
- 전역 `MemberAccessGuard`가 매 요청에 현재 관리자·대상 계정·양쪽 epoch·원래 세션 결합·종료 기록을 재확인한다. 검증된 HTTP Request 객체만 임시 회원 신원으로 해석한다. 요청 헤더나 body로 신원을 주입할 수 없다.
- 조회 중 모든 POST/PUT/PATCH/DELETE는 `403 MEMBER_ACCESS_READ_ONLY`이며, 운영 경로(`/admin`, `/tournament-ops`)와 인증 발급/변경 경로의 GET도 차단한다(`MEMBER_ACCESS_SCOPE_DENIED`). 예외는 상태 확인 GET와 복귀 POST 두 개뿐이다. Socket.IO 신원 해석도 marker가 있으면 거부하며, 웹은 알림/채팅 소켓 구독을 중단한다. 실제 회원의 원래 권한·가입·약관 게이트는 유지한다.
- `/auth/me`는 대리 조회 때 `memberAccess: true`를 싣는다. 웹은 브라우저 저장 표시가 없어도 이 값으로 복귀 배너와 상태 조회를 켠다(차단 판정은 계속 가드가 한다). `/auth/me`는 대리 조회 때 기존 이메일 설정 플래그를 수정하지 않는다. 회원 세션 발급 인터셉터의 우회 경로도 열지 않는다. 대리 조회 시작·종료 시 웹의 개인화 쿼리/지속 캐시·소켓을 비우고 전체 이동한다. 다른 탭의 marker 표시 변경도 캐시를 비운 뒤 새로고침한다.
- 대표 오류: `401 UNAUTHENTICATED`, `403 RECENT_LOGIN_REQUIRED`, `MEMBER_ACCESS_UNAVAILABLE`, `MEMBER_ACCESS_INVALID`, `MEMBER_ACCESS_EXPIRED`, `MEMBER_ACCESS_ENDED`, `MEMBER_ACCESS_REVOKED`, `MEMBER_ACCESS_READ_ONLY`, `MEMBER_ACCESS_SCOPE_DENIED`; 중첩 시작은 `409 MEMBER_ACCESS_ACTIVE`. 소켓/HTTP 실제 경계와 위조·재사용·만료·권한 회수·복귀를 테스트한다.
- 회원 목록은 상태 변경 선택지에서 deleted를 제거한다. 기존 상태만 deleted인 계정은 상세에서 최종 삭제할 수 있고, deletedAt이 기록된 최종 삭제 계정은 복구/중복 삭제할 수 없다. 목록에도 deletedAt과 adminAccessStatus를 반환해 삭제 상태와 활성 관리자 여부를 구분한다. 과거 클라이언트의 상태 전이 API 계약은 보존한다.
- DB 스키마·migration 변경 없음. MSW는 실제 연결 필요 오류를 반환하며 대리 접속 성공을 흉내 내지 않는다. UI는 기존 표·상세·확인 모달을 확장하며 상단에 조회 전용 안내/복귀 버튼을 유지한다.

활성 관리자는 `GET /api/v1/admin/game-start-reverts`로 대회·리그의 경기 시작 취소 이력을 조회한다. `q`(대상 ID·사유 부분 검색), `from`/`to`(ISO 시각 기간), `page`/`limit` 또는 `cursor`로 페이지를 넘기며 최신순이다. 경기 운영 감사 원본에서 실행자 회원 ID, 경기 ID, 경기명(`gameName`), 기록된 사유(`reason`, 시작 취소 명령은 사유를 받지 않아 `null`), 처리 시각, 전후 상태를 조회한다. 신규 취소의 afterState.cancelledEventCount는 해당 명령으로 무효화된 원본 이벤트 수다.

활성 관리자는 `GET /api/v1/admin/operation-audits`로 전체 경기·대회·운영자·스태프·명단 `V1OperationAudit` 감사 로그를 최신순으로 조회한다. `targetType`(대소문자 무관, `resourceType` 매핑), `targetId`(`resourceId`), `actorUserId`, `q`(대상 ID·액션·사유 부분 검색), `from`/`to`(ISO 시각 기간), `page`/`limit`/`cursor` 필터를 지원한다. 각 항목의 `reason` 은 감사 행에 기록된 사유이고(자동 복구가 남긴 `outbox:<id>` 코드는 `자동 처리` 로 내려간다), 팀매치에 연결된 행의 경기 이름은 `gameName` 으로 따로 내려온다(없으면 `null`).

## 사용자 지표 (2026-12-19, Task 20261219 P3-2)

`GET /api/v1/admin/metrics?days=7|30|90` — owner·ops 만(support·일반 회원 `403 PERMISSION_DENIED`, 판정은 서비스 계층). `days` 기본 30, 다른 값은 400.

- 기간은 **어제까지**(KST) `days` 일이다. `previous` 는 바로 앞 같은 길이 기간이다.
- 응답은 밤 배치가 만든 집계 표 `v1_daily_metrics` 만 읽는다(회원·신청 원본 표를 열 때마다 훑지 않는다). 배치는 매일 KST 00:10 에 다시 계산해 덮어쓴다 — 신청·알림·가입 단계는 가장 긴 비교 범위인 180일(90일 + 직전 90일), 활성 사용자는 기록이 남은 90일. 그보다 오래된 활성 사용자 수는 기록을 지울 때 굳힌 값이다. `aggregatedAt` 은 가장 최근 집계 시각이다.
- 값이 없는 날은 `null` 이다(0 이 아니다) — 배치 전, 또는 활동 기록을 시작하기 전 날짜. 합계·평균은 값이 있는 날만 쓰고, 전부 없으면 `null`.
- 운영자 계정(`v1_admin_users` 행이 있는 회원)과 `@teameet.test` 시험 계정은 모든 지표에서 뺀다.

```jsonc
{
  "days": 30,
  "aggregatedAt": "2026-12-18T15:10:03.000Z",
  "current":  { "from": "2026-11-19", "to": "2026-12-18", "activeUsersAverage": 545,
                "applications": { "match": 471, "teamMatch": 150, "tournament": 70, "total": 691 },
                "signup": { "completed": 1018, "onboardingCompleted": 742, "firstApplication": 311 },
                "notifications": { "sent": 9120, "read": 5654 } },
  "previous": { /* 같은 모양, 직전 30일 */ },
  "daily": [ { "date": "2026-11-19", "activeUsers": 501,
               "applications": { "match": 16, "teamMatch": 5, "tournament": 2 },
               "signup": { "completed": 34, "onboardingCompleted": 25, "firstApplication": 10 },
               "notifications": { "sent": 300, "read": 190 } } ]
}
```

| 필드 | 뜻 |
|---|---|
| `activeUsers` | 그날(KST) 로그인 상태로 인증된 요청을 한 번이라도 보낸 회원 수. 인증 가드가 회원·날짜당 한 행(`v1_user_daily_activities`)을 남긴다. 회원별 행은 90일 뒤 지우고, 지우기 전에 날짜별 수를 집계 표에 굳힌다. |
| `applications.*` | 그날 만든 신청 수. 취소·철회된 신청도 센다. 대회는 작성 중(`draft`) 신청서를 빼고, 시각은 신청서를 처음 만든 때다. |
| `signup.*` | 그날 **계정을 만든** 회원 묶음이 지금까지 간 단계. `completed` = 회원 목록의 가입 단계 필터 `required_complete`, `onboardingCompleted` = `onboarding_complete`, `firstApplication` = 가입 완료 회원 중 매치·팀매치·대회 신청이 1건 이상. 이메일 가입은 계정이 가입 완료 때 만들어져 "가입 시작"을 서버가 알 수 없으므로 단계에 없다. |
| `notifications.*` | 그날 만든 앱 안 알림 수와 그중 지금까지 읽힌 수. 푸시 열람률은 푸시 열람 기록(P1-3)이 dev 에 들어온 뒤 추가한다. |

CSV 내려받기는 웹이 이 응답의 `daily` 로 만든다(별도 엔드포인트 없음).
