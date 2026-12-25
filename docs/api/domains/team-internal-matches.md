# 팀 내 경기(자체전) contract

한 팀의 팀원끼리 N팀(2~4)으로 나눠 뛴 경기와 그 기록. **그 팀의 활성 팀원에게만** 보이고, 대회·팀 매치 경기 엔진(`V1Game`)과 완전히 분리돼 있다 — 공개 경기 기록·팀 전적·신뢰도·검색에 나오지 않는다. 팀 일정(`팀 내 경기`)에는 올라가고 팀원에게 알림이 간다.

모든 경로는 로그인 필수다(`V1AuthGuard`). 읽기는 팀원 누구나, 쓰기(preview·create·result·delete)는 팀장·매니저만이다.

| Method | Path | 누가 | 설명 |
|---|---|---|---|
| GET | `/teams/:teamId/internal-matches?limit=` | 팀원 | 최근 경기 목록(`playedAt` 내림차순, 기본 20·최대 50). `hasMore` 로 더 있음을 알린다. |
| POST | `/teams/:teamId/internal-matches/preview` | 팀장·매니저 | `{ userIds, teamCount(2~4), seed? }` → 자동 편성 미리보기. 저장하지 않는다. 같은 입력·seed 는 같은 결과. |
| POST | `/teams/:teamId/internal-matches` | 팀장·매니저 | `{ playedAt, sides: [{ userIds }] }` 로 확정. 배열 순서가 1팀·2팀… 이다. 팀 일정(이벤트 `팀 내 경기`)이 함께 만들어지고 뛰는 팀원은 참석으로 남는다(응답은 받지 않는다). 아직 끝나지 않은 시각이면 팀원에게 「팀 내 경기 일정이 추가됐어요」 알림이 간다. |
| GET | `/teams/:teamId/internal-matches/:matchId` | 팀원 | 편성·점수·득점 기록. |
| PUT | `/teams/:teamId/internal-matches/:matchId/result` | 팀장·매니저 | `{ scores: number[], goals?: [{ sideNumber, scorerUserId, assistUserId? }] }`. 몇 번이든 덮어써서 고칠 수 있다. |
| POST | `/teams/:teamId/internal-matches/votes` | 팀장·매니저 | 참석 투표 열기. `{ playedAt, rsvpDeadlineAt }`(마감은 시작보다 앞·지금보다 뒤). 팀 일정(이벤트 `팀 내 경기`)이 함께 만들어져 팀원에게 새 일정 알림이 가고, 마감 3시간 전 자동 리마인더가 예약된다. 팀 수는 묻지 않는다. |
| PATCH | `/teams/:teamId/internal-matches/:matchId/vote` | 팀장·매니저 | 투표 중인 경기의 시작 시각·응답 마감·장소 고치기. `{ playedAt?, rsvpDeadlineAt?, placeName?, … }` 중 하나는 필수(없으면 422 `INTERNAL_MATCH_NOTHING_TO_UPDATE`). 같은 일정을 고치므로 낸 응답은 남고, 시각·마감·장소가 바뀌면 팀원에게 「일정이 바뀌었어요」 알림이 한 번 간다(연달아 고치면 한 건). 마감 3시간 전 자동 리마인더는 새 마감으로 다시 예약. 이미 짠 경기는 409 `INTERNAL_MATCH_NOT_VOTING`, 마감이 시작 뒤면 422 `INTERNAL_MATCH_DEADLINE_AFTER_START`, 새 마감·시작이 지났으면 422 `INTERNAL_MATCH_DEADLINE_PASSED`·`INTERNAL_MATCH_START_PASSED`. |
| PATCH | `/teams/:teamId/internal-matches/:matchId/place` | 팀장·매니저 | 팀 편성이 끝난 경기의 장소 고치기. `{ placeName, placeAddress?, placeLatitude?, … }`, `placeName: null` 은 장소 미정. 투표 중이면 409 `INTERNAL_MATCH_NOT_FORMED`(`…/vote` 로 고친다), `placeName` 이 없으면 422 `INTERNAL_MATCH_NOTHING_TO_UPDATE`. 일정이 있는 경기는 장소가 바뀌면 「일정이 바뀌었어요」 알림이 간다(일정 없이 만들어진 옛 경기는 없다). |
| POST | `/teams/:teamId/internal-matches/:matchId/formation` | 팀장·매니저 | 마감하고 팀 짜기. `{ sides: [{ userIds }] }` 로 편성을 확정하고 투표를 닫는다. 불참자는 422 `INTERNAL_MATCH_PLAYER_NOT_GOING`, 이미 짠 경기는 409 `INTERNAL_MATCH_NOT_VOTING`. 참석으로 답하지 않은(미응답·미정) 팀원을 넣으면 참석으로 함께 기록한다. |
| DELETE | `/teams/:teamId/internal-matches/:matchId` | 팀장·매니저 | 경기와 기록을 지운다(복구 없음). 투표로 연 경기의 팀 일정이 아직 열려 있으면 지우지 않고 취소(`CANCELLED`)로 바꿔 팀원에게 취소 알림을 보낸다(응답은 일정에 남는다). 이미 끝난 일정은 함께 지운다. |

## 규칙
- **상태**: 목록·상세의 `status` 는 `voting`(참석 투표 중, 편성 없음)·`formed`(편성 확정)이다. 투표 없이 바로 짠 경기는 `formed`·`vote: null` 이고 팀 일정의 `scheduleId` 가 있다. 일정 없이 만들어진 옛 경기만 `scheduleId: null` 이다.
- **투표 현황** `vote`: `{ scheduleId, rsvpDeadlineAt, closed, counts{going,notGoing,noResponse}, myStatus, myVersion, attendees }`. `attendees`(이름+응답, 응답 시각 없음)는 팀장·매니저에게만 오고 일반 팀원에게는 `null` 이다. 참석·불참만 응답으로 세고 미정 등은 미응답으로 센다. 목록 항목에는 투표 중인 경기만 `vote`(명단 없이)가 붙는다.
- **내 응답**은 일정 API `PUT /teams/:teamId/schedules/:scheduleId/attendance/me`(`expectedVersion` = `myVersion`)로 보낸다. 마감이 지났거나 팀을 짜서 닫히면 409 `RSVP_DEADLINE_PASSED` 다.
- 투표 중에는 결과를 기록할 수 없다(409 `INTERNAL_MATCH_NOT_FORMED`). 연결된 일정은 일정 화면에서 수정·취소할 수 없다(409 `SCHEDULE_MANAGED_BY_INTERNAL_MATCH`) — 시각·마감은 팀 내 경기의 `PATCH …/vote` 로 고치고, 없애려면 경기를 지운다.
- 선수는 모두 그 팀의 활성 팀원이어야 한다(아니면 400 `INTERNAL_MATCH_NOT_TEAM_MEMBER`). 한 선수가 두 팀에 들어갈 수 없다.
- 팀 이름은 `1팀`·`2팀`… 으로 고정이다.
- 투표 없이 바로 짜는 경기는 일정 참석자와 무관하다 — 운영진이 팀원을 직접 골라 만든다. 투표로 연 경기만 팀 일정(`schedule_id`)과 묶인다.
- 결과: 점수는 0~99, 개수는 팀 수와 같아야 한다. 득점자·어시스트는 그 팀 선수여야 하고 서로 같을 수 없으며, 팀별 득점 기록 수는 그 팀 점수를 넘을 수 없다(점수만 넣고 득점자는 비워도 된다).
- 자동 편성: 인원 차 1명 이내를 보장하고, 같은 포지션 → 실력 합 순으로 균형을 맞춘다. 실력은 선수의 종목 레벨(`V1UserSportPreference.sportLevel.sortOrder`), 포지션은 `preferredPosition` 이다(없으면 평균·제외).
- 팀원이 아니면 목록·상세·쓰기 모두 403 `TEAM_MEMBER_ONLY`, 일반 팀원의 쓰기는 403 `TEAM_MANAGER_ONLY`.

데이터: `v1_team_internal_matches`(`schedule_id` 1:1 일정·`formed_at` 편성 확정 시각)·`_sides`·`_players`·`_goals`. 사용자 열은 FK 없이 문자열이며, 팀이 삭제되면 함께 지워진다.
