import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { StageRankConfirmation } from './stage-rank-confirmation';

const state = vi.hoisted(() => ({ save: vi.fn() }));
vi.mock('@/hooks/use-stage-plan', () => ({
  useStagePlan: () => ({
    view: { data: {
      revision: 4,
      config: { stages: [{ key: 'main', name: '본선' }] },
      pools: [{
        key: 'finals', name: '2위 리그', stageKey: 'main', stageName: '본선', format: 'league', complete: true,
        capacity: 3, registrationIds: ['a', 'b', 'c'], overallRankStart: 6,
        rankVersion: 'test-version', rankCandidates: [['a'], ['b'], ['c']],
        standings: ['a', 'b', 'c'].map((registrationId, index) => ({
          registrationId, position: index + 1, points: (3 - index) * 3, wins: 3 - index, draws: 0, losses: index, goalsFor: 3 - index, goalsAgainst: index,
        })),
      }],
      registrations: ['a', 'b', 'c'].map((id, index) => ({ id, team: { name: `참가팀 ${index + 1}` } })),
    } },
    confirmRanks: { mutateAsync: state.save },
  }),
}));

it('승점이 서로 다른 팀끼리도 순위를 교환해 확정한다', async () => {
  state.save.mockResolvedValueOnce(undefined);
  const onSaved = vi.fn();
  render(<StageRankConfirmation tournamentId="tournament" canWrite onSaved={onSaved} />);

  const table = screen.getByRole('table', { name: '본선 2위 리그 순위표' });
  expect(within(table).getByRole('row', { name: /참가팀 3/ })).toHaveTextContent('3');
  expect(within(table).getByRole('columnheader', { name: '득실차' })).toBeInTheDocument();
  const first = screen.getByRole('combobox', { name: '1위 · 전체 6위' });
  expect(within(first).getByRole('option', { name: '참가팀 3' })).toBeEnabled();

  fireEvent.change(first, { target: { value: 'c' } });
  expect(screen.getByRole('combobox', { name: '3위 · 전체 8위' })).toHaveValue('a');
  fireEvent.change(screen.getByRole('combobox', { name: '2위 · 전체 7위' }), { target: { value: 'a' } });
  const save = screen.getByRole('button', { name: '팀 순위 확정' });
  expect(save).toBeDisabled();
  fireEvent.change(screen.getByRole('textbox', { name: '결정 사유' }), { target: { value: '현장 추첨 결과' } });
  fireEvent.click(save);
  await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
  expect(state.save).toHaveBeenCalledWith({
    expectedRevision: 4, poolKey: 'finals', rankVersion: 'test-version', registrationIds: ['c', 'a', 'b'], reason: '현장 추첨 결과',
  });
});
