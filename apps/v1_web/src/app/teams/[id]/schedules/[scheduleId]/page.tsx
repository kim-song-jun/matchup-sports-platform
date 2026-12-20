import type { Metadata } from 'next';
import { buildNoIndexMetadata, fetchPublicV1 } from '@/lib/seo';
import { buildDissolvedTeamSchedulesTitle, buildTeamScheduleMetadata, isShareableSchedule } from '@/lib/share-preview';
import { TeamScheduleDetailPageClient } from '@/components/team-schedules/team-schedules-client';
import { scheduleLinkedMatchKind } from '@/components/team-schedules/team-schedules.view-model';
import type { PublicMatchDetail } from '@/components/public-game-records/types';
import type { V1TeamDetail, V1TeamMatch, V1TeamScheduleDetail } from '@/types/api';

/** 상대가 확정된 경기 일정의 장소 — 상세 화면과 같이 대회 경기는 구장, 친선·리그는 팀 매치의 장소다. */
async function loadLinkedPlaceName(schedule: V1TeamScheduleDetail): Promise<string | null> {
  if (schedule.matchConfirmed !== true || !schedule.linkedMatch) return null;
  const { tournamentId, teamMatchId } = schedule.linkedMatch;
  try {
    // 리그 대진은 `tournamentId` 에도 리그 id 가 들어 있어 `tournamentId` 만으로는 대회 경기와 가려지지 않는다.
    if (tournamentId && scheduleLinkedMatchKind(schedule.linkedMatch) === 'TOURNAMENT') {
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

/** 읽기에 실패하면 원인을 남기고 undefined 를 돌려준다 — 호출부가 「없음(null)」과 가려 일반 문구로 낮춘다. */
async function readOrLog<T>(what: string, path: string, options?: { cache?: 'no-store' }): Promise<T | null | undefined> {
  try {
    return await fetchPublicV1<T>(path, options);
  } catch (error) {
    console.error(`[team-schedule-metadata] ${what} 읽지 못해 일반 문구로 낮춰요`, error);
    return undefined;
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
  // 화면 본문은 클라이언트가 그리므로 한도(429)·장애로 메타데이터만 못 만들어도 페이지는 열려야 한다.
  const [team, schedule] = await Promise.all([
    readOrLog<V1TeamDetail>('팀 정보를', teamPath),
    readOrLog<V1TeamScheduleDetail>('일정 정보를', `${teamPath}/schedules/${encodeURIComponent(scheduleId)}`, { cache: 'no-store' }),
  ]);
  if (team === undefined) return buildNoIndexMetadata('팀 일정');
  if (!team) return buildNoIndexMetadata('팀 일정을 찾을 수 없어요');
  if (team.dissolution) return buildNoIndexMetadata(buildDissolvedTeamSchedulesTitle(team.name));

  return buildTeamScheduleMetadata({
    teamId: id,
    scheduleId,
    team: { name: team.name, logoUrl: team.profile?.logoUrl, coverImageUrl: team.profile?.coverImageUrl },
    schedule: schedule ?? null,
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
