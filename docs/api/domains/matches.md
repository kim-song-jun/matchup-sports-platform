# Domain Contract — Matches

## Endpoint Matrix

| Method | Path | Auth | 설명 |
|---|---|---|---|
| GET | `/matches` | No | 목록 조회 |
| GET | `/me/matches` | Yes | 내가 참가/생성한 매치 목록(`MyMatchesController`, `mode=joined\|created`) |
| GET | `/matches/me/recent-venues` | Yes | 최근 사용 장소 목록(생성 폼 자동완성용) |
| POST | `/matches` | Yes | 생성 (`CreatorProfileGuard` — 프로필 미완성 시 `422 PROFILE_COMPLETION_REQUIRED`) |
| GET | `/matches/:id/edit` | Yes(host) | 수정 폼 프리필용 상세(호스트 전용) |
| GET | `/matches/:id` | No | 상세 |
| GET | `/matches/:id/application-eligibility` | Yes | 신청 가능 여부(`DEADLINE_PASSED`\|`EXPIRED`\|`NOT_RECRUITING`\|`BLOCKED_USER`) |
| PATCH | `/matches/:id` | Yes | 수정 |
| POST | `/matches/:id/cancel` | Yes | 취소 (host) |
| POST | `/matches/:id/close` | Yes | 모집 마감 (host) |
| POST | `/matches/:id/reopen` | Yes | 모집 재개 (host) |
| POST | `/matches/:id/applications` | Yes | 참가 신청 |
| GET | `/matches/:id/applications` | Yes | 호스트 신청자 목록 |
| POST | `/match-applications/:id/approve` | Yes | 신청 승인 (host) |
| POST | `/match-applications/:id/reject` | Yes | 신청 거절 (host) |
| POST | `/match-applications/:id/withdraw` | Yes | 본인 신청/참가 취소 |
| POST | `/match-participants/:id/cancel-approval` | Yes | 시작 전 승인 취소 (host) |
| POST | `/match-participants/:id/mark-cancelled` | Yes | 시작 후 불참 처리 (host) |
| POST | `/matches/:id/complete` | Yes | 경기 종료 뒤 참여 이력 확정 (host) |

## GET /matches (MatchFilterDto)

정본: `apps/v1_api/src/matches/{matches.controller,matches.service}.ts`, DTO, `match-applications.controller.ts`, v1 Web hooks/types.
공통 prefix/envelope/auth/error는 `../global-contract.md`를 따른다. 아래 상태는 DB 저장값과 읽기 시점 표시값을 구분한다.

| 필드 | 타입 | 필수 | 비고 |
|---|---|---|---|
| `query` | string | No | title/description/place/region name 검색 |
| `sportId` | uuid | No | `v1_master_sports.id` |
| `regionId` | string (max 100) | No | region slug or UUID (province includes child districts) |
| `levelCodes` | comma string | No | `beginner,novice,intermediate,advanced` 중 다중 선택 |
| `genderRule` | string | No | `성별 무관`, `남`, `여` |
| `status` | recruiting/closed/completed/cancelled/expired | No | 기본 recruiting |
| `sort` | recommended/latest/starts_at/deadline | No | 신청 가능 묶음 안의 순서(아래). 생략 시 경기 가까운 순 |
| `preferRegionId` | string(≤100) | No | 이 지역(시/도를 주면 하위 구/군 포함)의 경기를 **각 상태 묶음 안에서** 먼저 보여 준다. 걸러 내지 않고 묶음 순서와 `sort`는 그대로다 — 내 지역의 끝난 경기는 다른 지역의 진행 중 경기 뒤에 온다. 묶음마다 앞에 "내 지역" 하위 묶음이 서며 커서의 묶음 이름(`open~region:<id>@…`)에 그대로 실린다. 지역이 없는 경기는 그 밖 무리다. 서버는 로그인 사용자의 활동 지역을 읽지 않는다 — 호출한 쪽이 명시해야 같은 주소가 같은 결과를 내고 응답 캐시가 섞이지 않는다. 더 보기 커서는 같은 `preferRegionId`로 이어 읽어야 하고, 없이 읽으면 원래 묶음 목록으로 이어진다. 빈 값은 지정하지 않은 것과 같다 |
| `cursor` | string | No | cursor pagination |
| `limit` | 1~50 | No | 기본 20 |
| `today` | boolean(`true`/`false`) | No | `true` 이면 오늘(KST) 시작하는 경기만 |
| `recruitingOnly` | boolean(`true`/`false`) | No | `true` 이면 지금 신청할 수 있는 글만(모집 중·시작 전·신청 마감 전) |
| `includeFacets` | boolean(`true`/`false`) | No | `true` 이고 커서가 없을 때만 `pageInfo.totalCount`·`facets` 를 계산해 싣는다. 생략·`false` 면 집계 쿼리를 돌리지 않는다 |

- Response: `{ items, pageInfo, facets? }`

**첫 페이지 건수 (`totalCount` · `facets`)**: **`includeFacets=true` 를 보낸 첫 페이지(커서 없음, 깨진 커서를 첫 페이지로 읽은 경우 포함)** 응답에만 `pageInfo.totalCount` 와 최상위 `facets` 가 실린다. 요청하지 않았거나 다음 페이지(`cursor` 있음)면 둘 다 싣지 않고 집계 쿼리도 돌리지 않는다. 클라이언트는 화면의 주 목록 쿼리에서 첫 페이지에 한 번만 보내 값을 보관하고, 폴링·`allQuery`/`filteredQuery`/`countQuery` 같은 부가 조회에는 보내지 않는다.

- `pageInfo.totalCount`: 목록과 **같은 where**(공개·삭제·호스트 팀 상태 규칙 포함)로 센 전체 건수. `limit` 과 무관하다.
- `facets.sports`: `{ sportId, count }[]`(건수 내림차순, 0건 종목 생략). 종목 필터만 뺀 나머지 필터로 센다 — 종목을 하나 골라도 다른 종목 칩 건수가 그대로 남는다.
- `facets.today` / `facets.recruiting`: 나머지 필터는 그대로 두고 해당 토글을 켠 건수. 토글이 꺼져 있어도 "켜면 몇 건"을 알려 준다.
- 쿼리는 요청한 첫 페이지에 `groupBy` 1회와 `count` 2회에, 정원 찬 글 id 를 구하는 raw SQL 1회(총 4회)를 더한다. `recruitingOnly` 요청은 목록 조회가 이미 그 id 를 구했으므로 raw SQL 이 없어 3회다. `status`·`startAt`·`sportId` 인덱스를 탄다.

- 목록은 **상태 묶음 순서**로 채운다(2026-10-21, `common/pagination/list-status-groups.ts`): 진행 중(`in_progress`) → 신청 가능(모집 중·정원 남음·신청 마감 전) → 경기 예정(진행 확정 `scheduled`·정원 마감 `full`) → 신청 마감(인원 부족 보류 `on_hold`·직접 마감, 시작 전) → 끝난 경기(`completion_pending`·`completed`·시작이 지나도록 열리지 못한 매치). 한 묶음을 끝까지 보낸 뒤 다음 묶음으로 넘어가며, 묶음은 행마다 카드와 같은 상태 규칙(`match-list-group.ts`)으로 정한다.
- 묶음 안 순서: 신청 가능은 `sort` 를 따른다 — 생략·`recommended`·`starts_at` 은 `startAt ASC`, `deadline` 은 `deadlineAt ASC NULLS LAST, startAt ASC`, `latest` 는 등록 최신순. 진행 중·경기 예정·신청 마감은 `startAt ASC`, 끝난 경기는 `startAt DESC`. 모두 `createdAt DESC, id DESC` 로 끝난다. `sort` 는 공개 범위를 바꾸지 않는다(`recommended` 의 기존 범위 제한은 그대로).
- 목록 항목은 `completedAt`(완료 처리 시각, 완료 전이면 `null`)과 `updatedAt`(행의 마지막 갱신 시각)을 내려준다. 웹 사이트맵은 `completedAt ?? updatedAt` 을 매치 주소의 `lastmod` 로 쓴다.
- `pageInfo.nextCursor` 는 `"<묶음>:<id>@<기준 시각 epoch ms>"`(`live:`/`open:`/`scheduled:`/`closed:`/`ended:`) 형태다. 기준 시각은 첫 페이지를 읽은 시각이며, 이후 페이지도 이 시각으로 묶음을 정한다 — 넘기는 도중 1페이지 마지막 매치가 시작하거나 마감돼도 카드가 묶음 사이를 옮기거나 건너뛰지 않는다. 기준 시각은 묶음 판정에만 쓰고 공개 범위(모집 중 여부·최근 7일 등)는 항상 요청 시각으로 판정한다. 요청 시각보다 미래인 기준 시각은 요청 시각으로 내려 읽고, 시각이 깨진 커서와 예전 형식 커서(`upcoming:`/`past:`/`latest:`)는 첫 페이지부터 다시 읽는다. 커서 행이 그사이 목록 조건을 벗어나도 다음 매치는 건너뛰지 않고 이어서 돌려준다. 클라이언트는 받은 순서를 다시 정렬하지 않는다.
- `status`를 생략한 일반 목록은 시작 전 raw `recruiting`/`closed`와 최근 7일 안에 시작·완료된 매치를 포함한다. raw 상태는 mutation guard를 위해 그대로 두고, 화면 상태는 `displayState`로 구분한다: 시작 전 `recruiting|closed|full`, 진행 조건 충족 시 `startAt <= now < endAt`은 `in_progress`, `endAt <= now`(종료 시각이 없으면 시작 시각부터)는 `completion_pending`, 완료 확정 뒤에는 `completed`다.
- `completion_pending` 매치는 호스트가 확정 명단에서 참가자별 `completed|no_show`를 지정하고 완료할 수 있다. 완료·미완료 모두 공개 목록에는 최대 7일만 유지되며, `/me/matches` 이력은 이 공개 보존 기간의 영향을 받지 않는다.
- `sort=recommended` 목록과 `GET /home` 의 `recommendations`(최대 5개)는 경기 시작 전인 raw `recruiting` 중 신청 마감이 없거나 아직 지나지 않은 항목만 포함한다.
- Each list item includes `host.userId`, `host.displayName`, `host.profileImageUrl`, and `host.trustState`.
  `host.displayName` resolves the creator profile nickname first, then the profile display name, then the semantic `호스트` fallback.
- Level response fields: `levelLabel`, `minLevel`, `maxLevel`
- `GET /matches/:id` includes required `isOnline: boolean`. It is an explicit place classification; existing and newly created physical matches default to `false`. It does not change whether a match is public or indexable.
- 참가비: `costNote?: string | null` (목록·상세·수정 폼 응답 공통, 최대 200자). 호스트가 입력하지
  않았으면 `null`이며, 프론트는 `null`이면 참가비 행 자체를 숨긴다(0원으로 단정하지 않는다).

## POST /matches (CreateMatchDto)

- Body

| 필드 | 타입 | 필수 | 기본값 |
|---|---|---|---|
| `sportId` | uuid | Yes | - |
| `regionId` | string (max 100) | Yes | - |
| `title` | string(≤80) | Yes | 앞뒤 공백을 지우고 저장해요. 비었거나 공백뿐이면 `400 VALIDATION_ERROR`(`field=title`). 수정(PATCH)도 같은 규칙 |
| `description` | string | No | - |
| `imageUrl` | string | No | - |
| `startsAt` | ISO datetime | Yes | - |
| `endsAt` | ISO datetime | No | - |
| `deadlineAt` | ISO datetime | No | - |
| `capacity` | int(1~100) | Yes | - |
| `hostParticipates` | boolean | No | `true` |
| `manualPlaceName` | string | Yes | - |
| `addressText` | string | No | - |
| `placeLatitude`, `placeLongitude` | number | No | 장소 검색에서 고른 좌표. 4개(`placeProvider`·`placeProviderId` 포함)가 모두 있거나 모두 없어야 해요(일부만 오면 400 `PLACE_SNAPSHOT_INCOMPLETE`) |
| `placeProvider`, `placeProviderId` | string | No | 현재 `kakao` 만 지원. 수정 시 `manualPlaceName` 을 보내면 장소 전체를 교체해요(좌표를 안 보내면 지워져요) |
| `rulesText` | string | No | 안내/규칙 표시용 |
| `minLevelCode` | level code | No | - |
| `maxLevelCode` | level code | No | - |
| `genderRule` | string | No | 성별 무관 |
| `costNote` | string(≤200) | No | 참가비 자유 입력(예: "10,000원/1인", "무료") — team-matches의 costNote와 같은 계약 |

- Level codes는 `beginner`, `novice`, `intermediate`, `advanced`만 허용한다.
- `minLevelCode === maxLevelCode`는 단일 레벨 조건으로 유효하다.
- `minLevelCode`가 `maxLevelCode`보다 높은 단계면 `400 VALIDATION_FAILED`.

- 부가 동작
- `hostParticipates=true`(기본값)이면 host participant를 만들고 호스트를 정원에 포함한다.
  `false`이면 호스트는 매치 운영 권한만 유지하고 참가자·현재 인원에서는 제외된다.
- 개인 모집 매치의 결제·도착 인증·팀 자동 배정 API는 없다.

## PATCH /matches/:id

- host만 가능
- `cancelled`, `completed`, `expired` 상태에서는 수정 불가
- `capacity`를 수정 후의 활성 참가자 수보다 낮게 수정 불가. `version` 필수.
- 수정은 매치 행 잠금 후 최신 상태·버전·참가 인원을 재확인한다. 같은 버전의 동시 수정은
  하나만 저장되며 나머지는 `409 VERSION_CONFLICT`. 승인과 정원 축소가 겹쳐도 정원 초과를 허용하지 않는다.
- 진행 조건이 충족되어 시작된 매치는 edit 응답 `editable=false`, 저장은 409다. 인원 미달 보류 매치는 미래 일정으로 수정할 수 있다.
- `imageUrl`은 `null` 전달로 제거 가능
- `minLevelCode`, `maxLevelCode`는 create와 동일 계약이며 미전달 시 레벨 FK를 비운다.
- `costNote`도 create와 동일 계약(선택, ≤200자, 미전달/빈 문자열은 `null`로 저장).
- `hostParticipates`를 `false`로 바꾸면 활성 host participant를 `cancelled`로 전환하고,
  `true`로 바꾸면 같은 사용자 참가 이력을 `active`로 생성·복구한다. 호스트의 운영 권한은
  `hostUserId`를 기준으로 하므로 두 상태 모두 유지된다.

## Host participant actions

- `/match-participants/:id/cancel-approval`: 시작 전 active 참가자를 `removed`로 전환한다.
- `/match-participants/:id/mark-cancelled`: 시작 이후 완료 확정 전 active 참가자를 `no_show`로 전환한다.
- 호스트만 가능하며 호스트 자신·완료된 참가 이력은 변경하지 않는다. 매치는 recruiting/closed여야 한다.
- 두 액션 모두 `{ reason: string }` 필수(앞뒤 공백 제거 후 1~500자). 입력 오류 400,
  비호스트 403, 참가자 없음 404, 시점/상태 위반·재처리 409. 실패를 성공으로 처리하지 않는다.
- 매치 행 잠금 안에서 참가자·신청(`cancelled_by_host`)·두 상태 변경 로그를 함께 저장한다.
  로그에 처리자와 사유를 남기며 정원·채팅·완료 활동·후기 자격에서 해당 참가자를 제외한다.
- 처리가 커밋되면 당사자에게 호스트가 남긴 사유를 담은 알림을 보낸다(매치 알림 설정을 따르고 `/matches/:id`로 연결).
  `cancel-approval`은 `match_participant_removed`, `mark-cancelled`는 `match_no_show`다. 같은 참가자의
  불참은 이때 한 번만 알리고, 이후 `complete`는 이미 불참인 참가자에게 `match_no_show`를 다시 보내지 않는다.
- 승인이 취소된 신청자의 `GET /matches/:id` `viewer`는 `state: 'cancelled_by_host'`이고 호스트가 남긴 사유를
  `endedReason: string | null`로 싣는다(본인 응답에만, 다른 상태에는 필드가 없다). 같은 신청서를 다시 보내면
  `requested`로 돌아가며 사유는 더 내려가지 않는다.
- 호스트가 거절한 신청자의 `GET /matches/:id` `viewer`는 `state: 'rejected'`이고 거절 시각을
  `rejectedAt: string | null`(ISO)로 싣는다(본인 응답에만, 다른 상태·호스트·비로그인에는 필드가 없다). 거절돼도
  신청 가능 조건(`application-eligibility`)은 그대로 `eligible`이라 다시 신청할 수 있고, 다시 보내면
  `requested`로 돌아가며 거절 시각은 더 내려가지 않는다.
- 신청 목록은 `participantId`, `participantStatus`, `canCancelApproval`, `canMarkCancelled`를 반환한다.
  화면은 확정 명단의 참가자 관리 메뉴에서 사유와 확인 모달을 거쳐 실제 participantId로 요청한다.
  성공하면 v1 query를 무효화하고, 실패하면 오류와 입력 사유를 유지한다.

## POST /matches/:id/close · /matches/:id/reopen (host)

팀매치 `close`/`reopen` 과 같은 계약이다. **취소와 다르다** — 매치와 확정 참가자는 그대로 두고
"새 신청을 더 받는 것"만 닫으므로 되돌릴 수 있다.

- `close` (body `{ reason? }`): `recruiting` + 시작 전에만. `status='closed'` 로 바꾸고 대기 중
  (`requested`)이던 신청서를 `expired` 로 정리한 뒤 그 신청자에게 `match_closed` 알림을 보낸다.
  이미 `closed` 면 `409 ALREADY_PROCESSED`.
- `reopen` (body `{ reason?, deadlineAt? }`): 시작 전에만. **닫힌 두 갈래를 모두 되돌린다** —
  호스트가 닫은 `status='closed'` 와, 마감 시각이 지나 `displayState` 만 `closed` 인 `recruiting`
  (화면에는 둘 다 "신청 마감"으로 보인다). 지난 마감 시각은 지운다(= 경기 시작 전까지 받는다) —
  남겨두면 `getDisplayState` 가 곧바로 다시 `closed` 를 돌려줘 눌러도 아무 변화가 없다.
  `deadlineAt` 을 주면 그 값으로 갱신하며 지금 이후 · 시작 이전이어야 한다(`400 VALIDATION_FAILED`).
  이미 모집 중이면 `409 ALREADY_PROCESSED`, 시작 시각이 지났으면 `409 STATE_CONFLICT`.
- 재개도 매치 행을 잠근 뒤 최신 상태·시작·마감 시각을 검사한다. 최초 조회 이후 취소/완료된
  매치를 되살리지 않으며 동시 재개 중 하나만 성공한다. 상태 로그도 잠금 후 상태를 기록한다.

## POST /matches/:id/complete (host)

- body는 `{ participants: [{ participantId, status: 'completed' | 'no_show' }], reason? }`다.
- 호스트만 경기 시작 이후의 raw `recruiting` 또는 `closed` 개인 매치를 완료할 수 있다.
- 현재 `active`인 일반 참가자를 정확히 한 번씩 전부 지정해야 한다. 중복 ID, 누락, 매치에 속하지 않은
  ID는 `400 VALIDATION_FAILED`다.
- 완료 트랜잭션은 매치 행을 잠근 뒤 참가 중인 호스트가 있을 때만 그 호스트와 매치를 `completed`로, 각 참가자를 제출한
  `completed` 또는 `no_show`로 갱신하고 남은 `requested` 신청을 `expired`로 닫는다.
- 오래된 데이터에 호스트 참가자 행이 없으면 같은 트랜잭션 안에서 복구한다.
- `completed` 참가자는 참여 기록과 후기 자격을 유지하고, `no_show` 참가자는 불참 기록으로 표시되며
  후기 CTA가 제공되지 않는다.
- 이번 완료로 새로 `no_show`가 된 참가자에게는 `match_no_show` 알림(매치 알림 설정을 따르고 `/matches/:id`로 연결)을
  보낸다. 같은 payload 재시도는 알림을 다시 보내지 않는다.
- 이 완료는 참여 이력만 확정한다. 득점·도움·승패 같은 공식 경기 기록은 별도 Game/결과 리비전이
  없는 개인 모집 매치에서 생성하지 않는다.

## Application management and withdrawal

- `GET /matches/:id/applications`는 호스트 전용이며 `status=requested|approved|rejected|withdrawn|cancelled_by_host|expired`
  필터와 cursor pagination을 지원한다. 프론트의 승인 대기·확정 명단·전체 이력 탭은 각각 이 실제
  필터를 사용하며 확정 명단에는 호스트도 별도로 표시한다.
- 승인은 정원이 차 있으면 `409 FULL`("정원이 모두 찼어요. 기존 참가자의 승인을 취소하면 승인할 수 있어요."),
  모집 중이 아니면(호스트가 직접 마감·시작 시각 경과·취소) `409 STATE_CONFLICT`를 한국어 메시지로 돌려준다. 신청 마감 시각(`deadlineAt`)은 새 신청만 막으므로, 마감 전에 들어온 대기 신청은 마감 시각 이후에도 경기 시작 전까지 승인·거절할 수 있다. 신청자 관리
  화면은 `participantCount >= capacity`면 남은 신청의 승인 버튼을 막고 같은 안내를 보여 준다. 승인은 같은
  트랜잭션에서 참가자를 매치 채팅방에 승인 시각부터 등록한다(chat 계약 참고).
- 신청자는 `requested` 신청을 철회할 수 있다. `approved` 신청도 매치 시작 전에는 철회할 수 있으며,
  같은 트랜잭션에서 연결 참가자를 `cancelled`로 바꿔 정원, 채팅 권한, 완료 집계에서 즉시 제외한다.
  시작 이후 또는 완료/취소 상태에서는 승인 참가 철회를 `409 STATE_CONFLICT`로 거절한다.
- `GET /me/matches`는 `mode=joined|created`, `cursor`, `limit`, `includeRemoved`를 지원한다.
  `includeRemoved=true`(`mode=joined`)는 호스트가 최근 30일 안에 승인을 취소한 매치를 `viewer.state: 'cancelled_by_host'`
  항목으로 함께 돌려준다. 매치 자체가 취소돼 접수 중 신청이 닫힌 경우는 포함하지 않고, 기본값(`false`)에서는
  목록이 바뀌지 않는다. 각 항목의 `viewer`에는
  현재 사용자의 `participantId`와 `participantStatus(active|completed|no_show|null)`가 포함되어
  완료 경기의 실제 참여와 불참을 구분할 수 있다. 공개 목록·상세의 참가자 집계에는 `no_show`를
  포함하지 않는다. 화면은 `pageInfo`를 따라
  다음 페이지를 누적하며 50건 이후 이력도 조회한다.

## Idempotency / Duplicate Behavior

- `applications`: 활성 신청 중복은 실패; 취소 후 재신청은 기존 신청/참가자를 재사용한다. 재신청의 호스트 알림
  (`match_application_received`)은 같은 신청자·같은 매치당 한국 날짜 기준 하루 한 번만 만든다(`businessKey`로 중복 생성 차단).
  첫 신청 알림은 묶지 않는다.
- `cancel`: 이미 종료 상태면 실패. `complete`: 호스트의 동일 완료 요청은 저장된 참석 상태와 일치할 때 성공으로 수렴하며, 알림과 참여 집계를 중복 생성하지 않는다. 이미 확정된 참가자의 상태와 다른 재요청은 `409 ALREADY_PROCESSED`다.
- `close`: 이미 마감이면 `409 ALREADY_PROCESSED` / `reopen`: 이미 모집 중이면 `409 ALREADY_PROCESSED`

## Task 6 Game source boundary

This document's `/matches` routes are player-match routes and are unchanged by Task 6. The
separate `/api/v1/team-matches` source flow creates one pinned `TEAM_MATCH` Game in the same
transaction; the Team Match module obtains `GamesService` from `GamesModule`, rather than
duplicating Game persistence. Its source must resolve an active immutable competition
configuration, otherwise it returns `409 COMPETITION_CONFIG_REQUIRED` with no orphan Team Match
or Game. See [Games](./games.md#current-task-6-runtime-surface) for the resulting Game routes,
idempotency rules, result DTOs, and the ordinary-team-match result-submit transition to `ENDED`.

Task 6 does not add a generic `/matches` result endpoint and does not turn fixture data into a
verified record. Any sample or fixture result remains explicitly non-verified until the Game
revision flow has produced the applicable persisted result state.

## Frontend Mapping Notes

- `useV1Matches`, `useV1Match`, `useV1CreateMatch`, `useV1UpdateMatch` 사용
- 목록 필터 URL은 `levelCodes`를 canonical source로 사용한다. legacy `levels` query는 읽기 호환만 유지한다.
- `useCancelMatch`는 body optional(`reason`)이며 미전달 가능

## CAUTION

- 프론트 `UpdateMatchInput`에 `location`, `status`가 있으나 backend `UpdateMatchDto`에는 없음
- submit 전에 DTO 필드로 정제하지 않으면 `400` 가능
- 레벨 표시 텍스트는 `rulesText`가 아니라 `minSportLevelId`, `maxSportLevelId` FK에서 계산한 `levelLabel`을 사용한다.
- `rulesText`(상세 화면의 "규칙" 카드)는 `levelNote` 원문만 담는다. `genderRule`·`costNote`는 이미
  각각 별도 구조화 필드로 내려가므로 `rulesText`에 합쳐 보내지 않는다 — 합치면 상세 화면에
  성별·참가비가 규칙 카드에 한 번 더 찍힌다(2026-09-22 리뷰에서 실제로 발견된 회귀).

## Source References

- `apps/v1_api/src/matches/matches.controller.ts`
- `apps/v1_api/src/matches/dto/*.ts`
- `apps/v1_api/src/matches/matches.service.ts`
- `apps/v1_api/src/sports/level-range.ts`
- `apps/v1_web/src/hooks/use-v1-api.ts`
- `apps/v1_web/src/types/api.ts`


## Task 181 — 참가 조건 미충족 보류

- 개인매치는 마감 또는 시작 시각이 지나도 확정 인원이 정원에 미달하면 `status/displayState=on_hold`. 신청 대기는 확정 인원이 아니다. 정원을 충족하거나 주최자가 진행 확인한 매치만 기존 `in_progress → completion_pending → completed` 흐름을 따른다.
- `GET /matches/:id`의 `lifecycle`: `canEdit/canDelete/canConfirmProceed/onHoldReason`. 확정 참가자가 없으면 `NO_PARTICIPANTS`, 정원 미달이면 `UNDER_CAPACITY`. 주최자 불참 옵션을 유지한다.
- 인증 + 주최자 권한의 `POST /matches/:id/confirm-proceed`: 보류 중이고 주최자 외 확정 참가자가 1명 이상인 경우 현재 인원으로 진행 결정. `v1_matches.proceed_confirmed_at` 저장. 시작 전은 scheduled, 시작 후에는 기존 진행/종료 확인 상태. 참가자에게 match_proceed_confirmed 알림.
- PATCH 수정: 보류를 미래 일정으로 변경해 recruiting 재모집. 진행 결정 초기화. 일정/장소 변경 시 requested 신청 expired, approved 신청 withdrawn, 기존 참가자 cancelled로 전환하고 match_updated 알림으로 재신청 안내. row lock 및 stale version 검증.
- 인증 + 주최자 권한의 `DELETE /matches/:id`: recruiting/closed/cancelled이며 모든 신청 이력 및 주최자 외 참가 이력이 없을 때 archived/deletedAt soft delete + 감사 로그. 이력이 있으면 409 STATE_CONFLICT, 취소를 안내한다.
- 보류에서도 POST cancel 가능. 타인·비활성 계정 mutation은 기존 권한 검증으로 거절. 진행 중·완료·취소 상태를 보류로 역전하지 않는다. 새 상태는 read-derived 표시 상태이고 목록 query enum은 기존 계약 유지.

응답의 `place` 는 `{ name, address, latitude, longitude, provider, providerPlaceId } | null` 이에요(`address` 는 예전 `addressText`). 수정 폼 `form` 과 `recent-venues` 항목에도 좌표·provider·providerPlaceId 가 실려요.
