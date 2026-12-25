import type { ReactElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render as rtlRender, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildClickEvent } from '@/lib/click-analytics';
import { __resetNavigationHistoryForTests } from '@/lib/navigation-history';
import { buildSportChips } from './team-matches.card-model';
import { TeamMatchDetailPageView, TeamMatchListPageView } from './team-matches-page';
import { getTeamMatchDetailViewModel, getTeamMatchListViewModel } from './team-matches.view-model';

vi.mock('next/navigation', () => ({
  usePathname: () => '/team-matches',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

afterEach(() => __resetNavigationHistoryForTests());

function render(ui: ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return rtlRender(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

function eventFor(element: Element, pathname = '/team-matches') {
  return buildClickEvent(element, pathname);
}

function summarize(element: Element, pathname?: string) {
  const params = eventFor(element, pathname)?.params;
  return `${params?.control}${params?.option ? `:${params.option}` : ''}`;
}

function option(label: string, value: string) {
  return { label, value, href: `/team-matches?x=${value}` };
}

function listModel() {
  const base = getTeamMatchListViewModel();
  const card = base.matches[0];
  return {
    ...base,
    isLoading: false,
    hasNext: true,
    onLoadMore: vi.fn(),
    sports: base.sports.map((sport) => ({ ...sport, href: `/team-matches?sport=${sport.key}` })),
    matches: [{ ...card, id: 'tm-a' }, { ...card, id: 'tm-b' }],
    filterSheet: {
      open: true, closeHref: '/team-matches', resetHref: '/team-matches?reset=1', applyHref: '/team-matches?apply=1',
      sort: '' as const, view: 'card' as const, genderRule: '' as const, levels: [], kind: '' as const,
      sortOptions: [{ ...option('추천순', 'recommended'), value: 'recommended' as const }],
      genderOptions: [{ ...option('혼성', '성별 무관'), value: '성별 무관' as const }],
      levelOptions: [{ ...option('초급', 'beginner'), value: 'beginner' as const }],
      kindOptions: [{ ...option('전체', ''), value: '' as const }],
    },
  };
}

describe('team match list click labels', () => {
  it('sport chips send the sport key and the cards are numbered in list order', () => {
    const { container } = render(<TeamMatchListPageView model={listModel()} />);
    const chips = within(container.querySelector<HTMLElement>('.tm-sport-chip-row')!);

    expect(summarize(chips.getByRole('link', { name: /^전체/ }))).toBe('sport_chip:all');
    expect(summarize(chips.getByRole('link', { name: /^풋살/ }))).toBe('sport_chip:futsal');

    const cards = Array.from(container.querySelectorAll('.tm-team-match-schedule > a')).map((el) => {
      const params = eventFor(el)?.params;
      return `${params?.control}:${params?.section}:${params?.position}`;
    });
    expect(cards).toEqual(['list_card:list:1', 'list_card:list:2']);
  });

  it('labels the filter entry, chip groups by kind, apply, reset and load more', () => {
    render(<TeamMatchListPageView model={listModel()} />);
    const sheet = screen.getByRole('dialog', { name: '팀매치 필터' });

    expect(summarize(screen.getByRole('link', { name: '필터' }))).toBe('filter_open');
    expect(summarize(within(sheet).getByRole('link', { name: '추천순' }))).toBe('filter_chip:sort');
    expect(summarize(within(sheet).getByRole('link', { name: '혼성' }))).toBe('filter_chip:gender');
    expect(summarize(within(sheet).getByRole('link', { name: '초급' }))).toBe('filter_chip:level');
    expect(summarize(within(sheet).getByRole('link', { name: '적용하기' }))).toBe('filter_apply');
    expect(summarize(within(sheet).getByRole('link', { name: '초기화' }))).toBe('filter_reset');
    expect(summarize(screen.getByRole('button', { name: '더 보기' }))).toBe('load_more');
  });

  it('labels both create entries as the create funnel start', () => {
    render(<TeamMatchListPageView model={listModel()} />);

    for (const link of screen.getAllByRole('link', { name: '팀매치 만들기' })) {
      expect(eventFor(link)).toEqual({ name: 'team_match_create_start', params: { screen: 'team_matches' } });
    }
  });
});

describe('buildSportChips analytics keys', () => {
  it('uses the master sport code for each chip and `all` for the first one', () => {
    const chips = buildSportChips({
      base: getTeamMatchListViewModel(),
      params: new URLSearchParams(),
      matches: [],
      sports: [{ id: 'sport-futsal', name: '풋살', code: 'futsal' }, { id: 'sport-soccer', name: '축구', code: 'soccer' }],
    });

    expect(chips.map((chip) => chip.key)).toEqual(['all', 'futsal', 'soccer']);
  });
});

describe('team match detail click labels', () => {
  const detailPath = '/team-matches/team-match-1';

  it('marks the apply button as the funnel start only when it opens the team picker', () => {
    const opening = getTeamMatchDetailViewModel('default');
    opening.applyLabel = '신청하기';
    opening.applyTeamPicker = {
      teams: [{ teamId: 'a', name: '합정 유나이티드', roleLabel: '팀장', eligible: true, reason: null }],
      defaultTeamId: 'a',
      submit: vi.fn(),
    };
    const { unmount } = render(<TeamMatchDetailPageView model={opening} />);
    for (const button of screen.getAllByRole('button', { name: '신청하기' })) {
      expect(eventFor(button, detailPath)).toEqual({ name: 'team_match_apply_start', params: { screen: 'team_match_detail' } });
    }
    unmount();

    const cancelling = { ...getTeamMatchDetailViewModel('pending'), onApply: vi.fn() };
    render(<TeamMatchDetailPageView model={cancelling} />);
    for (const button of screen.getAllByRole('button', { name: '신청 취소' })) {
      expect(button).not.toHaveAttribute('data-ga');
    }
  });

  it('labels share and chat', () => {
    render(<TeamMatchDetailPageView model={{ ...getTeamMatchDetailViewModel('approved'), onChat: vi.fn(), onShare: vi.fn() }} />);

    for (const button of screen.getAllByRole('button', { name: '공유' })) {
      expect(summarize(button, detailPath)).toBe('detail_share');
    }
    for (const button of screen.getAllByRole('button', { name: '채팅' })) {
      expect(summarize(button, detailPath)).toBe('detail_chat');
    }
  });

  it('labels the team links', () => {
    const model = getTeamMatchDetailViewModel('default');
    render(<TeamMatchDetailPageView model={{ ...model, match: { ...model.match, hostTeamId: 'team-home', hostTeamHref: '/teams/team-home' } }} />);

    const links = screen.getAllByRole('link', { name: /팀 보기$/ });
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) expect(summarize(link, detailPath)).toBe('detail_team_link');
  });
});
