import { act, render, screen } from '@testing-library/react';
import { isValidElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SCOREBOARD_TIMING } from '@/components/scoreboard/scoreboard-constants';
import { reportClientError } from '@/lib/client-error-reporter';
import { resolveRouteChrome } from '@/lib/route-chrome';
import { DEFAULT_SCOREBOARD_OPTIONS } from '@/lib/scoreboard-route';
import { fetchPublicV1 } from '@/lib/seo';
import { makeDetail } from '@/test/msw/scoreboard-fixtures';
import ScoreboardError from './error';
import ScoreboardLoading from './loading';
import ScoreboardNotFound, { metadata as notFoundMetadata } from './not-found';
import ScoreboardPage, { generateMetadata } from './page';

const router = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('next/navigation', () => ({
  notFound: vi.fn(() => {
    throw new Error('NEXT_NOT_FOUND');
  }),
  useRouter: () => router,
}));

vi.mock('@/lib/client-error-reporter', () => ({ reportClientError: vi.fn() }));

vi.mock('@/lib/seo', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/seo')>();
  return { ...original, fetchPublicV1: vi.fn() };
});

const theme = vi.hoisted(() => ({ useForcedTheme: vi.fn() }));
vi.mock('@/components/providers/theme-provider', () => ({ useForcedTheme: theme.useForcedTheme }));

vi.mock('@/components/scoreboard/scoreboard-page-client', () => ({ ScoreboardPageClient: () => null }));

const ID = '00000000-0000-4000-8000-000000000001';
const seed = makeDetail({ id: ID, title: '겨울 풋살 대회' });

const call = (searchParams: Record<string, string | string[] | undefined> = {}) =>
  ScoreboardPage({ params: Promise.resolve({ id: ID }), searchParams: Promise.resolve(searchParams) });

describe('전광판 서버 페이지', () => {
  beforeEach(() => {
    vi.mocked(fetchPublicV1).mockReset();
    theme.useForcedTheme.mockClear();
  });

  it('대회가 없으면 진짜 404 이고, 메타는 색인하지 않는다', async () => {
    vi.mocked(fetchPublicV1).mockResolvedValue(null);

    await expect(call()).rejects.toThrow('NEXT_NOT_FOUND');
    await expect(generateMetadata({ params: Promise.resolve({ id: ID }) })).resolves.toMatchObject({
      robots: { index: false, follow: false },
    });
  });

  it('있는 대회도 색인하지 않고 제목에 전광판을 붙인다', async () => {
    vi.mocked(fetchPublicV1).mockResolvedValue(seed);

    const metadata = await generateMetadata({ params: Promise.resolve({ id: ID }) });

    expect(metadata).toMatchObject({ robots: { index: false, follow: false } });
    expect(String(metadata.title)).toContain('겨울 풋살 대회 전광판');
  });

  it('대회 상세만 받아 시드로 넘기고, 일정은 서버에서 받지 않는다', async () => {
    vi.mocked(fetchPublicV1).mockResolvedValue(seed);

    const element = await call();

    expect(fetchPublicV1).toHaveBeenCalledTimes(1);
    expect(fetchPublicV1).toHaveBeenCalledWith(`/tournaments/${ID}`, { cache: 'no-store' });
    expect(isValidElement(element)).toBe(true);
    expect((element as { props: unknown }).props).toMatchObject({ tournamentId: ID, seed });
  });

  it('주소의 mode · field · theme 을 규칙대로 해석해 넘긴다', async () => {
    vi.mocked(fetchPublicV1).mockResolvedValue(seed);

    const parsed = async (query: Record<string, string | string[] | undefined>) =>
      ((await call(query)) as { props: { params: unknown } }).props.params;

    expect(await parsed({ mode: 'b', field: 'A구장', theme: 'light' })).toEqual({
      mode: 'b',
      field: 'A구장',
      theme: 'light',
      options: DEFAULT_SCOREBOARD_OPTIONS,
    });
    expect(await parsed({})).toEqual({ mode: 'c', field: null, theme: 'dark', options: DEFAULT_SCOREBOARD_OPTIONS });
    expect(await parsed({ mode: 'zzz', theme: 'neon' })).toEqual({
      mode: 'c',
      field: null,
      theme: 'dark',
      options: DEFAULT_SCOREBOARD_OPTIONS,
    });
    expect(await parsed({ mode: ['auto', 'a'], theme: ['light'], hide: 'fouls,cards' })).toEqual({
      mode: 'auto',
      field: null,
      theme: 'light',
      options: { ...DEFAULT_SCOREBOARD_OPTIONS, fouls: false, cards: false },
    });
  });
});

describe('전광판 로딩 · 404 화면', () => {
  it('앱 셸(route-chrome)에 등록되지 않아 TV 화면에 상·하단 바가 없다', () => {
    expect(resolveRouteChrome(`/tournaments/${ID}/scoreboard`)).toBeNull();
  });

  it('로딩은 무대 가운데 「불러오는 중」 한 줄이고, 상세 화면 스켈레톤을 쓰지 않는다', () => {
    const { container } = render(<ScoreboardLoading />);

    expect(screen.getByRole('heading', { name: '불러오는 중' })).toBeInTheDocument();
    expect(container.querySelector('[aria-busy], .tm-skeleton')).toBeNull();
  });

  it('404 는 공개 안내 한 줄이고 앱 셸로 돌아가는 링크가 없다', () => {
    render(<ScoreboardNotFound />);

    expect(screen.getByRole('heading', { name: '공개된 대회·리그만 볼 수 있어요' })).toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(notFoundMetadata).toMatchObject({ robots: { index: false, follow: false } });
  });

  it.each([
    ['', 'dark'],
    ['?theme=light', 'light'],
    ['?mode=b&theme=zzz', 'dark'],
  ])('로딩·404 도 주소(%s)의 테마를 강제해 TV 가 흰색으로 번쩍이지 않는다', (search, expected) => {
    window.history.replaceState({}, '', `/tournaments/${ID}/scoreboard${search}`);

    render(<ScoreboardLoading />);
    expect(theme.useForcedTheme).toHaveBeenLastCalledWith(expected);

    render(<ScoreboardNotFound />);
    expect(theme.useForcedTheme).toHaveBeenLastCalledWith(expected);
  });
});

describe('전광판 첫 열기 실패 — TV 가 스스로 다시 받는다', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    router.refresh.mockClear();
    vi.mocked(reportClientError).mockClear();
  });
  afterEach(() => vi.useRealTimers());

  it('404 화면은 글자는 그대로 두고 느린 받기 주기마다 서버 화면을 다시 받는다', () => {
    const { unmount } = render(<ScoreboardNotFound />);
    expect(screen.getByRole('heading', { name: '공개된 대회·리그만 볼 수 있어요' })).toBeInTheDocument();

    act(() => void vi.advanceTimersByTime(SCOREBOARD_TIMING.slowPollMs));
    expect(router.refresh).toHaveBeenCalledTimes(1);

    unmount();
    act(() => void vi.advanceTimersByTime(3 * SCOREBOARD_TIMING.slowPollMs));
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it('서버 받기가 실패해 오류 경계에 닿아도 「불러오는 중」으로 두고 다시 받으며 경계를 되돌린다 — 오류는 보고한다', () => {
    const failure = new Error('SEO metadata request failed: /tournaments/x (503)');
    const reset = vi.fn();
    render(<ScoreboardError error={failure} reset={reset} />);

    expect(screen.getByRole('heading', { name: '불러오는 중' })).toBeInTheDocument();
    expect(reportClientError).toHaveBeenCalledWith(expect.objectContaining({ message: failure.message }));

    act(() => void vi.advanceTimersByTime(SCOREBOARD_TIMING.slowPollMs));

    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(reset).toHaveBeenCalledTimes(1);
  });
});
