import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request = require('supertest');
import { PrismaService } from '../../src/prisma/prisma.service';
import { seedLeagueOnTournamentAxis } from '../fixtures/league-on-tournament-axis.fixture';
import { createChatSafetyFixture, chatSafetyIds as ids } from '../fixtures/chat-safety';
import { seedCup, seedFixture, seedInviteLink, seedPlayer, seedTeam, type CompetitionAxis } from '../fixtures/chat-share-link';
import { createV1IntegrationApp } from '../integration/integration-app';

/**
 * Pasting a Teameet address into a message turns it into a card when the sender could open that page. Whether a page
 * opens is a where clause (public competition, published bracket, visibility policy, invite state, hidden player card), so
 * it is measured against PostgreSQL. The message itself stays plain text: only the stored card and what is read later change.
 */
describe('chat share cards from pasted addresses with PostgreSQL', () => {
  let app: INestApplication;
  let cleanup: () => Promise<void>;
  let prisma: PrismaService;
  let axis: CompetitionAxis;
  const previousEnv = { secret: process.env.V1_SESSION_SECRET, frontend: process.env.FRONTEND_URL };
  const roomPath = `/api/v1/chat/rooms/${ids.room}/messages`;
  const id = (suffix: string) => `9a190000-0000-4000-8000-0000000001${suffix}`;
  const awayTeam = id('01');
  const HOME = '심사 준비 QA 풋살팀';

  let cup: string;
  let cupFixture: string;
  let leagueId: string;
  let leagueFixture: string;
  let otherCup: string;

  const http = () => request(app.getHttpServer());
  type Card = {
    kind: string; targetId: string; title: string; route: string; source: string; sub: string | null;
    live: { state: string; collapsed: boolean; capacity: { filled: number; total: number | null } | null; score: unknown; extra: unknown } | null;
    viewer: { code: string } | null;
  };
  type Item = { messageId: string; messageType: string; content: string; shareCard: Card | null };
  /** A team of its own for one invite link: a team holds at most one link that is not revoked. */
  const inviteTeam = (name: string, status?: 'active' | 'archived') =>
    seedTeam(prisma, { sportId: axis.sportId, regionId: axis.regionId, ownerUserId: ids.outsider, name: `${name} ${randomUUID().slice(0, 8)}`, status });
  const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000);
  const post = (userId: string, content: string) => http().post(roomPath).set('x-v1-user-id', userId).send({ content });
  const send = async (content: string, userId = ids.b) => (await post(userId, content).expect(201)).body.data as Item;
  const read = async (userId: string) => (await http().get(`${roomPath}?limit=100`).set('x-v1-user-id', userId).expect(200)).body.data.items as Item[];
  const cardOf = async (messageId: string, userId = ids.c) => (await read(userId)).find((item) => item.messageId === messageId)?.shareCard ?? null;
  const storedCard = async (messageId: string) => (await prisma.v1ChatMessage.findUniqueOrThrow({ where: { id: messageId } })).shareCard;
  /** The chat notification a recipient holds for the room; a newer message rewrites the same row while it is unread. */
  const notificationBody = async (userId: string) =>
    (await prisma.v1Notification.findFirstOrThrow({ where: { recipientUserId: userId, targetType: 'chat', targetId: ids.room }, orderBy: { createdAt: 'desc' } })).body;

  beforeAll(async () => {
    process.env.V1_SESSION_SECRET = 'integration-chat-share-link-secret-0123456789';
    process.env.FRONTEND_URL = 'https://teameet.co.kr';
    ({ app, cleanup } = await createV1IntegrationApp());
    prisma = app.get(PrismaService);
    await createChatSafetyFixture(prisma);
    const home = await prisma.v1Team.findUniqueOrThrow({ where: { id: ids.team } });
    await prisma.v1Team.create({ data: {
      id: awayTeam, sportId: home.sportId, regionId: home.regionId!, ownerUserId: ids.outsider, memberCount: 1, name: '천둥 QA 팀',
      memberships: { create: [{ userId: ids.outsider, role: 'owner' }] },
    } });
    axis = { sportId: home.sportId, regionId: home.regionId!, ownerUserId: ids.a, homeTeamId: ids.team, awayTeamId: awayTeam };

    cup = await seedCup(prisma, axis, { title: '송파 QA 컵' });
    cupFixture = await seedFixture(prisma, axis, { id: cup, league: false }, { title: '컵 1경기', number: 1, displayTitle: '8강 1경기' });
    otherCup = await seedCup(prisma, axis, { title: '다른 QA 컵' });
    const league = await seedLeagueOnTournamentAxis(prisma, { title: '주말 QA 리그', sportId: axis.sportId, regionId: axis.regionId, state: 'active', teamIds: [ids.team, awayTeam], appliedByUserId: ids.a });
    leagueId = league.id;
    leagueFixture = await seedFixture(prisma, axis, { id: leagueId, league: true }, { title: '리그 1경기', number: 1, policy: 'LIVE' });
  });
  afterAll(async () => {
    await cleanup?.();
    for (const [key, value] of [['V1_SESSION_SECRET', previousEnv.secret], ['FRONTEND_URL', previousEnv.frontend]] as const) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  describe('보낼 때 — 열 수 있는 대상은 카드가 되고 메시지는 글 그대로다', () => {
    it('대회·리그 주소(절대 주소와 상대 경로)는 카드로 저장되고 응답 카드는 읽을 때 덧입히는 값이 없는 스냅숏이다', async () => {
      const content = `이번 대회 봐요 https://teameet.co.kr/tournaments/${cup} 신청해요`;
      const tournament = await send(content);

      expect(tournament).toMatchObject({
        messageType: 'text', content,
        shareCard: { kind: 'tournament', targetId: cup, title: '송파 QA 컵', route: `/tournaments/${cup}`, source: 'link', live: null, viewer: null },
      });
      expect(await storedCard(tournament.messageId)).toMatchObject({ v: 2, kind: 'tournament', targetId: cup, source: 'link' });
      expect((await prisma.v1ChatMessage.findUniqueOrThrow({ where: { id: tournament.messageId } })).messageType).toBe('text');

      const league = await send(`/league-matches/${leagueId}`);
      expect(league.shareCard).toMatchObject({ kind: 'tournament', targetId: leagueId, title: '주말 QA 리그', route: `/league-matches/${leagueId}`, source: 'link' });
      expect(await notificationBody(ids.c)).toBe('[대회] 주말 QA 리그');
    });

    it('경기 주소 세 형태가 모두 같은 공개 경기 카드가 되고, 참가팀이 보이는 대회는 팀 이름이 제목이다', async () => {
      const cupMatch = await send(`/tournaments/${cup}/matches/${cupFixture}`);
      const leagueMatch = await send(`/league-matches/${leagueId}/fixtures/${leagueFixture}`);
      const legacy = await send(`/team-matches/${cupFixture}`);

      expect(cupMatch.shareCard).toMatchObject({ kind: 'fixture', targetId: cupFixture, title: `${HOME} vs 천둥 QA 팀`, sub: '송파 QA 컵', route: `/tournaments/${cup}/matches/${cupFixture}`, source: 'link' });
      expect(leagueMatch.shareCard).toMatchObject({ kind: 'fixture', targetId: leagueFixture, route: `/league-matches/${leagueId}/fixtures/${leagueFixture}`, source: 'link' });
      expect(legacy.shareCard).toMatchObject({ kind: 'fixture', targetId: cupFixture });
    });

    it('주소의 대회 id 가 경기의 대회와 다르면 카드가 되지 않는다 — 대조: 맞는 id 는 카드', async () => {
      const wrong = await send(`/tournaments/${otherCup}/matches/${cupFixture}`);
      const wrongLeague = await send(`/league-matches/${leagueId}/fixtures/${cupFixture}`);
      const right = await send(`/tournaments/${cup}/matches/${cupFixture}`);

      expect([wrong.shareCard, wrongLeague.shareCard]).toEqual([null, null]);
      expect(right.shareCard).not.toBeNull();
    });

    it('한 메시지에 주소가 여럿이어도 카드는 첫 번째 하나다', async () => {
      const message = await send(`/tournaments/${cup} 그리고 /teams/${ids.team}`);

      expect(message.shareCard).toMatchObject({ kind: 'tournament', targetId: cup });
    });
  });

  describe('보낼 때 — 열 수 없는 대상은 카드 없이 글로 남고 오류를 내지 않는다', () => {
    let privateCup: string;
    let unpublishedCup: string;
    let draftCup: string;
    let draftLeague: string;
    const targets: Record<string, string> = {};

    beforeAll(async () => {
      privateCup = await seedCup(prisma, axis, { title: '비공개 QA 컵', isPublic: false });
      unpublishedCup = await seedCup(prisma, axis, { title: '대진 미공개 QA 컵', bracketPublishedAt: null });
      draftCup = await seedCup(prisma, axis, { title: '초안 QA 컵', status: 'draft' });
      draftLeague = (await seedLeagueOnTournamentAxis(prisma, { title: '준비 중 QA 리그', sportId: axis.sportId, regionId: axis.regionId, state: 'draft', teamIds: [ids.team, awayTeam], appliedByUserId: ids.a })).id;
      targets.privateFixture = await seedFixture(prisma, axis, { id: privateCup, league: false }, { title: 'p', number: 1 });
      targets.unpublishedFixture = await seedFixture(prisma, axis, { id: unpublishedCup, league: false }, { title: 'u', number: 1 });
      targets.hiddenPolicy = await seedFixture(prisma, axis, { id: cup, league: false }, { title: 'h', number: 2, policy: 'HIDDEN' });
      targets.noPolicy = await seedFixture(prisma, axis, { id: cup, league: false }, { title: 'n', number: 3, policy: null });
      targets.deleted = await seedFixture(prisma, axis, { id: cup, league: false }, { title: 'd', number: 4, deletedAt: new Date() });
      targets.draftLeagueFixture = await seedFixture(prisma, axis, { id: draftLeague, league: true }, { title: 'dl', number: 1 });
    });

    it.each([
      ['비공개 대회', () => `/tournaments/${privateCup}`],
      ['초안 대회', () => `/tournaments/${draftCup}`],
      ['없는 대회', () => `/tournaments/${id('ff')}`],
      ['비공개 대회의 경기', () => `/tournaments/${privateCup}/matches/${targets.privateFixture}`],
      ['대진을 공개하지 않은 대회의 경기', () => `/tournaments/${unpublishedCup}/matches/${targets.unpublishedFixture}`],
      ['공개 정책이 숨김인 경기', () => `/tournaments/${cup}/matches/${targets.hiddenPolicy}`],
      ['공개 정책이 없는 경기', () => `/tournaments/${cup}/matches/${targets.noPolicy}`],
      ['삭제된 경기', () => `/tournaments/${cup}/matches/${targets.deleted}`],
      ['참가팀을 감추는 준비 중 리그의 경기', () => `/league-matches/${draftLeague}/fixtures/${targets.draftLeagueFixture}`],
      ['없는 경기', () => `/tournaments/${cup}/matches/${id('fe')}`],
    ])('%s → 글로만 보내진다', async (_label, path) => {
      const content = `여기 ${path()} 봐요`;

      const message = await send(content);

      expect(message).toMatchObject({ messageType: 'text', content, shareCard: null });
      expect((await prisma.v1ChatMessage.findUniqueOrThrow({ where: { id: message.messageId } })).shareCard).toBeNull();
      expect(await notificationBody(ids.c)).toBe(content);
    });

    it('대조: 같은 모양의 열 수 있는 경기는 카드가 된다', async () => {
      expect((await send(`/tournaments/${cup}/matches/${cupFixture}`)).shareCard).not.toBeNull();
    });
  });

  describe('팀 초대 주소', () => {
    let active: { id: string; token: string };

    beforeAll(async () => {
      active = await seedInviteLink(prisma, { teamId: awayTeam, createdByUserId: ids.outsider });
    });

    it('쓸 수 있는 링크는 카드가 되고 알림·푸시·방 목록 미리보기에는 토큰이 없다', async () => {
      const content = `우리 팀 와요 https://teameet.co.kr/invite/${active.token}`;

      const message = await send(content);

      expect(message).toMatchObject({ messageType: 'text', content, shareCard: { kind: 'team_invite', targetId: active.id, title: '천둥 QA 팀', route: `/invite/${active.token}`, source: 'link' } });
      expect(await notificationBody(ids.c)).toBe('[초대] 천둥 QA 팀');
      const outbox = await prisma.v1OutboxEvent.findMany({ where: { aggregateId: ids.room } });
      expect(JSON.stringify(outbox)).not.toContain(active.token);

      const rooms = await http().get('/api/v1/chat/rooms?roomType=team&limit=50').set('x-v1-user-id', ids.c).expect(200);
      const preview = (rooms.body.data.items as Array<{ roomId: string; lastMessage: { contentPreview: string } | null }>).find((room) => room.roomId === ids.room)?.lastMessage?.contentPreview;
      expect(preview).toContain('/invite/[redacted]');
      expect(preview).not.toContain(active.token);
    });

    const owner = { createdByUserId: ids.outsider };
    // The three ways the product leaves a dead link behind: it expires and nobody reissued (the row stays unrevoked), it expired and was
    // revoked by a later reissue (revoked after its expiry), or a reissue replaced it before it expired (revoked before its expiry).
    it.each([
      ['만료, 재발급 전', async (teamId: string) => seedInviteLink(prisma, { teamId, ...owner, expiresAt: minutesAgo(1) })],
      ['만료 뒤 재발급', async (teamId: string) => {
        const old = await seedInviteLink(prisma, { teamId, ...owner, expiresAt: minutesAgo(120), revokedAt: minutesAgo(60) });
        await seedInviteLink(prisma, { teamId, ...owner });
        return old;
      }],
      ['재발급으로 밀려남', async (teamId: string) => {
        const old = await seedInviteLink(prisma, { teamId, ...owner, revokedAt: minutesAgo(1) });
        await seedInviteLink(prisma, { teamId, ...owner });
        return old;
      }],
    ])('죽은 링크(%s)는 카드가 되지 않고 알림의 토큰은 가려진다', async (label, seed) => {
      const dead = await seed(await inviteTeam(`죽은 링크 ${label}`));

      const message = await send(`https://teameet.co.kr/invite/${dead.token}`);

      expect(message.shareCard).toBeNull();
      expect(await notificationBody(ids.c)).toBe('https://teameet.co.kr/invite/[redacted]');
    });

    it('해체된 팀의 링크는 카드가 되지 않는다', async () => {
      // Dissolving a team revokes its live link in the same transaction.
      const closed = await inviteTeam('해체 QA 팀', 'archived');
      const link = await seedInviteLink(prisma, { teamId: closed, ...owner, revokedAt: minutesAgo(1) });

      expect((await send(`/invite/${link.token}`)).shareCard).toBeNull();
    });
  });

  describe('선수 카드 주소', () => {
    it('공개된 선수 카드는 보낼 때의 수치와 함께 카드가 된다', async () => {
      const player = await seedPlayer(prisma, { nickname: '번개 선수' });

      const message = await send(`/users/${player}/card`);

      expect(message.shareCard).toMatchObject({ kind: 'player_card', targetId: player, title: '번개 선수', route: `/users/${player}/card`, source: 'link' });
      expect(await storedCard(message.messageId)).toMatchObject({ extra: { appearances: 0, tier: 'bronze' } });
    });

    it.each([
      ['카드를 숨긴 사람', () => seedPlayer(prisma, { nickname: '숨김 선수', playerCardHidden: true })],
      ['탈퇴 대기 계정', () => seedPlayer(prisma, { nickname: '탈퇴 선수', accountStatus: 'withdrawal_pending' })],
      ['없는 사용자', async () => id('fd')],
    ])('%s 는 카드가 되지 않는다', async (_label, seed) => {
      const message = await send(`/users/${await seed()}/card`);

      expect(message.shareCard).toBeNull();
    });
  });

  describe('읽을 때 — 지금 상태', () => {
    it('대회: 정원이 다 참 → 자리가 생김 → 종료 → 취소·비공개로 가려진다', async () => {
      const open = await seedCup(prisma, axis, { title: '읽기 QA 컵', status: 'open' });
      await prisma.v1Tournament.update({ where: { id: open }, data: { teamCount: 2 } });
      const message = await send(`/tournaments/${open}`);

      expect(await cardOf(message.messageId)).toMatchObject({ title: '읽기 QA 컵', live: { state: 'closed', collapsed: true, capacity: { filled: 2, total: 2 } } });

      await prisma.v1Tournament.update({ where: { id: open }, data: { teamCount: 8 } });
      expect((await cardOf(message.messageId))?.live).toMatchObject({ state: 'open', collapsed: false, capacity: { filled: 2, total: 8 } });

      await prisma.v1Tournament.update({ where: { id: open }, data: { status: 'completed' } });
      expect((await cardOf(message.messageId))?.live).toMatchObject({ state: 'ended', collapsed: false });

      // A cancelled competition is not on the public pages, so its card is hidden the same way as a private one.
      for (const patch of [{ status: 'cancelled' as const }, { status: 'completed' as const, isPublic: false }]) {
        await prisma.v1Tournament.update({ where: { id: open }, data: patch });
        expect(await cardOf(message.messageId)).toMatchObject({ title: '볼 수 없는 대회', route: '/tournaments', live: { state: 'unavailable', collapsed: true } });
      }
    });

    it('경기: 대회가 접수 중으로 돌아가면 제목에서 팀 이름이 빠지고, 공개 정책이 숨김이 되면 가려진다', async () => {
      const fixtureCup = await seedCup(prisma, axis, { title: '읽기 QA 경기 컵' });
      const target = await seedFixture(prisma, axis, { id: fixtureCup, league: false }, { title: '읽기 경기', number: 1, displayTitle: '8강 2경기' });
      const message = await send(`/tournaments/${fixtureCup}/matches/${target}`);
      expect(await cardOf(message.messageId)).toMatchObject({ title: `${HOME} vs 천둥 QA 팀`, live: { state: 'scheduled', score: null } });

      await prisma.v1Tournament.update({ where: { id: fixtureCup }, data: { status: 'open' } });
      const hidden = await cardOf(message.messageId);
      expect(hidden?.title).toBe('8강 2경기');
      expect(JSON.stringify(hidden)).not.toContain(HOME);

      await prisma.v1Tournament.update({ where: { id: fixtureCup }, data: { status: 'in_progress' } });
      const game = await prisma.v1Game.findUniqueOrThrow({ where: { teamMatchId: target } });
      await prisma.v1GameVisibilityPolicy.update({ where: { gameId: game.id }, data: { mode: 'HIDDEN' } });
      const gone = await cardOf(message.messageId);
      expect(gone).toMatchObject({ title: '볼 수 없는 경기', route: '/tournaments', live: { state: 'unavailable' } });
      expect(JSON.stringify(gone)).not.toContain(HOME);
    });

    it('초대: 쓸 수 있는 동안은 토큰이 든 경로, 폐기·해체 뒤에는 토큰 없는 접힌 카드이고 팀원 칩은 읽는 사람 기준이다', async () => {
      const name = `초대 읽기 QA 팀 ${randomUUID().slice(0, 8)}`;
      const readTeam = await seedTeam(prisma, { sportId: axis.sportId, regionId: axis.regionId, ownerUserId: ids.outsider, name });
      const link = await seedInviteLink(prisma, { teamId: readTeam, createdByUserId: ids.outsider });
      const message = await send(`/invite/${link.token}`);

      expect(await cardOf(message.messageId)).toMatchObject({ title: name, route: `/invite/${link.token}`, viewer: null, live: { state: expect.stringMatching(/^(open|closing_soon)$/), collapsed: false } });
      await prisma.v1TeamMembership.create({ data: { teamId: readTeam, userId: ids.c, role: 'member' } });
      expect((await cardOf(message.messageId))?.viewer).toEqual({ code: 'team_member' });
      expect((await cardOf(message.messageId, ids.a))?.viewer).toBeNull();

      // A reissue revokes the old link and creates the next one.
      await prisma.v1TeamInviteLink.update({ where: { id: link.id }, data: { revokedAt: minutesAgo(1) } });
      await seedInviteLink(prisma, { teamId: readTeam, createdByUserId: ids.outsider });
      const revoked = await cardOf(message.messageId);
      expect(revoked).toMatchObject({ title: name, route: '/teams', live: { state: 'revoked', collapsed: true } });
      expect(JSON.stringify(revoked)).not.toContain(link.token);

      await prisma.v1Team.update({ where: { id: readTeam }, data: { status: 'archived' } });
      const closed = await cardOf(message.messageId);
      expect(closed).toMatchObject({ title: '볼 수 없는 초대', route: '/teams', live: { state: 'unavailable' } });
      expect(JSON.stringify(closed)).not.toContain(name);
      expect(JSON.stringify(closed)).not.toContain(link.token);
    });

    it('선수 카드: 보낼 때의 수치로 열려 있다가 카드를 숨기면 이름·수치 없이 가려진다', async () => {
      const player = await seedPlayer(prisma, { nickname: '읽기 선수' });
      const message = await send(`/users/${player}/card`);

      expect(await cardOf(message.messageId)).toMatchObject({ title: '읽기 선수', live: { state: 'open', collapsed: false, extra: { appearances: 0, tier: 'bronze', expiresAt: null } } });

      await prisma.v1UserProfile.update({ where: { userId: player }, data: { playerCardHidden: true } });
      const hidden = await cardOf(message.messageId);
      expect(hidden).toMatchObject({ title: '볼 수 없는 선수 카드', route: '/home', live: { state: 'unavailable', extra: null } });
      expect(JSON.stringify(hidden)).not.toContain('읽기 선수');
    });

    it('글 그대로의 메시지 본문은 바뀌지 않는다 — 카드가 가려져도 보낸 글은 남는다', async () => {
      const content = `/tournaments/${otherCup}`;
      const message = await send(content);
      await prisma.v1Tournament.update({ where: { id: otherCup }, data: { isPublic: false } });

      const item = (await read(ids.c)).find((row) => row.messageId === message.messageId);

      expect(item).toMatchObject({ content, messageType: 'text', shareCard: { title: '볼 수 없는 대회' } });
    });
  });
});
