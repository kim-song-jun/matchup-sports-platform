import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { __resetOverlayHistoryForTests, waitForOverlayHistory } from '@/lib/overlay-history';
import { adminPushCampaignDetailFixture, adminPushCampaignFixture, adminPushCampaignLegacyFixture } from '@/test/msw/admin-push-campaign-handlers';
import type { PushCampaignDetail, PushCampaignItem, PushCampaignListItem, PushCampaignStatus, PushCampaignSummary } from '@/types/admin-push-campaign';
import AdminPushSendPage from './page';

vi.mock('@/lib/client-error-reporter', () => ({ reportClientError: vi.fn() }));
vi.mock('next/navigation', () => ({ usePathname: () => '/admin/ops/push-send', useRouter: () => ({ push: vi.fn() }) }));

const server = setupServer();
const api = '*/api/v1';
const at = (kst: string) => new Date(`${kst}+09:00`);
const NOON = at('2026-12-19T12:00:00');
const NIGHT = at('2026-12-19T23:30:00');

const ok = (data: unknown) => HttpResponse.json({ status: 'success', data, timestamp: '2026-12-19T03:00:00.000Z' });
const fail = (statusCode: number, code: string, details?: unknown) =>
  HttpResponse.json({ status: 'error', statusCode, code, message: '서버 원문', details, timestamp: '2026-12-19T03:00:00.000Z' }, { status: statusCode });

const campaign = (patch: Partial<PushCampaignItem>): PushCampaignItem => ({ ...adminPushCampaignFixture, ...patch });
const detailOf = (patch: Partial<PushCampaignDetail>): PushCampaignDetail => ({ ...adminPushCampaignDetailFixture, ...patch });
const viewerFlags = (patch: Partial<PushCampaignDetail['viewer']>) => ({ ...adminPushCampaignDetailFixture.viewer, ...patch });

interface Backend {
  role?: 'owner' | 'ops' | 'support';
  lists?: Partial<Record<PushCampaignStatus, PushCampaignListItem[]>>;
  /** Pending ids the server says this admin can approve (the `scope=approval` list). */
  approvable?: string[];
  summary?: Partial<PushCampaignSummary>;
  details?: PushCampaignDetail[];
  approveReplies?: Array<() => Response>;
  cancelReplies?: Array<() => Response>;
  /** One reply per audience count request, in order; the last one repeats. */
  audienceReplies?: Array<() => Response>;
  submitReply?: (detail: PushCampaignDetail) => PushCampaignDetail;
}

function useBackend(backend: Backend = {}) {
  const seen = { audience: 0, testSend: 0, cancel: [] as Array<Record<string, unknown>>, lists: [] as string[], approve: [] as Array<Record<string, unknown>>, create: [] as Array<Record<string, unknown>>, submit: [] as Array<Record<string, unknown>>, preview: [] as Array<Record<string, unknown>> };
  const approveReplies = [...(backend.approveReplies ?? [])];
  const cancelReplies = [...(backend.cancelReplies ?? [])];
  const details = backend.details ?? [];
  const created = detailOf({ id: 'created-1', status: 'draft', version: 1, title: '새 발송' });
  server.use(
    http.get(`${api}/admin/me`, () => ok({ userId: 'u-1', adminUserId: 'a-1', adminRole: backend.role ?? 'owner', status: 'active', capabilities: [], lastActiveAt: null })),
    http.get(`${api}/master/sports`, () => ok([{ id: 's1', name: '축구', levels: [] }])),
    http.get(`${api}/master/regions`, () => ok([{ id: 'r1', name: '서울', parentId: null }])),
    http.get(`${api}/admin/users`, () => ok({ items: [{ userId: 'user-9', nickname: '민수', displayName: null, email: 'minsu@example.com' }], pageInfo: { hasNextPage: false, nextCursor: null } })),
    http.get(`${api}/admin/push-campaigns/summary`, () => ok({ draft: 0, pendingApproval: 0, scheduled: 0, sending: 0, sentLast7Days: 0, awaitingMyApproval: backend.approvable?.length ?? 0, adTemplateApproved: true, ...backend.summary })),
    http.get(`${api}/admin/push-campaigns/:id/audience`, () => {
      const replies = backend.audienceReplies ?? [];
      const reply = replies[Math.min(seen.audience, replies.length - 1)];
      seen.audience += 1;
      return reply ? reply() : ok({ audience: 24, noticeOff: 2, recipients: 22 });
    }),
    http.post(`${api}/admin/push-campaigns/:id/test-send`, () => {
      seen.testSend += 1;
      return ok({ push: { subscriptions: 1, delivered: 1, failed: 0, disabled: false } });
    }),
    http.get(`${api}/admin/tournaments`, () => ok({ items: [], pageInfo: { hasNextPage: false, nextCursor: null } })),
    http.get(`${api}/admin/league-matches`, () => ok({ items: [], pageInfo: { hasNextPage: false, nextCursor: null } })),
    http.post(`${api}/admin/push-campaigns/preview`, async ({ request }) => {
      seen.preview.push(await request.json() as Record<string, unknown>);
      return ok({ audience: 24, noticeOff: 2, recipients: 22 });
    }),
    http.post(`${api}/admin/push-campaigns/:id/approve`, async ({ request }) => {
      seen.approve.push(await request.json() as Record<string, unknown>);
      return (approveReplies.shift() ?? (() => ok(detailOf({ status: 'scheduled' }))))();
    }),
    http.post(`${api}/admin/push-campaigns/:id/cancel`, async ({ request }) => {
      seen.cancel.push(await request.json() as Record<string, unknown>);
      return (cancelReplies.shift() ?? (() => ok(detailOf({ status: 'cancelled' }))))();
    }),
    http.post(`${api}/admin/push-campaigns/:id/submit`, async ({ request }) => {
      const body = await request.json() as Record<string, unknown>;
      seen.submit.push(body);
      return ok((backend.submitReply ?? ((detail) => detail))(detailOf({ id: 'created-1', status: 'sending', version: 2 })));
    }),
    http.post(`${api}/admin/push-campaigns`, async ({ request }) => {
      seen.create.push(await request.json() as Record<string, unknown>);
      return ok(created);
    }),
    http.get(`${api}/admin/push-campaigns/:id`, ({ params }) => {
      const found = details.find((item) => item.id === params.id);
      return found ? ok(found) : fail(404, 'CAMPAIGN_NOT_FOUND');
    }),
    http.get(`${api}/admin/push-campaigns`, ({ request }) => {
      const url = new URL(request.url);
      const status = (url.searchParams.get('status') ?? '') as PushCampaignStatus;
      const scope = url.searchParams.get('scope');
      seen.lists.push(`${status}${scope ? `:${scope}` : ''}`);
      let items = backend.lists?.[status] ?? [];
      if (scope === 'approval') items = items.filter((item) => backend.approvable?.includes(item.id));
      const offset = Number(url.searchParams.get('cursor') ?? 0);
      const limit = Number(url.searchParams.get('limit') ?? 20);
      const next = offset + limit;
      return ok({ items: items.slice(offset, next), pageInfo: { hasNextPage: next < items.length, nextCursor: next < items.length ? String(next) : null } });
    }),
  );
  return seen;
}

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const user = userEvent.setup({ delay: null });
  render(<QueryClientProvider client={queryClient}><AdminPushSendPage /></QueryClientProvider>);
  return user;
}

const lane = (name: string) => within(screen.getByRole('region', { name }));

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());
beforeEach(() => {
  __resetOverlayHistoryForTests();
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1');
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOON);
});
afterEach(async () => {
  cleanup();
  await waitForOverlayHistory();
  __resetOverlayHistoryForTests();
  server.resetHandlers();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('campaign board lanes', () => {
  const rows = {
    draft: campaign({ id: 'c-draft', status: 'draft', title: '초안 공지' }),
    pending: campaign({ id: 'c-pending', status: 'pending_approval', title: '승인대기 공지' }),
    scheduled: campaign({ id: 'c-scheduled', status: 'scheduled', title: '예약 공지', scheduledAt: at('2026-12-20T09:00:00').toISOString(), nightDeferred: true }),
    sending: campaign({ id: 'c-sending', status: 'sending', title: '발송중 공지' }),
    sent: campaign({ id: 'c-sent', status: 'sent', title: '발송완료 공지', sentAt: at('2026-12-18T10:00:00').toISOString(), recipients: 200, opened: 150, read: 170 }),
    rejected: campaign({ id: 'c-rejected', status: 'rejected', title: '반려된 공지' }),
  };

  it('puts each status in its own lane, with scheduled and sending sharing one', async () => {
    useBackend({
      lists: { draft: [rows.draft], pending_approval: [rows.pending], scheduled: [rows.scheduled], sending: [rows.sending], sent: [rows.sent, adminPushCampaignLegacyFixture], rejected: [rows.rejected] },
    });
    renderPage();

    expect(await lane('초안').findByText('초안 공지')).toBeInTheDocument();
    expect(await lane('승인 대기').findByText('승인대기 공지')).toBeInTheDocument();
    expect(await lane('예약됨').findByText('예약 공지')).toBeInTheDocument();
    expect(lane('예약됨').getByText('발송중 공지')).toBeInTheDocument();
    expect(await lane('발송됨').findByText('발송완료 공지')).toBeInTheDocument();

    // Nothing leaks across lanes — a rejected send is in none of the four until the last lane is switched.
    const titles = ['초안 공지', '승인대기 공지', '예약 공지', '발송중 공지', '발송완료 공지'];
    const expected = { 초안: ['초안 공지'], '승인 대기': ['승인대기 공지'], 예약됨: ['예약 공지', '발송중 공지'], 발송됨: ['발송완료 공지'] };
    for (const [name, mine] of Object.entries(expected)) {
      for (const title of titles.filter((candidate) => !mine.includes(candidate))) {
        expect(lane(name).queryByText(title), `${title} must not be in ${name}`).toBeNull();
      }
    }
    expect(screen.queryByText('반려된 공지')).toBeNull();
  });

  it('shows the night-deferred mark and the opened and read counts on the cards', async () => {
    useBackend({ lists: { scheduled: [rows.scheduled], sent: [rows.sent, campaign({ id: 'c-old', status: 'sent', title: '집계 없는 발송', recipients: 40, opened: null, read: null, sentAt: at('2026-12-17T10:00:00').toISOString() })] } });
    renderPage();

    expect(await lane('예약됨').findByText('12/20 (일) 09:00 · 야간이라 미룸')).toBeInTheDocument();
    expect(await lane('발송됨').findByText('200건 · 열람 150명 · 읽음 170명')).toBeInTheDocument();
    expect(lane('발송됨').getByText('40건 · 열람 기록 없음')).toBeInTheDocument();
  });

  it('shows opened and read as separate figures in the result of a sent campaign', async () => {
    const sent = detailOf({
      id: 'c-sent', status: 'sent', title: '발송완료 공지', sentAt: at('2026-12-18T10:00:00').toISOString(),
      results: { recipients: 200, skipped: 3, opened: 150, read: 170, push: { web: { subscriptions: 120, delivered: 118, failed: 2 }, native: { devices: 80, delivered: 79, failed: 1 } } },
    });
    useBackend({ lists: { sent: [rows.sent] }, details: [sent] });
    const user = renderPage();
    await user.click((await lane('발송됨').findByText('발송완료 공지')).closest('button') as HTMLElement);

    const result = within(await screen.findByRole('region', { name: '발송 결과' }));
    const figure = (label: string) => result.getByText(label).previousElementSibling?.textContent;
    expect(figure('열람')).toBe('150');
    expect(figure('읽음')).toBe('170');
    expect(figure('건너뜀')).toBe('3');
  });

  it('reaches rejected sends by switching the last lane, and asks the server for that status', async () => {
    const seen = useBackend({ lists: { rejected: [rows.rejected], sent: [rows.sent] } });
    const user = renderPage();
    await lane('발송됨').findByText('발송완료 공지');

    await user.selectOptions(screen.getByRole('combobox', { name: '마지막 칸에서 볼 상태' }), 'rejected');

    expect(await lane('반려').findByText('반려된 공지')).toBeInTheDocument();
    expect(lane('반려').queryByText('발송완료 공지')).toBeNull();
    expect(seen.lists).toContain('rejected');
  });

  it('marks only the pending sends the server says this admin can approve, and narrows the board to them on request', async () => {
    const mine = campaign({ id: 'c-mine', status: 'pending_approval', title: '내가 승인할 공지' });
    const theirs = campaign({ id: 'c-theirs', status: 'pending_approval', title: '남이 승인할 공지' });
    const seen = useBackend({ lists: { pending_approval: [mine, theirs], draft: [rows.draft] }, approvable: ['c-mine'] });
    const user = renderPage();

    const mineCard = (await lane('승인 대기').findByText('내가 승인할 공지')).closest('li') as HTMLElement;
    const theirsCard = lane('승인 대기').getByText('남이 승인할 공지').closest('li') as HTMLElement;
    await waitFor(() => expect(within(mineCard).getByText('내 승인 필요')).toBeInTheDocument());
    expect(within(theirsCard).queryByText('내 승인 필요')).toBeNull();

    await user.click(await screen.findByRole('radio', { name: '내가 승인할 것 1' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: '초안' })).toBeNull());
    expect(lane('승인 대기').queryByText('남이 승인할 공지')).toBeNull();
    expect(seen.lists).toContain('pending_approval:approval');
  });

  it('marks an approvable send on a later page too, because every approval page is loaded', async () => {
    const many = Array.from({ length: 22 }, (_, index) => campaign({ id: `c-${index}`, status: 'pending_approval', title: `대기 공지 ${index}` }));
    useBackend({ lists: { pending_approval: many }, approvable: many.map((item) => item.id) });
    const user = renderPage();

    await user.click(await lane('승인 대기').findByRole('button', { name: '더 보기' }));
    const lastCard = (await lane('승인 대기').findByText('대기 공지 21')).closest('li') as HTMLElement;
    await waitFor(() => expect(within(lastCard).getByText('내 승인 필요')).toBeInTheDocument());
  });

  describe('the sent lane', () => {
    const recent = campaign({ id: 'c-recent', status: 'sent', title: '이번 주 발송', sentAt: at('2026-12-18T10:00:00').toISOString(), recipients: 200, opened: 150, read: 170 });
    const old = campaign({ id: 'c-old-sent', status: 'sent', title: '지난달 발송', sentAt: at('2026-11-20T10:00:00').toISOString(), recipients: 90, opened: 10, read: 12 });

    it('lists only the last 7 days under the 7-day count, and keeps older sends — old-style ones included — behind one button', async () => {
      useBackend({ summary: { sentLast7Days: 1 }, lists: { sent: [recent, old, adminPushCampaignLegacyFixture] } });
      const user = renderPage();

      expect(await lane('발송됨').findByText('이번 주 발송')).toBeInTheDocument();
      expect(lane('발송됨').getByText('최근 7일 1건')).toBeInTheDocument();
      expect(lane('발송됨').queryByText('지난달 발송')).toBeNull();
      expect(lane('발송됨').queryByText('[샘플] 경기 안내')).toBeNull();

      await user.click(lane('발송됨').getByRole('button', { name: '이전 발송 보기' }));
      expect(await lane('발송됨').findByText('지난달 발송')).toBeInTheDocument();
      expect(lane('발송됨').getByText('[샘플] 경기 안내')).toBeInTheDocument();
      expect(lane('발송됨').getByText('이전 방식 발송')).toBeInTheDocument();
      await user.click(lane('발송됨').getByRole('button', { name: '이전 발송 접기' }));
      expect(lane('발송됨').queryByText('지난달 발송')).toBeNull();
    });

    it('says there is nothing in the last 7 days when only older sends exist, and still reaches them', async () => {
      useBackend({ summary: { sentLast7Days: 0 }, lists: { sent: [adminPushCampaignLegacyFixture] } });
      const user = renderPage();

      expect(await lane('발송됨').findByText('최근 7일 발송이 없어요')).toBeInTheDocument();
      expect(lane('발송됨').getByText('최근 7일 0건')).toBeInTheDocument();
      await user.click(lane('발송됨').getByRole('button', { name: '이전 발송 보기' }));
      expect(await lane('발송됨').findByText('[샘플] 경기 안내')).toBeInTheDocument();
    });

    it('says an old-style send has no open record instead of showing dashes', async () => {
      useBackend({ lists: { sent: [adminPushCampaignLegacyFixture] } });
      const user = renderPage();
      await user.click(await lane('발송됨').findByRole('button', { name: '이전 발송 보기' }));

      expect(await lane('발송됨').findByText('2건 · 열람 기록 없음')).toBeInTheDocument();
    });
  });

  it('hides the compose button from support, who can still read the board', async () => {
    useBackend({ role: 'support', lists: { draft: [rows.draft] } });
    renderPage();

    expect(await lane('초안').findByText('초안 공지')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /새 발송/ })).toBeNull();
  });
});

describe('approving', () => {
  const pending = detailOf({ id: 'c-pending', status: 'pending_approval', version: 3, title: '승인대기 공지', viewer: viewerFlags({ canApprove: true, canReject: true }) });
  const pendingItem = campaign({ id: 'c-pending', status: 'pending_approval', title: '승인대기 공지' });

  async function openCard(user: ReturnType<typeof userEvent.setup>, title: string) {
    await user.click((await lane('승인 대기').findByText(title)).closest('button') as HTMLElement);
    return within(await screen.findByRole('dialog', { name: '발송 상세' }));
  }

  it('a one-person urgent draft offers only the urgent send, because the server refuses submit for it', async () => {
    const draft = detailOf({
      id: 'c-single', status: 'draft', version: 1, title: '긴급 1명 안내', target: 'user', targetUserId: 'user-9', urgent: true, urgentReason: '경기장 변경',
      viewer: viewerFlags({ canEdit: true, canSubmit: true, canSendUrgent: true }),
    });
    useBackend({ lists: { draft: [campaign({ id: 'c-single', status: 'draft', title: '긴급 1명 안내', target: 'user', urgent: true })] }, details: [draft] });
    const user = renderPage();

    await user.click((await lane('초안').findByText('긴급 1명 안내')).closest('button') as HTMLElement);
    const panel = within(await screen.findByRole('dialog', { name: '발송 상세' }));
    expect(await panel.findByRole('button', { name: '승인 없이 지금 보내기' })).toBeInTheDocument();
    expect(panel.queryByRole('button', { name: '승인 요청' })).toBeNull();
  });

  it('an owner approving their own campaign gets approve without reject', async () => {
    const own = detailOf({ id: 'c-pending', status: 'pending_approval', title: '승인대기 공지', viewer: viewerFlags({ canApprove: true, canCancel: true }) });
    useBackend({ role: 'owner', lists: { pending_approval: [pendingItem] }, details: [own] });
    const panel = await openCard(renderPage(), '승인대기 공지');

    expect(await panel.findByRole('button', { name: '승인하고 보내기' })).toBeInTheDocument();
    expect(panel.queryByRole('button', { name: '반려' })).toBeNull();
  });

  it('offers approve and reject only when the server says the viewer can', async () => {
    const others = detailOf({ id: 'c-others', status: 'pending_approval', title: '내가 쓴 공지', viewer: viewerFlags({ canApprove: false, canCancel: true }) });
    useBackend({
      lists: { pending_approval: [pendingItem, campaign({ id: 'c-others', status: 'pending_approval', title: '내가 쓴 공지' })] },
      details: [pending, others],
    });
    const user = renderPage();

    const asApprover = await openCard(user, '승인대기 공지');
    expect(await asApprover.findByRole('button', { name: '승인하고 보내기' })).toBeInTheDocument();
    expect(asApprover.getByRole('button', { name: '반려' })).toBeInTheDocument();
    await user.click(asApprover.getByRole('button', { name: '닫기' }));

    const asAuthor = await openCard(user, '내가 쓴 공지');
    expect(await asAuthor.findByRole('button', { name: '발송 취소' })).toBeInTheDocument();
    expect(asAuthor.queryByRole('button', { name: '승인하고 보내기' })).toBeNull();
    expect(asAuthor.queryByRole('button', { name: '반려' })).toBeNull();
  });

  it('shows a freshly counted audience and when it will go out, then approves with the version it saw', async () => {
    const seen = useBackend({ lists: { pending_approval: [pendingItem] }, details: [pending] });
    const user = renderPage();
    const panel = await openCard(user, '승인대기 공지');

    expect(await panel.findByText('22명')).toBeInTheDocument();
    await user.click(panel.getByRole('button', { name: '승인하고 보내기' }));
    const confirm = within(await screen.findByRole('dialog', { name: '승인하고 보낼까요?' }));
    expect(confirm.getByText('예상 22명 (방금 다시 셌어요)')).toBeInTheDocument();
    expect(confirm.getByText('바로 보내요.')).toBeInTheDocument();
    await user.click(confirm.getByRole('button', { name: '승인하고 보내기' }));

    await waitFor(() => expect(seen.approve).toEqual([{ expectedVersion: 3 }]));
  });

  it('recounts the audience each time approve is pressed instead of showing the count from when the panel opened', async () => {
    const counted = (recipients: number) => () => ok({ audience: recipients, noticeOff: 0, recipients });
    useBackend({ lists: { pending_approval: [pendingItem] }, details: [pending], audienceReplies: [counted(21), counted(22), counted(23)] });
    const user = renderPage();
    const panel = await openCard(user, '승인대기 공지');
    expect(await panel.findByText('21명')).toBeInTheDocument();

    await user.click(panel.getByRole('button', { name: '승인하고 보내기' }));
    const first = within(await screen.findByRole('dialog', { name: '승인하고 보낼까요?' }));
    expect(first.getByText('예상 22명 (방금 다시 셌어요)')).toBeInTheDocument();
    await user.click(first.getByRole('button', { name: '취소' }));

    await user.click(panel.getByRole('button', { name: '승인하고 보내기' }));
    expect(await within(await screen.findByRole('dialog', { name: '승인하고 보낼까요?' })).findByText('예상 23명 (방금 다시 셌어요)')).toBeInTheDocument();
  });

  it('does not open the approve dialog when the recount fails, and opens it on the next try', async () => {
    const seen = useBackend({
      lists: { pending_approval: [pendingItem] },
      details: [pending],
      audienceReplies: [() => ok({ audience: 24, noticeOff: 2, recipients: 22 }), () => fail(500, 'INTERNAL_ERROR'), () => ok({ audience: 24, noticeOff: 2, recipients: 22 })],
    });
    const user = renderPage();
    const panel = await openCard(user, '승인대기 공지');
    expect(await panel.findByText('22명')).toBeInTheDocument();

    await user.click(panel.getByRole('button', { name: '승인하고 보내기' }));
    expect(await panel.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: '승인하고 보낼까요?' })).toBeNull();
    expect(seen.approve).toEqual([]);

    await user.click(panel.getByRole('button', { name: '승인하고 보내기' }));
    expect(await screen.findByRole('dialog', { name: '승인하고 보낼까요?' })).toBeInTheDocument();
  });

  it('tells the approver an approval at night goes out at the next 09:00', async () => {
    vi.setSystemTime(NIGHT);
    useBackend({ lists: { pending_approval: [pendingItem] }, details: [pending] });
    const user = renderPage();
    const panel = await openCard(user, '승인대기 공지');

    await user.click(await panel.findByRole('button', { name: '승인하고 보내기' }));
    expect(await screen.findByText('지금은 야간이라 12/20 (일) 09:00에 보내요.')).toBeInTheDocument();
  });

  it('asks whether to send now or reschedule when the planned time has passed, and sends the chosen answer', async () => {
    const seen = useBackend({
      lists: { pending_approval: [pendingItem] },
      details: [pending],
      approveReplies: [
        () => fail(409, 'CAMPAIGN_SEND_TIME_PASSED', { scheduledAt: at('2026-12-19T09:00:00').toISOString() }),
        () => ok(detailOf({ status: 'scheduled' })),
      ],
    });
    const user = renderPage();
    const panel = await openCard(user, '승인대기 공지');
    await user.click(await panel.findByRole('button', { name: '승인하고 보내기' }));
    await user.click(within(await screen.findByRole('dialog', { name: '승인하고 보낼까요?' })).getByRole('button', { name: '승인하고 보내기' }));

    const late = within(await screen.findByRole('dialog', { name: '보내기로 한 시각이 지났어요' }));
    expect(late.getByText('12/19 (토) 09:00에 보내기로 했어요.')).toBeInTheDocument();
    await user.click(late.getByRole('radio', { name: '지금 보내기' }));
    await user.click(late.getByRole('button', { name: '지금 보내기' }));

    await waitFor(() => expect(seen.approve).toEqual([{ expectedVersion: 3 }, { expectedVersion: 3, lateSend: 'now' }]));
  });

  it('reschedules to the picked time and refuses a night time before sending anything', async () => {
    const seen = useBackend({
      lists: { pending_approval: [pendingItem] },
      details: [pending],
      approveReplies: [() => fail(409, 'CAMPAIGN_SEND_TIME_PASSED', { scheduledAt: at('2026-12-19T09:00:00').toISOString() }), () => ok(detailOf({ status: 'scheduled' }))],
    });
    const user = renderPage();
    const panel = await openCard(user, '승인대기 공지');
    await user.click(await panel.findByRole('button', { name: '승인하고 보내기' }));
    await user.click(within(await screen.findByRole('dialog', { name: '승인하고 보낼까요?' })).getByRole('button', { name: '승인하고 보내기' }));
    const late = within(await screen.findByRole('dialog', { name: '보내기로 한 시각이 지났어요' }));

    await user.click(late.getByRole('radio', { name: '다시 예약' }));
    const input = late.getByLabelText(/새로 보낼 시각/);
    await user.clear(input);
    await user.type(input, '2026-12-20T22:00');
    expect(late.getByRole('alert')).toHaveTextContent('9시~21시');
    expect(late.getByRole('button', { name: '다시 예약하기' })).toBeDisabled();

    await user.clear(input);
    await user.type(input, '2026-12-20T10:00');
    await user.click(late.getByRole('button', { name: '다시 예약하기' }));
    await waitFor(() => expect(seen.approve).toHaveLength(2));
    expect(seen.approve[1]).toEqual({ expectedVersion: 3, lateSend: 'reschedule', rescheduleAt: at('2026-12-20T10:00:00').toISOString() });
  });

  it('keeps the approve dialog open with the server message when someone else changed the send first', async () => {
    useBackend({
      lists: { pending_approval: [pendingItem] },
      details: [pending],
      approveReplies: [() => fail(409, 'CAMPAIGN_VERSION_CONFLICT', { currentVersion: 4 })],
    });
    const user = renderPage();
    const panel = await openCard(user, '승인대기 공지');
    await user.click(await panel.findByRole('button', { name: '승인하고 보내기' }));
    const dialog = within(await screen.findByRole('dialog', { name: '승인하고 보낼까요?' }));
    await user.click(dialog.getByRole('button', { name: '승인하고 보내기' }));

    expect(await dialog.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: '보내기로 한 시각이 지났어요' })).toBeNull();
  });

  describe('cancelling', () => {
    const own = detailOf({ id: 'c-own', status: 'pending_approval', version: 3, title: '내가 쓴 공지', viewer: viewerFlags({ canCancel: true }) });
    const ownItem = campaign({ id: 'c-own', status: 'pending_approval', title: '내가 쓴 공지' });

    async function openCancelDialog(user: ReturnType<typeof userEvent.setup>) {
      const panel = await openCard(user, '내가 쓴 공지');
      await user.click(await panel.findByRole('button', { name: '발송 취소' }));
      return within(await screen.findByRole('dialog', { name: '이 발송을 취소할까요?' }));
    }

    it('sends the version it opened, so a stale cancel can be refused', async () => {
      const seen = useBackend({ lists: { pending_approval: [ownItem] }, details: [own] });
      const user = renderPage();
      const dialog = await openCancelDialog(user);
      await user.click(dialog.getByRole('button', { name: '발송 취소' }));

      await waitFor(() => expect(seen.cancel).toEqual([{ expectedVersion: 3 }]));
    });

    it('keeps the dialog open with the server words when the send changed meanwhile, then cancels the fresh version', async () => {
      const details = [own];
      const sent: unknown[] = [];
      const message = '그 사이 내용이 바뀌었어요. 새로 불러온 뒤 다시 확인해 주세요.';
      useBackend({ lists: { pending_approval: [ownItem] }, details });
      server.use(http.post(`${api}/admin/push-campaigns/:id/cancel`, async ({ request }) => {
        const { expectedVersion } = await request.json() as { expectedVersion: number };
        sent.push(expectedVersion);
        if (expectedVersion === 4) return ok(detailOf({ status: 'cancelled' }));
        details[0] = { ...own, version: 4 };
        return HttpResponse.json({ status: 'error', statusCode: 409, code: 'CAMPAIGN_VERSION_CONFLICT', message, details: { currentVersion: 4 }, timestamp: '2026-12-19T03:00:00.000Z' }, { status: 409 });
      }));
      const user = renderPage();
      const dialog = await openCancelDialog(user);
      await user.click(dialog.getByRole('button', { name: '발송 취소' }));

      expect(await dialog.findByRole('alert')).toHaveTextContent(message);
      expect(sent).toEqual([3]);
      await waitFor(async () => {
        if (!sent.includes(4)) await user.click(dialog.getByRole('button', { name: '발송 취소' }));
        expect(sent).toContain(4);
      });
    });
  });

  it('keeps the reject button closed until a reason is written, then sends the reason', async () => {
    let rejectBody: unknown;
    useBackend({ lists: { pending_approval: [pendingItem] }, details: [pending] });
    server.use(http.post(`${api}/admin/push-campaigns/:id/reject`, async ({ request }) => {
      rejectBody = await request.json();
      return ok(detailOf({ status: 'rejected' }));
    }));
    const user = renderPage();
    const panel = await openCard(user, '승인대기 공지');
    await user.click(await panel.findByRole('button', { name: '반려' }));

    const dialog = within(await screen.findByRole('dialog', { name: '반려할까요?' }));
    expect(dialog.getByRole('button', { name: '반려하기' })).toBeDisabled();
    await user.type(dialog.getByLabelText(/반려 사유/), '대상이 너무 넓어요');
    await user.click(dialog.getByRole('button', { name: '반려하기' }));

    await waitFor(() => expect(rejectBody).toEqual({ expectedVersion: 3, reason: '대상이 너무 넓어요' }));
  });
});

describe('a one-person draft and the expected recipients of a draft', () => {
  const single = detailOf({
    id: 'c-single', status: 'draft', version: 1, title: '개별 안내', target: 'user', targetUserId: 'user-9', targetUserName: '민수', estimatedRecipients: 1,
    viewer: viewerFlags({ canEdit: true, canSubmit: true }),
  });
  const singleItem = campaign({ id: 'c-single', status: 'draft', title: '개별 안내', target: 'user', targetUserId: 'user-9', targetUserName: '민수', estimatedRecipients: 1 });

  async function openSingle(user: ReturnType<typeof userEvent.setup>) {
    await user.click((await lane('초안').findByText('개별 안내')).closest('button') as HTMLElement);
    return within(await screen.findByRole('dialog', { name: '발송 상세' }));
  }

  it('is sent with 보내기 after a confirmation that names the member — it is never offered as an approval request', async () => {
    const seen = useBackend({ lists: { draft: [singleItem] }, details: [single] });
    const user = renderPage();
    const panel = await openSingle(user);

    expect(await panel.findByText('민수님 1명')).toBeInTheDocument();
    expect(panel.queryByRole('button', { name: '승인 요청' })).toBeNull();
    await user.click(panel.getByRole('button', { name: '보내기' }));
    const confirm = within(await screen.findByRole('dialog', { name: '민수님에게 보낼까요?' }));
    expect(confirm.getByText(/승인 없이 1명에게 보내요/)).toBeInTheDocument();
    expect(confirm.getByText(/10분 안에 같은 내용을 같은 사람에게 또 보내면 한 번만 보내요/)).toBeInTheDocument();
    await user.click(confirm.getByRole('button', { name: '보내기' }));

    await waitFor(() => expect(seen.submit).toEqual([{ expectedVersion: 1 }]));
    expect(await screen.findByText('보냈어요.')).toBeInTheDocument();
  });

  it('tells the operator a repeat within ten minutes was not sent again', async () => {
    useBackend({ lists: { draft: [singleItem] }, details: [single], submitReply: () => ({ ...single, status: 'cancelled', replayed: true }) });
    const user = renderPage();
    const panel = await openSingle(user);
    await user.click(await panel.findByRole('button', { name: '보내기' }));
    await user.click(within(await screen.findByRole('dialog', { name: '민수님에게 보낼까요?' })).getByRole('button', { name: '보내기' }));

    expect(await screen.findByText('10분 안에 같은 내용을 이미 보냈어요. 새로 보내지 않았어요.')).toBeInTheDocument();
  });

  it('reopens for editing with the saved member name, and the confirmation names that member', async () => {
    useBackend({ lists: { draft: [singleItem] }, details: [single] });
    const user = renderPage();
    const panel = await openSingle(user);
    await user.click(await panel.findByRole('button', { name: '고치기' }));

    const composer = within(await screen.findByRole('dialog', { name: '발송 고치기' }));
    expect(composer.getByText('민수')).toBeInTheDocument();
    expect(composer.queryByText('선택한 회원')).toBeNull();
    await user.click(composer.getByRole('button', { name: '보내기' }));
    expect(await screen.findByRole('dialog', { name: '민수님에게 보낼까요?' })).toBeInTheDocument();
  });

  it('shows the stored estimate on a draft card and in its detail', async () => {
    const draft = detailOf({ id: 'c-bulk', status: 'draft', title: '러닝 크루 모집', estimatedRecipients: 340, viewer: viewerFlags({ canEdit: true, canSubmit: true }) });
    useBackend({
      lists: { draft: [campaign({ id: 'c-bulk', status: 'draft', title: '러닝 크루 모집', estimatedRecipients: 340 })] },
      details: [draft],
      audienceReplies: [() => ok({ audience: 342, noticeOff: 2, recipients: 340 })],
    });
    const user = renderPage();

    const card = (await lane('초안').findByText('러닝 크루 모집')).closest('button') as HTMLElement;
    expect(within(card).getByText(/예상 340명/)).toBeInTheDocument();
    await user.click(card);
    const panel = within(await screen.findByRole('dialog', { name: '발송 상세' }));
    expect(await panel.findByText('340명')).toBeInTheDocument();
  });

  it('counts a draft saved before estimates were stored when its detail opens, instead of showing a dash', async () => {
    const draft = detailOf({ id: 'c-old', status: 'draft', title: '예전 초안', estimatedRecipients: null, viewer: viewerFlags({ canEdit: true, canSubmit: true }) });
    useBackend({ lists: { draft: [campaign({ id: 'c-old', status: 'draft', title: '예전 초안', estimatedRecipients: null })] }, details: [draft] });
    const user = renderPage();
    await user.click((await lane('초안').findByText('예전 초안')).closest('button') as HTMLElement);
    const panel = within(await screen.findByRole('dialog', { name: '발송 상세' }));

    expect(await panel.findByText('22명')).toBeInTheDocument();
  });
});

describe('composing', () => {
  async function openComposer(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByRole('button', { name: /새 발송/ }));
    return within(await screen.findByRole('dialog', { name: '새 발송 작성' }));
  }

  it('shows the expected recipients for a broadcast and recounts when a condition is added', async () => {
    const seen = useBackend();
    const user = renderPage();
    const composer = await openComposer(user);

    expect(await composer.findByText('예상 22명 (공지 알림을 끈 2명 제외)')).toBeInTheDocument();
    expect(seen.preview.at(-1)).toEqual({ target: 'broadcast' });

    await user.selectOptions(composer.getByRole('combobox', { name: '조건 추가' }), 'gender');
    await user.click(composer.getByRole('radio', { name: '여성' }));
    await waitFor(() => expect(seen.preview.at(-1)).toEqual({ target: 'broadcast', gender: 'female' }));
  });

  it('folds each chosen condition into one chip and opens only the editor of the chip being changed', async () => {
    const seen = useBackend();
    const user = renderPage();
    const composer = await openComposer(user);
    const conditions = () => within(composer.getByRole('list', { name: '고른 조건' }));

    await user.selectOptions(composer.getByRole('combobox', { name: '조건 추가' }), 'sports');
    await user.click(composer.getByPlaceholderText('종목 검색해서 추가'));
    await user.click(await screen.findByRole('option', { name: '축구' }));
    await user.selectOptions(composer.getByRole('combobox', { name: '조건 추가' }), 'lastLogin');
    await user.selectOptions(composer.getByRole('combobox', { name: '마지막 접속 조건' }), 'inactive_over:30');

    expect(conditions().getByRole('button', { name: '종목 조건 고치기: 축구' })).toBeInTheDocument();
    expect(conditions().getByRole('button', { name: '마지막 접속 조건 고치기: 30일 넘게 미접속' })).toBeInTheDocument();
    // Folded: the sports search is gone while the last editor opened (마지막 접속) is the one showing.
    expect(composer.queryByPlaceholderText('종목 검색해서 추가')).toBeNull();
    expect(composer.getByRole('combobox', { name: '마지막 접속 조건' })).toBeInTheDocument();

    await user.click(conditions().getByRole('button', { name: '종목 조건 고치기: 축구' }));
    expect(composer.queryByRole('combobox', { name: '마지막 접속 조건' })).toBeNull();
    expect(composer.getByPlaceholderText('종목 검색해서 추가')).toBeInTheDocument();

    await waitFor(() => expect(seen.preview.at(-1)).toEqual({ target: 'broadcast', sportIds: ['s1'], lastLoginRule: 'inactive_over', lastLoginDays: 30 }));
    await user.click(conditions().getByRole('button', { name: '종목 조건 빼기' }));
    expect(conditions().queryByRole('button', { name: /종목 조건 고치기/ })).toBeNull();
    await waitFor(() => expect(seen.preview.at(-1)).toEqual({ target: 'broadcast', lastLoginRule: 'inactive_over', lastLoginDays: 30 }));
  });

  it('previews an ad inside the fixed frame and refuses to request it at night', async () => {
    vi.setSystemTime(NIGHT);
    const seen = useBackend();
    const user = renderPage();
    const composer = await openComposer(user);
    await user.type(composer.getByLabelText(/제목/), '신년 이벤트');

    await user.click(composer.getByRole('checkbox', { name: /광고 푸시/ }));
    const preview = within(composer.getByTestId('phone-push-preview'));
    expect(preview.getByText('(광고) 팀밋 · 신년 이벤트')).toBeInTheDocument();
    expect(preview.getByText('수신거부: 내 정보 › 알림 설정')).toBeInTheDocument();

    await user.click(composer.getByRole('button', { name: '승인 요청' }));
    expect(await composer.findByText(/광고를 보낼 수 없는 시간/)).toBeInTheDocument();
    expect(seen.create).toEqual([]);
  });

  it('at night an ad can still be saved as a draft', async () => {
    vi.setSystemTime(NIGHT);
    const seen = useBackend();
    const user = renderPage();
    const composer = await openComposer(user);
    await user.type(composer.getByLabelText(/제목/), '신년 이벤트');
    await user.click(composer.getByRole('checkbox', { name: /광고 푸시/ }));

    await user.click(composer.getByRole('button', { name: '초안 저장' }));
    await waitFor(() => expect(seen.create).toHaveLength(1));
    expect(seen.create[0]).toMatchObject({ isAdvertisement: true, title: '신년 이벤트' });
    expect(screen.queryByText(/광고를 보낼 수 없는 시간/)).toBeNull();
  });

  it('at night an ad can still be test-sent to the admin own device', async () => {
    vi.setSystemTime(NIGHT);
    const seen = useBackend();
    const user = renderPage();
    const composer = await openComposer(user);
    await user.type(composer.getByLabelText(/제목/), '신년 이벤트');
    await user.click(composer.getByRole('checkbox', { name: /광고 푸시/ }));

    await user.click(composer.getByRole('button', { name: '내 기기로 시험 발송' }));
    await waitFor(() => expect(seen.testSend).toBe(1));
    expect(await composer.findByText('내 기기로 시험 발송했어요.')).toBeInTheDocument();
    expect(composer.queryByText(/광고를 보낼 수 없는 시간/)).toBeNull();
  });

  it('keeps a competition target when the ad is turned on, and moves a single-user target to everyone', async () => {
    const draft = detailOf({
      id: 'c-comp', status: 'draft', version: 2, title: '대회 안내', deepLink: '/events', target: 'competition', competitionId: 't-1',
      competition: { id: 't-1', title: '겨울컵' }, viewer: viewerFlags({ canEdit: true }),
    });
    let patched: Record<string, unknown> | undefined;
    useBackend({ lists: { draft: [campaign({ id: 'c-comp', status: 'draft', title: '대회 안내', target: 'competition', competitionId: 't-1' })] }, details: [draft] });
    server.use(http.patch(`${api}/admin/push-campaigns/:id`, async ({ request }) => {
      patched = await request.json() as Record<string, unknown>;
      return ok(detailOf({ id: 'c-comp', status: 'draft', version: 3 }));
    }));
    const user = renderPage();
    await user.click((await lane('초안').findByText('대회 안내')).closest('button') as HTMLElement);
    await user.click(await within(await screen.findByRole('dialog', { name: '발송 상세' })).findByRole('button', { name: '고치기' }));
    const composer = within(await screen.findByRole('dialog', { name: '발송 고치기' }));

    await user.click(composer.getByRole('checkbox', { name: /광고 푸시/ }));
    expect(composer.getByRole('radio', { name: '참가팀' })).toBeChecked();
    expect(composer.getByRole('radio', { name: '특정 유저' })).toBeDisabled();
    await user.click(composer.getByRole('button', { name: '초안 저장' }));
    await waitFor(() => expect(patched).toMatchObject({ expectedVersion: 2, target: 'competition', competitionId: 't-1', isAdvertisement: true }));
  });

  it('moves a single-user target to everyone when the ad is turned on', async () => {
    useBackend();
    const user = renderPage();
    const composer = await openComposer(user);
    await user.click(composer.getByRole('radio', { name: '특정 유저' }));
    await user.click(composer.getByRole('checkbox', { name: /광고 푸시/ }));

    expect(composer.getByRole('radio', { name: '전체 회원' })).toBeChecked();
  });

  it('lets an ops admin read the ad rule but not turn the ad on', async () => {
    useBackend({ role: 'ops' });
    const user = renderPage();
    const composer = await openComposer(user);

    expect(composer.getByRole('checkbox', { name: /광고 푸시/ })).toBeDisabled();
  });

  it('blocks an ad request until the legal template is confirmed, but still allows a test send', async () => {
    useBackend({ summary: { adTemplateApproved: false } });
    const user = renderPage();
    const composer = await openComposer(user);
    await user.type(composer.getByLabelText(/제목/), '신년 이벤트');
    await user.click(composer.getByRole('checkbox', { name: /광고 푸시/ }));

    expect(await composer.findByText('광고 문구 틀이 아직 확인되지 않아 내 기기로 시험 발송만 할 수 있어요.')).toBeInTheDocument();
    expect(composer.getByRole('button', { name: '승인 요청' })).toBeDisabled();
    expect(composer.getByRole('button', { name: '내 기기로 시험 발송' })).toBeEnabled();
  });

  it('daytime: saves the ad as a draft with the ad flag and a broadcast target', async () => {
    const seen = useBackend();
    const user = renderPage();
    const composer = await openComposer(user);
    await user.type(composer.getByLabelText(/제목/), '신년 이벤트');
    await user.click(composer.getByRole('checkbox', { name: /광고 푸시/ }));

    await user.click(composer.getByRole('button', { name: '초안 저장' }));
    await waitFor(() => expect(seen.create).toHaveLength(1));
    expect(seen.create[0]).toMatchObject({ target: 'broadcast', title: '신년 이벤트', isAdvertisement: true });
  });

  it('urgent: needs a reason, then saves and sends without approval using the saved version', async () => {
    const seen = useBackend();
    let urgentBody: unknown;
    server.use(http.post(`${api}/admin/push-campaigns/:id/send-urgent`, async ({ request }) => {
      urgentBody = await request.json();
      return ok(detailOf({ id: 'created-1', status: 'sending', version: 2, urgent: true }));
    }));
    const user = renderPage();
    const composer = await openComposer(user);
    await user.type(composer.getByLabelText(/제목/), '경기장 변경');
    await user.click(composer.getByRole('checkbox', { name: /긴급 공지/ }));

    await user.click(composer.getByRole('button', { name: '승인 없이 지금 보내기' }));
    expect(await composer.findByText('긴급 공지 사유를 적어 주세요.')).toBeInTheDocument();
    expect(seen.create).toEqual([]);

    await user.type(composer.getByLabelText('긴급 사유'), '경기장이 바뀌었어요');
    await user.click(composer.getByRole('button', { name: '승인 없이 지금 보내기' }));
    await user.click(within(await screen.findByRole('dialog', { name: '승인 없이 지금 보낼까요?' })).getByRole('button', { name: '지금 보내기' }));

    await waitFor(() => expect(urgentBody).toEqual({ expectedVersion: 1 }));
    expect(seen.create[0]).toMatchObject({ title: '경기장 변경', urgentReason: '경기장이 바뀌었어요' });
    expect(seen.create[0]).not.toHaveProperty('requestedSendAt');
  });

  it('editing a pending send warns that approval is released and patches with the version it opened', async () => {
    let patched: Record<string, unknown> | undefined;
    const pending = detailOf({ id: 'c-edit', status: 'pending_approval', version: 5, title: '고칠 공지', viewer: viewerFlags({ canEdit: true }) });
    useBackend({ lists: { pending_approval: [campaign({ id: 'c-edit', status: 'pending_approval', title: '고칠 공지' })] }, details: [pending] });
    server.use(http.patch(`${api}/admin/push-campaigns/:id`, async ({ request }) => {
      patched = await request.json() as Record<string, unknown>;
      return ok(detailOf({ id: 'c-edit', status: 'draft', version: 6 }));
    }));
    const user = renderPage();
    await user.click((await lane('승인 대기').findByText('고칠 공지')).closest('button') as HTMLElement);
    await user.click(await within(await screen.findByRole('dialog', { name: '발송 상세' })).findByRole('button', { name: '고치기' }));

    const composer = within(await screen.findByRole('dialog', { name: '발송 고치기' }));
    expect(composer.getByText(/승인이 풀리고 초안으로 돌아가요/)).toBeInTheDocument();
    const title = composer.getByLabelText(/제목/);
    await user.clear(title);
    await user.type(title, '고친 공지');
    await user.click(composer.getByRole('button', { name: '초안 저장' }));

    await waitFor(() => expect(patched).toMatchObject({ expectedVersion: 5, title: '고친 공지', target: 'broadcast' }));
    expect(patched).not.toHaveProperty('id');
  });

  async function composeSingle(user: ReturnType<typeof userEvent.setup>, options: { urgentReason?: string } = {}) {
    const composer = await openComposer(user);
    await user.click(composer.getByRole('radio', { name: '특정 유저' }));
    await user.type(composer.getByRole('combobox'), '민수');
    await user.click(await screen.findByRole('option', { name: /민수/ }));
    await user.type(composer.getByLabelText(/제목/), '경기장 안내');
    if (options.urgentReason) {
      await user.click(composer.getByRole('checkbox', { name: /긴급 공지/ }));
      await user.type(composer.getByLabelText('긴급 사유'), options.urgentReason);
    }
    await user.click(composer.getByRole('button', { name: '보내기' }));
    await user.click(within(await screen.findByRole('dialog', { name: '민수님에게 보낼까요?' })).getByRole('button', { name: '보내기' }));
  }

  it('single user: confirms, saves, then submits the saved version — no approval step', async () => {
    const seen = useBackend({ details: [detailOf({ id: 'created-1', status: 'sending' })] });
    const user = renderPage();
    await composeSingle(user);

    await waitFor(() => expect(seen.submit).toEqual([{ expectedVersion: 1 }]));
    expect(seen.create[0]).toEqual({ target: 'user', targetUserId: 'user-9', title: '경기장 안내' });
    expect(screen.queryByText(/10분 안에 같은 내용을 보냈어요/)).toBeNull();
  });

  it('single user with an urgent reason: goes out through send-urgent with the saved version, never submit', async () => {
    const seen = useBackend({ details: [detailOf({ id: 'created-1', status: 'sending', urgent: true })] });
    let urgentBody: unknown;
    server.use(http.post(`${api}/admin/push-campaigns/:id/send-urgent`, async ({ request }) => {
      urgentBody = await request.json();
      return ok(detailOf({ id: 'created-1', status: 'sending', version: 2, urgent: true }));
    }));
    const user = renderPage();
    await composeSingle(user, { urgentReason: '경기장이 바뀌었어요' });

    await waitFor(() => expect(urgentBody).toEqual({ expectedVersion: 1 }));
    expect(seen.submit).toEqual([]);
    expect(seen.create[0]).toMatchObject({ target: 'user', targetUserId: 'user-9', urgentReason: '경기장이 바뀌었어요' });
  });

  it('single user with an urgent reason: a repeat within ten minutes opens the first send instead of a second one', async () => {
    const first = detailOf({ id: 'first-1', status: 'sent', title: '먼저 보낸 경기장 안내', version: 4, urgent: true });
    useBackend({ details: [first] });
    server.use(http.post(`${api}/admin/push-campaigns/:id/send-urgent`, () => ok({ ...first, replayed: true })));
    const user = renderPage();
    await composeSingle(user, { urgentReason: '경기장이 바뀌었어요' });

    expect(await screen.findByText(/10분 안에 같은 내용을 보냈어요/)).toBeInTheDocument();
    expect(await within(await screen.findByRole('dialog', { name: '발송 상세' })).findByRole('heading', { name: '먼저 보낸 경기장 안내' })).toBeInTheDocument();
  });

  it('single user: a repeat within ten minutes shows the notice and opens the first send instead', async () => {
    const first = detailOf({ id: 'first-1', status: 'sent', title: '먼저 보낸 경기장 안내', version: 4, sentAt: at('2026-12-19T11:55:00').toISOString() });
    useBackend({ details: [first], submitReply: () => ({ ...first, replayed: true }) });
    const user = renderPage();
    await composeSingle(user);

    expect(await screen.findByText(/10분 안에 같은 내용을 보냈어요/)).toBeInTheDocument();
    expect(await within(await screen.findByRole('dialog', { name: '발송 상세' })).findByRole('heading', { name: '먼저 보낸 경기장 안내' })).toBeInTheDocument();
  });
});
