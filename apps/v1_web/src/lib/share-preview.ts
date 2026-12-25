import type { Metadata } from 'next';
import { formatTournamentDateTimeMedium } from '@/lib/date-utils';
import { maskContactNumbers } from '@/lib/public-text';
import { buildPublicMetadata, metadataDescription } from '@/lib/seo';
import { resolveTeamLogoUrl } from '@/lib/team-logo-presets';
import type { V1ScheduleType, V1TeamScheduleDetail } from '@/types/api';

/** 링크 미리보기에 나가는 사용자 글: 전화번호를 가리고 공백을 접는다. */
function plain(value: string | null | undefined): string {
  return maskContactNumbers(value?.replace(/\s+/g, ' ')).trim();
}

/** 팀 이름 뒤에 「팀」을 붙인 호칭. 이미 「팀」으로 끝나면 그대로 둔다. */
function teamEntityName(name: string): string {
  return name.endsWith('팀') ? name : `${name} 팀`;
}

type TeamImageSource = {
  teamId: string;
  logoUrl?: string | null;
  coverImageUrl?: string | null;
};

/** 팀 커버가 있으면 커버, 없으면 로고(정사각이라 작은 카드). 팀 상세와 같은 규칙이다. */
export function teamShareImage({ teamId, logoUrl, coverImageUrl }: TeamImageSource): { image?: string; squareImage: boolean } {
  const cover = coverImageUrl || undefined;
  const logo = resolveTeamLogoUrl({ teamId, logoUrl });
  return { image: cover || logo || undefined, squareImage: !cover && Boolean(logo) };
}

export function buildTeamSchedulesTitle(teamName: string): string {
  return `${plain(teamName)} 일정`;
}

/** 해체된 팀의 일정 화면 제목. 색인은 막지만 탭·미리보기 제목으로는 나가므로 이름도 같은 가림을 거친다. */
export function buildDissolvedTeamSchedulesTitle(teamName: string): string {
  return `${plain(teamName)} 일정 (해체된 팀)`;
}

export function buildTeamSchedulesDescription(teamName: string): string {
  return `${plain(teamName)}의 공개된 훈련·경기·행사 일정을 한눈에 확인하세요.`;
}

// ── 팀 초대 링크 ─────────────────────────────────────────────────────────────

/** 초대 랜딩이 로그아웃 방문자에게 이미 보여 주는 값(팀 이름·종목·지역·로고)과 팀 공개 화면의 멤버 수. */
export type TeamInviteShareInput = {
  teamId: string;
  teamName: string;
  sportName?: string | null;
  regionName?: string | null;
  logoUrl?: string | null;
  memberCount?: number | null;
};

/**
 * 초대 링크 미리보기. 주소가 곧 비밀 토큰이라 색인은 막고 og:url·canonical 은 내지 않는다(`path: null`) — 토큰을 받지도
 * 않으므로 어떤 메타 필드로도 새지 않는다. 링크가 죽었거나 확인하지 못한 경우(`invite` 가 null)는 팀 정보 없는 일반
 * 문구로 둔다 — 만료·회수·없음을 미리보기만으로 가르지 않는다.
 */
export function buildTeamInviteMetadata(invite: TeamInviteShareInput | null): Metadata {
  if (!invite) {
    return buildPublicMetadata({
      title: '팀 초대',
      description: '팀밋에서 받은 팀 초대 링크예요. 링크를 열어 확인해 보세요.',
      path: null,
      indexable: false,
    });
  }

  const entity = teamEntityName(plain(invite.teamName));
  const facts = [
    plain(invite.sportName),
    plain(invite.regionName),
    invite.memberCount && invite.memberCount > 0 ? `멤버 ${invite.memberCount}명` : '',
  ].filter(Boolean).join(' · ');
  const action = '초대 링크로 가입 신청을 보내면 팀장·매니저가 확인하고 승인해요.';

  return buildPublicMetadata({
    title: `${entity} 초대`,
    description: metadataDescription(facts ? `${facts}. ${action}` : `${entity}에서 초대했어요. ${action}`, action),
    path: null,
    ...teamShareImage({ teamId: invite.teamId, logoUrl: invite.logoUrl }),
    indexable: false,
  });
}

// ── 팀 일정 상세 ─────────────────────────────────────────────────────────────

export type TeamScheduleShareInput = Pick<V1TeamScheduleDetail, 'title' | 'type' | 'startAt' | 'visibility' | 'state'>;

const SCHEDULE_TYPE_LABEL: Record<V1ScheduleType, string> = { MATCH: '경기', TRAINING: '훈련', EVENT: '행사' };

/** 제목·일시·장소를 링크 미리보기에 내보내도 되는 일정: 공개(PUBLIC)이고 취소되지 않은 것뿐이다. */
export function isShareableSchedule(schedule: Pick<TeamScheduleShareInput, 'visibility' | 'state'>): boolean {
  return schedule.visibility === 'PUBLIC' && schedule.state !== 'CANCELLED';
}

/**
 * 공유할 수 없는 일정(비공개·팀 내 공개·취소·조회 실패로 `schedule` 이 null)은 제목이 새지 않도록 null 을
 * 돌려 호출부가 팀 일반 미리보기로 떨어지게 한다.
 */
export function buildTeamScheduleShare(
  team: { name: string },
  schedule: TeamScheduleShareInput | null,
  placeName?: string | null,
): { title: string; description: string } | null {
  if (!schedule || !isShareableSchedule(schedule)) return null;
  const teamName = plain(team.name);
  const typeLabel = SCHEDULE_TYPE_LABEL[schedule.type];
  const facts = [
    formatTournamentDateTimeMedium(schedule.startAt),
    plain(placeName),
    `${teamName} ${typeLabel} 일정`,
    schedule.state === 'COMPLETED' ? '종료' : '',
  ].filter(Boolean).join(' · ');
  return { title: `${plain(schedule.title)} · ${teamName}`, description: facts };
}

export function buildTeamScheduleMetadata(input: {
  teamId: string;
  scheduleId: string;
  team: { name: string; logoUrl?: string | null; coverImageUrl?: string | null };
  schedule: TeamScheduleShareInput | null;
  placeName?: string | null;
}): Metadata {
  const { teamId, scheduleId, team, schedule, placeName } = input;
  const path = `/teams/${encodeURIComponent(teamId)}/schedules/${encodeURIComponent(scheduleId)}`;
  const image = teamShareImage({ teamId, logoUrl: team.logoUrl, coverImageUrl: team.coverImageUrl });
  const share = buildTeamScheduleShare(team, schedule, placeName);
  if (share) return buildPublicMetadata({ ...share, path, ...image });
  return buildPublicMetadata({
    title: buildTeamSchedulesTitle(team.name),
    description: buildTeamSchedulesDescription(team.name),
    path,
    ...image,
    indexable: false,
  });
}
