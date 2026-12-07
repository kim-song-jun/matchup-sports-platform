import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ReactElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import type { V1TournamentDetail } from '@/types/api';
import { TournamentDetailView } from './tournament-detail-client';

vi.mock('next/navigation', () => ({
  usePathname: () => '/tournaments/synthetic-prize',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

function renderPage(ui: ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

function makeTournament(overrides: Partial<V1TournamentDetail> & Pick<V1TournamentDetail, 'id' | 'status' | 'format'>): V1TournamentDetail {
  return {
    kind: 'regular_tournament',
    sportId: 'sport-futsal',
    sport: { code: 'futsal', name: '풋살' },
    title: '테스트 대회',
    registrationDeadlineAt: null,
    rosterDeadlineAt: null,
    bracketPublishedAt: '2026-01-01T00:00:00.000Z',
    bracketPublishScheduledAt: null,
    scheduledAt: null,
    scheduledEndAt: null,
    venue: null,
    latitude: null,
    longitude: null,
    coverImageUrl: null,
    teamCount: 8,
    minPlayers: 5,
    maxPlayers: 10,
    genderCategory: null,
    genderMinMale: null,
    genderMaxMale: null,
    genderMinFemale: null,
    genderMaxFemale: null,
    entryFee: 0,
    entryFeeConfigured: true,
    prizePool: null,
    prizeSummary: null,
    prizeBreakdown: null,
    promoHomeEnabled: false,
    promoHomeTitle: null,
    promoHomeSubtitle: null,
    promoHomeImageUrl: null,
    promoHomeBadgeText: null,
    promoHomeDateText: null,
    promoHomeTeamsText: null,
    promoHomeLocationText: null,
    promoHomePrizeText: null,
    promoHomePriority: 0,
    promoListEnabled: false,
    promoListTitle: null,
    promoListSubtitle: null,
    promoListImageUrl: null,
    promoListBadgeText: null,
    promoListDateText: null,
    promoListTeamsText: null,
    promoListLocationText: null,
    promoListPrizeText: null,
    promoListPriority: 0,
    campaignSlug: null,
    rulesText: null,
    yellowAccumulationLimit: null,
    redCardSuspensionMatches: null,
    refundPolicyText: null,
    confirmedCount: 0,
    participantTeams: [],
    pendingPaymentCount: 0,
    groups: [],
    fixtures: [],
    leagueFixtures: [],
    announcements: [],
    sponsors: [],
    reviews: [],
    reviewsTotalCount: 0,
    awards: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

// Resolve the actual rendered inline token against repository CSS; jsdom does not
// reliably compute custom properties. These calculations are not browser/alpha QA.
const css = readFileSync(resolve(process.cwd(), 'src/app/globals.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
function tokens(dark = false) {
  const declarations = (selector: RegExp) => {
    const block = css.match(selector)?.[1];
    if (!block) throw new Error('Missing theme declarations');
    return [...block.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map(([, key, value]) => [key, value.trim()] as const);
  };
  return new Map([...declarations(/:root\s*\{([^}]*)\}/), ...(dark ? declarations(/:root\.dark\s*\{([^}]*)\}/) : [])]);
}
function resolveToken(value: string, dark = false): string {
  const theme = tokens(dark);
  const visited = new Set<string>();
  while (value.startsWith('var(')) {
    const key = value.match(/^var\((--[\w-]+)\)$/)?.[1];
    if (!key || visited.has(key) || !theme.has(key)) throw new Error(`Invalid or missing token: ${value}`);
    visited.add(key);
    value = theme.get(key)!;
  }
  return value;
}
function contrast(a: string, b: string) {
  const luminance = (hex: string) => {
    if (!/^#[0-9a-f]{6}$/i.test(hex)) throw new Error(`Expected opaque CSS color, received ${hex}`);
    return [1, 3, 5].map((offset) => parseInt(hex.slice(offset, offset + 2), 16) / 255)
      .map((channel) => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4)
      .reduce((sum, channel, index) => sum + channel * [0.2126, 0.7152, 0.0722][index], 0);
  };
  const [l1, l2] = [luminance(a), luminance(b)];
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

describe('actual tournament prize caption contrast', () => {
  it.each(['open', 'completed'] as const)('%s 상세에서 반복 시상을 묶고 종료 후에만 결과 링크를 표시한다', async (status) => {
    const user = userEvent.setup();
    renderPage(<TournamentDetailView tournament={makeTournament({
      id: 'synthetic-grouped-prize', status, format: 'knockout',
      prizeSummary: '총 800만원 상당의 상금 및 상품',
      prizeBreakdown: '우승 1000000 / 우승 트로피 / MVP 트레이닝복 / MVP 삭스 / 추첨 경품',
    })} myRegistration={null} />);
    const region = screen.getByRole('region', { name: '상품 및 상금 안내' });
    expect(within(region).getAllByText('우승', { exact: true })).toHaveLength(1);
    expect(within(region).getByText('우승').parentElement).toHaveTextContent('트로피');
    expect(within(region).getByText('우승').parentElement).toHaveTextContent('1,000,000원');
    expect(within(region).queryByText('MVP', { exact: true })).not.toBeInTheDocument();
    expect(within(region).getAllByRole('listitem')).toHaveLength(2);
    await user.click(within(region).getByRole('button', { name: '상품 전체 보기 (총 5개)' }));
    expect(within(region).getAllByText('MVP', { exact: true })).toHaveLength(1);
    expect(within(region).getByText('MVP').parentElement).toHaveTextContent('트레이닝복');
    expect(within(region).getByText('MVP').parentElement).toHaveTextContent('삭스');
    await user.click(within(region).getByRole('button', { name: '접기' }));
    expect(within(region).getAllByRole('listitem')).toHaveLength(2);
    expect(within(region).queryByText('MVP', { exact: true })).not.toBeInTheDocument();
    const link = within(region).queryByRole('link', { name: '시상 결과 보기 →' });
    if (status === 'completed') expect(link).toHaveAttribute('href', '/tournaments/synthetic-grouped-prize/awards');
    else expect(link).not.toBeInTheDocument();
  });
  it.each(['open', 'completed'] as const)('%s uses a sufficient light caption token while preserving the surrounding card', (status) => {
    const tournament = makeTournament({ id: 'synthetic-prize', status, format: 'knockout', prizeSummary: '합성 상금 안내', prizeBreakdown: '우승 300,000원 / 준우승 200,000원' });
    renderPage(<TournamentDetailView tournament={tournament} myRegistration={null} />);
    const region = screen.getByRole('region', { name: '상품 및 상금 안내' });
    const caption = within(region).getByText('상품 및 상금');
    const card = caption.closest<HTMLElement>('.tm-card');
    expect(card).not.toBeNull();
    expect(caption).toHaveClass('tm-text-caption');
    expect(caption.style.fontWeight).toBe('700');
    expect(caption.style.color).toBe('var(--grey700)');
    expect(card!.style.background).toBe('var(--orange50)');
    expect(card).not.toHaveClass('tm-on-tint');
    const foreground = resolveToken(caption.style.color);
    const background = resolveToken(card!.style.background);
    expect(contrast(foreground, background)).toBeGreaterThanOrEqual(4.5);

    const body = within(region).getByText('합성 상금 안내');
    expect(body).toHaveClass('tm-text-body-lg');
    expect(body.style.color).toBe('var(--orange700)');
    expect(body.style.fontWeight).toBe('800');
    const rank = within(region).getByText('우승');
    expect(rank.style.color).toBe('var(--text-strong)');
    expect(rank.tagName).toBe('DT');
    expect(rank.parentElement).toHaveTextContent('300,000원');
    expect(within(region).getByRole('region', { name: '팀 시상' })).toContainElement(rank);
    // Same old/new dark foreground; no actual dark contrast or alpha-after claim.
    expect(resolveToken(caption.style.color, true)).toBe(resolveToken('var(--text-muted)', true));
  });

  it.each(['open', 'completed'] as const)('does not invent a prize card when %s has no prize summary', (status) => {
    renderPage(<TournamentDetailView tournament={makeTournament({ id: 'synthetic-no-prize', status, format: 'knockout' })} myRegistration={null} />);
    expect(screen.queryByRole('region', { name: '상품 및 상금 안내' })).not.toBeInTheDocument();
  });

  it('does not invent prize content from a blank summary', () => {
    renderPage(<TournamentDetailView tournament={makeTournament({ id: 'synthetic-blank-prize', status: 'completed', format: 'knockout', prizeSummary: '  ' })} myRegistration={null} />);
    expect(screen.queryByText('상품 및 상금')).not.toBeInTheDocument();
  });

  it('does not invent a prize card when prizePool is 0 and summary/breakdown are empty', () => {
    renderPage(<TournamentDetailView tournament={makeTournament({ id: 'synthetic-zero-pool', status: 'open', format: 'knockout', prizePool: 0, prizeSummary: ' ', prizeBreakdown: '' })} myRegistration={null} />);
    expect(screen.queryByRole('region', { name: '상품 및 상금 안내' })).not.toBeInTheDocument();
  });

  it('shows the prize card and breakdown rows in open status when only prizeBreakdown is set', () => {
    renderPage(<TournamentDetailView tournament={makeTournament({
      id: 'synthetic-open-breakdown-only',
      status: 'open',
      format: 'knockout',
      prizeSummary: null,
      prizePool: null,
      prizeBreakdown: '우승 600,000원 / 준우승 300,000원',
    })} myRegistration={null} />);

    const region = screen.getByRole('region', { name: '상품 및 상금 안내' });
    expect(within(region).getByText('상품 및 상금')).toBeInTheDocument();
    expect(within(region).getByText('상금 · 시상 안내')).toHaveStyle({ color: 'var(--orange700)' });
    expect(within(region).getByText('우승').parentElement).toHaveTextContent('600,000원');
    expect(within(region).getByText('준우승').parentElement).toHaveTextContent('300,000원');
  });

  it('shows formatted total prize pool in open status when only prizePool is set', () => {
    renderPage(<TournamentDetailView tournament={makeTournament({
      id: 'synthetic-open-pool-only',
      status: 'open',
      format: 'knockout',
      prizeSummary: null,
      prizePool: 1000000,
      prizeBreakdown: null,
    })} myRegistration={null} />);

    const region = screen.getByRole('region', { name: '상품 및 상금 안내' });
    const headline = within(region).getByText('총 상금 1,000,000원');
    expect(headline).toHaveClass('tm-text-body-lg');
    expect(headline.style.color).toBe('var(--orange700)');
  });

  it('shows total prize pool and breakdown rows together in open status when prizeSummary is omitted', () => {
    renderPage(<TournamentDetailView tournament={makeTournament({
      id: 'synthetic-open-pool-and-breakdown',
      status: 'open',
      format: 'league',
      prizeSummary: '',
      prizePool: 1000000,
      prizeBreakdown: '우승 600,000원 / 준우승 400,000원',
    })} myRegistration={null} />);

    const region = screen.getByRole('region', { name: '상품 및 상금 안내' });
    expect(within(region).getByText('총 상금 1,000,000원')).toBeInTheDocument();
    expect(within(region).getByText('우승').parentElement).toHaveTextContent('600,000원');
  });

  it('shows split-final awardSets in open status in upper-before-lower order with accessible contrast', () => {
    renderPage(<TournamentDetailView tournament={makeTournament({
      id: 'synthetic-open-award-sets',
      status: 'open',
      format: 'league_knockouts',
      prizeSummary: null,
      prizePool: null,
      prizeBreakdown: null,
      awardSets: [
        { bracketTrack: 'lower', prizePool: 300000, prizeSummary: '하위 우승 트로피', prizeBreakdown: '우승 300,000원' },
        { bracketTrack: 'upper', prizePool: 700000, prizeSummary: '상위 우승 트로피', prizeBreakdown: '우승 500,000원 / 준우승 200,000원' },
        { bracketTrack: 'empty', prizePool: 0, prizeSummary: '  ', prizeBreakdown: '' },
      ],
    })} myRegistration={null} />);

    const region = screen.getByRole('region', { name: '상품 및 상금 안내' });
    expect(within(region).getByText('결선별 상금 · 시상')).toBeInTheDocument();

    const headings = within(region).getAllByRole('heading', { level: 3 }).map((el) => el.textContent);
    expect(headings.filter((text) => text?.endsWith('결선 시상'))).toEqual(['상위 결선 시상', '하위 결선 시상']);
    expect(within(region).queryByRole('region', { name: 'empty 시상' })).not.toBeInTheDocument();

    const upperRegion = within(region).getByRole('region', { name: '상위 결선 시상' });
    expect(within(upperRegion).getByText('총 상금 700,000원')).toBeInTheDocument();
    const upperSummary = within(upperRegion).getByText('상위 우승 트로피');
    expect(upperSummary.style.color).toBe('var(--grey700)');
    const card = region.querySelector<HTMLElement>('.tm-card')!;
    expect(contrast(resolveToken(upperSummary.style.color), resolveToken(card.style.background))).toBeGreaterThanOrEqual(4.5);
    expect(within(upperRegion).getByText('우승').parentElement).toHaveTextContent('500,000원');

    const lowerRegion = within(region).getByRole('region', { name: '하위 결선 시상' });
    expect(within(lowerRegion).getByText('총 상금 300,000원')).toBeInTheDocument();
    expect(within(lowerRegion).getByText('하위 우승 트로피')).toBeInTheDocument();
  });
});
