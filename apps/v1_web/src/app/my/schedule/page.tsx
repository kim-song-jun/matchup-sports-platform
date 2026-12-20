import type { Metadata } from 'next';
import { MySchedulePageClient } from '@/components/team-schedules/team-schedules-client';

export const metadata: Metadata = { title: '내 일정' };

export default function MySchedulePage() {
  return <MySchedulePageClient />;
}
