import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request = require('supertest');
import { OptionalV1AuthGuard } from '../../auth/optional-v1-auth.guard';
import { TransformInterceptor } from '../../common/interceptors/transform.interceptor';
import {
  computeScheduleWeakEtag,
  PublicTournamentRecordsController,
} from './public-tournament-records.controller';
import { PublicTournamentRecordsService } from './public-tournament-records.service';

describe('PublicTournamentRecordsController', () => {
  const tournamentRecords = {
    getSchedule: jest.fn(),
    getPlayerRecords: jest.fn(),
    getMatch: jest.fn(),
  };

  let controller: PublicTournamentRecordsController;
  let app: INestApplication;

  beforeEach(async () => {
    jest.clearAllMocks();

    const moduleRef = await Test.createTestingModule({
      controllers: [PublicTournamentRecordsController],
      providers: [{ provide: PublicTournamentRecordsService, useValue: tournamentRecords }],
    })
      .overrideGuard(OptionalV1AuthGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = moduleRef.get(PublicTournamentRecordsController);
    app = moduleRef.createNestApplication();
    app.useGlobalInterceptors(new TransformInterceptor());
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  const makeSchedulePayload = (overrides: {
    serverNowMs?: number;
    elapsedMs?: number;
    isPaused?: boolean;
    homeScore?: number;
    awayFouls?: number;
  } = {}) => ({
    tournamentId: 'tour-1',
    tournamentTitle: '서울컵',
    bracketPublished: true,
    serverNowMs: overrides.serverNowMs ?? 1_700_000_000_000,
    items: [
      {
        fixtureId: 'fx-1',
        status: 'live',
        score: { home: overrides.homeScore ?? 2, away: 1, penalties: null },
        teamFouls: { periodNumber: 2, threshold: 5, home: 1, away: overrides.awayFouls ?? 3 },
        clock: {
          periodNumber: 2,
          elapsedMs: overrides.elapsedMs ?? 600_000,
          isPaused: overrides.isPaused ?? false,
        },
      },
    ],
    unscheduled: [],
    standings: [],
    nextCursor: null,
  });

  it('supports direct controller invocation without req/res args', async () => {
    const payload = makeSchedulePayload();
    tournamentRecords.getSchedule.mockResolvedValue(payload);

    await expect(controller.getSchedule('tour-1', {}, undefined)).resolves.toEqual(payload);
  });

  it('normalizes running clocks so consecutive polls yield the same weak ETag and 304 Not Modified until events, pauses, or clock adjustments occur', async () => {
    const base = makeSchedulePayload({ serverNowMs: 1_700_000_000_000, elapsedMs: 600_000 });
    tournamentRecords.getSchedule.mockResolvedValue(base);

    const first = await request(app.getHttpServer())
      .get('/tournaments/tour-1/schedule')
      .expect(200);
    const etag = first.headers['etag'];
    expect(etag).toMatch(/^W\/"[0-9a-f]{24}"$/);
    expect(first.headers['cache-control']).toBe('private, no-cache');
    expect(first.headers['vary']).toContain('Cookie');
    expect(first.headers['vary']).toContain('Authorization');
    expect(first.body.data.serverNowMs).toBe(1_700_000_000_000);

    // 2 seconds later while the live clock runs identically (+2_000 serverNowMs, +2_000 elapsedMs)
    const twoSecondsLater = makeSchedulePayload({
      serverNowMs: 1_700_000_002_000,
      elapsedMs: 602_000,
    });
    expect(computeScheduleWeakEtag(twoSecondsLater)).toBe(etag);
    tournamentRecords.getSchedule.mockResolvedValue(twoSecondsLater);

    const notModified = await request(app.getHttpServer())
      .get('/tournaments/tour-1/schedule')
      .set('If-None-Match', etag)
      .expect(304);
    expect(notModified.text).toBe('');
    expect(notModified.headers['etag']).toBe(etag);

    // Pause toggle busts ETag
    tournamentRecords.getSchedule.mockResolvedValue(
      makeSchedulePayload({ serverNowMs: 1_700_000_004_000, elapsedMs: 603_500, isPaused: true }),
    );
    const paused = await request(app.getHttpServer())
      .get('/tournaments/tour-1/schedule')
      .set('If-None-Match', etag)
      .expect(200);
    const pausedEtag = paused.headers['etag'];
    expect(pausedEtag).not.toBe(etag);

    // Clock adjustment (effectiveAnchorMs shift) busts ETag
    tournamentRecords.getSchedule.mockResolvedValue(
      makeSchedulePayload({ serverNowMs: 1_700_000_006_000, elapsedMs: 590_000, isPaused: false }),
    );
    const adjusted = await request(app.getHttpServer())
      .get('/tournaments/tour-1/schedule')
      .set('If-None-Match', pausedEtag)
      .expect(200);
    const adjustedEtag = adjusted.headers['etag'];
    expect(adjustedEtag).not.toBe(pausedEtag);

    // Score or team foul change busts ETag
    tournamentRecords.getSchedule.mockResolvedValue(
      makeSchedulePayload({
        serverNowMs: 1_700_000_008_000,
        elapsedMs: 592_000,
        homeScore: 3,
        awayFouls: 4,
      }),
    );
    const scored = await request(app.getHttpServer())
      .get('/tournaments/tour-1/schedule')
      .set('If-None-Match', adjustedEtag)
      .expect(200);
    expect(scored.headers['etag']).not.toBe(adjustedEtag);
    expect(scored.body.data.items[0].score.home).toBe(3);
  });
});
