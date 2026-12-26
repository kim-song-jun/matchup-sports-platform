import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeBracket, makeFixture, makeGroup, makeSlot } from '@/test/bracket-canvas-fixtures';
import { useTeamPlacement } from './use-team-placement';

const mocks = vi.hoisted(() => ({ assign: vi.fn(), update: vi.fn() }));
vi.mock('@/hooks/use-v1-api', () => ({}));
vi.mock('@/hooks/admin/use-v1-admin-tournaments', () => ({ useV1UpdateFixture: () => ({ mutate: mocks.update, isPending: false }) }));
vi.mock('@/hooks/use-v1-bracket-canvas', () => ({ useV1AssignTournamentSlot: () => ({ mutate: mocks.assign, isPending: false }) }));

const member = (groupId: string, registrationId: string) => ({ id: `gt-${registrationId}`, groupId, registrationId, teamName: registrationId, sortOrder: 0, createdAt: '' });
const groupA = makeGroup({ id: 'gA', name: 'A조', phase: 'group', groupTeams: [member('gA', 'r1')] });
const groupB = makeGroup({ id: 'gB', name: 'B조', phase: 'group', groupTeams: [member('gB', 'r2')] });
const final = makeGroup({ id: 'g-final', name: '결승', phase: 'final' });
const third = makeGroup({ id: 'g-third', name: '3·4위전', phase: 'third_place' });
const bracket = makeBracket({
  groups: [groupA, groupB, final, third],
  slots: [makeSlot({ id: 'sa', groupId: 'gA' }), makeSlot({ id: 'sf', groupId: 'g-final' })],
  fixtures: [
    makeFixture({ id: 'fa', groupId: 'gA', fixtureNumber: 1 }),
    makeFixture({ id: 'ff', groupId: 'g-final', fixtureNumber: 2, homeRegistrationId: 'r9' }),
    makeFixture({ id: 'ft', groupId: 'g-third', fixtureNumber: 3 }),
  ],
});
const showToast = vi.fn();
const onPlaced = vi.fn();
beforeEach(() => { vi.clearAllMocks(); });
const setup = () => renderHook(() => useTeamPlacement('t-1', bracket, showToast, onPlaced)).result.current;

describe('useTeamPlacement', () => {
  it('자리에 넣기: 다른 조 팀은 요청 없이 막고, 같은 조·미편성 팀은 슬롯 배정을 부른다(대조군)', () => {
    const placement = setup();
    placement.placeIntoSlot('sa', 'r2');
    expect(mocks.assign).not.toHaveBeenCalled();
    expect(showToast).toHaveBeenCalledWith('다른 조에 있는 팀은 이 조에 넣을 수 없어요. 그 조에서 먼저 빼 주세요.', 'error');
    placement.placeIntoSlot('sa', 'r1');
    act(() => mocks.assign.mock.calls[0][1].onSuccess());
    placement.placeIntoSlot('sa', 'r3');
    expect(mocks.assign).toHaveBeenCalledTimes(2);
    expect(mocks.assign).toHaveBeenCalledWith({ slotId: 'sa', registrationId: 'r3' }, expect.any(Object));
  });

  it('결선 자리는 한 팀 한 조 규칙을 받지 않는다', () => {
    setup().placeIntoSlot('sf', 'r2');
    expect(mocks.assign).toHaveBeenCalledWith({ slotId: 'sf', registrationId: 'r2' }, expect.any(Object));
  });

  it('성공하면 onPlaced 와 토스트, 실패하면 이유 토스트만(onPlaced 는 부르지 않는다)', () => {
    setup().placeIntoSlot('sf', 'r3');
    const { onSuccess, onError } = mocks.assign.mock.calls[0][1];
    act(() => onSuccess());
    expect(onPlaced).toHaveBeenCalledTimes(1);
    expect(showToast).toHaveBeenLastCalledWith('팀을 넣었어요.', 'success');
    act(() => onError(new Error('서버 오류')));
    expect(showToast).toHaveBeenLastCalledWith('서버 오류', 'error');
    expect(onPlaced).toHaveBeenCalledTimes(1);
  });

  it('경기에 직접 넣기: 홈은 homeRegistrationId, 원정은 awayRegistrationId 로 PATCH 한다', () => {
    const placement = setup();
    placement.placeDirect('ft', 'HOME', 'r3');
    placement.placeDirect('ft', 'AWAY', 'r4');
    expect(mocks.update).toHaveBeenNthCalledWith(1, { fixtureId: 'ft', homeRegistrationId: 'r3' }, expect.any(Object));
    expect(mocks.update).toHaveBeenNthCalledWith(2, { fixtureId: 'ft', awayRegistrationId: 'r4' }, expect.any(Object));
  });

  it('경기에 직접 넣기: 다른 조 팀과 결선에 올라간 팀(3·4위전)은 요청 없이 해요체로 막는다', () => {
    const placement = setup();
    placement.placeDirect('fa', 'HOME', 'r2');
    expect(showToast).toHaveBeenLastCalledWith('다른 조에 있는 팀은 이 조에 넣을 수 없어요. 그 조에서 먼저 빼 주세요.', 'error');
    placement.placeDirect('ft', 'HOME', 'r9');
    expect(showToast).toHaveBeenLastCalledWith('결승에 올라간 팀은 3·4위전에 넣을 수 없어요. 3·4위전에는 4강에서 진 팀을 넣어 주세요.', 'error');
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it('이미 다른 자리에 들어간 팀을 다른 빈·채워진 자리에 넣으면 swapSlotId 와 expectedRegistrationId 를 보낸다', () => {
    const swapBracket = makeBracket({
      groups: [final],
      slots: [
        makeSlot({ id: 's1', groupId: 'g-final', kind: 'ENTRY', registrationId: 'r1' }),
        makeSlot({ id: 's2', groupId: 'g-final', kind: 'ENTRY', registrationId: 'r2' }),
        makeSlot({ id: 's3', groupId: 'g-final', kind: 'ENTRY', registrationId: null }),
      ],
      fixtures: [makeFixture({ id: 'fx', groupId: 'g-final', fixtureNumber: 1, homeSlotId: 's1', awaySlotId: 's2' })],
    });
    const placement = renderHook(() => useTeamPlacement('t-1', swapBracket, showToast, onPlaced)).result.current;
    placement.placeIntoSlot('s2', 'r1', 's1');
    expect(mocks.assign).toHaveBeenCalledWith(
      { slotId: 's2', registrationId: 'r1', swapSlotId: 's1', expectedRegistrationId: 'r2' },
      expect.any(Object),
    );
    act(() => mocks.assign.mock.calls[0][1].onSuccess());
    placement.placeIntoSlot('s3', 'r2');
    expect(mocks.assign).toHaveBeenLastCalledWith(
      { slotId: 's3', registrationId: 'r2', swapSlotId: 's2', expectedRegistrationId: null },
      expect.any(Object),
    );
  });

  it('시작된 경기의 자리에서 빼오려는 스왑은 요청 없이 막는다', () => {
    const lockedBracket = makeBracket({
      groups: [final],
      slots: [
        makeSlot({ id: 's1', groupId: 'g-final', kind: 'ENTRY', registrationId: 'r1' }),
        makeSlot({ id: 's2', groupId: 'g-final', kind: 'ENTRY', registrationId: null }),
      ],
      fixtures: [
        makeFixture({ id: 'fx-live', groupId: 'g-final', fixtureNumber: 1, homeSlotId: 's1', game: { id: 'g', state: 'LIVE', version: 1, hasLiveRecords: false, hasOnlyCancelledRecords: false, hasOfficialResult: false, latestRevision: null } }),
        makeFixture({ id: 'fx-open', groupId: 'g-final', fixtureNumber: 2, homeSlotId: 's2' }),
      ],
    });
    const placement = renderHook(() => useTeamPlacement('t-1', lockedBracket, showToast, onPlaced)).result.current;
    placement.placeIntoSlot('s2', 'r1', 's1');
    expect(mocks.assign).not.toHaveBeenCalled();
    expect(showToast).toHaveBeenCalledWith('이미 시작했거나 결과가 있는 경기의 자리는 바꿀 수 없어요.', 'error');
  });

  it('staged 첫 단계 자리에 넣기·스왑은 draft: true 와 reason 으로 assignStage 를 부른다', () => {
    const assignStage = vi.fn();
    const stagedBracket = makeBracket({
      groups: [makeGroup({ id: 'g1', name: 'A조', phase: 'group', bracketTrack: 'stage:p1' })],
      slots: [makeSlot({ id: 'st1', groupId: 'g1', registrationId: 'r1' }), makeSlot({ id: 'st2', groupId: 'g1', registrationId: 'r2' })],
    });
    const stageView = {
      revision: 4,
      config: { version: 1 as const, stages: [] },
      registrations: [],
      pools: [{
        key: 'p1', name: 'A조', format: 'league' as const, capacity: 2, legs: 1 as const, sources: [],
        stageKey: 's1', stageName: '1단계', stageIndex: 0, generated: true, assigned: false, complete: false, stale: false, started: false,
        sourceVersion: 'sv-9', candidates: [], registrationIds: ['r1', 'r2'], fixtureIds: [],
        slots: [{ id: 'st1', position: 1, registrationId: 'r1' }, { id: 'st2', position: 2, registrationId: 'r2' }],
        standings: [],
      }],
    };
    const placement = renderHook(() => useTeamPlacement('t-1', stagedBracket, showToast, onPlaced, { stageView, assignStage })).result.current;
    placement.placeIntoSlot('st2', 'r1', 'st1');
    expect(assignStage).toHaveBeenCalledWith(
      { expectedRevision: 4, poolKey: 'p1', registrationIds: ['r2', 'r1'], sourceVersion: 'sv-9', draft: true, reason: '캔버스 팀 배정' },
      expect.any(Object),
    );
  });

  it('진행 중인 자리·경기에 대한 중복 클릭·드롭은 무시하고, 다른 자리는 막지 않으며, 완료 후에는 다시 받는다', () => {
    const placement = setup();
    placement.placeIntoSlot('sa', 'r1');
    placement.placeIntoSlot('sa', 'r3');
    expect(mocks.assign).toHaveBeenCalledTimes(1);

    // 다른 자리는 동시에 진행할 수 있다.
    placement.placeIntoSlot('sf', 'r3');
    expect(mocks.assign).toHaveBeenCalledTimes(2);

    // 실패로 끝나도 잠금이 풀려 다시 시도할 수 있다.
    act(() => mocks.assign.mock.calls[0][1].onError(new Error('network')));
    placement.placeIntoSlot('sa', 'r3');
    expect(mocks.assign).toHaveBeenCalledTimes(3);

    // 직접 배정(같은 경기·사이드) 중복도 막고, 완료되면 다시 열린다.
    placement.placeDirect('ft', 'HOME', 'r3');
    placement.placeDirect('ft', 'HOME', 'r4');
    expect(mocks.update).toHaveBeenCalledTimes(1);
    act(() => mocks.update.mock.calls[0][1].onSuccess());
    placement.placeDirect('ft', 'HOME', 'r4');
    expect(mocks.update).toHaveBeenCalledTimes(2);
  });
});
