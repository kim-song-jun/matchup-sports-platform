/**
 * 페이지네이션 버튼의 글자 크기 (2026-09-08 alpha 실측 · ultracode 감사).
 *
 * `text-[length:var(--font-size-label)] font-medium` 으로 13px/500 을 의도했는데
 * 실제로는 **브라우저 기본 16px/400** 으로 렌더되고 있었다.
 *
 * 원인은 CSS Cascade Layers 다. `globals.css` 는 `@import "tailwindcss"` 만 있고 `@layer` 선언이
 * 하나도 없다 — Tailwind 유틸리티는 자기 `@layer utilities` 안에 있는 반면,
 * 같은 파일의 `button, input, textarea, select, option { font: inherit; }` 는 **레이어 밖**이다.
 * 스펙상 레이어 밖 스타일은 특이도·순서와 무관하게 레이어 안 스타일을 항상 이긴다.
 * 그래서 그 리셋이 font-size/weight 를 조상 값으로 되돌려 Tailwind 지정을 무효화했다.
 *
 * 인라인 style 은 그 리셋보다 우선하므로 이 컴포넌트에서만 확실히 이긴다.
 * 리셋 자체를 `@layer base` 로 옮기는 근본 수정은 하지 않았다 — 저장소의 `tm-btn-*` 버튼들이
 * 정상 렌더되는 것도 그 unlayered 우선순위 덕이라, 전수 조사 없이 옮기면 다른 버튼이 깨진다.
 */
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { PaginationBar } from './pagination-bar';

function renderBar() {
  return render(
    <PaginationBar page={2} totalPages={5} total={100} limit={20} onPageChange={vi.fn()} />,
  );
}

describe('PaginationBar — 글자 크기', () => {
  it('모든 버튼이 인라인으로 크기·굵기를 지정한다 — Tailwind 유틸만으로는 리셋에 눌린다', () => {
    const { container } = renderBar();
    const buttons = [...container.querySelectorAll('button')];

    expect(buttons.length).toBeGreaterThanOrEqual(3);
    buttons.forEach((b) => {
      expect(b.style.fontSize).toBe('var(--font-size-label)');
      expect(b.style.fontWeight).toBe('500');
    });
  });

  it('크기를 Tailwind 유틸리티에 다시 맡기지 않는다', () => {
    const { container } = renderBar();
    const buttons = [...container.querySelectorAll('button')];

    // 이 유틸이 클래스로 돌아오면 "고쳤다고 생각하지만 실제로는 안 먹는" 상태로 되돌아간다.
    buttons.forEach((b) => {
      expect(b.className).not.toContain('text-[length:var(--font-size-label)]');
      expect(b.className).not.toContain('font-medium');
    });
  });

  it('44px 터치 타깃은 그대로다 — 이 변경이 되돌리지 않았는지', () => {
    const { container } = renderBar();

    [...container.querySelectorAll('button')].forEach((b) => {
      expect(b.className).toContain('min-w-[44px]');
      expect(b.className).toContain('min-h-[44px]');
    });
  });
});

describe('PaginationBar — 쪽 번호 줄', () => {
  it('6쪽이면 넓은 화면에서 보일 번호가 모두 버튼으로 있고 지금 쪽만 현재 쪽이다', () => {
    render(<PaginationBar page={3} totalPages={6} total={118} limit={20} onPageChange={vi.fn()} />);

    for (let n = 1; n <= 6; n += 1) {
      expect(screen.getByRole('button', { name: `${n}페이지` })).toBeInTheDocument();
    }
    expect(screen.getByRole('button', { name: '3페이지' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('button', { name: '2페이지' })).not.toHaveAttribute('aria-current');
  });
});

describe('PaginationBar — 키보드 초점', () => {
  const bar = (props: { page: number; loading?: boolean }, onPageChange = vi.fn()) => (
    <PaginationBar totalPages={3} total={60} limit={20} onPageChange={onPageChange} {...props} />
  );

  it('누른 뒤 새 페이지를 기다리는 동안에도, 마지막 페이지에 닿아도 초점이 그 버튼에 남는다', async () => {
    const user = userEvent.setup();
    const { rerender } = render(bar({ page: 2 }));
    const next = screen.getByRole('button', { name: '다음 페이지' });
    await user.click(next);

    rerender(bar({ page: 2, loading: true }));
    expect(next).toHaveFocus();
    rerender(bar({ page: 3 }));
    expect(next).toHaveFocus();
    // 잠긴 채로는 새로 초점을 받을 수도 있어야 한다 — `disabled` 는 여기서 걸린다.
    next.blur();
    next.focus();
    expect(next).toHaveFocus();
  });

  it('기다리는 동안과 양 끝에서는 눌러도 이동하지 않고, 잠긴 것으로 읽힌다', async () => {
    const user = userEvent.setup();
    const onPageChange = vi.fn();
    const { rerender } = render(bar({ page: 1, loading: true }, onPageChange));
    for (const name of ['이전 페이지', '2페이지', '다음 페이지']) {
      expect(screen.getByRole('button', { name })).toHaveAttribute('aria-disabled', 'true');
      // 전역 `button { cursor: pointer }` 가 유틸리티 클래스를 이겨서 인라인으로 준다.
      expect(screen.getByRole('button', { name }).style.cursor).toBe('default');
      await user.click(screen.getByRole('button', { name }));
    }
    rerender(bar({ page: 1 }, onPageChange));
    await user.click(screen.getByRole('button', { name: '이전 페이지' }));
    rerender(bar({ page: 3 }, onPageChange));
    await user.click(screen.getByRole('button', { name: '다음 페이지' }));
    expect(onPageChange).not.toHaveBeenCalled();

    expect(screen.getByRole('button', { name: '2페이지' }).style.cursor).toBe('');
    await user.click(screen.getByRole('button', { name: '2페이지' }));
    expect(onPageChange).toHaveBeenCalledExactlyOnceWith(2);
  });
});
