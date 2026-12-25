# 앞단 응답 대기 — 사용자가 실제로 만나는 60초 벽 (CloudFront 오리진 응답 대기)

> **상태(2026-11-29): 운영·alpha 모두 앞단은 CloudFront 이고, 사용자가 보는 상한은 CloudFront 의
> 오리진 응답 대기 60초다.** 앞단 구조 전체는 `docs/ops/edge-cloudfront.md`.

CloudFront 는 오리진(서버)이 **60초 동안 응답 바이트를 하나도 안 보내면** 연결을 끊고 504 를 준다.
`deploy/nginx.conf`·`deploy/nginx.alpha.conf` 의 대진 생성 3라우트는 `proxy_read_timeout 180s` 라 nginx 가 먼저
끊지 않지만, 그 앞의 CloudFront 가 60초에 끊는다.

이 값은 **이 저장소 코드로 바꿀 수 없다.** 저장소에 앞단 IaC 가 없고(terraform/cdk/cfn 0건) 배포 스크립트도
CloudFront 배포 설정을 바꾸지 않는다. AWS 쪽 수동 작업이다.

---

## 1. 현재 값

| 항목 | 값 | 출처 |
|---|---|---|
| CloudFront 오리진 응답 대기(`OriginReadTimeout`) | 운영·alpha 배포 모두 **60초** | 2026-11-29 `get-distribution-config` |
| 오리진 keep-alive(`OriginKeepaliveTimeout`) | 5초 | 같음 |
| 계정 한도 "Response timeout per origin" | 적용값 180초(AWS 기본값 120초). 180초 상향 요청은 2026-11-23 에 넣었고 요청 상태 표시는 `CASE_OPENED` | 2026-11-29 Service Quotas 조회 |
| nginx `proxy_read_timeout`(대진 생성 3라우트) | 180초 | `deploy/nginx.conf`, `deploy/nginx.alpha.conf` |
| nginx `proxy_read_timeout`(그 외 전부) | 60초(nginx 기본값, 미지정) | 같은 파일 |
| 앱 상한(긴 어드민 트랜잭션) | **50초** = Prisma `timeout 45초` + `maxWait 5초` | `apps/v1_api/src/tournaments/league-fixture-generator.service.ts` `TRANSACTION_TIMEOUT_MS` 주석, `league-match-admin.service.ts`·`league-series-admin.service.ts`·`templates/bracket-template.service.ts` 등 |

확인 명령(읽기 전용):

```bash
aws cloudfront list-distributions \
  --query 'DistributionList.Items[].{id:Id,aliases:Aliases.Items}' --output table
aws cloudfront get-distribution-config --id "$DISTRIBUTION_ID" \
  --query 'DistributionConfig.Origins.Items[].{host:DomainName,readTimeout:CustomOriginConfig.OriginReadTimeout}'
aws service-quotas get-service-quota --region us-east-1 --service-code cloudfront \
  --quota-code L-AECE9FA7 --query 'Quota.Value'
```

---

## 2. 왜 상한이 중요한가 — "실패했다고 보이는데 저장은 됐다"

CloudFront 가 연결을 끊어도 Nest/Express 는 핸들러를 중단하지 않는다. 프런트에도 게이트가 없다
(`apps/v1_web/src/lib/api-client.ts` 에 `AbortSignal`·`timeout` 0건). 그래서 앱 트랜잭션이 60초보다 오래 돌 수 있으면
운영자는 504 를 보고 실패로 읽는데 DB 에는 그대로 커밋된다. 다시 '자동 생성' 을 누르면 409
`LEAGUE_FIXTURES_ALREADY_EXIST`, '교체' 를 골라도 방금 만들어진 경기 때문에 또 409 — 운영자가 자력으로 못 빠져나오는
상태가 된다.

그래서 **앱이 먼저 포기**한다. 긴 어드민 트랜잭션은 최악 50초라 60초 벽 안에서 끝나고, 만료되면 쓰기가 전부
롤백된다. 대회 리그 대진 생성(`league-fixture-generator.service.ts`)은 만료를 `LEAGUE_FIXTURES_GENERATION_TIMEOUT` 으로
번역해 "아무것도 저장되지 않았다"고 알려 준다.

```
운영자가 '자동 생성' 클릭
        │
        ├─ 0s ──── CloudFront ── nginx ── NestJS ── Prisma $transaction 시작
        │
        ├─ ≤50s ── 끝나거나, 만료돼 롤백 → 운영자가 받는 결과 = DB 상태
        │
        └─ 60s ─── CloudFront 오리진 응답 대기 끝(앱이 그 전에 답한다)
```

이 부등식(앱 상한 < 60초)은 `apps/v1_api/src/tournaments/league-fixture-generator.service.spec.ts` 의 D4 시험이 못박는다.
대신 잃는 것: **50초 안에 못 끝나는 큰 조는 한 번에 만들 수 없다**(롤백된다).

---

## 3. 오리진 응답 대기를 올리려면 (180초 검토 중)

올리는 이유는 **큰 조를 한 번에 만들게 하는 것** 하나다. 그러려면 아래 셋을 함께 바꿔야 한다 — 하나만 올리면 상한이
다른 곳으로 옮겨갈 뿐 증상은 같다.

1. 계정 한도(1절)가 목표값 이상인지 확인한다.
2. CloudFront 배포별 서버 오리진의 `OriginReadTimeout` 을 올린다. 배포 단위라 운영·alpha 를 따로 바꿀 수 있다 — alpha 먼저.
3. 앱 트랜잭션 상한(`timeout` + `maxWait`)을 새 값보다 낮은 선까지 올린다(코드 변경, D4 시험의 `60_000` 도 같이).
   **앱 상한이 50초인 동안에는 1·2 를 해도 만들 수 있는 조의 크기가 달라지지 않는다.**

nginx 의 대진 생성 3라우트는 이미 180초다. 나머지 라우트는 nginx 기본 60초에서 먼저 끊으므로, 60초를 넘겨야 하는
라우트가 생기면 그 라우트에 `deploy/nginx.alpha.conf` 주석의 모양으로 location 을 더한다. `proxy_send_timeout`(60초)은
요청 본문을 보내는 사이의 대기라 이 한도와 무관하고, 클라이언트 쪽 `keepalive_timeout`(nginx 이미지 기본 65초)도 응답
대기와 상관없다.

### 3-1. 바꾸기 (배포 하나씩)

```bash
aws cloudfront get-distribution-config --id "$DISTRIBUTION_ID" --output json > cf-before.json   # 되돌리기 재료
python3 - <<'PY'
import json
d = json.load(open('cf-before.json'))
cfg = d['DistributionConfig']
for o in cfg['Origins']['Items']:
    if 'CustomOriginConfig' in o:   # 서버 오리진만 — S3 오류 안내 오리진은 건드리지 않는다
        o['CustomOriginConfig']['OriginReadTimeout'] = 180
json.dump(cfg, open('cf-new.json', 'w'))
print(d['ETag'])
PY
aws cloudfront update-distribution --id "$DISTRIBUTION_ID" --if-match "<위에서 출력한 ETag>" \
  --distribution-config file://cf-new.json
aws cloudfront wait distribution-deployed --id "$DISTRIBUTION_ID"
```

### 3-2. 영향 범위 — 반드시 먼저 읽을 것

오리진 응답 대기는 **그 오리진으로 가는 모든 경로**에 걸린다(대진 생성만이 아니다). 바뀌는 것: 느린 백엔드가 있을 때
공개 읽기 경로도 사용자가 실패를 아는 데 최대 3배 오래 걸린다. 얻는 것: 큰 조를 나누지 않고 한 번에 만든다.
60초는 "빨리 실패", 180초는 "큰 작업을 한 번에" 를 택하는 값이다.

### 3-3. 바꾼 뒤 확인

```bash
# ① 값이 실제로 바뀌었는지
aws cloudfront get-distribution-config --id "$DISTRIBUTION_ID" \
  --query 'DistributionConfig.Origins.Items[].CustomOriginConfig.OriginReadTimeout'   # 180 기대

# ② 살아 있는지 (반드시 새 연결로 — 기존 연결 재사용은 착시를 만든다)
curl -sS --no-keepalive -o /dev/null -w '%{http_code}\n' https://alpha.teameet.co.kr/landing
curl -sS --no-keepalive -o /dev/null -w '%{http_code}\n' https://teameet.co.kr/landing
```

`--no-keepalive` 를 빠뜨리면 안 되는 이유는 `docs/ops/maintenance-mode.md` 의 "해제 확인은 반드시 새 연결로 한다" 절에
실사고와 함께 적혀 있다.

**③ end-to-end 실측이 진짜 확인이다.** alpha 에서 큰 조(예: 8팀 2회전 56대진) 자동 생성을 돌려
`curl -w '%{http_code} %{time_total}'` 로 상태코드와 소요를 같이 찍는다(`CLAUDE.md` "Alpha 실측 검증").

### 3-4. 되돌리기

`cf-before.json` 의 값(60)으로 같은 절차를 다시 한다(ETag 는 새로 받는다). 서비스 중단은 없다.

---

## 4. 60초 안에서 쓰는 운영 수칙

**전부 운영 수칙이고 코드 변경이 아니다.**

1. **큰 조를 한 번에 만들지 않는다.** 자동 생성이 오래 걸리는 것은 대진 수 때문이다
   (8팀 2회전 = 56대진, 대진마다 경기·사이드·라인업·참가자·감사 행). 조를 나눠 생성하면 각 요청이 50초 아래로 내려간다.
2. **504 를 받으면 다시 누르기 전에 실제 상태부터 본다.** 504 는 "실패"가 아니라 "모른다"는 뜻이다.
   어드민 대진 목록을 새로고침해 대진이 들어갔는지 확인한 뒤에 다음 행동을 정한다.
3. **승강 확정(promotions/commit)은 504 를 받아도 한 번 더 눌러 본다.** 이미 확정됐다면 409
   `PROMOTION_ALREADY_DECIDED` 로 사실대로 답하도록 돼 있어 재시도가 안전하다.
4. **한가한 시간대에 한다.** DB 경합이 적을수록 트랜잭션이 상한 아래로 끝날 확률이 높아진다.

---

## 관련 파일

- `deploy/nginx.conf` · `deploy/nginx.alpha.conf` — 대진 생성 3라우트의 `proxy_read_timeout 180s` 중첩 location 과 그 근거 주석
- `apps/v1_api/src/tournaments/league-fixture-generator.service.ts` — `TRANSACTION_TIMEOUT_MS`(앱이 먼저 포기하는 이유)
- `docs/ops/edge-cloudfront.md` — 앞단 현재 상태·캐시 설계·WAF
- `docs/ops/maintenance-mode.md` — 계획 점검 절차. 확인 명령·`--no-keepalive` 주의사항의 출처
