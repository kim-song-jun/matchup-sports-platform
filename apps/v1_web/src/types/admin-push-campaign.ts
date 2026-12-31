import type { V1AdminPushGender, V1AdminPushSendTarget } from './api';

/** Server enum `V1PushCampaignStatus`. `sending` is the only in-flight state; the last four are terminal. */
export type PushCampaignStatus =
  | 'draft'
  | 'pending_approval'
  | 'scheduled'
  | 'sending'
  | 'sent'
  | 'expired'
  | 'cancelled'
  | 'rejected';

export type PushCampaignLastLoginRule = 'inactive_over' | 'active_within';
export type PushCampaignAdminRole = 'owner' | 'ops' | 'support';

export interface PushCampaignPerson {
  adminUserId: string;
  name: string | null;
  role: PushCampaignAdminRole;
}

/** A campaign row. `opened`/`read` are null until the send has started. */
export interface PushCampaignItem {
  source: 'campaign';
  id: string;
  status: PushCampaignStatus;
  /** Optimistic-lock number the writer sends back as `expectedVersion`. */
  version: number;
  title: string;
  isAdvertisement: boolean;
  urgent: boolean;
  target: V1AdminPushSendTarget;
  targetUserId: string | null;
  /** Nickname (or display name) of the single recipient; null when the target is not one member or the member has no name. Never an email or phone. */
  targetUserName: string | null;
  competitionId: string | null;
  gender: V1AdminPushGender | null;
  sportIds: string[];
  regionIds: string[];
  lastLoginRule: PushCampaignLastLoginRule | null;
  lastLoginDays: number | null;
  joinedFrom: string | null;
  joinedTo: string | null;
  requestedSendAt: string | null;
  scheduledAt: string | null;
  nightDeferred: boolean;
  estimatedRecipients: number | null;
  createdBy: PushCampaignPerson | null;
  approvedBy: PushCampaignPerson | null;
  createdAt: string;
  submittedAt: string | null;
  expiresAt: string | null;
  sentAt: string | null;
  /** Inbox rows created so far; 0 until sending starts. */
  recipients: number;
  /** People who opened the push itself. */
  opened: number | null;
  /** People who read it in the inbox; includes everyone who opened it. */
  read: number | null;
}

/** A send made before campaigns existed (immediate manual send, read from the audit log). */
export interface PushCampaignLegacyItem {
  source: 'legacy';
  id: string;
  status: 'sent';
  title: string | null;
  isAdvertisement: false;
  urgent: false;
  target: V1AdminPushSendTarget | null;
  targetUserId: string | null;
  competitionId: string | null;
  gender: V1AdminPushGender | null;
  createdBy: { name: string | null; role: PushCampaignAdminRole };
  sentAt: string;
  recipients: number | null;
  skipped: number | null;
  failed: number | null;
  opened: null;
  read: null;
}

export type PushCampaignListItem = PushCampaignItem | PushCampaignLegacyItem;

export interface PushCampaignListPage {
  items: PushCampaignListItem[];
  pageInfo: { hasNextPage: boolean; nextCursor: string | null };
}

export interface PushCampaignSummary {
  draft: number;
  pendingApproval: number;
  scheduled: number;
  sending: number;
  sentLast7Days: number;
  awaitingMyApproval: number;
  /** False until legal signs off the fixed ad template; ads can only be test-sent before that. */
  adTemplateApproved: boolean;
}

export interface PushCampaignViewer {
  canEdit: boolean;
  canSubmit: boolean;
  canApprove: boolean;
  canReject: boolean;
  canCancel: boolean;
  canSendUrgent: boolean;
  canTestSend: boolean;
}

export interface PushCampaignChannelResult {
  delivered: number;
  failed: number;
}

export interface PushCampaignResults {
  recipients: number;
  skipped: number;
  opened: number;
  /** Includes everyone counted in `opened`. */
  read: number;
  push: {
    web: PushCampaignChannelResult & { subscriptions: number };
    native: PushCampaignChannelResult & { devices: number };
  };
}

export interface PushCampaignHistoryEntry {
  action: string;
  at: string;
  by: PushCampaignPerson | null;
  reason: string | null;
}

export interface PushCampaignDetail extends PushCampaignItem {
  body: string | null;
  deepLink: string | null;
  urgentReason: string | null;
  /** What recipients actually receive — ads carry the fixed template. */
  delivered: { title: string; body: string | null };
  competition: { id: string; title: string } | null;
  rejectedBy: PushCampaignPerson | null;
  rejectedAt: string | null;
  rejectionReason: string | null;
  cancelledBy: PushCampaignPerson | null;
  cancelledAt: string | null;
  approvedAt: string | null;
  sendStartedAt: string | null;
  results: PushCampaignResults | null;
  history: PushCampaignHistoryEntry[];
  viewer: PushCampaignViewer;
  adTemplateApproved: boolean;
  /** Present only on the response of a submit or send-urgent that matched an identical single-user send from the last 10 minutes. */
  replayed?: true;
}

export interface PushCampaignAudienceCount {
  audience: number;
  noticeOff: number;
  recipients: number;
}

/** Audience part of the write body; the preview endpoint takes only this. */
export interface PushCampaignAudiencePayload {
  target: V1AdminPushSendTarget;
  targetUserId?: string;
  competitionId?: string;
  gender?: V1AdminPushGender;
  sportIds?: string[];
  regionIds?: string[];
  lastLoginRule?: PushCampaignLastLoginRule;
  lastLoginDays?: number;
  joinedFrom?: string;
  joinedTo?: string;
  isAdvertisement?: boolean;
}

export interface PushCampaignWritePayload extends PushCampaignAudiencePayload {
  title: string;
  body?: string;
  deepLink?: string;
  requestedSendAt?: string;
  urgentReason?: string;
}

export interface PushCampaignApprovePayload {
  expectedVersion: number;
  lateSend?: 'now' | 'reschedule';
  rescheduleAt?: string;
}

export interface PushCampaignTestSendResult {
  push: { subscriptions: number; delivered: number; failed: number; disabled: boolean; native?: { devices: number; delivered: number; failed: number; disabled: boolean } };
}

/** `GET /admin/push-campaigns/legacy/:id` — same shape as the removed manual-send history detail. */
export interface PushCampaignLegacyChannel {
  total: number;
  delivered: number;
  failed: number;
  disabled: boolean;
}

export interface PushCampaignLegacyDetail {
  id: string;
  createdAt: string;
  title: string | null;
  target: V1AdminPushSendTarget | null;
  recipientUserId: string | null;
  gender?: V1AdminPushGender | null;
  competition?: { id: string; title: string | null } | null;
  sender: { name: string | null; role: PushCampaignAdminRole };
  sent: number | null;
  skipped: number | null;
  failed: number | null;
  content: { source: 'snapshot' | 'notification' | 'unavailable' | 'ambiguous'; body: string | null; url: string | null };
  delivery: { web: PushCampaignLegacyChannel | null; native: PushCampaignLegacyChannel | null };
}
