---
"v1_api": patch
"v1_web": minor
---

SPA 로그인/로그아웃 시 `NotificationSocketBridge`가 즉시 반응하도록 개선하고, 알림 직행 탭이 읽음 API 실패 시에도 이동을 막지 않도록 수정했습니다. 알림 조회·전체 읽음 `type`에 `V1NotificationTargetType` 검증을 추가했으며, `/my/teams` 평균 매너 점수 실값 계산, `/my` 할 일 제목 변경, 초대·문의 스켈레톤, `/users/:id` 중복 `<h1>`·활성 탭·불필요한 fill 알약 정리를 반영했습니다.
