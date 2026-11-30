---
"v1_api": patch
---

nginx 컨테이너 로그(도커 json-file)에 크기 제한(100MB × 5개)을 걸어요. 제한이 없어 운영에서 6일에 838MB 가 쌓였어요. 지난 로그는 날마다 S3 에 올라가요(`docs/ops/nginx-logs.md`). 이 변경이 배포되면 nginx 컨테이너를 한 번 다시 만들고, 그날 00:00 KST 부터 그 순간까지의 nginx 로그는 S3 에 가기 전에 사라져요.
