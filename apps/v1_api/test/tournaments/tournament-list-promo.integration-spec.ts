import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { PrismaService } from '../../src/prisma/prisma.service';
import { TournamentsReadService } from '../../src/tournaments/tournaments-read.service';
import { createV1IntegrationApp } from '../integration/integration-app';

/**
 * `promo=home|list` 는 공개 목록에 "관리자가 그 자리 홍보를 켰다" 조건 하나만 더한다.
 * 홈·대회 목록이 홍보 대회를 찾으려고 모든 열린 대회를 쪽마다 받던 것을 대신하므로,
 * 결과는 "필터 없이 받은 목록 중 홍보를 켠 것" 과 순서까지 같아야 하고, 숨은 대회는 홍보를 켜도 나오지 않는다.
 */
describe('대회 공개 목록 홍보 필터 DB 계약', () => {
  let app: INestApplication;
  let cleanup: (() => Promise<void>) | undefined;
  let db: PrismaService;
  let read: TournamentsReadService;
  let sportId: string;
  const prefix = randomUUID().slice(0, 8);
  const id = (name: string) => `${prefix}-${name}`;

  type Seed = {
    name: string;
    home: boolean;
    list: boolean;
    status?: 'open' | 'draft' | 'cancelled' | 'in_progress';
    kind?: 'regular_tournament' | 'regular_league';
    isPublic?: boolean;
    deleted?: boolean;
  };
  const seeds: Seed[] = [
    { name: 'home-a', home: true, list: false },
    { name: 'home-b', home: true, list: true },
    { name: 'list-only', home: false, list: true },
    { name: 'plain', home: false, list: false },
    { name: 'home-live', home: true, list: false, status: 'in_progress' },
    { name: 'home-league', home: true, list: false, kind: 'regular_league' },
    // 홍보를 켰어도 공개 목록에 안 나오는 것들
    { name: 'home-private', home: true, list: true, isPublic: false },
    { name: 'home-deleted', home: true, list: true, deleted: true },
    { name: 'home-draft', home: true, list: true, status: 'draft' },
    { name: 'home-cancelled', home: true, list: true, status: 'cancelled' },
  ];

  beforeAll(async () => {
    ({ app, cleanup } = await createV1IntegrationApp());
    db = app.get(PrismaService);
    read = app.get(TournamentsReadService);
    sportId = (await db.v1Sport.create({ data: { code: `list-promo-${prefix}`, name: '풋살' } })).id;
    for (const [index, seed] of seeds.entries()) {
      await db.v1Tournament.create({
        data: {
          id: id(seed.name),
          createdAt: new Date(Date.UTC(2026, 8, 1, 0, index)),
          sportId,
          title: seed.name,
          status: seed.status ?? 'open',
          kind: seed.kind ?? 'regular_tournament',
          scheduledAt: new Date(Date.UTC(2027, 0, 20)),
          isPublic: seed.isPublic ?? true,
          deletedAt: seed.deleted ? new Date() : null,
          teamCount: 8,
          promoHomeEnabled: seed.home,
          promoListEnabled: seed.list,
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
  const names = (res: { items: Array<{ id: string }> }) => res.items.map((item) => item.id.slice(prefix.length + 1));

  it.each([
    ['home', 'promoHomeEnabled'],
    ['list', 'promoListEnabled'],
  ] as const)('promo=%s 는 필터 없이 받은 목록에서 %s 인 것만 남긴 것과 순서까지 같다', async (promo, flag) => {
    for (const filters of [{}, { status: 'open' }, { kind: 'all' }]) {
      const all = await list(filters);
      const expected = all.items.filter((item) => item[flag]).map((item) => item.id);
      const filtered = await list({ ...filters, promo });
      expect(filtered.items.map((item) => item.id)).toEqual(expected);
      expect(filtered.items.length).toBeGreaterThan(0);
    }
  });

  it('홈 홍보 열린 대회는 켠 두 개뿐이고, 비공개·삭제·준비 중·취소는 홍보를 켜도 나오지 않는다', async () => {
    expect(names(await list({ status: 'open', promo: 'home' }))).toEqual(['home-b', 'home-a']);
    expect(names(await list({ status: 'open', promo: 'list' }))).toEqual(['list-only', 'home-b']);
  });

  it('필터가 없으면 홍보를 끈 대회도 그대로 나온다(대조군)', async () => {
    expect(names(await list({ status: 'open' }))).toEqual(['plain', 'list-only', 'home-b', 'home-a']);
  });

  it('리그 표면에서도 같은 조건이다 — 홍보를 켠 공개 리그만', async () => {
    expect(names(await list({ kind: 'league', promo: 'home' }))).toEqual(['home-league']);
    expect(names(await list({ kind: 'league', promo: 'list' }))).toEqual([]);
  });
});
