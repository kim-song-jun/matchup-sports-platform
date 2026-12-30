import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { V1CompetitionDayMatch, V1CompetitionMatchDay } from '@/types/api';
import { CompetitionMatchDayAll, CompetitionMatchDayBox } from './competition-match-day';

const league = { id: 'l-1', title: '화요 리그', kind: 'league' } as const;
const cup = { id: 'c-1', title: '겨울 컵', kind: 'tournament' } as const;
const match = (id: string, over: Partial<V1CompetitionDayMatch> = {}): V1CompetitionDayMatch => ({
  id, competition: league, startAt: '2026-12-29T11:00:00.000Z', state: 'scheduled',
  home: { name: `홈 ${id}`, logoUrl: null }, away: { name: `원정 ${id}`, logoUrl: null }, score: null, placeName: null, ...over,
});
const day = (matches: V1CompetitionDayMatch[], isToday = true): V1CompetitionMatchDay => ({ date: '2026-12-29', isToday, matches });
const box = (value: V1CompetitionMatchDay | undefined) => render(<CompetitionMatchDayBox day={value} allHref="/tournaments?view=matches" onOpenAll={vi.fn()} />);
const all = (value: V1CompetitionMatchDay) => render(
  <CompetitionMatchDayAll day={value} pending={false} failed={false} checkedAt={0} onRetry={vi.fn()} listHref="/tournaments" onBackToList={vi.fn()} />,
);

describe('오늘 경기 칸', () => {
  it('경기가 없으면 칸이 없다', () => {
    expect(box({ date: null, isToday: false, matches: [] }).container).toBeEmptyDOMElement();
  });

  it('오늘은 시간을, 다른 날은 날짜만 적는다', () => {
    const { container, unmount } = box(day([match('1')]));
    expect(screen.getByRole('region', { name: '오늘 경기' })).toBeInTheDocument();
    expect(container.querySelector('time')).toHaveTextContent('20:00');
    unmount();
    const next = box(day([match('1')], false));
    expect(screen.getByRole('region', { name: '다음 경기' })).toBeInTheDocument();
    expect(next.container.querySelector('time')).toHaveTextContent('12/29');
    expect(next.container).not.toHaveTextContent('20:00');
  });

  it('경기를 대회·리그마다 묶고, 누르면 그 경기로 간다', () => {
    box(day([match('1'), match('2', { competition: cup }), match('3')]));
    const list = screen.getByRole('group', { name: '오늘 경기 3개' });
    expect(within(list).getAllByRole('heading').map((heading) => heading.textContent)).toEqual(['화요 리그', '겨울 컵']);
    expect(within(list).getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
      '/league-matches/l-1/fixtures/1', '/league-matches/l-1/fixtures/3', '/tournaments/c-1/matches/2',
    ]);
  });

  it('승부차기로 끝난 경기는 승부차기 점수를 함께 적는다', () => {
    box(day([match('1', { state: 'ended', score: { home: 1, away: 1, penalties: { home: 4, away: 3 } } }), match('2', { state: 'ended', score: { home: 2, away: 0, penalties: null } })]));
    expect(screen.getAllByText('종료 · PK 4:3')).toHaveLength(2);
    expect(screen.getAllByText('종료')).toHaveLength(2);
  });

  it('앱 카드는 6개까지만 보이고 나머지 수를 알린다', () => {
    box(day(Array.from({ length: 8 }, (_, index) => match(String(index)))));
    expect(screen.getByRole('link', { name: '2경기 더 보기' })).toHaveAttribute('href', '/tournaments?view=matches');
  });
});

describe('경기 모두 보기', () => {
  it('대회마다 상세로 가는 링크가 있고 다른 날도 시간을 보여 준다', () => {
    all(day([match('1', { state: 'live', score: { home: 2, away: 1, penalties: null }, placeName: '용산 풋살장' }), match('2', { competition: cup })], false));
    expect(screen.getByRole('link', { name: '겨울 컵 상세 보기' })).toHaveAttribute('href', '/tournaments/c-1');
    expect(screen.getByRole('region', { name: '화요 리그' })).toHaveTextContent(/용산 풋살장.*20:00.*2 : 1.*진행 중/);
    expect(screen.getByRole('link', { name: '전체 목록 보기' })).toHaveAttribute('href', '/tournaments');
  });

  it('경기가 없으면 빈 안내를 보여 준다', () => {
    all({ date: null, isToday: false, matches: [] });
    expect(screen.getByText('예정된 경기가 없어요')).toBeInTheDocument();
  });
});
