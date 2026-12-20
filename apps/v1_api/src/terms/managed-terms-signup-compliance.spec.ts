import { PrismaService } from '../prisma/prisma.service';
import {
  ManagedTermsRuntimeService,
  SIGNUP_TERMS_SNAPSHOT_TTL_MS,
  invalidateSignupTermsSnapshot,
} from './managed-terms-runtime.service';

type Status = 'draft' | 'published' | 'archived';
type StoreDocument = {
  id: string;
  policyId: string;
  status: Status;
  requiresReconsent: boolean;
  enforcementAt: Date | null;
  effectiveAt: Date | null;
  publishedAt: Date | null;
  createdAt: Date;
};
type Store = {
  policies: Array<{ id: string; code: string; isActive: boolean }>;
  placements: Array<{
    policyId: string;
    context: string;
    requirement: 'required' | 'optional' | 'display_only';
    displayOrder: number;
    isActive: boolean;
  }>;
  documents: StoreDocument[];
  events: Array<{
    documentId: string;
    userId: string;
    context: string;
    decision: 'accepted' | 'not_accepted' | 'revoked';
    decidedAt: Date | null;
    recordedAt: Date;
  }>;
};

const now = new Date('2026-12-20T03:00:00.000Z');
const before = (minutes: number) => new Date(now.getTime() - minutes * 60_000);
const after = (minutes: number) => new Date(now.getTime() + minutes * 60_000);

/** Answers the two query shapes ManagedTermsRuntimeService sends the way PostgreSQL would. */
function fakePrisma(store: Store) {
  const policyOf = (documentId: string) => store.documents.find((d) => d.id === documentId)?.policyId;
  const time = (value: Date | null) => (value ? value.getTime() : Number.POSITIVE_INFINITY); // DESC = NULLS FIRST
  const prisma = {
    v1ManagedTermsPolicy: {
      findMany: jest.fn(async (args: any) => {
        const context = args.where.placements.some.context;
        const nested = args.include ?? args.select;
        const placementsOf = (policyId: string) =>
          store.placements
            .filter((p) => p.policyId === policyId && p.context === context && p.isActive)
            .sort((a, b) => a.displayOrder - b.displayOrder);
        return store.policies
          .filter((policy) => policy.isActive && placementsOf(policy.id).length > 0)
          .map((policy) => {
            const where = nested.documents.where;
            const documents = store.documents
              .filter((d) => d.policyId === policy.id)
              .filter((d) => !where || (d.status === where.status
                && (!d.effectiveAt || d.effectiveAt.getTime() <= where.OR[1].effectiveAt.lte.getTime())))
              .sort((a, b) => time(b.publishedAt) - time(a.publishedAt) || b.createdAt.getTime() - a.createdAt.getTime());
            return { ...policy, placements: placementsOf(policy.id), documents };
          });
      }),
    },
    v1ManagedTermsConsentEvent: {
      findMany: jest.fn(async (args: any) => {
        const where = args.where;
        return store.events
          .filter((e) => e.userId === where.userId && e.context === where.context)
          .filter((e) => (where.documentId
            ? where.documentId.in.includes(e.documentId)
            : where.document.policyId.in.includes(policyOf(e.documentId))))
          .map((e) => ({ ...e, document: { policyId: policyOf(e.documentId) } }));
      }),
    },
  };
  return prisma;
}

function documentRow(id: string, policyId: string, overrides: Partial<StoreDocument> = {}): StoreDocument {
  return {
    id,
    policyId,
    status: 'published',
    requiresReconsent: true,
    enforcementAt: null,
    effectiveAt: before(60),
    publishedAt: before(60),
    createdAt: before(120),
    ...overrides,
  };
}

function baseStore(): Store {
  return {
    policies: [
      { id: 'policy-service', code: 'signup_service_terms', isActive: true },
      { id: 'policy-privacy', code: 'signup_privacy', isActive: true },
      { id: 'policy-location', code: 'signup_location', isActive: true },
    ],
    placements: [
      { policyId: 'policy-service', context: 'signup', requirement: 'required', displayOrder: 1, isActive: true },
      { policyId: 'policy-privacy', context: 'signup', requirement: 'required', displayOrder: 0, isActive: true },
      { policyId: 'policy-location', context: 'signup', requirement: 'optional', displayOrder: 2, isActive: true },
    ],
    documents: [
      documentRow('service-v1', 'policy-service', { status: 'archived', publishedAt: before(600), createdAt: before(700) }),
      documentRow('service-v2', 'policy-service'),
      documentRow('privacy-v1', 'policy-privacy'),
      documentRow('location-v1', 'policy-location'),
    ],
    events: [],
  };
}

function accepted(documentId: string, at = before(30), userId = 'user-1', context = 'signup') {
  return { documentId, userId, context, decision: 'accepted' as const, decidedAt: at, recordedAt: at };
}

const scenarios: Array<[string, (store: Store) => void]> = [
  ['no published terms at all', (s) => { s.documents = []; }],
  ['nothing accepted yet', () => undefined],
  ['every current required version accepted', (s) => { s.events.push(accepted('service-v2'), accepted('privacy-v1')); }],
  ['only an archived version accepted, current version requires re-consent', (s) => {
    s.events.push(accepted('service-v1'), accepted('privacy-v1'));
  }],
  ['only an archived version accepted, current version keeps policy-level consent', (s) => {
    s.documents.find((d) => d.id === 'service-v2')!.requiresReconsent = false;
    s.events.push(accepted('service-v1'), accepted('privacy-v1'));
  }],
  ['current version not enforced yet', (s) => {
    s.documents.find((d) => d.id === 'service-v2')!.enforcementAt = after(60);
    s.events.push(accepted('privacy-v1'));
  }],
  ['a newer published version is not effective yet', (s) => {
    s.documents.push(documentRow('privacy-v2', 'policy-privacy', { effectiveAt: after(60), publishedAt: before(5), createdAt: before(10) }));
    s.events.push(accepted('service-v2'), accepted('privacy-v1'));
  }],
  ['a newer draft exists', (s) => {
    s.documents.push(documentRow('privacy-v2', 'policy-privacy', { status: 'draft', publishedAt: null, effectiveAt: null, createdAt: before(1) }));
    s.events.push(accepted('service-v2'), accepted('privacy-v1'));
  }],
  ['accepted, then revoked later', (s) => {
    s.events.push(accepted('service-v2'), accepted('privacy-v1', before(30)));
    s.events.push({ ...accepted('privacy-v1', before(10)), decision: 'revoked' });
  }],
  ['consent recorded in another context or by another user', (s) => {
    s.events.push(accepted('service-v2'), accepted('privacy-v1', before(30), 'user-1', 'tournament_application'));
    s.events.push(accepted('privacy-v1', before(30), 'user-2'));
  }],
  ['inactive placement and inactive policy are ignored', (s) => {
    s.placements.find((p) => p.policyId === 'policy-privacy')!.isActive = false;
    s.policies.find((p) => p.id === 'policy-service')!.isActive = false;
  }],
  ['null decidedAt falls back to recordedAt', (s) => {
    s.events.push(accepted('service-v2'), { ...accepted('privacy-v1'), decidedAt: null });
  }],
];

describe('ManagedTermsRuntimeService.signupCompliance', () => {
  afterEach(() => jest.restoreAllMocks());

  it.each(scenarios)('decides exactly like currentSignupTerms().compliance: %s', async (_name, arrange) => {
    const store = baseStore();
    arrange(store);
    const prisma = fakePrisma(store);
    const service = new ManagedTermsRuntimeService(prisma as unknown as PrismaService);

    const expected = (await service.currentSignupTerms('user-1', now)).compliance;
    const actual = await service.signupCompliance('user-1', now);

    expect(actual).toEqual(expected);
  });

  it('never reads document text for the compliance decision', async () => {
    const prisma = fakePrisma(baseStore());
    await new ManagedTermsRuntimeService(prisma as unknown as PrismaService).signupCompliance('user-1', now);

    const args = prisma.v1ManagedTermsPolicy.findMany.mock.calls[0][0];
    expect(args.include).toBeUndefined();
    expect(args.select.documents.select).not.toHaveProperty('content');
    expect(args.select.documents.select).not.toHaveProperty('changeSummary');
  });

  it('reuses the terms snapshot within the TTL across service instances sharing a client, and reloads after it', async () => {
    const store = baseStore();
    const prisma = fakePrisma(store);
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now.getTime());
    const guardInstance = new ManagedTermsRuntimeService(prisma as unknown as PrismaService);
    const otherInstance = new ManagedTermsRuntimeService(prisma as unknown as PrismaService);

    await guardInstance.signupCompliance('user-1', now);
    clock.mockReturnValue(now.getTime() + SIGNUP_TERMS_SNAPSHOT_TTL_MS - 1);
    await otherInstance.signupCompliance('user-2', now);
    expect(prisma.v1ManagedTermsPolicy.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.v1ManagedTermsConsentEvent.findMany).toHaveBeenCalledTimes(2);

    clock.mockReturnValue(now.getTime() + SIGNUP_TERMS_SNAPSHOT_TTL_MS);
    await guardInstance.signupCompliance('user-1', now);
    expect(prisma.v1ManagedTermsPolicy.findMany).toHaveBeenCalledTimes(2);
  });

  it('honours a consent given a moment ago while the terms snapshot is still cached', async () => {
    const store = baseStore();
    const prisma = fakePrisma(store);
    const service = new ManagedTermsRuntimeService(prisma as unknown as PrismaService);

    expect(await service.signupCompliance('user-1', now)).toMatchObject({
      compliant: false,
      pendingRequiredDocumentIds: ['privacy-v1', 'service-v2'],
    });
    store.events.push(accepted('privacy-v1', now), accepted('service-v2', now));

    expect(await service.signupCompliance('user-1', now)).toEqual({
      compliant: true,
      pendingRequiredDocumentIds: [],
      nextRoute: null,
    });
    expect(prisma.v1ManagedTermsPolicy.findMany).toHaveBeenCalledTimes(1);
  });

  it('sees a newly published version right after invalidation, not after the TTL', async () => {
    const store = baseStore();
    store.events.push(accepted('service-v2'), accepted('privacy-v1'));
    const prisma = fakePrisma(store);
    const service = new ManagedTermsRuntimeService(prisma as unknown as PrismaService);
    expect((await service.signupCompliance('user-1', now)).compliant).toBe(true);

    store.documents.find((d) => d.id === 'privacy-v1')!.status = 'archived';
    store.documents.push(documentRow('privacy-v2', 'policy-privacy', { publishedAt: now, effectiveAt: now, createdAt: before(1) }));
    expect((await service.signupCompliance('user-1', now)).compliant).toBe(true); // cached until invalidated

    invalidateSignupTermsSnapshot(prisma);
    expect(await service.signupCompliance('user-1', now)).toMatchObject({
      compliant: false,
      pendingRequiredDocumentIds: ['privacy-v2'],
    });
  });

  it('starts enforcing a cached version the moment its enforcementAt passes', async () => {
    const store = baseStore();
    store.documents.find((d) => d.id === 'privacy-v1')!.enforcementAt = after(5);
    store.events.push(accepted('service-v2'));
    const prisma = fakePrisma(store);
    const service = new ManagedTermsRuntimeService(prisma as unknown as PrismaService);

    expect((await service.signupCompliance('user-1', now)).compliant).toBe(true);
    expect(await service.signupCompliance('user-1', after(6))).toMatchObject({
      compliant: false,
      pendingRequiredDocumentIds: ['privacy-v1'],
    });
    expect(prisma.v1ManagedTermsPolicy.findMany).toHaveBeenCalledTimes(1);
  });

  it('switches to a cached version the moment its effectiveAt passes', async () => {
    const store = baseStore();
    store.documents.push(documentRow('privacy-v2', 'policy-privacy', { effectiveAt: after(5), publishedAt: before(5), createdAt: before(10) }));
    store.events.push(accepted('service-v2'), accepted('privacy-v1'));
    const prisma = fakePrisma(store);
    const service = new ManagedTermsRuntimeService(prisma as unknown as PrismaService);

    expect((await service.signupCompliance('user-1', now)).compliant).toBe(true);
    expect(await service.signupCompliance('user-1', after(6))).toMatchObject({
      compliant: false,
      pendingRequiredDocumentIds: ['privacy-v2'],
    });
    expect(prisma.v1ManagedTermsPolicy.findMany).toHaveBeenCalledTimes(1);
  });

  it('does not keep a failed snapshot read', async () => {
    const prisma = fakePrisma(baseStore());
    const service = new ManagedTermsRuntimeService(prisma as unknown as PrismaService);
    prisma.v1ManagedTermsPolicy.findMany.mockRejectedValueOnce(new Error('db down'));

    await expect(service.signupCompliance('user-1', now)).rejects.toThrow('db down');
    await expect(service.signupCompliance('user-1', now)).resolves.toMatchObject({ compliant: false });
    expect(prisma.v1ManagedTermsPolicy.findMany).toHaveBeenCalledTimes(2);
  });
});
