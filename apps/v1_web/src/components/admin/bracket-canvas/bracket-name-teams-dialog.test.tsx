import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { listBracketNameSlots } from '@/lib/bracket-name-slots';
import type { V1AdminBracketFixture, V1AdminTournamentBracket, V1AdminTournamentRegistration } from '@/types/api';
import { BracketNameTeamsDialog } from './bracket-name-teams-dialog';

const mutateAsync = vi.fn().mockResolvedValue({ fixtureCount: 2, sideCount: 2 });
vi.mock('@/hooks/use-v1-bracket-canvas', () => ({ useV1AssignTeamsByName: () => ({ mutateAsync, isPending: false }) }));

const fixture = (overrides: Partial<V1AdminBracketFixture>) => ({
  groupId: 'league', homeRegistrationId: null, awayRegistrationId: null, homeSlotId: null, awaySlotId: null,
  homeDisplayLabel: '대전', awayDisplayLabel: '포항', game: { state: 'SCHEDULED', hasOfficialResult: false }, ...overrides,
}) as V1AdminBracketFixture;
const groups = [
  { id: 'league', phase: 'group', groupTeams: [] },
  { id: 'other', phase: 'group', groupTeams: [{ registrationId: 'reg-3' }] },
  { id: 'final', phase: 'final', groupTeams: [] },
] as unknown as V1AdminTournamentBracket['groups'];
const slot = (label: string, count: number, blockedIds: string[] = []) => ({ label, count, blockedIds: new Set(blockedIds), spansGroups: false });

describe('임시 이름에 팀 넣기', () => {
  it('팀도 자리도 없는 조별·시작 전 칸만 이름별로 센다', () => {
    expect(listBracketNameSlots([
      fixture({}),
      fixture({ homeRegistrationId: 'reg-1', awayDisplayLabel: '대전' }),
      fixture({ homeSlotId: 'slot-1', awayDisplayLabel: null }),
      fixture({ groupId: 'final' }),
      fixture({ game: { state: 'ENDED', hasOfficialResult: true } as V1AdminBracketFixture['game'] }),
    ], groups)).toEqual([slot('대전', 2, ['reg-3']), slot('포항', 1, ['reg-3'])]);
  });

  it('다른 조 팀은 막고, 여러 조에 적힌 이름은 표시한다', () => {
    const [daejeon, pohang] = listBracketNameSlots([fixture({}), fixture({ groupId: 'other', homeDisplayLabel: '대전', awayDisplayLabel: null })], groups);
    expect(daejeon).toMatchObject({ label: '대전', count: 2, spansGroups: true });
    expect(pohang).toMatchObject({ label: '포항', spansGroups: false, blockedIds: new Set(['reg-3']) });
  });

  it('고른 이름만 보내고, 이미 고른 팀은 다른 이름에서 고를 수 없다', async () => {
    const onClose = vi.fn();
    render(
      <BracketNameTeamsDialog
        tournamentId="t1"
        names={[slot('대전', 4, ['reg-3']), slot('포항', 26)]}
        teams={[{ id: 'reg-1', teamName: '대전 U12' }, { id: 'reg-2', teamName: '포항 U12' }, { id: 'reg-3', teamName: '수원 U12' }] as V1AdminTournamentRegistration[]}
        placedIds={new Set(['reg-2'])}
        teamsStatus="success"
        onClose={onClose}
        showToast={vi.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: '팀을 골라 주세요' })).toBeDisabled();

    expect(screen.getAllByRole('option', { name: '포항 U12 (이미 대진에 있음)' })).toHaveLength(2);

    expect(screen.getByRole('option', { name: '수원 U12 (다른 조)' })).toBeDisabled();

    fireEvent.change(screen.getByLabelText(/대전/), { target: { value: 'reg-1' } });
    expect(screen.getAllByRole('option', { name: '대전 U12 (선택됨)' })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: '1개 이름 · 4곳에 넣기' }));

    await vi.waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(mutateAsync).toHaveBeenCalledWith([{ label: '대전', registrationId: 'reg-1' }]);
  });
});
