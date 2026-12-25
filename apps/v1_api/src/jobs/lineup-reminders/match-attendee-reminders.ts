import type { Prisma } from '@prisma/client';
import { formatKstMonthDayTime } from '../../common/kst-datetime';
import { kstMidnight } from '../../common/quiet-hours';
import { matchApiStatus, matchHostParticipates, matchParticipantCount } from '../../matches/match-list-group';
import { notificationCopyFor } from '../../notifications/notifications.service';
import type { ReminderRow } from './game-attendee-reminders';

type Tx = Prisma.TransactionClient;

/** 전날 알림을 받는 개인 매치 한 건 — `userIds` 는 호스트와 확정 참가자다. */
export interface MatchReminderTarget {
  readonly matchId: string;
  readonly title: string;
  readonly placeName: string;
  readonly startAt: Date;
  readonly userIds: ReadonlySet<string>;
}

/**
 * 내일(KST) 시작하는 개인 매치와 받을 사람. 취소·종료·보관·삭제된 매치와 보류(`on_hold` — 마감이 지났는데 인원이 모자라
 * 호스트가 진행을 확정하지 않은 매치)는 뺀다 — 열릴지 모르는 매치에 "내일 매치가 있어요"를 보내지 않는다. 호스트가 진행을 확정하면
 * 다음 스캔부터 대상이다. 보류 판정은 화면·API 와 같은 `matchApiStatus` 다.
 * 받을 사람은 호스트(본인이 뛰지 않아 참가 행이 없어도 포함)와 확정(active) 참가자다 — 신청 대기·거절·철회·내보냄·노쇼는 참가 행이 active 가 아니다.
 * 호출자가 하루 창으로만 부르므로 건수 상한을 두지 않는다 — 상한을 두면 초과분 매치의 알림이 조용히 빠진다.
 */
export async function loadMatchReminderTargets(tx: Tx, now: Date): Promise<MatchReminderTarget[]> {
  const matches = await tx.v1Match.findMany({
    where: {
      deletedAt: null,
      status: { in: ['recruiting', 'closed'] },
      startAt: { gte: kstMidnight(now, 1), lt: kstMidnight(now, 2) },
    },
    select: {
      id: true,
      title: true,
      placeName: true,
      status: true,
      startAt: true,
      endAt: true,
      deadlineAt: true,
      maxParticipants: true,
      proceedConfirmedAt: true,
      hostUserId: true,
      participants: { select: { userId: true, role: true, status: true } },
    },
    orderBy: { startAt: 'asc' },
  });
  return matches
    .filter((match) => matchApiStatus(match, matchParticipantCount(match.participants, true), matchHostParticipates(match.participants) ? 1 : 0, now) !== 'on_hold')
    .map((match) => ({
      matchId: match.id,
      title: match.title,
      placeName: match.placeName,
      startAt: match.startAt,
      userIds: new Set([
        match.hostUserId,
        ...match.participants.filter((participant) => participant.role === 'participant' && participant.status === 'active').map((participant) => participant.userId),
      ]),
    }));
}

/**
 * 전날 알림 행. 제목·본문에 시각이 박히므로 멱등 키에 시작 시각을 넣는다 — 매치를 옮기면 새 시각으로 다시 보낸다.
 * 본문은 매치 제목에 장소를 붙인다(장소가 비어 있으면 제목만).
 */
export function buildMatchDayBeforeRows(target: MatchReminderTarget): ReminderRow[] {
  const place = target.placeName.trim();
  const copy = notificationCopyFor('match_day_before_reminder', 'match', target.matchId, {
    matchup: place === '' ? target.title : `${target.title} · ${place}`,
  });
  return [...target.userIds].map((userId) => ({
    userId,
    targetType: 'match',
    targetId: target.matchId,
    title: `${formatKstMonthDayTime(target.startAt)} ${copy.title}`,
    body: copy.defaultBody,
    deepLink: copy.deepLink,
    businessKey: `match-day-before:${target.matchId}:${target.startAt.getTime()}:${userId}`,
    alimtalk: {
      template: 'day_before',
      prefField: 'matchEnabled',
      match: target.title,
      when: formatKstMonthDayTime(target.startAt),
      place: place === '' ? null : place,
    },
  }));
}

/** 이번 스캔에서 보낼 개인 매치 전날 알림 — 내일(KST) 매치의 호스트와 확정 참가자. */
export async function collectMatchDayBeforeRows(tx: Tx, now: Date): Promise<ReminderRow[]> {
  return (await loadMatchReminderTargets(tx, now)).flatMap(buildMatchDayBeforeRows);
}
