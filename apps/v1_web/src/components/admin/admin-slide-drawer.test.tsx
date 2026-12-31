import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminSlideDrawer } from './admin-slide-drawer';
import { OverlayScopeContext } from '../v1-ui/overlay-scope';

describe('AdminSlideDrawer', () => {
  afterEach(() => {
    cleanup();
  });

  it('document.body 포털로 우측 드로어를 열고 제목·부제목·본문·푸터·닫기 버튼을 렌더한다', () => {
    const onClose = vi.fn();
    const { container } = render(
      <AdminSlideDrawer
        open
        title="예약 상세 TM-1024"
        subtitle="강남 풋살파크 A코트"
        footer={<button type="button">승인</button>}
        onClose={onClose}
      >
        <p>예약자 정보</p>
      </AdminSlideDrawer>,
    );

    expect(container).toBeEmptyDOMElement();
    const dialog = screen.getByRole('dialog', { name: '예약 상세 TM-1024' });
    expect(dialog).toBeInTheDocument();
    expect(dialog).toHaveTextContent('강남 풋살파크 A코트');
    expect(dialog).toHaveTextContent('예약자 정보');
    expect(screen.getByRole('button', { name: '승인' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '드로어 닫기' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('어드민 셸 안에서 열면 포털 바깥에서도 tm-admin-scope 클래스를 상속한다', () => {
    const { rerender } = render(
      <OverlayScopeContext.Provider value="tm-admin-scope">
        <AdminSlideDrawer open title="범위 확인" onClose={vi.fn()}>내용</AdminSlideDrawer>
      </OverlayScopeContext.Provider>,
    );
    expect(screen.getByRole('dialog', { name: '범위 확인' }).parentElement).toHaveClass('tm-admin-scope');

    rerender(<AdminSlideDrawer open title="범위 확인" onClose={vi.fn()}>내용</AdminSlideDrawer>);
    expect(screen.getByRole('dialog', { name: '범위 확인' }).parentElement).not.toHaveClass('tm-admin-scope');
  });

  it('ESC·바깥 클릭은 dismissible=true 일 때 닫고, pending=true 일 때는 모든 닫기를 잠근다', () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <AdminSlideDrawer open title="상세" dismissible onClose={onClose}>
        내용
      </AdminSlideDrawer>,
    );

    const dialog = screen.getByRole('dialog', { name: '상세' });
    fireEvent.click(dialog.parentElement!);
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);

    rerender(
      <AdminSlideDrawer open title="상세" dismissible={false} onClose={onClose}>
        내용
      </AdminSlideDrawer>,
    );
    fireEvent.click(dialog.parentElement!);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);

    rerender(
      <AdminSlideDrawer open title="상세" pending onClose={onClose}>
        내용
      </AdminSlideDrawer>,
    );
    fireEvent.click(screen.getByRole('button', { name: '드로어 닫기' }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
