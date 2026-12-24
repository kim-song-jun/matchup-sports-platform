import { extractErrorCode, extractErrorDetails, extractErrorMessage, isGloballyHandledError } from '@/lib/error-message';
import { submittedTextLength } from '@/lib/create-form-limits';
import { kstDatetimeLocalToIso, toKstDateString } from '@/lib/kst-calendar';
import { matchPhaseLabel } from '@/lib/v1-status-labels';
import { formatTournamentDateRangeWithTime, formatTournamentDateTimeLong } from '@/lib/date-utils';
import type {
  V1AttendanceStatus,
  V1ScheduleState,
  V1ScheduleType,
  V1ScheduleVisibility,
  V1TeamMatch,
  V1TeamScheduleSummary,
} from '@/types/api';
import type { PublicMatchDetail } from '@/components/public-game-records/types';
import type {
  ScheduleCalendarDayModel,
  ScheduleCalendarModel,
  ScheduleFormDraft,
  ScheduleFormFieldErrors,
  ScheduleListItemModel,
  ScheduleListSection,
} from './team-schedules.types';

// ── 입력 한도 ──────────────────────────────────────────────────────────────────
// 서버 DTO 의 `@MaxLength` 와 같은 값이어야 한다(team-schedule.dto.ts · guest-recruitment.dto.ts).

export const SCHEDULE_TITLE_MAX_LENGTH = 120;
export const GUEST_RECRUITMENT_NOTE_MAX_LENGTH = 500;
export const GUEST_APPLICANT_NAME_MAX_LENGTH = 50;
export const GUEST_APPLICANT_NOTE_MAX_LENGTH = 300;

/**
 * 서버는 이모지를 한 글자로 세므로 입력칸은 막지 않고, 한도를 넘은 칸만 안내한다(저장·신청이 이것으로 막힌다).
 * 서버는 보내는 값(앞뒤 공백을 뗀 값)을 잰다.
 */
export function scheduleTextLimitMessage(subject: string, value: string, max: number): string | undefined {
  return submittedTextLength(value) > max ? `${subject} ${max}자 이내로 적어 주세요.` : undefined;
}

// ── 권한 판정 ──────────────────────────────────────────────────────────────────
// V1TeamDetail.viewer.role은 'owner' | 'manager' | 'member' | 'none' 문자열이다
// (팀 도메인 전역 컨벤션 — teams-client.tsx의 isTeamOperatorRole/isTeamMemberRole과 동일 판정).

export function isScheduleManagerRole(role?: string | null): boolean {
  return role === 'owner' || role === 'manager';
}

export function isScheduleMemberRole(role?: string | null): boolean {
  return isScheduleManagerRole(role) || role === 'member';
}

// ── 라벨 ──────────────────────────────────────────────────────────────────────

const SCHEDULE_TYPE_LABELS: Record<V1ScheduleType, string> = {
  MATCH: '경기',
  TRAINING: '훈련',
  EVENT: '이벤트',
};

export function scheduleTypeLabel(type: V1ScheduleType, isInternalMatch?: boolean): string {
  if (isInternalMatch) return '자체전';
  return SCHEDULE_TYPE_LABELS[type] ?? type;
}

const SCHEDULE_STATE_LABELS: Record<V1ScheduleState, string> = {
  SCHEDULED: '예정',
  CANCELLED: '취소됨',
  COMPLETED: '완료',
};

export function scheduleStateLabel(state: V1ScheduleState): string {
  return SCHEDULE_STATE_LABELS[state] ?? state;
}

export function scheduleStateTone(state: V1ScheduleState): 'default' | 'muted' {
  return state === 'SCHEDULED' ? 'default' : 'muted';
}

/**
 * 매치 ↔ 팀일정 연동: "가확정(상대팀 모집 중) vs 확정(상대팀 확정)"은 type==='MATCH' &&
 * state==='SCHEDULED'인 스케줄에만 적용되는 오버라이드다 — 둘 다 이미 이 코드베이스에 쓰이는
 * 기존 카피(search-experience.tsx의 '상대팀 모집 중', team-matches-client.tsx의 '상대팀 확정').
 * CANCELLED/COMPLETED나 MATCH가 아닌 스케줄은 제네릭 라벨을 그대로 쓴다 — 그 두 상태는 확정
 * 여부와 무관하게 이미 명확하기 때문. 톤도 기존 관례를 그대로 따른다: 가확정은 '덜 중요한 상태'
 * 톤(muted→tm-badge-grey), 확정은 SCHEDULED와 동일한 톤(default→tm-badge-blue).
 * 색만으로 정보를 전달하지 않도록 호출부는 항상 stateLabel 텍스트와 함께 쓴다.
 */
export function matchScheduleDisplay(
  type: V1ScheduleType,
  state: V1ScheduleState,
  matchConfirmed: boolean | null,
): { stateLabel: string; stateTone: 'default' | 'muted' } {
  if (type === 'MATCH' && state === 'SCHEDULED' && matchConfirmed !== null) {
    return matchConfirmed
      ? { stateLabel: '상대팀 확정', stateTone: 'default' }
      : { stateLabel: '상대팀 모집 중', stateTone: 'muted' };
  }
  return { stateLabel: scheduleStateLabel(state), stateTone: scheduleStateTone(state) };
}

/**
 * 내 일정 목록의 상태 배지. 끝났는데도 「예정」으로 남은 일정은 「예정」이라 하면 앞으로 올 일정과 헷갈리므로 글자를 바꾼다
 * (서버 `status=past`, 화면 「지난」 칩과 같은 묶음). 무엇을 기다리는지에 따라 문구가 갈린다.
 * - 경기와 묶인 일정(`teamMatchId`)은 결과가 확정돼야 완료가 된다 → 「결과 대기」.
 * - 팀이 직접 만든 일정(훈련·모임)은 기록할 결과가 없고 끝난 지 24시간 뒤 자동 완료된다 → 중립 「종료」.
 * - 상대팀이 확정되지 않은 채 끝난 경기(`matchConfirmed === false`)는 「상대팀 모집 중」 글자를 그대로 따른다.
 * 색만으로 구분하지 않게 글자도 바꾼다(회색 배지).
 */
export function myScheduleStateDisplay(
  schedule: { type: V1ScheduleType; state: V1ScheduleState; matchConfirmed: boolean | null; endAt: string; teamMatchId: string | null },
  now: Date,
): { stateLabel: string; stateTone: 'default' | 'muted' } {
  const ended = Date.parse(schedule.endAt) <= now.getTime();
  const display = matchScheduleDisplay(schedule.type, schedule.state, schedule.matchConfirmed);
  if (schedule.state !== 'SCHEDULED' || !ended || schedule.matchConfirmed === false) return display;
  return {
    stateLabel: matchPhaseLabel(schedule.teamMatchId !== null ? 'awaiting_result' : 'ended'),
    stateTone: 'muted',
  };
}

/** 공개 범위 이름 — 공개 / 팀 내 공개 / 비공개(2026-12-18 팀 상세 개편). 옛 MEMBERS 값은 팀 내 공개와 같다. */
const SCHEDULE_VISIBILITY_LABELS: Record<V1ScheduleVisibility, string> = {
  PUBLIC: '공개',
  TEAM: '팀 내 공개',
  MEMBERS: '팀 내 공개',
  PRIVATE: '비공개',
};

export function scheduleVisibilityLabel(visibility: V1ScheduleVisibility): string {
  return SCHEDULE_VISIBILITY_LABELS[visibility] ?? visibility;
}

/**
 * 취소 확인 창의 알림 안내 — 서버 취소 알림(schedule-reminder.service scheduleCancelledNotificationHandler)의
 * 수신자와 같아야 한다: 팀원(불참 응답자·본인 제외).
 */
export function scheduleCancelNoticeLine(visibility: V1ScheduleVisibility): string {
  return visibility === 'PRIVATE' ? '팀장·매니저에게 알림이 가요.' : '팀원에게 알림이 가요.';
}

const ATTENDANCE_STATUS_LABELS: Record<V1AttendanceStatus, string> = {
  GOING: '참석',
  MAYBE: '미정',
  NOT_GOING: '불참',
  WAITLISTED: '대기',
};

export function attendanceStatusLabel(status: V1AttendanceStatus): string {
  return ATTENDANCE_STATUS_LABELS[status] ?? status;
}

/**
 * 목록 행의 참석 요약. 아무도 답하지 않은 일정(정원 없음)은 요약이 없다 — 리그 경기처럼 참석 체크를
 * 안 쓰는 일정이 "참석 0명"으로 읽혀 경기 명단(출전 N명)과 엇갈렸다(F67).
 */
export function attendanceSummaryText(goingCount: number, waitlistedCount: number, capacity: number | null): string | null {
  if (goingCount === 0 && waitlistedCount === 0 && capacity === null) return null;
  const capacityPart = capacity !== null ? `/${capacity}` : '';
  const base = `참석 ${goingCount}${capacityPart}명`;
  return waitlistedCount > 0 ? `${base} · 대기 ${waitlistedCount}명` : base;
}

// ── 에러 매핑 (409 conflict 포함) ─────────────────────────────────────────────
// mapScheduleErrorMessage는 이 도메인의 모든 mutation catch 블록에서 공유하는 단일 소스다.
// extractErrorCode로 도메인 코드를 먼저 구분하고, 알려지지 않은 코드는 항상
// extractErrorMessage(err, fallback)으로 폴백한다 — 이 순서가 뒤바뀌면 서버가 보낸
// 사람이 읽는 메시지가 코드 매핑에 가려질 수 있다.
const SCHEDULE_ERROR_MESSAGES: Record<string, string> = {
  VERSION_CONFLICT: '다른 곳에서 먼저 정보를 바꿨어요. 최신 내용으로 새로고침했어요. 다시 시도해 주세요.',
  SCHEDULE_TERMINAL: '이미 종료된 일정이에요. 새로고침 후 확인해 주세요.',
  SCHEDULE_NOT_ACTIVE: '지금은 참석 여부를 바꿀 수 없는 일정이에요.',
  SCHEDULE_NOT_YET_ENDED: '아직 끝나지 않은 일정이에요. 종료 시각 이후에 완료 처리할 수 있어요.',
  RSVP_DEADLINE_PASSED: '투표 마감 시간이 지났어요.',
  NOT_FOUND_OR_ARCHIVED: '일정을 찾을 수 없어요. 삭제됐거나 접근 권한이 없을 수 있어요.',
  PERMISSION_DENIED: '이 작업을 수행할 권한이 없어요.',
  IDEMPOTENCY_KEY_REQUIRED: '요청을 다시 시도해 주세요.',
  IDEMPOTENCY_PAYLOAD_CONFLICT: '요청이 겹쳤어요. 새로고침 후 다시 시도해 주세요.',
  PROXY_ATTENDANCE_ALREADY_ANSWERED: '팀원이 이미 응답했어요. 최신 내용으로 새로고침했어요.',
  PROXY_ATTENDANCE_STATUS_NOT_ALLOWED: '대신 표시할 수 있는 건 참석뿐이에요.',
  SCHEDULE_MATCH_SOURCE_REQUIRED: '경기 일정은 팀매치를 먼저 선택해야 해요.',
  SCHEDULE_TEAM_MATCH_NOT_ALLOWED: '경기가 아닌 일정에는 팀매치를 연결할 수 없어요.',
  TEAM_MATCH_NOT_FOUND_FOR_TEAM: '선택한 팀매치가 이 팀 소속이 아니에요.',
  SCHEDULE_INVALID_TIME_RANGE: '종료 시각은 시작 시각보다 늦어야 해요.',
  VALIDATION_ERROR: '입력한 내용을 다시 확인해 주세요.',
};

/** 정원 거절 문구 — 서버(409)와 폼 검사가 같은 말을 쓴다. 인원은 서버 details 가 주는 최신 값이다. */
export function capacityBelowGoingMessage(goingCount?: number): string {
  return goingCount === undefined
    ? '이미 참석을 확정한 인원보다 정원을 적게 줄일 수 없어요.'
    : `이미 참석을 확정한 ${goingCount}명보다 정원을 적게 줄일 수 없어요.`;
}

function detailCount(err: unknown, key: string): number | undefined {
  const details = extractErrorDetails(err);
  if (typeof details !== 'object' || details === null) return undefined;
  const value = (details as Record<string, unknown>)[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

export function mapScheduleErrorMessage(err: unknown, fallback: string): string {
  const code = extractErrorCode(err);
  if (code === 'SCHEDULE_CAPACITY_BELOW_GOING_COUNT') return capacityBelowGoingMessage(detailCount(err, 'goingCount'));
  if (code && SCHEDULE_ERROR_MESSAGES[code]) return SCHEDULE_ERROR_MESSAGES[code];
  return extractErrorMessage(err, fallback);
}

/**
 * 서버가 거절한 이유 중 입력칸 하나를 가리키는 것 — 폼은 그 칸 옆에 보이고 배너를 쓰지 않는다.
 * 폼의 사전 검사와 같은 규칙이지만, 화면의 인원 수가 낡았을 때(그 사이 참석 확정이 늘어난 경우)는 서버만 안다.
 */
export function scheduleFieldErrorFromServer(err: unknown): { field: 'endAt' | 'capacity'; message: string } | null {
  const code = extractErrorCode(err);
  if (code === 'SCHEDULE_INVALID_TIME_RANGE') return { field: 'endAt', message: mapScheduleErrorMessage(err, '') };
  if (code === 'SCHEDULE_CAPACITY_BELOW_GOING_COUNT') return { field: 'capacity', message: mapScheduleErrorMessage(err, '') };
  return null;
}

/**
 * 일정 폼 제출 전 검사 — 칸별 오류 문구. 비어 있으면 보내도 된다. 제목은 비면 저장 버튼 자체가 막혀 여기서 보지 않는다.
 * 정원은 바꿨을 때만 현재 참석 확정 인원과 비교한다(서버도 바뀐 정원만 막는다).
 */
export function validateScheduleDraft(
  draft: ScheduleFormDraft,
  context: { currentCapacity: number | null; goingCount: number },
): ScheduleFormFieldErrors {
  const errors: ScheduleFormFieldErrors = {};
  const titleError = scheduleTextLimitMessage('제목은', draft.title, SCHEDULE_TITLE_MAX_LENGTH);
  if (titleError) errors.title = titleError;
  const startAtIso = kstDatetimeLocalToIso(draft.startAt);
  const endAtIso = kstDatetimeLocalToIso(draft.endAt);
  if (!startAtIso) errors.startAt = '시작 시각을 입력해 주세요.';
  if (!endAtIso) errors.endAt = '종료 시각을 입력해 주세요.';
  else if (startAtIso && Date.parse(endAtIso) <= Date.parse(startAtIso)) errors.endAt = '종료 시각은 시작 시각보다 늦어야 해요.';

  const capacityText = draft.capacity.trim();
  if (capacityText) {
    const capacity = Number(capacityText);
    if (!Number.isInteger(capacity) || capacity < 1) errors.capacity = '정원은 1명 이상의 숫자로 적어 주세요.';
    else if (capacity !== context.currentCapacity && capacity < context.goingCount) errors.capacity = capacityBelowGoingMessage(context.goingCount);
  }
  return errors;
}

/** 사용자가 직접 누른 쓰기의 화면 안 오류 문구. 전역 안내 창이 뜨는 게이트 오류면 null — 같은 뜻을 한 번 더 그리지 않는다. */
export function mapScheduleErrorMessageUnlessGated(err: unknown, fallback: string): string | null {
  return isGloballyHandledError(err) ? null : mapScheduleErrorMessage(err, fallback);
}

/**
 * 화면을 새 데이터로 되돌려야 하는 409류. PROXY_ATTENDANCE_ALREADY_ANSWERED 도 여기 든다 --
 * 팀장이 보고 있던 "미응답" 목록이 낡아서 나는 충돌이라, 메시지만 띄우고 목록을 그대로 두면
 * 이미 답한 사람 옆에 대리 버튼이 계속 남는다.
 */
export function isScheduleStaleConflict(err: unknown): boolean {
  const code = extractErrorCode(err);
  return (
    code === 'VERSION_CONFLICT' ||
    code === 'IDEMPOTENCY_PAYLOAD_CONFLICT' ||
    code === 'PROXY_ATTENDANCE_ALREADY_ANSWERED'
  );
}

// ── 목록 항목 변환 ────────────────────────────────────────────────────────────

/** 일정이 속한 날짜 키. 카드 표시(KST 고정)와 같은 기준이어야 달력 선택이 카드 날짜와 맞는다. */
export function dateKeyOf(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return toKstDateString(d);
}

/** 달력 그리드의 기준 달 — KST 기준 `instant` 가 속한 달의 1일(그리드 연산은 로컬 Date 로 하는 순수 달력 계산). */
export function kstMonthStart(instant: Date): Date {
  const [year, month] = toKstDateString(instant).split('-').map(Number);
  return new Date(year, month - 1, 1);
}

/**
 * 전체 보기의 묶음. 취소·완료됐거나 끝난 일정은 「지난」, 남은 것 중 오늘(KST)까지 시작하는 것은 「오늘·진행 중」.
 * 서버 `sort=sections` 의 지난 일정 조건과 같은 기준이다.
 */
export function scheduleSection(
  schedule: Pick<V1TeamScheduleSummary, 'state' | 'startAt' | 'endAt'>,
  now: Date,
): 'upcoming' | 'today' | 'past' {
  if (schedule.state !== 'SCHEDULED' || Date.parse(schedule.endAt) <= now.getTime()) return 'past';
  return dateKeyOf(schedule.startAt) <= toKstDateString(now) ? 'today' : 'upcoming';
}

/** 묶음 순서는 다가오는 → 오늘·진행 중 → 지난. 앞의 둘은 가까운 순, 지난 일정은 최근 순. 빈 묶음은 뺀다. */
export function buildScheduleSections(schedules: V1TeamScheduleSummary[], teamId: string, now: Date = new Date()): ScheduleListSection[] {
  const ascending = [...schedules].sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt));
  const pick = (key: 'upcoming' | 'today' | 'past') =>
    ascending.filter((item) => scheduleSection(item, now) === key).map((item) => toScheduleListItemModel(item, teamId, now));
  return [
    { key: 'upcoming', title: '다가오는 일정', items: pick('upcoming') },
    { key: 'today', title: '오늘 · 진행 중', items: pick('today') },
    { key: 'past', title: '지난 일정', items: pick('past').reverse() },
  ].filter((section) => section.items.length > 0);
}

/** 달력(6주 고정)이 보여 주는 첫날 0시부터 마지막 날까지의 KST 조회 기간. */
export function scheduleCalendarRange(monthDate: Date): { from: string; to: string } {
  const days = buildScheduleCalendarMonth([], monthDate, '').weeks.flat();
  return {
    from: kstDatetimeLocalToIso(`${days[0].dateKey}T00:00`) ?? '',
    to: kstDatetimeLocalToIso(`${days[days.length - 1].dateKey}T23:59:59`) ?? '',
  };
}

export function toScheduleListItemModel(schedule: V1TeamScheduleSummary, teamId: string, now: Date = new Date()): ScheduleListItemModel {
  // 지금 하고 있는 일정은 「예정」 대신 「진행 중」. 상대팀을 못 구한 경기는 그 글자를 그대로 둔다.
  const live = scheduleSection(schedule, now) === 'today' && Date.parse(schedule.startAt) <= now.getTime() && schedule.matchConfirmed !== false;
  const display = live ? { stateLabel: matchPhaseLabel('live'), stateTone: 'default' as const } : myScheduleStateDisplay(schedule, now);
  return {
    id: schedule.id,
    title: schedule.title,
    type: schedule.type,
    typeLabel: scheduleTypeLabel(schedule.type, schedule.isInternalMatch),
    state: schedule.state,
    stateLabel: display.stateLabel,
    stateTone: display.stateTone,
    dateKey: dateKeyOf(schedule.startAt),
    dateTimeLabel: formatTournamentDateRangeWithTime(schedule.startAt, schedule.endAt) ?? '일정 미정',
    attendanceSummary: attendanceSummaryText(schedule.goingCount, schedule.waitlistedCount, schedule.capacity),
    visibilityLabel: scheduleVisibilityLabel(schedule.visibility),
    href: `/teams/${teamId}/schedules/${schedule.id}`,
  };
}

/**
 * 연결 경기에서 **이 일정을 가진 팀** 기준의 상대 이름. 매치 상세의 `approvedOpponentTeam` 은 호스트
 * 기준이라 신청(원정) 팀 일정에서 그대로 쓰면 자기 팀 이름이 나온다(W3-V8, 리그 대진도 같다).
 * 보는 팀이 어느 쪽도 아니면 추측하지 않고 null.
 */
export function scheduleOpponentTeamName(
  match: Pick<V1TeamMatch, 'hostTeamId' | 'hostTeamName' | 'hostTeam' | 'approvedOpponentTeam'> | undefined,
  scheduleTeamId: string,
): string | null {
  const guest = match?.approvedOpponentTeam ?? null;
  if (!match || guest === null) return null;
  const hostTeamId = match.hostTeam?.teamId ?? match.hostTeamId ?? null;
  if (hostTeamId === scheduleTeamId) return guest.name;
  if (guest.teamId === scheduleTeamId) return match.hostTeam?.name ?? match.hostTeamName ?? null;
  return null;
}

/** 이어진 경기의 종류. 리그 대진은 `tournamentId` 도 리그 id 로 채워져 있어 `leagueId` 를 먼저 본다. */
export function scheduleLinkedMatchKind(linkedMatch: {
  tournamentId: string | null;
  leagueId: string | null;
}): 'FRIENDLY' | 'LEAGUE' | 'TOURNAMENT' {
  if (linkedMatch.leagueId !== null) return 'LEAGUE';
  return linkedMatch.tournamentId !== null ? 'TOURNAMENT' : 'FRIENDLY';
}

/** 대회 경기 공개 상세의 home/away 에서 이 일정을 가진 팀 기준의 상대. 보는 팀이 어느 쪽도 아니면 null. */
export function scheduleTournamentOpponentTeamName(
  match: Pick<PublicMatchDetail, 'home' | 'away'> | undefined,
  scheduleTeamId: string,
): string | null {
  if (!match) return null;
  if (match.home?.teamId === scheduleTeamId) return match.away?.teamName ?? null;
  if (match.away?.teamId === scheduleTeamId) return match.home?.teamName ?? null;
  return null;
}

export function scheduleRsvpDeadlineLabel(rsvpDeadlineAt: string | null): string | null {
  if (!rsvpDeadlineAt) return null;
  return `${formatTournamentDateTimeLong(rsvpDeadlineAt)} 마감`;
}

/** 서버(`schedule-auto-reminders.ts`)가 마감 이 시간 전에 자동 알림을 예약한다. 같은 값이어야 한다. */
const AUTO_REMINDER_LEAD_MS = 3 * 60 * 60 * 1000;

/**
 * 운영 관리 카드에 붙이는 자동 알림 안내. 서버는 마감 3시간 전에 예약하되 밤이면 앞 저녁으로 당기므로
 * 정확한 시각은 말하지 않는다. 마감이 3시간 안이면 예약이 없으니 그대로 알려서 기다리게 만들지 않는다.
 * 이미 지난 마감은 말할 게 없다.
 */
export function scheduleAutoReminderNotice(
  input: { rsvpDeadlineAt: string | null },
  now: number = Date.now(),
): string[] {
  const lines: string[] = [];
  const rsvp = input.rsvpDeadlineAt ? Date.parse(input.rsvpDeadlineAt) : Number.NaN;
  if (rsvp > now) {
    lines.push(
      rsvp - AUTO_REMINDER_LEAD_MS > now
        ? '응답하지 않은 팀원에게는 투표 마감 3시간 전쯤 자동으로 알림이 가요.'
        : '투표 마감이 3시간 안이라 더 보낼 자동 알림은 없어요.',
    );
  }
  return lines;
}

/** 참석 응답을 바꿀 수 없는 이유. 취소와 종료는 다른 사실이라 문구를 따로 둔다. */
export function attendanceLockedReason(state: V1ScheduleState, rsvpDeadlinePassed: boolean): string | null {
  if (state === 'CANCELLED') return '취소된 일정이라 참석 여부를 바꿀 수 없어요.';
  if (state !== 'SCHEDULED') return '이미 종료된 일정이라 참석 여부를 바꿀 수 없어요.';
  return rsvpDeadlinePassed ? '투표 마감 시간이 지났어요.' : null;
}

export function isDeadlinePassed(deadline: string | null): boolean {
  if (!deadline) return false;
  const d = new Date(deadline);
  if (Number.isNaN(d.getTime())) return false;
  return d.getTime() < Date.now();
}

// ── 캘린더(월간 그리드) ───────────────────────────────────────────────────────
// 순수 날짜 연산만 사용 — 외부 캘린더 라이브러리 없이 6주 고정 그리드를 만든다.

const WEEKDAY_HEADER = ['일', '월', '화', '수', '목', '금', '토'];

export function buildScheduleCalendarMonth(
  items: V1TeamScheduleSummary[],
  monthDate: Date,
  todayKey: string,
): ScheduleCalendarModel {
  const year = monthDate.getFullYear();
  const month = monthDate.getMonth();
  const firstOfMonth = new Date(year, month, 1);
  const gridStart = new Date(year, month, 1 - firstOfMonth.getDay());

  const countsByDate = new Map<string, number>();
  for (const item of items) {
    const key = dateKeyOf(item.startAt);
    if (!key) continue;
    countsByDate.set(key, (countsByDate.get(key) ?? 0) + 1);
  }

  const weeks: ScheduleCalendarDayModel[][] = [];
  for (let week = 0; week < 6; week += 1) {
    const days: ScheduleCalendarDayModel[] = [];
    for (let day = 0; day < 7; day += 1) {
      const current = new Date(gridStart);
      current.setDate(gridStart.getDate() + week * 7 + day);
      // 순수 달력 연산(시각 없음)이라 로컬 필드로 키를 만들어도 시간대와 무관하다 —
      // dateKeyOf(KST)와 같은 YYYY-MM-DD 포맷이어야 매치한다.
      const localKey = `${current.getFullYear()}-${String(current.getMonth() + 1).padStart(2, '0')}-${String(current.getDate()).padStart(2, '0')}`;
      days.push({
        dateKey: localKey,
        dayNumber: current.getDate(),
        inCurrentMonth: current.getMonth() === month,
        isToday: localKey === todayKey,
        scheduleCount: countsByDate.get(localKey) ?? 0,
      });
    }
    weeks.push(days);
  }

  return {
    monthLabel: `${year}년 ${month + 1}월`,
    weeks,
  };
}

export function weekdayHeaders(): string[] {
  return WEEKDAY_HEADER;
}

export function scheduleTypeFilterOptions(): Array<{ value: 'all' | V1ScheduleType | 'INTERNAL'; label: string }> {
  return [
    { value: 'all', label: '전체' },
    { value: 'MATCH', label: '경기' },
    { value: 'INTERNAL', label: '자체전' },
    { value: 'TRAINING', label: '훈련' },
    { value: 'EVENT', label: '이벤트' },
  ];
}

export function scheduleStateFilterOptions(): Array<{ value: 'all' | V1ScheduleState; label: string }> {
  return [
    { value: 'all', label: '전체' },
    { value: 'SCHEDULED', label: '예정' },
    { value: 'CANCELLED', label: '취소됨' },
    { value: 'COMPLETED', label: '완료' },
  ];
}

/**
 * 생성 폼에서 고를 수 있는 종류는 MATCH를 제외한다 — `CreateScheduleDto.teamMatchId`는
 * MATCH 타입에 필수이고(`422 SCHEDULE_MATCH_SOURCE_REQUIRED`), 이 화면은 아직 팀매치
 * 선택 UI를 제공하지 않는다. 고를 수 없는 옵션을 보여주고 서버가 매번 거부하게 두는 대신,
 * 뒷단이 실제로 지원하는 조합만 노출한다(팀매치 연동 폼은 별도 확장 지점).
 */
export function scheduleCreatableTypeOptions(): Array<{ value: V1ScheduleType; label: string }> {
  return [
    { value: 'TRAINING', label: '훈련' },
    { value: 'EVENT', label: '이벤트' },
  ];
}

/**
 * "팀 전용"/"멤버 전용" 2개를 노출했었으나, 백엔드가 둘 다 "활성 멤버십 필요"로
 * 동일하게 처리한다(team-schedules.service.ts의 assertManageableTeam 부근 주석 —
 * "향후 세분화를 위해 2단계 enum을 스키마에 남겨둠"). 사용자에게는 구분되지 않는
 * 가짜 선택지였다(2026-08-05 지적) — 실제로 구분이 필요해지기 전까지 하나로
 * 합친다. `MEMBERS` 값 자체는 스키마/DTO에서 지우지 않았다(기존에 MEMBERS로
 * 저장된 일정이 있으면 여전히 유효해야 함) — UI 선택지에서만 뺐다.
 */
export function scheduleVisibilityOptions(): Array<{
  value: 'PUBLIC' | 'TEAM' | 'PRIVATE';
  label: string;
  description: string;
  example: string;
}> {
  return [
    { value: 'PUBLIC', label: '공개', description: '팀에 속하지 않은 사람도 팀 홈에서 볼 수 있어요.', example: '예) 친선 경기, 신입 환영 모임' },
    { value: 'TEAM', label: '팀 내 공개', description: '팀원만 볼 수 있어요.', example: '예) 정기 훈련, 팀 내 경기' },
    { value: 'PRIVATE', label: '비공개', description: '팀장·매니저만 볼 수 있어요.', example: '예) 운영진 회의, 준비 중인 일정' },
  ];
}

/**
 * 새 일정 폼의 `?date=YYYY-MM-DD`(팀 상세 일정 탭 달력의 [이 날 일정 만들기]) — 그 날 19:00–21:00 KST 로 시작·종료를 채운다
 * (2026-12-04 사용자 확정: 생활체육 훈련 시간대, 다르면 시각만 고친다). 값이 없거나 실제 달력 날짜가 아니면 null(빈 폼 그대로).
 * 돌려주는 값은 `<input type="datetime-local">` 의 KST 벽시계 문자열이라 저장 때 `kstDatetimeLocalToIso` 를 그대로 거친다.
 */
export function scheduleDraftTimesFromDateParam(value: string | null | undefined): { startAt: string; endAt: string } | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  // 2026-02-30 같은 날은 Date 가 다음 달로 넘겨 버리니, 다시 문자열로 돌려 같은지로 거른다.
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) return null;
  return { startAt: `${value}T19:00`, endAt: `${value}T21:00` };
}
