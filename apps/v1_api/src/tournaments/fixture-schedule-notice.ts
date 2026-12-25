import { createHash } from 'node:crypto';
import type { Logger } from '@nestjs/common';
import { V1CompetitionKind, type Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import { LIVE_COMPETITION_WHERE } from '../common/competition/competition-visibility';
import { formatKstMonthDayTime } from '../common/kst-datetime';
import { nightPushAllowed } from '../common/quiet-hours';
import type { GameOperationClaim } from '../jobs/v1-game-operations-worker.service';
import { deliverReminderRows } from '../jobs/lineup-reminders/lineup-reminder.service';
import {
  notificationCopyFor,
  type NotificationCopyVars,
  type NotificationsService,
} from '../notifications/notifications.service';
import type { WebPushService } from '../notifications/web-push.service';
import type { AlimtalkRequest } from '../notifications/alimtalk/alimtalk-request';
import { isBracketPublished } from './tournament-detail.presenter';
import { ALL_COMPETITION_KINDS, findTournamentOnSurface, type TournamentSurfaceClient } from './tournament-surface-lookup';

/** A fixture as the notice sees it: who plays, when, where. `updatedAt` is only used to key the notice. */
export interface FixtureScheduleSnapshot {
  readonly id: string;
  readonly startAt: Date | null;
  readonly placeName: string | null;
  readonly updatedAt: Date;
  readonly hostTeamId: string | null;
  readonly hostTeamName: string | null;
  readonly awayTeamId: string | null;
  readonly awayTeamName: string | null;
}

/** Pre-change state of a fixture; only the fields a team is told about are compared. */
export type FixtureScheduleBefore = Pick<FixtureScheduleSnapshot, 'id' | 'startAt' | 'placeName' | 'hostTeamId' | 'awayTeamId'>;

/** One fixture from one team's point of view. */
export interface TeamFixtureEntry {
  readonly fixtureId: string;
  readonly teamId: string;
  readonly teamName: string | null;
  readonly opponentTeamId: string | null;
  readonly opponentName: string | null;
  readonly startAt: Date;
  readonly placeName: string | null;
  readonly versionMs: number;
  /** The team already had a start time for one of the captured fixtures before the change. */
  readonly wasScheduled: boolean;
}

export type FixtureScheduleNoticeType = 'competition_fixture_scheduled' | 'competition_fixture_changed';

export interface FixtureScheduleNotice {
  readonly type: FixtureScheduleNoticeType;
  readonly headline: TeamFixtureEntry;
  readonly others: number;
  readonly digest: string;
}

type ReadDb = TournamentSurfaceClient &
  Pick<Prisma.TransactionClient, 'v1TeamMatch' | 'v1TournamentRegistration' | 'v1TeamMembership'>;

const LIVE_FIXTURE_WHERE = { deletedAt: null, status: { notIn: ['cancelled', 'archived'] } } satisfies Prisma.V1TeamMatchWhereInput;

async function loadFixtureScheduleSnapshots(
  db: Pick<ReadDb, 'v1TeamMatch'>,
  where: Prisma.V1TeamMatchWhereInput,
): Promise<FixtureScheduleSnapshot[]> {
  const rows = await db.v1TeamMatch.findMany({
    where: { AND: [LIVE_FIXTURE_WHERE, where] },
    select: {
      id: true,
      startAt: true,
      placeName: true,
      updatedAt: true,
      hostTeamId: true,
      hostTeam: { select: { name: true } },
      approvedApplicantTeamId: true,
      approvedApplicantTeam: { select: { name: true } },
    },
  });
  return rows.map((row) => ({
    id: row.id,
    startAt: row.startAt,
    placeName: row.placeName,
    updatedAt: row.updatedAt,
    hostTeamId: row.hostTeamId,
    hostTeamName: row.hostTeam?.name ?? null,
    awayTeamId: row.approvedApplicantTeamId,
    awayTeamName: row.approvedApplicantTeam?.name ?? null,
  }));
}

/**
 * Captures the pre-change state of the given fixtures. Call it inside the operator's transaction, before the first
 * write, with the transaction client.
 */
export async function captureFixtureScheduleBefore(
  db: Pick<ReadDb, 'v1TeamMatch'>,
  fixtureIds: readonly string[],
): Promise<Map<string, FixtureScheduleBefore>> {
  const snapshots = await loadFixtureScheduleSnapshots(db, { id: { in: [...fixtureIds] } });
  return new Map(snapshots.map((snapshot) => [snapshot.id, snapshot]));
}

/** Same as {@link captureFixtureScheduleBefore} for every live fixture of a competition (a bracket-wide action). */
export async function captureCompetitionScheduleBefore(
  db: Pick<ReadDb, 'v1TeamMatch'>,
  competitionId: string,
): Promise<Map<string, FixtureScheduleBefore>> {
  const snapshots = await loadFixtureScheduleSnapshots(db, { OR: [{ leagueId: competitionId }, { tournamentId: competitionId }] });
  return new Map(snapshots.map((snapshot) => [snapshot.id, snapshot]));
}

/**
 * Captures the state the operator's action produced. Call it inside the same transaction, after the last write, and
 * hand the result to the notice: a later re-read could already include the next operator's edit, which would merge
 * two actions into one notice.
 */
export function captureFixtureScheduleAfter(
  db: Pick<ReadDb, 'v1TeamMatch'>,
  fixtureIds: readonly string[],
): Promise<FixtureScheduleSnapshot[]> {
  return loadFixtureScheduleSnapshots(db, { id: { in: [...fixtureIds] } });
}

/** Same as {@link captureFixtureScheduleAfter} for every live fixture of a competition (a bracket publish). */
export function captureCompetitionScheduleAfter(
  db: Pick<ReadDb, 'v1TeamMatch'>,
  competitionId: string,
): Promise<FixtureScheduleSnapshot[]> {
  return loadFixtureScheduleSnapshots(db, { OR: [{ leagueId: competitionId }, { tournamentId: competitionId }] });
}

function opponentOf(fixture: FixtureScheduleBefore, teamId: string): string | null | undefined {
  if (fixture.hostTeamId === teamId) return fixture.awayTeamId;
  if (fixture.awayTeamId === teamId) return fixture.hostTeamId;
  return undefined;
}

/**
 * Per team, the upcoming fixtures whose start, place or opponent differ from `before`. A fixture missing from
 * `before` (or one the team was not part of) counts as new. Fixtures without a start time are never announced.
 */
export function planFixtureScheduleEntries(input: {
  after: readonly FixtureScheduleSnapshot[];
  before?: ReadonlyMap<string, FixtureScheduleBefore>;
  now: Date;
}): Map<string, TeamFixtureEntry[]> {
  const byTeam = new Map<string, TeamFixtureEntry[]>();
  const scheduledBefore = new Set<string>();
  for (const previous of input.before?.values() ?? []) {
    if (previous.startAt === null) continue;
    if (previous.hostTeamId !== null) scheduledBefore.add(previous.hostTeamId);
    if (previous.awayTeamId !== null) scheduledBefore.add(previous.awayTeamId);
  }
  for (const fixture of input.after) {
    if (fixture.startAt === null || fixture.startAt.getTime() <= input.now.getTime()) continue;
    const sides = [
      { teamId: fixture.hostTeamId, teamName: fixture.hostTeamName, opponentTeamId: fixture.awayTeamId, opponentName: fixture.awayTeamName },
      { teamId: fixture.awayTeamId, teamName: fixture.awayTeamName, opponentTeamId: fixture.hostTeamId, opponentName: fixture.hostTeamName },
    ];
    const previous = input.before?.get(fixture.id);
    for (const side of sides) {
      if (side.teamId === null) continue;
      const previousOpponent = previous === undefined ? undefined : opponentOf(previous, side.teamId);
      const unchanged =
        previous !== undefined &&
        previousOpponent !== undefined &&
        previousOpponent === side.opponentTeamId &&
        previous.startAt?.getTime() === fixture.startAt.getTime() &&
        previous.placeName === fixture.placeName;
      if (unchanged) continue;
      const entries = byTeam.get(side.teamId) ?? [];
      entries.push({
        fixtureId: fixture.id,
        teamId: side.teamId,
        teamName: side.teamName,
        opponentTeamId: side.opponentTeamId,
        opponentName: side.opponentName,
        startAt: fixture.startAt,
        placeName: fixture.placeName,
        versionMs: fixture.updatedAt.getTime(),
        wasScheduled: scheduledBefore.has(side.teamId),
      });
      byTeam.set(side.teamId, entries);
    }
  }
  return byTeam;
}

/**
 * Owners and managers of each team, plus the active members on the competition roster. A user who belongs to
 * several of the given teams is listed under each of them.
 */
export function noticeRecipientsByTeam(input: {
  registrations: ReadonlyArray<{ teamId: string; players: ReadonlyArray<{ userId: string }> }>;
  memberships: ReadonlyArray<{ teamId: string; userId: string; role: string }>;
}): Map<string, Set<string>> {
  const activeMembers = new Set(input.memberships.map((membership) => `${membership.teamId}:${membership.userId}`));
  const recipients = new Map<string, Set<string>>();
  const add = (teamId: string, userId: string) => {
    const users = recipients.get(teamId) ?? new Set<string>();
    users.add(userId);
    recipients.set(teamId, users);
  };
  for (const membership of input.memberships) {
    if (membership.role === 'owner' || membership.role === 'manager') add(membership.teamId, membership.userId);
  }
  for (const registration of input.registrations) {
    for (const player of registration.players) {
      if (activeMembers.has(`${registration.teamId}:${player.userId}`)) add(registration.teamId, player.userId);
    }
  }
  return recipients;
}

function entryOrder(a: TeamFixtureEntry, b: TeamFixtureEntry): number {
  return a.startAt.getTime() - b.startAt.getTime() || (a.fixtureId < b.fixtureId ? -1 : a.fixtureId > b.fixtureId ? 1 : 0);
}

/**
 * Digest of everything the notice tells the user. It includes each fixture's `updatedAt`, so putting a fixture back
 * to an earlier time still produces a new notice, while re-announcing unchanged fixtures (e.g. a republish) does not.
 */
function bundleDigest(entries: readonly TeamFixtureEntry[]): string {
  const lines = [...entries]
    .sort((a, b) => (a.fixtureId < b.fixtureId ? -1 : a.fixtureId > b.fixtureId ? 1 : 0))
    .map((entry) =>
      [entry.fixtureId, entry.teamId, entry.startAt.getTime(), entry.placeName ?? '', entry.opponentTeamId ?? '', entry.versionMs].join('@'),
    );
  return createHash('sha256').update(lines.join('|')).digest('hex').slice(0, 32);
}

/** One notice per user: the earliest changed fixture across all of the user's teams, plus a count of the rest. */
export function buildNoticesByUser(
  entriesByTeam: ReadonlyMap<string, readonly TeamFixtureEntry[]>,
  recipientsByTeam: ReadonlyMap<string, ReadonlySet<string>>,
): Map<string, FixtureScheduleNotice> {
  const entriesByUser = new Map<string, Map<string, TeamFixtureEntry>>();
  for (const [teamId, entries] of entriesByTeam) {
    for (const userId of recipientsByTeam.get(teamId) ?? []) {
      const userEntries = entriesByUser.get(userId) ?? new Map<string, TeamFixtureEntry>();
      for (const entry of entries) if (!userEntries.has(entry.fixtureId)) userEntries.set(entry.fixtureId, entry);
      entriesByUser.set(userId, userEntries);
    }
  }
  const notices = new Map<string, FixtureScheduleNotice>();
  for (const [userId, byFixture] of entriesByUser) {
    const entries = [...byFixture.values()].sort(entryOrder);
    notices.set(userId, {
      type: entries.every((entry) => !entry.wasScheduled) ? 'competition_fixture_scheduled' : 'competition_fixture_changed',
      headline: entries[0],
      others: entries.length - 1,
      digest: bundleDigest(entries),
    });
  }
  return notices;
}

/** Body line: "9/30 (수) 01:10 · vs 상대 · 장소 · 외 2경기". Missing values are left out. */
export function fixtureScheduleMatchup(notice: Pick<FixtureScheduleNotice, 'headline' | 'others'>): string {
  const { headline, others } = notice;
  return [
    formatKstMonthDayTime(headline.startAt),
    headline.opponentName === null ? null : `vs ${headline.opponentName}`,
    headline.placeName,
    others > 0 ? `외 ${others}경기` : null,
  ]
    .filter((part): part is string => part !== null && part !== '')
    .join(' · ');
}

/** Alimtalk content of a schedule notice: the headline fixture, with the other changed fixtures counted. */
export function fixtureScheduleAlimtalk(notice: FixtureScheduleNotice, competitionTitle: string): AlimtalkRequest {
  const { headline, others } = notice;
  return {
    template: 'fixture_schedule',
    prefField: 'teamMatchEnabled',
    changed: notice.type === 'competition_fixture_changed',
    competition: competitionTitle,
    match: `${headline.teamName ?? '우리 팀'} vs ${headline.opponentName ?? '상대 미정'}${others > 0 ? ` 외 ${others}경기` : ''}`,
    when: formatKstMonthDayTime(headline.startAt),
    place: headline.placeName,
  };
}

export interface FixtureScheduleNoticeDeps {
  readonly prisma: PrismaService;
  readonly notifications: Pick<NotificationsService, 'emitToManyDeferred'>;
}

/** What an operator action's transaction read around its writes; the input to the notices sent after it commits. */
export interface FixtureScheduleChange {
  readonly before: ReadonlyMap<string, FixtureScheduleBefore>;
  readonly after: readonly FixtureScheduleSnapshot[];
}

/** Sends the notices of an operator action once its transaction has committed. */
export type FixtureScheduleAnnouncer = (
  competitionId: string,
  after: readonly FixtureScheduleSnapshot[],
  before: ReadonlyMap<string, FixtureScheduleBefore>,
) => void;

export interface FixtureScheduleNoticeInput {
  readonly competitionId: string;
  /** The fixtures the operator action touched, as captured inside its transaction. */
  readonly after: readonly FixtureScheduleSnapshot[];
  /** Pre-change state; omit when every fixture is new to its teams. */
  readonly before?: ReadonlyMap<string, FixtureScheduleBefore>;
  readonly now?: Date;
}

interface PlannedNoticeGroup {
  readonly notice: FixtureScheduleNotice;
  readonly userIds: readonly string[];
}

interface PlannedFixtureNotices {
  readonly competition: { readonly id: string; readonly title: string; readonly kind: V1CompetitionKind };
  readonly groups: readonly PlannedNoticeGroup[];
}

/**
 * Works out who is told what, without sending anything. Null when nothing goes out: a deleted or on-hold competition,
 * a tournament whose bracket is not public yet (publishing announces it), or no fixture that changed for a team.
 */
async function planFixtureScheduleNotices(db: ReadDb, input: FixtureScheduleNoticeInput): Promise<PlannedFixtureNotices | null> {
  const now = input.now ?? new Date();
  const competition = await findTournamentOnSurface(db, ALL_COMPETITION_KINDS, {
    where: { id: input.competitionId, ...LIVE_COMPETITION_WHERE },
    select: { id: true, title: true, kind: true, bracketPublishedAt: true, bracketPublishScheduledAt: true },
  });
  if (competition === null) return null;
  const kind = competition.kind ?? V1CompetitionKind.regular_tournament;
  if (kind !== V1CompetitionKind.regular_league && !isBracketPublished(competition.bracketPublishedAt, competition.bracketPublishScheduledAt, now)) return null;

  const entriesByTeam = planFixtureScheduleEntries({ after: input.after, before: input.before, now });
  const teamIds = [...entriesByTeam.keys()];
  if (teamIds.length === 0) return null;

  const [registrations, memberships] = await Promise.all([
    db.v1TournamentRegistration.findMany({
      where: { tournamentId: input.competitionId, teamId: { in: teamIds }, status: 'confirmed' },
      select: { teamId: true, players: { where: { removedAt: null }, select: { userId: true } } },
    }),
    db.v1TeamMembership.findMany({
      where: { teamId: { in: teamIds }, status: 'active' },
      select: { teamId: true, userId: true, role: true },
    }),
  ]);
  const notices = buildNoticesByUser(entriesByTeam, noticeRecipientsByTeam({ registrations, memberships }));

  const groups = new Map<string, { notice: FixtureScheduleNotice; userIds: string[] }>();
  for (const [userId, notice] of notices) {
    const group = groups.get(`${notice.type}:${notice.digest}`) ?? { notice, userIds: [] };
    group.userIds.push(userId);
    groups.set(`${notice.type}:${notice.digest}`, group);
  }
  return { competition: { id: competition.id, title: competition.title, kind }, groups: [...groups.values()] };
}

const noticeTargetId = (plan: PlannedFixtureNotices, notice: FixtureScheduleNotice) =>
  plan.competition.kind === V1CompetitionKind.regular_league
    ? notice.headline.fixtureId
    : `${plan.competition.id}:${notice.headline.fixtureId}`;

/** Recipients of one planned notice share a businessKey, which each user's notification row suffixes with their id. */
const noticeBusinessKey = (plan: PlannedFixtureNotices, notice: FixtureScheduleNotice) =>
  `fixture-schedule:${plan.competition.id}:${notice.digest}`;

/**
 * Tells the teams on the changed fixtures (owners, managers and roster players) about the new schedule: one notice per
 * user per call, built from the user's earliest changed fixture. Nothing goes out for a deleted or on-hold competition,
 * or for a tournament whose bracket is not public yet (publishing announces it).
 */
export async function sendFixtureScheduleNotices(deps: FixtureScheduleNoticeDeps, input: FixtureScheduleNoticeInput): Promise<void> {
  const plan = await planFixtureScheduleNotices(deps.prisma, input);
  if (plan === null) return;
  for (const { notice, userIds } of plan.groups) {
    const vars: NotificationCopyVars = { title: plan.competition.title, matchup: fixtureScheduleMatchup(notice) };
    deps.notifications.emitToManyDeferred(async () => [...userIds], notice.type, noticeTargetId(plan, notice), undefined, {
      vars,
      businessKey: noticeBusinessKey(plan, notice),
      competitionKind: plan.competition.kind,
      alimtalk: fixtureScheduleAlimtalk(notice, plan.competition.title),
    });
  }
}

/** Fire-and-forget wrapper for operator actions: a failed lookup never breaks the already-committed change. */
export function notifyFixtureSchedule(
  deps: FixtureScheduleNoticeDeps,
  input: FixtureScheduleNoticeInput,
  logger: Pick<Logger, 'warn'>,
): void {
  void sendFixtureScheduleNotices(deps, input).catch((error: unknown) => {
    logger.warn(`경기 일정 알림 준비 실패 (competition=${input.competitionId}): ${String(error)}`);
  });
}

export interface FixtureScheduleTxDelivery {
  readonly webPush?: WebPushService;
  /** The outbox claim: pushes wait in `claim.afterCommit` so a rolled-back transaction never announces anything. */
  readonly claim?: GameOperationClaim;
}

/**
 * Worker-side delivery: writes the notification rows through the handler's own transaction, so a handler that
 * completes has durably recorded its notices (`NotificationsService.emitToManyDeferred` runs on another connection
 * and swallows failures). Tournaments only — the worker paths that announce a schedule (scheduled bracket publish,
 * bracket advancement) have no league counterpart, and league titles come from a different copy table.
 */
export async function deliverFixtureScheduleNoticesInTx(
  tx: Prisma.TransactionClient,
  input: FixtureScheduleNoticeInput,
  delivery: FixtureScheduleTxDelivery,
): Promise<void> {
  const plan = await planFixtureScheduleNotices(tx, input);
  if (plan === null) return;
  if (plan.competition.kind === V1CompetitionKind.regular_league) {
    throw new Error('Worker-side fixture schedule notices are tournament-only');
  }
  const now = input.now ?? new Date();
  for (const { notice, userIds } of plan.groups) {
    const targetId = noticeTargetId(plan, notice);
    const copy = notificationCopyFor(notice.type, 'tournament', targetId, {
      title: plan.competition.title,
      matchup: fixtureScheduleMatchup(notice),
    });
    const businessKey = noticeBusinessKey(plan, notice);
    const alimtalk = fixtureScheduleAlimtalk(notice, plan.competition.title);
    await deliverReminderRows(
      tx,
      userIds.map((userId) => ({
        userId,
        targetType: 'tournament' as const,
        targetId,
        title: copy.title,
        body: copy.defaultBody,
        deepLink: copy.deepLink,
        businessKey: `${businessKey}:${userId}`,
        alimtalk,
      })),
      {
        prefField: 'teamMatchEnabled',
        webPush: delivery.webPush,
        claim: delivery.claim,
        push: nightPushAllowed(now, notice.headline.startAt),
      },
    );
  }
}
