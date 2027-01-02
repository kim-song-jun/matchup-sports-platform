---
"v1_api": minor
"v1_web": minor
---

어드민 현장 운영 런처(`GET /api/v1/admin/ops/launcher`)를 단일 SQL `EXISTS` 조회로 통합해 20~176회 HTTP 워터폴과 오늘 후보 8곳 상한을 제거하고, 대회 운영자 팀 일괄 추가(`addTeamsByAdmin`) 및 임시 이름 일괄 팀 배정(`assignTeamsByLabel`)을 집합 기반 벌크 DB 연산으로 전환해 45초·60초 타임아웃 임시방편을 제거합니다.
