import { registrationIdsBlockedForGroup } from '@/lib/bracket-group-enrollment';
import type { V1AdminBracketFixture, V1AdminTournamentBracket } from '@/types/api';

export interface BracketNameSlot {
  label: string;
  count: number;
  /** 다른 조에 있어 이 이름에는 넣을 수 없는 신청. */
  blockedIds: ReadonlySet<string>;
  /** 여러 조에 적힌 이름. 팀은 한 조에만 있어 어떤 팀도 넣을 수 없다. */
  spansGroups: boolean;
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
  const found = new Map<string, { count: number; groupIds: Set<string> }>();
  for (const fixture of fixtures) {
    if (fixture.groupId === null || !groupIds.has(fixture.groupId)) continue;
    if (fixture.game?.state !== 'SCHEDULED' || fixture.game.hasOfficialResult) continue;
    const sides = [
      [fixture.homeRegistrationId, fixture.homeSlotId, fixture.homeDisplayLabel],
      [fixture.awayRegistrationId, fixture.awaySlotId, fixture.awayDisplayLabel],
    ] as const;
    for (const [registrationId, slotId, label] of sides) {
      if (registrationId !== null || slotId !== null || !label) continue;
      const name = found.get(label) ?? { count: 0, groupIds: new Set<string>() };
      name.count += 1;
      name.groupIds.add(fixture.groupId);
      found.set(label, name);
    }
  }
  return [...found]
    .map(([label, { count, groupIds: own }]) => ({
      label,
      count,
      blockedIds: new Set([...own].flatMap((groupId) => [...registrationIdsBlockedForGroup(groups, groupId)])),
      spansGroups: own.size > 1,
    }))
    .sort((a, b) => a.label.localeCompare(b.label, 'ko'));
}
