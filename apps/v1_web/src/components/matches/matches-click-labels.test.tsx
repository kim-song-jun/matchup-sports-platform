import type { ReactElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render as rtlRender, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildClickEvent } from '@/lib/click-analytics';
import { __resetNavigationHistoryForTests } from '@/lib/navigation-history';
import { MatchDetailPageView, MatchListPageView } from './matches-page';
import { getMatchDetailViewModel, getMatchListViewModel } from './matches.view-model';

vi.mock('next/navigation', () => ({
  usePathname: () => '/matches',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

afterEach(() => __resetNavigationHistoryForTests());

function render(ui: ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return rtlRender(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

/** The event GA would receive for a click on `element`, or null when nothing is sent. */
function eventFor(element: Element, pathname = '/matches') {
  return buildClickEvent(element, pathname);
}

function option(label: string, value: string) {
  return { label, value, href: `/matches?x=${value}` };
}

function listModel() {
  const base = getMatchListViewModel();
  const card = base.matches[0];
  return {
    ...base,
    isLoading: false,
    hasNext: true,
    onLoadMore: vi.fn(),
    sports: base.sports.map((sport) => ({ ...sport, href: `/matches?sport=${sport.key}` })),
    matches: [
      { ...card, id: 'm-a', image: null },
      { ...card, id: 'm-b', image: '/mock/a.jpg' },
      { ...card, id: 'm-c', image: null },
    ],
    nearbyMatches: [{ ...card, id: 'm-n1', image: null }, { ...card, id: 'm-n2', image: null }],
    filterSheet: {
      open: true, closeHref: '/matches', resetHref: '/matches?reset=1', applyHref: '/matches?apply=1',
      sort: '' as const, view: 'card' as const, genderRule: '' as const, levels: [], regionId: '',
      sortOptions: [{ ...option('추천순', 'recommended'), value: 'recommended' as const }],
      genderOptions: [{ ...option('혼성', '성별 무관'), value: '성별 무관' as const }],
      levelOptions: [{ ...option('초급', 'beginner'), value: 'beginner' as const }],
      regionOptions: [option('전체', 'all')],
    },
  };
}

describe('match list click labels', () => {
  it('sport chips send the sport key, not the visible label', () => {
    const { container } = render(<MatchListPageView model={listModel()} />);
    const chips = within(container.querySelector<HTMLElement>('.tm-sport-chip-row')!);

    expect(eventFor(chips.getByRole('link', { name: /^전체/ }))?.params).toMatchObject({ control: 'sport_chip', option: 'all' });
    expect(eventFor(chips.getByRole('link', { name: /^풋살/ }))?.params).toMatchObject({ control: 'sport_chip', option: 'futsal' });
    expect(eventFor(chips.getByRole('link', { name: /^축구/ }))?.params).toMatchObject({ control: 'sport_chip', option: 'soccer' });
  });

  it('numbers cards inside each list and tells the rails apart from the main list', () => {
    const { container } = render(<MatchListPageView model={listModel()} />);
    const cardEvents = (selector: string) => Array.from(container.querySelectorAll(selector))
      .map((el) => eventFor(el)?.params)
      .map((params) => `${params?.control}:${params?.section}:${params?.position}`);

    expect(cardEvents('.tm-match-card-stack > a')).toEqual(['list_card:list:1', 'list_card:list:2', 'list_card:list:3']);
    expect(cardEvents('.tm-match-rail-section a')).toEqual(['list_card:feature:1']);
    expect(cardEvents('.tm-match-nearby-section a')).toEqual(['list_card:nearby:1', 'list_card:nearby:2']);
  });

  it('labels the filter entry, each chip group by kind, apply, reset and load more', () => {
    render(<MatchListPageView model={listModel()} />);
    const sheet = screen.getByRole('dialog', { name: '매치 필터' });
    const control = (el: Element) => {
      const params = eventFor(el)?.params;
      return `${params?.control}${params?.option ? `:${params.option}` : ''}`;
    };

    expect(control(screen.getByRole('link', { name: '필터' }))).toBe('filter_open');
    expect(control(within(sheet).getByRole('link', { name: '전체' }))).toBe('filter_chip:region');
    expect(control(within(sheet).getByRole('link', { name: '추천순' }))).toBe('filter_chip:sort');
    expect(control(within(sheet).getByRole('link', { name: '혼성' }))).toBe('filter_chip:gender');
    expect(control(within(sheet).getByRole('link', { name: '초급' }))).toBe('filter_chip:level');
    expect(control(within(sheet).getByRole('link', { name: '적용하기' }))).toBe('filter_apply');
    expect(control(within(sheet).getByRole('link', { name: '초기화' }))).toBe('filter_reset');
    expect(eventFor(within(sheet).getByRole('link', { name: '닫기' }))).toBeNull();
    expect(control(screen.getByRole('button', { name: '더 보기' }))).toBe('load_more');
  });

  it('labels both create entries as the create funnel start', () => {
    render(<MatchListPageView model={listModel()} />);

    for (const link of screen.getAllByRole('link', { name: /매치 만들기/ })) {
      expect(eventFor(link)).toEqual({ name: 'match_create_start', params: { screen: 'matches' } });
    }
  });
});

describe('match detail click labels', () => {
  const detailPath = '/matches/match-1';

  it('marks the apply button as the funnel start only when it opens the apply dialog', () => {
    const opening = { ...getMatchDetailViewModel('default'), startsApply: true, onApply: vi.fn() };
    const { unmount } = render(<MatchDetailPageView model={opening} />);

    for (const button of screen.getAllByRole('button', { name: opening.applyLabel ?? '참가 신청' })) {
      expect(eventFor(button, detailPath)).toEqual({ name: 'match_apply_start', params: { screen: 'match_detail' } });
    }
    unmount();

    const cancelling = { ...getMatchDetailViewModel('pending'), onApply: vi.fn() };
    render(<MatchDetailPageView model={cancelling} />);
    for (const button of screen.getAllByRole('button', { name: '신청 취소' })) {
      expect(button).not.toHaveAttribute('data-ga');
    }
  });

  it('labels share and chat', () => {
    render(<MatchDetailPageView model={{ ...getMatchDetailViewModel('approved'), onChat: vi.fn(), onShare: vi.fn() }} />);

    for (const button of screen.getAllByRole('button', { name: '공유' })) {
      expect(eventFor(button, detailPath)?.params).toMatchObject({ control: 'detail_share', screen: 'match_detail' });
    }
    for (const button of screen.getAllByRole('button', { name: '채팅' })) {
      expect(eventFor(button, detailPath)?.params).toMatchObject({ control: 'detail_chat', screen: 'match_detail' });
    }
  });
});
