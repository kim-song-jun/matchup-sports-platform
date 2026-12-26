#!/usr/bin/env bash

set -Eeuo pipefail

: "${ALPHA_ECR_REGISTRY:?ALPHA_ECR_REGISTRY is required}"
: "${ALPHA_AWS_REGION:?ALPHA_AWS_REGION is required}"
: "${ALPHA_EXPECTED_ACTIVE_SHA:?ALPHA_EXPECTED_ACTIVE_SHA is required}"

readonly LIVE_DIR="${ALPHA_LIVE_DIR:-/home/ec2-user/teameet}"
readonly ENV_FILE="${LIVE_DIR}/deploy/.env"
readonly COMPOSE_PROD="${LIVE_DIR}/deploy/docker-compose.prod.yml"
readonly COMPOSE_ALPHA="${LIVE_DIR}/deploy/docker-compose.alpha.yml"

source "${LIVE_DIR}/deploy/alpha-release-common.sh"
source "${LIVE_DIR}/deploy/alpha-tournament-runtime.sh"

exec 9>"${ALPHA_HOME_DIR}/.teameet-alpha-deploy.lock"
if ! flock -n 9; then
  echo "[alpha-rollback] Another alpha deployment is active" >&2
  exit 1
fi

if [[ ! -f "${ENV_FILE}" || ! -f "${ALPHA_RELEASE_STATE_FILE}" ]]; then
  echo "[alpha-rollback] Runtime environment or immutable release state is missing" >&2
  exit 1
fi

set -a
# shellcheck disable=SC1090 -- protected operator-managed runtime configuration.
source "${ENV_FILE}"
set +a
configure_web_replicas "${V1_WEB_REPLICAS:-}" 2 1800000
configure_api_handoff "${V1_API_HANDOFF:-}" 1 "${ALPHA_LIVE_DIR}/deploy"

compose=(
  docker compose
  --project-name deploy
  -f "${COMPOSE_PROD}"
  -f "${COMPOSE_ALPHA}"
  --env-file "${ENV_FILE}"
  ${WEB_COMPOSE_ARGS[@]+"${WEB_COMPOSE_ARGS[@]}"}
)

aws ecr get-login-password --region "${ALPHA_AWS_REGION}" |
  docker login --username AWS --password-stdin "${ALPHA_ECR_REGISTRY}"

active_tmp="$(mktemp "${ALPHA_RELEASE_STATE_DIR}/rollback-active.XXXXXX")"
previous_tmp="$(mktemp "${ALPHA_RELEASE_STATE_DIR}/rollback-previous.XXXXXX")"
readonly PREVIOUS_MANIFEST="${previous_tmp}"
trap 'rm -f "${active_tmp}" "${previous_tmp}"' EXIT

extract_active_manifest "${active_tmp}"
extract_previous_manifest "${PREVIOUS_MANIFEST}"
active_checksum="$(jq -er '.activeManifestSha256' "${ALPHA_RELEASE_STATE_FILE}")"
previous_checksum="$(jq -er '.previousManifestSha256' "${ALPHA_RELEASE_STATE_FILE}")"
validate_stored_alpha_manifest "${active_tmp}" "${ALPHA_ECR_REGISTRY}" "${active_checksum}"
validate_stored_alpha_manifest "${PREVIOUS_MANIFEST}" "${ALPHA_ECR_REGISTRY}" "${previous_checksum}"

case "$(jq -r '.database.task168.stage // "none"' "${active_tmp}")" in
  stageAIntermediate)
    echo "[alpha-rollback] Stage A has sealed the canonical intermediate; restoring a pre-cutover runtime is forbidden" >&2
    exit 1
    ;;
  stageBFinal)
    # D-4. The active database has had M11 (an irreversible DROP) applied — this
    # script's image-swap rollback cannot undo that, and a schema-mismatched
    # previous image would run against a database it does not understand. The
    # only valid path back is the manual backup-restore procedure, never an
    # automated image rollback.
    echo "[alpha-rollback] Active release is Task168 StageB final; automated image rollback is forbidden — the only path back is the manual backup-only restore procedure (docs/ops/task168-stage-b-runbook.md, Rollback section)" >&2
    exit 1
    ;;
esac

assert_alpha_tournament_rollback_runtime "${active_tmp}" "${PREVIOUS_MANIFEST}"

previous_sha="$(jq -er '.release.sha' "${PREVIOUS_MANIFEST}")"
if [[ "$(jq -r '.database.rollbackCompatibleWith // ""' "${active_tmp}")" != "${previous_sha}" ]]; then
  echo "[alpha-rollback] Active manifest is not proven compatible with the previous release" >&2
  exit 1
fi

active_sha="$(jq -er '.release.sha' "${active_tmp}")"
if [[ "${active_sha}" != "${ALPHA_EXPECTED_ACTIVE_SHA}" ]]; then
  echo "[alpha-rollback] Active SHA changed; refusing stale rollback" >&2
  exit 1
fi

rollback_started=true
restore_current_on_failure() {
  local status="$?"
  trap - ERR
  if [[ "${status}" -ne 0 && "${rollback_started}" == true ]]; then
    echo "[alpha-rollback] Rollback target failed; restoring current active release" >&2
    if ! restore_active_release; then
      echo "[alpha-rollback] CRITICAL: active release restore failed" >&2
    fi
  fi
  exit "${status}"
}
trap 'restore_current_on_failure' ERR

load_alpha_release_manifest "${PREVIOUS_MANIFEST}"
pull_release_images
previous_source_key="$(alpha_release_source_key "${PREVIOUS_MANIFEST}")"
activate_alpha_release_source "${previous_source_key}"
write_release_metadata "${PREVIOUS_MANIFEST}"
sync_alpha_nginx_config seed

restore_app_containers --force-recreate
apply_alpha_nginx_config
wait_for_alpha_health_contract
assert_running_release_digests
swap_active_previous_manifests
rollback_started=false
trap - ERR
rollback_started=false
if ! write_legacy_release_state; then
  echo "[alpha-rollback] WARNING: canonical state swapped but legacy receipt could not be written" >&2
fi
echo "[alpha-rollback] Active release is now ${ALPHA_RELEASE_VERSION} (${ALPHA_RELEASE_SHA})"
