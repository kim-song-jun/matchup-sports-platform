---
"v1_api": minor
"v1_web": minor
---

알림 설정에서 푸시 수단이 없는 회원에게 카카오 알림톡 안내 한 줄을 보여줘요. 알림톡이 그 회원에게 켜져 있고 휴대폰 번호를 인증했고 웹 구독·앱 기기가 하나도 없을 때만 보이고, 푸시를 켜면 사라져요(`GET /me/settings` 의 `alimtalk`). 또 alpha 에서는 수신자 허용 목록(`ALIMTALK_RECIPIENT_ALLOWLIST`)에 있는 번호에만 알림톡을 보내요. 목록 밖 번호는 보내지 않고 결과 코드 `NOT_ALLOWLISTED` 만 남기며, alpha 는 목록이 비어 있으면 알림톡이 꺼져요. 운영은 목록 없이 전체 발송 그대로예요.
