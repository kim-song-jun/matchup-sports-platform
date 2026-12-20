import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { TournamentFlowNav } from './tournament-flow-nav';

describe('TournamentFlowNav — 비활성 다음 단계 버튼', () => {
  it('이름은 단계 이름이고 안내 문구는 설명으로 따로 읽힌다', () => {
    render(
      <TournamentFlowNav
        prev={{ href: '/info', label: '대회 정보' }}
        next={{ href: '/results', label: '최종결과', enabled: false, disabledHint: '대회 종료 후 공개' }}
      />,
    );

    const button = screen.getByRole('button', { name: '최종결과' });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription('대회 종료 후 공개');
  });

  // .tm-btn:disabled 는 안의 모든 자식을 절반으로 흐리게 한다 — 이유 문구가 버튼 안에 있으면 1.5:1 로 안 읽힌다.
  it('이유 문구는 비활성 버튼 밖에 있어 버튼의 흐림을 받지 않고, 버튼 자체도 투명도로 흐리지 않는다', () => {
    render(
      <TournamentFlowNav
        prev={{ href: '/info', label: '대회 정보' }}
        next={{ href: '/results', label: '최종결과', enabled: false, disabledHint: '대회 종료 후 공개' }}
      />,
    );

    const button = screen.getByRole('button', { name: '최종결과' });
    const hint = screen.getByText('대회 종료 후 공개');
    expect(button.contains(hint)).toBe(false);
    expect(hint.style.opacity).toBe('');
    expect(button.style.opacity).toBe('');
  });

  it('안내 문구가 없으면 설명을 달지 않는다', () => {
    render(
      <TournamentFlowNav
        prev={{ href: '/info', label: '대회 정보' }}
        next={{ href: '/results', label: '최종결과', enabled: false }}
      />,
    );

    const button = screen.getByRole('button', { name: '최종결과' });
    expect(button).not.toHaveAttribute('aria-describedby');
    expect(button).toHaveAccessibleDescription('');
  });
});
