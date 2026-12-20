'use client';

import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { v1Delete, v1Get, v1Patch, v1Post } from '@/lib/api-client';
import { v1Keys } from '@/lib/query-keys';
import type {
  V1AddLeagueTeamPayload,
  V1AddLeagueTeamResult,
  V1AdminLeagueDetail,
  V1AdminLeagueListResponse,
  V1AdminLeagueStatusFilter,
  V1UpdateLeagueVisibilityResult,
  V1ChangeLeagueStatePayload,
  V1ChangeLeagueStateResult,
  V1AdminLeagueTeamsResponse,
  V1CancelLeagueFixturePayload,
  V1CancelLeagueFixtureResult,
  V1DeleteLeagueFixturePayload,
  V1DeleteLeagueFixtureResult,
  V1CreateLeaguePayload,
  V1CreateLeagueResult,
  V1GenerateLeagueFixturesPayload,
  V1GenerateLeagueFixturesResult,
  V1PreviewLeagueFixturesResult,
  V1RecordLeagueForfeitPayload,
  V1RecordLeagueForfeitResult,
  V1RegenerateLeagueFixturesPayload,
  V1RegenerateLeagueFixturesResult,
  V1RemoveLeagueTeamResult,
  V1UpdateLeagueFixturePayload,
  V1UpdateLeagueFixtureResult,
  V1OpenLeagueRegistrationPayload,
  V1OpenLeagueRegistrationResult,
  V1CloseLeagueRegistrationPayload,
  V1CloseLeagueRegistrationResult,
  V1UpdateLeagueEntryFeePayload,
  V1UpdateLeagueEntryFeeResult,
  V1UpdateLeagueCoverImagePayload,
  V1UpdateLeagueCoverImageResult,
  V1UpdateLeagueVenuePayload,
  V1UpdateLeagueVenueResult,
  V1CreateManualLeagueFixturePayload,
  V1CreateManualLeagueFixturesResult,
  V1AddPreviousSeasonTeamsResult,
  V1LinkNextSeasonResult,
  V1NextSeasonCandidates,
  V1UnlinkNextSeasonResult,
} from '@/types/league-match';
import type {
  V1CommitPromotionsPayload,
  V1CommitPromotionsResult,
  V1CreateLeagueSeriesPayload,
  V1LeagueSeries,
  V1LeagueSeriesDetail,
  V1LeagueSeriesListItem,
  V1PromotionPreviewResponse,
  V1SeedSeasonPayload,
  V1SeedSeasonResult,
  V1UpdateLeagueSeriesPayload,
} from '@/types/league-series';
import { invalidateCompetitionFieldViews } from '../use-v1-api';

/**
 * 어드민 리그 목록. q: 리그·체계 이름 부분 일치, status: 상태 칩, visibility: 공개 여부.
 * seriesId(체계 id 또는 'independent')는 API 가 계속 받지만 리그 허브 화면은 쓰지 않는다.
 */
export function useV1AdminLeagueMatchList(filters: {
  seriesId?: string;
  visibility?: 'public' | 'hidden';
  q?: string;
  status?: V1AdminLeagueStatusFilter;
  limit?: number;
} = {}) {
  const { seriesId, visibility, q, status, limit } = filters;
  return useQuery({
    queryKey: v1Keys.adminLeagueMatchList({ seriesId, visibility, q, status, limit }),
    queryFn: () =>
      v1Get<V1AdminLeagueListResponse>('/admin/league-matches', {
        ...(seriesId ? { seriesId } : {}),
        ...(visibility ? { visibility } : {}),
        ...(q ? { q } : {}),
        ...(status ? { status } : {}),
        ...(limit !== undefined ? { limit } : {}),
      }),
  });
}

export function useV1UpdateLeagueDiscipline(leagueId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    // 보낸 키만 바뀐다(생략 = 유지). 출전정지 규정 두 칸은 경기가 시작되면 서버가 잠그지만 `teamFoulThreshold` 는
    // 잠기지 않는다 — 그래서 한 요청에 섞어 보내지 않고 각 카드가 자기 칸만 보낸다.
    mutationFn: (payload: { yellowAccumulationLimit?: number | null; redCardSuspensionMatches?: number | null; teamFoulThreshold?: number | null; showTeamFouls?: boolean }) =>
      v1Patch<{ leagueId: string; yellowAccumulationLimit: number | null; redCardSuspensionMatches: number | null; teamFoulThreshold: number | null; showTeamFouls: boolean }>(`/admin/league-matches/${leagueId}`, payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatch(leagueId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.tournament(leagueId) });
    },
  });
}

export function useV1AdminLeagueMatch(leagueId: string) {
  return useQuery({
    queryKey: v1Keys.adminLeagueMatch(leagueId),
    queryFn: () => v1Get<V1AdminLeagueDetail>(`/admin/league-matches/${leagueId}`),
    enabled: Boolean(leagueId),
  });
}

/** 공개 여부 변경은 관리자 운영 데이터를 보존하고 공개 읽기 캐시만 다시 확인한다. */
export function useV1UpdateLeagueVisibility(leagueId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { isPublic: boolean }) =>
      v1Patch<V1UpdateLeagueVisibilityResult>(
        `/admin/league-matches/${encodeURIComponent(leagueId)}/visibility`,
        body,
      ),
    onSuccess: (result) => {
      const fixtureIds = queryClient
        .getQueryData<V1AdminLeagueDetail>(v1Keys.adminLeagueMatch(leagueId))
        ?.fixtures.map((fixture) => fixture.teamMatchId) ?? [];
      queryClient.setQueryData<V1AdminLeagueDetail>(v1Keys.adminLeagueMatch(leagueId), (current) =>
        current ? { ...current, isPublic: result.isPublic } : current,
      );
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatch(leagueId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatchList() });
      queryClient.invalidateQueries({ queryKey: v1Keys.leagueMatches() });
      queryClient.invalidateQueries({ queryKey: v1Keys.leagueMatch(leagueId) });
      for (const fixtureId of fixtureIds) {
        queryClient.invalidateQueries({ queryKey: v1Keys.teamMatch(fixtureId) });
      }
      queryClient.invalidateQueries({ queryKey: v1Keys.tournament(leagueId) });
      queryClient.invalidateQueries({ queryKey: ['tournament-reviews', leagueId] });
      queryClient.invalidateQueries({ queryKey: ['tournament-reviews-me', leagueId] });
      queryClient.invalidateQueries({ queryKey: v1Keys.myTournamentFixtures(leagueId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.home() });
      queryClient.invalidateQueries({ queryKey: v1Keys.tournaments() });
    },
  });
}

export function useV1CreateLeagueMatch() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1CreateLeaguePayload) => v1Post<V1CreateLeagueResult>('/admin/league-matches', body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatchList() });
    },
  });
}

export function useV1GenerateLeagueFixtures(leagueId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1GenerateLeagueFixturesPayload) =>
      v1Post<V1GenerateLeagueFixturesResult>(`/admin/league-matches/${leagueId}/fixtures`, body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatch(leagueId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatchList() });
    },
  });
}

/**
 * 리그 참가 신청을 연다 — 거울에 `status='open'` + 마감을 놓는다.
 *
 * BE 는 진작에 있었는데 **이 훅이 없어 부르는 화면이 하나도 없었다**(2026-09-04 실측:
 * `open-registration` FE 호출 0건). 그래서 리그는 신청을 열 방법이 API 직접 호출뿐이었다.
 */
export function useV1OpenLeagueRegistration(leagueId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1OpenLeagueRegistrationPayload) =>
      v1Post<V1OpenLeagueRegistrationResult>(`/admin/league-matches/${leagueId}/open-registration`, body),
    onSuccess: () => invalidateLeagueSurfaces(queryClient, leagueId),
  });
}

/**
 * 리그 설정(신청 마감·참가비·대표 이미지) 변경이 비추는 화면 전부 — 어드민 상세·목록, 공개 상세(문자열 id 키는
 * `leagueMatches()` 의 빈 객체 부분일치에 안 잡혀 따로 필요), `/tournaments/:id`, 통합 목록 카드.
 */
function invalidateLeagueSurfaces(queryClient: QueryClient, leagueId: string) {
  queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatch(leagueId) });
  queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatchList() });
  queryClient.invalidateQueries({ queryKey: v1Keys.leagueMatches() });
  queryClient.invalidateQueries({ queryKey: v1Keys.leagueMatch(leagueId) });
  queryClient.invalidateQueries({ queryKey: v1Keys.tournament(leagueId) });
  queryClient.invalidateQueries({ queryKey: v1Keys.tournaments() });
}

/** 리그 신청을 지금 마감한다(마감 시각을 지금으로). 다시 열기는 `useV1OpenLeagueRegistration`. */
export function useV1CloseLeagueRegistration(leagueId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1CloseLeagueRegistrationPayload) =>
      v1Post<V1CloseLeagueRegistrationResult>(
        `/admin/league-matches/${encodeURIComponent(leagueId)}/close-registration`,
        body,
      ),
    onSuccess: () => invalidateLeagueSurfaces(queryClient, leagueId),
  });
}

export function useV1UpdateLeagueEntryFee(leagueId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1UpdateLeagueEntryFeePayload) =>
      v1Patch<V1UpdateLeagueEntryFeeResult>(`/admin/league-matches/${encodeURIComponent(leagueId)}/entry-fee`, body),
    onSuccess: () => invalidateLeagueSurfaces(queryClient, leagueId),
  });
}

export function useV1UpdateLeagueCoverImage(leagueId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1UpdateLeagueCoverImagePayload) =>
      v1Patch<V1UpdateLeagueCoverImageResult>(`/admin/league-matches/${encodeURIComponent(leagueId)}/cover-image`, body),
    onSuccess: () => invalidateLeagueSurfaces(queryClient, leagueId),
  });
}

export function useV1UpdateLeagueVenue(leagueId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1UpdateLeagueVenuePayload) =>
      v1Patch<V1UpdateLeagueVenueResult>(`/admin/league-matches/${encodeURIComponent(leagueId)}/venue`, body),
    onSuccess: () => invalidateLeagueSurfaces(queryClient, leagueId),
  });
}

/**
 * 리그에 **한 경기만** 만든다(수동 대진).
 *
 * BE 는 `POST /admin/league-matches/:leagueId/fixtures/manual` 로 진작에 있었는데 **부르는
 * 화면이 없었다**(2026-09-04 실측: FE 호출 0건). 그래서 라운드로빈 일괄 생성 말고는 경기를
 * 추가할 방법이 없었다 — 우천 순연 재편성이나 대체 경기가 그래서 불가능했다.
 */
/** 경기 추가(주차 단위) — 여러 경기를 한 트랜잭션으로 만든다. 한 경기만 보내도 같은 경로다. */
export function useV1CreateManualLeagueFixtures(leagueId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: V1CreateManualLeagueFixturePayload[] | { fixtures: V1CreateManualLeagueFixturePayload[]; expectedFixtureCount: number }) =>
      v1Post<V1CreateManualLeagueFixturesResult>(`/admin/league-matches/${leagueId}/fixtures/manual/batch`, Array.isArray(input) ? { fixtures: input } : input),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatch(leagueId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatchList() });
    },
  });
}

export function useV1UpdateLeagueFixture(leagueId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ teamMatchId, body }: { teamMatchId: string; body: V1UpdateLeagueFixturePayload }) =>
      v1Patch<V1UpdateLeagueFixtureResult>(`/admin/league-matches/${leagueId}/fixtures/${teamMatchId}`, body),
    onSuccess: (_result, variables) => {
      invalidateCompetitionFieldViews(queryClient, leagueId);
      queryClient.invalidateQueries({ queryKey: v1Keys.teamMatch(variables.teamMatchId) });
    },
  });
}

// 경기 삭제 — 취소와 같은 후처리(리그 자동 종료 가능)라 목록 캐시까지 무효화한다.
export function useV1DeleteLeagueFixture(leagueId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ teamMatchId, body }: { teamMatchId: string; body: V1DeleteLeagueFixturePayload }) =>
      v1Post<V1DeleteLeagueFixtureResult>(
        `/admin/league-matches/${encodeURIComponent(leagueId)}/fixtures/${encodeURIComponent(teamMatchId)}/delete`,
        body,
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatch(leagueId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatchList() });
    },
  });
}

// R11(C-6): 몰수패·부전승 결과 입력 — league-match-forfeit.controller.ts(레인 G 신규 파일).
export function useV1RecordLeagueForfeit(leagueId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ teamMatchId, body }: { teamMatchId: string; body: V1RecordLeagueForfeitPayload }) =>
      v1Post<V1RecordLeagueForfeitResult>(`/admin/league-matches/${leagueId}/fixtures/${teamMatchId}/forfeit`, body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatch(leagueId) });
    },
  });
}

// R13: 참가팀 조회 — 재생성 확인 모달에서 "지금 이 팀들로 다시 만든다"를 보여주는 용도.
export function useV1AdminLeagueTeams(leagueId: string) {
  return useQuery({
    queryKey: v1Keys.adminLeagueTeams(leagueId),
    queryFn: () => v1Get<V1AdminLeagueTeamsResponse>(`/admin/league-matches/${leagueId}/teams`),
    enabled: Boolean(leagueId),
  });
}

// 그룹 B 감사 결함 1: 개설 후 참가팀 추가 — POST /admin/league-matches/:leagueId/teams.
// 로스터 화면(adminLeagueTeams)과 상세(팀 수 표시)를 함께 갱신한다.
export function useV1AddLeagueTeam(leagueId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1AddLeagueTeamPayload) =>
      v1Post<V1AddLeagueTeamResult>(`/admin/league-matches/${leagueId}/teams`, body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueTeams(leagueId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatch(leagueId) });
      // 목록 화면이 "참가 팀" 수를 보여주므로 팀을 더한 뒤에도 목록을 무효화한다 —
      // 제거(useV1RemoveLeagueTeam)만 무효화하고 추가는 빼면 두 조작의 결과가 달라 보인다.
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatchList() });
    },
  });
}

/** 지난 시즌 팀 한 번에 넣기(독립 리그의 다음 시즌, 2026-11-03) — 팀 추가와 같은 화면들을 무효화한다. */
export function useV1AddPreviousSeasonTeams(leagueId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (teamIds: string[]) =>
      v1Post<V1AddPreviousSeasonTeamsResult>(`/admin/league-matches/${leagueId}/previous-season-teams`, { teamIds }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueTeams(leagueId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatch(leagueId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatchList() });
    },
  });
}

/**
 * 이 리그(지난 리그)의 다음 시즌으로 이을 수 있는 리그 후보 — 같은 종목의 독립 리그 중 지난 시즌이 아직 없는 것(2026-11-19).
 * `enabled` 로 '기존 리그 잇기'를 열었을 때만 부른다.
 */
export function useV1NextSeasonCandidates(leagueId: string, enabled = true) {
  return useQuery({
    queryKey: v1Keys.adminLeagueNextSeasonCandidates(leagueId),
    queryFn: () => v1Get<V1NextSeasonCandidates>(`/admin/league-matches/${encodeURIComponent(leagueId)}/next-season/candidates`),
    enabled: Boolean(leagueId) && enabled,
  });
}

/** 이미 만든 리그를 이 리그의 다음 시즌으로 잇는다. 양쪽 리그의 상세·목록과 공개 안내를 다시 읽는다. */
export function useV1LinkNextSeason(leagueId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (nextLeagueId: string) =>
      v1Post<V1LinkNextSeasonResult>(`/admin/league-matches/${encodeURIComponent(leagueId)}/next-season/link`, { nextLeagueId }),
    onSuccess: (result) => {
      invalidateLeagueEverywhere(queryClient, leagueId);
      invalidateLeagueEverywhere(queryClient, result.nextSeason.leagueId);
    },
  });
}

/** 이어진 다음 시즌 연결을 푼다. 이미 옮겨 온 명단은 그대로 남는다. */
export function useV1UnlinkNextSeason(leagueId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => v1Delete<V1UnlinkNextSeasonResult>(`/admin/league-matches/${encodeURIComponent(leagueId)}/next-season/link`),
    onSuccess: (result) => {
      invalidateLeagueEverywhere(queryClient, leagueId);
      invalidateLeagueEverywhere(queryClient, result.unlinkedLeagueId);
    },
  });
}

// 그룹 B 감사 결함 1: 개설 후 참가팀 제거 — DELETE /admin/league-matches/:leagueId/teams/:teamId.
// 이 팀이 낀 미확정 대진을 함께 취소하므로 대진 목록(adminLeagueMatch)도 무효화한다.
export function useV1RemoveLeagueTeam(leagueId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (teamId: string) =>
      v1Delete<V1RemoveLeagueTeamResult>(`/admin/league-matches/${leagueId}/teams/${teamId}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueTeams(leagueId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatch(leagueId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatchList() });
    },
  });
}

// 그룹 B 감사 결함 3: 최초 대진 생성 미리보기 — POST /admin/league-matches/:leagueId/fixtures/preview.
// DB를 바꾸지 않으므로 캐시 무효화가 필요 없다(팀 자동구성 previewTeams와 동일 관례).
export function useV1PreviewLeagueFixtures(leagueId: string) {
  return useMutation({
    mutationFn: (body: V1GenerateLeagueFixturesPayload) =>
      v1Post<V1PreviewLeagueFixturesResult>(`/admin/league-matches/${leagueId}/fixtures/preview`, body),
  });
}

// R12: 리그 대진 취소 — POST /admin/league-matches/:leagueId/fixtures/:teamMatchId/cancel.
export function useV1CancelLeagueFixture(leagueId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ teamMatchId, body }: { teamMatchId: string; body: V1CancelLeagueFixturePayload }) =>
      v1Post<V1CancelLeagueFixtureResult>(`/admin/league-matches/${leagueId}/fixtures/${teamMatchId}/cancel`, body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatch(leagueId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatchList() });
    },
  });
}

/**
 * 리그 상태 변경(준비 중·진행 중·보류·종료) — 상태 변경 버튼 하나가 쓴다. 보류는 리그와 경기를 공개 화면에서 숨기고
 * 종료는 공개 상세·목록·홈의 상태 표시를 바꾸므로 공개 읽기 캐시까지 다시 확인한다.
 */
function invalidateLeagueEverywhere(queryClient: ReturnType<typeof useQueryClient>, leagueId: string) {
  queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatch(leagueId) });
  queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatchList() });
  queryClient.invalidateQueries({ queryKey: v1Keys.leagueMatches() });
  queryClient.invalidateQueries({ queryKey: v1Keys.leagueMatch(leagueId) });
  queryClient.invalidateQueries({ queryKey: v1Keys.tournament(leagueId) });
  queryClient.invalidateQueries({ queryKey: v1Keys.home() });
  queryClient.invalidateQueries({ queryKey: v1Keys.tournaments() });
}

export function useV1ChangeLeagueState(leagueId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1ChangeLeagueStatePayload) =>
      v1Post<V1ChangeLeagueStateResult>(`/admin/league-matches/${encodeURIComponent(leagueId)}/state`, body),
    onSuccess: () => invalidateLeagueEverywhere(queryClient, leagueId),
  });
}

// R13: 대진 재생성 — POST /admin/league-matches/:leagueId/fixtures/regenerate. 기존 대진 전부를
// 취소하고 새로 만들므로 fixtures 목록 캐시를 통째로 무효화한다(update-fixture와 동일하게).
export function useV1RegenerateLeagueFixtures(leagueId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1RegenerateLeagueFixturesPayload) =>
      v1Post<V1RegenerateLeagueFixturesResult>(`/admin/league-matches/${leagueId}/fixtures/regenerate`, body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatch(leagueId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatchList() });
    },
  });
}

// ── 리그 체계(시리즈) — 티어 + 시즌 + 승강 (Task 153) ────────────────────────

export function useV1AdminLeagueSeriesList() {
  return useQuery({
    queryKey: v1Keys.adminLeagueSeriesList(),
    queryFn: () => v1Get<{ items: V1LeagueSeriesListItem[] }>('/admin/league-series'),
  });
}

export function useV1AdminLeagueSeries(seriesId: string) {
  return useQuery({
    queryKey: v1Keys.adminLeagueSeries(seriesId),
    queryFn: () => v1Get<V1LeagueSeriesDetail>(`/admin/league-series/${seriesId}`),
    enabled: Boolean(seriesId),
  });
}

export function useV1CreateLeagueSeries() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1CreateLeagueSeriesPayload) => v1Post<V1LeagueSeries>('/admin/league-series', body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueSeriesList() });
    },
  });
}

export function useV1UpdateLeagueSeries(seriesId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1UpdateLeagueSeriesPayload) =>
      v1Patch<V1LeagueSeries>(`/admin/league-series/${seriesId}`, body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueSeries(seriesId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueSeriesList() });
    },
  });
}

/** 시즌 1 시딩 — 티어별 팀 배정은 어드민 수동이다. */
export function useV1SeedLeagueSeason(seriesId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1SeedSeasonPayload) =>
      v1Post<V1SeedSeasonResult>(`/admin/league-series/${seriesId}/seasons/seed`, body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueSeries(seriesId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatchList() });
    },
  });
}

/**
 * 승강 후보 계산 (dry-run). mutation 으로 두는 이유 — 어드민이 "계산하기"를 눌렀을 때만
 * 돌아야 하고, 화면을 열 때 자동으로 계산되면 안 된다(미확정 경기가 남아 있으면 409).
 */
export function useV1PreviewLeaguePromotions(seriesId: string) {
  return useMutation({
    mutationFn: (seasonNo: number) =>
      v1Post<V1PromotionPreviewResponse>(
        `/admin/league-series/${seriesId}/seasons/${seasonNo}/promotions/preview`,
        {},
      ),
  });
}

/** 최종 승인 — 이때 비로소 다음 시즌 리그와 참가 팀이 생긴다. */
export function useV1CommitLeaguePromotions(seriesId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ seasonNo, body }: { seasonNo: number; body: V1CommitPromotionsPayload }) =>
      v1Post<V1CommitPromotionsResult>(
        `/admin/league-series/${seriesId}/seasons/${seasonNo}/promotions/commit`,
        body,
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueSeries(seriesId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatchList() });
    },
  });
}
