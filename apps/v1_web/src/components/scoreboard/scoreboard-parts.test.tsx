import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeEntry } from '@/test/msw/scoreboard-fixtures';
import { MatchStatusChip } from './match-status-chip';
import { ScoreDigits } from './score-digits';

describe('MatchStatusChip', () => {
  it('진행 중이면 「경기 중」 글자와 시계를 함께 보여 준다', () => {
    const { container } = render(<MatchStatusChip entry={makeEntry({ status: 'live' })} clock="후반 12:34" />);

    expect(screen.getByText('경기 중')).toBeInTheDocument();
    expect(screen.getByText('후반 12:34')).toBeInTheDocument();
    expect(container.querySelector('[data-sb-chip]')).toHaveAttribute('data-tone', 'live');
  });

  it('진행 중에만 색과 함께 점을 더한다 — 색만으로 구분하지 않는다', () => {
    const { container, rerender } = render(<MatchStatusChip entry={makeEntry({ status: 'live' })} clock={null} />);
    expect(container.querySelector('[data-sb-chip] [aria-hidden="true"]')).not.toBeNull();

    rerender(<MatchStatusChip entry={makeEntry({ status: 'ended', resultState: 'official', clock: null })} clock={null} />);
    expect(container.querySelector('[data-sb-chip] [aria-hidden="true"]')).toBeNull();
  });

  it('점수가 비공개인 진행 중 경기도 「경기 중」 칩만 보인다(시계가 오지 않는다)', () => {
    render(
      <MatchStatusChip
        entry={makeEntry({ status: 'live', scoreStatus: 'unavailable', score: null, clock: null, periodBreak: null })}
        clock={null}
      />,
    );

    expect(screen.getByText('경기 중')).toBeInTheDocument();
  });

  it('일시 중지는 주황 칩에 「일시 중지」 글자', () => {
    const { container } = render(
      <MatchStatusChip
        entry={makeEntry({ status: 'live', clock: { periodNumber: 1, elapsedMs: 60_000, isPaused: true } })}
        clock="전반 01:00"
      />,
    );

    expect(screen.getByText('일시 중지')).toBeInTheDocument();
    expect(screen.queryByText('경기 중')).not.toBeInTheDocument();
    expect(container.querySelector('[data-sb-chip]')).toHaveAttribute('data-tone', 'warn');
  });

  it.each([
    ['halftime', '하프타임'],
    ['regulation_ended', '정규 시간 종료'],
  ] as const)('%s 는 주황 칩 「%s」', (periodBreak, label) => {
    const { container } = render(
      <MatchStatusChip entry={makeEntry({ status: 'live', clock: null, periodBreak })} clock={null} />,
    );

    expect(screen.getByText(label)).toBeInTheDocument();
    expect(container.querySelector('[data-sb-chip]')).toHaveAttribute('data-tone', 'warn');
  });

  it('시작 전은 파란 칩에 한국 시각으로 「10:00 시작」', () => {
    const { container } = render(
      <MatchStatusChip
        entry={makeEntry({ status: 'scheduled', scheduledAt: '2026-12-06T01:00:00.000Z', clock: null })}
        clock={null}
      />,
    );

    expect(screen.getByText('10:00 시작')).toBeInTheDocument();
    expect(container.querySelector('[data-sb-chip]')).toHaveAttribute('data-tone', 'upcoming');
  });

  it('시각이 없는 예정 경기는 「시간 미정」', () => {
    render(<MatchStatusChip entry={makeEntry({ status: 'scheduled', scheduledAt: null, clock: null })} clock={null} />);

    expect(screen.getByText('시간 미정')).toBeInTheDocument();
  });

  it('끝났지만 결과가 확정되기 전이면 「결과 확인 중」, 확정되면 「경기 끝」(회색)', () => {
    const { container, rerender } = render(
      <MatchStatusChip entry={makeEntry({ status: 'ended', resultState: 'pending', clock: null })} clock={null} />,
    );
    expect(screen.getByText('결과 확인 중')).toBeInTheDocument();
    expect(container.querySelector('[data-sb-chip]')).toHaveAttribute('data-tone', 'done');

    rerender(<MatchStatusChip entry={makeEntry({ status: 'ended', resultState: 'official', clock: null })} clock={null} />);
    expect(screen.getByText('경기 끝')).toBeInTheDocument();
  });

  it('몰수·중단으로 끝난 경기는 칩 옆에 사유를 적는다 — 점수가 실제 득점처럼 보이지 않게', () => {
    render(
      <MatchStatusChip
        entry={makeEntry({ status: 'ended', resultState: 'official', clock: null, outcome: { reason: 'FORFEIT', note: '불참' } })}
        clock={null}
      />,
    );

    expect(screen.getByText('경기 끝')).toBeInTheDocument();
    expect(screen.getByText('몰수·기권')).toBeInTheDocument();
  });

  it('사유가 없는 정상 종료에는 사유 글자가 없다', () => {
    render(<MatchStatusChip entry={makeEntry({ status: 'ended', resultState: 'official', clock: null })} clock={null} />);

    expect(screen.queryByText('몰수·기권')).not.toBeInTheDocument();
    expect(screen.queryByText('경기 중단')).not.toBeInTheDocument();
  });

  it('무효 처리된 경기는 그대로 알린다', () => {
    render(<MatchStatusChip entry={makeEntry({ status: 'ended', resultState: 'void', clock: null })} clock={null} />);

    expect(screen.getByText('무효 처리')).toBeInTheDocument();
  });
});

describe('ScoreDigits', () => {
  it('점수는 「2 대 1」 한 덩어리로 읽힌다', () => {
    render(<ScoreDigits home={2} away={1} />);

    expect(screen.getByRole('img', { name: '2 대 1' })).toBeInTheDocument();
  });

  it('굴림이 있는 쪽 숫자에만 종류와 다시 시작용 key 를 표시한다', () => {
    const { container, rerender } = render(<ScoreDigits home={1} away={0} />);
    expect(container.querySelector('[data-roll]')).toBeNull();

    rerender(<ScoreDigits home={1} away={0} roll={{ side: 'home', kind: 'up', key: 'fx-1|goal|home|1' }} />);
    const home = container.querySelector('[data-side="home"]');
    expect(home).toHaveAttribute('data-roll', 'up');
    expect(container.querySelector('[data-side="away"]')).not.toHaveAttribute('data-roll');
    const firstNode = home;

    rerender(<ScoreDigits home={2} away={0} roll={{ side: 'home', kind: 'up', key: 'fx-1|goal|home|2' }} />);
    expect(container.querySelector('[data-side="home"]')).not.toBe(firstNode);
  });

  it('같은 굴림 key 면 숫자 요소를 다시 만들지 않는다', () => {
    const roll = { side: 'away', kind: 'fix', key: 'fx-1|cancel' } as const;
    const { container, rerender } = render(<ScoreDigits home={1} away={0} roll={roll} />);
    const node = container.querySelector('[data-side="away"]');

    rerender(<ScoreDigits home={1} away={0} roll={roll} />);

    expect(container.querySelector('[data-side="away"]')).toBe(node);
    expect(node).toHaveAttribute('data-roll', 'fix');
  });
});
