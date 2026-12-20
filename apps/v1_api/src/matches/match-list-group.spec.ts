import {
  LIST_GROUP_PARTICIPANT_STATUSES,
  matchApiStatus,
  matchHostParticipates,
  matchListGroup,
  matchParticipantCount,
  type MatchStatusFields,
  tallyParticipantsByMatch,
} from './match-list-group';

const AT = new Date('2026-10-21T12:00:00.000Z');
const HOUR = 60 * 60 * 1000;
const at = (offsetMs: number) => new Date(AT.getTime() + offsetMs);
type Participant = { role: 'host' | 'participant'; status: 'active' | 'removed' | 'cancelled' | 'no_show' | 'completed' };
const host: Participant = { role: 'host', status: 'active' };
const player: Participant = { role: 'participant', status: 'active' };

type Fixture = MatchStatusFields & { participants: readonly Participant[] };

function match(overrides: Partial<Fixture> = {}): Fixture {
  return {
    status: 'recruiting',
    startAt: at(24 * HOUR),
    endAt: at(26 * HOUR),
    deadlineAt: at(12 * HOUR),
    maxParticipants: 4,
    proceedConfirmedAt: null,
    participants: [host, player],
    ...overrides,
  };
}

/** What `v1MatchParticipant.groupBy({ by: ['matchId','status','role'], where: { status: { in } } })` returns for one match. */
function groupByRows(matchId: string, participants: readonly Participant[]) {
  const counts = new Map<string, { matchId: string; status: Participant['status']; role: Participant['role']; _count: { _all: number } }>();
  for (const participant of participants) {
    if (!(LIST_GROUP_PARTICIPANT_STATUSES as readonly string[]).includes(participant.status)) continue;
    const key = `${participant.status}|${participant.role}`;
    const row = counts.get(key) ?? { matchId, status: participant.status, role: participant.role, _count: { _all: 0 } };
    row._count._all += 1;
    counts.set(key, row);
  }
  return [...counts.values()];
}

const groupOf = (value: Fixture, when = AT) => matchListGroup(value, tallyParticipantsByMatch(groupByRows('m', value.participants)).get('m'), when);

/** The pre-groupBy rule, computed from every participant row (kept as the reference the tally must match). */
function legacyGroup(value: Fixture, when: Date) {
  const status = matchApiStatus(value, matchParticipantCount(value.participants, true), matchHostParticipates(value.participants) ? 1 : 0, when);
  if (status === 'in_progress') return 'live';
  if (status === 'scheduled') return 'scheduled';
  if (status === 'recruiting') {
    if (matchParticipantCount(value.participants) >= value.maxParticipants) return 'scheduled';
    return value.deadlineAt !== null && value.deadlineAt <= when ? 'closed' : 'open';
  }
  if ((status === 'on_hold' || status === 'closed') && value.startAt > when) return 'closed';
  return 'ended';
}

describe('matchListGroup — 개인 매치 공개 목록 묶음', () => {
  it.each([
    ['모집 중 · 정원 남음 · 마감 전', match(), 'open'],
    ['정원이 참', match({ participants: [host, player, player, player] }), 'scheduled'],
    ['주최자가 진행을 확정', match({ proceedConfirmedAt: at(-HOUR) }), 'scheduled'],
    ['마감이 지났는데 인원 부족(보류)', match({ deadlineAt: at(-HOUR) }), 'closed'],
    ['직접 마감', match({ status: 'closed' }), 'closed'],
    ['경기 중', match({ startAt: at(-HOUR), endAt: at(HOUR), proceedConfirmedAt: at(-2 * HOUR) }), 'live'],
    ['종료 시각이 지나 종료 확인 중', match({ startAt: at(-3 * HOUR), endAt: at(-HOUR), proceedConfirmedAt: at(-4 * HOUR) }), 'ended'],
    ['완료', match({ status: 'completed', startAt: at(-48 * HOUR) }), 'ended'],
    ['시작이 지나도록 인원이 모자라 열리지 못함', match({ startAt: at(-HOUR), endAt: at(HOUR) }), 'ended'],
  ] as const)('%s → %s', (_, value, expected) => {
    expect(groupOf(value)).toBe(expected);
  });

  it('노쇼는 진행 판정에는 세지만 정원 판정에는 세지 않는다(카드와 같은 기준)', () => {
    const withNoShow = match({ participants: [host, player, player, { role: 'participant', status: 'no_show' }] });
    expect(groupOf(withNoShow)).toBe('open');
  });

  it('참가자가 없는 매치(groupBy 행 없음)도 묶음을 정한다', () => {
    expect(matchListGroup(match(), undefined, AT)).toBe('open');
  });

  it('상태·역할별 건수로 정한 묶음은 참가자 행 전체로 정하던 묶음과 모든 조합에서 같다', () => {
    const statuses: Participant['status'][] = ['active', 'removed', 'cancelled', 'no_show', 'completed'];
    const roles: Participant['role'][] = ['host', 'participant'];
    const shapes: Array<Partial<Fixture>> = [
      {},
      { proceedConfirmedAt: at(-HOUR) },
      { deadlineAt: at(-HOUR) },
      { deadlineAt: null },
      { status: 'closed' },
      { startAt: at(-HOUR), endAt: at(HOUR) },
      { startAt: at(-HOUR), endAt: at(HOUR), proceedConfirmedAt: at(-2 * HOUR) },
      { startAt: at(-3 * HOUR), endAt: null },
      { status: 'completed', startAt: at(-48 * HOUR) },
    ];
    // Deterministic pseudo-random participant mixes (LCG) so failures are reproducible.
    let seed = 7;
    const next = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31);
    let compared = 0;
    for (const shape of shapes) {
      for (let size = 0; size <= 7; size += 1) {
        for (let trial = 0; trial < 12; trial += 1) {
          const participants = Array.from({ length: size }, () => ({ role: roles[next() % 2], status: statuses[next() % 5] }));
          const value = match({ ...shape, maxParticipants: 1 + (next() % 5), participants });
          expect([value, groupOf(value)]).toEqual([value, legacyGroup(value, AT)]);
          compared += 1;
        }
      }
    }
    expect(compared).toBe(shapes.length * 8 * 12);
  });
});
