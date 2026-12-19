import { ConflictException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ManagedTermsRuntimeService } from './managed-terms-runtime.service';
import { POLICY_NOTICE_ITEMS, type PolicyNoticeItem } from './policy-notice-items';

export const PRIVACY_POLICY_CODE = 'privacy_policy';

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
 * Change notice for a privacy policy version that does not require re-consent. The privacy policy is a
 * display-only footer document: members never consent to it, so the target is a member who joined before the
 * current version took effect and has not acknowledged it. Acknowledgements live in their own table and never
 * feed the consent judgment in ManagedTermsRuntimeService.
 */
@Injectable()
export class PolicyNoticeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly managedTerms: ManagedTermsRuntimeService,
  ) {}

  async privacyNotice(userId: string): Promise<PrivacyNoticeStatus> {
    const signup = await this.managedTerms.currentSignupTerms(userId);
    // Members owing a re-consent see the renewal screen instead.
    if (!signup.compliance?.compliant) return NO_NOTICE;
    const current = await this.currentPrivacyPolicy();
    if (!current?.effectiveAt || current.requiresReconsent) return NO_NOTICE;

    const [user, acknowledgement] = await Promise.all([
      this.prisma.v1User.findUnique({ where: { id: userId }, select: { createdAt: true } }),
      this.prisma.v1PolicyNoticeAcknowledgement.findUnique({
        where: { userId_documentId: { userId, documentId: current.documentId } },
        select: { id: true },
      }),
    ]);
    // Joining at or after the effective time means the member joined under this version.
    if (!user || acknowledgement || user.createdAt.getTime() >= Date.parse(current.effectiveAt)) return NO_NOTICE;

    return {
      required: true,
      notice: {
        documentId: current.documentId,
        policyCode: current.code,
        version: current.version,
        title: current.title,
        effectiveAt: current.effectiveAt,
        changeSummary: current.changeSummary,
        items: [...(POLICY_NOTICE_ITEMS[current.documentId] ?? [])],
      },
    };
  }

  /** Idempotent: a second acknowledgement of the same version keeps the first time. */
  async acknowledgePrivacyNotice(userId: string, documentId: string) {
    const current = await this.currentPrivacyPolicy();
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

  private async currentPrivacyPolicy() {
    const footer = await this.managedTerms.currentTerms('footer');
    return footer.items.find((item) => item.code === PRIVACY_POLICY_CODE) ?? null;
  }
}
