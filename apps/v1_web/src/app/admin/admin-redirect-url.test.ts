import { beforeEach, describe, expect, it, vi } from 'vitest';
import { redirect } from 'next/navigation';
import { buildAdminRedirectHref } from './admin-redirect-url';
import AdminAuditRedirect from './audit/page';
import AdminLeagueSeriesRedirect from './league-series/page';
import AdminNoticesRedirect from './notices/page';
import AdminErrorLogsRedirect from './ops/errors/page';
import AdminPushFailuresRedirect from './ops/push-failures/page';
import AdminPopupsRedirect from './popups/page';
import AdminIntegrationSettingsRedirect from './settings/integrations/page';
import AdminTournamentDetailPage from './tournaments/[id]/page';

vi.mock('next/navigation', () => ({ redirect: vi.fn() }));

beforeEach(() => vi.mocked(redirect).mockClear());

describe('buildAdminRedirectHref', () => {
  it('쿼리가 없으면 경로만 반환한다', () => {
    expect(buildAdminRedirectHref('/admin/settings', {})).toBe('/admin/settings');
    expect(buildAdminRedirectHref('/admin/settings')).toBe('/admin/settings');
  });

  it('고정 파라미터를 앞쪽에 두고 나머지 단일·배열 쿼리를 보존한다', () => {
    expect(
      buildAdminRedirectHref(
        '/admin/monitoring',
        { q: '결제 오류', tag: ['api', '500'], tab: 'other', empty: undefined },
        { tab: 'audit' },
      ),
    ).toBe('/admin/monitoring?tab=audit&q=%EA%B2%B0%EC%A0%9C+%EC%98%A4%EB%A5%98&tag=api&tag=500');
  });

  it('forcedParams 값이 null이면 들어온 키를 제거하고 나머지 쿼리만 보존한다', () => {
    expect(
      buildAdminRedirectHref('/admin/content', { tab: 'popups', q: '공지' }, { tab: null }),
    ).toBe('/admin/content?q=%EA%B3%B5%EC%A7%80');
  });
});

describe('구 어드민 리다이렉트 라우트 쿼리 보존', () => {
  it('/admin/audit은 tab=audit을 유지하면서 검색·기간 쿼리를 넘긴다', async () => {
    await AdminAuditRedirect({ searchParams: Promise.resolve({ q: 'test', from: '2026-12-01' }) });
    expect(redirect).toHaveBeenCalledWith('/admin/monitoring?tab=audit&q=test&from=2026-12-01');
  });

  it('/admin/popups는 targetPath와 추가 상태 쿼리를 모두 보존한다', async () => {
    await AdminPopupsRedirect({
      searchParams: Promise.resolve({ targetPath: '/tournaments/123', status: 'published' }),
    });
    expect(redirect).toHaveBeenCalledWith(
      '/admin/content?tab=popups&targetPath=%2Ftournaments%2F123&status=published',
    );
  });

  it('/admin/league-series는 tab=series와 검색 쿼리를 보존한다', async () => {
    await AdminLeagueSeriesRedirect({ searchParams: Promise.resolve({ q: 'twl' }) });
    expect(redirect).toHaveBeenCalledWith('/admin/league-matches?tab=series&q=twl');
  });

  it('/admin/ops/push-failures는 tab=push와 필터 쿼리를 보존한다', async () => {
    await AdminPushFailuresRedirect({ searchParams: Promise.resolve({ unacked: 'true' }) });
    expect(redirect).toHaveBeenCalledWith('/admin/monitoring?tab=push&unacked=true');
  });

  it('/admin/notices·/admin/ops/errors·/admin/settings/integrations는 들어온 tab을 무시하고 기본 탭을 유지한다', async () => {
    await AdminNoticesRedirect({ searchParams: Promise.resolve({ tab: 'popups', q: '긴급' }) });
    expect(redirect).toHaveBeenCalledWith('/admin/content?q=%EA%B8%B4%EA%B8%89');

    await AdminErrorLogsRedirect({ searchParams: Promise.resolve({ tab: 'audit', q: '500' }) });
    expect(redirect).toHaveBeenCalledWith('/admin/monitoring?q=500');

    await AdminIntegrationSettingsRedirect({ searchParams: Promise.resolve({ tab: 'reviews', from: 'hub' }) });
    expect(redirect).toHaveBeenCalledWith('/admin/settings?from=hub');
  });

  it('/admin/tournaments/[id]는 id를 인코딩하고 쿼리를 보존해 개요로 보낸다', async () => {
    await AdminTournamentDetailPage({
      params: Promise.resolve({ id: 'tour/123' }),
      searchParams: Promise.resolve({ from: '/admin/tournaments' }),
    });
    expect(redirect).toHaveBeenCalledWith(
      '/admin/tournaments/tour%2F123/overview?from=%2Fadmin%2Ftournaments',
    );
  });
});
