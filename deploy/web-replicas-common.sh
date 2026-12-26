#!/usr/bin/env bash

# 웹(v1_web) 컨테이너 개수와 컨테이너 교체 순서. prod·alpha 배포·롤백 스크립트가 함께 쓴다.
# 호출자는 전역 `compose` 배열을 먼저 정의해야 하고, `sudo docker` 를 써야 하는 호스트(prod)는
# WEB_DOCKER 를 덮어쓴다.
#
# 개수가 1 이면 지금까지와 같은 명령을 그대로 낸다. 2 이면 v1_web, v1_web_b 를 하나씩 다시 만들고
# healthy 가 된 뒤에 다음으로 넘어가서 한쪽은 항상 요청을 받는다(nginx 가 죽은 쪽을 건너뛴다).
# 개수가 2 이고 V1_API_HANDOFF 가 켜져 있으면 API 도 끊지 않고 바꾼다(아래 replace_api_container).

WEB_DOCKER=(docker)
WEB_REPLICAS=1
WEB_SERVICES=(v1_web)
WEB_COMPOSE_ARGS=()
# 이번 compose 프로젝트(활성 릴리스 소스)에 실제로 정의된 웹 서비스와 전체 서비스 목록. resolve_web_services 가 채운다.
WEB_ACTIVE=(v1_web)
WEB_DEFINED_SERVICES=''
# 대기 예산(2s × 90 = 180s)은 compose healthcheck 가 스스로 실패를 확정하는 창(start_period 30s +
# interval 30s × retries 4 = 150s)보다 길어야 한다. 짧으면 늦게 뜨는 정상 컨테이너를 Docker 가 아직
# starting 으로 보는 사이에 배포가 먼저 실패한다. 성공하면 첫 healthy 에서 바로 끝나므로 예산은 실패를
# 알아차리는 시간에만 든다. 폴링 주기는 healthcheck 의 start_interval 보다 길지 않게 둔다 — 길면 Docker 가 healthy 로
# 바꾼 뒤에도 그만큼 늦게 넘어간다. healthcheck 값을 바꾸면 이 숫자도 함께 맞춘다(scripts/qa/test-web-pair-config.sh 가 확인한다).
WEB_HEALTH_POLL_SECONDS="${WEB_HEALTH_POLL_SECONDS:-2}"
WEB_HEALTH_ATTEMPTS="${WEB_HEALTH_ATTEMPTS:-90}"

API_HANDOFF=0
API_HANDOFF_RESTORING=0
API_HANDOFF_DEPLOY_DIR=''
API_CONTAINER="${API_CONTAINER:-teameet_v1_api}"
API_HANDOFF_CONTAINER="${API_HANDOFF_CONTAINER:-teameet_v1_api_next}"
# nginx 를 다른 API 로 돌린 뒤 옛 API 를 멈추기까지의 시간. 옛 nginx 작업자가 본문을 받고 있던 요청을 옛 API 로 마저 보낸다.
API_HANDOFF_SETTLE_SECONDS="${API_HANDOFF_SETTLE_SECONDS:-5}"
# 임시 API 하나의 메모리 한도(compose 의 v1_api limits 512M)만큼은 남아 있어야 띄운다.
API_HANDOFF_MIN_AVAILABLE_KIB=524288

# configure_web_replicas <값> <기본값> <개수 2 에 필요한 최소 MemTotal(KiB)>
# 값은 런타임 .env 의 V1_WEB_REPLICAS 다. 비어 있으면 기본값(prod 1, alpha 2)을 쓴다.
configure_web_replicas() {
  local value="${1:-}"
  local default_value="$2"
  local min_mem_kib="$3"
  local mem_total_kib

  [[ -n "${value}" ]] || value="${default_value}"
  case "${value}" in
    1)
      WEB_REPLICAS=1
      WEB_SERVICES=(v1_web)
      WEB_COMPOSE_ARGS=()
      ;;
    2)
      mem_total_kib="${WEB_REPLICAS_MEM_TOTAL_KIB:-$(awk '$1 == "MemTotal:" { print $2 }' /proc/meminfo)}"
      if [[ ! "${mem_total_kib}" =~ ^[0-9]+$ ]] || (( mem_total_kib < min_mem_kib )); then
        echo "[${0##*/}] V1_WEB_REPLICAS=2 는 메모리 ${min_mem_kib}KiB 이상 호스트에서만 켤 수 있습니다 (이 호스트: ${mem_total_kib:-알 수 없음}KiB)" >&2
        return 1
      fi
      WEB_REPLICAS=2
      WEB_SERVICES=(v1_web v1_web_b)
      WEB_COMPOSE_ARGS=(--profile web-pair)
      ;;
    *)
      echo "[${0##*/}] V1_WEB_REPLICAS 는 1 또는 2 여야 합니다 (실제: '${value}')" >&2
      return 1
      ;;
  esac
  WEB_ACTIVE=("${WEB_SERVICES[@]}")
}

# configure_api_handoff <값> <기본값> <릴리스 deploy 폴더> — configure_web_replicas 뒤에 부른다.
# 값은 런타임 .env 의 V1_API_HANDOFF(0·1)다. 웹이 1개면 api·web·worker 를 한 명령으로 바꾸므로 켤 수 없다.
configure_api_handoff() {
  local value="${1:-}"
  local default_value="$2"

  API_HANDOFF_DEPLOY_DIR="$3"
  if [[ -z "${value}" ]]; then
    value="${default_value}"
    (( WEB_REPLICAS == 2 )) || value=0
  fi
  case "${value}" in
    0) API_HANDOFF=0 ;;
    1)
      if (( WEB_REPLICAS != 2 )); then
        echo "[${0##*/}] V1_API_HANDOFF=1 은 V1_WEB_REPLICAS=2 일 때만 켤 수 있습니다" >&2
        return 1
      fi
      API_HANDOFF=1
      ;;
    *)
      echo "[${0##*/}] V1_API_HANDOFF 는 0 또는 1 이어야 합니다 (실제: '${value}')" >&2
      return 1
      ;;
  esac
}

# 개수 1 이면 compose 에 묻지 않는다. 개수 2 일 때 롤백이 v1_web_b 를 모르는 옛 릴리스 소스(compose)로 돌아가면 v1_web_b 를 올릴 수 없다.
# 그때는 그 소스가 아는 서비스만 다루고, 남은 v1_web_b 컨테이너는 옛 nginx 설정이 쓰지 않으므로 치운다.
resolve_web_services() {
  local defined
  local service

  if (( WEB_REPLICAS == 1 )); then
    WEB_ACTIVE=(v1_web)
    return 0
  fi
  defined="$("${compose[@]}" config --services)" || return 1
  WEB_DEFINED_SERVICES="${defined}"
  WEB_ACTIVE=()
  for service in "${WEB_SERVICES[@]}"; do
    if grep -qx -- "${service}" <<<"${defined}"; then
      WEB_ACTIVE+=("${service}")
    fi
  done
  if [[ "${WEB_ACTIVE[0]:-}" != v1_web ]]; then
    echo "[${0##*/}] compose 프로젝트에 v1_web 서비스가 없습니다" >&2
    return 1
  fi
}

remove_web_pair_orphan() {
  local orphan

  orphan="$("${WEB_DOCKER[@]}" ps -aq --filter 'name=^teameet_v1_web_b$')" || return 1
  if [[ -n "${orphan}" ]]; then
    echo "[${0##*/}] 개수 1 설정이라 남아 있는 v1_web_b 컨테이너를 지웁니다"
    "${WEB_DOCKER[@]}" rm -f teameet_v1_web_b >/dev/null || return 1
  fi
}

# wait_for_service_healthy <서비스> [컨테이너 이름] — 이름을 주면 compose 가 아는 그 서비스의 컨테이너 대신 그것을 기다린다.
wait_for_service_healthy() {
  local service="$1"
  local fixed_container="${2:-}"
  local label="${fixed_container:-${service}}"
  local attempt
  local container="${fixed_container}"
  local health=''
  local started="${SECONDS}"

  for attempt in $(seq 1 "${WEB_HEALTH_ATTEMPTS}"); do
    if [[ -z "${fixed_container}" ]]; then
      container="$("${compose[@]}" ps -q "${service}")" || return 1
    fi
    if [[ -n "${container}" ]]; then
      health="$("${WEB_DOCKER[@]}" inspect --format '{{.State.Health.Status}}' "${container}" 2>/dev/null || true)"
      if [[ "${health}" == healthy ]]; then
        echo "[${0##*/}] ${label} healthy: 대기 $(( SECONDS - started ))초"
        return 0
      fi
    fi
    sleep "${WEB_HEALTH_POLL_SECONDS}"
  done
  echo "[${0##*/}] ${label} 가 healthy 가 되지 않았습니다 (last=${health:-<none>})" >&2
  if [[ -n "${container}" ]]; then
    "${WEB_DOCKER[@]}" logs --tail 30 "${container}" >&2 || true
  fi
  return 1
}

# 컨테이너를 다시 만들면 IP 가 바뀔 수 있고 nginx 는 upstream 이름을 시작·reload 때만 해석한다.
# reload 가 실패해도(점검 중 등) 옛 설정이 계속 돌고 재시도가 다른 쪽으로 넘기므로 배포를 멈추지 않는다.
# 이어지는 apply_nginx_config 가 이름을 다시 해석한다.
reload_nginx_upstreams() {
  if ! "${compose[@]}" exec -T nginx nginx -s reload; then
    echo "[${0##*/}] WARNING: nginx reload 에 실패했습니다 — 이어지는 nginx 설정 적용이 upstream 을 다시 해석합니다" >&2
  fi
}

# nginx 가 읽는 설정·정적 파일은 릴리스 소스의 deploy/nginx-live 에 둔다. 이 링크는 릴리스마다 바뀌지 않는
# 런타임 폴더를 가리키고, compose 는 그 하위 폴더를 마운트한다. 파일을 직접 마운트하면 컨테이너를 만들 때의
# 파일(옛 릴리스 소스)에 묶여 reload 로는 새 릴리스를 읽지 못한다. 그래서 폴더째 마운트하고, 마운트된 폴더는
# 그대로 둔 채 안의 파일만 바꾼다(폴더를 바꿔 끼우면 컨테이너는 옛 폴더를 계속 본다).
#
# 이 링크가 없는 릴리스 소스(이 방식 전에 만든 것 — 복구·롤백 대상일 수 있다)는 파일을 직접 마운트하므로,
# 그때는 예전처럼 nginx 를 다시 만들어야 새 파일을 읽는다.
NGINX_SYNC_MARKER=.teameet-sync-id

nginx_live_layout() {
  [[ -L "$1/nginx-live" ]]
}

# 돌고 있는 nginx 컨테이너가 이 deploy 폴더의 nginx-live 를 보는가. 표식을 못 읽는 것(옛 폴더에 묶인 컨테이너,
# 멈춘 컨테이너)도 "보지 않는다"는 답이라 실패로 다루지 않는다.
nginx_sees_live_dir() {
  local marker_file="$1/nginx-live/conf.d/${NGINX_SYNC_MARKER}"
  local seen

  [[ -s "${marker_file}" ]] || return 1
  seen="$("${compose[@]}" exec -T nginx cat "/etc/nginx/conf.d/${NGINX_SYNC_MARKER}" 2>/dev/null || true)"
  [[ "${seen}" == "$(cat "${marker_file}")" ]]
}

# sync_nginx_live_config <seed|full> <deploy 폴더> <대상=원본>...
# 대상의 첫 경로 조각이 마운트되는 하위 폴더다. 원본이 폴더면 그 안의 파일을, 파일이면 그 파일을 대상 이름으로
# 둔다(링크는 따라가 내용을 복사한다).
# - full: 하위 폴더마다 원본과 같게 맞추고(없는 파일은 지운다) conf.d 에 이번 채우기 표식을 남긴다. 적용 직전에 부른다.
# - seed: 아직 비어 있는 하위 폴더만 채운다. 앱 컨테이너를 바꾸기 전에 부른다 — 서비스 정의가 바뀐 배포에서는
#   `compose up -d` 가 nginx 를 이 폴더로 먼저 만들 수 있다. 채워진 폴더는 지금 설정 그대로 둔다: 웹 교체 중의
#   reload 가 새 upstream(예: 아직 없는 v1_web_b)을 읽으면 설정이 거부돼 옛 IP 로 남는다.
sync_nginx_live_config() {
  local mode="$1" deploy_dir="$2"
  shift 2
  local live="${deploy_dir}/nginx-live"
  local stage pair dest src sub

  [[ "${mode}" == seed || "${mode}" == full ]] || { echo "[${0##*/}] sync_nginx_live_config: 모드는 seed 또는 full" >&2; return 1; }
  if ! nginx_live_layout "${deploy_dir}"; then
    echo "[${0##*/}] 이 릴리스 소스는 nginx-live 를 쓰지 않아 nginx 설정 폴더를 채우지 않습니다"
    return 0
  fi
  stage="$(mktemp -d)" || return 1
  for pair in "$@"; do
    dest="${pair%%=*}"
    src="${deploy_dir}/${pair#*=}"
    if [[ "${dest}" == "${pair}" || -z "${dest}" || "${dest}" == /* || "${dest}" == *..* ]]; then
      echo "[${0##*/}] nginx 설정 대상 '${pair}' 이 올바르지 않습니다" >&2
      rm -rf "${stage}"
      return 1
    fi
    if [[ -d "${src}" ]]; then
      mkdir -p "${stage}/${dest}" && cp -RL "${src}/." "${stage}/${dest}/"
    else
      mkdir -p "$(dirname "${stage}/${dest}")" && cp -L "${src}" "${stage}/${dest}"
    fi || { rm -rf "${stage}"; return 1; }
  done
  if [[ "${mode}" == full ]]; then
    mkdir -p "${stage}/conf.d" && printf '%s-%s-%s\n' "$(date -u +%Y%m%dT%H%M%SZ)" "$$" "${RANDOM}" > "${stage}/conf.d/${NGINX_SYNC_MARKER}" ||
      { rm -rf "${stage}"; return 1; }
  fi
  chmod -R u=rwX,go=rX "${stage}" || { rm -rf "${stage}"; return 1; }
  for sub in "${stage}"/*; do
    sub="${sub##*/}"
    if [[ "${mode}" == seed && -d "${live}/${sub}" && -n "$(\ls -A "${live}/${sub}")" ]]; then
      continue
    fi
    # --checksum: 릴리스 헤더처럼 길이가 같은 파일을 같은 초에 다시 채우면 크기·시각 비교로는 바뀐 줄 모른다.
    install -d -m 755 "${live}/${sub}" &&
      rsync -rpt --checksum --delete "${stage}/${sub}/" "${live}/${sub}/" || { rm -rf "${stage}"; return 1; }
  done
  rm -rf "${stage}"
}

# nginx_apply_action <앞 컨테이너 id> <뒤 컨테이너 id> <뒤 컨테이너 상태> <컨테이너가 이번 표식을 보는가(true|false)>
# `compose up -d` 가 새로 만들었으면 시작할 때 지금 폴더를 읽었으므로 none, 같은 컨테이너가 돌고 있고 지금 폴더를
# 보면 reload 다. 멈췄거나 재시작 중이거나, 다른 폴더(이 방식 전에 만든 폴더 등)에 묶여 있으면 recreate 다.
nginx_apply_action() {
  if [[ -z "$2" ]]; then
    echo recreate
  elif [[ "$1" != "$2" ]]; then
    echo none
  elif [[ "$3" == running && "$4" == true ]]; then
    echo reload
  else
    echo recreate
  fi
}

# nginx 에 지금 nginx-live 설정을 적용한다(호출 전에 full 로 채운다). 컨테이너는 compose 가 서비스 정의(이미지·
# 마운트·포트)가 바뀌었다고 볼 때와 위 recreate 경우에만 다시 만들고, 그 밖에는 nginx -t 로 확인한 뒤 reload 한다.
apply_nginx_config() {
  local deploy_dir="$1"
  local before after leftover status=missing seen=false action

  if ! nginx_live_layout "${deploy_dir}"; then
    "${compose[@]}" up -d --force-recreate --no-deps nginx || return 1
    "${compose[@]}" exec -T nginx nginx -t || return 1
    # 임시가 있는지 알 수 없으면 있다고 보고 치워 본다. 되돌리기는 이미 끝났으므로 못 치워도 멈추지 않는다.
    leftover="$("${WEB_DOCKER[@]}" ps -aq --filter "name=^${API_HANDOFF_CONTAINER}\$")" || leftover=unknown
    if [[ -n "${leftover}" ]]; then
      # 이 소스의 설정은 v1_api 를 가리켜 새 nginx 가 임시의 주소도 읽었다. 지운 뒤 다시 읽혀 그 주소를 뺀다.
      remove_api_handoff_container ||
        echo "[${0##*/}] WARNING: 임시 API ${API_HANDOFF_CONTAINER} 를 치우지 못했습니다 — 다음 배포가 다시 치웁니다" >&2
      reload_nginx_upstreams
    fi
    return 0
  fi
  before="$("${compose[@]}" ps -q nginx)" || return 1
  "${compose[@]}" up -d --no-deps nginx || return 1
  after="$("${compose[@]}" ps -q nginx)" || return 1
  if [[ -n "${after}" ]]; then
    status="$("${WEB_DOCKER[@]}" inspect --format '{{.State.Status}}' "${after}")" || return 1
  fi
  if [[ "${status}" == running ]] && nginx_sees_live_dir "${deploy_dir}"; then
    seen=true
  fi
  action="$(nginx_apply_action "${before}" "${after}" "${status}" "${seen}")"
  echo "[${0##*/}] nginx 설정 적용: ${action} (컨테이너 ${status}, 지금 폴더를 봄: ${seen})"
  if [[ "${action}" == recreate ]]; then
    "${compose[@]}" up -d --force-recreate --no-deps nginx || return 1
  fi
  # 새로 만든 컨테이너도 여기서 확인한다 — 설정이 잘못돼 멈추거나 재시작 중이면 exec 가 실패한다.
  "${compose[@]}" exec -T nginx nginx -t || return 1
  if [[ "${action}" == reload ]]; then
    "${compose[@]}" exec -T nginx nginx -s reload || return 1
  fi
  retire_api_handoff_leftover ||
    echo "[${0##*/}] WARNING: 임시 API ${API_HANDOFF_CONTAINER} 를 치우지 못했습니다 — 다음 배포가 다시 치웁니다" >&2
}

# nginx 설정 파일의 v1_api upstream 이 지금 가리키는 호스트. 그런 줄이 없으면 빈 값이다.
nginx_api_host() {
  sed -nE '/^upstream v1_api \{/,/^\}/ s/^[[:space:]]*server ([A-Za-z0-9_.-]+):8121;.*/\1/p' "$1"
}

# 폴더가 통째로 마운트돼 있으므로 같은 폴더 안에서 만들어 바꿔 끼운다. nginx 는 *.conf 만 읽는다.
write_nginx_api_host() {
  local conf="$1" host="$2" tmp

  tmp="$(mktemp "${conf%/*}/.api-upstream.XXXXXX")" || return 1
  sed -E "/^upstream v1_api \\{/,/^\\}/ s/^([[:space:]]*server )[A-Za-z0-9_.-]+(:8121;)/\\1${host}\\2/" "${conf}" > "${tmp}" &&
    chmod 644 "${tmp}" && mv "${tmp}" "${conf}" || { rm -f "${tmp}"; return 1; }
}

# reload 신호만 보내면 새 설정으로 바뀌었는지는 알 수 없다. 옛 API 를 멈추기 전에 새 작업자가 뜬 것까지 확인한다
# (물러나는 작업자의 이름은 "worker process is shutting down" 이라 잡히지 않는다).
NGINX_RELOAD_CONFIRMED='before=" $(pgrep -f "^nginx: worker process *$" | tr "\n" " ")"; nginx -s reload || exit 1; for i in $(seq 1 50); do for pid in $(pgrep -f "^nginx: worker process *$"); do case "$before" in *" $pid "*) ;; *) exit 0 ;; esac; done; sleep 0.2; done; echo "reload 뒤 새 nginx 작업자가 뜨지 않았습니다" >&2; exit 1'

# point_nginx_api_at <API 컨테이너> — nginx 의 API 를 그 컨테이너로 돌린다. 0 = 넘어갔다, 1 = 앞 주소 그대로다,
# 2 = 어느 쪽을 보는지 모른다(둘 다 지우면 안 된다). v1_api 는 임시도 함께 갖는 이름이라, 되돌릴 때도 컨테이너 이름으로 적는다.
point_nginx_api_at() {
  local host="$1"
  local conf="${API_HANDOFF_DEPLOY_DIR}/nginx-live/conf.d/default.conf"
  local previous

  previous="$(nginx_api_host "${conf}")" || return 1
  [[ "${previous}" == "${API_HANDOFF_CONTAINER}" ]] || previous="${API_CONTAINER}"
  write_nginx_api_host "${conf}" "${host}" || return 1
  if ! "${compose[@]}" exec -T nginx nginx -t; then
    write_nginx_api_host "${conf}" "${previous}" || return 2
    return 1
  fi
  if "${compose[@]}" exec -T nginx sh -c "${NGINX_RELOAD_CONFIRMED}"; then
    echo "[${0##*/}] nginx 의 API: ${previous} → ${host}"
    sleep "${API_HANDOFF_SETTLE_SECONDS}"
    return 0
  fi
  # 신호가 늦게 처리될 수 있으므로, 앞 주소로 다시 읽힌 것까지 확인돼야 앞 주소 그대로라고 말할 수 있다.
  write_nginx_api_host "${conf}" "${previous}" || return 2
  "${compose[@]}" exec -T nginx sh -c "${NGINX_RELOAD_CONFIRMED}" || return 2
  return 1
}

remove_api_handoff_container() {
  local leftover

  leftover="$("${WEB_DOCKER[@]}" ps -aq --filter "name=^${API_HANDOFF_CONTAINER}\$")" || return 1
  [[ -n "${leftover}" ]] || return 0
  # 기다리는 상한은 compose 가 컨테이너에 새긴 stop_grace_period 다.
  "${WEB_DOCKER[@]}" stop "${API_HANDOFF_CONTAINER}" >/dev/null || return 1
  "${WEB_DOCKER[@]}" rm "${API_HANDOFF_CONTAINER}" >/dev/null || return 1
  echo "[${0##*/}] 임시 API 컨테이너를 지웠습니다"
}

# 남아 있는 임시 API 를 치운다. nginx 가 정식만 보는 것을 확인한 뒤에만 지워, 없는 주소로 보내는 일이 없게 한다.
retire_api_handoff_leftover() {
  local leftover

  leftover="$("${WEB_DOCKER[@]}" ps -aq --filter "name=^${API_HANDOFF_CONTAINER}\$")" || return 1
  [[ -n "${leftover}" ]] || return 0
  point_nginx_api_at "${API_CONTAINER}" || return 1
  remove_api_handoff_container
}

nginx_points_to_handoff() {
  local conf="${API_HANDOFF_DEPLOY_DIR}/nginx-live/conf.d/default.conf"

  [[ -f "${conf}" && "$(nginx_api_host "${conf}")" == "${API_HANDOFF_CONTAINER}" ]]
}

# 설정이 가리키는 임시가 죽어 있으면 그 이름이 풀리지 않아 모든 reload 가 거절된다. 정식 이름으로 되돌려 둔다.
forget_dead_api_handoff() {
  local health

  nginx_points_to_handoff || return 0
  health="$("${WEB_DOCKER[@]}" inspect --format '{{.State.Health.Status}}' "${API_HANDOFF_CONTAINER}" 2>/dev/null || true)"
  [[ "${health}" != healthy ]] || return 0
  write_nginx_api_host "${API_HANDOFF_DEPLOY_DIR}/nginx-live/conf.d/default.conf" "${API_CONTAINER}"
}

# API 를 끊지 않고 바꿀 수 없는 까닭을 출력한다. 아무것도 출력하지 않으면 할 수 있다.
api_handoff_blocker() {
  local host available nginx_test

  if ! nginx_live_layout "${API_HANDOFF_DEPLOY_DIR}" || ! nginx_sees_live_dir "${API_HANDOFF_DEPLOY_DIR}"; then
    echo 'nginx 가 지금 설정 폴더를 읽고 있지 않습니다'
    return 0
  fi
  # 죽은 웹 컨테이너는 이름이 풀리지 않아 nginx 가 어떤 설정도 다시 읽지 못한다. 웹을 고치는 단계까지 가야 풀린다.
  nginx_test="$("${compose[@]}" exec -T nginx nginx -t 2>&1)" || {
    echo "nginx 가 설정을 다시 읽을 수 없습니다: $(grep -m1 emerg <<<"${nginx_test}" || true)"
    return 0
  }
  host="$(nginx_api_host "${API_HANDOFF_DEPLOY_DIR}/nginx-live/conf.d/default.conf")" || return 1
  if [[ ! "${host}" =~ ^[A-Za-z0-9_.-]+$ ]]; then
    echo 'nginx 설정에서 v1_api 주소 한 줄을 찾지 못했습니다'
    return 0
  fi
  # 임시 API 가 이미 요청을 받고 있으면 새로 띄우지 않으므로 메모리를 묻지 않는다.
  [[ "${host}" != "${API_HANDOFF_CONTAINER}" ]] || return 0
  available="${API_HANDOFF_MEM_AVAILABLE_KIB:-$(awk '$1 == "MemAvailable:" { print $2 }' /proc/meminfo)}"
  if [[ ! "${available}" =~ ^[0-9]+$ ]] || (( available < API_HANDOFF_MIN_AVAILABLE_KIB )); then
    echo "남은 메모리 ${available:-알 수 없음}KiB 가 ${API_HANDOFF_MIN_AVAILABLE_KIB}KiB 보다 적습니다"
  fi
}

# start_api_handoff_container [compose run 인자...] — healthy 가 되지 않으면 지우고 실패한다.
# 임시는 compose 의 ps·up 이 세지 않는 일회용이다. 위젯 푸시는 중복을 메모리로 막고 탈퇴 파기는 뜰 때마다 한 번에 지울 수
# 있는 만큼 지우므로, 둘 다 정식에만 맡긴다.
start_api_handoff_container() {
  if "${compose[@]}" run -d -T --no-deps "$@" --name "${API_HANDOFF_CONTAINER}" \
      -e V1_WIDGET_PUSH_ENABLED=false -e V1_WITHDRAWAL_FINALIZATION_ENABLED=false v1_api >/dev/null &&
    wait_for_service_healthy v1_api "${API_HANDOFF_CONTAINER}"; then
    return 0
  fi
  remove_api_handoff_container || echo "[${0##*/}] WARNING: 임시 API ${API_HANDOFF_CONTAINER} 를 지우지 못했습니다" >&2
  return 1
}

# 새 이미지의 임시 API 로 nginx 를 돌린다. 0 = 임시가 받는다, 1 = 새 이미지가 healthy 가 되지 않았다, 2 = 전환만 못 했다.
move_api_to_handoff() {
  local moved=0

  retire_api_handoff_leftover || return 2
  # 웹 서버는 nginx 를 거치지 않고 v1_api 라는 이름으로 API 를 부른다. 정식을 바꾸는 동안 임시도 그 이름을 가져야 하는데,
  # Docker 는 떠 있는 컨테이너에 이름을 더 붙이지 못한다. 그래서 이름 없이 띄워 healthy 를 확인한 이미지만 이름을 붙여 다시 띄운다.
  start_api_handoff_container || return 1
  remove_api_handoff_container || return 2
  start_api_handoff_container --use-aliases || return 2
  # 일회용은 재시작 정책이 없다. nginx 가 보는 동안 서버가 재부팅돼도 이름이 사라지지 않게 한다.
  if "${WEB_DOCKER[@]}" update --restart unless-stopped "${API_HANDOFF_CONTAINER}" >/dev/null; then
    point_nginx_api_at "${API_HANDOFF_CONTAINER}" || moved=$?
    (( moved != 0 )) || return 0
  fi
  # nginx 가 임시를 볼 수도 있으면 남겨 둔다. 이어지는 nginx 설정 적용이 정식만 보는 것을 확인하고 치운다.
  (( moved == 2 )) || remove_api_handoff_container || return 2
  return 2
}

# nginx 가 임시를 보는 동안 정식 컨테이너를 바꾸고 되돌린다.
replace_api_behind_handoff() {
  "${compose[@]}" up -d "$@" --no-deps v1_api || return 1
  wait_for_service_healthy v1_api || return 1
  retire_api_handoff_leftover ||
    echo "[${0##*/}] WARNING: nginx 를 정식 API 로 되돌리지 못해 임시가 계속 받습니다 — 이어지는 nginx 설정 적용이 되돌립니다" >&2
}

# API 를 바꾼다. 추가 인자(--force-recreate 등)는 compose up 에 그대로 넘긴다. API 는 실시간 소켓 방과 콘솔 점유를 프로세스
# 메모리에 두어 상시 두 개로 돌릴 수 없으므로, 임시와 겹치는 동안에도 nginx 는 한쪽에만 보낸다.
# 임시로 넘기는 것은 끊김을 없애는 최적화일 뿐이라, 못 넘기면 제자리에서 바꿔 배포·복구가 웹까지 가게 한다. 배포를 멈추는 것은
# 새 이미지가 첫 임시나 정식에서 healthy 가 되지 않을 때뿐이고(지금 API 를 지킨다), 복구·롤백에서는 첫 임시가 실패해도 멈추지 않는다.
replace_api_container() {
  local reason moved=0

  if ! forget_dead_api_handoff; then
    echo "[${0##*/}] WARNING: nginx 설정의 죽은 임시 API 를 정식으로 되돌리지 못했습니다" >&2
  fi
  if (( API_HANDOFF == 1 )); then
    reason="$(api_handoff_blocker)" || reason='nginx 상태를 확인하지 못했습니다'
    if [[ -z "${reason}" ]]; then
      if nginx_points_to_handoff; then
        echo "[${0##*/}] nginx 설정이 앞선 교체의 임시 API 를 가리킵니다 — 넘어간 것을 확인하고 정식 컨테이너부터 바꿉니다"
        # 설정만 쓰고 reload 전에 끊긴 배포일 수 있다. 확인되지 않으면 임시는 남긴 채 제자리에서 바꾼다.
        point_nginx_api_at "${API_HANDOFF_CONTAINER}" || moved=2
      else
        move_api_to_handoff || moved=$?
      fi
      if (( moved == 0 )); then
        replace_api_behind_handoff "$@" || return 1
        return 0
      fi
      if (( moved == 1 && API_HANDOFF_RESTORING == 0 )); then
        echo "[${0##*/}] 새 API 가 healthy 가 되지 않아 멈춥니다 — 지금 API 가 계속 요청을 받습니다" >&2
        return 1
      fi
      reason='임시 API 로 넘기지 못했습니다'
    fi
    echo "[${0##*/}] WARNING: 이번 API 교체는 잠깐 끊깁니다 — ${reason}" >&2
  fi
  "${compose[@]}" up -d "$@" --no-deps v1_api || return 1
  # 새 API 가 다른 IP 를 받으면 nginx 는 다음 reload 까지 옛 IP 로 보낸다. 웹 교체 뒤의 reload 까지 기다리지 않는다.
  reload_nginx_upstreams
}

# 웹 컨테이너를 하나씩 올린다. 추가 인자(--force-recreate 등)는 compose up 에 그대로 넘긴다.
roll_web_services() {
  local service
  local started

  for service in "${WEB_ACTIVE[@]}"; do
    started="${SECONDS}"
    "${compose[@]}" up -d "$@" --no-deps "${service}" || return 1
    # 컨테이너를 바꿔야 하면 up -d 는 옛 컨테이너가 종료 신호를 받고 나갈 때까지 기다린 뒤 새 컨테이너를 만든다. 바꿀 것이 없으면 바로 끝난다.
    echo "[${0##*/}] ${service} compose up -d: $(( SECONDS - started ))초"
    wait_for_service_healthy "${service}" || return 1
    reload_nginx_upstreams
  done
}

# 배포 첫 단계: 앱 컨테이너를 뺀 나머지 스택. 개수 1 이면 예전 그대로 `up -d` 한 번이다.
# DB 컨테이너(v1_postgres)는 그것을 정의한 프로젝트(alpha 오버레이)에서만 올린다 — 운영 compose 에는 없다.
up_base_services() {
  local base=(v1_uploads_init)

  resolve_web_services || return 1
  if (( ${#WEB_ACTIVE[@]} == 1 )); then
    "${compose[@]}" up -d || return 1
    remove_web_pair_orphan || return 1
    return 0
  fi
  if grep -qx -- v1_postgres <<<"${WEB_DEFINED_SERVICES}"; then
    base=(v1_postgres "${base[@]}")
  fi
  "${compose[@]}" up -d "${base[@]}" || return 1
}

# api·web·worker 를 다시 만든다. 개수 1 이면 예전 그대로 한 명령이다.
up_app_containers() {
  resolve_web_services || return 1
  if (( ${#WEB_ACTIVE[@]} == 1 )); then
    "${compose[@]}" up -d "$@" --no-deps v1_api v1_web v1_game_operations_worker || return 1
    remove_web_pair_orphan || return 1
    return 0
  fi
  # API 와 워커를 한 명령으로 바꾸면 compose 는 둘 다 멈춘 뒤에야 새 컨테이너를 시작해서, 진행 중 일감을 끝내느라
  # 20초까지 걸리는 워커 정지만큼 API 가 더 끊긴다. 그래서 API 를 먼저 따로 바꾼다.
  replace_api_container "$@" || return 1
  "${compose[@]}" up -d "$@" --no-deps v1_game_operations_worker || return 1
  wait_for_service_healthy v1_api || return 1
  roll_web_services "$@"
}

# 실패한 배포의 복구와 롤백 스크립트가 up_app_containers 대신 쓴다. 임시 API 를 띄우지 못해도 멈추지 않고 되돌린다.
restore_app_containers() {
  local API_HANDOFF_RESTORING=1

  up_app_containers "$@"
}

# prod 의 `up -d`(이미지가 바뀐 서비스를 compose 가 알아서 다시 만든다)를 대신한다.
up_all_services() {
  up_base_services || return 1
  if (( ${#WEB_ACTIVE[@]} > 1 )); then
    up_app_containers
  fi
}

# v1_web 은 각 release-common 이 이미 검사한다 — 둘째 이후 웹 컨테이너가 같은 이미지인지 본다.
assert_extra_web_images() {
  local expected_image="$1"
  local service
  local container
  local running_image

  for service in "${WEB_ACTIVE[@]:1}"; do
    container="$("${compose[@]}" ps -q "${service}")" || return 1
    [[ -n "${container}" ]] || return 1
    running_image="$("${WEB_DOCKER[@]}" inspect --format '{{.Config.Image}}' "${container}")" || return 1
    [[ "${running_image}" == "${expected_image}" ]] || return 1
  done
}
