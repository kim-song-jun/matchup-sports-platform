function shuffle<T>(items: readonly T[], randomInt: (maxExclusive: number) => number): T[] {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const other = randomInt(index + 1); // [0, index]
    [copy[index], copy[other]] = [copy[other], copy[index]];
  }
  return copy;
}

/** 빈 자리와 미배치 팀을 각각 섞어 앞에서부터 짝짓는다 — 남는 쪽은 비워 두거나 배치하지 않는다. 난수는 서버가 주입한다. */
export function pickRandomAssignments(
  emptySlotIds: readonly string[],
  registrationIds: readonly string[],
  randomInt: (maxExclusive: number) => number,
): Array<{ slotId: string; registrationId: string }> {
  const slots = shuffle(emptySlotIds, randomInt);
  const registrations = shuffle(registrationIds, randomInt);
  return slots
    .slice(0, registrations.length)
    .map((slotId, index) => ({ slotId, registrationId: registrations[index] }));
}

export type GroupSlotCandidate = {
  id: string;
  groupId: string | null;
  registrationId: string | null;
  assignable?: boolean;
};

/**
 * 조가 여러 개면 조마다 채워진 팀 수의 차이를 최소화하면서 무작위로 배정한다.
 * 단일 그룹(녹아웃·단일 리그 등)은 `pickRandomAssignments` 와 동일하게 동작한다.
 */
export function pickBalancedGroupAssignments(
  slots: readonly GroupSlotCandidate[],
  registrationIds: readonly string[],
  randomInt: (maxExclusive: number) => number,
): Array<{ slotId: string; registrationId: string }> {
  const groupKeys = new Set(slots.map((slot) => slot.groupId).filter((id): id is string => id !== null));
  if (groupKeys.size <= 1) {
    const emptySlotIds = slots
      .filter((slot) => slot.registrationId === null && slot.assignable !== false)
      .map((slot) => slot.id);
    return pickRandomAssignments(emptySlotIds, registrationIds, randomInt);
  }

  const buckets = new Map<string, { filledCount: number; emptySlotIds: string[] }>();
  for (const slot of slots) {
    const key = slot.groupId ?? '__ungrouped__';
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { filledCount: 0, emptySlotIds: [] };
      buckets.set(key, bucket);
    }
    if (slot.registrationId !== null) bucket.filledCount += 1;
    else if (slot.assignable !== false) bucket.emptySlotIds.push(slot.id);
  }
  for (const bucket of buckets.values()) {
    bucket.emptySlotIds = shuffle(bucket.emptySlotIds, randomInt);
  }

  const registrations = shuffle(registrationIds, randomInt);
  const assignments: Array<{ slotId: string; registrationId: string }> = [];
  for (const registrationId of registrations) {
    const available = [...buckets.values()].filter((bucket) => bucket.emptySlotIds.length > 0);
    if (available.length === 0) break;
    const minFilled = Math.min(...available.map((bucket) => bucket.filledCount));
    const tied = available.filter((bucket) => bucket.filledCount === minFilled);
    const chosen = tied[randomInt(tied.length)];
    const slotId = chosen.emptySlotIds.pop()!;
    chosen.filledCount += 1;
    assignments.push({ slotId, registrationId });
  }
  return assignments;
}
