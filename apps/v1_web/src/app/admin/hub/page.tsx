import { redirect } from 'next/navigation';
import { buildAdminRedirectHref, type AdminRedirectSearchParams } from '../admin-redirect-url';

interface Props {
  searchParams: Promise<AdminRedirectSearchParams>;
}

/**
 * 대시보드 통합(B안, 2026-08-25)으로 할 일 인박스가 /admin 최상단 섹션으로 이동했다.
 * 북마크·딥링크가 죽지 않도록 구 URL 은 쿼리를 보존해 리다이렉트한다.
 */
export default async function AdminHubRedirect({ searchParams }: Props) {
  redirect(buildAdminRedirectHref('/admin', await searchParams));
}
