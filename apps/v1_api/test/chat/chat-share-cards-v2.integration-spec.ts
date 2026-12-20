import type { INestApplication } from '@nestjs/common';
import request = require('supertest');
import { PrismaService } from '../../src/prisma/prisma.service';
import { leagueCompetitionConfigId, seedLeagueOnTournamentAxis } from '../fixtures/league-on-tournament-axis.fixture';
import { createChatSafetyFixture, chatSafetyIds as ids } from '../fixtures/chat-safety';
import { createV1IntegrationApp } from '../integration/integration-app';

/**
 * 공유 카드 v2 — 팀 매치(친선)·팀 카드를 보낼 때의 열람 확인과, 읽을 때 상태·인원·보는 사람 칩을 덧입히는 규칙을 실제 PostgreSQL 로 본다.
 * 공개 조건(`teamMatchPublicWhere`·`publicTeamWhere`)은 where 절이라 가짜 DB 로는 잴 수 없다.
 */
describe('chat share cards v2 with PostgreSQL', () => {
  let app: INestApplication;
  let cleanup: () => Promise<void>;
  let prisma: PrismaService;
  const id = (suffix: string) => `9a190000-0000-4000-8000-0000000000${suffix}`;
  const matchId = id('d1');
  const friendlyOpen = id('d2');
  const friendlyCancelled = id('d3');
  const leagueMatch = id('d4');
  const dissolvedTeam = id('d5');
  const suspendedTeam = id('d6');
  const liveTeam = id('d7');
  const teamRoomPath = `/api/v1/chat/rooms/${ids.room}/messages`;
  const startAt = new Date('2030-01-01T12:00:00Z');

  const http = () => request(app.getHttpServer());
  const send = (userId: string, kind: string, targetId: string) => http().post(teamRoomPath).set('x-v1-user-id', userId).send({ share: { kind, targetId } });
  type Card = { targetId: string; title: string; route: string; live: { state: string; collapsed: boolean; capacity: { filled: number; total: number | null } | null } | null; viewer: { code: string } | null };
  const read = async (userId: string) =>
    (await http().get(teamRoomPath).set('x-v1-user-id', userId).expect(200)).body.data.items as Array<{ content: string; shareCard: Card | null }>;
  const cardOf = async (userId: string, targetId: string) => (await read(userId)).find((item) => item.shareCard?.targetId === targetId)?.shareCard;

  beforeAll(async () => {
    ({ app, cleanup } = await createV1IntegrationApp());
    prisma = app.get(PrismaService);
    await createChatSafetyFixture(prisma);
    const home = await prisma.v1Team.findUniqueOrThrow({ where: { id: ids.team } });
    const common = { sportId: home.sportId, regionId: home.regionId!, ownerUserId: ids.outsider, memberCount: 1 };
    const owner = { memberships: { create: [{ userId: ids.outsider, role: 'owner' as const }] } };
    await prisma.v1Team.create({ data: { id: liveTeam, ...common, name: '번개 QA 팀', ...owner } });
    await prisma.v1Team.create({ data: { id: dissolvedTeam, ...common, name: '해체 QA 팀', status: 'archived', ...owner } });
    await prisma.v1Team.create({ data: { id: suspendedTeam, ...common, name: '정지 QA 팀', status: 'suspended', ...owner } });

    await prisma.v1Match.create({ data: {
      id: matchId, hostUserId: ids.a, sportId: home.sportId, regionId: home.regionId, title: '공유 대상 매치', placeName: '성수 풋살파크', startAt, maxParticipants: 3,
      participants: { create: [{ userId: ids.a, role: 'host' }, { userId: ids.b, role: 'participant' }] },
    } });
    const teamMatch = { sportId: home.sportId, regionId: home.regionId, placeName: '잠실', startAt, hostTeamId: ids.team, createdByUserId: ids.a, platformManaged: false };
    await prisma.v1TeamMatch.create({ data: { id: friendlyOpen, title: '일요일 친선', ...teamMatch } });
    await prisma.v1TeamMatch.create({ data: { id: friendlyCancelled, title: '취소된 친선', ...teamMatch, status: 'cancelled' } });
    const league = await seedLeagueOnTournamentAxis(prisma, { title: '공유 QA 리그', sportId: home.sportId, regionId: home.regionId!, state: 'active', teamIds: [ids.team, liveTeam], appliedByUserId: ids.a });
    await prisma.v1TeamMatch.create({ data: {
      id: leagueMatch, title: '리그 대진', ...teamMatch, approvedApplicantTeamId: liveTeam, status: 'matched',
      competitionConfigVersionId: leagueCompetitionConfigId('futsal'), leagueId: league.id, tournamentId: league.id,
    } });
  });
  afterAll(async () => { await cleanup?.(); });

  describe('보낼 때 — 상세 화면이 여는 대상만', () => {
    it('친선 팀 매치와 팀은 카드로 저장되고 응답 카드는 읽을 때 덧입히는 값이 없는 방 기준 스냅숏이다', async () => {
      const match = await send(ids.b, 'team_match', friendlyOpen).expect(201);
      expect(match.body.data).toMatchObject({
        content: '[팀매치] 일요일 친선',
        shareCard: { kind: 'team_match', targetId: friendlyOpen, title: '일요일 친선', route: `/team-matches/${friendlyOpen}`, place: '잠실', source: 'pick', sport: { code: 'futsal' }, live: null, viewer: null, rsvp: null },
      });
      const team = await send(ids.b, 'team', liveTeam).expect(201);
      expect(team.body.data).toMatchObject({ content: '[팀] 번개 QA 팀', shareCard: { kind: 'team', route: `/teams/${liveTeam}`, live: null } });

      const row = await prisma.v1ChatMessage.findUniqueOrThrow({ where: { id: match.body.data.messageId } });
      expect(row.shareCard).toMatchObject({ v: 2, kind: 'team_match', sportCode: 'futsal', source: 'pick' });
    });

    it('해체된 팀은 보낼 수 있고 정지된 팀·없는 팀은 400 이다', async () => {
      await send(ids.b, 'team', dissolvedTeam).expect(201);
      for (const target of [suspendedTeam, id('ff')]) {
        const res = await send(ids.b, 'team', target).expect(400);
        expect(res.body).toMatchObject({ code: 'VALIDATION_FAILED', message: '공유할 팀을 찾을 수 없어요.', details: { field: 'share' } });
      }
    });

    it('호스트 팀이 정지·삭제된 친선 팀 매치는 보낼 수 없고, 호스트 없이 플랫폼이 연 친선은 보낼 수 있다', async () => {
      const home = await prisma.v1Team.findUniqueOrThrow({ where: { id: ids.team } });
      const base = { sportId: home.sportId, regionId: home.regionId!, ownerUserId: ids.outsider, memberCount: 1 };
      await prisma.v1Team.create({ data: { id: id('e1'), ...base, name: '정지된 호스트 팀', status: 'suspended' } });
      await prisma.v1Team.create({ data: { id: id('e2'), ...base, name: '삭제된 호스트 팀', deletedAt: new Date() } });
      const friendly = { sportId: home.sportId, regionId: home.regionId, placeName: '잠실', startAt, createdByUserId: ids.a };
      await prisma.v1TeamMatch.create({ data: { id: id('e3'), title: '정지 호스트 친선', ...friendly, hostTeamId: id('e1'), platformManaged: false } });
      await prisma.v1TeamMatch.create({ data: { id: id('e4'), title: '삭제 호스트 친선', ...friendly, hostTeamId: id('e2'), platformManaged: false } });
      await prisma.v1TeamMatch.create({ data: { id: id('e5'), title: '플랫폼 친선', ...friendly, hostTeamId: null, platformManaged: true } });

      for (const target of [id('e3'), id('e4')]) {
        const res = await send(ids.b, 'team_match', target).expect(400);
        expect(res.body).toMatchObject({ code: 'VALIDATION_FAILED', message: '공유할 팀 매치를 찾을 수 없어요.', details: { field: 'share' } });
      }
      await send(ids.b, 'team_match', id('e5')).expect(201);
      expect((await cardOf(ids.c, id('e5')))?.live).toMatchObject({ state: 'open' });
    });

    it('이미 보낸 팀 매치 카드는 호스트 팀이 정지되면 읽을 때 가려진다', async () => {
      const home = await prisma.v1Team.findUniqueOrThrow({ where: { id: ids.team } });
      await prisma.v1Team.create({ data: { id: id('e6'), sportId: home.sportId, regionId: home.regionId!, ownerUserId: ids.outsider, memberCount: 1, name: '곧 정지될 호스트 팀' } });
      await prisma.v1TeamMatch.create({ data: {
        id: id('e7'), title: '호스트가 바뀌는 친선', sportId: home.sportId, regionId: home.regionId, placeName: '잠실', startAt, hostTeamId: id('e6'), createdByUserId: ids.a, platformManaged: false,
      } });
      await send(ids.b, 'team_match', id('e7')).expect(201);
      expect((await cardOf(ids.c, id('e7')))?.live).toMatchObject({ state: 'open' });

      await prisma.v1Team.update({ where: { id: id('e6') }, data: { status: 'suspended' } });

      expect(await cardOf(ids.c, id('e7'))).toMatchObject({ title: '볼 수 없는 팀 매치', route: '/team-matches', live: { state: 'unavailable', collapsed: true } });
    });

    it('취소된 팀 매치와 리그·대회 경기는 팀 매치 카드로 보낼 수 없다', async () => {
      const before = await prisma.v1ChatMessage.count({ where: { messageType: 'share' } });
      for (const target of [friendlyCancelled, leagueMatch, id('fe')]) {
        const res = await send(ids.b, 'team_match', target).expect(400);
        expect(res.body).toMatchObject({ code: 'VALIDATION_FAILED', message: '공유할 팀 매치를 찾을 수 없어요.', details: { field: 'share' } });
      }
      expect(await prisma.v1ChatMessage.count({ where: { messageType: 'share' } })).toBe(before);
    });
  });

  describe('읽을 때 — 지금 상태', () => {
    it('매치: 마감 임박 → 정원 참 → 취소 → 삭제로 상태가 바뀌고, 호스트·참가자·무관한 사람 칩이 갈린다', async () => {
      await send(ids.b, 'match', matchId).expect(201);

      expect(await cardOf(ids.c, matchId)).toMatchObject({ live: { state: 'closing_soon', collapsed: false, capacity: { filled: 2, total: 3 } }, viewer: null });
      expect((await cardOf(ids.a, matchId))?.viewer).toEqual({ code: 'host' });
      expect((await cardOf(ids.b, matchId))?.viewer).toEqual({ code: 'participant' });

      await prisma.v1MatchParticipant.create({ data: { matchId, userId: ids.c, role: 'participant' } });
      expect((await cardOf(ids.c, matchId))?.live).toMatchObject({ state: 'closed', collapsed: true, capacity: { filled: 3, total: 3 } });

      await prisma.v1Match.update({ where: { id: matchId }, data: { status: 'cancelled' } });
      expect((await cardOf(ids.c, matchId))?.live).toMatchObject({ state: 'cancelled', collapsed: true });

      await prisma.v1Match.update({ where: { id: matchId }, data: { deletedAt: new Date() } });
      expect(await cardOf(ids.c, matchId)).toMatchObject({ title: '볼 수 없는 매치', route: '/matches', live: { state: 'unavailable', collapsed: true } });
    });

    it('팀 매치: 모집 중 → 상대 확정 → 취소(가려짐)', async () => {
      expect((await cardOf(ids.c, friendlyOpen))?.live).toMatchObject({ state: 'open', collapsed: false });

      await prisma.v1TeamMatch.update({ where: { id: friendlyOpen }, data: { status: 'matched', approvedApplicantTeamId: liveTeam } });
      expect((await cardOf(ids.c, friendlyOpen))?.live).toMatchObject({ state: 'matched' });

      await prisma.v1TeamMatch.update({ where: { id: friendlyOpen }, data: { status: 'cancelled' } });
      expect(await cardOf(ids.c, friendlyOpen)).toMatchObject({ title: '볼 수 없는 팀 매치', route: '/team-matches', live: { state: 'unavailable' } });
    });

    it('팀: 모집 칸 없이 열림 → 해체됨 → 정지되면 가려짐, 팀원 칩은 읽는 사람 기준', async () => {
      expect(await cardOf(ids.c, liveTeam)).toMatchObject({ title: '번개 QA 팀', viewer: null, live: { state: 'open', capacity: { filled: 1, total: null } } });
      await prisma.v1TeamMembership.create({ data: { teamId: liveTeam, userId: ids.c, role: 'manager' } });
      expect((await cardOf(ids.c, liveTeam))?.viewer).toEqual({ code: 'team_operator' });
      expect((await cardOf(ids.b, liveTeam))?.viewer).toBeNull();

      await prisma.v1Team.update({ where: { id: liveTeam }, data: { status: 'archived' } });
      expect((await cardOf(ids.c, liveTeam))?.live).toMatchObject({ state: 'dissolved', collapsed: false });

      await prisma.v1Team.update({ where: { id: liveTeam }, data: { status: 'suspended' } });
      expect(await cardOf(ids.c, liveTeam)).toMatchObject({ title: '볼 수 없는 팀', route: '/teams', live: { state: 'unavailable', collapsed: true } });
    });
  });

  it('v 칸이 없는 옛 행도 읽고, 저장된 제목·장소가 아니라 지금 값을 보인다', async () => {
    const oldMatch = id('d8');
    await prisma.v1Match.create({ data: {
      id: oldMatch, hostUserId: ids.a, sportId: (await prisma.v1Team.findUniqueOrThrow({ where: { id: ids.team } })).sportId, title: '바뀐 제목', placeName: '새 구장', startAt, maxParticipants: 10,
    } });
    await prisma.v1ChatMessage.create({ data: {
      chatRoomId: ids.room, senderUserId: ids.b, messageType: 'share', body: '[매치] 옛 제목', sentAt: new Date('2030-02-01T00:00:00Z'),
      shareCard: { kind: 'match', targetId: oldMatch, title: '옛 제목', startAt: null, place: '옛 구장', sub: null, route: `/matches/${oldMatch}` },
    } });

    const card = await cardOf(ids.c, oldMatch);

    expect(card).toMatchObject({ title: '바뀐 제목', route: `/matches/${oldMatch}`, live: { state: 'open' } });
    expect((await read(ids.c)).find((item) => item.shareCard?.targetId === oldMatch)?.content).toBe('[매치] 바뀐 제목');
  });
});
