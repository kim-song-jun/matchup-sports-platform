import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AddTeamsDialog } from './add-teams-dialog';

const mutate = vi.fn();
vi.mock('@/hooks/admin/use-v1-admin-tournaments', () => ({
  useV1AddTournamentTeams: () => ({ mutate, reset: vi.fn(), isPending: false, error: null }),
  useV1AdminTournaments: () => ({ data: { items: [{ id: 'first', title: '제1회' }, { id: 'second', title: '제2회' }] }, error: null }),
  useV1AdminTournamentRegistrations: (id: string) => ({
    data: id
      ? {
          items: [
            { teamId: 'a', teamName: '서울 의대', status: 'confirmed', playerCount: 22 },
            { teamId: 'b', teamName: '조선 의대', status: 'confirmed', playerCount: 21 },
            { teamId: 'c', teamName: '취소팀', status: 'cancelled', playerCount: 0 },
          ],
        }
      : undefined,
    isPending: !id,
    error: null,
  }),
}));
vi.mock('@/hooks/admin/use-v1-admin-moderation', () => ({
  useV1AdminTeams: () => ({ data: { items: [{ teamId: 'z', name: '동국 약대', memberCount: 9 }] }, isPending: false, error: null }),
}));

const open = () =>
  render(
    <AddTeamsDialog open onClose={vi.fn()} tournamentId="second" sportId="soccer" registeredTeamIds={new Set(['b'])} showToast={vi.fn()} />,
  );

describe('AddTeamsDialog', () => {
  it('지난 대회의 확정 팀을 골라 그 대회 id 와 함께 보낸다 — 이미 있는 팀은 못 고른다', () => {
    open();
    expect(screen.queryByRole('option', { name: '제2회' })).toBeNull();
    fireEvent.change(screen.getByLabelText('팀과 명단을 가져올 대회'), { target: { value: 'first' } });
    expect(screen.queryByText('취소팀')).toBeNull();
    expect(screen.getByRole('checkbox', { name: /조선 의대/ })).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: /서울 의대/ }));
    fireEvent.click(screen.getByRole('button', { name: '1팀 추가' }));
    expect(mutate).toHaveBeenLastCalledWith({ teamIds: ['a'], sourceTournamentId: 'first' }, expect.anything());
  });

  it('검색으로 고른 팀은 지난 대회 id 없이 보낸다', () => {
    open();
    fireEvent.click(screen.getByRole('button', { name: '팀 검색' }));
    fireEvent.click(screen.getByRole('checkbox', { name: /동국 약대/ }));
    fireEvent.click(screen.getByRole('button', { name: '1팀 추가' }));
    expect(mutate).toHaveBeenLastCalledWith({ teamIds: ['z'] }, expect.anything());
  });
});
