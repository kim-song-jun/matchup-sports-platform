import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ToggleStateLabel } from './toggle-state-label';

describe('ToggleStateLabel', () => {
  it('켜짐은 작은 글씨 대비를 지키는 blue700 으로 그린다 (blue500 은 흰 카드 위 3.71:1)', () => {
    render(<ToggleStateLabel on />);

    expect(screen.getByText('ON')).toHaveStyle({ color: 'var(--blue700)' });
  });

  it('꺼짐은 캡션 색 OFF, 저장 중은 상태와 무관하게 ···', () => {
    const { rerender } = render(<ToggleStateLabel on={false} />);
    expect(screen.getByText('OFF')).toHaveStyle({ color: 'var(--text-caption)' });

    rerender(<ToggleStateLabel on={false} pending />);
    expect(screen.getByText('···')).toBeInTheDocument();
    expect(screen.queryByText('OFF')).not.toBeInTheDocument();
  });

  it('보조기술에는 읽히지 않는다 — 상태는 스위치의 aria-checked 가 말한다', () => {
    render(<ToggleStateLabel on />);

    expect(screen.getByText('ON')).toHaveAttribute('aria-hidden', 'true');
  });
});
