import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeEntry, makeLeagueEntry } from '@/test/msw/scoreboard-fixtures';
import { ScoreboardEmpty, emptyPlacement, emptyStateFor, type EmptyKind } from './scoreboard-empty';

// 한국 시각 2026-12-06 14:08:21
const NOW = Date.parse('2026-12-06T05:08:21.000Z');
const TODAY = '2026-12-06';
const TOMORROW_10 = '2026-12-07T01:00:00.000Z';
const TODAY_10 = '2026-12-06T01:00:00.000Z';
const TODAY_15 = '2026-12-06T06:00:00.000Z';

type Input = Parameters<typeof emptyStateFor>[0];

function stateFor(overrides: Partial<Input> = {}): EmptyKind | null {
  return emptyStateFor({
    kind: 'tournament',
    mode: 'c',
    schedule: { bracketPublished: true },
    entries: [makeEntry()],
    todayKst: TODAY,
    nowMs: NOW,
    fieldCount: 1,
    ...overrides,
  });
}

const ended = (overrides = {}) =>
  makeEntry({ status: 'ended', resultState: 'official', scoreStatus: 'official', clock: null, ...overrides });
const scheduled = (overrides = {}) =>
  makeEntry({ status: 'scheduled', resultState: 'pending', scoreStatus: 'unavailable', score: null, clock: null, ...overrides });

describe('emptyStateFor', () => {
  it('첫 받기 전에는 loading', () => {
    expect(stateFor({ schedule: null, entries: [] })).toBe('loading');
  });

  it('대회는 대진이 공개되기 전이면 경기가 있어도 unpublished', () => {
    expect(stateFor({ schedule: { bracketPublished: false }, entries: [makeEntry()] })).toBe('unpublished');
  });

  it('대진이 공개되기 전인 대회는 일정이 0건이어도 no_fixtures 가 아니라 unpublished', () => {
    expect(stateFor({ schedule: { bracketPublished: false }, entries: [] })).toBe('unpublished');
  });

  it('리그는 bracketPublished 를 보지 않고 일정이 0건이면 no_fixtures — 대진 공개 문구가 뜨지 않는다', () => {
    expect(stateFor({ kind: 'league', schedule: { bracketPublished: true }, entries: [] })).toBe('no_fixtures');
    expect(stateFor({ kind: 'league', schedule: { bracketPublished: false }, entries: [] })).toBe('no_fixtures');
    expect(stateFor({ kind: 'league', schedule: { bracketPublished: false }, entries: [makeLeagueEntry()] })).toBeNull();
  });

  it('대진은 공개됐는데 일정이 0건인 대회도 no_fixtures', () => {
    expect(stateFor({ entries: [] })).toBe('no_fixtures');
  });

  it('한 구장 화면(a)만 구장이 하나도 없을 때 no_field', () => {
    expect(stateFor({ mode: 'a', fieldCount: 0 })).toBe('no_field');
    expect(stateFor({ mode: 'c', fieldCount: 0 })).toBeNull();
    expect(stateFor({ mode: 'a', fieldCount: 1 })).toBeNull();
  });

  it('오늘 경기가 없고 다음 경기가 있으면 no_today', () => {
    expect(stateFor({ entries: [scheduled({ scheduledAt: TOMORROW_10 })] })).toBe('no_today');
  });

  it('오늘 경기가 없고 다음 경기도 없으면 all_done', () => {
    expect(stateFor({ entries: [ended({ scheduledAt: '2026-12-05T01:00:00.000Z' })] })).toBe('all_done');
  });

  it('오늘 경기가 모두 끝났고 다음 경기가 없으면 all_done', () => {
    expect(stateFor({ entries: [ended({ scheduledAt: TODAY_10 })] })).toBe('all_done');
  });

  it('오늘 지연 시작을 기다리는 마지막 경기가 있으면 all_done 이 아니다', () => {
    const delayed = scheduled({ scheduledAt: TODAY_10 });
    expect(stateFor({ entries: [ended({ fixtureId: 'fx-0', scheduledAt: '2026-12-06T00:00:00.000Z' }), delayed] })).toBeNull();
  });

  it('진행 중이거나 결과 확정을 기다리는 경기가 있으면 all_done 이 아니다', () => {
    expect(stateFor({ entries: [makeEntry({ status: 'live', scheduledAt: TODAY_10 })] })).toBeNull();
    const pendingYesterday = ended({ scheduledAt: '2026-12-05T01:00:00.000Z', resultState: 'pending', scoreStatus: 'pending' });
    expect(stateFor({ entries: [pendingYesterday] })).toBeNull();
  });

  it('오늘 남은 경기가 있으면 빈 상태가 아니다', () => {
    expect(stateFor({ entries: [ended({ scheduledAt: TODAY_10 }), scheduled({ fixtureId: 'fx-2', scheduledAt: TODAY_15 })] })).toBeNull();
  });
});

describe('ScoreboardEmpty', () => {
  it.each<[EmptyKind, string]>([
    ['private', '공개된 대회·리그만 볼 수 있어요'],
    ['unpublished', '대진이 공개되면 여기에 경기가 나와요'],
    ['no_fixtures', '경기 일정이 정해지면 여기에 나와요'],
    ['no_today', '오늘은 경기가 없어요'],
    ['all_done', '모든 경기가 끝났어요'],
    ['no_field', '구장이 정해진 경기가 없어요'],
    ['loading', '불러오는 중'],
  ])('%s 문구', (kind, title) => {
    render(<ScoreboardEmpty kind={kind} scoreboardKind="tournament" />);

    expect(screen.getByRole('heading', { name: title })).toBeInTheDocument();
  });

  it('구장이 없으면 주소로 해결하는 방법을 알려 준다', () => {
    render(<ScoreboardEmpty kind="no_field" scoreboardKind="tournament" />);

    expect(screen.getByText('주소에서 mode=c 로 열어 주세요')).toBeInTheDocument();
  });

  it('대회는 다음 경기 날짜와 시각을 한국 시각으로 쓴다', () => {
    render(<ScoreboardEmpty kind="no_today" scoreboardKind="tournament" next={scheduled({ scheduledAt: '2026-12-06T01:00:00.000Z' })} />);

    expect(screen.getByText('다음 경기 12월 6일 (일) 10:00')).toBeInTheDocument();
  });

  it('리그는 다음 경기 앞에 주차를 붙인다', () => {
    render(
      <ScoreboardEmpty
        kind="no_today"
        scoreboardKind="league"
        next={makeLeagueEntry({ round: '4주차', status: 'scheduled', scheduledAt: '2026-12-12T01:00:00.000Z' })}
      />,
    );

    expect(screen.getByText('다음 경기 4주차 · 12월 12일 (토) 10:00')).toBeInTheDocument();
  });

  it('다음 경기를 모르면 설명 줄을 만들지 않는다', () => {
    render(<ScoreboardEmpty kind="no_today" scoreboardKind="tournament" next={null} />);

    expect(screen.queryByText(/다음 경기/)).not.toBeInTheDocument();
  });

  it('놓는 자리는 무대 가운데(stage)가 기본이고 C 왼쪽 판(left)일 수 있다', () => {
    const { container, rerender } = render(<ScoreboardEmpty kind="no_today" scoreboardKind="tournament" />);
    expect(container.querySelector('[data-sb-empty="no_today"]')).toHaveAttribute('data-placement', 'stage');

    rerender(<ScoreboardEmpty kind="no_today" scoreboardKind="tournament" placement="left" />);
    expect(container.querySelector('[data-sb-empty="no_today"]')).toHaveAttribute('data-placement', 'left');
  });
});

describe('emptyPlacement', () => {
  it('C 는 오늘 경기 없음·모두 끝남만 왼쪽 판에 놓는다(R9)', () => {
    expect(emptyPlacement('no_today', 'c')).toBe('left');
    expect(emptyPlacement('all_done', 'c')).toBe('left');
  });

  it('C 의 다른 빈 상태와 C 가 아닌 모드는 무대 가운데', () => {
    for (const kind of ['private', 'unpublished', 'no_fixtures', 'loading'] as const) {
      expect(emptyPlacement(kind, 'c')).toBe('stage');
    }
    for (const mode of ['a', 'b', 'auto'] as const) {
      expect(emptyPlacement('no_today', mode)).toBe('stage');
      expect(emptyPlacement('all_done', mode)).toBe('stage');
    }
  });
});
