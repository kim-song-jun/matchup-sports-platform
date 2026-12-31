import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { V1ActiveAdmin } from '../common/admin-context.service';
import { PrismaService } from '../prisma/prisma.service';
import { ALL_COMPETITION_KINDS, findTournamentOnSurface } from '../tournaments/tournament-surface-lookup';
import type { AdminPushHistoryService } from './admin-push-history.service';
import type { PushCampaignListQueryDto } from './dto/push-campaign.dto';
import { deliveredContent } from './push-campaign-delivery';
import { canApproveOwnCampaign, isAdTemplateApproved } from './push-campaign-policy';

const adminSelect = { id: true, adminRole: true, user: { select: { profile: { select: { nickname: true, displayName: true } } } } } satisfies Prisma.V1AdminUserSelect;
const campaignInclude = {
  createdByAdminUser: { select: adminSelect },
  approvedByAdminUser: { select: adminSelect },
  rejectedByAdminUser: { select: adminSelect },
  cancelledByAdminUser: { select: adminSelect },
} satisfies Prisma.V1PushCampaignInclude;
type CampaignRow = Prisma.V1PushCampaignGetPayload<{ include: typeof campaignInclude }>;
type AdminRow = Prisma.V1AdminUserGetPayload<{ select: typeof adminSelect }>;

const SENT_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function person(row: AdminRow | null) {
  if (!row) return null;
  return { adminUserId: row.id, name: row.user.profile?.nickname ?? row.user.profile?.displayName ?? null, role: row.adminRole };
}

/** 목록·상세에서 이 운영자가 무엇을 할 수 있는지. 서버 판정(PushCampaignsService)과 같은 규칙이고, 화면은 버튼을 숨기는 데만 쓴다. */
function permissions(row: CampaignRow, viewer: V1ActiveAdmin) {
  const author = row.createdByAdminUserId === viewer.id;
  const mutator = viewer.adminRole !== 'support';
  const adOk = !row.isAdvertisement || viewer.adminRole === 'owner';
  const editable = ['draft', 'rejected', 'pending_approval', 'scheduled'].includes(row.status);
  const beforeSend = ['draft', 'rejected', 'pending_approval'].includes(row.status);
  return {
    canEdit: author && mutator && adOk && editable,
    canSubmit: author && mutator && adOk && (row.status === 'draft' || row.status === 'rejected'),
    canApprove: mutator && (!author || canApproveOwnCampaign(row, viewer)) && adOk && row.status === 'pending_approval',
    canReject: mutator && !author && adOk && row.status === 'pending_approval',
    canCancel: mutator && adOk && (['scheduled', 'sending'].includes(row.status) || (author && beforeSend)),
    canSendUrgent: author && mutator && !row.isAdvertisement && row.urgentReason !== null && beforeSend,
    canTestSend: mutator && adOk,
  };
}

type Engagement = { opened: number; read: number };
const NO_ENGAGEMENT: Engagement = { opened: 0, read: 0 };

/** 1명 대상 발송의 받는 회원 이름. 이메일·전화번호는 읽지 않는다. */
type TargetNames = ReadonlyMap<string, string | null>;
const NO_TARGET_NAMES: TargetNames = new Map();

function summary(row: CampaignRow, engagement: Engagement | null, targetNames: TargetNames) {
  return {
    source: 'campaign' as const,
    id: row.id,
    status: row.status,
    version: row.version,
    title: row.title,
    isAdvertisement: row.isAdvertisement,
    urgent: row.urgentReason !== null,
    target: row.target,
    targetUserId: row.targetUserId,
    targetUserName: row.targetUserId ? targetNames.get(row.targetUserId) ?? null : null,
    competitionId: row.competitionId,
    gender: row.gender,
    sportIds: row.sportIds,
    regionIds: row.regionIds,
    lastLoginRule: row.lastLoginRule,
    lastLoginDays: row.lastLoginDays,
    joinedFrom: row.joinedFrom,
    joinedTo: row.joinedTo,
    requestedSendAt: row.requestedSendAt,
    scheduledAt: row.scheduledAt,
    nightDeferred: row.nightDeferred,
    estimatedRecipients: row.estimatedRecipients,
    createdBy: person(row.createdByAdminUser),
    approvedBy: person(row.approvedByAdminUser),
    createdAt: row.createdAt,
    submittedAt: row.submittedAt,
    expiresAt: row.expiresAt,
    sentAt: row.sentAt,
    /** 알림함에 만든 수. 발송을 시작하기 전에는 0 이다. */
    recipients: row.recipientCount,
    /** 푸시를 눌러 연 인원(pushOpenedAt). 발송 시작 전·옛 발송은 null 이다. */
    opened: engagement?.opened ?? null,
    /** 알림함에서 읽은 인원(readAt) — 푸시로 연 사람도 읽음으로 남으므로 opened 를 포함한다. */
    read: engagement?.read ?? null,
  };
}

function encodeCursor(at: Date, id: string): string {
  return Buffer.from(JSON.stringify({ at: at.toISOString(), id })).toString('base64url');
}

function decodeCursor(value: string): { at: Date; id: string } {
  try {
    if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error('encoding');
    const decoded = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as { at?: unknown; id?: unknown };
    const at = typeof decoded.at === 'string' ? new Date(decoded.at) : new Date(NaN);
    if (!Number.isFinite(at.getTime()) || typeof decoded.id !== 'string' || !UUID.test(decoded.id)) throw new Error('cursor');
    return { at, id: decoded.id };
  } catch {
    throw new BadRequestException({ code: 'INVALID_CURSOR', message: '목록의 페이지 정보가 올바르지 않아요.' });
  }
}

@Injectable()
export class PushCampaignReader {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * 보드의 칸별 목록. `sent` 는 캠페인 이전의 즉시 발송 이력(감사 로그)도 「발송됨」으로 함께 내려 준다(source: legacy) —
   * 두 출처를 같은 (시각, id) 내림차순 키로 합친다. `scope` 를 고르면 캠페인만 본다.
   */
  async list(query: PushCampaignListQueryDto, viewer: V1ActiveAdmin, history: AdminPushHistoryService) {
    const limit = query.limit ?? 20;
    const sent = query.status === 'sent';
    const orderKey = sent ? 'sentAt' : 'createdAt';
    const where: Prisma.V1PushCampaignWhereInput[] = [];
    if (query.status) where.push({ status: query.status });
    if (query.scope === 'created') where.push({ createdByAdminUserId: viewer.id });
    if (query.scope === 'approval') where.push(this.awaitingApprovalWhere(viewer));
    if (query.cursor) {
      const cursor = decodeCursor(query.cursor);
      where.push({ OR: [{ [orderKey]: { lt: cursor.at } }, { [orderKey]: cursor.at, id: { lt: cursor.id } }] });
    }
    const rows = await this.prisma.v1PushCampaign.findMany({
      where: { AND: where },
      include: campaignInclude,
      orderBy: [{ [orderKey]: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });
    const [engagement, targetNames] = await Promise.all([
      this.engagementCounts(rows.filter((row) => row.sendStartedAt !== null).map((row) => row.id)),
      this.targetUserNames(rows),
    ]);
    type Item = { at: Date; id: string; value: unknown };
    let items: Item[] = rows.map((row) => ({
      at: (sent ? row.sentAt : row.createdAt) as Date,
      id: row.id,
      value: summary(row, row.sendStartedAt ? engagement.get(row.id) ?? NO_ENGAGEMENT : null, targetNames),
    }));
    let legacyHasMore = false;
    if (sent && !query.scope) {
      const legacy = await history.list({ limit, cursor: query.cursor });
      legacyHasMore = legacy.pageInfo.hasNextPage;
      items = items.concat(legacy.items.map((item) => ({
        at: item.createdAt,
        id: item.id,
        value: {
          source: 'legacy' as const, id: item.id, status: 'sent' as const, title: item.title, isAdvertisement: false, urgent: false,
          target: item.target, targetUserId: item.recipientUserId, competitionId: item.competition?.id ?? null, gender: item.gender,
          createdBy: item.sender, sentAt: item.createdAt, recipients: item.sent, skipped: item.skipped, failed: item.failed, opened: null, read: null,
        },
      })));
      items.sort((a, b) => b.at.getTime() - a.at.getTime() || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
    }
    const page = items.slice(0, limit);
    const hasNextPage = items.length > limit || legacyHasMore;
    const last = page.at(-1);
    return {
      items: page.map((item) => item.value),
      pageInfo: { hasNextPage, nextCursor: hasNextPage && last ? encodeCursor(last.at, last.id) : null },
    };
  }

  /** 보드 칸의 숫자와 사이드바 배지. 발송됨은 최근 7일이고, 칸 목록과 같게 캠페인 이전의 즉시 발송 이력도 센다. */
  async summary(viewer: V1ActiveAdmin, history: AdminPushHistoryService) {
    const since = new Date(Date.now() - SENT_WINDOW_MS);
    const [grouped, sentRecent, legacyRecent, awaitingMyApproval] = await Promise.all([
      this.prisma.v1PushCampaign.groupBy({ by: ['status'], where: { status: { in: ['draft', 'pending_approval', 'scheduled', 'sending'] } }, _count: { _all: true } }),
      this.prisma.v1PushCampaign.count({ where: { status: 'sent', sentAt: { gte: since } } }),
      history.countSince(since),
      viewer.adminRole === 'support' ? Promise.resolve(0) : this.prisma.v1PushCampaign.count({ where: this.awaitingApprovalWhere(viewer) }),
    ]);
    const count = (status: string) => grouped.find((row) => row.status === status)?._count._all ?? 0;
    return {
      draft: count('draft'), pendingApproval: count('pending_approval'), scheduled: count('scheduled'), sending: count('sending'),
      sentLast7Days: sentRecent + legacyRecent, awaitingMyApproval, adTemplateApproved: isAdTemplateApproved(),
    };
  }

  async detail(id: string, viewer: V1ActiveAdmin) {
    const row = await this.prisma.v1PushCampaign.findUnique({ where: { id }, include: campaignInclude });
    if (!row) throw new NotFoundException({ code: 'CAMPAIGN_NOT_FOUND', message: '발송을 찾을 수 없어요.' });
    const started = row.sendStartedAt !== null;
    const [engagement, competition, logs, targetNames] = await Promise.all([
      started ? this.engagementCounts([row.id]).then((map) => map.get(row.id) ?? NO_ENGAGEMENT) : Promise.resolve(null),
      row.competitionId
        ? findTournamentOnSurface(this.prisma, [...ALL_COMPETITION_KINDS], { where: { id: row.competitionId }, select: { id: true, title: true } })
        : Promise.resolve(null),
      this.prisma.v1AdminActionLog.findMany({
        where: { targetType: 'push_campaign', targetId: id },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: 50,
        select: { action: true, createdAt: true, reason: true, adminUser: { select: adminSelect } },
      }),
      this.targetUserNames([row]),
    ]);
    return {
      ...summary(row, engagement, targetNames),
      body: row.body,
      deepLink: row.deepLink,
      urgentReason: row.urgentReason,
      /** 실제로 나가는(나간) 모양 — 광고성은 고정 틀을 씌운 제목·본문이다. */
      delivered: deliveredContent(row),
      competition,
      rejectedBy: person(row.rejectedByAdminUser),
      rejectedAt: row.rejectedAt,
      rejectionReason: row.rejectionReason,
      cancelledBy: person(row.cancelledByAdminUser),
      cancelledAt: row.cancelledAt,
      approvedAt: row.approvedAt,
      sendStartedAt: row.sendStartedAt,
      results: started ? {
        recipients: row.recipientCount,
        skipped: row.skippedCount,
        opened: engagement?.opened ?? 0,
        read: engagement?.read ?? 0,
        push: {
          web: { subscriptions: row.webSubscriptions, delivered: row.webDelivered, failed: row.webFailed },
          native: { devices: row.nativeDevices, delivered: row.nativeDelivered, failed: row.nativeFailed },
        },
      } : null,
      history: logs.map((log) => ({ action: log.action, at: log.createdAt, by: person(log.adminUser), reason: log.reason })),
      viewer: permissions(row, viewer),
      adTemplateApproved: isAdTemplateApproved(),
    };
  }

  /** 1명 대상 행들의 받는 회원 이름(닉네임, 없으면 표시 이름) — 한 번에 조회한다. */
  private async targetUserNames(rows: Array<Pick<CampaignRow, 'targetUserId'>>): Promise<TargetNames> {
    const ids = [...new Set(rows.flatMap((row) => (row.targetUserId ? [row.targetUserId] : [])))];
    if (ids.length === 0) return NO_TARGET_NAMES;
    const users = await this.prisma.v1User.findMany({ where: { id: { in: ids } }, select: { id: true, profile: { select: { nickname: true, displayName: true } } } });
    return new Map(users.map((user) => [user.id, user.profile?.nickname || user.profile?.displayName || null]));
  }

  /** 이 운영자가 승인할 수 있는 승인 대기 — ops 는 남이 만든 광고 아닌 것, owner 는 남이 만든 것과 자기가 만든 광고 아닌 것. */
  private awaitingApprovalWhere(viewer: V1ActiveAdmin): Prisma.V1PushCampaignWhereInput {
    if (viewer.adminRole === 'support') return { id: { in: [] } };
    return {
      status: 'pending_approval',
      ...(viewer.adminRole === 'owner'
        ? { OR: [{ createdByAdminUserId: { not: viewer.id } }, { isAdvertisement: false }] }
        : { createdByAdminUserId: { not: viewer.id }, isAdvertisement: false }),
    };
  }

  /** 캠페인별 푸시 열람(pushOpenedAt)·알림함 읽음(readAt) 인원. */
  private async engagementCounts(ids: string[]): Promise<Map<string, Engagement>> {
    if (ids.length === 0) return new Map();
    const count = (where: Prisma.V1NotificationWhereInput) => this.prisma.v1Notification.groupBy({
      by: ['pushCampaignId'], where: { pushCampaignId: { in: ids }, ...where }, _count: { _all: true },
    });
    const [opened, read] = await Promise.all([count({ pushOpenedAt: { not: null } }), count({ readAt: { not: null } })]);
    const result = new Map<string, Engagement>();
    for (const row of opened) result.set(row.pushCampaignId as string, { opened: row._count._all, read: 0 });
    for (const row of read) result.set(row.pushCampaignId as string, { opened: result.get(row.pushCampaignId as string)?.opened ?? 0, read: row._count._all });
    return result;
  }
}
