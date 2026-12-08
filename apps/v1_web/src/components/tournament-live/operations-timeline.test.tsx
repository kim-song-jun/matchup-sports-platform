import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { V1TournamentField, V1TournamentOperationsBoardItem, V1TournamentStaffAssignment, V1TournamentStaffRole } from '@/types/api';
import { BoardCardView } from './board-card';
import { OperationsTimeline } from './operations-timeline';
import { buildBoardCards, buildFieldColumns, type BoardCard } from './ops-board-model';

function fx(id: string, fieldId: string | null, scheduledAt: string | null, over: Partial<V1TournamentOperationsBoardItem> = {}): V1TournamentOperationsBoardItem {
  return {
    fixtureId: id,
    tournamentId: 't-1',
    round: '조별리그 1라운드',
    fixtureNumber: Number(id.replace(/\D/g, '')) || 1,
    legNumber: null,
    groupName: 'A조',
    gameId: `g-${id}`,
    gameState: 'SCHEDULED',
    fieldId,
    fieldName: fieldId === null ? null : `구장 ${fieldId.replace('f', '')}`,
    homeRegistrationId: 'r-h',
    awayRegistrationId: 'r-a',
    scheduledAt,
    currentScore: null,
    currentRevisionState: null,
    warnings: [],
    version: 1,
    revisionId: null,
    stableRevision: 'v1',
    ...over,
  };
}

const fields: V1TournamentField[] = [
  { id: 'f1', tournamentId: 't-1', scopeKey: 'f1', name: '구장 1', sortOrder: 1, active: true, version: 1 },
  { id: 'f2', tournamentId: 't-1', scopeKey: 'f2', name: '구장 2', sortOrder: 2, active: true, version: 1 },
];

const operator = (fieldId: string, expiresAt: string | null): V1TournamentStaffAssignment => ({
  id: `s-${fieldId}`, tournamentId: 't-1', userId: `u-${fieldId}`, role: 'FIELD_OPERATOR', fieldId, fixtureIds: [], version: 1,
  expiresAt, revokedAt: null, grantedByUserId: null, createdAt: '2026-12-01T00:00:00.000Z', nickname: '이서연',
});

function cardsFor(items: V1TournamentOperationsBoardItem[], role: V1TournamentStaffRole = 'PLATFORM_OPS', staff: V1TournamentStaffAssignment[] = []) {
  return buildBoardCards({
    items,
    liveWarnings: new Map(),
    labelFor: (item) => ({ title: `팀 ${item.fixtureId}`, subtitle: item.round ?? '' }),
    staff,
    role,
    now: new Date('2026-12-20T01:15:00Z'),
  });
}

function renderTimeline(cards: BoardCard[], opts: { liveBase?: string; consoleQuery?: string; now?: string | null; staff?: V1TournamentStaffAssignment[] } = {}) {
  const liveBase = opts.liveBase ?? '/admin/live/t-1';
  const consoleQuery = opts.consoleQuery ?? '';
  const columns = buildFieldColumns(cards, '2026-12-20', fields, opts.staff ?? []);
  const dayCards = cards.filter((c) => c.dayKey === '2026-12-20');
  return render(
    <OperationsTimeline
      columns={columns}
      cards={dayCards}
      nowTimeLabel={opts.now === undefined ? null : opts.now}
      renderCard={(card) => <BoardCardView key={card.fixtureId} card={card} liveBase={liveBase} consoleQuery={consoleQuery} onOpenInfo={() => {}} />}
    />,
  );
}

describe('OperationsTimeline', () => {
  const items = [
    fx('1', 'f1', '2026-12-20T00:00:00Z', { gameState: 'ENDED', revisionId: 'r1', currentRevisionState: 'OFFICIAL', currentScore: { home: 2, away: 1 } }),
    fx('7', 'f2', '2026-12-20T00:30:00Z', { gameState: 'ENDED', revisionId: null }),
    fx('2', 'f1', '2026-12-20T01:00:00Z', { gameState: 'LIVE' }),
    fx('3', 'f1', '2026-12-20T02:00:00Z'),
    fx('8', 'f2', '2026-12-20T01:30:00Z'),
    fx('9', 'f2', '2026-12-20T01:30:00Z'),
    fx('20', null, '2026-12-20T03:00:00Z'),
  ];

  it('구장별 열 머리와 구장 미정 열을 그리고, 같은 칸의 경기는 쌓는다', () => {
    renderTimeline(cardsFor(items), { staff: [operator('f2', '2026-12-20T05:00:00Z')] });

    const headers = screen.getAllByRole('columnheader');
    expect(headers.map((h) => h.textContent)).toEqual([
      '시간',
      expect.stringContaining('구장 1'),
      expect.stringContaining('구장 2'),
      expect.stringContaining('구장 미정'),
    ]);
    expect(headers[1]).toHaveTextContent('구장 담당자 없음');
    expect(headers[1]).toHaveTextContent('경기 3');
    expect(headers[2]).toHaveTextContent('구장 담당자 이서연');
    expect(headers[2]).toHaveTextContent('14:00까지');

    // Continuous calendar court cells: court 2 has matches at 09:30 and two overlapping matches at 10:30 rendered side-by-side in lanes.
    const rowHeader = screen.getByRole('rowheader');
    expect(rowHeader).toHaveTextContent('08:00');
    expect(rowHeader).toHaveTextContent('21:00');
    const cells = screen.getAllByRole('cell');
    const court2Articles = within(cells[1]).getAllByRole('article');
    expect(court2Articles).toHaveLength(3);
    expect(court2Articles[1].parentElement?.style.width).toContain('50%');
    expect(court2Articles[2].parentElement?.style.left).toBe('50%');
  });

  it('구장 열은 카드 제목이 읽히는 최소 폭을 지키고, 모자라면 판이 가로로 밀린다', () => {
    renderTimeline(cardsFor(items));

    const table = screen.getByRole('table', { name: '구장별 경기 시간표' });
    expect(table).toHaveClass('overflow-x-auto');
    expect(table).toHaveAttribute('tabindex', '0');
    const rows = within(table).getAllByRole('row');
    for (const row of rows) {
      expect(row.style.gridTemplateColumns).toBe('56px repeat(3, minmax(240px, 1fr))');
      expect(row.style.minWidth).toBe('824px');
    }
  });

  it('카드마다 링크는 하나 이하이고 운영 콘솔·더보기 컨트롤이 없다', () => {
    renderTimeline(cardsFor(items));

    for (const article of screen.getAllByRole('article')) {
      expect(within(article).queryAllByRole('link').length).toBeLessThanOrEqual(1);
    }
    expect(screen.queryByRole('link', { name: /운영 콘솔/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /더보기|운영 콘솔/ })).not.toBeInTheDocument();
  });

  it('결과 확정·경기 콘솔 링크가 지금 표면의 주소로 간다', () => {
    const cards = cardsFor(items);
    const { unmount } = renderTimeline(cards);

    expect(within(screen.getByRole('article', { name: /팀 7/ })).getByRole('link')).toHaveAttribute('href', '/admin/live/t-1/results?fixtureId=7');
    expect(within(screen.getByRole('article', { name: /팀 2$/ })).getByRole('link')).toHaveAttribute('href', '/admin/live/t-1/fixtures/2/operate');
    unmount();

    renderTimeline(cards, { liveBase: '/tournament-ops/tournaments/t-1', consoleQuery: '?from=board' });
    expect(within(screen.getByRole('article', { name: /팀 2$/ })).getByRole('link')).toHaveAttribute('href', '/tournament-ops/tournaments/t-1/fixtures/2/operate?from=board');
  });

  it('담당자 없음 카드는 구장 담당자 화면으로 보내는 버튼을 준다', () => {
    const cards = cardsFor([fx('12', 'f2', '2026-12-20T05:30:00Z')], 'PLATFORM_OPS', [operator('f2', '2026-12-20T05:00:00Z')]);
    renderTimeline(cards, { staff: [operator('f2', '2026-12-20T05:00:00Z')] });

    const card = screen.getByRole('article', { name: /팀 12/ });
    expect(card).toHaveTextContent('구장 담당자가 없어요');
    expect(within(card).getByRole('link', { name: /담당자 배정하기/ })).toHaveAttribute('href', '/admin/live/t-1/staff');
  });

  it('상태는 글자 배지로 알리고, 확정됨 카드는 공식 점수를 보여 준다', () => {
    renderTimeline(cardsFor(items));

    expect(within(screen.getByRole('article', { name: /팀 1$/ })).getByText('결과 확정됨')).toBeInTheDocument();
    expect(screen.getByRole('article', { name: /팀 1$/ })).toHaveTextContent('2 : 1');
    expect(within(screen.getByRole('article', { name: /팀 7/ })).getByText('결과 확정 대기')).toBeInTheDocument();
    expect(within(screen.getByRole('article', { name: /팀 2$/ })).getByText('진행 중')).toBeInTheDocument();
    expect(within(screen.getByRole('article', { name: /팀 3$/ })).getByText('예정')).toBeInTheDocument();
  });

  it('승부차기로 갈린 확정 카드는 정규시간 점수 아래에 승부차기를 함께 보여 준다', () => {
    const penalty = fx('9', 'f1', '2026-12-20T00:00:00Z', {
      gameState: 'ENDED',
      revisionId: 'r9',
      currentRevisionState: 'OFFICIAL',
      currentScore: { home: 0, away: 0, penalties: { home: 2, away: 0 } },
    });
    render(<BoardCardView card={cardsFor([penalty])[0]} liveBase="/admin/live/t-1" consoleQuery="" onOpenInfo={() => {}} />);

    expect(screen.getByRole('article', { name: '팀 9' })).toHaveTextContent('0 : 0');
    expect(screen.getByRole('article', { name: '팀 9' })).toHaveTextContent('승부차기 2:0');
  });

  it('확정 결과가 없으면 점수 줄을 그리지 않는다(0:0 으로 오독되지 않게)', () => {
    render(<BoardCardView card={cardsFor([fx('4', 'f1', '2026-12-20T00:00:00Z', { gameState: 'ENDED', revisionId: null })])[0]} liveBase="/admin/live/t-1" consoleQuery="" onOpenInfo={() => {}} />);
    expect(screen.getByRole('article', { name: '팀 4' })).not.toHaveTextContent(/\d : \d/);
  });

  it('제목 버튼을 누르면 경기 정보를 연다', async () => {
    const onOpenInfo = vi.fn();
    const cards = cardsFor(items);
    render(<BoardCardView card={cards[0]} liveBase="/admin/live/t-1" consoleQuery="" onOpenInfo={onOpenInfo} />);

    await userEvent.setup().click(screen.getByRole('button', { name: '팀 1 경기 정보' }));
    expect(onOpenInfo).toHaveBeenCalledWith(cards[0]);
  });

  it('지금 선은 오늘 날짜의 현재 시각(분 단위 위치)에 놓인다', () => {
    renderTimeline(cardsFor(items), { now: '10:15' });

    const separator = screen.getByRole('separator', { name: '지금 10:15' });
    expect(separator).toBeInTheDocument();
    // 112px/hr -> 10:15 is 135 minutes = Math.round(135 * 112 / 60) = 252px
    expect(separator.style.top).toBe('252px');
  });

  it('24시간 전체 보기 토글을 누르면 00:00부터 23:00까지 시간 축이 확장된다', async () => {
    const user = userEvent.setup();
    renderTimeline(cardsFor(items));
    expect(screen.getByRole('rowheader')).not.toHaveTextContent('00:00');
    await user.click(screen.getByRole('button', { name: /24시간 전체 보기/ }));
    expect(screen.getByRole('rowheader')).toHaveTextContent('00:00');
    expect(screen.getByRole('rowheader')).toHaveTextContent('23:00');
  });

  it('지금 선이 없으면(오늘이 아닌 날) 그리지 않는다', () => {
    renderTimeline(cardsFor(items), { now: null });
    expect(screen.queryByRole('separator')).not.toBeInTheDocument();
  });

  it('편집 가능 모드에서 빈 시간 칸 클릭·카드 드롭 시 30분 단위로 스냅해 콜백을 호출하고, 색 띠 클래스는 남기지 않는다', () => {
    const onSlotClick = vi.fn();
    const onRescheduleCard = vi.fn();
    const cards = cardsFor(items);
    const columns = buildFieldColumns(cards, '2026-12-20', fields, []);
    const dayCards = cards.filter((c) => c.dayKey === '2026-12-20');

    const { container } = render(
      <OperationsTimeline
        columns={columns}
        cards={dayCards}
        nowTimeLabel="10:15"
        canQuickEdit
        onSlotClick={onSlotClick}
        onRescheduleCard={onRescheduleCard}
        renderCard={(card) => <BoardCardView key={card.fixtureId} card={card} liveBase="/admin/live/t-1" consoleQuery="" onOpenInfo={() => {}} />}
      />,
    );

    const cell = screen.getByRole('cell', { name: '구장 1 시간표 (클릭하여 경기 배정)' });
    vi.spyOn(cell, 'getBoundingClientRect').mockReturnValue({
      top: 0,
      left: 0,
      right: 240,
      bottom: 1232,
      width: 240,
      height: 1232,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    // 112px/hr -> y=168px is 1.5h past 08:00 = 09:30
    cell.dispatchEvent(new MouseEvent('click', { bubbles: true, clientY: 168 }));
    expect(onSlotClick).toHaveBeenCalledWith({ fieldKey: 'f1', fieldName: '구장 1', timeLabel: '09:30' });

    // y=280px is 2.5h past 08:00 = 10:30
    const dropEvent = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(dropEvent, 'clientY', { value: 280 });
    Object.defineProperty(dropEvent, 'dataTransfer', { value: { getData: () => '9' } });
    cell.dispatchEvent(dropEvent);
    expect(onRescheduleCard).toHaveBeenCalledWith('9', { fieldKey: 'f1', timeLabel: '10:30' });

    const offenders = [...container.querySelectorAll('*')].filter((el) => /border-l|border-r-[2-9]|inset|before:/.test(el.getAttribute('class') ?? ''));
    expect(offenders).toHaveLength(0);
  });

  it('한쪽 색 띠 클래스가 어디에도 없다', () => {
    const { container } = renderTimeline(cardsFor(items), { now: '10:15' });
    const offenders = [...container.querySelectorAll('*')].filter((el) => /border-l|border-r-[2-9]|inset|before:/.test(el.getAttribute('class') ?? ''));
    expect(offenders).toHaveLength(0);
  });

  it('20분 간격 풋살 연속 경기(09:00, 09:20, 09:40)는 겹침 레인으로 쪼개지지 않고 단일 열에 배치된다', () => {
    const futsalItems = [
      fx('101', 'f1', '2026-12-20T00:00:00Z'),
      fx('102', 'f1', '2026-12-20T00:20:00Z'),
      fx('103', 'f1', '2026-12-20T00:40:00Z'),
    ];
    renderTimeline(cardsFor(futsalItems));

    const cells = screen.getAllByRole('cell');
    const court1Articles = within(cells[0]).getAllByRole('article');
    expect(court1Articles).toHaveLength(3);
    for (const article of court1Articles) {
      const wrapper = article.parentElement!;
      expect(wrapper.style.left).toBe('0%');
      expect(wrapper.style.width).toBe('calc(100% - 4px)');
      expect(Number.parseInt(wrapper.style.height, 10)).toBeGreaterThanOrEqual(100);
    }
    const tops = court1Articles.map((article) => Number.parseInt(article.parentElement!.style.top, 10));
    expect(tops[1] - tops[0]).toBeGreaterThanOrEqual(106);
    expect(tops[2] - tops[1]).toBeGreaterThanOrEqual(106);
  });

  it('빈 칸 클릭과 드롭은 :15, :20, :45 등 5분 단위 시각도 겨냥할 수 있다', () => {
    const onSlotClick = vi.fn();
    const onRescheduleCard = vi.fn();
    const cards = cardsFor(items);
    const columns = buildFieldColumns(cards, '2026-12-20', fields, []);
    const dayCards = cards.filter((c) => c.dayKey === '2026-12-20');

    render(
      <OperationsTimeline
        columns={columns}
        cards={dayCards}
        nowTimeLabel="10:15"
        canQuickEdit
        onSlotClick={onSlotClick}
        onRescheduleCard={onRescheduleCard}
        renderCard={(card) => <BoardCardView key={card.fixtureId} card={card} liveBase="/admin/live/t-1" consoleQuery="" onOpenInfo={() => {}} />}
      />,
    );

    const cell = screen.getByRole('cell', { name: '구장 1 시간표 (클릭하여 경기 배정)' });
    vi.spyOn(cell, 'getBoundingClientRect').mockReturnValue({
      top: 0,
      left: 0,
      right: 240,
      bottom: 1232,
      width: 240,
      height: 1232,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    // 112px/hr -> 75 min past 08:00 = 09:15 (y=140px), 80 min past 08:00 = 09:20 (y=150px), 105 min = 09:45 (y=196px)
    cell.dispatchEvent(new MouseEvent('click', { bubbles: true, clientY: 140 }));
    expect(onSlotClick).toHaveBeenLastCalledWith({ fieldKey: 'f1', fieldName: '구장 1', timeLabel: '09:15' });

    cell.dispatchEvent(new MouseEvent('click', { bubbles: true, clientY: 150 }));
    expect(onSlotClick).toHaveBeenLastCalledWith({ fieldKey: 'f1', fieldName: '구장 1', timeLabel: '09:20' });

    const dropEvent = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(dropEvent, 'clientY', { value: 196 });
    Object.defineProperty(dropEvent, 'dataTransfer', { value: { getData: () => '9' } });
    cell.dispatchEvent(dropEvent);
    expect(onRescheduleCard).toHaveBeenCalledWith('9', { fieldKey: 'f1', timeLabel: '09:45' });
  });

  it('오늘 날짜에서는 지금 시각 버튼이 보이고 누르면 현재 시각 부근으로 스크롤한다', async () => {
    const user = userEvent.setup();
    const { container } = renderTimeline(cardsFor(items), { now: '15:00' });

    const scroller = container.querySelector('.overflow-y-auto') as HTMLDivElement;
    expect(scroller.scrollTop).toBeGreaterThan(0);

    scroller.scrollTop = 0;
    const btn = screen.getByRole('button', { name: '지금 시각' });
    await user.click(btn);
    // 15:00 - 30m = 14:30 -> 6.5h past 08:00 -> Math.round(6.5 * 112) = 728px
    expect(scroller.scrollTop).toBe(728);
  });

  it('같은 날짜에서 백그라운드 폴링으로 경기가 추가되어 startHour가 바뀌어도 운영자 스크롤 위치를 되돌리지 않는다', () => {
    const baseCards = cardsFor(items);
    const columns = buildFieldColumns(baseCards, '2026-12-20', fields, []);
    const dayCards = baseCards.filter((c) => c.dayKey === '2026-12-20');

    const { container, rerender } = render(
      <OperationsTimeline
        columns={columns}
        cards={dayCards}
        nowTimeLabel="15:00"
        dayKey="2026-12-20"
        renderCard={(card) => <BoardCardView key={card.fixtureId} card={card} liveBase="/admin/live/t-1" consoleQuery="" onOpenInfo={() => {}} />}
      />,
    );

    const scroller = container.querySelector('.overflow-y-auto') as HTMLDivElement;
    expect(scroller.scrollTop).toBeGreaterThan(0);

    // Operator manually scrolls to a specific position.
    scroller.scrollTop = 123;

    // Poll adds an earlier 06:00 match (shifts startHour from 8 to 6) on the same day.
    const earlierCards = cardsFor([...items, fx('99', 'f1', '2026-12-19T21:00:00Z')]).filter((c) => c.dayKey === '2026-12-20');
    rerender(
      <OperationsTimeline
        columns={columns}
        cards={earlierCards}
        nowTimeLabel="15:00"
        dayKey="2026-12-20"
        renderCard={(card) => <BoardCardView key={card.fixtureId} card={card} liveBase="/admin/live/t-1" consoleQuery="" onOpenInfo={() => {}} />}
      />,
    );
    expect(scroller.scrollTop).toBe(123);

    // Switching dayKey resets auto-scroll for the new day.
    rerender(
      <OperationsTimeline
        columns={columns}
        cards={earlierCards}
        nowTimeLabel="15:00"
        dayKey="2026-12-21"
        renderCard={(card) => <BoardCardView key={card.fixtureId} card={card} liveBase="/admin/live/t-1" consoleQuery="" onOpenInfo={() => {}} />}
      />,
    );
    expect(scroller.scrollTop).not.toBe(123);
  });

  it('같은 시간에 이미 경기가 있어도 우측 + 버튼으로 동시간 추가 배정을 열 수 있다', () => {
    const onSlotClick = vi.fn();
    const cards = cardsFor(items);
    const columns = buildFieldColumns(cards, '2026-12-20', fields, []);
    const dayCards = cards.filter((c) => c.dayKey === '2026-12-20');

    render(
      <OperationsTimeline
        columns={columns}
        cards={dayCards}
        nowTimeLabel="10:15"
        canQuickEdit
        onSlotClick={onSlotClick}
        renderCard={(card) => <BoardCardView key={card.fixtureId} card={card} liveBase="/admin/live/t-1" consoleQuery="" onOpenInfo={() => {}} />}
      />,
    );

    const addBtn = screen.getByRole('button', { name: '구장 1 09:00 같은 시간에 경기 추가' });
    fireEvent.click(addBtn);
    expect(onSlotClick).toHaveBeenCalledWith({ fieldKey: 'f1', fieldName: '구장 1', timeLabel: '09:00' });
  });

  it('기존 경기 카드 위에 드롭하면 해당 경기의 시작 시각(동시 배치)으로 자석 스냅된다', () => {
    const onRescheduleCard = vi.fn();
    const cards = cardsFor(items);
    const columns = buildFieldColumns(cards, '2026-12-20', fields, []);
    const dayCards = cards.filter((c) => c.dayKey === '2026-12-20');

    render(
      <OperationsTimeline
        columns={columns}
        cards={dayCards}
        nowTimeLabel="10:15"
        canQuickEdit
        onRescheduleCard={onRescheduleCard}
        renderCard={(card) => <BoardCardView key={card.fixtureId} card={card} liveBase="/admin/live/t-1" consoleQuery="" onOpenInfo={() => {}} />}
      />,
    );

    const cell = screen.getByRole('cell', { name: '구장 1 시간표 (클릭하여 경기 배정)' });
    vi.spyOn(cell, 'getBoundingClientRect').mockReturnValue({
      top: 0,
      left: 0,
      right: 240,
      bottom: 1232,
      width: 240,
      height: 1232,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    const existingCard = cell.querySelector('[data-calendar-event="true"][data-event-time="09:00"]') as HTMLElement;
    expect(existingCard).not.toBeNull();

    fireEvent.dragOver(existingCard, {
      clientY: 999,
      dataTransfer: { dropEffect: 'move', types: ['application/x-fixture-id'] },
    });
    expect(screen.getByText(/09:00 · 구장 1 \(동시 배치\)/)).toBeInTheDocument();

    fireEvent.drop(existingCard, {
      clientY: 999,
      dataTransfer: { getData: () => '9' },
    });
    expect(onRescheduleCard).toHaveBeenCalledWith('9', { fieldKey: 'f1', timeLabel: '09:00' });
  });
});
