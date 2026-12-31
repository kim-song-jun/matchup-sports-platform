import { redirect } from 'next/navigation';

interface Props {
  params: Promise<{ leagueId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/**
 * 경기 규칙은 통합 리그 정보(`/edit#rules`)로 합쳐졌다(Task 206 PR 4).
 * 기존 생성 마법사·징계 현황·개요 카드·북마크의 `/rules` 링크는 쿼리를 보존해 `#rules`로 연결한다.
 */
export default async function AdminLeagueRulesPage({ params, searchParams }: Props) {
  const { leagueId } = await params;
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) {
    for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value]) query.append(key, item);
  }
  const suffix = query.size === 0 ? '' : `?${query.toString()}`;
  redirect(`/admin/league-matches/${encodeURIComponent(leagueId)}/edit${suffix}#rules`);
}
