#!/usr/bin/env bash
# deploy/nginx.conf · nginx.alpha.conf 의 접속 기록이 주소에 든 비밀을 가리는지 실제 nginx 로 확인한다.
#  - 가리는 것: 캘린더 구독 주소·팀 초대 링크 토큰(경로·로그인 redirect 값·Referer)·OAuth 콜백 쿼리.
#  - 그대로 두는 것: 비슷하게 생겼지만 비밀이 아닌 주소, 헤더가 없을 때의 "-", 모니터링 수집기가 읽는 줄 모양.
#  - 요청 처리는 그대로다: upstream 에는 가리지 않은 원래 주소가 간다.
# 가짜 웹·API(요청 주소를 그대로 돌려줌)를 같은 컨테이너의 3013·8121 에 띄워 실제 설정을 올린다. docker·node 가 필요하다.
# nginx 이미지는 compose 에 고정된 것을 쓴다(NGINX_TEST_IMAGE 로 바꿀 수 있다).
set -Eeuo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "${ROOT_DIR}/deploy"
WORK="$(mktemp -d)"
NAME="${NGINX_TEST_NAME_PREFIX:-teameet-nginx-tokenmask-test}-$$"
cleanup() {
  docker rm -f "${NAME}" >/dev/null 2>&1 </dev/null || true
  rm -rf "${WORK}"
}
trap cleanup EXIT
failures=0
pass() { printf '  ok    %s\n' "$1"; }
fail() { printf '  FAIL  %s\n' "$1"; failures=$((failures + 1)); }

image="${NGINX_TEST_IMAGE:-$(awk '/^  nginx:/ { in_n = 1; next } in_n && $1 == "image:" { print $2; exit }' docker-compose.prod.yml)}"
[[ -n "${image}" ]] || { echo '[nginx-token-mask] nginx 이미지를 읽지 못했습니다' >&2; exit 1; }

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
  server { listen 3013; listen 8121; location / { default_type text/plain; return 200 "$request_uri"; } }
}
STUB

# 시험용 가짜 비밀. 경로 규칙을 시험하려고 실제 토큰처럼 점·밑줄·하이픈을 섞는다.
FEED='FAKEFEEDTOKEN.0123456789abcdef'
INV='FAKEINVITETOKEN-abc_123'
CODE='FAKEOAUTHCODE'
STATE='FAKEOAUTHSTATE'
INVPCT='FAKEPCTTOKEN%5Fabc%41def'

start_nginx() { # <conf>
  docker run -d --rm --name "${NAME}" --add-host v1_web:127.0.0.1 --add-host v1_web_b:127.0.0.1 --add-host v1_api:127.0.0.1 \
    -p 127.0.0.1::443 -p 127.0.0.1::80 \
    -v "${PWD}/$1:/etc/nginx/conf.d/default.conf:ro" \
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
    --entrypoint sh "${image}" -c 'nginx -c /stub.conf && exec nginx -g "daemon off;"' </dev/null > /dev/null
}

# 프로브마다 요청 주소를 정한다(맥의 bash 3.2 에는 연관 배열이 없어 case 로 둔다).
path_of() {
  case "$1" in
    feed) printf '%s' "/api/v1/calendar/feed/${FEED}.ics" ;;
    feedq) printf '%s' "/api/v1/calendar/feed/${FEED}.ics?m=1" ;;
    feedslash) printf '%s' "/api/v1/calendar/feed/${FEED}/" ;;
    feedplain) printf '%s' "/api/v1/calendar/feed/${FEED}" ;;
    feedhttp) printf '%s' "/api/v1/calendar/feed/${FEED}.ics" ;;
    feedwww) printf '%s' "/api/v1/calendar/feed/${FEED}.ics" ;;
    invget) printf '%s' "/api/v1/team-invite-links/${INV}" ;;
    invjoin) printf '%s' "/api/v1/team-invite-links/${INV}/join-applications" ;;
    feeddbl) printf '%s' "/api/v1/calendar/feed//${FEED}.ics" ;;
    invdbl) printf '%s' "/api/v1/team-invite-links//${INV}" ;;
    invpct) printf '%s' "/invite/${INVPCT}" ;;
    invpage) printf '%s' "/invite/${INV}" ;;
    invhttp) printf '%s' "/invite/${INV}" ;;
    login) printf '%s' "/login?redirect=%2Finvite%2F${INV}" ;;
    signup) printf '%s' "/signup?redirect=%252Finvite%252F${INV}&x=1" ;;
    kakao) printf '%s' "/callback/kakao?code=${CODE}&state=${STATE}" ;;
    kakaoerr) printf '%s' "/callback/kakao?error=access_denied&state=${STATE}&code=${CODE}" ;;
    refonly) printf '%s' "/api/v1/auth/me" ;;
    u-invite) printf '%s' "/teams/abc/invite" ;;
    u-feedback) printf '%s' "/api/v1/calendar/feeds/abc" ;;
    u-mine) printf '%s' "/api/v1/me/calendar-feed" ;;
    u-ics) printf '%s' "/api/v1/teams/t1/schedules/s1/calendar.ics" ;;
    u-callback) printf '%s' "/callback/kakao" ;;
    u-query) printf '%s' "/api/v1/teams?invite=1&redirect=%2Fhome" ;;
    u-ref) printf '%s' "/login?redirect=%2Fhome" ;;
    u-noref) printf '%s' "/api/v1/health" ;;
  esac
}

# <프로브 id> <https|http> <Host> <요청 줄 뒤에 붙일 curl 인자…> — UA 가 프로브 id 라 로그 줄을 찾는 열쇠가 된다.
probe() {
  local id="$1" scheme="$2" host="$3" port
  shift 3
  if [[ "${scheme}" == https ]]; then port="${HTTPS_PORT}"; else port="${HTTP_PORT}"; fi
  curl -sk --http1.1 -o "${WORK}/body-${id}" -H "Host: ${host}" -A "probe-${id}" "$@" "${scheme}://127.0.0.1:${port}$(path_of "${id}")" || true
}

access_log_of() { docker logs "${NAME}" 2>&1 </dev/null; }
line_of() { grep -F "\"probe-$1\"" <<<"${LOG}" | head -1 || true; }

# 줄에서 큰따옴표로 묶인 필드를 꺼낸다: 1 요청 줄 · 2 Referer · 3 UA
field() { # <줄> <번호>
  awk -v n="$2" '{ c = 0; s = $0; while (match(s, /"[^"]*"/)) { c++; if (c == n) { print substr(s, RSTART + 1, RLENGTH - 2); exit } s = substr(s, RSTART + RLENGTH) } }' <<<"$1"
}

expect() { # <프로브 id> <설명> <기대 요청 줄> <기대 Referer>
  local id="$1" label="$2" want_req="$3" want_ref="$4" line got_req got_ref
  line="$(line_of "${id}")"
  if [[ -z "${line}" ]]; then fail "${label}: 접속 기록에 줄이 없다"; return; fi
  got_req="$(field "${line}" 1)"
  got_ref="$(field "${line}" 2)"
  if [[ "${got_req}" == "${want_req}" && "${got_ref}" == "${want_ref}" ]]; then
    pass "${label}"
  else
    fail "${label}"
    printf '        기대 요청: %s\n        실제 요청: %s\n        기대 Referer: %s\n        실제 Referer: %s\n' "${want_req}" "${got_req}" "${want_ref}" "${got_ref}"
  fi
}

run_conf() { # <설정 파일> <기본 Host> <www 리다이렉트 서버가 있는가>
  local conf="$1" host="$2" has_www="$3" ORIGIN="https://$2" i
  echo "[nginx-token-mask] ${conf}"
  start_nginx "${conf}"
  HTTPS_PORT=""
  HTTP_PORT=""
  for _ in $(seq 1 60); do
    HTTPS_PORT="$(docker port "${NAME}" 443/tcp 2>/dev/null </dev/null | head -1 | awk -F: '{ print $NF }')"
    HTTP_PORT="$(docker port "${NAME}" 80/tcp 2>/dev/null </dev/null | head -1 | awk -F: '{ print $NF }')"
    if [[ -n "${HTTPS_PORT}" && -n "${HTTP_PORT}" ]] && curl -sk -o /dev/null -H "Host: ${host}" -A warmup "https://127.0.0.1:${HTTPS_PORT}/landing"; then break; fi
    sleep 0.2
  done
  [[ -n "${HTTPS_PORT}" && -n "${HTTP_PORT}" ]] || { fail "${conf}: nginx 가 뜨지 않았다"; docker logs "${NAME}" 2>&1 </dev/null | tail -5; return; }
  if docker exec "${NAME}" nginx -t </dev/null >/dev/null 2>&1; then pass "nginx -t"; else fail "nginx -t"; fi

  probe feed https "${host}"
  probe feedq https "${host}"
  probe feedslash https "${host}"
  probe feedplain https "${host}"
  probe feedhttp http "${host}"
  [[ "${has_www}" == yes ]] && probe feedwww https "www.teameet.co.kr"
  probe invget https "${host}" -e "${ORIGIN}/invite/${INV}"
  probe invjoin https "${host}" -X POST -e "${ORIGIN}/invite/${INV}"
  probe feeddbl https "${host}"
  probe invdbl https "${host}"
  probe invpct https "${host}"
  probe invpage https "${host}"
  probe invhttp http "${host}"
  probe login https "${host}"
  probe signup https "${host}"
  probe kakao https "${host}" -e "${ORIGIN}/callback/kakao?code=${CODE}&state=${STATE}"
  probe kakaoerr https "${host}"
  probe refonly https "${host}" -e "${ORIGIN}/login?redirect=%2Finvite%2F${INV}"
  probe u-invite https "${host}"
  probe u-feedback https "${host}"
  probe u-mine https "${host}" -e "${ORIGIN}/my"
  probe u-ics https "${host}"
  probe u-callback https "${host}"
  probe u-query https "${host}"
  probe u-ref https "${host}" -e "${ORIGIN}/home?tab=1"
  probe u-noref https "${host}"

  LOG=""
  for _ in $(seq 1 50); do
    LOG="$(access_log_of)"
    grep -qF '"probe-u-noref"' <<<"${LOG}" && break
    sleep 0.2
  done

  expect feed '캘린더 구독 주소: 토큰만 가리고 .ics 는 남는다' 'GET /api/v1/calendar/feed/[redacted].ics HTTP/1.1' '-'
  expect feedq '캘린더 구독 주소 + 쿼리: 쿼리는 그대로' 'GET /api/v1/calendar/feed/[redacted].ics?m=1 HTTP/1.1' '-'
  expect feedslash '캘린더 구독 주소 + 끝 슬래시(404 경로)도 가린다' 'GET /api/v1/calendar/feed/[redacted]/ HTTP/1.1' '-'
  expect feedplain '캘린더 구독 주소 .ics 없이도 가린다' 'GET /api/v1/calendar/feed/[redacted] HTTP/1.1' '-'
  expect feedhttp '80 포트 리다이렉트 줄의 구독 주소도 가린다' 'GET /api/v1/calendar/feed/[redacted].ics HTTP/1.1' '-'
  [[ "${has_www}" == yes ]] && expect feedwww 'www 리다이렉트 줄의 구독 주소도 가린다' 'GET /api/v1/calendar/feed/[redacted].ics HTTP/1.1' '-'
  expect invget '초대 링크 조회: 경로와 Referer 의 토큰을 가린다' 'GET /api/v1/team-invite-links/[redacted] HTTP/1.1' "${ORIGIN}/invite/[redacted]"
  expect invjoin '초대 링크 가입 신청: 토큰만 가리고 뒤 경로는 남는다' 'POST /api/v1/team-invite-links/[redacted]/join-applications HTTP/1.1' "${ORIGIN}/invite/[redacted]"
  expect feeddbl '슬래시가 겹친 구독 주소도 가린다' 'GET /api/v1/calendar/feed//[redacted].ics HTTP/1.1' '-'
  expect invdbl '슬래시가 겹친 초대 링크 주소도 가린다' 'GET /api/v1/team-invite-links//[redacted] HTTP/1.1' '-'
  expect invpct '퍼센트 인코딩이 섞인 초대 토큰도 끝까지 가린다' 'GET /invite/[redacted] HTTP/1.1' '-'
  expect invpage '초대 화면 주소의 토큰을 가린다' 'GET /invite/[redacted] HTTP/1.1' '-'
  expect invhttp '80 포트 리다이렉트 줄의 초대 화면 주소도 가린다' 'GET /invite/[redacted] HTTP/1.1' '-'
  expect login '로그인 redirect 값에 든 초대 토큰(인코딩 1번)을 가린다' 'GET /login?redirect=%2Finvite%2F[redacted] HTTP/1.1' '-'
  expect signup '가입 redirect 값에 든 초대 토큰(인코딩 2번)을 가리고 뒤 쿼리는 남는다' 'GET /signup?redirect=%252Finvite%252F[redacted]&x=1 HTTP/1.1' '-'
  expect kakao 'OAuth 콜백: 쿼리(code·state)와 Referer 쿼리를 가린다' 'GET /callback/kakao?[redacted] HTTP/1.1' "${ORIGIN}/callback/kakao?[redacted]"
  expect kakaoerr 'OAuth 콜백: 쿼리 순서가 달라도 가린다' 'GET /callback/kakao?[redacted] HTTP/1.1' '-'
  expect refonly 'API 호출의 Referer 에 든 로그인 redirect 초대 토큰을 가린다' 'GET /api/v1/auth/me HTTP/1.1' "${ORIGIN}/login?redirect=%2Finvite%2F[redacted]"
  expect u-invite '비슷한 주소(/teams/abc/invite)는 그대로' 'GET /teams/abc/invite HTTP/1.1' '-'
  expect u-feedback '비슷한 주소(/calendar/feeds/…)는 그대로' 'GET /api/v1/calendar/feeds/abc HTTP/1.1' '-'
  expect u-mine '내 구독 상태 조회(/me/calendar-feed)는 그대로' 'GET /api/v1/me/calendar-feed HTTP/1.1' "${ORIGIN}/my"
  expect u-ics '일정 한 건 내려받기(calendar.ics)는 그대로' 'GET /api/v1/teams/t1/schedules/s1/calendar.ics HTTP/1.1' '-'
  expect u-callback '쿼리 없는 /callback/kakao 는 그대로' 'GET /callback/kakao HTTP/1.1' '-'
  expect u-query '이름만 비슷한 쿼리(invite=1)는 그대로' 'GET /api/v1/teams?invite=1&redirect=%2Fhome HTTP/1.1' '-'
  expect u-ref '평범한 Referer·redirect 는 그대로' 'GET /login?redirect=%2Fhome HTTP/1.1' "${ORIGIN}/home?tab=1"
  expect u-noref 'Referer 가 없으면 stock 처럼 "-"' 'GET /api/v1/health HTTP/1.1' '-'

  local leaked
  leaked="$(grep -F -e "${FEED}" -e "${INV}" -e "${CODE}" -e "${STATE}" -e FAKEPCTTOKEN -e abc%41def <<<"${LOG}" || true)"
  if [[ -z "${leaked}" ]]; then
    pass '접속·오류 기록 전체에 가짜 비밀이 한 번도 없다'
  else
    fail '접속·오류 기록에 가짜 비밀이 남았다'
    printf '%s\n' "${leaked}" | sed 's/^/        /'
  fi

  # 처리는 그대로다: upstream(가짜)이 받은 주소를 돌려준 응답 본문이 요청한 주소와 같다.
  for i in feedq invget login kakao; do
    if [[ -f "${WORK}/body-${i}" && "$(cat "${WORK}/body-${i}")" == "$(path_of "${i}")" ]]; then
      pass "upstream 에는 원래 주소가 간다: ${i}"
    else
      fail "upstream 이 받은 주소가 요청과 다르다: ${i} → $(cat "${WORK}/body-${i}" 2>/dev/null || echo '(응답 없음)')"
    fi
  done

  # 모니터링 수집기(infra/monitoring)는 이 줄을 nginx combined 로 읽는다 — 가린 줄도 그대로 읽혀야 한다.
  local parsed
  parsed="$(grep -F '"probe-kakao"' <<<"${LOG}" | node --input-type=module -e "
    import { parseNginxLine } from '${ROOT_DIR}/infra/monitoring/lib/parse.mjs';
    import { readFileSync } from 'node:fs';
    const line = readFileSync(0, 'utf8').trim();
    console.log(JSON.stringify(parseNginxLine(line)));
  ")"
  [[ "${parsed}" == '{"status":200,"bot":null}' ]] && pass '수집기 파서가 가린 줄을 읽는다' || fail "수집기 파서가 가린 줄을 못 읽는다 → ${parsed}"

  docker rm -f "${NAME}" >/dev/null 2>&1 </dev/null || true
}

run_conf nginx.conf teameet.co.kr yes
run_conf nginx.alpha.conf alpha.teameet.co.kr no

# 규칙은 Referer 와 요청 줄에 같고, 운영·alpha 설정도 같아야 한다(한쪽만 고치면 가려지지 않는 자리가 생긴다).
rules_of() { # <설정> <map 변수>
  awk -v v="$2" '$1 == "map" && $3 == v { in_m = 1; next } in_m && /^}/ { exit } in_m && $1 ~ /^~/ { print }' "$1"
}
prod_req="$(rules_of nginx.conf '$teameet_log_request')"
if [[ -z "${prod_req}" ]]; then
  fail '운영 설정에서 요청 줄 가리기 규칙을 찾지 못했다'
else
  [[ "${prod_req}" == "$(rules_of nginx.conf '$teameet_log_referer')" ]] && pass '운영: 요청 줄·Referer 규칙이 같다' || fail '운영: 요청 줄과 Referer 규칙이 다르다'
  [[ "${prod_req}" == "$(rules_of nginx.alpha.conf '$teameet_log_request')" ]] && pass '운영·alpha 요청 줄 규칙이 같다' || fail '운영·alpha 요청 줄 규칙이 다르다'
  [[ "${prod_req}" == "$(rules_of nginx.alpha.conf '$teameet_log_referer')" ]] && pass '운영·alpha Referer 규칙이 같다' || fail '운영·alpha Referer 규칙이 다르다'
fi

# server 마다 가리는 형식을 직접 써야 한다 — 하나라도 빠지면 그 server 는 stock 형식(가리지 않음)으로 기록한다.
for conf in nginx.conf nginx.alpha.conf; do
  servers="$(grep -cE '^server \{' "${conf}")"
  masked="$(grep -cE '^    access_log /var/log/nginx/access\.log teameet_masked;' "${conf}")"
  [[ "${servers}" -gt 0 && "${servers}" == "${masked}" ]] && pass "${conf}: server ${servers}개가 모두 가리는 형식을 쓴다" || fail "${conf}: server ${servers}개 중 ${masked}개만 가리는 형식을 쓴다"
done

if [[ "${failures}" -ne 0 ]]; then
  echo "[nginx-token-mask] ${failures} 건 실패" >&2
  exit 1
fi
echo '[nginx-token-mask] passed'
