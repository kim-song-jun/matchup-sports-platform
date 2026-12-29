# Domain Contract — Notifications

## Domain Overview

- 알림 목록, 읽음 처리, 환경설정, 브라우저 Web Push, Android/iOS 네이티브 푸시를 담당한다.
- `V1Notification.title`, `body`, `deepLink`가 모든 채널의 콘텐츠와 이동 목적지 source of truth다.
- Teameet API가 알림 생성, 사용자·환경별 기기 선택, 채널 fan-out, 실패 분류와 기기 상태 갱신을 소유한다.
- 브라우저는 Web Push, Android는 API가 FCM HTTP v1을 직접 호출하고, iOS는 API가 APNs HTTP/2를 직접 호출한다.

## Endpoint Matrix

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/notifications` | JWT | 알림 목록 |
| PATCH | `/notifications/:notificationId/read` | JWT | 한 건 읽음 처리 |
| POST | `/notifications/:notificationId/opened` | JWT | 푸시를 눌러 들어온 것을 기록(열람 측정) |
| POST | `/notifications/read-all` | JWT | 전체 읽음 처리 |
| GET | `/notification-preferences` | JWT | 알림 설정 조회 |
| PATCH | `/notification-preferences` | JWT | 알림 설정 upsert |
| GET | `/notifications/vapid-public-key` | Public | 브라우저 Web Push 공개키 |
| POST | `/notifications/push-subscribe` | JWT | 브라우저 Web Push 구독 |
| DELETE | `/notifications/push-unsubscribe` | JWT | 브라우저 Web Push 구독 해제 |
| POST | `/notifications/push-devices` | JWT | Android FCM 또는 iOS APNs 기기 등록·토큰 갱신 |
| DELETE | `/notifications/push-devices/:installationId` | JWT | 현재 사용자의 네이티브 기기 등록 해제 |

## Request / Response Details

### GET `/notifications`

- Query: `status`(`created | read | unread`), `type`(`V1NotificationTargetType`: `match | team | team_match | chat | notice | system | tournament | inquiry`), `cursor`, `limit`(기본 20, 최대 50)
- Response `data`: `{ items, unreadCount, pageInfo: { nextCursor, hasNext } }`
- `created`와 `unread`는 모두 `readAt IS NULL`을 조회한다.
- 항목의 `mergedCount` 는 그 행에 합쳐진 건수다. 채팅 알림은 방마다 안 읽은 행 하나에 메시지를 합치므로 그 방의 새 메시지 수이고, 다른 알림은 1 이다(채팅 규칙: `chat.md` "Chat notifications"). 채팅방을 읽으면(`PATCH /chat/rooms/:roomId/me` 의 `lastReadMessageId`) 그 방의 채팅 알림 행도 함께 읽히고 `notification:read` `{ targetType, targetId, count }` 가 가며, 안 읽은 행에 메시지가 합쳐지면 `notification:updated` 가 간다.

### PATCH `/notifications/:notificationId/read`

- 소유자 검사를 강제한다.
- Response `data`: `{ notificationId, status: "read", readAt }`

### POST `/notifications/:notificationId/opened`

- 푸시 링크의 `nid` 쿼리를 웹이 읽어 한 번 부른다. 소유자만 — 남의 알림 id 와 없는 id 는 똑같이 `404 NOT_FOUND`.
- 처음 한 번만 `pushOpenedAt` 을 남기고, 그때 `readAt` 이 비어 있으면 같은 시각으로 채운다. 다시 불러도 `pushOpenedAt` 은 처음 값을 지킨다. 재알림으로 `readAt` 이 다시 비었으면 그때만 `readAt` 을 채우고, 아니면 아무것도 바꾸지 않는다.
- `readAt` 은 응답에서 `null` 일 수 있다고 보고 다룬다(웹 타입 `string | null`).
- Response `data`(200): `{ notificationId, type, pushOpenedAt, readAt }` — `type` 은 목록의 `type`(targetType)과 같다.

### POST `/notifications/read-all`

- Body: `{ "type"?: V1NotificationTargetType | null }` (`match | team | team_match | chat | notice | system | tournament | inquiry`)
- 현재 사용자의 읽지 않은 알림을 전부 또는 target type별로 읽음 처리한다.
- Response `data`: `{ updatedCount, readAt, unreadCount }`

### GET/PATCH `/notification-preferences`

설정 row가 없으면 다음 기본값을 반환한다.

```json
{
  "importantEnabled": true,
  "activityEnabled": true,
  "chatEnabled": true,
  "marketingEnabled": false,
  "updatedAt": "2026-09-11T00:00:00.000Z"
}
```

GET은 row가 없으면 기본값을 반환하며 실제 row를 생성하거나 기존 `updatedAt`을 갱신하지 않는다. 저장되지 않은 기본값의 `updatedAt`은 응답 생성 시각이다. PATCH는 `importantEnabled`·`activityEnabled` 중 전달한 값만 upsert한다. `marketingEnabled`는 읽기 전용이고 동의 기록(`marketingConsentedAt`)이 있을 때만 `true`다 — 동의 기록이 남는 `PUT /me/marketing-consent`로만 바꾼다(users.md).
`chatEnabled=false`는 채팅 알림센터 row, `notification:new` 뱃지 이벤트, 채팅 푸시 발송을 억제한다.
사용자가 방 안에 있는 동안의 실시간 `chat:message` 이벤트 자체는 억제하지 않는다.

### POST `/notifications/push-subscribe`

`endpoint` 는 표준 브라우저 푸시 서비스(`fcm.googleapis.com`·`updates.push.services.mozilla.com`·`notify.windows.com`·
`web.push.apple.com` 와 그 하위 도메인)의 https URL 이어야 하고, 포트·사용자 정보를 붙일 수 없다(400). 서버는 WHATWG 표준형으로
저장하고(원문 형태로 저장된 옛 행은 재구독 때 같은 소유 규칙으로 표준형 행에 합친다), 보내기 직전에 같은 검사를 다시 해
통과하지 못한 구독(검사 도입 전에 저장된 행)은 보내지 않고 지운다(`src/notifications/push-endpoint.ts`).
`push-unsubscribe` 는 자기 행을 저장된 문자열로 지우기만 하므로 이 검사를 걸지 않는다(빈 값·2048자 초과만 400).

```json
{
  "endpoint": "https://fcm.googleapis.com/fcm/send/subscription-id",
  "keys": {
    "p256dh": "base64url",
    "auth": "base64url"
  }
}
```

### DELETE `/notifications/push-unsubscribe`

```json
{
  "endpoint": "https://fcm.googleapis.com/fcm/send/subscription-id"
}
```

### POST `/notifications/push-devices`

Android 예시:

```json
{
  "installationId": "2b5fd9ef-dbf8-4d9e-b434-d0561296e86f",
  "token": "fcm-registration-token-at-least-20-characters",
  "platform": "android",
  "appVersion": "0.1.0-alpha",
  "deviceModel": "Samsung SM-S928N"
}
```

iOS 예시:

```json
{
  "installationId": "9ec559c3-7965-4f29-af8a-45fbcecb201d",
  "token": "64-character-apns-device-token",
  "platform": "ios",
  "apnsEnvironment": "sandbox",
  "appVersion": "0.1.0-alpha",
  "deviceModel": "iPhone"
}
```

- `installationId`, `token`, `platform`은 필수다. `platform`은 `android | ios`다.
- `apnsEnvironment`는 iOS에만 의미가 있으며 `sandbox | production`이다. 구버전 iOS 앱 호환을 위해 생략할 수 있다.
- 서버 배포 환경은 클라이언트 입력을 신뢰하지 않고 `V1_PUSH_ENVIRONMENT`로 고정한다.
- 같은 환경·installation의 재등록은 사용자, 플랫폼, 토큰, 앱/기기 정보와 APNs 환경을 갱신하고 revoke·failure 상태를 초기화한다.
- 이미 다른 설치가 소유한 토큰은 `409 PUSH_TOKEN_ALREADY_REGISTERED`로 거절한다.
- 응답에는 푸시 토큰과 APNs 환경을 포함하지 않는다.
- 기본 throttle은 사용자당 분당 10회다.

### DELETE `/notifications/push-devices/:installationId`

- JWT 사용자, 현재 서버 환경, installation이 모두 일치하는 활성 row만 revoke한다.
- 멱등적으로 동작하며 성공 응답은 `204`다.
- 로그아웃은 인증 쿠키를 제거하기 전에 이 요청을 완료해야 한다.
- Android는 로그아웃 때 서버 row만 revoke하고 로컬 opt-in/FCM 토큰은 유지한다. 다음 로그인 뒤 같은 installation과 토큰을 새 사용자에게 재등록한다.
- 명시적 opt-out 또는 권한 철회 때는 서버 revoke와 로컬 FCM 토큰 삭제를 함께 수행한다.

## Navigation Contract

알림 카드 탭은 읽음 처리를 하고, 카드가 본문을 두 줄로 잘라 보여 주고 있을 때만 상세 시트를 열어 전체 본문을
보여 준다(시트의 CTA가 navigation). 본문이 비었거나 제목과 같거나 카드에 이미 다 보이면 시트가 더할 글이 없으므로
카드 탭이 읽음 처리 직후 바로 대상 화면으로 이동한다(읽음 요청은 짧게만 기다리고, 그 안에 실패하면 이동하지 않고 알림함에서 실패를 알린다. 이동이 끝나기 전의 반복 탭은 무시한다). 대상이 없는 알림(`/notifications` 로 대체되는 것)은 갈 곳이 없어 항상
시트를 연다. 알림함 위쪽 막대의 톱니 아이콘은 `/my/settings/notifications` 로 간다. 웹 클라이언트는 `/` 하나로 시작하는
동일 origin 상대 경로만 받아들인다 — 절대 URL, protocol-relative URL, 백슬래시 경로, path가 아닌 scheme은
모두 라우터로 넘기지 않고 `/notifications`로 대체한다.

**푸시 열람 측정**: 알림함 행에 대응하는 푸시(`sendToUser` 에 `notificationId` 를 넘긴 것)는 링크 끝에 `nid=<알림 id>` 를
붙여 보낸다(웹 `url`·네이티브 `route` 모두, 같은 origin 상대 경로일 때만, 링크에 이미 `nid` 가 있으면 바꾼다). 행이 없는 푸시(Live Activity·위젯 갱신 등)와
링크가 없는 푸시에는 붙이지 않는다. 웹은 로그인 상태에서 `nid` 를 보면 `POST /notifications/:id/opened` 를 한 번 부르고 주소창에서
`nid` 를 지운 뒤(로그인 전이면 로그인 뒤 돌아온 화면에서) GA 에 `notification_open`(`type` 만)을 보낸다. 여러 행을 한 번에 만드는 경로(리마인더·결과·출전정지·기록 연결 등)는
`createManyAndReturn({ skipDuplicates })` 가 돌려준 행, 즉 이번 insert 가 실제로 만든 행에만 그 id 로 푸시한다(이미 있던 키나 다른 워커가 먼저 만든 키는 푸시하지 않는다). 채팅 알림은 메시지와 같은 트랜잭션에 저장되고 푸시는 워커가 그 행의 id 로 보낸다(`chat.md` "Chat notifications").

모든 알림은 인앱 DB row다. 같은 emit 경로가 독립적으로 브라우저 Web Push·Android FCM·iOS APNs로
fan-out되며, 한 채널의 개별 발송 실패는 알림 row 자체나 다른 채널 발송을 취소하지 않는다.

`targetType` 값은 `match`, `team`, `team_match`, `chat`, `notice`, `system`, `tournament`, `inquiry`다.
1:1 문의에 어드민이 답변하면 문의한 회원에게 `inquiry_answered`(targetType `inquiry`, 딥링크
`/my/inquiries/:inquiryId`)를 emit한다 — 게스트 문의는 계정이 없으므로 연락처로 대신 응답한다. 이
이벤트는 `activityEnabled`가 아니라 `importantEnabled`로 게이팅된다.
로그인한 계정에 카카오·Apple 로그인이 연결되거나(`POST /auth/link/{provider}`) 이메일·비밀번호 로그인이 더해지면(`POST /auth/link/email/complete`, 본문 "이메일·비밀번호 로그인이 연결됐어요…") 그 계정에 `social_identity_linked`(targetType `system`, 딥링크
`/my/settings`)를 남긴다 — 보안 알림이라 알림 설정과 무관하게 항상 남고, 알림함 행은 연결과 같은 트랜잭션 안에서 만든다(푸시·실시간 전달은 커밋 뒤).
로그인 수단을 직접 떼면(`POST /auth/identities/unlink`) 그 계정에 `social_identity_unlinked`(targetType `system`, 딥링크 `/my/settings`, 본문 "{카카오|Apple|이메일·비밀번호|네이버} 로그인이 해제됐어요. 다른 기기는 로그아웃됐어요…")를 같은 방식으로 남긴다 — 해제와 같은 트랜잭션에서 만들고 알림 설정과 무관하다. 해제한 수단을 다시 연결하면 `social_identity_linked` 가 다시 남는다(되살린 행은 id 가 같아 `businessKey` 에 시각을 덧붙인다).
로그인한 계정의 이메일이 새 주소의 인증을 거쳐 바뀌면(`PATCH /me/profile` + `emailChangeToken`, [계정 이메일 변경](./users.md#계정-이메일-변경)) 그 계정에 `email_changed`(targetType `system`, 딥링크 `/my/settings`, 본문 "이메일이 ab***@example.com(으)로 바뀌었어요. 본인이 아니라면 고객센터로 문의해 주세요.")를 같은 방식으로 남긴다. 주소는 앞 두 글자만 남기고 가려서 싣는다. 이메일을 지우는 저장에는 남기지 않는다.
운영자가 계정에서 휴대폰 번호를 해제하면(`POST /admin/users/:userId/phone/release`) 그 계정에 `phone_released_by_operator`(targetType `system`, 딥링크 `/my/phone-verify`, 본문 "운영자가 이 계정의 휴대폰 번호를 해제했어요…")를 같은 방식으로 남긴다. 번호는 본문에 싣지 않는다.

팀 초대를 받으면 `team_invitation_received`(targetType `team`, targetId는 팀 id)를 emit하고 딥링크는 팀 상세가
아니라 수락·거절을 하는 `/my/invitations`다. 딥링크는 알림 생성 시 `V1Notification.deepLink`에 저장되므로
이미 만들어진 알림은 바뀌지 않는다.

팀이 해체(보관)되면 `team_dissolved`(targetType `team`, targetId 팀 id, 딥링크 `/teams/:teamId` = 해체된 팀 읽기 전용
화면, `teamEnabled` 게이팅)를 팀원(해체한 본인 제외)과 대기 중이던 가입 신청자에게 한 번 보낸다. 제목 "팀이 해체됐어요",
팀원 본문 `"팀명" · 지난 기록은 그대로 남아요.` — 자세한 범위는 [Teams](./teams.md) "팀 해체(보관)·복구".

초대를 수락·거절·취소하면 **그 초대의** 미열람 `team_invitation_received` 알림(딥링크 `/my/invitations`, 초대가
보내진 시각 이후에 만들어진 것)만 읽음 처리하고 결과에 맞게 바꾼다 — 같은 팀의 옛 초대 알림은 건드리지 않는다.
수락은 "팀 초대를 수락했어요 · "팀명" 멤버가 됐어요."(팀 상세), 거절은 "팀 초대를 거절했어요"(공개 팀 상세),
취소는 "팀 초대가 취소됐어요"(팀 상세) — 셋 다 딥링크가 `/teams/:teamId` 로 옮겨 가 빈 초대함으로 가지 않는다.
알림 갱신 실패는 로그만 남기고 수락·거절·취소 응답을 바꾸지 않는다.

일반 팀매치 완료 알림 `team_match_completed`는 후기 작성 화면(`/my/reviews/team_match/:id`)으로 연결되므로 수신자를
후기 작성 자격과 같은 판정으로 거른다 — 명단(계정 연결 참가자 1명 이상)이 있는 사이드는 명단에 있는 팀장·매니저만 받고,
명단이 없는 사이드는 팀장·매니저 전원이 받는다. 리그 `league_team_match_completed`·대회 `tournament_match_completed`
결과 확정 알림의 수신자·문구는 아래 "경기 알림 수신자·문구"를 따른다.

## 경기 알림 수신자·문구 (Task 180 G7)

수신자는 **발송 시점의 명단**으로 계산한다 — 그 사이 명단에서 빠진 선수, 팀을 나간 사람, 비팀원은 받지 않는다.
팀장·매니저는 `V1TeamMembership.role` 이 `owner`·`manager` 인 활성 멤버다.

| 알림 | 수신자 | 제목 / 본문 | 딥링크 |
|---|---|---|---|
| 경기 일정 `competition_fixture_scheduled` · `competition_fixture_changed` | 일정이 정해지거나 바뀐 경기의 두 팀 — 팀장·매니저 + 참가 명단의 활성 팀원 | `(대회·리그명) 경기 일정이 정해졌어요` / `…이 바뀌었어요` · `9/30 (수) 01:10 · vs (상대) · (장소) · 외 N경기` | 공개 경기 상세 |
| 경기 전날 `game_day_before_reminder` | 출전자(대회·리그 팀장·매니저는 기존 "명단 확인"을 받으므로 제외) | `9/30 (수) 01:10 경기가 있어요` / `vs (상대) · (장소).` | 공개 경기 상세 |
| 킥오프 2시간 전 `game_kickoff_reminder` | 출전자 + 팀장·매니저 | 2시간 뒤 경기가 시작돼요 / `01:10 vs (상대) · (장소). 지금 출전 명단에 있어요.` — 출전자가 아닌 팀장·매니저는 마지막 문장 없음 | 공개 경기 상세 |
| 리그 결과 확정 `league_team_match_completed` | 팀장·매니저 + 그 공식 결과의 출전자 | 경기 결과가 확정됐어요 / `승리 · 마포 FC 2 : 1 합정 유나이티드. 내 기록 1골이에요. ((리그명) N주차)` | `/team-matches/:id/result` |
| 대회 결과 확정 `tournament_match_completed` | 〃 | 대회 경기 결과가 확정됐어요 / `승리 · 홈 2 : 1 원정. 내 기록 1골이에요. ((대회명) · (경기 이름))` (개인 기록은 골·도움이 있는 출전자에게만) | `/tournaments/:id/matches/:teamMatchId` |
| 대회 결과 정정 `tournament_match_result_corrected` | 〃 (정정된 공식 결과의 출전자 기준) | 대회 경기 결과가 정정됐어요 / `승리 · 홈 2 : 1 원정. ((대회명) · (경기 이름))` — 정정된 스코어 (+ 개인 기록) | `/tournaments/:id/matches/:teamMatchId` |
| 토너먼트 진출 `tournament_finals_advanced` | 진출한 팀의 팀장·매니저(활성) | 토너먼트에 진출했어요 / `"(대회명)" · (토너먼트 이름) · N번 시드로 진출했어요. 대진표에서 첫 경기를 확인해 보세요.` — 정규리그+N개 토너먼트에서 운영자가 진출팀을 확정(`PUT …/multi-finals/assignment`)할 때, 이번에 새로 들어간 팀에만 한 번(같은 명단 재확정·순서만 바뀐 경우는 보내지 않음). 대회 알림 설정(`activityEnabled`) | `/tournaments/:id/bracket` |
| 출전정지 `player_suspension_notice` | 그 팀의 팀장·매니저 + 그 대회·리그의 대회 총괄(활성 배정). 설정은 팀 경기 알림(`teamMatchEnabled`) | 다음 경기에 못 뛰는 선수가 있어요 / `(대회명) · (팀) 다음 경기(11/14 (토) 18:00 vs (상대))에 출전할 수 없는 선수: 김도윤(퇴장 1회), …` | `/teams/:teamId/games/:gameId/roster` (다음 경기 게임이 아직 없으면 `/teams/:teamId/game-rosters`) |
| 경고 임박 `player_suspension_warning` | 〃 | 경고 한 장이면 정지인 선수가 있어요 / `… 경고 임박 선수: 박서준. 이번 경기에서 경고를 받으면 다음 경기부터 출전정지예요.` | 〃 |

- 경기 일정 알림은 운영자 한 번의 조작에서 한 사람에게 한 건이다 — 한 사람의 변경 경기가 여러 개면 가장 이른 경기를 싣고 `외 N경기`를 붙인다. 참가 명단에 든 팀장·매니저도 한 건만 받는다.
- 시각이 없는 경기, 지난 경기, 취소·삭제된 경기, 같은 값을 다시 저장한 경기, 일정과 무관한 팀은 경기 일정 알림을 받지 않는다. 정규 대회는 대진표가 공개된 뒤에만 보내고(공개하는 순간 전체 일정을 한 번에 알린다), 정규 리그는 만들고 고치는 즉시 보낸다. 설정 축은 팀 경기 알림(`teamMatchEnabled`)이다.
- 정규 대회의 대진 편집(경기 생성·수정, 조 안 팀 교환, 슬롯 배정·무작위 채우기, 조 리그 생성·교체, 일괄 시각 수정, 운영 보드 필드 배정·필드 이름 동기화로 바뀌는 장소, 단계 계획 편성·무작위 배정·풀 경기 추가·6강 결승 직행 선택, 결선 진출팀·조 순위 채우기·크로스 조 라운드 배정, 부전승 위치 이동·부전승 지정, 6강 진출 결정)은 대진표가 공개된 뒤에만 이 알림을 보내고, 초안 상태의 편집은 보내지 않는다. 단계 계획의 자동 진행(`STAGE_AUTO_ADVANCE`)은 워커가 같은 트랜잭션에서 보낸다. 이전 경기 결과로 다음 경기의 팀이 정해지는 진출은 워커가 공식 결과를 반영할 때 보낸다 — 한 팀만 정해졌으면 그 팀에게만(상대 표시 없이), 상대까지 정해지면 두 팀 모두에게 새 상대로 다시 보낸다. 진출 알림은 그 경기의 현재 일정과 팀을 알리므로 `competition_fixture_scheduled` 로 가고, 결과를 되돌려 진출이 걷히거나 바뀌어도 걷힌 팀에게는 따로 알리지 않는다. 6팀 방식의 준결승·결승 진출도 같은 경로다. 시각이 없는 경기를 만들거나 구조만 바꾸는 단계(대진 템플릿 적용·단계 생성·구조 수정·경기 복구)는 시각이 없어 알릴 일정이 없고, 신청 해제로 슬롯이 비는 경우와 결과 무효화·필드 배정 해제·장소 가져오기는 팀이 빠지거나 알릴 새 일정이 없는 변경이라 남은 상대 팀에게도 알리지 않는다.
- 예약 공개(`bracketPublishScheduledAt`)는 시각이 지나면 조회 시점에 공개로 판정된다. 그 시각에 전체 일정을 한 번 알리는 아웃박스 작업(`BRACKET_PUBLISH_NOTICE`, 키 `bracket-publish-notice:{대회}:{예약 시각}`)을 예약을 거는 트랜잭션에서 함께 만들고, 실행 시점에 대회 행을 잠그고(같은 값 쓰기) 여전히 그 예약 시각을 갖고 있을 때만 보낸다 — 예약을 바꾸거나 취소하거나 즉시 공개했으면 옛 작업은 아무것도 보내지 않고 끝난다. 워커가 쓰는 알림 행의 중복 방지 키는 `fixture-schedule:{대회}:{일정 요약}:{수신자}` 라서 같은 상태를 다시 처리해도 한 번만 남는다. 밤(21~09시)에는 알림함에만 남기고 푸시는 그 밤이 끝나기 전에 시작하는 경기만 보낸다.
- 확정된 대회 경기 결과를 정정해 다시 확정하면 `tournament_match_result_corrected` 가 정정 리비전마다 수신자당 한 번 간다(완료 알림과 별개 — 이미 완료 알림을 받은 사람도 받는다). 리그 대진·친선은 정정해도 다시 알리지 않는다.
- 출전정지·경고 임박 알림(MD-QA #191)은 경고·퇴장 정지 규정이 켜진 대회·리그에서 공식 결과가 확정되거나 정정될 때 그 두 팀의 **다음 경기**(아직 시작하지 않은 가장 이른 경기)를 기준으로 판정해 보낸다. 팀마다·리비전마다·수신자마다 한 번(`player-suspension:{리비전}:{팀}:{종류}:{수신자}`)이고, 해당 선수가 없으면 보내지 않는다. 정정으로 판정이 바뀌어도 이미 보낸 알림은 거두지 않고 정정 리비전마다 새로 계산해 보낸다. 친선 경기와 규정이 없는 대회·리그는 보내지 않는다.
- 시각은 KST 날짜·요일·시각으로 쓰고 "내일" 같은 상대 표현을 쓰지 않는다. 와/과는 상대팀 이름의 받침으로 고른다.
- **출전자**: 대회·리그는 계산된 경기 명단(참가 명단 − 조정 − 결장 − 출전정지), 친선 팀매치는 최신 참석명단이
  제출(SUBMITTED·LOCKED)된 경우 그 명단. 참석명단을 아직 안 낸 친선 사이드는 킥오프 알림을 보내지 않는다(팀장·매니저는
  참석명단 최종 확인 알림을 받는다).
- 경기 전 알림은 라인업 리마인더 워커(15분 스캔)가 보낸다. 전날 알림은 내일(KST) 경기에 대해 09시 이후 첫 스캔이, 킥오프 알림은
  킥오프 2시간 전부터 30분 안의 스캔이 보낸다. **2시간 전 시각이 21~09시(KST)면 보내지 않는다.** businessKey
  `game-day-before:{gameId}:{startAtMs}:{userId}` · `game-kickoff:{gameId}:{startAtMs}:{userId}` 로 (경기 일정, 수신자)당 한 번이다 — 경기를 옮기면 새 시각으로 다시 보낸다.
- 수신 설정은 "경기·대회"(`teamMatchEnabled`)를 따른다. 기존 팀장·매니저 "명단 확인"·참석명단 알림은 `teamEnabled` 그대로다.
- 공개 경기 상세: 대회는 `targetType=tournament`, targetId `{tournamentId}:{teamMatchId}` → `/tournaments/:id/matches/:teamMatchId`,
  리그·친선은 `targetType=team_match` → `/team-matches/:id`(리그 대진은 리그 경기 상세로 redirect).
- **결과 확정**(리그·대회만, 친선 팀매치 완료 알림은 그대로): 공식 결과 참가자 행이 있는 사람이 출전자다 — 명단에서 빠져
  결과 행이 없는 선수, 확정 시점에 팀을 나간 출전자, 계정이 없는 참가자는 받지 않는다. 승패는 받는 사람 팀 기준이고
  (승부차기로 갈리면 `(승부차기 3 : 4)` 를 붙이고 그 결과로 판정), "내 기록 N골 M도움이에요." 는 골·도움이 있는 출전자에게만 붙는다.
  본문은 `승패 · 홈 N : M 원정. 내 기록 …이에요. (경기명)` 순서다 — 알림함 카드(2줄)와 푸시 잠금화면은 앞부분만 보이므로 결과·점수·내 기록을 앞에 두고, 길어지기 쉬운 경기명은 괄호로 맨 뒤에 둔다. 일반 팀매치 완료 알림도 같은 문장 뒤에 후기 안내가 붙는다.
  경기명은 리그 `(리그명) N주차`(경기일 순번), 대회 `(대회명) · (경기 이름)` — 경기 이름은 화면과 같은 `competitionMatchLabel`
  규칙(조별 `A조 · 조별리그 2라운드`, 조 없는 결선 `4강`, 결선 2차전 `4강 2차`). businessKey
  `team-match-completed:{teamMatchId}:{userId}` · `tournament-fixture-completed:{teamMatchId}:{userId}` 로 정정 재확정에도 한 번이다.
  수신 설정은 리그 `teamMatchEnabled`, 대회 `activityEnabled`(기존 축 유지). 대회 결과 알림의 targetId 는 대회 id 에서
  `{tournamentId}:{teamMatchId}` 로 바뀌었다(딥링크는 같다).

## 개인 매치 전날 알림 (Task 20261219 P1-1)

개인 매치(`/matches`)에는 사건 알림 외에 시간 기반 알림이 하나 있다. 팀 경기 전날 알림과 같은 라인업 리마인더 워커(15분 스캔)가 보낸다.

| 알림 | 수신자 | 제목 / 본문 | 딥링크 |
|---|---|---|---|
| 매치 전날 `match_day_before_reminder` | 내일(KST) 시작하는 매치의 호스트(직접 뛰지 않아도 포함)와 확정(`active`) 참가자 | `8/28 (금) 19:00 매치가 있어요` / `(매치 제목) · (장소)` — 장소가 비어 있으면 제목만 | `/matches/:matchId` |

- 취소·종료·보관·삭제된 매치에는 보내지 않는다. 신청 대기·거절·철회·내보냄·노쇼 참가자는 확정 참가자가 아니라 받지 않는다. 보류(`on_hold` — 마감이 지났는데 인원이 모자라 호스트가 진행을 확정하지 않은 매치)도 뺀다. 호스트가 진행을 확정하거나 정원이 차면 다음 스캔부터 대상이다.
- 전날 알림은 내일(KST) 매치에 대해 09시 이후 첫 스캔이 보낸다. 야간(21~09시 KST) 스캔은 건너뛴다. 늦게 확정된 참가자는 같은 날 다음 스캔에서 받는다.
- businessKey `match-day-before:{matchId}:{startAtMs}:{userId}` 로 (매치 일정, 수신자)당 한 번이다 — 매치 시각을 바꾸면 새 시각으로 다시 보낸다.
- 수신 설정은 "경기·대회" 묶음의 개인 매치 축(`matchEnabled`)을 따른다. 팀 경기 알림 축(`teamMatchEnabled`)과 별개다.

## 팀·라인업 사건 알림 (Task 180 H1)

사건마다 한 건이 기본이다. 수신자는 발송 시점의 역할·명단으로 계산하고, 일으킨 본인은 받지 않는다. 문구 조사는 "님이·팀이"로 고정한다.

| 알림 | 수신자 | 제목 / 본문 | 딥링크 |
|---|---|---|---|
| `team_manager_assigned` · `team_manager_revoked` | 바뀐 본인 | 매니저가 되었어요 / 매니저에서 멤버로 바뀌었어요 · `"팀명" · …` | 팀 상세 |
| `team_owner_received` · `team_owner_changed` | 새 팀장 · 나머지 매니저(넘긴 본인 제외) | 팀장이 되었어요 / 팀장이 바뀌었어요 · `"팀명" · 새 팀장은 ○○님이에요.` | 새 팀장 `/teams/:id/members`, 나머지 팀 상세 |
| `team_membership_removed` | 내보내진 본인(이유 없음) | 팀에서 제외됐어요 / `"팀명" · 이 팀의 일정과 채팅은 더 볼 수 없어요.` | 공개 팀 상세 |
| `team_member_left` | 팀장·매니저 | ○○님이 팀을 나갔어요 / `"팀명" · 지금 멤버는 N명이에요.` | `/teams/:id/members` |
| `team_invitation_declined` | 초대한 사람 | ○○님이 초대를 거절했어요 | `/teams/:id/invite` |
| `team_recruitment_ending` | 팀장·매니저(워커) | 팀원 모집이 3일 뒤 끝나요 / `"팀명" · 계속 모집하려면 운영 메뉴에서 30일 연장해 주세요.` | 팀 상세 |
| `team_recruitment_closed` | 팀장·매니저(워커) | 팀원 모집이 끝났어요 / `"팀명" · {끝난 이유}`(30일 지남·정원 마감·가입 닫힘) | 팀 상세 |
| `team_absence_attendance_changed` | 결장하는 본인(워커, 결장 기간마다 한 번 — 등록할 때, 예전에 등록된 결장은 처음 반영될 때) | 결장 기간이라 불참으로 바뀌었어요 / `"팀명" · 결장 기간 {기간}에 참석으로 답한 일정 {n}개가 불참으로 바뀌었어요.` 바뀐 참석이 없으면 보내지 않는다 | 팀 일정 |
| `team_absence_lineup_notice` | 팀장·매니저(결장자 제외, 워커) | 매치 명단에 결장 선수가 있어요 / `"팀명" · {이름}님의 결장 기간 {기간}에 이미 낸 매치 명단이 {n}개 있어요. 명단은 그대로예요.` | 가장 이른 그 매치의 참석명단 |
| `team_join_application_received` | 팀장·매니저 — **팀별 한 줄** | ○○님이 가입을 신청했어요 → 두 건 이상 `가입 신청 N건이 기다려요` / `"팀명" · ○○님 외 N명 · 승인하거나 거절해 주세요.` | `/teams/:id/members?tab=requests` |
| `team_invitation_accepted` | 초대한 사람 — **안 읽은 동안 한 줄** | ○○님이 초대를 수락했어요 → `○○님 외 N명이 초대를 수락했어요` / `"팀명" 멤버가 됐어요.` | 팀 상세 |
| `team_schedule_created` | 활성 멤버(만든 사람 제외) | 새 일정이 올라왔어요 / `"팀명" · 제목 · 10/6 (화) 19:00. 참석 여부를 알려 주세요.` · 투표 없이 바로 짠 팀 내 경기는 팀 내 경기 일정이 추가됐어요 / `"팀명" · 10/6 (화) 19:00. 팀 편성을 확인해 주세요.` | 일정 상세(바로 짠 경기는 팀 내 경기 상세) |
| `team_schedule_cancelled` | '불참' 응답자·취소한 본인을 뺀 활성 멤버 + 승인된 용병(공개 일정일 때만) | 일정이 취소됐어요 / `"팀명" · 제목(10/6 (화) 19:00) · 취소 사유` | 일정 상세 |
| `team_schedule_changed` | '불참' 응답자·고친 본인을 뺀 활성 멤버(비공개 일정은 팀장·매니저만) + 승인된 용병(공개 일정일 때만). 시작·종료 시각이나 응답 마감이 바뀌거나 장소가 바뀌고(일정 수정, 팀 내 경기의 `…/vote`·`…/place`. 일정 없이 만들어진 옛 경기는 보내지 않는다) 새 종료 시각이 아직 안 지났을 때만 | 일정이 바뀌었어요 / `"팀명" · 제목 · 10/6 (화) 19:00 → 21:00. 참석 여부를 다시 확인해 주세요.`(끝 시각만 바뀌면 `종료 10/6 (화) 21:00 → 22:00`, 응답 마감이 바뀌면 `응답 마감 …` 문장을 덧붙이고 마감만 바뀌면 그 문장만, 응답이 이미 마감된 일정에는 `참석 여부를 다시 확인해 주세요.` 를 붙이지 않는다. 마감을 없애면 `응답 마감이 없어졌어요`, 장소가 바뀌면 `장소 …`(비우면 `장소 미정`)를 덧붙인다) | 일정 상세 |
| `team_match_application_received` | 호스트 팀 팀장·매니저 | ○○ 팀이 팀매치를 신청했어요 / `"우리 팀명" · 친선 팀매치 · 일시 · 승인하거나 거절해 주세요.` | `/team-matches/:id` |
| `admin_team_match_application_received` | 플랫폼 모집을 만든 운영자(지금도 활성 owner·ops일 때), 아니면 활성 owner·ops 전원. 신청한 본인은 제외. 리그·대회 연결 매치 제외. `businessKey` `tm-app-admin:{신청 상태 변경 로그 id}:{수신자}` 로 중복 방지 | 새 팀매치 신청이 왔어요 / `신청 팀 → 모집 제목` | `/admin/team-matches/:id` |
| `team_match_lineup_included` | 제출된 친선 참석명단의 선수(지금도 활성 팀원) | 참석명단에 올랐어요 / `"팀명" · vs 상대팀 · 일시 · 장소` | `/team-matches/:id` |

- **몰림 줄**: 가입 신청 줄은 `businessKey` `team-join-pending:{teamId}:{userId}`, 초대 수락 줄은
  `team-invite-accepted:{teamId}:{inviterId}:{첫 수락 ms}:{invitationId}` 로 찾는다(스키마 변경 없음). 새 건은 줄을 맨 위로
  올리고(createdAt 갱신) 읽은 줄이면 다시 안 읽음 + 푸시, 안 읽은 동안의 추가분은 문구만 바꾸고 푸시하지 않는다. 가입 신청을
  처리하면 남은 대기 건수로 지금 팀장·매니저의 줄을 다시 쓰고, 0건이면 줄을 읽음으로 둔다.
- **참석명단 포함**: 경기·사람당 한 번(`lineup-included:{gameId}:{userId}`) — 다시 제출하면 새로 오른 사람만 받고 빠진 사람에게는
  보내지 않는다. 킥오프 2시간 안에 제출하면 킥오프 알림 키(`game-kickoff:…`)로 써서 뒤이은 킥오프 알림과 한 건으로 합친다.
  첫 기록 뒤 늦게 추가된 선수(`POST /team-matches/:id/lineup/late-additions`, 게스트 제외)는 추가할 때 **그 사람에게만** 한 번 간다 —
  outbox 키 `team-match-lineup-included:{lineupId}:{userId}`, payload `{ lineupId, userId }`(제출본에 원래 있던 선수는 이때 받지 않는다).
- **발송 경로**: 일정 생성·취소·시간 변경과 참석명단 포함은 같은 트랜잭션의 outbox 행(`SCHEDULE_CREATED_NOTIFICATION`·
  `SCHEDULE_CANCELLED_NOTIFICATION`·`SCHEDULE_CHANGED_NOTIFICATION`·`TEAM_MATCH_LINEUP_INCLUDED_NOTIFICATION`)을 게임 운영 워커가 받아 쓴다(실시간 소켓 이벤트 없음 — 목록 polling 으로 보인다).
- **밤(KST 21~09시)**: `NotificationsService` 를 거치는 팀(`teamEnabled`)·경기(`teamMatchEnabled`) 사건 알림은 알림함 행만 남기고 푸시하지 않는다(아침에 몰아 보내지도 않음).
  그 밤이 끝나기(다음 9시) 전에 시작하는 일정·경기에 관한 알림은 밤에도 푸시한다.
  `WebPushService.sendToUser` 를 직접 부르는 경기 결과 확정(리그·팀매치)·출전정지·경고 임박·기록 연결(승인 요청·승인·거절·만료) 알림은 이 보류를 받지 않고 밤에도 푸시한다.
  설정 화면의 안내 문장(`NotificationSettingsPageClient`)이 이 목록을 그대로 말하므로, 직접 푸시하는 경로를 더하거나 빼면 문장도 같이 고친다.
- **참석명단 미제출 안내**(팀장·매니저, `teamEnabled`): 킥오프 2시간 전 알림의 시각이 밤이면 밤이 시작되기 전 마지막 스캔(20:45~21:00)에
  앞당겨 보내고(본문에 킥오프 일시), 그 뒤에 잡힌 경기면 알림함에만 남긴다. 킥오프 시각이 지나도 미제출이면 `경기 시간이 됐어요 — 참석명단을 제출해 주세요`
  를 한 번 보낸다(밤이면 알림함만). 같은 스캔이 어느 경기·팀에 킥오프 2시간 전 안내(앞당긴 것 포함, 이미 보냈으면 키 중복으로
  건너뛰는 것 포함)를 내면 그 경기는 그날의 일일 안내(`팀 매치 참석명단을 확인해 주세요`)에서 빠진다 — 한 사건에 카드 한 장.

## 대관 알림 (`rental_*`)

`rental_request_received`·`rental_booking_confirmed`·`rental_booking_withdrawn` 은 구장주에게 가고 `/rentals/owner` 로 연다.
`rental_approved`·`rental_rejected`·`rental_cancelled`·`rental_expired`·`rental_turn`·`rental_overlap` 은 예약자에게 가고
`/rentals/bookings/:id` 로 연다. 모두 `importantEnabled` 설정을 따른다. 계약: [rental](./rental.md)

## Delivery Architecture

```text
V1Notification
  -> browser subscriptions: Web Push/VAPID
  -> android devices: Teameet API -> Google OAuth -> FCM HTTP v1
  -> ios devices: Teameet API -> APNs HTTP/2
```

- 네이티브 기기는 서버 환경과 사용자로 한 번 조회한 뒤 플랫폼별 adapter에 분배한다.
- 한 채널의 장애는 다른 채널 전송을 취소하지 않는다. 실패는 로그와 delivery metadata로 드러나며 알림 row 자체는 유지된다.
- 성공은 `lastSuccessAt`을 갱신한다. 영구 token 오류는 row를 revoke하고, 일시 오류는 `failureCount`와 `lastFailureAt`을 갱신한다.
- 토큰, FCM OAuth access token, APNs provider token과 private key는 응답 또는 로그에 남기지 않는다.

### Android / FCM HTTP v1

- API 설정: `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` 세 값이 모두 없으면 Android 푸시만 비활성화한다.
- 일부만 설정됐거나 service-account email/project/environment가 어긋나면 API 기동을 실패시킨다.
- API가 RS256 service-account JWT를 만들고 `firebase.messaging` scope의 단기 OAuth access token으로 교환해 캐시한다. `firebase-admin`은 사용하지 않는다.
- FCM HTTP v1은 토큰당 한 요청을 보내며 동시 요청 수는 50으로 제한한다.
- `UNREGISTERED`, `SENDER_ID_MISMATCH`는 영구 오류로 revoke한다. 401은 OAuth token을 폐기하고 한 번만 재발급·재시도한다. 나머지는 일시 오류로 기록한다.
- Android 앱의 `firebase-messaging` 의존성은 OS transport와 registration token 수신 때문에 유지한다. 비즈니스 라우팅과 발송 판단은 Firebase Console이나 앱이 아니라 Teameet API가 담당한다.

### iOS / direct APNs

- API 설정: `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_BUNDLE_ID`, `APNS_PRIVATE_KEY` 네 값이 모두 없으면 iOS 푸시만 비활성화한다.
- 일부만 설정됐거나 bundle ID와 서버 환경이 어긋나면 API 기동을 실패시킨다.
- API가 provider JWT를 만들고 APNs gateway와 HTTP/2로 직접 통신한다. iOS 앱과 서버 모두 Firebase iOS SDK를 사용하지 않는다.
- 앱이 보고한 `apnsEnvironment`가 틀리거나 없으면 반대 gateway 재시도로 실제 환경을 찾고 성공한 환경을 저장할 수 있다.
- `Unregistered`, `BadDeviceToken`, `DeviceTokenNotForTopic`은 영구 오류로 revoke하며, provider-token 오류는 안전한 조건에서 갱신·재시도한다.

## Frontend Mapping Notes

- `useNotifications`: 30초 polling + focus/reconnect refetch, WebSocket event 뒤 backfill
- `useMarkNotificationRead` / `useMarkAllNotificationsRead`: optimistic update + rollback
- `useNotificationPreferences`: `staleTime: 0`, mount/focus refetch

## Edge Cases

- 다른 사용자의 알림 읽음 요청은 `403`이다.
- VAPID가 없으면 Web Push만 비활성화되며 네이티브 adapter는 독립적으로 동작한다.
- Alpha와 production은 DB environment, Android application ID/Firebase project, iOS bundle ID/APNs topic을 분리한다.
- 알림 preference row가 없어도 UI는 위 기본값으로 정상 초기화해야 한다.
- 읽음 처리와 route 이동이 경쟁하지 않도록 알림 탭은 먼저 안전한 navigation 의도를 보존해야 한다.

## Source References

- `apps/v1_api/src/notifications/notifications.controller.ts`
- `apps/v1_api/src/notifications/push-device.controller.ts`
- `apps/v1_api/src/notifications/notifications.service.ts`
- `apps/v1_api/src/notifications/web-push.service.ts`
- `apps/v1_api/src/notifications/fcm-push.service.ts`
- `apps/v1_api/src/notifications/fcm-access-token-provider.ts`
- `apps/v1_api/src/notifications/apns-push.service.ts`
- `apps/v1_api/src/notifications/push-device.service.ts`
- `apps/v1_api/src/notifications/dto/push-device.dto.ts`
- `apps/v1_web/src/hooks/use-v1-push-registration.ts`
- `apps/v1_web/src/lib/native-push.ts`

## Cancelled team-match destination (2026-10-13)
New `team_match_cancelled` notifications link to `/team-matches`, because cancelled team-match details now return 404 for users. The cancellation body can explain the operation, but its CTA must not navigate to the removed entity. Existing notification records are not deleted or rewritten by this change.

- Public league notification detail links use `/tournaments/:id?kind=league` (the kind query preserves the league icon/category) (2026-10-14). Historical `/league-matches/:id` and `/leagues/:id` links redirect to the same detail; fixture and API routes retain their existing paths.
