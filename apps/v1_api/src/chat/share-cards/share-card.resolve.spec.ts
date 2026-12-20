import { PrismaService } from '../../prisma/prisma.service';
import { buildPlayerCardForUser, PUBLIC_PLAYER_CARD_USER_WHERE } from '../../profile/player-card-for-user';
import { friendlyTeamMatchWhere } from '../../team-matches/team-match-public-where';
import { hashInviteLinkToken } from '../../teams/team-invite-link-token';
import { ShareCardResolver, ShareTargetRejected } from './share-card.resolve';

jest.mock('../../profile/player-card-for-user', () => ({
  ...jest.requireActual('../../profile/player-card-for-user'),
  buildPlayerCardForUser: jest.fn(),
}));

const ROOM = { teamId: null };
const UUID = '0b8f0c2e-5d3a-4c1e-9a77-2f1d6b3a4c5d';
const OTHER = '1c9a1d3f-6e4b-4d2f-8b88-3a2e7c4b5d6e';
const TOKEN = 'AbCdEfGhIjKlMnOpQrStUvWxYz012345';

type ModelName = 'v1Match' | 'v1TeamMatch' | 'v1Team' | 'v1TeamSchedule' | 'v1TeamMembership' | 'v1Tournament' | 'v1User';

function build(overrides: Partial<Record<ModelName, { findFirst: jest.Mock }>> & { v1TeamInviteLink?: { findUnique: jest.Mock }; extra?: Record<string, unknown> } = {}) {
  const { extra, ...models } = overrides;
  const prisma = {
    v1Match: { findFirst: jest.fn().mockResolvedValue(null) },
    v1TeamMatch: { findFirst: jest.fn().mockResolvedValue(null) },
    v1Team: { findFirst: jest.fn().mockResolvedValue(null) },
    v1TeamSchedule: { findFirst: jest.fn().mockResolvedValue(null) },
    v1TeamMembership: { findFirst: jest.fn().mockResolvedValue(null) },
    v1Tournament: { findFirst: jest.fn().mockResolvedValue(null) },
    v1User: { findFirst: jest.fn().mockResolvedValue(null) },
    v1TeamInviteLink: { findUnique: jest.fn().mockResolvedValue(null) },
    ...models,
    ...extra,
  };
  return { prisma, resolver: new ShareCardResolver(prisma as unknown as PrismaService) };
}
const team = (profile: { logoUrl: string | null; coverImageUrl: string | null } | null) => ({
  id: 't1', name: '번개 FC 010-1234-5678', sport: { code: 'futsal' }, region: { name: '송파구' }, profile,
});

describe('ShareCardResolver', () => {
  it('팀 매치: 못 찾으면(취소·보관·삭제·리그·대회 포함) 존재를 드러내지 않는 문구로 거절한다', async () => {
    const { resolver } = build();

    await expect(resolver.resolve('u', { kind: 'team_match', targetId: 'tm1' }, ROOM)).rejects.toEqual(new ShareTargetRejected('공유할 팀 매치를 찾을 수 없어요.'));
  });

  it('팀 매치: 내 팀 매치 목록의 kind=friendly 와 같은 조건으로만 찾는다', async () => {
    const { prisma, resolver } = build();

    await expect(resolver.resolve('u', { kind: 'team_match', targetId: 'tm1' }, ROOM)).rejects.toBeInstanceOf(ShareTargetRejected);

    expect(prisma.v1TeamMatch.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'tm1', ...friendlyTeamMatchWhere() } }));
  });

  it('팀 매치: 상세와 같은 경로·호스트 팀 이름·목록 이미지로 카드를 만들고 연락처를 가린다', async () => {
    const { resolver } = build({ v1TeamMatch: { findFirst: jest.fn().mockResolvedValue({
      id: 'tm1', title: '친선 010-1234-5678', startAt: new Date('2026-12-27T10:00:00Z'), placeName: '잠실 02-123-4567', imageUrl: '/uploads/full.webp', listImageUrl: '/uploads/list.webp',
      sport: { code: 'futsal' }, hostTeam: { name: '번개 FC' },
    }) } });

    await expect(resolver.resolve('u', { kind: 'team_match', targetId: 'tm1' }, ROOM)).resolves.toEqual({
      v: 2, kind: 'team_match', targetId: 'tm1', route: '/team-matches/tm1', title: '친선 ***-****-****', startAt: '2026-12-27T10:00:00.000Z',
      place: '잠실 ***-****-****', sub: '번개 FC', sportCode: 'futsal', imageUrl: '/uploads/list.webp', avatar: false, source: 'pick',
    });
  });

  it('팀: 못 찾으면(정지·삭제된 팀) 거절한다', async () => {
    const { resolver } = build();

    await expect(resolver.resolve('u', { kind: 'team', targetId: 't1' }, ROOM)).rejects.toEqual(new ShareTargetRejected('공유할 팀을 찾을 수 없어요.'));
  });

  it.each([
    ['커버가 있으면 2:1 커버', { logoUrl: '/uploads/logo.webp', coverImageUrl: '/uploads/cover.webp' }, '/uploads/cover.webp', false],
    ['로고만 있으면 아바타형 로고', { logoUrl: '/uploads/logo.webp', coverImageUrl: null }, '/uploads/logo.webp', true],
    ['같은 출처가 아닌 이미지는 싣지 않음', { logoUrl: 'https://evil.example/l.png', coverImageUrl: null }, null, false],
    ['브라우저가 다른 호스트로 읽는 경로는 싣지 않음', { logoUrl: '/\\evil.example/l.png', coverImageUrl: '/\t/evil.example/c.png' }, null, false],
    ['프로필이 없으면 이미지 없음', null, null, false],
  ])('팀: %s', async (_label, profile, imageUrl, avatar) => {
    const { resolver } = build({ v1Team: { findFirst: jest.fn().mockResolvedValue(team(profile)) } });

    await expect(resolver.resolve('u', { kind: 'team', targetId: 't1' }, ROOM)).resolves.toMatchObject({
      kind: 'team', targetId: 't1', route: '/teams/t1', title: '번개 FC ***-****-****', sub: '송파구', sportCode: 'futsal', imageUrl, avatar, source: 'pick',
    });
  });

  it('검증을 빠져나온 알 수 없는 종류는 어느 조회도 하지 않고 거절한다', async () => {
    const { resolver, prisma } = build();

    await expect(resolver.resolve('u', { kind: 'bogus', targetId: 'x' } as never, ROOM)).rejects.toBeInstanceOf(ShareTargetRejected);
    expect(prisma.v1Match.findFirst).not.toHaveBeenCalled();
    expect(prisma.v1TeamMatch.findFirst).not.toHaveBeenCalled();
    expect(prisma.v1Team.findFirst).not.toHaveBeenCalled();
  });
});

describe('ShareCardResolver.resolveLink', () => {
  const NOW_ISO = '2026-12-27T10:00:00.000Z';
  const rejected = (message = '주소의 대상을 카드로 만들 수 없어요.') => new ShareTargetRejected(message);

  const tournamentRow = (extra: Record<string, unknown> = {}) => ({
    id: UUID, title: '송파 컵 010-1234-5678', kind: 'regular_tournament', status: 'open', scheduledAt: new Date(NOW_ISO), venue: '잠실 02-123-4567',
    registrationDeadlineAt: null, teamCount: 16, maxTeams: null, listImageUrl: '/uploads/list.webp', coverImageUrl: null, sport: { code: 'futsal' }, ...extra,
  });
  const fixtureRow = (extra: Record<string, unknown> = {}) => ({
    id: UUID, leagueId: null, tournamentId: OTHER, status: 'scheduled', startAt: new Date(NOW_ISO), placeName: '잠실 보조구장', sport: { code: 'futsal' },
    hostTeam: { name: '번개 FC' }, approvedApplicantTeam: { name: '천둥 FC' }, tournamentDetails: { displayTitle: '8강 1경기' },
    tournament: { title: '송파 컵', status: 'in_progress', kind: 'regular_tournament', listImageUrl: null, coverImageUrl: '/uploads/cover.webp' }, game: null, ...extra,
  });

  describe('team_schedule', () => {
    it('주소의 팀 id 를 일정 조회 조건에 넣어, 다른 팀의 일정 주소는 없는 일정으로 읽는다', async () => {
      const { resolver, prisma } = build();

      await expect(resolver.resolveLink('u', { kind: 'team_schedule', teamId: OTHER, targetId: UUID }, ROOM)).rejects.toEqual(rejected('공유할 일정을 찾을 수 없어요.'));
      expect(prisma.v1TeamSchedule.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: UUID, teamId: OTHER } }));
    });

    it('고른 일정에는 팀 id 조건이 없다 — 대조군', async () => {
      const { resolver, prisma } = build();

      await expect(resolver.resolve('u', { kind: 'team_schedule', targetId: UUID }, ROOM)).rejects.toBeInstanceOf(ShareTargetRejected);
      expect(prisma.v1TeamSchedule.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: UUID } }));
    });
  });

  describe('team_match 주소', () => {
    it('친선 팀 매치가 있으면 그 카드이고 경기 조회는 하지 않는다', async () => {
      const friendly = { id: UUID, title: '일요일 친선', startAt: null, placeName: null, imageUrl: null, listImageUrl: null, sport: { code: 'futsal' }, hostTeam: null };
      const { resolver, prisma } = build({ v1TeamMatch: { findFirst: jest.fn().mockResolvedValue(friendly) } });

      await expect(resolver.resolveLink('u', { kind: 'team_match', targetId: UUID }, ROOM)).resolves.toMatchObject({ kind: 'team_match', route: `/team-matches/${UUID}`, source: 'link' });
      expect(prisma.v1TeamMatch.findFirst).toHaveBeenCalledTimes(1);
    });

    it('친선이 아니면(대회·리그 경기가 쓰던 주소) 경기 카드로 읽고, 둘 다 없으면 거절한다', async () => {
      const found = build({ v1TeamMatch: { findFirst: jest.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(fixtureRow()) } });

      await expect(found.resolver.resolveLink('u', { kind: 'team_match', targetId: UUID }, ROOM)).resolves.toMatchObject({ kind: 'fixture', targetId: UUID, route: `/tournaments/${OTHER}/matches/${UUID}` });
      await expect(build().resolver.resolveLink('u', { kind: 'team_match', targetId: UUID }, ROOM)).rejects.toEqual(rejected());
    });

    it('고른 팀 매치는 경기로 넘어가지 않는다 — 대회·리그 경기는 「팀 매치」로 고를 수 없다', async () => {
      const { resolver, prisma } = build();

      await expect(resolver.resolve('u', { kind: 'team_match', targetId: UUID }, ROOM)).rejects.toEqual(rejected('공유할 팀 매치를 찾을 수 없어요.'));
      expect(prisma.v1TeamMatch.findFirst).toHaveBeenCalledTimes(1);
    });
  });

  describe('tournament', () => {
    it.each([
      ['대회', 'regular_tournament', `/tournaments/${UUID}`],
      ['리그', 'regular_league', `/league-matches/${UUID}`],
    ])('%s: 연락처를 가리고 종류에 맞는 경로·목록 이미지로 카드를 만든다', async (_label, kind, route) => {
      const { resolver } = build({ v1Tournament: { findFirst: jest.fn().mockResolvedValue(tournamentRow({ kind })) } });

      await expect(resolver.resolveLink('u', { kind: 'tournament', targetId: UUID }, ROOM)).resolves.toEqual({
        v: 2, kind: 'tournament', targetId: UUID, route, title: '송파 컵 ***-****-****', startAt: NOW_ISO, place: '잠실 ***-****-****', sub: null,
        sportCode: 'futsal', imageUrl: '/uploads/list.webp', avatar: false, source: 'link',
      });
    });

    it('공개 대회 상세와 같은 조건(대회 id + 공개 범위·상태)으로만 묻고, 못 열면 거절한다', async () => {
      const { resolver, prisma } = build();

      await expect(resolver.resolveLink('u', { kind: 'tournament', targetId: UUID }, ROOM)).rejects.toEqual(rejected());
      const where = JSON.stringify((prisma.v1Tournament.findFirst.mock.calls[0][0] as { where: unknown }).where);
      expect(where).toContain(UUID);
      expect(where).toContain('"AND"');
    });
  });

  describe('fixture', () => {
    it('참가팀이 보이는 대회는 「A vs B」, 일정·장소·대회 이름·대회 이미지로 카드를 만든다', async () => {
      const { resolver } = build({ v1TeamMatch: { findFirst: jest.fn().mockResolvedValue(fixtureRow()) } });

      await expect(resolver.resolveLink('u', { kind: 'fixture', competitionId: OTHER, targetId: UUID }, ROOM)).resolves.toEqual({
        v: 2, kind: 'fixture', targetId: UUID, route: `/tournaments/${OTHER}/matches/${UUID}`, title: '번개 FC vs 천둥 FC', startAt: NOW_ISO,
        place: '잠실 보조구장', sub: '송파 컵', sportCode: 'futsal', imageUrl: '/uploads/cover.webp', avatar: false, source: 'link',
      });
    });

    it('리그 경기는 리그 경기 화면 경로를 쓴다', async () => {
      const row = fixtureRow({ leagueId: OTHER, tournament: { title: '주말 리그', status: 'in_progress', kind: 'regular_league', listImageUrl: null, coverImageUrl: null } });
      const { resolver } = build({ v1TeamMatch: { findFirst: jest.fn().mockResolvedValue(row) } });

      await expect(resolver.resolveLink('u', { kind: 'fixture', competitionId: OTHER, targetId: UUID }, ROOM)).resolves.toMatchObject({ route: `/league-matches/${OTHER}/fixtures/${UUID}`, title: '번개 FC vs 천둥 FC' });
    });

    it.each([
      ['참가팀을 감추는 대회(모집 중)', { tournament: { title: '송파 컵', status: 'open', kind: 'regular_tournament', listImageUrl: null, coverImageUrl: null } }, '8강 1경기'],
      ['한쪽 팀이 비어 있는 경기', { approvedApplicantTeam: null }, '8강 1경기'],
      ['대회 안내 이름이 없는 경기', { approvedApplicantTeam: null, tournamentDetails: null }, '송파 컵 경기'],
    ])('제목에 팀 이름을 쓰지 않는다: %s', async (_label, extra, title) => {
      const { resolver } = build({ v1TeamMatch: { findFirst: jest.fn().mockResolvedValue(fixtureRow(extra)) } });

      const card = await resolver.resolveLink('u', { kind: 'fixture', competitionId: OTHER, targetId: UUID }, ROOM);

      expect(card.title).toBe(title);
      expect(JSON.stringify(card)).not.toContain('번개');
    });

    it('주소의 대회 id 를 조건에 넣고, 공개 경기 조건(삭제·빈 슬롯·공개 대회·공개 정책)을 함께 건다', async () => {
      const { resolver, prisma } = build();

      await expect(resolver.resolveLink('u', { kind: 'fixture', competitionId: OTHER, targetId: UUID }, ROOM)).rejects.toEqual(rejected());
      const where = (prisma.v1TeamMatch.findFirst.mock.calls[0][0] as { where: { AND: unknown[] } }).where;
      expect(where.AND).toContainEqual({ id: UUID });
      expect(where.AND).toContainEqual({ tournamentId: OTHER });
      const publicPart = JSON.stringify(where.AND[0]);
      expect(publicPart).toContain('"deletedAt":null');
      expect(publicPart).toContain('visibilityPolicy');
    });

    it('/team-matches/:id 주소에서 온 경기는 대회 id 조건이 없다', async () => {
      const { resolver, prisma } = build({ v1TeamMatch: { findFirst: jest.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(null) } });

      await expect(resolver.resolveLink('u', { kind: 'team_match', targetId: UUID }, ROOM)).rejects.toEqual(rejected());
      const second = prisma.v1TeamMatch.findFirst.mock.calls[1][0] as { where: { AND: unknown[] } };
      expect(second.where.AND).toContainEqual({});
      expect(second.where.AND).not.toContainEqual({ tournamentId: OTHER });
    });
  });

  describe('team_invite', () => {
    const NOW = Date.now();
    const link = (extra: Record<string, unknown> = {}, team: Record<string, unknown> = {}) => ({
      id: 'link-1', expiresAt: new Date(NOW + 3 * 86_400_000), revokedAt: null,
      team: {
        id: 'team-1', name: '번개 FC 010-1234-5678', status: 'active', deletedAt: null, sport: { name: '풋살', code: 'futsal' },
        region: { name: '송파구', parent: { name: '서울' } }, profile: { logoUrl: '/uploads/logo.webp' }, ...team,
      },
      ...extra,
    });
    const withLink = (value: unknown) => build({ v1TeamInviteLink: { findUnique: jest.fn().mockResolvedValue(value) } });

    it('쓸 수 있는 링크는 카드가 된다 — targetId 는 링크 id, 토큰은 경로에만 들어간다', async () => {
      const { resolver, prisma } = withLink(link());

      const card = await resolver.resolveLink('u', { kind: 'team_invite', token: TOKEN }, ROOM);

      expect(card).toEqual({
        v: 2, kind: 'team_invite', targetId: 'link-1', route: `/invite/${TOKEN}`, title: '번개 FC ***-****-****', startAt: null, place: null, sub: '송파구',
        sportCode: 'futsal', imageUrl: '/uploads/logo.webp', avatar: true, source: 'link',
      });
      expect(JSON.stringify({ ...card, route: null })).not.toContain(TOKEN);
      expect(prisma.v1TeamInviteLink.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { tokenHash: hashInviteLinkToken(TOKEN) } }));
    });

    it.each([
      ['만료', link({ expiresAt: new Date(NOW - 1000) })],
      ['재발급으로 폐기', link({ revokedAt: new Date(NOW - 1000) })],
      ['해체된 팀', link({}, { status: 'archived' })],
      ['삭제된 팀', link({}, { deletedAt: new Date(NOW - 1000) })],
      ['없는 링크', null],
    ])('카드가 되지 않는다: %s', async (_label, value) => {
      await expect(withLink(value).resolver.resolveLink('u', { kind: 'team_invite', token: TOKEN }, ROOM)).rejects.toEqual(rejected());
    });
  });

  describe('player_card', () => {
    const user = (profile: Record<string, unknown> | null) => ({ id: UUID, profile });
    const buildCard = buildPlayerCardForUser as jest.Mock;

    beforeEach(() => buildCard.mockReset().mockResolvedValue({ overall: 77, appearances: 12, tier: 'silver' }));

    it('보낼 때의 종합 점수·출전 수·등급을 싣고 사진은 같은 출처만 쓴다', async () => {
      const { resolver, prisma } = build({ v1User: { findFirst: jest.fn().mockResolvedValue(user({ nickname: '번개 010-1234-5678', profileImageUrl: '/uploads/me.webp', playerCardShape: 'shield' })) } });

      await expect(resolver.resolveLink('u', { kind: 'player_card', targetId: UUID }, ROOM)).resolves.toEqual({
        v: 2, kind: 'player_card', targetId: UUID, route: `/users/${UUID}/card`, title: '번개 ***-****-****', startAt: null, place: null, sub: null, sportCode: null,
        imageUrl: '/uploads/me.webp', avatar: true, extra: { overall: 77, appearances: 12, tier: 'silver' }, source: 'link',
      });
      expect(buildCard).toHaveBeenCalledWith(prisma, UUID, 'shield');
    });

    it('숨긴 카드·탈퇴·정지 계정은 사용자 조회 조건에서 빠지고, 조회가 비면 기록은 읽지도 않는다', async () => {
      const { resolver, prisma } = build();

      await expect(resolver.resolveLink('u', { kind: 'player_card', targetId: UUID }, ROOM)).rejects.toEqual(rejected());
      expect(prisma.v1User.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: UUID, ...PUBLIC_PLAYER_CARD_USER_WHERE } }));
      expect(buildCard).not.toHaveBeenCalled();
    });

    it('별명이 없으면 「사용자」, 같은 출처가 아닌 사진은 싣지 않는다', async () => {
      const { resolver } = build({ v1User: { findFirst: jest.fn().mockResolvedValue(user({ nickname: null, profileImageUrl: 'https://evil.example/x.png', playerCardShape: null })) } });

      await expect(resolver.resolveLink('u', { kind: 'player_card', targetId: UUID }, ROOM)).resolves.toMatchObject({ title: '사용자', imageUrl: null, avatar: false });
    });
  });

  it('고르는 길(resolve)은 주소 전용 종류를 받지 않는다', async () => {
    const { resolver, prisma } = build();

    for (const kind of ['tournament', 'fixture', 'team_invite', 'player_card']) {
      await expect(resolver.resolve('u', { kind, targetId: UUID } as never, ROOM)).rejects.toEqual(new ShareTargetRejected('공유할 대상을 알 수 없어요.'));
    }
    expect(prisma.v1Tournament.findFirst).not.toHaveBeenCalled();
    expect(prisma.v1User.findFirst).not.toHaveBeenCalled();
    expect(prisma.v1TeamInviteLink.findUnique).not.toHaveBeenCalled();
  });
});
