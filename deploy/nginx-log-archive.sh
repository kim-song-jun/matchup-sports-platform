#!/usr/bin/env bash

set -Eeuo pipefail

# nginx 로그를 KST 하루 단위로 잘라 gzip 해 S3 에 올린다. systemd 타이머
# (deploy/systemd/teameet-nginx-log-archive.timer)가 매일 00:15 KST 쯤 어제까지를 올린다(docs/ops/nginx-logs.md).
#
# nginx 는 표준출력(접속)·표준오류(오류)에 쓰고 그 파일은 도커(json-file)가 쥐고 있다. 그래서 nginx -s reopen·
# logrotate 는 쓸 데가 없고, 도커 로그 파일을 직접 자르면 도커가 모르는 사이에 줄이 사라진다. 이 스크립트는
# `docker logs --timestamps --since/--until` 로 읽기만 하고, 파일 크기는 compose 의 logging 옵션이 묶는다.
#
# 이미 S3 에 있는 날짜는 다시 자르지 않는다. 자른 파일은 spool 에 두었다가 S3 가 돌려준 크기·SHA-256 이 서버
# 파일과 같을 때만 지운다 — 올리기·확인이 실패한 파일은 남아 다음 실행이 다시 올린다.
# 한 번에 하나만 돈다(acquire_lock). 손으로 돌릴 때는 `systemctl start teameet-nginx-log-archive.service` 로 돌린다.

NGINX_LOG_CONTAINER="${NGINX_LOG_CONTAINER:-teameet_nginx}"
NGINX_LOG_SPOOL_DIR="${NGINX_LOG_SPOOL_DIR:-/var/lib/teameet-nginx-logs/spool}"
NGINX_LOG_LOCK="${NGINX_LOG_LOCK:-/run/teameet-nginx-log-archive.lock}"
# The ops collector (infra/monitoring/collect.mjs) reads this exact path; its alarm fires when the value has
# not changed for 26 hours.
NGINX_LOG_SUCCESS_FILE="${NGINX_LOG_SUCCESS_FILE:-/var/lib/teameet-nginx-logs/last-success}"
# 이 기간 안에서 S3 에 없는 날을 채운다. 도커 로그(max-size × max-file)에 남은 날까지만 실제로 채울 수 있다.
NGINX_LOG_LOOKBACK_DAYS="${NGINX_LOG_LOOKBACK_DAYS:-14}"
AWS_REGION="${AWS_REGION:-ap-northeast-2}"
read -r -a NGINX_LOG_DOCKER <<< "${NGINX_LOG_DOCKER_CMD:-docker}"

KST_OFFSET=32400
TS_RE='^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}'

archive_log() { echo "[nginx-log-archive] $*" >&2; }

# epoch → UTC 문자열. 서버·CI 는 GNU date, 맥에서 시험을 돌리면 BSD date 다.
utc_fmt() { date -u -d "@$1" "+$2" 2>/dev/null || date -u -r "$1" "+$2"; }

day_key() {
  local day="$1" stream="$2"
  printf 'logs/nginx/%s/%s/%s/%s/nginx-%s-%s-%s.log.gz' \
    "${NGINX_LOG_ENV}" "${day:0:4}" "${day:4:2}" "${day:6:2}" "${NGINX_LOG_ENV}" "${day}" "${stream}"
}

# S3 호출은 이 세 함수뿐이다. 목록·확인 권한은 logs/nginx/<env>/ 아래로만 열려 있다.
s3_list_keys() {
  aws s3api list-objects-v2 --region "${AWS_REGION}" --bucket "${NGINX_LOG_BUCKET}" --prefix "$1" \
    --query 'Contents[].Key' --output text \
    | awk '{ for (i = 1; i <= NF; i++) if ($i != "None") print $i }'
}

# S3 가 본문의 SHA-256 을 다시 계산해 다르면 거부한다.
s3_put() {
  aws s3api put-object --region "${AWS_REGION}" --bucket "${NGINX_LOG_BUCKET}" --key "$2" --body "$1" \
    --content-type application/gzip --checksum-sha256 "$3" --output text --query ETag > /dev/null
}

# "크기<TAB>SHA-256(base64)" 를 낸다.
s3_head() {
  aws s3api head-object --region "${AWS_REGION}" --bucket "${NGINX_LOG_BUCKET}" --key "$1" \
    --checksum-mode ENABLED --query '[ContentLength, ChecksumSHA256]' --output text
}

file_sha256_b64() { openssl dgst -sha256 -binary "$1" | base64; }

# 표준입력("<도커 시각> <줄>")을 날짜 창마다 <dir>/nginx-<env>-<날짜>-<stream>.log.gz 로 나눠 쓴다.
# 창은 "날짜 시작 끝" 세 개씩(UTC 초 단위 YYYY-MM-DDTHH:MM:SS, 끝은 빠진다). 순서가 뒤섞인 줄도 제 창으로 간다.
# 표준출력에 날짜마다 "날짜 줄수", 시각을 못 읽은 줄이 있으면 "unparsed 줄수" 를 낸다.
split_by_day() {
  awk -v dir="$1" -v stream="$2" -v env="${NGINX_LOG_ENV}" -v windows="$3" '
    BEGIN {
      n = split(windows, w, " ")
      for (i = 1; i + 2 <= n; i += 3) { k++; day[k] = w[i]; from[k] = w[i + 1]; to[k] = w[i + 2]; cnt[k] = 0 }
    }
    {
      t = substr($0, 1, 19)
      if (t !~ /^[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9]$/) { bad++; next }
      if (!(hit && t >= from[hit] && t < to[hit])) {
        hit = 0
        for (i = 1; i <= k; i++) if (t >= from[i] && t < to[i]) { hit = i; break }
        if (!hit) next
      }
      if (!(hit in cmd)) cmd[hit] = "gzip -n > \"" dir "/nginx-" env "-" day[hit] "-" stream ".log.gz\""
      print | cmd[hit]
      cnt[hit]++
    }
    END {
      for (i in cmd) close(cmd[i])
      for (i = 1; i <= k; i++) print day[i], cnt[i]
      if (bad) print "unparsed", bad
    }
  '
}

count_of() { awk -v d="$2" '$1 == d { print $2; found = 1 } END { if (!found) print 0 }' "$1"; }

# 날짜 창들을 도커 로그 한 번 읽기로 잘라 spool 로 옮긴다. 인자는 "날짜 시작 끝" 문자열들(오래된 순).
export_days() {
  local oldest oldest19 work windows since until entry day from to n_access n_error stream n f failed=0
  local -a rcs

  (( $# )) || return 0
  if ! "${NGINX_LOG_DOCKER[@]}" inspect -f '{{.Id}}' "${NGINX_LOG_CONTAINER}" < /dev/null > /dev/null; then
    archive_log "${NGINX_LOG_CONTAINER} 컨테이너가 없습니다 — 자르지 않습니다"
    return 1
  fi
  # 가장 오래 남은 줄의 시각. head 가 첫 줄에서 파이프를 닫으면 docker 는 SIGPIPE 로 끝나므로 그 종료 코드는 보지 않고,
  # 대신 받은 값이 시각인지 확인한다.
  oldest="$({ "${NGINX_LOG_DOCKER[@]}" logs --timestamps "${NGINX_LOG_CONTAINER}" < /dev/null 2>&1 || true; } \
    | head -n 1 | cut -d ' ' -f 1)"
  if [[ ! "${oldest}" =~ ${TS_RE} ]]; then
    archive_log "도커 로그의 첫 줄에서 시각을 읽지 못했습니다(로그가 비었거나 읽기 실패) — 자르지 않습니다"
    return 1
  fi
  oldest19="${oldest:0:19}"

  windows="$*"
  read -r _ since _ <<< "$1"
  read -r _ _ until <<< "${!#}"
  work="$(mktemp -d "${NGINX_LOG_SPOOL_DIR}/.work-XXXXXX")"
  "${NGINX_LOG_DOCKER[@]}" logs --timestamps --since "${since}Z" --until "${until}Z" "${NGINX_LOG_CONTAINER}" \
    < /dev/null 2> "${work}/stderr.raw" | split_by_day "${work}" access "${windows}" > "${work}/access.counts" \
    && rcs=(0 0) || rcs=("${PIPESTATUS[@]}")
  if (( rcs[0] != 0 || rcs[1] != 0 )); then
    archive_log "docker logs 읽기 실패(종료 코드 ${rcs[*]}) — 자르지 않습니다"
    rm -rf "${work}"
    return 1
  fi
  if ! split_by_day "${work}" error "${windows}" < "${work}/stderr.raw" > "${work}/error.counts"; then
    archive_log "오류 로그 나누기 실패 — 자르지 않습니다"
    rm -rf "${work}"
    return 1
  fi
  rm -f "${work}/stderr.raw"
  for stream in access error; do
    n="$(count_of "${work}/${stream}.counts" unparsed)"
    [[ "${n}" == 0 ]] || archive_log "${stream}: 시각을 읽지 못한 줄 ${n}개는 넣지 않았습니다"
  done

  for entry in "$@"; do
    read -r day from to <<< "${entry}"
    n_access="$(count_of "${work}/access.counts" "${day}")"
    n_error="$(count_of "${work}/error.counts" "${day}")"
    if (( n_access == 0 )); then
      if [[ ! "${to}" > "${oldest19}" ]]; then
        archive_log "${day}: 도커 로그에 남아 있지 않습니다(가장 오래된 줄 ${oldest}) — S3 에도 없으면 그날 로그는 없습니다"
      else
        archive_log "${day}: 접속 로그가 0줄입니다 — 그날 것은 올리지 않습니다"
        failed=1
      fi
      rm -f "${work}/nginx-${NGINX_LOG_ENV}-${day}-"*.log.gz
      continue
    fi
    [[ ! "${oldest19}" > "${from}" ]] || archive_log "${day}: ${oldest} 부터만 남아 있어 그 앞은 빠집니다"
    for stream in access error; do
      f="${work}/nginx-${NGINX_LOG_ENV}-${day}-${stream}.log.gz"
      n="$(count_of "${work}/${stream}.counts" "${day}")"
      (( n > 0 )) || continue
      if ! gzip -t "${f}" || [[ "$(gzip -dc "${f}" | wc -l | tr -d ' ')" != "${n}" ]]; then
        archive_log "${day} ${stream}: 압축본이 깨졌거나 줄 수가 다릅니다 — 그날 것은 올리지 않습니다"
        rm -f "${work}/nginx-${NGINX_LOG_ENV}-${day}-"*.log.gz
        failed=1
        continue 2
      fi
    done
    for stream in access error; do
      f="${work}/nginx-${NGINX_LOG_ENV}-${day}-${stream}.log.gz"
      [[ -e "${f}" ]] || continue
      if [[ -e "${NGINX_LOG_SPOOL_DIR}/${f##*/}" ]]; then
        archive_log "${f##*/} 이 이미 spool 에 있어 덮어쓰지 않습니다"
        failed=1
        continue
      fi
      mv "${f}" "${NGINX_LOG_SPOOL_DIR}/"
    done
    archive_log "${day}: 잘랐습니다(접속 ${n_access}줄, 오류 ${n_error}줄)"
  done
  rm -rf "${work}"
  return "${failed}"
}

# spool 의 파일을 올린다. S3 에 같은 이름이 있으면 같은 내용일 때만 서버 파일을 지우고, 다르면 덮어쓰지 않는다.
upload_spool() {
  local existing="$1" f name rest day stream key size sum remote rsize rsum failed=0

  for f in "${NGINX_LOG_SPOOL_DIR}/nginx-${NGINX_LOG_ENV}-"*.log.gz; do
    [[ -e "${f}" ]] || continue
    name="${f##*/}"
    rest="${name#nginx-"${NGINX_LOG_ENV}"-}"
    day="${rest:0:8}"
    stream="${rest:9}"
    stream="${stream%.log.gz}"
    if [[ ! "${day}" =~ ^[0-9]{8}$ || "${rest:8:1}" != - || ! "${stream}" =~ ^(access|error)$ ]]; then
      archive_log "${name}: 알 수 없는 이름이라 올리지 않습니다"
      failed=1
      continue
    fi
    key="$(day_key "${day}" "${stream}")"
    size="$(wc -c < "${f}" | tr -d ' ')"
    sum="$(file_sha256_b64 "${f}")"

    if ! grep -qxF -- "${key}" <<< "${existing}"; then
      if ! s3_put "${f}" "${key}" "${sum}"; then
        archive_log "${name}: 올리기 실패 — 서버에 두고 다음 실행에서 다시 올립니다"
        failed=1
        continue
      fi
    fi
    if ! remote="$(s3_head "${key}")"; then
      archive_log "${name}: S3 에서 확인하지 못했습니다 — 서버에 둡니다"
      failed=1
      continue
    fi
    read -r rsize rsum <<< "${remote}"
    if [[ "${rsize}" != "${size}" || "${rsum}" != "${sum}" ]]; then
      archive_log "${name}: S3 의 크기·체크섬(${rsize} ${rsum})이 서버 파일(${size} ${sum})과 다릅니다 — 덮어쓰지도 지우지도 않습니다"
      failed=1
      continue
    fi
    rm -f "${f}"
    archive_log "${name}: 올렸습니다 → ${key} (${size} bytes, SHA-256 확인)"
  done
  return "${failed}"
}

# 두 실행이 겹치면 서로의 작업 폴더를 지운다. 심볼릭 링크는 내용(PID)과 함께 원자적으로 생기므로 잠금으로 쓴다.
# 잡은 프로세스가 이미 없으면 이어받는다. 잠금은 /run 에 있어 재부팅하면 사라진다.
acquire_lock() {
  local pid

  if ! ln -s "$$" "${NGINX_LOG_LOCK}" 2> /dev/null; then
    pid="$(readlink "${NGINX_LOG_LOCK}" || true)"
    if [[ "${pid}" =~ ^[0-9]+$ ]] && kill -0 "${pid}" 2> /dev/null; then
      archive_log "다른 실행(PID ${pid})이 돌고 있어 멈춥니다"
      return 1
    fi
    archive_log "끝나지 않은 이전 실행(PID ${pid:-?})의 잠금을 이어받습니다"
    rm -f "${NGINX_LOG_LOCK}"
    if ! ln -s "$$" "${NGINX_LOG_LOCK}" 2> /dev/null; then
      archive_log "잠금을 잡지 못했습니다"
      return 1
    fi
  fi
  # shellcheck disable=SC2064 # 지금 정해진 경로를 지운다.
  trap "rm -f '${NGINX_LOG_LOCK}'" EXIT
}

archive_main() {
  local existing now today_start start day i rc=0
  local -a todo=()

  : "${NGINX_LOG_BUCKET:?NGINX_LOG_BUCKET 이 없습니다 — /etc/teameet/nginx-log-archive.env 에 넣으세요}"
  case "${NGINX_LOG_ENV:-}" in
    prod | alpha) ;;
    *) archive_log "NGINX_LOG_ENV 는 prod 또는 alpha 여야 합니다"; return 1 ;;
  esac
  if [[ ! "${NGINX_LOG_LOOKBACK_DAYS}" =~ ^[1-9][0-9]*$ ]]; then
    archive_log "NGINX_LOG_LOOKBACK_DAYS 는 1 이상의 정수여야 합니다"
    return 1
  fi
  # 아래에서 이 폴더 안을 지우므로 절대 경로의 하위 폴더만 받는다.
  if [[ "${NGINX_LOG_SPOOL_DIR}" != /?*/?* || "${NGINX_LOG_SPOOL_DIR}" == *..* ]]; then
    archive_log "NGINX_LOG_SPOOL_DIR 은 / 아래 두 단계 이상인 절대 경로여야 합니다: ${NGINX_LOG_SPOOL_DIR}"
    return 1
  fi
  if [[ "${NGINX_LOG_SUCCESS_FILE}" != /?*/?* ]]; then
    archive_log "NGINX_LOG_SUCCESS_FILE 은 절대 경로여야 합니다: ${NGINX_LOG_SUCCESS_FILE}"
    return 1
  fi
  umask 077
  mkdir -p "${NGINX_LOG_SPOOL_DIR}"
  acquire_lock || return 1
  rm -rf "${NGINX_LOG_SPOOL_DIR}"/.work-*

  if ! existing="$(s3_list_keys "logs/nginx/${NGINX_LOG_ENV}/")"; then
    archive_log "S3 목록을 읽지 못했습니다 — 자르지도 올리지도 않습니다"
    return 1
  fi

  now="${NGINX_LOG_NOW:-$(date +%s)}"
  today_start=$(( now - (now + KST_OFFSET) % 86400 ))
  for (( i = NGINX_LOG_LOOKBACK_DAYS; i >= 1; i-- )); do
    start=$(( today_start - i * 86400 ))
    day="$(utc_fmt $(( start + KST_OFFSET )) %Y%m%d)"
    if grep -qxF -- "$(day_key "${day}" access)" <<< "${existing}" \
      || compgen -G "${NGINX_LOG_SPOOL_DIR}/nginx-${NGINX_LOG_ENV}-${day}-*.log.gz" > /dev/null; then
      continue
    fi
    todo+=("${day} $(utc_fmt "${start}" %Y-%m-%dT%H:%M:%S) $(utc_fmt $(( start + 86400 )) %Y-%m-%dT%H:%M:%S)")
  done

  # 자르기가 실패해도 이미 잘라 둔 파일은 올린다.
  export_days ${todo[@]+"${todo[@]}"} || rc=1
  upload_spool "${existing}" || rc=1
  if (( rc != 0 )); then
    archive_log "실패한 것이 있습니다 — 위 줄을 보세요. 서버에 남은 파일은 다음 실행이 다시 올립니다"
    return "${rc}"
  fi
  if ! { printf '%s\n' "${now}" > "${NGINX_LOG_SUCCESS_FILE}.tmp" && mv -f "${NGINX_LOG_SUCCESS_FILE}.tmp" "${NGINX_LOG_SUCCESS_FILE}"; }; then
    archive_log "성공 기록(${NGINX_LOG_SUCCESS_FILE})을 쓰지 못했습니다 — 보관 경보가 이 실행을 성공으로 보지 못합니다"
    return 1
  fi
  return 0
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  archive_main "$@"
fi
