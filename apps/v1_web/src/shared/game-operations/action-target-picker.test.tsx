import type { ComponentProps } from 'react';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ActionTargetPicker } from './action-target-picker';
import type { GameLineup, GameSide } from '@/types/game-operations';

/**
 * 액션 우선 리오더(선수 우선 → 액션 우선)의 2단계 화면. 예전 event-capture-modal
 * 테스트가 검증하던 "탭 즉시 확정" 계약을 여기서 이어받되, 순서가 뒤집혔으므로
 * 커밋 인풋에 `participantId`가 나중에 붙는다는 점과 얼린 시각을 다시 얼리지
 * 않는다는 점을 새로 검증한다.
 */

const HOME: GameSide = {
  id: 's-home',
  gameId: 'g-1',
  sideKey: 'HOME',
  teamId: null,
  displayNameSnapshot: '강남 풋살 클럽',
  createdAt: '',
  updatedAt: '',
};
const AWAY: GameSide = {
  id: 's-away',
  gameId: 'g-1',
  sideKey: 'AWAY',
  teamId: null,
  displayNameSnapshot: '성수 풋살 클럽',
  createdAt: '',
  updatedAt: '',
};

function lineup(side: GameSide, participantId: string, name: string): GameLineup {
  return {
    id: `lineup-${side.id}`,
    gameId: 'g-1',
    sideId: side.id,
    revision: 1,
    state: 'SUBMITTED',
    version: 1,
    submittedAt: '',
    supersedesId: null,
    formation: null,
    createdAt: '',
    updatedAt: '',
    invalidatedAt: null,
    participants: [
      {
        id: participantId,
        gameId: 'g-1',
        sideId: side.id,
        lineupId: `lineup-${side.id}`,
        userId: null,
        displayNameSnapshot: name,
        jerseyNumber: 10,
        position: null,
        positionX: null,
        positionY: null,
        started: true,
        arrivedAt: null,
        createdAt: '',
        updatedAt: '',
      },
    ],
  };
}

const SIDES = [HOME, AWAY];
const LINEUPS = [lineup(HOME, 'p-jung', '정우진'), lineup(AWAY, 'p-cho', '조현우')];
const FROZEN = { period: 1, clockMs: 120_000, occurredAt: '2026-08-07T00:00:00.000Z' };

describe('ActionTargetPicker — 액션 우선(액션 먼저, 대상은 나중)', () => {
  it('양 팀 선수가 모두 보이고, 고른 선수의 팀으로 즉시 커밋한다', async () => {
    const onCommit = vi.fn();
    render(
      <ActionTargetPicker
        open
        actionLabel="골"
        actionType="GOAL"
        frozen={FROZEN}
        sides={SIDES}
        lineups={LINEUPS}
        allowTeamOnly={false}
        onCommit={onCommit}
        onCommitSubstitutions={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    const dialog = screen.getByRole('dialog');
    // 모바일 팀 전환 탭(UX 감사 item 5)이 팀명을 탭 라벨로도 보여주므로,
    // 텍스트만으로 찾으면 섹션 헤딩과 탭 버튼 둘 다 매칭돼 모호해진다 —
    // 섹션 헤딩(role="heading")으로 좁혀서 찾는다.
    expect(within(dialog).getByRole('heading', { name: /강남 풋살 클럽/ })).toBeInTheDocument();
    expect(within(dialog).getByRole('heading', { name: /성수 풋살 클럽/ })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /조현우/ }));

    expect(onCommit).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'GOAL',
        participantId: 'p-cho',
        sideId: 's-away',
        period: 1,
        clockMs: 120_000,
        occurredAt: '2026-08-07T00:00:00.000Z',
      }),
    );
  });

  it('레드카드가 기록된 선수는 골·카드 대상 목록에서 "퇴장"으로 가르되 다른 팀 선수는 그대로 둔다', () => {
    for (const [actionLabel, actionType] of [['골', 'GOAL'], ['옐로카드', 'CARD']] as const) {
      const { unmount } = render(
        <ActionTargetPicker
          open
          actionLabel={actionLabel}
          actionType={actionType}
          cardColor={actionType === 'CARD' ? 'YELLOW' : undefined}
          frozen={FROZEN}
          sides={SIDES}
          lineups={LINEUPS}
          allowTeamOnly={false}
          sentOffParticipantIds={new Set(['p-jung'])}
          onCommit={vi.fn()}
          onCommitSubstitutions={vi.fn()}
          onCancel={vi.fn()}
        />,
      );

      expect(screen.getByRole('button', { name: '정우진 선수로 기록, 퇴장' })).toHaveTextContent('퇴장');
      expect(screen.getByRole('button', { name: '조현우 선수로 기록' })).not.toHaveTextContent('퇴장');
      unmount();
    }
  });

  it('카드 액션은 payload.card로 색을 실어 보낸다', async () => {
    const onCommit = vi.fn();
    render(
      <ActionTargetPicker
        open
        actionLabel="레드카드"
        actionType="CARD"
        cardColor="RED"
        frozen={FROZEN}
        sides={SIDES}
        lineups={LINEUPS}
        allowTeamOnly={false}
        onCommit={onCommit}
        onCommitSubstitutions={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: /정우진/ }));
    expect(onCommit).toHaveBeenCalledWith(expect.objectContaining({ payload: { card: 'RED' } }));
  });

  it.each([{ lineups: LINEUPS }, { lineups: [] }])('GOAL은 명단 유무와 무관하게 익명으로 팀 득점을 기록한다', async ({ lineups }) => {
    const onCommitGoal = vi.fn();
    render(
      <ActionTargetPicker
        open
        actionLabel="골"
        actionType="GOAL"
        frozen={FROZEN}
        sides={SIDES}
        lineups={lineups}
        allowTeamOnly
        onCommit={onCommitGoal}
        onCommitSubstitutions={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: '강남 풋살 클럽 · 선수 모름' }));
    expect(onCommitGoal).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'GOAL', sideId: 's-home', payload: { anonymous: true } }),
    );
    expect(onCommitGoal.mock.calls[0]![0].participantId).toBeUndefined();
  });

  it('OWN_GOAL은 자책골을 넣은 선수를 고르면 상대 팀 득점으로 기록한다', async () => {
    const onCommit = vi.fn();
    render(
      <ActionTargetPicker
        open
        actionLabel="자책골"
        actionType="OWN_GOAL"
        frozen={FROZEN}
        sides={SIDES}
        lineups={LINEUPS}
        allowTeamOnly
        onCommit={onCommit}
        onCommitSubstitutions={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: /조현우/ }));
    expect(onCommit).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'OWN_GOAL', participantId: 'p-cho', sideId: 's-home' }),
    );
  });

  it('OWN_GOAL은 선수 없이 자책골을 넣은 팀을 고르면 상대 팀 득점으로 기록한다', async () => {
    const onCommit = vi.fn();
    render(
      <ActionTargetPicker
        open
        actionLabel="자책골"
        actionType="OWN_GOAL"
        frozen={FROZEN}
        sides={SIDES}
        lineups={LINEUPS}
        allowTeamOnly
        onCommit={onCommit}
        onCommitSubstitutions={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    await userEvent.click(
      screen.getByRole('button', { name: /성수 풋살 클럽 자책골 · 강남 풋살 클럽 득점으로 기록/ }),
    );
    expect(onCommit).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'OWN_GOAL', sideId: 's-home', payload: { anonymous: true } }),
    );
    expect(onCommit.mock.calls[0]![0].participantId).toBeUndefined();
  });

  it('FOUL에서 "선수 모름"을 고르면 participantId 없이 sideId만으로 커밋한다', async () => {
    const onCommit = vi.fn();
    render(
      <ActionTargetPicker
        open
        actionLabel="파울"
        actionType="FOUL"
        frozen={FROZEN}
        sides={SIDES}
        lineups={LINEUPS}
        allowTeamOnly
        onCommit={onCommit}
        onCommitSubstitutions={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: '강남 풋살 클럽 · 선수 모름' }));
    expect(onCommit).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'FOUL', sideId: 's-home' }),
    );
    const call = onCommit.mock.calls[0]![0];
    expect(call.participantId).toBeUndefined();
  });

  it('취소하면 아무것도 커밋하지 않는다', async () => {
    const onCommit = vi.fn();
    const onCancel = vi.fn();
    render(
      <ActionTargetPicker
        open
        actionLabel="골"
        actionType="GOAL"
        frozen={FROZEN}
        sides={SIDES}
        lineups={LINEUPS}
        allowTeamOnly={false}
        onCommit={onCommit}
        onCommitSubstitutions={vi.fn()}
        onCancel={onCancel}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: '기록 그만두기' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onCommit).not.toHaveBeenCalled();
  });
});

/**
 * 라이브 선수 교체 — SUBSTITUTION만 내부에 2단계(나갈 선수 → 들어올 선수)를
 * 더 갖는다. `onPitchParticipantIds`로 1단계는 피치 위 선수만, 2단계는 같은
 * 팀에서 아직 교체에 안 쓴 선수만 보여준다(오조작 방지 1차 방어선 — 서버가 최종 검증하지만
 * 애초에 무효한 대상을 보여주지 않는다).
 */
function subLineup(
  side: GameSide,
  participants: ReadonlyArray<{ id: string; name: string; started: boolean }>,
): GameLineup {
  return {
    id: `lineup-${side.id}`,
    gameId: 'g-1',
    sideId: side.id,
    revision: 1,
    state: 'SUBMITTED',
    version: 1,
    submittedAt: '',
    supersedesId: null,
    formation: null,
    createdAt: '',
    updatedAt: '',
    invalidatedAt: null,
    participants: participants.map((p) => ({
      id: p.id,
      gameId: 'g-1',
      sideId: side.id,
      lineupId: `lineup-${side.id}`,
      userId: null,
      displayNameSnapshot: p.name,
      jerseyNumber: 10,
      position: null,
      positionX: null,
      positionY: null,
      started: p.started,
      arrivedAt: null,
      createdAt: '',
      updatedAt: '',
    })),
  };
}

const SUB_LINEUPS = [
  subLineup(HOME, [
    { id: 'p-out', name: '정우진', started: true },
    { id: 'p-in', name: '이민호', started: false },
  ]),
  subLineup(AWAY, [{ id: 'p-away', name: '조현우', started: true }]),
];
const SUB_ON_PITCH = new Set(['p-out', 'p-away']);

describe('ActionTargetPicker — SUBSTITUTION (나감 | 들어옴 한 화면)', () => {
  function renderSub(props: Partial<ComponentProps<typeof ActionTargetPicker>> = {}) {
    const onCommitSubstitutions = vi.fn();
    render(
      <ActionTargetPicker
        open
        actionLabel="교체"
        actionType="SUBSTITUTION"
        frozen={FROZEN}
        sides={SIDES}
        lineups={SUB_LINEUPS}
        allowTeamOnly={false}
        onPitchParticipantIds={SUB_ON_PITCH}
        onCommit={vi.fn()}
        onCommitSubstitutions={onCommitSubstitutions}
        onCancel={vi.fn()}
        {...props}
      />,
    );
    return onCommitSubstitutions;
  }
  const outColumn = () => within(screen.getByRole('group', { name: '나감' }));
  const inColumn = () => within(screen.getByRole('group', { name: '들어옴' }));

  it('후보를 나눈 팀은 뛰는 선수만 나감에, 후보만 들어옴에 보여준다', () => {
    renderSub();
    expect(outColumn().getByRole('button', { name: /정우진/ })).toBeInTheDocument();
    expect(outColumn().queryByRole('button', { name: /이민호/ })).toBeNull();
    expect(inColumn().getByRole('button', { name: /이민호/ })).toBeInTheDocument();
    expect(inColumn().queryByRole('button', { name: /정우진/ })).toBeNull();
  });

  it('여러 명을 고르면 누른 순서대로 짝을 지어 한 번에 커밋한다', async () => {
    const lineups = [
      subLineup(HOME, [
        { id: 'a', name: '정우진', started: true },
        { id: 'b', name: '박서준', started: true },
        { id: 'c', name: '이민호', started: false },
        { id: 'd', name: '최도윤', started: false },
      ]),
    ];
    const onSubmit = renderSub({ lineups, onPitchParticipantIds: new Set(['a', 'b']) });
    await userEvent.click(outColumn().getByRole('button', { name: /정우진/ }));
    await userEvent.click(inColumn().getByRole('button', { name: /최도윤/ }));
    await userEvent.click(outColumn().getByRole('button', { name: /박서준/ }));
    expect(screen.getByRole('button', { name: /같은 수로 골라/ })).toBeDisabled();
    await userEvent.click(inColumn().getByRole('button', { name: /이민호/ }));
    await userEvent.click(screen.getByRole('button', { name: '2명 교체 저장' }));

    expect(onSubmit).toHaveBeenCalledWith([
      expect.objectContaining({ type: 'SUBSTITUTION', participantId: 'd', sideId: 's-home', payload: { outParticipantId: 'a' }, clockMs: 120_000 }),
      expect.objectContaining({ participantId: 'c', payload: { outParticipantId: 'b' } }),
    ]);
  });

  it('선발을 나누지 않은 팀은 교체에 안 쓴 팀원이 들어옴에 보이고, 쓴 선수·퇴장 선수는 빠진다', () => {
    const lineups = [
      subLineup(HOME, [
        { id: 'p-out', name: '정우진', started: true },
        { id: 'p-fresh', name: '이민호', started: true },
        { id: 'p-used', name: '박서준', started: true },
        { id: 'p-red', name: '최도윤', started: true },
      ]),
    ];
    renderSub({
      lineups,
      onPitchParticipantIds: new Set(['p-out', 'p-fresh', 'p-red']),
      substitutedParticipantIds: new Set(['p-used']),
      sentOffParticipantIds: new Set(['p-red']),
    });
    expect(inColumn().getByRole('button', { name: /이민호/ })).toBeInTheDocument();
    for (const name of [/박서준/, /최도윤/]) expect(inColumn().queryByRole('button', { name })).toBeNull();
  });

  it('남은 교체보다 많이 고르면 저장할 수 없다', async () => {
    const lineups = [
      subLineup(HOME, [
        { id: 'a', name: '정우진', started: true },
        { id: 'b', name: '박서준', started: true },
        { id: 'c', name: '이민호', started: false },
        { id: 'd', name: '최도윤', started: false },
      ]),
    ];
    renderSub({ lineups, onPitchParticipantIds: new Set(['a', 'b']), substitutionPolicy: { mode: 'limited', maxSubstitutions: 1 } });
    for (const name of [/정우진/, /박서준/]) await userEvent.click(outColumn().getByRole('button', { name }));
    for (const name of [/이민호/, /최도윤/]) await userEvent.click(inColumn().getByRole('button', { name }));
    expect(screen.getByRole('alert')).toHaveTextContent('남은 교체 선수는 1명이에요.');
    expect(screen.queryByRole('button', { name: '2명 교체 저장' })).toBeNull();
  });

  it('substitutions === "limited"이면 남은 교체 횟수를 보여준다', () => {
    renderSub({ substitutionPolicy: { mode: 'limited', maxSubstitutions: 3 } });
    expect(screen.getByText(/남은 교체 3명/)).toBeInTheDocument();
  });

  // renderSub 의 기록 시각과 같지 않은 시점 하나를 이미 쓴 것으로 둔다.
  const windowPolicy = { mode: 'limited' as const, maxSubstitutions: 6, maxSubstitutionWindows: 1, halftimeSubstitutionFree: true };
  const usedUp = { [HOME.id]: new Set(['9:9']) };

  it('교체 기회를 다 쓰면 알리고 저장할 수 없다', () => {
    renderSub({ substitutionPolicy: windowPolicy, substitutionWindowsBySideId: usedUp });
    expect(screen.getByRole('alert')).toHaveTextContent('교체 기회를 모두 썼어요');
  });

  it('하프타임 교체는 기회를 다 써도 막지 않는다', () => {
    renderSub({ substitutionPolicy: windowPolicy, substitutionWindowsBySideId: usedUp, duringBreak: true });
    expect(screen.getByText(/지금 교체는 기회를 쓰지 않아요/)).toBeInTheDocument();
    expect(screen.queryByText('교체 기회를 모두 썼어요')).toBeNull();
  });
});

describe('ActionTargetPicker — 퇴장한 선수는 기록 전에 한 번 더 확인한다', () => {
  const SENT_OFF = new Set(['p-jung']);
  const RED_AT = new Map([['p-jung', { period: 2, clockMs: 492_000 }]]);

  function renderPicker(props: Partial<ComponentProps<typeof ActionTargetPicker>> = {}) {
    const onCommit = vi.fn();
    render(
      <ActionTargetPicker
        open
        actionLabel="골"
        actionType="GOAL"
        frozen={FROZEN}
        periodCount={2}
        sides={SIDES}
        lineups={LINEUPS}
        allowTeamOnly={false}
        sentOffParticipantIds={SENT_OFF}
        sentOffRedCards={RED_AT}
        onCommit={onCommit}
        onCommitSubstitutions={vi.fn()}
        onCancel={vi.fn()}
        {...props}
      />,
    );
    return onCommit;
  }

  it('퇴장한 선수를 고르면 바로 기록하지 않고 퇴장 사실·시각을 보여 주는 확인을 먼저 띄운다', async () => {
    const onCommit = renderPicker();

    await userEvent.click(screen.getByRole('button', { name: /정우진/ }));

    const panel = screen.getByRole('group', { name: '정우진은 퇴장한 선수예요' });
    expect(panel).toHaveTextContent('후반 8:12에 레드카드를 받고 퇴장했어요. 그래도 골을 기록할까요?');
    expect(onCommit).not.toHaveBeenCalled();
    // 선수 목록은 확인이 끝날 때까지 가려진다 — 결정이 하나만 보이게.
    expect(screen.queryByRole('button', { name: /조현우/ })).not.toBeInTheDocument();
  });

  it('처음 포커스는 "다른 선수 고르기"에 있다 — 습관적으로 Enter 를 눌러도 기록되지 않는다', async () => {
    renderPicker();

    await userEvent.click(screen.getByRole('button', { name: /정우진/ }));

    expect(screen.getByRole('button', { name: '다른 선수 고르기' })).toHaveFocus();
  });

  it('"그래도 계속"을 누르면 그 선수로 한 번만 커밋한다(얼린 시각 그대로)', async () => {
    const onCommit = renderPicker();

    await userEvent.click(screen.getByRole('button', { name: /정우진/ }));
    await userEvent.click(screen.getByRole('button', { name: '그래도 계속' }));

    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'GOAL', participantId: 'p-jung', sideId: 's-home', period: 1, clockMs: 120_000 }),
    );
  });

  it('"다른 선수 고르기"를 누르면 아무것도 기록하지 않고 선수 목록으로 돌아가 다른 선수를 고를 수 있다', async () => {
    const onCommit = renderPicker();

    await userEvent.click(screen.getByRole('button', { name: /정우진/ }));
    await userEvent.click(screen.getByRole('button', { name: '다른 선수 고르기' }));

    expect(onCommit).not.toHaveBeenCalled();
    expect(screen.queryByRole('group', { name: /퇴장한 선수예요/ })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /조현우/ }));
    expect(onCommit).toHaveBeenCalledWith(expect.objectContaining({ participantId: 'p-cho' }));
  });

  it('퇴장하지 않은 선수는 확인 없이 바로 기록한다', async () => {
    const onCommit = renderPicker();

    await userEvent.click(screen.getByRole('button', { name: /조현우/ }));

    expect(onCommit).toHaveBeenCalledWith(expect.objectContaining({ participantId: 'p-cho' }));
    expect(screen.queryByRole('group', { name: /퇴장한 선수예요/ })).not.toBeInTheDocument();
  });

  it.each([
    ['옐로카드', 'CARD', 'YELLOW', '그래도 옐로카드를 기록할까요?'],
    ['레드카드', 'CARD', 'RED', '그래도 레드카드를 기록할까요?'],
    ['파울', 'FOUL', undefined, '그래도 파울을 기록할까요?'],
    ['자책골', 'OWN_GOAL', undefined, '그래도 자책골을 기록할까요?'],
  ] as const)('%s도 같은 확인을 거친다', async (actionLabel, actionType, cardColor, question) => {
    const onCommit = renderPicker({ actionLabel, actionType, cardColor });

    await userEvent.click(screen.getByRole('button', { name: /정우진/ }));

    expect(screen.getByRole('group', { name: '정우진은 퇴장한 선수예요' })).toHaveTextContent(question);
    expect(onCommit).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: '그래도 계속' }));
    expect(onCommit).toHaveBeenCalledWith(expect.objectContaining({ type: actionType, participantId: 'p-jung' }));
  });

  it.each([
    ['옐로카드', 'YELLOW'],
    ['레드카드', 'RED'],
  ] as const)('%s를 더 받지 않는 선수는 이유만 보이고 이어 가는 버튼이 없다', async (actionLabel, cardColor) => {
    const onCommit = renderPicker({ actionLabel, actionType: 'CARD', cardColor, cardBlocked: (_, color) => color === cardColor });

    await userEvent.click(screen.getByRole('button', { name: /정우진/ }));

    expect(screen.getByRole('group', { name: '정우진은 퇴장한 선수예요' })).toHaveTextContent(`${actionLabel}를 더 기록할 수 없어요`);
    expect(screen.queryByRole('button', { name: '그래도 계속' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '다른 선수 고르기' }));
    await userEvent.click(screen.getByRole('button', { name: /조현우/ }));
    expect(onCommit).toHaveBeenCalledWith(expect.objectContaining({ participantId: 'p-cho' }));
  });

  it('카드가 막힌 선수라도 골·파울은 그대로 확인 뒤 기록한다', async () => {
    const onCommit = renderPicker({ actionLabel: '파울', actionType: 'FOUL', cardBlocked: () => true });

    await userEvent.click(screen.getByRole('button', { name: /정우진/ }));
    await userEvent.click(screen.getByRole('button', { name: '그래도 계속' }));

    expect(onCommit).toHaveBeenCalledWith(expect.objectContaining({ type: 'FOUL', participantId: 'p-jung' }));
  });

  it('퇴장 시각을 모르면 시각 없이 묻는다', async () => {
    renderPicker({ sentOffRedCards: undefined });

    await userEvent.click(screen.getByRole('button', { name: /정우진/ }));

    expect(screen.getByRole('group', { name: '정우진은 퇴장한 선수예요' })).toHaveTextContent(
      '레드카드를 받고 퇴장했어요. 그래도 골을 기록할까요?',
    );
  });

  it('확인이 떠 있는 동안에는 팀 단위(선수 모름) 기록 버튼을 감춘다', async () => {
    renderPicker({ allowTeamOnly: true });
    expect(screen.getAllByRole('button', { name: /선수 모름/ })).toHaveLength(2);

    await userEvent.click(screen.getByRole('button', { name: /정우진/ }));

    expect(screen.queryByRole('button', { name: /선수 모름/ })).not.toBeInTheDocument();
  });

  it('퇴장한 선수는 자리를 채울 수 없어 교체의 나감 목록에도 없다', () => {
    renderPicker({
      actionLabel: '교체',
      actionType: 'SUBSTITUTION',
      lineups: SUB_LINEUPS,
      onPitchParticipantIds: SUB_ON_PITCH,
      sentOffParticipantIds: new Set(['p-out']),
      sentOffRedCards: new Map([['p-out', { period: 1, clockMs: 60_000 }]]),
    });

    expect(screen.queryByRole('button', { name: /정우진/ })).not.toBeInTheDocument();
  });
});

describe('ActionTargetPicker — 두 팀 한 시트 · 선수 모름 · 문구', () => {
  function renderAction(overrides: Partial<ComponentProps<typeof ActionTargetPicker>> = {}) {
    const onCommit = vi.fn();
    render(
      <ActionTargetPicker
        open
        actionLabel="골"
        actionType="GOAL"
        frozen={FROZEN}
        periodCount={2}
        sides={SIDES}
        lineups={LINEUPS}
        allowTeamOnly
        onCommit={onCommit}
        onCommitSubstitutions={vi.fn()}
        onCancel={vi.fn()}
        {...overrides}
      />,
    );
    return { onCommit };
  }

  it('GOAL 은 선수를 누르면 확인 없이 onCommit 한 번', async () => {
    const { onCommit } = renderAction();
    expect(screen.queryByRole('tablist')).toBeNull();
    expect(screen.getByRole('region', { name: '홈 · 강남 풋살 클럽' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: '원정 · 성수 풋살 클럽' })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /조현우/ }));
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith(expect.objectContaining({ type: 'GOAL', participantId: 'p-cho', sideId: 's-away', payload: {} }));
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
  });

  it('선수 모름은 payload.anonymous=true', async () => {
    const { onCommit } = renderAction();
    const away = screen.getByRole('region', { name: '원정 · 성수 풋살 클럽' });
    const unknown = within(away).getByRole('button', { name: '성수 풋살 클럽 · 선수 모름' });
    expect(unknown).toHaveClass('min-h-12');
    expect(unknown).toHaveTextContent('선수 모름');

    await userEvent.click(unknown);
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit.mock.calls[0]![0]).toMatchObject({ type: 'GOAL', sideId: 's-away', payload: { anonymous: true } });
    expect(onCommit.mock.calls[0]![0].participantId).toBeUndefined();
  });

  it('파울의 선수 모름은 anonymous 를 붙이지 않는다', async () => {
    const { onCommit } = renderAction({ actionLabel: '파울', actionType: 'FOUL' });
    await userEvent.click(screen.getByRole('button', { name: '강남 풋살 클럽 · 선수 모름' }));
    expect(onCommit.mock.calls[0]![0]).toMatchObject({ type: 'FOUL', sideId: 's-home', payload: {} });
  });

  it('자책골의 선수 모름은 어느 팀 득점이 되는지 함께 적고, 안내 배너를 보여준다', () => {
    renderAction({ actionLabel: '자책골', actionType: 'OWN_GOAL' });
    expect(screen.getByRole('note')).toHaveTextContent('자책골 넣은 팀 선수를 선택하면 반대 팀에 +1점이 기록돼요');
    const button = screen.getByRole('button', { name: /성수 풋살 클럽 자책골 · 강남 풋살 클럽 득점으로 기록/ });
    expect(button).toHaveTextContent('선수 모름');
    expect(button).toHaveTextContent('강남 풋살 클럽 득점으로 기록');
  });

  it('CARD 에는 선수 모름이 없다', () => {
    renderAction({ actionLabel: '옐로카드', actionType: 'CARD', cardColor: 'YELLOW', allowTeamOnly: false });
    expect(screen.queryByRole('button', { name: /선수 모름/ })).toBeNull();
    expect(screen.getByRole('button', { name: /정우진/ })).toBeInTheDocument();
  });

  it('퇴장한 선수는 여전히 확인 패널이 먼저', async () => {
    const { onCommit } = renderAction({ sentOffParticipantIds: new Set(['p-jung']) });
    await userEvent.click(screen.getByRole('button', { name: /정우진/ }));
    expect(onCommit).not.toHaveBeenCalled();
    expect(screen.getByRole('group', { name: '정우진은 퇴장한 선수예요' })).toBeInTheDocument();
  });

  it.each([
    ['골', 'GOAL', undefined, '골 · 누가 넣었나요?'],
    ['자책골', 'OWN_GOAL', undefined, '자책골 · 누구의 자책골인가요?'],
    ['옐로카드', 'CARD', 'YELLOW', '옐로카드 · 누가 받았나요?'],
    ['레드카드', 'CARD', 'RED', '레드카드 · 누가 받았나요?'],
    ['파울', 'FOUL', undefined, '파울 · 누가 했나요?'],
  ] as const)('%s 시트 제목', (actionLabel, actionType, cardColor, title) => {
    renderAction({ actionLabel, actionType, cardColor });
    expect(screen.getByRole('dialog', { name: title })).toBeInTheDocument();
  });

  it('캡션은 기록될 시각과 바로 저장된다는 사실을 말한다', () => {
    renderAction();
    expect(screen.getByText('전반 2:00로 기록돼요 · 누르면 바로 저장돼요')).toBeInTheDocument();
  });

  it('단판이면 캡션에 전반을 붙이지 않는다', () => {
    renderAction({ periodCount: 1 });
    expect(screen.getByText('2:00로 기록돼요 · 누르면 바로 저장돼요')).toBeInTheDocument();
  });

  it('교체 1단계 캡션은 시각만 말한다(아직 저장되지 않는다)', async () => {
    renderAction({
      actionLabel: '교체',
      actionType: 'SUBSTITUTION',
      allowTeamOnly: false,
      onPitchParticipantIds: new Set(['p-jung', 'p-cho']),
    });
    expect(screen.getByText('전반 2:00로 기록돼요')).toBeInTheDocument();
    expect(screen.queryByText(/누르면 바로 저장돼요/)).toBeNull();
    expect(screen.getByRole('group', { name: '교체할 팀' })).toBeInTheDocument();
  });

  it('시트는 화면 높이 − 48px 를 넘지 않고 본문만 스크롤한다', () => {
    renderAction();
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveClass('max-h-[calc(100dvh-48px)]');
    expect(screen.getByRole('region', { name: '홈 · 강남 풋살 클럽' }).closest('[class*="overflow-y-auto"]')).not.toBeNull();
    expect(screen.getByRole('heading', { name: '골 · 누가 넣었나요?' }).closest('[class*="overflow-y-auto"]')).toBeNull();
  });
});

describe('ActionTargetPicker — 카드의 팀 파울 질문', () => {
  function renderCard(overrides: Partial<ComponentProps<typeof ActionTargetPicker>> = {}) {
    const onCommit = vi.fn();
    const onCancel = vi.fn();
    render(
      <ActionTargetPicker
        open
        actionLabel="옐로카드"
        actionType="CARD"
        cardColor="YELLOW"
        frozen={FROZEN}
        sides={SIDES}
        lineups={LINEUPS}
        allowTeamOnly={false}
        teamFoulChoice={{ foulsOf: (sideId) => (sideId === 's-away' ? 4 : 1), skipFor: () => false }}
        onCommit={onCommit}
        onCommitSubstitutions={vi.fn()}
        onCancel={onCancel}
        {...overrides}
      />,
    );
    return { user: userEvent.setup(), onCommit, onCancel };
  }

  it.each([
    { name: /팀 파울에 넣기/, teamFoul: true },
    { name: /넣지 않기/, teamFoul: false },
  ])('답을 골라야 저장하고, 고른 값을 카드와 함께 넘긴다 ($teamFoul)', async ({ name, teamFoul }) => {
    const { user, onCommit } = renderCard();
    await user.click(screen.getByRole('button', { name: /조현우 선수로 기록/ }));

    expect(onCommit).not.toHaveBeenCalled();
    const dialog = screen.getByRole('dialog', { name: '팀 파울에도 넣을까요?' });
    expect(within(dialog).getByText('옐로카드 · 10 조현우')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: /팀 파울에 넣기/ })).toHaveTextContent('4 → 5');
    expect(within(dialog).getByRole('button', { name: /넣지 않기/ })).toHaveTextContent('4 그대로');
    // 습관적으로 Enter 를 눌러도 답이 정해지지 않는다.
    expect(within(dialog).getByRole('button', { name: '다른 선수' })).toHaveFocus();

    await user.click(within(dialog).getByRole('button', { name }));
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'CARD', participantId: 'p-cho', sideId: 's-away', clockMs: 120_000, payload: { card: 'YELLOW', teamFoul } }),
    );
  });

  it('"다른 선수"로 돌아가 다시 고르면 그 선수로 저장한다', async () => {
    const { user, onCommit } = renderCard();
    await user.click(screen.getByRole('button', { name: /조현우 선수로 기록/ }));
    await user.click(screen.getByRole('button', { name: '다른 선수' }));
    await user.click(screen.getByRole('button', { name: /정우진 선수로 기록/ }));
    expect(screen.getByRole('button', { name: /팀 파울에 넣기/ })).toHaveTextContent('1 → 2');
    await user.click(screen.getByRole('button', { name: /넣지 않기/ }));
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith(expect.objectContaining({ participantId: 'p-jung', sideId: 's-home' }));
  });

  it('질문에서 닫으면 카드도 저장하지 않는다', async () => {
    const { user, onCommit, onCancel } = renderCard();
    await user.click(screen.getByRole('button', { name: /조현우 선수로 기록/ }));
    await user.click(screen.getByRole('button', { name: '기록 그만두기' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onCommit).not.toHaveBeenCalled();
  });

  it('경고 누적 레드는 묻지 않고 바로 저장하며 답을 싣지 않는다', async () => {
    const { user, onCommit } = renderCard({
      actionLabel: '레드카드', cardColor: 'RED', teamFoulChoice: { foulsOf: () => 4, skipFor: (id) => id === 'p-cho' },
    });
    await user.click(screen.getByRole('button', { name: /조현우 선수로 기록/ }));
    expect(onCommit).toHaveBeenCalledWith(expect.objectContaining({ payload: { card: 'RED' } }));
  });

  it('선수를 고르는 단계에서는 바로 저장된다고 말하지 않고, 답하는 단계에서만 말한다', async () => {
    const { user } = renderCard();
    expect(screen.queryByText(/누르면 바로 저장돼요/)).toBeNull();
    await user.click(screen.getByRole('button', { name: /조현우 선수로 기록/ }));
    expect(screen.getByText(/누르면 바로 저장돼요/)).toBeInTheDocument();
  });

  it('묻지 않는 종목과 카드가 아닌 기록은 전처럼 바로 저장한다', async () => {
    const soccer = renderCard({ teamFoulChoice: undefined });
    await soccer.user.click(screen.getByRole('button', { name: /조현우 선수로 기록/ }));
    expect(soccer.onCommit).toHaveBeenCalledWith(expect.objectContaining({ payload: { card: 'YELLOW' } }));
    cleanup();
    const foul = renderCard({ actionType: 'FOUL', actionLabel: '파울', cardColor: undefined });
    await foul.user.click(screen.getByRole('button', { name: /조현우 선수로 기록/ }));
    expect(foul.onCommit).toHaveBeenCalledWith(expect.objectContaining({ type: 'FOUL', payload: {} }));
  });

  it('퇴장한 선수면 퇴장 확인을 먼저 하고 이어서 묻는다', async () => {
    const { user, onCommit } = renderCard({ sentOffParticipantIds: new Set(['p-cho']) });
    await user.click(screen.getByRole('button', { name: /조현우 선수로 기록/ }));
    await user.click(screen.getByRole('button', { name: '그래도 계속' }));
    expect(onCommit).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: /팀 파울에 넣기/ }));
    expect(onCommit).toHaveBeenCalledWith(expect.objectContaining({ payload: { card: 'YELLOW', teamFoul: true } }));
  });

  it('배정된 팀의 명단이 비어 있을 때 「명단 다시 불러오기」 버튼으로 즉시 재조회할 수 있다', async () => {
    const user = userEvent.setup();
    const onRefreshLineups = vi.fn();
    render(
      <ActionTargetPicker
        open
        actionLabel="골"
        actionType="GOAL"
        frozen={FROZEN}
        sides={[{ ...HOME, teamId: 't-home' }, { ...AWAY, teamId: 't-away' }]}
        lineups={[]}
        allowTeamOnly
        onRefreshLineups={onRefreshLineups}
        onCommit={vi.fn()}
        onCommitSubstitutions={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    const button = screen.getByRole('button', { name: '명단 다시 불러오기' });
    await user.click(button);
    expect(onRefreshLineups).toHaveBeenCalledTimes(1);
  });

  it('미배정(TBD) 사이드(teamId=null)에는 「명단 다시 불러오기」 버튼을 노출하지 않는다', () => {
    render(
      <ActionTargetPicker
        open
        actionLabel="골"
        actionType="GOAL"
        frozen={FROZEN}
        sides={SIDES}
        lineups={[]}
        allowTeamOnly
        onRefreshLineups={vi.fn()}
        onCommit={vi.fn()}
        onCommitSubstitutions={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    expect(screen.queryByRole('button', { name: '명단 다시 불러오기' })).not.toBeInTheDocument();
  });

  it('실제 명단은 있으나 교체 대상 필터로 후보가 0명인 경우에는 「명단 다시 불러오기」 버튼을 숨긴다', async () => {
    const user = userEvent.setup();
    const onRefreshLineups = vi.fn();
    render(
      <ActionTargetPicker
        open
        actionLabel="교체"
        actionType="SUBSTITUTION"
        frozen={FROZEN}
        sides={[HOME, AWAY]}
        lineups={[lineup(HOME, 'p-home-1', '김홈'), lineup(AWAY, 'p-away-1', '박원정')]}
        allowTeamOnly={false}
        onPitchParticipantIds={new Set(['p-home-1', 'p-away-1'])}
        onRefreshLineups={onRefreshLineups}
        onCommit={vi.fn()}
        onCommitSubstitutions={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    // 김홈을 나감으로 고르면 들어올 수 있는 선수가 0명이다.
    await user.click(within(screen.getByRole('group', { name: '나감' })).getByRole('button', { name: /김홈/ }));
    expect(within(screen.getByRole('group', { name: '들어옴' })).queryByRole('button')).toBeNull();
    expect(screen.queryByRole('button', { name: '명단 다시 불러오기' })).not.toBeInTheDocument();
  });
});

describe('ActionTargetPicker — 축구 파울의 페널티킥', () => {
  function renderFoul() {
    const onCommit = vi.fn();
    const onCommitPenalty = vi.fn();
    render(
      <ActionTargetPicker
        open
        actionLabel="파울"
        actionType="FOUL"
        frozen={FROZEN}
        sides={SIDES}
        lineups={SUB_LINEUPS}
        allowTeamOnly
        onPitchParticipantIds={SUB_ON_PITCH}
        onCommit={onCommit}
        onCommitSubstitutions={vi.fn()}
        onCommitPenalty={onCommitPenalty}
        onCancel={vi.fn()}
      />,
    );
    return { onCommit, onCommitPenalty };
  }

  it('프리킥이면 파울만 적는다', async () => {
    const { onCommit, onCommitPenalty } = renderFoul();
    await userEvent.click(screen.getByRole('button', { name: /정우진/ }));
    await userEvent.click(screen.getByRole('button', { name: '프리킥' }));
    expect(onCommit).toHaveBeenCalledWith(expect.objectContaining({ type: 'FOUL', participantId: 'p-out', sideId: 's-home', payload: {} }));
    expect(onCommitPenalty).not.toHaveBeenCalled();
  });

  it.each([
    ['성공', true, 2],
    ['실패', false, 1],
  ] as const)('페널티킥 %s 은 상대 키커를 싣고 성공일 때만 골을 함께 적는다', async (label, scored, count) => {
    const { onCommitPenalty } = renderFoul();
    await userEvent.click(screen.getByRole('button', { name: /정우진/ }));
    await userEvent.click(screen.getByRole('button', { name: '페널티킥' }));
    await userEvent.click(screen.getByRole('button', { name: label }));
    await userEvent.click(screen.getByRole('button', { name: /조현우/ }));

    const inputs = onCommitPenalty.mock.calls[0]![0];
    expect(inputs).toHaveLength(count);
    expect(inputs[0]).toMatchObject({ type: 'FOUL', sideId: 's-home', payload: { penaltyKick: true, kickerParticipantId: 'p-away', scored } });
    if (scored) expect(inputs[1]).toMatchObject({ type: 'GOAL', sideId: 's-away', participantId: 'p-away', payload: { penaltyKick: true } });
  });
});

describe('ActionTargetPicker — 골 선수 목록의 벤치 표시', () => {
  const lineups = [
    subLineup(HOME, [
      { id: 'b-bench', name: '이민호', started: false },
      { id: 'b-out', name: '박서준', started: true },
      { id: 'b-on', name: '정우진', started: true },
    ]),
  ];
  const renderList = (actionType: 'GOAL' | 'CARD') =>
    render(
      <ActionTargetPicker
        open
        actionLabel={actionType === 'GOAL' ? '골' : '옐로카드'}
        actionType={actionType}
        frozen={FROZEN}
        sides={SIDES}
        lineups={lineups}
        onPitchParticipantIds={new Set(['b-on'])}
        substitutedParticipantIds={new Set(['b-out'])}
        allowTeamOnly={false}
        onCommit={vi.fn()}
        onCommitSubstitutions={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
  const names = () => screen.getAllByRole('button', { name: /선수로 기록/ }).map((button) => button.getAttribute('aria-label'));

  it('골 목록은 뛰는 선수를 먼저 보이고, 벤치·교체 아웃 선수를 표시해 아래로 모은다', () => {
    renderList('GOAL');
    const [first, second, third] = names();
    expect(first).toMatch(/^정우진[^,]*선수로 기록$/);
    expect(second).toMatch(/이민호.*벤치/);
    expect(third).toMatch(/박서준.*교체 아웃/);
  });

  it('카드 목록은 벤치에서도 받을 수 있어 순서와 표시를 바꾸지 않는다', () => {
    renderList('CARD');
    expect(names().join(' ')).not.toMatch(/벤치|교체 아웃/);
    expect(names()[0]).toMatch(/이민호/);
  });
});
