import { Test } from '@nestjs/testing';
import type { V1OnboardingStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { OnboardingService } from './onboarding.service';

const userId = '00000000-0000-4000-8000-000000000001';

const blockedStatuses = [
  {
    status: 'social_terms_required',
    requiredRoute: '/terms?mode=social',
  },
  {
    status: 'social_profile_required',
    requiredRoute: '/signup/social',
  },
] as const;

const normalStatuses = [
  'not_started',
  'terms_done',
  'signup_done',
  'sport_done',
  'level_done',
  'region_done',
  'completed',
  'deferred',
] as const satisfies readonly V1OnboardingStatus[];

type MutationCase = {
  readonly mutation: string;
  readonly invoke: (service: OnboardingService) => Promise<unknown>;
};

const mutationCases = [
  {
    mutation: 'PATCH /onboarding/preferences',
    invoke: (service) => service.updatePreferences(userId, {
      sports: [],
      regions: [],
      currentStep: 'sport',
    }),
  },
  {
    mutation: 'POST /onboarding/complete',
    invoke: (service) => service.complete(userId),
  },
  {
    mutation: 'POST /onboarding/defer',
    invoke: (service) => service.defer(userId, 'later'),
  },
] as const satisfies readonly MutationCase[];

const blockedMutationCases = blockedStatuses.flatMap((statusCase) =>
  mutationCases.map((mutationCase) => ({ ...statusCase, ...mutationCase })),
);

async function createHarness(onboardingStatus: V1OnboardingStatus) {
  const transactionClient = {
    v1UserSportPreference: {
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      createMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    v1UserRegion: {
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      createMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    v1User: {
      findUniqueOrThrow: jest.fn().mockResolvedValue({ onboardingStatus }),
      update: jest.fn().mockResolvedValue({ id: userId }),
    },
    v1UserOnboardingProgress: {
      findUnique: jest.fn().mockResolvedValue(null),
      upsert: jest.fn().mockResolvedValue({ userId }),
    },
    v1StatusChangeLog: {
      create: jest.fn().mockResolvedValue({ id: 'status-log-1' }),
    },
  };
  const userSnapshot = {
    id: userId,
    accountStatus: 'active',
    onboardingStatus,
    onboardingProgress: { currentStep: 'confirm' },
    sportPreferences: [
      {
        isPrimary: true,
        sport: { id: 'sport-1', name: '축구' },
        sportLevel: { id: 'level-1', name: '중급' },
      },
    ],
    regions: [],
    profile: { nickname: '테스트사용자' },
    termsConsents: [{ id: 'terms-consent-1' }],
  };
  const transaction = jest.fn(
    async (callback: (tx: typeof transactionClient) => Promise<unknown>) =>
      callback(transactionClient),
  );
  const prisma = {
    v1User: {
      findUnique: jest
        .fn()
        .mockResolvedValueOnce({ accountStatus: 'active', onboardingStatus })
        .mockResolvedValue(userSnapshot),
    },
    v1Sport: {
      findFirst: jest.fn(),
    },
    v1SportLevel: {
      findFirst: jest.fn(),
    },
    v1Region: {
      count: jest.fn(),
    },
    $transaction: transaction,
  };
  const moduleRef = await Test.createTestingModule({
    providers: [
      OnboardingService,
      { provide: PrismaService, useValue: prisma },
    ],
  }).compile();

  return {
    moduleRef,
    service: moduleRef.get(OnboardingService),
    transaction,
    progress: transactionClient.v1UserOnboardingProgress,
    writeMocks: [
      transactionClient.v1UserSportPreference.deleteMany,
      transactionClient.v1UserSportPreference.createMany,
      transactionClient.v1UserRegion.deleteMany,
      transactionClient.v1UserRegion.createMany,
      transactionClient.v1User.update,
      transactionClient.v1UserOnboardingProgress.upsert,
      transactionClient.v1StatusChangeLog.create,
    ],
  };
}

describe('OnboardingService required social signup barrier', () => {
  it.each(blockedMutationCases)(
    'rejects $mutation for $status before writes',
    async ({ status, requiredRoute, invoke }) => {
      // Given
      const { moduleRef, service, transaction, writeMocks } = await createHarness(status);

      // When / Then
      try {
        await expect(invoke(service)).rejects.toMatchObject({
          status: 409,
          response: {
            code: 'ONBOARDING_STEP_REQUIRED',
            message: '가입에 필요한 단계를 먼저 마쳐 주세요.',
            details: { requiredRoute },
          },
        });
        expect(transaction).not.toHaveBeenCalled();
        for (const writeMock of writeMocks) {
          expect(writeMock).not.toHaveBeenCalled();
        }
      } finally {
        await moduleRef.close();
      }
    },
  );

  it.each(normalStatuses)(
    'keeps onboarding mutations available for $status',
    async (status) => {
      // Given
      const { moduleRef, service, transaction } = await createHarness(status);

      // When
      try {
        const result = await service.defer(userId, 'later');

        // Then
        expect(result.status).toBe(status === 'completed' ? 'completed' : 'deferred');
        expect(transaction).toHaveBeenCalledTimes(1);
      } finally {
        await moduleRef.close();
      }
    },
  );
});

describe('OnboardingService with the profile gate still closed (social_profile_deferred)', () => {
  it('saves preferences without writing onboardingStatus or a status-change log', async () => {
    const { moduleRef, service, writeMocks } = await createHarness('social_profile_deferred');
    const [, , , , userUpdate, , statusLog] = writeMocks;

    try {
      await service.updatePreferences(userId, {
        sports: [],
        regions: [],
        currentStep: 'sport',
      });

      expect(userUpdate).not.toHaveBeenCalled();
      expect(statusLog).not.toHaveBeenCalled();
    } finally {
      await moduleRef.close();
    }
  });

  it('keeps ageConfirmedAt and the kakao prefill in draftJson while overwriting DTO keys', async () => {
    const { moduleRef, service, progress } = await createHarness('social_profile_deferred');
    progress.findUnique.mockResolvedValue({
      draftJson: {
        ageConfirmedAt: '2026-10-11T00:00:00.000Z',
        autoNickname: '씩씩한수달3',
        kakaoName: '홍길동',
        currentStep: 'terms',
      },
    });

    try {
      await service.updatePreferences(userId, { sports: [], regions: [], currentStep: 'sport' });

      const { update, create } = progress.upsert.mock.calls[0][0];
      for (const draft of [update.draftJson, create.draftJson]) {
        expect(draft).toMatchObject({
          ageConfirmedAt: '2026-10-11T00:00:00.000Z',
          autoNickname: '씩씩한수달3',
          kakaoName: '홍길동',
          currentStep: 'sport',
        });
      }
    } finally {
      await moduleRef.close();
    }
  });

  it('complete() reports limited:true while the profile gate is closed', async () => {
    const { moduleRef, service } = await createHarness('social_profile_deferred');
    try {
      await expect(service.complete(userId)).resolves.toMatchObject({
        status: 'social_profile_deferred',
        limited: true,
      });
    } finally {
      await moduleRef.close();
    }
  });

  it('control: complete() reports limited:false once the gate is open', async () => {
    const { moduleRef, service } = await createHarness('level_done');
    try {
      await expect(service.complete(userId)).resolves.toMatchObject({ status: 'completed', limited: false });
    } finally {
      await moduleRef.close();
    }
  });

  it('control: a signed-up user still gets the derived status from the same payload', async () => {
    const { moduleRef, service, writeMocks } = await createHarness('signup_done');
    const [, , , , userUpdate] = writeMocks;

    try {
      await service.updatePreferences(userId, {
        sports: [],
        regions: [],
        currentStep: 'sport',
      });

      expect(userUpdate).toHaveBeenCalledWith({
        where: { id: userId },
        data: { onboardingStatus: expect.not.stringMatching(/^social_profile_deferred$/) },
      });
    } finally {
      await moduleRef.close();
    }
  });

  it.each([
    ['POST /onboarding/defer', (service: OnboardingService) => service.defer(userId, 'later')],
    ['POST /onboarding/complete', (service: OnboardingService) => service.complete(userId)],
  ])('%s does not open the gate', async (_name, invoke) => {
    const { moduleRef, service, writeMocks } = await createHarness('social_profile_deferred');
    const [, , , , userUpdate, , statusLog] = writeMocks;

    try {
      const result = (await invoke(service)) as { status: string };

      expect(result.status).toBe('social_profile_deferred');
      expect(userUpdate).not.toHaveBeenCalled();
      expect(statusLog).not.toHaveBeenCalled();
    } finally {
      await moduleRef.close();
    }
  });
});

describe('OnboardingService preference selection limits', () => {
  it.each([
    [
      'the same sport picked twice',
      { sports: [{ sportId: 'sport-1' }, { sportId: 'sport-1' }], regions: [] },
      'sports',
      '같은 종목을 여러 번 고를 수 없어요.',
    ],
    [
      'the same region picked twice',
      { sports: [], regions: [{ regionId: 'region-1', primary: false }, { regionId: 'region-1', primary: false }] },
      'regions',
      '같은 지역을 여러 번 고를 수 없어요.',
    ],
    [
      'two primary regions',
      { sports: [], regions: [{ regionId: 'region-1', primary: true }, { regionId: 'region-2', primary: true }] },
      'regions.primary',
      '대표 지역은 하나만 고를 수 있어요.',
    ],
  ])('rejects %s with the field in details and a Korean message', async (_name, body, field, message) => {
    const { moduleRef, service, transaction } = await createHarness('not_started');

    try {
      await expect(service.updatePreferences(userId, { ...body, currentStep: 'sport' })).rejects.toMatchObject({
        status: 400,
        response: { code: 'VALIDATION_FAILED', message, details: { field } },
      });
      expect(transaction).not.toHaveBeenCalled();
    } finally {
      await moduleRef.close();
    }
  });
});
