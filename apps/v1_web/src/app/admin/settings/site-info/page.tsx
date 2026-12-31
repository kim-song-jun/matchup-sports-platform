import { redirect } from 'next/navigation';
import { buildAdminRedirectHref, type AdminRedirectSearchParams } from '../../admin-redirect-url';

interface Props {
  searchParams: Promise<AdminRedirectSearchParams>;
}

/** 설정 허브(/admin/settings)의 탭 본문이다. 이 주소는 쿼리를 보존하는 딥링크로 남긴다. */
export default async function AdminSiteInfoSettingsRedirect({ searchParams }: Props) {
  redirect(buildAdminRedirectHref('/admin/settings', await searchParams, { tab: 'site-info' }));
}
