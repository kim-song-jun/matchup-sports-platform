import type {
  PublicLeagueStandingRow,
  PublicScheduleCard,
  PublicScheduleEntry,
  PublicScheduleScorer,
  PublicTournamentScheduleResponse,
  PublicTournamentStandingRow,
} from '@/components/public-game-records/types';
import type { V1TournamentDetail, V1TournamentFixture, V1TournamentGroup } from '@/types/api';
import type { V1LeagueFixture } from '@/types/league-match';

/** 전광판 시험이 같이 쓰는 값. 한국 시각 2026-12-06 10:00 = UTC 01:00. */
export const SB_TODAY_KST = '2026-12-06';
const SB_TODAY_10_ISO = '2026-12-06T01:00:00.000Z';

export function makeEntry(overrides: Partial<PublicScheduleEntry> = {}): PublicScheduleEntry {
  return {
    fixtureId: 'fx-1',
    round: 'group',
    fixtureNumber: 1,
    legNumber: 1,
    groupId: 'group-a',
    groupName: 'A조',
    scheduledAt: SB_TODAY_10_ISO,
    venue: null,
    fieldId: 'field-a',
    fieldName: 'A구장',
    home: { registrationId: 'reg-home', teamId: 'team-home', teamName: '합정 FS' },
    away: { registrationId: 'reg-away', teamId: 'team-away', teamName: '연남 SC' },
    homeSlotLabel: null,
    awaySlotLabel: null,
    visibilityMode: 'live',
    status: 'live',
    resultState: 'pending',
    scoreStatus: 'live',
    score: { home: 0, away: 0, penalties: null },
    clock: { periodNumber: 1, elapsedMs: 60_000, isPaused: false },
    periodBreak: null,
    periodCount: 2,
    periodMinutes: [15, 15],
    scorers: [],
    cards: [],
    outcome: null,
    hasVideo: false,
    ...overrides,
  };
}

export function makeScorer(overrides: Partial<PublicScheduleScorer> = {}): PublicScheduleScorer {
  return { side: 'home', participantName: '김민수', jerseyNumber: 10, period: 1, clockMs: 12 * 60_000, ...overrides };
}

export function makeCard(overrides: Partial<PublicScheduleCard> = {}): PublicScheduleCard {
  return { side: 'home', cardColor: 'YELLOW', participantName: '박지훈', jerseyNumber: 7, period: 1, clockMs: 9 * 60_000, ...overrides };
}

export function makeSchedule(
  entries: readonly PublicScheduleEntry[],
  overrides: Partial<PublicTournamentScheduleResponse> = {},
): PublicTournamentScheduleResponse {
  return {
    tournamentId: 'tournament-1',
    tournamentTitle: '테스트 대회',
    bracketPublished: true,
    items: entries,
    unscheduled: [],
    standings: [],
    nextCursor: null,
    ...overrides,
  };
}

export function makeStanding(overrides: Partial<PublicTournamentStandingRow> = {}): PublicTournamentStandingRow {
  return {
    groupId: 'group-a',
    groupName: 'A조',
    registrationId: 'reg-1',
    teamId: 'team-1',
    teamName: '합정 FS',
    teamLogoUrl: null,
    position: 1,
    sharedRank: null,
    points: 0,
    wins: 0,
    draws: 0,
    losses: 0,
    goalsFor: 0,
    goalsAgainst: 0,
    ...overrides,
  };
}

export function makeGroup(overrides: Partial<V1TournamentGroup> = {}): V1TournamentGroup {
  return {
    id: 'group-a',
    name: 'A조',
    phase: 'group',
    sortOrder: 1,
    advanceCount: null,
    groupTeams: [],
    standings: [],
    qualification: null,
    ...overrides,
  };
}

/** 대회 상세 응답의 대진 한 칸(`V1TournamentDetail.fixtures[]`). */
export function makeDetailFixture(overrides: Partial<V1TournamentFixture> = {}): V1TournamentFixture {
  return {
    id: 'fx-1',
    groupId: 'group-qf',
    round: 'quarter',
    fixtureNumber: 1,
    legNumber: 1,
    scheduledAt: SB_TODAY_10_ISO,
    venue: null,
    status: 'scheduled',
    liveStatus: 'scheduled',
    homeRegistrationId: 'reg-home',
    homeTeamId: 'team-home',
    homeTeamName: '합정 FS',
    homeTeamLogoUrl: null,
    awayRegistrationId: 'reg-away',
    awayTeamId: 'team-away',
    awayTeamName: '연남 SC',
    awayTeamLogoUrl: null,
    homeSlotLabel: null,
    awaySlotLabel: null,
    result: null,
    videos: [],
    ...overrides,
  };
}

export function makeDetail(overrides: Partial<V1TournamentDetail> = {}): V1TournamentDetail {
  return {
    id: 'tournament-1',
    kind: 'regular_tournament',
    sportId: 'sport-futsal',
    sport: { code: 'futsal', name: '풋살' },
    title: '테스트 대회',
    status: 'in_progress',
    format: 'group_knockout',
    registrationDeadlineAt: null,
    rosterDeadlineAt: null,
    bracketPublishedAt: '2026-12-01T00:00:00.000Z',
    bracketPublishScheduledAt: null,
    scheduledAt: SB_TODAY_10_ISO,
    scheduledEndAt: null,
    venue: '망원 시민체육공원',
    region: { code: 'seoul-mapo', sidoName: '서울', sigunguName: '마포구' },
    latitude: null,
    longitude: null,
    coverImageUrl: null,
    teamCount: 8,
    minPlayers: 5,
    maxPlayers: 10,
    genderCategory: null,
    genderMinMale: null,
    genderMaxMale: null,
    genderMinFemale: null,
    genderMaxFemale: null,
    entryFee: 0,
    entryFeeConfigured: true,
    prizePool: null,
    prizeSummary: null,
    prizeBreakdown: null,
    promoHomeEnabled: false,
    promoHomeTitle: null,
    promoHomeSubtitle: null,
    promoHomeImageUrl: null,
    promoHomeBadgeText: null,
    promoHomeDateText: null,
    promoHomeTeamsText: null,
    promoHomeLocationText: null,
    promoHomePrizeText: null,
    promoHomePriority: 0,
    promoListEnabled: false,
    promoListTitle: null,
    promoListSubtitle: null,
    promoListImageUrl: null,
    promoListBadgeText: null,
    promoListDateText: null,
    promoListTeamsText: null,
    promoListLocationText: null,
    promoListPrizeText: null,
    promoListPriority: 0,
    campaignSlug: null,
    yellowAccumulationLimit: null,
    redCardSuspensionMatches: null,
    rulesText: null,
    refundPolicyText: null,
    confirmedCount: 8,
    participantTeams: [],
    pendingPaymentCount: 0,
    groups: [],
    fixtures: [],
    leagueFixtures: [],
    announcements: [],
    sponsors: [],
    reviews: [],
    reviewsTotalCount: 0,
    awards: [],
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
    ...overrides,
  };
}

// ── 정규 리그: 서버 `toLeagueScheduleRow`·`leagueSchedule` 모양 그대로 ──

const SB_LEAGUE_ID = 'league-1';

export function makeLeagueEntry(overrides: Partial<PublicScheduleEntry> = {}): PublicScheduleEntry {
  return makeEntry({
    fixtureId: 'lg-fx-1',
    round: '3주차',
    groupId: null,
    groupName: null,
    fieldId: 'field-mangwon',
    fieldName: '망원 풋살장',
    venue: '망원 풋살장',
    // 리그는 참가 등록이 없어 registrationId 자리에 팀 id 가 실린다.
    home: { registrationId: 'team-lg-home', teamId: 'team-lg-home', teamName: '합정 FS' },
    away: { registrationId: 'team-lg-away', teamId: 'team-lg-away', teamName: '연남 SC' },
    homeSlotLabel: null,
    awaySlotLabel: null,
    ...overrides,
  });
}

/** 리그 순위 행 — 한 묶음(`groupId` = 리그 id), `teamId` 만 있고 `registrationId` 는 없다. */
export function makeLeagueStanding(overrides: Partial<PublicLeagueStandingRow> = {}): PublicLeagueStandingRow {
  return {
    groupId: SB_LEAGUE_ID,
    groupName: '1부',
    teamId: 'team-lg-1',
    teamName: '합정 FS',
    teamLogoUrl: null,
    position: 1,
    sharedRank: null,
    points: 0,
    wins: 0,
    draws: 0,
    losses: 0,
    goalsFor: 0,
    goalsAgainst: 0,
    ...overrides,
  };
}

export function makeLeagueSchedule(
  entries: readonly PublicScheduleEntry[],
  standings: readonly PublicLeagueStandingRow[],
): PublicTournamentScheduleResponse {
  return makeSchedule(entries, {
    tournamentId: SB_LEAGUE_ID,
    tournamentTitle: '테스트 리그',
    bracketPublished: true,
    standings,
    unscheduled: [],
  });
}

function toLeagueFixture(entry: PublicScheduleEntry): V1LeagueFixture {
  return {
    teamMatchId: entry.fixtureId,
    title: entry.round,
    homeTeamId: entry.home?.teamId ?? null,
    awayTeamId: entry.away?.teamId ?? null,
    startAt: entry.scheduledAt ?? SB_TODAY_10_ISO,
    placeName: entry.venue ?? '',
    fieldId: entry.fieldId,
    status: entry.status === 'cancelled' ? 'cancelled' : 'matched',
    gameState: entry.status === 'live' ? 'LIVE' : entry.status === 'ended' ? 'ENDED' : entry.status === 'cancelled' ? 'CANCELLED' : 'SCHEDULED',
  };
}

/** `entries`(기본 경기 하나)에서 `leagueFixtures` 를 만든다. 넘긴 `leagueFixtures` 가 있으면 그것이 우선한다. */
export function makeLeagueDetail(
  overrides: Partial<V1TournamentDetail> & { entries?: readonly PublicScheduleEntry[] } = {},
): V1TournamentDetail {
  const { entries = [makeLeagueEntry()], ...detailOverrides } = overrides;
  return makeDetail({
    id: SB_LEAGUE_ID,
    kind: 'regular_league',
    title: '테스트 리그',
    status: 'in_progress',
    format: 'league',
    venue: null,
    groups: [],
    fixtures: [],
    leagueFixtures: entries.map(toLeagueFixture),
    ...detailOverrides,
  });
}
