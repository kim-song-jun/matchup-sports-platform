/**
 * "한 경기에서 옐로 2장이면 언제나 퇴장"(정본 §4)을 결과의 선수별 카드 수에 적용하는 규칙.
 * 콘솔은 두 번째 옐로와 레드를 함께 기록하지만, 손으로 적는 결과와 레드 저장만 실패한 기록에는 레드가 빠질 수 있다.
 */
export interface CardCounts {
  readonly yellow: number;
  readonly red: number;
}

export const SEND_OFF_MISSING_CODE = 'RESULT_SEND_OFF_MISSING';
export const SEND_OFF_MISSING_MESSAGE =
  '옐로카드가 2장인 선수에게 퇴장이 빠져 있어요. 레드카드를 함께 적거나 옐로카드를 지워 주세요.';

export function lacksSendOff(cards: CardCounts): boolean {
  return cards.yellow >= 2 && cards.red === 0;
}

/** 이벤트에서 센 카드에 빠진 퇴장을 채운다. */
export function withSendOff(cards: CardCounts): { yellow: number; red: number } {
  return { yellow: cards.yellow, red: lacksSendOff(cards) ? 1 : cards.red };
}

export const SEND_OFF_DUPLICATED_CODE = 'RESULT_SEND_OFF_DUPLICATED';
export const SEND_OFF_DUPLICATED_MESSAGE = '레드카드가 2장인 선수가 있어요. 한 경기에 퇴장은 한 번이니 하나를 지워 주세요.';

/** 이미 퇴장한 선수에게 이 색 카드를 더 적으려는가. 첫 옐로는 퇴장 뒤에 늦게 적는 경우가 있어 받는다. */
export function isCardAfterSendOff(held: CardCounts, color: 'YELLOW' | 'RED'): boolean {
  if (color === 'RED') return held.red > 0;
  return held.yellow >= 2 || (held.yellow === 1 && held.red > 0);
}
