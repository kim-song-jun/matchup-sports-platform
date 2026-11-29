#!/usr/bin/env bash
# 웹 컨테이너 개수(V1_WEB_REPLICAS) 설정이 실제 도구에서 해석되는지 본다.
#  - compose: 기본(개수 1)은 v1_web_b 를 내지 않고 `--profile web-pair` 일 때만 낸다. nginx 웹 설정 마운트는 개수와 무관한 nginx-live/web 이다.
#  - nginx: prod·alpha 설정 × 개수 1·2 모두 `nginx -t` 를 통과하고, 개수 1 의 upstream 은 v1_web 하나다.
#  - 건강검사: 앱 서비스마다 배포 대기 예산·시작 직후 간격이 맞고, compose 의 검사 명령이 이미지 베이스에서 healthy 기준대로 판정한다.
# docker(compose v2)가 필요하다. nginx 는 compose 에 고정된 이미지를 쓴다(NGINX_TEST_IMAGE 로 바꿀 수 있다).
set -Eeuo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "${ROOT_DIR}/deploy"
WORK="$(mktemp -d)"
PROBE_CONTAINERS=''
# 트랩 안에서도 set -e 가 살아 있어, 정리 실패가 그대로면 통과한 시험이 1 로 끝나고 WORK 도 남는다.
trap '[[ -z "${PROBE_CONTAINERS}" ]] || docker rm -f ${PROBE_CONTAINERS} >/dev/null || echo "[web-pair-config] 가짜 서버 컨테이너를 지우지 못했습니다(이미 멈춰 지워졌을 수 있습니다)" >&2; rm -rf "${WORK}"' EXIT
failures=0
pass() { printf '  ok    %s\n' "$1"; }
fail() { printf '  FAIL  %s\n' "$1"; failures=$((failures + 1)); }

printf 'DB_PASSWORD=x\nJWT_SECRET=y\n' > "${WORK}/env"
export V1_API_IMAGE=api@sha256:aaa V1_WEB_IMAGE=web@sha256:bbb ALPHA_API_IMAGE=api@sha256:aaa ALPHA_WEB_IMAGE=web@sha256:bbb

echo '[web-pair-config] compose'
prod=(docker compose -f docker-compose.prod.yml --env-file "${WORK}/env")
alpha=(docker compose -f docker-compose.prod.yml -f docker-compose.alpha.yml --env-file "${WORK}/env")

services_of() { "$@" config --services | sort | tr '\n' ' '; }
if [[ "$(services_of "${prod[@]}")" != *v1_web_b* ]]; then pass 'prod 기본은 v1_web_b 를 내지 않는다'; else fail 'prod 기본에 v1_web_b 가 있다'; fi
if [[ "$(services_of "${prod[@]}" --profile web-pair)" == *v1_web_b* ]]; then pass 'prod --profile web-pair 는 v1_web_b 를 낸다'; else fail 'prod 프로필에 v1_web_b 가 없다'; fi
if [[ "$(services_of "${alpha[@]}")" != *v1_web_b* ]]; then pass 'alpha 도 프로필 없이는 v1_web_b 를 내지 않는다'; else fail 'alpha 기본에 v1_web_b 가 있다'; fi

mount_source() { "$@" config | awk '/target: \/etc\/nginx\/teameet-web/ { print prev } { if ($1 == "source:") prev = $2 }'; }
# 개수에 맞는 nginx-web/<개수> 는 배포가 nginx-live/web 에 채운다(test-nginx-live-reload.sh). 마운트는 개수와 무관하다.
for v in '' 1 2; do
  [[ "$(V1_WEB_REPLICAS="${v}" mount_source "${prod[@]}")" == */nginx-live/web ]] && pass "prod 개수 '${v}': 마운트는 nginx-live/web" || fail "prod 개수 '${v}': 마운트가 nginx-live/web 이 아니다"
  [[ "$(V1_WEB_REPLICAS="${v}" mount_source "${alpha[@]}")" == */nginx-live/web ]] && pass "alpha 개수 '${v}': 마운트는 nginx-live/web" || fail "alpha 개수 '${v}': 마운트가 nginx-live/web 이 아니다"
done

web_b_mounts="$("${prod[@]}" --profile web-pair config | awk '/^  v1_web_b:/ { in_b = 1; next } /^  [a-z_0-9]+:/ { in_b = 0 } in_b && /source: v1_web_b_image_cache|ports:|published:/ { print $0 }')"
if grep -q 'v1_web_b_image_cache' <<<"${web_b_mounts}" && ! grep -qE 'ports:|published:' <<<"${web_b_mounts}"; then
  pass 'v1_web_b 는 자기 이미지 캐시 볼륨을 쓰고 호스트 포트를 열지 않는다'
else
  fail 'v1_web_b 의 볼륨·포트가 기대와 다르다'
fi

echo '[web-pair-config] 종료 유예 · 배포 건강 대기'
duration_seconds() { # compose 가 쓰는 30s · 1m0s 같은 길이를 초로 바꾼다
  awk -v d="$1" 'BEGIN { s = 0; while (match(d, /^[0-9]+[hms]/)) { n = substr(d, 1, RLENGTH - 1) + 0; u = substr(d, RLENGTH, 1); s += n * (u == "h" ? 3600 : u == "m" ? 60 : 1); d = substr(d, RLENGTH + 1) } if (d != "") exit 1; print s }' ||
    { echo "[web-pair-config] compose 에서 길이 값을 읽지 못했습니다: '$1'" >&2; return 1; }
}
web_config="$("${prod[@]}" --profile web-pair config --format json)"
for service in v1_web v1_web_b; do
  grace="$(duration_seconds "$(jq -r ".services.${service}.stop_grace_period // \"10s\"" <<<"${web_config}")")"
  if (( grace > 10 )); then
    pass "${service}: 종료 유예 ${grace}초 — Docker 기본 10초보다 길다"
  else
    fail "${service}: 종료 유예가 Docker 기본 10초 이하다(${grace}초) — 느린 서버 렌더가 잘린다"
  fi
done
alpha_config="$("${alpha[@]}" --profile web-pair config --format json)"
# 산술식 안의 명령 치환은 실패해도 set -e 가 잡지 못해 값이 빈 채로 계산된다 — 변수로 먼저 받는다.
poll_seconds="$(env -u WEB_HEALTH_ATTEMPTS -u WEB_HEALTH_POLL_SECONDS bash -c 'source ./web-replicas-common.sh && echo "${WEB_HEALTH_POLL_SECONDS}"')"
wait_budget="$(env -u WEB_HEALTH_ATTEMPTS -u WEB_HEALTH_POLL_SECONDS bash -c 'source ./web-replicas-common.sh && echo $(( WEB_HEALTH_ATTEMPTS * WEB_HEALTH_POLL_SECONDS ))')"
health_value() { jq -r --arg s "$2" --arg k "$3" '.services[$s].healthcheck[$k] // empty' <<<"$1"; }
for target in prod alpha; do
  if [[ "${target}" == prod ]]; then config="${web_config}"; else config="${alpha_config}"; fi
  for service in v1_api v1_web v1_web_b v1_game_operations_worker; do
    # duration_seconds 는 빈 값을 0 으로 바꾸므로 값이 있는지 먼저 본다.
    start_period_value="$(health_value "${config}" "${service}" start_period)"
    interval_value="$(health_value "${config}" "${service}" interval)"
    start_interval_value="$(health_value "${config}" "${service}" start_interval)"
    check_retries="$(health_value "${config}" "${service}" retries)"
    if [[ -z "${start_period_value}" || -z "${interval_value}" || -z "${start_interval_value}" || ! "${check_retries}" =~ ^[1-9][0-9]*$ ]]; then
      fail "${target} ${service}: healthcheck 의 start_period·interval·start_interval·retries 중 없는 값이 있다"
      continue
    fi
    start_period="$(duration_seconds "${start_period_value}")"
    check_interval="$(duration_seconds "${interval_value}")"
    start_interval="$(duration_seconds "${start_interval_value}")"
    # 워커는 이 예산이 아니라 alpha-release-common.sh 의 wait_for_alpha_worker_healthy(36 × 5초)가 기다린다 — 길이는 같다.
    health_window=$(( start_period + check_interval * check_retries ))
    if (( wait_budget > health_window )); then
      pass "${target} ${service}: 배포의 healthy 대기 ${wait_budget}초가 healthcheck 가 실패를 확정하는 창 ${health_window}초보다 길다"
    else
      fail "${target} ${service}: 배포의 healthy 대기 ${wait_budget}초가 healthcheck 실패 확정 창 ${health_window}초 이하다 — 늦게 뜨는 정상 컨테이너에서 배포가 먼저 실패한다"
    fi
    # start_interval 은 start_period 안에서만 쓰인다. 준비된 컨테이너를 배포가 알아차리기까지 최대 start_interval + 폴링이 걸리고,
    # 이 합이 예전 첫 검사 시각(시작 10초 뒤)보다 짧아야 healthy 판정이 늦어지지 않는다. 폴링이 start_interval 보다 길면 그만큼 더 기다린다.
    if (( start_interval >= 1 && start_period > start_interval && poll_seconds <= start_interval && start_interval + poll_seconds <= 10 )); then
      pass "${target} ${service}: 시작 뒤 ${start_period}초 동안 ${start_interval}초마다 보고 배포는 ${poll_seconds}초마다 본다(늦음 최대 $(( start_interval + poll_seconds ))초)"
    else
      fail "${target} ${service}: start_interval ${start_interval}초·배포 폴링 ${poll_seconds}초·start_period ${start_period}초 — 폴링이 start_interval 보다 길거나, 합이 10초를 넘거나, start_interval 이 start_period 안에 들지 않는다(새 컨테이너의 healthy 판정이 늦어진다)"
    fi
  done
done
if grep -rq 'non_idempotent' nginx-web/; then
  fail 'nginx-web 재시도 설정에 non_idempotent 가 있다 — 보낸 POST 가 다른 웹으로 다시 가 두 번 처리된다'
else
  pass 'nginx-web 재시도 설정은 non_idempotent 를 켜지 않는다'
fi

echo '[web-pair-config] 건강검사 판정'
# compose 의 검사 명령을 앱 이미지의 베이스(Dockerfile 의 `FROM … AS base`)에서 가짜 응답에 돌린다.
# 앱 이미지는 베이스에 앱만 얹으므로 검사 명령이 쓰는 sh·wget·grep 은 베이스 것 그대로다.
# 응답은 /tmp/health-status·/tmp/health-body 를 요청마다 읽는다. 처음에는 200·빈 본문이다.
fake_health_js="$(cat <<'JS'
const http = require('node:http');
const fs = require('node:fs');
fs.writeFileSync('/tmp/health-status', '200');
fs.writeFileSync('/tmp/health-body', '');
for (const port of [3013, 8121, 8122]) {
  http
    .createServer((req, res) => {
      res.writeHead(Number(fs.readFileSync('/tmp/health-status', 'utf8')), { 'content-type': 'application/json' });
      res.end(fs.readFileSync('/tmp/health-body', 'utf8'));
    })
    .listen(port, '127.0.0.1');
}
JS
)"
base_image() { awk '$1 == "FROM" && $NF == "base" { print $2; exit }' "$1"; }
# start_fake_health <이미지> — 컨테이너 id 를 FAKE_HEALTH_ID 에 둔다(명령 치환 안에서 부르면 정리 목록에 남지 않는다).
# 세 포트가 모두 한 번 답할 때까지 기다린다 — 첫 요청이 느려 첫 판정이 시간 초과로 갈리지 않게.
start_fake_health() {
  FAKE_HEALTH_ID="$(docker run -d --rm --log-driver none "$1" node -e "${fake_health_js}")"
  PROBE_CONTAINERS="${PROBE_CONTAINERS} ${FAKE_HEALTH_ID}"
  for _ in $(seq 1 30); do
    docker exec "${FAKE_HEALTH_ID}" sh -c 'for p in 3013 8121 8122; do wget -q -T 10 -O /dev/null "http://127.0.0.1:${p}/" || exit 1; done' 2>/dev/null && return 0
    sleep 1
  done
  echo "[web-pair-config] 가짜 건강 응답 서버가 답하지 않았습니다 ($1)" >&2
  return 1
}
api_base="$(base_image Dockerfile.v1-api)"
web_base="$(base_image Dockerfile.v1-web)"
[[ -n "${api_base}" && -n "${web_base}" ]] || { echo '[web-pair-config] Dockerfile 에서 베이스 이미지를 읽지 못했습니다' >&2; exit 1; }
start_fake_health "${api_base}"
api_probe="${FAKE_HEALTH_ID}"
web_probe="${api_probe}"
if [[ "${web_base}" != "${api_base}" ]]; then
  start_fake_health "${web_base}"
  web_probe="${FAKE_HEALTH_ID}"
fi

# expect_health <prod|alpha> <서비스> <HTTP 상태> <응답 본문> <healthy|unhealthy> <설명>
expect_health() {
  local target="$1" service="$2" status="$3" body="$4" want="$5" why="$6"
  local config container got
  local -a test_cmd=()
  if [[ "${target}" == prod ]]; then config="${web_config}"; else config="${alpha_config}"; fi
  case "${service}" in v1_web | v1_web_b) container="${web_probe}" ;; *) container="${api_probe}" ;; esac
  while IFS= read -r part; do test_cmd+=("${part}"); done < <(jq -r --arg s "${service}" '.services[$s].healthcheck.test[]' <<<"${config}")
  docker exec "${container}" sh -c 'printf "%s" "$1" > /tmp/health-status && printf "%s" "$2" > /tmp/health-body' _ "${status}" "${body}"
  case "${test_cmd[0]:-}" in
    CMD) if docker exec "${container}" "${test_cmd[@]:1}"; then got=healthy; else got=unhealthy; fi ;;
    CMD-SHELL) if docker exec "${container}" /bin/sh -c "${test_cmd[1]}"; then got=healthy; else got=unhealthy; fi ;;
    *) fail "${target} ${service}: healthcheck test 의 형식(${test_cmd[0]:-없음})을 모른다"; return 0 ;;
  esac
  if [[ "${got}" == "${want}" ]]; then
    pass "${target} ${service}: ${why} → ${want}"
  else
    fail "${target} ${service}: ${why} → ${want} 이어야 하는데 ${got}"
  fi
}
api_ok='{"status":"success","data":{"service":"v1_api","checks":{"db":true}},"timestamp":"2026-11-29T00:00:00.000Z"}'
api_db_false='{"status":"success","data":{"service":"v1_api","checks":{"db":false}},"timestamp":"2026-11-29T00:00:00.000Z"}'
# 워커 /health 는 POISONED 잡이 남으면 status 가 degraded 로 굳는다. 배포 판정은 deploymentStatus 만 본다.
worker_ok='{"status":"degraded","deploymentStatus":"healthy","acceptingClaims":true,"activeHandlers":0,"registeredHandlers":12}'
worker_wrapped_ok='{"status":"success","data":{"status":"healthy","deploymentStatus":"healthy"}}'
worker_not_ready='{"status":"not_ready","deploymentStatus":"not_ready","acceptingClaims":false,"activeHandlers":0,"registeredHandlers":0}'
for target in prod alpha; do
  for service in v1_web v1_web_b; do
    expect_health "${target}" "${service}" 200 '<!DOCTYPE html><html></html>' healthy '/landing 200'
    expect_health "${target}" "${service}" 500 'Internal Server Error' unhealthy '/landing 500'
  done
  expect_health "${target}" v1_api 200 "${api_ok}" healthy '200 + checks.db true'
  expect_health "${target}" v1_api 200 "${api_db_false}" unhealthy '200 + checks.db false'
  expect_health "${target}" v1_api 503 "${api_ok}" unhealthy '503 (본문은 db true)'
  expect_health "${target}" v1_game_operations_worker 200 "${worker_ok}" healthy '200 + deploymentStatus healthy(status degraded)'
  expect_health "${target}" v1_game_operations_worker 503 "${worker_ok}" unhealthy '503 (본문은 deploymentStatus healthy)'
done
expect_health prod v1_game_operations_worker 200 "${worker_wrapped_ok}" healthy '200 + data.deploymentStatus healthy'
expect_health prod v1_game_operations_worker 200 "${worker_not_ready}" unhealthy '200 + deploymentStatus not_ready'
# alpha 오버레이의 워커 검사는 상태 코드만 본다(운영과 다르다).
expect_health alpha v1_game_operations_worker 200 "${worker_not_ready}" healthy '200 + deploymentStatus not_ready'

echo '[web-pair-config] nginx -t'
image="${NGINX_TEST_IMAGE:-$(awk '/^  nginx:/ { in_n = 1; next } in_n && $1 == "image:" { print $2; exit }' docker-compose.prod.yml)}"
[[ -n "${image}" ]] || { echo '[web-pair-config] nginx 이미지를 읽지 못했습니다' >&2; exit 1; }
for host in teameet.co.kr alpha.teameet.co.kr; do
  mkdir -p "${WORK}/le/live/${host}"
  openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj "/CN=${host}" \
    -keyout "${WORK}/le/live/${host}/privkey.pem" -out "${WORK}/le/live/${host}/fullchain.pem" 2>/dev/null
done
mkdir -p "${WORK}/maint" "${WORK}/www"
printf 'add_header X-Teameet-Release "t" always;\n' > "${WORK}/meta.conf"

nginx_run() { # <conf> <개수> <nginx 인자...>
  local conf="$1" replicas="$2"
  shift 2
  docker run --rm --add-host v1_web:127.0.0.1 --add-host v1_web_b:127.0.0.1 --add-host v1_api:127.0.0.1 \
    -v "${PWD}/${conf}:/etc/nginx/conf.d/default.conf:ro" \
    -v "${PWD}/aasa:/etc/nginx/teameet-aasa:ro" \
    -v "${PWD}/maintenance:/etc/nginx/teameet-maintenance:ro" \
    -v "${WORK}/maint:/etc/nginx/maintenance:ro" \
    -v "${WORK}/meta.conf:/etc/nginx/snippets/teameet-release-metadata.conf:ro" \
    -v "${PWD}/nginx.security-headers.conf:/etc/nginx/snippets/teameet-security-headers.conf:ro" \
    -v "${PWD}/nginx.proxy-hide-security-headers.conf:/etc/nginx/snippets/teameet-proxy-hide-security-headers.conf:ro" \
    -v "${PWD}/robots.alpha.txt:/etc/nginx/teameet-robots/robots.txt:ro" \
    -v "${WORK}/le:/etc/letsencrypt" -v "${WORK}/www:/var/www/certbot" \
    -v "${PWD}/nginx-web/${replicas}:/etc/nginx/teameet-web:ro" \
    "${image}" nginx "$@" 2>&1
}
for conf in nginx.conf nginx.alpha.conf; do
  for replicas in 1 2; do
    result="$(nginx_run "${conf}" "${replicas}" -t || true)"
    if grep -q 'test is successful' <<<"${result}"; then
      pass "${conf} 개수 ${replicas}: nginx -t 통과"
    else
      fail "${conf} 개수 ${replicas}: nginx -t 실패"
    fi
  done
  one="$(nginx_run "${conf}" 1 -T | awk '/^upstream v1_web \{/ { in_u = 1 } in_u { print } in_u && /^\}/ { in_u = 0 }')"
  two="$(nginx_run "${conf}" 2 -T | awk '/^upstream v1_web \{/ { in_u = 1 } in_u { print } in_u && /^\}/ { in_u = 0 }')"
  if [[ "$(grep -c 'server ' <<<"${one}")" == 1 && "$(grep -c 'server ' <<<"${two}")" == 2 ]]; then
    pass "${conf}: upstream 서버가 개수 1 은 하나, 개수 2 는 둘"
  else
    fail "${conf}: upstream 서버 수가 기대와 다르다"
  fi
  # nginx -T 는 include 한 파일을 한 번만 보여 주므로, 웹으로 가는 위치마다 재시도 설정을 include 하는지는 원본으로 센다.
  web_locations="$(grep -c 'proxy_pass http://v1_web;' "${conf}")"
  failover_includes="$(grep -cE 'include /etc/nginx/teameet-web/(static-)?failover\.conf;' "${conf}")"
  retry_one="$(nginx_run "${conf}" 1 -T | grep -c 'proxy_next_upstream ' || true)"
  retry_two="$(nginx_run "${conf}" 2 -T | grep -c 'proxy_next_upstream ' || true)"
  if [[ "${web_locations}" -ge 1 && "${web_locations}" == "${failover_includes}" ]]; then
    pass "${conf}: 웹으로 가는 위치 ${web_locations}곳 모두 재시도 설정을 include"
  else
    fail "${conf}: 웹 위치 ${web_locations}곳 중 ${failover_includes}곳만 재시도 설정을 include"
  fi
  if [[ "${retry_one}" == 0 && "${retry_two}" -ge 1 ]]; then
    pass "${conf}: 재시도 설정은 개수 2 에만 있다"
  else
    fail "${conf}: 재시도 설정이 기대와 다르다 (개수 1: ${retry_one}, 개수 2: ${retry_two})"
  fi
  # 웹이 폴링 POST·WebSocket 을 쥐면 종료 신호 뒤에도 닫히지 못하고, 보낸 POST 는 다른 웹으로 재시도되지 않는다.
  socket_block="$(nginx_run "${conf}" 2 -T | awk '/^[[:space:]]*location \^~ \/socket\.io\/ \{/ { in_b = 1 } in_b { print } in_b && /^    \}/ { in_b = 0 }')"
  if grep -q 'proxy_pass http://v1_api;' <<<"${socket_block}" && grep -q 'proxy_set_header Upgrade \$http_upgrade;' <<<"${socket_block}"; then
    pass "${conf}: /socket.io/ 는 웹이 아니라 v1_api 로 간다(Upgrade 전달)"
  else
    fail "${conf}: /socket.io/ 위치가 없거나 v1_api 로 가지 않는다 — Socket.IO 가 웹 컨테이너를 거친다"
  fi
done

if (( failures > 0 )); then echo "[web-pair-config] ${failures}건 실패" >&2; exit 1; fi
echo '[web-pair-config] passed'
