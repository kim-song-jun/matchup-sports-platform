import { KST_OFFSET_MS, kstDayStart } from '../common/kst-datetime';

/**
 * 팀원 모집(2026-12-07 기획, 2026-12-19 기간·나이대 개편)의 규칙 — DB 를 읽지 않는 순수 함수만 둔다. 서비스
 * (team-recruitment.service.ts)·팀 목록 응답(teams.service.ts)·워커 스캔(jobs/team-recruitment)이 같은 판정을 쓰도록 한곳에 모았다.
 *
 * 모집 기간은 운영진이 달력에서 고른 KST 날짜 범위다. startedAt 은 시작일 KST 자정(오늘 켜면 켠 시각), endsAt 은 마감일 다음 날 KST 자정으로
 * 저장한다 — 시작일이 오늘 이후면 그날까지 '모집 예정'으로 숨겨 두었다가 그날 자정에 보인다.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
/** 모집 기간은 시작일·마감일을 포함해 이 날 수까지 고를 수 있다(2026-12-19 사용자 결정). */
export const RECRUITMENT_MAX_DAYS = 30;
/** 끝나기 이만큼 전에 팀장·매니저에게 마감 안내를 보낸다. */
export const RECRUITMENT_REMINDER_BEFORE_MS = 3 * DAY_MS;
export const RECRUITMENT_MESSAGE_MAX_LENGTH = 40;
/** 모집 나이대 코드(10년 단위). 빈 배열은 '나이 무관'이다. 순서는 화면 칩 순서와 같다. */
export const RECRUITMENT_AGE_GROUPS = ['teens', '20s', '30s', '40s', '50_plus'] as const;
export type RecruitmentAgeGroup = (typeof RECRUITMENT_AGE_GROUPS)[number];

export type RecruitmentClosedReason =
  | 'manual'
  | 'expired'
  | 'team_full'
  | 'join_closed'
  | 'team_archived'
  | 'sport_changed';

/** 팀 쪽 사정으로 모집을 켤 수 없는 이유. 화면은 이 값으로 스위치를 잠그고 이유를 보여 준다. */
export type RecruitmentLockReason = 'TEAM_FULL' | 'JOIN_CLOSED' | 'TEAM_NOT_ACTIVE';

export interface RecruitmentRow {
  readonly positions: readonly string[];
  readonly ageGroups: readonly string[];
  readonly gender: string | null;
  readonly message: string | null;
  readonly startedAt: Date;
  readonly endsAt: Date;
  readonly closedAt: Date | null;
}

export interface RecruitmentTeamState {
  readonly status: string;
  readonly deletedAt: Date | null;
  readonly joinPolicy: string;
  readonly memberCount: number;
  readonly profile?: { readonly memberGoalCount: number | null } | null;
}

export function recruitmentLockReason(team: RecruitmentTeamState): RecruitmentLockReason | null {
  if (team.status !== 'active' || team.deletedAt !== null) return 'TEAM_NOT_ACTIVE';
  if (team.joinPolicy === 'closed') return 'JOIN_CLOSED';
  const goal = team.profile?.memberGoalCount ?? null;
  if (goal !== null && team.memberCount >= goal) return 'TEAM_FULL';
  return null;
}

/** 아직 닫히지 않은 행이 지금 보이지 않는 이유. 워커가 남길 closedReason 과 같은 값이다. */
export function effectiveClosedReason(
  row: { endsAt: Date },
  team: RecruitmentTeamState,
  now: Date,
): RecruitmentClosedReason {
  const lock = recruitmentLockReason(team);
  if (lock === 'TEAM_NOT_ACTIVE') return 'team_archived';
  if (lock === 'JOIN_CLOSED') return 'join_closed';
  if (lock === 'TEAM_FULL') return 'team_full';
  return row.endsAt <= now ? 'expired' : 'manual';
}

/** 지금 방문자에게 '모집 중'으로 보이는가 — 끄지 않았고, 시작일이 됐고, 기간이 남았고, 팀이 가입을 받을 수 있다. */
export function isRecruitmentOpen(row: RecruitmentRow | null | undefined, team: RecruitmentTeamState, now: Date): boolean {
  if (!row) return false;
  return row.closedAt === null && row.startedAt <= now && row.endsAt > now && recruitmentLockReason(team) === null;
}

/** 시작일이 아직 오지 않은 '모집 예정'인가. 방문자에게는 보이지 않고 운영진 시트만 예정으로 보여 준다. */
export function isRecruitmentScheduled(row: RecruitmentRow | null | undefined, team: RecruitmentTeamState, now: Date): boolean {
  if (!row) return false;
  return row.closedAt === null && row.startedAt > now && recruitmentLockReason(team) === null;
}

/** 팀 목록·상세 응답의 `recruitment`. 모집 중이 아니면 null 이다. */
export function recruitmentSummary(row: RecruitmentRow | null | undefined, team: RecruitmentTeamState, now: Date) {
  if (!row || !isRecruitmentOpen(row, team, now)) return null;
  return {
    positions: [...row.positions],
    ageGroups: [...row.ageGroups],
    gender: row.gender,
    message: row.message,
    startedAt: row.startedAt.toISOString(),
    endsAt: row.endsAt.toISOString(),
  };
}

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/** 'YYYY-MM-DD'(KST 날짜) → 그날 KST 자정의 실제 시각. 없는 날짜(2월 30일 등)는 null. */
function kstDateStart(value: string): Date | null {
  const match = DATE_PATTERN.exec(value);
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const utc = new Date(Date.UTC(year, month - 1, day));
  if (utc.getUTCFullYear() !== year || utc.getUTCMonth() !== month - 1 || utc.getUTCDate() !== day) return null;
  return new Date(utc.getTime() - KST_OFFSET_MS);
}

/** 그 시각이 속한 KST 날짜 'YYYY-MM-DD'. */
export function kstDateString(at: Date): string {
  return new Date(at.getTime() + KST_OFFSET_MS).toISOString().slice(0, 10);
}

/** 저장한 기간 → 시트가 보여 주는 시작일·마감일(KST 날짜). 마감일은 endsAt 의 전날이다. */
export function recruitmentPeriodDates(row: { startedAt: Date; endsAt: Date }) {
  return { startDate: kstDateString(row.startedAt), endDate: kstDateString(new Date(row.endsAt.getTime() - DAY_MS)) };
}

/**
 * 모집 기간 확인 — 시작일은 오늘(KST) 이후, 마감일은 시작일 이후, 둘을 포함해 30일까지.
 * `fixedStartedAt` 은 이미 시작한 모집을 고칠 때의 시작 시각이다 — 시작일은 바꿀 수 없고 마감일만 바꾼다.
 * 이미 시작한 모집의 30일은 오늘부터 센다(2026-12-20 사용자 결정) — 마감 안내를 받은 팀이 마감일을 다시 늘려
 * 계속 모집할 수 있게 한다(예전 '30일 연장' 버튼이 하던 일).
 * 오늘 켜는 모집의 startedAt 은 시작일 자정이 아니라 실제로 켠 시각이다 — "N명 지원"은 startedAt 뒤의 신청만 센다.
 */
export function normalizeRecruitmentPeriod(
  input: { startDate: string; endDate: string },
  now: Date,
  fixedStartedAt?: Date,
): { ok: true; startedAt: Date; endsAt: Date } | { ok: false; reason: string } {
  const start = kstDateStart(input.startDate);
  const endDayStart = kstDateStart(input.endDate);
  if (!start || !endDayStart) return { ok: false, reason: '모집 기간을 다시 골라 주세요.' };
  if (fixedStartedAt) {
    if (start.getTime() !== kstDayStart(fixedStartedAt).getTime()) {
      return { ok: false, reason: '이미 시작한 모집은 시작일을 바꿀 수 없어요.' };
    }
  } else if (start < kstDayStart(now)) {
    return { ok: false, reason: '시작일은 오늘부터 고를 수 있어요.' };
  }
  if (endDayStart < start) return { ok: false, reason: '마감일은 시작일 뒤로 골라 주세요.' };
  if (endDayStart < kstDayStart(now)) return { ok: false, reason: '마감일은 오늘부터 고를 수 있어요.' };
  const countFrom = fixedStartedAt ? kstDayStart(now) : start;
  const days = Math.round((endDayStart.getTime() - countFrom.getTime()) / DAY_MS) + 1;
  if (days > RECRUITMENT_MAX_DAYS) {
    return {
      ok: false,
      reason: fixedStartedAt
        ? `마감일은 오늘부터 ${RECRUITMENT_MAX_DAYS}일 안으로 골라 주세요.`
        : `모집 기간은 ${RECRUITMENT_MAX_DAYS}일까지 고를 수 있어요.`,
    };
  }
  const startedAt = fixedStartedAt ?? (start > now ? start : now);
  return { ok: true, startedAt, endsAt: new Date(endDayStart.getTime() + DAY_MS) };
}

/**
 * 한 줄 소개 정리 — 앞뒤 공백을 걷는다. 켜거나 고칠 때 필수다(2026-12-19 사용자 결정 — 모집 타일·카드가 이 문구를 보여 준다).
 * 줄바꿈은 받지 않는다(카드에 이어 쓰는 짧은 문구다). ok 가 아니면 그 이유(오류 문구)다.
 */
export function normalizeRecruitmentMessage(raw: string | null | undefined): { ok: true; value: string } | { ok: false; reason: string } {
  const trimmed = (raw ?? '').trim();
  if (trimmed.length === 0) return { ok: false, reason: '한 줄 소개를 적어 주세요.' };
  if (/[\r\n]/.test(trimmed)) return { ok: false, reason: '한 줄 소개는 한 줄로 적어 주세요.' };
  if ([...trimmed].length > RECRUITMENT_MESSAGE_MAX_LENGTH) {
    return { ok: false, reason: `한 줄 소개는 ${RECRUITMENT_MESSAGE_MAX_LENGTH}자까지 적을 수 있어요.` };
  }
  return { ok: true, value: trimmed };
}

/**
 * 구하는 포지션 정리 — 그 종목 프리셋 코드만 받고, 중복은 하나로, 프리셋 순서대로 둔다. 빈 배열은 '포지션 무관'이다.
 * 포지션이 없는 종목(allowed 가 빈 배열)은 빈 배열만 받는다.
 */
export function normalizeRecruitmentPositions(
  raw: readonly string[],
  allowed: readonly string[],
): { ok: true; value: string[] } | { ok: false; reason: string } {
  const wanted = new Set(raw);
  if (allowed.length === 0) {
    return wanted.size === 0 ? { ok: true, value: [] } : { ok: false, reason: '이 종목은 포지션을 고를 수 없어요.' };
  }
  const unknown = [...wanted].filter((code) => !allowed.includes(code));
  if (unknown.length > 0) return { ok: false, reason: '이 종목에 없는 포지션이에요.' };
  // 모든 자리를 고르면 '무관'과 같다 — 한 가지로 저장해야 화면·필터가 둘을 다르게 다루지 않는다.
  const value = allowed.filter((code) => wanted.has(code));
  return { ok: true, value: value.length === allowed.length ? [] : value };
}

/**
 * 구하는 나이대 정리 — 아는 코드만, 중복은 하나로, 정해진 순서대로. 모든 나이대를 고르면 '나이 무관'(빈 배열)과 같다.
 */
export function normalizeRecruitmentAgeGroups(raw: readonly string[]): { ok: true; value: RecruitmentAgeGroup[] } | { ok: false; reason: string } {
  const wanted = new Set(raw);
  if ([...wanted].some((code) => !(RECRUITMENT_AGE_GROUPS as readonly string[]).includes(code))) {
    return { ok: false, reason: '고를 수 없는 나이대예요.' };
  }
  const value = RECRUITMENT_AGE_GROUPS.filter((code) => wanted.has(code));
  return { ok: true, value: value.length === RECRUITMENT_AGE_GROUPS.length ? [] : value };
}

/** 모집 목록 정렬. 기본은 '나에게 맞는 팀'(추천) 먼저. */
export type RecruitingSort = 'my_position' | 'ending_soon' | 'recent';

export interface RecruitingCandidate {
  readonly teamId: string;
  readonly sportId: string;
  readonly positions: readonly string[];
  readonly ageGroups: readonly string[];
  readonly startedAt: Date;
  readonly endsAt: Date;
  readonly inPreferredRegion: boolean;
  /** 모집에서 고른 성별(male·female). 비면 '성별 무관'. */
  readonly gender: string | null;
  /** 활동량 — 팀 목록 '활동 많은순'과 같은 호스트 팀 매치 수. */
  readonly activity: number;
}

/** 내 포지션(종목별 주 포지션 코드 묶음 — 종목끼리 코드가 겹치지 않는다)을 이 팀이 콕 집어 구하는가. '무관' 팀은 아니다. */
export function matchesPreferredPosition(positions: readonly string[], preferPositions: ReadonlySet<string>): boolean {
  return positions.some((code) => preferPositions.has(code));
}

/** '추천' 판정에 쓰는 내 기준. 서버는 사용자 설정을 읽지 않으므로 화면이 쿼리로 명시한다. */
export interface RecruitingPreference {
  /** 내 종목들. */
  readonly sportIds: ReadonlySet<string>;
  /** 내 종목별 주 포지션 코드. */
  readonly positions: ReadonlySet<string>;
  /** 내 나이대. 생년월일이 없으면 undefined — 나이로는 거르지 않는다. */
  readonly ageGroup?: string;
  /** 내 성별. 프로필에 없으면 undefined — 성별로는 거르지 않는다. */
  readonly gender?: string;
  /** 내 활동 지역(시/도)을 보냈는가. 안 보냈으면 지역으로는 거르지 않는다. */
  readonly regionKnown?: boolean;
}

/**
 * 이 모집이 나에게 맞는가('추천').
 * - 포지션: 내 주 포지션을 콕 집어 구하거나, '포지션 무관'이면서 내 종목 팀이다(2026-12-19 사용자 결정 — 무관 팀은 같은 종목이면 추천).
 *   내 종목을 안 보낸 예전 화면은 콕 집은 포지션만 본다.
 * - 나이대: 팀이 나이대를 정했고 내 나이대를 알면, 그 안에 들어야 한다.
 * - 성별: 모집이 성별을 정했고 내 성별을 알면, 같아야 한다(2026-12-23 사용자 결정).
 * - 지역: 내 활동 지역(시/도)을 알면 팀이 그 시/도(하위 구/군 포함)에 있어야 한다(2026-12-21 사용자 결정 — 모르면 지역은 빼고 판단).
 */
export function matchesRecruitingPreference(
  team: { readonly sportId: string; readonly positions: readonly string[]; readonly ageGroups: readonly string[]; readonly gender: string | null; readonly inPreferredRegion: boolean },
  pref: RecruitingPreference,
): boolean {
  if (pref.regionKnown && !team.inPreferredRegion) return false;
  const positionOk = team.positions.length === 0
    ? pref.sportIds.has(team.sportId)
    : matchesPreferredPosition(team.positions, pref.positions) && (pref.sportIds.size === 0 || pref.sportIds.has(team.sportId));
  if (!positionOk) return false;
  if (team.gender && pref.gender && team.gender !== pref.gender) return false;
  return team.ageGroups.length === 0 || pref.ageGroup === undefined || team.ageGroups.includes(pref.ageGroup);
}

/**
 * 구하는 포지션 필터. 고른 포지션을 구하는 팀과 '포지션 무관' 팀이 남는다 — 무관 팀도 그 자리 선수를 받는다.
 * 필터가 비면 거르지 않는다.
 */
export function passesPositionFilter(positions: readonly string[], filter: ReadonlySet<string>): boolean {
  if (filter.size === 0) return true;
  return positions.length === 0 || positions.some((code) => filter.has(code));
}

/** 정렬 순서가 늘 같도록(커서가 흔들리지 않게) 마지막은 팀 id 로 가른다. */
export function compareRecruiting(sort: RecruitingSort, pref: RecruitingPreference) {
  const tie = (a: RecruitingCandidate, b: RecruitingCandidate) => (a.teamId < b.teamId ? -1 : a.teamId > b.teamId ? 1 : 0);
  if (sort === 'ending_soon') {
    return (a: RecruitingCandidate, b: RecruitingCandidate) => a.endsAt.getTime() - b.endsAt.getTime() || tie(a, b);
  }
  if (sort === 'recent') {
    return (a: RecruitingCandidate, b: RecruitingCandidate) => b.startedAt.getTime() - a.startedAt.getTime() || tie(a, b);
  }
  return (a: RecruitingCandidate, b: RecruitingCandidate) =>
    Number(matchesRecruitingPreference(b, pref)) - Number(matchesRecruitingPreference(a, pref))
    || Number(b.inPreferredRegion) - Number(a.inPreferredRegion)
    || b.activity - a.activity
    || b.startedAt.getTime() - a.startedAt.getTime()
    || tie(a, b);
}

/** 쉼표로 이어 받은 코드 목록 → 집합. 빈 칸은 버린다. */
export function parseCodeList(raw: string | undefined): Set<string> {
  if (!raw) return new Set();
  return new Set(raw.split(',').map((code) => code.trim()).filter((code) => code.length > 0));
}

/** 워커가 끝난 기간·팀 사정으로 닫는 모집을 늦게 발견했을 때, 이보다 오래된 기간 만료는 알리지 않는다(배포·장기 중단 뒤 몰아 보내지 않게). */
export const RECRUITMENT_CLOSE_NOTIFY_WINDOW_MS = 24 * 60 * 60 * 1000;

export type RecruitmentScanAction =
  | { kind: 'none' }
  | { kind: 'remind' }
  | { kind: 'close'; reason: Exclude<RecruitmentClosedReason, 'manual' | 'sport_changed'>; notify: boolean };

/**
 * 아직 닫히지 않은 모집 행을 워커가 어떻게 할지. 팀 사정(해체·가입 닫힘·정원 마감)이 기간 만료보다 앞선다 — 팀장에게
 * 알리는 이유가 "정원이 찼어요"여야 다시 켜려면 무엇을 바꿔야 하는지 안다. 해체된 팀은 이미 해체 알림을 받았으니 조용히 닫는다.
 */
export function recruitmentScanAction(
  row: { startedAt: Date; endsAt: Date; reminderSentAt: Date | null },
  team: RecruitmentTeamState,
  now: Date,
): RecruitmentScanAction {
  const lock = recruitmentLockReason(team);
  if (lock === 'TEAM_NOT_ACTIVE') return { kind: 'close', reason: 'team_archived', notify: false };
  if (lock === 'JOIN_CLOSED') return { kind: 'close', reason: 'join_closed', notify: true };
  if (lock === 'TEAM_FULL') return { kind: 'close', reason: 'team_full', notify: true };
  if (row.endsAt <= now) {
    return { kind: 'close', reason: 'expired', notify: now.getTime() - row.endsAt.getTime() <= RECRUITMENT_CLOSE_NOTIFY_WINDOW_MS };
  }
  // 마감 안내는 시작한 모집에만, 기간이 안내 시점(3일)보다 길 때만 보낸다 — 짧은 모집은 켜자마자 '곧 끝나요'가 오지 않게.
  if (
    row.reminderSentAt === null
    && row.startedAt <= now
    && row.endsAt.getTime() - row.startedAt.getTime() > RECRUITMENT_REMINDER_BEFORE_MS
    && row.endsAt.getTime() - now.getTime() <= RECRUITMENT_REMINDER_BEFORE_MS
  ) return { kind: 'remind' };
  return { kind: 'none' };
}

/** 끝남 알림 본문의 {reason}. */
export const RECRUITMENT_CLOSED_REASON_COPY: Record<'expired' | 'team_full' | 'join_closed', string> = {
  expired: '모집 기간이 끝났어요. 운영 메뉴에서 다시 시작할 수 있어요.',
  team_full: '정원이 다 차서 모집을 끝냈어요.',
  join_closed: '가입 신청을 닫아서 모집을 끝냈어요.',
};
