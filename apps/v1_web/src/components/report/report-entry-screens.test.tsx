/**
 * 매치·팀 매치·팀 상세 화면이 ⋯ 신고 진입을 그리는 조건. 보일지는 각 화면 모델의 `reportable` 이 정하고
 * (내 콘텐츠·뷰어를 아직 모르는 상태에서는 false), 메뉴는 그 화면의 대상으로 신고 양식 주소를 만든다.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render as rtlRender, screen, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MatchDetailPageView } from '@/components/matches/matches-page';
import { getMatchDetailViewModel } from '@/components/matches/matches.view-model';
import { TeamDetailPageView } from '@/components/teams/teams-page';
import { getTeamDetailViewModel } from '@/components/teams/teams.view-model';
import { TeamMatchDetailPageView } from '@/components/team-matches/team-matches-page';
import { getTeamMatchDetailViewModel } from '@/components/team-matches/team-matches.view-model';
import { installMatchMedia } from '@/test/match-media';

vi.mock('next/navigation', () => ({
  usePathname: () => '/detail',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/components/v1-ui/shell-override', () => ({ useShellOverride: () => undefined }));
vi.mock('@/hooks/use-v1-app-shell', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-v1-app-shell')>()),
  useV1AuthMe: () => ({ data: { user: { id: 'me' } } }),
}));

function render(ui: ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return rtlRender(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

const menuButtons = () => screen.queryAllByRole('button', { name: '더보기' });

function openedReportHref(button: HTMLElement, label: string) {
  fireEvent.click(button);
  return within(screen.getByRole('menu', { name: '더보기' })).getByRole('menuitem', { name: label }).getAttribute('href');
}

let media: ReturnType<typeof installMatchMedia>;
beforeEach(() => {
  media = installMatchMedia(390);
});
afterEach(() => media.restore());

describe('매치 상세 신고 진입', () => {
  it('신고할 수 있는 매치에는 히어로 줄에 ⋯ 가 있고 이 매치로 신고 양식을 연다', () => {
    const model = getMatchDetailViewModel();
    render(<MatchDetailPageView model={{ ...model, reportable: true }} />);

    expect(menuButtons()).toHaveLength(1);
    expect(openedReportHref(menuButtons()[0], '이 매치 신고하기')).toBe(
      `/my/inquiries/new?category=report&relatedType=match&relatedId=${model.match.id}`,
    );
  });

  it.each([
    ['내가 연 매치·뷰어를 모르는 상태', false],
    ['모델이 값을 안 준 경우', undefined],
  ])('%s 에서는 그리지 않는다', (_label, reportable) => {
    render(<MatchDetailPageView model={{ ...getMatchDetailViewModel(), reportable }} />);

    expect(menuButtons()).toHaveLength(0);
  });
});

describe('팀 매치 상세 신고 진입', () => {
  it('모바일·데스크톱 두 히어로 줄 모두에 ⋯ 가 있고 이 팀 매치로 신고 양식을 연다', () => {
    const model = getTeamMatchDetailViewModel('default');
    render(<TeamMatchDetailPageView model={{ ...model, reportable: true }} />);

    expect(menuButtons()).toHaveLength(2);
    expect(openedReportHref(menuButtons()[0], '이 팀매치 신고하기')).toBe(
      `/my/inquiries/new?category=report&relatedType=team_match&relatedId=${model.match.id}`,
    );
  });

  it('호스트 팀 운영진이거나 뷰어를 모르면(reportable 아님) 신고 ⋯ 를 그리지 않는다', () => {
    render(<TeamMatchDetailPageView model={{ ...getTeamMatchDetailViewModel('default'), reportable: false }} />);

    expect(menuButtons()).toHaveLength(0);
  });
});

describe('팀 상세 신고 진입', () => {
  it('팀원이 아닌 사람에게는 공유 옆에 ⋯ 가 있고 이 팀으로 신고 양식을 연다(모바일·데스크톱 두 벌)', () => {
    const model = getTeamDetailViewModel('default');
    render(<TeamDetailPageView model={{ ...model, reportable: true }} />);

    expect(menuButtons()).toHaveLength(2);
    expect(openedReportHref(menuButtons()[0], '이 팀 신고하기')).toBe(
      `/my/inquiries/new?category=report&relatedType=team&relatedId=${model.team.id}`,
    );
  });

  it('운영진은 팀 관리 메뉴만 있고 신고 ⋯ 는 없다', () => {
    const model = getTeamDetailViewModel('mine');
    render(
      <TeamDetailPageView
        model={{ ...model, reportable: false, manageMenu: {
            teamId: 't',
            memberCount: 12,
            memberGoalCount: null,
            membersHref: '/teams/t/members',
            editHref: '/teams/t/edit',
            inviteHref: '/teams/t/invite',
            competitionEntriesHref: '/teams/t/competition-entries',
            matchManagementHref: '/teams/t/match-management',
            contactInboxHref: '/chat?category=team_contact',
            contactSettingsHref: '/teams/t/contact/settings',
            pendingApplications: 0,
            pendingContacts: 0,
          } }}
      />,
    );

    expect(menuButtons()).toHaveLength(0);
    expect(screen.getAllByRole('button', { name: '팀 관리 메뉴' }).length).toBeGreaterThan(0);
  });
});
