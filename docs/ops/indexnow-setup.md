# IndexNow — 바뀐 공개 주소를 검색엔진에 알리기

IndexNow 는 Bing 등 참여 검색엔진에 "이 주소가 바뀌었어요"를 알리는 공개 규약이다. 사이트맵 `lastmod` 와 같은 정의로 하루 한 번 알린다.

## 어떻게 동작하나

| 조각 | 위치 | 하는 일 |
|---|---|---|
| 키 파일 | 웹 `apps/v1_web/next.config.ts` rewrite → `app/indexnow/[indexNowKey]/route.ts` | `/<키>.txt` 요청이 환경변수 `INDEXNOW_KEY` 와 같은 이름일 때만 키를 본문으로 낸다. 설정이 없거나 다른 이름이면 404 |
| 사이트맵 lastmod | `apps/v1_web/src/app/sitemap.ts` | 경기는 결과 확정 시각(없으면 경기 갱신 시각), 팀은 `updatedAt`. 시각이 없으면 `lastmod` 를 싣지 않는다 |
| 하루 한 번 알림 | `apps/v1_api/src/jobs/indexnow/indexnow-submit.service.ts` (game-operations worker) | 매일 03:00 KST 에 운영 사이트맵을 읽어 `lastmod` 가 지난 24시간 안인 주소를 `https://api.indexnow.org/indexnow` 로 POST(한 번에 최대 1만 개, 호스트 `teameet.co.kr` 만) |

알릴 주소는 사이트맵에서만 고른다. 공개 여부 판단을 다시 만들지 않았으므로 비공개·검색 제외 주소는 사이트맵에 없는 한 섞이지 않는다.

## 켜지는 조건

- 워커의 `V1_PUSH_ENVIRONMENT` 가 `production` 이고 `INDEXNOW_KEY` 가 규칙에 맞을 때만 보낸다. alpha 는 키가 있어도 보내지 않는다.
- 운영인데 키가 없거나 규칙(8~128자 영문·숫자·대시)에 맞지 않으면 보내지 않고 워커 로그에 `IndexNow submission is off: ...` 경고를 하루 한 번 남긴다.
- 전송이나 사이트맵 읽기가 실패하면 워커 로그(`IndexNow submission failed`)와, `SLACK_INQUIRY_WEBHOOK_URL` 이 있으면 Slack 에 한 번 알린다. 즉시 재시도하지 않고 다음 날 실행이 다시 시도하며, 실패한 날의 주소는 다음 창에 이월되지 않는다.

## 처음 켜기 (사용자가 할 일)

1. 키를 만든다 — 예: `openssl rand -hex 16`(32자 hex). 공개되는 값이라 비밀로 다루지 않아도 된다.
2. GitHub repository **variable** `INDEXNOW_KEY` 에 넣는다(`deploy.yml` 이 `SECRET_INDEXNOW_KEY` 로 Parameter Store 를 거쳐 서버 `.env` 에 동기화한다). secret 이 아니다.
3. 이 변경이 main 에 승격돼 운영이 배포되면 확인한다.
   - `curl -fsS https://teameet.co.kr/<키>.txt` 가 키 한 줄을 돌려준다. 다른 이름은 404.
   - 다음 03:00 KST 뒤 워커 로그에 `IndexNow: submitted N changed URLs` 가 남는다(`docker logs teameet_v1_game_operations_worker`).
4. Bing Webmaster Tools 에서 IndexNow 제출 내역을 확인한다.

## 끄기·바꾸기

- 끄기: 변수 `INDEXNOW_KEY` 를 비우고 재배포하면 키 파일이 닫히고 워커가 경고만 남긴다. 값이 비면 동기화는 그 이름을 건너뛰어 서버의 기존 값이 남으므로, 서버 `.env` 의 줄도 함께 지운다.
- 키를 바꾸면 새 이름의 키 파일이 열린다. 옛 이름은 즉시 404 가 된다.

## 점검 한계

- 하루 한 번이라 최대 하루 늦다. 더 빠르게 하려면 결과 확정·수정 시점에 즉시 알리는 방식(별도 작업)이 필요하다.
- 사이트맵 읽기가 공개 주소(`https://teameet.co.kr/sitemap.xml`)를 거친다. 엣지 WAF 가 워커의 요청을 막으면 알림에 `Sitemap request failed (403)` 이 남는다.
