---
'v1_api': minor
'v1_web': minor
---

대회와 정규 리그의 참가 신청·입금 확인·명단 확정·취소 요청을 한 화면에서 처리하는 통합 신청·입금 심사함(`/admin/registrations`)을 추가했어요.

- `GET /api/v1/admin/registrations` 집계 API를 신설해 상태별 건수(`summary`)와 대회·정규 리그 통합 목록을 커서 페이지네이션으로 조회해요.
- `/admin/registrations`에서 상태 탭·대회/리그 구분·검색·일괄 입금 확인·우측 슬라이드 드로어 심사(정원 초과 대기 전환 및 리그 거부 사유 필수 포함)를 1클릭으로 처리할 수 있어요.
- 어드민 상단 `신청·예약` 대분류 기본 목적지와 대시보드 빠른 작업 카드를 `/admin/registrations`로 연결했어요.
