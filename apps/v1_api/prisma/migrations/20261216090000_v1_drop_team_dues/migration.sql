-- 팀 회비 관리(회비 PR①·②) 제거 — 회비 설정·청구·납부 테이블과 enum 삭제
--
-- ## 왜 지우나
-- 회비 관리 기능을 걷어내기로 했다(2026-12-16). 같은 변경에서 회비 탭의 납부·현황 화면, 회비 API,
-- 회비 알림을 모두 지웠고, 이 테이블을 읽거나 쓰는 코드는 0 이다
-- (`git grep -i -E "TeamDues|team_dues" -- apps` 가 남기는 것은 이 테이블을 만든 옛 마이그레이션, 이 파일,
-- 스키마 해시 바인딩 주석뿐). 팀 정보의 '월 회비'(v1_teams.membership_fee)는 그대로 둔다.
--
-- ## 되돌릴 수 없다
-- 이 테이블들은 alpha 에만 있었다(운영 main 에는 만든 마이그레이션이 아직 나간 적이 없다). DROP 뒤 복원할 수
-- 없으므로 DROP 전에 행 수를 NOTICE 로 남긴다.
--
-- ## 배포 순서 전제
-- `prisma migrate deploy` 는 컨테이너 재생성 전에 돈다. alpha 에서는 그 몇 초 동안 옛 컨테이너의 회비 탭 요청이
-- 실패할 수 있다 — 지우는 기능 자체의 화면이라 받아들인다. 운영은 만드는 마이그레이션과 이 마이그레이션이 한 번에
-- 적용되고 옛 운영 코드는 이 테이블을 모르므로 영향이 없다. 모든 문장이 IF EXISTS 라 다시 돌려도 아무것도 바꾸지 않는다.
DO $$
DECLARE
  bill_count bigint;
  charge_count bigint;
  setting_count bigint;
BEGIN
  IF to_regclass('public.v1_team_dues_settings') IS NULL THEN
    RAISE NOTICE 'team-dues-drop: tables already gone, skipping';
    RETURN;
  END IF;
  EXECUTE 'SELECT count(*) FROM v1_team_dues_settings' INTO setting_count;
  IF to_regclass('public.v1_team_dues_bills') IS NOT NULL THEN
    EXECUTE 'SELECT count(*) FROM v1_team_dues_bills' INTO bill_count;
    EXECUTE 'SELECT count(*) FROM v1_team_dues_charges' INTO charge_count;
  END IF;
  RAISE NOTICE 'team-dues-drop: settings = %, charges = %, bills = %', setting_count, charge_count, bill_count;
END $$;

DROP TABLE IF EXISTS "v1_team_dues_bills";

DROP TABLE IF EXISTS "v1_team_dues_charges";

DROP TABLE IF EXISTS "v1_team_dues_settings";

DROP TYPE IF EXISTS "V1TeamDuesBillStatus";

DROP TYPE IF EXISTS "V1TeamDuesChargeKind";
