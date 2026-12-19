import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { v1Keys } from '@/lib/query-keys';
import type { V1TournamentOperationsBoardItem } from '@/types/api';
import { BoardCardView, CardActionLink } from './board-card';
import { buildBoardCards } from './ops-board-model';

function makeCard(over: Partial<V1TournamentOperationsBoardItem> = {}) {
  const item: V1TournamentOperationsBoardItem = {
    fixtureId: 'f1',
    tournamentId: 't-1',
    round: '조별리그',
    fixtureNumber: 1,
    legNumber: null,
    groupName: 'A조',
    gameId: 'g1',
    gameState: 'LIVE',
    fieldId: 'fld1',
    fieldName: '구장 1',
    homeRegistrationId: 'rh1',
    awayRegistrationId: 'ra1',
    scheduledAt: '2026-12-20T01:00:00.000Z',
    currentScore: null,
    currentRevisionState: null,
    warnings: [],
    version: 1,
    revisionId: null,
    stableRevision: 's1',
    ...over,
  };
  return buildBoardCards({
    items: [item],
    liveWarnings: new Map(),
    labelFor: () => ({ title: '팀 A vs 팀 B', subtitle: '조별리그' }),
    staff: [],
    role: 'PLATFORM_OPS',
    now: new Date('2026-12-20T01:00:00.000Z'),
  })[0];
}

describe('BoardCardView & CardActionLink', () => {
  it('compact 액션 링크도 최소 36px 높이와 tm-tap-44 터치 영역을 지킨다', () => {
    const card = makeCard();
    render(
      <CardActionLink
        card={card}
        action={card.action!}
        liveBase="/admin/live/t-1"
        consoleQuery=""
        compact
      />,
    );

    const link = screen.getByRole('link', { name: '팀 A vs 팀 B 경기 콘솔 열기' });
    expect(link).toHaveClass('min-h-[36px]', 'tm-tap-44');
    expect(link).not.toHaveClass('h-7');
  });

  it('calendar variant 카드는 overflow-hidden 으로 터치 영역을 자르지 않는다', () => {
    const card = makeCard();
    render(
      <BoardCardView
        card={card}
        liveBase="/admin/live/t-1"
        consoleQuery=""
        variant="calendar"
        onOpenInfo={() => {}}
      />,
    );

    const article = screen.getByRole('article', { name: '팀 A vs 팀 B' });
    expect(article).not.toHaveClass('overflow-hidden');
  });

  it('콘솔 링크 hover/focus 시 lineup과 game을 staleTime 10_000으로 prefetch하고 href/aria-label은 유지한다', () => {
    const client = new QueryClient();
    const prefetchSpy = vi.spyOn(client, 'prefetchQuery').mockResolvedValue(undefined);
    const card = makeCard({ gameId: 'g-hover' });

    render(
      <QueryClientProvider client={client}>
        <BoardCardView
          card={card}
          liveBase="/admin/live/t-1"
          consoleQuery=""
          onOpenInfo={() => {}}
        />
      </QueryClientProvider>,
    );

    const link = screen.getByRole('link', { name: '팀 A vs 팀 B 경기 콘솔 열기' });
    expect(link).toHaveAttribute('href', '/admin/live/t-1/fixtures/f1/operate');

    fireEvent.mouseEnter(link);
    expect(prefetchSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        queryKey: v1Keys.fixtureLineup('t-1', 'f1'),
        staleTime: 10_000,
      }),
    );
    expect(prefetchSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        queryKey: v1Keys.game('g-hover'),
        staleTime: 10_000,
      }),
    );

    prefetchSpy.mockClear();
    fireEvent.focus(link);
    expect(prefetchSpy).toHaveBeenCalledTimes(2);
  });

  it('gameId가 없는 콘솔 링크 focus 시에는 lineup만 prefetch한다', () => {
    const client = new QueryClient();
    const prefetchSpy = vi.spyOn(client, 'prefetchQuery').mockResolvedValue(undefined);
    const card = makeCard({ gameId: null, gameState: 'SCHEDULED' });

    render(
      <QueryClientProvider client={client}>
        <BoardCardView
          card={card}
          liveBase="/admin/live/t-1"
          consoleQuery=""
          onOpenInfo={() => {}}
        />
      </QueryClientProvider>,
    );

    const link = screen.getByRole('link', { name: '팀 A vs 팀 B 경기 콘솔 열기' });
    fireEvent.focus(link);
    expect(prefetchSpy).toHaveBeenCalledTimes(1);
    expect(prefetchSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        queryKey: v1Keys.fixtureLineup('t-1', 'f1'),
        staleTime: 10_000,
      }),
    );
  });
});
