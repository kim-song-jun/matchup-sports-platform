# Task 20261220: 채팅 공유 카드 v2 (서버 계약부터)

Status: In Progress (PR1~PR3 머지 · PR4 팀 방 참석 응답 리뷰 중)
**Owner**: Planning team → backend-data-dev (PR1) → frontend-ui-dev (PR2)
**Created**: 2026-12-20

## Context
채팅 공유 카드는 일정·매치 두 종류를 「보낼 때 스냅숏」으로만 보여 준다(Task 181 ②). 그래서 마감·취소된 매치도 모집 중처럼 보이고, 팀 매치·팀은 카드로 보낼 수 없으며, 카드가 가리키는 대상이 바뀌어도 채팅에서는 알 수 없다. 12-20 보안 수정(#2829)으로 팀 일정 카드는 읽을 때 방 청중 규칙으로 가려지지만 그 코드는 `ChatService` 안에 흩어져 있다.

## Goal
카드의 제목·장소 같은 스냅숏은 그대로 두고, 상태·인원·마감·일시·보는 사람 칩은 읽을 때 종류별로 묶어 덧입히며(`ShareCardOverlay`), 보낼 때 열람 확인은 한곳(`ShareCardResolver`)으로 모은다. PR1 은 서버 계약과 4종(일정·매치·친선 팀 매치·팀)만 한다.

## Original Conditions (must all be satisfied)
- [x] 저장은 v2 스냅숏(JSONB, 마이그레이션·스키마 변경 없음), 상태는 읽을 때 덧입힌다. `v` 가 없는 옛 행도 읽는다.
- [x] 결정 Q1: PRIVATE 일정은 팀 방에도 보낼 수 없고, 이미 저장된 PRIVATE 카드는 팀장·매니저가 아닌 읽는 사람에게 가린다.
- [x] 결정 Q2: 마감도 한 줄로 접는다 — 접힘 = 마감·만료·취소·회수·볼 수 없음.
- [x] #2829 가 넣은 것(방 청중 가림·손상 스냅숏 일반 문구·신고 스냅숏·팀 일정 알림 무제목·전화번호 가림·방 목록 미리보기)을 그대로 유지하고 옛 함수는 같은 PR 에서 지운다.
- [x] 읽기 질의 상한: 카드가 있는 페이지에 종류별 한 묶음, 메시지 수와 무관(Prisma 호출 ≤ 9). 카드가 없는 페이지에는 0.
- [x] `chat:message` 소켓·POST 응답은 방 기준 스냅숏(per-reader 값 없음)이고, 웹이 목록을 다시 받아야 하는 신호는 `shareCard.live === null`.
- [x] (PR2) 웹 카드 컴포넌트·접힌 줄·피커 4탭.
- [x] (PR3) 주소 해석·4종 추가.
- [x] (PR4) 팀 방 참석 응답 — 결정 D1=C(팀 방의 팀 일정 카드에만, 내부 기능 공유 카드는 카톡·인스타 벤치마크).

## User Scenarios
### Scenario 1: 팀 매치·팀 카드 보내기
As a 팀원, I want to 팀 매치나 팀 카드를 채팅방에 보내 so that 받는 사람이 눌러 바로 그 화면을 열 수 있다.

Steps:
1. + 패널에서 팀 매치 또는 팀을 고른다.
2. 서버가 보내는 사람 기준으로 그 대상이 상세 화면에서 열리는지 확인하고 카드를 저장한다.

Expected result: 취소·삭제·리그/대회 경기·정지 팀은 400(존재를 드러내지 않는 같은 문구), 해체된 팀은 보낼 수 있다.

### Scenario 2: 읽을 때 지금 상태
As a 받는 사람, I want to 카드가 마감·취소된 것을 알아보고 싶다 so that 이미 끝난 매치를 누르지 않는다.

Expected result: 상태는 `open · closing_soon · closed · matched · live · ended · scheduled · cancelled · dissolved · unavailable`, 접힌 상태는 한 줄.

## Test Scenarios
### Happy path
- [x] 네 종류 상태 표(매치 11·팀 매치 7·팀 4·일정 3), 보는 사람 칩, 이미지(커버·로고·같은 출처만).
### Edge cases
- [x] 청중 행렬(보임 5 · 가려짐 6) 변이 점검 — 청중 규칙 7곳 변이가 모두 실패한다.
- [x] 옛 `/team-matches/:id` 경로의 대회·리그 재작성, 용병 모집 청중, lite 모드.
- [x] 페이지 크기 불변(3개 대 30개 페이지의 Prisma 호출 수 동일, 9 이하).
### Error paths
- [x] 취소·삭제 팀 매치, 리그·대회 경기, 정지·없는 팀, 알 수 없는 kind 는 400 `share`.
### Mock data updates needed
- [x] `ChatService` 생성자·테스트 모듈에 `ShareCardResolver`·`ShareCardOverlay` 추가, 공유 카드 mock 행에 `sport`·`startAt`·`state` 칸 추가.
- [x] (PR2) `apps/v1_web/src/test/msw/` 채팅 카드 핸들러·타입(`chat-share-cards.ts`).

## Parallel Work Breakdown
### Backend
- [x] PR1: `share-cards/{types,snapshot,state,resolve,overlay}`, `chat.service` 위임, DTO pickable 4종, 공개 판정 추출(`teamMatchPublicWhere`·`publicTeamWhere`), 문서·통합 스펙.
- [x] PR3: 주소 해석 + 주소 전용 4종(대회·경기·팀 초대·선수 카드).
- [x] PR4: 팀 방 참석 응답(`rsvp`) — 읽을 때 내 응답·응답 가능 여부(`open`)를 일정 행에 같이 읽고(관계 1문장), 일정 팀 내 역할 1회로 비공개 일정 가림과 응답 칸 판정을 함께 한다(Prisma 호출 13 유지). 쓰기는 기존 `PUT .../attendance/me` 그대로.
### Frontend
- [x] PR2: 카드 컴포넌트·접힌 줄·피커 4탭 — UI 는 「3안 → 선택」이 끝난 결정 페이지(2026-12-20)를 따른다. 머지는 PR1 뒤. 연달아 보낸 둘째 카드는 결정 페이지(M)의 작은 행으로 그린다(명세 4.3 의 「와이드 사진 → 아이콘 머리」 대신).
- [x] PR4w: 팀 일정 카드 안 세 버튼(참석·미정·불참, `aria-pressed`+체크 아이콘, 44px). 누르면 같은 일정 카드를 캐시에서 모두 바로 바꾸고(오래된 쪽 포함), 서버 결과(대기 순번·새 버전)로 맞추며, 실패하면 되돌린다. 낡은 버전·마감·진행 불가 거절은 일정을 다시 읽어 카드를 맞춘다.
- [x] PR3w: 주소로만 만들어지는 4종(팀 초대·대회·리그·경기·선수 카드)을 같은 카드 체계로 그린다. 카드가 붙은 글은 글 말풍선 아래에 카드를 붙이고(글이 주소뿐이면 카드만), 소켓·POST 의 방 기준 스냅숏은 글 메시지여도 다시 읽는다.
### Sequential
- [ ] 머지 후 alpha 실측(상태 전이·청중), 갤러리는 PR2 에서.

## Acceptance Criteria
- [x] Original conditions(PR1 범위) 충족
- [x] 단위 테스트 green(`src/chat`·`src/inquiries`·`src/team*`), `tsc` spec 설정 0, `v1-surface-check` 통과
- [ ] 통합 스펙(CI 전용) green — PR4: `chat-share-rsvp.integration-spec.ts`·`chat-room-reads`(SQL 문장 수 +1)
- [x] 범위 내 tech debt 해결(옛 `presentShareCards`·`scheduleAudiences` 와 서비스 안의 해석 본문 삭제 — 해석은 `ShareCardResolver` 로 옮기고 `ChatService.resolveShareCard` 는 거절을 400 으로 바꾸는 얇은 변환만 남음)
- [x] 보안: 아래 노트
- [x] 스키마 변경 없음 → 마이그레이션·스냅숏 재고정 없음

## PR4 — 팀 방 참석 응답 (결정 D1=C)
- 대상: **팀 방**에서 **그 팀 활성 팀원**이 읽는 `team_schedule` 카드만. 다른 방·비회원·`lite`·방 기준 스냅숏은 `rsvp: null` 이고 「일정 보기」만 남는다. 접힌 상태(취소·볼 수 없음)·이어 보낸 둘째 카드(작은 행)에도 버튼이 없다.
- 서버 `rsvp = { teamId, open, response }`: `open` = 일정 `SCHEDULED` 이고 응답 마감이 지나지 않음(마감과 같은 시각은 아직 열림 — `attendance.service` 의 `<` 비교와 같다). 닫혀도 `response` 는 그대로 줘 내 응답은 계속 보인다.
- 웹: 카드의 `response.version`(첫 응답 0)을 `expectedVersion` 으로 보내는 기존 PUT. 정원이 차면 서버가 `WAITLISTED` 로 돌려주고 카드는 참석 버튼을 누른 채 「참석 대기 N번째」를 말한다. 같은 일정의 답이 나가는 중에 이어서 누르면 마지막 선택만 기억해 두었다가 앞 답이 끝난 뒤 그 새 버전으로 이어서 보낸다(앞 답의 버전을 들고 가면 낡은 버전으로 거절당하므로 동시에 보내지 않는다). 누른 버튼에는 돌아가는 표시와 「응답을 보내고 있어요」 안내가 보인다.
- 실시간: 응답 API 는 소켓 이벤트를 쏘지 않고 카드에 인원 수도 없다 → 다른 사람의 카드는 그 사람의 다음 메시지 읽기에 맞춰진다(이 PR 에서 새 이벤트를 만들지 않는다). 내 화면은 PUT 결과로 카드를 직접 고치고 방 메시지·일정 질의를 무효화한다.
- 오래된 쪽의 카드: 메시지 다시 읽기는 최신 쪽만 서버에서 읽으므로(`olderChatPageFromCache`), 낡은 버전·마감·진행 불가 거절 뒤에는 일정 상세를 직접 읽어 같은 일정 카드를 모두 맞춘다(읽기에 실패하면 되돌린 상태 + 방 다시 읽기). 팀을 떠났거나(`PERMISSION_DENIED`) 일정이 사라진(`NOT_FOUND_OR_ARCHIVED`) 거절은 그 일정의 모든 카드에서 응답 칸을 없애고 방을 다시 읽게 한다(기억해 둔 선택도 보내지 않는다).
- 실패 문구는 카드 안 `role="alert"` 한 줄(기존 일정 응답 버튼과 같은 자리·문구 `mapScheduleErrorMessageUnlessGated`). 하단 토스트는 입력창 위를 덮어 쓰지 않았다.
- alpha 의 응답 쓰기는 사전 승인되지 않았다 → 갤러리는 머지 후 alpha 에서 PUT 을 가로채 찍는다.

## Tech Debt Resolved
- `ChatService` 안에 흩어진 공유 카드 규칙(해석·청중·미리보기)을 한 모듈로 모으고 옛 함수 삭제.
- 팀 매치·팀 공개 조건을 상세 화면과 공유하는 `teamMatchPublicWhere`·`publicTeamWhere` 로 추출.

## Security Notes
- 카드는 읽는 사람이 열 수 있는 것의 부분집합에만 보인다(방 청중 + 대상 공개 조건). 가려진 카드는 제목·일시·장소·이미지·종목·경로(일정 제외)를 내리지 않는다.
- 소켓·POST 카드는 per-reader 값이 없는 방 기준 스냅숏이라 다른 사람 몫이 새지 않는다. 연락처 모양은 제목·장소·보조 줄에서 가린다.
- 이미지는 `/uploads/` 아래 안전한 경로만(`isSafeImageUrl` localUploadsOnly), 카드 경로는 같은 출처 절대 경로만(`//`·백슬래시·공백·제어 문자 거부) 싣는다. 모집 문구 등 대상의 자유 텍스트는 전화번호 모양을 가린다.

## Risks & Dependencies
- `capacity.total` 이 `null` 일 수 있다(목표 인원 없는 팀) — PR2 가 처리한다. `route` 는 늘 문자열이다(지금 웹 번들이 `<Link href>` 로 바로 쓰고, 배포 뒤에도 열려 있는 탭의 옛 번들이 깨지면 안 된다) — 볼 수 없는 카드는 종류별 목록(`/matches`·`/team-matches`·`/teams`)을 가리킨다.
- 다른 팀원 화면의 집계는 실시간으로 바뀌지 않는다(응답 API 는 소켓을 쏘지 않는다) — 다음 조회 때 맞춰진다.
- 통합 스펙·SQL 문장 수 상한은 CI 에서만 돈다(로컬 DB 없음). 로컬에서는 Prisma 호출 수를 단위 테스트로 잰다.
- P5(알림 병합·푸시 outbox)가 `sendMessage` 를 같이 건드린다 — 충돌 시 공유 카드 부분만 취한다.

## Ambiguity Log

| Date | Raised by | Question | Resolution |
|------|-----------|----------|------------|
| 2026-12-20 | planning | Q1 PRIVATE 일정을 팀 방에 | 보내지 못하게, 저장된 카드는 일반 팀원에게 가림 |
| 2026-12-20 | planning | Q2 마감 표시 | 한 줄로 접는다 |
| 2026-12-20 | backend-data-dev | 방 목록 미리보기에도 매치·팀 카드를 읽나 | 읽는다(lite): 본문과 같은 보임 기준, 인원·칩·모집 없음 |
| 2026-12-20 | backend-data-dev | 팀 일정 `unavailable` 의 보조 줄·경로 | 병합된 동작 유지(제목 「팀 일정」, 보조 줄·경로 유지) |
| 2026-12-20 | backend-data-dev | 취소된 친선 팀 매치 | 공개 조건이 취소를 빼므로 `unavailable` |
| 2026-12-21 | backend-data-dev (PR3) | 주소 허용 호스트: 스펙 §3.6 의 고정 목록(운영·alpha) vs `FRONTEND_URL` 하나 | `FRONTEND_URL` 출처와 그 `www` 짝만 인정(스펙보다 엄격). 배포마다 자기 주소만 알아보고 코드에 호스트를 박지 않는다. 설정이 비면 상대 경로만 카드가 된다. 독립 보안 리뷰 확인 |
| 2026-12-21 | backend-data-dev (PR3) | 신고 문의 본문의 초대 토큰 | 신고 `내용:` 줄에도 `maskUrlSecrets` 적용(초대 링크를 신고해도 운영자 화면에 살아 있는 토큰이 남지 않는다). 신고자가 쓴 설명은 그대로 |
| 2026-12-21 | frontend-ui-dev (PR3w) | 주소가 카드가 된 글의 그림: 글 말풍선만 / 카드만 / 둘 다 | 명세 4.3 대로 글 말풍선 아래에 카드를 붙이고, 글이 주소 하나뿐(공백 없는 인쇄 가능 ASCII)이면 카드만. 주소에 한글 조사가 붙어 있으면 서버가 주소를 거기서 끊으므로 글도 남긴다 |
| 2026-12-21 | frontend-ui-dev (PR3w) | 이미 팀원인 사람의 초대 카드 버튼 | 경로가 팀 화면이 아니라 초대 화면이라 「팀 보기」 대신 「자세히 보기」. 만료·회수된 초대와 숨긴 선수 카드는 서버의 `/teams`·`/home` 이 자리표시라 링크 없는 한 줄 |
| 2026-12-21 | backend-data-dev (PR4) | 응답 마감 시각과 같은 순간 | 열림(`attendance.service` 가 `<` 로 거절하므로 같은 값). 단위 테스트가 경계를 고정 |
| 2026-12-21 | backend-data-dev (PR4) | 닫힌 일정에서 내 응답을 계속 줄까 | 준다(`open:false` + `response`) — 카드가 「내 응답: 참석 · 응답이 마감됐어요」를 말할 수 있다 |
| 2026-12-21 | backend-data-dev (PR4) | 일정 팀 역할 질의: 비공개 일정 가림용 운영진 질의를 응답 판정과 따로 둘까 | 한 질의(`teamId`+`role`)로 합쳐 Prisma 호출 13 유지. `lite` 는 비공개 일정 팀만 묻는다 |
| 2026-12-21 | frontend-ui-dev (PR4w) | 실패 알림: 하단 토스트 vs 카드 안 한 줄 | 카드 안 `role="alert"` — 토스트는 채팅 입력창 위에 뜨고, 어느 카드의 실패인지 알 수 없다. 기존 일정 응답 버튼도 같은 방식 |
| 2026-12-21 | frontend-ui-dev (PR4w) | 이미 고른 버튼을 다시 누르면 | 아무것도 보내지 않는다(같은 값의 PUT 은 버전만 올린다) |
| 2026-12-21 | frontend-ui-dev (PR4w) | 나가는 중에 이어서 누르면: 무시 / 마지막 선택을 기억해 뒤이어 전송 | 뒤이어 전송(가운데 선택은 합친다). 무시하면 사용자의 마지막 선택이 조용히 사라지고 모바일에서는 눌림 표시가 보이지 않는다. 앞 답이 실패하면 같은 버전으로, 낡은 버전이면 다시 읽은 서버 버전으로, 마감·사라짐이면 보내지 않는다 |
| 2026-12-21 | frontend-ui-dev (PR4w) | 팀을 떠났거나 일정이 사라진 뒤의 오래된 쪽 카드 | 거절 코드(`PERMISSION_DENIED`·`NOT_FOUND_OR_ARCHIVED`)를 받으면 그 일정의 카드 응답 칸을 모든 쪽에서 없앤다. 응답 칸과 함께 실패 문구도 사라지는 것이 대가 |
| 2026-12-21 | frontend-ui-dev (PR4w) | 다른 사람의 카드를 실시간으로 | 하지 않는다 — 카드에 인원 수가 없고 응답 API 가 소켓을 쏘지 않는다 |
| 2026-12-21 | frontend-ui-dev (PR3w) | 이 번들이 모르는 종류의 카드(새 서버) | 그리지 않는다: 글 메시지는 글 말풍선만, 공유 메시지는 본문 문구. 문구·머리가 없는 종류를 그리다 방이 죽는 것을 막는다 |
