import type { INestApplication } from '@nestjs/common';
import request = require('supertest');
import { PrismaService } from '../../src/prisma/prisma.service';
import { ManagedTermsRuntimeService } from '../../src/terms/managed-terms-runtime.service';
import { seedCompetitionConfigVersions } from '../../src/tournaments/competition-config/competition-config-backfill';
import { createV1IntegrationApp } from '../integration/integration-app';

// 교체 횟수는 대회 중에도 조별리그·결선별로 바꿀 수 있고, 이미 시작한 경기는 바꾸기 전 규칙을 지킨다.
const ownerId = '31000000-0000-4000-8000-000000000001';

describe('단계별 교체 규칙', () => {
  let app: INestApplication;
  let cleanup: (() => Promise<void>) | undefined;
  let prisma: PrismaService;
  let sportId: string;

  beforeAll(async () => {
    ({ app, cleanup } = await createV1IntegrationApp());
    prisma = app.get(PrismaService);
    await prisma.v1User.create({ data: { id: ownerId, email: 'substitution-rules@integration.test', onboardingStatus: 'completed' } });
    await prisma.v1AdminUser.create({ data: { userId: ownerId, adminRole: 'owner', status: 'active' } });
    const terms = app.get(ManagedTermsRuntimeService);
    const current = await terms.currentSignupTerms();
    await terms.acceptSignupTerms(ownerId, current.items.filter((item) => item.requirement === 'required').map((item) => item.documentId));
    sportId = (await prisma.v1Sport.upsert({ where: { code: 'soccer' }, update: {}, create: { code: 'soccer', name: '축구' } })).id;
    await seedCompetitionConfigVersions(prisma);
  });

  afterAll(async () => cleanup?.());

  const api = () => request(app.getHttpServer());
  const as = <T extends request.Test>(test: T) => test.set('x-v1-user-id', ownerId);
  const tournament = async (id: string) => (await as(api().get(`/api/v1/admin/tournaments/${id}`)).expect(200)).body.data;

  async function save(id: string, body: Record<string, unknown>) {
    const { updatedAt } = await tournament(id);
    await as(api().patch(`/api/v1/admin/tournaments/${id}/substitution-rules`)).send({ expectedVersion: updatedAt, ...body }).expect(200);
  }

  async function consoleRule(teamMatchId: string) {
    const game = await prisma.v1Game.findUniqueOrThrow({ where: { teamMatchId }, select: { id: true } });
    return (await as(api().get(`/api/v1/games/${game.id}`)).expect(200)).body.data.substitutionPolicy;
  }

  it('대회 중에 바꾼 규칙은 시작 전 경기에만 적용된다', async () => {
    const created = await as(api().post('/api/v1/admin/tournaments'))
      .send({ sportId, title: '단계별 교체', format: 'group_knockout', teamCount: 8, lineupMaxPlayers: 8, substitutionMode: 'limited', maxSubstitutions: 6, maxSubstitutionWindows: 4 })
      .expect(201);
    const id: string = created.body.data.id;
    const fixture = async (name: string, phase: string, fixtureNumber: number) => {
      const groupId = (await as(api().post(`/api/v1/admin/tournaments/${id}/groups`)).send({ name, phase }).expect(201)).body.data.id as string;
      return (await as(api().post(`/api/v1/admin/tournaments/${id}/fixtures`)).send({ groupId, round: name, fixtureNumber }).expect(201)).body.data.id as string;
    };
    const played = await fixture('A조', 'group', 1);
    const waiting = await fixture('B조', 'group', 2);
    const final = await fixture('결승', 'final', 3);
    await prisma.v1Game.update({ where: { teamMatchId: played }, data: { state: 'LIVE' } });

    await save(id, { scope: 'default', rule: { maxSubstitutions: 5, maxSubstitutionWindows: 3, halftimeSubstitutionFree: true } });
    await save(id, { scope: 'knockout', rule: { maxSubstitutions: 7, maxSubstitutionWindows: 5, halftimeSubstitutionFree: false } });

    expect(await consoleRule(played)).toMatchObject({ maxSubstitutions: 6, maxSubstitutionWindows: 4 });
    expect(await consoleRule(waiting)).toMatchObject({ maxSubstitutions: 5, maxSubstitutionWindows: 3, halftimeSubstitutionFree: true });
    expect(await consoleRule(final)).toMatchObject({ maxSubstitutions: 7, maxSubstitutionWindows: 5 });
    expect(await tournament(id)).toMatchObject({
      maxSubstitutions: 5,
      substitutionStageRules: { group: null, knockout: { maxSubstitutions: 7 } },
    });

    // 따로 정한 단계를 지우면 다시 공통 값을 따른다.
    await save(id, { scope: 'knockout' });
    expect(await consoleRule(final)).toMatchObject({ maxSubstitutions: 5 });
    expect(await consoleRule(played)).toMatchObject({ maxSubstitutions: 6 });
  });
});
