import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeFixture, makeGroup, makeSlot } from '@/test/bracket-canvas-fixtures';
import { buildBracketMobileRounds } from '@/lib/bracket-canvas-mobile-model';
import { BracketCanvas } from './bracket-canvas';
import { BracketCanvasMobile } from './bracket-canvas-mobile';
import { ByeSlotEditor } from './bye-slot-editor';

const mocks = vi.hoisted(() => ({ update: vi.fn(), assign: vi.fn(), move: vi.fn() }));
vi.mock('@/hooks/use-v1-api', () => ({}));
vi.mock('@/hooks/admin/use-v1-admin-tournaments', () => ({ useV1UpdateFixture: () => ({ mutateAsync: mocks.update, isPending: false }) }));
vi.mock('@/hooks/use-v1-bracket-canvas', () => ({ useV1SetByeSide: () => ({ mutate: mocks.move, isPending: false }), useV1AssignTournamentSlot: () => ({ mutateAsync: mocks.assign, isPending: false }) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }) }));
afterEach(cleanup);
beforeEach(() => { vi.clearAllMocks(); mocks.update.mockResolvedValue({}); mocks.assign.mockResolvedValue({}); });
const groups = [makeGroup({ id: 'r12', name: '12강', phase: 'round12' }), makeGroup({ id: 'qf', name: '8강', phase: 'quarter' })];
const slot = makeSlot({ id: 'bye', kind: 'BYE', groupId: 'r12', label: '12강 부전승 1', automaticLabel: '12강 부전승 1', displayLabel: null });
const source = makeFixture({ id: 'source', groupId: 'r12', fixtureNumber: 1 });
const fixture = makeFixture({ id: 'q1', groupId: 'qf', fixtureNumber: 5, homeSlotId: slot.id, homeDisplayLabel: null, bracketSources: [{ fixtureId: source.id, side: 'AWAY', outcome: 'WINNER' }] });
const fixtures = [source, fixture];
const common = { tournamentId: 't-1', slot, fixture, groups, slots: [slot], candidates: [{ registrationId: 'r1', teamName: '서울FC' }], canWrite: true, registrationsLoaded: true };

describe('BYE slot editing', () => {
  it('opens an empty standalone canvas slot, independently of selecting the quarter-final', () => {
    const selectBye = vi.fn(), selectFixture = vi.fn();
    render(<BracketCanvas groups={groups} fixtures={fixtures} slots={[slot]} selectedFixtureId={null} pendingRegistrationId={null} canWrite onSelectBye={selectBye} onSelectFixture={selectFixture} onAssignSlot={vi.fn()} onAssignDirect={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: '부전승 12강 부전승 1 편집' }));
    expect(selectBye).toHaveBeenCalledWith('bye');
    expect(selectFixture).not.toHaveBeenCalled();
  });
  it('writes text through the linked quarter-final side and assignment through the shared slot, with no BYE schedule', async () => {
    render(<ByeSlotEditor {...common} />);
    expect(screen.getByText(/연결 위치: 8강 5번 경기 · 홈/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('부전승 위치'), { target: { value: 'AWAY' } });
    expect(mocks.move).toHaveBeenCalledWith({ slotId: 'bye', side: 'AWAY', expectedSide: 'HOME' }, expect.any(Object));
    expect(screen.queryByLabelText('경기 번호')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('경기 시각')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('표시 문구'), { target: { value: '조 1위 중 5위' } });
    fireEvent.click(screen.getByRole('button', { name: '문구 저장' }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith({ fixtureId: 'q1', homeDisplayLabel: '조 1위 중 5위' }));
    fireEvent.change(screen.getByLabelText('배정팀'), { target: { value: 'r1' } });
    fireEvent.click(screen.getByRole('button', { name: '팀 저장' }));
    await waitFor(() => expect(mocks.assign).toHaveBeenCalledWith({ slotId: 'bye', registrationId: 'r1' }));
  });
  it('moves a bye into the winning branch of another fixture', () => {
    const other = makeFixture({ id: 'q2', groupId: 'qf', fixtureNumber: 6,
      bracketSources: [{ fixtureId: 'source2', side: 'AWAY', outcome: 'WINNER' }] });
    render(<ByeSlotEditor {...common} fixtures={[fixture, other]} />);
    fireEvent.change(screen.getByLabelText('부전승 위치'), { target: { value: 'q2AWAY' } });
    expect(mocks.move).toHaveBeenCalledWith({ slotId: 'bye', sourceFixtureId: 'q1', expectedSide: 'HOME',
      targetFixtureId: 'q2', side: 'AWAY', expectedOrigin: 'source2' }, expect.any(Object));
  });
  it('offers a group-stage ENTRY team for the BYE while excluding already selected knockout teams', async () => {
    const stage = makeGroup({ id: 'stage', phase: 'group', name: 'A조' });
    const allSlots = [slot,
      makeSlot({ id: 'stage-team', groupId: stage.id, kind: 'ENTRY', registrationId: 'r1' }),
      makeSlot({ id: 'other-bye', groupId: 'r12', kind: 'BYE', registrationId: 'r2' }),
      makeSlot({ id: 'other-rank', groupId: 'r12', kind: 'GROUP_RANK', registrationId: 'r3' }),
    ];
    render(<ByeSlotEditor {...common} groups={[stage, ...groups]} slots={allSlots} candidates={[
      { registrationId: 'r1', teamName: '조별 A팀' },
      { registrationId: 'r2', teamName: '다른 부전승팀' },
      { registrationId: 'r3', teamName: '이미 결선에 배정된 팀' },
    ]} />);
    expect(screen.getByRole('option', { name: '조별 A팀' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: '다른 부전승팀' })).not.toBeInTheDocument();
    expect(screen.queryByRole('option', { name: '이미 결선에 배정된 팀' })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('배정팀'), { target: { value: 'r1' } });
    fireEvent.click(screen.getByRole('button', { name: '팀 저장' }));
    await waitFor(() => expect(mocks.assign).toHaveBeenCalledWith({ slotId: 'bye', registrationId: 'r1' }));
  });
  it('opens the same BYE editor in the mobile BottomSheet instead of the real match editor', async () => {
    render(<BracketCanvasMobile competitionId="t-1" scope="tournament" rounds={buildBracketMobileRounds({ groups, fixtures, slots: [slot] })} slots={[slot]} groups={groups} fixtures={fixtures} candidates={common.candidates} canWrite registrationsState={{ status: 'success', truncated: false, refetchFailed: false, error: null, onRetry: vi.fn() }} showToast={vi.fn()} />);
    fireEvent.click(screen.getByRole('tab', { name: '12강' }));
    fireEvent.click(screen.getByRole('button', { name: /12강 부전승/ }));
    expect(await screen.findByLabelText('표시 문구')).toBeInTheDocument();
    expect(screen.getByText(/연결 위치: 8강 5번 경기/)).toBeInTheDocument();
    expect(screen.queryByLabelText('경기 시각')).not.toBeInTheDocument();
  });
});
