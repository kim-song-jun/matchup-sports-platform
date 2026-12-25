import {
  compareRecruiting,
  effectiveClosedReason,
  isRecruitmentOpen,
  isRecruitmentScheduled,
  matchesPreferredPosition,
  matchesRecruitingPreference,
  normalizeRecruitmentAgeGroups,
  normalizeRecruitmentMessage,
  normalizeRecruitmentPeriod,
  normalizeRecruitmentPositions,
  parseCodeList,
  passesPositionFilter,
  recruitmentLockReason,
  recruitmentPeriodDates,
  recruitmentScanAction,
  recruitmentSummary,
  type RecruitingCandidate,
  type RecruitingPreference,
} from './team-recruitment';

/** KST 2026-12-07(월) 12:00. */
const NOW = new Date('2026-12-07T03:00:00.000Z');
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const at = (offsetMs: number) => new Date(NOW.getTime() + offsetMs);

const openTeam = { status: 'active', deletedAt: null, joinPolicy: 'approval_required', memberCount: 8, profile: { memberGoalCount: 20 } };
const row = (overrides: Partial<{ positions: string[]; ageGroups: string[]; message: string | null; startedAt: Date; endsAt: Date; closedAt: Date | null }> = {}) => ({
  positions: ['ALA', 'PIVO'],
  ageGroups: ['20s', '30s'],
  gender: null,
  message: '주말 아침 풋살',
  startedAt: at(-2 * DAY),
  endsAt: at(28 * DAY),
  closedAt: null,
  ...overrides,
});

describe('팀원 모집 규칙', () => {
  describe('recruitmentLockReason — 켤 수 없는 팀', () => {
    it('가입을 받는 팀은 잠기지 않는다(정원 미설정 포함)', () => {
      expect(recruitmentLockReason(openTeam)).toBeNull();
      expect(recruitmentLockReason({ ...openTeam, profile: { memberGoalCount: null } })).toBeNull();
      expect(recruitmentLockReason({ ...openTeam, profile: null })).toBeNull();
    });

    it('정원이 다 차면 TEAM_FULL, 가입을 닫으면 JOIN_CLOSED, 보관된 팀은 TEAM_NOT_ACTIVE', () => {
      expect(recruitmentLockReason({ ...openTeam, memberCount: 20 })).toBe('TEAM_FULL');
      expect(recruitmentLockReason({ ...openTeam, joinPolicy: 'closed', memberCount: 20 })).toBe('JOIN_CLOSED');
      expect(recruitmentLockReason({ ...openTeam, status: 'archived' })).toBe('TEAM_NOT_ACTIVE');
      expect(recruitmentLockReason({ ...openTeam, deletedAt: at(-HOUR) })).toBe('TEAM_NOT_ACTIVE');
    });
  });

  describe('isRecruitmentOpen·recruitmentSummary — 방문자에게 보이는 모집', () => {
    it('끄지 않았고 기간이 남았고 팀이 가입을 받으면 요약을 준다', () => {
      expect(recruitmentSummary(row(), openTeam, NOW)).toEqual({
        positions: ['ALA', 'PIVO'],
        ageGroups: ['20s', '30s'],
        gender: null,
        message: '주말 아침 풋살',
        startedAt: at(-2 * DAY).toISOString(),
        endsAt: at(28 * DAY).toISOString(),
      });
    });

    it('끈 모집·끝난 기간·정원 마감·가입 닫힘은 워커가 닫기 전이라도 바로 숨는다', () => {
      expect(isRecruitmentOpen(row({ closedAt: at(-HOUR) }), openTeam, NOW)).toBe(false);
      expect(isRecruitmentOpen(row({ endsAt: NOW }), openTeam, NOW)).toBe(false);
      expect(isRecruitmentOpen(row(), { ...openTeam, memberCount: 20 }, NOW)).toBe(false);
      expect(isRecruitmentOpen(row(), { ...openTeam, joinPolicy: 'closed' }, NOW)).toBe(false);
      expect(recruitmentSummary(null, openTeam, NOW)).toBeNull();
      expect(recruitmentSummary(undefined, openTeam, NOW)).toBeNull();
    });
  });

  it('시작일이 아직 오지 않은 모집은 예정이고 방문자에게 보이지 않는다', () => {
    const later = row({ startedAt: at(DAY), endsAt: at(10 * DAY) });
    expect(isRecruitmentOpen(later, openTeam, NOW)).toBe(false);
    expect(isRecruitmentScheduled(later, openTeam, NOW)).toBe(true);
    expect(recruitmentSummary(later, openTeam, NOW)).toBeNull();
    expect(isRecruitmentScheduled(row(), openTeam, NOW)).toBe(false);
    expect(isRecruitmentScheduled(later, { ...openTeam, memberCount: 20 }, NOW)).toBe(false);
    expect(isRecruitmentScheduled({ ...later, closedAt: at(-HOUR) }, openTeam, NOW)).toBe(false);
  });

  describe('normalizeRecruitmentPeriod — 모집 기간(KST 날짜)', () => {
    it('뒷날 시작은 그날 KST 자정, 오늘 시작은 켠 시각부터 — 마감일 다음 날 KST 자정까지로 저장한다', () => {
      expect(normalizeRecruitmentPeriod({ startDate: '2026-12-10', endDate: '2026-12-20' }, NOW)).toEqual({
        ok: true,
        startedAt: new Date('2026-12-09T15:00:00.000Z'),
        endsAt: new Date('2026-12-20T15:00:00.000Z'),
      });
      // 오늘 켜면 자정이 아니라 켠 시각이다 — "N명 지원"이 켜기 전 신청을 세지 않는다.
      expect(normalizeRecruitmentPeriod({ startDate: '2026-12-07', endDate: '2026-12-20' }, NOW)).toEqual({
        ok: true,
        startedAt: NOW,
        endsAt: new Date('2026-12-20T15:00:00.000Z'),
      });
      expect(recruitmentPeriodDates({ startedAt: new Date('2026-12-06T15:00:00.000Z'), endsAt: new Date('2026-12-20T15:00:00.000Z') })).toEqual({
        startDate: '2026-12-07',
        endDate: '2026-12-20',
      });
    });

    it('시작일·마감일을 포함해 30일까지 받고, 31일은 거절한다', () => {
      expect(normalizeRecruitmentPeriod({ startDate: '2026-12-07', endDate: '2027-01-05' }, NOW).ok).toBe(true);
      expect(normalizeRecruitmentPeriod({ startDate: '2026-12-07', endDate: '2027-01-06' }, NOW)).toEqual({ ok: false, reason: '모집 기간은 30일까지 고를 수 있어요.' });
    });

    it('미래 시작은 받고, 어제 시작·시작보다 이른 마감·없는 날짜는 거절한다', () => {
      expect(normalizeRecruitmentPeriod({ startDate: '2026-12-25', endDate: '2026-12-25' }, NOW).ok).toBe(true);
      expect(normalizeRecruitmentPeriod({ startDate: '2026-12-06', endDate: '2026-12-20' }, NOW)).toEqual({ ok: false, reason: '시작일은 오늘부터 고를 수 있어요.' });
      expect(normalizeRecruitmentPeriod({ startDate: '2026-12-10', endDate: '2026-12-09' }, NOW)).toEqual({ ok: false, reason: '마감일은 시작일 뒤로 골라 주세요.' });
      expect(normalizeRecruitmentPeriod({ startDate: '2026-02-30', endDate: '2026-12-09' }, NOW)).toEqual({ ok: false, reason: '모집 기간을 다시 골라 주세요.' });
    });

    it('이미 시작한 모집은 시작일을 그대로 두고 마감일만 바꾼다(지난 시작일이어도 된다)', () => {
      const startedAt = new Date('2026-11-30T02:10:00.000Z'); // KST 11-30 11:10 — 예전 방식으로 켠 시각
      expect(normalizeRecruitmentPeriod({ startDate: '2026-11-30', endDate: '2026-12-20' }, NOW, startedAt)).toEqual({
        ok: true,
        startedAt,
        endsAt: new Date('2026-12-20T15:00:00.000Z'),
      });
      expect(normalizeRecruitmentPeriod({ startDate: '2026-12-01', endDate: '2026-12-20' }, NOW, startedAt)).toEqual({ ok: false, reason: '이미 시작한 모집은 시작일을 바꿀 수 없어요.' });
      expect(normalizeRecruitmentPeriod({ startDate: '2026-11-30', endDate: '2026-12-06' }, NOW, startedAt)).toEqual({ ok: false, reason: '마감일은 오늘부터 고를 수 있어요.' });
    });

    it('이미 시작한 모집의 30일은 오늘부터 센다 — 시작일부터 30일을 넘겨 마감일을 늘릴 수 있다', () => {
      const startedAt = new Date('2026-11-30T02:10:00.000Z');
      expect(normalizeRecruitmentPeriod({ startDate: '2026-11-30', endDate: '2027-01-05' }, NOW, startedAt)).toEqual({
        ok: true,
        startedAt,
        endsAt: new Date('2027-01-05T15:00:00.000Z'),
      });
      expect(normalizeRecruitmentPeriod({ startDate: '2026-11-30', endDate: '2027-01-06' }, NOW, startedAt)).toEqual({
        ok: false,
        reason: '마감일은 오늘부터 30일 안으로 골라 주세요.',
      });
    });
  });

  it('normalizeRecruitmentAgeGroups — 정해진 순서로 정리하고, 모두 고르면 무관, 모르는 코드는 거절', () => {
    expect(normalizeRecruitmentAgeGroups(['30s', '20s', '30s'])).toEqual({ ok: true, value: ['20s', '30s'] });
    expect(normalizeRecruitmentAgeGroups([])).toEqual({ ok: true, value: [] });
    expect(normalizeRecruitmentAgeGroups(['teens', '20s', '30s', '40s', '50_plus'])).toEqual({ ok: true, value: [] });
    expect(normalizeRecruitmentAgeGroups(['60s'])).toEqual({ ok: false, reason: '고를 수 없는 나이대예요.' });
  });

  describe('normalizeRecruitmentMessage — 한 줄 소개', () => {
    it('앞뒤 공백을 걷고, 비었으면 거절한다(필수)', () => {
      const required = { ok: false, reason: '한 줄 소개를 적어 주세요.' };
      expect(normalizeRecruitmentMessage('  피보 구해요  ')).toEqual({ ok: true, value: '피보 구해요' });
      expect(normalizeRecruitmentMessage('   ')).toEqual(required);
      expect(normalizeRecruitmentMessage(null)).toEqual(required);
      expect(normalizeRecruitmentMessage(undefined)).toEqual(required);
    });

    it('40자까지 받고(이모지는 한 글자), 넘거나 줄바꿈이 있으면 거절한다', () => {
      expect(normalizeRecruitmentMessage('가'.repeat(40)).ok).toBe(true);
      expect(normalizeRecruitmentMessage('⚽'.repeat(40)).ok).toBe(true);
      expect(normalizeRecruitmentMessage('가'.repeat(41))).toEqual({ ok: false, reason: '한 줄 소개는 40자까지 적을 수 있어요.' });
      expect(normalizeRecruitmentMessage('첫 줄\n둘째 줄')).toEqual({ ok: false, reason: '한 줄 소개는 한 줄로 적어 주세요.' });
    });
  });

  describe('normalizeRecruitmentPositions — 구하는 포지션', () => {
    const futsal = ['GOLEIRO', 'FIXO', 'ALA', 'PIVO'];

    it('프리셋 순서로 정리하고 중복을 하나로 줄인다', () => {
      expect(normalizeRecruitmentPositions(['PIVO', 'ALA', 'PIVO'], futsal)).toEqual({ ok: true, value: ['ALA', 'PIVO'] });
    });

    it('빈 배열과 모든 자리를 고른 것은 모두 포지션 무관(빈 배열)이다', () => {
      expect(normalizeRecruitmentPositions([], futsal)).toEqual({ ok: true, value: [] });
      expect(normalizeRecruitmentPositions(futsal, futsal)).toEqual({ ok: true, value: [] });
    });

    it('그 종목에 없는 코드는 거절한다(축구 코드를 풋살 팀에)', () => {
      expect(normalizeRecruitmentPositions(['FW'], futsal)).toEqual({ ok: false, reason: '이 종목에 없는 포지션이에요.' });
    });

    it('포지션이 없는 종목은 빈 배열만 받는다', () => {
      expect(normalizeRecruitmentPositions([], [])).toEqual({ ok: true, value: [] });
      expect(normalizeRecruitmentPositions(['FW'], [])).toEqual({ ok: false, reason: '이 종목은 포지션을 고를 수 없어요.' });
    });
  });

  describe('목록 필터·정렬', () => {
    it('내 포지션은 콕 집어 구하는 팀만 맞는다 — 무관 팀은 아니다', () => {
      expect(matchesPreferredPosition(['ALA', 'PIVO'], new Set(['ALA', 'MF']))).toBe(true);
      expect(matchesPreferredPosition([], new Set(['ALA']))).toBe(false);
      expect(matchesPreferredPosition(['GK'], new Set())).toBe(false);
    });

    it('포지션 필터는 고른 포지션을 구하는 팀과 무관 팀을 남긴다', () => {
      const filter = new Set(['GK']);
      expect(passesPositionFilter(['GK', 'DF'], filter)).toBe(true);
      expect(passesPositionFilter([], filter)).toBe(true);
      expect(passesPositionFilter(['FW'], filter)).toBe(false);
      expect(passesPositionFilter(['FW'], new Set())).toBe(true);
    });

    const FUTSAL = 'sport-futsal';
    const pref = (overrides: Partial<RecruitingPreference> = {}): RecruitingPreference => ({
      sportIds: new Set([FUTSAL]),
      positions: new Set(['PIVO']),
      ...overrides,
    });

    it('추천: 내 포지션을 콕 집어 구하거나, 같은 종목의 포지션 무관 팀이다', () => {
      const team = (positions: string[], sportId = FUTSAL, ageGroups: string[] = []) => ({ sportId, positions, ageGroups, gender: null, inPreferredRegion: false });
      expect(matchesRecruitingPreference(team(['PIVO']), pref())).toBe(true);
      expect(matchesRecruitingPreference(team([]), pref())).toBe(true);
      expect(matchesRecruitingPreference(team([], 'sport-soccer'), pref())).toBe(false);
      expect(matchesRecruitingPreference(team(['ALA']), pref())).toBe(false);
      // 주 포지션을 안 정했어도 같은 종목 무관 팀은 추천이다.
      expect(matchesRecruitingPreference(team([]), pref({ positions: new Set() }))).toBe(true);
      // 내 종목을 안 보낸 예전 화면은 콕 집은 포지션만 본다.
      expect(matchesRecruitingPreference(team(['PIVO']), pref({ sportIds: new Set() }))).toBe(true);
      expect(matchesRecruitingPreference(team([]), pref({ sportIds: new Set() }))).toBe(false);
    });

    it('추천: 팀이 나이대를 정했으면 내 나이대가 그 안이어야 한다 — 내 나이대를 모르면 거르지 않는다', () => {
      const team = { sportId: FUTSAL, positions: [], ageGroups: ['20s', '30s'], gender: null, inPreferredRegion: false };
      expect(matchesRecruitingPreference(team, pref({ ageGroup: '30s' }))).toBe(true);
      expect(matchesRecruitingPreference(team, pref({ ageGroup: '40s' }))).toBe(false);
      expect(matchesRecruitingPreference(team, pref())).toBe(true);
      expect(matchesRecruitingPreference({ ...team, ageGroups: [] }, pref({ ageGroup: '40s' }))).toBe(true);
    });

    it('추천: 내 활동 지역을 알면 그 시/도 팀만 추천이다 — 모르면 지역은 보지 않는다', () => {
      const team = (inPreferredRegion: boolean) => ({ sportId: FUTSAL, positions: ['PIVO'], ageGroups: [], gender: null, inPreferredRegion });
      expect(matchesRecruitingPreference(team(true), pref({ regionKnown: true }))).toBe(true);
      expect(matchesRecruitingPreference(team(false), pref({ regionKnown: true }))).toBe(false);
      expect(matchesRecruitingPreference(team(false), pref())).toBe(true);
    });

    it('추천: 모집이 성별을 정했으면 내 성별과 같아야 한다 — 내 성별을 모르면 거르지 않는다', () => {
      const team = { sportId: FUTSAL, positions: [], ageGroups: [], gender: 'female', inPreferredRegion: false };
      expect(matchesRecruitingPreference(team, pref({ gender: 'female' }))).toBe(true);
      expect(matchesRecruitingPreference(team, pref({ gender: 'male' }))).toBe(false);
      expect(matchesRecruitingPreference(team, pref())).toBe(true);
      expect(matchesRecruitingPreference({ ...team, gender: null }, pref({ gender: 'male' }))).toBe(true);
    });

    const candidate = (teamId: string, overrides: Partial<RecruitingCandidate> = {}): RecruitingCandidate => ({
      teamId,
      sportId: 'sport-soccer',
      positions: [],
      ageGroups: [],
      startedAt: at(-DAY),
      endsAt: at(29 * DAY),
      inPreferredRegion: false,
      gender: null,
      activity: 0,
      ...overrides,
    });

    it('추천 먼저: 추천(같은 종목 무관 포함) → 내 지역 → 최근 시작 → id', () => {
      const list = [
        candidate('d', { startedAt: at(-HOUR) }),
        candidate('c', { inPreferredRegion: true, startedAt: at(-3 * DAY) }),
        candidate('b', { sportId: FUTSAL, positions: ['PIVO'], startedAt: at(-5 * DAY) }),
        candidate('a', { sportId: FUTSAL, positions: ['PIVO'], inPreferredRegion: true, startedAt: at(-6 * DAY) }),
        candidate('e', { startedAt: at(-HOUR) }),
        candidate('f', { sportId: FUTSAL, startedAt: at(-7 * DAY) }),
      ];
      const ordered = list.sort(compareRecruiting('my_position', pref())).map((item) => item.teamId);
      expect(ordered).toEqual(['a', 'b', 'f', 'c', 'd', 'e']);
      // 내 지역을 알면 지역 밖의 b·f 는 추천이 아니다 — 내 지역 c 다음, 최근 시작 순으로 선다.
      expect(list.sort(compareRecruiting('my_position', pref({ regionKnown: true }))).map((item) => item.teamId)).toEqual(['a', 'c', 'd', 'e', 'b', 'f']);
    });

    it('추천 먼저: 같은 묶음 안에서는 활동 많은 팀이 앞이고, 활동이 많아도 앞 묶음을 넘지 못한다', () => {
      const list = [
        candidate('other-busy', { activity: 9 }),
        candidate('region-quiet', { inPreferredRegion: true }),
        candidate('rec-quiet', { sportId: FUTSAL, inPreferredRegion: true }),
        candidate('rec-busy', { sportId: FUTSAL, inPreferredRegion: true, activity: 3, startedAt: at(-9 * DAY) }),
        candidate('region-busy', { inPreferredRegion: true, activity: 2, startedAt: at(-9 * DAY) }),
      ];
      expect(list.sort(compareRecruiting('my_position', pref({ regionKnown: true }))).map((item) => item.teamId))
        .toEqual(['rec-busy', 'rec-quiet', 'region-busy', 'region-quiet', 'other-busy']);
    });

    it('마감 임박은 끝나는 시각이 이른 순, 최근 시작은 처음 켠 날이 늦은 순', () => {
      const list = [
        candidate('x', { endsAt: at(10 * DAY), startedAt: at(-2 * DAY) }),
        candidate('y', { endsAt: at(2 * DAY), startedAt: at(-28 * DAY) }),
        candidate('z', { endsAt: at(20 * DAY), startedAt: at(-HOUR) }),
      ];
      expect([...list].sort(compareRecruiting('ending_soon', pref())).map((item) => item.teamId)).toEqual(['y', 'x', 'z']);
      expect([...list].sort(compareRecruiting('recent', pref())).map((item) => item.teamId)).toEqual(['z', 'x', 'y']);
    });

    it('parseCodeList — 쉼표로 나누고 빈 칸을 버린다', () => {
      expect([...parseCodeList(' GK, ,DF ')]).toEqual(['GK', 'DF']);
      expect(parseCodeList(undefined).size).toBe(0);
    });
  });

  describe('recruitmentScanAction — 워커 판정', () => {
    const scanRow = (overrides: Partial<{ startedAt: Date; endsAt: Date; reminderSentAt: Date | null }> = {}) => ({
      startedAt: at(-10 * DAY),
      endsAt: at(10 * DAY),
      reminderSentAt: null,
      ...overrides,
    });

    it('기간이 넉넉하면 아무것도 하지 않는다', () => {
      expect(recruitmentScanAction(scanRow(), openTeam, NOW)).toEqual({ kind: 'none' });
    });

    it('끝나기 3일 전부터 한 번 마감 안내를 보낸다', () => {
      expect(recruitmentScanAction(scanRow({ endsAt: at(3 * DAY) }), openTeam, NOW)).toEqual({ kind: 'remind' });
      expect(recruitmentScanAction(scanRow({ endsAt: at(3 * DAY + HOUR) }), openTeam, NOW)).toEqual({ kind: 'none' });
      expect(recruitmentScanAction(scanRow({ endsAt: at(2 * DAY), reminderSentAt: at(-DAY) }), openTeam, NOW)).toEqual({ kind: 'none' });
    });

    it('기간이 3일 이하인 모집·아직 시작 전인 모집에는 마감 안내를 보내지 않는다', () => {
      expect(recruitmentScanAction(scanRow({ startedAt: at(-HOUR), endsAt: at(2 * DAY) }), openTeam, NOW)).toEqual({ kind: 'none' });
      expect(recruitmentScanAction(scanRow({ startedAt: at(HOUR), endsAt: at(2 * DAY) }), openTeam, NOW)).toEqual({ kind: 'none' });
    });

    it('기간이 끝나면 닫고 알린다 — 24시간보다 오래 지난 만료는 알리지 않는다', () => {
      expect(recruitmentScanAction(scanRow({ endsAt: at(-HOUR) }), openTeam, NOW)).toEqual({ kind: 'close', reason: 'expired', notify: true });
      expect(recruitmentScanAction(scanRow({ endsAt: at(-25 * HOUR) }), openTeam, NOW)).toEqual({ kind: 'close', reason: 'expired', notify: false });
    });

    it('정원 마감·가입 닫힘이 기간 만료보다 먼저이고, 해체된 팀은 알리지 않는다', () => {
      expect(recruitmentScanAction(scanRow({ endsAt: at(-HOUR) }), { ...openTeam, memberCount: 20 }, NOW)).toEqual({
        kind: 'close',
        reason: 'team_full',
        notify: true,
      });
      expect(recruitmentScanAction(scanRow(), { ...openTeam, joinPolicy: 'closed' }, NOW)).toEqual({ kind: 'close', reason: 'join_closed', notify: true });
      expect(recruitmentScanAction(scanRow(), { ...openTeam, status: 'archived' }, NOW)).toEqual({ kind: 'close', reason: 'team_archived', notify: false });
    });
  });

  it('effectiveClosedReason — 아직 닫히지 않은 행이 숨은 이유', () => {
    expect(effectiveClosedReason({ endsAt: at(-HOUR) }, openTeam, NOW)).toBe('expired');
    expect(effectiveClosedReason({ endsAt: at(DAY) }, { ...openTeam, memberCount: 20 }, NOW)).toBe('team_full');
    expect(effectiveClosedReason({ endsAt: at(DAY) }, { ...openTeam, joinPolicy: 'closed' }, NOW)).toBe('join_closed');
  });
});
