import { redirect } from 'next/navigation';
import { buildAdminRedirectHref, type AdminRedirectSearchParams } from '../../admin-redirect-url';

interface Props {
  searchParams: Promise<AdminRedirectSearchParams>;
}

export default async function NewStagedPage({ searchParams }: Props) {
  redirect(buildAdminRedirectHref('/admin/tournaments/new', await searchParams, { format: 'staged' }));
}
