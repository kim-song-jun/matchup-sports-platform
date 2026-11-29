---
"v1_web": patch
---

robots.txt 에서 OpenAI 학습 수집기(GPTBot)만 `Disallow: /` 로 통째로 막았어요. 같은 OpenAI 의 검색 색인(OAI-SearchBot)과 사용자가 물을 때 읽는 로봇(ChatGPT-User)은 지금처럼 허용하고, Googlebot·Bingbot·네이버·다음 등 다른 로봇의 규칙은 그대로예요.
