#!/usr/bin/env node

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 셀프테스트가 **자기 자신을 자식 프로세스로** 다시 띄울 때 쓰는 경로.
 *
 * `new URL(import.meta.url).pathname` 을 쓰면 안 된다 — 그건 **URL 경로**라 퍼센트
 * 인코딩돼 있어서, 저장소 경로에 공백이나 비ASCII 가 섞이면 파일시스템에 **존재하지 않는
 * 문자열**이 된다(실측: `has space/디렉터리` 아래에서 `existsSync(pathname) === false`,
 * `existsSync(fileURLToPath(...)) === true`). 그러면 셀프테스트가 조용히 못 돌거나
 * 엉뚱한 실패로 보인다.
 *
 * **위치가 중요하다** — 바로 위 주석대로 `selfTest()` 는 **모듈 평가 중에** 실행되므로,
 * 이 `const` 를 파일 아래쪽에 두면 그 시점엔 아직 TDZ 라 `ReferenceError` 가 난다. 그리고
 * `gateExits` 의 맨 `catch` 가 그걸 삼켜 **"게이트가 exit 1 했다"로 보인다**(실제로 이 PR
 * 작업 중에 그렇게 한 번 헛짚었다). 선언은 첫 사용보다 위, 여기에 둔다.
 */
const SELF_PATH = fileURLToPath(import.meta.url);

// Declared here rather than beside parseStatements because selfTest() runs
// during module evaluation, before a class declaration further down the file
// would have left its temporal dead zone.
class UnparsableSqlError extends Error {}

// ─── reviewed non-additive escape hatch ────────────────────────────────────
//
// Declared up here (not beside runAdditivityCheck) for the same reason as the
// class above: selfTest() calls runAdditivityCheck during module evaluation,
// and its `reviewed = REVIEWED_NON_ADDITIVE` default would hit the const's
// temporal dead zone if this lived further down.
//
// The additivity rules below are conservative by construction: they can only
// PROVE a statement additive, never that a genuinely non-additive one is
// nonetheless rollback-safe in this codebase's specific data/app reality. That
// last mile is a human judgement, and this is where it is recorded — auditable,
// in git, one entry per statement, each justifying WHY the rolling-deploy risk
// the gate exists to catch does not apply. Keep this list SHORT: every entry
// weakens the gate for exactly one (file, statement) pair and nothing else.
const REVIEWED_NON_ADDITIVE = [
  // --- team invite link no expiry (2026-12-21) --------------------------------
  {
    file: "apps/v1_api/prisma/migrations/20261221120000_v1_team_invite_link_no_expiry/migration.sql",
    statement: "ALTER TABLE \"v1_team_invite_links\" ALTER COLUMN \"expires_at\" DROP NOT NULL",
    reason:
      "Reviewed 2026-12-21 (product owner decided on 2026-12-21 that team invite links no longer expire). Dropping NOT NULL on v1_team_invite_links.expires_at only loosens the column; no existing row or write path breaks. The rolling-deploy hazard is a NEW row with expires_at NULL read by an OLD container: old inviteLinkStatus compares `link.expiresAt <= now` (null coerces to 0 so the link reads as expired and preview answers 410 TEAM_INVITE_LINK_EXPIRED) and the old chat share-card overlay calls `link.expiresAt.toISOString()` (TypeError for a card pointing at such a link). That window is the seconds between prisma migrate deploy and the container swap on a table with a handful of rows (one live link per team), and only links the NEW code created or the UPDATE below cleared can hit it. Rollback after the new release has run: restore dates with UPDATE v1_team_invite_links SET expires_at = now() + interval '7 days' WHERE expires_at IS NULL before starting the old containers. A strictly two-release expand-contract (tolerate null first, write null later) was considered and rejected as disproportionate for a one-table, seconds-long window.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261221120000_v1_team_invite_link_no_expiry/migration.sql",
    statement: "UPDATE \"v1_team_invite_links\" SET \"expires_at\" = NULL WHERE \"revoked_at\" IS NULL AND \"expires_at\" > NOW()",
    reason:
      "Reviewed 2026-12-21. Same decision as the DROP NOT NULL above: live links (revoked_at IS NULL and expires_at in the future, at most one per team) lose their 7-day expiry so links already posted in group chats keep working. Idempotent (re-running matches no row), touches only links that are neither revoked nor already expired, so a link that had expired before the deploy stays expired (it must not come back to life). Revoked and expired rows keep their dates because inviteLinkStatus uses them to tell expired from replaced. Same rolling-deploy window and rollback statement as above.",
  },
  // --- chat client message ids (2026-12-20) -----------------------------------
  {
    file: "apps/v1_api/prisma/migrations/20261220180000_v1_chat_message_client_message_id/migration.sql",
    statement: "CREATE UNIQUE INDEX IF NOT EXISTS \"v1_chat_messages_sender_user_id_client_message_id_key\" ON \"v1_chat_messages\"(\"sender_user_id\", \"client_message_id\")",
    reason:
      "Reviewed 2026-12-20. The index covers client_message_id, added nullable by the statement just above, so every existing row is NULL when it is built and PostgreSQL treats NULLs as distinct: the build cannot find a duplicate. Rolling-deploy and rollback safe: the previous release never writes the column, so its inserts stay NULL and never collide; only the new release writes it, one row per (sender, id) by design. Dropping the index on rollback only removes the resend guard; no row is changed or deleted.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261220180000_v1_chat_message_client_message_id/migration.sql",
    statement: "DROP INDEX IF EXISTS \"v1_chat_messages_sender_user_id_idx\"",
    reason:
      "Reviewed 2026-12-20. The unique (sender_user_id, client_message_id) index created just before it leads with sender_user_id, so it serves every lookup the dropped single-column index served (sender filters and the senderUser FK check on user delete), and old and new app instances keep the same plans during a rolling deploy. An index is read acceleration only; no query depends on it for correctness, and rollback needs nothing restored.",
  },
  // --- team dues removal (2026-12-16) ------------------------------------------
  {
    file: "apps/v1_api/prisma/migrations/20261216090000_v1_drop_team_dues/migration.sql",
    statement: "DO $$ DECLARE bill_count bigint; charge_count bigint; setting_count bigint; BEGIN IF to_regclass('public.v1_team_dues_settings') IS NULL THEN RAISE NOTICE 'team-dues-drop: tables already gone, skipping'; RETURN; END IF; EXECUTE 'SELECT count(*) FROM v1_team_dues_settings' INTO setting_count; IF to_regclass('public.v1_team_dues_bills') IS NOT NULL THEN EXECUTE 'SELECT count(*) FROM v1_team_dues_bills' INTO bill_count; EXECUTE 'SELECT count(*) FROM v1_team_dues_charges' INTO charge_count; END IF; RAISE NOTICE 'team-dues-drop: settings = %, charges = %, bills = %', setting_count, charge_count, bill_count; END $$",
    reason:
      "Removes team dues management (dues PR 1 and 2), which the product owner decided to drop on 2026-12-16. The same change removes the dues API routes, service, notifications and the payment/board screens, so NO code reads or writes these tables: `git grep -i -E \"TeamDues|team_dues\" -- apps` returns only the migrations that created them, this migration and schema-hash binding comments. The tables only ever existed on dev/alpha -- the migrations that created them have never reached main, so on production the create and this drop apply in the same release and the running production code never knew the tables. On alpha, prisma migrate deploy runs before containers are recreated, so for those seconds the old container's dues tab requests can fail; that is the screen being removed, and accepted. Every statement is IF EXISTS, so a hand re-run is a no-op. Team info membership_fee on v1_teams is untouched. Read-only accounting: counts the settings/charges/bills rows about to be destroyed and RAISE NOTICEs them into the migration log, returning early if the tables are already gone. Nothing is written. Reviewed 2026-12-16.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261216090000_v1_drop_team_dues/migration.sql",
    statement: "DROP TABLE IF EXISTS \"v1_team_dues_bills\"",
    reason:
      "Removes team dues management (dues PR 1 and 2), which the product owner decided to drop on 2026-12-16. The same change removes the dues API routes, service, notifications and the payment/board screens, so NO code reads or writes these tables: `git grep -i -E \"TeamDues|team_dues\" -- apps` returns only the migrations that created them, this migration and schema-hash binding comments. The tables only ever existed on dev/alpha -- the migrations that created them have never reached main, so on production the create and this drop apply in the same release and the running production code never knew the tables. On alpha, prisma migrate deploy runs before containers are recreated, so for those seconds the old container's dues tab requests can fail; that is the screen being removed, and accepted. Every statement is IF EXISTS, so a hand re-run is a no-op. Team info membership_fee on v1_teams is untouched. Drops the per-member payment rows first because they reference v1_team_dues_charges. Their FKs to v1_users go with the table. Reviewed 2026-12-16.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261216090000_v1_drop_team_dues/migration.sql",
    statement: "DROP TABLE IF EXISTS \"v1_team_dues_charges\"",
    reason:
      "Removes team dues management (dues PR 1 and 2), which the product owner decided to drop on 2026-12-16. The same change removes the dues API routes, service, notifications and the payment/board screens, so NO code reads or writes these tables: `git grep -i -E \"TeamDues|team_dues\" -- apps` returns only the migrations that created them, this migration and schema-hash binding comments. The tables only ever existed on dev/alpha -- the migrations that created them have never reached main, so on production the create and this drop apply in the same release and the running production code never knew the tables. On alpha, prisma migrate deploy runs before containers are recreated, so for those seconds the old container's dues tab requests can fail; that is the screen being removed, and accepted. Every statement is IF EXISTS, so a hand re-run is a no-op. Team info membership_fee on v1_teams is untouched. Drops the monthly charge rows after the bills that referenced them. Its FK to v1_teams goes with the table. Reviewed 2026-12-16.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261216090000_v1_drop_team_dues/migration.sql",
    statement: "DROP TABLE IF EXISTS \"v1_team_dues_settings\"",
    reason:
      "Removes team dues management (dues PR 1 and 2), which the product owner decided to drop on 2026-12-16. The same change removes the dues API routes, service, notifications and the payment/board screens, so NO code reads or writes these tables: `git grep -i -E \"TeamDues|team_dues\" -- apps` returns only the migrations that created them, this migration and schema-hash binding comments. The tables only ever existed on dev/alpha -- the migrations that created them have never reached main, so on production the create and this drop apply in the same release and the running production code never knew the tables. On alpha, prisma migrate deploy runs before containers are recreated, so for those seconds the old container's dues tab requests can fail; that is the screen being removed, and accepted. Every statement is IF EXISTS, so a hand re-run is a no-op. Team info membership_fee on v1_teams is untouched. Drops the per-team dues settings (amount, due day, account, treasurer). Its FKs to v1_teams and v1_users go with the table; nothing references it. Reviewed 2026-12-16.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261216090000_v1_drop_team_dues/migration.sql",
    statement: "DROP TYPE IF EXISTS \"V1TeamDuesBillStatus\"",
    reason:
      "Removes team dues management (dues PR 1 and 2), which the product owner decided to drop on 2026-12-16. The same change removes the dues API routes, service, notifications and the payment/board screens, so NO code reads or writes these tables: `git grep -i -E \"TeamDues|team_dues\" -- apps` returns only the migrations that created them, this migration and schema-hash binding comments. The tables only ever existed on dev/alpha -- the migrations that created them have never reached main, so on production the create and this drop apply in the same release and the running production code never knew the tables. On alpha, prisma migrate deploy runs before containers are recreated, so for those seconds the old container's dues tab requests can fail; that is the screen being removed, and accepted. Every statement is IF EXISTS, so a hand re-run is a no-op. Team info membership_fee on v1_teams is untouched. Enum used only by the dropped v1_team_dues_bills.status column. Reviewed 2026-12-16.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261216090000_v1_drop_team_dues/migration.sql",
    statement: "DROP TYPE IF EXISTS \"V1TeamDuesChargeKind\"",
    reason:
      "Removes team dues management (dues PR 1 and 2), which the product owner decided to drop on 2026-12-16. The same change removes the dues API routes, service, notifications and the payment/board screens, so NO code reads or writes these tables: `git grep -i -E \"TeamDues|team_dues\" -- apps` returns only the migrations that created them, this migration and schema-hash binding comments. The tables only ever existed on dev/alpha -- the migrations that created them have never reached main, so on production the create and this drop apply in the same release and the running production code never knew the tables. On alpha, prisma migrate deploy runs before containers are recreated, so for those seconds the old container's dues tab requests can fail; that is the screen being removed, and accepted. Every statement is IF EXISTS, so a hand re-run is a no-op. Team info membership_fee on v1_teams is untouched. Enum used only by the dropped v1_team_dues_charges.kind column. Reviewed 2026-12-16.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261210130000_error_log_request_samples/migration.sql",
    statement: "CREATE TRIGGER v1_error_request_samples BEFORE UPDATE OF request_samples ON v1_error_logs FOR EACH ROW EXECUTE FUNCTION v1_merge_error_request_samples()",
    reason: "PR 2748: runs only when request_samples is explicitly updated; the previous API never writes the new column. Keeps at most 16 recent ID/time samples in that column under the existing row lock. No existing payloads or constraints change.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261210130000_error_log_request_samples/migration.sql",
    statement: "CREATE TRIGGER v1_error_minute_count BEFORE INSERT OR UPDATE OF occurrence_count ON v1_error_logs FOR EACH ROW WHEN (NEW.source = 'server' AND NEW.status_code BETWEEN 500 AND 599) EXECUTE FUNCTION v1_count_error_minute()",
    reason: "PR 2748: counts server 5xx writes in the new minute_counts column only. The default empty object also serves previous application versions on a rolling deployment. Reading the previous schema remains compatible and no existing rows are rewritten.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261210130000_error_log_request_samples/migration.sql",
    statement: "CREATE TRIGGER v1_keep_latest_error_observation BEFORE UPDATE OF last_seen_at ON v1_error_logs FOR EACH ROW EXECUTE FUNCTION v1_keep_latest_error_observation()",
    reason: "PR 2748: concurrent error writers can finish out of event-time order. Preserves the already stored later last_seen_at and its latest_release_sha only when a stale observation arrives. Existing counters still increment and old applications can continue updating the same row.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261130120000_v1_tournament_parking_info_clear_default_sentence/migration.sql",
    statement: "UPDATE \"v1_tournaments\" SET \"parking_info\" = NULL WHERE \"parking_info\" = '주차와 입장 동선은 지도에서 확인해요.'",
    reason: "Explicit user decision 2026-12-01 (direct approval of this alpha/production data change): clears only rows whose parking_info is exactly the former column default sentence, whose default 20261129090000 already dropped. Rows where an operator typed the same sentence on purpose are cleared too; the two cannot be told apart. No schema change, no row deleted, idempotent. Rollback-safe: the column is nullable and the previous web build already rendered that sentence as no parking notice, so NULL looks identical to older app instances. Approval applies only to this exact statement and file.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261220100000_privacy_policy_v19_logs_and_notifications/migration.sql",
    statement: "INSERT INTO \"v1_managed_terms_documents\" (\"id\", \"policy_id\", \"version\", \"title\", \"subtitle\", \"content\", \"content_hash\", \"change_summary\", \"requires_reconsent\", \"status\", \"effective_at\", \"published_at\", \"supersedes_document_id\", \"created_at\", \"updated_at\")\nVALUES ('a1200000-0000-4000-8000-000000000004', 'a1100000-0000-4000-8000-000000000004', 'v1.9', '개인정보처리방침', '회원가입 및 서비스 이용에 필요한 개인정보 수집·이용 동의예요.', '개인정보처리방침\n\n아이위(IWI)(대표 김봉목, 이하 “회사”)는 팀밋(Teameet) 이용자의 개인정보를 중요하게 생각하며, 개인정보 보호 관련 법령을 준수하기 위해 다음과 같이 개인정보처리방침을 수립·공개합니다.\n\n1. 개인정보의 처리 목적\n\n회사는 다음의 목적을 위해 개인정보를 처리합니다.\n\n1. 회원가입 및 계정 관리\n2. 팀 생성 및 팀 가입 서비스 제공\n3. 경기, 매칭, 용병, 모임 서비스 제공\n4. 대회 신청 및 참가 관리\n5. 참가비 입금 확인 및 환불 처리\n6. 문의 및 신고 처리\n7. 노쇼, 지각, 비매너 행위 확인 및 제재 관리\n8. 서비스 개선 및 통계 분석\n9. 이벤트, 대회, 제휴 혜택 안내\n10. 부정 이용 방지 및 서비스 보안(인증번호 발송 남용 방지, 반복된 로그인 시도 제한, 비정상 접속 차단 등)\n\n2. 처리하는 개인정보 항목\n\n회원가입 시:\n이름, 이메일, 휴대전화번호, 비밀번호, 생년월일, 성별, 만 14세 이상 여부\n\n로그인 수단 연결 시:\n카카오·Apple 회원번호(이용자 식별값), 이메일, 비밀번호(암호화한 값), 로그인 수단 연결·해제 이력\n\n프로필 및 팀 기능 이용 시:\n닉네임, 프로필 이미지, 활동 지역, 종목, 포지션, 실력 레벨, 팀명, 팀 소개, 팀 가입 및 탈퇴 이력, 팀 내 경기(자체전)의 팀 편성과 득점·어시스트 기록\n\n경기 및 대회 신청 시:\n이름, 연락처, 생년월일, 성별, 팀명, 참가 종목, 포지션, 선출·비선출 여부, 참가 신청 내역\n\n참가비 입금 및 환불 처리 시:\n입금자명, 입금 여부, 입금 일시, 환불 계좌정보, 예금주명\n\n문의 및 신고 처리 시:\n이름, 연락처, 이메일, 문의 내용, 신고 내용, 첨부 자료\n\n광고성 정보 수신 동의(선택) 시:\n동의 여부, 동의 일시, 동의 방법(회원가입 화면 또는 알림 설정)\n\n서비스 이용 과정에서 자동 생성되는 정보:\n접속 IP, 쿠키, 서비스 이용 기록, 푸시 알림 열람 기록(열람 일시), 일별 활동 기록(서비스를 이용한 날짜), 접속 로그(접속 시각, 요청한 주소, 이전에 보던 주소 포함), 기기 정보, 브라우저 정보, 운영체제 정보, 불량 이용 기록\n\n부정 이용 방지를 위해 자동 생성되는 정보:\n휴대전화 인증번호 발송 횟수, 로그인 시도 결과. 인증번호를 받는 휴대전화번호, 로그인에 입력한 이메일, 접속 IP는 회사만 아는 비밀값을 섞어 원래 값으로 되돌릴 수 없는 값(해시)으로 바꾸어 기록합니다.\n\n3. 개인정보의 보유 및 이용 기간\n\n회사는 개인정보 수집 및 이용 목적이 달성된 후 해당 정보를 지체 없이 파기합니다.\n\n다만 다음의 경우 일정 기간 보관할 수 있습니다.\n\n회원 정보:\n회원 탈퇴 시까지. 단, 부정 이용 방지 및 분쟁 대응을 위해 탈퇴 후 최대 1년간 보관 가능\n\n로그인 수단 연결·해제 이력:\n회원 탈퇴 시까지(탈퇴 신청 후 30일의 유예기간이 지나면 7. 개인정보의 파기 절차 및 방법에 따라 파기)\n\n대회 및 경기 참가 정보:\n대회 또는 경기 종료 후 최대 3년\n\n팀 내 경기(자체전) 기록:\n팀장·매니저가 기록을 삭제하거나 팀이 삭제될 때까지\n\n결제 및 환불 관련 정보:\n관련 법령상 보관 기간 또는 회계 처리 목적상 필요한 기간\n\n문의 및 신고 처리 기록:\n처리 완료 후 최대 3년\n\n부정 이용 및 제재 기록:\n서비스 질서 유지 및 재가입 방지를 위해 최대 3년\n\n인증번호 발송 횟수와 로그인 시도 기록:\n기록한 날부터 30일\n\n서비스 접속 기록(웹 서버 접속 로그):\n기록한 날부터 90일. 보관 기간이 지나면 자동으로 삭제하며, 삭제가 끝나기까지 2일 정도 더 걸릴 수 있습니다.\n\n웹 방화벽이 차단하거나 점검 대상으로 표시한 요청의 기록:\n기록한 날부터 30일\n\n접속·이용 기록(일별 활동 기록):\n기록한 날부터 90일이 지나면 파기합니다. 날짜별 합계 숫자는 개인을 알아볼 수 없어 계속 보관합니다.\n\n4. 만 14세 미만 아동의 개인정보 처리\n\n회사는 원칙적으로 만 14세 미만 아동의 회원가입 및 서비스 이용을 허용하지 않습니다.\n\n만 14세 미만 아동이 법정대리인 동의 없이 가입한 사실이 확인되는 경우 해당 계정을 제한하거나 삭제할 수 있습니다.\n\n5. 개인정보의 제3자 제공\n\n회사는 이용자의 개인정보를 원칙적으로 외부에 제공하지 않습니다.\n\n다만 이용자가 사전에 동의한 경우, 법령에 따른 요청이 있는 경우, 대회 운영 및 안전관리를 위해 필요한 범위에서 동의를 받은 경우에는 개인정보를 제공할 수 있습니다.\n\n6. 개인정보 처리업무의 위탁\n\n회사는 원활한 서비스 제공을 위해 다음과 같이 개인정보 처리업무를 위탁하고 있습니다.\n\n솔라피 주식회사(SOLAPI):\n휴대전화 인증번호 문자 발송, 카카오 알림톡 발송(휴대전화번호, 경기 안내 내용)\n\n주식회사 카카오:\n카카오 알림톡 전달(휴대전화번호, 경기 안내 내용)\n\nAmazon Web Services Korea LLC:\n서버·데이터베이스 운영과 접속 기록·백업 보관(서울 리전), 인증 메일 발송(Amazon SES), 서비스 접속 전달(Amazon CloudFront), 웹 방화벽 운영(AWS WAF)\n\nGoogle LLC:\nAndroid 앱 알림 전송(Firebase Cloud Messaging), 서비스 이용 통계 분석(Google Analytics)\n\nApple Inc.:\niOS 앱 알림 전송(Apple Push Notification service)\n\nSlack Technologies, LLC:\n새 문의가 접수되었음을 운영자에게 알리는 업무(문의 유형과 제목)\n\n수탁자는 위탁받은 업무 범위에서만 개인정보를 처리하며, 회원 탈퇴 또는 위탁 계약 종료 시까지 보유·이용합니다. 결제 및 입금 확인, 고객 문의 관리, 대회 운영 보조, 사진 및 영상 촬영·편집 업무를 외부에 위탁하는 경우에도 수탁자와 위탁 업무 내용을 본 방침을 통하여 공개합니다. 위탁 업무의 내용이나 수탁자가 바뀌면 지체 없이 본 방침을 통하여 공개합니다.\n\n국외에 있는 수탁자에 관한 사항은 16. 쿠키와 개인정보의 국외 이전에서 안내합니다.\n\n7. 개인정보의 파기 절차 및 방법\n\n회원이 탈퇴를 요청하면 30일의 유예기간 동안 계정을 삭제하지 않고 보관합니다. 유예기간에는 회원이 직접 로그인해 탈퇴 신청을 철회하거나, 고객센터를 통해 계정 복구를 요청할 수 있습니다. 철회하면 계정을 다시 이용할 수 있으나, 탈퇴 신청 때 정리된 팀 소속과 참가 명단은 자동으로 되돌아오지 않습니다. 유예기간에는 해당 계정에 등록된 이메일과 휴대전화번호로 새로 가입할 수 없습니다. 유예기간이 지나면 계정과 개인정보를 지체 없이 파기합니다. 다만 3. 개인정보의 보유 및 이용 기간에 따라 보관이 필요한 정보는 해당 기간 동안 보관한 뒤 파기합니다.\n\n전자적 파일 형태의 개인정보는 복구 및 재생이 불가능한 방법으로 삭제합니다.\n\n종이 문서 형태의 개인정보는 분쇄하거나 소각하여 파기합니다.\n\n8. 이용자의 권리\n\n이용자는 언제든지 개인정보 열람, 정정, 삭제, 처리정지, 동의 철회, 회원 탈퇴를 요청할 수 있습니다.\n\n회사는 이용자의 요청을 확인한 후 관련 법령에 따라 지체 없이 조치합니다.\n\n이벤트, 대회, 제휴 혜택 안내와 같은 광고성 정보의 수신 동의는 선택이며, 동의하지 않아도 서비스를 이용할 수 있습니다. 동의는 회원가입 화면 또는 내 정보 > 알림 설정에서 할 수 있고, 철회는 내 정보 > 알림 설정에서 언제든 할 수 있습니다. 회사는 동의한 이용자에게 2년마다 수신 동의 여부를 다시 알립니다.\n\n9. 개인정보의 안전성 확보조치\n\n회사는 개인정보 접근 권한 관리, 개인정보 처리 담당자 최소화, 비밀번호 암호화, 보안 조치, 접속 기록 보관 및 점검 등 필요한 안전성 확보조치를 시행합니다.\n\n관리자가 회원 지원을 위해 회원 화면을 확인할 때에는 조회 사유를 기록하고, 10분 동안 조회만 할 수 있으며, 조회의 시작과 종료 기록을 보관합니다.\n\n10. 개인정보 보호책임자\n\n성명: 김봉목\n직책: 대표\n이메일: teameetsports@naver.com\n\n회사명: 아이위(IWI)\n대표자: 김봉목\n사업자등록번호: 759-31-01615\n주소: 경기도 평택시 탄현1로 108, 105호(서정동)\n\n11. Android 앱에서의 개인정보 처리\n\nAndroid 앱은 teameet.co.kr 서비스를 WebView로 제공하며 로그인 세션을 위한 쿠키와 서비스 이용 기록을 처리합니다.\n\n이용자가 앱에서 알림 수신에 명시적으로 동의하면 Firebase Cloud Messaging 알림 전송을 위해 앱 설치 식별자, FCM 토큰, 앱 버전, 기기 제조사·모델 정보를 처리합니다. 로그아웃하면 서버에서 해당 계정의 푸시 등록을 해제하며, 재로그인 시 알림 설정을 복원하기 위해 기기의 알림 동의와 FCM 토큰은 유지합니다. 알림 동의를 철회하거나 시스템 알림 권한을 철회하면 기기에 저장한 토큰을 지우고 Firebase에 토큰 삭제를 요청합니다. Firebase Cloud Messaging 제공 과정에서는 Google이 수탁자로서 관련 정보를 처리할 수 있습니다.\n\n이용자가 현재 위치 기능을 직접 실행한 경우에만 Android의 대략적 위치 권한을 요청합니다. 제공된 좌표는 가까운 지역을 확인하기 위해 회사 서버로 전송되고, 현재 날씨 제공을 위해 Open-Meteo에 전송될 수 있습니다. 위치 권한을 거부해도 위치 기반 편의 기능을 제외한 서비스는 이용할 수 있습니다.\n\n사진·파일은 이용자가 파일 선택기를 직접 실행하고 제출한 경우에만 업로드됩니다. 앱은 기기 저장소 전체를 조회하는 권한을 요청하지 않습니다.\n\n계정 삭제는 앱의 설정 > 회원 탈퇴에서 직접 진행하거나 https://teameet.co.kr/account-deletion 에서 요청할 수 있습니다. 법령상 보관 의무가 있는 정보를 제외한 계정 연결 정보는 처리 목적이 끝난 뒤 파기합니다.\n\n시행일: 2026년 7월 1일\n\n12. 채팅 신고와 차단\n\n채팅 신고 시 신고 대상 메시지, 작성자 식별자, 신고 사유와 처리 내역을 문의·신고 처리 목적으로 보관합니다. 채팅 사용자 차단 시 차단한 사용자와 대상 사용자 식별자를 차단 해제 또는 계정 최종 삭제까지 보관합니다. 차단하면 서로의 채팅 메시지와 새 메시지 알림을 받지 않습니다.\n\n13. 카카오 로그인으로 수집하는 정보\n\n카카오 로그인을 통한 회원가입 시 카카오로부터 서비스 회원번호를 제공받아 계정을 관리합니다. 회원가입을 위해 카카오 동의 화면에서 이메일, 이름, 휴대전화번호, 성별, 생년월일(출생 연도·생일)을 필수 제공 항목으로 요청합니다. 이용자가 이 필수 정보 제공에 동의하지 않으면 카카오 회원가입을 완료할 수 없습니다. 이 경우 회원가입 없이 게스트로 서비스를 둘러볼 수 있습니다.\n\n카카오 닉네임과 프로필 이미지는 제공받지 않습니다. 카카오 비밀번호, CI(연계정보), 배송지, 별도의 연령대 정보도 수집하지 않습니다.\n\n이메일과 휴대전화번호는 계정 연락처 등록, 중복 가입 확인 및 기존 계정과 카카오 로그인 연결에 이용합니다. 카카오가 이메일 소유를 확인해 제공한 이메일과 제공된 휴대전화번호는 동일한 값으로 가입·연결할 때 추가 인증번호 입력 없이 처리합니다. 사용자가 다른 휴대전화번호를 직접 입력하거나 기존 번호를 변경하면 해당 번호를 별도로 확인합니다. 카카오 전화번호 제공은 통신사 본인확인이나 CI 인증을 뜻하지 않습니다. 서로 다른 회원의 정보가 충돌하거나 기존 계정 연락처의 소유가 확인되지 않은 경우 자동으로 계정을 연결하지 않습니다.\n\n이름은 참가자 명단과 경기·대회 운영, 성별과 생년월일은 참가 조건 확인 및 연령 계산에 이용합니다. 생일이 음력이거나 출생 연도 또는 생일이 일부만 제공되면 양력 생년월일을 직접 입력하도록 요청할 수 있습니다. 카카오 필수 정보 제공을 거부한 경우에도 게스트로 서비스 둘러보기가 가능합니다.\n\n카카오 로그인을 연결한 회원이 탈퇴를 신청하거나, 탈퇴 유예기간이 지나 계정을 파기하거나, 회사가 계정을 삭제하는 경우 회사는 카카오에 해당 회원의 카카오 회원번호를 전달하여 팀밋과의 연결 해제를 요청합니다.\n\n이용자가 카카오 계정 설정에서 팀밋과의 연결을 해제하는 등 카카오 쪽에서 연결이 해제되었다는 통지를 카카오로부터 받으면, 회사는 그 사실을 기록하고, 회원가입 중 임시로 보관하던 카카오 제공 정보를 삭제합니다.\n\n제공받은 정보와 계정 연결·연락처 확인 이력은 계정 관리 목적으로 보관하며, 회원 탈퇴 시 30일의 유예기간이 지난 후 개인정보처리방침의 파기 절차를 적용합니다. 관련 법령에 따른 보관 의무가 있는 정보는 해당 의무에 필요한 범위와 기간에 한해 보관합니다.\n\n14. 로그인 수단의 연결과 해제\n\n이용자는 하나의 팀밋 계정에 카카오 로그인, Apple 로그인, 이메일·비밀번호 로그인을 연결해 같은 계정으로 로그인할 수 있습니다. 연결한 수단은 설정의 로그인 방법 화면에서 이용자가 직접 해제할 수 있으며, 계정에는 로그인 수단이 한 개 이상 남아 있어야 합니다. 연결과 해제는 로그인한 지 오래되지 않은 본인만 할 수 있고, 연결하거나 해제하면 이용자에게 알림을 보냅니다. 로그인 수단을 해제하면 해제를 요청한 기기를 제외한 다른 기기에서 로그아웃됩니다. 카카오 로그인을 해제하면 회사는 카카오에 해당 회원과 팀밋의 연결 해제를 요청합니다.\n\nApple 로그인으로 가입하거나 연결하면 Apple로부터 서비스 회원번호(이용자 식별값)를 제공받아 계정을 관리합니다. Apple 동의 화면에서 이용자가 허용한 경우 이메일(Apple이 제공하는 비공개 릴레이 주소일 수 있습니다)과, Apple이 최초 인증 때에만 제공하는 이름을 제공받습니다. 이름은 회원가입 중 이름 입력란의 초기값으로만 활용하며 이용자가 확인하고 변경할 수 있습니다. Apple 계정 비밀번호는 수집하지 않습니다. 회원 탈퇴 시 Apple 로그인 연결을 해지하기 위해 Apple이 발급한 인증 갱신 토큰을 암호화하여 보관하고, 해지를 마친 뒤 삭제합니다.\n\n카카오 또는 Apple로 가입한 이용자가 이메일·비밀번호 로그인을 추가하면, 입력한 이메일을 인증번호로 확인한 뒤 계정 이메일을 그 주소로 교체합니다. 비밀번호는 복원할 수 없도록 암호화(해시)한 값만 보관하며 비밀번호 원문은 보관하지 않습니다. 이메일 로그인을 해제하면 보관 중인 비밀번호 해시를 삭제하고, 계정 이메일은 연락처로 계속 보관합니다. 프로필에서 이메일을 변경할 때도 새 주소로 보낸 인증번호로 소유를 확인합니다.\n\n계정 보안과 분쟁 대응을 위해 로그인 수단의 종류, 연결·해제 시각과 처리 결과를 계정 이력으로 보관합니다. 해제한 로그인 수단의 제공자 식별값은 같은 외부 계정을 이용자가 다시 연결할 때 이어서 쓸 수 있도록 해제 후에도 계정과 함께 보관하며, 회원 탈퇴 후에는 7. 개인정보의 파기 절차 및 방법에 따라 파기합니다.\n\n카카오·Apple 로그인이 이미 가입된 다른 계정과 겹쳐 바로 연결되지 못한 경우, 이용자가 원래 계정에 한 번 로그인하면 연결을 이어 갈 수 있도록 해당 소셜 계정의 제공자·회원번호·이메일을 담아 서명한 임시 확인값을 이용자의 브라우저에 최대 30분간 둡니다. 이 값은 서버 데이터베이스에 저장하지 않으며, 연결 대상 계정은 되돌릴 수 없는 형태로만 포함합니다. 창을 닫거나 30분이 지나면 사용할 수 없고, 연결은 이용자가 원래 계정으로 직접 로그인한 경우에만 이루어집니다.\n\n15. 카카오 지도·장소 검색 이용 시 처리되는 정보\n\n경기·대회 장소를 검색하면 이용자가 입력한 검색어가 회사 서버를 거쳐 카카오의 장소 검색 서비스로 전송됩니다. 현재 위치 기능을 실행하면 가까운 지역을 확인하기 위해 위치 좌표가 회사 서버를 거쳐 카카오의 좌표 변환 서비스로 전송됩니다. 이때 이용자의 계정 식별 정보는 함께 전송하지 않습니다. 지도가 표시되는 화면에서는 이용자의 기기가 카카오 지도 서버에 직접 접속하며, 이 과정에서 접속 IP 등 접속 정보가 카카오에 전달될 수 있습니다. 회사는 검색 결과 목록을 저장하지 않으며, 이용자가 선택한 장소의 이름·주소·좌표·카카오 장소 식별값을 해당 경기·대회 정보에 저장하여 지도 표시와 길찾기 연결에 이용합니다.\n\n16. 쿠키와 개인정보의 국외 이전\n\n회사는 로그인 상태 유지와 서비스 이용 통계 분석을 위해 쿠키를 사용합니다. 쿠키는 웹사이트가 이용자의 브라우저에 저장하는 작은 정보 파일입니다. 로그인 쿠키는 로그인 상태를 유지하는 데 쓰이고, 통계 쿠키는 Google Analytics가 방문 횟수와 이용 화면을 집계하는 데 쓰입니다. 이용자는 브라우저 설정에서 쿠키 저장을 거부하거나 저장된 쿠키를 삭제할 수 있습니다. 로그인 쿠키를 거부하면 로그인이 필요한 기능을 이용할 수 없고, 통계 쿠키를 거부해도 서비스 이용에는 제한이 없습니다.\n\n회사는 서비스 제공을 위해 다음과 같이 개인정보를 국외로 이전합니다. 이전은 서비스를 이용할 때 네트워크를 통해 수시로 이루어집니다.\n\nGoogle LLC(미국, 개인정보 문의: https://policies.google.com/privacy):\n서비스 이용 통계 분석(Google Analytics) — 쿠키 식별값, 회원 식별값(가명 처리된 번호), 방문한 화면 주소, 서비스 이용 기록, 기기·브라우저 정보, 접속 IP. 보유 기간: 이벤트 데이터 2개월, 사용자 데이터 14개월(새 이용 기록이 생기면 그때부터 다시 계산)\nAndroid 앱 알림 전송(Firebase Cloud Messaging) — 앱 설치 식별자, FCM 토큰, 기기 정보, 알림 내용. 보유 기간: 알림 동의 철회 또는 회원 탈퇴 시까지\n\nApple Inc.(미국, 개인정보 문의: https://www.apple.com/legal/privacy/contact/):\niOS 앱 알림 전송(Apple Push Notification service) — 기기 알림 토큰, 알림 내용. 보유 기간: 알림 해제 또는 회원 탈퇴 시까지\n\nSlack Technologies, LLC(미국, 개인정보 문의: https://slack.com/trust/privacy/privacy-policy):\n새 문의 접수 알림 — 문의 유형과 제목. 보유 기간: 회사가 운영 채널에서 해당 알림을 삭제할 때까지\n\nAmazon Web Services Korea LLC(개인정보 문의: https://aws.amazon.com/privacy/):\n서비스 접속 전달(Amazon CloudFront) — 접속 IP, 요청한 주소 등 접속 정보. 서버와 데이터베이스는 서울 리전에 두며, 접속 전달 과정에서 이용자와 가까운 국외 접속 거점을 거칠 수 있습니다.\n웹 방화벽 기록 보관(AWS WAF, 미국 버지니아 북부 리전) — 웹 방화벽이 차단하거나 점검 대상으로 표시한 요청의 접속 IP, 접속 국가, 요청한 주소와 요청 정보(브라우저 정보 등). 보유 기간: 기록한 날부터 30일\n\n이용자는 브라우저 설정에서 통계 쿠키를 거부해 Google Analytics로의 이전을 거부할 수 있고, 앱 알림 동의를 철회하면 알림 전송을 위한 이전이 중단됩니다. 문의 접수 알림, 서비스 접속 전달과 웹 방화벽 기록은 서비스 제공과 보안에 필요하여 따로 거부할 수 없으며, 이전을 원하지 않으면 회원 탈퇴를 요청할 수 있습니다.\n\n17. 개인정보처리방침의 변경\n\n이 개인정보처리방침은 2026년 12월 20일부터 적용됩니다. 처리하는 개인정보의 항목이나 처리 목적처럼 이용자의 권리에 중요한 영향을 주는 내용이 바뀌면 시행 전 또는 시행과 동시에 바뀌기 전과 후를 비교해 서비스 공지로 안내합니다. 이전 개인정보처리방침은 고객센터에 요청하면 확인할 수 있습니다.\n\n최종 변경일: 2026년 12월 20일', '95238fb00e8e9ba24952cc0eef5d1a5a5b907747fc8770fa3bfccd10297b127a', '부정 이용 방지 처리 목적, 인증번호 발송 횟수·로그인 시도 기록(해시) 30일, 서비스 접속 기록 90일, 웹 방화벽 기록 30일(미국 리전) 보관 추가, 알림·CRM 반영: 통계 분석(GA)에 회원 식별값(가명 처리된 번호), 카카오 알림톡 발송 위탁(솔라피·카카오), 광고성 정보 수신 동의(선택), 일별 활동 기록 90일, 푸시 알림 열람 기록 추가', false, 'published'::\"V1TermsDocumentStatus\", ('2026-12-19T15:00:00.000Z'::timestamptz AT TIME ZONE 'UTC'), (CURRENT_TIMESTAMP AT TIME ZONE 'UTC'), 'a1190000-0000-4000-8000-000000000004', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)\nON CONFLICT (\"policy_id\", \"version\") DO NOTHING",
    reason: "Privacy v1.9 draft 2026-11-30, extended 2026-12-20 for Task 20261219 (effective date 2026-12-20 set by user decision; reconsent and legal review pending user decision): inserts only the new immutable privacy_policy v1.9 row (abuse-prevention purpose, keyed-hash SMS send counts and login attempts kept 30 days, web server access logs kept 90 days, edge WAF records kept 30 days in us-east-1; plus the notification and CRM disclosures: pseudonymous member id sent to Google Analytics, KakaoTalk Alimtalk consignment to Solapi and Kakao, optional marketing consent records, daily activity records kept 90 days, push-open records) with ON CONFLICT DO NOTHING. effective_at is 2026-12-20 00:00 KST (2026-12-19T15:00:00.000Z, stored as UTC wall-clock time independent of the session TimeZone), the date the body names. Earlier legal history (v1.1-v1.8) is retained; requires_reconsent=false, so sessions, old app instances and the reconsent gate are unaffected. signup_privacy is unchanged.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261220100000_privacy_policy_v19_logs_and_notifications/migration.sql",
    statement: "DO $privacy_v19_guard$ BEGIN\n IF NOT EXISTS (SELECT 1 FROM \"v1_managed_terms_documents\" WHERE \"id\" = 'a1200000-0000-4000-8000-000000000004' AND \"policy_id\" = 'a1100000-0000-4000-8000-000000000004' AND \"version\" = 'v1.9' AND \"title\" = '개인정보처리방침' AND \"subtitle\" = '회원가입 및 서비스 이용에 필요한 개인정보 수집·이용 동의예요.' AND \"change_summary\" = '부정 이용 방지 처리 목적, 인증번호 발송 횟수·로그인 시도 기록(해시) 30일, 서비스 접속 기록 90일, 웹 방화벽 기록 30일(미국 리전) 보관 추가, 알림·CRM 반영: 통계 분석(GA)에 회원 식별값(가명 처리된 번호), 카카오 알림톡 발송 위탁(솔라피·카카오), 광고성 정보 수신 동의(선택), 일별 활동 기록 90일, 푸시 알림 열람 기록 추가' AND \"content_hash\" = '95238fb00e8e9ba24952cc0eef5d1a5a5b907747fc8770fa3bfccd10297b127a' AND md5(\"content\") = 'ff2480c2dfe2364ef4e863676245928b' AND \"requires_reconsent\" = false AND \"status\" = 'published' AND \"effective_at\" = ('2026-12-19T15:00:00.000Z'::timestamptz AT TIME ZONE 'UTC') AND \"published_at\" IS NOT NULL AND \"supersedes_document_id\" = 'a1190000-0000-4000-8000-000000000004') THEN RAISE EXCEPTION 'Privacy v1.9 canonical document conflict' USING ERRCODE = '23514'; END IF;\nEND $privacy_v19_guard$",
    reason: "Privacy v1.9 draft: read-only canonical-document guard verifying the exact id/version/body digest (sha256 and md5), metadata, effective_at and predecessor (v1.8). It raises on a conflicting pre-existing row rather than rewriting legal history; no data or schema change.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261122090000_privacy_policy_v18_signup_privacy_v14/migration.sql",
    statement: "INSERT INTO \"v1_managed_terms_documents\" (\"id\", \"policy_id\", \"version\", \"title\", \"subtitle\", \"content\", \"content_hash\", \"change_summary\", \"requires_reconsent\", \"status\", \"effective_at\", \"published_at\", \"supersedes_document_id\", \"created_at\", \"updated_at\")\nVALUES ('a1190000-0000-4000-8000-000000000004', 'a1100000-0000-4000-8000-000000000004', 'v1.8', '개인정보처리방침', '회원가입 및 서비스 이용에 필요한 개인정보 수집·이용 동의예요.', '개인정보처리방침\n\n아이위(IWI)(대표 김봉목, 이하 “회사”)는 팀밋(Teameet) 이용자의 개인정보를 중요하게 생각하며, 개인정보 보호 관련 법령을 준수하기 위해 다음과 같이 개인정보처리방침을 수립·공개합니다.\n\n1. 개인정보의 처리 목적\n\n회사는 다음의 목적을 위해 개인정보를 처리합니다.\n\n1. 회원가입 및 계정 관리\n2. 팀 생성 및 팀 가입 서비스 제공\n3. 경기, 매칭, 용병, 모임 서비스 제공\n4. 대회 신청 및 참가 관리\n5. 참가비 입금 확인 및 환불 처리\n6. 문의 및 신고 처리\n7. 노쇼, 지각, 비매너 행위 확인 및 제재 관리\n8. 서비스 개선 및 통계 분석\n9. 이벤트, 대회, 제휴 혜택 안내\n\n2. 처리하는 개인정보 항목\n\n회원가입 시:\n이름, 이메일, 휴대전화번호, 비밀번호, 생년월일, 성별, 만 14세 이상 여부\n\n로그인 수단 연결 시:\n카카오·Apple 회원번호(이용자 식별값), 이메일, 비밀번호(암호화한 값), 로그인 수단 연결·해제 이력\n\n프로필 및 팀 기능 이용 시:\n닉네임, 프로필 이미지, 활동 지역, 종목, 포지션, 실력 레벨, 팀명, 팀 소개, 팀 가입 및 탈퇴 이력, 팀 내 경기(자체전)의 팀 편성과 득점·어시스트 기록\n\n경기 및 대회 신청 시:\n이름, 연락처, 생년월일, 성별, 팀명, 참가 종목, 포지션, 선출·비선출 여부, 참가 신청 내역\n\n참가비 입금 및 환불 처리 시:\n입금자명, 입금 여부, 입금 일시, 환불 계좌정보, 예금주명\n\n문의 및 신고 처리 시:\n이름, 연락처, 이메일, 문의 내용, 신고 내용, 첨부 자료\n\n서비스 이용 과정에서 자동 생성되는 정보:\n접속 IP, 쿠키, 서비스 이용 기록, 접속 로그, 기기 정보, 브라우저 정보, 운영체제 정보, 불량 이용 기록\n\n3. 개인정보의 보유 및 이용 기간\n\n회사는 개인정보 수집 및 이용 목적이 달성된 후 해당 정보를 지체 없이 파기합니다.\n\n다만 다음의 경우 일정 기간 보관할 수 있습니다.\n\n회원 정보:\n회원 탈퇴 시까지. 단, 부정 이용 방지 및 분쟁 대응을 위해 탈퇴 후 최대 1년간 보관 가능\n\n로그인 수단 연결·해제 이력:\n회원 탈퇴 시까지(탈퇴 신청 후 30일의 유예기간이 지나면 7. 개인정보의 파기 절차 및 방법에 따라 파기)\n\n대회 및 경기 참가 정보:\n대회 또는 경기 종료 후 최대 3년\n\n팀 내 경기(자체전) 기록:\n팀장·매니저가 기록을 삭제하거나 팀이 삭제될 때까지\n\n결제 및 환불 관련 정보:\n관련 법령상 보관 기간 또는 회계 처리 목적상 필요한 기간\n\n문의 및 신고 처리 기록:\n처리 완료 후 최대 3년\n\n부정 이용 및 제재 기록:\n서비스 질서 유지 및 재가입 방지를 위해 최대 3년\n\n4. 만 14세 미만 아동의 개인정보 처리\n\n회사는 원칙적으로 만 14세 미만 아동의 회원가입 및 서비스 이용을 허용하지 않습니다.\n\n만 14세 미만 아동이 법정대리인 동의 없이 가입한 사실이 확인되는 경우 해당 계정을 제한하거나 삭제할 수 있습니다.\n\n5. 개인정보의 제3자 제공\n\n회사는 이용자의 개인정보를 원칙적으로 외부에 제공하지 않습니다.\n\n다만 이용자가 사전에 동의한 경우, 법령에 따른 요청이 있는 경우, 대회 운영 및 안전관리를 위해 필요한 범위에서 동의를 받은 경우에는 개인정보를 제공할 수 있습니다.\n\n6. 개인정보 처리업무의 위탁\n\n회사는 원활한 서비스 제공을 위해 다음과 같이 개인정보 처리업무를 위탁하고 있습니다.\n\n솔라피 주식회사(SOLAPI):\n휴대전화 인증번호 문자 발송\n\nAmazon Web Services Korea LLC:\n서버·데이터베이스 운영(서울 리전), 인증 메일 발송(Amazon SES), 서비스 접속 전달(Amazon CloudFront)\n\nGoogle LLC:\nAndroid 앱 알림 전송(Firebase Cloud Messaging), 서비스 이용 통계 분석(Google Analytics)\n\nApple Inc.:\niOS 앱 알림 전송(Apple Push Notification service)\n\nSlack Technologies, LLC:\n새 문의가 접수되었음을 운영자에게 알리는 업무(문의 유형과 제목)\n\n수탁자는 위탁받은 업무 범위에서만 개인정보를 처리하며, 회원 탈퇴 또는 위탁 계약 종료 시까지 보유·이용합니다. 결제 및 입금 확인, 고객 문의 관리, 대회 운영 보조, 사진 및 영상 촬영·편집 업무를 외부에 위탁하는 경우에도 수탁자와 위탁 업무 내용을 본 방침을 통하여 공개합니다. 위탁 업무의 내용이나 수탁자가 바뀌면 지체 없이 본 방침을 통하여 공개합니다.\n\n국외에 있는 수탁자에 관한 사항은 16. 쿠키와 개인정보의 국외 이전에서 안내합니다.\n\n7. 개인정보의 파기 절차 및 방법\n\n회원이 탈퇴를 요청하면 30일의 유예기간 동안 계정을 삭제하지 않고 보관합니다. 유예기간에는 회원이 직접 로그인해 탈퇴 신청을 철회하거나, 고객센터를 통해 계정 복구를 요청할 수 있습니다. 철회하면 계정을 다시 이용할 수 있으나, 탈퇴 신청 때 정리된 팀 소속과 참가 명단은 자동으로 되돌아오지 않습니다. 유예기간에는 해당 계정에 등록된 이메일과 휴대전화번호로 새로 가입할 수 없습니다. 유예기간이 지나면 계정과 개인정보를 지체 없이 파기합니다. 다만 3. 개인정보의 보유 및 이용 기간에 따라 보관이 필요한 정보는 해당 기간 동안 보관한 뒤 파기합니다.\n\n전자적 파일 형태의 개인정보는 복구 및 재생이 불가능한 방법으로 삭제합니다.\n\n종이 문서 형태의 개인정보는 분쇄하거나 소각하여 파기합니다.\n\n8. 이용자의 권리\n\n이용자는 언제든지 개인정보 열람, 정정, 삭제, 처리정지, 동의 철회, 회원 탈퇴를 요청할 수 있습니다.\n\n회사는 이용자의 요청을 확인한 후 관련 법령에 따라 지체 없이 조치합니다.\n\n9. 개인정보의 안전성 확보조치\n\n회사는 개인정보 접근 권한 관리, 개인정보 처리 담당자 최소화, 비밀번호 암호화, 보안 조치, 접속 기록 보관 및 점검 등 필요한 안전성 확보조치를 시행합니다.\n\n관리자가 회원 지원을 위해 회원 화면을 확인할 때에는 조회 사유를 기록하고, 10분 동안 조회만 할 수 있으며, 조회의 시작과 종료 기록을 보관합니다.\n\n10. 개인정보 보호책임자\n\n성명: 김봉목\n직책: 대표\n이메일: teameetsports@naver.com\n\n회사명: 아이위(IWI)\n대표자: 김봉목\n사업자등록번호: 759-31-01615\n주소: 경기도 평택시 탄현1로 108, 105호(서정동)\n\n11. Android 앱에서의 개인정보 처리\n\nAndroid 앱은 teameet.co.kr 서비스를 WebView로 제공하며 로그인 세션을 위한 쿠키와 서비스 이용 기록을 처리합니다.\n\n이용자가 앱에서 알림 수신에 명시적으로 동의하면 Firebase Cloud Messaging 알림 전송을 위해 앱 설치 식별자, FCM 토큰, 앱 버전, 기기 제조사·모델 정보를 처리합니다. 로그아웃하면 서버에서 해당 계정의 푸시 등록을 해제하며, 재로그인 시 알림 설정을 복원하기 위해 기기의 알림 동의와 FCM 토큰은 유지합니다. 알림 동의를 철회하거나 시스템 알림 권한을 철회하면 기기에 저장한 토큰을 지우고 Firebase에 토큰 삭제를 요청합니다. Firebase Cloud Messaging 제공 과정에서는 Google이 수탁자로서 관련 정보를 처리할 수 있습니다.\n\n이용자가 현재 위치 기능을 직접 실행한 경우에만 Android의 대략적 위치 권한을 요청합니다. 제공된 좌표는 가까운 지역을 확인하기 위해 회사 서버로 전송되고, 현재 날씨 제공을 위해 Open-Meteo에 전송될 수 있습니다. 위치 권한을 거부해도 위치 기반 편의 기능을 제외한 서비스는 이용할 수 있습니다.\n\n사진·파일은 이용자가 파일 선택기를 직접 실행하고 제출한 경우에만 업로드됩니다. 앱은 기기 저장소 전체를 조회하는 권한을 요청하지 않습니다.\n\n계정 삭제는 앱의 설정 > 회원 탈퇴에서 직접 진행하거나 https://teameet.co.kr/account-deletion 에서 요청할 수 있습니다. 법령상 보관 의무가 있는 정보를 제외한 계정 연결 정보는 처리 목적이 끝난 뒤 파기합니다.\n\n시행일: 2026년 7월 1일\n\n12. 채팅 신고와 차단\n\n채팅 신고 시 신고 대상 메시지, 작성자 식별자, 신고 사유와 처리 내역을 문의·신고 처리 목적으로 보관합니다. 채팅 사용자 차단 시 차단한 사용자와 대상 사용자 식별자를 차단 해제 또는 계정 최종 삭제까지 보관합니다. 차단하면 서로의 채팅 메시지와 새 메시지 알림을 받지 않습니다.\n\n13. 카카오 로그인으로 수집하는 정보\n\n카카오 로그인을 통한 회원가입 시 카카오로부터 서비스 회원번호를 제공받아 계정을 관리합니다. 회원가입을 위해 카카오 동의 화면에서 이메일, 이름, 휴대전화번호, 성별, 생년월일(출생 연도·생일)을 필수 제공 항목으로 요청합니다. 이용자가 이 필수 정보 제공에 동의하지 않으면 카카오 회원가입을 완료할 수 없습니다. 이 경우 회원가입 없이 게스트로 서비스를 둘러볼 수 있습니다.\n\n카카오 닉네임과 프로필 이미지는 제공받지 않습니다. 카카오 비밀번호, CI(연계정보), 배송지, 별도의 연령대 정보도 수집하지 않습니다.\n\n이메일과 휴대전화번호는 계정 연락처 등록, 중복 가입 확인 및 기존 계정과 카카오 로그인 연결에 이용합니다. 카카오가 이메일 소유를 확인해 제공한 이메일과 제공된 휴대전화번호는 동일한 값으로 가입·연결할 때 추가 인증번호 입력 없이 처리합니다. 사용자가 다른 휴대전화번호를 직접 입력하거나 기존 번호를 변경하면 해당 번호를 별도로 확인합니다. 카카오 전화번호 제공은 통신사 본인확인이나 CI 인증을 뜻하지 않습니다. 서로 다른 회원의 정보가 충돌하거나 기존 계정 연락처의 소유가 확인되지 않은 경우 자동으로 계정을 연결하지 않습니다.\n\n이름은 참가자 명단과 경기·대회 운영, 성별과 생년월일은 참가 조건 확인 및 연령 계산에 이용합니다. 생일이 음력이거나 출생 연도 또는 생일이 일부만 제공되면 양력 생년월일을 직접 입력하도록 요청할 수 있습니다. 카카오 필수 정보 제공을 거부한 경우에도 게스트로 서비스 둘러보기가 가능합니다.\n\n카카오 로그인을 연결한 회원이 탈퇴를 신청하거나, 탈퇴 유예기간이 지나 계정을 파기하거나, 회사가 계정을 삭제하는 경우 회사는 카카오에 해당 회원의 카카오 회원번호를 전달하여 팀밋과의 연결 해제를 요청합니다.\n\n이용자가 카카오 계정 설정에서 팀밋과의 연결을 해제하는 등 카카오 쪽에서 연결이 해제되었다는 통지를 카카오로부터 받으면, 회사는 그 사실을 기록하고, 회원가입 중 임시로 보관하던 카카오 제공 정보를 삭제합니다.\n\n제공받은 정보와 계정 연결·연락처 확인 이력은 계정 관리 목적으로 보관하며, 회원 탈퇴 시 30일의 유예기간이 지난 후 개인정보처리방침의 파기 절차를 적용합니다. 관련 법령에 따른 보관 의무가 있는 정보는 해당 의무에 필요한 범위와 기간에 한해 보관합니다.\n\n14. 로그인 수단의 연결과 해제\n\n이용자는 하나의 팀밋 계정에 카카오 로그인, Apple 로그인, 이메일·비밀번호 로그인을 연결해 같은 계정으로 로그인할 수 있습니다. 연결한 수단은 설정의 로그인 방법 화면에서 이용자가 직접 해제할 수 있으며, 계정에는 로그인 수단이 한 개 이상 남아 있어야 합니다. 연결과 해제는 로그인한 지 오래되지 않은 본인만 할 수 있고, 연결하거나 해제하면 이용자에게 알림을 보냅니다. 로그인 수단을 해제하면 해제를 요청한 기기를 제외한 다른 기기에서 로그아웃됩니다. 카카오 로그인을 해제하면 회사는 카카오에 해당 회원과 팀밋의 연결 해제를 요청합니다.\n\nApple 로그인으로 가입하거나 연결하면 Apple로부터 서비스 회원번호(이용자 식별값)를 제공받아 계정을 관리합니다. Apple 동의 화면에서 이용자가 허용한 경우 이메일(Apple이 제공하는 비공개 릴레이 주소일 수 있습니다)과, Apple이 최초 인증 때에만 제공하는 이름을 제공받습니다. 이름은 회원가입 중 이름 입력란의 초기값으로만 활용하며 이용자가 확인하고 변경할 수 있습니다. Apple 계정 비밀번호는 수집하지 않습니다. 회원 탈퇴 시 Apple 로그인 연결을 해지하기 위해 Apple이 발급한 인증 갱신 토큰을 암호화하여 보관하고, 해지를 마친 뒤 삭제합니다.\n\n카카오 또는 Apple로 가입한 이용자가 이메일·비밀번호 로그인을 추가하면, 입력한 이메일을 인증번호로 확인한 뒤 계정 이메일을 그 주소로 교체합니다. 비밀번호는 복원할 수 없도록 암호화(해시)한 값만 보관하며 비밀번호 원문은 보관하지 않습니다. 이메일 로그인을 해제하면 보관 중인 비밀번호 해시를 삭제하고, 계정 이메일은 연락처로 계속 보관합니다. 프로필에서 이메일을 변경할 때도 새 주소로 보낸 인증번호로 소유를 확인합니다.\n\n계정 보안과 분쟁 대응을 위해 로그인 수단의 종류, 연결·해제 시각과 처리 결과를 계정 이력으로 보관합니다. 해제한 로그인 수단의 제공자 식별값은 같은 외부 계정을 이용자가 다시 연결할 때 이어서 쓸 수 있도록 해제 후에도 계정과 함께 보관하며, 회원 탈퇴 후에는 7. 개인정보의 파기 절차 및 방법에 따라 파기합니다.\n\n카카오·Apple 로그인이 이미 가입된 다른 계정과 겹쳐 바로 연결되지 못한 경우, 이용자가 원래 계정에 한 번 로그인하면 연결을 이어 갈 수 있도록 해당 소셜 계정의 제공자·회원번호·이메일을 담아 서명한 임시 확인값을 이용자의 브라우저에 최대 30분간 둡니다. 이 값은 서버 데이터베이스에 저장하지 않으며, 연결 대상 계정은 되돌릴 수 없는 형태로만 포함합니다. 창을 닫거나 30분이 지나면 사용할 수 없고, 연결은 이용자가 원래 계정으로 직접 로그인한 경우에만 이루어집니다.\n\n15. 카카오 지도·장소 검색 이용 시 처리되는 정보\n\n경기·대회 장소를 검색하면 이용자가 입력한 검색어가 회사 서버를 거쳐 카카오의 장소 검색 서비스로 전송됩니다. 현재 위치 기능을 실행하면 가까운 지역을 확인하기 위해 위치 좌표가 회사 서버를 거쳐 카카오의 좌표 변환 서비스로 전송됩니다. 이때 이용자의 계정 식별 정보는 함께 전송하지 않습니다. 지도가 표시되는 화면에서는 이용자의 기기가 카카오 지도 서버에 직접 접속하며, 이 과정에서 접속 IP 등 접속 정보가 카카오에 전달될 수 있습니다. 회사는 검색 결과 목록을 저장하지 않으며, 이용자가 선택한 장소의 이름·주소·좌표·카카오 장소 식별값을 해당 경기·대회 정보에 저장하여 지도 표시와 길찾기 연결에 이용합니다.\n\n16. 쿠키와 개인정보의 국외 이전\n\n회사는 로그인 상태 유지와 서비스 이용 통계 분석을 위해 쿠키를 사용합니다. 쿠키는 웹사이트가 이용자의 브라우저에 저장하는 작은 정보 파일입니다. 로그인 쿠키는 로그인 상태를 유지하는 데 쓰이고, 통계 쿠키는 Google Analytics가 방문 횟수와 이용 화면을 집계하는 데 쓰입니다. 이용자는 브라우저 설정에서 쿠키 저장을 거부하거나 저장된 쿠키를 삭제할 수 있습니다. 로그인 쿠키를 거부하면 로그인이 필요한 기능을 이용할 수 없고, 통계 쿠키를 거부해도 서비스 이용에는 제한이 없습니다.\n\n회사는 서비스 제공을 위해 다음과 같이 개인정보를 국외로 이전합니다. 이전은 서비스를 이용할 때 네트워크를 통해 수시로 이루어집니다.\n\nGoogle LLC(미국, 개인정보 문의: https://policies.google.com/privacy):\n서비스 이용 통계 분석(Google Analytics) — 쿠키 식별값, 방문한 화면 주소, 서비스 이용 기록, 기기·브라우저 정보, 접속 IP. 보유 기간: 이벤트 데이터 2개월, 사용자 데이터 14개월(새 이용 기록이 생기면 그때부터 다시 계산)\nAndroid 앱 알림 전송(Firebase Cloud Messaging) — 앱 설치 식별자, FCM 토큰, 기기 정보, 알림 내용. 보유 기간: 알림 동의 철회 또는 회원 탈퇴 시까지\n\nApple Inc.(미국, 개인정보 문의: https://www.apple.com/legal/privacy/contact/):\niOS 앱 알림 전송(Apple Push Notification service) — 기기 알림 토큰, 알림 내용. 보유 기간: 알림 해제 또는 회원 탈퇴 시까지\n\nSlack Technologies, LLC(미국, 개인정보 문의: https://slack.com/trust/privacy/privacy-policy):\n새 문의 접수 알림 — 문의 유형과 제목. 보유 기간: 회사가 운영 채널에서 해당 알림을 삭제할 때까지\n\nAmazon Web Services Korea LLC(개인정보 문의: https://aws.amazon.com/privacy/):\n서비스 접속 전달(Amazon CloudFront) — 접속 IP, 요청한 주소 등 접속 정보. 서버와 데이터베이스는 서울 리전에 두며, 접속 전달 과정에서 이용자와 가까운 국외 접속 거점을 거칠 수 있습니다.\n\n이용자는 브라우저 설정에서 통계 쿠키를 거부해 Google Analytics로의 이전을 거부할 수 있고, 앱 알림 동의를 철회하면 알림 전송을 위한 이전이 중단됩니다. 문의 접수 알림과 서비스 접속 전달은 서비스 제공에 필요하여 따로 거부할 수 없으며, 이전을 원하지 않으면 회원 탈퇴를 요청할 수 있습니다.\n\n17. 개인정보처리방침의 변경\n\n이 개인정보처리방침은 2026년 11월 23일부터 적용됩니다. 처리하는 개인정보의 항목이나 처리 목적처럼 이용자의 권리에 중요한 영향을 주는 내용이 바뀌면 시행 전 또는 시행과 동시에 바뀌기 전과 후를 비교해 서비스 공지로 안내합니다. 이전 개인정보처리방침은 고객센터에 요청하면 확인할 수 있습니다.\n\n최종 변경일: 2026년 11월 23일', '0be4dfdc9eaf01d2d7ad76fa557daed898b219e85e127712ca212d9f51801733', '수탁자와 위탁 업무, 쿠키와 국외 이전, 카카오 닉네임·프로필 이미지 미수집, 카카오 연결 해제 요청과 해제 통지 처리, 로그인 수단 연결·해제, 카카오 지도·장소 검색, 팀 내 경기 기록, 관리자 회원 조회 보호조치, 처리방침 변경 안내 추가', false, 'published'::\"V1TermsDocumentStatus\", ('2026-11-22T15:00:00.000Z'::timestamptz AT TIME ZONE 'UTC'), (CURRENT_TIMESTAMP AT TIME ZONE 'UTC'), 'a1180000-0000-4000-8000-000000000004', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)\nON CONFLICT (\"policy_id\", \"version\") DO NOTHING",
    reason: "Privacy v1.8, user decision 2026-11-22 (publish without separate legal review, effective on the promotion date, no reconsent): inserts only the new immutable privacy_policy v1.8 row (named processors incl. SOLAPI, overseas transfer and cookies, Kakao unlink requests and unlink notices, login-method linking, Kakao map/place search, team internal match records, admin member-view safeguards, change clause) with ON CONFLICT DO NOTHING. effective_at is fixed at 2026-11-23 00:00 KST (2026-11-22T15:00:00Z, stored as UTC wall-clock time independent of the session TimeZone), the date the body names; the production promotion deploys at the start of that day. Earlier legal history (v1.1-v1.7) is retained; requires_reconsent=false, so sessions, old app instances and the reconsent gate are unaffected.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261122090000_privacy_policy_v18_signup_privacy_v14/migration.sql",
    statement: "DO $privacy_v18_guard$ BEGIN\n IF NOT EXISTS (SELECT 1 FROM \"v1_managed_terms_documents\" WHERE \"id\" = 'a1190000-0000-4000-8000-000000000004' AND \"policy_id\" = 'a1100000-0000-4000-8000-000000000004' AND \"version\" = 'v1.8' AND \"title\" = '개인정보처리방침' AND \"subtitle\" = '회원가입 및 서비스 이용에 필요한 개인정보 수집·이용 동의예요.' AND \"change_summary\" = '수탁자와 위탁 업무, 쿠키와 국외 이전, 카카오 닉네임·프로필 이미지 미수집, 카카오 연결 해제 요청과 해제 통지 처리, 로그인 수단 연결·해제, 카카오 지도·장소 검색, 팀 내 경기 기록, 관리자 회원 조회 보호조치, 처리방침 변경 안내 추가' AND \"content_hash\" = '0be4dfdc9eaf01d2d7ad76fa557daed898b219e85e127712ca212d9f51801733' AND md5(\"content\") = '78f986c7f6500a88bb7266ad3ce4607a' AND \"requires_reconsent\" = false AND \"status\" = 'published' AND \"effective_at\" = ('2026-11-22T15:00:00.000Z'::timestamptz AT TIME ZONE 'UTC') AND \"published_at\" IS NOT NULL AND \"supersedes_document_id\" = 'a1180000-0000-4000-8000-000000000004') THEN RAISE EXCEPTION 'Privacy v1.8 canonical document conflict' USING ERRCODE = '23514'; END IF;\nEND $privacy_v18_guard$",
    reason: "Privacy v1.8 2026-11-22: read-only canonical-document guard verifying the exact id/version/body digest (sha256 and md5), metadata, effective_at and predecessor (v1.7). It raises on a conflicting pre-existing row rather than rewriting legal history; no data or schema change.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261122090000_privacy_policy_v18_signup_privacy_v14/migration.sql",
    statement: "INSERT INTO \"v1_managed_terms_documents\" (\"id\", \"policy_id\", \"version\", \"title\", \"subtitle\", \"content\", \"content_hash\", \"change_summary\", \"requires_reconsent\", \"status\", \"effective_at\", \"published_at\", \"supersedes_document_id\", \"created_at\", \"updated_at\")\nVALUES ('a1190000-0000-4000-8000-000000000002', 'a1100000-0000-4000-8000-000000000002', 'v1.4', '개인정보 수집 및 이용 동의', '회원가입 및 서비스 이용에 필요한 개인정보 수집·이용 동의예요.', '개인정보 수집 및 이용 동의\n\n아이위(IWI)(대표 김봉목, 이하 “회사”)는 팀밋(Teameet) 서비스 제공을 위해 아래와 같이 개인정보를 수집 및 이용합니다.\n\n1. 수집 항목\n\n이메일 회원가입 시 필수 항목:\n이름, 이메일, 휴대전화번호, 비밀번호, 생년월일, 성별, 만 14세 이상 여부\n\n카카오 로그인 회원가입 시 수집하는 필수 정보:\n이메일, 이름, 휴대전화번호, 성별, 생년월일(출생 연도·생일), 카카오 서비스 회원번호\n\nApple 로그인 회원가입 시 수집하는 정보:\nApple 서비스 회원번호, Apple 동의 화면에서 이용자가 허용한 경우 이메일(Apple이 제공하는 비공개 릴레이 주소일 수 있음)과 Apple이 최초 인증 때에만 제공하는 이름\n\n카카오 로그인을 통한 회원가입을 위해 위 필수 정보의 제공 동의가 필요합니다. 필수 정보 제공을 거부하면 카카오 회원가입을 완료할 수 없지만, 가입하지 않고 게스트로 서비스를 둘러볼 수 있습니다. 카카오 닉네임과 프로필 이미지는 제공받지 않습니다. 카카오 비밀번호, CI(연계정보), 배송지, 별도의 연령대 정보도 수집하지 않습니다.\n\n이용 목적:\n이메일과 휴대전화번호는 계정 연락처 등록, 중복 가입 확인 및 기존 계정과 카카오 로그인 연결에 이용합니다. 카카오가 이메일 소유를 확인해 제공한 이메일과 제공된 휴대전화번호는 동일한 값으로 가입·연결할 때 추가 인증번호 입력 없이 이용합니다. 사용자가 전화번호를 직접 입력하거나 변경하면 해당 번호를 별도로 확인합니다. 카카오 전화번호 제공은 통신사 본인확인이나 CI 인증을 뜻하지 않습니다. 서로 다른 회원의 연락처가 일치하지 않거나 기존 계정 연락처 소유가 확인되지 않으면 자동으로 계정을 연결하지 않습니다. 이름은 참가자 명단과 경기·대회 운영, 성별과 생년월일은 참가 조건 확인 및 연령 계산에 이용합니다. 음력 생일 또는 출생 연도·생일 중 일부만 제공된 경우 양력 생년월일을 직접 입력할 수 있습니다.\n\n제공받은 정보와 계정 연결·연락처 확인 이력은 계정 관리 목적으로 보관하며, 회원 탈퇴 시 30일의 유예기간이 지난 후 개인정보처리방침의 파기 절차를 적용합니다. 관련 법령에 따른 보관 의무가 있는 정보는 해당 의무에 필요한 범위와 기간에 한해 보관합니다.\n\n프로필 및 팀 기능 이용 시:\n닉네임, 프로필 이미지, 활동 지역, 종목, 포지션, 실력 레벨, 팀명, 팀 소개, 팀 가입 및 탈퇴 이력, 팀 내 경기(자체전)의 팀 편성과 득점·어시스트 기록\n\n서비스 이용 과정에서 자동 수집될 수 있는 정보:\n접속 IP, 쿠키, 서비스 이용 기록, 접속 로그, 기기 정보, 브라우저 정보, 운영체제 정보, 불량 이용 기록\n\n2. 이용 목적\n\n회사는 수집한 개인정보를 다음 목적으로 이용합니다.\n\n1. 회원가입 및 본인 확인\n2. 계정 관리\n3. 팀 생성, 팀 가입, 팀원 모집\n4. 경기 매칭 및 서비스 이용\n5. 대회 신청 및 참가 관리\n6. 문의 및 신고 처리\n7. 부정 이용 방지\n8. 서비스 운영 및 개선\n\n3. 보유 및 이용 기간\n\n개인정보는 회원 탈퇴 요청 후 30일의 유예기간이 지난 뒤 파기합니다.\n\n단, 관련 법령에 따라 보관이 필요한 경우, 분쟁 대응이 필요한 경우, 부정 이용 방지가 필요한 경우에는 필요한 기간 동안 보관할 수 있습니다.\n\n4. 동의 거부 안내\n\n이용자는 개인정보 수집 및 이용에 동의하지 않을 권리가 있습니다.\n\n다만 필수 개인정보 수집 및 이용에 동의하지 않을 경우 회원가입 및 팀밋 서비스 이용이 제한됩니다.\n\n5. 개인정보 보호책임자\n\n성명: 김봉목\n직책: 대표\n이메일: teameetsports@naver.com\n\n회사명: 아이위(IWI)\n대표자: 김봉목\n사업자등록번호: 759-31-01615\n주소: 경기도 평택시 탄현1로 108, 105호(서정동)\n시행일: 2026년 11월 23일', 'a188e5bd345471841490cfd6a6344fa17b4bbb82074a5a3bd06b6e19e8a9556b', 'Apple 로그인 수집 정보 명시, 카카오 닉네임·프로필 이미지 미수집, 팀 내 경기 기록 추가', false, 'published'::\"V1TermsDocumentStatus\", ('2026-11-22T15:00:00.000Z'::timestamptz AT TIME ZONE 'UTC'), (CURRENT_TIMESTAMP AT TIME ZONE 'UTC'), 'a1170000-0000-4000-8000-000000000002', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)\nON CONFLICT (\"policy_id\", \"version\") DO NOTHING",
    reason: "Signup privacy v1.4, user decision 2026-11-22: inserts only the new immutable signup_privacy v1.4 row (Apple sign-up data, Kakao nickname/profile image no longer received, team internal match records) with ON CONFLICT DO NOTHING, effective 2026-11-23 00:00 KST like privacy v1.8. v1.1-v1.3 and every acceptance are retained; requires_reconsent=false keeps acceptance of an earlier signup_privacy valid, so no member is sent to a reconsent screen.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261122090000_privacy_policy_v18_signup_privacy_v14/migration.sql",
    statement: "DO $signup_privacy_v14_guard$ BEGIN\n IF NOT EXISTS (SELECT 1 FROM \"v1_managed_terms_documents\" WHERE \"id\" = 'a1190000-0000-4000-8000-000000000002' AND \"policy_id\" = 'a1100000-0000-4000-8000-000000000002' AND \"version\" = 'v1.4' AND \"title\" = '개인정보 수집 및 이용 동의' AND \"subtitle\" = '회원가입 및 서비스 이용에 필요한 개인정보 수집·이용 동의예요.' AND \"change_summary\" = 'Apple 로그인 수집 정보 명시, 카카오 닉네임·프로필 이미지 미수집, 팀 내 경기 기록 추가' AND \"content_hash\" = 'a188e5bd345471841490cfd6a6344fa17b4bbb82074a5a3bd06b6e19e8a9556b' AND md5(\"content\") = 'c0aa0be33ec14b0330d82052af4d3306' AND \"requires_reconsent\" = false AND \"status\" = 'published' AND \"effective_at\" = ('2026-11-22T15:00:00.000Z'::timestamptz AT TIME ZONE 'UTC') AND \"published_at\" IS NOT NULL AND \"supersedes_document_id\" = 'a1170000-0000-4000-8000-000000000002') THEN RAISE EXCEPTION 'Signup privacy v1.4 canonical document conflict' USING ERRCODE = '23514'; END IF;\nEND $signup_privacy_v14_guard$",
    reason: "Signup privacy v1.4 2026-11-22: read-only canonical-document guard verifying the exact id/version/body digest (sha256 and md5), metadata, effective_at and predecessor (v1.3). It raises on a conflicting pre-existing row rather than rewriting legal history; no data or schema change.",
  },
  {
    file: 'apps/v1_api/prisma/migrations/20261110090000_v1_game_event_time_correction/migration.sql',
    statement: 'CREATE OR REPLACE TRIGGER v1_game_event_time_correction_guard BEFORE INSERT OR UPDATE ON v1_game_events FOR EACH ROW EXECUTE FUNCTION v1_guard_game_event_time_correction()',
    reason: 'MD-QA #187 event time correction (user-approved append-only policy, 2026-11-10). The guard only constrains rows that carry the new nullable corrects_event_id column or the new TIME_CORRECTION enum value added in this same migration: a row with corrects_event_id IS NULL and any pre-existing type returns immediately. Old app instances during a rolling deploy never write either, so none of their inserts or updates can be rejected; existing rows all have corrects_event_id NULL, so re-validation on update is a no-op for them. CREATE OR REPLACE keeps the migration idempotent.',
  },
  {
    file: 'apps/v1_api/prisma/migrations/20261109020000_staged_tournament_composition/migration.sql',
    statement: 'CREATE UNIQUE INDEX v1_slots_stage_kind_registration_key ON v1_tournament_slots(tournament_id, entry_scope, kind, registration_id)',
    reason: 'PR #2285 replacement slot uniqueness. entry_scope is added NOT NULL DEFAULT legacy immediately before this index, so every existing row has the same scope and the pre-existing (tournament_id, kind, registration_id) unique proves the replacement cannot encounter duplicates. Existing writers omit the new column and retain that same legacy scope. New staged writes use the stage key and remain unique within a stage. Full PostgreSQL replay, Prisma drift=0 and repeated-team multi-stage integration pass. No table data or identities are rewritten; same new-data application rollback restriction as the paired DROP INDEX entry applies.',
  },
  {
    file: 'apps/v1_api/prisma/migrations/20261109020000_staged_tournament_composition/migration.sql',
    statement: 'DROP INDEX v1_tournament_slots_tournament_id_kind_registration_id_key',
    reason: 'PR #2285, user-authorized independent staged competitions. Replaces only the slot uniqueness index with (tournament_id, entry_scope, kind, registration_id); the new non-null entry_scope defaults to legacy for every existing row and old writer, so existing competitions retain the exact same uniqueness semantics. No rows, IDs, fixtures, results or schedules are changed. The new application alone writes stage:<key> scopes, permitting repeat participation across stages while retaining same-stage uniqueness. Real PostgreSQL migration replay, drift=0 and 20-team/70-game preservation tests pass. Image rollback before stage data is created remains safe; after stage data is created, keep a stage-aware API or forward-fix, since old application roster and standing semantics cannot safely operate those NEW competitions. This is a constraint-widening exception for this exact statement, not permission to recreate the old index or rewrite existing data.',
  },
  {
    file: "apps/v1_api/prisma/migrations/20261106130000_knockout_display_names/migration.sql",
    statement: "CREATE TEMP TABLE knockout_display_repairs ON COMMIT DROP AS WITH seed_counts AS ( SELECT group_id, count(*)::integer AS size FROM v1_tournament_slots WHERE group_id IS NOT NULL AND kind IN ('ENTRY', 'GROUP_RANK', 'BYE') GROUP BY group_id ), candidates AS ( SELECT g.id, g.tournament_id, g.name, g.bracket_track, c.size, power(2, ceil(ln(c.size::numeric) / ln(2::numeric)))::integer AS width, EXISTS (SELECT 1 FROM jsonb_array_elements( CASE WHEN jsonb_typeof(t.multi_finals->'finals') = 'array' THEN t.multi_finals->'finals' ELSE '[]'::jsonb END ) f WHERE f->>'name' = g.bracket_track AND CASE WHEN jsonb_typeof(f->'capacity') = 'number' THEN (f->>'capacity')::numeric = c.size WHEN jsonb_typeof(f->'registrationIds') = 'array' THEN jsonb_array_length(f->'registrationIds') = c.size ELSE jsonb_array_length(CASE WHEN jsonb_typeof(f->'rules') = 'array' THEN f->'rules' ELSE '[]'::jsonb END) = c.size END) AS named FROM v1_tournament_groups g JOIN seed_counts c ON c.group_id = g.id JOIN v1_tournaments t ON t.id = g.tournament_id WHERE g.phase <> 'group' AND c.size >= 6 AND c.size % 2 = 0 AND (c.size & (c.size - 1)) <> 0 ) SELECT c.id, c.tournament_id, c.width::text || '강' AS old_round, c.size::text || '강' AS new_round, CASE WHEN c.named AND c.name = c.bracket_track || ' · ' || c.width::text || '강' THEN c.bracket_track || ' · ' || c.size::text || '강' ELSE c.name END AS new_name FROM candidates c WHERE c.named",
    reason: "PR #2195, user-authorized existing-bracket label repair (2026-11-06). This exact connection-local TEMP SELECT snapshots only named-final first stages with even non-power-of-two size >=6, matching configured capacity and persisted seed count. ON COMMIT DROP removes only this temporary mapping. No persistent schema, identity, phase, registration, score, slot or edge is changed. Ten PostgreSQL/PGlite preservation and replay scenarios pass. Deploy predecessor #2181 to alpha first; it already matches regenerated slots by immutable track+phase+position.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261106130000_knockout_display_names/migration.sql",
    statement: "UPDATE v1_tournament_groups g SET name = r.new_name, updated_at = CURRENT_TIMESTAMP FROM knockout_display_repairs r WHERE g.id = r.id AND g.name <> r.new_name AND NOT EXISTS (SELECT 1 FROM v1_tournament_groups other WHERE other.tournament_id = g.tournament_id AND other.name = r.new_name AND other.id <> g.id)",
    reason: "PR #2195 label-only data repair after #2181. This exact UPDATE changes only automatically generated group names, retaining custom names and avoiding existing-name collisions. IDs, phases, tracks, participants, schedules, scores and edges are preserved. The previous application must be the healthy #2181 release: its generation matches slots by track+phase+position, so display-name changes preserve games during rolling deployment and rollback to that predecessor. Do not deploy this repair before #2181. PostgreSQL/PGlite preservation and two-run idempotency scenarios pass.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261106130000_knockout_display_names/migration.sql",
    statement: "UPDATE v1_tournament_match_details d SET round = r.new_round, updated_at = CURRENT_TIMESTAMP FROM knockout_display_repairs r WHERE d.group_id = r.id AND d.round = r.old_round",
    reason: "PR #2195 label-only data repair after #2181. This exact UPDATE changes round text only when it equals the former generated bracket width in the scoped temporary mapping. Custom round text and every phase, match ID, participant, result, schedule and advancement edge remain unchanged. Healthy predecessor #2181 already supports actual-team-count round labels and phase-based slot identity; rollback to it remains compatible. This is not permission for arbitrary UPDATE statements. Ten PostgreSQL/PGlite scenarios and two-run replay pass.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261102100000_v1_multiple_tournament_finals/migration.sql",
    statement: "ALTER TABLE \"v1_tournament_groups\" ALTER COLUMN \"bracket_track\" DROP DEFAULT",
    reason: "User-authorized PR1858 extension: generalize fixed upper/lower award and bracket scopes to named N finals. Enum-to-text is a lossless widening using explicit ::text; existing values, defaults, unique indexes and FK identities remain unchanged. The old enum is retained. The replaced check continues to reject empty/overall team-award scopes. Full migration replay and Prisma drift=0 verified on isolated PostgreSQL; existing-scope API regressions retained. New named scopes require the updated application; rollback after new scopes are written requires explicit re-scoping. This exception applies only to this exact statement/file.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261102100000_v1_multiple_tournament_finals/migration.sql",
    statement: "ALTER TABLE \"v1_tournament_groups\" ALTER COLUMN \"bracket_track\" TYPE TEXT USING \"bracket_track\"::text",
    reason: "User-authorized PR1858 extension: generalize fixed upper/lower award and bracket scopes to named N finals. Enum-to-text is a lossless widening using explicit ::text; existing values, defaults, unique indexes and FK identities remain unchanged. The old enum is retained. The replaced check continues to reject empty/overall team-award scopes. Full migration replay and Prisma drift=0 verified on isolated PostgreSQL; existing-scope API regressions retained. New named scopes require the updated application; rollback after new scopes are written requires explicit re-scoping. This exception applies only to this exact statement/file.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261102100000_v1_multiple_tournament_finals/migration.sql",
    statement: "ALTER TABLE \"v1_tournament_groups\" ALTER COLUMN \"bracket_track\" SET DEFAULT 'overall'",
    reason: "User-authorized PR1858 extension: generalize fixed upper/lower award and bracket scopes to named N finals. Enum-to-text is a lossless widening using explicit ::text; existing values, defaults, unique indexes and FK identities remain unchanged. The old enum is retained. The replaced check continues to reject empty/overall team-award scopes. Full migration replay and Prisma drift=0 verified on isolated PostgreSQL; existing-scope API regressions retained. New named scopes require the updated application; rollback after new scopes are written requires explicit re-scoping. This exception applies only to this exact statement/file.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261102100000_v1_multiple_tournament_finals/migration.sql",
    statement: "ALTER TABLE \"v1_tournament_awards\" ALTER COLUMN \"bracket_track\" DROP DEFAULT",
    reason: "User-authorized PR1858 extension: generalize fixed upper/lower award and bracket scopes to named N finals. Enum-to-text is a lossless widening using explicit ::text; existing values, defaults, unique indexes and FK identities remain unchanged. The old enum is retained. The replaced check continues to reject empty/overall team-award scopes. Full migration replay and Prisma drift=0 verified on isolated PostgreSQL; existing-scope API regressions retained. New named scopes require the updated application; rollback after new scopes are written requires explicit re-scoping. This exception applies only to this exact statement/file.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261102100000_v1_multiple_tournament_finals/migration.sql",
    statement: "ALTER TABLE \"v1_tournament_awards\" ALTER COLUMN \"bracket_track\" TYPE TEXT USING \"bracket_track\"::text",
    reason: "User-authorized PR1858 extension: generalize fixed upper/lower award and bracket scopes to named N finals. Enum-to-text is a lossless widening using explicit ::text; existing values, defaults, unique indexes and FK identities remain unchanged. The old enum is retained. The replaced check continues to reject empty/overall team-award scopes. Full migration replay and Prisma drift=0 verified on isolated PostgreSQL; existing-scope API regressions retained. New named scopes require the updated application; rollback after new scopes are written requires explicit re-scoping. This exception applies only to this exact statement/file.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261102100000_v1_multiple_tournament_finals/migration.sql",
    statement: "ALTER TABLE \"v1_tournament_awards\" ALTER COLUMN \"bracket_track\" SET DEFAULT 'overall'",
    reason: "User-authorized PR1858 extension: generalize fixed upper/lower award and bracket scopes to named N finals. Enum-to-text is a lossless widening using explicit ::text; existing values, defaults, unique indexes and FK identities remain unchanged. The old enum is retained. The replaced check continues to reject empty/overall team-award scopes. Full migration replay and Prisma drift=0 verified on isolated PostgreSQL; existing-scope API regressions retained. New named scopes require the updated application; rollback after new scopes are written requires explicit re-scoping. This exception applies only to this exact statement/file.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261102100000_v1_multiple_tournament_finals/migration.sql",
    statement: "ALTER TABLE \"v1_tournament_award_sets\" DROP CONSTRAINT \"v1_tournament_award_sets_track_check\"",
    reason: "User-authorized PR1858 extension: generalize fixed upper/lower award and bracket scopes to named N finals. Enum-to-text is a lossless widening using explicit ::text; existing values, defaults, unique indexes and FK identities remain unchanged. The old enum is retained. The replaced check continues to reject empty/overall team-award scopes. Full migration replay and Prisma drift=0 verified on isolated PostgreSQL; existing-scope API regressions retained. New named scopes require the updated application; rollback after new scopes are written requires explicit re-scoping. This exception applies only to this exact statement/file.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261102100000_v1_multiple_tournament_finals/migration.sql",
    statement: "ALTER TABLE \"v1_tournament_award_sets\" ALTER COLUMN \"bracket_track\" TYPE TEXT USING \"bracket_track\"::text",
    reason: "User-authorized PR1858 extension: generalize fixed upper/lower award and bracket scopes to named N finals. Enum-to-text is a lossless widening using explicit ::text; existing values, defaults, unique indexes and FK identities remain unchanged. The old enum is retained. The replaced check continues to reject empty/overall team-award scopes. Full migration replay and Prisma drift=0 verified on isolated PostgreSQL; existing-scope API regressions retained. New named scopes require the updated application; rollback after new scopes are written requires explicit re-scoping. This exception applies only to this exact statement/file.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261102100000_v1_multiple_tournament_finals/migration.sql",
    statement: "ALTER TABLE \"v1_tournament_award_sets\" ADD CONSTRAINT \"v1_tournament_award_sets_track_check\" CHECK (length(trim(\"bracket_track\")) > 0 AND \"bracket_track\" <> 'overall')",
    reason: "User-authorized PR1858 extension: generalize fixed upper/lower award and bracket scopes to named N finals. Enum-to-text is a lossless widening using explicit ::text; existing values, defaults, unique indexes and FK identities remain unchanged. The old enum is retained. The replaced check continues to reject empty/overall team-award scopes. Full migration replay and Prisma drift=0 verified on isolated PostgreSQL; existing-scope API regressions retained. New named scopes require the updated application; rollback after new scopes are written requires explicit re-scoping. This exception applies only to this exact statement/file.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261101120000_privacy_policy_v17_withdrawal_self_cancel/migration.sql",
    statement: "INSERT INTO \"v1_managed_terms_documents\" (\"id\", \"policy_id\", \"version\", \"title\", \"subtitle\", \"content\", \"content_hash\", \"change_summary\", \"requires_reconsent\", \"status\", \"effective_at\", \"published_at\", \"supersedes_document_id\", \"created_at\", \"updated_at\")\nVALUES ('a1180000-0000-4000-8000-000000000004', 'a1100000-0000-4000-8000-000000000004', 'v1.7', '개인정보처리방침', '회원가입 및 서비스 이용에 필요한 개인정보 수집·이용 동의예요.', '개인정보처리방침\n\n아이위(IWI)(대표 김봉목, 이하 “회사”)는 팀밋(Teameet) 이용자의 개인정보를 중요하게 생각하며, 개인정보 보호 관련 법령을 준수하기 위해 다음과 같이 개인정보처리방침을 수립·공개합니다.\n\n1. 개인정보의 처리 목적\n\n회사는 다음의 목적을 위해 개인정보를 처리합니다.\n\n1. 회원가입 및 계정 관리\n2. 팀 생성 및 팀 가입 서비스 제공\n3. 경기, 매칭, 용병, 모임 서비스 제공\n4. 대회 신청 및 참가 관리\n5. 참가비 입금 확인 및 환불 처리\n6. 문의 및 신고 처리\n7. 노쇼, 지각, 비매너 행위 확인 및 제재 관리\n8. 서비스 개선 및 통계 분석\n9. 이벤트, 대회, 제휴 혜택 안내\n\n2. 처리하는 개인정보 항목\n\n회원가입 시:\n이름, 이메일, 휴대전화번호, 비밀번호, 생년월일, 성별, 만 14세 이상 여부\n\n프로필 및 팀 기능 이용 시:\n닉네임, 프로필 이미지, 활동 지역, 종목, 포지션, 실력 레벨, 팀명, 팀 소개, 팀 가입 및 탈퇴 이력\n\n경기 및 대회 신청 시:\n이름, 연락처, 생년월일, 성별, 팀명, 참가 종목, 포지션, 선출·비선출 여부, 참가 신청 내역\n\n참가비 입금 및 환불 처리 시:\n입금자명, 입금 여부, 입금 일시, 환불 계좌정보, 예금주명\n\n문의 및 신고 처리 시:\n이름, 연락처, 이메일, 문의 내용, 신고 내용, 첨부 자료\n\n서비스 이용 과정에서 자동 생성되는 정보:\n접속 IP, 쿠키, 서비스 이용 기록, 접속 로그, 기기 정보, 브라우저 정보, 운영체제 정보, 불량 이용 기록\n\n3. 개인정보의 보유 및 이용 기간\n\n회사는 개인정보 수집 및 이용 목적이 달성된 후 해당 정보를 지체 없이 파기합니다.\n\n다만 다음의 경우 일정 기간 보관할 수 있습니다.\n\n회원 정보:\n회원 탈퇴 시까지. 단, 부정 이용 방지 및 분쟁 대응을 위해 탈퇴 후 최대 1년간 보관 가능\n\n대회 및 경기 참가 정보:\n대회 또는 경기 종료 후 최대 3년\n\n결제 및 환불 관련 정보:\n관련 법령상 보관 기간 또는 회계 처리 목적상 필요한 기간\n\n문의 및 신고 처리 기록:\n처리 완료 후 최대 3년\n\n부정 이용 및 제재 기록:\n서비스 질서 유지 및 재가입 방지를 위해 최대 3년\n\n4. 만 14세 미만 아동의 개인정보 처리\n\n회사는 원칙적으로 만 14세 미만 아동의 회원가입 및 서비스 이용을 허용하지 않습니다.\n\n만 14세 미만 아동이 법정대리인 동의 없이 가입한 사실이 확인되는 경우 해당 계정을 제한하거나 삭제할 수 있습니다.\n\n5. 개인정보의 제3자 제공\n\n회사는 이용자의 개인정보를 원칙적으로 외부에 제공하지 않습니다.\n\n다만 이용자가 사전에 동의한 경우, 법령에 따른 요청이 있는 경우, 대회 운영 및 안전관리를 위해 필요한 범위에서 동의를 받은 경우에는 개인정보를 제공할 수 있습니다.\n\n6. 개인정보 처리업무의 위탁\n\n회사는 원활한 서비스 제공을 위해 문자, 알림톡, 이메일 발송, 서버 호스팅, 결제 및 입금 확인, 고객 문의 관리, 대회 운영 보조, 사진 및 영상 촬영·편집 업무를 외부에 위탁할 수 있습니다.\n\n위탁 업무가 발생하는 경우 수탁자, 위탁 업무 내용, 보유 및 이용 기간을 본 방침 또는 별도 공지를 통해 공개합니다.\n\n7. 개인정보의 파기 절차 및 방법\n\n회원이 탈퇴를 요청하면 30일의 유예기간 동안 계정을 삭제하지 않고 보관합니다. 유예기간에는 회원이 직접 로그인해 탈퇴 신청을 철회하거나, 고객센터를 통해 계정 복구를 요청할 수 있습니다. 철회하면 계정을 다시 이용할 수 있으나, 탈퇴 신청 때 정리된 팀 소속과 참가 명단은 자동으로 되돌아오지 않습니다. 유예기간에는 해당 계정에 등록된 이메일과 휴대전화번호로 새로 가입할 수 없습니다. 유예기간이 지나면 계정과 개인정보를 지체 없이 파기합니다. 다만 3. 개인정보의 보유 및 이용 기간에 따라 보관이 필요한 정보는 해당 기간 동안 보관한 뒤 파기합니다.\n\n전자적 파일 형태의 개인정보는 복구 및 재생이 불가능한 방법으로 삭제합니다.\n\n종이 문서 형태의 개인정보는 분쇄하거나 소각하여 파기합니다.\n\n8. 이용자의 권리\n\n이용자는 언제든지 개인정보 열람, 정정, 삭제, 처리정지, 동의 철회, 회원 탈퇴를 요청할 수 있습니다.\n\n회사는 이용자의 요청을 확인한 후 관련 법령에 따라 지체 없이 조치합니다.\n\n9. 개인정보의 안전성 확보조치\n\n회사는 개인정보 접근 권한 관리, 개인정보 처리 담당자 최소화, 비밀번호 암호화, 보안 조치, 접속 기록 보관 및 점검 등 필요한 안전성 확보조치를 시행합니다.\n\n10. 개인정보 보호책임자\n\n성명: 김봉목\n직책: 대표\n이메일: teameetsports@naver.com\n\n회사명: 아이위(IWI)\n대표자: 김봉목\n사업자등록번호: 759-31-01615\n주소: 경기도 평택시 탄현1로 108, 105호(서정동)\n\n11. Android 앱에서의 개인정보 처리\n\nAndroid 앱은 teameet.co.kr 서비스를 WebView로 제공하며 로그인 세션을 위한 쿠키와 서비스 이용 기록을 처리합니다.\n\n이용자가 앱에서 알림 수신에 명시적으로 동의하면 Firebase Cloud Messaging 알림 전송을 위해 앱 설치 식별자, FCM 토큰, 앱 버전, 기기 제조사·모델 정보를 처리합니다. 로그아웃하면 서버에서 해당 계정의 푸시 등록을 해제하며, 재로그인 시 알림 설정을 복원하기 위해 기기의 알림 동의와 FCM 토큰은 유지합니다. 알림 동의를 철회하거나 시스템 알림 권한을 철회하면 기기에 저장한 토큰을 지우고 Firebase에 토큰 삭제를 요청합니다. Firebase Cloud Messaging 제공 과정에서는 Google이 수탁자로서 관련 정보를 처리할 수 있습니다.\n\n이용자가 현재 위치 기능을 직접 실행한 경우에만 Android의 대략적 위치 권한을 요청합니다. 제공된 좌표는 가까운 지역을 확인하기 위해 회사 서버로 전송되고, 현재 날씨 제공을 위해 Open-Meteo에 전송될 수 있습니다. 위치 권한을 거부해도 위치 기반 편의 기능을 제외한 서비스는 이용할 수 있습니다.\n\n사진·파일은 이용자가 파일 선택기를 직접 실행하고 제출한 경우에만 업로드됩니다. 앱은 기기 저장소 전체를 조회하는 권한을 요청하지 않습니다.\n\n계정 삭제는 앱의 설정 > 회원 탈퇴에서 직접 진행하거나 https://teameet.co.kr/account-deletion 에서 요청할 수 있습니다. 법령상 보관 의무가 있는 정보를 제외한 계정 연결 정보는 처리 목적이 끝난 뒤 파기합니다.\n\n시행일: 2026년 7월 1일\n12. 채팅 신고와 차단\n\n채팅 신고 시 신고 대상 메시지, 작성자 식별자, 신고 사유와 처리 내역을 문의·신고 처리 목적으로 보관합니다. 채팅 사용자 차단 시 차단한 사용자와 대상 사용자 식별자를 차단 해제 또는 계정 최종 삭제까지 보관합니다. 차단하면 서로의 채팅 메시지와 새 메시지 알림을 받지 않습니다.\n\n13. 카카오 로그인으로 수집하는 정보\n\n카카오 로그인을 통한 회원가입 시 카카오로부터 서비스 회원번호를 제공받아 계정을 관리합니다. 회원가입을 위해 카카오 동의 화면에서 이메일, 이름, 휴대전화번호, 성별, 생년월일(출생 연도·생일)을 필수 제공 항목으로 요청합니다. 이용자가 이 필수 정보 제공에 동의하지 않으면 카카오 회원가입을 완료할 수 없습니다. 이 경우 회원가입 없이 게스트로 서비스를 둘러볼 수 있습니다.\n\n카카오 닉네임과 프로필 이미지는 선택 항목입니다. 카카오 닉네임이 제공되면 가입 중 Teameet 프로필 닉네임의 초기값으로 활용될 수 있습니다. Teameet 프로필 닉네임은 별도 항목으로 사용자가 확인하고 변경할 수 있으며, 카카오 닉네임을 제공하지 않아도 가입할 수 있습니다. 프로필 이미지를 제공하지 않아도 회원가입과 서비스 이용이 가능합니다. 카카오 비밀번호, CI(연계정보), 배송지, 별도의 연령대 정보는 수집하지 않습니다.\n\n이메일과 휴대전화번호는 계정 연락처 등록, 중복 가입 확인 및 기존 계정과 카카오 로그인 연결에 이용합니다. 카카오가 이메일 소유를 확인해 제공한 이메일과 제공된 휴대전화번호는 동일한 값으로 가입·연결할 때 추가 인증번호 입력 없이 처리합니다. 사용자가 다른 휴대전화번호를 직접 입력하거나 기존 번호를 변경하면 해당 번호를 별도로 확인합니다. 카카오 전화번호 제공은 통신사 본인확인이나 CI 인증을 뜻하지 않습니다. 서로 다른 회원의 정보가 충돌하거나 기존 계정 연락처의 소유가 확인되지 않은 경우 자동으로 계정을 연결하지 않습니다.\n\n이름은 참가자 명단과 경기·대회 운영, 성별과 생년월일은 참가 조건 확인 및 연령 계산에 이용합니다. 생일이 음력이거나 출생 연도 또는 생일이 일부만 제공되면 양력 생년월일을 직접 입력하도록 요청할 수 있습니다. 카카오 필수 정보 제공을 거부한 경우에도 게스트로 서비스 둘러보기가 가능합니다.\n\n제공받은 정보와 계정 연결·연락처 확인 이력은 계정 관리 목적으로 보관하며, 회원 탈퇴 시 30일의 유예기간이 지난 후 개인정보처리방침의 파기 절차를 적용합니다. 관련 법령에 따른 보관 의무가 있는 정보는 해당 의무에 필요한 범위와 기간에 한해 보관합니다.\n\n최종 변경일: 2026년 11월 1일', '3580b71b483b3a0ce32cac8fcf81dec41fb3f33dcaefc3923c71bd20d02fa508', '회원이 직접 탈퇴 신청을 철회하는 방법, 유예기간 뒤 자동 파기, 유예기간 중 이메일·휴대전화번호 사용 안내', false, 'published'::\"V1TermsDocumentStatus\", '2026-11-01T00:00:00.000Z'::timestamptz, CURRENT_TIMESTAMP, 'a1170000-0000-4000-8000-000000000004', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)\nON CONFLICT (\"policy_id\", \"version\") DO NOTHING",
    reason: "Privacy v1.7 review 2026-11-01: inserts only the new immutable privacy_policy v1.7 row (clause 7: self-service withdrawal cancellation during the 30-day grace period, automatic destruction after it, and the email/phone reservation while it runs) with ON CONFLICT DO NOTHING. Existing legal history (v1.4-v1.6) is retained; requires_reconsent=false because the revision adds a member right and needs no new consent, so current sessions and old app instances keep rendering the managed document they fetch.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261101120000_privacy_policy_v17_withdrawal_self_cancel/migration.sql",
    statement: "DO $privacy_v17_guard$ BEGIN\n IF NOT EXISTS (SELECT 1 FROM \"v1_managed_terms_documents\" WHERE \"id\" = 'a1180000-0000-4000-8000-000000000004' AND \"policy_id\" = 'a1100000-0000-4000-8000-000000000004' AND \"version\" = 'v1.7' AND \"title\" = '개인정보처리방침' AND \"subtitle\" = '회원가입 및 서비스 이용에 필요한 개인정보 수집·이용 동의예요.' AND \"change_summary\" = '회원이 직접 탈퇴 신청을 철회하는 방법, 유예기간 뒤 자동 파기, 유예기간 중 이메일·휴대전화번호 사용 안내' AND \"content_hash\" = '3580b71b483b3a0ce32cac8fcf81dec41fb3f33dcaefc3923c71bd20d02fa508' AND md5(\"content\") = 'efd9d899caba704f61b283e3b60ade56' AND \"requires_reconsent\" = false AND \"status\" = 'published' AND \"effective_at\" = '2026-11-01T00:00:00.000Z'::timestamptz AND \"published_at\" IS NOT NULL AND \"supersedes_document_id\" = 'a1170000-0000-4000-8000-000000000004') THEN RAISE EXCEPTION 'Privacy v1.7 canonical document conflict' USING ERRCODE = '23514'; END IF;\nEND $privacy_v17_guard$",
    reason: "Privacy v1.7 review 2026-11-01: read-only canonical-document guard verifying the exact id/version/body digest, metadata and predecessor (v1.6). It raises on a conflicting pre-existing row rather than rewriting legal history; no data or schema change.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261027120000_league_registration_status/migration.sql",
    statement: "UPDATE \"v1_tournaments\" SET \"status\" = 'open', \"updated_at\" = (now() AT TIME ZONE 'UTC') WHERE \"kind\" = 'regular_league' AND \"deleted_at\" IS NULL AND \"status\" IN ('draft', 'closed') AND \"registration_deadline_at\" >= (now() AT TIME ZONE 'UTC')",
    reason: "2026-10-27 explicit user decision (league registration follows tournament status): opens only pre-start (draft/closed), nondeleted regular leagues whose registration deadline is still in the future, i.e. exactly the leagues the previous deadline-only rule was accepting. The deadline column is a UTC timestamp without time zone, so the cutoff and updated_at use now() AT TIME ZONE 'UTC' and do not depend on the session TimeZone. No row is deleted and no schema changes. Rollback-safe: the previous API ignores status for league registration (deadline only) and maps open to the same draft state as draft/closed, so an application rollback keeps accepting the same leagues. Approval applies only to this exact statement and file.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261027120000_league_registration_status/migration.sql",
    statement: "UPDATE \"v1_tournaments\" SET \"status\" = 'closed', \"updated_at\" = (now() AT TIME ZONE 'UTC') WHERE \"kind\" = 'regular_league' AND \"deleted_at\" IS NULL AND \"status\" = 'open' AND \"registration_deadline_at\" IS NULL",
    reason: "2026-10-27 explicit user decision: legacy regular leagues stored as open without a deadline were not accepting under the previous deadline-only rule; the new status rule would accept them indefinitely, so they move to closed to keep registration closed at deploy time. Rollback-safe: the previous API treats a null deadline as closed regardless of status and displays open/closed identically. Approval applies only to this exact statement and file.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261027120000_league_registration_status/migration.sql",
    statement: "UPDATE \"v1_tournaments\" SET \"held_from_status\" = 'open', \"updated_at\" = (now() AT TIME ZONE 'UTC') WHERE \"kind\" = 'regular_league' AND \"deleted_at\" IS NULL AND \"status\" = 'on_hold' AND \"held_from_status\" IN ('draft', 'closed') AND \"registration_deadline_at\" >= (now() AT TIME ZONE 'UTC')",
    reason: "2026-10-27 explicit user decision: for held (on_hold) regular leagues, rewrites only the resume target held_from_status with the same rule as statement 1 (pre-start + future deadline -> open). The current status stays on_hold, so nothing becomes visible or accepting at deploy time. Rollback-safe: the previous API restores held_from_status verbatim and judges registration by deadline only. Approval applies only to this exact statement and file.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261027120000_league_registration_status/migration.sql",
    statement: "UPDATE \"v1_tournaments\" SET \"held_from_status\" = 'closed', \"updated_at\" = (now() AT TIME ZONE 'UTC') WHERE \"kind\" = 'regular_league' AND \"deleted_at\" IS NULL AND \"status\" = 'on_hold' AND \"held_from_status\" = 'open' AND \"registration_deadline_at\" IS NULL",
    reason: "2026-10-27 explicit user decision: for held regular leagues, rewrites only the resume target held_from_status with the same rule as statement 2 (open without deadline -> closed). The current status stays on_hold. Rollback-safe for the same reason as statement 2. Approval applies only to this exact statement and file.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261023120000_default_public_user_records/migration.sql",
    statement: "INSERT INTO \"v1_user_record_consents\" (\n  \"user_id\", \"state\", \"effective_at\", \"policy_hash\", \"created_at\", \"updated_at\"\n)\nSELECT\n  u.\"id\", 'GRANTED'::\"V1ConsentState\", CURRENT_TIMESTAMP,\n  'v1-public-record-default-2', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP\nFROM \"v1_users\" u\nWHERE u.\"account_status\" = 'active'\n  AND u.\"deleted_at\" IS NULL\n  AND u.\"onboarding_status\" IN (\n    'signup_done', 'sport_done', 'level_done', 'region_done',\n    'completed', 'deferred', 'social_profile_deferred'\n  )\n  AND NOT EXISTS (\n    SELECT 1 FROM \"v1_user_record_consents\" c WHERE c.\"user_id\" = u.\"id\"\n  )\nON CONFLICT (\"user_id\") DO NOTHING",
    reason: 'Task 20261106, explicit user decision 2026-10-23: initialize only missing public-record preferences for active, non-deleted, signup-complete members. NOT EXISTS plus ON CONFLICT DO NOTHING preserve all explicit private/public history and concurrent choices. Pending/inactive/deleted accounts and participant-level privacy overrides remain excluded. The product-default policy marker is distinct from explicit consent. Existing application versions understand the GRANTED enum and policy row; no schema or existing row is changed. Verified with real PostgreSQL preservation/idempotency tests. Approval applies only to this exact statement and file.',
  },
  {
    file: 'apps/v1_api/prisma/migrations/20261016070000_league_list_image/migration.sql',
    statement: 'UPDATE "v1_tournaments" SET "list_image_url" = "cover_image_url" WHERE "kind" = \'regular_league\' AND "cover_image_url" IS NOT NULL',
    reason: 'PR #1955 (2026-10-16): initialize only the nullable list_image_url column added immediately before this UPDATE in the same migration. Existing regular-league images must initially serve both list and detail. The source cover_image_url, uploaded files, tournament rows and every pre-existing column are unchanged; leagues without an image remain NULL. Older application instances ignore list_image_url and continue reading/writing cover_image_url, so this one-time copy does not prevent an application rollback. Subsequent PATCH requests deliberately edit only the supplied image field. This exact file/statement was verified by the real migration image-preservation integration test in API CI 38907223065; do not allow arbitrary UPDATE statements or edits to the migration.',
  },
  {
    file: "apps/v1_api/prisma/migrations/20261016090000_bye_side_layout/migration.sql",
    statement: "CREATE TEMP TABLE bye_layout_mapping ON COMMIT DROP AS SELECT s.id, s.group_id, (ARRAY[0,3,4,7])[s.position] AS old_order, (s.position - 1) * 2 + CASE WHEN m.away_slot_id = s.id THEN 1 ELSE 0 END AS new_order FROM v1_tournament_slots s JOIN v1_tournament_groups g ON g.id = s.group_id AND g.phase = 'round12' JOIN v1_team_matches m ON (m.home_slot_id = s.id OR m.away_slot_id = s.id) AND m.deleted_at IS NULL WHERE s.kind = 'BYE' AND s.position BETWEEN 1 AND 4",
    reason: "PR #1957: snapshots only round12 BYE slot identities and persisted nondeleted fixture sides in a connection-local TEMP table. ON COMMIT DROP removes the mapping; no persistent table, competition, opponent, result or advancement edge is changed.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261016090000_bye_side_layout/migration.sql",
    statement: "UPDATE v1_tournament_slots s SET bye_sort_order = b.new_order FROM bye_layout_mapping b WHERE s.id = b.id",
    reason: "PR #1957: backfills only newly added nullable bye_sort_order from that exact source-slot mapping. Existing slot IDs, positions, registrations and fixture edges are unchanged; older readers ignore the additive column.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261016090000_bye_side_layout/migration.sql",
    statement: "UPDATE v1_tournament_bye_slots r SET sort_order = -100 - b.new_order FROM bye_layout_mapping b WHERE r.group_id = b.group_id AND r.sort_order = b.old_order",
    reason: "PR #1957: stages only mapped empty BYE display coordinates at negative positions to avoid group/order unique collisions. No row is deleted and no identity, team, opponent, result or advancement edge changes. The transaction commits only after both final-coordinate updates succeed.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261016090000_bye_side_layout/migration.sql",
    statement: "UPDATE v1_tournament_group_teams r SET sort_order = -100 - b.new_order FROM bye_layout_mapping b WHERE r.group_id = b.group_id AND r.is_bye AND r.sort_order = b.old_order",
    reason: "PR #1957: stages only mapped is_bye group-team display coordinates. Registration IDs, ordinary group members and fixture/result/advancement data are preserved; any failed final placement rolls back all staging.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261016090000_bye_side_layout/migration.sql",
    statement: "UPDATE v1_tournament_bye_slots r SET sort_order = b.new_order FROM bye_layout_mapping b WHERE r.group_id = b.group_id AND r.sort_order = -100 - b.new_order",
    reason: "PR #1957: finalizes only exact staged empty BYE display coordinates from persisted HOME/AWAY fixture links, preserving IDs and opponents. This user-requested layout correction needs the matching API: earlier APIs read arbitrary sort_order but fixed-index BYE assignment writers must not be restored after backfill; use a forward fix.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261016090000_bye_side_layout/migration.sql",
    statement: "UPDATE v1_tournament_group_teams r SET sort_order = b.new_order FROM bye_layout_mapping b WHERE r.group_id = b.group_id AND r.is_bye AND r.sort_order = -100 - b.new_order",
    reason: "PR #1957: finalizes only mapped is_bye group-team display coordinates in the same transaction as empty positions and slot backfill. Registrations, slot/fixture IDs, opponents, results and advancement edges are unchanged. Earlier fixed-index BYE assignment writers must not be restored after conversion; deploy the matching API or a forward fix.",
  },

  {
    file: "apps/v1_api/prisma/migrations/20261015180000_v1_league_optional_team_capacity/migration.sql",
    statement: 'ALTER TABLE "v1_tournaments" ADD CONSTRAINT "v1_tournaments_max_teams_positive" CHECK ("max_teams" IS NULL OR "max_teams" > 0)',
    reason: 'MD-QA #145 adds nullable v1_tournaments.max_teams INTEGER immediately before this CHECK in the same migration, without DEFAULT, NOT NULL, or backfill. Pre-existing rows therefore have NULL, which this exact positive-or-NULL predicate accepts; old application writes omit the new column and remain compatible, including application rollback. The CHECK reads no pre-existing column, preserves NULL as unlimited and all positive capacities, and rejects zero or negative values even through direct SQL writes that bypass DTO validation. Keep the constraint and SQL unchanged.',
  },
  {
    file: "apps/v1_api/prisma/migrations/20261014000100_v1_competition_field_places/migration.sql",
    statement: "WITH places AS ( SELECT tm.tournament_id, btrim(tm.place_name) AS name, lower(btrim(tm.place_name)) AS name_key, jsonb_build_object(\u0027name\u0027, btrim(tm.place_name), \u0027address\u0027, nullif(btrim(tm.place_address), \u0027\u0027), \u0027latitude\u0027, tm.place_latitude, \u0027longitude\u0027, tm.place_longitude, \u0027provider\u0027, nullif(btrim(tm.place_provider), \u0027\u0027), \u0027providerPlaceId\u0027, nullif(btrim(tm.place_provider_id), \u0027\u0027)) AS snapshot, ((nullif(btrim(tm.place_provider), \u0027\u0027) IS NULL AND nullif(btrim(tm.place_provider_id), \u0027\u0027) IS NULL AND tm.place_latitude IS NULL AND tm.place_longitude IS NULL) OR (btrim(tm.place_provider) = \u0027kakao\u0027 AND nullif(btrim(tm.place_provider_id), \u0027\u0027) IS NOT NULL AND tm.place_latitude BETWEEN -90 AND 90 AND tm.place_longitude BETWEEN -180 AND 180)) AS valid_place FROM v1_team_matches tm JOIN v1_tournaments t ON t.id = tm.tournament_id WHERE tm.deleted_at IS NULL AND t.deleted_at IS NULL AND (t.kind IN (\u0027regular_tournament\u0027, \u0027regular_league\u0027) OR t.kind IS NULL) AND tm.place_name IS NOT NULL AND btrim(tm.place_name) \u003c\u003e \u0027\u0027 AND lower(btrim(tm.place_name)) NOT IN (\u0027장소 미정\u0027, \u0027미정\u0027, \u0027tbd\u0027) ), grouped AS ( SELECT tournament_id, name_key, min(name) AS name, CASE WHEN count(DISTINCT (snapshot - \u0027name\u0027)) = 1 AND bool_and(valid_place) THEN (array_agg(snapshot ORDER BY name))[1] ELSE NULL END AS snapshot FROM places GROUP BY tournament_id, name_key ) INSERT INTO v1_tournament_fields (id, tournament_id, scope_key, name, place_snapshot, sort_order, active, version, created_at, updated_at) SELECT gen_random_uuid()::text, g.tournament_id, \u0027place-\u0027 || md5(g.name_key), g.name, g.snapshot, 0, true, 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP FROM grouped g WHERE NOT EXISTS ( SELECT 1 FROM v1_tournament_fields f WHERE f.tournament_id = g.tournament_id AND lower(btrim(f.name)) = g.name_key ) ON CONFLICT (tournament_id, scope_key) DO NOTHING",
    reason: "User explicitly approved full competition place/field integration (Task 20261082, 2026-10-14). This exact INSERT adds one field per scoped trimmed name with NOT EXISTS and ON CONFLICT DO NOTHING. Blank/unknown/deleted places are excluded; ambiguous coordinates are not shared. No match/staff/result/old field is changed. Previous APIs accept these ordinary field rows and ignore the new nullable JSON column.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261014000100_v1_competition_field_places/migration.sql",
    statement: "WITH places AS ( SELECT f.id AS field_id, jsonb_build_object(\u0027name\u0027, btrim(tm.place_name), \u0027address\u0027, nullif(btrim(tm.place_address), \u0027\u0027), \u0027latitude\u0027, tm.place_latitude, \u0027longitude\u0027, tm.place_longitude, \u0027provider\u0027, nullif(btrim(tm.place_provider), \u0027\u0027), \u0027providerPlaceId\u0027, nullif(btrim(tm.place_provider_id), \u0027\u0027)) AS snapshot, ((nullif(btrim(tm.place_provider), \u0027\u0027) IS NULL AND nullif(btrim(tm.place_provider_id), \u0027\u0027) IS NULL AND tm.place_latitude IS NULL AND tm.place_longitude IS NULL) OR (btrim(tm.place_provider) = \u0027kakao\u0027 AND nullif(btrim(tm.place_provider_id), \u0027\u0027) IS NOT NULL AND tm.place_latitude BETWEEN -90 AND 90 AND tm.place_longitude BETWEEN -180 AND 180)) AS valid_place FROM v1_tournament_fields f JOIN v1_team_matches tm ON tm.tournament_id = f.tournament_id AND (tm.field_id = f.id OR lower(btrim(tm.place_name)) = lower(btrim(f.name))) JOIN v1_tournaments t ON t.id = tm.tournament_id WHERE tm.deleted_at IS NULL AND t.deleted_at IS NULL AND (t.kind IN (\u0027regular_tournament\u0027, \u0027regular_league\u0027) OR t.kind IS NULL) AND tm.place_name IS NOT NULL AND btrim(tm.place_name) \u003c\u003e \u0027\u0027 AND lower(btrim(tm.place_name)) NOT IN (\u0027장소 미정\u0027, \u0027미정\u0027, \u0027tbd\u0027) ), grouped AS ( SELECT field_id, (array_agg(snapshot))[1] AS snapshot FROM places GROUP BY field_id HAVING count(DISTINCT snapshot) = 1 AND bool_and(valid_place) ) UPDATE v1_tournament_fields f SET place_snapshot = g.snapshot, version = f.version + 1, updated_at = CURRENT_TIMESTAMP FROM grouped g WHERE f.id = g.field_id AND f.place_snapshot IS NULL",
    reason: "User-approved full competition place/field integration (Task 20261082). This exact UPDATE enriches only NULL catalogue snapshots from unambiguous valid locations. Existing field IDs/names and all match addresses/coordinates/results/staff remain intact. Old APIs ignore place_snapshot, so rollback remains compatible.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261014000100_v1_competition_field_places/migration.sql",
    statement: "WITH candidates AS ( SELECT tm.id, (SELECT f.id FROM v1_tournament_fields f WHERE f.tournament_id = tm.tournament_id AND lower(btrim(f.name)) = lower(btrim(tm.place_name)) ORDER BY f.active DESC, f.sort_order, f.id LIMIT 1) AS field_id FROM v1_team_matches tm JOIN v1_tournaments t ON t.id = tm.tournament_id WHERE tm.deleted_at IS NULL AND t.deleted_at IS NULL AND tm.field_id IS NULL AND (t.kind IN (\u0027regular_tournament\u0027, \u0027regular_league\u0027) OR t.kind IS NULL) AND lower(btrim(tm.place_name)) NOT IN (\u0027\u0027, \u0027장소 미정\u0027, \u0027미정\u0027, \u0027tbd\u0027) ) UPDATE v1_team_matches tm SET field_id = c.field_id FROM candidates c WHERE tm.id = c.id AND c.field_id IS NOT NULL",
    reason: "User explicitly approved connecting all existing named unassigned fixtures (Task 20261082). This exact UPDATE changes only NULL field_id on nondeleted competition matches using a same-competition deterministic name lookup; existing assignments and every place/result/staff column are preserved. New scope membership follows existing field permissions as intended. Old APIs already support these field IDs; no deletion, constraint narrowing, or mandatory-column change.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261014180000_v1_game_roster_goalkeepers/migration.sql",
    statement: "INSERT INTO \"v1_game_roster_roles\" (\"game_id\", \"side_id\", \"team_id\", \"user_id\", \"goalkeeper\", \"updated_at\")\nSELECT DISTINCT g.id, s.id, s.team_id, p.user_id, true, CURRENT_TIMESTAMP\nFROM v1_games g\nJOIN v1_game_sides s ON s.game_id = g.id AND s.team_id IS NOT NULL\nJOIN v1_team_matches tm ON tm.id = g.team_match_id AND (tm.tournament_id IS NOT NULL OR tm.league_id IS NOT NULL)\nJOIN v1_competition_config_versions c ON c.id = g.competition_config_version_id\nJOIN LATERAL (\n SELECT l.id FROM v1_game_lineups l\n WHERE l.game_id = g.id AND l.side_id = s.id AND l.invalidated_at IS NULL\n ORDER BY CASE WHEN l.state IN ('SUBMITTED','LOCKED') THEN 0 ELSE 1 END, l.revision DESC LIMIT 1\n) chosen ON true\nJOIN v1_game_participants p ON p.lineup_id = chosen.id AND p.user_id IS NOT NULL\nWHERE p.position = COALESCE((SELECT pos->>'code' FROM jsonb_array_elements(CASE WHEN jsonb_typeof(c.lineup->'positions') = 'array' THEN c.lineup->'positions' ELSE '[]'::jsonb END) pos WHERE pos->>'goalkeeper' = 'true' LIMIT 1), 'GK')\nON CONFLICT (game_id, side_id, team_id, user_id) DO NOTHING",
    reason: "Task 20261082 (2026-10-14): copies existing GK positions into only the new v1_game_roster_roles table created earlier in this same migration. INSERT ... ON CONFLICT DO NOTHING never updates or deletes any source row; old APIs ignore the additive table, so rolling deployment and rollback keep their existing roster behavior. SUBMITTED/LOCKED-first selection matches the results selector. Existing game, lineup and participant tables and immutable historical migrations are unchanged. PostgreSQL replay and the real multi-GK/GOLEIRO/exclude-revoke integration scenario passed in CI 38507178317."
  },
  {
    file: "apps/v1_api/prisma/migrations/20261013100000_league_roster_limit_planned_fixtures/migration.sql",
    statement: "ALTER TABLE \"v1_tournaments\" ALTER COLUMN \"max_players\" DROP NOT NULL",
    reason:
      "League roster cap 'unlimited' (2026-10-13, user-approved). Dropping NOT NULL deletes no data and cannot reject an " +
      "existing row; the column default (10) is kept, so old writers that omit max_players still store 10 and tournaments " +
      "always write a value. Only leagues created or carried over by the new API store NULL. Rollback caveat (accepted): an " +
      "older API would treat those NULL caps as 0 and refuse roster additions (ROSTER_FULL) for just those leagues — it " +
      "fails closed with no data change, and redeploying the new API restores it.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261012023000_kakao_required_consent_disclosures/migration.sql",
    statement: "INSERT INTO \"v1_managed_terms_documents\" (\"id\", \"policy_id\", \"version\", \"title\", \"subtitle\", \"content\", \"content_hash\", \"change_summary\", \"requires_reconsent\", \"status\", \"effective_at\", \"published_at\", \"supersedes_document_id\", \"created_at\", \"updated_at\") VALUES ('a1170000-0000-4000-8000-000000000004', 'a1100000-0000-4000-8000-000000000004', 'v1.6', '개인정보처리방침', '회원가입 및 서비스 이용에 필요한 개인정보 수집·이용 동의예요.', $kakao$개인정보처리방침 아이위(IWI)(대표 김봉목, 이하 “회사”)는 팀밋(Teameet) 이용자의 개인정보를 중요하게 생각하며, 개인정보 보호 관련 법령을 준수하기 위해 다음과 같이 개인정보처리방침을 수립·공개합니다. 1. 개인정보의 처리 목적 회사는 다음의 목적을 위해 개인정보를 처리합니다. 1. 회원가입 및 계정 관리 2. 팀 생성 및 팀 가입 서비스 제공 3. 경기, 매칭, 용병, 모임 서비스 제공 4. 대회 신청 및 참가 관리 5. 참가비 입금 확인 및 환불 처리 6. 문의 및 신고 처리 7. 노쇼, 지각, 비매너 행위 확인 및 제재 관리 8. 서비스 개선 및 통계 분석 9. 이벤트, 대회, 제휴 혜택 안내 2. 처리하는 개인정보 항목 회원가입 시: 이름, 이메일, 휴대전화번호, 비밀번호, 생년월일, 성별, 만 14세 이상 여부 프로필 및 팀 기능 이용 시: 닉네임, 프로필 이미지, 활동 지역, 종목, 포지션, 실력 레벨, 팀명, 팀 소개, 팀 가입 및 탈퇴 이력 경기 및 대회 신청 시: 이름, 연락처, 생년월일, 성별, 팀명, 참가 종목, 포지션, 선출·비선출 여부, 참가 신청 내역 참가비 입금 및 환불 처리 시: 입금자명, 입금 여부, 입금 일시, 환불 계좌정보, 예금주명 문의 및 신고 처리 시: 이름, 연락처, 이메일, 문의 내용, 신고 내용, 첨부 자료 서비스 이용 과정에서 자동 생성되는 정보: 접속 IP, 쿠키, 서비스 이용 기록, 접속 로그, 기기 정보, 브라우저 정보, 운영체제 정보, 불량 이용 기록 3. 개인정보의 보유 및 이용 기간 회사는 개인정보 수집 및 이용 목적이 달성된 후 해당 정보를 지체 없이 파기합니다. 다만 다음의 경우 일정 기간 보관할 수 있습니다. 회원 정보: 회원 탈퇴 시까지. 단, 부정 이용 방지 및 분쟁 대응을 위해 탈퇴 후 최대 1년간 보관 가능 대회 및 경기 참가 정보: 대회 또는 경기 종료 후 최대 3년 결제 및 환불 관련 정보: 관련 법령상 보관 기간 또는 회계 처리 목적상 필요한 기간 문의 및 신고 처리 기록: 처리 완료 후 최대 3년 부정 이용 및 제재 기록: 서비스 질서 유지 및 재가입 방지를 위해 최대 3년 4. 만 14세 미만 아동의 개인정보 처리 회사는 원칙적으로 만 14세 미만 아동의 회원가입 및 서비스 이용을 허용하지 않습니다. 만 14세 미만 아동이 법정대리인 동의 없이 가입한 사실이 확인되는 경우 해당 계정을 제한하거나 삭제할 수 있습니다. 5. 개인정보의 제3자 제공 회사는 이용자의 개인정보를 원칙적으로 외부에 제공하지 않습니다. 다만 이용자가 사전에 동의한 경우, 법령에 따른 요청이 있는 경우, 대회 운영 및 안전관리를 위해 필요한 범위에서 동의를 받은 경우에는 개인정보를 제공할 수 있습니다. 6. 개인정보 처리업무의 위탁 회사는 원활한 서비스 제공을 위해 문자, 알림톡, 이메일 발송, 서버 호스팅, 결제 및 입금 확인, 고객 문의 관리, 대회 운영 보조, 사진 및 영상 촬영·편집 업무를 외부에 위탁할 수 있습니다. 위탁 업무가 발생하는 경우 수탁자, 위탁 업무 내용, 보유 및 이용 기간을 본 방침 또는 별도 공지를 통해 공개합니다. 7. 개인정보의 파기 절차 및 방법 회원이 탈퇴를 요청하면 30일의 유예기간 동안 계정을 삭제하지 않고 보관하며, 이 기간에는 고객센터를 통해 계정 복구를 요청할 수 있습니다. 유예기간이 지나면 계정과 개인정보를 파기합니다. 다만 3. 개인정보의 보유 및 이용 기간에 따라 보관이 필요한 정보는 해당 기간 동안 보관한 뒤 파기합니다. 전자적 파일 형태의 개인정보는 복구 및 재생이 불가능한 방법으로 삭제합니다. 종이 문서 형태의 개인정보는 분쇄하거나 소각하여 파기합니다. 8. 이용자의 권리 이용자는 언제든지 개인정보 열람, 정정, 삭제, 처리정지, 동의 철회, 회원 탈퇴를 요청할 수 있습니다. 회사는 이용자의 요청을 확인한 후 관련 법령에 따라 지체 없이 조치합니다. 9. 개인정보의 안전성 확보조치 회사는 개인정보 접근 권한 관리, 개인정보 처리 담당자 최소화, 비밀번호 암호화, 보안 조치, 접속 기록 보관 및 점검 등 필요한 안전성 확보조치를 시행합니다. 10. 개인정보 보호책임자 성명: 김봉목 직책: 대표 이메일: teameetsports@naver.com 회사명: 아이위(IWI) 대표자: 김봉목 사업자등록번호: 759-31-01615 주소: 경기도 평택시 탄현1로 108, 105호(서정동) 11. Android 앱에서의 개인정보 처리 Android 앱은 teameet.co.kr 서비스를 WebView로 제공하며 로그인 세션을 위한 쿠키와 서비스 이용 기록을 처리합니다. 이용자가 앱에서 알림 수신에 명시적으로 동의하면 Firebase Cloud Messaging 알림 전송을 위해 앱 설치 식별자, FCM 토큰, 앱 버전, 기기 제조사·모델 정보를 처리합니다. 로그아웃하면 서버에서 해당 계정의 푸시 등록을 해제하며, 재로그인 시 알림 설정을 복원하기 위해 기기의 알림 동의와 FCM 토큰은 유지합니다. 알림 동의를 철회하거나 시스템 알림 권한을 철회하면 기기에 저장한 토큰을 지우고 Firebase에 토큰 삭제를 요청합니다. Firebase Cloud Messaging 제공 과정에서는 Google이 수탁자로서 관련 정보를 처리할 수 있습니다. 이용자가 현재 위치 기능을 직접 실행한 경우에만 Android의 대략적 위치 권한을 요청합니다. 제공된 좌표는 가까운 지역을 확인하기 위해 회사 서버로 전송되고, 현재 날씨 제공을 위해 Open-Meteo에 전송될 수 있습니다. 위치 권한을 거부해도 위치 기반 편의 기능을 제외한 서비스는 이용할 수 있습니다. 사진·파일은 이용자가 파일 선택기를 직접 실행하고 제출한 경우에만 업로드됩니다. 앱은 기기 저장소 전체를 조회하는 권한을 요청하지 않습니다. 계정 삭제는 앱의 설정 > 회원 탈퇴에서 직접 진행하거나 https://teameet.co.kr/account-deletion 에서 요청할 수 있습니다. 법령상 보관 의무가 있는 정보를 제외한 계정 연결 정보는 처리 목적이 끝난 뒤 파기합니다. 시행일: 2026년 7월 1일 12. 채팅 신고와 차단 채팅 신고 시 신고 대상 메시지, 작성자 식별자, 신고 사유와 처리 내역을 문의·신고 처리 목적으로 보관합니다. 채팅 사용자 차단 시 차단한 사용자와 대상 사용자 식별자를 차단 해제 또는 계정 최종 삭제까지 보관합니다. 차단하면 서로의 채팅 메시지와 새 메시지 알림을 받지 않습니다. 13. 카카오 로그인으로 수집하는 정보 카카오 로그인을 통한 회원가입 시 카카오로부터 서비스 회원번호를 제공받아 계정을 관리합니다. 회원가입을 위해 카카오 동의 화면에서 이메일, 이름, 휴대전화번호, 성별, 생년월일(출생 연도·생일)을 필수 제공 항목으로 요청합니다. 이용자가 이 필수 정보 제공에 동의하지 않으면 카카오 회원가입을 완료할 수 없습니다. 이 경우 회원가입 없이 게스트로 서비스를 둘러볼 수 있습니다. 카카오 닉네임과 프로필 이미지는 선택 항목입니다. 카카오 닉네임이 제공되면 가입 중 Teameet 프로필 닉네임의 초기값으로 활용될 수 있습니다. Teameet 프로필 닉네임은 별도 항목으로 사용자가 확인하고 변경할 수 있으며, 카카오 닉네임을 제공하지 않아도 가입할 수 있습니다. 프로필 이미지를 제공하지 않아도 회원가입과 서비스 이용이 가능합니다. 카카오 비밀번호, CI(연계정보), 배송지, 별도의 연령대 정보는 수집하지 않습니다. 이메일과 휴대전화번호는 계정 연락처 등록, 중복 가입 확인 및 기존 계정과 카카오 로그인 연결에 이용합니다. 카카오가 이메일 소유를 확인해 제공한 이메일과 제공된 휴대전화번호는 동일한 값으로 가입·연결할 때 추가 인증번호 입력 없이 처리합니다. 사용자가 다른 휴대전화번호를 직접 입력하거나 기존 번호를 변경하면 해당 번호를 별도로 확인합니다. 카카오 전화번호 제공은 통신사 본인확인이나 CI 인증을 뜻하지 않습니다. 서로 다른 회원의 정보가 충돌하거나 기존 계정 연락처의 소유가 확인되지 않은 경우 자동으로 계정을 연결하지 않습니다. 이름은 참가자 명단과 경기·대회 운영, 성별과 생년월일은 참가 조건 확인 및 연령 계산에 이용합니다. 생일이 음력이거나 출생 연도 또는 생일이 일부만 제공되면 양력 생년월일을 직접 입력하도록 요청할 수 있습니다. 카카오 필수 정보 제공을 거부한 경우에도 게스트로 서비스 둘러보기가 가능합니다. 제공받은 정보와 계정 연결·연락처 확인 이력은 계정 관리 목적으로 보관하며, 회원 탈퇴 시 30일의 유예기간이 지난 후 개인정보처리방침의 파기 절차를 적용합니다. 관련 법령에 따른 보관 의무가 있는 정보는 해당 의무에 필요한 범위와 기간에 한해 보관합니다. 최종 변경일: 2026년 10월 12일$kakao$, '749a75755e35b685985da60089b5bd9ef13fa96d281d95d8fa9cf6527a918ba3', '카카오 회원가입 필수 제공항목과 사업자 정보를 명확히 안내', false, 'published'::\"V1TermsDocumentStatus\", '2026-10-12T00:00:00.000Z'::timestamptz, CURRENT_TIMESTAMP, 'a1160000-0000-4000-8000-000000000004', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP) ON CONFLICT (\"policy_id\", \"version\") DO NOTHING",
    reason: "User-authorized Kakao mandatory consent alignment 2026-10-12: append-only privacy_policy v1.6 and signup_privacy v1.3, preserving prior documents and acceptance history. Exact id/version/hash/predecessor guards fail on drift. No user, consent, placement, or schema mutation; requires_reconsent=false avoids a new global login gate. Previous production and alpha APIs already read this compatible document shape."
  },
  {
    file: "apps/v1_api/prisma/migrations/20261012023000_kakao_required_consent_disclosures/migration.sql",
    statement: "INSERT INTO \"v1_managed_terms_documents\" (\"id\", \"policy_id\", \"version\", \"title\", \"subtitle\", \"content\", \"content_hash\", \"change_summary\", \"requires_reconsent\", \"status\", \"effective_at\", \"published_at\", \"supersedes_document_id\", \"created_at\", \"updated_at\") VALUES ('a1170000-0000-4000-8000-000000000002', 'a1100000-0000-4000-8000-000000000002', 'v1.3', '개인정보 수집 및 이용 동의', '회원가입 및 서비스 이용에 필요한 개인정보 수집·이용 동의예요.', $kakao$개인정보 수집 및 이용 동의 아이위(IWI)(대표 김봉목, 이하 “회사”)는 팀밋(Teameet) 서비스 제공을 위해 아래와 같이 개인정보를 수집 및 이용합니다. 1. 수집 항목 이메일 회원가입 시 필수 항목: 이름, 이메일, 휴대전화번호, 비밀번호, 생년월일, 성별, 만 14세 이상 여부 카카오 로그인 회원가입 시 수집하는 필수 정보: 이메일, 이름, 휴대전화번호, 성별, 생년월일(출생 연도·생일), 카카오 서비스 회원번호 카카오 로그인을 통한 회원가입을 위해 위 필수 정보의 제공 동의가 필요합니다. 필수 정보 제공을 거부하면 카카오 회원가입을 완료할 수 없지만, 가입하지 않고 게스트로 서비스를 둘러볼 수 있습니다. 카카오 닉네임과 프로필 이미지는 선택 정보입니다. 카카오 닉네임이 제공되면 가입 중 Teameet 프로필 닉네임의 초기값으로 활용될 수 있습니다. Teameet 프로필 닉네임은 별도 항목으로 사용자가 확인하고 변경할 수 있으며, 카카오 닉네임을 제공하지 않아도 가입할 수 있습니다. 프로필 이미지를 제공하지 않아도 가입할 수 있습니다. 카카오 비밀번호, CI(연계정보), 배송지, 별도의 연령대 정보는 수집하지 않습니다. 이용 목적: 이메일과 휴대전화번호는 계정 연락처 등록, 중복 가입 확인 및 기존 계정과 카카오 로그인 연결에 이용합니다. 카카오가 이메일 소유를 확인해 제공한 이메일과 제공된 휴대전화번호는 동일한 값으로 가입·연결할 때 추가 인증번호 입력 없이 이용합니다. 사용자가 전화번호를 직접 입력하거나 변경하면 해당 번호를 별도로 확인합니다. 카카오 전화번호 제공은 통신사 본인확인이나 CI 인증을 뜻하지 않습니다. 서로 다른 회원의 연락처가 일치하지 않거나 기존 계정 연락처 소유가 확인되지 않으면 자동으로 계정을 연결하지 않습니다. 이름은 참가자 명단과 경기·대회 운영, 성별과 생년월일은 참가 조건 확인 및 연령 계산에 이용합니다. 음력 생일 또는 출생 연도·생일 중 일부만 제공된 경우 양력 생년월일을 직접 입력할 수 있습니다. 제공받은 정보와 계정 연결·연락처 확인 이력은 계정 관리 목적으로 보관하며, 회원 탈퇴 시 30일의 유예기간이 지난 후 개인정보처리방침의 파기 절차를 적용합니다. 관련 법령에 따른 보관 의무가 있는 정보는 해당 의무에 필요한 범위와 기간에 한해 보관합니다. 프로필 및 팀 기능 이용 시: 닉네임, 프로필 이미지, 활동 지역, 종목, 포지션, 실력 레벨, 팀명, 팀 소개, 팀 가입 및 탈퇴 이력 서비스 이용 과정에서 자동 수집될 수 있는 정보: 접속 IP, 쿠키, 서비스 이용 기록, 접속 로그, 기기 정보, 브라우저 정보, 운영체제 정보, 불량 이용 기록 2. 이용 목적 회사는 수집한 개인정보를 다음 목적으로 이용합니다. 1. 회원가입 및 본인 확인 2. 계정 관리 3. 팀 생성, 팀 가입, 팀원 모집 4. 경기 매칭 및 서비스 이용 5. 대회 신청 및 참가 관리 6. 문의 및 신고 처리 7. 부정 이용 방지 8. 서비스 운영 및 개선 3. 보유 및 이용 기간 개인정보는 회원 탈퇴 요청 후 30일의 유예기간이 지난 뒤 파기합니다. 단, 관련 법령에 따라 보관이 필요한 경우, 분쟁 대응이 필요한 경우, 부정 이용 방지가 필요한 경우에는 필요한 기간 동안 보관할 수 있습니다. 4. 동의 거부 안내 이용자는 개인정보 수집 및 이용에 동의하지 않을 권리가 있습니다. 다만 필수 개인정보 수집 및 이용에 동의하지 않을 경우 회원가입 및 팀밋 서비스 이용이 제한됩니다. 5. 개인정보 보호책임자 성명: 김봉목 직책: 대표 이메일: teameetsports@naver.com 회사명: 아이위(IWI) 대표자: 김봉목 사업자등록번호: 759-31-01615 주소: 경기도 평택시 탄현1로 108, 105호(서정동) 시행일: 2026년 10월 12일$kakao$, '8350651ffe6177d0277bcd92861cde3bfa5b6f9e2d38f87de82edadcb7624e55', '카카오 필수 회원가입 정보, 선택 프로필 항목과 사업자 정보 명시', false, 'published'::\"V1TermsDocumentStatus\", '2026-10-12T00:00:00.000Z'::timestamptz, CURRENT_TIMESTAMP, 'a1160000-0000-4000-8000-000000000002', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP) ON CONFLICT (\"policy_id\", \"version\") DO NOTHING",
    reason: "User-authorized Kakao mandatory consent alignment 2026-10-12: append-only privacy_policy v1.6 and signup_privacy v1.3, preserving prior documents and acceptance history. Exact id/version/hash/predecessor guards fail on drift. No user, consent, placement, or schema mutation; requires_reconsent=false avoids a new global login gate. Previous production and alpha APIs already read this compatible document shape."
  },
  {
    file: "apps/v1_api/prisma/migrations/20261012023000_kakao_required_consent_disclosures/migration.sql",
    statement: "DO $kakao_doc_guard$ BEGIN IF NOT EXISTS (SELECT 1 FROM \"v1_managed_terms_documents\" WHERE \"id\" = 'a1170000-0000-4000-8000-000000000004' AND \"policy_id\" = 'a1100000-0000-4000-8000-000000000004' AND \"version\" = 'v1.6' AND \"title\" = '개인정보처리방침' AND \"subtitle\" = '회원가입 및 서비스 이용에 필요한 개인정보 수집·이용 동의예요.' AND \"change_summary\" = '카카오 회원가입 필수 제공항목과 사업자 정보를 명확히 안내' AND \"content_hash\" = '749a75755e35b685985da60089b5bd9ef13fa96d281d95d8fa9cf6527a918ba3' AND md5(\"content\") = '5245e5c700fd7561e34d52e46a3155d5' AND \"requires_reconsent\" = false AND \"status\" = 'published' AND \"effective_at\" = '2026-10-12T00:00:00.000Z'::timestamptz AND \"published_at\" IS NOT NULL AND \"supersedes_document_id\" = 'a1160000-0000-4000-8000-000000000004') THEN RAISE EXCEPTION 'Kakao required consent canonical document conflict: privacy_policy' USING ERRCODE = '23514'; END IF; END $kakao_doc_guard$",
    reason: "User-authorized Kakao mandatory consent alignment 2026-10-12: append-only privacy_policy v1.6 and signup_privacy v1.3, preserving prior documents and acceptance history. Exact id/version/hash/predecessor guards fail on drift. No user, consent, placement, or schema mutation; requires_reconsent=false avoids a new global login gate. Previous production and alpha APIs already read this compatible document shape."
  },
  {
    file: "apps/v1_api/prisma/migrations/20261012023000_kakao_required_consent_disclosures/migration.sql",
    statement: "DO $kakao_doc_guard$ BEGIN IF NOT EXISTS (SELECT 1 FROM \"v1_managed_terms_documents\" WHERE \"id\" = 'a1170000-0000-4000-8000-000000000002' AND \"policy_id\" = 'a1100000-0000-4000-8000-000000000002' AND \"version\" = 'v1.3' AND \"title\" = '개인정보 수집 및 이용 동의' AND \"subtitle\" = '회원가입 및 서비스 이용에 필요한 개인정보 수집·이용 동의예요.' AND \"change_summary\" = '카카오 필수 회원가입 정보, 선택 프로필 항목과 사업자 정보 명시' AND \"content_hash\" = '8350651ffe6177d0277bcd92861cde3bfa5b6f9e2d38f87de82edadcb7624e55' AND md5(\"content\") = '296f6a6d46ae385b609b8627f19059eb' AND \"requires_reconsent\" = false AND \"status\" = 'published' AND \"effective_at\" = '2026-10-12T00:00:00.000Z'::timestamptz AND \"published_at\" IS NOT NULL AND \"supersedes_document_id\" = 'a1160000-0000-4000-8000-000000000002') THEN RAISE EXCEPTION 'Kakao required consent canonical document conflict: signup_privacy' USING ERRCODE = '23514'; END IF; END $kakao_doc_guard$",
    reason: "User-authorized Kakao mandatory consent alignment 2026-10-12: append-only privacy_policy v1.6 and signup_privacy v1.3, preserving prior documents and acceptance history. Exact id/version/hash/predecessor guards fail on drift. No user, consent, placement, or schema mutation; requires_reconsent=false avoids a new global login gate. Previous production and alpha APIs already read this compatible document shape."
  },
  {
    file: "apps/v1_api/prisma/migrations/20261012013000_kakao_consent_disclosures/migration.sql",
    statement: "INSERT INTO \"v1_managed_terms_documents\" (\"id\", \"policy_id\", \"version\", \"title\", \"subtitle\", \"content\", \"content_hash\", \"change_summary\", \"requires_reconsent\", \"status\", \"effective_at\", \"published_at\", \"supersedes_document_id\", \"created_at\", \"updated_at\") VALUES ('a1160000-0000-4000-8000-000000000004', 'a1100000-0000-4000-8000-000000000004', 'v1.5', '개인정보처리방침', '회원가입 및 서비스 이용에 필요한 개인정보 수집·이용 동의예요.', '개인정보처리방침 아이위(IWI)(대표 김봉목, 이하 “회사”)는 팀밋(Teameet) 이용자의 개인정보를 중요하게 생각하며, 개인정보 보호 관련 법령을 준수하기 위해 다음과 같이 개인정보처리방침을 수립·공개합니다. 1. 개인정보의 처리 목적 회사는 다음의 목적을 위해 개인정보를 처리합니다. 1. 회원가입 및 계정 관리 2. 팀 생성 및 팀 가입 서비스 제공 3. 경기, 매칭, 용병, 모임 서비스 제공 4. 대회 신청 및 참가 관리 5. 참가비 입금 확인 및 환불 처리 6. 문의 및 신고 처리 7. 노쇼, 지각, 비매너 행위 확인 및 제재 관리 8. 서비스 개선 및 통계 분석 9. 이벤트, 대회, 제휴 혜택 안내 2. 처리하는 개인정보 항목 회원가입 시: 이름, 이메일, 휴대전화번호, 비밀번호, 생년월일, 성별, 만 14세 이상 여부 프로필 및 팀 기능 이용 시: 닉네임, 프로필 이미지, 활동 지역, 종목, 포지션, 실력 레벨, 팀명, 팀 소개, 팀 가입 및 탈퇴 이력 경기 및 대회 신청 시: 이름, 연락처, 생년월일, 성별, 팀명, 참가 종목, 포지션, 선출·비선출 여부, 참가 신청 내역 참가비 입금 및 환불 처리 시: 입금자명, 입금 여부, 입금 일시, 환불 계좌정보, 예금주명 문의 및 신고 처리 시: 이름, 연락처, 이메일, 문의 내용, 신고 내용, 첨부 자료 서비스 이용 과정에서 자동 생성되는 정보: 접속 IP, 쿠키, 서비스 이용 기록, 접속 로그, 기기 정보, 브라우저 정보, 운영체제 정보, 불량 이용 기록 3. 개인정보의 보유 및 이용 기간 회사는 개인정보 수집 및 이용 목적이 달성된 후 해당 정보를 지체 없이 파기합니다. 다만 다음의 경우 일정 기간 보관할 수 있습니다. 회원 정보: 회원 탈퇴 시까지. 단, 부정 이용 방지 및 분쟁 대응을 위해 탈퇴 후 최대 1년간 보관 가능 대회 및 경기 참가 정보: 대회 또는 경기 종료 후 최대 3년 결제 및 환불 관련 정보: 관련 법령상 보관 기간 또는 회계 처리 목적상 필요한 기간 문의 및 신고 처리 기록: 처리 완료 후 최대 3년 부정 이용 및 제재 기록: 서비스 질서 유지 및 재가입 방지를 위해 최대 3년 4. 만 14세 미만 아동의 개인정보 처리 회사는 원칙적으로 만 14세 미만 아동의 회원가입 및 서비스 이용을 허용하지 않습니다. 만 14세 미만 아동이 법정대리인 동의 없이 가입한 사실이 확인되는 경우 해당 계정을 제한하거나 삭제할 수 있습니다. 5. 개인정보의 제3자 제공 회사는 이용자의 개인정보를 원칙적으로 외부에 제공하지 않습니다. 다만 이용자가 사전에 동의한 경우, 법령에 따른 요청이 있는 경우, 대회 운영 및 안전관리를 위해 필요한 범위에서 동의를 받은 경우에는 개인정보를 제공할 수 있습니다. 6. 개인정보 처리업무의 위탁 회사는 원활한 서비스 제공을 위해 문자, 알림톡, 이메일 발송, 서버 호스팅, 결제 및 입금 확인, 고객 문의 관리, 대회 운영 보조, 사진 및 영상 촬영·편집 업무를 외부에 위탁할 수 있습니다. 위탁 업무가 발생하는 경우 수탁자, 위탁 업무 내용, 보유 및 이용 기간을 본 방침 또는 별도 공지를 통해 공개합니다. 7. 개인정보의 파기 절차 및 방법 회원이 탈퇴를 요청하면 30일의 유예기간 동안 계정을 삭제하지 않고 보관하며, 이 기간에는 고객센터를 통해 계정 복구를 요청할 수 있습니다. 유예기간이 지나면 계정과 개인정보를 파기합니다. 다만 3. 개인정보의 보유 및 이용 기간에 따라 보관이 필요한 정보는 해당 기간 동안 보관한 뒤 파기합니다. 전자적 파일 형태의 개인정보는 복구 및 재생이 불가능한 방법으로 삭제합니다. 종이 문서 형태의 개인정보는 분쇄하거나 소각하여 파기합니다. 8. 이용자의 권리 이용자는 언제든지 개인정보 열람, 정정, 삭제, 처리정지, 동의 철회, 회원 탈퇴를 요청할 수 있습니다. 회사는 이용자의 요청을 확인한 후 관련 법령에 따라 지체 없이 조치합니다. 9. 개인정보의 안전성 확보조치 회사는 개인정보 접근 권한 관리, 개인정보 처리 담당자 최소화, 비밀번호 암호화, 보안 조치, 접속 기록 보관 및 점검 등 필요한 안전성 확보조치를 시행합니다. 10. 개인정보 보호책임자 성명: 김봉목 직책: 대표 이메일: teameetsports@naver.com 회사명: 아이위(IWI) 대표자: 김봉목 11. Android 앱에서의 개인정보 처리 Android 앱은 teameet.co.kr 서비스를 WebView로 제공하며 로그인 세션을 위한 쿠키와 서비스 이용 기록을 처리합니다. 이용자가 앱에서 알림 수신에 명시적으로 동의하면 Firebase Cloud Messaging 알림 전송을 위해 앱 설치 식별자, FCM 토큰, 앱 버전, 기기 제조사·모델 정보를 처리합니다. 로그아웃하면 서버에서 해당 계정의 푸시 등록을 해제하며, 재로그인 시 알림 설정을 복원하기 위해 기기의 알림 동의와 FCM 토큰은 유지합니다. 알림 동의를 철회하거나 시스템 알림 권한을 철회하면 기기에 저장한 토큰을 지우고 Firebase에 토큰 삭제를 요청합니다. Firebase Cloud Messaging 제공 과정에서는 Google이 수탁자로서 관련 정보를 처리할 수 있습니다. 이용자가 현재 위치 기능을 직접 실행한 경우에만 Android의 대략적 위치 권한을 요청합니다. 제공된 좌표는 가까운 지역을 확인하기 위해 회사 서버로 전송되고, 현재 날씨 제공을 위해 Open-Meteo에 전송될 수 있습니다. 위치 권한을 거부해도 위치 기반 편의 기능을 제외한 서비스는 이용할 수 있습니다. 사진·파일은 이용자가 파일 선택기를 직접 실행하고 제출한 경우에만 업로드됩니다. 앱은 기기 저장소 전체를 조회하는 권한을 요청하지 않습니다. 계정 삭제는 앱의 설정 > 회원 탈퇴에서 직접 진행하거나 https://teameet.co.kr/account-deletion 에서 요청할 수 있습니다. 법령상 보관 의무가 있는 정보를 제외한 계정 연결 정보는 처리 목적이 끝난 뒤 파기합니다. 시행일: 2026년 7월 1일 12. 채팅 신고와 차단 채팅 신고 시 신고 대상 메시지, 작성자 식별자, 신고 사유와 처리 내역을 문의·신고 처리 목적으로 보관합니다. 채팅 사용자 차단 시 차단한 사용자와 대상 사용자 식별자를 차단 해제 또는 계정 최종 삭제까지 보관합니다. 차단하면 서로의 채팅 메시지와 새 메시지 알림을 받지 않습니다. 13. 카카오 로그인으로 수집하는 정보 카카오 로그인을 선택한 경우 카카오로부터 서비스 회원번호를 제공받아 로그인 및 계정을 관리합니다. 이용자가 카카오 정보 제공에 동의한 범위에서 이메일, 이름, 전화번호, 성별, 생일 및 출생 연도, 닉네임, 프로필 이미지를 제공받습니다. 카카오 비밀번호, CI(연계정보), 배송지, 별도의 연령대 정보는 수집하지 않습니다. 이메일과 전화번호는 계정 연락처 등록, 중복 가입 확인 및 기존 계정과 카카오 로그인 연결에 이용합니다. 카카오에서 확인된 이메일과 제공된 전화번호는 추가 인증번호 입력 없이 이용할 수 있습니다. 서로 다른 회원의 정보가 충돌하거나 기존 계정의 연락처가 확인되지 않은 경우 자동으로 계정을 합치지 않습니다. 전화번호 제공을 통신사 본인확인이나 CI 인증 결과로 저장하지 않습니다. 이름은 참가자 명단과 경기·대회 운영, 성별과 생년월일은 참가 조건 확인 및 연령 계산, 닉네임과 프로필 이미지는 서비스 내 프로필 표시에 이용합니다. 음력 생일 또는 출생 연도·생일 중 일부만 제공된 경우 양력 생년월일을 직접 입력할 수 있습니다. 카카오 정보 제공은 선택 동의입니다. 동의하지 않아도 서비스 둘러보기와 기본 계정 이용이 가능하며, 팀 생성·경기 및 대회 참가 등 필요한 기능을 이용할 때 해당 정보를 직접 입력하도록 요청할 수 있습니다. 별도 전화번호를 직접 입력하거나 변경하는 경우에는 그 번호를 확인합니다. 마케팅 동의와 경기 기록 공개 동의는 별도 선택 항목이며 카카오 정보 제공에 동의했다고 자동 동의 처리하지 않습니다. 제공받은 정보와 계정 연결·연락처 확인 이력은 계정 관리 목적으로 보관하며, 회원 탈퇴 시 30일의 유예기간이 지난 후 개인정보처리방침의 파기 절차를 적용합니다. 관련 법령에 따른 보관 의무가 있는 정보는 해당 의무에 필요한 범위와 기간에 한해 보관합니다. 최종 변경일: 2026년 10월 12일', '91b8a1e88345326ba3b91b7cd72412b81a906b7df03f59801ce2ff6f913a052f', '카카오 로그인 정보 제공 항목·선택 동의·계정 연결 및 보유 기간 명시', false, 'published'::\"V1TermsDocumentStatus\", '2026-10-12T00:00:00.000Z'::timestamptz, CURRENT_TIMESTAMP, 'a1150000-0000-4000-8000-000000000004', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP) ON CONFLICT (\"policy_id\", \"version\") DO NOTHING",
    reason: "Kakao contact consent review 2026-10-12 (#1837): new immutable privacy_policy v1.5 and signup_privacy v1.2 only, ON CONFLICT DO NOTHING, followed by exact hash and predecessor guards. No prior documents, acceptance events, user rows or schema are changed. requires_reconsent=false preserves current session behavior; provider sharing remains separate opt-in consent. Old and new app versions both read these backward-compatible document rows."
  },
  {
    file: "apps/v1_api/prisma/migrations/20261012013000_kakao_consent_disclosures/migration.sql",
    statement: "DO $kakao_privacy_guard$ BEGIN IF NOT EXISTS (SELECT 1 FROM \"v1_managed_terms_documents\" WHERE \"id\" = 'a1160000-0000-4000-8000-000000000004' AND \"policy_id\" = 'a1100000-0000-4000-8000-000000000004' AND \"version\" = 'v1.5' AND \"content_hash\" = '91b8a1e88345326ba3b91b7cd72412b81a906b7df03f59801ce2ff6f913a052f' AND md5(\"content\") = 'd47ed35337600c7c3d6038383fb3a42d' AND \"status\" = 'published' AND \"supersedes_document_id\" = 'a1150000-0000-4000-8000-000000000004') THEN RAISE EXCEPTION 'Kakao privacy canonical document conflict' USING ERRCODE = '23514'; END IF; END $kakao_privacy_guard$",
    reason: "Kakao contact consent review 2026-10-12 (#1837): new immutable privacy_policy v1.5 and signup_privacy v1.2 only, ON CONFLICT DO NOTHING, followed by exact hash and predecessor guards. No prior documents, acceptance events, user rows or schema are changed. requires_reconsent=false preserves current session behavior; provider sharing remains separate opt-in consent. Old and new app versions both read these backward-compatible document rows."
  },
  {
    file: "apps/v1_api/prisma/migrations/20261012013000_kakao_consent_disclosures/migration.sql",
    statement: "INSERT INTO \"v1_managed_terms_documents\" (\"id\", \"policy_id\", \"version\", \"title\", \"subtitle\", \"content\", \"content_hash\", \"change_summary\", \"requires_reconsent\", \"status\", \"effective_at\", \"published_at\", \"supersedes_document_id\", \"created_at\", \"updated_at\") VALUES ('a1160000-0000-4000-8000-000000000002', 'a1100000-0000-4000-8000-000000000002', 'v1.2', '개인정보 수집 및 이용 동의', '회원가입 및 서비스 이용에 필요한 개인정보 수집·이용 동의예요.', '개인정보 수집 및 이용 동의 아이위(IWI)(대표 김봉목, 이하 “회사”)는 팀밋(Teameet) 서비스 제공을 위해 아래와 같이 개인정보를 수집 및 이용합니다. 1. 수집 항목 이메일 회원가입 시 필수 항목: 이름, 이메일, 휴대전화번호, 비밀번호, 생년월일, 성별, 만 14세 이상 여부 카카오 로그인으로 수집하는 정보 카카오 로그인을 선택한 경우 카카오로부터 서비스 회원번호를 제공받아 로그인 및 계정을 관리합니다. 이용자가 카카오 정보 제공에 동의한 범위에서 이메일, 이름, 전화번호, 성별, 생일 및 출생 연도, 닉네임, 프로필 이미지를 제공받습니다. 카카오 비밀번호, CI(연계정보), 배송지, 별도의 연령대 정보는 수집하지 않습니다. 이메일과 전화번호는 계정 연락처 등록, 중복 가입 확인 및 기존 계정과 카카오 로그인 연결에 이용합니다. 카카오에서 확인된 이메일과 제공된 전화번호는 추가 인증번호 입력 없이 이용할 수 있습니다. 서로 다른 회원의 정보가 충돌하거나 기존 계정의 연락처가 확인되지 않은 경우 자동으로 계정을 합치지 않습니다. 전화번호 제공을 통신사 본인확인이나 CI 인증 결과로 저장하지 않습니다. 이름은 참가자 명단과 경기·대회 운영, 성별과 생년월일은 참가 조건 확인 및 연령 계산, 닉네임과 프로필 이미지는 서비스 내 프로필 표시에 이용합니다. 음력 생일 또는 출생 연도·생일 중 일부만 제공된 경우 양력 생년월일을 직접 입력할 수 있습니다. 카카오 정보 제공은 선택 동의입니다. 동의하지 않아도 서비스 둘러보기와 기본 계정 이용이 가능하며, 팀 생성·경기 및 대회 참가 등 필요한 기능을 이용할 때 해당 정보를 직접 입력하도록 요청할 수 있습니다. 별도 전화번호를 직접 입력하거나 변경하는 경우에는 그 번호를 확인합니다. 마케팅 동의와 경기 기록 공개 동의는 별도 선택 항목이며 카카오 정보 제공에 동의했다고 자동 동의 처리하지 않습니다. 제공받은 정보와 계정 연결·연락처 확인 이력은 계정 관리 목적으로 보관하며, 회원 탈퇴 시 30일의 유예기간이 지난 후 개인정보처리방침의 파기 절차를 적용합니다. 관련 법령에 따른 보관 의무가 있는 정보는 해당 의무에 필요한 범위와 기간에 한해 보관합니다. 프로필 및 팀 기능 이용 시: 닉네임, 프로필 이미지, 활동 지역, 종목, 포지션, 실력 레벨, 팀명, 팀 소개, 팀 가입 및 탈퇴 이력 서비스 이용 과정에서 자동 수집될 수 있는 정보: 접속 IP, 쿠키, 서비스 이용 기록, 접속 로그, 기기 정보, 브라우저 정보, 운영체제 정보, 불량 이용 기록 2. 이용 목적 회사는 수집한 개인정보를 다음 목적으로 이용합니다. 1. 회원가입 및 본인 확인 2. 계정 관리 3. 팀 생성, 팀 가입, 팀원 모집 4. 경기 매칭 및 서비스 이용 5. 대회 신청 및 참가 관리 6. 문의 및 신고 처리 7. 부정 이용 방지 8. 서비스 운영 및 개선 3. 보유 및 이용 기간 개인정보는 회원 탈퇴 요청 후 30일의 유예기간이 지난 뒤 파기합니다. 단, 관련 법령에 따라 보관이 필요한 경우, 분쟁 대응이 필요한 경우, 부정 이용 방지가 필요한 경우에는 필요한 기간 동안 보관할 수 있습니다. 4. 동의 거부 안내 이용자는 개인정보 수집 및 이용에 동의하지 않을 권리가 있습니다. 다만 필수 개인정보 수집 및 이용에 동의하지 않을 경우 회원가입 및 팀밋 서비스 이용이 제한됩니다. 5. 개인정보 보호책임자 성명: 김봉목 직책: 대표 이메일: teameetsports@naver.com 회사명: 아이위(IWI) 대표자: 김봉목 시행일: 2026년 10월 12일', 'cac4a9fdc19afe9089667fa47e14dd7f8c911575348cb4f192164209ab0ac3ba', '카카오 로그인 정보 제공 항목·선택 동의·계정 연결 및 보유 기간 명시', false, 'published'::\"V1TermsDocumentStatus\", '2026-10-12T00:00:00.000Z'::timestamptz, CURRENT_TIMESTAMP, 'a1110000-0000-4000-8000-000000000002', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP) ON CONFLICT (\"policy_id\", \"version\") DO NOTHING",
    reason: "Kakao contact consent review 2026-10-12 (#1837): new immutable privacy_policy v1.5 and signup_privacy v1.2 only, ON CONFLICT DO NOTHING, followed by exact hash and predecessor guards. No prior documents, acceptance events, user rows or schema are changed. requires_reconsent=false preserves current session behavior; provider sharing remains separate opt-in consent. Old and new app versions both read these backward-compatible document rows."
  },
  {
    file: "apps/v1_api/prisma/migrations/20261012013000_kakao_consent_disclosures/migration.sql",
    statement: "DO $kakao_privacy_guard$ BEGIN IF NOT EXISTS (SELECT 1 FROM \"v1_managed_terms_documents\" WHERE \"id\" = 'a1160000-0000-4000-8000-000000000002' AND \"policy_id\" = 'a1100000-0000-4000-8000-000000000002' AND \"version\" = 'v1.2' AND \"content_hash\" = 'cac4a9fdc19afe9089667fa47e14dd7f8c911575348cb4f192164209ab0ac3ba' AND md5(\"content\") = '81fdba7d6beb6499912ba2c247dd2d2b' AND \"status\" = 'published' AND \"supersedes_document_id\" = 'a1110000-0000-4000-8000-000000000002') THEN RAISE EXCEPTION 'Kakao privacy canonical document conflict' USING ERRCODE = '23514'; END IF; END $kakao_privacy_guard$",
    reason: "Kakao contact consent review 2026-10-12 (#1837): new immutable privacy_policy v1.5 and signup_privacy v1.2 only, ON CONFLICT DO NOTHING, followed by exact hash and predecessor guards. No prior documents, acceptance events, user rows or schema are changed. requires_reconsent=false preserves current session behavior; provider sharing remains separate opt-in consent. Old and new app versions both read these backward-compatible document rows."
  },
  {
    file: "apps/v1_api/prisma/migrations/20261008120000_v1_group_team_backfill_for_fixtures/migration.sql",
    statement: "INSERT INTO v1_tournament_group_teams (id, group_id, registration_id, sort_order, is_bye, created_at) SELECT gen_random_uuid()::text, missing.group_id, missing.registration_id, COALESCE( (SELECT MAX(gt.sort_order) FROM v1_tournament_group_teams gt WHERE gt.group_id = missing.group_id), -1 ) + ROW_NUMBER() OVER (PARTITION BY missing.group_id ORDER BY missing.first_fixture_number, missing.registration_id), FALSE, CURRENT_TIMESTAMP FROM ( SELECT d.group_id, side.registration_id, MIN(d.fixture_number) AS first_fixture_number FROM v1_tournament_match_details d JOIN v1_team_matches m ON m.id = d.team_match_id AND m.deleted_at IS NULL JOIN v1_tournament_groups g ON g.id = d.group_id AND g.phase = 'group' JOIN v1_tournaments t ON t.id = d.tournament_id AND t.deleted_at IS NULL AND COALESCE(t.kind::text, 'regular_tournament') = 'regular_tournament' CROSS JOIN LATERAL (VALUES (d.home_registration_id), (d.away_registration_id)) AS side(registration_id) JOIN v1_tournament_registrations r ON r.id = side.registration_id AND r.tournament_id = d.tournament_id AND r.status = 'confirmed' WHERE NOT EXISTS ( SELECT 1 FROM v1_tournament_group_teams gt WHERE gt.group_id = d.group_id AND gt.registration_id = side.registration_id ) GROUP BY d.group_id, side.registration_id ) missing ON CONFLICT DO NOTHING",
    reason: "League-format standings fix, user-requested 2026-10-08. Insert-only backfill of group_teams rows for confirmed registrations that already play an undeleted group-phase fixture in a regular_tournament but were never enrolled in that group, so standings stay empty. NOT EXISTS + ON CONFLICT DO NOTHING keep existing rows (and their sort_order) untouched and make it rerunnable; no standings rows are written. The previous API already reads these rows (createGroupTeam writes the same shape), so an app rollback keeps working and needs no schema rollback.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261002110000_v1_platform_team_match_chat_backfill/migration.sql",
    statement: "INSERT INTO v1_chat_rooms (id, team_match_id, status, created_at, updated_at) SELECT gen_random_uuid()::text, m.id, 'active', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP FROM v1_team_matches m WHERE m.platform_managed = TRUE AND m.deleted_at IS NULL AND m.status IN ('recruiting', 'closed', 'matched', 'completed') ON CONFLICT (team_match_id) DO NOTHING",
    reason: "Task 149 requested existing-platform-match chat migration, reviewed 2026-10-04. Insert-only backfill of missing active rooms for undeleted platform matches in supported lifecycle states. Existing room/history is preserved by the unique team_match_id conflict no-op. Previous API already understands these room records and dynamically denies unsupported unmatched-platform access, so an app rollback does not expose unauthorized access or break its schema. No room deletion or replacement.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261002110000_v1_platform_team_match_chat_backfill/migration.sql",
    statement: "WITH eligible AS ( SELECT r.id AS room_id, a.user_id, r.created_at FROM v1_team_matches m JOIN v1_chat_rooms r ON r.team_match_id = m.id AND r.status = 'active' JOIN v1_admin_users a ON a.user_id = m.created_by_user_id AND a.status = 'active' AND a.revoked_at IS NULL AND a.admin_role IN ('owner', 'ops') JOIN v1_users u ON u.id = a.user_id AND u.account_status = 'active' WHERE m.platform_managed = TRUE AND m.deleted_at IS NULL AND m.status IN ('recruiting', 'closed', 'matched', 'completed') UNION SELECT r.id, tm.user_id, r.created_at FROM v1_team_matches m JOIN v1_chat_rooms r ON r.team_match_id = m.id AND r.status = 'active' JOIN v1_team_memberships tm ON tm.team_id IN (m.host_team_id, m.approved_applicant_team_id) AND tm.status = 'active' AND tm.role IN ('owner', 'manager') JOIN v1_users u ON u.id = tm.user_id AND u.account_status = 'active' WHERE m.platform_managed = TRUE AND m.deleted_at IS NULL AND m.status IN ('recruiting', 'closed', 'matched', 'completed') ) INSERT INTO v1_chat_room_participants (id, chat_room_id, user_id, status, visible_from_at, created_at, updated_at) SELECT gen_random_uuid()::text, room_id, user_id, 'active', created_at, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP FROM eligible ON CONFLICT (chat_room_id, user_id) DO NOTHING",
    reason: "Task 149 requested mandatory platform operator participation, reviewed 2026-10-04. Insert-only missing participants limited to active authorized creator owner/ops and active assigned-team owner/manager users. Existing participant preferences, read cursors and voluntary team exits are preserved by the unique chat_room_id,user_id conflict no-op. Prior API recipient and access entitlement filters still apply after rollback; the added rows use existing schema/status values.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261002110000_v1_platform_team_match_chat_backfill/migration.sql",
    statement: "UPDATE v1_chat_room_participants p SET status = 'active', left_at = NULL, updated_at = CURRENT_TIMESTAMP FROM v1_chat_rooms r, v1_team_matches m, v1_admin_users a, v1_users u WHERE p.chat_room_id = r.id AND r.team_match_id = m.id AND r.status = 'active' AND m.platform_managed = TRUE AND m.deleted_at IS NULL AND m.status IN ('recruiting', 'closed', 'matched', 'completed') AND p.user_id = m.created_by_user_id AND a.user_id = p.user_id AND a.status = 'active' AND a.revoked_at IS NULL AND a.admin_role IN ('owner', 'ops') AND u.id = a.user_id AND u.account_status = 'active' AND p.status = 'left'",
    reason: "Task 149 mandatory creator operator participation, reviewed 2026-10-04. Restores only a left participant whose identity is the platform match creator and remains an active unrevoked owner/ops with an active account, in an active room and supported match lifecycle. Team-manager voluntary exits are untouched unless the same identity is also the mandatory creator operator. Only status,left_at,updated_at change; messages, visibility, pins and read cursors remain intact. The previous API dynamically checks team entitlement, so rollback retains its own access rules; this user-requested operational rejoin needs no schema rollback.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261012050000_v1_tournament_split_knockout_awards/migration.sql",
    statement: 'CREATE UNIQUE INDEX "v1_tournament_awards_tournament_id_bracket_track_award_type_key" ON "v1_tournament_awards"("tournament_id", "bracket_track", "award_type")',
    reason:
      "Regular tournament split finals and awards, reviewed 2026-10-12. The old (tournament_id, award_type) unique index remains active while this scoped index is built in the same transaction. Every existing award receives bracket_track='overall' from the preceding NOT NULL DEFAULT column addition, and the old index already guarantees at most one row per (tournament_id, award_type), so the narrower scoped key cannot find existing duplicates. PostgreSQL's transactional DDL/locks prevent a writer from observing a partial swap; any index-build failure rolls back the column additions and this index. After commit the schema intentionally permits the same award_type on different tracks, so rollback to the old global-unique schema is safe only before such rows are written; later rollback requires explicit data reconciliation and cannot preserve both track awards unchanged.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261012050000_v1_tournament_split_knockout_awards/migration.sql",
    statement: 'DROP INDEX "v1_tournament_awards_tournament_id_award_type_key"',
    reason:
      "Regular tournament split finals and awards, reviewed 2026-10-12. This drops the old one-award-type-per-tournament rule only after the replacement unique index is created, in the same transaction. Existing award rows remain unchanged and all are scoped to overall by the preceding default; the old rule remains effective until commit. After commit, writes may create multiple rows with one award_type across tracks, so restoring the old index or rolling back to code that assumes a globally unique award requires reconciliation if those rows exist; this migration does not merge or discard track-specific awards.",
  },
  {
    file: 'apps/v1_api/prisma/migrations/20261001220000_v1_team_invitation_history/migration.sql',
    statement:
      'CREATE UNIQUE INDEX IF NOT EXISTS "v1_team_invitations_pending_key" ON "v1_team_invitations"("team_id", "invited_user_id") ' +
      'WHERE "status" = \'pending\'',
    reason:
      'Task 180 W4-V8 (one row per invitation), reviewed 2026-10-01. The gate rejects CREATE UNIQUE INDEX on an existing table ' +
      'because existing rows could collide; here they cannot. The full unique v1_team_invitations_team_id_invited_user_id_key is ' +
      'still in place when this runs (it is dropped two statements later in the same file), so every (team_id, invited_user_id) ' +
      'has at most one row and hence at most one pending row. The new index is strictly looser than that full unique. A hand ' +
      're-run that met duplicate pending rows would fail and roll back with the old unique intact, which is intended: picking ' +
      'which invitation to cancel is not a migration decision.',
  },
  {
    file: 'apps/v1_api/prisma/migrations/20261001220000_v1_team_invitation_history/migration.sql',
    statement: 'DROP INDEX IF EXISTS "v1_team_invitations_team_id_invited_user_id_key"',
    reason:
      'Task 180 W4-V8, reviewed 2026-10-01. DROP only relaxes a constraint, and the pending-only partial unique created above ' +
      'keeps "one pending invitation per (team, user)" enforced throughout. Old instances still mid-rollout (or an app-image ' +
      'rollback) keep working: their findUnique on (teamId, invitedUserId) is a plain two-column WHERE served by the plain index ' +
      'added just above, and their re-invite path revives a row in place, so they never add rows. Once the new app has added ' +
      'closed history rows, an old instance may pick a closed row and try to revive it while a pending one exists; the partial ' +
      'unique rejects that with P2002 (a 500 on that one request), so no duplicate pending row can appear. Already overwritten ' +
      'history is not restored (user decision W4-V8-backfill).',
  },
  {
    file: 'apps/v1_api/prisma/migrations/20261106120000_v1_auth_identity_provider_active_unique/migration.sql',
    statement:
      'CREATE UNIQUE INDEX IF NOT EXISTS "v1_auth_identities_user_provider_active_key" ON "v1_auth_identities" ("user_id", "provider") ' +
      'WHERE "status" = \'active\'',
    reason:
      'One active login method per provider on an account, reviewed 2026-11-06. The gate rejects CREATE UNIQUE INDEX on an ' +
      'existing table because existing rows could collide. Measured read-only on alpha and production the same day: no user ' +
      'holds two identities of one provider in any status, so the build finds no duplicate. A duplicate that appeared before ' +
      'deploy fails the build with the offending key and rolls the migration back; which login to keep is not a migration ' +
      'decision, so nothing is deleted or unlinked automatically. The index is partial on status = \'active\', so unlinked ' +
      'history rows stay unrestricted. Rolling-deploy and rollback safe: the previous release writes a second active identity of ' +
      'a provider only through the sign-in auto-link (a verified Kakao/Apple email matching an account that already holds that ' +
      'provider), the gap this change closes; an old instance still serving mid-rollout gets P2002 (a 500 on that one request) ' +
      'instead of storing a duplicate. Dropping the index on rollback only removes that guard.',
  },
  {
    file: "apps/v1_api/prisma/migrations/20260927163000_v1_platform_recruitment_first_home/migration.sql",
    statement: "UPDATE \"v1_team_matches\" AS \"team_match\" SET \"host_team_id\" = \"approved\".\"applicant_team_id\", \"updated_at\" = CURRENT_TIMESTAMP FROM ( SELECT \"team_match_id\", \"applicant_team_id\" FROM ( SELECT \"team_match_id\", \"applicant_team_id\", COUNT(*) OVER (PARTITION BY \"team_match_id\") AS \"approved_count\" FROM \"v1_team_match_applications\" WHERE \"status\" = 'approved' ) AS \"approved_application\" WHERE \"approved_count\" = 1 ) AS \"approved\" WHERE \"team_match\".\"id\" = \"approved\".\"team_match_id\" AND \"team_match\".\"platform_managed\" = true AND \"team_match\".\"status\" = 'recruiting' AND \"team_match\".\"host_team_id\" IS NULL AND \"team_match\".\"approved_applicant_team_id\" IS NULL AND \"team_match\".\"league_id\" IS NULL AND \"team_match\".\"tournament_id\" IS NULL",
    reason: "Task 149 review 2026-09-27: backfills host_team_id only for standalone platform recruitments still recruiting with exactly one approved application, writing the same team the pre-change second approval assigns as HOME (its first approved applicant), so rollback to the previous API sees a state it would itself produce. Every previous-API host path (application approve/reject, manage, viewer host_team state, manage link) is gated on platformManaged, and applying with the approved team was already refused as ALREADY_APPROVED. The host_team_id IS NULL guard makes reruns a no-op; no row is deleted and no schema changes.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260921141000_v1_platform_recruitment_host_constraint/migration.sql",
    statement: "ALTER TABLE \"v1_team_matches\" DROP CONSTRAINT \"v1_team_matches_friendly_required_ck\"",
    reason: "Task 149 review 2026-09-21: transactional CHECK replacement strictly expands the existing constraint only for explicitly platform-managed recruitment. Every previously valid row stays valid; ordinary friendlies still require a host, and actor/region/place/start requirements remain for both. BEGIN/COMMIT and the table DDL lock prevent writers from observing a constraint-free interval. Real API/DB validation covers hostless admin creation and rejection of hostless ordinary rows.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260921141000_v1_platform_recruitment_host_constraint/migration.sql",
    statement: "ALTER TABLE \"v1_team_matches\" ADD CONSTRAINT \"v1_team_matches_friendly_required_ck\" CHECK ( COALESCE(\"tournament_id\", \"league_id\") IS NOT NULL OR ( (\"host_team_id\" IS NOT NULL OR \"platform_managed\" = true) AND \"created_by_user_id\" IS NOT NULL AND \"region_id\" IS NOT NULL AND \"place_name\" IS NOT NULL AND \"start_at\" IS NOT NULL ) )",
    reason: "Task 149 review 2026-09-21: transactional CHECK replacement strictly expands the existing constraint only for explicitly platform-managed recruitment. Every previously valid row stays valid; ordinary friendlies still require a host, and actor/region/place/start requirements remain for both. BEGIN/COMMIT and the table DDL lock prevent writers from observing a constraint-free interval. Real API/DB validation covers hostless admin creation and rejection of hostless ordinary rows.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260921060000_v1_team_match_platform_managed/migration.sql",
    statement: "UPDATE \"v1_team_matches\" SET \"platform_managed\" = true WHERE \"host_team_id\" IS NULL AND \"league_id\" IS NULL AND \"tournament_id\" IS NULL",
    reason: "Task 149 review 2026-09-21: backfills only the newly added platform_managed column for legacy hostless friendly recruitments. Existing ownership, pricing, schedule, participation, and competition links are unchanged; league and tournament rows are excluded. Old API instances ignore the additive column, new instances preserve the provenance after real teams are assigned, and rerunning the statement is idempotent.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260919091000_android_privacy_policy_v13/migration.sql",
    statement: "INSERT INTO \"v1_managed_terms_documents\" (\"id\", \"policy_id\", \"version\", \"title\", \"subtitle\", \"content\", \"content_hash\", \"change_summary\", \"requires_reconsent\", \"status\", \"effective_at\", \"published_at\", \"supersedes_document_id\", \"created_at\", \"updated_at\")\nVALUES ('a1140000-0000-4000-8000-000000000004', 'a1100000-0000-4000-8000-000000000004', 'v1.3', '개인정보처리방침', '회원가입 및 서비스 이용에 필요한 개인정보 수집·이용 동의예요.', '개인정보처리방침\n\n아이위(IWI)(대표 김봉목, 이하 “회사”)는 팀밋(Teameet) 이용자의 개인정보를 중요하게 생각하며, 개인정보 보호 관련 법령을 준수하기 위해 다음과 같이 개인정보처리방침을 수립·공개합니다.\n\n1. 개인정보의 처리 목적\n\n회사는 다음의 목적을 위해 개인정보를 처리합니다.\n\n1. 회원가입 및 계정 관리\n2. 팀 생성 및 팀 가입 서비스 제공\n3. 경기, 매칭, 용병, 모임 서비스 제공\n4. 대회 신청 및 참가 관리\n5. 참가비 입금 확인 및 환불 처리\n6. 문의 및 신고 처리\n7. 노쇼, 지각, 비매너 행위 확인 및 제재 관리\n8. 서비스 개선 및 통계 분석\n9. 이벤트, 대회, 제휴 혜택 안내\n\n2. 처리하는 개인정보 항목\n\n회원가입 시:\n이름, 이메일, 휴대전화번호, 비밀번호, 생년월일, 성별, 만 14세 이상 여부\n\n프로필 및 팀 기능 이용 시:\n닉네임, 프로필 이미지, 활동 지역, 종목, 포지션, 실력 레벨, 팀명, 팀 소개, 팀 가입 및 탈퇴 이력\n\n경기 및 대회 신청 시:\n이름, 연락처, 생년월일, 성별, 팀명, 참가 종목, 포지션, 선출·비선출 여부, 참가 신청 내역\n\n참가비 입금 및 환불 처리 시:\n입금자명, 입금 여부, 입금 일시, 환불 계좌정보, 예금주명\n\n문의 및 신고 처리 시:\n이름, 연락처, 이메일, 문의 내용, 신고 내용, 첨부 자료\n\n서비스 이용 과정에서 자동 생성되는 정보:\n접속 IP, 쿠키, 서비스 이용 기록, 접속 로그, 기기 정보, 브라우저 정보, 운영체제 정보, 불량 이용 기록\n\n3. 개인정보의 보유 및 이용 기간\n\n회사는 개인정보 수집 및 이용 목적이 달성된 후 해당 정보를 지체 없이 파기합니다.\n\n다만 다음의 경우 일정 기간 보관할 수 있습니다.\n\n회원 정보:\n회원 탈퇴 시까지. 단, 부정 이용 방지 및 분쟁 대응을 위해 탈퇴 후 최대 1년간 보관 가능\n\n대회 및 경기 참가 정보:\n대회 또는 경기 종료 후 최대 3년\n\n결제 및 환불 관련 정보:\n관련 법령상 보관 기간 또는 회계 처리 목적상 필요한 기간\n\n문의 및 신고 처리 기록:\n처리 완료 후 최대 3년\n\n부정 이용 및 제재 기록:\n서비스 질서 유지 및 재가입 방지를 위해 최대 3년\n\n4. 만 14세 미만 아동의 개인정보 처리\n\n회사는 원칙적으로 만 14세 미만 아동의 회원가입 및 서비스 이용을 허용하지 않습니다.\n\n만 14세 미만 아동이 법정대리인 동의 없이 가입한 사실이 확인되는 경우 해당 계정을 제한하거나 삭제할 수 있습니다.\n\n5. 개인정보의 제3자 제공\n\n회사는 이용자의 개인정보를 원칙적으로 외부에 제공하지 않습니다.\n\n다만 이용자가 사전에 동의한 경우, 법령에 따른 요청이 있는 경우, 대회 운영 및 안전관리를 위해 필요한 범위에서 동의를 받은 경우에는 개인정보를 제공할 수 있습니다.\n\n6. 개인정보 처리업무의 위탁\n\n회사는 원활한 서비스 제공을 위해 문자, 알림톡, 이메일 발송, 서버 호스팅, 결제 및 입금 확인, 고객 문의 관리, 대회 운영 보조, 사진 및 영상 촬영·편집 업무를 외부에 위탁할 수 있습니다.\n\n위탁 업무가 발생하는 경우 수탁자, 위탁 업무 내용, 보유 및 이용 기간을 본 방침 또는 별도 공지를 통해 공개합니다.\n\n7. 개인정보의 파기 절차 및 방법\n\n전자적 파일 형태의 개인정보는 복구 및 재생이 불가능한 방법으로 삭제합니다.\n\n종이 문서 형태의 개인정보는 분쇄하거나 소각하여 파기합니다.\n\n8. 이용자의 권리\n\n이용자는 언제든지 개인정보 열람, 정정, 삭제, 처리정지, 동의 철회, 회원 탈퇴를 요청할 수 있습니다.\n\n회사는 이용자의 요청을 확인한 후 관련 법령에 따라 지체 없이 조치합니다.\n\n9. 개인정보의 안전성 확보조치\n\n회사는 개인정보 접근 권한 관리, 개인정보 처리 담당자 최소화, 비밀번호 암호화, 보안 조치, 접속 기록 보관 및 점검 등 필요한 안전성 확보조치를 시행합니다.\n\n10. 개인정보 보호책임자\n\n성명: 김봉목\n직책: 대표\n이메일: teameetsports@naver.com\n\n회사명: 아이위(IWI)\n대표자: 김봉목\n\n11. Android 앱에서의 개인정보 처리\n\nAndroid 앱은 teameet.co.kr 서비스를 WebView로 제공하며 로그인 세션을 위한 쿠키와 서비스 이용 기록을 처리합니다.\n\n이용자가 앱에서 알림 수신에 명시적으로 동의하면 Firebase Cloud Messaging 알림 전송을 위해 앱 설치 식별자, FCM 토큰, 앱 버전, 기기 제조사·모델 정보를 처리합니다. 로그아웃하면 서버에서 해당 계정의 푸시 등록을 해제하며, 재로그인 시 알림 설정을 복원하기 위해 기기의 알림 동의와 FCM 토큰은 유지합니다. 알림 동의를 철회하거나 시스템 알림 권한을 철회하면 기기에 저장한 토큰을 지우고 Firebase에 토큰 삭제를 요청합니다. Firebase Cloud Messaging 제공 과정에서는 Google이 수탁자로서 관련 정보를 처리할 수 있습니다.\n\n이용자가 현재 위치 기능을 직접 실행한 경우에만 Android의 대략적 위치 권한을 요청합니다. 제공된 좌표는 가까운 지역을 확인하기 위해 회사 서버로 전송되고, 현재 날씨 제공을 위해 Open-Meteo에 전송될 수 있습니다. 위치 권한을 거부해도 위치 기반 편의 기능을 제외한 서비스는 이용할 수 있습니다.\n\n사진·파일은 이용자가 파일 선택기를 직접 실행하고 제출한 경우에만 업로드됩니다. 앱은 기기 저장소 전체를 조회하는 권한을 요청하지 않습니다.\n\n계정 삭제는 앱의 설정 > 회원 탈퇴에서 직접 진행하거나 https://teameet.co.kr/account-deletion 에서 요청할 수 있습니다. 법령상 보관 의무가 있는 정보를 제외한 계정 연결 정보는 처리 목적이 끝난 뒤 파기합니다.\n\n시행일: 2026년 7월 1일\n12. 채팅 신고와 차단\n\n채팅 신고 시 신고 대상 메시지, 작성자 식별자, 신고 사유와 처리 내역을 문의·신고 처리 목적으로 보관합니다. 채팅 사용자 차단 시 차단한 사용자와 대상 사용자 식별자를 차단 해제 또는 계정 최종 삭제까지 보관합니다. 차단하면 서로의 채팅 메시지와 새 메시지 알림을 받지 않습니다.\n\n최종 변경일: 2026년 9월 19일', 'b4135e32ad1047644751cfcf68c3d920c482861740f142da5c5a7024a23c9754', 'Android 로그아웃·알림 동의 철회 시 토큰 처리 및 채팅 차단·신고 안내 정합화', false, 'published'::\"V1TermsDocumentStatus\", '2026-09-19T00:00:00.000Z'::timestamptz, CURRENT_TIMESTAMP, 'a1130000-0000-4000-8000-000000000004', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)\nON CONFLICT (\"policy_id\", \"version\") DO NOTHING",
    reason: "Task 156 review 2026-09-19: inserts only the new immutable privacy v1.3 row with ON CONFLICT DO NOTHING. Existing legal history is retained; requires_reconsent=false preserves current sessions and old app instances can render the unchanged managed-terms contract. Fresh PostgreSQL migration replay passed. No UPDATE, DELETE or schema contraction occurs.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260919091000_android_privacy_policy_v13/migration.sql",
    statement: "DO $privacy_v13_guard$ BEGIN\n IF NOT EXISTS (SELECT 1 FROM \"v1_managed_terms_documents\" WHERE \"id\" = 'a1140000-0000-4000-8000-000000000004' AND \"policy_id\" = 'a1100000-0000-4000-8000-000000000004' AND \"version\" = 'v1.3' AND \"content_hash\" = 'b4135e32ad1047644751cfcf68c3d920c482861740f142da5c5a7024a23c9754' AND md5(\"content\") = '93b6bf35b6dd2a35ec0a75677a865139' AND \"status\" = 'published' AND \"supersedes_document_id\" = 'a1130000-0000-4000-8000-000000000004') THEN RAISE EXCEPTION 'Privacy v1.3 canonical document conflict' USING ERRCODE = '23514'; END IF;\nEND $privacy_v13_guard$",
    reason: "Task 156 review 2026-09-19: read-only canonical-document guard, verifying the exact id/version/body digest and predecessor. It raises on a conflicting pre-existing row rather than rewriting legal history. It changes no data or schema and is safe for old and new API instances.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260926091000_privacy_policy_v14_withdrawal_grace/migration.sql",
    statement: "INSERT INTO \"v1_managed_terms_documents\" (\"id\", \"policy_id\", \"version\", \"title\", \"subtitle\", \"content\", \"content_hash\", \"change_summary\", \"requires_reconsent\", \"status\", \"effective_at\", \"published_at\", \"supersedes_document_id\", \"created_at\", \"updated_at\")\nVALUES ('a1150000-0000-4000-8000-000000000004', 'a1100000-0000-4000-8000-000000000004', 'v1.4', '개인정보처리방침', '회원가입 및 서비스 이용에 필요한 개인정보 수집·이용 동의예요.', '개인정보처리방침\n\n아이위(IWI)(대표 김봉목, 이하 “회사”)는 팀밋(Teameet) 이용자의 개인정보를 중요하게 생각하며, 개인정보 보호 관련 법령을 준수하기 위해 다음과 같이 개인정보처리방침을 수립·공개합니다.\n\n1. 개인정보의 처리 목적\n\n회사는 다음의 목적을 위해 개인정보를 처리합니다.\n\n1. 회원가입 및 계정 관리\n2. 팀 생성 및 팀 가입 서비스 제공\n3. 경기, 매칭, 용병, 모임 서비스 제공\n4. 대회 신청 및 참가 관리\n5. 참가비 입금 확인 및 환불 처리\n6. 문의 및 신고 처리\n7. 노쇼, 지각, 비매너 행위 확인 및 제재 관리\n8. 서비스 개선 및 통계 분석\n9. 이벤트, 대회, 제휴 혜택 안내\n\n2. 처리하는 개인정보 항목\n\n회원가입 시:\n이름, 이메일, 휴대전화번호, 비밀번호, 생년월일, 성별, 만 14세 이상 여부\n\n프로필 및 팀 기능 이용 시:\n닉네임, 프로필 이미지, 활동 지역, 종목, 포지션, 실력 레벨, 팀명, 팀 소개, 팀 가입 및 탈퇴 이력\n\n경기 및 대회 신청 시:\n이름, 연락처, 생년월일, 성별, 팀명, 참가 종목, 포지션, 선출·비선출 여부, 참가 신청 내역\n\n참가비 입금 및 환불 처리 시:\n입금자명, 입금 여부, 입금 일시, 환불 계좌정보, 예금주명\n\n문의 및 신고 처리 시:\n이름, 연락처, 이메일, 문의 내용, 신고 내용, 첨부 자료\n\n서비스 이용 과정에서 자동 생성되는 정보:\n접속 IP, 쿠키, 서비스 이용 기록, 접속 로그, 기기 정보, 브라우저 정보, 운영체제 정보, 불량 이용 기록\n\n3. 개인정보의 보유 및 이용 기간\n\n회사는 개인정보 수집 및 이용 목적이 달성된 후 해당 정보를 지체 없이 파기합니다.\n\n다만 다음의 경우 일정 기간 보관할 수 있습니다.\n\n회원 정보:\n회원 탈퇴 시까지. 단, 부정 이용 방지 및 분쟁 대응을 위해 탈퇴 후 최대 1년간 보관 가능\n\n대회 및 경기 참가 정보:\n대회 또는 경기 종료 후 최대 3년\n\n결제 및 환불 관련 정보:\n관련 법령상 보관 기간 또는 회계 처리 목적상 필요한 기간\n\n문의 및 신고 처리 기록:\n처리 완료 후 최대 3년\n\n부정 이용 및 제재 기록:\n서비스 질서 유지 및 재가입 방지를 위해 최대 3년\n\n4. 만 14세 미만 아동의 개인정보 처리\n\n회사는 원칙적으로 만 14세 미만 아동의 회원가입 및 서비스 이용을 허용하지 않습니다.\n\n만 14세 미만 아동이 법정대리인 동의 없이 가입한 사실이 확인되는 경우 해당 계정을 제한하거나 삭제할 수 있습니다.\n\n5. 개인정보의 제3자 제공\n\n회사는 이용자의 개인정보를 원칙적으로 외부에 제공하지 않습니다.\n\n다만 이용자가 사전에 동의한 경우, 법령에 따른 요청이 있는 경우, 대회 운영 및 안전관리를 위해 필요한 범위에서 동의를 받은 경우에는 개인정보를 제공할 수 있습니다.\n\n6. 개인정보 처리업무의 위탁\n\n회사는 원활한 서비스 제공을 위해 문자, 알림톡, 이메일 발송, 서버 호스팅, 결제 및 입금 확인, 고객 문의 관리, 대회 운영 보조, 사진 및 영상 촬영·편집 업무를 외부에 위탁할 수 있습니다.\n\n위탁 업무가 발생하는 경우 수탁자, 위탁 업무 내용, 보유 및 이용 기간을 본 방침 또는 별도 공지를 통해 공개합니다.\n\n7. 개인정보의 파기 절차 및 방법\n\n회원이 탈퇴를 요청하면 30일의 유예기간 동안 계정을 삭제하지 않고 보관하며, 이 기간에는 고객센터를 통해 계정 복구를 요청할 수 있습니다. 유예기간이 지나면 계정과 개인정보를 파기합니다. 다만 3. 개인정보의 보유 및 이용 기간에 따라 보관이 필요한 정보는 해당 기간 동안 보관한 뒤 파기합니다.\n\n전자적 파일 형태의 개인정보는 복구 및 재생이 불가능한 방법으로 삭제합니다.\n\n종이 문서 형태의 개인정보는 분쇄하거나 소각하여 파기합니다.\n\n8. 이용자의 권리\n\n이용자는 언제든지 개인정보 열람, 정정, 삭제, 처리정지, 동의 철회, 회원 탈퇴를 요청할 수 있습니다.\n\n회사는 이용자의 요청을 확인한 후 관련 법령에 따라 지체 없이 조치합니다.\n\n9. 개인정보의 안전성 확보조치\n\n회사는 개인정보 접근 권한 관리, 개인정보 처리 담당자 최소화, 비밀번호 암호화, 보안 조치, 접속 기록 보관 및 점검 등 필요한 안전성 확보조치를 시행합니다.\n\n10. 개인정보 보호책임자\n\n성명: 김봉목\n직책: 대표\n이메일: teameetsports@naver.com\n\n회사명: 아이위(IWI)\n대표자: 김봉목\n\n11. Android 앱에서의 개인정보 처리\n\nAndroid 앱은 teameet.co.kr 서비스를 WebView로 제공하며 로그인 세션을 위한 쿠키와 서비스 이용 기록을 처리합니다.\n\n이용자가 앱에서 알림 수신에 명시적으로 동의하면 Firebase Cloud Messaging 알림 전송을 위해 앱 설치 식별자, FCM 토큰, 앱 버전, 기기 제조사·모델 정보를 처리합니다. 로그아웃하면 서버에서 해당 계정의 푸시 등록을 해제하며, 재로그인 시 알림 설정을 복원하기 위해 기기의 알림 동의와 FCM 토큰은 유지합니다. 알림 동의를 철회하거나 시스템 알림 권한을 철회하면 기기에 저장한 토큰을 지우고 Firebase에 토큰 삭제를 요청합니다. Firebase Cloud Messaging 제공 과정에서는 Google이 수탁자로서 관련 정보를 처리할 수 있습니다.\n\n이용자가 현재 위치 기능을 직접 실행한 경우에만 Android의 대략적 위치 권한을 요청합니다. 제공된 좌표는 가까운 지역을 확인하기 위해 회사 서버로 전송되고, 현재 날씨 제공을 위해 Open-Meteo에 전송될 수 있습니다. 위치 권한을 거부해도 위치 기반 편의 기능을 제외한 서비스는 이용할 수 있습니다.\n\n사진·파일은 이용자가 파일 선택기를 직접 실행하고 제출한 경우에만 업로드됩니다. 앱은 기기 저장소 전체를 조회하는 권한을 요청하지 않습니다.\n\n계정 삭제는 앱의 설정 > 회원 탈퇴에서 직접 진행하거나 https://teameet.co.kr/account-deletion 에서 요청할 수 있습니다. 법령상 보관 의무가 있는 정보를 제외한 계정 연결 정보는 처리 목적이 끝난 뒤 파기합니다.\n\n시행일: 2026년 7월 1일\n12. 채팅 신고와 차단\n\n채팅 신고 시 신고 대상 메시지, 작성자 식별자, 신고 사유와 처리 내역을 문의·신고 처리 목적으로 보관합니다. 채팅 사용자 차단 시 차단한 사용자와 대상 사용자 식별자를 차단 해제 또는 계정 최종 삭제까지 보관합니다. 차단하면 서로의 채팅 메시지와 새 메시지 알림을 받지 않습니다.\n\n최종 변경일: 2026년 9월 26일', '404181b22a3de942ccea2437bb9d45b9998b84bdc07ece59fdaea86028cfd4d7', '회원 탈퇴 30일 유예기간과 유예기간 중 복구 요청 안내', false, 'published'::\"V1TermsDocumentStatus\", '2026-09-26T00:00:00.000Z'::timestamptz, CURRENT_TIMESTAMP, 'a1140000-0000-4000-8000-000000000004', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)\nON CONFLICT (\"policy_id\", \"version\") DO NOTHING",
    reason: "Privacy v1.4 review 2026-09-26: inserts only the new immutable privacy v1.4 row (30-day withdrawal grace period in clause 7) with ON CONFLICT DO NOTHING. Existing legal history is retained; requires_reconsent=false preserves current sessions and old app instances keep rendering the managed document they fetch.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260926091000_privacy_policy_v14_withdrawal_grace/migration.sql",
    statement: "DO $privacy_v14_guard$ BEGIN\n IF NOT EXISTS (SELECT 1 FROM \"v1_managed_terms_documents\" WHERE \"id\" = 'a1150000-0000-4000-8000-000000000004' AND \"policy_id\" = 'a1100000-0000-4000-8000-000000000004' AND \"version\" = 'v1.4' AND \"content_hash\" = '404181b22a3de942ccea2437bb9d45b9998b84bdc07ece59fdaea86028cfd4d7' AND md5(\"content\") = '40b9337398018be409e3106f9080ea73' AND \"status\" = 'published' AND \"supersedes_document_id\" = 'a1140000-0000-4000-8000-000000000004') THEN RAISE EXCEPTION 'Privacy v1.4 canonical document conflict' USING ERRCODE = '23514'; END IF;\nEND $privacy_v14_guard$",
    reason: "Privacy v1.4 review 2026-09-26: read-only canonical-document guard verifying the exact id/version/body digest and predecessor (v1.3). It raises on a conflicting pre-existing row rather than rewriting legal history; no data or schema change.",
  },  {
    file: "apps/v1_api/prisma/migrations/20261001230000_tournament_refund_terms_v12_free_conditional/migration.sql",
    statement: "INSERT INTO \"v1_managed_terms_documents\" (\"id\", \"policy_id\", \"version\", \"title\", \"subtitle\", \"content\", \"content_hash\", \"change_summary\", \"requires_reconsent\", \"status\", \"effective_at\", \"published_at\", \"supersedes_document_id\", \"created_at\", \"updated_at\")\nVALUES ('a1150000-0000-4000-8000-000000000008', 'a1100000-0000-4000-8000-000000000008', 'v1.2', '참가비 입금·취소·환불 정책 동의', '입금 기한, 신청 취소, 환불 기준에 대한 동의입니다.', '본인은 팀밋 대회 참가비 입금, 신청 취소 및 환불 정책을 확인하였으며 이에 동의합니다.\n\n1. 참가비 입금\n\n대회 신청 후 팀밋이 안내한 계좌로 참가비를 입금해야 합니다.\n\n제1항부터 제3항까지의 입금 관련 조항은 참가비가 있는 대회에만 적용됩니다. 참가비가 없는(무료) 대회는 신청과 동시에 접수되며 입금 절차가 없습니다.\n\n2. 입금 기한\n\n참가비가 있는 대회에서 대회 신청 후 2시간 이내에 참가비 입금이 확인되지 않는 경우 해당 신청은 자동 취소됩니다.\n\n3. 입금자명\n\n입금자명은 신청자명 또는 팀명과 동일하게 입력해야 합니다.\n\n입금자명 불일치로 인해 입금 확인이 지연되는 경우 신청 취소 또는 참가 제한이 발생할 수 있습니다.\n\n4. 신청 취소\n\n참가비 입금 후 신청자의 단순 변심, 일정 착오, 팀 내부 사정, 선수 구성 실패, 개인 사정 등을 이유로 한 신청 취소는 원칙적으로 불가합니다.\n\n참가자는 신청 전 대회 일정, 장소, 참가비, 경기 방식, 참가 자격, 환불 기준을 충분히 확인해야 합니다.\n\n5. 대회 취소 시 환불\n\n팀밋 또는 주최 측 사정으로 대회가 취소되는 경우 참가비는 100% 환불됩니다.\n\n기상 악화, 천재지변, 시설 문제, 안전 문제, 감염병, 행정명령 등 불가피한 사유로 대회가 취소되는 경우에도 참가비는 100% 환불됩니다.\n\n대회 취소가 결정되는 경우 팀밋은 사전에 서비스 공지, 문자, 알림톡, 이메일, 대표자 연락 등 가능한 방법으로 안내합니다.\n\n6. 대회 연기 시 환불\n\n대회가 연기되는 경우 팀밋은 변경 일정, 장소, 운영 방식을 사전에 안내합니다.\n\n대회가 연기되는 경우 참가자는 기존 대회일 기준 2주 전까지 참가 취소 및 환불을 요청할 수 있습니다.\n\n기존 대회일 기준 2주 전이 지난 이후에는 연기된 일정에 참가하지 않더라도 환불이 제한될 수 있습니다.\n\n7. 환불 제한\n\n노쇼, 허위 신분 제출, 선출·비선출 여부 허위 기재, 대리 참가, 명단 외 선수 출전, 운영 방해 등 참가자 또는 참가팀 귀책 사유로 실격 처리되는 경우 참가비는 환불되지 않습니다.\n\n8. 환불 처리 기간\n\n환불은 환불 대상 확정 및 환불 계좌 확인 후 영업일 기준 3~7일 이내 처리됩니다.\n\n단, 금융기관, 공휴일, 내부 확인 절차에 따라 지연될 수 있습니다.\n\n본인은 위 참가비 입금·취소·환불 정책을 확인하였으며 이에 동의합니다.\n\n회사명: 아이위(IWI)\n대표자: 김봉목\n이메일: teameetsports@naver.com\n시행일: 2026년 7월 1일\n최종 변경일: 2026년 10월 1일', '727e9d373c6e1036f7f256c9bf51e8372b1c032475092681bbe2fba65d93d874', '참가비가 없는(무료) 대회에는 입금·미입금 자동 취소 조항이 적용되지 않음을 명시', false, 'published'::\"V1TermsDocumentStatus\", '2026-10-01T00:00:00.000Z'::timestamptz, CURRENT_TIMESTAMP, 'a1110000-0000-4000-8000-000000000008', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)\nON CONFLICT (\"policy_id\", \"version\") DO NOTHING",
    reason: "Tournament refund v1.2 review 2026-10-01 (#1428): inserts only the new immutable tournament_refund v1.2 row (deposit clauses scoped to fee-charging tournaments) with ON CONFLICT DO NOTHING. Existing legal history is retained; requires_reconsent=false, and the policy is placed only in the tournament_application context, so the signup-context global re-consent gate is not triggered.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261001230000_tournament_refund_terms_v12_free_conditional/migration.sql",
    statement: "DO $tournament_refund_v12_guard$ BEGIN\n IF NOT EXISTS (SELECT 1 FROM \"v1_managed_terms_documents\" WHERE \"id\" = 'a1150000-0000-4000-8000-000000000008' AND \"policy_id\" = 'a1100000-0000-4000-8000-000000000008' AND \"version\" = 'v1.2' AND \"content_hash\" = '727e9d373c6e1036f7f256c9bf51e8372b1c032475092681bbe2fba65d93d874' AND md5(\"content\") = '832d4a3782077289243a817cd319b05b' AND \"status\" = 'published' AND \"supersedes_document_id\" = 'a1110000-0000-4000-8000-000000000008') THEN RAISE EXCEPTION 'Tournament refund v1.2 canonical document conflict' USING ERRCODE = '23514'; END IF;\nEND $tournament_refund_v12_guard$",
    reason: "Tournament refund v1.2 review 2026-10-01 (#1428): read-only canonical-document guard verifying the exact id/version/body digest and predecessor (v1.1). It raises on a conflicting pre-existing row rather than rewriting legal history; no data or schema change.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261011120000_tournament_terms_competition_league_match_wording/migration.sql",
    statement: "INSERT INTO \"v1_managed_terms_documents\" (\"id\", \"policy_id\", \"version\", \"title\", \"subtitle\", \"content\", \"content_hash\", \"change_summary\", \"requires_reconsent\", \"status\", \"effective_at\", \"published_at\", \"supersedes_document_id\", \"created_at\", \"updated_at\")\nVALUES ('a1160000-0000-4000-8000-000000000006', 'a1100000-0000-4000-8000-000000000006', 'v1.2', '대회 규정 및 안내사항 동의', '참가 자격, 경기 운영, 노쇼, 실격, 허위 신분 제출 금지에 대한 동의입니다.', '본인은 팀밋 대회 / 리그 / 매치 규정 및 안내사항을 확인하였으며 이에 동의합니다.\n\n1. 참가 신청 및 참가 확정\n\n대회 / 리그 / 매치 참가 신청은 신청 완료만으로 확정되지 않습니다.\n\n운영진의 신청 내용 확인과 참가비 입금 확인이 완료되어야 최종 참가가 확정됩니다.\n\n참가자는 팀명, 대표자명, 연락처, 참가자 명단, 생년월일, 성별, 포지션, 선출·비선출 여부 등 대회 / 리그 / 매치 운영에 필요한 정보를 정확히 입력해야 합니다.\n\n2. 참가 자격\n\n참가자는 대회 / 리그 / 매치별로 정해진 참가 자격을 충족해야 합니다.\n\n참가자는 본인의 이름, 생년월일, 성별, 선출·비선출 여부, 포지션 등 참가 자격 확인에 필요한 정보를 사실대로 제출해야 합니다.\n\n3. 선출·비선출 구분\n\n본 대회 / 리그 / 매치는 공정한 경기 운영을 위해 선출·비선출 여부를 구분할 수 있습니다.\n\n참가자는 본인의 선수 경력, 소속 이력, 참가 자격과 관련된 정보를 사실대로 제출해야 합니다.\n\n4. 허위 신분 및 허위 이력 제출 금지\n\n선출·비선출 구분을 피하거나 참가 자격을 충족하는 것처럼 보이기 위해 이름, 생년월일, 소속, 선수 경력, 선출 여부 등 신분 또는 이력을 허위로 제출하거나 숨기는 행위는 금지됩니다.\n\n신분을 속이는 행위, 선출·비선출 여부 허위 기재, 선수 경력 은폐, 대리 참가, 명단 외 선수 출전이 확인되는 경우 해당 선수는 출전 제한될 수 있으며, 해당 팀은 몰수패, 실격 또는 팀 탈락 처리될 수 있습니다.\n\n5. 대회 / 리그 / 매치 종료 후 조치\n\n대회 / 리그 / 매치 종료 후라도 허위 신분, 허위 이력, 대리 참가, 참가 자격 위반이 확인되는 경우 수상 취소, 기록 삭제, 시상 회수, 향후 팀밋 대회 / 리그 / 매치 참가 제한 등의 조치가 이루어질 수 있습니다.\n\n6. 팀원 변경\n\n참가자 명단은 운영진이 정한 기한 내에 제출해야 하며, 명단 제출 이후 선수 변경은 운영진의 사전 승인 하에만 가능합니다.\n\n운영진 승인 없이 명단에 없는 선수가 출전하는 경우 해당 팀은 몰수패 또는 실격 처리될 수 있습니다.\n\n7. 경기 운영\n\n경기 방식, 경기 시간, 휴식 시간, 교체 방식, 조 편성, 토너먼트 방식, 순위 결정 기준은 대회 / 리그 / 매치별 안내에 따릅니다.\n\n참가팀은 경기 시작 전 지정된 시간까지 현장에 도착하여 출석 확인 및 경기 준비를 완료해야 합니다.\n\n경기 중 모든 참가자는 심판 및 운영진의 안내에 따라야 합니다.\n\n8. 노쇼 및 지각\n\n참가 확정 후 대회 / 리그 / 매치 당일 사전 통보 없이 불참하는 경우 노쇼로 간주합니다.\n\n노쇼가 발생한 팀 또는 참가자는 실격 처리됩니다.\n\n경기 시작 시간까지 운영진이 정한 최소 인원이 도착하지 않은 경우 해당 팀은 몰수패 또는 실격 처리될 수 있습니다.\n\n9. 금지행위\n\n참가자는 대회 / 리그 / 매치 중 다음 행위를 해서는 안 됩니다.\n\n- 폭언, 욕설, 비방, 조롱\n- 심판, 운영진, 상대팀, 관중에 대한 위협적 언행\n- 폭행 또는 물리적 충돌\n- 고의적인 위험 플레이\n- 경기 지연 행위\n- 심판 판정에 대한 과도한 항의\n- 음주 후 경기 참가\n- 허위 정보 제출\n- 대리 참가\n- 명단에 없는 선수 출전\n- 선출·비선출 여부를 속이는 행위\n- 시설물 훼손\n- 대회 / 리그 / 매치 운영 방해\n\n위 행위가 확인되는 경우 운영진은 경고, 퇴장, 몰수패, 실격, 팀 탈락, 향후 대회 / 리그 / 매치 참가 제한 등의 조치를 할 수 있습니다.\n\n10. 안전 및 부상\n\n참가자는 본인의 건강 상태를 확인한 후 대회 / 리그 / 매치에 참가해야 합니다.\n\n참가자는 경기 중 부상 위험이 있음을 인지하고, 무리한 플레이나 위험한 행동을 해서는 안 됩니다.\n\n경기 중 발생한 부상, 개인 질환, 참가자 간 충돌, 장비 미착용 등으로 인한 사고에 대해 팀밋은 고의 또는 중대한 과실이 없는 한 책임을 지지 않습니다.\n\n본인은 위 대회 / 리그 / 매치 규정 및 안내사항을 확인하였으며 이에 동의합니다.\n\n회사명: 아이위(IWI)\n대표자: 김봉목\n시행일: 2026년 7월 1일\n최종 변경일: 2026년 10월 11일', '83b6173553e9e8dc7c14d2d2bf13f8e8e5725f5a163d74beafb6a3f02bc9cc7e', '약관 원문의 \"대회\" 표기를 \"대회 / 리그 / 매치\"로 바꿔 대회·리그·매치 신청에 공통으로 쓰도록 함 (조항 내용은 그대로)', false, 'published'::\"V1TermsDocumentStatus\", '2026-10-11T00:00:00.000Z'::timestamptz, CURRENT_TIMESTAMP, 'a1110000-0000-4000-8000-000000000006', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)\nON CONFLICT (\"policy_id\", \"version\") DO NOTHING",
    reason: "MD-QA #98 review 2026-10-11: inserts only the new immutable tournament_rules v1.2 row (\"대회\" wording becomes \"대회 / 리그 / 매치\", clauses unchanged) with ON CONFLICT DO NOTHING. Existing legal history is retained; requires_reconsent=false, and the policy is placed only in the tournament_application context, so the signup-context global re-consent gate is not triggered.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261011120000_tournament_terms_competition_league_match_wording/migration.sql",
    statement: "DO $tournament_rules_v12_guard$ BEGIN\n IF NOT EXISTS (SELECT 1 FROM \"v1_managed_terms_documents\" WHERE \"id\" = 'a1160000-0000-4000-8000-000000000006' AND \"policy_id\" = 'a1100000-0000-4000-8000-000000000006' AND \"version\" = 'v1.2' AND \"content_hash\" = '83b6173553e9e8dc7c14d2d2bf13f8e8e5725f5a163d74beafb6a3f02bc9cc7e' AND md5(\"content\") = '52edc08a9e2df4d484e0c9a56a6095f6' AND \"status\" = 'published' AND \"supersedes_document_id\" = 'a1110000-0000-4000-8000-000000000006') THEN RAISE EXCEPTION 'tournament_rules v1.2 canonical document conflict' USING ERRCODE = '23514'; END IF;\nEND $tournament_rules_v12_guard$",
    reason: "MD-QA #98 review 2026-10-11: read-only canonical-document guard verifying the exact id/version/body digest and predecessor (tournament_rules v1.2). It raises on a conflicting pre-existing row rather than rewriting legal history; no data or schema change.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261011120000_tournament_terms_competition_league_match_wording/migration.sql",
    statement: "INSERT INTO \"v1_managed_terms_documents\" (\"id\", \"policy_id\", \"version\", \"title\", \"subtitle\", \"content\", \"content_hash\", \"change_summary\", \"requires_reconsent\", \"status\", \"effective_at\", \"published_at\", \"supersedes_document_id\", \"created_at\", \"updated_at\")\nVALUES ('a1160000-0000-4000-8000-000000000007', 'a1100000-0000-4000-8000-000000000007', 'v1.2', '대회 참가 개인정보 수집·이용 동의', '대회 참가자 확인 및 참가 자격 검토를 위한 동의입니다.', '아이위(IWI)(대표 김봉목)는 팀밋 대회 / 리그 / 매치 신청 및 운영을 위해 아래 개인정보를 수집·이용합니다.\n\n1. 수집 항목\n\n팀명, 대표자명, 대표자 연락처, 참가자 이름, 생년월일, 성별, 포지션, 선출·비선출 여부, 참가 신청 내역, 입금자명\n\n2. 이용 목적\n\n1. 대회 / 리그 / 매치 참가 신청 접수\n2. 참가자 확인\n3. 참가 자격 검토\n4. 선출·비선출 구분\n5. 참가비 입금 확인\n6. 경기 운영\n7. 실격 및 제재 관리\n8. 대회 / 리그 / 매치 안내\n9. 분쟁 대응\n10. 부정 참가 및 대리 참가 확인\n\n3. 보유 및 이용 기간\n\n대회 / 리그 / 매치 종료 후 최대 3년까지 보관합니다.\n\n단, 분쟁, 사고, 부정 참가, 환불, 정산 대응이 필요한 경우 해당 사유 종료 시까지 보관할 수 있습니다.\n\n4. 동의 거부 안내\n\n이용자는 개인정보 수집 및 이용에 동의하지 않을 권리가 있습니다.\n\n다만 필수 개인정보 수집 및 이용에 동의하지 않을 경우 대회 / 리그 / 매치 신청 및 참가가 제한됩니다.\n\n5. 개인정보 보호책임자\n\n성명: 김봉목\n직책: 대표\n이메일: teameetsports@naver.com\n\n본인은 위 개인정보 수집 및 이용 내용을 확인하였으며 이에 동의합니다.\n\n회사명: 아이위(IWI)\n대표자: 김봉목\n시행일: 2026년 7월 1일\n최종 변경일: 2026년 10월 11일', 'ed372627c12ce9ea389bb7f7766d0825dfcb4287ca3b93effed82b5033e3f653', '약관 원문의 \"대회\" 표기를 \"대회 / 리그 / 매치\"로 바꿔 대회·리그·매치 신청에 공통으로 쓰도록 함 (조항 내용은 그대로)', false, 'published'::\"V1TermsDocumentStatus\", '2026-10-11T00:00:00.000Z'::timestamptz, CURRENT_TIMESTAMP, 'a1110000-0000-4000-8000-000000000007', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)\nON CONFLICT (\"policy_id\", \"version\") DO NOTHING",
    reason: "MD-QA #98 review 2026-10-11: inserts only the new immutable tournament_privacy v1.2 row (\"대회\" wording becomes \"대회 / 리그 / 매치\", clauses unchanged) with ON CONFLICT DO NOTHING. Existing legal history is retained; requires_reconsent=false, and the policy is placed only in the tournament_application context, so the signup-context global re-consent gate is not triggered.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261011120000_tournament_terms_competition_league_match_wording/migration.sql",
    statement: "DO $tournament_privacy_v12_guard$ BEGIN\n IF NOT EXISTS (SELECT 1 FROM \"v1_managed_terms_documents\" WHERE \"id\" = 'a1160000-0000-4000-8000-000000000007' AND \"policy_id\" = 'a1100000-0000-4000-8000-000000000007' AND \"version\" = 'v1.2' AND \"content_hash\" = 'ed372627c12ce9ea389bb7f7766d0825dfcb4287ca3b93effed82b5033e3f653' AND md5(\"content\") = 'd243e1f8ebcb22fbed178490dc3876e1' AND \"status\" = 'published' AND \"supersedes_document_id\" = 'a1110000-0000-4000-8000-000000000007') THEN RAISE EXCEPTION 'tournament_privacy v1.2 canonical document conflict' USING ERRCODE = '23514'; END IF;\nEND $tournament_privacy_v12_guard$",
    reason: "MD-QA #98 review 2026-10-11: read-only canonical-document guard verifying the exact id/version/body digest and predecessor (tournament_privacy v1.2). It raises on a conflicting pre-existing row rather than rewriting legal history; no data or schema change.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261011120000_tournament_terms_competition_league_match_wording/migration.sql",
    statement: "INSERT INTO \"v1_managed_terms_documents\" (\"id\", \"policy_id\", \"version\", \"title\", \"subtitle\", \"content\", \"content_hash\", \"change_summary\", \"requires_reconsent\", \"status\", \"effective_at\", \"published_at\", \"supersedes_document_id\", \"created_at\", \"updated_at\")\nVALUES ('a1160000-0000-4000-8000-000000000009', 'a1100000-0000-4000-8000-000000000009', 'v1.2', '사진·영상 촬영 및 홍보 활용 동의', '대회 기록, 홍보 콘텐츠, 협찬사 결과 보고에 활용될 수 있습니다.', '본인은 팀밋 대회 / 리그 / 매치 현장에서 사진, 영상, 음성 등이 촬영될 수 있음을 확인하며, 촬영된 자료가 아래 목적과 범위 내에서 활용되는 것에 동의합니다.\n\n1. 촬영 항목\n\n1. 대회 / 리그 / 매치 현장 사진\n2. 경기 장면 사진 및 영상\n3. 단체 사진\n4. 참가자 인터뷰\n5. 현장 스케치 영상\n6. 음성 또는 발언 내용\n7. 시상식, 이벤트, 부스 참여 장면\n\n2. 활용 목적\n\n촬영된 자료는 다음 목적으로 활용될 수 있습니다.\n\n1. 팀밋 서비스 홍보\n2. 대회 / 리그 / 매치 기록 및 결과 보고\n3. 팀밋 홈페이지, 앱, SNS 콘텐츠 게시\n4. 보도자료 및 홍보자료 제작\n5. 제안서, 소개서, 협찬사 결과 보고 자료 활용\n6. 향후 대회 / 리그 / 매치 및 이벤트 홍보\n7. 현장 스케치, 릴스, 숏폼, 카드뉴스 등 콘텐츠 제작\n\n3. 활용 매체\n\n촬영 자료는 다음 매체에 게시 또는 활용될 수 있습니다.\n\n1. 팀밋 공식 홈페이지\n2. 팀밋 앱 또는 웹서비스\n3. 팀밋 공식 SNS\n4. 블로그, 커뮤니티, 뉴스레터\n5. 제휴사 또는 협찬사 결과 보고 자료\n6. 대회 / 리그 / 매치 소개서, 제안서, 홍보물\n7. 온라인 광고 또는 오프라인 홍보물\n\n4. 보유 및 이용 기간\n\n촬영 자료는 활용 목적 달성 시까지 보유 및 이용될 수 있습니다.\n\n단, 이용자가 삭제 또는 사용 중단을 요청하는 경우 회사는 합리적인 범위 내에서 검토 후 조치합니다.\n\n이미 배포된 인쇄물, 제3자에게 전달된 결과 보고 자료, 단체 사진, 경기 전체 영상 등 회수 또는 개별 삭제가 어려운 자료는 삭제 또는 사용 중단이 제한될 수 있습니다.\n\n5. 동의 거부 안내\n\n사진·영상 촬영 및 홍보 활용 동의는 선택 사항입니다.\n\n동의하지 않아도 대회 / 리그 / 매치 참가 자체에는 제한이 없습니다.\n\n다만 단체 사진, 경기 장면, 현장 스케치 등 공개된 행사 공간에서 불가피하게 촬영될 수 있는 자료에 일부 노출될 수 있습니다.\n\n촬영을 원하지 않는 참가자는 대회 / 리그 / 매치 또는 행사 시작 전 운영진에게 사전에 알려야 하며, 회사는 합리적인 범위 내에서 이를 반영하기 위해 노력합니다.\n\n6. 유의사항\n\n회사는 촬영 자료를 특정 개인을 비방하거나 명예를 훼손하는 방식으로 사용하지 않습니다.\n\n회사는 촬영 자료를 팀밋 서비스, 대회 / 리그 / 매치 운영, 홍보, 기록, 결과 보고 목적 범위 내에서 사용합니다.\n\n본인은 위 내용을 확인하였으며 사진·영상 촬영 및 홍보 활용에 동의합니다.\n\n회사명: 아이위(IWI)\n대표자: 김봉목\n이메일: teameetsports@naver.com\n시행일: 2026년 7월 1일\n최종 변경일: 2026년 10월 11일', '901473e3e2dbb9aca98982c6af3e37d9e9754134236c2cfe3fbc599065272b9b', '약관 원문의 \"대회\" 표기를 \"대회 / 리그 / 매치\"로 바꿔 대회·리그·매치 신청에 공통으로 쓰도록 함 (조항 내용은 그대로)', false, 'published'::\"V1TermsDocumentStatus\", '2026-10-11T00:00:00.000Z'::timestamptz, CURRENT_TIMESTAMP, 'a1110000-0000-4000-8000-000000000009', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)\nON CONFLICT (\"policy_id\", \"version\") DO NOTHING",
    reason: "MD-QA #98 review 2026-10-11: inserts only the new immutable tournament_media v1.2 row (\"대회\" wording becomes \"대회 / 리그 / 매치\", clauses unchanged) with ON CONFLICT DO NOTHING. Existing legal history is retained; requires_reconsent=false, and the policy is placed only in the tournament_application context, so the signup-context global re-consent gate is not triggered.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261011120000_tournament_terms_competition_league_match_wording/migration.sql",
    statement: "DO $tournament_media_v12_guard$ BEGIN\n IF NOT EXISTS (SELECT 1 FROM \"v1_managed_terms_documents\" WHERE \"id\" = 'a1160000-0000-4000-8000-000000000009' AND \"policy_id\" = 'a1100000-0000-4000-8000-000000000009' AND \"version\" = 'v1.2' AND \"content_hash\" = '901473e3e2dbb9aca98982c6af3e37d9e9754134236c2cfe3fbc599065272b9b' AND md5(\"content\") = 'b9aa933bbba19f1a62eebf1bc252a78e' AND \"status\" = 'published' AND \"supersedes_document_id\" = 'a1110000-0000-4000-8000-000000000009') THEN RAISE EXCEPTION 'tournament_media v1.2 canonical document conflict' USING ERRCODE = '23514'; END IF;\nEND $tournament_media_v12_guard$",
    reason: "MD-QA #98 review 2026-10-11: read-only canonical-document guard verifying the exact id/version/body digest and predecessor (tournament_media v1.2). It raises on a conflicting pre-existing row rather than rewriting legal history; no data or schema change.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261011120000_tournament_terms_competition_league_match_wording/migration.sql",
    statement: "INSERT INTO \"v1_managed_terms_documents\" (\"id\", \"policy_id\", \"version\", \"title\", \"subtitle\", \"content\", \"content_hash\", \"change_summary\", \"requires_reconsent\", \"status\", \"effective_at\", \"published_at\", \"supersedes_document_id\", \"created_at\", \"updated_at\")\nVALUES ('a1160000-0000-4000-8000-000000000008', 'a1100000-0000-4000-8000-000000000008', 'v1.3', '참가비 입금·취소·환불 정책 동의', '입금 기한, 신청 취소, 환불 기준에 대한 동의입니다.', '본인은 팀밋 대회 / 리그 / 매치 참가비 입금, 신청 취소 및 환불 정책을 확인하였으며 이에 동의합니다.\n\n1. 참가비 입금\n\n대회 / 리그 / 매치 신청 후 팀밋이 안내한 계좌로 참가비를 입금해야 합니다.\n\n제1항부터 제3항까지의 입금 관련 조항은 참가비가 있는 대회 / 리그 / 매치에만 적용됩니다. 참가비가 없는(무료) 대회 / 리그 / 매치는 신청과 동시에 접수되며 입금 절차가 없습니다.\n\n2. 입금 기한\n\n참가비가 있는 대회 / 리그 / 매치에서 대회 / 리그 / 매치 신청 후 2시간 이내에 참가비 입금이 확인되지 않는 경우 해당 신청은 자동 취소됩니다.\n\n3. 입금자명\n\n입금자명은 신청자명 또는 팀명과 동일하게 입력해야 합니다.\n\n입금자명 불일치로 인해 입금 확인이 지연되는 경우 신청 취소 또는 참가 제한이 발생할 수 있습니다.\n\n4. 신청 취소\n\n참가비 입금 후 신청자의 단순 변심, 일정 착오, 팀 내부 사정, 선수 구성 실패, 개인 사정 등을 이유로 한 신청 취소는 원칙적으로 불가합니다.\n\n참가자는 신청 전 대회 / 리그 / 매치 일정, 장소, 참가비, 경기 방식, 참가 자격, 환불 기준을 충분히 확인해야 합니다.\n\n5. 대회 / 리그 / 매치 취소 시 환불\n\n팀밋 또는 주최 측 사정으로 대회 / 리그 / 매치가 취소되는 경우 참가비는 100% 환불됩니다.\n\n기상 악화, 천재지변, 시설 문제, 안전 문제, 감염병, 행정명령 등 불가피한 사유로 대회 / 리그 / 매치가 취소되는 경우에도 참가비는 100% 환불됩니다.\n\n대회 / 리그 / 매치 취소가 결정되는 경우 팀밋은 사전에 서비스 공지, 문자, 알림톡, 이메일, 대표자 연락 등 가능한 방법으로 안내합니다.\n\n6. 대회 / 리그 / 매치 연기 시 환불\n\n대회 / 리그 / 매치가 연기되는 경우 팀밋은 변경 일정, 장소, 운영 방식을 사전에 안내합니다.\n\n대회 / 리그 / 매치가 연기되는 경우 참가자는 기존 대회 / 리그 / 매치 개최일 기준 2주 전까지 참가 취소 및 환불을 요청할 수 있습니다.\n\n기존 대회 / 리그 / 매치 개최일 기준 2주 전이 지난 이후에는 연기된 일정에 참가하지 않더라도 환불이 제한될 수 있습니다.\n\n7. 환불 제한\n\n노쇼, 허위 신분 제출, 선출·비선출 여부 허위 기재, 대리 참가, 명단 외 선수 출전, 운영 방해 등 참가자 또는 참가팀 귀책 사유로 실격 처리되는 경우 참가비는 환불되지 않습니다.\n\n8. 환불 처리 기간\n\n환불은 환불 대상 확정 및 환불 계좌 확인 후 영업일 기준 3~7일 이내 처리됩니다.\n\n단, 금융기관, 공휴일, 내부 확인 절차에 따라 지연될 수 있습니다.\n\n본인은 위 참가비 입금·취소·환불 정책을 확인하였으며 이에 동의합니다.\n\n회사명: 아이위(IWI)\n대표자: 김봉목\n이메일: teameetsports@naver.com\n시행일: 2026년 7월 1일\n최종 변경일: 2026년 10월 11일', '28c14403d1d100d29729e98df86d93d21800a2513faa765442e418e1c7abb6e7', '약관 원문의 \"대회\" 표기를 \"대회 / 리그 / 매치\"로 바꿔 대회·리그·매치 신청에 공통으로 쓰도록 함 (조항 내용은 그대로)', false, 'published'::\"V1TermsDocumentStatus\", '2026-10-11T00:00:00.000Z'::timestamptz, CURRENT_TIMESTAMP, 'a1150000-0000-4000-8000-000000000008', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)\nON CONFLICT (\"policy_id\", \"version\") DO NOTHING",
    reason: "MD-QA #98 review 2026-10-11: inserts only the new immutable tournament_refund v1.3 row (\"대회\" wording becomes \"대회 / 리그 / 매치\", clauses unchanged) with ON CONFLICT DO NOTHING. Existing legal history is retained; requires_reconsent=false, and the policy is placed only in the tournament_application context, so the signup-context global re-consent gate is not triggered.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261011120000_tournament_terms_competition_league_match_wording/migration.sql",
    statement: "DO $tournament_refund_v13_guard$ BEGIN\n IF NOT EXISTS (SELECT 1 FROM \"v1_managed_terms_documents\" WHERE \"id\" = 'a1160000-0000-4000-8000-000000000008' AND \"policy_id\" = 'a1100000-0000-4000-8000-000000000008' AND \"version\" = 'v1.3' AND \"content_hash\" = '28c14403d1d100d29729e98df86d93d21800a2513faa765442e418e1c7abb6e7' AND md5(\"content\") = 'a473c0629be23f79cc6f39c6adbdf66c' AND \"status\" = 'published' AND \"supersedes_document_id\" = 'a1150000-0000-4000-8000-000000000008') THEN RAISE EXCEPTION 'tournament_refund v1.3 canonical document conflict' USING ERRCODE = '23514'; END IF;\nEND $tournament_refund_v13_guard$",
    reason: "MD-QA #98 review 2026-10-11: read-only canonical-document guard verifying the exact id/version/body digest and predecessor (tournament_refund v1.3). It raises on a conflicting pre-existing row rather than rewriting legal history; no data or schema change.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261011120000_tournament_terms_competition_league_match_wording/migration.sql",
    statement: "INSERT INTO \"v1_managed_terms_documents\" (\"id\", \"policy_id\", \"version\", \"title\", \"content\", \"content_hash\", \"change_summary\", \"requires_reconsent\", \"status\", \"effective_at\", \"published_at\", \"supersedes_document_id\", \"created_at\", \"updated_at\")\nVALUES ('a1160000-0000-4000-8000-000000000013', 'f772fb99-2671-4066-8874-54867ce0ecf4', 'v1.2', '대회 경기 기록 공개 동의', '본인은 팀밋 대회 / 리그 / 매치 경기 기록(라인업, 득점·어시스트 등 이벤트 기록, MVP 등)에 닉네임 대신 실명이 표시되는 것에 동의할 수 있습니다. 이 동의는 선택 사항이며, 동의하지 않아도 대회 / 리그 / 매치 신청 및 참가에는 어떠한 제한도 없습니다.\n\n1. 공개 항목\n\n이름, 등번호, 포지션, 소속 팀명, 경기별 기록(출전·득점·어시스트·경고·퇴장·MVP 등)\n\n2. 공개 목적\n\n대회 / 리그 / 매치 경기 기록 및 참가 명단을 팀밋 서비스 내에서 공개 게시하기 위한 목적으로 이용합니다.\n\n3. 공개 위치\n\n팀밋 서비스 내 대회 / 리그 / 매치 기록, 순위표, 선수 기록 화면\n\n4. 공개 기간\n\n동의 시점부터 본인이 철회하기 전까지 계속 공개됩니다.\n\n철회 후에는 별도 요청 없이 즉시 닉네임 표시로 전환됩니다.\n\n5. 동의 거부 및 철회 안내\n\n본 동의는 선택 사항입니다.\n\n동의하지 않아도 대회 / 리그 / 매치 신청 및 참가에는 제한이 없으며, 이 경우 경기 기록에는 닉네임이 표시됩니다.\n\n이미 동의한 경우에도 마이페이지 > 설정 > 대회 기록 실명 표시에서 언제든지 철회할 수 있습니다.\n\n6. 유의사항\n\n회사는 공개된 경기 기록을 대회 / 리그 / 매치 운영, 기록 게시, 서비스 제공 목적 범위 내에서만 사용합니다.\n\n본인은 위 내용을 확인하였으며 대회 / 리그 / 매치 경기 기록 공개(실명 표시)에 동의합니다.\n\n회사명: 아이위(IWI)\n대표자: 김봉목\n이메일: teameetsports@naver.com\n시행일: 2026년 8월 18일\n최종 변경일: 2026년 10월 11일', 'f19be0df53a74d9cde4e36cf51268483e11fb913173d39130b23b3d44e559fa8', '약관 원문의 \"대회\" 표기를 \"대회 / 리그 / 매치\"로 바꿔 대회·리그·매치 신청에 공통으로 쓰도록 함 (조항 내용은 그대로)', false, 'published'::\"V1TermsDocumentStatus\", '2026-10-11T00:00:00.000Z'::timestamptz, CURRENT_TIMESTAMP, '86b39028-bd47-4a4e-9c09-6a4c71c34df6', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)\nON CONFLICT (\"policy_id\", \"version\") DO NOTHING",
    reason: "MD-QA #98 review 2026-10-11: inserts only the new immutable tournament_record_disclosure v1.2 row (\"대회\" wording becomes \"대회 / 리그 / 매치\", clauses unchanged) with ON CONFLICT DO NOTHING. Existing legal history is retained; requires_reconsent=false, and the policy is placed only in the tournament_application context, so the signup-context global re-consent gate is not triggered.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261011120000_tournament_terms_competition_league_match_wording/migration.sql",
    statement: "DO $tournament_record_disclosure_v12_guard$ BEGIN\n IF NOT EXISTS (SELECT 1 FROM \"v1_managed_terms_documents\" WHERE \"id\" = 'a1160000-0000-4000-8000-000000000013' AND \"policy_id\" = 'f772fb99-2671-4066-8874-54867ce0ecf4' AND \"version\" = 'v1.2' AND \"content_hash\" = 'f19be0df53a74d9cde4e36cf51268483e11fb913173d39130b23b3d44e559fa8' AND md5(\"content\") = 'b86fc084d2c54f9e36ac905eb5f8b07f' AND \"status\" = 'published' AND \"supersedes_document_id\" = '86b39028-bd47-4a4e-9c09-6a4c71c34df6') THEN RAISE EXCEPTION 'tournament_record_disclosure v1.2 canonical document conflict' USING ERRCODE = '23514'; END IF;\nEND $tournament_record_disclosure_v12_guard$",
    reason: "MD-QA #98 review 2026-10-11: read-only canonical-document guard verifying the exact id/version/body digest and predecessor (tournament_record_disclosure v1.2). It raises on a conflicting pre-existing row rather than rewriting legal history; no data or schema change.",
  },

  {
    file: "apps/v1_api/prisma/migrations/20260908130000_v1_team_match_tournament_expand/migration.sql",
    statement: "ALTER TABLE \"v1_games\" DROP CONSTRAINT \"v1_games_source_exactly_one_ck\"",
    reason: "Independent gpt-5.6-sol SQL review on 2026-09-12: the old v1_games source check is replaced by the immediately following expanded check inside one PostgreSQL transaction. The replacement is a strict compatibility expansion: each source_type still requires its own non-null source, and a dual link is accepted only when both IDs are equal. The Stage A operator stops the API and game worker and takes a bound backup before this migration, so no writer observes the interval between DROP and ADD; the nonempty rehearsal preserved four legacy fixtures and completed the later canonical cutover.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260908130000_v1_team_match_tournament_expand/migration.sql",
    statement: "ALTER TABLE \"v1_games\" ADD CONSTRAINT \"v1_games_source_expand_ck\" CHECK ( (\"source_type\" = 'TEAM_MATCH' AND \"team_match_id\" IS NOT NULL AND (\"tournament_fixture_id\" IS NULL OR \"tournament_fixture_id\" = \"team_match_id\")) OR (\"source_type\" = 'TOURNAMENT_FIXTURE' AND \"tournament_fixture_id\" IS NOT NULL AND (\"team_match_id\" IS NULL OR \"team_match_id\" = \"tournament_fixture_id\")) )",
    reason: "Independent gpt-5.6-sol SQL review on 2026-09-12: this is the transactional replacement paired with the preceding DROP. It preserves every old valid TEAM_MATCH and TOURNAMENT_FIXTURE row and adds only the same-UUID dual-link intermediate required by Stage A. Invalid missing-source or mismatched-dual-source rows remain rejected. The API and worker are quiesced before M1, rollback restores the old check if this ADD fails, and the exact migration digest succeeded in the nonempty rehearsal.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260908130000_v1_team_match_tournament_expand/migration.sql",
    statement: "ALTER TABLE \"v1_team_matches\" ALTER COLUMN \"host_team_id\" DROP NOT NULL, ALTER COLUMN \"created_by_user_id\" DROP NOT NULL, ALTER COLUMN \"region_id\" DROP NOT NULL, ALTER COLUMN \"place_name\" DROP NOT NULL, ALTER COLUMN \"start_at\" DROP NOT NULL",
    reason: "Independent gpt-5.6-sol SQL review on 2026-09-12: dropping NOT NULL from the five TeamMatch presentation/ownership fields is a compatibility relaxation needed for unresolved tournament fixtures. It deletes no data and cannot reject an old row. Old application writers are stopped before M1 and are not restored after cutover; the candidate runtime owns nullable handling. The later friendly_required check preserves the old required-field invariant for rows without tournament or league ownership.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260908130000_v1_team_match_tournament_expand/migration.sql",
    statement: "UPDATE \"v1_team_matches\" SET \"tournament_id\" = \"league_id\" WHERE \"tournament_id\" IS NULL AND \"league_id\" IS NOT NULL",
    reason: "Independent gpt-5.6-sol SQL review on 2026-09-12: the update writes only the newly added tournament_id column, only where it is null, and copies the already canonical same-ID league owner. It is idempotent and is followed in the same transaction by foreign-key and consistency checks that abort the migration on any bad ownership. The exact bytes were applied to the nonempty rehearsal and the preserved registration/team data checks passed.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260908130000_v1_team_match_tournament_expand/migration.sql",
    statement: "ALTER TABLE \"v1_team_matches\" ADD CONSTRAINT \"v1_team_matches_tournament_id_id_key\" UNIQUE (\"tournament_id\", \"id\")",
    reason: "Independent gpt-5.6-sol SQL review on 2026-09-12: the new composite uniqueness is required only as a foreign-key target. v1_team_matches.id is already globally unique, so adding (tournament_id,id) cannot discover a duplicate that the primary key allowed. The table is writer-quiesced, and any lock or validation failure rolls back M1 without exposing a partial constraint set.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260908130000_v1_team_match_tournament_expand/migration.sql",
    statement: "ALTER TABLE \"v1_tournament_groups\" ADD CONSTRAINT \"v1_tournament_groups_tournament_id_id_key\" UNIQUE (\"tournament_id\", \"id\")",
    reason: "Independent gpt-5.6-sol SQL review on 2026-09-12: v1_tournament_groups.id is already globally unique, so the added (tournament_id,id) key cannot fail for duplicate data and does not change existing row values. It runs within the quiesced M1 transaction and is rolled back atomically if validation cannot complete.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260908130000_v1_team_match_tournament_expand/migration.sql",
    statement: "ALTER TABLE \"v1_tournament_registrations\" ADD CONSTRAINT \"v1_tournament_registrations_tournament_id_id_key\" UNIQUE (\"tournament_id\", \"id\")",
    reason: "Independent gpt-5.6-sol SQL review on 2026-09-12: v1_tournament_registrations.id is already globally unique, so the composite key used by scoped foreign keys cannot introduce a duplicate-data failure. The Stage A operator has stopped writers before M1, and the exact migration completed against the nonempty rehearsal with registrations preserved.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260908150000_v1_operation_audit_team_match_expand/migration.sql",
    statement: "UPDATE \"v1_team_matches\" SET \"tournament_id\" = \"league_id\" WHERE \"tournament_id\" IS NULL AND \"league_id\" IS NOT NULL",
    reason: "Independent gpt-5.6-sol SQL review on 2026-09-12: this repeats M1's idempotent tournament_id backfill before adding audit bindings. After M1 it is normally a zero-row update; if resumed from a valid transactional boundary it still writes only null values from same-ID league ownership. The subsequent scoped foreign key rejects inconsistent data, and the nonempty rehearsal preserved the affected entities.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260908150000_v1_operation_audit_team_match_expand/migration.sql",
    statement: "ALTER TABLE \"v1_operation_audits\" ADD CONSTRAINT \"v1_operation_audits_team_match_scope_ck\" CHECK ( \"team_match_id\" IS NULL OR ( \"tournament_id\" IS NOT NULL AND (\"fixture_id\" IS NULL OR \"fixture_id\" = \"team_match_id\") ) )",
    reason: "Independent gpt-5.6-sol SQL review on 2026-09-12: every existing audit row has the newly added team_match_id as null, so the new check accepts all preexisting history. It constrains only future canonical bindings to carry tournament ownership and to agree with any retained fixture ID. The one-way audit conversion later runs while writers are quiesced and is independently guarded by the constrained mutation function.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260908160000_v1_official_fact_team_match_scope/migration.sql",
    statement: "CREATE OR REPLACE FUNCTION v1_guard_game_official_fact_insert() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE revision_row RECORD; game_source_type \"V1GameSourceType\"; fixture_tournament_id_value TEXT; game_tournament_fixture_id_value TEXT; team_match_id_value TEXT; team_match_tournament_id_value TEXT; league_id_value TEXT; details_team_match_id_value TEXT; details_tournament_id_value TEXT; semantic_tournament_id TEXT; home_team_id_value TEXT; away_team_id_value TEXT; revision_home JSONB; revision_away JSONB; BEGIN SELECT state, revision, score, events_hash, official_at INTO revision_row FROM v1_game_result_revisions WHERE game_id = NEW.game_id AND id = NEW.revision_id FOR KEY SHARE; IF NOT FOUND OR revision_row.state IS DISTINCT FROM 'OFFICIAL' OR revision_row.official_at IS NULL THEN RAISE EXCEPTION 'official fact requires an official game revision' USING ERRCODE = '23514'; END IF; SELECT game.source_type, fixture.tournament_id, game.tournament_fixture_id, team_match.id, team_match.tournament_id, team_match.league_id, details.team_match_id, details.tournament_id, home_side.team_id, away_side.team_id INTO game_source_type, fixture_tournament_id_value, game_tournament_fixture_id_value, team_match_id_value, team_match_tournament_id_value, league_id_value, details_team_match_id_value, details_tournament_id_value, home_team_id_value, away_team_id_value FROM v1_games AS game LEFT JOIN v1_tournament_fixtures AS fixture ON fixture.id = game.tournament_fixture_id LEFT JOIN v1_team_matches AS team_match ON team_match.id = game.team_match_id LEFT JOIN v1_tournament_match_details AS details ON details.team_match_id = team_match.id LEFT JOIN v1_game_sides AS home_side ON home_side.game_id = game.id AND home_side.side_key = 'HOME' LEFT JOIN v1_game_sides AS away_side ON away_side.game_id = game.id AND away_side.side_key = 'AWAY' WHERE game.id = NEW.game_id FOR KEY SHARE OF game; IF NOT FOUND THEN RAISE EXCEPTION 'official fact requires an existing game source' USING ERRCODE = '23514'; END IF; IF game_source_type = 'TOURNAMENT_FIXTURE' THEN IF fixture_tournament_id_value IS NULL OR game_tournament_fixture_id_value IS NULL THEN RAISE EXCEPTION 'legacy fixture source requires fixture ownership' USING ERRCODE = '23514'; END IF; IF team_match_id_value IS NOT NULL AND team_match_id_value IS DISTINCT FROM game_tournament_fixture_id_value THEN RAISE EXCEPTION 'legacy fixture and TeamMatch sources must share the same id' USING ERRCODE = '23514'; END IF; IF details_team_match_id_value IS NOT NULL AND details_team_match_id_value IS DISTINCT FROM game_tournament_fixture_id_value THEN RAISE EXCEPTION 'legacy fixture has mismatched tournament details' USING ERRCODE = '23514'; END IF; IF team_match_tournament_id_value IS NOT NULL AND team_match_tournament_id_value IS DISTINCT FROM fixture_tournament_id_value THEN RAISE EXCEPTION 'legacy fixture has conflicting TeamMatch ownership' USING ERRCODE = '23514'; END IF; IF details_tournament_id_value IS NOT NULL AND details_tournament_id_value IS DISTINCT FROM fixture_tournament_id_value THEN RAISE EXCEPTION 'legacy fixture has conflicting tournament details ownership' USING ERRCODE = '23514'; END IF; semantic_tournament_id := fixture_tournament_id_value; ELSIF game_source_type = 'TEAM_MATCH' THEN IF team_match_id_value IS NULL THEN RAISE EXCEPTION 'TeamMatch source requires TeamMatch ownership' USING ERRCODE = '23514'; END IF; IF game_tournament_fixture_id_value IS NOT NULL AND game_tournament_fixture_id_value IS DISTINCT FROM team_match_id_value THEN RAISE EXCEPTION 'TeamMatch source has a mismatched legacy fixture' USING ERRCODE = '23514'; END IF; IF details_team_match_id_value IS NOT NULL AND details_team_match_id_value IS DISTINCT FROM team_match_id_value THEN RAISE EXCEPTION 'TeamMatch source has mismatched tournament details' USING ERRCODE = '23514'; END IF; IF details_tournament_id_value IS NOT NULL AND details_team_match_id_value IS NULL THEN RAISE EXCEPTION 'TeamMatch source has orphan tournament details' USING ERRCODE = '23514'; END IF; IF details_tournament_id_value IS NOT NULL AND team_match_tournament_id_value IS NULL THEN RAISE EXCEPTION 'TeamMatch tournament details have no raw tournament owner' USING ERRCODE = '23514'; END IF; IF team_match_tournament_id_value IS NOT NULL AND details_tournament_id_value IS NOT NULL AND team_match_tournament_id_value IS DISTINCT FROM details_tournament_id_value THEN RAISE EXCEPTION 'TeamMatch source has conflicting tournament ownership' USING ERRCODE = '23514'; END IF; IF team_match_tournament_id_value IS NOT NULL AND league_id_value IS NOT NULL AND team_match_tournament_id_value IS DISTINCT FROM league_id_value THEN RAISE EXCEPTION 'TeamMatch source has mixed league and tournament ownership' USING ERRCODE = '23514'; END IF; IF team_match_tournament_id_value IS NOT NULL AND league_id_value IS NULL AND details_tournament_id_value IS NULL THEN RAISE EXCEPTION 'TeamMatch tournament ownership requires matching details' USING ERRCODE = '23514'; END IF; IF game_tournament_fixture_id_value IS NOT NULL AND (fixture_tournament_id_value IS NULL OR details_tournament_id_value IS NULL OR fixture_tournament_id_value IS DISTINCT FROM details_tournament_id_value OR team_match_tournament_id_value IS DISTINCT FROM fixture_tournament_id_value) THEN RAISE EXCEPTION 'TeamMatch dual source requires matching fixture and details ownership' USING ERRCODE = '23514'; END IF; IF details_tournament_id_value IS NOT NULL AND league_id_value IS NOT NULL THEN RAISE EXCEPTION 'TeamMatch source mixes league and tournament details ownership' USING ERRCODE = '23514'; END IF; semantic_tournament_id := details_tournament_id_value; ELSE RAISE EXCEPTION 'unsupported official fact source type' USING ERRCODE = '23514'; END IF; revision_home := COALESCE(revision_row.score -> 'home', revision_row.score -> 'regulation' -> 'home'); revision_away := COALESCE(revision_row.score -> 'away', revision_row.score -> 'regulation' -> 'away'); IF NEW.revision IS DISTINCT FROM revision_row.revision OR NEW.source_type IS DISTINCT FROM game_source_type OR NEW.tournament_id IS DISTINCT FROM semantic_tournament_id OR NEW.home_team_id IS DISTINCT FROM home_team_id_value OR NEW.away_team_id IS DISTINCT FROM away_team_id_value OR NEW.score IS DISTINCT FROM revision_row.score OR NEW.events_hash IS DISTINCT FROM revision_row.events_hash OR NEW.official_at IS DISTINCT FROM revision_row.official_at OR jsonb_typeof(revision_home) IS DISTINCT FROM 'number' OR jsonb_typeof(revision_away) IS DISTINCT FROM 'number' OR NEW.home_score IS DISTINCT FROM (revision_home #>> '{}')::INTEGER OR NEW.away_score IS DISTINCT FROM (revision_away #>> '{}')::INTEGER THEN RAISE EXCEPTION 'official fact must exactly snapshot its official game revision' USING ERRCODE = '23514'; END IF; RETURN NEW; END $$",
    reason: "Independent gpt-5.6-sol SQL review on 2026-09-12: the existing official-fact trigger function is transactionally replaced with a version that accepts legacy fixture, same-ID dual-link, and canonical TeamMatch sources while retaining exact revision, score, events hash, official time, team, and tournament checks. M1 has already installed the expanded schema, application writers remain stopped, and exact-byte nonempty rehearsal evidence shows official revisions and game identity were preserved.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260908160000_v1_official_fact_team_match_scope/migration.sql",
    statement: "CREATE OR REPLACE FUNCTION v1_guard_game_official_result_cache() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE revision_row RECORD; game_source_type \"V1GameSourceType\"; game_tournament_fixture_id_value TEXT; fixture_tournament_id_value TEXT; team_match_id_value TEXT; team_match_tournament_id_value TEXT; league_id_value TEXT; details_team_match_id_value TEXT; details_tournament_id_value TEXT; semantic_tournament_id TEXT; BEGIN SELECT revision.game_id, revision.revision, revision.state, revision.events_hash, revision.official_at, game.current_official_revision_id INTO revision_row FROM v1_game_result_revisions revision INNER JOIN v1_games game ON game.id = revision.game_id LEFT JOIN v1_tournament_fixtures fixture ON fixture.id = game.tournament_fixture_id LEFT JOIN v1_team_matches team_match ON team_match.id = game.team_match_id LEFT JOIN v1_tournament_match_details details ON details.team_match_id = team_match.id WHERE revision.id = NEW.revision_id FOR KEY SHARE OF revision, game; IF NOT FOUND OR revision_row.state IS DISTINCT FROM 'OFFICIAL' OR revision_row.official_at IS NULL THEN RAISE EXCEPTION 'public result cache requires an exact official revision snapshot' USING ERRCODE = '23514'; END IF; SELECT game.source_type, game.tournament_fixture_id, fixture.tournament_id, team_match.id, team_match.tournament_id, team_match.league_id, details.team_match_id, details.tournament_id INTO game_source_type, game_tournament_fixture_id_value, fixture_tournament_id_value, team_match_id_value, team_match_tournament_id_value, league_id_value, details_team_match_id_value, details_tournament_id_value FROM v1_games game LEFT JOIN v1_tournament_fixtures fixture ON fixture.id = game.tournament_fixture_id LEFT JOIN v1_team_matches team_match ON team_match.id = game.team_match_id LEFT JOIN v1_tournament_match_details details ON details.team_match_id = team_match.id WHERE game.id = revision_row.game_id; IF game_source_type = 'TOURNAMENT_FIXTURE' THEN IF game_tournament_fixture_id_value IS NULL OR fixture_tournament_id_value IS NULL OR (team_match_id_value IS NOT NULL AND team_match_id_value IS DISTINCT FROM game_tournament_fixture_id_value) OR (details_team_match_id_value IS NOT NULL AND details_team_match_id_value IS DISTINCT FROM game_tournament_fixture_id_value) OR (team_match_tournament_id_value IS NOT NULL AND team_match_tournament_id_value IS DISTINCT FROM fixture_tournament_id_value) OR (details_tournament_id_value IS NOT NULL AND details_tournament_id_value IS DISTINCT FROM fixture_tournament_id_value) THEN RAISE EXCEPTION 'legacy fixture has mixed official cache ownership' USING ERRCODE = '23514'; END IF; semantic_tournament_id := fixture_tournament_id_value; ELSIF game_source_type = 'TEAM_MATCH' THEN IF team_match_id_value IS NULL OR (game_tournament_fixture_id_value IS NOT NULL AND game_tournament_fixture_id_value IS DISTINCT FROM team_match_id_value) OR (details_team_match_id_value IS NOT NULL AND details_team_match_id_value IS DISTINCT FROM team_match_id_value) OR (details_tournament_id_value IS NOT NULL AND details_team_match_id_value IS NULL) OR (details_tournament_id_value IS NOT NULL AND team_match_tournament_id_value IS NULL) OR (team_match_tournament_id_value IS NOT NULL AND details_tournament_id_value IS NOT NULL AND team_match_tournament_id_value IS DISTINCT FROM details_tournament_id_value) OR (team_match_tournament_id_value IS NOT NULL AND league_id_value IS NOT NULL AND team_match_tournament_id_value IS DISTINCT FROM league_id_value) OR (team_match_tournament_id_value IS NOT NULL AND league_id_value IS NULL AND details_tournament_id_value IS NULL) OR (details_tournament_id_value IS NOT NULL AND league_id_value IS NOT NULL) OR (game_tournament_fixture_id_value IS NOT NULL AND (fixture_tournament_id_value IS NULL OR details_tournament_id_value IS NULL OR fixture_tournament_id_value IS DISTINCT FROM details_tournament_id_value OR team_match_tournament_id_value IS DISTINCT FROM fixture_tournament_id_value)) THEN RAISE EXCEPTION 'TeamMatch has mixed official cache ownership' USING ERRCODE = '23514'; END IF; semantic_tournament_id := details_tournament_id_value; ELSE RAISE EXCEPTION 'unsupported official cache source type' USING ERRCODE = '23514'; END IF; IF NEW.game_id IS DISTINCT FROM revision_row.game_id OR NEW.revision IS DISTINCT FROM revision_row.revision OR NEW.tournament_id IS DISTINCT FROM semantic_tournament_id OR NEW.source_hash IS DISTINCT FROM revision_row.events_hash OR (NEW.is_current AND revision_row.current_official_revision_id IS DISTINCT FROM NEW.revision_id) THEN RAISE EXCEPTION 'public result cache requires an exact official revision snapshot' USING ERRCODE = '23514'; END IF; RETURN NEW; END $$",
    reason: "Independent gpt-5.6-sol SQL review on 2026-09-12: the official-result-cache guard is transactionally widened to resolve the same three Stage A source shapes while retaining official revision, current-pointer, events hash, and semantic tournament equality checks. It remains fail-closed on mixed ownership. Writers are quiesced for M1-M10, and the exact migration digest is bound to the successful nonempty rehearsal.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260908180000_v1_staff_scope_team_match/migration.sql",
    statement: "ALTER TABLE \"v1_tournament_staff_fixture_scopes\" ALTER COLUMN \"fixture_id\" DROP NOT NULL",
    reason: "Independent gpt-5.6-sol SQL review on 2026-09-12: making fixture_id nullable is a data-preserving relaxation required for canonical team_match_id scopes. Existing rows still have fixture_id at this point and remain valid. The API and worker are stopped before the migration, so no old writer can create a row that depends on the old NOT NULL contract after the default is removed.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260908180000_v1_staff_scope_team_match/migration.sql",
    statement: "ALTER TABLE \"v1_tournament_staff_fixture_scopes\" ADD CONSTRAINT \"v1_staff_scope_source_ck\" CHECK (num_nonnulls(\"fixture_id\", \"team_match_id\") = 1), ADD CONSTRAINT \"v1_staff_scope_tournament_id_ck\" CHECK (\"tournament_id\" <> '') NOT VALID",
    reason: "Independent gpt-5.6-sol SQL review on 2026-09-12: the source check requires exactly one of fixture_id or team_match_id, and the tournament check is introduced NOT VALID until the controlled backfill completes. Existing rows initially retain fixture_id, so the source check passes; the transaction explicitly flushes deferred guards and validates tournament ownership before commit. Any mismatch aborts the entire migration.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260908180000_v1_staff_scope_team_match/migration.sql",
    statement: "CREATE UNIQUE INDEX \"v1_tournament_staff_fixture_scopes_assignment_team_match_key\" ON \"v1_tournament_staff_fixture_scopes\"(\"assignment_id\", \"team_match_id\")",
    reason: "Independent gpt-5.6-sol SQL review on 2026-09-12: the unique index includes the newly added nullable team_match_id. All preexisting rows have team_match_id null when the index is built, so PostgreSQL indexes no conflicting canonical key; later canonical rows are uniquely scoped per assignment. Writer quiescence removes concurrent-build risk, and the exact migration completed in the populated rehearsal.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260908180000_v1_staff_scope_team_match/migration.sql",
    statement: "CREATE OR REPLACE FUNCTION v1_guard_staff_fixture_scope() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE assignment_tournament TEXT; scope_tournament TEXT; BEGIN SELECT tournament_id INTO assignment_tournament FROM v1_tournament_staff_assignments WHERE id = NEW.assignment_id; IF NEW.fixture_id IS NOT NULL THEN SELECT tournament_id INTO scope_tournament FROM v1_tournament_fixtures WHERE id = NEW.fixture_id; ELSE SELECT tournament_id INTO scope_tournament FROM v1_team_matches WHERE tournament_id = NEW.tournament_id AND id = NEW.team_match_id; END IF; IF assignment_tournament IS NULL OR scope_tournament IS NULL OR NEW.tournament_id <> assignment_tournament OR scope_tournament <> assignment_tournament THEN RAISE EXCEPTION 'staff scope must stay within tournament' USING ERRCODE = '23514'; END IF; RETURN NEW; END $$",
    reason: "Independent gpt-5.6-sol SQL review on 2026-09-12: the deferred staff-scope trigger function is replaced before the controlled backfill so it can validate both retained fixture rows and canonical TeamMatch rows against assignment tournament ownership. The function and following update commit atomically, writers are stopped, and unmatched fixture rows remain supported until the archived cutover converts them.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260908180000_v1_staff_scope_team_match/migration.sql",
    statement: "UPDATE \"v1_tournament_staff_fixture_scopes\" s SET \"tournament_id\" = a.\"tournament_id\", \"team_match_id\" = ( SELECT tm.\"id\" FROM \"v1_team_matches\" tm JOIN \"v1_tournament_match_details\" d ON d.\"team_match_id\" = tm.\"id\" AND d.\"tournament_id\" = tm.\"tournament_id\" WHERE tm.\"id\" = s.\"fixture_id\" AND tm.\"tournament_id\" = a.\"tournament_id\" ), \"fixture_id\" = CASE WHEN EXISTS ( SELECT 1 FROM \"v1_team_matches\" tm JOIN \"v1_tournament_match_details\" d ON d.\"team_match_id\" = tm.\"id\" AND d.\"tournament_id\" = tm.\"tournament_id\" WHERE tm.\"id\" = s.\"fixture_id\" AND tm.\"tournament_id\" = a.\"tournament_id\" ) THEN NULL ELSE s.\"fixture_id\" END FROM \"v1_tournament_staff_assignments\" a WHERE a.\"id\" = s.\"assignment_id\"",
    reason: "Independent gpt-5.6-sol SQL review on 2026-09-12: the backfill always fills tournament_id from the assignment and switches fixture_id to team_match_id only when an equal-ID TeamMatch plus matching Details row exists in the same tournament; otherwise it retains the fixture link. The exactly-one-source check, deferred trigger flush, validation, and transaction rollback prevent partial or cross-tournament conversion. The later rehearsal verified zero remaining legacy staff scopes after cutover.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260908180000_v1_staff_scope_team_match/migration.sql",
    statement: "SET CONSTRAINTS ALL IMMEDIATE",
    reason: "Independent gpt-5.6-sol SQL review on 2026-09-12: SET CONSTRAINTS ALL IMMEDIATE is transaction-local and mutates no schema or row. It deliberately executes the deferred staff-scope guards queued by the preceding backfill before validation/default DDL, so an invalid row aborts M5 rather than surfacing after later DDL. The populated rehearsal passed this boundary.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260908180000_v1_staff_scope_team_match/migration.sql",
    statement: "ALTER TABLE \"v1_tournament_staff_fixture_scopes\" VALIDATE CONSTRAINT \"v1_staff_scope_tournament_id_ck\", ALTER COLUMN \"tournament_id\" DROP DEFAULT",
    reason: "Independent gpt-5.6-sol SQL review on 2026-09-12: VALIDATE proves every populated row has a nonempty tournament_id, then DROP DEFAULT prevents future empty-string ownership. These actions are in the same transaction as the backfill and deferred-trigger flush. Old writers are already stopped and will not be restored, while the candidate application supplies real tournament IDs; failure rolls back M5.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260909000000_v1_tournament_result_lineage/migration.sql",
    statement: "CREATE TRIGGER v1_block_tournament_result_lineage_game_reparent BEFORE UPDATE OF source_type, team_match_id, tournament_fixture_id ON \"v1_games\" FOR EACH ROW EXECUTE FUNCTION v1_block_tournament_result_lineage_game_reparent()",
    reason: "Independent gpt-5.6-sol SQL review on 2026-09-12: the new reparent trigger targets an existing games table, but the new lineage table is empty when M6 is installed, so it blocks no pre-cutover row. After the archived cutover records lineage, it prevents source_type or source IDs from changing. The cutover runs under quiescence and the rehearsal preserved game identity and official revision history.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260909110000_v1_operation_audit_canonical_binding/migration.sql",
    statement: "CREATE OR REPLACE FUNCTION v1_reject_operation_audit_mutation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'v1_operation_audits_append_only: DELETE is forbidden' USING ERRCODE = '55000'; END IF; IF OLD.fixture_id IS NULL OR OLD.tournament_id IS NULL OR NEW.fixture_id IS NOT NULL OR NEW.team_match_id IS DISTINCT FROM OLD.fixture_id OR (OLD.team_match_id IS NOT NULL AND OLD.team_match_id IS DISTINCT FROM OLD.fixture_id) OR OLD.tournament_id IS DISTINCT FROM NEW.tournament_id OR NOT EXISTS ( SELECT 1 FROM \"v1_tournament_fixtures\" fixture WHERE fixture.id = OLD.fixture_id AND fixture.tournament_id = OLD.tournament_id ) OR NOT EXISTS ( SELECT 1 FROM \"v1_team_matches\" match WHERE match.id = NEW.team_match_id AND match.tournament_id = NEW.tournament_id ) OR NOT EXISTS ( SELECT 1 FROM \"v1_tournament_match_details\" details WHERE details.team_match_id = NEW.team_match_id AND details.tournament_id = NEW.tournament_id ) OR (to_jsonb(NEW) - 'fixture_id' - 'team_match_id') IS DISTINCT FROM (to_jsonb(OLD) - 'fixture_id' - 'team_match_id') THEN RAISE EXCEPTION 'v1_operation_audits_append_only: UPDATE is forbidden except same-ID canonical binding' USING ERRCODE = '55000'; END IF; RETURN NEW; END; $$",
    reason: "Independent gpt-5.6-sol SQL review on 2026-09-12: the replacement keeps audit history append-only except for one exact, one-way fixture-to-TeamMatch binding: same fixture/match ID, same tournament, existing fixture, existing TeamMatch plus Details, and byte-equality of every other column. DELETE and any content mutation still fail. The temporary allowance exists only while writers are stopped and M9 restores unconditional append-only behavior before the candidate runtime starts.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260910010000_v1_official_fact_source_history/migration.sql",
    statement: "SET LOCAL lock_timeout = '5s'",
    reason: "Independent gpt-5.6-sol SQL review on 2026-09-12: SET LOCAL lock_timeout changes no persistent data or schema and bounds the table-lock acquisition for the following enum-column rewrite to five seconds. It is transaction-local, so failure aborts M8 without weakening any database invariant.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260910010000_v1_official_fact_source_history/migration.sql",
    statement: "ALTER TABLE \"v1_game_official_facts\" ALTER COLUMN \"source_type\" TYPE \"V1GameOfficialFactSourceType\" USING \"source_type\"::text::\"V1GameOfficialFactSourceType\"",
    reason: "Independent gpt-5.6-sol SQL review on 2026-09-12: the source_type column is cast through text into a new historical enum containing the exact four values of the operational enum. The change intentionally preserves immutable fact values while decoupling future operational enum retirement. It runs post-cutover with writers stopped and a five-second lock timeout; the exact digest succeeded with nonempty official facts preserved.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260910010000_v1_official_fact_source_history/migration.sql",
    statement: "CREATE OR REPLACE FUNCTION v1_guard_game_official_fact_insert() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE revision_row RECORD; game_source_type \"V1GameSourceType\"; fixture_tournament_id_value TEXT; game_tournament_fixture_id_value TEXT; team_match_id_value TEXT; team_match_tournament_id_value TEXT; league_id_value TEXT; details_team_match_id_value TEXT; details_tournament_id_value TEXT; semantic_tournament_id TEXT; home_team_id_value TEXT; away_team_id_value TEXT; revision_home JSONB; revision_away JSONB; BEGIN SELECT state, revision, score, events_hash, official_at INTO revision_row FROM v1_game_result_revisions WHERE game_id = NEW.game_id AND id = NEW.revision_id FOR KEY SHARE; IF NOT FOUND OR revision_row.state IS DISTINCT FROM 'OFFICIAL' OR revision_row.official_at IS NULL THEN RAISE EXCEPTION 'official fact requires an official game revision' USING ERRCODE = '23514'; END IF; SELECT game.source_type, fixture.tournament_id, game.tournament_fixture_id, team_match.id, team_match.tournament_id, team_match.league_id, details.team_match_id, details.tournament_id, home_side.team_id, away_side.team_id INTO game_source_type, fixture_tournament_id_value, game_tournament_fixture_id_value, team_match_id_value, team_match_tournament_id_value, league_id_value, details_team_match_id_value, details_tournament_id_value, home_team_id_value, away_team_id_value FROM v1_games AS game LEFT JOIN v1_tournament_fixtures AS fixture ON fixture.id = game.tournament_fixture_id LEFT JOIN v1_team_matches AS team_match ON team_match.id = game.team_match_id LEFT JOIN v1_tournament_match_details AS details ON details.team_match_id = team_match.id LEFT JOIN v1_game_sides AS home_side ON home_side.game_id = game.id AND home_side.side_key = 'HOME' LEFT JOIN v1_game_sides AS away_side ON away_side.game_id = game.id AND away_side.side_key = 'AWAY' WHERE game.id = NEW.game_id FOR KEY SHARE OF game; IF NOT FOUND THEN RAISE EXCEPTION 'official fact requires an existing game source' USING ERRCODE = '23514'; END IF; IF game_source_type = 'TOURNAMENT_FIXTURE' THEN IF fixture_tournament_id_value IS NULL OR game_tournament_fixture_id_value IS NULL THEN RAISE EXCEPTION 'legacy fixture source requires fixture ownership' USING ERRCODE = '23514'; END IF; IF team_match_id_value IS NOT NULL AND team_match_id_value IS DISTINCT FROM game_tournament_fixture_id_value THEN RAISE EXCEPTION 'legacy fixture and TeamMatch sources must share the same id' USING ERRCODE = '23514'; END IF; IF details_team_match_id_value IS NOT NULL AND details_team_match_id_value IS DISTINCT FROM game_tournament_fixture_id_value THEN RAISE EXCEPTION 'legacy fixture has mismatched tournament details' USING ERRCODE = '23514'; END IF; IF team_match_tournament_id_value IS NOT NULL AND team_match_tournament_id_value IS DISTINCT FROM fixture_tournament_id_value THEN RAISE EXCEPTION 'legacy fixture has conflicting TeamMatch ownership' USING ERRCODE = '23514'; END IF; IF details_tournament_id_value IS NOT NULL AND details_tournament_id_value IS DISTINCT FROM fixture_tournament_id_value THEN RAISE EXCEPTION 'legacy fixture has conflicting tournament details ownership' USING ERRCODE = '23514'; END IF; semantic_tournament_id := fixture_tournament_id_value; ELSIF game_source_type = 'TEAM_MATCH' THEN IF team_match_id_value IS NULL THEN RAISE EXCEPTION 'TeamMatch source requires TeamMatch ownership' USING ERRCODE = '23514'; END IF; IF game_tournament_fixture_id_value IS NOT NULL AND game_tournament_fixture_id_value IS DISTINCT FROM team_match_id_value THEN RAISE EXCEPTION 'TeamMatch source has a mismatched legacy fixture' USING ERRCODE = '23514'; END IF; IF details_team_match_id_value IS NOT NULL AND details_team_match_id_value IS DISTINCT FROM team_match_id_value THEN RAISE EXCEPTION 'TeamMatch source has mismatched tournament details' USING ERRCODE = '23514'; END IF; IF details_tournament_id_value IS NOT NULL AND details_team_match_id_value IS NULL THEN RAISE EXCEPTION 'TeamMatch source has orphan tournament details' USING ERRCODE = '23514'; END IF; IF details_tournament_id_value IS NOT NULL AND team_match_tournament_id_value IS NULL THEN RAISE EXCEPTION 'TeamMatch tournament details have no raw tournament owner' USING ERRCODE = '23514'; END IF; IF team_match_tournament_id_value IS NOT NULL AND details_tournament_id_value IS NOT NULL AND team_match_tournament_id_value IS DISTINCT FROM details_tournament_id_value THEN RAISE EXCEPTION 'TeamMatch source has conflicting tournament ownership' USING ERRCODE = '23514'; END IF; IF team_match_tournament_id_value IS NOT NULL AND league_id_value IS NOT NULL AND team_match_tournament_id_value IS DISTINCT FROM league_id_value THEN RAISE EXCEPTION 'TeamMatch source has mixed league and tournament ownership' USING ERRCODE = '23514'; END IF; IF team_match_tournament_id_value IS NOT NULL AND league_id_value IS NULL AND details_tournament_id_value IS NULL THEN RAISE EXCEPTION 'TeamMatch tournament ownership requires matching details' USING ERRCODE = '23514'; END IF; IF game_tournament_fixture_id_value IS NOT NULL AND (fixture_tournament_id_value IS NULL OR details_tournament_id_value IS NULL OR fixture_tournament_id_value IS DISTINCT FROM details_tournament_id_value OR team_match_tournament_id_value IS DISTINCT FROM fixture_tournament_id_value) THEN RAISE EXCEPTION 'TeamMatch dual source requires matching fixture and details ownership' USING ERRCODE = '23514'; END IF; IF details_tournament_id_value IS NOT NULL AND league_id_value IS NOT NULL THEN RAISE EXCEPTION 'TeamMatch source mixes league and tournament details ownership' USING ERRCODE = '23514'; END IF; semantic_tournament_id := details_tournament_id_value; ELSE RAISE EXCEPTION 'unsupported official fact source type' USING ERRCODE = '23514'; END IF; revision_home := COALESCE(revision_row.score -> 'home', revision_row.score -> 'regulation' -> 'home'); revision_away := COALESCE(revision_row.score -> 'away', revision_row.score -> 'regulation' -> 'away'); IF NEW.revision IS DISTINCT FROM revision_row.revision OR NEW.source_type::text IS DISTINCT FROM game_source_type::text OR NEW.tournament_id IS DISTINCT FROM semantic_tournament_id OR NEW.home_team_id IS DISTINCT FROM home_team_id_value OR NEW.away_team_id IS DISTINCT FROM away_team_id_value OR NEW.score IS DISTINCT FROM revision_row.score OR NEW.events_hash IS DISTINCT FROM revision_row.events_hash OR NEW.official_at IS DISTINCT FROM revision_row.official_at OR jsonb_typeof(revision_home) IS DISTINCT FROM 'number' OR jsonb_typeof(revision_away) IS DISTINCT FROM 'number' OR NEW.home_score IS DISTINCT FROM (revision_home #>> '{}')::INTEGER OR NEW.away_score IS DISTINCT FROM (revision_away #>> '{}')::INTEGER THEN RAISE EXCEPTION 'official fact must exactly snapshot its official game revision' USING ERRCODE = '23514'; END IF; RETURN NEW; END $$",
    reason: "Independent gpt-5.6-sol SQL review on 2026-09-12: after source_type moves to the historical enum, this transactional function replacement changes only the source comparison to explicit text equality; the M3 ownership and byte-exact revision snapshot checks remain intact. Writers are quiesced, and the exact M8 digest completed in the populated rehearsal with official history unchanged.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260910020000_v1_canonical_game_db_guards/migration.sql",
    statement: "SET LOCAL lock_timeout = '5s'",
    reason: "Independent gpt-5.6-sol SQL review on 2026-09-12: SET LOCAL lock_timeout is transaction-local and bounds acquisition of the explicit table locks used by the canonical seal to five seconds. It changes no persistent object and fails closed before the guard installation if the locks cannot be obtained.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260910020000_v1_canonical_game_db_guards/migration.sql",
    statement: "DO $$ DECLARE legacy_games BIGINT; legacy_staff_scopes BIGINT; legacy_audits BIGINT; legacy_fixtures BIGINT; retired_write_seals BIGINT; retired_link_seals BIGINT; retired_write_tables BIGINT; retired_link_tables BIGINT; retired_write_function_missing BOOLEAN; retired_link_function_missing BOOLEAN; retired_table TEXT; retired_row_seals BIGINT; BEGIN LOCK TABLE \"v1_games\" IN EXCLUSIVE MODE; LOCK TABLE \"v1_operation_audits\" IN SHARE ROW EXCLUSIVE MODE; LOCK TABLE \"v1_tournament_staff_fixture_scopes\" IN SHARE ROW EXCLUSIVE MODE; LOCK TABLE \"v1_tournament_fixtures\", \"v1_tournament_fixture_results\", \"v1_tournament_fixture_goals\", \"v1_tournament_fixture_videos\", \"v1_tournament_fixture_advancement_edges\" IN SHARE ROW EXCLUSIVE MODE; SELECT count(*) INTO legacy_games FROM \"v1_games\" WHERE \"source_type\"::text = 'TOURNAMENT_FIXTURE' OR \"tournament_fixture_id\" IS NOT NULL; SELECT count(*) INTO legacy_staff_scopes FROM \"v1_tournament_staff_fixture_scopes\" WHERE \"fixture_id\" IS NOT NULL; SELECT count(*) INTO legacy_audits FROM \"v1_operation_audits\" WHERE \"fixture_id\" IS NOT NULL; SELECT count(*) INTO legacy_fixtures FROM \"v1_tournament_fixtures\"; SELECT count(*) INTO retired_write_tables FROM (VALUES ('v1_tournament_fixtures'), ('v1_tournament_fixture_results'), ('v1_tournament_fixture_goals'), ('v1_tournament_fixture_videos'), ('v1_tournament_fixture_advancement_edges') ) AS wanted(table_name) WHERE to_regclass(wanted.table_name) IS NOT NULL; SELECT count(*) INTO retired_link_tables FROM (VALUES ('v1_games'), ('v1_tournament_staff_fixture_scopes'), ('v1_operation_audits')) AS wanted(table_name) WHERE to_regclass(wanted.table_name) IS NOT NULL; SELECT count(*) INTO retired_write_seals FROM pg_trigger t WHERE t.tgname = 'v1_tournament_fixture_retired_write' AND t.tgfoid = to_regprocedure('v1_reject_retired_tournament_fixture_write()') AND t.tgenabled = 'A' AND t.tgtype::int = 62 AND NOT t.tgisinternal AND t.tgrelid IN ( to_regclass('v1_tournament_fixtures'), to_regclass('v1_tournament_fixture_results'), to_regclass('v1_tournament_fixture_goals'), to_regclass('v1_tournament_fixture_videos'), to_regclass('v1_tournament_fixture_advancement_edges') ); SELECT count(*) INTO retired_link_seals FROM pg_trigger t WHERE t.tgname = 'v1_000_tournament_fixture_retired_link' AND t.tgfoid = to_regprocedure('v1_reject_retired_tournament_fixture_link()') AND t.tgenabled = 'A' AND t.tgtype::int = 23 AND NOT t.tgisinternal AND t.tgrelid IN ( to_regclass('v1_games'), to_regclass('v1_tournament_staff_fixture_scopes'), to_regclass('v1_operation_audits') ); retired_write_function_missing := to_regprocedure('v1_reject_retired_tournament_fixture_write()') IS NULL; retired_link_function_missing := to_regprocedure('v1_reject_retired_tournament_fixture_link()') IS NULL; IF legacy_fixtures > 0 AND ( retired_write_tables <> 5 OR retired_link_tables <> 3 OR retired_write_seals <> 5 OR retired_link_seals <> 3 OR retired_write_function_missing OR retired_link_function_missing ) THEN RAISE EXCEPTION 'CANONICAL_GAME_GUARD_PRECONDITION_FAILED legacy_fixtures=% write_tables=% write_seals=% link_tables=% link_seals=% write_fn_missing=% link_fn_missing=%', legacy_fixtures, retired_write_tables, retired_write_seals, retired_link_tables, retired_link_seals, retired_write_function_missing, retired_link_function_missing USING ERRCODE = '55000'; END IF; IF legacy_games <> 0 OR legacy_staff_scopes <> 0 OR legacy_audits <> 0 THEN RAISE EXCEPTION 'CANONICAL_GAME_GUARD_PRECONDITION_FAILED games=% staff_scopes=% audits=%', legacy_games, legacy_staff_scopes, legacy_audits USING ERRCODE = '55000'; END IF; EXECUTE $fn$ CREATE OR REPLACE FUNCTION v1_reject_retired_tournament_fixture_write() RETURNS trigger LANGUAGE plpgsql AS $seal$ BEGIN IF TG_LEVEL = 'STATEMENT' AND TG_OP IN ('UPDATE', 'DELETE') AND pg_trigger_depth() > 1 THEN RETURN NULL; END IF; RAISE EXCEPTION 'tournament_fixture_retired: % on % is forbidden', TG_OP, TG_TABLE_NAME USING ERRCODE = '55000'; END; $seal$; $fn$; EXECUTE $fn$ CREATE OR REPLACE FUNCTION v1_reject_retired_tournament_fixture_link() RETURNS trigger LANGUAGE plpgsql AS $seal$ BEGIN IF TG_TABLE_NAME = 'v1_games' THEN IF NEW.tournament_fixture_id IS NOT NULL OR NEW.source_type::text = 'TOURNAMENT_FIXTURE' THEN RAISE EXCEPTION 'tournament_fixture_retired: legacy game source is forbidden' USING ERRCODE = '55000'; END IF; ELSIF NEW.fixture_id IS NOT NULL THEN RAISE EXCEPTION 'tournament_fixture_retired: legacy fixture scope is forbidden' USING ERRCODE = '55000'; END IF; RETURN NEW; END; $seal$; $fn$; EXECUTE 'CREATE OR REPLACE TRIGGER v1_tournament_fixture_retired_write BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON \"v1_tournament_fixtures\" FOR EACH STATEMENT EXECUTE FUNCTION v1_reject_retired_tournament_fixture_write()'; EXECUTE 'CREATE OR REPLACE TRIGGER v1_tournament_fixture_retired_write BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON \"v1_tournament_fixture_results\" FOR EACH STATEMENT EXECUTE FUNCTION v1_reject_retired_tournament_fixture_write()'; EXECUTE 'CREATE OR REPLACE TRIGGER v1_tournament_fixture_retired_write BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON \"v1_tournament_fixture_goals\" FOR EACH STATEMENT EXECUTE FUNCTION v1_reject_retired_tournament_fixture_write()'; EXECUTE 'CREATE OR REPLACE TRIGGER v1_tournament_fixture_retired_write BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON \"v1_tournament_fixture_videos\" FOR EACH STATEMENT EXECUTE FUNCTION v1_reject_retired_tournament_fixture_write()'; EXECUTE 'CREATE OR REPLACE TRIGGER v1_tournament_fixture_retired_write BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON \"v1_tournament_fixture_advancement_edges\" FOR EACH STATEMENT EXECUTE FUNCTION v1_reject_retired_tournament_fixture_write()'; EXECUTE 'ALTER TABLE \"v1_tournament_fixtures\" ENABLE ALWAYS TRIGGER v1_tournament_fixture_retired_write'; EXECUTE 'ALTER TABLE \"v1_tournament_fixture_results\" ENABLE ALWAYS TRIGGER v1_tournament_fixture_retired_write'; EXECUTE 'ALTER TABLE \"v1_tournament_fixture_goals\" ENABLE ALWAYS TRIGGER v1_tournament_fixture_retired_write'; EXECUTE 'ALTER TABLE \"v1_tournament_fixture_videos\" ENABLE ALWAYS TRIGGER v1_tournament_fixture_retired_write'; EXECUTE 'ALTER TABLE \"v1_tournament_fixture_advancement_edges\" ENABLE ALWAYS TRIGGER v1_tournament_fixture_retired_write'; FOREACH retired_table IN ARRAY ARRAY[ 'v1_tournament_fixtures', 'v1_tournament_fixture_results', 'v1_tournament_fixture_goals', 'v1_tournament_fixture_videos', 'v1_tournament_fixture_advancement_edges' ] LOOP EXECUTE format('CREATE OR REPLACE TRIGGER v1_tournament_fixture_retired_row_write BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION v1_reject_retired_tournament_fixture_write()', retired_table); EXECUTE format('ALTER TABLE %I ENABLE ALWAYS TRIGGER v1_tournament_fixture_retired_row_write', retired_table); END LOOP; EXECUTE 'CREATE OR REPLACE TRIGGER v1_000_tournament_fixture_retired_link BEFORE INSERT OR UPDATE ON \"v1_games\" FOR EACH ROW EXECUTE FUNCTION v1_reject_retired_tournament_fixture_link()'; EXECUTE 'CREATE OR REPLACE TRIGGER v1_000_tournament_fixture_retired_link BEFORE INSERT OR UPDATE ON \"v1_tournament_staff_fixture_scopes\" FOR EACH ROW EXECUTE FUNCTION v1_reject_retired_tournament_fixture_link()'; EXECUTE 'CREATE OR REPLACE TRIGGER v1_000_tournament_fixture_retired_link BEFORE INSERT OR UPDATE ON \"v1_operation_audits\" FOR EACH ROW EXECUTE FUNCTION v1_reject_retired_tournament_fixture_link()'; EXECUTE 'ALTER TABLE \"v1_games\" ENABLE ALWAYS TRIGGER v1_000_tournament_fixture_retired_link'; EXECUTE 'ALTER TABLE \"v1_tournament_staff_fixture_scopes\" ENABLE ALWAYS TRIGGER v1_000_tournament_fixture_retired_link'; EXECUTE 'ALTER TABLE \"v1_operation_audits\" ENABLE ALWAYS TRIGGER v1_000_tournament_fixture_retired_link'; SELECT count(*) INTO retired_row_seals FROM pg_trigger WHERE tgname = 'v1_tournament_fixture_retired_row_write' AND tgfoid = to_regprocedure('v1_reject_retired_tournament_fixture_write()') AND tgtype::int = 27 AND tgenabled = 'A' AND NOT tgisinternal AND tgrelid IN ( 'v1_tournament_fixtures'::regclass, 'v1_tournament_fixture_results'::regclass, 'v1_tournament_fixture_goals'::regclass, 'v1_tournament_fixture_videos'::regclass, 'v1_tournament_fixture_advancement_edges'::regclass ); IF retired_row_seals <> 5 THEN RAISE EXCEPTION 'CANONICAL_GAME_GUARD_ROW_SEAL_INCOMPLETE count=%', retired_row_seals USING ERRCODE = '55000'; END IF; ALTER TABLE \"v1_games\" ADD CONSTRAINT \"v1_games_canonical_source_guard_ck\" CHECK (\"source_type\"::text <> 'TOURNAMENT_FIXTURE' AND \"tournament_fixture_id\" IS NULL) NOT VALID; ALTER TABLE \"v1_tournament_staff_fixture_scopes\" ADD CONSTRAINT \"v1_staff_scope_canonical_source_guard_ck\" CHECK (\"fixture_id\" IS NULL AND \"team_match_id\" IS NOT NULL) NOT VALID; ALTER TABLE \"v1_operation_audits\" ADD CONSTRAINT \"v1_operation_audits_canonical_source_guard_ck\" CHECK (\"fixture_id\" IS NULL) NOT VALID; ALTER TABLE \"v1_games\" VALIDATE CONSTRAINT \"v1_games_canonical_source_guard_ck\"; ALTER TABLE \"v1_tournament_staff_fixture_scopes\" VALIDATE CONSTRAINT \"v1_staff_scope_canonical_source_guard_ck\"; ALTER TABLE \"v1_operation_audits\" VALIDATE CONSTRAINT \"v1_operation_audits_canonical_source_guard_ck\"; END $$",
    reason: "Independent gpt-5.6-sol SQL review on 2026-09-12: the DO block is the post-cutover seal. It locks all three link tables and five retained fixture tables, requires zero legacy game/staff/audit links, and for nonempty fixture history requires the exact 5 write seals and 3 link seals already committed by the archived cutover. It then installs ALWAYS statement/row/link triggers, adds and validates canonical checks, and verifies five row seals. Any unmet count raises and rolls back M9. Existing evidence shows four preserved fixtures, zero legacy links, and live 5/5/3 plus five row seals; no table or source column is dropped.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260910020000_v1_canonical_game_db_guards/migration.sql",
    statement: "CREATE OR REPLACE FUNCTION v1_guard_game_official_fact_insert() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE revision_row RECORD; source_row RECORD; revision_home JSONB; revision_away JSONB; BEGIN SELECT state, revision, score, events_hash, official_at INTO revision_row FROM \"v1_game_result_revisions\" WHERE game_id = NEW.game_id AND id = NEW.revision_id FOR KEY SHARE; IF NOT FOUND OR revision_row.state IS DISTINCT FROM 'OFFICIAL' OR revision_row.official_at IS NULL THEN RAISE EXCEPTION 'official fact requires an official game revision' USING ERRCODE = '23514'; END IF; SELECT * INTO source_row FROM v1_resolve_canonical_guard_game(NEW.game_id); revision_home := COALESCE(revision_row.score -> 'home', revision_row.score -> 'regulation' -> 'home'); revision_away := COALESCE(revision_row.score -> 'away', revision_row.score -> 'regulation' -> 'away'); IF NEW.revision IS DISTINCT FROM revision_row.revision OR NEW.source_type::text IS DISTINCT FROM 'TEAM_MATCH' OR NEW.tournament_id IS DISTINCT FROM source_row.semantic_tournament_id OR NEW.home_team_id IS DISTINCT FROM source_row.home_team_id OR NEW.away_team_id IS DISTINCT FROM source_row.away_team_id OR NEW.score IS DISTINCT FROM revision_row.score OR NEW.events_hash IS DISTINCT FROM revision_row.events_hash OR NEW.official_at IS DISTINCT FROM revision_row.official_at OR jsonb_typeof(revision_home) IS DISTINCT FROM 'number' OR jsonb_typeof(revision_away) IS DISTINCT FROM 'number' OR NEW.home_score IS DISTINCT FROM (revision_home #>> '{}')::INTEGER OR NEW.away_score IS DISTINCT FROM (revision_away #>> '{}')::INTEGER THEN RAISE EXCEPTION 'official fact must exactly snapshot its official game revision' USING ERRCODE = '23514'; END IF; RETURN NEW; END $$",
    reason: "Independent gpt-5.6-sol SQL review on 2026-09-12: the official-fact guard is tightened after the zero-legacy precondition to use the canonical resolver only. It still checks the exact official revision, score shape, events hash, official time, sides, source type, and semantic tournament. M9 is post-cutover under quiescence, so no legacy writer can be broken between guard versions.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260910020000_v1_canonical_game_db_guards/migration.sql",
    statement: "CREATE OR REPLACE FUNCTION v1_guard_game_official_result_cache() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE revision_row RECORD; source_row RECORD; BEGIN SELECT r.game_id, r.revision, r.state, r.events_hash, r.official_at, g.current_official_revision_id INTO revision_row FROM \"v1_game_result_revisions\" r JOIN \"v1_games\" g ON g.id = r.game_id WHERE r.id = NEW.revision_id FOR KEY SHARE OF r, g; IF NOT FOUND OR revision_row.state IS DISTINCT FROM 'OFFICIAL' OR revision_row.official_at IS NULL THEN RAISE EXCEPTION 'public result cache requires an exact official revision snapshot' USING ERRCODE = '23514'; END IF; SELECT * INTO source_row FROM v1_resolve_canonical_guard_game(revision_row.game_id); IF NEW.game_id IS DISTINCT FROM revision_row.game_id OR NEW.revision IS DISTINCT FROM revision_row.revision OR NEW.tournament_id IS DISTINCT FROM source_row.semantic_tournament_id OR NEW.source_hash IS DISTINCT FROM revision_row.events_hash OR (NEW.is_current AND revision_row.current_official_revision_id IS DISTINCT FROM NEW.revision_id) THEN RAISE EXCEPTION 'public result cache requires an exact official revision snapshot' USING ERRCODE = '23514'; END IF; RETURN NEW; END $$",
    reason: "Independent gpt-5.6-sol SQL review on 2026-09-12: the official-cache guard is tightened after the locked zero-legacy check to accept only the canonical resolver while preserving official revision, current pointer, events hash, and tournament equality. The replacement commits with the canonical checks and all other M9 guard changes; failure rolls the transaction back.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260910020000_v1_canonical_game_db_guards/migration.sql",
    statement: "CREATE OR REPLACE FUNCTION v1_guard_staff_fixture_scope() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE assignment_tournament TEXT; scope_tournament TEXT; BEGIN IF NEW.fixture_id IS NOT NULL OR NEW.team_match_id IS NULL THEN RAISE EXCEPTION 'staff scope requires a canonical TeamMatch' USING ERRCODE = '23514'; END IF; SELECT tournament_id INTO assignment_tournament FROM \"v1_tournament_staff_assignments\" WHERE id = NEW.assignment_id; SELECT tournament_id INTO scope_tournament FROM \"v1_team_matches\" WHERE id = NEW.team_match_id AND tournament_id = NEW.tournament_id AND deleted_at IS NULL; IF assignment_tournament IS NULL OR scope_tournament IS NULL OR NEW.tournament_id IS DISTINCT FROM assignment_tournament OR scope_tournament IS DISTINCT FROM assignment_tournament THEN RAISE EXCEPTION 'staff scope must stay within tournament' USING ERRCODE = '23514'; END IF; RETURN NEW; END $$",
    reason: "Independent gpt-5.6-sol SQL review on 2026-09-12: the staff-scope guard becomes canonical-only only after M9 proves fixture_id is zero across the table while holding a conflicting table lock. It continues to verify assignment, TeamMatch, deletion state, and tournament ownership. Old application writers remain stopped and are not restored after the seal.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260910020000_v1_canonical_game_db_guards/migration.sql",
    statement: "CREATE OR REPLACE FUNCTION v1_block_used_config_mutation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF EXISTS (SELECT 1 FROM \"v1_games\" WHERE competition_config_version_id = OLD.id) OR EXISTS (SELECT 1 FROM \"v1_tournaments\" WHERE competition_config_version_id = OLD.id) OR EXISTS (SELECT 1 FROM \"v1_team_matches\" WHERE competition_config_version_id = OLD.id) THEN RAISE EXCEPTION 'COMPETITION_CONFIG_VERSION_IN_USE' USING ERRCODE = '55000'; END IF; IF TG_OP = 'DELETE' THEN RETURN OLD; END IF; RETURN NEW; END $$",
    reason: "Independent gpt-5.6-sol SQL review on 2026-09-12: the config mutation guard is strengthened to consider references from games, tournaments, and TeamMatches. It grants no new mutation path and only blocks additional unsafe updates/deletes. The replacement is transactional with the canonical seal and runs while application writers are quiesced.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260910020000_v1_canonical_game_db_guards/migration.sql",
    statement: "CREATE OR REPLACE FUNCTION v1_reject_operation_audit_mutation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'v1_operation_audits_append_only: mutation is forbidden' USING ERRCODE = '55000'; END $$",
    reason: "Independent gpt-5.6-sol SQL review on 2026-09-12: this removes M7's temporary same-ID audit-binding allowance after the locked cutover precondition proves fixture_id is zero. UPDATE and DELETE become unconditionally forbidden again, preserving immutable history before the candidate runtime starts. The function replacement is transactional with the rest of M9.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260910160000_v1_outbox_cutover_claim_gate/migration.sql",
    statement: "CREATE TRIGGER v1_guard_outbox_cutover_claim BEFORE UPDATE OF status ON v1_outbox_events FOR EACH ROW EXECUTE FUNCTION v1_guard_outbox_cutover_claim()",
    reason: "Independent gpt-5.6-sol SQL review on 2026-09-12: the trigger takes the shared counterpart of the cutover advisory lock whenever an outbox row first enters PROCESSING and suppresses the claim if the cutover holds the exclusive lock. The normal API and game worker are already stopped before M10; the trigger protects against an unexpected direct claimant and is installed before the archived cutover begins. Function plus trigger commit atomically, and the committed-error rehearsal preserved the seal/resume state.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260904120000_v1_tournament_player_jersey_number/migration.sql",
    statement: "CREATE UNIQUE INDEX IF NOT EXISTS \"v1_tournament_players_registration_jersey_key\" ON \"v1_tournament_players\" (\"registration_id\", \"jersey_number\") WHERE \"removed_at\" IS NULL AND \"jersey_number\" IS NOT NULL",
    reason:
      "Task 167 expand step: add the tournament-roster jersey number. The gate rejects CREATE UNIQUE INDEX as a category because a unique index can fail on existing data and can block writes while it builds -- neither applies here, and the reasons are checkable rather than asserted. (a) It cannot fail on existing data: the column is introduced by the ADD COLUMN statement immediately above in the same file, so every pre-existing row has jersey_number = NULL, and the index is partial on \"jersey_number\" IS NOT NULL -- it indexes zero rows at creation time. (b) It cannot break an old instance mid-rollout: instances running the previous release do not know the column exists, so no write from them can populate it, let alone collide. New instances are the only writers, and they go through the service guard that raises 409 ROSTER_DUPLICATE_JERSEY_NUMBER before insert. (c) Build cost is nil for the same reason as (a) -- zero rows to scan -- so CONCURRENTLY is not used; it cannot run inside the transaction Prisma wraps a migration in, and using it would trade a no-op lock for a non-atomic migration. The scope is deliberate: (registration_id, jersey_number) is per TEAM ENTRY, not per tournament -- two teams in the same tournament both wearing 7 is normal, and a tournament-wide constraint would forbid it. The \"removed_at\" IS NULL predicate keeps a removed player from holding a number hostage for the rest of the tournament. Reviewed 2026-09-04.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260903180000_v1_drop_league_tables/migration.sql",
    statement: "DO $$ DECLARE orphan_fixtures integer; orphan_promotions integer; league_count integer; matched_count integer; BEGIN IF to_regclass('public.v1_leagues') IS NULL THEN RAISE NOTICE 'task164-be5-drop: \ub9ac\uadf8 \ud14c\uc774\ube14\uc774 \uc774\ubbf8 \uc5c6\ub2e4 \u2014 \uac74\ub108\ub6f4\ub2e4'; RETURN; END IF; SELECT count(*) INTO orphan_fixtures FROM v1_team_matches m WHERE m.league_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM v1_tournaments t WHERE t.id = m.league_id); SELECT count(*) INTO orphan_promotions FROM v1_league_promotions p WHERE NOT EXISTS (SELECT 1 FROM v1_tournaments t WHERE t.id = p.from_league_id); SELECT count(*) INTO league_count FROM v1_leagues; SELECT count(*) INTO matched_count FROM v1_leagues l JOIN v1_tournaments t ON t.id = l.id AND t.kind = 'regular_league'; RAISE NOTICE 'task164-be5-drop: leagues=% matched=% orphan_fixtures=% orphan_promotions=%', league_count, matched_count, orphan_fixtures, orphan_promotions; IF orphan_fixtures > 0 OR orphan_promotions > 0 THEN RAISE EXCEPTION 'TASK164_BE5_ORPHAN: \ud1b5\ud569 \ucd95\uc5d0 \ub300\uc751 \ud589\uc774 \uc5c6\ub294 \ucc38\uc870\uac00 \uc788\ub2e4 (\ub300\uc9c4 % \u00b7 \uc2b9\uac15 %) \u2014 \uc7ac\ud0c0\uae43\ud558\uba74 \uadf8 \ud589\ub4e4\uc774 \ub04a\uae34\ub2e4. \uac70\uc6b8 \ubc31\ud544\uc744 \uba3c\uc800 \ud655\uc778\ud558\ub77c.', orphan_fixtures, orphan_promotions; END IF; IF matched_count <> league_count THEN RAISE EXCEPTION 'TASK164_BE5_MIRROR_MISSING: 리그 % 건 중 통합 축 대응 행이 있는 것이 % 건뿐이다 — 나머지는 DROP 하면 사라진다. 거울 백필을 먼저 돌려라.', league_count, matched_count; END IF; END $$",
    reason:
      "Contract half of Task 164 BE-5: leagues moved onto the unified competition axis (V1Tournament kind='regular_league' + V1TournamentRegistration). The rewiring release moved every READ; earlier commits in this release moved the dual-write writes and the alpha QA seed. No code touches v1_leagues / v1_league_teams any more (surface gate: v1League writes 0 against baseline 0, and that gate is bidirectional). Mirror rows carry the SAME id as their league, so the FK retarget needs no data backfill -- and the migration proves that for the database it is running against instead of assuming it. Alpha measurement 2026-09-03 (read-only): leagues 89 / same-id mirrors 89 / orphan fixtures 0 / orphan promotions 0 / league_teams 215 / confirmed registrations 211 -- the 4-row gap is handled by the backfill step below. Every statement is guarded so a hand re-run is a no-op (measured: run 1 inserts 4 and drops, run 2 exits 0 changing nothing). The self-check, which is read-only and aborts the whole transaction on either of two failures. (a) Orphans: fixtures and promotions whose league id has no row in v1_tournaments -- retargeting the FK would sever them. (b) Mirror-missing: leagues with no same-id row on the unified axis. This second one is NOT covered by (a): the orphan counts only see leagues that some fixture or promotion points at, so a league with no fixtures passes (a) while having no mirror at all -- and DROPping the table would erase that league outright, since nothing else holds it. Measured locally 2026-09-04 on a migrated copy of the alpha shape: with one mirror-less, fixture-less league present the migration exits non-zero with TASK164_BE5_MIRROR_MISSING and leaves v1_leagues and both FKs untouched; with it removed the same file runs to completion (2 DROP TABLE + 1 DROP TYPE). Without the self-check a violated assumption surfaces as an opaque FK violation halfway through, or as silent data loss. Reviewed 2026-09-04.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260903180000_v1_drop_league_tables/migration.sql",
    statement: "DO $$ DECLARE inserted_count bigint; still_missing bigint; BEGIN IF to_regclass('public.v1_leagues') IS NULL THEN RAISE NOTICE 'task164-be5-drop: \ub9ac\uadf8 \ud14c\uc774\ube14\uc774 \uc774\ubbf8 \uc5c6\ub2e4 \u2014 \uac74\ub108\ub6f4\ub2e4'; RETURN; END IF; INSERT INTO v1_tournament_registrations (id, tournament_id, team_id, applied_by_user_id, status, entry_source, confirmed_at, created_at, updated_at) SELECT gen_random_uuid(), lt.league_id, lt.team_id, tm.owner_user_id, 'confirmed'::\"V1TournamentRegistrationStatus\", 'seeded'::\"V1CompetitionEntrySource\", lt.created_at, lt.created_at, CURRENT_TIMESTAMP FROM v1_league_teams lt JOIN v1_teams tm ON tm.id = lt.team_id WHERE NOT EXISTS ( SELECT 1 FROM v1_tournament_registrations r WHERE r.tournament_id = lt.league_id AND r.team_id = lt.team_id ); GET DIAGNOSTICS inserted_count = ROW_COUNT; RAISE NOTICE 'task164-be5-drop: \ub4f1\ub85d \uc5c6\ub294 \ub85c\uc2a4\ud130 % \ud589\uc744 confirmed \ub4f1\ub85d\uc73c\ub85c \ud761\uc218\ud588\ub2e4', inserted_count; SELECT count(*) INTO still_missing FROM v1_league_teams lt WHERE NOT EXISTS ( SELECT 1 FROM v1_tournament_registrations r WHERE r.tournament_id = lt.league_id AND r.team_id = lt.team_id AND r.status = 'confirmed' ); IF still_missing > 0 THEN RAISE EXCEPTION 'TASK164_BE5_ROSTER_UNMIGRATED: confirmed \ub4f1\ub85d\uc774 \uc5c6\ub294 \ub85c\uc2a4\ud130\uac00 \uc544\uc9c1 % \ud589 \uc788\ub2e4 \u2014 \uadf8\ub300\ub85c DROP \ud558\uba74 \uadf8 \ud300\ub4e4\uc758 \ucc38\uac00 \uc0ac\uc2e4\uc774 \uc0ac\ub77c\uc9c4\ub2e4.', still_missing; END IF; END $$",
    reason:
      "Contract half of Task 164 BE-5: leagues moved onto the unified competition axis (V1Tournament kind='regular_league' + V1TournamentRegistration). The rewiring release moved every READ; earlier commits in this release moved the dual-write writes and the alpha QA seed. No code touches v1_leagues / v1_league_teams any more (surface gate: v1League writes 0 against baseline 0, and that gate is bidirectional). Mirror rows carry the SAME id as their league, so the FK retarget needs no data backfill -- and the migration proves that for the database it is running against instead of assuming it. Alpha measurement 2026-09-03 (read-only): leagues 89 / same-id mirrors 89 / orphan fixtures 0 / orphan promotions 0 / league_teams 215 / confirmed registrations 211 -- the 4-row gap is handled by the backfill step below. Every statement is guarded so a hand re-run is a no-op (measured: run 1 inserts 4 and drops, run 2 exits 0 changing nothing). The roster backfill. Alpha has 4 v1_league_teams rows with no matching registration: one league created 2026-09-02 12:18 got its teams through the old create path (`teams: { createMany }`), which wrote the roster but no registration -- all five roster paths only started writing registrations on 2026-09-03 04:33, and the 08-31 backfill ran before that league existed. Dropping those rows as-is would erase four teams' participation. This INSERT absorbs them in the SAME shape the 08-31 backfill used (applied_by = team owner, entry_source='seeded', status='confirmed', created_at/confirmed_at from the roster row so the two axes' timestamps do not diverge -- fixture generation order depends on it), with no eligibility gate (they were already on the roster; filtering now would erase participation). It then re-counts and RAISE EXCEPTIONs if any roster row is still without a confirmed registration -- that happens when a CANCELLED registration already occupies the (tournament, team) unique key, which a human must decide about. The gate rejects INSERT..SELECT as a category because it cannot prove additivity; this one only adds rows for pairs that have none. Reviewed 2026-09-03.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260903180000_v1_drop_league_tables/migration.sql",
    statement: "DO $$ BEGIN IF (SELECT confrelid::regclass::text FROM pg_constraint WHERE conname = 'v1_team_matches_league_fk') IS DISTINCT FROM 'v1_tournaments' THEN EXECUTE 'ALTER TABLE \"v1_team_matches\" DROP CONSTRAINT IF EXISTS \"v1_team_matches_league_fk\"'; EXECUTE 'ALTER TABLE \"v1_team_matches\" ADD CONSTRAINT \"v1_team_matches_league_fk\" FOREIGN KEY (\"league_id\") REFERENCES \"v1_tournaments\"(\"id\") ON DELETE SET NULL ON UPDATE CASCADE'; END IF; IF (SELECT confrelid::regclass::text FROM pg_constraint WHERE conname = 'v1_league_promotions_league_fk') IS DISTINCT FROM 'v1_tournaments' THEN EXECUTE 'ALTER TABLE \"v1_league_promotions\" DROP CONSTRAINT IF EXISTS \"v1_league_promotions_league_fk\"'; EXECUTE 'ALTER TABLE \"v1_league_promotions\" ADD CONSTRAINT \"v1_league_promotions_league_fk\" FOREIGN KEY (\"from_league_id\") REFERENCES \"v1_tournaments\"(\"id\") ON DELETE CASCADE ON UPDATE CASCADE'; END IF; END $$",
    reason:
      "Contract half of Task 164 BE-5: leagues moved onto the unified competition axis (V1Tournament kind='regular_league' + V1TournamentRegistration). The rewiring release moved every READ; earlier commits in this release moved the dual-write writes and the alpha QA seed. No code touches v1_leagues / v1_league_teams any more (surface gate: v1League writes 0 against baseline 0, and that gate is bidirectional). Mirror rows carry the SAME id as their league, so the FK retarget needs no data backfill -- and the migration proves that for the database it is running against instead of assuming it. Alpha measurement 2026-09-03 (read-only): leagues 89 / same-id mirrors 89 / orphan fixtures 0 / orphan promotions 0 / league_teams 215 / confirmed registrations 211 -- the 4-row gap is handled by the backfill step below. Every statement is guarded so a hand re-run is a no-op (measured: run 1 inserts 4 and drops, run 2 exits 0 changing nothing). FK retarget for both league-referencing tables, guarded on the constraint not already pointing at v1_tournaments. Column values are untouched (same ids). ON DELETE semantics are preserved exactly: SET NULL for fixtures (a league disappearing must not take its fixtures with it) and CASCADE for promotions (a promotion record is meaningless without its league). Both run inside one transaction, so the instant where a constraint is dropped is not observable. Reviewed 2026-09-03.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260903180000_v1_drop_league_tables/migration.sql",
    statement: "DROP TABLE IF EXISTS \"v1_league_teams\"",
    reason:
      "Contract half of Task 164 BE-5: leagues moved onto the unified competition axis (V1Tournament kind='regular_league' + V1TournamentRegistration). The rewiring release moved every READ; earlier commits in this release moved the dual-write writes and the alpha QA seed. No code touches v1_leagues / v1_league_teams any more (surface gate: v1League writes 0 against baseline 0, and that gate is bidirectional). Mirror rows carry the SAME id as their league, so the FK retarget needs no data backfill -- and the migration proves that for the database it is running against instead of assuming it. Alpha measurement 2026-09-03 (read-only): leagues 89 / same-id mirrors 89 / orphan fixtures 0 / orphan promotions 0 / league_teams 215 / confirmed registrations 211 -- the 4-row gap is handled by the backfill step below. Every statement is guarded so a hand re-run is a no-op (measured: run 1 inserts 4 and drops, run 2 exits 0 changing nothing). Drops v1_league_teams. Its contents live in V1TournamentRegistration rows with status='confirmed' -- established by the 08-31 backfill, maintained by every write path since, and completed for the remaining 4 rows by the backfill step above (which fails the migration if any row is still unmigrated). Reviewed 2026-09-03.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260903180000_v1_drop_league_tables/migration.sql",
    statement: "DROP TABLE IF EXISTS \"v1_leagues\"",
    reason:
      "Contract half of Task 164 BE-5: leagues moved onto the unified competition axis (V1Tournament kind='regular_league' + V1TournamentRegistration). The rewiring release moved every READ; earlier commits in this release moved the dual-write writes and the alpha QA seed. No code touches v1_leagues / v1_league_teams any more (surface gate: v1League writes 0 against baseline 0, and that gate is bidirectional). Mirror rows carry the SAME id as their league, so the FK retarget needs no data backfill -- and the migration proves that for the database it is running against instead of assuming it. Alpha measurement 2026-09-03 (read-only): leagues 89 / same-id mirrors 89 / orphan fixtures 0 / orphan promotions 0 / league_teams 215 / confirmed registrations 211 -- the 4-row gap is handled by the backfill step below. Every statement is guarded so a hand re-run is a no-op (measured: run 1 inserts 4 and drops, run 2 exits 0 changing nothing). Drops v1_leagues. Every league row has a same-id mirror in v1_tournaments (the self-check proves it at deploy time), and both FKs that pointed here were retargeted earlier in this migration. Reviewed 2026-09-03.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260903180000_v1_drop_league_tables/migration.sql",
    statement: "DROP TYPE IF EXISTS \"V1LeagueState\"",
    reason:
      "Contract half of Task 164 BE-5: leagues moved onto the unified competition axis (V1Tournament kind='regular_league' + V1TournamentRegistration). The rewiring release moved every READ; earlier commits in this release moved the dual-write writes and the alpha QA seed. No code touches v1_leagues / v1_league_teams any more (surface gate: v1League writes 0 against baseline 0, and that gate is bidirectional). Mirror rows carry the SAME id as their league, so the FK retarget needs no data backfill -- and the migration proves that for the database it is running against instead of assuming it. Alpha measurement 2026-09-03 (read-only): leagues 89 / same-id mirrors 89 / orphan fixtures 0 / orphan promotions 0 / league_teams 215 / confirmed registrations 211 -- the 4-row gap is handled by the backfill step below. Every statement is guarded so a hand re-run is a no-op (measured: run 1 inserts 4 and drops, run 2 exits 0 changing nothing). Drops the V1LeagueState enum, which existed only for the column on the table dropped one statement earlier. The response vocabulary draft/active/completed survives as a hand-written union in league-state.ts; storage is V1TournamentStatus and LEAGUE_STATE_BY_STATUS maps between them. Reviewed 2026-09-03.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260903150000_v1_result_revision_drop_review_states/migration.sql",
    statement: "CREATE OR REPLACE FUNCTION v1_block_terminal_revision_mutation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF TG_OP = 'DELETE' THEN IF OLD.state IN ('CHANGE_REQUESTED','OFFICIAL','VOID') THEN RAISE EXCEPTION 'terminal result revisions are immutable' USING ERRCODE = '55000'; END IF; RETURN OLD; END IF; IF OLD.state IN ('CHANGE_REQUESTED','OFFICIAL','VOID') AND NEW IS DISTINCT FROM OLD THEN RAISE EXCEPTION 'terminal result revisions are immutable' USING ERRCODE = '55000'; END IF; IF OLD.state <> 'DRAFT' AND (NEW.game_id IS DISTINCT FROM OLD.game_id OR NEW.revision IS DISTINCT FROM OLD.revision OR NEW.score IS DISTINCT FROM OLD.score OR NEW.events_hash IS DISTINCT FROM OLD.events_hash OR NEW.missing_scorer IS DISTINCT FROM OLD.missing_scorer OR NEW.mvp_participant_id IS DISTINCT FROM OLD.mvp_participant_id OR NEW.reason IS DISTINCT FROM OLD.reason OR NEW.created_by_actor_type IS DISTINCT FROM OLD.created_by_actor_type OR NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id OR NEW.created_by_system_actor IS DISTINCT FROM OLD.created_by_system_actor OR NEW.supersedes_id IS DISTINCT FROM OLD.supersedes_id OR NEW.created_at IS DISTINCT FROM OLD.created_at) THEN RAISE EXCEPTION 'submitted result content is frozen' USING ERRCODE = '55000'; END IF; RETURN NEW; END $$",
    reason:
      "Contract half of Task 166's removal of the REJECTED / SUPPLEMENT_REQUESTED result-revision states. Rewrites the immutability trigger function with the new 3-value terminal list. The DISABLE/ENABLE pair earlier in this migration only stops the trigger from FIRING; the function body still names the removed values as string literals, so leaving it alone would make the next UPDATE on this table raise 'invalid input value for enum'. CREATE OR REPLACE keeps the same trigger wiring, and the new list is exactly the old one minus the two removed values -- nothing that was mutable becomes immutable or vice versa. Alpha measurement 2026-09-03: 1 SUPPLEMENT_REQUESTED row (revivable=false, so it moves to CHANGE_REQUESTED), 0 REJECTED. Reviewed 2026-09-04.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260903150000_v1_result_revision_drop_review_states/migration.sql",
    statement: "CREATE TEMP TABLE task166_contract_targets AS SELECT r.id, r.state::text AS old_state, ( g.current_official_revision_id IS NULL AND NOT EXISTS (SELECT 1 FROM v1_game_result_revisions s WHERE s.supersedes_id = r.id) AND r.revision = (SELECT MAX(x.revision) FROM v1_game_result_revisions x WHERE x.game_id = r.game_id) ) AS revivable FROM v1_game_result_revisions r JOIN v1_games g ON g.id = r.game_id WHERE r.state::text IN ('REJECTED', 'SUPPLEMENT_REQUESTED')",
    reason:
      "This is the contract half of Task 166's two-release removal of the REJECTED and SUPPLEMENT_REQUESTED result-revision states. The expand half (no code can produce either state any more) is already deployed on dev/alpha; this release moves the rows that are still stored in those states and then narrows the enum. Because it narrows an enum, the release order matters: deploy-alpha.sh runs prisma migrate deploy BEFORE it recreates containers, so an OLD container that still wrote 'REJECTED' would fail for that span. Verified on dev before writing this: Prisma code writing either value: 0; the only remaining readers were doc comments, removed in this same release. The migration is re-runnable by hand -- statements compare state::text and the type swap is guarded on the enum label still existing, so a second run reports 0 rows and changes nothing (measured locally on a seeded database: run 1 moved 4 rows, run 2 moved 0 and left every row unchanged). Creates a SESSION-LOCAL temporary table holding the rows this migration will move and, for each, which of the two destinations it belongs to. The gate rejects CREATE TEMP TABLE AS SELECT because it cannot prove additivity, but a TEMP table exists only inside this migration's own session and is dropped a few statements later -- no running instance can see it and no persistent schema changes. Reviewed 2026-09-03.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260903150000_v1_result_revision_drop_review_states/migration.sql",
    statement: "DO $$ DECLARE rejected_count integer; supplement_count integer; revivable_count integer; frozen_count integer; BEGIN SELECT count(*) FILTER (WHERE old_state = 'REJECTED'), count(*) FILTER (WHERE old_state = 'SUPPLEMENT_REQUESTED'), count(*) FILTER (WHERE revivable), count(*) FILTER (WHERE NOT revivable) INTO rejected_count, supplement_count, revivable_count, frozen_count FROM task166_contract_targets; RAISE NOTICE 'task166-contract: REJECTED=% SUPPLEMENT_REQUESTED=% | -> SUBMITTED=% -> CHANGE_REQUESTED=%', rejected_count, supplement_count, revivable_count, frozen_count; END $$",
    reason:
      "This is the contract half of Task 166's two-release removal of the REJECTED and SUPPLEMENT_REQUESTED result-revision states. The expand half (no code can produce either state any more) is already deployed on dev/alpha; this release moves the rows that are still stored in those states and then narrows the enum. Because it narrows an enum, the release order matters: deploy-alpha.sh runs prisma migrate deploy BEFORE it recreates containers, so an OLD container that still wrote 'REJECTED' would fail for that span. Verified on dev before writing this: Prisma code writing either value: 0; the only remaining readers were doc comments, removed in this same release. The migration is re-runnable by hand -- statements compare state::text and the type swap is guarded on the enum label still existing, so a second run reports 0 rows and changes nothing (measured locally on a seeded database: run 1 moved 4 rows, run 2 moved 0 and left every row unchanged). Read-only accounting: counts the rows about to move, split by destination, and RAISE NOTICEs them into the migration log. Nothing is written. This exists because the original REJECTED / SUPPLEMENT_REQUESTED distinction cannot be recovered after the UPDATE, so the counts have to be captured before it. Reviewed 2026-09-03.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260903150000_v1_result_revision_drop_review_states/migration.sql",
    statement: "ALTER TABLE v1_game_result_revisions DISABLE TRIGGER v1_block_terminal_revision_mutation",
    reason:
      "This is the contract half of Task 166's two-release removal of the REJECTED and SUPPLEMENT_REQUESTED result-revision states. The expand half (no code can produce either state any more) is already deployed on dev/alpha; this release moves the rows that are still stored in those states and then narrows the enum. Because it narrows an enum, the release order matters: deploy-alpha.sh runs prisma migrate deploy BEFORE it recreates containers, so an OLD container that still wrote 'REJECTED' would fail for that span. Verified on dev before writing this: Prisma code writing either value: 0; the only remaining readers were doc comments, removed in this same release. The migration is re-runnable by hand -- statements compare state::text and the type swap is guarded on the enum label still existing, so a second run reports 0 rows and changes nothing (measured locally on a seeded database: run 1 moved 4 rows, run 2 moved 0 and left every row unchanged). Disables the v1_block_terminal_revision_mutation trigger for the length of this migration. That trigger enforces 'terminal revisions are immutable' and lists REJECTED / SUPPLEMENT_REQUESTED among the terminal states, so it would block this migration's own UPDATE. It is re-enabled three statements later, in this same transaction -- no window exists where a concurrent writer could bypass it. Reviewed 2026-09-03.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260903150000_v1_result_revision_drop_review_states/migration.sql",
    statement: "UPDATE v1_game_result_revisions r SET state = CASE WHEN t.revivable THEN 'SUBMITTED'::\"V1GameResultRevisionState\" ELSE 'CHANGE_REQUESTED'::\"V1GameResultRevisionState\" END FROM task166_contract_targets t WHERE t.id = r.id",
    reason:
      "This is the contract half of Task 166's two-release removal of the REJECTED and SUPPLEMENT_REQUESTED result-revision states. The expand half (no code can produce either state any more) is already deployed on dev/alpha; this release moves the rows that are still stored in those states and then narrows the enum. Because it narrows an enum, the release order matters: deploy-alpha.sh runs prisma migrate deploy BEFORE it recreates containers, so an OLD container that still wrote 'REJECTED' would fail for that span. Verified on dev before writing this: Prisma code writing either value: 0; the only remaining readers were doc comments, removed in this same release. The migration is re-runnable by hand -- statements compare state::text and the type swap is guarded on the enum label still existing, so a second run reports 0 rows and changes nothing (measured locally on a seeded database: run 1 moved 4 rows, run 2 moved 0 and left every row unchanged). The data move itself. It sends each stored row to one of TWO destinations, because sending them all one way breaks in two different directions: everything to CHANGE_REQUESTED strands the fixture (CHANGE_REQUESTED is terminal and every tournament-lane rewrite path is closed to it), while everything to SUBMITTED lets an un-superseded old row be officialized over a game that already has an official result. So a row becomes SUBMITTED only when all three hold -- the game has no current official revision, no newer revision supersedes it, and it is that game's latest revision -- and CHANGE_REQUESTED otherwise. The gate rejects UPDATE as a category because it cannot prove additivity; this one is measured instead (see the two-run evidence above). Reviewed 2026-09-03.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260903150000_v1_result_revision_drop_review_states/migration.sql",
    statement: "ALTER TABLE v1_game_result_revisions ENABLE TRIGGER v1_block_terminal_revision_mutation",
    reason:
      "This is the contract half of Task 166's two-release removal of the REJECTED and SUPPLEMENT_REQUESTED result-revision states. The expand half (no code can produce either state any more) is already deployed on dev/alpha; this release moves the rows that are still stored in those states and then narrows the enum. Because it narrows an enum, the release order matters: deploy-alpha.sh runs prisma migrate deploy BEFORE it recreates containers, so an OLD container that still wrote 'REJECTED' would fail for that span. Verified on dev before writing this: Prisma code writing either value: 0; the only remaining readers were doc comments, removed in this same release. The migration is re-runnable by hand -- statements compare state::text and the type swap is guarded on the enum label still existing, so a second run reports 0 rows and changes nothing (measured locally on a seeded database: run 1 moved 4 rows, run 2 moved 0 and left every row unchanged). Re-enables the immutability trigger disabled three statements earlier. This RESTORES a protection rather than relaxing one. Reviewed 2026-09-03.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260903150000_v1_result_revision_drop_review_states/migration.sql",
    statement: "DROP TABLE task166_contract_targets",
    reason:
      "This is the contract half of Task 166's two-release removal of the REJECTED and SUPPLEMENT_REQUESTED result-revision states. The expand half (no code can produce either state any more) is already deployed on dev/alpha; this release moves the rows that are still stored in those states and then narrows the enum. Because it narrows an enum, the release order matters: deploy-alpha.sh runs prisma migrate deploy BEFORE it recreates containers, so an OLD container that still wrote 'REJECTED' would fail for that span. Verified on dev before writing this: Prisma code writing either value: 0; the only remaining readers were doc comments, removed in this same release. The migration is re-runnable by hand -- statements compare state::text and the type swap is guarded on the enum label still existing, so a second run reports 0 rows and changes nothing (measured locally on a seeded database: run 1 moved 4 rows, run 2 moved 0 and left every row unchanged). Drops the session-local temporary table created at the top of this migration. It never existed outside this session, so nothing can be reading it. Reviewed 2026-09-03.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260903150000_v1_result_revision_drop_review_states/migration.sql",
    statement: "DO $$ BEGIN IF NOT EXISTS ( SELECT 1 FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid WHERE t.typname = 'V1GameResultRevisionState' AND e.enumlabel = 'REJECTED' ) THEN RAISE NOTICE 'task166-contract: enum \uc774 \uc774\ubbf8 5\uac12\uc774\ub77c \ud0c0\uc785 \uad50\uccb4\ub97c \uac74\ub108\ub6f4\ub2e4'; RETURN; END IF; EXECUTE 'ALTER TYPE \"V1GameResultRevisionState\" RENAME TO \"V1GameResultRevisionState_old\"'; EXECUTE 'CREATE TYPE \"V1GameResultRevisionState\" AS ENUM (''DRAFT'', ''SUBMITTED'', ''CHANGE_REQUESTED'', ''OFFICIAL'', ''VOID'')'; EXECUTE 'ALTER TABLE v1_game_result_revisions ALTER COLUMN state DROP DEFAULT'; EXECUTE 'ALTER TABLE v1_game_result_revisions ALTER COLUMN state TYPE \"V1GameResultRevisionState\" USING state::text::\"V1GameResultRevisionState\"'; EXECUTE 'ALTER TABLE v1_game_result_revisions ALTER COLUMN state SET DEFAULT ''DRAFT''::\"V1GameResultRevisionState\"'; EXECUTE 'DROP TYPE \"V1GameResultRevisionState_old\"'; END $$",
    reason:
      "This is the contract half of Task 166's two-release removal of the REJECTED and SUPPLEMENT_REQUESTED result-revision states. The expand half (no code can produce either state any more) is already deployed on dev/alpha; this release moves the rows that are still stored in those states and then narrows the enum. Because it narrows an enum, the release order matters: deploy-alpha.sh runs prisma migrate deploy BEFORE it recreates containers, so an OLD container that still wrote 'REJECTED' would fail for that span. Verified on dev before writing this: Prisma code writing either value: 0; the only remaining readers were doc comments, removed in this same release. The migration is re-runnable by hand -- statements compare state::text and the type swap is guarded on the enum label still existing, so a second run reports 0 rows and changes nothing (measured locally on a seeded database: run 1 moved 4 rows, run 2 moved 0 and left every row unchanged). The enum narrowing, wrapped in a guard so a hand re-run skips it: renames the old type, creates the 5-value type, drops the column default (Postgres refuses the cast while a default is attached), casts the column, re-attaches the default, drops the old type. This is the statement the release-order note above is about -- it must land only after every old instance is down. Reviewed 2026-09-03.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260903150000_v1_result_revision_drop_review_states/migration.sql",
    statement: "CREATE OR REPLACE FUNCTION v1_block_terminal_revision_mutation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF TG_OP = 'DELETE' THEN IF OLD.state IN ('CHANGE_REQUESTED','OFFICIAL','VOID') THEN RAISE EXCEPTION 'terminal result revisions are immutable' USING ERRCODE = '55000'; END IF; RETURN OLD; END IF; IF OLD.state IN ('CHANGE_REQUESTED','OFFICIAL','VOID') AND NEW IS DISTINCT FROM OLD THEN RAISE EXCEPTION 'terminal result revisions are immutable' USING ERRCODE = '55000'; END IF; IF OLD.state <> 'DRAFT' AND (NEW.game_id IS DISTINCT FROM OLD.game_id OR NEW.revision IS DISTINCT FROM OLD.revision OR NEW.score IS DISTINCT FROM OLD.score OR NEW.events_hash IS DISTINCT FROM OLD.events_hash OR NEW.missing_scorer IS DISTINCT FROM OLD.missing_scorer OR NEW.mvp_participant_id IS DISTINCT FROM OLD.mvp_participant_id OR NEW.reason IS DISTINCT FROM OLD.reason OR NEW.created_by_actor_type IS DISTINCT FROM OLD.created_by_actor_type OR NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id OR NEW.created_by_system_actor IS DISTINCT FROM OLD.created_by_system_actor OR NEW.supersedes_id IS DISTINCT FROM OLD.supersedes_id OR NEW.created_at IS DISTINCT FROM OLD.created_at) THEN RAISE EXCEPTION 'submitted result content is frozen' USING ERRCODE = '55000'; END IF; RETURN NEW; END $$",
    reason:
      "This is the contract half of Task 166's two-release removal of the REJECTED and SUPPLEMENT_REQUESTED result-revision states. The expand half (no code can produce either state any more) is already deployed on dev/alpha; this release moves the rows that are still stored in those states and then narrows the enum. Because it narrows an enum, the release order matters: deploy-alpha.sh runs prisma migrate deploy BEFORE it recreates containers, so an OLD container that still wrote 'REJECTED' would fail for that span. Verified on dev before writing this: Prisma code writing either value: 0; the only remaining readers were doc comments, removed in this same release. The migration is re-runnable by hand -- statements compare state::text and the type swap is guarded on the enum label still existing, so a second run reports 0 rows and changes nothing (measured locally on a seeded database: run 1 moved 4 rows, run 2 moved 0 and left every row unchanged). Rewrites the immutability trigger function with the new 3-value terminal list. The DISABLE/ENABLE pair only stops the trigger from FIRING; the function body still names REJECTED and SUPPLEMENT_REQUESTED as string literals, so leaving it alone would make the next UPDATE on this table raise 'invalid input value for enum'. CREATE OR REPLACE keeps the same trigger wiring. Reviewed 2026-09-03.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260903170000_v1_drop_league_match_disputes/migration.sql",
    statement: "DO $$ DECLARE dispute_count bigint; BEGIN IF to_regclass('public.v1_league_match_disputes') IS NULL THEN RAISE NOTICE 'task166-dispute-drop: \ud14c\uc774\ube14\uc774 \uc774\ubbf8 \uc5c6\ub2e4 \u2014 \uac74\ub108\ub6f4\ub2e4'; RETURN; END IF; EXECUTE 'SELECT count(*) FROM v1_league_match_disputes' INTO dispute_count; RAISE NOTICE 'task166-dispute-drop: v1_league_match_disputes \ud589 \uc218 = %', dispute_count; END $$",
    reason:
      "This is the contract half of Task 166's removal of the league result-dispute path. The canonical flow doc settled on \"submit the result, an admin confirms it -- one step, no disputes\", and the expand half (PR #999) already removed the API routes, services, screens and notifications; it is deployed on dev/alpha. What remains is this table and its two enums, which NO code reads or writes: `git grep -i LeagueMatchDispute -- apps` returns only the schema definition, the old migration that created the table, and comments. That is why dropping here cannot trip a running instance even though prisma migrate deploy runs BEFORE containers are recreated -- the old containers do not touch it either. Every statement is `IF EXISTS`, so a hand re-run is a no-op (measured locally: run 1 reported 3 rows and dropped everything, run 2 reported \"already gone\" and changed nothing). Read-only accounting: counts the rows about to be destroyed and RAISE NOTICEs the number into the migration log, then returns early if the table is already gone. Nothing is written. This exists because the rows cannot be recovered after the DROP, so the count has to be captured before it -- the approval request and the after-the-fact reconciliation both hang on that number. Reviewed 2026-09-03.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260903170000_v1_drop_league_match_disputes/migration.sql",
    statement: "DROP TABLE IF EXISTS \"v1_league_match_disputes\"",
    reason:
      "This is the contract half of Task 166's removal of the league result-dispute path. The canonical flow doc settled on \"submit the result, an admin confirms it -- one step, no disputes\", and the expand half (PR #999) already removed the API routes, services, screens and notifications; it is deployed on dev/alpha. What remains is this table and its two enums, which NO code reads or writes: `git grep -i LeagueMatchDispute -- apps` returns only the schema definition, the old migration that created the table, and comments. That is why dropping here cannot trip a running instance even though prisma migrate deploy runs BEFORE containers are recreated -- the old containers do not touch it either. Every statement is `IF EXISTS`, so a hand re-run is a no-op (measured locally: run 1 reported 3 rows and dropped everything, run 2 reported \"already gone\" and changed nothing). Drops the table itself. The gate rejects DROP as a category because destroying data is never provably additive, which is right -- and here the justification is the grep above plus the captured row count. The table has no FK relations in either direction (its reference columns are deliberately plain strings, audit-ledger style), so dropping it leaves every other model untouched. Reviewed 2026-09-03.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260903170000_v1_drop_league_match_disputes/migration.sql",
    statement: "DROP TYPE IF EXISTS \"V1LeagueMatchDisputeStatus\"",
    reason:
      "This is the contract half of Task 166's removal of the league result-dispute path. The canonical flow doc settled on \"submit the result, an admin confirms it -- one step, no disputes\", and the expand half (PR #999) already removed the API routes, services, screens and notifications; it is deployed on dev/alpha. What remains is this table and its two enums, which NO code reads or writes: `git grep -i LeagueMatchDispute -- apps` returns only the schema definition, the old migration that created the table, and comments. That is why dropping here cannot trip a running instance even though prisma migrate deploy runs BEFORE containers are recreated -- the old containers do not touch it either. Every statement is `IF EXISTS`, so a hand re-run is a no-op (measured locally: run 1 reported 3 rows and dropped everything, run 2 reported \"already gone\" and changed nothing). Drops the `V1LeagueMatchDisputeStatus` enum type, which existed only for the column dropped one statement earlier. A type with no remaining column cannot be read by anything. Reviewed 2026-09-03.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260903170000_v1_drop_league_match_disputes/migration.sql",
    statement: "DROP TYPE IF EXISTS \"V1LeagueMatchDisputeResolution\"",
    reason:
      "This is the contract half of Task 166's removal of the league result-dispute path. The canonical flow doc settled on \"submit the result, an admin confirms it -- one step, no disputes\", and the expand half (PR #999) already removed the API routes, services, screens and notifications; it is deployed on dev/alpha. What remains is this table and its two enums, which NO code reads or writes: `git grep -i LeagueMatchDispute -- apps` returns only the schema definition, the old migration that created the table, and comments. That is why dropping here cannot trip a running instance even though prisma migrate deploy runs BEFORE containers are recreated -- the old containers do not touch it either. Every statement is `IF EXISTS`, so a hand re-run is a no-op (measured locally: run 1 reported 3 rows and dropped everything, run 2 reported \"already gone\" and changed nothing). Drops the `V1LeagueMatchDisputeResolution` enum type -- same reasoning as the status enum above: its only column went with the table. Reviewed 2026-09-03.",
  },
  // --- team contact rooms: archive ended (2026-09-03) ------------------------
  {
    file: "apps/v1_api/prisma/migrations/20260903000000_v1_team_contact_rooms_archive_ended/migration.sql",
    statement:
      "UPDATE \"v1_chat_rooms\" AS room SET \"status\" = 'archived' FROM \"v1_team_contacts\" AS contact WHERE contact.\"id\" = room.\"team_contact_id\" AND room.\"status\" = 'active' AND contact.\"status\" IN ('declined', 'withdrawn', 'expired')",
    reason:
      "Follow-up to PR #977 (team contact -> chat absorption). One-shot data cleanup: marks v1_chat_rooms.status='archived' for rooms whose team contact already ended (declined/withdrawn/expired). Idempotent (WHERE room.status='active'). Rolling-deploy safe both ways: the old app still serves archived rooms via GET /chat/rooms/:id and /messages (only the default list hides them; sendMessage on a non-active room already returned 409 before this change), and the new app performs the same transition itself on decline/withdraw/expiry, so a rollback leaves nothing inconsistent. No schema change. Reviewed 2026-09-03.",
  },
  // --- team contact rooms backfill (PR #977, 2026-09-02) ---------------------
  {
    file: "apps/v1_api/prisma/migrations/20260902000000_v1_team_contact_rooms_backfill/migration.sql",
    statement:
      "UPDATE \"v1_chat_rooms\" AS room SET \"last_message_at\" = latest.\"max_sent_at\", \"updated_at\" = CURRENT_TIMESTAMP FROM ( SELECT \"chat_room_id\", MAX(\"sent_at\") AS \"max_sent_at\" FROM \"v1_chat_messages\" GROUP BY \"chat_room_id\" ) AS latest WHERE latest.\"chat_room_id\" = room.\"id\" AND room.\"team_contact_id\" IS NOT NULL AND (room.\"last_message_at\" IS NULL OR room.\"last_message_at\" < latest.\"max_sent_at\")",
    reason:
      "PR #977. Part 4 of 4: moves v1_chat_rooms.last_message_at forward to the room's newest sent_at for contact rooms only, guarded by IS NULL OR < so it never moves backwards and is a no-op on re-run. Ordering-only metadata that both old and new instances read the same way. Reviewed 2026-09-02.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260902000000_v1_team_contact_rooms_backfill/migration.sql",
    statement:
      "INSERT INTO \"v1_chat_messages\" (\"id\", \"chat_room_id\", \"sender_user_id\", \"body\", \"status\", \"message_type\", \"sent_at\", \"created_at\", \"updated_at\") SELECT gen_random_uuid()::text, room.\"id\", contact.\"requested_by_user_id\", contact.\"message\", 'sent', 'text', contact.\"created_at\", CURRENT_TIMESTAMP, CURRENT_TIMESTAMP FROM \"v1_team_contacts\" AS contact JOIN \"v1_chat_rooms\" AS room ON room.\"team_contact_id\" = contact.\"id\" WHERE NOT EXISTS ( SELECT 1 FROM \"v1_chat_messages\" AS existing WHERE existing.\"chat_room_id\" = room.\"id\" AND existing.\"sender_user_id\" = contact.\"requested_by_user_id\" AND existing.\"sent_at\" = contact.\"created_at\" )",
    reason:
      "PR #977. Part 3 of 4: inserts the original contact request text as the first chat message (sender = requested_by_user_id, sent_at = contact.created_at) only when no such message exists (NOT EXISTS on sender + sent_at). Insert-only; no existing message is modified. Old instances render it as a normal text message. Second run inserts 0 rows (verified). Reviewed 2026-09-02.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260902000000_v1_team_contact_rooms_backfill/migration.sql",
    statement:
      "WITH target_participants AS ( SELECT DISTINCT room.\"id\" AS chat_room_id, membership.\"user_id\" AS user_id, contact.\"created_at\" AS visible_from_at FROM \"v1_team_contacts\" AS contact JOIN \"v1_chat_rooms\" AS room ON room.\"team_contact_id\" = contact.\"id\" JOIN \"v1_team_memberships\" AS membership ON membership.\"team_id\" IN (contact.\"from_team_id\", contact.\"to_team_id\") AND membership.\"status\" = 'active' AND membership.\"role\" IN ('owner', 'manager') ) INSERT INTO \"v1_chat_room_participants\" (\"id\", \"chat_room_id\", \"user_id\", \"status\", \"visible_from_at\", \"created_at\", \"updated_at\") SELECT gen_random_uuid()::text, tp.\"chat_room_id\", tp.\"user_id\", 'active', tp.\"visible_from_at\", CURRENT_TIMESTAMP, CURRENT_TIMESTAMP FROM target_participants AS tp ON CONFLICT (\"chat_room_id\", \"user_id\") DO UPDATE SET \"visible_from_at\" = LEAST( COALESCE(\"v1_chat_room_participants\".\"visible_from_at\", EXCLUDED.\"visible_from_at\"), EXCLUDED.\"visible_from_at\" ), \"updated_at\" = CURRENT_TIMESTAMP",
    reason:
      "PR #977. Part 2 of 4: adds both teams' active owner/manager memberships as participants of each contact room, deduplicated in a DISTINCT CTE so a person managing both teams cannot make ON CONFLICT DO UPDATE touch the same row twice (SQLSTATE 21000 — reproduced and fixed). Existing participants only have visible_from_at lowered via LEAST(COALESCE(existing, EXCLUDED), EXCLUDED); no participant is removed or demoted. An old instance treats the extra participants like any other member (it already lists them on resolve); on rollback they are inert rows. Idempotent by construction. Reviewed 2026-09-02.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260902000000_v1_team_contact_rooms_backfill/migration.sql",
    statement:
      "INSERT INTO \"v1_chat_rooms\" (\"id\", \"team_contact_id\", \"status\", \"created_at\", \"updated_at\") SELECT gen_random_uuid()::text, contact.\"id\", 'active', contact.\"created_at\", CURRENT_TIMESTAMP FROM \"v1_team_contacts\" AS contact LEFT JOIN \"v1_chat_rooms\" AS room ON room.\"team_contact_id\" = contact.\"id\" WHERE room.\"id\" IS NULL AND contact.\"status\" IN ('requested', 'accepted')",
    reason:
      "PR #977 (team contact -> chat absorption). Data-only backfill, part 1 of 4: creates one v1_chat_rooms row per pre-existing requested/accepted team contact that has none (LEFT JOIN ... IS NULL), so it is insert-only and idempotent; rows that already have a room are untouched. The new app creates this room at request time; an old app instance ignores the row (its contact detail never resolved a room before accept), so both rolling-deploy directions are safe. The gate rejects INSERT as a category because it cannot PROVE additivity, not because these rows are unsafe. Verified on a throwaway Postgres 16 with the full migration chain replayed, seeded scenarios, and a second run producing 0 new rows. Reviewed 2026-09-02.",
  },
  {
    file: 'apps/v1_api/prisma/migrations/20260902000000_v1_lineup_bench_to_started/migration.sql',
    statement:
      "DO $$ DECLARE bench_rows bigint; not_started_rows bigint; BEGIN SELECT count(*) INTO bench_rows FROM \"v1_game_participants\" WHERE \"position\" = 'BENCH'; SELECT count(*) INTO not_started_rows FROM \"v1_game_participants\" WHERE \"started\" = false; RAISE NOTICE 'task163: position=BENCH rows=%', bench_rows; RAISE NOTICE 'task163: started=false rows=% (overlaps the above)', not_started_rows; END $$",
    reason:
      'Task 163 BE-3. Read-only accounting that runs immediately before the repair UPDATE in the same '
      + 'file: it counts the rows each of the two conditions matches and RAISE NOTICEs them. It writes '
      + 'nothing — no table, column, index, constraint, or row is created, altered, or deleted — so it is '
      + 'safe in a rolling deploy in both directions and a rollback leaves no trace of it. The gate rejects '
      + 'it only because a DO block is not in its provably-additive list, which cannot inspect the body. '
      + 'It exists because the repair erases its own evidence: after the UPDATE runs, WHERE position = '
      + "'BENCH' OR started = false matches nothing, so the sizes can no longer be recovered — and this "
      + 'migration changes alpha production data, where approval and audit need "how many of what". The '
      + 'two counts overlap (a bench row could also be started=false) and are reported separately rather '
      + 'than summed, so the numbers are not misread as disjoint. Reviewed 2026-09-02.',
  },
  {
    file: 'apps/v1_api/prisma/migrations/20260902000000_v1_lineup_bench_to_started/migration.sql',
    statement:
      'UPDATE "v1_game_participants" SET "started" = true, "position" = CASE WHEN "position" = \'BENCH\' THEN NULL ELSE "position" END WHERE "started" = false OR "position" = \'BENCH\'',
    reason:
      'Task 163 BE-3. Deletes the bench/starter distinction rather than translating it: the canonical '
      + 'flow (docs/design/competition-canonical-flow.md §3) makes the submitted roster the list of '
      + 'players who appeared, it fixes BOTH ways a substitute was recorded: team-match lineups wrote `position=\'BENCH\'` and '
      + 'left started at its true default, while tournament lineups wrote `started=false` from the DTO. '
      + 'Repairing only the sentinel would leave the tournament rows false and split the official record '
      + 'by which path saved it. Not additive '
      + 'because it rewrites two pre-existing columns on pre-existing rows, so it needs review rather than '
      + 'a rule change — isAdditiveStatement has no data-statement branch and cannot prove any UPDATE safe. '
      + 'Rolling-deploy safety: benign in this direction. The OLD app reads bench as `position === '
      + '\'BENCH\'`; after this runs it simply sees those players as starters, which is the state the new '
      + 'app also reports, so old and new agree during the window. No row is deleted and no old write path '
      + 'can corrupt the new shape — an old instance would write the sentinel back, and the new app reads '
      + 'that as a starter with a stray position, not as data loss. Re-runnable: the first run sets position '
      + 'to NULL, so a second execution matches zero rows. NOT reversible — which rows were bench is not '
      + 'recoverable afterwards (started is true both before and after, and position is cleared); a '
      + 'pre-migration backup is the only rollback, and the canonical flow retires the concept so nothing '
      + 'consumes it. Reviewed 2026-09-02.',
  },
  {
    file: 'apps/v1_api/prisma/migrations/20260821115900_v1_team_record_facts_played_at_compat/migration.sql',
    statement:
      "CREATE OR REPLACE FUNCTION v1_block_team_record_fact_mutation() RETURNS trigger LANGUAGE plpgsql AS $function$ BEGIN IF TG_OP = 'UPDATE' AND (to_jsonb(NEW) - 'played_at') IS NOT DISTINCT FROM (to_jsonb(OLD) - 'played_at') AND OLD.played_at IS NULL AND NEW.played_at IS NOT NULL THEN RETURN NEW; END IF; RAISE EXCEPTION 'team record facts are append-only' USING ERRCODE = '55000'; END $function$",
    reason:
      'Hotfix 2026-08-21. The existing append-only trigger remains installed and continues rejecting every DELETE and every UPDATE except a row-preserving NULL-to-value write of the newly introduced played_at field. Before that field exists, OLD.played_at fails closed; after the backfill, NOT NULL makes the exception unreachable. The following migration restores the original unconditional rejection. Reviewed after alpha exposed SQLSTATE 55000.',
  },
  {
    file: 'apps/v1_api/prisma/migrations/20260821120100_v1_team_record_facts_played_at_relock/migration.sql',
    statement:
      "CREATE OR REPLACE FUNCTION v1_block_team_record_fact_mutation() RETURNS trigger LANGUAGE plpgsql AS $function$ BEGIN RAISE EXCEPTION 'team record facts are append-only' USING ERRCODE = '55000'; END $function$",
    reason:
      'Hotfix 2026-08-21. Restores the original unconditional append-only trigger function immediately after played_at becomes NOT NULL. It narrows permissions and mutates no data or schema shape. Reviewed after alpha exposed SQLSTATE 55000.',
  },
  // --- records played-at hotfix (2026-08-21) ---------------------------------
  {
    file: 'apps/v1_api/prisma/migrations/20260821120000_v1_team_record_facts_played_at/migration.sql',
    statement:
      'UPDATE "v1_team_record_facts" AS fact SET "played_at" = COALESCE(team_match."start_at", fixture."scheduled_at", fact."official_at") FROM "v1_games" AS game LEFT JOIN "v1_team_matches" AS team_match ON team_match."id" = game."team_match_id" LEFT JOIN "v1_tournament_fixtures" AS fixture ON fixture."id" = game."tournament_fixture_id" WHERE game."id" = fact."game_id"',
    reason:
      'Hotfix 2026-08-21. Backfills only the newly added played_at column from the immutable match source date, falling back to the existing official_at value. Old app instances neither select nor write this new column; new instances require it for team-record ordering. No pre-existing business column or result row is changed. Reviewed 2026-08-21.',
  },
  {
    file: 'apps/v1_api/prisma/migrations/20260821120000_v1_team_record_facts_played_at/migration.sql',
    statement:
      'UPDATE "v1_team_record_facts" SET "played_at" = "official_at" WHERE "played_at" IS NULL',
    reason:
      'Hotfix 2026-08-21. Defensive completion of the new played_at column for malformed legacy source links only. It touches no pre-existing column, and guarantees the following NOT NULL constraint cannot reject an existing row. Old instances ignore the column. Reviewed 2026-08-21.',
  },
  {
    file: 'apps/v1_api/prisma/migrations/20260821120000_v1_team_record_facts_played_at/migration.sql',
    statement:
      'ALTER TABLE "v1_team_record_facts" ALTER COLUMN "played_at" SET NOT NULL',
    reason:
      'Hotfix 2026-08-21. The two bounded backfills immediately above populate every existing row before this constraint is applied, while every new projection insert in the same release supplies played_at. Old instances do not insert team-record facts directly; projection writes are owned by the new service path. Reviewed 2026-08-21.',
  },
  {
    file: 'apps/v1_api/prisma/migrations/20260821120000_v1_team_record_facts_played_at/migration.sql',
    statement: 'DROP INDEX IF EXISTS "v1_team_record_facts_team_official_at_idx"',
    reason:
      'Hotfix 2026-08-21. Replaces an ordering-only index after reads move from correction time to match time. Dropping it changes performance only; old queries remain semantically correct and PostgreSQL can execute them without the index during a rolling deploy. Reviewed 2026-08-21.',
  },
  {
    file: 'apps/v1_api/prisma/migrations/20260821120000_v1_team_record_facts_played_at/migration.sql',
    statement: 'DROP INDEX IF EXISTS "v1_team_record_facts_team_tournament_idx"',
    reason:
      'Hotfix 2026-08-21. Replaces the tournament ordering index with the played_at equivalent created later in the same transaction. The old app retains correct query semantics if it overlaps the rollout; only its query plan may differ briefly. Reviewed 2026-08-21.',
  },
  // ── PR #563 v1_records_profile_integration_repair (2026-08-19) ──────────
  // 8 statements, reviewed 2026-08-20 after this migration blocked every alpha
  // deploy from 06:44. Two of them (DISABLE TRIGGER, DELETE) carry residual risk
  // that is named explicitly in their own reason rather than argued away.
  {
    file: "apps/v1_api/prisma/migrations/20260819090000_v1_records_profile_integration_repair/migration.sql",
    statement:
      "WITH penalty_outcomes AS ( SELECT trf.id, CASE WHEN trf.team_id = gof.home_team_id THEN CASE WHEN ((COALESCE(gof.score -> 'penalties', gof.score -> 'penalty')) ->> 'home')::int > ((COALESCE(gof.score -> 'penalties', gof.score -> 'penalty')) ->> 'away')::int THEN 'WON' ELSE 'LOST' END ELSE CASE WHEN ((COALESCE(gof.score -> 'penalties', gof.score -> 'penalty')) ->> 'away')::int > ((COALESCE(gof.score -> 'penalties', gof.score -> 'penalty')) ->> 'home')::int THEN 'WON' ELSE 'LOST' END END AS repaired_result FROM v1_team_record_facts trf JOIN v1_game_official_facts gof ON gof.revision_id = trf.revision_id JOIN v1_games game ON game.id = trf.game_id AND game.current_official_revision_id = trf.revision_id WHERE gof.home_score = gof.away_score AND jsonb_typeof(COALESCE(gof.score -> 'penalties', gof.score -> 'penalty')) = 'object' AND jsonb_typeof((COALESCE(gof.score -> 'penalties', gof.score -> 'penalty')) -> 'home') = 'number' AND jsonb_typeof((COALESCE(gof.score -> 'penalties', gof.score -> 'penalty')) -> 'away') = 'number' AND ((COALESCE(gof.score -> 'penalties', gof.score -> 'penalty')) ->> 'home')::int <> ((COALESCE(gof.score -> 'penalties', gof.score -> 'penalty')) ->> 'away')::int ) UPDATE v1_team_record_facts trf SET result = penalty_outcomes.repaired_result FROM penalty_outcomes WHERE trf.id = penalty_outcomes.id AND trf.result IS DISTINCT FROM penalty_outcomes.repaired_result",
    reason:
      "PR #563. Repairs v1_team_record_facts.result for regulation draws decided by a shootout: the fact row said LOST/WON from the drawn regulation score while the official revision's penalties say otherwise. Rolling-deploy safe both ways — it mutates no schema, and the column an old instance reads simply becomes CORRECT (that is the defect being fixed, alpha-observed). Idempotent by construction: the WHERE ends with `trf.result IS DISTINCT FROM penalty_outcomes.repaired_result`, and the row set is bounded to `home_score = away_score` rows whose penalties object has two numeric, unequal sides. Goals-for/against are untouched — penalties only decide WON/LOST. Reviewed 2026-08-20.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260819090000_v1_records_profile_integration_repair/migration.sql",
    statement:
      "CREATE TEMP TABLE v1_record_repair_identity_links ON COMMIT DROP AS SELECT participant.id AS participant_id, participant.user_id, gen_random_uuid()::text AS link_id FROM v1_game_participants participant WHERE participant.user_id IS NOT NULL AND NOT EXISTS ( SELECT 1 FROM v1_participant_identity_link_current current_link WHERE current_link.participant_id = participant.id ) AND NOT EXISTS ( SELECT 1 FROM v1_participant_identity_link_events identity_event WHERE identity_event.participant_id = participant.id )",
    reason:
      "PR #563. `CREATE TEMP TABLE ... ON COMMIT DROP` — a session-local scratch table that no other connection can see and that Postgres drops at commit. It cannot affect a concurrently running old or new instance in either direction; the gate rejects it only because CREATE TEMP TABLE is not in its provably-additive list. Reviewed 2026-08-20.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260819090000_v1_records_profile_integration_repair/migration.sql",
    statement:
      "INSERT INTO v1_participant_identity_link_events ( id, participant_id, link_id, event_version, request_id, action, user_id, effective_at, actor_type, actor_user_id, system_actor, reason, created_at ) SELECT gen_random_uuid()::text, participant_id, link_id, 1, link_id, 'ROSTER_ASSERTED'::\"V1IdentityLinkAction\", user_id, CURRENT_TIMESTAMP, 'SYSTEM'::\"V1IdentityActorType\", NULL, 'V1_RECORD_PROFILE_REPAIR', 'Backfill trusted roster participant identity for public record projection', CURRENT_TIMESTAMP FROM v1_record_repair_identity_links",
    reason:
      "PR #563. Appends ROSTER_ASSERTED identity-link EVENT rows for legacy tournament participants that predate automatic linking. Insert-only, and its source (the temp table above) already excludes any participant that has ANY existing identity event — so a revoked or disputed historical link is never recreated and no existing row is touched. An old instance reads one extra event row for a participant it already trusted; on rollback the rows are simply ignored. The gate rejects INSERT as a category because it cannot PROVE additivity, not because these rows are unsafe. Reviewed 2026-08-20.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260819090000_v1_records_profile_integration_repair/migration.sql",
    statement:
      "INSERT INTO v1_participant_identity_link_current ( participant_id, link_id, user_id, version, effective_from, updated_at ) SELECT participant_id, link_id, user_id, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP FROM v1_record_repair_identity_links ON CONFLICT (participant_id) DO NOTHING",
    reason:
      "PR #563. Materializes the current-link projection for exactly the participants seeded above, `ON CONFLICT (participant_id) DO NOTHING`. Insert-only with an explicit no-op on collision, so a participant that already has a current link keeps it untouched. Same rollback story as the event rows. Reviewed 2026-08-20.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260819090000_v1_records_profile_integration_repair/migration.sql",
    statement:
      "ALTER TABLE v1_game_result_participants DISABLE TRIGGER v1_guard_result_participant_mutation",
    reason:
      "PR #563. `v1_guard_result_participant_mutation` rejects ANY insert/update/delete on v1_game_result_participants whose revision is not DRAFT (ERRCODE 55000). This repair by definition targets rows on OFFICIAL revisions, so the guard must be lifted for the two statements that follow and is restored immediately after (see the ENABLE entry). Scope is bounded by Postgres itself: ALTER TABLE takes ACCESS EXCLUSIVE, and Prisma runs a migration file in one transaction, so concurrent writers BLOCK rather than slip through the disabled window — no instance, old or new, can bypass the guard while it is off. RESIDUAL RISK, stated plainly: that same lock stalls live traffic touching this table for the duration of the repair. Reviewed 2026-08-20.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260819090000_v1_records_profile_integration_repair/migration.sql",
    statement:
      "DELETE FROM v1_game_result_participants result_participant USING v1_game_result_revisions revision, v1_games game, v1_game_participants participant, v1_game_lineups lineup WHERE result_participant.result_revision_id = revision.id AND revision.id = game.current_official_revision_id AND game.source_type = 'TOURNAMENT_FIXTURE' AND result_participant.participant_id = participant.id AND participant.lineup_id = lineup.id AND EXISTS ( SELECT 1 FROM v1_game_lineups newer_lineup WHERE newer_lineup.game_id = lineup.game_id AND newer_lineup.side_id = lineup.side_id AND newer_lineup.revision > lineup.revision )",
    reason:
      "PR #563. Deletes appearance rows that hang off a SUPERSEDED lineup revision — the predicate requires `EXISTS (newer_lineup ... revision > lineup.revision)` for the same game+side, so every deleted row is provably orphaned by a later lineup and is re-derived by the backfill that follows. An old instance reading these rows was reading a stale roster; after the repair it reads the current one. RESIDUAL RISK, stated plainly: this is real, irreversible data removal, and its safety rests entirely on that superseded-lineup predicate being right. It is the single statement in this migration I would re-examine first if record counts look wrong after deploy. Reviewed 2026-08-20.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260819090000_v1_records_profile_integration_repair/migration.sql",
    statement:
      "WITH reversed_events AS ( SELECT DISTINCT reverses_event_id AS event_id FROM v1_game_events WHERE reverses_event_id IS NOT NULL ), active_events AS ( SELECT event.* FROM v1_game_events event LEFT JOIN reversed_events reversed ON reversed.event_id = event.id WHERE reversed.event_id IS NULL ), appearance_rows AS ( SELECT revision.id AS result_revision_id, participant.id AS participant_id, participant.side_id, participant.started, participant.position, ( SELECT COUNT(*)::int FROM active_events event WHERE event.game_id = game.id AND event.type = 'GOAL' AND event.participant_id = participant.id ) AS goals, ( SELECT COUNT(*)::int FROM active_events event WHERE event.game_id = game.id AND event.type = 'GOAL' AND event.assist_participant_id = participant.id ) AS assists, ( SELECT COUNT(*)::int FROM active_events event WHERE event.game_id = game.id AND event.type = 'FOUL' AND event.participant_id = participant.id ) AS fouls, ( SELECT COUNT(*)::int FROM active_events event WHERE event.game_id = game.id AND event.type = 'CARD' AND event.participant_id = participant.id AND event.payload ->> 'card' IS DISTINCT FROM 'RED' ) AS yellow_cards, ( SELECT COUNT(*)::int FROM active_events event WHERE event.game_id = game.id AND event.type = 'CARD' AND event.participant_id = participant.id AND event.payload ->> 'card' = 'RED' ) AS red_cards FROM v1_games game JOIN v1_game_result_revisions revision ON revision.id = game.current_official_revision_id AND revision.state = 'OFFICIAL' JOIN v1_game_participants participant ON participant.game_id = game.id JOIN v1_game_lineups lineup ON lineup.id = participant.lineup_id WHERE game.source_type = 'TOURNAMENT_FIXTURE' AND NOT EXISTS ( SELECT 1 FROM v1_game_lineups newer_lineup WHERE newer_lineup.game_id = lineup.game_id AND newer_lineup.side_id = lineup.side_id AND newer_lineup.revision > lineup.revision ) ), appeared AS ( SELECT row.* FROM appearance_rows row WHERE row.started OR row.goals > 0 OR row.assists > 0 OR row.fouls > 0 OR row.yellow_cards > 0 OR row.red_cards > 0 OR EXISTS ( SELECT 1 FROM active_events event JOIN v1_game_result_revisions revision ON revision.id = row.result_revision_id WHERE event.game_id = revision.game_id AND event.type = 'SUBSTITUTION' AND event.participant_id = row.participant_id ) ) INSERT INTO v1_game_result_participants ( id, result_revision_id, participant_id, side_id, started, minutes_played, goals, assists, fouls, cards, goalkeeper, created_at, updated_at ) SELECT gen_random_uuid()::text, appeared.result_revision_id, appeared.participant_id, appeared.side_id, appeared.started, NULL, appeared.goals, appeared.assists, appeared.fouls, jsonb_build_object('yellow', appeared.yellow_cards, 'red', appeared.red_cards), COALESCE(appeared.position IN ('GK', 'GOALKEEPER', 'GOLEIRO'), false), CURRENT_TIMESTAMP, CURRENT_TIMESTAMP FROM appeared ON CONFLICT (result_revision_id, participant_id) DO NOTHING",
    reason:
      "PR #563. Backfills the missing appearance rows for current OFFICIAL tournament revisions, mirroring deriveAppearedParticipantIds plus the stat-event safety net (started, or any goal/assist/foul/card/substitution, with reversed events excluded). `ON CONFLICT (result_revision_id, participant_id) DO NOTHING` so an existing row is never rewritten — this only ADDS the rows whose absence is the bug. Reviewed 2026-08-20.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260819090000_v1_records_profile_integration_repair/migration.sql",
    statement:
      "ALTER TABLE v1_game_result_participants ENABLE TRIGGER v1_guard_result_participant_mutation",
    reason:
      "PR #563. Restores the guard disabled above, in the same transaction. If the migration fails at any point the transaction rolls back and the trigger is never left off — the disabled state cannot outlive this file. Reviewed 2026-08-20.",
  },
  // ── v1_records_repair_goalkeeper_null (2026-08-20) ──────────────────────
  // 바로 위 PR #563 마이그레이션을 **고쳐서 다시 수행하는** 파일이다. SQL 은 한 줄만 다르다
  // (`position IN (...)` → `COALESCE(..., false)`): nullable 인 position 이 NULL 이면 IN 이
  // NULL 을 돌려주고, 그 NULL 이 NOT NULL 인 goalkeeper 컬럼에 들어가 alpha 배포가 23502 로
  // 죽었다. 게이트가 기존 마이그레이션 수정을 금지하므로 새 파일로 앞으로 고친다.
  // 판정 근거는 아래 8개 각 항목에서 위 원본과 동일하다 — 같은 구문, 같은 위험, 같은 결론.
  {
    file: "apps/v1_api/prisma/migrations/20260820190000_v1_records_repair_goalkeeper_null/migration.sql",
    statement:
      "WITH penalty_outcomes AS ( SELECT trf.id, CASE WHEN trf.team_id = gof.home_team_id THEN CASE WHEN ((COALESCE(gof.score -> 'penalties', gof.score -> 'penalty')) ->> 'home')::int > ((COALESCE(gof.score -> 'penalties', gof.score -> 'penalty')) ->> 'away')::int THEN 'WON' ELSE 'LOST' END ELSE CASE WHEN ((COALESCE(gof.score -> 'penalties', gof.score -> 'penalty')) ->> 'away')::int > ((COALESCE(gof.score -> 'penalties', gof.score -> 'penalty')) ->> 'home')::int THEN 'WON' ELSE 'LOST' END END AS repaired_result FROM v1_team_record_facts trf JOIN v1_game_official_facts gof ON gof.revision_id = trf.revision_id JOIN v1_games game ON game.id = trf.game_id AND game.current_official_revision_id = trf.revision_id WHERE gof.home_score = gof.away_score AND jsonb_typeof(COALESCE(gof.score -> 'penalties', gof.score -> 'penalty')) = 'object' AND jsonb_typeof((COALESCE(gof.score -> 'penalties', gof.score -> 'penalty')) -> 'home') = 'number' AND jsonb_typeof((COALESCE(gof.score -> 'penalties', gof.score -> 'penalty')) -> 'away') = 'number' AND ((COALESCE(gof.score -> 'penalties', gof.score -> 'penalty')) ->> 'home')::int <> ((COALESCE(gof.score -> 'penalties', gof.score -> 'penalty')) ->> 'away')::int ) UPDATE v1_team_record_facts trf SET result = penalty_outcomes.repaired_result FROM penalty_outcomes WHERE trf.id = penalty_outcomes.id AND trf.result IS DISTINCT FROM penalty_outcomes.repaired_result",
    reason:
      "PR #563 재수행(#600 이후 alpha 차단 복구). Repairs v1_team_record_facts.result for regulation draws decided by a shootout: the fact row said LOST/WON from the drawn regulation score while the official revision's penalties say otherwise. Rolling-deploy safe both ways — it mutates no schema, and the column an old instance reads simply becomes CORRECT (that is the defect being fixed, alpha-observed). Idempotent by construction: the WHERE ends with `trf.result IS DISTINCT FROM penalty_outcomes.repaired_result`, and the row set is bounded to `home_score = away_score` rows whose penalties object has two numeric, unequal sides. Goals-for/against are untouched — penalties only decide WON/LOST. Reviewed 2026-08-20.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260820190000_v1_records_repair_goalkeeper_null/migration.sql",
    statement:
      "CREATE TEMP TABLE v1_record_repair_identity_links ON COMMIT DROP AS SELECT participant.id AS participant_id, participant.user_id, gen_random_uuid()::text AS link_id FROM v1_game_participants participant WHERE participant.user_id IS NOT NULL AND NOT EXISTS ( SELECT 1 FROM v1_participant_identity_link_current current_link WHERE current_link.participant_id = participant.id ) AND NOT EXISTS ( SELECT 1 FROM v1_participant_identity_link_events identity_event WHERE identity_event.participant_id = participant.id )",
    reason:
      "PR #563 재수행(#600 이후 alpha 차단 복구). `CREATE TEMP TABLE ... ON COMMIT DROP` — a session-local scratch table that no other connection can see and that Postgres drops at commit. It cannot affect a concurrently running old or new instance in either direction; the gate rejects it only because CREATE TEMP TABLE is not in its provably-additive list. Reviewed 2026-08-20.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260820190000_v1_records_repair_goalkeeper_null/migration.sql",
    statement:
      "INSERT INTO v1_participant_identity_link_events ( id, participant_id, link_id, event_version, request_id, action, user_id, effective_at, actor_type, actor_user_id, system_actor, reason, created_at ) SELECT gen_random_uuid()::text, participant_id, link_id, 1, link_id, 'ROSTER_ASSERTED'::\"V1IdentityLinkAction\", user_id, CURRENT_TIMESTAMP, 'SYSTEM'::\"V1IdentityActorType\", NULL, 'V1_RECORD_PROFILE_REPAIR', 'Backfill trusted roster participant identity for public record projection', CURRENT_TIMESTAMP FROM v1_record_repair_identity_links",
    reason:
      "PR #563 재수행(#600 이후 alpha 차단 복구). Appends ROSTER_ASSERTED identity-link EVENT rows for legacy tournament participants that predate automatic linking. Insert-only, and its source (the temp table above) already excludes any participant that has ANY existing identity event — so a revoked or disputed historical link is never recreated and no existing row is touched. An old instance reads one extra event row for a participant it already trusted; on rollback the rows are simply ignored. The gate rejects INSERT as a category because it cannot PROVE additivity, not because these rows are unsafe. Reviewed 2026-08-20.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260820190000_v1_records_repair_goalkeeper_null/migration.sql",
    statement:
      "INSERT INTO v1_participant_identity_link_current ( participant_id, link_id, user_id, version, effective_from, updated_at ) SELECT participant_id, link_id, user_id, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP FROM v1_record_repair_identity_links ON CONFLICT (participant_id) DO NOTHING",
    reason:
      "PR #563 재수행(#600 이후 alpha 차단 복구). Materializes the current-link projection for exactly the participants seeded above, `ON CONFLICT (participant_id) DO NOTHING`. Insert-only with an explicit no-op on collision, so a participant that already has a current link keeps it untouched. Same rollback story as the event rows. Reviewed 2026-08-20.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260820190000_v1_records_repair_goalkeeper_null/migration.sql",
    statement:
      "ALTER TABLE v1_game_result_participants DISABLE TRIGGER v1_guard_result_participant_mutation",
    reason:
      "PR #563 재수행(#600 이후 alpha 차단 복구). `v1_guard_result_participant_mutation` rejects ANY insert/update/delete on v1_game_result_participants whose revision is not DRAFT (ERRCODE 55000). This repair by definition targets rows on OFFICIAL revisions, so the guard must be lifted for the two statements that follow and is restored immediately after (see the ENABLE entry). Scope is bounded by Postgres itself: ALTER TABLE takes ACCESS EXCLUSIVE, and Prisma runs a migration file in one transaction, so concurrent writers BLOCK rather than slip through the disabled window — no instance, old or new, can bypass the guard while it is off. RESIDUAL RISK, stated plainly: that same lock stalls live traffic touching this table for the duration of the repair. Reviewed 2026-08-20.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260820190000_v1_records_repair_goalkeeper_null/migration.sql",
    statement:
      "DELETE FROM v1_game_result_participants result_participant USING v1_game_result_revisions revision, v1_games game, v1_game_participants participant, v1_game_lineups lineup WHERE result_participant.result_revision_id = revision.id AND revision.id = game.current_official_revision_id AND game.source_type = 'TOURNAMENT_FIXTURE' AND result_participant.participant_id = participant.id AND participant.lineup_id = lineup.id AND EXISTS ( SELECT 1 FROM v1_game_lineups newer_lineup WHERE newer_lineup.game_id = lineup.game_id AND newer_lineup.side_id = lineup.side_id AND newer_lineup.revision > lineup.revision )",
    reason:
      "PR #563 재수행(#600 이후 alpha 차단 복구). Deletes appearance rows that hang off a SUPERSEDED lineup revision — the predicate requires `EXISTS (newer_lineup ... revision > lineup.revision)` for the same game+side, so every deleted row is provably orphaned by a later lineup and is re-derived by the backfill that follows. An old instance reading these rows was reading a stale roster; after the repair it reads the current one. RESIDUAL RISK, stated plainly: this is real, irreversible data removal, and its safety rests entirely on that superseded-lineup predicate being right. It is the single statement in this migration I would re-examine first if record counts look wrong after deploy. Reviewed 2026-08-20.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260820190000_v1_records_repair_goalkeeper_null/migration.sql",
    statement:
      "WITH reversed_events AS ( SELECT DISTINCT reverses_event_id AS event_id FROM v1_game_events WHERE reverses_event_id IS NOT NULL ), active_events AS ( SELECT event.* FROM v1_game_events event LEFT JOIN reversed_events reversed ON reversed.event_id = event.id WHERE reversed.event_id IS NULL ), appearance_rows AS ( SELECT revision.id AS result_revision_id, participant.id AS participant_id, participant.side_id, participant.started, participant.position, ( SELECT COUNT(*)::int FROM active_events event WHERE event.game_id = game.id AND event.type = 'GOAL' AND event.participant_id = participant.id ) AS goals, ( SELECT COUNT(*)::int FROM active_events event WHERE event.game_id = game.id AND event.type = 'GOAL' AND event.assist_participant_id = participant.id ) AS assists, ( SELECT COUNT(*)::int FROM active_events event WHERE event.game_id = game.id AND event.type = 'FOUL' AND event.participant_id = participant.id ) AS fouls, ( SELECT COUNT(*)::int FROM active_events event WHERE event.game_id = game.id AND event.type = 'CARD' AND event.participant_id = participant.id AND event.payload ->> 'card' IS DISTINCT FROM 'RED' ) AS yellow_cards, ( SELECT COUNT(*)::int FROM active_events event WHERE event.game_id = game.id AND event.type = 'CARD' AND event.participant_id = participant.id AND event.payload ->> 'card' = 'RED' ) AS red_cards FROM v1_games game JOIN v1_game_result_revisions revision ON revision.id = game.current_official_revision_id AND revision.state = 'OFFICIAL' JOIN v1_game_participants participant ON participant.game_id = game.id JOIN v1_game_lineups lineup ON lineup.id = participant.lineup_id WHERE game.source_type = 'TOURNAMENT_FIXTURE' AND NOT EXISTS ( SELECT 1 FROM v1_game_lineups newer_lineup WHERE newer_lineup.game_id = lineup.game_id AND newer_lineup.side_id = lineup.side_id AND newer_lineup.revision > lineup.revision ) ), appeared AS ( SELECT row.* FROM appearance_rows row WHERE row.started OR row.goals > 0 OR row.assists > 0 OR row.fouls > 0 OR row.yellow_cards > 0 OR row.red_cards > 0 OR EXISTS ( SELECT 1 FROM active_events event JOIN v1_game_result_revisions revision ON revision.id = row.result_revision_id WHERE event.game_id = revision.game_id AND event.type = 'SUBSTITUTION' AND event.participant_id = row.participant_id ) ) INSERT INTO v1_game_result_participants ( id, result_revision_id, participant_id, side_id, started, minutes_played, goals, assists, fouls, cards, goalkeeper, created_at, updated_at ) SELECT gen_random_uuid()::text, appeared.result_revision_id, appeared.participant_id, appeared.side_id, appeared.started, NULL, appeared.goals, appeared.assists, appeared.fouls, jsonb_build_object('yellow', appeared.yellow_cards, 'red', appeared.red_cards), COALESCE(appeared.position IN ('GK', 'GOALKEEPER', 'GOLEIRO'), false), CURRENT_TIMESTAMP, CURRENT_TIMESTAMP FROM appeared ON CONFLICT (result_revision_id, participant_id) DO NOTHING",
    reason:
      "PR #563 재수행(#600 이후 alpha 차단 복구). Backfills the missing appearance rows for current OFFICIAL tournament revisions, mirroring deriveAppearedParticipantIds plus the stat-event safety net (started, or any goal/assist/foul/card/substitution, with reversed events excluded). `ON CONFLICT (result_revision_id, participant_id) DO NOTHING` so an existing row is never rewritten — this only ADDS the rows whose absence is the bug. Reviewed 2026-08-20.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260820190000_v1_records_repair_goalkeeper_null/migration.sql",
    statement:
      "ALTER TABLE v1_game_result_participants ENABLE TRIGGER v1_guard_result_participant_mutation",
    reason:
      "PR #563 재수행(#600 이후 alpha 차단 복구). Restores the guard disabled above, in the same transaction. If the migration fails at any point the transaction rolls back and the trigger is never left off — the disabled state cannot outlive this file. Reviewed 2026-08-20.",
  },
  {
    file: 'apps/v1_api/prisma/migrations/20260818090000_v1_tournament_record_disclosure_consent/migration.sql',
    statement:
      "INSERT INTO \"v1_managed_terms_placements\" (\"id\", \"policy_id\", \"context\", \"requirement\", \"display_order\", \"is_active\", \"created_at\", \"updated_at\") VALUES ( '7ef702a4-6289-4913-a31a-319de15bebd8', 'f772fb99-2671-4066-8874-54867ce0ecf4', 'tournament_application'::\"V1ManagedTermsContext\", 'optional'::\"V1ManagedTermsRequirement\", 4, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP ) ON CONFLICT (\"id\") DO NOTHING",
    reason:
      "Seeds the tournament_application PLACEMENT that binds the policy above, explicitly as requirement='optional' (PR #516). This is the row that makes the other two safe: optional placements are excluded from assertTournamentAcceptances()'s missingRequiredDocumentIds, so neither a new nor an old instance can require it. One new row, ON CONFLICT DO NOTHING, no existing row touched. Reviewed 2026-08-18.",
  },
  {
    file: 'apps/v1_api/prisma/migrations/20260818090000_v1_tournament_record_disclosure_consent/migration.sql',
    statement:
      "INSERT INTO \"v1_managed_terms_documents\" (\"id\", \"policy_id\", \"version\", \"title\", \"content\", \"content_hash\", \"change_summary\", \"requires_reconsent\", \"status\", \"effective_at\", \"published_at\", \"created_at\", \"updated_at\") VALUES ( '86b39028-bd47-4a4e-9c09-6a4c71c34df6', 'f772fb99-2671-4066-8874-54867ce0ecf4', 'v1.1', '\ub300\ud68c \uacbd\uae30 \uae30\ub85d \uacf5\uac1c \ub3d9\uc758', $terms$\ubcf8\uc778\uc740 \ud300\ubc0b \ub300\ud68c \uacbd\uae30 \uae30\ub85d(\ub77c\uc778\uc5c5, \ub4dd\uc810\u00b7\uc5b4\uc2dc\uc2a4\ud2b8 \ub4f1 \uc774\ubca4\ud2b8 \uae30\ub85d, MVP \ub4f1)\uc5d0 \ub2c9\ub124\uc784 \ub300\uc2e0 \uc2e4\uba85\uc774 \ud45c\uc2dc\ub418\ub294 \uac83\uc5d0 \ub3d9\uc758\ud560 \uc218 \uc788\uc2b5\ub2c8\ub2e4. \uc774 \ub3d9\uc758\ub294 \uc120\ud0dd \uc0ac\ud56d\uc774\uba70, \ub3d9\uc758\ud558\uc9c0 \uc54a\uc544\ub3c4 \ub300\ud68c \uc2e0\uccad \ubc0f \ucc38\uac00\uc5d0\ub294 \uc5b4\ub5a0\ud55c \uc81c\ud55c\ub3c4 \uc5c6\uc2b5\ub2c8\ub2e4. 1. \uacf5\uac1c \ud56d\ubaa9 \uc774\ub984, \ub4f1\ubc88\ud638, \ud3ec\uc9c0\uc158, \uc18c\uc18d \ud300\uba85, \uacbd\uae30\ubcc4 \uae30\ub85d(\ucd9c\uc804\u00b7\ub4dd\uc810\u00b7\uc5b4\uc2dc\uc2a4\ud2b8\u00b7\uacbd\uace0\u00b7\ud1f4\uc7a5\u00b7MVP \ub4f1) 2. \uacf5\uac1c \ubaa9\uc801 \ub300\ud68c \uacbd\uae30 \uae30\ub85d \ubc0f \ucc38\uac00 \uba85\ub2e8\uc744 \ud300\ubc0b \uc11c\ube44\uc2a4 \ub0b4\uc5d0\uc11c \uacf5\uac1c \uac8c\uc2dc\ud558\uae30 \uc704\ud55c \ubaa9\uc801\uc73c\ub85c \uc774\uc6a9\ud569\ub2c8\ub2e4. 3. \uacf5\uac1c \uc704\uce58 \ud300\ubc0b \uc11c\ube44\uc2a4 \ub0b4 \ub300\ud68c \uae30\ub85d, \uc21c\uc704\ud45c, \uc120\uc218 \uae30\ub85d \ud654\uba74 4. \uacf5\uac1c \uae30\uac04 \ub3d9\uc758 \uc2dc\uc810\ubd80\ud130 \ubcf8\uc778\uc774 \ucca0\ud68c\ud558\uae30 \uc804\uae4c\uc9c0 \uacc4\uc18d \uacf5\uac1c\ub429\ub2c8\ub2e4. \ucca0\ud68c \ud6c4\uc5d0\ub294 \ubcc4\ub3c4 \uc694\uccad \uc5c6\uc774 \uc989\uc2dc \ub2c9\ub124\uc784 \ud45c\uc2dc\ub85c \uc804\ud658\ub429\ub2c8\ub2e4. 5. \ub3d9\uc758 \uac70\ubd80 \ubc0f \ucca0\ud68c \uc548\ub0b4 \ubcf8 \ub3d9\uc758\ub294 \uc120\ud0dd \uc0ac\ud56d\uc785\ub2c8\ub2e4. \ub3d9\uc758\ud558\uc9c0 \uc54a\uc544\ub3c4 \ub300\ud68c \uc2e0\uccad \ubc0f \ucc38\uac00\uc5d0\ub294 \uc81c\ud55c\uc774 \uc5c6\uc73c\uba70, \uc774 \uacbd\uc6b0 \uacbd\uae30 \uae30\ub85d\uc5d0\ub294 \ub2c9\ub124\uc784\uc774 \ud45c\uc2dc\ub429\ub2c8\ub2e4. \uc774\ubbf8 \ub3d9\uc758\ud55c \uacbd\uc6b0\uc5d0\ub3c4 \ub9c8\uc774\ud398\uc774\uc9c0 > \uc124\uc815 > \ub300\ud68c \uae30\ub85d \uc2e4\uba85 \ud45c\uc2dc\uc5d0\uc11c \uc5b8\uc81c\ub4e0\uc9c0 \ucca0\ud68c\ud560 \uc218 \uc788\uc2b5\ub2c8\ub2e4. 6. \uc720\uc758\uc0ac\ud56d \ud68c\uc0ac\ub294 \uacf5\uac1c\ub41c \uacbd\uae30 \uae30\ub85d\uc744 \ub300\ud68c \uc6b4\uc601, \uae30\ub85d \uac8c\uc2dc, \uc11c\ube44\uc2a4 \uc81c\uacf5 \ubaa9\uc801 \ubc94\uc704 \ub0b4\uc5d0\uc11c\ub9cc \uc0ac\uc6a9\ud569\ub2c8\ub2e4. \ubcf8\uc778\uc740 \uc704 \ub0b4\uc6a9\uc744 \ud655\uc778\ud558\uc600\uc73c\uba70 \ub300\ud68c \uacbd\uae30 \uae30\ub85d \uacf5\uac1c(\uc2e4\uba85 \ud45c\uc2dc)\uc5d0 \ub3d9\uc758\ud569\ub2c8\ub2e4. \ud68c\uc0ac\uba85: \uc544\uc774\uc704(IWI) \ub300\ud45c\uc790: \uae40\ubd09\ubaa9 \uc774\uba54\uc77c: teameetsports@naver.com \uc2dc\ud589\uc77c: 2026\ub144 8\uc6d4 18\uc77c$terms$, 'b0527fa26264263b1ed78388472df50499c9e2cb0730ff0a3d28e090f278e65a', '\ub300\ud68c \uacbd\uae30 \uae30\ub85d(\ub77c\uc778\uc5c5/\ub4dd\uc810/MVP \ub4f1)\uc5d0 \uc2e4\uba85 \ud45c\uc2dc\ub97c \uc120\ud0dd\uc801\uc73c\ub85c \ub3d9\uc758\ubc1b\uae30 \uc704\ud55c \uc2e0\uaddc \uc815\ucc45 \ucd5c\ucd08 \ubc1c\ud589', true, 'published'::\"V1TermsDocumentStatus\", '2026-08-18T00:00:00.000Z'::timestamptz, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP ) ON CONFLICT (\"id\") DO NOTHING",
    reason:
      "Seeds the v1.1 consent DOCUMENT for that same optional policy (PR #516). Same reasoning as the policy row: one new row, ON CONFLICT DO NOTHING, nothing existing modified. Because its policy's placement is optional it never enters the required-terms set an older instance computes, so it cannot trigger forced re-consent, and tournament_privacy stays at v1.1 untouched. Reviewed 2026-08-18.",
  },
  {
    file: 'apps/v1_api/prisma/migrations/20260818090000_v1_tournament_record_disclosure_consent/migration.sql',
    statement:
      "INSERT INTO \"v1_managed_terms_policies\" (\"id\", \"code\", \"name\", \"is_active\", \"created_at\", \"updated_at\") VALUES ('f772fb99-2671-4066-8874-54867ce0ecf4', 'tournament_record_disclosure', '\ub300\ud68c \uacbd\uae30 \uae30\ub85d \uacf5\uac1c \ub3d9\uc758', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP) ON CONFLICT (\"id\") DO NOTHING",
    reason:
      "Seeds the new OPTIONAL 'tournament_record_disclosure' consent POLICY row (PR #516). Rolling-deploy safe both ways: it only INSERTs a brand-new row with ON CONFLICT DO NOTHING and touches no existing row, and its placement is requirement='optional', so ManagedTermsRuntimeService.currentTournamentTerms() leaves it out of missingRequiredDocumentIds. An older instance therefore sees no new required term and blocks no registration; on rollback the row is simply ignored. The gate rejects INSERT as a category because it cannot PROVE additivity, not because this row is unsafe. Reviewed 2026-08-18.",
  },
  {
    file: 'apps/v1_api/prisma/migrations/20260817120000_v1_tournament_review_drop_team_unique/migration.sql',
    statement: 'DROP INDEX IF EXISTS "v1_tournament_reviews_tournament_id_team_id_key"',
    reason:
      'Drops the tournament-review "one per TEAM" unique so a team\'s owner AND managers can each leave a ' +
      'review, matching what post-event team reviews already do (their duplicate key became per-PERSON in ' +
      '2026-08-12). Rolling-deploy safe in both directions: a DROP only RELAXES a constraint, so no running ' +
      'instance can trip it, and the old app keeps rejecting a second per-team review in its service layer ' +
      '(ALREADY_REVIEWED) so it cannot create rows the restored index would reject on rollback. The ' +
      'per-person key (v1_tournament_reviews_tournament_id_author_user_id_key) is untouched and still bounds ' +
      'how many reviews one account can write. The gate rejects bare DROP INDEX as a category, not because ' +
      'this particular drop is unsafe. Reviewed 2026-08-17.',
  },
  {
    file: 'apps/v1_api/prisma/migrations/20260813200000_v1_team_lineup_reuse/migration.sql',
    statement:
      'DO $$ BEGIN IF NOT EXISTS ( SELECT 1 FROM pg_constraint WHERE conname = ' +
      "'v1_team_lineup_presets_team_id_fkey' ) THEN ALTER TABLE \"v1_team_lineup_presets\" ADD CONSTRAINT " +
      '\"v1_team_lineup_presets_team_id_fkey\" FOREIGN KEY (\"team_id\") REFERENCES \"v1_teams\"(\"id\") ON ' +
      'DELETE CASCADE ON UPDATE CASCADE; END IF; IF NOT EXISTS ( SELECT 1 FROM pg_constraint WHERE conname = ' +
      "'v1_team_lineup_preset_entries_preset_id_fkey' ) THEN ALTER TABLE " +
      '\"v1_team_lineup_preset_entries\" ADD CONSTRAINT \"v1_team_lineup_preset_entries_preset_id_fkey\" ' +
      'FOREIGN KEY (\"preset_id\") REFERENCES \"v1_team_lineup_presets\"(\"id\") ON DELETE CASCADE ON UPDATE ' +
      'CASCADE; END IF; END $$',
    reason:
      'Both FKs target tables this same migration creates a few statements earlier ' +
      '(v1_team_lineup_presets, v1_team_lineup_preset_entries), so there is no pre-existing row that could ' +
      'violate them and no old app instance that writes to those tables at all. The pg_constraint guards ' +
      'only make it re-runnable. The gate rejects it because it cannot parse inside a DO block, not because ' +
      'the enclosed ALTERs are unsafe — the same two ADD CONSTRAINT ... FOREIGN KEY statements written ' +
      'bare would pass its own new-table rule. Reviewed 2026-08-13 to unblock alpha deploys.',
  },
  {
    file: 'apps/v1_api/prisma/migrations/20260813200000_v1_team_lineup_reuse/migration.sql',
    statement:
      'CREATE UNIQUE INDEX IF NOT EXISTS "v1_team_memberships_team_id_jersey_number_key" ON ' +
      '"v1_team_memberships" ("team_id", "jersey_number")',
    reason:
      'jersey_number is added as a nullable column by the ALTER TABLE two statements above in this same ' +
      'migration, so every pre-existing v1_team_memberships row holds NULL there and Postgres never treats ' +
      'two NULLs as colliding — no existing row can trip this index, and an old app instance that has never ' +
      'heard of the column can only keep writing NULL. The gate rejects it only because its additive rule ' +
      'requires EVERY indexed column to be newly-added-and-nullable, while team_id is pre-existing; the ' +
      'safety actually comes from the nullable column alone. Reviewed 2026-08-13 to unblock alpha deploys.',
  },
  {
    file: 'apps/v1_api/prisma/migrations/20260813120000_v1_roster_identity_link/migration.sql',
    statement: `WITH latest_snapshot AS (
  SELECT DISTINCT ON (participant_id) participant_id, state
  FROM "v1_participant_consent_snapshots"
  ORDER BY participant_id, consent_version DESC
),
granted_user_ids AS (
  SELECT DISTINCT lc.user_id
  FROM "v1_participant_identity_link_current" lc
  JOIN latest_snapshot ls ON ls.participant_id = lc.participant_id
  WHERE ls.state = 'GRANTED'
)
INSERT INTO "v1_user_record_consents" ("user_id", "state", "effective_at", "policy_hash", "created_at", "updated_at")
SELECT "user_id", 'GRANTED', CURRENT_TIMESTAMP, 'backfill-20260813-participant-snapshot', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM granted_user_ids
ON CONFLICT ("user_id") DO NOTHING`,
    reason:
      'Seeds the v1_user_record_consents table that the SAME migration creates three statements earlier — ' +
      'it writes to a table no deployed revision has ever read, so neither an old app instance mid-rollout ' +
      'nor a rollback can observe it (rolling back leaves an unread table behind, exactly like the CREATE ' +
      'TABLE itself). It only INSERTs, never UPDATEs or DELETEs, and ON CONFLICT DO NOTHING makes a re-run ' +
      'a no-op. Why it exists: public record visibility moves from a per-participant consent snapshot to a ' +
      'per-user switch, so users who had already granted per-participant consent would silently vanish from ' +
      'public lineups/scorer names the moment the new gate went live (alpha holds at least one such ' +
      'participant — a named scorer on an official fixture). The read side never reads this table for ' +
      'anyone without a GRANTED snapshot, so the backfill grants nothing that was not already granted. ' +
      'Reviewed 2026-08-13.',
  },
  {
    file: 'apps/v1_api/prisma/migrations/20260813070000_v1_tournament_review_team_scope/migration.sql',
    statement: `UPDATE "v1_tournament_reviews" r
SET "team_id" = candidate.team_id
FROM (
  SELECT matched.review_id, matched.team_id
  FROM (
    SELECT
      rv.id AS review_id,
      reg.team_id AS team_id,
      COUNT(*) OVER (PARTITION BY rv.id) AS candidate_count
    FROM "v1_tournament_reviews" rv
    JOIN "v1_tournament_registrations" reg
      ON reg.tournament_id = rv.tournament_id
     AND reg.applied_by_user_id = rv.author_user_id
     AND reg.status = 'confirmed'
    JOIN "v1_teams" t ON t.id = reg.team_id
    WHERE rv.team_id IS NULL
      AND (rv.team_name IS NULL OR t.name = rv.team_name)
  ) AS matched
  WHERE matched.candidate_count = 1
) AS candidate
WHERE r.id = candidate.review_id`,
    reason:
      'Backfills the just-added nullable v1_tournament_reviews.team_id so a tournament review belongs to ' +
      'the team rather than to whoever pressed the apply button. Rolling-deploy safe: the OLD app has no ' +
      'knowledge of team_id at all — it neither reads nor writes the column (its review create/read paths ' +
      'select the pre-existing columns only) — so filling it changes nothing the OLD app can observe, and a ' +
      'rollback leaves the values sitting inert. No pre-existing column or row is deleted, narrowed, or ' +
      'reinterpreted; the statement only turns NULL into a value on a column that did not exist one ' +
      'migration ago. It is deliberately conservative about WHICH value: the candidate must come from a ' +
      "confirmed registration AND match the review's own team_name snapshot, and it is applied only when " +
      'exactly one candidate survives (COUNT(*) OVER (PARTITION BY rv.id) = 1) — ambiguous legacy rows are ' +
      'left NULL rather than guessed, and NULLs never collide under the (tournament_id, team_id) unique. ' +
      'Re-runnable: the WHERE rv.team_id IS NULL guard makes a second execution a no-op. It is a bare ' +
      'UPDATE rather than a DO block because no procedural control flow is needed; isAdditiveStatement has ' +
      'no data-statement branch and so cannot prove any UPDATE additive, which is why this needs review ' +
      'rather than a rule change. Reviewed 2026-08-13.',
  },
  {
    file: 'apps/v1_api/prisma/migrations/20260813070000_v1_tournament_review_team_scope/migration.sql',
    statement: `DO $$
DECLARE
  duplicate_count bigint;
BEGIN
  SELECT count(*) INTO duplicate_count
  FROM (
    SELECT 1
    FROM "v1_tournament_reviews"
    WHERE "team_id" IS NOT NULL
    GROUP BY "tournament_id", "team_id"
    HAVING count(*) > 1
  ) AS duplicated;

  IF duplicate_count > 0 THEN
    RAISE EXCEPTION
      '대회 후기에 팀당 1건 제약을 걸 수 없어요. (tournament_id, team_id) 충돌 %건. 백필 로직이 예상과 다르게 동작했습니다 — 수동으로 정리한 뒤 마이그레이션을 다시 실행하세요.',
      duplicate_count
      USING ERRCODE = '23505';
  END IF;

  CREATE UNIQUE INDEX IF NOT EXISTS "v1_tournament_reviews_tournament_id_team_id_key"
    ON "v1_tournament_reviews"("tournament_id", "team_id");
END $$`,
    reason:
      'Adds the per-team duplicate key for tournament reviews so one team gets one review per tournament, ' +
      'now that any owner/manager of the team can write it instead of only the applicant. Rolling-deploy ' +
      'safe: the OLD app never writes team_id (it does not know the column), so every row it inserts ' +
      'during the overlap carries team_id NULL, and Postgres never treats two NULLs as colliding — the ' +
      'new index cannot reject a single OLD-app write. The NEW app enforces the same one-per-team rule in ' +
      'application code before insert. The pre-existing (tournament_id, author_user_id) unique is kept, so ' +
      'the per-person rule the OLD app relies on is unchanged in both directions. The one shape that could ' +
      'collide — two backfilled rows landing on the same (tournament, team) — is not silently repaired: ' +
      'the preceding DO block counts it and aborts with ERRCODE 23505 so a human decides which review ' +
      'survives (same pattern as the two review re-pins below). The statement is a DO block purely because ' +
      'that guard needs procedural control flow; isAdditiveStatement has no DO branch and so cannot see ' +
      'the CREATE UNIQUE INDEX it wraps. Reviewed 2026-08-13.',
  },
  {
    file: 'apps/v1_api/prisma/migrations/20260813070000_v1_tournament_review_team_scope/migration.sql',
    statement: `DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'v1_tournament_reviews_team_id_fkey'
  ) THEN
    ALTER TABLE "v1_tournament_reviews"
      ADD CONSTRAINT "v1_tournament_reviews_team_id_fkey"
      FOREIGN KEY ("team_id") REFERENCES "v1_teams"("id")
      ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$`,
    reason:
      'Adds the FK behind the new nullable team_id column. Rolling-deploy safe by the same argument the ' +
      "gate's own ADD CONSTRAINT FK rule uses: the referencing column was created by this very migration " +
      'and is nullable, so no pre-existing row can violate it, and the OLD app never writes the column so ' +
      'it cannot insert an unmatched value during the overlap. RESTRICT (not CASCADE) is chosen so a team ' +
      'deletion can never take reviews with it — V1Team is always soft-deleted (deletedAt) in this ' +
      'codebase, matching v1_tournament_registrations.team. The statement is wrapped in a DO block only to ' +
      'make it idempotent via pg_constraint lookup (this repo requires re-runnable migrations); ' +
      'isAdditiveStatement has no DO branch and so cannot see the ADD CONSTRAINT it wraps. ' +
      'Reviewed 2026-08-13.',
  },
  {
    file: 'apps/v1_api/prisma/migrations/20260813061500_v1_tournament_personal_review_scope/migration.sql',
    statement: `DO $$
DECLARE
  group_conflicts bigint;
BEGIN
  SELECT count(*) INTO group_conflicts
  FROM (
    SELECT 1
    FROM "v1_post_event_reviews"
    WHERE "target_user_id" IS NOT NULL
      AND "source_group_id" IS NOT NULL
    GROUP BY "reviewer_user_id", "target_user_id", "source_type", "source_group_id"
    HAVING count(*) > 1
  ) AS duplicated_by_group;

  IF group_conflicts > 0 THEN
    RAISE EXCEPTION
      '개인 후기에 대회 단위 중복 방지 제약을 걸 수 없어요. (reviewer_user_id, target_user_id, source_type, source_group_id) 충돌 %건. 한 사람이 같은 대회에서 같은 상대를 두 번 이상 평가한 후기입니다. 어느 후기를 남길지 자동으로 정하지 않으니, 수동으로 정리한 뒤 마이그레이션을 다시 실행하세요.',
      group_conflicts
      USING ERRCODE = '23505';
  END IF;

  CREATE UNIQUE INDEX IF NOT EXISTS "v1_post_event_reviews_user_user_source_group_key"
    ON "v1_post_event_reviews"("reviewer_user_id", "target_user_id", "source_type", "source_group_id");
END $$`,
    reason:
      'Adds a tournament-scoped duplicate key for PERSONAL reviews so the same reviewer cannot rate the ' +
      'same opponent once per fixture (group stage, quarter-final, final) — team-target reviews already ' +
      'use this source_group_id scope. Rolling-deploy safe: the index is narrower only for a writer that ' +
      'submits more than one personal review per (reviewer, target, tournament), which no app version can ' +
      'do — the OLD app rejects targetType=user on tournament_fixture outright (assertSubmitShape 400), so ' +
      'no pre-existing row carries a non-NULL source_group_id on a personal review at all, and the NEW app ' +
      'enforces the same key in application code. match-sourced personal reviews keep source_group_id NULL, ' +
      'which Postgres never treats as colliding, so the pre-existing population is untouched. The one shape ' +
      'that could collide is not silently repaired: the preceding DO block counts it and aborts with ' +
      'ERRCODE 23505 so a human decides which review survives. The statement is a DO block purely because ' +
      'that guard needs procedural control flow; isAdditiveStatement has no DO branch and so cannot see the ' +
      'CREATE UNIQUE INDEX it wraps. The four ALTER TABLE ADD COLUMN IF NOT EXISTS statements in the same ' +
      'file are additive on their own and pass without review. Reviewed 2026-08-13.',
  },
  {
    file: 'apps/v1_api/prisma/migrations/20260812231238_v1_post_event_review_reviewer_user_unique/migration.sql',
    statement: `DO $$
DECLARE
  source_conflicts bigint;
  group_conflicts bigint;
BEGIN
  SELECT count(*) INTO source_conflicts
  FROM (
    SELECT 1
    FROM "v1_post_event_reviews"
    WHERE "target_team_id" IS NOT NULL
    GROUP BY "reviewer_user_id", "target_team_id", "source_type", "source_id"
    HAVING count(*) > 1
  ) AS duplicated_by_source;

  SELECT count(*) INTO group_conflicts
  FROM (
    SELECT 1
    FROM "v1_post_event_reviews"
    WHERE "target_team_id" IS NOT NULL
      AND "source_group_id" IS NOT NULL
    GROUP BY "reviewer_user_id", "target_team_id", "source_type", "source_group_id"
    HAVING count(*) > 1
  ) AS duplicated_by_group;

  IF source_conflicts > 0 OR group_conflicts > 0 THEN
    RAISE EXCEPTION
      '팀 후기 unique 제약을 사람 기준으로 바꿀 수 없어요. (reviewer_user_id, target_team_id, source_type, source_id) 충돌 %건, (reviewer_user_id, target_team_id, source_type, source_group_id) 충돌 %건. 한 사람이 서로 다른 두 팀 소속으로 같은 상대를 평가한 후기입니다. 어느 후기를 남길지 자동으로 정하지 않으니, 수동으로 정리한 뒤 마이그레이션을 다시 실행하세요.',
      source_conflicts, group_conflicts
      USING ERRCODE = '23505';
  END IF;

  DROP INDEX IF EXISTS "v1_post_event_reviews_reviewer_team_id_target_team_id_sourc_key";
  DROP INDEX IF EXISTS "v1_post_event_reviews_team_source_group_key";

  CREATE UNIQUE INDEX IF NOT EXISTS "v1_post_event_reviews_user_team_source_key"
    ON "v1_post_event_reviews"("reviewer_user_id", "target_team_id", "source_type", "source_id");
  CREATE UNIQUE INDEX IF NOT EXISTS "v1_post_event_reviews_user_team_source_group_key"
    ON "v1_post_event_reviews"("reviewer_user_id", "target_team_id", "source_type", "source_group_id");
END $$`,
    reason:
      'Swaps the team-review duplicate-prevention key from the reviewing TEAM to the reviewing PERSON, so ' +
      'that every member of a participating team can submit a review instead of only the owner/manager. ' +
      'Rolling-deploy safe in both directions: the two DROPs only RELAX constraints, which no running app ' +
      'instance can trip; and the two new indexes are strictly narrower only for a writer that submits more ' +
      'than one team review per person per source, which the OLD app cannot do — it gates writes to a single ' +
      'owner/manager per team, so pre-existing rows hold at most one review per (team, target, source) and ' +
      'therefore at most one per (person, target, source). The one shape that could collide — one person ' +
      'reviewing the same opponent as owner of two different teams — is not silently repaired: the preceding ' +
      'DO block counts it and aborts the migration with ERRCODE 23505 so a human decides which review ' +
      'survives. The whole statement is a DO block purely because that guard needs procedural control flow; ' +
      "isAdditiveStatement has no DO branch and so cannot see the CREATE UNIQUE INDEXes it wraps. Reviewed 2026-08-12.",
  },
  {
    file: 'apps/v1_api/prisma/migrations/20260809133000_v1_team_schedule_match_unique/migration.sql',
    statement:
      'CREATE UNIQUE INDEX "v1_team_schedules_team_match_unique" ON "v1_team_schedules"("team_id", "team_match_id")',
    reason:
      'team_match_id is NULL for ordinary TRAINING/EVENT schedules, which Postgres never treats as ' +
      'colliding, so only MATCH schedules are constrained. Duplicate (team, match) schedules are already ' +
      'prevented by app-level idempotency (the per-team lock + transactional invariant in ' +
      "team-schedules.service.ts); this index is the author's last-resort DB defense (#296), not a new " +
      'shape old writers can trip. Alpha currently holds 0 rows with a non-NULL team_match_id. Reviewed 2026-08-09.',
  },
  {
    file: 'apps/v1_api/prisma/migrations/20260809140000_v1_tournament_group_natural_key/migration.sql',
    statement:
      'CREATE UNIQUE INDEX "v1_tournament_groups_tournament_id_name_key" ON "v1_tournament_groups"("tournament_id", "name")',
    reason:
      'Natural-key unique that lets the alpha QA seed upsert tournament groups instead of delete-recreate ' +
      '(Part 2 of the append-only-audit deadlock fix). The QA seed already creates exactly one group per ' +
      '(tournament, name); no other writer creates tournament groups. Verified 0 duplicate (tournament_id, ' +
      'name) rows on alpha AND prod before adding. Reviewed 2026-08-09.',
  },
  {
    file: 'apps/v1_api/prisma/migrations/20260809140100_v1_tournament_fixture_natural_key/migration.sql',
    statement:
      'CREATE UNIQUE INDEX "v1_tournament_fixtures_tournament_round_number_leg_key" ON "v1_tournament_fixtures"("tournament_id", "round", "fixture_number", "leg_number")',
    reason:
      'Natural-key unique that lets the alpha QA seed upsert fixtures instead of delete-recreate (Part 2). ' +
      'Fixtures are deterministic per (tournament, round, fixture_number, leg_number) in both the QA seed and ' +
      'the bracket generator. Verified 0 duplicate rows on that key on alpha AND prod (prod has 0 fixtures) ' +
      'before adding. Reviewed 2026-08-09.',
  },
  {
    file: 'apps/v1_api/prisma/migrations/20260810130000_v1_official_fact_backfill_score_shape/migration.sql',
    statement:
      'CREATE OR REPLACE FUNCTION v1_guard_game_official_fact_insert() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE revision_row RECORD; game_source_type "V1GameSourceType"; game_tournament_id TEXT; home_team_id_value TEXT; away_team_id_value TEXT; revision_home JSONB; revision_away JSONB; BEGIN SELECT state, revision, score, events_hash, official_at INTO revision_row FROM v1_game_result_revisions WHERE game_id = NEW.game_id AND id = NEW.revision_id FOR KEY SHARE; IF NOT FOUND OR revision_row.state IS DISTINCT FROM \'OFFICIAL\' OR revision_row.official_at IS NULL THEN RAISE EXCEPTION \'official fact requires an official game revision\' USING ERRCODE = \'23514\'; END IF; SELECT game.source_type, fixture.tournament_id, home_side.team_id, away_side.team_id INTO game_source_type, game_tournament_id, home_team_id_value, away_team_id_value FROM v1_games AS game LEFT JOIN v1_tournament_fixtures AS fixture ON fixture.id = game.tournament_fixture_id LEFT JOIN v1_game_sides AS home_side ON home_side.game_id = game.id AND home_side.side_key = \'HOME\' LEFT JOIN v1_game_sides AS away_side ON away_side.game_id = game.id AND away_side.side_key = \'AWAY\' WHERE game.id = NEW.game_id FOR KEY SHARE OF game; revision_home := COALESCE(revision_row.score -> \'home\', revision_row.score -> \'regulation\' -> \'home\'); revision_away := COALESCE(revision_row.score -> \'away\', revision_row.score -> \'regulation\' -> \'away\'); IF NOT FOUND OR NEW.revision IS DISTINCT FROM revision_row.revision OR NEW.source_type IS DISTINCT FROM game_source_type OR NEW.tournament_id IS DISTINCT FROM game_tournament_id OR NEW.home_team_id IS DISTINCT FROM home_team_id_value OR NEW.away_team_id IS DISTINCT FROM away_team_id_value OR NEW.score IS DISTINCT FROM revision_row.score OR NEW.events_hash IS DISTINCT FROM revision_row.events_hash OR NEW.official_at IS DISTINCT FROM revision_row.official_at OR jsonb_typeof(revision_home) IS DISTINCT FROM \'number\' OR jsonb_typeof(revision_away) IS DISTINCT FROM \'number\' OR NEW.home_score IS DISTINCT FROM (revision_home #>> \'{}\')::INTEGER OR NEW.away_score IS DISTINCT FROM (revision_away #>> \'{}\')::INTEGER THEN RAISE EXCEPTION \'official fact must exactly snapshot its official game revision\' USING ERRCODE = \'23514\'; END IF; RETURN NEW; END $$',
    reason:
      'Trigger-function replacement that is a STRICT WIDENING: the only behavioural change is ' +
      "`revision_row.score -> 'home'` becoming `COALESCE(score -> 'home', score -> 'regulation' -> 'home')` " +
      '(same for away). Every score the previous guard accepted is still accepted and still validated ' +
      'identically; the nested shape that was previously rejected is now also accepted. So during a rolling ' +
      'deploy the OLD app + NEW trigger combination behaves exactly as before (old writers only ever produce ' +
      'the flat shape), and NEW app + OLD trigger fails closed (the fact insert raises, the manual backfill CLI ' +
      'quarantines it) rather than corrupting anything. Without this widening it is IMPOSSIBLE to ever insert a ' +
      'v1_game_official_facts row for a game imported by game-result-backfill.ts, which is exactly the 21 alpha ' +
      'games whose team records read 0 while the standings table showed a win. Reviewed 2026-08-10.',
  },
  {
    file: 'apps/v1_api/prisma/migrations/20260813200000_v1_appearance_gate_backfill/migration.sql',
    statement: 'ALTER TABLE v1_game_result_participants DISABLE TRIGGER v1_guard_result_participant_mutation',
    reason:
      'Scope-limited trigger toggle, not a schema change: the DISABLE and its matching ENABLE below bracket the two data statements inside this one migration transaction, so the guard is restored before anything else can observe it (a rolled-back migration never commits the DISABLE either). It is required because v1_guard_result_participant_mutation only permits writes while the owning revision is DRAFT, and this backfill by definition targets SUBMITTED/OFFICIAL revisions. No app code path reads or depends on the trigger being momentarily off. Reviewed 2026-08-13.',
  },
  {
    file: 'apps/v1_api/prisma/migrations/20260813200000_v1_appearance_gate_backfill/migration.sql',
    statement: 'DELETE FROM v1_game_result_participants rp USING v1_game_result_revisions rev WHERE rp.result_revision_id = rev.id AND EXISTS ( SELECT 1 FROM v1_games g WHERE g.id = rev.game_id AND g.source_type = \'TOURNAMENT_FIXTURE\' ) AND rev.state IN (\'SUBMITTED\', \'OFFICIAL\') AND NOT EXISTS ( SELECT 1 FROM v1_game_participants p WHERE p.id = rp.participant_id AND p.started = TRUE ) AND NOT EXISTS ( SELECT 1 FROM v1_game_events e WHERE e.game_id = rev.game_id AND e.type = \'SUBSTITUTION\' AND e.participant_id = rp.participant_id AND NOT EXISTS (SELECT 1 FROM v1_game_events r WHERE r.reverses_event_id = e.id) ) AND rp.goals = 0 AND rp.assists = 0 AND rp.fouls = 0 AND COALESCE((rp.cards ->> \'yellow\')::int, 0) = 0 AND COALESCE((rp.cards ->> \'red\')::int, 0) = 0 AND rev.mvp_participant_id IS DISTINCT FROM rp.participant_id',
    reason:
      'Data-only correction with no schema change, so both rolling-deploy directions are safe: the OLD app reads v1_game_result_participants as a plain list (PublicUserRecordsService counts rows for summary.appearances) and simply sees the corrected, smaller set; the NEW app writes the same shape it always did. Only rows with NO evidence of playing are removed -- not a starter, never the incoming side of an active SUBSTITUTION, zero goals/assists/fouls/cards, and not the revision MVP -- so no goal, card or MVP reference is ever orphaned. Restricted to source_type=TOURNAMENT_FIXTURE and to SUBMITTED/OFFICIAL revisions, leaving in-progress DRAFT/CHANGE_REQUESTED edits untouched. Rollback is application-images-only and the old images do not need these rows to exist (a bench player who never played simply stops appearing in their own record); the judgement inputs (V1GameParticipant.started and the event stream) are untouched, so the deleted rows are reconstructible from the same rule at any time. Verified on a throwaway Postgres 16 with the full migration chain replayed: starter kept, active substitute kept, reversed substitution deleted, never-used bench deleted, a substitute whose substitution was never entered but who scored kept with goals=1, DRAFT row untouched, TEAM_MATCH row untouched. Reviewed 2026-08-13.',
  },
  {
    file: 'apps/v1_api/prisma/migrations/20260813200000_v1_appearance_gate_backfill/migration.sql',
    statement: 'UPDATE v1_game_result_participants rp SET started = p.started FROM v1_game_result_revisions rev, v1_game_participants p WHERE rp.result_revision_id = rev.id AND rp.participant_id = p.id AND EXISTS ( SELECT 1 FROM v1_games g WHERE g.id = rev.game_id AND g.source_type = \'TOURNAMENT_FIXTURE\' ) AND rev.state IN (\'SUBMITTED\', \'OFFICIAL\') AND rp.started IS DISTINCT FROM p.started',
    reason:
      'Column-value correction on an existing boolean, no schema change. `started` was written as a hardcoded true for every participant by deriveTournamentRevision, so this realigns it with the lineup row it was always supposed to mirror (V1GameParticipant.started). Both rolling-deploy directions are safe: the OLD app only renders this flag (public records items[].started) and never branches on it in a way a more accurate value breaks, and the NEW app writes the same column with the same meaning. Same scoping as the DELETE above (TOURNAMENT_FIXTURE + SUBMITTED/OFFICIAL only), and it is idempotent -- the IS DISTINCT FROM guard makes a re-run a no-op. Reviewed 2026-08-13.',
  },
  {
    file: 'apps/v1_api/prisma/migrations/20260813200000_v1_appearance_gate_backfill/migration.sql',
    statement: 'ALTER TABLE v1_game_result_participants ENABLE TRIGGER v1_guard_result_participant_mutation',
    reason:
      'The restoring half of the DISABLE above -- it puts v1_guard_result_participant_mutation back exactly as the schema declares it, inside the same transaction. Reviewed 2026-08-13.',
  },
  {
    file: 'apps/v1_api/prisma/migrations/20260813070000_v1_tournament_review_team_scope/migration.sql',
    statement: 'UPDATE "v1_tournament_reviews" r SET "team_id" = candidate.team_id FROM ( SELECT matched.review_id, matched.team_id FROM ( SELECT rv.id AS review_id, reg.team_id AS team_id, COUNT(*) OVER (PARTITION BY rv.id) AS candidate_count FROM "v1_tournament_reviews" rv JOIN "v1_tournament_registrations" reg ON reg.tournament_id = rv.tournament_id AND reg.applied_by_user_id = rv.author_user_id AND reg.status = \'confirmed\' JOIN "v1_teams" t ON t.id = reg.team_id WHERE rv.team_id IS NULL AND (rv.team_name IS NULL OR t.name = rv.team_name) ) AS matched WHERE matched.candidate_count = 1 ) AS candidate WHERE r.id = candidate.review_id',
    reason:
      'Textbook expand-contract backfill of a column added nullable two statements earlier in the same file, so nothing pre-existing is rewritten: only rows WHERE team_id IS NULL are touched, and the migration deliberately leaves team_id NULL whenever the (tournament, author) join is ambiguous rather than guessing. Rolling-deploy safe in both directions because the OLD app has no notion of the column at all (it neither selects nor writes team_id), so a filled value is invisible to it, while the NEW app is the only reader. Rollback is application-images-only and old images keep working against the populated column. Reviewed 2026-08-13 while unblocking the alpha deploy (the gate runs at deploy time, not in PR CI, so this surfaced only after #439 merged).',
  },
  {
    file: 'apps/v1_api/prisma/migrations/20260813070000_v1_tournament_review_team_scope/migration.sql',
    statement: 'DO $$ DECLARE duplicate_count bigint; BEGIN SELECT count(*) INTO duplicate_count FROM ( SELECT 1 FROM "v1_tournament_reviews" WHERE "team_id" IS NOT NULL GROUP BY "tournament_id", "team_id" HAVING count(*) > 1 ) AS duplicated; IF duplicate_count > 0 THEN RAISE EXCEPTION \'대회 후기에 팀당 1건 제약을 걸 수 없어요. (tournament_id, team_id) 충돌 %건. 백필 로직이 예상과 다르게 동작했습니다 — 수동으로 정리한 뒤 마이그레이션을 다시 실행하세요.\', duplicate_count USING ERRCODE = \'23505\'; END IF; CREATE UNIQUE INDEX IF NOT EXISTS "v1_tournament_reviews_tournament_id_team_id_key" ON "v1_tournament_reviews"("tournament_id", "team_id"); END $$',
    reason:
      'The unique index inside this DO block cannot be tripped by an old writer: (tournament_id, team_id) is unique only among non-NULL team_id under standard Postgres NULL-distinct semantics, and the OLD app never writes team_id (the column does not exist in its client), so every review it inserts is NULL-scoped and collision-free. Only the NEW app populates team_id, and it enforces the same one-review-per-team rule. The block also re-verifies zero duplicates BEFORE creating the index and raises 23505 otherwise, so a bad backfill fails loudly instead of silently skipping the constraint. The gate flags it because a DO block is opaque to the additivity parser, not because the index is reachable by legacy writes. Reviewed 2026-08-13.',
  },
  {
    file: 'apps/v1_api/prisma/migrations/20260813070000_v1_tournament_review_team_scope/migration.sql',
    statement: 'DO $$ BEGIN IF NOT EXISTS ( SELECT 1 FROM pg_constraint WHERE conname = \'v1_tournament_reviews_team_id_fkey\' ) THEN ALTER TABLE "v1_tournament_reviews" ADD CONSTRAINT "v1_tournament_reviews_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "v1_teams"("id") ON DELETE RESTRICT ON UPDATE CASCADE; END IF; END $$',
    reason:
      'FK on the same newly-added nullable column, which the additivity rules already treat as safe when written as a bare ALTER TABLE -- it is flagged here only because the idempotency guard wraps it in a DO block the parser cannot see into. Legacy NULL-valued rows bypass the constraint by definition, and the OLD app only ever produces NULL team_id, so no old write can violate it. ON DELETE RESTRICT adds no rolling risk either: V1Team is never physically deleted in this codebase (always deletedAt soft delete) and the sibling FK on v1_tournament_registrations.team_id already uses RESTRICT. Reviewed 2026-08-13.',
  },
  {
    file: 'apps/v1_api/prisma/migrations/20260818090000_v1_tournament_record_disclosure_consent/migration.sql',
    statement: `INSERT INTO "v1_managed_terms_policies" ("id", "code", "name", "is_active", "created_at", "updated_at") VALUES ('f772fb99-2671-4066-8874-54867ce0ecf4', 'tournament_record_disclosure', '대회 경기 기록 공개 동의', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP) ON CONFLICT ("id") DO NOTHING`,
    reason:
      "Seeds a brand-new managed-terms POLICY row (code 'tournament_record_disclosure') that nothing can " +
      "observe on its own: this repo surfaces terms only by walking placement -> policy -> latest published " +
      "document for a context (ManagedTermsRuntimeService.currentTournamentTerms), so a policy with no " +
      "placement is unreachable by every deployed revision, old and new. INSERT only, never UPDATE or " +
      "DELETE, and ON CONFLICT (\"id\") DO NOTHING makes a re-run a no-op. No pre-existing row is touched -- " +
      "in particular tournament_privacy v1.1 is deliberately left alone (this migration names it only in " +
      "comments), so no existing consent is invalidated and no re-consent is triggered. Rolling the app " +
      "back leaves an unread row behind, exactly like a CREATE TABLE. Why it exists: the public record " +
      "screens now show a nickname unless the player opts into real-name display, and that opt-in needs its " +
      "own consent basis -- tournament_privacy lists ten purposes, none of which is publishing match " +
      "records. Reviewed 2026-08-18.",
  },
  {
    file: 'apps/v1_api/prisma/migrations/20260818090000_v1_tournament_record_disclosure_consent/migration.sql',
    statement: `INSERT INTO "v1_managed_terms_documents" ("id", "policy_id", "version", "title", "content", "content_hash", "change_summary", "requires_reconsent", "status", "effective_at", "published_at", "created_at", "updated_at") VALUES ( '86b39028-bd47-4a4e-9c09-6a4c71c34df6', 'f772fb99-2671-4066-8874-54867ce0ecf4', 'v1.1', '대회 경기 기록 공개 동의', $terms$본인은 팀밋 대회 경기 기록(라인업, 득점·어시스트 등 이벤트 기록, MVP 등)에 닉네임 대신 실명이 표시되는 것에 동의할 수 있습니다. 이 동의는 선택 사항이며, 동의하지 않아도 대회 신청 및 참가에는 어떠한 제한도 없습니다. 1. 공개 항목 이름, 등번호, 포지션, 소속 팀명, 경기별 기록(출전·득점·어시스트·경고·퇴장·MVP 등) 2. 공개 목적 대회 경기 기록 및 참가 명단을 팀밋 서비스 내에서 공개 게시하기 위한 목적으로 이용합니다. 3. 공개 위치 팀밋 서비스 내 대회 기록, 순위표, 선수 기록 화면 4. 공개 기간 동의 시점부터 본인이 철회하기 전까지 계속 공개됩니다. 철회 후에는 별도 요청 없이 즉시 닉네임 표시로 전환됩니다. 5. 동의 거부 및 철회 안내 본 동의는 선택 사항입니다. 동의하지 않아도 대회 신청 및 참가에는 제한이 없으며, 이 경우 경기 기록에는 닉네임이 표시됩니다. 이미 동의한 경우에도 마이페이지 > 설정 > 대회 기록 실명 표시에서 언제든지 철회할 수 있습니다. 6. 유의사항 회사는 공개된 경기 기록을 대회 운영, 기록 게시, 서비스 제공 목적 범위 내에서만 사용합니다. 본인은 위 내용을 확인하였으며 대회 경기 기록 공개(실명 표시)에 동의합니다. 회사명: 아이위(IWI) 대표자: 김봉목 이메일: teameetsports@naver.com 시행일: 2026년 8월 18일$terms$, 'b0527fa26264263b1ed78388472df50499c9e2cb0730ff0a3d28e090f278e65a', '대회 경기 기록(라인업/득점/MVP 등)에 실명 표시를 선택적으로 동의받기 위한 신규 정책 최초 발행', true, 'published'::"V1TermsDocumentStatus", '2026-08-18T00:00:00.000Z'::timestamptz, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP ) ON CONFLICT ("id") DO NOTHING`,
    reason:
      "Seeds the single published DOCUMENT (v1.1) of the tournament_record_disclosure policy created one " +
      "statement earlier in this same file, so it inherits that row's reachability argument: a document is " +
      "surfaced only through its policy's placement, leaving it invisible until the third statement lands. " +
      "After that it is read identically by both revisions -- " +
      "apps/v1_api/src/terms/managed-terms-runtime.service.ts is unchanged across this release, so there is " +
      "no version skew in how the row is interpreted. INSERT only with ON CONFLICT (\"id\") DO NOTHING; no " +
      "existing document, content hash, or consent event is modified, so the forced-re-consent path (which " +
      "keys on a policy's document version changing) is never entered. Reviewed 2026-08-18.",
  },
  {
    file: 'apps/v1_api/prisma/migrations/20260818090000_v1_tournament_record_disclosure_consent/migration.sql',
    statement: `INSERT INTO "v1_managed_terms_placements" ("id", "policy_id", "context", "requirement", "display_order", "is_active", "created_at", "updated_at") VALUES ( '7ef702a4-6289-4913-a31a-319de15bebd8', 'f772fb99-2671-4066-8874-54867ce0ecf4', 'tournament_application'::"V1ManagedTermsContext", 'optional'::"V1ManagedTermsRequirement", 4, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP ) ON CONFLICT ("id") DO NOTHING`,
    reason:
      "Seeds the PLACEMENT that makes the two rows above visible in the tournament_application context. " +
      "This is the one statement here an old app instance can actually observe mid-rollout, and it is safe " +
      "in that window precisely because it is optional: both gates in managed-terms-runtime.service.ts that " +
      "can block a user (currentTournamentTerms' readiness check and assertTournamentAcceptances' " +
      "missingRequiredDocumentIds) filter on requirement === 'required', so an optional placement can " +
      "neither reject a registration nor force re-consent. An old instance simply renders one more optional " +
      "checkbox -- it is fully data-driven and already does exactly this for the sibling optional " +
      "tournament_media placement. display_order 4 appends after the four existing placements (0-2 " +
      "required, 3 tournament_media) instead of renumbering any of them, and ON CONFLICT (\"id\") DO NOTHING " +
      "makes a re-run a no-op. The one behavioural gap in a rollback window is that the old submit() does " +
      "not flip V1UserProfile.tournamentRealNameVisible, so a user who ticks the box while rolled back " +
      "stays at the column default of false: they keep being shown by nickname, which is the " +
      "under-disclosure (safe) direction rather than publishing a name nobody asked to publish, and they " +
      "can turn it on themselves at my > settings > tournament real-name once the new build is back. " +
      "Reviewed 2026-08-18.",
  },
  {
    file: 'apps/v1_api/prisma/migrations/20260818120000_v1_league_expand/migration.sql',
    statement: `INSERT INTO "v1_leagues" ( "id", "title", "sport_id", "region_id", "created_by_admin_user_id", "starts_on", "ends_on", "tie_break_json", "state", "created_at", "updated_at" ) SELECT s."id", s."title", s."sport_id", s."region_id", s."created_by_admin_user_id", s."starts_on", s."ends_on", s."tie_break_json", s."state"::text::"V1LeagueState", s."created_at", s."updated_at" FROM "v1_team_match_series" s ON CONFLICT ("id") DO NOTHING`,
    reason:
      "Copies existing rows from v1_team_match_series into the newly created v1_leagues table -- the expand " +
      "half of a two-release rename (2026-08-18 user decision: expand-contract, zero downtime). It writes " +
      "only to a table this same migration creates three statements earlier, so no deployed revision -- old " +
      "or new -- can observe it as a change: the old app has never heard of v1_leagues, and the new app " +
      "finds it already populated. The source table is left completely untouched and keeps serving old " +
      "containers through the rolling window. Row ids are carried over verbatim rather than regenerated, so " +
      "v1_team_matches.series_id and .league_id always point at the same league and no id-mapping table is " +
      "needed. INSERT ... SELECT with ON CONFLICT (\"id\") DO NOTHING, so a re-run is a no-op. Why a straight " +
      "RENAME was rejected instead: deploy-alpha.sh runs prisma migrate deploy (line 246) BEFORE it " +
      "recreates the containers (line 288), with seeds and standings recalculation in between -- renaming " +
      "in place would leave old containers querying a table that no longer exists for that whole span. " +
      "Reviewed 2026-08-18.",
  },
  {
    file: 'apps/v1_api/prisma/migrations/20260818120000_v1_league_expand/migration.sql',
    statement: `INSERT INTO "v1_league_teams" ("id", "league_id", "team_id", "created_at") SELECT t."id", t."series_id", t."team_id", t."created_at" FROM "v1_team_match_series_teams" t ON CONFLICT ("id") DO NOTHING`,
    reason:
      "Same expand-half copy for the join table: v1_team_match_series_teams -> v1_league_teams, into a " +
      "table created by this same migration. Carries ids over verbatim for the same reason as the parent " +
      "copy, and maps the old series_id column onto the new league_id column. The source table is " +
      "untouched. ON CONFLICT (\"id\") DO NOTHING makes a re-run a no-op. Reviewed 2026-08-18.",
  },
  {
    file: 'apps/v1_api/prisma/migrations/20260818120000_v1_league_expand/migration.sql',
    statement: `UPDATE "v1_team_matches" SET "league_id" = "series_id" WHERE "series_id" IS NOT NULL AND "league_id" IS NULL`,
    reason:
      "Backfills the new v1_team_matches.league_id column that this same migration adds, from the existing " +
      "series_id. This is the one statement that touches a pre-existing table, and it is safe in the " +
      "rolling window for two reasons: it only writes the brand-new column (WHERE league_id IS NULL), so no " +
      "column any deployed revision reads is modified, and series_id -- which old containers do read -- is " +
      "left exactly as it was. Since ids were carried over by the two copies above, league_id ends up " +
      "holding the identical value as series_id, so the two columns can never disagree about which league a " +
      "match belongs to during the window. Re-running is a no-op because of the IS NULL guard. The " +
      "contract-phase release drops series_id once no old container remains. Reviewed 2026-08-18.",
  },
  {
    file: 'apps/v1_api/prisma/migrations/20260818160000_v1_team_record_facts_penalty_result/migration.sql',
    statement: 'ALTER TABLE v1_team_record_facts DISABLE TRIGGER v1_block_team_record_fact_mutation',
    reason:
      'Turns off the append-only guard trigger for the duration of THIS migration transaction only; the ' +
      'matching ENABLE runs a few statements later in the same transaction, so a failure rolls the disable ' +
      'back with everything else and no window exists where a running app can mutate the table unguarded ' +
      '(ALTER TABLE takes ACCESS EXCLUSIVE, so concurrent writers are blocked, not merely unguarded). Same ' +
      'device and same reason as 20260813200000_v1_appearance_gate_backfill, which disables ' +
      'v1_guard_result_participant_mutation to backfill the sibling facts table. The gate rejects ALTER ' +
      'TABLE ... DISABLE TRIGGER as a category because it cannot prove additivity, not because this pair is ' +
      'unsafe. Reviewed 2026-08-19.',
  },
  {
    file: 'apps/v1_api/prisma/migrations/20260818160000_v1_team_record_facts_penalty_result/migration.sql',
    statement: 'ALTER TABLE v1_team_record_facts ENABLE TRIGGER v1_block_team_record_fact_mutation',
    reason:
      'Restores the guard disabled above, in the same transaction. Strictly a RE-tightening: it returns the ' +
      'table to exactly the state every deployed revision expects, so neither a rolling deploy nor a ' +
      'rollback can observe a difference. Reviewed 2026-08-19.',
  },
  {
    file: 'apps/v1_api/prisma/migrations/20260818160000_v1_team_record_facts_penalty_result/migration.sql',
    statement:
      "WITH penalty_scores AS ( SELECT trf.id AS fact_id, side.side_key AS team_side_key, COALESCE(rev.score -> 'penalties', rev.score -> 'penalty') AS penalty_json FROM v1_team_record_facts trf JOIN v1_game_result_revisions rev ON rev.id = trf.revision_id JOIN v1_game_sides side ON side.game_id = trf.game_id AND side.team_id = trf.team_id WHERE trf.result = 'DRAWN' ), decided AS ( SELECT fact_id, CASE WHEN team_side_key = 'HOME' THEN (penalty_json ->> 'home')::int ELSE (penalty_json ->> 'away')::int END AS penalties_for, CASE WHEN team_side_key = 'HOME' THEN (penalty_json ->> 'away')::int ELSE (penalty_json ->> 'home')::int END AS penalties_against FROM penalty_scores WHERE penalty_json IS NOT NULL AND jsonb_typeof(penalty_json -> 'home') = 'number' AND jsonb_typeof(penalty_json -> 'away') = 'number' ) UPDATE v1_team_record_facts trf SET result = CASE WHEN decided.penalties_for > decided.penalties_against THEN 'WON' ELSE 'LOST' END FROM decided WHERE trf.id = decided.fact_id AND decided.penalties_for <> decided.penalties_against",
    reason:
      'Corrects rows that were recorded wrong: a knockout decided on penalties was stored as DRAWN because ' +
      'the projection only looked at the regulation score (production: a final at 1:1 with penalties 2:3 ' +
      'showed "draw" for BOTH teams). Rolling-deploy safe in both directions. Old instances only ever ' +
      'INSERT into this table (GameResultOfficialFactsService.project, ON CONFLICT DO NOTHING) — they never ' +
      'UPDATE or DELETE a row, so this cannot race a writer. On the read side both old and new code render ' +
      'the same column as 승/무/패; the corrected value is the factually right one, so a rollback leaves ' +
      'the data MORE accurate than before, not broken. The one cosmetic difference while rolled back: the ' +
      'old UI has no "승부차기 N-M" line, so such a row reads as "승" next to a 1:1 scoreline without the ' +
      'explanation — a missing annotation, not a wrong result, and it disappears once rolled forward again. ' +
      'goals_for/goals_against are deliberately untouched (regulation score is the record). Re-running is a ' +
      "no-op: the WHERE clause only selects result = 'DRAWN', which an already-corrected row no longer is. " +
      'The gate rejects UPDATE as a category because it cannot prove additivity. Reviewed 2026-08-19.',
  },
  {
    file: 'apps/v1_api/prisma/migrations/20260819100000_v1_league_contract/migration.sql',
    statement: `ALTER TABLE "v1_team_matches" DROP CONSTRAINT IF EXISTS "v1_team_matches_series_fk"`,
    reason:
      "This is the contract half of the two-release league rename whose expand half shipped in " +
      "20260818120000_v1_league_expand (2026-08-18 user decision: expand-contract, zero downtime). The gate " +
      "rejects it because dropping is never provably additive, which is exactly right for a rename done in " +
      "ONE release -- deploy-alpha.sh runs prisma migrate deploy (line 246) BEFORE it recreates containers " +
      "(line 289), so a same-release drop would leave old containers reading a column that no longer exists " +
      "for that whole span. That is not the situation here: the expand release is already deployed and " +
      "every running container reads only the new names. Verified by exhaustive grep on dev before writing " +
      "this migration -- raw SQL referencing v1_team_match_series or team_match.series_id: 0; Prisma code " +
      "READING the legacy models: 0; tests using them: 0. The only remaining references were the " +
      "expand-phase dual writes, removed in this same release. Drops the FK first because the column it " +
      "constrains cannot be dropped while it exists. Removing a constraint only RELAXES the schema, so no " +
      "running instance can be tripped by it. Reviewed 2026-08-19.",
  },
  {
    file: 'apps/v1_api/prisma/migrations/20260819100000_v1_league_contract/migration.sql',
    statement: `DROP INDEX IF EXISTS "v1_team_matches_series_start_at_idx"`,
    reason:
      "This is the contract half of the two-release league rename whose expand half shipped in " +
      "20260818120000_v1_league_expand (2026-08-18 user decision: expand-contract, zero downtime). The gate " +
      "rejects it because dropping is never provably additive, which is exactly right for a rename done in " +
      "ONE release -- deploy-alpha.sh runs prisma migrate deploy (line 246) BEFORE it recreates containers " +
      "(line 289), so a same-release drop would leave old containers reading a column that no longer exists " +
      "for that whole span. That is not the situation here: the expand release is already deployed and " +
      "every running container reads only the new names. Verified by exhaustive grep on dev before writing " +
      "this migration -- raw SQL referencing v1_team_match_series or team_match.series_id: 0; Prisma code " +
      "READING the legacy models: 0; tests using them: 0. The only remaining references were the " +
      "expand-phase dual writes, removed in this same release. Drops the index on (series_id, start_at). An " +
      "index is pure read acceleration -- no query depends on it for correctness, and nothing reads " +
      "series_id any more. Reviewed 2026-08-19.",
  },
  {
    file: 'apps/v1_api/prisma/migrations/20260819100000_v1_league_contract/migration.sql',
    statement: `ALTER TABLE "v1_team_matches" DROP COLUMN IF EXISTS "series_id"`,
    reason:
      "This is the contract half of the two-release league rename whose expand half shipped in " +
      "20260818120000_v1_league_expand (2026-08-18 user decision: expand-contract, zero downtime). The gate " +
      "rejects it because dropping is never provably additive, which is exactly right for a rename done in " +
      "ONE release -- deploy-alpha.sh runs prisma migrate deploy (line 246) BEFORE it recreates containers " +
      "(line 289), so a same-release drop would leave old containers reading a column that no longer exists " +
      "for that whole span. That is not the situation here: the expand release is already deployed and " +
      "every running container reads only the new names. Verified by exhaustive grep on dev before writing " +
      "this migration -- raw SQL referencing v1_team_match_series or team_match.series_id: 0; Prisma code " +
      "READING the legacy models: 0; tests using them: 0. The only remaining references were the " +
      "expand-phase dual writes, removed in this same release. Drops v1_team_matches.series_id. Its data is " +
      "not lost: the expand migration copied it into league_id carrying the SAME ids, and every write since " +
      "then set both columns to the same value (the dual write removed in this release), so league_id is a " +
      "complete and identical replacement. Reviewed 2026-08-19.",
  },
  {
    file: 'apps/v1_api/prisma/migrations/20260819100000_v1_league_contract/migration.sql',
    statement: `DROP TABLE IF EXISTS "v1_team_match_series_teams"`,
    reason:
      "This is the contract half of the two-release league rename whose expand half shipped in " +
      "20260818120000_v1_league_expand (2026-08-18 user decision: expand-contract, zero downtime). The gate " +
      "rejects it because dropping is never provably additive, which is exactly right for a rename done in " +
      "ONE release -- deploy-alpha.sh runs prisma migrate deploy (line 246) BEFORE it recreates containers " +
      "(line 289), so a same-release drop would leave old containers reading a column that no longer exists " +
      "for that whole span. That is not the situation here: the expand release is already deployed and " +
      "every running container reads only the new names. Verified by exhaustive grep on dev before writing " +
      "this migration -- raw SQL referencing v1_team_match_series or team_match.series_id: 0; Prisma code " +
      "READING the legacy models: 0; tests using them: 0. The only remaining references were the " +
      "expand-phase dual writes, removed in this same release. Drops the join table. Dropped before its " +
      "parent because it holds the FK pointing at it. Its rows were copied id-for-id into v1_league_teams " +
      "by the expand migration. Reviewed 2026-08-19.",
  },
  {
    file: 'apps/v1_api/prisma/migrations/20260819100000_v1_league_contract/migration.sql',
    statement: `DROP TABLE IF EXISTS "v1_team_match_series"`,
    reason:
      "This is the contract half of the two-release league rename whose expand half shipped in " +
      "20260818120000_v1_league_expand (2026-08-18 user decision: expand-contract, zero downtime). The gate " +
      "rejects it because dropping is never provably additive, which is exactly right for a rename done in " +
      "ONE release -- deploy-alpha.sh runs prisma migrate deploy (line 246) BEFORE it recreates containers " +
      "(line 289), so a same-release drop would leave old containers reading a column that no longer exists " +
      "for that whole span. That is not the situation here: the expand release is already deployed and " +
      "every running container reads only the new names. Verified by exhaustive grep on dev before writing " +
      "this migration -- raw SQL referencing v1_team_match_series or team_match.series_id: 0; Prisma code " +
      "READING the legacy models: 0; tests using them: 0. The only remaining references were the " +
      "expand-phase dual writes, removed in this same release. Drops the legacy league table. Its rows were " +
      "copied id-for-id into v1_leagues by the expand migration and kept in sync afterwards by " +
      "mirrorLeagueToLegacy, so what is dropped here is a mirror, not an original. Reviewed 2026-08-19.",
  },
  {
    file: 'apps/v1_api/prisma/migrations/20260819100000_v1_league_contract/migration.sql',
    statement: `DROP TYPE IF EXISTS "V1TeamMatchSeriesState"`,
    reason:
      "This is the contract half of the two-release league rename whose expand half shipped in " +
      "20260818120000_v1_league_expand (2026-08-18 user decision: expand-contract, zero downtime). The gate " +
      "rejects it because dropping is never provably additive, which is exactly right for a rename done in " +
      "ONE release -- deploy-alpha.sh runs prisma migrate deploy (line 246) BEFORE it recreates containers " +
      "(line 289), so a same-release drop would leave old containers reading a column that no longer exists " +
      "for that whole span. That is not the situation here: the expand release is already deployed and " +
      "every running container reads only the new names. Verified by exhaustive grep on dev before writing " +
      "this migration -- raw SQL referencing v1_team_match_series or team_match.series_id: 0; Prisma code " +
      "READING the legacy models: 0; tests using them: 0. The only remaining references were the " +
      "expand-phase dual writes, removed in this same release. Drops the now-unreferenced enum type. Its " +
      "only users were the two tables dropped just above, so this cannot affect anything still in the " +
      "schema. Reviewed 2026-08-19.",
  },
  // ── PR #627 v1_team_contacts (2026-08-21) ───────────────────────────────
  // 링크 대상 CHECK 제약에 새 컬럼을 편입하는 DROP+재생성 쌍의 앞 절반.
  {
    file: 'apps/v1_api/prisma/migrations/20260821000000_v1_team_contacts/migration.sql',
    statement: `ALTER TABLE "v1_chat_rooms" DROP CONSTRAINT IF EXISTS "v1_chat_rooms_exactly_one_target_check"`,
    reason:
      'v1_chat_rooms 의 "링크 대상은 정확히 하나" CHECK 를 team_contact_id 까지 포함하도록 넓히는 ' +
      'DROP + 즉시 재생성 쌍의 앞 절반이다. 게이트가 막는 이유는 DROP 이 결코 provably additive 하지 ' +
      '않기 때문인데, 실제로 일어나는 일은 제약의 **완화**다: 새 술어는 ' +
      '(match_id) + (team_id) + (team_match_id) + (team_contact_id) = 1 로, 기존 3개 술어를 만족하는 ' +
      '모든 행이 새 술어도 그대로 만족한다(네 번째 항이 0 이라 합이 변하지 않는다). ' +
      '롤링 배포 양방향 검증: (1) 구 인스턴스는 team_contact_id 를 아는 코드가 없어 match/team/team_match ' +
      '방만 쓰는데 그 write 는 새 제약에서도 합=1 이라 거부되지 않는다. (2) 신 인스턴스가 만드는 ' +
      'team_contact 방은 구 제약에서 합=0 으로 거부되므로, 이 마이그레이션이 신 코드보다 먼저 도는 ' +
      '기존 배포 순서(deploy-alpha.sh 가 migrate deploy 를 컨테이너 재생성보다 먼저 실행)를 그대로 전제한다. ' +
      '(3) 롤백 시 구 앱은 team_contact 행을 읽지도 쓰지도 않으므로 영향이 없다. ' +
      'DROP 과 ADD 가 같은 migration.sql 안에 있어 제약 없는 창이 커밋 밖으로 노출되지 않는다. ' +
      '같은 테이블에 team_id 를 추가했을 때도 동일한 DROP+재생성을 했다 ' +
      '(20260630000000_v1_chat_room_team_target_constraint). Reviewed 2026-08-21.',
  },
  {
    file: 'apps/v1_api/prisma/migrations/20260821000000_v1_team_contacts/migration.sql',
    statement:
      `ALTER TABLE "v1_chat_rooms" ADD CONSTRAINT "v1_chat_rooms_exactly_one_target_check" ` +
      `CHECK ( ( ("match_id" IS NOT NULL)::int + ("team_id" IS NOT NULL)::int ` +
      `+ ("team_match_id" IS NOT NULL)::int + ("team_contact_id" IS NOT NULL)::int ) = 1 )`,
    reason:
      '위 DROP 의 짝 — 같은 이름의 제약을 team_contact_id 를 포함한 형태로 되돌려 놓는다. ' +
      '게이트가 ADD CONSTRAINT 를 막는 이유는 새 제약이 기존 행을 거부할 수 있어 provably additive 가 ' +
      '아니기 때문인데, 여기서는 그 위험이 구조적으로 없다: 새 술어는 직전 술어에 ' +
      '`+ ("team_contact_id" IS NOT NULL)::int` 항 하나만 더한 것이고, 이 마이그레이션 이전에는 ' +
      '그 컬럼 자체가 존재하지 않았으므로 모든 기존 행에서 그 항은 0 이다. 따라서 합이 변하지 않아 ' +
      '**기존 제약을 만족하던 모든 행이 새 제약도 만족한다** — ADD 시점의 검증이 실패할 수 없다. ' +
      '같은 이유로 구 인스턴스의 write(match/team/team_match 중 하나만 채움)도 새 제약을 통과한다. ' +
      '즉 이 ADD 는 스키마를 조이는 것이 아니라 직전 DROP 이 만든 공백을 **더 느슨한 형태로** 메우는 ' +
      '것이고, 둘이 같은 migration.sql 에 있어 제약 없는 창이 커밋 밖으로 노출되지 않는다. ' +
      'Reviewed 2026-08-21.',
  },
  {
    file: 'apps/v1_api/prisma/migrations/20260824100100_v1_inquiry_reported_team_backfill/migration.sql',
    statement:
      'UPDATE "v1_inquiries" i SET "reported_team_id" = sub.reported_team_id FROM ( SELECT i2."id" AS id, CASE WHEN EXISTS (SELECT 1 FROM "v1_team_memberships" m WHERE m."team_id" = c."from_team_id" AND m."user_id" = i2."user_id" AND m."status" = \'active\') THEN c."to_team_id" WHEN EXISTS (SELECT 1 FROM "v1_team_memberships" m WHERE m."team_id" = c."to_team_id" AND m."user_id" = i2."user_id" AND m."status" = \'active\') THEN c."from_team_id" ELSE NULL END AS reported_team_id FROM "v1_inquiries" i2 JOIN "v1_team_contacts" c ON c."id" = i2."related_id" WHERE i2."related_type" = \'team_contact\' AND i2."category" = \'report\' AND i2."user_id" IS NOT NULL ) sub WHERE i."id" = sub.id AND sub.reported_team_id IS NOT NULL',
    reason:
      'Backfills only the newly introduced nullable reported_team_id. It reads existing rows but writes no pre-existing column, so a rolling deploy running the old code sees an unchanged schema surface. Rollback is DROP COLUMN, which the preceding additive migration owns. Rows whose reporter has no active membership on either side are intentionally left NULL rather than guessed.',
  },
  {
    file: 'apps/v1_api/prisma/migrations/20260831090000_android_privacy_policy_v12/migration.sql',
    statement: String.raw`INSERT INTO "v1_managed_terms_documents" (
  "id",
  "policy_id",
  "version",
  "title",
  "subtitle",
  "content",
  "content_hash",
  "change_summary",
  "requires_reconsent",
  "status",
  "effective_at",
  "published_at",
  "supersedes_document_id",
  "created_at",
  "updated_at"
)
SELECT
  'a1130000-0000-4000-8000-000000000004',
  "policy_id",
  'v1.2',
  '개인정보처리방침',
  '회원가입 및 서비스 이용에 필요한 개인정보 수집·이용 동의예요.',
  regexp_replace("content", E'\n시행일: 2026년 7월 1일$', '') || $android_privacy$

11. Android 앱에서의 개인정보 처리

Android 앱은 teameet.co.kr 서비스를 WebView로 제공하며 로그인 세션을 위한 쿠키와 서비스 이용 기록을 처리합니다.

이용자가 앱에서 알림 수신에 명시적으로 동의하면 Firebase Cloud Messaging 알림 전송을 위해 앱 설치 식별자, FCM 토큰, 앱 버전, 기기 제조사·모델 정보를 처리합니다. 알림 동의를 철회하거나 로그아웃하면 해당 설치의 푸시 등록을 해제하고 토큰 삭제를 요청합니다. Firebase Cloud Messaging 제공 과정에서는 Google이 수탁자로서 관련 정보를 처리할 수 있습니다.

이용자가 현재 위치 기능을 직접 실행한 경우에만 Android의 대략적 위치 권한을 요청합니다. 제공된 좌표는 가까운 지역을 확인하기 위해 회사 서버로 전송되고, 현재 날씨 제공을 위해 Open-Meteo에 전송될 수 있습니다. 위치 권한을 거부해도 위치 기반 편의 기능을 제외한 서비스는 이용할 수 있습니다.

사진·파일은 이용자가 파일 선택기를 직접 실행하고 제출한 경우에만 업로드됩니다. 앱은 기기 저장소 전체를 조회하는 권한을 요청하지 않습니다.

계정 삭제는 앱의 설정 > 회원 탈퇴에서 직접 진행하거나 https://teameet.co.kr/account-deletion 에서 요청할 수 있습니다. 법령상 보관 의무가 있는 정보를 제외한 계정 연결 정보는 처리 목적이 끝난 뒤 파기합니다.

시행일: 2026년 7월 1일
최종 변경일: 2026년 8월 31일$android_privacy$,
  '8b157cae4348c80f0a185a555b29666c16a5122e516b0f8f17dcc0e55457f8a9',
  'Android 앱의 WebView, FCM, 대략적 위치, 파일 선택 및 계정 삭제 처리 기준 추가',
  false,
  'published'::"V1TermsDocumentStatus",
  '2026-08-31T00:00:00.000Z'::timestamptz,
  CURRENT_TIMESTAMP,
  "id",
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
FROM "v1_managed_terms_documents"
WHERE "id" = 'a1110000-0000-4000-8000-000000000004'
ON CONFLICT ("policy_id", "version") DO NOTHING`,
    reason:
      'Publishes one immutable v1.2 privacy document derived from the retained v1.1 row. It inserts a new version only, uses ON CONFLICT (policy_id, version) DO NOTHING, and never updates or deletes legal history. requires_reconsent=false means old and new app instances do not block existing users during a rolling deploy; older code can render the same managed-terms shape and safely ignores the Android-specific appendix on rollback. Reviewed 2026-08-31 for PR #838.',
  },
  {
    file: 'apps/v1_api/prisma/migrations/20260831090000_android_privacy_policy_v12/migration.sql',
    statement: String.raw`DO $privacy_v12_guard$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM "v1_managed_terms_documents" AS candidate
    INNER JOIN "v1_managed_terms_documents" AS baseline
      ON baseline."id" = 'a1110000-0000-4000-8000-000000000004'
    WHERE candidate."id" = 'a1130000-0000-4000-8000-000000000004'
      AND candidate."policy_id" = baseline."policy_id"
      AND candidate."version" = 'v1.2'
      AND candidate."content_hash" = '8b157cae4348c80f0a185a555b29666c16a5122e516b0f8f17dcc0e55457f8a9'
      AND md5(candidate."content") = 'd31b4d3136f443697c08b4f987a69f2d'
      AND candidate."requires_reconsent" = false
      AND candidate."status" = 'published'::"V1TermsDocumentStatus"
      AND candidate."effective_at" = '2026-08-31T00:00:00.000Z'::timestamptz
      AND candidate."supersedes_document_id" = baseline."id"
  ) THEN
    RAISE EXCEPTION 'canonical Android privacy policy v1.2 was not materialized'
      USING ERRCODE = '23514';
  END IF;
END
$privacy_v12_guard$`,
    reason:
      'Read-only postcondition guard for the immutable v1.2 insert above. It mutates no row or schema: the block only verifies the retained baseline and exact canonical candidate identity, metadata, SHA-256 field, and independently computed content digest, then aborts the migration with SQLSTATE 23514 instead of recording a silent no-op. Reviewed 2026-08-31 for PR #838 remediation.',
  },

  {
    file: "apps/v1_api/prisma/migrations/20260911090000_retire_tournament_fixture_tables/migration.sql",
    statement: "SET LOCAL lock_timeout = '5s'",
    reason:
      "Session-scoped statement timeout for the DDL below. It takes no lock itself and is automatically cleared at COMMIT/ROLLBACK; it changes no schema or data.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260911090000_retire_tournament_fixture_tables/migration.sql",
    statement: "CREATE FUNCTION pg_temp.task168_stable_json(value JSONB) RETURNS TEXT LANGUAGE plpgsql IMMUTABLE STRICT AS $$ DECLARE serialized TEXT; BEGIN CASE jsonb_typeof(value) WHEN 'object' THEN SELECT '{' || COALESCE(string_agg(to_jsonb(key)::text || ':' || pg_temp.task168_stable_json(val), ',' ORDER BY key COLLATE \"C\"), '') || '}' INTO serialized FROM jsonb_each(value) AS item(key,val); WHEN 'array' THEN SELECT '[' || COALESCE(string_agg(pg_temp.task168_stable_json(val), ',' ORDER BY ordinal), '') || ']' INTO serialized FROM jsonb_array_elements(value) WITH ORDINALITY AS item(val,ordinal); WHEN 'number' THEN serialized := trim_scale((value #>> '{}')::numeric)::text; ELSE serialized := value::text; END CASE; RETURN serialized; END $$",
    reason:
      "Creates a connection-local helper in the pg_temp schema, used only by the precondition block immediately below to compute a canonical JSON digest for existing rows. It is not a persistent database object and no application code can reference it.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260911090000_retire_tournament_fixture_tables/migration.sql",
    statement: "DO $$ DECLARE processing_jobs BIGINT; legacy_game_links BIGINT; legacy_staff_links BIGINT; legacy_audit_links BIGINT; fixture_errors BIGINT; result_errors BIGINT; goal_errors BIGINT; video_errors BIGINT; edge_errors BIGINT; retired_write_seals BIGINT; retired_row_seals BIGINT; retired_link_seals BIGINT; retired_tables BIGINT; canonical_game_errors BIGINT; missing_tournament_details BIGINT; orphan_tournament_details BIGINT; lineage_errors BIGINT; advancement_errors BIGINT; cutover_epoch_count BIGINT; append_only_trigger_count BIGINT; lineage_append_only_trigger_count BIGINT; legacy_evidence_rows BIGINT; constraint_errors BIGINT; BEGIN LOCK TABLE \"v1_outbox_events\", \"v1_games\", \"v1_tournament_staff_fixture_scopes\", \"v1_operation_audits\", \"v1_tournament_fixtures\", \"v1_tournament_fixture_results\", \"v1_tournament_fixture_goals\", \"v1_tournament_fixture_videos\", \"v1_tournament_fixture_advancement_edges\", \"v1_team_matches\", \"v1_tournament_match_details\", \"v1_tournament_match_advancement_edges\", \"v1_team_match_videos\", \"v1_tournament_result_lineages\", \"v1_game_cutover_epochs\", \"v1_game_result_revisions\", \"v1_game_events\", \"v1_game_official_facts\", \"v1_game_official_result_cache\", \"v1_game_sides\", \"v1_tournaments\", \"v1_tournament_registrations\" IN ACCESS EXCLUSIVE MODE; SELECT count(*) INTO processing_jobs FROM \"v1_outbox_events\" WHERE \"status\"::text = 'PROCESSING'; IF processing_jobs <> 0 THEN RAISE EXCEPTION 'RETIREMENT_PRECONDITION_FAILED processing_outbox=%', processing_jobs USING ERRCODE = '55000'; END IF; SELECT count(*) INTO cutover_epoch_count FROM \"v1_game_cutover_epochs\" WHERE \"write_mode\"::text <> 'new'; IF cutover_epoch_count <> 0 THEN RAISE EXCEPTION 'RETIREMENT_PRECONDITION_FAILED noncanonical_game_cutover_epochs=%', cutover_epoch_count USING ERRCODE = '55000'; END IF; SELECT count(*) INTO retired_tables FROM (VALUES ('v1_tournament_fixtures'), ('v1_tournament_fixture_results'), ('v1_tournament_fixture_goals'), ('v1_tournament_fixture_videos'), ('v1_tournament_fixture_advancement_edges') ) AS wanted(table_name) WHERE to_regclass(wanted.table_name) IS NOT NULL; IF retired_tables <> 5 THEN RAISE EXCEPTION 'RETIREMENT_PRECONDITION_FAILED legacy_tables=%', retired_tables USING ERRCODE = '55000'; END IF; SELECT count(*) INTO retired_write_seals FROM pg_trigger t WHERE t.tgname = 'v1_tournament_fixture_retired_write' AND t.tgfoid = to_regprocedure('v1_reject_retired_tournament_fixture_write()') AND t.tgenabled = 'A' AND t.tgtype::int = 62 AND NOT t.tgisinternal AND t.tgrelid IN ( 'v1_tournament_fixtures'::regclass, 'v1_tournament_fixture_results'::regclass, 'v1_tournament_fixture_goals'::regclass, 'v1_tournament_fixture_videos'::regclass, 'v1_tournament_fixture_advancement_edges'::regclass ); SELECT count(*) INTO retired_row_seals FROM pg_trigger t WHERE t.tgname = 'v1_tournament_fixture_retired_row_write' AND t.tgfoid = to_regprocedure('v1_reject_retired_tournament_fixture_write()') AND t.tgenabled = 'A' AND t.tgtype::int = 27 AND NOT t.tgisinternal AND t.tgrelid IN ( 'v1_tournament_fixtures'::regclass, 'v1_tournament_fixture_results'::regclass, 'v1_tournament_fixture_goals'::regclass, 'v1_tournament_fixture_videos'::regclass, 'v1_tournament_fixture_advancement_edges'::regclass ); SELECT count(*) INTO retired_link_seals FROM pg_trigger t WHERE t.tgname = 'v1_000_tournament_fixture_retired_link' AND t.tgfoid = to_regprocedure('v1_reject_retired_tournament_fixture_link()') AND t.tgenabled = 'A' AND t.tgtype::int = 23 AND NOT t.tgisinternal AND t.tgrelid IN ( 'v1_games'::regclass, 'v1_tournament_staff_fixture_scopes'::regclass, 'v1_operation_audits'::regclass ); SELECT count(*) INTO append_only_trigger_count FROM pg_trigger t WHERE t.tgname = 'v1_operation_audits_append_only' AND t.tgfoid = to_regprocedure('v1_reject_operation_audit_mutation()') AND t.tgenabled = 'O' AND NOT t.tgisinternal AND t.tgrelid = 'v1_operation_audits'::regclass; SELECT count(*) INTO lineage_append_only_trigger_count FROM pg_trigger t WHERE t.tgname = 'v1_tournament_result_lineage_append_only' AND t.tgfoid = to_regprocedure('v1_block_tournament_result_lineage_mutation()') AND t.tgenabled IN ('O','A') AND t.tgtype::int = 27 AND NOT t.tgisinternal AND t.tgrelid = 'v1_tournament_result_lineages'::regclass; SELECT (SELECT count(*) FROM v1_tournament_fixtures) + (SELECT count(*) FROM v1_tournament_fixture_results) + (SELECT count(*) FROM v1_tournament_fixture_goals) + (SELECT count(*) FROM v1_tournament_fixture_videos) + (SELECT count(*) FROM v1_tournament_fixture_advancement_edges) + (SELECT count(*) FROM v1_games WHERE tournament_fixture_id IS NOT NULL OR source_type::text = 'TOURNAMENT_FIXTURE') + (SELECT count(*) FROM v1_tournament_staff_fixture_scopes WHERE fixture_id IS NOT NULL) + (SELECT count(*) FROM v1_operation_audits WHERE fixture_id IS NOT NULL) + (SELECT count(*) FROM v1_tournament_result_lineages) INTO legacy_evidence_rows; IF (legacy_evidence_rows > 0 AND (retired_write_seals <> 5 OR retired_row_seals <> 5 OR retired_link_seals <> 3)) OR append_only_trigger_count <> 1 OR lineage_append_only_trigger_count <> 1 THEN RAISE EXCEPTION 'RETIREMENT_PRECONDITION_FAILED seals=write:% row:% link:% audit:%', retired_write_seals, retired_row_seals, retired_link_seals, append_only_trigger_count USING ERRCODE = '55000'; END IF; SELECT count(*) INTO legacy_game_links FROM \"v1_games\" WHERE \"source_type\"::text = 'TOURNAMENT_FIXTURE' OR \"tournament_fixture_id\" IS NOT NULL; SELECT count(*) INTO legacy_staff_links FROM \"v1_tournament_staff_fixture_scopes\" WHERE \"fixture_id\" IS NOT NULL; SELECT count(*) INTO legacy_audit_links FROM \"v1_operation_audits\" WHERE \"fixture_id\" IS NOT NULL; IF legacy_game_links <> 0 OR legacy_staff_links <> 0 OR legacy_audit_links <> 0 THEN RAISE EXCEPTION 'RETIREMENT_PRECONDITION_FAILED legacy_links games:% staff:% audits:%', legacy_game_links, legacy_staff_links, legacy_audit_links USING ERRCODE = '55000'; END IF; SELECT count(*) INTO fixture_errors FROM \"v1_tournament_fixtures\" f JOIN v1_tournaments tournament ON tournament.id = f.tournament_id LEFT JOIN v1_tournament_registrations home_registration ON home_registration.id = f.home_registration_id LEFT JOIN v1_tournament_registrations away_registration ON away_registration.id = f.away_registration_id WHERE NOT EXISTS ( SELECT 1 FROM \"v1_team_matches\" tm WHERE tm.\"id\" = f.\"id\" AND tm.\"tournament_id\" = f.\"tournament_id\" AND tm.league_id IS NULL AND tm.sport_id = tournament.sport_id AND tm.field_id IS NOT DISTINCT FROM f.field_id AND tm.start_at IS NOT DISTINCT FROM f.scheduled_at AND tm.place_name IS NOT DISTINCT FROM f.venue AND tm.status::text = CASE f.status::text WHEN 'completed' THEN 'completed' WHEN 'cancelled' THEN 'cancelled' ELSE 'matched' END AND tm.host_team_id IS NOT DISTINCT FROM COALESCE( (SELECT side.team_id FROM v1_game_sides side JOIN v1_games game ON game.id=side.game_id WHERE game.team_match_id=f.id AND side.side_key::text='HOME'), home_registration.team_id) AND tm.approved_applicant_team_id IS NOT DISTINCT FROM COALESCE( (SELECT side.team_id FROM v1_game_sides side JOIN v1_games game ON game.id=side.game_id WHERE game.team_match_id=f.id AND side.side_key::text='AWAY'), away_registration.team_id) AND tm.competition_config_version_id = COALESCE(f.competition_config_version_id, (SELECT game.competition_config_version_id FROM v1_games game WHERE game.team_match_id=f.id)) ) OR NOT EXISTS ( SELECT 1 FROM \"v1_tournament_match_details\" d WHERE d.\"team_match_id\" = f.\"id\" AND d.\"tournament_id\" = f.\"tournament_id\" AND d.group_id IS NOT DISTINCT FROM f.group_id AND d.round = f.round AND d.fixture_number = f.fixture_number AND d.leg_number = f.leg_number AND d.parent_team_match_id IS NOT DISTINCT FROM f.parent_fixture_id AND d.home_registration_id IS NOT DISTINCT FROM f.home_registration_id AND d.away_registration_id IS NOT DISTINCT FROM f.away_registration_id ) OR NOT EXISTS ( SELECT 1 FROM \"v1_games\" g WHERE g.\"team_match_id\" = f.\"id\" AND g.\"source_type\"::text = 'TEAM_MATCH' AND g.competition_config_version_id = (SELECT tm.competition_config_version_id FROM v1_team_matches tm WHERE tm.id=f.id) ); SELECT count(*) INTO result_errors FROM \"v1_tournament_fixture_results\" r JOIN \"v1_tournament_fixtures\" f ON f.\"id\" = r.\"fixture_id\" WHERE NOT EXISTS ( SELECT 1 FROM \"v1_tournament_result_lineages\" l WHERE l.\"original_result_id\" = r.\"id\" AND l.\"original_fixture_id\" = r.\"fixture_id\" AND l.\"team_match_id\" = r.\"fixture_id\" AND l.\"tournament_id\" = f.\"tournament_id\" AND l.\"home_score\" = r.\"home_score\" AND l.\"away_score\" = r.\"away_score\" AND l.\"has_penalty\" = r.\"has_penalty\" AND l.\"home_penalty_score\" IS NOT DISTINCT FROM r.\"home_penalty_score\" AND l.\"away_penalty_score\" IS NOT DISTINCT FROM r.\"away_penalty_score\" AND l.\"note\" IS NOT DISTINCT FROM r.\"note\" AND l.\"original_recorded_at\" = r.\"recorded_at\" AND l.\"original_created_at\" = r.\"created_at\" AND l.\"original_updated_at\" = r.\"updated_at\" AND EXISTS ( SELECT 1 FROM \"v1_game_result_revisions\" rev WHERE rev.\"game_id\" = l.\"game_id\" AND rev.\"id\" = l.\"official_revision_id\" AND rev.\"state\"::text = 'OFFICIAL' AND COALESCE(NULLIF(rev.score->'home','null'::jsonb),rev.score->'regulation'->'home') = l.official_score->'home' AND COALESCE(NULLIF(rev.score->'away','null'::jsonb),rev.score->'regulation'->'away') = l.official_score->'away' AND COALESCE(NULLIF(rev.score->'penalties','null'::jsonb),NULLIF(rev.score->'penalty','null'::jsonb)) IS NOT DISTINCT FROM NULLIF(l.official_score->'penalties','null'::jsonb) AND rev.\"events_hash\" = l.\"official_events_hash\" ) AND l.\"recorded_by_admin_user_id\" IS NOT DISTINCT FROM r.\"recorded_by_admin_user_id\" AND l.\"original_fixture_tournament_id\" = f.\"tournament_id\" AND l.\"snapshot_hash\" = encode(sha256(convert_to(pg_temp.task168_stable_json(l.\"snapshot\"), 'UTF8')), 'hex') AND l.\"official_score_hash\" = encode(sha256(convert_to(pg_temp.task168_stable_json(l.\"official_score\"), 'UTF8')), 'hex') AND l.\"snapshot\" - 'parity' = jsonb_build_object( 'originalResultId', r.\"id\", 'originalFixtureId', r.\"fixture_id\", 'originalFixtureTournamentId', f.\"tournament_id\", 'homeScore', r.\"home_score\", 'awayScore', r.\"away_score\", 'hasPenalty', r.\"has_penalty\", 'homePenaltyScore', r.\"home_penalty_score\", 'awayPenaltyScore', r.\"away_penalty_score\", 'note', r.\"note\", 'recordedByAdminUserId', r.\"recorded_by_admin_user_id\", 'recordedAt', to_char(r.\"recorded_at\" AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"'), 'createdAt', to_char(r.\"created_at\" AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"'), 'updatedAt', to_char(r.\"updated_at\" AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"'), 'goals', COALESCE((SELECT jsonb_agg(jsonb_build_object( 'id', goal.id, 'team', goal.team::text, 'playerId', goal.player_id, 'playerName', goal.player_name, 'minute', goal.minute, 'createdAt', to_char(goal.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') ) ORDER BY goal.created_at, goal.id COLLATE \"C\") FROM v1_tournament_fixture_goals goal WHERE goal.fixture_result_id = r.id), '[]'::jsonb), 'officialScore', l.official_score, 'officialEventsHash', l.official_events_hash, 'canonicalGoalEvents', (SELECT rev.goal_events FROM v1_game_result_revisions rev WHERE rev.id = l.official_revision_id) ) AND l.snapshot->'parity'->>'method' = 'SCORE_AND_LOSSLESS_GOAL_MULTIMAP' AND l.snapshot->'parity'->'matchedCandidateIds' = jsonb_build_array(l.official_revision_id) AND l.snapshot->'parity'->>'source' IN ('GOAL_EVENTS','FROZEN_FIXTURE_SCORE','EXPLICIT_IMPORT_ORIGIN') ); SELECT count(*) INTO goal_errors FROM \"v1_tournament_fixture_goals\" g JOIN \"v1_tournament_fixture_results\" r ON r.\"id\" = g.\"fixture_result_id\" WHERE NOT EXISTS ( SELECT 1 FROM \"v1_tournament_result_lineages\" l WHERE l.\"original_result_id\" = r.\"id\" AND EXISTS (SELECT 1 FROM jsonb_array_elements(l.snapshot->'goals') AS item(goal) WHERE goal->>'id' = g.id AND goal->>'team' = g.team::text AND goal->>'playerId' IS NOT DISTINCT FROM g.player_id AND goal->>'playerName' = g.player_name AND (goal->>'minute')::integer IS NOT DISTINCT FROM g.minute AND (goal->>'createdAt')::timestamptz IS NOT DISTINCT FROM g.created_at AT TIME ZONE 'UTC') ); SELECT count(*) INTO video_errors FROM \"v1_tournament_fixture_videos\" v JOIN \"v1_tournament_fixtures\" f ON f.\"id\" = v.\"fixture_id\" WHERE NOT EXISTS ( SELECT 1 FROM \"v1_team_match_videos\" cv WHERE cv.\"id\" = v.\"id\" AND cv.\"team_match_id\" = f.\"id\" AND cv.\"title\" IS NOT DISTINCT FROM v.\"title\" AND cv.\"url\" = v.\"url\" AND cv.\"sort_order\" = v.\"sort_order\" AND cv.\"created_at\" = v.\"created_at\" ); SELECT count(*) INTO edge_errors FROM \"v1_tournament_fixture_advancement_edges\" e WHERE NOT EXISTS ( SELECT 1 FROM \"v1_tournament_match_advancement_edges\" ce WHERE ce.\"id\" = e.\"id\" AND ce.\"tournament_id\" = e.\"tournament_id\" AND ce.\"source_team_match_id\" = e.\"source_fixture_id\" AND ce.\"source_outcome\"::text = e.\"source_outcome\"::text AND ce.\"target_team_match_id\" = e.\"target_fixture_id\" AND ce.\"target_side\"::text = e.\"target_side\"::text AND ce.\"created_at\" = e.\"created_at\" ); IF fixture_errors <> 0 OR result_errors <> 0 OR goal_errors <> 0 OR video_errors <> 0 OR edge_errors <> 0 THEN RAISE EXCEPTION 'RETIREMENT_PRECONDITION_FAILED preservation fixtures:% results:% goals:% videos:% edges:%', fixture_errors, result_errors, goal_errors, video_errors, edge_errors USING ERRCODE = '55000'; END IF; SELECT count(*) INTO canonical_game_errors FROM \"v1_games\" g WHERE g.\"source_type\"::text <> 'TEAM_MATCH' OR g.\"team_match_id\" IS NULL; SELECT count(*) INTO missing_tournament_details FROM \"v1_team_matches\" tm WHERE tm.\"tournament_id\" IS NOT NULL AND tm.\"league_id\" IS NULL AND NOT EXISTS ( SELECT 1 FROM \"v1_tournament_match_details\" d WHERE d.\"team_match_id\" = tm.\"id\" AND d.\"tournament_id\" = tm.\"tournament_id\" ); SELECT count(*) INTO orphan_tournament_details FROM \"v1_tournament_match_details\" d WHERE NOT EXISTS ( SELECT 1 FROM \"v1_team_matches\" tm WHERE tm.\"id\" = d.\"team_match_id\" AND tm.\"tournament_id\" = d.\"tournament_id\" ); IF canonical_game_errors <> 0 OR missing_tournament_details <> 0 OR orphan_tournament_details <> 0 THEN RAISE EXCEPTION 'RETIREMENT_PRECONDITION_FAILED canonical_games:% missing_details:% orphan_details:%', canonical_game_errors, missing_tournament_details, orphan_tournament_details USING ERRCODE = '55000'; END IF; SELECT count(*) INTO lineage_errors FROM \"v1_tournament_result_lineages\" l WHERE l.\"original_fixture_id\" IS NULL OR l.\"original_fixture_id\" <> l.\"team_match_id\" OR NOT EXISTS (SELECT 1 FROM \"v1_team_matches\" tm WHERE tm.\"id\" = l.\"team_match_id\" AND tm.\"tournament_id\" = l.\"tournament_id\") OR NOT EXISTS (SELECT 1 FROM \"v1_tournament_match_details\" d WHERE d.\"team_match_id\" = l.\"team_match_id\" AND d.\"tournament_id\" = l.\"tournament_id\") OR NOT EXISTS (SELECT 1 FROM \"v1_games\" g WHERE g.\"id\" = l.\"game_id\" AND g.\"team_match_id\" = l.\"team_match_id\" AND g.\"source_type\"::text = 'TEAM_MATCH') OR NOT EXISTS (SELECT 1 FROM \"v1_game_result_revisions\" r WHERE r.\"game_id\" = l.\"game_id\" AND r.\"id\" = l.\"official_revision_id\" AND r.\"state\"::text = 'OFFICIAL'); SELECT count(*) INTO video_errors FROM \"v1_team_match_videos\" v WHERE NOT EXISTS (SELECT 1 FROM \"v1_team_matches\" tm WHERE tm.\"id\" = v.\"team_match_id\"); SELECT count(*) INTO advancement_errors FROM \"v1_tournament_match_advancement_edges\" e WHERE NOT EXISTS (SELECT 1 FROM \"v1_tournament_match_details\" d WHERE d.\"team_match_id\" = e.\"source_team_match_id\" AND d.\"tournament_id\" = e.\"tournament_id\") OR NOT EXISTS (SELECT 1 FROM \"v1_tournament_match_details\" d WHERE d.\"team_match_id\" = e.\"target_team_match_id\" AND d.\"tournament_id\" = e.\"tournament_id\"); IF lineage_errors <> 0 OR video_errors <> 0 OR advancement_errors <> 0 THEN RAISE EXCEPTION 'RETIREMENT_PRECONDITION_FAILED lineage:% videos:% advancement:%', lineage_errors, video_errors, advancement_errors USING ERRCODE = '55000'; END IF; SELECT count(*) INTO constraint_errors FROM pg_constraint WHERE conname IN ( 'v1_games_canonical_source_guard_ck', 'v1_staff_scope_canonical_source_guard_ck', 'v1_operation_audits_canonical_source_guard_ck' ) AND NOT convalidated; IF constraint_errors <> 0 THEN RAISE EXCEPTION 'RETIREMENT_PRECONDITION_FAILED invalid_canonical_constraints=%', constraint_errors USING ERRCODE = '55000'; END IF; END $$",
    reason:
      "Guarded by the migration's own precondition block (lines 27-353): it takes ACCESS EXCLUSIVE locks on every affected table for the whole transaction and RAISEs SQLSTATE 55000 before any DDL below runs unless the retirement invariants it checks (zero PROCESSING outbox jobs, canonical write-mode cutover, all five retirement seals present when legacy_evidence_rows>0, zero remaining legacy links on v1_games/staff-scope/audits, and exact row-level parity between every surviving legacy fixture/result/goal/video/edge row and its canonical v1_team_matches/v1_tournament_result_lineages/v1_team_match_videos/v1_tournament_match_advancement_edges counterpart) hold. The StageB runner additionally only invokes this migration with the API and worker containers stopped (writer quiesced), so no concurrent writer can observe a partial state.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260911090000_retire_tournament_fixture_tables/migration.sql",
    statement: "CREATE OR REPLACE FUNCTION v1_resolve_canonical_guard_game(p_game_id TEXT) RETURNS TABLE (team_match_id TEXT, semantic_tournament_id TEXT, home_team_id TEXT, away_team_id TEXT) LANGUAGE plpgsql AS $$ DECLARE game_source TEXT; game_team_match_id TEXT; tm_tournament_id TEXT; tm_league_id TEXT; details_team_match_id TEXT; details_tournament_id TEXT; details_exist BOOLEAN; BEGIN SELECT g.\"source_type\"::text, g.\"team_match_id\" INTO game_source, game_team_match_id FROM \"v1_games\" g WHERE g.\"id\" = p_game_id FOR KEY SHARE; IF NOT FOUND OR game_source <> 'TEAM_MATCH' OR game_team_match_id IS NULL THEN RAISE EXCEPTION 'canonical game source must be TEAM_MATCH with TeamMatch ownership' USING ERRCODE = '23514'; END IF; SELECT tm.\"tournament_id\", tm.\"league_id\", d.\"team_match_id\", d.\"tournament_id\" INTO tm_tournament_id, tm_league_id, details_team_match_id, details_tournament_id FROM \"v1_team_matches\" tm LEFT JOIN \"v1_tournament_match_details\" d ON d.\"team_match_id\" = tm.\"id\" AND d.\"tournament_id\" = tm.\"tournament_id\" WHERE tm.\"id\" = game_team_match_id AND tm.\"deleted_at\" IS NULL FOR KEY SHARE OF tm; IF NOT FOUND THEN RAISE EXCEPTION 'canonical game TeamMatch is missing or deleted' USING ERRCODE = '23514'; END IF; SELECT EXISTS (SELECT 1 FROM \"v1_tournament_match_details\" d WHERE d.\"team_match_id\" = game_team_match_id) INTO details_exist; IF details_exist AND details_team_match_id IS NULL THEN RAISE EXCEPTION 'canonical TeamMatch has mismatched tournament details' USING ERRCODE = '23514'; END IF; IF tm_league_id IS NOT NULL AND details_team_match_id IS NOT NULL THEN RAISE EXCEPTION 'league TeamMatch cannot have tournament match details' USING ERRCODE = '23514'; END IF; IF tm_league_id IS NULL AND tm_tournament_id IS NOT NULL AND (details_team_match_id IS DISTINCT FROM game_team_match_id OR details_tournament_id IS DISTINCT FROM tm_tournament_id) THEN RAISE EXCEPTION 'tournament TeamMatch requires matching tournament details' USING ERRCODE = '23514'; END IF; team_match_id := game_team_match_id; semantic_tournament_id := CASE WHEN tm_league_id IS NULL THEN details_tournament_id ELSE NULL END; SELECT s.\"team_id\" INTO home_team_id FROM \"v1_game_sides\" s WHERE s.\"game_id\" = p_game_id AND s.\"side_key\" = 'HOME'; SELECT s.\"team_id\" INTO away_team_id FROM \"v1_game_sides\" s WHERE s.\"game_id\" = p_game_id AND s.\"side_key\" = 'AWAY'; RETURN NEXT; END $$",
    reason:
      "Replaces the canonical game-ownership resolver so it stops reading the legacy tournament_fixture_id/fixture_id columns dropped later in this same transaction. Guarded by the migration's own precondition block (lines 27-353): it takes ACCESS EXCLUSIVE locks on every affected table for the whole transaction and RAISEs SQLSTATE 55000 before any DDL below runs unless the retirement invariants it checks (zero PROCESSING outbox jobs, canonical write-mode cutover, all five retirement seals present when legacy_evidence_rows>0, zero remaining legacy links on v1_games/staff-scope/audits, and exact row-level parity between every surviving legacy fixture/result/goal/video/edge row and its canonical v1_team_matches/v1_tournament_result_lineages/v1_team_match_videos/v1_tournament_match_advancement_edges counterpart) hold. The StageB runner additionally only invokes this migration with the API and worker containers stopped (writer quiesced), so no concurrent writer can observe a partial state.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260911090000_retire_tournament_fixture_tables/migration.sql",
    statement: "CREATE OR REPLACE FUNCTION v1_guard_staff_fixture_scope() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE assignment_tournament TEXT; scope_tournament TEXT; BEGIN IF NEW.team_match_id IS NULL THEN RAISE EXCEPTION 'staff scope requires a canonical TeamMatch' USING ERRCODE = '23514'; END IF; SELECT tournament_id INTO assignment_tournament FROM \"v1_tournament_staff_assignments\" WHERE id = NEW.assignment_id; SELECT tournament_id INTO scope_tournament FROM \"v1_team_matches\" WHERE id = NEW.team_match_id AND tournament_id = NEW.tournament_id AND deleted_at IS NULL; IF assignment_tournament IS NULL OR scope_tournament IS NULL OR NEW.tournament_id IS DISTINCT FROM assignment_tournament OR scope_tournament IS DISTINCT FROM assignment_tournament THEN RAISE EXCEPTION 'staff scope must stay within tournament' USING ERRCODE = '23514'; END IF; RETURN NEW; END $$",
    reason:
      "Replaces the staff-scope trigger function to validate against the canonical v1_team_matches ownership instead of the legacy fixture_id column dropped later in this same transaction. Guarded by the migration's own precondition block (lines 27-353): it takes ACCESS EXCLUSIVE locks on every affected table for the whole transaction and RAISEs SQLSTATE 55000 before any DDL below runs unless the retirement invariants it checks (zero PROCESSING outbox jobs, canonical write-mode cutover, all five retirement seals present when legacy_evidence_rows>0, zero remaining legacy links on v1_games/staff-scope/audits, and exact row-level parity between every surviving legacy fixture/result/goal/video/edge row and its canonical v1_team_matches/v1_tournament_result_lineages/v1_team_match_videos/v1_tournament_match_advancement_edges counterpart) hold. The StageB runner additionally only invokes this migration with the API and worker containers stopped (writer quiesced), so no concurrent writer can observe a partial state.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260911090000_retire_tournament_fixture_tables/migration.sql",
    statement: "CREATE OR REPLACE FUNCTION v1_block_tournament_result_lineage_game_reparent() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF EXISTS (SELECT 1 FROM \"v1_tournament_result_lineages\" WHERE game_id = OLD.id) AND (NEW.source_type IS DISTINCT FROM OLD.source_type OR NEW.team_match_id IS DISTINCT FROM OLD.team_match_id) THEN RAISE EXCEPTION 'game ownership is immutable after tournament result lineage capture' USING ERRCODE = '55000'; END IF; RETURN NEW; END $$",
    reason:
      "Replaces the game-reparent guard function body ahead of the DROP/CREATE TRIGGER pair below (statements 8 and 25) that re-attaches it to v1_games without referencing the retired fixture linkage. Same transaction, same precondition.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260911090000_retire_tournament_fixture_tables/migration.sql",
    statement: "CREATE OR REPLACE FUNCTION v1_guard_tournament_result_lineage_insert() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE game_team_match_id TEXT; game_source_type TEXT; revision_state \"V1GameResultRevisionState\"; source_row RECORD; BEGIN SELECT g.\"team_match_id\", g.\"source_type\"::text INTO game_team_match_id, game_source_type FROM \"v1_games\" g WHERE g.\"id\" = NEW.\"game_id\" FOR UPDATE; SELECT r.\"state\" INTO revision_state FROM \"v1_game_result_revisions\" r WHERE r.\"game_id\" = NEW.\"game_id\" AND r.\"id\" = NEW.\"official_revision_id\"; SELECT * INTO source_row FROM v1_resolve_canonical_guard_game(NEW.\"game_id\"); IF game_source_type IS DISTINCT FROM 'TEAM_MATCH' OR game_team_match_id IS DISTINCT FROM NEW.\"team_match_id\" OR source_row.semantic_tournament_id IS DISTINCT FROM NEW.\"tournament_id\" OR NEW.\"original_fixture_id\" IS DISTINCT FROM NEW.\"team_match_id\" OR revision_state IS DISTINCT FROM 'OFFICIAL'::\"V1GameResultRevisionState\" THEN RAISE EXCEPTION 'tournament result lineage requires the matching canonical TeamMatch official revision' USING ERRCODE = '23514'; END IF; RETURN NEW; END $$",
    reason:
      "Replaces the tournament-result-lineage insert guard to stop requiring source_type = 'TOURNAMENT_FIXTURE' provenance now that the legacy source is retired. Guarded by the migration's own precondition block (lines 27-353): it takes ACCESS EXCLUSIVE locks on every affected table for the whole transaction and RAISEs SQLSTATE 55000 before any DDL below runs unless the retirement invariants it checks (zero PROCESSING outbox jobs, canonical write-mode cutover, all five retirement seals present when legacy_evidence_rows>0, zero remaining legacy links on v1_games/staff-scope/audits, and exact row-level parity between every surviving legacy fixture/result/goal/video/edge row and its canonical v1_team_matches/v1_tournament_result_lineages/v1_team_match_videos/v1_tournament_match_advancement_edges counterpart) hold. The StageB runner additionally only invokes this migration with the API and worker containers stopped (writer quiesced), so no concurrent writer can observe a partial state.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260911090000_retire_tournament_fixture_tables/migration.sql",
    statement: "DROP TRIGGER IF EXISTS v1_block_tournament_result_lineage_game_reparent ON \"v1_games\"",
    reason:
      "Drops the trigger bound to the function just replaced in statement 6 so CREATE TRIGGER (statement 25) can re-attach the updated definition; the guard is absent for no observable interval because both statements run inside this same transaction with the writer quiesced.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260911090000_retire_tournament_fixture_tables/migration.sql",
    statement: "DROP TRIGGER IF EXISTS v1_000_tournament_fixture_retired_link ON \"v1_games\"",
    reason:
      "Removes the legacy fixture-link ingress trigger from v1_games. Guarded by the migration's own precondition block (lines 27-353): it takes ACCESS EXCLUSIVE locks on every affected table for the whole transaction and RAISEs SQLSTATE 55000 before any DDL below runs unless the retirement invariants it checks (zero PROCESSING outbox jobs, canonical write-mode cutover, all five retirement seals present when legacy_evidence_rows>0, zero remaining legacy links on v1_games/staff-scope/audits, and exact row-level parity between every surviving legacy fixture/result/goal/video/edge row and its canonical v1_team_matches/v1_tournament_result_lineages/v1_team_match_videos/v1_tournament_match_advancement_edges counterpart) hold. The StageB runner additionally only invokes this migration with the API and worker containers stopped (writer quiesced), so no concurrent writer can observe a partial state.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260911090000_retire_tournament_fixture_tables/migration.sql",
    statement: "DROP TRIGGER IF EXISTS v1_000_tournament_fixture_retired_link ON \"v1_tournament_staff_fixture_scopes\"",
    reason:
      "Removes the legacy fixture-link ingress trigger from v1_tournament_staff_fixture_scopes. Guarded by the migration's own precondition block (lines 27-353): it takes ACCESS EXCLUSIVE locks on every affected table for the whole transaction and RAISEs SQLSTATE 55000 before any DDL below runs unless the retirement invariants it checks (zero PROCESSING outbox jobs, canonical write-mode cutover, all five retirement seals present when legacy_evidence_rows>0, zero remaining legacy links on v1_games/staff-scope/audits, and exact row-level parity between every surviving legacy fixture/result/goal/video/edge row and its canonical v1_team_matches/v1_tournament_result_lineages/v1_team_match_videos/v1_tournament_match_advancement_edges counterpart) hold. The StageB runner additionally only invokes this migration with the API and worker containers stopped (writer quiesced), so no concurrent writer can observe a partial state.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260911090000_retire_tournament_fixture_tables/migration.sql",
    statement: "DROP TRIGGER IF EXISTS v1_000_tournament_fixture_retired_link ON \"v1_operation_audits\"",
    reason:
      "Removes the legacy fixture-link ingress trigger from v1_operation_audits. Guarded by the migration's own precondition block (lines 27-353): it takes ACCESS EXCLUSIVE locks on every affected table for the whole transaction and RAISEs SQLSTATE 55000 before any DDL below runs unless the retirement invariants it checks (zero PROCESSING outbox jobs, canonical write-mode cutover, all five retirement seals present when legacy_evidence_rows>0, zero remaining legacy links on v1_games/staff-scope/audits, and exact row-level parity between every surviving legacy fixture/result/goal/video/edge row and its canonical v1_team_matches/v1_tournament_result_lineages/v1_team_match_videos/v1_tournament_match_advancement_edges counterpart) hold. The StageB runner additionally only invokes this migration with the API and worker containers stopped (writer quiesced), so no concurrent writer can observe a partial state.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260911090000_retire_tournament_fixture_tables/migration.sql",
    statement: "ALTER TABLE \"v1_games\" DROP CONSTRAINT IF EXISTS \"v1_games_canonical_source_guard_ck\"",
    reason:
      "Drops the combined (legacy-or-canonical) source guard on v1_games so it can be replaced by the canonical-only CHECK added in statement 26 later in this same transaction.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260911090000_retire_tournament_fixture_tables/migration.sql",
    statement: "ALTER TABLE \"v1_tournament_staff_fixture_scopes\" DROP CONSTRAINT IF EXISTS \"v1_staff_scope_canonical_source_guard_ck\"",
    reason:
      "Drops the combined (legacy-or-canonical) source guard on v1_tournament_staff_fixture_scopes so it can be replaced by the canonical-only CHECK added in statement 27 later in this same transaction.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260911090000_retire_tournament_fixture_tables/migration.sql",
    statement: "ALTER TABLE \"v1_operation_audits\" DROP CONSTRAINT IF EXISTS \"v1_operation_audits_canonical_source_guard_ck\"",
    reason:
      "Drops the combined (legacy-or-canonical) source guard on v1_operation_audits; this table has no canonical-only replacement because it only ever recorded which source produced an audit row, not the row's validity.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260911090000_retire_tournament_fixture_tables/migration.sql",
    statement: "ALTER TABLE \"v1_games\" DROP CONSTRAINT IF EXISTS \"v1_games_source_expand_ck\"",
    reason:
      "Drops the dual-source expansion CHECK on v1_games (added in 20260908130000 as a temporary compatibility bridge and already an accepted expand entry above); it names the tournament_fixture_id column dropped in statement 17 of this same transaction, so it cannot outlive that column.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260911090000_retire_tournament_fixture_tables/migration.sql",
    statement: "ALTER TABLE \"v1_tournament_staff_fixture_scopes\" DROP CONSTRAINT IF EXISTS \"v1_staff_scope_source_ck\"",
    reason:
      "Drops the dual-source expansion CHECK on v1_tournament_staff_fixture_scopes; it names the fixture_id column dropped in statement 18 of this same transaction, so it cannot outlive that column.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260911090000_retire_tournament_fixture_tables/migration.sql",
    statement: "ALTER TABLE \"v1_games\" DROP CONSTRAINT IF EXISTS \"v1_games_tournament_fixture_id_fkey\", DROP COLUMN IF EXISTS \"tournament_fixture_id\"",
    reason:
      "Drops the legacy tournament_fixture_id FK and column on v1_games. Guarded by the migration's own precondition block (lines 27-353): it takes ACCESS EXCLUSIVE locks on every affected table for the whole transaction and RAISEs SQLSTATE 55000 before any DDL below runs unless the retirement invariants it checks (zero PROCESSING outbox jobs, canonical write-mode cutover, all five retirement seals present when legacy_evidence_rows>0, zero remaining legacy links on v1_games/staff-scope/audits, and exact row-level parity between every surviving legacy fixture/result/goal/video/edge row and its canonical v1_team_matches/v1_tournament_result_lineages/v1_team_match_videos/v1_tournament_match_advancement_edges counterpart) hold. The StageB runner additionally only invokes this migration with the API and worker containers stopped (writer quiesced), so no concurrent writer can observe a partial state.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260911090000_retire_tournament_fixture_tables/migration.sql",
    statement: "ALTER TABLE \"v1_tournament_staff_fixture_scopes\" DROP CONSTRAINT IF EXISTS \"v1_staff_scope_fixture_fk\", DROP COLUMN IF EXISTS \"fixture_id\"",
    reason:
      "Drops the legacy fixture_id FK and column on v1_tournament_staff_fixture_scopes. Guarded by the migration's own precondition block (lines 27-353): it takes ACCESS EXCLUSIVE locks on every affected table for the whole transaction and RAISEs SQLSTATE 55000 before any DDL below runs unless the retirement invariants it checks (zero PROCESSING outbox jobs, canonical write-mode cutover, all five retirement seals present when legacy_evidence_rows>0, zero remaining legacy links on v1_games/staff-scope/audits, and exact row-level parity between every surviving legacy fixture/result/goal/video/edge row and its canonical v1_team_matches/v1_tournament_result_lineages/v1_team_match_videos/v1_tournament_match_advancement_edges counterpart) hold. The StageB runner additionally only invokes this migration with the API and worker containers stopped (writer quiesced), so no concurrent writer can observe a partial state.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260911090000_retire_tournament_fixture_tables/migration.sql",
    statement: "ALTER TABLE \"v1_operation_audits\" DROP CONSTRAINT IF EXISTS \"v1_operation_audits_fixture_fk\", DROP COLUMN IF EXISTS \"fixture_id\"",
    reason:
      "Drops the legacy fixture_id FK and column on v1_operation_audits. Guarded by the migration's own precondition block (lines 27-353): it takes ACCESS EXCLUSIVE locks on every affected table for the whole transaction and RAISEs SQLSTATE 55000 before any DDL below runs unless the retirement invariants it checks (zero PROCESSING outbox jobs, canonical write-mode cutover, all five retirement seals present when legacy_evidence_rows>0, zero remaining legacy links on v1_games/staff-scope/audits, and exact row-level parity between every surviving legacy fixture/result/goal/video/edge row and its canonical v1_team_matches/v1_tournament_result_lineages/v1_team_match_videos/v1_tournament_match_advancement_edges counterpart) hold. The StageB runner additionally only invokes this migration with the API and worker containers stopped (writer quiesced), so no concurrent writer can observe a partial state.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260911090000_retire_tournament_fixture_tables/migration.sql",
    statement: "DROP TABLE \"v1_tournament_fixture_goals\"",
    reason:
      "Drops the retired v1_tournament_fixture_goals table. Guarded by the migration's own precondition block (lines 27-353): it takes ACCESS EXCLUSIVE locks on every affected table for the whole transaction and RAISEs SQLSTATE 55000 before any DDL below runs unless the retirement invariants it checks (zero PROCESSING outbox jobs, canonical write-mode cutover, all five retirement seals present when legacy_evidence_rows>0, zero remaining legacy links on v1_games/staff-scope/audits, and exact row-level parity between every surviving legacy fixture/result/goal/video/edge row and its canonical v1_team_matches/v1_tournament_result_lineages/v1_team_match_videos/v1_tournament_match_advancement_edges counterpart) hold. The StageB runner additionally only invokes this migration with the API and worker containers stopped (writer quiesced), so no concurrent writer can observe a partial state.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260911090000_retire_tournament_fixture_tables/migration.sql",
    statement: "DROP TABLE \"v1_tournament_fixture_results\"",
    reason:
      "Drops the retired v1_tournament_fixture_results table. Guarded by the migration's own precondition block (lines 27-353): it takes ACCESS EXCLUSIVE locks on every affected table for the whole transaction and RAISEs SQLSTATE 55000 before any DDL below runs unless the retirement invariants it checks (zero PROCESSING outbox jobs, canonical write-mode cutover, all five retirement seals present when legacy_evidence_rows>0, zero remaining legacy links on v1_games/staff-scope/audits, and exact row-level parity between every surviving legacy fixture/result/goal/video/edge row and its canonical v1_team_matches/v1_tournament_result_lineages/v1_team_match_videos/v1_tournament_match_advancement_edges counterpart) hold. The StageB runner additionally only invokes this migration with the API and worker containers stopped (writer quiesced), so no concurrent writer can observe a partial state.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260911090000_retire_tournament_fixture_tables/migration.sql",
    statement: "DROP TABLE \"v1_tournament_fixture_videos\"",
    reason:
      "Drops the retired v1_tournament_fixture_videos table. Guarded by the migration's own precondition block (lines 27-353): it takes ACCESS EXCLUSIVE locks on every affected table for the whole transaction and RAISEs SQLSTATE 55000 before any DDL below runs unless the retirement invariants it checks (zero PROCESSING outbox jobs, canonical write-mode cutover, all five retirement seals present when legacy_evidence_rows>0, zero remaining legacy links on v1_games/staff-scope/audits, and exact row-level parity between every surviving legacy fixture/result/goal/video/edge row and its canonical v1_team_matches/v1_tournament_result_lineages/v1_team_match_videos/v1_tournament_match_advancement_edges counterpart) hold. The StageB runner additionally only invokes this migration with the API and worker containers stopped (writer quiesced), so no concurrent writer can observe a partial state.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260911090000_retire_tournament_fixture_tables/migration.sql",
    statement: "DROP TABLE \"v1_tournament_fixture_advancement_edges\"",
    reason:
      "Drops the retired v1_tournament_fixture_advancement_edges table. Guarded by the migration's own precondition block (lines 27-353): it takes ACCESS EXCLUSIVE locks on every affected table for the whole transaction and RAISEs SQLSTATE 55000 before any DDL below runs unless the retirement invariants it checks (zero PROCESSING outbox jobs, canonical write-mode cutover, all five retirement seals present when legacy_evidence_rows>0, zero remaining legacy links on v1_games/staff-scope/audits, and exact row-level parity between every surviving legacy fixture/result/goal/video/edge row and its canonical v1_team_matches/v1_tournament_result_lineages/v1_team_match_videos/v1_tournament_match_advancement_edges counterpart) hold. The StageB runner additionally only invokes this migration with the API and worker containers stopped (writer quiesced), so no concurrent writer can observe a partial state.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260911090000_retire_tournament_fixture_tables/migration.sql",
    statement: "DROP TABLE \"v1_tournament_fixtures\"",
    reason:
      "Drops the retired v1_tournament_fixtures table itself, last of the five so every table that referenced it (dropped above) is already gone. Guarded by the migration's own precondition block (lines 27-353): it takes ACCESS EXCLUSIVE locks on every affected table for the whole transaction and RAISEs SQLSTATE 55000 before any DDL below runs unless the retirement invariants it checks (zero PROCESSING outbox jobs, canonical write-mode cutover, all five retirement seals present when legacy_evidence_rows>0, zero remaining legacy links on v1_games/staff-scope/audits, and exact row-level parity between every surviving legacy fixture/result/goal/video/edge row and its canonical v1_team_matches/v1_tournament_result_lineages/v1_team_match_videos/v1_tournament_match_advancement_edges counterpart) hold. The StageB runner additionally only invokes this migration with the API and worker containers stopped (writer quiesced), so no concurrent writer can observe a partial state.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260911090000_retire_tournament_fixture_tables/migration.sql",
    statement: "CREATE TRIGGER v1_block_tournament_result_lineage_game_reparent BEFORE UPDATE OF \"source_type\", \"team_match_id\" ON \"v1_games\" FOR EACH ROW EXECUTE FUNCTION v1_block_tournament_result_lineage_game_reparent()",
    reason:
      "Re-attaches the game-reparent guard trigger to the existing v1_games table using the function body replaced in statement 6, closing the gap opened by DROP TRIGGER in statement 8 within the same transaction.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260911090000_retire_tournament_fixture_tables/migration.sql",
    statement: "ALTER TABLE \"v1_games\" ADD CONSTRAINT \"v1_games_canonical_source_guard_ck\" CHECK (\"source_type\"::text = 'TEAM_MATCH' AND \"team_match_id\" IS NOT NULL)",
    reason:
      "Replaces the dropped combined guard (statement 12) with a canonical-only CHECK on v1_games. The precondition block already proved every existing row has source_type = 'TEAM_MATCH' with a non-null team_match_id (the legacy_game_links=0 assertion), so no pre-existing row can violate it.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260911090000_retire_tournament_fixture_tables/migration.sql",
    statement: "ALTER TABLE \"v1_tournament_staff_fixture_scopes\" ADD CONSTRAINT \"v1_staff_scope_canonical_source_guard_ck\" CHECK (\"team_match_id\" IS NOT NULL AND \"tournament_id\" IS NOT NULL)",
    reason:
      "Replaces the dropped combined guard (statement 13) with a canonical-only CHECK on v1_tournament_staff_fixture_scopes. The precondition block already proved every existing row has a non-null team_match_id and no fixture_id link (the legacy_staff_links=0 assertion), so no pre-existing row can violate it.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260911090000_retire_tournament_fixture_tables/migration.sql",
    statement: "DROP FUNCTION IF EXISTS v1_reject_retired_tournament_fixture_write()",
    reason:
      "Drops the legacy write-rejection function now that its two triggers (dropped in statements 9-11's sibling on v1_games plus the write/row-level triggers this function backed) reference nothing after the tables above are gone; DROP FUNCTION on a still-referenced function fails, so success itself proves no live trigger remained bound to it.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260911090000_retire_tournament_fixture_tables/migration.sql",
    statement: "DROP FUNCTION IF EXISTS v1_reject_retired_tournament_fixture_link()",
    reason:
      "Drops the legacy link-rejection function for the same reason as statement 28: its triggers are removed in statements 9-11 within this same transaction, and DROP FUNCTION fails outright if any trigger still depends on it.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260911090000_retire_tournament_fixture_tables/migration.sql",
    statement: "DROP TYPE \"V1TournamentGoalTeam\"",
    reason:
      "Drops the V1TournamentGoalTeam enum. Postgres refuses DROP TYPE while any column still references it (v1_tournament_fixture_goals.team, dropped in statement 20), so the DROP succeeding is itself proof no live column used it.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20260911090000_retire_tournament_fixture_tables/migration.sql",
    statement: "DROP TYPE \"V1TournamentFixtureStatus\"",
    reason:
      "Drops the V1TournamentFixtureStatus enum. Postgres refuses DROP TYPE while any column still references it (v1_tournament_fixtures.status, dropped in statement 24), so the DROP succeeding is itself proof no live column used it.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261129090000_v1_tournament_parking_info_drop_default/migration.sql",
    statement: "ALTER TABLE \"v1_tournaments\" ALTER COLUMN \"parking_info\" DROP DEFAULT",
    reason:
      "User-approved removal of the parking_info placeholder default (2026-11-29). DROP DEFAULT only affects rows inserted afterwards; every stored value is untouched. An old app instance during a rolling deploy inserts NULL instead of the placeholder for a new tournament, which every reader already treats as 'not entered'. Nothing reads the column default.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261130100000_v1_team_foul_display_default_off/migration.sql",
    statement: "ALTER TABLE \"v1_tournaments\" ALTER COLUMN \"show_team_fouls\" SET DEFAULT FALSE",
    reason:
      "User-requested change of the spectator team-foul display default from on to off (2026-11-30). SET DEFAULT only affects rows inserted afterwards; every stored show_team_fouls value is untouched and the column stays NOT NULL. During a rolling deploy an old app instance omits the column on create and gets the new default, which is the behaviour being asked for; no code reads the column default.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261216210000_venue_time_price_phone_booking/migration.sql",
    statement: "ALTER TABLE \"v1_venue_open_times\" ADD CONSTRAINT \"v1_venue_open_times_price\" CHECK (\"price_won\" IS NULL OR \"price_won\" >= 0)",
    reason:
      "Reviewed 2026-12-16. The CHECK covers only price_won, a column this same migration adds as nullable; no old app instance knows it, so every existing row and every row an old instance inserts mid-deploy holds NULL, which the CHECK accepts. It cannot reject legacy writes and rollback leaves the column unused.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261216210000_venue_time_price_phone_booking/migration.sql",
    statement: "ALTER TABLE \"v1_venue_bookings\" ADD CONSTRAINT \"v1_venue_bookings_who\" CHECK ( (\"source\" = 'app' AND \"booker_user_id\" IS NOT NULL AND \"guest_name\" IS NULL) OR (\"source\" = 'phone' AND \"booker_user_id\" IS NULL AND \"guest_name\" IS NOT NULL AND \"amount_won\" = 0) )",
    reason:
      "Reviewed 2026-12-16. Every pre-existing booking (and any row an old app instance inserts during the rolling deploy) gets source DEFAULT 'app', keeps its non-null booker_user_id and has no guest_name, so it satisfies the 'app' branch. Only the new code can write source='phone'. Rollback leaves phone rows unread by the old app; the constraint never rejects a legacy write.",
  },
  {
    file: "apps/v1_api/prisma/migrations/20261220140000_v1_chat_messages_room_sent_id_index/migration.sql",
    statement: "DROP INDEX IF EXISTS \"v1_chat_messages_chat_room_id_sent_at_idx\"",
    reason:
      "Reviewed 2026-12-20. The statement just before it creates (chat_room_id, sent_at, id), whose leading columns serve every query the dropped (chat_room_id, sent_at) index served, so old and new app instances keep the same plans during a rolling deploy. An index is read acceleration only; no query depends on it for correctness, and rollback needs nothing restored.",
  },
];

const normalizeStatementText = (statement) => statement.replace(/\s+/g, ' ').trim();

function reviewedAcknowledgement(file, statement, reviewed) {
  return reviewed.find(
    (entry) => entry.file === file && normalizeStatementText(entry.statement) === normalizeStatementText(statement),
  );
}

const [baseSha, headSha] = process.argv.slice(2);
if (baseSha === '--self-test') {
  selfTest();
  process.exit(0);
}
for (const [label, sha] of [['base', baseSha], ['head', headSha]]) {
  if (!/^[0-9a-f]{40}$/.test(sha ?? '')) fail(`${label} SHA must be a full lowercase commit`);
}

// PR 이벤트가 넘기는 base 는 **대상 브랜치의 현재 tip** 이다(github.event.pull_request.base.sha).
// 브랜치를 딴 뒤 dev 가 전진하면 그 tip 은 head 의 조상이 아니게 되고, 아래 diff 가 "dev 에는
// 있고 내 브랜치엔 없는" 남의 마이그레이션까지 D 로 뱉어 `existing migration changed (D)` 로
// 엉뚱하게 죽는다 — 이 PR 이 마이그레이션을 전혀 건드리지 않아도 그렇다(2026-08-21 리그전
// 작업에서 5개 PR 이 이 사유로 red 였다). 그래서 조상이 아니면 **실제 분기점** 을 diff base 로
// 쓴다. 그래야 이 PR 이 정말로 **추가한** 마이그레이션만 A 로 잡힌다.
//
// 게이트를 느슨하게 만들지 않는다는 점이 중요하다: 바꾸는 것은 "무엇을 이 PR 의 변경으로 볼
// 것인가" 뿐이고, 아래 collectBaseFunctionNames 는 계속 **대상 브랜치 tip**(baseSha)을 본다 —
// 함수 존재 여부는 머지된 뒤의 현실로 판정해야 CREATE OR REPLACE 가 새 함수로 오인되지 않는다.
const diffBase = isAncestorOf(baseSha, headSha) ? baseSha : mergeBaseOf(baseSha, headSha);
const changes = runGit([
  'diff', '--name-status', '--find-renames', diffBase, headSha, '--',
  'apps/v1_api/prisma/migrations/*/migration.sql',
]).trim();
const addedFiles = [];
for (const line of changes.split('\n').filter(Boolean)) {
  const [status, file] = line.split('\t');
  // Task 20261082: alpha attempt failed with CAS violation, applied_steps_count=0,
  // place_snapshot absent; resolved rolled-back via SSM 21d57395-ddd5-4843-ac6a-269065aefbfa.
  // Never deployed to main. Permit only this exact failed-source -> repaired-source pair;
  // repaired SQL still passes the normal statement-level compatibility review below.
  const failedFieldRepair = status === 'M'
    && file === 'apps/v1_api/prisma/migrations/20261014000100_v1_competition_field_places/migration.sql'
    && createHash('sha256').update(runGit(['show', `${diffBase}:${file}`])).digest('hex') === '2aefdb02ee5c5a4bb2113f0d4ee95d823cc0a04c4720e49577811bcfb059d925'
    && createHash('sha256').update(runGit(['show', `${headSha}:${file}`])).digest('hex') === 'acc84842952611f8c8addc2dc34ecd88fab57ddc3a386d3f15af95473bc71d39';
  if (status !== 'A' && !failedFieldRepair) fail(`existing migration changed (${status}): ${file}`);
  addedFiles.push(file);
}

const statements = addedFiles.flatMap((file) => {
  const sql = runGit(['show', `${headSha}:${file}`]);
  try {
    return parseStatements(sql, file).map((statement) => ({ file, statement }));
  } catch (error) {
    if (error instanceof UnparsableSqlError) fail(error.message);
    throw error;
  }
});
const baseFunctionNames = collectBaseFunctionNames(baseSha);
runAdditivityCheck(statements, baseFunctionNames, fail);
console.log(`[expand-contract-sql-v1] ${baseSha} -> ${headSha} passed`);

// ─── dollar-quote / string aware statement splitter ────────────────────────
//
// The naive `sql.split(';')` approach breaks PL/pgSQL function bodies
// (`CREATE FUNCTION ... AS $$ ... ; ... $$`) into multiple garbage
// fragments at every semicolon *inside* the dollar-quoted body, which then
// fail every additive-statement pattern and get misreported as unsafe. This
// splitter treats `$$...$$` / `$tag$...$tag$` spans and `'...'` string
// literals as opaque so semicolons inside them are not treated as statement
// terminators.
function parseStatements(sql, source = 'migration SQL') {
  const stripped = sql.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/--.*$/gm, ' ');
  const statements = [];
  let current = '';
  let i = 0;
  const n = stripped.length;
  while (i < n) {
    const dollarQuote = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(stripped.slice(i));
    if (dollarQuote) {
      const tag = dollarQuote[0];
      const closeAt = stripped.indexOf(tag, i + tag.length);
      // Never fall back to "consume to EOF". An unterminated delimiter would
      // silently swallow every following statement into this one, and the
      // additivity check would then judge one giant blob instead of the real
      // statements — a gate that reports "passed" while having inspected
      // almost nothing. Refuse to guess.
      if (closeAt === -1) {
        throw new UnparsableSqlError(`unterminated dollar-quoted block opened with ${tag} in ${source}`);
      }
      const end = closeAt + tag.length;
      current += stripped.slice(i, end);
      i = end;
      continue;
    }
    if (stripped[i] === "'") {
      let j = i + 1;
      let closed = false;
      while (j < n) {
        if (stripped[j] === "'") {
          if (stripped[j + 1] === "'") {
            j += 2;
            continue;
          }
          j += 1;
          closed = true;
          break;
        }
        j += 1;
      }
      if (!closed) {
        throw new UnparsableSqlError(`unterminated string literal in ${source}`);
      }
      current += stripped.slice(i, j);
      i = j;
      continue;
    }
    if (stripped[i] === ';') {
      statements.push(current);
      current = '';
      i += 1;
      continue;
    }
    current += stripped[i];
    i += 1;
  }
  if (current.trim()) statements.push(current);
  return statements.map((statement) => statement.replace(/\s+/g, ' ').trim()).filter(Boolean);
}

// ─── identifier extraction (quote-normalized) ───────────────────────────────

function normalizeIdent(value) {
  return value ? value.toLowerCase().replace(/"/g, '') : value;
}

/**
 * `CREATE TABLE`이 만드는 테이블 이름. `IF NOT EXISTS`를 건너뛰지 않으면 그 키워드의
 * 첫 낱말(`IF`)을 테이블 이름으로 읽어, **이 마이그레이션이 방금 만든 테이블**을 기존
 * 테이블로 오인한다 — 그러면 그 새 테이블에 거는 UNIQUE INDEX·FK가 전부 non-additive로
 * 거부된다(2026-08-13 alpha 배포 차단의 실제 원인: v1_team_lineup_presets).
 */
function tableCreatedBy(statement) {
  return normalizeIdent(
    statement.match(
      /^CREATE TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:"[^"]+"\.)?("[^"]+"|[a-zA-Z_][\w$]*)/i,
    )?.[1],
  );
}

function alteredTable(statement) {
  return normalizeIdent(
    statement.match(/^ALTER TABLE\s+(?:"[^"]+"\.)?("[^"]+"|[a-zA-Z_][\w$]*)/i)?.[1],
  );
}

function indexedTable(statement) {
  return normalizeIdent(
    statement.match(/\bON\s+(?:"[^"]+"\.)?("[^"]+"|[a-zA-Z_][\w$]*)/i)?.[1],
  );
}

function triggerTargetTable(statement) {
  const match = statement.match(
    /^CREATE(?:\s+CONSTRAINT)?\s+TRIGGER\s+\S+\s+(?:BEFORE|AFTER|INSTEAD OF)[\s\S]*?\bON\s+(?:"[^"]+"\.)?("[^"]+"|[a-zA-Z_][\w$]*)/i,
  );
  return normalizeIdent(match?.[1]);
}

function functionName(statement) {
  const match = statement.match(
    /^CREATE (?:OR REPLACE )?FUNCTION\s+(?:"[^"]+"\.)?("[^"]+"|[a-zA-Z_][\w$]*)\s*\(/i,
  );
  return normalizeIdent(match?.[1]);
}

// Splits the tail of a comma-separated clause list on top-level commas only
// (parens are not nested in any ADD COLUMN / index-column list this gate
// needs to parse, so a paren-depth counter is sufficient).
function splitTopLevel(text) {
  const parts = [];
  let depth = 0;
  let current = '';
  for (const char of text) {
    if (char === '(') depth += 1;
    if (char === ')') depth -= 1;
    if (char === ',' && depth === 0) {
      parts.push(current);
      current = '';
      continue;
    }
    current += char;
  }
  if (current.trim()) parts.push(current);
  return parts;
}

// Returns [{ column }] for every `ADD COLUMN <name> ...` clause in an ALTER
// TABLE statement that does NOT carry `NOT NULL` (i.e. genuinely nullable,
// matching the same safety bar the existing ADD COLUMN additive rule uses).
//
// `splitTopLevel` keeps the separator's trailing whitespace, so every clause
// after the first arrives as " ADD COLUMN …" — and this match is anchored.
// Without the trim only the FIRST column of a multi-column ALTER TABLE was
// ever registered, which silently withdrew the unique-index and FK exemptions
// from columns 2..n even though they are just as newly-added-and-nullable as
// the first. Prisma emits exactly that shape (one ALTER TABLE, one ADD COLUMN
// clause per new column), so the gap fired on ordinary generated migrations.
// The sibling parsers (uniqueIndexColumns, foreignKeyColumns) already trim.
function addedNullableColumns(statement) {
  if (!/^ALTER TABLE\b/i.test(statement)) return [];
  const afterTable = statement.replace(/^ALTER TABLE\s+(?:"[^"]+"\.)?(?:"[^"]+"|[a-zA-Z_][\w$]*)\s*/i, '');
  const clauses = splitTopLevel(afterTable);
  const columns = [];
  for (const clause of clauses) {
    const match = clause.trim().match(/^ADD COLUMN\s+(?:IF NOT EXISTS\s+)?("[^"]+"|[a-zA-Z_][\w$]*)([\s\S]*)$/i);
    if (!match) continue;
    const [, rawColumn, rest] = match;
    if (/\bNOT NULL\b/i.test(rest)) continue;
    columns.push(normalizeIdent(rawColumn));
  }
  return columns;
}

// Returns the column name for `ALTER TABLE T ALTER COLUMN C SET NOT NULL`.
function setNotNullColumn(statement) {
  const match = statement.match(
    /^ALTER TABLE\s+(?:"[^"]+"\.)?(?:"[^"]+"|[a-zA-Z_][\w$]*)\s+ALTER COLUMN\s+("[^"]+"|[a-zA-Z_][\w$]*)\s+SET NOT NULL\b/i,
  );
  return normalizeIdent(match?.[1]);
}

// Returns the referencing column list for `ADD CONSTRAINT ... FOREIGN KEY (a, b)`.
function foreignKeyColumns(statement) {
  const match = statement.match(/\bFOREIGN KEY\s*\(([^)]*)\)/i);
  if (!match) return [];
  return splitTopLevel(match[1]).map((column) => normalizeIdent(column.trim()));
}

// Returns the indexed column list for `CREATE UNIQUE INDEX name ON table(a, b)`.
function uniqueIndexColumns(statement) {
  const match = statement.match(/\bON\s+(?:"[^"]+"\.)?(?:"[^"]+"|[a-zA-Z_][\w$]*)\s*\(([^)]*)\)/i);
  if (!match) return [];
  return splitTopLevel(match[1]).map((column) => normalizeIdent(column.trim()));
}

// ─── base-state lookups ─────────────────────────────────────────────────────

// Every function name already defined by a migration that existed at
// baseSha. `CREATE (OR REPLACE) FUNCTION` is additive only when it does NOT
// redefine one of these — redefining a function an old, still-running app
// instance relies on is exactly the kind of non-additive change this gate
// exists to catch; defining a function whose name has never existed before
// this diff cannot break anything (nothing calls it yet).
function collectBaseFunctionNames(sha) {
  const files = runGit(['ls-tree', '-r', '--name-only', sha, '--', 'apps/v1_api/prisma/migrations'])
    .trim()
    .split('\n')
    .filter((file) => file.endsWith('/migration.sql'));
  const names = new Set();
  for (const file of files) {
    const sql = runGit(['show', `${sha}:${file}`]);
    let baseStatements;
    try {
      baseStatements = parseStatements(sql, `${file} (at base ${sha})`);
    } catch (error) {
      if (error instanceof UnparsableSqlError) fail(error.message);
      throw error;
    }
    for (const statement of baseStatements) {
      const name = functionName(statement);
      if (name) names.add(name);
    }
  }
  return names;
}

// ─── additivity ──────────────────────────────────────────────────────────────

function runAdditivityCheck(statements, baseFunctionNames, onFail, reviewed = REVIEWED_NON_ADDITIVE) {
  const newTables = new Set(
    statements.map(({ statement }) => tableCreatedBy(statement)).filter(Boolean),
  );
  // table -> Set(column) currently nullable *and* introduced within this same
  // diff, tracked sequentially in migration-application order so a later
  // `SET NOT NULL` on that column revokes its eligibility for the FK rule
  // below (matches real Postgres semantics: only a column that is still
  // nullable at the moment the FK is added lets legacy NULL-valued rows
  // bypass the constraint).
  const nullableNewColumnsByTable = new Map();
  const markNullable = (table, column) => {
    if (!nullableNewColumnsByTable.has(table)) nullableNewColumnsByTable.set(table, new Set());
    nullableNewColumnsByTable.get(table).add(column);
  };
  const clearNullable = (table, column) => {
    nullableNewColumnsByTable.get(table)?.delete(column);
  };

  for (const { file, statement } of statements) {
    if (!isAdditiveStatement(statement, { newTables, nullableNewColumnsByTable, baseFunctionNames })) {
      const acknowledged = reviewedAcknowledgement(file, statement, reviewed);
      if (acknowledged) {
        console.log(`[expand-contract-sql-v1] reviewed non-additive accepted in ${file}: ${acknowledged.reason}`);
      } else {
        onFail(`non-additive migration statement in ${file}: ${statement}`);
      }
    }
    // Statement-order-sensitive bookkeeping happens *after* the additivity
    // check so a statement is judged against the state that existed
    // immediately before it ran, not one that includes its own effect.
    if (/^ALTER TABLE\b/i.test(statement)) {
      const table = alteredTable(statement);
      for (const column of addedNullableColumns(statement)) markNullable(table, column);
      const notNulledColumn = setNotNullColumn(statement);
      if (notNulledColumn) clearNullable(table, notNulledColumn);
    }
  }
}

function isAdditiveStatement(statement, { newTables, nullableNewColumnsByTable, baseFunctionNames }) {
  if (/^(BEGIN|COMMIT)$/i.test(statement)) return true;
  if (/^CREATE (TABLE|TYPE|INDEX|EXTENSION|SEQUENCE)\b/i.test(statement)) return true;
  if (/^CREATE UNIQUE INDEX\b/i.test(statement)) {
    const table = indexedTable(statement);
    if (table === undefined) return false;
    if (newTables.has(table)) return true;
    const columns = uniqueIndexColumns(statement);
    // A unique index that includes the table's `id` primary key column is
    // trivially satisfied by every existing row (id already guarantees no
    // duplicate can exist in any superset of it) — safe on an existing
    // table regardless of legacy app awareness. This repo's schema
    // universally names its primary key column `id`.
    if (columns.includes('id')) return true;
    // A unique index whose ENTIRE column list is still nullable-and-newly-
    // added at this point in the diff (same eligibility test as the FK rule
    // below) is also additive: Postgres unique indexes never treat two NULLs
    // as colliding, and no pre-existing row can have a non-NULL value in a
    // column no old app instance has ever written to.
    const nullableColumns = nullableNewColumnsByTable.get(table);
    if (!nullableColumns) return false;
    return columns.length > 0 && columns.every((column) => nullableColumns.has(column));
  }
  if (/^COMMENT ON\b/i.test(statement)) return true;
  if (/^ALTER TYPE\b[\s\S]*\bADD VALUE\b/i.test(statement)) return true;
  if (/^CREATE (?:OR REPLACE )?FUNCTION\b/i.test(statement)) {
    const name = functionName(statement);
    return name !== undefined && !baseFunctionNames.has(name);
  }
  if (/^CREATE(?:\s+CONSTRAINT)?\s+TRIGGER\b/i.test(statement)) {
    const table = triggerTargetTable(statement);
    return table !== undefined && newTables.has(table);
  }
  if (/^ALTER TABLE\b[\s\S]*\bADD CONSTRAINT\b[\s\S]*\bFOREIGN KEY\b/i.test(statement)) {
    const table = alteredTable(statement);
    if (newTables.has(table)) return true;
    const nullableColumns = nullableNewColumnsByTable.get(table);
    if (!nullableColumns) return false;
    // Postgres FK checks use MATCH SIMPLE by default: a composite FK is
    // satisfied whenever *any* referencing column is NULL. A column this
    // same diff just added as nullable is guaranteed NULL for every
    // pre-existing row (no old app instance knows the column exists), so
    // attaching a FOREIGN KEY that includes it cannot reject legacy rows.
    return foreignKeyColumns(statement).some((column) => nullableColumns.has(column));
  }
  if (/^ALTER TABLE\b[\s\S]*\bADD CONSTRAINT\b/i.test(statement)) {
    return newTables.has(alteredTable(statement));
  }
  if (/^ALTER TABLE\b[\s\S]*\bADD COLUMN\b/i.test(statement)) {
    return !/\bNOT NULL\b/i.test(statement) || /\bDEFAULT\b/i.test(statement);
  }
  return false;
}

// runGit 과 달리 실패를 예외로 흘리지 않고 boolean 으로 돌려준다 — 조상이 아닌 것은
// 오류가 아니라 판정해야 할 상태다(runGit 은 git 이 non-zero 면 곧바로 fail() 로 종료한다).
/**
 * 분기점을 구한다. `runGit` 을 안 쓰는 이유는 **rc 1 이 오류가 아니기 때문**이다 — git 은
 * "공통 조상이 없다"를 rc 1 + 빈 출력으로 답한다(실측 2026-09-01). 그걸 `Command failed`
 * 로 뭉뚱그리면 읽는 사람이 원인을 못 짚는다.
 */
function mergeBaseOf(baseSha, headSha) {
  let out;
  try {
    out = execFileSync('git', ['merge-base', baseSha, headSha], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  } catch (error) {
    if (error?.status === 1) {
      // rc 1 = git 이 정상적으로 답한 "공통 조상 없음". **원인은 여기서 단정하지 않는다** —
      // 대신 그 순간의 저장소 상태를 찍는다. 예전엔 "얕은 클론이면 fetch 깊이를 늘려라"고
      // 적어 뒀는데, 이 저장소에서 그 조언은 **틀렸다**: 이게 실제로 터진 두 번(2026-09-01
      // #941 · 2026-09-02 #951) 모두 그 job 은 `fetch-depth: 0` 에 브랜치 630여 개를
      // 받은 상태였다. 읽는 사람은 이미 0 인 깊이를 늘리려 하게 된다.
      //
      // 원인은 여전히 미상이고, 그래서 **추측 대신 측정값을 남긴다.** 세 번째 발생 때
      // 이 줄들이 답을 준다.
      fail(
        `base 와 head 의 공통 조상을 찾지 못했다: ${baseSha} / ${headSha}\n`
        + `  ${describeRepoState(baseSha, headSha)}\n`
        + '  두 이력이 정말 무관하거나, 이 저장소가 분기점까지의 이력을 갖고 있지 않다.\n'
        + '  위 상태값으로 어느 쪽인지 가른다 — 얕은 저장소면 깊이 문제이고,\n'
        + '  얕지 않은데 양쪽 객체가 다 있으면 그건 아직 설명되지 않은 경우다.',
      );
    }
    fail(`git merge-base ${baseSha} ${headSha} failed${describeGitFailure(error)}`);
  }
  if (!out) fail(`git merge-base ${baseSha} ${headSha} 가 빈 값을 돌려줬다`);
  return out;
}

/**
 * 실패한 그 순간의 저장소 상태를 한 줄로 만든다 — **추측을 대신할 측정값.**
 *
 * 이 함수 자체가 죽으면 원래 진단까지 못 보게 되므로, 각 항목은 실패해도 `?` 로 남기고
 * 계속 간다. 진단을 돕는 코드가 진단을 가려서는 안 된다.
 */
function describeRepoState(baseSha, headSha) {
  const probe = (args, fallback = '?') => {
    try {
      return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || fallback;
    } catch {
      return fallback;
    }
  };
  const has = (sha) => {
    try {
      execFileSync('git', ['cat-file', '-e', `${sha}^{commit}`], { stdio: 'ignore' });
      return 'yes';
    } catch {
      return 'no';
    }
  };
  const shallow = probe(['rev-parse', '--is-shallow-repository']);
  return [
    `shallow=${shallow}`,
    `base객체=${has(baseSha)}`,
    `head객체=${has(headSha)}`,
    `base에서닿는커밋=${probe(['rev-list', '--count', baseSha])}`,
    `head에서닿는커밋=${probe(['rev-list', '--count', headSha])}`,
  ].join(' · ');
}

function isAncestorOf(ancestor, descendant) {
  try {
    // `stdio: 'ignore'` 였을 땐 git 의 말을 **받지도 않았다.** 고장을 가려내려면 stderr 가 필요하다.
    // `encoding` 은 진단 문구를 바꾸지 않는다 — `error.message` 에는 둘 다 `fatal: …` 이 실린다
    // (실측: 차이는 `error.stderr` 가 Uint8Array 냐 String 이냐뿐이고, describeGitFailure 는
    // message 만 쓴다). 그래도 명시한다 — runGit·mergeBaseOf 와 **세 호출부가 어긋나 있으면**
    // 나중에 누가 stderr 를 직접 읽도록 고칠 때 여기만 Buffer 라 조용히 달라진다.
    execFileSync('git', ['merge-base', '--is-ancestor', ancestor, descendant], {
      encoding: 'utf8',
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    return true;
  } catch (error) {
    // 맨 `catch { return false }` 는 **"조상이 아니다"(판정)와 "저장소가 고장났다"(오류)를
    // 같은 값으로 만든다.** 그래서 base 객체가 없거나 저장소가 깨져도 조용히 `false` 가 되고,
    // 호출부는 아무 일 없다는 듯 merge-base 로 내려가 거기서 죽는다 — **첫 신호를 여기서
    // 삼킨다.** git 은 이 둘을 rc 로 구분해 준다(실측 2026-09-01):
    //   rc 1   → 조상이 아니다. stderr 는 비어 있다. **정상적인 답이다.**
    //   rc 128 → `fatal: Not a valid commit name …` 류. **고장이다.**
    if (error?.status === 1) return false;
    fail(`git merge-base --is-ancestor ${ancestor} ${descendant} failed${describeGitFailure(error)}`);
  }
}

function runGit(args) {
  try {
    return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1024 * 1024 * 64 });
  } catch (error) {
    // 없던 건 **exit status** 다. stderr 는 원래도 안 사라졌다 — Node 가 `error.message`
    // 뒤에 붙여 준다(describeGitFailure 참조). 2026-09-01 로그에 아무 말이 없었던 건
    // 유실이 아니라 **rc 1 이라 stderr 가 실제로 비어 있었기** 때문이고, 그 사실을 알려면
    // rc 가 필요했다. 아래 판정들이 전부 rc 로 갈린다.
    fail(`git ${args.join(' ')} failed${describeGitFailure(error)}`);
  }
}

/**
 * `execFileSync` 가 던진 것에서 **밖에서 판단에 쓸 수 있는 것**만 뽑아 한 줄로 만든다.
 *
 * stderr 를 따로 붙이지 않는다 — Node 가 이미 `error.message` 뒤에 이어 준다(실측):
 *   rc 128 → `Command failed: git merge-base … \nfatal: Not a valid commit name …`
 *   rc 1   → `Command failed: git merge-base …`            (stderr 가 비어 있다)
 * 따로 붙이면 같은 문장이 두 번 나오거나, 아무 차이도 없는 분기가 하나 남는다.
 *
 * 없던 것은 **exit status** 다. 그리고 그게 이 게이트에서 실제로 갈리는 값이다 —
 * rc 1 은 git 의 정상적인 답이고 rc 128 은 고장이다.
 */
function describeGitFailure(error) {
  const status = typeof error?.status === 'number' ? ` (exit ${error.status})` : '';
  const details = error instanceof Error ? error.message : String(error);
  return `${status}: ${details}`;
}

function selfTest() {
  const safeSql = `
    CREATE TABLE "AssetRef" ("id" UUID NOT NULL);
    ALTER TABLE "AssetRef" ADD CONSTRAINT "AssetRef_pkey" PRIMARY KEY ("id");
    ALTER TABLE "User" ADD COLUMN "avatar" TEXT;
    CREATE INDEX "AssetRef_id_idx" ON "AssetRef"("id");
    CREATE UNIQUE INDEX "User_id_avatar_key" ON "User"("id", "avatar");
    ALTER TABLE "User" ADD COLUMN "assetRefId" TEXT;
    ALTER TABLE "User" ADD CONSTRAINT "User_assetRefId_fkey" FOREIGN KEY ("assetRefId") REFERENCES "AssetRef"("id");
    ALTER TABLE "User" ADD COLUMN "referralCode" TEXT;
    CREATE UNIQUE INDEX "User_referralCode_key" ON "User"("referralCode");
    CREATE TRIGGER "AssetRef_guard" BEFORE INSERT ON "AssetRef" FOR EACH ROW EXECUTE FUNCTION "asset_ref_guard"();
    CREATE OR REPLACE FUNCTION "asset_ref_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.id IS NULL THEN
        RAISE EXCEPTION 'id required; semicolon inside a dollar-quoted body must not split the statement';
      END IF;
      RETURN NEW;
    END;
    $$;
    BEGIN;
    COMMIT;
  `;
  const safe = parseStatements(safeSql).map((statement) => ({ file: 'safe.sql', statement }));
  const baseFunctionNames = new Set(['legacy_guard']);
  const failures = [];
  runAdditivityCheck(safe, baseFunctionNames, (message) => failures.push(message));
  if (failures.length > 0) fail(`safe fixture rejected: ${failures.join(' | ')}`);
  if (parseStatements(safeSql).length !== 13) {
    fail(`dollar-quote-aware parser mis-split the safe fixture (expected 13 statements, got ${parseStatements(safeSql).length})`);
  }

  const unsafeCases = [
    // Pre-existing negative controls (must still reject).
    'ALTER TABLE "User" DROP COLUMN "name"',
    'DROP INDEX "user_idx"',
    'CREATE UNIQUE INDEX "User_email_key" ON "User"("email")',
    'ALTER TABLE "User" ADD CONSTRAINT "required_fk" FOREIGN KEY ("x") REFERENCES "X"("id")',
    'DELETE FROM "User"',
    'ALTER TABLE "User" ADD COLUMN "required" TEXT NOT NULL',
    // New negative controls for the rules added in this revision.
    'CREATE TRIGGER "user_guard" BEFORE UPDATE ON "User" FOR EACH ROW EXECUTE FUNCTION "user_guard_fn"()',
    'CREATE OR REPLACE FUNCTION "legacy_guard"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$',
  ];
  for (const statement of unsafeCases) {
    const failuresForCase = [];
    runAdditivityCheck([{ file: 'unsafe.sql', statement }], baseFunctionNames, (message) => failuresForCase.push(message));
    if (failuresForCase.length === 0) fail(`unsafe fixture accepted: ${statement}`);
  }

  // Negative controls for the splitter itself. An unterminated delimiter used
  // to be absorbed to EOF, which folds every following statement into one blob
  // — the additivity check then inspects that blob instead of the real
  // statements and can report "passed" having verified almost nothing. Both
  // shapes must stop the gate outright.
  const unparsableCases = [
    ['an unterminated dollar-quoted block', 'CREATE FUNCTION f() RETURNS trigger AS $$ BEGIN RETURN NEW; END;'],
    ['an unterminated string literal', "INSERT INTO \"User\" (\"name\") VALUES ('never closed;"],
  ];
  for (const [label, sql] of unparsableCases) {
    let refused = false;
    let unexpected = null;
    try {
      parseStatements(sql, 'selftest.sql');
    } catch (error) {
      // 기대한 타입이 아니면 `refused` 가 false 로 남아 아래 메시지가 **"splitter 가
      // 삼켰다"** 라고 말한다 — 실제로는 삼킨 게 아니라 **다른 이유로 죽은** 것이다.
      // 소리 없이 통과하진 않지만 원인을 엉뚱한 데로 보낸다. 어떤 오류였는지 남긴다.
      refused = error instanceof UnparsableSqlError;
      if (!refused) unexpected = error;
    }
    if (!refused) {
      fail(unexpected
        ? `splitter threw an unexpected error for ${label}: ${unexpected?.message ?? unexpected}`
        : `splitter swallowed ${label} instead of refusing to parse it`);
    }
  }

  // A FK on an existing table's column is additive only while that column
  // is still nullable *at the point the FK statement runs* — an intervening
  // SET NOT NULL must revoke the exemption.
  const fkAfterNotNull = [
    { file: 'seq.sql', statement: 'ALTER TABLE "User" ADD COLUMN "planId" TEXT' },
    { file: 'seq.sql', statement: 'ALTER TABLE "User" ALTER COLUMN "planId" SET NOT NULL' },
    { file: 'seq.sql', statement: 'ALTER TABLE "User" ADD CONSTRAINT "User_planId_fkey" FOREIGN KEY ("planId") REFERENCES "Plan"("id")' },
  ];
  const fkAfterNotNullFailures = [];
  runAdditivityCheck(fkAfterNotNull, baseFunctionNames, (message) => fkAfterNotNullFailures.push(message));
  // Both the (always non-additive) SET NOT NULL and the FK that now targets
  // an already-required column must be rejected.
  if (
    fkAfterNotNullFailures.length !== 2 ||
    !fkAfterNotNullFailures.some((message) => message.includes('SET NOT NULL')) ||
    !fkAfterNotNullFailures.some((message) => message.includes('User_planId_fkey'))
  ) {
    fail('FK-after-SET-NOT-NULL must be rejected once nullability is revoked');
  }

  // A multi-column ALTER TABLE must register EVERY nullable column it adds,
  // not just the first — Prisma generates one ALTER TABLE with several ADD
  // COLUMN clauses, and the clause parser is anchored, so columns 2..n used to
  // be dropped. Both directions are asserted: the second added column earns the
  // unique-index exemption, and a NOT NULL DEFAULT column in the same statement
  // does not (it is not nullable, so a legacy row could collide on it).
  const multiColumnAccepted = [
    { file: 'multi.sql', statement: 'ALTER TABLE "User" ADD COLUMN "firstNew" TEXT, ADD COLUMN "secondNew" TEXT' },
    { file: 'multi.sql', statement: 'CREATE UNIQUE INDEX "User_secondNew_key" ON "User"("secondNew")' },
  ];
  const multiColumnAcceptedFailures = [];
  runAdditivityCheck(multiColumnAccepted, baseFunctionNames, (message) => multiColumnAcceptedFailures.push(message));
  if (multiColumnAcceptedFailures.length > 0) {
    fail(`non-first column of a multi-column ADD COLUMN lost its nullable-new status: ${multiColumnAcceptedFailures.join(' | ')}`);
  }

  const multiColumnRejected = [
    { file: 'multi.sql', statement: 'ALTER TABLE "User" ADD COLUMN "nullableNew" TEXT, ADD COLUMN "requiredNew" TEXT NOT NULL DEFAULT \'x\'' },
    { file: 'multi.sql', statement: 'CREATE UNIQUE INDEX "User_requiredNew_key" ON "User"("requiredNew")' },
  ];
  const multiColumnRejectedFailures = [];
  runAdditivityCheck(multiColumnRejected, baseFunctionNames, (message) => multiColumnRejectedFailures.push(message));
  if (!multiColumnRejectedFailures.some((message) => message.includes('User_requiredNew_key'))) {
    fail('a NOT NULL column added alongside a nullable one must not earn the unique-index exemption');
  }

  // A unique index on an existing table without the `id` column, and with no
  // preceding nullable ADD COLUMN for its own column(s) in this diff, must
  // still be rejected even when the table happens to be mentioned elsewhere.
  const uniqueIndexWithoutId = [
    { file: 'idx.sql', statement: 'CREATE UNIQUE INDEX "User_planId_key" ON "User"("planId")' },
  ];
  const uniqueIndexFailures = [];
  runAdditivityCheck(uniqueIndexWithoutId, baseFunctionNames, (message) => uniqueIndexFailures.push(message));
  if (uniqueIndexFailures.length !== 1) fail('unique index on existing table without id must be rejected');

  // A unique index on an existing table IS additive when its column was
  // added nullable earlier in the same diff (mirrors the FK rule above) —
  // and, symmetrically, an intervening SET NOT NULL must revoke that too.
  const uniqueIndexOnNullableNewColumn = [
    { file: 'idx2.sql', statement: 'ALTER TABLE "User" ADD COLUMN "referralCode" TEXT' },
    { file: 'idx2.sql', statement: 'CREATE UNIQUE INDEX "User_referralCode_key2" ON "User"("referralCode")' },
  ];
  const uniqueIndexOnNullableNewColumnFailures = [];
  runAdditivityCheck(
    uniqueIndexOnNullableNewColumn,
    baseFunctionNames,
    (message) => uniqueIndexOnNullableNewColumnFailures.push(message),
  );
  if (uniqueIndexOnNullableNewColumnFailures.length !== 0) {
    fail('unique index on a nullable-new column must be accepted');
  }
  const uniqueIndexAfterNotNull = [
    { file: 'idx3.sql', statement: 'ALTER TABLE "User" ADD COLUMN "referralCode" TEXT' },
    { file: 'idx3.sql', statement: 'ALTER TABLE "User" ALTER COLUMN "referralCode" SET NOT NULL' },
    { file: 'idx3.sql', statement: 'CREATE UNIQUE INDEX "User_referralCode_key3" ON "User"("referralCode")' },
  ];
  const uniqueIndexAfterNotNullFailures = [];
  runAdditivityCheck(
    uniqueIndexAfterNotNull,
    baseFunctionNames,
    (message) => uniqueIndexAfterNotNullFailures.push(message),
  );
  if (
    uniqueIndexAfterNotNullFailures.length !== 2 ||
    !uniqueIndexAfterNotNullFailures.some((message) => message.includes('SET NOT NULL')) ||
    !uniqueIndexAfterNotNullFailures.some((message) => message.includes('User_referralCode_key3'))
  ) {
    fail('unique-index-after-SET-NOT-NULL must be rejected once nullability is revoked');
  }

  // The reviewed-non-additive escape hatch accepts EXACTLY one (file, statement)
  // pair and nothing else: a statement not on the list, the same statement in a
  // different file, and a different statement in the same file must all still be
  // rejected. Whitespace differences must not defeat the match.
  const reviewedAllow = [
    { file: 'reviewed.sql', statement: 'CREATE UNIQUE INDEX "X_a_b_key" ON "X"("a", "b")', reason: 'test' },
  ];
  const runReviewed = (input) => {
    const messages = [];
    runAdditivityCheck(input, baseFunctionNames, (message) => messages.push(message), reviewedAllow);
    return messages;
  };
  if (
    runReviewed([{ file: 'reviewed.sql', statement: 'CREATE UNIQUE INDEX  "X_a_b_key"  ON "X"("a", "b")' }]).length !== 0
  ) {
    fail('a reviewed-allowlisted non-additive statement must be accepted (whitespace-insensitively)');
  }
  if (runReviewed([{ file: 'reviewed.sql', statement: 'CREATE UNIQUE INDEX "X_c_key" ON "X"("c")' }]).length !== 1) {
    fail('a non-additive statement absent from the allowlist must still be rejected');
  }
  if (runReviewed([{ file: 'other.sql', statement: 'CREATE UNIQUE INDEX "X_a_b_key" ON "X"("a", "b")' }]).length !== 1) {
    fail('the allowlist must be scoped to its exact file, not match the same statement elsewhere');
  }

  // User-approved default visibility backfill is scoped to one immutable statement.
  {
    const file = 'apps/v1_api/prisma/migrations/20261023120000_default_public_user_records/migration.sql';
    const sql = readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');
    const statements = parseStatements(sql, file).map(statement => ({ file, statement }));
    const check = (input) => {
      const failures = [];
      runAdditivityCheck(input, baseFunctionNames, message => failures.push(message));
      return failures;
    };
    if (statements.length !== 1 || check(statements).length !== 0) fail('record default migration must pass its exact review');
    const row = statements[0];
    for (const changed of [
      { ...row, file: 'other.sql' },
      { ...row, statement: row.statement.replace('NOT EXISTS', 'EXISTS') },
      { ...row, statement: row.statement.replace("= 'active'", "<> 'active'") },
      { ...row, statement: row.statement.replace('DO NOTHING', "DO UPDATE SET state = 'GRANTED'") },
    ]) {
      if (check([changed]).length === 0) fail('record default approval must reject changed scope or overwrite semantics');
    }
    console.log('[expand-contract-sql-v1] default public records review controls passed');
  }

  // Exercise the actual league-image migration and its production review entry.
  // A different predicate, destination column or file must not inherit approval.
  {
    const file = 'apps/v1_api/prisma/migrations/20261016070000_league_list_image/migration.sql';
    const sql = readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');
    const statements = parseStatements(sql, file).map((statement) => ({ file, statement }));
    const check = (input) => {
      const messages = [];
      runAdditivityCheck(input, baseFunctionNames, (message) => messages.push(message));
      return messages;
    };
    if (check(statements).length !== 0) fail('the real league-image migration must pass its exact review');
    const backfill = statements.find(({ statement }) => /^UPDATE\s/.test(statement));
    if (!backfill) fail('league-image migration backfill is missing');
    const negatives = [
      { ...backfill, file: 'other.sql' },
      { ...backfill, statement: backfill.statement.replace("'regular_league'", "'regular_tournament'") },
      { ...backfill, statement: backfill.statement.replace('"list_image_url"', '"cover_image_url"') },
    ];
    if (negatives.some((statement) => check([statement]).length !== 1)) {
      fail('league-image approval must reject other files, scopes and destination columns');
    }
    console.log('[expand-contract-sql-v1] league-image migration review controls passed');
  }

  // **allowlist 의 객체가 닫혔는지 본다.** 이 파일은 한 배열에 항목을 모으는데, 양쪽
  // 브랜치가 각각 항목을 추가하면 3-way merge 가 객체 하나를 닫지 않고 붙여 놓는 일이
  // 생긴다(2026-09-04 실사고, #1004·#1007 에서 두 번). 그러면 뒤 항목의 키가 앞 항목을
  // **덮어써 항목 하나가 조용히 죽는다** — 문법은 온전하니 `node --check` 도, 게이트 실행도
  // (덮인 항목을 안 쓰는 PR 이면) 통과한다.
  //
  // 소스에서 `file:` 줄 수와 항목 수가 같은지 비교한다. 한 객체에 `file` 이 둘이면 항목 수가
  // 줄어들어 여기서 걸린다.
  {
    const source = readFileSync(new URL(import.meta.url), 'utf8');
    const fileKeyLines = (source.match(/^ {4}file: /gm) ?? []).length;
    if (fileKeyLines !== REVIEWED_NON_ADDITIVE.length) {
      fail(
        `allowlist 항목이 뭉쳤다: 소스의 file: 줄 ${fileKeyLines}개 vs 배열 길이 ` +
          `${REVIEWED_NON_ADDITIVE.length}개 — 닫히지 않은 객체가 있어 항목이 서로를 덮고 있다`,
      );
    }
  }
  {
    const file = 'apps/v1_api/prisma/migrations/20261106130000_knockout_display_names/migration.sql';
    const repairs = REVIEWED_NON_ADDITIVE.filter(entry => entry.file === file);
    if (repairs.length !== 3) fail('knockout label repair requires exactly three reviewed statements');
    for (const entry of repairs) {
      const failures = [];
      runAdditivityCheck([{ file: 'unreviewed-label-repair.sql', statement: entry.statement }], new Set(), message => failures.push(message));
      if (failures.length !== 1) fail('knockout label repair review must not allow another file');
      const changed = entry.statement.replace(/knockout_display_repairs/g, 'unreviewed_repairs');
      const changedFailures = [];
      runAdditivityCheck([{ file, statement: changed }], new Set(), message => changedFailures.push(message));
      if (changedFailures.length !== 1) fail('knockout label repair review must reject changed SQL');
    }
  }
  console.log('[expand-contract-sql-v1] allowlist 객체 무결성 통과');
  console.log('[expand-contract-sql-v1] negative controls passed');

  baseResolutionSelfTest();
  baseFailureDiagnosticsSelfTest();
}

/**
 * base 해석이 **실패할 때 무엇을 말하는가**를 검증한다.
 *
 * 위 baseResolutionSelfTest 는 해석이 **성공하는** 경로만 본다. 그런데 2026-09-01 에 실제로
 * 터진 것은 실패 경로였고, 그때 로그에 남은 건 `Command failed: git merge-base …` 한 줄뿐이라
 * **원인을 아무도 못 짚었다**(가설이 여러 개 나왔고 전부 증거와 충돌했다). 그래서 여기서는
 * 판정 결과가 아니라 **메시지가 원인을 담는지**를 본다.
 *
 * ⚠️ 이 대조군은 **프로덕션 실패를 재현하지 않는다.** 그 실패의 원인은 아직 미상이다
 * (그 CI job 은 `fetch-depth: 0` 이고 두 SHA 는 체크아웃된 머지 커밋의 부모였다 — 아래 두
 * 모양 어느 쪽도 아니다). 여기서 덮는 것은 **git 이 실패를 알리는 두 가지 방식**이고,
 * 목적은 다음번에 게이트가 **스스로 원인을 말하게** 하는 것이다.
 */
function baseFailureDiagnosticsSelfTest() {
  const origin = mkdtempSync(join(tmpdir(), 'ec-origin-'));
  const shallow = mkdtempSync(join(tmpdir(), 'ec-shallow-'));
  const gitIn = (repo) => (...args) =>
    execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const git = gitIn(origin);
  const commitIn = (repo, dir, sql, message) => {
    mkdirSync(join(repo, 'apps/v1_api/prisma/migrations', dir), { recursive: true });
    writeFileSync(join(repo, 'apps/v1_api/prisma/migrations', dir, 'migration.sql'), `${sql}\n`);
    gitIn(repo)('add', '-A');
    gitIn(repo)('-c', 'user.email=selftest@local', '-c', 'user.name=selftest', 'commit', '-qm', message);
    return gitIn(repo)('rev-parse', 'HEAD');
  };
  /** 게이트를 돌려 **종료코드와 사람이 읽을 메시지**를 함께 받는다. */
  const gateRun = (repo, base, head) => {
    try {
      execFileSync(process.execPath, [SELF_PATH, base, head], {
        cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
      });
      return { code: 0, text: '' };
    } catch (error) {
      return { code: error?.status ?? -1, text: `${error?.stdout ?? ''}${error?.stderr ?? ''}` };
    }
  };
  const expectMessage = (label, got, needles) => {
    if (got.code === 0) fail(`base failure self-test: ${label} 은 실패해야 하는데 통과했다`);
    for (const needle of needles) {
      if (!got.text.includes(needle)) {
        fail(`base failure self-test: ${label} 메시지에 "${needle}" 이 없다 — 받은 것: ${got.text.trim()}`);
      }
    }
  };

  try {
    git('init', '-q', '.');
    const fork = commitIn(origin, '20260101000000_base', 'CREATE TABLE "Thing" ("id" UUID NOT NULL);', 'base');
    git('checkout', '-q', '-b', 'mainline');
    const movedTip = commitIn(origin, '20260103000000_other', 'ALTER TABLE "Thing" ADD COLUMN "other" TEXT;', 'other');
    git('checkout', '-q', fork);
    git('checkout', '-q', '-b', 'feature');
    const featureHead = commitIn(origin, '20260102000000_safe', 'ALTER TABLE "Thing" ADD COLUMN "note" TEXT;', 'safe');

    // (A) 형식은 맞지만 **없는** base — base 가 force-push 로 사라지면 실제로 생긴다.
    //
    //     ⚠️ `Not a valid commit name` 만 단언하면 **이 케이스는 헛돈다.** isAncestorOf 를
    //     예전의 맨 catch 로 되돌려도 통과하기 때문이다 — 거기서 조용히 false 가 된 뒤
    //     mergeBaseOf 가 같은 rc 128 을 다시 만나 같은 문장을 뱉는다(실제로 변이를 걸어
    //     확인했다: 통과했다). 그러니 여기서 봐야 하는 건 문구가 아니라 **어느 층이 먼저
    //     보고하는가** 다. 고장은 처음 감지되는 자리에서 이름을 대야 한다 — 한 층 미뤄지면
    //     읽는 사람은 "조상이 아니었나 보다" 라고 잘못 읽는다.
    const missing = '0'.repeat(40);
    expectMessage('없는 base SHA', gateRun(origin, missing, featureHead), [
      '--is-ancestor',
      'Not a valid commit name',
    ]);

    // (B) 객체는 있는데 **분기점이 없는** 저장소. 얕게 받은 두 tip 이 그 모양이다.
    //     git 은 이걸 rc 1 + **빈 stderr** 로 답한다 — 그래서 stderr 를 실어도 아무 말이 없고,
    //     게이트가 직접 문장을 만들어 줘야 한다.
    gitIn(shallow)('init', '-q', '.');
    gitIn(shallow)('remote', 'add', 'origin', origin);
    gitIn(shallow)('fetch', '-q', '--depth=1', 'origin', 'mainline', 'feature');
    //     문구만 보면 부족하다 — **원인을 가를 상태값이 실제로 실려 있는지**까지 본다.
    //     이게 없으면 다음 사람이 또 추측한다(예전 메시지는 '얕은 클론이면 깊이를 늘려라'
    //     라고 단정했는데, 실제로 터진 두 번 다 그 job 은 fetch-depth: 0 이었다).
    expectMessage('분기점이 없는 저장소', gateRun(shallow, movedTip, featureHead), [
      '공통 조상', 'shallow=', 'base객체=', 'head객체=',
    ]);

    console.log('[expand-contract-sql-v1] base failure diagnostics passed');
  } finally {
    rmSync(origin, { recursive: true, force: true });
    rmSync(shallow, { recursive: true, force: true });
  }
}

/**
 * base 해석(조상 여부에 따른 diff base 선택)을 임시 저장소로 검증한다.
 *
 * 이 케이스가 없으면 조상이 아닐 때의 동작을 CI 가 전혀 보지 못한다 — 실제로 그 구간이
 * 비어 있어서, 대상 브랜치가 전진할 때마다 무관한 PR 이 죽는 결함이 오래 남아 있었다.
 * 특히 C 케이스(조상이 아니면서 위험한 마이그레이션)가 중요하다: base 를 느슨하게 고르면
 * 게이트가 조용히 fail-open 되는데, 그건 원래 결함보다 훨씬 나쁘다.
 */
function baseResolutionSelfTest() {
  const repo = mkdtempSync(join(tmpdir(), 'ec-gate-'));
  const git = (...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const commit = (dir, sql, message) => {
    mkdirSync(join(repo, 'apps/v1_api/prisma/migrations', dir), { recursive: true });
    writeFileSync(join(repo, 'apps/v1_api/prisma/migrations', dir, 'migration.sql'), `${sql}\n`);
    git('add', '-A');
    git('-c', 'user.email=selftest@local', '-c', 'user.name=selftest', 'commit', '-qm', message);
    return git('rev-parse', 'HEAD');
  };
  const gateExits = (base, head) => {
    try {
      execFileSync(process.execPath, [SELF_PATH, base, head], { cwd: repo, stdio: ['ignore', 'ignore', 'pipe'], encoding: 'utf8' });
      return 0;
    } catch (error) {
      // 맨 `catch { return 1 }` 은 **게이트가 판정으로 exit 1 한 것**과 **자식이 아예 못 뜬
      // 것**을 같은 값으로 만든다. 이 PR 작업 중에 실제로 당했다 — SELF_PATH 가 TDZ 라
      // `node undefined` 가 실행됐고, 그것도 exit 1 이라 "게이트가 잘못 판정한다"로 보였다.
      //
      // **종료코드로는 못 가른다** — node 가 스크립트를 못 찾아도 1 이다(실측). 가를 수 있는
      // 것은 게이트가 자기 판정 경로에서 **반드시 찍는 표식**이다. 표식 없이 죽었으면 그건
      // 판정이 아니라 고장이니 삼키지 않는다.
      const text = String(error?.stderr ?? '');
      if (text.includes('[expand-contract-sql-v1]')) return 1;
      throw new Error(`게이트를 띄우지 못했다 (exit ${error?.status}): ${text.trim() || error?.message}`);
    }
  };

  try {
    git('init', '-q', '.');
    const fork = commit('20260101000000_base', 'CREATE TABLE "Thing" ("id" UUID NOT NULL);', 'base');

    git('checkout', '-q', '-b', 'safe');
    const safeHead = commit('20260102000000_safe', 'ALTER TABLE "Thing" ADD COLUMN "note" TEXT;', 'safe');

    git('checkout', '-q', fork);
    git('checkout', '-q', '-b', 'risky');
    const riskyHead = commit('20260102000000_risky', 'ALTER TABLE "Thing" DROP COLUMN "id";', 'risky');

    // 대상 브랜치가 그사이 전진해 fork 이후로 벌어진다 — 여기서 조상 관계가 깨진다.
    git('checkout', '-q', fork);
    git('checkout', '-q', '-b', 'mainline');
    const movedTip = commit('20260103000000_other', 'ALTER TABLE "Thing" ADD COLUMN "other" TEXT;', 'other');

    const cases = [
      ['ancestor base, additive migration', fork, safeHead, 0],
      ['moved base, additive migration', movedTip, safeHead, 0],
      ['moved base, destructive migration', movedTip, riskyHead, 1],
      ['ancestor base, destructive migration', fork, riskyHead, 1],
    ];
    for (const [label, base, head, expected] of cases) {
      const actual = gateExits(base, head);
      if (actual !== expected) fail(`base resolution self-test: ${label} expected exit ${expected}, got ${actual}`);
    }
    console.log('[expand-contract-sql-v1] base resolution controls passed');
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
}

function fail(message) {
  console.error(`[expand-contract-sql-v1] ${message}`);
  process.exit(1);
}
