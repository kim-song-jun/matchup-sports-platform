import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { PublicScheduleEntry } from '@/components/public-game-records/types';
import { makeEntry } from '@/test/msw/scoreboard-fixtures';
import { EventBanner } from './event-banner';
import type { ScoreboardEvent, ScoreboardEventKind } from './scoreboard-events';

const entry = (overrides: Partial<PublicScheduleEntry> = {}) =>
  makeEntry({
    fixtureId: 'f1',
    home: { registrationId: 'reg-h', teamId: 'team-h', teamName: 'FC 성수' },
    away: { registrationId: 'reg-a', teamId: 'team-a', teamName: '망원 유나이티드' },
    ...overrides,
  });

const event = (kind: ScoreboardEventKind, overrides: Partial<ScoreboardEvent> = {}): ScoreboardEvent => ({
  key: `${kind}-key`,
  kind,
  fixtureId: 'f1',
  fieldId: 'field-a',
  side: 'home',
  scoreAfter: null,
  penalties: null,
  person: null,
  at: null,
  banner: true,
  detectedAtMs: 0,
  ...overrides,
});

const goal = (overrides: Partial<ScoreboardEvent> = {}) =>
  event('goal', {
    scoreAfter: { home: 2, away: 1 },
    person: { name: '김민수', jerseyNumber: 10, ownGoal: false },
    at: { period: 2, clockMs: 12 * 60_000 },
    ...overrides,
  });

function renderBanner(ev: ScoreboardEvent, options: { entry?: PublicScheduleEntry; phase?: 'in' | 'hold' | 'out'; fieldName?: string } = {}) {
  const view = render(
    <EventBanner event={ev} phase={options.phase ?? 'in'} fieldName={options.fieldName ?? 'A구장'} entry={'entry' in options ? options.entry : entry()} />,
  );
  const banner = view.container.querySelector('[data-sb-banner]') as HTMLElement;
  return { ...view, banner };
}

describe('EventBanner — 골', () => {
  it('「골!」 · 득점 팀 · 새 점수, 둘째 줄은 구장 · 번호 이름 · 구간 분', () => {
    const { banner } = renderBanner(goal());

    expect(banner).toHaveAttribute('data-kind', 'goal');
    expect(banner).toHaveTextContent('골! FC 성수 2 : 1');
    expect(banner).toHaveTextContent('A구장 · 10번 김민수 · 후반 12′');
    expect(banner).not.toHaveTextContent('망원 유나이티드');
  });

  it('원정 골이면 원정 팀 이름이 나온다', () => {
    const { banner } = renderBanner(goal({ side: 'away', scoreAfter: { home: 1, away: 2 } }));

    expect(banner).toHaveTextContent('골! 망원 유나이티드 1 : 2');
  });

  it('첫 구간 골은 「전반」, 단판이면 구간 이름 없이 분만', () => {
    const first = renderBanner(goal({ at: { period: 1, clockMs: 5 * 60_000 } })).banner;
    expect(first).toHaveTextContent('A구장 · 10번 김민수 · 전반 5′');

    const single = renderBanner(goal({ at: { period: 1, clockMs: 5 * 60_000 } }), { entry: entry({ periodCount: 1 }) }).banner;
    expect(single).toHaveTextContent('A구장 · 10번 김민수 · 5′');
  });

  it('이름이 없으면 구장 · 시각만, 자책골은 「자책골」 이 들어간다', () => {
    expect(renderBanner(goal({ person: null })).banner).toHaveTextContent('A구장 · 후반 12′');
    const own = renderBanner(goal({ person: { name: null, jerseyNumber: null, ownGoal: true } })).banner;
    expect(own).toHaveTextContent('A구장 · 자책골 · 후반 12′');
  });

  it('이름이 있는 자책골도 득점자 이름은 쓰지 않는다 — 「구장 · 자책골 · 시각」', () => {
    const { banner } = renderBanner(goal({ person: { name: '김민수', jerseyNumber: 10, ownGoal: true } }));

    expect(banner.querySelector('[data-sb-banner-detail]')?.textContent).toBe('A구장 · 자책골 · 후반 12′');
    expect(banner).not.toHaveTextContent('김민수');
  });

  it('공개 동의가 없어 이름이 가려졌으면 번호만 쓴다', () => {
    const { banner } = renderBanner(goal({ person: { name: null, jerseyNumber: 10, ownGoal: false } }));

    expect(banner).toHaveTextContent('A구장 · 10번 · 후반 12′');
  });

  it('득점자도 시각도 모르면 구장 이름만', () => {
    const { banner } = renderBanner(goal({ person: null, at: null }));

    expect(banner.querySelector('[data-sb-banner-detail]')?.textContent).toBe('A구장');
  });

  it('경기를 찾지 못해도(팀 이름 없음) 띠는 깨지지 않는다', () => {
    const { banner } = renderBanner(goal(), { entry: undefined });

    expect(banner).toHaveTextContent('골! 2 : 1');
    expect(banner).toHaveTextContent('A구장 · 10번 김민수 · 후반 12′');
  });

  it('국면은 data-phase 로 드러난다', () => {
    for (const phase of ['in', 'hold', 'out'] as const) {
      expect(renderBanner(goal(), { phase }).banner).toHaveAttribute('data-phase', phase);
    }
  });
});

describe('EventBanner — 카드', () => {
  const card = (kind: ScoreboardEventKind) =>
    event(kind, {
      side: 'away',
      person: { name: '박지훈', jerseyNumber: 7, ownGoal: false },
      at: { period: 1, clockMs: 9 * 60_000 },
    });

  it('퇴장: 「퇴장」 · 팀 · 둘째 줄에 선수와 시각, 점수는 없다', () => {
    const { banner } = renderBanner(card('red'));

    expect(banner).toHaveAttribute('data-kind', 'red');
    expect(banner).toHaveTextContent('퇴장 망원 유나이티드');
    expect(banner).toHaveTextContent('A구장 · 7번 박지훈 · 전반 9′');
    expect(banner.querySelector('[data-sb-banner-score]')).toBeNull();
  });

  it('경고 누적 퇴장은 그 이름을 그대로 쓴다', () => {
    const { banner } = renderBanner(card('second_yellow_red'));

    expect(banner).toHaveAttribute('data-kind', 'second_yellow_red');
    expect(banner).toHaveTextContent('경고 누적 퇴장 망원 유나이티드');
  });

  it('경고', () => {
    const { banner } = renderBanner(card('yellow'));

    expect(banner).toHaveAttribute('data-kind', 'yellow');
    expect(banner).toHaveTextContent('경고 망원 유나이티드');
  });

  it('카드 그림은 꾸밈이고 뜻은 글자가 전한다 — 첫 글자가 종류', () => {
    const { banner } = renderBanner(card('red'));

    const icon = banner.querySelector('[data-sb-card-icon]');
    expect(icon).toHaveAttribute('aria-hidden', 'true');
    expect(icon).toHaveAttribute('data-card', 'red');
    expect(banner.textContent?.startsWith('퇴장')).toBe(true);
    expect(renderBanner(card('yellow')).banner.querySelector('[data-sb-card-icon]')).toHaveAttribute('data-card', 'yellow');
  });
});

describe('EventBanner — 종료 · 승부차기', () => {
  const ended = (overrides: Partial<ScoreboardEvent> = {}) => event('ended', { side: null, scoreAfter: { home: 2, away: 1 }, ...overrides });

  it('경기 종료 · 구장 · 두 팀과 점수, 결과 확인 중이면 칩이 붙는다', () => {
    const { banner } = renderBanner(ended(), { entry: entry({ status: 'ended', resultState: 'pending' }) });

    expect(banner).toHaveAttribute('data-kind', 'ended');
    expect(banner).toHaveTextContent('경기 종료 · A구장 · FC 성수 2 : 1 망원 유나이티드');
    expect(banner).toHaveTextContent('결과 확인 중');
  });

  it('결과가 확정돼 있으면 칩이 없다', () => {
    const { banner } = renderBanner(ended(), { entry: entry({ status: 'ended', resultState: 'official' }) });

    expect(banner).not.toHaveTextContent('결과 확인 중');
  });

  it('점수가 공개되지 않은 경기는 점수 없이 두 팀만', () => {
    const { banner } = renderBanner(ended({ scoreAfter: null }), { entry: entry({ status: 'ended', resultState: 'pending' }) });

    expect(banner).toHaveTextContent('경기 종료 · A구장 · FC 성수 vs 망원 유나이티드');
    expect(banner.textContent).not.toMatch(/\d : \d/);
  });

  it('승부차기: 점수와 이긴 팀', () => {
    const shootout = event('shootout', { side: null, scoreAfter: { home: 2, away: 2 }, penalties: { home: 3, away: 4 } });
    const { banner } = renderBanner(shootout, { entry: entry({ status: 'ended' }) });

    expect(banner).toHaveAttribute('data-kind', 'shootout');
    expect(banner).toHaveTextContent('승부차기 3 : 4 · 망원 유나이티드 승');
  });
});
