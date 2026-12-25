#!/usr/bin/env bash
# deploy/nginx-log-archive.sh 의 계약: 도커 로그를 KST 하루 단위로 잘라 날짜별 gzip 으로 S3 에 올리고, S3 가 돌려준
# 크기·SHA-256 이 같을 때만 서버 파일을 지운다. 올리기·확인 실패·빈 원본은 아무것도 지우지 않고 비-0 으로 끝나며,
# 남은 파일과 밀린 날은 다음 실행이 채운다. docker·aws 를 가짜 실행 파일로 바꿔 끼운다 — 가짜 S3 는 폴더 하나다.
set -Eeuo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SCRIPT="${ROOT_DIR}/deploy/nginx-log-archive.sh"
WORK="$(mktemp -d)"
trap 'rm -rf "${WORK}"' EXIT
failures=0
pass() { printf '  ok    %s\n' "$1"; }
fail() { printf '  FAIL  %s\n' "$1"; failures=$((failures + 1)); }

# 2026-11-29T14:00:00Z = 11-29 23:00 KST → 어제는 11-28 KST = [11-27T15:00Z, 11-28T15:00Z).
NOW_1129=1795960800
NOW_1130=$(( NOW_1129 + 86400 ))

mkdir -p "${WORK}/bin"
# 가짜 docker: logs 는 FAKE_DIR 의 stdout.log·stderr.log 를 --since 이상·--until 이하(초 단위)만 낸다.
# 기간을 준 읽기만 docker-logs.argv 에 남긴다(가장 오래된 줄을 보는 읽기는 기간이 없다).
cat > "${WORK}/bin/docker" <<'EOF'
#!/usr/bin/env bash
case "$1" in
  inspect) [[ "${FAKE_NO_CONTAINER:-false}" != true ]] || exit 1; echo fake-id ;;
  logs)
    shift
    since='0000-00-00T00:00:00' until='9999-99-99T99:99:99'
    while (( $# )); do
      case "$1" in
        --since) since="${2:0:19}"; shift 2 ;;
        --until) until="${2:0:19}"; shift 2 ;;
        --timestamps) shift ;;
        *) container="$1"; shift ;;
      esac
    done
    [[ "${container:-}" == teameet_nginx ]] || exit 3
    [[ "${since}" == 0000-00-00T00:00:00 ]] || printf '%s %s\n' "${since}" "${until}" >> "${FAKE_DIR}/docker-logs.argv"
    [[ "${FAKE_LOGS_FAIL:-false}" != true ]] || { echo 'Error response from daemon: boom' >&2; exit 1; }
    pick() { awk -v s="${since}" -v u="${until}" '{ t = substr($0, 1, 19) } t >= s && t <= u' "$1"; }
    pick "${FAKE_DIR}/stdout.log"
    pick "${FAKE_DIR}/stderr.log" >&2 ;;
  *) exit 98 ;;
esac
EOF
# 가짜 aws: FAKE_DIR/s3/<key> 가 객체다. put-object 는 S3 처럼 --checksum-sha256 이 본문과 다르면 거부한다.
cat > "${WORK}/bin/aws" <<'EOF'
#!/usr/bin/env bash
sha() { openssl dgst -sha256 -binary "$1" | base64; }
op="$1 $2"
shift 2
key='' body='' prefix='' checksum=''
while (( $# )); do
  case "$1" in
    --key) key="$2"; shift 2 ;;
    --body) body="$2"; shift 2 ;;
    --prefix) prefix="$2"; shift 2 ;;
    --checksum-sha256) checksum="$2"; shift 2 ;;
    *) shift ;;
  esac
done
store="${FAKE_DIR}/s3"
case "${op}" in
  's3api list-objects-v2')
    [[ "${FAKE_LIST_FAILS:-false}" != true ]] || exit 255
    keys="$(cd "${store}" && find . -type f | sed 's#^\./##' | grep -F -- "${prefix}" | sort | tr '\n' '\t')"
    [[ -n "${keys}" ]] && printf '%s\n' "${keys%$'\t'}" || echo None ;;
  's3api put-object')
    [[ "${FAKE_PUT_FAILS:-false}" != true ]] || exit 1
    [[ -n "${checksum}" && "${checksum}" == "$(sha "${body}")" ]] || exit 2
    mkdir -p "$(dirname "${store}/${key}")"
    cp "${body}" "${store}/${key}"
    printf '%s\n' "${key}" >> "${FAKE_DIR}/puts"
    echo '"etag"' ;;
  's3api head-object')
    [[ -f "${store}/${key}" ]] || exit 254
    size="$(wc -c < "${store}/${key}" | tr -d ' ')"
    [[ "${FAKE_HEAD_WRONG_SIZE:-false}" != true ]] || size=$(( size + 1 ))
    printf '%s\t%s\n' "${size}" "$(sha "${store}/${key}")" ;;
  *) exit 97 ;;
esac
EOF
chmod +x "${WORK}/bin/docker" "${WORK}/bin/aws"

# 줄은 "<도커 시각> <내용>". 경계: 15:00:00Z 정각은 다음 날(KST 00:00)이다.
ACCESS_LINES='2026-11-25T20:00:00.000000001Z GET /a1
2026-11-26T14:59:59.999999999Z GET /a2
2026-11-26T15:00:00.000000000Z GET /a3
2026-11-27T10:00:00.5Z GET /a4
2026-11-27T15:00:00.25Z GET /a5
2026-11-28T14:59:59.9Z GET /a6
2026-11-28T15:00:00.1Z GET /a7
2026-11-29T10:00:00Z GET /a8'
ERROR_LINES='2026-11-27T16:00:00Z [error] e1'

K='logs/nginx/prod'
K1126="${K}/2026/11/26/nginx-prod-20261126-access.log.gz"
K1127="${K}/2026/11/27/nginx-prod-20261127-access.log.gz"
K1128="${K}/2026/11/28/nginx-prod-20261128-access.log.gz"
K1128E="${K}/2026/11/28/nginx-prod-20261128-error.log.gz"
K1129="${K}/2026/11/29/nginx-prod-20261129-access.log.gz"

# new_case <이름> — 빈 S3·spool 과 기본 로그를 만든다.
new_case() {
  CASE_DIR="${WORK}/$1"
  mkdir -p "${CASE_DIR}/s3" "${CASE_DIR}/tmp"
  printf '%s\n' "${ACCESS_LINES}" > "${CASE_DIR}/stdout.log"
  printf '%s\n' "${ERROR_LINES}" > "${CASE_DIR}/stderr.log"
  : > "${CASE_DIR}/puts"
  : > "${CASE_DIR}/docker-logs.argv"
}
# run_case [VAR=값 …] — 지금 CASE_DIR 에서 한 번 돌리고 종료 코드를 CASE_RC 에 남긴다.
run_case() {
  env PATH="${WORK}/bin:${PATH}" TMPDIR="${CASE_DIR}/tmp" FAKE_DIR="${CASE_DIR}" \
    NGINX_LOG_BUCKET=test-bucket NGINX_LOG_ENV=prod NGINX_LOG_SPOOL_DIR="${CASE_DIR}/spool" NGINX_LOG_LOCK="${CASE_DIR}/lock" \
    NGINX_LOG_SUCCESS_FILE="${CASE_DIR}/last-success" \
    NGINX_LOG_LOOKBACK_DAYS=3 NGINX_LOG_NOW="${NOW_1129}" "$@" \
    bash "${SCRIPT}" > "${CASE_DIR}/out" 2>&1 && CASE_RC=0 || CASE_RC=$?
}
s3_text() { gzip -dc "${CASE_DIR}/s3/$1" 2>/dev/null | cut -d ' ' -f 3 | tr '\n' ' '; }
s3_keys() { (cd "${CASE_DIR}/s3" && find . -type f | sed 's#^\./##' | sort | tr '\n' ' '); }
# The collector reads this file; it may change only on a run where nothing failed.
success_stamp() { cat "${CASE_DIR}/last-success" 2>/dev/null || echo none; }
spool_files() { (cd "${CASE_DIR}/spool" 2>/dev/null && find . -maxdepth 1 -name '*.gz' | sed 's#^\./##' | sort | tr '\n' ' '); }
check() {
  local label="$1" got="$2" want="$3"
  if [[ "${got}" == "${want}" ]]; then
    pass "${label}"
  else
    fail "${label} — 기대 [${want}] 실제 [${got}]"
    sed 's/^/        /' "${CASE_DIR}/out"
  fi
}

echo '[nginx-log-archive] 정상 — 사흘치를 날짜별로 올리고 서버 파일을 지운다'
new_case ok
run_case
check '종료 코드 0' "${CASE_RC}" 0
check 'S3 객체 4개(오류 로그는 줄이 있는 날만)' "$(s3_keys)" "${K1126} ${K1127} ${K1128} ${K1128E} "
check '11-26: 남은 첫 줄부터 KST 자정 직전까지' "$(s3_text "${K1126}")" '/a1 /a2 '
check '11-27: 15:00:00Z 정각 줄은 이날 첫 줄' "$(s3_text "${K1127}")" '/a3 /a4 '
check '11-28: 오늘(11-29 KST) 줄은 넣지 않음' "$(s3_text "${K1128}")" '/a5 /a6 '
check '11-28 오류 로그' "$(s3_text "${K1128E}")" 'e1 '
check 'spool 비움' "$(spool_files)" ''
check 'docker logs 한 번, 첫날 시작~어제 끝' "$(cat "${CASE_DIR}/docker-logs.argv")" '2026-11-25T15:00:00 2026-11-28T15:00:00'
check '성공 기록 = 이번 실행 시각' "$(success_stamp)" "${NOW_1129}"

echo '[nginx-log-archive] 이미 S3 에 있는 날은 다시 자르지 않는다'
new_case existing
mkdir -p "$(dirname "${CASE_DIR}/s3/${K1126}")"
printf 'old\n' | gzip -n > "${CASE_DIR}/s3/${K1126}"
before="$(openssl dgst -sha256 "${CASE_DIR}/s3/${K1126}" | awk '{print $NF}')"
run_case
check '종료 코드 0' "${CASE_RC}" 0
check '있던 객체는 그대로' "$(openssl dgst -sha256 "${CASE_DIR}/s3/${K1126}" | awk '{print $NF}')" "${before}"
check '없는 날만 올림' "$(sort "${CASE_DIR}/puts" | tr '\n' ' ')" "${K1127} ${K1128} ${K1128E} "
check 'docker logs 는 남은 첫날부터' "$(cat "${CASE_DIR}/docker-logs.argv")" '2026-11-26T15:00:00 2026-11-28T15:00:00'

echo '[nginx-log-archive] 올리기 실패 → 서버에 남김 → 다음 날 밀린 파일까지 올림'
new_case retry
echo 1795874400 > "${CASE_DIR}/last-success"
run_case FAKE_PUT_FAILS=true
check '실패는 비-0' "$([[ "${CASE_RC}" -ne 0 ]] && echo nonzero)" nonzero
check '올리기 실패는 전날 성공 기록을 그대로 둔다' "$(success_stamp)" 1795874400
check 'S3 에는 아무것도 없음' "$(s3_keys)" ''
check '잘라 둔 4개는 spool 에 남음' "$(spool_files)" \
  'nginx-prod-20261126-access.log.gz nginx-prod-20261127-access.log.gz nginx-prod-20261128-access.log.gz nginx-prod-20261128-error.log.gz '
: > "${CASE_DIR}/docker-logs.argv"
run_case NGINX_LOG_NOW="${NOW_1130}"
check '다음 날 실행 종료 코드 0' "${CASE_RC}" 0
check '밀린 4개 + 새 날 1개 올림' "$(s3_keys)" "${K1126} ${K1127} ${K1128} ${K1128E} ${K1129} "
check '밀린 날을 다시 자르지 않음(docker 는 11-29 만 읽음)' "$(cat "${CASE_DIR}/docker-logs.argv")" '2026-11-28T15:00:00 2026-11-29T15:00:00'
check '11-29 내용' "$(s3_text "${K1129}")" '/a7 /a8 '
check 'spool 비움' "$(spool_files)" ''
check '밀린 파일까지 올린 실행이 성공 기록을 남긴다' "$(success_stamp)" "${NOW_1130}"

echo '[nginx-log-archive] S3 의 크기가 다르면 지우지 않고, 맞게 보이면 다음 실행이 지운다'
new_case verify
run_case FAKE_HEAD_WRONG_SIZE=true
check '불일치는 비-0' "$([[ "${CASE_RC}" -ne 0 ]] && echo nonzero)" nonzero
check '서버 파일 4개 그대로' "$(spool_files | wc -w | tr -d ' ')" 4
check 'SHA·크기 불일치는 성공 기록을 남기지 않는다' "$(success_stamp)" none
run_case
check '다시 실행 종료 코드 0' "${CASE_RC}" 0
check '같은 내용 확인 뒤 서버 파일 지움(다시 올리지 않음)' "$(spool_files)|$(wc -l < "${CASE_DIR}/puts" | tr -d ' ')" '|4'

echo '[nginx-log-archive] S3 에 다른 내용이 있으면 덮어쓰지 않는다'
new_case conflict
run_case FAKE_PUT_FAILS=true
mkdir -p "$(dirname "${CASE_DIR}/s3/${K1128}")"
printf 'other\n' | gzip -n > "${CASE_DIR}/s3/${K1128}"
run_case
check '충돌은 비-0' "$([[ "${CASE_RC}" -ne 0 ]] && echo nonzero)" nonzero
check 'S3 의 다른 내용 그대로' "$(gzip -dc "${CASE_DIR}/s3/${K1128}")" other
check '그 파일은 서버에 남음' "$(spool_files)" 'nginx-prod-20261128-access.log.gz '
check '충돌은 성공 기록을 남기지 않는다' "$(success_stamp)" none

echo '[nginx-log-archive] 빈 원본 — 남아 있어야 할 날이 0줄이면 그날은 올리지 않는다'
new_case empty-day
grep -v -e '/a3' -e '/a4' "${CASE_DIR}/stdout.log" > "${CASE_DIR}/stdout.tmp" && mv "${CASE_DIR}/stdout.tmp" "${CASE_DIR}/stdout.log"
run_case
check '빈 날은 비-0' "$([[ "${CASE_RC}" -ne 0 ]] && echo nonzero)" nonzero
check '빈 날만 빠지고 나머지는 올림' "$(s3_keys)" "${K1126} ${K1128} ${K1128E} "
check 'spool 에 빈 날 파일 없음' "$(spool_files)" ''
check '빈 날은 성공 기록을 남기지 않는다' "$(success_stamp)" none

echo '[nginx-log-archive] 도커 로그가 시작되기 전 날은 원본 없음으로 넘긴다'
new_case no-source
grep -v -e '/a1' -e '/a2' -e '/a3' -e '/a4' "${CASE_DIR}/stdout.log" > "${CASE_DIR}/stdout.tmp" && mv "${CASE_DIR}/stdout.tmp" "${CASE_DIR}/stdout.log"
run_case
check '종료 코드 0' "${CASE_RC}" 0
check '로그가 남은 날만 올림' "$(s3_keys)" "${K1128} ${K1128E} "
check '원본 없는 날은 실패가 아니라 성공 기록을 남긴다' "$(success_stamp)" "${NOW_1129}"

echo '[nginx-log-archive] 읽기 실패는 아무것도 만들지 않는다'
new_case docker-fails
run_case FAKE_LOGS_FAIL=true
check 'docker logs 실패는 비-0, S3·spool·성공 기록 비어 있음' "$([[ "${CASE_RC}" -ne 0 ]] && echo nonzero)|$(s3_keys)|$(spool_files)|$(success_stamp)" 'nonzero|||none'
new_case no-container
run_case FAKE_NO_CONTAINER=true
check '컨테이너 없음은 비-0, S3·spool·성공 기록 비어 있음' "$([[ "${CASE_RC}" -ne 0 ]] && echo nonzero)|$(s3_keys)|$(spool_files)|$(success_stamp)" 'nonzero|||none'
new_case list-fails
run_case FAKE_LIST_FAILS=true
check 'S3 목록 실패(권한 오류 포함)는 비-0, 도커 로그를 읽지 않고 성공 기록 없음' "$([[ "${CASE_RC}" -ne 0 ]] && echo nonzero)|$(cat "${CASE_DIR}/docker-logs.argv")|$(spool_files)|$(success_stamp)" 'nonzero|||none'
new_case no-env
run_case NGINX_LOG_ENV=staging
check '환경 이름이 틀리면 비-0' "$([[ "${CASE_RC}" -ne 0 ]] && echo nonzero)|$(s3_keys)" 'nonzero|'
new_case root-spool
run_case NGINX_LOG_SPOOL_DIR=/
check 'spool 이 / 이면 비-0, 도커 로그를 읽지 않음' "$([[ "${CASE_RC}" -ne 0 ]] && echo nonzero)|$(cat "${CASE_DIR}/docker-logs.argv")" 'nonzero|'
new_case stamp-unwritable
run_case NGINX_LOG_SUCCESS_FILE="${CASE_DIR}/no-such-dir/last-success"
check '성공 기록을 못 쓰면 올린 뒤에도 비-0(서비스가 실패로 보인다)' "$([[ "${CASE_RC}" -ne 0 ]] && echo nonzero)|$(s3_keys | wc -w | tr -d ' ')" 'nonzero|4'

echo '[nginx-log-archive] 한 번에 하나만 돈다'
new_case locked
sleep 30 &
holder=$!
ln -s "${holder}" "${CASE_DIR}/lock"
run_case
kill "${holder}" 2>/dev/null || true
wait "${holder}" 2>/dev/null || true
check '살아 있는 실행이 잡은 잠금이면 비-0, 아무것도 안 함' "$([[ "${CASE_RC}" -ne 0 ]] && echo nonzero)|$(cat "${CASE_DIR}/docker-logs.argv")|$(s3_keys)|$(success_stamp)" 'nonzero|||none'
check '남의 잠금은 그대로' "$(readlink "${CASE_DIR}/lock")" "${holder}"
new_case stale-lock
ln -s "${holder}" "${CASE_DIR}/lock"
run_case
check '끝난 실행의 잠금은 이어받아 돌고, 끝나면 놓음' "${CASE_RC}|$(s3_keys | wc -w | tr -d ' ')|$([[ -L "${CASE_DIR}/lock" ]] && echo held)" '0|4|'

if (( failures > 0 )); then
  echo "[nginx-log-archive] ${failures}건 실패"
  exit 1
fi
echo '[nginx-log-archive] 모두 통과'
