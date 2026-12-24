import { randomUuid } from '@/lib/uuid';

/**
 * 끝난 뒤 손으로 적는 카드 목록에 "옐로 2장은 언제나 퇴장"을 지킨다(정본 §4). 두 번째 옐로가 생기면 레드를 붙이고,
 * 옐로가 2장 아래로 줄면 그 레드를 뗀다. 한 번에 받은 레드는 건드리지 않는다.
 */
export interface ResultCard {
  readonly id: string;
  readonly participantId: string;
  readonly card: 'YELLOW' | 'RED';
  readonly minute?: number;
  readonly period?: number;
  /** 경고 누적으로 붙은 레드. 화면에서만 쓰고 서버에는 보내지 않는다. */
  readonly accumulated?: boolean;
}

const LAST = Number.MAX_SAFE_INTEGER;

/** 이 선수의 옐로를 받은 순서대로. 시간을 모르면 뒤로 보내고, 같으면 적은 순서를 따른다. */
function yellowsOf<T extends ResultCard>(cards: readonly T[], participantId: string): T[] {
  return cards
    .filter((card) => card.card === 'YELLOW' && card.participantId === participantId)
    .map((card, index) => ({ card, index }))
    .sort(
      (a, b) =>
        (a.card.period ?? LAST) - (b.card.period ?? LAST) ||
        (a.card.minute ?? LAST) - (b.card.minute ?? LAST) ||
        a.index - b.index,
    )
    .map(({ card }) => card);
}

const redsOf = <T extends ResultCard>(cards: readonly T[], participantId: string): T[] =>
  cards.filter((card) => card.card === 'RED' && card.participantId === participantId);

const sameSpot = (a: ResultCard, b: ResultCard) => a.minute === b.minute && a.period === b.period;

/** 두 번째 옐로 자리에 붙는 레드. */
function sendOffFor<T extends ResultCard>(yellow: T, id: string): T {
  return { ...yellow, id, card: 'RED', accumulated: true };
}

function insertAfter<T>(cards: readonly T[], anchor: T, added: T): T[] {
  const at = cards.indexOf(anchor) + 1;
  return [...cards.slice(0, at), added, ...cards.slice(at)];
}

const playersOf = (cards: readonly ResultCard[]) => [
  ...new Set(cards.map((card) => card.participantId).filter((id) => id !== '')),
];

/** 저장돼 있던 카드를 연다 — 옐로 2장 선수의 레드를 누적 퇴장으로 표시하고, 빠져 있으면 채운다. */
export function openSendOffs<T extends ResultCard>(cards: readonly T[]): T[] {
  let next = [...cards];
  for (const participantId of playersOf(next)) {
    const second = yellowsOf(next, participantId)[1];
    if (second === undefined) continue;
    const reds = redsOf(next, participantId);
    const red = reds.find((card) => sameSpot(card, second)) ?? reds[0];
    if (red === undefined) {
      next = insertAfter(next, second, sendOffFor(second, randomUuid()));
      continue;
    }
    // 누적 퇴장은 두 번째 옐로 바로 뒤에 보여 준다.
    next = insertAfter(next.filter((card) => card !== red), second, { ...red, accumulated: true });
  }
  return next;
}

/** 카드를 고친 뒤 누적 퇴장을 맞춘다. */
export function reconcileSendOffs<T extends ResultCard>(previous: readonly T[], edited: readonly T[]): T[] {
  let next = [...edited];
  // 고치기 전의 선수도 함께 본다 — 옐로를 지우거나 다른 선수로 옮기면 그 선수의 퇴장이 남는다.
  for (const participantId of playersOf([...previous, ...edited])) {
    const second = yellowsOf(next, participantId)[1];
    const attached = redsOf(next, participantId).find((card) => card.accumulated);
    if (second === undefined) {
      if (attached !== undefined) next = next.filter((card) => card !== attached);
      continue;
    }
    if (attached === undefined) {
      if (redsOf(next, participantId).length > 0) continue;
      next = insertAfter(next, second, sendOffFor(second, randomUuid()));
      continue;
    }
    const previousSecond = yellowsOf(previous, participantId)[1];
    const previousRed = redsOf(previous, participantId).find((card) => card.accumulated);
    // 콘솔이 따로 적은 시각은 그대로 두고, 옐로와 같은 시각이던 레드만 옐로를 따라간다.
    const follows = previousSecond !== undefined && previousRed !== undefined && sameSpot(previousSecond, previousRed);
    const red = follows ? { ...sendOffFor(second, attached.id) } : attached;
    next = insertAfter(next.filter((card) => card !== attached), second, red);
  }
  return next;
}

/** 열었을 때 있던 카드를 알아보는 키. 다른 선수나 다른 종류로 바꾼 카드는 새로 적은 카드로 본다. */
const writtenKey = (card: ResultCard) => `${card.id}:${card.participantId}:${card.card}`;

export const writtenCardKeys = (cards: readonly ResultCard[]): ReadonlySet<string> => new Set(cards.map(writtenKey));

/**
 * 저장할 수 없는 카드와 이유. 이미 퇴장한 선수에게 카드를 더 적은 경우다. 열 때부터 있던 카드는 막지 않는다 —
 * 다른 기록을 고치려는 운영자를 붙잡지 않기 위해서다.
 */
export function sendOffProblems(cards: readonly ResultCard[], openedKeys: ReadonlySet<string>): ReadonlyMap<string, string> {
  const problems = new Map<string, string>();
  const isNew = (card: ResultCard) => !openedKeys.has(writtenKey(card));
  for (const participantId of playersOf(cards)) {
    const yellows = cards.filter((card) => card.participantId === participantId && card.card === 'YELLOW');
    const reds = redsOf(cards, participantId);
    const direct = reds.filter((card) => !card.accumulated);
    if (reds.some((card) => card.accumulated)) {
      const extraYellows = yellows.length > 2 ? yellows.filter(isNew).slice(-(yellows.length - 2)) : [];
      for (const card of [...extraYellows, ...direct.filter(isNew)]) {
        problems.set(card.id, '이미 옐로 2장으로 퇴장한 선수예요. 다른 선수를 골라 주세요.');
      }
      continue;
    }
    if (direct.length > 0 && yellows.length >= 2) {
      problems.set(
        yellows[yellows.length - 1].id,
        '이미 레드카드를 받은 선수예요. 옐로 2장으로 퇴장했다면 레드카드를 먼저 지워 주세요.',
      );
    }
    const extraReds = direct.length > 1 ? direct.filter(isNew).slice(-(direct.length - 1)) : [];
    for (const card of extraReds) {
      problems.set(card.id, '이미 레드카드를 받은 선수예요. 한 경기에 퇴장은 한 번이에요.');
    }
  }
  return problems;
}
