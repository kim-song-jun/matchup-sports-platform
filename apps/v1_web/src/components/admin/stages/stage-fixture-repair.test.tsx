import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StagePlanView, StagePoolView } from '@/types/stage-plan';
import { StageFixtureRepair } from './stage-fixture-repair';

const state = vi.hoisted(() => ({ confirm: vi.fn(), repair: vi.fn(), addFixture: vi.fn() }));
vi.mock('@/hooks/use-stage-plan', () => ({
  useStagePlan: () => ({ repair: { mutateAsync: state.repair, isPending: false } }),
  useAddStagePoolFixture: () => ({ mutateAsync: state.addFixture, isPending: false }),
}));
vi.mock('@/components/v1-ui/confirm-modal', () => ({ useConfirm: () => ({ confirm: state.confirm, ConfirmModal: null }) }));

const view = {
  revision: 4,
  registrations: [
    { id: 'r1', team: { name: '가팀' } },
    { id: 'r2', team: { name: '나팀' } },
  ],
} as StagePlanView;
const pool = { key: 'league-a', format: 'league', registrationIds: ['r1', 'r2'], fixtureIds: [], removedFixtures: [{ id: 'fx-9', round: '1라운드', fixtureNumber: 9 }] } as unknown as StagePoolView;

function chooseRestore() {
  fireEvent.click(screen.getByText('미시작 경기 삭제·복원 / 취소·무효 재경기'));
  fireEvent.change(screen.getByLabelText('변경할 경기'), { target: { value: 'restore:fx-9' } });
  fireEvent.change(screen.getByLabelText('경기 변경 사유'), { target: { value: '빠진 경기 복원' } });
  fireEvent.click(screen.getByRole('button', { name: '경기 변경 적용' }));
}

beforeEach(() => { vi.clearAllMocks(); state.repair.mockResolvedValue({}); state.addFixture.mockResolvedValue({}); });

describe('StageFixtureRepair 확인 창', () => {
  it('보관되는 기록과 다시 확인할 것, 다음 단계로 못 가는 결과만 안내하고 거절하면 요청하지 않는다', async () => {
    state.confirm.mockResolvedValue(false);
    render(<StageFixtureRepair tournamentId="t-1" view={view} pool={pool} fixtures={[]} />);
    chooseRestore();
    await waitFor(() => expect(state.confirm).toHaveBeenCalledOnce());
    const { message } = state.confirm.mock.calls[0][0] as { message: string };
    expect(message).toBe('이전 기록은 보관해요. 복원한 경기의 일정·장소는 다시 확인해 주세요. 빠진 경기가 있으면 다음 단계로 자동 진출하지 않아요.');
    expect(message).not.toMatch(/경기 ID|재정의/);
    expect(state.repair).not.toHaveBeenCalled();
  });

  it('확인하면 고른 경기와 작업, 사유, 현재 revision 으로 복원을 요청한다', async () => {
    state.confirm.mockResolvedValue(true);
    render(<StageFixtureRepair tournamentId="t-1" view={view} pool={pool} fixtures={[]} />);
    chooseRestore();
    await waitFor(() => expect(state.repair).toHaveBeenCalledWith({ expectedRevision: 4, fixtureId: 'fx-9', action: 'restore', reason: '빠진 경기 복원' }));
  });

  it('동점 결정전 · 추가 경기 만들기 패널에서 팀·미정(TBD)과 순위표 제외 옵션으로 추가 경기를 만든다', async () => {
    render(<StageFixtureRepair tournamentId="t-1" view={view} pool={pool} fixtures={[]} />);
    fireEvent.click(screen.getByText('동점 결정전 · 추가 경기 만들기'));
    fireEvent.change(screen.getByLabelText('홈 팀 (선택)'), { target: { value: 'r1' } });
    fireEvent.change(screen.getByLabelText('원정 팀 (선택)'), { target: { value: 'r2' } });
    fireEvent.change(screen.getByLabelText('추가 경기 사유 (선택)'), { target: { value: '2위 결정전' } });
    fireEvent.click(screen.getByRole('button', { name: '추가 경기 만들기' }));
    await waitFor(() =>
      expect(state.addFixture).toHaveBeenCalledWith({
        expectedRevision: 4,
        poolKey: 'league-a',
        round: '동점 결정전',
        homeRegistrationId: 'r1',
        awayRegistrationId: 'r2',
        excludeFromStandings: true,
        reason: '2위 결정전',
      }),
    );
    expect(await screen.findByText('추가 경기를 만들었어요.')).toBeInTheDocument();
  });
});
