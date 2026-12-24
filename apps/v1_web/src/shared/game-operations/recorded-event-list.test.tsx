import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { RecordedEventList } from './recorded-event-list';
import type { GameEventRecord, GameLineup, GameSide } from '@/types/game-operations';
import { GOAL_BACKFILL_EVENT_SOURCE } from '@/lib/backfilled-goal-event';

/**
 * 이 목록이 존재하는 이유는 "기록한 이벤트" 자리에 **서버에 확정된 이벤트 로그**를 보여주기
 * 위해서다. 예전에는 그 자리에 로컬 전송 큐를 그려서, 골이 4개 기록된 경기도 새로고침하면
 * "기록된 이벤트가 아직 없어요" 로 보였다 — 화면이 실제 기록을 부정하는 상태였다.
 * 아래 테스트는 그 계약(서버 이벤트를 시각·득점자·팀과 함께 렌더)이 되돌려지면 깨진다.
 */

const HOME_SIDE_ID = 'side-home';
const AWAY_SIDE_ID = 'side-away';

function side(id: string, name: string): GameSide {
  return {
    id,
    gameId: 'game-1',
    sideKey: id === HOME_SIDE_ID ? 'HOME' : 'AWAY',
    teamId: null,
    displayNameSnapshot: name,
    createdAt: '2026-08-04T00:00:00.000Z',
    updatedAt: '2026-08-04T00:00:00.000Z',
  };
}

function lineup(sideId: string, participants: Array<{ id: string; name: string; jersey: number | null }>): GameLineup {
  return {
    id: `lineup-${sideId}`,
    gameId: 'game-1',
    sideId,
    revision: 1,
    state: 'SUBMITTED',
    version: 1,
    submittedAt: '2026-08-04T00:00:00.000Z',
    supersedesId: null,
    formation: null,
    createdAt: '2026-08-04T00:00:00.000Z',
    updatedAt: '2026-08-04T00:00:00.000Z',
    participants: participants.map((p) => ({
      id: p.id,
      gameId: 'game-1',
      sideId,
      lineupId: `lineup-${sideId}`,
      userId: null,
      displayNameSnapshot: p.name,
      jerseyNumber: p.jersey,
      position: null,
      positionX: null,
      positionY: null,
      started: true,
      arrivedAt: null,
      createdAt: '2026-08-04T00:00:00.000Z',
      updatedAt: '2026-08-04T00:00:00.000Z',
    })),
    invalidatedAt: null,
  };
}

function goal(sequence: number, sideId: string, participantId: string | null, clockMs: number): GameEventRecord {
  return {
    id: `event-${sequence}`,
    gameId: 'game-1',
    sequence,
    clientEventId: `client-${sequence}`,
    payloadHash: 'hash',
    type: 'GOAL',
    sideId,
    participantId,
    assistParticipantId: null,
    period: 2,
    clockMs,
    occurredAt: '2026-08-04T00:00:00.000Z',
    receivedAt: '2026-08-04T00:00:00.000Z',
    actorUserId: 'actor-1',
    reversesEventId: null,
    payload: {},
  };
}

const SIDES = [side(HOME_SIDE_ID, '강남 풋살 클럽'), side(AWAY_SIDE_ID, '성수 풋살 클럽')];
const LINEUPS = [
  lineup(HOME_SIDE_ID, [{ id: 'p-jung', name: '정우진', jersey: 10 }]),
  lineup(AWAY_SIDE_ID, [{ id: 'p-cho', name: '조현우', jersey: 9 }]),
];

describe('RecordedEventList — 정렬 (Task 180 G6 F76)', () => {
  const EVENTS = [
    goal(1, HOME_SIDE_ID, 'p-jung', 6 * 60000),
    goal(2, AWAY_SIDE_ID, 'p-cho', 11 * 60000),
    goal(3, HOME_SIDE_ID, 'p-jung', 15 * 60000),
  ];

  function renderedClocks(order?: 'chronological' | 'newest-first') {
    render(<RecordedEventList events={EVENTS} sides={SIDES} lineups={LINEUPS} order={order} />);
    return within(screen.getByRole('list', { name: '기록 목록' }))
      .getAllByRole('listitem')
      .map((row) => /후반 (\d+)/.exec(row.textContent ?? '')?.[1]);
  }

  it('기본은 시간순 — 결과 검토·공개 화면이 이 순서를 쓴다', () => {
    expect(renderedClocks()).toEqual(['6', '11', '15']);
  });

  it('newest-first 는 받은 순서를 뒤집어 방금 한 일을 맨 위에 둔다', () => {
    expect(renderedClocks('newest-first')).toEqual(['15', '11', '6']);
  });

  it('maxRows=4 이면 최신 4줄만, 생략하면 전부', () => {
    const six = [1, 2, 3, 4, 5, 6].map((sequence) => goal(sequence, HOME_SIDE_ID, 'p-jung', sequence * 60000));
    const clocks = () =>
      within(screen.getByRole('list', { name: '기록 목록' }))
        .getAllByRole('listitem')
        .map((row) => /후반 (\d+)/.exec(row.textContent ?? '')?.[1]);

    const { unmount } = render(<RecordedEventList events={six} sides={SIDES} lineups={LINEUPS} order="newest-first" maxRows={4} />);
    expect(clocks()).toEqual(['6', '5', '4', '3']);
    unmount();

    render(<RecordedEventList events={six} sides={SIDES} lineups={LINEUPS} order="newest-first" />);
    expect(clocks()).toEqual(['6', '5', '4', '3', '2', '1']);
  });

  it('뒤집는 것이 입력 배열을 바꾸지 않는다 (콘솔의 스코어 파생 등 다른 소비처가 같은 배열을 쓴다)', () => {
    const events = [...EVENTS];
    render(<RecordedEventList events={events} sides={SIDES} lineups={LINEUPS} order="newest-first" />);

    expect(events.map((event) => event.id)).toEqual(['event-1', 'event-2', 'event-3']);
  });
});

describe('RecordedEventList', () => {
  it('경기 시작 취소 뒤에는 이전 기록을 비우고 재시작 후의 이벤트만 표시한다', () => {
    const first = goal(1, HOME_SIDE_ID, 'p-jung', 100);
    const reset: GameEventRecord = { ...first, id: 'reset', sequence: 2, type: 'CORRECTION',
      reversesEventId: first.id, payload: { reason: '경기 시작 취소', commandId: 'cmd' } };
    const view = render(<RecordedEventList events={[first, reset]} sides={SIDES} lineups={LINEUPS} />);
    expect(screen.getByText('아직 기록이 없어요.')).toBeInTheDocument();
    view.rerender(<RecordedEventList events={[first, reset, goal(3, HOME_SIDE_ID, 'p-jung', 300)]} sides={SIDES} lineups={LINEUPS} />);
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
  });
  it('renders each server-confirmed event with its clock, scorer and side', () => {
    render(
      <RecordedEventList
        events={[goal(1, HOME_SIDE_ID, 'p-jung', 6 * 60000), goal(2, AWAY_SIDE_ID, 'p-cho', 11 * 60000)]}
        sides={SIDES}
        lineups={LINEUPS}
      />,
    );

    const rows = within(screen.getByRole('list', { name: '기록 목록' })).getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    // UX 감사 item 4 — "N피리어드/전반/후반/P" 세 가지 표기가 섞여 있던 걸
    // "전반/후반"으로 통일했다(`period-label.ts`). 이 헬퍼는 period: 2로
    // 고정돼 있으므로 "후반"으로 보여야 한다.
    expect(rows[0]).toHaveTextContent('후반 6');
    expect(rows[0]).toHaveTextContent('골 · 10 정우진');
    expect(rows[0]).toHaveTextContent('강남 풋살 클럽');
    expect(rows[1]).toHaveTextContent('골 · 9 조현우');
    expect(rows[1]).toHaveTextContent('성수 풋살 클럽');
  });

  // 라인업 스냅샷에 없는 참가자를 이름으로 지어내면 운영자가 잘못된 득점자를 보게 된다.
  /** 팀 이름 앞 점은 팀 귀속을 보조하는 시각 신호다. 색만으로 의미를 전달하지
   *  않도록 팀명도 같은 행에 함께 둔다. */
  function teamSignals(row: Element) {
    return row.querySelector('span.h-2.w-2');
  }

  it('홈/원정을 팀명 앞 점과 팀명으로 구분한다', () => {
    const { container } = render(
      <RecordedEventList
        events={[goal(1, HOME_SIDE_ID, 'p-jung', 6 * 60000), goal(2, AWAY_SIDE_ID, 'p-cho', 11 * 60000)]}
        sides={SIDES}
        lineups={LINEUPS}
      />,
    );
    const rows = container.querySelectorAll('li');
    const home = teamSignals(rows[0]);
    const away = teamSignals(rows[1]);
    expect(home?.className).toContain('bg-[var(--blue500)]');
    expect(away?.className).toContain('bg-[var(--orange500)]');
  });

  /* 팀 색은 "이 이벤트가 어느 팀 것인가"를 말하는 신호다. sides 가 아직 로드되지
     않은 첫 렌더에서 홈을 알 수 없는데도 한쪽 색을 칠하면 없는 정보를 지어내는
     셈이고, 그때는 옆의 팀 이름조차 비어 있어 잘못된 색만 남는다. */
  it('sides 를 아직 모르면 팀 색을 지어내지 않는다 — 팀 점은 아예 없다', () => {
    const { container } = render(
      <RecordedEventList events={[goal(1, HOME_SIDE_ID, 'p-jung', 6 * 60000)]} sides={[]} lineups={[]} />,
    );
    const row = container.querySelector('li');
    expect(row).not.toBeNull();
    expect(teamSignals(row as Element)).toBeNull();
  });

  it('되돌린 원본은 보존하면서 취소 라벨을 보여주고 재수정하지 않는다', async () => {
    const onReverseEvent = vi.fn();
    const original = { ...goal(1, HOME_SIDE_ID, 'p-jung', 6 * 60000), type: 'FOUL' as const };
    const correction = {
      ...goal(2, HOME_SIDE_ID, null, 6 * 60000),
      type: 'CORRECTION' as const,
      reversesEventId: original.id,
      payload: { reason: '오조작' },
    };
    const unrelatedUndefinedReference = {
      ...goal(3, AWAY_SIDE_ID, 'p-cho', 7 * 60000),
      reversesEventId: null,
    };

    render(
      <RecordedEventList
        events={[original, correction, unrelatedUndefinedReference]}
        sides={SIDES}
        lineups={LINEUPS}
        onReverseEvent={onReverseEvent}
      />,
    );

    const rows = within(screen.getByRole('list', { name: '기록 목록' })).getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent('파울');
    expect(rows[0]).toHaveTextContent('취소된 기록');
    expect(rows[1]).toHaveTextContent('기록 취소');
    expect(rows[1]).not.toHaveTextContent('취소된 기록');
    expect(rows[2]).toHaveTextContent('골');
    expect(rows[2]).not.toHaveTextContent('취소된 기록');
    expect(within(rows[0]).queryByRole('button', { name: /^고치기 · 기록 취소/ })).toBeNull();
    expect(within(rows[0]).queryByRole('button', { name: /어시스트/ })).toBeNull();
    await userEvent.click(within(rows[2]).getByRole('button', { name: /^고치기 · 기록 취소/ }));
    expect(onReverseEvent).toHaveBeenCalledWith(unrelatedUndefinedReference);
  });

  // MD-QA #187: 시각 정정 행(TIME_CORRECTION)은 목록의 별도 줄이 아니라 원본 줄의 "정정됨" 이력이다.
  describe('시각 정정 (MD-QA #187)', () => {
    const original = { ...goal(1, HOME_SIDE_ID, 'p-jung', 11 * 60000), id: 'goal-orig' };
    const timeCorrection: GameEventRecord = {
      ...goal(2, HOME_SIDE_ID, null, 9 * 60000),
      id: 'tc-1',
      sideId: null,
      type: 'TIME_CORRECTION',
      correctsEventId: 'goal-orig',
      receivedAt: '2026-11-10T03:41:00.000Z',
      payload: { previousClockMs: 11 * 60000, clockMs: 9 * 60000, reason: '기록 대조', lane: 'OPERATOR' },
    };

    it('시각을 고친 행은 줄로 그리지 않고, 원본 줄이 고친 시각과 "고친 기록"을 보여준다', () => {
      // 증분 수신 직후처럼 원본의 clockMs 가 아직 옛 값(11분)이어도 정정 행의 시각이 이긴다.
      render(<RecordedEventList events={[original, timeCorrection]} sides={SIDES} lineups={LINEUPS} onReverseEvent={vi.fn()} />);

      const rows = within(screen.getByRole('list', { name: '기록 목록' })).getAllByRole('listitem');
      expect(rows).toHaveLength(1);
      expect(rows[0]).toHaveTextContent('후반 9:00');
      expect(rows[0]).not.toHaveTextContent('후반 11:00');
      expect(rows[0]).not.toHaveTextContent('TIME_CORRECTION');
      expect(within(rows[0]).getByRole('button', { name: /고친 기록/ })).toHaveAttribute('aria-expanded', 'false');
    });

    it('"고친 기록"을 열면 처음 기록·고친 주체·시각이 보이고, 44px 높이의 버튼이다', async () => {
      render(<RecordedEventList events={[original, timeCorrection]} sides={SIDES} lineups={LINEUPS} />);

      const toggle = screen.getByRole('button', { name: /고친 기록/ });
      expect(toggle.className).toContain('min-h-[44px]');
      await userEvent.click(toggle);

      expect(toggle).toHaveAttribute('aria-expanded', 'true');
      const panel = document.getElementById(toggle.getAttribute('aria-controls') ?? '');
      expect(panel).not.toBeNull();
      expect(panel).toHaveTextContent('11:00 → 9:00');
      expect(panel).toHaveTextContent('운영진');
      expect(panel).toHaveTextContent('오후 12:41');
      expect(panel).toHaveTextContent('처음 기록: 후반 11:00');

      await userEvent.click(toggle);
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
    });

    it('플랫폼 관리자 정정은 사유까지 보여준다', async () => {
      const adminCorrection: GameEventRecord = {
        ...timeCorrection,
        payload: { previousClockMs: 11 * 60000, clockMs: 9 * 60000, reason: '심판 기록지 대조', lane: 'PLATFORM_ADMIN' },
      };
      render(<RecordedEventList events={[original, adminCorrection]} sides={SIDES} lineups={LINEUPS} />);

      await userEvent.click(screen.getByRole('button', { name: /고친 기록/ }));
      expect(screen.getByText(/플랫폼 관리자/)).toHaveTextContent('사유: 심판 기록지 대조');
    });

    it('onEditEvent 가 있으면 시각을 고칠 수 있는 줄에 "고치기"가 뜨고 원본 이벤트를 넘긴다', async () => {
      const onEditEvent = vi.fn();
      const onReverseEvent = vi.fn();
      render(
        <RecordedEventList
          events={[original, timeCorrection]}
          sides={SIDES}
          lineups={LINEUPS}
          onEditEvent={onEditEvent}
          onReverseEvent={onReverseEvent}
        />,
      );

      expect(screen.queryByRole('button', { name: /^고치기 · 기록 취소/ })).toBeNull();
      const edit = screen.getByRole('button', { name: '기록 고치기 (골)' });
      expect(edit.className).toContain('min-h-[44px]');
      await userEvent.click(edit);
      expect(onEditEvent).toHaveBeenCalledWith(original);
      expect(onReverseEvent).not.toHaveBeenCalled();
    });

    it('취소된 기록·확정된 결과에는 시각 고치기를 내지 않고, 레거시 백필 골은 취소로만 이어진다', () => {
      const reversal: GameEventRecord = {
        ...goal(5, HOME_SIDE_ID, 'p-jung', 1),
        id: 'rev-1',
        type: 'CORRECTION',
        reversesEventId: original.id,
      };
      const backfilled = { ...goal(3, HOME_SIDE_ID, null, 0), payload: { source: GOAL_BACKFILL_EVENT_SOURCE } };
      const { rerender } = render(
        <RecordedEventList events={[original, reversal, backfilled]} sides={SIDES} lineups={LINEUPS} onEditEvent={vi.fn()} onReverseEvent={vi.fn()} />,
      );
      expect(screen.queryAllByRole('button', { name: '기록 고치기 (골)' })).toHaveLength(0);
      // 백필 골은 시각을 고칠 수 없어 기록 취소로 이어지는 고치기만 남는다.
      expect(screen.getAllByRole('button', { name: /^고치기 · 기록 취소/ })).toHaveLength(1);

      rerender(
        <RecordedEventList events={[original]} sides={SIDES} lineups={LINEUPS} onEditEvent={vi.fn()} resultOfficialized />,
      );
      expect(screen.queryByRole('button', { name: '기록 고치기 (골)' })).toBeNull();
    });

    it('onEditEvent 가 없으면 "고치기"는 기록 취소 콜백으로 이어지고, 스크린리더에도 취소로 이어진다고 알린다', () => {
      render(<RecordedEventList events={[original]} sides={SIDES} lineups={LINEUPS} onReverseEvent={vi.fn()} />);
      const cancel = screen.getByRole('button', { name: '고치기 · 기록 취소 (골)' });
      expect(cancel).toHaveTextContent('고치기');
    });
  });

  // 알 수 없는 participantId는 지어내지 않고, 명시적으로 참가자가 없는 골만 「선수 모름」으로 표시한다.
  it('does not invent an unknown scorer and labels a participant-less goal as 선수 모름', () => {
    render(
      <RecordedEventList
        events={[goal(1, HOME_SIDE_ID, 'p-unknown', 3 * 60000), goal(2, AWAY_SIDE_ID, null, 5 * 60000)]}
        sides={SIDES}
        lineups={LINEUPS}
      />,
    );

    const rows = within(screen.getByRole('list', { name: '기록 목록' })).getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent('강남 풋살 클럽');
    expect(rows[0]).not.toHaveTextContent('정우진');
    expect(rows[0]).not.toHaveTextContent('·');
    expect(rows[1]).toHaveTextContent('성수 풋살 클럽');
    expect(rows[1]).toHaveTextContent('골 · 선수 모름');
    expect(rows[1]).not.toHaveTextContent('조현우');
  });

  it('선수 없는 자책골도 선수 모름으로 표시한다', () => {
    const ownGoal = { ...goal(1, HOME_SIDE_ID, null, 60000), type: 'OWN_GOAL' as const, payload: { anonymous: true } };
    render(<RecordedEventList events={[ownGoal]} sides={SIDES} lineups={LINEUPS} />);
    expect(screen.getByRole('list', { name: '기록 목록' })).toHaveTextContent('자책골 · 선수 모름');
  });

  it('shows an empty state instead of an empty list when nothing is recorded yet', () => {
    render(<RecordedEventList events={[]} sides={SIDES} lineups={LINEUPS} />);

    expect(screen.queryByRole('list', { name: '기록 목록' })).toBeNull();
    expect(screen.getByText('아직 기록이 없어요.')).toBeInTheDocument();
  });

  /**
   * 레거시 대회 결과에서 복원된 골(`goal-event-backfill.ts`)은 전/후반이 원본에 없었고
   * 분도 없을 수 있는데, `period`·`clockMs` 가 non-null 컬럼이라 `1`·`0` 으로 저장된다.
   * 공개 화면은 서버가 그 값을 null 로 내려 억제하는데, 이 콘솔만 원시 행을 받아
   * "전반 0:00" 이라고 단정하고 있었다 — 결과 정정을 판단하는 화면이라 더 위험하다.
   */
  it('복원된 골(분 미상)은 "전반 0:00" 이 아니라 시각 미상으로 표시한다', () => {
    const backfilled = {
      ...goal(1, HOME_SIDE_ID, 'p-jung', 0),
      payload: { source: GOAL_BACKFILL_EVENT_SOURCE, legacyPlayerName: '정우진', minuteKnown: false },
    };
    render(<RecordedEventList events={[backfilled]} sides={SIDES} lineups={LINEUPS} />);

    const row = within(screen.getByRole('list', { name: '기록 목록' })).getAllByRole('listitem')[0];
    expect(row).toHaveTextContent('시각 미상');
    expect(row).not.toHaveTextContent('후반');
    expect(row).not.toHaveTextContent('0:00');
  });

  it('복원된 골이라도 레거시에 분이 남아 있으면 그 시각은 보여주되 전/후반은 단정하지 않는다', () => {
    const backfilled = {
      ...goal(1, HOME_SIDE_ID, 'p-jung', 71 * 60000),
      payload: { source: GOAL_BACKFILL_EVENT_SOURCE, legacyPlayerName: '정우진' },
    };
    render(<RecordedEventList events={[backfilled]} sides={SIDES} lineups={LINEUPS} />);

    const row = within(screen.getByRole('list', { name: '기록 목록' })).getAllByRole('listitem')[0];
    expect(row).toHaveTextContent('71:00');
    expect(row).not.toHaveTextContent('후반');
  });

  it('백필 표식이 없는 라이브 이벤트는 payload 에 minuteKnown 이 있어도 시각을 그대로 보여준다', () => {
    // payload 는 기록 클라이언트가 자유롭게 채우는 객체다 — `source` 를 확인하지 않으면
    // 라이브 71분 골의 시각이 이 화면에서 사라진다.
    const live = {
      ...goal(1, HOME_SIDE_ID, 'p-jung', 71 * 60000),
      payload: { note: '현장 메모', minuteKnown: false },
    };
    render(<RecordedEventList events={[live]} sides={SIDES} lineups={LINEUPS} />);

    expect(within(screen.getByRole('list', { name: '기록 목록' })).getAllByRole('listitem')[0])
      .toHaveTextContent('후반 71:00');
  });

  it('CARD 이벤트는 payload.card 색으로 옐로/레드를 구분해 렌더한다 — 죽은 스위치 분기 회귀 방지', () => {
    const yellowCard = {
      ...goal(1, HOME_SIDE_ID, 'p-jung', 60000),
      type: 'CARD' as const,
      payload: { card: 'YELLOW' },
    };
    render(<RecordedEventList events={[yellowCard]} sides={SIDES} lineups={LINEUPS} />);
    expect(screen.getByRole('list', { name: '기록 목록' })).toHaveTextContent('옐로카드');
  });

  it('assistParticipantId가 없는 GOAL 이벤트에는 "+ 어시스트" 버튼이 뜬다', () => {
    const onAttachAssist = vi.fn();
    const bareGoal = { ...goal(1, HOME_SIDE_ID, 'p-jung', 60000), assistParticipantId: null };
    render(<RecordedEventList events={[bareGoal]} sides={SIDES} lineups={LINEUPS} onAttachAssist={onAttachAssist} />);
    expect(screen.getByRole('button', { name: /어시스트/ })).toBeInTheDocument();
  });

  it('OFFICIAL 결과에서는 어시스트 수정 액션을 숨긴다', () => {
    const onAttachAssist = vi.fn();
    render(
      <RecordedEventList
        events={[{ ...goal(1, HOME_SIDE_ID, 'p-jung', 60000), assistParticipantId: null }]}
        sides={SIDES}
        lineups={LINEUPS}
        onAttachAssist={onAttachAssist}
        resultOfficialized
      />,
    );

    expect(screen.queryByRole('button', { name: /어시스트/ })).toBeNull();
  });

  it('이미 assistParticipantId가 있는 GOAL 이벤트에는 "+ 어시스트" 버튼이 없다', () => {
    const onAttachAssist = vi.fn();
    const assistedGoal = { ...goal(1, HOME_SIDE_ID, 'p-jung', 60000), assistParticipantId: 'p-cho' };
    render(<RecordedEventList events={[assistedGoal]} sides={SIDES} lineups={LINEUPS} onAttachAssist={onAttachAssist} />);
    expect(screen.queryByRole('button', { name: /어시스트/ })).toBeNull();
  });

  it('SUBSTITUTION 이벤트는 나가는 선수 → 들어오는 선수를 함께 보여준다', () => {
    const substitution = {
      ...goal(1, HOME_SIDE_ID, 'p-jung', 300000),
      type: 'SUBSTITUTION' as const,
      payload: { outParticipantId: 'p-cho' },
    };
    render(
      <RecordedEventList
        events={[substitution]}
        sides={SIDES}
        lineups={[
          ...LINEUPS,
          // p-cho도 홈팀 벤치였다고 가정 — 이름 조회만 검증하면 되므로 sideId는 표시에 영향 없다.
        ]}
      />,
    );
    const row = screen.getByRole('list', { name: '기록 목록' });
    expect(row).toHaveTextContent('교체');
    expect(row).toHaveTextContent('9 조현우 → 10 정우진');
  });

  it('되돌리지 않은 SUBSTITUTION 이벤트에는 "되돌리기" 버튼이 뜨고, 누르면 콜백을 부른다', async () => {
    const onReverseSubstitution = vi.fn();
    const substitution = {
      ...goal(1, HOME_SIDE_ID, 'p-jung', 300000),
      type: 'SUBSTITUTION' as const,
      payload: { outParticipantId: 'p-cho' },
    };
    render(
      <RecordedEventList
        events={[substitution]}
        sides={SIDES}
        lineups={LINEUPS}
        onReverseSubstitution={onReverseSubstitution}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: /되돌리기/ }));
    expect(onReverseSubstitution).toHaveBeenCalledWith(substitution);
  });

  it('이미 되돌려진 SUBSTITUTION 이벤트에는 "되돌리기" 버튼이 없다', () => {
    const onReverseSubstitution = vi.fn();
    const substitution = {
      ...goal(1, HOME_SIDE_ID, 'p-jung', 300000),
      type: 'SUBSTITUTION' as const,
      payload: { outParticipantId: 'p-cho' },
    };
    const correction = {
      ...goal(2, HOME_SIDE_ID, null, 300000),
      type: 'CORRECTION' as const,
      reversesEventId: 'event-1',
      payload: { reason: '오조작' },
    };
    render(
      <RecordedEventList
        events={[substitution, correction]}
        sides={SIDES}
        lineups={LINEUPS}
        onReverseSubstitution={onReverseSubstitution}
      />,
    );
    expect(screen.queryByRole('button', { name: /되돌리기/ })).toBeNull();
  });

  it('골·카드 이벤트는 고치기 버튼으로 공용 되돌리기 콜백을 호출한다', async () => {
    const onReverseEvent = vi.fn();
    const recordedGoal = goal(1, HOME_SIDE_ID, 'p-jung', 124_000);
    render(
      <RecordedEventList
        events={[recordedGoal]}
        sides={SIDES}
        lineups={LINEUPS}
        onReverseEvent={onReverseEvent}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: /^고치기 · 기록 취소/ }));
    expect(onReverseEvent).toHaveBeenCalledWith(recordedGoal);
  });
});

/**
 * 현장 가독성 회귀 가드.
 *
 * 이 콘솔은 경기장에서 휴대폰으로 쓰는 화면이다. 2026-08-11 알파 실측(390px)에서
 * 이 화면의 11px 텍스트가 28개였고, 그 안에 팀명·이벤트 시각·상태 뱃지 같은 **핵심
 * 식별 정보가 전부** 들어 있었다(`text-2xs` = 11px 유틸리티). 햇빛 아래 한 손으로
 * 조작하는 맥락에서 읽히지 않는 크기다.
 *
 * `--text-2xs` 자체는 앱 전역에서 쓰이므로 값을 바꾸지 않고, **이 화면에서만** 하한을
 * 12px 로 올렸다. 타입 종류는 12/14/15/24 = 4종으로 유지돼 루브릭 R-T1 을 지킨다.
 * 소스 텍스트로 고정하는 이유는 렌더 결과의 computed font-size 가 jsdom 에서
 * Tailwind 유틸리티를 해석하지 못해 단언할 수 없기 때문이다.
 */
describe('현장 운영 콘솔 가독성 하한', () => {
  it('이 화면의 소스에는 11px(text-2xs) 이 남아 있지 않다', async () => {
    const { existsSync, readdirSync, readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    // jsdom 환경이라 import.meta.url 이 file: 스킴이 아니고 __dirname 도 없다.
    // vitest 는 패키지 루트(apps/v1_web)에서 돌므로 거기서 상대 경로로 잡는다.
    // 화면 디렉터리만 훑으면 부족하다 — Core와 운영 컴포넌트가 공유 경계로 이동했으므로
    // 실제 운영 화면, Core, 이벤트 목록, 팀 파울 표시 소스를 존재 여부까지 확인해 검사한다.
    const sources = [
      {
        dir: 'src/app/tournament-ops/tournaments/[id]/fixtures/[fixtureId]/operate',
        required: ['page.tsx'],
      },
      {
        dir: 'src/shared/game-operations',
        required: ['operate-console-core.tsx', 'recorded-event-list.tsx', 'console-score-card.tsx'],
      },
    ].map(({ dir, required }) => ({
      path: join(process.cwd(), dir),
      required,
    }));
    const offenders: string[] = [];
    for (const { path: dir, required } of sources) {
      // 경로가 틀리면 offenders 가 빈 배열이 되어 조용히 통과한다 — 그건 가드가 아니다.
      expect(existsSync(dir)).toBe(true);
      for (const source of required) {
        expect(existsSync(join(dir, source))).toBe(true);
      }
      for (const name of readdirSync(dir)) {
        if (!name.endsWith('.tsx') || name.endsWith('.test.tsx')) continue;
        if (readFileSync(join(dir, name), 'utf8').includes('text-2xs')) offenders.push(name);
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe('RecordedEventList — 운영진 실명', () => {
  it.each([
    ['운영진(실명 있음)', { realName: '김실명', phone: null }, '골 · 10 김실명 (정우진)'],
    ['권한 없음(identity 키 없음)', undefined, '골 · 10 정우진'],
  ])('%s', (_, identity, text) => {
    const [home, away] = LINEUPS;
    const lineups = [
      { ...home, participants: home.participants.map((p) => (identity === undefined ? p : { ...p, identity })) },
      away,
    ];
    render(<RecordedEventList events={[goal(1, HOME_SIDE_ID, 'p-jung', 60000)]} sides={SIDES} lineups={lineups} />);

    const row = within(screen.getByRole('list', { name: '기록 목록' })).getByRole('listitem');
    expect(row).toHaveTextContent(text);
    // 이름이 길어져도 두 줄에서 자르지 않는다.
    expect(screen.getByText(text, { exact: true }).closest('p')).not.toHaveClass('line-clamp-2');
  });
});

// 경고 누적 퇴장 — 같은 선수의 두 번째 옐로와 같은 시각의 레드는 한 줄(겹친 점)로 합쳐 보인다.
// 저장은 이벤트 둘 그대로이고, 합친 줄에는 옐로·레드 각각의 수정 버튼이 따로 있다.
describe('RecordedEventList — 경고 누적 퇴장', () => {
  const card = (sequence: number, color: 'YELLOW' | 'RED', period: number, clockMs: number, participantId: string | null = 'p-jung'): GameEventRecord => ({
    ...goal(sequence, HOME_SIDE_ID, participantId, clockMs),
    type: 'CARD' as const,
    period,
    payload: { card: color },
  });
  const rowsOf = () => within(screen.getByRole('list', { name: '기록 목록' })).getAllByRole('listitem');

  it('두 번째 옐로와 레드를 한 줄로 합치고 첫 옐로는 그대로 둔다', () => {
    render(
      <RecordedEventList
        events={[card(1, 'YELLOW', 1, 11 * 60000), card(2, 'YELLOW', 2, 31 * 60000), card(3, 'RED', 2, 31 * 60000)]}
        sides={SIDES}
        lineups={LINEUPS}
      />,
    );

    const rows = rowsOf();
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('옐로카드 · 10 정우진');
    expect(rows[1]).toHaveTextContent('후반 31');
    expect(rows[1]).toHaveTextContent('경고 누적 퇴장 · 10 정우진');
    expect(rows[1]).toHaveTextContent('강남 풋살 클럽');
    expect(rows[1]).not.toHaveTextContent('레드카드');
  });

  it('합친 줄은 수정 버튼이 하나이고, 누르면 레드를 주 대상으로 두 번째 옐로를 함께 넘긴다', async () => {
    const onEditEvent = vi.fn();
    const first = card(1, 'YELLOW', 1, 11 * 60000);
    const second = card(2, 'YELLOW', 2, 31 * 60000);
    const red = card(3, 'RED', 2, 31 * 60000);
    render(<RecordedEventList events={[first, second, red]} sides={SIDES} lineups={LINEUPS} onEditEvent={onEditEvent} />);

    const merged = rowsOf()[1];
    expect(within(merged).getAllByRole('button')).toHaveLength(1);
    await userEvent.click(within(merged).getByRole('button', { name: '기록 고치기 (경고 누적 퇴장)' }));
    expect(onEditEvent).toHaveBeenCalledTimes(1);
    expect(onEditEvent).toHaveBeenCalledWith(red, [second]);
  });

  it('합치지 않은 카드 줄의 수정은 그 이벤트 하나만 넘긴다', async () => {
    const onEditEvent = vi.fn();
    const only = card(1, 'YELLOW', 1, 11 * 60000);
    render(<RecordedEventList events={[only]} sides={SIDES} lineups={LINEUPS} onEditEvent={onEditEvent} />);

    await userEvent.click(screen.getByRole('button', { name: '기록 고치기 (옐로카드)' }));
    expect(onEditEvent).toHaveBeenCalledWith(only);
  });

  it('결과가 확정됐으면 합친 줄에도 수정 버튼이 없다', () => {
    render(
      <RecordedEventList
        events={[card(1, 'YELLOW', 1, 11 * 60000), card(2, 'YELLOW', 2, 31 * 60000), card(3, 'RED', 2, 31 * 60000)]}
        sides={SIDES}
        lineups={LINEUPS}
        onEditEvent={vi.fn()}
        resultOfficialized
      />,
    );

    expect(within(rowsOf()[1]).queryAllByRole('button')).toHaveLength(0);
  });

  it('시각 고치기 없이 취소만 가능한 화면에서는 합친 줄에 옐로·레드 각각의 고치기 버튼을 둔다', async () => {
    const onReverseEvent = vi.fn();
    const second = card(2, 'YELLOW', 2, 31 * 60000);
    const red = card(3, 'RED', 2, 31 * 60000);
    render(
      <RecordedEventList
        events={[card(1, 'YELLOW', 1, 11 * 60000), second, red]}
        sides={SIDES}
        lineups={LINEUPS}
        onReverseEvent={onReverseEvent}
      />,
    );

    const merged = rowsOf()[1];
    await userEvent.click(within(merged).getByRole('button', { name: '옐로 고치기 · 기록 취소 (옐로카드)' }));
    expect(onReverseEvent).toHaveBeenLastCalledWith(second);
    await userEvent.click(within(merged).getByRole('button', { name: '레드 고치기 · 기록 취소 (레드카드)' }));
    expect(onReverseEvent).toHaveBeenLastCalledWith(red);
  });

  it('newest-first 에서도 합친 줄은 마지막 기록 자리에 한 줄로 남는다', () => {
    render(
      <RecordedEventList
        events={[card(1, 'YELLOW', 1, 11 * 60000), card(2, 'YELLOW', 2, 31 * 60000), card(3, 'RED', 2, 31 * 60000), goal(4, AWAY_SIDE_ID, 'p-cho', 40 * 60000)]}
        sides={SIDES}
        lineups={LINEUPS}
        order="newest-first"
      />,
    );

    const rows = rowsOf();
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent('골 · 9 조현우');
    expect(rows[1]).toHaveTextContent('경고 누적 퇴장');
    expect(rows[2]).toHaveTextContent('옐로카드');
  });

  it('옐로 한 장과 같은 시각의 레드나 시각이 다른 레드는 합치지 않는다', () => {
    render(
      <RecordedEventList
        events={[card(1, 'YELLOW', 2, 31 * 60000), card(2, 'RED', 2, 31 * 60000), card(3, 'YELLOW', 1, 5 * 60000, 'p-cho'), card(4, 'YELLOW', 2, 20 * 60000, 'p-cho'), card(5, 'RED', 2, 25 * 60000, 'p-cho')]}
        sides={SIDES}
        lineups={LINEUPS}
      />,
    );

    expect(screen.getByRole('list', { name: '기록 목록' })).not.toHaveTextContent('경고 누적 퇴장');
    expect(rowsOf()).toHaveLength(5);
  });

  it('레드를 되돌리면(취소) 합치지 않고 원본 기록과 정정 줄을 그대로 보여 준다', () => {
    const red = card(3, 'RED', 2, 31 * 60000);
    const correction = {
      ...goal(4, HOME_SIDE_ID, null, 31 * 60000),
      type: 'CORRECTION' as const,
      period: 2,
      reversesEventId: red.id,
      payload: { reason: '오조작' },
    };
    render(
      <RecordedEventList
        events={[card(1, 'YELLOW', 1, 11 * 60000), card(2, 'YELLOW', 2, 31 * 60000), red, correction]}
        sides={SIDES}
        lineups={LINEUPS}
      />,
    );

    const rows = rowsOf();
    expect(rows).toHaveLength(4);
    expect(screen.getByRole('list', { name: '기록 목록' })).not.toHaveTextContent('경고 누적 퇴장');
    expect(rows[2]).toHaveTextContent('레드카드');
    expect(rows[2]).toHaveTextContent('취소된 기록');
  });

  it('시각 정정으로 레드가 옐로와 다른 시각이 되면 두 줄로 돌아간다', () => {
    const second = card(2, 'YELLOW', 2, 31 * 60000);
    const red = card(3, 'RED', 2, 31 * 60000);
    const timeCorrection = {
      ...goal(4, HOME_SIDE_ID, null, 33 * 60000),
      type: 'TIME_CORRECTION' as const,
      period: 2,
      correctsEventId: red.id,
      payload: { previousClockMs: 31 * 60000, clockMs: 33 * 60000 },
    };
    render(
      <RecordedEventList
        events={[card(1, 'YELLOW', 1, 11 * 60000), second, red, timeCorrection]}
        sides={SIDES}
        lineups={LINEUPS}
      />,
    );

    expect(screen.getByRole('list', { name: '기록 목록' })).not.toHaveTextContent('경고 누적 퇴장');
    expect(rowsOf()).toHaveLength(3);
  });

  it('합친 경고 누적 퇴장 줄은 한 줄로 센다', () => {
    render(
      <RecordedEventList
        events={[
          goal(1, HOME_SIDE_ID, 'p-jung', 5 * 60000),
          card(2, 'YELLOW', 1, 11 * 60000),
          card(3, 'YELLOW', 2, 31 * 60000),
          card(4, 'RED', 2, 31 * 60000),
        ]}
        sides={SIDES}
        lineups={LINEUPS}
        order="newest-first"
        maxRows={2}
      />,
    );

    const rows = rowsOf();
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('경고 누적 퇴장');
    expect(rows[1]).toHaveTextContent('옐로카드');
    expect(screen.queryByText(/^골/)).toBeNull();
  });
});

describe('RecordedEventList — 한 줄 표시(compact)', () => {
  const rowsOf = () => within(screen.getByRole('list', { name: '기록 목록' })).getAllByRole('listitem');
  const clocksOf = () => rowsOf().map((row) => /후반 (\d+)/.exec(row.textContent ?? '')?.[1]);
  const six = [1, 2, 3, 4, 5, 6].map((sequence) => goal(sequence, HOME_SIDE_ID, 'p-jung', sequence * 60000));
  const reversal = (sequence: number, reverses: string): GameEventRecord => ({
    ...goal(sequence, HOME_SIDE_ID, null, 0),
    type: 'CORRECTION',
    reversesEventId: reverses,
    payload: { reason: '골 기록 되돌리기' },
  });
  const handlers = { onAttachAssist: vi.fn(), onEditEvent: vi.fn(), onReverseEvent: vi.fn() };

  it('줄마다 48px 한 줄에 버튼 하나만 두고, 팀 이름은 줄 끝에 말줄임으로 붙인다', () => {
    render(<RecordedEventList events={six} sides={SIDES} lineups={LINEUPS} order="newest-first" maxRows={2} compact {...handlers} />);

    expect(clocksOf()).toEqual(['6', '5']);
    for (const row of rowsOf()) {
      expect(row).toHaveClass('min-h-[48px]');
      expect(within(row).getAllByRole('button')).toHaveLength(1);
      expect(row.querySelector('p')).toHaveClass('truncate');
      expect(row.querySelector('p')).toHaveTextContent('· 강남 풋살 클럽');
    }
  });

  it('되돌려진 기록과 「기록 취소」 줄은 빼고 살아 있는 기록으로 채운다', () => {
    render(
      <RecordedEventList
        events={[...six.slice(0, 3), reversal(7, 'event-3')]}
        sides={SIDES}
        lineups={LINEUPS}
        order="newest-first"
        maxRows={2}
        compact
        {...handlers}
      />,
    );

    expect(clocksOf()).toEqual(['2', '1']);
    expect(screen.queryByText(/취소된 기록|기록 취소/)).toBeNull();
  });

  it('고친 기록 이력은 한 줄 표시에 두지 않고 새 시각만 보인다', () => {
    const correction = {
      ...goal(2, HOME_SIDE_ID, null, 4 * 60000),
      id: 'tc-1',
      type: 'TIME_CORRECTION' as const,
      sideId: null,
      correctsEventId: 'event-1',
      payload: { previousClockMs: 6 * 60000, clockMs: 4 * 60000, reason: '자동', lane: 'OPERATOR' },
    };
    render(<RecordedEventList events={[six[0], correction]} sides={SIDES} lineups={LINEUPS} compact {...handlers} />);

    expect(rowsOf()).toHaveLength(1);
    expect(rowsOf()[0]).toHaveTextContent('후반 4:00');
    expect(screen.queryByRole('button', { name: /고친 기록/ })).toBeNull();
  });

  it('어시스트가 없는 골은 어시스트 버튼 하나, 어시스트가 있으면 고치기 하나다', () => {
    const noAssist = goal(1, HOME_SIDE_ID, 'p-jung', 60000);
    const withAssist = { ...goal(2, HOME_SIDE_ID, 'p-jung', 120000), assistParticipantId: 'p-jung' };
    render(<RecordedEventList events={[withAssist, noAssist]} sides={SIDES} lineups={LINEUPS} order="newest-first" compact {...handlers} />);

    const [first, second] = rowsOf();
    expect(within(first).getByRole('button', { name: '이 골에 어시스트 추가' })).toBeInTheDocument();
    expect(within(second).getByRole('button', { name: /^기록 고치기/ })).toBeInTheDocument();
  });
});

describe('RecordedEventList — 되돌린 기록(cancelledRecords)', () => {
  const rowsOf = () => within(screen.getByRole('list', { name: '기록 목록' })).getAllByRole('listitem');
  const kept = goal(1, HOME_SIDE_ID, 'p-jung', 60000);
  const undone = goal(2, HOME_SIDE_ID, 'p-jung', 120000);
  const cancel: GameEventRecord = {
    ...goal(3, HOME_SIDE_ID, null, 120000),
    type: 'CORRECTION',
    reversesEventId: undone.id,
    payload: { reason: '골 기록 되돌리기' },
  };
  const later = goal(4, AWAY_SIDE_ID, 'p-cho', 180000);
  const events = [kept, undone, cancel, later];

  it('기본은 되돌린 골과 「기록 취소」 줄을 둘 다 보여 준다', () => {
    render(<RecordedEventList events={events} sides={SIDES} lineups={LINEUPS} />);
    expect(rowsOf()).toHaveLength(4);
    expect(screen.getByText(/취소된 기록/)).toBeInTheDocument();
    expect(screen.getByText('기록 취소')).toBeInTheDocument();
  });

  it('hide 는 되돌린 골과 그 「기록 취소」 줄을 한 쌍으로 빼고 나머지 순서는 그대로 둔다', () => {
    render(<RecordedEventList events={events} sides={SIDES} lineups={LINEUPS} cancelledRecords="hide" order="newest-first" />);
    expect(rowsOf().map((row) => row.textContent)).toEqual([
      expect.stringContaining('조현우'),
      expect.stringContaining('정우진'),
    ]);
    expect(screen.queryByText(/취소된 기록|기록 취소/)).toBeNull();
  });

  it('hide 에서 보일 줄이 하나도 없으면 빈 목록 대신 「아직 기록이 없어요.」를 보인다', () => {
    render(<RecordedEventList events={[undone, cancel]} sides={SIDES} lineups={LINEUPS} cancelledRecords="hide" />);
    expect(screen.getByText('아직 기록이 없어요.')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: '기록 목록' })).toBeNull();
  });

  it('toggle 은 처음에 쌍을 숨기고 「기록 전체 보기」를 누르면 회색 줄로 보여 주며 다시 숨길 수 있다', async () => {
    const user = userEvent.setup();
    render(<RecordedEventList events={events} sides={SIDES} lineups={LINEUPS} cancelledRecords="toggle" />);

    expect(rowsOf()).toHaveLength(2);
    expect(screen.queryByText(/취소된 기록|기록 취소/)).toBeNull();

    await user.click(screen.getByRole('button', { name: '기록 전체 보기' }));
    expect(rowsOf()).toHaveLength(4);
    expect(screen.getByText(/취소된 기록/)).toBeInTheDocument();
    expect(screen.getByText('기록 취소')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '되돌린 기록 숨기기' }));
    expect(rowsOf()).toHaveLength(2);
    expect(screen.getByRole('button', { name: '기록 전체 보기' })).toBeInTheDocument();
  });

  it('toggle 은 되돌린 기록이 없으면 버튼도 두지 않는다', () => {
    render(<RecordedEventList events={[kept, later]} sides={SIDES} lineups={LINEUPS} cancelledRecords="toggle" />);
    expect(rowsOf()).toHaveLength(2);
    expect(screen.queryByRole('button', { name: /기록 전체 보기|되돌린 기록 숨기기/ })).toBeNull();
  });

  it('toggle 에서 보일 줄이 없어도 전체 보기로 되돌린 기록을 찾아볼 수 있다', async () => {
    const user = userEvent.setup();
    render(<RecordedEventList events={[undone, cancel]} sides={SIDES} lineups={LINEUPS} cancelledRecords="toggle" />);

    expect(screen.getByText('아직 기록이 없어요.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '기록 전체 보기' }));
    expect(rowsOf()).toHaveLength(2);
  });

  it('maxRows 는 숨기고 남은 줄을 센다', () => {
    render(<RecordedEventList events={events} sides={SIDES} lineups={LINEUPS} cancelledRecords="hide" order="newest-first" maxRows={2} />);
    expect(rowsOf()).toHaveLength(2);
  });
});

describe('RecordedEventList — 콘솔 표시(plain)', () => {
  const handlers = { onAttachAssist: vi.fn(), onEditEvent: vi.fn(), onReverseEvent: vi.fn() };

  it('전체 목록도 한 줄에 시각·무엇을·팀·버튼을 두고, 색 점과 버튼 아이콘 없이 글자로만 말한다', () => {
    render(
      <RecordedEventList
        appearance="plain"
        events={[goal(1, HOME_SIDE_ID, 'p-jung', 6 * 60000), goal(2, AWAY_SIDE_ID, null, 11 * 60000)]}
        sides={SIDES}
        lineups={LINEUPS}
        order="newest-first"
        {...handlers}
      />,
    );
    const [latest, earlier] = within(screen.getByRole('list', { name: '기록 목록' })).getAllByRole('listitem');
    // 팀 이름은 기록 글자 끝에 이어 붙는다(따로 쌓는 줄이 없다).
    expect(latest.querySelector('p')).toHaveTextContent('골 · 선수 모름 · 성수 풋살 클럽');
    expect(earlier.querySelector('p')).toHaveTextContent('골 · 10 정우진 · 강남 풋살 클럽');
    for (const row of [latest, earlier]) {
      expect(row.querySelector('svg')).toBeNull();
      expect(row.querySelectorAll('[aria-hidden="true"]')).toHaveLength(0);
    }
    expect(within(earlier).getByRole('button', { name: '이 골에 어시스트 추가' })).toHaveTextContent('어시스트');
    expect(within(latest).getByRole('button', { name: '기록 고치기 (골)' })).toHaveTextContent('고치기');
  });

  it('선수를 바꾼 기록은 처음 기록한 선수를 보이고, 처음 선수로 되돌아오면 숨긴다', () => {
    const changed = (participantId: string) => ({
      ...goal(1, HOME_SIDE_ID, participantId, 6 * 60000),
      payload: { playerChanges: [{ previousParticipantId: null, changedAt: '' }, { previousParticipantId: 'p-x', changedAt: '' }] },
    });
    const { rerender } = render(<RecordedEventList appearance="plain" events={[changed('p-jung')]} sides={SIDES} lineups={LINEUPS} />);
    expect(screen.getByText('선수 바꿈 · 처음 기록: 선수 모름')).toBeInTheDocument();
    const back = { ...changed('p-jung'), payload: { playerChanges: [{ previousParticipantId: 'p-jung', changedAt: '' }] } };
    rerender(<RecordedEventList appearance="plain" events={[back]} sides={SIDES} lineups={LINEUPS} />);
    expect(screen.queryByText(/선수 바꿈/)).toBeNull();
  });
});
