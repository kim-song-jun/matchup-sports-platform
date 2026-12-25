import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { __resetOverlayHistoryForTests } from '@/lib/overlay-history';
import { installMatchMedia } from '@/test/match-media';
import { AdminActionsHost, AdminPageActions } from './admin-page-actions';
import { AdminToolDisclosure } from './admin-tool-disclosure';

let media: ReturnType<typeof installMatchMedia>;
beforeEach(() => {
  media = installMatchMedia(390);
});
afterEach(() => {
  cleanup();
  media.restore();
  __resetOverlayHistoryForTests();
});

const OTHER_ITEM = { key: 'other', label: '다른 항목', groupLabel: '운영', onSelect: () => {} };

function renderTool() {
  return render(
    <AdminActionsHost>
      <AdminPageActions items={[OTHER_ITEM]} />
      <AdminToolDisclosure itemKey="excel-x" title="시험 엑셀" description="엑셀로 고쳐요." groupLabel="엑셀" order={10}>
        <button type="button">엑셀 다운로드</button>
      </AdminToolDisclosure>
    </AdminActionsHost>,
  );
}

describe('AdminToolDisclosure', () => {
  it('768 이상: 접이식 상자로 화면에 있고 ⋯ 목록에는 없다', () => {
    media.setWidth(1440);
    const { container } = renderTool();

    const details = container.querySelector('details');
    expect(details).not.toBeNull();
    expect(details).not.toHaveAttribute('open');
    expect(within(details as HTMLElement).getByText('시험 엑셀').closest('summary')).not.toBeNull();
    expect(within(details as HTMLElement).getByRole('button', { name: '엑셀 다운로드', hidden: true })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '설정·더보기' }));
    const menu = screen.getByRole('menu', { name: '설정·더보기' });
    expect(within(menu).getByRole('menuitem', { name: /다른 항목/ })).toBeInTheDocument();
    expect(within(menu).queryByRole('menuitem', { name: /시험 엑셀/ })).not.toBeInTheDocument();
  });

  it('768 미만: 상자가 없고 「설정」 패널의 묶음 항목이 같은 본문을 옆 시트로 연다', () => {
    const { container } = renderTool();
    expect(container.querySelector('details')).toBeNull();
    expect(screen.queryByRole('button', { name: '엑셀 다운로드' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '설정' }));
    const panel = screen.getByRole('dialog', { name: '설정·더보기' });
    expect(within(panel).getByText('엑셀')).toBeInTheDocument();
    fireEvent.click(within(panel).getByRole('button', { name: /시험 엑셀/ }));

    const sheet = screen.getByRole('dialog', { name: '시험 엑셀' });
    expect(within(sheet).getByRole('button', { name: '엑셀 다운로드' })).toBeInTheDocument();
  });

  it('폰에서 연 시트는 넓어지면 사라지고, 다시 좁아져도 저절로 열리지 않는다', () => {
    renderTool();
    fireEvent.click(screen.getByRole('button', { name: '설정' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: '설정·더보기' })).getByRole('button', { name: /시험 엑셀/ }));
    expect(screen.getByRole('dialog', { name: '시험 엑셀' })).toBeInTheDocument();

    media.setWidth(1440);
    expect(screen.queryByRole('dialog', { name: '시험 엑셀' })).not.toBeInTheDocument();
    media.setWidth(390);
    expect(screen.queryByRole('dialog', { name: '시험 엑셀' })).not.toBeInTheDocument();
  });
});
