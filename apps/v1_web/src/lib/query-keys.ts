import type { QueryClient } from '@tanstack/react-query';
import { publicGameRecordsKeys } from '@/components/public-game-records/public-game-records-keys';
import { chatOutboxFor } from './chat-outbox-store';
import { PERSIST_STORAGE_KEY } from './query-persist';

export const v1Keys = {
  all: ['v1'] as const,
  /** 목록이 카드를 보여 줄 때 고정한 지역 순서(`useListRegionPreference`). 화면 메모리 전용. */
  listRegionViews: () => [...v1Keys.all, 'list-region-view'] as const,
  listRegionView: (listId: string) => [...v1Keys.listRegionViews(), listId] as const,
  authMe: () => [...v1Keys.all, 'auth', 'me'] as const,
  currentTerms: (context: 'signup' | 'tournament_application' | 'footer') =>
    [...v1Keys.all, 'terms', 'current', context] as const,
  currentSignupTerms: () => v1Keys.currentTerms('signup'),
  privacyNotice: () => [...v1Keys.all, 'terms', 'privacy-notice'] as const,
  onboarding: () => [...v1Keys.all, 'onboarding'] as const,
  masterSports: () => [...v1Keys.all, 'master', 'sports'] as const,
  masterRegions: () => [...v1Keys.all, 'master', 'regions'] as const,
  home: (filters?: Record<string, unknown>) => [...v1Keys.all, 'home', filters ?? {}] as const,
  activePopup: (screen: string | null, path?: string | null) =>
    [...v1Keys.all, 'popups', 'active', screen, path ?? null] as const,
  /** 홈 광고(`GET /ads/active`) — 공개 응답이라 identity 와 무관하다. persist 화이트리스트에 넣지 않는다(중단된 광고가 캐시로 남는다). */
  activeAds: () => [...v1Keys.all, 'ads', 'active'] as const,
  recentSearches: () => [...v1Keys.all, 'search', 'recent'] as const,
  notices: (filters?: Record<string, unknown>) => [...v1Keys.all, 'notices', filters ?? {}] as const,
  notice: (noticeId: string) => [...v1Keys.all, 'notices', noticeId] as const,
  matches: (filters?: Record<string, unknown>) => [...v1Keys.all, 'matches', filters ?? {}] as const,
  match: (matchId: string) => [...v1Keys.all, 'matches', matchId] as const,
  /**
   * 매치 목록·상세를 함께 덮는 접두사 — **캐시 탐색 전용**(무효화에도 쓸 수 있다).
   * 상세 진입 시 이미 받아 둔 목록 항목을 찾아 초기 표시값으로 쓰는 데 필요하다
   * (`findInListCache`, lib/list-cache-seed.ts).
   */
  matchesAll: () => [...v1Keys.all, 'matches'] as const,
  myRecentVenues: () => [...v1Keys.all, 'matches', 'me', 'recent-venues'] as const,
  teams: (filters?: Record<string, unknown>) => [...v1Keys.all, 'teams', filters ?? {}] as const,
  team: (teamId: string) => [...v1Keys.all, 'teams', teamId] as const,
  /** 팀 목록·상세 공통 접두사 — 캐시 탐색용(`matchesAll` 과 같은 목적). */
  teamsAll: () => [...v1Keys.all, 'teams'] as const,
  teamRecentVenues: (teamId: string) => [...v1Keys.all, 'teams', teamId, 'recent-venues'] as const,
  teamDissolutionPreview: (teamId: string) => [...v1Keys.team(teamId), 'dissolution-preview'] as const,
  myDissolvedTeams: () => [...v1Keys.all, 'me', 'dissolved-teams'] as const,
  teamMatches: (filters?: Record<string, unknown>) => [...v1Keys.all, 'team-matches', filters ?? {}] as const,
  teamMatch: (teamMatchId: string) => [...v1Keys.all, 'team-matches', teamMatchId] as const,
  /** 팀매치 목록·상세 공통 접두사 — 캐시 탐색용(`matchesAll` 과 같은 목적). */
  teamMatchesAll: () => [...v1Keys.all, 'team-matches'] as const,
  /** 마이 메뉴·팀 관리 메뉴 배지용 대기 컨택 요약(`GET /me/team-contacts/summary`). */
  teamContactSummary: () => [...v1Keys.all, 'me', 'team-contacts', 'summary'] as const,
  /**
   * 차단 목록 — 필터 인자가 없으므로 `teamContacts()` 와 달리 별도 `...All` 변형이
   * 필요 없다. 이 키 자체가 prefix match 로 무효화된다.
   */
  teamContactBlocks: (teamId: string) => [...v1Keys.team(teamId), 'contact-blocks'] as const,
  teamSchedules: (teamId: string, filters?: Record<string, unknown>) => [...v1Keys.team(teamId), 'schedules', filters ?? {}] as const,
  teamSchedule: (teamId: string, scheduleId: string) => [...v1Keys.team(teamId), 'schedules', scheduleId] as const,
  mySchedule: (filters?: Record<string, unknown>) => [...v1Keys.all, 'me', 'schedule', filters ?? {}] as const,
  teamMatchLineup: (teamMatchId: string) => [...v1Keys.teamMatch(teamMatchId), 'lineup'] as const,
  game: (gameId: string) => [...v1Keys.all, 'games', gameId] as const,
  gameResultRevisions: (gameId: string) => [...v1Keys.game(gameId), 'result-revisions'] as const,
  gameLineups: (gameId: string) => [...v1Keys.game(gameId), 'lineups'] as const,
  gameOperationsLineup: (gameId: string) => [...v1Keys.game(gameId), 'operations-lineup'] as const,
  myTournamentFixtures: (tournamentId: string) =>
    [...v1Keys.all, 'tournaments', tournamentId, 'my-fixtures'] as const,
  teamLineupHistory: (teamId: string) => [...v1Keys.team(teamId), 'lineup-history'] as const,
  teamLineupPresets: (teamId: string) => [...v1Keys.team(teamId), 'lineup-presets'] as const,
  lineupTodos: () => [...v1Keys.all, 'me', 'lineup-todos'] as const,
  teamUpcomingGames: (teamId: string) => [...v1Keys.team(teamId), 'upcoming-games'] as const,
  teamCompetitionEntries: (teamId: string) => [...v1Keys.team(teamId), 'competition-entries'] as const,
  tacticsBoard: (teamId: string, gameId: string) =>
    [...v1Keys.team(teamId), 'tactics-board', gameId] as const,
  /** Task 179 — 경기 한 사이드의 변경 기록 접두사(조정 뒤 무효화 단위). */
  gameSideRosterAll: (gameId: string, sideId: string) => [...v1Keys.game(gameId), 'sides', sideId] as const,
  gameRosterAdjustments: (gameId: string, sideId: string) =>
    [...v1Keys.gameSideRosterAll(gameId, sideId), 'roster-adjustments'] as const,
  /** 팀·경기로 찾는 경기 명단 — 결장 기간처럼 어느 경기가 바뀌는지 모르는 쓰기는 이 접두사로 통째 낡게 둔다. */
  teamGameRosterAll: (teamId: string) => [...v1Keys.team(teamId), 'games'] as const,
  teamGameRoster: (teamId: string, gameId: string) => [...v1Keys.teamGameRosterAll(teamId), gameId, 'roster'] as const,
  teamGameRosters: (teamId: string) => [...v1Keys.team(teamId), 'game-rosters'] as const,
  /** 팀원 접두사 — 팀원을 바꾸는 쓰기는 이 값으로 아래 두 목록을 함께 무효화한다. */
  teamMembersAll: (teamId: string) => [...v1Keys.team(teamId), 'members'] as const,
  teamMembers: (teamId: string, filters?: Record<string, unknown>) => [...v1Keys.teamMembersAll(teamId), filters ?? {}] as const,
  /** 「더 보기」 목록은 캐시 모양(pages)이 한 번 읽기와 달라 키를 나눈다 — 같은 키면 먼저 연 화면의 값이 다른 화면을 깨뜨린다. */
  teamMembersInfinite: (teamId: string, filters?: Record<string, unknown>) =>
    [...v1Keys.teamMembersAll(teamId), 'infinite', filters ?? {}] as const,
  teamMemberUnavailability: (teamId: string, userId: string) =>
    [...v1Keys.teamMembersAll(teamId), userId, 'unavailability'] as const,
  teamUnavailabilityAll: (teamId: string) => [...v1Keys.team(teamId), 'unavailability'] as const,
  teamUpcomingUnavailability: (teamId: string) => [...v1Keys.teamUnavailabilityAll(teamId), 'upcoming'] as const,
  teamUnavailability: (teamId: string, activeAt: string) => [...v1Keys.teamUnavailabilityAll(teamId), activeAt] as const,
  /** 어드민 참가 신청 펼침 표 — 조정 쪽에선 신청 id 를 모르므로 이 접두사로 통째 무효화한다. */
  adminGameRostersAll: () => [...v1Keys.all, 'admin', 'game-rosters'] as const,
  adminRegistrationGameRosters: (tournamentId: string, registrationId: string) =>
    [...v1Keys.adminGameRostersAll(), tournamentId, registrationId] as const,
  reviews: (filters?: Record<string, unknown>) => [...v1Keys.all, 'reviews', filters ?? {}] as const,
  reviewSource: (sourceType: string, sourceId: string) => [...v1Keys.all, 'reviews', 'sources', sourceType, sourceId] as const,
  reviewsReceived: (filters?: Record<string, unknown>) => [...v1Keys.all, 'reviews', 'received', filters ?? {}] as const,
  reviewsReceivedSummary: (targetType: 'user' | 'team', period?: string) => [...v1Keys.all, 'reviews', 'received', 'summary', targetType, period ?? 'all'] as const,
  /** 공개 팀 후기 요약 — 로그인 사용자와 무관하게 팀 id 로만 캐시된다. */
  publicTeamReviews: (teamId: string) => [...v1Keys.all, 'teams', teamId, 'reviews'] as const,
  chatRooms: () => [...v1Keys.all, 'chat', 'rooms'] as const,
  chatRoom: (roomId: string) => [...v1Keys.chatRooms(), roomId] as const,
  chatMessages: (roomId: string) => [...v1Keys.chatRoom(roomId), 'messages'] as const,
  /** Loaded message pages of one room (an infinite query, newest page first). */
  chatMessagePages: (roomId: string, limit: number) => [...v1Keys.chatMessages(roomId), { limit }] as const,
  notificationsRoot: () => [...v1Keys.all, 'notifications'] as const,
  notifications: (filters?: Record<string, unknown>) => [...v1Keys.notificationsRoot(), filters ?? {}] as const,
  /** "더 보기" 무한 목록 — notificationsRoot() 하위라 read/readAll 무효화가 그대로 덮는다. */
  notificationsInfinite: () => [...v1Keys.notificationsRoot(), 'infinite'] as const,
  notificationUnreadSummary: () => [...v1Keys.notificationsRoot(), 'unread-summary'] as const,
  notificationPreferences: () => [...v1Keys.all, 'notification-preferences'] as const,
  recordConsent: () => [...v1Keys.all, 'me', 'record-consent'] as const,
  tournamentRealNameVisibility: () => [...v1Keys.all, 'me', 'tournament-real-name-visibility'] as const,
  playerCardHidden: () => [...v1Keys.all, 'me', 'player-card-hidden'] as const,
  playerCardShape: () => [...v1Keys.all, 'me', 'player-card-shape'] as const,
  inquiries: (filters?: Record<string, unknown>) => [...v1Keys.all, 'inquiries', filters ?? {}] as const,
  inquiry: (inquiryId: string) => [...v1Keys.all, 'inquiries', inquiryId] as const,
  profile: () => [...v1Keys.all, 'me', 'profile'] as const,
  publicProfile: (userId: string) => [...v1Keys.all, 'users', userId, 'public-profile'] as const,
  settings: () => [...v1Keys.all, 'me', 'settings'] as const,
  adminOverview: () => [...v1Keys.all, 'admin', 'overview'] as const,
  adminHubInbox: () => [...v1Keys.all, 'admin', 'hub', 'inbox'] as const,
  adminGlobalRegistrationsAll: () => [...v1Keys.all, 'admin', 'registrations'] as const,
  adminGlobalRegistrations: (filters?: Record<string, unknown>) =>
    [...v1Keys.adminGlobalRegistrationsAll(), filters ?? {}] as const,
  adminRegistrationsPendingCount: () =>
    [...v1Keys.adminGlobalRegistrationsAll(), 'pending-count'] as const,
  adminGlobalSearch: (q: string) => [...v1Keys.all, 'admin', 'search', q] as const,
  adminActionLogs: () => [...v1Keys.all, 'admin', 'action-logs'] as const,
  adminMe: () => [...v1Keys.all, 'admin', 'me'] as const,
  adminShellBadges: () => [...v1Keys.all, 'admin', 'shell-badges'] as const,
  adminOpsLauncher: () => [...v1Keys.all, 'admin', 'ops', 'launcher'] as const,
  adminUsers: (filters?: Record<string, unknown>) => [...v1Keys.all, 'admin', 'users', filters ?? {}] as const,
  adminUser: (id: string) => [...v1Keys.all, 'admin', 'users', id] as const,
  adminMatches: (filters?: Record<string, unknown>) => [...v1Keys.all, 'admin', 'matches', filters ?? {}] as const,
  adminMatch: (id: string) => [...v1Keys.all, 'admin', 'matches', id] as const,
  adminTeamMatch: (teamMatchId: string) => [...v1Keys.all, 'admin', 'team-matches', teamMatchId] as const,
  adminTeams: (filters?: Record<string, unknown>) => [...v1Keys.all, 'admin', 'teams', filters ?? {}] as const,
  adminTeam: (id: string) => [...v1Keys.all, 'admin', 'teams', id] as const,
  /** 광고 캠페인 목록·상세 공통 접두사 — 쓰기 뒤 통째 무효화용. */
  adminRentalAll: () => [...v1Keys.all, 'admin', 'rental'] as const,
  /** 이용자·구장주 대관 화면 공통 접두사 — 예약이 바뀌면 통째로 다시 읽는다. */
  rentalAll: () => [...v1Keys.all, 'rental'] as const,
  adminAdCampaignsAll: () => [...v1Keys.all, 'admin', 'ad-campaigns'] as const,
  adminAdCampaigns: (filters?: Record<string, unknown>) => [...v1Keys.adminAdCampaignsAll(), filters ?? {}] as const,
  adminAdCampaign: (campaignId: string) => [...v1Keys.adminAdCampaignsAll(), campaignId] as const,
  adminPopups: (filters?: Record<string, unknown>) => [...v1Keys.all, 'admin', 'popups', filters ?? {}] as const,
  adminPopup: (id: string) => [...v1Keys.all, 'admin', 'popups', id] as const,
  adminNotices: (filters?: Record<string, unknown>) => [...v1Keys.all, 'admin', 'notices', filters ?? {}] as const,
  adminNotice: (id: string) => [...v1Keys.all, 'admin', 'notices', id] as const,
  adminTerms: (filters?: Record<string, unknown>) => [...v1Keys.all, 'admin', 'terms', filters ?? {}] as const,
  adminTermsPolicy: (id: string) => [...v1Keys.all, 'admin', 'terms', id] as const,
  adminInquiries: (filters?: Record<string, unknown>) => [...v1Keys.all, 'admin', 'inquiries', filters ?? {}] as const,
  adminInquiry: (id: string) => [...v1Keys.all, 'admin', 'inquiries', id] as const,
  adminTeamMatchPendingApplicationCount: () => [...v1Keys.all, 'admin', 'team-matches', 'pending-application-count'] as const,
  adminInquiriesPendingCount: () => [...v1Keys.all, 'admin', 'inquiries', 'pending-count'] as const,
  adminGuestInquiryPurgeCandidates: () => [...v1Keys.all, 'admin', 'guest-inquiries', 'purge-candidates'] as const,
  adminReportedTeams: (limit?: number) => [...v1Keys.all, 'admin', 'reported-teams', limit ?? null] as const,
  adminTeamMatches: (filters?: Record<string, unknown>) => [...v1Keys.all, 'admin', 'team-matches', filters ?? {}] as const,
  adminStatusChangeLogs: (filters?: Record<string, unknown>) => [...v1Keys.all, 'admin', 'status-change-logs', filters ?? {}] as const,
  adminAdmins: (filters?: Record<string, unknown>) => [...v1Keys.all, 'admin', 'admins', filters ?? {}] as const,
  adminPushFailures: (filters?: { limit?: number }) => [...v1Keys.all, 'admin', 'push-failures', filters ?? {}] as const,
  adminPushCampaignsAll: () => [...v1Keys.all, 'admin', 'push-campaigns'] as const,
  adminPushCampaignList: (status: string, scope: string | null) => [...v1Keys.adminPushCampaignsAll(), 'list', status, scope] as const,
  adminPushCampaignSummary: () => [...v1Keys.adminPushCampaignsAll(), 'summary'] as const,
  adminPushCampaignDetail: (id: string | null) => [...v1Keys.adminPushCampaignsAll(), 'detail', id] as const,
  adminPushCampaignLegacyDetail: (id: string | null) => [...v1Keys.adminPushCampaignsAll(), 'legacy', id] as const,
  adminPushCampaignAudience: (id: string | null) => [...v1Keys.adminPushCampaignsAll(), 'audience', id] as const,
  adminPushCampaignPreview: (audience: object) => [...v1Keys.adminPushCampaignsAll(), 'preview', audience] as const,
  adminSmsFailures: (filters?: { limit?: number }) => [...v1Keys.all, 'admin', 'sms-failures', filters ?? {}] as const,
  adminOpsSummary: () => [...v1Keys.all, 'admin', 'ops-summary'] as const,
  adminMonitoringSummary: () => [...v1Keys.all, 'admin', 'monitoring-summary'] as const,
  adminMetrics: (days: number) => [...v1Keys.all, 'admin', 'metrics', days] as const,
  adminOperationFlag: (key: string) => [...v1Keys.all, 'admin', 'operation-flags', key] as const,
  adminOperationFlagsSimplifiedGateStatus: () =>
    [...v1Keys.all, 'admin', 'operation-flags', 'simplified-gate-status'] as const,
  tournaments: (filters?: Record<string, unknown>) => [...v1Keys.all, 'tournaments', filters ?? {}] as const,
  competitionMatchDay: (kind: string) => [...v1Keys.all, 'tournaments', 'match-day', kind] as const,
  tournament: (id: string) => [...v1Keys.all, 'tournaments', id] as const,
  tournamentCampaigns: (filters?: Record<string, unknown>) => [...v1Keys.all, 'tournaments', 'campaigns', filters ?? {}] as const,
  tournamentCampaign: (slug: string) => [...v1Keys.all, 'tournaments', 'campaigns', slug] as const,
  tournamentRegistration: (tournamentId: string, registrationId: string) =>
    [...v1Keys.all, 'tournaments', tournamentId, 'registrations', registrationId] as const,
  myTournamentRegistration: (tournamentId: string) =>
    [...v1Keys.all, 'tournaments', tournamentId, 'my-registration'] as const,
  myTournamentRegistrations: (tournamentId: string) =>
    [...v1Keys.all, 'tournaments', tournamentId, 'my-registrations'] as const,
  tournamentPlayers: (tournamentId: string, registrationId: string) =>
    [...v1Keys.all, 'tournaments', tournamentId, 'registrations', registrationId, 'players'] as const,
  adminTournaments: (filters?: Record<string, unknown>) => [...v1Keys.all, 'admin', 'tournaments', filters ?? {}] as const,
  adminTournament: (id: string) => [...v1Keys.all, 'admin', 'tournaments', id] as const,
  adminLineupSizeOptions: (sportId: string) =>
    [...v1Keys.all, 'admin', 'competition-configs', 'lineup-size-options', sportId] as const,
  adminTournamentCampaign: (id: string) =>
    [...v1Keys.all, 'admin', 'tournaments', id, 'campaign'] as const,
  adminTournamentRegistrations: (tournamentId: string, filters?: Record<string, unknown>) =>
    [...v1Keys.all, 'admin', 'tournaments', tournamentId, 'registrations', filters ?? {}] as const,
  adminDiscipline: (competitionId: string) =>
    [...v1Keys.all, 'admin', 'tournaments', competitionId, 'discipline'] as const,
  adminTournamentRoster: (registrationId: string) =>
    [...v1Keys.all, 'admin', 'registrations', registrationId, 'players'] as const,
  adminTournamentPlayerRecords: (tournamentId: string) =>
    [...v1Keys.all, 'admin', 'tournaments', tournamentId, 'player-records'] as const,
  adminRosterEligibleMembers: (registrationId: string) =>
    [...v1Keys.all, 'admin', 'registrations', registrationId, 'eligible-players'] as const,
  adminTournamentBracket: (tournamentId: string) =>
    [...v1Keys.all, 'admin', 'tournaments', tournamentId, 'bracket'] as const,
  // Child of the bracket key, so invalidating the bracket also refetches the standings preview.
  adminTournamentSlotStandings: (tournamentId: string) =>
    [...v1Keys.adminTournamentBracket(tournamentId), 'slot-standings'] as const,
  adminTournamentAnnouncements: (tournamentId: string) =>
    [...v1Keys.all, 'admin', 'tournaments', tournamentId, 'announcements'] as const,
  adminTournamentSponsors: (tournamentId: string) =>
    [...v1Keys.all, 'admin', 'tournaments', tournamentId, 'sponsors'] as const,
  // 'list' 세그먼트가 필수다 — 없으면 seriesId 변형 키가 adminLeagueMatch(leagueId)
  // 상세 키와 같은 shape([..., 'league-matches', <uuid>])가 돼 캐시가 섞일 수 있다.
  // 무인자 호출은 [..., 'list'] 프리픽스라 모든 필터 변형을 함께 invalidate 한다.
  adminLeagueMatchList: (filters?: { seriesId?: string; visibility?: string; q?: string; status?: string; limit?: number }) =>
    filters && (filters.seriesId || filters.visibility || filters.q || filters.status || filters.limit !== undefined)
      ? ([...v1Keys.all, 'admin', 'league-matches', 'list', {
          seriesId: filters.seriesId ?? null,
          visibility: filters.visibility ?? null,
          q: filters.q ?? null,
          status: filters.status ?? null,
          ...(filters.limit !== undefined ? { limit: filters.limit } : {}),
        }] as const)
      : ([...v1Keys.all, 'admin', 'league-matches', 'list'] as const),
  adminLeagueSeriesList: () => [...v1Keys.all, 'admin', 'league-series'] as const,
  adminLeagueSeries: (seriesId: string) => [...v1Keys.all, 'admin', 'league-series', seriesId] as const,
  adminLeagueSeriesPromotionPreview: (seriesId: string, seasonNo: number) =>
    [...v1Keys.all, 'admin', 'league-series', seriesId, 'seasons', seasonNo, 'promotions'] as const,
  adminLeagueMatch: (leagueId: string) => [...v1Keys.all, 'admin', 'league-matches', leagueId] as const,
  adminLeagueTemplatePreview: (leagueId: string, request: unknown) =>
    [...v1Keys.all, 'admin', 'league-matches', leagueId, 'template-preview', request] as const,
  adminLeagueTeams: (leagueId: string) => [...v1Keys.all, 'admin', 'league-matches', leagueId, 'teams'] as const,
  // 이 리그의 다음 시즌으로 이을 수 있는 리그 후보. adminLeagueMatch(leagueId) 아래라 그 키를 무효화하면 함께 갱신된다.
  adminLeagueNextSeasonCandidates: (leagueId: string) =>
    [...v1Keys.all, 'admin', 'league-matches', leagueId, 'next-season-candidates'] as const,
  // D2 (E4): 어드민 이의 목록 — status 필터('' = 전체)가 다르면 다른 쿼리로 취급한다.
  // R5: 공개 리그 목록. leagueMatch(leagueId)와 같은 'league-matches' 네임스페이스를
  // 쓰지만 두 번째 세그먼트가 문자열(leagueId)이 아니라 filters 객체라 값이 절대 겹치지
  // 않는다 -- teamMatches(filters)/teamMatch(teamMatchId) 자매 쌍과 동일한 관례.
  leagueMatches: (filters?: Record<string, unknown>) => [...v1Keys.all, 'league-matches', filters ?? {}] as const,
  leagueMatch: (leagueId: string) => [...v1Keys.all, 'league-matches', leagueId] as const,
  // R4: 내 리그. leagueMatch(leagueId) 와 같은 네임스페이스지만 'me' 는 UUID 가 아니라
  // 실제 리그 id 와 절대 충돌하지 않는다.
  myLeagues: () => [...v1Keys.all, 'league-matches', 'me'] as const,
  leagueMatchStandings: (leagueId: string) => [...v1Keys.leagueMatch(leagueId), 'standings'] as const,
  leagueMatchPlayerRecords: (leagueId: string) => [...v1Keys.leagueMatch(leagueId), 'player-records'] as const,
  teamInvitations: (teamId: string) => [...v1Keys.all, 'teams', teamId, 'invitations'] as const,
  teamInviteLink: (teamId: string) => [...v1Keys.all, 'teams', teamId, 'invite-link'] as const,
  teamRecruitment: (teamId: string) => [...v1Keys.all, 'teams', teamId, 'recruitment'] as const,
  /** 모집 중 팀 목록. 'teams' 다음 칸을 객체로 둬서 v1Keys.teams() 무효화가 이 목록까지 닿는다. */
  teamsRecruiting: (query?: Record<string, unknown>) => [...v1Keys.all, 'teams', { scope: 'recruiting', ...(query ?? {}) }] as const,
  teamInviteLinkPreview: (token: string) => [...v1Keys.all, 'team-invite-links', token] as const,
  receivedInvitations: () => [...v1Keys.all, 'me', 'invitations'] as const,
  myJoinApplications: () => [...v1Keys.all, 'me', 'join-applications'] as const,
  adminIntegrationSettings: () => [...v1Keys.all, 'admin', 'integration-settings'] as const,
  adminReviewPolicySettings: () => [...v1Keys.all, 'admin', 'review-policy-settings'] as const,
  adminSiteInfo: () => [...v1Keys.all, 'admin', 'site-info'] as const,
  publicKakaoMapsKey: () => [...v1Keys.all, 'public', 'kakao-maps-key'] as const,
  placeSearch: (query: string) => [...v1Keys.all, 'places', 'search', query] as const,
  // Task 21: live tournament operations console (fixture lineup + event backfill).
  // `game`은 위쪽에 이미 선언돼 있어 여기서 다시 정의하지 않는다 — 양쪽 브랜치가
  // 동일한 정의를 각각 추가해 머지 시 중복 키가 될 뻔했다.
  gameEvents: (gameId: string) => [...v1Keys.game(gameId), 'events'] as const,
  fixtureLineup: (tournamentId: string, fixtureId: string) =>
    [...v1Keys.all, 'tournament-ops', tournamentId, 'fixtures', fixtureId, 'lineup'] as const,
  /** 보드 읽기(전 페이지·끝난 경기 목록)의 공통 접두사 — 한 번에 무효화할 때 쓴다. */
  tournamentOperationsBoardAll: (tournamentId: string) =>
    [...v1Keys.all, 'tournament-ops', tournamentId, 'operations'] as const,
  tournamentOperationsStaff: (tournamentId: string) =>
    [...v1Keys.all, 'tournament-ops', tournamentId, 'staff'] as const,
  /**
   * 스태프 배정 후보 검색. 검색어를 키에 포함해 타이핑마다 캐시가 갈리게 한다 —
   * 스태프 목록(tournamentOperationsStaff)의 하위 키로 두면 배정·해제 후의 목록
   * 무효화가 검색 결과까지 통째로 날려 버리므로 형제 키로 분리한다.
   */
  tournamentOperationsStaffCandidates: (tournamentId: string, query: string) =>
    [...v1Keys.all, 'tournament-ops', tournamentId, 'staff-candidates', query] as const,
  myTournamentStaffAssignments: () => [...v1Keys.all, 'me', 'tournament-staff'] as const,
  tournamentOperationsFields: (tournamentId: string) =>
    [...v1Keys.all, 'tournament-ops', tournamentId, 'fields'] as const,
  /** 내 스태프 배정(GET /tournament-ops/me/assignments) — identity 스코프라 `all` 접두사를 유지한다. */
  myTournamentOpsAssignments: () => [...v1Keys.all, 'tournament-ops', 'me', 'assignments'] as const,
};

/**
 * 리그 대진이 바뀔 때 함께 무효화할 키. 공개 `leagueMatch` 는 순위·선수 기록 하위 키를 prefix 로 포함하고,
 * `leagueMatches()` 는 칸 채우기로 바뀔 수 있는 리그 상태가 실린 공개 목록이다.
 * 경기 상세 페이지는 팀매치 상세(`teamMatchesAll`)와 리그 경기 기록(`leagueFixtureRecords`)을 읽는다 — 팀매치 id 를 모르므로 prefix 로 덮는다.
 */
export function leagueViewKeys(leagueId: string) {
  return [
    v1Keys.adminLeagueMatch(leagueId),
    v1Keys.adminLeagueMatchList(),
    v1Keys.leagueMatches(),
    v1Keys.leagueMatch(leagueId),
    v1Keys.tournament(leagueId),
    v1Keys.teamMatchesAll(),
    publicGameRecordsKeys.leagueFixtureRecords(leagueId),
  ];
}

// 로그인/회원가입 등 identity 전환 시 반드시 호출 — 캐시가 identity로 스코프되지 않아
// 이전 사용자 데이터(채팅방/알림 등)가 새 사용자에게 그대로 노출되는 것을 막는다.
export function clearV1IdentityCache(queryClient: QueryClient) {
  queryClient.removeQueries({ queryKey: v1Keys.all });
  // 보내는 중·전송 실패 말풍선도 이전 사용자 것이다 — 다음 계정이 그 글을 보거나 다시 보내면 안 된다.
  chatOutboxFor(queryClient).clear();
  // 방어적 이중 clear — shouldPersistQuery() 화이트리스트가 identity 스코프 데이터를
  // 애초에 persist 하지 않도록 설계돼 있지만(query-persist.ts 참고), 화이트리스트가
  // 실수로 잘못 넓어지는 미래 변경까지 대비해 저장된 스냅샷 자체를 통째로 지운다.
  // 이 한 줄이 없으면 removeQueries()는 **메모리** 캐시만 지우고, localStorage에
  // 남은 이전 계정의 persist 스냅샷은 다음 앱 기동 시 그대로 복원된다.
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(PERSIST_STORAGE_KEY);
    } catch {
      // Safari 프라이빗 모드 등 localStorage 접근 자체가 던질 수 있다 — 무시해도
      // 안전하다(메모리 캐시는 이미 지워졌고, persist 스냅샷은 원래도 identity
      // 스코프 데이터를 담지 않도록 설계돼 있다).
    }
  }
}
