#!/usr/bin/env bash
set -Eeuo pipefail

# Task 168 M11 converged: this creator now emits the "final" release policy
# manifest (schema.prisma is the post-retirement schema; M11 lives in
# apps/v1_api/prisma/migrations like any other migration). There is no more
# cutover tool image or frozen M1-M10 checksum list in this manifest — the
# steady check-only script (deploy/task168-final-steady-migrate.sh) reads the
# candidate source tree directly against the live DB ledger at deploy time.
#
# rollbackCompatibleWith is final<->final only (item 8): it is set only when
# the caller attests the previous active release was ALSO the final policy
# (PREVIOUS_STAGE=final) and has the same tournament runtime epoch. A previous StageA release, or no previous release,
# leaves it null so rollback-alpha.sh cannot be pointed at a StageA release.

# Sourced only for validate_alpha_stage_b_final_manifest (StageB path below) —
# the final path's validate_existing_manifest keeps its own inline schema.
# shellcheck disable=SC1091
source "$(cd "$(dirname "${BASH_SOURCE[0]}")/../../deploy" && pwd)/alpha-manifest-common.sh"
source "$(cd "$(dirname "${BASH_SOURCE[0]}")/../../deploy" && pwd)/alpha-tournament-runtime.sh"

# Task 168 name list, order fixed (identical to
# deploy/task168-stage-b-migrate.sh's ALL_MIGRATIONS[0:10] + M11).
readonly TASK168_M1_M10=(
  20260908130000_v1_team_match_tournament_expand
  20260908150000_v1_operation_audit_team_match_expand
  20260908160000_v1_official_fact_team_match_scope
  20260908170000_v1_lineup_invalidation
  20260908180000_v1_staff_scope_team_match
  20260909000000_v1_tournament_result_lineage
  20260909110000_v1_operation_audit_canonical_binding
  20260910010000_v1_official_fact_source_history
  20260910020000_v1_canonical_game_db_guards
  20260910160000_v1_outbox_cutover_claim_gate
)
readonly TASK168_M11=20260911090000_retire_tournament_fixture_tables
readonly TASK168_M11_PATH="deploy/task168-final-drop/migrations/${TASK168_M11}/migration.sql"
# The post-M11 final-drop schema pin above remains historical and immutable.
# Current final-policy releases bind the live additive schema below.
readonly TASK168_FINAL_SCHEMA_SHA256=e44990c6d17e612b9d93e4ce41a6c5adaacb813ab3c67f75fd4f05b185736f46

build_stage_b_migrations_json() {
  local name path
  local result='[]'
  for name in "${TASK168_M1_M10[@]}" "${TASK168_M11}"; do
    if [[ "${name}" == "${TASK168_M11}" ]]; then
      path="${TASK168_M11_PATH}"
    else
      path="apps/v1_api/prisma/migrations/${name}/migration.sql"
    fi
    [[ -f "${path}" ]] || { echo "Task168 migration file missing: ${path}" >&2; return 1; }
    result="$(jq -c --arg name "${name}" --arg sha "$(sha256sum "${path}" | awk '{print $1}')" \
      '. + [{name:$name,sha256:$sha}]' <<< "${result}")"
  done
  printf '%s\n' "${result}"
}

# The runner's full-ledger check (deploy/task168-stage-b-migrate.sh
# canonical_history_from_root) walks EVERY migration under
# apps/v1_api/prisma/migrations in sorted order and appends M11 last — this
# mirrors that walk exactly so the manifest binds to the same list the
# runner will independently recompute from the source tree at execution
# time. Their disagreement is exactly what the runner's own comparison
# against FULL_MIGRATION_HISTORY is designed to catch; this function
# existing does not weaken that check, since the two are computed
# independently from the same source tree by different code.
build_stage_b_full_history_json() {
  local dir result='[]' name sha
  while IFS= read -r -d '' dir; do
    name="$(basename "${dir}")"
    [[ -f "${dir}/migration.sql" ]] || { echo "migration history entry has no migration.sql: ${name}" >&2; return 1; }
    sha="$(sha256sum "${dir}/migration.sql" | awk '{print $1}')"
    result="$(jq -c --arg name "${name}" --arg sha "${sha}" '. + [{name:$name,sha256:$sha}]' <<< "${result}")"
  done < <(find apps/v1_api/prisma/migrations -mindepth 1 -maxdepth 1 -type d -print0 | LC_ALL=C sort -z)
  result="$(jq -c --arg name "${TASK168_M11}" --arg sha "$(sha256sum "${TASK168_M11_PATH}" | awk '{print $1}')" \
    '. + [{name:$name,sha256:$sha}]' <<< "${result}")"
  printf '%s\n' "${result}"
}

validate_existing_manifest() {
  local manifest_file="$1"
  # Same-SHA final-policy reruns preserve the original manifest's rollback
  # provenance, just like migrationValidatedFrom. Other releases must still
  # match the freshly resolved predecessor exactly.
  jq -e \
    --arg sha "$RELEASE_SHA" --arg version "$RELEASE_VERSION" \
    --arg bucket "$DEPLOY_BUCKET" --arg sourceVersionId "$SOURCE_VERSION_ID" --arg sourceSha256 "$SOURCE_SHA256" \
    --arg apiRepository "$REGISTRY/teameet-alpha-v1-api" --arg apiDigest "$api_digest" \
    --arg webRepository "$REGISTRY/teameet-alpha-v1-web" --arg webDigest "$web_digest" \
    --arg previous "$PREVIOUS_SHA" --arg previousStage "$PREVIOUS_STAGE" --arg migrationBase "$MIGRATION_BASE_SHA" \
    --arg schema "$TASK168_SCHEMA_SHA256" --arg m11 "$TASK168_M11_SHA256" \
    --arg rollbackCompatible "$rollback_compatible_with" \
    --argjson tournamentRuntime "$ALPHA_TOURNAMENT_RUNTIME_VERSION" \
    '.schemaVersion == 1 and .environment == "alpha" and
     .release.sha == $sha and .release.version == $version and
     .source.bucket == $bucket and .source.key == ("releases/" + $sha + ".tar.gz") and
     .source.versionId == $sourceVersionId and .source.sha256 == $sourceSha256 and
     .images.api.repository == $apiRepository and .images.api.digest == $apiDigest and .images.api.uri == ($apiRepository + "@" + $apiDigest) and
     .images.web.repository == $webRepository and .images.web.digest == $webDigest and .images.web.uri == ($webRepository + "@" + $webDigest) and
     .database.migrationPolicy == "task168-final" and .database.rollbackMode == "final-only" and
     .database.compatibilityCheck == "expand-contract-sql-v1" and
     .database.tournamentRuntimeVersion == $tournamentRuntime and
     ((.database.migrationValidatedFrom == null) or (.database.migrationValidatedFrom | test("^[0-9a-f]{40}$"))) and
     (($migrationBase == $sha) or .database.migrationValidatedFrom == (if $migrationBase == "none" then null else $migrationBase end)) and
     ((.database.rollbackCompatibleWith == null) or (.database.rollbackCompatibleWith | test("^[0-9a-f]{40}$"))) and
     (($previous == $sha and $previousStage == "final") or .database.rollbackCompatibleWith == (if $rollbackCompatible == "" then null else $rollbackCompatible end)) and
     .database.task168.stage == "final" and .database.task168.schemaSha256 == $schema and
     .database.task168.runtimeClientSchemaSha256 == $schema and
     .database.task168.m11Sha256 == $m11' \
    "$manifest_file" >/dev/null
}

if [[ "${1:-}" == '--self-test' ]]; then
  RELEASE_SHA=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb
  RELEASE_VERSION=0.1.0-alpha.20260719.gbbbbbbbbbbbb
  DEPLOY_BUCKET=alpha-bucket
  SOURCE_VERSION_ID=version-1
  SOURCE_SHA256=cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc
  REGISTRY=111111111111.dkr.ecr.ap-northeast-2.amazonaws.com
  PREVIOUS_SHA="$RELEASE_SHA"
  PREVIOUS_STAGE=final
  MIGRATION_BASE_SHA="$RELEASE_SHA"
  TASK168_SCHEMA_SHA256=65f3640c6129b81e1a503c6c5a2c11cbc79154e4e35acc598bed34f6110d50c1
  TASK168_M11_SHA256=08eac7347cbb10fcc4ef87d31d63bd9516d5bfda281dcf5730c4f0a1985d9323
  api_digest=sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
  web_digest=sha256:dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd
  fixture="$(mktemp)"
  trap 'rm -f "${fixture}" "${fixture}.next"' EXIT

  rollback_compatible_with="$PREVIOUS_SHA"
  jq -n \
    --arg sha "$RELEASE_SHA" --arg version "$RELEASE_VERSION" --arg bucket "$DEPLOY_BUCKET" --arg sourceVersion "$SOURCE_VERSION_ID" --arg sourceSha "$SOURCE_SHA256" --arg registry "$REGISTRY" \
    --arg apiDigest "$api_digest" --arg webDigest "$web_digest" --arg schema "$TASK168_SCHEMA_SHA256" --arg m11 "$TASK168_M11_SHA256" --arg rollbackCompatible "$rollback_compatible_with" \
    '{schemaVersion:1,environment:"alpha",release:{sha:$sha,version:$version},source:{bucket:$bucket,key:("releases/"+$sha+".tar.gz"),versionId:$sourceVersion,sha256:$sourceSha},database:{tournamentRuntimeVersion:3,migrationPolicy:"task168-final",rollbackMode:"final-only",compatibilityCheck:"expand-contract-sql-v1",migrationValidatedFrom:"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",rollbackCompatibleWith:$rollbackCompatible,task168:{stage:"final",schemaSha256:$schema,runtimeClientSchemaSha256:$schema,m11Sha256:$m11}},images:{api:{repository:($registry+"/teameet-alpha-v1-api"),digest:$apiDigest,uri:($registry+"/teameet-alpha-v1-api@"+$apiDigest)},web:{repository:($registry+"/teameet-alpha-v1-web"),digest:$webDigest,uri:($registry+"/teameet-alpha-v1-web@"+$webDigest)}}}' > "$fixture"
  validate_existing_manifest "$fixture"

  # A same-SHA rerun observes this release as active, but its immutable
  # manifest still records the predecessor from the original activation.
  jq '.database.rollbackCompatibleWith = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"' "$fixture" > "${fixture}.next"
  mv "${fixture}.next" "$fixture"
  validate_existing_manifest "$fixture"
  jq '.database.rollbackCompatibleWith = null' "$fixture" > "${fixture}.next"
  mv "${fixture}.next" "$fixture"
  validate_existing_manifest "$fixture"

  for mutation in \
    '.database.rollbackCompatibleWith = "invalid"' \
    '.database.tournamentRuntimeVersion = 1' \
    '.database.tournamentRuntimeVersion = null' \
    '.release.sha = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"' \
    '.source.versionId = "different-source-version"' \
    '.images.api.digest = "sha256:ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff"'; do
    jq "$mutation" "$fixture" > "${fixture}.next"
    if validate_existing_manifest "${fixture}.next"; then
      echo "Same-SHA reuse accepted changed immutable identity: ${mutation}" >&2
      exit 1
    fi
  done
  rm -f "${fixture}.next"

  PREVIOUS_SHA=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
  rollback_compatible_with="$PREVIOUS_SHA"
  # Different-SHA activation must still compare the actual predecessor.
  if validate_existing_manifest "$fixture"; then
    echo 'Different-SHA reuse accepted mismatched rollback provenance' >&2
    exit 1
  fi
  PREVIOUS_SHA="$RELEASE_SHA"

  # Positive: previous release was StageA (or absent) -> rollbackCompatibleWith
  # must be null, never bound to a StageA sha.
  PREVIOUS_STAGE=stageAIntermediate
  rollback_compatible_with=""
  jq -n \
    --arg sha "$RELEASE_SHA" --arg version "$RELEASE_VERSION" --arg bucket "$DEPLOY_BUCKET" --arg sourceVersion "$SOURCE_VERSION_ID" --arg sourceSha "$SOURCE_SHA256" --arg registry "$REGISTRY" \
    --arg apiDigest "$api_digest" --arg webDigest "$web_digest" --arg schema "$TASK168_SCHEMA_SHA256" --arg m11 "$TASK168_M11_SHA256" \
    '{schemaVersion:1,environment:"alpha",release:{sha:$sha,version:$version},source:{bucket:$bucket,key:("releases/"+$sha+".tar.gz"),versionId:$sourceVersion,sha256:$sourceSha},database:{tournamentRuntimeVersion:3,migrationPolicy:"task168-final",rollbackMode:"final-only",compatibilityCheck:"expand-contract-sql-v1",migrationValidatedFrom:"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",rollbackCompatibleWith:null,task168:{stage:"final",schemaSha256:$schema,runtimeClientSchemaSha256:$schema,m11Sha256:$m11}},images:{api:{repository:($registry+"/teameet-alpha-v1-api"),digest:$apiDigest,uri:($registry+"/teameet-alpha-v1-api@"+$apiDigest)},web:{repository:($registry+"/teameet-alpha-v1-web"),digest:$webDigest,uri:($registry+"/teameet-alpha-v1-web@"+$webDigest)}}}' > "$fixture"
  validate_existing_manifest "$fixture"

  # Negative: a manifest that binds rollbackCompatibleWith to a StageA
  # predecessor must be rejected once this script's own gating (below,
  # PREVIOUS_STAGE != final -> rollback_compatible_with empty) disagrees
  # with what is in the file.
  PREVIOUS_STAGE=stageAIntermediate
  rollback_compatible_with=""
  jq -n \
    --arg sha "$RELEASE_SHA" --arg version "$RELEASE_VERSION" --arg bucket "$DEPLOY_BUCKET" --arg sourceVersion "$SOURCE_VERSION_ID" --arg sourceSha "$SOURCE_SHA256" --arg registry "$REGISTRY" \
    --arg apiDigest "$api_digest" --arg webDigest "$web_digest" --arg schema "$TASK168_SCHEMA_SHA256" --arg m11 "$TASK168_M11_SHA256" --arg previous "$PREVIOUS_SHA" \
    '{schemaVersion:1,environment:"alpha",release:{sha:$sha,version:$version},source:{bucket:$bucket,key:("releases/"+$sha+".tar.gz"),versionId:$sourceVersion,sha256:$sourceSha},database:{tournamentRuntimeVersion:3,migrationPolicy:"task168-final",rollbackMode:"final-only",compatibilityCheck:"expand-contract-sql-v1",migrationValidatedFrom:"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",rollbackCompatibleWith:$previous,task168:{stage:"final",schemaSha256:$schema,runtimeClientSchemaSha256:$schema,m11Sha256:$m11}},images:{api:{repository:($registry+"/teameet-alpha-v1-api"),digest:$apiDigest,uri:($registry+"/teameet-alpha-v1-api@"+$apiDigest)},web:{repository:($registry+"/teameet-alpha-v1-web"),digest:$webDigest,uri:($registry+"/teameet-alpha-v1-web@"+$webDigest)}}}' > "$fixture"
  if validate_existing_manifest "$fixture"; then
    echo 'A StageA predecessor was accepted as rollback-compatible with a final release' >&2
    exit 1
  fi

  MIGRATION_BASE_SHA=cccccccccccccccccccccccccccccccccccccccc
  PREVIOUS_STAGE=final
  rollback_compatible_with="$PREVIOUS_SHA"
  jq -n \
    --arg sha "$RELEASE_SHA" --arg version "$RELEASE_VERSION" --arg bucket "$DEPLOY_BUCKET" --arg sourceVersion "$SOURCE_VERSION_ID" --arg sourceSha "$SOURCE_SHA256" --arg registry "$REGISTRY" \
    --arg apiDigest "$api_digest" --arg webDigest "$web_digest" --arg schema "$TASK168_SCHEMA_SHA256" --arg m11 "$TASK168_M11_SHA256" --arg rollbackCompatible "$rollback_compatible_with" \
    '{schemaVersion:1,environment:"alpha",release:{sha:$sha,version:$version},source:{bucket:$bucket,key:("releases/"+$sha+".tar.gz"),versionId:$sourceVersion,sha256:$sourceSha},database:{tournamentRuntimeVersion:3,migrationPolicy:"task168-final",rollbackMode:"final-only",compatibilityCheck:"expand-contract-sql-v1",migrationValidatedFrom:"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",rollbackCompatibleWith:$rollbackCompatible,task168:{stage:"final",schemaSha256:$schema,runtimeClientSchemaSha256:$schema,m11Sha256:$m11}},images:{api:{repository:($registry+"/teameet-alpha-v1-api"),digest:$apiDigest,uri:($registry+"/teameet-alpha-v1-api@"+$apiDigest)},web:{repository:($registry+"/teameet-alpha-v1-web"),digest:$webDigest,uri:($registry+"/teameet-alpha-v1-web@"+$webDigest)}}}' > "$fixture"
  if validate_existing_manifest "$fixture"; then
    echo 'Mismatched non-idempotent migration provenance was accepted' >&2
    exit 1
  fi
  echo '[alpha-release-manifest] Task168 final-policy provenance passed'
  exit 0
fi

# D-2 (S3 namespacing) — StageB branch. Falls through to the final-policy
# body below when TASK168_STAGE is unset or final, which is what the push
# path's "Create or reuse immutable release manifest" step sends.
if [[ "${TASK168_STAGE:-final}" != final ]]; then
  [[ "${TASK168_STAGE}" == stageBFinal ]] || { echo "unsupported TASK168_STAGE for manifest creation: ${TASK168_STAGE}" >&2; exit 1; }
  manifest_namespace="task168-stage-b"
  for name in RELEASE_SHA RELEASE_VERSION REGISTRY DEPLOY_BUCKET EXPECTED_BUCKET_OWNER \
    SOURCE_VERSION_ID SOURCE_SHA256 IMAGE_TAG WEB_IMAGE_TAG TOOL_IMAGE_TAG \
    TASK168_PREDECESSOR_RELEASE_SHA TASK168_PREDECESSOR_TRANSITION_PATH TASK168_PREDECESSOR_TRANSITION_SHA256 \
    TASK168_PREDECESSOR_API_IMAGE TASK168_PREDECESSOR_DATABASE_IDENTITY TASK168_RESOLVED_MIGRATION_ATTEMPTS_SHA256 \
    TASK168_EXPECTED_RUNNING_API_IMAGE_TAG \
    TASK168_REHEARSAL_MODE TASK168_REHEARSAL_REASON TASK168_REHEARSAL_DECIDED_AT; do
    [[ -n "${!name:-}" ]] || { echo "$name is required for TASK168_STAGE=stageBFinal" >&2; exit 1; }
  done
  [[ "${RELEASE_SHA}" =~ ^[0-9a-f]{40}$ ]] || { echo 'RELEASE_SHA must be a full commit SHA' >&2; exit 1; }
  [[ "${TASK168_PREDECESSOR_RELEASE_SHA}" =~ ^[0-9a-f]{40}$ ]] || { echo 'TASK168_PREDECESSOR_RELEASE_SHA must be a full commit SHA' >&2; exit 1; }
  # The runner cannot check this: the Alpha host has no git history. A release
  # that does not descend from the Stage A commit would be missing the
  # intermediate code the predecessor receipt authenticates, so refuse to mint
  # a manifest pairing them. A commit is its own ancestor, which is the
  # ordinary case (StageB dispatched against the SHA StageA deployed).
  # rc 1 and rc 128 are different operator problems (a wrong-but-real commit vs
  # one this checkout cannot see), and reporting both as "not an ancestor"
  # sends the reader to the wrong question.
  ancestry_rc=0
  git merge-base --is-ancestor "${TASK168_PREDECESSOR_RELEASE_SHA}" "${RELEASE_SHA}" || ancestry_rc=$?
  case "${ancestry_rc}" in
    0) ;;
    1) echo "StageA predecessor ${TASK168_PREDECESSOR_RELEASE_SHA} is not an ancestor of release ${RELEASE_SHA}" >&2; exit 1 ;;
    *) echo "could not decide whether ${TASK168_PREDECESSOR_RELEASE_SHA} is an ancestor of ${RELEASE_SHA} (git exited ${ancestry_rc}: unknown commit or unusable history)" >&2; exit 1 ;;
  esac
  # The only supported rehearsal mode right now is an explicit, user-directed
  # waiver (2026-09-14: Alpha is a dev environment, so M11 runs without an
  # isolated T5 rehearsal) -- no automated producer of a real
  # task168FinalImagePreflight receipt is wired into this pipeline. Reject
  # anything else before touching AWS rather than silently accepting it.
  [[ "${TASK168_REHEARSAL_MODE}" == waived ]] || { echo "unsupported TASK168_REHEARSAL_MODE: ${TASK168_REHEARSAL_MODE} (only 'waived' is wired)" >&2; exit 1; }

  api_digest="$(aws ecr describe-images --repository-name teameet-alpha-v1-api --image-ids "imageTag=${IMAGE_TAG}" --query 'imageDetails[0].imageDigest' --output text)"
  web_digest="$(aws ecr describe-images --repository-name teameet-alpha-v1-web --image-ids "imageTag=${WEB_IMAGE_TAG}" --query 'imageDetails[0].imageDigest' --output text)"
  tool_digest="$(aws ecr describe-images --repository-name teameet-alpha-v1-api --image-ids "imageTag=${TOOL_IMAGE_TAG}" --query 'imageDetails[0].imageDigest' --output text)"
  # What must already be serving this database when StageB starts: the StageA
  # build of this same release (sha-<release>), which the push deploy that
  # preceded this dispatch installed. Bound here, from ECR, so the runner
  # compares the live writers against an authenticated value instead of the
  # Stage A predecessor's image -- see deploy/task168-stage-b-migrate.sh's
  # pre-quiesce writer check.
  expected_running_digest="$(aws ecr describe-images --repository-name teameet-alpha-v1-api --image-ids "imageTag=${TASK168_EXPECTED_RUNNING_API_IMAGE_TAG}" --query 'imageDetails[0].imageDigest' --output text)"
  [[ "${expected_running_digest}" =~ ^sha256:[0-9a-f]{64}$ ]] || { echo "could not resolve a digest for ${TASK168_EXPECTED_RUNNING_API_IMAGE_TAG}" >&2; exit 1; }
  expected_running_api_image="${REGISTRY}/teameet-alpha-v1-api@${expected_running_digest}"

  migrations_json="$(build_stage_b_migrations_json)" || exit 1
  full_history_json="$(build_stage_b_full_history_json)" || exit 1
  # Bound in the manifest (not merely re-derived on the host, deploy/
  # task168-stage-b-migrate.sh's MIGRATION_LOCK_SHA) so a tampered
  # migration_lock.toml in the staged release source is caught against a
  # value fixed at manifest-creation time from this exact commit's own
  # migrations directory -- immutable for a given RELEASE_SHA, so unlike
  # resolvedMigrationAttemptsSha256 (live-DB derived) it needs no reuse-path
  # staleness re-check.
  migration_lock_sha256="$(sha256sum apps/v1_api/prisma/migrations/migration_lock.toml | awk '{print $1}')"
  predecessor_json="$(jq -nc \
    --arg releaseSha "${TASK168_PREDECESSOR_RELEASE_SHA}" \
    --arg transition "${TASK168_PREDECESSOR_TRANSITION_PATH}" \
    --arg transitionSha256 "${TASK168_PREDECESSOR_TRANSITION_SHA256}" \
    --arg apiImage "${TASK168_PREDECESSOR_API_IMAGE}" \
    --arg databaseIdentity "${TASK168_PREDECESSOR_DATABASE_IDENTITY}" \
    '{releaseSha:$releaseSha,transition:$transition,transitionSha256:$transitionSha256,apiImage:$apiImage,databaseIdentity:$databaseIdentity,schemaSha256:"91222f64cf30dd15169a17cf5eb096c446861c5f578a31c51d44c92b3a321f3f"}')"
  rehearsal_json="$(jq -nc \
    --arg mode "${TASK168_REHEARSAL_MODE}" \
    --arg reason "${TASK168_REHEARSAL_REASON}" \
    --arg decidedAt "${TASK168_REHEARSAL_DECIDED_AT}" \
    '{mode:$mode,reason:$reason,decidedAt:$decidedAt}')"

  resolved_migration_attempts_sha256="${TASK168_RESOLVED_MIGRATION_ATTEMPTS_SHA256}"

  manifest="/tmp/teameet-alpha-${manifest_namespace}-${RELEASE_SHA}.json"
  manifest_key="manifests/${manifest_namespace}/${RELEASE_SHA}.json"
  if manifest_version_id="$(aws s3api head-object --bucket "$DEPLOY_BUCKET" --key "$manifest_key" --expected-bucket-owner "$EXPECTED_BUCKET_OWNER" --query VersionId --output text 2>/dev/null)"; then
    aws s3api get-object --bucket "$DEPLOY_BUCKET" --key "$manifest_key" --version-id "$manifest_version_id" --expected-bucket-owner "$EXPECTED_BUCKET_OWNER" "$manifest" >/dev/null
    validate_alpha_stage_b_final_manifest "$manifest" "$RELEASE_SHA" "$RELEASE_VERSION" \
      "$(sha256sum "$manifest" | awk '{print $1}')" "$REGISTRY" "${TASK168_FINAL_SCHEMA_SHA256}" \
      "$migrations_json" "$predecessor_json" "$rehearsal_json" "$full_history_json"
    # validate_alpha_stage_b_final_manifest only proves the stored value is a
    # well-formed sha256 (self-consistency); it never compares it against
    # this run's freshly-read predecessor/live-DB snapshot. A stale reused
    # manifest would otherwise pass here and only fail once the runner
    # re-derives and compares it on the host.
    jq -e --arg expected "$resolved_migration_attempts_sha256" \
      '.database.task168.resolvedMigrationAttemptsSha256 == $expected' "$manifest" >/dev/null ||
      { echo "Reused StageB manifest's resolvedMigrationAttemptsSha256 does not match the freshly resolved snapshot" >&2; exit 1; }
    # Same reason: the stored value is only self-consistent. A rebuilt
    # sha-<release> tag would leave the reused manifest pinning a digest that
    # is no longer what the host runs, and the runner would refuse on the
    # host with far less context than this.
    jq -e --arg expected "$expected_running_api_image" \
      '.database.task168.expectedRunningApiImage == $expected' "$manifest" >/dev/null ||
      { echo "Reused StageB manifest's expectedRunningApiImage does not match the current sha-${RELEASE_SHA} image" >&2; exit 1; }
  else
    created_at="$(git show -s --format=%cI "$RELEASE_SHA")"
    jq -n --arg sha "$RELEASE_SHA" --arg version "$RELEASE_VERSION" --arg createdAt "$created_at" \
      --arg bucket "$DEPLOY_BUCKET" --arg sourceVersionId "$SOURCE_VERSION_ID" --arg sourceSha256 "$SOURCE_SHA256" \
      --arg registry "$REGISTRY" --arg apiDigest "$api_digest" --arg webDigest "$web_digest" --arg toolDigest "$tool_digest" \
      --arg schema "${TASK168_FINAL_SCHEMA_SHA256}" --argjson migrations "$migrations_json" \
      --argjson fullHistory "$full_history_json" --arg resolvedSha "$resolved_migration_attempts_sha256" \
      --arg migrationLockSha "$migration_lock_sha256" \
      --arg expectedRunningApiImage "$expected_running_api_image" \
      --argjson predecessor "$predecessor_json" --argjson rehearsal "$rehearsal_json" \
      '{schemaVersion:1,environment:"alpha",release:{sha:$sha,version:$version,createdAt:$createdAt},
        source:{bucket:$bucket,key:("releases/task168-stage-b/"+$sha+".tar.gz"),versionId:$sourceVersionId,sha256:$sourceSha256},
        database:{migrationPolicy:"task168-stageBFinal",rollbackMode:"backup-only",compatibilityCheck:"expand-contract-sql-v1",
          migrationValidatedFrom:null,rollbackCompatibleWith:null,
          task168:{stage:"stageBFinal",schemaSha256:$schema,runtimeClientSchemaSha256:$schema,migrations:$migrations,fullMigrationHistory:$fullHistory,
            resolvedMigrationAttemptsSha256:$resolvedSha,migrationLockSha256:$migrationLockSha,predecessor:$predecessor,
            expectedRunningApiImage:$expectedRunningApiImage,rehearsal:$rehearsal,
            recoveryFrom:null,rollbackTarget:null}},
        images:{api:{repository:($registry+"/teameet-alpha-v1-api"),digest:$apiDigest,uri:($registry+"/teameet-alpha-v1-api@"+$apiDigest)},
          web:{repository:($registry+"/teameet-alpha-v1-web"),digest:$webDigest,uri:($registry+"/teameet-alpha-v1-web@"+$webDigest)},
          cutoverTool:{repository:($registry+"/teameet-alpha-v1-api"),digest:$toolDigest,uri:($registry+"/teameet-alpha-v1-api@"+$toolDigest)}}}' \
      > "$manifest"
    validate_alpha_stage_b_final_manifest "$manifest" "$RELEASE_SHA" "$RELEASE_VERSION" \
      "$(sha256sum "$manifest" | awk '{print $1}')" "$REGISTRY" "${TASK168_FINAL_SCHEMA_SHA256}" \
      "$migrations_json" "$predecessor_json" "$rehearsal_json" "$full_history_json"
    manifest_version_id="$(aws s3api put-object --bucket "$DEPLOY_BUCKET" --key "$manifest_key" --body "$manifest" --content-type application/json --if-none-match '*' --expected-bucket-owner "$EXPECTED_BUCKET_OWNER" --query VersionId --output text)"
  fi
  [[ "$manifest_version_id" =~ ^[A-Za-z0-9._+=/-]{1,255}$ ]]
  echo "manifestSha256=$(sha256sum "$manifest" | awk '{print $1}')" >> "$GITHUB_OUTPUT"
  echo "manifestVersionId=$manifest_version_id" >> "$GITHUB_OUTPUT"
  exit 0
fi

for name in RELEASE_SHA RELEASE_VERSION REGISTRY DEPLOY_BUCKET EXPECTED_BUCKET_OWNER SOURCE_VERSION_ID SOURCE_SHA256 IMAGE_TAG PREVIOUS_SHA PREVIOUS_STAGE MIGRATION_BASE_SHA TASK168_SCHEMA_SHA256 TASK168_M11_SHA256; do
  [[ -n "${!name:-}" ]] || { echo "$name is required" >&2; exit 1; }
done
[[ "$TASK168_SCHEMA_SHA256" == 9f362c7d3fba91a088f13b218651b7d557c015b9e94bd919a34e00ff86101081 \
  || "$TASK168_SCHEMA_SHA256" == 123a6ee19850f3f85fc2fea8b2ec15a210bcd39bac4f7c381d3dd5c707f7f79c \
  || "$TASK168_SCHEMA_SHA256" == 84655a510c3d7bbaf31d7933c6402cc803cc7ac95ff79f0c3119d58eac81d7ca \
  || "$TASK168_SCHEMA_SHA256" == 0de421f6df73961c5777554901ebb88d1a143bcbd7e2232709e43b3b0cd529e4 \
  || "$TASK168_SCHEMA_SHA256" == 0958e9ed6482de217485d16fcce921407722b82e06cde6b25507de68eb336dc2 \
  || "$TASK168_SCHEMA_SHA256" == e4c1bf017271f91baa5f9c9117e74d54e062be94092533f30ff3a2dfcbe58dab \
  || "$TASK168_SCHEMA_SHA256" == 4b573ef00caa9a14139c38d1b89a7ad40d41ee9d11eae5c1e76f5c9ce834d106 \
  || "$TASK168_SCHEMA_SHA256" == 75826363317ca8a92a9c50c679df52748d529073b5ce6473fc0cd4a27d5a6dbf \
  || "$TASK168_SCHEMA_SHA256" == b7a2b79a72cbff6e7e2f956b619a38be93368e14667e26464c2155ccaebe5069 \
  || "$TASK168_SCHEMA_SHA256" == c257669603d182d1a4c9d6bebdd533b3e4490461c7a309922234b73671282b98 \
  || "$TASK168_SCHEMA_SHA256" == 50577963c9bb1a7e7afe72fb8622e4fb2e6e07b6ff24e66e1511f470211b66ab \
  || "$TASK168_SCHEMA_SHA256" == 31a1432d8503faa81fc6136b9fce162c4b19c80ce2c02697b20f07ef79884151 \
  || "$TASK168_SCHEMA_SHA256" == 67638db5a02641bf1369eadc11deb9d22359983f07dc0c29ad5b5e5d7da7eaca \
  || "$TASK168_SCHEMA_SHA256" == fdb3444fb85c3a9c0915d4acf5dc92f45ff8944d45077f309e28c13b1ce259f3 \
  || "$TASK168_SCHEMA_SHA256" == 4d4d142bb241acc1e1c7e38fdf23bcb7a13db2d58354ce6fb24d27e7b7c64451 \
  || "$TASK168_SCHEMA_SHA256" == f1209caebaeb9b5b7f9c7d655b9e64659455da3f5d73daa9eaebab460efba937 \
  || "$TASK168_SCHEMA_SHA256" == af2188381f21e5e62809fbbcfbbb729ac8a89c5cb529ddced842dff8f7e5ed84 \
  || "$TASK168_SCHEMA_SHA256" == 8f992c73e56e5112c6805e47e2316d7db0553ba8c14dc7d60db0949923d0f616 \
  || "$TASK168_SCHEMA_SHA256" == 4ea3794c4827949a515ea50d25732d0285a08ef03b0f82ab8a15f2da92266a0d \
  || "$TASK168_SCHEMA_SHA256" == 7611e24d188498ee9e96f1ec9c36a09f856ebd872cfcb0806af2ce20123df42e \
  || "$TASK168_SCHEMA_SHA256" == f79ffb01dd9941ff7996a4923251c8fcb78ac1a5d62c53d9c23d1b99beda880e \
  || "$TASK168_SCHEMA_SHA256" == cb7f7925dbcfd4b56219ab122dc18902fd213c5a62bcbac9b2a326e9dfba3af0 \
  || "$TASK168_SCHEMA_SHA256" == e1ecb6b6b1659f40cd3db89fbb8611909d7319968c78be320b5afc6aac96e318 \
  || "$TASK168_SCHEMA_SHA256" == b3bc8d90c79be502b837e09dc95a4906c0f3954a5f2c54001ef7f157741d0bef \
  || "$TASK168_SCHEMA_SHA256" == 4344777ca030e85f34e6b8e8bf6f5b6863338f33add82d88c2927b0e066b5bc1 \
  || "$TASK168_SCHEMA_SHA256" == 64222ddd4a153a2a02db99827bfef522b7c156b2347983ee31af954a87423ac2 \
  || "$TASK168_SCHEMA_SHA256" == dd27116a9286bf009467c8abfc7f56819f0c2b38c132bda07c862ad9743d7ffa \
  || "$TASK168_SCHEMA_SHA256" == fb1b815869d36a15452d131ed73d645fc564f6a1f76973d04751e07bb3229448 \
  || "$TASK168_SCHEMA_SHA256" == 9ad39ea52c26ae3bd9071197f61b8b843043a6710d9c0c5e967ed9a6a5e781bf \
  || "$TASK168_SCHEMA_SHA256" == d3b31009af609b5784d03abfbc4538b6d6ad45113b5439070828c57fd43c1b8e \
  || "$TASK168_SCHEMA_SHA256" == a0c882e7d5cb52239a0e8518cb4ed0a14bef14d4d178932e8fd471718ea7d2f0 \
  || "$TASK168_SCHEMA_SHA256" == 2e997540f4574fbce7e62df559fa5d1c48221f69c5065e63602d39ee901d82ba \
  || "$TASK168_SCHEMA_SHA256" == dbb3d745b70b2ae825837d8639b8a7378192782475607efebd43f62b96bbf63b \
  || "$TASK168_SCHEMA_SHA256" == df8a6ccbc35ed1b90ee7fe10dab5f22ded1c6146a493baa3b2bd54fed2234cc2 \
  || "$TASK168_SCHEMA_SHA256" == f8e640c60f57b186df490a1470334ed66b4e7c72bade9eb2ae0da3f038887d76 \
  || "$TASK168_SCHEMA_SHA256" == 001e834c2cf16c3e0106aeb6291b12cfe545e979a711fbaf6a157b6c1ae7cb6b \
  || "$TASK168_SCHEMA_SHA256" == f419153da99ef5650d472b280a319ecb910192519e238eabcc88ca04e8e74fbb \
  || "$TASK168_SCHEMA_SHA256" == 78f9430c0ce27da3b8b24207987ad2128d40e5865bf695637440d018484935c6 \
  || "$TASK168_SCHEMA_SHA256" == 8f61189abd93224f4416733179af656caa3d7bbb56d3a6a8486b13ffddf9caa8 \
  || "$TASK168_SCHEMA_SHA256" == 393c75466c201902e71d400f9af76f4c0184add02a14543561c61371ceec847f \
  || "$TASK168_SCHEMA_SHA256" == f24c1aea3ea60f9053230b7b4dd062c318b5c27135f5a3a5a2b83571cb7b71c3 \
  || "$TASK168_SCHEMA_SHA256" == 49c1c6af0bbe8887671747d26963fc7f8acebf75682aca1437154bdee3dc4db0 \
  || "$TASK168_SCHEMA_SHA256" == 990db3888d9f8bd012a94f8003d5e51e968cd3969dec27a591cc120e9994a11e \
  || "$TASK168_SCHEMA_SHA256" == 40d98233092f3d6b8dbbe9c601d2d7081ae6ec141b30cd703c00a03584474d3a \
  || "$TASK168_SCHEMA_SHA256" == 616ec82475046627e4e58c6982c6312e95ddfd38831e44c5629a8b7eaa3d443b \
  || "$TASK168_SCHEMA_SHA256" == 0f2588a68754399023e94bd171a0ceac4f1b3921c736ceea0ce7cc6efd2e174d \
  || "$TASK168_SCHEMA_SHA256" == 5c1f131cad5acefe13408405bdd222141cfaffdcf53de6a1599ed6a7008baf7d \
  || "$TASK168_SCHEMA_SHA256" == 65f3640c6129b81e1a503c6c5a2c11cbc79154e4e35acc598bed34f6110d50c1 \
  || "$TASK168_SCHEMA_SHA256" == e6fa0c33ed33f7d3cbda7e83a4373338a801edfd8acc2e02cc6db6b38f20fe01 \
  || "$TASK168_SCHEMA_SHA256" == 063ef4cfd11e619251ee47426b88822e7757503702a0fdc407067e3f6ae74fd8 \
  || "$TASK168_SCHEMA_SHA256" == d33e16e5c14bdb09c43422a6216a7362bc3ff5c612c7d575e21c57047a3e4836 \
  || "$TASK168_SCHEMA_SHA256" == a0d738fb7bd910b4d95ab07eac9b05946cd7d9821fde0e62782a3f57980e3bae \
  || "$TASK168_SCHEMA_SHA256" == e205dab98105b25eae4555a8404f9cf801d5d733303658911ec706d0062c1418 \
  || "$TASK168_SCHEMA_SHA256" == b0c1313b36e6a93e0f84a56a17e7950826bbd5f38b284f22eb72fb3570292960 \
  || "$TASK168_SCHEMA_SHA256" == 82b78e0a3a1cbdb4fab8fd1809f7da903330ca0d6bd38dc97335189f5ce84112 \
  || "$TASK168_SCHEMA_SHA256" == 082bac1bb887f76b131dbd17ac4acbb11979b79fdf2bcc957d18fc06db57b04f \
  || "$TASK168_SCHEMA_SHA256" == 1f9a9917691c053189e39f60af3640dfc4c4b8ff5ec62a29a32b500961893aad \
  || "$TASK168_SCHEMA_SHA256" == 3ec98b92af1b34477bb90bfc257e3f150fbeb14f9fe9cc568c4b05d07889edbb \
  || "$TASK168_SCHEMA_SHA256" == 7cb13512f128b7b6e5eaf8f474938b65b1f30782afb46b833967d7f9be9e6626 \
  || "$TASK168_SCHEMA_SHA256" == de8b01ba4d2aa2538dcc2879dd4af58dfa5356e6afc34694e5622c84b681a69f \
  || "$TASK168_SCHEMA_SHA256" == c8c382bd8c3659e3d754703b12d4c55c5522b91af928cddfb3ae8649a8f2bc3e \
  || "$TASK168_SCHEMA_SHA256" == df6fc250677a43c796ee145190b7053a2a7ed791f503f7e1940ddb7d3d214e16 \
  || "$TASK168_SCHEMA_SHA256" == 23d87a502b12225fce2a6c5926cc272c14212da9da957cf4f5c26fb26b076644 \
  || "$TASK168_SCHEMA_SHA256" == 887da0ea94d64d5c0ee6b51927f82a9022bfff97878b2e5094ad0d88ea05eaf3 \
  || "$TASK168_SCHEMA_SHA256" == b4894d0eb9010482a1e4e7d0d142160e41e395826de0fbbb09402a4443a8abeb \
  || "$TASK168_SCHEMA_SHA256" == f24a600c8720322b3222aa7563a92e7122620ed8b7ff9cdc7ef2e54b989ca04d \
  || "$TASK168_SCHEMA_SHA256" == 889825d76c637af8da4caa57542578363b8d08c6bec6a0eb43813c2416445f78 ]] \
  && [[ "$TASK168_M11_SHA256" == 08eac7347cbb10fcc4ef87d31d63bd9516d5bfda281dcf5730c4f0a1985d9323 ]] \
  || { echo 'Task168 final-policy binding mismatch' >&2; exit 1; }

rollback_compatible_with="$(alpha_tournament_rollback_target "$PREVIOUS_SHA" "$PREVIOUS_STAGE")"

api_digest="$(aws ecr describe-images --repository-name teameet-alpha-v1-api --image-ids "imageTag=${IMAGE_TAG}" --query 'imageDetails[0].imageDigest' --output text)"
web_digest="$(aws ecr describe-images --repository-name teameet-alpha-v1-web --image-ids "imageTag=${IMAGE_TAG}" --query 'imageDetails[0].imageDigest' --output text)"
manifest="/tmp/teameet-alpha-${RELEASE_SHA}.json"; manifest_key="manifests/${RELEASE_SHA}.json"
if manifest_version_id="$(aws s3api head-object --bucket "$DEPLOY_BUCKET" --key "$manifest_key" --expected-bucket-owner "$EXPECTED_BUCKET_OWNER" --query VersionId --output text 2>/dev/null)"; then
  aws s3api get-object --bucket "$DEPLOY_BUCKET" --key "$manifest_key" --version-id "$manifest_version_id" --expected-bucket-owner "$EXPECTED_BUCKET_OWNER" "$manifest" >/dev/null
  validate_existing_manifest "$manifest"
else
  created_at="$(git show -s --format=%cI "$RELEASE_SHA")"
  jq -n --arg sha "$RELEASE_SHA" --arg version "$RELEASE_VERSION" --arg createdAt "$created_at" --arg bucket "$DEPLOY_BUCKET" --arg sourceVersionId "$SOURCE_VERSION_ID" --arg sourceSha256 "$SOURCE_SHA256" --arg migrationBase "$MIGRATION_BASE_SHA" --arg rollbackCompatible "$rollback_compatible_with" --arg registry "$REGISTRY" --arg apiDigest "$api_digest" --arg webDigest "$web_digest" --arg schema "$TASK168_SCHEMA_SHA256" --arg m11 "$TASK168_M11_SHA256" '{schemaVersion:1,environment:"alpha",release:{sha:$sha,version:$version,createdAt:$createdAt},source:{bucket:$bucket,key:("releases/"+$sha+".tar.gz"),versionId:$sourceVersionId,sha256:$sourceSha256},database:{tournamentRuntimeVersion:3,migrationPolicy:"task168-final",rollbackMode:"final-only",compatibilityCheck:"expand-contract-sql-v1",migrationValidatedFrom:(if $migrationBase=="none" then null else $migrationBase end),rollbackCompatibleWith:(if $rollbackCompatible=="" then null else $rollbackCompatible end),task168:{stage:"final",schemaSha256:$schema,runtimeClientSchemaSha256:$schema,m11Sha256:$m11}},images:{api:{repository:($registry+"/teameet-alpha-v1-api"),digest:$apiDigest,uri:($registry+"/teameet-alpha-v1-api@"+$apiDigest)},web:{repository:($registry+"/teameet-alpha-v1-web"),digest:$webDigest,uri:($registry+"/teameet-alpha-v1-web@"+$webDigest)}}}' > "$manifest"
  manifest_version_id="$(aws s3api put-object --bucket "$DEPLOY_BUCKET" --key "$manifest_key" --body "$manifest" --content-type application/json --if-none-match '*' --expected-bucket-owner "$EXPECTED_BUCKET_OWNER" --query VersionId --output text)"
fi
[[ "$manifest_version_id" =~ ^[A-Za-z0-9._+=/-]{1,1024}$ ]]
echo "manifestSha256=$(sha256sum "$manifest" | awk '{print $1}')" >> "$GITHUB_OUTPUT"
echo "manifestVersionId=$manifest_version_id" >> "$GITHUB_OUTPUT"
echo "apiDigest=$api_digest" >> "$GITHUB_OUTPUT"
echo "webDigest=$web_digest" >> "$GITHUB_OUTPUT"
