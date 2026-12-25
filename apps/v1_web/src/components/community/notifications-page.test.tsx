import type { ReactElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, waitForElementToBeRemoved, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useShellOverrideForRoute } from '@/components/v1-ui/shell-override';
import { NotificationsPageView } from './community-page';
import type { NotificationModel, NotificationsViewModel } from './community.types';

vi.mock('next/navigation', () => ({
  usePathname: () => '/notifications',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
}));

const LONG_BODY =
  '"환불 언제 되나요" 문의 답변: 결제하신 참가비는 취소 승인 후 3영업일 이내에 원결제 수단으로 환불돼요. 카드사 사정에 따라 하루 이틀 더 걸릴 수 있어요.';

const notification: NotificationModel = {
  id: 'notif-1',
  type: 'inquiry',
  group: '오늘',
  title: '문의에 답변이 등록됐어요',
  body: LONG_BODY,
  time: '7월 26일 02:10',
  unread: true,
  href: '/my/inquiries/inquiry-1',
  actionLabel: '보기',
};

function makeModel(overrides: Partial<NotificationsViewModel> = {}): NotificationsViewModel {
  return {
    status: 'ready',
    unreadCount: 1,
    notifications: [notification],
    ...overrides,
  };
}

function renderWithClient(ui: ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

// jsdom does no layout: scrollHeight and clientHeight are both 0, which reads as "the card shows the whole
// body". Pretend the card body is cut off after 2 lines unless a test says otherwise.
function mockCardBodyHeights(overflowing: boolean) {
  vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(function (this: Element) {
    return this.hasAttribute('data-notification-body') ? (overflowing ? 48 : 32) : 0;
  });
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockImplementation(function (this: Element) {
    return this.hasAttribute('data-notification-body') ? 32 : 0;
  });
}

describe('NotificationsPageView — 상세 시트', () => {
  beforeEach(() => mockCardBodyHeights(true));
  afterEach(() => vi.restoreAllMocks());

  it('카드를 탭하면 곧바로 이동하지 않고 상세 시트를 열어 본문 전문을 보여준다', () => {
    const onOpen = vi.fn();
    const onNavigate = vi.fn();

    renderWithClient(<NotificationsPageView model={makeModel({ onOpen, onNavigate })} />);

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /문의에 답변이 등록됐어요/ }));

    const dialog = screen.getByRole('dialog');
    // 카드에서는 2줄로 잘리는 본문이 시트에서는 전문으로 노출돼야 한다.
    expect(dialog).toHaveTextContent(LONG_BODY);
    expect(dialog).toHaveTextContent('7월 26일 02:10');
    // 읽음 처리는 카드 탭 시점에 일어나고, 이동은 아직 일어나지 않는다.
    expect(onOpen).toHaveBeenCalledWith(notification);
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it('시트의 CTA를 눌러야 대상 화면으로 이동한다', async () => {
    const onNavigate = vi.fn();

    renderWithClient(<NotificationsPageView model={makeModel({ onOpen: vi.fn(), onNavigate })} />);
    fireEvent.click(screen.getByRole('button', { name: /문의에 답변이 등록됐어요/ }));
    fireEvent.click(screen.getByRole('button', { name: '보기' }));

    // 이동은 시트의 히스토리 항목을 걷은 뒤에 한다(닫기 back 과 이동 push 가 엇갈리지 않게).
    await waitFor(() => expect(onNavigate).toHaveBeenCalledWith(notification));
    // 시트는 퇴장 애니메이션이 끝난 뒤 사라진다(useDelayedUnmount 220ms) — 닫히는
    // 동안에는 .is-closing 으로 DOM 에 남아 있는 것이 의도된 동작이다.
    expect(screen.getByRole('dialog')).toHaveClass('is-closing');
    await waitForElementToBeRemoved(() => screen.queryByRole('dialog'));
  });

  it('ESC로 시트를 닫으면 이동하지 않는다', async () => {
    const onNavigate = vi.fn();

    renderWithClient(<NotificationsPageView model={makeModel({ onOpen: vi.fn(), onNavigate })} />);
    fireEvent.click(screen.getByRole('button', { name: /문의에 답변이 등록됐어요/ }));
    fireEvent.keyDown(document, { key: 'Escape' });

    // 위와 같은 이유로 즉시 사라지지 않는다. 이 테스트의 계약은 "ESC 로 닫으면
    // 이동하지 않는다" 이므로, 시트가 실제로 제거되는 것까지 확인한 뒤 단언한다.
    expect(screen.getByRole('dialog')).toHaveClass('is-closing');
    await waitForElementToBeRemoved(() => screen.queryByRole('dialog'));
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it('카드가 본문을 다 보여 주면 시트 없이 onGo 로 넘기고, 시트 쪽 onOpen·onNavigate 는 부르지 않는다', () => {
    mockCardBodyHeights(false);
    const onOpen = vi.fn();
    const onNavigate = vi.fn();
    const onGo = vi.fn();
    renderWithClient(<NotificationsPageView model={makeModel({ onOpen, onNavigate, onGo })} />);

    fireEvent.click(screen.getByRole('button', { name: /문의에 답변이 등록됐어요/ }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(onGo).toHaveBeenCalledTimes(1);
    expect(onGo).toHaveBeenCalledWith(notification);
    expect(onOpen).not.toHaveBeenCalled();
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it.each([
    ['본문이 비어 있으면', ''],
    ['본문이 제목과 같으면', '문의에 답변이 등록됐어요'],
  ])('%s 카드 글이 잘려 보여도 시트에 더할 글이 없으니 시트 없이 onGo 로 넘긴다', (_label, body) => {
    const onGo = vi.fn();
    renderWithClient(
      <NotificationsPageView model={makeModel({ notifications: [{ ...notification, body }], onOpen: vi.fn(), onNavigate: vi.fn(), onGo })} />,
    );

    fireEvent.click(screen.getByRole('button', { name: /문의에 답변이 등록됐어요/ }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(onGo).toHaveBeenCalledTimes(1);
  });

  it('갈 곳이 없는 알림은 본문이 비어 있어도 시트를 열어 안내 문구를 보여 준다', () => {
    const onGo = vi.fn();
    renderWithClient(
      <NotificationsPageView
        model={makeModel({
          notifications: [{ ...notification, body: '', href: '/notifications' }],
          onOpen: vi.fn(),
          onNavigate: vi.fn(),
          onGo,
        })}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /문의에 답변이 등록됐어요/ }));

    expect(screen.getByRole('dialog')).toHaveTextContent('추가 안내 내용이 없어요.');
    expect(onGo).not.toHaveBeenCalled();
  });

  it('두 종류가 한 목록에 섞여 있으면 카드마다 따로 가른다 (잘린 것은 시트, 짧은 것은 바로 이동)', () => {
    vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(function (this: Element) {
      return this.hasAttribute('data-notification-body') && this.textContent === LONG_BODY ? 48 : 0;
    });
    const onGo = vi.fn();
    const short: NotificationModel = { ...notification, id: 'notif-2', title: '명단이 확정됐어요', body: '팀원 1명이 등록됐어요.', href: '/teams/t-1' };
    renderWithClient(
      <NotificationsPageView model={makeModel({ notifications: [notification, short], onOpen: vi.fn(), onNavigate: vi.fn(), onGo })} />,
    );

    fireEvent.click(screen.getByRole('button', { name: /명단이 확정됐어요/ }));
    expect(onGo).toHaveBeenCalledWith(short);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /문의에 답변이 등록됐어요/ }));
    expect(screen.getByRole('dialog')).toHaveTextContent(LONG_BODY);
    expect(onGo).toHaveBeenCalledTimes(1);
  });

  it('F44: 한 리그의 대진·명단 알림은 서버 종류가 달라도 같은 아이콘·"리그 알림"이다 (대조군: 리그 아닌 팀매치·대회 알림은 그대로)', () => {
    const make = (id: string, type: string, title: string, href: string): NotificationModel => ({
      ...notification, id, type, title, href, body: `${title} 자세한 내용이에요.`,
    });
    renderWithClient(
      <NotificationsPageView
        model={makeModel({
          notifications: [
            make('n-fixtures', 'team_match', '리그 대진이 확정됐어요', '/tournaments/l-1?kind=league'),
            make('n-roster', 'tournament', '리그 명단이 자동 확정됐어요', '/tournaments/l-1?kind=league'),
            make('n-friendly', 'team_match', '팀매치 신청이 왔어요', '/team-matches/tm-1'),
            make('n-cup', 'tournament', '대회 참가가 승인됐어요', '/tournaments/t-1'),
          ],
          onOpen: vi.fn(),
          onNavigate: vi.fn(),
        })}
      />,
    );

    const card = (title: string) => screen.getByRole('button', { name: new RegExp(title) });
    const icon = (title: string) => card(title).querySelector('.tm-notification-icon')?.innerHTML;
    expect(card('리그 대진이 확정됐어요')).toHaveAccessibleName(/^리그 알림/);
    expect(card('리그 명단이 자동 확정됐어요')).toHaveAccessibleName(/^리그 알림/);
    expect(icon('리그 대진이 확정됐어요')).toBe(icon('리그 명단이 자동 확정됐어요'));
    expect(card('팀매치 신청이 왔어요')).toHaveAccessibleName(/^팀매치 알림/);
    expect(card('대회 참가가 승인됐어요')).toHaveAccessibleName(/^대회 알림/);
    expect(icon('팀매치 신청이 왔어요')).not.toBe(icon('리그 대진이 확정됐어요'));

    fireEvent.click(card('리그 명단이 자동 확정됐어요'));
    expect(screen.getByRole('dialog')).toHaveTextContent('리그 알림 · 7월 26일 02:10');
  });

  it('운영자 번호 해제 알림은 시스템 알림으로 보이고, 시트의 버튼이 휴대폰 인증 화면으로 보낸다', async () => {
    const onNavigate = vi.fn();
    const released: NotificationModel = {
      ...notification,
      id: 'n-phone-released',
      type: 'system',
      title: '휴대폰 번호가 해제됐어요',
      body: '운영자가 이 계정의 휴대폰 번호를 해제했어요. 계정은 그대로이고, 휴대폰 번호를 다시 인증해 주세요.',
      href: '/my/phone-verify',
      actionLabel: '보기',
    };
    renderWithClient(<NotificationsPageView model={makeModel({ notifications: [released], onOpen: vi.fn(), onNavigate })} />);

    expect(screen.getByRole('button', { name: /휴대폰 번호가 해제됐어요/ })).toHaveAccessibleName(/^시스템 알림/);
    fireEvent.click(screen.getByRole('button', { name: /휴대폰 번호가 해제됐어요/ }));
    expect(screen.getByRole('dialog')).toHaveTextContent('휴대폰 번호를 다시 인증해 주세요.');
    fireEvent.click(screen.getByRole('button', { name: '보기' }));

    await waitFor(() => expect(onNavigate).toHaveBeenCalledWith(released));
  });

  it('알림함 위쪽 막대의 톱니는 알림 설정으로 가고, 모두 읽기는 그대로 있다', () => {
    function TopBarProbe() {
      return <>{useShellOverrideForRoute('/notifications').topbarActions}</>;
    }
    renderWithClient(
      <>
        <NotificationsPageView model={makeModel({ onReadAll: vi.fn() })} />
        <div data-testid="topbar"><TopBarProbe /></div>
      </>,
    );

    const topbar = within(screen.getByTestId('topbar'));
    expect(topbar.getByRole('link', { name: '알림 설정' })).toHaveAttribute('href', '/my/settings/notifications');
    expect(topbar.getByRole('button', { name: '모두 읽기' })).toBeEnabled();
  });

  it('PC 머리줄에도 알림 설정 톱니가 있다', () => {
    const { container } = renderWithClient(<NotificationsPageView model={makeModel()} />);

    const head = container.querySelector('.tm-notifications-desktop-head') as HTMLElement;
    expect(within(head).getByRole('link', { name: '알림 설정' })).toHaveAttribute('href', '/my/settings/notifications');
  });
});
