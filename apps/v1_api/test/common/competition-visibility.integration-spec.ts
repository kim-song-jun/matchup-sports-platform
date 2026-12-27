import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import request = require('supertest');
import {
  isScheduleOutsideLiveCompetition,
  isTeamMatchOutsideLiveCompetition,
  LIVE_COMPETITION_TEAM_MATCH_WHERE,
  PUBLIC_COMPETITION_TEAM_MATCH_WHERE,
  publicCompetitionTeamMatchSql,
} from '../../src/common/competition/competition-visibility';
import { countRecentPlayedByTeam, recentThreeMonthsSince } from '../../src/games/public-records/team-record-public-sql';
import { loadPlayerCardRecordStats } from '../../src/games/public-records/player-card-stats';
import { countOwnerVisibleParticipations, findLatestPublicParticipation } from '../../src/games/public-records/public-consent';
import { loadReminderGameSides } from '../../src/jobs/lineup-reminders/game-attendee-reminders';
import { PrismaService } from '../../src/prisma/prisma.service';
import { activityMonth, countMonthlyOfficialGames, countOfficialGameAppearances } from '../../src/profile/activity-counts';
import { LineupTodoService } from '../../src/team-lineups/lineup-todo.service';
import { createTeamMatchScheduleInTx } from '../../src/team-schedules/team-match-schedule';
import { ManagedTermsRuntimeService } from '../../src/terms/managed-terms-runtime.service';
import { liveGameWhere, WidgetHomeService } from '../../src/widget/widget-home.service';
import { WidgetService } from '../../src/widget/widget.service';
import { leagueCompetitionConfigId, seedLeagueOnTournamentAxis } from '../fixtures/league-on-tournament-axis.fixture';
import { createV1IntegrationApp } from '../integration/integration-app';

/**
 * 삭제·보류·비공개 대회·리그의 경기를 사용자 표면에서 빼는 규칙(competition-visibility.ts)을 **같은 응답 안에서**
 * 양쪽으로 잰다 — 빠져야 할 것만 빠지고 남아야 할 것은 남는다.
 *
 * 경기 7종 × 2벌(끝난 경기 = 기록, 지금 경기 = 일정·알림·위젯): 공개 리그 · 삭제 리그 · 보류 리그 · 비공개 리그 ·
 * 공개 대회 · 삭제 대회 · 친선. 공개 표면(public)에는 공개 리그·공개 대회·친선만, 팀원·알림 표면(live)에는 비공개
 * 리그까지 남는다. 숨길 끝난 경기는 공개할 경기보다 최근이라(2026-11 대 2025-10) 「최근 경기」·「최근 3개월」·시즌
 * 목록이 숨길 경기를 골랐다면 바로 드러난다.
 */
const KEYS = ['leagueLive', 'leagueDeleted', 'leagueHeld', 'leaguePrivate', 'cupLive', 'cupDeleted', 'friendly'] as const;
type Key = (typeof KEYS)[number];
const PUBLIC: readonly Key[] = ['leagueLive', 'cupLive', 'friendly'];
const LIVE: readonly Key[] = ['leagueLive', 'leaguePrivate', 'cupLive', 'friendly'];
const PLAYED_AT: Record<Key, Date> = {
  leagueLive: new Date('2025-10-01T10:00:00.000Z'),
  cupLive: new Date('2025-10-02T10:00:00.000Z'),
  friendly: new Date('2025-10-03T10:00:00.000Z'),
  leaguePrivate: new Date('2026-11-17T10:00:00.000Z'),
  cupDeleted: new Date('2026-11-18T10:00:00.000Z'),
  leagueDeleted: new Date('2026-11-19T10:00:00.000Z'),
  leagueHeld: new Date('2026-11-20T10:00:00.000Z'),
};

type Match = { teamMatchId: string; gameId: string };

describe('삭제·보류·비공개 대회·리그 경기의 표면 노출 (competition-visibility)', () => {
  let app: INestApplication;
  let cleanup: (() => Promise<void>) | undefined;
  let prisma: PrismaService;
  const suite = randomUUID().slice(0, 8);
  const ownerA = randomUUID();
  const ownerB = randomUUID();
  const player = randomUUID();
  const adminUserId = randomUUID();
  let teamA: string;
  const now = new Date();
  const played = {} as Record<Key, Match>;
  const current = {} as Record<Key, Match>;
  const competitionOf = {} as Record<Key, { leagueId: string | null; tournamentId: string | null }>;
  const scheduleIdsOf = {} as Record<Key, string[]>;

  const sorted = (values: Iterable<string>) => [...values].sort();
  const idsOf = (matches: Record<Key, Match>, keys: readonly Key[], field: keyof Match) => sorted(keys.map((key) => matches[key][field]));
  const allTeamMatchIds = () => [...KEYS.map((key) => played[key].teamMatchId), ...KEYS.map((key) => current[key].teamMatchId)];
  const get = (path: string, userId?: string) => {
    const req = request(app.getHttpServer()).get(`/api/v1${path}`);
    return userId === undefined ? req : req.set('x-v1-user-id', userId);
  };

  beforeAll(async () => {
    ({ app, cleanup } = await createV1IntegrationApp());
    prisma = app.get(PrismaService);
    const terms = app.get(ManagedTermsRuntimeService);
    const required = (await terms.currentSignupTerms()).items.filter((item) => item.requirement === 'required').map((item) => item.documentId);
    for (const id of [ownerA, ownerB, player, adminUserId]) {
      await prisma.v1User.create({
        data: {
          id, email: `${id}@visibility.integration.test`, accountStatus: 'active', onboardingStatus: 'completed', phoneVerifiedAt: new Date(),
          profile: { create: { nickname: `가시성-${id.slice(0, 6)}` } },
        },
      });
      await terms.acceptSignupTerms(id, required);
    }
    await prisma.v1AdminUser.create({ data: { userId: adminUserId, adminRole: 'owner', status: 'active' } });
    const sport = await prisma.v1Sport.upsert({ where: { code: 'futsal' }, update: {}, create: { code: 'futsal', name: '풋살' } });
    const region = await prisma.v1Region.create({ data: { code: `visibility-${suite}`, name: '가시성 시험 지역', level: 2 } });
    const configId = leagueCompetitionConfigId('futsal');
    teamA = (await prisma.v1Team.create({ data: { ownerUserId: ownerA, sportId: sport.id, regionId: region.id, name: `가시성 A ${suite}` } })).id;
    const teamB = (await prisma.v1Team.create({ data: { ownerUserId: ownerB, sportId: sport.id, regionId: region.id, name: `가시성 B ${suite}` } })).id;
    await prisma.v1TeamMembership.createMany({
      data: [
        { teamId: teamA, userId: ownerA, role: 'owner', status: 'active' },
        { teamId: teamA, userId: player, role: 'member', status: 'active' },
        { teamId: teamB, userId: ownerB, role: 'owner', status: 'active' },
      ],
    });
    await prisma.v1UserRecordConsent.create({ data: { userId: player, state: 'GRANTED', policyHash: 'visibility-policy' } });

    const league = async (key: Key, patch: Prisma.V1TournamentUpdateInput) => {
      const row = await seedLeagueOnTournamentAxis(prisma, {
        title: `가시성 리그 ${key} ${suite}`, sportId: sport.id, regionId: region.id, state: 'active', teamIds: [teamA, teamB], appliedByUserId: ownerA,
      });
      await prisma.v1Tournament.update({ where: { id: row.id }, data: patch });
      competitionOf[key] = { leagueId: row.id, tournamentId: row.id };
    };
    const cup = async (key: Key, patch: Prisma.V1TournamentUpdateInput) => {
      const row = await prisma.v1Tournament.create({
        data: {
          sportId: sport.id, regionId: region.id, title: `가시성 대회 ${key} ${suite}`, kind: 'regular_tournament', status: 'in_progress',
          teamCount: 8, bracketPublishedAt: new Date('2025-09-01T00:00:00.000Z'), competitionConfigVersionId: configId,
        },
      });
      await prisma.v1TournamentRegistration.createMany({
        data: [teamA, teamB].map((teamId) => ({ tournamentId: row.id, teamId, appliedByUserId: ownerA, status: 'confirmed' as const })),
      });
      await prisma.v1Tournament.update({ where: { id: row.id }, data: patch });
      competitionOf[key] = { leagueId: null, tournamentId: row.id };
    };
    await league('leagueLive', {});
    await league('leagueDeleted', { deletedAt: new Date() });
    await league('leagueHeld', { status: 'on_hold', isPublic: false, heldFromStatus: 'in_progress', heldFromPublic: true });
    await league('leaguePrivate', { isPublic: false });
    await cup('cupLive', {});
    await cup('cupDeleted', { deletedAt: new Date() });
    competitionOf.friendly = { leagueId: null, tournamentId: null };

    let fixtureNumber = 0;
    const makeMatch = async (key: Key, phase: 'played' | 'current'): Promise<Match> => {
      const { leagueId, tournamentId } = competitionOf[key];
      // 숨길 지금 경기는 먼저 시작한다 — 시작 순으로 자르는 목록(위젯 일정 4건)이 숨길 경기를 먼저 집게 한다.
      const startAt = phase === 'played'
        ? PLAYED_AT[key]
        : new Date(now.getTime() - (LIVE.includes(key) ? 20 : 50) * 60_000);
      const teamMatch = await prisma.v1TeamMatch.create({
        data: {
          hostTeamId: teamA, approvedApplicantTeamId: teamB, createdByUserId: ownerA, sportId: sport.id, regionId: region.id,
          title: `가시성 ${key} ${phase}`, placeName: '가시성 풋살장', startAt, endAt: new Date(startAt.getTime() + 90 * 60_000),
          status: phase === 'played' ? 'completed' : 'matched', completedAt: phase === 'played' ? startAt : null,
          competitionConfigVersionId: configId, leagueId, tournamentId,
        },
      });
      if (leagueId === null && tournamentId !== null) {
        const registrations = await prisma.v1TournamentRegistration.findMany({ where: { tournamentId }, select: { id: true, teamId: true } });
        fixtureNumber += 1;
        await prisma.v1TournamentMatchDetails.create({
          data: {
            teamMatchId: teamMatch.id, tournamentId, round: 'group', fixtureNumber, legNumber: 1,
            homeRegistrationId: registrations.find((row) => row.teamId === teamA)!.id,
            awayRegistrationId: registrations.find((row) => row.teamId === teamB)!.id,
          },
        });
      }
      if (leagueId === null && tournamentId === null) {
        await prisma.v1TeamMatchApplication.create({ data: { teamMatchId: teamMatch.id, applicantTeamId: teamB, appliedByUserId: ownerB, status: 'approved' } });
      }
      const game = await prisma.v1Game.create({
        data: { teamMatchId: teamMatch.id, sourceType: 'TEAM_MATCH', competitionConfigVersionId: configId, state: phase === 'played' ? 'ENDED' : 'LIVE' },
      });
      const home = await prisma.v1GameSide.create({ data: { gameId: game.id, sideKey: 'HOME', teamId: teamA, displayNameSnapshot: `가시성 A ${suite}` } });
      await prisma.v1GameSide.create({ data: { gameId: game.id, sideKey: 'AWAY', teamId: teamB, displayNameSnapshot: `가시성 B ${suite}` } });
      await prisma.v1GameVisibilityPolicy.create({ data: { gameId: game.id, mode: 'LIVE' } });

      if (phase === 'played') {
        const lineup = await prisma.v1GameLineup.create({ data: { gameId: game.id, sideId: home.id, revision: 1, state: 'SUBMITTED', submittedAt: startAt } });
        const participant = await prisma.v1GameParticipant.create({
          data: { gameId: game.id, sideId: home.id, lineupId: lineup.id, userId: player, displayNameSnapshot: '가시성 선수', jerseyNumber: 9, position: 'FW' },
        });
        const linkId = randomUUID();
        await prisma.v1ParticipantIdentityLinkCurrent.create({ data: { participantId: participant.id, linkId, userId: player, version: 1, effectiveFrom: startAt } });
        await prisma.v1ParticipantConsentSnapshot.create({
          data: { participantId: participant.id, linkId, consentVersion: 1, state: 'GRANTED', effectiveAt: startAt, policyHash: 'visibility-policy', actorUserId: player },
        });
        const revision = await prisma.v1GameResultRevision.create({
          data: { gameId: game.id, revision: 1, state: 'DRAFT', score: { home: 2, away: 1 }, eventsHash: `visibility-${key}`, createdByActorType: 'USER', createdByUserId: adminUserId },
        });
        await prisma.v1GameResultParticipant.create({
          data: { resultRevisionId: revision.id, participantId: participant.id, sideId: home.id, started: true, goals: 1, cards: { yellow: 0, red: 0 } },
        });
        const officialAt = new Date(startAt.getTime() + 2 * 60 * 60_000);
        await prisma.v1GameResultRevision.update({ where: { id: revision.id }, data: { state: 'OFFICIAL', officialAt } });
        await prisma.v1Game.update({ where: { id: game.id }, data: { currentOfficialRevisionId: revision.id } });
        await prisma.v1TeamRecordFact.create({
          data: {
            revisionId: revision.id, gameId: game.id, teamId: teamA, opponentTeamId: teamB,
            tournamentId: leagueId === null ? tournamentId : null,
            result: 'WON', goalsFor: 2, goalsAgainst: 1, sourceHash: `visibility-${key}`, playedAt: startAt, officialAt,
          },
        });
      } else {
        await createTeamMatchScheduleInTx(prisma, teamA, teamMatch.id, teamMatch.title, startAt, teamMatch.endAt);
        await createTeamMatchScheduleInTx(prisma, teamB, teamMatch.id, teamMatch.title, startAt, teamMatch.endAt);
        scheduleIdsOf[key] = (await prisma.v1TeamSchedule.findMany({ where: { teamMatchId: teamMatch.id }, select: { id: true } })).map((row) => row.id);
      }
      return { teamMatchId: teamMatch.id, gameId: game.id };
    };
    for (const key of KEYS) {
      played[key] = await makeMatch(key, 'played');
      current[key] = await makeMatch(key, 'current');
    }
    // 삭제된 대회의 수상은 공개 기록에 실리지 않는다.
    for (const key of ['cupLive', 'cupDeleted'] as const) {
      await prisma.v1TournamentAward.create({
        data: { tournamentId: competitionOf[key].tournamentId!, awardType: 'mvp', awardLabel: 'MVP', recipientName: '가시성 선수', recipientUserId: player },
      });
    }
  });
  afterAll(async () => cleanup?.());

  it('술어 parity: Prisma where 와 raw SQL 조각이 같은 경기 집합을 고르고, live 는 비공개 리그까지 남긴다', async () => {
    const ids = allTeamMatchIds();
    const viaPublicWhere = await prisma.v1TeamMatch.findMany({ where: { id: { in: ids }, ...PUBLIC_COMPETITION_TEAM_MATCH_WHERE }, select: { id: true } });
    const viaPublicSql = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT tm.id FROM v1_team_matches tm WHERE tm.id IN (${Prisma.join(ids)}) AND ${publicCompetitionTeamMatchSql('tm')}`);
    const viaLiveWhere = await prisma.v1TeamMatch.findMany({ where: { id: { in: ids }, ...LIVE_COMPETITION_TEAM_MATCH_WHERE }, select: { id: true } });
    const expectedPublic = sorted([...idsOf(played, PUBLIC, 'teamMatchId'), ...idsOf(current, PUBLIC, 'teamMatchId')]);
    expect(sorted(viaPublicWhere.map((row) => row.id))).toEqual(expectedPublic);
    expect(sorted(viaPublicSql.map((row) => row.id))).toEqual(expectedPublic);
    expect(sorted(viaLiveWhere.map((row) => row.id))).toEqual(sorted([...idsOf(played, LIVE, 'teamMatchId'), ...idsOf(current, LIVE, 'teamMatchId')]));
  });

  it('팀 전적(GET /teams/:id/records): 목록·요약·시즌·팀 카드 「최근 3개월」이 공개 경기만 센다', async () => {
    const res = await get(`/teams/${teamA}/records`).expect(200);
    const data = res.body.data as {
      summary: { played: number; byType: Record<'tournament' | 'league' | 'friendly', { played: number }> };
      availableSeasons: string[];
      seasonCounts: Array<{ season: string; played: number; byType: Record<'tournament' | 'league' | 'friendly', number> }>;
      items: Array<{ gameId: string; leagueTitle: string | null; tournamentTitle: string | null }>;
    };
    expect(sorted(data.items.map((item) => item.gameId))).toEqual(idsOf(played, PUBLIC, 'gameId'));
    expect(data.summary.played).toBe(PUBLIC.length);
    // 숨길 경기는 모두 2026 년 경기다 — 시즌 목록에 2026 이 있으면 숨길 경기가 샌 것이다.
    expect(data.availableSeasons).toEqual(['2025']);
    // 시즌 목록의 경기 수는 요약과 같은 기준(공개 경기만)이다 — 시즌이 하나뿐이라 요약의 구분별 수와 그대로 같아야 한다.
    expect(data.seasonCounts).toEqual([{
      season: '2025',
      played: PUBLIC.length,
      byType: {
        tournament: data.summary.byType.tournament.played,
        league: data.summary.byType.league.played,
        friendly: data.summary.byType.friendly.played,
      },
    }]);
    expect(data.items.find((item) => item.gameId === played.leagueLive.gameId)?.leagueTitle).toContain('leagueLive');
    expect(data.items.find((item) => item.gameId === played.cupLive.gameId)?.tournamentTitle).toContain('cupLive');

    expect((await countRecentPlayedByTeam(prisma, [teamA], new Date('2000-01-01T00:00:00.000Z'))).get(teamA)).toBe(PUBLIC.length);
    expect((await countRecentPlayedByTeam(prisma, [teamA], recentThreeMonthsSince(now))).get(teamA) ?? 0).toBe(0);
  });

  it('팀 선수 기록(GET /teams/:id/player-records): 팀 전적과 같은 공개 규칙을 따르고, 공개 경기만 세며 구분·시즌 필터를 따른다', async () => {
    type PlayerRecords = { players: Array<{ userId: string; appearances: number; goals: number; yellowCards: number }>; hiddenPlayerCount: number; member: unknown };
    const all = (await get(`/teams/${teamA}/player-records`, ownerA).expect(200)).body.data as PlayerRecords;
    expect(all.hiddenPlayerCount).toBe(0);
    expect(all.players).toEqual([expect.objectContaining({ userId: player, appearances: PUBLIC.length, goals: PUBLIC.length, yellowCards: 0 })]);

    // 기록 공개(기본값)인 팀은 비로그인·다른 팀 사람도 같은 순위를 본다(2026-12-19 — 기록 탭 명예의 전당).
    // 참석 순위(`attendance`)도 같은 규칙이고, 내 정보(`member`)만 팀원에게 간다(2026-12-25).
    expect(all.member).toEqual({ viewerUserId: ownerA, viewerRecordHidden: false, viewerAttendanceHidden: true });
    expect(all).toMatchObject({ attendance: [], hiddenAttendeeCount: 0 });
    expect((await get(`/teams/${teamA}/player-records`).expect(200)).body.data).toEqual({ ...all, member: null });
    expect((await get(`/teams/${teamA}/player-records`, ownerB).expect(200)).body.data).toEqual({ ...all, member: null });

    // 기록 공개를 끄면 팀 전적과 같이 활동 팀원만 본다.
    await prisma.v1Team.update({ where: { id: teamA }, data: { recordsVisible: false } });
    try {
      for (const viewer of [undefined, ownerB]) {
        const denied = await get(`/teams/${teamA}/player-records`, viewer).expect(403);
        expect(denied.body.code).toBe('TEAM_RECORDS_HIDDEN');
      }
      await get(`/teams/${teamA}/player-records`, ownerA).expect(200);
    } finally {
      await prisma.v1Team.update({ where: { id: teamA }, data: { recordsVisible: true } });
    }

    // 멤버를 공개하지 않는 팀은 선수 순위가 곧 명단이라 활동 팀원만 본다. 팀 전적(점수)은 그대로 열려 있다.
    await prisma.v1Team.update({ where: { id: teamA }, data: { membersVisible: false } });
    try {
      for (const viewer of [undefined, ownerB]) {
        const denied = await get(`/teams/${teamA}/player-records`, viewer).expect(403);
        expect(denied.body.code).toBe('TEAM_MEMBERS_HIDDEN');
        await get(`/teams/${teamA}/records`, viewer).expect(200);
      }
      await get(`/teams/${teamA}/player-records`, ownerA).expect(200);
    } finally {
      await prisma.v1Team.update({ where: { id: teamA }, data: { membersVisible: true } });
    }

    const league = (await get(`/teams/${teamA}/player-records?type=league`, player).expect(200)).body.data as PlayerRecords;
    expect(league.players[0]).toEqual(expect.objectContaining({ appearances: 1, goals: 1 }));
    // 공개 경기는 모두 2025 년 경기다.
    const season2026 = (await get(`/teams/${teamA}/player-records?season=2026`, player).expect(200)).body.data as PlayerRecords;
    expect(season2026.players).toEqual([]);
  });

  it('개인 기록·공개 프로필: 기록·수상·카드·최근 활동·공개 출전 수는 공개 경기만, 본인 활동 수는 비공개 리그까지', async () => {
    const records = (await get(`/users/${player}/records`).expect(200)).body.data as {
      items: Array<{ gameId: string }>; tournamentAwards: Array<{ tournamentId: string }>;
    };
    expect(sorted(records.items.map((item) => item.gameId))).toEqual(idsOf(played, PUBLIC, 'gameId'));
    expect(records.tournamentAwards.map((award) => award.tournamentId)).toEqual([competitionOf.cupLive.tournamentId]);

    const month = activityMonth(now);
    expect((await countOfficialGameAppearances(prisma, player, month, { publicOnly: true })).total).toBe(PUBLIC.length);
    expect((await countOfficialGameAppearances(prisma, player, month)).total).toBe(LIVE.length);
    // 홈의 이번 달 몫은 마이 활동의 monthly 와 같은 모집단이다 — 공개 경기 3건이 든 달과 비공개 리그 1건만 든 달에서 맞는다.
    for (const [key, expected] of [['leagueLive', PUBLIC.length], ['leaguePrivate', 1]] as const) {
      const playedMonth = activityMonth(PLAYED_AT[key]);
      expect(await countMonthlyOfficialGames(prisma, player, playedMonth)).toBe(expected);
      expect(await countMonthlyOfficialGames(prisma, player, playedMonth)).toBe(
        (await countOfficialGameAppearances(prisma, player, playedMonth)).monthly,
      );
    }
    expect((await loadPlayerCardRecordStats(prisma, player)).appearances).toBe(PUBLIC.length);
    expect(await countOwnerVisibleParticipations(prisma, player)).toBe(PUBLIC.length);
    // 가장 최근 공개 경기는 2025-10-03 친선(확정은 2시간 뒤)이다 — 더 최근인 숨길 경기를 고르면 날짜가 달라진다.
    expect((await findLatestPublicParticipation(prisma, player))?.playedAt.toISOString())
      .toBe(new Date(PLAYED_AT.friendly.getTime() + 2 * 60 * 60_000).toISOString());
  });

  it('공개 경기 화면(GET /games/:id/visibility)과 경기 기록(GET /team-matches/:id/record): 숨길 경기는 404, 운영자는 기록을 그대로 본다', async () => {
    for (const key of KEYS) {
      const expected = PUBLIC.includes(key) ? 200 : 404;
      expect([key, (await get(`/games/${played[key].gameId}/visibility`)).status]).toEqual([key, expected]);
      expect([key, (await get(`/team-matches/${played[key].teamMatchId}/record`)).status]).toEqual([key, expected]);
      expect([key, (await get(`/team-matches/${played[key].teamMatchId}/record`, adminUserId)).status]).toEqual([key, 200]);
    }
  });

  it('공개 일정·상세(GET /tournaments/:id/schedule, /tournaments/:id): 보류·삭제·비공개 리그는 404, 공개 리그는 200 이고 그 경기가 실린다', async () => {
    for (const key of ['leagueLive', 'leagueDeleted', 'leagueHeld', 'leaguePrivate'] as const) {
      const id = competitionOf[key].leagueId!;
      const expected = key === 'leagueLive' ? 200 : 404;
      expect([key, (await get(`/tournaments/${id}/schedule?limit=100`)).status]).toEqual([key, expected]);
      expect([key, (await get(`/tournaments/${id}`)).status]).toEqual([key, expected]);
    }
    const data = (await get(`/tournaments/${competitionOf.leagueLive.leagueId}/schedule?limit=100`).expect(200)).body.data;
    expect(data).toMatchObject({ bracketPublished: true, unscheduled: [] });
    expect(data.items.map((item: { fixtureId: string }) => item.fixtureId)).toEqual(
      expect.arrayContaining([played.leagueLive.teamMatchId, current.leagueLive.teamMatchId]));
  });

  it('공개 대회 선수 기록(GET /tournaments/:id/player-records): 삭제된 대회는 404, 공개 대회는 200', async () => {
    await get(`/tournaments/${competitionOf.cupLive.tournamentId}/player-records`).expect(200);
    await get(`/tournaments/${competitionOf.cupDeleted.tournamentId}/player-records`).expect(404);
  });

  it('팀 일정·내 일정(GET /teams/:id/schedules, /me/schedule): 삭제·보류된 대회·리그 경기의 일정은 빠지고 비공개 리그·친선은 남는다', async () => {
    const ours = new Set(KEYS.flatMap((key) => scheduleIdsOf[key]));
    const expectedTeamA = sorted(await Promise.all(LIVE.map(async (key) =>
      (await prisma.v1TeamSchedule.findFirstOrThrow({ where: { teamMatchId: current[key].teamMatchId, teamId: teamA }, select: { id: true } })).id)));
    const teamList = (await get(`/teams/${teamA}/schedules?limit=100`, ownerA).expect(200)).body.data.items as Array<{ id: string }>;
    expect(sorted(teamList.map((item) => item.id).filter((id) => ours.has(id)))).toEqual(expectedTeamA);
    const mine = (await get('/me/schedule?limit=100', ownerA).expect(200)).body.data.items as Array<{ id: string }>;
    expect(sorted(mine.map((item) => item.id).filter((id) => ours.has(id)))).toEqual(expectedTeamA);
    for (const key of KEYS) {
      for (const scheduleId of scheduleIdsOf[key]) {
        expect([key, await isScheduleOutsideLiveCompetition(prisma, scheduleId)]).toEqual([key, !LIVE.includes(key)]);
      }
    }
  });

  it('경기 알림(전날·킥오프·결과 입력): 삭제·보류된 대회·리그의 경기는 대상에서 빠지고 비공개 리그는 남는다', async () => {
    const ours = new Set(KEYS.map((key) => current[key].teamMatchId));
    const sides = await loadReminderGameSides(prisma, { gte: new Date(now.getTime() - 2 * 60 * 60_000) });
    expect(sorted(new Set(sides.map((side) => side.teamMatchId).filter((id) => ours.has(id))))).toEqual(idsOf(current, LIVE, 'teamMatchId'));
    for (const key of KEYS) {
      expect([key, await isTeamMatchOutsideLiveCompetition(prisma, current[key].teamMatchId)]).toEqual([key, !LIVE.includes(key)]);
    }
  });

  it('홈 다음 경기·위젯: 다가오는 경기·진행 중·지난 결과·일정이 같은 live 기준을 쓴다', async () => {
    const ours = new Set(KEYS.map((key) => current[key].gameId));
    const nextOptions = { startedWithinMs: 3 * 60 * 60_000, includeUntimedTournamentGames: true };
    const upcoming = await app.get(LineupTodoService).listUpcomingForTeams([teamA], now, nextOptions);
    expect(sorted(upcoming.map((game) => game.gameId).filter((id) => ours.has(id)))).toEqual(idsOf(current, LIVE, 'gameId'));
    // 홈 다음 경기 카드가 쓰는 첫 경기 읽기는 같은 live 기준의 목록 첫 경기와 같다.
    const next = await app.get(LineupTodoService).nextUpcomingForTeams([teamA], now, nextOptions);
    expect(next).not.toBeNull();
    expect(next?.gameId).toBe(upcoming[0]?.gameId);

    const widgetGames = await app.get(WidgetService).games(ownerA, 10, now);
    expect(sorted(new Set(widgetGames.items.map((game) => game.gameId).filter((id) => ours.has(id))))).toEqual(idsOf(current, LIVE, 'gameId'));

    const live = await prisma.v1Game.findMany({ where: { AND: [liveGameWhere(now, [teamA]), { id: { in: [...ours] } }] }, select: { id: true } });
    expect(sorted(live.map((row) => row.id))).toEqual(idsOf(current, LIVE, 'gameId'));

    const home = await app.get(WidgetHomeService).home(ownerA, now);
    // live 끝난 경기 중 가장 최근은 비공개 리그(2026-11-17)다 — 그보다 최근인 보류·삭제 경기를 고르면 안 된다.
    expect(home.lastResult?.gameId).toBe(played.leaguePrivate.gameId);
    const liveScheduleIds = new Set(LIVE.flatMap((key) => scheduleIdsOf[key]));
    expect(home.schedules.length).toBeGreaterThan(0);
    for (const item of home.schedules) expect(liveScheduleIds.has(item.scheduleId)).toBe(true);
  });

  it('팀 매치 표면(GET /me/team-matches): 삭제·보류·비공개 리그 경기는 빠지고 공개 리그·친선은 남는다', async () => {
    const res = await get('/me/team-matches?scope=all&limit=50', ownerA).expect(200);
    const found = new Set((res.body.data.items as Array<{ teamMatchId: string }>).map((item) => item.teamMatchId));
    for (const key of ['leagueDeleted', 'leagueHeld', 'leaguePrivate'] as const) {
      expect([key, found.has(played[key].teamMatchId) || found.has(current[key].teamMatchId)]).toEqual([key, false]);
    }
    for (const key of ['leagueLive', 'friendly'] as const) expect([key, found.has(current[key].teamMatchId)]).toEqual([key, true]);
  });
});
