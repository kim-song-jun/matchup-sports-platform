import { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import { PUBLIC_COMPETITION_WHERE } from '../common/competition/competition-visibility';
import { excludeUnfilledSlotFixturesWhere } from '../common/competition/unfilled-slot-gate';
import { kstDayRange } from '../common/pagination/list-facets';
import { tallyLiveScore } from '../games/public-records/public-live-score';
import { isPublicLiveEnabled } from '../games/public-records/public-live-flag';
import { resolvePublicScorePresentation } from '../games/public-records/public-score-presentation';
import { parseScore } from '../games/public-records/public-score-value';
import { effectivePublicVisibilityMode, publicFixtureStatus } from '../games/public-records/public-visibility';
import { kstDayKey, leagueWeekCounter } from '../league-matches/league-week-number';
import { bucketLeagueFixtures } from '../league-matches/league-standings-source';
import { calculateLeagueStandingsWithTieBreakInfo, resolveLeagueChampions } from '../league-matches/league-standings';
import { LEAGUE_TIE_BREAK_ORDER } from '../league-matches/league-tie-break';
import { publicLeaguesFixtureListWhere } from '../league-matches/league-fixture-list-source';
import { PLACE_SELECT } from '../places/place-select';
import { parseDrawDecider } from './competition-config/competition-config.parse';
import { publicFixtureSideLabel, SLOT_LABEL_SELECT } from './slots/tournament-slot-label';
import { parseTournamentFixtureOfficialScore } from './tournament-fixture-official-result';
import { publishedBracketWhere } from './tournament-detail.presenter';
import { competitionMatchLabel } from './tournament-round-label';
import { TOURNAMENT_SURFACE_KIND, type CompetitionListKind } from './tournament-surface';

type Db = Pick<
  PrismaService,
  'v1TeamMatch' | 'v1GameOperationFlag' | 'v1GameEvent' | 'v1TournamentMatchDetails' | 'v1TournamentStanding' | 'v1Tournament' | 'v1GameOfficialFact'
>;

/**
 * Matches the public list may talk about. The next-match sort key in `tournament-list-query.ts` holds the SQL twin of
 * this rule; change both together. `competition` narrows which tournaments and leagues are asked about.
 */
function publicListMatchWhere(competition: Prisma.V1TournamentWhereInput, kind: CompetitionListKind, now: Date): Prisma.V1TeamMatchWhereInput {
  const league: Prisma.V1TeamMatchWhereInput = {
    league: { is: { AND: [PUBLIC_COMPETITION_WHERE, { kind: 'regular_league' }, competition] } },
    ...excludeUnfilledSlotFixturesWhere(),
  };
  const tournament: Prisma.V1TeamMatchWhereInput = {
    leagueId: null,
    tournament: { is: { AND: [PUBLIC_COMPETITION_WHERE, TOURNAMENT_SURFACE_KIND, publishedBracketWhere(now), competition] } },
  };
  return {
    deletedAt: null,
    startAt: { not: null },
    status: { notIn: ['cancelled', 'archived'] },
    game: { is: { state: { not: 'CANCELLED' }, visibilityPolicy: { is: { mode: { not: 'HIDDEN' } } } } },
    OR: kind === 'all' ? [league, tournament] : [kind === 'league' ? league : tournament],
  };
}

export interface CompetitionNextMatch {
  startAt: string;
  live: boolean;
  /** 「2주차」(리그) 또는 「8강」(대회). */
  label: string;
}

/** 진행 중인 대회·리그마다 지금 하는 경기, 없으면 가장 가까운 다음 경기 하나. 둘 다 없으면 결과에 없다. */
export async function loadNextMatches(db: Db, competitionIds: readonly string[], now: Date): Promise<Map<string, CompetitionNextMatch>> {
  const next = new Map<string, CompetitionNextMatch>();
  if (competitionIds.length === 0) return next;
  const rows = await db.v1TeamMatch.findMany({
    where: {
      AND: [
        publicListMatchWhere({ id: { in: [...competitionIds] } }, 'all', now),
        { OR: [{ game: { is: { state: { in: ['LIVE', 'PAUSED'] } } } }, { startAt: { gte: now }, game: { is: { state: 'SCHEDULED' } } }] },
      ],
    },
    orderBy: [{ startAt: 'asc' }, { id: 'asc' }],
    select: {
      leagueId: true,
      tournamentId: true,
      startAt: true,
      game: { select: { state: true } },
      tournamentDetails: { select: { round: true, legNumber: true, group: { select: { name: true } } } },
    },
  });
  const picked = new Map<string, (typeof rows)[number]>();
  const isLive = (row: (typeof rows)[number]) => row.game?.state === 'LIVE' || row.game?.state === 'PAUSED';
  for (const row of rows) {
    const id = row.leagueId ?? row.tournamentId;
    if (id === null) continue;
    const current = picked.get(id);
    if (!current || (isLive(row) && !isLive(current))) picked.set(id, row);
  }

  const leagueIds = [...picked.values()].flatMap((row) => row.leagueId ?? []);
  // 주차는 취소된 경기까지 넣어 센다(`league-week-number.ts` 의 규칙).
  const siblings = leagueIds.length === 0 ? [] : await db.v1TeamMatch.findMany({
    where: { leagueId: { in: leagueIds }, deletedAt: null, startAt: { not: null } },
    select: { leagueId: true, startAt: true },
  });
  for (const [id, row] of picked) {
    if (row.startAt === null) continue;
    const weekOf = leagueWeekCounter(siblings.flatMap((sibling) => (sibling.leagueId === id && sibling.startAt ? [sibling.startAt] : [])));
    const details = row.tournamentDetails;
    next.set(id, {
      startAt: row.startAt.toISOString(),
      live: isLive(row),
      label: row.leagueId !== null || !details
        ? `${weekOf(row.startAt)}주차`
        // 조 이름은 한 줄에 다 들어가지 않아 뺀다. 리그 방식 대회의 조('리그')만 「리그 1라운드」로 읽히게 남긴다.
        : competitionMatchLabel({ round: details.round, legNumber: details.legNumber, groupName: details.group?.name === '리그' ? '리그' : null }),
    });
  }
  return next;
}

type FinishedCompetition = { id: string; kind: string | null; format: string | null; stagePlan: unknown };

/** 끝난 대회·리그의 우승팀 이름. 하나로 정해지지 않으면(여러 결선, 결과 없음, 점수 비공개) 결과에 없다. */
export async function loadChampionNames(db: Db, competitions: readonly FinishedCompetition[]): Promise<Map<string, string>> {
  const leagues = competitions.filter((row) => row.kind === 'regular_league').map((row) => row.id);
  const tournaments = competitions.filter((row) => row.kind !== 'regular_league' && !row.stagePlan);
  const [byLeague, byFinal, byTable] = await Promise.all([
    leagueChampionNames(db, leagues),
    finalWinnerNames(db, tournaments.filter((row) => row.format !== 'league').map((row) => row.id)),
    tableWinnerNames(db, tournaments.filter((row) => row.format === 'league').map((row) => row.id)),
  ]);
  return new Map([...byLeague, ...byFinal, ...byTable]);
}

async function finalWinnerNames(db: Db, tournamentIds: string[]): Promise<Array<[string, string]>> {
  if (tournamentIds.length === 0) return [];
  const team = { select: { team: { select: { name: true } } } } as const;
  const finals = await db.v1TournamentMatchDetails.findMany({
    where: { tournamentId: { in: tournamentIds }, round: { in: ['final', '결승'] }, teamMatch: { deletedAt: null, status: { notIn: ['cancelled', 'archived'] } }, tournament: { is: publishedBracketWhere(new Date()) } },
    select: {
      tournamentId: true,
      homeRegistration: team,
      awayRegistration: team,
      teamMatch: { select: { game: { select: { visibilityPolicy: { select: { mode: true } }, currentOfficialRevision: { select: { state: true, score: true } } } } } },
    },
  });
  return tournamentIds.flatMap((id): Array<[string, string]> => {
    const own = finals.filter((row) => row.tournamentId === id);
    if (own.length !== 1) return [];
    const [final] = own;
    const mode = final.teamMatch.game?.visibilityPolicy?.mode;
    const revision = final.teamMatch.game?.currentOfficialRevision;
    if ((mode !== 'LIVE' && mode !== 'OFFICIAL_ONLY') || revision?.state !== 'OFFICIAL') return [];
    const score = parseTournamentFixtureOfficialScore(revision.score);
    if (!score) return [];
    const diff = score.homeScore - score.awayScore || (score.homePenaltyScore ?? 0) - (score.awayPenaltyScore ?? 0);
    const winner = diff > 0 ? final.homeRegistration : diff < 0 ? final.awayRegistration : null;
    return winner ? [[id, winner.team.name]] : [];
  });
}

async function tableWinnerNames(db: Db, tournamentIds: string[]): Promise<Array<[string, string]>> {
  if (tournamentIds.length === 0) return [];
  const rows = await db.v1TournamentStanding.findMany({
    where: { position: 1, group: { is: { tournamentId: { in: tournamentIds }, phase: 'group', tournament: { is: publishedBracketWhere(new Date()) } } } },
    select: { group: { select: { tournamentId: true } }, registration: { select: { team: { select: { name: true } } } } },
  });
  return tournamentIds.flatMap((id): Array<[string, string]> => {
    const own = rows.filter((row) => row.group.tournamentId === id);
    return own.length === 1 ? [[id, own[0].registration.team.name]] : [];
  });
}

/** 정규 리그는 순위를 저장하지 않으므로 통합 순위(`leagueOverallStandings`)와 같은 계산을 여러 리그에 한 번에 한다. */
async function leagueChampionNames(db: Db, leagueIds: string[]): Promise<Array<[string, string]>> {
  if (leagueIds.length === 0) return [];
  const [leagues, matches] = await Promise.all([
    db.v1Tournament.findMany({
      where: { id: { in: leagueIds } },
      select: {
        id: true,
        competitionConfig: { select: { result: true } },
        registrations: { where: { status: 'confirmed' }, select: { teamId: true, team: { select: { name: true } } } },
      },
    }),
    db.v1TeamMatch.findMany({
      where: publicLeaguesFixtureListWhere(leagueIds),
      select: {
        id: true, leagueId: true, hostTeamId: true, approvedApplicantTeamId: true, startAt: true, status: true,
        game: { select: { id: true, currentOfficialRevisionId: true, currentOfficialRevision: { select: { state: true } } } },
      },
    }),
  ]);
  const revisionIds = matches.flatMap((match) => match.game?.currentOfficialRevisionId ?? []);
  const facts = revisionIds.length === 0 ? [] : await db.v1GameOfficialFact.findMany({
    where: { revisionId: { in: revisionIds } },
    select: { gameId: true, homeScore: true, awayScore: true, score: true },
  });
  const factByGameId = new Map(facts.map((fact) => [fact.gameId, fact]));
  return leagues.flatMap((league): Array<[string, string]> => {
    const own = matches.flatMap(({ leagueId, hostTeamId, startAt, ...match }) =>
      leagueId === league.id && hostTeamId !== null && startAt !== null ? [{ ...match, hostTeamId, startAt }] : []);
    const { confirmed } = bucketLeagueFixtures(own, factByGameId);
    if (confirmed.length === 0) return [];
    const { standings, tieGroups } = calculateLeagueStandingsWithTieBreakInfo({
      teamIds: league.registrations.map((entry) => entry.teamId),
      fixtures: confirmed,
      tieBreakOrder: LEAGUE_TIE_BREAK_ORDER,
      shootoutWinPoints: parseDrawDecider(league.competitionConfig?.result ?? null).shootoutWinPoints,
    });
    const nameOf = new Map(league.registrations.map((entry) => [entry.teamId, entry.team.name]));
    const names = resolveLeagueChampions(standings.map((row) => ({ teamId: row.teamId, teamName: nameOf.get(row.teamId) ?? '', teamLogoUrl: null })), tieGroups)
      .map((row) => row.teamName);
    return names.length === 0 ? [] : [[league.id, names.join(' · ')]];
  });
}

export interface CompetitionDayMatch {
  id: string;
  competition: { id: string; title: string; kind: 'tournament' | 'league' };
  startAt: string;
  state: 'live' | 'scheduled' | 'ended';
  home: { name: string; logoUrl: string | null };
  away: { name: string; logoUrl: string | null };
  /** 공개할 수 있는 점수가 있을 때만. */
  score: { home: number; away: number } | null;
  placeName: string | null;
}

export interface CompetitionMatchDay {
  /** KST 날짜(`YYYY-MM-DD`). 오늘도 앞으로도 경기가 없으면 null. */
  date: string | null;
  isToday: boolean;
  matches: CompetitionDayMatch[];
}

const STATE_ORDER = { live: 0, scheduled: 1, ended: 2 } as const;

/** 대회 목록 위 「오늘 경기」 칸 — 오늘 경기가 있으면 오늘, 없으면 끝나지 않은 경기가 있는 가장 가까운 날. */
export async function loadCompetitionMatchDay(db: Db, kind: CompetitionListKind, now: Date): Promise<CompetitionMatchDay> {
  const today = kstDayRange(now);
  // 접수 중에는 참가팀을 감추므로 그 대회·리그의 경기도 싣지 않는다.
  const where = publicListMatchWhere({ status: { in: ['closed', 'in_progress', 'completed'] } }, kind, now);
  const first = await db.v1TeamMatch.findFirst({
    // 결과를 미리 넣은 앞날의 경기는 「다음 경기」가 아니다. 오늘 경기는 끝났어도 그대로 보인다.
    where: { AND: [where, { startAt: { gte: today.gte } }, { OR: [{ startAt: today }, { game: { is: { state: { not: 'ENDED' } } } }] }] },
    orderBy: { startAt: 'asc' },
    select: { startAt: true },
  });
  if (!first?.startAt) return { date: null, isToday: false, matches: [] };

  const team = { select: { name: true, profile: { select: { logoUrl: true } } } } as const;
  const slot = { select: SLOT_LABEL_SELECT } as const;
  const [rows, publicLiveEnabled] = await Promise.all([
    db.v1TeamMatch.findMany({
      where: { AND: [where, { startAt: kstDayRange(first.startAt) }] },
      orderBy: [{ startAt: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        startAt: true,
        ...PLACE_SELECT,
        field: { select: { name: true } },
        league: { select: { id: true, title: true } },
        tournament: { select: { id: true, title: true } },
        hostTeam: team,
        approvedApplicantTeam: team,
        homeSlot: slot,
        awaySlot: slot,
        tournamentDetails: {
          select: {
            homeDisplayLabel: true,
            awayDisplayLabel: true,
            homeRegistration: { select: { team } },
            awayRegistration: { select: { team } },
          },
        },
        game: {
          select: {
            id: true,
            state: true,
            visibilityPolicy: { select: { mode: true } },
            sides: { select: { id: true, sideKey: true } },
            currentOfficialRevision: { select: { state: true, score: true } },
            resultRevisions: { orderBy: { revision: 'desc' }, take: 1, select: { state: true, score: true } },
          },
        },
      },
    }),
    isPublicLiveEnabled(db),
  ]);

  const liveGameIds = rows.flatMap((row) => (row.game && (row.game.state === 'LIVE' || row.game.state === 'PAUSED') ? [row.game.id] : []));
  const events = liveGameIds.length === 0 ? [] : await db.v1GameEvent.findMany({
    where: { gameId: { in: liveGameIds } },
    select: { id: true, gameId: true, type: true, sideId: true, reversesEventId: true },
  });

  const matches = rows.flatMap((row): CompetitionDayMatch[] => {
    const competition = row.league ?? row.tournament;
    if (!competition || !row.game || row.startAt === null) return [];
    const { game, tournamentDetails: details } = row;
    const mode = effectivePublicVisibilityMode(game.visibilityPolicy?.mode ?? 'HIDDEN', publicLiveEnabled);
    const state = publicFixtureStatus({ gameState: game.state, fixtureStatus: 'scheduled' });
    if (mode === 'hidden' || state === 'cancelled') return [];

    const side = (assigned: { name: string; profile: { logoUrl: string | null } | null } | null | undefined, label: string | null) =>
      assigned ? { name: assigned.name, logoUrl: assigned.profile?.logoUrl ?? null } : { name: label ?? '미정', logoUrl: null };
    const official = game.currentOfficialRevision?.state === 'OFFICIAL' ? parseScore(game.currentOfficialRevision.score) : null;
    const [latest] = game.resultRevisions;
    const { score } = resolvePublicScorePresentation({
      mode,
      showOfficialResult: official !== null,
      officialScore: official,
      liveScore: state === 'live' && mode === 'live'
        ? { ...tallyLiveScore(events.filter((event) => event.gameId === game.id), new Map(game.sides.map((entry) => [entry.id, entry.sideKey]))), penalties: null }
        : null,
      submittedScore: latest?.state === 'SUBMITTED' ? parseScore(latest.score) : null,
    });
    return [{
      id: row.id,
      competition: { ...competition, kind: row.league ? 'league' : 'tournament' },
      startAt: row.startAt.toISOString(),
      state,
      home: side(details ? details.homeRegistration?.team : row.hostTeam, publicFixtureSideLabel(row.homeSlot, details?.homeDisplayLabel)),
      away: side(details ? details.awayRegistration?.team : row.approvedApplicantTeam, publicFixtureSideLabel(row.awaySlot, details?.awayDisplayLabel)),
      score,
      placeName: row.field?.name ?? row.placeName,
    }];
  });
  const date = kstDayKey(first.startAt);
  const isToday = date === kstDayKey(now);
  const shown = isToday ? matches : matches.filter((match) => match.state !== 'ended');
  shown.sort((a, b) => STATE_ORDER[a.state] - STATE_ORDER[b.state]);
  return { date, isToday, matches: shown };
}

/** 그 달(`YYYY-MM`)에 경기가 있는 KST 날짜들 — 목록 필터 달력의 점. */
export async function loadCompetitionMatchDates(db: Pick<Db, 'v1TeamMatch'>, kind: CompetitionListKind, month: string, now: Date): Promise<string[]> {
  const gte = new Date(`${month}-01T00:00:00+09:00`);
  const [year, monthNo] = month.split('-').map(Number);
  const next = monthNo === 12 ? `${year + 1}-01` : `${year}-${String(monthNo + 1).padStart(2, '0')}`;
  const rows = await db.v1TeamMatch.findMany({
    where: { AND: [
      publicListMatchWhere({ status: { in: ['closed', 'in_progress', 'completed'] } }, kind, now),
      { startAt: { gte, lt: new Date(`${next}-01T00:00:00+09:00`) } },
    ] },
    select: { startAt: true },
    orderBy: { startAt: 'asc' },
  });
  return [...new Set(rows.flatMap((row) => (row.startAt ? [kstDayKey(row.startAt)] : [])))];
}
