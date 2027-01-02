---
"v1_api": minor
"v1_web": minor
---

어드민 핵심 경로에 복합 B-tree 인덱스 12개를 추가하고, 셸 배지 통합(`GET /admin/shell-badges`), 전역 검색 `UNION ALL`·모니터링 요약·회원 패싯 SQL 푸시다운, 100건 초과 실패 로그 일괄 확인(`ack-all`), 신청 입금 일괄 확인(`POST /admin/registrations/confirm-payments`), 대관 예약 커서 페이지네이션·서버 검색 및 주간 영업시간 원자적 일괄 등록(`open-times/batch`)을 도입합니다.
