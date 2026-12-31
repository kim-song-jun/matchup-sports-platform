import { redirect } from 'next/navigation';

interface Props {
  params: Promise<{ leagueId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/**
 * 리그 상세의 기본 진입 섹션. 대회 상세(`/admin/tournaments/:id` → `/overview`)와 동일하게
 * 개요(`/overview`)로 진입한다. 단 `?view=list`·`?view=board`처럼 일정 보기 파라미터가 명시된
 * 기존 딥링크는 하위 호환을 위해 일정(`/schedule`)으로 보낸다.
 */
export default async function AdminLeagueMatchDetailPage({ params, searchParams }: Props) {
  const { leagueId } = await params;
  const resolved = await searchParams;
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(resolved)) {
    for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value]) query.append(key, item);
  }
  const hasScheduleView = query.has('view');
  const section = hasScheduleView ? 'schedule' : 'overview';
  const suffix = query.size === 0 ? '' : `?${query.toString()}`;
  redirect(`/admin/league-matches/${encodeURIComponent(leagueId)}/${section}${suffix}`);
}
