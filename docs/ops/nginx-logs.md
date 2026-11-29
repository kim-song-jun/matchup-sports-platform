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
- 올리기·확인이 실패하면 압축본은 `/var/lib/teameet-nginx-logs/spool/` 에 남고 서비스는 실패로 끝나요. 다음 실행이 그
  파일부터 다시 올려요. S3 에 같은 이름의 다른 내용이 있으면 덮어쓰지도 지우지도 않고 실패로 남겨요 — 손으로 확인해요.
- 도커 로그에 남아 있어야 할 날의 접속 로그가 0줄이면 그날 것은 올리지 않고 실패로 끝나요. nginx 컨테이너가 생기기 전 날은
  「원본 없음」으로 넘어가요.
- 서버에 남는 것은 도커 로그와 아직 못 올린 압축본뿐이에요. 도커 로그는 compose(`deploy/docker-compose.prod.yml` 의 nginx
  `logging`)가 100MB × 5개로 묶어요 — 봇이 많던 때 기준 약 4일, 지금 기준 2주 남짓이 남아요.
- 로그는 `journalctl -u teameet-nginx-log-archive` 로 봐요.

## 한계

- nginx 컨테이너를 다시 만들면(이미지 판 올림, compose 의 nginx 정의 변경) 그날 00:00 KST 부터 다시 만든 순간까지의
  로그는 사라져요. 그 앞날까지는 이미 S3 에 있어요.
- 실패해도 경보는 없어요. `systemctl status teameet-nginx-log-archive.service` · `journalctl` 로 봐요. 도커 로그가 남아 있는
  동안(운영 기준 며칠)은 다음 실행이 채우므로, 그 안에 원인을 고치면 빠지는 날이 없어요.
- 접속 로그에는 IP 가 들어 있어요. 그래서 S3 에는 90일만 둬요(아래).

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

첫 실행은 도커 로그를 처음부터 한 번 읽어요(운영 1GB 안팎이면 1~2분).

## 로그 읽기

```bash
aws s3 cp s3://<백업 버킷>/logs/nginx/prod/2026/11/28/nginx-prod-20261128-access.log.gz - | gzip -dc | less
# 도커 시각을 떼고 nginx 줄만:  … | gzip -dc | cut -d ' ' -f 2-
```

## 끄기 · 되돌리기

```bash
sudo systemctl disable --now teameet-nginx-log-archive.timer
```

끄기만 해도 nginx 와 도커 로그에는 영향이 없어요. 설치가 기존 파일을 바꿨다면 `<파일>.prev-<날짜>` 를 원래 이름으로
되돌린 뒤 `sudo systemctl daemon-reload` 해요. spool 에 남은 압축본은 S3 에 없는 날의 유일한 사본일 수 있으니 확인 전에
지우지 않아요.
