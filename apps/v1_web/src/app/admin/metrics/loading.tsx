import { AdminKpiGridSkeleton, AdminTableSkeleton } from '@/components/admin/admin-skeleton';

export default function Loading() {
  return (
    <>
      <AdminKpiGridSkeleton count={4} />
      <AdminTableSkeleton rows={6} cols={4} />
    </>
  );
}
