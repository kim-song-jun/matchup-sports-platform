import { Controller, Get, Global, Module, UseGuards } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request = require('supertest');
import { DailyActivityModule, DailyActivityRecorder } from '../metrics/daily-activity.recorder';
import { PrismaService } from '../prisma/prisma.service';
import { ManagedTermsRuntimeService } from '../terms/managed-terms-runtime.service';
import { OptionalV1AuthGuard } from './optional-v1-auth.guard';
import { V1AuthGuard } from './v1-auth.guard';

const activeUser = {
  id: 'user-1',
  email: 'user@teameet.v1',
  accountStatus: 'active',
  onboardingStatus: 'completed',
  phoneVerifiedAt: new Date('2026-07-20T00:00:00.000Z'),
};

function context(userId?: string) {
  const headers: Record<string, string> = userId ? { 'x-v1-user-id': userId } : {};
  return {
    switchToHttp: () => ({
      getRequest: () => ({
        method: 'GET',
        originalUrl: '/api/v1/home',
        url: '/api/v1/home',
        headers,
        header: (name: string) => headers[name.toLowerCase()],
      }),
    }),
  } as never;
}

describe('auth guards record the day\'s activity', () => {
  const prisma = { v1User: { findFirst: jest.fn() } };
  const managedTerms = { signupCompliance: jest.fn().mockResolvedValue({ compliant: true, pendingRequiredDocumentIds: [], nextRoute: null }) };
  const recorder = { record: jest.fn().mockResolvedValue(undefined) };
  const guard = new V1AuthGuard(prisma as never, managedTerms as unknown as ManagedTermsRuntimeService, recorder as unknown as DailyActivityRecorder);
  const optionalGuard = new OptionalV1AuthGuard(prisma as never, recorder as unknown as DailyActivityRecorder);

  beforeEach(() => {
    recorder.record.mockClear();
    prisma.v1User.findFirst.mockResolvedValue(activeUser);
  });

  it('records the member once the required guard lets the request through', async () => {
    await expect(guard.canActivate(context('user-1'))).resolves.toBe(true);
    expect(recorder.record).toHaveBeenCalledWith('user-1');
  });

  it('records nothing for an unauthenticated request or a blocked account', async () => {
    await expect(guard.canActivate(context())).rejects.toMatchObject({ response: { code: 'UNAUTHENTICATED' } });
    prisma.v1User.findFirst.mockResolvedValue({ ...activeUser, accountStatus: 'suspended' });
    await expect(guard.canActivate(context('user-1'))).rejects.toMatchObject({ response: { code: 'PERMISSION_DENIED' } });
    await expect(optionalGuard.canActivate(context('user-1'))).resolves.toBe(true);
    await expect(optionalGuard.canActivate(context())).resolves.toBe(true);

    expect(recorder.record).not.toHaveBeenCalled();
  });

  it('records a signed-in member on an optional-auth page', async () => {
    await expect(optionalGuard.canActivate(context('user-1'))).resolves.toBe(true);
    expect(recorder.record).toHaveBeenCalledWith('user-1');
  });
});

describe('DailyActivityModule wiring', () => {
  const createMany = jest.fn().mockResolvedValue({ count: 1 });
  const prisma = { v1User: { findFirst: jest.fn().mockResolvedValue(activeUser) }, v1UserDailyActivity: { createMany } };

  @Global()
  @Module({ providers: [{ provide: PrismaService, useValue: prisma }], exports: [PrismaService] })
  class FakePrismaModule {}

  @Controller('probe')
  @UseGuards(OptionalV1AuthGuard)
  class ProbeController {
    @Get()
    probe() {
      return { ok: true };
    }
  }

  let app: INestApplication;
  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [FakePrismaModule, DailyActivityModule],
      controllers: [ProbeController],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });
  afterAll(async () => {
    await app.close();
  });

  it('hands the process-wide recorder to a guard declared in any module, so repeat requests write once', async () => {
    await request(app.getHttpServer()).get('/probe').set('x-v1-user-id', 'user-1').expect(200);
    await request(app.getHttpServer()).get('/probe').set('x-v1-user-id', 'user-1').expect(200);
    await request(app.getHttpServer()).get('/probe').expect(200);

    expect(createMany).toHaveBeenCalledTimes(1);
    expect(createMany.mock.calls[0][0]).toMatchObject({ data: [{ userId: 'user-1' }], skipDuplicates: true });
  });
});
