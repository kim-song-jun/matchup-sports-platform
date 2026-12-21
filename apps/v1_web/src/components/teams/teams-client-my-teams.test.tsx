/** /teams 맨 위 "내 팀" 줄: 로그인했고 팀이 있을 때만, 검색·필터가 없을 때만 보인다. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render as rtlRender, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const searchParamsMock = vi.hoisted(() => ({ value: new URLSearchParams('') }));

const hookMocks = vi.hoisted(() => ({
  useV1TeamPages: vi.fn(),
  useV1MasterSports: vi.fn(),
  useV1MasterRegions: vi.fn(),
  useV1AuthMe: vi.fn(),
  useV1Profile: vi.fn(),
  useV1MyTeams: vi.fn(),
  useV1RecentSearches: vi.fn(() => ({ data: { items: [] }, isLoading: false })),
  useV1RecordSearch: vi.fn(() => ({ mutate: vi.fn() })),
}));
vi.mock('@/hooks/use-v1-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-v1-api')>()),
  ...hookMocks,
}));
vi.mock('@/hooks/use-v1-app-shell', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-v1-app-shell')>()),
  ...hookMocks,
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/teams',
  useSearchParams: () => searchParamsMock.value,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));

import { TeamListPageClient } from './teams-client';

function render(ui: ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return rtlRender(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

const myTeam = {
  teamId: 'my-1', membershipId: 'm-1', name: '내가 속한 FC', role: 'owner', status: 'active', logoUrl: null,
  sport: { sportId: 's1', name: '풋살' }, region: null, memberCount: 8,
};

describe('TeamListPageClient — 내 팀 줄', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    searchParamsMock.value = new URLSearchParams('');
    hookMocks.useV1TeamPages.mockReturnValue({
      data: { pages: [{ items: [], nextCursor: null, pageInfo: { nextCursor: null, hasNext: false, totalCount: 0 } }] },
      isPending: false, isError: false, hasNextPage: false, isFetchingNextPage: false, fetchNextPage: vi.fn(),
    });
    hookMocks.useV1MasterSports.mockReturnValue({ data: [] });
    hookMocks.useV1MasterRegions.mockReturnValue({ data: [], isPending: false });
    hookMocks.useV1AuthMe.mockReturnValue({ data: { user: { id: 'u1' } }, isPending: false });
    hookMocks.useV1Profile.mockReturnValue({ data: { regions: [] }, isPending: false, isError: false });
    hookMocks.useV1MyTeams.mockReturnValue({ data: [myTeam] });
  });

  it('내 팀이 있으면 맨 위에 팀 이름·종목·역할이 보이고 상세로 이어진다', () => {
    render(<TeamListPageClient />);
    const link = screen.getByRole('link', { name: /내가 속한 FC/ });
    expect(link.getAttribute('href')).toBe('/teams/my-1');
    expect(link.textContent).toContain('풋살 · 팀장');
    expect(hookMocks.useV1MyTeams).toHaveBeenLastCalledWith(undefined, { enabled: true });
  });

  it('내 팀 칩은 목록 카드와 같은 로고 크기(54px)이고, 이름·종목 줄에 한 줄 말줄임을 덮어쓰는 인라인 display 가 없다', () => {
    render(<TeamListPageClient />);
    const link = screen.getByRole('link', { name: /내가 속한 FC/ });

    // 로고는 목록 카드와 같은 lg(54px) — md(40px)라 칩이 작아 보였다.
    const avatar = link.querySelector('[aria-hidden="true"]') as HTMLElement;
    expect(avatar.style.width).toBe('54px');
    expect(avatar.style.height).toBe('54px');
    // 인라인 display:block 이 line-clamp-1(display:-webkit-box)을 덮어쓰면 긴 이름이 3줄로 늘어난다.
    const lines = link.querySelectorAll('.line-clamp-1');
    expect(lines).toHaveLength(2);
    lines.forEach((line) => expect((line as HTMLElement).style.display).toBe(''));
  });

  /**
   * 크기의 단일 소스는 `--tm-team-card-height` 하나다 — 목록 카드(.tm-team-card-compact)와 내 팀 칩이
   * 같은 변수를 min-height 로 쓰므로 한쪽만 바뀌어 높이가 어긋나지 않는다.
   */
  it('내 팀 칩과 목록 카드는 같은 높이 변수를 쓴다', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/app/globals.css'), 'utf8');
    const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const rule = (selector: string) => css.match(new RegExp(`\\n${escapeRegExp(selector)}\\s*\\{([^}]*)\\}`))?.[1] ?? '';

    expect(rule('.tm-team-list')).toMatch(/--tm-team-card-height:\s*116px/);
    expect(rule('.tm-team-card-compact')).toMatch(/min-height:\s*var\(--tm-team-card-height\)/);
    expect(rule('.tm-my-team-chip')).toMatch(/min-height:\s*var\(--tm-team-card-height\)/);
    expect(rule('.tm-my-team-chip')).toMatch(/box-sizing:\s*border-box/);
    // 예전 220px 폭 상한은 목록 카드(350px)보다 작게 만들던 원인이라 두지 않는다.
    expect(rule('.tm-my-team-chip')).not.toMatch(/max-width/);
  });

  it('모바일에서는 다음 카드가 살짝 보이게 48px 좁고, 팀이 하나뿐이면 목록 카드와 같은 전체 폭이다', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/app/globals.css'), 'utf8');
    const chip = css.match(/\n\.tm-my-team-chip\s*\{([^}]*)\}/)?.[1] ?? '';
    const only = css.match(/\n\.tm-my-team-chip:only-child\s*\{([^}]*)\}/)?.[1] ?? '';

    expect(chip).toMatch(/flex:\s*0\s+0\s+calc\(100%\s*-\s*48px\)/);
    expect(only).toMatch(/flex-basis:\s*100%/);
  });

  it('태블릿·데스크톱에서는 목록 그리드 한 열과 같은 폭·간격이다', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/app/desktop/teams.css'), 'utf8');

    // 2열(768~1439, 간격 16px) / 3열(≥1440, 간격 20px) — .tm-team-card-stack 과 같은 값이다.
    expect(css).toMatch(/\.tm-my-team-chip:only-child\s*\{\s*flex:\s*0\s+0\s+calc\(\(100%\s*-\s*16px\)\s*\/\s*2\)/);
    expect(css).toMatch(/\.tm-my-team-chip:only-child\s*\{\s*flex:\s*0\s+0\s+calc\(\(100%\s*-\s*40px\)\s*\/\s*3\)/);
    expect(css).toMatch(/\.tm-my-team-row\s*\{\s*gap:\s*20px/);
  });

  it('로그인하지 않았으면 내 팀을 묻지도 보이지도 않는다', () => {
    hookMocks.useV1AuthMe.mockReturnValue({ data: undefined, isPending: false });
    hookMocks.useV1MyTeams.mockReturnValue({ data: undefined });
    render(<TeamListPageClient />);
    expect(screen.queryByLabelText('내 팀')).toBeNull();
    expect(hookMocks.useV1MyTeams).toHaveBeenLastCalledWith(undefined, { enabled: false });
  });

  it.each(['q=마포', 'sort=latest', 'sportId=s1&genderRule=남'])('검색·필터(%s) 중에는 내 팀 줄을 걷는다', (search) => {
    searchParamsMock.value = new URLSearchParams(search);
    render(<TeamListPageClient />);
    expect(screen.queryByLabelText('내 팀')).toBeNull();
  });

  it('속한 팀이 없으면 줄 자체를 그리지 않는다', () => {
    hookMocks.useV1MyTeams.mockReturnValue({ data: [] });
    render(<TeamListPageClient />);
    expect(screen.queryByLabelText('내 팀')).toBeNull();
  });
});

/**
 * 「내 팀」 줄은 로그인 확인과 `/me/teams` 답이 온 뒤에야 그려진다. 자리 없이 끼어들면 아래 목록 전체가 밀리므로(alpha /teams CLS 0.15),
 * 지난 방문에 줄이 있었다고 기억하는 사람에게는 같은 칸의 스켈레톤을 먼저 그린다(보일지는 `<html>` 속성의 CSS 가 정한다).
 */
describe('TeamListPageClient — 내 팀 줄 자리', () => {
  const attribute = () => document.documentElement.getAttribute('data-teams-my-teams');
  const memory = () => window.localStorage.getItem('teameet.teams.my-teams');
  const listOf = (container: HTMLElement) => container.querySelector('.tm-team-list')!;
  const reserve = (container: HTMLElement) => container.querySelector('.tm-my-team-reserve');
  const realSection = (container: HTMLElement) => container.querySelector('section.tm-my-team-section');
  const answered = (items: unknown[]) => ({ data: items, isPending: false, isSuccess: true });

  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    document.documentElement.removeAttribute('data-teams-my-teams');
    searchParamsMock.value = new URLSearchParams('');
    hookMocks.useV1TeamPages.mockReturnValue({
      data: { pages: [{ items: [], nextCursor: null, pageInfo: { nextCursor: null, hasNext: false, totalCount: 0 } }] },
      isPending: false, isError: false, hasNextPage: false, isFetchingNextPage: false, fetchNextPage: vi.fn(),
    });
    hookMocks.useV1MasterSports.mockReturnValue({ data: [] });
    hookMocks.useV1MasterRegions.mockReturnValue({ data: [], isPending: false });
    hookMocks.useV1AuthMe.mockReturnValue({ data: { user: { id: 'u1' } }, isPending: false });
    hookMocks.useV1Profile.mockReturnValue({ data: { regions: [] }, isPending: false, isError: false });
    hookMocks.useV1MyTeams.mockReturnValue({ data: undefined, isPending: true });
  });

  it('로그인 확인을 기다리는 동안과 내 팀 답을 기다리는 동안, 목록 맨 위(종목 칩 앞)에 자리를 둔다', () => {
    hookMocks.useV1AuthMe.mockReturnValue({ data: undefined, isPending: true });
    const checking = render(<TeamListPageClient />);
    expect(reserve(checking.container)).toHaveAttribute('aria-hidden', 'true');
    expect(listOf(checking.container).firstElementChild).toBe(reserve(checking.container));
    checking.unmount();

    hookMocks.useV1AuthMe.mockReturnValue({ data: { user: { id: 'u1' } }, isPending: false });
    const waiting = render(<TeamListPageClient />);
    expect(listOf(waiting.container).firstElementChild).toBe(reserve(waiting.container));
    expect(screen.queryByLabelText('내 팀')).toBeNull();
  });

  it('답이 오면 같은 자리의 실제 줄로 바뀐다 — 자리는 실제 줄과 같은 칸 구조(클래스)다', () => {
    const queryClient = new QueryClient();
    const tree = () => <QueryClientProvider client={queryClient}><TeamListPageClient /></QueryClientProvider>;
    const { container, rerender } = rtlRender(tree());
    const slot = reserve(container)!;
    // 칸을 정하는 건 클래스뿐이라, 자리에만 있는 클래스(색·제목 막대)를 빼고 비교한다.
    const SKELETON_ONLY = ['tm-skeleton', 'tm-my-team-reserve', 'tm-my-team-chip-skeleton', 'tm-my-team-title-skeleton', 'tm-pressable'];
    const box = (element: Element | undefined) => [...(element?.classList ?? [])].filter((name) => !SKELETON_ONLY.includes(name)).sort();
    const shape = (root: Element) => ({
      section: box(root),
      title: box(root.children[0]),
      row: box(root.children[1]),
      chip: box(root.children[1]?.children[0]),
    });
    const reserved = shape(slot);

    hookMocks.useV1MyTeams.mockReturnValue(answered([myTeam]));
    rerender(tree());

    expect(reserve(container)).toBeNull();
    const section = realSection(container)!;
    expect(listOf(container).firstElementChild).toBe(section);
    expect(shape(section)).toEqual(reserved);
    expect(reserved.chip).toContain('tm-my-team-chip');
  });

  it('속한 팀이 없다는 답이 오면 자리를 걷는다', () => {
    hookMocks.useV1MyTeams.mockReturnValue(answered([]));
    const { container } = render(<TeamListPageClient />);

    expect(reserve(container)).toBeNull();
    expect(realSection(container)).toBeNull();
  });

  it('로그인하지 않은 것이 확인되면 자리를 걷고, 검색·필터 중에는 처음부터 잡지 않는다', () => {
    hookMocks.useV1AuthMe.mockReturnValue({ data: { user: null }, isPending: false });
    const guest = render(<TeamListPageClient />);
    expect(reserve(guest.container)).toBeNull();
    guest.unmount();

    hookMocks.useV1AuthMe.mockReturnValue({ data: undefined, isPending: true });
    searchParamsMock.value = new URLSearchParams('q=마포');
    const searching = render(<TeamListPageClient />);
    expect(reserve(searching.container)).toBeNull();
  });

  describe('줄이 있었는지 기억', () => {
    it('속한 팀이 있다는 답이 오면 있음으로, 없다는 답이 오면 없음으로 남긴다', () => {
      hookMocks.useV1MyTeams.mockReturnValue(answered([myTeam]));
      const withTeams = render(<TeamListPageClient />);
      expect(memory()).toBe('1');
      expect(attribute()).toBe('1');
      withTeams.unmount();

      hookMocks.useV1MyTeams.mockReturnValue(answered([]));
      render(<TeamListPageClient />);
      expect(memory()).toBeNull();
      expect(attribute()).toBe('0');
    });

    it('답이 없는 동안과 로그인하지 않은 사람의 응답으로는 남기지 않는다', () => {
      render(<TeamListPageClient />);
      expect(memory()).toBeNull();
      expect(attribute()).toBeNull();

      hookMocks.useV1AuthMe.mockReturnValue({ data: { user: null }, isPending: false });
      hookMocks.useV1MyTeams.mockReturnValue(answered([myTeam]));
      render(<TeamListPageClient />);
      expect(memory()).toBeNull();
    });

    it('검색·필터로 줄을 걷은 화면에서도 답은 같으므로 기억을 갱신한다', () => {
      searchParamsMock.value = new URLSearchParams('q=마포');
      hookMocks.useV1MyTeams.mockReturnValue(answered([myTeam]));
      render(<TeamListPageClient />);
      expect(memory()).toBe('1');
    });
  });

  /**
   * 자리가 실제 줄과 같은 칸이려면 자리에 얹는 스타일이 칸 크기(높이·여백·폭)를 건드리지 않아야 한다 —
   * 자리에만 붙는 규칙은 색(`border-color`)과 제목 막대뿐이다.
   */
  describe('자리 스타일', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/app/globals.css'), 'utf8').replace(/\r\n/g, '\n');
    const properties = (selector: string) => {
      const start = css.indexOf(`\n${selector} {`);
      if (start < 0) return null;
      const open = css.indexOf('{', start);
      const body = css.slice(open + 1, css.indexOf('}', open)).replace(/\/\*[\s\S]*?\*\//g, '');
      return Object.fromEntries(body.split(';').map((line) => line.split(/:(.+)/).map((part) => part?.trim())).filter(([name]) => name).map(([name, value]) => [name, value]));
    };

    it('칩 자리는 색만 바꾼다 — 높이·여백·폭은 실제 칩(.tm-my-team-chip)의 규칙을 그대로 따른다', () => {
      expect(properties('.tm-my-team-chip-skeleton')).toEqual({ 'border-color': 'transparent' });
      expect(properties('.tm-my-team-chip')).toMatchObject({ 'min-height': 'var(--tm-team-card-height)', 'box-sizing': 'border-box' });
    });

    it('제목 막대는 글자 한 줄 안에 들어가 제목 줄 높이를 키우지 않는다', () => {
      expect(properties('.tm-my-team-title-skeleton')).toMatchObject({ display: 'inline-block', height: '0.8em' });
    });

    it('지난 방문에 줄이 있었다고 기억할 때만 자리를 보인다 — 기억이 없거나 속성이 없으면 숨긴다', () => {
      expect(properties('html:not([data-teams-my-teams="1"]) .tm-my-team-reserve')).toEqual({ display: 'none' });
    });
  });
});
