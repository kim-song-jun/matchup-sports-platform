import { redirect } from 'next/navigation';

interface Props {
  params: Promise<{ leagueId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/**
 * 대회 상세(`/admin/tournaments/:id/info`)와의 URL 대칭을 위한 별칭 리다이렉트.
 * 정규 리그의 통합 정보·규칙 화면(`/edit`)으로 쿼리를 보존해 연결한다.
 */
export default async function AdminLeagueInfoAliasPage({ params, searchParams }: Props) {
  const { leagueId } = await params;
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) {
    for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value]) query.append(key, item);
  }
  const suffix = query.size === 0 ? '' : `?${query.toString()}`;
  redirect(`/admin/league-matches/${encodeURIComponent(leagueId)}/edit${suffix}`);
}
