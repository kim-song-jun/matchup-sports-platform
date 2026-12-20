import { useEffect, useMemo, useState } from 'react';
import type { InfiniteData, UseInfiniteQueryResult } from '@tanstack/react-query';
import { useV1MyMatches, useV1MySchedule, useV1MyTeamMatchesInfinite, useV1MyTeams } from '@/hooks/use-v1-api';
import { formatTournamentDateTimeShort } from '@/lib/date-utils';
import type { CursorPage, V1MyScheduleItem, V1MyTeam, V1MyTeamMatch } from '@/types/api';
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
 * Upcoming friendly team matches my team hosts or was approved into, whatever their recruitment state (a closed one is
 * sent as a one-line card). League and tournament matches are not shareable; the server already leaves out cancelled ones.
 */
function upcomingTeamMatches(items: V1MyTeamMatch[], fromIso: string): ChatShareCandidate[] {
  const seen = new Set<string>();
  return items
    .filter((match) => (match.relation === 'host_team' || match.relation === 'approved')
      && !match.league && match.startsAt >= fromIso && !seen.has(match.teamMatchId) && seen.add(match.teamMatchId))
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
    .map((match) => ({
      kind: 'team_match' as const,
      targetId: match.teamMatchId,
      title: match.title,
      when: formatTournamentDateTimeShort(match.startsAt),
      sub: match.teamName ?? null,
    }));
}

/** `/me/team-matches` is oldest first and has no lower bound, so the upcoming rows can sit behind many past ones. */
const TEAM_MATCH_PAGE_CAP = 10;

/**
 * Keeps loading pages while the sheet is open until the rows reach `fromIso`, then stops.
 * Returns whether another page is still on its way, so the sheet keeps showing its loading state.
 */
function useWalkToUpcoming(query: UseInfiniteQueryResult<InfiniteData<CursorPage<V1MyTeamMatch>>>, fromIso: string, enabled: boolean): boolean {
  const { data, hasNextPage, isFetchingNextPage, isError, fetchNextPage } = query;
  const pages = data?.pages ?? [];
  const lastRow = pages.at(-1)?.items.at(-1);
  const walking = enabled && Boolean(hasNextPage) && !isError && pages.length < TEAM_MATCH_PAGE_CAP && (!lastRow || lastRow.startsAt < fromIso);
  useEffect(() => {
    if (walking && !isFetchingNextPage) void fetchNextPage();
  }, [walking, isFetchingNextPage, fetchNextPage, pages.length]);
  return walking;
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
  const recruitingTeamMatches = useV1MyTeamMatchesInfinite('all', { enabled: open, status: 'recruiting' });
  const closedTeamMatches = useV1MyTeamMatchesInfinite('all', { enabled: open, status: 'closed' });
  const matchedTeamMatches = useV1MyTeamMatchesInfinite('all', { enabled: open, status: 'matched' });
  const teams = useV1MyTeams(undefined, { enabled: open });
  const queries = [schedules, joinedMatches, createdMatches, recruitingTeamMatches, closedTeamMatches, matchedTeamMatches, teams];
  const walkers = [
    useWalkToUpcoming(recruitingTeamMatches, from, open),
    useWalkToUpcoming(closedTeamMatches, from, open),
    useWalkToUpcoming(matchedTeamMatches, from, open),
  ];

  return {
    open,
    setOpen,
    status: queries.some((query) => query.isError) ? 'error' as const
      : queries.some((query) => query.isPending) || walkers.some(Boolean) ? 'loading' as const : 'ready' as const,
    schedules: (schedules.data?.items ?? []).map((item) => ({
      kind: 'team_schedule' as const,
      targetId: item.id,
      title: item.title,
      when: formatTournamentDateTimeShort(item.startAt),
      sub: item.teamName,
      blockedReason: scheduleBlockedReason(item, roomTeamId),
    })),
    matches: upcomingMatches([...(joinedMatches.data?.items ?? []), ...(createdMatches.data?.items ?? [])], from),
    teamMatches: upcomingTeamMatches(
      [recruitingTeamMatches, closedTeamMatches, matchedTeamMatches].flatMap((query) => query.data?.pages.flatMap((page) => page.items) ?? []),
      from,
    ),
    teams: activeTeams(teams.data?.items ?? []),
    retry: () => queries.forEach((query) => void query.refetch()),
  };
}
