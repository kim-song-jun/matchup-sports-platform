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
