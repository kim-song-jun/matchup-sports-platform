#!/usr/bin/env bash
# deploy/web-replicas-common.sh 의 API 끊지 않고 바꾸기(V1_API_HANDOFF) 계약.
# compose·docker 를 함수로 바꿔 호출 순서를 기록한다. nginx 설정 파일은 실제 deploy/nginx.conf 의 사본을 쓰고,
# reload 때마다 그 파일이 가리키는 API 를 함께 적어 "요청을 받는 쪽을 멈추는 순간이 없다"를 본다.
# 실제 컨테이너로 요청이 끊기지 않는지는 test-api-handoff-live.sh 가 본다.
set -Eeuo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
WORK="$(mktemp -d)"
LOG="${WORK}/log"
trap 'rm -rf "${WORK}"' EXIT
failures=0

pass() { printf '  ok    %s\n' "$1"; }
fail() { printf '  FAIL  %s\n' "$1"; failures=$((failures + 1)); }
expect_log() {
  local label="$1" expected="$2"
  if [[ "$(cat "${LOG}")" == "${expected}" ]]; then pass "${label}"; else
    fail "${label}"; printf -- '--- 기대\n%s\n--- 실제\n%s\n' "${expected}" "$(cat "${LOG}")"
  fi
}

DEPLOY="${WORK}/deploy"
CONF="${DEPLOY}/nginx-live/conf.d/default.conf"
mkdir -p "${DEPLOY}" "${WORK}/runtime/conf.d"
ln -s "${WORK}/runtime" "${DEPLOY}/nginx-live"

FAKE_UNHEALTHY=''            # healthy 가 되지 않는 컨테이너
FAKE_NGINX_SEEN='marker-1'   # nginx 컨테이너 안에서 읽히는 채우기 표식
FAKE_NGINX_TEST_FAILS_AT=''  # 이 호스트를 가리키는 설정의 nginx -t 만 실패
FAKE_NGINX_NO_NEW_WORKER=''  # 이 호스트들로 돌리는 reload 뒤 새 작업자가 안 뜸
FAKE_WEB_CRASHES=''          # 지금 올리는 웹 이미지가 뜨자마자 죽음
FAKE_NAMED_HANDOFF=''        # v1_api 이름을 붙인 둘째 임시만: run(띄우기 실패) · unhealthy
FAKE_DOCKER_PS_FAILS=''      # docker ps 가 실패
handoff_exists() { [[ -e "${WORK}/handoff" ]]; }
# 실제 nginx 처럼, 설정에 적힌 이름 하나라도 풀리지 않으면(죽은 웹·없는 임시) 설정을 읽지 못한다.
nginx_can_load() {
  local host
  host="$(nginx_api_host "${CONF}")"
  [[ ! -e "${WORK}/web-dead" && "${host}" != "${FAKE_NGINX_TEST_FAILS_AT:-없음}" ]] &&
    { [[ "${host}" != teameet_v1_api_next ]] || handoff_exists; }
}
fake_compose() {
  case "$1" in
    config) printf '%s\n' v1_uploads_init v1_api v1_game_operations_worker v1_web v1_web_b nginx ;;
    ps) printf 'cid-%s\n' "$3" ;;
    run)
      echo "compose $*" >> "${LOG}"
      : > "${WORK}/handoff"
      rm -f "${WORK}/handoff-sick"
      if [[ "$*" == *' --use-aliases '* && -n "${FAKE_NAMED_HANDOFF}" ]]; then
        : > "${WORK}/handoff-sick"
        [[ "${FAKE_NAMED_HANDOFF}" != run ]] || return 1
      fi ;;
    exec)
      case "$*" in
        *'cat /etc/nginx/conf.d/.teameet-sync-id') echo "${FAKE_NGINX_SEEN}" ;;
        *'nginx -t') nginx_can_load || { echo 'nginx: [emerg] host not found in upstream' >&2; return 1; } ;;
        *'sh -c '*)
          nginx_can_load || return 1
          echo "nginx → $(nginx_api_host "${CONF}")" >> "${LOG}"
          [[ " ${FAKE_NGINX_NO_NEW_WORKER} " != *" $(nginx_api_host "${CONF}") "* ]] ;;
        *'nginx -s reload')
          nginx_can_load || { echo 'nginx reload 거절' >> "${LOG}"; return 1; }
          echo "nginx reload ($(nginx_api_host "${CONF}"))" >> "${LOG}" ;;
      esac ;;
    up)
      echo "compose $*" >> "${LOG}"
      if [[ "$*" == *' v1_web' ]]; then
        if [[ -n "${FAKE_WEB_CRASHES}" ]]; then : > "${WORK}/web-dead"; else rm -f "${WORK}/web-dead"; fi
      fi ;;
    *) echo "compose $*" >> "${LOG}" ;;
  esac
}
fake_docker() {
  case "$1" in
    inspect)
      if [[ "$*" == *State.Status* ]]; then echo running
      elif [[ " ${FAKE_UNHEALTHY} " == *" ${4#cid-} "* || ( "$4" == cid-v1_web && -e "${WORK}/web-dead" ) ]]; then echo starting
      elif [[ "$4" == teameet_v1_api_next ]] && ! handoff_exists; then return 1
      elif [[ "$4" == teameet_v1_api_next && -e "${WORK}/handoff-sick" ]]; then echo starting
      else echo healthy; fi ;;
    ps)
      [[ -z "${FAKE_DOCKER_PS_FAILS}" ]] || return 1
      [[ "$*" != *teameet_v1_api_next* ]] || ! handoff_exists || echo cid-next ;;
    rm) echo "docker $*" >> "${LOG}"; rm -f "${WORK}/handoff" ;;
    update | stop) echo "docker $*" >> "${LOG}" ;;
  esac
}

# shellcheck source=deploy/web-replicas-common.sh
source "${ROOT_DIR}/deploy/web-replicas-common.sh"
compose=(fake_compose)
WEB_DOCKER=(fake_docker)
WEB_HEALTH_POLL_SECONDS=0
WEB_HEALTH_ATTEMPTS=2
API_HANDOFF_SETTLE_SECONDS=0
export WEB_REPLICAS_MEM_TOTAL_KIB=4000000 API_HANDOFF_MEM_AVAILABLE_KIB=2400000

reset_state() { # [nginx 가 보고 있는 API]
  : > "${LOG}"
  rm -f "${WORK}/handoff" "${WORK}/handoff-sick" "${WORK}/web-dead"
  cp "${ROOT_DIR}/deploy/nginx.conf" "${CONF}"
  echo marker-1 > "${DEPLOY}/nginx-live/conf.d/.teameet-sync-id"
  if [[ -n "${1:-}" ]]; then write_nginx_api_host "${CONF}" "$1"; fi
  FAKE_UNHEALTHY='' FAKE_NGINX_SEEN='marker-1' FAKE_NGINX_TEST_FAILS_AT='' FAKE_NGINX_NO_NEW_WORKER='' FAKE_WEB_CRASHES=''
  FAKE_NAMED_HANDOFF='' FAKE_DOCKER_PS_FAILS=''
}

echo '[api-handoff] 스위치 판정'
configure_web_replicas 2 1 3500000
configure_api_handoff '' 0 "${DEPLOY}" && [[ "${API_HANDOFF}" == 0 ]] && pass '값이 비면 운영 기본값 0' || fail '값이 비면 운영 기본값 0'
configure_api_handoff '' 1 "${DEPLOY}" && [[ "${API_HANDOFF}" == 1 ]] && pass '값이 비면 alpha 기본값 1' || fail '값이 비면 alpha 기본값 1'
configure_api_handoff 0 1 "${DEPLOY}" && [[ "${API_HANDOFF}" == 0 ]] && pass '0 이면 alpha 에서도 끈다' || fail '0 이면 alpha 에서도 끈다'
if configure_api_handoff yes 0 "${DEPLOY}" 2>/dev/null; then fail '0·1 이 아닌 값을 받아들였다'; else pass '0·1 이 아닌 값 거절'; fi
configure_web_replicas 1 1 3500000
configure_api_handoff '' 1 "${DEPLOY}" && [[ "${API_HANDOFF}" == 0 ]] && pass '웹 1개면 기본값 1 이어도 꺼진다' || fail '웹 1개면 기본값 1 이어도 꺼져야 한다'
if configure_api_handoff 1 0 "${DEPLOY}" 2>/dev/null; then fail '웹 1개인데 직접 켠 값을 받아들였다'; else pass '웹 1개면 직접 켠 값 거절'; fi

echo '[api-handoff] nginx 설정·compose 와의 짝'
for conf in nginx.conf nginx.alpha.conf; do
  cp "${ROOT_DIR}/deploy/${conf}" "${WORK}/${conf}"
  write_nginx_api_host "${WORK}/${conf}" teameet_v1_api_next
  changed="$(diff "${ROOT_DIR}/deploy/${conf}" "${WORK}/${conf}" | grep '^[<>]' || true)"
  if [[ "$(nginx_api_host "${ROOT_DIR}/deploy/${conf}")" == v1_api && "${changed}" == '<     server v1_api:8121;
>     server teameet_v1_api_next:8121;' ]]; then
    pass "${conf}: API 주소 한 줄만 바뀐다"
  else
    fail "${conf}: API 주소 한 줄만 바뀌어야 한다"; printf '%s\n' "${changed}"
  fi
done
[[ "$(awk '$0 == "  v1_api:" { s = 1; next } s && $1 == "container_name:" { print $2; exit }' "${ROOT_DIR}/deploy/docker-compose.prod.yml")" == "${API_CONTAINER}" ]] &&
  pass '정식 API 이름이 compose 의 container_name 과 같다' || fail '정식 API 이름이 compose 의 container_name 과 다르다'

configure_web_replicas 2 1 3500000
configure_api_handoff 1 0 "${DEPLOY}"

echo '[api-handoff] 정상 교체'
reset_state
up_app_containers --force-recreate >/dev/null
normal_log='compose run -d -T --no-deps --name teameet_v1_api_next -e V1_WIDGET_PUSH_ENABLED=false -e V1_WITHDRAWAL_FINALIZATION_ENABLED=false v1_api
docker stop teameet_v1_api_next
docker rm teameet_v1_api_next
compose run -d -T --no-deps --use-aliases --name teameet_v1_api_next -e V1_WIDGET_PUSH_ENABLED=false -e V1_WITHDRAWAL_FINALIZATION_ENABLED=false v1_api
docker update --restart unless-stopped teameet_v1_api_next
nginx → teameet_v1_api_next
compose up -d --force-recreate --no-deps v1_api
nginx → teameet_v1_api
docker stop teameet_v1_api_next
docker rm teameet_v1_api_next
compose up -d --force-recreate --no-deps v1_game_operations_worker
compose up -d --force-recreate --no-deps v1_web
nginx reload (teameet_v1_api)
compose up -d --force-recreate --no-deps v1_web_b
nginx reload (teameet_v1_api)'
expect_log 'healthy 를 확인한 이미지에만 v1_api 이름을 붙이고, 임시가 받는 동안 정식을 바꾼 뒤 임시를 지운다' "${normal_log}"
if handoff_exists; then fail '임시 컨테이너가 남았다'; else pass '임시 컨테이너가 남지 않는다'; fi
# API 가 읽지 않는 이름을 넘기면 임시에서도 그 일이 돈다.
for name in $(head -1 <<<"${normal_log}" | grep -oE '[A-Z0-9_]+=false' | cut -d= -f1); do
  grep -rqF "process.env.${name}" "${ROOT_DIR}/apps/v1_api/src" --include='*.service.ts' &&
    pass "임시에서 끄는 ${name} 을 API 가 읽는다" || fail "임시에서 끄는 ${name} 을 API 가 읽지 않는다"
done

echo '[api-handoff] 새 API 가 끝내 healthy 가 되지 않음'
reset_state; FAKE_UNHEALTHY='teameet_v1_api_next'
if up_app_containers >/dev/null 2>&1; then fail '새 API 가 healthy 가 아닌데 성공했다'; else pass '배포가 실패로 끝난다'; fi
expect_log '옛 API 와 nginx 는 건드리지 않고 임시만 치운다(임시는 v1_api 이름을 얻지 못한다)' 'compose run -d -T --no-deps --name teameet_v1_api_next -e V1_WIDGET_PUSH_ENABLED=false -e V1_WITHDRAWAL_FINALIZATION_ENABLED=false v1_api
docker stop teameet_v1_api_next
docker rm teameet_v1_api_next'
[[ "$(nginx_api_host "${CONF}")" == v1_api ]] && pass 'nginx 설정은 옛 API 그대로' || fail 'nginx 설정이 바뀌었다'
reset_state; FAKE_UNHEALTHY='teameet_v1_api_next'
if restore_app_containers >/dev/null 2>&1 && ! handoff_exists && grep -qx 'compose up -d --no-deps v1_web_b' "${LOG}"; then
  pass '복구에서는 임시가 뜨지 않아도 제자리에서 끝까지 되돌린다'
else fail '임시가 뜨지 않아 복구가 멈췄다'; cat "${LOG}"; fi

for script in rollback-prod rollback-alpha; do
  reset_state; FAKE_UNHEALTHY='teameet_v1_api_next'
  if eval "$(grep -E '^[a-z_]+_app_containers' "${ROOT_DIR}/deploy/${script}.sh")" >/dev/null 2>&1 && grep -qx 'compose up -d .*--no-deps v1_web_b' "${LOG}"; then
    pass "${script}.sh: 임시가 뜨지 않아도 제자리에서 끝까지 되돌린다"
  else fail "${script}.sh: 임시가 뜨지 않아 롤백이 멈췄다"; cat "${LOG}"; fi
done

echo '[api-handoff] 첫 임시로 확인된 이미지면, 이름을 붙인 둘째 임시가 실패해도 제자리에서 바꾸고 배포를 계속한다'
for kind in run unhealthy; do
  reset_state; FAKE_NAMED_HANDOFF="${kind}"
  if up_app_containers >/dev/null 2>&1; then pass "${kind}: 배포가 끝까지 간다"; else fail "${kind}: 정상인 이미지인데 배포가 멈췄다"; fi
  expect_log "${kind}: 둘째 임시를 치우고, nginx 를 돌리지 않은 채 정식을 제자리에서 바꾼다" "$(sed -n '1,4p' <<<"${normal_log}")
docker stop teameet_v1_api_next
docker rm teameet_v1_api_next
compose up -d --no-deps v1_api
nginx reload (v1_api)
compose up -d --no-deps v1_game_operations_worker
compose up -d --no-deps v1_web
nginx reload (v1_api)
compose up -d --no-deps v1_web_b
nginx reload (v1_api)"
done

echo '[api-handoff] nginx 가 임시로 넘어가지 못하면 제자리에서 바꾸고 배포를 계속한다'
for kind in 'nginx -t 실패' '새 작업자가 뜨지 않음'; do
  reset_state
  if [[ "${kind}" == 'nginx -t 실패' ]]; then FAKE_NGINX_TEST_FAILS_AT=teameet_v1_api_next; else FAKE_NGINX_NO_NEW_WORKER=teameet_v1_api_next; fi
  if up_app_containers >/dev/null 2>&1; then pass "${kind}: 배포가 끝까지 간다"; else fail "${kind}: 배포가 멈췄다"; fi
  [[ "$(nginx_api_host "${CONF}")" == teameet_v1_api ]] && ! handoff_exists &&
    pass "${kind}: nginx 는 정식을 보고 임시는 없다" || fail "${kind}: nginx 가 정식을 보지 않거나 임시가 남았다"
  # 임시를 지우는 것은 nginx 가 정식을 본다고 확인된 뒤다(-t 가 거절하면 옛 설정이 그대로 돈다).
  before_rm="$(grep -B2 '^docker rm' "${LOG}" | tail -3 | head -1)"
  [[ "${kind}" == 'nginx -t 실패' || "${before_rm}" == 'nginx → teameet_v1_api' ]] &&
    pass "${kind}: 정식으로 돌린 뒤에 임시를 지운다" || fail "${kind}: 임시를 지우기 직전 줄이 '${before_rm}' 이다"
done

echo '[api-handoff] nginx 가 어느 쪽을 보는지 모르면 둘 다 남기고, nginx 설정 적용이 확인한 뒤 치운다'
reset_state; FAKE_NGINX_NO_NEW_WORKER='teameet_v1_api_next teameet_v1_api'
up_app_containers >/dev/null 2>&1 && handoff_exists && pass '배포는 끝까지 가고 임시는 살아 있다' || fail '배포가 멈췄거나, 받고 있을지 모르는 임시를 지웠다'
apply_nginx_config "${DEPLOY}" >/dev/null 2>&1 && handoff_exists && pass '확인되지 않으면 설정 적용도 임시를 지우지 않는다' || fail '확인 없이 임시를 지웠거나 설정 적용이 실패했다'
FAKE_NGINX_NO_NEW_WORKER=''
apply_nginx_config "${DEPLOY}" >/dev/null 2>&1 && ! handoff_exists && pass '확인되면 치운다' || fail '확인됐는데 임시가 남았다'

echo '[api-handoff] 뜨자마자 죽는 웹을 배포해도 되돌리거나 고칠 수 있다'
# 죽은 웹의 이름이 풀리지 않는 동안 nginx 는 어떤 설정도 다시 읽지 못한다. 웹을 고치는 단계까지 가야 풀린다.
for next in '자동 복구' '고친 릴리스 배포'; do
  reset_state; FAKE_WEB_CRASHES=1
  if up_app_containers >/dev/null 2>&1; then fail "${next}: 웹이 죽었는데 성공했다"; else pass "${next}: 고장 난 웹 배포는 실패로 끝난다"; fi
  : > "${LOG}"; FAKE_WEB_CRASHES=''
  if [[ "${next}" == '자동 복구' ]]; then run_next=restore_app_containers; else run_next=up_app_containers; fi
  if "${run_next}" --force-recreate >/dev/null 2>&1; then pass "${next}: 성공한다"; else fail "${next}: 실패했다"; fi
  expect_log "${next}: API 는 제자리에서, 웹이 살아나면 nginx 도 다시 읽는다" 'compose up -d --force-recreate --no-deps v1_api
nginx reload 거절
compose up -d --force-recreate --no-deps v1_game_operations_worker
compose up -d --force-recreate --no-deps v1_web
nginx reload (teameet_v1_api)
compose up -d --force-recreate --no-deps v1_web_b
nginx reload (teameet_v1_api)'
done

echo '[api-handoff] 정식 컨테이너를 바꾸다 실패하면 임시가 계속 받고, 복구는 정식부터 바꾼다'
reset_state; FAKE_UNHEALTHY='v1_api'
if up_app_containers >/dev/null 2>&1; then fail '정식이 healthy 가 아닌데 성공했다'; else pass '배포가 실패로 끝난다'; fi
[[ "$(nginx_api_host "${CONF}")" == teameet_v1_api_next ]] && handoff_exists &&
  ! sed '1,/^nginx → teameet_v1_api_next$/d' "${LOG}" | grep -q '^docker stop' &&
  pass 'nginx 는 임시를 보고, 임시는 살아 있다' || fail '요청을 받던 임시가 사라졌거나 nginx 가 다른 곳을 본다'
: > "${LOG}"; FAKE_UNHEALTHY=''
# 남은 메모리가 모자라도 이미 떠 있는 임시를 쓰므로 막지 않는다.
API_HANDOFF_MEM_AVAILABLE_KIB=100 up_app_containers >/dev/null
expect_log '복구: 새 임시를 띄우지 않고, nginx 가 임시를 보는 것을 확인한 뒤 정식을 바꾸고 넘긴다' 'nginx → teameet_v1_api_next
compose up -d --no-deps v1_api
nginx → teameet_v1_api
docker stop teameet_v1_api_next
docker rm teameet_v1_api_next
compose up -d --no-deps v1_game_operations_worker
compose up -d --no-deps v1_web
nginx reload (teameet_v1_api)
compose up -d --no-deps v1_web_b
nginx reload (teameet_v1_api)'

echo '[api-handoff] 설정 파일만 임시를 가리키고 nginx 가 임시를 본다고 확인되지 않으면 제자리에서 바꾼다'
reset_state teameet_v1_api_next; : > "${WORK}/handoff"; FAKE_NGINX_NO_NEW_WORKER=teameet_v1_api_next
output="$(up_app_containers 2>&1)" && [[ "${output}" == *'이번 API 교체는 잠깐 끊깁니다'* ]] &&
  pass '배포는 끝까지 가고 끊김을 알린다' || { fail '배포가 멈췄거나 끊김을 알리지 않았다'; printf '%s\n' "${output}"; }
handoff_exists && ! grep -q '^docker stop' "${LOG}" && pass 'nginx 가 보고 있을지 모르는 임시는 남긴다' || fail '확인 없이 임시를 지웠다'
apply_nginx_config "${DEPLOY}" >/dev/null 2>&1 && ! handoff_exists && pass '이어지는 설정 적용이 확인하고 치운다' || fail '설정 적용이 임시를 치우지 못했다'

echo '[api-handoff] 정식으로 되돌리지 못하면 임시가 계속 받고, 배포는 멈추지 않는다'
reset_state; FAKE_NGINX_TEST_FAILS_AT=teameet_v1_api
if up_app_containers >/dev/null 2>&1; then pass '배포가 끝까지 간다'; else fail '정식이 healthy 인데 배포가 멈췄다'; fi
[[ "$(nginx_api_host "${CONF}")" == teameet_v1_api_next ]] && handoff_exists && pass '임시가 계속 받는다' || fail '임시가 사라졌거나 nginx 가 다른 곳을 본다'

echo '[api-handoff] nginx 설정이 이미 없는 임시를 가리키면 정식으로 고쳐 쓰고 정상 순서대로 바꾼다'
reset_state teameet_v1_api_next
up_app_containers --force-recreate >/dev/null 2>&1 || fail '배포가 멈췄다'
expect_log '없는 임시로 막히지 않는다' "${normal_log}"

echo '[api-handoff] 끊지 않고 바꿀 수 없는 상태면 제자리에서 바꾸고 까닭을 남긴다'
in_place_log='compose up -d --no-deps v1_api
nginx reload (v1_api)'
expect_in_place() { # <설명> <까닭 일부>
  local output
  output="$(up_app_containers 2>&1)"
  [[ "$(head -2 "${LOG}")" == "${in_place_log}" ]] && ! grep -q '^compose run' "${LOG}" && [[ "${output}" == *"$2"* ]] &&
    pass "$1" || { fail "$1"; printf '%s\n' "${output}"; cat "${LOG}"; }
}
reset_state; API_HANDOFF_MEM_AVAILABLE_KIB=500000 expect_in_place '남은 메모리가 임시 한 개 한도보다 적다' '남은 메모리 500000KiB'
reset_state; FAKE_NGINX_SEEN='marker-old'; expect_in_place 'nginx 컨테이너가 다른 폴더를 보고 있다' '지금 설정 폴더를 읽고 있지 않습니다'

echo '[api-handoff] nginx 가 보지 않는 임시가 남아 있으면 치우고 새로 띄운다'
reset_state; : > "${WORK}/handoff"
up_app_containers --force-recreate >/dev/null
expect_log 'nginx 가 정식만 보게 한 뒤 남은 임시를 지우고 정상 순서대로' "nginx → teameet_v1_api
docker stop teameet_v1_api_next
docker rm teameet_v1_api_next
${normal_log}"

echo '[api-handoff] 스위치가 꺼져 있으면 제자리 교체 명령만 낸다'
configure_api_handoff 0 1 "${DEPLOY}"
reset_state
output="$(up_app_containers 2>&1)"
[[ "$(head -2 "${LOG}")" == "${in_place_log}" && "${output}" != *WARNING* ]] && pass '임시를 띄우지 않고 경고도 없다' || fail '꺼져 있는데 다르게 움직인다'

echo '[api-handoff] 배포가 도중에 죽어 남은 임시는 nginx 설정 적용이 치운다'
reset_state teameet_v1_api_next; : > "${WORK}/handoff"
cp "${ROOT_DIR}/deploy/nginx.conf" "${CONF}" # apply_*_nginx_config 가 먼저 원본으로 채운다
apply_nginx_config "${DEPLOY}" >/dev/null
expect_log 'nginx 가 정식만 보게 한 뒤 임시를 지운다' 'compose up -d --no-deps nginx
nginx reload (v1_api)
nginx → teameet_v1_api
docker stop teameet_v1_api_next
docker rm teameet_v1_api_next'

echo '[api-handoff] nginx-live 를 쓰지 않는 옛 릴리스로 되돌릴 때도 nginx 를 바꾼 뒤에 임시를 지운다'
mkdir -p "${WORK}/old-release/deploy"
reset_state; : > "${WORK}/handoff"
apply_nginx_config "${WORK}/old-release/deploy" >/dev/null
expect_log '임시를 보고 있을지 모르는 옛 nginx 가 물러난 뒤 지우고, 지운 주소를 빼도록 다시 읽힌다' 'compose up -d --force-recreate --no-deps nginx
docker stop teameet_v1_api_next
docker rm teameet_v1_api_next
nginx reload (v1_api)'
reset_state
apply_nginx_config "${WORK}/old-release/deploy" >/dev/null
expect_log '임시가 없으면 nginx 만 다시 만든다' 'compose up -d --force-recreate --no-deps nginx'
reset_state; FAKE_DOCKER_PS_FAILS=1
output="$(apply_nginx_config "${WORK}/old-release/deploy" 2>&1)" && [[ "${output}" == *'임시 API teameet_v1_api_next 를 치우지 못했습니다'* ]] &&
  pass '임시가 있는지 알 수 없어도 되돌리기는 끝나고 경고를 남긴다' || { fail 'docker ps 실패가 되돌리기를 멈췄거나 경고가 없다'; printf '%s\n' "${output}"; }

echo '[api-handoff] 배포·롤백 스크립트의 기본값'
defaults="$(grep -hE '^configure_api_handoff ' "${ROOT_DIR}"/deploy/{deploy-prod,rollback-prod,deploy-alpha,rollback-alpha}.sh | awk '{ print $3 }' | tr '\n' ' ')"
[[ "${defaults}" == '0 0 1 1 ' ]] && pass '운영은 꺼짐, alpha 는 켜짐' || fail "기본값이 다르다: ${defaults}"
# 새 API 와 옛 API 가 같은 DB 를 함께 쓰는 시간이 생기므로 단계 배포에서는 값과 상관없이 꺼진다.
guard="$(sed -n '/^V1_API_HANDOFF=/,/^configure_api_handoff /p' "${ROOT_DIR}/deploy/deploy-prod.sh" | sed 's/^V1_API_HANDOFF=.*/V1_API_HANDOFF=1/')"
for stage in '' stageA stageB; do
  task168_stage="${stage}" PROD_LIVE_DIR="${WORK}"
  eval "${guard}"
  if [[ "${API_HANDOFF}" == "$([[ -z "${stage}" ]] && echo 1 || echo 0)" ]]; then pass "Task168 단계 '${stage:-없음}': ${API_HANDOFF}"; else fail "Task168 단계 '${stage:-없음}': ${API_HANDOFF}"; fi
done

if (( failures > 0 )); then echo "[api-handoff] ${failures}건 실패" >&2; exit 1; fi
echo '[api-handoff] passed'
