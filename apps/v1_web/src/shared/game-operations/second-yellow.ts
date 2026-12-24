import type { QueuedGameEvent } from '@/lib/game-operations-queue';
import type { GameEventRecord } from '@/types/game-operations';
import type { EventCaptureCommitInput } from './action-target-picker';

/**
 * 이 선수가 이 경기에서 받은 카드 색. 서버 확정 이벤트(취소된 것 제외)와 아직 서버에 닿지 않은 큐 항목을 함께 센다 —
 * 연달아 눌러 앞 카드가 아직 큐에 있을 때도 놓치지 않기 위해서다. `failed` 도 센다:
 * "다시 시도"가 성공하면 그대로 기록되는 항목이라 세지 않으면 재시도 뒤 옐로 2장·레드 0이 된다.
 * `acked` 항목과 응답만 잃어 이미 이벤트 목록에 있는 항목은 다시 세지 않는다.
 */
function cardColorsOf(events: readonly GameEventRecord[], queueItems: readonly QueuedGameEvent[], participantId: string): string[] {
  const reversedIds = new Set(
    events.map((event) => event.reversesEventId).filter((id): id is string => id !== null && id !== undefined),
  );
  const recordedClientEventIds = new Set(events.map((event) => event.clientEventId));
  return [
    ...events
      .filter((event) => event.type === 'CARD' && event.participantId === participantId && !reversedIds.has(event.id))
      .map((event) => String(event.payload.card)),
    ...queueItems
      .filter(
        (item) =>
          item.status !== 'acked' &&
          !recordedClientEventIds.has(item.clientEventId) &&
          item.event.type === 'CARD' &&
          item.event.participantId === participantId,
      )
      .map((item) => String(item.event.payload.card)),
  ];
}

/** 지금 기록하려는 옐로가 이 경기에서 그 선수의 두 번째 옐로이고 레드는 아직 없는가. */
export function isSecondYellowWithoutRed(
  events: readonly GameEventRecord[],
  queueItems: readonly QueuedGameEvent[],
  input: EventCaptureCommitInput,
): boolean {
  if (input.type !== 'CARD' || input.payload.card !== 'YELLOW' || input.participantId === undefined) return false;
  const cardColors = cardColorsOf(events, queueItems, input.participantId);
  return cardColors.filter((color) => color === 'YELLOW').length === 1 && !cardColors.includes('RED');
}

/**
 * 이 선수에게 옐로를 더 주면 퇴장인가 — 레드 없이 이미 받은 옐로 장수를 돌려주고, 첫 옐로이거나 이미 레드가 있으면 null.
 * 1이면 지금 옐로가 두 번째(옐로와 레드를 함께 기록), 2 이상이면 퇴장이 빠진 기록이라 레드만 남긴다.
 */
export function yellowsHeldBeforeSendOff(
  events: readonly GameEventRecord[],
  queueItems: readonly QueuedGameEvent[],
  participantId: string,
): number | null {
  const cardColors = cardColorsOf(events, queueItems, participantId);
  const yellows = cardColors.filter((color) => color === 'YELLOW').length;
  return yellows === 0 || cardColors.includes('RED') ? null : yellows;
}

/** 이 선수의 레드가 이미 있는가(보내는 중인 것 포함). */
export function hasRedCard(events: readonly GameEventRecord[], queueItems: readonly QueuedGameEvent[], participantId: string): boolean {
  return cardColorsOf(events, queueItems, participantId).includes('RED');
}

/**
 * 이미 퇴장한 선수라 이 색 카드를 더 받지 않는가. 레드를 더 받으면 퇴장 한 번에 출전정지가 두 번 쌓이고, 옐로를 더 받으면
 * 나중에 퇴장을 취소했을 때 퇴장 없는 옐로 2장이 남는다. 한 번에 퇴장한 선수의 첫 옐로는 늦게 적는 경우가 있어 받는다.
 * 서버도 같은 기준으로 거절한다(`CARD_PLAYER_SENT_OFF`).
 */
export function isCardAfterSendOff(
  events: readonly GameEventRecord[],
  queueItems: readonly QueuedGameEvent[],
  participantId: string,
  color: 'YELLOW' | 'RED',
): boolean {
  const cardColors = cardColorsOf(events, queueItems, participantId);
  return cardColors.includes('RED') && (color === 'RED' || cardColors.includes('YELLOW'));
}

/** 이 선수가 이미 옐로 2장이라 지금 기록하는 레드가 경고 누적 퇴장인가 — 이 레드는 팀 파울로 세지 않으므로 묻지 않는다. */
export function hasTwoYellows(
  events: readonly GameEventRecord[],
  queueItems: readonly QueuedGameEvent[],
  participantId: string,
): boolean {
  return cardColorsOf(events, queueItems, participantId).filter((color) => color === 'YELLOW').length >= 2;
}

/** 이미 기록된 레드가 경고 누적 퇴장인가 — 먼저 기록된, 취소되지 않은 옐로가 2장 이상이다(`deriveFoulCounts` 와 같은 기준). */
export function isAccumulatedRed(events: readonly GameEventRecord[], event: GameEventRecord): boolean {
  if (event.type !== 'CARD' || event.payload.card !== 'RED' || event.participantId === null) return false;
  return hasTwoYellows(
    events.filter((item) => item.type !== 'CARD' || item.sequence < event.sequence),
    [],
    event.participantId,
  );
}

/**
 * 이 카드를 취소할 때 함께 취소해야 하는 카드까지, 되돌릴 순서(나중 기록 먼저)로 돌려준다. 옐로 2장이면 언제나 퇴장이라
 * 경고 누적 레드와 그 근거 옐로는 따로 남지 않는다. 퇴장을 취소하면 옐로는 첫 장만 남고, 옐로 하나를 취소해도 2장 이상
 * 남으면 레드는 그대로 유효하다.
 */
export function cardsCancelledTogether(events: readonly GameEventRecord[], event: GameEventRecord): readonly GameEventRecord[] {
  if (event.type !== 'CARD' || event.participantId === null) return [event];
  const cards = activeCardsOf(events, event.participantId);
  const yellowsBefore = (red: GameEventRecord) =>
    cards.filter((card) => card.payload.card === 'YELLOW' && card.sequence < red.sequence);
  if (event.payload.card === 'RED') {
    const yellows = cards.filter((card) => card.payload.card === 'YELLOW');
    return yellows.length >= 2 ? [event, ...yellows.slice(1).reverse()] : [event];
  }
  const red = cards.find(
    (card) => card.payload.card === 'RED' && card.sequence > event.sequence && yellowsBefore(card).length === 2,
  );
  return red === undefined ? [event] : [red, event];
}

/** 이 선수의 취소되지 않은 카드, 기록 순서대로. */
export function activeCardsOf(events: readonly GameEventRecord[], participantId: string): GameEventRecord[] {
  const reversedIds = new Set(events.map((event) => event.reversesEventId));
  return events
    .filter((event) => event.type === 'CARD' && event.participantId === participantId && !reversedIds.has(event.id))
    .sort((left, right) => left.sequence - right.sequence);
}
