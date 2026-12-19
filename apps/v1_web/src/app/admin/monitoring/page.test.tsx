import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import AdminMonitoringPage from './page';

vi.mock('./monitoring-client', () => ({ MonitoringClient: () => <div data-testid="monitoring-body" /> }));

describe('AdminMonitoringPage', () => {
  it('제목 아래에 탭 이름을 나열하는 소개 문장을 두지 않는다', () => {
    render(<AdminMonitoringPage />);

    expect(screen.getByRole('heading', { name: '모니터링' })).toBeInTheDocument();
    expect(screen.queryByText(/한 화면에서 살펴봐요/)).not.toBeInTheDocument();
    expect(screen.getByTestId('monitoring-body')).toBeInTheDocument();
  });
});
