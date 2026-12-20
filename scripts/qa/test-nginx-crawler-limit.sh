#!/usr/bin/env bash
# deploy/nginx.conf · nginx.alpha.conf 의 AI 수집기 속도 제한을 실제 nginx 로 확인한다.
#  - 수집기 UA(GPTBot 등)는 화면(/)과 /_next/image 에서 한도를 넘기면 429 를 받는다.
#  - 사람 UA 와 검색 엔진 UA(Googlebot)는 같은 양을 보내도 전부 통과한다.
#  - 수집기 종류마다 한도가 따로다(GPTBot 이 소진돼도 ClaudeBot 은 통과).
#  - 같은 location(`/`)의 캐시 헤더: 화면은 no-store, 아이콘은 하루, 운영의 검색·AI 안내 파일은 5분 공개 캐시(오류 응답은 저장하지 않는다).
#  - public 고정 파일 location: 버전 디렉터리 글꼴(/fonts/<이름>-<버전>/)만 1년 immutable, 그 밖의 파일과 오류 응답은 no-cache.
# 가짜 웹(응답 200)을 같은 컨테이너의 3013 에 띄워 실제 설정을 그대로 올린다. docker 가 필요하다.
# nginx 이미지는 compose 에 고정된 것을 쓴다(NGINX_TEST_IMAGE 로 바꿀 수 있다).
set -Eeuo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "${ROOT_DIR}/deploy"
WORK="$(mktemp -d)"
cid=""
cleanup() {
  [[ -z "${cid}" ]] || docker rm -f "${cid}" >/dev/null 2>&1 || true
  rm -rf "${WORK}"
}
trap cleanup EXIT
failures=0
pass() { printf '  ok    %s\n' "$1"; }
fail() { printf '  FAIL  %s\n' "$1"; failures=$((failures + 1)); }

image="${NGINX_TEST_IMAGE:-$(awk '/^  nginx:/ { in_n = 1; next } in_n && $1 == "image:" { print $2; exit }' docker-compose.prod.yml)}"
[[ -n "${image}" ]] || { echo '[nginx-crawler-limit] nginx 이미지를 읽지 못했습니다' >&2; exit 1; }

for host in teameet.co.kr alpha.teameet.co.kr; do
  mkdir -p "${WORK}/le/live/${host}"
  openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj "/CN=${host}" \
    -keyout "${WORK}/le/live/${host}/privkey.pem" -out "${WORK}/le/live/${host}/fullchain.pem" 2>/dev/null
done
mkdir -p "${WORK}/maint" "${WORK}/www"
printf 'add_header X-Teameet-Release "t" always;\n' > "${WORK}/meta.conf"
cat > "${WORK}/stub.conf" <<'STUB'
pid /tmp/stub.pid;
events {}
http {
  access_log off;
  error_log /dev/null;
  server {
    listen 3013; listen 8121;
    # 시험용 요청 헤더로 오류·재확인(304) 응답을 만든다.
    location / {
      if ($http_x_stub_status = 404) { return 404; }
      if ($http_x_stub_status = 500) { return 500; }
      if ($http_if_none_match) { return 304; }
      return 200 "ok";
    }
  }
}
STUB

# <URL 패턴> <UA> <횟수> → 상태 코드별 개수를 "200=3 429=7" 로 돌려준다.
codes() {
  local path="$1" ua="$2" count="$3"
  curl -sk -o /dev/null -w '%{http_code}\n' -H "Host: ${HOST_NAME}" -A "${ua}" \
    "https://127.0.0.1:${PORT}${path}?n=[1-${count}]" | sort | uniq -c | awk '{ printf "%s=%s ", $2, $1 }'
}
header_of() { # <경로> <헤더 이름> [curl 추가 인자...] → 응답 헤더 값(없으면 빈 문자열)
  local path="$1" name="$2"
  shift 2
  { curl -sk -o /dev/null -D - -H "Host: ${HOST_NAME}" "$@" "https://127.0.0.1:${PORT}${path}" || true; } \
    | tr -d '\r' | awk -F': ' -v h="${name}" 'tolower($1) == h { print $2 }'
}
expect_header() { # <설명> <경로> <헤더 이름(소문자)> <기대값> [curl 추가 인자...]
  local description="$1" path="$2" name="$3" expected="$4" actual
  shift 4
  actual="$(header_of "${path}" "${name}" "$@")"
  if [[ "${actual}" == "${expected}" ]]; then pass "${description} → ${actual:-(없음)}"; else fail "${description}: 기대 '${expected}', 실제 '${actual}'"; fi
}
# <경로> <UA> <횟수> → 한도를 넘겨 받은 첫 429 응답의 Cache-Control(429 가 없으면 빈 문자열)
cache_control_on_429() {
  { curl -sk -o /dev/null -D - -H "Host: ${HOST_NAME}" -A "$2" "https://127.0.0.1:${PORT}$1?n=[1-$3]" || true; } \
    | tr -d '\r' \
    | awk '/^HTTP/ { code = $2 } tolower($1) == "cache-control:" && code == 429 && !seen { sub(/^[^:]*: /, ""); print; seen = 1 }'
}
count_of() { # <결과> <코드>
  local value
  value="$(printf '%s' "$1" | tr ' ' '\n' | awk -F= -v c="$2" '$1 == c { print $2 }')"
  printf '%s' "${value:-0}"
}

run_conf() {
  local conf="$1"
  HOST_NAME="teameet.co.kr"
  [[ "${conf}" == nginx.alpha.conf ]] && HOST_NAME="alpha.teameet.co.kr"
  echo "[nginx-crawler-limit] ${conf}"
  cid="$(docker run -d --rm --add-host v1_web:127.0.0.1 --add-host v1_web_b:127.0.0.1 --add-host v1_api:127.0.0.1 \
    -p 127.0.0.1::443 \
    -v "${PWD}/${conf}:/etc/nginx/conf.d/default.conf:ro" \
    -v "${PWD}/aasa:/etc/nginx/teameet-aasa:ro" \
    -v "${PWD}/maintenance:/etc/nginx/teameet-maintenance:ro" \
    -v "${WORK}/maint:/etc/nginx/maintenance:ro" \
    -v "${WORK}/meta.conf:/etc/nginx/snippets/teameet-release-metadata.conf:ro" \
    -v "${PWD}/nginx.security-headers.conf:/etc/nginx/snippets/teameet-security-headers.conf:ro" \
    -v "${PWD}/nginx.proxy-hide-security-headers.conf:/etc/nginx/snippets/teameet-proxy-hide-security-headers.conf:ro" \
    -v "${PWD}/robots.alpha.txt:/etc/nginx/teameet-robots/robots.txt:ro" \
    -v "${WORK}/le:/etc/letsencrypt" -v "${WORK}/www:/var/www/certbot" \
    -v "${PWD}/nginx-web/1:/etc/nginx/teameet-web:ro" \
    -v "${WORK}/stub.conf:/stub.conf:ro" \
    --entrypoint sh "${image}" -c 'nginx -c /stub.conf && exec nginx -g "daemon off;"' </dev/null)"
  PORT=""
  for _ in $(seq 1 50); do
    PORT="$(docker port "${cid}" 443/tcp 2>/dev/null | head -1 | awk -F: '{ print $NF }')"
    if [[ -n "${PORT}" ]] && curl -sk -o /dev/null -H "Host: ${HOST_NAME}" "https://127.0.0.1:${PORT}/landing"; then break; fi
    sleep 0.2
  done
  [[ -n "${PORT}" ]] || { fail "${conf}: nginx 가 뜨지 않았다"; docker logs "${cid}" 2>&1 | tail -5; return; }

  local result
  result="$(codes /landing GPTBot/1.2 150)"
  if (($(count_of "${result}" 429) >= 60 && $(count_of "${result}" 200) >= 55)); then
    pass "화면: GPTBot 150건 → ${result}"
  else
    fail "화면: GPTBot 150건이 한도를 넘기고도 429 가 부족하다 → ${result}"
  fi
  result="$(codes /landing 'Mozilla/5.0 (compatible; ClaudeBot/1.0)' 5)"
  [[ "$(count_of "${result}" 200)" == 5 ]] && pass "화면: GPTBot 이 소진돼도 ClaudeBot 은 따로 센다 → ${result}" || fail "화면: ClaudeBot 이 GPTBot 한도에 같이 걸렸다 → ${result}"
  result="$(codes /landing 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' 150)"
  [[ "$(count_of "${result}" 200)" == 150 ]] && pass "화면: Googlebot 150건 전부 통과" || fail "화면: 검색 엔진 UA 가 제한됐다 → ${result}"
  result="$(codes /landing 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15' 150)"
  [[ "$(count_of "${result}" 200)" == 150 ]] && pass "화면: 사람 UA 150건 전부 통과" || fail "화면: 사람 UA 가 제한됐다 → ${result}"

  result="$(codes /_next/image Bytespider 300)"
  if (($(count_of "${result}" 429) >= 20)); then
    pass "이미지: Bytespider 300건 → ${result}"
  else
    fail "이미지: Bytespider 300건이 한도를 넘기고도 429 가 부족하다 → ${result}"
  fi
  result="$(codes /_next/image 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15' 300)"
  [[ "$(count_of "${result}" 200)" == 300 ]] && pass "이미지: 사람 UA 300건 전부 통과" || fail "이미지: 사람 UA 가 제한됐다 → ${result}"

  expect_header '화면 /landing 은 저장하지 않는다' /landing cache-control 'no-cache, no-store, must-revalidate'
  expect_header '화면 /landing 의 Pragma' /landing pragma 'no-cache'
  for icon in /favicon.ico /apple-touch-icon.png; do
    expect_header "아이콘 ${icon} 은 하루 공개 캐시" "${icon}" cache-control 'public, max-age=86400'
    expect_header "아이콘 ${icon} 에는 Pragma 가 없다" "${icon}" pragma ''
  done
  # 공개 캐시는 성공 응답(200)과 재확인(304)만이다. 오류는 한 클라이언트의 실패가 다른 이에게 저장되지 않게 no-store 다.
  no_store='no-cache, no-store, must-revalidate'
  expect_header '아이콘 재확인(304)은 공개 캐시를 유지한다' /favicon.ico cache-control 'public, max-age=86400' -H 'If-None-Match: "t"'
  expect_header '아이콘 upstream 404 는 저장하지 않는다' /favicon.ico cache-control "${no_store}" -H 'X-Stub-Status: 404'
  expect_header '아이콘 upstream 500 은 저장하지 않는다' /apple-touch-icon.png cache-control "${no_store}" -H 'X-Stub-Status: 500'
  result="$(cache_control_on_429 /favicon.ico Amazonbot/0.1 150)"
  [[ "${result}" == "${no_store}" ]] && pass "아이콘 한도 초과 429 는 저장하지 않는다 → ${result}" || fail "아이콘 한도 초과 429 의 Cache-Control 이 '${result:-(429 없음)}' 이다"
  immutable='public, max-age=31536000, immutable'
  font=/fonts/pretendard-1.3.9/PretendardVariable.subset.0.woff2
  expect_header '버전 디렉터리 글꼴은 1년 immutable' "${font}" cache-control "${immutable}"
  expect_header '버전 디렉터리 글꼴 재확인(304)도 immutable' "${font}" cache-control "${immutable}" -H 'If-None-Match: "t"'
  expect_header '버전 디렉터리 글꼴의 upstream 404 는 오래 두지 않는다' /fonts/pretendard-1.3.9/none.woff2 cache-control 'no-cache' -H 'X-Stub-Status: 404'
  expect_header '버전 없는 글꼴은 no-cache' /fonts/SairaCondensed-Bold.woff2 cache-control 'no-cache'
  expect_header '브랜드 이미지는 no-cache' /brand/icon-192.png cache-control 'no-cache'
  # alpha 는 robots·sitemap·llms 를 `/` 가 아닌 전용 location 이 맡는다.
  if [[ "${conf}" == nginx.conf ]]; then
    for file in /robots.txt /sitemap.xml /llms.txt /llms-full.txt; do
      expect_header "안내 파일 ${file} 은 5분 공개 캐시" "${file}" cache-control 'public, max-age=300'
      expect_header "안내 파일 ${file} 의 upstream 500 은 저장하지 않는다" "${file}" cache-control "${no_store}" -H 'X-Stub-Status: 500'
    done
    expect_header '안내 파일 재확인(304)은 공개 캐시를 유지한다' /sitemap.xml cache-control 'public, max-age=300' -H 'If-None-Match: "t"'
    expect_header '비슷한 이름 /sitemap.xml.bak 은 저장하지 않는다' /sitemap.xml.bak cache-control 'no-cache, no-store, must-revalidate'
  fi

  docker rm -f "${cid}" >/dev/null 2>&1 || true
  cid=""
}

for conf in nginx.conf nginx.alpha.conf; do run_conf "${conf}"; done

# 두 설정의 수집기 목록은 같아야 한다(한쪽만 고치면 alpha 에서 보이지 않던 차이가 운영에 간다).
list_of() { awk '/^map \$http_user_agent \$teameet_ai_crawler/ { in_m = 1; next } in_m && /^}/ { exit } in_m { print }' "$1"; }
[[ -n "$(list_of nginx.conf)" && "$(list_of nginx.conf)" == "$(list_of nginx.alpha.conf)" ]] && pass '운영·alpha 수집기 목록이 같다' || fail '운영·alpha 수집기 목록이 다르다'

if [[ "${failures}" -ne 0 ]]; then
  echo "[nginx-crawler-limit] ${failures} 건 실패" >&2
  exit 1
fi
echo '[nginx-crawler-limit] passed'
