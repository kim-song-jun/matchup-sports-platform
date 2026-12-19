import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AdminButton } from './admin-button';
import { AdminBoardListSkeleton, AdminPageSkeleton } from './admin-skeleton';
import { AdminSearchInput } from './admin-search-input';

function heightClass(el: Element | null): string {
  const found = el?.className.split(/\s+/).find((token) => token.startsWith('h-[var(--admin-'));
  if (!found) throw new Error(`no admin height class on ${el?.className}`);
  return found;
}

/** The placeholder row that stands in for the filter/toolbar: the first `.flex.gap-2` in the skeleton. */
function toolbarChildren(container: HTMLElement): Element[] {
  const row = container.querySelector('div.flex.gap-2');
  if (!row) throw new Error('toolbar placeholder row missing');
  return [...row.children];
}

describe('어드민 스켈레톤 높이', () => {
  const fieldHeight = () => {
    const { container, unmount } = render(<AdminSearchInput value="" onChange={() => undefined} />);
    const cls = heightClass(container.firstElementChild);
    unmount();
    return cls;
  };
  const buttonHeight = () => {
    const { getByRole, unmount } = render(<AdminButton>저장</AdminButton>);
    const cls = heightClass(getByRole('button'));
    unmount();
    return cls;
  };

  it('게시판 스켈레톤의 필터 자리는 실제 입력 칸과 같은 높이 변수를 쓴다(로딩 뒤 점프 없음)', () => {
    const expected = fieldHeight();
    const { container } = render(<AdminBoardListSkeleton />);
    const placeholders = toolbarChildren(container);
    expect(placeholders.length).toBeGreaterThan(0);
    for (const el of placeholders) expect(heightClass(el)).toBe(expected);
  });

  it('페이지 스켈레톤은 첫 자리를 버튼 높이로, 나머지 필터 자리를 입력 칸 높이로 맞춘다', () => {
    const button = buttonHeight();
    const field = fieldHeight();
    const { container } = render(<AdminPageSkeleton />);
    const [first, ...rest] = toolbarChildren(container);
    expect(heightClass(first)).toBe(button);
    for (const el of rest) expect(heightClass(el)).toBe(field);
  });
});
