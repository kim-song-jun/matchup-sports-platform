import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeBracket, makeFixture, makeGame, makeGroup } from '@/test/bracket-canvas-fixtures';
import { BracketFixtureToolsDialog } from './bracket-fixture-tools-dialog';

const mocks = vi.hoisted(() => ({ create: vi.fn(), setSources: vi.fn() }));
vi.mock('@/hooks/use-v1-bracket-canvas', () => ({
  useV1AddBracketFixture: () => ({ mutate: mocks.create, isPending: false }),
  useV1SetBracketSources: () => ({ mutate: mocks.setSources, isPending: false }),
}));

const bracket = makeBracket({
  groups: [
    makeGroup({ id: 'g-qf', name: '8강', phase: 'quarter', sortOrder: 0 }),
    makeGroup({ id: 'g-sf', name: '4강', phase: 'semi', sortOrder: 1 }),
  ],
  fixtures: [
    makeFixture({ id: 'q1', groupId: 'g-qf', fixtureNumber: 1, game: makeGame() }),
    makeFixture({ id: 'q2', groupId: 'g-qf', fixtureNumber: 2, game: makeGame() }),
    makeFixture({ id: 's1', groupId: 'g-sf', fixtureNumber: 3, game: makeGame(), bracketSources: [{ fixtureId: 'q1', outcome: 'WINNER', side: 'HOME' }] }),
  ],
});

function renderDialog(mode: 'add' | 'link') {
  const props = { open: true, mode, format: 'knockout' as const, tournamentId: 't-1', bracket, onClose: vi.fn(), showToast: vi.fn() };
  render(<BracketFixtureToolsDialog {...props} />);
  return props;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('BracketFixtureToolsDialog — 경기 추가', () => {
  it('고른 단계의 round 로 경기 추가를 요청하고(번호는 서버가 정한다), 성공하면 알리고 닫는다', () => {
    const props = renderDialog('add');
    fireEvent.change(screen.getByLabelText('추가할 단계'), { target: { value: 'g-sf' } });
    fireEvent.click(screen.getByRole('button', { name: '경기 추가' }));
    expect(mocks.create).toHaveBeenCalledWith({ groupId: 'g-sf', round: '4강' }, expect.any(Object));
    mocks.create.mock.calls[0][1].onSuccess();
    expect(props.showToast).toHaveBeenCalledWith('4강 경기를 추가했어요. 칸을 눌러 팀을 넣어 주세요.', 'success');
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it('실패하면 해요체 안내를 보여 주고 닫지 않는다', () => {
    const props = renderDialog('add');
    fireEvent.click(screen.getByRole('button', { name: '경기 추가' }));
    mocks.create.mock.calls[0][1].onError(undefined);
    expect(props.showToast).toHaveBeenCalledWith('경기를 추가하지 못했어요.', 'error');
    expect(props.onClose).not.toHaveBeenCalled();
  });

  it('추가할 단계가 없는 대진은 안내하고 버튼을 막는다', () => {
    render(
      <BracketFixtureToolsDialog
        open
        format="knockout"
        mode="add"
        tournamentId="t-1"
        bracket={makeBracket({ groups: [], fixtures: [] })}
        onClose={vi.fn()}
        showToast={vi.fn()}
      />,
    );
    expect(screen.getByText('경기를 추가할 수 있는 단계가 없어요. 템플릿으로 대진을 먼저 만들어 주세요.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '경기 추가' })).toBeDisabled();
  });

  it('group_knockout 은 조별(group) 단계에도 커스텀 라운드 이름으로 경기를 추가할 수 있다', () => {
    const props = {
      open: true,
      mode: 'add' as const,
      format: 'group_knockout' as const,
      tournamentId: 't-1',
      bracket: makeBracket({
        groups: [makeGroup({ id: 'g-a', name: 'A조', phase: 'group', sortOrder: 0 }), makeGroup({ id: 'g-sf', name: '4강', phase: 'semi', sortOrder: 1 })],
        fixtures: [makeFixture({ id: 'a1', groupId: 'g-a', fixtureNumber: 1, round: 'league_r1' })],
      }),
      onClose: vi.fn(),
      showToast: vi.fn(),
    };
    render(<BracketFixtureToolsDialog {...props} />);
    const select = screen.getByLabelText('추가할 단계') as HTMLSelectElement;
    expect(Array.from(select.options).map((option) => option.textContent)).toEqual(['A조', '4강']);
    const roundInput = screen.getByLabelText('조별 라운드 이름') as HTMLInputElement;
    fireEvent.change(roundInput, { target: { value: '동점 재경기' } });
    fireEvent.click(screen.getByRole('button', { name: '경기 추가' }));
    expect(mocks.create).toHaveBeenCalledWith({ groupId: 'g-a', round: '동점 재경기' }, expect.any(Object));
    mocks.create.mock.calls[0][1].onSuccess({ id: 'new-g' });
    expect(props.showToast).toHaveBeenCalledWith('A조 동점 재경기 경기를 추가했어요. 칸을 눌러 팀을 넣어 주세요.', 'success');
  });
});

describe('BracketFixtureToolsDialog — 경기 연결', () => {
  it('앞 단계 경기만 후보로 보여 주고, 현재 연결을 미리 고른다', () => {
    renderDialog('link');
    fireEvent.change(screen.getByLabelText('연결할 경기'), { target: { value: 's1' } });
    const home = screen.getByLabelText('홈 자리') as HTMLSelectElement;
    expect(home.value).toBe('q1');
    expect(Array.from(home.options).map((option) => option.textContent)).toEqual([
      '연결 없음 · 직접 배정',
      '8강 1번 경기 승자',
      '8강 2번 경기 승자',
    ]);
    expect((screen.getByLabelText('원정 자리') as HTMLSelectElement).value).toBe('');
  });

  it('고른 원천을 보내고, 비운 쪽은 null 로 보낸다', () => {
    const props = renderDialog('link');
    fireEvent.change(screen.getByLabelText('연결할 경기'), { target: { value: 's1' } });
    fireEvent.change(screen.getByLabelText('원정 자리'), { target: { value: 'q2' } });
    fireEvent.change(screen.getByLabelText('홈 자리'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: '연결 저장' }));
    expect(mocks.setSources).toHaveBeenCalledWith(
      { fixtureId: 's1', homeSourceFixtureId: null, awaySourceFixtureId: 'q2', awaySourceOutcome: 'WINNER' },
      expect.any(Object),
    );
    mocks.setSources.mock.calls[0][1].onSuccess();
    expect(props.showToast).toHaveBeenCalledWith('진출 연결을 저장했어요.', 'success');
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it('반대편에 이미 고른 경기는 후보에서 제외하고 서로 다른 출처를 저장한다', () => {
    renderDialog('link');
    fireEvent.change(screen.getByLabelText('연결할 경기'), { target: { value: 's1' } });
    const away = screen.getByLabelText('원정 자리') as HTMLSelectElement;
    expect(Array.from(away.options).map((option) => option.value)).toEqual(['', 'q2']);
    fireEvent.change(away, { target: { value: 'q2' } });
    fireEvent.click(screen.getByRole('button', { name: '연결 저장' }));
    expect(mocks.setSources).toHaveBeenCalledWith(
      { fixtureId: 's1', homeSourceFixtureId: 'q1', awaySourceFixtureId: 'q2', homeSourceOutcome: 'WINNER', awaySourceOutcome: 'WINNER' },
      expect.any(Object),
    );
  });

  it('현재 연결된 원천이 더는 후보가 아니어도(진행 중) 선택값과 표시가 어긋나지 않는다', () => {
    render(
      <BracketFixtureToolsDialog
        open
        format="knockout"
        mode="link"
        tournamentId="t-1"
        bracket={makeBracket({
          groups: [makeGroup({ id: 'g-qf', name: '8강', phase: 'quarter' }), makeGroup({ id: 'g-sf', name: '4강', phase: 'semi' })],
          fixtures: [
            makeFixture({ id: 'q1', groupId: 'g-qf', fixtureNumber: 1, game: makeGame({ state: 'LIVE' }) }),
            makeFixture({ id: 'q2', groupId: 'g-qf', fixtureNumber: 2, game: makeGame() }),
            makeFixture({ id: 's1', groupId: 'g-sf', fixtureNumber: 3, game: makeGame(), bracketSources: [{ fixtureId: 'q1', outcome: 'WINNER', side: 'HOME' }] }),
          ],
        })}
        onClose={vi.fn()}
        showToast={vi.fn()}
      />,
    );
    const home = screen.getByLabelText('홈 자리') as HTMLSelectElement;
    expect(home.value).toBe('q1');
    expect(home.selectedOptions[0].textContent).toBe('8강 1번 경기 승자 · 현재 연결');
    expect(home.selectedOptions[0]).toBeDisabled();
  });

  it('split 결선에서도 진행 중인 기존 원천을 보존하고 다른 트랙 후보(교차 트랙)도 연결할 수 있다', () => {
    render(
      <BracketFixtureToolsDialog
        open
        format="knockout"
        mode="link"
        tournamentId="t-1"
        bracket={makeBracket({
          groups: [
            makeGroup({ id: 'g-q-upper', name: '8강', phase: 'quarter', bracketTrack: 'upper' }),
            makeGroup({ id: 'g-q-lower', name: '8강', phase: 'quarter', bracketTrack: 'lower' }),
            makeGroup({ id: 'g-s-upper', name: '4강', phase: 'semi', bracketTrack: 'upper' }),
          ],
          fixtures: [
            makeFixture({ id: 'q-upper-live', groupId: 'g-q-upper', fixtureNumber: 1, game: makeGame({ state: 'LIVE' }) }),
            makeFixture({ id: 'q-upper-ready', groupId: 'g-q-upper', fixtureNumber: 2, game: makeGame() }),
            makeFixture({ id: 'q-lower-ready', groupId: 'g-q-lower', fixtureNumber: 3, game: makeGame() }),
            makeFixture({ id: 's-upper', groupId: 'g-s-upper', fixtureNumber: 4, game: makeGame(), bracketSources: [{ fixtureId: 'q-upper-live', outcome: 'WINNER', side: 'HOME' }] }),
          ],
        })}
        onClose={vi.fn()}
        showToast={vi.fn()}
      />,
    );

    const home = screen.getByLabelText('홈 자리') as HTMLSelectElement;
    expect(home.value).toBe('q-upper-live');
    expect(home.selectedOptions[0].textContent).toBe('상위 결선 · 8강 1번 경기 승자 · 현재 연결');
    expect(Array.from(home.options).map((option) => option.value)).toEqual(['', 'q-upper-live', 'q-upper-ready', 'q-lower-ready']);
    expect(home.options[1]).toBeDisabled();
    expect(within(home).getByRole('option', { name: /하위 결선/ })).toBeEnabled();
  });

  it('잠긴 기존 원천을 표시하고 API에서 거절될 저장을 막는다', () => {
    render(
      <BracketFixtureToolsDialog
        open
        format="knockout"
        mode="link"
        tournamentId="t-1"
        bracket={makeBracket({
          groups: [makeGroup({ id: 'g-qf', name: '8강', phase: 'quarter' }), makeGroup({ id: 'g-sf', name: '4강', phase: 'semi' })],
          fixtures: [
            makeFixture({ id: 'q1', groupId: 'g-qf', fixtureNumber: 1, game: makeGame({ state: 'LIVE' }) }),
            makeFixture({ id: 'q2', groupId: 'g-qf', fixtureNumber: 2, game: makeGame() }),
            makeFixture({ id: 's1', groupId: 'g-sf', fixtureNumber: 3, game: makeGame(), bracketSources: [{ fixtureId: 'q1', outcome: 'WINNER', side: 'HOME' }] }),
          ],
        })}
        onClose={vi.fn()}
        showToast={vi.fn()}
      />,
    );

    expect(screen.getByText('시작된 경기가 있어 연결을 저장할 수 없어요. 기존 연결은 확인용으로 표시돼요.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '연결 저장' })).toBeDisabled();
    expect(mocks.setSources).not.toHaveBeenCalled();
  });

  it('모든 이전 경기가 시작됐어도 기존 연결이 있는 대상을 선택해 확인할 수 있다', () => {
    render(
      <BracketFixtureToolsDialog
        open
        format="knockout"
        mode="link"
        tournamentId="t-1"
        bracket={makeBracket({
          groups: [makeGroup({ id: 'g-qf', name: '8강', phase: 'quarter' }), makeGroup({ id: 'g-sf', name: '4강', phase: 'semi' })],
          fixtures: [
            makeFixture({ id: 'q1', groupId: 'g-qf', fixtureNumber: 1, game: makeGame({ state: 'LIVE' }) }),
            makeFixture({ id: 'q2', groupId: 'g-qf', fixtureNumber: 2, game: makeGame({ state: 'LIVE' }) }),
            makeFixture({ id: 's1', groupId: 'g-sf', fixtureNumber: 3, game: makeGame(), bracketSources: [{ fixtureId: 'q1', outcome: 'WINNER', side: 'HOME' }] }),
          ],
        })}
        onClose={vi.fn()}
        showToast={vi.fn()}
      />,
    );

    expect((screen.getByLabelText('연결할 경기') as HTMLSelectElement).value).toBe('s1');
    expect((screen.getByLabelText('홈 자리') as HTMLSelectElement).value).toBe('q1');
    expect(screen.getByText('시작된 경기가 있어 연결을 저장할 수 없어요. 기존 연결은 확인용으로 표시돼요.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '연결 저장' })).toBeDisabled();
  });

  it('취소된 기존 원천도 API 잠금 상태로 보고 저장을 막는다', () => {
    render(
      <BracketFixtureToolsDialog
        open
        format="knockout"
        mode="link"
        tournamentId="t-1"
        bracket={makeBracket({
          groups: [makeGroup({ id: 'g-qf', name: '8강', phase: 'quarter' }), makeGroup({ id: 'g-sf', name: '4강', phase: 'semi' })],
          fixtures: [
            makeFixture({ id: 'q1', groupId: 'g-qf', fixtureNumber: 1, game: makeGame(), status: 'cancelled' }),
            makeFixture({ id: 's1', groupId: 'g-sf', fixtureNumber: 3, game: makeGame(), bracketSources: [{ fixtureId: 'q1', outcome: 'WINNER', side: 'HOME' }] }),
          ],
        })}
        onClose={vi.fn()}
        showToast={vi.fn()}
      />,
    );

    expect(screen.getByText('시작된 경기가 있어 연결을 저장할 수 없어요. 기존 연결은 확인용으로 표시돼요.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '연결 저장' })).toBeDisabled();
    expect(mocks.setSources).not.toHaveBeenCalled();
  });

  it('공식 결과 포인터가 없는 DRAFT 원천은 API 규칙대로 연결 저장할 수 있다', () => {
    render(
      <BracketFixtureToolsDialog
        open
        format="knockout"
        mode="link"
        tournamentId="t-1"
        bracket={makeBracket({
          groups: [makeGroup({ id: 'g-qf', name: '8강', phase: 'quarter' }), makeGroup({ id: 'g-sf', name: '4강', phase: 'semi' })],
          fixtures: [
            makeFixture({ id: 'q1', groupId: 'g-qf', fixtureNumber: 1, game: makeGame({ latestRevision: { id: 'q1-draft', state: 'DRAFT', score: { home: 1, away: 0 }, entryMethod: 'quick' } }) }),
            makeFixture({ id: 'q2', groupId: 'g-qf', fixtureNumber: 2, game: makeGame() }),
            makeFixture({ id: 's1', groupId: 'g-sf', fixtureNumber: 3, game: makeGame(), bracketSources: [{ fixtureId: 'q1', outcome: 'WINNER', side: 'HOME' }] }),
          ],
        })}
        onClose={vi.fn()}
        showToast={vi.fn()}
      />,
    );

    expect(screen.getByRole('button', { name: '연결 저장' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: '연결 저장' }));
    expect(mocks.setSources).toHaveBeenCalledWith(
      { fixtureId: 's1', homeSourceFixtureId: 'q1', awaySourceFixtureId: null, homeSourceOutcome: 'WINNER' },
      expect.any(Object),
    );
  });

  it('이미 시작한 경기는 연결 대상에서 뺀다', () => {
    render(
      <BracketFixtureToolsDialog
        open
        format="knockout"
        mode="link"
        tournamentId="t-1"
        bracket={makeBracket({
          groups: [makeGroup({ id: 'g-qf', name: '8강', phase: 'quarter' }), makeGroup({ id: 'g-sf', name: '4강', phase: 'semi' })],
          fixtures: [
            makeFixture({ id: 'q1', groupId: 'g-qf', fixtureNumber: 1, game: makeGame() }),
            makeFixture({ id: 's1', groupId: 'g-sf', fixtureNumber: 3, game: makeGame({ state: 'LIVE' }) }),
          ],
        })}
        onClose={vi.fn()}
        showToast={vi.fn()}
      />,
    );
    expect(screen.getByText('이전 단계 경기를 이어 줄 수 있는 경기가 없어요.')).toBeInTheDocument();
  });

  it('연결할 수 있는 경기(앞 단계가 있는 경기)가 없으면 안내하고 저장을 막는다', () => {
    render(
      <BracketFixtureToolsDialog
        open
        format="knockout"
        mode="link"
        tournamentId="t-1"
        bracket={makeBracket({
          groups: [makeGroup({ id: 'g-qf', name: '8강', phase: 'quarter' })],
          fixtures: [makeFixture({ id: 'q1', groupId: 'g-qf', fixtureNumber: 1 })],
        })}
        onClose={vi.fn()}
        showToast={vi.fn()}
      />,
    );
    expect(screen.getByText('이전 단계 경기를 이어 줄 수 있는 경기가 없어요.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '연결 저장' })).toBeDisabled();
  });

  it('홈·원정 각 자리마다 승자·패자 토글을 골라 5·6위전·패자부활전 등 임의 경기에 연결할 수 있다', () => {
    const r56 = makeGroup({ id: 'g-56', name: '5·6위전', phase: 'final', sortOrder: 2 });
    const q1 = makeFixture({ id: 'q1', groupId: 'g-qf', fixtureNumber: 1, game: makeGame() });
    const q2 = makeFixture({ id: 'q2', groupId: 'g-qf', fixtureNumber: 2, game: makeGame() });
    const f56 = makeFixture({ id: 'f56', groupId: 'g-56', fixtureNumber: 5, round: '5·6위전', game: makeGame() });
    render(
      <BracketFixtureToolsDialog
        open
        format="knockout"
        mode="link"
        tournamentId="t-1"
        bracket={makeBracket({
          groups: [makeGroup({ id: 'g-qf', name: '8강', phase: 'quarter', sortOrder: 0 }), r56],
          fixtures: [q1, q2, f56],
        })}
        onClose={vi.fn()}
        showToast={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText('연결할 경기'), { target: { value: 'f56' } });
    const homeOutcomeGroup = screen.getByRole('radiogroup', { name: '홈 자리 진출 결과' });
    const awayOutcomeGroup = screen.getByRole('radiogroup', { name: '원정 자리 진출 결과' });
    fireEvent.click(homeOutcomeGroup.querySelectorAll('button')[1]); // 패자
    fireEvent.click(awayOutcomeGroup.querySelectorAll('button')[1]); // 패자
    fireEvent.change(screen.getByLabelText('홈 자리'), { target: { value: 'q1' } });
    fireEvent.change(screen.getByLabelText('원정 자리'), { target: { value: 'q2' } });
    fireEvent.click(screen.getByRole('button', { name: '연결 저장' }));

    expect(mocks.setSources).toHaveBeenCalledWith(
      {
        fixtureId: 'f56',
        homeSourceFixtureId: 'q1',
        awaySourceFixtureId: 'q2',
        homeSourceOutcome: 'LOSER',
        awaySourceOutcome: 'LOSER',
      },
      expect.any(Object),
    );
  });
});
