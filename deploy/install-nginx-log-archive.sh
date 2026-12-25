#!/usr/bin/env bash

set -Eeuo pipefail

# nginx 로그 S3 보관(deploy/nginx-log-archive.sh)과 그 systemd 타이머를 서버에 설치한다. root 로 돈다.
#   sudo bash deploy/install-nginx-log-archive.sh --env prod|alpha --bucket <버킷 이름>
# 이미 있는 파일과 내용이 다르면 <파일>.prev-<UTC 날짜> 로 이름만 바꿔 두고 새 파일을 놓는다. 그 이름도 이미 있으면
# 아무것도 덮어쓰지 않고 멈춘다. 타이머만 켜고 서비스는 돌리지 않는다 — 첫 실행은 docs/ops/nginx-logs.md 를 따른다.

usage() { echo "사용법: sudo bash $0 --env prod|alpha --bucket <버킷 이름>" >&2; }

ENV_NAME=''
BUCKET=''
while (( $# )); do
  case "$1" in
    --env) ENV_NAME="${2:-}"; shift 2 || { usage; exit 2; } ;;
    --bucket) BUCKET="${2:-}"; shift 2 || { usage; exit 2; } ;;
    *) usage; exit 2 ;;
  esac
done
[[ "${ENV_NAME}" == prod || "${ENV_NAME}" == alpha ]] || { usage; exit 2; }
# env 파일 한 줄이 되는 값이라 S3 버킷 이름 규칙 밖의 글자는 받지 않는다.
[[ "${BUCKET}" =~ ^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$ ]] || { echo "버킷 이름이 올바르지 않습니다" >&2; exit 2; }
(( EUID == 0 )) || { echo "root 로 실행하세요(sudo)" >&2; exit 1; }

SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
STAMP="$(date -u +%Y%m%d)"
WORK="$(mktemp -d)"
trap 'rm -rf "${WORK}"' EXIT

# 같은 날짜의 .prev 가 이미 있으면 그 파일이 진짜 이전 판이므로 덮지 않는다.
check_dest() {
  local src="$1" dest="$2"
  if [[ -e "${dest}" ]] && ! cmp -s "${src}" "${dest}" && [[ -e "${dest}.prev-${STAMP}" ]]; then
    echo "${dest}.prev-${STAMP} 이 이미 있어 멈춥니다 — 손으로 확인하세요" >&2
    exit 1
  fi
}

install_file() {
  local mode="$1" src="$2" dest="$3"
  if [[ -e "${dest}" ]] && ! cmp -s "${src}" "${dest}"; then
    mv "${dest}" "${dest}.prev-${STAMP}"
    echo "기존 파일 보관: ${dest}.prev-${STAMP}"
  fi
  install -m "${mode}" "${src}" "${dest}"
  echo "설치: ${dest}"
}

printf 'NGINX_LOG_BUCKET=%s\nNGINX_LOG_ENV=%s\n' "${BUCKET}" "${ENV_NAME}" > "${WORK}/nginx-log-archive.env"

FILES=(
  "0600 ${WORK}/nginx-log-archive.env /etc/teameet/nginx-log-archive.env"
  "0750 ${SRC_DIR}/nginx-log-archive.sh /usr/local/bin/teameet-nginx-log-archive.sh"
  "0644 ${SRC_DIR}/systemd/teameet-nginx-log-archive.service /etc/systemd/system/teameet-nginx-log-archive.service"
  "0644 ${SRC_DIR}/systemd/teameet-nginx-log-archive.timer /etc/systemd/system/teameet-nginx-log-archive.timer"
)
for entry in "${FILES[@]}"; do
  read -r _ src dest <<< "${entry}"
  check_dest "${src}" "${dest}"
done
install -d -m 0755 /etc/teameet
for entry in "${FILES[@]}"; do
  read -r mode src dest <<< "${entry}"
  install_file "${mode}" "${src}" "${dest}"
done

systemctl daemon-reload
systemctl enable --now teameet-nginx-log-archive.timer
systemctl list-timers --no-pager teameet-nginx-log-archive.timer
