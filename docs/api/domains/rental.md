# Domain Contract — Venue rental (구장 대관)

계약의 정본은 컨트롤러와 DTO 다: `apps/v1_api/src/rental/` (`rental.controller.ts`, `rental-owner.controller.ts`,
`rental-admin.controller.ts`, `dto/rental.dto.ts`), 테이블은 `V1Venue`·`V1VenueCourt`·`V1VenueOpenTime`·`V1VenueBooking`.

## 켜고 끄기

`V1_RENTAL_ENABLED=true` 일 때만 이용자·구장주 API 가 열린다(알파 compose 에만 있다). 꺼져 있으면 404.
`GET /rental/status` 는 항상 `{ enabled }` 를 돌려주고, 관리자 API 는 이 설정과 무관하다.

## 이용자 (`/api/v1/rental`)

| Method | Path | Auth |
|---|---|---|
| GET | `status`, `slots?date=`, `venues/:id`, `venues/:id/slots?date=` | public |
| GET | `bookings`, `bookings/:id` | 로그인(본인 예약만) |
| POST | `bookings` (`courtId`, `startsAt`, `teamId?`, `shareContactConsent: true`) | 로그인. 팀 대관은 팀장·매니저만 |
| POST | `bookings/:id/pay`, `bookings/:id/cancel` | 로그인(본인 예약만) |

## 구장주 (`/api/v1/rental/owner`)

`V1Venue.ownerUserId` 가 본인인 구장·코트·예약만 다룬다. 남의 것은 404.

| Method | Path | 하는 일 |
|---|---|---|
| GET | `venues`, `venues/:id/bookings`, `courts/:id/week?from=` | 조회 |
| PATCH | `venues/:id/discount`, `courts/:id`, `price-rules` | 할인·코트·가격 |
| POST | `courts/:id/toggle-slot`, `open-range`, `copy-prices` | 여는 시간 |
| POST | `phone-bookings`, `bookings/:id/cancel`, `cancel-series` | 전화 예약 |
| POST | `bookings/:id/approve`, `reject`, `overlap` | 신청 처리 |

구장주에게는 앱 이용자의 실명(`bookerName`)과 휴대전화 번호(`bookerPhone`)가 간다. 그래서 신청할 때
`shareContactConsent: true` 가 없으면 400 이다. 탈퇴한 회원은 번호를 넘기지 않고 이름은 「탈퇴 회원」이다.
관리자 API 로 대신 만든 예약은 이 동의를 거치지 않는다.

## 관리자 (`/api/v1/admin/rental`)

구장·코트·여는 시간·예약의 조회/저장/삭제. 조회는 모든 활성 관리자, 쓰기는 owner·ops.

- `GET /api/v1/admin/rental/bookings`: `venueId?`, `courtId?`, `status?`, `from?`, `to?`, `q?`(예약 번호 `TM-XXXX`·구장·코트·예약자·팀명 검색), `cursor?`, `limit? (1..200, 기본 50)` → `{ items, pageInfo: { nextCursor, hasNext } }`.
- `POST /api/v1/admin/rental/courts/:id/open-times/batch`: `{ items: OpenTimeInputDto[1..14] }` → 단일 트랜잭션·벌크 INSERT로 여러 요일/시간대 여는 시간을 원자적 생성(`{ openTimes }`).

## 상태와 기한

`waiting` → `requested` → `awaiting_payment` → `confirmed`, 끝: `rejected`·`expired`·`cancelled`.

- 「구장 확인 후 확정」 코트: 구장주가 15분 안에 승인하고, 이용자가 10분 안에 `pay` 한다.
- 「바로 예약」 코트: 신청 즉시 `awaiting_payment`(10분).
- `pay` 는 돈을 받지 않고 확정한다. 결제를 붙이기 전에는 운영에서 켜지 않는다.
- 한 사람의 확정 전 신청은 3건까지.
- 게임 운영 워커가 1분마다 기한이 지난 신청을 `expired` 로 끝내고 대기 신청에 차례를 넘긴다.
