# 서버 사용량 슬랙 알림 런북

운영 · alpha 서버의 재시작 · heap 부족 · 5xx · 메모리 · 디스크 · RDS 상태와 nginx 로그 보관 실패를 Slack 으로 알리는 구성의 **알림을 받았을 때 보는 문서**예요. 설치 · 되돌리기 · 임계값 조정은 [`infra/monitoring/README.md`](../../infra/monitoring/README.md), 설계 근거(후보 3가지 비교 · 비용)는 이 PR 설명에 있어요.

## 구성 한 장

```
서버 ─ 1분 타이머 ─ 수집기(숫자만) ─▶ CloudWatch 지표(Teameet/Ops/Prod · /Alpha)
CloudWatch 경보 ─▶ SNS ─▶ Lambda(teameet-ops-slack) ─▶ Slack
Route 53 헬스 체크 2개(us-east-1) ─▶ 경보 ─▶ 같은 Lambda
엣지 WAF 지표(us-east-1) ─▶ 경보 2개 ─▶ 같은 Lambda
매일 09:00 KST ─▶ Lambda(하루 요약)
```

- 서버에는 Slack 주소가 없어요. 주소는 SSM Parameter Store SecureString `/teameet/ops/slack-webhook` 에만 있고 Lambda 만 읽어요. 이 매개변수가 없는 동안에는 같은 알림이 메일(주제 `teameet-prod-ops-alerts`, 제목 `Teameet ops alert`)로 와요.
- 서버가 멈추면 수집기 하트비트가 끊겨 「수집기 끊김」 경보가 와요(서버가 스스로 알리지 못하는 경우를 메워요).
- 이 경보들은 새 SNS 주제(`teameet-prod-ops-slack`)로 가서 Lambda 만 받아요. 기존 주제(`teameet-prod-ops-alerts`)와 메일 구독은 그대로고, 거기에는 백업 경보와 「Slack 전달 실패」 경보만 있어요 — 메일이 오면 곧 실제 문제예요.
- 배포 중(컨테이너가 새로 만들어진 뒤 3분)에는 5xx 경보가 울리지 않게 빼요.
- alpha 는 「수집기 끊김」 · 「디스크」 · 「재시작 루프」 · 「heap 부족」 · 「nginx 로그 보관」 다섯 가지만 봐요. 재시작 · heap 부족 숫자는 컨테이너를 나누지 않은 합계예요. 「web 재시작」 · 「수집기 단계 실패」는 운영에만 있어요(alpha 는 시험 배포로 컨테이너가 자주 다시 떠요).

## 메시지 읽는 법

| 머리 | 뜻 |
|---|---|
| `[긴급]` | 지금 봐요. 회복 알림도 와요(「web 재시작」 · 「heap 부족」은 한 번 일어나고 끝나는 일이라 회복 알림이 없어요. 되풀이되면 「재시작 루프」 경보가 와요) |
| `[주의]` | 오늘 안에 봐요. alpha 는 항상 주의예요 |
| `[회복]` | 경보가 풀렸어요(걸린 시간이 붙어요) |
| `[하루 요약]` | 매일 09:00 KST, 어제 0~24시 |

### 알림을 묶는 방식

- 한 번의 heap 부족은 「web 재시작」과 「heap 부족」이 몇 초 간격으로 같이 울려요. **먼저 울린 경보 하나만** 보내고, 「같이 울린 경보」 줄에 나머지를 적어요(서로 다른 경보가 3분 안에 이어지면 한 번이에요).
- 같은 경보가 되풀이되면(이어진 두 번 사이가 30분 이내) **1 · 3 · 6 · 12 · 24 · 48 · 96번째만** 보내고 「N분 동안 M번째」를 적어요. 2분마다 다시 뜨는 크래시 루프도 같아요(4분 · 10분 · 22분째 …에 알림이 와요). 사이 알림은 CloudWatch 경보 기록과 하루 요약에 남아요. 재시작 간격이 1분보다 짧거나 여러 컨테이너가 엇갈려 죽으면 「재시작」 경보가 풀리지 않아 첫 알림만 와요 — 그 대신 「재시작 루프」 경보(아래)가 와요. 같은 종류가 이어지는데 알림이 없다면 마지막 알림의 「N분 동안 M번째」 줄을 봐요. 6시간을 넘게 이어지는 반복은 6시간 전부터 세어요.
- 경보 기록을 읽지 못하면 묶지 않고 그대로 보내요(알림을 놓치는 것보다 겹치는 편이 나아요).

## 경보별 먼저 볼 것

모든 서버 명령은 **읽기만** 해요(`docker ps` · `docker logs` · `docker inspect` · `df` · `free`). 고치는 일은 알림 문서의 범위 밖이에요.

## web 재시작

컨테이너가 다시 시작됐어요(같은 컨테이너 ID 의 `StartedAt` 이 바뀜). 배포로 새로 만든 건 재시작으로 세지 않아요. 운영에만 있는 경보예요.

1. `docker ps --format '{{.Names}} {{.Status}}'` 로 어느 컨테이너가 방금 떴는지 봐요. 배포가 도중에 죽어 남은 임시 API(`teameet_v1_api_next`)의 재시작은 api 로 세요. 손으로 지우지 말고 다음 배포에 맡겨요(`deploy/DEPLOY_GUIDE.md` 「API 를 끊지 않고 바꾸기」).
2. `docker logs --tail 80 teameet_v1_web` 의 마지막 줄들. `FATAL ERROR ... heap out of memory` 면 아래 「heap 부족」이에요.
3. 외부 헬스: `curl -sS -o /dev/null -w '%{http_code}\n' https://teameet.co.kr/api/v1/health`.

## 재시작 루프

최근 10분 중 3분 이상 컨테이너(web · api · worker · nginx 합계)가 다시 시작됐어요. 「web 재시작」 경보는 한 번 일어난 일만 알리고, 1분보다 빠르게 되풀이되면 풀리지 않아 더 알리지 못해요. 이 경보는 루프가 이어지는 동안 켜져 있고, 멈추면 `[회복]` 이 와요. 재시작 간격이 4분 안팎이면 경보가 2분마다 켜졌다 꺼지는데, 켜짐 알림은 1 · 3 · 6 · 12 · 24번째만 오고 `[회복]` 은 10분 동안 다시 켜지지 않았을 때(마지막 재시작 뒤 약 18분)만 와요. 시간은 그 묶음 전체 길이예요. 10분 넘게 쉬었다 다시 이어지면 `[회복]` 뒤에 다시 `[긴급]`(새 묶음 1번째)이 오고, `[회복]` 앞에는 늘 `[긴급]` 이 있어요.

1. `docker ps --format '{{.Names}} {{.Status}}'` 로 어느 컨테이너가 계속 짧게 떠 있는지 봐요.
2. `docker logs --tail 80 <그 컨테이너>` 로 죽기 전 마지막 줄을 봐요. `FATAL ERROR ... heap out of memory` 면 「heap 부족」, 시작 직후 설정 · DB 연결 오류면 그 오류가 원인이에요.
3. 외부 헬스(`/api/v1/health`)가 같이 울리는지 봐요. 같이 울리면 지금 서비스가 막힌 거예요.

## 오류 로그 저장 실패

API 컨테이너가 남긴 `error_log_write_failed` 경고가 1분에 한 건 이상이면 알립니다. 해당 시간의 API 로그와 DB 연결 상태를 확인하세요. 저장에 실패한 오류는 어드민 집계에서 빠집니다.

## heap 부족

Node 프로세스가 heap 한도에 닿아 죽었어요(11-20 · 11-21 사고와 같은 모양). 컨테이너 메모리가 아니라 Node 의 heap 상한이에요.

1. `docker logs --since 30m --timestamps teameet_v1_web | grep -E 'FATAL|Mark-Compact'` — 죽기 직전 GC 줄이 heap 한도 근처인지.
2. `docker inspect -f '{{.HostConfig.Memory}}' teameet_v1_web` 로 컨테이너 한도, `docker stats --no-stream teameet_v1_web` 로 지금 사용량.
3. 같은 일이 하루 여러 번이면 임시 대응이 아니라 원인(붙잡힌 객체)을 봐야 해요. 이전 사고 기록은 `docs/ops/` 와 해당 PR 설명을 봐요.

## web 메모리

web 컨테이너 사용률이 85% 이상으로 10분 이어졌어요. 안정일 때 약 67~70% 였어요. 앞선 신호일 뿐이라 heap 부족을 정확히 예언하진 않아요.

1. `docker stats --no-stream teameet_v1_web`.
2. 방금 배포했다면 메모리가 오르는 중일 수 있어요. 15분 뒤 다시 봐요.

## 5xx 급증

5분에 5xx 가 15건 이상이고 요청의 2% 이상인 상태가 두 번 이어졌어요(배포 직후 3분은 제외).

1. `docker logs --since 10m teameet_nginx | awk '$9 ~ /^5/ {print $9}' | sort | uniq -c` — 502/504 면 web 이나 api 가 응답하지 못한 거예요. 503 은 nginx 요청 제한(`limit_req`)이 거절한 것일 수 있어요: `docker logs --since 10m teameet_nginx 2>&1 | grep -c 'limiting requests'` 가 503 개수와 비슷하면 서버 문제가 아니에요(이 거절은 이 경보에서 이미 빼고 하루 요약의 「요청 제한 거절」로 따로 세요).
2. `docker ps` 로 web · api 상태, 「web 재시작」 · 「heap 부족」 알림이 같이 왔는지 봐요.

## 서버 메모리

서버 사용 가능 메모리가 600MB 밑으로 5분(주의) 또는 300MB 밑으로 3분(긴급)이에요. 4GB 서버(11-24 증설 뒤) 7일 최저는 2,542MB 였어요. 서버 크기를 바꾸면 `infra/monitoring/lib/thresholds.mjs` 의 값도 같이 바꿔요.

1. `free -m` 과 `docker stats --no-stream` 으로 누가 쓰는지.
2. swap 이 같이 늘면 아래 「swap」도 봐요.

## swap

swap 사용이 500MB 를 넘어 10분 이어졌어요(4GB 서버에서는 평소 0). `free -m`, `vmstat 5 3`(si/so 가 계속 0 이 아니면 swap 을 계속 오가는 중).

## 디스크

`/` 사용률이 80%(주의) 또는 90%(긴급)이에요. nginx · postgres 컨테이너 로그는 크기 제한이 없어 천천히 늘어요.

1. `df -h /`.
2. `docker system df`(읽기). 큰 컨테이너 로그는 `docker inspect -f '{{.LogPath}}' <이름>` 의 파일 크기를 `stat` 으로만 봐요.
3. 무거운 `du` · `find` 는 돌리지 않아요(운영 디스크를 붙잡아요).

## 수집기 끊김

수집기 하트비트가 5분 동안 없어요. **서버가 멈췄거나 수집기가 고장난 거예요.**

1. 외부에서: `curl -sS -o /dev/null -w '%{http_code}\n' https://teameet.co.kr/landing`. 응답이 없으면 서버 문제예요(「서버 자체」 · 「외부 헬스」 알림이 같이 올 수 있어요).
2. 서버에서: `systemctl status teameet-ops-metrics.timer teameet-ops-metrics.service`, `journalctl -u teameet-ops-metrics.service -n 30 --no-pager`.
3. 로그에 `[collector] <단계> failed` 가 보이면 그 단계가 원인이에요. 컨테이너를 못 보는 단계(`docker-inspect` · `docker-logs-*`: docker 권한 · 컨테이너 이름)가 실패하거나 숫자를 보내는 `aws` 가 실패하면 하트비트를 일부러 올리지 않아요. 그 밖의 단계 실패는 「수집기 단계 실패」(주의)로 따로 알려요.

## 수집기 단계 실패

운영에만 있는 경보예요. 수집기는 돌지만 일부 단계(인증서 읽기 · nginx 로그 · `df` · `docker stats` · 메모리 읽기 · nginx 로그 보관 성공 기록 읽기)가 5분 내내 실패했어요. 서버는 살아 있어요 — 컨테이너를 못 보는 경우(`docker-inspect` · `docker-logs-*` 실패)만 「수집기 끊김」으로 알려요.

1. 서버에서: `journalctl -u teameet-ops-metrics.service -n 30 --no-pager` 에서 `[collector] <단계> failed` 줄을 봐요.
2. `origin-cert` 면 nginx 컨테이너의 `/etc/letsencrypt` 마운트 아래 `live/teameet.co.kr/fullchain.pem` 을 읽을 수 있는지(`docker inspect` 의 Mounts · 읽기 권한).
3. `nginx-log-archive` 면 `/var/lib/teameet-nginx-logs/last-success` 가 epoch 초 한 줄이 아니거나 미래 시각이에요(파일이 없는 것은 실패가 아니에요).
4. `nginx-logs` 가 시간 초과면 nginx 로그가 매우 큰 거예요(`docker inspect -f '{{.LogPath}}' teameet_nginx` 파일 크기를 `stat` 으로만 봐요). `nginx-logs-truncated` 는 1분에 2만 줄을 넘어 5xx · 요청 수가 실제보다 적게 잡힌다는 뜻이에요. `heap-logs-<컨테이너>-truncated` 는 그 컨테이너가 70초에 2만 줄을 넘게 써서 heap 부족 줄을 놓쳤을 수 있다는 뜻이에요(재시작은 그대로 세요).

## 인증서

오리진 인증서(Let's Encrypt)가 20일 안에 만료돼요. certbot 은 30일 남았을 때 갱신하므로 갱신이 실패하고 있다는 뜻이에요. `systemctl status teameet-prod-certbot.timer`, `journalctl -u teameet-prod-certbot.service -n 30 --no-pager`.

## CPU

서버 CPU 85% 이상 15분, 또는 하루 초과 크레딧 요금이 300크레딧(5 vCPU·시간, 공개 단가로 약 $0.25)을 넘었어요. 서버가 기본 몫(20%)보다 조금 높게 돌면 요금이 시간 단위로 붙었다 말았다 해서 하루 합으로 봐요(11-27 · 11-28 하루 합은 122 · 173). 크레딧 잔고는 같은 상태에서 늘 0 이라 잔고 경보는 두지 않아요. 무제한 모드라 서비스는 느려지지 않고 돈이 나가요. 요청이 늘었는지(봇 포함)는 하루 요약의 요청 수와 봇 비중으로 봐요.

## 서버 자체

EC2 상태 검사가 두 번 연속 실패했어요. 콘솔의 인스턴스 상태 검사를 보고, 응답이 없으면 재부팅은 사용자 판단이에요(알림 문서는 재부팅을 하지 않아요).

## RDS

CPU 60% 이상 · 남는 메모리 35MB 미만 · 연결 40 이상 · 저장 공간 4GB 미만 중 하나예요. 남는 메모리는 평소에도 51~73MB 라 경계에 가까워요 — 매일 울리면 임계값을 조정해요(README). 연결이 평소 7~8 인데 급증했다면 API 폭주나 연결 누수를 의심해요.

## 외부 헬스

Route 53 이 밖에서 `/api/v1/health`(DB 가 안 되면 오류) 또는 `/manifest.webmanifest`(web 이 살아 있는지)을 3번 연속 열지 못했어요. 두 개가 같이 오면 서버 앞단이나 nginx, 하나만 오면 해당 컨테이너예요.

`/manifest.webmanifest` 는 웹 컨테이너가 직접 답하는 가벼운 정적 주소라 웹이 죽으면 실패하고, 화면을 그리지 않아 서버 CPU 를 쓰지 않아요.

확인은 버지니아 북부 · 도쿄 · 싱가포르 세 지역에서 30초마다 해요(Route 53 최소 개수, 2026-11-30 에 기본 8개 지역에서 줄였어요). 3번 연속 실패면 체크가 「실패」로 바뀌고(약 1분 반), 경보는 그 상태가 3분 이어지면 울려요.

## 엣지 WAF

엣지 WAF(`teameet-edge-waf`, 운영 · alpha 가 함께 쓰는 웹 ACL)의 IP 별 속도 규칙에 걸린 요청이 5분 안에 있었어요. 두 경보 모두 `[주의][운영]` 으로 오지만 alpha 요청일 수도 있어요. 규칙 설명은 [`edge-cloudfront.md`](edge-cloudfront.md) 4절이에요.

| 경보 | 뜻 | 흔한 원인 |
|---|---|---|
| `teameet-edge-waf-ip3000-blocked` | `RateLimitPerIp`(IP 별 5분 3,000건)가 요청을 막았어요 | 대량 접속 · 긁어 가기. 한 IP 를 여럿이 쓰는 곳(사무실 · 행사장)이면 사람이 막혔을 수 있어요 |
| `teameet-edge-waf-auth-rate-matched` | `RateLimitAuthEndpoints`(인증 경로, `/api/v1/auth/me` 제외, IP 별 5분 100건)에 걸렸어요. 막힌 수와 센 수의 합이라 규칙이 Count 인 동안에도 울려요 | 로그인 · 가입 남용, 또는 한 IP 에 사람이 몰린 가입 |

1. WAF 로그(us-east-1 로그 그룹 `aws-waf-logs-teameet-edge`)를 Logs Insights 로 봐요: `terminatingRuleId` 가 `RateLimitPerIp` 인 것, 또는 `nonTerminatingMatchingRules` 에 `RateLimitAuthEndpoints` 가 든 것(그 규칙이 Block 이 된 뒤에는 `terminatingRuleId`). Host 로 운영 · alpha 를 가르고, User-Agent · 나라 · 경로를 봐요. 로그의 `cookie` · `authorization` 값은 `REDACTED` 로 가려져 있어 로그인 여부는 로그로 알 수 없어요.
2. 브라우저 · 앱 요청이 걸렸으면 사람이 막힌 거예요. 규칙을 Count 로 돌릴지는 사용자 판단이에요(알림 문서는 WAF 를 바꾸지 않아요).
3. 우리 QA · 캡처(alpha, 같은 IP 에서 HeadlessChrome · curl)면 그대로 둬요.

## nginx 로그 보관

`teameet-prod-nginx-log-archive` · `teameet-alpha-nginx-log-archive` — 26시간 동안 nginx 로그 S3 보관([`nginx-logs.md`](nginx-logs.md))이 한 번도 성공하지 않았어요. 그날 밤 세 번(00:15 KST 무렵, 15분 간격)이 모두 실패했거나, 타이머가 돌지 않았거나, 수집기가 성공을 올리지 못한 거예요. 운영 · alpha 모두 `[주의]` 예요.

- 보관 스크립트는 실패가 하나도 없을 때만 `/var/lib/teameet-nginx-logs/last-success` 에 실행 시각(epoch 초)을 써요. 수집기는 새 값을 볼 때마다 지표 `NginxLogArchiveSuccess` 에 1 을 **그 성공 시각으로** 한 번 올려요.
- 판정은 「백업」 경보와 같은 모양이에요: 1시간 칸 합계 < 1 이 26칸 연속, 데이터 없음 = 위반. 한 밤을 통째로 놓치면 다음 날 새벽(대략 04~06시 KST)에 울려요 — CloudWatch 는 26칸보다 조금 넓은 범위(축소 시험에서 칸 수 + 2 안팎)에 성공이 남아 있으면 그것을 세요. 같은 밤 재시도로 성공하면 울리지 않아요. 수집기가 하루 넘게 멈춰도 울려요(그 전에 「수집기 끊김」이 먼저 와요).
- 서버의 도커 로그(운영 기준 며칠~2주)가 남아 있는 동안 고치면 다음 실행이 빠진 날을 채워요. 오늘 안에 봐요.

1. 서버에서: `systemctl status teameet-nginx-log-archive.service teameet-nginx-log-archive.timer`, `journalctl -u teameet-nginx-log-archive.service --since -2d --no-pager`. `[nginx-log-archive]` 줄에 실패 이유(올리기 실패 · S3 크기 · 체크섬 불일치 · S3 목록 실패(권한) · 빈 원본 · S3 의 다른 내용)가 있어요. journal 에 `Start request repeated too quickly` 가 있으면 그날 세 번 다 실패하고 네 번째 시작이 거절된 거예요(서비스 `Result` 는 `start-limit-hit` 이 아니라 마지막 실패 이유 그대로예요 — 2026-11-30 alpha 의 systemd 252 실측).
2. `sudo cat /var/lib/teameet-nginx-logs/last-success` 를 `date -d @<값>` 으로 읽어요. 최근 성공이 있는데 경보가 울렸으면 수집기 쪽이에요: `journalctl -u teameet-ops-metrics.service -n 30 --no-pager` 의 `[collector] nginx-log-archive failed`.
3. 못 올린 압축본은 `/var/lib/teameet-nginx-logs/spool/` 에 남아 있어요(지우지 않아요). 원인을 고친 뒤 다시 돌리는 법은 [`nginx-logs.md`](nginx-logs.md) 「실패했을 때」예요.

## 백업

`teameet-prod-backup-missing` — 26시간 안에 백업이 성공하지 않았어요. 절차는 [`prod-backup.md`](prod-backup.md) 「실패 감지」를 따라요.

이 경보는 손으로 만든 것이라 `infra/monitoring/install.mjs` 가 만들거나 바꾸거나 지우지 않아요(`--teardown` 도 남겨요). 다시 만들거나 고칠 때 기준이 되는 지금 정의예요(2026-11-29 18시 KST `describe-alarms` 실측). 경보를 손으로 바꾸면 이 표도 같이 고쳐요.

| 항목 | 값 |
|---|---|
| 지표 | `Teameet/Backup` · `BackupSuccess`(차원 없음) — 백업 스크립트가 성공했을 때만 1 을 올려요 |
| 판정 | 1시간(3,600초) 칸마다 합계(`Sum`) < 1, 26칸 연속 모두 위반일 때 울림 — 마지막 성공 26시간 뒤 1시간 안에 울려요 |
| 데이터 없음 | 위반(`breaching`) — 스크립트 실패 · 타이머 멈춤 · 서버 꺼짐을 모두 잡아요 |
| 알림 | ALARM · OK 둘 다 SNS `teameet-prod-ops-alerts`(메일) |
| 설명 | `Teameet prod DB backup did not succeed in the last 26 hours (26 x 1h periods, all breaching; missing = breaching)` |

26시간짜리 칸 하나로 두지 않아요. 칸 경계가 날마다 밀려 실패 뒤 며칠 늦게 울릴 수 있어요(11-24 실측 약 79시간). 실패가 이어지는 동안은 ALARM 에 머물러 다시 메일을 보내지 않아요.

## Slack 전달 실패

`teameet-ops-slack-errors` — Slack 으로 보내는 Lambda 가 실패했어요(웹훅 만료 · Slack 장애). 이 경보는 기존 주제(`teameet-prod-ops-alerts`)의 **메일**로만 와요(두 번째 길). 웹훅을 넣은 뒤에는 이 주제에 다른 경보가 없어서 메일이 오면 실제로 Slack 이 막힌 거예요(웹훅이 없는 동안에는 제목 `Teameet ops alert` 메일이 평소 알림이에요). 확인: Lambda `teameet-ops-slack` 의 CloudWatch 로그. 웹훅을 새로 만들었다면 SSM 매개변수만 바꾸면 돼요(Lambda 는 호출마다 읽어요).
