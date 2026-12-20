import { PrismaService } from '../../prisma/prisma.service';
import { friendlyTeamMatchWhere } from '../../team-matches/team-match-public-where';
import { ShareCardResolver, ShareTargetRejected } from './share-card.resolve';

const ROOM = { teamId: null };

function build(overrides: Partial<Record<'v1Match' | 'v1TeamMatch' | 'v1Team', { findFirst: jest.Mock }>> = {}) {
  const prisma = {
    v1Match: { findFirst: jest.fn().mockResolvedValue(null) },
    v1TeamMatch: { findFirst: jest.fn().mockResolvedValue(null) },
    v1Team: { findFirst: jest.fn().mockResolvedValue(null) },
    ...overrides,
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
