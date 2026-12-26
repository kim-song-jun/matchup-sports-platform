import { act } from '@testing-library/react';
import { hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SearchExperience } from './search-experience';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  // The router knows the request URL on both sides, unlike `window`.
  useSearchParams: () => new URLSearchParams('q=futsal'),
}));

const analytics = vi.hoisted(() => ({ trackEvent: vi.fn() }));
vi.mock('@/lib/analytics', () => ({ trackEvent: analytics.trackEvent }));

vi.mock('@/hooks/use-v1-api', () => {
  const list = () => ({ data: { items: [] }, isLoading: false, isError: false });
  return {
    useV1RecentSearches: () => ({ data: { items: [] }, isLoading: false }),
    useV1RecordSearch: () => ({ mutate: vi.fn() }),
    useV1Tournaments: list,
    useV1Matches: () => ({ data: { items: [{ id: 'match-1', title: '성수 저녁 풋살' }] }, isLoading: false, isError: false }),
    useV1TeamMatches: list,
    useV1Teams: list,
    useV1LeagueMatches: list,
  };
});

let root: Root | undefined;
let container: HTMLElement | undefined;

afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  vi.unstubAllGlobals();
});

describe('SearchExperience 하이드레이션', () => {
  it('검색어가 있는 주소의 첫 브라우저 그림은 서버 그림과 같고, 검색 기록은 한 번만 남는다', async () => {
    window.history.replaceState(null, '', '/search?q=futsal');
    vi.stubGlobal('window', undefined);
    const html = renderToString(<SearchExperience />);
    vi.unstubAllGlobals();

    container = document.body.appendChild(document.createElement('div'));
    container.innerHTML = html;
    const recoverable: unknown[] = [];
    await act(async () => {
      root = hydrateRoot(container!, <SearchExperience />, { onRecoverableError: (error) => recoverable.push(error) });
    });

    expect(recoverable).toEqual([]);
    expect(container.textContent).toContain('성수 저녁 풋살');
    expect(analytics.trackEvent).toHaveBeenCalledTimes(1);
  });
});
