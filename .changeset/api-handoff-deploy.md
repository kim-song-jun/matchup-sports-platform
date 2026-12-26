---
"v1_api": patch
"v1_web": patch
---

배포하는 동안 API 가 끊기지 않게 바꿀 수 있어요. 새 API 를 임시로 먼저 띄워 정상인지 확인한 뒤 요청을 넘기고, 정식 컨테이너를 바꾼 다음 되돌려요. 설정 값 `V1_API_HANDOFF` 로 켜고, alpha 는 기본으로 켜져 있고 운영은 꺼져 있어요. 임시 API 에서는 탈퇴 계정 파기를 끄는 `V1_WITHDRAWAL_FINALIZATION_ENABLED` 가 생겼어요.
