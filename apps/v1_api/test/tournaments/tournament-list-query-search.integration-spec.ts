import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { PrismaService } from '../../src/prisma/prisma.service';
import { TournamentsReadService } from '../../src/tournaments/tournaments-read.service';
import { createV1IntegrationApp } from '../integration/integration-app';

/**
 * `query` 는 공개 목록에 "제목 또는 장소에 이 글자가 들어 있다" 조건 하나만 더한다.
 * 통합 검색의 「대회」 묶음이 쓰므로, 비공개·삭제·준비 중·취소 대회와 리그는 이름이 맞아도 나오면 안 된다.
 */
describe('대회 공개 목록 이름 검색 DB 계약', () => {
  let app: INestApplication;
  let cleanup: (() => Promise<void>) | undefined;
  let db: PrismaService;
  let read: TournamentsReadService;
  let sportId: string;
  const prefix = randomUUID().slice(0, 8);
  const id = (name: string) => `${prefix}-${name}`;

  type Seed = {
    name: string;
    title: string;
    venue?: string;
    status?: 'open' | 'draft' | 'cancelled' | 'in_progress';
    kind?: 'regular_tournament' | 'regular_league';
    isPublic?: boolean;
    deleted?: boolean;
  };
  const seeds: Seed[] = [
    { name: 'title-upper', title: 'KUFF 대학왕중왕전', status: 'in_progress' },
    { name: 'title-lower', title: 'kuff 챌린저스' },
    { name: 'venue-only', title: '퀸즈컵', venue: 'Kuff 중앙 풋살 스타디움' },
    { name: 'other-a', title: '한강 오픈', venue: '여의도 공원' },
    { name: 'other-b', title: '수용 리그컵' },
    // 이름이 맞아도 공개 목록에 안 나오는 것들
    { name: 'kuff-private', title: 'KUFF 비공개', isPublic: false },
    { name: 'kuff-deleted', title: 'KUFF 삭제', deleted: true },
    { name: 'kuff-draft', title: 'KUFF 준비 중', status: 'draft' },
    { name: 'kuff-cancelled', title: 'KUFF 취소', status: 'cancelled' },
    { name: 'kuff-league', title: 'KUFF 리그', kind: 'regular_league' },
    // 검색어 속 LIKE 기호는 글자 그대로다
    { name: 'pct', title: '100% 대회' },
    { name: 'pct-miss', title: '1000 대회' },
    { name: 'underscore', title: 'A_B 컵' },
    { name: 'underscore-miss', title: 'AXB 컵' },
    { name: 'backslash', title: String.raw`C\D 컵` },
    { name: 'backslash-miss', title: 'CD 컵' },
  ];

  beforeAll(async () => {
    ({ app, cleanup } = await createV1IntegrationApp());
    db = app.get(PrismaService);
    read = app.get(TournamentsReadService);
    sportId = (await db.v1Sport.create({ data: { code: `list-query-${prefix}`, name: '풋살' } })).id;
    for (const [index, seed] of seeds.entries()) {
      await db.v1Tournament.create({
        data: {
          id: id(seed.name),
          createdAt: new Date(Date.UTC(2026, 8, 1, 0, index)),
          sportId,
          title: seed.title,
          venue: seed.venue ?? null,
          status: seed.status ?? 'open',
          kind: seed.kind ?? 'regular_tournament',
          scheduledAt: new Date(Date.UTC(2027, 0, 20)),
          isPublic: seed.isPublic ?? true,
          deletedAt: seed.deleted ? new Date() : null,
          teamCount: 8,
        },
      });
    }
  });

  afterAll(async () => {
    await db.v1Tournament.deleteMany({ where: { sportId } });
    await db.v1Sport.delete({ where: { id: sportId } });
    await cleanup?.();
  });

  const list = (query: Record<string, unknown>) => read.list({ sportId, limit: 50, ...query } as never);
  const names = async (query: Record<string, unknown>) =>
    (await list(query)).items.map((item) => item.id.slice(prefix.length + 1)).sort();

  it('제목이나 장소에 글자가 들어 있으면 대소문자와 상관없이 나온다', async () => {
    expect(await names({ query: 'kuff' })).toEqual(['title-lower', 'title-upper', 'venue-only']);
    expect(await names({ query: 'KUFF 대학' })).toEqual(['title-upper']);
    expect(await names({ query: '여의도' })).toEqual(['other-a']);
  });

  it('비공개·삭제·준비 중·취소 대회와 리그는 이름이 맞아도 나오지 않는다', async () => {
    const found = await names({ query: 'KUFF' });
    for (const hidden of ['kuff-private', 'kuff-deleted', 'kuff-draft', 'kuff-cancelled', 'kuff-league']) {
      expect(found).not.toContain(hidden);
    }
    expect(await names({ query: 'KUFF', kind: 'league' })).toEqual(['kuff-league']);
  });

  it('상태 필터와 함께 쓰면 두 조건을 모두 만족하는 것만 나온다', async () => {
    expect(await names({ query: 'kuff', stage: 'ongoing' })).toEqual(['title-upper']);
    expect(await names({ query: 'kuff', stage: 'recruiting' })).toEqual(['title-lower', 'venue-only']);
  });

  it('%, _, \\ 는 글자 그대로 찾는다', async () => {
    expect(await names({ query: '100%' })).toEqual(['pct']);
    expect(await names({ query: 'A_B' })).toEqual(['underscore']);
    expect(await names({ query: String.raw`C\D` })).toEqual(['backslash']);
  });

  it('앞뒤 공백은 무시하고, 공백뿐이면 거르지 않는다', async () => {
    expect(await names({ query: '  kuff  ' })).toEqual(await names({ query: 'kuff' }));
    expect(await names({ query: '   ' })).toEqual(await names({}));
  });

  it('맞는 것이 없으면 빈 목록이다', async () => {
    expect(await names({ query: '존재하지않는대회이름' })).toEqual([]);
  });

  it('총 건수도 같은 조건으로 센다', async () => {
    const res = await list({ query: 'kuff', withTotal: 'true', limit: 1 });
    expect(res.items).toHaveLength(1);
    expect(res.pageInfo).toMatchObject({ hasNext: true, total: 3 });
  });
});
