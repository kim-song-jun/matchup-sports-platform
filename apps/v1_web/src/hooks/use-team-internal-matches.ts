'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { V1ApiError, v1Delete, v1Get, v1Patch, v1Post, v1Put } from '@/lib/api-client';
import { isGloballyHandledError } from '@/lib/error-message';
import type { V1PlaceView, V1SchedulePlacePayload } from '@/types/api';
import { invalidateScheduleAttendanceQueries, putMyScheduleAttendance } from '@/hooks/use-v1-api';

/**
 * 화면 안 오류 자리에 쓸 문장. 서버가 사람에게 보여 줄 문장을 준 경우에만 그대로 쓰고, 아니면 fallback.
 * 휴대폰 인증·활동 정보 게이트는 전역 안내 창이 따로 뜨므로 null — 같은 뜻을 배너로 한 번 더 그리지 않는다.
 */
export function internalMatchErrorMessageUnlessGated(err: unknown, fallback: string): string | null {
  if (isGloballyHandledError(err)) return null;
  return err instanceof V1ApiError && err.displayableMessage ? err.message : fallback;
}

/* 팀 내 경기(자체전) — 팀원끼리 N팀으로 나눠 뛴 경기와 기록. 서버가 팀원만 읽고 팀장·매니저만 쓰게 막는다.
 * docs/api/domains/team-internal-matches.md */

export type InternalMatchSideSummary = { sideNumber: number; name: string; score: number | null; playerCount: number };
/** voting = 참석 투표 중(편성 없음), formed = 팀 편성 확정. */
export type InternalMatchStatus = 'voting' | 'formed';
export type InternalMatchVoteAnswer = 'GOING' | 'NOT_GOING' | 'NO_RESPONSE';
export type InternalMatchVote = {
  scheduleId: string;
  rsvpDeadlineAt: string | null;
  /** 마감이 지났거나 팀을 짜서 닫혔다 — 더 응답받지 않는다. */
  closed: boolean;
  counts: { going: number; notGoing: number; noResponse: number };
  myStatus: InternalMatchVoteAnswer | null;
  /** 내 응답을 바꿀 때 보내는 expectedVersion. */
  myVersion: number;
  /** 팀장·매니저에게만 온다(응답 시각은 없다). */
  attendees: Array<{ userId: string; name: string; status: InternalMatchVoteAnswer }> | null;
};
export type InternalMatchListItem = {
  id: string;
  playedAt: string;
  status: InternalMatchStatus;
  scheduleId: string | null;
  resultRecorded: boolean;
  place?: V1PlaceView | null;
  sides: InternalMatchSideSummary[];
  /** 내가 뛴 팀 번호. 안 뛰었으면 null. */
  viewerSideNumber: number | null;
  /** 참석 투표 중인 경기만 — 숫자와 내 응답(명단 attendees 는 상세에서 팀장·매니저에게만 온다). */
  vote: InternalMatchVote | null;
};
export type InternalMatchPlayer = { userId: string; name: string; isMe?: boolean };
export type InternalMatchDetail = {
  id: string;
  teamId: string;
  playedAt: string;
  status: InternalMatchStatus;
  scheduleId: string | null;
  /** 참석 투표로 연 경기만. 투표 없이 바로 짠 경기는 null. */
  vote: InternalMatchVote | null;
  place?: V1PlaceView | null;
  resultRecorded: boolean;
  canManage: boolean;
  sides: Array<{ sideNumber: number; name: string; score: number | null; players: InternalMatchPlayer[] }>;
  goals: Array<{ sideNumber: number; scorer: InternalMatchPlayer; assist: InternalMatchPlayer | null }>;
};
export type InternalMatchPreview = {
  seed: number;
  sides: Array<{ sideNumber: number; name: string; players: InternalMatchPlayer[] }>;
};
export type InternalMatchGoalInput = { sideNumber: number; scorerUserId: string; assistUserId?: string };

const keys = {
  all: (teamId: string) => ['v1', 'team', teamId, 'internal-matches'] as const,
  list: (teamId: string, limit: number) => [...keys.all(teamId), 'list', limit] as const,
  detail: (teamId: string, matchId: string) => [...keys.all(teamId), 'detail', matchId] as const,
};

export function useTeamInternalMatches(teamId: string, limit: number, enabled = true) {
  return useQuery({
    queryKey: keys.list(teamId, limit),
    queryFn: () => v1Get<{ items: InternalMatchListItem[]; hasMore: boolean }>(`/teams/${teamId}/internal-matches`, { limit }),
    enabled: enabled && Boolean(teamId),
    retry: false,
  });
}

export function useTeamInternalMatch(teamId: string, matchId: string) {
  return useQuery({
    queryKey: keys.detail(teamId, matchId),
    queryFn: () => v1Get<InternalMatchDetail>(`/teams/${teamId}/internal-matches/${matchId}`),
    enabled: Boolean(teamId && matchId),
    retry: false,
  });
}

export function usePreviewInternalMatch(teamId: string) {
  return useMutation({
    mutationFn: (body: { userIds: string[]; teamCount: number; seed: number }) =>
      v1Post<InternalMatchPreview>(`/teams/${teamId}/internal-matches/preview`, body),
  });
}

export function useCreateInternalMatch(teamId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1SchedulePlacePayload & { playedAt: string; sides: Array<{ userIds: string[] }> }) =>
      v1Post<InternalMatchDetail>(`/teams/${teamId}/internal-matches`, body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.all(teamId) }),
  });
}

/** 참석 투표 열기 — 팀 일정이 함께 만들어지고 팀원에게 알림이 간다. */
export function useOpenInternalMatchVote(teamId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1SchedulePlacePayload & { playedAt: string; rsvpDeadlineAt: string }) =>
      v1Post<InternalMatchDetail>(`/teams/${teamId}/internal-matches/votes`, body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.all(teamId) }),
  });
}

/** 투표 중인 경기의 시작 시각·응답 마감 고치기 — 낸 응답은 남고, 바뀐 내용이 팀원에게 알림으로 간다. */
export function useUpdateInternalMatchVote(teamId: string, matchId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1SchedulePlacePayload & { playedAt?: string; rsvpDeadlineAt?: string }) =>
      v1Patch<InternalMatchDetail>(`/teams/${teamId}/internal-matches/${matchId}/vote`, body),
    onSuccess: (detail) => {
      queryClient.setQueryData(keys.detail(teamId, matchId), detail);
      void queryClient.invalidateQueries({ queryKey: [...keys.all(teamId), 'list'] });
      if (detail.scheduleId) invalidateScheduleAttendanceQueries(queryClient, teamId, detail.scheduleId);
    },
  });
}

/** 팀 편성이 끝난 경기의 장소 고치기. */
export function useUpdateInternalMatchPlace(teamId: string, matchId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1SchedulePlacePayload) => v1Patch<InternalMatchDetail>(`/teams/${teamId}/internal-matches/${matchId}/place`, body),
    onSuccess: (detail) => {
      queryClient.setQueryData(keys.detail(teamId, matchId), detail);
      void queryClient.invalidateQueries({ queryKey: [...keys.all(teamId), 'list'] });
      if (detail.scheduleId) invalidateScheduleAttendanceQueries(queryClient, teamId, detail.scheduleId);
    },
  });
}

/** 마감하고 팀 짜기 — 편성을 확정하고 투표를 닫는다. */
export function useFormInternalMatch(teamId: string, matchId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { sides: Array<{ userIds: string[] }> }) =>
      v1Post<InternalMatchDetail>(`/teams/${teamId}/internal-matches/${matchId}/formation`, body),
    onSuccess: (detail) => {
      queryClient.setQueryData(keys.detail(teamId, matchId), detail);
      void queryClient.invalidateQueries({ queryKey: [...keys.all(teamId), 'list'] });
      if (detail.scheduleId) invalidateScheduleAttendanceQueries(queryClient, teamId, detail.scheduleId);
    },
  });
}

/** 투표 중인 경기에 내 참석·불참을 답한다(일정의 참석 응답과 같은 API). */
export function useAnswerInternalMatchVote(teamId: string, matchId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ scheduleId, status, expectedVersion }: { scheduleId: string; status: 'GOING' | 'NOT_GOING'; expectedVersion: number }) =>
      putMyScheduleAttendance(teamId, scheduleId, { status, expectedVersion }),
    onSuccess: (_result, { scheduleId }) => {
      void queryClient.invalidateQueries({ queryKey: keys.detail(teamId, matchId) });
      void queryClient.invalidateQueries({ queryKey: [...keys.all(teamId), 'list'] });
      invalidateScheduleAttendanceQueries(queryClient, teamId, scheduleId);
    },
  });
}

export function useRecordInternalMatchResult(teamId: string, matchId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { scores: number[]; goals: InternalMatchGoalInput[] }) =>
      v1Put<InternalMatchDetail>(`/teams/${teamId}/internal-matches/${matchId}/result`, body),
    onSuccess: (detail) => {
      queryClient.setQueryData(keys.detail(teamId, matchId), detail);
      void queryClient.invalidateQueries({ queryKey: [...keys.all(teamId), 'list'] });
    },
  });
}

export function useDeleteInternalMatch(teamId: string, matchId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => v1Delete<{ id: string; deleted: true }>(`/teams/${teamId}/internal-matches/${matchId}`),
    onSuccess: () => {
      queryClient.removeQueries({ queryKey: keys.detail(teamId, matchId) });
      void queryClient.invalidateQueries({ queryKey: [...keys.all(teamId), 'list'] });
    },
  });
}
