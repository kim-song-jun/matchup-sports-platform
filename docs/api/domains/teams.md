# Domain Contract — Teams

> 팀 일정/출석/용병모집/리마인더(Task 12)는 별도 문서 [team-schedules.md](./team-schedules.md)를 참조.

## Endpoint Matrix

| Method | Path | Auth | 설명 |
|---|---|---|---|
| GET | `/teams` | Optional | 팀 목록 |
| GET | `/teams/:teamId` | Optional | 팀 상세 |
| GET | `/teams/name-availability` | Yes | 팀 이름 확인(같은 종목·지역에 같은 이름이 있는지) |
| POST | `/teams` | Yes | 팀 생성 |
| PATCH | `/teams/:teamId` | Yes(manager+) | 팀 수정 |
| GET | `/teams/:teamId/join-eligibility` | Yes | 가입 신청 가능 여부 |
| GET | `/teams/:teamId/members` | Optional | 멤버 목록(공개 설정 또는 active member) |
| POST | `/teams/:teamId/leave` | Yes | 자진 탈퇴 |
| POST | `/teams/:teamId/join-applications` | Yes(비멤버) | 가입 신청 |
| GET | `/teams/:teamId/join-applications` | Yes(owner/manager) | 가입 신청 목록 |
| GET | `/me/join-applications` | Yes | 내가 보낸 가입 신청 목록 |
| GET | `/me/teams` | Yes | 내가 속한 팀(멤버십 포함) |
| PATCH | `/team-memberships/:membershipId/role` | Yes(owner/manager) | 역할 변경·소유권 위임 |
| PATCH | `/team-memberships/:membershipId/jersey` | Yes(본인) | 등번호 변경(`jerseyNumber: number \| null`, 생략은 400) |
| POST | `/team-memberships/:membershipId/remove` | Yes(owner/manager) | 멤버 제거 |
| POST | `/team-join-applications/:applicationId/withdraw` | Yes(신청자) | 가입 신청 철회 |
| POST | `/team-join-applications/:applicationId/approve` | Yes(owner/manager) | 가입 신청 승인 |
| POST | `/team-join-applications/:applicationId/reject` | Yes(owner/manager) | 가입 신청 거절 |
| POST | `/teams/:teamId/invitations` | Yes(manager+) | 초대 발송 (body `{ invitedEmail, message? }`) |
| POST | `/teams/:teamId/invitations/batch` | Yes(manager+) | 여러 명 초대 (body `{ recipients: string[1..20], message? }`, 항목별 결과) |
| GET | `/teams/:teamId/invitations` | Yes(manager+) | 보낸 초대 목록 (pending) |
| POST | `/teams/:teamId/invitations/:invitationId/cancel` | Yes(manager+) | 초대 취소 |
| GET | `/me/invitations` | Yes | 받은 초대 목록 (pending) |
| POST | `/team-invitations/:invitationId/accept` | Yes(피초대자 본인) | 초대 수락 |
| POST | `/team-invitations/:invitationId/decline` | Yes(피초대자 본인) | 초대 거절 |
| GET | `/teams/:teamId/invite-link` | Yes(manager+) | 지금 초대 링크(`status: active \| expired \| none`) |
| POST | `/teams/:teamId/invite-link` | Yes(manager+) | 초대 링크 만들기 — 살아 있으면 그대로(`created: false`) |
| POST | `/teams/:teamId/invite-link/reissue` | Yes(manager+) | 초대 링크 재발급 — 이전 링크 무효 |
| GET | `/team-invite-links/:token` | Optional | 링크 미리보기(팀 이름·종목·지역·로고 + 로그인 시 내 가입 상태) |
| POST | `/team-invite-links/:token/join-applications` | Yes | 링크로 가입 신청(승인 대기로 접수) |
| GET | `/teams/:teamId/dissolution-preview` | Yes(owner) | 해체 사전 점검 — 막는 조건·함께 정리될 것 |
| POST | `/teams/:teamId/dissolve` | Yes(owner) | 팀 해체(보관) — body `{ confirmTeamName }` |
| POST | `/teams/:teamId/restore` | Yes(owner) | 해체 30일 안 복구 |
| GET | `/me/dissolved-teams` | Yes | 내가 팀장인 해체한 팀 목록 |
| GET | `/teams/:teamId/competition-entries` | Yes(active member) | 이 팀의 대회·리그 신청과 참가 명단 수정 가능 여부. 취소된 신청과 취소된 대회·리그는 빼고, 끝난 것(종료, 또는 마지막 날 `scheduledEndAt ?? scheduledAt` 이 오늘(KST) 이전 — 마지막 날 당일은 남는다)은 남겨 맨 아래에 둔다. 순서는 공개 대회 목록과 같은 묶음 순서(진행 중 → 모집 중 → 준비 중 → 모집 마감 → 종료) |
| GET | `/teams/recruiting` | Optional | 팀원 모집 중인 팀 목록(필터·정렬) |
| GET | `/teams/:teamId/recruitment` | Yes(owner/manager) | 모집 설정 시트 값(꺼져 있어도 지난 포지션·문구) |
| POST | `/teams/:teamId/recruitment` | Yes(owner/manager) | 모집 시작 — body `{ positions, ageGroups?, gender?, message, startDate, endDate }` |
| PATCH | `/teams/:teamId/recruitment` | Yes(owner/manager) | 모집 중·예정인 모집의 포지션·나이대·한 줄 소개·기간 저장(시작한 모집은 마감일만) |
| POST | `/teams/:teamId/recruitment/close` | Yes(owner/manager) | 모집 끝내기(이미 끝났으면 그대로) |

`teams.controller.ts`에는 `/teams/:teamId/hub`, `DELETE /teams/:teamId`, `POST/PATCH/DELETE
/teams/:teamId/members(/:userId)`, `/teams/:teamId/apply`, `GET /teams/me` 라우트가 없다 —
가입·멤버십·탈퇴는 각각 `join-applications`, `team-memberships`, `team-join-applications`,
`/leave` 라는 flat 리소스 경로를 쓴다. 팀은 물리 삭제하지 않는다 — 해체는 `status=archived` +
`deletedAt`(해체 시각) 세팅이다(아래 "팀 해체(보관)·복구").

## Member Response Contract

`GET /teams/:teamId/members`는 팀의 멤버-목록 공개 정책에 따라 보이는 모든 디렉터리 행을 반환한다.
디렉터리 열람 권한과 개별 PII 열람 권한은 별개 결정이다. 공개 정책은 `status=active`(기본값)에만
적용된다 — `status=left|removed`(떠난·내보낸 멤버)는 active owner/manager만 볼 수 있고, 그 외에는
403 `TEAM_MEMBER_HISTORY_FORBIDDEN`이다.

각 멤버 항목은 `displayName`(닉네임/멤버 라벨로 폴백), 그리고 다음 비공개 필드를 포함한다
(값은 nullable): `realName`, `phone`, `birthDate`, `gender`(`male | female`로 정규화).

| Viewer | `realName`, `phone`, `birthDate`, `gender` |
|---|---|
| 비로그인 또는 비멤버 | 모든 행에서 `null`(`membersVisibilityEnabled=true`로 디렉터리 자체는 보여도 PII는 안 보임) |
| 일반 active 멤버 | 본인 `userId` 행에서만 값이 보이고 다른 멤버 행은 `null` |
| active owner/manager | 로스터 관리 응답으로 `status=active`인 멤버 행에서 값이 보임(source가 비어 있으면 여전히 `null`) |

네 필드는 대상 행의 `status`가 `active`일 때만 채워진다. `status=left|removed`로 조회한 행은 owner/manager에게도
항상 `null`이고, `displayName`·`role`·`status`·`joinedAt` 같은 디렉터리/표시용 필드만 남는다.

`displayName`, `profileImageUrl`, role, status, 가입 메타데이터는 디렉터리/표시용 필드이며 이
매트릭스가 적용되는 비공개 로스터 데이터가 아니다. 대회 로스터 등록 화면은 `realName`,
`birthDate`, `phone` 중 하나라도 없으면 해당 팀원을 목록에는 유지하되 선택 불가로 표시한다.

응답의 `summary.ownerCount`는 요청한 `role`, `status`, `cursor`, `limit`과 무관하게 팀 전체의
`role=owner`, `status=active` 멤버십을 별도 count한 값이다. `summary.managerCount`,
`summary.memberCount`도 팀 aggregate이며 현재 page의 `items.length` 집계가 아니다.

## GET /teams (TeamsQueryDto)

Query:

| 필드 | 타입 | 필수 | 비고 |
|---|---|---|---|
| `sportId` | uuid | No | `v1_master_sports.id` |
| `regionId` | string(≤100) | No | team region filter; city-level(`서울 전체`) 또는 district-level |
| `query` | string(≤50) | No | team name/introduction 검색 |
| `genderRule` | string | No | `성별 무관`, `남`, `여`, `무관` |
| `levelCodes` | comma string(≤100) | No | `beginner,novice,intermediate,advanced` 중 다중 선택 |
| `joinPolicy` | string | No | `approval_required`, `closed` |
| `sort` | latest/member_count/activity | No | 기본 latest(최근 등록순). `member_count`는 멤버 많은순, `activity`는 팀 매치를 호스트로 올린 횟수(취소·삭제된 매치 제외, 상대 팀/리그/대회 경기 제외) 많은순이다. 같은 값이면 최근 등록순으로 이어지고 마지막 기준은 언제나 `id` 내림차순이라 생성 시각이 같은 팀이 커서 경계에서 겹치거나 빠지지 않는다(MD-QA #176). 이전에 허용하던 `recommended`·`trust`는 서버에 분기가 없어 등록순과 같은 결과였으므로 허용값에서 빠졌고, 보내면 400이다 |
| `preferRegionId` | string(≤100) | No | `sort=activity`에서만 쓴다(다른 정렬은 무시). 이 지역(시/도를 주면 하위 구/군 팀 포함)의 팀을 **걸러 내지 않고** 앞 무리로 올리고, 두 무리(내 지역 / 그 밖) 안에서 각각 활동순으로 잇는다. 어느 팀과도 맞지 않거나 빈 값이면 지역 없이 보낸 것과 같다. 서버는 로그인 사용자의 활동 지역을 읽지 않는다 — 호출한 쪽이 값을 명시해야 같은 주소가 같은 결과를 내고 응답 캐시가 사용자 사이에 섞이지 않는다. 더 보기 커서는 같은 `preferRegionId`로 이어 읽어야 순서가 맞는다 |
| `view` | card/compact | No | — |
| `cursor` | string | No | cursor |
| `limit` | 1~50 | No | 기본 20 |

CAUTION:

- 응답 `pageInfo`는 `nextCursor`, `hasNext`를 항상 포함하고, `includeFacets=true` 를 보낸 커서 없는 **첫 페이지에만** `totalCount` 와 최상위 `facets.sports`(`{ sportId, count }[]`)를 싣는다. `totalCount` 는 cursor/limit을 제외하고 현재 검색·종목·지역·성별·레벨·가입정책 필터를 모두 적용한 전체 팀 수다. `facets.sports` 는 종목 필터만 뺀 나머지 필터로 센 종목별 건수라 종목을 골라도 다른 종목 칩 건수가 남는다(0건 종목 생략, 건수 내림차순). 예전 `pageInfo.total`(매 페이지 항상 반환)은 `totalCount` 로 이름을 바꾸고 옵트인으로 바뀌었다 — 요청하지 않으면 집계 쿼리를 돌리지 않는다. 팀 목록에는 오늘·모집 중 개념이 없어 종목 건수만 준다.
- Level response fields: `levelLabel`, `minLevel`, `maxLevel`
- Team list/detail/my-teams region fields include `region.parentName` when the selected region has a parent; `regionName` is the display label (`parentName + name` for district regions, `{city} 전체` for city-level regions).
- Team list, detail, `/me/teams` responses include `activityDays`, `activityFrequency`,
  `activityTimeSlots`, `activityTypes`, `activityMemo`, `activitySummary`, `memberGoalCount`. 상세(`GET /teams/:teamId`)의 `profile`에는 `membershipFee`도 있다.
  `activityAreaText`는 기존 `activity_note` 컬럼을 쓰는 호환/폴백 필드로 남아 있다.
- `/me/teams` 항목은 `genderRule`(저장된 팀 성별 원문, 정하지 않았으면 `null`)을 내려준다. 대회·리그 신청 화면이 성별 때문에 막히는 팀을 건너뛰고 처음 골라 둘 팀을 정하는 데 쓴다. 신청 자격 판정 자체는 서버(`findTeamGenderBlocker`)가 한다.
- 목록 항목은 `recentMatchCount`(number, 0 이상)를 내려준다 — **최근 3개월**(UTC 기준 현재에서 3개월 전부터) 팀 전적에 잡힌 공개·공식 경기 수다. 팀 상세의 전적 요약과 같은 기준(그 게임의 현재 공식 리비전, 숨김·결과 비공개 경기와 비공개·삭제·보류된 대회·리그 제외)을 `games/public-records/team-record-public-sql.ts` 한 곳에서 쓰고, 한 페이지 팀들을 쿼리 1번으로 센다. 경기가 없으면 `0`이다. 상세(`GET /teams/:teamId`)도 같은 함수·같은 기준으로 그 팀 하나를 세어 최상위 `recentMatchCount`로 내려준다(팀 상세 상단 숫자 칸). `/me/teams` 응답에는 없다.
- 목록 항목은 `updatedAt`(ISO 8601 UTC)을 내려준다 — 팀 행의 마지막 갱신 시각이다. 팀 수정(`PATCH /teams/:teamId`)이 이 행을 함께 갱신하고 수정 폼의 낙관적 락 버전과 같은 값이다. 웹 사이트맵의 팀 `lastmod` 로 쓴다.
- 상세(`GET /teams/:teamId`)는 팀을 만든 시각 `createdAt`(ISO 8601 UTC)을 내려준다. 화면은 만든 지 3개월(달력 기준)이 안 된 팀에 '신생팀' 배지를 단다.
- 상세의 `sport`는 `{ sportId, name, code }`다. `code`(`soccer`·`futsal` 등 `v1_sports.code`)로 화면이 상단 배너의 종목 색을 고른다(커버 사진이 있으면 사진이 대신한다).
- 목록 항목은 `owner`(팀장 이름·사진)를 내려주고 매니저 이름은 내려주지 않는다 — 목록 카드가 팀장·매니저 줄을 쓰지 않는다(Task 180 G12·H2, 예전 `manager` 필드 제거).

## POST /teams (MutateTeamDto / CreateTeamDto)

주요 필드:

| 필드 | 타입 | 필수 |
|---|---|---|
| `name` | string(max 50) | Yes |
| `sportId` | uuid | Yes |
| `regionId` | string | No |
| `joinPolicy` | `"approval_required" \| "closed"` | Yes |
| `introduction` | string | No |
| `logoUrl` | string | No |
| `coverImageUrl` | string | No |
| `activityAreaText` | string | No |
| `activityDays` | string[] — `mon..sun` | No |
| `activityFrequency` | `weekly_1\|weekly_2\|weekly_3\|weekly_4_plus\|biweekly_1\|irregular` | No |
| `activityTimeSlots` | string[] — `morning\|lunch\|afternoon\|evening\|late_night` | No |
| `activityTypes` | string[] — `regular_meetup\|friendly_match\|team_match\|tournament_prep\|training\|free_participation\|beginner_friendly\|competitive` | No |
| `activityMemo` | string | No |
| `skillLevelText` | string | No |
| `minLevelCode` / `maxLevelCode` | level code | No |
| `genderRule` | string | No |
| `memberGoalCount` | number | No |
| `membershipFee` | number(0~10,000,000) \| null | No |
| `placeName` | string(≤100) \| null | No |
| `placeAddress` | string(≤200) \| null | No |
| `placeLatitude` / `placeLongitude` | number \| null | No |
| `placeProvider` / `placeProviderId` | string \| null | No |

- Activity profile fields are structured on `v1_team_profiles`: `activity_days`, `activity_frequency`, `activity_time_slots`, `activity_types`, and `member_goal_count`.
- `memberGoalCount`는 팀 정원이다. `memberCount >= memberGoalCount`면 가입 신청, 가입 승인, 팀 초대, 초대 수락이 모두 `TEAM_FULL`로 실패한다. 정원은 현재 `memberCount`보다 낮게 수정할 수 없다.
- `membershipFee`는 월 회비(원)로 표시용 정보다 — 가입 신청·승인 규칙에는 영향이 없다. `0`은 회비 없음, `null`은 정하지 않음이다. 수정(`PATCH`)에서 필드를 생략하면 저장된 값을 그대로 둔다(`null`을 보내야 지워진다).
- `place*` 칸은 홈구장(팀당 1곳)이다. 생성 때 안 보내면 미정이다. 수정(`PATCH`)에서 장소 칸을 모두 생략하면 그대로 두고, `placeName`을 보내면 여섯 칸 전체를 바꾸며, `placeName: null`이면 미정이 된다.
- `placeLatitude`·`placeLongitude`·`placeProvider`·`placeProviderId`는 넷 다 보내거나 넷 다 비운다(일부만 오면 `400 PLACE_SNAPSHOT_INCOMPLETE`). `placeName` 없이 다른 장소 칸만 보내면 `400 PLACE_NAME_REQUIRED`다.
- 상세(`GET /teams/:teamId`)는 `profile.homePlace`로 `{ name, address, latitude, longitude, provider, providerPlaceId }`를 내려주고, 미정이면 `null`이다.
- 새 팀은 기본 `membersVisibilityEnabled=true` / `members_visible=true`다.
- `members_visible=false`인 팀은 선수 기록 `GET /teams/:id/player-records`(명예의 전당·전체 순위)도 활동 멤버에게만 준다 — 그 밖에는 `403 TEAM_MEMBERS_HIDDEN`(2026-12-26, `public-records.md`). 팀 전적 `GET /teams/:id/records`는 이 설정을 따르지 않는다.
- **기록 공개(`recordsVisibilityEnabled`, 2026-12-18)**: `v1_teams.records_visible`(기본 `true`, NOT NULL)이고 `GET /teams/:id`·`PATCH /teams/:id` 응답에 `recordsVisibilityEnabled`로 내려간다. `PATCH`는 `recordsVisibilityEnabled?: boolean`을 받으며(owner·manager), 생략하면 지금 값을 그대로 둔다. 값이 바뀌면 `v1_status_change_logs`에 `records_visible`↔`records_hidden`(reason `records_visibility_changed_by_<role>`)을 남긴다. `false`면 `GET /teams/:id/records`가 그 팀 활동 멤버(owner·manager·member)가 아닌 요청에 `403 TEAM_RECORDS_HIDDEN`을 돌려준다. 선수 기록 `GET /teams/:id/player-records`도 같은 규칙이다(2026-12-19부터 — 켜져 있으면 비회원·비로그인도 본다). 팀 상세의 "최근 3개월 N경기" 숫자와 대회·리그 화면의 경기 정보는 이 설정과 무관하게 그대로 보인다. 선수 본인이 공개 동의한 개인 기록(`GET /users/:id/records`)은 **2026-12-21부터** 이 설정을 따른다 — `false`인 팀의 경기는 다른 사람(그 팀 활동 멤버 제외)에게 빠지고 본인에게만 보인다(`public-records.md`의 「개인 기록의 팀 필터」). 팀 정보 고치기 화면의 설명 문구도 이 범위(개인 기록 포함)에 맞춰져 있다.
- `regionId`는 active city-level·district-level `v1_regions` 행을 받는다. city-level 행은 팀 UI에서 `{city} 전체`로 표시된다.
- Level codes는 `beginner`, `novice`, `intermediate`, `advanced`만 허용한다. `minLevelCode === maxLevelCode`는 단일 레벨 조건으로 유효하다. `minLevelCode`가 `maxLevelCode`보다 높은 단계면 `400 VALIDATION_FAILED`.
- `skillLevelText`는 표시/레거시 설명용이고, 필터와 `levelLabel`은 `minSportLevelId`, `maxSportLevelId` FK를 기준으로 계산한다.
- 생성 시 트랜잭션으로 owner 멤버십(`role=owner`, `status=active`)이 자동 생성된다.
- 팀 생성은 프로필 `realName`, `phone`, `gender`가 있어야 하며 없으면 `422 PROFILE_COMPLETION_REQUIRED`다. 신청/관리 엔드포인트는 이 검사에서 제외된다.
- **팀 이름 중복 금지**(Task 180 H2): 같은 `sportId`·같은 `regionId` 안에서 같은 이름을 차지한 팀이 있으면 `409 TEAM_NAME_TAKEN`(message `같은 종목·지역에 같은 이름의 팀이 있어요. 다른 이름을 써 주세요.`). 같은 이름 판정은 NFKC 정규화(전각·반각, 조합형·완성형 한글) → 연속 공백을 한 칸으로 → 앞뒤 공백 제거 → 소문자로 비교한다(`team-name.ts` `normalizeTeamName`, advisory lock 키도 같은 값). 이름을 차지하는 팀은 활동 중인 팀과, **팀장이 해체해 아직 직접 복구할 수 있는 팀**(`canRestore` 와 같은 판정 — 팀장 해체이고 해체 후 30일 경계 포함, 아래 "팀 해체(보관)·복구")이다. 복구 기간이 지났거나 운영팀이 보관한 팀의 이름은 풀린다. 규칙 전부터 있던 중복은 그대로 둔다. DB 유니크 제약은 없고 서비스가 이름 단위 advisory lock 안에서 검사한다(만들기·수정·셀프 복구·운영팀 보관 해제가 같은 잠금으로 줄 선다).

## GET /teams/name-availability (TeamNameAvailabilityQueryDto)

- 인증 필요. 쿼리 `name`(max 50, 빈 값 불가) · `sportId`(uuid) · `regionId` · `excludeTeamId?`(수정 중인 팀 자신을 빼고 센다).
- 응답 `{ available: boolean }` — 겹치는 팀이 어디인지는 주지 않는다. 판정 규칙은 위 생성·수정의 `TEAM_NAME_TAKEN` 과 같다: `excludeTeamId` 팀의 이름·종목·지역이 쿼리와 같으면(수정 저장이 이름 검사를 건너뛰는 경우) 규칙 전부터 있던 중복이어도 `available: true`. 웹은 "처음 그대로인지"를 따로 판정하지 않고 이 답만 쓴다.
- 라우트는 `GET /teams/:teamId` 보다 먼저 등록돼 있어야 한다(아니면 `name-availability` 가 팀 id 로 잡힌다).

## GET /teams/:teamId — 컨택 관련 필드

- `contactPolicy`(`open|recruiting_only|closed`)는 그 팀의 owner/manager에게만 내려간다.
- `canSendContact`(boolean)는 **로그인한 비멤버이고 다른 팀의 owner/manager인 viewer**에게만 내려가며, 그 외(비로그인·이 팀 멤버·보낼 팀 없음)에는 생략된다. 내 owner/manager 팀 중 하나라도 이 팀에 컨택을 보낼 수 있으면 `true`, 전부 막혔으면 `false`다.
- `false`는 차단(양방향) / `closed` / `recruiting_only`인데 모집 중 아님 세 사유를 **하나로 합친 값**이라 컨택 거절(`TEAM_CONTACT_NOT_ACCEPTING`) 뒤에 알 수 있는 정보와 같다 — 발신자가 "차단당했다"를 역추론하지 못하는 성질(§8(b))을 그대로 유지한다. 화면은 이 값으로 "컨택 보내기"를 비활성화하고 "이 팀은 지금 컨택을 받지 않고 있어요"를 보여주며, 서버는 여전히 컨택 생성 시점에 같은 검사를 한다.

### 해체된 팀(`status=archived`)

- 404 대신 읽기 전용 상세를 준다(지난 경기의 팀 링크가 끊기지 않게). 운영이 멈춘 `suspended` 팀은 여전히 404다.
- `viewer` 는 역할과 무관하게 `{ role: 'none', membershipId: null, joinState: 'none', canRequestJoin: false,
  disabledReason: 'TEAM_DISSOLVED', manageRoute: null }` — 수정·멤버 관리·컨택 화면이 전부 닫힌다.
  `canViewMembers=false`, `membersPreview=[]`, `contactPolicy`·`canSendContact` 생략.
- `dissolution: { dissolvedAt, archivedBy, restoreDeadlineAt, canRestore }` — 활동 중인 팀은 `null`.
  `archivedBy` 는 `owner`(팀장 해체) | `admin`(운영팀 보관)이고 팀장에게만 채워진다(그 외 viewer 는 `null`).
  `canRestore` 는 팀장이 해체한 팀의 팀장이고 해체 후 30일(경계 포함) 안일 때만 `true`, `restoreDeadlineAt` 은
  운영팀 보관이면 `null`. `deletedAt` 없이 보관된 옛 팀은 `dissolvedAt=null`, `canRestore=false`.
- `GET /teams/:teamId/records`·`/reviews` 는 상태 필터가 없어 해체 뒤에도 그대로 열린다. 목록·`/me/teams`·
  멤버·가입 신청·일정·채팅·컨택은 `status=active` 만 통과시키므로 보관 팀은 빠진다.

## 팀 해체(보관)·복구 (Task 180 H3)

- **권한**: 세 엔드포인트 모두 그 팀의 active owner 본인만. manager·member·비팀원은 `403 PERMISSION_DENIED`,
  팀이 없으면 `404 NOT_FOUND`.
- **`GET /teams/:teamId/dissolution-preview`** → `{ teamId, teamName, canDissolve, blockers, cleanup, restoreWindowDays: 30 }`
  - `blockers[]`: `{ kind, items[] }`, `kind` = `live_game`(LIVE·PAUSED 경기) | `matched_team_match`(상대가 정해진
    친선 팀매치, 시작 전·결과 전 모두) | `league_entry` | `tournament_entry`(끝나지 않은 대회·리그에 `draft`·`cancelled`
    가 아닌 참가 신청). 항목은 `{ id, title, opponentName, startAt, placeName, registrationStatus, route }` —
    `route` 는 정리하러 갈 화면(`/team-matches/:id`, `/tournaments/:id/matches/:id`, `/tournaments/:id/my`), 갈 곳이 없으면 `null`.
  - `cleanup`: `{ recruitingTeamMatchCount, outgoingApplicationCount, joinApplicationCount, invitationCount,
    upcomingSchedules[{ scheduleId, title, startAt }], notifyMemberCount }` — 해체가 실제로 정리하는 범위와 같다.
  - 이미 해체된 팀 `409 TEAM_ALREADY_DISSOLVED`, 운영 중지 팀 `409 TEAM_NOT_ACTIVE`.
- **`POST /teams/:teamId/dissolve`** body `{ confirmTeamName: string }`(1~50자) — 팀 이름과 앞뒤 공백을 빼고 같아야 한다
  (`400 TEAM_NAME_MISMATCH`). 막는 조건은 팀 행 잠금 뒤 다시 보고, 남아 있으면 `409 TEAM_DISSOLVE_BLOCKED`
  (`details.blockers` = 미리보기와 같은 형태). 한 트랜잭션에서:
  - 앞으로 있을 모집 중·모집 마감 친선 팀매치(이 팀이 호스트, 리그·대회 대진·플랫폼 모집 제외) → `cancelled`,
    대기 신청 `rejected`, 연결된 팀 일정 취소
  - 이 팀이 다른 팀매치에 보낸 대기 신청 → `withdrawn`
  - 대기 중 가입 신청 → `expired`, 보낸 초대 → `cancelled`
  - 시작 전 `SCHEDULED` 팀 일정 → `CANCELLED`(사유 "팀이 해체되어 취소됐어요.", 열린 용병 모집 닫힘). 지난 일정은 그대로.
  - 팀 채팅방 `archived`, 팀 `status=archived`·`deletedAt=now`, status log `team_dissolved_by_owner`
  - 멤버십은 바꾸지 않는다(복구하면 같은 팀원). 경기 결과·전적·개인 기록·후기는 건드리지 않는다.
  - 응답 `{ teamId, status: 'archived', dissolvedAt, archivedBy: 'owner', restoreDeadlineAt, canRestore, cancelledTeamMatchCount,
    cancelledScheduleCount, notifiedMemberCount, detailRoute }`
  - 알림(모두 fire-and-forget): 팀원(해체한 본인 제외)·대기 중이던 가입 신청자에게 `team_dissolved`, 자동 취소된
    팀매치에 신청했던 팀의 owner/manager 에게 `team_match_cancelled`, 철회된 신청의 호스트 팀 owner/manager 에게
    `team_match_application_withdrawn`, 초대받은 사람의 초대 알림은 "팀 초대가 취소됐어요"로 바뀐다.
- **`POST /teams/:teamId/restore`** — 팀장이 해체한 팀을 `deletedAt` 로부터 30일(경계 포함) 안에만
  `status=active`·`deletedAt=null` 로 되돌리고 팀 채팅방만 다시 연다. 취소된 경기·일정·신청은 되살리지 않는다.
  - 팀장 해체인지는 그 팀의 마지막 `toStatus=archived` status log 의 `actorType` 으로 가른다(`user` = 팀장 해체,
    어드민 "팀 상태 변경"은 `admin`). 운영팀이 보관한 팀은 기간 안이어도 `403 TEAM_RESTORE_ADMIN_ONLY`
    ("운영팀이 보관한 팀은 직접 복구할 수 없어요. 운영팀에 문의해 주세요.") — 기간 판정보다 먼저 본다.
  - 기간이 지나면 `409 TEAM_RESTORE_WINDOW_EXPIRED`(운영팀이 어드민 "팀 상태 변경"으로 복구), 해체된 팀이 아니면
    `409 TEAM_NOT_DISSOLVED`. 두 판정 모두 팀 행 잠금 뒤 다시 본다.
  - 복구 기간 동안 이름은 예약돼 있지만, 같은 종목·지역에 같은 이름을 차지한 팀이 있으면(규칙 전부터 있던 중복,
    기간 경계 경합) `409 TEAM_RESTORE_NAME_TAKEN`("같은 종목·지역에 같은 이름의 팀이 있어 복구할 수 없어요.")이고
    아무것도 되돌리지 않는다. 이름 잠금 뒤에 기간·이름을 함께 본다. 어드민 "팀 상태 변경"으로 보관을 풀 때도 같은
    검사(`team-dissolution-tx.ts` `restoreTeamInTx`)를 지난다.
- **`GET /me/dissolved-teams`** → `{ items[{ teamId, name, logoUrl, sportName, memberCount, dissolvedAt,
  archivedBy, restoreDeadlineAt, canRestore, detailRoute }], restoreWindowDays }` — 내가 active owner 인 보관 팀,
  최근 해체 순. 기간이 지났거나 운영팀이 보관한(`archivedBy=admin`) 팀도 `canRestore=false` 로 들어온다.
- 어드민 `POST /admin/teams/:teamId/status` 의 `archived` 도 같은 막는 조건(`409 TEAM_DISSOLVE_BLOCKED` +
  `details.blockers`)·정리·알림을 지난다(팀장 본인도 알림 수신). 이렇게 보관한 팀은 팀장이 직접 복구할 수 없다.
  `archived` 에서 다른 상태로 바꾸면 기간 제한 없이 `deletedAt` 을 지우고 채팅방을 다시 연다. 같은 이름의 팀이 있으면
  셀프 복구와 같은 `409 TEAM_RESTORE_NAME_TAKEN` 이다(운영팀 보관은 이름을 바로 풀어 그 사이 생길 수 있다).
  그때 운영팀은 어드민 `POST /admin/teams/:teamId/name` 으로 **보관 팀의 이름을 바꾼 뒤** 보관을 푼다(2026-10-01 결정 —
  보관 팀만, 새 이름도 같은 이름 규칙). 이름 변경은 상태 기록을 남기지 않아 보관 주체가 그대로라, 팀장이 해체한 팀이면
  이름을 바꾼 뒤 팀장이 기간 안에 다시 직접 복구할 수 있다.
- 해체된 팀의 팀장은 회원 탈퇴 차단(`WITHDRAWAL_BLOCKED_TEAM_AUTHORITY`)에서 풀린다 — 그 판정이 `status=active` 팀만 본다.

## 팀원 모집 (2026-12-07, 2026-12-19 기간·나이대 개편)

팀장·매니저가 켜는 모집이다(`가입 가능`과 다르다). 팀당 한 행(`v1_team_recruitments`)이고 끄거나 끝나도 지우지 않는다.

- **모집 중** = 끄지 않았고(`closedAt` 없음) 시작일(`startedAt`)이 됐고 기간(`endsAt`)이 남았고 팀이 가입을 받는 상태(활성·`joinPolicy≠closed`·정원 여유).
  팀 상태는 읽을 때 판정한다 — 정원이 차거나 가입을 닫으면 그 즉시 목록·상세에서 빠진다.
- **모집 예정** = 시작일이 아직 오지 않은 모집. 방문자 목록·상세에는 없고 설정 시트만 `status=scheduled` 로 본다. 그날 KST 자정에 저절로 모집 중이 된다.
- **포지션**: 그 종목 대회 프리셋 코드(`GET /master/sports` 의 `positionOptions`). 빈 배열 = 포지션 무관이고, 모든 자리를 고르면
  빈 배열로 저장한다. 포지션이 없는 종목(러닝·수영)은 빈 배열만 받는다. 없는 코드는 `400 VALIDATION_FAILED`(`details.field=positions`).
- **나이대**(`ageGroups`): `teens`·`20s`·`30s`·`40s`·`50_plus` 중 여러 개. 빈 배열 = 나이 무관이고 모두 고르면 빈 배열로 저장한다.
  안 보내면 시작은 무관, 저장은 그대로다. 없는 코드는 `400 VALIDATION_FAILED`(`details.field=ageGroups`).
- **성별**(`gender`): `any`·`male`·`female`. `any` = 성별 무관이고 `null` 로 저장한다. 안 보내면 시작은 무관, 저장은 그대로다.
  응답에는 `"male" | "female" | null` 로 나온다. 팀 정보의 성별 조건(`genderRule`)과는 별개다.
- **한 줄 소개**: 필수(2026-12-19부터 시작·저장할 때), 앞뒤 공백을 걷고 40자(이모지 한 글자)·한 줄까지. 비면 `400 VALIDATION_FAILED`(`details.field=message`).
  예전에 비워 둔 모집은 `null` 일 수 있다.
- **기간**: `startDate`·`endDate` 는 KST 날짜(`YYYY-MM-DD`). 시작일은 오늘부터, 마감일은 시작일부터, 둘을 포함해 30일까지.
  `startedAt` = 시작일 KST 자정(오늘 시작하면 실제로 켠 시각), `endsAt` = 마감일 다음 날 KST 자정으로 저장한다.
  어기면 `400 VALIDATION_FAILED`(`details.field=period`).
  이미 시작한 모집은 시작일을 바꿀 수 없고 마감일만 바꾼다. 이때 30일은 **오늘부터** 센다 — 마감일을 계속 늘려 모집을 이어 갈 수 있다
  (예전 '30일 연장'을 대신한다 — `POST …/extend` 는 없앴다).
  끝나기 3일 전에 팀장·매니저에게 `team_recruitment_ending` 을 한 번 보낸다 — 마감일을 바꾸면 다시, 기간이 3일 이하면 보내지 않는다.
- **시작일**(`startedAt`)은 목록 '최근 시작' 정렬 기준이고, 다시 시작할 때마다 새로 고른 날이다. 팀 응답의 `applicantCount`("N명 지원")는 이 시각 뒤의 가입 신청만 센다.
- **켤 수 없음**: 정원 마감 `409 TEAM_FULL`, 가입 닫힘 `409 JOIN_CLOSED`, 보관된 팀 `409 TEAM_NOT_ACTIVE`. 이미 켜져 있으면
  `409 RECRUITMENT_ALREADY_OPEN`(예정 포함), 모집 중·예정이 아닌데 저장하면 `409 RECRUITMENT_NOT_OPEN`. 팀장·매니저가 아니면 `403 PERMISSION_DENIED`.
- **자동 종료**: 워커 스캔(10분)이 기간 만료·정원 마감·가입 닫힘·해체를 닫고(`closedReason` = `expired`·`team_full`·`join_closed`·`team_archived`)
  해체를 뺀 나머지는 팀장·매니저에게 `team_recruitment_closed` 로 알린다. 24시간보다 오래 지난 만료는 조용히 닫는다.
  `PATCH /teams/:teamId` 로 종목을 바꾸면 그 자리에서 `sport_changed` 로 닫는다. 직접 끄면 `manual`.
- 켜기·끄기는 `v1_status_change_logs`(`targetType=team_recruitment`)에 남는다.

### 응답 — 팀 목록·상세의 `recruitment`

`GET /teams` 항목과 `GET /teams/:teamId` 에 `recruitment` 가 붙는다. 모집 중이 아니면 `null`.

```json
{ "positions": ["ALA", "PIVO"], "ageGroups": ["20s", "30s"], "gender": null, "message": "주말 아침 풋살", "startedAt": "ISO", "endsAt": "ISO" }
```

`GET /teams/:teamId` 의 `recruitment` 에는 `applicantCount`(이번 모집을 시작한 뒤 들어온 가입 신청 중 대기·승인된 수)가 더 붙는다. 팀 상세의 "팀원 모집 중 · 골키퍼 · N명 지원" 띠가 읽는 숫자이고, 신청자는 드러나지 않는다. 목록 항목에는 없다.

### GET /teams/recruiting (RecruitingTeamsQueryDto)

| Query | 설명 |
|---|---|
| `sportId`, `regionId`, `query`, `genderRule`, `levelCodes` | 팀 목록과 같다(시/도면 하위 구/군 포함) |
| `positions` | 쉼표로 여러 개. 그 포지션을 구하는 팀 + 포지션 무관 팀 |
| `deadline=within_7_days` | 7일 안에 끝나는 모집만 |
| `sort` | `my_position`(기본: 추천 → 내 지역 → 나머지. 각 묶음 안은 활동 많은 순(취소·삭제를 뺀 호스트 팀 매치 수), 같으면 최근 시작) · `ending_soon` · `recent` |
| `preferPositions` | 내 주 포지션 코드(쉼표로 종목별 여러 개) — 서버가 사용자 설정을 읽지 않고 호출한 쪽이 넣는다 |
| `preferSportIds` | 내 종목 id(쉼표로 여러 개). 같은 종목의 포지션 무관 팀을 추천하고, 콕 집은 포지션도 같은 종목일 때만 맞는다 |
| `preferAgeGroup` | 내 나이대(`teens`·`20s`·`30s`·`40s`·`50_plus`). 팀이 나이대를 정했으면 그 안일 때만 추천 |
| `preferGender` | 내 성별(`male`·`female`). 모집이 성별을 정했으면 같을 때만 추천 |
| `preferRegionId` | 내 활동 지역(시/도). 보내면 그 시/도(하위 구/군 포함) 팀만 추천이고, `my_position` 에서 추천 다음 순서 |
| `cursor`, `limit`(1~50, 기본 20) | 커서는 팀 id |

항목은 `GET /teams` 항목과 같은 모양이고 `recruitment.myPositionMatch`(추천인가 — 이름은 예전 그대로)가 더 붙는다.
추천 = (`preferPositions` 중 하나를 콕 집어 구하거나 `preferSportIds` 와 같은 종목의 포지션 무관 팀) 이면서 나이대·성별이 맞고, `preferRegionId` 를 보냈으면 그 시/도에 있는 팀.
`preferSportIds` 를 안 보내면 예전처럼 콕 집은 포지션만 본다.
`pageInfo` 는 `{ nextCursor, hasNext, totalCount }` — `totalCount` 는 조건에 맞는 모집 팀 수(가로 줄 머리의 N).

### GET·POST·PATCH /teams/:teamId/recruitment, POST …/close

모두 같은 모양을 돌려준다(설정 시트가 그대로 그린다).

```json
{
  "teamId": "…", "status": "open | scheduled | closed",
  "lockedReason": "TEAM_FULL | JOIN_CLOSED | TEAM_NOT_ACTIVE | null",
  "positions": ["ALA"], "ageGroups": ["20s"], "gender": null, "message": "…", "startedAt": "ISO | null", "endsAt": "ISO | null",
  "startDate": "YYYY-MM-DD | null", "endDate": "YYYY-MM-DD | null",
  "closedAt": "ISO | null", "closedReason": "manual | expired | team_full | join_closed | team_archived | sport_changed | null",
  "positionOptions": [{ "code": "ALA", "label": "아라", "goalkeeper": false }],
  "pendingJoinApplicationCount": 2
}
```

`pendingJoinApplicationCount` 는 지금 기다리는 가입 신청 수다(모집을 보고 들어왔는지는 따지지 않는다).
`startDate`·`endDate` 는 모집 중·예정일 때만 채운다 — 끝난 모집을 다시 시작할 때 시트는 기간을 비워 둔다.

## PATCH /teams/:teamId

- 권한: manager 이상
- create 필드와 동일 계약(`PartialType` 기반), 미전달 필드는 유지
- 이름·종목·지역을 바꿔 다른 팀과 겹치면 `409 TEAM_NAME_TAKEN`(자기 자신은 세지 않는다). 셋 다 그대로면 검사하지 않아 이미 있던 중복 팀도 다른 항목을 고칠 수 있다.

## 가입 신청 / 멤버십

### POST /teams/:teamId/join-applications

- 비멤버 전용, body `{ message?: string | null }`
- 실패 케이스: 팀 없음 `TEAM_NOT_FOUND`, 모집중 아님 `TEAM_NOT_RECRUITING`, active 멤버 `TEAM_ALREADY_MEMBER`, pending 멤버십 존재 `TEAM_APPLY_PENDING_EXISTS`
- `left/removed` 멤버십이 있으면 role을 `member`, status를 `pending`으로 재신청 처리

### GET /teams/:teamId/join-eligibility

- 신청 전 화면에서 신청 가능 여부/사유를 미리 확인하는 용도

### POST /team-join-applications/:applicationId/{withdraw,approve,reject}

- `withdraw`는 신청자 본인, `approve`/`reject`는 owner/manager
- 승인은 멤버십을 생성/복구하고 `memberCount`를 늘리며, 같은 트랜잭션에서 팀 채팅 참가를 시작하고
  joined 시스템 메시지를 남긴다(멤버가 먼저 채팅방을 열 필요 없음)

### PATCH /team-memberships/:membershipId/role

- body `{ role: "owner" | "manager" | "member" }`. 대상은 active 멤버십이어야 하고, 이미 같은 역할이면 변경 없이 그대로 반환한다.
- `role: "owner"` = **소유권 위임**: 현재 owner 만 호출할 수 있고 대상은 manager 여야 한다(아니면 409 `OWNER_DELEGATION_TARGET_MUST_BE_MANAGER`). 한 트랜잭션에서 현재 owner 가 manager 로 내려가고 대상이 owner 가 되며 `team.ownerUserId` 도 바뀐다. 동시 위임은 409 `CONCURRENT_UPDATE`.
- 위임이 아닌 변경은 owner 또는 manager 가 한다. manager 는 **member 대상만** 바꿀 수 있고(아니면 403), 기존 owner 의 역할은 이 API 로 바꿀 수 없다(409).
- manager 는 팀당 5명까지(`MANAGER_LIMIT_EXCEEDED`).

### POST /team-memberships/:membershipId/remove

- owner(누구나 제거 가능) 또는 manager(member만 제거 가능), body `{ reason?: string | null }`
- 물리 삭제 대신 멤버십을 `removed`로 갱신하고 `leftAt`, `removedByUserId`를 기록한다. 다른
  팀-소유 도메인(대회 로스터 스냅샷 등)에 이미 저장된 기록은 이 상태 변경으로 삭제되지 않는다.
- v1 멤버 관리 화면은 이를 파괴적 동작으로 취급한다 — 확인 모달에 정확히 `확인했습니다`를
  입력해야 최종 `내보내기` 버튼이 활성화되고 실제 remove mutation이 실행된다.

### POST /teams/:teamId/leave

- active 멤버가 자신의 멤버십을 `left`로 전환하는 self-service 경로다. manager/member는 탈퇴할 수 있다.
- owner도 다른 active owner가 한 명 이상 있으면 탈퇴할 수 있다. 팀 row lock 아래에서 현재 membership을 제외한 active owner를 다시 count하므로 공동 owner의 동시 탈퇴가 팀을 owner 0명으로 만들지 않는다.
- 마지막 active owner는 `409 LAST_OWNER_CANNOT_LEAVE`다. 먼저 다른 active manager에게 소유권을 이전하거나 공동 owner를 확보해야 한다.
- 동일 membership이 동시 요청으로 먼저 변경되면 조건부 update가 `409 CONCURRENT_UPDATE`를 반환한다.
- 성공 시 membership `status=left`, `memberCount` 감소, manager라면 `managerCount`도 감소하며 팀 채팅 참가 상태와 status log를 같은 transaction에서 정리한다.

`teams.controller.ts`에 `POST /teams/:teamId/transfer-ownership`는 없다 — 소유권 이전은 위
`PATCH /team-memberships/:membershipId/role`과 별개 경로로 존재하지 않으므로, 소유권 이전이
필요하면 이 문서를 갱신하기 전에 컨트롤러를 다시 확인한다.

## 초대

- 이메일 기반: `invitedEmail`로 V1User 조회(미존재 시 `USER_NOT_FOUND`), 이미 active 멤버면 `ALREADY_MEMBER`
- 초대 한 번 = 한 행(Task 180 W4-V8): 대기 중 초대가 있으면 그대로 두고(`alreadyInvited: true`), 없으면 **새 행**을 만든다.
  수락·거절·취소로 끝난 행은 되살리지 않아 `pastItems`(지난 초대)에 그대로 남고, 같은 사람이 여러 번 나올 수 있다. 다시 보낸
  초대의 `createdAt` 은 그 행을 보낸 시각이다. 대기 중 중복은 부분 unique `v1_team_invitations_pending_key`
  (`status = 'pending'` 인 `(team_id, invited_user_id)`)가 막고, 동시 재초대가 거기에 걸리면 `alreadyInvited: true` 로 돌려준다.
- 상태: `pending | accepted | declined | cancelled` (만료 없음)
- 수락은 피초대자 본인만(`POST /team-invitations/:invitationId/accept`) — `teamMembership` upsert(active) + `memberCount` 증가(이미 active 멤버면 미증가, 가입 승인과 동일 로직 미러링)
- 모든 mutation 멱등: `alreadyInvited` / `alreadyProcessed` / `alreadyCancelled` 플래그

### POST /teams/:teamId/invitations/batch (Task 180 G12)

- `recipients`: 1~20개. `@` 가 있으면 이메일(`normalizeEmail` 표준형), 없으면 닉네임 **정확히 일치**(부분 검색 없음 — 일반
  사용자에게 사용자 검색을 열지 않는다). 탈퇴(`deletedAt`) 계정은 찾지 않는다.
- 권한·정원은 단건 초대와 같다(팀장·매니저, 활성 팀, `TEAM_FULL` 이면 요청 전체 409). 초대 한 건의 처리(이미 멤버·대기 중
  유지·끝났으면 새 행·도착 알림)는 단건 초대와 같은 경로다.
- 응답 `{ teamId, invitedCount, results: [{ recipient, status, invitationId }] }` — `status`:
  `invited | already_invited | already_member | not_found | ambiguous(같은 닉네임이 여럿) | duplicate(같은 요청 안의 중복)`.

## 초대 링크 (Task 180 G12)

- 링크로 들어온 사람은 **가입 신청(`requested`)으로 접수**된다 — 멤버가 되지 않고, 승인은 그대로 팀장·매니저가 한다.
  신청은 `POST /teams/:teamId/join-applications` 와 같은 경로라 가입 닫힘(`JOIN_CLOSED`)·정원(`TEAM_FULL`)·
  이미 멤버(`ALREADY_MEMBER`)·대기 중(`ALREADY_REQUESTED`) 규칙이 같다.
- 링크는 **만료되지 않는다**(`expires_at` null = 만료 없음, 2026-12-21 사용자 확정). 재발급하면 이전 링크는 즉시 무효. 팀당 살아 있는 링크는 하나.
  만료를 없애기 전에 만든 옛 행은 날짜가 남아 있지만 살아 있던 링크는 마이그레이션이 모두 null 로 바꿨다 — 옛 기록의 날짜는 그 시점의 판정(`expired`·`revoked`)에만 쓴다.
- 토큰은 32자 base64url. DB 에는 sha256 해시와 salt 만 저장하고(원문 없음), 조회는 해시로 한다.
  `V1_SESSION_SECRET` 이 없으면 만들기·보여 주기가 503 `TEAM_INVITE_LINK_UNAVAILABLE`.
- 가입을 닫아 둔 팀은 링크를 만들 수 없다(409 `JOIN_CLOSED`). 팀을 해체하면 살아 있는 링크도 닫힌다.
- `GET /teams/:teamId/invite-link` 응답 `{ teamId, status, token, expiresAt, createdAt }`(`expiresAt` 은 항상 null, `status: 'expired'` 는 옛 링크가 남은 경우뿐) — 만들기·재발급은 여기에
  `created` 가 붙는다. 웹은 `${origin}/invite/${token}` 으로 링크를 만든다.
- 미리보기 응답 `{ team: { id, name, sportName, regionName, logoUrl }, expiresAt(null), viewer }` — `viewer` 는 비로그인이면
  `null`, 로그인이면 `{ joinState, eligible, reasonCode, message }`(`join-eligibility` 와 같은 값).
- 에러: 형식이 다르거나 없는 토큰 404 `TEAM_INVITE_LINK_NOT_FOUND` · 만료(옛 날짜 링크만) 410 `TEAM_INVITE_LINK_EXPIRED` ·
  재발급으로 무효 410 `TEAM_INVITE_LINK_REVOKED` · 해체된 팀 410 `TEAM_NOT_ACTIVE`.
- 레이트 리밋(프로덕션): 만들기·재발급·가입 신청 10회/분, 미리보기 30회/분, 여러 명 초대 10회/분.

## GET /teams/:teamId/competition-entries (Task 180 R-1 B)

팀 상세 "참가 중인 대회·리그" 목록. 신청 상태·신청 id 는 팀 내부 정보라 **활성 팀원만** 본다 —
팀이 없으면 404 `TEAM_NOT_FOUND`, 팀원이 아니면 403 `PERMISSION_DENIED`(비회원 화면은 공개 리그 목록
`GET /league-matches?teamId=` 를 그대로 쓴다).

- 응답 `{ teamId, viewerCanManageRoster, items: [...] }` — `viewerCanManageRoster` 는 보는 사람이 팀장·매니저인지.
- 항목: `competitionId · competitionKind(regular_tournament | regular_league | null) · title · status ·
  scheduledAt · scheduledEndAt · venue(없으면 null) · registrationId · registrationStatus · playerCount ·
  rosterDeadlineAt · rosterEditable · rosterBlockedBy`.
- 대회·리그를 함께 담는다. **취소(`cancelled`)된 신청과 취소된 대회·리그는 빼고**, 끝난 대회·리그는 남긴다(2026-12-19 —
  전엔 뺐다). 순서는 공개 대회 목록(`tournament-list-query.ts`)과 같은 묶음 순서다 — 진행 중 → 모집 중(접수 마감일이 지난
  것은 모집 마감) → 준비 중 → 모집 마감 → 종료. 같은 묶음 안에서는 최근 등록 순, 종료 묶음은 최근에 끝난 순이고
  날짜가 없는 것은 뒤, 마지막은 id. 정원이 찬 대회를 마감으로 치는 공개 목록 규칙은 따르지 않는다(이미 참가한 대회만 담는다).
  비회원 화면의 `GET /league-matches?teamId=`·`GET /tournaments?teamId=` 도 종료된 것을 남기고 같은 순서로 준다.
- `rosterEditable`·`rosterBlockedBy` 는 참가 명단 수정 API 와 **같은 판정**(`roster-cleanup.ts` 의
  `rosterBlockReason`)이다 — `closed`(종료·취소·공개 전 대회, 정규 리그 초안은 수정 가능) > `locked`(운영진 잠금) >
  `cancelled`(취소 요청 중) > `deadline`(명단 제출 마감, 운영진 예외가 있으면 통과). 팀장·매니저 기준이며 보는
  사람의 역할은 `viewerCanManageRoster` 로 따로 본다.
- `playerCount` 는 빠지지 않은 참가 명단 선수 수.

## Frontend Mapping Notes

- `/me/teams` 원응답은 membership 배열이며, `useMyTeams`가 `MyTeam`으로 평탄화한다.
- 목록 필터 URL은 `levelCodes`를 canonical source로 사용한다. legacy `levels` query는 읽기 호환만 유지한다.

## Route Notes

- Team detail UI source of truth는 `/teams/:teamId`; `/my/teams/:teamId`는 여기로 redirect한다.
- Owner/manager `manageRoute`는 `/teams/:teamId/members`를 가리킨다. 전체 수정/멤버/팀매치 운영은
  `/teams/:teamId` 상세 화면에서 노출된다.
- v1에는 `/teams/:teamId/manage` 라우트가 없다.

## Source References

- `apps/v1_api/src/teams/teams.controller.ts`
- `apps/v1_api/src/teams/dto/*.ts`
- `apps/v1_api/src/teams/teams.service.ts`
- `apps/v1_api/src/teams/team-dissolution*.ts`
- `apps/v1_api/src/teams/team-invite-link*.ts`
- `apps/v1_api/src/teams/team-recruitment*.ts`, `apps/v1_api/src/jobs/team-recruitment/`
- `apps/v1_api/src/tournaments/team-competition-entries.*.ts`
- `apps/v1_api/src/sports/level-range.ts`
- `apps/v1_web/src/hooks/use-v1-api.ts`
- `apps/v1_web/src/types/api.ts`

## Recruiting contact and dissolution fixture routes (2026-10-03)

The `recruiting_only` signal shared by team detail `canSendContact` and contact creation requires `hostTeamId=<recipient>`, `status=recruiting`, `deletedAt=null`, `leagueId=null`, and `tournamentId=null`. Deleted listings or competition fixtures do not open a team's contact inbox. The generic rejection still does not distinguish block/policy/not-recruiting causes.

Live-game dissolution blockers choose league fixture detail first (`/league-matches/:leagueId/fixtures/:teamMatchId`), then tournament detail (`/tournaments/:tournamentId/matches/:teamMatchId`), then friendly detail. This is necessary because regular league fixtures also carry `tournamentId`. Blocker rules and dissolution mutation behavior are unchanged.

경기별 골키퍼 지정은 팀 경기 명단 일괄 API의 `SET_GOALKEEPER` op를 사용한다. 복수 지정, 출전 조정과 동시 저장,
사이드 팀 인가·시작 마감·이관 대기 거절 및 응답 필드의 계약은 [Games 도메인](games.md#경기-명단-gk-지정-task-20261082)을 따른다.

### 대회 공통 GK 관리 (Task 20261083)
`SET_GOALKEEPER`는 선택 경기의 참가 등록에 골키퍼 값을 저장해 같은 대회·팀의 시작 전 모든 경기와 이후 생성 경기에서 유지한다. 인원 제한 없이 지정·해제하며 출전 조정과 독립이다. 응답 `affectedGames`는 전파된 명단의 캐시 갱신 범위다. 시작된 기록은 당시 GK를 유지한다. 어드민 경기별 명단 표에서도 같은 쓰기 권한으로 관리한다.
