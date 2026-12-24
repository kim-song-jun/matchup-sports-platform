---
"v1_api": minor
"v1_web": minor
---

팀 상세 명예의 전당에서 프로필 사진을 보여줘요. 시상대와 「전체 순위 보기」에 나오고, 사진이 없으면 기본 프로필 이미지예요. 참석왕은 득점왕·도움왕과 같은 공개 규칙으로 바뀌어, 기록을 공개한 팀이면 팀 밖에서도 보이고 「경기 기록 공개」를 끈 사람은 팀원 화면에서도 빠져요.

API: `GET /teams/:id/player-records` 응답의 `member.attendance` 를 최상위 `attendance` 로 옮기고 `hiddenAttendeeCount`·`member.viewerAttendanceHidden` 를 더해요. 두 목록의 행에 `profileImageUrl` 을 더해요.
