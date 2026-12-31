import { redirect } from 'next/navigation';
import { buildAdminRedirectHref, type AdminRedirectSearchParams } from '../admin-redirect-url';

interface Props {
  searchParams: Promise<AdminRedirectSearchParams>;
}

/**
 * 리그 허브 통합(2026-08-25)으로 목록이 /admin/league-matches 의 탭으로 이동했다.
 * 북마크·딥링크가 죽지 않도록 구 URL 은 쿼리를 보존해 리다이렉트한다.
 * 체계 상세([seriesId])·생성(new) 라우트는 그대로 산다.
 */
export default async function AdminLeagueSeriesRedirect({ searchParams }: Props) {
  redirect(buildAdminRedirectHref('/admin/league-matches', await searchParams, { tab: 'series' }));
}
