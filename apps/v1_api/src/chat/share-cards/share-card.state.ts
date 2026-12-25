import type { V1ScheduleState } from '@prisma/client';
import { matchApiStatus, MatchParticipantTally, MatchStatusFields } from '../../matches/match-list-group';
import { TeamMatchListGroupRow, teamMatchListGroup } from '../../team-matches/team-match-list-group';
import type { ChatShareLiveState } from './share-card.types';

const DAY_MS = 24 * 60 * 60 * 1000;
/** 남은 자리가 이만큼 이하이거나 마감이 하루 안이면 「마감 임박」으로 보인다. */
const CLOSING_SOON_SLOTS = 2;

function closesSoon(deadlineAt: Date | null, now: Date): boolean {
  return deadlineAt !== null && deadlineAt > now && deadlineAt.getTime() - now.getTime() <= DAY_MS;
}

/** 신청을 받는 중인 카드의 상태 — 자리가 거의 남지 않았거나 마감이 가까우면 `closing_soon`. */
export function openShareState(slotsLeft: number | null, deadlineAt: Date | null, now: Date): ChatShareLiveState {
  const fewSlots = slotsLeft !== null && slotsLeft <= CLOSING_SOON_SLOTS;
  return fewSlots || closesSoon(deadlineAt, now) ? 'closing_soon' : 'open';
}

type MatchCardRow = MatchStatusFields;

/**
 * 개인 매치 카드의 상태. 공개 목록의 묶음 기준(`matchApiStatus`)을 그대로 쓰되, 정원이 찬 모집 중 매치는 목록처럼 「경기 예정」이
 * 아니라 「마감」으로 둔다 — 카드에서 신청하러 갈 곳이 없다.
 */
export function matchShareState(row: MatchCardRow, tally: MatchParticipantTally, now: Date): ChatShareLiveState {
  const status = matchApiStatus(row, tally.counted + tally.noShow, tally.hostCounted ? 1 : 0, now);
  switch (status) {
    case 'cancelled':
      return 'cancelled';
    case 'in_progress':
      return 'live';
    case 'scheduled':
      return 'scheduled';
    case 'completion_pending':
    case 'completed':
    case 'archived':
      return 'ended';
    case 'recruiting':
      return tally.counted >= row.maxParticipants ? 'closed' : openShareState(row.maxParticipants - tally.counted, row.deadlineAt, now);
    default:
      // closed · on_hold: 시작 전이면 신청 마감, 시작이 지났으면 열리지 못한 채 끝난 매치.
      return row.startAt > now ? 'closed' : 'ended';
  }
}

/** 친선 팀 매치 카드의 상태. 공개 목록의 묶음 기준(`teamMatchListGroup`)을 그대로 쓴다. */
export function teamMatchShareState(row: TeamMatchListGroupRow, now: Date): ChatShareLiveState {
  switch (teamMatchListGroup(row, now)) {
    case 'live':
      return 'live';
    case 'open':
      return openShareState(null, row.deadlineAt, now);
    case 'closed':
      return 'closed';
    case 'ended':
      return 'ended';
    case 'scheduled':
      return 'matched';
    case 'unscheduled':
      return 'scheduled';
  }
}

/** 팀 일정 카드의 상태. 끝난 일정도 완료 처리 전까지는 `SCHEDULED` 로 남으므로 종료 시각까지 본다(내 일정의 「지난」 묶음과 같은 경계). */
export function scheduleShareState(row: { state: V1ScheduleState; endAt: Date }, now: Date): ChatShareLiveState {
  if (row.state === 'CANCELLED') return 'cancelled';
  return row.state === 'COMPLETED' || row.endAt <= now ? 'ended' : 'scheduled';
}
