import { buildMatchDayBeforeRows, collectMatchDayBeforeRows, type MatchReminderTarget } from './match-attendee-reminders';

// 지금 = KST 8/27 (목) 11:00. 내일 = KST 8/28 (금).
const NOW = new Date('2026-08-27T02:00:00Z');
const TOMORROW_EVENING = new Date('2026-08-28T10:00:00Z'); // KST 8/28 (금) 19:00

type ParticipantRow = { userId: string; role: 'host' | 'participant'; status: 'active' | 'cancelled' | 'removed' | 'no_show' | 'completed' };
type MatchRow = {
  id: string;
  hostUserId: string;
  title: string;
  placeName: string;
  startAt: Date;
  endAt: Date | null;
  deadlineAt: Date | null;
  maxParticipants: number;
  proceedConfirmedAt: Date | null;
  status: 'recruiting' | 'closed' | 'cancelled' | 'completed' | 'archived';
  deletedAt: Date | null;
  participants: ParticipantRow[];
};

function matchRow(overrides: Partial<MatchRow> = {}): MatchRow {
  return {
    id: 'match-1',
    hostUserId: 'host-1',
    title: '금요일 저녁 풋살 5:5',
    placeName: '망원 유수지 풋살장',
    startAt: TOMORROW_EVENING,
    endAt: null,
    deadlineAt: null,
    maxParticipants: 10,
    proceedConfirmedAt: null,
    status: 'recruiting',
    deletedAt: null,
    participants: [],
    ...overrides,
  };
}

type MatchQuery = {
  where: {
    deletedAt?: null;
    status?: { in: string[] };
    startAt: { gte?: Date; lt?: Date };
  };
  select: { participants?: { where?: { role?: string; status?: string } } };
};

/** `v1Match.findMany` 가 받은 where 를 그대로 해석한다 — 쿼리가 조건을 빠뜨리면 행이 새어 나와 테스트가 깨진다. */
function fakeTx(rows: MatchRow[]) {
  const findMany = jest.fn(({ where, select }: MatchQuery) => {
    const participantFilter = select.participants?.where ?? {};
    return Promise.resolve(
      rows
        .filter((row) => where.deletedAt !== null || row.deletedAt === null)
        .filter((row) => where.status === undefined || where.status.in.includes(row.status))
        .filter((row) => (where.startAt.gte === undefined || row.startAt >= where.startAt.gte) && (where.startAt.lt === undefined || row.startAt < where.startAt.lt))
        .map((row) => ({
          ...row,
          participants: row.participants.filter(
            (participant) =>
              (participantFilter.role === undefined || participant.role === participantFilter.role) &&
              (participantFilter.status === undefined || participant.status === participantFilter.status),
          ),
        })),
    );
  });
  return { v1Match: { findMany } };
}

async function collect(rows: MatchRow[], now = NOW) {
  return collectMatchDayBeforeRows(fakeTx(rows) as never, now);
}

describe('collectMatchDayBeforeRows — 어떤 매치가 대상인가', () => {
  it('내일(KST) 시작하는 매치만 대상이다 — 오늘·모레 매치는 대조군으로 빠진다', async () => {
    const rows = await collect([
      matchRow({ id: 'today', startAt: new Date('2026-08-27T10:00:00Z') }),
      matchRow({ id: 'tomorrow-first-minute', startAt: new Date('2026-08-27T15:00:00Z') }), // KST 8/28 00:00
      matchRow({ id: 'tomorrow-last-minute', startAt: new Date('2026-08-28T14:59:00Z') }), // KST 8/28 23:59
      matchRow({ id: 'day-after', startAt: new Date('2026-08-28T15:00:00Z') }), // KST 8/29 00:00
    ]);

    expect(rows.map((row) => row.targetId)).toEqual(['tomorrow-first-minute', 'tomorrow-last-minute']);
  });

  it('취소·종료·보관·삭제된 매치에는 보내지 않고, 모집 중·마감된 매치에는 보낸다', async () => {
    const rows = await collect([
      matchRow({ id: 'recruiting', status: 'recruiting' }),
      matchRow({ id: 'closed', status: 'closed' }),
      matchRow({ id: 'cancelled', status: 'cancelled' }),
      matchRow({ id: 'completed', status: 'completed' }),
      matchRow({ id: 'archived', status: 'archived' }),
      matchRow({ id: 'deleted', deletedAt: new Date('2026-08-26T00:00:00Z') }),
    ]);

    expect(rows.map((row) => row.targetId).sort()).toEqual(['closed', 'recruiting']);
  });
});

describe('collectMatchDayBeforeRows — 보류(on_hold) 매치', () => {
  const DEADLINE_PASSED = new Date('2026-08-26T09:00:00Z');
  const players = (count: number): ParticipantRow[] =>
    Array.from({ length: count }, (_, index) => ({ userId: `player-${index + 1}`, role: 'participant' as const, status: 'active' as const }));
  const hostRow: ParticipantRow = { userId: 'host-1', role: 'host', status: 'active' };

  it('마감이 지났는데 인원이 모자라 진행이 정해지지 않은 매치에는 보내지 않는다', async () => {
    const rows = await collect([matchRow({ deadlineAt: DEADLINE_PASSED, maxParticipants: 10, participants: [hostRow, ...players(2)] })]);
    expect(rows).toEqual([]);
  });

  it('마감이 지났고 확정 참가자가 호스트뿐이어도 보류라 보내지 않는다', async () => {
    expect(await collect([matchRow({ deadlineAt: DEADLINE_PASSED, participants: [hostRow] })])).toEqual([]);
    expect(await collect([matchRow({ deadlineAt: DEADLINE_PASSED, participants: [] })])).toEqual([]);
  });

  it('같은 조건에서 호스트가 진행을 확정했거나 정원이 찼으면 보낸다', async () => {
    const confirmed = await collect([
      matchRow({ id: 'confirmed', deadlineAt: DEADLINE_PASSED, proceedConfirmedAt: new Date('2026-08-27T01:00:00Z'), status: 'closed', participants: [hostRow, ...players(2)] }),
      matchRow({ id: 'full', deadlineAt: DEADLINE_PASSED, maxParticipants: 3, status: 'closed', participants: [hostRow, ...players(2)] }),
    ]);
    expect([...new Set(confirmed.map((row) => row.targetId))].sort()).toEqual(['confirmed', 'full']);
  });

  it('마감 전이면 인원이 모자라도 보류가 아니라 보낸다', async () => {
    const rows = await collect([matchRow({ deadlineAt: new Date('2026-08-28T01:00:00Z'), participants: [hostRow, ...players(2)] })]);
    expect(rows.map((row) => row.userId).sort()).toEqual(['host-1', 'player-1', 'player-2']);
  });
});

describe('collectMatchDayBeforeRows — 누가 받는가', () => {
  it('호스트와 확정(active) 참가자가 받는다 — 취소·내보냄·노쇼 참가자는 받지 않는다', async () => {
    const rows = await collect([
      matchRow({
        participants: [
          { userId: 'host-1', role: 'host', status: 'active' },
          { userId: 'player-active', role: 'participant', status: 'active' },
          { userId: 'player-cancelled', role: 'participant', status: 'cancelled' },
          { userId: 'player-removed', role: 'participant', status: 'removed' },
          { userId: 'player-no-show', role: 'participant', status: 'no_show' },
        ],
      }),
    ]);

    expect(rows.map((row) => row.userId).sort()).toEqual(['host-1', 'player-active']);
  });

  it('호스트가 직접 뛰지 않아 참가 행이 없어도 호스트는 받고, 참가 행이 있어도 한 번만 받는다', async () => {
    const notPlaying = await collect([matchRow({ participants: [{ userId: 'player-1', role: 'participant', status: 'active' }] })]);
    expect(notPlaying.map((row) => row.userId).sort()).toEqual(['host-1', 'player-1']);

    const playing = await collect([matchRow({ participants: [{ userId: 'host-1', role: 'host', status: 'active' }] })]);
    expect(playing.map((row) => row.userId)).toEqual(['host-1']);
  });

  it('한 사람이 한 매치는 호스트로, 다른 매치는 참가자로 있으면 매치마다 한 건씩 받는다', async () => {
    const rows = await collect([
      matchRow({ id: 'match-a', hostUserId: 'user-1' }),
      matchRow({ id: 'match-b', hostUserId: 'host-2', participants: [{ userId: 'user-1', role: 'participant', status: 'active' }] }),
    ]);

    expect(rows.filter((row) => row.userId === 'user-1').map((row) => row.targetId).sort()).toEqual(['match-a', 'match-b']);
  });
});

describe('buildMatchDayBeforeRows — 문구와 멱등 키', () => {
  function target(overrides: Partial<MatchReminderTarget> = {}): MatchReminderTarget {
    return {
      matchId: 'match-1',
      title: '금요일 저녁 풋살 5:5',
      placeName: '망원 유수지 풋살장',
      startAt: TOMORROW_EVENING,
      userIds: new Set(['host-1', 'player-1']),
      ...overrides,
    };
  }

  it('제목에 날짜·시각을, 본문에 매치 제목과 장소를 싣고 매치 상세로 보낸다', () => {
    const [row] = buildMatchDayBeforeRows(target());

    expect(row).toEqual({
      userId: 'host-1',
      targetType: 'match',
      targetId: 'match-1',
      title: '8/28 (금) 19:00 매치가 있어요',
      body: '금요일 저녁 풋살 5:5 · 망원 유수지 풋살장',
      deepLink: '/matches/match-1',
      businessKey: `match-day-before:match-1:${TOMORROW_EVENING.getTime()}:host-1`,
      alimtalk: {
        template: 'day_before',
        prefField: 'matchEnabled',
        match: '금요일 저녁 풋살 5:5',
        when: '8/28 (금) 19:00',
        place: '망원 유수지 풋살장',
      },
    });
  });

  it.each([
    ['장소가 비어 있으면', ''],
    ['장소가 공백뿐이면', '   '],
  ])('%s 본문은 매치 제목만이다', (_label, placeName) => {
    const [row] = buildMatchDayBeforeRows(target({ placeName }));
    expect(row?.body).toBe('금요일 저녁 풋살 5:5');
    expect(row?.alimtalk?.place).toBeNull();
  });

  it('같은 일정이면 같은 키, 시각을 옮기면 새 키라 새 시각으로 다시 보낸다', () => {
    const keysOf = (startAt: Date) => buildMatchDayBeforeRows(target({ startAt })).map((row) => row.businessKey);
    const moved = new Date(TOMORROW_EVENING.getTime() + 60 * 60 * 1000);

    expect(keysOf(TOMORROW_EVENING)).toEqual(keysOf(TOMORROW_EVENING));
    expect(keysOf(moved).some((key) => keysOf(TOMORROW_EVENING).includes(key))).toBe(false);
  });

  it('매치 제목에 중괄호가 있어도 문구 자리 치환에 먹히지 않는다', () => {
    const [row] = buildMatchDayBeforeRows(target({ title: '{team} 5:5', placeName: '' }));
    expect(row?.body).toBe('{team} 5:5');
  });
});
