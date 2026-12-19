import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import AdminOperationFlagsPage from './page';

vi.mock('@/components/admin', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/components/admin')>()),
  OperationFlagTogglePanel: () => <div data-testid="flag-panel" />,
}));

describe('AdminOperationFlagsPage', () => {
  it('제목 아래에는 변경이 감사 기록에 남는다는 사실만 말하고 카드가 말하는 내용을 되풀이하지 않는다', () => {
    render(<AdminOperationFlagsPage />);

    expect(screen.getByRole('heading', { name: '경기 운영 플래그' })).toBeInTheDocument();
    expect(screen.getByText('모든 변경은 감사 기록에 남아요.')).toBeInTheDocument();
    expect(screen.queryByText(/카드 설명에서 확인할 수 있고/)).not.toBeInTheDocument();
    expect(screen.getByTestId('flag-panel')).toBeInTheDocument();
  });
});
