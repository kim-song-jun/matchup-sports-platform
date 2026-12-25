import { useMemo, useState } from 'react';
import { useV1MyMatches, useV1MySchedule, useV1MyTeamMatchesInfinite, useV1MyTeams } from '@/hooks/use-v1-api';
import { formatTournamentDateTimeShort } from '@/lib/date-utils';
import type { V1MyScheduleItem, V1MyTeam, V1MyTeamMatch } from '@/types/api';
import type { ChatShareCandidate } from './community.types';

export const SCHEDULE_TEAM_ROOM_ONLY = '팀 채팅방에서만 보낼 수 있어요';
export const SCHEDULE_PRIVATE = '비공개 일정은 보낼 수 없어요';

/** Upcoming, non-cancelled matches I joined or created, deduplicated and soonest first (the server also rejects cancelled matches with 400). */
function upcomingMatches(matches: Array<{ id: string; title: string; startsAt: string; placeName: string; status: string }>, fromIso: string): ChatShareCandidate[] {
  const seen = new Set<string>();
  return matches
    .filter((match) => match.status !== 'cancelled' && match.startsAt >= fromIso && !seen.has(match.id) && seen.add(match.id))
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
    .map((match) => ({
      kind: 'match' as const,
      targetId: match.id,
      title: match.title,
      when: formatTournamentDateTimeShort(match.startsAt),
      sub: match.placeName,
    }));
}

/**
 * Whether a team schedule may be sent to this room, mirroring the server's audience rule: private never, team-only just to
 * that team's own room. The server enforces it again on send; this only explains the refusal up front.
 */
function scheduleBlockedReason(item: Pick<V1MyScheduleItem, 'visibility' | 'teamId'>, roomTeamId: string | null): string | undefined {
  if (item.visibility === 'PRIVATE') return SCHEDULE_PRIVATE;
  if (item.visibility === 'PUBLIC' || item.teamId === roomTeamId) return undefined;
  return SCHEDULE_TEAM_ROOM_ONLY;
}

/**
 * Friendly team matches my team hosts or was approved into, whatever their recruitment state (a closed one is sent as a
 * one-line card). The two requests are filtered by the server, so every row is shareable and upcoming (hence dated); this only merges them.
 */
function mergeTeamMatches(items: V1MyTeamMatch[]): ChatShareCandidate[] {
  const seen = new Set<string>();
  return items
    .filter((match): match is V1MyTeamMatch & { startsAt: string } => match.startsAt !== null)
    .filter((match) => !seen.has(match.teamMatchId) && seen.add(match.teamMatchId))
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
    .map((match) => ({
      kind: 'team_match' as const,
      targetId: match.teamMatchId,
      title: match.title,
      when: formatTournamentDateTimeShort(match.startsAt),
      sub: match.teamName ?? null,
    }));
}

function activeTeams(teams: V1MyTeam[]): ChatShareCandidate[] {
  return teams
    .filter((team) => team.status === 'active')
    .map((team) => ({
      kind: 'team' as const,
      targetId: team.teamId,
      title: team.name,
      when: null,
      sub: [team.sport.name, team.region?.name].filter(Boolean).join(' · ') || null,
    }));
}

/**
 * Candidates for the share sheet, requested only while it is open.
 * `roomTeamId` is the team this room belongs to (null for other rooms); it decides which schedules are blocked.
 */
export function useChatShareCandidates(roomTeamId: string | null) {
  const [open, setOpen] = useState(false);
  const from = useMemo(() => new Date().toISOString(), [open]);
  const schedules = useV1MySchedule({ status: 'scheduled', from, limit: 30 }, { enabled: open });
  const joinedMatches = useV1MyMatches({ mode: 'joined', limit: 30 }, { enabled: open });
  const createdMatches = useV1MyMatches({ mode: 'created', limit: 30 }, { enabled: open });
  const hostedTeamMatches = useV1MyTeamMatchesInfinite('hosted', { enabled: open, from, kind: 'friendly' });
  const approvedTeamMatches = useV1MyTeamMatchesInfinite('applied', { enabled: open, from, kind: 'friendly', status: 'approved' });
  const teams = useV1MyTeams(undefined, { enabled: open });
  const queries = [schedules, joinedMatches, createdMatches, hostedTeamMatches, approvedTeamMatches, teams];

  return {
    open,
    setOpen,
    status: queries.some((query) => query.isError) ? 'error' as const : queries.some((query) => query.isPending) ? 'loading' as const : 'ready' as const,
    schedules: (schedules.data?.items ?? []).map((item) => ({
      kind: 'team_schedule' as const,
      targetId: item.id,
      title: item.title,
      when: formatTournamentDateTimeShort(item.startAt),
      sub: item.teamName,
      blockedReason: scheduleBlockedReason(item, roomTeamId),
    })),
    matches: upcomingMatches([...(joinedMatches.data?.items ?? []), ...(createdMatches.data?.items ?? [])], from),
    teamMatches: mergeTeamMatches([hostedTeamMatches, approvedTeamMatches].flatMap((query) => query.data?.pages.flatMap((page) => page.items) ?? [])),
    teams: activeTeams(teams.data?.items ?? []),
    retry: () => queries.forEach((query) => void query.refetch()),
  };
}
