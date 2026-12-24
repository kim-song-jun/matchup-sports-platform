import { describe, expect, it } from 'vitest';
import type { V1TeamScheduleListItem } from '@/types/api';
import { game, schedule } from './team-schedule-calendar.fixtures';
import {
  addMonths,
  answerableSchedule,
  countsOnCalendar,
  dayLabel,
  groupByDate,
  mergeTeamCalendarEntries,
  monthGrid,
  monthGridRange,
  rsvpClosedWithoutAnswer,
  scheduleCalendarKind,
  todayKey,
  weekDays,
  weekTitle,
  weekdayIndex,
} from './team-schedule-calendar.model';

const NOW = new Date('2026-12-03T03:00:00.000Z'); // 12월 3일(목) 12:00 KST

describe('팀 일정 달력 — KST 날짜 계산', () => {
  it('요일은 월요일 0 기준이고 주는 월~일이다', () => {
    expect(weekdayIndex('2026-12-03')).toBe(3);
    expect(weekdayIndex('2026-12-06')).toBe(6);
    expect(weekDays('2026-12-03')).toEqual(['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06']);
    expect(weekTitle('2026-12-03')).toEqual({ title: '12월 1주', range: '11.30 – 12.6' });
    expect(weekTitle('2026-12-31')).toEqual({ title: '12월 5주', range: '12.28 – 1.3' });
    expect(weekTitle('2027-01-01')).toEqual({ title: '12월 5주', range: '12.28 – 1.3' });
    expect(weekTitle('2027-01-04')).toEqual({ title: '1월 1주', range: '1.4 – 1.10' });
    expect(dayLabel('2026-12-03')).toBe('12월 3일 (목)');
  });

  it('한 달 달력은 첫 주 월요일부터 마지막 주 일요일까지다', () => {
    const december = monthGrid('2026-12-15');
    expect(december[0]).toBe('2026-11-30');
    expect(december.at(-1)).toBe('2027-01-03');
    expect(december).toHaveLength(35);
    // 1일이 월요일인 달은 앞 칸이 없다(2027년 3월).
    expect(monthGrid('2027-03-10')[0]).toBe('2027-03-01');
    expect(monthGrid('2026-02-10').length % 7).toBe(0);
  });

  it('달을 넘기면 없는 날은 그 달 마지막 날로, 해를 넘어간다', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2026-12-15', 1)).toBe('2027-01-15');
    expect(addMonths('2026-01-15', -1)).toBe('2025-12-15');
  });

  it('조회 기간은 달력 첫 칸 KST 0시부터 마지막 칸 끝까지다', () => {
    expect(monthGridRange('2026-12-03')).toEqual({ from: '2026-11-29T15:00:00.000Z', to: '2027-01-03T14:59:59.999Z' });
  });

  it('오늘·날짜 묶기는 브라우저 타임존이 아니라 KST 날짜다', () => {
    expect(todayKey(new Date('2026-12-03T15:30:00.000Z'))).toBe('2026-12-04');
    const entries = mergeTeamCalendarEntries({
      schedules: [schedule({ id: 'late', startAt: '2026-12-03T16:30:00.000Z', endAt: '2026-12-03T18:00:00.000Z' })],
      games: [],
      internalMatches: [],
      now: NOW,
    });
    expect([...groupByDate(entries).keys()]).toEqual(['2026-12-04']);
  });
});

describe('팀 일정 달력 — 세 출처 합치기', () => {
  it('같은 매치는 경기 줄 하나로 합치고 일정은 응답용으로 붙인다', () => {
    const matchSchedule = schedule({ id: 'sc-match', type: 'MATCH', teamMatchId: 'tm-f', linkedMatch: { teamMatchId: 'tm-f', tournamentId: null, leagueId: null } });
    const entries = mergeTeamCalendarEntries({
      schedules: [matchSchedule, schedule({ id: 'sc-train' })],
      games: [game({ gameId: 'g-f', competitionKind: 'FRIENDLY', teamMatchId: 'tm-f' })],
      internalMatches: [],
      now: NOW,
    });
    expect(entries.map((entry) => entry.key)).toEqual(['game-g-f', 'schedule-sc-train']);
    const friendly = entries[0];
    expect(friendly.source === 'game' && friendly.schedule?.id).toBe('sc-match');
  });

  it('시각순으로 섞고, 시각 없는 경기는 맨 뒤로 보낸다', () => {
    const entries = mergeTeamCalendarEntries({
      schedules: [schedule({ id: 'sc-late', startAt: '2026-12-06T10:00:00.000Z', endAt: '2026-12-06T11:00:00.000Z' })],
      games: [game({ gameId: 'g-tbd', scheduledAt: null }), game({ gameId: 'g-early', scheduledAt: '2026-12-04T10:00:00.000Z' })],
      internalMatches: [{ id: 'im-1', playedAt: '2026-12-05T01:00:00.000Z', status: 'formed', scheduleId: null, vote: null, resultRecorded: true, sides: [], viewerSideNumber: null }],
      now: NOW,
    });
    expect(entries.map((entry) => entry.key)).toEqual(['game-g-early', 'internal-im-1', 'schedule-sc-late', 'game-g-tbd']);
    expect(entries.at(-1)?.dateKey).toBeNull();
  });

  it('참석 투표로 연 팀 내 경기가 만든 일정은 줄로 두 번 나오지 않고 자체전 줄 하나만 남는다', () => {
    const entries = mergeTeamCalendarEntries({
      schedules: [
        schedule({ id: 'sc-vote', type: 'EVENT', startAt: '2026-12-05T10:00:00.000Z', endAt: '2026-12-05T12:00:00.000Z' }),
        schedule({ id: 'sc-other', type: 'EVENT', startAt: '2026-12-06T10:00:00.000Z', endAt: '2026-12-06T11:00:00.000Z' }),
      ],
      games: [],
      internalMatches: [{ id: 'im-vote', playedAt: '2026-12-05T10:00:00.000Z', status: 'voting', scheduleId: 'sc-vote', vote: null, resultRecorded: false, sides: [], viewerSideNumber: null }],
      now: NOW,
    });
    expect(entries.map((entry) => entry.key)).toEqual(['internal-im-vote', 'schedule-sc-other']);
  });

  it('MATCH 일정의 종류는 이어진 경기로 — 리그·대회·친선', () => {
    expect(scheduleCalendarKind(schedule({ type: 'MATCH', linkedMatch: { teamMatchId: 'x', tournamentId: 'l', leagueId: 'l' } }))).toBe('LEAGUE');
    expect(scheduleCalendarKind(schedule({ type: 'MATCH', linkedMatch: { teamMatchId: 'x', tournamentId: 't', leagueId: null } }))).toBe('TOURNAMENT');
    expect(scheduleCalendarKind(schedule({ type: 'MATCH', linkedMatch: null }))).toBe('FRIENDLY');
    expect(scheduleCalendarKind(schedule({ type: 'EVENT' }))).toBe('EVENT');
    // 팀 내 경기가 만든 일정은 저장 종류(EVENT)와 상관없이 자체전이다.
    expect(scheduleCalendarKind(schedule({ type: 'EVENT', internalMatchId: 'im-1' }))).toBe('INTERNAL');
  });
});

describe('팀 일정 달력 — 응답 버튼과 달력 점', () => {
  const one = (overrides: Partial<V1TeamScheduleListItem>) =>
    mergeTeamCalendarEntries({ schedules: [schedule(overrides)], games: [], internalMatches: [], now: NOW })[0];

  it('응답하지 않은 앞으로의 예정 일정만 줄에서 바로 응답을 받는다', () => {
    expect(answerableSchedule(one({}), NOW)?.id).toBe('sc-1');
    expect(answerableSchedule(one({ myAttendanceStatus: 'NOT_GOING' }), NOW)).toBeNull();
    expect(answerableSchedule(one({ state: 'CANCELLED' }), NOW)).toBeNull();
    expect(answerableSchedule(one({ startAt: '2026-12-01T10:00:00.000Z', endAt: '2026-12-01T12:00:00.000Z' }), NOW)).toBeNull();
    // 옛 서버(필드 없음)에서는 응답 여부를 모르니 버튼을 두지 않는다.
    expect(answerableSchedule(one({ myAttendanceStatus: undefined }), NOW)).toBeNull();
  });

  // #2666 리뷰 P3: 서버는 마감이 지나면 409 RSVP_DEADLINE_PASSED 로 늘 거절한다 — 버튼 대신 "응답 마감"만.
  it('참석 신청 마감이 지난 일정은 응답을 받지 않고 "마감"으로 가른다', () => {
    const closed = one({ rsvpDeadlineAt: '2026-12-03T02:00:00.000Z' }); // 지금(03:00Z)보다 앞
    expect(answerableSchedule(closed, NOW)).toBeNull();
    expect(rsvpClosedWithoutAnswer(closed, NOW)).toBe(true);

    const open = one({ rsvpDeadlineAt: '2026-12-04T15:00:00.000Z' });
    expect(answerableSchedule(open, NOW)?.id).toBe('sc-1');
    expect(rsvpClosedWithoutAnswer(open, NOW)).toBe(false);

    // 이미 답했거나 일정이 끝났으면 마감 안내도 없다.
    expect(rsvpClosedWithoutAnswer(one({ rsvpDeadlineAt: '2026-12-03T02:00:00.000Z', myAttendanceStatus: 'GOING' }), NOW)).toBe(false);
    expect(rsvpClosedWithoutAnswer(one({ rsvpDeadlineAt: '2026-12-01T02:00:00.000Z', startAt: '2026-12-01T10:00:00.000Z', endAt: '2026-12-01T12:00:00.000Z' }), NOW)).toBe(false);
  });

  it('취소된 일정은 줄로는 남지만 달력 점은 찍지 않는다', () => {
    expect(countsOnCalendar(one({ state: 'CANCELLED' }))).toBe(false);
    expect(countsOnCalendar(one({ state: 'COMPLETED' }))).toBe(true);
  });
});
