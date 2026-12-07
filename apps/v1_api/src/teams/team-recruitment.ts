/**
 * 팀원 모집(2026-12-07 기획)의 규칙 — DB 를 읽지 않는 순수 함수만 둔다. 서비스(team-recruitment.service.ts)·팀 목록
 * 응답(teams.service.ts)·워커 스캔(jobs/team-recruitment)이 같은 판정을 쓰도록 한곳에 모았다.
 */

/** 켜거나 연장하면 이만큼 뒤에 끝난다. */
export const RECRUITMENT_DURATION_MS = 30 * 24 * 60 * 60 * 1000;
/** 끝나기 이만큼 전에 팀장·매니저에게 연장 알림을 보낸다. */
export const RECRUITMENT_REMINDER_BEFORE_MS = 3 * 24 * 60 * 60 * 1000;
/** 끈 지 이 시간 안에 다시 켜면 같은 모집으로 보고 처음 켠 날(startedAt)을 이어 쓴다. */
export const RECRUITMENT_RESUME_WINDOW_MS = 24 * 60 * 60 * 1000;
export const RECRUITMENT_MESSAGE_MAX_LENGTH = 40;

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

/** 지금 방문자에게 '모집 중'으로 보이는가 — 끄지 않았고, 기간이 남았고, 팀이 가입을 받을 수 있다. */
export function isRecruitmentOpen(row: RecruitmentRow | null | undefined, team: RecruitmentTeamState, now: Date): boolean {
  if (!row) return false;
  return row.closedAt === null && row.endsAt > now && recruitmentLockReason(team) === null;
}

/** 팀 목록·상세 응답의 `recruitment`. 모집 중이 아니면 null 이다. */
export function recruitmentSummary(row: RecruitmentRow | null | undefined, team: RecruitmentTeamState, now: Date) {
  if (!row || !isRecruitmentOpen(row, team, now)) return null;
  return {
    positions: [...row.positions],
    message: row.message,
    startedAt: row.startedAt.toISOString(),
    endsAt: row.endsAt.toISOString(),
  };
}

/**
 * 다시 켤 때의 처음 켠 날. 지난 모집을 끈(또는 끝난) 지 24시간이 안 됐으면 그 날짜를 이어 쓰고, 아니면 새 모집이다.
 * 끝난 시각은 직접 끈 시각(closedAt) 또는 기간이 끝난 시각(endsAt) 중 이른 쪽이다 — 워커가 늦게 닫아도 기준이 밀리지 않는다.
 */
export function nextStartedAt(previous: RecruitmentRow | null | undefined, now: Date): Date {
  if (!previous) return now;
  const endedAt = previous.closedAt !== null && previous.closedAt < previous.endsAt ? previous.closedAt : previous.endsAt;
  return now.getTime() - endedAt.getTime() < RECRUITMENT_RESUME_WINDOW_MS ? previous.startedAt : now;
}

export function recruitmentEndsAt(now: Date): Date {
  return new Date(now.getTime() + RECRUITMENT_DURATION_MS);
}

/**
 * 한 줄 소개 정리 — 앞뒤 공백을 걷고 비면 null. 줄바꿈은 받지 않는다(카드 한 줄에 들어가는 문구다).
 * 반환이 string 이 아니면 그 이유(오류 문구)다.
 */
export function normalizeRecruitmentMessage(raw: string | null | undefined): { ok: true; value: string | null } | { ok: false; reason: string } {
  if (raw === null || raw === undefined) return { ok: true, value: null };
  const trimmed = raw.trim();
  if (trimmed.length === 0) return { ok: true, value: null };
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

/** 모집 목록 정렬. 기본은 내 포지션 먼저. */
export type RecruitingSort = 'my_position' | 'ending_soon' | 'recent';

export interface RecruitingCandidate {
  readonly teamId: string;
  readonly positions: readonly string[];
  readonly startedAt: Date;
  readonly endsAt: Date;
  readonly inPreferredRegion: boolean;
}

/** 내 포지션(종목별 주 포지션 코드 묶음 — 종목끼리 코드가 겹치지 않는다)을 이 팀이 콕 집어 구하는가. '무관' 팀은 아니다. */
export function matchesPreferredPosition(positions: readonly string[], preferPositions: ReadonlySet<string>): boolean {
  return positions.some((code) => preferPositions.has(code));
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
export function compareRecruiting(sort: RecruitingSort, preferPositions: ReadonlySet<string>) {
  const tie = (a: RecruitingCandidate, b: RecruitingCandidate) => (a.teamId < b.teamId ? -1 : a.teamId > b.teamId ? 1 : 0);
  if (sort === 'ending_soon') {
    return (a: RecruitingCandidate, b: RecruitingCandidate) => a.endsAt.getTime() - b.endsAt.getTime() || tie(a, b);
  }
  if (sort === 'recent') {
    return (a: RecruitingCandidate, b: RecruitingCandidate) => b.startedAt.getTime() - a.startedAt.getTime() || tie(a, b);
  }
  return (a: RecruitingCandidate, b: RecruitingCandidate) =>
    Number(matchesPreferredPosition(b.positions, preferPositions)) - Number(matchesPreferredPosition(a.positions, preferPositions))
    || Number(b.inPreferredRegion) - Number(a.inPreferredRegion)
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
  row: { endsAt: Date; reminderSentAt: Date | null },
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
  if (row.reminderSentAt === null && row.endsAt.getTime() - now.getTime() <= RECRUITMENT_REMINDER_BEFORE_MS) return { kind: 'remind' };
  return { kind: 'none' };
}

/** 끝남 알림 본문의 {reason}. */
export const RECRUITMENT_CLOSED_REASON_COPY: Record<'expired' | 'team_full' | 'join_closed', string> = {
  expired: '30일이 지나 모집이 끝났어요. 운영 메뉴에서 다시 시작할 수 있어요.',
  team_full: '정원이 다 차서 모집을 끝냈어요.',
  join_closed: '가입 신청을 닫아서 모집을 끝냈어요.',
};
