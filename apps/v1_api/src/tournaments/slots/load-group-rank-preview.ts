// apps/v1_api/src/tournaments/slots/load-group-rank-preview.ts
import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { validateCompetitionConfig } from '../competition-config/competition-config';
import { withTournamentTieBreakOrder } from '../competition-config/tournament-tie-break-order';
import { loadStageTieBreakOrders, stageTieBreakOverride, withStageTieBreakOrder } from '../competition-config/stage-tie-break-order';
import { resolveTournamentFixtureOfficialScore } from '../tournament-fixture-official-result';
import { findTournamentOnSurface, TOURNAMENT_KINDS } from '../tournament-surface-lookup';
import {
  hasSettledResults,
  resolveGroupRank,
  summarizeGroupStanding,
  type GroupRankInput,
  type GroupRankSource,
  type GroupStandingSummary,
  type StoredRankRule,
} from './group-rank-preview';
import { tournamentSlotLabel } from './tournament-slot-label';

export type GroupRankPreviewRow = {
  slotId: string;
  groupId: string | null;
  bracketTrack: string;
  position: number;
  sourceGroupId: string;
  label: string;
  state: 'ready' | 'tied' | 'group_incomplete';
  candidateRegistrationId: string | null;
  candidateTeamName: string | null;
  tiedRegistrationIds: string[];
  currentRegistrationId: string | null;
};

export type GroupRankPreview = {
  rows: GroupRankPreviewRow[];
  /** slotId → 그 자리가 순위를 가져오는 조의 소속 팀. 채우기의 override 검증에만 쓴다. */
  groupMembers: Map<string, ReadonlySet<string>>;
};

export async function loadGroupRankPreview(
  client: Prisma.TransactionClient,
  tournamentId: string,
): Promise<GroupRankPreview> {
  const slots = await client.v1TournamentSlot.findMany({
    where: { tournamentId, kind: 'GROUP_RANK', sourceGroupId: { not: null } },
    select: {
      id: true,
      position: true,
      registrationId: true,
      sourceGroupId: true,
      groupId: true,
      group: { select: { id: true, name: true, phase: true, bracketTrack: true } },
      sourceGroup: { select: { name: true, sortOrder: true } },
    },
  });
  // where 가 sourceGroupId 를 보장하지만 타입은 nullable 이라 좁혀 둔다.
  const rankSlots = slots.flatMap((slot) =>
    slot.sourceGroupId !== null && slot.sourceGroup !== null
      ? [{ ...slot, sourceGroupId: slot.sourceGroupId, sourceGroup: slot.sourceGroup }]
      : [],
  );
  if (rankSlots.length === 0) return { rows: [], groupMembers: new Map() };

  const sourceGroupIds = [...new Set(rankSlots.map((slot) => slot.sourceGroupId))];
  const sourceByGroup = await loadGroupRankSources(client, tournamentId, sourceGroupIds);

  const ordered = [...rankSlots].sort(
    (left, right) => left.sourceGroup.sortOrder - right.sourceGroup.sortOrder || left.position - right.position,
  );
  const groupMembers = new Map<string, ReadonlySet<string>>();
  const rows = ordered.map((slot): GroupRankPreviewRow => {
    const source = sourceByGroup.get(slot.sourceGroupId)!;
    groupMembers.set(slot.id, new Set(source.registrationIds));
    const resolution = resolveGroupRank(source, slot.position);
    const candidate = resolution.state === 'ready' ? resolution.registrationId : null;
    return {
      slotId: slot.id,
      groupId: slot.groupId,
      bracketTrack: slot.group?.bracketTrack ?? 'overall',
      position: slot.position,
      sourceGroupId: slot.sourceGroupId,
      label: tournamentSlotLabel({
        kind: 'GROUP_RANK',
        position: slot.position,
        groupName: slot.group?.name ?? null,
        groupPhase: slot.group?.phase ?? null,
        sourceGroupName: slot.sourceGroup.name,
      }),
      state: resolution.state,
      candidateRegistrationId: candidate,
      candidateTeamName: candidate === null ? null : (source.teamNameById.get(candidate) ?? null),
      tiedRegistrationIds: resolution.state === 'tied' ? resolution.tiedRegistrationIds : [],
      currentRegistrationId: slot.registrationId,
    };
  });
  return { rows, groupMembers };
}

type LoadedGroupRankSource = GroupRankSource & { teamNameById: ReadonlyMap<string, string> };
type LoadedGroupRankInput = GroupRankInput & { teamNameById: ReadonlyMap<string, string> };

/** The tournament's stored-standings rule. Called only for a settled group, which is the only case that loads it. */
async function loadStoredRankRule(client: Prisma.TransactionClient, tournamentId: string): Promise<StoredRankRule> {
  const tournament = await findTournamentOnSurface(client, TOURNAMENT_KINDS, {
    where: { id: tournamentId },
    select: { competitionConfigVersionId: true, competitionConfig: true, tieBreakOrder: true },
  });
  if (tournament?.competitionConfigVersionId == null) {
    throw new ConflictException({ code: 'COMPETITION_CONFIG_REQUIRED', message: '대회 경기에는 활성 경기 규칙 버전이 필요해요.' });
  }
  return {
    tournamentId,
    configVersionId: tournament.competitionConfigVersionId,
    config: withTournamentTieBreakOrder(validateCompetitionConfig(tournament.competitionConfig), tournament.tieBreakOrder),
  };
}

const NO_SETTLED_GROUP_RULE = (): StoredRankRule => {
  throw new Error('A stored rank rule was requested although no group is settled');
};

/** 조별 순위 판정 입력. 어드민 미리보기와 공개 순위표가 같은 조회 조건을 쓰도록 한 곳에 둔다. */
export async function loadGroupRankSources(
  client: Prisma.TransactionClient,
  tournamentId: string,
  groupIds: readonly string[],
  options?: { excludedFixtureIds?: ReadonlySet<string> },
): Promise<Map<string, LoadedGroupRankSource>> {
  const groupTeams = await client.v1TournamentGroupTeam.findMany({
    where: { groupId: { in: [...groupIds] }, isBye: false },
    select: { groupId: true, registrationId: true, registration: { select: { team: { select: { name: true } } } }, group: { select: { stageKey: true } } },
  });
  const standings = await client.v1TournamentStanding.findMany({
    where: { groupId: { in: [...groupIds] } },
    select: { groupId: true, registrationId: true, position: true, wins: true, draws: true, losses: true, fairPlayPoints: true, recalculatedAt: true },
  });
  const details = await client.v1TournamentMatchDetails.findMany({
    where: {
      tournamentId,
      groupId: { in: [...groupIds] },
      teamMatch: { is: { deletedAt: null, status: { not: 'cancelled' } } },
    },
    select: {
      teamMatchId: true,
      groupId: true,
      homeRegistrationId: true,
      awayRegistrationId: true,
      teamMatch: { select: { game: { select: { currentOfficialRevision: { select: { state: true, score: true, officialAt: true } } } } } },
    },
  });

  const inputByGroup = new Map<string, LoadedGroupRankInput>();
  for (const groupId of groupIds) {
    const teams = groupTeams.filter((row) => row.groupId === groupId);
    inputByGroup.set(groupId, {
      registrationIds: teams.map((row) => row.registrationId),
      teamNameById: new Map(teams.map((row) => [row.registrationId, row.registration.team.name])),
      standings: standings.filter((row) => row.groupId === groupId),
      fixtures: details
        .filter((row) => row.groupId === groupId && !options?.excludedFixtureIds?.has(row.teamMatchId))
        .map((row) => {
          const score = resolveTournamentFixtureOfficialScore(row.teamMatch.game);
          return {
            homeRegistrationId: row.homeRegistrationId,
            awayRegistrationId: row.awayRegistrationId,
            official: score === null ? null : { homeScore: score.homeScore, awayScore: score.awayScore },
            officialAt: row.teamMatch.game?.currentOfficialRevision?.officialAt ?? null,
          };
        }),
    });
  }
  const storedRule = [...inputByGroup.values()].some(hasSettledResults)
    ? await loadStoredRankRule(client, tournamentId)
    : null;
  // MD-QA #186: a group in a stage with its own order ranks by that order; the stage key rides on the group-team rows.
  const stageKeyByGroup = new Map(groupTeams.map((row) => [row.groupId, row.group?.stageKey ?? null] as const));
  const stageOrders = storedRule === null ? new Map() : await loadStageTieBreakOrders(client, tournamentId, stageKeyByGroup.values());
  const sourceByGroup = new Map<string, LoadedGroupRankSource>();
  for (const [groupId, input] of inputByGroup) {
    const override = stageTieBreakOverride(stageOrders, stageKeyByGroup.get(groupId));
    const groupRule = storedRule === null ? null : override === undefined ? storedRule : { ...storedRule, config: withStageTieBreakOrder(storedRule.config, override) };
    sourceByGroup.set(groupId, { ...input, rule: groupRule === null ? NO_SETTLED_GROUP_RULE : () => groupRule });
  }
  return sourceByGroup;
}

/** 조 없이 만든 5·6위전은 단계(phase)가 없어 경기 이름으로만 알아볼 수 있다. */
const FIFTH_PLACE_ROUNDS = ['fifth_place', '5·6위전'];

export type GroupStandingSummaryOptions = {
  /** false 면 결선 대진 조회를 건너뛰고 qualification 을 계산하지 않는다(공동 순위만 필요한 일정 탭용). */
  includeQualification?: boolean;
};

/**
 * 공개 순위표용 조별 요약(공동 순위·진출 팀). 조별 단계(phase=group) 조만 대상이고,
 * 결선 경기(조별 단계가 아닌 경기)에 실제로 배정된 팀을 진출 팀의 근거로 쓴다. 5·6위전은 결선에 오르지 못한
 * 팀끼리의 경기라 근거가 아니다.
 */
export async function loadGroupStandingSummaries(
  client: Prisma.TransactionClient,
  tournamentId: string,
  { includeQualification = true }: GroupStandingSummaryOptions = {},
): Promise<Map<string, GroupStandingSummary>> {
  const groups = await client.v1TournamentGroup.findMany({
    where: { tournamentId, phase: 'group' },
    select: { id: true, advanceCount: true },
  });
  if (groups.length === 0) return new Map();

  const sourceByGroup = await loadGroupRankSources(
    client,
    tournamentId,
    groups.map((group) => group.id),
  );
  const placed = new Set<string>();
  const placedByTrack = new Map<string, Set<string>>();
  let splitBracket = false;
  if (includeQualification) {
    // groupId null 은 조 없는 결선 경기. NOT 은 groupId null 행을 걸러 내므로 OR 로 둘 다 잡는다.
    const knockoutDetails = await client.v1TournamentMatchDetails.findMany({
      where: {
        tournamentId,
        OR: [{ groupId: null, round: { notIn: FIFTH_PLACE_ROUNDS } }, { group: { is: { phase: { notIn: ['group', 'fifth_place'] } } } }],
        teamMatch: { is: { deletedAt: null, status: { notIn: ['cancelled', 'archived'] } } },
      },
      select: { homeRegistrationId: true, awayRegistrationId: true, group: { select: { bracketTrack: true } } },
    });
    splitBracket = knockoutDetails.some((row) => row.group?.bracketTrack === 'upper' || row.group?.bracketTrack === 'lower');
    for (const row of knockoutDetails) {
      const track = row.group?.bracketTrack ?? 'overall';
      const trackPlaced = placedByTrack.get(track) ?? new Set<string>();
      placedByTrack.set(track, trackPlaced);
      if (row.homeRegistrationId !== null) { placed.add(row.homeRegistrationId); trackPlaced.add(row.homeRegistrationId); }
      if (row.awayRegistrationId !== null) { placed.add(row.awayRegistrationId); trackPlaced.add(row.awayRegistrationId); }
    }
  }

  const summaries = new Map<string, GroupStandingSummary>();
  for (const group of groups) {
    const source = sourceByGroup.get(group.id);
    const advanceCount = includeQualification ? group.advanceCount : null;
    const summary = source === undefined ? null : summarizeGroupStanding(source, advanceCount, placed, { splitBracket, placedByTrack });
    if (summary !== null) summaries.set(group.id, summary);
    if (summary && [...placedByTrack.keys()].some(track => !['overall', 'upper', 'lower'].includes(track))) {
      summary.qualificationByTrack = Object.fromEntries([...placedByTrack].filter(([track]) => track !== 'overall').map(([track, ids]) => [track, {
        advancingRegistrationIds: source!.registrationIds.filter(id => ids.has(id)), undecided: false,
      }]));
    }
    else if (summary === null && splitBracket) {
      summaries.set(group.id, {
        sharedRankByRegistrationId: new Map(),
        qualification: null,
        qualificationByTrack: { upper: null, lower: null },
      });
    }
  }
  return summaries;
}
