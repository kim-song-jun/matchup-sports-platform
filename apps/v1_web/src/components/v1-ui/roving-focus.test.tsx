/**
 * ARIA tablist / radiogroup keyboard contract on the shared SegmentedTabs: one tab stop for the group,
 * arrow keys and Home/End between items. Without it a screen reader announces "use arrow keys" and nothing happens.
 */
import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { onRadioFocusKeyDown } from './roving-focus';
import { SegmentedTabs, type SegmentedTabsItem } from './segmented-tabs';

const buttons: SegmentedTabsItem[] = [
  { id: 'all', label: '전체' },
  { id: 'tournament', label: '대회' },
  { id: 'league', label: '리그' },
];

function Stateful({ role, items = buttons, initial = 'all' }: { role: 'tablist' | 'radiogroup'; items?: SegmentedTabsItem[]; initial?: string }) {
  const [active, setActive] = useState(initial);
  return <SegmentedTabs items={items} activeId={active} onSelect={setActive} ariaLabel="보기" role={role} />;
}

const itemRole = (role: 'tablist' | 'radiogroup') => (role === 'tablist' ? 'tab' : 'radio');
const tabIndexes = (role: 'tablist' | 'radiogroup') => screen.getAllByRole(itemRole(role)).map((item) => item.getAttribute('tabindex'));
const press = (key: string) => fireEvent.keyDown(document.activeElement as HTMLElement, { key });

describe.each(['tablist', 'radiogroup'] as const)('SegmentedTabs role=%s — 키보드', (role) => {
  const item = (name: string) => screen.getByRole(itemRole(role), { name });

  it('선택한 항목만 Tab 정차점이다 — 나머지는 tabindex -1', () => {
    render(<Stateful role={role} initial="tournament" />);
    expect(tabIndexes(role)).toEqual(['-1', '0', '-1']);
  });

  it('선택된 항목이 없으면 첫 항목이 Tab 정차점이다', () => {
    render(<SegmentedTabs items={buttons} activeId="loading" ariaLabel="보기" role={role} />);
    expect(tabIndexes(role)).toEqual(['0', '-1', '-1']);
  });

  it('→ 는 다음 항목으로 옮기며 선택하고, 정차점도 따라간다', () => {
    render(<Stateful role={role} />);
    item('전체').focus();

    press('ArrowRight');

    expect(item('대회')).toHaveFocus();
    expect(item('대회')).toHaveAttribute(role === 'tablist' ? 'aria-selected' : 'aria-checked', 'true');
    expect(tabIndexes(role)).toEqual(['-1', '0', '-1']);
  });

  it('끝에서 → 는 처음으로, 처음에서 ← 는 끝으로 돈다', () => {
    render(<Stateful role={role} initial="league" />);
    item('리그').focus();
    press('ArrowRight');
    expect(item('전체')).toHaveFocus();

    press('ArrowLeft');
    expect(item('리그')).toHaveFocus();
  });

  it('Home·End 는 처음·끝으로 간다', () => {
    render(<Stateful role={role} initial="tournament" />);
    item('대회').focus();

    press('End');
    expect(item('리그')).toHaveFocus();
    press('Home');
    expect(item('전체')).toHaveFocus();
  });

  it('비활성 항목은 건너뛰고 거기에 정차하지 않는다', () => {
    const items = [buttons[0], { ...buttons[1], disabled: true }, buttons[2]];
    render(<Stateful role={role} items={items} />);
    expect(tabIndexes(role)).toEqual(['0', '-1', '-1']);
    item('전체').focus();

    press('ArrowRight');

    expect(item('리그')).toHaveFocus();
  });

  it('수정 키를 함께 누른 방향키는 건드리지 않는다(브라우저·화면 읽기 프로그램 단축키)', () => {
    render(<Stateful role={role} />);
    item('전체').focus();

    fireEvent.keyDown(item('전체'), { key: 'ArrowRight', altKey: true });

    expect(item('전체')).toHaveFocus();
  });
});

// APG: a tablist is horizontal — Up/Down stay with the page; a radiogroup answers all four arrows.
describe('SegmentedTabs — 위·아래 방향키', () => {
  it('radiogroup 은 ↓·↑ 로도 옮기며 선택한다', () => {
    render(<Stateful role="radiogroup" initial="tournament" />);
    screen.getByRole('radio', { name: '대회' }).focus();

    press('ArrowDown');
    expect(screen.getByRole('radio', { name: '리그' })).toHaveFocus();
    press('ArrowUp');
    expect(screen.getByRole('radio', { name: '대회' })).toHaveFocus();
  });

  it('tablist 는 ↓·↑ 를 가로채지 않는다 — 포커스도 선택도 그대로, 기본 동작(스크롤)을 막지 않는다', () => {
    render(<Stateful role="tablist" initial="tournament" />);
    const tab = screen.getByRole('tab', { name: '대회' });
    tab.focus();

    for (const key of ['ArrowDown', 'ArrowUp']) {
      const notPrevented = fireEvent.keyDown(tab, { key });
      expect(notPrevented).toBe(true);
    }

    expect(tab).toHaveFocus();
    expect(tab).toHaveAttribute('aria-selected', 'true');
  });
});

describe('SegmentedTabs role=tablist — 링크 탭', () => {
  const links: SegmentedTabsItem[] = [
    { id: 'a', label: '가', href: '/a' },
    { id: 'b', label: '나', href: '/b' },
  ];

  it('방향키는 포커스만 옮기고 열지 않는다 — 누를 때마다 화면을 바꾸면 안 된다', () => {
    const onSelect = vi.fn();
    render(<SegmentedTabs items={links} activeId="a" onSelect={onSelect} ariaLabel="보기" role="tablist" />);
    screen.getByRole('tab', { name: '가' }).focus();

    press('ArrowRight');

    expect(screen.getByRole('tab', { name: '나' })).toHaveFocus();
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('Space 로도 연다(링크는 Enter 만 기본 동작이다)', () => {
    const onSelect = vi.fn();
    render(<SegmentedTabs items={links} activeId="a" onSelect={onSelect} ariaLabel="보기" role="tablist" />);
    screen.getByRole('tab', { name: '나' }).focus();

    press(' ');

    expect(onSelect).toHaveBeenCalledWith('b');
  });
});

describe('SegmentedTabs — 역할이 없으면 지금처럼 항목마다 Tab 정차', () => {
  it('tabindex 를 붙이지 않고 방향키로 포커스를 옮기지 않는다', () => {
    render(<SegmentedTabs items={buttons} activeId="all" ariaLabel="보기" />);
    const first = screen.getAllByRole('button')[0];
    first.focus();

    fireEvent.keyDown(first, { key: 'ArrowRight' });

    expect(screen.getAllByRole('button').map((button) => button.hasAttribute('tabindex'))).toEqual([false, false, false]);
    expect(first).toHaveFocus();
  });
});

describe('onRadioFocusKeyDown — 고르는 즉시 닫히는 라디오 묶음', () => {
  it('방향키는 포커스만 옮기고 고르지 않는다(고르면 시트가 닫힌다)', () => {
    const onPick = vi.fn();
    render(
      <div role="radiogroup" aria-label="공개 범위" onKeyDown={onRadioFocusKeyDown}>
        {['전체', '팀원'].map((name) => (
          <button key={name} type="button" role="radio" aria-checked={false} onClick={onPick}>{name}</button>
        ))}
      </div>,
    );
    screen.getByRole('radio', { name: '전체' }).focus();

    press('ArrowDown');

    expect(screen.getByRole('radio', { name: '팀원' })).toHaveFocus();
    expect(onPick).not.toHaveBeenCalled();
  });
});
