import { V1GameResultRevisionState, type Prisma, type V1GameState, type V1TournamentSlotKind } from '@prisma/client';
import { revisionEntryMethod, type RevisionEntryMethod } from '../../tournament-operations/results/quick-result.constants';
import { parseTournamentFixtureOfficialScore } from '../tournament-fixture-official-result';
import { slotLabelFromRow } from './tournament-slot-label';

export const adminBracketSlotInclude = {
  group: { select: { name: true, phase: true, bracketTrack: true } },
  sourceGroup: { select: { name: true } },
  registration: { select: { team: { select: { name: true } } } },
} satisfies Prisma.V1TournamentSlotInclude;

export type AdminBracketSlotRow = Prisma.V1TournamentSlotGetPayload<{ include: typeof adminBracketSlotInclude }>;

export type AdminBracketSlot = {
  id: string;
  kind: V1TournamentSlotKind;
  groupId: string | null;
  bracketTrack: string;
  sourceGroupId: string | null;
  position: number;
  byeSortOrder: number | null;
  label: string;
  automaticLabel: string;
  displayLabel: string | null;
  registrationId: string | null;
  teamName: string | null;
};

export function serializeAdminBracketSlot(row: AdminBracketSlotRow): AdminBracketSlot {
  return {
    id: row.id,
    kind: row.kind,
    groupId: row.groupId,
    bracketTrack: row.group?.bracketTrack ?? 'overall',
    sourceGroupId: row.sourceGroupId,
    position: row.position,
    byeSortOrder: row.byeSortOrder ?? null,
    label: row.displayLabel ?? slotLabelFromRow(row),
    automaticLabel: slotLabelFromRow(row),
    displayLabel: row.displayLabel ?? null,
    registrationId: row.registrationId,
    teamName: row.registration?.team.name ?? null,
  };
}

/** `tournamentTeamMatchBracketInclude` 가 게임에서 읽는 필드 중 이 직렬화가 쓰는 것. `resultRevisions` 는 revision 내림차순 1건이다. */
export type AdminBracketGameInput = {
  id: string;
  state: V1GameState;
  version: number;
  _count: { events: number };
  /** The pointer revision, same basis as `assertStartedTeamChangeAllowed`. */
  currentOfficialRevision: { state: V1GameResultRevisionState } | null;
  resultRevisions: ReadonlyArray<{
    id: string;
    state: V1GameResultRevisionState;
    score: Prisma.JsonValue;
    reason: string | null;
    supersedesId: string | null;
  }>;
};

export type AdminBracketGame = {
  id: string;
  state: V1GameState;
  version: number;
  /** 취소되지 않은 경기 기록이 있다 — 있으면 결과는 결과 화면에서만 고친다. */
  hasLiveRecords: boolean;
  /** 「경기 시작 취소」로 되돌린 기록만 남았다 — 점수 입력·홈↔원정은 되지만 다른 팀을 넣는 교환 등은 서버가 막는다. */
  hasOnlyCancelledRecords: boolean;
  /** True while the official pointer revision is OFFICIAL, even if a newer correction draft is in progress. */
  hasOfficialResult: boolean;
  latestRevision: {
    id: string;
    state: V1GameResultRevisionState;
    score: { home: number; away: number; penalties?: { home: number; away: number } } | null;
    entryMethod: RevisionEntryMethod;
  } | null;
};

function revisionScore(score: Prisma.JsonValue): NonNullable<AdminBracketGame['latestRevision']>['score'] {
  const parsed = parseTournamentFixtureOfficialScore(score);
  if (parsed === null) return null;
  return {
    home: parsed.homeScore,
    away: parsed.awayScore,
    ...(parsed.homePenaltyScore !== null && parsed.awayPenaltyScore !== null
      ? { penalties: { home: parsed.homePenaltyScore, away: parsed.awayPenaltyScore } }
      : {}),
  };
}

export function serializeAdminBracketGame(game: AdminBracketGameInput, liveRecordGameIds: ReadonlySet<string>): AdminBracketGame {
  const latest = game.resultRevisions[0];
  return {
    id: game.id,
    state: game.state,
    version: game.version,
    hasLiveRecords: liveRecordGameIds.has(game.id),
    hasOnlyCancelledRecords: game._count.events > 0 && !liveRecordGameIds.has(game.id),
    hasOfficialResult: game.currentOfficialRevision?.state === V1GameResultRevisionState.OFFICIAL,
    latestRevision: latest === undefined
      ? null
      : { id: latest.id, state: latest.state, score: revisionScore(latest.score), entryMethod: revisionEntryMethod(latest) },
  };
}
