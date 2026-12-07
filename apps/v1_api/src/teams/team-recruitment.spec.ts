import {
  compareRecruiting,
  effectiveClosedReason,
  isRecruitmentOpen,
  matchesPreferredPosition,
  nextStartedAt,
  normalizeRecruitmentMessage,
  normalizeRecruitmentPositions,
  parseCodeList,
  passesPositionFilter,
  recruitmentEndsAt,
  recruitmentLockReason,
  recruitmentScanAction,
  recruitmentSummary,
  type RecruitingCandidate,
} from './team-recruitment';

const NOW = new Date('2026-12-07T03:00:00.000Z');
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const at = (offsetMs: number) => new Date(NOW.getTime() + offsetMs);

const openTeam = { status: 'active', deletedAt: null, joinPolicy: 'approval_required', memberCount: 8, profile: { memberGoalCount: 20 } };
const row = (overrides: Partial<{ positions: string[]; message: string | null; startedAt: Date; endsAt: Date; closedAt: Date | null }> = {}) => ({
  positions: ['ALA', 'PIVO'],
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

  describe('nextStartedAt — 정렬 기준인 처음 켠 날', () => {
    it('처음 켜면 지금이다', () => {
      expect(nextStartedAt(null, NOW)).toEqual(NOW);
    });

    it('끈 지 24시간 안에 다시 켜면 처음 켠 날을 이어 쓴다', () => {
      const previous = row({ startedAt: at(-20 * DAY), closedAt: at(-23 * HOUR) });
      expect(nextStartedAt(previous, NOW)).toEqual(at(-20 * DAY));
    });

    it('끈 지 24시간이 지나면 새 모집이다', () => {
      expect(nextStartedAt(row({ startedAt: at(-20 * DAY), closedAt: at(-25 * HOUR) }), NOW)).toEqual(NOW);
    });

    it('기간이 끝난 모집은 워커가 늦게 닫아도 끝난 시각(endsAt)부터 잰다', () => {
      expect(nextStartedAt(row({ startedAt: at(-31 * DAY), endsAt: at(-2 * HOUR), closedAt: null }), NOW)).toEqual(at(-31 * DAY));
      expect(nextStartedAt(row({ startedAt: at(-32 * DAY), endsAt: at(-26 * HOUR), closedAt: at(-HOUR) }), NOW)).toEqual(NOW);
    });
  });

  it('recruitmentEndsAt — 지금부터 30일', () => {
    expect(recruitmentEndsAt(NOW)).toEqual(at(30 * DAY));
  });

  describe('normalizeRecruitmentMessage — 한 줄 소개', () => {
    it('앞뒤 공백을 걷고, 비면 null 이다', () => {
      expect(normalizeRecruitmentMessage('  피보 구해요  ')).toEqual({ ok: true, value: '피보 구해요' });
      expect(normalizeRecruitmentMessage('   ')).toEqual({ ok: true, value: null });
      expect(normalizeRecruitmentMessage(null)).toEqual({ ok: true, value: null });
      expect(normalizeRecruitmentMessage(undefined)).toEqual({ ok: true, value: null });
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

    const candidate = (teamId: string, overrides: Partial<RecruitingCandidate> = {}): RecruitingCandidate => ({
      teamId,
      positions: [],
      startedAt: at(-DAY),
      endsAt: at(29 * DAY),
      inPreferredRegion: false,
      ...overrides,
    });

    it('내 포지션 먼저: 내 포지션 → 내 지역 → 최근 시작 → id', () => {
      const list = [
        candidate('d', { startedAt: at(-HOUR) }),
        candidate('c', { inPreferredRegion: true, startedAt: at(-3 * DAY) }),
        candidate('b', { positions: ['PIVO'], startedAt: at(-5 * DAY) }),
        candidate('a', { positions: ['PIVO'], inPreferredRegion: true, startedAt: at(-6 * DAY) }),
        candidate('e', { startedAt: at(-HOUR) }),
      ];
      const ordered = list.sort(compareRecruiting('my_position', new Set(['PIVO']))).map((item) => item.teamId);
      expect(ordered).toEqual(['a', 'b', 'c', 'd', 'e']);
    });

    it('마감 임박은 끝나는 시각이 이른 순, 최근 시작은 처음 켠 날이 늦은 순', () => {
      const list = [
        candidate('x', { endsAt: at(10 * DAY), startedAt: at(-2 * DAY) }),
        candidate('y', { endsAt: at(2 * DAY), startedAt: at(-28 * DAY) }),
        candidate('z', { endsAt: at(20 * DAY), startedAt: at(-HOUR) }),
      ];
      expect([...list].sort(compareRecruiting('ending_soon', new Set())).map((item) => item.teamId)).toEqual(['y', 'x', 'z']);
      expect([...list].sort(compareRecruiting('recent', new Set())).map((item) => item.teamId)).toEqual(['z', 'x', 'y']);
    });

    it('parseCodeList — 쉼표로 나누고 빈 칸을 버린다', () => {
      expect([...parseCodeList(' GK, ,DF ')]).toEqual(['GK', 'DF']);
      expect(parseCodeList(undefined).size).toBe(0);
    });
  });

  describe('recruitmentScanAction — 워커 판정', () => {
    const scanRow = (overrides: Partial<{ endsAt: Date; reminderSentAt: Date | null }> = {}) => ({
      endsAt: at(10 * DAY),
      reminderSentAt: null,
      ...overrides,
    });

    it('기간이 넉넉하면 아무것도 하지 않는다', () => {
      expect(recruitmentScanAction(scanRow(), openTeam, NOW)).toEqual({ kind: 'none' });
    });

    it('끝나기 3일 전부터 한 번 연장 안내를 보낸다', () => {
      expect(recruitmentScanAction(scanRow({ endsAt: at(3 * DAY) }), openTeam, NOW)).toEqual({ kind: 'remind' });
      expect(recruitmentScanAction(scanRow({ endsAt: at(3 * DAY + HOUR) }), openTeam, NOW)).toEqual({ kind: 'none' });
      expect(recruitmentScanAction(scanRow({ endsAt: at(2 * DAY), reminderSentAt: at(-DAY) }), openTeam, NOW)).toEqual({ kind: 'none' });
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
