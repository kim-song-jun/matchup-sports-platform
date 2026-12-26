import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NotificationSettingsPageClient } from './notification-settings-page-client';
import { useV1PushRegistration } from '@/hooks/use-v1-push-registration';

const hooks = vi.hoisted(() => ({
  settings: vi.fn(),
  updateSettings: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  // U37: useShellOverride(shell-override.ts)가 usePathname을 쓴다 — 셸 승격 전엔 이 화면이
  // 직접 AppChrome을 렌더해 필요 없었지만, 이제 desktopHead override 배관에 필요하다.
  usePathname: () => '/my/settings/notifications',
}));

vi.mock('@/hooks/use-v1-api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/hooks/use-v1-api')>();
  return {
    ...actual,
  };
});
vi.mock('@/hooks/use-v1-app-shell', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/hooks/use-v1-app-shell')>();
  return {
    ...actual,
    useV1Settings: hooks.settings,
    useV1UpdateSettings: hooks.updateSettings,
  };
});

vi.mock('@/hooks/use-v1-push-registration', () => ({
  useV1PushRegistration: vi.fn(),
}));

function renderWithClient(ui: ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  const view = render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
  return {
    ...view,
    rerenderWithClient(nextUi: ReactElement) {
      view.rerender(<QueryClientProvider client={queryClient}>{nextUi}</QueryClientProvider>);
    },
  };
}

describe('NotificationSettingsPageClient push toggle', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    delete window.TeameetNative;
    hooks.settings.mockReturnValue({
      data: {
        notifications: {
          activityEnabled: true,
          matchEnabled: true,
          teamEnabled: true,
          teamMatchEnabled: true,
          chatEnabled: true,
          noticeEnabled: true,
          marketingEnabled: false,
        },
        marketingConsent: { marketingEnabled: false, consentedAt: null, source: null, nextReconfirmDueAt: null },
        alimtalk: { available: false, maskedPhone: null, hasPushDevice: false },
      },
      isError: false,
      refetch: vi.fn(),
    });
    hooks.updateSettings.mockReturnValue({ mutate: vi.fn(), isPending: false });
  });

  it('subscribes to push notifications when the toggle is turned on', async () => {
    const subscribe = vi.fn().mockResolvedValue(true);
    vi.mocked(useV1PushRegistration).mockReturnValue({
      subscribe,
      unsubscribe: vi.fn(),
      permission: 'default',
      isSubscribed: false,
      isSubscriptionKnown: true,
      isPending: false,
    });
    const user = userEvent.setup();
    renderWithClient(<NotificationSettingsPageClient />);

    await user.click(screen.getByRole('switch', { name: '푸시 알림 받기' }));

    expect(subscribe).toHaveBeenCalled();
    expect(screen.queryByText('푸시 알림을 켜지 못했어요')).not.toBeInTheDocument();
  });

  it('구독에 실패하면 조용히 넘어가지 않고 이유를 화면에 알린다 (서버 VAPID 미설정 등)', async () => {
    // 서버가 VAPID 공개키를 못 주면 subscribe()가 false를 반환한다 — 예전에는 토글이 OFF로
    // 남기만 해서 사용자가 원인을 알 수 없었다.
    vi.stubGlobal('Notification', { permission: 'granted' });
    vi.mocked(useV1PushRegistration).mockReturnValue({
      subscribe: vi.fn().mockResolvedValue(false),
      unsubscribe: vi.fn(),
      permission: 'default',
      isSubscribed: false,
      isSubscriptionKnown: true,
      isPending: false,
    });
    const user = userEvent.setup();
    renderWithClient(<NotificationSettingsPageClient />);

    await user.click(screen.getByRole('switch', { name: '푸시 알림 받기' }));

    expect(await screen.findByText('푸시 알림을 켜지 못했어요')).toBeInTheDocument();
    expect(screen.getByText(/지금은 푸시 알림을 켤 수 없어요/)).toBeInTheDocument();
  });

  it('권한 팝업에서 차단하면 차단 해제 방법을 안내한다', async () => {
    // 팝업 결과는 클릭 시점 렌더의 permission('default')에 반영돼 있지 않으므로,
    // 실패 안내는 갱신된 실제 권한을 읽어 분기해야 한다.
    vi.stubGlobal('Notification', { permission: 'denied' });
    vi.mocked(useV1PushRegistration).mockReturnValue({
      subscribe: vi.fn().mockResolvedValue(false),
      unsubscribe: vi.fn(),
      permission: 'default',
      isSubscribed: false,
      isSubscriptionKnown: true,
      isPending: false,
    });
    const user = userEvent.setup();
    renderWithClient(<NotificationSettingsPageClient />);

    await user.click(screen.getByRole('switch', { name: '푸시 알림 받기' }));

    expect(await screen.findByText(/알림 설정에서 허용한 뒤 다시 시도/)).toBeInTheDocument();
  });

  it('unsubscribes from push notifications when the toggle is turned off', async () => {
    const unsubscribe = vi.fn();
    vi.mocked(useV1PushRegistration).mockReturnValue({
      subscribe: vi.fn(),
      unsubscribe,
      permission: 'granted',
      isSubscribed: true,
      isSubscriptionKnown: true,
      isPending: false,
    });
    const user = userEvent.setup();
    renderWithClient(<NotificationSettingsPageClient />);

    await user.click(screen.getByRole('switch', { name: '푸시 알림 받기' }));

    expect(unsubscribe).toHaveBeenCalled();
  });

  it('disables the single device control when browser permission is denied', async () => {
    const subscribe = vi.fn();
    vi.mocked(useV1PushRegistration).mockReturnValue({
      subscribe,
      unsubscribe: vi.fn(),
      permission: 'denied',
      isSubscribed: false,
      isSubscriptionKnown: true,
      isPending: false,
    });
    const user = userEvent.setup();
    renderWithClient(<NotificationSettingsPageClient />);

    const toggle = screen.getByRole('switch', { name: '푸시 알림 받기' });
    expect(toggle).toBeDisabled();

    await user.click(toggle);
    expect(subscribe).not.toHaveBeenCalled();
  });

  it('Android 권한 차단 상태에서는 기기 알림 설정으로 복구할 수 있다', async () => {
    const messages: Array<{ type: string; requestId: string }> = [];
    window.TeameetNative = {
      postMessage: vi.fn((raw) => {
        const request = JSON.parse(raw) as { type: string; requestId: string };
        messages.push(request);
        window.dispatchEvent(new CustomEvent('teameet:native-push-result', {
          detail: { requestId: request.requestId, permission: 'denied', subscribed: false },
        }));
      }),
    };
    vi.mocked(useV1PushRegistration).mockReturnValue({
      subscribe: vi.fn(),
      unsubscribe: vi.fn(),
      permission: 'denied',
      isSubscribed: false,
      isSubscriptionKnown: true,
      isPending: false,
    });
    const user = userEvent.setup();
    renderWithClient(<NotificationSettingsPageClient />);

    expect(screen.queryByRole('switch', { name: '푸시 알림 받기' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '휴대폰 알림 켜기' }));

    expect(messages).toEqual([
      expect.objectContaining({ type: 'open-notification-settings' }),
    ]);
    expect(screen.queryByRole('button', { name: '기기 알림 설정 열기' })).not.toBeInTheDocument();
  });

  it('휴대폰 설정에서 켜고 돌아오면 예전에 껐던 기록을 푼다', async () => {
    window.localStorage.setItem('teameet:v1:push-prompt', JSON.stringify({ accepted: true, turnedOff: true }));
    window.TeameetNative = {
      postMessage: vi.fn((raw) => {
        const request = JSON.parse(raw) as { requestId: string };
        window.dispatchEvent(new CustomEvent('teameet:native-push-result', {
          detail: { requestId: request.requestId, permission: 'granted', subscribed: true },
        }));
      }),
    };
    vi.mocked(useV1PushRegistration).mockReturnValue({
      subscribe: vi.fn(),
      unsubscribe: vi.fn(),
      permission: 'denied',
      isSubscribed: false,
      isSubscriptionKnown: true,
      isPending: false,
    });
    renderWithClient(<NotificationSettingsPageClient />);

    await userEvent.setup().click(screen.getByRole('button', { name: '휴대폰 알림 켜기' }));

    await waitFor(() => {
      expect(JSON.parse(window.localStorage.getItem('teameet:v1:push-prompt') ?? '{}')).toMatchObject({ turnedOff: false });
    });
    window.localStorage.removeItem('teameet:v1:push-prompt');
  });

  it('알림 종류는 네 개만 보여주고 경기·대회 변경을 세 저장 필드에 함께 반영한다', async () => {
    const mutate = vi.fn();
    hooks.updateSettings.mockReturnValue({ mutate, isPending: false });
    vi.mocked(useV1PushRegistration).mockReturnValue({
      subscribe: vi.fn(),
      unsubscribe: vi.fn(),
      permission: 'default',
      isSubscribed: false,
      isSubscriptionKnown: true,
      isPending: false,
    });
    const user = userEvent.setup();
    renderWithClient(<NotificationSettingsPageClient />);

    // 푸시 + 받을 알림 4개 + 아래 「광고성 정보」 섹션의 광고 수신 스위치 하나.
    expect(screen.getAllByRole('switch')).toHaveLength(6);
    expect(screen.getByRole('switch', { name: '광고성 정보 받기' })).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: '경기·대회' })).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: '팀 활동' })).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: '채팅' })).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: '서비스 공지' })).toBeInTheDocument();
    expect(screen.queryByRole('switch', { name: '마케팅 소식' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('switch', { name: '경기·대회' }));

    expect(mutate).toHaveBeenCalledWith(
      {
        notifications: {
          matchEnabled: false,
          teamMatchEnabled: false,
          activityEnabled: false,
        },
      },
      expect.objectContaining({ onError: expect.any(Function) }),
    );
  });

  it('설정 조회가 성공 화면 이후 실패해도 Hook 순서 오류 없이 전용 오류 상태를 보여준다', () => {
    vi.mocked(useV1PushRegistration).mockReturnValue({
      subscribe: vi.fn(),
      unsubscribe: vi.fn(),
      permission: 'default',
      isSubscribed: false,
      isSubscriptionKnown: true,
      isPending: false,
    });
    const view = renderWithClient(<NotificationSettingsPageClient />);
    hooks.settings.mockReturnValue({
      data: undefined,
      isError: true,
      refetch: vi.fn(),
    });

    expect(() => view.rerenderWithClient(<NotificationSettingsPageClient />)).not.toThrow();
    expect(screen.getByText('알림 설정을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.')).toBeInTheDocument();
  });

  /**
   * 상태별 문구 회귀 방지: 예전에는 꺼져 있을 때도 "브라우저 푸시로 받아요"라고 적혀 있어
   * 이미 켜진 것으로 읽혔고, 웹 푸시가 기기·브라우저 단위라는 사실이 어디에도 없었다.
   */
  it('구독 중이면 이 기기에서 받는 중이라고 알리고, 기기마다 따로 켜야 함을 밝힌다', () => {
    vi.mocked(useV1PushRegistration).mockReturnValue({
      subscribe: vi.fn(),
      unsubscribe: vi.fn(),
      permission: 'granted',
      isSubscribed: true,
      isSubscriptionKnown: true,
      isPending: false,
    });
    renderWithClient(<NotificationSettingsPageClient />);

    expect(screen.getByText(/지금 이 기기에서 받고 있어요/)).toBeInTheDocument();
    expect(screen.getByText(/다른 기기에서는 따로 켜야 해요/)).toBeInTheDocument();
    // 켜져 있으면 항목 설명도 "알림함 + 푸시 알림 모두"로 바뀐다.
    expect(screen.getByText(/알림함과 푸시 알림 모두에서 빠져요/)).toBeInTheDocument();
  });

  it('구독 전이면 스위치 설명이 앱을 닫아도 알려 준다고 말하고, 아래 각주는 두지 않는다', () => {
    vi.mocked(useV1PushRegistration).mockReturnValue({
      subscribe: vi.fn(),
      unsubscribe: vi.fn(),
      permission: 'default',
      isSubscribed: false,
      isSubscriptionKnown: true,
      isPending: false,
    });
    renderWithClient(<NotificationSettingsPageClient />);

    expect(screen.getByText('앱을 닫아도 알려 줘요')).toBeInTheDocument();
    // 맨 위 스위치가 꺼져 있는 상태를 이미 보여 준다 -- 같은 말을 아래에서 되풀이하지 않는다.
    expect(screen.queryByText(/앱 안 알림함에서만 볼 수 있어요/)).not.toBeInTheDocument();
    expect(screen.queryByText(/알림함과 푸시 알림 모두에서 빠져요/)).not.toBeInTheDocument();
    // 꺼져 있는데 "받아요"라고 단정하지 않는다.
    expect(screen.queryByText(/브라우저 푸시로 받아요/)).not.toBeInTheDocument();
  });

  /**
   * 구독은 권한 팝업 → 서비스워커 활성화 → 서버 저장까지 수 초가 걸린다. 그동안
   * 토글이 꿈쩍도 하지 않으면 눌리지 않은 줄 알고 다시 누르게 되므로, 토글은 즉시
   * ON 위치로 옮기되 '켜짐'이라고 단정하지는 않는다(실패 시 되돌아가야 하므로).
   */
  it('켜는 중에는 토글이 미리 ON 위치로 가되, 켜졌다고 단정하지 않는다', () => {
    vi.mocked(useV1PushRegistration).mockReturnValue({
      subscribe: vi.fn(),
      unsubscribe: vi.fn(),
      permission: 'default',
      isSubscribed: false,
      isSubscriptionKnown: true,
      isPending: true,
    });
    renderWithClient(<NotificationSettingsPageClient />);

    const toggle = screen.getByRole('switch', { name: '푸시 알림 받기' });
    // 진행 중임을 보조기술에도 알리고, 아직 켜진 상태로 확정하지 않는다.
    expect(toggle).toHaveAttribute('aria-busy', 'true');
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    // 중복 실행을 막는다.
    expect(toggle).toBeDisabled();
    expect(screen.getByText(/켜는 중이에요/)).toBeInTheDocument();
    // 시각적으로는 ON 위치로 이동해 누른 티가 난다.
    expect(toggle.querySelector('.tm-toggle-on')).not.toBeNull();
  });

  it('끄는 중에는 끄는 중이라고 알린다', () => {
    vi.mocked(useV1PushRegistration).mockReturnValue({
      subscribe: vi.fn(),
      unsubscribe: vi.fn(),
      permission: 'granted',
      isSubscribed: true,
      isSubscriptionKnown: true,
      isPending: true,
    });
    renderWithClient(<NotificationSettingsPageClient />);

    expect(screen.getByText(/끄는 중이에요/)).toBeInTheDocument();
  });

  it('shows a loading state instead of false OFF values before settings arrive', () => {
    hooks.settings.mockReturnValue({
      data: undefined,
      isError: false,
      isLoading: true,
      refetch: vi.fn(),
    });
    vi.mocked(useV1PushRegistration).mockReturnValue({
      subscribe: vi.fn(),
      unsubscribe: vi.fn(),
      permission: 'default',
      isSubscribed: false,
      isSubscriptionKnown: true,
      isPending: false,
    });

    renderWithClient(<NotificationSettingsPageClient />);

    expect(screen.getByRole('status')).toHaveTextContent('알림 설정을 불러오는 중이에요.');
    expect(screen.queryAllByRole('switch')).toHaveLength(0);
  });

  it('hides the toggle entirely when push is unsupported', () => {
    vi.mocked(useV1PushRegistration).mockReturnValue({
      subscribe: vi.fn(),
      unsubscribe: vi.fn(),
      permission: 'unsupported',
      isSubscribed: false,
      isSubscriptionKnown: true,
      isPending: false,
    });
    renderWithClient(<NotificationSettingsPageClient />);

    expect(screen.queryByRole('switch', { name: '푸시 알림 받기' })).not.toBeInTheDocument();
  });

  it('설명 전용 카드 없이 분류 라벨 + 조작 카드 하나 + 각주로 보여준다 (P1 C안)', () => {
    vi.mocked(useV1PushRegistration).mockReturnValue({
      subscribe: vi.fn(),
      unsubscribe: vi.fn(),
      permission: 'default',
      isSubscribed: false,
      isSubscriptionKnown: true,
      isPending: false,
    });
    const { container } = renderWithClient(<NotificationSettingsPageClient />);

    // 예전 설명 전용 카드 제목("받을 알림 고르기")은 사라지고 분류 라벨로 대체됐다.
    expect(screen.queryByText('받을 알림 고르기')).not.toBeInTheDocument();
    expect(screen.getByText('받을 알림')).toBeInTheDocument();
    // 알림 종류 카드는 하나뿐이다(위 푸시 토글 카드, 아래 광고성 정보 카드와 합쳐 전체 tm-card 는 셋).
    expect(container.querySelectorAll('.tm-card').length).toBe(3);
  });

  /**
   * 권한이 막힌 웹에서 푸시 줄은 비활성이다. 해제 방법을 줄 안에 넣으면 줄 전체에 걸린 흐림을 같이 받고,
   * 스위치의 이름 덮어쓰기 때문에 보조기술에도 읽히지 않는다 — 줄 밖 본문에 두고 스위치가 설명으로 가리킨다.
   */
  it('브라우저 권한이 막혀 있으면 해제 방법을 줄 밖 본문으로 보여 주고 스위치가 설명으로 가리킨다', () => {
    vi.mocked(useV1PushRegistration).mockReturnValue({
      subscribe: vi.fn(),
      unsubscribe: vi.fn(),
      permission: 'denied',
      isSubscribed: false,
      isSubscriptionKnown: true,
      isPending: false,
    });
    renderWithClient(<NotificationSettingsPageClient />);

    const toggle = screen.getByRole('switch', { name: '푸시 알림 받기' });
    const howTo = screen.getByText(/사이트 설정\(주소창 왼쪽 자물쇠\)에서 알림을 허용으로 바꾼 뒤/);
    expect(toggle.contains(howTo)).toBe(false);
    expect(toggle).toHaveAccessibleDescription(/브라우저에서 알림이 차단돼 있어요.*사이트 설정/);
    // 줄 전체를 흐리면 글자도 같이 흐려진다 — 흐림은 스위치 그림에만 건다.
    expect(toggle).not.toHaveStyle({ opacity: '0.5' });
    expect(toggle.querySelector('.tm-toggle')).toHaveStyle({ opacity: '0.5' });
  });

  it('권한이 막히지 않았으면 해제 방법 안내를 보여 주지 않는다', () => {
    vi.mocked(useV1PushRegistration).mockReturnValue({
      subscribe: vi.fn(),
      unsubscribe: vi.fn(),
      permission: 'default',
      isSubscribed: false,
      isSubscriptionKnown: true,
      isPending: false,
    });
    renderWithClient(<NotificationSettingsPageClient />);

    expect(screen.queryByText(/사이트 설정/)).not.toBeInTheDocument();
  });

  it('Android 앱에서 권한이 막혔으면 줄 밖 브라우저 안내 대신 휴대폰 설정 열기만 둔다', () => {
    window.TeameetNative = { postMessage: vi.fn() };
    vi.mocked(useV1PushRegistration).mockReturnValue({
      subscribe: vi.fn(),
      unsubscribe: vi.fn(),
      permission: 'denied',
      isSubscribed: false,
      isSubscriptionKnown: true,
      isPending: false,
    });
    renderWithClient(<NotificationSettingsPageClient />);

    expect(screen.getByRole('button', { name: '휴대폰 알림 켜기' })).toBeEnabled();
    expect(screen.queryByText(/사이트 설정/)).not.toBeInTheDocument();
  });

  /**
   * NotificationsService 를 거치는 팀 활동·팀매치 푸시는 서버가 밤 9시~아침 9시에 보내지 않는다(NIGHT_HELD_PREF_FIELDS). 경기 결과·출전정지·기록 연결은 예외다.
   * 푸시를 켜지 않은 사람도 알림 종류를 고르므로 푸시 구독 여부와 무관하게 늘 보여야 한다.
   */
  it('푸시를 켜지 않았어도 밤에는 팀 푸시가 가지 않는다는 안내를 알림 종류 아래에 보여 준다', () => {
    vi.mocked(useV1PushRegistration).mockReturnValue({
      subscribe: vi.fn(),
      unsubscribe: vi.fn(),
      permission: 'default',
      isSubscribed: false,
      isSubscriptionKnown: true,
      isPending: false,
    });
    renderWithClient(<NotificationSettingsPageClient />);

    expect(
      screen.getByText(/밤 9시~아침 9시에는 팀 활동·팀매치 신청·변경 푸시를 보내지 않고 알림함에만 쌓여요\. 경기 결과·출전정지·기록 연결 알림과, 그 밤이 끝나기 전에 시작하는 일정·경기 알림은 밤에도 푸시로 보내요/),
    ).toBeInTheDocument();
  });

  it('알림 종류 스위치는 보이는 설명을 접근 가능한 설명으로 가리킨다', () => {
    vi.mocked(useV1PushRegistration).mockReturnValue({
      subscribe: vi.fn(),
      unsubscribe: vi.fn(),
      permission: 'default',
      isSubscribed: false,
      isSubscriptionKnown: true,
      isPending: false,
    });
    renderWithClient(<NotificationSettingsPageClient />);

    expect(screen.getByRole('switch', { name: '팀 활동' })).toHaveAccessibleDescription('가입 신청과 팀 운영 소식');
    expect(screen.getByRole('switch', { name: '경기·대회' })).toHaveAccessibleDescription('개인 경기, 팀매치, 대회 일정과 결과');
  });

  /** 저장 응답이 올 때까지 스위치가 가만히 있으면 눌렀는지 알 수 없다 — 광고·푸시 스위치처럼 저장 중임을 보인다. */
  it('알림 종류를 저장하는 동안 그 줄만 저장 중으로 보이고 다른 줄은 그대로다', () => {
    hooks.updateSettings.mockReturnValue({
      mutate: vi.fn(),
      isPending: true,
      variables: { notifications: { teamEnabled: false } },
    });
    vi.mocked(useV1PushRegistration).mockReturnValue({
      subscribe: vi.fn(),
      unsubscribe: vi.fn(),
      permission: 'default',
      isSubscribed: false,
      isSubscriptionKnown: true,
      isPending: false,
    });
    renderWithClient(<NotificationSettingsPageClient />);

    const teams = screen.getByRole('switch', { name: '팀 활동' });
    expect(teams).toHaveAttribute('aria-busy', 'true');
    expect(teams).toHaveTextContent('···');
    expect(teams).toBeDisabled();
    const chat = screen.getByRole('switch', { name: '채팅' });
    expect(chat).toHaveAttribute('aria-busy', 'false');
    expect(chat).toHaveTextContent('ON');
    expect(chat).not.toHaveTextContent('···');
  });

  it('저장 중인 필드가 여러 개인 줄(경기·대회)은 그중 하나만 걸려도 저장 중으로 보인다', () => {
    hooks.updateSettings.mockReturnValue({
      mutate: vi.fn(),
      isPending: true,
      variables: { notifications: { matchEnabled: false, teamMatchEnabled: false, activityEnabled: false } },
    });
    vi.mocked(useV1PushRegistration).mockReturnValue({
      subscribe: vi.fn(),
      unsubscribe: vi.fn(),
      permission: 'default',
      isSubscribed: false,
      isSubscriptionKnown: true,
      isPending: false,
    });
    renderWithClient(<NotificationSettingsPageClient />);

    expect(screen.getByRole('switch', { name: '경기·대회' })).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('switch', { name: '팀 활동' })).toHaveAttribute('aria-busy', 'false');
  });
});
