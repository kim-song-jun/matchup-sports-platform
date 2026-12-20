import type { Metadata } from 'next';
import { buildNoIndexMetadata, fetchPublicV1 } from '@/lib/seo';
import { buildTeamScheduleMetadata, isShareableSchedule } from '@/lib/share-preview';
import { TeamScheduleDetailPageClient } from '@/components/team-schedules/team-schedules-client';
import type { PublicMatchDetail } from '@/components/public-game-records/types';
import type { V1TeamDetail, V1TeamMatch, V1TeamScheduleDetail } from '@/types/api';

/** 상대가 확정된 경기 일정의 장소 — 상세 화면과 같이 대회 경기는 구장, 친선·리그는 팀 매치의 장소다. */
async function loadLinkedPlaceName(schedule: V1TeamScheduleDetail): Promise<string | null> {
  if (schedule.matchConfirmed !== true || !schedule.linkedMatch) return null;
  const { tournamentId, teamMatchId } = schedule.linkedMatch;
  try {
    if (tournamentId) {
      const fixture = await fetchPublicV1<Pick<PublicMatchDetail, 'venue'>>(
        `/tournaments/${encodeURIComponent(tournamentId)}/matches/${encodeURIComponent(teamMatchId)}`,
      );
      return fixture?.venue?.trim() || null;
    }
    const teamMatch = await fetchPublicV1<Pick<V1TeamMatch, 'place' | 'placeName'>>(`/team-matches/${encodeURIComponent(teamMatchId)}`);
    return teamMatch?.place?.name ?? teamMatch?.placeName ?? null;
  } catch (error) {
    console.error('[team-schedule-metadata] 연결된 경기의 장소를 읽지 못했어요', error);
    return null;
  }
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string; scheduleId: string }>;
}): Promise<Metadata> {
  const { id, scheduleId } = await params;
  const teamPath = `/teams/${encodeURIComponent(id)}`;
  // 일정은 공개 범위·취소가 바로 반영돼야 해서 캐시하지 않는다. 헤더 없이 불러 로그아웃 방문자가 보는 값만 쓴다.
  const [team, schedule] = await Promise.all([
    fetchPublicV1<V1TeamDetail>(teamPath),
    fetchPublicV1<V1TeamScheduleDetail>(`${teamPath}/schedules/${encodeURIComponent(scheduleId)}`, { cache: 'no-store' }),
  ]);
  if (!team) return buildNoIndexMetadata('팀 일정을 찾을 수 없어요');
  if (team.dissolution) return buildNoIndexMetadata(`${team.name} 일정 (해체된 팀)`);

  return buildTeamScheduleMetadata({
    teamId: id,
    scheduleId,
    team: { name: team.name, logoUrl: team.profile?.logoUrl, coverImageUrl: team.profile?.coverImageUrl },
    schedule,
    placeName: schedule && isShareableSchedule(schedule) ? await loadLinkedPlaceName(schedule) : null,
  });
}

export default async function TeamScheduleDetailPage({
  params,
}: {
  params: Promise<{ id: string; scheduleId: string }>;
}) {
  const { id, scheduleId } = await params;
  return <TeamScheduleDetailPageClient teamId={id} scheduleId={scheduleId} />;
}
