import { describe, expect, it } from 'vitest';
import { V1ApiError } from '@/lib/api-client';
import { matchPhaseLabel } from '@/lib/v1-status-labels';
import type { V1TeamScheduleSummary } from '@/types/api';
import {
  attendanceLockedReason,
  attendanceSummaryText,
  buildScheduleCalendarMonth,
  dateKeyOf,
  isDeadlinePassed,
  kstMonthStart,
  isScheduleManagerRole,
  isScheduleMemberRole,
  isScheduleStaleConflict,
  mapScheduleErrorMessage,
  matchScheduleDisplay,
  myScheduleStateDisplay,
  scheduleAutoReminderNotice,
  scheduleCancelNoticeLine,
  scheduleFieldErrorFromServer,
  scheduleOpponentTeamName,
  scheduleRsvpDeadlineLabel,
  scheduleStateLabel,
  scheduleTypeLabel,
  toScheduleListItemModel,
  buildScheduleSections,
  scheduleCalendarRange,
  validateScheduleDraft,
} from './team-schedules.view-model';
import type { ScheduleFormDraft } from './team-schedules.types';

/** fixture 일정(2026-08-10 종료)이 아직 안 끝난 시각 — 현재 시각에 기대지 않게 고정한다. */
const BEFORE_FIXTURE_END = new Date('2026-08-10T00:00:00.000Z');

function schedule(overrides: Partial<V1TeamScheduleSummary> = {}): V1TeamScheduleSummary {
  return {
    id: 'sched-1',
    title: '정기 훈련',
    type: 'TRAINING',
    startAt: '2026-08-10T12:00:00.000Z',
    endAt: '2026-08-10T14:00:00.000Z',
    timezone: 'Asia/Seoul',
    capacity: 20,
    rsvpDeadlineAt: null,
    visibility: 'TEAM',
    state: 'SCHEDULED',
    version: 0,
    teamMatchId: null,
    linkedMatch: null,
    matchConfirmed: null,
    goingCount: 5,
    waitlistedCount: 0,
    ...overrides,
  };
}

describe('team-schedules view-model — permission', () => {
  it('treats owner and manager as manager-capable roles', () => {
    expect(isScheduleManagerRole('owner')).toBe(true);
    expect(isScheduleManagerRole('manager')).toBe(true);
  });

  it('rejects member/none/missing role as manager-capable', () => {
    expect(isScheduleManagerRole('member')).toBe(false);
    expect(isScheduleManagerRole('none')).toBe(false);
    expect(isScheduleManagerRole(null)).toBe(false);
    expect(isScheduleManagerRole(undefined)).toBe(false);
  });

  it('treats owner/manager/member as RSVP-capable, but not none/anonymous', () => {
    expect(isScheduleMemberRole('owner')).toBe(true);
    expect(isScheduleMemberRole('manager')).toBe(true);
    expect(isScheduleMemberRole('member')).toBe(true);
    expect(isScheduleMemberRole('none')).toBe(false);
    expect(isScheduleMemberRole(null)).toBe(false);
  });
});

describe('team-schedules view-model — API failure / 409 conflict mapping', () => {
  it('maps VERSION_CONFLICT to a refresh-and-retry message and flags it as a stale conflict', () => {
    const err = new V1ApiError({
      status: 'error',
      statusCode: 409,
      code: 'VERSION_CONFLICT',
      message: 'stale version',
      timestamp: new Date().toISOString(),
    });
    expect(mapScheduleErrorMessage(err, '실패했어요')).toMatch(/새로고침/);
    expect(isScheduleStaleConflict(err)).toBe(true);
  });

  it('maps IDEMPOTENCY_PAYLOAD_CONFLICT as a stale conflict too', () => {
    const err = new V1ApiError({
      status: 'error',
      statusCode: 409,
      code: 'IDEMPOTENCY_PAYLOAD_CONFLICT',
      message: 'payload conflict',
      timestamp: new Date().toISOString(),
    });
    expect(isScheduleStaleConflict(err)).toBe(true);
  });

  it('이미 답한 팀원 충돌은 목록을 되돌려야 하는 stale 로 다룬다', () => {
    // 팀장이 보고 있던 "미응답" 목록이 낡아서 나는 충돌이라, 메시지만 띄우고 목록을
    // 그대로 두면 이미 답한 사람 옆에 대리 버튼이 계속 남는다.
    const err = new V1ApiError({
      status: 'error',
      statusCode: 409,
      code: 'PROXY_ATTENDANCE_ALREADY_ANSWERED',
      message: 'already answered',
      timestamp: new Date().toISOString(),
    });
    expect(isScheduleStaleConflict(err)).toBe(true);
    expect(mapScheduleErrorMessage(err, '실패했어요')).toBe('팀원이 이미 응답했어요. 최신 내용으로 새로고침했어요.');
  });

  it('대리로 참석 외 상태를 시도한 경우는 stale 이 아니라 그대로 알린다', () => {
    // 목록이 낡아서 난 것이 아니므로 새로고침해도 달라지지 않는다 -- 되돌릴 것이 없다.
    const err = new V1ApiError({
      status: 'error',
      statusCode: 409,
      code: 'PROXY_ATTENDANCE_STATUS_NOT_ALLOWED',
      message: 'only going',
      timestamp: new Date().toISOString(),
    });
    expect(isScheduleStaleConflict(err)).toBe(false);
    expect(mapScheduleErrorMessage(err, '실패했어요')).toBe('대신 표시할 수 있는 건 참석뿐이에요.');
  });

  it('does not flag an unrelated domain error as a stale conflict', () => {
    const err = new V1ApiError({
      status: 'error',
      statusCode: 403,
      code: 'PERMISSION_DENIED',
      message: 'nope',
      timestamp: new Date().toISOString(),
    });
    expect(isScheduleStaleConflict(err)).toBe(false);
    expect(mapScheduleErrorMessage(err, '실패했어요')).toBe('이 작업을 수행할 권한이 없어요.');
  });

  it('falls back to the server message for an unmapped code', () => {
    const err = new V1ApiError({
      status: 'error',
      statusCode: 500,
      code: 'UNKNOWN_SERVER_ERROR',
      message: '서버에서 알 수 없는 오류가 발생했어요',
      timestamp: new Date().toISOString(),
    });
    expect(mapScheduleErrorMessage(err, '기본 실패 메시지')).toBe('서버에서 알 수 없는 오류가 발생했어요');
  });

  it('falls back to the caller-provided fallback when the failure carries no usable message (e.g. network loss)', () => {
    const networkError = new Error('');
    expect(mapScheduleErrorMessage(networkError, '네트워크 연결을 확인해 주세요.')).toBe('네트워크 연결을 확인해 주세요.');
  });

  it('surfaces a real Error message instead of the fallback when one is present', () => {
    const thrown = new Error('일정 시간이 올바르지 않아요.');
    expect(mapScheduleErrorMessage(thrown, '기본 메시지')).toBe('일정 시간이 올바르지 않아요.');
  });
});

function apiError(statusCode: number, code: string, message: string, details?: unknown) {
  return new V1ApiError({ status: 'error', statusCode, code, message, details, timestamp: new Date().toISOString() });
}

describe('team-schedules view-model — 서버가 영어로 보낸 거절을 한국어 안내로', () => {
  it.each([
    ['SCHEDULE_CAPACITY_BELOW_GOING_COUNT', 409, { capacity: 3, goingCount: 5 }, '이미 참석을 확정한 5명보다 정원을 적게 줄일 수 없어요.'],
  ])('%s 는 details 의 인원을 넣은 한국어 문구가 된다', (code, status, details, expected) => {
    expect(mapScheduleErrorMessage(apiError(status, code, 'English server message', details), '실패했어요')).toBe(expected);
  });

  it.each([
    ['SCHEDULE_CAPACITY_BELOW_GOING_COUNT', '이미 참석을 확정한 인원보다 정원을 적게 줄일 수 없어요.'],
  ])('%s 는 details 가 없어도 영어 서버 문장을 내지 않는다', (code, expected) => {
    expect(mapScheduleErrorMessage(apiError(409, code, 'English server message'), '실패했어요')).toBe(expected);
  });

  it('SCHEDULE_INVALID_TIME_RANGE 도 한국어 문구로 바꾼다', () => {
    expect(mapScheduleErrorMessage(apiError(422, 'SCHEDULE_INVALID_TIME_RANGE', 'English server message'), '실패했어요'))
      .toBe('종료 시각은 시작 시각보다 늦어야 해요.');
  });

  it('입력칸 하나를 가리키는 거절만 그 칸으로 보내고 나머지는 배너 몫으로 둔다', () => {
    expect(scheduleFieldErrorFromServer(apiError(422, 'SCHEDULE_INVALID_TIME_RANGE', 'x'))).toEqual({
      field: 'endAt', message: '종료 시각은 시작 시각보다 늦어야 해요.',
    });
    expect(scheduleFieldErrorFromServer(apiError(409, 'SCHEDULE_CAPACITY_BELOW_GOING_COUNT', 'x', { goingCount: 4 }))).toEqual({
      field: 'capacity', message: '이미 참석을 확정한 4명보다 정원을 적게 줄일 수 없어요.',
    });
    expect(scheduleFieldErrorFromServer(apiError(409, 'VERSION_CONFLICT', 'x'))).toBeNull();
  });
});

describe('team-schedules view-model — 일정 폼 칸별 검사', () => {
  const valid: ScheduleFormDraft = {
    title: '정기 훈련', type: 'TRAINING', startAt: '2030-01-10T10:00', endAt: '2030-01-10T12:00',
    capacity: '', rsvpDeadlineAt: '', visibility: 'TEAM', place: null,
  };
  const context = { currentCapacity: null, goingCount: 0 };

  it('모든 칸이 맞으면 오류가 없다', () => {
    expect(validateScheduleDraft(valid, context)).toEqual({});
  });

  it('비운 시각은 칸마다 따로 알린다', () => {
    expect(validateScheduleDraft({ ...valid, startAt: '', endAt: '' }, context)).toEqual({
      startAt: '시작 시각을 입력해 주세요.', endAt: '종료 시각을 입력해 주세요.',
    });
  });

  it.each(['2030-01-10T09:00', '2030-01-10T10:00'])('종료 %s 는 시작보다 늦지 않아 종료 칸 오류다', (endAt) => {
    expect(validateScheduleDraft({ ...valid, endAt }, context)).toEqual({ endAt: '종료 시각은 시작 시각보다 늦어야 해요.' });
  });

  it.each(['0', '-3', '2.5', 'abc'])('정원 %s 는 1명 이상의 숫자가 아니라 정원 칸 오류다', (capacity) => {
    expect(validateScheduleDraft({ ...valid, capacity }, context)).toEqual({ capacity: '정원은 1명 이상의 숫자로 적어 주세요.' });
  });

  it('정원을 참석 확정 인원보다 적게 바꾸면 인원을 알려 준다', () => {
    expect(validateScheduleDraft({ ...valid, capacity: '3' }, { currentCapacity: 8, goingCount: 5 })).toEqual({
      capacity: '이미 참석을 확정한 5명보다 정원을 적게 줄일 수 없어요.',
    });
  });

  it('정원을 안 바꿨으면 참석 확정 인원이 더 많아도 막지 않는다(서버도 바뀐 정원만 막는다)', () => {
    expect(validateScheduleDraft({ ...valid, capacity: '4' }, { currentCapacity: 4, goingCount: 5 })).toEqual({});
  });

  it('참석 확정 인원과 같은 정원은 허용한다', () => {
    expect(validateScheduleDraft({ ...valid, capacity: '5' }, { currentCapacity: 8, goingCount: 5 })).toEqual({});
  });
});

describe('team-schedules view-model — list item / labels', () => {
  it('converts a schedule summary into a list item with derived labels and href', () => {
    const item = toScheduleListItemModel(schedule(), 'team-1', BEFORE_FIXTURE_END);
    expect(item.href).toBe('/teams/team-1/schedules/sched-1');
    expect(item.typeLabel).toBe(scheduleTypeLabel('TRAINING'));
    expect(item.stateLabel).toBe(scheduleStateLabel('SCHEDULED'));
    expect(item.stateTone).toBe('default');
    expect(item.dateKey).toBe(dateKeyOf(schedule().startAt));
  });

  it('labels a schedule made by an internal match as 자체전', () => {
    const item = toScheduleListItemModel(schedule({ type: 'EVENT', isInternalMatch: true }), 'team-1', BEFORE_FIXTURE_END);
    expect(item.typeLabel).toBe('자체전');
  });

  it('marks a cancelled/completed schedule with muted tone', () => {
    expect(toScheduleListItemModel(schedule({ state: 'CANCELLED' }), 't').stateTone).toBe('muted');
    expect(toScheduleListItemModel(schedule({ state: 'COMPLETED' }), 't').stateTone).toBe('muted');
  });

  it('includes the waitlist count in the attendance summary only when someone is waitlisted', () => {
    expect(attendanceSummaryText(18, 0, 20)).toBe('참석 18/20명');
    expect(attendanceSummaryText(20, 3, 20)).toBe('참석 20/20명 · 대기 3명');
    expect(attendanceSummaryText(4, 0, null)).toBe('참석 4명');
  });

  it('F67: 아무도 답하지 않은 정원 없는 일정은 "참석 0명" 대신 요약이 없다 (대조군: 1명·대기·정원이 있으면 그대로)', () => {
    expect(attendanceSummaryText(0, 0, null)).toBeNull();
    expect(toScheduleListItemModel(schedule({ goingCount: 0, waitlistedCount: 0, capacity: null }), 't').attendanceSummary).toBeNull();
    expect(attendanceSummaryText(1, 0, null)).toBe('참석 1명');
    expect(attendanceSummaryText(0, 2, null)).toBe('참석 0명 · 대기 2명');
    expect(attendanceSummaryText(0, 0, 10)).toBe('참석 0/10명');
  });
});

// 매치 ↔ 팀일정 연동(레인 schedule): "가확정(상대팀 모집 중) vs 확정(상대팀 확정)"은
// type==='MATCH' && state==='SCHEDULED'인 스케줄에만 적용되는 파생 라벨/톤 오버라이드다.
describe('team-schedules view-model — match schedule confirmation display', () => {
  it('shows the tentative label and muted tone for an unconfirmed MATCH schedule', () => {
    expect(matchScheduleDisplay('MATCH', 'SCHEDULED', false)).toEqual({ stateLabel: '상대팀 모집 중', stateTone: 'muted' });
  });

  it('shows the confirmed label and default tone once the opponent is locked in', () => {
    expect(matchScheduleDisplay('MATCH', 'SCHEDULED', true)).toEqual({ stateLabel: '상대팀 확정', stateTone: 'default' });
  });

  it('falls back to the generic state label for a non-MATCH schedule regardless of matchConfirmed', () => {
    const display = matchScheduleDisplay('TRAINING', 'SCHEDULED', false);
    expect(display.stateLabel).toBe(scheduleStateLabel('SCHEDULED'));
    expect(display.stateTone).toBe('default');
  });

  it('falls back to the generic terminal label for a CANCELLED/COMPLETED MATCH schedule (confirmation is moot once terminal)', () => {
    expect(matchScheduleDisplay('MATCH', 'CANCELLED', false)).toEqual({
      stateLabel: scheduleStateLabel('CANCELLED'),
      stateTone: 'muted',
    });
    expect(matchScheduleDisplay('MATCH', 'COMPLETED', true)).toEqual({
      stateLabel: scheduleStateLabel('COMPLETED'),
      stateTone: 'muted',
    });
  });

  it('falls back to the generic label for a MATCH schedule whose confirmation could not be resolved (matchConfirmed: null)', () => {
    const display = matchScheduleDisplay('MATCH', 'SCHEDULED', null);
    expect(display.stateLabel).toBe(scheduleStateLabel('SCHEDULED'));
  });

  it('끝났는데 예정으로 남은 일정은 팀 일정 목록에서도 「종료」', () => {
    const item = toScheduleListItemModel(schedule(), 'team-1', new Date('2026-08-20T00:00:00.000Z'));
    expect(item.stateLabel).toBe('종료');
    expect(item.stateTone).toBe('muted');
  });

  it('carries the 「상대팀 모집 중」 label through toScheduleListItemModel for an unconfirmed MATCH schedule', () => {
    const item = toScheduleListItemModel(schedule({ type: 'MATCH', matchConfirmed: false }), 'team-1', BEFORE_FIXTURE_END);
    expect(item.stateLabel).toBe('상대팀 모집 중');
    expect(item.stateTone).toBe('muted');
  });
});

describe('team-schedules view-model — deadline helpers', () => {
  it('reports a past deadline as passed', () => {
    expect(isDeadlinePassed('2000-01-01T00:00:00.000Z')).toBe(true);
  });

  it('reports a future deadline as not passed', () => {
    expect(isDeadlinePassed('2999-01-01T00:00:00.000Z')).toBe(false);
  });

  it('treats a missing deadline as not passed', () => {
    expect(isDeadlinePassed(null)).toBe(false);
  });

  it('formats a present deadline with a trailing 마감 label, and returns null for a missing one', () => {
    expect(scheduleRsvpDeadlineLabel(null)).toBeNull();
    expect(scheduleRsvpDeadlineLabel('2026-08-09T10:00:00.000Z')).toMatch(/마감$/);
  });
});

describe('scheduleAutoReminderNotice — 운영 관리 카드의 자동 알림 안내', () => {
  const NOW = Date.parse('2026-12-20T03:00:00.000Z');
  const HOUR = 60 * 60 * 1000;
  const at = (hours: number) => new Date(NOW + hours * HOUR).toISOString();
  const none = { rsvpDeadlineAt: null };

  it('마감이 없으면 말할 게 없다', () => {
    expect(scheduleAutoReminderNotice(none, NOW)).toEqual([]);
  });

  it('투표 마감이 3시간보다 멀면 자동 알림이 간다고 알린다', () => {
    expect(scheduleAutoReminderNotice({ ...none, rsvpDeadlineAt: at(24) }, NOW)).toEqual([
      '응답하지 않은 팀원에게는 투표 마감 3시간 전쯤 자동으로 알림이 가요.',
    ]);
  });

  it('투표 마감이 3시간 안이면 예약이 없다고 알린다(서버는 딱 3시간부터 예약하지 않는다)', () => {
    const line = '투표 마감이 3시간 안이라 더 보낼 자동 알림은 없어요.';
    expect(scheduleAutoReminderNotice({ ...none, rsvpDeadlineAt: at(2) }, NOW)).toEqual([line]);
    expect(scheduleAutoReminderNotice({ ...none, rsvpDeadlineAt: at(3) }, NOW)).toEqual([line]);
    expect(scheduleAutoReminderNotice({ ...none, rsvpDeadlineAt: at(3.01) }, NOW)).toEqual([
      '응답하지 않은 팀원에게는 투표 마감 3시간 전쯤 자동으로 알림이 가요.',
    ]);
  });

  it('이미 지난 투표 마감은 말하지 않는다', () => {
    expect(scheduleAutoReminderNotice({ ...none, rsvpDeadlineAt: at(-1) }, NOW)).toEqual([]);
  });

});

describe('team-schedules view-model — KST 날짜 기준 (브라우저 시간대 무관)', () => {
  // vitest 는 TZ=UTC 로 돈다 — KST 자정 직후(10/4 00:30)가 UTC 로는 10/3 15:30 이라 로컬 getter 면 갈린다.
  const KST_OCT4_0030 = '2026-10-03T15:30:00.000Z';
  const KST_OCT3_2359 = '2026-10-03T14:59:00.000Z';

  it('dateKeyOf 는 KST 달력 날짜를 돌려준다 (자정 경계 양쪽)', () => {
    expect(dateKeyOf(KST_OCT4_0030)).toBe('2026-10-04');
    expect(dateKeyOf(KST_OCT3_2359)).toBe('2026-10-03');
    expect(dateKeyOf('2026-12-31T15:00:00.000Z')).toBe('2027-01-01');
    expect(dateKeyOf('not-a-date')).toBe('');
  });

  it('캘린더 칸의 건수는 카드에 표시되는 KST 날짜와 같은 칸에 잡힌다', () => {
    const items = [
      schedule({ id: 'late-night', startAt: KST_OCT4_0030, endAt: '2026-10-03T17:30:00.000Z' }),
      schedule({ id: 'evening', startAt: KST_OCT3_2359, endAt: '2026-10-03T16:00:00.000Z' }),
    ];
    const days = buildScheduleCalendarMonth(items, new Date(2026, 9, 1), '2026-10-01').weeks.flat();
    expect(days.find((day) => day.dateKey === '2026-10-03')?.scheduleCount).toBe(1);
    expect(days.find((day) => day.dateKey === '2026-10-04')?.scheduleCount).toBe(1);

    const listItems = items.map((item) => toScheduleListItemModel(item, 'team-1'));
    expect(listItems.find((item) => item.id === 'late-night')?.dateKey).toBe('2026-10-04');
    expect(listItems.find((item) => item.id === 'evening')?.dateKey).toBe('2026-10-03');
  });

  it('kstMonthStart 는 KST 기준 이번 달 1일을 돌려준다 (UTC 로는 아직 전달)', () => {
    const month = kstMonthStart(new Date('2026-09-30T15:30:00.000Z'));
    expect([month.getFullYear(), month.getMonth(), month.getDate()]).toEqual([2026, 9, 1]);
  });
});

describe('team-schedules view-model — calendar month grid', () => {
  it('builds a 6-week grid whose day-count buckets match the input schedules', () => {
    const items = [
      schedule({ id: 'a', startAt: '2026-08-05T00:00:00.000Z' }),
      schedule({ id: 'b', startAt: '2026-08-05T09:00:00.000Z' }),
      schedule({ id: 'c', startAt: '2026-08-20T00:00:00.000Z' }),
    ];
    const model = buildScheduleCalendarMonth(items, new Date(2026, 7, 1), '2026-08-01');

    expect(model.monthLabel).toBe('2026년 8월');
    expect(model.weeks).toHaveLength(6);
    expect(model.weeks.every((week) => week.length === 7)).toBe(true);

    const allDays = model.weeks.flat();
    expect(allDays.find((day) => day.dateKey === '2026-08-05')?.scheduleCount).toBe(2);
    expect(allDays.find((day) => day.dateKey === '2026-08-20')?.scheduleCount).toBe(1);

    // 데이터가 없는 날짜는 0건으로 남아야 한다 (합계가 새지 않는지 확인)
    const totalCounted = allDays.reduce((sum, day) => sum + day.scheduleCount, 0);
    expect(totalCounted).toBe(3);
  });

  it('flags exactly one day as today and marks in/out-of-month days correctly', () => {
    const model = buildScheduleCalendarMonth([], new Date(2026, 7, 1), '2026-08-15');
    const allDays = model.weeks.flat();
    const todays = allDays.filter((day) => day.isToday);
    expect(todays).toHaveLength(1);
    expect(todays[0]?.dateKey).toBe('2026-08-15');

    const inMonthCount = allDays.filter((day) => day.inCurrentMonth).length;
    expect(inMonthCount).toBe(31); // 2026-08 has 31 days
  });
});

describe('attendanceLockedReason', () => {
  it('취소된 일정은 종료가 아니라 취소라고 말한다', () => {
    expect(attendanceLockedReason('CANCELLED', false)).toBe('취소된 일정이라 참석 여부를 바꿀 수 없어요.');
    expect(attendanceLockedReason('CANCELLED', true)).toBe('취소된 일정이라 참석 여부를 바꿀 수 없어요.');
  });

  it('완료된 일정은 종료, 예정된 일정은 마감 여부로만 갈린다', () => {
    expect(attendanceLockedReason('COMPLETED', false)).toBe('이미 종료된 일정이라 참석 여부를 바꿀 수 없어요.');
    expect(attendanceLockedReason('SCHEDULED', true)).toBe('투표 마감 시간이 지났어요.');
    expect(attendanceLockedReason('SCHEDULED', false)).toBeNull();
  });
});

describe('scheduleOpponentTeamName — 일정을 가진 팀 기준의 상대 (W3-V8)', () => {
  // 매치 상세 모양 그대로: approvedOpponentTeam 은 호스트 기준 상대다.
  const friendly = {
    hostTeamId: 'team-host',
    hostTeamName: '팀관리 테스트',
    hostTeam: { teamId: 'team-host', name: '팀관리 테스트' },
    approvedOpponentTeam: { teamId: 'team-guest', name: '마포 FC' },
  };

  it('호스트 팀 일정에서는 신청(원정) 팀이 상대다 (대조군)', () => {
    expect(scheduleOpponentTeamName(friendly, 'team-host')).toBe('마포 FC');
  });

  it('신청(원정) 팀 일정에서는 호스트 팀이 상대다 — 자기 팀 이름이 나오지 않는다', () => {
    expect(scheduleOpponentTeamName(friendly, 'team-guest')).toBe('팀관리 테스트');
  });

  it('리그 대진(원정 쪽)도 같은 규칙이다 — 호스트 객체가 없으면 hostTeamName 으로', () => {
    const league = { hostTeamId: 'team-a', hostTeamName: '성수 FC', hostTeam: null, approvedOpponentTeam: { teamId: 'team-b', name: '망원 FC' } };
    expect(scheduleOpponentTeamName(league, 'team-b')).toBe('성수 FC');
    expect(scheduleOpponentTeamName(league, 'team-a')).toBe('망원 FC');
  });

  it('상대가 확정되지 않았거나, 보는 팀이 어느 쪽도 아니면 null', () => {
    expect(scheduleOpponentTeamName({ ...friendly, approvedOpponentTeam: null }, 'team-host')).toBeNull();
    expect(scheduleOpponentTeamName(friendly, 'team-other')).toBeNull();
    expect(scheduleOpponentTeamName(undefined, 'team-host')).toBeNull();
  });
});

describe('scheduleCancelNoticeLine — 서버 취소 알림 수신자와 같은 말', () => {
  it('비공개 일정은 팀장·매니저, 그 밖은 팀원에게 알린다고 말한다', () => {
    expect(scheduleCancelNoticeLine('PRIVATE')).toBe('팀장·매니저에게 알림이 가요.');
    expect(scheduleCancelNoticeLine('PUBLIC')).toBe('팀원에게 알림이 가요.');
    expect(scheduleCancelNoticeLine('TEAM')).toBe('팀원에게 알림이 가요.');
  });
});

describe('myScheduleStateDisplay — 끝났는데 예정으로 남은 일정', () => {
  const NOW = new Date('2026-11-24T00:00:00.000Z');
  const base = { type: 'TRAINING' as const, state: 'SCHEDULED' as const, matchConfirmed: null, teamMatchId: null, endAt: '2026-11-25T02:00:00.000Z' };
  const past = { ...base, endAt: '2026-11-20T02:00:00.000Z' };

  it('아직 안 끝난 예정은 그대로 「예정」', () => {
    expect(myScheduleStateDisplay(base, NOW)).toEqual({ stateLabel: '예정', stateTone: 'default' });
  });

  it('경기와 묶인 일정은 결과를 기다리므로 「결과 대기」(상대 확정 여부를 모르는 null 도 포함)', () => {
    const linked = { ...past, type: 'MATCH' as const, teamMatchId: 'tm-1' };
    expect(myScheduleStateDisplay({ ...linked, matchConfirmed: true }, NOW)).toEqual({ stateLabel: matchPhaseLabel('awaiting_result'), stateTone: 'muted' });
    expect(myScheduleStateDisplay(linked, NOW).stateLabel).toBe('결과 대기');
  });

  it('팀이 직접 만든 훈련·모임·연결 없는 경기는 기록할 결과가 없어서 중립 「종료」', () => {
    expect(myScheduleStateDisplay(past, NOW)).toEqual({ stateLabel: matchPhaseLabel('ended'), stateTone: 'muted' });
    expect(myScheduleStateDisplay({ ...past, type: 'EVENT' }, NOW).stateLabel).toBe('종료');
    expect(myScheduleStateDisplay({ ...past, type: 'MATCH' }, NOW).stateLabel).toBe('종료');
  });

  it('상대팀이 확정되지 않은 채 끝난 경기는 「결과 대기」가 아니라 상대팀 모집 글자를 따른다', () => {
    const open = { ...past, type: 'MATCH' as const, teamMatchId: 'tm-1', matchConfirmed: false };
    expect(myScheduleStateDisplay(open, NOW)).toEqual({ stateLabel: '상대팀 모집 중', stateTone: 'muted' });
    expect(myScheduleStateDisplay({ ...open, endAt: base.endAt }, NOW)).toEqual({ stateLabel: '상대팀 모집 중', stateTone: 'muted' });
  });

  it('완료·취소는 지난 일정이어도 원래 라벨', () => {
    const past = { ...base, endAt: '2026-11-20T02:00:00.000Z' };
    expect(myScheduleStateDisplay({ ...past, state: 'COMPLETED' }, NOW).stateLabel).toBe('완료');
    expect(myScheduleStateDisplay({ ...past, state: 'CANCELLED' }, NOW).stateLabel).toBe('취소됨');
  });
});

describe('전체 보기 묶음', () => {
  // KST 2026-12-24 15:00
  const now = new Date('2026-12-24T06:00:00.000Z');
  const at = (id: string, startAt: string, endAt: string, state: 'SCHEDULED' | 'CANCELLED' | 'COMPLETED' = 'SCHEDULED') =>
    schedule({ id, startAt, endAt, state });

  it('다가오는 → 오늘·진행 중 → 지난 순이고, 지난 일정만 최근 순이다. 취소·완료는 날짜와 상관없이 지난 일정이다', () => {
    const sections = buildScheduleSections([
      at('old', '2026-12-01T01:00:00Z', '2026-12-01T03:00:00Z'),
      at('ended-today', '2026-12-24T00:00:00Z', '2026-12-24T02:00:00Z'),
      at('tonight', '2026-12-24T11:00:00Z', '2026-12-24T13:00:00Z'),
      at('live', '2026-12-24T05:00:00Z', '2026-12-24T07:00:00Z'),
      at('tomorrow', '2026-12-24T15:00:00Z', '2026-12-24T17:00:00Z'),
      at('cancelled-later', '2026-12-30T01:00:00Z', '2026-12-30T03:00:00Z', 'CANCELLED'),
      at('done-later', '2026-12-26T01:00:00Z', '2026-12-26T03:00:00Z', 'COMPLETED'),
    ], 'team-1', now);

    expect(sections.map((section) => [section.title, section.items.map((item) => item.id)])).toEqual([
      ['다가오는 일정', ['tomorrow']],
      ['오늘 · 진행 중', ['live', 'tonight']],
      ['지난 일정', ['cancelled-later', 'done-later', 'ended-today', 'old']],
    ]);
    expect(sections[1].items[0].stateLabel).toBe('진행 중');
    expect(sections[1].items[1].stateLabel).not.toBe('진행 중');
  });

  it('빈 묶음은 뺀다', () => {
    expect(buildScheduleSections([], 'team-1', now)).toEqual([]);
  });

  it('달력 조회 기간은 6주 달력의 첫날 0시부터 마지막 날 끝까지다(KST)', () => {
    expect(scheduleCalendarRange(new Date(2026, 11, 1))).toEqual({ from: '2026-11-28T15:00:00.000Z', to: '2027-01-09T14:59:59.000Z' });
  });
});
