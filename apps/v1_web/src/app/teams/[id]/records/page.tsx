import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { TeamRecordsPageClient } from './team-records-page-client';
import { JsonLd } from '@/components/seo/json-ld';
import { buildNoIndexMetadata, buildPublicMetadata, buildTeamRecordsDescription, fetchPublicV1 } from '@/lib/seo';
import { buildTeamSubpageBreadcrumbLd } from '@/lib/structured-data';
import type { PublicTeamRecordsResponse, TeamRecordCategory } from '@/components/public-game-records/types';
import type { V1TeamDetail } from '@/types/api';

type RecordsSearchParams = Record<string, string | string[] | undefined>;

function firstSearchParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function normalizeRecordsFilters(searchParams: RecordsSearchParams | undefined) {
  const rawType = firstSearchParam(searchParams?.type);
  const type: TeamRecordCategory | undefined =
    rawType === 'league' || rawType === 'tournament' || rawType === 'friendly' ? rawType : undefined;
  const rawSeason = firstSearchParam(searchParams?.season);
  const season = rawSeason && /^[0-9]{4}$/.test(rawSeason) ? rawSeason : undefined;
  return { season, type };
}

function recordsPath(id: string, filters: { season?: string; type?: TeamRecordCategory }) {
  const query = new URLSearchParams();
  if (filters.season) query.set('season', filters.season);
  if (filters.type) query.set('type', filters.type);
  const suffix = query.toString();
  return `/teams/${encodeURIComponent(id)}/records${suffix ? `?${suffix}` : ''}`;
}

/**
 * 팀이 기록 공개를 껐으면 서버가 비로그인 조회에 403(TEAM_RECORDS_HIDDEN)을 준다. 이 서버 렌더는 로그인 쿠키 없이 읽으므로
 * 그 팀의 팀원도 같은 응답을 받는다 — 404로 돌리면 팀원이 자기 팀 전적을 못 열어서, 가려졌다는 표시만 남기고 시드 없이
 * 클라이언트가 세션으로 다시 읽게 한다(팀원은 내용, 그 밖은 안내).
 */
const RECORDS_HIDDEN = 'hidden' as const;

async function readTeamRecords(path: string): Promise<PublicTeamRecordsResponse | typeof RECORDS_HIDDEN | null> {
  try {
    return await fetchPublicV1<PublicTeamRecordsResponse>(path, { cache: 'no-store' });
  } catch (error) {
    if (error instanceof Error && error.message.includes('(403)')) return RECORDS_HIDDEN;
    throw error;
  }
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const records = await readTeamRecords(`/teams/${encodeURIComponent(id)}/records`);
  if (records === RECORDS_HIDDEN) return buildNoIndexMetadata('팀 전적');
  if (!records) return buildNoIndexMetadata('팀 전적을 찾을 수 없어요');
  // 해체된 팀은 팀 상세와 같이 검색에서 뺀다.
  const team = await fetchPublicV1<V1TeamDetail>(`/teams/${encodeURIComponent(id)}`);
  if (team?.dissolution) return buildNoIndexMetadata(`${records.teamName} 전적 (해체된 팀)`);
  return buildPublicMetadata({
    title: `${records.teamName} 전적`,
    description: buildTeamRecordsDescription(records),
    path: `/teams/${id}/records`,
  });
}

export default async function TeamRecordsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<RecordsSearchParams>;
}) {
  const { id } = await params;
  const filters = normalizeRecordsFilters(searchParams ? await searchParams : undefined);
  const records = await readTeamRecords(recordsPath(id, filters));
  if (records === RECORDS_HIDDEN) return <TeamRecordsPageClient teamId={id} />;
  if (!records) notFound();
  // 빵부스러기 중간 항목인 팀 상세가 noindex 인 해체된 팀에는 달지 않는다. 팀 상세가 없는(비공개) 팀도 마찬가지다.
  const team = await fetchPublicV1<V1TeamDetail>(`/teams/${encodeURIComponent(id)}`);
  const showBreadcrumb = Boolean(team) && !team?.dissolution;
  return (
    <>
      {showBreadcrumb && (
        <JsonLd data={buildTeamSubpageBreadcrumbLd({ id, name: records.teamName }, { name: '전적', segment: 'records' })} />
      )}
      <TeamRecordsPageClient teamId={id} seed={records} seedSeason={filters.season} seedType={filters.type} />
    </>
  );
}
