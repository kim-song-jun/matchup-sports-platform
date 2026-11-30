'use client';

import { AdminPageHeader, OperationFlagTogglePanel } from '@/components/admin';

export default function AdminOperationFlagsPage() {
  return (
    <>
      <AdminPageHeader
        eyebrow="운영"
        title="경기 운영 플래그"
        description="모든 변경은 감사 기록에 남아요."
      />
      <div className="tm-content-enter">
        <OperationFlagTogglePanel />
      </div>
    </>
  );
}
