import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { Prisma, type V1PushCampaign } from '@prisma/client';
import { AdminContextService, type V1ActiveAdmin } from '../common/admin-context.service';
import { WebPushService } from '../notifications/web-push.service';
import { PrismaService } from '../prisma/prisma.service';
import { ALL_COMPETITION_KINDS, findTournamentOnSurface } from '../tournaments/tournament-surface-lookup';
import { NOTICE_OFF_WHERE } from './admin-push-audience';
import { AdminPushHistoryService } from './admin-push-history.service';
import {
  PushCampaignApproveDto, PushCampaignAudienceDto, PushCampaignListQueryDto, PushCampaignRejectDto, PushCampaignUpdateDto,
  PushCampaignVersionDto, PushCampaignWriteDto,
} from './dto/push-campaign.dto';
import { campaignAudienceWhere, deliveredContent, enqueueCampaignDelivery, enqueueCampaignExpiry, type CampaignAudience } from './push-campaign-delivery';
import {
  approvalExpiresAt, canApproveOwnCampaign, checkRequestedSendAt, isAdEventLink, isAdTemplateApproved, planAtApproval, planAtSubmit,
  PUSH_CAMPAIGN_SINGLE_DEDUPE_MS, type SendPlan, type TimingError,
} from './push-campaign-policy';
import { PushCampaignReader } from './push-campaign-reader';

type Tx = Prisma.TransactionClient;
type CampaignInput = Omit<Prisma.V1PushCampaignUncheckedCreateInput, 'createdByAdminUserId'>;

const EDITABLE = ['draft', 'rejected', 'pending_approval', 'scheduled'] as const;
const ADMIN_PUSH_PAGE = '/admin/ops/push-send';

const fail = (Exception: new (body: object) => HttpException, code: string, message: string, details?: object): never => {
  throw new Exception({ code, message, ...(details ? { details } : {}) });
};
const timingFail = (error: TimingError): never => fail(error.code === 'CAMPAIGN_EXPIRED' ? ConflictException : BadRequestException, error.code, error.message, error.details);
/** 승인을 거치는 긴급 공지(승인되면 야간에도 바로)는 요청·승인 감사 기록에 사유를 함께 남긴다. */
const urgentAudit = (campaign: Pick<V1PushCampaign, 'urgentReason'>): Record<string, boolean> => (campaign.urgentReason ? { urgent: true } : {});

/**
 * 어드민 발송 캠페인(Task 20261219 P2-2). 초안 → 승인 요청 → 다른 owner·ops 승인 → 예약·발송.
 * 권한은 여기서 판정한다: 컨트롤러는 활성 어드민(읽기)·쓰기 어드민(support 제외)만 거른다.
 */
@Injectable()
export class PushCampaignsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly adminContext: AdminContextService,
    private readonly reader: PushCampaignReader,
    private readonly pushHistory: AdminPushHistoryService,
    private readonly webPush: WebPushService,
  ) {}

  list(query: PushCampaignListQueryDto, viewer: V1ActiveAdmin) {
    return this.reader.list(query, viewer, this.pushHistory);
  }

  summary(viewer: V1ActiveAdmin) {
    return this.reader.summary(viewer, this.pushHistory);
  }

  detail(id: string, viewer: V1ActiveAdmin) {
    return this.reader.detail(id, viewer);
  }

  legacyDetail(id: string) {
    return this.pushHistory.detail(id);
  }

  async create(dto: PushCampaignWriteDto, admin: V1ActiveAdmin) {
    const now = new Date();
    const data = await this.normalize(dto, admin, now);
    const campaign = await this.prisma.$transaction(async (tx) => {
      const estimatedRecipients = await this.estimateRecipients(data, now, tx);
      const created = await tx.v1PushCampaign.create({ data: { ...data, estimatedRecipients, createdByAdminUserId: admin.id } });
      await this.audit(tx, admin, created, 'push_campaign.create', null, 'draft');
      return created;
    });
    return this.reader.detail(campaign.id, admin);
  }

  async update(id: string, dto: PushCampaignUpdateDto, admin: V1ActiveAdmin) {
    const now = new Date();
    const data = await this.normalize(dto, admin, now);
    await this.prisma.$transaction(async (tx) => {
      const campaign = await this.lock(tx, id);
      this.requireAuthor(campaign, admin);
      this.requireVersion(campaign, dto.expectedVersion);
      if (!(EDITABLE as readonly string[]).includes(campaign.status)) fail(ConflictException, 'CAMPAIGN_NOT_EDITABLE', '이미 나갔거나 끝난 발송은 고칠 수 없어요.');
      // 승인 요청·승인·예약은 고친 순간 풀린다. 예약해 둔 발송 일감은 판 번호가 달라져 아무것도 하지 않는다.
      const updated = await tx.v1PushCampaign.update({
        where: { id },
        data: {
          ...data, status: 'draft', version: { increment: 1 }, submittedAt: null, expiresAt: null, scheduledAt: null, nightDeferred: false,
          estimatedRecipients: await this.estimateRecipients(data, now, tx),
          approvedByAdminUserId: null, approvedAt: null, rejectedByAdminUserId: null, rejectedAt: null, rejectionReason: null,
        },
      });
      await this.audit(tx, admin, updated, 'push_campaign.update', campaign.status, 'draft');
    });
    return this.reader.detail(id, admin);
  }

  /** 승인 요청. 1명 발송은 승인 없이 바로(밤이면 다음 9시) 나가고, 같은 사람·같은 내용을 10분 안에 다시 보내면 첫 발송을 돌려준다. */
  async submit(id: string, dto: PushCampaignVersionDto, admin: V1ActiveAdmin) {
    const now = new Date();
    const result = await this.prisma.$transaction(async (tx) => {
      const campaign = await this.lock(tx, id);
      this.requireAuthor(campaign, admin);
      this.requireVersion(campaign, dto.expectedVersion);
      if (campaign.status !== 'draft' && campaign.status !== 'rejected') fail(ConflictException, 'CAMPAIGN_NOT_SUBMITTABLE', '초안이나 반려된 발송만 요청할 수 있어요.');
      // 승인 없이 나가는 긴급 발송(Q-urgent=a)은 사유 기록·사후 알림이 붙는 send-urgent 한 길로만 간다.
      if (campaign.target === 'user' && campaign.urgentReason) fail(ConflictException, 'CAMPAIGN_URGENT_SEND_REQUIRED', '긴급 1명 발송은 긴급 발송으로 보내 주세요. 사유가 기록되고 다른 운영자에게 알려요.');
      await this.requireAdvertisingAllowed(tx, campaign, admin);
      const plan = planAtSubmit({ requestedSendAt: campaign.requestedSendAt, urgent: campaign.urgentReason !== null, advertisement: campaign.isAdvertisement }, now);
      if (plan.kind === 'error') return timingFail(plan.error);
      if (campaign.target === 'user') return this.submitSingle(tx, campaign, plan, admin, now);

      const estimatedRecipients = await this.countRecipients(campaign, now, tx);
      const expiresAt = approvalExpiresAt(now, campaign.requestedSendAt);
      const pending = await tx.v1PushCampaign.update({
        where: { id },
        data: {
          status: 'pending_approval', version: { increment: 1 }, submittedAt: now, expiresAt, estimatedRecipients,
          scheduledAt: plan.kind === 'schedule' ? plan.at : null, nightDeferred: plan.kind === 'schedule' && plan.nightDeferred,
        },
      });
      await enqueueCampaignExpiry(tx, pending, expiresAt);
      await this.audit(tx, admin, pending, 'push_campaign.submit', campaign.status, 'pending_approval', urgentAudit(campaign), campaign.urgentReason);
      return { id, replayed: false };
    });
    const detail = await this.reader.detail(result.id, admin);
    return result.replayed ? { ...detail, replayed: true } : detail;
  }

  /**
   * 1명 발송의 10분 중복 방지(일반 요청·긴급 발송 공통). 같은 사람·같은 제목·본문·링크가 10분 안에 나갔으면 이 초안을 취소하고
   * 먼저 나간 발송 id 를 돌려준다. 수신자 단위 잠금이라 두 경로가 동시에 와도 한 줄로 선다.
   */
  private async skipIfSingleDuplicate(tx: Tx, campaign: V1PushCampaign, admin: V1ActiveAdmin, now: Date): Promise<string | null> {
    const userId = campaign.targetUserId as string;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`push-campaign-single:${userId}`}, 0))`;
    const duplicate = await tx.v1PushCampaign.findFirst({
      where: {
        id: { not: campaign.id }, target: 'user', targetUserId: userId, title: campaign.title, body: campaign.body, deepLink: campaign.deepLink,
        status: { in: ['scheduled', 'sending', 'sent'] }, submittedAt: { gte: new Date(now.getTime() - PUSH_CAMPAIGN_SINGLE_DEDUPE_MS) },
      },
      orderBy: { submittedAt: 'asc' },
      select: { id: true },
    });
    if (!duplicate) return null;
    const skipped = await tx.v1PushCampaign.update({
      where: { id: campaign.id },
      data: { status: 'cancelled', version: { increment: 1 }, cancelledAt: now, cancelledByAdminUserId: admin.id },
    });
    await this.audit(tx, admin, skipped, 'push_campaign.duplicate_skipped', campaign.status, 'cancelled', { duplicateOf: duplicate.id });
    return duplicate.id;
  }

  private async submitSingle(tx: Tx, campaign: V1PushCampaign, plan: SendPlan, admin: V1ActiveAdmin, now: Date) {
    const duplicateOf = await this.skipIfSingleDuplicate(tx, campaign, admin, now);
    if (duplicateOf) return { id: duplicateOf, replayed: true };
    const at = plan.kind === 'schedule' ? plan.at : now;
    const started = await tx.v1PushCampaign.update({
      where: { id: campaign.id },
      data: {
        status: plan.kind === 'schedule' ? 'scheduled' : 'sending', version: { increment: 1 }, submittedAt: now, estimatedRecipients: 1,
        scheduledAt: plan.kind === 'schedule' ? plan.at : null, nightDeferred: plan.kind === 'schedule' && plan.nightDeferred,
      },
    });
    await enqueueCampaignDelivery(tx, started, 0, at);
    await this.audit(tx, admin, started, 'push_campaign.send_single', campaign.status, started.status);
    return { id: campaign.id, replayed: false };
  }

  /** 승인. 작성자가 아닌 owner·ops(광고가 아니면 작성자인 owner 도), 광고성은 owner 만. 밤이면 다음 9시로 예약하고, 미뤄 둔 9시가 지났으면 `lateSend` 를 요구한다. */
  async approve(id: string, dto: PushCampaignApproveDto, approver: V1ActiveAdmin) {
    const now = new Date();
    const late = dto.lateSend === 'now' ? { mode: 'now' as const }
      : dto.lateSend === 'reschedule' ? { mode: 'reschedule' as const, at: new Date(dto.rescheduleAt as string) } : undefined;
    const outcome = await this.prisma.$transaction(async (tx) => {
      const campaign = await this.lock(tx, id);
      this.requireReviewer(campaign, approver, canApproveOwnCampaign(campaign, approver));
      this.requireVersion(campaign, dto.expectedVersion);
      if (campaign.expiresAt && campaign.expiresAt <= now) return this.expire(tx, campaign);
      await this.requireAdvertisingAllowed(tx, campaign, approver);
      const plan = planAtApproval({
        requestedSendAt: campaign.requestedSendAt, scheduledAt: campaign.scheduledAt, nightDeferred: campaign.nightDeferred,
        urgent: campaign.urgentReason !== null, advertisement: campaign.isAdvertisement,
      }, now, late);
      if (plan.kind === 'error') {
        if (plan.error.code === 'CAMPAIGN_EXPIRED') return this.expire(tx, campaign);
        return timingFail(plan.error);
      }
      const approved = await tx.v1PushCampaign.update({
        where: { id },
        data: {
          status: plan.kind === 'schedule' ? 'scheduled' : 'sending', approvedByAdminUserId: approver.id, approvedAt: now,
          scheduledAt: plan.kind === 'schedule' ? plan.at : null, nightDeferred: plan.kind === 'schedule' && plan.nightDeferred,
        },
      });
      await enqueueCampaignDelivery(tx, approved, 0, plan.kind === 'schedule' ? plan.at : now);
      await this.audit(tx, approver, approved, 'push_campaign.approve', 'pending_approval', approved.status, {
        sendAt: (plan.kind === 'schedule' ? plan.at : now).toISOString(), nightDeferred: approved.nightDeferred, ...(late ? { lateSend: late.mode } : {}),
        ...urgentAudit(campaign),
      }, campaign.urgentReason);
      return 'approved' as const;
    });
    if (outcome === 'expired') fail(ConflictException, 'CAMPAIGN_EXPIRED', '승인 요청이 만료됐어요. 작성자가 다시 요청해야 해요.');
    return this.reader.detail(id, approver);
  }

  async reject(id: string, dto: PushCampaignRejectDto, reviewer: V1ActiveAdmin) {
    const reason = dto.reason.trim();
    if (!reason) fail(BadRequestException, 'CAMPAIGN_REJECT_REASON_REQUIRED', '반려 사유를 적어 주세요.');
    await this.prisma.$transaction(async (tx) => {
      const campaign = await this.lock(tx, id);
      this.requireReviewer(campaign, reviewer);
      this.requireVersion(campaign, dto.expectedVersion);
      const rejected = await tx.v1PushCampaign.update({
        where: { id },
        data: { status: 'rejected', rejectedByAdminUserId: reviewer.id, rejectedAt: new Date(), rejectionReason: reason },
      });
      await this.audit(tx, reviewer, rejected, 'push_campaign.reject', 'pending_approval', 'rejected', undefined, reason);
      await this.notifyAdmins(tx, [campaign.createdByAdminUserId], `push-campaign:${id}:v${rejected.version}:rejected`, {
        title: '발송 요청이 반려됐어요', body: `「${campaign.title}」 · 사유: ${reason}`,
      });
    });
    return this.reader.detail(id, reviewer);
  }

  /** 초안·승인 대기·반려는 작성자가, 예약됨·발송 중은 쓰기 권한이 있는 운영자(광고성은 owner)가 취소한다. 이미 나간 알림은 회수하지 않는다. */
  async cancel(id: string, dto: PushCampaignVersionDto, admin: V1ActiveAdmin) {
    await this.prisma.$transaction(async (tx) => {
      const campaign = await this.lock(tx, id);
      // 화면이 본 판이 아니면(그 사이 고쳐서 다시 승인됨) 새 발송을 취소하지 않는다.
      this.requireVersion(campaign, dto.expectedVersion);
      if (campaign.status === 'scheduled' || campaign.status === 'sending') {
        if (campaign.isAdvertisement && admin.adminRole !== 'owner') fail(ForbiddenException, 'CAMPAIGN_AD_OWNER_ONLY', '광고 발송은 owner 만 다룰 수 있어요.');
      } else if (campaign.status === 'draft' || campaign.status === 'pending_approval' || campaign.status === 'rejected') {
        this.requireAuthor(campaign, admin);
      } else {
        fail(ConflictException, 'CAMPAIGN_NOT_CANCELLABLE', '이미 끝난 발송은 취소할 수 없어요.');
      }
      const cancelled = await tx.v1PushCampaign.update({
        where: { id }, data: { status: 'cancelled', cancelledAt: new Date(), cancelledByAdminUserId: admin.id },
      });
      await this.audit(tx, admin, cancelled, 'push_campaign.cancel', campaign.status, 'cancelled');
    });
    return this.reader.detail(id, admin);
  }

  /** 긴급 공지(Q-urgent=a): 승인 없이 바로, 밤에도 나간다. 사유 필수·감사 로그·다른 owner·ops 에게 알림함 안내. 광고성은 불가. */
  async sendUrgent(id: string, dto: PushCampaignVersionDto, admin: V1ActiveAdmin) {
    const now = new Date();
    const outcome = await this.prisma.$transaction(async (tx) => {
      const campaign = await this.lock(tx, id);
      this.requireAuthor(campaign, admin);
      this.requireVersion(campaign, dto.expectedVersion);
      if (!['draft', 'rejected', 'pending_approval'].includes(campaign.status)) fail(ConflictException, 'CAMPAIGN_NOT_SUBMITTABLE', '초안·반려·승인 대기 발송만 긴급으로 보낼 수 있어요.');
      // 만료 일감이 늦게 돌아도 승인과 같은 시점에 만료로 본다.
      if (campaign.status === 'pending_approval' && campaign.expiresAt && campaign.expiresAt <= now) return this.expire(tx, campaign);
      if (campaign.isAdvertisement) fail(BadRequestException, 'CAMPAIGN_AD_URGENT_NOT_ALLOWED', '광고는 긴급 공지로 보낼 수 없어요.');
      if (!campaign.urgentReason) fail(BadRequestException, 'CAMPAIGN_URGENT_REASON_REQUIRED', '긴급 공지 사유를 적어 주세요.');
      const single = campaign.target === 'user';
      if (single) {
        const duplicateOf = await this.skipIfSingleDuplicate(tx, campaign, admin, now);
        if (duplicateOf) return { replayedId: duplicateOf };
      }
      const estimatedRecipients = await this.countRecipients(campaign, now, tx);
      const sending = await tx.v1PushCampaign.update({
        where: { id },
        // 1명 발송은 요청 시각이 중복 방지 창의 기준이라 지금으로 둔다.
        data: { status: 'sending', version: { increment: 1 }, submittedAt: single ? now : campaign.submittedAt ?? now, expiresAt: null, scheduledAt: null, nightDeferred: false, estimatedRecipients },
      });
      await enqueueCampaignDelivery(tx, sending, 0, now);
      await this.audit(tx, admin, sending, 'push_campaign.urgent_send', campaign.status, 'sending', undefined, campaign.urgentReason);
      const others = await tx.v1AdminUser.findMany({
        where: { id: { not: admin.id }, status: 'active', adminRole: { in: ['owner', 'ops'] }, user: { accountStatus: 'active' } },
        select: { id: true },
      });
      await this.notifyAdmins(tx, others.map((row) => row.id), `push-campaign:${id}:urgent`, {
        title: '긴급 공지가 승인 없이 나갔어요', body: `「${campaign.title}」 · 사유: ${campaign.urgentReason}`,
      });
      return 'sent' as const;
    });
    if (outcome === 'expired') fail(ConflictException, 'CAMPAIGN_EXPIRED', '승인 요청이 만료됐어요. 새로 만들어 보내 주세요.');
    if (typeof outcome === 'object') return { ...(await this.reader.detail(outcome.replayedId, admin)), replayed: true };
    return this.reader.detail(id, admin);
  }

  /** 내 기기로 시험 발송 — 알림함에 남기지 않고 캠페인 집계에도 넣지 않는다. 광고 고정 틀 확인 전에도 된다(S09). */
  async testSend(id: string, admin: V1ActiveAdmin) {
    const campaign = await this.prisma.v1PushCampaign.findUnique({ where: { id } });
    if (!campaign) return fail(NotFoundException, 'CAMPAIGN_NOT_FOUND', '발송을 찾을 수 없어요.');
    if (campaign.isAdvertisement && admin.adminRole !== 'owner') fail(ForbiddenException, 'CAMPAIGN_AD_OWNER_ONLY', '광고 발송은 owner 만 다룰 수 있어요.');
    const content = deliveredContent(campaign);
    // 감사 기록이 먼저다 — 푸시 뒤에 기록이 실패하면 오류를 보고 다시 눌러 두 번 나간다.
    await this.adminContext.logAdminAction(admin, { action: 'push_campaign.test_send', targetType: 'push_campaign', targetId: id });
    const push = await this.webPush.sendToUser(admin.userId, { title: `[시험] ${content.title}`, body: content.body ?? undefined, url: campaign.deepLink ?? undefined });
    // A failed device lookup is not "no device": say so instead of showing a test send that reached nothing as done.
    if (push.errored || push.native.errored) {
      fail(ServiceUnavailableException, 'PUSH_TEST_SEND_LOOKUP_FAILED', '내 기기 목록을 확인하지 못해 일부 기기에 보내지 못했을 수 있어요. 잠시 뒤 다시 시도해 주세요.');
    }
    return { push };
  }

  /** 작성 중인 조건의 예상 인원. 발송과 같은 대상 계산을 쓴다. */
  async preview(dto: PushCampaignAudienceDto, admin: V1ActiveAdmin) {
    const data = await this.normalizeAudience(dto, admin);
    return this.counts(data as CampaignAudience, new Date());
  }

  /** 승인자가 보는 「방금 다시 센」 인원. */
  async audienceFor(id: string) {
    const campaign = await this.prisma.v1PushCampaign.findUnique({ where: { id } });
    if (!campaign) return fail(NotFoundException, 'CAMPAIGN_NOT_FOUND', '발송을 찾을 수 없어요.');
    return this.counts(campaign, new Date());
  }

  private async normalizeAudience(dto: PushCampaignAudienceDto, admin: V1ActiveAdmin) {
    const advertisement = dto.isAdvertisement === true;
    const bulk = dto.target !== 'user';
    const hasSegments = Boolean(dto.gender || dto.sportIds?.length || dto.regionIds?.length || dto.lastLoginRule || dto.joinedFrom || dto.joinedTo);
    if (!bulk && hasSegments) fail(BadRequestException, 'CAMPAIGN_SEGMENT_BULK_ONLY', '성별·종목·지역·로그인·가입 시기 조건은 여러 명에게 보낼 때만 고를 수 있어요.');
    if (dto.target !== 'competition' && dto.competitionId) {
      fail(BadRequestException, 'PUSH_COMPETITION_TARGET_ONLY', '대회·리그는 발송 대상을 「대회·리그 참가팀」으로 골랐을 때만 지정할 수 있어요.');
    }
    if ((dto.lastLoginRule === undefined) !== (dto.lastLoginDays === undefined)) {
      fail(BadRequestException, 'CAMPAIGN_LAST_LOGIN_INCOMPLETE', '마지막 로그인 조건은 기준과 일수를 함께 골라 주세요.');
    }
    const joinedFrom = dto.joinedFrom ? new Date(dto.joinedFrom) : null;
    const joinedTo = dto.joinedTo ? new Date(dto.joinedTo) : null;
    if (joinedFrom && joinedTo && joinedFrom >= joinedTo) fail(BadRequestException, 'CAMPAIGN_JOINED_RANGE_INVALID', '가입 시기의 시작이 끝보다 앞이어야 해요.');
    if (advertisement) {
      if (admin.adminRole !== 'owner') fail(ForbiddenException, 'CAMPAIGN_AD_OWNER_ONLY', '광고 발송은 owner 만 다룰 수 있어요.');
      if (!bulk) fail(BadRequestException, 'CAMPAIGN_AD_BULK_ONLY', '광고는 한 명에게 보낼 수 없어요. 내 기기로 시험 발송을 써 주세요.');
    }
    if (dto.target === 'competition') {
      const competition = await findTournamentOnSurface(this.prisma, [...ALL_COMPETITION_KINDS], { where: { id: dto.competitionId as string, deletedAt: null }, select: { id: true } });
      if (!competition) fail(NotFoundException, 'COMPETITION_NOT_FOUND', '대회·리그를 찾을 수 없어요.');
    }
    if (dto.target === 'user') {
      const user = await this.prisma.v1User.findUnique({ where: { id: dto.targetUserId as string }, select: { id: true } });
      if (!user) fail(NotFoundException, 'USER_NOT_FOUND', '회원을 찾을 수 없어요.');
    }
    return {
      target: dto.target,
      targetUserId: dto.target === 'user' ? (dto.targetUserId as string) : null,
      competitionId: dto.target === 'competition' ? (dto.competitionId as string) : null,
      gender: dto.gender ?? null,
      sportIds: [...new Set(dto.sportIds ?? [])],
      regionIds: [...new Set(dto.regionIds ?? [])],
      lastLoginRule: dto.lastLoginRule ?? null,
      lastLoginDays: dto.lastLoginDays ?? null,
      joinedFrom,
      joinedTo,
      isAdvertisement: advertisement,
    };
  }

  private async normalize(dto: PushCampaignWriteDto, admin: V1ActiveAdmin, now: Date): Promise<CampaignInput> {
    const audience = await this.normalizeAudience(dto, admin);
    const title = dto.title.trim();
    if (!title) fail(BadRequestException, 'CAMPAIGN_TITLE_REQUIRED', '제목을 적어 주세요.');
    const urgentReason = dto.urgentReason?.trim() || null;
    const requestedSendAt = dto.requestedSendAt ? new Date(dto.requestedSendAt) : null;
    if (requestedSendAt) {
      const error = checkRequestedSendAt(requestedSendAt, now, audience.isAdvertisement);
      if (error) timingFail(error);
    }
    if (urgentReason && requestedSendAt) fail(BadRequestException, 'CAMPAIGN_URGENT_IMMEDIATE_ONLY', '긴급 공지는 예약할 수 없어요. 바로 보내기로 골라 주세요.');
    if (audience.isAdvertisement) {
      if (urgentReason) fail(BadRequestException, 'CAMPAIGN_AD_URGENT_NOT_ALLOWED', '광고는 긴급 공지로 보낼 수 없어요.');
      if (dto.deepLink && !isAdEventLink(dto.deepLink)) {
        fail(BadRequestException, 'CAMPAIGN_AD_LINK_NOT_EVENT_PAGE', '광고 푸시는 앱 안 이벤트 페이지만 연결할 수 있어요.');
      }
      await this.requireTwoOwners(this.prisma);
    }
    return { ...audience, title, body: dto.body?.trim() || null, deepLink: dto.deepLink ?? null, requestedSendAt, urgentReason };
  }

  private async counts(audience: CampaignAudience, now: Date): Promise<{ audience: number; noticeOff: number; recipients: number }> {
    const where = campaignAudienceWhere(audience, now);
    const [total, noticeOff] = await Promise.all([
      this.prisma.v1User.count({ where }),
      this.prisma.v1User.count({ where: { AND: [where, NOTICE_OFF_WHERE] } }),
    ]);
    return { audience: total, noticeOff, recipients: total - noticeOff };
  }

  /** 초안에 남기는 예상 인원 — 저장한 시점의 값이고, 승인 요청과 승인 때 다시 센다. 1명 대상은 항상 1명이다. */
  private estimateRecipients(audience: CampaignInput, now: Date, tx: Tx): Promise<number> {
    return audience.target === 'user' ? Promise.resolve(1) : this.countRecipients(audience as CampaignAudience, now, tx);
  }

  private async countRecipients(campaign: CampaignAudience, now: Date, tx: Tx): Promise<number> {
    const where = campaignAudienceWhere(campaign, now);
    const [total, noticeOff] = await Promise.all([
      tx.v1User.count({ where }),
      tx.v1User.count({ where: { AND: [where, NOTICE_OFF_WHERE] } }),
    ]);
    return total - noticeOff;
  }

  private async expire(tx: Tx, campaign: V1PushCampaign): Promise<'expired'> {
    await tx.v1PushCampaign.update({ where: { id: campaign.id }, data: { status: 'expired' } });
    await tx.v1StatusChangeLog.create({
      data: { targetType: 'push_campaign', targetId: campaign.id, fromStatus: campaign.status, toStatus: 'expired', actorType: 'system', reason: 'approval_expired' },
    });
    return 'expired';
  }

  /** 행을 잠그고 읽는다 — 같은 발송에 대한 승인·수정·취소가 겹치면 한 줄로 선다. */
  private async lock(tx: Tx, id: string): Promise<V1PushCampaign> {
    await tx.$queryRaw`SELECT id FROM v1_push_campaigns WHERE id = ${id} FOR UPDATE`;
    const campaign = await tx.v1PushCampaign.findUnique({ where: { id } });
    if (!campaign) return fail(NotFoundException, 'CAMPAIGN_NOT_FOUND', '발송을 찾을 수 없어요.');
    return campaign;
  }

  private requireAuthor(campaign: V1PushCampaign, admin: V1ActiveAdmin): void {
    if (campaign.createdByAdminUserId !== admin.id) fail(ForbiddenException, 'CAMPAIGN_AUTHOR_ONLY', '작성자만 할 수 있어요.');
    if (campaign.isAdvertisement && admin.adminRole !== 'owner') fail(ForbiddenException, 'CAMPAIGN_AD_OWNER_ONLY', '광고 발송은 owner 만 다룰 수 있어요.');
  }

  private requireReviewer(campaign: V1PushCampaign, reviewer: V1ActiveAdmin, ownAllowed = false): void {
    if (campaign.status !== 'pending_approval') fail(ConflictException, 'CAMPAIGN_NOT_PENDING', '승인 대기 중인 발송이 아니에요.');
    if (campaign.createdByAdminUserId === reviewer.id && !ownAllowed) fail(ForbiddenException, 'CAMPAIGN_SELF_APPROVAL', '작성자 본인은 승인하거나 반려할 수 없어요.');
    if (campaign.isAdvertisement && reviewer.adminRole !== 'owner') fail(ForbiddenException, 'CAMPAIGN_AD_OWNER_ONLY', '광고 발송은 owner 만 승인할 수 있어요.');
  }

  private requireVersion(campaign: V1PushCampaign, expected: number): void {
    if (campaign.version !== expected) {
      fail(ConflictException, 'CAMPAIGN_VERSION_CONFLICT', '그 사이 내용이 바뀌었어요. 새로 불러온 뒤 다시 확인해 주세요.', { currentVersion: campaign.version });
    }
  }

  /** 광고성(S08~S12): owner 가 2명 이상이어야 하고(Q-adowner=a), 고정 틀을 법무가 확인하기 전에는 실제로 보낼 수 없다. */
  private async requireAdvertisingAllowed(tx: Tx, campaign: Pick<V1PushCampaign, 'isAdvertisement'>, admin: V1ActiveAdmin): Promise<void> {
    if (!campaign.isAdvertisement) return;
    if (admin.adminRole !== 'owner') fail(ForbiddenException, 'CAMPAIGN_AD_OWNER_ONLY', '광고 발송은 owner 만 다룰 수 있어요.');
    if (!isAdTemplateApproved()) fail(ConflictException, 'CAMPAIGN_AD_TEMPLATE_UNAPPROVED', '광고 문구 틀을 법무가 확인하기 전이라 시험 발송만 할 수 있어요.');
    await this.requireTwoOwners(tx);
  }

  private async requireTwoOwners(tx: Tx | PrismaService): Promise<void> {
    const owners = await tx.v1AdminUser.count({ where: { adminRole: 'owner', status: 'active', user: { accountStatus: 'active' } } });
    if (owners < 2) fail(ConflictException, 'CAMPAIGN_AD_NEEDS_TWO_OWNERS', '광고는 owner 두 명이 작성·승인해야 해요. owner 가 2명이 될 때까지 보낼 수 없어요.');
  }

  private async audit(
    tx: Tx, admin: V1ActiveAdmin, campaign: V1PushCampaign, action: string, fromStatus: string | null, toStatus: string,
    extra?: Record<string, string | number | boolean>, reason?: string | null,
  ): Promise<void> {
    await this.adminContext.logAdminAction(admin, {
      action, targetType: 'push_campaign', targetId: campaign.id, fromStatus, toStatus, reason: reason ?? null,
      afterJson: { version: campaign.version, title: campaign.title, target: campaign.target, isAdvertisement: campaign.isAdvertisement, ...extra },
    }, tx);
  }

  /** 어드민 계정의 알림함에 남기는 운영 안내. 푸시는 보내지 않는다. */
  private async notifyAdmins(tx: Tx, adminIds: string[], keyPrefix: string, content: { title: string; body: string }): Promise<void> {
    if (adminIds.length === 0) return;
    const admins = await tx.v1AdminUser.findMany({ where: { id: { in: adminIds } }, select: { id: true, userId: true } });
    await tx.v1Notification.createMany({
      data: admins.map((row) => ({
        recipientUserId: row.userId, targetType: 'system' as const, targetId: null, title: content.title, body: content.body,
        deepLink: ADMIN_PUSH_PAGE, businessKey: `${keyPrefix}:${row.id}`,
      })),
      skipDuplicates: true,
    });
  }
}
