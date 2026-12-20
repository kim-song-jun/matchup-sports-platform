import { render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { __resetOverlayHistoryForTests } from '@/lib/overlay-history';
import { ReasonModal } from '@/components/tournament-result-review/reason-modal';
import { ActionMenuPopover } from './action-menu-popover';
import { ActionSheet } from './action-sheet';
import { BottomSheet } from './bottom-sheet';
import { ConfirmModal } from './confirm-modal';
import { OverlayScopeContext } from './overlay-scope';
import { SideSheet } from './side-sheet';

vi.mock('next/navigation', () => ({
  usePathname: () => '/admin/tournaments/t-1',
  useRouter: () => ({ back: noop, replace: noop, push: noop }),
}));

afterEach(() => {
  __resetOverlayHistoryForTests();
});

const SCOPE = 'host-scope';
const noop = () => undefined;
const actions = [{ key: 'a', label: '동작', onSelect: noop }];

/** Each overlay portals to document.body; `root` is the fixed element that must carry the host's scope class. */
const OVERLAYS: ReadonlyArray<{ name: string; element: () => ReactElement; root: () => HTMLElement }> = [
  {
    name: 'ConfirmModal',
    element: () => <ConfirmModal open title="확인" message="진행할까요?" onConfirm={noop} onCancel={noop} />,
    root: () => screen.getByRole('dialog').parentElement as HTMLElement,
  },
  {
    name: 'SideSheet',
    element: () => <SideSheet open title="시트" onClose={noop}>본문</SideSheet>,
    root: () => screen.getByRole('dialog').parentElement as HTMLElement,
  },
  {
    name: 'ReasonModal',
    element: () => <ReasonModal open title="사유" message="사유를 적어요" onConfirm={noop} onCancel={noop} />,
    root: () => screen.getByRole('dialog').parentElement as HTMLElement,
  },
  {
    name: 'ActionSheet',
    element: () => <ActionSheet open title="더보기" actions={actions} onClose={noop} />,
    root: () => screen.getByRole('dialog').parentElement as HTMLElement,
  },
  {
    // The scoreboard setup sheet opened from an admin header portals this sheet to body.
    name: 'BottomSheet',
    element: () => <BottomSheet open title="전광판" onClose={noop}>본문</BottomSheet>,
    root: () => screen.getByRole('dialog').parentElement as HTMLElement,
  },
  {
    name: 'ActionMenuPopover',
    element: () => (
      <ActionMenuPopover
        label="더보기"
        actions={actions}
        align="end"
        anchorRef={{ current: document.body }}
        focusTrigger={noop}
        onClose={noop}
      />
    ),
    root: () => screen.getByRole('menu').parentElement as HTMLElement,
  },
];

describe('BottomSheet 의 배경 막', () => {
  // The scrim is a sibling of the layer; both need the class so the full-bleed rule covers the viewport from the top.
  it('호스트가 범위를 내려 주면 배경 막에도 그 클래스가 붙는다', () => {
    render(
      <OverlayScopeContext.Provider value={SCOPE}>
        <BottomSheet open title="전광판" onClose={noop}>본문</BottomSheet>
      </OverlayScopeContext.Provider>,
    );

    expect(document.querySelector('.tm-filter-scrim')).toHaveClass(SCOPE);
  });
});

describe.each(OVERLAYS)('$name 의 범위 클래스', ({ element, root }) => {
  it('호스트가 범위를 내려 주면 body 로 포털된 루트에 그 클래스가 붙는다', () => {
    render(<OverlayScopeContext.Provider value={SCOPE}>{element()}</OverlayScopeContext.Provider>);

    expect(root()).toHaveClass(SCOPE);
  });

  it('범위가 없는 화면에서는 아무 클래스도 더하지 않는다', () => {
    render(element());

    expect(root().className).not.toContain(SCOPE);
    expect(root().className).not.toMatch(/\s$/);
  });
});
