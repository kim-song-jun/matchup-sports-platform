import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { SubstitutionSheet } from './substitution-sheet';
import type { GameLineup, GameSide } from '@/types/game-operations';

const SIDE = { id: 'home', gameId: 'g', sideKey: 'HOME', teamId: null, displayNameSnapshot: '강남', createdAt: '', updatedAt: '' } as GameSide;

const lineups = (started: readonly boolean[]) => [{
  sideId: 'home', state: 'SUBMITTED', revision: 1, invalidatedAt: null,
  participants: started.map((value, index) => ({ id: `p${index}`, sideId: 'home', displayNameSnapshot: `선수${index}`, jerseyNumber: index + 1, started: value })),
}] as unknown as GameLineup[];

function renderSheet(started: readonly boolean[], starterLimit: number | null) {
  const onChooseStarters = vi.fn();
  render(
    <SubstitutionSheet
      sides={[SIDE]}
      lineups={lineups(started)}
      onPitchParticipantIds={new Set(started.flatMap((value, index) => (value ? [`p${index}`] : [])))}
      remainingOf={() => null}
      remainingLabelOf={() => null}
      onSubmit={vi.fn()}
      starterLimit={starterLimit}
      onChooseStarters={onChooseStarters}
    />,
  );
  return onChooseStarters;
}

describe('SubstitutionSheet — 선발과 후보', () => {
  it('선발을 안 고른 팀에는 고를 칸 대신 선발 정하기를 보여 준다', () => {
    const onChooseStarters = renderSheet([true, true, true], 2);
    expect(screen.getByText('선발을 먼저 정해야 교체할 수 있어요')).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: '들어옴' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '선발 정하기' }));
    expect(onChooseStarters).toHaveBeenCalledWith('home');
  });

  it('후보가 없는 팀에는 이유를 말한다', () => {
    renderSheet([true, true], 2);
    expect(screen.getByText('들어올 수 있는 후보가 없어요')).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: '들어옴' })).toBeNull();
    expect(screen.queryByRole('button', { name: '선발 정하기' })).toBeNull();
  });

  it('후보가 있으면 후보만 들어옴에 나온다', () => {
    renderSheet([true, true, false], 2);
    const incoming = screen.getByRole('group', { name: '들어옴' });
    expect(incoming).toHaveTextContent('선수2');
    expect(incoming).not.toHaveTextContent('선수0');
  });

  it('선발을 나누지 않는 경기는 전원을 고를 수 있다', () => {
    renderSheet([true, true], null);
    expect(screen.getByRole('group', { name: '들어옴' })).toHaveTextContent('선수1');
  });
});
