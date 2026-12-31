import { redirect } from 'next/navigation';
import { buildAdminRedirectHref, type AdminRedirectSearchParams } from '../admin-redirect-url';

interface Props {
  searchParams: Promise<AdminRedirectSearchParams>;
}

/**
 * 콘텐츠 허브 통합(2026-08-25)으로 본문이 /admin/content 의 탭으로 이동했다.
 * 대회 셸의 '홍보 팝업 만들기' 딥링크(?targetPath=)를 포함해 기존 쿼리를 모두 보존한다
 * (안전성 검증은 PopupsView 쪽 isSafePopupTargetPath 가 계속 담당).
 */
export default async function AdminPopupsRedirect({ searchParams }: Props) {
  redirect(buildAdminRedirectHref('/admin/content', await searchParams, { tab: 'popups' }));
}
