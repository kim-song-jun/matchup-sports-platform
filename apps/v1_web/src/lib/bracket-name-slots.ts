import type { V1AdminBracketFixture, V1AdminTournamentBracket } from '@/types/api';

export interface BracketNameSlot {
  label: string;
  count: number;
}

/**
 * 팀도 자리도 없이 임시 이름만 적힌 칸을 이름별로 센다.
 * 서버 `fixtures/assign-labels` 와 같은 조건(조별·리그의 시작 전 경기)이다.
 */
export function listBracketNameSlots(
  fixtures: readonly V1AdminBracketFixture[],
  groups: V1AdminTournamentBracket['groups'],
): BracketNameSlot[] {
  const groupIds = new Set(groups.filter((group) => group.phase === 'group').map((group) => group.id));
  const counts = new Map<string, number>();
  for (const fixture of fixtures) {
    if (fixture.groupId === null || !groupIds.has(fixture.groupId)) continue;
    if (fixture.game?.state !== 'SCHEDULED' || fixture.game.hasOfficialResult) continue;
    const sides = [
      [fixture.homeRegistrationId, fixture.homeSlotId, fixture.homeDisplayLabel],
      [fixture.awayRegistrationId, fixture.awaySlotId, fixture.awayDisplayLabel],
    ] as const;
    for (const [registrationId, slotId, label] of sides) {
      if (registrationId === null && slotId === null && label) counts.set(label, (counts.get(label) ?? 0) + 1);
    }
  }
  return [...counts].map(([label, count]) => ({ label, count })).sort((a, b) => a.label.localeCompare(b.label, 'ko'));
}
