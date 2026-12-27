import { render, screen, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { PublicScheduleEntry, PublicStandingRow } from '@/components/public-game-records/types';
import { competitionFixtureName } from '@/lib/tournament-round-label';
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
import { SB_NOW_MS } from '@/test/scoreboard-fake-clock';
import { BoardC, CNextStrip } from './board-c';
import type { ClockAnchor } from './scoreboard-clock';
import { SCOREBOARD_TIMING } from './scoreboard-constants';

/** 한국 시각 2026-12-06 시·분(또는 다른 날짜)을 UTC ISO 로. 시험 러너의 타임존과 무관하다. */
function kst(hour: number, minute = 0, date = SB_TODAY_KST): string {
  return new Date(Date.parse(`${date}T00:00:00.000Z`) + ((hour - 9) * 60 + minute) * 60_000).toISOString();
}

const NOW = SB_NOW_MS; // 14:08:21
const NEXT_WEEK = '2026-12-12';
const LAST_WEEK = '2026-11-29';

const anchor = (periodNumber: number, elapsedMs: number, over: Partial<ClockAnchor> = {}): ClockAnchor => ({
  periodNumber,
  elapsedMs,
  isPaused: false,
  anchoredAtMs: NOW,
  ...over,
});

const side = (key: string, teamName: string) => ({ registrationId: `reg-${key}`, teamId: `team-${key}`, teamName });

const FIELD_NAMES = ['A', 'B', 'C', 'D', 'E', 'F'];

/** 진행 중 경기. `field` 는 'A'..'F', 구장 id 는 `field-a` 꼴. */
function liveAt(field: string, overrides: Partial<PublicScheduleEntry> = {}): PublicScheduleEntry {
  return makeEntry({
    fixtureId: `fx-${field}`,
    fieldId: `field-${field.toLowerCase()}`,
    fieldName: `${field}구장`,
    home: side(`${field}-h`, `${field}홈`),
    away: side(`${field}-a`, `${field}원정`),
    status: 'live',
    score: { home: 0, away: 0, penalties: null },
    clock: { periodNumber: 1, elapsedMs: 120_000, isPaused: false },
    ...overrides,
  });
}

function scheduledAt(field: string, hour: number, minute: number, overrides: Partial<PublicScheduleEntry> = {}): PublicScheduleEntry {
  return liveAt(field, {
    fixtureId: `fx-${field}-sched`,
    status: 'scheduled',
    scoreStatus: 'unavailable',
    score: null,
    clock: null,
    scheduledAt: kst(hour, minute),
    resultState: 'pending',
    ...overrides,
  });
}

function endedAt(field: string, overrides: Partial<PublicScheduleEntry> = {}): PublicScheduleEntry {
  return liveAt(field, {
    fixtureId: `fx-${field}-end`,
    status: 'ended',
    resultState: 'official',
    scoreStatus: 'official',
    score: { home: 2, away: 1, penalties: null },
    clock: null,
    scheduledAt: kst(9, 0),
    ...overrides,
  });
}

type BoardProps = ComponentProps<typeof BoardC>;

function boardProps(over: Partial<BoardProps> = {}): BoardProps {
  return {
    entries: [],
    detail: makeDetail(),
    standings: [],
    clocks: new Map(),
    nowMs: NOW,
    frozenAtMs: null,
    endedSeenAtMs: new Map(),
    todayKst: SB_TODAY_KST,
    focus: null,
    startedAtMs: NOW,
    ...over,
  };
}

function renderBoard(over: Partial<BoardProps> = {}) {
  const props = boardProps(over);
  const view = render(<BoardC {...props} />);
  return { ...view, at: (nowMs: number) => view.rerender(<BoardC {...props} nowMs={nowMs} />) };
}

const left = () => document.querySelector('[data-sb-left]') as HTMLElement;
const right = () => document.querySelector('[data-sb-right]') as HTMLElement;
const rightTitle = () => within(right()).getByRole('heading', { level: 2 }).textContent;

/** 대회 상세: A·B 조(2위까지 진출) + 8강·4강 결선 조. */
const groupsAB = [
  makeGroup({ id: 'group-a', name: 'A조', sortOrder: 1, advanceCount: 2 }),
  makeGroup({ id: 'group-b', name: 'B조', sortOrder: 2, advanceCount: 2 }),
  makeGroup({ id: 'group-qf', name: '8강', phase: 'quarter', sortOrder: 3, advanceCount: null }),
  makeGroup({ id: 'group-sf', name: '4강', phase: 'semi', sortOrder: 4, advanceCount: null }),
];

function standingsFor(groupId: string, groupName: string, count = 4): PublicStandingRow[] {
  return Array.from({ length: count }, (_, i) =>
    makeStanding({
      groupId,
      groupName,
      registrationId: `${groupId}-r${i + 1}`,
      teamId: `${groupId}-t${i + 1}`,
      teamName: `${groupName}${i + 1}팀`,
      position: i + 1,
    }),
  );
}

const tournamentDetail = makeDetail({
  groups: groupsAB,
  fixtures: [
    makeDetailFixture({ id: 'q1', groupId: 'group-qf', fixtureNumber: 1 }),
    makeDetailFixture({ id: 's1', groupId: 'group-sf', fixtureNumber: 1, round: 'semi' }),
  ],
});
const twoGroups = [...standingsFor('group-a', 'A조'), ...standingsFor('group-b', 'B조')];

describe('왼쪽 「지금 경기」', () => {
  it('팀·점수·시계(진행 막대 없음) — 경기 이름은 운영자 제목이 있으면 그대로', () => {
    const entry = liveAt('A', {
      displayTitle: 'A조 3경기',
      home: side('h', 'FC 성수'),
      away: side('a', '망원 유나이티드'),
      score: { home: 2, away: 1, penalties: null },
      clock: { periodNumber: 2, elapsedMs: 754_000, isPaused: false },
      periodMinutes: [15, 15],
    });
    renderBoard({ entries: [entry], clocks: new Map([[entry.fixtureId, anchor(2, 754_000)]]) });

    const panel = within(left());
    expect(panel.getByRole('heading', { name: 'A구장 · A조 3경기' })).toBeInTheDocument();
    expect(panel.queryByText('지금 경기')).toBeNull();
    expect(panel.getByText('경기 중')).toBeInTheDocument();
    expect(panel.getByText('FC 성수')).toBeInTheDocument();
    expect(panel.getByText('망원 유나이티드')).toBeInTheDocument();
    expect(panel.getByRole('img', { name: '2 대 1' })).toBeInTheDocument();
    expect(panel.getByText('후반 12:34')).toBeInTheDocument();
    expect(left().querySelector('[data-sb-progress]')).toBeNull();
    expect(left().querySelector('[data-fixture-id]')).toHaveAttribute('data-fixture-id', entry.fixtureId);
  });

  it('운영자 제목이 없으면 competitionFixtureName 결과 그대로', () => {
    const entry = liveAt('A', { displayTitle: null, groupName: 'A조', round: 'group_r1', legNumber: 1 });
    renderBoard({ entries: [entry] });

    const name = competitionFixtureName({ groupName: 'A조', round: 'group_r1', legNumber: 1, displayTitle: null });
    expect(within(left()).getByText(`A구장 · ${name}`)).toBeInTheDocument();
  });

  it('조 이름과 라운드 앞 단어가 겹치면(예: 「1-1 · 예선 · A조」 + 「예선 1R」) 중복 단어를 덜어낸다', () => {
    const entry = liveAt('A', { displayTitle: null, groupName: '1-1 · 예선 · A조', round: '예선 1R', legNumber: 1 });
    renderBoard({ entries: [entry] });

    expect(within(left()).getByRole('heading', { name: 'A구장 · 1-1 · 예선 · A조 · 1R' })).toBeInTheDocument();
  });

  it('단판 시계는 접두어가 없고 진행 막대를 그리지 않는다', () => {
    const entry = liveAt('A', { periodCount: 1, periodMinutes: [20], clock: { periodNumber: 1, elapsedMs: 754_000, isPaused: false } });
    renderBoard({ entries: [entry], clocks: new Map([[entry.fixtureId, anchor(1, 754_000)]]) });

    expect(within(left()).getByText('12:34')).toBeInTheDocument();
    expect(left().querySelector('[data-sb-progress]')).toBeNull();
  });

  it('연결이 끊기면 시계가 멈춘 값에서 흐르지 않는다', () => {
    const entry = liveAt('A', { periodMinutes: [15, 15] });
    const clocks = new Map([[entry.fixtureId, anchor(1, 60_000)]]);
    renderBoard({ entries: [entry], clocks, nowMs: NOW + 30_000, frozenAtMs: NOW + 5_000 });

    expect(within(left()).getByText('전반 1:05')).toBeInTheDocument();
  });

  it('진행 중이 둘이면 20초마다 넘기고 「1 / 2」 → 「2 / 2」 → 다시 「1 / 2」', () => {
    const a = liveAt('A');
    const b = liveAt('B');
    const { at } = renderBoard({ entries: [b, a] });

    expect(within(left()).getByText('1 / 2')).toBeInTheDocument();
    expect(left().querySelector('[data-fixture-id]')).toHaveAttribute('data-fixture-id', 'fx-A');

    at(NOW + SCOREBOARD_TIMING.cLeftLiveMs - 1);
    expect(within(left()).getByText('1 / 2')).toBeInTheDocument();

    at(NOW + SCOREBOARD_TIMING.cLeftLiveMs);
    expect(within(left()).getByText('2 / 2')).toBeInTheDocument();
    expect(left().querySelector('[data-fixture-id]')).toHaveAttribute('data-fixture-id', 'fx-B');

    at(NOW + 2 * SCOREBOARD_TIMING.cLeftLiveMs);
    expect(within(left()).getByText('1 / 2')).toBeInTheDocument();
  });

  it('진행 중이 하나면 쪽 번호가 없다', () => {
    renderBoard({ entries: [liveAt('A')] });

    expect(within(left()).queryByText(/\d \/ \d/)).toBeNull();
  });

  it('focus 가 있으면 그 경기로 바꾸고 20초를 거기서부터 다시 센다', () => {
    const entries = [liveAt('A'), liveAt('B'), liveAt('C')];
    const focus = { fixtureId: 'fx-C', sinceMs: NOW + 5_000 };
    const { at } = renderBoard({ entries, focus, nowMs: NOW + 5_000 });

    expect(left().querySelector('[data-fixture-id]')).toHaveAttribute('data-fixture-id', 'fx-C');
    expect(within(left()).getByText('3 / 3')).toBeInTheDocument();

    at(NOW + 5_000 + SCOREBOARD_TIMING.cLeftLiveMs - 1);
    expect(left().querySelector('[data-fixture-id]')).toHaveAttribute('data-fixture-id', 'fx-C');

    at(NOW + 5_000 + SCOREBOARD_TIMING.cLeftLiveMs);
    expect(left().querySelector('[data-fixture-id]')).toHaveAttribute('data-fixture-id', 'fx-A');
  });

  it('focus 가 진행 중이 아닌 경기를 가리키면 무시한다', () => {
    renderBoard({ entries: [liveAt('A'), endedAt('B')], focus: { fixtureId: 'fx-B-end', sinceMs: NOW } });

    expect(left().querySelector('[data-fixture-id]')).toHaveAttribute('data-fixture-id', 'fx-A');
  });

  it('진행 중이 없으면 방금 끝난 경기의 결과 — 60초가 지나면 다음 경기', () => {
    const justEnded = endedAt('A', { scheduledAt: kst(13, 30) });
    const next = scheduledAt('C', 14, 20);
    const seen = new Map([[justEnded.fixtureId, NOW - 10_000]]);
    const { at } = renderBoard({ entries: [justEnded, next], endedSeenAtMs: seen });

    expect(within(left()).getByRole('heading', { name: '방금 끝난 경기' })).toBeInTheDocument();
    expect(within(left()).getByRole('img', { name: '2 대 1' })).toBeInTheDocument();
    expect(within(left()).getByText('경기 끝')).toBeInTheDocument();

    at(NOW - 10_000 + SCOREBOARD_TIMING.resultHoldMs + 1);
    expect(within(left()).getByRole('heading', { name: '다음 경기' })).toBeInTheDocument();
    expect(within(left()).getByText('14:20 시작')).toBeInTheDocument();
    expect(left().querySelector('[data-sb-score]')).toBeNull();
    expect(left().querySelector('[data-sb-score-note]')).toHaveTextContent('vs');
  });

  it('몰수로 끝난 경기는 경기 끝 옆에 몰수·기권', () => {
    const forfeit = endedAt('A', {
      score: { home: 3, away: 0, penalties: null },
      outcome: { reason: 'FORFEIT', note: '불참' },
    });
    renderBoard({ entries: [forfeit], endedSeenAtMs: new Map([[forfeit.fixtureId, NOW - 5_000]]) });

    expect(within(left()).getByText('경기 끝')).toBeInTheDocument();
    expect(within(left()).getByText('몰수·기권')).toBeInTheDocument();
  });

  it('점수가 비공개인 진행 중 경기는 점수 대신 「경기 중」 — 득점자·점수 숫자가 어디에도 새지 않는다', () => {
    const hidden = liveAt('A', {
      scoreStatus: 'unavailable',
      score: null,
      clock: null,
      periodBreak: null,
      scorers: [{ side: 'home', participantName: '김민수', jerseyNumber: 10, period: 1, clockMs: 60_000 }],
    });
    // 응답이 점수를 실어 보내도 scoreStatus 가 공개를 허락하지 않으면 그리지 않는다
    const hiddenSecond = liveAt('B', { scoreStatus: 'unavailable', score: { home: 3, away: 0, penalties: null }, clock: null, periodBreak: null });
    renderBoard({ entries: [hidden, hiddenSecond] });

    expect(left().querySelector('[data-sb-score-note]')).toHaveTextContent('경기 중');
    expect(screen.queryByText('김민수')).toBeNull();
    expect(screen.queryByRole('img', { name: /\d 대 \d/ })).toBeNull();
    const line = left().querySelector('[data-sb-other]') as HTMLElement;
    expect(within(line).getByText('경기 중')).toBeInTheDocument();
  });
});

describe('왼쪽 「다른 구장」 줄', () => {
  it('구장 · 두 팀 · 점수 · 상태 칩 한 줄씩', () => {
    const entries = [
      liveAt('A'),
      liveAt('B', { home: side('b-h', '상암 FC'), away: side('b-a', '용산 블루'), clock: null, periodBreak: 'halftime' }),
      scheduledAt('C', 14, 20, { home: side('c-h', '신촌 FC'), away: side('c-a', '이태원 유나이티드') }),
      endedAt('D', {
        resultState: 'pending',
        scoreStatus: 'pending',
        score: { home: 1, away: 3, penalties: null },
        home: side('d-h', '홍대 시티'),
        away: side('d-a', '공덕 FC'),
      }),
    ];
    renderBoard({ entries });

    const lines = [...left().querySelectorAll<HTMLElement>('[data-sb-other]')];
    expect(lines.map((line) => line.getAttribute('data-fixture-id'))).toEqual(['fx-B', 'fx-C-sched', 'fx-D-end']);

    const [b, c, d] = lines;
    expect(within(b).getByText('B구장')).toBeInTheDocument();
    expect(within(b).getByText('상암 FC')).toBeInTheDocument();
    expect(within(b).getByText('하프타임')).toBeInTheDocument();
    expect(within(b).getByRole('img', { name: '0 대 0' })).toBeInTheDocument();
    expect(within(c).getByText('C구장')).toBeInTheDocument();
    expect(within(c).getByText('이태원 유나이티드')).toBeInTheDocument();
    expect(within(c).getByText('14:20 시작')).toBeInTheDocument();
    expect(within(c).queryByRole('img')).toBeNull();
    expect(within(d).getByText('D구장')).toBeInTheDocument();
    expect(within(d).getByText('결과 확인 중')).toBeInTheDocument();
    expect(within(d).getByRole('img', { name: '1 대 3' })).toBeInTheDocument();
  });

  it('구장마다 진행 중 → 방금 끝남 → 오늘 다음 경기 순으로 한 경기만 보인다', () => {
    const entries = [
      liveAt('A'),
      liveAt('B'),
      scheduledAt('B', 15, 0, { fixtureId: 'fx-B-later' }),
      endedAt('C', { fixtureId: 'fx-C-recent', scheduledAt: kst(13, 0) }),
      scheduledAt('C', 15, 0, { fixtureId: 'fx-C-later' }),
      endedAt('D', { fixtureId: 'fx-D-old', scheduledAt: kst(9, 0) }),
      endedAt('D', { fixtureId: 'fx-D-old2', scheduledAt: kst(11, 0) }),
    ];
    renderBoard({ entries, endedSeenAtMs: new Map([['fx-C-recent', NOW - 20_000]]) });

    const ids = [...left().querySelectorAll('[data-sb-other]')].map((line) => line.getAttribute('data-fixture-id'));
    expect(ids).toEqual(['fx-B', 'fx-C-recent', 'fx-D-old2']);
  });

  it('다른 구장 줄은 오늘 경기만 본다 — 다음 주 경기가 있어도 오늘 끝난 경기가 보인다', () => {
    const nextWeek = scheduledAt('B', 10, 0, { fixtureId: 'fx-B-nextweek', scheduledAt: kst(10, 0, NEXT_WEEK) });
    renderBoard({ entries: [liveAt('A'), endedAt('B', { fixtureId: 'fx-B-end' }), nextWeek] });

    const ids = [...left().querySelectorAll('[data-sb-other]')].map((line) => line.getAttribute('data-fixture-id'));
    expect(ids).toEqual(['fx-B-end']);
  });

  it('3줄까지 그리고 넘으면 「외 N곳」 — 왼쪽에 크게 나온 구장은 세지 않는다', () => {
    renderBoard({ entries: FIELD_NAMES.map((name) => liveAt(name)) });

    expect(left().querySelectorAll('[data-sb-other]')).toHaveLength(3);
    expect(within(left()).getByText('외 2곳')).toBeInTheDocument();
  });

  it('딱 3곳이면 「외」 줄이 없다', () => {
    renderBoard({ entries: ['A', 'B', 'C', 'D'].map((name) => liveAt(name)) });

    expect(left().querySelectorAll('[data-sb-other]')).toHaveLength(3);
    expect(within(left()).queryByText(/^외 /)).toBeNull();
  });

  it('구장 미정 경기는 「구장 미정」 줄로 보인다', () => {
    renderBoard({ entries: [liveAt('A'), liveAt('B', { fieldId: null, fieldName: null })] });

    const line = left().querySelector('[data-sb-other]') as HTMLElement;
    expect(within(line).getByText('구장 미정')).toBeInTheDocument();
  });

  it('취소된 경기만 있는 구장은 줄에도 「외 N곳」에도 세지 않는다', () => {
    const cancelled = liveAt('B', { status: 'cancelled', scoreStatus: 'unavailable', score: null, clock: null });
    renderBoard({ entries: [liveAt('A'), cancelled] });

    expect(left().querySelector('[data-sb-other]')).toBeNull();
  });

  it('다른 구장이 없으면 줄 묶음 자체가 없다', () => {
    renderBoard({ entries: [liveAt('A')] });

    expect(left().querySelector('[data-sb-other]')).toBeNull();
    expect(within(left()).queryByLabelText('다른 구장')).toBeNull();
  });
});

describe('왼쪽이 비는 날 (R9) — 오늘 경기 없음 · 모두 끝남', () => {
  it('오늘 경기가 없으면 왼쪽 판에만 빈 상태, 오른쪽 판은 계속 넘긴다', () => {
    const nextWeek = makeEntry({ fixtureId: 'fx-next', status: 'scheduled', scoreStatus: 'unavailable', score: null, clock: null, scheduledAt: kst(10, 0, NEXT_WEEK) });
    const { at } = renderBoard({ entries: [nextWeek], detail: tournamentDetail, standings: twoGroups });

    expect(within(left()).getByRole('heading', { name: '오늘은 경기가 없어요' })).toBeInTheDocument();
    expect(within(left()).getByText('다음 경기 12월 12일 (토) 10:00')).toBeInTheDocument();
    expect(left().querySelector('[data-sb-empty]')).toHaveAttribute('data-placement', 'left');
    expect(within(right()).queryByText('오늘은 경기가 없어요')).toBeNull();
    expect(rightTitle()).toBe('A조 순위');

    at(NOW + SCOREBOARD_TIMING.cRightPageMs);
    expect(rightTitle()).toBe('B조 순위');
  });

  it('모든 경기가 끝났으면 왼쪽은 「모든 경기가 끝났어요」, 오른쪽은 순위·대진을 계속 보여 준다', () => {
    const { at } = renderBoard({ entries: [endedAt('A')], detail: tournamentDetail, standings: twoGroups });

    expect(within(left()).getByRole('heading', { name: '모든 경기가 끝났어요' })).toBeInTheDocument();
    expect(rightTitle()).toBe('A조 순위');

    at(NOW + 2 * SCOREBOARD_TIMING.cRightPageMs);
    expect(rightTitle()).toBe('결선 대진');
  });

  it('방금 끝난 마지막 경기는 60초 동안 결과를 먼저 보여 준다', () => {
    const last = endedAt('A', { scheduledAt: kst(14, 0) });
    renderBoard({ entries: [last], endedSeenAtMs: new Map([[last.fixtureId, NOW - 5_000]]) });

    expect(within(left()).getByRole('heading', { name: '방금 끝난 경기' })).toBeInTheDocument();
    expect(within(left()).queryByText('모든 경기가 끝났어요')).toBeNull();
  });

  it('결과 확정을 기다리는 마지막 경기만 남았으면 그 경기를 「마지막 경기」로 보인다', () => {
    const pending = endedAt('A', { resultState: 'pending', scoreStatus: 'pending', scheduledAt: kst(13, 0) });
    renderBoard({ entries: [pending] });

    expect(within(left()).getByRole('heading', { name: '마지막 경기' })).toBeInTheDocument();
    expect(within(left()).getByText('결과 확인 중')).toBeInTheDocument();
  });
});

describe('오른쪽 판 — 대회', () => {
  const liveSeongsu = liveAt('A', { home: { registrationId: 'group-a-r1', teamId: 'group-a-t1', teamName: 'A조1팀' } });

  it('15초마다 다음 쪽 — A조 순위 → B조 순위 → 결선 대진 → 처음', () => {
    const { at } = renderBoard({ entries: [liveSeongsu], detail: tournamentDetail, standings: twoGroups });

    expect(rightTitle()).toBe('A조 순위');
    at(NOW + SCOREBOARD_TIMING.cRightPageMs - 1);
    expect(rightTitle()).toBe('A조 순위');
    at(NOW + SCOREBOARD_TIMING.cRightPageMs);
    expect(rightTitle()).toBe('B조 순위');
    at(NOW + 2 * SCOREBOARD_TIMING.cRightPageMs);
    expect(rightTitle()).toBe('결선 대진');
    at(NOW + 3 * SCOREBOARD_TIMING.cRightPageMs);
    expect(rightTitle()).toBe('A조 순위');
  });

  it('오른쪽 머리 줄에 다음 화면 배지를 간결히 보이고, 15초마다 넘어간다(알약 줄·쪽 번호·진행 막대 없음)', () => {
    const { at } = renderBoard({ entries: [liveSeongsu], detail: tournamentDetail, standings: twoGroups });

    expect(screen.queryByTestId('c-rot')).toBeNull();
    expect(right().querySelector('[data-sb-timer]')).toBeNull();
    expect(screen.getByTestId('c-rot-next')).toHaveTextContent('다음 · B조 순위');

    at(NOW + SCOREBOARD_TIMING.cRightPageMs);
    expect(screen.getByTestId('c-rot-next')).toHaveTextContent('다음 · 결선 대진');

    at(NOW + 2 * SCOREBOARD_TIMING.cRightPageMs);
    expect(screen.getByTestId('c-rot-next')).toHaveTextContent('다음 · A조 순위');
  });

  it('쪽이 하나면 다음 화면 배지도 없고 넘기지 않는다', () => {
    const { at } = renderBoard({
      entries: [liveAt('A')],
      detail: makeDetail({ groups: [makeGroup({ id: 'group-a', name: 'A조', advanceCount: null })] }),
      standings: standingsFor('group-a', 'A조'),
    });

    expect(screen.queryByTestId('c-rot')).toBeNull();
    expect(screen.queryByTestId('c-rot-next')).toBeNull();
    expect(right().querySelector('[data-sb-timer]')).toBeNull();
    expect(within(right()).queryByText(/다음 ·/)).toBeNull();

    at(NOW + 10 * SCOREBOARD_TIMING.cRightPageMs);
    expect(rightTitle()).toBe('A조 순위');
  });

  it('쪽이 하나도 없으면 오른쪽 판을 그리지 않는다', () => {
    renderBoard({ entries: [liveAt('A')], detail: makeDetail({ groups: [] }), standings: [] });

    expect(right()).toBeNull();
    expect(within(left()).getByText('경기 중')).toBeInTheDocument();
  });

  it('순위표: 순위 · 팀 · 경기 · 승 · 무 · 패 · 득실 · 승점, 득실은 +2 · 0 · −2(U+2212)', () => {
    const rows = [
      makeStanding({ groupId: 'group-a', registrationId: 'r1', teamId: 't1', teamName: '합정 FS', position: 1, wins: 2, draws: 1, losses: 0, goalsFor: 6, goalsAgainst: 4, points: 7 }),
      makeStanding({ groupId: 'group-a', registrationId: 'r2', teamId: 't2', teamName: '연남 SC', position: 2, sharedRank: 2, wins: 1, draws: 1, losses: 1, goalsFor: 3, goalsAgainst: 3, points: 4 }),
      makeStanding({ groupId: 'group-a', registrationId: 'r3', teamId: 't3', teamName: '망원 FC', position: 3, sharedRank: 2, wins: 0, draws: 1, losses: 2, goalsFor: 1, goalsAgainst: 3, points: 1 }),
    ];
    renderBoard({ detail: makeDetail({ groups: [makeGroup({ id: 'group-a', name: 'A조', advanceCount: null })] }), standings: rows });

    const headers = within(right()).getAllByRole('columnheader').map((th) => th.textContent);
    expect(headers).toEqual(['순위', '팀', '경기', '승', '무', '패', '득실', '승점']);
    const cells = (name: string) =>
      within(within(right()).getByRole('row', { name: new RegExp(name) })).getAllByRole('cell').map((td) => td.textContent);
    expect(cells('합정 FS')).toEqual(['1', '합정 FS', '3', '2', '1', '0', '+2', '7']);
    expect(cells('연남 SC')).toEqual(['2', '연남 SC', '3', '1', '1', '1', '0', '4']);
    expect(cells('망원 FC')).toEqual(['2', '망원 FC', '3', '0', '1', '2', '−2', '1']);
  });

  it('진출선은 그 순위 아래 한 번, 머리에 「2위까지 8강」', () => {
    renderBoard({ detail: tournamentDetail, standings: twoGroups });

    expect(within(right()).getByText('2위까지 8강')).toBeInTheDocument();
    const cut = right().querySelectorAll('[data-cut]');
    expect(cut).toHaveLength(1);
    expect(cut[0]).toHaveTextContent('A조2팀');
  });

  it('지금 경기 중인 팀 행에만 「경기 중」 칩 — 행과 경기는 teamId ?? registrationId 로 맞춘다', () => {
    const liveByRegistration = liveAt('A', { home: { registrationId: 'group-a-r1', teamId: null, teamName: null }, away: side('x', '밖의팀') });
    const liveByTeam = liveAt('B', { home: { registrationId: 'other-reg', teamId: 'group-a-t3', teamName: 'A조3팀' }, away: side('y', '밖의팀2') });
    const [, ...rest] = standingsFor('group-a', 'A조');
    const rows = [
      makeStanding({ groupId: 'group-a', groupName: 'A조', registrationId: 'group-a-r1', teamId: null, teamName: 'A조1팀', position: 1 }),
      ...rest,
    ];
    renderBoard({ entries: [liveByRegistration, liveByTeam], detail: tournamentDetail, standings: rows });

    const chipRows = within(right())
      .getAllByRole('row')
      .filter((row) => within(row).queryByText('경기 중') !== null)
      .map((row) => row.textContent);
    expect(chipRows).toHaveLength(2);
    expect(chipRows[0]).toContain('A조1팀');
    expect(chipRows[1]).toContain('A조3팀');
  });

  describe('경기 중 칩이 붙은 행', () => {
    const NAMES = ['수용 테스트팀1', '수용 테스트팀2', '수용 테스트팀3', '가나다라마바사아자차', '수용 테스트팀5', '수용 테스트팀6'];
    const oneGroup = makeDetail({ groups: [makeGroup({ id: 'group-a', name: 'A조', advanceCount: null })] });
    const rowsOf = (count: number) =>
      NAMES.slice(0, count).map((teamName, i) =>
        makeStanding({ groupId: 'group-a', groupName: 'A조', registrationId: `group-a-r${i + 1}`, teamId: `group-a-t${i + 1}`, teamName, position: i + 1 }),
      );
    const teamOf = (i: number) => ({ registrationId: `group-a-r${i}`, teamId: `group-a-t${i}`, teamName: NAMES[i - 1] });
    /** 앞에서부터 `liveTeams` 팀이 경기 중이도록 두 팀씩 한 경기로 묶는다. */
    const liveFor = (liveTeams: number) =>
      Array.from({ length: Math.ceil(liveTeams / 2) }, (_, i) =>
        liveAt(FIELD_NAMES[i], { home: teamOf(2 * i + 1), away: 2 * i + 2 <= liveTeams ? teamOf(2 * i + 2) : side('x', '밖의팀') }),
      );
    const table = () => within(right()).getByRole('table');
    const bodyRows = () => within(table()).getAllByRole('row').slice(1);

    it('경기 중인 행도 팀 이름이 처음부터 끝까지 그대로 있고 칩 글자가 같은 행에 있다 — 이름을 JS 로 자르지 않는다', () => {
      renderBoard({ entries: liveFor(4), detail: oneGroup, standings: rowsOf(6) });

      const rows = bodyRows();
      for (const [index, name] of NAMES.slice(0, 4).entries()) {
        expect(within(rows[index]).getByText(name)).toBeInTheDocument();
        expect(within(rows[index]).getByText('경기 중')).toBeInTheDocument();
        expect(rows[index].textContent).not.toContain('…');
      }
      expect(within(rows[4]).queryByText('경기 중')).toBeNull();
    });

    it('표에는 가장 긴 팀 이름의 폭 어림이 실린다 — 이름 칸이 그 길이에 맞춰 글자를 줄이는 근거', () => {
      renderBoard({ entries: liveFor(2), detail: oneGroup, standings: rowsOf(6) });

      expect(table().style.getPropertyValue('--sb-name-em')).toBe('10.4');
    });

    it('경기 중인 행이 없으면 6행도 가장 큰 단계, 경기 중인 행이 늘면 행 높이가 모자라지 않게 한 단계씩 내려간다', () => {
      const density = (liveTeams: number) => {
        const view = renderBoard({ entries: liveFor(liveTeams), detail: oneGroup, standings: rowsOf(6) });
        const value = table().getAttribute('data-density');
        view.unmount();
        return value;
      };

      expect(density(0)).toBe('roomy');
      expect(density(2)).toBe('normal');
      expect(density(6)).toBe('dense');
    });
  });

  it('안내 문구는 이 쪽 팀이 경기 중일 때만 간결한 「확정 후 순위 반영」을 붙이고 다음 화면 주기 문구는 없다', () => {
    const { rerender } = render(<BoardC {...boardProps({ entries: [liveSeongsu], detail: tournamentDetail, standings: twoGroups })} />);
    expect(within(right()).getByText('확정 후 순위 반영')).toBeInTheDocument();
    expect(within(right()).queryByText(/다음 화면/)).toBeNull();

    // 경기 중인 팀이 B조 소속이면 A조 쪽 안내에는 진행 중 문구가 없다
    const liveInB = liveAt('A', { home: { registrationId: 'group-b-r1', teamId: 'group-b-t1', teamName: 'B조1팀' } });
    rerender(<BoardC {...boardProps({ entries: [liveInB], detail: tournamentDetail, standings: twoGroups })} />);
    expect(within(right()).queryByText(/확정 후|다음 화면/)).toBeNull();

    rerender(
      <BoardC
        {...boardProps({
          entries: [liveSeongsu],
          detail: makeDetail({ groups: [makeGroup({ id: 'group-a', name: 'A조', advanceCount: null })] }),
          standings: standingsFor('group-a', 'A조'),
        })}
      />,
    );
    expect(within(right()).getByText('확정 후 순위 반영')).toBeInTheDocument();

    rerender(
      <BoardC
        {...boardProps({
          entries: [endedAt('A')],
          detail: makeDetail({ groups: [makeGroup({ id: 'group-a', name: 'A조', advanceCount: null })] }),
          standings: standingsFor('group-a', 'A조'),
        })}
      />,
    );
    expect(within(right()).queryByText(/확정 후|다음 화면/)).toBeNull();
  });
});

describe('오른쪽 판 — 결선 대진', () => {
  const bracketOnly = (fixtures: ReturnType<typeof makeDetailFixture>[]) =>
    makeDetail({ groups: [makeGroup({ id: 'group-qf', name: '8강', phase: 'quarter', sortOrder: 1, advanceCount: null })], fixtures });
  const decided = { homeScore: 1, awayScore: 1, hasPenalty: true, homePenaltyScore: 4, awayPenaltyScore: 3, note: null, recordedAt: kst(12, 0), goals: [] };

  it('칸 = 결선 조, 경기마다 두 줄 — 진행 중은 점수와 빨간 점, 끝난 경기는 이긴 쪽 굵게·승부차기 「(4 : 3)」, 예정은 점수 없음', () => {
    const liveEntry = makeEntry({ fixtureId: 'q-live', status: 'live', score: { home: 1, away: 0, penalties: null }, home: side('l-h', '진행홈'), away: side('l-a', '진행원정') });
    const detail = bracketOnly([
      makeDetailFixture({ id: 'q-live', groupId: 'group-qf', fixtureNumber: 1, liveStatus: 'live' }),
      makeDetailFixture({ id: 'q-pk', groupId: 'group-qf', fixtureNumber: 2, liveStatus: 'ended', homeTeamName: '승부홈', awayTeamName: '승부원정', result: decided }),
      makeDetailFixture({ id: 'q-wait', groupId: 'group-qf', fixtureNumber: 3, homeTeamName: '대기홈', awayTeamName: '대기원정' }),
    ]);
    renderBoard({ entries: [liveEntry], detail });

    expect(rightTitle()).toBe('결선 대진');
    expect(within(right()).getByRole('heading', { level: 3, name: '8강' })).toBeInTheDocument();
    const card = (id: string) => right().querySelector(`[data-fixture-id="${id}"]`) as HTMLElement;

    expect(within(card('q-live')).getByRole('img', { name: '진행 중' })).toBeInTheDocument();
    expect(within(card('q-live')).queryByText('진행 중')).toBeNull();
    expect(card('q-live').querySelector('[data-side="home"] [data-sb-card-score]')).toHaveTextContent('1');
    expect(card('q-live').querySelector('[data-side="away"] [data-sb-card-score]')).toHaveTextContent('0');

    expect(within(card('q-pk')).getByText('(4 : 3)')).toBeInTheDocument();
    expect(card('q-pk').querySelector('[data-side="home"]')).toHaveAttribute('data-winner', 'true');
    expect(card('q-pk').querySelector('[data-side="away"]')).not.toHaveAttribute('data-winner');

    expect(within(card('q-wait')).getByText('대기홈')).toBeInTheDocument();
    expect(card('q-wait').querySelector('[data-sb-card-score]')).toBeNull();
    expect(within(card('q-wait')).queryByRole('img', { name: '진행 중' })).toBeNull();
  });

  it('한 칸에 9경기 이상이면 쪽이 늘어 15초마다 이어서 보인다 — 어느 경기도 잘리지 않는다', () => {
    const fixtures = Array.from({ length: 9 }, (_, i) => makeDetailFixture({ id: `q-${i + 1}`, groupId: 'group-qf', fixtureNumber: i + 1 }));
    const { at } = renderBoard({ entries: [liveAt('A')], detail: bracketOnly(fixtures) });

    expect(rightTitle()).toBe('결선 대진');
    expect(right().querySelectorAll('[data-fixture-id]')).toHaveLength(8);
    expect(right().querySelector('[data-fixture-id="q-9"]')).toBeNull();
    expect(screen.getByTestId('c-rot-next').textContent).toBe('다음 · 결선 대진 2');

    at(NOW + SCOREBOARD_TIMING.cRightPageMs);
    expect(rightTitle()).toBe('결선 대진 2');
    expect(right().querySelector('[data-fixture-id="q-9"]')).not.toBeNull();
    expect(within(right()).getByRole('heading', { level: 3, name: '8강 2' })).toBeInTheDocument();
  });

  it('점수가 비공개인 진행 중 경기는 점수 없이 빨간 점만', () => {
    const hidden = makeEntry({ fixtureId: 'q-hid', status: 'live', scoreStatus: 'unavailable', score: null, clock: null });
    renderBoard({ entries: [hidden], detail: bracketOnly([makeDetailFixture({ id: 'q-hid', groupId: 'group-qf', fixtureNumber: 1, liveStatus: 'live' })]) });

    const card = right().querySelector('[data-fixture-id="q-hid"]') as HTMLElement;
    expect(within(card).getByRole('img', { name: '진행 중' })).toBeInTheDocument();
    expect(within(card).queryByText('진행 중')).toBeNull();
    expect(card.querySelector('[data-sb-card-score]')).toBeNull();
  });

  it('팀이 아직 정해지지 않은 결선 자리는 슬롯 설명 문구 대신 TBD 로 줄여 그린다', () => {
    const detail = bracketOnly([
      makeDetailFixture({
        id: 'q-tbd',
        groupId: 'group-qf',
        fixtureNumber: 1,
        homeTeamName: 'TBD',
        homeSlotLabel: '12팀 첫 라운드 2경기 승자',
        awayTeamName: null,
        awaySlotLabel: '12팀 첫 라운드 3경기 승자',
      }),
      makeDetailFixture({
        id: 'q-mix',
        groupId: 'group-qf',
        fixtureNumber: 2,
        homeTeamName: '확정FC',
        awayTeamName: 'TBD',
        awaySlotLabel: 'A조 2위',
      }),
    ]);
    renderBoard({ entries: [], detail });

    const tbdCard = right().querySelector('[data-fixture-id="q-tbd"]') as HTMLElement;
    const tbdSides = tbdCard.querySelectorAll('[data-tbd="true"]');
    expect(tbdSides).toHaveLength(2);
    expect(tbdCard).not.toHaveTextContent('승자');

    const mixCard = right().querySelector('[data-fixture-id="q-mix"]') as HTMLElement;
    expect(within(mixCard).getByText('확정FC')).not.toHaveAttribute('data-tbd');
    expect(within(mixCard).getByText('TBD')).toHaveAttribute('data-tbd', 'true');
  });

  it('취소된 경기는 상세에는 예정으로 남아 있어도 대진에 넣지 않는다 — 취소 경기까지 담은 일정 원본으로 맞춘다', () => {
    const cancelled = makeEntry({ fixtureId: 'q-cancel', status: 'cancelled', scoreStatus: 'unavailable', score: null, clock: null });
    const detail = bracketOnly([
      makeDetailFixture({ id: 'q-cancel', groupId: 'group-qf', fixtureNumber: 1, liveStatus: 'scheduled' }),
      makeDetailFixture({ id: 'q-ok', groupId: 'group-qf', fixtureNumber: 2 }),
    ]);
    renderBoard({ entries: [cancelled], detail });

    expect(right().querySelector('[data-fixture-id="q-cancel"]')).toBeNull();
    expect(right().querySelector('[data-fixture-id="q-ok"]')).not.toBeNull();
  });
});

describe('다음 일정(띠 칸)', () => {
  it('오늘 남은 예정 경기 세 개 — 시각 · 구장 · 두 팀, 네 번째와 취소 경기는 없다', () => {
    const entries = [
      scheduledAt('C', 14, 20, { fixtureId: 'n1', home: side('1h', '신촌 FC'), away: side('1a', '이태원 유나이티드') }),
      scheduledAt('A', 14, 30, { fixtureId: 'n2', home: side('2h', '합정 FS'), away: side('2a', '연남 SC') }),
      scheduledAt('B', 14, 35, { fixtureId: 'n3', home: side('3h', '을지 풋살'), away: side('3a', '서촌 레인저스') }),
      scheduledAt('D', 15, 0, { fixtureId: 'n4', home: side('4h', '넷째홈'), away: side('4a', '넷째원정') }),
      scheduledAt('E', 14, 25, { fixtureId: 'n-cancel', status: 'cancelled', home: side('5h', '취소홈'), away: side('5a', '취소원정') }),
      endedAt('F'),
    ];
    render(<CNextStrip entries={entries} nowMs={NOW} todayKst={SB_TODAY_KST} />);

    expect(screen.getByText('다음 일정')).toBeInTheDocument();
    const items = [...document.querySelectorAll<HTMLElement>('[data-sb-next-item]')];
    expect(items.map((item) => item.getAttribute('data-fixture-id'))).toEqual(['n1', 'n2', 'n3']);
    expect(items[0]).toHaveTextContent('14:20');
    expect(items[0]).toHaveTextContent('C구장');
    expect(items[0]).toHaveTextContent('신촌 FC vs 이태원 유나이티드');
    expect(screen.queryByText(/넷째홈/)).toBeNull();
    expect(screen.queryByText(/취소홈/)).toBeNull();
  });

  it('남은 예정 경기가 없으면 아무것도 그리지 않는다', () => {
    const { container } = render(<CNextStrip entries={[endedAt('A')]} nowMs={NOW} todayKst={SB_TODAY_KST} />);

    expect(container).toBeEmptyDOMElement();
  });

  it('BoardC 본문 안에는 「다음 일정」이 없다 — 띠 칸의 몫이다', () => {
    renderBoard({ entries: [liveAt('A'), scheduledAt('C', 14, 20)], detail: tournamentDetail, standings: twoGroups });

    expect(screen.queryByText('다음 일정')).toBeNull();
    expect(document.querySelector('[data-sb-next-item]')).toBeNull();
  });
});

// ── 정규 리그 (D4 = B) ──

describe('정규 리그 C', () => {
  const lg = (id: string, hour: number, minute: number, overrides: Partial<PublicScheduleEntry> = {}) =>
    makeLeagueEntry({ fixtureId: id, scheduledAt: kst(hour, minute), ...overrides });

  const leagueRows = (count = 6) =>
    Array.from({ length: count }, (_, i) =>
      makeLeagueStanding({ teamId: `team-lg-${i + 1}`, teamName: `리그${i + 1}팀`, position: i + 1 }),
    );

  const todayFour = [
    lg('m1', 10, 0, { status: 'ended', resultState: 'official', scoreStatus: 'official', score: { home: 2, away: 1, penalties: null }, clock: null }),
    lg('m2', 11, 0, { status: 'live', score: { home: 0, away: 0, penalties: null } }),
    lg('m3', 14, 30, { status: 'scheduled', scoreStatus: 'unavailable', score: null, clock: null }),
    lg('m4', 15, 30, { status: 'scheduled', scoreStatus: 'unavailable', score: null, clock: null }),
  ];

  it('오른쪽은 1부 순위 → 3주차 경기, 결선 대진·진출선·대진 공개 문구가 없고 왼쪽 칩은 경기 중', () => {
    const { at } = renderBoard({ entries: todayFour, detail: makeLeagueDetail({ entries: todayFour }), standings: leagueRows() });

    expect(rightTitle()).toBe('1부 순위');
    expect(right().querySelector('[data-cut]')).toBeNull();
    expect(screen.queryByText('결선 대진')).toBeNull();
    expect(screen.queryByText(/대진이 공개되면/)).toBeNull();
    expect(within(left()).getByText('경기 중')).toBeInTheDocument();
    expect(within(left()).getByText('망원 풋살장 · 3주차')).toBeInTheDocument();

    at(NOW + SCOREBOARD_TIMING.cRightPageMs);
    expect(rightTitle()).toBe('3주차 경기');
    expect(screen.queryByText('결선 대진')).toBeNull();
    expect(screen.getByTestId('c-rot-next').textContent).toBe('다음 · 1부 순위');
  });

  it('순위표 아래 안내 줄은 표를 가두는 칸 밖, 판 본문의 마지막 자리에 있다 — 표가 넘쳐도 안내 줄이 밀려나지 않는다', () => {
    const liveLeague = lg('m2', 11, 0, {
      status: 'live',
      home: { registrationId: 'team-lg-2', teamId: 'team-lg-2', teamName: '리그2팀' },
      away: { registrationId: 'team-lg-5', teamId: 'team-lg-5', teamName: '리그5팀' },
    });
    renderBoard({ entries: [liveLeague], detail: makeLeagueDetail({ entries: [liveLeague] }), standings: leagueRows() });

    const table = right().querySelector('table') as HTMLElement;
    const note = within(right()).getByText('확정 후 순위 반영');
    const slot = table.parentElement as HTMLElement;

    expect(slot.contains(note)).toBe(false);
    expect(slot.nextElementSibling).toBe(note);
    expect(note.nextElementSibling).toBeNull();
  });

  it('그날 경기 쪽은 시각순 한 줄씩 — 시각 · 구장 · 두 팀 · 점수, 점수가 비공개면 점수 없이 경기 중 칩', () => {
    const entries = [
      lg('m1', 10, 0, { status: 'ended', resultState: 'official', scoreStatus: 'official', score: { home: 2, away: 1, penalties: null }, clock: null, home: side('lg-h', 'FC 성수'), away: side('lg-a', '연남 SC') }),
      lg('m2', 11, 0, { status: 'live', scoreStatus: 'unavailable', score: null, clock: null, periodBreak: null, scorers: [{ side: 'home', participantName: '김민수', jerseyNumber: 7, period: 1, clockMs: 60_000 }] }),
      lg('m3', 14, 30, { status: 'scheduled', scoreStatus: 'unavailable', score: null, clock: null, fieldId: 'field-hapjeong', fieldName: '합정 풋살장' }),
    ];
    renderBoard({ entries, detail: makeLeagueDetail({ entries }), standings: [] });

    expect(rightTitle()).toBe('3주차 경기');
    const rows = [...right().querySelectorAll<HTMLElement>('[data-sb-matchday-row]')];
    expect(rows.map((row) => row.getAttribute('data-fixture-id'))).toEqual(['m1', 'm2', 'm3']);

    const [first, hidden, upcoming] = rows;
    expect(first).toHaveTextContent('10:00');
    expect(first).toHaveTextContent('망원 풋살장');
    expect(first).toHaveTextContent('FC 성수');
    expect(first).toHaveTextContent('연남 SC');
    expect(within(first).getByRole('img', { name: '2 대 1' })).toBeInTheDocument();
    expect(within(first).getByText('경기 끝')).toBeInTheDocument();

    expect(within(hidden).getByText('경기 중')).toBeInTheDocument();
    expect(within(hidden).queryByRole('img')).toBeNull();
    expect(screen.queryByText('김민수')).toBeNull();

    expect(within(upcoming).getByText('14:30 시작')).toBeInTheDocument();
    expect(within(upcoming).getByText('합정 풋살장')).toBeInTheDocument();
    expect(within(upcoming).queryByRole('img')).toBeNull();
  });

  it('구장 칸은 그날 경기 전체로 정한다 — 둘째 쪽에 한 경기뿐이어도 첫 쪽과 같게 보인다', () => {
    const nine = Array.from({ length: 9 }, (_, i) =>
      lg(`m${i + 1}`, 9 + i, 0, i === 8 ? { fieldId: 'field-hapjeong', fieldName: '합정 풋살장' } : {}),
    );
    const { at } = renderBoard({ entries: nine, detail: makeLeagueDetail({ entries: nine }), standings: [] });

    expect(right().querySelector('[data-sb-matchday-row]')).toHaveTextContent('망원 풋살장');
    at(NOW + SCOREBOARD_TIMING.cRightPageMs);
    expect(right().querySelectorAll('[data-sb-matchday-row]')).toHaveLength(1);
    expect(right().querySelector('[data-sb-matchday-row]')).toHaveTextContent('합정 풋살장');
  });

  it('경기가 모두 같은 구장이면 줄마다 구장 이름을 되풀이하지 않는다', () => {
    const entries = [lg('m1', 10, 0), lg('m2', 11, 0, { fieldName: '망원 풋살장' })];
    renderBoard({ entries, detail: makeLeagueDetail({ entries }), standings: [] });

    const rows = [...right().querySelectorAll<HTMLElement>('[data-sb-matchday-row]')];
    expect(rows).toHaveLength(2);
    for (const row of rows) expect(row).not.toHaveTextContent('망원 풋살장');
  });

  it('한 쪽은 8줄까지 — 넘으면 「3주차 경기 2」 쪽으로 넘어간다', () => {
    const many = Array.from({ length: 9 }, (_, i) => lg(`m${i + 1}`, 10 + i, 0, { status: 'scheduled', scoreStatus: 'unavailable', score: null, clock: null }));
    const { at } = renderBoard({ entries: many, detail: makeLeagueDetail({ entries: many }), standings: [] });

    expect(right().querySelectorAll('[data-sb-matchday-row]')).toHaveLength(8);
    at(NOW + SCOREBOARD_TIMING.cRightPageMs);
    expect(rightTitle()).toBe('3주차 경기 2');
    expect(right().querySelectorAll('[data-sb-matchday-row]')).toHaveLength(1);
  });

  it('순위표의 경기 중 칩은 teamId 로 맞춘다 — 리그 행에는 registrationId 가 없다', () => {
    const entries = [
      lg('m2', 11, 0, {
        status: 'live',
        home: { registrationId: 'team-lg-2', teamId: 'team-lg-2', teamName: '리그2팀' },
        away: { registrationId: 'team-lg-5', teamId: 'team-lg-5', teamName: '리그5팀' },
      }),
    ];
    renderBoard({ entries, detail: makeLeagueDetail({ entries }), standings: leagueRows() });

    const chipRows = within(right())
      .getAllByRole('row')
      .filter((row) => within(row).queryByText('경기 중') !== null)
      .map((row) => row.textContent);
    expect(chipRows).toHaveLength(2);
    expect(chipRows[0]).toContain('리그2팀');
    expect(chipRows[1]).toContain('리그5팀');
  });

  it('오늘 경기가 없으면 왼쪽 빈 상태(주차 포함) + 오른쪽 1부 순위 → 2주차 결과 — 시작하지 못한 옛 경기는 점수 없이 칩', () => {
    const lastWeekDate = LAST_WEEK;
    const entries = [
      makeLeagueEntry({ fixtureId: 'p1', round: '2주차', scheduledAt: kst(10, 0, lastWeekDate), status: 'ended', resultState: 'official', scoreStatus: 'official', score: { home: 3, away: 0, penalties: null }, clock: null }),
      makeLeagueEntry({ fixtureId: 'p2', round: '2주차', scheduledAt: kst(12, 0, lastWeekDate), status: 'scheduled', scoreStatus: 'unavailable', score: null, clock: null }),
      makeLeagueEntry({ fixtureId: 'n1', round: '4주차', scheduledAt: kst(10, 0, NEXT_WEEK), status: 'scheduled', scoreStatus: 'unavailable', score: null, clock: null }),
    ];
    const { at } = renderBoard({ entries, detail: makeLeagueDetail({ entries }), standings: leagueRows() });

    expect(within(left()).getByRole('heading', { name: '오늘은 경기가 없어요' })).toBeInTheDocument();
    expect(within(left()).getByText('다음 경기 4주차 · 12월 12일 (토) 10:00')).toBeInTheDocument();
    expect(rightTitle()).toBe('1부 순위');

    at(NOW + SCOREBOARD_TIMING.cRightPageMs);
    expect(rightTitle()).toBe('2주차 결과');
    const [played, neverStarted] = [...right().querySelectorAll<HTMLElement>('[data-sb-matchday-row]')];
    expect(within(played).getByRole('img', { name: '3 대 0' })).toBeInTheDocument();
    expect(within(neverStarted).queryByRole('img')).toBeNull();
    expect(neverStarted.querySelector('[data-sb-chip]')).toHaveAttribute('data-tone', 'upcoming');
  });

  it.each([
    ['리그 방식 대회(kind regular_tournament, format league)', { kind: 'regular_tournament' as const }],
    ['옛 대회(kind null)', { kind: null }],
  ])('%s 는 대회 판 — 대진 쪽이 있다', (_name, kindOverride) => {
    const detail = makeDetail({
      ...kindOverride,
      format: 'league',
      groups: [makeGroup({ id: 'group-a', name: '리그', advanceCount: null }), makeGroup({ id: 'group-f', name: '결선', phase: 'final', sortOrder: 2, advanceCount: null })],
      fixtures: [makeDetailFixture({ id: 'final-1', groupId: 'group-f', fixtureNumber: 1, homeTeamName: '결승홈', awayTeamName: '결승원정' })],
    });
    const { at } = renderBoard({ entries: [liveAt('A')], detail, standings: [makeStanding({ groupId: 'group-a', groupName: '리그' })] });

    expect(rightTitle()).toBe('리그 순위');
    at(NOW + SCOREBOARD_TIMING.cRightPageMs);
    expect(rightTitle()).toBe('결선 대진');
    expect(right().querySelector('[data-fixture-id="final-1"]')).not.toBeNull();
  });

  it('결선 라운드 사이 연결선(SVG path)을 그리고 끝난 경기 승자 선은 data-decided="true" 를 가진다', () => {
    const rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.hasAttribute('data-connector-count')) {
        return new DOMRect(0, 0, 800, 400);
      }
      const fid = this.getAttribute('data-fixture-id') ?? this.closest('[data-fixture-id]')?.getAttribute('data-fixture-id');
      if (fid === 'sf-1') {
        return this.getAttribute('data-side')
          ? new DOMRect(40, this.getAttribute('data-side') === 'home' ? 60 : 84, 160, 20)
          : new DOMRect(40, 56, 160, 56);
      }
      if (fid === 'sf-2') {
        return new DOMRect(40, 220, 160, 56);
      }
      if (fid === 'final-1') {
        if (this.getAttribute('data-side') === 'home') return new DOMRect(280, 138, 160, 20);
        if (this.getAttribute('data-side') === 'away') return new DOMRect(280, 162, 160, 20);
        return new DOMRect(280, 134, 160, 56);
      }
      return new DOMRect(0, 0, 100, 20);
    });

    try {
      const detail = makeDetail({
        groups: [
          makeGroup({ id: 'group-sf', name: '4강', phase: 'semi', sortOrder: 1, advanceCount: null }),
          makeGroup({ id: 'group-f', name: '결승', phase: 'final', sortOrder: 2, advanceCount: null }),
        ],
        fixtures: [
          makeDetailFixture({
            id: 'sf-1',
            groupId: 'group-sf',
            fixtureNumber: 1,
            liveStatus: 'ended',
            homeTeamName: '곰빵',
            awayTeamName: '볼케이노',
            result: { homeScore: 2, awayScore: 1, hasPenalty: false, homePenaltyScore: null, awayPenaltyScore: null, note: null, recordedAt: kst(12, 0), goals: [] },
          }),
          makeDetailFixture({ id: 'sf-2', groupId: 'group-sf', fixtureNumber: 2, homeTeamName: '소울', awayTeamName: '알파' }),
          makeDetailFixture({
            id: 'final-1',
            groupId: 'group-f',
            fixtureNumber: 3,
            bracketSources: [
              { fixtureId: 'sf-1', outcome: 'WINNER', side: 'HOME' },
              { fixtureId: 'sf-2', outcome: 'WINNER', side: 'AWAY' },
            ],
          }),
        ],
      });
      renderBoard({ entries: [], detail });

      const bracketEl = right().querySelector('[data-connector-count]') as HTMLElement;
      expect(bracketEl).toHaveAttribute('data-connector-count', '2');
      const svg = bracketEl.querySelector('svg[aria-hidden="true"]');
      expect(svg).not.toBeNull();
      const paths = [...(svg?.querySelectorAll('path') ?? [])];
      expect(paths).toHaveLength(2);
      expect(paths[0]).toHaveAttribute('data-decided', 'true');
      expect(paths[1]).not.toHaveAttribute('data-decided');
      expect(paths[0].getAttribute('d')).toContain('M 200');
    } finally {
      rectSpy.mockRestore();
    }
  });
});

describe('폰 세로(portrait) — 오른쪽 판을 잘게 나누고 「다음 일정」을 쪽으로 옮긴다', () => {
  const live = liveAt('A');
  const titles = (at: (nowMs: number) => void, count: number) =>
    Array.from({ length: count }, (_, index) => {
      at(NOW + index * SCOREBOARD_TIMING.cRightPageMs);
      return rightTitle();
    });
  const rowCount = () => right().querySelectorAll('tbody tr').length;
  const groupOnly = makeDetail({ groups: [makeGroup({ id: 'group-a', name: 'A조', sortOrder: 1, advanceCount: 2 })] });

  it('여섯 팀 조는 TV 에서는 한 쪽이지만 폰 세로에서는 3줄씩 두 쪽이고, 어느 팀도 빠지지 않는다', () => {
    const standings = standingsFor('group-a', 'A조', 6);

    const tv = renderBoard({ entries: [live], detail: groupOnly, standings });
    expect(rowCount()).toBe(6);
    expect(screen.queryByTestId('c-rot-next')).toBeNull();
    tv.unmount();

    const { at } = renderBoard({ entries: [live], detail: groupOnly, standings, portrait: true });
    const seen: string[] = [];
    for (const index of [0, 1]) {
      at(NOW + index * SCOREBOARD_TIMING.cRightPageMs);
      expect(rowCount()).toBe(3);
      seen.push(...[...right().querySelectorAll('tbody tr')].map((row) => row.querySelectorAll('td')[1].textContent ?? ''));
    }
    expect(seen).toEqual(['A조1팀', 'A조2팀', 'A조3팀', 'A조4팀', 'A조5팀', 'A조6팀']);
  });

  it('결선 대진은 한 칸씩, 한 칸 두 경기씩 쪽이 나뉘고 경기는 하나도 잘리지 않는다', () => {
    const detail = makeDetail({
      groups: [
        makeGroup({ id: 'group-qf', name: '8강', phase: 'quarter', sortOrder: 1, advanceCount: null }),
        makeGroup({ id: 'group-sf', name: '4강', phase: 'semi', sortOrder: 2, advanceCount: null }),
      ],
      fixtures: [
        ...[1, 2, 3].map((n) => makeDetailFixture({ id: `q${n}`, groupId: 'group-qf', fixtureNumber: n })),
        makeDetailFixture({ id: 's1', groupId: 'group-sf', fixtureNumber: 1, round: 'semi' }),
      ],
    });
    const { at } = renderBoard({ entries: [live], detail, portrait: true });

    const pageIds: string[][] = [];
    for (let index = 0; index < 3; index += 1) {
      at(NOW + index * SCOREBOARD_TIMING.cRightPageMs);
      expect(right().querySelectorAll('h3')).toHaveLength(1);
      pageIds.push([...right().querySelectorAll('[data-fixture-id]')].map((card) => card.getAttribute('data-fixture-id') ?? ''));
    }
    expect(pageIds).toEqual([['q1', 'q2'], ['q3'], ['s1']]);
  });

  it('오늘 남은 예정 경기는 마지막 쪽 「다음 경기」로 15초 순환에 들어가고, TV 에서는 그 쪽이 없다', () => {
    const upcoming = [
      scheduledAt('C', 14, 20, { fixtureId: 'n1', home: side('1h', '신촌 FC'), away: side('1a', '이태원 유나이티드') }),
      scheduledAt('B', 14, 30, { fixtureId: 'n2', home: side('2h', '합정 FS'), away: side('2a', '연남 SC') }),
    ];
    const standings = standingsFor('group-a', 'A조');

    const tv = renderBoard({ entries: [live, ...upcoming], detail: groupOnly, standings });
    expect(screen.queryByTestId('c-rot-next')).toBeNull();
    tv.unmount();

    const { at } = renderBoard({ entries: [live, ...upcoming], detail: groupOnly, standings, portrait: true });
    expect(titles(at, 3)).toEqual(['A조 순위', '다음 경기', 'A조 순위']);
    at(NOW + SCOREBOARD_TIMING.cRightPageMs);
    const rows = [...right().querySelectorAll('[data-sb-matchday-row]')];
    expect(rows.map((row) => row.getAttribute('data-fixture-id'))).toEqual(['n1', 'n2']);
    expect(rows[0]).toHaveTextContent('14:20');
    expect(rows[0]).toHaveTextContent('신촌 FC');
    expect(rows[0]).toHaveTextContent('이태원 유나이티드');
  });

  it('예정 경기가 없으면 「다음 경기」 쪽이 없고, 리그는 이미 있는 그날 경기 쪽과 겹치게 더하지 않는다', () => {
    const none = renderBoard({ entries: [live], detail: groupOnly, standings: standingsFor('group-a', 'A조'), portrait: true });
    expect(screen.queryByTestId('c-rot-next')).toBeNull();
    none.unmount();

    const day = [
      makeLeagueEntry({ fixtureId: 'm1', scheduledAt: kst(14, 30), status: 'scheduled', scoreStatus: 'unavailable', score: null, clock: null }),
    ];
    const { at } = renderBoard({
      entries: day,
      detail: makeLeagueDetail({ entries: day }),
      standings: [makeLeagueStanding({ teamId: 'team-lg-1', teamName: '리그1팀', position: 1 })],
      portrait: true,
    });
    expect(titles(at, 2)).toEqual(['1부 순위', '3주차 경기']);
  });

  it('점수는 두 자리 점수에서 칸에 들도록 글자 폭 어림을 싣는다 — 한 자리 2 : 1 은 2.1, 두 자리 10 : 12 는 3.3', () => {
    const score = (home: number, away: number) =>
      liveAt('A', { score: { home, away, penalties: null } });
    const first = renderBoard({ entries: [score(2, 1)], portrait: true });
    expect(left().querySelector<HTMLElement>('[data-sb-score]')?.parentElement?.style.getPropertyValue('--sb-score-em')).toBe('2.1');
    first.unmount();

    renderBoard({ entries: [score(10, 12)], portrait: true });
    expect(left().querySelector<HTMLElement>('[data-sb-score]')?.parentElement?.style.getPropertyValue('--sb-score-em')).toBe('3.3');
  });
});
