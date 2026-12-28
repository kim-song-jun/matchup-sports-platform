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
