import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { LOGIN_SECURITY_POLICY } from '../auth/login-security/login-security.policy';
import { MARKETING_RECONFIRM_INTERVAL_YEARS } from '../marketing-consent/marketing-consent-policy';
import { DAILY_ACTIVITY_RETENTION_DAYS } from '../metrics/daily-metrics';
import { SMS_DAILY_CAP } from '../verification/sms-daily-cap.service';

const DAY_MS = 24 * 60 * 60_000;

type Release = {
  policyId: string;
  code: string;
  document: Record<string, string | boolean> & { id: string; content: string; contentHash: string; effectiveAt: string };
};

const sqlLiteral = (text: string) => `'${text.replace(/'/g, "''")}'`;
const digest = (algorithm: 'sha256' | 'md5', text: string) => createHash(algorithm).update(text, 'utf8').digest('hex');
// The columns are timestamp without time zone holding UTC wall-clock time, whatever the session TimeZone is.
const utcWallClock = (instant: string) => `('${instant}'::timestamptz AT TIME ZONE 'UTC')`;

describe('immutable privacy_policy v1.9', () => {
  const root = path.resolve(__dirname, '../../prisma');
  const read = (relative: string) => readFileSync(path.join(root, relative), 'utf8');
  const release = JSON.parse(read('data/managed-terms-privacy-v1.9.json'));
  const policies: Release[] = release.policies;
  const privacy = policies.find((policy) => policy.code === 'privacy_policy')!;
  const v18 = (JSON.parse(read('data/managed-terms-privacy-v1.8.json')).policies as Release[]).find(
    (policy) => policy.code === 'privacy_policy',
  )!;
  const sql = read('migrations/20261220090000_privacy_policy_v19_logs_and_notifications/migration.sql');
  // Statements end at an INSERT's conflict clause or at a DO block's closing tag (the block body has its own `;`).
  const statements = sql.replace(/^--.*\n/gm, '').split(/(?<=DO NOTHING|\$);\n/).filter((statement) => statement.trim());
  const content = privacy.document.content;
  const v18Content = v18.document.content;
  // The text between a numbered section heading line and the next one, so a phrase is checked in the section it belongs to.
  const between = (from: string, to: string) => {
    const start = content.indexOf(`\n${from}\n`);
    const end = content.indexOf(`\n${to}\n`, start + 1);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    return content.slice(start, end);
  };

  it('appends v1.9 as a non-reconsent revision of the published v1.8 and leaves signup_privacy alone', () => {
    const { policyId, document } = privacy;
    expect(policies.map((policy) => policy.code)).toEqual(['privacy_policy']);
    expect(policyId).toBe(v18.policyId);
    expect(document).toMatchObject({ version: 'v1.9', supersedesDocumentId: v18.document.id, requiresReconsent: false });
    expect(document.contentHash).toBe(digest('sha256', document.content));
    expect(statements[0]).toContain(`VALUES (${sqlLiteral(document.id)}, ${sqlLiteral(policyId)}, 'v1.9'`);
    expect(statements[0]).toContain(
      `${sqlLiteral(document.content)}, '${document.contentHash}', ${sqlLiteral(String(document.changeSummary))}, false, 'published'::"V1TermsDocumentStatus", ` +
        `${utcWallClock(document.effectiveAt)}, (CURRENT_TIMESTAMP AT TIME ZONE 'UTC'), '${v18.document.id}'`,
    );
  });

  it('guards against a conflicting row by its exact digest and effective time', () => {
    const { document } = privacy;
    expect(statements[1]).toContain(`"content_hash" = '${document.contentHash}' AND md5("content") = '${digest('md5', document.content)}'`);
    expect(statements[1]).toContain(`"effective_at" = ${utcWallClock(document.effectiveAt)} AND`);
    expect(statements[1]).toContain(`"supersedes_document_id" = '${v18.document.id}'`);
    expect(statements[1]).toContain(`RAISE EXCEPTION 'Privacy v1.9 canonical document conflict'`);
  });

  it('only inserts and never rewrites legal history', () => {
    expect(sql).not.toMatch(/\b(?:UPDATE\s+"|DELETE\s+FROM|TRUNCATE|DROP)\b/i);
    expect(statements).toHaveLength(2);
    expect(sql.match(/ON CONFLICT \("policy_id", "version"\) DO NOTHING/g)).toHaveLength(1);
  });

  it('takes effect at the start of the KST day the body names, and nowhere else carries a date of its own', () => {
    // KST is a fixed UTC+9 offset with no daylight saving time.
    const kst = new Date(new Date(privacy.document.effectiveAt).getTime() + 9 * 60 * 60 * 1000);
    expect(kst.toISOString().slice(11)).toBe('00:00:00.000Z');
    const effectiveDate = `${kst.getUTCFullYear()}년 ${kst.getUTCMonth() + 1}월 ${kst.getUTCDate()}일`;
    expect(new Date(privacy.document.effectiveAt).getTime()).toBeGreaterThan(new Date(v18.document.effectiveAt).getTime());
    expect(content.split(effectiveDate)).toHaveLength(3);
    expect(content).toContain(`이 개인정보처리방침은 ${effectiveDate}부터 적용됩니다.`);
    expect(content.trimEnd().endsWith(`최종 변경일: ${effectiveDate}`)).toBe(true);
    expect(content).not.toContain('2026년 11월 23일');
  });

  it('adds abuse prevention as a purpose without renumbering the earlier ones', () => {
    expect(content).toContain('9. 이벤트, 대회, 제휴 혜택 안내\n10. 부정 이용 방지 및 서비스 보안(인증번호 발송 남용 방지,');
  });

  it('says the abuse-prevention records hold only keyed hashes of phone, email and IP', () => {
    expect(content).toContain('부정 이용 방지를 위해 자동 생성되는 정보:\n휴대전화 인증번호 발송 횟수, 로그인 시도 결과.');
    expect(content).toContain('원래 값으로 되돌릴 수 없는 값(해시)으로 바꾸어 기록합니다.');
  });

  it('states the retention the purge job and the log stores apply', () => {
    // A changed purge window needs a new policy revision, not an edit here. The 90-day (logs/nginx/ S3 lifecycle rule) and
    // 30-day (edge WAF log group) periods live in AWS, outside this repository.
    expect(SMS_DAILY_CAP.retentionMs).toBe(30 * DAY_MS);
    expect(LOGIN_SECURITY_POLICY.attemptRetentionMs).toBe(30 * DAY_MS);
    expect(content).toContain('인증번호 발송 횟수와 로그인 시도 기록:\n기록한 날부터 30일');
    expect(content).toContain('서비스 접속 기록(웹 서버 접속 로그):\n기록한 날부터 90일.');
    expect(content).toContain('웹 방화벽이 차단하거나 점검 대상으로 표시한 요청의 기록:\n기록한 날부터 30일');
    expect(content).toContain('웹 방화벽 기록 보관(AWS WAF, 미국 버지니아 북부 리전)');
  });

  it('lists the push-open and daily-activity records with the other usage records it collects', () => {
    expect(between('2. 처리하는 개인정보 항목', '3. 개인정보의 보유 및 이용 기간')).toContain(
      '서비스 이용 기록, 푸시 알림 열람 기록(열람 일시), 일별 활동 기록(서비스를 이용한 날짜), 접속 로그(',
    );
  });

  it('keeps the daily activity record for the days the purge job keeps it, and keeps the date totals', () => {
    expect(DAILY_ACTIVITY_RETENTION_DAYS).toBe(90);
    expect(between('3. 개인정보의 보유 및 이용 기간', '4. 만 14세 미만 아동의 개인정보 처리')).toContain(
      '접속·이용 기록(일별 활동 기록):\n기록한 날부터 90일이 지나면 파기합니다. 날짜별 합계 숫자는 개인을 알아볼 수 없어 계속 보관합니다.',
    );
  });

  it('names the member id Google Analytics receives in the Google block of the cross-border section', () => {
    const google = between('16. 쿠키와 개인정보의 국외 이전', '17. 개인정보처리방침의 변경').split('\n\n').find((block) =>
      block.startsWith('Google LLC('),
    );
    expect(google).toContain('서비스 이용 통계 분석(Google Analytics) — 쿠키 식별값, 회원 식별값(가명 처리된 번호), 방문한 화면 주소,');
    expect(v18Content).not.toContain('회원 식별값(가명 처리된 번호)');
  });

  it('consigns the KakaoTalk Alimtalk to Solapi and Kakao with the phone number and the match notice as the items', () => {
    const consignment = between('6. 개인정보 처리업무의 위탁', '7. 개인정보의 파기 절차 및 방법');
    expect(consignment).toContain(
      '솔라피 주식회사(SOLAPI):\n휴대전화 인증번호 문자 발송, 카카오 알림톡 발송(휴대전화번호, 경기 안내 내용)\n\n',
    );
    expect(consignment).toContain('\n\n주식회사 카카오:\n카카오 알림톡 전달(휴대전화번호, 경기 안내 내용)\n\n');
    // v1.8 dropped the Alimtalk text because nothing sent it; the v1.8 spec keeps pinning that.
    expect(v18Content).not.toContain('알림톡');
  });

  it('records the optional marketing consent: what is kept, where to withdraw, and the two-year notice', () => {
    expect(MARKETING_RECONFIRM_INTERVAL_YEARS).toBe(2);
    expect(between('2. 처리하는 개인정보 항목', '3. 개인정보의 보유 및 이용 기간')).toContain(
      '광고성 정보 수신 동의(선택) 시:\n동의 여부, 동의 일시, 동의 방법(회원가입 화면 또는 알림 설정)\n\n',
    );
    const rights = between('8. 이용자의 권리', '9. 개인정보의 안전성 확보조치');
    expect(rights).toContain('광고성 정보의 수신 동의는 선택이며, 동의하지 않아도 서비스를 이용할 수 있습니다.');
    expect(rights).toContain('철회는 내 정보 > 알림 설정에서 언제든 할 수 있습니다.');
    expect(rights).toContain('회사는 동의한 이용자에게 2년마다 수신 동의 여부를 다시 알립니다.');
    // The marketing purpose it refers to is the existing purpose 9, which stays word for word.
    expect(content).toContain('9. 이벤트, 대회, 제휴 혜택 안내\n');
  });

  it('keeps every numbered section heading and purpose of v1.8', () => {
    const numbered = v18.document.content.split('\n').filter((line) => /^\d+\. /.test(line));
    const lines = new Set(content.split('\n'));
    expect(numbered.length).toBeGreaterThan(20);
    expect(numbered.filter((line) => !lines.has(line))).toEqual([]);
  });
});
