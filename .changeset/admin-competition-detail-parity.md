---
'v1_web': minor
---

대회 상세와 정규 리그 상세의 진입 경로·탭 구조·본문 폭·경기 규칙 밀도를 대칭으로 맞췄어요.

- 정규 리그 상세 기본 진입(`/admin/league-matches/:id`)을 대회 상세와 동일하게 `/overview`로 통일하고(`?view=` 쿼리는 기존 `/schedule`로 하위 호환), `/schedule` 탭 전환 시 발생하던 본문 폭 점프를 제거했어요.
- 대회 상세와 정규 리그 상세 모두 상태·화면 폭과 무관하게 흔들리지 않는 고정 6탭으로 정리했어요.
- 정규 리그의 경기 규칙(`LeagueLineupSettings` 포함)을 통합 `리그 정보`(`/edit#rules`) 아래로 통합하고 `LeagueLineupSettings` 저장 버튼을 어드민 밀도(`AdminButton`)에 맞췄으며, `/rules`·`/info` 진입 시 쿼리를 보존해 자동 연결해요.
- 대회 정보 수정 폼(`basic-section`, `entry-section`)의 대진표 전환 링크가 스태프 전용 경로(`/tournament-management/tournaments/:id`)를 따르도록 `basePath` 컨텍스트를 적용했어요.
