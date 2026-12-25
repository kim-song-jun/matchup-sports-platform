# nginx 로그 S3 보관

nginx 는 접속 로그를 표준출력에, 오류 로그를 표준오류에 써요(공식 이미지의 `/var/log/nginx/access.log` →
`/dev/stdout`, `error.log` → `/dev/stderr`). 그래서 로그는 도커의 json-file 한 개
(`/var/lib/docker/containers/<id>/<id>-json.log`)에만 쌓였어요. 크기 제한이 없어 운영에서 6일에 838MB 가 됐고,
nginx 컨테이너를 다시 만들면 그때까지의 로그가 통째로 사라졌어요.

`deploy/nginx-log-archive.sh` 와 systemd 타이머가 하루에 한 번 어제 로그를 잘라 S3 에 올려요.

## 동작

- 매일 00:15 KST(최대 5분 늦게) 어제까지를 KST 날짜별로 잘라 gzip 해서 백업 버킷의
  `logs/nginx/<env>/YYYY/MM/DD/nginx-<env>-YYYYMMDD-access.log.gz` 에 올려요(`<env>` 는 `prod`·`alpha`).
  오류 로그(`…-error.log.gz`)는 그날 줄이 있을 때만 올려요.
- 로그는 `docker logs --timestamps --since … --until …` 로 읽기만 해요. nginx 를 재시작하거나 reload 하지 않고,
  도커 로그 파일을 직접 자르지도 않아요. 줄마다 맨 앞에 도커가 받은 시각(UTC, 나노초)이 붙고, 날짜는 그 시각으로 나눠요.
- 최근 14일(`NGINX_LOG_LOOKBACK_DAYS`) 가운데 S3 에 접속 로그가 없는 날을 채워요. 이미 있는 날은 다시 자르지 않아요.
  그래서 하루를 놓쳐도(서버가 꺼져 있었거나 실패했거나) 도커 로그에 남아 있는 동안은 다음 실행이 채워요.
- 올릴 때 SHA-256 을 같이 보내 S3 가 받은 내용을 다시 계산해 다르면 거부하게 하고, 올린 뒤 `head-object` 로 크기와
  SHA-256 이 서버 파일과 같은지 한 번 더 봐요. **같을 때만 서버의 압축본을 지워요.**
- 올리기·확인이 실패하면 압축본은 `/var/lib/teameet-nginx-logs/spool/` 에 남고 서비스는 실패로 끝나요. systemd 가 15분 뒤
  다시 돌려요(그날 밤 최대 세 번, 2시간 안 네 번째 시작은 거절). 그래도 안 되면 다음 날 실행이 그 파일부터 다시 올려요. S3 에 같은 이름의 다른 내용이 있으면 덮어쓰지도 지우지도 않고 실패로 남겨요 — 손으로 확인해요.
- 도커 로그에 남아 있어야 할 날의 접속 로그가 0줄이면 그날 것은 올리지 않고 실패로 끝나요. nginx 컨테이너가 생기기 전 날은
  「원본 없음」으로 넘어가요.
- 서버에 남는 것은 도커 로그와 아직 못 올린 압축본뿐이에요. 도커 로그는 compose(`deploy/docker-compose.prod.yml` 의 nginx
  `logging`)가 100MB × 5개로 묶어요 — 봇이 많던 때 기준 약 4일, 지금 기준 2주 남짓이 남아요.
- 실패가 하나도 없을 때만 `/var/lib/teameet-nginx-logs/last-success` 에 그 실행 시각(epoch 초)을 써요. 서버 수집기
  (`infra/monitoring`)가 이 값으로 성공 지표를 올리고, 26시간 동안 성공이 없으면 경보가 울려요(아래 「실패 알림」).
- 로그는 `journalctl -u teameet-nginx-log-archive` 로 봐요.

## 주소에 든 비밀 가리기

접속 로그에는 요청 줄과 Referer 가 그대로 남는데, 아래 주소는 주소 자체가 비밀이에요. 그래서 로그 줄에는 그 부분을
`[redacted]` 로 바꿔 적어요. 요청 처리·프록시는 그대로고(upstream 에는 원래 주소가 가요) 기록할 문자열만 바뀌어요.
규칙은 `deploy/nginx.conf`·`deploy/nginx.alpha.conf` 의 `teameet_log_request`·`teameet_log_referer` map 이고,
`scripts/qa/test-nginx-token-mask.sh` 가 실제 nginx 로 확인해요.

| 주소 | 가리는 부분 | 로그에 남는 모양 |
|---|---|---|
| 캘린더 구독 주소 `/api/v1/calendar/feed/<토큰>.ics` | 토큰(폐기 전까지 만료 없는 읽기용 비밀) | `/api/v1/calendar/feed/[redacted].ics` |
| 팀 초대 링크 `/api/v1/team-invite-links/<토큰>[/join-applications]` · 화면 `/invite/<토큰>` | 토큰 | `/invite/[redacted]` |
| 로그인·가입 화면의 `?redirect=` 에 든 초대 경로(인코딩 1·2번) | 토큰 | `?redirect=%2Finvite%2F[redacted]` |
| OAuth 콜백 `/callback/<제공자>?code=…&state=…` | 쿼리 전체(순서가 일정하지 않아요) | `/callback/kakao?[redacted]` |

- API 컨테이너 로그(pino 요청 로그·예외 필터)와 어드민 에러 로그(`V1ErrorLog`)도 같은 경로 규칙으로 가려요 — 구독·초대 토큰은
  `apps/v1_api/src/common/logging/mask-url-secrets.ts` 가 `[redacted]` 로 바꾸고, 요청 로그는 쿼리스트링을 아예 버려요(콜백의 `code`·`state` 포함).
  nginx 규칙과 한쪽만 고치지 않도록 두 파일이 서로의 위치를 주석으로 가리켜요.
- 같은 출처 요청의 Referer 는 쿼리까지 담긴 전체 주소라서 `/invite/<토큰>` 화면이 부르는 모든 API 줄에 토큰이 실려요.
  Referer 에도 같은 규칙을 걸어요.
- 줄 모양은 이미지 기본 `main` 과 같고 요청 줄·Referer 값만 달라요. 서버 수집기(`infra/monitoring`)가 읽는 필드는 그대로예요.
- 주소에 비밀이 들어가는 라우트를 새로 만들면 두 map(요청 줄·Referer)과 두 설정 파일에 같은 규칙을 더하고 시험에 프로브를 더해요.
- 한계: **오류 로그(`…-error.log.gz`)는 가릴 수 없어요.** nginx 가 `request:`·`referrer:` 를 그대로 적어서, upstream 연결 실패나
  `limit_req` 거절이 그 주소에서 나면 토큰이 오류 줄에 남아요. 이 변경 이전에 이미 S3 에 올라간 로그와 서버 도커 로그도
  그대로예요(90일 보관 규칙으로 사라져요).

## 한계

- nginx 컨테이너를 다시 만들면(이미지 판 올림, compose 의 nginx 정의 변경) 그날 00:00 KST 부터 다시 만든 순간까지의
  로그는 사라져요. 그 앞날까지는 이미 S3 에 있어요.
- 경보는 「그날 밤 한 번도 성공하지 못함」만 알려요. nginx 를 다시 만들어 사라진 몇 시간, 컨테이너가 생기기 전이라
  「원본 없음」으로 넘긴 날은 실패가 아니라서 알리지 않아요.
- 접속 로그에는 IP 가 들어 있어요. 그래서 S3 에는 90일만 둬요(아래).

## 실패 알림

| 항목 | 값 |
|---|---|
| 경보 | `teameet-prod-nginx-log-archive` · `teameet-alpha-nginx-log-archive`(둘 다 주의). 받으면 볼 것: [`ops-alerts.md`](ops-alerts.md) 「nginx 로그 보관」 |
| 지표 | `Teameet/Ops/Prod` · `/Alpha` 의 `NginxLogArchiveSuccess` — 수집기가 `last-success` 의 새 값을 볼 때마다 그 시각으로 1 을 한 번 올려요 |
| 판정 | 1시간 칸 합계 < 1 이 26칸 연속(백업 경보와 같은 모양), 데이터 없음 = 위반 |
| 잡는 것 | 올리기 실패 · S3 크기 · SHA-256 불일치 · S3 권한 오류(목록 · 올리기 · 확인) · 빈 원본 · S3 의 다른 내용 · 타이머 멈춤 · 서비스가 시작조차 못 함(env 파일 없음 등) · 수집기 멈춤 |
| 울리는 때 | 한 밤을 통째로 놓치면 다음 날 새벽(대략 04~06시 KST). CloudWatch 는 26칸보다 조금 넓은 범위에 남은 성공을 계속 세서, 마지막 성공이 약 26+2시간을 넘긴 뒤의 시간 평가에서 울려요(11-30 alpha 축소 시험: 3칸 경보가 성공 약 5.3칸 뒤에 울림). 같은 밤 재시도로 성공하면 울리지 않아요(성공 사이 간격이 재시도를 넣어도 25칸을 넘지 않아요) |

경보는 `infra/monitoring/install.mjs` 가 만들고, 그 환경에서 성공이 최근 24시간(지난 정시까지)에 한 번 들어온 뒤에만
만들어요(없이 만들면 바로 울려요).

### 실패했을 때

원인(로그의 `[nginx-log-archive]` 줄)을 고친 뒤 다시 돌려요. 그날 세 번 다 실패했으면 2시간 동안 시작이 거절되니
먼저 `reset-failed` 해요. 00:15 KST 정기 실행과 겹치지 않게 해요.

```bash
sudo systemctl reset-failed teameet-nginx-log-archive.service
sudo systemctl start teameet-nginx-log-archive.service
sudo journalctl -u teameet-nginx-log-archive.service --since -10min --no-pager
sudo cat /var/lib/teameet-nginx-logs/last-success   # 방금 시각이면 성공. 경보는 다음 시간 평가에 풀려요
```

## S3 · 권한

- 수명 규칙 `logs-nginx-90d`: `logs/nginx/` 를 90일 뒤 만료하고, 버전 관리로 남은 이전 판은 하루 뒤 지워요(실제로
  데이터가 지워지는 때는 약 91일 뒤). 끝나지 않은 업로드는 3일 뒤 지워요. 버킷의 다른 규칙(`pg/…`)과 겹치지 않아요.
- 서버 역할에는 자기 환경 접두어만 열어요. 운영 역할은 `logs/nginx/prod/`, alpha 역할은 `logs/nginx/alpha/` 예요.

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "WriteNginxLogs",
      "Effect": "Allow",
      "Action": ["s3:PutObject", "s3:GetObject"],
      "Resource": "arn:aws:s3:::<백업 버킷>/logs/nginx/<env>/*"
    },
    {
      "Sid": "ListNginxLogs",
      "Effect": "Allow",
      "Action": "s3:ListBucket",
      "Resource": "arn:aws:s3:::<백업 버킷>",
      "Condition": { "StringLike": { "s3:prefix": ["logs/nginx/<env>/*"] } }
    }
  ]
}
```

`s3:GetObject` 는 올린 뒤 크기·체크섬을 확인하는 `head-object` 에, `s3:ListBucket` 은 이미 올린 날을 찾는 데 써요.
백업 버킷의 기본 암호화는 SSE-S3(AES256)라 KMS 권한은 필요 없어요. 버킷을 SSE-KMS 로 바꾸면 그 키의 `kms:GenerateDataKey`·`kms:Decrypt` 도 더해야 해요.

## 설치 (서버 작업이라 승인 뒤에 해요)

위 권한을 서버 역할에 붙인 뒤, 서버의 저장소 사본에서 설치 스크립트를 돌려요. 기존 파일과 내용이 다르면
`<파일>.prev-<UTC 날짜>` 로 이름만 바꿔 두고, 타이머를 켜요. 운영 서버는 `deploy/setup-ec2.sh` 가
`NGINX_LOG_BUCKET` 이 있을 때 같은 스크립트를 불러요.

```bash
sudo bash deploy/install-nginx-log-archive.sh --env prod --bucket <백업 버킷>   # alpha 서버면 --env alpha
sudo systemctl start teameet-nginx-log-archive.service   # 첫 실행: 도커 로그에 남은 날을 모두 올려요
sudo journalctl -u teameet-nginx-log-archive.service --since today --no-pager
systemctl list-timers teameet-nginx-log-archive.timer
```

첫 실행은 도커 로그를 처음부터 한 번 읽어요(운영 1GB 안팎이면 1~2분). 첫 성공 뒤 서버 수집기를 이 판 이상으로 깔고
(`infra/monitoring/README.md` 「다시 적용」), 성공 지표가 들어온 뒤 정시가 지나면 `install.mjs --apply` 가 실패 경보를 만들어요.

## 로그 읽기

```bash
aws s3 cp s3://<백업 버킷>/logs/nginx/prod/2026/11/28/nginx-prod-20261128-access.log.gz - | gzip -dc | less
# 도커 시각을 떼고 nginx 줄만:  … | gzip -dc | cut -d ' ' -f 2-
```

## 끄기 · 되돌리기

```bash
sudo systemctl disable --now teameet-nginx-log-archive.timer
```

끄기만 해도 nginx 와 도커 로그에는 영향이 없어요. 다만 26시간 뒤 실패 경보가 울려요 — 일부러 끄는 것이면 그 환경의
경보 알림도 끄세요(`aws cloudwatch disable-alarm-actions --alarm-names teameet-<env>-nginx-log-archive`). 설치가 기존 파일을 바꿨다면 `<파일>.prev-<날짜>` 를 원래 이름으로
되돌린 뒤 `sudo systemctl daemon-reload` 해요. spool 에 남은 압축본은 S3 에 없는 날의 유일한 사본일 수 있으니 확인 전에
지우지 않아요.
