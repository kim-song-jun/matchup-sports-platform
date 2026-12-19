import {
  planFixtureScheduleEntries,
  type FixtureScheduleNoticeInput,
} from '../../src/tournaments/fixture-schedule-notice';

export type FixtureRow = Record<string, unknown>;

/** The moment the notice planner treats as "now" in unit specs; fixtures after it are upcoming. */
export const NOTICE_NOW = new Date('2026-12-01T00:00:00Z');

/** Evaluates the where shapes the schedule capture and its callers use: equality, null, in, notIn, not, AND, OR. */
export function matchesWhere(row: FixtureRow, where: FixtureRow): boolean {
  return Object.entries(where).every(([key, expected]) => {
    if (key === 'AND') return (expected as FixtureRow[]).every((part) => matchesWhere(row, part));
    if (key === 'OR') return (expected as FixtureRow[]).some((part) => matchesWhere(row, part));
    const actual = row[key] ?? null;
    if (expected !== null && typeof expected === 'object' && !(expected instanceof Date)) {
      const filter = expected as { in?: unknown[]; notIn?: unknown[]; not?: unknown };
      if (filter.in !== undefined) return filter.in.includes(actual);
      if (filter.notIn !== undefined) return !filter.notIn.includes(actual);
      if ('not' in filter) return actual !== filter.not;
      throw new Error(`unsupported filter on ${key}`);
    }
    return actual === expected;
  });
}

/** True for the `findMany` the schedule capture issues (its where is `{ AND: [liveFixture, scope] }`). */
export const isScheduleCapture = (where: unknown): boolean =>
  typeof where === 'object' && where !== null && Array.isArray((where as { AND?: unknown }).AND);

/**
 * What `v1TeamMatch.findMany` returns for a schedule capture: the rows matching its where, in the select shape.
 * A row needs `id`, `startAt`, `placeName`, `hostTeamId` and `approvedApplicantTeamId`; `deletedAt`/`status` default
 * to a live fixture.
 */
export function scheduleCaptureRows(rows: readonly FixtureRow[], where: FixtureRow) {
  return rows
    .map((row): FixtureRow => ({ deletedAt: null, status: 'matched', ...row }))
    .filter((row) => matchesWhere(row, where))
    .map((row) => ({
      id: row.id as string,
      startAt: (row.startAt ?? null) as Date | null,
      placeName: (row.placeName ?? null) as string | null,
      updatedAt: (row.updatedAt ?? new Date('2026-11-30T00:00:00Z')) as Date,
      hostTeamId: (row.hostTeamId ?? null) as string | null,
      hostTeam: row.hostTeamId == null ? null : { name: `${String(row.hostTeamId)}-name` },
      approvedApplicantTeamId: (row.approvedApplicantTeamId ?? null) as string | null,
      approvedApplicantTeam: row.approvedApplicantTeamId == null ? null : { name: `${String(row.approvedApplicantTeamId)}-name` },
    }));
}

/** The teams the notice planner would tell for what an operator action captured, nearest to the real send. */
export function toldTeams(change: Pick<FixtureScheduleNoticeInput, 'after' | 'before'>): string[] {
  return [...planFixtureScheduleEntries({ after: change.after, before: change.before, now: NOTICE_NOW }).keys()].sort();
}
