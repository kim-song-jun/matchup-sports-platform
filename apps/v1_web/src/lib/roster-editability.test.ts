import { describe, expect, it } from 'vitest';
import {
  getRosterDeadlineState,
  isTournamentRosterMutable,
  rosterEditBlockReason,
  tournamentRosterClosedMessage,
} from './roster-editability';

const PAST_DEADLINE = '2020-01-01T00:00:00.000Z';
const FUTURE_DEADLINE = '2099-01-01T00:00:00.000Z';

describe('getRosterDeadlineState', () => {
  it('never blocks when there is no roster deadline set', () => {
    expect(getRosterDeadlineState(null, null)).toEqual({ blocked: false, overridden: false });
  });

  it('does not block before the deadline', () => {
    expect(getRosterDeadlineState(FUTURE_DEADLINE, null)).toEqual({ blocked: false, overridden: false });
  });

  it('blocks after the deadline when there is no override', () => {
    expect(getRosterDeadlineState(PAST_DEADLINE, null)).toEqual({ blocked: true, overridden: false });
  });

  it('does not block after the deadline when an override is present, and flags it as overridden', () => {
    expect(getRosterDeadlineState(PAST_DEADLINE, '2020-01-02T00:00:00.000Z')).toEqual({
      blocked: false,
      overridden: true,
    });
  });

  it('treats an invalid deadline string as not blocking', () => {
    expect(getRosterDeadlineState('not-a-date', null)).toEqual({ blocked: false, overridden: false });
  });
});

// 감사 finding #1: 이 화면이 대회 status를 전혀 안 봐서, 완료·취소된 대회에서도 '수정
// 가능' 배지가 그대로 떠 있다가 서버가 409 TOURNAMENT_ROSTER_NOT_MUTABLE로 거절했다.
// 서버 isRosterMutableTournament(roster-cleanup.ts)와 같은 규칙을 여기서도 지킨다.
describe('isTournamentRosterMutable', () => {
  it('treats open/closed/in_progress tournaments as roster-mutable', () => {
    for (const status of ['open', 'closed', 'in_progress']) {
      expect(isTournamentRosterMutable({ status, kind: 'regular_tournament' })).toBe(true);
    }
  });

  it('treats completed/cancelled competitions as roster-immutable, league or not', () => {
    for (const status of ['completed', 'cancelled']) {
      expect(isTournamentRosterMutable({ status, kind: 'regular_tournament' })).toBe(false);
      expect(isTournamentRosterMutable({ status, kind: 'regular_league' })).toBe(false);
    }
  });

  // Task 170: 리그는 초안에서 신청이 확정되고 명단도 그때 받는다. 대회 초안은 신청이 없어 막힌 채다.
  it('lets a draft regular league take a roster but not a draft tournament', () => {
    expect(isTournamentRosterMutable({ status: 'draft', kind: 'regular_league' })).toBe(true);
    expect(isTournamentRosterMutable({ status: 'draft', kind: 'regular_tournament' })).toBe(false);
    expect(isTournamentRosterMutable({ status: 'draft', kind: null })).toBe(false);
  });

  it('does not block while the tournament is still loading (status undefined)', () => {
    expect(isTournamentRosterMutable(undefined)).toBe(true);
    expect(isTournamentRosterMutable(null)).toBe(true);
    expect(isTournamentRosterMutable({ status: undefined, kind: null })).toBe(true);
  });
});

describe('tournamentRosterClosedMessage', () => {
  it('only says "ended or cancelled" when the competition actually ended or was cancelled', () => {
    expect(tournamentRosterClosedMessage('completed')).toContain('종료되었거나 취소돼');
    expect(tournamentRosterClosedMessage('cancelled')).toContain('종료되었거나 취소돼');
    expect(tournamentRosterClosedMessage('draft')).toBe('대회가 아직 공개되지 않아 선수 명단을 수정할 수 없어요.');
  });

  it('calls a regular league a league, and leaves tournaments and unfilled kinds as "대회"', () => {
    expect(tournamentRosterClosedMessage('completed', 'regular_league')).toBe(
      '리그가 종료되었거나 취소돼 더 이상 선수 명단을 수정할 수 없어요.',
    );
    expect(tournamentRosterClosedMessage('cancelled', 'regular_league')).toContain('리그가');
    expect(tournamentRosterClosedMessage('completed', 'regular_tournament')).toContain('대회가 종료되었거나');
    expect(tournamentRosterClosedMessage('completed', null)).toContain('대회가 종료되었거나');
  });

  // 시즌이 남은 completed 는 "진행 중인데 종료?" 로 읽힌다 — 서버가 모든 경기 확정 시 자동 전이한 것이므로 그 이유를 말한다.
  describe('시즌 종료일이 아직 오지 않은 completed 리그', () => {
    const REASON = '모든 경기 결과가 확정돼 리그가 종료 처리됐어요. 더 이상 선수 명단을 수정할 수 없어요.';
    const seasonEnd = '2026-11-30T14:59:59.999Z';
    const before = new Date('2026-10-15T00:00:00+09:00').getTime();
    const after = new Date('2026-12-01T00:00:00+09:00').getTime();

    it('이유를 말한다', () => {
      expect(tournamentRosterClosedMessage('completed', 'regular_league', seasonEnd, before)).toBe(REASON);
    });

    it('대조군: 시즌 종료일이 지났으면 기존 리그 문구 그대로다', () => {
      expect(tournamentRosterClosedMessage('completed', 'regular_league', seasonEnd, after)).toBe(
        '리그가 종료되었거나 취소돼 더 이상 선수 명단을 수정할 수 없어요.',
      );
    });

    it('대조군: 취소된 리그·종료일 모르는 리그·대회는 이유 문구를 쓰지 않는다', () => {
      expect(tournamentRosterClosedMessage('cancelled', 'regular_league', seasonEnd, before)).toContain('리그가 종료되었거나 취소돼');
      expect(tournamentRosterClosedMessage('completed', 'regular_league', null, before)).toContain('리그가 종료되었거나 취소돼');
      expect(tournamentRosterClosedMessage('completed', 'regular_tournament', seasonEnd, before)).toContain('대회가 종료되었거나 취소돼');
    });
  });
});

// 서버 assertRosterMutable 과 같은 순서 — 종료 > 잠금 > 취소 > 제출 마감. 앞선 사유가 있으면 뒤 사유는 가려진다.
describe('rosterEditBlockReason', () => {
  const none = { isTournamentRosterClosed: false, isRosterLocked: false, isRosterEditBlockedByStatus: false, isRosterDeadlineBlocked: false };

  it('막힌 사유가 없으면 null 이다', () => {
    expect(rosterEditBlockReason(none)).toBeNull();
  });

  it('사유가 겹치면 종료, 잠금, 취소, 제출 마감 순으로 하나만 말한다', () => {
    const all = { isTournamentRosterClosed: true, isRosterLocked: true, isRosterEditBlockedByStatus: true, isRosterDeadlineBlocked: true };
    expect(rosterEditBlockReason(all)).toBe('closed');
    expect(rosterEditBlockReason({ ...all, isTournamentRosterClosed: false })).toBe('locked');
    expect(rosterEditBlockReason({ ...all, isTournamentRosterClosed: false, isRosterLocked: false })).toBe('cancelled');
    expect(rosterEditBlockReason({ ...none, isRosterDeadlineBlocked: true })).toBe('deadline');
  });
});
