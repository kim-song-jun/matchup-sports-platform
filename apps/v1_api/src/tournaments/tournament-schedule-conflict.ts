import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

type Tx = Prisma.TransactionClient;

/** 운영자가 만든 경기장(구장)이 아니라 경기 장소를 적으면 자동 등록되는 경기장의 코드 접두사(`places/competition-field-place.ts`). */
const AUTO_PLACE_SCOPE_PREFIX = 'place-';
/** 이보다 오래전에 시작한 경기는 지금 잡는 경기와 겹치지 않는다고 본다(경기 길이의 상한). */
const LOOKBACK_MS = 12 * 60 * 60 * 1_000;
const KST_CLOCK = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

export type ScheduleWindow = { start: Date; end: Date };

/** 종료 시각을 모르는 경기(경기 설정이 없어 길이를 알 수 없는 경기)는 시작 순간만 차지하는 것으로 본다 — 길이를 지어내 연속 경기를 막지 않는다. */
export function fixtureWindow(startAt: Date, endAt: Date | null): ScheduleWindow {
  return { start: startAt, end: endAt ?? startAt };
}

/** [시작, 종료) 끼리 겹치는가 — 앞 경기가 끝나는 순간 다음 경기가 시작하는 것은 겹침이 아니다. 시작이 같으면 길이를 몰라도 겹친다. */
export function windowsOverlap(a: ScheduleWindow, b: ScheduleWindow): boolean {
  return a.start.getTime() === b.start.getTime()
    || (a.start.getTime() < b.end.getTime() && b.start.getTime() < a.end.getTime());
}

const clock = (date: Date) => KST_CLOCK.format(date);
const range = (window: ScheduleWindow) => window.start.getTime() === window.end.getTime() ? clock(window.start) : `${clock(window.start)}~${clock(window.end)}`;

/**
 * 같은 대회의 시간·구장 변경끼리 줄을 세운다 — 두 요청이 서로의 저장 전 값을 보고 둘 다 통과하는 일을 막는다.
 * **경기 행(게임) 잠금보다 먼저** 잡아야 한다: 여러 경기를 한 트랜잭션에서 고치는 일괄 배정이 "줄 → 경기" 순서로 잡으므로
 * 단건 수정이 "경기 → 줄" 순서로 잡으면 서로 기다리다 교착한다.
 */
export async function lockTournamentFixtureSchedule(tx: Tx, tournamentId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`fixture-schedule:${tournamentId}`}, 0))`;
}

/**
 * 경기 시간이나 구장을 정할 때 같은 시간대에 같은 팀이 두 경기를 하거나, 같은 구장에 두 경기가 잡히면 막는다.
 *
 * - 같은 팀: 시간이 겹치는 다른 경기에 같은 참가 팀이 있으면 항상 막는다. 한 팀이 동시에 두 경기를 할 수는 없다.
 * - 같은 구장: **운영자가 만든 구장**일 때만 막는다. 경기 장소를 적어서 자동으로 만들어진 경기장(`place-…`)은 한 시설을
 *   뜻하고 그 안에서 여러 경기가 동시에 열릴 수 있어서(구장 이름을 따로 안 쓴 대회) 막지 않는다.
 * - 시각이 없거나 팀이 아직 안 정해진 경기(진출 대기)는 비교할 것이 없으면 통과한다.
 *
 * 호출 전에 `lockTournamentFixtureSchedule` 을 잡아 둬야 한다.
 * 이미 겹쳐 저장된 대회도 다른 항목은 고칠 수 있어야 해서, 호출하는 쪽이 시간·구장·(시간을 바꾸는 경우의) 팀이
 * 실제로 바뀔 때만 부른다.
 */
export async function assertFixtureScheduleHasNoConflict(
  tx: Tx,
  input: { tournamentId: string; teamMatchId: string; startAt: Date; endAt: Date | null; fieldId: string | null; registrationIds: readonly string[] },
): Promise<void> {
  const court = input.fieldId === null
    ? null
    : await tx.v1TournamentField.findFirst({ where: { tournamentId: input.tournamentId, id: input.fieldId }, select: { id: true, name: true, scopeKey: true } });
  const checkedCourt = court !== null && !court.scopeKey.startsWith(AUTO_PLACE_SCOPE_PREFIX) ? court : null;
  if (checkedCourt === null && input.registrationIds.length === 0) return;

  const mine = fixtureWindow(input.startAt, input.endAt);
  const teamClause = input.registrationIds.length === 0
    ? []
    : [{ tournamentDetails: { is: { OR: [{ homeRegistrationId: { in: [...input.registrationIds] } }, { awayRegistrationId: { in: [...input.registrationIds] } }] } } }];
  const others = await tx.v1TeamMatch.findMany({
    where: {
      tournamentId: input.tournamentId,
      id: { not: input.teamMatchId },
      deletedAt: null,
      status: { notIn: ['cancelled', 'archived'] },
      startAt: { not: null, lte: mine.end, gt: new Date(mine.start.getTime() - LOOKBACK_MS) },
      tournamentDetails: { isNot: null },
      OR: [...(checkedCourt === null ? [] : [{ fieldId: checkedCourt.id }]), ...teamClause],
    },
    select: { title: true, startAt: true, endAt: true, fieldId: true, tournamentDetails: { select: { homeRegistrationId: true, awayRegistrationId: true } } },
  });

  for (const other of others) {
    if (other.startAt === null || !windowsOverlap(mine, fixtureWindow(other.startAt, other.endAt))) continue;
    const theirs = fixtureWindow(other.startAt, other.endAt);
    const sharedIds = [other.tournamentDetails?.homeRegistrationId, other.tournamentDetails?.awayRegistrationId]
      .filter((id): id is string => typeof id === 'string' && input.registrationIds.includes(id));
    if (sharedIds.length > 0) {
      const team = await tx.v1TournamentRegistration.findFirst({ where: { id: sharedIds[0] }, select: { team: { select: { name: true } } } });
      throw new ConflictException({
        code: 'FIXTURE_SCHEDULE_TEAM_CONFLICT',
        message: `${team?.team.name ?? '이 팀'}은(는) 같은 시간대(${range(theirs)})에 다른 경기(${other.title})가 있어요. 한 팀이 동시에 두 경기를 할 수 없어요. 시간을 바꿔 주세요.`,
      });
    }
    if (checkedCourt !== null && other.fieldId === checkedCourt.id) {
      throw new ConflictException({
        code: 'FIXTURE_SCHEDULE_FIELD_CONFLICT',
        message: `${checkedCourt.name}에는 같은 시간대(${range(theirs)})에 이미 다른 경기(${other.title})가 있어요. 시간이나 구장을 바꿔 주세요.`,
      });
    }
  }
}
