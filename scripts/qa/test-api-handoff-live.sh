#!/usr/bin/env bash
# API 를 바꾸는 동안 요청이 끊기지 않는지(V1_API_HANDOFF)를 실제 compose·nginx 로 본다.
# 운영 docker-compose.prod.yml 과 nginx.conf 를 그대로 쓰고, 앱 이미지만 앱과 같은 베이스·시작 명령의 가짜 서버로 바꾼다.
# 교체하는 내내 API GET·POST, 오래 걸리는 API 요청, 서버 렌더 페이지(웹이 nginx 를 거치지 않고 http://v1_api:8121 을 부른다)를 보낸다.
#  1. 스위치를 끈 교체에서는 실패가 잡힌다(이 시험이 끊김을 볼 수 있다는 근거).
#  2. 켠 교체는 실패 0건(서버 렌더의 예외는 expect_no_failure 에)이고 임시 컨테이너가 남지 않는다.
#  3. 새 API 가 끝내 healthy 가 안 되면 옛 API 가 계속 받는다. 그 이미지는 서버 렌더 요청도 받지 않는다.
#  4. 정식 컨테이너를 바꾸다 실패하면 임시가 계속 받고, 옛 릴리스로 복구하는 동안에도 끊기지 않는다.
#  5·6. 뜨자마자 죽는 웹을 배포한 뒤 옛 릴리스로 복구하거나 고친 릴리스를 배포할 수 있다. 죽은 웹의 이름이 풀리지 않아
#       nginx 가 설정을 다시 읽지 못하므로 API 는 제자리에서 바뀐다 — 그동안의 실패 수를 적고, 끝난 뒤 0건인지를 본다.
# docker(compose v2.24 이상)·jq 가 필요하다. 컨테이너·이미지·볼륨 이름은 실행마다 다르고 끝나면 지운다.
set -Eeuo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
WORK="$(mktemp -d)"
T="teameet-handoff-test-$$"
images=()
compose=()
cleanup() {
  docker rm -f "${T}-load" "${T}-api-next" >/dev/null 2>&1 || true
  if (( ${#compose[@]} > 0 )); then "${compose[@]}" down -v -t 1 >/dev/null 2>&1 || true; fi
  if (( ${#images[@]} > 0 )); then docker rmi -f "${images[@]}" >/dev/null 2>&1 || true; fi
  rm -rf "${WORK}"
}
trap cleanup EXIT
failures=0
pass() { printf '  ok    %s\n' "$1"; }
fail() { printf '  FAIL  %s\n' "$1"; failures=$((failures + 1)); }

release="${WORK}/teameet"
mkdir -p "${release}" "${WORK}/runtime/nginx" "${WORK}/maint" "${WORK}/www" "${WORK}/le/live/teameet.co.kr"
cp -R "${ROOT_DIR}/deploy" "${release}/deploy"
ln -s "${WORK}/runtime/nginx" "${release}/deploy/nginx-live"
printf 'add_header X-Teameet-Release "t" always;\n' > "${release}/deploy/release-metadata.prod.conf"
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj '/CN=teameet.co.kr' \
  -keyout "${WORK}/le/live/teameet.co.kr/privkey.pem" -out "${WORK}/le/live/teameet.co.kr/fullchain.pem" 2>/dev/null

echo '[api-handoff-live] 가짜 앱 이미지'
mkdir -p "${WORK}/image"
cp "${ROOT_DIR}/deploy/runtime/http-drain-on-shutdown.cjs" "${WORK}/image/"
cat > "${WORK}/image/server.js" <<'JS'
const http = require('node:http');
const { RELEASE, FAULT, INTERNAL_API_ORIGIN, V1_WIDGET_PUSH_ENABLED, PORT, API_PORT, WORKER_PORT } = process.env;
const port = Number(API_PORT || PORT || WORKER_PORT);
if (FAULT === 'crash') process.exit(1);
const healthy = !FAULT || (FAULT === 'formal' && V1_WIDGET_PUSH_ENABLED === 'false');
const server = http.createServer(async (req, res) => {
  for await (const chunk of req) void chunk;
  const reply = (code, body) => {
    res.writeHead(code, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  if (req.url === '/landing') return reply(200, {});
  if (req.url.endsWith('/health')) return reply(200, { deploymentStatus: 'healthy', data: { checks: { db: healthy } } });
  if (PORT) {
    try {
      const api = await fetch(`${INTERNAL_API_ORIGIN}/api/v1/ssr`);
      return reply(api.status, await api.json());
    } catch (error) {
      return reply(500, { error: String(error.cause?.code ?? error) });
    }
  }
  setTimeout(() => reply(200, { release: RELEASE }), req.url.endsWith('/slow') ? 1500 : 20);
});
// 실제 API 처럼 컨테이너가 뜬 뒤 조금 있다가 포트를 연다.
setTimeout(() => server.listen(port, '0.0.0.0'), API_PORT ? 2000 : 0);
process.on('SIGTERM', () => server.close(() => process.exit(0)));
JS
cat > "${WORK}/image/load.js" <<'JS'
const https = require('node:https');
const counts = {};
const failed = [];
// 넘어가는 순간에는 먼저 보낸 요청이 나중에 끝나기도 하므로 순서 전체가 아니라 처음·마지막·받은 적 있는 릴리스를 본다.
// page-ssr 의 릴리스는 웹이 아니라 웹이 부른 API 의 것이다.
const served = Object.fromEntries(['api-get', 'page-ssr'].map((kind) => [kind, { first: null, last: null, seen: [] }]));
let inflight = 0;
let ip = 0;
function send(kind, method, path, body) {
  const at = new Date().toISOString().slice(11, 23);
  counts[kind] = (counts[kind] ?? 0) + 1;
  inflight += 1;
  const settle = (error, payload) => {
    inflight -= 1;
    if (error) return failed.push(`${at} ${kind} ${error}`);
    const by = served[kind];
    if (!by) return;
    by.first ??= payload.release;
    by.last = payload.release;
    if (!by.seen.includes(payload.release)) by.seen.push(payload.release);
  };
  // 접속 주소를 요청마다 바꾼다 — nginx 의 IP 기준 요청 한도에 걸리지 않게.
  ip += 1;
  const headers = { host: 'teameet.co.kr', 'x-forwarded-for': `10.${(ip >> 16) & 255}.${(ip >> 8) & 255}.${ip & 255}` };
  if (body) Object.assign(headers, { 'content-type': 'application/json', 'content-length': body.length });
  const req = https.request(
    { host: process.env.NGINX, servername: 'teameet.co.kr', path, method, headers, agent: false, rejectUnauthorized: false, timeout: 15000 },
    (res) => {
      let text = '';
      res.on('data', (chunk) => (text += chunk));
      res.on('error', (error) => settle(error.code));
      res.on('end', () => {
        if (res.statusCode === 200) return settle(null, JSON.parse(text));
        const reason = res.headers['content-type']?.includes('json') ? JSON.parse(text).error : '';
        return settle(`${res.statusCode} ${reason ?? ''}`.trim());
      });
    },
  );
  req.on('timeout', () => req.destroy(Object.assign(new Error('timeout'), { code: 'TIMEOUT' })));
  req.on('error', (error) => settle(error.code));
  req.end(body);
}
const body = JSON.stringify({ message: 'x'.repeat(2000) });
const timers = [
  setInterval(() => send('api-get', 'GET', '/api/v1/tournaments'), 40),
  setInterval(() => send('api-post', 'POST', '/api/v1/logs/client-error', body), 40),
  setInterval(() => send('api-slow', 'GET', '/api/v1/slow'), 200),
  setInterval(() => send('page-ssr', 'GET', '/tournaments'), 80),
];
process.on('SIGTERM', () => {
  timers.forEach(clearInterval);
  const wait = setInterval(() => {
    if (inflight > 0) return;
    clearInterval(wait);
    console.log(JSON.stringify({ counts, failed, served }));
    process.exit(0);
  }, 50);
});
JS
# 베이스와 시작 명령은 앱 Dockerfile 에서 읽는다 — 종료 신호 처리(http-drain-on-shutdown.cjs)까지 같은 조건이다.
build_image() { # <api|web> <릴리스> [고장]
  local file="${ROOT_DIR}/deploy/Dockerfile.v1-$1" tag="${T}-$1:$2"
  {
    awk '$1 == "FROM" && $NF == "base" { print "FROM " $2; exit }' "${file}"
    echo 'WORKDIR /srv'
    echo 'COPY http-drain-on-shutdown.cjs /app/runtime/'
    echo 'COPY load.js /load.js'
    for target in dist/src/main.js dist/src/jobs/v1-game-operations-worker.main.js apps/v1_web/server.js; do echo "COPY server.js ${target}"; done
    echo "ENV RELEASE=$2 FAULT=${3:-}"
    grep '^CMD ' "${file}" | tail -1
  } > "${WORK}/image/Dockerfile"
  docker build -q -t "${tag}" "${WORK}/image" >/dev/null
  images+=("${tag}")
}
build_image api r1
build_image api r2
build_image api broken always
build_image api half-broken formal
build_image web r1
build_image web r2
build_image web crash crash

cat > "${WORK}/override.yml" <<YML
services:
  v1_api: { container_name: ${T}-api, ports: !reset [] }
  v1_game_operations_worker: { container_name: ${T}-worker }
  v1_web: { container_name: ${T}-web, ports: !reset [] }
  v1_web_b: { container_name: ${T}-web-b }
  nginx:
    container_name: ${T}-nginx
    ports: !reset []
    volumes:
      - ${WORK}/maint:/etc/nginx/maintenance:ro
      - ${WORK}/le:/etc/letsencrypt
      - ${WORK}/www:/var/www/certbot
YML
printf 'DB_PASSWORD=x\nJWT_SECRET=y\n' > "${WORK}/env"
sed -i.bak '\|/home/ec2-user/.teameet-maintenance|d' "${release}/deploy/docker-compose.prod.yml"

export PROD_HOME_DIR="${WORK}" PROD_LIVE_DIR="${release}" API_CONTAINER="${T}-api" API_HANDOFF_CONTAINER="${T}-api-next"
export WEB_HEALTH_POLL_SECONDS=1 WEB_HEALTH_ATTEMPTS=20
export WEB_REPLICAS_MEM_TOTAL_KIB=4000000 API_HANDOFF_MEM_AVAILABLE_KIB=2400000
# shellcheck source=deploy/prod-release-common.sh
source "${ROOT_DIR}/deploy/prod-release-common.sh"
WEB_DOCKER=(docker)
configure_web_replicas 2 1 3500000
compose=(docker compose --project-name "${T}" -f "${release}/deploy/docker-compose.prod.yml" -f "${WORK}/override.yml"
  --env-file "${WORK}/env" "${WEB_COMPOSE_ARGS[@]}")
use_release() { export V1_API_IMAGE="${T}-api:$1" V1_WEB_IMAGE="${T}-web:$2"; }

use_release r1 r1
sync_prod_nginx_config full >/dev/null
"${compose[@]}" up -d --wait >/dev/null 2>&1 || { echo '[api-handoff-live] 스택이 뜨지 않았습니다' >&2; "${compose[@]}" ps -a >&2; "${compose[@]}" logs --tail 20 >&2; exit 1; }
nginx_started="$(docker inspect --format '{{.State.StartedAt}}' "${T}-nginx")"

start_load() {
  docker run -d --name "${T}-load" --network "${T}_default" -e NGINX="${T}-nginx" "${T}-api:r1" node /load.js >/dev/null
  sleep 2
}
RESULT=''
stop_load() {
  sleep 2
  docker stop -t 30 "${T}-load" >/dev/null
  RESULT="$(docker logs "${T}-load" 2>&1)"
  docker rm "${T}-load" >/dev/null
}
# 웹의 서버 렌더는 nginx 를 거치지 않아, API 가 연결을 닫는 바로 그 순간(1~7ms)에 보낸 요청은 이어받을 곳이 없다. Node 의 fetch 는
# 이미 보낸 요청을 다시 보내지 않는다. 그래서 이 오류만, v1_api 이름을 가진 컨테이너가 멈춘 횟수까지 따로 세고 수를 남긴다.
expect_no_failure() { # <설명> <v1_api 이름을 가진 컨테이너가 멈춘 횟수>
  local bad cut total reset='page-ssr 500 (ECONNRESET|UND_ERR_SOCKET)$'
  bad="$(jq -r --arg reset "${reset}" '[.failed[] | select(test($reset) | not)] | length' <<<"${RESULT}")"
  cut="$(jq -r --arg reset "${reset}" '[.failed[] | select(test($reset))] | length' <<<"${RESULT}")"
  total="$(jq -r '[.counts[]] | add' <<<"${RESULT}")"
  if [[ "${bad}" == 0 && "${cut}" -le "$2" && "${total}" -ge 200 ]]; then
    pass "$1: 요청 ${total}건 실패 0건 ($(jq -c '.counts' <<<"${RESULT}")), 정지 $2번 순간에 끊긴 서버 렌더 ${cut}건"
  else
    fail "$1: 요청 ${total}건 중 실패 ${bad}건, 정지 $2번 순간에 끊긴 서버 렌더 ${cut}건"; jq -r '.failed[:15][]' <<<"${RESULT}"
  fi
}
expect_served() { # <설명> <처음 → 마지막 (받은 적 있는 릴리스)>
  local served kind
  for kind in api-get page-ssr; do
    served="$(jq -r --arg kind "${kind}" '.served[$kind] | "\(.first) → \(.last) (\(.seen | join(",")))"' <<<"${RESULT}")"
    [[ "${served}" == "$2" ]] && pass "$1: ${kind} 에 응답한 API ${served}" || fail "$1: ${kind} 에 응답한 API 가 '$2' 가 아니라 '${served}'"
  done
}
expect_one_api() { # <설명> <기대하는 릴리스>
  local running
  running="$(docker inspect --format '{{.Config.Image}}' "$("${compose[@]}" ps -q v1_api)")"
  [[ "${running}" == "${T}-api:$2" && -z "$(docker ps -aq --filter "name=^${T}-api-next\$")" ]] &&
    pass "$1: 정식은 $2, 임시는 없다" || fail "$1: 정식 이미지 ${running}, 임시 '$(docker ps -a --filter "name=^${T}-api-next\$" --format '{{.Status}}')'"
}

echo '[api-handoff-live] 1. 스위치를 끈 교체는 끊긴다'
configure_api_handoff 0 0 "${release}/deploy"
use_release r2 r2
start_load
up_app_containers
stop_load
bad="$(jq -r '.failed | length' <<<"${RESULT}")"
[[ "${bad}" -gt 0 ]] && pass "끊김이 잡힌다: 실패 ${bad}건 / $(jq -r '[.counts[]] | add' <<<"${RESULT}")건" || fail '제자리 교체인데 실패가 0건이다 — 이 시험이 끊김을 보지 못한다'

echo '[api-handoff-live] 2. 켠 교체는 끊기지 않는다'
configure_api_handoff 1 0 "${release}/deploy"
use_release r1 r1
start_load
started="${SECONDS}"
up_app_containers
apply_prod_nginx_config
elapsed="$(( SECONDS - started ))"
stop_load
expect_no_failure '정상 교체' 2
expect_served '정상 교체' 'r2 → r1 (r2,r1)'
expect_one_api '정상 교체' r1
[[ "$(nginx_api_host "${WORK}/runtime/nginx/conf.d/default.conf")" == v1_api ]] && pass "끝나면 nginx 설정은 릴리스 원본과 같다(교체 ${elapsed}초)" || fail 'nginx 설정이 원본으로 돌아오지 않았다'

echo '[api-handoff-live] 3. 새 API 가 끝내 healthy 가 되지 않는다'
use_release broken r2
start_load
if up_app_containers 2>/dev/null; then fail '고장 난 릴리스인데 성공했다'; else pass '교체가 실패로 끝난다'; fi
stop_load
expect_no_failure '옛 API 가 계속 받는다' 0
expect_served '옛 API 가 계속 받는다' 'r1 → r1 (r1)'
expect_one_api '옛 API 가 계속 받는다' r1

echo '[api-handoff-live] 4. 정식 컨테이너를 바꾸다 실패하고 옛 릴리스로 복구한다'
use_release half-broken r2
start_load
if up_app_containers 2>/dev/null; then fail '정식이 고장 났는데 성공했다'; else pass '교체가 실패로 끝난다'; fi
handoff_spec="$(docker inspect --format '{{.Config.StopTimeout}} {{.HostConfig.Memory}} {{.HostConfig.RestartPolicy.Name}}' "${T}-api-next")"
[[ "${handoff_spec}" == '60 536870912 unless-stopped' ]] &&
  pass '임시도 정식과 같은 종료 유예·메모리 한도를 갖고, 재부팅돼도 다시 뜬다' || fail "임시 컨테이너 설정이 다르다: ${handoff_spec}"
use_release r1 r1
restore_app_containers
apply_prod_nginx_config
stop_load
expect_no_failure '실패와 복구 내내' 3
expect_served '실패와 복구 내내' 'r1 → r1 (r1,half-broken)'
expect_one_api '복구 뒤' r1

step=5
for next in '옛 릴리스로 복구' '고친 릴리스 배포'; do
  echo "[api-handoff-live] ${step}. 뜨자마자 죽는 웹을 배포한 뒤: ${next}"
  use_release r2 crash
  start_load
  if up_app_containers 2>/dev/null; then fail '웹이 죽었는데 성공했다'; else pass '고장 난 웹 배포는 실패로 끝난다'; fi
  if [[ "${next}" == '옛 릴리스로 복구' ]]; then use_release r1 r1; target=r1 replace=restore_app_containers; else use_release r2 r2; target=r2 replace=up_app_containers; fi
  if "${replace}" && apply_prod_nginx_config; then pass "${next}: 성공한다"; else fail "${next}: 실패했다"; fi
  stop_load
  echo "  참고  고장부터 ${next}까지: 요청 $(jq -r '[.counts[]] | add' <<<"${RESULT}")건 중 실패 $(jq -r '.failed | length' <<<"${RESULT}")건 ($(jq -r '[.failed[] | split(" ")[1:] | join(" ")] | group_by(.) | map("\(.[0]) \(length)") | join(", ")' <<<"${RESULT}"))"
  start_load
  sleep 3
  stop_load
  expect_no_failure "${next} 뒤" 0
  expect_served "${next} 뒤" "${target} → ${target} (${target})"
  expect_one_api "${next} 뒤" "${target}"
  step=$((step + 1))
done

[[ "$(docker inspect --format '{{.State.StartedAt}}' "${T}-nginx")" == "${nginx_started}" ]] && pass 'nginx 컨테이너는 다시 시작하지 않았다' || fail 'nginx 컨테이너가 다시 시작됐다'

if (( failures > 0 )); then echo "[api-handoff-live] ${failures}건 실패" >&2; exit 1; fi
echo '[api-handoff-live] passed'
