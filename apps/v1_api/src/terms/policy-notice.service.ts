import { ConflictException, Injectable, InternalServerErrorException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ManagedTermsRuntimeService } from './managed-terms-runtime.service';

export const PRIVACY_POLICY_CODE = 'privacy_policy';

export type PolicyNoticeItem = { icon: string; title: string; body: string };

export type PrivacyNotice = {
  documentId: string;
  policyCode: string;
  version: string;
  title: string;
  effectiveAt: string | null;
  changeSummary: string | null;
  items: PolicyNoticeItem[];
};

export type PrivacyNoticeStatus = { required: boolean; notice: PrivacyNotice | null };

const NO_NOTICE: PrivacyNoticeStatus = { required: false, notice: null };

/**
 * Change notice for a privacy policy version that does not require re-consent. Members who only agreed to an
 * earlier version keep using the app; this asks them once to acknowledge the change. Acknowledgements live in
 * their own table and never feed the consent judgment in ManagedTermsRuntimeService.
 */
@Injectable()
export class PolicyNoticeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly managedTerms: ManagedTermsRuntimeService,
  ) {}

  async privacyNotice(userId: string): Promise<PrivacyNoticeStatus> {
    const terms = await this.managedTerms.currentSignupTerms(userId);
    // Members owing a re-consent see the renewal screen instead; agreeing there records the current version.
    if (!terms.compliance?.compliant) return NO_NOTICE;
    const current = terms.items.find((item) => item.code === PRIVACY_POLICY_CODE);
    if (!current || current.requiresReconsent) return NO_NOTICE;

    const [events, acknowledgement, document] = await Promise.all([
      this.prisma.v1ManagedTermsConsentEvent.findMany({
        where: { userId, documentId: current.documentId, context: 'signup' },
        select: { decision: true, decidedAt: true, recordedAt: true },
      }),
      this.prisma.v1PolicyNoticeAcknowledgement.findUnique({
        where: { userId_documentId: { userId, documentId: current.documentId } },
        select: { id: true },
      }),
      this.prisma.v1ManagedTermsDocument.findUnique({
        where: { id: current.documentId },
        select: { noticeItems: true },
      }),
    ]);
    if (acknowledgement || latestDecision(events) === 'accepted') return NO_NOTICE;

    return {
      required: true,
      notice: {
        documentId: current.documentId,
        policyCode: current.code,
        version: current.version,
        title: current.title,
        effectiveAt: current.effectiveAt,
        changeSummary: current.changeSummary,
        items: parseNoticeItems(document?.noticeItems ?? null),
      },
    };
  }

  /** Idempotent: a second acknowledgement of the same version keeps the first time. */
  async acknowledgePrivacyNotice(userId: string, documentId: string) {
    const terms = await this.managedTerms.currentSignupTerms(userId);
    const current = terms.items.find((item) => item.code === PRIVACY_POLICY_CODE);
    if (!current || current.requiresReconsent || current.documentId !== documentId) {
      throw new ConflictException({
        code: 'POLICY_NOTICE_DOCUMENT_STALE',
        message: '처리방침이 다시 바뀌었어요. 화면을 새로 고친 뒤 확인해 주세요.',
        details: { currentDocumentId: current && !current.requiresReconsent ? current.documentId : null },
      });
    }
    await this.prisma.v1PolicyNoticeAcknowledgement.createMany({
      data: [{ userId, documentId }],
      skipDuplicates: true,
    });
    const row = await this.prisma.v1PolicyNoticeAcknowledgement.findUniqueOrThrow({
      where: { userId_documentId: { userId, documentId } },
      select: { acknowledgedAt: true },
    });
    return { documentId, acknowledgedAt: row.acknowledgedAt.toISOString() };
  }
}

function latestDecision(events: Array<{ decision: string; decidedAt: Date | null; recordedAt: Date }>) {
  let latest: { decision: string; at: number } | null = null;
  for (const event of events) {
    const at = (event.decidedAt ?? event.recordedAt).getTime();
    if (!latest || at >= latest.at) latest = { decision: event.decision, at };
  }
  return latest?.decision ?? null;
}

function parseNoticeItems(value: Prisma.JsonValue | null): PolicyNoticeItem[] {
  if (value === null) return [];
  const valid = Array.isArray(value) && value.every((item) =>
    item !== null && typeof item === 'object' && !Array.isArray(item)
    && typeof item.icon === 'string' && typeof item.title === 'string' && typeof item.body === 'string');
  if (!valid) {
    throw new InternalServerErrorException({
      code: 'POLICY_NOTICE_ITEMS_INVALID',
      message: '처리방침 안내 내용을 읽지 못했어요.',
    });
  }
  return (value as PolicyNoticeItem[]).map(({ icon, title, body }) => ({ icon, title, body }));
}
