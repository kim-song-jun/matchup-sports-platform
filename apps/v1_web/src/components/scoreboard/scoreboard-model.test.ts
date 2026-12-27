import { describe, expect, it } from 'vitest';
import type { PublicScheduleEntry, PublicStandingRow } from '@/components/public-game-records/types';
import {
  SB_TODAY_KST,
  makeDetail,
  makeDetailFixture,
  makeEntry,
  makeGroup,
  makeLeagueDetail,
  makeLeagueEntry,
  makeLeagueStanding,
  makeStanding,
} from '@/test/msw/scoreboard-fixtures';
import { DEFAULT_SCOREBOARD_OPTIONS } from '@/lib/scoreboard-route';
import {
  UNASSIGNED_FIELD_NAME,
  type RightPanelInput,
  type RightPanelPage,
  type ScoreboardScopeDetail,
  activeEntries,
  availableScoreboardOptions,
  bGridLayout,
  boardFields,
  bracketPageEdges,
  buildFieldList,
  fieldNow,
  formatStandingSummary,
  hasPendingWork,
  headerPlace,
  isFieldPageTarget,
  isScoreVisible,
  latestPastMatchday,
  liveTeamKeysOf,
  maskDisabledOptionsForHref,
  nextMatch,
  outcomeLabel,
  resolveField,
  rightPanelPages,
  scoreWidthEm,
  scoreboardKindOf,
  sideCardCounts,
  sideName,
  pairTeamFitEm,
  sideTeamFitEm,
  sideTeamKey,
  standingTeamKey,
  standingsDensity,
  teamNameFitEm,
  teamNameWidthEm,
  teamStandingForSide,
  todayEntries,
  upcomingEntries,
  upcomingMatchdayPage,
  visibleScore,
} from './scoreboard-model';
import { PORTRAIT_RIGHT_PANEL_LAYOUT, TV_RIGHT_PANEL_LAYOUT } from './scoreboard-constants';

/** 한국 시각 날짜·시각을 UTC ISO 로. 시험 러너의 타임존과 무관하다. */
function kst(date: string, hour: number, minute = 0): string {
  return new Date(Date.parse(`${date}T00:00:00.000Z`) + ((hour - 9) * 60 + minute) * 60_000).toISOString();
}

const TODAY_KST = SB_TODAY_KST;
const TODAY_10 = kst(TODAY_KST, 10);
const TODAY_11 = kst(TODAY_KST, 11);
const TODAY_12 = kst(TODAY_KST, 12);
const LAST_WEEK = kst('2026-11-29', 10);
const NOW = Date.parse(kst(TODAY_KST, 10, 30));

/** 구장 이름만으로 구장을 만든다 — id 는 이름에서 정하고, `null` 이면 구장 미정. */
let entrySeq = 0;
const e = (name: string | null, overrides: Partial<PublicScheduleEntry> = {}) =>
  makeEntry({ fixtureId: `fx-${++entrySeq}`, fieldName: name, fieldId: name === null ? null : `id-${name}`, ...overrides });

const lg = (overrides: Partial<PublicScheduleEntry> = {}) => makeLeagueEntry(overrides);

describe('구장 목록', () => {
  it('구장 목록은 자연 정렬, 구장 미정은 맨 뒤', () => {
    const names = buildFieldList([e('B구장'), e('A구장'), e('A구장'), e('10구장'), e('2구장'), e(null)]).map((f) => f.name);
    expect(names).toEqual(['2구장', '10구장', 'A구장', 'B구장', UNASSIGNED_FIELD_NAME]);
    expect(UNASSIGNED_FIELD_NAME).toBe('구장 미정');
  });

  it('같은 id 는 한 구장, 이름이 같아도 id 가 다르면 두 구장', () => {
    const fields = buildFieldList([
      makeEntry({ fieldId: 'f1', fieldName: 'A구장' }),
      makeEntry({ fieldId: 'f1', fieldName: 'A구장' }),
      makeEntry({ fieldId: 'f2', fieldName: 'A구장' }),
    ]);
    expect(fields.map((f) => f.id)).toEqual(['f1', 'f2']);
  });

  it('취소된 경기는 지금·다음·오늘·구장 목록 어디에도 없다', () => {
    const list = activeEntries([
      makeEntry({ fixtureId: 'x', status: 'cancelled', fieldName: 'Z구장', fieldId: 'z' }),
      makeEntry({ fixtureId: 'y' }),
    ]);
    expect(list.map((x) => x.fixtureId)).toEqual(['y']);
    expect(buildFieldList(list).map((f) => f.name)).toEqual(['A구장']);
  });

  it('판 구장은 오늘 경기의 구장만, A 주소 구장은 전체에서 찾는다', () => {
    const all = [lg({ fieldId: 'f-mw', fieldName: '망원 풋살장', scheduledAt: TODAY_10 }), lg({ fieldId: 'f-ss', fieldName: '성수 풋살장', scheduledAt: LAST_WEEK, status: 'ended' })];
    expect(boardFields(all, TODAY_KST).map((f) => f.name)).toEqual(['망원 풋살장']);
    expect(resolveField(buildFieldList(all), '성수 풋살장').notice).toBeNull();
  });

  it('진행 중이면 어제 예정이어도 판 구장에 든다', () => {
    const all = [makeEntry({ fieldId: 'f-late', fieldName: 'C구장', scheduledAt: kst('2026-12-05', 23), status: 'live' })];
    expect(boardFields(all, TODAY_KST).map((f) => f.name)).toEqual(['C구장']);
  });
});

describe('주소의 구장 찾기', () => {
  const fields = buildFieldList([makeEntry({ fieldId: 'field-a', fieldName: 'A구장' }), makeEntry({ fieldId: 'field-b', fieldName: 'B구장' })]);

  it('주소의 구장은 id → 이름 순으로 찾고, 못 찾으면 첫 구장 + 안내', () => {
    expect(resolveField(fields, 'field-b').field?.name).toBe('B구장');
    expect(resolveField(fields, 'B구장').field?.id).toBe('field-b');
    expect(resolveField(fields, 'Z구장')).toEqual({ field: fields[0], notice: '주소의 구장(Z구장)을 찾지 못해 A구장을 보여 줘요' });
    expect(resolveField([], null)).toEqual({ field: null, notice: null });
  });

  it('안내에 싣는 주소의 구장은 40자까지만 — 길게 꾸민 주소로 아무 글이나 TV 에 띄우지 못한다', () => {
    const long = '가'.repeat(100);
    const { field, notice } = resolveField(fields, long);

    expect(field).toBe(fields[0]);
    expect(notice).toBe(`주소의 구장(${'가'.repeat(40)}…)을 찾지 못해 A구장을 보여 줘요`);
    expect(resolveField(fields, '가'.repeat(40)).notice).toBe(`주소의 구장(${'가'.repeat(40)})을 찾지 못해 A구장을 보여 줘요`);
  });

  it('주소의 구장이 길어도 이름이 같으면 찾는다 — 자르는 것은 보이는 글자뿐', () => {
    const longName = '나'.repeat(60);
    const longFields = buildFieldList([makeEntry({ fieldId: 'field-long', fieldName: longName })]);

    expect(resolveField(longFields, longName)).toEqual({ field: longFields[0], notice: null });
  });

  it('주소에 구장이 없으면 첫 구장을 안내 없이 보여 준다', () => {
    expect(resolveField(fields, null)).toEqual({ field: fields[0], notice: null });
    expect(resolveField(fields, '')).toEqual({ field: fields[0], notice: null });
  });

  it('id 가 이름과 같은 글자인 다른 구장보다 id 를 먼저 맞춘다', () => {
    const tricky = buildFieldList([makeEntry({ fieldId: 'B구장', fieldName: 'A구장' }), makeEntry({ fieldId: 'x', fieldName: 'B구장' })]);
    expect(resolveField(tricky, 'B구장').field?.name).toBe('A구장');
  });

  it('구장 미정은 A 가 보여 줄 구장이 아니다 — 구장이 하나도 없는 것과 같다', () => {
    const onlyUnassigned = buildFieldList([e(null)]);
    expect(onlyUnassigned.map((f) => isFieldPageTarget(f))).toEqual([false]);
    expect(resolveField(onlyUnassigned, null)).toEqual({ field: null, notice: null });
    const mixed = buildFieldList([e(null), e('A구장')]);
    expect(resolveField(mixed, '구장 미정').field?.name).toBe('A구장');
    expect(mixed.filter(isFieldPageTarget).map((f) => f.name)).toEqual(['A구장']);
  });
});

describe('구장의 지금·다음', () => {
  const field = { id: 'field-a', name: 'A구장' };
  const ctx = (seen: Record<string, number> = {}) => ({ nowMs: NOW, endedSeenAtMs: new Map(Object.entries(seen)) });

  it('끝난 경기는 처음 본 뒤 60초까지만 recent', () => {
    const ended = makeEntry({ fixtureId: 'done', status: 'ended', scoreStatus: 'official', scheduledAt: TODAY_10 });
    expect(fieldNow([ended], field, ctx({ done: NOW - 30_000 })).recent?.fixtureId).toBe('done');
    expect(fieldNow([ended], field, ctx({ done: NOW - 60_000 })).recent?.fixtureId).toBe('done');
    expect(fieldNow([ended], field, ctx({ done: NOW - 61_000 })).recent).toBeNull();
    // 처음 본 적이 없는 끝난 경기는 결과로 보여 주지 않는다
    expect(fieldNow([ended], field, ctx()).recent).toBeNull();
  });

  it('recent 는 가장 나중에 끝난(처음 본 시각이 늦은) 경기', () => {
    const a = makeEntry({ fixtureId: 'a', status: 'ended', scheduledAt: TODAY_10 });
    const b = makeEntry({ fixtureId: 'b', status: 'ended', scheduledAt: TODAY_11 });
    expect(fieldNow([a, b], field, ctx({ a: NOW - 5_000, b: NOW - 20_000 })).recent?.fixtureId).toBe('a');
  });

  it('진행 중은 예정 시각이 이른 순, 다음은 아직 시작 전인 경기를 시각순', () => {
    const later = makeEntry({ fixtureId: 'later', scheduledAt: TODAY_11 });
    const earlier = makeEntry({ fixtureId: 'earlier', scheduledAt: TODAY_10 });
    const n2 = makeEntry({ fixtureId: 'n2', status: 'scheduled', scoreStatus: 'unavailable', score: null, scheduledAt: kst(TODAY_KST, 14) });
    const n1 = makeEntry({ fixtureId: 'n1', status: 'scheduled', scoreStatus: 'unavailable', score: null, scheduledAt: kst(TODAY_KST, 12) });
    const n3 = makeEntry({ fixtureId: 'n3', status: 'scheduled', scoreStatus: 'unavailable', score: null, scheduledAt: kst('2026-12-07', 9) });
    const now = fieldNow([later, n2, earlier, n3, n1], field, ctx());
    expect(now.live.map((x) => x.fixtureId)).toEqual(['earlier', 'later']);
    expect(now.next.map((x) => x.fixtureId)).toEqual(['n1', 'n2', 'n3']);
    expect(now.field).toBe(field);
  });

  it('오늘 예정 시각이 지난 미시작 경기(지연 시작)는 여전히 다음 경기', () => {
    const delayed = makeEntry({ fixtureId: 'delayed', status: 'scheduled', score: null, scoreStatus: 'unavailable', scheduledAt: kst(TODAY_KST, 9) });
    const later = makeEntry({ fixtureId: 'later', status: 'scheduled', score: null, scoreStatus: 'unavailable', scheduledAt: kst(TODAY_KST, 14) });
    expect(fieldNow([delayed], field, ctx()).next.map((x) => x.fixtureId)).toEqual(['delayed']);
    expect(fieldNow([later, delayed], field, ctx()).next.map((x) => x.fixtureId)).toEqual(['delayed', 'later']);
  });

  it('다른 날(어제)의 옛 scheduled 는 다음 경기가 아니다', () => {
    const yesterday = makeEntry({ fixtureId: 'yesterday', status: 'scheduled', score: null, scoreStatus: 'unavailable', scheduledAt: kst('2026-12-05', 18) });
    expect(fieldNow([yesterday], field, ctx()).next).toEqual([]);
  });

  it('다른 구장 경기는 섞이지 않고, 구장 미정은 구장 없는 경기만 묶는다', () => {
    const mine = makeEntry({ fixtureId: 'mine' });
    const other = makeEntry({ fixtureId: 'other', fieldId: 'field-z', fieldName: 'Z구장' });
    const none = makeEntry({ fixtureId: 'none', fieldId: null, fieldName: null });
    expect(fieldNow([mine, other, none], field, ctx()).live.map((x) => x.fixtureId)).toEqual(['mine']);
    const unassigned = buildFieldList([none]).find((f) => f.id === null)!;
    expect(fieldNow([mine, other, none], unassigned, ctx()).live.map((x) => x.fixtureId)).toEqual(['none']);
  });
});

describe('오늘·다음 경기', () => {
  it('오늘 = 한국 날짜 + 날짜와 무관한 진행 중', () => {
    const lateNight = makeEntry({ fixtureId: 'late-night', status: 'scheduled', scheduledAt: '2026-12-05T15:30:00Z' }); // KST 12/06 00:30
    const justBefore = makeEntry({ fixtureId: 'before', status: 'scheduled', scheduledAt: '2026-12-05T14:59:00Z' }); // KST 12/05 23:59
    const yesterdayLive = makeEntry({ fixtureId: 'carry', status: 'live', scheduledAt: kst('2026-12-05', 23) });
    const noTime = makeEntry({ fixtureId: 'no-time', status: 'scheduled', scheduledAt: null });
    const ids = todayEntries([lateNight, justBefore, yesterdayLive, noTime], TODAY_KST).map((x) => x.fixtureId);
    expect(ids).toEqual(['late-night', 'carry']);
  });

  it('다음 일정은 오늘 남은 예정 경기를 시각순으로 limit 개', () => {
    const mk = (id: string, at: string, over: Partial<PublicScheduleEntry> = {}) => makeEntry({ fixtureId: id, status: 'scheduled', score: null, scoreStatus: 'unavailable', scheduledAt: at, ...over });
    const list = [
      mk('c', kst(TODAY_KST, 15)),
      mk('a', kst(TODAY_KST, 11)),
      mk('past', kst(TODAY_KST, 9)),
      mk('tomorrow', kst('2026-12-07', 10)),
      mk('b', kst(TODAY_KST, 13)),
      mk('d', kst(TODAY_KST, 16)),
      makeEntry({ fixtureId: 'live-now', scheduledAt: kst(TODAY_KST, 12) }),
    ];
    // 오늘 예정 시각이 지난 'past'(지연 시작)도 오늘 할 일로 앞에 선다
    expect(upcomingEntries(list, NOW, TODAY_KST, 3).map((x) => x.fixtureId)).toEqual(['past', 'a', 'b']);
    expect(upcomingEntries(list, NOW, TODAY_KST, 10).map((x) => x.fixtureId)).toEqual(['past', 'a', 'b', 'c', 'd']);
  });

  it('nextMatch 는 날짜와 상관없이 가장 가까운 예정 경기(지금 이후이거나 오늘 지연 시작을 기다리는 경기), 없으면 null', () => {
    const mk = (id: string, at: string, over: Partial<PublicScheduleEntry> = {}) => makeLeagueEntry({ fixtureId: id, status: 'scheduled', score: null, scoreStatus: 'unavailable', scheduledAt: at, ...over });
    const list = [mk('w5', kst('2026-12-20', 10), { round: '5주차' }), mk('w4', kst('2026-12-13', 10), { round: '4주차' }), mk('old', kst('2026-11-29', 10), { round: '2주차' }), makeLeagueEntry({ fixtureId: 'done', status: 'ended' })];
    expect(nextMatch(list, NOW)?.fixtureId).toBe('w4');
    expect(nextMatch(list, NOW)?.round).toBe('4주차');
    expect(nextMatch([list[2], list[3]], NOW)).toBeNull();
    expect(nextMatch([], NOW)).toBeNull();
  });

  it('오늘 남은 경기가 지연 시작 하나뿐이면 그 경기가 다음 경기, 어제의 옛 예정은 아니다', () => {
    const mk = (id: string, at: string) => makeLeagueEntry({ fixtureId: id, status: 'scheduled', score: null, scoreStatus: 'unavailable', scheduledAt: at });
    const delayed = mk('delayed', kst(TODAY_KST, 9));
    const ended = makeLeagueEntry({ fixtureId: 'done', status: 'ended', scheduledAt: TODAY_10 });
    expect(nextMatch([ended, delayed], NOW)?.fixtureId).toBe('delayed');
    expect(nextMatch([ended, delayed, mk('later-week', kst('2026-12-13', 10))], NOW)?.fixtureId).toBe('delayed');
    expect(nextMatch([ended, mk('yesterday', kst('2026-12-05', 18))], NOW)).toBeNull();
  });

  it('받기 주기: 진행 중·오늘 예정·결과 확정 대기가 하나라도 있으면 일, 없으면 아님', () => {
    const idle = [
      makeEntry({ status: 'ended', resultState: 'official' }),
      makeEntry({ status: 'scheduled', scheduledAt: kst('2026-12-07', 10) }),
    ];
    expect(hasPendingWork(idle, TODAY_KST)).toBe(false);
    expect(hasPendingWork([...idle, makeEntry({ status: 'live' })], TODAY_KST)).toBe(true);
    expect(hasPendingWork([...idle, makeEntry({ status: 'scheduled', scheduledAt: TODAY_12 })], TODAY_KST)).toBe(true);
    expect(hasPendingWork([...idle, makeEntry({ status: 'ended', resultState: 'pending' })], TODAY_KST)).toBe(true);
    expect(hasPendingWork([], TODAY_KST)).toBe(false);
  });

  it('오늘 전 가장 최근 경기일의 경기를 시각순으로 돌려준다', () => {
    const mk = (id: string, date: string, hour: number, round: string) => makeLeagueEntry({ fixtureId: id, status: 'ended', round, scheduledAt: kst(date, hour) });
    const list = [mk('w2-b', '2026-11-22', 14, '2주차'), mk('w3-b', '2026-11-29', 14, '3주차'), mk('w3-a', '2026-11-29', 10, '3주차'), mk('w1', '2026-11-15', 10, '1주차'), makeLeagueEntry({ fixtureId: 'today', scheduledAt: TODAY_10 })];
    const past = latestPastMatchday(list, TODAY_KST);
    expect(past?.round).toBe('3주차');
    expect(past?.entries.map((x) => x.fixtureId)).toEqual(['w3-a', 'w3-b']);
    expect(latestPastMatchday([makeLeagueEntry({ scheduledAt: TODAY_10 })], TODAY_KST)).toBeNull();
    expect(latestPastMatchday([], TODAY_KST)).toBeNull();
  });
});

describe('표시 값', () => {
  it('종류 판정: regular_league 만 리그, 리그 방식 대회와 옛 대회는 대회', () => {
    expect([{ kind: 'regular_league' }, { kind: 'regular_tournament' }, { kind: null }].map((d) => scoreboardKindOf(d as never))).toEqual(['league', 'tournament', 'tournament']);
  });

  it('팀 이름 → 자리 이름 → 미정, 리그 away 가 없어도 미정', () => {
    const named = makeEntry();
    expect(sideName(named, 'home')).toBe('합정 FS');
    const slot = makeEntry({ home: { registrationId: 'r', teamId: null, teamName: null }, homeSlotLabel: 'A조 1위' });
    expect(sideName(slot, 'home')).toBe('A조 1위');
    const open = makeEntry({ away: { registrationId: 'r', teamId: null, teamName: null }, awaySlotLabel: null });
    expect(sideName(open, 'away')).toBe('미정');
    expect(sideName(makeLeagueEntry({ away: null }), 'away')).toBe('미정');
    expect(sideName(makeEntry({ home: null, homeSlotLabel: '8강 1경기 승자' }), 'home')).toBe('8강 1경기 승자');
  });

  it('점수가 공개되지 않은 경기는 점수 칸을 쓰지 않는다', () => {
    expect(isScoreVisible(makeEntry({ scoreStatus: 'unavailable' }))).toBe(false);
    expect((['live', 'pending', 'official'] as const).map((s) => isScoreVisible(makeEntry({ scoreStatus: s })))).toEqual([true, true, true]);
  });

  it('visibleScore: 공개되는 점수만 — 비공개 정책이면 점수가 실려 와도, 점수가 없어도 null', () => {
    const score = { home: 3, away: 0, penalties: null };
    expect(visibleScore(makeEntry({ scoreStatus: 'official', score }))).toEqual({ home: 3, away: 0 });
    expect(visibleScore(makeEntry({ scoreStatus: 'pending', score }))).toEqual({ home: 3, away: 0 });
    expect(visibleScore(makeEntry({ scoreStatus: 'unavailable', score }))).toBeNull();
    expect(visibleScore(makeEntry({ scoreStatus: 'official', score: null }))).toBeNull();
  });

  it('결과 사유: FORFEIT → 몰수·기권, 모르는 값·null → null', () => {
    expect(outcomeLabel(makeEntry({ outcome: { reason: 'FORFEIT', note: null } }))).toBe('몰수·기권');
    expect(outcomeLabel(makeEntry({ outcome: { reason: 'ABANDONED', note: null } }))).toBe('경기 중단');
    expect(outcomeLabel(makeEntry({ outcome: { reason: 'X', note: null } as never }))).toBeNull();
    expect(outcomeLabel(makeEntry({ outcome: null }))).toBeNull();
  });

  it('리그 순위 행 맞춤: teamId 로 경기 중 팀을 찾는다(registrationId 없음)', () => {
    expect(standingTeamKey(makeLeagueStanding({ teamId: 't-a' }))).toBe('t-a');
    expect(sideTeamKey(makeLeagueEntry().home!)).toBe(makeLeagueEntry().home!.teamId);
    // 대회의 모집 중에는 teamId 가 비어 registrationId 로 맞춘다
    expect(standingTeamKey(makeStanding({ teamId: null, registrationId: 'reg-9' }))).toBe('reg-9');
    expect(sideTeamKey({ registrationId: 'reg-9', teamId: null, teamName: null })).toBe('reg-9');
    // 둘 다 있으면 순위 행과 경기 쪽이 같은 값을 내야 「경기 중」 칩이 붙는다
    expect(standingTeamKey(makeStanding({ teamId: 'team-1', registrationId: 'reg-1' }))).toBe('team-1');
    expect(sideTeamKey({ registrationId: 'reg-1', teamId: 'team-1', teamName: '합정 FS' })).toBe('team-1');
  });

  it('팀 이름 폭 어림: Pretendard Black(900) 실측 비율로 대문자·넓은 글자·한글 폭을 넉넉히 어림한다', () => {
    expect(teamNameWidthEm('가나다라마바사아자차')).toBeCloseTo(10.4);
    expect(teamNameWidthEm('수용 테스트팀1')).toBeCloseTo(6 * 1.04 + 0.32 + 0.68);
    expect(teamNameWidthEm('FC')).toBeCloseTo(1.68);
    expect(teamNameWidthEm('FC GWNU')).toBeCloseTo(0.84 + 0.84 + 0.32 + 0.84 + 1.08 + 0.84 + 0.84);
    expect(teamNameWidthEm('KUFF ALLSTARS')).toBeGreaterThan(teamNameWidthEm('FC GWNU'));
    expect(teamNameWidthEm('')).toBe(0);
  });

  it('경기 팀 이름 맞춤 폭: 1줄 기준으로 폭을 어림하고, 상대 팀과 균형 하한(0.65배)을 맞춘다', () => {
    expect(teamNameFitEm('FS풋술')).toBeCloseTo(teamNameWidthEm('FS풋술') * 1.08);
    expect(teamNameFitEm('FC GWNU')).toBeCloseTo(teamNameWidthEm('FC GWNU') * 1.08);
    expect(teamNameFitEm('송파 유나이티드')).toBeCloseTo(teamNameWidthEm('송파 유나이티드') * 1.08);
    expect(teamNameFitEm('송파유나이티드FC')).toBeCloseTo(teamNameWidthEm('송파유나이티드FC') * 1.08);
    expect(teamNameFitEm('서울대학교 공과대학 풋살부')).toBeCloseTo(teamNameWidthEm('서울대학교 공과대학 풋살부') * 1.08);
    expect(teamNameFitEm('   ')).toBe(1);
    expect(sideTeamFitEm('FS풋술', '서울대학교 공과대학 풋살부')).toBeCloseTo(
      teamNameFitEm('서울대학교 공과대학 풋살부') * 0.65,
    );
    expect(sideTeamFitEm('서울대학교 공과대학 풋살부', 'FS풋술')).toBeCloseTo(
      teamNameFitEm('서울대학교 공과대학 풋살부'),
    );
  });

  it('폰 세로 이름 맞춤 폭: 두 팀이 같은 크기를 쓰도록 순서와 상관없이 더 긴 이름을 기준으로 한다', () => {
    const long = teamNameFitEm('서울대학교 공과대학 풋살부');
    expect(pairTeamFitEm('FS풋술', '서울대학교 공과대학 풋살부')).toBeCloseTo(long);
    expect(pairTeamFitEm('서울대학교 공과대학 풋살부', 'FS풋술')).toBeCloseTo(long);
  });

  it('순위·골득실·카드 집계 헬퍼: 같은 조 행을 우선 찾고 득실 부호와 카드 수를 정확히 센다', () => {
    const rowA = makeStanding({ groupId: 'group-a', teamId: 'team-home', position: 1, points: 6, goalsFor: 5, goalsAgainst: 1 });
    const rowB = makeStanding({ groupId: 'group-b', registrationId: 'reg-away', teamId: 'team-away', position: 3, sharedRank: 2, points: 1, goalsFor: 1, goalsAgainst: 4 });
    const entry = makeEntry({
      groupId: 'group-a',
      cards: [
        { side: 'home', cardColor: 'YELLOW', participantName: '김민수', jerseyNumber: 10, period: 1, clockMs: 60_000 },
        { side: 'home', cardColor: 'RED', participantName: '박준호', jerseyNumber: 7, period: 2, clockMs: 120_000 },
        { side: 'away', cardColor: 'YELLOW', participantName: '이서준', jerseyNumber: 9, period: 1, clockMs: 180_000 },
      ],
    });
    expect(teamStandingForSide(entry, 'home', [rowB, rowA])).toBe(rowA);
    expect(teamStandingForSide(entry, 'away', [rowB, rowA])).toBe(rowB);
    expect(formatStandingSummary(rowA)).toBe('1위 · 승점 6 · 득실 +4');
    expect(formatStandingSummary(rowB, true)).toBe('2위 · 득실 −3');
    expect(sideCardCounts(entry, 'home')).toEqual({ yellow: 1, red: 1 });
    expect(sideCardCounts(entry, 'away')).toEqual({ yellow: 1, red: 0 });
  });

  it('순위표 단계: 경기 중인 행은 이름 아래 칩 줄만큼 높아 가중치를 얹어 센다 — 한 줄도 판 밖으로 나가지 않게 단계가 내려간다', () => {
    expect(standingsDensity(6, 0)).toBe('roomy');
    expect(standingsDensity(5, 1)).toBe('roomy');
    expect(standingsDensity(6, 1)).toBe('normal');
    expect(standingsDensity(5, 4)).toBe('normal');
    expect(standingsDensity(6, 3)).toBe('normal');
    expect(standingsDensity(6, 4)).toBe('dense');
    expect(standingsDensity(6, 6)).toBe('dense');
  });

  it('머리 장소: 대회는 detail.venue, 리그는 오늘 경기장 하나면 이름·여럿이면 n곳·없으면 null', () => {
    expect(headerPlace('tournament', { venue: '망원 시민체육공원' }, [])).toBe('망원 시민체육공원');
    expect(headerPlace('tournament', { venue: null }, [lg()])).toBeNull();
    expect(headerPlace('league', { venue: '시즌 대표 경기장' }, [lg(), lg({ fixtureId: 'b' })])).toBe('망원 풋살장');
    expect(headerPlace('league', { venue: '시즌 대표 경기장' }, [lg(), lg({ fixtureId: 'b', venue: '성수 풋살장' }), lg({ fixtureId: 'c', venue: '합정 풋살장' })])).toBe('경기장 3곳');
    expect(headerPlace('league', { venue: '시즌 대표 경기장' }, [])).toBeNull();
    expect(headerPlace('league', { venue: null }, [lg({ venue: null })])).toBeNull();
  });
});

describe('격자 배치', () => {
  it('격자 배치', () => {
    expect([1, 2, 4, 5, 7, 13].map((n) => bGridLayout(n))).toEqual([
      { cols: 1, rows: 1, perPage: 1, pages: 1 },
      { cols: 2, rows: 1, perPage: 2, pages: 1 },
      { cols: 2, rows: 2, perPage: 4, pages: 1 },
      { cols: 3, rows: 2, perPage: 6, pages: 1 },
      { cols: 3, rows: 2, perPage: 6, pages: 2 },
      { cols: 3, rows: 2, perPage: 6, pages: 3 },
    ]);
  });

  it('3곳은 2×2, 6곳은 3×2 한 쪽, 구장이 없어도 한 쪽', () => {
    expect(bGridLayout(3)).toEqual({ cols: 2, rows: 2, perPage: 4, pages: 1 });
    expect(bGridLayout(6)).toEqual({ cols: 3, rows: 2, perPage: 6, pages: 1 });
    expect(bGridLayout(0)).toEqual({ cols: 1, rows: 1, perPage: 1, pages: 1 });
  });
});

describe('오른쪽 판 — 대회', () => {
  const standingsFor = (groupId: string, groupName: string, count = 4): PublicStandingRow[] =>
    Array.from({ length: count }, (_, i) => makeStanding({ groupId, groupName, registrationId: `${groupId}-r${i + 1}`, teamId: `${groupId}-t${i + 1}`, teamName: `${groupName} ${i + 1}팀`, position: i + 1 }));

  const groupsAB8 = [
    makeGroup({ id: 'group-b', name: 'B조', sortOrder: 2, advanceCount: 2 }),
    makeGroup({ id: 'group-a', name: 'A조', sortOrder: 1, advanceCount: 2 }),
    makeGroup({ id: 'group-qf', name: '8강', phase: 'quarter', sortOrder: 3, advanceCount: null }),
    makeGroup({ id: 'group-sf', name: '4강', phase: 'semi', sortOrder: 4, advanceCount: null }),
  ];
  const standings = [...standingsFor('group-a', 'A조'), ...standingsFor('group-b', 'B조')];
  const detailWithGroupsAB8 = makeDetail({
    groups: groupsAB8,
    fixtures: [makeDetailFixture({ id: 'q1', groupId: 'group-qf', fixtureNumber: 1 }), makeDetailFixture({ id: 's1', groupId: 'group-sf', fixtureNumber: 1, round: 'semi' })],
  });
  const input = (over: Partial<RightPanelInput> = {}) => ({ standings, entries: [], entriesById: new Map<string, PublicScheduleEntry>(), todayKst: TODAY_KST, ...over });

  it('순위 쪽에 진출선, 결선은 대진 쪽', () => {
    const pages = rightPanelPages(detailWithGroupsAB8, input());
    expect(pages.map((p) => p.title)).toEqual(['A조 순위', 'B조 순위', '결선 대진']);
    expect(pages[0]).toMatchObject({ kind: 'standings', groupId: 'group-a', cutAfter: 2, cutLabel: '2위까지 8강' });
    expect(pages[2]).toMatchObject({ kind: 'bracket' });
  });

  it('진출선 이름은 가장 작은 sortOrder 의 결선 조, 결선 조가 없으면 「N위까지 진출」, 진출 수가 없으면 선 없음', () => {
    const semiFirst = makeDetail({ groups: [makeGroup({ id: 'group-a', name: 'A조', advanceCount: 1 }), makeGroup({ id: 'g-qf', phase: 'quarter', sortOrder: 9 }), makeGroup({ id: 'g-sf', phase: 'semi', sortOrder: 5 })] });
    expect(rightPanelPages(semiFirst, input())[0]).toMatchObject({ cutAfter: 1, cutLabel: '1위까지 4강' });
    const noKnockout = makeDetail({ groups: [makeGroup({ id: 'group-a', name: 'A조', advanceCount: 2 })] });
    expect(rightPanelPages(noKnockout, input())[0]).toMatchObject({ cutAfter: 2, cutLabel: '2위까지 진출' });
    const noAdvance = makeDetail({ groups: [makeGroup({ id: 'group-a', name: 'A조', advanceCount: null })] });
    expect(rightPanelPages(noAdvance, input())[0]).toMatchObject({ cutAfter: null, cutLabel: null });
  });

  it('순위는 position 순이고, 모두가 진출하면 선을 긋지 않는다', () => {
    const shuffled = [...standingsFor('group-a', 'A조')].reverse();
    const page = rightPanelPages(makeDetail({ groups: [makeGroup({ id: 'group-a', name: 'A조', advanceCount: 4 })] }), input({ standings: shuffled }))[0];
    expect(page.kind === 'standings' && page.rows.map((r) => r.position)).toEqual([1, 2, 3, 4]);
    expect(page).toMatchObject({ cutAfter: null, cutLabel: null });
  });

  it('순위 행이 없는 조는 쪽이 없고, 한 쪽의 무게가 10 을 넘으면 고르게 나눠 둘째 쪽부터 제목 끝에 2, 선은 선이 있는 쪽에만', () => {
    const detail = makeDetail({ groups: [makeGroup({ id: 'group-a', name: 'A조', advanceCount: 2 }), makeGroup({ id: 'group-b', name: 'B조', sortOrder: 2, advanceCount: 2 }), makeGroup({ id: 'g-qf', phase: 'quarter', sortOrder: 5 })] });
    const pages = rightPanelPages(detail, input({ standings: standingsFor('group-a', 'A조', 12) }));
    expect(pages.map((p) => p.title)).toEqual(['A조 순위', 'A조 순위 2']);
    expect(pages[0]).toMatchObject({ cutAfter: 2, cutLabel: '2위까지 8강' });
    expect(pages[1]).toMatchObject({ cutAfter: null, cutLabel: null });
    expect(pages[0].kind === 'standings' && pages[0].rows).toHaveLength(6);
    expect(pages[1].kind === 'standings' && pages[1].rows.map((r) => r.position)).toEqual([7, 8, 9, 10, 11, 12]);
  });

  describe('순위 쪽 나눔 — 행의 무게(경기 중 아님 1 · 경기 중 1.65)가 쪽마다 10 이하', () => {
    const oneGroup = makeDetail({ groups: [makeGroup({ id: 'group-a', name: 'A조', advanceCount: null })] });
    /** 앞에서부터 `liveTeams` 팀이 경기 중이도록 두 팀씩 한 경기로 묶는다(홀수면 마지막 경기의 상대는 순위표 밖 팀). */
    const liveEntries = (liveTeams: number) =>
      Array.from({ length: Math.ceil(liveTeams / 2) }, (_, i) =>
        makeEntry({
          fixtureId: `live-${i}`,
          status: 'live',
          home: { registrationId: `group-a-r${2 * i + 1}`, teamId: `group-a-t${2 * i + 1}`, teamName: `A조 ${2 * i + 1}팀` },
          away:
            2 * i + 2 <= liveTeams
              ? { registrationId: `group-a-r${2 * i + 2}`, teamId: `group-a-t${2 * i + 2}`, teamName: `A조 ${2 * i + 2}팀` }
              : { registrationId: 'outside-r', teamId: 'outside-t', teamName: '밖의 팀' },
        }),
      );
    const sizes = (count: number, liveTeams = 0) =>
      rightPanelPages(oneGroup, input({ standings: standingsFor('group-a', 'A조', count), entries: liveEntries(liveTeams) })).map((page) =>
        page.kind === 'standings' ? page.rows.length : -1,
      );

    it('경기가 없으면 10행까지 한 쪽 — 7~10팀 조도 예전처럼 한 쪽에 남는다', () => {
      expect(sizes(6)).toEqual([6]);
      expect(sizes(7)).toEqual([7]);
      expect(sizes(10)).toEqual([10]);
    });

    it('경기 중인 행이 무게를 더해 10 을 넘으면 쪽을 고르게 나눈다 — 10팀 중 6팀 경기 중(13.9) 은 5+5', () => {
      expect(sizes(10, 6)).toEqual([5, 5]);
    });

    it('6팀이 모두 경기 중이어도(9.9) 한 쪽이다', () => {
      expect(sizes(6, 6)).toEqual([6]);
    });

    it('7팀은 4팀이 경기 중일 때(9.6) 한 쪽이고, 6팀이 경기 중일 때(10.9) 4+3', () => {
      expect(sizes(7, 4)).toEqual([7]);
      expect(sizes(7, 6)).toEqual([4, 3]);
    });

    it('상한을 넘는 행 수는 쪽 수를 먼저 정해 고르게 나눈다 — 한 줄만 남은 쪽이 생기지 않는다', () => {
      expect(sizes(11)).toEqual([6, 5]);
      expect(sizes(13)).toEqual([7, 6]);
      expect(sizes(21)).toEqual([7, 7, 7]);
    });

    it('경기 중 팀은 지금 live 인 경기의 두 팀뿐이다 — 끝났거나 예정인 경기의 팀은 세지 않는다', () => {
      const notLive = liveEntries(10).map((entry) => ({ ...entry, status: 'ended' as const }));
      const pages = rightPanelPages(oneGroup, input({ standings: standingsFor('group-a', 'A조', 10), entries: notLive }));

      expect(pages.map((page) => page.kind === 'standings' && page.rows.length)).toEqual([10]);
    });
  });

  it('진출선이 쪽 경계에 닿으면 — 마지막 줄 아래(6위까지)이거나 다음 쪽 첫 줄 아래(7위까지), 한 번만 그린다', () => {
    const cutAt = (advanceCount: number, count = 12) =>
      rightPanelPages(
        makeDetail({ groups: [makeGroup({ id: 'group-a', name: 'A조', advanceCount }), makeGroup({ id: 'g-qf', phase: 'quarter', sortOrder: 5 })] }),
        input({ standings: standingsFor('group-a', 'A조', count) }),
      ).map((page) => (page.kind === 'standings' ? page.cutAfter : 'x'));

    expect(cutAt(6)).toEqual([6, null]);
    expect(cutAt(7)).toEqual([null, 1]);
    expect(cutAt(12)).toEqual([null, null]);
    // 쪽이 셋이면(9행씩) 선은 실제 쪽 크기를 기준으로 제 쪽에 선다
    expect(cutAt(11, 25)).toEqual([null, 2, null]);
  });

  describe('대진 쪽', () => {
    const koGroups = (count: number) =>
      Array.from({ length: count }, (_, i) => makeGroup({ id: `ko-${i}`, name: `결선${i + 1}`, phase: 'round16', sortOrder: 10 + i }));
    const fixturesOf = (count: number) => Array.from({ length: count }, (_, i) => makeDetailFixture({ id: `kf-${i}`, groupId: `ko-${i}`, fixtureNumber: 1 }));

    it('결선 조는 sortOrder 순 칸, 4칸 넘으면 쪽을 나눈다', () => {
      const detail = makeDetail({ groups: [...koGroups(5)].reverse(), fixtures: fixturesOf(5) });
      const pages = rightPanelPages(detail, input({ standings: [] }));
      expect(pages.map((p) => p.title)).toEqual(['결선 대진', '결선 대진 2']);
      expect(pages[0].kind === 'bracket' && pages[0].columns.map((c) => c.title)).toEqual(['결선1', '결선2', '결선3', '결선4']);
      expect(pages[1].kind === 'bracket' && pages[1].columns.map((c) => c.title)).toEqual(['결선5']);
    });

    it('칸 안 경기는 fixtureNumber 순, 경기 없는 칸·취소된 경기는 빼고, 결선 조가 비면 쪽이 없다', () => {
      const detail = makeDetail({
        groups: koGroups(2),
        fixtures: [
          makeDetailFixture({ id: 'k2', groupId: 'ko-0', fixtureNumber: 2 }),
          makeDetailFixture({ id: 'k1', groupId: 'ko-0', fixtureNumber: 1 }),
          makeDetailFixture({ id: 'kx', groupId: 'ko-0', fixtureNumber: 3, liveStatus: 'cancelled' }),
        ],
      });
      const page = rightPanelPages(detail, input({ standings: [] }))[0];
      expect(page.kind === 'bracket' && page.columns.map((c) => [c.groupId, c.matches.map((m) => m.fixtureId)])).toEqual([['ko-0', ['k1', 'k2']]]);
      expect(rightPanelPages(makeDetail({ groups: koGroups(2) }), input({ standings: [] }))).toEqual([]);
    });

    describe('한 칸 8경기 넘으면 쪽을 더 만든다(R22)', () => {
      const column = (groupId: string, name: string, count: number, sortOrder: number) => ({
        group: makeGroup({ id: groupId, name, phase: 'round16', sortOrder }),
        fixtures: Array.from({ length: count }, (_, i) => makeDetailFixture({ id: `${groupId}-${i + 1}`, groupId, fixtureNumber: i + 1 })),
      });
      const pagesOf = (...columns: ReturnType<typeof column>[]) => {
        const detail = makeDetail({ groups: columns.map((c) => c.group), fixtures: columns.flatMap((c) => c.fixtures) });
        return rightPanelPages(detail, input({ standings: [] })).flatMap((page) => (page.kind === 'bracket' ? [page] : []));
      };
      const ids = (page: ReturnType<typeof pagesOf>[number]) => page.columns.flatMap((c) => c.matches.map((m) => m.fixtureId));

      it('8경기까지는 한 쪽', () => {
        expect(pagesOf(column('a', '16강', 8, 1)).map((p) => p.title)).toEqual(['결선 대진']);
      });

      it('9경기 칸은 두 쪽 — 처음 8경기와 나머지 1경기, 빠지는 경기 없음', () => {
        const pages = pagesOf(column('a', '16강', 9, 1));
        expect(pages.map((p) => p.title)).toEqual(['결선 대진', '결선 대진 2']);
        expect(ids(pages[0])).toEqual(Array.from({ length: 8 }, (_, i) => `a-${i + 1}`));
        expect(ids(pages[1])).toEqual(['a-9']);
        expect(pages[1].columns[0].title).toBe('16강 2');
      });

      it('16경기 칸은 8 + 8, 17경기 칸은 세 쪽', () => {
        const sixteen = pagesOf(column('a', '32강', 16, 1));
        expect(sixteen.map((p) => ids(p).length)).toEqual([8, 8]);
        expect(new Set(sixteen.flatMap(ids)).size).toBe(16);
        expect(pagesOf(column('a', '32강', 17, 1)).map((p) => ids(p).length)).toEqual([8, 8, 1]);
      });

      it('여러 칸이 한 쪽에 있으면 긴 칸만 다음 쪽으로 이어지고, 짧은 칸은 첫 쪽에만 있다', () => {
        const pages = pagesOf(column('a', '32강', 16, 1), column('b', '16강', 8, 2), column('c', '8강', 4, 3), column('d', '4강', 2, 4));
        expect(pages.map((p) => p.columns.map((c) => [c.groupId, c.matches.length]))).toEqual([
          [['a', 8], ['b', 8], ['c', 4], ['d', 2]],
          [['a', 8]],
        ]);
      });

      it('칸 쪽 나누기(4칸)와 경기 쪽 나누기가 함께 — 쪽 제목은 이어서 번호', () => {
        const columns = [1, 2, 3, 4, 5].map((n) => column(`k${n}`, `결선${n}`, n === 2 ? 9 : 1, n));
        const pages = pagesOf(...columns);
        expect(pages.map((p) => [p.title, ids(p).length])).toEqual([['결선 대진', 11], ['결선 대진 2', 1], ['결선 대진 3', 1]]);
      });
    });

    const bracketMatches = (fixtures: ReturnType<typeof makeDetailFixture>[], entries: PublicScheduleEntry[] = []) => {
      const detail = makeDetail({ groups: koGroups(1), fixtures: fixtures.map((f) => ({ ...f, groupId: 'ko-0' })) });
      const page = rightPanelPages(detail, input({ standings: [], entries, entriesById: new Map(entries.map((x) => [x.fixtureId, x])) }))[0];
      if (page.kind !== 'bracket') throw new Error('대진 쪽이 아니에요');
      return page.columns[0].matches;
    };

    it('대진 칸: 진행 중이면 일정 점수, 끝났으면 상세 결과·승부차기 승자', () => {
      const liveEntry = makeEntry({ fixtureId: 'live-fx', status: 'live', score: { home: 1, away: 0, penalties: null } });
      const matches = bracketMatches(
        [
          makeDetailFixture({ id: 'live-fx', fixtureNumber: 1, liveStatus: 'live' }),
          makeDetailFixture({
            id: 'pk-fx',
            fixtureNumber: 2,
            liveStatus: 'ended',
            result: { homeScore: 1, awayScore: 1, hasPenalty: true, homePenaltyScore: 4, awayPenaltyScore: 3, note: null, recordedAt: '2026-12-06T02:00:00.000Z', goals: [] },
          }),
          makeDetailFixture({
            id: 'away-fx',
            fixtureNumber: 3,
            liveStatus: 'ended',
            result: { homeScore: 0, awayScore: 2, hasPenalty: false, homePenaltyScore: null, awayPenaltyScore: null, note: null, recordedAt: '2026-12-06T02:00:00.000Z', goals: [] },
          }),
          makeDetailFixture({ id: 'wait-fx', fixtureNumber: 4 }),
        ],
        [liveEntry],
      );
      expect(matches[0]).toMatchObject({ fixtureId: 'live-fx', state: 'live', score: { home: 1, away: 0 }, penalties: null, winner: null });
      expect(matches[1]).toMatchObject({ state: 'ended', score: { home: 1, away: 1 }, penalties: { home: 4, away: 3 }, winner: 'home' });
      expect(matches[2]).toMatchObject({ state: 'ended', score: { home: 0, away: 2 }, penalties: null, winner: 'away' });
      expect(matches[3]).toMatchObject({ state: 'scheduled', score: null, penalties: null, winner: null });
    });

    it('끝났지만 승부차기 없는 동점이면 승자 없음, 진행 중인데 점수가 공개 안 되면 점수 칸 없음', () => {
      const hidden = makeEntry({ fixtureId: 'hid', status: 'live', scoreStatus: 'unavailable', score: null });
      const matches = bracketMatches(
        [
          makeDetailFixture({
            id: 'draw',
            fixtureNumber: 1,
            liveStatus: 'ended',
            result: { homeScore: 2, awayScore: 2, hasPenalty: false, homePenaltyScore: null, awayPenaltyScore: null, note: null, recordedAt: '2026-12-06T02:00:00.000Z', goals: [] },
          }),
          makeDetailFixture({ id: 'hid', fixtureNumber: 2, liveStatus: 'live' }),
        ],
        [hidden],
      );
      expect(matches[0]).toMatchObject({ state: 'ended', winner: null, penalties: null });
      expect(matches[1]).toMatchObject({ state: 'live', score: null });
    });

    it('끝났는데 상세 결과가 아직 없으면 일정 응답의 점수로 보인다', () => {
      const endedEntry = makeEntry({ fixtureId: 'fresh', status: 'ended', scoreStatus: 'official', score: { home: 3, away: 1, penalties: null } });
      const matches = bracketMatches([makeDetailFixture({ id: 'fresh', fixtureNumber: 1 })], [endedEntry]);
      expect(matches[0]).toMatchObject({ state: 'ended', score: { home: 3, away: 1 }, winner: 'home' });
    });

    it('대진 카드의 확정되지 않은 팀은 자리 설명 대신 TBD 로 짧게 보이고, 확정된 팀 이름은 그대로 둔다', () => {
      const entryTbd = makeEntry({
        fixtureId: 'f2',
        home: { registrationId: 'r1', teamId: null, teamName: null },
        away: { registrationId: 'r2', teamId: 't2', teamName: '성수 FC' },
        homeSlotLabel: '12팀 첫 라운드 2경기 승자',
      });
      const matches = bracketMatches(
        [
          makeDetailFixture({ id: 'f1', fixtureNumber: 1, homeTeamName: 'TBD', homeSlotLabel: 'A조 1위', awayTeamName: null, awaySlotLabel: '4강 2경기 승자' }),
          makeDetailFixture({ id: 'f2', fixtureNumber: 2, homeTeamName: '합정 FS', awayTeamName: '성수 FC' }),
        ],
        [entryTbd],
      );
      expect(matches[0]).toMatchObject({ home: 'TBD', away: 'TBD' });
      expect(matches[1]).toMatchObject({ home: 'TBD', away: '성수 FC' });
    });
  });
});

describe('오른쪽 판 — 리그', () => {
  const rows = (count: number, groupName = '1부') =>
    Array.from({ length: count }, (_, i) => makeLeagueStanding({ groupName, teamId: `t-${i + 1}`, teamName: `팀${i + 1}`, position: i + 1 }));
  const twelveLeagueRows = rows(12);
  const todayLeague = [lg({ fixtureId: 'm2', scheduledAt: TODAY_11 }), lg({ fixtureId: 'm1', scheduledAt: TODAY_10 })];
  const input = (over: Partial<RightPanelInput> = {}) => ({
    standings: twelveLeagueRows,
    entries: todayLeague,
    entriesById: new Map<string, PublicScheduleEntry>(),
    todayKst: TODAY_KST,
    ...over,
  });

  it('리그 오른쪽 판: 순위 → 그날 경기, 대진 쪽 없음, 진출선 없음', () => {
    const pages = rightPanelPages(makeLeagueDetail(), input());
    expect(pages.map((p) => p.title)).toEqual(['1부 순위', '1부 순위 2', '3주차 경기']);
    expect(pages.some((p) => p.kind === 'bracket')).toBe(false);
    expect(pages[0]).toMatchObject({ cutAfter: null, cutLabel: null });
    expect(pages[0].kind === 'standings' && pages[0].rows).toHaveLength(6);
    expect(pages[2].kind === 'matchday' && pages[2].entries.map((x) => x.fixtureId)).toEqual(['m1', 'm2']);
  });

  it('리그 판에서 groups 가 비어 있어도 순위는 일정 응답의 groupId 로 묶는다', () => {
    const pages = rightPanelPages(makeLeagueDetail(), input({ standings: [...rows(2, '1부'), ...rows(2, '2부').map((r) => ({ ...r, groupId: 'league-2' }))], entries: [] }));
    expect(pages.map((p) => p.title)).toEqual(['1부 순위', '2부 순위']);
  });

  it('리그: 오늘 경기가 없으면 가장 최근 지난 주차 결과, 끝난 리그는 최종 순위, 리그 순위 이름은 그대로', () => {
    const lastWeek = [lg({ fixtureId: 'w2', round: '2주차', status: 'ended', scheduledAt: kst('2026-11-29', 10) })];
    expect(rightPanelPages(makeLeagueDetail(), input({ standings: rows(3), entries: lastWeek })).map((p) => p.title)).toEqual(['1부 순위', '2주차 결과']);
    expect(rightPanelPages(makeLeagueDetail(), input({ standings: rows(3, '리그 순위'), entries: lastWeek })).map((p) => p.title)).toEqual(['리그 순위', '2주차 결과']);
    expect(rightPanelPages(makeLeagueDetail({ status: 'completed' }), input({ standings: rows(3), entries: lastWeek })).map((p) => p.title)).toEqual(['최종 순위', '2주차 결과']);
  });

  it('오늘 경기가 둘 이상의 주차에 걸치면 오늘 경기, 경기가 전혀 없으면 경기 쪽 없음', () => {
    const mixed = [lg({ fixtureId: 'a', round: '3주차', scheduledAt: TODAY_10 }), lg({ fixtureId: 'b', round: '2주차', status: 'live', scheduledAt: kst('2026-12-05', 23) })];
    expect(rightPanelPages(makeLeagueDetail(), input({ standings: rows(2), entries: mixed })).map((p) => p.title)).toEqual(['1부 순위', '오늘 경기']);
    expect(rightPanelPages(makeLeagueDetail(), input({ standings: rows(2), entries: [] })).map((p) => p.title)).toEqual(['1부 순위']);
  });

  it('그날 경기는 8줄씩 쪽을 나눈다', () => {
    const many = Array.from({ length: 9 }, (_, i) => lg({ fixtureId: `x${i}`, scheduledAt: kst(TODAY_KST, 9 + i) }));
    const pages = rightPanelPages(makeLeagueDetail(), input({ standings: [], entries: many }));
    expect(pages.map((p) => p.title)).toEqual(['3주차 경기', '3주차 경기 2']);
    expect(pages.map((p) => (p.kind === 'matchday' ? p.entries.length : -1))).toEqual([8, 1]);
  });

  it('구장 칸 여부는 그날 경기 전체로 정한다(R25) — 쪽마다 따로 정하지 않는다', () => {
    const matchdayPages = (entries: PublicScheduleEntry[]) =>
      rightPanelPages(makeLeagueDetail(), input({ standings: [], entries })).flatMap((page) => (page.kind === 'matchday' ? [page] : []));
    const nine = (otherField: boolean) =>
      Array.from({ length: 9 }, (_, i) =>
        lg({ fixtureId: `y${i}`, scheduledAt: kst(TODAY_KST, 9 + i), ...(otherField && i === 8 ? { fieldId: 'field-b', fieldName: '합정 풋살장' } : {}) }),
      );

    expect(matchdayPages(nine(true)).map((p) => p.fieldColumn)).toEqual([true, true]);
    expect(matchdayPages(nine(false)).map((p) => p.fieldColumn)).toEqual([false, false]);
  });

  it('순위도 경기도 없으면 쪽이 없다', () => {
    expect(rightPanelPages(makeLeagueDetail(), input({ standings: [], entries: [] }))).toEqual([]);
  });

  it('리그 방식 대회(kind=regular_tournament)는 대회 쪽으로 간다 — 그날 경기 쪽이 없다', () => {
    const pages = rightPanelPages(makeDetail({ format: 'league', groups: [makeGroup({ id: 'group-a', name: '리그' })] }), input({ standings: [makeStanding({ groupId: 'group-a', groupName: '리그' })] }));
    expect(pages.map((p) => p.title)).toEqual(['리그 순위']);
  });
});

describe('availableScoreboardOptions — 대회 공개 범위별 표시 항목', () => {
  it('풋살 조별리그 대회는 다섯 항목을 모두 고를 수 있다', () => {
    const detail = makeDetail({ sport: { code: 'futsal', name: '풋살' }, groups: [makeGroup({ phase: 'group' })] });
    expect(availableScoreboardOptions({ detail })).toEqual(['standing', 'fouls', 'cards', 'scorers', 'clock']);
  });

  it('축구 대회는 팀 파울이 빠지고, 실제 경기에 teamFouls 가 실렸을 때만 나온다', () => {
    const soccer = makeDetail({ sport: { code: 'soccer', name: '축구' }, groups: [makeGroup({ phase: 'group' })] });
    expect(availableScoreboardOptions({ detail: soccer })).toEqual(['standing', 'cards', 'scorers', 'clock']);
    expect(
      availableScoreboardOptions({
        detail: soccer,
        entries: [makeEntry({ teamFouls: { periodNumber: 1, threshold: 5, home: 2, away: 1 } })],
      }),
    ).toEqual(['standing', 'fouls', 'cards', 'scorers', 'clock']);
  });

  it('풋살이어도 showTeamFouls 가 꺼져 있으면 팀 파울을 뺀다', () => {
    const detail = makeDetail({
      sport: { code: 'futsal', name: '풋살' },
      groups: [makeGroup({ phase: 'group' })],
      showTeamFouls: false,
    });
    expect(availableScoreboardOptions({ detail })).toEqual(['standing', 'cards', 'scorers', 'clock']);
  });

  it('결선 토너먼트만 있고 순위 행이 없으면 순위·골득실을 뺀다', () => {
    const knockoutOnly = makeDetail({
      groups: [makeGroup({ id: 'qf', name: '8강', phase: 'quarter' })],
    });
    expect(availableScoreboardOptions({ detail: knockoutOnly, standings: [] })).toEqual(['fouls', 'cards', 'scorers', 'clock']);
  });

  it('정규 리그는 groups 가 비어 있어도 순위·골득실을 포함한다', () => {
    expect(availableScoreboardOptions({ detail: makeLeagueDetail() })).toEqual(['standing', 'fouls', 'cards', 'scorers', 'clock']);
  });

  it('진행 중·끝난 경기의 점수가 모두 비공개(unavailable)면 점수·시계 의존 항목을 뺀다', () => {
    const detail = makeDetail({ groups: [makeGroup({ phase: 'group' })] });
    const withheld = makeEntry({ status: 'live', scoreStatus: 'unavailable', score: null, clock: null });
    expect(availableScoreboardOptions({ detail, entries: [withheld] })).toEqual(['standing']);
  });

  it('예정 경기뿐이거나 전 경기가 status_only 면 그에 맞게 거른다', () => {
    const detail = makeDetail({ groups: [makeGroup({ phase: 'group' })] });
    const scheduledLive = makeEntry({ status: 'scheduled', scoreStatus: 'unavailable', visibilityMode: 'live' });
    const statusOnly = makeEntry({ status: 'scheduled', scoreStatus: 'unavailable', visibilityMode: 'status_only' });
    expect(availableScoreboardOptions({ detail, entries: [scheduledLive] })).toEqual(['standing', 'fouls', 'cards', 'scorers', 'clock']);
    expect(availableScoreboardOptions({ detail, entries: [statusOnly] })).toEqual(['standing']);
  });

  it('상세 응답에 groups 필드가 빠져 있어도 크래시하지 않고 안전하게 순위를 포함한다', () => {
    const partial = makeDetail();
    delete (partial as Partial<typeof partial>).groups;
    expect(availableScoreboardOptions({ detail: partial })).toEqual(['standing', 'fouls', 'cards', 'scorers', 'clock']);
  });

  it('운영자 표시 설정(scoreboardDisplayOptions)에서 false 로 끈 항목은 대회·스포츠 지원과 무관하게 제외된다', () => {
    const base: ScoreboardScopeDetail = {
      ...makeDetail({ sport: { code: 'futsal', name: '풋살' }, groups: [makeGroup({ phase: 'group' })] }),
    };

    expect(
      availableScoreboardOptions({
        detail: { ...base, scoreboardDisplayOptions: { fouls: false, cards: false } },
      }),
    ).toEqual(['standing', 'scorers', 'clock']);

    expect(
      availableScoreboardOptions({
        detail: {
          ...base,
          scoreboardDisplayOptions: { standing: false, fouls: false, cards: false, scorers: false, clock: false },
        },
      }),
    ).toEqual([]);

    expect(availableScoreboardOptions({ detail: { ...base, scoreboardDisplayOptions: null } })).toEqual([
      'standing',
      'fouls',
      'cards',
      'scorers',
      'clock',
    ]);
    expect(availableScoreboardOptions({ detail: { ...base, scoreboardDisplayOptions: {} } })).toEqual([
      'standing',
      'fouls',
      'cards',
      'scorers',
      'clock',
    ]);

    const soccer: ScoreboardScopeDetail = {
      ...makeDetail({ sport: { code: 'soccer', name: '축구' }, groups: [makeGroup({ phase: 'group' })] }),
      scoreboardDisplayOptions: { fouls: true, standing: false },
    };
    expect(availableScoreboardOptions({ detail: soccer })).toEqual(['cards', 'scorers', 'clock']);
  });

  it('maskDisabledOptionsForHref 는 허용되지 않은 항목을 true 로 유지해 불필요한 hide 파라미터를 막는다', () => {
    const masked = maskDisabledOptionsForHref(
      { ...DEFAULT_SCOREBOARD_OPTIONS, fouls: false, scorers: false },
      ['standing', 'scorers', 'clock'],
    );
    expect(masked).toEqual({
      standing: true,
      fouls: true,
      cards: true,
      scorers: false,
      clock: true,
    });
  });
});

describe('결선 대진 연결선(bracketPageEdges)', () => {
  it('명시적 bracketSources 를 우선해 12강 · 8강 · 4강 · 결승 연결과 확정 여부(decided)를 만든다', () => {
    const detail = makeDetail({
      groups: [
        makeGroup({ id: 'g-r12', name: '12팀 첫 라운드', phase: 'round12', sortOrder: 1 }),
        makeGroup({ id: 'g-qf', name: '8강', phase: 'quarter', sortOrder: 2 }),
        makeGroup({ id: 'g-sf', name: '4강', phase: 'semi', sortOrder: 3 }),
        makeGroup({ id: 'g-f', name: '결승', phase: 'final', sortOrder: 4 }),
      ],
      fixtures: [
        makeDetailFixture({
          id: 'r12-1',
          groupId: 'g-r12',
          fixtureNumber: 1,
          liveStatus: 'ended',
          homeTeamName: '곰빵은 가면가',
          awayTeamName: 'VORTEX FS',
          result: { homeScore: 1, awayScore: 0, hasPenalty: false, homePenaltyScore: null, awayPenaltyScore: null, note: null, recordedAt: TODAY_10, goals: [] },
        }),
        makeDetailFixture({ id: 'r12-2', groupId: 'g-r12', fixtureNumber: 2, liveStatus: 'live' }),
        makeDetailFixture({ id: 'qf-1', groupId: 'g-qf', fixtureNumber: 5, bracketSources: [{ fixtureId: 'r12-1', outcome: 'WINNER', side: 'AWAY' }] }),
        makeDetailFixture({ id: 'qf-2', groupId: 'g-qf', fixtureNumber: 6, bracketSources: [{ fixtureId: 'r12-2', outcome: 'WINNER', side: 'AWAY' }] }),
        makeDetailFixture({
          id: 'sf-1',
          groupId: 'g-sf',
          fixtureNumber: 9,
          bracketSources: [
            { fixtureId: 'qf-1', outcome: 'WINNER', side: 'HOME' },
            { fixtureId: 'qf-2', outcome: 'WINNER', side: 'AWAY' },
            // 인접 이전 칸이 아닌 소스(off-page/skip)는 무시된다
            { fixtureId: 'r12-1', outcome: 'WINNER', side: 'HOME' },
          ],
        }),
        makeDetailFixture({ id: 'f-1', groupId: 'g-f', fixtureNumber: 11, bracketSources: [{ fixtureId: 'sf-1', outcome: 'WINNER', side: 'HOME' }] }),
      ],
    });
    const page = rightPanelPages(detail, { standings: [], entries: [], entriesById: new Map(), todayKst: TODAY_KST })[0];
    expect(page.kind).toBe('bracket');
    if (page.kind !== 'bracket') return;

    const edges = bracketPageEdges(page.columns);
    expect(edges).toEqual([
      { id: 'r12-1:qf-1:away', sourceFixtureId: 'r12-1', targetFixtureId: 'qf-1', side: 'away', decided: true },
      { id: 'r12-2:qf-2:away', sourceFixtureId: 'r12-2', targetFixtureId: 'qf-2', side: 'away', decided: false },
      { id: 'qf-1:sf-1:home', sourceFixtureId: 'qf-1', targetFixtureId: 'sf-1', side: 'home', decided: false },
      { id: 'qf-2:sf-1:away', sourceFixtureId: 'qf-2', targetFixtureId: 'sf-1', side: 'away', decided: false },
      { id: 'sf-1:f-1:home', sourceFixtureId: 'sf-1', targetFixtureId: 'f-1', side: 'home', decided: false },
    ]);
  });

  it('bracketSources 가 없는 기존 토너먼트는 2:1 표준 비율 및 12강→8강 1:1 비율로 추론한다', () => {
    const edges = bracketPageEdges([
      {
        groupId: 'g-r12',
        title: '12강 첫 라운드',
        phase: 'round12',
        matches: [
          { fixtureId: 'r1', home: 'A', away: 'B', score: { home: 2, away: 0 }, penalties: null, state: 'ended', winner: 'home' },
          { fixtureId: 'r2', home: 'C', away: 'D', score: null, penalties: null, state: 'scheduled', winner: null },
        ],
      },
      {
        groupId: 'g-qf',
        title: '8강',
        phase: 'quarter',
        matches: [
          { fixtureId: 'q1', home: '시드1', away: 'TBD', score: null, penalties: null, state: 'scheduled', winner: null },
          { fixtureId: 'q2', home: '시드2', away: 'TBD', score: null, penalties: null, state: 'scheduled', winner: null },
        ],
      },
      {
        groupId: 'g-sf',
        title: '4강',
        phase: 'semi',
        matches: [
          { fixtureId: 's1', home: 'TBD', away: 'TBD', score: null, penalties: null, state: 'scheduled', winner: null },
        ],
      },
    ]);

    expect(edges).toEqual([
      { id: 'r1:q1:away', sourceFixtureId: 'r1', targetFixtureId: 'q1', side: 'away', decided: true },
      { id: 'r2:q2:away', sourceFixtureId: 'r2', targetFixtureId: 'q2', side: 'away', decided: false },
      { id: 'q1:s1:home', sourceFixtureId: 'q1', targetFixtureId: 's1', side: 'home', decided: false },
      { id: 'q2:s1:away', sourceFixtureId: 'q2', targetFixtureId: 's1', side: 'away', decided: false },
    ]);
  });
});

describe('오른쪽 판의 한 쪽 양(layout) — TV 기본과 폰 세로', () => {
  const rows = (count: number) =>
    Array.from({ length: count }, (_, i) => makeStanding({ groupId: 'group-a', groupName: 'A조', registrationId: `r${i + 1}`, teamId: `t${i + 1}`, teamName: `${i + 1}팀`, position: i + 1 }));
  const oneGroup = makeDetail({ groups: [makeGroup({ id: 'group-a', name: 'A조', advanceCount: 2 })] });
  const input = (count: number): RightPanelInput => ({ standings: rows(count), entries: [], entriesById: new Map(), todayKst: TODAY_KST });
  const sizes = (layout?: typeof PORTRAIT_RIGHT_PANEL_LAYOUT) =>
    rightPanelPages(oneGroup, input(10), layout).map((page) => (page.kind === 'standings' ? page.rows.length : 0));

  it('layout 을 주지 않으면 TV 와 같다 — 10팀 조는 한 쪽, 결선은 한 칸 8경기', () => {
    expect(sizes()).toEqual([10]);
    expect(sizes(TV_RIGHT_PANEL_LAYOUT)).toEqual([10]);
  });

  it('폰 세로 layout 은 같은 10팀을 고르게 나눠 담고 순서와 인원은 그대로다', () => {
    const pages = rightPanelPages(oneGroup, input(10), PORTRAIT_RIGHT_PANEL_LAYOUT);
    const positions = pages.flatMap((page) => (page.kind === 'standings' ? page.rows.map((row) => row.position) : []));
    expect(positions).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(Math.max(...sizes(PORTRAIT_RIGHT_PANEL_LAYOUT))).toBeLessThanOrEqual(PORTRAIT_RIGHT_PANEL_LAYOUT.standingsPageLoad);
    expect(sizes(PORTRAIT_RIGHT_PANEL_LAYOUT).length).toBeGreaterThan(2);
  });

  it('결선 한 칸의 경기는 layout 의 칸당 경기 수에서 쪽이 나뉘고 이어지는 칸 이름에 쪽 번호가 붙는다', () => {
    const detail = makeDetail({
      groups: [makeGroup({ id: 'group-qf', name: '8강', phase: 'quarter', sortOrder: 1, advanceCount: null })],
      fixtures: [1, 2, 3].map((n) => makeDetailFixture({ id: `q${n}`, groupId: 'group-qf', fixtureNumber: n })),
    });
    const base = { standings: [], entries: [], entriesById: new Map<string, PublicScheduleEntry>(), todayKst: TODAY_KST };
    expect(rightPanelPages(detail, base).map((page) => page.title)).toEqual(['결선 대진']);
    expect(rightPanelPages(detail, base, PORTRAIT_RIGHT_PANEL_LAYOUT).map((page) => page.title)).toEqual(['결선 대진', '결선 대진 2']);
  });
});

describe('폰 세로의 「다음 경기」 쪽', () => {
  const sched = (id: string, hour: number, overrides: Partial<PublicScheduleEntry> = {}) =>
    e('A', { fixtureId: id, status: 'scheduled', scoreStatus: 'unavailable', score: null, clock: null, scheduledAt: kst(TODAY_KST, hour), ...overrides });
  const standingsPage: RightPanelPage = { kind: 'standings', groupId: 'g', title: 'A조 순위', rows: [], cutAfter: null, cutLabel: null };

  it('오늘 남은 예정 경기를 시각순으로 3개까지 담고 구장이 둘 이상이면 구장 칸을 둔다', () => {
    const entries = [sched('n4', 15), sched('n1', 11), sched('n2', 12), sched('n3', 13, { fieldName: 'B', fieldId: 'id-B' })];
    const page = upcomingMatchdayPage(entries, NOW, TODAY_KST, [standingsPage]);
    expect(page).toMatchObject({ kind: 'matchday', title: '다음 경기', fieldColumn: true });
    expect(page?.kind === 'matchday' && page.entries.map((entry) => entry.fixtureId)).toEqual(['n1', 'n2', 'n3']);
  });

  it('남은 예정 경기가 없거나 그날 경기 쪽이 이미 있으면 쪽을 더하지 않는다', () => {
    expect(upcomingMatchdayPage([], NOW, TODAY_KST, [standingsPage])).toBeNull();
    const matchday: RightPanelPage = { kind: 'matchday', title: '3주차 경기', entries: [], fieldColumn: false };
    expect(upcomingMatchdayPage([sched('n1', 11)], NOW, TODAY_KST, [standingsPage, matchday])).toBeNull();
  });
});

describe('scoreWidthEm — 큰 점수가 차지할 폭 어림', () => {
  it('자리마다 0.6em 에 가운데 구분 0.9em — 2 : 1 은 2.1, 10 : 2 는 2.7, 10 : 12 는 3.3', () => {
    expect(scoreWidthEm(2, 1)).toBeCloseTo(2.1);
    expect(scoreWidthEm(10, 2)).toBeCloseTo(2.7);
    expect(scoreWidthEm(10, 12)).toBeCloseTo(3.3);
  });
});
