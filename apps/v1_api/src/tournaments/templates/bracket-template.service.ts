import { lockCompetitionFixtureRows, untouchedGameWhere } from '../competition-config/tournament-competition-config';
import { findTournamentManagementAction } from '../../common/tournament-management-history';
import { ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma, type V1TournamentGroup, type V1TournamentGroupPhase } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import type { V1AuthUser } from '../../auth/v1-auth-user';
import { AdminContextService, type V1TournamentManager } from '../../common/admin-context.service';
import { GamesService } from '../../games/games.service';
import { PrismaService } from '../../prisma/prisma.service';
import { resolveFixturePeriodSourceFromData } from '../competition-config/tournament-stage-period-config';
import { lockCompetitionForBracketMutationInTx, type LockableCompetition } from '../slots/competition-bracket-lock';
import { assignSlotsBatchInTx } from '../slots/tournament-slot.service';
import {
  createEmptyTournamentFixtureInTx,
  createGroupInTx,
  deleteTournamentGroupsBatchInTx,
  softDeleteTournamentFixturesBatchInTx,
} from '../tournament-bracket-tx';
import { createTournamentMatchAdvancementEdgeInTx } from '../tournament-match-creation';
import { findTournamentOnSurface, findTournamentOnSurfaceOrThrow, TOURNAMENT_KINDS } from '../tournament-surface-lookup';
import type { StoredStagePlan } from '../stages/stage-view';
import { orderFixturesForTeardown } from './bracket-teardown-order';
import { planBracketTemplate, type BracketTemplateInput, type BracketTemplatePlan } from './bracket-template-plan';
import { workbookFixturePlan } from './workbook-fixture-plan';
import type { WorkbookFixturesDto, WorkbookRanksDto } from './dto/workbook-fixtures.dto';
import { ApplyBracketTemplateDto, toBracketTemplateInput } from './dto/bracket-template.dto';

// 경기 최대 240개를 한 트랜잭션에서 만든다. 앞단 CloudFront 오리진 응답 대기(60초)보다 낮게 둔다
// (league-fixture-generator.service.ts 의 TRANSACTION_TIMEOUT_MS 주석과 같은 이유).
const TRANSACTION_OPTIONS = { timeout: 45_000, maxWait: 5_000 } as const;

import { TOURNAMENT_VENUE_SELECT, type TournamentVenueRow } from '../../places/tournament-venue';

type Tx = Prisma.TransactionClient;
type PinnedTournament = {
  id: string;
  format: string;
  sportId: string;
  regionId: string | null;
  title: string;
  competitionConfigVersionId: string;
  stagePlan?: Prisma.JsonValue | null;
} & TournamentVenueRow;

function lookup(map: ReadonlyMap<string, string>, key: string, what: string): string {
  const id = map.get(key);
  if (id === undefined) throw new Error(`template plan references unknown ${what} ${key}`);
  return id;
}

@Injectable()
export class BracketTemplateService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly adminContext: AdminContextService,
    private readonly games: GamesService,
  ) {}

  async updateWorkbookRanks(user: V1AuthUser, id: string, dto: WorkbookRanksDto) {
    const admin = await this.adminContext.getTournamentMutationAdmin(user.id, { tournamentId: id });
    return this.prisma.$transaction(async tx => {
      const tournament = await findTournamentOnSurfaceOrThrow(tx, TOURNAMENT_KINDS, { where: { id, deletedAt: null }, select: { id: true, kind: true } });
      await lockCompetitionForBracketMutationInTx(tx, tournament);
      const state = await findTournamentOnSurfaceOrThrow(tx, TOURNAMENT_KINDS, { where: { id, deletedAt: null }, select: { format: true, status: true, stagePlan: true } });
      if (state.stagePlan || state.format !== 'group_knockout' || ['completed','cancelled'].includes(state.status)) throw new ConflictException({ code: 'BRACKET_LOCKED', message: '현재 대회에서 일반 조 순위 연결을 바꿀 수 없어요.' });
      await lockCompetitionFixtureRows(tx, tournament.kind, id);
      const slotIds = dto.changes.map(c => c.slotId);
      const slots = await tx.v1TournamentSlot.findMany({ where: { tournamentId: id, id: { in: slotIds }, kind: 'GROUP_RANK' } });
      const before = dto.changes.map(c => c.expectedGroupId + ':' + c.expectedRank).sort();
      const after = dto.changes.map(c => c.groupId + ':' + c.rank).sort();
      if (slots.length !== slotIds.length || JSON.stringify(before) !== JSON.stringify(after)) throw new UnprocessableEntityException({ code: 'BRACKET_RANK_INVALID', message: '기존 조별 진출권을 중복 없이 다른 자리에 배정해 주세요.' });
      for (const c of dto.changes) {
        const slot = slots.find(s => s.id === c.slotId)!;
        if (slot.registrationId || slot.sourceGroupId !== c.expectedGroupId || slot.position !== c.expectedRank) throw new ConflictException({ code: 'BRACKET_RANK_STALE', message: '진출팀이 배정됐거나 출처가 바뀌었어요. 최신 파일을 확인해 주세요.' });
      }
      const targets = await tx.v1TeamMatch.findMany({ where: { tournamentId: id, deletedAt: null, OR: [{ homeSlotId: { in: slotIds } }, { awaySlotId: { in: slotIds } }] },
        select: { id: true, homeSlotId: true, awaySlotId: true } });
      const attached = new Set(targets.flatMap(t => [t.homeSlotId, t.awaySlotId]));
      const untouched = await tx.v1TeamMatch.count({ where: { id: { in: targets.map(t => t.id) }, game: { is: untouchedGameWhere(true) } } });
      if (slotIds.some(key => !attached.has(key)) || untouched !== targets.length) throw new ConflictException({ code: 'BRACKET_LOCKED', message: '시작 전 경기의 미배정 자리만 변경할 수 있어요.' });
      for (const c of dto.changes) await tx.v1TournamentSlot.update({ where: { id: c.slotId }, data: { sourceGroupId: c.groupId, position: c.rank } });
      await this.adminContext.logAdminAction(admin, { action: 'tournament.bracket.workbook.ranks', targetType: 'tournament', targetId: id, afterJson: JSON.parse(JSON.stringify(dto.changes)) }, tx);
      return { changed: slots.length };
    }, TRANSACTION_OPTIONS);
  }

  async createFromWorkbook(user: V1AuthUser, id: string, dto: WorkbookFixturesDto) {
    const admin = await this.adminContext.getTournamentMutationAdmin(user.id, { tournamentId: id });
    const action = 'tournament.bracket.workbook.create';
    const hash = this.hash(dto.fixtures);
    return this.prisma.$transaction(async tx => {
      const t = await findTournamentOnSurface(tx, TOURNAMENT_KINDS, { where: { id, deletedAt: null }, select: { id: true, kind: true } });
      if (!t) throw new NotFoundException({ code: 'TOURNAMENT_NOT_FOUND', message: '대회를 찾을 수 없어요.' });
      await lockCompetitionForBracketMutationInTx(tx, t);
      const previous = await findTournamentManagementAction(tx, { action, targetType: 'tournament', targetId: id, afterJson: { path: ['requestId'], equals: dto.requestId } });
      if (previous) {
        const saved = previous.afterJson as { hash: string; fixtures: number };
        if (saved.hash !== hash) throw new ConflictException({ code: 'BRACKET_REQUEST_CONFLICT', message: '동일 요청의 대진 내용이 바뀌었어요.' });
        return { fixtures: saved.fixtures };
      }
      const pinned = await this.loadPinnedTournament(tx, id);
      if (pinned.stagePlan || !(await this.loadExisting(tx, id)).isEmpty) throw new ConflictException({ code: 'BRACKET_NOT_EMPTY', message: '단계형 대회 또는 이미 생성된 대진이에요. 현재 대진을 다시 확인해 주세요.' });
      const state = await findTournamentOnSurfaceOrThrow(tx, TOURNAMENT_KINDS, { where: { id, deletedAt: null }, select: { status: true, sixTeamMode: true } });
      if (state.sixTeamMode || !['league', 'group_knockout', 'knockout'].includes(pinned.format)) throw new ConflictException({ code: 'BRACKET_FORMAT_UNSUPPORTED', message: '전용 결선 구성에서 대진을 생성해 주세요.' });
      if (['completed', 'cancelled'].includes(state.status)) throw new ConflictException({ code: 'BRACKET_LOCKED', message: '종료·취소한 대회예요.' });
      const plan = workbookFixturePlan(dto.fixtures, pinned.format);
      const existingNumbers = await tx.v1TournamentMatchDetails.aggregate({ where: { tournamentId: id }, _max: { fixtureNumber: true } });
      for (const fixture of plan.fixtures) fixture.fixtureNumber += existingNumbers._max.fixtureNumber ?? 0;
      await this.materialize(tx, admin, pinned, plan);
      const count = plan.fixtures.length;
      await this.adminContext.logAdminAction(admin, { action, targetType: 'tournament', targetId: id, afterJson: { requestId: dto.requestId, hash, fixtures: count } }, tx);
      return { fixtures: count };
    }, TRANSACTION_OPTIONS);
  }

  private async snapshot(tx: Tx, tournamentId: string) {
    const tournament = await findTournamentOnSurface(tx, TOURNAMENT_KINDS, {
      where: { id: tournamentId, deletedAt: null }, select: { id: true, format: true, teamCount: true, competitionConfigVersionId: true },
    });
    if (!tournament) throw new NotFoundException({ code: 'TOURNAMENT_NOT_FOUND', message: '대회를 찾을 수 없어요.' });
    const [groups, slots, fixtures, registrations, edges] = await Promise.all([
      tx.v1TournamentGroup.findMany({ where: { tournamentId }, orderBy: { id: 'asc' } }),
      tx.v1TournamentSlot.findMany({ where: { tournamentId }, orderBy: { id: 'asc' } }),
      tx.v1TournamentMatchDetails.findMany({ where: { tournamentId, teamMatch: { deletedAt: null } },
        include: { teamMatch: { select: { status: true, homeSlotId: true, awaySlotId: true, game: { select: { state: true, currentOfficialRevisionId: true } } } } }, orderBy: { teamMatchId: 'asc' } }),
      tx.v1TournamentRegistration.findMany({ where: { tournamentId }, select: { id: true, status: true }, orderBy: { id: 'asc' } }),
      tx.v1TournamentMatchAdvancementEdge.findMany({ where: { tournamentId }, orderBy: { id: 'asc' } }),
    ]);
    return { tournament, groups, slots, fixtures, registrations, edges };
  }

  private hash(value: unknown) { return createHash('sha256').update(JSON.stringify(value)).digest('hex'); }

  private flexibleEnabled(tournamentId: string) {
    const allowed = (process.env.V1_FLEXIBLE_BRACKET_TOURNAMENT_IDS ?? '').split(',').map(id => id.trim());
    return process.env.V1_FLEXIBLE_BRACKETS_ENABLED !== 'false' || allowed.includes(tournamentId);
  }

  async capabilities(user: V1AuthUser, tournamentId: string) {
    await this.draft(user, tournamentId);
    const row = await findTournamentOnSurface(this.prisma, TOURNAMENT_KINDS, { where: { id: tournamentId, deletedAt: null }, select: { format: true, teamCount: true } });
    return { flexibleEnabled: this.flexibleEnabled(tournamentId), schemaVersion: 2, sixTeamEligible: row?.format === 'knockout' && row.teamCount === 6 };
  }

  private assertFlexibleEnabled(tournamentId: string, dto: ApplyBracketTemplateDto) {
    if (dto.schemaVersion === 2 && !dto.sixTeamMode && !this.flexibleEnabled(tournamentId)) {
      throw new ConflictException({ code: 'BRACKET_V2_DISABLED', message: '새 대진 설정은 아직 활성화되지 않았어요.' });
    }
  }

  async preview(user: V1AuthUser, tournamentId: string, dto: ApplyBracketTemplateDto) {
    await this.adminContext.getTournamentMutationAdmin(user.id, { tournamentId });
    this.assertFlexibleEnabled(tournamentId, dto);
    const input = toBracketTemplateInput(dto);
    const plan = planBracketTemplate(input, { fixtureNumberOffset: 0 });
    return this.prisma.$transaction(async (tx) => {
      const snapshot = await this.snapshot(tx, tournamentId);
      if (snapshot.tournament.format !== input.kind) throw new UnprocessableEntityException({ code: 'BRACKET_TEMPLATE_FORMAT_MISMATCH', message: '대회 진행 방식과 맞지 않아요.' });
      this.assertSixTeamEligibility(input, snapshot);
      if (input.registrationIds) {
        const entries = input.kind === 'group_knockout' ? plan.slots.filter((slot) => slot.kind === 'ENTRY') : plan.slots;
        const confirmed = new Set(snapshot.registrations.filter((row) => row.status === 'confirmed').map((row) => row.id));
        const nonNull = input.registrationIds.filter((id): id is string => id !== null);
        if (input.registrationIds.length !== entries.length || new Set(nonNull).size !== nonNull.length || nonNull.some((id) => !confirmed.has(id))) {
          throw new UnprocessableEntityException({ code: 'BRACKET_ASSIGNMENT_INVALID', message: '배정한 자리에는 서로 다른 확정 참가팀만 넣을 수 있어요.' });
        }
      }
      return { ...plan, counts: { groups: plan.groups.length, slots: plan.slots.length, fixtures: plan.fixtures.length, edges: plan.edges.length },
        previewHash: this.hash({ input, snapshot }), confirmedTeamCount: snapshot.registrations.filter((row) => row.status === 'confirmed').length };
    }, { ...TRANSACTION_OPTIONS, isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  }

  async draft(user: V1AuthUser, tournamentId: string) {
    await this.adminContext.getTournamentMutationAdmin(user.id, { tournamentId });
    const row = await findTournamentOnSurface(this.prisma, TOURNAMENT_KINDS, { where: { id: tournamentId, deletedAt: null }, select: { bracketDraft: true, bracketDraftRevision: true } });
    if (!row) throw new NotFoundException({ code: 'TOURNAMENT_NOT_FOUND', message: '대회를 찾을 수 없어요.' });
    return { input: row.bracketDraft, revision: row.bracketDraftRevision };
  }

  async saveDraft(user: V1AuthUser, tournamentId: string, dto: ApplyBracketTemplateDto) {
    const admin = await this.adminContext.getTournamentMutationAdmin(user.id, { tournamentId });
    this.assertFlexibleEnabled(tournamentId, dto);
    const input = toBracketTemplateInput(dto);
    planBracketTemplate(input, { fixtureNumberOffset: 0 });
    const expectedRevision = dto.expectedRevision;
    if (expectedRevision === undefined) throw new ConflictException({ code: 'BRACKET_DRAFT_STALE', message: '초안을 먼저 불러와 주세요.' });
    return this.prisma.$transaction(async (tx) => {
      const changed = await tx.v1Tournament.updateMany({ where: { id: tournamentId, deletedAt: null, kind: { in: [...TOURNAMENT_KINDS] }, format: input.kind, bracketDraftRevision: expectedRevision },
        data: { bracketDraft: JSON.parse(JSON.stringify(input)), bracketDraftRevision: { increment: 1 } } });
      if (changed.count !== 1) throw new ConflictException({ code: 'BRACKET_DRAFT_STALE', message: '다른 관리자가 설정을 바꿨어요. 초안을 다시 불러와 주세요.' });
      await this.adminContext.logAdminAction(admin, { action: 'tournament.bracket.draft.save', targetType: 'tournament', targetId: tournamentId,
        afterJson: { revision: expectedRevision + 1 } }, tx);
      return { input, revision: expectedRevision + 1 };
    });
  }

  async requestStatus(user: V1AuthUser, tournamentId: string, requestId: string) {
    await this.draft(user, tournamentId);
    const row = await findTournamentManagementAction(this.prisma, { targetType: 'tournament', targetId: tournamentId,
      action: 'tournament.bracket.template.apply', afterJson: { path: ['requestId'], equals: requestId } });
    return { completed: row !== null, result: row?.afterJson ?? null };
  }

  async apply(user: V1AuthUser, tournamentId: string, dto: ApplyBracketTemplateDto) {
    const admin = await this.adminContext.getTournamentMutationAdmin(user.id, { tournamentId });
    this.assertFlexibleEnabled(tournamentId, dto);
    if (dto.lowerBracket === true && dto.kind !== 'group_knockout') {
      throw new UnprocessableEntityException({ code: 'BRACKET_TEMPLATE_UNSUPPORTED', message: '하위 결선은 조별리그+토너먼트에서만 만들 수 있어요.' });
    }
    const input = toBracketTemplateInput(dto);
    const tournament = await findTournamentOnSurface(this.prisma, TOURNAMENT_KINDS, {
      where: { id: tournamentId, deletedAt: null },
      select: { id: true, format: true, kind: true },
    });
    if (tournament === null) {
      throw new NotFoundException({ code: 'TOURNAMENT_NOT_FOUND', message: '대회를 찾을 수 없어요.' });
    }
    if (tournament.format !== input.kind) {
      throw new UnprocessableEntityException({
        code: 'BRACKET_TEMPLATE_FORMAT_MISMATCH',
        message: '대회 진행 방식과 맞지 않는 템플릿이에요.',
      });
    }
    if (input.kind === 'group_knockout' && input.lowerBracket && tournament.kind !== 'regular_tournament') {
      throw new UnprocessableEntityException({
        code: 'BRACKET_TEMPLATE_UNSUPPORTED',
        message: '상·하위 결선 템플릿은 정규대회에서만 만들 수 있어요.',
      });
    }
    // 잠금을 잡기 전에 422(범위 밖·상한 초과)를 먼저 낸다. 번호 offset 은 잠금 안에서 다시 정한다.
    planBracketTemplate(input, { fixtureNumberOffset: 0 });

    return this.prisma.$transaction(
      (tx) => this.applyInTx(tx, admin, tournament, input, dto.replaceExisting ?? false, dto),
      TRANSACTION_OPTIONS,
    );
  }

  private async applyInTx(
    tx: Tx,
    admin: V1TournamentManager,
    tournament: LockableCompetition,
    input: BracketTemplateInput,
    replaceExisting: boolean,
    dto: ApplyBracketTemplateDto,
  ) {
    await lockCompetitionForBracketMutationInTx(tx, tournament);
    const requestHash = this.hash({ input, replaceExisting });
    if (input.schemaVersion === 2 && (!dto.requestId || !dto.previewHash)) {
      throw new ConflictException({ code: 'BRACKET_PREVIEW_REQUIRED', message: '미리보기를 확인한 뒤 생성해 주세요.' });
    }
    if (dto.requestId) {
      const previous = await findTournamentManagementAction(tx, { targetType: 'tournament', targetId: tournament.id,
        action: 'tournament.bracket.template.apply', afterJson: { path: ['requestId'], equals: dto.requestId } });
      const saved = previous?.afterJson as { requestHash?: string; groups: number; slots: number; fixtures: number; edges: number } | undefined;
      if (saved) {
        if (saved.requestHash !== requestHash) throw new ConflictException({ code: 'BRACKET_REQUEST_CONFLICT', message: '같은 생성 요청의 설정이 바뀌었어요.' });
        return { groups: saved.groups, slots: saved.slots, fixtures: saved.fixtures, edges: saved.edges };
      }
    }
    const pinned = await this.loadPinnedTournament(tx, tournament.id);
    if (pinned.format !== input.kind) {
      throw new UnprocessableEntityException({
        code: 'BRACKET_TEMPLATE_FORMAT_MISMATCH',
        message: '대회 진행 방식과 맞지 않는 템플릿이에요.',
      });
    }

    if (dto.previewHash && dto.previewHash !== this.hash({ input, snapshot: await this.snapshot(tx, tournament.id) })) {
      throw new ConflictException({ code: 'BRACKET_PREVIEW_STALE', message: '대회나 대진이 바뀌었어요. 미리보기를 다시 확인해 주세요.' });
    }
    const existing = await this.loadExisting(tx, tournament.id);
    let replaced = false;
    if (!existing.isEmpty) {
      if (!replaceExisting) {
        throw new ConflictException({ code: 'BRACKET_NOT_EMPTY', message: '이미 대진이 있어요. 비어 있는 대진에서만 템플릿으로 시작할 수 있어요.' });
      }
      this.assertReplaceable(existing.fixtures);
      await this.assertScopedAwardsCanSurviveReplacement(
        tx,
        tournament.id,
        existing.groups.some((group) => group.bracketTrack === 'upper' || group.bracketTrack === 'lower'),
        !planBracketTemplate(input, { fixtureNumberOffset: 0 }).groups.some((group) => group.bracketTrack === 'upper' || group.bracketTrack === 'lower'),
      );
      await this.teardown(tx, admin, tournament.id, existing, tournament.kind);
      replaced = true;
    }

    const maxNumber = await tx.v1TournamentMatchDetails.aggregate({
      where: { tournamentId: tournament.id, teamMatch: { deletedAt: null } },
      _max: { fixtureNumber: true },
    });
    const plan = planBracketTemplate(input, { fixtureNumberOffset: maxNumber._max.fixtureNumber ?? 0 });
    if (plan.warnings?.length && !dto.acknowledgeRematches) throw new ConflictException({ code: 'BRACKET_REMATCH_CONFIRMATION_REQUIRED', message: '같은 조 재대결 안내를 확인해 주세요.' });
    if (input.kind !== 'league' && input.sixTeamMode) this.assertSixTeamEligibility(input, await this.snapshot(tx, tournament.id));
    const { slotIds, fixtureIds } = await this.materialize(tx, admin, pinned, plan);
    if (input.registrationIds) {
      const entries = input.kind === 'group_knockout'
        ? plan.slots.filter((slot) => slot.kind === 'ENTRY')
        : [...plan.slots].sort((a, b) => a.position - b.position);
      const nonNull = input.registrationIds.filter((id): id is string => id !== null);
      if (entries.length !== input.registrationIds.length || new Set(nonNull).size !== nonNull.length) {
        throw new UnprocessableEntityException({ code: 'BRACKET_ASSIGNMENT_INVALID', message: '배정한 자리에는 서로 다른 확정 참가팀만 넣을 수 있어요.' });
      }
      const changes = entries.flatMap((slot, index) => {
        const registrationId = input.registrationIds![index];
        return registrationId === null ? [] : [{ slotId: lookup(slotIds, slot.key, 'slot'), registrationId }];
      });
      if (changes.length > 0) {
        await assignSlotsBatchInTx(tx, { admin, adminContext: this.adminContext, games: this.games }, changes);
      }
    }

    await tx.v1Tournament.update({ where: { id: tournament.id }, data: { sixTeamMode: input.kind !== 'league' && Boolean(input.sixTeamMode), sixTeamBracket: input.kind !== 'league' && input.sixTeamMode
      ? { rounds: plan.fixtures.map(row => lookup(fixtureIds, row.key, 'fixture')), winners: {}, bye: null, manual: false, sourceVersion: null, needsReview: false } : Prisma.DbNull } });
    const counts = { groups: plan.groups.length, slots: plan.slots.length, fixtures: plan.fixtures.length, edges: plan.edges.length };
    await this.adminContext.logAdminAction(admin, {
      action: 'tournament.bracket.template.apply',
      targetType: 'tournament',
      targetId: tournament.id,
      afterJson: JSON.parse(JSON.stringify({ input, replaced, ...counts, requestId: dto.requestId, requestHash, acknowledgeRematches: dto.acknowledgeRematches })),
    }, tx);
    return counts;
  }

  private assertSixTeamEligibility(input: BracketTemplateInput, snapshot: Awaited<ReturnType<BracketTemplateService['snapshot']>>) {
    if (input.kind === 'league' || !input.sixTeamMode) return;
    if (snapshot.tournament.format !== 'knockout' || snapshot.tournament.teamCount !== 6) {
      throw new UnprocessableEntityException({ code: 'SIX_TEAM_REGISTRATIONS_REQUIRED', message: '모집 정원이 6팀인 토너먼트에서만 6강 방식을 쓸 수 있어요.' });
    }
    if (input.registrationIds) {
      const confirmed = new Set(snapshot.registrations.filter((row) => row.status === 'confirmed').map((row) => row.id));
      const nonNull = input.registrationIds.filter((id): id is string => id !== null);
      if (input.registrationIds.length !== 6 || new Set(nonNull).size !== nonNull.length || nonNull.some((id) => !confirmed.has(id))) {
        throw new UnprocessableEntityException({ code: 'SIX_TEAM_REGISTRATIONS_REQUIRED', message: '배정한 자리에는 서로 다른 확정 참가팀만 넣을 수 있어요.' });
      }
    }
  }

  /** 잠금 안에서 다시 읽는다 — 경기 규칙 버전이 없으면 아무것도 지우거나 만들기 전에 끊는다. */
  private async loadPinnedTournament(tx: Tx, tournamentId: string): Promise<PinnedTournament> {
    const pinned = await findTournamentOnSurface(tx, TOURNAMENT_KINDS, {
      where: { id: tournamentId, deletedAt: null },
      select: { id: true, format: true, sportId: true, regionId: true, ...TOURNAMENT_VENUE_SELECT, title: true, competitionConfigVersionId: true, stagePlan: true },
    });
    if (pinned === null) {
      throw new NotFoundException({ code: 'TOURNAMENT_NOT_FOUND', message: '대회를 찾을 수 없어요.' });
    }
    if (pinned.competitionConfigVersionId === null) {
      throw new ConflictException({ code: 'COMPETITION_CONFIG_REQUIRED', message: '대회 경기에는 활성 경기 규칙 버전이 필요해요.' });
    }
    return { ...pinned, competitionConfigVersionId: pinned.competitionConfigVersionId };
  }

  private async loadExisting(tx: Tx, tournamentId: string) {
    const [fixtures, groups, slotCount] = await Promise.all([
      tx.v1TournamentMatchDetails.findMany({
        where: { tournamentId, teamMatch: { deletedAt: null } },
        select: {
          teamMatchId: true,
          teamMatch: { select: { status: true, game: { select: { state: true, currentOfficialRevisionId: true } } } },
        },
        orderBy: { teamMatchId: 'asc' },
      }),
      tx.v1TournamentGroup.findMany({ where: { tournamentId }, select: { id: true, bracketTrack: true }, orderBy: { id: 'asc' } }),
      tx.v1TournamentSlot.count({ where: { tournamentId } }),
    ]);
    return { fixtures, groups, isEmpty: fixtures.length === 0 && groups.length === 0 && slotCount === 0 };
  }

  private async assertScopedAwardsCanSurviveReplacement(
    tx: Tx,
    tournamentId: string,
    replacingSplitBracket: boolean,
    plannedSingleBracket: boolean,
  ): Promise<void> {
    if (!replacingSplitBracket || !plannedSingleBracket) return;
    const [awardSets, individualAwards] = await Promise.all([
      tx.v1TournamentAwardSet.findMany({
        where: { tournamentId, bracketTrack: { in: ['upper', 'lower'] } },
        select: { id: true },
      }),
      tx.v1TournamentAward.findMany({
        where: { tournamentId, bracketTrack: { in: ['upper', 'lower'] } },
        select: { id: true },
      }),
    ]);
    if (awardSets.length === 0 && individualAwards.length === 0) return;
    throw new ConflictException({
      code: 'BRACKET_TRACK_AWARDS_REQUIRE_RESCOPING',
      message: '상·하위 시상이 설정되어 있어 단일 결선으로 바꿀 수 없어요. 시상 관리에서 범위를 먼저 정리해 주세요.',
    });
  }

  /** 하나라도 시작·결과가 있으면 아무것도 지우기 전에 끊는다. */
  private assertReplaceable(fixtures: Awaited<ReturnType<BracketTemplateService['loadExisting']>>['fixtures']) {
    const locked = fixtures.filter(({ teamMatch }) =>
      teamMatch.status !== 'matched' ||
      teamMatch.game === null ||
      teamMatch.game.state !== 'SCHEDULED' ||
      teamMatch.game.currentOfficialRevisionId !== null);
    if (locked.length > 0) {
      throw new ConflictException({
        code: 'BRACKET_LOCKED',
        message: '시작했거나 결과가 있는 경기가 있어 대진을 새로 만들 수 없어요.',
        details: { lockedFixtureCount: locked.length },
      });
    }
  }

  /** 스펙 S2 순서: 경기(하류 먼저) → 자리 → GroupTeam·Standing·ByeSlot → 조. */
  private async teardown(
    tx: Tx,
    admin: V1TournamentManager,
    tournamentId: string,
    existing: Awaited<ReturnType<BracketTemplateService['loadExisting']>>,
    tournamentKind: LockableCompetition['kind'] = null,
  ) {
    const edges = await tx.v1TournamentMatchAdvancementEdge.findMany({
      where: { tournamentId },
      select: { sourceTeamMatchId: true, targetTeamMatchId: true },
    });
    const orderedFixtureIds = orderFixturesForTeardown(
      existing.fixtures.map((fixture) => fixture.teamMatchId),
      edges,
    );
    await softDeleteTournamentFixturesBatchInTx(tx, admin, tournamentId, tournamentKind, orderedFixtureIds);
    await tx.v1TournamentSlot.deleteMany({ where: { tournamentId } });
    await tx.v1TournamentStanding.deleteMany({ where: { group: { tournamentId } } });
    await tx.v1TournamentGroupTeam.deleteMany({ where: { group: { tournamentId } } });
    await tx.v1TournamentByeSlot.deleteMany({ where: { group: { tournamentId } } });
    await deleteTournamentGroupsBatchInTx(
      tx,
      admin,
      existing.groups.map((group) => group.id),
    );
  }

  async materialize(tx: Tx, admin: V1TournamentManager, tournament: PinnedTournament, plan: BracketTemplatePlan) {
    const groupIds = new Map<string, string>();
    const createdGroupsByKey = new Map<string, V1TournamentGroup>();
    for (const group of plan.groups) {
      const created = await createGroupInTx(tx, admin, tournament.id, {
        name: group.name, phase: group.phase, sortOrder: group.sortOrder, advanceCount: group.advanceCount,
        bracketTrack: group.bracketTrack ?? 'overall',
        ...(group.stageKey !== undefined ? { stageKey: group.stageKey, poolKey: group.poolKey } : {}),
      });
      groupIds.set(group.key, created.id);
      createdGroupsByKey.set(group.key, created);
    }

    const slotIds = new Map<string, string>();
    await tx.v1TournamentSlot.createMany({
      data: plan.slots.map((slot) => {
        const id = randomUUID();
        slotIds.set(slot.key, id);
        return {
          id,
          tournamentId: tournament.id,
          ...(slot.entryScope ? { entryScope: slot.entryScope } : {}),
          kind: slot.kind,
          displayLabel: slot.kind === 'GROUP_RANK' && slot.sourceGroupKey === null && plan.groups.some(group => group.key === slot.groupKey && group.bracketTrack && !['overall', 'upper', 'lower'].includes(group.bracketTrack)) ? `${slot.position}번 시드` : null,
          groupId: slot.groupKey === null ? null : lookup(groupIds, slot.groupKey, 'group'),
          position: slot.position,
          byeSortOrder: slot.byeSortOrder ?? (slot.kind === 'BYE' ? (slot.position - 1) * 2 : null),
          sourceGroupId: slot.sourceGroupKey === null ? null : lookup(groupIds, slot.sourceGroupKey, 'group'),
        };
      }),
    });
    await tx.v1TournamentByeSlot.createMany({
      data: plan.byeSlots.map((bye) => ({ groupId: lookup(groupIds, bye.groupKey, 'group'), sortOrder: bye.sortOrder })),
    });

    const fixtureIds = new Map<string, string>();
    if (plan.fixtures.length > 0) {
      // Hoist invariant stage period settings and stage plan lookups outside the fixture loop.
      const [stageSettings, stagePlanOwner] = await Promise.all([
        tx.v1TournamentStagePeriodSetting.findMany({
          where: { tournamentId: tournament.id },
          select: { phase: true, competitionConfigVersionId: true },
        }),
        tournament.stagePlan !== undefined
          ? Promise.resolve({ stagePlan: tournament.stagePlan })
          : findTournamentOnSurface(tx, TOURNAMENT_KINDS, {
              where: { id: tournament.id, deletedAt: null },
              select: { stagePlan: true },
            }),
      ]);
      const stageSettingVersionByPhase = new Map<V1TournamentGroupPhase, string>(
        stageSettings.map((setting) => [setting.phase, setting.competitionConfigVersionId]),
      );
      const stagePlan = (stagePlanOwner?.stagePlan as unknown as StoredStagePlan | null) ?? null;

      for (const fixture of [...plan.fixtures].sort((a, b) => a.fixtureNumber - b.fixtureNumber)) {
        const group = createdGroupsByKey.get(fixture.groupKey);
        const groupId = group?.id ?? lookup(groupIds, fixture.groupKey, 'group');
        const resolvedCompetitionConfigVersionId = resolveFixturePeriodSourceFromData({
          group: group ?? null,
          stagePlan,
          stageSettingVersionByPhase,
          round: fixture.round,
          defaultCompetitionConfigVersionId: tournament.competitionConfigVersionId,
        }).competitionConfigVersionId;
        const created = await createEmptyTournamentFixtureInTx(tx, { games: this.games }, admin, {
          tournament,
          groupId,
          groupName: group?.name,
          resolvedCompetitionConfigVersionId,
          round: fixture.round,
          fixtureNumber: fixture.fixtureNumber,
          legNumber: fixture.legNumber,
          homeSlotId: fixture.homeSlotKey === null ? null : lookup(slotIds, fixture.homeSlotKey, 'slot'),
          awaySlotId: fixture.awaySlotKey === null ? null : lookup(slotIds, fixture.awaySlotKey, 'slot'),
        });
        fixtureIds.set(fixture.key, created.id);
      }
    }
    for (const edge of plan.edges) {
      await createTournamentMatchAdvancementEdgeInTx(tx, {
        tournamentId: tournament.id,
        sourceTeamMatchId: lookup(fixtureIds, edge.sourceFixtureKey, 'fixture'),
        sourceOutcome: edge.outcome,
        targetTeamMatchId: lookup(fixtureIds, edge.targetFixtureKey, 'fixture'),
        targetSide: edge.targetSide,
      });
    }
    return { slotIds, fixtureIds, groupIds };
  }
}
