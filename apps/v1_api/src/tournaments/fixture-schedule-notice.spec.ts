import { V1CompetitionKind } from '@prisma/client';
import { notificationInserts } from '../../test/helpers/notification-insert-store';
import {
  buildNoticesByUser,
  deliverFixtureScheduleNoticesInTx,
  captureCompetitionScheduleAfter,
  captureCompetitionScheduleBefore,
  captureFixtureScheduleAfter,
  captureFixtureScheduleBefore,
  fixtureScheduleMatchup,
  noticeRecipientsByTeam,
  notifyFixtureSchedule,
  planFixtureScheduleEntries,
  sendFixtureScheduleNotices,
  type FixtureScheduleBefore,
  type FixtureScheduleSnapshot,
} from './fixture-schedule-notice';

const NOW = new Date('2026-12-01T00:00:00Z');
const at = (iso: string) => new Date(iso);

function fixture(id: string, overrides: Partial<FixtureScheduleSnapshot> = {}): FixtureScheduleSnapshot {
  return {
    id,
    startAt: at('2026-12-10T10:00:00Z'),
    placeName: '상암구장',
    updatedAt: at('2026-11-30T00:00:00Z'),
    hostTeamId: 'team-a',
    hostTeamName: '마포 FC',
    awayTeamId: 'team-b',
    awayTeamName: '합정 유나이티드',
    ...overrides,
  };
}

const beforeOf = (...fixtures: FixtureScheduleSnapshot[]): Map<string, FixtureScheduleBefore> =>
  new Map(fixtures.map((row) => [row.id, row]));

describe('planFixtureScheduleEntries', () => {
  it('이전 값이 없으면 새 경기다 — 양 팀이 각자 상대 이름을 받고, 시각이 없거나 이미 지난 경기는 알릴 일정이 아니다', () => {
    const entries = planFixtureScheduleEntries({
      after: [
        fixture('f-new'),
        fixture('f-untimed', { startAt: null }),
        fixture('f-past', { startAt: at('2026-11-20T10:00:00Z') }),
      ],
      now: NOW,
    });

    expect(entries.get('team-a')).toEqual([expect.objectContaining({ fixtureId: 'f-new', opponentName: '합정 유나이티드', wasScheduled: false })]);
    expect(entries.get('team-b')).toEqual([expect.objectContaining({ fixtureId: 'f-new', opponentName: '마포 FC', wasScheduled: false })]);
  });

  it('같은 값을 다시 저장하면 알릴 것이 없다 — 시각·장소·상대가 모두 그대로인 경기는 건너뛴다', () => {
    const same = fixture('f1');
    const entries = planFixtureScheduleEntries({ after: [same], before: beforeOf(same), now: NOW });

    expect(entries.size).toBe(0);
  });

  it('시각이 바뀐 경기는 양 팀에게 바뀐 경기로, 그대로인 다른 경기는 빼고 알린다', () => {
    const moved = fixture('f-moved');
    const untouched = fixture('f-untouched', { hostTeamId: 'team-c', hostTeamName: '성수 FC' });
    const entries = planFixtureScheduleEntries({
      after: [{ ...moved, startAt: at('2026-12-12T10:00:00Z') }, untouched],
      before: beforeOf(moved, untouched),
      now: NOW,
    });

    expect(entries.get('team-a')?.map((entry) => [entry.fixtureId, entry.wasScheduled])).toEqual([['f-moved', true]]);
    expect(entries.get('team-b')?.map((entry) => entry.fixtureId)).toEqual(['f-moved']);
    expect(entries.has('team-c')).toBe(false); // 무관한 팀
  });

  it('장소만 바뀌어도 알리고, 시각이 없던 경기에 시각이 생기면 "정해진" 것으로 본다', () => {
    const placeMoved = fixture('f-place');
    const untimed = fixture('f-untimed', { startAt: null, hostTeamId: 'team-c', hostTeamName: '성수 FC', awayTeamId: 'team-d', awayTeamName: '서초 FC' });
    const entries = planFixtureScheduleEntries({
      after: [{ ...placeMoved, placeName: '난지 보조구장' }, { ...untimed, startAt: at('2026-12-15T10:00:00Z') }],
      before: beforeOf(placeMoved, untimed),
      now: NOW,
    });

    expect(entries.get('team-a')).toEqual([expect.objectContaining({ fixtureId: 'f-place', placeName: '난지 보조구장', wasScheduled: true })]);
    expect(entries.get('team-c')).toEqual([expect.objectContaining({ fixtureId: 'f-untimed', wasScheduled: false })]);
  });

  it('상대가 바뀐 경기는 새로 들어온 팀에게는 새 경기, 남은 팀에게는 바뀐 경기이고 빠진 팀에게는 알리지 않는다', () => {
    const before = fixture('f1'); // a vs b
    const after = { ...before, hostTeamId: 'team-c', hostTeamName: '성수 FC' }; // c vs b
    const entries = planFixtureScheduleEntries({ after: [after], before: beforeOf(before), now: NOW });

    expect(entries.get('team-c')).toEqual([expect.objectContaining({ opponentName: '합정 유나이티드', wasScheduled: false })]);
    expect(entries.get('team-b')).toEqual([expect.objectContaining({ opponentName: '성수 FC', wasScheduled: true })]);
    expect(entries.has('team-a')).toBe(false);
  });

  it('두 경기의 자리를 맞바꾸면 네 팀 모두 시각이 바뀐 것으로 알린다 — 상대는 같고 시각·장소만 서로 바뀐다', () => {
    const first = fixture('f1');
    const second = fixture('f2', {
      startAt: at('2026-12-11T10:00:00Z'),
      placeName: '난지',
      hostTeamId: 'team-c',
      hostTeamName: '성수 FC',
      awayTeamId: 'team-d',
      awayTeamName: '서초 FC',
    });
    const entries = planFixtureScheduleEntries({
      after: [
        { ...first, hostTeamId: 'team-c', hostTeamName: '성수 FC', awayTeamId: 'team-d', awayTeamName: '서초 FC' },
        { ...second, hostTeamId: 'team-a', hostTeamName: '마포 FC', awayTeamId: 'team-b', awayTeamName: '합정 유나이티드' },
      ],
      before: beforeOf(first, second),
      now: NOW,
    });

    expect([...entries.keys()].sort()).toEqual(['team-a', 'team-b', 'team-c', 'team-d']);
    expect(entries.get('team-c')).toEqual([expect.objectContaining({ fixtureId: 'f1', opponentName: '서초 FC', wasScheduled: true })]);
    expect(entries.get('team-a')).toEqual([expect.objectContaining({ fixtureId: 'f2', placeName: '난지', wasScheduled: true })]);
  });

  it('상대가 아직 없는 경기도 팀과 시각이 있으면 알리고, 상대가 정해지는 순간 다시 알린다', () => {
    const waiting = fixture('f1', { awayTeamId: null, awayTeamName: null });
    const first = planFixtureScheduleEntries({ after: [waiting], now: NOW });
    expect(first.get('team-a')).toEqual([expect.objectContaining({ opponentName: null })]);
    expect(first.has('team-b')).toBe(false);

    const filled = planFixtureScheduleEntries({ after: [fixture('f1')], before: beforeOf(waiting), now: NOW });
    expect(filled.get('team-a')).toEqual([expect.objectContaining({ opponentName: '합정 유나이티드', wasScheduled: true })]);
    expect(filled.get('team-b')).toEqual([expect.objectContaining({ wasScheduled: false })]);
  });
});

describe('noticeRecipientsByTeam', () => {
  it('팀장·매니저와 참가 명단의 활성 선수가 받고, 명단 밖 팀원·팀을 나간 선수·다른 팀 선수는 받지 않는다', () => {
    const recipients = noticeRecipientsByTeam({
      registrations: [
        { teamId: 'team-a', players: [{ userId: 'player-1' }, { userId: 'captain' }, { userId: 'player-left' }] },
        { teamId: 'team-b', players: [{ userId: 'player-2' }] },
      ],
      memberships: [
        { teamId: 'team-a', userId: 'captain', role: 'owner' },
        { teamId: 'team-a', userId: 'manager', role: 'manager' }, // 명단에 없어도 받는다
        { teamId: 'team-a', userId: 'player-1', role: 'member' },
        { teamId: 'team-a', userId: 'bench-only', role: 'member' }, // 참가 명단에 없는 팀원
        { teamId: 'team-b', userId: 'player-2', role: 'member' },
        { teamId: 'team-b', userId: 'player-1', role: 'member' }, // 다른 팀 명단이 아니라 이 팀 멤버십일 뿐
      ],
    });

    expect([...(recipients.get('team-a') ?? [])].sort()).toEqual(['captain', 'manager', 'player-1']);
    expect([...(recipients.get('team-b') ?? [])]).toEqual(['player-2']);
  });
});

describe('buildNoticesByUser', () => {
  const entry = (fixtureId: string, startAt: string, overrides: Record<string, unknown> = {}) => ({
    fixtureId,
    teamId: 'team-a',
    teamName: '마포 FC',
    opponentTeamId: 'team-b',
    opponentName: '합정 유나이티드',
    startAt: at(startAt),
    placeName: '상암구장',
    versionMs: 1,
    wasScheduled: false,
    ...overrides,
  });

  it('한 사람에게는 한 건 — 가장 이른 경기를 대표로 하고 나머지는 "외 N경기" 개수로 묶는다', () => {
    const notices = buildNoticesByUser(
      new Map([['team-a', [entry('f-late', '2026-12-20T10:00:00Z'), entry('f-early', '2026-12-05T10:00:00Z'), entry('f-mid', '2026-12-12T10:00:00Z')]]]),
      new Map([['team-a', new Set(['captain', 'player-1'])]]),
    );

    expect(notices.size).toBe(2);
    expect(notices.get('captain')).toMatchObject({ type: 'competition_fixture_scheduled', headline: { fixtureId: 'f-early' }, others: 2 });
    expect(notices.get('player-1')?.digest).toBe(notices.get('captain')?.digest);
  });

  it('두 팀에 걸친 사람도 한 건이고, 두 팀이 같이 뛰는 경기는 한 번만 센다', () => {
    const shared = entry('f-shared', '2026-12-08T10:00:00Z');
    const notices = buildNoticesByUser(
      new Map([
        ['team-a', [shared, entry('f-a', '2026-12-06T10:00:00Z')]],
        ['team-b', [{ ...shared, teamId: 'team-b', opponentTeamId: 'team-a' }]],
      ]),
      new Map([
        ['team-a', new Set(['double-hatted'])],
        ['team-b', new Set(['double-hatted', 'only-b'])],
      ]),
    );

    expect(notices.get('double-hatted')).toMatchObject({ headline: { fixtureId: 'f-a' }, others: 1 });
    expect(notices.get('only-b')).toMatchObject({ headline: { fixtureId: 'f-shared' }, others: 0 });
  });

  it('이미 시각이 있던 경기가 하나라도 들어 있으면 "바뀐" 알림이고, 전부 처음 정해진 경기일 때만 "정해진" 알림이다', () => {
    const recipients = new Map([['team-a', new Set(['u'])]]);
    const type = (entries: ReturnType<typeof entry>[]) => buildNoticesByUser(new Map([['team-a', entries]]), recipients).get('u')?.type;

    expect(type([entry('f1', '2026-12-05T10:00:00Z'), entry('f2', '2026-12-06T10:00:00Z')])).toBe('competition_fixture_scheduled');
    expect(type([entry('f1', '2026-12-05T10:00:00Z'), entry('f2', '2026-12-06T10:00:00Z', { wasScheduled: true })])).toBe('competition_fixture_changed');
  });

  it('알림 내용이 같으면 같은 키, 경기가 한 번이라도 다시 저장됐으면 새 키다 — 시각을 원래대로 되돌려도 다시 알린다', () => {
    const digestOf = (versionMs: number, startAt = '2026-12-05T10:00:00Z') =>
      buildNoticesByUser(new Map([['team-a', [entry('f1', startAt, { versionMs })]]]), new Map([['team-a', new Set(['u'])]])).get('u')?.digest;

    expect(digestOf(1)).toBe(digestOf(1)); // 같은 상태를 다시 알리는 경우(공개를 껐다 켬)
    expect(digestOf(1)).not.toBe(digestOf(2)); // 같은 시각이라도 그 사이 저장된 적이 있다
    expect(digestOf(1)).not.toBe(digestOf(1, '2026-12-06T10:00:00Z'));
  });
});

describe('fixtureScheduleMatchup', () => {
  const headline = {
    fixtureId: 'f1',
    teamId: 'team-a',
    teamName: '마포 FC',
    opponentTeamId: 'team-b',
    opponentName: '합정 유나이티드',
    startAt: at('2026-09-29T16:10:00Z'),
    placeName: '상암구장',
    versionMs: 1,
    wasScheduled: false,
  };

  it('일시 · vs 상대 · 장소 · 외 N경기 순서로 붙이고, 없는 값은 빼며 구분자가 남지 않는다', () => {
    expect(fixtureScheduleMatchup({ headline, others: 0 })).toBe('9/30 (수) 01:10 · vs 합정 유나이티드 · 상암구장');
    expect(fixtureScheduleMatchup({ headline, others: 3 })).toBe('9/30 (수) 01:10 · vs 합정 유나이티드 · 상암구장 · 외 3경기');
    expect(fixtureScheduleMatchup({ headline: { ...headline, placeName: null }, others: 0 })).toBe('9/30 (수) 01:10 · vs 합정 유나이티드');
    expect(fixtureScheduleMatchup({ headline: { ...headline, opponentName: null, placeName: '' }, others: 1 })).toBe('9/30 (수) 01:10 · 외 1경기');
  });
});

type Row = Record<string, unknown>;

/** 이 서비스가 쓰는 where 모양(같음·null·in·notIn·not·AND·OR)만 평가하는 최소 평가기. */
function matches(row: Row, where: Row): boolean {
  return Object.entries(where).every(([key, expected]) => {
    if (key === 'AND') return (expected as Row[]).every((part) => matches(row, part));
    if (key === 'OR') return (expected as Row[]).some((part) => matches(row, part));
    const actual = row[key];
    if (expected !== null && typeof expected === 'object' && !(expected instanceof Date)) {
      const filter = expected as { in?: unknown[]; notIn?: unknown[]; not?: unknown };
      if (filter.in !== undefined) return filter.in.includes(actual);
      if (filter.notIn !== undefined) return !filter.notIn.includes(actual);
      if ('not' in filter) return actual !== filter.not;
      throw new Error(`unsupported filter on ${key}`);
    }
    return actual === expected;
  });
}

describe('sendFixtureScheduleNotices', () => {
  const COMPETITION_ID = 'comp-1';

  /** 운영자 조작이 하듯 경기 상태를 먼저 잡아서(없으면 대회 전체) 알림에 넘긴다. */
  async function send(
    deps: { prisma: never; notifications: { emitToManyDeferred: jest.Mock } },
    options: { fixtureIds?: string[]; before?: Awaited<ReturnType<typeof captureFixtureScheduleBefore>> } = {},
  ) {
    const after =
      options.fixtureIds === undefined
        ? await captureCompetitionScheduleAfter(deps.prisma, COMPETITION_ID)
        : await captureFixtureScheduleAfter(deps.prisma, options.fixtureIds);
    await sendFixtureScheduleNotices(deps, { competitionId: COMPETITION_ID, after, before: options.before, now: NOW });
  }

  function setup(options: { competition?: Row | null; fixtures: Row[]; registrations?: Row[]; memberships?: Row[] }) {
    const competition = options.competition === undefined
      ? { id: COMPETITION_ID, title: '마포 주말 리그', kind: V1CompetitionKind.regular_league, status: 'active', deletedAt: null, bracketPublishedAt: null, bracketPublishScheduledAt: null }
      : options.competition;
    const rows: Row[] = options.fixtures.map((row) => ({ deletedAt: null, status: 'matched', leagueId: COMPETITION_ID, tournamentId: null, ...row }));
    const prisma = {
      v1Tournament: { findFirst: jest.fn(async ({ where }: { where: Row }) => (competition !== null && matches(competition, where) ? competition : null)) },
      v1TeamMatch: {
        findMany: jest.fn(async ({ where }: { where: Row }) =>
          rows
            .filter((row) => matches(row, where))
            .map((row) => ({
              id: row.id,
              startAt: row.startAt ?? null,
              placeName: row.placeName ?? null,
              updatedAt: row.updatedAt ?? new Date('2026-11-30T00:00:00Z'),
              hostTeamId: row.hostTeamId ?? null,
              hostTeam: row.hostTeamId == null ? null : { name: `${String(row.hostTeamId)}-name` },
              approvedApplicantTeamId: row.approvedApplicantTeamId ?? null,
              approvedApplicantTeam: row.approvedApplicantTeamId == null ? null : { name: `${String(row.approvedApplicantTeamId)}-name` },
            })),
        ),
      },
      v1TournamentRegistration: { findMany: jest.fn(async ({ where }: { where: Row }) => (options.registrations ?? []).filter((row) => matches(row, { teamId: where.teamId }))) },
      v1TeamMembership: { findMany: jest.fn(async ({ where }: { where: Row }) => (options.memberships ?? []).filter((row) => matches(row, { teamId: where.teamId }))) },
    };
    const notifications = { emitToManyDeferred: jest.fn() };
    const sent = async () =>
      Promise.all(
        notifications.emitToManyDeferred.mock.calls.map(async ([resolve, type, targetId, body, emitOptions]) => ({
          userIds: ((await resolve()) as string[]).sort(),
          type: type as string,
          targetId: targetId as string,
          body: body as string | undefined,
          options: emitOptions as { vars: Record<string, string>; businessKey: string; competitionKind: V1CompetitionKind; alimtalk?: unknown },
        })),
      );
    return { prisma, notifications, sent, deps: { prisma: prisma as never, notifications } };
  }

  const memberships = [
    { teamId: 'team-a', userId: 'captain-a', role: 'owner' },
    { teamId: 'team-a', userId: 'player-a', role: 'member' },
    { teamId: 'team-b', userId: 'captain-b', role: 'owner' },
    { teamId: 'team-c', userId: 'captain-c', role: 'owner' },
    { teamId: 'team-c', userId: 'player-c', role: 'member' },
  ];
  const registrations = [
    { teamId: 'team-a', players: [{ userId: 'player-a' }] },
    { teamId: 'team-b', players: [] },
    { teamId: 'team-c', players: [{ userId: 'player-c' }] },
  ];
  const abFixture = (id: string, startAt: string, extra: Row = {}) => ({ id, startAt: at(startAt), placeName: '상암구장', hostTeamId: 'team-a', approvedApplicantTeamId: 'team-b', ...extra });

  it('한 번의 조작으로 한 팀의 경기가 여러 개 정해져도 한 사람에게 한 건 — 가장 이른 경기와 "외 N경기"를 싣는다', async () => {
    const { deps, sent } = setup({
      fixtures: [abFixture('f-late', '2026-12-20T10:00:00Z'), abFixture('f-early', '2026-12-05T10:00:00Z'), abFixture('f-mid', '2026-12-12T10:00:00Z')],
      registrations,
      memberships,
    });

    await send(deps, { fixtureIds: ['f-late', 'f-early', 'f-mid'] });

    const notices = await sent();
    expect(notices).toHaveLength(2); // 팀 a, 팀 b — 팀마다 상대가 달라 알림 내용도 다르다
    const teamA = notices.find((notice) => notice.userIds.includes('captain-a'));
    expect(teamA).toMatchObject({
      userIds: ['captain-a', 'player-a'],
      type: 'competition_fixture_scheduled',
      targetId: 'f-early', // 리그는 경기 id 그대로
      options: { vars: { title: '마포 주말 리그', matchup: '12/5 (토) 19:00 · vs team-b-name · 상암구장 · 외 2경기' }, competitionKind: V1CompetitionKind.regular_league },
    });
    expect(notices.find((notice) => notice.userIds.includes('captain-b'))?.userIds).toEqual(['captain-b']);
    // 푸시가 닿지 않은 사람에게 갈 알림톡도 같은 대표 경기를 그 사람 팀의 눈으로 싣는다.
    expect(teamA?.options.alimtalk).toEqual({
      template: 'fixture_schedule',
      prefField: 'teamMatchEnabled',
      changed: false,
      competition: '마포 주말 리그',
      match: 'team-a-name vs team-b-name 외 2경기',
      when: '12/5 (토) 19:00',
      place: '상암구장',
    });
    expect(notices.find((notice) => notice.userIds.includes('captain-b'))?.options.alimtalk).toMatchObject({ match: 'team-b-name vs team-a-name 외 2경기' });
  });

  it('바뀐 경기에 걸린 두 팀만 받고 무관한 팀은 받지 않으며, 같은 값 저장은 아무에게도 가지 않는다', async () => {
    const moved = abFixture('f-moved', '2026-12-05T10:00:00Z');
    const unrelated = { id: 'f-other', startAt: at('2026-12-06T10:00:00Z'), placeName: '난지', hostTeamId: 'team-c', approvedApplicantTeamId: 'team-d' };
    const before = await captureFixtureScheduleBefore(setup({ fixtures: [moved, unrelated] }).prisma as never, ['f-moved', 'f-other']);

    const changed = setup({
      fixtures: [{ ...moved, startAt: at('2026-12-07T10:00:00Z') }, unrelated],
      registrations,
      memberships,
    });
    await send(changed.deps, { fixtureIds: ['f-moved', 'f-other'], before });
    const notices = (await changed.sent()).flatMap((notice) => notice.userIds).sort();
    expect(notices).toEqual(['captain-a', 'captain-b', 'player-a']);
    expect(notices).not.toContain('captain-c');
    expect(notices).not.toContain('player-c');
    expect(await changed.sent()).toEqual([
      expect.objectContaining({ type: 'competition_fixture_changed' }),
      expect.objectContaining({ type: 'competition_fixture_changed' }),
    ]);

    const unchanged = setup({ fixtures: [moved, unrelated], registrations, memberships });
    await send(unchanged.deps, { fixtureIds: ['f-moved', 'f-other'], before });
    expect(unchanged.notifications.emitToManyDeferred).not.toHaveBeenCalled();
  });

  it('취소·삭제된 경기와 시각이 없는 경기는 알리지 않는다', async () => {
    const { deps, notifications } = setup({
      fixtures: [
        abFixture('f-cancelled', '2026-12-05T10:00:00Z', { status: 'cancelled' }),
        abFixture('f-deleted', '2026-12-06T10:00:00Z', { deletedAt: at('2026-11-30T00:00:00Z') }),
        abFixture('f-untimed', '2026-12-07T10:00:00Z', { startAt: null }),
      ],
      registrations,
      memberships,
    });

    await send(deps);

    expect(notifications.emitToManyDeferred).not.toHaveBeenCalled();
  });

  it('삭제됐거나 보류 중인 대회·리그에는 알리지 않는다', async () => {
    for (const competition of [
      { id: COMPETITION_ID, title: 'x', kind: V1CompetitionKind.regular_league, status: 'on_hold', deletedAt: null },
      { id: COMPETITION_ID, title: 'x', kind: V1CompetitionKind.regular_league, status: 'active', deletedAt: at('2026-11-30T00:00:00Z') },
      null,
    ]) {
      const { deps, notifications } = setup({ competition, fixtures: [abFixture('f1', '2026-12-05T10:00:00Z')], registrations, memberships });
      await send(deps);
      expect(notifications.emitToManyDeferred).not.toHaveBeenCalled();
    }
  });

  describe('정규 대회는 대진표가 공개된 뒤에만 알린다', () => {
    const tournament = (publish: Row) => ({
      id: COMPETITION_ID,
      title: '퀸즈컵',
      kind: V1CompetitionKind.regular_tournament,
      status: 'open',
      deletedAt: null,
      bracketPublishedAt: null,
      bracketPublishScheduledAt: null,
      ...publish,
    });
    const tournamentFixture = (extra: Row = {}) => abFixture('f1', '2026-12-05T10:00:00Z', { leagueId: null, tournamentId: COMPETITION_ID, ...extra });

    it('공개 전(초안)이면 아무도 받지 않는다', async () => {
      const { deps, notifications } = setup({ competition: tournament({}), fixtures: [tournamentFixture()], registrations, memberships });
      await send(deps);
      expect(notifications.emitToManyDeferred).not.toHaveBeenCalled();
    });

    it('공개 예약 시각이 아직 오지 않았으면 초안이다', async () => {
      const { deps, notifications } = setup({
        competition: tournament({ bracketPublishScheduledAt: at('2026-12-02T00:00:00Z') }),
        fixtures: [tournamentFixture()],
        registrations,
        memberships,
      });
      await send(deps);
      expect(notifications.emitToManyDeferred).not.toHaveBeenCalled();
    });

    it('공개되면 대회 id 와 경기 id 를 묶은 대상으로 한 경기 일정을 알리고, 대상 종류를 함께 알린다', async () => {
      const { deps, sent } = setup({
        competition: tournament({ bracketPublishedAt: at('2026-11-30T00:00:00Z') }),
        fixtures: [tournamentFixture()],
        registrations,
        memberships,
      });
      await send(deps);

      const notices = await sent();
      expect(notices).toHaveLength(2);
      expect(notices[0]).toMatchObject({
        targetId: `${COMPETITION_ID}:f1`,
        options: { competitionKind: V1CompetitionKind.regular_tournament, vars: { title: '퀸즈컵' } },
      });
    });

    it('대회 전체를 잡으면 그 대회의 모든 경기를 알린다 — 다른 대회 경기는 알리지 않는다', async () => {
      const { deps, sent } = setup({
        competition: tournament({ bracketPublishedAt: at('2026-11-30T00:00:00Z') }),
        fixtures: [
          tournamentFixture(),
          { ...tournamentFixture({ id: 'f-elsewhere', tournamentId: 'other-comp' }), hostTeamId: 'team-c', approvedApplicantTeamId: 'team-d' },
        ],
        registrations,
        memberships,
      });
      await send(deps);

      expect((await sent()).flatMap((notice) => notice.userIds).sort()).toEqual(['captain-a', 'captain-b', 'player-a']);
    });
  });

  it('알림은 조작 트랜잭션에서 잡은 경기 상태로 만든다 — 그 뒤 다음 조작이 경기를 또 고쳐도 앞 조작은 자기 시각을 알리고 두 조작은 알림 키가 다르다', async () => {
    const original = abFixture('f1', '2026-12-05T10:00:00Z', { updatedAt: at('2026-11-30T00:00:00Z') });
    const afterFirstEdit = { ...original, startAt: at('2026-12-06T10:00:00Z'), updatedAt: at('2026-11-30T01:00:00Z') };
    const afterSecondEdit = { ...original, startAt: at('2026-12-07T10:00:00Z'), updatedAt: at('2026-11-30T02:00:00Z') };

    // 조작 1(토→일)과 조작 2(일→월)가 각자 트랜잭션 안에서 잡은 상태.
    const before1 = await captureFixtureScheduleBefore(setup({ fixtures: [original] }).prisma as never, ['f1']);
    const first = await captureFixtureScheduleAfter(setup({ fixtures: [afterFirstEdit] }).prisma as never, ['f1']);
    const before2 = await captureFixtureScheduleBefore(setup({ fixtures: [afterFirstEdit] }).prisma as never, ['f1']);
    const second = await captureFixtureScheduleAfter(setup({ fixtures: [afterSecondEdit] }).prisma as never, ['f1']);

    // 조작 1 의 알림이 준비되는 시점에 DB 는 이미 조작 2 의 결과다.
    const latest = setup({ fixtures: [afterSecondEdit], registrations, memberships });
    await sendFixtureScheduleNotices(latest.deps, { competitionId: COMPETITION_ID, after: first, before: before1, now: NOW });
    await sendFixtureScheduleNotices(latest.deps, { competitionId: COMPETITION_ID, after: second, before: before2, now: NOW });

    expect(latest.prisma.v1TeamMatch.findMany).not.toHaveBeenCalled(); // 알림은 경기 행을 다시 읽지 않는다
    const notices = await latest.sent();
    const matchupsOf = (day: string) => notices.filter((notice) => notice.options.vars.matchup.startsWith(day));
    expect(matchupsOf('12/6 (일) 19:00')).toHaveLength(2); // 조작 1: 팀마다 한 건
    expect(matchupsOf('12/7 (월) 19:00')).toHaveLength(2); // 조작 2
    expect(new Set(notices.map((notice) => notice.options.businessKey)).size).toBe(4);
  });

  it('같은 경기·같은 상태는 같은 businessKey, 그 사이 경기가 다시 저장되면 새 키다', async () => {
    const keyOf = async (updatedAt: string) => {
      const { deps, sent } = setup({
        fixtures: [abFixture('f1', '2026-12-05T10:00:00Z', { updatedAt: at(updatedAt) })],
        registrations,
        memberships,
      });
      await send(deps);
      return (await sent())[0].options.businessKey;
    };

    expect(await keyOf('2026-11-30T00:00:00Z')).toBe(await keyOf('2026-11-30T00:00:00Z'));
    expect(await keyOf('2026-11-30T00:00:00Z')).not.toBe(await keyOf('2026-11-30T01:00:00Z'));
    expect(await keyOf('2026-11-30T00:00:00Z')).toMatch(/^fixture-schedule:comp-1:[0-9a-f]{32}$/);
  });
});

describe('notifyFixtureSchedule', () => {
  it('준비 중에 실패해도 던지지 않고 경고만 남긴다 — 이미 끝난 운영자 조작을 깨지 않는다', async () => {
    const warn = jest.fn();
    const prisma = { v1Tournament: { findFirst: jest.fn().mockRejectedValue(new Error('db down')) } };

    notifyFixtureSchedule({ prisma: prisma as never, notifications: { emitToManyDeferred: jest.fn() } }, { competitionId: 'comp-1', after: [] }, { warn });
    await new Promise(setImmediate);

    expect(warn).toHaveBeenCalledWith(expect.stringContaining('comp-1'));
  });
});

describe('대회 전체 조작과 워커 쪽 전달', () => {
  const COMPETITION_ID = 'comp-1';
  const PUBLISHED = at('2026-11-30T00:00:00Z');
  const competition = (extra: Row = {}): Row => ({
    id: COMPETITION_ID,
    title: '퀸즈컵',
    kind: V1CompetitionKind.regular_tournament,
    status: 'open',
    deletedAt: null,
    bracketPublishedAt: PUBLISHED,
    bracketPublishScheduledAt: null,
    ...extra,
  });
  const fx = (id: string, startAt: string, host: string | null, away: string | null, extra: Row = {}): Row => ({
    id,
    startAt: at(startAt),
    placeName: '상암구장',
    updatedAt: at('2026-11-30T00:00:00Z'),
    hostTeamId: host,
    approvedApplicantTeamId: away,
    deletedAt: null,
    status: 'matched',
    leagueId: null,
    tournamentId: COMPETITION_ID,
    ...extra,
  });
  const memberships = [
    { teamId: 'team-a', userId: 'captain-a', role: 'owner' },
    { teamId: 'team-a', userId: 'player-a', role: 'member' },
    { teamId: 'team-b', userId: 'captain-b', role: 'owner' },
    { teamId: 'team-c', userId: 'captain-c', role: 'owner' },
  ];
  const registrations = [
    { teamId: 'team-a', players: [{ userId: 'player-a' }] },
    { teamId: 'team-b', players: [] },
    { teamId: 'team-c', players: [] },
  ];

  function database(options: { competition?: Row | null; fixtures: Row[]; preferences?: Row[]; delivered?: string[] }) {
    const created: Row[] = [];
    const inserts = notificationInserts(new Set(options.delivered ?? []));
    const db = {
      v1Tournament: { findFirst: jest.fn(async ({ where }: { where: Row }) => (options.competition === null ? null : matches(options.competition ?? competition(), where) ? (options.competition ?? competition()) : null)) },
      v1TeamMatch: {
        findMany: jest.fn(async ({ where }: { where: Row }) =>
          options.fixtures
            .filter((row) => matches(row, where))
            .map((row) => ({
              id: row.id,
              startAt: row.startAt,
              placeName: row.placeName,
              updatedAt: row.updatedAt,
              hostTeamId: row.hostTeamId,
              hostTeam: row.hostTeamId === null ? null : { name: `${String(row.hostTeamId)}-name` },
              approvedApplicantTeamId: row.approvedApplicantTeamId,
              approvedApplicantTeam: row.approvedApplicantTeamId === null ? null : { name: `${String(row.approvedApplicantTeamId)}-name` },
            })),
        ),
      },
      v1TournamentRegistration: { findMany: jest.fn(async ({ where }: { where: Row }) => registrations.filter((row) => matches(row, { teamId: where.teamId }))) },
      v1TeamMembership: { findMany: jest.fn(async ({ where }: { where: Row }) => memberships.filter((row) => matches(row, { teamId: where.teamId }))) },
      v1NotificationPreference: { findMany: jest.fn(async () => options.preferences ?? []) },
      v1Notification: {
        createManyAndReturn: jest.fn(async (args: Parameters<typeof inserts>[0]) => {
          const inserted = await inserts(args);
          created.push(...inserted);
          return inserted;
        }),
      },
    };
    return { db, created };
  }

  it('대회 전체를 먼저 잡아 두면 한 조작이 실제로 바꾼 경기의 두 팀만 알린다 — 그대로인 경기와 무관한 팀은 받지 않는다', async () => {
    const original = [
      fx('f-moved', '2026-12-05T10:00:00Z', 'team-a', 'team-b'),
      fx('f-same', '2026-12-06T10:00:00Z', 'team-c', 'team-a'),
    ];
    const { db: beforeDb } = database({ fixtures: original });
    const before = await captureCompetitionScheduleBefore(beforeDb as never, COMPETITION_ID);

    const { db, created } = database({ fixtures: [{ ...original[0], startAt: at('2026-12-07T10:00:00Z'), updatedAt: at('2026-11-30T01:00:00Z') }, original[1]] });
    const claim = { afterCommit: [] as Array<() => void> };
    await deliverFixtureScheduleNoticesInTx(
      db as never,
      { competitionId: COMPETITION_ID, after: await captureCompetitionScheduleAfter(db as never, COMPETITION_ID), before, now: NOW },
      { claim: claim as never },
    );

    expect(before.size).toBe(2);
    expect(created.map((row) => row.recipientUserId).sort()).toEqual(['captain-a', 'captain-b', 'player-a']);
    expect(created.every((row) => String(row.title).includes('바뀌었어요'))).toBe(true);
    expect(created.map((row) => row.recipientUserId)).not.toContain('captain-c');
  });

  it('알림함 행을 조작 트랜잭션으로 쓴다 — 제목·본문·대상·딥링크와 사용자별 중복 방지 키가 맞다', async () => {
    const { db, created } = database({ fixtures: [fx('f1', '2026-12-05T10:00:00Z', 'team-a', 'team-b')] });
    await deliverFixtureScheduleNoticesInTx(
      db as never,
      { competitionId: COMPETITION_ID, after: await captureCompetitionScheduleAfter(db as never, COMPETITION_ID), now: NOW },
      {},
    );

    const row = created.find((candidate) => candidate.recipientUserId === 'captain-a');
    expect(row).toMatchObject({
      targetType: 'tournament',
      targetId: `${COMPETITION_ID}:f1`,
      title: '퀸즈컵 경기 일정이 정해졌어요',
      body: '12/5 (토) 19:00 · vs team-b-name · 상암구장',
      deepLink: `/tournaments/${COMPETITION_ID}/matches/f1`,
    });
    expect(String(row?.businessKey)).toMatch(/^fixture-schedule:comp-1:[0-9a-f]{32}:captain-a$/);
  });

  it('수신 설정에서 경기·대회 알림을 끈 사람은 건너뛴다 — 켠 사람은 그대로 받는다', async () => {
    const { db, created } = database({
      fixtures: [fx('f1', '2026-12-05T10:00:00Z', 'team-a', 'team-b')],
      preferences: [{ userId: 'captain-b', teamEnabled: true, teamMatchEnabled: false, matchEnabled: true }],
    });
    await deliverFixtureScheduleNoticesInTx(
      db as never,
      { competitionId: COMPETITION_ID, after: await captureCompetitionScheduleAfter(db as never, COMPETITION_ID), now: NOW },
      {},
    );

    expect(created.map((row) => row.recipientUserId).sort()).toEqual(['captain-a', 'player-a']);
  });

  it('푸시는 커밋 뒤로 미루고, 이미 같은 알림을 받은 사람에게는 다시 보내지 않는다', async () => {
    const webPush = { sendToUser: jest.fn().mockResolvedValue(undefined) };
    const first = database({ fixtures: [fx('f1', '2026-12-05T10:00:00Z', 'team-a', 'team-b')] });
    const claim = { afterCommit: [] as Array<() => void> };
    await deliverFixtureScheduleNoticesInTx(
      first.db as never,
      { competitionId: COMPETITION_ID, after: await captureCompetitionScheduleAfter(first.db as never, COMPETITION_ID), now: NOW },
      { webPush: webPush as never, claim: claim as never },
    );
    expect(webPush.sendToUser).not.toHaveBeenCalled();
    expect(claim.afterCommit).toHaveLength(3);
    claim.afterCommit.forEach((effect) => effect());
    expect(webPush.sendToUser).toHaveBeenCalledTimes(3);

    webPush.sendToUser.mockClear();
    const key = String(first.created.find((row) => row.recipientUserId === 'captain-a')?.businessKey);
    const again = database({ fixtures: [fx('f1', '2026-12-05T10:00:00Z', 'team-a', 'team-b')], delivered: [key] });
    const secondClaim = { afterCommit: [] as Array<() => void> };
    await deliverFixtureScheduleNoticesInTx(
      again.db as never,
      { competitionId: COMPETITION_ID, after: await captureCompetitionScheduleAfter(again.db as never, COMPETITION_ID), now: NOW },
      { webPush: webPush as never, claim: secondClaim as never },
    );
    secondClaim.afterCommit.forEach((effect) => effect());
    expect(webPush.sendToUser.mock.calls.map(([userId]) => userId).sort()).toEqual(['captain-b', 'player-a']);
  });

  it('커밋 뒤 푸시에 알림톡 내용을 함께 넘긴다 — 바뀐 경기면 "바뀌었어요" 갈래, 처음 정해진 경기면 "확정됐어요" 갈래다', async () => {
    const webPush = { sendToUser: jest.fn().mockResolvedValue(undefined) };
    const original = fx('f1', '2026-12-05T10:00:00Z', 'team-a', 'team-b');
    const { db: beforeDb } = database({ fixtures: [original] });
    const before = await captureCompetitionScheduleBefore(beforeDb as never, COMPETITION_ID);
    const { db } = database({ fixtures: [{ ...original, startAt: at('2026-12-07T10:00:00Z'), placeName: null, updatedAt: at('2026-11-30T01:00:00Z') }] });
    const claim = { afterCommit: [] as Array<() => void> };
    await deliverFixtureScheduleNoticesInTx(
      db as never,
      { competitionId: COMPETITION_ID, after: await captureCompetitionScheduleAfter(db as never, COMPETITION_ID), before, now: NOW },
      { webPush: webPush as never, claim: claim as never },
    );
    claim.afterCommit.forEach((effect) => effect());

    const toCaptainB = webPush.sendToUser.mock.calls.find(([userId]) => userId === 'captain-b');
    expect(toCaptainB?.[1]).toMatchObject({
      url: `/tournaments/${COMPETITION_ID}/matches/f1`,
      alimtalk: {
        template: 'fixture_schedule',
        prefField: 'teamMatchEnabled',
        changed: true,
        competition: '퀸즈컵',
        match: 'team-b-name vs team-a-name',
        when: '12/7 (월) 19:00',
        place: null,
      },
    });
  });

  it('밤(21~09시)에는 알림함에만 남기고, 그 밤이 끝나기 전에 시작하는 경기만 푸시한다', async () => {
    const night = at('2026-12-01T14:00:00Z'); // 23:00 KST
    const webPush = { sendToUser: jest.fn().mockResolvedValue(undefined) };
    const later = database({ fixtures: [fx('f1', '2026-12-05T10:00:00Z', 'team-a', 'team-b')] });
    const claim = { afterCommit: [] as Array<() => void> };
    await deliverFixtureScheduleNoticesInTx(
      later.db as never,
      { competitionId: COMPETITION_ID, after: await captureCompetitionScheduleAfter(later.db as never, COMPETITION_ID), now: night },
      { webPush: webPush as never, claim: claim as never },
    );
    expect(later.created).toHaveLength(3);
    expect(claim.afterCommit).toHaveLength(0);

    const soon = database({ fixtures: [fx('f2', '2026-12-01T22:00:00Z', 'team-a', 'team-b')] });
    const soonClaim = { afterCommit: [] as Array<() => void> };
    await deliverFixtureScheduleNoticesInTx(
      soon.db as never,
      { competitionId: COMPETITION_ID, after: await captureCompetitionScheduleAfter(soon.db as never, COMPETITION_ID), now: night },
      { webPush: webPush as never, claim: soonClaim as never },
    );
    expect(soonClaim.afterCommit).toHaveLength(3);
  });

  it('공개 전 대회나 일정 없는 경기는 아무 행도 쓰지 않고, 리그는 이 경로로 받지 않는다', async () => {
    const draft = database({ competition: competition({ bracketPublishedAt: null }), fixtures: [fx('f1', '2026-12-05T10:00:00Z', 'team-a', 'team-b')] });
    await deliverFixtureScheduleNoticesInTx(
      draft.db as never,
      { competitionId: COMPETITION_ID, after: await captureCompetitionScheduleAfter(draft.db as never, COMPETITION_ID), now: NOW },
      {},
    );
    expect(draft.created).toHaveLength(0);
    expect(draft.db.v1Notification.createManyAndReturn).not.toHaveBeenCalled();

    const untimed = database({ fixtures: [fx('f1', '2026-12-05T10:00:00Z', 'team-a', 'team-b', { startAt: null })] });
    await deliverFixtureScheduleNoticesInTx(
      untimed.db as never,
      { competitionId: COMPETITION_ID, after: await captureCompetitionScheduleAfter(untimed.db as never, COMPETITION_ID), now: NOW },
      {},
    );
    expect(untimed.created).toHaveLength(0);

    const league = database({
      competition: competition({ kind: V1CompetitionKind.regular_league, bracketPublishedAt: null }),
      fixtures: [fx('f1', '2026-12-05T10:00:00Z', 'team-a', 'team-b', { leagueId: COMPETITION_ID, tournamentId: null })],
    });
    await expect(
      deliverFixtureScheduleNoticesInTx(
        league.db as never,
        { competitionId: COMPETITION_ID, after: await captureCompetitionScheduleAfter(league.db as never, COMPETITION_ID), now: NOW },
        {},
      ),
    ).rejects.toThrow('tournament-only');
  });
});
