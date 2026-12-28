import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { LineupTodoCard } from '@/components/lineup/lineup-todo-card';

vi.mock('@/hooks/use-v1-api', () => ({
  useV1LineupTodos: () => ({ data: undefined, isError: true, refetch: vi.fn() }),
}));

describe('라인업 할 일 카드', () => {
  it('조회가 실패하면 조용히 사라지지 않고 오류와 재시도를 보여준다', () => {
    render(<LineupTodoCard />);

    // 실패를 감추면 "할 일이 없는 것"과 구분되지 않아 경기 당일까지 라인업이 비어 있게 된다.
    expect(screen.getByRole('alert')).toHaveTextContent('불러오지 못했어요');
    expect(screen.getByRole('button', { name: '다시 불러오기' })).toBeInTheDocument();
  });
});
