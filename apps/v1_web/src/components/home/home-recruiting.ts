import { toKstDateString } from '@/lib/kst-calendar';
import { resolveTournamentRegistrationBlock } from '@/lib/tournament-registration-availability';
import type { V1TournamentListItem } from '@/types/api';

/**
 * 홈 상단 배너에 올릴 수 있나 — **지금 신청할 수 있고(상태·마감·정원) 아직 시작 전**인 대회·리그.
 */
export function isRecruitingNow(item: V1TournamentListItem, now: number): boolean {
  const deadline = item.registrationDeadlineAt ? new Date(item.registrationDeadlineAt).getTime() : null;
  const scheduledAt = item.scheduledAt ? new Date(item.scheduledAt).getTime() : null;
  const registrationBlocked = item.teamCount === undefined
    // 목록의 정규 리그는 정원 필드가 없다. 숫자를 채우지 않고 리그의 마감 게이트만 적용한다.
    ? item.kind !== 'regular_league' || deadline === null || !Number.isFinite(deadline) || deadline < now
    : resolveTournamentRegistrationBlock({ ...item, teamCount: item.teamCount }, new Date(now)) !== null;
  // 캠페인 링크는 일반 신청 게이트보다 엄격하다: 마감 순간부터 접수를 닫는다.
  const campaignBlocked = Boolean(item.campaignSlug)
    && deadline !== null && (!Number.isFinite(deadline) || deadline <= now);
  const started = scheduledAt !== null && scheduledAt <= now;
  return !registrationBlocked && !campaignBlocked && !started;
}

export type CompetitionEvent = { day: string; kind: 'cup' | 'league' | 'deadline'; item: V1TournamentListItem };

export const COMPETITION_EVENT_LABEL = { cup: '대회 날', league: '리그 시작', deadline: '신청 마감' } as const;

/** 신청 받는 대회·리그의 일정 — 대회 날·리그 시작일·신청 마감일. */
export function competitionEvents(items: V1TournamentListItem[]): CompetitionEvent[] {
  return items.flatMap((item): CompetitionEvent[] => [
    ...(item.scheduledAt ? [{ day: toKstDateString(new Date(item.scheduledAt)), kind: item.kind === 'regular_league' ? 'league' as const : 'cup' as const, item }] : []),
    ...(item.registrationDeadlineAt ? [{ day: toKstDateString(new Date(item.registrationDeadlineAt)), kind: 'deadline' as const, item }] : []),
  ]);
}

/** 한 대회는 한 번만 — 같은 날에 시작과 마감이 겹치면 앞의 것을 남긴다. */
export function onePerCompetition(events: CompetitionEvent[]): CompetitionEvent[] {
  return events.filter((event, index) => events.findIndex((other) => other.item.id === event.item.id) === index);
}

/** 고른 날에 걸린 대회만 — 날짜가 안 정해진 대회는 어느 날에도 나오지 않는다. */
export function competitionsOn(events: CompetitionEvent[], date: string): CompetitionEvent[] {
  return onePerCompetition(events.filter((event) => event.day === date));
}
