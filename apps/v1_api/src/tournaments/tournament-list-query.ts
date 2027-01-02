import { Prisma } from '@prisma/client';
import { excludeUnfilledSlotFixturesSql } from '../common/competition/unfilled-slot-gate';
import { competitionTextSearchSql } from '../common/competition/competition-text-search';
import { PARTICIPANT_HIDDEN_LEAGUE_STATUSES } from '../common/competition/competition-visibility';
import { provinceNameForms } from '../places/region-names';
import type { PrismaService } from '../prisma/prisma.service';
import type { TournamentListQueryDto } from './dto/tournament-read.dto';
import { COMPETITION_LIST_SURFACE } from './tournament-surface';
import { PUBLIC_TOURNAMENT_STATUSES } from './tournaments-read.query';
import { CAPACITY_HOLD_STATUSES } from './registration-capacity';

/**
 * The only public list order, evaluated by the database. A row's group is the state its card shows:
 * recruiting -> in progress -> recruitment closed -> preparing (regular-league draft) -> finished.
 * "Recruitment closed" is a stored `closed`, or an `open` row whose deadline has passed or whose capacity
 * is full (the web's `resolveTournamentRegistrationBlock`; leagues use optional maxTeams independently of
 * roster size). Inside a group the row a visitor has to act on soonest comes first (2026-12-29): the nearest
 * deadline, the match being played now and then the nearest next match, the nearest start, the most recent end.
 * Rows without that date sort last in their group, then the most recently registered row, then `id` (byte order).
 * This file is the single source of that order, and `stage` filters on the same group so the badge, the filter
 * and the order never disagree.
 */
/**
 * An `open` row the card renders as "접수 마감". `registration_deadline_at` is UTC, so compare in UTC.
 * Only an open row is closed by its deadline (`registration-window.ts`).
 */
const RECRUITMENT_BLOCKED_SQL = Prisma.sql`(
  (t.status::text = 'open' AND t.registration_deadline_at < (now() AT TIME ZONE 'UTC'))
  OR (SELECT COUNT(*) FROM v1_tournament_registrations r
        WHERE r.tournament_id = t.id AND r.status::text IN (${Prisma.join([...CAPACITY_HOLD_STATUSES])}))
      >= CASE WHEN t.kind::text = 'regular_league' THEN t.max_teams ELSE t.team_count END
)`;

// Group rank: 0 recruiting, 1 in progress, 2 recruitment closed, 3 preparing (draft), 4 finished, 5 anything else.
const GROUP_RANK_SQL = Prisma.sql`CASE t.status::text
  WHEN 'in_progress' THEN 1
  WHEN 'open' THEN (CASE WHEN ${RECRUITMENT_BLOCKED_SQL} THEN 2 ELSE 0 END)
  WHEN 'draft' THEN 3
  WHEN 'closed' THEN 2
  WHEN 'completed' THEN 4
  ELSE 5 END`;

export type CompetitionListStage = NonNullable<TournamentListQueryDto['stage']>;
/** Index = group rank. */
const STAGES: readonly CompetitionListStage[] = ['recruiting', 'ongoing', 'recruit_closed', 'preparing', 'completed'];
const COMPLETED_RANK = STAGES.indexOf('completed');
/** Finished rows a `completedPreview` list keeps. */
const COMPLETED_PREVIEW_SIZE = 2;

/**
 * Matches the list may talk about: a real kickoff time, not cancelled, not hidden, and — for a tournament — a
 * published bracket. `m` is `v1_team_matches`, `t` its competition. `competition-list-matches.ts` holds the Prisma
 * twin that loads what the card shows; change both together.
 */
const IS_LIVE_SQL = Prisma.sql`g.state::text IN ('LIVE', 'PAUSED')`;
const NEXT_MATCH_KEY_SQL = Prisma.sql`(
  SELECT MIN(CASE WHEN ${IS_LIVE_SQL} THEN 0 ELSE (EXTRACT(EPOCH FROM m.start_at) * 1000000)::bigint END)
  FROM v1_team_matches m
  JOIN v1_games g ON g.team_match_id = m.id
  JOIN v1_game_visibility_policies vp ON vp.game_id = g.id AND vp.mode::text <> 'HIDDEN'
  WHERE (m.tournament_id = t.id OR m.league_id = t.id)
    AND m.deleted_at IS NULL AND m.status::text NOT IN ('cancelled', 'archived')
    AND (${IS_LIVE_SQL} OR (g.state::text = 'SCHEDULED' AND m.start_at >= (now() AT TIME ZONE 'UTC')))
    AND (CASE WHEN t.kind::text = 'regular_league' THEN ${excludeUnfilledSlotFixturesSql('m')}
      ELSE t.bracket_published_at IS NOT NULL OR t.bracket_publish_scheduled_at <= (now() AT TIME ZONE 'UTC') END)
)`;

const epochKeySql = (column: Prisma.Sql) => Prisma.sql`(EXTRACT(EPOCH FROM ${column}) * 1000000)::bigint`;
/** A row without the date its group sorts by goes last in the group. Largest `bigint`. */
const NO_DATE_KEY = '9223372036854775807';
/** Ascending microseconds; the finished group is negated so its most recent end comes first. */
const SORT_KEY_SQL = Prisma.sql`COALESCE(CASE t.status::text
  WHEN 'in_progress' THEN ${NEXT_MATCH_KEY_SQL}
  WHEN 'open' THEN (CASE WHEN ${RECRUITMENT_BLOCKED_SQL} THEN ${epochKeySql(Prisma.sql`t.scheduled_at`)} ELSE ${epochKeySql(Prisma.sql`t.registration_deadline_at`)} END)
  WHEN 'completed' THEN -${epochKeySql(Prisma.sql`COALESCE(t.scheduled_end_at, t.scheduled_at)`)}
  ELSE ${epochKeySql(Prisma.sql`t.scheduled_at`)} END, ${NO_DATE_KEY}::bigint)`;

const PROMO_ENABLED_SQL: Record<NonNullable<TournamentListQueryDto['promo']>, Prisma.Sql> = {
  home: Prisma.sql`t.promo_home_enabled = true`,
  list: Prisma.sql`t.promo_list_enabled = true`,
};

/** The row's own region, or — the same fallback the card's `region` uses — the first word of its address. */
function sidoSql(sido: string): Prisma.Sql {
  return Prisma.sql`(EXISTS (SELECT 1 FROM v1_regions r LEFT JOIN v1_regions rp ON rp.id = r.parent_id
      WHERE r.id = t.region_id AND ((r.level = 1 AND r.name = ${sido}) OR rp.name = ${sido}))
    OR (t.region_id IS NULL AND split_part(btrim(t.venue_address), ' ', 1) IN (${Prisma.join(provinceNameForms(sido))})))`;
}

/**
 * Must stay equivalent to the Prisma `where` the public surface constants express
 * (TOURNAMENT_SURFACE_KIND, PUBLIC_COMPETITION_STATUS_WHERE, PUBLIC_COMPETITION_WHERE);
 * the integration spec pins the two against each other.
 */
function buildFilterSql(query: TournamentListQueryDto): Prisma.Sql {
  const conditions: Prisma.Sql[] = [
    COMPETITION_LIST_SURFACE[query.kind ?? 'tournament'],
    Prisma.sql`t.deleted_at IS NULL`,
    Prisma.sql`t.is_public = true`,
  ];

  if (!query.status) {
    conditions.push(
      Prisma.sql`(t.status::text IN (${Prisma.join([...PUBLIC_TOURNAMENT_STATUSES])}) OR (t.kind::text = 'regular_league' AND t.status::text = 'draft'))`,
    );
  } else if (query.status === 'draft') {
    // A tournament's own draft is operator preparation and stays hidden; only leagues expose it.
    conditions.push(Prisma.sql`t.kind::text = 'regular_league' AND t.status::text IN ('draft', 'open', 'closed')`);
  } else {
    conditions.push(Prisma.sql`t.status::text = ${query.status}`);
  }
  if (query.sportId) conditions.push(Prisma.sql`t.sport_id = ${query.sportId}`);
  const text = query.query?.trim();
  if (text) conditions.push(competitionTextSearchSql(text));
  if (query.promo) conditions.push(PROMO_ENABLED_SQL[query.promo]);
  // Team detail's "참가 중인 경기": only competitions this team is confirmed in. A cancelled one is left out; a finished one
  // stays and sorts into the last group (2026-12-19 — it used to be dropped, same as the public league list's teamId).
  if (query.teamId) {
    conditions.push(
      Prisma.sql`EXISTS (SELECT 1 FROM v1_tournament_registrations tr WHERE tr.tournament_id = t.id AND tr.team_id = ${query.teamId} AND tr.status::text = 'confirmed')`,
      // 참가팀을 감추는 리그는 "이 팀이 들어 있나" 로도 알 수 없어야 한다(`GET /league-matches?teamId=` 와 같은 규칙).
      Prisma.sql`NOT (t.kind::text = 'regular_league' AND t.status::text IN (${Prisma.join([...PARTICIPANT_HIDDEN_LEAGUE_STATUSES])}))`,
      Prisma.sql`t.status::text <> 'cancelled'`,
    );
  }
  // The card's single state badge is the list's group, so the filter selects exactly the rows showing that badge.
  if (query.stage) conditions.push(Prisma.sql`(${GROUP_RANK_SQL}) = ${STAGES.indexOf(query.stage)}`);
  if (query.sido) conditions.push(Prisma.sql`(${Prisma.join(query.sido.map(sidoSql), ' OR ')})`);
  if (query.genderCategory) conditions.push(Prisma.sql`t.gender_category::text = ${query.genderCategory}`);
  if (query.format) conditions.push(Prisma.sql`t.format::text = ${query.format}`);
  if (query.feeMin !== undefined) conditions.push(Prisma.sql`t.entry_fee >= ${query.feeMin}`);
  if (query.feeMax !== undefined) conditions.push(Prisma.sql`t.entry_fee <= ${query.feeMax}`);
  // Format and fee are tournament-only. Gender is not: a league picks it at creation too (2026-11-03), so the
  // gender filter applies to every kind and a league (or tournament) whose gender is empty simply never matches it.
  if (query.format || query.feeMin !== undefined || query.feeMax !== undefined) {
    conditions.push(Prisma.sql`(t.kind::text = 'regular_tournament' OR t.kind IS NULL)`);
  }
  if (query.dateFrom || query.dateTo) conditions.push(Prisma.sql`t.scheduled_at IS NOT NULL`);
  if (query.dateFrom) conditions.push(Prisma.sql`COALESCE(t.scheduled_end_at, t.scheduled_at) >= ${new Date(`${query.dateFrom}T00:00:00+09:00`)}`);
  if (query.dateTo) conditions.push(Prisma.sql`t.scheduled_at <= ${new Date(`${query.dateTo}T23:59:59.999+09:00`)}`);
  return Prisma.join(conditions, ' AND ');
}

/**
 * Activity-region preference ("내 지역 먼저"): 0 for a row in the preferred region, 1 for everything else (including rows
 * with no region). A province id also covers its districts, the same rule as the other lists' `regionId` filter. It
 * orders rows **inside** a group, right after the group rank, so the group order is untouched. Without a preference
 * every row carries 0.
 */
function preferenceSql(query: TournamentListQueryDto): Prisma.Sql {
  if (!query.preferRegionId) return Prisma.sql`0`;
  const id = query.preferRegionId;
  return Prisma.sql`CASE WHEN t.region_id IS NOT NULL AND (t.region_id = ${id} OR t.region_id IN (SELECT r.id FROM v1_regions r WHERE r.parent_id = ${id})) THEN 0 ELSE 1 END`;
}

const ORDER_SQL = Prisma.sql`f.grp ASC, f.pref ASC, f.sort_key ASC, f.tie_key ASC, f.id COLLATE "C" ASC`;

const RANKED_SQL = (query: TournamentListQueryDto) => Prisma.sql`ranked AS (
  SELECT t.id,
    ${GROUP_RANK_SQL} AS grp,
    ${preferenceSql(query)} AS pref,
    ${SORT_KEY_SQL} AS sort_key,
    -${epochKeySql(Prisma.sql`t.created_at`)} AS tie_key
  FROM v1_tournaments t
  WHERE ${buildFilterSql(query)}
)`;

/** `completedPreview` keeps only the first finished rows, so the list ends right after them. */
const FILTERED_SQL = (query: TournamentListQueryDto) => query.completedPreview
  ? Prisma.sql`${RANKED_SQL(query)}, numbered AS (
  SELECT f.*, ROW_NUMBER() OVER (PARTITION BY f.grp ORDER BY ${ORDER_SQL}) AS place FROM ranked f
), filtered AS (SELECT * FROM numbered WHERE grp <> ${COMPLETED_RANK} OR place <= ${COMPLETED_PREVIEW_SIZE})`
  : Prisma.sql`${RANKED_SQL(query)}, filtered AS (SELECT * FROM ranked)`;

export interface TournamentListWindow {
  limit: number;
  /** Rows to skip (page mode). */
  offset?: number;
  /** Cursor token from a previous page's last row (see `encodeCursor`); anything else yields an empty window. */
  cursor?: string;
}

export interface TournamentListRow {
  id: string;
  /** Resumes the list right after this row. */
  cursor: string;
  /** The state group the row was served in; null for a status outside the five states. */
  stage: CompetitionListStage | null;
}

interface CursorKey {
  grp: number;
  /** 0 = preferred region (or no preference), 1 = everything else. */
  pref: number;
  /** `bigint` microseconds as text: JSON numbers would lose the last digits. */
  sortKey: string;
  tieKey: string;
  id: string;
}

const BIGINT_TEXT = /^-?\d{1,19}$/;
const isBigintText = (value: unknown): value is string =>
  typeof value === 'string' && BIGINT_TEXT.test(value) && BigInt.asIntN(64, BigInt(value)) === BigInt(value);

/**
 * The cursor carries the sort key the row had when its page was served. Recomputing it from the row
 * would move a cursor row between groups when its deadline passes or its capacity fills mid-scroll,
 * and the next page would skip or repeat rows.
 *
 * The first element is a version tag. The group numbers and the sort key change meaning between releases, and a page
 * still open across a deploy would skip or repeat rows, so older shapes (v1–v3) are refused instead of reinterpreted.
 * Bump the tags whenever the meaning of `grp` or `sortKey` changes again. A list read with `preferRegionId` has its
 * own tag: the two orders differ, so a cursor read the other way (only a stale tab sends one) yields an empty window.
 */
const CURSOR_VERSION = 'v4';
const PREFERRED_CURSOR_VERSION = 'v5';
const cursorVersion = (preferred: boolean) => (preferred ? PREFERRED_CURSOR_VERSION : CURSOR_VERSION);

function encodeCursor(key: CursorKey, preferred: boolean): string {
  return Buffer.from(JSON.stringify([cursorVersion(preferred), key.grp, key.pref, key.sortKey, key.tieKey, key.id])).toString('base64url');
}

function decodeCursor(token: string, preferred: boolean): CursorKey | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(token, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (!Array.isArray(parsed) || parsed.length !== 6 || parsed[0] !== cursorVersion(preferred)) return null;
  const [, grp, pref, sortKey, tieKey, id] = parsed;
  if (!Number.isInteger(grp) || grp < 0 || grp > 5) return null;
  if (pref !== 0 && pref !== 1) return null;
  if (!isBigintText(sortKey) || !isBigintText(tieKey)) return null;
  if (typeof id !== 'string' || id.length === 0 || id.length > 64) return null;
  return { grp, pref, sortKey, tieKey, id };
}

/** One page window plus one lookahead row, in default list order. */
export async function listTournamentIds(
  prisma: Pick<PrismaService, '$queryRaw'>,
  query: TournamentListQueryDto,
  window: TournamentListWindow,
): Promise<TournamentListRow[]> {
  const take = window.limit + 1;
  type Row = { id: string; grp: number; pref: number; sort_key: string; tie_key: string };
  const preferred = Boolean(query.preferRegionId);
  let rows: Row[];
  if (window.cursor !== undefined && window.cursor !== '') {
    const key = decodeCursor(window.cursor, preferred);
    if (!key) return [];
    rows = await prisma.$queryRaw<Row[]>`
      WITH ${FILTERED_SQL(query)}
      SELECT f.id, f.grp, f.pref, f.sort_key::text AS sort_key, f.tie_key::text AS tie_key FROM filtered f
      WHERE (f.grp, f.pref, f.sort_key, f.tie_key, f.id COLLATE "C")
        > (${key.grp}::int, ${key.pref}::int, ${key.sortKey}::bigint, ${key.tieKey}::bigint, ${key.id}::text COLLATE "C")
      ORDER BY ${ORDER_SQL} LIMIT ${take}`;
  } else {
    rows = await prisma.$queryRaw<Row[]>`
      WITH ${FILTERED_SQL(query)}
      SELECT f.id, f.grp, f.pref, f.sort_key::text AS sort_key, f.tie_key::text AS tie_key FROM filtered f
      ORDER BY ${ORDER_SQL} LIMIT ${take} OFFSET ${window.offset ?? 0}`;
  }
  return rows.map((row) => ({
    id: row.id,
    stage: STAGES[row.grp] ?? null,
    cursor: encodeCursor({ grp: row.grp, pref: row.pref, sortKey: row.sort_key, tieKey: row.tie_key, id: row.id }, preferred),
  }));
}

export interface TournamentListCounts {
  /** Rows the list serves over all its pages — with `completedPreview`, finished rows beyond the preview are not served. */
  total: number;
  /** Every matching row per state, whatever `completedPreview` hides. */
  stageCounts: Record<CompetitionListStage, number>;
}

export async function countTournamentList(
  prisma: Pick<PrismaService, '$queryRaw'>,
  query: TournamentListQueryDto,
): Promise<TournamentListCounts> {
  const rows = await prisma.$queryRaw<Array<{ grp: number; total: bigint }>>`
    SELECT s.grp, COUNT(*) AS total FROM (
      SELECT ${GROUP_RANK_SQL} AS grp FROM v1_tournaments t WHERE ${buildFilterSql(query)}
    ) s GROUP BY s.grp`;
  const byRank = new Map(rows.map((row) => [row.grp, Number(row.total)]));
  const stageCounts = Object.fromEntries(STAGES.map((stage, rank) => [stage, byRank.get(rank) ?? 0])) as TournamentListCounts['stageCounts'];
  const hidden = query.completedPreview ? Math.max(0, stageCounts.completed - COMPLETED_PREVIEW_SIZE) : 0;
  return { total: [...byRank.values()].reduce((sum, count) => sum + count, 0) - hidden, stageCounts };
}
