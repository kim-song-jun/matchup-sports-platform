import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppShellFrame } from '@/components/v1-ui/app-shell-frame';
import { __resetNavigationHistoryForTests } from '@/lib/navigation-history';
import { resolveRouteChrome } from '@/lib/route-chrome';
import { enterFrom, openColdTab } from '@/test/back-origin';

const nav = vi.hoisted(() => ({ pathname: '/' }));

vi.mock('@/hooks/use-v1-api', () => ({}));
vi.mock('@/hooks/use-v1-app-shell', () => ({
  useV1NotificationUnreadSummary: vi.fn(() => ({ data: { unreadCount: 0 } })),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => nav.pathname,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

afterEach(() => __resetNavigationHistoryForTests());

const APP = resolve(process.cwd(), 'src/app');
const ROOT_BOUNDARY = join(APP, 'not-found.tsx');
// 루트 not-found 를 그대로 쓰는 화면과 그 이유.
const ROOT_BOUNDARY_ROUTES: Record<string, string> = {
  // 개발 전용 임시 화면이라 운영(production)에서는 루트 404 로 차단한다.
  'admin/rental-test': 'dev-only route blocked in production',
  // 레이아웃(TournamentOpsDemo)이 "체험 종료" 링크를 따로 가진다.
  'tournament-ops-demo/[section]': 'own navigation',
  // dynamicParams=false 라 목록 밖 slug 는 라우트 매칭 단계에서 루트 404 가 되고, 이 화면의 notFound() 에는 닿지 않는다.
  'help/guides/[slug]': 'unreachable notFound()',
};
const ROOT_BOUNDARY_ROUTE_NAMES = Object.keys(ROOT_BOUNDARY_ROUTES).sort();
// 앱 머리줄·탭 없이 화면 전체를 쓰는 화면 — 404 도 그 화면 안의 안내 한 줄이고, 돌아가기를 두지 않는다.
const BARE_SCREEN_ROUTES: Record<string, string> = {
  // TV 전광판: 입구의 고르기 창이 새 창으로 열어 돌아갈 화면이 없다.
  'tournaments/[id]/scoreboard': 'TV full screen opened in a new window',
};
const MISSING_ID = 'gone';

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

function callsNotFound(file: string): boolean {
  const code = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  return /\bnotFound\(\)/.test(code);
}

// Next 는 notFound() 를 부른 화면에서 위로 올라가며 처음 만나는 not-found.tsx 를 그린다.
function nearestBoundary(dir: string): string {
  for (let current = dir; current.startsWith(APP); current = dirname(current)) {
    const candidate = join(current, 'not-found.tsx');
    if (existsSync(candidate)) return candidate;
  }
  return ROOT_BOUNDARY;
}

const NOT_FOUND_ROUTES = [...new Set(sourceFiles(APP).filter(callsNotFound).map((file) => relative(APP, dirname(file))))].sort();

describe('notFound() 를 부르는 모든 화면의 404', () => {
  it('루트 not-found 로 떨어지는 화면은 위 목록뿐이다', () => {
    const fallsToRoot = NOT_FOUND_ROUTES.filter((route) => nearestBoundary(join(APP, route)) === ROOT_BOUNDARY);

    expect(fallsToRoot).toEqual(ROOT_BOUNDARY_ROUTE_NAMES);
  });

  it.each(Object.keys(BARE_SCREEN_ROUTES))('%s — 머리줄이 없는 화면이고 자기 404 를 가진다', (route) => {
    expect(NOT_FOUND_ROUTES).toContain(route);
    expect(resolveRouteChrome(`/${route.replace(/\[[^\]]+\]/g, MISSING_ID)}`)).toBeNull();
    expect(nearestBoundary(join(APP, route))).toBe(join(APP, route, 'not-found.tsx'));
  });

  const withBoundary = NOT_FOUND_ROUTES.filter(
    (route) => !ROOT_BOUNDARY_ROUTE_NAMES.includes(route) && !(route in BARE_SCREEN_ROUTES),
  );

  it.each(withBoundary)('%s — 돌아가기가 모바일 머리줄과 데스크톱 헤더 둘 다에 있다', async (route) => {
    const pathname = `/${route.replace(/\[[^\]]+\]/g, MISSING_ID)}`;
    nav.pathname = pathname;
    openColdTab(pathname);
    const { default: NotFound } = await import(/* @vite-ignore */ nearestBoundary(join(APP, route)));

    render(<AppShellFrame><NotFound /></AppShellFrame>);

    const mobile = within(screen.getByRole('banner')).getByRole('link', { name: '뒤로가기' });
    const desktop = document.querySelector<HTMLAnchorElement>('.tm-desktop-page-head a[aria-label="뒤로가기"]');
    expect(desktop).not.toBeNull();
    // 들어온 화면이 없을 때의 목적지는 없는 id 를 지나가는 상위 주소가 아니라 그 id 와 무관한 목록이다.
    expect(mobile.getAttribute('href')).not.toContain(MISSING_ID);
    expect(desktop!.getAttribute('href')).toBe(mobile.getAttribute('href'));
  });

  it.each(withBoundary)('%s — 들어온 화면이 있으면 그 화면으로 간다', async (route) => {
    const pathname = `/${route.replace(/\[[^\]]+\]/g, MISSING_ID)}`;
    nav.pathname = pathname;
    enterFrom('/notifications', pathname);
    const { default: NotFound } = await import(/* @vite-ignore */ nearestBoundary(join(APP, route)));

    render(<AppShellFrame><NotFound /></AppShellFrame>);

    expect(within(screen.getByRole('banner')).getByRole('link', { name: '뒤로가기' })).toHaveAttribute('href', '/notifications');
  });
});
