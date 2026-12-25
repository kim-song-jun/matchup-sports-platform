import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import {
  Prisma,
  V1ManagedTermsContext,
  V1ManagedTermsRequirement,
  V1TermsDocumentStatus,
} from '@prisma/client';
import { MARKETING_TERMS_POLICY_CODE } from '../marketing-consent/marketing-consent-policy';
import { PrismaService } from '../prisma/prisma.service';

type ConsentWriter = Pick<Prisma.TransactionClient, 'v1ManagedTermsConsentEvent'>;

/**
 * The signup compliance check runs on every authenticated request, so the terms structure it reads
 * (policies, placements, document ids/flags, never `content`) is kept in memory for this long.
 * Writes through AdminTermsService drop it at once (invalidateSignupTermsSnapshot); a terms row written
 * straight to the database (SQL, another process) is seen after at most this window.
 * Consent events are always read fresh, so a member who just consented passes on the next request.
 */
export const SIGNUP_TERMS_SNAPSHOT_TTL_MS = 30_000;

type SnapshotDocument = {
  id: string;
  status: V1TermsDocumentStatus;
  requiresReconsent: boolean;
  enforcementAt: Date | null;
  effectiveAt: Date | null;
};
type SnapshotPolicy = {
  id: string;
  code: string;
  placements: Array<{ requirement: V1ManagedTermsRequirement; displayOrder: number }>;
  /** Every version of the policy, any status: older (archived) versions still count for policy-level consent. */
  documents: SnapshotDocument[];
};
type SnapshotEntry = { expiresAt: number; policies: Promise<SnapshotPolicy[]> };

// Keyed by the Prisma client so every ManagedTermsRuntimeService of one app (guards build their own) shares it.
const signupSnapshots = new WeakMap<object, SnapshotEntry>();

export function invalidateSignupTermsSnapshot(prisma: object) {
  signupSnapshots.delete(prisma);
}

type CurrentRow<P, D> = {
  policy: P;
  placement: { requirement: V1ManagedTermsRequirement; displayOrder: number };
  document: D;
};
type ConsentLatest = {
  byDocument: Map<string, { decision: string; at: number }>;
  byPolicy: Map<string, { decision: string; at: number }>;
};

@Injectable()
export class ManagedTermsRuntimeService {
  constructor(private readonly prisma: PrismaService) {}

  async currentTerms(context: V1ManagedTermsContext, userId?: string, now = new Date()) {
    const policies = await this.prisma.v1ManagedTermsPolicy.findMany({
      where: {
        isActive: true,
        placements: { some: { context, isActive: true } },
      },
      include: {
        placements: {
          where: { context, isActive: true },
          orderBy: { displayOrder: 'asc' },
        },
        documents: {
          where: {
            status: 'published',
            OR: [{ effectiveAt: null }, { effectiveAt: { lte: now } }],
          },
          orderBy: [{ publishedAt: 'desc' }, { createdAt: 'desc' }],
        },
      },
    });

    const current = currentRows(policies, now);

    let latest = emptyConsentLatest();
    if (userId && context !== 'footer' && current.length > 0) {
      const events = await this.prisma.v1ManagedTermsConsentEvent.findMany({
        where: {
          userId,
          context,
          document: { policyId: { in: current.map((row) => row.policy.id) } },
        },
        include: { document: { select: { policyId: true } } },
      });
      latest = consentLatest(
        events.map((event) => ({ ...event, policyId: event.document.policyId })),
      );
    }

    const items = current.map(({ policy, placement, document }) => {
      const { accepted, requiresAction } = evaluateRow({ policy, placement, document }, latest, userId, now);
      return {
        policyId: policy.id,
        code: policy.code,
        documentId: document.id,
        version: document.version,
        title: document.title,
        subtitle: document.subtitle,
        content: document.content,
        changeSummary: document.changeSummary,
        requirement: placement.requirement,
        // Signup-only marketing consent item: existing members change it in notification settings, never in renewal.
        marketingConsent: context === 'signup' && policy.code === MARKETING_TERMS_POLICY_CODE,
        displayOrder: placement.displayOrder,
        requiresReconsent: document.requiresReconsent,
        enforcementAt: document.enforcementAt?.toISOString() ?? null,
        effectiveAt: document.effectiveAt?.toISOString() ?? null,
        accepted,
        requiresAction,
      };
    });

    return {
      context,
      ready: context === 'footer' || items.some((item) => item.requirement === 'required'),
      items,
      compliance: userId && context === 'signup'
        ? complianceResult(items.filter((item) => item.requiresAction).map((item) => item.documentId))
        : null,
    };
  }

  currentSignupTerms(userId?: string, now = new Date()) {
    return this.currentTerms('signup', userId, now);
  }

  currentTournamentTerms(now = new Date()) {
    return this.currentTerms('tournament_application', undefined, now);
  }

  /** Same decision as `currentSignupTerms(userId).compliance`, without reading document text. */
  async signupCompliance(userId: string, now = new Date()) {
    if (!userId) {
      return { compliant: false, pendingRequiredDocumentIds: [], nextRoute: '/terms?mode=renewal' };
    }
    const current = currentRows(await this.signupTermsSnapshot(), now);
    let latest = emptyConsentLatest();
    if (current.length > 0) {
      const documentPolicy = new Map(
        current.flatMap(({ policy }) => policy.documents.map((document) => [document.id, policy.id] as const)),
      );
      const events = await this.prisma.v1ManagedTermsConsentEvent.findMany({
        where: { userId, context: 'signup', documentId: { in: [...documentPolicy.keys()] } },
        select: { documentId: true, decision: true, decidedAt: true, recordedAt: true },
      });
      latest = consentLatest(
        events.map((event) => ({ ...event, policyId: documentPolicy.get(event.documentId) as string })),
      );
    }
    return complianceResult(
      current
        .filter((row) => evaluateRow(row, latest, userId, now).requiresAction)
        .map((row) => row.document.id),
    );
  }

  private signupTermsSnapshot(): Promise<SnapshotPolicy[]> {
    const nowMs = Date.now();
    const cached = signupSnapshots.get(this.prisma);
    if (cached && cached.expiresAt > nowMs) return cached.policies;
    const entry: SnapshotEntry = { expiresAt: nowMs + SIGNUP_TERMS_SNAPSHOT_TTL_MS, policies: this.loadSignupTermsSnapshot() };
    signupSnapshots.set(this.prisma, entry);
    // A failed read must not be served from the cache; the callers still receive the rejection.
    entry.policies.catch(() => {
      if (signupSnapshots.get(this.prisma) === entry) signupSnapshots.delete(this.prisma);
    });
    return entry.policies;
  }

  private async loadSignupTermsSnapshot(): Promise<SnapshotPolicy[]> {
    return this.prisma.v1ManagedTermsPolicy.findMany({
      where: {
        isActive: true,
        placements: { some: { context: 'signup', isActive: true } },
      },
      select: {
        id: true,
        code: true,
        placements: {
          where: { context: 'signup', isActive: true },
          orderBy: { displayOrder: 'asc' },
          select: { requirement: true, displayOrder: true },
        },
        documents: {
          orderBy: [{ publishedAt: 'desc' }, { createdAt: 'desc' }],
          select: {
            id: true,
            status: true,
            requiresReconsent: true,
            enforcementAt: true,
            effectiveAt: true,
          },
        },
      },
    });
  }

  /**
   * `renewal` is the existing-member path: the marketing item is not offered there, so submitting it is
   * rejected and no decision is recorded for it.
   */
  async assertSignupAcceptances(documentIds: string[], userId?: string, options: { renewal?: boolean } = {}) {
    const uniqueIds = [...new Set(documentIds)];
    const signupTerms = await this.currentSignupTerms(userId);
    const marketingItem = signupTerms.items.find((item) => item.marketingConsent) ?? null;
    if (options.renewal && marketingItem && uniqueIds.includes(marketingItem.documentId)) {
      throw new BadRequestException({
        code: 'MARKETING_CONSENT_SETTINGS_ONLY',
        message: '광고성 정보 수신은 알림 설정에서 바꿀 수 있어요.',
      });
    }
    const current = options.renewal
      ? { ...signupTerms, items: signupTerms.items.filter((item) => !item.marketingConsent) }
      : signupTerms;
    if (!current.ready) {
      throw new ConflictException({
        code: 'TERMS_NOT_READY',
        message: '현재 발행된 회원가입 필수 약관이 없어요.',
      });
    }
    const currentIds = new Set(current.items.map((item) => item.documentId));
    const unknownIds = uniqueIds.filter((id) => !currentIds.has(id));
    if (unknownIds.length > 0) {
      throw new BadRequestException({
        code: 'TERMS_DOCUMENT_STALE',
        message: '현재 약관 목록과 일치하지 않아요. 약관을 다시 확인해 주세요.',
        details: { unknownDocumentIds: unknownIds },
      });
    }
    const missingRequiredDocumentIds = current.items
      .filter(
        (item) =>
          item.requirement === 'required' && !item.accepted && !uniqueIds.includes(item.documentId),
      )
      .map((item) => item.documentId);
    if (missingRequiredDocumentIds.length > 0) {
      throw new BadRequestException({
        code: 'TERMS_REQUIRED',
        message: '필수 약관에 모두 동의해야 계속할 수 있어요.',
        details: { pendingDocumentIds: missingRequiredDocumentIds },
      });
    }
    return {
      acceptedDocumentIds: uniqueIds,
      notAcceptedDocumentIds: current.items
        .filter(
          (item) =>
            item.requirement === 'optional'
            && !item.accepted
            && !uniqueIds.includes(item.documentId),
        )
        .map((item) => item.documentId),
      acceptedMarketingDocumentId:
        !options.renewal && marketingItem && uniqueIds.includes(marketingItem.documentId)
          ? marketingItem.documentId
          : null,
    };
  }

  async acceptSignupTerms(userId: string, documentIds: string[]) {
    const decisions = await this.assertSignupAcceptances(documentIds, userId, { renewal: true });
    await this.recordSignupDecisions(this.prisma, userId, decisions);
    return this.currentSignupTerms(userId);
  }

  async assertTournamentAcceptances(documentIds: string[]) {
    const uniqueIds = [...new Set(documentIds)];
    const current = await this.currentTournamentTerms();
    if (!current.ready) {
      throw new ConflictException({
        code: 'TERMS_NOT_READY',
        message: '현재 발행된 대회 신청 필수 약관이 없어요.',
      });
    }
    const currentIds = new Set(current.items.map((item) => item.documentId));
    const unknownDocumentIds = uniqueIds.filter((id) => !currentIds.has(id));
    if (unknownDocumentIds.length > 0) {
      throw new BadRequestException({
        code: 'TERMS_DOCUMENT_STALE',
        message: '현재 대회 약관 목록과 일치하지 않아요. 약관을 다시 확인해 주세요.',
        details: { unknownDocumentIds },
      });
    }
    const missingRequiredDocumentIds = current.items
      .filter((item) => item.requirement === 'required' && !uniqueIds.includes(item.documentId))
      .map((item) => item.documentId);
    if (missingRequiredDocumentIds.length > 0) {
      throw new BadRequestException({
        code: 'AGREEMENTS_REQUIRED',
        message: '필수 동의 항목에 모두 동의해 주세요.',
        details: { pendingDocumentIds: missingRequiredDocumentIds },
      });
    }
    return {
      current,
      acceptedDocumentIds: uniqueIds,
      notAcceptedDocumentIds: current.items
        .filter((item) => item.requirement === 'optional' && !uniqueIds.includes(item.documentId))
        .map((item) => item.documentId),
      acceptedCodes: new Set(
        current.items.filter((item) => uniqueIds.includes(item.documentId)).map((item) => item.code),
      ),
    };
  }

  async recordTournamentDecisions(
    writer: ConsentWriter,
    userId: string,
    registrationId: string,
    teamId: string,
    decisions: { acceptedDocumentIds: string[]; notAcceptedDocumentIds: string[] },
    decidedAt = new Date(),
  ) {
    const events = [
      ...decisions.acceptedDocumentIds.map((documentId) => ({
        documentId,
        decision: 'accepted' as const,
      })),
      ...decisions.notAcceptedDocumentIds.map((documentId) => ({
        documentId,
        decision: 'not_accepted' as const,
      })),
    ];
    if (events.length === 0) return;
    await writer.v1ManagedTermsConsentEvent.createMany({
      data: events.map((event) => ({
        documentId: event.documentId,
        userId,
        context: 'tournament_application',
        decision: event.decision,
        decidedAt,
        source: 'web',
        versionVerified: true,
        tournamentRegistrationId: registrationId,
        teamId,
        dedupeKey: `web:tournament_application:${registrationId}:${event.documentId}:${event.decision}`,
      })),
      skipDuplicates: true,
    });
  }

  async recordSignupDecisions(
    writer: ConsentWriter,
    userId: string,
    decisions: {
      acceptedDocumentIds: string[];
      notAcceptedDocumentIds: string[];
    },
    decidedAt = new Date(),
  ) {
    const events = [
      ...decisions.acceptedDocumentIds.map((documentId) => ({
        documentId,
        decision: 'accepted' as const,
      })),
      ...decisions.notAcceptedDocumentIds.map((documentId) => ({
        documentId,
        decision: 'not_accepted' as const,
      })),
    ];
    if (events.length === 0) return;
    await writer.v1ManagedTermsConsentEvent.createMany({
      data: events.map((event) => ({
        documentId: event.documentId,
        userId,
        context: 'signup',
        decision: event.decision,
        decidedAt,
        source: 'web',
        versionVerified: true,
        dedupeKey: `web:signup:${userId}:${event.documentId}:${event.decision}`,
      })),
      skipDuplicates: true,
    });
  }
}

function setLatest(
  target: Map<string, { decision: string; at: number }>,
  key: string,
  decision: string,
  at: number,
) {
  const previous = target.get(key);
  if (!previous || at >= previous.at) target.set(key, { decision, at });
}

function isCurrentVersion(document: { status: V1TermsDocumentStatus; effectiveAt: Date | null }, now: Date) {
  return document.status === 'published' && (!document.effectiveAt || document.effectiveAt.getTime() <= now.getTime());
}

/** Per policy: its placement for the context and its newest published, already effective version. */
function currentRows<
  P extends {
    placements: Array<CurrentRow<unknown, unknown>['placement']>;
    documents: Array<{ status: V1TermsDocumentStatus; effectiveAt: Date | null }>;
  },
>(policies: P[], now: Date): Array<CurrentRow<P, P['documents'][number]>> {
  return policies
    .map((policy) => ({
      policy,
      placement: policy.placements[0],
      document: policy.documents.find((document) => isCurrentVersion(document, now)),
    }))
    .filter((row): row is CurrentRow<P, P['documents'][number]> => Boolean(row.placement && row.document))
    .sort((a, b) => a.placement.displayOrder - b.placement.displayOrder);
}

function emptyConsentLatest(): ConsentLatest {
  return { byDocument: new Map(), byPolicy: new Map() };
}

function consentLatest(
  events: Array<{ documentId: string; policyId: string; decision: string; decidedAt: Date | null; recordedAt: Date }>,
): ConsentLatest {
  const latest = emptyConsentLatest();
  for (const event of events) {
    const at = (event.decidedAt ?? event.recordedAt).getTime();
    setLatest(latest.byDocument, event.documentId, event.decision, at);
    setLatest(latest.byPolicy, event.policyId, event.decision, at);
  }
  return latest;
}

function evaluateRow(
  row: CurrentRow<{ id: string }, { id: string; requiresReconsent: boolean; enforcementAt: Date | null }>,
  latest: ConsentLatest,
  userId: string | undefined,
  now: Date,
) {
  const exactAccepted = latest.byDocument.get(row.document.id)?.decision === 'accepted';
  const policyAccepted = latest.byPolicy.get(row.policy.id)?.decision === 'accepted';
  const accepted = row.document.requiresReconsent ? exactAccepted : policyAccepted;
  const enforced = !row.document.enforcementAt || row.document.enforcementAt.getTime() <= now.getTime();
  const requiresAction = Boolean(userId && row.placement.requirement === 'required' && enforced && !accepted);
  return { accepted, requiresAction };
}

function complianceResult(pendingRequiredDocumentIds: string[]) {
  return {
    compliant: pendingRequiredDocumentIds.length === 0,
    pendingRequiredDocumentIds,
    nextRoute: pendingRequiredDocumentIds.length > 0 ? '/terms?mode=renewal' : null,
  };
}
