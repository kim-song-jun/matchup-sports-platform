import { randomInt } from 'node:crypto';
import { ConflictException, Injectable, Logger, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma, type V1TournamentSlotKind } from '@prisma/client';
import type { V1AuthUser } from '../../auth/v1-auth-user';
import { AdminContextService, type V1TournamentManager } from '../../common/admin-context.service';
import { GamesService } from '../../games/games.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { lockGameRows } from '../../games/roster/game-row-lock';
import { assignLeagueFixtureSideInTx } from '../../league-matches/league-fixture-side-assignment';
import { promoteLeagueWhenSlotsFilledInTx } from '../../league-matches/league-slot-status';
import { PrismaService } from '../../prisma/prisma.service';
import { assertNotInOtherGroupInTx, assignTournamentFixtureSideInTx, ensureGroupPhaseTeamsInTx, recalculateStandingsInTx, releaseUnusedGroupTeamsInTx, type GroupEnrollment } from '../tournament-bracket-tx';
import {
  captureCompetitionScheduleBefore,
  captureFixtureScheduleAfter,
  captureFixtureScheduleBefore,
  notifyFixtureSchedule,
  type FixtureScheduleAnnouncer,
} from '../fixture-schedule-notice';
import { adminBracketSlotInclude, serializeAdminBracketSlot } from './admin-bracket-view';
import { ALL_COMPETITION_KINDS, findTournamentOnSurface } from '../tournament-surface-lookup';
import { syncByeSlotInTx } from './bye-slot-sync';
import { moveByeInTx } from './move-bye';
import type { MoveByeDto } from './dto/tournament-slot.dto';
import { setByeSideInTx } from './bye-side';
import { lockCompetitionForBracketMutationInTx, lockCompetitionForSlotReleaseInTx } from './competition-bracket-lock';
import { fillSlotsFromStandings, previewGroupRankStandings, type FillOverride } from './group-rank-fill';
import { assertBracketTrackRegistrationEligible } from './bracket-track-eligibility';
import { pickBalancedGroupAssignments } from './random-assignment';
import { previewFinalistAssignment, applyFinalistAssignment } from './finalist-assignment';
import type { FinalistAssignmentDto } from './dto/finalist-assignment.dto';
import { applyCrossGroupRound12, previewCrossGroupRound12 } from './cross-group-round12';
import type { CrossGroupRound12Dto } from './dto/cross-group-round12.dto';
import { assertSlotFixturesNotStarted, isSlotFixtureStarted, loadSlotUsingFixtures, sidesUsingSlot } from './slot-fixtures';

type Tx = Prisma.TransactionClient;

export type SlotMutationContext = {
  admin: V1TournamentManager;
  adminContext: AdminContextService;
  games: GamesService;
};

export type GroupTeamRelease = { groupId: string; registrationId: string };

/** 후보를 조별로 모아 조마다 한 번씩 해제하고, 순위 재계산은 배치 끝에 한 번만 수행한다. */
async function releaseGroupTeams(
  tx: Tx,
  ctx: SlotMutationContext,
  tournamentId: string,
  releases: readonly GroupTeamRelease[],
  options: { deferStandings?: boolean } = {},
): Promise<string[]> {
  const byGroup = new Map<string, string[]>();
  for (const { groupId, registrationId } of releases) byGroup.set(groupId, [...(byGroup.get(groupId) ?? []), registrationId]);
  const pendingStandingsGroupIds: string[] = [];
  for (const [groupId, registrationIds] of byGroup) {
    const { standingsRecalculationNeeded } = await releaseUnusedGroupTeamsInTx(
      tx,
      ctx.admin,
      tournamentId,
      groupId,
      registrationIds,
      { deferStandings: true },
    );
    if (standingsRecalculationNeeded) pendingStandingsGroupIds.push(groupId);
  }
  if (options.deferStandings !== true && pendingStandingsGroupIds.length > 0) {
    const recalculated = await recalculateStandingsInTx(tx, tournamentId);
    await ctx.adminContext.logAdminAction(
      ctx.admin,
      {
        action: 'tournament.bracket.standings.recalculate_auto',
        targetType: 'tournament',
        targetId: tournamentId,
        afterJson: {
          trigger: 'slot_group_team_release',
          ...(pendingStandingsGroupIds.length === 1 ? { groupId: pendingStandingsGroupIds[0] } : {}),
          groupIds: pendingStandingsGroupIds,
          ...recalculated.audit,
        },
      },
      tx,
    );
    return [];
  }
  return pendingStandingsGroupIds;
}

type GroupTeamLedger = {
  releases: GroupTeamRelease[];
  enrollments: GroupEnrollment[];
  deferredEnrollStandingsGroupIds: Set<string>;
};

/** 모든 자리 변경이 끝난 뒤에만 부른다: 이전 팀 편성을 풀고, 새 편성의 조 중복 검사 뒤, 순위 재계산을 한 번만 실행한다. */
async function settleGroupTeams(tx: Tx, ctx: SlotMutationContext, tournamentId: string, ledger: GroupTeamLedger): Promise<void> {
  const releasedStandingsGroupIds = await releaseGroupTeams(tx, ctx, tournamentId, ledger.releases, { deferStandings: true });
  for (const { groupId, registrationId } of ledger.enrollments) {
    await assertNotInOtherGroupInTx(tx, { tournamentId, groupId, registrationIds: [registrationId] });
  }
  const affectedGroupIds = [...new Set([...releasedStandingsGroupIds, ...ledger.deferredEnrollStandingsGroupIds])];
  if (affectedGroupIds.length > 0) {
    const recalculated = await recalculateStandingsInTx(tx, tournamentId);
    await ctx.adminContext.logAdminAction(
      ctx.admin,
      {
        action: 'tournament.bracket.standings.recalculate_auto',
        targetType: 'tournament',
        targetId: tournamentId,
        afterJson: {
          trigger: releasedStandingsGroupIds.length > 0 ? 'slot_group_team_release' : 'fixture_group_team_enroll',
          ...(affectedGroupIds.length === 1 ? { groupId: affectedGroupIds[0] } : {}),
          groupIds: affectedGroupIds,
          ...recalculated.audit,
        },
      },
      tx,
    );
  }
}

// 자리 하나가 경기 수십 개에 닿고 조 편성은 순위 재계산까지 한다 — 템플릿 실행기와 같은 상한.
const SLOT_TRANSACTION_OPTIONS = { timeout: 45_000, maxWait: 5_000 } as const;

const slotNotFound = () => new NotFoundException({ code: 'SLOT_NOT_FOUND', message: '자리를 찾을 수 없어요.' });
const alreadyPlaced = () =>
  new ConflictException({ code: 'SLOT_TEAM_ALREADY_PLACED', message: '이미 다른 자리에 들어간 팀이에요.' });

async function assertPlaceable(
  tx: Tx,
  slot: { id: string; tournamentId: string; kind: V1TournamentSlotKind; entryScope?: string; groupId: string | null; group?: { phase: string; bracketTrack: string } | null },
  registrationId: string,
): Promise<void> {
  const registration = await tx.v1TournamentRegistration.findFirst({
    where: { id: registrationId, tournamentId: slot.tournamentId },
    select: { status: true },
  });
  if (registration === null || registration.status !== 'confirmed') {
    throw new UnprocessableEntityException({
      code: 'SLOT_REGISTRATION_INVALID',
      message: '이 대회에서 확정된 팀만 자리에 넣을 수 있어요.',
    });
  }
  // 유일 제약은 같은 kind 끼리만 막는다. 서비스는 결선 진출 자리의 kind 간 중복도 막는다.
  const exclusiveKinds: V1TournamentSlotKind[] = slot.kind === 'GROUP_RANK' ? ['GROUP_RANK', 'BYE']
    : slot.kind === 'BYE' ? ['ENTRY', 'BYE', 'GROUP_RANK'] : ['ENTRY', 'BYE'];
  const group = slot.groupId === null ? null : await tx.v1TournamentGroup.findUnique({
    where: { id: slot.groupId }, select: { phase: true },
  });
  // 조별 ENTRY를 가진 팀도 결선 BYE로 진출할 수 있다. 결선 안의 중복은 계속 막는다.
  const stageEntry = slot.kind === 'ENTRY' && group?.phase === 'group';
  const placed = await tx.v1TournamentSlot.findFirst({
    where: { tournamentId: slot.tournamentId, ...(slot.entryScope && slot.entryScope !== 'legacy' ? { entryScope: slot.entryScope } : {}), registrationId, kind: { in: exclusiveKinds }, id: { not: slot.id },
      ...(slot.kind === 'BYE' ? { NOT: { kind: 'ENTRY', group: { is: { phase: 'group' } } } }
        : stageEntry ? { kind: 'ENTRY' as const } : {}),
    },
    select: { id: true },
  });
  if (placed !== null) throw alreadyPlaced();
  if (
    slot.kind === 'GROUP_RANK' && slot.groupId !== null && slot.group?.phase !== 'group' &&
    (slot.group?.bracketTrack === 'upper' || slot.group?.bracketTrack === 'lower')
  ) {
    await assertBracketTrackRegistrationEligible(tx, {
      tournamentId: slot.tournamentId,
      groupId: slot.groupId,
      bracketTrack: slot.group.bracketTrack,
      registrationId,
      slotId: slot.id,
    });
  }
}

async function assignSlotCore(
  tx: Tx,
  ctx: SlotMutationContext,
  slotId: string,
  registrationId: string | null,
  ledger: GroupTeamLedger,
): Promise<{ tournamentId: string; fixtureIds: string[] }> {
  const slot = await tx.v1TournamentSlot.findUnique({
    where: { id: slotId },
    select: {
      id: true,
      tournamentId: true,
      kind: true,
      entryScope: true,
      groupId: true,
      position: true,
      byeSortOrder: true,
      registrationId: true,
      group: { select: { phase: true, bracketTrack: true } },
    },
  });
  if (slot === null) throw slotNotFound();
  const competition = await findTournamentOnSurface(tx, ALL_COMPETITION_KINDS, {
    where: { id: slot.tournamentId, deletedAt: null },
    select: { id: true, kind: true },
  });
  if (competition === null) {
    throw new NotFoundException({ code: 'TOURNAMENT_NOT_FOUND', message: '대회를 찾을 수 없어요.' });
  }
  if (slot.registrationId === registrationId) return { tournamentId: slot.tournamentId, fixtureIds: [] };
  if (registrationId !== null) await assertPlaceable(tx, slot, registrationId);

  const fixtures = await loadSlotUsingFixtures(tx, [slot.id]);
  assertSlotFixturesNotStarted(fixtures);
  // 게임 행을 id 순으로 먼저 잡는다 — 결과 확정·명단 워커와 같은 순서라 교착하지 않는다.
  await lockGameRows(tx, fixtures.flatMap((fixture) => (fixture.game === null ? [] : [fixture.game.id])));

  try {
    await tx.v1TournamentSlot.update({ where: { id: slot.id }, data: { registrationId } });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw alreadyPlaced();
    throw error;
  }
  if (slot.kind === 'BYE' || slot.byeSortOrder != null) await syncByeSlotInTx(tx, slot, registrationId);
  // ENTRY의 조 편성은 경기가 모두 삭제된 뒤에도 자리 자체를 기준으로 정리한다.
  if (slot.kind === 'ENTRY' && slot.groupId !== null) {
    const group = await tx.v1TournamentGroup.findUnique({ where: { id: slot.groupId }, select: { phase: true } });
    if (group?.phase === 'group') {
      if (slot.registrationId !== null) ledger.releases.push({ groupId: slot.groupId, registrationId: slot.registrationId });
      ledger.enrollments.push(...await ensureGroupPhaseTeamsInTx(tx, ctx.admin, slot.tournamentId, slot.groupId, group.phase,
        [registrationId], {
          deferOtherGroupCheck: true,
          deferStandings: true,
          deferredStandingsGroupIds: ledger.deferredEnrollStandingsGroupIds,
        }));
    }
  }
  for (const fixture of fixtures) {
    if (fixture.groupPhase === 'group' && fixture.groupId !== null && slot.registrationId !== null) {
      ledger.releases.push({ groupId: fixture.groupId, registrationId: slot.registrationId });
    }
    for (const side of sidesUsingSlot(fixture, slot.id)) {
      if (competition.kind === 'regular_league') {
        await assignLeagueFixtureSideInTx(tx, ctx, ctx.admin, { teamMatchId: fixture.id, side, registrationId });
      } else {
        await assignTournamentFixtureSideInTx(tx, ctx, ctx.admin, {
          fixtureId: fixture.id,
          side,
          registrationId,
          enrollmentSink: ledger.enrollments,
          deferStandings: true,
          deferredStandingsGroupIds: ledger.deferredEnrollStandingsGroupIds,
        });
      }
    }
  }
  const fixtureIds = fixtures.map((fixture) => fixture.id);
  await ctx.adminContext.logAdminAction(
    ctx.admin,
    {
      action: 'tournament.slot.assign',
      targetType: 'tournament_slot',
      targetId: slot.id,
      beforeJson: { registrationId: slot.registrationId },
      afterJson: { registrationId, teamMatchIds: fixtureIds },
    },
    tx,
  );
  // League: once no side is empty, move to in-progress like the bulk generator (on-hold and finished are untouched).
  if (competition.kind === 'regular_league') await promoteLeagueWhenSlotsFilledInTx(tx, competition.id);
  return { tournamentId: slot.tournamentId, fixtureIds };
}

/**
 * 자리 하나를 바꾸고 그 자리를 쓰는 경기 전부에 반영한다. **호출자가 이미
 * `lockCompetitionForBracketMutationInTx` 를 잡은 트랜잭션**에서만 부른다. 영향 경기 id(오름차순)를 돌려준다.
 */
export async function assignSlotInTx(
  tx: Tx,
  ctx: SlotMutationContext,
  slotId: string,
  registrationId: string | null,
): Promise<string[]> {
  const ledger: GroupTeamLedger = { releases: [], enrollments: [], deferredEnrollStandingsGroupIds: new Set() };
  const { tournamentId, fixtureIds } = await assignSlotCore(tx, ctx, slotId, registrationId, ledger);
  await settleGroupTeams(tx, ctx, tournamentId, ledger);
  return fixtureIds;
}

export type SlotChange = { slotId: string; registrationId: string | null };

/**
 * 여러 자리를 한 번에 바꾼다(맞바꾸기·무작위 채우기·순위대로 채우기). 바뀔 자리를 **먼저 모두 비운 뒤** 새 값을
 * 넣어 같은 팀이 두 자리에 겹치는 순간을 만들지 않고, 이전 팀의 조 편성 해제는 마지막에 한 번만 판정한다.
 * `assignSlotInTx` 와 같이 호출자가 레인 잠금을 이미 잡은 트랜잭션에서 부른다.
 */
export async function assignSlotsBatchInTx(
  tx: Tx,
  ctx: SlotMutationContext,
  changes: readonly SlotChange[],
): Promise<string[]> {
  if (changes.length === 0) return [];
  const slotIds = changes.map((change) => change.slotId);
  if (new Set(slotIds).size !== slotIds.length) {
    throw new UnprocessableEntityException({ code: 'SLOT_CHANGE_DUPLICATED', message: '같은 자리를 한 번에 두 번 바꿀 수 없어요.' });
  }
  const rows = await tx.v1TournamentSlot.findMany({
    where: { id: { in: slotIds } },
    select: { id: true, tournamentId: true, registrationId: true },
  });
  if (rows.length !== slotIds.length) throw slotNotFound();
  const tournamentIds = new Set(rows.map((row) => row.tournamentId));
  if (tournamentIds.size > 1) {
    throw new UnprocessableEntityException({ code: 'SLOT_CHANGE_CROSS_TOURNAMENT', message: '한 번에 한 대회의 자리만 바꿀 수 있어요.' });
  }
  const tournamentId = rows[0].tournamentId;
  const current = new Map(rows.map((row) => [row.id, row.registrationId]));
  const ordered = [...changes].sort((a, b) => (a.slotId < b.slotId ? -1 : a.slotId > b.slotId ? 1 : 0));

  // 게임 행을 한꺼번에 id 순으로 잡아 자리마다 따로 잡을 때 생기는 순서 뒤섞임을 없앤다.
  const fixtures = await loadSlotUsingFixtures(tx, slotIds);
  await lockGameRows(tx, fixtures.flatMap((fixture) => (fixture.game === null ? [] : [fixture.game.id])));

  const ledger: GroupTeamLedger = { releases: [], enrollments: [], deferredEnrollStandingsGroupIds: new Set() };
  const affected = new Set<string>();
  for (const change of ordered) {
    const before = current.get(change.slotId) ?? null;
    if (before !== null && before !== change.registrationId) {
      (await assignSlotCore(tx, ctx, change.slotId, null, ledger)).fixtureIds.forEach((id) => affected.add(id));
    }
  }
  for (const change of ordered) {
    if (change.registrationId === null) continue;
    (await assignSlotCore(tx, ctx, change.slotId, change.registrationId, ledger)).fixtureIds.forEach((id) => affected.add(id));
  }
  await settleGroupTeams(tx, ctx, tournamentId, ledger);
  return [...affected].sort();
}

/**
 * 등록이 `confirmed` 를 벗어나는 전이가 부른다. 그 팀이 들어간 자리를 비우되, 시작된 경기를 쓰는 자리는
 * 기록을 지키려고 그대로 둔다. 잠금은 보류 리그도 통과하는 해제용 변형이다.
 */
export async function releaseSlotsForRegistrationInTx(
  tx: Tx,
  ctx: SlotMutationContext,
  registrationId: string,
): Promise<void> {
  const registration = await tx.v1TournamentRegistration.findUnique({ where: { id: registrationId }, select: { tournamentId: true } });
  if (registration === null) return;
  const competition = await findTournamentOnSurface(tx, ALL_COMPETITION_KINDS, {
    where: { id: registration.tournamentId },
    select: { id: true, kind: true },
  });
  if (competition === null) return;
  // 자리가 있는지 먼저 보고 잠금을 건너뛰면 안 된다 — 동시에 자리를 넣는 트랜잭션이 아직 이 등록을 confirmed 로 읽을 수 있다.
  await lockCompetitionForSlotReleaseInTx(tx, competition);
  const held = await tx.v1TournamentSlot.findMany({
    where: { tournamentId: competition.id, registrationId },
    select: { id: true },
    orderBy: { id: 'asc' },
  });
  if (held.length === 0) return;
  const fixtures = await loadSlotUsingFixtures(tx, held.map((slot) => slot.id));
  const ledger: GroupTeamLedger = { releases: [], enrollments: [], deferredEnrollStandingsGroupIds: new Set() };
  for (const slot of held) {
    const using = fixtures.filter((fixture) => fixture.homeSlotId === slot.id || fixture.awaySlotId === slot.id);
    if (using.some(isSlotFixtureStarted)) continue;
    await assignSlotCore(tx, ctx, slot.id, null, ledger);
  }
  await settleGroupTeams(tx, ctx, competition.id, ledger);
}

@Injectable()
export class TournamentSlotService {
  private readonly logger = new Logger(TournamentSlotService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly adminContext: AdminContextService,
    private readonly games: GamesService,
    private readonly notifications: NotificationsService,
  ) {}

  /**
   * Tells the teams on the fixtures a slot change moved about their schedule, once the transaction has committed
   * (fixture-schedule-notice.ts). `after`/`before` are what the transaction itself read around its writes.
   */
  private readonly announce: FixtureScheduleAnnouncer = (competitionId, after, before) => {
    notifyFixtureSchedule({ prisma: this.prisma, notifications: this.notifications }, { competitionId, after, before }, this.logger);
  };

  private context(admin: V1TournamentManager): SlotMutationContext {
    return { admin, adminContext: this.adminContext, games: this.games };
  }

  private async loadCompetition(db: PrismaService | Tx, competitionId: string) {
    const competition = await findTournamentOnSurface(db, ALL_COMPETITION_KINDS, {
      where: { id: competitionId, deletedAt: null },
      select: { id: true, kind: true, format: true },
    });
    if (competition === null) {
      throw new NotFoundException({ code: 'TOURNAMENT_NOT_FOUND', message: '대회를 찾을 수 없어요.' });
    }
    return competition;
  }

  /** `GamesService` 를 따로 받지 않는 호출자(등록 서비스)를 위한 얇은 래퍼. */
  releaseForRegistrationInTx(tx: Tx, admin: V1TournamentManager, registrationId: string): Promise<void> {
    return releaseSlotsForRegistrationInTx(tx, this.context(admin), registrationId);
  }

  async assignSlot(user: V1AuthUser, slotId: string, registrationId: string | null, swapSlotId?: string, expectedRegistrationId?: string | null) {
    const admin = await this.adminContext.getTournamentMutationAdmin(user.id, { slotId });
    const slot = await this.prisma.v1TournamentSlot.findUnique({ where: { id: slotId }, select: { tournamentId: true, group: { select: { phase: true } } } });
    if (slot === null) throw slotNotFound();
    const competition = await this.loadCompetition(this.prisma, slot.tournamentId);
    if (competition.format === 'league_knockouts' && slot.group?.phase !== 'group') throw new ConflictException({ code: 'MULTI_FINAL_SELECTION_REQUIRED', message: '토너먼트 설정에서 진출팀을 편집한 뒤 대진을 다시 생성해 주세요.' });
    const { result, scheduleBefore, scheduleAfter } = await this.prisma.$transaction(async (tx) => {
      await lockCompetitionForBracketMutationInTx(tx, competition);
      const scheduleBefore = await captureFixtureScheduleBefore(
        tx,
        (await loadSlotUsingFixtures(tx, swapSlotId ? [slotId, swapSlotId] : [slotId])).map((fixture) => fixture.id),
      );
      let affectedTeamMatchIds: string[];
      if (swapSlotId) {
        const rows = await tx.v1TournamentSlot.findMany({ where: { tournamentId: competition.id, id: { in: [slotId, swapSlotId] } } });
        const target = rows.find(row => row.id === slotId), other = rows.find(row => row.id === swapSlotId);
        const isByeSwap = Boolean(target && (target.byeSortOrder != null || target.kind === 'BYE' || other?.kind === 'BYE' || other?.byeSortOrder != null));
        if (!target || !other || other.id === target.id ||
          (isByeSwap && (target.byeSortOrder == null || other.groupId !== target.groupId || !registrationId || target.registrationId !== expectedRegistrationId)) ||
          (!isByeSwap && (target.kind !== 'ENTRY' || other.kind !== 'ENTRY' || target.entryScope !== other.entryScope ||
            (expectedRegistrationId !== undefined && target.registrationId !== expectedRegistrationId))) ||
          other.registrationId !== registrationId) {
          throw new ConflictException({ code: 'BYE_SIDE_STALE', message: '팀 배정이 바뀌었어요. 새로고침 후 확인해 주세요.' });
        }
        affectedTeamMatchIds = await assignSlotsBatchInTx(tx, this.context(admin), [
          { slotId, registrationId }, { slotId: swapSlotId, registrationId: target.registrationId },
        ]);
      } else affectedTeamMatchIds = await assignSlotInTx(tx, this.context(admin), slotId, registrationId);
      const row = await tx.v1TournamentSlot.findUniqueOrThrow({ where: { id: slotId }, include: adminBracketSlotInclude });
      return {
        result: { slot: serializeAdminBracketSlot(row), affectedTeamMatchIds },
        scheduleBefore,
        scheduleAfter: await captureFixtureScheduleAfter(tx, affectedTeamMatchIds),
      };
    }, SLOT_TRANSACTION_OPTIONS);
    this.announce(competition.id, scheduleAfter, scheduleBefore);
    return result;
  }

  async setByeSide(user: V1AuthUser, slotId: string, side: 'HOME' | 'AWAY', expectedSide: 'HOME' | 'AWAY', move?: MoveByeDto) {
    const admin = await this.adminContext.getTournamentMutationAdmin(user.id, { slotId });
    const slot = await this.prisma.v1TournamentSlot.findUnique({ where: { id: slotId }, select: { tournamentId: true } });
    if (!slot) throw slotNotFound();
    const competition = await this.loadCompetition(this.prisma, slot.tournamentId);
    const { result, notice } = await this.prisma.$transaction(async (tx) => {
      await lockCompetitionForBracketMutationInTx(tx, competition);
      // A side swap keeps both opponents, so only a move changes who plays whom.
      if (!move) return { result: await setByeSideInTx(tx, this.context(admin), competition.id, slotId, side, expectedSide), notice: null };
      const scheduleBefore = await captureFixtureScheduleBefore(tx, [move.sourceFixtureId, move.targetFixtureId]);
      const moved = await moveByeInTx(tx, this.context(admin), competition.id, slotId, move.sourceFixtureId, expectedSide, move.targetFixtureId, side, move.expectedOrigin);
      return { result: moved, notice: { before: scheduleBefore, after: await captureFixtureScheduleAfter(tx, moved.affectedTeamMatchIds) } };
    }, SLOT_TRANSACTION_OPTIONS);
    if (notice !== null) this.announce(competition.id, notice.after, notice.before);
    return result;
  }

  async randomFill(user: V1AuthUser, competitionId: string) {
    const admin = await this.adminContext.getTournamentMutationAdmin(user.id, { tournamentId: competitionId });
    const competition = await this.loadCompetition(this.prisma, competitionId);
    const { result, scheduleBefore, scheduleAfter } = await this.prisma.$transaction(async (tx) => {
      await lockCompetitionForBracketMutationInTx(tx, competition);
      const scheduleBefore = await captureCompetitionScheduleBefore(tx, competition.id);
      // 잠금 안에서 다시 읽는다 — 화면이 본 빈 자리가 아니라 지금의 빈 자리·미배치 팀이 기준이다.
      const groupScoped = competition.kind !== 'regular_league' && (competition.format === 'group_knockout' || competition.format === 'league_knockouts');
      const slotRows = await tx.v1TournamentSlot.findMany({
        where: {
          tournamentId: competition.id,
          kind: { in: ['ENTRY', 'BYE'] },
          ...(groupScoped ? { kind: 'ENTRY' as const, group: { is: { phase: 'group' as const } } } : {}),
        },
        select: { id: true, groupId: true, registrationId: true },
        orderBy: { id: 'asc' },
      });
      const placed = slotRows.flatMap((row) => (row.registrationId === null ? [] : [row.registrationId]));
      const emptyIds = slotRows.filter((row) => row.registrationId === null).map((row) => row.id);
      const emptyFixtures = emptyIds.length === 0 ? [] : await loadSlotUsingFixtures(tx, emptyIds);
      const lockedEmptyIds = new Set(
        emptyIds.filter((slotId) => emptyFixtures.some((fixture) => (fixture.homeSlotId === slotId || fixture.awaySlotId === slotId) && isSlotFixtureStarted(fixture))),
      );
      const candidates = await tx.v1TournamentRegistration.findMany({
        where: { tournamentId: competition.id, status: 'confirmed', id: { notIn: placed } },
        select: { id: true },
        orderBy: { id: 'asc' },
      });
      const assignments = pickBalancedGroupAssignments(
        slotRows.map((row) => ({ ...row, assignable: row.registrationId === null && !lockedEmptyIds.has(row.id) })),
        candidates.map((candidate) => candidate.id),
        randomInt,
      );
      const affectedTeamMatchIds = await assignSlotsBatchInTx(tx, this.context(admin), assignments);
      await this.adminContext.logAdminAction(
        admin,
        { action: 'tournament.slot.random_fill', targetType: 'tournament', targetId: competition.id, afterJson: { assignments } },
        tx,
      );
      return { result: { assignments }, scheduleBefore, scheduleAfter: await captureFixtureScheduleAfter(tx, affectedTeamMatchIds) };
    }, SLOT_TRANSACTION_OPTIONS);
    this.announce(competition.id, scheduleAfter, scheduleBefore);
    return result;
  }

  finalistPreview(user: V1AuthUser, tournamentId: string) {
    return previewFinalistAssignment({ prisma: this.prisma, adminContext: this.adminContext, games: this.games }, user, tournamentId);
  }

  finalistApply(user: V1AuthUser, tournamentId: string, input: FinalistAssignmentDto) {
    return applyFinalistAssignment({ prisma: this.prisma, adminContext: this.adminContext, games: this.games, announce: this.announce }, user, tournamentId, input);
  }

  /** 조 간 성적 비교 12강 미리보기/배정. */
  round12Preview(user: V1AuthUser, tournamentId: string) {
    return previewCrossGroupRound12({ prisma: this.prisma, adminContext: this.adminContext, games: this.games }, user, tournamentId);
  }

  round12Apply(user: V1AuthUser, tournamentId: string, input: CrossGroupRound12Dto) {
    return applyCrossGroupRound12({ prisma: this.prisma, adminContext: this.adminContext, games: this.games, announce: this.announce }, user, tournamentId, input);
  }

  /** GET /admin/tournaments/:tournamentId/slots/standings-preview */
  standingsPreview(user: V1AuthUser, tournamentId: string) {
    return previewGroupRankStandings(
      { prisma: this.prisma, adminContext: this.adminContext },
      user,
      tournamentId,
    );
  }

  /** POST /admin/tournaments/:tournamentId/slots/fill-from-standings */
  fillFromStandings(user: V1AuthUser, tournamentId: string, overrides: readonly FillOverride[] = []) {
    return fillSlotsFromStandings(
      {
        prisma: this.prisma,
        adminContext: this.adminContext,
        lock: lockCompetitionForBracketMutationInTx,
        assignBatch: (tx, admin, changes) => assignSlotsBatchInTx(tx, this.context(admin), changes),
        transactionOptions: SLOT_TRANSACTION_OPTIONS,
        announce: this.announce,
      },
      user,
      tournamentId,
      overrides,
    );
  }
}
