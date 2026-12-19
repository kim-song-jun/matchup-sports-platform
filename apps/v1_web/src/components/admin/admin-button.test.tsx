import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AdminButton } from './admin-button';

describe('AdminButton 누름 자리', () => {
  it('보이는 높이를 어드민 변수로 받고 누름 자리 확장(::before 호스트)을 갖는다', () => {
    render(<AdminButton>저장</AdminButton>);
    const button = screen.getByRole('button', { name: '저장' });
    // 어드민 셸 밖(현장 콘솔)에서는 변수가 없으므로 옛 40px 로 되돌아가야 한다.
    expect(button.className).toContain('h-[var(--admin-control-h,40px)]');
    expect(button).toHaveClass('tm-admin-hit', 'relative');
  });

  it('호출부가 이미 위치를 정했으면(absolute 등) relative 로 덮어쓰지 않는다', () => {
    render(<AdminButton className="absolute right-0 top-3">닫기</AdminButton>);
    const button = screen.getByRole('button', { name: '닫기' });
    expect(button).toHaveClass('absolute', 'tm-admin-hit');
    expect(button).not.toHaveClass('relative');
  });
});
