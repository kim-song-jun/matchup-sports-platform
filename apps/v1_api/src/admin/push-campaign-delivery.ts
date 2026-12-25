import { Logger } from '@nestjs/common';
import type { Prisma, V1PushCampaign } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { quietHoursEndAfter } from '../common/quiet-hours';
import type { PushDeliverySummary, WebPushService } from '../notifications/web-push.service';
import type { PrismaService } from '../prisma/prisma.service';
import type { GameOperationHandler } from '../jobs/v1-game-operations-worker.service';
import { buildPushAudienceWhere, type PushAudienceGender } from './admin-push-audience';
import { advertisingBody, advertisingTitle } from '../marketing-consent/advertising-message';
import { canSendAt, isAdTemplateApproved } from './push-campaign-policy';

export const PUSH_CAMPAIGN_DELIVER_TYPE = 'PUSH_CAMPAIGN_DELIVER';
export const PUSH_CAMPAIGN_EXPIRE_TYPE = 'PUSH_CAMPAIGN_EXPIRE';
/** 한 청크에서 알림을 만드는 수신자 수. 워커 트랜잭션 시간 한도(15초) 안에 넉넉히 끝나는 크기다. */
export const PUSH_CAMPAIGN_CHUNK_SIZE = 100;
/** 다음 청크까지 두는 간격 — 앞 청크의 푸시(커밋 뒤 발송)가 쌓이지 않게 한다. */
const NEXT_CHUNK_DELAY_MS = 2_000;
/** 커밋 뒤 푸시를 한 번에 보내는 수. 예전 즉시 발송의 동시성 상한과 같다. */
const PUSH_CONCURRENCY = 30;

const logger = new Logger('PushCampaignDelivery');

type CampaignEventPayload = { campaignId: string; version: number; chunk?: number };

/** 수신자별 알림 행의 업무 키 — 같은 캠페인이 같은 사람에게 두 번 가지 않는 DB 제약이다. */
export function campaignNotificationKey(campaignId: string, userId: string): string {
  return `push-campaign:${campaignId}:${userId}`;
}

/** 실제로 나가는 제목·본문. 광고성은 공용 광고 틀(「(광고)」 머리·수신거부 안내)을 씌운다. */
export function deliveredContent(campaign: Pick<V1PushCampaign, 'title' | 'body' | 'isAdvertisement'>): { title: string; body: string | null } {
  if (!campaign.isAdvertisement) return { title: campaign.title.trim(), body: campaign.body };
  return { title: advertisingTitle(campaign.title), body: advertisingBody(campaign.body ?? '') };
}

/** 대상 계산에 쓰는 캠페인 필드 — 미리보기(아직 저장 전)와 발송이 같은 함수를 쓴다. */
export type CampaignAudience = Pick<V1PushCampaign,
  'target' | 'targetUserId' | 'competitionId' | 'gender' | 'sportIds' | 'regionIds' | 'lastLoginRule' | 'lastLoginDays' | 'joinedFrom' | 'joinedTo' | 'isAdvertisement'>;

export function campaignAudienceWhere(campaign: CampaignAudience, now: Date): Prisma.V1UserWhereInput {
  if (campaign.target === 'user') return { id: campaign.targetUserId ?? '', accountStatus: 'active' };
  return buildPushAudienceWhere({
    target: campaign.target,
    competitionId: campaign.competitionId ?? undefined,
    gender: (campaign.gender ?? undefined) as PushAudienceGender | undefined,
    segments: {
      sportIds: campaign.sportIds,
      regionIds: campaign.regionIds,
      lastLogin: campaign.lastLoginRule && campaign.lastLoginDays !== null ? { rule: campaign.lastLoginRule, days: campaign.lastLoginDays } : undefined,
      joinedFrom: campaign.joinedFrom ?? undefined,
      joinedTo: campaign.joinedTo ?? undefined,
    },
    advertisement: campaign.isAdvertisement,
    now,
  });
}

export async function enqueueCampaignDelivery(tx: Prisma.TransactionClient, campaign: { id: string; version: number }, chunk: number, availableAt: Date, suffix = ''): Promise<void> {
  await tx.v1OutboxEvent.createMany({
    data: [{
      businessKey: `push-campaign:${campaign.id}:v${campaign.version}:chunk:${chunk}${suffix}`,
      aggregateType: 'V1_PUSH_CAMPAIGN',
      aggregateId: campaign.id,
      type: PUSH_CAMPAIGN_DELIVER_TYPE,
      payload: { campaignId: campaign.id, version: campaign.version, chunk },
      availableAt,
    }],
    skipDuplicates: true,
  });
}

export async function enqueueCampaignExpiry(tx: Prisma.TransactionClient, campaign: { id: string; version: number }, expiresAt: Date): Promise<void> {
  await tx.v1OutboxEvent.createMany({
    data: [{
      businessKey: `push-campaign:${campaign.id}:v${campaign.version}:expire`,
      aggregateType: 'V1_PUSH_CAMPAIGN',
      aggregateId: campaign.id,
      type: PUSH_CAMPAIGN_EXPIRE_TYPE,
      payload: { campaignId: campaign.id, version: campaign.version },
      availableAt: expiresAt,
    }],
    skipDuplicates: true,
  });
}

function readPayload(payload: unknown): CampaignEventPayload | null {
  if (payload === null || typeof payload !== 'object') return null;
  const { campaignId, version, chunk } = payload as Record<string, unknown>;
  if (typeof campaignId !== 'string' || typeof version !== 'number') return null;
  return { campaignId, version, chunk: typeof chunk === 'number' ? chunk : undefined };
}

/**
 * 예약·대량 발송과 승인 대기 만료를 아웃박스 워커에서 처리한다.
 *
 * 청크 하나가 트랜잭션 하나다: 다음 수신자 100명의 알림 행·커서·집계·다음 청크 일감을 함께 커밋하므로, 워커가 죽으면
 * 그 청크가 통째로 다시 돈다. 같은 사람의 알림 행은 업무 키로 한 번만 생기고, 푸시는 이번에 새로 생긴 행에만 커밋 뒤에
 * 보낸다 — 재시도·재개가 중복 발송을 만들지 않는다. 커밋 뒤 푸시 도중 프로세스가 죽으면 그 푸시는 다시 보내지 않는다
 * (알림함에는 남는다).
 */
export class PushCampaignDeliveryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly webPush?: WebPushService,
    private readonly env: NodeJS.ProcessEnv = process.env,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  readonly expireHandler: GameOperationHandler = async (claim, tx) => {
    const payload = readPayload(claim.payload);
    if (!payload) return;
    const now = this.clock();
    const expired = await tx.v1PushCampaign.updateMany({
      where: { id: payload.campaignId, version: payload.version, status: 'pending_approval', expiresAt: { lte: now } },
      data: { status: 'expired' },
    });
    if (expired.count === 0) return;
    await tx.v1StatusChangeLog.create({
      data: { targetType: 'push_campaign', targetId: payload.campaignId, fromStatus: 'pending_approval', toStatus: 'expired', actorType: 'system', reason: 'approval_expired' },
    });
  };

  readonly deliverHandler: GameOperationHandler = async (claim, tx) => {
    const payload = readPayload(claim.payload);
    if (!payload || payload.chunk === undefined) return;
    // 같은 발송의 청크와 취소·수정이 겹치면 한 줄로 세운다. 뒤에 온 쪽은 바뀐 상태를 보고 멈춘다.
    await tx.$queryRaw`SELECT id FROM v1_push_campaigns WHERE id = ${payload.campaignId} FOR UPDATE`;
    const campaign = await tx.v1PushCampaign.findUnique({ where: { id: payload.campaignId } });
    // 고쳐서 다시 승인받았거나(판 번호가 다름) 취소된 발송의 남은 일감, 같은 청크의 중복 일감은 아무것도 하지 않는다.
    if (!campaign || campaign.version !== payload.version || campaign.deliveryChunk !== payload.chunk) return;
    if (campaign.status !== 'scheduled' && campaign.status !== 'sending') return;

    const now = this.clock();
    if (campaign.isAdvertisement && !isAdTemplateApproved(this.env)) {
      // 승인 뒤 고정 틀 확인 설정이 꺼졌다. 실제 회원에게 보내지 않고 멈춘다.
      await this.stop(tx, campaign, 'ad_template_unapproved');
      return;
    }
    if (!canSendAt(now, { urgent: campaign.urgentReason !== null, advertisement: campaign.isAdvertisement })) {
      const resumeAt = quietHoursEndAfter(now);
      await enqueueCampaignDelivery(tx, campaign, payload.chunk, resumeAt, `:after:${resumeAt.toISOString()}`);
      return;
    }
    // 시작 시각은 첫 청크에서 한 번 고정한다 — 결과 공개 기준이고, 마지막 로그인 같은 상대 조건의 경계 시각이다.
    // 수신자 집합은 고정하지 않는다: 회원마다 자기 차례에 조건(로그인·소속·광고 동의·공지 알림·탈퇴)을 다시 확인받고, 업무 키로 두 번 받지 않는다.
    const startedAt = campaign.sendStartedAt ?? now;
    if (campaign.sendStartedAt === null) {
      const started = await tx.v1PushCampaign.updateMany({
        where: { id: campaign.id, version: campaign.version, status: campaign.status, sendStartedAt: null },
        data: { status: 'sending', sendStartedAt: startedAt },
      });
      if (started.count === 0) return;
    }
    await this.deliverChunk(tx, campaign, payload.chunk, startedAt, claim.afterCommit);
  };

  private async deliverChunk(
    tx: Prisma.TransactionClient,
    campaign: V1PushCampaign,
    chunk: number,
    startedAt: Date,
    afterCommit: Array<() => void | Promise<void>> | undefined,
  ): Promise<void> {
    const where = campaignAudienceWhere(campaign, startedAt);
    const page = await tx.v1User.findMany({
      where: campaign.deliveryCursor ? { AND: [where, { id: { gt: campaign.deliveryCursor } }] } : where,
      orderBy: { id: 'asc' },
      take: PUSH_CAMPAIGN_CHUNK_SIZE,
      select: { id: true, notificationPreference: { select: { noticeEnabled: true } } },
    });
    const enabled = page.filter((row) => row.notificationPreference?.noticeEnabled !== false);
    const keys = enabled.map((row) => campaignNotificationKey(campaign.id, row.id));
    const existing = new Set((await tx.v1Notification.findMany({ where: { businessKey: { in: keys } }, select: { businessKey: true } })).map((row) => row.businessKey));
    const content = deliveredContent(campaign);
    const fresh = enabled
      .filter((row) => !existing.has(campaignNotificationKey(campaign.id, row.id)))
      .map((row) => ({ id: randomUUID(), userId: row.id }));
    if (fresh.length > 0) {
      await tx.v1Notification.createMany({
        data: fresh.map((row) => ({
          id: row.id,
          recipientUserId: row.userId,
          targetType: 'notice' as const,
          targetId: null,
          pushCampaignId: campaign.id,
          title: content.title,
          body: content.body,
          deepLink: campaign.deepLink,
          businessKey: campaignNotificationKey(campaign.id, row.userId),
        })),
        skipDuplicates: true,
      });
    }
    const done = page.length < PUSH_CAMPAIGN_CHUNK_SIZE;
    const now = this.clock();
    const advanced = await tx.v1PushCampaign.updateMany({
      where: { id: campaign.id, version: campaign.version, deliveryChunk: chunk, status: 'sending' },
      data: {
        deliveryCursor: page.at(-1)?.id ?? campaign.deliveryCursor,
        deliveryChunk: chunk + 1,
        recipientCount: { increment: fresh.length },
        skippedCount: { increment: page.length - enabled.length },
        ...(done ? { status: 'sent' as const, sentAt: now } : {}),
      },
    });
    // 같은 순간 취소됐으면 이 청크를 되돌린다 — 취소 뒤에 알림이 생기지 않게.
    if (advanced.count === 0) throw new Error(`push campaign ${campaign.id} changed during chunk ${chunk}`);
    if (done) {
      await tx.v1StatusChangeLog.create({
        data: { targetType: 'push_campaign', targetId: campaign.id, fromStatus: 'sending', toStatus: 'sent', actorType: 'system', reason: 'delivery_completed' },
      });
    } else {
      await enqueueCampaignDelivery(tx, campaign, chunk + 1, new Date(now.getTime() + NEXT_CHUNK_DELAY_MS));
    }
    const push = () => this.push(campaign, content, fresh, campaign.deepLink);
    if (afterCommit) afterCommit.push(push);
    else await push();
  }

  private async stop(tx: Prisma.TransactionClient, campaign: V1PushCampaign, reason: string): Promise<void> {
    const stopped = await tx.v1PushCampaign.updateMany({
      where: { id: campaign.id, version: campaign.version, status: campaign.status },
      data: { status: 'cancelled', cancelledAt: this.clock() },
    });
    if (stopped.count === 0) return;
    await tx.v1StatusChangeLog.create({
      data: { targetType: 'push_campaign', targetId: campaign.id, fromStatus: campaign.status, toStatus: 'cancelled', actorType: 'system', reason },
    });
  }

  /** 커밋 뒤 푸시. 결과는 캠페인 집계에 더한다 — 실패해도 알림 행은 이미 남아 있다. */
  private async push(campaign: V1PushCampaign, content: { title: string; body: string | null }, rows: Array<{ id: string; userId: string }>, url: string | null): Promise<void> {
    if (!this.webPush || rows.length === 0) return;
    const tally = { webSubscriptions: 0, webDelivered: 0, webFailed: 0, nativeDevices: 0, nativeDelivered: 0, nativeFailed: 0 };
    for (let start = 0; start < rows.length; start += PUSH_CONCURRENCY) {
      const batch = rows.slice(start, start + PUSH_CONCURRENCY);
      const results = await Promise.all(batch.map((row) => this.webPush!
        .sendToUser(row.userId, { title: content.title, body: content.body ?? undefined, url: url ?? undefined, notificationId: row.id })
        .catch((error: unknown): PushDeliverySummary | null => {
          logger.warn(`push campaign ${campaign.id} push failed for one recipient: ${String(error)}`);
          return null;
        })));
      for (const summary of results) {
        if (!summary) continue;
        // A channel whose subscriptions or devices could not be looked up counts this recipient as one failure there,
        // rather than as a recipient with nothing registered.
        if (summary.errored || summary.native.errored) {
          logger.warn(`push campaign ${campaign.id} could not look up a recipient's ${summary.errored ? 'web subscriptions' : 'app devices'}`);
        }
        tally.webSubscriptions += summary.subscriptions;
        tally.webDelivered += summary.delivered;
        tally.webFailed += summary.failed + (summary.errored ? 1 : 0);
        tally.nativeDevices += summary.native.devices;
        tally.nativeDelivered += summary.native.delivered;
        tally.nativeFailed += summary.native.failed + (summary.native.errored ? 1 : 0);
      }
    }
    await this.prisma.v1PushCampaign.update({
      where: { id: campaign.id },
      data: {
        webSubscriptions: { increment: tally.webSubscriptions },
        webDelivered: { increment: tally.webDelivered },
        webFailed: { increment: tally.webFailed },
        nativeDevices: { increment: tally.nativeDevices },
        nativeDelivered: { increment: tally.nativeDelivered },
        nativeFailed: { increment: tally.nativeFailed },
      },
    });
  }
}
