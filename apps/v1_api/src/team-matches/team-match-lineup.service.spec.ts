/**
 * team-match-lineup.service.spec.ts
 *
 * 팀매치 라인업 저장이 **신원 연결(V1ParticipantIdentityLinkCurrent)** 까지 만드는지 검증한다.
 *
 * 배경: 이 경로는 `GamesService.saveLineup`(연결을 만드는 범용 경로)을 지나지 않고
 * 자기 참가자 행을 직접 쓴다. `V1GameParticipant.userId` 컬럼 주석이 "이 값이 실려
 * 저장되면 같은 트랜잭션에서 신원 연결(ROSTER_ASSERTED)도 자동 생성된다"고 약속하는데
 * 이 경로만 그 약속을 지키지 않아, 팀장이 라인업을 저장해도 연결이 0건이었다
 * (alpha 실측: 라인업 저장 후 claimable-participants 가 오히려 32/32명으로 늘었다).
 * 연결이 없으면 개인 기록 공개 판정이 무조건 실패해 득점왕·도움왕이 영영 비어 있다.
 *
 * 가짜 tx 는 실제 DB 제약을 **흉내만 내는 게 아니라 강제**한다 — 링크 테이블의 PK
 * (participantId)와 이벤트 테이블의 두 유니크((participantId, eventVersion),
 * (linkId, action))를 위반하면 던진다. 그래야 "여러 번 저장해도 안 터진다"는 멱등
 * 주장이 실제로 검증된다(제약을 안 거는 가짜는 아무것도 증명하지 못한다).
 */
import { Prisma, V1ConsentState, V1GameLineupState, V1GameState } from '@prisma/client';
import { OperationAuditWriterService } from '../common/audit/operation-audit-writer.service';
import {
  isParticipantPubliclyEligible,
  loadParticipantConsentEligibility,
} from '../games/public-records/public-consent';
import type { PrismaService } from '../prisma/prisma.service';
import type { V1AuthUser } from '../auth/v1-auth-user';
import { TeamMatchLineupService } from './team-match-lineup.service';

const manager: V1AuthUser = {
  id: 'manager-user-id',
  email: 'manager@test.v1',
  accountStatus: 'active',
  onboardingStatus: 'completed',
};

/** Player membership is attached to the team, independently of which manager is calling. */
const ROSTER_USER_IDS_BY_TEAM = new Map<string, readonly string[]>([
  ['team-home', ['user-1', 'user-2', 'user-3']],
  ['team-away', ['away-user-1', 'away-user-3']],
]);

interface FakeState {
  participants: Array<{ id: string; lineupId: string; sideId: string | null; userId: string | null; displayNameSnapshot: string; position: string | null; jerseyNumber?: number | null; arrivedAt?: Date | null }>;
  linkEvents: Array<{ participantId: string; linkId: string; eventVersion: number; action: string; userId: string; actorType: string; actorUserId: string | null; systemActor?: string | null; effectiveAt: Date }>;
  links: Array<{ participantId: string; linkId: string; userId: string }>;
  lineups: Array<{ id: string; gameId: string; sideId: string; revision: number; state: V1GameLineupState; version: number; formation: string | null; supersedesId: string | null; submittedAt?: Date | null }>;
  /** V1GameVisibilityPolicy — null 이면 정책 행이 없다. 제출이 lineupAt 을 박는다. */
  policy: { lineupAt: Date | null } | null;
  idempotency: Array<{ key: string; payloadHash: string; responseBody: unknown }>;
  /** 참가자 단위 공개 제외/허용 override (V1ParticipantConsentSnapshot). */
  consentSnapshots: Array<{ participantId: string; linkId: string; consentVersion: number; state: V1ConsentState; policyHash: string; actorUserId: string }>;
  /** 사용자 단위 기록 공개 동의 (V1UserRecordConsent). */
  userConsents: Array<{ userId: string; state: V1ConsentState }>;
  /** 공동 기록(V1TeamMatchRecord) — hasSharedRecord 일 때만 있다. */
  record: { gameId: string; version: number; officialAt: Date | null; confirmations: unknown[] } | null;
  recordChanges: Array<{ version: number; commandId: string; action: string; actorName: string; after: unknown }>;
  /** 팀 일정 RSVP 를 읽은 횟수 — 저장·추가 경로는 읽지 않아야 한다(명단 자격과 무관). */
  scheduleReads: number;
  /** V1OutboxEvent — businessKey 가 유니크라 skipDuplicates 면 같은 키는 한 행만 남는다. */
  outbox: Array<{ businessKey: string; type: string; aggregateId: string; payload: unknown }>;
  operationAudits: Prisma.V1OperationAuditUncheckedCreateInput[];
}

function createFake(options: {
  managerTeamId?: string;
  approvedApplicantTeamId?: string | null;
  gameState?: V1GameState;
  hasRosterRecord?: boolean;
  hasResultRevision?: boolean;
  hasSharedRecord?: boolean;
  startAt?: Date;
  leagueId?: string | null;
  tournamentId?: string | null;
  status?: string;
  /** 권한 조회(role 필터)가 멤버십을 못 찾게 한다 — 팀장·매니저가 아닌 사용자. */
  viewerNotManager?: boolean;
  /** 이 경기 팀 일정의 응답. undefined 면 연결된 일정이 없다. */
  scheduleAttendance?: Array<{ userId: string; status: string }>;
  /** V1GameVisibilityPolicy.lineupAt. undefined 면 정책 행이 없다. */
  publicLineupAt?: Date | null;
  /** 팀별 멤버십 override — 양 팀 소속 같은 시나리오도 같은 조회 데이터로 표현한다. */
  otherTeamMemberships?: Record<string, Array<{ userId: string; status: 'active' | 'left' | 'removed' }>>;
} = {}) {
  /** 이 팀장이 어느 팀 소속인가. 홈이면 own=HOME, 원정이면 own=AWAY 로 갈린다.
   *  테스트 도중 바꿀 수 있게 객체로 들고 있는다 — "홈팀이 정정을 요청하고 원정팀이
   *  다시 저장한다"는 실제 흐름은 서로 다른 팀의 권한을 차례로 태워야 재현된다. */
  const managerMembership = { teamId: options.managerTeamId ?? 'team-home' };
  const membershipsFor = (teamId: string) => options.otherTeamMemberships?.[teamId] ??
    (ROSTER_USER_IDS_BY_TEAM.get(teamId) ?? []).map((userId) => ({ userId, status: 'active' as const }));
  const state: FakeState = {
    participants: [],
    linkEvents: [],
    links: [],
    lineups: [],
    idempotency: [],
    consentSnapshots: [],
    userConsents: [],
    record: options.hasSharedRecord ? { gameId: 'game-1', version: 3, officialAt: null, confirmations: [{ sideId: 'side-away' }] } : null,
    recordChanges: [],
    scheduleReads: 0,
    outbox: [],
    operationAudits: [],
    policy: options.publicLineupAt === undefined ? null : { lineupAt: options.publicLineupAt },
  };
  let participantSeq = 0;
  let lineupSeq = 0;

  const tx = {
    $queryRaw: async () => [{ id: 'game-1' }],
    v1TeamMemberUnavailability: { findMany: async () => [] },
    v1TeamMatch: {
      findFirst: async () => ({ startAt: options.startAt ?? new Date(Date.now() + 60 * 60 * 1000) }),
      findUnique: async () => ({
        id: 'team-match-1',
        hostTeamId: 'team-home',
        approvedApplicantTeamId:
          options.approvedApplicantTeamId === undefined ? 'team-away' : options.approvedApplicantTeamId,
        status: options.status ?? 'matched',
        // 마감(startAt) 이전이어야 저장이 허용된다.
        startAt: options.startAt ?? new Date(Date.now() + 60 * 60 * 1000),
        leagueId: options.leagueId ?? null,
        tournamentId: options.tournamentId ?? null,
      }),
    },
    v1Game: {
      findUnique: async () => ({
        id: 'game-1', state: options.gameState ?? V1GameState.SCHEDULED, competitionConfigVersionId: 'config-1',
        teamMatch: { leagueId: options.leagueId ?? null, tournamentId: options.tournamentId ?? null },
        sides: [{ id: 'side-home', teamId: 'team-home' }, { id: 'side-away', teamId: 'team-away' }],
        lineups: state.lineups, participants: state.participants, sharedRecord: state.record,
        resultRevisions: options.hasResultRevision ? [{ id: 'result-1' }] : [],
      }),
    },
    v1OperationAudit: {
      findMany: async () => state.operationAudits,
      findFirst: async ({ where }: { where: { requestId: string } }) => state.operationAudits.find((row) => row.requestId === where.requestId) ?? null,
      create: async ({ data }: { data: Prisma.V1OperationAuditUncheckedCreateInput }) => {
        state.operationAudits.push(data);
        return { id: `audit-${state.operationAudits.length}` };
      },
    },
    v1GameEvent: {
      findFirst: async () => options.hasRosterRecord ? { id: 'event-1' } : null,
    },
    v1GameResultRevision: {
      findFirst: async () => options.hasResultRevision ? { id: 'result-1' } : null,
    },
    v1TeamMatchRecord: {
      findUnique: async () => state.record,
      update: async (args: { data: { version: number; confirmations: unknown[] } }) => {
        if (state.record === null) throw new Error('record not found');
        state.record = { ...state.record, ...args.data };
        return state.record;
      },
    },
    v1TeamMatchRecordChange: {
      create: async (args: { data: { version: number; commandId: string; action: string; actorName: string; after: unknown } }) => {
        state.recordChanges.push(args.data);
        return args.data;
      },
    },
    v1UserProfile: {
      findUnique: async () => ({ nickname: '팀장 님', displayName: null }),
    },
    v1OutboxEvent: {
      createMany: async (args: { data: FakeState['outbox']; skipDuplicates?: boolean }) => {
        let count = 0;
        for (const row of args.data) {
          if (state.outbox.some((existing) => existing.businessKey === row.businessKey)) {
            if (args.skipDuplicates === true) continue;
            throw new Error('unique constraint: v1_outbox_events_business_key_key');
          }
          state.outbox.push({ businessKey: row.businessKey, type: row.type, aggregateId: row.aggregateId, payload: row.payload });
          count += 1;
        }
        return { count };
      },
    },
    v1GameVisibilityPolicy: {
      findUnique: async () => state.policy,
      updateMany: async (args: { where: { lineupAt: null }; data: { lineupAt: Date } }) => {
        if (state.policy === null || state.policy.lineupAt !== args.where.lineupAt) return { count: 0 };
        state.policy = { lineupAt: args.data.lineupAt };
        return { count: 1 };
      },
    },
    v1GameSide: {
      findMany: async () => [
        { id: 'side-home', sideKey: 'HOME', teamId: 'team-home', displayNameSnapshot: '홈 FC' },
        { id: 'side-away', sideKey: 'AWAY', teamId: 'team-away', displayNameSnapshot: '원정 FC' },
      ],
    },
    v1TeamMembership: {
      findFirst: async (args: { where: Record<string, unknown> }) => {
        // loadContext 의 권한 조회(role 필터가 있는 쪽)와 resolveEntry 의 자격 조회를 구분한다.
        if (args.where.role !== undefined) {
          if (options.viewerNotManager) return null;
          return { id: 'membership-manager', teamId: managerMembership.teamId, userId: manager.id, role: 'owner', status: 'active' };
        }
        const userId = args.where.userId;
        const teamId = args.where.teamId;
        if (typeof userId !== 'string' || typeof teamId !== 'string' ||
          !membershipsFor(teamId).some((row) => row.userId === userId && row.status === 'active')) return null;
        return { userId, user: { profile: { nickname: `${userId} 님`, displayName: null } } };
      },
      findMany: async (args: { where: { teamId: string | { in: string[] }; status?: string; userId?: { in: string[] } } }) => {
        const teamIds = typeof args.where.teamId === 'string' ? [args.where.teamId] : args.where.teamId.in;
        return teamIds.flatMap((teamId) => membershipsFor(teamId)
            .filter((row) => args.where.status === undefined || row.status === args.where.status)
            .filter((row) => args.where.userId === undefined || args.where.userId.in.includes(row.userId))
            .map((row, index) => ({ teamId, userId: row.userId, jerseyNumber: index + 1,
              user: { profile: { nickname: `${row.userId} 님`, displayName: null, deletedAt: null } } })));
      },
    },
    // 참석명단 자격은 활성 멤버십만 본다. RSVP 는 조회 화면의 읽기 전용 칩으로만 읽는다 —
    // 저장·추가 스펙은 scheduleReads 가 0 인지 본다.
    v1TeamSchedule: {
      findFirst: async () => {
        state.scheduleReads += 1;
        return options.scheduleAttendance === undefined ? null : { attendance: options.scheduleAttendance };
      },
    },
    v1ScheduleAttendance: {
      findMany: async () => {
        throw new Error('참석명단 조회는 참석 응답을 조회하면 안 됩니다.');
      },
      findUnique: async () => {
        throw new Error('참석명단 저장은 참석 응답을 조회하면 안 됩니다.');
      },
    },
    v1CompetitionConfigVersion: {
      findUnique: async () => ({
        lineup: { minPlayers: 3, maxPlayers: 5, substitutions: 'rolling', maxSubstitutions: null },
      }),
    },
    v1IdempotencyRecord: {
      findUnique: async (args: { where: { actorUserId_action_resourceType_resourceId_idempotencyKey: { idempotencyKey: string } } }) => {
        const key = args.where.actorUserId_action_resourceType_resourceId_idempotencyKey.idempotencyKey;
        return state.idempotency.find((row) => row.key === key) ?? null;
      },
      create: async (args: { data: { idempotencyKey: string; payloadHash: string; responseBody: unknown } }) => {
        state.idempotency.push({
          key: args.data.idempotencyKey,
          payloadHash: args.data.payloadHash,
          responseBody: args.data.responseBody,
        });
        return args.data;
      },
    },
    v1GameLineup: {
      findMany: async () => state.lineups,
      findFirst: async (args: { where: { gameId: string; sideId: string } }) => {
        const matches = state.lineups
          .filter((row) => row.gameId === args.where.gameId && row.sideId === args.where.sideId)
          .sort((a, b) => b.revision - a.revision);
        return matches[0] ?? null;
      },
      create: async (args: { data: { gameId: string; sideId: string; revision: number; supersedesId?: string; formation?: string; state?: V1GameLineupState; submittedAt?: Date } }) => {
        lineupSeq += 1;
        const row = {
          id: `lineup-${lineupSeq}`,
          gameId: args.data.gameId,
          sideId: args.data.sideId,
          revision: args.data.revision,
          state: args.data.state ?? V1GameLineupState.DRAFT,
          version: 0,
          formation: args.data.formation ?? null,
          supersedesId: args.data.supersedesId ?? null,
          submittedAt: args.data.submittedAt ?? null,
        };
        state.lineups.push(row);
        return row;
      },
      update: async (args: { where: { id: string }; data: { state: V1GameLineupState; submittedAt: Date } }) => {
        const row = state.lineups.find((lineup) => lineup.id === args.where.id);
        if (row === undefined) throw new Error('record not found: v1_game_lineups');
        Object.assign(row, { state: args.data.state, submittedAt: args.data.submittedAt, version: row.version + 1 });
        return row;
      },
    },
    v1GameParticipant: {
      findMany: async (args: { where: { lineupId: string } }) =>
        state.participants.filter((row) => row.lineupId === args.where.lineupId),
      count: async (args: { where: { lineupId: string } }) =>
        state.participants.filter((row) => row.lineupId === args.where.lineupId).length,
      create: async (args: { data: { id?: string; lineupId: string; sideId?: string; userId: string | null; displayNameSnapshot: string; position: string | null; jerseyNumber?: number | null; arrivedAt?: Date | null } }) => {
        participantSeq += 1;
        const row = {
          id: args.data.id ?? `participant-${participantSeq}`,
          lineupId: args.data.lineupId,
          sideId: args.data.sideId ?? null,
          userId: args.data.userId,
          displayNameSnapshot: args.data.displayNameSnapshot,
          position: args.data.position,
          jerseyNumber: args.data.jerseyNumber ?? null,
          arrivedAt: args.data.arrivedAt ?? null,
        };
        state.participants.push(row);
        return row;
      },
      updateMany: async ({ where, data }: { where: { lineupId: string; userId: string }; data: { arrivedAt: Date | null } }) => {
        const rows = state.participants.filter((row) => row.lineupId === where.lineupId && row.userId === where.userId);
        for (const row of rows) row.arrivedAt = data.arrivedAt;
        return { count: rows.length };
      },
      // 이 스펙 어디도 createMany 를 기대하지 않는다. createMany 는 생성된 id 를
      // 돌려주지 않아 연결을 정확한 participant 에 걸 수 없다 — 되돌아가면 즉시 red.
      createMany: async () => {
        throw new Error('createMany 로는 participantId 를 알 수 없어 신원 연결을 걸 수 없어요.');
      },
    },
    v1ParticipantConsentSnapshot: {
      findMany: async (args: { where: { linkId: { in: string[] } } }) =>
        state.consentSnapshots
          .filter((row) => args.where.linkId.in.includes(row.linkId))
          // 서비스가 `orderBy: { consentVersion: 'desc' }` 로 읽고 linkId 당 첫 행을
          // 최신으로 삼는다 — 정렬을 흉내내지 않으면 그 선정이 검증되지 않는다.
          .sort((a, b) => b.consentVersion - a.consentVersion),
      create: async (args: { data: { participantId: string; linkId: string; consentVersion: number; state: V1ConsentState; policyHash: string; actorUserId: string } }) => {
        const { data } = args;
        // 실제 유니크 제약 `@@unique([participantId, consentVersion])`.
        if (state.consentSnapshots.some((row) => row.participantId === data.participantId && row.consentVersion === data.consentVersion)) {
          throw new Error('unique constraint: v1_consent_participant_version_key');
        }
        state.consentSnapshots.push(data);
        return data;
      },
    },
    v1ParticipantIdentityLinkCurrent: {
      findUnique: async (args: { where: { participantId: string } }) =>
        state.links.find((row) => row.participantId === args.where.participantId) ?? null,
      findUniqueOrThrow: async (args: { where: { participantId: string } }) => {
        const row = state.links.find((link) => link.participantId === args.where.participantId);
        if (row === undefined) throw new Error('record not found: v1_participant_identity_link_current');
        return row;
      },
      findMany: async (args: { where: { participantId: { in: string[] } } }) =>
        state.links.filter((row) => args.where.participantId.in.includes(row.participantId)),
      create: async (args: { data: { participantId: string; linkId: string; userId: string } }) => {
        // 실제 PK 제약(participant_id). 중복 시도가 있으면 여기서 터진다.
        if (state.links.some((row) => row.participantId === args.data.participantId)) {
          throw new Error('unique constraint: v1_participant_identity_link_current_pkey');
        }
        state.links.push({ participantId: args.data.participantId, linkId: args.data.linkId, userId: args.data.userId });
        return args.data;
      },
    },
    v1ParticipantIdentityLinkEvent: {
      findFirst: async (args: { where: { participantId: string } }) => {
        const rows = state.linkEvents
          .filter((row) => row.participantId === args.where.participantId)
          .sort((a, b) => b.eventVersion - a.eventVersion);
        return rows[0] ?? null;
      },
      create: async (args: { data: { participantId: string; linkId: string; eventVersion: number; action: string; userId: string; actorType: string; actorUserId: string | null; systemActor?: string | null } }) => {
        const { data } = args;
        if (state.linkEvents.some((row) => row.participantId === data.participantId && row.eventVersion === data.eventVersion)) {
          throw new Error('unique constraint: v1_identity_events_participant_version_key');
        }
        if (state.linkEvents.some((row) => row.linkId === data.linkId && row.action === data.action)) {
          throw new Error('unique constraint: v1_identity_events_link_action_key');
        }
        const row = { ...data, effectiveAt: new Date() };
        state.linkEvents.push(row);
        return row;
      },
    },
  };

  const prisma = {
    $transaction: async <T>(fn: (client: typeof tx) => Promise<T>) => fn(tx),
  } as unknown as PrismaService;

  return { state, prisma, tx, managerMembership };
}

const audit = { create: async () => undefined } as unknown as OperationAuditWriterService;

describe('MD-QA #146: actual own lineup GET → save → GET draft contract', () => {
  it('reads the saved custom subset and current revision while the record source remains an unsubmitted default', async () => {
    // Given: the automatic draft has never represented a human submission.
    const { prisma, state } = createFake();
    for (const sideId of ['side-home', 'side-away']) state.lineups.push({
      id: `automatic-${sideId}`, gameId: 'game-1', sideId, revision: 1,
      state: V1GameLineupState.DRAFT, version: 0, formation: null, supersedesId: null, submittedAt: null,
    });
    const service = new TeamMatchLineupService(prisma, new OperationAuditWriterService());
    const before = await service.getLineup(manager, 'team-match-1');
    expect(before).toMatchObject({ state: 'DRAFT', version: 1, effectiveRosterSource: 'DEFAULT_PREVIEW', hasSavedDraft: false });
    expect(before.participants.map((participant) => participant.userId)).toEqual(['user-1', 'user-2', 'user-3']);
    expect(state.lineups).toHaveLength(2);
    expect(state.participants).toEqual([]);

    // When: a manager explicitly saves one selected player and reopens the editor.
    const saved = await service.saveLineup(manager, 'team-match-1', 'mdqa146-saved-custom-draft', {
      expectedVersion: before.version, participants: [{ userId: 'user-2', jerseyNumber: 22 }],
    });
    const countsAfterSave = { lineups: state.lineups.length, participants: state.participants.length, identities: state.links.length, audits: state.operationAudits.length };
    const reloaded = await service.getLineup(manager, 'team-match-1');

    // Then: GET preserves the editable draft and its CAS token rather than silently filling the full default.
    expect(reloaded).toMatchObject({
      lineupId: saved.lineupId, revision: saved.revision, version: saved.version,
      state: 'DRAFT', effectiveRosterSource: 'DEFAULT_PREVIEW', hasSavedDraft: true,
    });
    expect(reloaded.participants).toEqual([expect.objectContaining({ userId: 'user-2', jerseyNumber: 22 })]);
    expect({ lineups: state.lineups.length, participants: state.participants.length, identities: state.links.length, audits: state.operationAudits.length }).toEqual(countsAfterSave);
    await expect(service.saveLineup(manager, 'team-match-1', 'mdqa146-stale-editor-save', {
      expectedVersion: before.version, participants: [{ userId: 'user-3' }],
    })).rejects.toMatchObject({ status: 409, response: { code: 'VERSION_CONFLICT', details: { expectedVersion: 1, currentVersion: 2 } } });
    expect(state.lineups).toHaveLength(3);
    expect((await service.getLineup(manager, 'team-match-1')).participants).toEqual(reloaded.participants);
  });

  it.each([
    { label: 'linked teammate', entry: { userId: 'user-2', jerseyNumber: 22 }, expected: { userId: 'user-2', jerseyNumber: 22 } },
    { label: 'unlinked guest', entry: { displayName: '회복한 초대 선수', jerseyNumber: 22 }, expected: { userId: null, displayName: '회복한 초대 선수', jerseyNumber: 22 } },
  ])('preserves the first human draft ($label) when the supported recovery route has no earlier automatic snapshot', async ({ entry, expected }) => {
    // Given: the existing recovery path can save a lineup when its initial snapshot is absent.
    const { prisma } = createFake({ gameState: V1GameState.LIVE, startAt: new Date(Date.now() - 60 * 60_000) });
    const service = new TeamMatchLineupService(prisma, new OperationAuditWriterService());
    const saved = await service.saveLineup(manager, 'team-match-1', 'mdqa146-recovery-first-draft', {
      expectedVersion: 0, participants: [entry],
    });
    expect(saved).toMatchObject({ revision: 1, state: 'DRAFT' });

    // When: the manager opens the actual editor after the successful save.
    const reloaded = await service.getLineup(manager, 'team-match-1');

    // Then: revision 1 alone cannot label this human draft an untouched system snapshot.
    expect(reloaded).toMatchObject({ lineupId: saved.lineupId, version: 1, state: 'DRAFT', hasSavedDraft: true });
    expect(reloaded.participants).toEqual([expect.objectContaining(expected)]);
  });
});

describe('MD-QA #146: default submission and arrival transition', () => {
  const arrivedAt = new Date('2026-10-15T09:00:00.000Z');
  function seedAutomatic(state: FakeState) {
    for (const sideId of ['side-home', 'side-away']) state.lineups.push({
      id: `automatic-${sideId}`, gameId: 'game-1', sideId, revision: 1,
      state: V1GameLineupState.DRAFT, version: 0, formation: null, supersedesId: null, submittedAt: null,
    });
    state.participants.push({ id: 'stale-creation-player', lineupId: 'automatic-side-home', sideId: 'side-home', userId: 'departed-user', displayNameSnapshot: '떠난 선수', position: null, arrivedAt: null });
  }
  function seedPreviewArrival(state: FakeState) {
    state.operationAudits.push({
      actorType: 'USER', actorUserId: manager.id, systemActor: null,
      resourceType: 'GAME', resourceId: 'game-1', requestId: 'game-1:arrival:1', action: 'FRIENDLY_DEFAULT_ROSTER_ARRIVAL',
      after: { sequence: 1, basisLineupId: 'automatic-side-home', sideId: 'side-home', teamId: 'team-home', userId: 'user-2', participantId: 'preview-provenance-id', arrivedAt: arrivedAt.toISOString() },
    });
  }

  it('submits exactly the current pristine default displayed by own GET without submitting the opponent', async () => {
    // Given: current membership and the original creation snapshot no longer agree.
    const { prisma, state } = createFake();
    seedAutomatic(state);
    const service = new TeamMatchLineupService(prisma, new OperationAuditWriterService());
    const before = await service.getLineup(manager, 'team-match-1');
    expect(before.participants.map((participant) => participant.userId)).toEqual(['user-1', 'user-2', 'user-3']);

    // When: the manager submits that displayed default directly, without a preceding save.
    await service.submitLineup(manager, 'team-match-1', 'mdqa146-submit-pristine', { expectedVersion: before.version });
    const after = await service.getLineup(manager, 'team-match-1');

    // Then: a real human submission retains the current rows and preview IDs, not the stale snapshot.
    expect(after).toMatchObject({ state: 'SUBMITTED', effectiveRosterSource: 'MANUAL' });
    expect(after.participants.map((participant) => participant.id).sort()).toEqual(before.participants.map((participant) => participant.id).sort());
    expect(after.participants.map((participant) => participant.userId)).not.toContain('departed-user');
    expect(state.lineups.filter((lineup) => lineup.sideId === 'side-away').every((lineup) => lineup.state === 'DRAFT')).toBe(true);
  });

  it('preserves a saved human subset and its existing IDs when submitted', async () => {
    // Given: an explicit saved draft is smaller than the current default.
    const { prisma, state } = createFake();
    seedAutomatic(state);
    const service = new TeamMatchLineupService(prisma, new OperationAuditWriterService());
    const saved = await service.saveLineup(manager, 'team-match-1', 'mdqa146-subset-before-submit', { expectedVersion: 1, participants: [{ userId: 'user-2' }] });
    const before = await service.getLineup(manager, 'team-match-1');

    // When: the manager intentionally submits the saved subset.
    await service.submitLineup(manager, 'team-match-1', 'mdqa146-submit-saved-subset', { expectedVersion: saved.version });
    const after = await service.getLineup(manager, 'team-match-1');

    // Then: only the chosen player and the same stored participant ID become manual.
    expect(after).toMatchObject({ state: 'SUBMITTED', effectiveRosterSource: 'MANUAL' });
    expect(after.participants).toEqual(before.participants);
    expect(after.participants.map((participant) => participant.userId)).toEqual(['user-2']);
  });

  it('carries a preview arrival into the actual newly saved human draft row', async () => {
    // Given: the valid preview arrival is persisted independently of lineup membership.
    const { prisma, state } = createFake();
    seedAutomatic(state);
    seedPreviewArrival(state);
    const service = new TeamMatchLineupService(prisma, new OperationAuditWriterService());

    // When: the manager saves that checked-in player in a custom human draft.
    const saved = await service.saveLineup(manager, 'team-match-1', 'mdqa146-arrived-save', { expectedVersion: 1, participants: [{ userId: 'user-2' }] });

    // Then: changing the draft basis cannot erase the real arrival.
    expect(state.participants.find((participant) => participant.lineupId === saved.lineupId && participant.userId === 'user-2')?.arrivedAt).toEqual(arrivedAt);
  });

  it('carries a later preview arrival when an already saved human subset becomes submitted', async () => {
    // Given: a saved subset exists before its player checks in.
    const { prisma, state } = createFake();
    seedAutomatic(state);
    const service = new TeamMatchLineupService(prisma, new OperationAuditWriterService());
    const saved = await service.saveLineup(manager, 'team-match-1', 'mdqa146-save-before-arrival', { expectedVersion: 1, participants: [{ userId: 'user-2' }] });
    seedPreviewArrival(state);

    // When: the manager submits the existing saved subset after check-in.
    await service.submitLineup(manager, 'team-match-1', 'mdqa146-arrived-submit', { expectedVersion: saved.version });

    // Then: the same chosen participant ID retains the latest real arrival.
    expect(state.participants.find((participant) => participant.lineupId === saved.lineupId && participant.userId === 'user-2')?.arrivedAt).toEqual(arrivedAt);
  });
});

it.each(['cancelled', 'archived'])('%s team-match lineup routes hide the entity even from its manager', async (status) => {
  const { prisma } = createFake({ status });
  const service = new TeamMatchLineupService(prisma, audit);
  await expect(service.getLineup(manager, 'team-match-1')).rejects.toMatchObject({ status: 404, response: { code: 'TEAM_MATCH_NOT_FOUND' } });
  await expect(service.getOpponentLineup(manager, 'team-match-1')).rejects.toMatchObject({ status: 404, response: { code: 'TEAM_MATCH_NOT_FOUND' } });
});

/**
 * 같은 가짜 상태를 **공개 자격 판정이 실제로 읽는 모양**으로 다시 노출한다.
 *
 * 판정을 스펙 안에서 흉내내지 않고 `loadParticipantConsentEligibility`(정본)를 그대로
 * 태우기 위한 것이다 — 그래야 "숨김이 유지된다"가 내 구현을 되읊는 게 아니라 실제
 * 노출 경로에서 성립하는 사실이 된다.
 */
function createConsentReader(state: FakeState) {
  return {
    v1ParticipantIdentityLinkCurrent: {
      findMany: async (args: { where: { participantId: { in: string[] } } }) =>
        state.links.filter((row) => args.where.participantId.in.includes(row.participantId)),
    },
    v1UserRecordConsent: {
      findMany: async (args: { where: { userId: { in: string[] } } }) =>
        state.userConsents.filter((row) => args.where.userId.in.includes(row.userId)),
    },
    v1ParticipantConsentSnapshot: {
      findMany: async (args: { where: { linkId: { in: string[] } } }) =>
        state.consentSnapshots
          .filter((row) => args.where.linkId.in.includes(row.linkId))
          .sort((a, b) => b.consentVersion - a.consentVersion),
    },
  } as unknown as PrismaService;
}

/** 정본 판정을 태워 "이 참가자가 공개 기록에 나타나는가"를 답한다. */
async function isPubliclyVisible(state: FakeState, participantId: string): Promise<boolean> {
  const eligibility = await loadParticipantConsentEligibility(createConsentReader(state), [participantId]);
  const row = eligibility.get(participantId);
  return row !== undefined && isParticipantPubliclyEligible(row);
}

/** 선발 3명(GK 1 + 연동 1 + 게스트 1) + 후보 1명(연동). */
function lineupDto(expectedVersion: number) {
  return {
    expectedVersion,
    starters: [
      { userId: 'user-1', goalkeeper: true },
      { userId: 'user-2' },
      { displayName: '게스트 김' },
    ],
    bench: [{ userId: 'user-3' }],
  };
}

describe('TeamMatchLineupService.saveLineup — 신원 연결', () => {
  it('진행 중이어도 상대 최신 명단이 없고 기록이 없으면 참석명단을 복구한다', async () => {
    const { prisma } = createFake({
      gameState: V1GameState.LIVE,
      startAt: new Date(Date.now() - 60 * 60 * 1000),
    });
    const service = new TeamMatchLineupService(prisma, audit);

    await expect(service.saveLineup(manager, 'team-match-1', 'live-save', lineupDto(0))).resolves.toMatchObject({ revision: 1 });
  });

  it.each([
    ['일반 이벤트', { hasRosterRecord: true }],
    ['결과 revision', { hasResultRevision: true }],
    ['공동 기록', { hasSharedRecord: true }],
  ] as const)('%s이 생긴 뒤에는 확인값으로 우회하지 못한다', async (_label, recordOptions) => {
    const { prisma } = createFake({ gameState: V1GameState.LIVE, ...recordOptions });
    const service = new TeamMatchLineupService(prisma, audit);

    await expect(service.saveLineup(manager, 'team-match-1', `record-blocked-${_label}`, {
      ...lineupDto(0),
      confirmRecordedDataRisk: true,
    })).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'LINEUP_LOCKED_FOR_DIRECT_EDIT' }),
    });
  });

  it('LIVE에서 양 팀 최신 명단이 모두 제출되면 저장을 거절한다', async () => {
    const { state, prisma } = createFake({ gameState: V1GameState.LIVE });
    for (const sideId of ['side-home', 'side-away']) {
      state.lineups.push({
        id: `${sideId}-submitted`,
        gameId: 'game-1',
        sideId,
        revision: 1,
        state: V1GameLineupState.SUBMITTED,
        version: 0,
        formation: null,
        supersedesId: null,
      });
    }
    const service = new TeamMatchLineupService(prisma, audit);

    await expect(
      service.saveLineup(manager, 'team-match-1', 'both-submitted', lineupDto(1)),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'LINEUP_LOCKED_FOR_DIRECT_EDIT' }),
    });
  });

  it('userId 가 실린 참가자마다 연결을 만들고, 게스트에는 만들지 않는다', async () => {
    const { state, prisma } = createFake();
    const service = new TeamMatchLineupService(prisma, audit);

    await service.saveLineup(manager, 'team-match-1', 'key-1', lineupDto(0));

    expect(state.participants).toHaveLength(4);
    // 연동 3명만 연결된다 — 게스트 1명은 플랫폼 계정이 없어 연결 대상이 아니다.
    expect(state.links.map((link) => link.userId).sort()).toEqual(['user-1', 'user-2', 'user-3']);

    // 연결이 **정확한 participant 행**에 걸려야 한다. 이름으로 되짚어 짝지으면
    // 동명이인에서 엉뚱한 사람에게 기록이 붙는다.
    for (const link of state.links) {
      const participant = state.participants.find((row) => row.id === link.participantId);
      expect(participant).toBeDefined();
      expect(participant!.userId).toBe(link.userId);
    }
    const guest = state.participants.find((row) => row.userId === null);
    expect(guest).toBeDefined();
    expect(state.links.some((link) => link.participantId === guest!.id)).toBe(false);

    // 연결의 주체는 저장한 팀장이고, 액션은 로스터 주장이다.
    expect(state.linkEvents).toHaveLength(3);
    for (const event of state.linkEvents) {
      expect(event.action).toBe('ROSTER_ASSERTED');
      expect(event.actorType).toBe('USER');
      expect(event.actorUserId).toBe(manager.id);
      expect(event.eventVersion).toBe(1);
    }
  });

  it('같은 라인업을 다시 저장해도 유니크 제약으로 터지지 않는다 (새 리비전 = 새 연결)', async () => {
    const { state, prisma } = createFake();
    const service = new TeamMatchLineupService(prisma, audit);

    await service.saveLineup(manager, 'team-match-1', 'key-1', lineupDto(0));
    // 두 번째 저장은 새 Idempotency-Key + 올라간 expectedVersion(=직전 revision)으로 들어온다.
    await expect(service.saveLineup(manager, 'team-match-1', 'key-2', lineupDto(1))).resolves.toMatchObject({
      revision: 2,
    });

    // 라인업 리비전마다 참가자 행이 새로 생기므로 연결도 행마다 하나씩 생긴다 —
    // 링크 테이블의 유일성은 participant 기준이지 사용자 기준이 아니다.
    expect(state.participants).toHaveLength(8);
    expect(state.links).toHaveLength(6);
    expect(new Set(state.links.map((link) => link.participantId)).size).toBe(6);
    // 같은 사용자가 같은 경기의 여러 참가자 행에 연결돼 있는 상태가 정상이다.
    expect(state.links.filter((link) => link.userId === 'user-1')).toHaveLength(2);
  });

  it('같은 Idempotency-Key 재시도는 저장을 되풀이하지 않는다', async () => {
    const { state, prisma } = createFake();
    const service = new TeamMatchLineupService(prisma, audit);

    const first = await service.saveLineup(manager, 'team-match-1', 'key-1', lineupDto(0));
    const replay = await service.saveLineup(manager, 'team-match-1', 'key-1', lineupDto(0));

    expect(replay).toMatchObject({ lineupId: first.lineupId, replayed: true });
    // 재시도가 참가자·연결을 한 벌 더 만들면 같은 사람이 한 경기에 두 번 서게 된다.
    expect(state.participants).toHaveLength(4);
    expect(state.links).toHaveLength(3);
  });
});

/**
 * 정정 요청(requestChange)이 만드는 **복사 리비전**의 신원 연결.
 *
 * 이 복사본은 그 사이드의 최신 리비전이 되고, 결과 입력은 최신 리비전의 참가자만
 * 모집단으로 삼는다(latest-lineup-participants.ts). 연결을 옮기지 않으면 그 팀 전원의 개인 기록이 그 경기에서 공개 불가가
 * 되는데, 기록이 생기거나 양 팀 최신 명단이 모두 제출되면 이후 수정은 서버 상태 게이트로 막히므로
 * "다시 저장하면 붙는다"는 자가 치유가 성립하지 않는다 — 킥오프 직전 정정에서 영구화된다.
 */
describe('TeamMatchLineupService.requestChange — 복사 리비전의 신원 연결', () => {
  /** 원정팀이 이미 저장·제출해 둔 라인업(연동 1명 + 게스트 1명, 연동 쪽만 연결 보유). */
  function seedSubmittedAwayLineup(state: FakeState) {
    state.lineups.push({
      id: 'away-lineup-1',
      gameId: 'game-1',
      sideId: 'side-away',
      revision: 1,
      state: V1GameLineupState.SUBMITTED,
      version: 0,
      formation: null,
      supersedesId: null,
    });
    state.participants.push(
      { id: 'away-participant-1', lineupId: 'away-lineup-1', sideId: 'side-away', userId: 'away-user-1', displayNameSnapshot: '원정 선수', position: 'GK' },
      { id: 'away-participant-2', lineupId: 'away-lineup-1', sideId: 'side-away', userId: null, displayNameSnapshot: '원정 게스트', position: null },
    );
    state.linkEvents.push({
      participantId: 'away-participant-1',
      linkId: 'away-link-1',
      eventVersion: 1,
      action: 'ROSTER_ASSERTED',
      userId: 'away-user-1',
      actorType: 'USER',
      actorUserId: 'away-manager-user-id',
      systemActor: null,
      effectiveAt: new Date(),
    });
    state.links.push({ participantId: 'away-participant-1', linkId: 'away-link-1', userId: 'away-user-1' });
  }

  const changeDto = { expectedVersion: 1, reason: '등번호가 잘못 적혔어요.' };

  it('원본에 연결이 있던 참가자는 복사본에도 연결이 따라간다', async () => {
    const { state, prisma } = createFake();
    seedSubmittedAwayLineup(state);
    const service = new TeamMatchLineupService(prisma, audit);

    await service.requestChange(manager, 'team-match-1', 'key-change-1', changeDto);

    const copied = state.participants.filter((row) => row.lineupId !== 'away-lineup-1');
    expect(copied).toHaveLength(2);
    const copiedLinked = copied.find((row) => row.displayNameSnapshot === '원정 선수')!;
    const copiedGuest = copied.find((row) => row.displayNameSnapshot === '원정 게스트')!;

    // 복사본에도 연결이 생겨야 한다 — 이게 없으면 그 팀 전원의 개인 기록이 이 경기에서 사라진다.
    expect(state.links.find((link) => link.participantId === copiedLinked.id)?.userId).toBe('away-user-1');
    // 원본 행의 연결은 그대로 남는다(옛 리비전을 가리키는 결과가 있을 수 있다).
    expect(state.links.find((link) => link.participantId === 'away-participant-1')?.userId).toBe('away-user-1');
    // 원본에 연결이 없던 게스트는 복사본에도 없다 — 없던 사실을 만들어내지 않는다.
    expect(state.links.some((link) => link.participantId === copiedGuest.id)).toBe(false);
    expect(state.links).toHaveLength(2);
  });

  it('복사 연결의 주체는 정정을 요청한 상대팀 팀장이 아니라 시스템이다', async () => {
    const { state, prisma } = createFake();
    seedSubmittedAwayLineup(state);
    const service = new TeamMatchLineupService(prisma, audit);

    await service.requestChange(manager, 'team-match-1', 'key-change-1', changeDto);

    const copiedLinked = state.participants.find(
      (row) => row.lineupId !== 'away-lineup-1' && row.displayNameSnapshot === '원정 선수',
    )!;
    const event = state.linkEvents.find((row) => row.participantId === copiedLinked.id)!;
    // manager 는 홈팀 팀장이다. 그의 이름으로 원정팀 선수의 정체성을 주장하면
    // 감사 기록이 실제 권위와 어긋난다.
    expect(event.actorType).toBe('SYSTEM');
    expect(event.actorUserId).toBeNull();
    expect(event.systemActor).toBe('LINEUP_REVISION_COPY');
    expect(event.action).toBe('ROSTER_ASSERTED');
    expect(event.userId).toBe('away-user-1');
  });

  it('연결이 하나도 없던 라인업의 복사는 연결을 만들지 않는다', async () => {
    const { state, prisma } = createFake();
    seedSubmittedAwayLineup(state);
    // 원본 연결을 지운다 — 자동 로스터뿐인(아무도 작성하지 않은) 사이드의 모양.
    state.links.length = 0;
    state.linkEvents.length = 0;
    const service = new TeamMatchLineupService(prisma, audit);

    await service.requestChange(manager, 'team-match-1', 'key-change-1', changeDto);

    expect(state.participants.filter((row) => row.lineupId !== 'away-lineup-1')).toHaveLength(2);
    expect(state.links).toHaveLength(0);
  });
});

/**
 * 정정 요청 복사본의 **참가자 단위 공개 제외(REVOKED) 승계**.
 *
 * 공개 자격 판정(public-consent.ts)은 참가자 단위 숨김 override 를 **현재 연결의
 * linkId 로만** 읽는다. 복사본은 새 linkId 를 받으므로, 숨김을 함께 옮기지 않으면
 * 본인이 "이 경기만 숨기겠다"고 껐던 기록이 **상대팀 팀장의 정정 요청 한 번으로**
 * 다시 공개된다. 프라이버시가 줄어드는 방향이고, 되돌리려면 새 participantId 를
 * 알아내 revoke 를 다시 불러야 하는데 그 UI 는 없다.
 *
 * 아래 스펙은 숨김 여부를 직접 단언하지 않고 **정본 판정 함수**
 * (`loadParticipantConsentEligibility` + `isParticipantPubliclyEligible`)를 그대로
 * 태워서 답을 얻는다.
 */
const HIDDEN_POLICY_HASH = 'policy-hash-at-hide-time';

/**
 * 원정팀이 제출해 둔 라인업. 연동 선수 2명 모두 사용자 단위 동의(GRANTED)를 켜 뒀고,
 * 그중 `away-user-1` 만 이 경기 하나를 개별로 숨겨 뒀다(REVOKED).
 * 숨기지 않은 `away-user-3` 는 대조군이다 — 이 사람이 정정 뒤에도 공개로 남아야
 * "안 보인다"는 단언이 하네스가 아무것도 못 보는 탓이 아님이 증명된다.
 */
function seedSubmittedAwayLineupWithHiddenPlayer(state: FakeState) {
  state.lineups.push({
    id: 'away-lineup-1',
    gameId: 'game-1',
    sideId: 'side-away',
    revision: 1,
    state: V1GameLineupState.SUBMITTED,
    submittedAt: new Date('2026-10-14T09:00:00.000Z'),
    version: 0,
    formation: null,
    supersedesId: null,
  });
  state.participants.push(
    { id: 'away-participant-1', lineupId: 'away-lineup-1', sideId: 'side-away', userId: 'away-user-1', displayNameSnapshot: '숨긴 선수', position: 'GK' },
    { id: 'away-participant-3', lineupId: 'away-lineup-1', sideId: 'side-away', userId: 'away-user-3', displayNameSnapshot: '공개 선수', position: null },
  );
  state.links.push(
    { participantId: 'away-participant-1', linkId: 'away-link-1', userId: 'away-user-1' },
    { participantId: 'away-participant-3', linkId: 'away-link-3', userId: 'away-user-3' },
  );
  state.userConsents.push(
    { userId: 'away-user-1', state: V1ConsentState.GRANTED },
    { userId: 'away-user-3', state: V1ConsentState.GRANTED },
  );
  // 본인이 이 경기 하나만 숨긴 기록 (POST /games/:id/participants/:pid/consents/revoke).
  state.consentSnapshots.push({
    participantId: 'away-participant-1',
    linkId: 'away-link-1',
    consentVersion: 1,
    state: V1ConsentState.REVOKED,
    policyHash: HIDDEN_POLICY_HASH,
    actorUserId: 'away-user-1',
  });
}

const copyOf = (state: FakeState, lineupId: string, displayName: string) =>
  state.participants.find((row) => row.lineupId === lineupId && row.displayNameSnapshot === displayName)!;

describe('TeamMatchLineupService.requestChange — 공개 제외 승계', () => {
  const changeDto = { expectedVersion: 1, reason: '등번호가 잘못 적혔어요.' };

  it('본인이 숨긴 경기는 상대팀의 정정 요청 뒤에도 공개되지 않는다', async () => {
    const { state, prisma } = createFake();
    seedSubmittedAwayLineupWithHiddenPlayer(state);
    // 전제 확인: 정정 전에는 숨긴 사람만 비공개, 대조군은 공개다.
    expect(await isPubliclyVisible(state, 'away-participant-1')).toBe(false);
    expect(await isPubliclyVisible(state, 'away-participant-3')).toBe(true);

    const changed = await new TeamMatchLineupService(prisma, audit).requestChange(
      manager,
      'team-match-1',
      'key-change-1',
      changeDto,
    );

    const hiddenCopy = copyOf(state, changed.lineupId, '숨긴 선수');
    const openCopy = copyOf(state, changed.lineupId, '공개 선수');
    // 결과는 최신 리비전의 참가자에 붙으므로, 이 복사본이 곧 공개 대상이 된다.
    expect(await isPubliclyVisible(state, hiddenCopy.id)).toBe(false);
    // 대조군: 숨기지 않은 사람은 그대로 공개된다(= 하네스가 공개를 표현할 수 있다).
    expect(await isPubliclyVisible(state, openCopy.id)).toBe(true);
    // 원본 행의 상태도 건드리지 않는다.
    expect(await isPubliclyVisible(state, 'away-participant-1')).toBe(false);
  });

  it('숨김을 옮긴 기록은 정정을 요청한 상대팀 팀장이 아니라 본인의 결정으로 남는다', async () => {
    const { state, prisma } = createFake();
    seedSubmittedAwayLineupWithHiddenPlayer(state);

    const changed = await new TeamMatchLineupService(prisma, audit).requestChange(
      manager,
      'team-match-1',
      'key-change-1',
      changeDto,
    );

    const hiddenCopy = copyOf(state, changed.lineupId, '숨긴 선수');
    const carried = state.consentSnapshots.find((row) => row.participantId === hiddenCopy.id)!;
    expect(carried).toBeDefined();
    // manager 는 홈팀 팀장이다. 그의 id 가 찍히면 "이 사람이 원정팀 선수의 기록을
    // 숨겼다"는 거짓 이력이 된다.
    expect(carried.actorUserId).toBe('away-user-1');
    expect(carried.actorUserId).not.toBe(manager.id);
    expect(carried.policyHash).toBe(HIDDEN_POLICY_HASH);
    // 복사본의 숨김은 **복사본의 현재 연결** 아래에 있어야 판정이 읽는다.
    expect(carried.linkId).toBe(state.links.find((link) => link.participantId === hiddenCopy.id)!.linkId);
  });

  it('숨긴 적 없는 참가자에게는 공개 동의를 만들어내지 않는다', async () => {
    const { state, prisma } = createFake();
    seedSubmittedAwayLineupWithHiddenPlayer(state);

    const changed = await new TeamMatchLineupService(prisma, audit).requestChange(
      manager,
      'team-match-1',
      'key-change-1',
      changeDto,
    );

    const openCopy = copyOf(state, changed.lineupId, '공개 선수');
    // 본인이 만든 적 없는 동의를 새 연결 아래에 날조하지 않는다 — 승계 대상은
    // 노출을 **줄이는** REVOKED 뿐이다.
    expect(state.consentSnapshots.some((row) => row.participantId === openCopy.id)).toBe(false);
  });

  it('정정이 두 번 반복돼도 숨김이 계속 따라간다', async () => {
    const { state, prisma } = createFake();
    seedSubmittedAwayLineupWithHiddenPlayer(state);
    const service = new TeamMatchLineupService(prisma, audit);

    const first = await service.requestChange(manager, 'team-match-1', 'key-change-1', changeDto);
    // 원정팀이 정정해 다시 제출한 상태 — 그래야 두 번째 정정 요청이 가능하다.
    state.lineups.find((row) => row.id === first.lineupId)!.state = V1GameLineupState.SUBMITTED;

    const second = await service.requestChange(manager, 'team-match-1', 'key-change-2', {
      expectedVersion: first.revision,
      reason: '한 번 더 확인해 주세요.',
    });

    const hiddenCopy = copyOf(state, second.lineupId, '숨긴 선수');
    // 한 다리 건너 복사돼도 숨김이 살아 있어야 한다 — 사슬 어디서든 끊기면
    // 그 시점부터 공개된다.
    expect(await isPubliclyVisible(state, hiddenCopy.id)).toBe(false);
    expect(await isPubliclyVisible(state, copyOf(state, second.lineupId, '공개 선수').id)).toBe(true);
  });
});

/**
 * 라인업 **재저장**(saveLineup)의 공개 제외 승계 — 위 정정 요청 승계의 바로 다음 칸.
 *
 * 정정 요청 복사본이 숨김을 물려받아도, 그 복사본을 받은 팀이 자기 라인업을 다시
 * 저장하는 순간 새 participant·새 linkId 가 만들어진다. 판정은 스냅샷을 **현재 연결의
 * linkId 로만** 읽으므로(public-consent.ts), 재저장 경로가 같은 승계를 하지 않으면
 * 본인이 명시적으로 비공개로 돌려놓은 기록이 **팀장의 저장 버튼 한 번으로** 다시
 * 공개된다. 되돌릴 UI 가 없어 본인이 자기 의사를 회복할 방법이 없다.
 *
 * 아래 스펙도 숨김 여부를 직접 단언하지 않고 정본 판정
 * (`loadParticipantConsentEligibility` + `isParticipantPubliclyEligible`)을 태워서 답을 얻는다.
 */
describe('TeamMatchLineupService.saveLineup — 공개 제외 승계', () => {
  /** 원정팀 팀장이 정정 지시대로 다시 짜는 명단 — 숨긴 선수·대조군 그대로 + 게스트 1명. */
  const awayResaveDto = (expectedVersion: number) => ({
    expectedVersion,
    starters: [
      { userId: 'away-user-1', goalkeeper: true },
      { userId: 'away-user-3' },
      { displayName: '원정 게스트' },
    ],
    bench: [],
  });

  const rowOf = (state: FakeState, lineupId: string, userId: string) =>
    state.participants.find((row) => row.lineupId === lineupId && row.userId === userId)!;

  async function reopenForResave(fake: ReturnType<typeof createFake>) {
    seedSubmittedAwayLineupWithHiddenPlayer(fake.state);
    const service = new TeamMatchLineupService(fake.prisma, audit);
    const reopened = await service.requestChange(manager, 'team-match-1', 'privacy-reopen', {
      expectedVersion: 1, reason: '명단을 다시 확인해 주세요.',
    });
    fake.managerMembership.teamId = 'team-away';
    return { service, reopened };
  }

  it('정정 요청을 받은 팀이 라인업을 다시 저장해도 숨긴 경기는 공개되지 않는다', async () => {
    const fake = createFake();
    seedSubmittedAwayLineupWithHiddenPlayer(fake.state);
    const service = new TeamMatchLineupService(fake.prisma, audit);

    // ① 홈팀 팀장이 정정을 요청한다 → 원정 사이드에 복사 리비전이 열린다(숨김 승계됨).
    const reopened = await service.requestChange(manager, 'team-match-1', 'key-change-1', {
      expectedVersion: 1,
      reason: '등번호가 잘못 적혔어요.',
    });
    expect(await isPubliclyVisible(fake.state, copyOf(fake.state, reopened.lineupId, '숨긴 선수').id)).toBe(false);

    // ② 이제 **원정팀** 팀장이 그 지시대로 자기 라인업을 다시 저장한다.
    fake.managerMembership.teamId = 'team-away';
    const resaved = await service.saveLineup(manager, 'team-match-1', 'key-resave-1', awayResaveDto(reopened.revision));
    expect(resaved.lineupId).not.toBe(reopened.lineupId);

    // 결과는 최신 리비전의 참가자에 붙는다 — 여기서 끊기면 그 순간부터 공개된다.
    expect(await isPubliclyVisible(fake.state, rowOf(fake.state, resaved.lineupId, 'away-user-1').id)).toBe(false);
    // 대조군: 숨긴 적 없는 사람은 재저장 뒤에도 그대로 공개된다(= 하네스가 공개를 표현할 수 있다).
    expect(await isPubliclyVisible(fake.state, rowOf(fake.state, resaved.lineupId, 'away-user-3').id)).toBe(true);

    // 옮긴 숨김은 저장 버튼을 누른 팀장이 아니라 본인의 결정으로 남아야 한다.
    const carried = fake.state.consentSnapshots.find(
      (row) => row.participantId === rowOf(fake.state, resaved.lineupId, 'away-user-1').id,
    )!;
    expect(carried.actorUserId).toBe('away-user-1');
    expect(carried.actorUserId).not.toBe(manager.id);
    expect(carried.policyHash).toBe(HIDDEN_POLICY_HASH);
    // 숨김은 **재저장본의 현재 연결** 아래에 있어야 판정이 읽는다.
    expect(carried.linkId).toBe(
      fake.state.links.find((link) => link.participantId === rowOf(fake.state, resaved.lineupId, 'away-user-1').id)!.linkId,
    );
  });

  it('재저장을 반복해도 숨김이 계속 따라간다', async () => {
    const fake = createFake();
    const { state } = fake;
    const { service, reopened } = await reopenForResave(fake);

    const first = await service.saveLineup(manager, 'team-match-1', 'key-1', awayResaveDto(reopened.revision));
    const second = await service.saveLineup(manager, 'team-match-1', 'key-2', awayResaveDto(first.revision));

    // 한 다리 건너 저장돼도 숨김이 살아 있어야 한다 — 한 칸만 이으면 두 번째 저장에서 샌다.
    expect(await isPubliclyVisible(state, rowOf(state, second.lineupId, 'away-user-1').id)).toBe(false);
    expect(await isPubliclyVisible(state, rowOf(state, second.lineupId, 'away-user-3').id)).toBe(true);
  });

  it('게스트로 올랐다가 본인이 가져간(claim) 행의 숨김도 사람 기준으로 이어진다', async () => {
    const fake = createFake();
    const { state } = fake;
    const { service, reopened } = await reopenForResave(fake);
    // 직전 리비전에서는 이름만 올라간 게스트였고, 본인이 신청·승인으로 가져간 상태 —
    // participant.userId 컬럼은 null 인데 연결에는 사람이 있다. 컬럼을 승계 키로 쓰면
    // 여기서 끊긴다.
    rowOf(state, reopened.lineupId, 'away-user-1').userId = null;

    const resaved = await service.saveLineup(manager, 'team-match-1', 'key-1', awayResaveDto(reopened.revision));

    expect(await isPubliclyVisible(state, rowOf(state, resaved.lineupId, 'away-user-1').id)).toBe(false);
    // 이번 저장에 새로 올라간 게스트(연결 없음)에는 아무것도 만들지 않는다.
    const guest = state.participants.find((row) => row.lineupId === resaved.lineupId && row.userId === null)!;
    expect(state.links.some((link) => link.participantId === guest.id)).toBe(false);
    expect(state.consentSnapshots.some((row) => row.participantId === guest.id)).toBe(false);
  });

  it('숨긴 적 없는 사람에게는 공개 동의를 만들어내지 않는다', async () => {
    const fake = createFake();
    const { state } = fake;
    const { service, reopened } = await reopenForResave(fake);
    // 대조군에게 참가자 단위 GRANTED 가 명시적으로 달려 있어도 옮기지 않는다 —
    // GRANTED 와 "스냅샷 없음"은 판정 결과가 같고, 없는 동의를 새 연결 아래에 만들면
    // 본인이 동의한 적 없는 연결에 동의를 날조하는 셈이라 노출을 늘린다.
    const open = rowOf(state, reopened.lineupId, 'away-user-3');
    state.consentSnapshots.push({
      participantId: open.id,
      linkId: state.links.find((link) => link.participantId === open.id)!.linkId,
      consentVersion: 1,
      state: V1ConsentState.GRANTED,
      policyHash: 'policy-hash-at-grant-time',
      actorUserId: 'away-user-3',
    });

    const resaved = await service.saveLineup(manager, 'team-match-1', 'key-1', awayResaveDto(reopened.revision));

    const control = rowOf(state, resaved.lineupId, 'away-user-3');
    expect(state.consentSnapshots.some((row) => row.participantId === control.id)).toBe(false);
    expect(await isPubliclyVisible(state, control.id)).toBe(true);
  });
});

/**
 * 라인업 저장이 동시 요청에 진 경우의 에러 코드.
 *
 * 신원 이벤트 statement 가 P2034 로 지면 mapIdentityEventError 가 먼저 잡아 던지고,
 * 같은 저장의 다른 statement 가 지면 serializable() 이 잡는다. 두 경로가 서로 다른
 * 코드를 내면 클라이언트는 같은 상황(동시 저장 충돌)을 다르게 보게 된다.
 */
describe('TeamMatchLineupService.saveLineup — 동시 충돌 에러 코드', () => {
  const writeConflict = () =>
    new Prisma.PrismaClientKnownRequestError('write conflict', { code: 'P2034', clientVersion: 'test' });

  it('신원 이벤트가 진 충돌도 라인업 행이 진 충돌과 같은 코드로 나간다', async () => {
    const viaIdentity = createFake();
    viaIdentity.tx.v1ParticipantIdentityLinkEvent.create = async () => {
      throw writeConflict();
    };
    const viaLineup = createFake();
    viaLineup.tx.v1GameLineup.create = async () => {
      throw writeConflict();
    };

    await expect(
      new TeamMatchLineupService(viaIdentity.prisma, audit).saveLineup(manager, 'team-match-1', 'key-1', lineupDto(0)),
    ).rejects.toMatchObject({ response: { code: 'COMMAND_CONCURRENCY_CONFLICT' } });
    await expect(
      new TeamMatchLineupService(viaLineup.prisma, audit).saveLineup(manager, 'team-match-1', 'key-1', lineupDto(0)),
    ).rejects.toMatchObject({ response: { code: 'COMMAND_CONCURRENCY_CONFLICT' } });
  });
});

describe('TeamMatchLineupService.saveLineup host-only recruitment', () => {
  it('allows the host manager to save a HOME lineup before an opponent is approved', async () => {
    const { prisma } = createFake({ approvedApplicantTeamId: null });
    const service = new TeamMatchLineupService(prisma, audit);

    await expect(
      service.saveLineup(manager, 'team-match-1', 'host-only-lineup', lineupDto(0)),
    ).resolves.toMatchObject({
      sideId: 'side-home',
      revision: 1,
    });
  });

  it('allows active team members without an attendance invitation or RSVP', async () => {
    const { prisma, state } = createFake({ scheduleAttendance: [{ userId: 'user-1', status: 'NOT_GOING' }] });
    const service = new TeamMatchLineupService(prisma, audit);

    await expect(
      service.saveLineup(manager, 'team-match-1', 'direct-attendance-roster', lineupDto(0)),
    ).resolves.toMatchObject({
      sideId: 'side-home',
      revision: 1,
    });
    // '못 가요' 라고 답한 팀원도 저장된다 — 저장 경로는 응답을 읽지조차 않는다.
    expect(state.scheduleReads).toBe(0);
  });
});

describe('TeamMatchLineupService — 대회·리그 경기는 전체 명단을 쓰지 않는다 (Task 179)', () => {
  const competitions = [
    { label: '리그 시작 전', leagueId: 'league-1', tournamentId: 'league-1', gameState: V1GameState.SCHEDULED },
    { label: '리그 진행 중', leagueId: 'league-1', tournamentId: 'league-1', gameState: V1GameState.LIVE },
    { label: '대회 시작 전', leagueId: null, tournamentId: 'tournament-1', gameState: V1GameState.SCHEDULED },
  ] as const;

  it.each(competitions)('$label: 저장·제출·정정 요청 모두 409 ROSTER_MANAGED_BY_ADJUSTMENTS 이고 리비전을 만들지 않는다', async (row) => {
    const { state, prisma } = createFake({
      leagueId: row.leagueId,
      tournamentId: row.tournamentId,
      gameState: row.gameState,
      startAt: row.gameState === V1GameState.LIVE ? new Date(Date.now() - 60 * 60 * 1000) : undefined,
    });
    const service = new TeamMatchLineupService(prisma, audit);
    const rejected = expect.objectContaining({
      response: expect.objectContaining({ code: 'ROSTER_MANAGED_BY_ADJUSTMENTS' }),
    });

    await expect(service.saveLineup(manager, 'team-match-1', 'competition-save', lineupDto(0))).rejects.toEqual(rejected);
    await expect(service.submitLineup(manager, 'team-match-1', 'competition-submit', { expectedVersion: 0 })).rejects.toEqual(rejected);
    await expect(service.requestChange(manager, 'team-match-1', 'competition-change', { expectedVersion: 0, reason: '명단 정정' })).rejects.toEqual(rejected);
    expect(state.lineups).toHaveLength(0);
    expect(state.participants).toHaveLength(0);
    expect(state.idempotency).toHaveLength(0);
  });

  it('친선은 같은 진행 중 상태에서 그대로 저장된다 (대조군)', async () => {
    const { state, prisma } = createFake({
      gameState: V1GameState.LIVE,
      startAt: new Date(Date.now() - 60 * 60 * 1000),
    });
    const service = new TeamMatchLineupService(prisma, audit);

    await expect(service.saveLineup(manager, 'team-match-1', 'friendly-live', lineupDto(0))).resolves.toMatchObject({ revision: 1 });
    expect(state.lineups).toHaveLength(1);
  });
});

/** 양 팀이 제출한 명단 — 홈은 user-1(#1)·user-2(#2), 원정은 번호 섞인 세 명. */
function seedSubmittedLineups(state: FakeState) {
  for (const sideId of ['side-home', 'side-away']) {
    state.lineups.push({
      id: `${sideId}-lineup`,
      gameId: 'game-1',
      sideId,
      revision: 2,
      state: V1GameLineupState.SUBMITTED,
      version: 1,
      formation: null,
      supersedesId: null,
    });
  }
  state.participants.push(
    { id: 'home-p1', lineupId: 'side-home-lineup', sideId: 'side-home', userId: 'user-1', displayNameSnapshot: '홈 선수1', position: null, jerseyNumber: 1 },
    { id: 'home-p2', lineupId: 'side-home-lineup', sideId: 'side-home', userId: 'user-2', displayNameSnapshot: '홈 선수2', position: null, jerseyNumber: 2 },
    { id: 'away-p9', lineupId: 'side-away-lineup', sideId: 'side-away', userId: 'away-user-1', displayNameSnapshot: '원정 나', position: null, jerseyNumber: 9 },
    { id: 'away-pn', lineupId: 'side-away-lineup', sideId: 'side-away', userId: null, displayNameSnapshot: '원정 가', position: null, jerseyNumber: null },
    { id: 'away-p3', lineupId: 'side-away-lineup', sideId: 'side-away', userId: 'away-user-3', displayNameSnapshot: '원정 다', position: null, jerseyNumber: 3 },
  );
}

function auditSpy() {
  const calls: Array<{ action: string; occurredAt: Date; after: unknown }> = [];
  const writer = {
    create: async (_tx: unknown, input: { action: string; occurredAt: Date; after: unknown }) => {
      calls.push(input);
      return { id: `audit-${calls.length}` };
    },
  } as unknown as OperationAuditWriterService;
  return { calls, writer };
}

describe('TeamMatchLineupService.addLateParticipant — 첫 기록 뒤에는 추가만 (H5 결정 A)', () => {
  it('공동 기록이 시작된 뒤 늦게 온 팀원을 현재 제출본에 붙이고, 변경 이력·감사에 추가 시각을 남긴다', async () => {
    const { state, prisma } = createFake({ gameState: V1GameState.LIVE, hasSharedRecord: true });
    seedSubmittedLineups(state);
    const { calls, writer } = auditSpy();
    const service = new TeamMatchLineupService(prisma, writer);

    const result = await service.addLateParticipant(manager, 'team-match-1', 'late-1', { userId: 'user-3', jerseyNumber: 5 });

    // 새 리비전 없이 같은 제출본에 붙는다 — 기존 행 id(득점이 매달린 곳)는 그대로다.
    expect(state.lineups.filter((row) => row.sideId === 'side-home')).toHaveLength(1);
    expect(result).toMatchObject({ lineupId: 'side-home-lineup', sideId: 'side-home' });
    const homeRows = state.participants.filter((row) => row.lineupId === 'side-home-lineup');
    expect(homeRows.map((row) => row.id)).toEqual(['home-p1', 'home-p2', result.participantId]);
    expect(state.links.map((link) => link.participantId)).toEqual([result.participantId]);
    // 변경 이력 한 줄 + 버전 증가 + 양 팀 종료 확인 초기화.
    expect(state.record).toMatchObject({ version: 4, confirmations: [] });
    expect(state.recordChanges).toEqual([
      expect.objectContaining({ version: 4, action: 'participant_add', actorName: '팀장 님', after: expect.objectContaining({ participantId: result.participantId, jerseyNumber: 5 }) }),
    ]);
    expect(calls).toEqual([expect.objectContaining({ action: 'LINEUP_LATE_ADDITION', occurredAt: expect.any(Date) })]);
    expect(state.scheduleReads).toBe(0);
  });

  it('게스트도 이름만으로 추가되고 신원 연결은 만들지 않는다', async () => {
    const { state, prisma } = createFake({ gameState: V1GameState.LIVE, hasSharedRecord: true });
    seedSubmittedLineups(state);
    const service = new TeamMatchLineupService(prisma, auditSpy().writer);

    await service.addLateParticipant(manager, 'team-match-1', 'late-guest', { displayName: '용병 김' });

    expect(state.participants.at(-1)).toMatchObject({ lineupId: 'side-home-lineup', userId: null, displayNameSnapshot: '용병 김' });
    expect(state.links).toHaveLength(0);
    // 게스트는 받을 사람이 없어 참석명단 포함 알림도 넣지 않는다.
    expect(state.outbox).toEqual([]);
  });

  it('[H1 연결] 늦게 추가된 팀원 한 명에게만 "참석명단에 올랐어요" outbox 를 같은 트랜잭션에 넣는다 — 재시도·중복 추가는 한 건', async () => {
    const { state, prisma } = createFake({ gameState: V1GameState.LIVE, hasSharedRecord: true });
    seedSubmittedLineups(state);
    const service = new TeamMatchLineupService(prisma, auditSpy().writer);

    await service.addLateParticipant(manager, 'team-match-1', 'late-notice', { userId: 'user-3', jerseyNumber: 5 });
    // 같은 요청 재시도(멱등 키 재사용)와 같은 선수 다시 추가(422)는 outbox 를 늘리지 않는다.
    await service.addLateParticipant(manager, 'team-match-1', 'late-notice', { userId: 'user-3', jerseyNumber: 5 });
    await expect(service.addLateParticipant(manager, 'team-match-1', 'late-notice-again', { userId: 'user-3', jerseyNumber: 6 })).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'LINEUP_DUPLICATE_PARTICIPANT' }),
    });

    // 제출 때의 키(`…:{lineupId}`)와 달라야 이미 처리된 제출 행에 막혀 버려지지 않는다. payload 의 userId 로 워커가 이 사람만 본다.
    expect(state.outbox).toEqual([
      {
        businessKey: 'team-match-lineup-included:side-home-lineup:user-3',
        type: 'TEAM_MATCH_LINEUP_INCLUDED_NOTIFICATION',
        aggregateId: 'side-home-lineup',
        payload: { lineupId: 'side-home-lineup', userId: 'user-3' },
      },
    ]);
  });

  it('[H1 연결] 제출 때의 outbox 행이 이미 있어도 늦은 추가의 알림은 따로 들어간다(대조군)', async () => {
    const { state, prisma } = createFake({ gameState: V1GameState.LIVE, hasSharedRecord: true });
    seedSubmittedLineups(state);
    state.outbox.push({
      businessKey: 'team-match-lineup-included:side-home-lineup',
      type: 'TEAM_MATCH_LINEUP_INCLUDED_NOTIFICATION',
      aggregateId: 'side-home-lineup',
      payload: { lineupId: 'side-home-lineup' },
    });
    const service = new TeamMatchLineupService(prisma, auditSpy().writer);

    await service.addLateParticipant(manager, 'team-match-1', 'late-after-submit', { userId: 'user-3' });

    expect(state.outbox.map((row) => row.businessKey)).toEqual([
      'team-match-lineup-included:side-home-lineup',
      'team-match-lineup-included:side-home-lineup:user-3',
    ]);
  });

  it('같은 잠금 상태에서 빼기·번호 변경(전체 저장)은 409 이고 제출본이 그대로다', async () => {
    const { state, prisma } = createFake({ gameState: V1GameState.LIVE, hasSharedRecord: true });
    seedSubmittedLineups(state);
    const service = new TeamMatchLineupService(prisma, auditSpy().writer);

    await expect(
      service.saveLineup(manager, 'team-match-1', 'remove-one', {
        expectedVersion: 2,
        participants: [{ userId: 'user-1', jerseyNumber: 10 }],
      }),
    ).rejects.toMatchObject({ response: expect.objectContaining({ code: 'LINEUP_LOCKED_FOR_DIRECT_EDIT' }) });
    expect(state.participants.filter((row) => row.lineupId === 'side-home-lineup').map((row) => [row.id, row.jerseyNumber])).toEqual([
      ['home-p1', 1],
      ['home-p2', 2],
    ]);
  });

  it('첫 기록 전에는 추가 경로를 열지 않는다 — 참석명단에서 바로 고친다(대조군)', async () => {
    const { state, prisma } = createFake();
    seedSubmittedLineups(state);
    const service = new TeamMatchLineupService(prisma, auditSpy().writer);

    await expect(service.addLateParticipant(manager, 'team-match-1', 'too-early', { userId: 'user-3' })).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'LINEUP_NOT_LOCKED' }),
    });
    expect(state.participants).toHaveLength(5);
  });

  it.each([
    ['결과 revision 이 생긴 뒤(확정)', { hasSharedRecord: true, hasResultRevision: true }, 'LINEUP_LATE_ADDITION_CLOSED'],
    ['경기가 끝난 뒤', { hasSharedRecord: true, status: 'completed' }, 'LINEUP_MATCH_TERMINAL'],
  ] as const)('%s에는 추가도 거절한다', async (_label, options, code) => {
    const { state, prisma } = createFake({ gameState: V1GameState.LIVE, ...options });
    seedSubmittedLineups(state);
    const service = new TeamMatchLineupService(prisma, auditSpy().writer);

    await expect(service.addLateParticipant(manager, 'team-match-1', `closed-${code}`, { userId: 'user-3' })).rejects.toMatchObject({
      response: expect.objectContaining({ code }),
    });
    expect(state.participants).toHaveLength(5);
  });

  it('이미 명단에 있는 선수와 이미 쓰는 번호는 422 로 막는다', async () => {
    const { state, prisma } = createFake({ gameState: V1GameState.LIVE, hasSharedRecord: true });
    seedSubmittedLineups(state);
    const service = new TeamMatchLineupService(prisma, auditSpy().writer);

    await expect(service.addLateParticipant(manager, 'team-match-1', 'dup-user', { userId: 'user-1' })).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'LINEUP_DUPLICATE_PARTICIPANT' }),
    });
    await expect(service.addLateParticipant(manager, 'team-match-1', 'dup-jersey', { userId: 'user-3', jerseyNumber: 2 })).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'LINEUP_DUPLICATE_JERSEY_NUMBER' }),
    });
    expect(state.participants).toHaveLength(5);
  });

  it('상대 팀장이 부르면 자기 팀 명단에만 붙는다 — 우리 제출본은 그대로다', async () => {
    const { state, prisma } = createFake({ gameState: V1GameState.LIVE, hasSharedRecord: true, managerTeamId: 'team-away',
      otherTeamMemberships: { 'team-away': [
        { userId: 'away-user-1', status: 'active' }, { userId: 'away-user-3', status: 'active' }, { userId: 'user-3', status: 'active' },
      ] },
    });
    seedSubmittedLineups(state);
    const service = new TeamMatchLineupService(prisma, auditSpy().writer);

    const result = await service.addLateParticipant(manager, 'team-match-1', 'away-late', { userId: 'user-3' });

    expect(result).toMatchObject({ sideId: 'side-away', lineupId: 'side-away-lineup' });
    expect(state.participants.filter((row) => row.lineupId === 'side-home-lineup')).toHaveLength(2);
  });

  it('팀장·매니저가 아니면 추가 경로도 403 이다', async () => {
    const { state, prisma } = createFake({ gameState: V1GameState.LIVE, hasSharedRecord: true, viewerNotManager: true });
    seedSubmittedLineups(state);
    const service = new TeamMatchLineupService(prisma, auditSpy().writer);

    await expect(service.addLateParticipant(manager, 'team-match-1', 'member-late', { userId: 'user-3' })).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'PERMISSION_DENIED' }),
    });
  });
});

describe('TeamMatchLineupService — 상대 참석명단 공개 (H5 결정 A)', () => {
  const HOUR = 60 * 60 * 1000;

  it('상대가 아직 내지 않았으면 제출 여부만 false 이고 명단 조회는 404 다', async () => {
    const { prisma } = createFake({ publicLineupAt: new Date(Date.now() - HOUR) });
    const service = new TeamMatchLineupService(prisma, audit);

    await expect(service.getLineup(manager, 'team-match-1')).resolves.toMatchObject({
      opponent: { teamName: '원정 FC', submitted: false, published: false, participantCount: null },
    });
    await expect(service.getOpponentLineup(manager, 'team-match-1')).rejects.toMatchObject({
      status: 404,
      response: expect.objectContaining({ code: 'OPPONENT_LINEUP_NOT_SUBMITTED' }),
    });
  });

  it('공개 시각 전에는 제출 여부만 보이고 명단은 403 이다', async () => {
    const { state, prisma } = createFake({ publicLineupAt: new Date(Date.now() + HOUR) });
    seedSubmittedLineups(state);
    const service = new TeamMatchLineupService(prisma, audit);

    await expect(service.getLineup(manager, 'team-match-1')).resolves.toMatchObject({
      opponent: { submitted: true, published: false, participantCount: null },
    });
    await expect(service.getOpponentLineup(manager, 'team-match-1')).rejects.toMatchObject({
      status: 403,
      response: expect.objectContaining({ code: 'OPPONENT_LINEUP_NOT_PUBLIC' }),
    });
  });

  it('공개 시각이 지나면 번호·이름만 번호순으로 준다(번호 없는 사람은 뒤)', async () => {
    const { state, prisma } = createFake({ publicLineupAt: new Date(Date.now() - 1000) });
    seedSubmittedLineups(state);
    const service = new TeamMatchLineupService(prisma, audit);

    await expect(service.getLineup(manager, 'team-match-1')).resolves.toMatchObject({
      opponent: { submitted: true, published: true, participantCount: 3 },
    });
    const view = await service.getOpponentLineup(manager, 'team-match-1');
    expect(view.participants).toEqual([
      { jerseyNumber: 3, displayName: '원정 다' },
      { jerseyNumber: 9, displayName: '원정 나' },
      { jerseyNumber: null, displayName: '원정 가' },
    ]);
    expect(view.teamName).toBe('원정 FC');
  });

  it.each([
    ['킥오프 50분 전(기본 공개 시각 지남)', 50 * 60 * 1000, 'published'],
    ['킥오프 70분 전(기본 공개 시각 전)', 70 * 60 * 1000, 'hidden'],
  ] as const)('정책에 공개 시각이 없으면 킥오프 1시간 전을 쓴다 — %s', async (_label, startsInMs, expected) => {
    const { state, prisma } = createFake({ startAt: new Date(Date.now() + startsInMs) });
    seedSubmittedLineups(state);
    const service = new TeamMatchLineupService(prisma, audit);

    const lineup = await service.getLineup(manager, 'team-match-1');
    expect(lineup.opponent.published).toBe(expected === 'published');
  });

  it('팀장·매니저가 아니면 상대 명단도 403 이다', async () => {
    const { state, prisma } = createFake({ publicLineupAt: new Date(Date.now() - HOUR), viewerNotManager: true });
    seedSubmittedLineups(state);
    const service = new TeamMatchLineupService(prisma, audit);

    await expect(service.getOpponentLineup(manager, 'team-match-1')).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'PERMISSION_DENIED' }),
    });
  });

  it('상대 팀이 보는 쪽에서는 우리 명단이 상대 명단이다', async () => {
    const { state, prisma } = createFake({ publicLineupAt: new Date(Date.now() - HOUR), managerTeamId: 'team-away' });
    seedSubmittedLineups(state);
    const service = new TeamMatchLineupService(prisma, audit);

    const view = await service.getOpponentLineup(manager, 'team-match-1');
    expect(view).toMatchObject({ teamName: '홈 FC' });
    expect(view.participants.map((row) => row.displayName)).toEqual(['홈 선수1', '홈 선수2']);
  });
});

/**
 * W4-V4 결정 B: 두 팀에 모두 속한 우리 팀원을 알린다(막지 않는다). 판정은 상대 **팀 멤버십**만 본다 —
 * 상대 참석명단은 공개 전이라 읽지 않는다. 대조군을 양쪽에 둔다: 양 팀 소속 / 우리 팀만 / 상대 팀을 떠난 사람.
 */
describe('TeamMatchLineupService.getLineup — 상대 팀에도 소속된 팀원 (W4-V4)', () => {
  it('상대 팀 활성 멤버인 우리 팀원만 true — 우리 팀만 소속이거나 상대 팀을 떠났으면 false', async () => {
    const { prisma } = createFake({
      otherTeamMemberships: {
        'team-away': [
          { userId: 'user-1', status: 'active' },
          { userId: 'user-2', status: 'left' },
          { userId: 'away-user-1', status: 'active' },
        ],
      },
    });
    const service = new TeamMatchLineupService(prisma, audit);

    const lineup = await service.getLineup(manager, 'team-match-1');
    expect(lineup.eligibleMembers.map((member) => [member.userId, member.alsoOpponentMember])).toEqual([
      ['user-1', true],
      ['user-2', false],
      ['user-3', false],
    ]);
  });

  it('원정 팀장이 보면 상대는 홈 팀이다 — 자기 팀 멤버십을 상대로 착각하지 않는다', async () => {
    const { prisma } = createFake({
      managerTeamId: 'team-away',
      otherTeamMemberships: {
        'team-home': [{ userId: 'user-3', status: 'active' }],
        'team-away': [{ userId: 'away-user-1', status: 'active' }, { userId: 'away-user-3', status: 'active' }, { userId: 'user-3', status: 'active' }],
      },
    });
    const service = new TeamMatchLineupService(prisma, audit);

    const lineup = await service.getLineup(manager, 'team-match-1');
    expect(lineup.eligibleMembers.filter((member) => member.alsoOpponentMember).map((member) => member.userId)).toEqual(['user-3']);
  });

  it('상대가 아직 정해지지 않았으면 아무도 표시하지 않는다', async () => {
    const { prisma } = createFake({
      approvedApplicantTeamId: null,
      otherTeamMemberships: { 'team-away': [{ userId: 'user-1', status: 'active' }] },
    });
    const service = new TeamMatchLineupService(prisma, audit);

    const lineup = await service.getLineup(manager, 'team-match-1');
    expect(lineup.eligibleMembers.every((member) => member.alsoOpponentMember === false)).toBe(true);
  });
});

describe('TeamMatchLineupService.getLineup — 팀 일정 응답은 읽기 전용 칩 (H5 결정 A)', () => {
  it('연결된 일정이 있으면 응답을, 답하지 않은 팀원은 NO_RESPONSE 를 싣는다', async () => {
    const { prisma } = createFake({
      scheduleAttendance: [
        { userId: 'user-1', status: 'GOING' },
        { userId: 'user-2', status: 'NOT_GOING' },
      ],
    });
    const service = new TeamMatchLineupService(prisma, audit);

    const lineup = await service.getLineup(manager, 'team-match-1');
    expect(lineup.eligibleMembers.map((member) => [member.userId, member.rsvpStatus])).toEqual([
      ['user-1', 'GOING'],
      ['user-2', 'NOT_GOING'],
      ['user-3', 'NO_RESPONSE'],
    ]);
  });

  it('연결된 일정이 없으면 응답 칩을 만들지 않는다(null)', async () => {
    const { prisma } = createFake();
    const service = new TeamMatchLineupService(prisma, audit);

    const lineup = await service.getLineup(manager, 'team-match-1');
    expect(lineup.eligibleMembers.every((member) => member.rsvpStatus === null)).toBe(true);
  });

  it('기록이 시작됐고 우리 명단이 제출돼 있으면 추가만 열린다고 알린다', async () => {
    const { state, prisma } = createFake({ gameState: V1GameState.LIVE, hasSharedRecord: true });
    seedSubmittedLineups(state);
    const service = new TeamMatchLineupService(prisma, audit);

    await expect(service.getLineup(manager, 'team-match-1')).resolves.toMatchObject({
      editable: false,
      lockReason: 'records_exist',
      lateAdditionAllowed: true,
    });
  });
});

/** 홈 팀 명단 한 벌(리비전 2, user-1 #1 · user-2 #2) — 상태만 바꿔 제출본/초안 대조군을 만든다. */
function seedHomeLineup(state: FakeState, lineupState: V1GameLineupState) {
  state.lineups.push({ id: 'home-r2', gameId: 'game-1', sideId: 'side-home', revision: 2, state: lineupState, version: 0, formation: null, supersedesId: null });
  state.participants.push(
    { id: 'home-r2-p1', lineupId: 'home-r2', sideId: 'side-home', userId: 'user-1', displayNameSnapshot: 'user-1 님', position: null, jerseyNumber: 1 },
    { id: 'home-r2-p2', lineupId: 'home-r2', sideId: 'side-home', userId: 'user-2', displayNameSnapshot: 'user-2 님', position: null, jerseyNumber: 2 },
  );
}

/** user-2 를 빼고 user-3 을 넣은 명단. */
const swapUser2ForUser3 = { expectedVersion: 2, participants: [{ userId: 'user-1', jerseyNumber: 1 }, { userId: 'user-3', jerseyNumber: 3 }] };

describe('TeamMatchLineupService.saveLineup — 이미 낸 명단의 저장은 곧바로 새 제출본 (Task 180 R-2)', () => {
  const kickoff = new Date('2026-10-13T11:00:00.000Z');

  it('새 리비전이 제출본으로 생겨, 상대 팀은 계속 "제출 완료"를 보고 공개 뒤에는 바뀐 명단을 본다', async () => {
    const { state, prisma, managerMembership } = createFake({ publicLineupAt: new Date(Date.now() - 1000) });
    seedHomeLineup(state, V1GameLineupState.SUBMITTED);
    const service = new TeamMatchLineupService(prisma, audit);

    const saved = await service.saveLineup(manager, 'team-match-1', 'resubmit-1', swapUser2ForUser3);

    expect(saved).toMatchObject({ revision: 3, state: V1GameLineupState.SUBMITTED });
    expect(state.lineups.at(-1)).toMatchObject({ revision: 3, state: V1GameLineupState.SUBMITTED, submittedAt: expect.any(Date), supersedesId: 'home-r2' });
    // 상대 팀 팀장이 보는 쪽 — 요약과 명단 조회는 최신 리비전을 읽는다.
    managerMembership.teamId = 'team-away';
    expect((await service.getLineup(manager, 'team-match-1')).opponent).toMatchObject({ submitted: true, published: true, participantCount: 2 });
    expect((await service.getOpponentLineup(manager, 'team-match-1')).participants.map((row) => row.jerseyNumber)).toEqual([1, 3]);
  });

  it('부수효과는 저장 → 제출 경로와 같다 — 공개 시각을 박고 새 제출본의 포함 알림을 한 번만 넣는다', async () => {
    const viaSave = createFake({ startAt: kickoff, publicLineupAt: null });
    seedHomeLineup(viaSave.state, V1GameLineupState.SUBMITTED);
    const saveService = new TeamMatchLineupService(viaSave.prisma, audit);
    const saved = await saveService.saveLineup(manager, 'team-match-1', 'resubmit-effects', swapUser2ForUser3);
    // 같은 요청 재시도는 제출본·알림을 늘리지 않는다.
    await saveService.saveLineup(manager, 'team-match-1', 'resubmit-effects', swapUser2ForUser3);

    // 대조군: 예전 [다시 제출] 이 거치던 "초안 → 제출".
    const viaSubmit = createFake({ startAt: kickoff, publicLineupAt: null });
    seedHomeLineup(viaSubmit.state, V1GameLineupState.DRAFT);
    const submitted = await new TeamMatchLineupService(viaSubmit.prisma, audit).submitLineup(manager, 'team-match-1', 'submit-effects', { expectedVersion: 2 });

    const publicAt = new Date(kickoff.getTime() - 60 * 60 * 1000);
    expect(viaSave.state.policy).toEqual({ lineupAt: publicAt });
    expect(viaSubmit.state.policy).toEqual({ lineupAt: publicAt });
    const notice = (lineupId: string) => ({ businessKey: `team-match-lineup-included:${lineupId}`, type: 'TEAM_MATCH_LINEUP_INCLUDED_NOTIFICATION', aggregateId: lineupId, payload: { lineupId } });
    expect(viaSave.state.outbox).toEqual([notice(saved.lineupId)]);
    expect(viaSubmit.state.outbox).toEqual([notice(submitted.lineupId)]);
    expect(viaSave.state.lineups).toHaveLength(2);
  });

  it('제출 전(초안) 명단의 저장은 그대로 초안이다 — 공개 시각·알림도 건드리지 않는다(대조군)', async () => {
    const { state, prisma, managerMembership } = createFake({ startAt: kickoff, publicLineupAt: null });
    seedHomeLineup(state, V1GameLineupState.DRAFT);
    const service = new TeamMatchLineupService(prisma, audit);

    const saved = await service.saveLineup(manager, 'team-match-1', 'draft-save', swapUser2ForUser3);

    expect(saved).toMatchObject({ revision: 3, state: V1GameLineupState.DRAFT });
    expect(state.lineups.at(-1)).toMatchObject({ state: V1GameLineupState.DRAFT, submittedAt: null });
    expect(state.policy).toEqual({ lineupAt: null });
    expect(state.outbox).toEqual([]);
    managerMembership.teamId = 'team-away';
    expect((await service.getLineup(manager, 'team-match-1')).opponent).toMatchObject({ submitted: false });
  });

  it('첫 기록 뒤 잠긴 제출본의 저장은 기존 409 이고 새 제출본·알림을 만들지 않는다', async () => {
    const { state, prisma } = createFake({ gameState: V1GameState.LIVE, hasSharedRecord: true, publicLineupAt: null });
    seedHomeLineup(state, V1GameLineupState.SUBMITTED);
    const service = new TeamMatchLineupService(prisma, audit);

    await expect(service.saveLineup(manager, 'team-match-1', 'locked-resubmit', swapUser2ForUser3)).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'LINEUP_LOCKED_FOR_DIRECT_EDIT' }),
    });
    expect(state.lineups.map((row) => [row.id, row.state])).toEqual([['home-r2', V1GameLineupState.SUBMITTED]]);
    expect(state.outbox).toEqual([]);
    expect(state.policy).toEqual({ lineupAt: null });
  });
});

describe('TeamMatchLineupService.submitLineup — 이미 낸 리비전을 다시 내면 그대로 성공 (Task 180 R-2)', () => {
  const publicAt = new Date('2026-10-13T10:00:00.000Z');

  it('옛 화면 순서(저장 → 제출)로 와도 성공하고, 제출은 리비전·알림·공개 시각을 하나도 더 만들지 않는다', async () => {
    const { state, prisma } = createFake({ publicLineupAt: publicAt });
    seedHomeLineup(state, V1GameLineupState.SUBMITTED);
    const service = new TeamMatchLineupService(prisma, audit);

    const saved = await service.saveLineup(manager, 'team-match-1', 'old-client-save', swapUser2ForUser3);
    const before = { lineups: structuredClone(state.lineups), outbox: structuredClone(state.outbox) };
    const submitted = await service.submitLineup(manager, 'team-match-1', 'old-client-submit', { expectedVersion: saved.revision });

    expect(submitted).toMatchObject({
      lineupId: saved.lineupId,
      revision: 3,
      state: V1GameLineupState.SUBMITTED,
      version: 3,
      publicLineupAt: publicAt.toISOString(),
      replayed: false,
    });
    expect(state.lineups).toEqual(before.lineups);
    expect(state.outbox).toEqual(before.outbox);
    expect(state.policy).toEqual({ lineupAt: publicAt });
  });

  it('리비전이 그새 바뀌었으면 이미 낸 명단이어도 버전 충돌이다 — 남이 낸 명단을 내 제출로 알리지 않는다', async () => {
    const { state, prisma } = createFake({ publicLineupAt: publicAt });
    seedHomeLineup(state, V1GameLineupState.SUBMITTED);
    const service = new TeamMatchLineupService(prisma, audit);

    await expect(service.submitLineup(manager, 'team-match-1', 'stale-submit', { expectedVersion: 1 })).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'VERSION_CONFLICT', details: { expectedVersion: 1, currentVersion: 2 } }),
    });
  });

  it('초안은 그대로 제출된다 — 상태·제출 시각·공개 시각·포함 알림(대조군)', async () => {
    const { state, prisma } = createFake({ publicLineupAt: null });
    seedHomeLineup(state, V1GameLineupState.DRAFT);
    const service = new TeamMatchLineupService(prisma, audit);

    const submitted = await service.submitLineup(manager, 'team-match-1', 'draft-submit', { expectedVersion: 2 });

    expect(submitted).toMatchObject({ lineupId: 'home-r2', state: V1GameLineupState.SUBMITTED, publicLineupAt: expect.any(String) });
    expect(state.lineups).toEqual([expect.objectContaining({ id: 'home-r2', state: V1GameLineupState.SUBMITTED, submittedAt: expect.any(Date), version: 1 })]);
    expect(state.outbox.map((row) => row.businessKey)).toEqual(['team-match-lineup-included:home-r2']);
    expect(state.policy?.lineupAt).toBeInstanceOf(Date);
  });

  it('첫 기록 뒤에는 이미 낸 명단이어도 기존 잠금 409 다', async () => {
    const { state, prisma } = createFake({ gameState: V1GameState.LIVE, hasSharedRecord: true, publicLineupAt: publicAt });
    seedHomeLineup(state, V1GameLineupState.SUBMITTED);
    const service = new TeamMatchLineupService(prisma, audit);

    await expect(service.submitLineup(manager, 'team-match-1', 'locked-submit', { expectedVersion: 2 })).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'LINEUP_LOCKED_FOR_DIRECT_EDIT' }),
    });
    expect(state.idempotency).toHaveLength(0);
  });
});
