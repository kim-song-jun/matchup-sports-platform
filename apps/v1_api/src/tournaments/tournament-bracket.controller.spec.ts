import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request = require('supertest');
import { V1AuthGuard } from '../auth/v1-auth.guard';
import type { V1AuthUser } from '../auth/v1-auth-user';
import { AdminContextService } from '../common/admin-context.service';
import { TransformInterceptor } from '../common/interceptors/transform.interceptor';
import { PrismaService } from '../prisma/prisma.service';
import { LeagueFixtureGeneratorService } from './league-fixture-generator.service';
import { StageLegacyMutationGuard } from './stages/stage-legacy-mutation.guard';
import { TournamentBracketController } from './tournament-bracket.controller';
import { TournamentBracketService } from './tournament-bracket.service';

const adminUser: V1AuthUser = {
  id: 'admin-1',
  email: 'admin@teameet.v1',
  accountStatus: 'active',
  onboardingStatus: 'completed',
};

describe('TournamentBracketController', () => {
  const bracketService = {
    getBracket: jest.fn(),
  };

  let controller: TournamentBracketController;
  let app: INestApplication;

  beforeEach(async () => {
    jest.clearAllMocks();

    const moduleRef = await Test.createTestingModule({
      controllers: [TournamentBracketController],
      providers: [
        { provide: TournamentBracketService, useValue: bracketService },
        { provide: LeagueFixtureGeneratorService, useValue: {} },
        { provide: PrismaService, useValue: {} },
        { provide: AdminContextService, useValue: {} },
      ],
    })
      .overrideGuard(V1AuthGuard)
      .useValue({
        canActivate: (ctx: { switchToHttp: () => { getRequest: () => Record<string, unknown> } }) => {
          ctx.switchToHttp().getRequest().v1User = adminUser;
          return true;
        },
      })
      .overrideGuard(StageLegacyMutationGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = moduleRef.get(TournamentBracketController);
    app = moduleRef.createNestApplication();
    app.useGlobalInterceptors(new TransformInterceptor());
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it('supports direct controller invocation without req/res args', async () => {
    const payload = { groups: [], fixtures: [], standings: [], slots: [] };
    bracketService.getBracket.mockResolvedValue(payload);

    await expect(controller.getBracket(adminUser, 'tournament-1')).resolves.toEqual(payload);
    expect(bracketService.getBracket).toHaveBeenCalledWith(adminUser, 'tournament-1');
  });

  it('returns 200 with weak ETag, 304 without JSON envelope on matching If-None-Match, and 200 when bracket changes', async () => {
    bracketService.getBracket.mockResolvedValue({
      groups: [{ id: 'g1', name: 'A조' }],
      fixtures: [{ id: 'f1', homeScore: null }],
      standings: [],
      slots: [],
    });

    const first = await request(app.getHttpServer())
      .get('/admin/tournaments/tournament-1/bracket')
      .expect(200);
    const etag = first.headers['etag'];
    expect(etag).toMatch(/^W\/"[0-9a-f]{24}"$/);
    expect(first.headers['cache-control']).toBe('private, no-cache');
    expect(first.headers['vary']).toContain('Cookie');
    expect(first.headers['vary']).toContain('Authorization');
    expect(first.body).toEqual({
      status: 'success',
      data: {
        groups: [{ id: 'g1', name: 'A조' }],
        fixtures: [{ id: 'f1', homeScore: null }],
        standings: [],
        slots: [],
      },
      timestamp: expect.any(String),
    });

    const notModified = await request(app.getHttpServer())
      .get('/admin/tournaments/tournament-1/bracket')
      .set('If-None-Match', etag)
      .expect(304);
    expect(notModified.text).toBe('');
    expect(notModified.headers['etag']).toBe(etag);

    bracketService.getBracket.mockResolvedValue({
      groups: [{ id: 'g1', name: 'A조' }],
      fixtures: [{ id: 'f1', homeScore: 2 }],
      standings: [],
      slots: [],
    });
    const changed = await request(app.getHttpServer())
      .get('/admin/tournaments/tournament-1/bracket')
      .set('If-None-Match', etag)
      .expect(200);
    expect(changed.headers['etag']).not.toBe(etag);
    expect(changed.body.data.fixtures[0].homeScore).toBe(2);
  });
});
