import { redirect } from 'next/navigation';
import { buildAdminRedirectHref, type AdminRedirectSearchParams } from '../../admin-redirect-url';

interface Props {
  searchParams: Promise<AdminRedirectSearchParams>;
}

/**
 * 모니터링 허브 통합(2026-08-25)으로 본문이 /admin/monitoring 의 탭으로 이동했다.
 * 북마크·감사 로그·공유된 딥링크가 죽지 않도록 구 URL 은 쿼리를 보존해 리다이렉트한다.
 */
export default async function AdminPushFailuresRedirect({ searchParams }: Props) {
  redirect(buildAdminRedirectHref('/admin/monitoring', await searchParams, { tab: 'push' }));
}
