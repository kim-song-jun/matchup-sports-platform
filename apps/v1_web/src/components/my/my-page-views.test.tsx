import type { ReactElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render as rtlRender, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { myHomeModel, settingsModel } from './my.view-model';
import { MyHomePageView } from './my-home-view';
import { SettingsPageView } from './settings-page-view';
import { LegalPageView } from './legal-page-view';
import { MyInvitationsPageView } from './my-invitations-page-view';
import { MyJoinApplicationsPageView } from './my-join-applications-page-view';
import { MyMatchesPageView } from './my-matches-page-view';
import { MyTeamsPageView } from './my-teams-page-view';
import type {
  MyHomeViewModel,
  MyInvitationsViewModel,
  MyJoinApplicationItem,
  MyJoinApplicationsViewModel,
  MyMatchesViewModel,
  MyTeam,
  MyTeamsViewModel,
} from './my.types';

vi.mock('next/navigation', () => ({
  usePathname: () => '/my/invitations',
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
  }),
  useSearchParams: () => new URLSearchParams(),
}));

// 후기 카드는 자기 조회를 따로 하는 별개의 카드다 — 배너 자리를 보는 이 파일에서는 네트워크를 타지 않게 비운다.
vi.mock('@/components/tournaments/pending-review-card', () => ({ PendingReviewsCard: () => null }));

function render(ui: ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });

  return rtlRender(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

function baseModel(overrides: Partial<MyInvitationsViewModel> = {}): MyInvitationsViewModel {
  return {
    invitations: [],
    error: false,
    onAccept: vi.fn(),
    onDecline: vi.fn(),
    onRetry: vi.fn(),
    ...overrides,
  };
}

describe('MyInvitationsPageView — 받은 초대 아이템별 처리 상태', () => {
  it('처리 중인 초대 카드만 버튼이 비활성화되고 "처리 중…" 문구가 뜬다 (전역 잠금 회귀 방지)', () => {
    const onAccept = vi.fn();
    const model = baseModel({
      invitations: [
        {
          invitationId: 'inv-a',
          teamId: 'team-a',
          teamName: '성수 러너스 FC',
          logoUrl: null,
          invitedByName: '김도윤',
          message: null,
          dateLabel: '7월 1일',
          actionPending: true,
          actionError: null,
        },
        {
          invitationId: 'inv-b',
          teamId: 'team-b',
          teamName: '마포 농구 클럽',
          logoUrl: null,
          invitedByName: '박서준',
          message: null,
          dateLabel: '7월 2일',
          actionPending: false,
          actionError: null,
        },
      ],
      onAccept,
    });

    render(<MyInvitationsPageView model={model} />);

    expect(screen.getByText('처리 중…')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '성수 러너스 FC 초대 수락' })).toBeDisabled();

    // 처리 중이 아닌 다른 카드의 버튼은 여전히 눌러야 한다 — 전역 boolean이면 여기도 잠겨서 실패한다.
    const activeAcceptButton = screen.getByRole('button', { name: '마포 농구 클럽 초대 수락' });
    expect(activeAcceptButton).not.toBeDisabled();

    fireEvent.click(activeAcceptButton);
    expect(onAccept).toHaveBeenCalledWith('inv-b');
  });

  it('받은 초대가 없으면 한 줄 설명과 팀 둘러보기 버튼 하나만 보인다', () => {
    render(<MyInvitationsPageView model={baseModel()} />);

    expect(screen.getByText('받은 초대가 없어요')).toBeInTheDocument();
    expect(screen.getByText('초대를 받으면 여기에 떠요.')).toBeInTheDocument();
    // 버튼이 이미 말하는 "팀을 둘러볼 수 있어요"는 문장으로 되풀이하지 않는다.
    expect(screen.queryByText(/먼저 팀을 둘러볼 수도 있어요/)).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: '팀 둘러보기' })).toHaveAttribute('href', '/teams');
  });

  it('조회 실패 시 에러+재시도 UI를 보여준다', () => {
    const onRetry = vi.fn();
    const model = baseModel({ error: true, onRetry });

    render(<MyInvitationsPageView model={model} />);

    // 2026-09-04 감사: 오류를 EmptyState(회색 인박스, role 없음)로 그리던 것을 ErrorState 로 바꿨다 —
    // 스크린리더가 오류로 읽도록 role="alert" 를 함께 못박는다.
    expect(screen.getByRole('alert')).toHaveTextContent('초대 목록을 불러오지 못했어요');
    fireEvent.click(screen.getByRole('button', { name: '다시 불러오기' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});

describe('MyJoinApplicationsPageView — 보낸 가입 신청 상태 표시', () => {
  function joinApplication(overrides: Partial<MyJoinApplicationItem> = {}): MyJoinApplicationItem {
    return {
      applicationId: 'app-a',
      teamId: 'team-a',
      teamName: '성수 러너스 FC',
      logoUrl: null,
      status: 'requested',
      statusLabel: '승인 대기',
      statusTone: 'pending',
      statusHint: '팀장·매니저가 확인하고 있어요. 승인되면 알림으로 알려드릴게요.',
      message: null,
      dateLabel: '7월 1일',
      actionPending: false,
      ...overrides,
    };
  }

  function applicationsModel(
    overrides: Partial<MyJoinApplicationsViewModel> = {},
  ): MyJoinApplicationsViewModel {
    return {
      applications: [],
      loading: false,
      error: false,
      onWithdraw: vi.fn(),
      onRetry: vi.fn(),
      ...overrides,
    };
  }

  it('보낸 신청이 없으면 한 줄 설명과 팀 둘러보기 버튼만 보인다', () => {
    render(<MyJoinApplicationsPageView model={applicationsModel()} />);

    expect(screen.getByText('보낸 가입 신청이 없어요')).toBeInTheDocument();
    expect(screen.getByText('신청하면 여기서 진행을 봐요.')).toBeInTheDocument();
    expect(screen.queryByText(/진행 상태를 여기에서 확인할 수 있어요/)).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: '팀 둘러보기' })).toHaveAttribute('href', '/teams');
  });

  it('승인 대기 건에만 취소 버튼이 붙고, 처리된 건은 결과만 보여준다', () => {
    const onWithdraw = vi.fn();
    const model = applicationsModel({
      applications: [
        joinApplication(),
        joinApplication({
          applicationId: 'app-b',
          teamId: 'team-b',
          teamName: '마포 농구 클럽',
          status: 'rejected',
          statusLabel: '거절됨',
          statusTone: 'rejected',
          statusHint: '이번에는 승인되지 않았어요. 다시 신청할 수 있어요.',
        }),
      ],
      onWithdraw,
    });

    render(<MyJoinApplicationsPageView model={model} />);

    // 상태는 색이 아니라 텍스트로도 구분돼야 한다(색만으로 정보 전달 금지).
    expect(screen.getByText('승인 대기')).toBeInTheDocument();
    expect(screen.getByText('거절됨')).toBeInTheDocument();
    expect(screen.getByText('이번에는 승인되지 않았어요. 다시 신청할 수 있어요.')).toBeInTheDocument();

    // 이미 처리된 신청은 취소할 수 없다 — 버튼 자체가 없어야 한다.
    expect(screen.queryByRole('button', { name: '마포 농구 클럽 가입 신청 취소' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '성수 러너스 FC 가입 신청 취소' }));
    expect(onWithdraw).toHaveBeenCalledWith('app-a');
  });

  it('취소 처리 중인 카드의 버튼만 비활성화된다', () => {
    const model = applicationsModel({
      applications: [
        joinApplication({ actionPending: true }),
        joinApplication({ applicationId: 'app-b', teamId: 'team-b', teamName: '마포 농구 클럽' }),
      ],
    });

    render(<MyJoinApplicationsPageView model={model} />);

    expect(screen.getByRole('button', { name: '성수 러너스 FC 가입 신청 취소' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '마포 농구 클럽 가입 신청 취소' })).not.toBeDisabled();
  });

  it('팀 링크는 꼬리 없는 팀 상세 주소다', () => {
    const model = applicationsModel({ applications: [joinApplication()] });

    render(<MyJoinApplicationsPageView model={model} />);

    expect(screen.getByRole('link', { name: '성수 러너스 FC' })).toHaveAttribute(
      'href',
      '/teams/team-a',
    );
  });
});

describe('MyMatchesPageView', () => {
  function matchesModel(overrides: Partial<MyMatchesViewModel> = {}): MyMatchesViewModel {
    return {
      mode: 'created',
      typeFilter: 'all',
      filters: [
        { key: 'all', label: '전체', href: '/my/matches/created' },
        { key: 'personal', label: '개인 매치', href: '/my/matches/created?type=personal' },
        { key: 'team', label: '팀 매치', href: '/my/matches/created?type=team' },
      ],
      summary: [],
      matches: [],
      emptyState: {
        title: '만든 매치가 없어요',
        sub: '개인 또는 팀 매치를 만들면 여기에 표시돼요.',
        cta: '개인 매치 만들기',
        ctaHref: '/matches/new/sport',
        ctaTracking: {},
      },
      loading: false,
      error: false,
      onRetry: vi.fn(),
      ...overrides,
    };
  }

  it('긴 팀명과 매치명에 모바일 폭 축소용 구조를 유지한다', () => {
    const title = '성수동우리동네오래된축구회최강연합팀정기토요일저녁팀매치';
    const contextLabel = '성수동우리동네오래된축구회최강연합팀';
    const { container } = render(<MyMatchesPageView model={matchesModel({
      mode: 'joined',
      matches: [{
        id: 'team-match-long-copy',
        kind: 'team',
        kindLabel: '팀 매치',
        contextLabel,
        startsAt: '2026-10-03T20:00:00.000Z',
        title,
        meta: '2026. 10. 03. 토요일 오후 8:00 · 서울특별시성동구성수이로긴주소축구장',
        status: 'approved',
        statusLabel: '상대팀 확정',
        note: '완료된 팀 경기예요.',
        href: '/team-matches/team-match-long-copy',
      }],
    })} />);

    expect(container.querySelector('.tm-my-matches-desktop')).not.toBeNull();
    expect(screen.getByText(title)).toHaveClass('tm-my-card-title');
    expect(screen.getByText(contextLabel)).toHaveClass('tm-my-card-context-label');
    expect(container.querySelector('.tm-my-card-copy')).not.toBeNull();
    expect(container.querySelector('.tm-my-card-status')).not.toBeNull();
  });
});

describe('MyTeamsPageView', () => {
  function team(overrides: Partial<MyTeam> = {}): MyTeam {
    return {
      id: 'team-1',
      name: '성수 FC',
      logoUrl: null,
      sport: '풋살',
      region: '성동구',
      role: 'member',
      roleLabel: '멤버',
      members: 12,
      manner: '4.5',
      description: '',
      ...overrides,
    };
  }

  it('팀 카드는 꼬리 없는 팀 상세 주소로 간다', () => {
    render(<MyTeamsPageView model={{ teams: [team()], summary: [] }} />);

    expect(screen.getByRole('link', { name: /성수 FC/ })).toHaveAttribute('href', '/teams/team-1');
  });

  it('팀 카드는 역할 칩이 이미 말하는 할 수 있는 일을 문장으로 되풀이하지 않는다', () => {
    render(<MyTeamsPageView model={{
      teams: [team({ role: 'owner', roleLabel: '팀장' }), team({ id: 'team-2', name: '마포 FC' })],
      summary: [],
    }} />);

    expect(screen.getByText('팀장')).toBeInTheDocument();
    expect(screen.getByText('멤버')).toBeInTheDocument();
    expect(screen.queryByText(/팀매치/)).not.toBeInTheDocument();
    // 카드 글자는 이름·역할·종목/지역/인원 두 줄뿐이다.
    const cards = screen.getAllByRole('link', { name: /FC/ });
    expect(cards).toHaveLength(2);
    expect(cards[0].querySelectorAll('.tm-text-caption')).toHaveLength(1);
  });

  describe('카드 아래 「내 기록」 한 줄 (2026-12-21)', () => {
    const records = (overrides: Partial<NonNullable<MyTeamsViewModel['records']>> = {}): MyTeamsViewModel['records'] => ({
      loading: false,
      userId: 'me-1',
      byTeamId: new Map([['team-1', { appearances: 12, goals: 5, assists: 3 }]]),
      ...overrides,
    });

    it('경기 수·골·도움을 한 줄로 보이고, 누르면 이 팀으로 좁힌 활동 기록이 열린다', () => {
      render(<MyTeamsPageView model={{ teams: [team()], summary: [], records: records() }} />);

      const strip = screen.getByRole('link', { name: /내 기록: 12경기, 5골, 3도움/ });
      expect(strip).toHaveAttribute('href', '/users/me-1/records?teamId=team-1');
      expect(strip).toHaveTextContent('내 기록12경기 · 5골 · 3도움');
      // 팀 카드 자체는 그대로 팀 상세로 간다 — 줄이 카드 링크 안에 들어 있지 않다.
      expect(screen.getByRole('link', { name: /성수 FC/ })).toHaveAttribute('href', '/teams/team-1');
      expect(screen.getByRole('link', { name: /성수 FC/ })).not.toContainElement(strip);
    });

    it('아직 뛴 공식 경기가 없으면 갈 곳이 없으므로 링크 없이 문구만 둔다', () => {
      render(<MyTeamsPageView model={{ teams: [team()], summary: [], records: records({ byTeamId: new Map() }) }} />);

      expect(screen.getByText('아직 뛴 공식 경기가 없어요')).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /내 기록/ })).not.toBeInTheDocument();
    });

    it('받는 중에는 줄 높이만큼 자리를 잡고, 조회가 실패하면(records 없음) 줄을 그리지 않는다', () => {
      const { container, rerender } = render(<MyTeamsPageView model={{ teams: [team()], summary: [], records: records({ loading: true }) }} />);
      expect(container.querySelector('.tm-my-team-record-skeleton')).not.toBeNull();
      expect(screen.queryByText('내 기록')).not.toBeInTheDocument();

      rerender(<MyTeamsPageView model={{ teams: [team()], summary: [], records: null }} />);
      expect(container.querySelector('.tm-my-team-record-skeleton')).toBeNull();
      expect(screen.queryByText('내 기록')).not.toBeInTheDocument();
    });

    // 스켈레톤 div 가 빈 기록 줄 div 로 같은 노드를 재사용하면, 펄스 애니메이션이 빠지는 순간 Chrome 이 줄 전체를 이동으로 센다(alpha /my/teams CLS 0.12).
    it('받는 중 스켈레톤 노드를 빈 기록 줄로 재사용하지 않고 새로 만든다', () => {
      const empty = { byTeamId: new Map<string, { appearances: number; goals: number; assists: number }>() };
      const { container, rerender } = render(<MyTeamsPageView model={{ teams: [team()], summary: [], records: records({ ...empty, loading: true }) }} />);
      const skeleton = container.querySelector('.tm-my-team-record-skeleton')!;

      rerender(<MyTeamsPageView model={{ teams: [team()], summary: [], records: records({ ...empty, loading: false }) }} />);

      const line = container.querySelector('.tm-my-team-record')!;
      expect(line).toHaveTextContent('아직 뛴 공식 경기가 없어요');
      expect(line).not.toBe(skeleton);
      expect(skeleton.isConnected).toBe(false);
    });
  });
});


describe('설정의 로그아웃 진입점', () => {
  it('계정 설정은 로그아웃 버튼을 하나만 보여준다', () => {
    render(<SettingsPageView model={settingsModel} />);
    expect(screen.getAllByRole('button', { name: '로그아웃' })).toHaveLength(1);
  });
});

describe('설정의 채팅 차단 관리 진입 경로', () => {
  it('앱 메뉴에서 알림 설정 바로 다음 줄이 채팅 차단 관리 화면으로 간다', () => {
    render(<SettingsPageView model={settingsModel} />);
    const row = screen.getByRole('link', { name: /^채팅 차단 관리/ });
    expect(row).toHaveAttribute('href', '/my/settings/chat-blocks');
    expect(row.textContent).toBe('채팅 차단 관리');
    const rows = Array.from(row.closest('section')?.querySelectorAll('a.tm-my-menu-row') ?? []);
    const notifications = screen.getByRole('link', { name: /^알림 설정/ });
    expect(rows.indexOf(row)).toBe(rows.indexOf(notifications) + 1);
    // The icon comes from the map, not a bare name: an unmapped name would draw its text.
    expect(row.querySelector('.tm-my-menu-icon svg')).not.toBeNull();
  });
});

describe('설정의 로그인 방법 진입 경로', () => {
  it('계정 메뉴의 첫 줄이 로그인 방법 화면으로 간다', () => {
    render(<SettingsPageView model={settingsModel} />);
    const row = screen.getByRole('link', { name: /^로그인 방법/ });
    expect(row).toHaveAttribute('href', '/my/settings/login-methods');
    expect(row.textContent).toBe('로그인 방법');
    expect(row.closest('section')?.querySelector('a.tm-my-menu-row')).toBe(row);
  });
});

describe('설정의 로그인 기기 진입 경로', () => {
  it('계정 메뉴에서 로그인 방법 바로 다음 줄이 로그인 기기 화면으로 간다', () => {
    render(<SettingsPageView model={settingsModel} />);
    const row = screen.getByRole('link', { name: /^로그인 기기/ });
    expect(row).toHaveAttribute('href', '/my/settings/devices');
    expect(row.textContent).toBe('로그인 기기');
    // 만료 장치가 없는 "새로 생겼어요" 표시는 두지 않는다.
    expect(row).not.toHaveTextContent('새로 생겼어요');
    const rows = Array.from(row.closest('section')?.querySelectorAll('a.tm-my-menu-row') ?? []);
    expect(rows.indexOf(row)).toBe(1);
  });
});

describe('설정의 비밀번호·약관 진입 경로', () => {
  it('비밀번호 변경은 본인인증 재설정 화면에 꼬리 없이 연결한다', () => {
    render(<SettingsPageView model={{ ...settingsModel, account: {
      loginMethod: '이메일', email: 'fixture@teameet.test', phone: '01012345678',
      phoneVerified: true, password: '설정됨', canRequestPasswordChange: true,
    } }} />);
    expect(screen.getByRole('link', { name: '비밀번호 변경' })).toHaveAttribute(
      'href', '/auth/find-account?mode=reset-password',
    );
  });
  it('약관 3종은 각각 꼬리 없는 약관 문서 주소로 간다', () => {
    render(<LegalPageView model={settingsModel} />);
    [['terms', '이용약관'], ['privacy', '개인정보 처리방침'], ['location', '위치기반 서비스 약관']].forEach(([document, label]) => {
      expect(screen.getByRole('link', { name: new RegExp(`^${label}`) })).toHaveAttribute(
        'href', `/terms?document=${document}`,
      );
    });
  });
  it('약관 목록은 이름과 시행일만 보여주고 이름을 되풀이하는 설명 줄은 두지 않는다', () => {
    render(<LegalPageView model={settingsModel} />);
    expect(screen.getByRole('link', { name: /^이용약관/ }).textContent).toBe('이용약관2026.05');
    expect(screen.getByRole('link', { name: /^개인정보 처리방침/ }).textContent).toBe('개인정보 처리방침2026.05');
    expect(screen.getByRole('link', { name: /^위치기반 서비스 약관/ }).textContent).toBe('위치기반 서비스 약관선택');
  });
  it('설정 메뉴 행은 이름을 되풀이하는 설명 줄 없이 한 줄 행으로 그린다', () => {
    const { container } = render(<SettingsPageView model={settingsModel} />);
    const labels = ['로그인 방법', '로그인 기기', '위치 및 활동 지역', '알림 설정', '화면 테마', '경기 기록 공개', '대회 기록 실명 표시', '선수 카드 설정'];
    for (const label of labels) {
      const row = screen.getByRole('link', { name: new RegExp(`^${label}$`) });
      expect(row.textContent).toBe(label);
      expect(row).toHaveClass('tm-my-menu-row-single');
    }
    // 설명이 남아 있는 행(약관 및 정책·회원 탈퇴)은 단일 행 높이를 받지 않는다.
    expect(container.querySelector('a.tm-my-menu-row:not(.tm-my-menu-row-single)')).not.toBeNull();
  });
});

describe('MyHomePageView — 이메일 인증 배너 자리', () => {
  const homeModel = (overrides: Partial<MyHomeViewModel> = {}): MyHomeViewModel => ({
    ...myHomeModel,
    ...overrides,
  });

  it('권유 대상이면 배너가 화면 맨 위, 두 열 레이아웃 바로 앞에 놓이고 모바일에서 카드보다 앞서게 하는 표식을 단다', () => {
    window.localStorage.clear();
    const { container } = render(<MyHomePageView model={homeModel({ emailVerifyNudgeUserId: 'user-1' })} />);

    const shell = container.querySelector('.tm-my-home-shell');
    const banner = screen.getByText('이메일 인증을 마치면 비밀번호를 잊어도 찾을 수 있어요.').closest('.tm-action-banner');
    expect(banner).toHaveClass('tm-my-top-notice');
    // 배너 앞에 올 수 있는 것은 자리를 차지하지 않는 고정 토스트뿐이다.
    const ahead = Array.from(shell?.children ?? []).slice(0, Array.from(shell?.children ?? []).indexOf(banner as Element));
    expect(ahead.every((node) => node.classList.contains('tm-native-toast-stack'))).toBe(true);
    expect(banner?.nextElementSibling).toHaveClass('tm-my-desktop-layout');
  });

  it('대상이 아니면 배너 없이 두 열 레이아웃이 맨 위다', () => {
    const { container } = render(<MyHomePageView model={homeModel()} />);

    expect(container.querySelector('.tm-action-banner')).toBeNull();
    expect(container.querySelector('.tm-my-home-shell')?.firstElementChild).toHaveClass('tm-my-desktop-layout');
  });
});
