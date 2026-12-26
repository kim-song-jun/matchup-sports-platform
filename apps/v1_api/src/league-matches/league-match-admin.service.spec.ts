/**
 * league-match-admin.service.spec.ts
 *
 * 리그 대진 자동 생성이 경기 명단을 어디서 만들고 누구에게 신원 연결을 만드는지 고정한다.
 *   · 참가 명단이 있는 팀 — 명단 선수를 계정과 함께 넣고 ROSTER_ASSERTED 연결이 생긴다
 *     (정본 §3 "명단 = 출전자").
 *   · 참가 명단이 없는 팀 — 팀원 전원을 계정 없이 넣고 연결은 0건이다. 연결을 만들면 명단을
 *     내지 않은 팀원이 상호평가 대상·선수 카드 기록에 오른다.
 *
 * GamesService 는 목으로 바꾸지 않고 진짜 구현을 쓴다 — 연결을 만드는 쪽이
 * createFromSourceInTransaction 이라, 목으로는 "userId 를 실었다" 까지만 보이고 "연결이
 * 생겼다" 는 증명되지 않는다. 가짜 tx 는 호출된 statement 를 전부 기록해 참가자당 statement
 * 수도 같은 하네스에서 센다.
 */
import * as leagueSide from './league-fixture-side-assignment';
import * as scheduleNotice from '../tournaments/fixture-schedule-notice';
import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { Prisma, V1GameSideKey, V1GameSourceType } from '@prisma/client';
import { Test, TestingModule } from '@nestjs/testing';
import { AdminContextService } from '../common/admin-context.service';
import type { V1AuthUser } from '../auth/v1-auth-user';
import type { GameTakeoverService } from '../games/game-takeover.service';
import { GamesService, canonicalGameCommandPayloadHash } from '../games/games.service';
import type { OperationAuditWriterService } from '../common/audit/operation-audit-writer.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { leagueActiveRegistrationWhere } from './league-active-registration';
import { syncLeagueFixtureWeekTitles } from './league-fixture-creation';
import { AdminLeagueListQueryDto, LeagueMatchAdminController } from './league-match-admin.controller';
import { LeagueMatchAdminService } from './league-match-admin.service';
import { TournamentStaffAccessService } from '../tournaments/staff/tournament-staff-access.service';
import { teamMembershipCountFake, teamProfileGenderRuleFake, type FakeTeamMember } from '../../test/helpers/team-membership-gender-fake';

jest.mock('../tournaments/slots/tournament-slot.service', () => ({
  releaseSlotsForRegistrationInTx: jest.fn().mockResolvedValue(undefined),
}));

const adminUser: V1AuthUser = {
  id: 'admin-user-id',
  email: 'admin@test.v1',
  accountStatus: 'active',
  onboardingStatus: 'completed',
};

/** 팀 하나의 활성 멤버십 — 실제 `loadTeamsWithMembers` select 투영과 같은 모양. */
function teamRow(id: string, name: string, membershipIds: string[]) {
  return {
    id,
    name,
    memberships: membershipIds.map((membershipId) => ({
      id: membershipId,
      user: { profile: { nickname: `${membershipId} 님`, displayName: null } },
    })),
  };
}

interface FakeState {
  /** $queryRaw 로 보낸 SQL(값 자리는 ?) — 잠금 대상·순서 단언용. */
  rawSql: string[];
  participants: Array<{
    id: string;
    sideId: string;
    userId: string | null;
    displayNameSnapshot: string;
    jerseyNumber: number | null;
  }>;
  sides: Array<{ id: string; sideKey: string }>;
  links: Array<{ participantId: string; userId: string }>;
  linkEvents: Array<{ participantId: string; action: string; userId: string }>;
  /** "매치가 곧 팀일정" 배선(createTeamMatchScheduleInTx) 검증용 — 대진마다 홈/원정 각각. */
  scheduleCreates: Array<{ teamId: string; teamMatchId: string }>;
  /** 이 트랜잭션에서 실제로 실행된 statement 이름(`모델.메서드`) 순서대로. */
  calls: string[];
  /** dual-write 가 통합 축 거울에 보낸 `updateMany` 인자 — where·data 를 그대로 본다. */
  mirrorUpdates: Array<{ where: { id: string; kind: string; requiresExplicitStart?: boolean; status?: { in: string[] } }; data: { status: string } }>;
  /** 수동 대진의 주차 파생이 읽는 형제 대진 시작 시각. 테스트가 갈아끼운다. */
  siblingStartAts: Date[];
  /** Stored sibling titles; defaults to the legacy "테스트 리그 N주차" form without a game number. */
  siblingTitles?: string[];
  /** When true the sibling query also returns fixtures created in this transaction (read-your-writes). */
  readOwnCreates?: boolean;
  /** `v1TeamMatch.create` 에 실린 data — 제목·시각·장소를 그대로 본다. */
  teamMatchCreates: Array<{ title: string; startAt: Date; endAt?: Date; placeName: string; placeAddress?: string | null; placeLatitude?: number | null; placeLongitude?: number | null; placeProvider?: string | null; placeProviderId?: string | null }>;
  /** 자동 승인 신청서에 실린 data — 어드민 화면에 그대로 노출되는 문구를 본다. */
  applicationCreates: Array<{ message: string; status: string }>;
  /** 잠금 뒤 재조회가 보는 **커밋된** 로스터. 기본은 등록된 두 팀. */
  registeredTeamIds: Set<string>;
  /** 팀별 리그 참가 명단. 기본은 비어 있다(명단 미제출). */
  rosterPlayers: Map<string, Array<{ id: string; userId: string; nickname: string; jerseyNumber?: number; removedAt?: Date | null }>>;
  /** 명단 재계산 이벤트(outbox)를 남긴 팀. */
  rosterSyncTeamIds: string[];
  /** The league row's own config version; the sport-wide default is `config-1`. */
  leagueConfigId: string | null;
  /** 리그(거울 대회 행)의 기본 장소 칸. null 이면 기본 장소 없음. */
  leagueVenue: Record<string, unknown> | null;
}

/** 리그에 등록된 두 팀 — 기존 스펙이 멤버십 이름으로 사이드 배정을 단언하므로 고정한다. */
const KNOWN_TEAMS = new Map([
  ['team-a', teamRow('team-a', 'A팀', ['membership-a1', 'membership-a2'])],
  ['team-b', teamRow('team-b', 'B팀', ['membership-b1', 'membership-b2'])],
]);

function createFake() {
  const state: FakeState = {
    participants: [], sides: [], links: [], linkEvents: [], scheduleCreates: [], calls: [], rawSql: [], mirrorUpdates: [], rosterSyncTeamIds: [],
    // 기본: 서로 다른 두 경기일이 이미 있다(KST 9/5, 9/12).
    siblingStartAts: [new Date('2026-09-05T01:00:00.000Z'), new Date('2026-09-12T01:00:00.000Z')],
    teamMatchCreates: [],
    applicationCreates: [],
    registeredTeamIds: new Set(['team-a', 'team-b']),
    rosterPlayers: new Map(),
    leagueConfigId: 'config-1',
    leagueVenue: null,
  };
  let seq = 0;
  let createdGameId: string | null = null;
  const next = (prefix: string) => {
    seq += 1;
    return `${prefix}-${seq}`;
  };
  /** 모든 가짜 statement 는 이 래퍼를 지나 호출 기록을 남긴다. */
  const track = <A extends unknown[], R>(name: string, fn: (...args: A) => R) => {
    return (...args: A): R => {
      state.calls.push(name);
      return fn(...args);
    };
  };

  const tx = {
    v1TournamentField: { findMany: jest.fn(async () => []), create: jest.fn(async ({ data }: { data: { name: string } }) => ({ id: 'registered-field', ...data })) },
    // dual-write 대상 — 리그 state 를 바꾸는 자리는 통합 축의 거울도 같이 고친다.
    // `updateMany` 는 백필 전에는 0행이 정상이라(거울이 아직 없다) count 0 을 준다.
    // **인자를 잡아 둔다** — 호출 여부만 보면 `where` 에서 `kind` 가드가 빠져도 통과한다.
    v1Tournament: {
      // BE-5: 읽기가 통합 축으로 옮겨졌다. 거울은 `startsOn`→`scheduledAt`,
      // `state`→`status` 로 담으므로 fake 도 그 모양이어야 한다 — 옛 모양(`state`)을 그대로
      // 두면 서비스가 `LEAGUE_STATE_BY_STATUS[undefined]` 를 읽어 조용히 통과한다.
      findFirst: track('v1Tournament.findFirst', async () => ({
        id: 'league-1',
        kind: 'regular_league',
        teamCount: 8,
        maxTeams: null,
        title: '테스트 리그',
        sportId: 'sport-futsal',
        regionId: 'region-1',
        scheduledAt: new Date('2026-09-05T00:00:00.000Z'),
        scheduledEndAt: new Date('2026-11-05T00:00:00.000Z'),
        status: 'draft',
        // `loadLeague` 가 신청 창을 판정하려고 함께 읽는다(2026-09-04). **행에 없으면
        // `undefined` 라 `=== null` 가드를 그냥 지나가고 `.getTime()` 에서 터진다** —
        // 이 스펙 12건이 그렇게 깨졌다. 실제 select 는 이 필드를 읽으므로 fake 도 준다.
        registrationDeadlineAt: null,
        competitionConfigVersionId: state.leagueConfigId,
        ...(state.leagueVenue ?? {}),
        sport: { code: 'futsal' },
        registrations: [{ teamId: 'team-a' }, { teamId: 'team-b' }],
      })),
      updateMany: track('v1Tournament.updateMany', async (args: FakeState['mirrorUpdates'][number]) => {
        state.mirrorUpdates.push(args);
        return { count: 0 };
      }),
    },
    v1Sport: { findFirst: track('v1Sport.findFirst', async () => ({ code: 'futsal' })) },
    v1CompetitionConfigVersion: {
      // Sport-wide default (futsal 20+20) — the old, wrong source for league fixtures.
      findFirst: track('v1CompetitionConfigVersion.findFirst', async () => ({ id: 'config-20' })),
      findUnique: track('v1CompetitionConfigVersion.findUnique', async (args: { where: { id: string } }) => ({
        id: args.where.id,
        status: 'ACTIVE',
        periods: args.where.id === 'config-25'
          ? [{ durationMinutes: 25 }, { durationMinutes: 25 }]
          : args.where.id === 'config-20'
            ? [{ durationMinutes: 20 }, { durationMinutes: 20 }]
            : { count: 2 },
        visibility: { mode: 'live' },
      })),
    },
    v1Team: {
      // ⚠️ `where.id.in` 을 **실제로 지킨다.** 요청한 id 를 그대로 돌려주지 않고 고정 두 팀만
      // 주면, "리그에 등록되지 않은 팀" 과 "비활성/삭제된 팀" 이 구분되지 않는다 — 둘 다
      // 같은 코드(LEAGUE_TEAM_INVALID)로 거부되므로 앞 가드를 지워도 뒤 가드가 같은 응답을
      // 내서 테스트가 통과한다(실측: 등록 검증을 지우는 변이가 green 이었다).
      findMany: track('v1Team.findMany', async (args: { where: { id: { in: string[] } } }) =>
        args.where.id.in.map((id) => KNOWN_TEAMS.get(id) ?? teamRow(id, `${id} 팀`, [`${id}-m1`, `${id}-m2`])),
      ),
      count: track('v1Team.count', async (args: { where: { id: { in: string[] } } }) => args.where.id.in.length),
    },
    // 잠금 뒤 **커밋된** 로스터를 다시 읽는 자리. 테스트가 `state.registeredTeamIds` 를
    // 갈아끼워 "그 사이 팀이 빠졌다" 를 재현한다.
    // BE-5: 로스터 판정이 통합 축의 confirmed 등록으로 옮겨졌다. 같은 `registeredTeamIds`
    // 를 본다 — 두 fake 가 다른 집합을 보면 어느 쪽이 진짜인지 스펙이 못 가른다.
    // #9 (2026-09-19 QA): `loadLeagueTeamRosters`가 명단 빈 등록을 `fillLeagueTeamRoster`
    // 로 즉시 채우려고 `v1TeamMembership`/`v1TournamentPlayer` 도 읽는다. 아래 멤버십은
    // 실명·생년월일·휴대폰을 전부 비워 뒀다 — `evaluateRosterCandidate` 가 항상 막아서
    // "명단 미제출 팀은 계정 없이 들어간다"는 이 스펙의 기존 전제가 그대로 유지된다.
    //
    // `where.teamId` 가 문자열 하나(`fillLeagueTeamRoster`)일 수도, `{ in: [...] }`
    // 배열(자동 채움 알림 `notifyLeagueRosterFillOutcomes`이 팀장을 찾을 때)일 수도 있어
    // 둘 다 받는다.
    v1TeamMembership: {
      findMany: track(
        'v1TeamMembership.findMany',
        async (args: { where: { teamId: string | { in: string[] } } }) => {
          const teamIds = typeof args.where.teamId === 'string' ? [args.where.teamId] : args.where.teamId.in;
          return teamIds.flatMap((teamId) => {
            const team = KNOWN_TEAMS.get(teamId);
            const membershipIds = team
              ? team.memberships.map((m: { id: string }) => m.id)
              : [`${teamId}-m1`, `${teamId}-m2`];
            return membershipIds.map((id) => ({
              teamId,
              userId: id,
              user: { phone: null, phoneVerifiedAt: null, profile: { realName: null, birthDate: null, gender: null } },
            }));
          });
        },
      ),
    },
    // 자동 채움이 성공했든 실패했든(`no_eligible`) 팀장에게 알린다 — 이 스펙은 알림
    // 내용을 단언하지 않으므로 호출이 죽지만 않으면 된다.
    v1Notification: {
      createMany: track('v1Notification.createMany', async (args: { data: unknown[] }) => ({ count: args.data.length })),
    },
    v1TournamentPlayer: {
      // 다른 팀 명단과의 중복 판정용 — 이 스펙에서는 중복 시나리오를 다루지 않는다.
      findMany: track('v1TournamentPlayer.findMany', async () => []),
      // 위 멤버십이 전부 자격 미달이라 실제로는 호출되지 않지만, 혹시 호출되면
      // `state.rosterPlayers`에 반영해 재조회 결과가 어긋나지 않게 한다.
      createMany: track(
        'v1TournamentPlayer.createMany',
        async (args: { data: Array<{ registrationId: string; userId: string; realName: string }> }) => {
          for (const row of args.data) {
            const teamId = row.registrationId.replace(/^reg-/, '');
            const list = state.rosterPlayers.get(teamId) ?? [];
            list.push({ id: `auto-${row.userId}`, userId: row.userId, nickname: row.realName });
            state.rosterPlayers.set(teamId, list);
          }
          return { count: args.data.length };
        },
      ),
    },
    v1TournamentRegistration: {
      upsert: track('v1TournamentRegistration.upsert', async () => ({})),
      findFirst: track('v1TournamentRegistration.findFirst', async (args: { where: { teamId: string } }) =>
        state.registeredTeamIds.has(args.where.teamId) ? { tournamentId: 'league-1' } : null,
      ),
      findMany: track(
        'v1TournamentRegistration.findMany',
        async (args: { where: { teamId?: { in: string[] }; id?: { in: string[] }; players?: { none: object } } }) => {
          const regRow = (teamId: string) => ({
            id: `reg-${teamId}`,
            teamId,
            _count: { players: (state.rosterPlayers.get(teamId) ?? []).length },
            players: (state.rosterPlayers.get(teamId) ?? []).filter((player) => player.removedAt == null).map((player) => ({
              id: player.id,
              userId: player.userId,
              jerseyNumber: player.jerseyNumber ?? null,
              user: { profile: { nickname: player.nickname, displayName: null } },
            })),
          });
          if (args.where.teamId?.in) {
            // `none: {}` is registration history, including removed rows; the projected players above are active only.
            const withoutRows = args.where.players?.none !== undefined;
            return args.where.teamId.in
              .filter((id) => state.registeredTeamIds.has(id))
              .filter((id) => !withoutRows || (state.rosterPlayers.get(id) ?? []).length === 0)
              .map(regRow);
          }
          if (args.where.id?.in) {
            return args.where.id.in.map((id) => regRow(id.replace(/^reg-/, '')));
          }
          return [];
        },
      ),
      count: track('v1TournamentRegistration.count', async (args: { where: { teamId?: string | { not: string }; status?: string | { in: readonly string[] } } }) => {
        // This fake stores confirmed roster registrations only; payment-stage predicates match none.
        if (typeof args.where.status === 'object' && !args.where.status.in.includes('confirmed')) return 0;
        const teamId = args.where.teamId;
        if (typeof teamId === 'string') return state.registeredTeamIds.has(teamId) ? 1 : 0;
        if (teamId !== undefined) {
          return [...state.registeredTeamIds].filter((id) => id !== teamId.not).length;
        }
        return state.registeredTeamIds.size;
      }),
    },
    v1TeamMatch: {
      findUniqueOrThrow: track('v1TeamMatch.findUniqueOrThrow', async () => ({ fieldId: null, placeName: '기존 구장', placeAddress: null, placeLatitude: null, placeLongitude: null, placeProvider: null, placeProviderId: null })),
      count: track('v1TeamMatch.count', async () => 0),
      create: track('v1TeamMatch.create', async (args: { data: { title: string; startAt: Date; endAt?: Date; placeName: string } }) => {
        state.teamMatchCreates.push(args.data);
        return { id: 'team-match-1' };
      }),
      // 수동 대진의 기본 제목이 주차를 파생할 때 읽는 형제 목록.
      // 기본값은 "이미 두 경기일이 있는 리그" — 새로 넣는 경기가 3번째 날이면 3주차다.
      // 주차 제목 맞추기(syncLeagueFixtureWeekTitles)도 같은 목록을 읽는다 — 제목은 각자의 주차와 이미 맞아 고칠 것이 없다.
      findMany: track('v1TeamMatch.findMany', async () => [
        ...state.siblingStartAts.map((startAt, index) => ({
          id: `sibling-${index}`, title: state.siblingTitles?.[index] ?? `테스트 리그 ${index + 1}주차`, startAt, endAt: null,
        })),
        ...(state.readOwnCreates
          ? state.teamMatchCreates.map((row, index) => ({ id: `created-${index}`, title: row.title, startAt: row.startAt, endAt: row.endAt ?? null }))
          : []),
      ]),
      // updateFixture 의 잠금 밖 사전 조회 + 갱신. 장소만 바꾸는 요청이라 시각은 그대로 둔다.
      findFirst: track('v1TeamMatch.findFirst', async () => ({
        id: 'tm-1', leagueId: 'league-1', title: '테스트 리그 1주차',
        startAt: new Date('2026-09-05T01:00:00.000Z'), endAt: new Date('2026-09-05T02:00:00.000Z'),
        hostTeamId: 'team-a', approvedApplicantTeamId: 'team-b', competitionConfigVersionId: 'config-1',
      })),
      update: track('v1TeamMatch.update', async (args: { data: Record<string, unknown> }) => ({
        id: 'tm-1', startAt: new Date('2026-09-05T01:00:00.000Z'), endAt: new Date('2026-09-05T02:00:00.000Z'),
        placeName: null, placeAddress: null, ...args.data,
      })),
    },
    v1TeamMatchApplication: {
      create: track('v1TeamMatchApplication.create', async (args: { data: { message: string; status: string } }) => {
        state.applicationCreates.push(args.data);
        return { id: 'application-1' };
      }),
    },
    // 리그 대진 생성이 "매치가 곧 팀일정" 불변식을 지키도록 양 팀 스케줄을
    // createTeamMatchScheduleInTx 로 함께 만든다(league-match-admin.service.ts).
    // 그 헬퍼가 tx.v1TeamSchedule 을 쓰므로 fake tx 에도 있어야 한다.
    v1TeamSchedule: {
      create: track('v1TeamSchedule.create', async (args: { data: { teamId: string; teamMatchId: string } }) => {
        state.scheduleCreates.push({ teamId: args.data.teamId, teamMatchId: args.data.teamMatchId });
        return { id: next('team-schedule') };
      }),
    },
    v1IdempotencyRecord: {
      findUnique: track('v1IdempotencyRecord.findUnique', async () => null),
      create: track('v1IdempotencyRecord.create', async () => ({})),
    },
    v1Game: {
      findFirst: track('v1Game.findFirst', async () => null),
      findUnique: track('v1Game.findUnique', async () =>
        createdGameId === null
          ? null
          : {
              sourceType: V1GameSourceType.TEAM_MATCH,
              teamMatch: {
                id: 'fixture-1',
                deletedAt: null,
                tournamentId: 'league-1',
                leagueId: 'league-1',
                fieldId: null,
                tournament: { kind: 'regular_league' },
                league: { kind: 'regular_league' },
                tournamentDetails: null,
              },
            },
      ),
      create: track('v1Game.create', async (args: { data: { sourceType: string; competitionConfigVersionId: string } }) => ({
        id: (createdGameId = 'game-1'),
        sourceType: V1GameSourceType.TEAM_MATCH,
        competitionConfigVersionId: args.data.competitionConfigVersionId,
        state: 'SCHEDULED',
        version: 0,
      })),
    },
    v1GameSide: {
      create: track('v1GameSide.create', async (args: { data: { sideKey: string } }) => {
        const row = { id: next('side'), sideKey: args.data.sideKey };
        state.sides.push(row);
        return row;
      }),
    },
    v1GameLineup: {
      create: track('v1GameLineup.create', async (args: { data: { sideId: string } }) => ({
        id: next('lineup'),
        sideId: args.data.sideId,
      })),
    },
    v1GameParticipant: {
      create: track(
        'v1GameParticipant.create',
        async (args: {
          data: { sideId: string; userId?: string | null; displayNameSnapshot: string; jerseyNumber?: number | null };
        }) => {
          const row = {
            id: next('participant'),
            sideId: args.data.sideId,
            userId: args.data.userId ?? null,
            displayNameSnapshot: args.data.displayNameSnapshot,
            jerseyNumber: args.data.jerseyNumber ?? null,
          };
          state.participants.push(row);
          return row;
        },
      ),
    },
    v1GamePeriod: { createMany: track('v1GamePeriod.createMany', async () => ({ count: 2 })) },
    v1GameVisibilityPolicy: { create: track('v1GameVisibilityPolicy.create', async () => ({})) },
    v1ParticipantIdentityLinkCurrent: {
      findUnique: track('v1ParticipantIdentityLinkCurrent.findUnique', async (args: { where: { participantId: string } }) =>
        state.links.find((row) => row.participantId === args.where.participantId) ?? null),
      create: track('v1ParticipantIdentityLinkCurrent.create', async (args: { data: { participantId: string; userId: string } }) => {
        state.links.push({ participantId: args.data.participantId, userId: args.data.userId });
        return args.data;
      }),
      createMany: track('v1ParticipantIdentityLinkCurrent.createMany', async (args: { data: Array<{ participantId: string; userId: string }> }) => {
        state.links.push(...args.data.map(({ participantId, userId }) => ({ participantId, userId })));
        return { count: args.data.length };
      }),
    },
    v1ParticipantIdentityLinkEvent: {
      findFirst: track('v1ParticipantIdentityLinkEvent.findFirst', async () => null),
      create: track('v1ParticipantIdentityLinkEvent.create', async (args: { data: { participantId: string; action: string; userId: string } }) => {
        const row = { ...args.data, effectiveAt: new Date() };
        state.linkEvents.push(row);
        return row;
      }),
      createManyAndReturn: track(
        'v1ParticipantIdentityLinkEvent.createManyAndReturn',
        async (args: { data: Array<{ participantId: string; action: string; userId: string }> }) => {
          const effectiveAt = new Date();
          const rows = args.data.map((data) => ({ ...data, effectiveAt }));
          state.linkEvents.push(...rows);
          return rows;
        },
      ),
    },
    $queryRaw: track('$queryRaw', async (strings: TemplateStringsArray) => {
      state.rawSql.push(strings.join('?'));
      return [{ id: 'league-1' }];
    }),
    // 명단 재계산 이벤트(값 순서: id, business_key, aggregate_type, aggregate_id, type, payload)는 따로 모은다.
    // 실제 재계산은 test/league-matches/league-roster-sync.integration-spec.ts.
    $executeRaw: async (_strings: TemplateStringsArray, ...values: unknown[]) => {
      if (_strings.join('?').includes('pg_advisory_xact_lock')) return 1;
      if (values[4] === 'COMPETITION_ROSTER_RESYNC') {
        state.rosterSyncTeamIds.push((JSON.parse(String(values[5])) as { teamId: string }).teamId);
        return 1;
      }
      state.calls.push('$executeRaw');
      return 1;
    },
    $transaction: async <T>(fn: (client: unknown) => Promise<T>) => fn(tx),
  };

  const prisma = tx as unknown as PrismaService;
  const games = new GamesService(
    prisma,
    { create: async () => undefined } as unknown as OperationAuditWriterService,
    {} as GameTakeoverService,
    new TournamentStaffAccessService(prisma),
  );
  return { state, prisma, games, tx };
}

async function createModule(prisma: PrismaService, games: GamesService) {
  const module: TestingModule = await Test.createTestingModule({
    providers: [
      LeagueMatchAdminService,
      { provide: PrismaService, useValue: prisma },
      { provide: GamesService, useValue: games },
      {
        provide: AdminContextService,
        useValue: {
          getMutationAdmin: jest.fn().mockResolvedValue({ id: 'admin-1', userId: adminUser.id, adminRole: 'ops' }),
          getActiveAdmin: jest.fn().mockResolvedValue({ id: 'admin-1', userId: adminUser.id, adminRole: 'ops' }),
          logAdminAction: jest.fn().mockResolvedValue(undefined),
        },
      },
      { provide: NotificationsService, useValue: { emitToManyDeferred: jest.fn() } },
    ],
  }).compile();
  return module.get(LeagueMatchAdminService);
}

describe('LeagueMatchAdminService.generateFixtures — 자동 로스터와 신원 연결', () => {
  it.each([
    ['generateFixtures', 'closed', true], ['regenerateFixtures', 'closed', true],
    ['generateFixtures', 'closed', false], ['regenerateFixtures', 'closed', false],
    ['generateFixtures', 'draft', false], ['regenerateFixtures', 'draft', false],
    ['generateFixtures', 'draft', true], ['regenerateFixtures', 'draft', true],
  ] as const)('%s: %s 리그의 명시적 시작 모드 %s를 보존한다', async (action, initialStatus, requiresExplicitStart) => {
    const fake = createFake();
    Object.assign(fake.tx, { v1TournamentSlot: { count: async () => 0 } });
    Object.assign(fake.tx.v1TeamMatch, { updateMany: async () => ({ count: 0 }) });
    let status: string = initialStatus;
    const read = fake.tx.v1Tournament.findFirst;
    fake.tx.v1Tournament.findFirst = async () => ({ ...(await read()), status, requiresExplicitStart });
    fake.tx.v1Tournament.updateMany = async ({ where, data }) => {
      if ((where.requiresExplicitStart !== undefined && where.requiresExplicitStart !== requiresExplicitStart) ||
          (where.status && !where.status.in.includes(status))) return { count: 0 };
      status = data.status;
      return { count: 1 };
    };
    fake.tx.v1TeamMatch.findMany = async () => [];
    const service = await createModule(fake.prisma, fake.games);
    const result = await service[action](adminUser, 'league-1', { weeksCount: 1, reason: '일정 준비' });
    expect(result.createdCount).toBeGreaterThan(0);
    expect(fake.state.teamMatchCreates.length).toBeGreaterThan(0);
    expect(status).toBe(requiresExplicitStart ? initialStatus : 'in_progress');
  });

  it.each(['generateFixtures', 'regenerateFixtures'] as const)('보류 중 %s 호출은 대진이나 상태를 바꾸지 않는다', async (action) => {
    const fake = createFake();
    const findFirst = fake.tx.v1Tournament.findFirst;
    fake.tx.v1Tournament.findFirst = async () => ({ ...(await findFirst()), status: 'on_hold' });
    fake.tx.v1TeamMatch.findMany = async () => [];
    const heldService = await createModule(fake.prisma, fake.games);
    await expect(heldService[action](adminUser, 'league-1', { weeksCount: 1, reason: '재생성' }))
      .rejects.toMatchObject({ response: { code: 'LEAGUE_ON_HOLD' } });
    expect(fake.state.teamMatchCreates).toEqual([]);
    expect(fake.state.mirrorUpdates).toEqual([]);
  });

  it('대진 계획 계산 중 보류가 커밋되면 행 잠금 뒤 다시 확인해 생성을 거부한다', async () => {
    const fake = createFake();
    const findFirst = fake.tx.v1Tournament.findFirst;
    let reads = 0;
    fake.tx.v1Tournament.findFirst = async () => ({ ...(await findFirst()), status: ++reads === 1 ? 'draft' : 'on_hold' });
    const heldService = await createModule(fake.prisma, fake.games);
    await expect(heldService.generateFixtures(adminUser, 'league-1', { weeksCount: 1 }))
      .rejects.toMatchObject({ response: { code: 'LEAGUE_ON_HOLD' } });
    expect(fake.state.teamMatchCreates).toEqual([]);
    expect(fake.state.mirrorUpdates).toEqual([]);
  });

  let state: FakeState;
  let service: LeagueMatchAdminService;

  beforeEach(async () => {
    const fake = createFake();
    state = fake.state;
    service = await createModule(fake.prisma, fake.games);
  });

  describe('league period settings drive fixture timing and pin', () => {
    // config-20 equals the sport default (control); config-25 is a league-edited 25+25.
    it.each([
      ['config-25', 50],
      ['config-20', 40],
    ])('generateFixtures: league version %s -> %i minute fixtures pinned to it', async (leagueConfigId, minutes) => {
      state.leagueConfigId = leagueConfigId;

      await service.generateFixtures(adminUser, 'league-1', { weeksCount: 1 });

      expect(state.teamMatchCreates).not.toHaveLength(0);
      for (const created of state.teamMatchCreates as unknown as Array<{ startAt: Date; endAt?: Date; competitionConfigVersionId: string }>) {
        expect(created.competitionConfigVersionId).toBe(leagueConfigId);
        expect(created.endAt).toEqual(new Date(created.startAt.getTime() + minutes * 60_000));
      }
    });

    it('createManualFixture: pins the league version, not the sport default', async () => {
      state.leagueConfigId = 'config-25';

      await service.createManualFixture(adminUser, 'league-1', {
        homeTeamId: 'team-a',
        awayTeamId: 'team-b',
        startsAt: '2026-09-19T01:00:00.000Z',
      });

      expect(state.teamMatchCreates[0]).toMatchObject({ competitionConfigVersionId: 'config-25' });
    });

    it('rejects a league row without a config version instead of defaulting to the sport', async () => {
      state.leagueConfigId = null;

      await expect(service.generateFixtures(adminUser, 'league-1', { weeksCount: 1 }))
        .rejects.toMatchObject({ response: { code: 'COMPETITION_CONFIG_REQUIRED' } });
      expect(state.teamMatchCreates).toEqual([]);
    });
  });

  it('참가 명단이 없는 팀은 팀원 전원을 계정 없이 넣고 신원 연결이 0건이다', async () => {
    await service.generateFixtures(adminUser, 'league-1', { weeksCount: 1 });

    // 참가자 행 자체는 그대로 만들어진다 — 없애는 게 아니라 "사람을 못박지 않는" 것이다.
    expect(state.participants).toHaveLength(4);
    expect(state.participants.every((participant) => participant.userId === null)).toBe(true);

    // 이것이 이 스펙의 본론. 하나라도 생기면 뛰지 않은 팀원이 선수 카드·상호평가에서
    // "기록이 연결된 사람"으로 취급된다.
    expect(state.links).toHaveLength(0);
    expect(state.linkEvents).toHaveLength(0);
    expect(state.calls.filter((call) => call.startsWith('v1ParticipantIdentityLink'))).toEqual([]);
  });

  it('일괄 생성 직후 참가한 모든 팀의 명단 재계산 이벤트를 남긴다(결장 기간·출전정지)', async () => {
    await service.generateFixtures(adminUser, 'league-1', { weeksCount: 1 });

    expect([...new Set(state.rosterSyncTeamIds)].sort()).toEqual(['team-a', 'team-b']);
  });

  it('참가자는 자기 팀 사이드에, 자기 멤버십 이름으로 붙는다', async () => {
    await service.generateFixtures(adminUser, 'league-1', { weeksCount: 1 });

    const homeSideId = state.sides.find((side) => side.sideKey === V1GameSideKey.HOME)!.id;
    const awaySideId = state.sides.find((side) => side.sideKey === V1GameSideKey.AWAY)!.id;
    const namesOn = (sideId: string) =>
      state.participants.filter((row) => row.sideId === sideId).map((row) => row.displayNameSnapshot);

    // 홈/원정이 뒤바뀌면 나중에 입력된 기록이 상대 팀 선수에게 붙는다.
    expect(namesOn(homeSideId)).toEqual(['membership-a1 님', 'membership-a2 님']);
    expect(namesOn(awaySideId)).toEqual(['membership-b1 님', 'membership-b2 님']);
  });

  it('참가 명단이 있는 팀은 명단 선수를 계정·등번호와 함께 넣고 선수마다 ROSTER_ASSERTED 연결이 생긴다', async () => {
    state.rosterPlayers.set('team-a', [
      { id: 'player-a1', userId: 'user-a1', nickname: '가나', jerseyNumber: 9 },
      { id: 'player-a2', userId: 'user-a2', nickname: '다라' },
      { id: 'player-a3', userId: 'user-a3', nickname: '마바' },
    ]);
    state.rosterPlayers.set('team-b', [{ id: 'player-b1', userId: 'user-b1', nickname: '사아' }]);

    await service.generateFixtures(adminUser, 'league-1', { weeksCount: 1 });

    const sideRows = (sideKey: V1GameSideKey) => {
      const sideId = state.sides.find((side) => side.sideKey === sideKey)!.id;
      return state.participants
        .filter((row) => row.sideId === sideId)
        .map((row) => [row.userId, row.displayNameSnapshot]);
    };
    // 팀원 수(각 2명)가 아니라 명단 인원(3명·1명)으로 들어가야 한다.
    expect(sideRows(V1GameSideKey.HOME)).toEqual([['user-a1', '가나'], ['user-a2', '다라'], ['user-a3', '마바']]);
    expect(sideRows(V1GameSideKey.AWAY)).toEqual([['user-b1', '사아']]);
    const homeSideId = state.sides.find((side) => side.sideKey === V1GameSideKey.HOME)!.id;
    expect(state.participants.filter((row) => row.sideId === homeSideId).map((row) => row.jerseyNumber)).toEqual([
      9,
      null,
      null,
    ]);

    expect(state.links).toHaveLength(4);
    for (const link of state.links) {
      expect(state.participants.find((row) => row.id === link.participantId)?.userId).toBe(link.userId);
    }
    expect(state.linkEvents.map((event) => event.action)).toEqual(Array(4).fill('ROSTER_ASSERTED'));
  });

  it('한 팀만 명단을 냈으면 그 팀만 연결되고, 다른 팀은 팀원 전원이 계정 없이 들어간다', async () => {
    state.rosterPlayers.set('team-b', [{ id: 'player-b1', userId: 'user-b1', nickname: '사아' }]);

    await service.generateFixtures(adminUser, 'league-1', { weeksCount: 1 });

    const homeSideId = state.sides.find((side) => side.sideKey === V1GameSideKey.HOME)!.id;
    const homeRows = state.participants.filter((row) => row.sideId === homeSideId);
    expect(homeRows.map((row) => row.displayNameSnapshot)).toEqual(['membership-a1 님', 'membership-a2 님']);
    expect(homeRows.every((row) => row.userId === null)).toBe(true);
    expect(state.links.map((link) => link.userId)).toEqual(['user-b1']);
  });

  it('참가자당 statement 는 create 1건뿐이다 — 대형 리그 트랜잭션 타임아웃 방지', async () => {
    await service.generateFixtures(adminUser, 'league-1', { weeksCount: 1 });

    // 대진 생성은 리그 행을 FOR UPDATE 로 잠근 단일 인터랙티브 트랜잭션(timeout 45s)
    // 안에서 돈다. 참가자당 statement 가 1건을 넘으면 팀·라운드 수에 곱해져 P2028 로
    // 대진 생성 전체가 실패한다(12팀 × 30명 × 104라운드 = 참가자 37,440).
    const perParticipant = state.calls.filter(
      (call) => call === 'v1GameParticipant.create' || call.startsWith('v1ParticipantIdentityLink'),
    );
    expect(perParticipant).toHaveLength(state.participants.length);
  });

  it('명단 선수 연결은 인원과 상관없이 경기당 statement 2건이다', async () => {
    const roster = (team: string) =>
      Array.from({ length: 12 }, (_, index) => ({ id: `player-${team}${index}`, userId: `user-${team}${index}`, nickname: `${team}${index}` }));
    state.rosterPlayers.set('team-a', roster('a'));
    state.rosterPlayers.set('team-b', roster('b'));

    await service.generateFixtures(adminUser, 'league-1', { weeksCount: 1 });

    expect(state.links).toHaveLength(24);
    expect(state.calls.filter((call) => call.startsWith('v1ParticipantIdentityLink'))).toEqual([
      'v1ParticipantIdentityLinkEvent.createManyAndReturn',
      'v1ParticipantIdentityLinkCurrent.createMany',
    ]);
  });

  // 2099-11-21 is a Saturday; a far-future date avoids the past-date rejection.
  it('이틀에 나눠 만든 한 주의 대진은 제목 순번이 날짜를 넘어 이어진다 (둘째 날이 1경기부터 다시 시작하지 않는다)', async () => {
    await service.generateFixtures(adminUser, 'league-1', {
      weeksCount: 4,
      timing: { gameDurationMinutes: 40, breakMinutes: 0, gamesPerDay: 2 },
      schedule: { dates: ['2099-11-21', '2099-11-22'], time: '09:00' },
    });

    expect(state.teamMatchCreates.map((row) => row.title)).toEqual([
      '테스트 리그 1주차 1경기',
      '테스트 리그 1주차 2경기',
      '테스트 리그 1주차 3경기',
      '테스트 리그 1주차 4경기',
    ]);
  });

  describe('previewFixtures — week 는 만들어질 대진 제목의 N주차와 같다', () => {
    const titleWeeks = () => state.teamMatchCreates.map((row) => Number(/ (\d+)주차/.exec(row.title)?.[1]));

    it('토·일은 한 달력 주라 같은 week 이고 다음 주 토요일은 week 2 다 (매치데이 순번은 날마다 오른다)', async () => {
      const dto = {
        weeksCount: 5,
        timing: { gameDurationMinutes: 40, breakMinutes: 0, gamesPerDay: 2 },
        schedule: { dates: ['2099-11-21', '2099-11-22', '2099-11-28'], time: '09:00' },
      };

      const preview = await service.previewFixtures(adminUser, 'league-1', dto);
      await service.generateFixtures(adminUser, 'league-1', dto);

      expect(preview.fixtures.map((fixture) => fixture.matchday)).toEqual([1, 1, 2, 2, 3]);
      expect(preview.fixtures.map((fixture) => fixture.week)).toEqual([1, 1, 1, 1, 2]);
      expect(preview.fixtures.map((fixture) => fixture.week)).toEqual(titleWeeks());
    });

    it('timing 없이 날짜만 고른 미리보기도 제목과 같은 week 를 준다 (round 3 이 week 2)', async () => {
      const dto = { weeksCount: 3, schedule: { dates: ['2099-11-21', '2099-11-22', '2099-11-28'], time: '09:00' } };

      const preview = await service.previewFixtures(adminUser, 'league-1', dto);
      await service.generateFixtures(adminUser, 'league-1', dto);

      expect(preview.fixtures.map((fixture) => fixture.round)).toEqual([1, 2, 3]);
      expect(preview.fixtures.map((fixture) => fixture.week)).toEqual([1, 1, 2]);
      expect(preview.fixtures.map((fixture) => fixture.week)).toEqual(titleWeeks());
    });
  });

  it('하루 경기 수 없이 토·일에 나눠 만든 대진도 제목 순번이 날짜 순서대로 이어진다 (모두 "1주차" 로 겹치지 않는다)', async () => {
    // Dates are sent out of order; the server sorts them, so Sat 11/21 is round 1 and Sun 11/22 round 2.
    await service.generateFixtures(adminUser, 'league-1', {
      weeksCount: 2,
      schedule: { dates: ['2099-11-22', '2099-11-21'], time: '09:00' },
    });

    expect(state.teamMatchCreates.map((row) => ({ title: row.title, startAt: row.startAt.toISOString() }))).toEqual([
      { title: '테스트 리그 1주차 1경기', startAt: '2099-11-21T00:00:00.000Z' },
      { title: '테스트 리그 1주차 2경기', startAt: '2099-11-22T00:00:00.000Z' },
    ]);
  });

  it('roundsCount 가 주차 수 × 팀당 하루 경기 수보다 작으면 그 라운드 수까지만 만든다', async () => {
    // 2팀은 한 라운드 = 한 경기. 3주 × 하루 1경기면 3경기지만 roundsCount 1 이면 한 경기뿐이다.
    await service.generateFixtures(adminUser, 'league-1', { weeksCount: 3, roundsCount: 1 });
    expect(state.calls.filter((call) => call === 'v1TeamMatch.create')).toHaveLength(1);
  });

  it('roundsCount 가 더 커도 주차 수 × 팀당 하루 경기 수를 넘기지 않는다', async () => {
    await service.generateFixtures(adminUser, 'league-1', { weeksCount: 2, roundsCount: 5 });
    expect(state.calls.filter((call) => call === 'v1TeamMatch.create')).toHaveLength(2);
  });

  it('리그를 active 로 옮길 때 통합 축 거울의 status 도 같이 옮긴다 (dual-write)', async () => {
    await service.generateFixtures(adminUser, 'league-1', { weeksCount: 1 });

    // 호출 여부만 보지 않는다 — `where` 에서 `kind` 가드가 빠지면 같은 id 의 **진짜 대회**를
    // 덮어쓸 수 있는데, 호출됐다는 것만으로는 그게 안 보인다.
    expect(state.mirrorUpdates).toEqual([
      { where: { id: 'league-1', kind: 'regular_league', requiresExplicitStart: false, status: { in: ['draft', 'open', 'closed'] } }, data: { status: 'in_progress' } },
    ]);
  });

  /**
   * Task 164 BE-1 — 한 경기 생성을 `createLeagueFixture` 로 추출했다(자동·수동이 같은 함수).
   * **추출 전후 동일성을 다섯 부수효과 각각으로 못 박는다.**
   *
   * "생성된 행 수가 같다" 로 뭉뚱그리면 아무것도 못 잡는다 — 하나가 빠지고 다른 하나가
   * 두 번 생기면 총계는 같다. 그리고 이 다섯은 각각 **다른 화면·알림**을 켠다:
   *   ① 팀매치         경기 자체
   *   ② 팀 일정 2건    팀 캘린더 · 용병 모집(일정의 자식) · D-1 리마인더
   *   ③ 게임/사이드/로스터  결과 입력 · 기록
   *   ④ 승인된 신청서   재생성본과 최초 생성본의 계약 동일성
   *   ⑤ 결과입력 리마인더  시작 +24h 미입력 시 운영자 알림
   * 실제로 ②가 빠진 채로 배포돼 리그 경기가 팀 캘린더에 한 건도 안 뜬 적이 있다.
   */
  it('한 대진 생성이 다섯 부수효과를 모두 만든다 (추출 전후 동일성)', async () => {
    await service.generateFixtures(adminUser, 'league-1', { weeksCount: 1 });

    // ① 팀매치 — 2팀·1주차면 정확히 한 경기.
    expect(state.calls.filter((call) => call === 'v1TeamMatch.create')).toHaveLength(1);

    // ② 양 팀 팀 일정. 팀별로 정확히 하나씩이고 같은 대진을 가리킨다.
    expect(state.scheduleCreates.map((row) => row.teamId).sort()).toEqual(['team-a', 'team-b']);
    expect(new Set(state.scheduleCreates.map((row) => row.teamMatchId)).size).toBe(1);

    // ③ 게임 사이드 2개 + 자동 로스터(양 팀 멤버 2명씩 = 4). 로스터에는 사람을 붙이지
    //    않는다 — 붙이면 안 뛴 팀원 전원에게 신원 연결이 생긴다(그 근거는 함수 주석에).
    expect(state.sides.map((side) => side.sideKey).sort()).toEqual([V1GameSideKey.AWAY, V1GameSideKey.HOME]);
    expect(state.participants).toHaveLength(4);
    expect(state.participants.every((row) => row.userId === null)).toBe(true);

    // ④ 승인된 신청서 1건.
    expect(state.calls.filter((call) => call === 'v1TeamMatchApplication.create')).toHaveLength(1);

    // ⑤ 결과입력 리마인더 — outbox 에 $executeRaw 로 넣는다.
    expect(state.calls.filter((call) => call === '$executeRaw')).toHaveLength(1);
  });

  describe('수동 대진 추가 (Task 164 BE-1)', () => {
    const manual = {
      homeTeamId: 'team-a',
      awayTeamId: 'team-b',
      startsAt: '2026-09-19T01:00:00.000Z',
    } as const;

    /**
     * **핵심 계약**: 수동 추가가 자동 생성과 **같은 부수효과**를 낸다. 두 경로가 각자
     * 팀매치를 만들면 한쪽에만 빠지는데, 그게 실제로 일어났던 사고다(리그 대진이 팀
     * 일정을 안 만들어 참가 팀 캘린더에 한 건도 안 떴다).
     */
    it('자동 생성과 같은 다섯 부수효과를 낸다', async () => {
      await service.createManualFixture(adminUser, 'league-1', { ...manual });

      expect(state.calls.filter((call) => call === 'v1TeamMatch.create')).toHaveLength(1);
      expect(state.scheduleCreates.map((row) => row.teamId).sort()).toEqual(['team-a', 'team-b']);
      expect(new Set(state.scheduleCreates.map((row) => row.teamMatchId)).size).toBe(1);
      expect(state.sides.map((side) => side.sideKey).sort()).toEqual([V1GameSideKey.AWAY, V1GameSideKey.HOME]);
      expect(state.participants).toHaveLength(4);
      expect(state.participants.every((row) => row.userId === null)).toBe(true);
      expect(state.calls.filter((call) => call === 'v1TeamMatchApplication.create')).toHaveLength(1);
      expect(state.calls.filter((call) => call === '$executeRaw')).toHaveLength(1);
    });

    /**
     * 신청서 문구는 **어드민 화면에 그대로 노출된다**(팀매치 상세의 applications.message).
     * 자동·수동이 같은 함수를 쓰므로 경로를 단정하면 수동으로 넣은 경기가 "자동 생성" 이라고
     * 표시된다 — 운영자가 자기가 손으로 넣은 경기를 시스템이 만든 것으로 읽는다.
     */
    it('끼어든 경기로 팀 경기 순서가 바뀌므로 양 팀의 명단 재계산 이벤트를 남긴다', async () => {
      await service.createManualFixture(adminUser, 'league-1', { ...manual });

      expect([...state.rosterSyncTeamIds].sort()).toEqual(['team-a', 'team-b']);
    });

    it('자동 승인 신청서 문구가 경로를 단정하지 않는다', async () => {
      await service.createManualFixture(adminUser, 'league-1', { ...manual });

      expect(state.applicationCreates).toHaveLength(1);
      expect(state.applicationCreates[0].status).toBe('approved');
      expect(state.applicationCreates[0].message).not.toContain('자동');
    });

    /**
     * 제목 기본값은 **화면과 같은 규칙**으로 주차를 파생한다(`league-week-number.ts`).
     * 저장된 제목을 흉내 내면 안 되는 이유가 그 모듈에 있다 — 재일정은 `startAt` 만 바꾸고
     * `title` 은 두므로 저장된 주차가 낡는다. 여기서 다른 규칙을 쓰면 새로 넣은 경기만
     * 화면과 다른 주차로 불린다.
     */
    it('제목 미지정: 그 리그의 경기 주를 세어 주차를 파생한다 (새 주 = 3번째 주 → 3주차)', async () => {
      // 형제 경기 두 주(9/5, 9/12) + 새 경기 9/19 → 3번째 주.
      await service.createManualFixture(adminUser, 'league-1', { ...manual });

      expect(state.teamMatchCreates[0].title).toBe('테스트 리그 3주차 1경기');
    });

    it('제목 미지정: 이미 경기가 있는 날에 넣으면 그 날의 주차를 쓴다 (9/5 → 1주차)', async () => {
      await service.createManualFixture(adminUser, 'league-1', {
        ...manual,
        startsAt: '2026-09-05T08:00:00.000Z',
      });

      // Same KST day as an existing fixture, so not a new week; it is the week's second game.
      expect(state.teamMatchCreates[0].title).toBe('테스트 리그 1주차 2경기');
    });

    // 2026-11-03 사용자 확정: 주차는 달력 주(월~일)다 — 토요일 경기가 있는 주의 일요일은 새 주차가 아니다.
    it('제목 미지정: 같은 주 일요일에 넣으면 그 주의 주차를 쓴다 (9/5 토 → 9/6 일도 1주차)', async () => {
      await service.createManualFixture(adminUser, 'league-1', {
        ...manual,
        startsAt: '2026-09-06T01:00:00.000Z',
      });
      expect(state.teamMatchCreates[0].title).toBe('테스트 리그 1주차 2경기');
    });

    it('제목 미지정: 같은 주 안에서는 날짜가 달라도 그 주의 다음 순번을 붙인다 (토 8경기 + 일 7경기 → 16경기)', async () => {
      state.siblingStartAts = [
        ...Array.from({ length: 8 }, () => new Date('2026-11-20T15:00:00.000Z')), // 11/21(토) 00:00 KST
        ...Array.from({ length: 7 }, () => new Date('2026-11-21T15:00:00.000Z')), // 11/22(일) 00:00 KST
      ];
      state.siblingTitles = Array.from({ length: 15 }, (_, index) => `테스트 리그 1주차 ${index + 1}경기`);

      await service.createManualFixture(adminUser, 'league-1', { ...manual, startsAt: '2026-11-22T03:00:00.000Z' });

      expect(state.teamMatchCreates[0].title).toBe('테스트 리그 1주차 16경기');
    });

    it('제목 미지정: 다른 주에 넣으면 1경기부터 센다 — 같은 리그의 앞 주 순번을 끌어오지 않는다 (대조군)', async () => {
      state.siblingStartAts = [new Date('2026-11-20T15:00:00.000Z'), new Date('2026-11-21T15:00:00.000Z')];
      state.siblingTitles = ['테스트 리그 1주차 1경기', '테스트 리그 1주차 2경기'];

      await service.createManualFixture(adminUser, 'league-1', { ...manual, startsAt: '2026-11-28T03:00:00.000Z' });

      expect(state.teamMatchCreates[0].title).toBe('테스트 리그 2주차 1경기');
    });

    it('createManualFixtures: 한 번에 넣은 같은 주 경기는 방금 만든 경기를 세어 순번이 이어진다', async () => {
      // The real DB reads rows created earlier in the same transaction; the fake tx must too.
      state.siblingStartAts = [];
      state.readOwnCreates = true;

      await service.createManualFixtures(adminUser, 'league-1', [
        { ...manual, startsAt: '2026-09-19T03:00:00.000Z' }, // 9/19(토)
        { ...manual, startsAt: '2026-09-20T03:00:00.000Z' }, // 9/20(일) — 같은 달력 주
        { ...manual, startsAt: '2026-09-26T03:00:00.000Z' }, // 9/26(토) — 다음 주
      ]);

      expect(state.teamMatchCreates.map((row) => row.title)).toEqual([
        '테스트 리그 1주차 1경기',
        '테스트 리그 1주차 2경기',
        '테스트 리그 2주차 1경기',
      ]);
    });

    it('createManualFixtures: 여러 경기를 한 트랜잭션에서 만들고 만든 순서대로 id 를 돌려준다', async () => {
      const result = await service.createManualFixtures(adminUser, 'league-1', [
        { ...manual },
        { ...manual, startsAt: '2026-09-19T03:00:00.000Z' },
      ]);
      expect(state.teamMatchCreates).toHaveLength(2);
      expect(result).toEqual({ leagueId: 'league-1', teamMatchIds: ['team-match-1', 'team-match-1'] });
      // 리그 행 잠금 1회 + createLeagueFixture 설정 버전 조회 1회(배치당 호이스트) + 경기 생성(GamesService) 2회.
      expect(state.rawSql.filter((sql) => /v1_tournaments.*FOR UPDATE/s.test(sql))).toHaveLength(1);
      expect(state.calls.filter((call) => call === 'v1CompetitionConfigVersion.findUnique')).toHaveLength(3);
    });

    it('createManualFixtures: 한 경기라도 같은 팀끼리면 아무 경기도 만들지 않는다', async () => {
      await expect(service.createManualFixtures(adminUser, 'league-1', [
        { ...manual },
        { ...manual, awayTeamId: manual.homeTeamId },
      ])).rejects.toMatchObject({ response: { code: 'LEAGUE_TEAM_INVALID' } });
      expect(state.teamMatchCreates).toHaveLength(0);
    });

    it('제목을 주면 그대로 쓴다 (공백만 준 것은 미지정으로 본다)', async () => {
      await service.createManualFixture(adminUser, 'league-1', { ...manual, title: '  결승 재경기  ' });
      expect(state.teamMatchCreates[0].title).toBe('결승 재경기');

      state.teamMatchCreates.length = 0;
      await service.createManualFixture(adminUser, 'league-1', { ...manual, title: '   ' });
      expect(state.teamMatchCreates[0].title).toBe('테스트 리그 3주차 1경기');
    });

    it('durationMinutes 를 주면 종료 시각이 붙고, 안 주면 비운다', async () => {
      await service.createManualFixture(adminUser, 'league-1', { ...manual, durationMinutes: 90 });
      expect(state.teamMatchCreates[0].endAt).toEqual(new Date('2026-09-19T02:30:00.000Z'));

      state.teamMatchCreates.length = 0;
      await service.createManualFixture(adminUser, 'league-1', { ...manual });
      // 종료 시각을 직접 받지 않으므로 "시작보다 이른 종료" 를 만들 입력 자체가 없다.
      expect(state.teamMatchCreates[0].endAt).toBeUndefined();
    });

    it('durationMinutes 가 null 이어도 미지정으로 본다 — 0분 경기를 만들지 않는다', async () => {
      // `@IsOptional()` 은 null 을 통과시키고 `@Type(() => Number)` 도 null 을 숫자로
      // 바꾸지 않는다(실측). `=== undefined` 만 보면 `null * 60_000 === 0` 이라
      // **종료 = 시작**인 경기가 저장된다 — DTO 가 약속한 "이른 종료를 만들 입력을 두지
      // 않는다" 가 그 자리에서 깨진다.
      await service.createManualFixture(adminUser, 'league-1', {
        ...manual,
        durationMinutes: null as unknown as undefined,
      });

      expect(state.teamMatchCreates[0].endAt).toBeUndefined();
    });

    it('장소 미지정·공백이고 리그 기본 장소도 없으면 "장소 미정" + 좌표 없음', async () => {
      await service.createManualFixture(adminUser, 'league-1', { ...manual, placeName: '  ' });
      expect(state.teamMatchCreates[0]).toMatchObject({
        placeName: '장소 미정', placeAddress: null, placeLatitude: null, placeLongitude: null, placeProvider: null, placeProviderId: null,
      });
    });

    it('장소 이름이 비면 리그 기본 장소 스냅샷을 그대로 상속한다', async () => {
      state.leagueVenue = {
        venue: '상암 풋살파크', venueAddress: '서울 마포구 월드컵로 240', latitude: 37.57, longitude: 126.89, venueProvider: 'kakao', venueProviderId: '555',
      };
      await service.createManualFixture(adminUser, 'league-1', { ...manual });
      expect(state.teamMatchCreates[0]).toMatchObject({
        placeName: '상암 풋살파크', placeAddress: '서울 마포구 월드컵로 240', placeLatitude: 37.57, placeLongitude: 126.89, placeProvider: 'kakao', placeProviderId: '555',
      });
    });

    it('경기가 직접 고른 장소는 리그 기본 장소를 덮어쓴다', async () => {
      state.leagueVenue = {
        venue: '상암 풋살파크', venueAddress: '서울 마포구 월드컵로 240', latitude: 37.57, longitude: 126.89, venueProvider: 'kakao', venueProviderId: '555',
      };
      await service.createManualFixture(adminUser, 'league-1', {
        ...manual, placeName: '망원 풋살장', placeAddress: '서울 마포구 망원로 1', placeLatitude: 37.55, placeLongitude: 126.9, placeProvider: 'kakao', placeProviderId: '777',
      });
      expect(state.teamMatchCreates[0]).toMatchObject({
        placeName: '망원 풋살장', placeAddress: '서울 마포구 망원로 1', placeLatitude: 37.55, placeLongitude: 126.9, placeProvider: 'kakao', placeProviderId: '777',
      });
    });

    it('이름만 직접 입력하면 리그 기본 장소의 좌표를 따라 붙이지 않는다', async () => {
      state.leagueVenue = {
        venue: '상암 풋살파크', venueAddress: '서울 마포구 월드컵로 240', latitude: 37.57, longitude: 126.89, venueProvider: 'kakao', venueProviderId: '555',
      };
      await service.createManualFixture(adminUser, 'league-1', { ...manual, placeName: '동네 운동장' });
      expect(state.teamMatchCreates[0]).toMatchObject({
        placeName: '동네 운동장', placeLatitude: null, placeLongitude: null, placeProvider: null, placeProviderId: null,
      });
    });

    it('경기 수정에서 이름 없이 주소만 오면 PLACE_NAME_REQUIRED 로 거부한다(옛 핀과 새 주소가 섞이지 않게)', async () => {
      await expect(
        service.updateFixture(adminUser, 'league-1', 'tm-1', { placeAddress: '서울 마포구 다른 주소 1' }),
      ).rejects.toMatchObject({ response: { code: 'PLACE_NAME_REQUIRED' } });
      expect(state.calls).not.toContain('v1TeamMatch.update');
    });

    it('좌표 일부만 보내면 PLACE_SNAPSHOT_INCOMPLETE 로 거부하고 경기를 만들지 않는다', async () => {
      await expect(
        service.createManualFixture(adminUser, 'league-1', { ...manual, placeName: '망원', placeLatitude: 37.5 }),
      ).rejects.toMatchObject({ response: { code: 'PLACE_SNAPSHOT_INCOMPLETE' } });
      expect(state.teamMatchCreates).toHaveLength(0);
    });

    it('일괄 생성도 빈 장소 이름이면 리그 기본 장소를 모든 경기에 상속한다', async () => {
      state.leagueVenue = {
        venue: '상암 풋살파크', venueAddress: null, latitude: 37.57, longitude: 126.89, venueProvider: 'kakao', venueProviderId: '555',
      };
      await service.generateFixtures(adminUser, 'league-1', { weeksCount: 1 });
      expect(state.teamMatchCreates.length).toBeGreaterThan(0);
      for (const created of state.teamMatchCreates) {
        expect(created).toMatchObject({ placeName: '상암 풋살파크', placeLatitude: 37.57, placeProviderId: '555' });
      }
    });

    it('이 리그에 등록되지 않은 팀은 422 로 거부하고 아무것도 만들지 않는다', async () => {
      await expect(
        service.createManualFixture(adminUser, 'league-1', { ...manual, awayTeamId: 'team-zzz' }),
      ).rejects.toMatchObject({ response: { code: 'LEAGUE_TEAM_INVALID' } });

      // 검증 게이트를 통과한 뒤에야 쓰기가 시작돼야 한다 — 반쪽 생성이 남으면 안 된다.
      expect(state.calls.filter((call) => call === 'v1TeamMatch.create')).toHaveLength(0);
      expect(state.scheduleCreates).toHaveLength(0);
    });

    /**
     * TOCTOU — 잠금 **밖** 스냅샷(`league.teams`)으로 판정하면, 그 사이 `removeTeam` 이
     * 커밋됐을 때 **이미 리그에서 빠진 팀으로 대진이 생긴다.** 그 대진은 제거 경로가
     * 취소할 목록을 읽을 때는 아직 없었으므로 로스터에 없는 팀을 가리킨 채 남는다.
     *
     * 여기서는 잠금 뒤 재조회가 보는 커밋된 로스터에서 원정 팀을 빼서 그 순간을 만든다.
     * 잠금 밖 `league.teams` 에는 여전히 두 팀이 있으므로, 재조회를 안 하면 통과한다.
     */
    it('잠근 뒤 로스터를 다시 읽는다 — 그 사이 빠진 팀이면 422 이고 아무것도 만들지 않는다', async () => {
      state.registeredTeamIds.delete('team-b');

      await expect(
        service.createManualFixture(adminUser, 'league-1', { ...manual }),
      ).rejects.toMatchObject({ response: { code: 'LEAGUE_TEAM_INVALID' } });

      expect(state.calls.filter((call) => call === 'v1TeamMatch.create')).toHaveLength(0);
      expect(state.scheduleCreates).toHaveLength(0);
      // 재조회는 **리그 행을 잠근 뒤**여야 한다 — 순서가 뒤집히면 잠금이 보호하는 게 없다.
      const lockAt = state.calls.indexOf('$queryRaw');
      // BE-5: 잠근 뒤 다시 읽는 대상이 통합 축의 confirmed 등록으로 옮겨졌다.
      const recheckAt = state.calls.indexOf('v1TournamentRegistration.findMany');
      expect(lockAt).toBeGreaterThanOrEqual(0);
      expect(recheckAt).toBeGreaterThan(lockAt);
    });

    it('같은 팀끼리는 422 로 거부한다', async () => {
      await expect(
        service.createManualFixture(adminUser, 'league-1', { ...manual, awayTeamId: 'team-a' }),
      ).rejects.toMatchObject({ response: { code: 'LEAGUE_TEAM_INVALID' } });
      expect(state.calls.filter((call) => call === 'v1TeamMatch.create')).toHaveLength(0);
    });
  });

  /**
   * 끝남·취소 리그는 수동 추가(리그 행 잠금 뒤 판정)·수정을 막고, 보류·진행 중은 허용한다.
   * 잠금 밖 `loadLeague` 읽기는 진행 중으로 두고 이후 읽기(가드)만 대상 상태를 준다 —
   * 사전 조회를 통과한 뒤 끝남이 커밋된 순간이다.
   */
  /**
   * 운영자 조작이 커밋된 뒤에 그 조작이 건드린 경기만 일정 알림 모듈에 넘기는지 본다.
   * 누구에게 어떤 문구로 가는지는 fixture-schedule-notice.spec.ts 가 실제 계산으로 검증한다.
   */
  describe('경기 일정 알림 연결', () => {
    const manual = { homeTeamId: 'team-a', awayTeamId: 'team-b', startsAt: '2026-09-19T01:00:00.000Z' } as const;
    let announce: jest.SpyInstance;

    beforeEach(() => {
      announce = jest.spyOn(scheduleNotice, 'notifyFixtureSchedule').mockImplementation(() => undefined);
    });
    afterEach(() => announce.mockRestore());

    const idsOf = (input: { after: Array<{ id: string }> }) => input.after.map((row) => row.id);

    it('수동으로 만든 경기를 트랜잭션 안에서 쓴 뒤 읽은 상태로 이전 상태 없이 넘긴다 — 새 경기는 비교할 이전 값이 없다', async () => {
      state.readOwnCreates = true;
      await service.createManualFixtures(adminUser, 'league-1', [{ ...manual }]);

      expect(announce).toHaveBeenCalledTimes(1);
      expect(announce.mock.calls[0][1]).toEqual({ competitionId: 'league-1', after: expect.any(Array), before: undefined });
      expect(idsOf(announce.mock.calls[0][1])).toContain('created-0'); // 만든 경기가 읽혔다 = 쓰기 뒤에 읽었다
    });

    it('자동 생성이 만든 경기를 모두 넘긴다', async () => {
      state.readOwnCreates = true;
      await service.generateFixtures(adminUser, 'league-1', { weeksCount: 1 });

      expect(announce).toHaveBeenCalledTimes(1);
      expect(announce.mock.calls[0][1].competitionId).toBe('league-1');
      expect(idsOf(announce.mock.calls[0][1])).toEqual(expect.arrayContaining(state.teamMatchCreates.map((_, index) => `created-${index}`)));
      expect(state.teamMatchCreates.length).toBeGreaterThan(0);
    });

    it('재생성이 만든 경기 id 를 넘긴다', async () => {
      const fake = createFake();
      Object.assign(fake.tx, { v1TournamentSlot: { count: async () => 0 } });
      Object.assign(fake.tx.v1TeamMatch, { updateMany: async () => ({ count: 0 }) });
      fake.tx.v1Tournament.updateMany = async () => ({ count: 1 });
      // 만들기 전에는 기존 경기가 없고, 만든 뒤에는 만든 경기가 읽힌다.
      fake.tx.v1TeamMatch.findMany = async () =>
        fake.state.teamMatchCreates.map((row, index) => ({ id: `created-${index}`, title: row.title, startAt: row.startAt, endAt: row.endAt ?? null }));
      const regenerating = await createModule(fake.prisma, fake.games);

      await regenerating.regenerateFixtures(adminUser, 'league-1', { weeksCount: 1, reason: '일정 준비' });

      expect(announce).toHaveBeenCalledTimes(1);
      expect(fake.state.teamMatchCreates.length).toBeGreaterThan(0);
      expect(idsOf(announce.mock.calls[0][1])).toEqual(fake.state.teamMatchCreates.map((_, index) => `created-${index}`));
    });

    it('경기를 고치면 쓰기 전에 읽은 이전 상태와 쓴 뒤 읽은 결과를 함께 넘긴다', async () => {
      await service.updateFixture(adminUser, 'league-1', 'tm-1', { placeName: '망원 운동장' });

      expect(announce).toHaveBeenCalledTimes(1);
      const input = announce.mock.calls[0][1];
      expect(input).toMatchObject({ competitionId: 'league-1', after: expect.any(Array) });
      expect(input.before).toBeInstanceOf(Map);
      // 이전 상태는 경기를 바꾸는 쓰기보다 먼저(뒤에 읽으면 바뀐 값을 "이전"으로 비교한다), 결과는 쓰기 뒤에 읽는다.
      const reads = state.calls.flatMap((call: string, index: number) => (call === 'v1TeamMatch.findMany' ? [index] : []));
      const writeAt = state.calls.indexOf('v1TeamMatch.update');
      expect(reads[0]).toBeLessThan(writeAt);
      expect(reads[reads.length - 1]).toBeGreaterThan(writeAt);
    });

    it('거부된 조작은 알리지 않는다', async () => {
      await expect(
        service.createManualFixtures(adminUser, 'league-1', [{ ...manual, awayTeamId: 'team-zzz' }]),
      ).rejects.toMatchObject({ response: { code: 'LEAGUE_TEAM_INVALID' } });
      await expect(service.updateFixture(adminUser, 'league-1', 'tm-1', { placeAddress: '서울 마포구 다른 주소 1' })).rejects.toBeDefined();

      expect(announce).not.toHaveBeenCalled();
    });
  });

  describe('끝난·취소된 리그의 수동 대진 추가·수정', () => {
    const manual = { homeTeamId: 'team-a', awayTeamId: 'team-b', startsAt: '2026-09-19T01:00:00.000Z' } as const;

    async function setup(guardStatus: string, preReads: number) {
      const fake = createFake();
      const findFirst = fake.tx.v1Tournament.findFirst;
      let reads = 0;
      fake.tx.v1Tournament.findFirst = async () => ({
        ...(await findFirst()),
        status: ++reads <= preReads ? 'in_progress' : guardStatus,
      });
      return { fake, svc: await createModule(fake.prisma, fake.games) };
    }

    it.each(['completed', 'cancelled'])('createManualFixture: %s 리그는 409 LEAGUE_ENDED 이고 아무것도 만들지 않는다', async (status) => {
      const { fake, svc } = await setup(status, 1);
      await expect(svc.createManualFixture(adminUser, 'league-1', { ...manual }))
        .rejects.toMatchObject({ response: { code: 'LEAGUE_ENDED' } });
      expect(fake.state.calls).not.toContain('v1TeamMatch.create');
      expect(fake.state.scheduleCreates).toHaveLength(0);
      expect(fake.state.calls).not.toContain('v1TournamentRegistration.findMany');
      // 가드는 리그 행 잠금 뒤에 돈다 — 순서가 뒤집히면 끝남 커밋과 경합한다. loadLeague 의 사전 읽기(1회)와 구분해 마지막 읽기를 가드로 본다.
      const calls = fake.state.calls;
      expect(calls.filter((c: string) => c === 'v1Tournament.findFirst')).toHaveLength(2);
      const lockAt = calls.indexOf('$queryRaw');
      expect(lockAt).toBeGreaterThanOrEqual(0);
      expect(calls.lastIndexOf('v1Tournament.findFirst')).toBeGreaterThan(lockAt);
    });

    it.each(['completed', 'cancelled'])('updateFixture: %s 리그는 409 LEAGUE_ENDED 이고 경기를 갱신하지 않는다', async (status) => {
      const { fake, svc } = await setup(status, 0);
      await expect(svc.updateFixture(adminUser, 'league-1', 'tm-1', { placeName: '망원 운동장' }))
        .rejects.toMatchObject({ response: { code: 'LEAGUE_ENDED' } });
      expect(fake.state.calls).not.toContain('v1TeamMatch.update');
      // 이미 끝난 리그는 쓰기 전 읽기에서 거절된다 — 리그 행을 잠그지 않는다.
      expect(fake.state.rawSql).toEqual([]);
    });

    // 쓰기 직후 리그 행을 기다리지 않고(FOR SHARE NOWAIT) 잡아 다시 본다 — 그 사이 완료가 커밋됐으면 트랜잭션째 거절.
    it.each(['completed', 'cancelled'])('updateFixture: 쓰기 뒤 공유 잠금 아래에서 %s 를 보면 409 LEAGUE_ENDED', async (status) => {
      const { fake, svc } = await setup(status, 1);
      await expect(svc.updateFixture(adminUser, 'league-1', 'tm-1', { placeName: '망원 운동장' }))
        .rejects.toMatchObject({ response: { code: 'LEAGUE_ENDED' } });
      const calls = fake.state.calls;
      expect(calls.indexOf('v1TeamMatch.update')).toBeLessThan(calls.lastIndexOf('$queryRaw'));
      expect(calls.lastIndexOf('v1Tournament.findFirst')).toBeGreaterThan(calls.lastIndexOf('$queryRaw'));
      expect(fake.state.rawSql).toHaveLength(3);
      expect(fake.state.rawSql[0]).toMatch(/v1_games.*FOR UPDATE/s);
      expect(fake.state.rawSql[1]).toMatch(/v1_team_matches.*FOR UPDATE/s);
      expect(fake.state.rawSql[2]).toMatch(/v1_tournaments.*FOR SHARE NOWAIT/s);
    });

    it('updateFixture: 다른 작업이 리그 행을 쥐고 있으면 기다리지 않고 409 COMMAND_CONCURRENCY_CONFLICT', async () => {
      const { fake, svc } = await setup('in_progress', 0);
      const raw = fake.tx.$queryRaw;
      fake.tx.$queryRaw = (async (strings: TemplateStringsArray) => {
        if (!strings.join('?').includes('v1_tournaments')) return raw(strings);
        throw new Prisma.PrismaClientKnownRequestError('could not obtain lock on row', {
          code: 'P2010', clientVersion: Prisma.prismaVersion.client, meta: { code: '55P03' },
        });
      }) as typeof fake.tx.$queryRaw;
      await expect(svc.updateFixture(adminUser, 'league-1', 'tm-1', { placeName: '망원 운동장' }))
        .rejects.toMatchObject({ response: { code: 'COMMAND_CONCURRENCY_CONFLICT' } });
    });

    // 대조군: 보류 중 수동 추가·수정은 허용이다 — 일괄 생성 가드(LEAGUE_ON_HOLD)를 쓰면 여기서 깨진다.
    it.each(['on_hold', 'in_progress'])('createManualFixture: %s 리그는 통과해 경기를 만든다', async (status) => {
      const { fake, svc } = await setup(status, 1);
      await svc.createManualFixture(adminUser, 'league-1', { ...manual });
      expect(fake.state.calls.filter((call) => call === 'v1TeamMatch.create')).toHaveLength(1);
    });

    it.each(['on_hold', 'in_progress'])('updateFixture: %s 리그는 통과해 경기를 갱신한다', async (status) => {
      const { fake, svc } = await setup(status, 0);
      await svc.updateFixture(adminUser, 'league-1', 'tm-1', { placeName: '망원 운동장' });
      expect(fake.state.calls.filter((call) => call === 'v1TeamMatch.update')).toHaveLength(1);
      // Game → TeamMatch → 쓰기 → 리그 NOWAIT 순서. 필드 등록은 같은 경기 잠금 아래 실행한다.
      expect(fake.state.rawSql).toHaveLength(3);
      expect(fake.state.rawSql[0]).toMatch(/v1_games.*FOR UPDATE/s);
      expect(fake.state.rawSql[1]).toMatch(/v1_team_matches.*FOR UPDATE/s);
      expect(fake.state.rawSql[2]).toContain('FOR SHARE NOWAIT');
    });
  });

  it('대진마다 홈/원정 팀 모두에 팀 일정이 생긴다 — "매치가 곧 팀일정" 불변식', async () => {
    // 그룹 B 감사 결함 5: raw create 경로(createFixturesInTx)는 일반 팀매치 생성/신청승인이
    // 부르는 createTeamMatchScheduleInTx를 우회해서, 리그 대진이 참가 팀 캘린더에 한 건도
    // 뜨지 않았다. weeksCount:1 · 2팀이면 라운드로빈 대진은 1건이므로 홈·원정 각 1건씩,
    // 정확히 2건의 팀일정이 생겨야 한다.
    await service.generateFixtures(adminUser, 'league-1', { weeksCount: 1 });

    expect(state.scheduleCreates).toHaveLength(2);
    expect(state.scheduleCreates.map((row) => row.teamId).sort()).toEqual(['team-a', 'team-b']);
    // 두 스케줄이 같은 대진(teamMatchId)을 가리켜야 한다 — 따로 생성되면 팀 캘린더가
    // 서로 다른 경기 id를 가리켜 "매치가 곧 팀일정" 1:1 관계가 깨진다.
    const teamMatchIds = new Set(state.scheduleCreates.map((row) => row.teamMatchId));
    expect(teamMatchIds.size).toBe(1);
  });
});

// ── addTeam: 형제 티어 중복 게이트 ──────────────────────────────────────────
// 그룹 B 감사 결함 1(두 번째 발견): checkLeagueTeamAddAllowed()는 "이 리그 안에서만"
// 중복을 본다. 시리즈 소속 리그(같은 seriesId·seasonNo)에서는 같은 팀이 형제 티어에
// 이미 있어도 그 게이트를 통과했다 — addTeam 안에 인라인으로 추가된 형제 티어 조회가
// 그 구멍을 막는다(league-match-admin.service.ts:423-441). 이 조회는 어디에서도
// 테스트된 적이 없었다(addTeam/removeTeam 전체가 이 스펙 추가 전엔 spec 커버리지 0건).
describe('LeagueMatchAdminService.addTeam — 형제 티어 중복 게이트', () => {
  const LEAGUE_ID = 'league-1';
  const SERIES_ID = 'series-1';
  const NEW_TEAM_ID = 'team-new';

  function makePrisma(
    siblingLeague: { tier: number | null } | null,
    division: { genderCategory: string | null; members: FakeTeamMember[] } = { genderCategory: null, members: [] },
  ) {
    const prisma: any = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      v1TeamMembership: { count: teamMembershipCountFake(division.members) },
      v1TeamProfile: { findUnique: teamProfileGenderRuleFake({ [NEW_TEAM_ID]: '성별 무관' }) },
      // BE-5: 리그 조회와 형제 티어 조회가 둘 다 통합 축(`v1Tournament.findFirst`)으로
      // 옮겨졌다. **호출 순서로 구분하지 않는다** — 경로마다 호출 횟수가 달라서 순서 기반
      // mock 은 다른 케이스에서 조용히 어긋난다. `where` 모양으로 가른다:
      // 형제 조회만 `registrations: { some }` 를 담는다.
      // (`findTournamentOnSurface` 가 kind 조건과 AND 로 감싸므로 안쪽을 본다.)
      v1Tournament: {
        findFirst: jest.fn(async (args: { where: { AND?: Array<Record<string, unknown>> } }) => {
          const inner = (args.where.AND?.[1] ?? {}) as Record<string, unknown>;
          if ('registrations' in inner) return siblingLeague;
          return {
            id: LEAGUE_ID,
            title: '테스트 리그',
            sportId: 'sport-futsal',
            regionId: 'region-1',
            scheduledAt: new Date('2026-09-05T00:00:00.000Z'),
            scheduledEndAt: new Date('2026-11-05T00:00:00.000Z'),
            status: 'draft',
            kind: 'regular_league', teamCount: 8, maxTeams: null,
            genderCategory: division.genderCategory,
            registrationDeadlineAt: null,
            seriesId: SERIES_ID,
            seasonNo: 1,
            competitionConfigVersionId: 'config-1', sport: { code: 'futsal' },
            registrations: [{ teamId: 'team-a' }],
          };
        }),
      },
      v1Team: {
        findFirst: jest.fn().mockResolvedValue({ id: NEW_TEAM_ID, sportId: 'sport-futsal' }),
        findUnique: jest.fn().mockResolvedValue({ ownerUserId: 'owner-1' }),
      },
      v1TeamMatch: { count: jest.fn().mockResolvedValue(0) },
      // 로스터와 짝이 되는 confirmed 등록(BE-3 ⑤) — `V1Team.ownerUserId` 를 읽는다.
      v1TournamentRegistration: {
        upsert: jest.fn().mockResolvedValue({}),
        findUnique: jest.fn(async (args: { where: { tournamentId_teamId: { teamId: string } } }) =>
          args.where.tournamentId_teamId.teamId === 'team-a' ? { id: 'reg-team-a' } : null,
        ),
        count: jest.fn().mockResolvedValue(1),
        // `findLeagueAdmissionBlocker` 가 "이미 이 리그에 있나" 를 여기로 본다(BE-5 이후
        // confirmed 등록 기준). 로스터를 **실제로 반영해야** 한다 — 무조건 null 을 주면
        // 중복 게이트가 항상 통과해서 ALREADY_IN_LEAGUE 를 지워도 green 이 된다.
        findFirst: jest.fn(async (args: { where: { teamId: string } }) =>
          args.where.teamId === 'team-a' ? { tournamentId: LEAGUE_ID } : null,
        ),
      },
    };
    prisma.$transaction = async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma);
    return prisma;
  }

  function makeAdminContext() {
    return {
      getMutationAdmin: jest.fn().mockResolvedValue({ id: 'admin-row-1', userId: adminUser.id, adminRole: 'ops' }),
      getActiveAdmin: jest.fn(),
      logAdminAction: jest.fn().mockResolvedValue(undefined),
    };
  }

  it('같은 시즌 형제 티어에 이미 있는 팀을 추가하면 422 LEAGUE_TEAM_INVALID로 거부한다', async () => {
    const prisma = makePrisma({ tier: 2 });
    const adminContext = makeAdminContext();
    const notifications = { emitToManyDeferred: jest.fn() };
    const service = new LeagueMatchAdminService(prisma, adminContext as any, {} as any, notifications as any);

    await expect(
      service.addTeam(adminUser, LEAGUE_ID, { teamId: NEW_TEAM_ID } as never),
    ).rejects.toMatchObject({
      response: { code: 'LEAGUE_TEAM_INVALID', message: expect.stringContaining('2부') },
    });

    // 거부됐으면 로스터에 아무것도 안 쓴다 — 검증 게이트를 통과한 뒤에야 등록을 만든다.
    // BE-5 drop: 로스터 = confirmed 등록이므로 그 upsert 를 겨냥한다.
    expect(prisma.v1TournamentRegistration.upsert).not.toHaveBeenCalled();
    // BE-5: 형제 조회가 통합 축으로 옮겨졌다. `findTournamentOnSurface` 가 kind 조건을
    // AND 로 감싸므로 안쪽 조건을 본다 — 감싸는 부분까지 단언하면 헬퍼 구현에 묶인다.
    const siblingCall = prisma.v1Tournament.findFirst.mock.calls.find(
      ([args]: [{ where: { AND?: Array<Record<string, unknown>> } }]) =>
        'registrations' in (args.where.AND?.[1] ?? {}),
    );
    expect(siblingCall).toBeDefined();
    expect(siblingCall[0].where.AND[1]).toEqual({
      // 소프트 삭제된 형제 리그는 중복이 아니다 — 이미 없는 리그 때문에 추가를 막으면 안 된다.
      deletedAt: null,
      seriesId: SERIES_ID,
      seasonNo: 1,
      id: { not: LEAGUE_ID },
      registrations: { some: { teamId: NEW_TEAM_ID, status: 'confirmed' } },
    });
    expect(siblingCall[0].select).toEqual({ tier: true });
  });

  it('형제 티어에 없으면 통과해서 로스터에 팀이 추가된다', async () => {
    const prisma = makePrisma(null);
    const adminContext = makeAdminContext();
    const notifications = { emitToManyDeferred: jest.fn() };
    const service = new LeagueMatchAdminService(prisma, adminContext as any, {} as any, notifications as any);

    const result = await service.addTeam(adminUser, LEAGUE_ID, { teamId: NEW_TEAM_ID } as never);

    expect(result).toMatchObject({ leagueId: LEAGUE_ID, teamId: NEW_TEAM_ID });
    // BE-5 drop: 로스터 = confirmed 등록 하나다(레거시 로스터 테이블은 사라졌다).
    expect(prisma.v1TournamentRegistration.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          tournamentId: LEAGUE_ID,
          teamId: NEW_TEAM_ID,
          status: 'confirmed',
        }),
      }),
    );
  });
});

// ── addTeam: 성별 부문의 팀 자격 (QC1106 T4) ─────────────────────────────────
// 어드민 직접 추가도 신청·확정과 같은 판정이다 — 여기만 열려 있으면 남자 팀이 여성부 리그에 들어간다.
describe('LeagueMatchAdminService.addTeam — 성별 부문의 팀 자격', () => {
  const LEAGUE_ID = 'league-1';
  const NEW_TEAM_ID = 'team-new';
  const maleOnly: FakeTeamMember[] = Array.from({ length: 5 }, () => ({ teamId: NEW_TEAM_ID, status: 'active', gender: 'male' }));

  function makePrisma(genderCategory: string | null, members: FakeTeamMember[], teamGenderRule: string | null = '남') {
    const prisma: any = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      v1TeamMembership: { count: teamMembershipCountFake(members) },
      v1TeamProfile: { findUnique: teamProfileGenderRuleFake({ [NEW_TEAM_ID]: teamGenderRule }) },
      v1Tournament: {
        findFirst: jest.fn(async () => ({
          id: LEAGUE_ID, title: '테스트 리그', sportId: 'sport-futsal', regionId: 'region-1',
          scheduledAt: new Date('2026-09-05T00:00:00.000Z'), scheduledEndAt: new Date('2026-11-05T00:00:00.000Z'),
          status: 'draft', kind: 'regular_league', teamCount: 8, maxTeams: null, genderCategory,
          registrationDeadlineAt: null, seriesId: null, seasonNo: null, previousLeagueId: 'league-prev',
          competitionConfigVersionId: 'config-1', sport: { code: 'futsal' }, registrations: [],
        })),
      },
      v1Team: {
        findFirst: jest.fn().mockResolvedValue({ id: NEW_TEAM_ID, sportId: 'sport-futsal' }),
        findUnique: jest.fn().mockResolvedValue({ ownerUserId: 'owner-1', name: '새 팀' }),
      },
      v1TeamMatch: { count: jest.fn().mockResolvedValue(0) },
      v1TournamentRegistration: {
        upsert: jest.fn().mockResolvedValue({}),
        findUnique: jest.fn().mockResolvedValue(null),
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([{ teamId: NEW_TEAM_ID, team: { name: '새 팀' } }]),
        count: jest.fn().mockResolvedValue(0),
      },
    };
    prisma.$transaction = async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma);
    return prisma;
  }

  function makeService(prisma: unknown) {
    const adminContext = {
      getMutationAdmin: jest.fn().mockResolvedValue({ id: 'admin-row-1', userId: adminUser.id, adminRole: 'ops' }),
      logAdminAction: jest.fn().mockResolvedValue(undefined),
    };
    return new LeagueMatchAdminService(prisma as never, adminContext as never, {} as never, { emitToManyDeferred: jest.fn() } as never);
  }

  it('여성부 리그에 남성팀은 추가되지 않는다', async () => {
    const prisma = makePrisma('female', maleOnly);
    await expect(makeService(prisma).addTeam(adminUser, LEAGUE_ID, { teamId: NEW_TEAM_ID } as never)).rejects.toMatchObject({
      status: 422,
      response: { code: 'TEAM_GENDER_INELIGIBLE', message: '여성부 리그에는 남성팀이 참가할 수 없어요.' },
    });
    expect(prisma.v1TournamentRegistration.upsert).not.toHaveBeenCalled();
  });

  it('성별 무관 팀은 여성부 리그에도 추가된다', async () => {
    const prisma = makePrisma('female', [...maleOnly, { teamId: NEW_TEAM_ID, status: 'active', gender: 'female' }], '성별 무관');
    await expect(makeService(prisma).addTeam(adminUser, LEAGUE_ID, { teamId: NEW_TEAM_ID } as never)).resolves.toMatchObject({ teamId: NEW_TEAM_ID });
    expect(prisma.v1TournamentRegistration.upsert).toHaveBeenCalledTimes(1);
  });

  it('팀 성별이 여성으로 설정된 팀은 팀원 프로필에 성별이 없어도 여성부 리그에 추가된다', async () => {
    const prisma = makePrisma('female', [{ teamId: NEW_TEAM_ID, status: 'active', gender: null }], '여');
    await expect(makeService(prisma).addTeam(adminUser, LEAGUE_ID, { teamId: NEW_TEAM_ID } as never)).resolves.toMatchObject({ teamId: NEW_TEAM_ID });
    expect(prisma.v1TournamentRegistration.upsert).toHaveBeenCalledTimes(1);
  });

  it('팀 성별이 남성으로 설정된 팀은 여성부 리그에 추가되지 않는다', async () => {
    const prisma = makePrisma('female', [], '남');
    await expect(makeService(prisma).addTeam(adminUser, LEAGUE_ID, { teamId: NEW_TEAM_ID } as never)).rejects.toMatchObject({
      status: 422,
      response: { code: 'TEAM_GENDER_INELIGIBLE' },
    });
  });

  it.each([['mixed'], [null]])('부문이 %s 이면 남자 팀도 추가된다', async (genderCategory) => {
    const prisma = makePrisma(genderCategory, maleOnly);
    await expect(makeService(prisma).addTeam(adminUser, LEAGUE_ID, { teamId: NEW_TEAM_ID } as never)).resolves.toMatchObject({ teamId: NEW_TEAM_ID });
  });

  it('지난 시즌 팀 한 번에 넣기도 같은 판정이다 — 한 팀이라도 걸리면 아무 팀도 들어가지 않는다', async () => {
    const prisma = makePrisma('female', maleOnly);
    await expect(
      makeService(prisma).addPreviousSeasonTeams(adminUser, LEAGUE_ID, { teamIds: [NEW_TEAM_ID] } as never),
    ).rejects.toMatchObject({
      status: 422,
      response: { code: 'TEAM_GENDER_INELIGIBLE', message: '새 팀: 여성부 리그에는 남성팀이 참가할 수 없어요.' },
    });
    expect(prisma.v1TournamentRegistration.upsert).not.toHaveBeenCalled();
  });
});

// ── removeTeam: 대진 취소 알림 + 제외 확인 ──────────────────────────────────
// 그룹 B 감사 결함 4: 팀 제외로 대진이 취소돼도 상대 팀·제외된 팀 본인 그 누구에게도
// 알림이 없었다(notifyFixturesCancelled 자체가 이번에 처음 생겼다). 이 스펙 추가
// 전에는 removeTeam을 부르는 테스트가 이 파일을 포함해 어디에도 없었다.
describe('LeagueMatchAdminService.removeTeam — 대진 취소 알림과 제외 확인', () => {
  const LEAGUE_ID = 'league-1';
  const REMOVED_TEAM = 'team-a';
  const OPPONENT_TEAM = 'team-b';
  const OTHER_HOST_TEAM = 'team-c';
  const CANCEL_REASON = '리그 참가팀에서 제외돼 자동으로 취소했어요.';

  function makePrisma(gameState = 'SCHEDULED') {
    const fixtures = [
      {
        id: 'fixture-1',
        status: 'matched',
        title: '1주차 A vs B',
        hostTeamId: REMOVED_TEAM,
        approvedApplicantTeamId: OPPONENT_TEAM,
        homeSlotId: null,
        awaySlotId: null,
        game: { currentOfficialRevisionId: null },
      },
      {
        id: 'fixture-2',
        status: 'matched',
        title: '2주차 C vs A',
        hostTeamId: OTHER_HOST_TEAM,
        approvedApplicantTeamId: REMOVED_TEAM,
        homeSlotId: null,
        awaySlotId: null,
        game: { currentOfficialRevisionId: null },
      },
    ];
    const prisma: any = {
      // removeTeam은 트랜잭션 밖에서 한 번(초기 게이트 판정), 락을 잡은 트랜잭션 안에서
      // 다시 한 번(TOCTOU 재검증, :517) 같은 조건으로 대진을 읽는다 — 둘 다 이 목록을 본다.
      v1TeamMatch: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        findMany: jest.fn().mockResolvedValue(fixtures),
        update: jest.fn().mockResolvedValue({}),
      },
      // BE-5: 로스터 판정이 통합 축의 confirmed 등록으로 옮겨졌다.
      v1TournamentRegistration: {
        count: jest.fn().mockImplementation(async ({ where }: any) => {
          // remainingAfterRemoval: where.teamId = { not: teamId } → 제거 후 남는 팀 수(2).
          if (where.teamId && typeof where.teamId === 'object') return 2;
          // stillPresent: where.teamId = teamId(원시값) → 아직 로스터에 있음(1).
          return 1;
        }),
        findFirst: jest.fn().mockResolvedValue({ id: 'registration-a' }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      // 리그 조회도 통합 축이다. `settle()` 이 조기 반환하도록 진행중이 아닌 status 를 둔다.
      v1Tournament: {
        findFirst: jest.fn().mockResolvedValue({
          id: LEAGUE_ID,
          title: '테스트 리그',
          sportId: 'sport-futsal',
          regionId: 'region-1',
          scheduledAt: new Date('2026-09-05T00:00:00.000Z'),
          scheduledEndAt: new Date('2026-11-05T00:00:00.000Z'),
          status: 'draft',
          registrationDeadlineAt: null,
          competitionConfigVersionId: 'config-1', sport: { code: 'futsal' },
          registrations: [{ teamId: REMOVED_TEAM }, { teamId: OPPONENT_TEAM }, { teamId: OTHER_HOST_TEAM }],
        }),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      v1TeamMatchApplication: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      v1TeamSchedule: { findMany: jest.fn().mockResolvedValue([]) },
      v1TeamMembership: {
        findMany: jest.fn().mockImplementation(async ({ where }: any) => [{ userId: `owner-of-${where.teamId}` }]),
      },
      // 대진의 게임 행 락은 게임 상태로, 리그 행 락은 리그 id 로 답한다.
      $queryRaw: jest.fn().mockImplementation(async (strings: TemplateStringsArray) =>
        strings.join('?').includes('v1_games') ? [{ state: gameState }] : [{ id: LEAGUE_ID }],
      ),
      $executeRaw: jest.fn().mockResolvedValue(1),
    };
    prisma.$transaction = async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma);
    return prisma;
  }

  function makeAdminContext() {
    return {
      getMutationAdmin: jest.fn().mockResolvedValue({ id: 'admin-row-1', userId: adminUser.id, adminRole: 'ops' }),
      getActiveAdmin: jest.fn(),
      logAdminAction: jest.fn().mockResolvedValue(undefined),
    };
  }

  it('제외된 팀의 예정 대진을 취소하고, 취소된 대진에 걸린 모든 팀(제외된 팀 본인 포함)에게 알린다', async () => {
    const prisma = makePrisma();
    const adminContext = makeAdminContext();
    const notifications = { emitToManyDeferred: jest.fn() };
    const service = new LeagueMatchAdminService(prisma, adminContext as any, {} as any, notifications as any);

    const result = await service.removeTeam(adminUser, LEAGUE_ID, REMOVED_TEAM);

    // 제외 확인 — 어드민 화면이 그대로 보여줄 결과값.
    expect(result).toMatchObject({
      leagueId: LEAGUE_ID,
      teamId: REMOVED_TEAM,
      cancelledFixtureCount: 2,
      leagueCompleted: false,
    });
    expect(prisma.v1TeamMatch.update).toHaveBeenCalledTimes(2);

    // 대진 취소 알림 — fixture-1(A·B) + fixture-2(C·A)에 걸린 고유 팀은 A·B·C 3개.
    // "제외된 팀 본인"도 포함된다는 게 이 알림 함수의 핵심 계약(코드 주석 :583-586).
    expect(notifications.emitToManyDeferred).toHaveBeenCalledTimes(3);
    for (const call of notifications.emitToManyDeferred.mock.calls) {
      expect(call[1]).toBe('league_fixture_cancelled');
      expect(call[2]).toBe(LEAGUE_ID);
      expect(call[3]).toBe(`리그 대진 2경기가 취소됐어요. 사유: ${CANCEL_REASON}`);
    }
    // 알림 대상 결정 클로저를 실제로 실행해 어느 팀이 조회됐는지까지 못박는다 —
    // 호출 횟수만 3이고 실제로는 같은 팀을 3번 쐈다면 위 개수 단언만으론 못 잡는다.
    const resolvedUserIds = (
      await Promise.all(notifications.emitToManyDeferred.mock.calls.map((call: any) => call[0]()))
    ).flat();
    expect(resolvedUserIds.sort()).toEqual(
      ['owner-of-team-a', 'owner-of-team-b', 'owner-of-team-c'].sort(),
    );
  });

  // W4-V14 — 팀 제외도 그 팀의 대진을 취소한다. 진행 중 경기가 있으면 조용히 취소하지 않고 막는다.
  it.each(['LIVE', 'PAUSED'])('제외할 팀의 경기가 %s 이면 409 로 막고 대진·로스터를 건드리지 않는다', async (gameState) => {
    const prisma = makePrisma(gameState);
    const service = new LeagueMatchAdminService(prisma, makeAdminContext() as any, {} as any, { emitToManyDeferred: jest.fn() } as any);

    await expect(service.removeTeam(adminUser, LEAGUE_ID, REMOVED_TEAM)).rejects.toMatchObject({
      response: { code: 'LEAGUE_FIXTURE_GAME_IN_PROGRESS' },
    });
    expect(prisma.v1TeamMatch.update).not.toHaveBeenCalled();
    expect(prisma.v1TournamentRegistration.updateMany).not.toHaveBeenCalled();
  });

  it('끝난 경기만 있으면 예전처럼 제외하고 대진을 취소한다', async () => {
    const prisma = makePrisma('ENDED');
    const service = new LeagueMatchAdminService(prisma, makeAdminContext() as any, {} as any, { emitToManyDeferred: jest.fn() } as any);

    await expect(service.removeTeam(adminUser, LEAGUE_ID, REMOVED_TEAM)).resolves.toMatchObject({ cancelledFixtureCount: 2 });
  });
});

describe('LeagueMatchAdminService.regenerateFixtures — 진행 중 경기 (W4-V14)', () => {
  const LEAGUE_ID = 'league-1';
  /** 진행 중 검사를 지나 실제 취소 단계에 닿았다는 표식 — 재생성의 나머지(새 대진 생성)는 이 스펙의 관심이 아니다. */
  const REACHED_CANCEL = new Error('REACHED_CANCEL');

  function makePrisma(gameState: string) {
    const prisma: any = {
      v1Tournament: {
        findFirst: jest.fn().mockResolvedValue({
          id: LEAGUE_ID,
          title: '테스트 리그',
          status: 'active',
          registrationDeadlineAt: null,
          sportId: 'sport-futsal',
          regionId: 'region-1',
          yellowAccumulationLimit: null,
          redCardSuspensionMatches: null,
          scheduledAt: new Date('2026-09-05T00:00:00.000Z'),
          competitionConfigVersionId: 'config-1', sport: { code: 'futsal' },
          registrations: [{ teamId: 'team-a' }, { teamId: 'team-b' }],
        }),
      },
      v1Sport: { findFirst: jest.fn().mockResolvedValue({ code: 'futsal' }) },
      v1TournamentSlot: { count: jest.fn().mockResolvedValue(0) },
      v1CompetitionConfigVersion: {
        findFirst: jest.fn().mockResolvedValue({ id: 'config-1' }),
        findUnique: jest.fn().mockResolvedValue({ periods: [] }),
      },
      v1TeamMatch: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'fixture-1',
            status: 'matched',
            title: '1주차 A vs B',
            hostTeamId: 'team-a',
            approvedApplicantTeamId: 'team-b',
            game: { currentOfficialRevisionId: null },
          },
        ]),
        update: jest.fn().mockRejectedValue(REACHED_CANCEL),
      },
      $queryRaw: jest.fn().mockImplementation(async (strings: TemplateStringsArray) =>
        strings.join('?').includes('v1_games') ? [{ state: gameState }] : [{ id: LEAGUE_ID }],
      ),
    };
    prisma.$transaction = async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma);
    return prisma;
  }

  function regenerate(prisma: unknown) {
    const adminContext = {
      getMutationAdmin: jest.fn().mockResolvedValue({ id: 'admin-row-1', userId: adminUser.id, adminRole: 'ops' }),
      logAdminAction: jest.fn(),
    };
    const service = new LeagueMatchAdminService(prisma as any, adminContext as any, {} as any, { emitToManyDeferred: jest.fn() } as any);
    return service.regenerateFixtures(adminUser, LEAGUE_ID, { weeksCount: 1, reason: '팀 구성 변경' } as any);
  }

  it.each(['LIVE', 'PAUSED'])('경기가 %s 인 대진이 있으면 409 로 막고 아무것도 취소하지 않는다', async (gameState) => {
    const prisma = makePrisma(gameState);

    await expect(regenerate(prisma)).rejects.toMatchObject({ response: { code: 'LEAGUE_FIXTURE_GAME_IN_PROGRESS' } });
    expect(prisma.v1TeamMatch.update).not.toHaveBeenCalled();
  });

  it.each(['SCHEDULED', 'ENDED'])('경기가 %s 이면 예전처럼 기존 대진 취소로 넘어간다', async (gameState) => {
    await expect(regenerate(makePrisma(gameState))).rejects.toBe(REACHED_CANCEL);
  });
});

describe('LeagueMatchAdminService.cancelFixture — 진행 중 경기의 대진 취소 (W4-V14)', () => {
  const LEAGUE_ID = 'league-1';
  const FIXTURE_ID = 'fixture-1';

  function makePrisma(gameState: string) {
    const prisma: any = {
      v1TeamMatch: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        findFirst: jest.fn().mockResolvedValue({
          id: FIXTURE_ID,
          leagueId: LEAGUE_ID,
          status: 'matched',
          title: '1주차 A vs B',
          hostTeamId: 'team-a',
          approvedApplicantTeamId: 'team-b',
          homeSlotId: null,
          awaySlotId: null,
        }),
        update: jest.fn().mockResolvedValue({}),
        // 자리를 쓰는 경기가 없는 리그라 상태 전이 판정은 아무것도 하지 않는다.
        count: jest.fn().mockResolvedValue(0),
      },
      // settle() 이 조기 반환하도록 진행중이 아닌 리그를 둔다(removeTeam 스펙과 같은 이유).
      v1Tournament: { findFirst: jest.fn().mockResolvedValue({ id: LEAGUE_ID, status: 'draft' }) },
      v1TeamMatchApplication: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      v1TeamSchedule: { findMany: jest.fn().mockResolvedValue([]) },
      v1Team: { findMany: jest.fn().mockResolvedValue([{ id: 'team-a', name: 'A팀' }, { id: 'team-b', name: 'B팀' }]) },
      v1TeamMembership: { findMany: jest.fn().mockResolvedValue([]) },
      // 대진의 게임 행만 상태로 답하고, 나머지 락 조회는 리그 행으로 답한다.
      $queryRaw: jest.fn().mockImplementation(async (strings: TemplateStringsArray) =>
        strings.join('?').includes('v1_games') ? [{ state: gameState }] : [{ id: LEAGUE_ID }],
      ),
      $executeRaw: jest.fn().mockResolvedValue(1),
    };
    prisma.$transaction = async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma);
    return prisma;
  }

  function makeService(prisma: unknown) {
    const adminContext = {
      getMutationAdmin: jest.fn().mockResolvedValue({ id: 'admin-row-1', userId: adminUser.id, adminRole: 'ops' }),
      logAdminAction: jest.fn().mockResolvedValue(undefined),
    };
    return new LeagueMatchAdminService(prisma as any, adminContext as any, {} as any, { emitToManyDeferred: jest.fn() } as any);
  }

  it.each(['LIVE', 'PAUSED'])('경기가 %s 이면 409 로 막고 대진을 건드리지 않는다', async (gameState) => {
    const prisma = makePrisma(gameState);

    await expect(makeService(prisma).cancelFixture(adminUser, LEAGUE_ID, FIXTURE_ID, { reason: '우천' })).rejects.toMatchObject({
      response: { code: 'LEAGUE_FIXTURE_GAME_IN_PROGRESS' },
    });
    expect(prisma.v1TeamMatch.update).not.toHaveBeenCalled();
  });

  // 대조군 — 시작 전 경기는 그대로 취소되고, 끝난 경기도 정정용 취소(C-4/R8)가 막히지 않는다.
  it.each(['SCHEDULED', 'ENDED'])('경기가 %s 이면 대진을 취소한다', async (gameState) => {
    const prisma = makePrisma(gameState);

    const result = await makeService(prisma).cancelFixture(adminUser, LEAGUE_ID, FIXTURE_ID, { reason: '우천' });

    expect(result).toMatchObject({ teamMatchId: FIXTURE_ID, status: 'cancelled', alreadyProcessed: false });
    expect(prisma.v1TeamMatch.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: FIXTURE_ID }, data: expect.objectContaining({ status: 'cancelled' }) }),
    );
  });
});

describe('LeagueMatchAdminService.cancelFixture - 반쪽 경기의 홈 팀 비우기', () => {
  const LEAGUE_ID = 'league-1';
  const FIXTURE_ID = 'fixture-1';

  /** updateMany 의 where(awaySlotId not null · approvedApplicantTeamId null)를 저장된 행에 실제로 적용하는 인메모리 행. */
  async function cancelWith(row: { hostTeamId: string; approvedApplicantTeamId: string | null; awaySlotId: string | null }) {
    const stored: Record<string, unknown> = { id: FIXTURE_ID, leagueId: LEAGUE_ID, status: 'matched', title: 't', homeSlotId: 'slot-h', ...row };
    const prisma: any = {
      v1TeamMatch: {
        findFirst: jest.fn().mockImplementation(async () => ({ ...stored })),
        update: jest.fn().mockImplementation(async ({ data }: { data: Record<string, unknown> }) => Object.assign(stored, data)),
        updateMany: jest.fn().mockImplementation(async ({ where, data }: { where: Record<string, any>; data: Record<string, unknown> }) => {
          const matches =
            where.id === stored.id &&
            (where.awaySlotId?.not === null ? stored.awaySlotId !== null : true) &&
            (where.approvedApplicantTeamId === null ? stored.approvedApplicantTeamId === null : true);
          if (matches) Object.assign(stored, data);
          return { count: matches ? 1 : 0 };
        }),
        count: jest.fn().mockResolvedValue(0),
      },
      v1Tournament: { findFirst: jest.fn().mockResolvedValue({ id: LEAGUE_ID, status: 'draft' }) },
      v1TeamMatchApplication: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      v1TeamSchedule: { findMany: jest.fn().mockResolvedValue([]) },
      v1Team: { findMany: jest.fn().mockResolvedValue([{ id: 'team-a', name: 'A팀' }, { id: 'team-b', name: 'B팀' }]) },
      v1TeamMembership: { findMany: jest.fn().mockResolvedValue([]) },
      $queryRaw: jest.fn().mockImplementation(async (strings: TemplateStringsArray) =>
        strings.join('?').includes('v1_games') ? [{ state: 'SCHEDULED' }] : [{ id: LEAGUE_ID }],
      ),
      $executeRaw: jest.fn().mockResolvedValue(1),
    };
    prisma.$transaction = async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma);
    const adminContext = {
      getMutationAdmin: jest.fn().mockResolvedValue({ id: 'admin-row-1', userId: adminUser.id, adminRole: 'ops' }),
      logAdminAction: jest.fn().mockResolvedValue(undefined),
    };
    const service = new LeagueMatchAdminService(prisma, adminContext as any, {} as any, { emitToManyDeferred: jest.fn() } as any);
    await service.cancelFixture(adminUser, LEAGUE_ID, FIXTURE_ID, { reason: '우천' });
    return stored;
  }

  it('원정 자리가 비어 있던 반쪽 경기는 취소하면 홈 팀도 비워 공개 게이트의 취소 절이 가리게 한다', async () => {
    const stored = await cancelWith({ hostTeamId: 'team-a', approvedApplicantTeamId: null, awaySlotId: 'slot-a' });
    expect(stored).toMatchObject({ status: 'cancelled', hostTeamId: null });
  });

  it('대조군: 다 찬 자리 경기는 홈·원정 팀을 그대로 둔다', async () => {
    const stored = await cancelWith({ hostTeamId: 'team-a', approvedApplicantTeamId: 'team-b', awaySlotId: 'slot-a' });
    expect(stored).toMatchObject({ status: 'cancelled', hostTeamId: 'team-a', approvedApplicantTeamId: 'team-b' });
  });

  it('대조군: 자리 없는 기존 경기(원정 null)는 홈 팀을 그대로 둔다', async () => {
    const stored = await cancelWith({ hostTeamId: 'team-a', approvedApplicantTeamId: null, awaySlotId: null });
    expect(stored).toMatchObject({ status: 'cancelled', hostTeamId: 'team-a' });
  });
});

describe('GamesService.createFromSourceInTransaction — 대회 경로 회귀 방지', () => {
  it('userId 가 실린 참가자에는 예전처럼 ROSTER_ASSERTED 연결이 생긴다', async () => {
    const { state, games, tx } = createFake();

    await games.createFromSourceInTransaction(
      tx as never,
      {
        sourceType: V1GameSourceType.TEAM_MATCH,
        sourceId: 'fixture-1',
        competitionConfigVersionId: 'config-1',
        sides: [
          { sideKey: V1GameSideKey.HOME, teamId: 'team-a', displayNameSnapshot: 'A팀' },
          { sideKey: V1GameSideKey.AWAY, teamId: 'team-b', displayNameSnapshot: 'B팀' },
        ],
        participants: [
          { sourceParticipantId: 'reg-a1', userId: 'user-a1', sideKey: V1GameSideKey.HOME, displayNameSnapshot: '가나다' },
          { sourceParticipantId: 'reg-b1', userId: 'user-b1', sideKey: V1GameSideKey.AWAY, displayNameSnapshot: '라마바' },
        ],
      },
      {
        actor: { actorType: 'USER', actorUserId: 'ops-user', role: 'platform_ops', tournamentId: 't-1', fixtureId: 'fixture-1' },
        expectedVersion: 0,
        durableCommandId: 'tournament-fixture-create:fixture-1',
        payloadHash: canonicalGameCommandPayloadHash({ fixtureId: 'fixture-1' }),
      },
    );

    expect(state.participants).toHaveLength(2);
    expect(state.links.map((link) => link.userId).sort()).toEqual(['user-a1', 'user-b1']);
    // 연결은 **그 참가자 행**에 걸려야 한다 — 이름으로 되짚으면 동명이인에서 어긋난다.
    for (const link of state.links) {
      expect(state.participants.find((row) => row.id === link.participantId)?.userId).toBe(link.userId);
    }
    expect(state.linkEvents.every((event) => event.action === 'ROSTER_ASSERTED')).toBe(true);
  });
});

// Task 180 G6 — 어드민 "지금 할 일" 카드는 결과 단계와 별개로 경기가 뛰는 중인지를 알아야 한다.
describe('LeagueMatchAdminService.detail — 대진의 gameState', () => {
  const START = new Date('2026-09-30T01:10:00.000Z');

  function fixtureRow(id: string, game: { state: string } | null) {
    return {
      id,
      title: `${id} 제목`,
      hostTeamId: 'team-a',
      approvedApplicantTeamId: 'team-b',
      startAt: START,
      placeName: '장소',
      placeAddress: null,
      status: 'matched',
      homeSlotId: null,
      awaySlotId: null,
      game: game === null
        ? null
        : { id: `game-${id}`, state: game.state, version: 1, currentOfficialRevisionId: null, _count: { events: 0 }, resultRevisions: [] },
    };
  }

  async function detailWith(fixtures: ReturnType<typeof fixtureRow>[], seriesId: string | null = null) {
    const prisma = {
      v1TeamMatch: { findMany: jest.fn().mockResolvedValue(fixtures) },
      v1TournamentSlot: { findMany: jest.fn().mockResolvedValue([]) },
      v1GameOfficialFact: { findMany: jest.fn().mockResolvedValue([]) },
      v1TournamentRegistration: { count: jest.fn().mockResolvedValue(0) },
      // 다음 시즌 잇기(2026-11-03) — 이어진 다음 시즌·리그 체계 전환 기록 조회. 이 픽스처는 둘 다 없다.
      v1Tournament: { findFirst: jest.fn().mockResolvedValue(null) },
      v1AdminActionLog: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const module = await Test.createTestingModule({
      providers: [
        LeagueMatchAdminService,
        { provide: PrismaService, useValue: prisma },
        { provide: GamesService, useValue: {} },
        { provide: AdminContextService, useValue: { getActiveAdmin: jest.fn().mockResolvedValue({ id: 'admin-1' }) } },
        { provide: NotificationsService, useValue: {} },
      ],
    }).compile();
    const service = module.get(LeagueMatchAdminService);
    jest.spyOn(service as never, 'loadLeague' as never).mockResolvedValue({
      id: 'league-1',
      title: '리그',
      isPublic: false,
      seriesId,
      previousLeagueId: null,
      status: 'in_progress',
      sportId: 'sport-1',
      registrations: [],
      teams: [],
      startsOn: START,
      registrationDeadlineAt: null,
      registrationOpen: false,
      yellowAccumulationLimit: null,
      redCardSuspensionMatches: null,
      sportCode: 'futsal',
      coverImageUrl: null,
      entryFee: 0,
      entryFeeConfiguredAt: null,
      bankName: null,
      bankAccount: null,
      bankHolder: null,
    } as never);
    return service.detail(adminUser, 'league-1');
  }

  it.each([null, 'series-1'])('어드민 상세에 원본 체계 ID %s를 내려준다', async (seriesId) => {
    const detail = await detailWith([fixtureRow('scheduled', { state: 'SCHEDULED' })], seriesId);
    expect(detail.seriesId).toBe(seriesId);
  });

  it('경기의 진행 상태를 대진마다 그대로 내려준다 (진행 중과 시작 전을 구분한다)', async () => {
    const result = await detailWith([
      fixtureRow('live', { state: 'LIVE' }),
      fixtureRow('scheduled', { state: 'SCHEDULED' }),
      fixtureRow('ended', { state: 'ENDED' }),
    ]);

    expect(result.fixtures.map((fixture) => [fixture.teamMatchId, fixture.gameState])).toEqual([
      ['live', 'LIVE'],
      ['scheduled', 'SCHEDULED'],
      ['ended', 'ENDED'],
    ]);
  });

  it('관리자 상세는 비공개 리그도 계속 열고 공개 상태를 반환한다', async () => {
    const result = await detailWith([]);

    expect(result.isPublic).toBe(false);
  });

  it('경기가 아직 없는 대진은 null 이다 — 진행 중으로 지어내지 않는다', async () => {
    const result = await detailWith([fixtureRow('no-game', null)]);

    expect(result.fixtures[0].gameState).toBeNull();
  });
});

describe('LeagueMatchAdminService.detail — 참가비·대표 이미지 필드', () => {
  async function detailOf(row: Record<string, unknown>, activeCount: number) {
    const prisma = {
      v1Tournament: {
        // 첫 조회는 리그 자신, 그다음(이어진 다음 시즌 찾기)은 없음.
        findFirst: jest.fn().mockResolvedValueOnce({
          id: 'league-1', title: '리그', isPublic: true, status: 'draft', registrationDeadlineAt: null,
          sportId: 'sport-1', regionId: 'region-1', yellowAccumulationLimit: null, redCardSuspensionMatches: null,
          scheduledAt: new Date('2026-10-30T00:00:00.000Z'), competitionConfigVersionId: 'config-1', sport: { code: 'futsal' },
          coverImageUrl: null, entryFee: 0, entryFeeConfiguredAt: null, bankName: null, bankAccount: null, bankHolder: null,
          previousLeagueId: null, registrations: [{ teamId: 'team-a' }], ...row,
        }).mockResolvedValue(null),
      },
      v1AdminActionLog: { findFirst: jest.fn().mockResolvedValue(null) },
      v1TeamMatch: { findMany: jest.fn().mockResolvedValue([]) },
      v1TournamentSlot: { findMany: jest.fn().mockResolvedValue([]) },
      v1GameOfficialFact: { findMany: jest.fn().mockResolvedValue([]) },
      v1TournamentRegistration: {
        // This fixture has no payment-stage registrations. Operational applied counts are a separate population.
        count: jest.fn(async ({ where }: { where: Prisma.V1TournamentRegistrationWhereInput }) =>
          where.OR === undefined ? 0 : activeCount),
      },
    };
    const service = new LeagueMatchAdminService(
      prisma as never,
      { getActiveAdmin: jest.fn().mockResolvedValue({ id: 'admin-1' }) } as never,
      {} as never,
      {} as never,
    );
    return { result: await service.detail(adminUser, 'league-1'), prisma };
  }

  it('설정된 참가비·계좌·이미지와 종목 코드를 그대로 내려주고 설정 시각은 ISO 로 바꾼다', async () => {
    const configuredAt = new Date('2026-10-02T03:04:05.000Z');
    const { result } = await detailOf({
      coverImageUrl: '/uploads/2026/10/cover.webp', entryFee: 70000, entryFeeConfiguredAt: configuredAt,
      bankName: '국민은행', bankAccount: '123-456-789012', bankHolder: '팀밋',
    }, 3);
    expect(result).toMatchObject({
      sportCode: 'futsal', coverImageUrl: '/uploads/2026/10/cover.webp', entryFee: 70000,
      entryFeeConfiguredAt: configuredAt.toISOString(), bankName: '국민은행', bankAccount: '123-456-789012',
      bankHolder: '팀밋', activeRegistrationCount: 3,
    });
  });

  it('리그 기본 장소를 defaultPlace 로 내리고 장소가 없으면 null 이다', async () => {
    const { result } = await detailOf({
      venue: '탄천 풋살장', venueAddress: '경기 성남시', latitude: 37.4, longitude: 127.1,
      venueProvider: 'kakao', venueProviderId: '12345',
    }, 0);
    expect(result.defaultPlace).toEqual({
      name: '탄천 풋살장', address: '경기 성남시', latitude: 37.4, longitude: 127.1,
      provider: 'kakao', providerPlaceId: '12345',
    });
    expect((await detailOf({ venue: null }, 0)).result.defaultPlace).toBeNull();
  });

  it('대조: 미설정 리그는 설정 시각이 null 이고 0원이다(무료 확정과 구분된다)', async () => {
    const { result } = await detailOf({}, 0);
    expect(result).toMatchObject({ entryFee: 0, entryFeeConfiguredAt: null, coverImageUrl: null, bankAccount: null, activeRegistrationCount: 0 });
  });

  it('활성 신청 수는 팀이 직접 낸 신청만 센다 — 운영자가 넣은 로스터(seeded·promoted)와 draft·cancelled 는 제외한다', async () => {
    const { prisma } = await detailOf({}, 1);
    // 필터 의미는 league-active-registration.spec.ts 가 행 단위로 검증한다 — 여기서는 그 단일 정의를 쓰는지만 본다.
    expect(prisma.v1TournamentRegistration.count).toHaveBeenCalledWith({ where: leagueActiveRegistrationWhere('league-1') });
    expect(prisma.v1TournamentRegistration.count).toHaveBeenCalledWith({ where: {
      tournamentId: 'league-1', status: { in: ['awaiting_payment', 'payment_checking', 'paid'] },
    } });
  });
});

describe('LeagueMatchAdminService.updateVisibility', () => {
  const leagueId = 'league-visibility-1';
  const admin = { id: 'admin-row-1', userId: adminUser.id, adminRole: 'ops', status: 'active' };

  function createService(isPublic = true) {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: leagueId, isPublic }]),
      v1Tournament: {
        update: jest.fn().mockResolvedValue({}),
      },
    };
    const prisma = { $transaction: jest.fn((run: (client: unknown) => unknown) => run(tx)) };
    const adminContext = {
      getActiveAdmin: jest.fn().mockResolvedValue(admin),
      getMutationAdmin: jest.fn().mockResolvedValue(admin),
      logAdminAction: jest.fn().mockResolvedValue({ actionLogId: 'audit-1', statusChangeLogId: null }),
    };
    const service = new LeagueMatchAdminService(
      prisma as never,
      adminContext as never,
      {} as never,
      {} as never,
    );
    return { service, prisma, tx, adminContext };
  }

  it('changes only isPublic and audits the before/after transition in the same transaction', async () => {
    const { service, tx, adminContext } = createService(true);

    await expect(service.updateVisibility(adminUser, leagueId, { isPublic: false })).resolves.toEqual({
      leagueId,
      isPublic: false,
    });

    expect(tx.v1Tournament.update).toHaveBeenCalledWith({
      where: { id: leagueId },
      data: { isPublic: false },
    });
    const lockSql = tx.$queryRaw.mock.calls[0]?.[0] as TemplateStringsArray;
    expect(lockSql.join(' ')).toContain('SELECT "id", "is_public" AS "isPublic"');
    expect(lockSql.join(' ')).toContain('AND "kind" = \'regular_league\'');
    expect(lockSql.join(' ')).toContain('FOR UPDATE');
    expect(adminContext.logAdminAction).toHaveBeenCalledWith(
      admin,
      expect.objectContaining({
        action: 'league_match.visibility',
        targetType: 'league_match',
        targetId: leagueId,
        beforeJson: { isPublic: true },
        afterJson: { isPublic: false },
      }),
      tx,
    );
  });

  it('does not create a false transition audit when the value is unchanged', async () => {
    const { service, tx, adminContext } = createService(false);

    await expect(service.updateVisibility(adminUser, leagueId, { isPublic: false })).resolves.toEqual({
      leagueId,
      isPublic: false,
    });

    expect(tx.v1Tournament.update).not.toHaveBeenCalled();
    expect(adminContext.logAdminAction).not.toHaveBeenCalled();
  });

  it('requires an active admin before opening a visibility transaction', async () => {
    const { service, prisma, adminContext } = createService();
    adminContext.getMutationAdmin.mockRejectedValue(new Error('admin access required'));

    await expect(service.updateVisibility(adminUser, leagueId, { isPublic: false })).rejects.toThrow(
      'admin access required',
    );
    expect(adminContext.getMutationAdmin).toHaveBeenCalledWith(adminUser.id);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('forbids support admins from changing visibility before opening a transaction', async () => {
    const v1AdminUserFindUnique = jest.fn().mockResolvedValue({
      id: 'support-admin-row',
      userId: adminUser.id,
      adminRole: 'support',
      status: 'active',
      user: { accountStatus: 'active' },
    });
    const adminContext = new AdminContextService({
      v1AdminUser: { findUnique: v1AdminUserFindUnique },
    } as never);
    const prisma = { $transaction: jest.fn() };
    const service = new LeagueMatchAdminService(
      prisma as never,
      adminContext,
      {} as never,
      {} as never,
    );

    await expect(service.updateVisibility(adminUser, leagueId, { isPublic: false })).rejects.toMatchObject({
      status: 403,
      response: expect.objectContaining({ code: 'PERMISSION_DENIED' }),
    });
    expect(v1AdminUserFindUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: adminUser.id } }),
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});

describe('LeagueMatchAdminService.list — visibility filter', () => {
  const day = new Date('2026-10-01T00:00:00.000Z');
  const stored = ['pub-1', 'pub-2', 'hid-1', 'hid-2'].map((id) => ({
    id,
    title: id,
    isPublic: id.startsWith('pub'),
    status: 'draft',
    registrationDeadlineAt: null,
    scheduledAt: day,
    scheduledEndAt: day,
    regionId: 'region-1',
    seriesId: null,
    tier: null,
    seasonNo: null,
    _count: { registrations: 0 },
    series: null,
  }));

  function createService() {
    const prisma = {
      v1Tournament: {
        // Applies the isPublic clause of the where the service builds.
        findMany: jest.fn(async (args: { where: { isPublic?: boolean } }) =>
          stored.filter((row) => args.where.isPublic === undefined || row.isPublic === args.where.isPublic)),
      },
      v1TeamMatch: { groupBy: jest.fn().mockResolvedValue([]) },
    };
    const adminContext = { getActiveAdmin: jest.fn().mockResolvedValue({ id: 'a' }) };
    const service = new LeagueMatchAdminService(prisma as never, adminContext as never, {} as never, {} as never);
    return service;
  }

  it.each([
    ['hidden', ['hid-1', 'hid-2']],
    ['public', ['pub-1', 'pub-2']],
    [undefined, ['pub-1', 'pub-2', 'hid-1', 'hid-2']],
  ] as const)('visibility=%s', async (visibility, ids) => {
    const result = await createService().list(adminUser, undefined, visibility);
    expect(result.items.map((item) => item.leagueId)).toEqual(ids);
  });
});

describe('LeagueMatchAdminService.list — 검색어·상태 칩', () => {
  const day = new Date('2026-10-01T00:00:00.000Z');
  const mk = (id: string, status: string, over: Record<string, unknown> = {}) => ({
    id,
    title: id,
    isPublic: true,
    status,
    registrationDeadlineAt: null,
    scheduledAt: day,
    scheduledEndAt: day,
    regionId: 'region-1',
    seriesId: null,
    tier: null,
    seasonNo: null,
    _count: { registrations: 0 },
    series: null,
    ...over,
  });
  const stored = [
    mk('l-draft', 'draft'),
    mk('l-open', 'open'),
    mk('l-closed', 'closed'),
    mk('l-live-1', 'in_progress'),
    mk('l-live-2', 'in_progress'),
    mk('l-done', 'completed'),
    mk('l-cancelled', 'cancelled'),
    mk('l-hold', 'on_hold'),
    mk('l-broken', 'draft', { scheduledAt: null }),
  ];

  function createService() {
    const findMany = jest.fn().mockResolvedValue(stored);
    const groupBy = jest.fn().mockResolvedValue([]);
    const prisma = { v1Tournament: { findMany }, v1TeamMatch: { groupBy } };
    const adminContext = { getActiveAdmin: jest.fn().mockResolvedValue({ id: 'a' }) };
    const service = new LeagueMatchAdminService(prisma as never, adminContext as never, {} as never, {} as never);
    return { service, findMany, groupBy };
  }

  it('상태를 고르지 않으면 전체를 주고, 칩 숫자는 깨진 거울을 뺀 전체 기준이며 취소 행은 완료로 센다', async () => {
    const { service } = createService();
    const result = await service.list(adminUser);

    expect(result.items).toHaveLength(8);
    expect(result.summary).toEqual({
      total: 8,
      byStatus: { draft: 1, open: 1, closed: 1, in_progress: 2, completed: 2, on_hold: 1 },
    });
  });

  it('상태를 고르면 그 상태만 주되 칩 숫자는 그대로다', async () => {
    const { service, groupBy } = createService();
    const result = await service.list(adminUser, undefined, undefined, { status: 'in_progress' });

    expect(result.items.map((item) => item.leagueId)).toEqual(['l-live-1', 'l-live-2']);
    expect(result.summary.total).toBe(8);
    expect(result.summary.byStatus.in_progress).toBe(2);
    // 대진 수는 보이는 행만 센다.
    expect(groupBy.mock.calls[0][0].where.leagueId).toEqual({ in: ['l-live-1', 'l-live-2'] });
  });

  it('완료 칩은 취소로 남은 행도 함께 준다(알약이 종료로 그리는 집합)', async () => {
    const { service } = createService();
    const result = await service.list(adminUser, undefined, undefined, { status: 'completed' });

    expect(result.items.map((item) => item.leagueId)).toEqual(['l-done', 'l-cancelled']);
  });

  it('검색어는 앞뒤 공백을 빼고 리그 이름과 체계 이름에 부분 일치로 건다', async () => {
    const { service, findMany } = createService();
    await service.list(adminUser, undefined, undefined, { q: '  가을  ' });

    const where = findMany.mock.calls[0][0].where;
    expect(where.OR).toEqual([
      { title: { contains: '가을', mode: 'insensitive' } },
      { series: { title: { contains: '가을', mode: 'insensitive' } } },
    ]);
  });

  it('검색어가 비었거나 공백뿐이면 조건을 걸지 않고, 상태는 DB 조건에 넣지 않는다', async () => {
    const { service, findMany } = createService();
    await service.list(adminUser, undefined, undefined, { q: '   ', status: 'draft' });

    const where = findMany.mock.calls[0][0].where;
    expect(where).not.toHaveProperty('OR');
    expect(where).not.toHaveProperty('status');
  });

  it('limit을 주면 items와 groupBy 대상 id를 자르면서도 summary.total과 byStatus는 전체 기준으로 유지한다', async () => {
    const { service, groupBy } = createService();
    const result = await service.list(adminUser, undefined, undefined, { limit: 3 });

    expect(result.items.map((item) => item.leagueId)).toEqual(['l-draft', 'l-open', 'l-closed']);
    expect(groupBy).toHaveBeenCalledTimes(1);
    expect(groupBy.mock.calls[0][0].where.leagueId).toEqual({ in: ['l-draft', 'l-open', 'l-closed'] });
    expect(result.summary).toEqual({
      total: 8,
      byStatus: { draft: 1, open: 1, closed: 1, in_progress: 2, completed: 2, on_hold: 1 },
    });
  });

  it('limit과 status 필터를 함께 쓰면 status 필터 뒤 슬라이스만 groupBy로 센다', async () => {
    const { service, groupBy } = createService();
    const result = await service.list(adminUser, undefined, undefined, { status: 'in_progress', limit: 1 });

    expect(result.items.map((item) => item.leagueId)).toEqual(['l-live-1']);
    expect(groupBy).toHaveBeenCalledTimes(1);
    expect(groupBy.mock.calls[0][0].where.leagueId).toEqual({ in: ['l-live-1'] });
    expect(result.summary.byStatus.in_progress).toBe(2);
  });

  it('AdminLeagueListQueryDto: limit 1..200은 통과하고 0·201은 거절하며 컨트롤러가 서비스로 넘긴다', async () => {
    const valid = plainToInstance(AdminLeagueListQueryDto, { limit: '200' });
    await expect(validate(valid)).resolves.toHaveLength(0);
    expect(valid.limit).toBe(200);

    await expect(validate(plainToInstance(AdminLeagueListQueryDto, { limit: '0' }))).resolves.not.toHaveLength(0);
    await expect(validate(plainToInstance(AdminLeagueListQueryDto, { limit: '201' }))).resolves.not.toHaveLength(0);

    const mockService = { list: jest.fn().mockResolvedValue({ summary: { total: 0, byStatus: {} }, items: [] }) };
    const controller = new LeagueMatchAdminController(mockService as unknown as LeagueMatchAdminService);
    await controller.list(adminUser, { q: '가을', status: 'open', limit: 50 });
    expect(mockService.list).toHaveBeenCalledWith(adminUser, undefined, undefined, { q: '가을', status: 'open', limit: 50 });
  });
});

describe('syncLeagueFixtureWeekTitles — 배치 업데이트 및 N+1 일정 조회 제거', () => {
  it('변경된 경기를 제목별로 묶어 updateMany하고, 팀 일정은 findMany 1회 + 페이로드 묶음별 updateMany로 동기화한다', async () => {
    const d1 = new Date('2026-11-14T01:00:00.000Z');
    const d1End = new Date('2026-11-14T02:00:00.000Z');
    const d2 = new Date('2026-11-28T01:00:00.000Z');
    const d2End = new Date('2026-11-28T02:00:00.000Z');
    const tx = {
      v1TeamMatch: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'm1', title: '가을리그 2주차', startAt: d1, endAt: d1End },
          { id: 'm2', title: '가을리그 2주차', startAt: d1, endAt: d1End },
          { id: 'm3', title: '가을리그 3주차', startAt: d2, endAt: d2End },
        ]),
        updateMany: jest.fn().mockResolvedValue({ count: 2 }),
        update: jest.fn(),
      },
      v1TeamSchedule: {
        findMany: jest.fn().mockResolvedValue([
          { id: 's1', teamMatchId: 'm1', title: '가을리그 2주차', startAt: d1, endAt: d1End },
          { id: 's2', teamMatchId: 'm1', title: '가을리그 2주차', startAt: d1, endAt: d1End },
          { id: 's3', teamMatchId: 'm2', title: '가을리그 2주차', startAt: d1, endAt: d1End },
          // m3 has no SCHEDULED team schedules
        ]),
        updateMany: jest.fn().mockResolvedValue({ count: 3 }),
      },
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'league-1' }]),
    };

    await syncLeagueFixtureWeekTitles(tx as never, 'league-1');

    expect(tx.v1TeamMatch.update).not.toHaveBeenCalled();
    expect(tx.v1TeamMatch.updateMany).toHaveBeenCalledTimes(2);
    expect(tx.v1TeamMatch.updateMany).toHaveBeenNthCalledWith(1, { where: { id: { in: ['m1', 'm2'] } }, data: { title: '가을리그 1주차' } });
    expect(tx.v1TeamMatch.updateMany).toHaveBeenNthCalledWith(2, { where: { id: { in: ['m3'] } }, data: { title: '가을리그 2주차' } });

    expect(tx.v1TeamSchedule.findMany).toHaveBeenCalledTimes(1);
    expect(tx.v1TeamSchedule.findMany).toHaveBeenCalledWith({
      where: { teamMatchId: { in: ['m1', 'm2', 'm3'] }, state: 'SCHEDULED' },
      select: { id: true, teamMatchId: true, title: true, startAt: true, endAt: true },
    });
    expect(tx.v1TeamSchedule.updateMany).toHaveBeenCalledTimes(1);
    expect(tx.v1TeamSchedule.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['s1', 's2', 's3'] }, state: 'SCHEDULED' },
      data: { title: '가을리그 1주차', startAt: d1, endAt: d1End, version: { increment: 1 } },
    });
  });
});

describe('LeagueMatchAdminService.resetFixtures — 배치 취소 및 알림 필터', () => {
  it('미취소 경기들만 배치 취소하고 빈 자리 경기는 hostTeamId를 비우며 알림은 채워진 미취소 경기에만 발송한다', async () => {
    const existing = [
      { id: 'tm-filled', status: 'matched', title: '1주차 1경기', hostTeamId: 'team-a', approvedApplicantTeamId: 'team-b', homeSlotId: 's1', awaySlotId: 's2' },
      { id: 'tm-unfilled', status: 'matched', title: '1주차 2경기', hostTeamId: 'team-a', approvedApplicantTeamId: null, homeSlotId: 's3', awaySlotId: 's4' },
      { id: 'tm-cancelled', status: 'cancelled', title: '1주차 3경기', hostTeamId: 'team-a', approvedApplicantTeamId: 'team-c', homeSlotId: 's5', awaySlotId: 's6' },
    ];
    const tx = {
      $queryRaw: jest.fn().mockImplementation(async (strings: TemplateStringsArray) => {
        const sql = strings.join('?');
        if (sql.includes('FROM "v1_tournaments"')) return [{ id: 'league-1' }];
        if (sql.includes('FROM v1_games')) return [{ state: 'SCHEDULED', currentOfficialRevisionId: null, revisionCount: 0 }];
        return [];
      }),
      v1Tournament: { findFirst: jest.fn().mockResolvedValue({ id: 'league-1', status: 'open' }) },
      v1TeamMatch: {
        findMany: jest.fn().mockResolvedValue(existing),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        update: jest.fn(),
      },
      v1TeamMatchApplication: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      v1TeamSchedule: {
        findMany: jest.fn().mockResolvedValue([{ id: 'sched-1' }]),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      v1ScheduleGuestRecruitment: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      v1TournamentSlot: { deleteMany: jest.fn().mockResolvedValue({ count: 6 }) },
      v1TournamentGroup: { findMany: jest.fn().mockResolvedValue([]), deleteMany: jest.fn() },
      v1Team: { findMany: jest.fn().mockResolvedValue([{ id: 'team-a', name: 'A팀' }, { id: 'team-b', name: 'B팀' }]) },
      v1TeamMembership: { findMany: jest.fn().mockResolvedValue([{ userId: 'u-1' }]) },
    };
    const prisma = { ...tx, $transaction: jest.fn(async (fn: (client: typeof tx) => unknown) => fn(tx)) };
    const adminContext = {
      getMutationAdmin: jest.fn().mockResolvedValue({ id: 'admin-1', userId: adminUser.id, adminRole: 'ops' }),
      logAdminAction: jest.fn().mockResolvedValue(undefined),
    };
    const notifications = { emitToManyDeferred: jest.fn() };
    const service = new LeagueMatchAdminService(prisma as never, adminContext as never, {} as never, notifications as never);

    const res = await service.resetFixtures(adminUser, 'league-1');

    expect(res).toEqual({
      leagueId: 'league-1',
      deletedCount: 3,
      deletedFixtures: 3,
      deletedSlots: 6,
      deletedGroups: 0,
    });
    expect(tx.v1TeamMatch.update).not.toHaveBeenCalled();
    // 1) hostTeamId clear on unfilled uncancelled ids, 2) status=cancelled on uncancelled ids, 3) deletedAt on all existing ids
    expect(tx.v1TeamMatch.updateMany).toHaveBeenCalledTimes(3);
    expect(tx.v1TeamMatch.updateMany).toHaveBeenNthCalledWith(1, {
      where: { id: { in: ['tm-filled', 'tm-unfilled'] }, awaySlotId: { not: null }, approvedApplicantTeamId: null },
      data: { hostTeamId: null },
    });
    expect(tx.v1TeamMatch.updateMany).toHaveBeenNthCalledWith(2, {
      where: { id: { in: ['tm-filled', 'tm-unfilled'] } },
      data: { status: 'cancelled', cancelledAt: expect.any(Date), homeSlotId: null, awaySlotId: null },
    });
    expect(tx.v1TeamMatch.updateMany).toHaveBeenNthCalledWith(3, {
      where: { id: { in: ['tm-filled', 'tm-unfilled', 'tm-cancelled'] }, deletedAt: null },
      data: { deletedAt: expect.any(Date), homeSlotId: null, awaySlotId: null },
    });
    expect(tx.v1TeamMatchApplication.updateMany).toHaveBeenCalledWith({
      where: { teamMatchId: { in: ['tm-filled', 'tm-unfilled'] }, status: 'requested' },
      data: { status: 'rejected', reviewedAt: expect.any(Date) },
    });
    expect(tx.v1TeamSchedule.findMany).toHaveBeenCalledWith({
      where: { teamMatchId: { in: ['tm-filled', 'tm-unfilled'] }, state: 'SCHEDULED' },
      select: { id: true },
    });
    expect(tx.v1TeamSchedule.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['sched-1'] }, state: 'SCHEDULED' },
      data: { state: 'CANCELLED', cancelReason: '운영자가 리그 일정을 초기화하면서 취소했어요.', version: { increment: 1 } },
    });
    expect(tx.v1ScheduleGuestRecruitment.updateMany).toHaveBeenCalledWith({
      where: { scheduleId: { in: ['sched-1'] }, state: 'OPEN' },
      data: { state: 'CLOSED', version: { increment: 1 } },
    });
    // Only tm-filled (teams A and B) triggers cancellation notices, not tm-unfilled or tm-cancelled.
    await new Promise((resolve) => setImmediate(resolve));
    expect(tx.v1Team.findMany).toHaveBeenCalledWith({
      where: { id: { in: ['team-a', 'team-b'] } },
      select: { id: true, name: true },
    });
    expect(notifications.emitToManyDeferred).toHaveBeenCalledTimes(2);
    expect(notifications.emitToManyDeferred).toHaveBeenCalledWith(
      expect.any(Function),
      'league_fixture_cancelled',
      'league-1',
      '"1주차 1경기 · A팀 vs B팀" 대진이 취소됐어요. 사유: 운영자가 리그 일정을 초기화하면서 취소했어요.',
    );
  });
});

describe('LeagueMatchAdminService.swapFixturePair', () => {
  const setup = (state = 'SCHEDULED', filled = false) => {
    const rows = ['a', 'b'].map((id, index) => ({
      id, leagueId: 'league', status: 'matched', hostTeamId: filled ? id + 'H' : null, approvedApplicantTeamId: filled ? id + 'A' : null,
      homeSlotId: id + '1', awaySlotId: id + '2',
      game: { state: index ? state : 'SCHEDULED', currentOfficialRevisionId: null, resultRevisions: [], _count: { events: 0 } },
    }));
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      v1Tournament: { findFirst: jest.fn().mockResolvedValue({ status: 'open' }) },
      v1TournamentRegistration: { findMany: jest.fn().mockResolvedValue(
        ['aH', 'aA', 'bH', 'bA'].map(teamId => ({ id: 'reg-' + teamId, teamId })),
      ) },
      v1TeamMatch: { findMany: jest.fn().mockResolvedValue(rows), update: jest.fn() },
    };
    const admin = { getMutationAdmin: jest.fn().mockResolvedValue({ userId: adminUser.id }), logAdminAction: jest.fn() };
    const service = new LeagueMatchAdminService({ $transaction: (run: (db: typeof tx) => unknown) => run(tx) } as never,
      admin as never, {} as never, {} as never);
    return { service, tx, admin, rows };
  };
  it('「경기 시작 취소」로 되돌린 기록이 남은 경기는 다른 경기와 팀을 바꾸지 않는다', async () => {
    const { service, tx, rows } = setup();
    rows[1].game._count.events = 2;
    await expect(service.swapFixturePair(adminUser, 'league', 'a', 'b')).rejects.toMatchObject({ response: { code: 'FIXTURE_NOT_SWAPPABLE' } });
    expect(tx.v1TeamMatch.update).not.toHaveBeenCalled();
  });
  it('경기 번호와 일정을 두고 두 경기의 연결 자리만 맞바꾼다', async () => {
    const { service, tx, admin } = setup();
    await service.swapFixturePair(adminUser, 'league', 'a', 'b');
    expect(tx.v1TeamMatch.update.mock.calls).toEqual([
      [{ where: { id: 'a' }, data: { homeSlotId: 'b1', awaySlotId: 'b2' } }],
      [{ where: { id: 'b' }, data: { homeSlotId: 'a1', awaySlotId: 'a2' } }],
    ]);
    expect(admin.logAdminAction).toHaveBeenCalledTimes(1);
  });
  it('확정 팀 네 개를 교환하면 각 경기에서 양쪽 명단과 일정을 새 참가 신청 기준으로 바꾼다', async () => {
    const { service } = setup('SCHEDULED', true);
    const assign = jest.spyOn(leagueSide, 'assignLeagueFixtureSideInTx').mockResolvedValue(undefined);
    try {
      await service.swapFixturePair(adminUser, 'league', 'a', 'b');
      expect(assign.mock.calls.map(call => call[3])).toEqual([
        { teamMatchId: 'a', side: 'HOME', registrationId: 'reg-bH' },
        { teamMatchId: 'a', side: 'AWAY', registrationId: 'reg-bA' },
        { teamMatchId: 'b', side: 'HOME', registrationId: 'reg-aH' },
        { teamMatchId: 'b', side: 'AWAY', registrationId: 'reg-aA' },
      ]);
    } finally {
      assign.mockRestore();
    }
  });
  it('교환이 끝나면 두 경기를 교환 전 상태와 함께 알리고, 교환이 거부되면 알리지 않는다', async () => {
    const announce = jest.spyOn(scheduleNotice, 'notifyFixtureSchedule').mockImplementation(() => undefined);
    try {
      const rejected = setup('LIVE', true);
      await expect(rejected.service.swapFixturePair(adminUser, 'league', 'a', 'b')).rejects.toMatchObject({ status: 409 });
      expect(announce).not.toHaveBeenCalled();

      const { service } = setup('SCHEDULED', true);
      jest.spyOn(leagueSide, 'assignLeagueFixtureSideInTx').mockResolvedValue(undefined);
      await service.swapFixturePair(adminUser, 'league', 'a', 'b');

      expect(announce).toHaveBeenCalledTimes(1);
      const input = announce.mock.calls[0][1];
      expect(input).toMatchObject({ competitionId: 'league' });
      expect(input.after.map((row: { id: string }) => row.id)).toEqual(['a', 'b']);
      expect([...input.before!.keys()]).toEqual(['a', 'b']);
      expect(input.before!.get('a')).toMatchObject({ hostTeamId: 'aH', awayTeamId: 'aA' });
    } finally {
      jest.restoreAllMocks();
    }
  });
  it('한 경기가 시작됐으면 첫 경기까지 변경하지 않는다', async () => {
    const { service, tx } = setup('LIVE');
    await expect(service.swapFixturePair(adminUser, 'league', 'a', 'b')).rejects.toMatchObject({ status: 409 });
    expect(tx.v1TeamMatch.update).not.toHaveBeenCalled();
  });
});
