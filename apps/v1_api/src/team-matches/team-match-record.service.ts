import { TIME_CORRECTION_ROW_FILTER, foldEventTimeCorrectionsInMatchOrder } from '../games/core/event-time-corrections';
import { ConflictException, ForbiddenException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma, type V1GameParticipant } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { leagueTeamsVisibleMatchWhere, PUBLIC_COMPETITION_TEAM_MATCH_WHERE } from '../common/competition/competition-visibility';
import type { V1AuthUser } from '../auth/v1-auth-user';
import { completeTeamMatchAtResultBoundary } from '../games/team-match-result-boundary';
import { canonicalGameCommandPayloadHash, toGameHttpException } from '../games/games.service';
import { GameContractError } from '../games/core/game-contract';
import { effectivePublicVisibilityMode } from '../games/public-records/public-visibility';
import { isPublicLiveEnabled } from '../games/public-records/public-live-flag';
import {
  isTournamentParticipantNameGatingReverted,
  loadParticipantNameProfiles,
  resolveParticipantDisplayName,
  resolveParticipantNameEligible,
} from '../games/public-records/participant-name-gating';
import {
  loadParticipantConsentEligibility,
  type ParticipantConsentEligibility,
} from '../games/public-records/public-consent';
import { extraPeriodMinutes, regularPeriodCount } from '../tournaments/competition-config/competition-config.parse';
import { resolvePublicLineupAt } from './public-lineup-visibility';
import { MutateTeamMatchRecordDto } from './dto/team-match-record.dto';
import { friendlyResultCorrector, platformMatchOperator } from './platform-match-operator';
import { assertRevisionSupersession, assertRevisionTransition } from '../games/core/revision-state-machine';
import { freezeFriendlyEffectiveRoster, loadFriendlyEffectiveRoster, type FriendlyEffectiveRoster } from '../games/roster/friendly-team-match-default-roster';
import { isMinuteUnknown, isPeriodUnknown, parseTournamentFixtureOfficialScore, parseTournamentFixtureRevisionGoals } from '../tournaments/tournament-fixture-official-result';

type Tx = Prisma.TransactionClient;
export type SharedSubMatch = { id: string; title: string; order: number };
export type SharedGoal = { id: string; sideId: string; participantId: string | null; ownGoal: boolean; minute: number | null; subMatchId: string | null };
type PublicGoal = SharedGoal & { playerNameSnapshot?: string | null; readonly period?: number | null };
type Confirmation = { sideId: string; userId: string; name: string; at: string };
const json = (value: unknown) => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
const conflict = (code: string, message: string) => new ConflictException({ code, message });
const include = {
  teamMatch: { select: { id: true, title: true, status: true, startAt: true, deletedAt: true, hostTeamId: true, approvedApplicantTeamId: true, leagueId: true, tournamentId: true, platformManaged: true } },
  sides: true,
  lineups: { orderBy: { revision: 'desc' as const } },
  participants: true,
  sharedRecord: true,
  visibilityPolicy: true,
  events: { take: 1, select: { id: true } },
  resultRevisions: { orderBy: { revision: 'desc' as const }, take: 1 },
  currentOfficialRevision: true,
  competitionConfig: { select: { periods: true } },
} satisfies Prisma.V1GameInclude;
type Loaded = Prisma.V1GameGetPayload<{ include: typeof include }> & { readonly effectiveRoster?: FriendlyEffectiveRoster | null };
type IdentityLink = { participantId: string; userId: string };
type LazyLinks = () => Promise<IdentityLink[]>;

@Injectable()
export class TeamMatchRecordService {
  constructor(private readonly prisma: PrismaService) {}

  async read(user: V1AuthUser | null, teamMatchId: string) {
    // Phase, version and roster come from rows mutate() changes together, so they need one snapshot: a torn read can
    // show a just-confirmed game as `legacy`, and the web stops polling on any non-live phase. Viewer lookups do not.
    const game = await this.prisma.$transaction((tx) => this.load(tx, teamMatchId), {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
    });
    await this.assertVisible(this.prisma, game, user);
    return this.view(this.prisma, game, user);
  }

  private async load(tx: Tx, teamMatchId: string): Promise<Loaded> {
    const game = await tx.v1Game.findUnique({ where: { teamMatchId }, include });
    if (!game?.teamMatch || game.teamMatch.deletedAt) throw new NotFoundException({ code: 'TEAM_MATCH_NOT_FOUND', message: '경기를 찾을 수 없어요.' });
    return { ...game, effectiveRoster: await loadFriendlyEffectiveRoster(tx, game) };
  }

  private async assertVisible(tx: Tx, game: Loaded, user: V1AuthUser | null) {
    const match = game.teamMatch!;
    // 비공개·삭제·보류된 대회·리그의 경기도 취소 경기처럼 운영자에게만 보인다.
    const onPublicCompetition = (match.leagueId === null && match.tournamentId === null) ||
      (await tx.v1TeamMatch.count({
        where: { id: match.id, AND: [PUBLIC_COMPETITION_TEAM_MATCH_WHERE, leagueTeamsVisibleMatchWhere(user?.id)] },
      })) > 0;
    if (onPublicCompetition && !['cancelled', 'archived'].includes(match.status)) return;
    const admin = user?.accountStatus === 'active'
      ? await tx.v1AdminUser.findFirst({ where: { userId: user.id, status: 'active', user: { accountStatus: 'active' } }, select: { id: true } })
      : null;
    if (!admin) throw new NotFoundException({ code: 'TEAM_MATCH_NOT_FOUND', message: '경기를 찾을 수 없어요.' });
  }

  private roster(game: Loaded) {
    if (game.effectiveRoster !== null && game.effectiveRoster !== undefined) return game.effectiveRoster.participants;
    const latest = new Map<string, string>();
    for (const lineup of game.lineups) {
      if (!latest.has(lineup.sideId)) latest.set(lineup.sideId, lineup.invalidatedAt || lineup.state === 'DRAFT' ? '' : lineup.id);
    }
    return game.participants.filter((p) => latest.get(p.sideId) === p.lineupId && game.sides.some((s) => s.id === p.sideId));
  }

  private lineupReadiness(game: Loaded) {
    const roster = this.roster(game);
    const missingSides = game.sides
      .filter((side) => side.teamId !== null && !roster.some((participant) => participant.sideId === side.id))
      .map((side) => ({ sideId: side.id, sideKey: side.sideKey, teamName: side.displayNameSnapshot }));
    return { lineupReady: game.effectiveRoster?.ready ?? missingSides.length === 0, missingSides };
  }

  private async viewerSideId(tx: Tx, game: Loaded, user: V1AuthUser | null, actorSideId: string | null) {
    if (actorSideId || !user || user.accountStatus !== 'active') return actorSideId;
    const teamIds = game.sides.flatMap((side) => side.teamId ? [side.teamId] : []);
    const membership = await tx.v1TeamMembership.findFirst({
      where: { userId: user.id, teamId: { in: teamIds }, status: 'active', role: { in: ['owner', 'manager'] } },
      select: { teamId: true },
    });
    return game.sides.find((side) => side.teamId === membership?.teamId)?.id ?? null;
  }

  /** Identity links of account-less entries (the only ones a link changes), fetched at most once per view. */
  private lazyLinks(tx: Tx, participants: readonly Pick<V1GameParticipant, 'id' | 'userId'>[]): LazyLinks {
    let pending: Promise<IdentityLink[]> | undefined;
    return () => {
      const ids = participants.filter((participant) => !participant.userId).map((participant) => participant.id);
      pending ??= ids.length === 0 ? Promise.resolve([]) : tx.v1ParticipantIdentityLinkCurrent.findMany({
        where: { participantId: { in: ids } },
        select: { participantId: true, userId: true },
      });
      return pending;
    };
  }

  private async participantViews(tx: Tx, game: Loaded, rosterLinks: LazyLinks) {
    const roster = this.roster(game);
    const links = await rosterLinks();
    const userIdByParticipant = new Map<string, string>();
    for (const participant of roster) {
      if (participant.userId) userIdByParticipant.set(participant.id, participant.userId);
    }
    for (const link of links) userIdByParticipant.set(link.participantId, link.userId);
    const profiles = await tx.v1UserProfile.findMany({
      where: { userId: { in: [...new Set(userIdByParticipant.values())] }, deletedAt: null },
      select: { userId: true, profileImageUrl: true },
    });
    const imageByUserId = new Map(profiles.map((profile) => [profile.userId, profile.profileImageUrl]));
    return roster.map((participant) => ({
      id: participant.id,
      sideId: participant.sideId,
      name: participant.displayNameSnapshot,
      jerseyNumber: participant.jerseyNumber,
      profileImageUrl: imageByUserId.get(userIdByParticipant.get(participant.id) ?? '') ?? null,
      // 계정이 없는 출전자 — 개인 기록에 남지 않으므로 화면이 "게스트"로 구분한다(L22).
      guest: !userIdByParticipant.has(participant.id),
    }));
  }

  private subMatches(game: Loaded): SharedSubMatch[] {
    const stored = (game.sharedRecord?.subMatches ?? []) as unknown;
    if (!Array.isArray(stored)) return [];
    return stored
      .filter((row): row is SharedSubMatch => !!row && typeof row === 'object' && typeof (row as SharedSubMatch).id === 'string')
      .map((row, index) => ({
        id: row.id,
        title: typeof row.title === 'string' && row.title.trim() ? row.title.trim() : `${index + 1}경기`,
        order: Number.isInteger(row.order) ? row.order : index,
      }))
      .sort((a, b) => a.order - b.order);
  }

  private goals(game: Loaded): SharedGoal[] {
    const stored = (game.sharedRecord?.goals ?? []) as unknown;
    if (!Array.isArray(stored)) return [];
    return stored.map((goal) => ({ ...(goal as Omit<SharedGoal, 'subMatchId'>), subMatchId: (goal as Partial<SharedGoal>).subMatchId ?? null }));
  }

  private async actor(tx: Tx, game: Loaded, user: V1AuthUser | null, rosterLinks: LazyLinks = this.lazyLinks(tx, this.roster(game))) {
    if (!user || user.accountStatus !== 'active') return null;
    if (this.phase(game) === 'official') {
      const corrector = await friendlyResultCorrector(tx, user, game.teamMatch!);
      if (corrector) return { sideId: null, displayNameSnapshot: 'Teameet 운영', operator: true as const, teamAuthority: false, adminId: corrector.id };
    }
    const roster = this.roster(game);
    const links = (await rosterLinks()).filter((link) => link.userId === user.id);
    const entries = roster.filter((p) => p.userId === user.id || (!p.userId && links.some((link) => link.participantId === p.id)));
    if (entries.length === 1) return { ...entries[0], operator: false as const, teamAuthority: false, adminId: null };
    if (entries.length === 0) {
      const captain = await this.teamAuthorityActor(tx, game, user.id);
      if (captain) return captain;
    }
    const admin = await platformMatchOperator(tx, user, game.teamMatch!);
    return admin ? { sideId: null, displayNameSnapshot: 'Teameet 운영', operator: true as const, teamAuthority: false, adminId: admin.id } : null;
  }

  /**
   * 명단 밖 팀장·매니저도 자기 팀 쪽으로 기록·종료 확인을 한다(H5 결정 A) — 감독처럼 안 뛰는 사람을
   * 출전으로 넣지 않게. 이력 이름에 "팀장 권한"을 붙인다. 양 팀 모두 관리하면 어느 쪽인지 모르니 주지 않는다.
   * **친선만** — 대회·리그는 참가팀이 결과를 만들거나 확인하지 않는다(정본 §4, 403 유지).
   */
  private async teamAuthorityActor(tx: Tx, game: Loaded, userId: string) {
    if (game.teamMatch!.leagueId || game.teamMatch!.tournamentId) return null;
    const teamIds = game.sides.flatMap((side) => (side.teamId ? [side.teamId] : []));
    const memberships = await tx.v1TeamMembership.findMany({
      where: { userId, teamId: { in: teamIds }, status: 'active', role: { in: ['owner', 'manager'] } },
      select: { teamId: true, user: { select: { profile: { select: { nickname: true, displayName: true } } } } },
    });
    const sides = game.sides.filter((side) => memberships.some((membership) => membership.teamId === side.teamId));
    if (sides.length !== 1) return null;
    const profile = memberships[0].user.profile;
    const name = profile?.nickname || profile?.displayName || '팀원';
    return {
      sideId: sides[0].id,
      displayNameSnapshot: `${name} · 팀장 권한`,
      operator: false as const,
      teamAuthority: true,
      adminId: null,
    };
  }

  /**
   * 완료된 공동 기록을 팀매치 상세에서 대회 경기결과와 같은 축으로 보여 주기 위한
   * 최소 공개 projection. 편집용 participant id, 변경 이력, 확인자 정보는 내보내지
   * 않는다. 이름은 대회 일정 카드와 같은 게이트/닉네임 정책을 그대로 사용한다.
   */
  private async publicGoalEvents(
    tx: Tx,
    game: Loaded,
    goals: readonly PublicGoal[],
    showScore: boolean,
    roster: readonly V1GameParticipant[],
    rosterLinks: LazyLinks,
  ) {
    if (!showScore || goals.length === 0) return [];

    const participantIds = roster.map((participant) => participant.id);
    const identityLinks = await rosterLinks();
    const linkedUserIdByParticipant = new Map(
      identityLinks.map((link) => [link.participantId, link.userId] as const),
    );
    const publicParticipants = roster.map((participant) => ({
      ...participant,
      userId: participant.userId ?? linkedUserIdByParticipant.get(participant.id) ?? null,
    }));
    const participantById = new Map(publicParticipants.map((participant) => [participant.id, participant] as const));
    const consentMap = isTournamentParticipantNameGatingReverted()
      ? await loadParticipantConsentEligibility(tx, participantIds)
      : new Map<string, ParticipantConsentEligibility>();
    const nameProfileByUserId = await loadParticipantNameProfiles(
      tx,
      publicParticipants.map((participant) => participant.userId),
    );

    return goals.map((goal) => {
      const participant = goal.participantId === null ? undefined : participantById.get(goal.participantId);
      const consent = goal.participantId === null ? undefined : consentMap.get(goal.participantId);
      const eligible = resolveParticipantNameEligible(false, consent);
      return {
        sideId: goal.sideId,
        participantName: eligible
          ? goal.participantId === null
            ? goal.playerNameSnapshot ?? null
            : resolveParticipantDisplayName(participant, nameProfileByUserId)
          : null,
        minute: goal.minute,
        ...(typeof goal.period === 'number' && Number.isSafeInteger(goal.period) && goal.period > 0 ? { period: goal.period } : {}),
        ownGoal: goal.ownGoal,
        subMatchId: goal.subMatchId,
      };
    });
  }

  private async existingOfficialGoals(tx: Tx, game: Loaded, revision: NonNullable<Loaded['currentOfficialRevision']>): Promise<PublicGoal[]> {
    if (revision.goalEvents !== null) {
      return (parseTournamentFixtureRevisionGoals(revision.goalEvents) ?? [])
        .filter((goal) => game.sides.some((side) => side.id === goal.sideId))
        .map((goal) => ({ ...goal, subMatchId: null }));
    }
    // Current v1 event-based results have no revision JSON goals. Read reversals too so cancelled goals stay cancelled.
    // MD-QA #187: 시각 정정 행도 읽어 정정된 분을 반영하고 시각순을 다시 맞춘다.
    const recordedEvents = await tx.v1GameEvent.findMany({
      where: { gameId: game.id, OR: [{ type: { in: ['GOAL', 'OWN_GOAL'] } }, { reversesEventId: { not: null } }, TIME_CORRECTION_ROW_FILTER] },
      orderBy: [{ period: 'asc' }, { clockMs: 'asc' }, { sequence: 'asc' }],
      select: { id: true, type: true, sideId: true, participantId: true, period: true, clockMs: true, payload: true, reversesEventId: true, sequence: true, correctsEventId: true },
    });
    const events = foldEventTimeCorrectionsInMatchOrder(recordedEvents);
    const reversedIds = new Set(events.flatMap((event) => event.reversesEventId ? [event.reversesEventId] : []));
    return events.flatMap((event) => {
      if ((event.type !== 'GOAL' && event.type !== 'OWN_GOAL') || reversedIds.has(event.id)
        || event.sideId === null || !game.sides.some((side) => side.id === event.sideId)) return [];
      return [{
        id: event.id, sideId: event.sideId, participantId: event.participantId, ownGoal: event.type === 'OWN_GOAL',
        period: isPeriodUnknown(event.payload) ? null : event.period,
        minute: isMinuteUnknown(event.payload) ? null : Math.max(0, Math.ceil(event.clockMs / 60000)), subMatchId: null,
      }];
    });
  }

  private phase(game: Loaded) {
    const match = game.teamMatch!;
    if (match.leagueId || match.tournamentId) return 'managed' as const;
    if (match.status === 'cancelled' || game.state === 'CANCELLED') return 'cancelled' as const;
    // 어드민 정정이 2번 이후 리비전을 공식으로 세우므로 번호가 아니라 "최신 리비전이 현재 공식" 으로 본다.
    const latest = game.resultRevisions[0];
    if (game.sharedRecord?.officialAt && latest?.state === 'OFFICIAL' && latest.id === game.currentOfficialRevisionId) return 'official' as const;
    if ((!game.sharedRecord && game.events.length) || game.resultRevisions.length || match.status === 'completed' || game.state === 'ENDED') return 'legacy' as const;
    if (match.status !== 'matched' || !match.approvedApplicantTeamId || !match.hostTeamId || !match.startAt || match.startAt.getTime() > Date.now()) return 'scheduled' as const;
    return 'live' as const;
  }

  private async view(tx: Tx, game: Loaded, user: V1AuthUser | null) {
    const rosterLinks = this.lazyLinks(tx, this.roster(game));
    const actor = await this.actor(tx, game, user, rosterLinks);
    const readiness = this.lineupReadiness(game);
    const phase = this.phase(game);
    const record = game.sharedRecord;
    const goals = this.goals(game);
    const subMatches = phase === 'legacy' ? [] : this.subMatches(game);
    const privateView = !!actor && phase !== 'managed';
    const existingRevision = phase === 'legacy' && game.currentOfficialRevision?.state === 'OFFICIAL' ? game.currentOfficialRevision : null;
    const existingScore = existingRevision ? parseTournamentFixtureOfficialScore(existingRevision.score) : null;
    const visibilityRead = privateView
      ? Promise.resolve('live' as const)
      : isPublicLiveEnabled(tx).then((enabled) => effectivePublicVisibilityMode(game.visibilityPolicy?.mode ?? 'STATUS_ONLY', enabled));
    const scoreShown = (visibility: Awaited<typeof visibilityRead>) =>
      privateView || visibility === 'live' || (visibility === 'official_only' && (phase === 'official' || existingScore !== null));
    const goalEventsRead = visibilityRead.then(async (visibility) => {
      if (visibility === 'hidden') return [];
      const showScore = scoreShown(visibility);
      if (phase === 'official') return this.publicGoalEvents(tx, game, goals, showScore, this.roster(game), rosterLinks);
      if (phase !== 'legacy' || !showScore || !existingScore || !existingRevision) return [];
      // Legacy goals may name entries of any lineup revision, so names come from every participant.
      const legacyGoals = await this.existingOfficialGoals(tx, game, existingRevision);
      return this.publicGoalEvents(tx, game, legacyGoals, true, game.participants, this.lazyLinks(tx, game.participants));
    });
    const [ownSideId, visibility, goalEvents, changes, privateParticipants] = await Promise.all([
      this.viewerSideId(tx, game, user, actor?.sideId ?? null),
      visibilityRead,
      goalEventsRead,
      // Bounded by the snapshot version: a change committed after the snapshot must not run ahead of `version`.
      privateView
        ? tx.v1TeamMatchRecordChange.findMany({ where: { gameId: game.id, version: { lte: record?.version ?? 0 } }, orderBy: { version: 'desc' }, take: 100 })
        : [],
      privateView ? this.participantViews(tx, game, rosterLinks) : [],
    ]);
    if (visibility === 'hidden') throw new NotFoundException({ code: 'TEAM_MATCH_NOT_FOUND', message: '경기를 찾을 수 없어요.' });
    const showScore = scoreShown(visibility);
    const kickoff = game.teamMatch?.startAt;
    const publicLineupAt = kickoff == null
      ? game.visibilityPolicy?.lineupAt ?? null
      : resolvePublicLineupAt(kickoff, game.visibilityPolicy?.lineupAt ?? null);
    const participants = publicLineupAt !== null && publicLineupAt.getTime() <= Date.now()
      ? privateParticipants
      : privateParticipants.filter((participant) => participant.sideId === ownSideId || !game.effectiveRoster?.sides.some((side) =>
        side.sideId === participant.sideId && (side.source === 'DEFAULT_PREVIEW' || side.source === 'DEFAULT_FROZEN')));
    return {
      teamMatchId: game.teamMatchId, title: game.teamMatch!.title, startsAt: game.teamMatch!.startAt,
      leagueId: game.teamMatch!.leagueId, tournamentId: game.teamMatch!.tournamentId,
      phase, version: record?.version ?? 0, serverTime: new Date().toISOString(),
      canEdit: !!actor && ((phase === 'live' && readiness.lineupReady) || (phase === 'official' && actor.operator)), participant: !!actor && !actor.operator, operator: actor?.operator ?? false, teamAuthority: actor?.teamAuthority ?? false, ownSideId,
      ...readiness,
      sides: game.sides.map((s) => ({ id: s.id, key: s.sideKey, name: s.displayNameSnapshot, score: phase === 'legacy'
        ? showScore && existingScore ? s.sideKey === 'HOME' ? existingScore.homeScore : existingScore.awayScore : null
        : showScore ? goals.filter((g) => g.sideId === s.id).length : null })),
      subMatches: subMatches.map((subMatch) => ({ ...subMatch, scores: game.sides.map((side) => ({ sideId: side.id, score: showScore ? goals.filter((goal) => goal.subMatchId === subMatch.id && goal.sideId === side.id).length : null })) })),
      participants,
      goals: privateView && phase !== 'legacy' ? goals : [],
      goalEvents,
      periodCount: regularPeriodCount(game.competitionConfig?.periods),
      singleExtraPeriod: extraPeriodMinutes(game.competitionConfig?.periods).length === 1,
      confirmations: privateView ? ((record?.confirmations ?? []) as Confirmation[]).map((c) => ({ sideId: c.sideId, name: c.name, at: c.at })) : [],
      history: changes.map((c) => ({ id: c.id, version: c.version, action: c.action, actorName: c.actorName, goalId: c.goalId, subMatchId: c.subMatchId, before: c.before, after: c.after, at: c.createdAt })),
      officialAt: record?.officialAt ?? null,
      // 지금 공식 결과가 운영자 정정 리비전인지 — official 이면 최신 리비전이 곧 현재 공식이다(phase()).
      officialCorrected: phase === 'official' && !!game.resultRevisions[0]?.supersedesId,
    };
  }

  async mutate(user: V1AuthUser, teamMatchId: string, dto: MutateTeamMatchRecordDto) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM v1_games WHERE team_match_id = ${teamMatchId} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM v1_team_matches WHERE id = ${teamMatchId} FOR UPDATE`;
      const game = await this.load(tx, teamMatchId);
      await this.assertVisible(tx, game, user);
      if (!this.lineupReadiness(game).lineupReady) {
        throw conflict('ROSTER_INCOMPLETE', '양 팀의 참석명단이 모두 제출되어야 경기 결과를 입력할 수 있어요.');
      }
      const actor = await this.actor(tx, game, user);
      if (!actor || user.accountStatus !== 'active') throw new ForbiddenException({ code: 'RECORD_PARTICIPANT_REQUIRED', message: '양 팀의 제출된 참석명단 참가자와 팀장·매니저, 플랫폼 주관 경기의 운영자만 기록할 수 있어요.' });
      if (actor.operator && (dto.action === 'confirm' || dto.action === 'reopen')) {
        throw new ForbiddenException({ code: 'TEAM_CONFIRMATION_REQUIRED', message: '경기 종료 확인은 양 팀 참가자가 직접 진행해 주세요.' });
      }
      const payloadHash = canonicalGameCommandPayloadHash(dto);
      const replay = await tx.v1TeamMatchRecordChange.findUnique({ where: { gameId_commandId: { gameId: game.id, commandId: dto.commandId } } });
      if (replay) {
        if (replay.actorUserId !== user.id || replay.payloadHash !== payloadHash) throw conflict('COMMAND_REUSED', '다른 요청에 사용된 요청 번호예요. 새로고침해 주세요.');
        return this.view(tx, game, user);
      }
      // 확정 뒤에는 플랫폼 어드민만 고친다 — 양 팀 확인은 그대로 두고 새 공식 리비전으로 대체한다.
      const correcting = this.phase(game) === 'official' && actor.operator;
      if (this.phase(game) !== 'live' && !correcting) throw conflict('RECORD_NOT_EDITABLE', '경기 시작 후에만 기록할 수 있으며, 확정된 결과는 수정할 수 없어요.');
      const record = game.sharedRecord;
      if ((record?.version ?? 0) !== dto.expectedVersion) throw conflict('VERSION_CONFLICT', '다른 참가자가 기록을 바꿨어요. 최신 내용을 확인하고 다시 시도해 주세요.');

      let goals = this.goals(game);
      let subMatches = this.subMatches(game);
      let confirmations = [...((record?.confirmations ?? []) as Confirmation[])];
      let before: SharedGoal | SharedSubMatch | null = null;
      let after: SharedGoal | SharedSubMatch | null = null;
      let goalId: string | null = dto.goalId ?? null;
      let subMatchId: string | null = dto.subMatchId ?? null;

      if (dto.action === 'confirm') {
        if (confirmations.some((c) => c.sideId === actor.sideId)) throw conflict('ALREADY_CONFIRMED', '우리 팀은 이미 종료를 확인했어요.');
        confirmations.push({ sideId: actor.sideId!, userId: user.id, name: actor.displayNameSnapshot, at: new Date().toISOString() });
      } else if (dto.action === 'reopen') {
        confirmations = [];
      } else {
        if (!correcting) confirmations = [];
        if (dto.action === 'submatch_add') {
          if (subMatches.length >= 20) throw conflict('SUBMATCH_LIMIT', '서브매치는 20개까지 만들 수 있어요.');
          const title = dto.title?.trim();
          if (!title) throw new UnprocessableEntityException({ code: 'SUBMATCH_INVALID', message: '서브매치 이름을 입력해 주세요.' });
          const created = { id: randomUUID(), title, order: subMatches.length };
          subMatches = [...subMatches, created];
          if (subMatches.length === 1) goals = goals.map((goal) => ({ ...goal, subMatchId: created.id }));
          subMatchId = created.id;
          after = created;
        } else if (dto.action === 'submatch_edit') {
          const index = subMatches.findIndex((row) => row.id === subMatchId);
          const title = dto.title?.trim();
          if (index < 0) throw conflict('SUBMATCH_NOT_FOUND', '서브매치를 찾을 수 없어요.');
          if (!title) throw new UnprocessableEntityException({ code: 'SUBMATCH_INVALID', message: '서브매치 이름을 입력해 주세요.' });
          before = subMatches[index];
          after = { ...subMatches[index], title };
          subMatches = subMatches.map((row) => row.id === subMatchId ? after as SharedSubMatch : row);
        } else if (dto.action === 'submatch_delete') {
          const target = subMatches.find((row) => row.id === subMatchId);
          if (!target) throw conflict('SUBMATCH_NOT_FOUND', '서브매치를 찾을 수 없어요.');
          if (goals.some((goal) => goal.subMatchId === target.id)) throw conflict('SUBMATCH_HAS_GOALS', '득점이 있는 서브매치는 비울 때까지 삭제할 수 없어요.');
          before = target;
          subMatches = subMatches.filter((row) => row.id !== target.id).map((row, order) => ({ ...row, order }));
        } else if (dto.action === 'undo') {
          const change = dto.changeId ? await tx.v1TeamMatchRecordChange.findFirst({ where: { id: dto.changeId, gameId: game.id } }) : null;
          if (!change?.goalId) throw conflict('CHANGE_NOT_REVERSIBLE', '되돌릴 득점 변경을 찾을 수 없어요.');
          goalId = change.goalId;
          before = goals.find((g) => g.id === goalId) ?? null;
          if (JSON.stringify(before) !== JSON.stringify(change.after)) throw conflict('VERSION_CONFLICT', '이 득점은 이후에 변경됐어요. 최신 기록에서 직접 수정해 주세요.');
          after = change.before as SharedGoal | null;
          if (after) this.validateGoal(game, after, subMatches);
          goals = goals.filter((g) => g.id !== goalId);
          if (after) goals.push(after);
        } else {
          const previous = goals.find((g) => g.id === goalId) ?? null;
          before = previous;
          if (dto.action !== 'add' && !previous) throw conflict('GOAL_NOT_FOUND', '이미 삭제되었거나 존재하지 않는 득점이에요.');
          if (dto.action !== 'delete') {
            const nextSubMatchId = dto.subMatchId === undefined ? previous?.subMatchId ?? null : dto.subMatchId;
            after = { id: previous?.id ?? randomUUID(), sideId: dto.sideId ?? '', participantId: dto.participantId ?? null, ownGoal: dto.ownGoal ?? false, minute: dto.minute ?? null, subMatchId: nextSubMatchId };
            goalId = after.id;
            subMatchId = nextSubMatchId;
            this.validateGoal(game, after, subMatches);
          }
          goals = goals.filter((g) => g.id !== goalId);
          if (after) goals.push(after as SharedGoal);
          if (goals.length > 500) throw conflict('RECORD_LIMIT', '득점 기록은 500개까지 등록할 수 있어요.');
        }
      }

      if (game.effectiveRoster !== null && game.effectiveRoster !== undefined) await freezeFriendlyEffectiveRoster(tx, game.effectiveRoster);
      const official = !correcting && confirmations.length === 2 && new Set(confirmations.map((c) => c.sideId)).size === 2;
      const version = (record?.version ?? 0) + 1;
      const officialAt = correcting ? record!.officialAt : official ? new Date() : null;
      await tx.v1TeamMatchRecord.upsert({
        where: { gameId: game.id },
        create: { gameId: game.id, version, goals: json(goals), subMatches: json(subMatches), confirmations: json(confirmations), officialAt },
        update: { version, goals: json(goals), subMatches: json(subMatches), confirmations: json(confirmations), officialAt },
      });
      await tx.v1TeamMatchRecordChange.create({ data: {
        gameId: game.id, version, commandId: dto.commandId, payloadHash, actorUserId: user.id, actorName: actor.displayNameSnapshot,
        action: dto.action, goalId, subMatchId, before: before ? json(before) : Prisma.JsonNull, after: after ? json(after) : Prisma.JsonNull,
      } });
      const correction = correcting ? await this.supersedeOfficialResult(tx, game, goals, subMatches, user.id) : null;
      if (actor.operator) await tx.v1AdminActionLog.create({ data: {
        adminUserId: actor.adminId!, action: correction ? 'team_match.record_correction' : 'team_match.record', targetType: 'team_match', targetId: teamMatchId,
        beforeJson: { version: version - 1, ...(correction ? { revisionId: correction.supersedesId } : {}) },
        afterJson: { version, action: dto.action, commandId: dto.commandId, ...(correction ? { revisionId: correction.revisionId } : {}) },
      } });
      if (official) await this.officialize(tx, game, goals, subMatches, confirmations, user.id);
      else if (!correcting) await tx.v1Game.update({ where: { id: game.id }, data: { state: 'LIVE', version: { increment: 1 } } });
      return this.view(tx, await this.load(tx, teamMatchId), user);
    });
  }

  private validateGoal(game: Loaded, goal: SharedGoal, subMatches: SharedSubMatch[]) {
    const side = game.sides.find((s) => s.id === goal.sideId);
    const participant = this.roster(game).find((p) => p.id === goal.participantId);
    const subMatchValid = subMatches.length === 0 ? goal.subMatchId === null : subMatches.some((row) => row.id === goal.subMatchId);
    if (!side || !subMatchValid || (goal.participantId && (!participant || (goal.ownGoal ? participant.sideId === side.id : participant.sideId !== side.id)))) {
      throw new UnprocessableEntityException({ code: 'PARTICIPANT_INVALID', message: '서브매치, 득점 팀과 라인업 선수를 다시 확인해 주세요.' });
    }
  }

  /** 공동 기록 득점에서 결과 리비전 내용(점수·득점 타임라인·출전자별 골)을 만든다. 첫 확정과 어드민 정정이 같은 규칙을 쓴다. */
  private revisionContent(game: Loaded, goals: SharedGoal[], subMatches: SharedSubMatch[]) {
    for (const goal of goals) this.validateGoal(game, goal, subMatches);
    const home = game.sides.find((s) => s.sideKey === 'HOME');
    const away = game.sides.find((s) => s.sideKey === 'AWAY');
    if (!home || !away) throw conflict('SIDES_REQUIRED', '양 팀 정보가 필요해요.');
    const roster = this.roster(game);
    return {
      score: {
        home: goals.filter((g) => g.sideId === home.id).length,
        away: goals.filter((g) => g.sideId === away.id).length,
        ...(subMatches.length === 0 ? {} : { subMatches: subMatches.map((subMatch) => ({ id: subMatch.id, title: subMatch.title, home: goals.filter((goal) => goal.subMatchId === subMatch.id && goal.sideId === home.id).length, away: goals.filter((goal) => goal.subMatchId === subMatch.id && goal.sideId === away.id).length })) }),
      },
      goalEvents: json(goals.map((g) => ({ ...g, period: null, playerNameSnapshot: roster.find((p) => p.id === g.participantId)?.displayNameSnapshot ?? null }))),
      eventsHash: createHash('sha256').update(JSON.stringify({ subMatches, goals })).digest('hex'),
      missingScorer: goals.some((g) => !g.participantId),
      participants: (resultRevisionId: string) => roster.map((p) => ({ resultRevisionId, participantId: p.id, sideId: p.sideId, started: p.started, goals: goals.filter((g) => g.participantId === p.id && !g.ownGoal).length, cards: [], goalkeeper: p.position === 'GK' })),
    };
  }

  private async officialize(tx: Tx, game: Loaded, goals: SharedGoal[], subMatches: SharedSubMatch[], confirmations: Confirmation[], userId: string) {
    const { participants, ...content } = this.revisionContent(game, goals, subMatches);
    const revision = await tx.v1GameResultRevision.create({ data: {
      gameId: game.id, revision: 1, state: 'DRAFT', ...content,
      createdByActorType: 'USER', createdByUserId: userId, submittedAt: new Date(), officialAt: new Date(), reason: '양 팀 참가자 공동 기록 확인',
    } });
    await tx.v1GameResultParticipant.createMany({ data: participants(revision.id) });
    await tx.v1GameResultRevision.update({ where: { id: revision.id }, data: { state: 'SUBMITTED' } });
    await tx.v1GameResultRevision.update({ where: { id: revision.id }, data: { state: 'OFFICIAL' } });
    await tx.v1GameResultDecision.createMany({ data: confirmations.map((c) => ({ revisionId: revision.id, decision: 'approve', actorType: 'USER', actorUserId: c.userId, reason: '공동 경기 기록 종료 확인' })) });
    await tx.v1Game.update({ where: { id: game.id }, data: { state: 'ENDED', currentOfficialRevisionId: revision.id, version: { increment: 1 } } });
    await tx.v1GamePeriod.updateMany({ where: { gameId: game.id, state: { in: ['LIVE', 'HALFTIME'] } }, data: { state: 'ENDED', endedAt: new Date() } });
    await completeTeamMatchAtResultBoundary(tx, game.teamMatchId!, userId, 'shared_record_confirmed');
    await tx.v1OutboxEvent.create({ data: { businessKey: `game:${game.id}:revision:1:official`, aggregateType: 'GAME', aggregateId: game.id, revisionId: revision.id, type: 'GAME_RESULT_OFFICIAL', payload: { revisionId: revision.id } } });
  }

  /**
   * 확정된 결과를 덮어쓰지 않고 CORRECTION 리비전으로 대체한다 — 이전 공식 리비전은 그대로 남고 포인터만 옮긴다.
   * 같은 GAME_RESULT_OFFICIAL 투영이 전적·개인 기록·공개 캐시를 다시 맞추고, 완료 알림은 팀매치당 한 번이라 다시 나가지 않는다.
   */
  private async supersedeOfficialResult(tx: Tx, game: Loaded, goals: SharedGoal[], subMatches: SharedSubMatch[], userId: string) {
    const base = game.resultRevisions[0];
    try {
      assertRevisionSupersession({
        baseGameId: base.gameId, successorGameId: game.id, baseRevisionId: base.id, supersedesRevisionId: base.id,
        baseState: base.state, successorState: 'DRAFT', purpose: 'CORRECTION',
      });
      assertRevisionTransition({ from: 'DRAFT', to: 'OFFICIAL', flow: 'CORRECTION' });
    } catch (error) {
      if (error instanceof GameContractError) throw toGameHttpException(error);
      throw error;
    }
    const { participants, ...content } = this.revisionContent(game, goals, subMatches);
    const revision = await tx.v1GameResultRevision.create({ data: {
      gameId: game.id, revision: base.revision + 1, state: 'DRAFT', ...content,
      createdByActorType: 'USER', createdByUserId: userId, supersedesId: base.id, reason: '운영자 결과 정정',
    } });
    await tx.v1GameResultParticipant.createMany({ data: participants(revision.id) });
    await tx.v1GameResultRevision.update({ where: { id: revision.id }, data: { state: 'OFFICIAL', submittedAt: new Date(), officialAt: new Date() } });
    await tx.v1Game.update({ where: { id: game.id }, data: { currentOfficialRevisionId: revision.id, version: { increment: 1 } } });
    await tx.v1OutboxEvent.create({ data: { businessKey: `game:${game.id}:revision:${revision.revision}:correction_officialize`, aggregateType: 'GAME', aggregateId: game.id, revisionId: revision.id, type: 'GAME_RESULT_OFFICIAL', payload: { revisionId: revision.id } } });
    return { revisionId: revision.id, supersedesId: base.id };
  }
}
