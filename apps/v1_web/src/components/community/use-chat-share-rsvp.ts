'use client';

import { useCallback, useRef } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { fetchTeamScheduleDetail, invalidateScheduleAttendanceQueries, putMyScheduleAttendance } from '@/hooks/use-v1-api';
import { extractErrorCode, isGloballyHandledError } from '@/lib/error-message';
import type { ChatShareRsvpModel } from '@/lib/chat-share-card';
import { isChatMessagePages, patchChatScheduleRsvp } from '@/lib/chat-message-pages';
import { v1Keys } from '@/lib/query-keys';
import { isScheduleStaleConflict, mapScheduleErrorMessageUnlessGated } from '@/components/team-schedules/team-schedules.view-model';
import type { V1ChatShareRsvp, V1ClientSettableAttendanceStatus, V1TeamScheduleDetail } from '@/types/api';

/**
 * Sends one answer. Resolves with the message to show under the buttons, or null when there is nothing to say. Answers given
 * while one for the same schedule is still on its way share that run's promise: only the last of them is sent.
 */
export type ChatShareRsvpAnswer = (target: ChatShareRsvpModel, status: V1ClientSettableAttendanceStatus) => Promise<string | null>;

type Choice = V1ClientSettableAttendanceStatus;
type Response = V1ChatShareRsvp['response'];
/** One schedule's answers in flight: the version the next write must carry, the last choice made meanwhile and what the cards were last told. */
type Run = { version: number; queued: Choice | null; shown: NonNullable<Response> | null; done: Promise<string | null> };

function patchRoom(queryClient: QueryClient, roomId: string, scheduleId: string, update: (rsvp: V1ChatShareRsvp) => V1ChatShareRsvp | null) {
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

/** What the card's pressed button shows for a stored answer: a waitlisted 참석 is still 참석. */
function choiceOf(response: NonNullable<Response>): Choice {
  return response.status === 'WAITLISTED' ? 'GOING' : response.status;
}

/** The server turns an answer away for these reasons when the card it was drawn from is out of date. */
function cardWasStale(err: unknown): boolean {
  const code = extractErrorCode(err);
  return isScheduleStaleConflict(err) || code === 'RSVP_DEADLINE_PASSED' || code === 'SCHEDULE_NOT_ACTIVE';
}

/** The viewer left the team, or the schedule is gone: no card of it can be answered any more, on any page. */
function viewerCannotAnswer(err: unknown): boolean {
  const code = extractErrorCode(err);
  return code === 'PERMISSION_DENIED' || code === 'NOT_FOUND_OR_ARCHIVED';
}

/** Mirrors the overlay's `open`: the schedule is upcoming and its RSVP deadline has not passed. */
function acceptsAnswers(schedule: V1TeamScheduleDetail): boolean {
  return schedule.state === 'SCHEDULED' && !(schedule.rsvpDeadlineAt !== null && Date.parse(schedule.rsvpDeadlineAt) < Date.now());
}

/**
 * The answer buttons of a team schedule card. The pressed button moves at once and every loaded card of the schedule follows,
 * then the server's result replaces the guess (a full team answers 참석 as WAITLISTED, and the version moves on). A failed
 * write puts the card back; one the server refused as out of date is re-read from the schedule, since an older page of the
 * room is not re-read by the refetch; one refused because the viewer left or the schedule is gone takes the buttons off every card.
 *
 * A second answer carries the first one's version, so it cannot be sent until the first settles: taps made meanwhile are
 * coalesced into the last one, which is then sent with the new version.
 */
export function useChatShareRsvp(roomId: string): ChatShareRsvpAnswer {
  const queryClient = useQueryClient();
  const runs = useRef(new Map<string, Run>());

  return useCallback((target, status) => {
    const { teamId, scheduleId } = target;
    const patch = (update: (rsvp: V1ChatShareRsvp) => V1ChatShareRsvp | null) => patchRoom(queryClient, roomId, scheduleId, update);

    const running = runs.current.get(scheduleId);
    if (running) {
      const guess: NonNullable<Response> = { status, version: running.version, waitlistPosition: null };
      running.queued = status;
      running.shown = guess;
      patch((rsvp) => ({ ...rsvp, response: guess }));
      return running.done;
    }

    const run: Run = { version: target.version, queued: null, shown: null, done: Promise.resolve(null) };
    runs.current.set(scheduleId, run);

    // What the server last confirmed, which a failed write goes back to.
    let confirmed: Response = null;
    let captured = false;
    const show = (choice: Choice) => {
      const guess: NonNullable<Response> = { status: choice, version: run.version, waitlistPosition: null };
      run.shown = guess;
      patch((rsvp) => {
        if (!captured) {
          confirmed = rsvp.response;
          captured = true;
        }
        return { ...rsvp, response: guess };
      });
    };

    const drain = async (first: Choice): Promise<string | null> => {
      let choice: Choice | null = first;
      let message: string | null = null;
      show(first);
      try {
        while (choice !== null) {
          const sent: Choice = choice;
          choice = null;
          try {
            const result = await putMyScheduleAttendance(teamId, scheduleId, { status: sent, expectedVersion: run.version });
            run.version = result.version;
            confirmed = { status: result.status, version: result.version, waitlistPosition: result.waitlistPosition };
            invalidateScheduleAttendanceQueries(queryClient, teamId, scheduleId);
            message = null;
            const next = run.queued;
            run.queued = null;
            if (next !== null && next !== choiceOf(confirmed)) {
              choice = next;
              show(next);
            } else {
              patch((rsvp) => ({ ...rsvp, response: confirmed }));
            }
          } catch (err) {
            message = mapScheduleErrorMessageUnlessGated(err, '응답을 보내지 못했어요. 다시 시도해 주세요.');
            if (viewerCannotAnswer(err)) {
              patch(() => null);
              continue;
            }
            // A gate dialog explains itself; sending the next tap into it again would only open it twice.
            if (isGloballyHandledError(err)) run.queued = null;
            let stillOpen = true;
            if (cardWasStale(err)) {
              const [schedule] = await Promise.allSettled([fetchTeamScheduleDetail(queryClient, teamId, scheduleId)]);
              // A rejected read leaves the card as it is; the room refetch at the end is the fallback.
              if (schedule.status === 'fulfilled') {
                stillOpen = acceptsAnswers(schedule.value);
                run.version = schedule.value.myAttendance?.version ?? 0;
                confirmed = schedule.value.myAttendance;
                patch((rsvp) => ({ ...rsvp, open: stillOpen, response: confirmed }));
              }
            }
            const next = stillOpen ? run.queued : null;
            run.queued = null;
            if (next !== null) {
              choice = next;
              show(next);
            } else if (stillOpen) {
              // Only a card still showing the last guess goes back: a refetch that landed meanwhile holds newer truth.
              const lastShown = run.shown;
              patch((rsvp) => (sameResponse(rsvp.response, lastShown) ? { ...rsvp, response: confirmed } : rsvp));
            }
          }
        }
        return message;
      } finally {
        runs.current.delete(scheduleId);
        void queryClient.invalidateQueries({ queryKey: v1Keys.chatMessages(roomId) });
      }
    };

    run.done = drain(status);
    return run.done;
  }, [queryClient, roomId]);
}
