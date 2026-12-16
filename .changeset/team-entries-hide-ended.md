---
"v1_api": patch
"v1_web": patch
---

팀 상세 「참가 중인 경기」에서 끝난 대회·리그를 뺀다. 종료·취소됐거나 기간 마지막 날이 오늘(KST)보다 앞이면 팀원 목록(`/teams/:teamId/competition-entries`)과 공개 목록의 `teamId` 필터(`/tournaments`, `/league-matches`) 모두에서 빠진다.
