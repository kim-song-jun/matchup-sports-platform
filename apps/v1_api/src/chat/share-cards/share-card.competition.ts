import { Prisma, V1TournamentStatus } from '@prisma/client';
import { PARTICIPANT_HIDDEN_LEAGUE_STATUSES, PUBLIC_COMPETITION_TEAM_MATCH_WHERE, PUBLIC_COMPETITION_WHERE } from '../../common/competition/competition-visibility';
import { excludeUnfilledSlotFixturesWhere } from '../../common/competition/unfilled-slot-gate';
import { effectivePublicVisibilityMode, publicFixtureStatus } from '../../games/public-records/public-visibility';
import { resolvePublicScorePresentation } from '../../games/public-records/public-score-presentation';
import { parseScore } from '../../games/public-records/public-score-value';
import { publishedBracketWhere, shouldHideLeagueParticipants, shouldHideParticipantIdentity } from '../../tournaments/tournament-detail.presenter';
import { LEAGUE_KINDS, TOURNAMENT_KINDS, tournamentKindCondition } from '../../tournaments/tournament-surface-lookup';
import { PUBLIC_COMPETITION_STATUS_WHERE } from '../../tournaments/tournaments-read.query';
import { openShareState } from './share-card.state';
import type { ChatShareLiveState } from './share-card.types';

/**
 * Competition cards read what the public tournament / league pages read. The where clauses below are the same predicates
 * those pages apply (`findPublicCompetitionDetail`, `getMatch`, `getLeagueFixtureRecord`), written once for the send check
 * and the read-time overlay so the two cannot drift.
 */

export const TOURNAMENT_SELECT = {
  id: true, title: true, kind: true, status: true, scheduledAt: true, venue: true, registrationDeadlineAt: true,
  teamCount: true, maxTeams: true, listImageUrl: true, coverImageUrl: true, sport: { select: { code: true } },
} satisfies Prisma.V1TournamentSelect;

/** Confirmed teams, for the capacity line. Left out in the lightweight overlay. */
export const CONFIRMED_REGISTRATION_COUNT = {
  _count: { select: { registrations: { where: { status: 'confirmed' as const } } } },
} satisfies Prisma.V1TournamentSelect;

export type TournamentRow = Prisma.V1TournamentGetPayload<{ select: typeof TOURNAMENT_SELECT }>
  & Partial<Prisma.V1TournamentGetPayload<{ select: typeof CONFIRMED_REGISTRATION_COUNT }>>;

export const FIXTURE_SELECT = {
  id: true, leagueId: true, tournamentId: true, status: true, startAt: true, placeName: true,
  hostTeam: { select: { name: true } },
  approvedApplicantTeam: { select: { name: true } },
  tournamentDetails: { select: { displayTitle: true } },
  tournament: { select: { title: true, status: true, kind: true, listImageUrl: true, coverImageUrl: true } },
  game: { select: { state: true, visibilityPolicy: { select: { mode: true } }, currentOfficialRevision: { select: { state: true, score: true, officialAt: true } } } },
} satisfies Prisma.V1TeamMatchSelect;

export type FixtureRow = Prisma.V1TeamMatchGetPayload<{ select: typeof FIXTURE_SELECT }>;

/** Policies under which the public match page opens at all; a missing policy is hidden. */
const VISIBLE_GAME_MODES = ['OFFICIAL_ONLY', 'STATUS_ONLY', 'LIVE'] as const;
const fixtureGameWhere = (extra: Prisma.V1GameWhereInput = {}): Prisma.V1TeamMatchWhereInput => ({
  game: { is: { ...extra, visibilityPolicy: { is: { mode: { in: [...VISIBLE_GAME_MODES] } } } } },
});

/**
 * Fixtures whose public match page opens for anyone: a regular-league fixture of a public league whose teams are shown, or a
 * tournament fixture of a public tournament with a published bracket (and a tournament-details row). Both need a game whose
 * visibility policy is not hidden, and neither may be an unfilled slot.
 */
export function publicFixtureWhere(now: Date): Prisma.V1TeamMatchWhereInput {
  return {
    AND: [
      { deletedAt: null },
      excludeUnfilledSlotFixturesWhere(),
      PUBLIC_COMPETITION_TEAM_MATCH_WHERE,
      {
        OR: [
          {
            leagueId: { not: null },
            league: {
              is: {
                AND: [
                  tournamentKindCondition(LEAGUE_KINDS),
                  PUBLIC_COMPETITION_WHERE,
                  PUBLIC_COMPETITION_STATUS_WHERE,
                  { status: { notIn: [...PARTICIPANT_HIDDEN_LEAGUE_STATUSES] } },
                ],
              },
            },
            ...fixtureGameWhere(),
          },
          {
            leagueId: null,
            tournamentId: { not: null },
            tournamentDetails: { isNot: null },
            tournament: {
              is: {
                AND: [tournamentKindCondition(TOURNAMENT_KINDS), PUBLIC_COMPETITION_WHERE, PUBLIC_COMPETITION_STATUS_WHERE, publishedBracketWhere(now)],
              },
            },
            ...fixtureGameWhere({ sourceType: 'TEAM_MATCH' }),
          },
        ],
      },
    ],
  };
}

/** Teams are named unless the competition hides its participants; then the tournament's own wording stands in. */
export function fixtureTitle(row: FixtureRow): string {
  const competition = row.tournament;
  const hideTeams = competition === null
    || (competition.kind === 'regular_league' ? shouldHideLeagueParticipants(competition.status, false) : shouldHideParticipantIdentity(competition.status, false));
  if (!hideTeams && row.hostTeam !== null && row.approvedApplicantTeam !== null) return `${row.hostTeam.name} vs ${row.approvedApplicantTeam.name}`;
  return row.tournamentDetails?.displayTitle ?? `${competition?.title ?? '대회'} 경기`;
}

export function fixtureShareState(row: FixtureRow): ChatShareLiveState {
  // A tournament fixture that was archived reads as cancelled on its page; a league's follows its game.
  const cancelled = row.status === 'cancelled' || (row.leagueId === null && row.status === 'archived');
  return publicFixtureStatus({ gameState: row.game?.state ?? null, fixtureStatus: cancelled ? 'cancelled' : 'scheduled' });
}

/** The official result only, shown the way the match page shows it: never under a status-only policy, never a pending one. */
export function fixtureOfficialScore(row: FixtureRow): { home: number; away: number } | null {
  const policyMode = row.game?.visibilityPolicy?.mode;
  if (policyMode === undefined) return null;
  const mode = effectivePublicVisibilityMode(policyMode, false);
  if (mode === 'hidden') return null;
  const revision = row.game?.currentOfficialRevision;
  const officialScore = revision ? parseScore(revision.score) : null;
  const official = revision?.state === 'OFFICIAL' && officialScore !== null && revision.officialAt !== null;
  const { score } = resolvePublicScorePresentation({ mode, showOfficialResult: official, officialScore, liveScore: null, submittedScore: null });
  return score === null ? null : { home: score.home, away: score.away };
}

/** Capacity of the competition: a league's team limit, a tournament's team count. */
export function tournamentCapacity(row: TournamentRow): { filled: number; total: number | null } | null {
  if (row._count === undefined) return null;
  return { filled: row._count.registrations, total: row.kind === 'regular_league' ? row.maxTeams : row.teamCount };
}

const TOURNAMENT_STATE: Record<Exclude<V1TournamentStatus, 'open'>, ChatShareLiveState> = {
  draft: 'scheduled',
  closed: 'closed',
  in_progress: 'live',
  completed: 'ended',
  // Cancelled and held competitions are not on the public pages, so the lookup never returns them; the entries keep the map exhaustive.
  cancelled: 'cancelled',
  on_hold: 'unavailable',
};

export function tournamentShareState(row: TournamentRow, now: Date): ChatShareLiveState {
  if (row.status !== 'open') return TOURNAMENT_STATE[row.status];
  if (row.registrationDeadlineAt !== null && row.registrationDeadlineAt <= now) return 'closed';
  const capacity = tournamentCapacity(row);
  if (capacity?.total != null && capacity.filled >= capacity.total) return 'closed';
  return openShareState(capacity?.total != null ? capacity.total - capacity.filled : null, row.registrationDeadlineAt, now);
}

/** The page a tournament or league card opens. */
export function tournamentRoute(row: Pick<TournamentRow, 'id' | 'kind'>): string {
  return row.kind === 'regular_league' ? `/league-matches/${row.id}` : `/tournaments/${row.id}`;
}
