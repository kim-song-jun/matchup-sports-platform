import {
  countActiveSubstitutions,
  deriveAppearedParticipantIds,
  deriveOnPitchParticipantIds,
  validateSubstitution,
  type SubstitutionParticipant,
  type SubstitutionPriorEvent,
} from './substitution';

function participant(
  id: string,
  sideId: string,
  started: boolean,
  placement: { position?: string | null; positionX?: number | null; positionY?: number | null } = {},
): SubstitutionParticipant {
  return {
    id,
    sideId,
    started,
    position: placement.position ?? null,
    positionX: placement.positionX ?? null,
    positionY: placement.positionY ?? null,
  };
}

function subEvent(
  id: string,
  sequence: number,
  sideId: string,
  inParticipantId: string,
  outParticipantId: string,
  reversesEventId: string | null = null,
): SubstitutionPriorEvent {
  return {
    id,
    sequence,
    type: 'SUBSTITUTION',
    sideId,
    participantId: inParticipantId,
    reversesEventId,
    payload: { outParticipantId },
  };
}

describe('deriveOnPitchParticipantIds', () => {
  it('starts from `started` participants when there are no events yet', () => {
    const participants = [
      participant('p1', 'side-home', true),
      participant('p2', 'side-home', false),
    ];
    expect(deriveOnPitchParticipantIds(participants, [])).toEqual(new Set(['p1']));
  });

  it('folds a substitution: outgoing leaves, incoming joins', () => {
    const participants = [
      participant('p1', 'side-home', true),
      participant('p2', 'side-home', false),
    ];
    const onPitch = deriveOnPitchParticipantIds(participants, [subEvent('e1', 1, 'side-home', 'p2', 'p1')]);
    expect(onPitch.has('p1')).toBe(false);
    expect(onPitch.has('p2')).toBe(true);
  });

  it('applies events in sequence order, not array order — rolling subs can send a player back on', () => {
    const participants = [
      participant('p1', 'side-home', true),
      participant('p2', 'side-home', false),
    ];
    // Chronologically: p1 out/p2 in (seq 1), then p2 out/p1 in (seq 2) — net
    // result is p1 back on, p2 back off. Passed in REVERSE array order to
    // prove the fold sorts by `sequence` itself rather than trusting the
    // caller's array order.
    const events = [subEvent('e2', 2, 'side-home', 'p1', 'p2'), subEvent('e1', 1, 'side-home', 'p2', 'p1')];
    const onPitch = deriveOnPitchParticipantIds(participants, events);
    expect(onPitch.has('p1')).toBe(true);
    expect(onPitch.has('p2')).toBe(false);
  });

  it('ignores a reversed SUBSTITUTION event entirely — reversal restores prior on-pitch state with no special-casing', () => {
    const participants = [
      participant('p1', 'side-home', true),
      participant('p2', 'side-home', false),
    ];
    const events: SubstitutionPriorEvent[] = [
      subEvent('e1', 1, 'side-home', 'p2', 'p1'),
      {
        id: 'e2',
        sequence: 2,
        type: 'CORRECTION',
        sideId: 'side-home',
        participantId: 'p1',
        reversesEventId: 'e1',
        payload: { reason: 'misclick' },
      },
    ];
    const onPitch = deriveOnPitchParticipantIds(participants, events);
    expect(onPitch.has('p1')).toBe(true);
    expect(onPitch.has('p2')).toBe(false);
  });

  it('ignores non-SUBSTITUTION events', () => {
    const participants = [participant('p1', 'side-home', true)];
    const events: SubstitutionPriorEvent[] = [
      { id: 'e1', sequence: 1, type: 'GOAL', sideId: 'side-home', participantId: 'p1', reversesEventId: null, payload: {} },
    ];
    expect(deriveOnPitchParticipantIds(participants, events)).toEqual(new Set(['p1']));
  });
});

describe('deriveAppearedParticipantIds', () => {
  it('counts starters and excludes a bench player who never came on', () => {
    const participants = [
      participant('starter', 'side-home', true),
      participant('unused-bench', 'side-home', false),
    ];
    expect(deriveAppearedParticipantIds(participants, [])).toEqual(new Set(['starter']));
  });

  it('counts a substitute who came on', () => {
    const participants = [
      participant('starter', 'side-home', true),
      participant('sub', 'side-home', false),
    ];
    const appeared = deriveAppearedParticipantIds(participants, [
      subEvent('e1', 1, 'side-home', 'sub', 'starter'),
    ]);
    expect(appeared).toEqual(new Set(['starter', 'sub']));
  });

  it('keeps a substituted-off starter — going off does not un-play the match', () => {
    // The contrast with deriveOnPitchParticipantIds is the whole point: there
    // the starter is removed, here they stay.
    const participants = [
      participant('starter', 'side-home', true),
      participant('sub', 'side-home', false),
    ];
    const events = [subEvent('e1', 1, 'side-home', 'sub', 'starter')];
    expect(deriveOnPitchParticipantIds(participants, events).has('starter')).toBe(false);
    expect(deriveAppearedParticipantIds(participants, events).has('starter')).toBe(true);
  });

  it('does not count a substitute whose substitution was reversed', () => {
    const participants = [
      participant('starter', 'side-home', true),
      participant('sub', 'side-home', false),
    ];
    const appeared = deriveAppearedParticipantIds(participants, [
      subEvent('e1', 1, 'side-home', 'sub', 'starter'),
      subEvent('e2', 2, 'side-home', 'starter', 'sub', 'e1'),
    ]);
    expect(appeared).toEqual(new Set(['starter']));
  });

  it('counts a rolling substitute who came on, went off, and came on again', () => {
    const participants = [
      participant('starter', 'side-home', true),
      participant('sub', 'side-home', false),
    ];
    const appeared = deriveAppearedParticipantIds(participants, [
      subEvent('e1', 1, 'side-home', 'sub', 'starter'),
      subEvent('e2', 2, 'side-home', 'starter', 'sub'),
    ]);
    expect(appeared).toEqual(new Set(['starter', 'sub']));
  });

  it('ignores non-SUBSTITUTION events — a bench player named on a GOAL is not folded in here', () => {
    // The stat-map union that covers this case lives in
    // `GamesService#deriveTournamentRevision`, deliberately not in this pure
    // fold, which answers only "who was fielded".
    const participants = [
      participant('starter', 'side-home', true),
      participant('bench', 'side-home', false),
    ];
    const events: SubstitutionPriorEvent[] = [
      { id: 'e1', sequence: 1, type: 'GOAL', sideId: 'side-home', participantId: 'bench', reversesEventId: null, payload: {} },
    ];
    expect(deriveAppearedParticipantIds(participants, events)).toEqual(new Set(['starter']));
  });
});

describe('countActiveSubstitutions', () => {
  it('counts only non-reversed SUBSTITUTION events for the given side', () => {
    const events: SubstitutionPriorEvent[] = [
      subEvent('e1', 1, 'side-home', 'p2', 'p1'),
      subEvent('e2', 2, 'side-away', 'p4', 'p3'),
      subEvent('e3', 3, 'side-home', 'p5', 'p2', null),
      {
        id: 'e4',
        sequence: 4,
        type: 'CORRECTION',
        sideId: 'side-home',
        participantId: null,
        reversesEventId: 'e3',
        payload: {},
      },
    ];
    expect(countActiveSubstitutions('side-home', events)).toBe(1);
    expect(countActiveSubstitutions('side-away', events)).toBe(1);
  });
});

describe('validateSubstitution', () => {
  const participants: SubstitutionParticipant[] = [
    participant('out-1', 'side-home', true, { position: 'FW', positionX: 50, positionY: 80 }),
    participant('in-1', 'side-home', false),
    participant('away-1', 'side-away', true),
  ];

  it('accepts a valid substitution and returns the outgoing participant\'s pitch placement', () => {
    const result = validateSubstitution({
      sideId: 'side-home',
      inParticipantId: 'in-1',
      outParticipantId: 'out-1',
      participants,
      priorEvents: [],
      substitutionMode: 'limited',
      maxSubstitutions: null,
    });
    expect(result).toEqual({ position: 'FW', positionX: 50, positionY: 80 });
  });

  it('rejects the same participant as both in and out', () => {
    expect(() =>
      validateSubstitution({
        sideId: 'side-home',
        inParticipantId: 'out-1',
        outParticipantId: 'out-1',
        participants,
        priorEvents: [],
        // Task 166 이후 'rolling' 은 교체 기록 자체를 거부하므로, **다른 불변식**을
        // 재는 이 케이스들은 'limited' + 무제한(null)으로 바꾼다 — 원래 의도(cap 이
        // 방해하지 않는 상태에서 그 검사만 본다)는 그대로다.
        substitutionMode: 'limited',
        maxSubstitutions: null,
      }),
    ).toThrow(expect.objectContaining({ code: 'SUBSTITUTION_INVALID' }));
  });

  it('rejects an incoming participant from the other side', () => {
    expect(() =>
      validateSubstitution({
        sideId: 'side-home',
        inParticipantId: 'away-1',
        outParticipantId: 'out-1',
        participants,
        priorEvents: [],
        // Task 166 이후 'rolling' 은 교체 기록 자체를 거부하므로, **다른 불변식**을
        // 재는 이 케이스들은 'limited' + 무제한(null)으로 바꾼다 — 원래 의도(cap 이
        // 방해하지 않는 상태에서 그 검사만 본다)는 그대로다.
        substitutionMode: 'limited',
        maxSubstitutions: null,
      }),
    ).toThrow(expect.objectContaining({ code: 'PARTICIPANT_SIDE_MISMATCH' }));
  });

  it('rejects an outgoing participant who is not currently on the pitch', () => {
    expect(() =>
      validateSubstitution({
        sideId: 'side-home',
        inParticipantId: 'out-1', // on pitch, so this would be "in" a player already on
        outParticipantId: 'in-1', // never started, not on pitch
        participants,
        priorEvents: [],
        // Task 166 이후 'rolling' 은 교체 기록 자체를 거부하므로, **다른 불변식**을
        // 재는 이 케이스들은 'limited' + 무제한(null)으로 바꾼다 — 원래 의도(cap 이
        // 방해하지 않는 상태에서 그 검사만 본다)는 그대로다.
        substitutionMode: 'limited',
        maxSubstitutions: null,
      }),
    ).toThrow(expect.objectContaining({ code: 'SUBSTITUTION_OUT_NOT_ON_PITCH' }));
  });

  // 선후발이 없어 명단 전원이 뛰는 중으로 시작한다 — 아직 교체에 안 쓴 선수는 들어올 수 있어야 한다.
  describe('전원이 뛰는 중인 명단 (선후발 없음)', () => {
    const roster: SubstitutionParticipant[] = ['a', 'b', 'c', 'd'].map((id) => participant(id, 'side-home', true));
    const run = (inParticipantId: string, outParticipantId: string, priorEvents: SubstitutionPriorEvent[] = []) =>
      validateSubstitution({
        sideId: 'side-home',
        inParticipantId,
        outParticipantId,
        participants: roster,
        priorEvents,
        substitutionMode: 'limited',
        maxSubstitutions: 3,
      });
    const redCard: SubstitutionPriorEvent = {
      id: 'r1', sequence: 1, type: 'CARD', sideId: 'side-home', participantId: 'c', reversesEventId: null, payload: { card: 'RED' },
    };

    it('교체에 안 쓴 선수는 들어올 수 있다', () => {
      expect(() => run('b', 'a')).not.toThrow();
      expect(() => run('c', 'b', [subEvent('e1', 1, 'side-home', 'b', 'a')])).not.toThrow();
    });

    it('이미 나갔거나 들어온 선수는 다시 들어올 수 없다', () => {
      const prior = [subEvent('e1', 1, 'side-home', 'b', 'a')];
      expect(() => run('a', 'c', prior)).toThrow(expect.objectContaining({ code: 'SUBSTITUTION_IN_ALREADY_ON_PITCH' }));
      expect(() => run('b', 'c', prior)).toThrow(expect.objectContaining({ code: 'SUBSTITUTION_IN_ALREADY_ON_PITCH' }));
    });

    it('되돌린 교체의 선수는 다시 고를 수 있다', () => {
      const prior = [
        subEvent('e1', 1, 'side-home', 'b', 'a'),
        { ...subEvent('e2', 2, 'side-home', 'b', 'a', 'e1'), type: 'EVENT_REVERSAL' },
      ];
      expect(() => run('b', 'a', prior)).not.toThrow();
    });

    it('퇴장한 선수는 들어올 수 없고, 레드를 되돌리면 들어올 수 있다', () => {
      expect(() => run('c', 'a', [redCard])).toThrow(expect.objectContaining({ code: 'SUBSTITUTION_INVALID' }));
      expect(() => run('c', 'a', [redCard, { ...redCard, id: 'r2', sequence: 2, type: 'EVENT_REVERSAL', payload: {}, reversesEventId: 'r1' }])).not.toThrow();
    });

    it('퇴장한 선수는 교체로 내보낼 수 없고(자리를 채울 수 없다), 레드를 되돌리면 내보낼 수 있다', () => {
      expect(() => run('a', 'c', [redCard])).toThrow(
        expect.objectContaining({ code: 'SUBSTITUTION_INVALID', message: '퇴장한 선수는 교체할 수 없어요' }),
      );
      expect(() => run('a', 'c', [redCard, { ...redCard, id: 'r2', sequence: 2, type: 'EVENT_REVERSAL', payload: {}, reversesEventId: 'r1' }])).not.toThrow();
    });
  });

  it('enforces maxSubstitutions when limited', () => {
    // e1 로 in-1 이 들어왔으니 다음 "out" 으로 쓰고, "in" 은 아직 안 쓴 선수로 횟수만 잰다.
    const priorEvents = [subEvent('e1', 1, 'side-home', 'in-1', 'out-1')];
    expect(() =>
      validateSubstitution({
        sideId: 'side-home',
        inParticipantId: 'unused-1',
        outParticipantId: 'in-1',
        participants: [...participants, participant('unused-1', 'side-home', false)],
        priorEvents,
        substitutionMode: 'limited',
        maxSubstitutions: 1,
      }),
    ).toThrow(expect.objectContaining({ code: 'SUBSTITUTION_LIMIT_REACHED' }));
  });

  it('롤링 종목은 교체를 기록하지 않는다 — SUBSTITUTION_NOT_TRACKED (Task 166)', () => {
    // 정본 §3: 롤링 종목은 교체 기록이 없다. 선수가 경기 내내 자유롭게 드나들어
    // "교체 이벤트" 라는 개념 자체가 성립하지 않는다.
    expect(() =>
      validateSubstitution({
        sideId: 'side-home',
        inParticipantId: 'in-1',
        outParticipantId: 'out-1',
        participants,
        priorEvents: [],
        substitutionMode: 'rolling',
        maxSubstitutions: null,
      }),
    ).toThrow(expect.objectContaining({ code: 'SUBSTITUTION_NOT_TRACKED' }));
  });

  it('롤링 거부는 다른 어떤 검사보다 먼저다 — 입력이 그 검사들에도 걸리는 경우로 잰다', () => {
    // 순서가 뒤집히면 운영자가 "선수를 잘못 골랐다" 로 읽고 다른 조합을 계속 시도한다.
    // 같은 선수를 in/out 으로 넣어 SUBSTITUTION_INVALID 에도 걸리는 입력을 준다 —
    // 그런데도 NOT_TRACKED 가 나와야 한다.
    expect(() =>
      validateSubstitution({
        sideId: 'side-home',
        inParticipantId: 'out-1',
        outParticipantId: 'out-1',
        participants,
        priorEvents: [],
        substitutionMode: 'rolling',
        maxSubstitutions: null,
      }),
    ).toThrow(expect.objectContaining({ code: 'SUBSTITUTION_NOT_TRACKED' }));
  });

  it('제한 교체 종목은 기존 동작 그대로다 — cap 안에서는 통과한다 (회귀)', () => {
    const priorEvents = [subEvent('e1', 1, 'side-home', 'in-1', 'out-1')];
    expect(() =>
      validateSubstitution({
        sideId: 'side-home',
        inParticipantId: 'unused-1',
        outParticipantId: 'in-1',
        participants: [...participants, participant('unused-1', 'side-home', false)],
        priorEvents,
        substitutionMode: 'limited',
        maxSubstitutions: 5,
      }),
    ).not.toThrow();
  });

  it('allows a substitution under the cap and does not enforce it when maxSubstitutions is null', () => {
    expect(() =>
      validateSubstitution({
        sideId: 'side-home',
        inParticipantId: 'in-1',
        outParticipantId: 'out-1',
        participants,
        priorEvents: [],
        substitutionMode: 'limited',
        maxSubstitutions: null,
      }),
    ).not.toThrow();
  });
});

describe('선발·후보를 나눈 경기', () => {
  const player = (id: string, started: boolean) => ({ id, sideId: 'home', lineupId: 'l1', started, position: null, positionX: null, positionY: null });
  const input = (participants: ReturnType<typeof player>[]) => ({
    sideId: 'home', inParticipantId: 'b', outParticipantId: 'a', participants, priorEvents: [],
    substitutionMode: 'limited' as const, maxSubstitutions: null,
  });

  it('지금 뛰는 선수는 다시 들어올 수 없다', () => {
    expect(() => validateSubstitution(input([player('a', true), player('b', true), player('c', false)]))).toThrow('이미 뛰고 있는 선수예요');
  });

  it('후보는 들어올 수 있고, 후보를 나누지 않은 명단은 전처럼 받는다', () => {
    expect(() => validateSubstitution(input([player('a', true), player('b', false)]))).not.toThrow();
    expect(() => validateSubstitution(input([player('a', true), player('b', true)]))).not.toThrow();
  });
});

describe('선발·후보를 나누는 경기(starterLimit)', () => {
  const player = (id: string, started = true) => ({ id, sideId: 'home', lineupId: 'l1', started, position: null, positionX: null, positionY: null });
  const attempt = (participants: ReturnType<typeof player>[], starterLimit: number | null) => () =>
    validateSubstitution({
      sideId: 'home', inParticipantId: 'b', outParticipantId: 'a', participants, priorEvents: [],
      substitutionMode: 'limited', maxSubstitutions: null, starterLimit,
    });

  it('후보가 없는 팀은 뛰는 선수끼리 바꿀 수 없다', () => {
    expect(attempt([player('a'), player('b')], 2)).toThrow('이미 뛰고 있는 선수예요');
  });

  it('선발을 안 고른 팀은 선발부터 정하라고 알려 준다', () => {
    expect(attempt([player('a'), player('b'), player('c')], 2)).toThrow('선발을 먼저 정해야 교체할 수 있어요');
  });

  it('후보는 들어올 수 있다', () => {
    expect(attempt([player('a'), player('b', false)], 2)).not.toThrow();
  });

  it('선발을 나누지 않는 경기는 전처럼 받는다', () => {
    expect(attempt([player('a'), player('b')], null)).not.toThrow();
  });
});

describe('교체 기회 제한', () => {
  const players = ['a', 'b', 'c', 'd'].map((id) => ({ id, sideId: 'home', lineupId: 'l1', started: id < 'c', position: null, positionX: null, positionY: null }));
  const prior = (duringBreak: boolean) => [{
    id: 'e1', sequence: 1, type: 'SUBSTITUTION', sideId: 'home', participantId: 'c', reversesEventId: null,
    payload: { outParticipantId: 'a', ...(duringBreak ? { duringBreak: true } : {}) }, period: 1, clockMs: 1000,
  }];
  const attempt = (at: { period: number; clockMs: number; duringBreak: boolean }, earlierAtBreak = false, halftimeSubstitutionFree = true) => () =>
    validateSubstitution({
      sideId: 'home', inParticipantId: 'd', outParticipantId: 'b', participants: players, priorEvents: prior(earlierAtBreak),
      substitutionMode: 'limited', maxSubstitutions: null, starterLimit: 2,
      maxSubstitutionWindows: 1, halftimeSubstitutionFree, at,
    });

  it('같은 시점에 함께 바꾸면 기회 1번이다', () => {
    expect(attempt({ period: 1, clockMs: 1000, duringBreak: false })).not.toThrow();
  });

  it('기회를 다 쓰면 다른 시점의 교체는 거절한다', () => {
    expect(attempt({ period: 1, clockMs: 2000, duringBreak: false })).toThrow('교체 기회가 1번');
  });

  it('하프타임 교체는 빼기로 하면 기회를 쓰지도, 막히지도 않는다', () => {
    expect(attempt({ period: 1, clockMs: 2000, duringBreak: true })).not.toThrow();
    expect(attempt({ period: 2, clockMs: 2000, duringBreak: false }, true)).not.toThrow();
  });

  it('빼지 않기로 하면 하프타임 교체도 기회로 센다', () => {
    expect(attempt({ period: 1, clockMs: 2000, duringBreak: true }, false, false)).toThrow('교체 기회');
  });
});
