import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ReactElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render as rtlRender, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TEAM_LOGO_PRESETS } from '@/lib/team-logo-presets';
import { __resetNavigationHistoryForTests } from '@/lib/navigation-history';
import { __resetOverlayHistoryForTests } from '@/lib/overlay-history';
import { enterFrom, openColdTab } from '@/test/back-origin';
import { resolveNextImageSrc } from '@/test/next-image';
import { TeamMembersPageClient } from './teams-client';
import { teamHashtagLabel } from './team-detail-profile';
import { TeamDetailPageView, TeamFormPageView, TeamListPageView, TeamMembersPageView, TeamStatePageView } from './teams-page';
import { getTeamDetailViewModel, getTeamListViewModel, getTeamMembersViewModel } from './teams.view-model';
import type { TeamDetailViewModel, TeamFormViewModel, TeamListViewModel, TeamMembersViewModel, TeamStateViewModel } from './teams.types';

const teamApiMocks = vi.hoisted(() => ({
  useV1TeamDetail: vi.fn(),
  useV1TeamMembers: vi.fn(),
  useV1TeamJoinApplications: vi.fn(),
  useV1ChangeTeamMembershipRole: vi.fn(),
  useV1RemoveTeamMembership: vi.fn(),
  useV1ApproveTeamJoinApplication: vi.fn(),
  useV1RejectTeamJoinApplication: vi.fn(),
  useV1SendTeamInvitation: vi.fn(),
  useV1CancelTeamInvitation: vi.fn(),
  useV1TeamInvitations: vi.fn(),
  useV1LeaveTeam: vi.fn(),
  // 기본 반환값이 없으면 이 훅을 신경 쓰지 않는 기존 테스트들이 전부 undefined.data 로 깨진다.
  // 반환 타입을 명시하지 않으면 `{ data: undefined }` 로 좁혀져 mockReturnValue 가 막힌다.
  useV1PublicTeamReviewSummary: vi.fn((): { data: unknown } => ({ data: undefined })),
}));

vi.mock('@/hooks/use-v1-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-v1-api')>()),
  ...teamApiMocks,
}));

const navMocks = vi.hoisted(() => ({
  searchParams: vi.fn(() => new URLSearchParams()),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/teams/team-1/edit',
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
  }),
  useSearchParams: () => navMocks.searchParams(),
}));

function render(ui: ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });

  return rtlRender(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

function mockOwnerMembersPage(activeOwnerCount: number, { memberCount = activeOwnerCount, managerCount = 0 }: { memberCount?: number; managerCount?: number } = {}) {
  const leaveMutate = vi.fn();
  teamApiMocks.useV1TeamDetail.mockReturnValue({
    data: {
      name: '성수 풋살 크루',
      canViewMembers: true,
      profile: { memberGoalCount: null },
      viewer: { role: 'owner', membershipId: 'membership-owner' },
    },
    isError: false,
  });
  teamApiMocks.useV1TeamMembers.mockReturnValue({
    data: {
      items: [
        {
          membershipId: 'membership-owner',
          userId: 'user-owner',
          displayName: '김도윤',
          realName: null,
          phone: null,
          birthDate: null,
          profileImageUrl: null,
          role: 'owner',
          status: 'active',
          joinedAt: '2026-01-01T00:00:00.000Z',
          canChangeRole: false,
          canRemove: false,
        },
      ],
      summary: { ownerCount: activeOwnerCount, managerCount, memberCount },
      viewerRole: 'owner',
      pageInfo: { nextCursor: null, hasNext: false },
    },
    isError: false,
  });
  teamApiMocks.useV1TeamJoinApplications.mockReturnValue({ data: { items: [] } });
  teamApiMocks.useV1TeamInvitations.mockReturnValue({ data: { items: [], pastItems: [] }, isLoading: false });
  teamApiMocks.useV1ChangeTeamMembershipRole.mockReturnValue({ isPending: false, mutate: vi.fn() });
  teamApiMocks.useV1RemoveTeamMembership.mockReturnValue({ isPending: false, mutate: vi.fn() });
  teamApiMocks.useV1ApproveTeamJoinApplication.mockReturnValue({ isPending: false, mutate: vi.fn() });
  teamApiMocks.useV1RejectTeamJoinApplication.mockReturnValue({ isPending: false, mutate: vi.fn() });
  teamApiMocks.useV1SendTeamInvitation.mockReturnValue({ isPending: false, mutate: vi.fn() });
  teamApiMocks.useV1CancelTeamInvitation.mockReturnValue({ isPending: false, mutate: vi.fn() });
  teamApiMocks.useV1LeaveTeam.mockReturnValue({ isPending: false, mutate: leaveMutate });
  return leaveMutate;
}


/** 가입 신청은 확인 한 번을 거친다(2026-11-26) — 버튼을 누르고 확인창의 [신청하기]까지 누른다. */
function clickJoinAndConfirm(button: HTMLElement) {
  fireEvent.click(button);
  fireEvent.click(screen.getByRole('button', { name: '신청하기' }));
}

describe('TeamListPageView', () => {
  it('does not render sample team cards while the live team list is loading', () => {
    const base = getTeamListViewModel();
    const model: TeamListViewModel = {
      ...base,
      listLoading: true,
      teams: [],
      summary: {
        ...base.summary,
        total: 0,
        recruiting: 0,
        nearby: undefined,
      },
    };

    render(<TeamListPageView model={model} />);

    expect(screen.getByLabelText('팀 목록 불러오는 중')).toBeInTheDocument();
    expect(screen.queryByText('성수 러너스 FC')).not.toBeInTheDocument();
    expect(screen.queryByText(/내 주변\s+\d+/)).not.toBeInTheDocument();
  });

  it('요약 바와 태블릿 인라인 「팀 만들기」 없이, 태블릿도 모바일과 같은 하단 버튼 하나만 쓴다', () => {
    const base = getTeamListViewModel();
    const { container, rerender } = render(<TeamListPageView model={base} />);

    // 회색 요약 바(제목 + 팀 수)와 그 안의 태블릿 인라인 버튼은 없다. 화면 읽기용 제목만 남는다.
    const expectNoSummaryBar = () => {
      expect(container.querySelector('.tm-team-summary-bar')).toBeNull();
      expect(container.querySelector('.tm-team-tablet-create')).toBeNull();
      expect(container.querySelector('h2.sr-only')).not.toBeNull();
      expect(screen.queryByText(/팀 수 확인 중|팀 수 정보를 불러오지 못했어요|현재 \d+팀 표시/)).not.toBeInTheDocument();
    };
    expectNoSummaryBar();
    rerender(<TeamListPageView model={{ ...base, listLoading: true, teams: [] }} />);
    expectNoSummaryBar();
    rerender(<TeamListPageView model={{ ...base, listLoading: false, teams: [] }} />);
    expectNoSummaryBar();

    // 태블릿(768~1023)에서 하단 FAB 를 숨기던 규칙과 인라인 버튼 CSS 가 남아 있지 않다.
    const css = readFileSync(resolve(process.cwd(), 'src/app/globals.css'), 'utf8');
    expect(css).not.toMatch(/\.tm-team-tablet-create/);
    expect(css).not.toMatch(/\.tm-team-mobile-create\s*\{\s*display:\s*none\s*!important/);
    expect(css).not.toMatch(/\.tm-team-summary-(bar|meta)/);
  });

  function listOf(team: Partial<TeamListViewModel['teams'][number]>): TeamListViewModel {
    const base = getTeamListViewModel();
    return {
      ...base,
      summary: { ...base.summary, total: 1, recruiting: 1, nearby: undefined },
      teams: [
        {
          id: 'team-live-1',
          name: '라이브 팀',
          sport: '풋살',
          sports: ['풋살'],
          region: '서울 성동구',
          members: 7,
          capacity: 0,
          status: 'open',
          statusLabel: '가입 가능',
          tags: ['레벨 미설정'],
          level: '',
          recentMatchCount: 0,
          genderRule: '성별 무관',
          intro: '짧은 소개',
          next: '수 · 주 1회 · 자유 참여/정기 모임 · ㅇㅇ',
          ...team,
        },
      ],
    };
  }

  // G12(F19): 고르는 화면이라 한 줄씩만 — 활동 일정이 있으면 그 한 줄, 팀장 이름은 싣지 않는다.
  it('목록 카드는 활동 일정 한 줄만 싣고 팀장 줄은 없다', () => {
    render(<TeamListPageView model={listOf({})} />);

    expect(screen.getByText('라이브 팀')).toBeInTheDocument();
    expect(screen.queryByText('가입 가능')).not.toBeInTheDocument();
    // 수준이 정해지지 않은 팀은 '레벨 미설정' 같은 자리표시자를 쓰지 않고 수준 칸을 뺀다.
    expect(screen.queryByText('레벨 미설정')).not.toBeInTheDocument();
    expect(screen.getByText('수 · 주 1회 · 자유 참여/정기 모임 · ㅇㅇ')).toBeInTheDocument();
    expect(screen.queryByText('짧은 소개')).not.toBeInTheDocument();
    expect(screen.queryByText(/팀장|감독/)).not.toBeInTheDocument();
    expect(screen.queryByText('오늘 21:00 정기전')).not.toBeInTheDocument();
  });

  it('목록 카드는 목록 섹션과 1부터 센 순번, 만들기 버튼은 팀 만들기 시작을 클릭 라벨로 싣는다', () => {
    const model = listOf({});
    const { container } = render(<TeamListPageView model={{ ...model, teams: [model.teams[0], { ...model.teams[0], id: 'team-live-2', name: '둘째 팀' }] }} />);

    const cards = [...container.querySelectorAll('.tm-team-card')];
    expect(cards.map((card) => card.getAttribute('data-ga-position'))).toEqual(['1', '2']);
    cards.forEach((card) => {
      expect(card).toHaveAttribute('data-ga', 'list_card');
      expect(card).toHaveAttribute('data-ga-section', 'list');
    });
    const create = [...container.querySelectorAll('a[href="/teams/new"]')];
    expect(create.length).toBeGreaterThan(0);
    create.forEach((link) => expect(link).toHaveAttribute('data-ga', 'team_create_start'));
  });

  it('활동 일정이 없으면 소개를 한 줄로 쓰고, 둘 다 없으면 그 줄을 두지 않는다', () => {
    const { container, rerender } = render(<TeamListPageView model={listOf({ next: '' })} />);
    expect(screen.getByText('짧은 소개')).toBeInTheDocument();

    rerender(
      <QueryClientProvider client={new QueryClient()}>
        <TeamListPageView model={listOf({ next: '', intro: '' })} />
      </QueryClientProvider>,
    );
    // 빈 줄은 두지 않는다 — 카드 높이는 min-height 가 지키고 내용은 카드 세로 가운데에 놓인다.
    expect(container.querySelector('.tm-team-card-activity')).toBeNull();
    expect(container.querySelector('.tm-team-card')).toHaveClass('tm-team-card-centered');
  });
});

describe('TeamDetailPageView — 가입 상태 낱말 (H2 S-1)', () => {
  // 가입 조건 표(모바일 본문·데스크톱 고정 카드 두 벌)의 값 — 두 벌이 같은 말이어야 한다.
  function infoRowValue(label: string) {
    const values = screen
      .getAllByText(label, { selector: '.tm-team-kv-row dt' })
      .map((dt) => dt.parentElement?.querySelector('dd')?.textContent);
    expect(new Set(values).size).toBe(1);
    return values[0];
  }

  it('가입을 닫은 팀은 상단 칩과 표가 같은 말(모집 마감)을 쓴다', () => {
    const base = getTeamDetailViewModel('default');
    render(<TeamDetailPageView model={{ ...base, team: { ...base.team, status: 'closed', statusLabel: '모집 마감' } }} />);

    // 배지가 아니라 #해시태그 글자 — 공백은 붙는다.
    expect(screen.getAllByText('모집마감', { selector: '.tm-team-profile-chip' }).length).toBeGreaterThan(0);
    expect(infoRowValue('가입 신청')).toBe('모집 마감');
    expect(screen.queryByText('모집 여부')).toBeNull();
  });

  it.each([[null, '미정'], [0, '없음'], [30000, '월 30,000원']])('회비 %s는 가입 조건 표에 "%s"로 적는다', (membershipFee, label) => {
    const base = getTeamDetailViewModel('default');
    render(<TeamDetailPageView model={{ ...base, team: { ...base.team, membershipFee } }} />);

    expect(infoRowValue('회비')).toBe(label);
  });

  it('가입 CTA 는 가입 입구일 때만 시작 라벨을 싣고, 팀 회원의 CTA 는 채팅 라벨을 싣는다', () => {
    const base = getTeamDetailViewModel('default');
    const onCta = vi.fn();
    const { unmount } = render(<TeamDetailPageView model={{ ...base, onCta, joinStart: 'signed_out' }} />);
    screen.getAllByRole('button', { name: '가입 신청' }).forEach((button) => {
      expect(button).toHaveAttribute('data-ga', 'team_join_start');
      expect(button).toHaveAttribute('data-ga-option', 'signed_out');
    });
    unmount();

    const pending = render(<TeamDetailPageView model={{ ...getTeamDetailViewModel('pending'), onCta }} />);
    pending.container.querySelectorAll('.tm-btn-block').forEach((button) => expect(button).not.toHaveAttribute('data-ga'));
    pending.unmount();

    const { container } = render(<TeamDetailPageView model={{ ...getTeamDetailViewModel('mine'), onCta }} />);
    expect(container.querySelector('.tm-team-chat-fab')).toHaveAttribute('data-ga', 'detail_chat');
    expect(container.querySelector('.tm-btn-block[data-ga="detail_chat"]')).not.toBeNull();
  });

  it('만든 지 3개월 미만 팀은 조건 칩 맨 앞에 신생팀을 단다 — 아니면 달지 않는다', () => {
    const base = getTeamDetailViewModel('default');
    const { container, unmount } = render(<TeamDetailPageView model={{ ...base, team: { ...base.team, isNew: true } }} />);
    const firstChips = [...container.querySelectorAll('.tm-team-profile-chips')].map((list) => list.firstElementChild);
    expect(firstChips).toHaveLength(2);
    firstChips.forEach((chip) => {
      expect(chip).toHaveTextContent('#신생팀');
      expect(chip).toHaveClass('tm-team-profile-chip-badge');
    });
    unmount();

    render(<TeamDetailPageView model={{ ...base, team: { ...base.team, isNew: false } }} />);
    expect(screen.queryByText('신생팀')).not.toBeInTheDocument();
  });

  it('조건 칩은 배지가 아니라 #해시태그 글자다 — 공백은 붙이고 #은 스크린리더가 읽지 않는다', () => {
    const base = getTeamDetailViewModel('default');
    const { container } = render(<TeamDetailPageView model={{ ...base, team: { ...base.team, isNew: true } }} />);

    const lists = container.querySelectorAll('.tm-team-profile-chips');
    expect(lists).toHaveLength(2);
    lists.forEach((list) => {
      expect(list).toHaveAttribute('aria-label', '팀 조건');
      // 해시태그는 팀명·종목/지역 줄 바로 아래, 같은 이름 묶음 안이다(로고와 세로 가운데로 놓이는 칸).
      expect(list.closest('.tm-team-profile-text')).not.toBeNull();
      expect(list.previousElementSibling).toHaveClass('tm-team-profile-meta');
      list.querySelectorAll('li').forEach((item) => {
        expect(item).not.toHaveClass('tm-badge');
        expect(item.textContent).toMatch(/^#\S+$/); // 공백 없는 한 덩어리
        expect(item.querySelector('span[aria-hidden="true"]')).toHaveTextContent('#');
      });
    });
    expect(screen.getAllByText('성별무관', { selector: '.tm-team-profile-chip' }).length).toBeGreaterThan(0);
    expect(teamHashtagLabel('성별 무관  팀')).toBe('성별무관팀');
  });

  it('가입 가능은 기본 상태라 배지 없이 표에만 적는다', () => {
    const base = getTeamDetailViewModel('default');
    render(<TeamDetailPageView model={{ ...base, team: { ...base.team, status: 'open', statusLabel: '가입 가능' } }} />);

    expect(screen.queryByText('가입 가능', { selector: '.tm-team-profile-chip' })).toBeNull();
    expect(infoRowValue('가입 신청')).toBe('가입 가능');
  });
});

describe('TeamDetailPageView — 팀원 모집 중 한 줄 띠', () => {
  it('홈 맨 위 모바일·데스크톱 두 곳에 포지션·나이대·지원 수와 한 줄 소개를 보여 준다', () => {
    const base = getTeamDetailViewModel('default');
    render(<TeamDetailPageView model={{ ...base, recruitStrip: { positionLabels: ['골키퍼', '공격수'], applicantCount: 3, ageLabel: '20~30대', message: '주말 아침 같이 뛰어요' } }} />);

    const strips = screen.getAllByRole('region', { name: '팀원 모집' });
    expect(strips).toHaveLength(2);
    for (const strip of strips) {
      expect(strip).toHaveTextContent('팀원 모집 중');
      expect(strip).toHaveTextContent('골키퍼·공격수 · 20~30대 · 3명 지원');
      expect(strip).toHaveTextContent('주말 아침 같이 뛰어요');
      // 남은 일수는 보이지 않는다.
      expect(strip).not.toHaveTextContent('일 남음');
    }
  });

  it('지원이 아직 없거나 값을 모르면 지원 수를 쓰지 않고, 포지션이 비면 포지션 무관으로 쓴다', () => {
    const base = getTeamDetailViewModel('default');
    const first = render(<TeamDetailPageView model={{ ...base, recruitStrip: { positionLabels: [], applicantCount: 0 } }} />);
    expect(screen.getAllByRole('region', { name: '팀원 모집' })[0]).toHaveTextContent('포지션 무관');
    expect(screen.getAllByRole('region', { name: '팀원 모집' })[0]).not.toHaveTextContent('지원');
    first.unmount();
    render(<TeamDetailPageView model={{ ...base, recruitStrip: { positionLabels: ['골키퍼'] } }} />);
    expect(screen.getAllByRole('region', { name: '팀원 모집' })[0]).not.toHaveTextContent('지원');
  });

  it('모집 띠가 없으면 그리지 않는다', () => {
    render(<TeamDetailPageView model={getTeamDetailViewModel('default')} />);
    expect(screen.queryByRole('region', { name: '팀원 모집' })).toBeNull();
  });
});

describe('TeamDetailPageView — 홈·기록·정보 탭', () => {
  it('가입 전인 사람도 같은 세 탭을 보고 홈이 먼저 열려 팀 소개가 보이며, 정보 탭에서 가입 조건·멤버를 본다', async () => {
    const base = getTeamDetailViewModel('default');
    render(<TeamDetailPageView model={base} />);

    const tablists = screen.getAllByRole('tablist', { name: '팀 메뉴' });
    expect(tablists).toHaveLength(2);
    for (const list of tablists) {
      expect(within(list).getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['홈', '기록', '정보']);
      expect(within(list).getByRole('tab', { name: '홈' })).toHaveAttribute('aria-selected', 'true');
    }
    expect(screen.getAllByText('팀 소개').length).toBeGreaterThan(0);
    // 모바일 본문의 가입 조건은 정보 탭에 있다 — 홈에는 없다.
    const mobile = document.querySelector<HTMLElement>('.tm-team-detail-body')!;
    expect(within(mobile).queryByText('가입 조건')).toBeNull();
    fireEvent.click(within(mobile).getByRole('tab', { name: '정보' }));
    expect(within(mobile).getByText('가입 조건')).toBeInTheDocument();
    expect(within(mobile).queryByText('팀 소개')).toBeNull();
  });
});

describe('TeamDetailPageView — 기록 공개 OFF', () => {
  function lockedModel(canView: boolean): TeamDetailViewModel {
    const base = getTeamDetailViewModel('default');
    return { ...base, team: { ...base.team, recordsAccess: { enabled: false, canView } } };
  }

  it('팀원이 아니면 기록 탭(자물쇠 없이 그대로)을 열 때만 안내가 나오고, 전적 링크는 걸리지 않는다', () => {
    render(<TeamDetailPageView model={lockedModel(false)} />);

    // 탭 이름에는 아이콘도 안내도 붙지 않는다.
    const mobile = document.querySelector<HTMLElement>('.tm-team-detail-body')!;
    const recordsTab = within(mobile).getByRole('tab', { name: '기록' });
    expect(recordsTab).toHaveAccessibleName('기록');
    expect(recordsTab.querySelector('svg')).toBeNull();
    expect(screen.queryByText('기록은 팀원에게만 공개돼요')).toBeNull();

    fireEvent.click(recordsTab);
    expect(within(mobile).getByText('기록은 팀원에게만 공개돼요')).toBeInTheDocument();
    expect(within(mobile).getByText('팀에 가입하면 팀 기록과 선수 기록을 볼 수 있어요.')).toBeInTheDocument();

    // 헤더의 "최근 3개월 N경기" 숫자는 그대로 보이지만 전적 화면으로 가는 링크는 아니다.
    expect(screen.queryAllByRole('link', { name: /팀 전적/ })).toHaveLength(0);
    expect(screen.getAllByText('최근 3개월').length).toBeGreaterThan(0);
  });

  it('팀원이면 기록 공개가 꺼져 있어도 평소처럼 보고 전적 링크도 걸린다', () => {
    render(<TeamDetailPageView model={lockedModel(true)} />);

    const mobile = document.querySelector<HTMLElement>('.tm-team-detail-body')!;
    fireEvent.click(within(mobile).getByRole('tab', { name: '기록' }));
    expect(within(mobile).queryByText('기록은 팀원에게만 공개돼요')).toBeNull();
    expect(screen.getAllByRole('link', { name: /팀 전적/ })[0]).toHaveAttribute('href', '/teams/team-1/records');
  });
});

describe('TeamDetailPageView', () => {
  it('preserves line breaks in the team introduction', () => {
    const introduction = '첫 번째 소개\n두 번째 소개';
    const model: TeamDetailViewModel = {
      team: {
        id: 'team-live-1',
        name: '라이브 팀',
        logoUrl: null,
        coverImageUrl: null,
        sport: '풋살',
        sports: ['풋살'],
        region: '서울 성동구',
        members: 7,
        capacity: 12,
        status: 'open',
        statusLabel: '가입 가능',
        tags: [],
        genderRule: '성별 무관',
        intro: introduction,
        next: '',
        description: introduction,
        activity: '',
        condition: '',
        schedule: '',
        city: '서울',
        county: '성동구',
        level: '초보-중수',
        membersList: [],
        recordsAccess: { enabled: true, canView: true },
        memberAccess: {
          canView: false,
          enabled: false,
          message: '멤버 목록 비공개',
          moreCount: 0,
        },
      },
      mode: 'default',
    };

    render(<TeamDetailPageView model={model} />);

    // 줄바꿈은 글자 그대로 두고 .tm-team-intro-text(white-space: pre-line)가 그린다 — 모바일·데스크톱 두 벌.
    const introNodes = screen.getAllByText((_, node) => node?.tagName === 'P' && node.textContent === introduction);
    expect(introNodes).toHaveLength(2);
    introNodes.forEach((node) => {
      expect(node).toHaveClass('tm-team-intro-text');
    });
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1, name: '라이브 팀' })).toBeInTheDocument();
  });

  it('releases the hero action busy lock after a synchronous throw so the CTA stays usable', async () => {
    const onCta = vi.fn(() => {
      throw new Error('sync failure');
    });
    const model: TeamDetailViewModel = {
      team: {
        id: 'team-live-1',
        name: '라이브 팀',
        logoUrl: null,
        coverImageUrl: null,
        sport: '풋살',
        sports: ['풋살'],
        region: '서울 성동구',
        members: 7,
        capacity: 12,
        status: 'open',
        statusLabel: '가입 가능',
        tags: [],
        genderRule: '성별 무관',
        intro: '',
        next: '',
        description: '',
        activity: '',
        condition: '',
        schedule: '',
        city: '서울',
        county: '성동구',
        level: '초보-중수',
        membersList: [],
        recordsAccess: { enabled: true, canView: true },
        memberAccess: {
          canView: false,
          enabled: false,
          message: '멤버 목록 비공개',
          moreCount: 0,
        },
      },
      mode: 'default',
      onCta,
    };

    render(<TeamDetailPageView model={model} />);

    const [ctaButton] = screen.getAllByRole('button', { name: '가입 신청' });

    // Promise.resolve(action())은 action()을 동기 평가하므로 sync throw가 .catch/.finally를
    // 건너뛰고 heroActionBusyRef를 영구 잠금 상태로 남긴다 — 이 테스트는 그 회귀를 잡는다.
    clickJoinAndConfirm(ctaButton);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    clickJoinAndConfirm(ctaButton);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(onCta).toHaveBeenCalledTimes(2);
  });

  it('clears a pending hero error message timeout when the detail page unmounts', async () => {
    vi.useFakeTimers();
    try {
      const model: TeamDetailViewModel = {
        ...getTeamDetailViewModel('default'),
        onCta: () => Promise.reject(new Error('신청을 처리하지 못했어요.')),
      };
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false } } });
      const { unmount } = rtlRender(
        <QueryClientProvider client={queryClient}>
          <TeamDetailPageView model={model} />
        </QueryClientProvider>,
      );
      clickJoinAndConfirm(screen.getAllByRole('button', { name: '가입 신청' })[0]);
      // 확인창의 닫힘 타이머를 먼저 끝까지 돌린다 — 닫히는 중에 떼면 화면 잠금이 다음 테스트로 샌다.
      act(() => {
        vi.runOnlyPendingTimers();
      });
      // 다른 컴포넌트·렌더 환경의 타이머가 섞일 수 있어(CI 실측) 정확한 개수 대신 "안내 뒤에 늘고, 떼면 줄어든다"를 본다.
      // window.setTimeout 을 spy 로 덮으면 가짜 타이머가 원래대로 안 돌아와 뒤 테스트가 멈춘다 — 개수로만 본다.
      const timersBeforeMessage = vi.getTimerCount();
      await act(async () => {
        for (let i = 0; i < 5; i += 1) await Promise.resolve();
      });

      expect(screen.getAllByText('신청을 처리하지 못했어요.')).toHaveLength(2);
      const timersWithMessage = vi.getTimerCount();
      expect(timersWithMessage).toBeGreaterThan(timersBeforeMessage);

      unmount();
      expect(vi.getTimerCount()).toBeLessThan(timersWithMessage);

      await vi.advanceTimersByTimeAsync(4000);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not schedule a hero message after its action settles following unmount', async () => {
    vi.useFakeTimers();
    try {
      let rejectAction: ((reason?: unknown) => void) | undefined;
      const pendingAction = new Promise<void>((_, reject) => {
        rejectAction = reject;
      });
      const onCta = vi.fn(() => pendingAction);
      const model: TeamDetailViewModel = {
        ...getTeamDetailViewModel('default'),
        onCta,
      };
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false } } });
      const { unmount } = rtlRender(
        <QueryClientProvider client={queryClient}>
          <TeamDetailPageView model={model} />
        </QueryClientProvider>,
      );

      clickJoinAndConfirm(screen.getAllByRole('button', { name: '가입 신청' })[0]);
      // 확인창의 닫힘 타이머를 끝까지 돌려 화면 잠금을 푼 뒤 본다 — 닫히는 중에 떼면 다음 테스트로 잠금이 샌다.
      act(() => {
        vi.runOnlyPendingTimers();
      });
      await act(async () => {
        for (let i = 0; i < 3; i += 1) await Promise.resolve();
      });
      expect(onCta).toHaveBeenCalledOnce();

      unmount();
      const timersAfterUnmount = vi.getTimerCount();
      await act(async () => {
        rejectAction?.(new Error('신청을 처리하지 못했어요.'));
        for (let i = 0; i < 5; i += 1) await Promise.resolve();
      });

      expect(vi.getTimerCount()).toBe(timersAfterUnmount);
    } finally {
      vi.useRealTimers();
    }
  });

  it('승인 대기 상태에서는 무엇을 기다리는지 알려주는 안내가 화면에 남는다', () => {
    const model: TeamDetailViewModel = {
      ...getTeamDetailViewModel('pending'),
      ctaLabel: '신청 취소',
      joinRequest: { requestedAtLabel: '2026. 07. 20. 신청' },
    };

    render(<TeamDetailPageView model={model} />);

    // 토스트는 사라지지만 이 안내는 남아야 한다 — 모바일/데스크톱 레이아웃 양쪽에 렌더된다.
    expect(screen.getAllByText('승인 대기 중').length).toBeGreaterThan(0);
    expect(
      screen.getAllByText('팀장·매니저가 가입 신청을 확인하고 있어요. 승인되면 알림으로 알려드릴게요.').length,
    ).toBeGreaterThan(0);
    expect(screen.getAllByText('2026. 07. 20. 신청').length).toBeGreaterThan(0);
  });

  it('가입 가능 상태에서는 승인 대기 안내를 띄우지 않는다', () => {
    render(<TeamDetailPageView model={getTeamDetailViewModel('default')} />);

    expect(screen.queryByText('승인 대기 중')).not.toBeInTheDocument();
  });

  // PR #2654 alpha 확인: 일반 화면으로 그렸다가 소속 회원으로 바뀌면 가입 버튼 높이로 정한 인라인 여백(0+16px)이
  // 남아, 회원 화면 끝(기록 탭 [전체 보기])이 팀 채팅 동그란 버튼에 가렸다.
  it('일반 화면에서 소속 회원 화면으로 바뀌면 가입 버튼용 아래 여백을 지워 CSS 기본 여백으로 돌아간다', () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const visitor = getTeamDetailViewModel('default');
    const { container, rerender } = rtlRender(
      <QueryClientProvider client={queryClient}><TeamDetailPageView model={visitor} /></QueryClientProvider>,
    );
    const body = container.querySelector<HTMLElement>('article.tm-team-detail-body.tm-hide-desktop');
    expect(body?.style.paddingBottom).toBe('16px');

    rerender(
      <QueryClientProvider client={queryClient}>
        <TeamDetailPageView model={{ ...visitor, mode: 'mine', ctaLabel: '팀 채팅', onCta: () => undefined }} />
      </QueryClientProvider>,
    );
    expect(container.querySelector('.tm-fixed-cta')).toBeNull();
    expect(body?.style.paddingBottom).toBe('');
  });

  it('팀 전적 링크가 데스크톱 전용이 아니라 모바일 레이아웃에도 렌더된다', () => {
    const model = getTeamDetailViewModel('default');
    render(<TeamDetailPageView model={model} />);

    // 데스크톱(tm-show-desktop)·모바일(tm-hide-desktop) 레이아웃이 jsdom에는
    // 둘 다 DOM에 존재한다(CSS display:none은 렌더 여부와 무관) — 모바일 레이아웃에도
    // 링크가 없으면 이 테스트가 실패해 회귀를 잡는다.
    const links = screen.getAllByRole('link', { name: /^팀 전적/ });
    expect(links.length).toBeGreaterThanOrEqual(2);
    links.forEach((link) => {
      expect(link).toHaveAttribute('href', `/teams/${model.team.id}/records`);
    });
  });
});

describe('TeamMembersPageView — 보낸 초대 목록', () => {
  function baseModel(overrides: Partial<NonNullable<TeamMembersViewModel['invitations']>>): TeamMembersViewModel {
    const fallback = getTeamMembersViewModel();
    return {
      ...fallback,
      viewerRole: 'owner',
      activeTab: 'invitations',
      invitations: {
        form: {
          email: '',
          message: '',
          onEmailChange: vi.fn(),
          onMessageChange: vi.fn(),
          onSubmit: vi.fn(),
          submitting: false,
          error: null,
          successMessage: null,
        },
        items: [],
        pastItems: [],
        listLoading: false,
        listError: false,
        onRetry: vi.fn(),
        ...overrides,
      },
    };
  }

  it('조회 실패 시 빈 목록 대신 에러+재시도 UI를 보여준다', () => {
    const onRetry = vi.fn();
    const model = baseModel({ listError: true, onRetry });

    render(<TeamMembersPageView model={model} />);

    expect(screen.getByText('초대 목록을 불러오지 못했어요')).toBeInTheDocument();
    expect(screen.queryByText('보낸 초대가 없어요')).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('다시 시도'));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('"초대 중" 상태 텍스트에 띄어쓰기가 있고, 취소 처리 중인 아이템만 비활성화된다', () => {
    const onCancelA = vi.fn();
    const onCancelB = vi.fn();
    const model = baseModel({
      items: [
        { invitationId: 'inv-a', displayName: '김도윤', createdAt: '2026-07-01T00:00:00Z', message: null, cancelPending: true, onCancel: onCancelA },
        { invitationId: 'inv-b', displayName: '박서준', createdAt: '2026-07-01T00:00:00Z', message: null, cancelPending: false, onCancel: onCancelB },
      ],
    });

    render(<TeamMembersPageView model={model} />);

    expect(screen.getAllByText('초대 중').length).toBeGreaterThan(0);
    expect(screen.queryByText('초대중')).not.toBeInTheDocument();

    expect(screen.getByText('취소 중…')).toBeInTheDocument();
    const pendingCancelButton = screen.getByRole('button', { name: '김도윤님 초대 취소' });
    expect(pendingCancelButton).toBeDisabled();
    const activeCancelButton = screen.getByRole('button', { name: '박서준님 초대 취소' });
    expect(activeCancelButton).not.toBeDisabled();

    fireEvent.click(activeCancelButton);
    expect(onCancelB).toHaveBeenCalledTimes(1);
    expect(onCancelA).not.toHaveBeenCalled();
  });

  // W6-V2: 같은 날 다시 보낸 초대와 앞서 끝난 초대가 날짜만으로는 구분되지 않았다. 시각은 KST 로 읽는다.
  it('보낸 초대는 보낸 시각을, 지난 초대는 끝난 시각을 날짜와 함께 보여 같은 날 두 초대가 구분된다', () => {
    const model = baseModel({
      items: [
        { invitationId: 'inv-new', displayName: '선수18', createdAt: '2026-10-01T06:24:58.000Z', message: null, cancelPending: false, onCancel: vi.fn() },
      ],
      pastItems: [
        { invitationId: 'inv-old', displayName: '선수18', statusLabel: '수락', closedAt: '2026-10-01T06:16:02.000Z' },
      ],
    });

    render(<TeamMembersPageView model={model} />);

    const pendingCard = screen.getByRole('button', { name: '선수18님 초대 취소' }).closest('.tm-invitation-card') as HTMLElement;
    expect(within(pendingCard).getByText('10/1 (목) 15:24 초대')).toBeInTheDocument();
    const past = screen.getByRole('list', { name: '지난 초대' });
    expect(within(past).getByText('10/1 (목) 15:16')).toBeInTheDocument();
  });
});

describe('TeamFormPageView', () => {
  it('keeps an existing team with no saved logo visually consistent across picker and card preview', () => {
    const model: TeamFormViewModel = {
      mode: 'edit',
      team: {
        name: '성수 풋살 크루', logoUrl: null, coverImageUrl: null, sport: '풋살', region: '서울 성동구',
        description: '', sports: ['풋살'], city: '서울', county: '성동구', level: '', genderRule: '성별 무관',
        activityDays: [], activityFrequency: '', activityTimeSlots: [], activityTypes: [], activityMemo: '', capacity: 12,
      },
      form: {
        sportId: 'sport-1', regionId: 'region-1', regions: [{ id: 'region-1', name: '서울 성동구' }],
        sports: [{ id: 'sport-1', name: '풋살' }], joinPolicy: 'approval_required', onFieldChange: vi.fn(),
        onSportChange: vi.fn(), onRegionChange: vi.fn(), onJoinPolicyChange: vi.fn(), onSubmit: vi.fn(),
      },
    };

    const { container } = rtlRender(<TeamFormPageView model={model} teamId="stable-team-for-preview" />);
    const pickerImage = container.querySelector('.tm-team-logo-current img');
    const previewImage = container.querySelector('.tm-team-card img');

    expect(TEAM_LOGO_PRESETS).toContain(resolveNextImageSrc(pickerImage));
    expect(resolveNextImageSrc(previewImage)).toBe(resolveNextImageSrc(pickerImage));
  });

  it('renders and updates the team join policy control', () => {
    const onJoinPolicyChange = vi.fn();
    const onFieldChange = vi.fn();
    const model: TeamFormViewModel = {
      mode: 'edit',
      team: {
        name: '성수 풋살 크루',
        logoUrl: null,
        coverImageUrl: null,
        sport: '풋살',
        region: '서울 성동구',
        description: '주 1회 경기하는 팀입니다.',
        sports: ['풋살'],
        city: '서울',
        county: '성동구',
        level: '입문-중수',
        genderRule: '성별 무관',
        activityDays: [],
        activityFrequency: '',
        activityTimeSlots: [],
        activityTypes: [],
        activityMemo: '',
        capacity: 12,
      },
      form: {
        sportId: 'sport-1',
        regionId: 'region-1',
        regions: [{ id: 'region-1', name: '서울 성동구' }],
        sports: [{ id: 'sport-1', name: '풋살' }],
        joinPolicy: 'approval_required',
        membersVisibilityEnabled: true,
        onFieldChange,
        onSportChange: vi.fn(),
        onRegionChange: vi.fn(),
        onJoinPolicyChange,
        onMembersVisibilityChange: vi.fn(),
        onSubmit: vi.fn(),
      },
    };

    render(<TeamFormPageView model={model} />);

    // 폼도 배지·표·목록과 같은 두 낱말(H2 S-2).
    expect(screen.getByRole('group', { name: '가입 신청 선택' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '가입 가능' })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByRole('button', { name: '모집 마감' }));

    expect(onJoinPolicyChange).toHaveBeenCalledWith('closed');
    expect(screen.getAllByRole('button', { name: /기본 팀 로고 \d+/ })).toHaveLength(10);

    fireEvent.click(screen.getByRole('button', { name: '기본 팀 로고 4' }));
    expect(onFieldChange).toHaveBeenCalledWith('logoUrl', TEAM_LOGO_PRESETS[3]);
  });
});

describe('TeamFormPageView — 공개 범위', () => {
  function editModel(overrides: Partial<NonNullable<TeamFormViewModel['form']>>): TeamFormViewModel {
    return {
      mode: 'edit',
      team: {
        name: '성수 풋살 크루', logoUrl: null, coverImageUrl: null, sport: '풋살', region: '서울 성동구',
        description: '', sports: ['풋살'], city: '서울', county: '성동구', level: '', genderRule: '성별 무관',
        activityDays: [], activityFrequency: '', activityTimeSlots: [], activityTypes: [], activityMemo: '', capacity: 12,
      },
      form: {
        sportId: 'sport-1', regionId: 'region-1', regions: [{ id: 'region-1', name: '서울 성동구' }],
        sports: [{ id: 'sport-1', name: '풋살' }], joinPolicy: 'approval_required', onFieldChange: vi.fn(),
        onSportChange: vi.fn(), onRegionChange: vi.fn(), onJoinPolicyChange: vi.fn(), onSubmit: vi.fn(),
        ...overrides,
      },
    };
  }

  it('공개 범위 카드에 기록 공개와 멤버 목록 공개 스위치가 함께 있고, 홈·정보는 항상 공개라 스위치가 없다', () => {
    rtlRender(<TeamFormPageView model={editModel({ recordsVisibilityEnabled: true, membersVisibilityEnabled: false })} teamId="team-1" />);

    expect(screen.getByText('공개 범위')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: '기록 공개' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('switch', { name: '멤버 목록 공개' })).toHaveAttribute('aria-checked', 'false');
    expect(screen.queryByRole('switch', { name: /홈|정보/ })).toBeNull();
  });

  it('기록 공개 스위치를 누르면 반대 값으로 알려 주고, 값이 비어 있으면 켜짐으로 읽는다', () => {
    const onRecordsVisibilityChange = vi.fn();
    const { unmount } = rtlRender(
      <TeamFormPageView model={editModel({ recordsVisibilityEnabled: true, onRecordsVisibilityChange })} teamId="team-1" />,
    );
    fireEvent.click(screen.getByRole('switch', { name: '기록 공개' }));
    expect(onRecordsVisibilityChange).toHaveBeenLastCalledWith(false);
    unmount();

    rtlRender(<TeamFormPageView model={editModel({ recordsVisibilityEnabled: false, onRecordsVisibilityChange })} teamId="team-1" />);
    expect(screen.getByRole('switch', { name: '기록 공개' })).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(screen.getByRole('switch', { name: '기록 공개' }));
    expect(onRecordsVisibilityChange).toHaveBeenLastCalledWith(true);
  });
});

describe('TeamFormPageView — 정원 하한과 저장 오류', () => {
  function formModel(form: Partial<NonNullable<TeamFormViewModel['form']>>, capacity = 12): TeamFormViewModel {
    return {
      mode: 'edit',
      team: {
        name: '성수 풋살 크루', logoUrl: null, coverImageUrl: null, sport: '풋살', region: '서울 성동구',
        description: '', sports: ['풋살'], city: '서울', county: '성동구', level: '입문-중수', genderRule: '성별 무관',
        activityDays: [], activityFrequency: '', activityTimeSlots: [], activityTypes: [], activityMemo: '', capacity,
      },
      form: {
        sportId: 'sport-1', regionId: 'region-1', regions: [{ id: 'region-1', name: '서울 성동구' }],
        sports: [{ id: 'sport-1', name: '풋살' }], joinPolicy: 'approval_required',
        onFieldChange: vi.fn(), onSportChange: vi.fn(), onRegionChange: vi.fn(), onJoinPolicyChange: vi.fn(), onSubmit: vi.fn(),
        ...form,
      },
    };
  }

  it('같은 이름의 팀이 있으면 이름 칸이 그 이유를 설명으로 달고, 없으면 멀쩡하다 (H2)', () => {
    const { rerender } = render(<TeamFormPageView model={formModel({ nameError: '같은 종목·지역에 같은 이름의 팀이 있어요. 다른 이름을 써 주세요.' })} />);
    const input = screen.getByRole('textbox', { name: '팀 이름' });
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('같은 종목·지역에 같은 이름의 팀이 있어요. 다른 이름을 써 주세요.');

    rerender(<TeamFormPageView model={formModel({})} />);
    expect(screen.getByRole('textbox', { name: '팀 이름' })).not.toHaveAttribute('aria-invalid');
    expect(screen.queryByText(/같은 이름의 팀이 있어요/)).toBeNull();
  });

  it('minCapacity 아래로는 고를 수 없고 이유를 알려 준다', () => {
    const onFieldChange = vi.fn();
    render(<TeamFormPageView model={formModel({ minCapacity: 12, onFieldChange }, 12)} />);

    const select = screen.getByRole('combobox', { name: '정원' });
    const values = Array.from(select.querySelectorAll('option')).map((option) => Number(option.value)).filter((value) => value > 0);
    expect(Math.min(...values)).toBe(12);
    expect(screen.getByRole('button', { name: '정원 한 명 줄이기' })).toBeDisabled();
    expect(screen.getByText('지금 팀원이 12명이라 숫자 정원은 그보다 적게 정할 수 없어요. 정원이 다 차면 자동으로 “정원 마감”으로 보여요.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '정원 한 명 늘리기' }));
    expect(onFieldChange).toHaveBeenCalledWith('capacity', 13);
  });

  it('저장 오류가 생기면 화면 밖 안내로 스크롤하고 포커스를 옮긴다', () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    const view = render(<TeamFormPageView model={formModel({})} />);
    expect(scrollIntoView).not.toHaveBeenCalled();

    view.rerender(<TeamFormPageView model={formModel({ error: '팀장·매니저만 할 수 있어요.' })} />);

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('팀장·매니저만 할 수 있어요.');
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(alert).toHaveFocus();
  });
});

// 만들기는 4단계 마법사(teams-create-wizard.test.tsx)로 옮겼고, 이 폼은 팀 정보 수정 전용이다.
describe('TeamFormPageView — 수정 화면', () => {
  function editModel(form: Partial<NonNullable<TeamFormViewModel['form']>> = {}): TeamFormViewModel {
    return {
      mode: 'edit',
      team: {
        name: '', logoUrl: null, coverImageUrl: null, sport: '풋살', region: '서울 마포구',
        description: '', sports: ['풋살'], city: '서울', county: '마포구', level: '', genderRule: '성별 무관',
        activityDays: [], activityFrequency: '', activityTimeSlots: [], activityTypes: [], activityMemo: '', capacity: 24,
      },
      form: {
        sportId: 'sport-1', regionId: 'region-1', regions: [{ id: 'region-1', name: '서울 마포구' }],
        sports: [{ id: 'sport-1', name: '풋살' }], joinPolicy: 'approval_required',
        onFieldChange: vi.fn(), onSportChange: vi.fn(), onRegionChange: vi.fn(), onJoinPolicyChange: vi.fn(), onSubmit: vi.fn(),
        ...form,
      },
    };
  }

  it('이름·소개·활동 메모의 남은 글자 수는 서버가 세는 방식으로 센다(이모지 하나 = 1자)', () => {
    const model = editModel();
    model.team = { ...model.team, name: '성수 크루😀', description: '주말 모임😀😀', activityMemo: '우천 시 실내' };
    render(<TeamFormPageView model={model} />);
    fireEvent.click(screen.getByRole('button', { name: /활동 일정/ }));

    expect(screen.getByText('6/50')).toBeInTheDocument();
    expect(screen.getByText('7/2000')).toBeInTheDocument();
    expect(screen.getByText('7/500')).toBeInTheDocument();
  });

  it('한도를 넘은 칸은 지우지 않고 오류로 표시한다(카운터 강조·aria-invalid·안내)', () => {
    const model = editModel();
    model.team = { ...model.team, name: '가'.repeat(51), description: '주말 모임', activityMemo: '나'.repeat(501) };
    render(<TeamFormPageView model={model} />);
    fireEvent.click(screen.getByRole('button', { name: /활동 일정/ }));

    const name = screen.getByRole('textbox', { name: '팀 이름' });
    expect(name).toHaveValue('가'.repeat(51));
    expect(name).toHaveAttribute('aria-invalid', 'true');
    expect(name).toHaveAccessibleDescription('팀 이름은 50자 이내로 적어 주세요');
    expect(screen.getByRole('textbox', { name: '활동 메모' })).toHaveAccessibleDescription('활동 메모는 500자 이내로 적어 주세요');
    expect(screen.getByRole('textbox', { name: '팀 소개' })).not.toHaveAttribute('aria-invalid');
    expect(screen.getByText('51/50')).toHaveStyle({ color: 'var(--orange700)' });
    expect(screen.getByText('5/2000')).not.toHaveStyle({ color: 'var(--orange700)' });
  });

  it('모든 항목을 접지 않고 바로 보인다', () => {
    render(<TeamFormPageView model={editModel()} />);

    expect(screen.queryByRole('button', { name: /더 꾸미기/ })).not.toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: '정원' })).toBeVisible();
  });

  it.each([
    { team: { name: '' }, form: { sportId: 'sport-1', regionId: 'region-1' }, expected: 'textbox' },
    { team: { name: '성수 크루' }, form: { sportId: '', regionId: 'region-1' }, expected: 'sport' },
    { team: { name: '성수 크루' }, form: { sportId: 'sport-1', regionId: '' }, expected: 'region' },
  ])('필수값 오류에서 첫 누락 항목으로 포커스하고 안내를 유지한다 (%j)', ({ team, form, expected }) => {
    const model = editModel({ ...form, error: '팀 이름, 종목, 지역을 모두 입력해 주세요.' });
    model.team = { ...model.team, ...team };

    render(<TeamFormPageView model={model} />);

    expect(screen.getAllByRole('alert').some((alert) => alert.textContent?.includes('팀 이름, 종목, 지역을 모두 입력해 주세요.'))).toBe(true);
    const target = expected === 'textbox'
      ? screen.getByRole('textbox', { name: '팀 이름' })
      : expected === 'sport'
        ? within(screen.getByRole('group', { name: '종목 선택' })).getByRole('button', { name: '풋살' })
        : screen.getByRole('combobox', { name: '시군구' });
    expect(target).toHaveFocus();
    const descriptionTarget = expected === 'sport' ? screen.getByRole('group', { name: '종목 선택' }) : target;
    const descriptionId = descriptionTarget.getAttribute('aria-describedby');
    expect(descriptionId).toBeTruthy();
    expect(document.getElementById(descriptionId!)).toBeVisible();
  }, 15000);

  it('필수값 오류는 폼 요약과 인라인 설명 중 하나만 live alert로 알린다', () => {
    render(<TeamFormPageView model={editModel({ error: '팀 이름, 종목, 지역을 모두 입력해 주세요.' })} />);

    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(screen.getByRole('textbox', { name: '팀 이름' })).toHaveAccessibleDescription('팀 이름, 종목, 지역을 모두 입력해 주세요.');
  });

  it('입력 중에는 오류 효과가 포커스를 빼앗지 않고 재제출하면 다음 누락 항목으로 옮긴다', async () => {
    const model = editModel({ sportId: '', error: '팀 이름, 종목, 지역을 모두 입력해 주세요.' });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const renderForm = (currentModel: TeamFormViewModel) => <QueryClientProvider client={queryClient}><TeamFormPageView model={currentModel} /></QueryClientProvider>;
    const view = rtlRender(renderForm(model));
    const nameInput = screen.getByRole('textbox', { name: '팀 이름' });
    expect(nameInput).toHaveFocus();

    view.rerender(renderForm({ ...model, team: { ...model.team, name: '성수 크루' } }));
    expect(nameInput.isConnected).toBe(true);
    expect(nameInput).toHaveFocus();
    expect(nameInput).toHaveAccessibleDescription('팀 이름, 종목, 지역을 모두 입력해 주세요.');
    expect(screen.getByRole('group', { name: '종목 선택' })).not.toHaveAttribute('aria-describedby');

    fireEvent.click(view.container.querySelector('.tm-team-form-cta button.tm-btn-primary')!);
    const sportButton = within(screen.getByRole('group', { name: '종목 선택' })).getByRole('button', { name: '풋살' });
    await waitFor(() => expect(sportButton).toHaveFocus());
    expect(screen.getAllByRole('alert').some((alert) => alert.textContent?.includes('팀 이름, 종목, 지역을 모두 입력해 주세요.'))).toBe(true);
  });

  describe('#1534 fixed CTA의 키보드 포커스 가림', () => {
    let frames: Map<number, FrameRequestCallback>;
    let originalVisualViewport: PropertyDescriptor | undefined;
    beforeEach(() => {
      originalVisualViewport = Object.getOwnPropertyDescriptor(window, 'visualViewport');
      frames = new Map();
      let id = 0;
      vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
        frames.set(++id, callback);
        return id;
      });
      vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((key) => { frames.delete(key); });
    });
    afterEach(() => {
      if (originalVisualViewport) Object.defineProperty(window, 'visualViewport', originalVisualViewport);
      else Reflect.deleteProperty(window, 'visualViewport');
      vi.restoreAllMocks();
    });
    function flushFocusFrames() {
      act(() => {
        const pending = [...frames.values()];
        frames.clear();
        for (const callback of pending) callback(0);
      });
    }
    function setupFocus({ position = 'fixed', footerTop = 416, footerHeight = 89, bottom = 435.3333333333333 } = {}) {
      const base = editModel();
      const model = { ...base, team: { ...base.team, level: '초보' } } as TeamFormViewModel;
      const view = render(<div className="tm-scroll-area"><TeamFormPageView model={model} /></div>);
      const level = screen.getByRole('combobox', { name: '레벨' });
      const footer = view.container.querySelector<HTMLElement>('.tm-team-form-cta')!;
      const scroller = view.container.querySelector<HTMLElement>('.tm-scroll-area')!;
      // Browser boundary only: jsdom does not calculate CSS layout. These are the original
      // observed tablet coordinates, not a claim that actual alpha pixels are fixed.
      footer.style.position = position;
      vi.spyOn(footer, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, footerTop, 787, footerHeight));
      vi.spyOn(scroller, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 56, 787, 788));
      vi.spyOn(level, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, bottom - 48, 300, 48));
      const scrollBy = vi.fn();
      Object.defineProperty(scroller, 'scrollBy', { value: scrollBy, configurable: true });
      return { view, model, level, footer, scrollBy };
    }

    it('실제 폼의 팀 소개→Tab 레벨에서 가린 거리+링만 회복한다', async () => {
      const { level, footer, model, scrollBy } = setupFocus();
      const user = userEvent.setup();
      screen.getByRole('textbox', { name: '팀 소개' }).focus();
      await user.tab();
      // 수정 폼은 기존 가입 정책 두 버튼이 소개와 레벨 사이에 있다.
      await user.tab();
      await user.tab();
      expect(level).toHaveFocus();
      flushFocusFrames();
      expect(scrollBy).toHaveBeenCalledTimes(1);
      expect(scrollBy.mock.calls[0][0].top).toBeCloseTo(23.3333333333333);
      expect(scrollBy.mock.calls[0][0].behavior).toBe('instant');
      expect(level).toHaveValue('초보');
      expect(model.form?.onFieldChange).not.toHaveBeenCalled();
      expect(within(footer).getByRole('link', { name: '취소' })).toHaveAttribute('href', '/teams');
    });

    it.each([
      { footerTop: 500 },
      { footerTop: 0, footerHeight: 0 },
      { position: 'absolute' },
    ])('이미 보이는 필드/desktop 숨김/IME absolute CTA는 스크롤하지 않는다 (%j)', (options) => {
      const { level, scrollBy } = setupFocus(options);
      level.focus();
      flushFocusFrames();
      expect(level).toHaveFocus();
      expect(scrollBy).not.toHaveBeenCalled();
    });

    it('inline CTA 상태에서는 scroll-area 가시 경계 밖의 포커스 필드를 올린다', () => {
      const { level, scrollBy } = setupFocus({ position: 'static' });
      const scroller = level.closest<HTMLElement>('.tm-scroll-area')!;
      vi.spyOn(scroller, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 56, 787, 344));

      level.focus();
      flushFocusFrames();

      expect(scrollBy).toHaveBeenCalledTimes(1);
      expect(scrollBy.mock.calls[0][0].top).toBeGreaterThan(0);
    });

    it('입력은 보이지만 연결된 오류 설명이 scrollport 밖이면 두 요소가 함께 보이도록 스크롤한다', () => {
      const model = editModel({ error: '팀 이름, 종목, 지역을 모두 입력해 주세요.' });
      const view = render(<div className="tm-scroll-area"><TeamFormPageView model={model} /></div>);
      const nameInput = screen.getByRole('textbox', { name: '팀 이름' });
      const errorHelp = document.getElementById(nameInput.getAttribute('aria-describedby')!)!;
      const scroller = view.container.querySelector<HTMLElement>('.tm-scroll-area')!;
      const footer = view.container.querySelector<HTMLElement>('.tm-team-form-cta')!;
      const scrollBy = vi.fn();
      footer.style.position = 'static';
      Object.defineProperty(scroller, 'scrollBy', { value: scrollBy, configurable: true });
      vi.spyOn(scroller, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 56, 390, 334));
      vi.spyOn(nameInput, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 340, 350, 30));
      vi.spyOn(errorHelp, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 372, 350, 50));

      nameInput.blur();
      nameInput.focus();
      flushFocusFrames();

      expect(nameInput.getBoundingClientRect().bottom).toBeLessThan(390);
      expect(errorHelp.getBoundingClientRect().bottom).toBeGreaterThan(390);
      expect(scrollBy).toHaveBeenCalledWith({ top: 40, behavior: 'instant' });
    });

    it.each([
      { positionAfterKeyboard: 'fixed', expectedScroll: 24 },
      { positionAfterKeyboard: 'static', expectedScroll: 28 },
    ])('invalid submit 뒤 visual viewport가 줄면 포커스 필드와 연결된 오류 설명을 다시 드러낸다 (%j)', ({ positionAfterKeyboard, expectedScroll }) => {
      const model = editModel({ error: '팀 이름, 종목, 지역을 모두 입력해 주세요.' });
      const viewport = Object.assign(new EventTarget(), { offsetTop: 0, height: 500 });
      Object.defineProperty(window, 'visualViewport', { configurable: true, value: viewport });
      const view = render(<div className="tm-scroll-area"><TeamFormPageView model={model} /></div>);
      const nameInput = screen.getByRole('textbox', { name: '팀 이름' });
      const errorHelp = document.getElementById(nameInput.getAttribute('aria-describedby')!)!;
      const scroller = view.container.querySelector<HTMLElement>('.tm-scroll-area')!;
      const footer = view.container.querySelector<HTMLElement>('.tm-team-form-cta')!;
      const scrollBy = vi.fn();
      footer.style.position = 'fixed';
      Object.defineProperty(scroller, 'scrollBy', { value: scrollBy, configurable: true });
      vi.spyOn(footer, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 416, 390, 89));
      vi.spyOn(scroller, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 56, 390, 788));
      vi.spyOn(nameInput, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 220, 350, 20));
      vi.spyOn(errorHelp, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 245, 350, 35));
      nameInput.focus();
      flushFocusFrames();
      scrollBy.mockClear();
      expect(nameInput).toHaveFocus();
      expect(errorHelp.getBoundingClientRect().bottom).toBeLessThan(viewport.height);
      fireEvent.click(within(footer).getByRole('button', { name: '저장' }));
      flushFocusFrames();
      expect(model.form?.onSubmit).toHaveBeenCalledTimes(1);
      expect(nameInput).toHaveFocus();
      scrollBy.mockClear();

      footer.style.position = positionAfterKeyboard;
      viewport.height = 260;
      act(() => viewport.dispatchEvent(new Event('resize')));
      flushFocusFrames();

      expect(nameInput.getBoundingClientRect().bottom).toBeLessThan(viewport.height);
      expect(errorHelp.getBoundingClientRect().bottom).toBeGreaterThan(viewport.height);
      expect(scrollBy).toHaveBeenCalledWith({ top: expectedScroll, behavior: 'instant' });
      scrollBy.mockClear();

      act(() => viewport.dispatchEvent(new Event('resize')));
      act(() => viewport.dispatchEvent(new Event('scroll')));
      expect(frames.size).toBe(1);
      view.unmount();
      expect(frames.size).toBe(0);
      flushFocusFrames();
      expect(scrollBy).not.toHaveBeenCalled();
    });

    it('fixed CTA가 있을 때도 필드와 연결 오류 설명 전체를 가시 영역에 둔다', () => {
      const model = editModel({ error: '팀 이름, 종목, 지역을 모두 입력해 주세요.' });
      const view = render(<div className="tm-scroll-area"><TeamFormPageView model={model} /></div>);
      const nameInput = screen.getByRole('textbox', { name: '팀 이름' });
      const errorHelp = document.getElementById(nameInput.getAttribute('aria-describedby')!)!;
      const scroller = view.container.querySelector<HTMLElement>('.tm-scroll-area')!;
      const footer = view.container.querySelector<HTMLElement>('.tm-team-form-cta')!;
      const scrollBy = vi.fn();
      footer.style.position = 'fixed';
      Object.defineProperty(scroller, 'scrollBy', { value: scrollBy, configurable: true });
      vi.spyOn(footer, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 416, 390, 89));
      vi.spyOn(scroller, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 56, 390, 788));
      vi.spyOn(nameInput, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 370, 350, 20));
      vi.spyOn(errorHelp, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 395, 350, 35));

      nameInput.blur();
      nameInput.focus();
      flushFocusFrames();

      expect(nameInput.getBoundingClientRect().bottom).toBeLessThan(416);
      expect(errorHelp.getBoundingClientRect().bottom).toBeGreaterThan(416);
      expect(scrollBy).toHaveBeenCalledWith({ top: 18, behavior: 'instant' });
    });

    it('같은 오류 항목에 재제출하면 포커스가 이미 있어도 fixed CTA 가림을 다시 보정한다', () => {
      const model = editModel({ error: '팀 이름, 종목, 지역을 모두 입력해 주세요.' });
      const view = render(<div className="tm-scroll-area"><TeamFormPageView model={model} /></div>);
      const nameInput = screen.getByRole('textbox', { name: '팀 이름' });
      const errorHelp = document.getElementById(nameInput.getAttribute('aria-describedby')!)!;
      const scroller = view.container.querySelector<HTMLElement>('.tm-scroll-area')!;
      const footer = view.container.querySelector<HTMLElement>('.tm-team-form-cta')!;
      const submitButton = within(footer).getByRole('button', { name: '저장' });
      const scrollBy = vi.fn();
      footer.style.position = 'fixed';
      Object.defineProperty(scroller, 'scrollBy', { value: scrollBy, configurable: true });
      vi.spyOn(footer, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 416, 390, 89));
      vi.spyOn(scroller, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 56, 390, 788));
      vi.spyOn(nameInput, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 370, 350, 20));
      vi.spyOn(errorHelp, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 395, 350, 35));
      nameInput.focus();
      flushFocusFrames();
      scrollBy.mockClear();
      expect(document.activeElement).toBe(nameInput);

      fireEvent.click(submitButton);
      flushFocusFrames();

      expect(document.activeElement).toBe(nameInput);
      expect(scrollBy).toHaveBeenCalledWith({ top: 18, behavior: 'instant' });
    });

    it('fixed CTA 상태에서도 scroll-area 상단 밖의 필드와 오류 안내를 다시 드러낸다', () => {
      const model = editModel({ error: '팀 이름, 종목, 지역을 모두 입력해 주세요.' });
      const view = render(<div className="tm-scroll-area"><TeamFormPageView model={model} /></div>);
      const nameInput = screen.getByRole('textbox', { name: '팀 이름' });
      const errorHelp = document.getElementById(nameInput.getAttribute('aria-describedby')!)!;
      const scroller = view.container.querySelector<HTMLElement>('.tm-scroll-area')!;
      const footer = view.container.querySelector<HTMLElement>('.tm-team-form-cta')!;
      const scrollBy = vi.fn();
      footer.style.position = 'fixed';
      Object.defineProperty(scroller, 'scrollBy', { value: scrollBy, configurable: true });
      vi.spyOn(footer, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 760, 390, 84));
      vi.spyOn(scroller, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 56, 390, 788));
      vi.spyOn(nameInput, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 30, 350, 20));
      vi.spyOn(errorHelp, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 42, 350, 8));

      nameInput.blur();
      nameInput.focus();
      flushFocusFrames();

      expect(nameInput.getBoundingClientRect().top).toBeLessThan(56);
      expect(errorHelp.getBoundingClientRect().bottom).toBeLessThan(56);
      expect(scrollBy).toHaveBeenCalledWith({ top: -34, behavior: 'instant' });
    });

    it('Shift+Tab→Tab 반복에서도 포커스와 선택을 유지한다', async () => {
      const { level, scrollBy } = setupFocus();
      const user = userEvent.setup();
      level.focus();
      flushFocusFrames();
      await user.tab({ shift: true });
      await user.tab();
      flushFocusFrames();
      expect(level).toHaveFocus();
      expect(level).toHaveValue('초보');
      expect(scrollBy).toHaveBeenCalledTimes(2);
    });

    it('빠른 다음 포커스나 폼 unmount 후 이전 예약이 스크롤하지 않는다', () => {
      const { view, level, scrollBy } = setupFocus();
      const capacity = screen.getByRole('combobox', { name: '정원' });
      vi.spyOn(capacity, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 200, 240, 40));
      level.focus();
      capacity.focus();
      flushFocusFrames();
      expect(scrollBy).not.toHaveBeenCalled();
      level.focus();
      view.unmount();
      expect(frames.size).toBe(0);
      flushFocusFrames();
      expect(scrollBy).not.toHaveBeenCalled();
      const returned = setupFocus();
      returned.level.focus();
      flushFocusFrames();
      expect(returned.scrollBy).toHaveBeenCalledTimes(1);
    });
  });
});

describe('TeamMembersPageView — 목록 우선 머리(A안, 2026-12-05)', () => {
  // 360 에서 숫자 카드 3장이 세로로 쌓여 첫 화면 절반을 차지했다 — 한 줄 요약과 기다릴 때만 뜨는 할 일 줄로 바꿨다.
  function model(overrides: Partial<TeamMembersViewModel> = {}): TeamMembersViewModel {
    const base = getTeamMembersViewModel();
    return {
      ...base,
      viewerRole: 'owner',
      activeTab: 'members',
      summary: { total: 13, managers: 1, pending: 2 },
      tabs: [
        { key: 'members', label: '멤버', count: 13, onSelect: vi.fn() },
        { key: 'requests', label: '가입 신청', count: 2, onSelect: vi.fn() },
        { key: 'invitations', label: '초대', count: 0, onSelect: vi.fn() },
      ],
      ...overrides,
    };
  }

  it('숫자 카드 대신 한 줄 요약을 두고, 확인 창 안내 문구는 없다', () => {
    render(<TeamMembersPageView model={model()} />);
    expect(screen.getByText('멤버 13명 · 팀장·매니저 1명')).toBeInTheDocument();
    expect(screen.queryByText('가입 신청 대기')).toBeNull();
    expect(screen.queryByText(/확인 창을 거쳐요/)).toBeNull();
    expect(screen.getByRole('tablist', { name: '멤버 탭 선택' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /^멤버 13$/ })).toHaveAttribute('aria-selected', 'true');
  });

  it('가입 신청이 기다리면 할 일 줄을 띄우고, [보기]는 가입 신청 탭으로 바꾼다', () => {
    const m = model();
    render(<TeamMembersPageView model={m} />);
    expect(screen.getByText('가입 신청 2명이 기다려요')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '보기' }));
    expect(m.tabs[1].onSelect).toHaveBeenCalledOnce();
  });

  it('기다리는 신청이 없거나, 이미 가입 신청 탭이거나, 팀원이면 할 일 줄이 없다', () => {
    for (const overrides of [
      { summary: { total: 13, managers: 1, pending: 0 } },
      { activeTab: 'requests' as const },
      { viewerRole: 'member' },
    ]) {
      const view = render(<TeamMembersPageView model={model(overrides)} />);
      expect(screen.queryByText(/명이 기다려요/)).toBeNull();
      view.unmount();
    }
  });
});

describe('TeamMembersPageView — 멤버 행과 ⋯ 시트 (H2 A-1·A-2)', () => {
  function memberRow(index: number, extra: Partial<TeamMembersViewModel['members'][number]> = {}): TeamMembersViewModel['members'][number] {
    return { id: `m-${index}`, name: `선수${String(index).padStart(2, '0')}`, role: '멤버', meta: '가입 2026. 09. 30.', actions: [], ...extra };
  }

  it('일반 멤버는 권한 안내·가입 신청 탭 없이 멤버 목록만 보고, 동작이 없는 행에는 ⋯ 가 없다', () => {
    const base = getTeamMembersViewModel();
    const model: TeamMembersViewModel = {
      ...base,
      viewerRole: 'member',
      activeTab: 'requests',
      tabs: [
        { key: 'members', label: '멤버', count: 2, onSelect: vi.fn() },
        { key: 'requests', label: '가입 신청', count: 4, onSelect: vi.fn() },
        { key: 'invitations', label: '초대', count: 2, onSelect: vi.fn() },
      ],
      members: [
        { id: 'm-owner', name: '김도윤', role: '팀장', roleTone: 'owner', meta: '가입 2024.03', actions: [] },
        memberRow(1, { name: '이하나', actions: [{ key: 'leave', label: '팀 나가기', risky: true, destructive: true, onSelect: vi.fn() }] }),
      ],
    };

    render(<TeamMembersPageView model={model} />);

    expect(screen.getByRole('heading', { level: 1, name: '성수 러너스 FC · 멤버 목록' })).toBeInTheDocument();
    expect(screen.queryByText(/확인 창을 거쳐요/)).not.toBeInTheDocument();
    expect(screen.queryByRole('tablist', { name: '멤버 탭 선택' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '김도윤 관리' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '이하나 관리' })).toBeEnabled();
    // 팀장만 배지를 달고, 기본 역할인 멤버는 배지가 없다.
    expect(screen.getByText('팀장')).toHaveClass('tm-badge');
    expect(screen.queryByText('멤버', { selector: '.tm-badge' })).toBeNull();
  });

  it('⋯ 시트는 되돌리기 어려운 동작을 소제목 아래로 떼고, 고르면 시트를 닫고 동작을 부른다', () => {
    const onRemove = vi.fn();
    const onDemote = vi.fn();
    const model: TeamMembersViewModel = {
      ...getTeamMembersViewModel(),
      members: [
        memberRow(1, {
          name: '박서준',
          role: '매니저',
          roleTone: 'manager',
          meta: '7번 · 가입 2026. 09. 30.',
          actions: [
            { key: 'remove', label: '팀에서 내보내기', risky: true, destructive: true, onSelect: onRemove },
            { key: 'demote', label: '멤버로 내리기', description: '매니저 권한이 없어져요', onSelect: onDemote },
          ],
        }),
      ],
    };

    render(<TeamMembersPageView model={model} />);
    fireEvent.click(screen.getByRole('button', { name: '박서준 관리' }));

    const sheet = screen.getByRole('dialog', { name: '박서준' });
    expect(within(sheet).getByText('매니저 · 7번 · 가입 2026. 09. 30.')).toBeInTheDocument();
    const labels = within(sheet).getAllByRole('button').map((button) => button.textContent);
    // 닫기 · 위험하지 않은 동작 · (소제목) · 위험 동작 순서
    expect(labels.slice(1)).toEqual(['멤버로 내리기매니저 권한이 없어져요', '팀에서 내보내기']);
    const heading = within(sheet).getByText('되돌리기 어려운 동작');
    expect(heading.compareDocumentPosition(within(sheet).getByRole('button', { name: '팀에서 내보내기' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(heading.compareDocumentPosition(within(sheet).getByRole('button', { name: /멤버로 내리기/ })) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();

    fireEvent.click(within(sheet).getByRole('button', { name: '팀에서 내보내기' }));
    expect(onRemove).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog', { name: '박서준' })).toBeNull();
  });

  it('검색은 멤버가 8명부터 생기고, 이름 일부나 등번호로 찾는다', () => {
    const seven = Array.from({ length: 7 }, (_, index) => memberRow(index + 1));
    const first = render(<TeamMembersPageView model={{ ...getTeamMembersViewModel(), members: seven }} />);
    expect(screen.queryByRole('searchbox', { name: '멤버 검색' })).toBeNull();
    expect(screen.getByText('멤버 7명')).toBeInTheDocument();

    const eight = [...seven, memberRow(8, { name: '골키퍼김', jerseyNumber: 12, meta: '12번 · 가입 2026. 09. 30.' })];
    first.unmount();
    render(<TeamMembersPageView model={{ ...getTeamMembersViewModel(), members: eight }} />);
    const search = screen.getByRole('searchbox', { name: '멤버 검색' });

    fireEvent.change(search, { target: { value: '12번' } });
    expect(screen.getByText('검색 결과 1명')).toBeInTheDocument();
    expect(screen.getByText('골키퍼김')).toBeInTheDocument();
    expect(screen.queryByText('선수01')).toBeNull();

    fireEvent.change(search, { target: { value: '선수0' } });
    expect(screen.getByText('검색 결과 7명')).toBeInTheDocument();

    fireEvent.change(search, { target: { value: '없는사람' } });
    expect(screen.getByText('‘없는사람’에 맞는 멤버가 없어요.')).toBeInTheDocument();
  });
});

describe('TeamMembersPageClient — 팀 나가기 (self-leave)', () => {
  it('팀장 혼자 남은 팀이면 나가기 항목을 두지 않는다 — 이유는 혼자 남은 팀장 카드(H3)가 한 번만 말한다', () => {
    mockOwnerMembersPage(1);

    render(<TeamMembersPageClient teamId="team-1" />);

    expect(screen.queryByRole('button', { name: '김도윤 관리' })).toBeNull();
    expect(screen.queryByText(/넘겨야/)).not.toBeInTheDocument();
    expect(screen.getAllByText('위임할 매니저가 없어 나갈 수 없어요. 팀을 해체하거나 멤버를 초대해 주세요.')).toHaveLength(1);
  });

  it('다른 멤버가 있는 단독 팀장은 "팀 나가기"가 비활성이고, 매니저가 없으면 지정부터 하라고 알려 준다', () => {
    mockOwnerMembersPage(1, { memberCount: 3, managerCount: 0 });

    render(<TeamMembersPageClient teamId="team-1" />);
    fireEvent.click(screen.getByRole('button', { name: '김도윤 관리' }));

    const button = within(screen.getByRole('dialog', { name: '김도윤' })).getByRole('button', { name: /팀 나가기/ });
    expect(button).toBeDisabled();
    expect(button).toHaveTextContent('팀을 나가려면 먼저 매니저에게 팀장을 넘겨야 해요. 멤버 한 명을 매니저로 지정한 뒤 넘겨 주세요.');
  });

  it('매니저가 있으면 넘기라는 말만 한다', () => {
    mockOwnerMembersPage(1, { memberCount: 3, managerCount: 1 });

    render(<TeamMembersPageClient teamId="team-1" />);
    fireEvent.click(screen.getByRole('button', { name: '김도윤 관리' }));

    const button = within(screen.getByRole('dialog', { name: '김도윤' })).getByRole('button', { name: /팀 나가기/ });
    expect(button).toHaveTextContent(/^팀 나가기팀을 나가려면 먼저 매니저에게 팀장을 넘겨야 해요\.$/);
  });

  it('나갈 수 있는 팀장에게는 비활성 이유를 보여주지 않는다', () => {
    mockOwnerMembersPage(2);

    render(<TeamMembersPageClient teamId="team-1" />);
    fireEvent.click(screen.getByRole('button', { name: '김도윤 관리' }));

    expect(screen.queryByText(/넘겨야 나갈 수 있어요/)).not.toBeInTheDocument();
  });

  it('다른 active owner가 있는 공동 owner는 확인 후 "팀 나가기"를 실행할 수 있다', async () => {
    const leaveMutate = mockOwnerMembersPage(2);

    render(<TeamMembersPageClient teamId="team-1" />);
    fireEvent.click(screen.getByRole('button', { name: '김도윤 관리' }));
    const button = within(screen.getByRole('dialog', { name: '김도윤' })).getByRole('button', { name: '팀 나가기' });
    expect(button).toBeEnabled();

    fireEvent.click(button);
    expect(await screen.findByRole('dialog', { name: '팀 나가기' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '나가기' }));

    await waitFor(() => expect(leaveMutate).toHaveBeenCalledWith(
      { reason: 'left_from_v1_web_member_page' },
      expect.objectContaining({ onSuccess: expect.any(Function), onError: expect.any(Function) }),
    ));
  });

  it('두 초대를 연달아 취소해도 먼저 시작한 카드의 pending이 풀리지 않는다', async () => {
    mockOwnerMembersPage(2);
    teamApiMocks.useV1TeamInvitations.mockReturnValue({
      data: {
        items: [
          { invitationId: 'inv-a', invitedUser: { userId: 'u-a', displayName: '김도윤', profileImageUrl: null }, status: 'pending', message: null, createdAt: '2026-07-01T00:00:00Z' },
          { invitationId: 'inv-b', invitedUser: { userId: 'u-b', displayName: '박서준', profileImageUrl: null }, status: 'pending', message: null, createdAt: '2026-07-01T00:00:00Z' },
        ],
        pastItems: [],
      },
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    });
    // onSettled를 부르지 않아 두 취소 요청 모두 "진행 중"인 상태를 만든다.
    const cancelMutate = vi.fn();
    teamApiMocks.useV1CancelTeamInvitation.mockReturnValue({ isPending: true, mutate: cancelMutate });

    render(<TeamMembersPageClient teamId="team-1" />);

    fireEvent.click(screen.getByRole('tab', { name: /^초대 \d+$/ }));

    for (const name of ['김도윤', '박서준']) {
      fireEvent.click(screen.getByRole('button', { name: `${name}님 초대 취소` }));
      const dialog = await screen.findByRole('dialog', { name: '초대 취소' });
      // 확인 버튼('초대 취소')과 닫기 버튼('취소')이 서로 다른 문구여야 이 셀렉터가 성립한다.
      fireEvent.click(within(dialog).getByRole('button', { name: '초대 취소' }));
      await waitFor(() => expect(screen.queryByRole('dialog', { name: '초대 취소' })).not.toBeInTheDocument());
    }

    // 단일 id 추적이면 뒤엣것이 앞엣것의 pending을 덮어써 A가 다시 눌리게 된다(중복 취소 요청).
    await waitFor(() => expect(cancelMutate).toHaveBeenCalledTimes(2));
    expect(screen.getByRole('button', { name: '김도윤님 초대 취소' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '박서준님 초대 취소' })).toBeDisabled();
  });

  it('알림이 가리킨 ?tab=invitations 로 들어오면 초대 탭이 바로 열리고, 지난 초대가 끝난 이유와 함께 보인다', () => {
    mockOwnerMembersPage(1);
    navMocks.searchParams.mockReturnValue(new URLSearchParams('tab=invitations'));
    teamApiMocks.useV1TeamInvitations.mockReturnValue({
      data: {
        items: [],
        pastItems: [
          { invitationId: 'inv-d', invitedUser: { userId: 'u-d', displayName: '선수17', profileImageUrl: null }, status: 'declined', message: null, createdAt: '2026-09-20T00:00:00Z', closedAt: '2026-09-29T15:00:00Z' },
          { invitationId: 'inv-c', invitedUser: { userId: 'u-c', displayName: '선수18', profileImageUrl: null }, status: 'cancelled', message: null, createdAt: '2026-09-20T00:00:00Z', closedAt: '2026-09-28T15:00:00Z' },
        ],
      },
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    });
    try {
      render(<TeamMembersPageClient teamId="team-1" />);

      expect(screen.getByRole('tab', { name: /^초대 \d+$/ })).toHaveAttribute('aria-selected', 'true');
      const past = screen.getByRole('list', { name: '지난 초대' });
      expect(within(past).getByText('선수17')).toBeInTheDocument();
      expect(within(past).getByText('거절')).toBeInTheDocument();
      expect(within(past).getByText('취소')).toBeInTheDocument();
      // 끝난 초대는 되돌릴 수 없다 — 취소 버튼이 없다.
      expect(within(past).queryByRole('button')).toBeNull();
    } finally {
      navMocks.searchParams.mockImplementation(() => new URLSearchParams());
    }
  });
});

/**
 * 오너 지적(2026-08-18) — 팀 상세 모바일에서 "팀 전적" 링크가 위 매치 섹션과 **간격 0px**
 * 로 맞붙어 그 섹션의 일부처럼 보였고, 팀에서 리뷰를 볼 길이 아예 없었다. 두 링크를
 * "팀 기록" 섹션으로 묶어 세운다.
 *
 * 받은 후기 링크는 **내 팀에서만** 보여야 한다 — 이 요약 API 는 "로그인 사용자가 받은 팀
 * 후기"라, 남의 팀 상세에 두면 그 팀 것이 아니라 내 후기를 그 팀 평가인 양 보여주게 된다.
 */
/**
 * 팀 기록(2026-11-26 개편) — 예전 "팀 기록" 링크 카드 묶음이 상단 숫자 칸으로 올라왔다.
 * 최근 3개월 칸은 팀 전적으로, 후기 칸은 **내 팀에서만** 내 받은 후기 화면으로 간다 — 이 요약은
 * 공개 엔드포인트라 남의 팀도 보이지만, /my/reviews 는 "내" 후기 화면이다.
 */
describe('TeamDetailPageView — 팀 기록 숫자 칸', () => {
  function modelWithMode(mode: TeamDetailViewModel['mode']): TeamDetailViewModel {
    return { ...getTeamDetailViewModel('default'), mode };
  }

  it('내 팀이면 전적과 받은 후기 칸이 링크이고, 후기는 평균과 평가한 팀 수를 적는다', () => {
    teamApiMocks.useV1PublicTeamReviewSummary.mockReturnValue({
      data: {
        bySport: [
          { sportId: 's1', sportCode: 'futsal', ratingAvg: 5, ratingCount: 3, tagRates: [] },
          { sportId: 's2', sportCode: 'soccer', ratingAvg: 4, ratingCount: 1, tagRates: [] },
        ],
        availableMonths: [],
      },
    });

    render(<TeamDetailPageView model={modelWithMode('mine')} />);

    // 이 화면은 모바일·데스크톱 레이아웃을 **둘 다 마운트**하고 CSS 로 하나만 보여준다 —
    // 두 벌이 같은 링크를 갖는 게 정상이고, 한쪽에만 있으면 그게 회귀다.
    expect(screen.getAllByRole('link', { name: /팀 전적/ })).toHaveLength(2);
    const reviewLinks = screen.getAllByRole('link', { name: /받은 후기/ });
    expect(reviewLinks).toHaveLength(2);
    const reviewLink = reviewLinks[0];
    expect(reviewLink).toHaveAttribute('href', '/my/reviews?tab=received');
    // 종목별 가중 평균: (5×3 + 4×1) / 4 = 4.75 → 4.8. 단위는 후기 건수가 아니라 **평가한 팀 수**다.
    expect(reviewLink).toHaveAccessibleName('받은 후기 평균 4.8점, 4팀');
    expect(reviewLink).toHaveTextContent('4.8');
    expect(reviewLink).toHaveTextContent('후기 4팀');
  });

  it('남의 팀도 그 팀이 받은 후기를 보여주되, 내 후기 화면으로 보내지는 않는다', () => {
    teamApiMocks.useV1PublicTeamReviewSummary.mockReturnValue({
      data: { bySport: [{ sportId: 's1', sportCode: 'futsal', ratingAvg: 4.5, ratingCount: 2, tagRates: [] }], availableMonths: [] },
    });

    render(<TeamDetailPageView model={modelWithMode('default')} />);

    // 요약은 보인다 — 공개 엔드포인트라 그 팀이 받은 평가가 맞다.
    expect(screen.getAllByText('받은 후기 평균 4.5점, 2팀')).toHaveLength(2);
    // 하지만 링크는 아니다: /my/reviews 는 "내" 후기 화면이라 남의 팀에서 그리로 보내면 거짓말이 된다.
    expect(screen.queryAllByRole('link', { name: /받은 후기/ })).toHaveLength(0);
    // 전적은 남의 팀도 공개다.
    expect(screen.getAllByRole('link', { name: /팀 전적/ })[0]).toHaveAttribute('href', '/teams/team-1/records');
  });

  // 가장 많이 받은 태그는 숫자 칸 아래 한 줄로 — 누구의 평가인지(내 팀/남의 팀)에 맞춘 주어로.
  it('공개된 후기가 충분하면 가장 많이 받은 태그를 한 줄로, 모자라면 그 줄을 두지 않는다', () => {
    const highlight = { tagCode: 'manner', label: '매너가 좋아요', rate: 0.68, reviewCount: 12 };
    teamApiMocks.useV1PublicTeamReviewSummary.mockReturnValue({
      data: { bySport: [{ sportId: 's1', sportCode: 'futsal', ratingAvg: 4.6, ratingCount: 12, tagRates: [] }], availableMonths: [], highlight },
    });
    const { container, unmount } = render(<TeamDetailPageView model={modelWithMode('default')} />);
    const footnotes = container.querySelectorAll('.tm-team-profile-footnote');
    expect(footnotes).toHaveLength(2);
    expect(footnotes[0]).toHaveTextContent('이 팀과 뛴 팀들이 ‘매너가 좋아요’를 가장 많이 꼽았어요 (68%)');
    unmount();

    teamApiMocks.useV1PublicTeamReviewSummary.mockReturnValue({
      data: { bySport: [{ sportId: 's1', sportCode: 'futsal', ratingAvg: 4.6, ratingCount: 2, tagRates: [] }], availableMonths: [], highlight: null },
    });
    const plain = render(<TeamDetailPageView model={modelWithMode('default')} />);
    expect(plain.container.querySelectorAll('.tm-team-profile-footnote')).toHaveLength(0);
  });

  it('받은 후기가 아직 없으면 칸에 "후기 없음"을 적고, 남의 팀이면 링크가 아니다', () => {
    teamApiMocks.useV1PublicTeamReviewSummary.mockReturnValue({ data: { bySport: [], availableMonths: [] } });

    render(<TeamDetailPageView model={modelWithMode('default')} />);

    expect(screen.getAllByText('받은 후기 없음')).toHaveLength(2);
    expect(screen.getAllByText('후기 없음')).toHaveLength(2);
    expect(screen.queryAllByRole('link', { name: /받은 후기/ })).toHaveLength(0);
  });

  it('내 팀은 후기가 없어도 받은 후기 화면으로 가는 칸을 둔다', () => {
    teamApiMocks.useV1PublicTeamReviewSummary.mockReturnValue({ data: { bySport: [], availableMonths: [] } });

    render(<TeamDetailPageView model={modelWithMode('mine')} />);

    expect(screen.getAllByRole('link', { name: '받은 후기 없음' })[0]).toHaveTextContent('후기 없음');
  });

  it('최근 3개월 경기 수를 적고, 값이 없는 옛 응답이면 "—"로 둔다', () => {
    const base = modelWithMode('default');
    const { unmount } = render(<TeamDetailPageView model={{ ...base, team: { ...base.team, recentMatchCount: 14 } }} />);
    expect(screen.getAllByRole('link', { name: '최근 3개월 14경기, 팀 전적 보기' })[0]).toHaveTextContent('14경기');
    unmount();

    render(<TeamDetailPageView model={{ ...base, team: { ...base.team, recentMatchCount: undefined } }} />);
    expect(screen.getAllByRole('link', { name: '팀 전적 보기' })[0]).toHaveTextContent('—');
  });
});

describe('TeamStatePageView — 데스크톱 뒤로가기', () => {
  function stateModel(overrides: Partial<TeamStateViewModel> = {}): TeamStateViewModel {
    return {
      ...getTeamListViewModel(),
      state: 'empty',
      title: '검색 결과가 없어요',
      description: '다른 검색어로 다시 시도해 보세요.',
      ...overrides,
    };
  }

  beforeEach(() => {
    openColdTab('/teams');
  });

  afterEach(() => {
    __resetNavigationHistoryForTests();
    __resetOverlayHistoryForTests();
  });

  it('들어온 화면이 없으면(새 탭·공유 링크) /teams 로 떨어진다', () => {
    render(<TeamStatePageView model={stateModel()} />);

    expect(screen.getByRole('link', { name: '뒤로가기' })).toHaveAttribute('href', '/teams');
  });

  it('들어온 화면이 있으면 그 화면을 따라간다(알림 진입은 /notifications)', () => {
    enterFrom('/notifications', '/teams');

    render(<TeamStatePageView model={stateModel()} />);

    expect(screen.getByRole('link', { name: '뒤로가기' })).toHaveAttribute('href', '/notifications');
  });
});

/**
 * 참가 중인 경기(2026-11-26 개편) — 매치·리그·대회를 밑줄 탭 하나로 묶는다. 비어 있는 탭은 숨기고,
 * 불러오는 중·실패한 탭은 보인다(통신 오류를 "0개"로 위장하지 않는다 — 그룹 F 재감사). 셋 다 비면 안내 한 줄.
 */
describe('TeamDetailPageView — 참가 중인 경기', () => {
  // 참가 중인 경기는 정보 탭에 있다(2026-12-18 홈·기록·정보 개편) — 이 묶음은 모두 정보 탭으로 연다.
  beforeEach(() => {
    navMocks.searchParams.mockReturnValue(new URLSearchParams('tab=info'));
  });
  afterEach(() => {
    navMocks.searchParams.mockImplementation(() => new URLSearchParams());
  });

  const league = (id: string, title: string) => ({
    leagueId: id,
    title,
    href: `/tournaments/${id}`,
    sub: '9월 1일 (월) ~ 11월 30일 (일)',
    status: { label: '진행 중', badgeClass: 'tm-badge-green' },
  });
  type PublicTournaments = NonNullable<TeamDetailViewModel['publicTournaments']>;
  const publicTournaments = (items: PublicTournaments['items'], extra: Partial<PublicTournaments> = {}): PublicTournaments => ({
    items,
    loading: false,
    error: false,
    onRetry: vi.fn(),
    ...extra,
  });
  function model(overrides: Partial<TeamDetailViewModel>): TeamDetailViewModel {
    return { ...getTeamDetailViewModel('default'), openMatches: [], myLeagues: [], publicTournaments: publicTournaments([]), ...overrides };
  }
  // 모바일·데스크톱 두 벌이 함께 마운트된다 — 첫 벌(데스크톱)만 본다.
  const firstTablist = () => screen.getAllByRole('tablist', { name: '참가 중인 경기 종류' })[0];

  it('매치·리그·대회가 있으면 탭 셋에 개수를 붙이고, 첫 탭(매치)을 먼저 연다', () => {
    render(
      <TeamDetailPageView
        model={model({
          openMatches: [{ id: 'tm-1', title: '일요일 저녁 6파전', dateLabel: '11월 30일 (일) 19:00', venue: '잠실 풋살파크' }],
          myLeagues: [league('lg-1', '가을 리그'), league('lg-2', '겨울 리그')],
          publicTournaments: publicTournaments([
            { id: 'cup-1', title: '티밋컵', href: '/tournaments/cup-1', sub: '12월 14일 (일)', status: { label: '모집 중', badgeClass: 'tm-badge-blue' } },
          ]),
        })}
      />,
    );

    const tabs = within(firstTablist()).getAllByRole('tab');
    expect(tabs.map((tab) => tab.textContent)).toEqual(['매치1', '리그2', '대회1']);
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
    const matchLink = screen.getAllByRole('link', { name: /일요일 저녁 6파전/ })[0];
    expect(matchLink).toHaveAttribute('href', '/team-matches/tm-1');
    // 오른쪽 상태 알약 없이 일시·장소만 한 줄로 보인다.
    expect(matchLink).toHaveTextContent('11월 30일 (일) 19:00 · 잠실 풋살파크');
    expect(matchLink).not.toHaveTextContent('모집 중');
    expect(screen.queryByRole('link', { name: /가을 리그/ })).not.toBeInTheDocument();
  });

  it('종료된 매치·리그·대회는 "종료 · " 로 시작하고 회색 줄이며, 시작 전 줄은 회색이 아니다', () => {
    render(
      <TeamDetailPageView
        model={model({
          openMatches: [
            { id: 'tm-open', title: '다음 매치', dateLabel: '12/22 (화)', venue: '강서 체육공원' },
            { id: 'tm-live', title: '진행 중 매치', dateLabel: '12/19 (토)', venue: '마곡 풋살장', phase: 'live' },
            { id: 'tm-end', title: '지난 매치', dateLabel: '12/10 (목)', venue: '상암 보조구장', phase: 'ended' },
          ],
          myLeagues: [{ ...league('lg-end', '지난 시즌리그'), sub: '9월 20일 (일) ~ 11월 19일 (목) · 강서구', past: true }],
          publicTournaments: publicTournaments([
            { id: 'cup-end', title: '지난 컵', href: '/tournaments/cup-end', sub: '11월 9일 (월) · 상암 보조구장', status: { label: '종료', badgeClass: 'tm-badge-grey' }, past: true },
          ]),
        })}
      />,
    );

    const row = (name: RegExp) => screen.getAllByRole('link', { name })[0];
    expect(row(/다음 매치/)).not.toHaveClass('tm-team-participation-row-past');
    expect(row(/다음 매치/)).toHaveTextContent('12/22 (화) · 강서 체육공원');
    // 진행 중 매치는 회색이지만 "종료" 글자는 붙지 않는다.
    expect(row(/진행 중 매치/)).toHaveClass('tm-team-participation-row-past');
    expect(row(/진행 중 매치/)).not.toHaveTextContent('종료');
    expect(row(/지난 매치/)).toHaveClass('tm-team-participation-row-past');
    expect(row(/지난 매치/)).toHaveTextContent('종료 · 12/10 (목) · 상암 보조구장');

    fireEvent.click(within(firstTablist()).getByRole('tab', { name: /리그/ }));
    expect(row(/지난 시즌리그/)).toHaveClass('tm-team-participation-row-past');
    expect(row(/지난 시즌리그/)).toHaveTextContent('종료 · 9월 20일 (일) ~ 11월 19일 (목) · 강서구');

    fireEvent.click(within(firstTablist()).getByRole('tab', { name: /대회/ }));
    expect(row(/지난 컵/)).toHaveClass('tm-team-participation-row-past');
    expect(row(/지난 컵/)).toHaveTextContent('종료 · 11월 9일 (월) · 상암 보조구장');
  });

  it('리그 탭을 누르면 리그 상세 링크와 상태를 보이고, 화살표 키로 다음 탭으로 옮긴다', () => {
    render(
      <TeamDetailPageView
        model={model({
          openMatches: [{ id: 'tm-1', title: '일요일 저녁 6파전', dateLabel: '', venue: '' }],
          myLeagues: [league('lg-1', '가을 리그')],
          publicTournaments: publicTournaments([
            { id: 'cup-1', title: '티밋컵', href: '/tournaments/cup-1', sub: '', status: { label: '예정', badgeClass: 'tm-badge-grey' } },
          ]),
        })}
      />,
    );

    const tablist = firstTablist();
    fireEvent.click(within(tablist).getByRole('tab', { name: /리그/ }));
    const leagueLink = screen.getAllByRole('link', { name: /가을 리그/ })[0];
    expect(leagueLink).toHaveAttribute('href', '/tournaments/lg-1');
    // 상태 알약은 그리지 않고 일시만 보인다.
    expect(leagueLink).toHaveTextContent('9월 1일 (월) ~ 11월 30일 (일)');
    expect(leagueLink).not.toHaveTextContent('진행 중');

    fireEvent.keyDown(within(tablist).getByRole('tab', { name: /리그/ }), { key: 'ArrowRight' });
    expect(within(tablist).getByRole('tab', { name: /대회/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getAllByRole('link', { name: /티밋컵/ })[0]).toHaveAttribute('href', '/tournaments/cup-1');
  });

  it('빈 탭도 숨기지 않고 셋 다 보이며, 내용이 있는 첫 탭(리그)을 먼저 연다', () => {
    render(<TeamDetailPageView model={model({ myLeagues: [league('lg-1', '가을 리그')] })} />);

    const tablist = firstTablist();
    expect(within(tablist).getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['매치0', '리그1', '대회0']);
    expect(within(tablist).getByRole('tab', { name: /리그/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getAllByRole('link', { name: /가을 리그/ })).toHaveLength(2);

    // 빈 탭을 누르면 탭 안에 그 종류의 안내가 보인다.
    fireEvent.click(within(tablist).getByRole('tab', { name: /매치/ }));
    expect(screen.getByText('모집 중인 매치가 없어요')).toBeInTheDocument();
    fireEvent.click(within(tablist).getByRole('tab', { name: /대회/ }));
    expect(screen.getByText('참가 중인 대회가 없어요')).toBeInTheDocument();
  });

  it('셋 다 비어도 탭 셋은 남고, 첫 탭(매치)의 안내를 보인다', () => {
    render(<TeamDetailPageView model={model({})} />);

    const tablist = firstTablist();
    expect(within(tablist).getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['매치0', '리그0', '대회0']);
    expect(within(tablist).getByRole('tab', { name: /매치/ })).toHaveAttribute('aria-selected', 'true');
    // 데스크톱·모바일 두 벌.
    expect(screen.getAllByText('모집 중인 매치가 없어요')).toHaveLength(2);
  });

  it('5개까지만 보이고 나머지는 [자세히 보기 (+N)]로 펼치며, 탭을 바꾸면 다시 접힌다', () => {
    const cups = Array.from({ length: 7 }, (_, i) => ({
      id: `cup-${i}`,
      title: `티밋컵 ${i + 1}회`,
      href: `/tournaments/cup-${i}`,
      sub: '',
      status: { label: '모집 중', badgeClass: 'tm-badge-blue' },
    }));
    render(<TeamDetailPageView model={model({ myLeagues: [league('lg-1', '가을 리그')], publicTournaments: publicTournaments(cups) })} />);
    // 첫 벌(데스크톱)만 본다.
    const section = within(firstTablist().closest('section')!);
    const desktopRows = () => section.queryAllByRole('link', { name: /티밋컵/ });

    fireEvent.click(section.getByRole('tab', { name: /대회/ }));
    expect(desktopRows()).toHaveLength(5);
    const more = section.getByRole('button', { name: '자세히 보기 (+2)' });
    expect(more).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(more);
    expect(desktopRows()).toHaveLength(7);
    expect(section.getByRole('button', { name: '접기' })).toHaveAttribute('aria-expanded', 'true');

    // 다른 탭에 다녀오면 다시 5개부터 보인다.
    fireEvent.click(section.getByRole('tab', { name: /리그/ }));
    expect(section.queryByRole('button', { name: /자세히 보기/ })).not.toBeInTheDocument();
    fireEvent.click(section.getByRole('tab', { name: /대회/ }));
    expect(desktopRows()).toHaveLength(5);
  });

  it('5개 이하면 [자세히 보기]를 두지 않는다', () => {
    render(<TeamDetailPageView model={model({ myLeagues: [league('lg-1', '가을 리그')] })} />);

    expect(screen.queryByRole('button', { name: /자세히 보기/ })).not.toBeInTheDocument();
  });

  it('목록 칸 폭을 화면에 묶어 긴 경기 이름이 상태 배지를 화면 밖으로 밀지 않는다', () => {
    // alpha 360px 실측: 칸 폭이 없으면 긴 대회 이름이 줄임표 없이 칸을 늘려 "진행중" 배지가 잘렸다.
    const css = readFileSync(resolve(process.cwd(), 'src/app/globals.css'), 'utf8');
    const list = css.match(/\.tm-team-participation-list\s*\{([^}]*)\}/)?.[1];
    const text = css.match(/\.tm-team-participation-text\s*\{([^}]*)\}/)?.[1];

    expect(list).toMatch(/grid-template-columns:\s*minmax\(0,\s*1fr\)/);
    expect(text).toMatch(/min-width:\s*0/);
  });

  it('하단 [컨택 | 가입 신청] 줄은 1:2 이고, 360px 이하에서도 세로로 쌓지 않고 컨택만 글자 폭으로 줄인다', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/app/globals.css'), 'utf8');
    const row = css.match(/\n\.tm-team-contact-row\s*\{([^}]*)\}/)?.[1];
    const narrow = css.match(/@media \(max-width: 360px\)\s*\{\s*\.tm-team-contact-row\s*\{([^}]*)\}/)?.[1];

    expect(row).toMatch(/grid-template-columns:\s*1fr 2fr/);
    expect(narrow).toMatch(/grid-template-columns:\s*auto minmax\(0,\s*1fr\)/);
  });

  it('불러오는 중인 탭은 개수 없이 보이고, 누르면 스켈레톤을 보인다', () => {
    render(<TeamDetailPageView model={model({ myLeaguesLoading: true })} />);

    const leagueTab = within(firstTablist()).getByRole('tab', { name: '리그' });
    fireEvent.click(leagueTab);
    expect(screen.getAllByLabelText('리그 불러오는 중').length).toBeGreaterThan(0);
  });

  it('통신 오류면(items가 비어 있어도) 탭을 감추지 않고 재시도를 보인다', () => {
    const onRetryMyLeagues = vi.fn();
    const onRetryTournaments = vi.fn();
    render(
      <TeamDetailPageView
        model={model({ myLeaguesError: true, onRetryMyLeagues, publicTournaments: publicTournaments([], { error: true, onRetry: onRetryTournaments }) })}
      />,
    );

    fireEvent.click(within(firstTablist()).getByRole('tab', { name: '리그' }));
    expect(screen.getAllByText('리그 정보를 불러오지 못했어요').length).toBeGreaterThan(0);
    fireEvent.click(screen.getAllByRole('button', { name: '다시 시도' })[0]);
    expect(onRetryMyLeagues).toHaveBeenCalledTimes(1);

    fireEvent.click(within(firstTablist()).getByRole('tab', { name: '대회' }));
    expect(screen.getAllByText('대회 정보를 불러오지 못했어요').length).toBeGreaterThan(0);
    fireEvent.click(screen.getAllByRole('button', { name: '다시 시도' })[0]);
    expect(onRetryTournaments).toHaveBeenCalledTimes(1);
  });

  it('팀원은 리그·대회 탭에서 신청 줄을 본다(공개 목록 대신) — 상태·선수 수·수정 안내는 둘째 줄이고 알약·버튼은 없다', () => {
    const entryRow = (key: string, kind: 'LEAGUE' | 'TOURNAMENT', title: string) => ({
      key,
      kind,
      title,
      href: `/tournaments/${key}`,
      statusLabel: '참가 확정',
      statusColor: 'var(--blue500)',
      badgeClass: 'tm-badge-blue',
      dateLabel: '9월 1일 (월) ~ 11월 30일 (일)',
      venue: '강서 체육공원',
      playerCount: 10,
      rosterNote: '수정 가능',
      rosterHref: `/tournaments/${key}/registrations/r/roster`,
      canEdit: true,
      ended: false,
    });
    render(
      <TeamDetailPageView
        model={model({
          myLeagues: [league('lg-public', '공개 리그')],
          competitionEntries: {
            rows: [entryRow('lg-1', 'LEAGUE', '가을 정규 리그'), entryRow('cup-1', 'TOURNAMENT', '성수 풋살컵')],
            viewerCanManageRoster: true,
            loading: false,
            error: false,
            onRetry: vi.fn(),
          },
        })}
      />,
    );

    const tablist = firstTablist();
    expect(within(tablist).getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['매치0', '리그1', '대회1']);
    const leagueRow = screen.getAllByRole('link', { name: /가을 정규 리그/ })[0];
    expect(leagueRow).toHaveAttribute('href', '/tournaments/lg-1');
    expect(leagueRow).toHaveTextContent('9월 1일 (월) ~ 11월 30일 (일) · 강서 체육공원');
    expect(leagueRow).toHaveTextContent('참가 확정 · 선수 10명 · 수정 가능');
    // 이 목록에는 명단 관리 버튼·안내가 없다(운영 메뉴로 따로 옮길 예정).
    expect(screen.queryByRole('link', { name: /참가 선수 관리/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/참가 선수 관리\]에서/)).not.toBeInTheDocument();
    // 팀원에게는 공개 리그 목록을 그리지 않는다 — 신청 줄이 같은 리그를 이미 담는다.
    expect(screen.queryByRole('link', { name: /공개 리그/ })).not.toBeInTheDocument();

    fireEvent.click(within(tablist).getByRole('tab', { name: /대회/ }));
    expect(screen.getAllByRole('link', { name: /성수 풋살컵/ })[0]).toHaveAttribute('href', '/tournaments/cup-1');
  });
});

/**
 * 팀 카드 밀도 (2026-09-07 alpha 실측 · 사용자 A안 확정).
 *
 * 카드 217px 중 맨 아래 49px(구분선 + 액션 행)이 '활동 일정'과 '가입 상태'를 담고 있었는데,
 * 상태 문구는 **50팀 중 50팀이 같은 값**('가입 가능')이었다. 머리말에도
 * "50팀 · 가입 가능 50" 이 이미 있어, 그 49px 은 정보량 0 이었다.
 *
 * 그래서 ① 가입 가능은 안 쓰고 예외만 배지로 알리고 ② 활동 일정은 있을 때만 한 줄로 쓴다.
 * 예전 액션 행은 `aria-hidden="true"` 라 스크린리더에는 아예 안 읽혔다 — 배지로 옮기며
 * 읽히게 되는 것도 함께 지킨다.
 */
describe('TeamListPageView — 팀 카드 밀도', () => {
  function listWith(overrides: Partial<TeamListViewModel['teams'][number]>) {
    const base = getTeamListViewModel();
    return {
      ...base,
      summary: { ...base.summary, total: 1, recruiting: 1 },
      teams: [{ ...base.teams[0], ...overrides }],
    } as TeamListViewModel;
  }

  it('구분선이 있던 액션 행 자체를 그리지 않는다', () => {
    const { container } = render(<TeamListPageView model={listWith({ status: 'open', statusLabel: '가입 가능' })} />);

    expect(container.querySelector('.tm-team-card-action-row')).toBeNull();
    expect(container.querySelector('.tm-team-card-action-status')).toBeNull();
  });

  it("가입 가능한 팀에는 상태 배지를 붙이지 않는다 — 목록에서 전부 같은 값이다", () => {
    render(<TeamListPageView model={listWith({ status: 'open', statusLabel: '가입 가능' })} />);

    expect(screen.queryByText('가입 가능')).not.toBeInTheDocument();
  });

  it('가입이 막힌 팀에만 상태 배지를 붙이고, 카드 오른쪽 위 모서리 칩이며 스크린리더에도 읽힌다', () => {
    const { container } = render(<TeamListPageView model={listWith({ status: 'closed', statusLabel: '모집 마감' })} />);

    const badge = container.querySelector('.tm-team-card-corner-badge');
    expect(badge).not.toBeNull();
    expect(badge!.textContent).toBe('모집 마감');
    // 칩은 이름 옆이 아니라 카드의 직접 자식(절대 위치)이고, 이름은 칩 자리를 비운다.
    expect(badge!.parentElement).toHaveClass('tm-team-card');
    expect(container.querySelector('.tm-team-card-name-with-badge')).not.toBeNull();
    // 예전 액션 행은 aria-hidden 이라 안 읽혔다. 배지에는 그 속성이 없어야 한다.
    expect(badge!.closest('[aria-hidden="true"]')).toBeNull();
    // 점·테두리 없이 글자만 쓴다.
    expect(badge!.querySelector('svg')).toBeNull();
  });

  it("활동 일정·소개가 없으면 '활동 일정 미정' 으로 채우지 않고, 줄도 두지 않는다", () => {
    const { container } = render(<TeamListPageView model={listWith({ next: '', intro: '' })} />);

    expect(screen.queryByText('활동 일정 미정')).not.toBeInTheDocument();
    // 빈 줄 자리를 남기면 정보가 위로 쏠리고 로고만 처져 보인다 — 줄을 빼고 카드 세로 가운데에 둔다(높이는 min-height).
    expect(container.querySelector('.tm-team-card-activity')).toBeNull();
    expect(container.querySelector('.tm-team-card-activity-slot')).toBeNull();
  });

  // G12(F96): 카드 마지막 자식에 FAB 몫 64px 를 비워 두면 소개·활동 줄이 없는 카드는 팀 이름이
  // 그만큼 좁아져 줄바꿈된다. 목록 아래 여백이 FAB 를 비키므로 카드 안에서는 비우지 않는다.
  it('팀 카드 안에 FAB 몫의 오른쪽 여백을 비워 두지 않는다', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/app/globals.css'), 'utf8');

    expect(css).not.toMatch(/\.tm-team-card[^{]*>\s*:last-child\s*\{[^}]*padding-right/);
  });

  it('둘째 줄은 종목 · 지역 · 성별 순이고, 남·여는 남성·여성으로 풀어 쓴다', () => {
    const { container, rerender } = render(<TeamListPageView model={listWith({ sport: '풋살', region: '서울 전체', genderRule: '남' })} />);
    const subLine = () => container.querySelector('.tm-team-card .tm-text-caption')?.textContent;

    expect(subLine()).toBe('풋살 · 서울 전체 · 남성');
    rerender(<TeamListPageView model={listWith({ sport: '풋살', region: '서울 전체', genderRule: '여' })} />);
    expect(subLine()).toBe('풋살 · 서울 전체 · 여성');
    rerender(<TeamListPageView model={listWith({ sport: '풋살', region: '서울 전체', genderRule: '성별 무관' })} />);
    expect(subLine()).toBe('풋살 · 서울 전체 · 성별 무관');
    rerender(<TeamListPageView model={listWith({ sport: '풋살', region: '서울 전체', genderRule: '' })} />);
    expect(subLine()).toBe('풋살 · 서울 전체');
  });

  it('정보 줄에 인원 · 수준을 보여 준다', () => {
    const { container } = render(<TeamListPageView model={listWith({ members: 9, capacity: 24, level: '초보-중수', recentMatchCount: 66 })} />);

    const meta = container.querySelector('.tm-team-card-meta')!;
    expect(meta.textContent).toContain('9/24명');
    expect(meta.textContent).toContain('초보-중수');
    expect(meta.textContent).not.toContain('최근 3개월');
    // 아이콘은 장식 — 스크린리더는 글자만 읽는다.
    meta.querySelectorAll('svg').forEach((icon) => expect(icon).toHaveAttribute('aria-hidden', 'true'));
  });

  it('목표 인원이 없으면 현재 인원만 보여 준다', () => {
    const { container } = render(<TeamListPageView model={listWith({ members: 3, capacity: 0 })} />);

    expect(container.querySelector('.tm-team-card-meta')!.textContent).toContain('3명');
    expect(container.querySelector('.tm-team-card-meta')!.textContent).not.toContain('/');
  });

  it('수준이 정해지지 않은 팀은 수준 칸을 뺀다', () => {
    const { container } = render(<TeamListPageView model={listWith({ level: '' })} />);

    expect(container.querySelector('.tm-team-card-meta-level')).toBeNull();
  });

  it('수준이 길어도 인원을 지킨다 — 줄어드는 칸은 수준 하나이고 말줄임한다', () => {
    // 수준은 서버 자유 텍스트라 길이가 보장되지 않는다. 한 줄(nowrap)을 지켜야 카드 높이가 같다.
    const css = readFileSync(resolve(process.cwd(), 'src/app/globals.css'), 'utf8');
    const item = css.match(/\.tm-team-card-meta-item\s*\{([^}]*)\}/)?.[1];
    const level = css.match(/\.tm-team-card-meta-level\s*\{([^}]*)\}/)?.[1];
    const text = css.match(/\.tm-team-card-meta-text\s*\{([^}]*)\}/)?.[1];
    const meta = css.match(/\.tm-team-card-meta\s*\{([^}]*)\}/)?.[1];

    expect(meta).toMatch(/white-space:\s*nowrap/);
    expect(item).toMatch(/flex:\s*none/);
    expect(level).toMatch(/flex:\s*0\s+1\s+auto/);
    expect(level).toMatch(/min-width:\s*0/);
    expect(text).toMatch(/text-overflow:\s*ellipsis/);
  });

  it('소개·일정이 없는 카드도 높이를 지키고 내용은 세로 가운데에 놓인다', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/app/globals.css'), 'utf8');
    const compact = css.match(/\.tm-team-card-compact\s*\{([^}]*)\}/)?.[1];
    const centered = css.match(/\.tm-team-card-centered\s*\{([^}]*)\}/)?.[1];

    expect(compact).toMatch(/min-height:\s*var\(--tm-team-card-height\)/);
    expect(centered).toMatch(/display:\s*flex/);
    expect(centered).toMatch(/align-items:\s*center/);
    expect(centered).toMatch(/position:\s*relative/);
    expect(css).not.toMatch(/\.tm-team-card-activity-slot/);
  });

  it('소개가 없으면 지역·종목을 문장으로 되풀이하지 않는다', () => {
    // 예전 폴백 `{지역}에서 활동하는 {종목} 팀이에요.` 는 바로 윗줄(`풋살 · 서울 전체 · 4/24명`)
    // 과 같은 말이라 정보가 되지 않았다. alpha 50팀 중 25팀이 그 문장을 보여주고 있었다.
    render(<TeamListPageView model={listWith({ intro: '', next: '' })} />);

    expect(screen.queryByText(/에서 활동하는 .+ 팀이에요\./)).not.toBeInTheDocument();
  });

  it('활동 일정이 없고 소개가 있으면 소개를 한 줄로 쓴다', () => {
    const { container } = render(<TeamListPageView model={listWith({ intro: '매주 토요일에 모여요', next: '' })} />);

    expect(container.querySelector('.tm-team-card-activity')?.textContent).toBe('매주 토요일에 모여요');
  });

  it('활동 일정이 있으면 그대로 한 줄로 쓴다', () => {
    const { container } = render(<TeamListPageView model={listWith({ next: '매일 · 저녁 · 실력 중심' })} />);

    expect(container.querySelector('.tm-team-card-activity')?.textContent).toBe('매일 · 저녁 · 실력 중심');
  });
});

describe('TeamDetailPageView — 헤더·가입 조건 모양', () => {
  it('상단 작은 바(모바일 축소 헤더)는 더 이상 없다 — 탭 막대가 모든 화면에서 상단바 아래에 붙는다', () => {
    const base = getTeamDetailViewModel('default');
    const { container } = render(<TeamDetailPageView model={base} />);
    expect(container.querySelector('.tm-team-compact-bar')).toBeNull();
  });

  it('가입 조건 줄 구분선은 --border-strong 이다 — grey100·grey200 은 흰 바탕에서 옅었다', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/app/globals.css'), 'utf8');
    const divider = css.match(/\.tm-team-kv-row \+ \.tm-team-kv-row\s*\{([^}]*)\}/)?.[1];

    expect(divider).toMatch(/border-top:\s*1px solid var\(--border-strong\)/);
  });
});

describe('TeamDetailPageView — 가입 신청 공유하기 버튼', () => {
  it('배너 오른쪽 위 공유 버튼은 「가입 신청 공유하기」라는 이름이고, 눌러야 하는 정보는 3점 공유 아이콘으로 그린다', () => {
    const base = getTeamDetailViewModel('default');
    const { container } = render(<TeamDetailPageView model={base} />);
    const button = container.querySelector<HTMLElement>('.tm-team-profile-share')!;

    expect(button).toHaveAttribute('aria-label', '가입 신청 공유하기');
    expect(button).toHaveAttribute('title', '가입 신청 공유하기');
    // 점 3개를 잇는 공유 아이콘 — 예전 "새 창 열기" 상자 화살표(path 3개)가 아니다.
    expect(button.querySelectorAll('svg circle')).toHaveLength(3);
  });

  it('누르면 「가입 신청 링크를 복사했어요」를 안내하고, 안내는 하단에 뜨는 알림(role=status)이다', async () => {
    const onShare = vi.fn().mockResolvedValue(undefined);
    const base = getTeamDetailViewModel('default');
    const { container } = render(<TeamDetailPageView model={{ ...base, onShare }} />);

    fireEvent.click(container.querySelector<HTMLElement>('.tm-team-profile-share')!);

    await waitFor(() => expect(onShare).toHaveBeenCalledTimes(1));
    const notices = await screen.findAllByRole('status');
    expect(notices.some((n) => n.textContent === '가입 신청 링크를 복사했어요')).toBe(true);
  });

  it.each([
    ['shared', '가입 신청 링크를 공유했어요'],
    ['copied', '가입 신청 링크를 복사했어요'],
  ] as const)('공유 결과가 %s 이면 「%s」 라고 알린다', async (result, text) => {
    const onShare = vi.fn().mockResolvedValue(result);
    const base = getTeamDetailViewModel('default');
    const { container } = render(<TeamDetailPageView model={{ ...base, onShare }} />);

    fireEvent.click(container.querySelector<HTMLElement>('.tm-team-profile-share')!);

    const notices = await screen.findAllByRole('status');
    expect(notices.some((n) => n.textContent === text)).toBe(true);
  });

  it('공유창을 닫으면(cancelled) 아무 안내도 띄우지 않고, 다시 누를 수 있다', async () => {
    const onShare = vi.fn().mockResolvedValue('cancelled');
    const base = getTeamDetailViewModel('default');
    const { container } = render(<TeamDetailPageView model={{ ...base, onShare }} />);
    const button = container.querySelector<HTMLElement>('.tm-team-profile-share')!;

    fireEvent.click(button);
    await waitFor(() => expect(onShare).toHaveBeenCalledTimes(1));
    await act(async () => { await Promise.resolve(); });
    expect(container.querySelector('.tm-team-hero-message')).toBeNull();

    fireEvent.click(button);
    await waitFor(() => expect(onShare).toHaveBeenCalledTimes(2));
  });

  it('안내는 검정 알약으로 하단에 고정되고, 하단 CTA 줄 안에서는 그 줄 바로 위에 뜬다', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/app/globals.css'), 'utf8');
    const toast = css.match(/\n\.tm-team-hero-message\s*\{([^}]*)\}/)?.[1];
    const inCta = css.match(/\.tm-fixed-cta \.tm-team-hero-message\s*\{([^}]*)\}/)?.[1];

    expect(toast).toMatch(/position:\s*fixed/);
    expect(toast).toMatch(/background:\s*var\(--static-ink\)/);
    expect(toast).toMatch(/color:\s*var\(--static-white\)/);
    expect(toast).not.toMatch(/transform:/);
    expect(inCta).toMatch(/bottom:\s*calc\(100% \+/);
  });
});
