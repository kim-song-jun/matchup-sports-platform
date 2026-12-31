import { http, HttpResponse } from 'msw';
import type { PushCampaignDetail, PushCampaignItem, PushCampaignLegacyDetail, PushCampaignLegacyItem, PushCampaignStatus } from '@/types/admin-push-campaign';

const ok = (data: unknown) => HttpResponse.json({ status: 'success', data, timestamp: new Date().toISOString() });
const owner = { adminUserId: '00000000-0000-4000-8000-0000000000a1', name: '샘플 운영자', role: 'owner' as const };

/** Demo rows are labelled as samples and never touch a real send. */
export const adminPushCampaignFixture: PushCampaignItem = {
  source: 'campaign', id: '00000000-0000-4000-8000-0000000000c1', status: 'pending_approval', version: 3,
  title: '[샘플] 주말 경기 안내', isAdvertisement: false, urgent: false, target: 'broadcast',
  targetUserId: null, targetUserName: null, competitionId: null, gender: null, sportIds: [], regionIds: [],
  lastLoginRule: null, lastLoginDays: null, joinedFrom: null, joinedTo: null,
  requestedSendAt: null, scheduledAt: null, nightDeferred: false, estimatedRecipients: 22,
  createdBy: owner, approvedBy: null, createdAt: '2026-12-19T03:00:00.000Z', submittedAt: '2026-12-19T03:05:00.000Z',
  expiresAt: '2026-12-20T03:05:00.000Z', sentAt: null, recipients: 0, opened: null, read: null,
};

export const adminPushCampaignDetailFixture: PushCampaignDetail = {
  ...adminPushCampaignFixture,
  body: '이 내용은 미리보기용 샘플이에요.', deepLink: '/tournaments', urgentReason: null,
  delivered: { title: '[샘플] 주말 경기 안내', body: '이 내용은 미리보기용 샘플이에요.' },
  competition: null, rejectedBy: null, rejectedAt: null, rejectionReason: null, cancelledBy: null, cancelledAt: null,
  approvedAt: null, sendStartedAt: null, results: null,
  history: [{ action: 'push_campaign.submit', at: '2026-12-19T03:05:00.000Z', by: owner, reason: null }],
  viewer: { canEdit: false, canSubmit: false, canApprove: false, canReject: false, canCancel: false, canSendUrgent: false, canTestSend: false },
  adTemplateApproved: false,
};

export const adminPushCampaignLegacyFixture: PushCampaignLegacyItem = {
  source: 'legacy', id: '00000000-0000-4000-8000-0000000000d1', status: 'sent', title: '[샘플] 경기 안내',
  isAdvertisement: false, urgent: false, target: 'broadcast', targetUserId: null, competitionId: null, gender: null,
  createdBy: { name: '샘플 운영자', role: 'ops' }, sentAt: '2026-11-19T03:00:00.000Z', recipients: 2, skipped: 1, failed: 0, opened: null, read: null,
};

const legacyDetailFixture: PushCampaignLegacyDetail = {
  id: adminPushCampaignLegacyFixture.id, createdAt: adminPushCampaignLegacyFixture.sentAt, title: '[샘플] 경기 안내',
  target: 'broadcast', recipientUserId: null, sender: { name: '샘플 운영자', role: 'ops' }, sent: 2, skipped: 1, failed: 0,
  content: { source: 'snapshot', body: '이 내용은 미리보기용 샘플이에요.', url: '/tournaments' },
  delivery: { web: { total: 1, delivered: 1, failed: 0, disabled: false }, native: { total: 2, delivered: 1, failed: 1, disabled: false } },
};

const emptyPage = { items: [], pageInfo: { hasNextPage: false, nextCursor: null } };

function listFor(status: string | null, scope: string | null, cursor: string | null) {
  if (cursor) return emptyPage;
  if (status === 'sent' && !scope) return { items: [adminPushCampaignLegacyFixture], pageInfo: { hasNextPage: false, nextCursor: null } };
  if (status === adminPushCampaignFixture.status as PushCampaignStatus) return { items: [adminPushCampaignFixture], pageInfo: { hasNextPage: false, nextCursor: null } };
  return emptyPage;
}

// The writes answer 503: a mocked "success" here would look like a real send in a screen check.
const liveOnly = (code: string) => () => HttpResponse.json({
  status: 'error', statusCode: 503, code, message: '푸시 발송은 실제 API 연결에서만 사용할 수 있어요.', timestamp: new Date().toISOString(),
}, { status: 503 });

export const adminPushCampaignMswHandlers = [
  http.get('*/api/v1/admin/push-campaigns/summary', () => ok({
    draft: 0, pendingApproval: 1, scheduled: 0, sending: 0, sentLast7Days: 1, awaitingMyApproval: 0, adTemplateApproved: false,
  })),
  http.get('*/api/v1/admin/push-campaigns/legacy/:id', ({ params }) => params.id === legacyDetailFixture.id
    ? ok(legacyDetailFixture)
    : HttpResponse.json({ status: 'error', statusCode: 404, code: 'PUSH_HISTORY_NOT_FOUND', message: '발송 기록을 찾을 수 없어요.', timestamp: new Date().toISOString() }, { status: 404 })),
  // Sample count, not a real tally — only for checking the screen.
  http.get('*/api/v1/admin/push-campaigns/:id/audience', () => ok({ audience: 24, noticeOff: 2, recipients: 22 })),
  http.post('*/api/v1/admin/push-campaigns/preview', () => ok({ audience: 24, noticeOff: 2, recipients: 22 })),
  http.get('*/api/v1/admin/push-campaigns/:id', ({ params }) => params.id === adminPushCampaignDetailFixture.id
    ? ok(adminPushCampaignDetailFixture)
    : HttpResponse.json({ status: 'error', statusCode: 404, code: 'CAMPAIGN_NOT_FOUND', message: '발송을 찾을 수 없어요.', timestamp: new Date().toISOString() }, { status: 404 })),
  http.get('*/api/v1/admin/push-campaigns', ({ request }) => {
    const url = new URL(request.url);
    return ok(listFor(url.searchParams.get('status'), url.searchParams.get('scope'), url.searchParams.get('cursor')));
  }),
  http.post('*/api/v1/admin/push-campaigns', liveOnly('ADMIN_PUSH_REQUIRES_LIVE_API')),
  http.patch('*/api/v1/admin/push-campaigns/:id', liveOnly('ADMIN_PUSH_REQUIRES_LIVE_API')),
  http.post('*/api/v1/admin/push-campaigns/:id/:action', liveOnly('ADMIN_PUSH_REQUIRES_LIVE_API')),
];
