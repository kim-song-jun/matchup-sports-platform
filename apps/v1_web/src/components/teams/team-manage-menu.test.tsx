/**
 * 팀장·매니저의 ⋯ 팀 관리 시트(2026-12-21) — 줄·배지·모집 설정 시트로 이어지는 흐름을 본다.
 * 흩어져 있던 운영 기능의 입구를 한 시트에 모은 것이라, 입구가 빠지지 않았는지가 핵심이다.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTeamRecruitmentMswHandlers, TEAM_RECRUITMENT_MSW, teamRecruitmentFixture } from '@/test/msw/team-recruitment-handlers';
import { manageBadgeText, TeamManageMenu } from './team-manage-menu';
import type { TeamManageMenuModel } from './teams.types';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }) }));

const { teamId, now } = TEAM_RECRUITMENT_MSW;
let server: ReturnType<typeof setupServer>;

function menu(overrides: Partial<TeamManageMenuModel> = {}): TeamManageMenuModel {
  return {
    teamId,
    memberCount: 12,
    memberGoalCount: 20,
    membersHref: `/teams/${teamId}/members`,
    editHref: `/teams/${teamId}/edit`,
    inviteHref: `/teams/${teamId}/invite`,
    competitionEntriesHref: `/teams/${teamId}/competition-entries`,
    matchManagementHref: `/teams/${teamId}/match-management`,
    contactInboxHref: '/chat?category=team_contact',
    contactSettingsHref: `/teams/${teamId}/contact/settings`,
    pendingApplications: 0,
    pendingContacts: 0,
    ...overrides,
  };
}

function renderMenu(model: TeamManageMenuModel) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <TeamManageMenu menu={model} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1');
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(now));
  const mock = createTeamRecruitmentMswHandlers(teamRecruitmentFixture({ status: 'closed' }));
  server = setupServer(...mock.handlers, http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })));
  server.listen({ onUnhandledRequest: 'error' });
});
afterEach(() => {
  server.close();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe('팀 관리 메뉴 — 배지 숫자', () => {
  it('99 를 넘으면 99+ 로 줄인다', () => {
    expect(manageBadgeText(7)).toBe('7');
    expect(manageBadgeText(99)).toBe('99');
    expect(manageBadgeText(100)).toBe('99+');
  });
});

describe('팀 관리 메뉴 — ⋯ 버튼과 시트', () => {
  it('처리할 일이 없으면 배지 없이 "팀 관리 메뉴"라는 이름이다', () => {
    renderMenu(menu());
    const trigger = screen.getByRole('button', { name: '팀 관리 메뉴' });
    expect(trigger).toHaveAttribute('aria-haspopup', 'dialog');
    expect(trigger.querySelector('.tm-team-manage-badge')).toBeNull();
  });

  it('가입 신청과 받은 컨택을 더한 건수를 배지와 이름으로 알린다', () => {
    renderMenu(menu({ pendingApplications: 3, pendingContacts: 2 }));
    const trigger = screen.getByRole('button', { name: '팀 관리 메뉴, 처리할 일 5건' });
    expect(trigger.querySelector('.tm-team-manage-badge')).toHaveTextContent('5');
  });

  it('누르면 사람·팀·경기·컨택 묶음의 일곱 줄이 열리고, 줄을 누르면 시트가 닫힌다', async () => {
    vi.useRealTimers();
    const user = userEvent.setup();
    renderMenu(menu({ pendingApplications: 4, pendingContacts: 1 }));
    await user.click(screen.getByRole('button', { name: /^팀 관리 메뉴/ }));

    const sheet = screen.getByRole('dialog', { name: '팀 관리' });
    expect(Array.from(sheet.querySelectorAll('.tm-team-manage-group')).map((node) => node.textContent)).toEqual(['사람', '팀', '경기', '컨택']);
    const members = within(sheet).getByRole('link', { name: /^멤버 관리/ });
    expect(members).toHaveAttribute('href', `/teams/${teamId}/members`);
    expect(members).toHaveTextContent('멤버 12명');
    expect(within(members).getByLabelText('기다리는 가입 신청 4건')).toBeInTheDocument();
    expect(within(sheet).getByRole('link', { name: /^팀 정보 수정/ })).toHaveAttribute('href', `/teams/${teamId}/edit`);
    // 경기 묶음은 한 줄 — 신청 현황·참가 명단·경기별 출전이 모두 이 줄 안(대회 화면 탭)에서 열린다.
    expect(within(sheet).getByRole('link', { name: /^대회·리그 관리/ })).toHaveAttribute('href', `/teams/${teamId}/competition-entries`);
    expect(within(sheet).getByRole('link', { name: /^매치 관리/ })).toHaveAttribute('href', `/teams/${teamId}/match-management`);
    expect(within(sheet).queryByRole('link', { name: /경기 명단 관리|참가 선수 관리/ })).toBeNull();
    expect(within(sheet).getByRole('link', { name: /^받은 컨택/ })).toHaveAttribute('href', '/chat?category=team_contact');
    expect(within(sheet).getByLabelText('답장을 기다리는 컨택 1건')).toBeInTheDocument();
    expect(within(sheet).getByRole('link', { name: /^컨택 설정/ })).toHaveAttribute('href', `/teams/${teamId}/contact/settings`);

    await user.click(within(sheet).getByRole('link', { name: /^멤버 관리/ }));
    expect(screen.queryByRole('dialog', { name: '팀 관리' })).toBeNull();
  });

  it('건수가 0 이면 줄에도 배지가 붙지 않는다', async () => {
    vi.useRealTimers();
    const user = userEvent.setup();
    renderMenu(menu());
    await user.click(screen.getByRole('button', { name: '팀 관리 메뉴' }));
    const sheet = screen.getByRole('dialog', { name: '팀 관리' });
    expect(sheet.querySelector('.tm-badge')).toBeNull();
  });

  it('팀원 모집 줄을 누르면 관리 시트는 닫히고 모집 설정 시트가 열린다', async () => {
    vi.useRealTimers();
    const user = userEvent.setup();
    renderMenu(menu());
    await user.click(screen.getByRole('button', { name: '팀 관리 메뉴' }));
    const sheet = screen.getByRole('dialog', { name: '팀 관리' });

    await user.click(within(sheet).getByRole('button', { name: /^팀원 모집/ }));

    expect(screen.queryByRole('dialog', { name: '팀 관리' })).toBeNull();
    await waitFor(() => expect(screen.getByRole('dialog', { name: '팀원 모집' })).toBeInTheDocument());
  });
});
