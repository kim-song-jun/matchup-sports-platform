import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { LiveOpsButton, TournamentDetailHeader } from './tournament-detail-header';

const renderHeader = () =>
  render(
    <TournamentDetailHeader
      title="서울 풋살 챔피언십"
      meta="서울 풋살장 · 2026. 12. 20. · 8팀"
      listHref="/admin/tournaments"
      statusMenu={<span data-testid="status-menu">칩</span>}
      actions={<button type="button">설정</button>}
    />,
  );

describe('TournamentDetailHeader', () => {
  it('뒤로 링크·대회명(h1)·상태 칩 자리·meta 한 줄·행동 줄을 그린다', () => {
    renderHeader();

    expect(screen.getByRole('link', { name: '대회 목록으로' })).toHaveAttribute('href', '/admin/tournaments');
    expect(screen.getByRole('heading', { level: 1, name: '서울 풋살 챔피언십' })).toBeInTheDocument();
    expect(screen.getByTestId('status-menu')).toBeInTheDocument();
    expect(screen.getByText('서울 풋살장 · 2026. 12. 20. · 8팀')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '설정' })).toBeInTheDocument();
  });

  it('행동 줄은 상태 칩 뒤에서 오른쪽 끝으로 밀린다 — 데스크톱 한 줄에서 ⋯ 가 끝에 선다', () => {
    const { container } = renderHeader();

    const chip = screen.getByTestId('status-menu').parentElement as HTMLElement;
    const actions = screen.getByRole('button', { name: '설정' }).parentElement as HTMLElement;
    expect(chip.compareDocumentPosition(actions) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(actions).toHaveClass('ml-auto');
    // 자동 여백은 행동 줄 하나에만 있다 — 둘이면 여백이 갈라진다.
    expect(container.querySelectorAll('.ml-auto')).toHaveLength(1);
  });
});

describe('LiveOpsButton', () => {
  it('접근할 수 있으면 운영 화면으로 가는 링크다', () => {
    render(<LiveOpsButton href="/admin/live/tournament-1/operations" />);
    expect(screen.getByRole('link', { name: /현장 운영/ })).toHaveAttribute('href', '/admin/live/tournament-1/operations');
  });

  it('reasonLabel 이 있으면 링크 대신 비활성 버튼이고 사유가 보인다', () => {
    render(<LiveOpsButton href="/admin/live/tournament-1/operations" reasonLabel="스태프 배정이 필요해요" />);

    expect(screen.queryByRole('link', { name: /현장 운영/ })).not.toBeInTheDocument();
    const disabled = screen.getByRole('button', { name: /현장 운영/ });
    expect(disabled).toBeDisabled();
    expect(disabled).toHaveTextContent('스태프 배정이 필요해요');
  });

  it('label 로 이름을 바꾸면 링크와 비활성 버튼 모두 그 이름을 쓴다', () => {
    const { rerender } = render(<LiveOpsButton href="/x" label="운영 보드" />);
    expect(screen.getByRole('link', { name: /운영 보드/ })).toHaveAttribute('href', '/x');
    rerender(<LiveOpsButton href="/x" label="운영 보드" reasonLabel="사유" />);
    expect(screen.getByRole('button', { name: /운영 보드/ })).toBeDisabled();
  });
});
