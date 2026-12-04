import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StagePlanView, StagePoolView } from '@/types/stage-plan';
import { StageFixtureRepair } from './stage-fixture-repair';

const state = vi.hoisted(() => ({ confirm: vi.fn(), repair: vi.fn() }));
vi.mock('@/hooks/use-stage-plan', () => ({ useStagePlan: () => ({ repair: { mutateAsync: state.repair, isPending: false } }) }));
vi.mock('@/components/v1-ui/confirm-modal', () => ({ useConfirm: () => ({ confirm: state.confirm, ConfirmModal: null }) }));

const view = { revision: 4 } as StagePlanView;
const pool = { fixtureIds: [], removedFixtures: [{ id: 'fx-9', round: '1라운드', fixtureNumber: 9 }] } as unknown as StagePoolView;

function chooseRestore() {
  fireEvent.click(screen.getByText('미시작 경기 삭제·복원 / 취소·무효 재경기'));
  fireEvent.change(screen.getByLabelText('변경할 경기'), { target: { value: 'restore:fx-9' } });
  fireEvent.change(screen.getByLabelText('경기 변경 사유'), { target: { value: '빠진 경기 복원' } });
  fireEvent.click(screen.getByRole('button', { name: '경기 변경 적용' }));
}

beforeEach(() => { vi.clearAllMocks(); state.repair.mockResolvedValue({}); });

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
});
