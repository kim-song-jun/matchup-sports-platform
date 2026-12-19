---
"v1_api": patch
"v1_web": patch
---

GA4 `user_id` 로 쓸 회원 가명 식별값을 연결할 준비를 했어요. 서버가 회원 id 를 서버 비밀키로 해시한 값을 `GET /auth/me`(과 로그인·가입 응답)의 `analyticsUserId` 로 주고, 웹은 값이 있을 때만 GA 에 `user_id` 로 보내요. 로그아웃·세션 만료·다른 계정 로그인에서는 지우거나 바꿔요. 스위치(`GA_USER_ID_ENABLED`)와 키(`GA_USER_ID_SECRET`)가 기본은 꺼짐이라 처리방침에 항목이 게시되기 전에는 아무것도 달라지지 않고, 화면도 바뀌지 않아요.
