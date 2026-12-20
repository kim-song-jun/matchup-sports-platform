/**
 * 설계안 B 핵심 계약: "팀 배정"이 더 이상 1팀씩 왕복하지 않고, 담아둔 여러 팀을 한 번의
 * 클릭으로 순차 일괄 배정하는가(마찰 ①의 실제 해소 여부). 오너 리포트("4팀이면 4번 반복")를
 * 직접 재현·검증한다 — mutate 호출 스파이만 확인하는 게 아니라 실제로 서로 다른
 * registrationId로 N번 호출되는지, 성공 토스트 문구가 배정 개수에 맞는지까지 본다.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { V1AdminBracketFixture, V1AdminBracketGroup, V1AdminBracketStanding } from '@/types/api';
import { makeFixture, makeSlot } from '@/test/bracket-canvas-fixtures';
import { BracketGroupCard } from './bracket-group-card';

function noopMutation() {
  return { mutate: vi.fn(), isPending: false } as unknown as ReturnType<
    typeof import('@/hooks/admin/use-v1-admin-tournaments').useV1CreateFixture
  >;
}

describe('BracketGroupCard — 결선 진출 슬롯', () => {
  const semi: V1AdminBracketGroup = {
    id: 'semi', tournamentId: 't-1', name: '4강', phase: 'semi', sortOrder: 0,
    advanceCount: null, createdAt: '2026-10-01T00:00:00.000Z',
    updatedAt: '2026-10-01T00:00:00.000Z', groupTeams: [],
  };
  const fixture = makeFixture({ id: 'semi-fx', groupId: semi.id, fixtureNumber: 1, homeSlotId: 'home', awaySlotId: 'away', homeRegistrationId: 'r1', awayRegistrationId: null });
  const renderSlotCard = (assigned: boolean) => render(
    <BracketGroupCard group={semi} allGroups={[semi]} allStandings={[]} fixtures={[fixture]}
      slots={[
        makeSlot({ id: 'home', kind: 'GROUP_RANK', groupId: semi.id, registrationId: assigned ? 'r1' : null, teamName: assigned ? '강남FC' : null }),
        makeSlot({ id: 'away', kind: 'GROUP_RANK', groupId: semi.id, registrationId: null }),
      ]}
      confirmedTeamItems={[]} assignGroupTeam={noopMutation() as unknown as ReturnType<typeof import('@/hooks/admin/use-v1-admin-tournaments').useV1AssignGroupTeam>}
      createFixture={noopMutation()} isAutoGenerating={false} onAutoGenerate={vi.fn()} onEditGroup={vi.fn()}
      onDeleteGroup={vi.fn()} onRemoveGroupTeam={vi.fn()} autoFocus={false} showToast={vi.fn()} />,
  );

  it('N개 토너먼트 구조를 잠근 채 조 이름 수정만 허용한다', () => {
    const edit = vi.fn();
    render(<BracketGroupCard group={semi} allGroups={[semi]} allStandings={[]} fixtures={[]} confirmedTeamItems={[]}
      assignGroupTeam={noopMutation() as unknown as ReturnType<typeof import('@/hooks/admin/use-v1-admin-tournaments').useV1AssignGroupTeam>}
      createFixture={noopMutation()} isAutoGenerating={false} onAutoGenerate={vi.fn()} onEditGroup={edit}
      onDeleteGroup={vi.fn()} onRemoveGroupTeam={vi.fn()} autoFocus={false} showToast={vi.fn()} structureEditable={false} nameEditable />);
    fireEvent.click(screen.getByRole('button', { name: '4강 수정' }));
    expect(edit).toHaveBeenCalledWith(semi);
    expect(screen.queryByRole('button', { name: '4강 삭제' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /자동.*생성/ })).not.toBeInTheDocument();
  });

  it('일부만 배정한 결선은 팀 수를 표시하되 준비 완료로 단정하지 않는다', () => {
    renderSlotCard(true);
    expect(screen.getByRole('button', { name: /4강.*1팀 배정됨/ })).not.toHaveTextContent('준비완료');
    expect(screen.queryByText('아직 배정된 팀이 없어요')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '대진 자동 생성' })).not.toBeInTheDocument();
  });

  it('빈 슬롯은 fixture에 이전 참가 ID가 남아 있어도 배정된 팀으로 세지 않는다', () => {
    renderSlotCard(false);
    expect(screen.getByRole('button', { name: /4강.*배정 대기/ })).not.toHaveTextContent('준비완료');
    expect(screen.getByText('아직 배정된 팀이 없어요')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '대진 자동 생성' })).not.toBeInTheDocument();
  });

  it('부전승 팀이 그룹 행과 슬롯에 함께 있어도 한 팀으로 센다', () => {
    const group: V1AdminBracketGroup = {
      ...semi,
      groupTeams: [{ id: 'bye-row', groupId: semi.id, registrationId: 'r1', teamName: '강남FC', isBye: true, sortOrder: 0, createdAt: '2026-10-01T00:00:00.000Z' }],
    };
    render(<BracketGroupCard group={group} allGroups={[group]} allStandings={[]}
      fixtures={[makeFixture({ id: 'fx', groupId: group.id, fixtureNumber: 1, homeRegistrationId: 'r1', awayRegistrationId: 'r2' })]}
      slots={[makeSlot({ id: 'bye', kind: 'BYE', groupId: group.id, registrationId: 'r1', teamName: '강남FC' })]}
      confirmedTeamItems={[]} assignGroupTeam={noopMutation() as unknown as ReturnType<typeof import('@/hooks/admin/use-v1-admin-tournaments').useV1AssignGroupTeam>}
      createFixture={noopMutation()} isAutoGenerating={false} onAutoGenerate={vi.fn()} onEditGroup={vi.fn()}
      onDeleteGroup={vi.fn()} onRemoveGroupTeam={vi.fn()} autoFocus={false} showToast={vi.fn()} />);
    expect(screen.getByRole('button', { name: /4강.*2팀 배정됨/ })).toHaveTextContent('준비완료');
  });
});

describe('BracketGroupCard — 팀 일괄 배정', () => {
  const groupA: V1AdminBracketGroup = {
    id: 'group-a',
    tournamentId: 't-1',
    name: 'A조',
    phase: 'group',
    sortOrder: 0,
    advanceCount: 2,
    createdAt: '2026-08-01T00:00:00.000Z',
    updatedAt: '2026-08-01T00:00:00.000Z',
    groupTeams: [],
  };

  const semiGroup: V1AdminBracketGroup = {
    id: 'semi-1',
    tournamentId: 't-1',
    name: '4강',
    phase: 'semi',
    sortOrder: 1,
    advanceCount: null,
    createdAt: '2026-08-01T00:00:00.000Z',
    updatedAt: '2026-08-01T00:00:00.000Z',
    groupTeams: [],
  };

  const standings: V1AdminBracketStanding[] = [
    { id: 's-1', groupId: 'group-a', registrationId: 'r1', teamName: '강남FC', points: 9, wins: 3, draws: 0, losses: 0, goalsFor: 9, goalsAgainst: 1, goalDifference: 8, position: 1, recalculatedAt: null },
    { id: 's-2', groupId: 'group-a', registrationId: 'r2', teamName: '서초유나이티드', points: 6, wins: 2, draws: 0, losses: 1, goalsFor: 6, goalsAgainst: 4, goalDifference: 2, position: 2, recalculatedAt: null },
  ];

  const fixtures: V1AdminBracketFixture[] = [];


  it('팀 미정 부전승을 저장하고 기존 자리 수정도 동일 byeId로 보낸다', () => {
    const group = { ...semiGroup, id: 'r12', name: '12강', phase: 'round12' as const,
      groupTeams: [{ id: 'slot-1', groupId: 'r12', registrationId: null, teamName: null, isBye: true, sortOrder: 3, createdAt: '2026-10-05T00:00:00Z' }] };
    const createBye = { mutate: vi.fn(), isPending: false } as unknown as ReturnType<typeof import('@/hooks/admin/use-v1-admin-tournaments').useV1CreateBracketBye>;
    const createFixture = noopMutation();
    render(<BracketGroupCard group={group} allGroups={[group]} allStandings={[]} fixtures={[]}
      confirmedTeamItems={[{ id: 'reg-1', label: '강남FC' }]} assignGroupTeam={noopMutation() as unknown as ReturnType<typeof import('@/hooks/admin/use-v1-admin-tournaments').useV1AssignGroupTeam>}
      createFixture={createFixture} createBye={createBye} isAutoGenerating={false} onAutoGenerate={vi.fn()} onEditGroup={vi.fn()}
      onDeleteGroup={vi.fn()} onRemoveGroupTeam={vi.fn()} autoFocus={false} showToast={vi.fn()} />);
    expect(screen.getByText('팀 미정')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /직접 입력/ }));
    fireEvent.change(screen.getByLabelText('라운드'), { target: { value: '12강' } });
    fireEvent.click(screen.getByLabelText('부전승'));
    expect(screen.getByRole('button', { name: '부전승 저장' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: '부전승 저장' }));
    expect(createBye.mutate).toHaveBeenCalledWith({ groupId: 'r12', registrationId: null, sortOrder: 0 }, expect.any(Object));
    fireEvent.click(screen.getByRole('button', { name: '부전승 4번 자리 수정' }));
    fireEvent.change(screen.getByLabelText('부전승 팀 (선택 · 미정 가능)'), { target: { value: '강남' } });
    fireEvent.click(screen.getByRole('option', { name: /강남FC/ }));
    fireEvent.click(screen.getByRole('button', { name: '부전승 수정 저장' }));
    expect(createBye.mutate).toHaveBeenLastCalledWith({ groupId: 'r12', byeId: 'slot-1', registrationId: 'reg-1', sortOrder: 3 }, expect.any(Object));
    expect(createFixture.mutate).not.toHaveBeenCalled();
  });

  it('12강 부전승은 상대팀 없이 한 팀과 대진 위치만 저장한다', () => {
    const group = { ...semiGroup, id: 'r12', name: '12강', phase: 'round12' as const };
    const createBye = { mutate: vi.fn((_payload: unknown, options: { onSuccess: () => void }) => options.onSuccess()), isPending: false } as unknown as ReturnType<typeof import('@/hooks/admin/use-v1-admin-tournaments').useV1CreateBracketBye>;
    const createFixture = noopMutation();
    render(<BracketGroupCard group={group} allGroups={[group]} allStandings={[]} fixtures={[]}
      confirmedTeamItems={[{ id: 'reg-1', label: '강남FC' }]} assignGroupTeam={noopMutation() as unknown as ReturnType<typeof import('@/hooks/admin/use-v1-admin-tournaments').useV1AssignGroupTeam>}
      createFixture={createFixture} createBye={createBye} isAutoGenerating={false} onAutoGenerate={vi.fn()} onEditGroup={vi.fn()}
      onDeleteGroup={vi.fn()} onRemoveGroupTeam={vi.fn()} autoFocus={false} showToast={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /직접 입력/ }));
    fireEvent.change(screen.getByLabelText('라운드'), { target: { value: '12강' } });
    fireEvent.click(screen.getByLabelText('부전승'));
    expect(screen.queryByLabelText('원정 팀 (선택)')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('대진표 위치'), { target: { value: '4' } });
    fireEvent.change(screen.getByLabelText('부전승 팀 (선택 · 미정 가능)'), { target: { value: '강남' } });
    fireEvent.click(screen.getByRole('option', { name: /강남FC/ }));
    fireEvent.click(screen.getByRole('button', { name: '부전승 저장' }));
    expect(createBye.mutate).toHaveBeenCalledWith({ groupId: 'r12', registrationId: 'reg-1', sortOrder: 3 }, expect.any(Object));
    expect(createFixture.mutate).not.toHaveBeenCalled();
    expect(screen.getByLabelText('대진표 위치')).toHaveValue(1);
    expect(screen.getByLabelText('부전승 팀 (선택 · 미정 가능)')).toHaveValue('');
  });

  it('16강 조의 수동 경기 라운드 추천 목록·직접 입력과 부전승 유형을 선택할 수 있다', () => {
    const group = { ...semiGroup, id: 'r16', name: '16강', phase: 'round16' as const };
    const createBye = { mutate: vi.fn(), isPending: false } as unknown as ReturnType<typeof import('@/hooks/admin/use-v1-admin-tournaments').useV1CreateBracketBye>;
    render(<BracketGroupCard group={group} allGroups={[group]} allStandings={[]} fixtures={[]}
      confirmedTeamItems={[{ id: 'reg-1', label: '강남FC' }]} assignGroupTeam={noopMutation() as unknown as ReturnType<typeof import('@/hooks/admin/use-v1-admin-tournaments').useV1AssignGroupTeam>}
      createFixture={noopMutation()} createBye={createBye} isAutoGenerating={false} onAutoGenerate={vi.fn()} onEditGroup={vi.fn()}
      onDeleteGroup={vi.fn()} onRemoveGroupTeam={vi.fn()} autoFocus={false} showToast={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /직접 입력/ }));
    const roundInput = screen.getByLabelText('라운드') as HTMLInputElement;
    expect(roundInput).toHaveAttribute('maxlength', '60');
    const datalistId = roundInput.getAttribute('list')!;
    const options = Array.from(document.getElementById(datalistId)!.querySelectorAll('option')).map((o) => o.getAttribute('value'));
    expect(options).toEqual(['64강', '32강', '16강', '12강', '8강', '4강', '결승', '3·4위전', '5·6위전', '순위결정전']);
    fireEvent.change(roundInput, { target: { value: '16강' } });
    expect(screen.getByLabelText('부전승')).toBeEnabled();
    fireEvent.change(roundInput, { target: { value: '5·6위전' } });
    expect(roundInput).toHaveValue('5·6위전');
  });

  it('예선 상위 진출팀 추천칩 2개를 담고 "2팀 배정"을 누르면 서로 다른 registrationId로 두 번 순차 호출된다', async () => {
    const mutateCalls: { groupId: string; registrationId: string }[] = [];
    const assignGroupTeam = {
      mutate: vi.fn((payload: { groupId: string; registrationId: string }, opts: { onSuccess: () => void }) => {
        mutateCalls.push(payload);
        opts.onSuccess();
      }),
      isPending: false,
    } as unknown as ReturnType<typeof import('@/hooks/admin/use-v1-admin-tournaments').useV1AssignGroupTeam>;

    const showToast = vi.fn();

    render(
      <BracketGroupCard
        group={semiGroup}
        allGroups={[groupA, semiGroup]}
        allStandings={standings}
        fixtures={fixtures}
        confirmedTeamItems={[]}
        assignGroupTeam={assignGroupTeam}
        createFixture={noopMutation()}
        isAutoGenerating={false}
        onAutoGenerate={vi.fn()}
        onEditGroup={vi.fn()}
        onDeleteGroup={vi.fn()}
        onRemoveGroupTeam={vi.fn()}
        autoFocus={false}
        showToast={showToast}
      />,
    );

    // 추천칩 2개가 보여야 한다(예선 A조 상위 2팀)
    fireEvent.click(screen.getByRole('button', { name: /강남FC/ }));
    fireEvent.click(screen.getByRole('button', { name: /서초유나이티드/ }));

    // 담은 팀 2개 → 배정 버튼 라벨이 "2팀 배정"
    const submit = screen.getByRole('button', { name: '2팀 배정' });
    fireEvent.click(submit);

    await waitFor(() => expect(assignGroupTeam.mutate).toHaveBeenCalledTimes(2));

    expect(mutateCalls).toEqual([
      { groupId: 'semi-1', registrationId: 'r1' },
      { groupId: 'semi-1', registrationId: 'r2' },
    ]);
    expect(showToast).toHaveBeenCalledWith('2팀을 배정했어요.', 'success');
  });

  it('1팀만 담으면 단수 토스트 문구("팀을 배정했어요.")를 쓴다', async () => {
    const assignGroupTeam = {
      mutate: vi.fn((_payload: unknown, opts: { onSuccess: () => void }) => opts.onSuccess()),
      isPending: false,
    } as unknown as ReturnType<typeof import('@/hooks/admin/use-v1-admin-tournaments').useV1AssignGroupTeam>;
    const showToast = vi.fn();

    render(
      <BracketGroupCard
        group={semiGroup}
        allGroups={[groupA, semiGroup]}
        allStandings={standings}
        fixtures={fixtures}
        confirmedTeamItems={[]}
        assignGroupTeam={assignGroupTeam}
        createFixture={noopMutation()}
        isAutoGenerating={false}
        onAutoGenerate={vi.fn()}
        onEditGroup={vi.fn()}
        onDeleteGroup={vi.fn()}
        onRemoveGroupTeam={vi.fn()}
        autoFocus={false}
        showToast={showToast}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /강남FC/ }));
    fireEvent.click(screen.getByRole('button', { name: '1팀 배정' }));

    await waitFor(() => expect(showToast).toHaveBeenCalledWith('팀을 배정했어요.', 'success'));
    expect(assignGroupTeam.mutate).toHaveBeenCalledTimes(1);
  });

  it('조별(group) 단계 조는 추천칩 없이 "다른 팀 검색"만 보인다', () => {
    render(
      <BracketGroupCard
        group={groupA}
        allGroups={[groupA, semiGroup]}
        allStandings={standings}
        fixtures={fixtures}
        confirmedTeamItems={[{ id: 'r9', label: '잠실United' }]}
        assignGroupTeam={noopMutation() as unknown as ReturnType<typeof import('@/hooks/admin/use-v1-admin-tournaments').useV1AssignGroupTeam>}
        createFixture={noopMutation()}
        isAutoGenerating={false}
        onAutoGenerate={vi.fn()}
        onEditGroup={vi.fn()}
        onDeleteGroup={vi.fn()}
        onRemoveGroupTeam={vi.fn()}
        autoFocus={false}
        showToast={vi.fn()}
      />,
    );

    expect(screen.queryByText(/예선 상위 진출팀이에요/)).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText('팀 검색')).toBeInTheDocument();
  });

  describe('한 팀 한 조 — 후보에서 다른 조 팀 제외', () => {
    const memberOf = (groupId: string, registrationId: string) => ({ id: `gt-${registrationId}`, groupId, registrationId, teamName: registrationId, sortOrder: 0, createdAt: '2026-08-01T00:00:00.000Z' });
    const stageA = { ...groupA, groupTeams: [memberOf('group-a', 'r1')] };
    const stageB = { ...groupA, id: 'group-b', name: 'B조', sortOrder: 1, groupTeams: [memberOf('group-b', 'r2')] };
    const knockout = { ...semiGroup, groupTeams: [memberOf('semi-1', 'r2')] };
    const renderCard = (group: V1AdminBracketGroup, allGroups: V1AdminBracketGroup[]) =>
      render(
        <BracketGroupCard
          group={group} allGroups={allGroups} allStandings={[]} fixtures={[]}
          confirmedTeamItems={[{ id: 'r2', label: '마포FC' }, { id: 'r3', label: '송파FC' }]}
          assignGroupTeam={noopMutation() as unknown as ReturnType<typeof import('@/hooks/admin/use-v1-admin-tournaments').useV1AssignGroupTeam>}
          createFixture={noopMutation()} isAutoGenerating={false} onAutoGenerate={vi.fn()} onEditGroup={vi.fn()}
          onDeleteGroup={vi.fn()} onRemoveGroupTeam={vi.fn()} autoFocus={false} showToast={vi.fn()}
        />,
      );
    const searchFor = (placeholder: string) => fireEvent.change(screen.getByPlaceholderText(placeholder), { target: { value: 'FC' } });
    const optionLabels = () => screen.queryAllByRole('option').map((option) => option.textContent ?? '');

    it('조별 단계 조의 팀 검색에서 다른 조별 조에 편성된 팀(마포FC)은 빠지고 어느 조에도 없는 팀(송파FC)은 남는다', () => {
      renderCard(stageA, [stageA, stageB]);
      searchFor('팀 검색');
      expect(optionLabels().join()).toContain('송파FC');
      expect(optionLabels().join()).not.toContain('마포FC');
    });

    it('대조군 — 다른 조가 없으면 마포FC 도 보이고, 결선 단계 조에만 편성된 팀은 막지 않는다', () => {
      const { unmount } = renderCard(stageA, [stageA]);
      searchFor('팀 검색');
      expect(optionLabels().join()).toContain('마포FC');
      unmount();
      renderCard(stageA, [stageA, knockout]);
      searchFor('팀 검색');
      expect(optionLabels().join()).toContain('마포FC');
    });

    it('「경기 일정 추가」 홈 팀 선택창도 같은 후보만 보여 주고, 결선 단계 조는 거르지 않는다', () => {
      const { unmount } = renderCard(stageA, [stageA, stageB]);
      fireEvent.click(screen.getByRole('button', { name: /직접 입력/ }));
      fireEvent.change(screen.getByPlaceholderText('홈 팀 검색'), { target: { value: 'FC' } });
      expect(optionLabels().join()).not.toContain('마포FC');
      expect(optionLabels().join()).toContain('송파FC');
      unmount();
      renderCard(knockout, [stageA, stageB, knockout]);
      fireEvent.click(screen.getByRole('button', { name: /직접 입력/ }));
      fireEvent.change(screen.getByPlaceholderText('홈 팀 검색'), { target: { value: 'FC' } });
      expect(optionLabels().join()).toContain('마포FC');
    });

    it('「경기 일정 추가」 원정 팀 선택창도 다른 조 팀(마포FC)을 거르고 미편성 팀(송파FC)은 남긴다', () => {
      renderCard(stageA, [stageA, stageB]);
      fireEvent.click(screen.getByRole('button', { name: /직접 입력/ }));
      fireEvent.change(screen.getByPlaceholderText('원정 팀 검색'), { target: { value: 'FC' } });
      expect(optionLabels().join()).toContain('송파FC');
      expect(optionLabels().join()).not.toContain('마포FC');
    });
  });
});

/** 결승과 3·4위전에 같은 팀이 있으면 최종 순위·시상대에 두 번 나온다 — 서로 반대쪽 팀은 추천·선택에서 뺀다. */
describe('BracketGroupCard — 결승 · 3·4위전 같은 팀 제외', () => {
  const stamp = '2026-08-01T00:00:00.000Z';
  const group = (id: string, name: string, phase: V1AdminBracketGroup['phase'], sortOrder: number): V1AdminBracketGroup =>
    ({ id, tournamentId: 't-1', name, phase, sortOrder, advanceCount: 4, createdAt: stamp, updatedAt: stamp, groupTeams: [] });
  const qualifying = group('group-a', 'A조', 'group', 0);
  const finalGroup = group('final-1', '결승', 'final', 1);
  const thirdGroup = group('third-1', '3·4위전', 'third_place', 2);
  const allGroups = [qualifying, finalGroup, thirdGroup];
  const standing = (registrationId: string, teamName: string, position: number): V1AdminBracketStanding =>
    ({ id: `s-${registrationId}`, groupId: 'group-a', registrationId, teamName, points: 0, wins: 0, draws: 0, losses: 0, goalsFor: 0, goalsAgainst: 0, goalDifference: 0, position, recalculatedAt: null });
  const standings = [standing('r1', '송파FC', 1), standing('r2', '한강로버스', 2), standing('r3', '마포FC', 3), standing('r4', '서초FC', 4)];
  const teamItems = standings.map((row) => ({ id: row.registrationId, label: row.teamName ?? '' }));
  const finalFixture = makeFixture({ id: 'fx-final', groupId: 'final-1', fixtureNumber: 1, round: '결승', homeRegistrationId: 'r1', awayRegistrationId: 'r2' });
  const thirdFixture = makeFixture({ id: 'fx-third', groupId: 'third-1', fixtureNumber: 1, round: '3·4위전', homeRegistrationId: 'r3', awayRegistrationId: 'r4' });

  const renderCard = (target: V1AdminBracketGroup, fixtures: V1AdminBracketFixture[]) =>
    render(
      <BracketGroupCard
        group={target} allGroups={allGroups} allStandings={standings} fixtures={fixtures} confirmedTeamItems={teamItems}
        assignGroupTeam={noopMutation() as unknown as ReturnType<typeof import('@/hooks/admin/use-v1-admin-tournaments').useV1AssignGroupTeam>}
        createFixture={noopMutation()} isAutoGenerating={false} onAutoGenerate={vi.fn()} onEditGroup={vi.fn()}
        onDeleteGroup={vi.fn()} onRemoveGroupTeam={vi.fn()} autoFocus={false} showToast={vi.fn()}
      />,
    );
  const suggestionChips = () => screen.queryAllByRole('button').map((button) => button.textContent ?? '').filter((text) => /FC|로버스/.test(text));

  it('3·4위전 조의 추천에서는 결승 경기에 있는 팀(송파FC·한강로버스)이 빠지고 나머지 두 팀만 남는다', () => {
    renderCard(thirdGroup, [finalFixture]);
    const chips = suggestionChips().join();
    expect(chips).toContain('마포FC');
    expect(chips).toContain('서초FC');
    expect(chips).not.toContain('송파FC');
    expect(chips).not.toContain('한강로버스');
  });

  it('결승 조에는 3·4위전 팀(마포FC·서초FC)이 추천되지 않는다 — 반대 방향', () => {
    renderCard(finalGroup, [thirdFixture]);
    const chips = suggestionChips().join();
    expect(chips).toContain('송파FC');
    expect(chips).toContain('한강로버스');
    expect(chips).not.toContain('마포FC');
    expect(chips).not.toContain('서초FC');
  });

  it('대조군 — 결승 경기가 아직 없으면 3·4위전 추천에 네 팀이 모두 나온다', () => {
    renderCard(thirdGroup, []);
    expect(suggestionChips()).toHaveLength(4);
  });

  it('「경기 일정 추가」 홈 팀 선택창에서도 결승 팀은 빠지고 4강 패자 쪽 팀만 남는다', () => {
    renderCard(thirdGroup, [finalFixture]);
    fireEvent.click(screen.getByRole('button', { name: /직접 입력/ }));
    fireEvent.change(screen.getByPlaceholderText('홈 팀 검색'), { target: { value: 'FC' } });
    const labels = screen.queryAllByRole('option').map((option) => option.textContent ?? '').join();
    expect(labels).toContain('마포FC');
    expect(labels).not.toContain('송파FC');
  });
});

/**
 * 결선 조는 순위를 계산하지 않는다. 그래서 "아직 배정된 팀이 없어요" 를 순위 개수로
 * 판정하면 **팀을 배정한 뒤에도 계속 남는다** — alpha 실측에서 2팀을 배정했는데도
 * 위쪽 칩에는 두 팀이 보이고 아래에는 여전히 배정이 없다고 적혀 있었다.
 * 이 문장이 말하는 것은 배정이므로 배정을 봐야 한다.
 */
describe('BracketGroupCard — 결선 조 배정 안내', () => {
  const semiGroup: V1AdminBracketGroup = {
    id: 'semi-1',
    tournamentId: 't-1',
    name: '4강',
    phase: 'semi',
    sortOrder: 1,
    advanceCount: null,
    createdAt: '2026-08-01T00:00:00.000Z',
    updatedAt: '2026-08-01T00:00:00.000Z',
    groupTeams: [],
  };

  function renderCard(group: V1AdminBracketGroup) {
    return render(
      <BracketGroupCard
        group={group}
        allGroups={[group]}
        allStandings={[]}
        fixtures={[]}
        confirmedTeamItems={[]}
        assignGroupTeam={noopMutation() as never}
        createFixture={noopMutation()}
        isAutoGenerating={false}
        onAutoGenerate={vi.fn()}
        onEditGroup={vi.fn()}
        onDeleteGroup={vi.fn()}
        onRemoveGroupTeam={vi.fn()}
        autoFocus={false}
        showToast={vi.fn()}
      />,
    );
  }

  it('배정이 정말 없으면 안내한다', () => {
    renderCard(semiGroup);

    expect(screen.getByText('아직 배정된 팀이 없어요')).toBeInTheDocument();
  });

  it('팀을 배정했으면 순위가 없어도 그 안내를 거둔다', () => {
    renderCard({
      ...semiGroup,
      groupTeams: [
        {
          id: 'gt-1',
          groupId: 'semi-1',
          registrationId: 'r1',
          teamName: '강남FC',
          sortOrder: 0,
          createdAt: '2026-08-01T00:00:00.000Z',
        },
      ],
    });

    expect(screen.queryByText('아직 배정된 팀이 없어요')).not.toBeInTheDocument();
    expect(screen.getByText('강남FC')).toBeInTheDocument();
  });
});

it('N개 토너먼트의 목록 보기는 구조 변경 버튼 대신 전용 설정 안내를 표시한다', () => {
  const group = { id: 'named', tournamentId: 't-1', name: '챔피언 · 결승', phase: 'final', bracketTrack: '챔피언', sortOrder: 0, advanceCount: null, groupTeams: [], createdAt: '', updatedAt: '' } as V1AdminBracketGroup;
  render(<BracketGroupCard group={group} allGroups={[group]} allStandings={[]} fixtures={[]} structureEditable={false}
    confirmedTeamItems={[]} assignGroupTeam={noopMutation() as unknown as ReturnType<typeof import('@/hooks/admin/use-v1-admin-tournaments').useV1AssignGroupTeam>}
    createFixture={noopMutation()} isAutoGenerating={false} onAutoGenerate={vi.fn()} onEditGroup={vi.fn()}
    onDeleteGroup={vi.fn()} onRemoveGroupTeam={vi.fn()} autoFocus={false} showToast={vi.fn()} />);
  expect(screen.queryByRole('button', { name: /수정|삭제|대진 자동 생성|직접 입력/ })).not.toBeInTheDocument();
  expect(screen.getByText('그림 보기에서 예선 팀을 배정하고, 「팀 채우기」 메뉴의 「결선 진출팀 직접 정하기」에서 결선 진출팀을 정해요.')).toBeInTheDocument();
});
