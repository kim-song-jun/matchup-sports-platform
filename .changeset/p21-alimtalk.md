---
"v1_api": minor
---

경기 전날 안내와 대회·리그 일정 확정·변경 알림의 푸시가 어느 기기에도 닿지 않은 회원에게, 같은 내용을 카카오 알림톡으로 한 번 보낼 수 있게 했어요. 수신 설정이 켜져 있고 휴대폰 번호를 인증한 활성 회원에게만 가고, 밤 21시~아침 9시에는 보내지 않으며, 실패해도 문자로 대신 보내지 않아요. 알림 행마다 한 번만 보내도록 발송 기록(`alimtalk_attempted_at`·`alimtalk_result_code`)을 남겨요. 발신 프로필·템플릿 설정(`SOLAPI_KAKAO_PF_ID`·`SOLAPI_KAKAO_TEMPLATE_DAY_BEFORE`·`SOLAPI_KAKAO_TEMPLATE_FIXTURE_SCHEDULE`)이 없으면 꺼진 채로 동작해요.
