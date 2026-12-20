'use client';

import { useCallback, useRef } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { fetchTeamScheduleDetail, invalidateScheduleAttendanceQueries, putMyScheduleAttendance } from '@/hooks/use-v1-api';
import { extractErrorCode } from '@/lib/error-message';
import type { ChatShareRsvpModel } from '@/lib/chat-share-card';
import { isChatMessagePages, patchChatScheduleRsvp } from '@/lib/chat-message-pages';
import { v1Keys } from '@/lib/query-keys';
import { isScheduleStaleConflict, mapScheduleErrorMessageUnlessGated } from '@/components/team-schedules/team-schedules.view-model';
import type { V1ChatShareRsvp, V1ClientSettableAttendanceStatus, V1TeamScheduleDetail } from '@/types/api';

/** Sends one answer. Resolves with the message to show under the buttons, or null when there is nothing to say. */
export type ChatShareRsvpAnswer = (target: ChatShareRsvpModel, status: V1ClientSettableAttendanceStatus) => Promise<string | null>;

type Response = V1ChatShareRsvp['response'];

function patchRoom(queryClient: QueryClient, roomId: string, scheduleId: string, update: (rsvp: V1ChatShareRsvp) => V1ChatShareRsvp) {
  // Returning undefined leaves a query untouched, so an unchanged read is not rewritten.
  queryClient.setQueriesData({ queryKey: v1Keys.chatMessages(roomId) }, (data: unknown) => {
    if (!isChatMessagePages(data)) return undefined;
    const next = patchChatScheduleRsvp(data, scheduleId, update);
    return next === data ? undefined : next;
  });
}

function sameResponse(a: Response, b: Response): boolean {
  return a === b || (a !== null && b !== null && a.status === b.status && a.version === b.version && a.waitlistPosition === b.waitlistPosition);
}

/** The server turns an answer away for these reasons when the card it was drawn from is out of date. */
function cardWasStale(err: unknown): boolean {
  const code = extractErrorCode(err);
  return isScheduleStaleConflict(err) || code === 'RSVP_DEADLINE_PASSED' || code === 'SCHEDULE_NOT_ACTIVE';
}

/** Mirrors the overlay's `open`: the schedule is upcoming and its RSVP deadline has not passed. */
function acceptsAnswers(schedule: V1TeamScheduleDetail): boolean {
  return schedule.state === 'SCHEDULED' && !(schedule.rsvpDeadlineAt !== null && Date.parse(schedule.rsvpDeadlineAt) < Date.now());
}

/**
 * The answer buttons of a team schedule card. The pressed button moves at once and every loaded card of the schedule follows,
 * then the server's result replaces the guess (a full team answers 참석 as WAITLISTED, and the version moves on). A failed
 * write puts the card back; one the server refused as out of date is re-read from the schedule, since an older page of the
 * room is not re-read by the refetch.
 */
export function useChatShareRsvp(roomId: string): ChatShareRsvpAnswer {
  const queryClient = useQueryClient();
  // A second answer for the same schedule would carry the version of the first and be refused as stale.
  const inFlight = useRef(new Set<string>());

  return useCallback(async (target, status) => {
    const { teamId, scheduleId } = target;
    if (inFlight.current.has(scheduleId)) return null;
    inFlight.current.add(scheduleId);

    const guess: NonNullable<Response> = { status, version: target.version, waitlistPosition: null };
    let before: Response = null;
    let captured = false;
    patchRoom(queryClient, roomId, scheduleId, (rsvp) => {
      if (!captured) {
        before = rsvp.response;
        captured = true;
      }
      return { ...rsvp, response: guess };
    });

    try {
      const result = await putMyScheduleAttendance(teamId, scheduleId, { status, expectedVersion: target.version });
      patchRoom(queryClient, roomId, scheduleId, (rsvp) => ({
        ...rsvp,
        response: { status: result.status, version: result.version, waitlistPosition: result.waitlistPosition },
      }));
      invalidateScheduleAttendanceQueries(queryClient, teamId, scheduleId);
      return null;
    } catch (err) {
      // Only the card still showing this guess goes back: a refetch that landed meanwhile holds newer truth.
      patchRoom(queryClient, roomId, scheduleId, (rsvp) => (sameResponse(rsvp.response, guess) ? { ...rsvp, response: before } : rsvp));
      if (cardWasStale(err)) {
        const [schedule] = await Promise.allSettled([fetchTeamScheduleDetail(queryClient, teamId, scheduleId)]);
        // A rejected read leaves the card as rolled back; the room refetch below is the fallback.
        if (schedule.status === 'fulfilled') {
          patchRoom(queryClient, roomId, scheduleId, (rsvp) => ({ ...rsvp, open: acceptsAnswers(schedule.value), response: schedule.value.myAttendance }));
        }
      }
      return mapScheduleErrorMessageUnlessGated(err, '응답을 보내지 못했어요. 다시 시도해 주세요.');
    } finally {
      inFlight.current.delete(scheduleId);
      void queryClient.invalidateQueries({ queryKey: v1Keys.chatMessages(roomId) });
    }
  }, [queryClient, roomId]);
}
