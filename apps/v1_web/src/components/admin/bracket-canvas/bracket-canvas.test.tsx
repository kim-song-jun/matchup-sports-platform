import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { makeFixture, makeGame, makeGroup, makeSlot } from '@/test/bracket-canvas-fixtures';
import { REGISTRATION_DRAG_MIME } from './bracket-canvas-dnd';
import { BracketCanvas, fixtureTitle } from './bracket-canvas';

const semi = makeGroup({ id: 'g-semi', name: '4강', phase: 'semi', sortOrder: 0 });
const final = makeGroup({ id: 'g-final', name: '결승', phase: 'final', sortOrder: 1 });
const third = makeGroup({ id: 'g-third', name: '3·4위전', phase: 'third_place', sortOrder: 2 });
const slots = [
  makeSlot({ id: 's1', label: '1번 자리' }),
  makeSlot({ id: 's2', label: '2번 자리' }),
  makeSlot({ id: 's3', label: '3번 자리' }),
  makeSlot({ id: 's4', label: '4번 자리' }),
];
const fixtures = [
  makeFixture({ id: 'f1', groupId: 'g-semi', fixtureNumber: 1, round: '4강', homeSlotId: 's1', awaySlotId: 's2' }),
  makeFixture({ id: 'f2', groupId: 'g-semi', fixtureNumber: 2, round: '4강', homeSlotId: 's3', awaySlotId: 's4' }),
  makeFixture({
    id: 'f3',
    groupId: 'g-final',
    fixtureNumber: 3,
    round: '결승',
    bracketSources: [
      { fixtureId: 'f1', outcome: 'WINNER', side: 'HOME' },
      { fixtureId: 'f2', outcome: 'WINNER', side: 'AWAY' },
    ],
  }),
  makeFixture({
    id: 'f4',
    groupId: 'g-third',
    fixtureNumber: 4,
    round: '3·4위전',
    bracketSources: [
      { fixtureId: 'f1', outcome: 'LOSER', side: 'HOME' },
      { fixtureId: 'f2', outcome: 'LOSER', side: 'AWAY' },
    ],
  }),
];

function renderCanvas(overrides: Partial<React.ComponentProps<typeof BracketCanvas>> = {}) {
  const props = {
    groups: [third, final, semi],
    fixtures,
    slots,
    selectedFixtureId: null,
    pendingRegistrationId: null,
    canWrite: true,
    onSelectFixture: vi.fn(),
    onAssignSlot: vi.fn(),
    onAssignDirect: vi.fn(),
    ...overrides,
  };
  const view = render(<BracketCanvas {...props} />);
  return { ...view, props };
}

describe('fixtureTitle', () => {
  it('결선은 단계 이름 + 번호, 조별은 조 이름까지 붙인다', () => {
    expect(fixtureTitle(fixtures[0], [semi])).toBe('4강 1번 경기');
    const groupFixture = makeFixture({ id: 'x', groupId: 'g-a', fixtureNumber: 5, round: 'league_r2' });
    expect(fixtureTitle(groupFixture, [makeGroup({ id: 'g-a', name: 'A조', phase: 'group' })])).toBe('A조 · 조별리그 2라운드 5번 경기');
  });
});

describe('BracketCanvas', () => {
  it('기존 6강 템플릿 상태로 부전승과 결승 연결을 표시하고 실제 경기 편집을 연다', () => {
    const rounds: [string, string, string, string, string] = ['r1', 'r2', 'r3', 's', 'f'];
    const sixFixtures = rounds.map((id, i) => makeFixture({ id, fixtureNumber: i + 1, groupId: i < 3 ? 'six' : i === 3 ? 'semi' : 'final', round: i < 3 ? '6강' : i === 3 ? '준결승' : '결승' }));
    const { container, props } = renderCanvas({
      sixTeamState: { rounds, bye: null, manual: false, winners: {}, needsReview: false },
      groups: [makeGroup({ id: 'six', name: '6강', phase: 'quarter' }), makeGroup({ id: 'semi', name: '준결승', phase: 'semi' }), makeGroup({ id: 'final', name: '결승', phase: 'final' })],
      fixtures: sixFixtures,
      slots: [],
    });
    expect(container.querySelectorAll('[data-fixture-id]')).toHaveLength(5);
    expect(within(screen.getByRole('region', { name: '6강' })).getByText('1번 경기')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: '6강' })).queryByText('6강 1번 경기')).not.toBeInTheDocument();
    expect(container.querySelectorAll('[data-connection]')).toHaveLength(2);
    expect(within(screen.getByRole('region', { name: '준결승' })).getByRole('group', { name: '준결승 부전승 · 선정 대기' })).toHaveTextContent('6강 승리팀 중 선정 대기');
    fireEvent.click(screen.getByRole('button', { name: '홈 결승 직행팀' }));
    expect(props.onSelectFixture).toHaveBeenCalledWith('f');
  });
  it('열 이름을 단계 순서(4강 > 결승 > 3·4위전)로 보여 준다', () => {
    renderCanvas();
    const headings = screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent);
    expect(headings).toEqual(['4강', '3·4위전', '결승']);
  });

  it('칸마다 제목과 자리 라벨을 그리고, 연결선은 승자 2 + 패자 2 개를 SVG 로 그린다', () => {
    const { container } = renderCanvas();
    expect(screen.getAllByRole('group')).toHaveLength(4);
    expect(screen.getByRole('button', { name: '홈 1번 자리' })).toBeInTheDocument();
    expect(container.querySelectorAll('svg path')).toHaveLength(4);
  });

  it('패자 연결선만 점선이라 색 없이도 승자선과 구분된다', () => {
    const { container } = renderCanvas();
    const dashed = [...container.querySelectorAll('svg path')].filter((path) => path.hasAttribute('stroke-dasharray'));
    expect(dashed).toHaveLength(2);
    expect(screen.getByText(/실선은 승자, 점선은 패자/)).toBeInTheDocument();
  });

  it('선택한 칸의 머리 버튼이 눌린 상태이고, 칸을 누르면 선택을 알린다', () => {
    const { props } = renderCanvas({ selectedFixtureId: 'f2' });
    expect(screen.getByRole('button', { name: '4강 2번 경기 열기' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: '4강 1번 경기 열기' })).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(screen.getByRole('button', { name: '4강 1번 경기 열기' }));
    expect(props.onSelectFixture).toHaveBeenCalledWith('f1');
  });

  it('고른 팀이 있으면 빈 자리 줄을 눌러 그 자리에 배정한다(키보드 경로)', () => {
    const { props } = renderCanvas({ pendingRegistrationId: 'reg-1' });
    const nodeOne = screen.getByRole('group', { name: '4강 1번 경기, 예정' });
    fireEvent.click(within(nodeOne).getByRole('button', { name: '원정 2번 자리, 선택한 팀을 여기에 넣어요' }));
    expect(props.onAssignSlot).toHaveBeenCalledWith('s2', 'reg-1');
    expect(props.onSelectFixture).not.toHaveBeenCalled();
  });
});

describe('BracketCanvas — 경기 제목', () => {
  it('renders the saved title on only its fixture and restores the generated title when cleared', () => {
    const renamed = { ...fixtures[0], displayTitle: '개막전' };
    const view = render(<BracketCanvas groups={[semi]} fixtures={[renamed]} slots={slots} selectedFixtureId={null} pendingRegistrationId={null} canWrite onSelectFixture={vi.fn()} onAssignSlot={vi.fn()} onAssignDirect={vi.fn()} />);
    expect(screen.getByRole('button', { name: '개막전 열기' })).toBeInTheDocument();
    expect(fixtureTitle(fixtures[1], [semi])).toBe('4강 2번 경기');
    view.rerender(<BracketCanvas groups={[semi]} fixtures={[{ ...renamed, displayTitle: null }]} slots={slots} selectedFixtureId={null} pendingRegistrationId={null} canWrite onSelectFixture={vi.fn()} onAssignSlot={vi.fn()} onAssignDirect={vi.fn()} />);
    expect(screen.getByRole('button', { name: '4강 1번 경기 열기' })).toBeInTheDocument();
    view.unmount();
  });
});

describe('BracketCanvas — 조별+결선 조 편성 블록', () => {
  const gA = makeGroup({ id: 'gA', name: 'A조', phase: 'group', sortOrder: 0, advanceCount: 2 });
  const gB = makeGroup({ id: 'gB', name: 'B조', phase: 'group', sortOrder: 1, advanceCount: 2 });
  const gSemi = makeGroup({ id: 'g-semi', name: '4강', phase: 'semi', sortOrder: 0 });
  const gFinal = makeGroup({ id: 'g-final', name: '결승', phase: 'final', sortOrder: 1 });
  const entry = (groupId: string, letter: string, position: number, team: string | null = null) =>
    makeSlot({
      id: `e${letter}${position}`, kind: 'ENTRY', groupId, position, label: `${letter}조 ${position}번`,
      registrationId: team === null ? null : `reg-${letter}${position}`, teamName: team,
    });
  const rank = (letter: string, sourceGroupId: string, position: number) =>
    makeSlot({ id: `r${letter}${position}`, kind: 'GROUP_RANK', groupId: 'g-semi', sourceGroupId, position, label: `${letter}조 ${position}위` });
  const splitRank = (letter: string, sourceGroupId: string, targetGroupId: string, position: number, bracketTrack: 'upper' | 'lower') => ({
    ...makeSlot({ id: `split-${letter}${position}`, kind: 'GROUP_RANK', groupId: targetGroupId, sourceGroupId, position, label: `${letter}조 ${position}위` }),
    bracketTrack,
  });
  const rankSlots = [rank('A', 'gA', 1), rank('A', 'gA', 2), rank('B', 'gB', 1), rank('B', 'gB', 2)];
  const groupSlots = [
    entry('gA', 'A', 1, '서울FC'), entry('gA', 'A', 2), entry('gA', 'A', 3), entry('gA', 'A', 4),
    entry('gB', 'B', 1), entry('gB', 'B', 2), entry('gB', 'B', 3), entry('gB', 'B', 4),
  ];
  const groupFixtures = (aGame = makeGame()) => [
    // 일부러 번호가 큰 경기를 앞에 둔다 — 첫 경기 판정은 입력 순서가 아니라 번호 순이어야 한다.
    makeFixture({ id: 'fa2', groupId: 'gA', fixtureNumber: 6, round: 'league_r2', homeSlotId: 'eA1', awaySlotId: 'eA3' }),
    makeFixture({ id: 'fa1', groupId: 'gA', fixtureNumber: 1, round: 'league_r1', homeSlotId: 'eA1', awaySlotId: 'eA2', game: aGame }),
    makeFixture({ id: 'fb1', groupId: 'gB', fixtureNumber: 2, round: 'league_r1', homeSlotId: 'eB1', awaySlotId: 'eB2' }),
    makeFixture({ id: 'sf1', groupId: 'g-semi', fixtureNumber: 7, round: '4강', homeSlotId: 'rA1', awaySlotId: 'rB2' }),
    makeFixture({ id: 'sf2', groupId: 'g-semi', fixtureNumber: 8, round: '4강', homeSlotId: 'rB1', awaySlotId: 'rA2' }),
    makeFixture({
      id: 'fin', groupId: 'g-final', fixtureNumber: 9, round: '결승',
      bracketSources: [{ fixtureId: 'sf1', outcome: 'WINNER', side: 'HOME' }, { fixtureId: 'sf2', outcome: 'WINNER', side: 'AWAY' }],
    }),
  ];
  const stageProps = (aGame?: ReturnType<typeof makeGame>) => ({
    groups: [gFinal, gSemi, gB, gA],
    fixtures: groupFixtures(aGame),
    slots: [...groupSlots, ...rankSlots],
  });

  it('조마다 편성 블록을 그리고 열 이름 "조 편성" 이 4강 앞에 온다', () => {
    renderCanvas(stageProps());
    expect(screen.getByRole('group', { name: 'A조 조 편성' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'B조 조 편성' })).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['A조', 'B조', '조 편성', '4강', '결승']);
    expect(within(screen.getByRole('group', { name: 'A조 조 편성' })).getByRole('button', { name: 'A조 1번, 서울FC' })).toBeInTheDocument();
    expect(within(screen.getByRole('group', { name: 'A조 조 편성' })).getByRole('button', { name: 'A조 2번, 빈 자리' })).toBeInTheDocument();
  });

  it('하위 트랙 GROUP_RANK 슬롯이 있을 때 이름과 무관하게 분리 진출 규칙을 표시한다', () => {
    const lower = makeGroup({ id: 'g-lower', name: '패자부활', phase: 'quarter', sortOrder: 2 });
    renderCanvas({
      ...stageProps(),
      groups: [gFinal, gSemi, lower, gB, gA],
      slots: [
        ...groupSlots,
        splitRank('A', 'gA', 'g-semi', 1, 'upper'),
        splitRank('A', 'gA', 'g-semi', 2, 'upper'),
        splitRank('B', 'gB', 'g-semi', 1, 'upper'),
        splitRank('B', 'gB', 'g-semi', 2, 'upper'),
        splitRank('A', 'gA', 'g-lower', 3, 'lower'),
        splitRank('A', 'gA', 'g-lower', 4, 'lower'),
        splitRank('B', 'gB', 'g-lower', 3, 'lower'),
        splitRank('B', 'gB', 'g-lower', 4, 'lower'),
      ],
    });
    expect(screen.getAllByText('1·2위 상위 · 3·4위 하위')).toHaveLength(2);
    expect(screen.queryByText('상위 2팀 진출')).not.toBeInTheDocument();
  });

  it('조 순위 연결선 4개는 선·점 점선이고 설명 문구가 따로 붙는다 (승자선 설명과 구분)', () => {
    const { container } = renderCanvas(stageProps());
    expect(container.querySelectorAll('svg path[stroke-dasharray="10 4 2 4"]')).toHaveLength(4);
    expect(screen.getByText('선과 점이 번갈아 나오는 점선은 조 순위로 올라오는 곳이에요.')).toBeInTheDocument();
    expect(screen.getByText(/실선은 승자, 점선은 패자/)).toBeInTheDocument();
  });

  it('팀을 고른 상태에서 빈 조 자리를 누르면 그 자리에 배정한다', () => {
    const { props } = renderCanvas({ ...stageProps(), pendingRegistrationId: 'reg-9' });
    fireEvent.click(screen.getByRole('button', { name: 'A조 2번, 빈 자리, 선택한 팀을 여기에 넣어요' }));
    expect(props.onAssignSlot).toHaveBeenCalledWith('eA2', 'reg-9');
    expect(props.onSelectFixture).not.toHaveBeenCalled();
  });

  it('팀을 고르지 않고 자리를 누르면 그 자리를 쓰는 경기 중 번호가 가장 앞선 경기를 연다', () => {
    const { props } = renderCanvas(stageProps());
    fireEvent.click(screen.getByRole('button', { name: 'A조 1번, 서울FC' }));
    expect(props.onSelectFixture).toHaveBeenCalledWith('fa1'); // fa2(6번)도 eA1 을 쓰지만 1번 경기가 먼저
  });

  it('쓰는 경기가 하나라도 시작됐으면 그 자리는 팀을 고른 상태에서도 넣을 수 없다 — 시작 전 자리는 넣는다', () => {
    const { props } = renderCanvas({ ...stageProps(makeGame({ state: 'LIVE' })), pendingRegistrationId: 'reg-9' });
    // eA1·eA2 는 진행 중인 fa1 이 쓴다. eA3 은 시작 전 fa2 만 쓴다.
    const block = within(screen.getByRole('group', { name: 'A조 조 편성' }));
    expect(block.queryByRole('button', { name: /A조 1번.*선택한 팀을 여기에 넣어요/ })).not.toBeInTheDocument();
    fireEvent.click(block.getByRole('button', { name: 'A조 1번, 서울FC' }));
    expect(props.onAssignSlot).not.toHaveBeenCalled();
    expect(props.onSelectFixture).toHaveBeenCalledWith('fa1');
    fireEvent.click(block.getByRole('button', { name: 'A조 3번, 빈 자리, 선택한 팀을 여기에 넣어요' }));
    expect(props.onAssignSlot).toHaveBeenCalledWith('eA3', 'reg-9');
  });

  it('끌어 놓은 팀을 조 자리에 넣는다', () => {
    const { props } = renderCanvas(stageProps());
    const row = screen.getByRole('button', { name: 'B조 2번, 빈 자리' }).closest('li')!;
    fireEvent.drop(row, { dataTransfer: { getData: (type: string) => (type === REGISTRATION_DRAG_MIME ? 'reg-7' : '') } });
    expect(props.onAssignSlot).toHaveBeenCalledWith('eB2', 'reg-7');
  });

  it('읽기 전용에서는 고른 팀이 있어도 넣을 수 없다', () => {
    renderCanvas({ ...stageProps(), canWrite: false, pendingRegistrationId: 'reg-9' });
    expect(screen.queryByRole('button', { name: /A조 2번.*선택한 팀을 여기에 넣어요/ })).not.toBeInTheDocument();
  });

  it('순위 자리가 없는 대진(토너먼트)에는 조 편성 블록도 순위 연결 설명도 없다 — 대조군', () => {
    const { container } = renderCanvas();
    expect(screen.queryByRole('group', { name: /조 편성/ })).not.toBeInTheDocument();
    expect(container.querySelector('svg path[stroke-dasharray="10 4 2 4"]')).toBeNull();
    expect(screen.queryByText(/조 순위로 올라오는 곳/)).not.toBeInTheDocument();
  });
});


it.each([null, 'r1'])('부전승 타일은 배정 후 시드 문구를 숨기고 배경을 강조한다 (%s)', (registrationId) => {
  renderCanvas({
    groups: [makeGroup({ id: 'r12', phase: 'round12', name: '12강' }), makeGroup({ id: 'q', phase: 'quarter', name: '8강' })],
    slots: [makeSlot({ id: 'bye', kind: 'BYE', groupId: 'r12', label: '5번 시드', registrationId, teamName: registrationId ? '확정팀' : null })],
    fixtures: [makeFixture({ id: 'quarter', fixtureNumber: 1, groupId: 'q', round: '8강', homeSlotId: 'bye', homeRegistrationId: registrationId, homeTeamName: registrationId ? '확정팀' : 'TBD' })],
  });
  const tile = screen.getByRole('button', { name: `부전승 ${registrationId ? '확정팀' : '5번 시드'} 편집` });
  if (registrationId) {
    expect(tile).not.toHaveTextContent('5번 시드');
    expect(tile).toHaveStyle({ background: 'var(--blue50)' });
  } else {
    expect(tile).toHaveTextContent('5번 시드');
    expect(tile).not.toHaveStyle({ background: 'var(--blue50)' });
  }
});

describe('named finals are stacked in independent diagrams', () => {
  it.each([2,10])('renders %i finals as separate sections and keeps every fixture selectable', count => {
    const groups = Array.from({length: count}, (_,i) => makeGroup({ id: 'g-'+i, name: '결승', phase: 'final', bracketTrack: '토너먼트 '+i, bracketColorIndex: i, sortOrder: i*100 }));
    const fixtures = groups.map((group,i) => makeFixture({ id: 'f-'+i, groupId: group.id, fixtureNumber: i+1, round: '결승' }));
    const { container, props } = renderCanvas({ groups, fixtures, slots: [] });
    const sections = [...container.querySelectorAll('details')];
    expect(sections).toHaveLength(count);
    sections.forEach((section,i) => {
      expect(within(section).getByRole('region', {name:'대진 그림'})).toBeInTheDocument();
      expect(within(section).getAllByRole('group')).toHaveLength(1);
      expect(section.querySelector('.tm-final-color-'+i)).toBeInTheDocument();
      fireEvent.click(within(section).getByRole('button', {name: new RegExp((i+1)+'번 경기 열기')}));
      expect(props.onSelectFixture).toHaveBeenLastCalledWith('f-'+i);
    });
    const last = sections[count-1] as HTMLDetailsElement;
    last.open = false;
    fireEvent.click(within(screen.getByRole('navigation', {name:'토너먼트 그림 바로가기'})).getByRole('button', {name:'토너먼트 '+(count-1)}));
    expect(last.open).toBe(true);
  });
  it('retains preliminary rank slot assignment and confines winner paths to their final', () => {
    const preliminary = makeGroup({ id:'pre', name:'A조', phase:'group' });
    const first = makeGroup({ id:'a-semi', name:'4강', phase:'semi', bracketTrack:'챔피언' });
    const last = makeGroup({ id:'a-final', name:'결승', phase:'final', bracketTrack:'챔피언', sortOrder:1 });
    const other = makeGroup({ id:'b-final', name:'결승', phase:'final', bracketTrack:'챌린지', sortOrder:100 });
    const rank = makeSlot({ id:'rank', groupId:first.id, kind:'GROUP_RANK', sourceGroupId:preliminary.id, label:'A조 1위' });
    const entry = makeSlot({ id:'entry', groupId:preliminary.id, kind:'ENTRY', label:'A조 1번' });
    const fixtures = [makeFixture({id:'a1', groupId:first.id, fixtureNumber:1, homeSlotId:rank.id}),makeFixture({id:'a2',groupId:last.id,fixtureNumber:2,bracketSources:[{fixtureId:'a1',outcome:'WINNER',side:'HOME'}]}),makeFixture({id:'b',groupId:other.id,fixtureNumber:3})];
    const {container,props} = renderCanvas({groups:[preliminary,first,last,other],fixtures,slots:[entry,rank],pendingRegistrationId:'reg-1'});
    const sections = [...container.querySelectorAll('details')];
    expect(sections).toHaveLength(3);
    expect(sections[1].querySelectorAll('svg path')).toHaveLength(1);
    expect(sections[2].querySelectorAll('svg path')).toHaveLength(0);
    fireEvent.click(within(sections[1]).getByRole('button',{name:/홈 A조 1위/}));
    expect(props.onAssignSlot).not.toHaveBeenCalled();
    expect(props.onSelectFixture).toHaveBeenCalledWith('a1');
    fireEvent.click(within(sections[0]).getByRole('button',{name:'A조 1번, 빈 자리, 선택한 팀을 여기에 넣어요'}));
    expect(props.onAssignSlot).toHaveBeenCalledWith('entry','reg-1');
    expect(within(sections[0]).getAllByText('A조').length).toBeGreaterThan(0);
  });
});

describe('BracketCanvas — 배율·전체화면 HUD', () => {
  it('축소/확대, 100% 재설정, 맞춤, 전체화면 및 ESC 닫기가 동작한다', () => {
    renderCanvas();
    const toolbar = screen.getByRole('toolbar', { name: '대진 보기 배율' });
    const stage = screen.getByTestId('bracket-canvas-stage');
    expect(stage.style.transform).toBe('');

    fireEvent.click(within(toolbar).getByRole('button', { name: '대진 축소' }));
    expect(stage.style.transform).toBe('scale(0.85)');
    expect(within(toolbar).getByRole('button', { name: '배율 100%로 재설정' })).toHaveTextContent('85%');

    fireEvent.click(within(toolbar).getByRole('button', { name: '배율 100%로 재설정' }));
    expect(stage.style.transform).toBe('');
    expect(within(toolbar).getByRole('button', { name: '배율 100%로 재설정' })).toHaveTextContent('100%');

    const fsBtn = within(toolbar).getByRole('button', { name: '대진 전체화면' });
    fireEvent.click(fsBtn);
    expect(screen.getByRole('button', { name: '전체화면 닫기' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.getByRole('button', { name: '대진 전체화면' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('Ctrl/Meta+휠은 non-passive 리스너로 브라우저 확대 기본 동작을 막고 캔버스 배율을 바꾼다', () => {
    const addListenerSpy = vi.spyOn(HTMLDivElement.prototype, 'addEventListener');
    renderCanvas();
    const viewport = screen.getByTestId('bracket-canvas-viewport');
    const wheelCalls = addListenerSpy.mock.calls.filter(([type]) => type === 'wheel');
    expect(wheelCalls.some(([, , options]) => typeof options === 'object' && options !== null && options.passive === false)).toBe(true);
    addListenerSpy.mockRestore();

    const toolbar = screen.getByRole('toolbar', { name: '대진 보기 배율' });
    const resetBtn = within(toolbar).getByRole('button', { name: '배율 100%로 재설정' });

    const plainWheel = new WheelEvent('wheel', { deltaY: -100, cancelable: true });
    fireEvent(viewport, plainWheel);
    expect(plainWheel.defaultPrevented).toBe(false);
    expect(resetBtn).toHaveTextContent('100%');

    const ctrlZoomOut = new WheelEvent('wheel', { deltaY: 100, ctrlKey: true, cancelable: true });
    fireEvent(viewport, ctrlZoomOut);
    expect(ctrlZoomOut.defaultPrevented).toBe(true);
    expect(resetBtn).toHaveTextContent('85%');

    const metaZoomIn = new WheelEvent('wheel', { deltaY: -100, metaKey: true, cancelable: true });
    fireEvent(viewport, metaZoomIn);
    expect(metaZoomIn.defaultPrevented).toBe(true);
    expect(resetBtn).toHaveTextContent('100%');
  });

  it('키보드 +/=/-/0 단축키로 확대·축소·초기화하고, 입력 요소에 포커스가 있으면 동작하지 않는다', () => {
    render(
      <div>
        <input aria-label="테스트 입력" />
        <textarea aria-label="테스트 메모" />
        <select aria-label="테스트 선택"><option value="a">A</option></select>
        <div role="textbox" aria-label="편집 영역" contentEditable suppressContentEditableWarning />
        <BracketCanvas
          groups={[third, final, semi]}
          fixtures={fixtures}
          slots={slots}
          selectedFixtureId={null}
          pendingRegistrationId={null}
          canWrite
          onSelectFixture={vi.fn()}
          onAssignSlot={vi.fn()}
          onAssignDirect={vi.fn()}
        />
      </div>,
    );
    const resetBtn = screen.getByRole('button', { name: '배율 100%로 재설정' });

    fireEvent.keyDown(window, { key: '+' });
    expect(resetBtn).toHaveTextContent('115%');
    fireEvent.keyDown(window, { key: '=' });
    expect(resetBtn).toHaveTextContent('130%');
    fireEvent.keyDown(window, { key: '-' });
    expect(resetBtn).toHaveTextContent('115%');
    fireEvent.keyDown(window, { key: '0' });
    expect(resetBtn).toHaveTextContent('100%');

    for (const element of [
      screen.getByLabelText('테스트 입력'),
      screen.getByLabelText('테스트 메모'),
      screen.getByLabelText('테스트 선택'),
      screen.getByLabelText('편집 영역'),
    ]) {
      element.focus();
      fireEvent.keyDown(element, { key: '-' });
      expect(resetBtn).toHaveTextContent('100%');
    }
  });
});
