import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminDialog } from './admin-dialog';
import { OverlayScopeContext } from '../v1-ui/overlay-scope';

describe('AdminDialog', () => {
  afterEach(() => {
    cleanup();
  });

  it('document.body 포털로 열리고 제목·본문·닫기 버튼을 렌더한다', () => {
    const onClose = vi.fn();
    const { container } = render(
      <AdminDialog open title="편성 설정" subtitle="순서를 정해요" footer={<button type="button">저장</button>} onClose={onClose}>
        <p>다이얼로그 본문</p>
      </AdminDialog>,
    );

    expect(container).toBeEmptyDOMElement();
    const dialog = screen.getByRole('dialog', { name: '편성 설정' });
    expect(dialog).toBeInTheDocument();
    expect(dialog).toHaveTextContent('순서를 정해요');
    expect(dialog).toHaveTextContent('다이얼로그 본문');

    fireEvent.click(screen.getByRole('button', { name: '창 닫기' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('어드민 셸 아래에서 열면 포털 바깥에서도 어드민 크기 범위를 쓰고, 셸 밖에서는 쓰지 않는다', () => {
    const { rerender } = render(
      <OverlayScopeContext.Provider value="tm-admin-scope">
        <AdminDialog open title="범위 확인" onClose={vi.fn()}>내용</AdminDialog>
      </OverlayScopeContext.Provider>,
    );
    expect(screen.getByRole('dialog', { name: '범위 확인' }).parentElement).toHaveClass('tm-admin-scope');

    rerender(<AdminDialog open title="범위 확인" onClose={vi.fn()}>내용</AdminDialog>);
    expect(screen.getByRole('dialog', { name: '범위 확인' }).parentElement).not.toHaveClass('tm-admin-scope');
  });

  it('ESC 와 바깥 클릭은 dismissible=true 일 때 닫고 false 일 때는 막는다', () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <AdminDialog open title="대진 추가" dismissible onClose={onClose}>
        내용
      </AdminDialog>,
    );

    const dialog = screen.getByRole('dialog', { name: '대진 추가' });
    fireEvent.click(dialog.parentElement!);
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);

    rerender(
      <AdminDialog open title="대진 추가" dismissible={false} onClose={onClose}>
        내용
      </AdminDialog>,
    );

    fireEvent.click(dialog.parentElement!);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);

    fireEvent.click(screen.getByRole('button', { name: '창 닫기' }));
    expect(onClose).toHaveBeenCalledTimes(3);
  });
});
