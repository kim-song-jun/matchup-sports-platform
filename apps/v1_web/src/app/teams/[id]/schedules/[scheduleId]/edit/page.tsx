import type { Metadata } from 'next';
import { Suspense } from 'react';
import { TeamScheduleFormPageClient } from '@/components/team-schedules/team-schedules-client';

export const metadata: Metadata = { title: '일정 수정' };

export default async function TeamScheduleEditPage({
  params,
}: {
  params: Promise<{ id: string; scheduleId: string }>;
}) {
  const { id, scheduleId } = await params;
  return (
    <Suspense fallback={null}>
      <TeamScheduleFormPageClient teamId={id} scheduleId={scheduleId} />
    </Suspense>
  );
}
