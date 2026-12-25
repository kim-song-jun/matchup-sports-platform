/**
 * 폰(390)에서 대진 만들기를 처음부터 끝까지 따라간다: 빈 상태 「직접 조 만들기」 → 목록 보기 →
 * 「결승」 조 만들기 → 팀 담기 → 「n팀 배정」 → 「대진 자동 생성」.
 * 서버 대신 상태를 가진 훅 목으로 같은 데이터를 돌려주고, 화면(빈 상태·도구 줄·목록·조 카드)은 모두 진짜를 쓴다.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { installViewport } from '@/test/viewport';
import { makeFixture, makeGroup } from '@/test/bracket-canvas-fixtures';
import type { V1AdminBracketGroup } from '@/types/api';
import AdminTournamentBracketPage from './page';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

function renderPage() {
  const client = new QueryClient();
  return render(<AdminTournamentBracketPage />, {
    wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
}

const world = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const w = {
    groups: [] as unknown[],
    fixtures: [] as unknown[],
    registrations: [
      { id: 'r1', teamId: 'team-r1', teamName: '강남FC', status: 'confirmed' },
      { id: 'r2', teamId: 'team-r2', teamName: '서초유나이티드', status: 'confirmed' },
    ],
    query: new URLSearchParams(),
    version: 0,
    showToast: vi.fn(),
    createFixture: vi.fn(),
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    notify: () => { w.version += 1; listeners.forEach(listener => listener()); },
  };
  return w;
});

vi.mock('next/navigation', async () => {
  const { useSyncExternalStore } = await import('react');
  return {
    usePathname: () => '/admin/tournaments/t-1/bracket',
    useRouter: () => ({
      replace: (href: string) => { world.query = new URLSearchParams(href.split('?')[1] ?? ''); world.notify(); },
    }),
    useSearchParams: () => { useSyncExternalStore(world.subscribe, () => world.version, () => world.version); return world.query; },
  };
});
vi.mock('@/components/providers/navigation-scope', () => ({
  ScopedLink: ({ href, replace, scroll: _scroll, children, ...rest }: { href: string; replace?: boolean; scroll?: boolean; children: ReactNode; className?: string }) => (
    <a href={href} {...rest} onClick={event => { event.preventDefault(); if (replace) { world.query = new URLSearchParams(href.split('?')[1] ?? ''); world.notify(); } }}>{children}</a>
  ),
}));
vi.mock('../tournament-admin-context', () => ({
  useTournamentAdmin: () => ({ tournamentId: 't-1', role: 'PLATFORM_OPS', canWrite: true, showToast: world.showToast, basePath: undefined }),
  useOptionalTournamentAdmin: () => null,
}));

// 단계 구성(동률)은 page.test.tsx 가 본다 — 여기서는 단계형이 아니다.
vi.mock('@/hooks/use-stage-plan', () => ({ useStagePlanView: () => ({ data: undefined }) }));
vi.mock('@/hooks/use-v1-api', async () => {
  const { useSyncExternalStore } = await import('react');
  const useWorld = () => useSyncExternalStore(world.subscribe, () => world.version, () => world.version);
  const noop = () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false });
  return {
    useV1TournamentFields: () => ({ data: { items: [] }, isPending: false, isError: false }),
    useV1PlaceSearch: () => ({ data: undefined, isFetching: false, isError: false, error: null }),
    useV1PublicKakaoMapsKey: () => ({ data: { kakaoMapsJsKey: null }, isLoading: false }),
  };
});
vi.mock('@/hooks/admin/use-v1-admin-tournaments', async () => {
  const { useSyncExternalStore } = await import('react');
  const useWorld = () => useSyncExternalStore(world.subscribe, () => world.version, () => world.version);
  const noop = () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false });
  return {
    useV1AdminTournament: () => ({ data: { format: 'knockout', teamCount: 2, bracketPublishedAt: null, bracketPublishScheduledAt: null } }),
    useSwitchV1AdminTournamentFormat: () => noop(),
    useV1AdminTournamentRegistrations: () => ({ data: { items: world.registrations, truncated: false }, isError: false, error: null, refetch: vi.fn() }),
    useV1AdminBracket: () => {
      useWorld();
      const data = { groups: world.groups, fixtures: world.fixtures, standings: [], slots: [] };
      return { data, isPending: false, isError: false, error: null, refetch: vi.fn(() => Promise.resolve({ data })) };
    },
    useV1CreateGroup: () => ({
      isPending: false,
      mutate: (body: { name: string; phase: V1AdminBracketGroup['phase'] }, options: { onSuccess: (group: V1AdminBracketGroup) => void }) => {
        const group = makeGroup({ id: `g-${world.groups.length + 1}`, name: body.name, phase: body.phase });
        world.groups = [...world.groups, group];
        world.notify();
        options.onSuccess(group);
      },
    }),
    useV1AssignGroupTeam: () => ({
      isPending: false,
      mutate: (body: { groupId: string; registrationId: string }, options: { onSuccess: () => void }) => {
        const registration = world.registrations.find(item => item.id === body.registrationId)!;
        world.groups = (world.groups as V1AdminBracketGroup[]).map(group => group.id !== body.groupId ? group : {
          ...group,
          groupTeams: [...group.groupTeams, { id: `gt-${body.registrationId}`, groupId: body.groupId, registrationId: body.registrationId, teamName: registration.teamName, sortOrder: group.groupTeams.length }],
        });
        world.notify();
        options.onSuccess();
      },
    }),
    useV1CreateFixture: () => ({
      isPending: false,
      mutate: (body: { groupId: string; round: string; fixtureNumber: number; homeRegistrationId?: string; awayRegistrationId?: string }, options: { onSuccess: () => void }) => {
        world.createFixture(body);
        world.fixtures = [...world.fixtures, makeFixture({ id: `fx-${body.fixtureNumber}`, groupId: body.groupId, fixtureNumber: body.fixtureNumber, round: body.round, homeRegistrationId: body.homeRegistrationId ?? null, awayRegistrationId: body.awayRegistrationId ?? null })];
        world.notify();
        options.onSuccess();
      },
    }),
    useV1PublishTournamentBracket: noop,
    useV1UnpublishTournamentBracket: noop,
    useV1CreateBracketBye: noop,
    useV1RecalculateStandings: noop,
    useV1UpdateFixture: noop,
    useV1DeleteFixture: noop,
    useV1UpdateGroup: noop,
    useV1DeleteGroup: noop,
    useV1RemoveGroupTeam: noop,
  };
});
vi.mock('@/hooks/use-v1-bracket-canvas', () => ({
  useV1AssignTournamentSlot: () => ({ mutateAsync: vi.fn(), mutate: vi.fn(), isPending: false }),
  useV1SwapTournamentFixtureSides: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock('@/hooks/use-tournament-period-settings', () => ({
  useTournamentMatchPeriods: () => ({ data: undefined, isPending: true, isError: false }),
  useTournamentPeriodSettings: () => ({ data: undefined, isPending: true, isError: false }),
  useUpdateTournamentPeriodSettings: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
// 이 흐름과 상관없는 화면: 폰 그림·데스크톱 작업 영역·배정 패널·6강/조 자리 도구.
vi.mock('@/components/admin/bracket-canvas/bracket-canvas-mobile-screen', () => ({ BracketCanvasMobileScreen: () => null }));
vi.mock('@/components/admin/bracket-canvas/bracket-canvas-workspace', () => ({ BracketCanvasWorkspace: () => null }));
vi.mock('@/components/admin/bracket-canvas/bracket-list-slot-tools', () => ({ BracketListSlotTools: () => null }));
vi.mock('@/components/admin/bracket-canvas/fixture-assignment-workspace', () => ({
  FixtureAssignmentWorkspace: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock('@/components/admin/bracket-canvas/use-bracket-tools', async () => {
  const { useSyncExternalStore } = await import('react');
  return {
    useBracketTools: () => {
      useSyncExternalStore(world.subscribe, () => world.version, () => world.version);
      return {
        loading: false, isEmpty: world.groups.length === 0 && world.fixtures.length === 0, hasGroups: world.groups.length > 0, summary: '', unscheduledCount: 0,
        menus: { teamFill: [], match: [], timeVenue: [] }, create: { key: 'template', label: '템플릿으로 대진 만들기' }, openCreate: vi.fn(), openStagePool: vi.fn(), resetError: null, dialogs: null,
      };
    },
  };
});

let restoreViewport: (() => void) | null = null;
beforeEach(() => {
  restoreViewport = installViewport(390);
  // jsdom 에는 scrollIntoView 가 없다(방금 만든 조 카드로 스크롤하는 곳에서 쓴다).
  Element.prototype.scrollIntoView = vi.fn();
  world.groups = [];
  world.fixtures = [];
  world.query = new URLSearchParams();
  world.showToast.mockClear();
  world.createFixture.mockClear();
});
afterEach(() => {
  cleanup();
  restoreViewport?.();
  restoreViewport = null;
});

describe('폰에서 직접 조를 만들어 대진까지 — 2팀 결승', () => {
  it('빈 상태 「직접 조 만들기」로 목록에 들어가 「결승」 조를 만들고 두 팀을 배정해 대진을 자동 생성한다', async () => {
    renderPage();

    expect(screen.getByText('아직 대진이 없어요')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: '직접 조 만들기' }));
    expect(await screen.findByText('아직 만든 조가 없어요')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: '목록' })).toHaveAttribute('aria-selected', 'true');

    fireEvent.click(within(screen.getByRole('group', { name: '조 유형 템플릿' })).getByRole('button', { name: '결승' }));
    expect(world.showToast).toHaveBeenCalledWith('조를 만들었어요.', 'success');
    expect(await screen.findByText('배정 대기 · 대진 미생성')).toBeInTheDocument();

    for (const team of ['강남FC', '서초유나이티드']) {
      fireEvent.focus(screen.getByPlaceholderText('팀 검색'));
      fireEvent.click(await screen.findByRole('option', { name: new RegExp(team) }));
    }
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '2팀 배정' })); });
    expect(await screen.findByText('2팀 배정됨 · 대진 미생성')).toBeInTheDocument();

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '대진 자동 생성' })); });
    await waitFor(() => expect(world.showToast).toHaveBeenCalledWith('결승 경기 일정 1개를 자동으로 만들었어요.', 'success'));
    expect(world.createFixture).toHaveBeenCalledTimes(1);
    expect(world.createFixture).toHaveBeenCalledWith({ groupId: 'g-1', round: '결승', fixtureNumber: 1, homeRegistrationId: 'r1', awayRegistrationId: 'r2' });
    expect(screen.getByText('2팀 배정됨 · 대진 1경기')).toBeInTheDocument();
  });

  it('목록 보기에서 「그림」 탭으로 돌아오면 주소의 view 가 지워지고 빈 대진이면 다시 빈 상태가 나온다', async () => {
    renderPage();
    fireEvent.click(screen.getByRole('link', { name: '직접 조 만들기' }));
    expect(await screen.findByText('아직 만든 조가 없어요')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: '그림' }));
    expect(await screen.findByText('아직 대진이 없어요')).toBeInTheDocument();
    expect(world.query.get('view')).toBeNull();
  });
});
