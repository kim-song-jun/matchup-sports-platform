import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { StagePlan } from '@/types/stage-plan';
import { StagePlanVisualFlow } from './stage-plan-visual-flow';

const samplePlan: StagePlan = {
  version: 1,
  autoAdvance: true,
  stages: [
    {
      key: 'pre',
      name: '예선',
      pools: [
        { key: 'pre-a', name: 'A조', format: 'league', capacity: 4, legs: 1, sources: [] },
        { key: 'pre-b', name: 'B조', format: 'league', capacity: 4, legs: 1, sources: [] },
      ],
    },
    {
      key: 'finals',
      name: '결선',
      pools: [
        {
          key: 'final-ko',
          name: '4강 토너먼트',
          format: 'knockout',
          capacity: 4,
          legs: 1,
          thirdPlace: true,
          sources: [
            { poolKey: 'pre-a', rank: 1 },
            { poolKey: 'pre-b', rank: 2 },
            { poolKey: 'pre-b', rank: 1 },
            { poolKey: 'pre-a', rank: 2 },
          ],
        },
      ],
    },
  ],
};

describe('StagePlanVisualFlow', () => {
  it('단계와 조별 풀리그·토너먼트 진출 출처를 시각 카드로 요약하고 탐색 콜백을 호출한다', () => {
    const onSelectPool = vi.fn();
    render(<StagePlanVisualFlow plan={samplePlan} mode="navigate" selectedPoolKey="pre-a" onSelectPool={onSelectPool} />);

    expect(screen.getByText('1단계')).toBeInTheDocument();
    expect(screen.getByText('2단계')).toBeInTheDocument();
    expect(screen.getByText('A조 1·2위')).toBeInTheDocument();
    expect(screen.getByText('B조 1·2위')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /4강 토너먼트/ }));
    expect(onSelectPool).toHaveBeenCalledWith('finals', 'final-ko');
  });

  it('편집 모드에서 편성 방식 전환·편성 추가·다음 단계 콜백을 호출한다', () => {
    const onTogglePoolFormat = vi.fn();
    const onAddPool = vi.fn();
    const onAddStage = vi.fn();

    render(
      <StagePlanVisualFlow
        plan={samplePlan}
        mode="edit"
        onTogglePoolFormat={onTogglePoolFormat}
        onAddPool={onAddPool}
        onAddStage={onAddStage}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'A조 방식 전환 (토너먼트)' }));
    expect(onTogglePoolFormat).toHaveBeenCalledWith(0, 0);

    const addPoolButtons = screen.getAllByRole('button', { name: '편성 추가' });
    fireEvent.click(addPoolButtons[0]);
    expect(onAddPool).toHaveBeenCalledWith(0);

    fireEvent.click(screen.getByRole('button', { name: '다음 단계' }));
    expect(onAddStage).toHaveBeenCalledOnce();
  });
});
