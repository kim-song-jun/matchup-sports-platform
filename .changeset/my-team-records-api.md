---
"v1_api": minor
"v1_web": patch
---

내 활동 기록(`GET /users/:id/records`)에서 팀별로 기록을 볼 수 있게 했어요. `teamId`로 한 팀에서 뛴 기록만 걸러 볼 수 있고, 응답에 팀별 합계(`summary.byTeam`)와 시즌 목록·시즌별 경기 수(`availableSeasons`·`seasonCounts`)가 더해져요. 또 팀이 기록 공개를 껐거나 경기 결과를 비공개로 정한 경기는 이제 다른 사람의 활동 기록에서 빠져요(그 팀 팀원은 계속 보고, 본인은 모두 보며 이런 경기에는 `hiddenFromOthersByTeam`으로 표시해요). 선수 카드와 프로필의 활동 숫자는 이번에 바꾸지 않았어요. 팀 정보 고치기 화면의 기록 공개 안내 문구도 이 범위에 맞췄어요.
