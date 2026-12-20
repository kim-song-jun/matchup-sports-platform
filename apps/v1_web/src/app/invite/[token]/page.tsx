import type { Metadata } from 'next';
import { TeamInviteLandingClient } from '@/components/teams/team-invite-landing-client';
import { fetchPublicV1 } from '@/lib/seo';
import { buildTeamInviteMetadata, type TeamInviteShareInput } from '@/lib/share-preview';
import type { V1TeamDetail, V1TeamInviteLinkPreview } from '@/types/api';

/** 토큰이 곧 접근 수단이라, 읽기 실패 로그에는 주소 대신 이 라벨만 남긴다. */
const INVITE_LINK_ROUTE = '/team-invite-links/:token';

/**
 * 로그아웃 방문자가 랜딩에서 보는 값으로만 미리보기를 만든다. 만료·회수·없음(404·410)은 null 이고,
 * 이 엔드포인트는 IP 당 분당 30회로 막혀 있어 429·장애도 페이지를 깨지 않고 일반 문구로 낮춘다.
 */
async function loadInviteShareInput(token: string): Promise<TeamInviteShareInput | null> {
  try {
    const preview = await fetchPublicV1<V1TeamInviteLinkPreview>(`/team-invite-links/${encodeURIComponent(token)}`, {
      cache: 'no-store',
      routeLabel: INVITE_LINK_ROUTE,
    });
    if (!preview) return null;
    const { team } = preview;
    return {
      teamId: team.id,
      teamName: team.name,
      sportName: team.sportName,
      regionName: team.regionName,
      logoUrl: team.logoUrl,
      memberCount: await loadMemberCount(team.id),
    };
  } catch (error) {
    console.error('[invite-metadata] 초대 링크 미리보기를 만들지 못해 일반 문구로 낮춰요', error);
    return null;
  }
}

/** 팀 공개 화면에 이미 나오는 멤버 수. 읽지 못해도 미리보기에서 그 줄만 빠진다. */
async function loadMemberCount(teamId: string): Promise<number | null> {
  try {
    const team = await fetchPublicV1<Pick<V1TeamDetail, 'memberCount'>>(`/teams/${encodeURIComponent(teamId)}`);
    return team?.memberCount ?? null;
  } catch (error) {
    console.error('[invite-metadata] 팀 멤버 수를 읽지 못했어요', error);
    return null;
  }
}

export async function generateMetadata({ params }: { params: Promise<{ token: string }> }): Promise<Metadata> {
  const { token } = await params;
  return buildTeamInviteMetadata(token, await loadInviteShareInput(token));
}

export default async function TeamInvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <TeamInviteLandingClient token={token} />;
}
