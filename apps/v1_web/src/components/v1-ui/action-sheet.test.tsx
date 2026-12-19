import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { __resetOverlayHistoryForTests } from '@/lib/overlay-history';
import { bindSoftNavigator } from '@/lib/navigation-history';
import { ActionSheet, type ActionSheetAction } from './action-sheet';

const nav = vi.hoisted(() => ({ pathname: '/admin/league-matches/l-1' as string | null }));
vi.mock('next/navigation', () => ({ usePathname: () => nav.pathname }));

afterEach(() => {
  __resetOverlayHistoryForTests();
  nav.pathname = '/admin/league-matches/l-1';
});

function setup(actions: readonly ActionSheetAction[], open = true) {
  const onClose = vi.fn();
  render(<ActionSheet open={open} title="경기 더보기" actions={actions} onClose={onClose} />);
  return { onClose };
}

describe('ActionSheet', () => {
  it('닫혀 있으면 아무것도 그리지 않는다', () => {
    setup([{ key: 'a', label: '동작', onSelect: vi.fn() }], false);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('제목이 dialog 의 접근 이름이고 항목을 고르면 그 동작이 불린다', () => {
    const onSelect = vi.fn();
    setup([{ key: 'a', label: '결과 정정', description: '확정된 결과를 고쳐요', onSelect }]);

    const dialog = screen.getByRole('dialog', { name: '경기 더보기' });
    fireEvent.click(within(dialog).getByRole('button', { name: /^결과 정정/ }));
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it('href 항목은 버튼이 아니라 링크로 그려 이동 경로를 그대로 가진다', () => {
    setup([{ key: 'roster', label: '레드팀 경기 명단', href: '/teams/t-1/games/g-1/roster' }]);

    const link = screen.getByRole('link', { name: '레드팀 경기 명단' });
    expect(link).toHaveAttribute('href', '/teams/t-1/games/g-1/roster');
    expect(screen.queryByRole('button', { name: /레드팀 경기 명단/ })).toBeNull();
  });

  it('icon 은 라벨 왼쪽에 그려지고 접근 이름을 바꾸지 않는다', () => {
    setup([{ key: 'a', label: '카카오맵', icon: <img src="/x.webp" alt="" data-testid="ic" />, onSelect: vi.fn() }]);
    const button = screen.getByRole('button', { name: '카카오맵' });
    expect(within(button).getByTestId('ic')).toBeInTheDocument();
  });

  it('externalHref 항목은 순수 링크이고 newTab 일 때만 새 탭 속성을 가지며 누르면 시트를 닫는다', () => {
    const { onClose } = setup([
      { key: 'a', label: '앱으로', externalHref: 'kakaomap://route?ep=1,2' },
      { key: 'b', label: '새 창으로', externalHref: 'https://map.kakao.com/', newTab: true },
    ]);
    const app = screen.getByRole('link', { name: '앱으로' });
    expect(app).toHaveAttribute('href', 'kakaomap://route?ep=1,2');
    expect(app).not.toHaveAttribute('target');
    expect(app).not.toHaveAttribute('rel');
    const web = screen.getByRole('link', { name: '새 창으로' });
    expect(web).toHaveAttribute('target', '_blank');
    expect(web).toHaveAttribute('rel', 'noopener noreferrer');
    fireEvent.click(app);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('같은 탭 외부 링크는 기본 이동을 막고 시트를 닫은 뒤 이동한다 — 새 탭 링크는 막지 않는다', async () => {
    const originalLocation = window.location;
    const assign = vi.fn();
    Object.defineProperty(window, 'location', { configurable: true, value: { ...originalLocation, assign } });
    try {
      const { onClose } = setup([
        { key: 'a', label: '앱으로', externalHref: 'kakaomap://route?ep=1,2' },
        { key: 'b', label: '새 창으로', externalHref: 'https://map.kakao.com/', newTab: true },
      ]);
      const notPrevented = fireEvent.click(screen.getByRole('link', { name: '앱으로' }));
      expect(notPrevented).toBe(false);
      expect(onClose).toHaveBeenCalledTimes(1);
      await vi.waitFor(() => expect(assign).toHaveBeenCalledWith('kakaomap://route?ep=1,2'));

      expect(fireEvent.click(screen.getByRole('link', { name: '새 창으로' }))).toBe(true);
      expect(assign).toHaveBeenCalledTimes(1);
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, value: originalLocation });
    }
  });

  it('비활성 항목은 누를 수 없고 왜 못 누르는지를 설명 자리에 말한다', () => {
    const onSelect = vi.fn();
    setup([
      { key: 'end', label: '경기 종료', description: '경기를 마쳐요', disabled: true, disabledReason: '승부차기를 먼저 입력해 주세요.', onSelect },
    ]);

    const button = screen.getByRole('button', { name: /^경기 종료/ });
    expect(button).toBeDisabled();
    expect(button).toHaveTextContent('승부차기를 먼저 입력해 주세요.');
    expect(button).not.toHaveTextContent('경기를 마쳐요');
    fireEvent.click(button);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('checked 항목은 switch 로 그려지고 켜짐 여부를 aria-checked 와 .tm-toggle-on 으로 말한다', () => {
    const onSelect = vi.fn();
    setup([
      { key: 'on', label: '참가자에게 공개', checked: true, onSelect },
      { key: 'off', label: '참가자에게 공개 안 함', checked: false, onSelect: vi.fn() },
    ]);

    const on = screen.getByRole('switch', { name: /^참가자에게 공개$/ });
    const off = screen.getByRole('switch', { name: /참가자에게 공개 안 함/ });
    expect(on).toHaveAttribute('aria-checked', 'true');
    expect(off).toHaveAttribute('aria-checked', 'false');
    expect(on.querySelector('.tm-toggle-on')).not.toBeNull();
    expect(off.querySelector('.tm-toggle')).not.toBeNull();
    expect(off.querySelector('.tm-toggle-on')).toBeNull();
    fireEvent.click(on);
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it('checked 가 없는 항목은 switch 가 아니라 평범한 button 이다', () => {
    setup([{ key: 'a', label: '결과 정정', onSelect: vi.fn() }]);

    expect(screen.getByRole('button', { name: '결과 정정' })).not.toHaveAttribute('aria-checked');
    expect(screen.queryByRole('switch')).toBeNull();
  });

  it('비활성 checked 항목은 눌러도 동작하지 않고 이유를 보인다', () => {
    const onSelect = vi.fn();
    setup([
      { key: 'pub', label: '참가자에게 공개', checked: true, disabled: true, disabledReason: '권한이 없어요.', onSelect },
    ]);

    const toggle = screen.getByRole('switch', { name: /참가자에게 공개/ });
    expect(toggle).toBeDisabled();
    expect(toggle).toHaveTextContent('권한이 없어요.');
    fireEvent.click(toggle);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('항목 목록이 스크롤됐을 때만 제목 아래에 선이 생긴다', () => {
    setup([{ key: 'a', label: '동작', onSelect: vi.fn() }]);
    const list = within(screen.getByRole('dialog', { name: '경기 더보기' })).getByRole('list');
    expect(list.style.borderTopColor).toBe('transparent');

    list.scrollTop = 30;
    fireEvent.scroll(list);
    expect(list.style.borderTopColor).toBe('var(--border)');
  });

  it('header 는 제목 아래·첫 항목 위에 그려진다', () => {
    render(
      <ActionSheet
        open
        title="경기 더보기"
        subtitle="결승"
        header={<div data-testid="head">진행 3/8</div>}
        actions={[{ key: 'a', label: '동작', onSelect: vi.fn() }]}
        onClose={vi.fn()}
      />,
    );

    const head = screen.getByTestId('head');
    const title = screen.getByRole('heading', { name: '경기 더보기' });
    const item = screen.getByRole('button', { name: '동작' });
    expect(title.compareDocumentPosition(head) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(head.compareDocumentPosition(item) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('조상이 스태킹 컨텍스트여도 시트가 갇히지 않게 body 직속으로 그린다', () => {
    // 스크롤 영역 같은 조상이 스태킹 컨텍스트(iOS 웹뷰의 touch 스크롤 등)면 안쪽 z-index 는 밖의
    // 하단 고정 CTA·상단바와 겨루지 못한다 — 시트가 조상 밖에 있어야 --z-modal 이 전역에서 이긴다.
    const { container } = render(
      <div data-testid="scroll-area" style={{ position: 'relative', zIndex: 0 }}>
        <ActionSheet open title="길찾기" actions={[{ key: 'a', label: '카카오맵', onSelect: vi.fn() }]} onClose={vi.fn()} />
      </div>,
    );

    const dialog = screen.getByRole('dialog', { name: '길찾기' });
    expect(container.contains(dialog)).toBe(false);
    expect(dialog.parentElement?.parentElement).toBe(document.body);
  });

  it('body 로 올려도 항목 선택·배경 클릭·ESC 는 그대로 동작한다', () => {
    const onSelect = vi.fn();
    const { onClose } = setup([{ key: 'a', label: '동작', onSelect }]);

    fireEvent.click(screen.getByRole('button', { name: '동작' }));
    expect(onSelect).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('dialog').parentElement as HTMLElement);
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('닫기 버튼이 onClose 를 부른다', () => {
    const { onClose } = setup([{ key: 'a', label: '동작', onSelect: vi.fn() }]);

    fireEvent.click(screen.getByRole('button', { name: '닫기' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('열리면 aria-modal 다이얼로그이고 ESC 로 닫힌다', () => {
    const { onClose } = setup([{ key: 'a', label: '동작', onSelect: vi.fn() }]);

    expect(screen.getByRole('dialog', { name: '경기 더보기' })).toHaveAttribute('aria-modal', 'true');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('Tab 이 시트 밖으로 새지 않는다 — 마지막에서 첫 컨트롤로, Shift+Tab 은 반대로 돈다', () => {
    setup([
      { key: 'a', label: '첫 동작', onSelect: vi.fn() },
      { key: 'b', label: '둘째 동작', onSelect: vi.fn() },
    ]);
    const dialog = screen.getByRole('dialog');
    const first = within(dialog).getByRole('button', { name: '닫기' });
    const last = within(dialog).getByRole('button', { name: /^둘째 동작/ });

    last.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(first);

    first.focus();
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(last);
  });

  it('배경을 누르면 닫히지만 시트 안을 누르면 닫히지 않는다', () => {
    const { onClose } = setup([{ key: 'a', label: '동작', onSelect: vi.fn() }]);

    fireEvent.click(screen.getByRole('dialog'));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('dialog').parentElement as HTMLElement);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  describe('시트 안 링크는 뒤로가기 표식을 남기지 않는다', () => {
    it('다른 페이지로 가는 링크는 push 가 아니라 현재 항목을 갈아 끼워 이동한다', () => {
      const navigate = vi.fn();
      const unbind = bindSoftNavigator(navigate);
      setup([{ key: 'roster', label: '레드팀 경기 명단', href: '/teams/t-1/games/g-1/roster' }]);
      const pushesBefore = window.history.length;

      // 기본 동작(브라우저 push)이 막혀야 표식 항목이 새 페이지가 된다.
      const allowed = fireEvent.click(screen.getByRole('link', { name: '레드팀 경기 명단' }));

      expect(allowed).toBe(false);
      expect(navigate).toHaveBeenCalledWith('/teams/t-1/games/g-1/roster');
      expect(window.history.length).toBe(pushesBefore);
      unbind();
    });

    it('현재 페이지로 가는 링크는 이동 없이 시트만 닫는다', () => {
      nav.pathname = '/admin/live/l-1/operations';
      const navigate = vi.fn();
      const unbind = bindSoftNavigator(navigate);
      const { onClose } = setup([{ key: 'here', label: '운영 보드', href: '/admin/live/l-1/operations' }]);

      const allowed = fireEvent.click(screen.getByRole('link', { name: '운영 보드' }));

      expect(allowed).toBe(false);
      expect(navigate).not.toHaveBeenCalled();
      expect(onClose).toHaveBeenCalledTimes(1);
      unbind();
    });

    it('새 탭·수정키 클릭은 가로채지 않는다', () => {
      const navigate = vi.fn();
      const unbind = bindSoftNavigator(navigate);
      setup([{ key: 'roster', label: '레드팀 경기 명단', href: '/teams/t-1/games/g-1/roster' }]);

      // 시트가 가로채지 않았는지는 React 핸들러가 지난 뒤(document 버블)의 defaultPrevented 로 본다.
      // jsdom 은 실제 이동을 구현하지 않아 마지막에 스스로 막는다.
      let interceptedBySheet: boolean | null = null;
      document.addEventListener(
        'click',
        (event) => {
          interceptedBySheet = event.defaultPrevented;
          event.preventDefault();
        },
        { once: true },
      );
      fireEvent.click(screen.getByRole('link', { name: '레드팀 경기 명단' }), { metaKey: true });

      expect(interceptedBySheet).toBe(false);
      expect(navigate).not.toHaveBeenCalled();
      unbind();
    });
  });
});
