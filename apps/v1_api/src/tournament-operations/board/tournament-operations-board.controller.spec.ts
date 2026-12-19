import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request = require('supertest');
import { V1AuthGuard } from '../../auth/v1-auth.guard';
import { TransformInterceptor } from '../../common/interceptors/transform.interceptor';
import { PrismaService } from '../../prisma/prisma.service';
import { TournamentStaffAccessService, type TournamentStaffPrincipal } from '../../tournaments/staff/tournament-staff-access.service';
import { TournamentStaffGuard, type TournamentStaffRequest } from '../../tournaments/staff/tournament-staff.guard';
import { TournamentOperationsBoardController } from './tournament-operations-board.controller';
import { TournamentOperationsBoardService } from './tournament-operations-board.service';

const TOURNAMENT_ID = '00000000-0000-4000-8000-000000000001';

const staffPrincipal: TournamentStaffPrincipal = {
  userId: 'staff-1',
  role: 'tournament_director',
  tournamentId: TOURNAMENT_ID,
  fixtureId: null,
  fieldOrCourtId: null,
  authorizationSubject: 'assignment:a1@0',
  assignmentId: 'a1',
  assignmentVersion: 0,
  expiresAt: null,
};

describe('TournamentOperationsBoardController', () => {
  const boardService = {
    list: jest.fn(),
  };

  let controller: TournamentOperationsBoardController;
  let app: INestApplication;

  beforeEach(async () => {
    jest.clearAllMocks();

    const moduleRef = await Test.createTestingModule({
      controllers: [TournamentOperationsBoardController],
      providers: [
        { provide: TournamentOperationsBoardService, useValue: boardService },
        { provide: PrismaService, useValue: {} },
        { provide: TournamentStaffAccessService, useValue: {} },
      ],
    })
      .overrideGuard(V1AuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(TournamentStaffGuard)
      .useValue({
        canActivate: (ctx: { switchToHttp: () => { getRequest: () => TournamentStaffRequest } }) => {
          ctx.switchToHttp().getRequest().tournamentStaff = staffPrincipal;
          return true;
        },
      })
      .compile();

    controller = moduleRef.get(TournamentOperationsBoardController);
    app = moduleRef.createNestApplication();
    app.useGlobalInterceptors(new TransformInterceptor());
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it('supports direct invocation without response object', async () => {
    const snapshot = { items: [], nextCursor: null, watermark: 'wm-1', liveWarnings: [] };
    boardService.list.mockResolvedValue(snapshot);

    const result = await controller.list(
      TOURNAMENT_ID,
      { limit: 20 },
      { tournamentStaff: staffPrincipal } as unknown as TournamentStaffRequest,
    );

    expect(result).toEqual(snapshot);
    expect(boardService.list).toHaveBeenCalledWith(TOURNAMENT_ID, { limit: 20 }, undefined, staffPrincipal);
  });

  it('returns 200 with ETag, 304 on identical consecutive polls, and busts ETag when watermark, items, or liveWarnings change', async () => {
    const baseSnapshot = {
      items: [{ fixtureId: 'fx-1', stableRevision: 'rev-1', warnings: [] }],
      nextCursor: null,
      watermark: 'wm-1',
      liveWarnings: [{ fixtureId: 'fx-1', warnings: [] }],
    };
    boardService.list.mockResolvedValue(baseSnapshot);

    const first = await request(app.getHttpServer())
      .get(`/tournament-ops/tournaments/${TOURNAMENT_ID}/operations`)
      .expect(200);
    const etag = first.headers['etag'];
    expect(etag).toMatch(/^W\/"[0-9a-f]{24}"$/);
    expect(first.headers['cache-control']).toBe('private, no-cache');
    expect(first.headers['vary']).toContain('Cookie');
    expect(first.headers['vary']).toContain('Authorization');
    expect(first.body).toEqual({
      status: 'success',
      data: baseSnapshot,
      timestamp: expect.any(String),
    });

    const poll304 = await request(app.getHttpServer())
      .get(`/tournament-ops/tournaments/${TOURNAMENT_ID}/operations`)
      .set('If-None-Match', etag)
      .expect(304);
    expect(poll304.text).toBe('');

    // 1. liveWarnings change busts ETag even if watermark/items are unchanged
    boardService.list.mockResolvedValue({
      ...baseSnapshot,
      liveWarnings: [{ fixtureId: 'fx-1', warnings: ['LINEUP_NOT_SUBMITTED'] }],
    });
    const afterLiveWarning = await request(app.getHttpServer())
      .get(`/tournament-ops/tournaments/${TOURNAMENT_ID}/operations`)
      .set('If-None-Match', etag)
      .expect(200);
    expect(afterLiveWarning.headers['etag']).not.toBe(etag);

    // 2. watermark change busts ETag
    boardService.list.mockResolvedValue({
      ...baseSnapshot,
      watermark: 'wm-2',
    });
    const afterWatermark = await request(app.getHttpServer())
      .get(`/tournament-ops/tournaments/${TOURNAMENT_ID}/operations`)
      .set('If-None-Match', etag)
      .expect(200);
    expect(afterWatermark.headers['etag']).not.toBe(etag);

    // 3. items change busts ETag
    boardService.list.mockResolvedValue({
      ...baseSnapshot,
      items: [{ fixtureId: 'fx-1', stableRevision: 'rev-2', warnings: ['NO_FIELD_ASSIGNED'] }],
    });
    const afterItems = await request(app.getHttpServer())
      .get(`/tournament-ops/tournaments/${TOURNAMENT_ID}/operations`)
      .set('If-None-Match', etag)
      .expect(200);
    expect(afterItems.headers['etag']).not.toBe(etag);
  });
});
