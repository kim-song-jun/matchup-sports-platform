import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import request = require('supertest');
import { OptionalV1AuthGuard } from '../auth/optional-v1-auth.guard';
import { TransformInterceptor } from '../common/interceptors/transform.interceptor';
import { PrismaService } from '../prisma/prisma.service';
import { TournamentsReadController } from './tournaments-read.controller';
import { TournamentsReadService } from './tournaments-read.service';

describe('TournamentsReadController', () => {
  const tournamentsReadService = {
    list: jest.fn(),
    get: jest.fn(),
    matchDay: jest.fn(),
    matchDates: jest.fn(),
  };

  let controller: TournamentsReadController;

  beforeEach(async () => {
    jest.clearAllMocks();

    const moduleRef = await Test.createTestingModule({
      controllers: [TournamentsReadController],
      providers: [
        { provide: TournamentsReadService, useValue: tournamentsReadService },
        { provide: PrismaService, useValue: {} },
        { provide: OptionalV1AuthGuard, useValue: { canActivate: jest.fn(() => true) } },
      ],
    }).compile();

    controller = moduleRef.get(TournamentsReadController);
  });

  it('uses optional auth for public list/detail reads', () => {
    const guards = Reflect.getMetadata(GUARDS_METADATA, TournamentsReadController) ?? [];

    expect(guards).toContain(OptionalV1AuthGuard);
  });

  it('returns a tournament list without requiring a user argument', async () => {
    tournamentsReadService.list.mockResolvedValue({
      items: [{ id: 'tournament-1', title: 'Public tournament' }],
      pageInfo: { nextCursor: null, hasNext: false },
    });

    await expect(controller.list({ limit: 20 })).resolves.toEqual({
      items: [{ id: 'tournament-1', title: 'Public tournament' }],
      pageInfo: { nextCursor: null, hasNext: false },
    });
    expect(tournamentsReadService.list).toHaveBeenCalledWith({ limit: 20 });
  });

  it('returns tournament detail for an anonymous caller (no user)', async () => {
    tournamentsReadService.get.mockResolvedValue({
      id: 'tournament-1',
      title: 'Public tournament',
    });

    await expect(controller.get('tournament-1', undefined)).resolves.toEqual({
      id: 'tournament-1',
      title: 'Public tournament',
    });
    expect(tournamentsReadService.get).toHaveBeenCalledWith('tournament-1', undefined);
  });

  // 참가팀 공개 정책 통일(fix/v1-publish) — 운영자·스태프 우회는 서비스 계층
  // (tournaments-read.service.spec.ts)에서 실제 정책을 검증한다. 이 컨트롤러
  // 스펙의 관심사는 @CurrentUser()가 뽑아낸 값이 그대로 service.get()에
  // 전달되는지(배선)뿐이다.
  it('forwards the resolved @CurrentUser() to service.get() for the staff-bypass check', async () => {
    const staffUser = {
      id: 'staff-1',
      email: 'staff@teameet.v1',
      accountStatus: 'active' as const,
      onboardingStatus: 'completed' as const,
    };
    tournamentsReadService.get.mockResolvedValue({ id: 'tournament-1', title: 'Public tournament' });

    await controller.get('tournament-1', staffUser);

    expect(tournamentsReadService.get).toHaveBeenCalledWith('tournament-1', staffUser);
  });

  describe('HTTP conditional ETag contract', () => {
    let app: INestApplication;

    beforeEach(async () => {
      const moduleRef = await Test.createTestingModule({
        controllers: [TournamentsReadController],
        providers: [
          { provide: TournamentsReadService, useValue: tournamentsReadService },
          { provide: PrismaService, useValue: {} },
          { provide: OptionalV1AuthGuard, useValue: { canActivate: jest.fn(() => true) } },
        ],
      })
        .overrideGuard(OptionalV1AuthGuard)
        .useValue({ canActivate: () => true })
        .compile();

      app = moduleRef.createNestApplication();
      app.useGlobalInterceptors(new TransformInterceptor());
      await app.init();
    });

    afterEach(async () => {
      await app.close();
    });

    it('returns 200 with ETag, 304 without JSON envelope on matching If-None-Match, and 200 on changed payload', async () => {
      tournamentsReadService.get.mockResolvedValue({ id: 'tournament-1', title: '봄 풋살 대회', updatedAt: '2026-06-01T00:00:00.000Z' });

      const first = await request(app.getHttpServer()).get('/tournaments/tournament-1').expect(200);
      const etag = first.headers['etag'];
      expect(etag).toMatch(/^W\/"[0-9a-f]{24}"$/);
      expect(first.headers['cache-control']).toBe('private, no-cache');
      expect(first.headers['vary']).toContain('Cookie');
      expect(first.headers['vary']).toContain('Authorization');
      expect(first.body).toEqual({
        status: 'success',
        data: { id: 'tournament-1', title: '봄 풋살 대회', updatedAt: '2026-06-01T00:00:00.000Z' },
        timestamp: expect.any(String),
      });

      const notModified = await request(app.getHttpServer())
        .get('/tournaments/tournament-1')
        .set('If-None-Match', etag)
        .expect(304);
      expect(notModified.text).toBe('');
      expect(notModified.headers['etag']).toBe(etag);

      tournamentsReadService.get.mockResolvedValue({ id: 'tournament-1', title: '수정된 대회', updatedAt: '2026-06-02T00:00:00.000Z' });
      const updated = await request(app.getHttpServer())
        .get('/tournaments/tournament-1')
        .set('If-None-Match', etag)
        .expect(200);
      expect(updated.headers['etag']).toMatch(/^W\/"[0-9a-f]{24}"$/);
      expect(updated.headers['etag']).not.toBe(etag);
      expect(updated.body.data.title).toBe('수정된 대회');
    });
  });
});
