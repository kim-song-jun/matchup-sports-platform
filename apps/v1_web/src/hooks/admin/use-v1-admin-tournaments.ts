'use client';

import { useV1DataSource } from '@/components/providers/v1-data-source';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { v1Get, v1Post } from '@/lib/api-client';
import { v1Keys } from '@/lib/query-keys';
import type { TournamentSwitchMode } from '@/lib/tournament-format-labels';
import type {
  V1AdminTournamentPlayerRecordsResponse,
  V1AdminRosterEligibleMembersResponse,
  V1AdminTournamentReviewsPage,
  V1TournamentAward,
  V1AdminTournamentAwardSet,
  V1TournamentAwardSetInput,
  V1AdminTournamentRosterResponse,
  V1TournamentPlayer,
  V1AdminTournamentListPage,
  V1AdminRegistrationListPage,
  V1AdminAddTeamsResult,
  V1AdminTournamentRegistration,
  V1AdminTournamentRegistrationWithIdempotent,
  V1AdminTournamentBracket,
  V1AdminBracketGroup,
  V1AdminBracketGroupTeam,
  V1AdminTournamentAnnouncement,
  V1AdminTournamentAnnouncementWithIdempotent,
  V1AdminTournamentSponsor,
  V1AdminTournamentSponsorListResult,
  V1AdminTournamentStatusChangeResult,
  V1PublishBracketResult,
  V1UnpublishBracketResult,
  V1StandingsRecalculateResult,
  V1ExportRosterCsvResult,
  V1Tournament,
  V1StageTieBreakView,
  V1TournamentTieBreakOrder,
  V1CreateTournamentPayload,
  V1UpdateTournamentPayload,
  V1LineupSizeOptions,
  V1ChangeTournamentStatusPayload,
  V1UpdatePlayerEligibilityPayload,
  V1AdminConfirmPaymentPayload,
  V1AdminBulkConfirmPaymentResult,
  V1AdminConfirmRegistrationPayload,
  V1AdminGlobalRegistrationListResponse,
  V1AdminCancelRegistrationPayload,
  V1AdminRosterLockPayload,
  V1CreateGroupPayload,
  V1CreateGroupTeamPayload,
  V1CreateFixturePayload,
  V1CreateFixtureResponse,
  V1UpdateFixturePayload,
  V1UpdateFixtureResult,
  V1CreateAnnouncementPayload,
  V1CreateTournamentSponsorPayload,
  V1UpdateTournamentSponsorPayload,
  V1DeleteAnnouncementResult,
  V1AdminAnnouncementListResult,
  V1UpdateAnnouncementPayload,
} from '@/types/api';
import { invalidateCompetitionFieldViews, invalidateRosterViews } from '../use-v1-api';

/** 어드민: 어워드 조회 — 어드민 대회 상세 응답에는 awards가 포함되지 않아 별도 조회가 필요하다 */
export function useV1AdminTournamentAwards(tournamentId: string) {
  const { v1Get } = useV1DataSource();
  return useQuery({
    queryKey: ['admin-tournament-awards', tournamentId],
    queryFn: () => v1Get<V1TournamentAward[]>(`/admin/tournaments/${tournamentId}/awards`),
    enabled: !!tournamentId,
  });
}

/** 어드민: 어워드 설정 */
export function useV1SetTournamentAwards(tournamentId: string) {
  const { v1Put } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (awards: {
      awardType: string; awardLabel: string; recipientName: string; recipientUserId: string; bracketTrack?: string;
      iconKey?: string; teamName?: string; note?: string; sortOrder?: number;
    }[]) => v1Put<V1TournamentAward[]>(`/admin/tournaments/${tournamentId}/awards`, { awards }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: v1Keys.tournament(tournamentId) });
      void queryClient.invalidateQueries({ queryKey: ['admin-tournament-awards', tournamentId] });
    },
  });
}

/** 어드민: 상·하위 결선의 팀 시상 안내 조회 */
export function useV1AdminTournamentAwardSets(tournamentId: string, enabled = true) {
  const { v1Get } = useV1DataSource();
  return useQuery({
    queryKey: ['admin-tournament-award-sets', tournamentId],
    queryFn: () => v1Get<V1AdminTournamentAwardSet[]>(`/admin/tournaments/${tournamentId}/award-sets`),
    enabled: !!tournamentId && enabled,
  });
}

/** 어드민: 상·하위 결선 팀 시상 안내 저장 */
export function useV1SetTournamentAwardSets(tournamentId: string) {
  const { v1Put } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (awardSets: V1TournamentAwardSetInput[]) =>
      v1Put<V1AdminTournamentAwardSet[]>(`/admin/tournaments/${tournamentId}/award-sets`, { awardSets }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: v1Keys.tournament(tournamentId) });
      void queryClient.invalidateQueries({ queryKey: ['admin-tournament-award-sets', tournamentId] });
    },
  });
}

/** 어드민: 리뷰 모더레이션 목록 조회 */
export function useV1AdminTournamentReviews(
  tournamentId: string,
  params?: { page?: number; pageSize?: number; search?: string; visibility?: 'all' | 'visible' | 'hidden' },
) {
  const { v1Get } = useV1DataSource();
  return useQuery({
    queryKey: ['admin-tournament-reviews', tournamentId, params ?? {}],
    queryFn: () =>
      v1Get<V1AdminTournamentReviewsPage>(`/admin/tournaments/${tournamentId}/reviews`, params),
    enabled: !!tournamentId,
  });
}

/** 어드민: 리뷰 숨기기 */
export function useV1HideReview(tournamentId: string) {
  const { v1Patch } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ reviewId, reason }: { reviewId: string; reason?: string }) =>
      v1Patch<{ alreadyHidden: boolean }>(
        `/admin/tournaments/${tournamentId}/reviews/${reviewId}/hide`,
        { reason },
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['admin-tournament-reviews', tournamentId] });
    },
  });
}

/** 어드민: 리뷰 다시 공개하기 */
export function useV1UnhideReview(tournamentId: string) {
  const { v1Patch } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ reviewId }: { reviewId: string }) =>
      v1Patch<{ alreadyVisible: boolean }>(
        `/admin/tournaments/${tournamentId}/reviews/${reviewId}/unhide`,
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['admin-tournament-reviews', tournamentId] });
    },
  });
}

/**
 * 회고 STATS-3 — 수상 탭 추천 근거용 어드민 랭킹(비게이팅).
 * 공개 랭킹과 달리 동의 게이팅이 없어 진짜 순위를 보장한다.
 */
export function useV1AdminTournamentPlayerRecords(tournamentId: string, scope: { stageKey?: string; poolKey?: string } = {}) {
  const { v1Get } = useV1DataSource();
  return useQuery({
    queryKey: [...v1Keys.adminTournamentPlayerRecords(tournamentId), scope.stageKey ?? '', scope.poolKey ?? ''],
    queryFn: () =>
      v1Get<V1AdminTournamentPlayerRecordsResponse>(`/admin/tournaments/${tournamentId}/player-records${scope.stageKey || scope.poolKey ? `?${new URLSearchParams({ ...(scope.stageKey ? { stageKey: scope.stageKey } : {}), ...(scope.poolKey ? { poolKey: scope.poolKey } : {}) })}` : ''}`),
    enabled: !!tournamentId,
  });
}

/** 어드민 전용 로스터 조회 — 팀 비멤버 어드민도 403 없이 조회 가능 (Task 110) */
export function useV1AdminTournamentPlayers(registrationId: string) {
  const { v1Api } = useV1DataSource();
  return useQuery({
    queryKey: v1Keys.adminTournamentRoster(registrationId),
    // 부모 화면 오류로 모달이 제거돼도 이전 열림의 개인정보 응답을 새 열림에 재사용하지 않는다.
    queryFn: ({ signal }) =>
      v1Api<V1AdminTournamentRosterResponse>(`/admin/registrations/${registrationId}/players`, { method: 'GET', signal }),
    enabled: !!registrationId,
    retry: false,
  });
}

/**
 * 어드민이 팀 대신 명단에 선수를 추가·제거한다.
 *
 * 이 두 훅이 없던 동안 어드민 콘솔은 명단을 **볼 수만** 있었다. 팀장이 자리를 비웠거나
 * 마감이 지난 뒤 운영 조정이 필요해도 손댈 방법이 없었고, 화면에서 시도해도 서버로
 * 요청이 가지 않아 로그에 실패조차 남지 않았다(2026-08-03 실사고).
 */
/** 명단에 올릴 수 있는 팀원 목록. 어드민이 UUID 를 직접 입력하지 않아도 되게 한다. */
export function useV1AdminRosterEligibleMembers(registrationId: string, enabled: boolean) {
  const { v1Get } = useV1DataSource();
  return useQuery({
    queryKey: v1Keys.adminRosterEligibleMembers(registrationId),
    queryFn: () =>
      v1Get<V1AdminRosterEligibleMembersResponse>(
        `/admin/registrations/${registrationId}/eligible-players`,
      ),
    enabled: enabled && !!registrationId,
    retry: false,
  });
}

export function useV1AdminAddPlayer(registrationId: string) {
  const { v1Post } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { userId: string; realName: string }) =>
      v1Post(`/admin/registrations/${registrationId}/players`, body),
    // onSuccess 가 반환하는 프라미스는 React Query 가 내부에서 await 한다(mutation.ts
    // `await this.options.onSuccess?.(...)`) — 그래서 버튼이 "추가 중" 에서 풀리는 시점엔
    // 이미 아래 무효화가 끝나 있다. 안 그러면 버튼만 먼저 살아나 방금 넣은 선수를 한 번 더
    // 넣으려는 클릭이 가능하다.
    // 자격 판정(alreadyOnRoster/eligible)이 명단에서 파생되므로 선택 목록도 함께 턴다.
    // roster 키('…/players')는 eligible 키('…/eligible-players')의 접두사가 아니라서
    // 자동으로 딸려오지 않는다 — 빠뜨리면 방금 추가한 팀원이 계속 선택 가능해 보인다.
    onSuccess: () => invalidateRosterViews(queryClient, null, registrationId),
  });
}

export function useV1AdminRemovePlayer(registrationId: string) {
  const { v1Delete } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (playerId: string) => v1Delete(`/admin/players/${playerId}`),
    // 제외한 팀원은 다시 고를 수 있어야 한다 — 접두사가 달라 roster 무효화로는 안 따라온다.
    onSuccess: () => invalidateRosterViews(queryClient, null, registrationId),
  });
}

// ---------------------------------------------------------------------------
// Tournament — admin hooks
// ---------------------------------------------------------------------------

type AdminTournamentListFilters = {
  /** 서버 DTO가 검증한다 — useAdminListQuery.filters(string)를 그대로 받기 위한 완화 */
  status?: string;
  sportId?: string;
  /** 공개 여부 필터 — 서버 DTO 가 public|hidden 만 받는다 */
  visibility?: string;
  /** 제목 검색 (백엔드 title contains, insensitive — tournaments-admin.service.ts list) */
  q?: string;
  cursor?: string;
  /** 페이지 모드 — 보내면 응답 pageInfo에 total/totalPages가 채워진다(어드민 목록 표) */
  page?: number;
  limit?: number;
};

export function useV1AdminTournaments(params?: AdminTournamentListFilters, options?: { enabled?: boolean }) {
  const { v1Get } = useV1DataSource();
  return useQuery({
    queryKey: v1Keys.adminTournaments(params as Record<string, unknown>),
    queryFn: () => v1Get<V1AdminTournamentListPage>('/admin/tournaments', params),
    enabled: options?.enabled ?? true,
    // 페이지를 넘기는 동안 직전 페이지를 그대로 보여준다 — 표가 빈 화면으로 깜빡이면
    // 운영자가 위치를 잃는다. isFetching 이 하단 페이지 버튼의 잠금 상태를 담당한다.
    placeholderData: keepPreviousData,
  });
}

/**
 * 목업 대회 생성 — alpha 전용. 서버가 V1_ENABLE_MOCK_SEED 로 잠그고, 꺼져 있으면 이 조회가
 * enabled:false 를 돌려주므로 화면이 버튼째 숨긴다.
 */
export type MockSeedSport = 'futsal' | 'soccer';

export function useV1MockSeedAvailability(sport: MockSeedSport) {
  return useQuery({
    queryKey: ['admin-mock-seed-availability', sport],
    // 쓸 수 있는 팀 수가 곧 만들 수 있는 대회 규모의 상한이다. 눌러 보고 400 으로 알게 되면
    // 사용자가 조건을 스스로 좁힐 수 없어서, 화면이 미리 알 수 있게 함께 받아 온다.
    queryFn: () =>
      v1Get<{ enabled: boolean; usableTeamCount: number; maxTeamCount: number; minPlayersPerTeam: number; rankedLeagueUsableTeamCount?: number; rankedLeagueMaxTeamCount?: number }>(
        `/admin/mock-seed/availability?sport=${sport}`,
      ),
    // 종목을 바꾸는 동안 패널이 통째로 사라지지 않게 직전 값을 잠깐 보여준다.
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });
}

export type CreateMockTournamentInput = {
  sport?: MockSeedSport;
  lineupMaxPlayers?: number;
  format?: 'league' | 'knockout' | 'group_knockout' | 'league_knockouts' | 'ranked_leagues' | 'staged';
  teamCount?: number;
  status?: 'open' | 'in_progress' | 'completed';
  withResults?: boolean;
  reviewReady?: boolean;
  withLineups?: boolean;
  titleSuffix?: string;
};

export type CreateMockTournamentResult = {
  tournamentId: string;
  title: string;
  format: string;
  teamCount: number;
  fixtureCount: number;
  status: string;
  reviewReady: boolean;
  route: string;
  /** 백필이 만든 V1Game 수 — 0이면 운영 콘솔이 "경기 미생성"으로 뜬다. */
  gamesCreated: number;
  /** 제출 상태로 올린 라인업 수. withLineups 를 끄면 0. */
  lineupsSubmitted: number;
  /** 이 대회에 참가한 테스트 계정 — 어떤 계정으로 로그인해야 검증할 수 있는지 알려준다. */
  teams: Array<{
    teamId: string;
    teamName: string;
    accounts: Array<{ email: string; nickname: string; role: string }>;
  }>;
};

export function useV1CreateMockTournament() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateMockTournamentInput) =>
      v1Post<CreateMockTournamentResult>('/admin/mock-seed/tournaments', input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['admin-tournaments'] });
    },
  });
}

export function useV1AdminTournament(id: string) {
  const { v1Get } = useV1DataSource();
  return useQuery({
    queryKey: v1Keys.adminTournament(id),
    queryFn: () => v1Get<V1Tournament>(`/admin/tournaments/${id}`),
    enabled: !!id,
  });
}

/**
 * "출전 인원"(라인업 상한) 선택지 — 대회 생성/수정 화면이 선택된 sportId로 조회한다.
 * D-17과 같은 원칙(카탈로그 단일 출처는 서버): FUTSAL_FORMATIONS/축구 포메이션이 실제로
 * 지원하는 인원수는 서버(competition-config.presets.ts)만 알고 있으므로 프론트는 절대
 * 후보 목록을 하드코딩하지 않는다.
 */
export function useV1LineupSizeOptions(sportId: string | null) {
  const { v1Get } = useV1DataSource();
  return useQuery({
    queryKey: v1Keys.adminLineupSizeOptions(sportId ?? ''),
    queryFn: () => v1Get<V1LineupSizeOptions>('/admin/competition-configs/lineup-size-options', { sportId }),
    enabled: !!sportId,
  });
}

export function useV1CreateTournament() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1CreateTournamentPayload) =>
      v1Post<V1Tournament>('/admin/tournaments', body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournaments() });
    },
  });
}

export function useV1UpdateTournament(id: string) {
  const { v1Patch } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1UpdateTournamentPayload) =>
      v1Patch<V1Tournament>(`/admin/tournaments/${id}`, body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournament(id) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournaments() });
      queryClient.invalidateQueries({ queryKey: v1Keys.tournament(id) });
    },
  });
}

export function useSwitchV1AdminTournamentFormat(id: string) {
  const { v1Post } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { mode: TournamentSwitchMode; teamCount?: number; clearExistingBracket?: boolean }) =>
      v1Post<V1Tournament>(`/admin/tournaments/${encodeURIComponent(id)}/format-switch`, body),
    onSuccess: (updated) => {
      queryClient.setQueryData<V1Tournament>(v1Keys.adminTournament(id), updated);
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournament(id) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournaments() });
      queryClient.invalidateQueries({ queryKey: v1Keys.tournament(id) });
      queryClient.invalidateQueries({ queryKey: ['stages', id] });
      queryClient.invalidateQueries({ predicate: (q) => q.queryKey.some((part) => part === id) });
    },
  });
}

/** 단계 하나의 동점 순서를 저장한다. order=null 은 대회 설정 따름. expectedRevision 은 단계 구성의 stagePlanRevision 이다. */
export function useV1SetStageTieBreakOrder(tournamentId: string) {
  const { v1Put } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { stageKey: string; expectedRevision: number; order: V1TournamentTieBreakOrder | null }) =>
      v1Put<{ revision: number; stageTieBreak: V1StageTieBreakView }>(
        `/admin/tournaments/${encodeURIComponent(tournamentId)}/stages/${encodeURIComponent(input.stageKey)}/tie-break-order`,
        { expectedRevision: input.expectedRevision, order: input.order },
      ),
    onSuccess: (saved) => {
      // 응답이 준 revision 과 순서를 바로 반영한다 — 다시 읽기를 기다리는 동안 이어 고른 저장이 옛 revision 으로 가지 않게.
      queryClient.setQueryData<V1Tournament>(v1Keys.adminTournament(tournamentId), (current) =>
        current ? { ...current, stagePlanRevision: saved.revision, stageTieBreak: saved.stageTieBreak } : current,
      );
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournament(tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.tournament(tournamentId) });
      queryClient.invalidateQueries({ queryKey: ['stages', tournamentId] });
    },
  });
}

export function useV1ChangeTournamentStatus(id: string) {
  const { v1Post } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1ChangeTournamentStatusPayload) =>
      v1Post<V1AdminTournamentStatusChangeResult>(`/admin/tournaments/${id}/status`, body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournament(id) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournaments() });
      queryClient.invalidateQueries({ queryKey: v1Keys.tournament(id) });
    },
  });
}

/**
 * Task 109 Track 6 — 대진표(조/픽스처) 일괄 공개. 성공 시 어드민 상세 + 공개 상세를 모두 invalidate.
 * `scheduledAt`(ISO)을 넘기면 즉시 공개하지 않고 그 시각에 공개되도록 예약한다.
 * 과거 시각은 서버가 400 `TOURNAMENT_BRACKET_PUBLISH_SCHEDULE_PAST` 로 거부한다.
 */
export function useV1PublishTournamentBracket(id: string) {
  const { v1Post } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (vars?: { scheduledAt?: string }) =>
      v1Post<V1PublishBracketResult>(
        `/admin/tournaments/${id}/publish-bracket`,
        vars?.scheduledAt ? { scheduledAt: vars.scheduledAt } : {},
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournament(id) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournaments() });
      queryClient.invalidateQueries({ queryKey: v1Keys.tournament(id) });
    },
  });
}

/** 대진표 공개 취소 — 즉시 공개분과 예약분을 모두 되돌린다(비공개 전환). */
export function useV1UnpublishTournamentBracket(id: string) {
  const { v1Post } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => v1Post<V1UnpublishBracketResult>(`/admin/tournaments/${id}/unpublish-bracket`, {}),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournament(id) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournaments() });
      queryClient.invalidateQueries({ queryKey: v1Keys.tournament(id) });
    },
  });
}

export type V1AdminRegistrationsAll = {
  items: V1AdminTournamentRegistration[];
  /** 안전 상한(1,000건)에 걸려 일부만 모았을 때 true — 소비 UI는 반드시 알린다(조용한 잘림 금지). */
  truncated: boolean;
};

/**
 * 신청 목록 — 커서를 서버 상한(limit=200)씩 자동 순회해 전량을 모은다.
 * 소비처 3곳(신청 관리 탭·어워드 탭·대진 스테이징)이 전부 클라이언트에서 집계·필터하므로
 * 부분 페이지는 곧 과소 집계다 — 커서 미처리 + 기본 limit 20으로 21번째 이후 신청이
 * 화면에서 통째로 누락되고 상태 칩 카운트·대기 배너도 실제보다 적게 잡혔었다.
 */
export function useV1AdminTournamentRegistrations(tournamentId: string) {
  const { v1Get } = useV1DataSource();
  return useQuery({
    queryKey: v1Keys.adminTournamentRegistrations(tournamentId),
    queryFn: async (): Promise<V1AdminRegistrationsAll> => {
      const items: V1AdminTournamentRegistration[] = [];
      let cursor: string | undefined;
      const MAX_PAGES = 5; // 5 × 200 = 1,000건 — 대회 신청 규모(정원 기반)를 크게 웃도는 안전 상한
      // 커서 전용 API(nextCursor가 앞 페이지 응답에만 있음)라 커서 안전성을 위해 순차 조회를 유지한다.
      for (let page = 0; page < MAX_PAGES; page += 1) {
        const res = await v1Get<V1AdminRegistrationListPage>(
          `/admin/tournaments/${tournamentId}/registrations`,
          cursor ? { limit: 200, cursor } : { limit: 200 },
        );
        items.push(...res.items);
        if (!res.pageInfo.hasNext || !res.pageInfo.nextCursor) {
          return { items, truncated: false };
        }
        cursor = res.pageInfo.nextCursor;
      }
      return { items, truncated: true };
    },
    enabled: !!tournamentId,
  });
}

/**
 * 전체 대회·정규 리그 처리 대기 신청 건수(어드민 셸 배지용 경량 조회).
 * `adminGlobalRegistrationsAll()` 접두사 하위라 신청 변경 뮤테이션 시 자동 무효화된다.
 */
export function useV1AdminRegistrationsPendingCount() {
  const { v1Get } = useV1DataSource();
  return useQuery({
    queryKey: v1Keys.adminRegistrationsPendingCount(),
    queryFn: () => v1Get<{ count: number }>('/admin/registrations/pending-count'),
    refetchInterval: 60_000,
    staleTime: 30_000,
  });
}

/**
 * 전체 대회·정규 리그 통합 신청·입금·명단 심사함 목록 조회 (`GET /admin/registrations`).
 */
export function useV1AdminGlobalRegistrations(filters: {
  scope?: 'actionable' | 'all';
  status?: string;
  kind?: 'tournament' | 'league' | '';
  tournamentId?: string;
  q?: string;
  cursor?: string;
  limit?: number;
}) {
  const { v1Get } = useV1DataSource();
  const params = {
    scope: filters.status ? undefined : (filters.scope ?? 'actionable'),
    status: filters.status || undefined,
    kind: filters.kind || undefined,
    tournamentId: filters.tournamentId || undefined,
    q: filters.q?.trim() || undefined,
    cursor: filters.cursor || undefined,
    limit: filters.limit ?? 30,
  };
  return useQuery({
    queryKey: v1Keys.adminGlobalRegistrations(params),
    queryFn: () => v1Get<V1AdminGlobalRegistrationListResponse>('/admin/registrations', params),
    placeholderData: keepPreviousData,
  });
}

export function useV1AddTournamentTeams(tournamentId: string) {
  const { v1Post } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { teamIds: string[]; sourceTournamentId?: string }) =>
      v1Post<V1AdminAddTeamsResult>(`/admin/tournaments/${tournamentId}/registrations`, body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournamentRegistrations(tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminGlobalRegistrationsAll() });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminShellBadges() });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminHubInbox() });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournament(tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournamentBracket(tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournaments() });
      queryClient.invalidateQueries({ queryKey: v1Keys.tournament(tournamentId) });
    },
  });
}

export function useV1BulkConfirmPayments() {
  const { v1Post } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { registrationIds: string[]; note?: string }) =>
      v1Post<V1AdminBulkConfirmPaymentResult>('/admin/registrations/confirm-payments', body),
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminGlobalRegistrationsAll() });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminShellBadges() });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminHubInbox() });
      if (result.confirmedIds.length > 0) {
        queryClient.invalidateQueries({ queryKey: [...v1Keys.all, 'admin', 'tournaments'] });
      }
    },
  });
}

export function useV1ConfirmPayment() {
  const { v1Patch } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      registrationId,
      ...body
    }: { registrationId: string } & V1AdminConfirmPaymentPayload) =>
      v1Patch<V1AdminTournamentRegistration>(
        `/admin/registrations/${registrationId}/confirm-payment`,
        body,
      ),
    onSuccess: (_data) => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournamentRegistrations(_data.tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminGlobalRegistrationsAll() });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminShellBadges() });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminHubInbox() });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournament(_data.tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.tournament(_data.tournamentId) });
    },
  });
}

export function useV1ConfirmRegistration() {
  const { v1Patch } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      registrationId,
      ...body
    }: { registrationId: string } & V1AdminConfirmRegistrationPayload) =>
      v1Patch<V1AdminTournamentRegistrationWithIdempotent>(
        `/admin/registrations/${registrationId}/confirm`,
        body,
      ),
    onSuccess: (_data) => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournamentRegistrations(_data.tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminGlobalRegistrationsAll() });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminShellBadges() });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminHubInbox() });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournament(_data.tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournamentBracket(_data.tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournaments() });
      queryClient.invalidateQueries({ queryKey: v1Keys.tournament(_data.tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatch(_data.tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatchList() });
    },
  });
}

export function useV1CancelRegistrationAdmin() {
  const { v1Patch } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      registrationId,
      ...body
    }: { registrationId: string } & V1AdminCancelRegistrationPayload) =>
      v1Patch<V1AdminTournamentRegistration>(
        `/admin/registrations/${registrationId}/cancel`,
        body,
      ),
    onSuccess: (_data) => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournamentRegistrations(_data.tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminGlobalRegistrationsAll() });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminShellBadges() });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminHubInbox() });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournament(_data.tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournamentBracket(_data.tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournaments() });
      queryClient.invalidateQueries({ queryKey: v1Keys.tournament(_data.tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatch(_data.tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminLeagueMatchList() });
    },
  });
}

/** 취소 요청 거부(잔류) — cancel_requested 상태만 허용, cancelPreviousStatus(없으면 confirmed)로 복원 */
export function useV1RejectCancelRequest() {
  const { v1Patch } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ registrationId }: { registrationId: string }) =>
      v1Patch<V1AdminTournamentRegistration>(
        `/admin/registrations/${registrationId}/reject-cancel`,
      ),
    onSuccess: (_data) => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournamentRegistrations(_data.tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminGlobalRegistrationsAll() });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminShellBadges() });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminHubInbox() });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournament(_data.tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.tournament(_data.tournamentId) });
    },
  });
}

export function useV1RosterLock() {
  const { v1Post } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      registrationId,
      ...body
    }: { registrationId: string } & V1AdminRosterLockPayload) =>
      v1Post<V1AdminTournamentRegistration>(
        `/admin/registrations/${registrationId}/roster-lock`,
        body,
      ),
    onSuccess: (_data) => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournamentRegistrations(_data.tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminGlobalRegistrationsAll() });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminShellBadges() });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminHubInbox() });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournament(_data.tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.tournament(_data.tournamentId) });
    },
  });
}

export function useV1RosterUnlock() {
  const { v1Api } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (registrationId: string) =>
      v1Api<V1AdminTournamentRegistration>(
        `/admin/registrations/${registrationId}/roster-lock`,
        { method: 'DELETE' },
      ),
    onSuccess: (_data) => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournamentRegistrations(_data.tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournament(_data.tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.tournament(_data.tournamentId) });
    },
  });
}

/** 명단 제출 마감 예외 부여 — 마감이 지나도 해당 신청 팀은 명단을 계속 수정할 수 있게 한다 */
export function useV1RosterDeadlineOverrideGrant() {
  const { v1Post } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (registrationId: string) =>
      v1Post<V1AdminTournamentRegistration>(
        `/admin/registrations/${registrationId}/roster-deadline-override`,
      ),
    onSuccess: (_data) => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournamentRegistrations(_data.tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournament(_data.tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.tournament(_data.tournamentId) });
    },
  });
}

/** 명단 제출 마감 예외 해제 */
export function useV1RosterDeadlineOverrideRevoke() {
  const { v1Api } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (registrationId: string) =>
      v1Api<V1AdminTournamentRegistration>(
        `/admin/registrations/${registrationId}/roster-deadline-override`,
        { method: 'DELETE' },
      ),
    onSuccess: (_data) => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournamentRegistrations(_data.tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournament(_data.tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.tournament(_data.tournamentId) });
    },
  });
}

/**
 * Lazy CSV export — returns a callable function rather than auto-fetching.
 * The server returns { filename, csv } (wrapped in ApiEnvelope). Callers
 * convert `csv` to a Blob and trigger a file download.
 */
export function useV1ExportRosterCsv(registrationId: string) {
  const { v1Get } = useV1DataSource();
  return useMutation({
    mutationFn: () =>
      v1Get<V1ExportRosterCsvResult>(
        `/admin/registrations/${registrationId}/players/export`,
      ),
  });
}

/** 대회(리그) 전체 명단 CSV — 팀별 export 와 같은 lazy 방식·같은 응답 형태. */
export function useV1ExportTournamentRosterCsv(tournamentId: string) {
  const { v1Get } = useV1DataSource();
  return useMutation({
    mutationFn: () =>
      v1Get<V1ExportRosterCsvResult>(`/admin/tournaments/${tournamentId}/players/export`),
  });
}

/** 어드민 명단의 번호·GK 설정을 함께 저장한다. */
export function useV1AdminUpdatePlayerSettings(registrationId: string) {
  const { v1Patch } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ playerId, ...body }: { playerId: string; jerseyNumber: number | null; goalkeeper?: boolean }) =>
      v1Patch(`/admin/registrations/${registrationId}/players/${playerId}/settings`, body),
    onSuccess: () => invalidateRosterViews(queryClient, null, registrationId),
  });
}

/**
 * 이전 대회·리그 판정 유지(MD-QA #192 ②) — 운영자가 눌러야만 적용된다.
 * 판정과 같은 캐시를 턴다(명단·선택목록·소비자 명단).
 */
export function useV1CarryOverPlayerEligibility(registrationId?: string) {
  const { v1Post } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ playerId, sourcePlayerId }: { playerId: string; sourcePlayerId: string }) =>
      v1Post<V1TournamentPlayer>(`/admin/players/${playerId}/eligibility/carry-over`, { sourcePlayerId }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({
          predicate: (q) =>
            q.queryKey[0] === v1Keys.all[0] &&
            q.queryKey[1] === 'admin' &&
            q.queryKey[2] === 'tournaments' &&
            q.queryKey[4] === 'registrations',
        }),
        ...(registrationId ? [invalidateRosterViews(queryClient, null, registrationId)] : []),
      ]);
    },
  });
}

/** registrationId로 명단 캐시를 갱신해 자격 변경을 즉시 보여준다. */
export function useV1UpdatePlayerEligibility(registrationId?: string) {
  const { v1Patch } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      playerId,
      ...body
    }: { playerId: string } & V1UpdatePlayerEligibilityPayload) =>
      v1Patch<V1TournamentPlayer>(`/admin/players/${playerId}/eligibility`, body),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({
          predicate: (q) =>
            q.queryKey[0] === v1Keys.all[0] &&
            q.queryKey[1] === 'admin' &&
            q.queryKey[2] === 'tournaments' &&
            q.queryKey[4] === 'registrations',
        }),
        // 자격 상태도 명단·선택목록에 그대로 반영되는 값이라 add/remove 와 같은 헬퍼를 쓴다 —
        // 여기만 admin roster 키만 털면 eligible-players 와 소비자 명단 캐시가 낡는다.
        ...(registrationId ? [invalidateRosterViews(queryClient, null, registrationId)] : []),
      ]);
    },
  });
}

// ---------------------------------------------------------------------------
// Tournament — admin bracket hooks
// ---------------------------------------------------------------------------

export function useV1CreateGroup(tournamentId: string) {
  const { v1Post } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1CreateGroupPayload) =>
      v1Post<V1AdminBracketGroup>(`/admin/tournaments/${tournamentId}/groups`, body),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: v1Keys.adminTournamentBracket(tournamentId),
      });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournament(tournamentId) });
    },
  });
}

export function useV1AssignGroupTeam(tournamentId: string) {
  const { v1Post } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1CreateGroupTeamPayload) =>
      v1Post<V1AdminBracketGroupTeam>(`/admin/tournaments/${tournamentId}/group-teams`, body),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: v1Keys.adminTournamentBracket(tournamentId),
      });
    },
  });
}

export function useV1CreateBracketBye(tournamentId: string) {
  const { v1Post } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: import('@/types/api').V1CreateBracketByePayload) =>
      v1Post<V1AdminBracketGroupTeam>(`/admin/tournaments/${tournamentId}/byes`, body),
    onSuccess: () => {
      return Promise.all([
        queryClient.invalidateQueries({ queryKey: v1Keys.adminTournamentBracket(tournamentId) }),
        queryClient.invalidateQueries({ queryKey: v1Keys.tournament(tournamentId) }),
      ]);
    },
  });
}

export function useV1CreateFixture(tournamentId: string) {
  const { v1Post } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1CreateFixturePayload) =>
      v1Post<V1CreateFixtureResponse>(`/admin/tournaments/${tournamentId}/fixtures`, body),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: v1Keys.adminTournamentBracket(tournamentId),
      });
      queryClient.invalidateQueries({ queryKey: v1Keys.tournament(tournamentId) });
    },
  });
}

/**
 * 경기 일정·장소·대진 수정 (`PATCH /admin/fixtures/:id`) — 시작된 경기도 공식 결과가 없으면 `teamChangeReason` 과 함께
 * 팀을 바꾼다(옛 팀 기록이 지워진다). 공식 결과가 있으면 409 FIXTURE_RESULT_MUST_BE_VOIDED.
 *
 * `homeRegistrationId`/`awayRegistrationId`는 서버 계약상 `undefined`(필드 미전송) = 미변경,
 * `null` = 배정 해제(TBD로 되돌리기)로 갈린다(`UpdateFixtureDto`의 `@IsOptional()`은 null도
 * 통과시킨다). `V1UpdateFixturePayload`는 string만 허용해 "해제" 의도를 표현할 수 없으므로
 * 이 훅에서만 null을 얹어 확장한다.
 */
export function useV1UpdateFixture(tournamentId: string) {
  const { v1Patch } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      fixtureId,
      ...body
    }: { fixtureId: string } & Omit<V1UpdateFixturePayload, 'homeRegistrationId' | 'awayRegistrationId'> & {
        homeRegistrationId?: string | null;
        awayRegistrationId?: string | null;
      }) => v1Patch<V1UpdateFixtureResult>(`/admin/fixtures/${fixtureId}`, body),
    onSuccess: (_result, variables) => {
      invalidateCompetitionFieldViews(queryClient, tournamentId);
      queryClient.invalidateQueries({ queryKey: v1Keys.teamMatch(variables.fixtureId) });
    },
  });
}

/** 경기 삭제 (`DELETE /admin/fixtures/:id`) — 결과 있으면 409 */
export function useV1DeleteFixture(tournamentId: string) {
  const { v1Delete } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (fixtureId: string) => v1Delete<{ deleted: boolean }>(`/admin/fixtures/${fixtureId}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournamentBracket(tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.tournament(tournamentId) });
    },
  });
}

/** 조 이름·진출 팀 수 수정 (`PATCH /admin/groups/:id`) */
export function useV1UpdateGroup(tournamentId: string) {
  const { v1Patch } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ groupId, ...body }: { groupId: string; name?: string; advanceCount?: number }) =>
      v1Patch<V1AdminBracketGroup>(`/admin/groups/${groupId}`, body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournamentBracket(tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.tournament(tournamentId) });
      queryClient.invalidateQueries({ queryKey: ['multi-finals', tournamentId] });
      queryClient.invalidateQueries({ queryKey: ['v1', 'public-game-records', 'schedule', tournamentId] });
      queryClient.invalidateQueries({ queryKey: ['v1', 'public-game-records', 'match', tournamentId] });
    },
  });
}

/** 조 삭제 (`DELETE /admin/groups/:id`) — 팀 배정·경기 있으면 409 */
export function useV1DeleteGroup(tournamentId: string) {
  const { v1Delete } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (groupId: string) => v1Delete<{ deleted: boolean }>(`/admin/groups/${groupId}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournamentBracket(tournamentId) });
    },
  });
}

/** 조 팀 배정 해제 (`DELETE /admin/group-teams/:id`) — 해당 순위 행도 정리 */
export function useV1RemoveGroupTeam(tournamentId: string) {
  const { v1Delete } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (groupTeamId: string) => v1Delete<{ deleted: boolean }>(`/admin/group-teams/${groupTeamId}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournamentBracket(tournamentId) });
    },
  });
}

export function useV1RecalculateStandings(tournamentId: string) {
  const { v1Post } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      v1Post<V1StandingsRecalculateResult>(
        `/admin/tournaments/${tournamentId}/standings/recalculate`,
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: v1Keys.adminTournamentBracket(tournamentId),
      });
      queryClient.invalidateQueries({ queryKey: v1Keys.tournament(tournamentId) });
    },
  });
}

export function fetchV1AdminBracket(tournamentId: string) {
  return v1Get<V1AdminTournamentBracket>(`/admin/tournaments/${tournamentId}/bracket`);
}

export function useV1AdminBracket(tournamentId: string) {
  const { v1Get } = useV1DataSource();
  return useQuery({
    queryKey: v1Keys.adminTournamentBracket(tournamentId),
    queryFn: () => v1Get<V1AdminTournamentBracket>(`/admin/tournaments/${tournamentId}/bracket`),
    enabled: !!tournamentId,
  });
}

// ---------------------------------------------------------------------------
// Tournament — admin announcement hooks
// ---------------------------------------------------------------------------

export function useV1AdminAnnouncements(tournamentId: string) {
  const { v1Get } = useV1DataSource();
  return useQuery({
    queryKey: v1Keys.adminTournamentAnnouncements(tournamentId),
    queryFn: () =>
      v1Get<V1AdminAnnouncementListResult>(
        `/admin/tournaments/${tournamentId}/announcements`,
      ),
    enabled: !!tournamentId,
  });
}

export function useV1CreateAnnouncement(tournamentId: string) {
  const { v1Post } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1CreateAnnouncementPayload) =>
      v1Post<V1AdminTournamentAnnouncement>(
        `/admin/tournaments/${tournamentId}/announcements`,
        body,
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournamentAnnouncements(tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournament(tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.tournament(tournamentId) });
    },
  });
}

export function useV1UpdateAnnouncement(tournamentId: string) {
  const { v1Patch } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      announcementId,
      body,
    }: {
      announcementId: string;
      body: V1UpdateAnnouncementPayload;
    }) =>
      v1Patch<V1AdminTournamentAnnouncement>(
        `/admin/announcements/${announcementId}`,
        body,
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournamentAnnouncements(tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournament(tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.tournament(tournamentId) });
    },
  });
}

export function useV1PublishAnnouncement(tournamentId?: string) {
  const { v1Patch } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (announcementId: string) =>
      v1Patch<V1AdminTournamentAnnouncementWithIdempotent>(
        `/admin/announcements/${announcementId}/publish`,
      ),
    onSuccess: () => {
      if (tournamentId) {
        queryClient.invalidateQueries({ queryKey: v1Keys.adminTournamentAnnouncements(tournamentId) });
      }
      queryClient.invalidateQueries({ queryKey: [...v1Keys.all, 'admin', 'tournaments'] });
      queryClient.invalidateQueries({ queryKey: [...v1Keys.all, 'tournaments'] });
    },
  });
}

export function useV1AdminTournamentSponsors(tournamentId: string) {
  const { v1Get } = useV1DataSource();
  return useQuery({
    queryKey: v1Keys.adminTournamentSponsors(tournamentId),
    queryFn: () =>
      v1Get<V1AdminTournamentSponsorListResult>(
        `/admin/tournaments/${tournamentId}/sponsors`,
      ),
    enabled: !!tournamentId,
  });
}

export function useV1CreateTournamentSponsor(tournamentId: string) {
  const { v1Post } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: V1CreateTournamentSponsorPayload) =>
      v1Post<V1AdminTournamentSponsor>(
        `/admin/tournaments/${tournamentId}/sponsors`,
        body,
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournamentSponsors(tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournament(tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.tournament(tournamentId) });
    },
  });
}

export function useV1UpdateTournamentSponsor(tournamentId: string) {
  const { v1Patch } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { sponsorId: string; body: V1UpdateTournamentSponsorPayload }) =>
      v1Patch<V1AdminTournamentSponsor>(
        `/admin/tournaments/${tournamentId}/sponsors/${input.sponsorId}`,
        input.body,
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournamentSponsors(tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournament(tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.tournament(tournamentId) });
    },
  });
}

export function useV1DeactivateTournamentSponsor(tournamentId: string) {
  const { v1Post } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (sponsorId: string) =>
      v1Post<V1AdminTournamentSponsor>(
        `/admin/tournaments/${tournamentId}/sponsors/${sponsorId}/deactivate`,
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournamentSponsors(tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournament(tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.tournament(tournamentId) });
    },
  });
}

// ── Team Invitations ──────────────────────────────────────────────────────────

/** POST /teams/:teamId/invitations — 이메일로 팀원 초대 발송 */
export function useV1DeleteAnnouncement(tournamentId: string) {
  const { v1Delete } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (announcementId: string) =>
      v1Delete<V1DeleteAnnouncementResult>(
        `/admin/announcements/${announcementId}`,
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournamentAnnouncements(tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournament(tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.tournament(tournamentId) });
    },
  });
}

/** 대회 공개 여부 변경 — 리그와 같은 규칙. 관리 데이터는 그대로, 공개 읽기 캐시만 다시 확인한다. */
export function useV1UpdateTournamentVisibility(tournamentId: string) {
  const { v1Patch } = useV1DataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { isPublic: boolean }) =>
      v1Patch<{ tournamentId: string; isPublic: boolean }>(
        `/admin/tournaments/${encodeURIComponent(tournamentId)}/visibility`,
        body,
      ),
    onSuccess: (result) => {
      queryClient.setQueryData<V1Tournament>(v1Keys.adminTournament(tournamentId), (current) =>
        current ? { ...current, isPublic: result.isPublic } : current,
      );
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournament(tournamentId) });
      // 어드민 목록은 공개 여부 필터·배지를 들고 있다 — 빈 객체 프리픽스가 모든 필터 변형을 잡는다.
      queryClient.invalidateQueries({ queryKey: v1Keys.adminTournaments() });
      queryClient.invalidateQueries({ queryKey: v1Keys.tournament(tournamentId) });
      queryClient.invalidateQueries({ queryKey: v1Keys.tournaments() });
      queryClient.invalidateQueries({ queryKey: ['tournament-reviews', tournamentId] });
      queryClient.invalidateQueries({ queryKey: v1Keys.home() });
    },
  });
}
