import { foldEventTimeCorrectionsInMatchOrder, summarizeEventTimeCorrections } from '../core/event-time-corrections';
import { ConflictException, ForbiddenException, Injectable, InternalServerErrorException, NotFoundException } from '@nestjs/common';
import { resolveResultCardEvents } from '../core/result-card-events';
import type { Prisma, V1GameEventType, V1GameLineupState, V1GameResultRevisionState, V1GameState, V1TeamMatchStatus, V1TournamentGroupPhase, V1VisibilityMode } from '@prisma/client';
import type { GameScore } from '../games.types';
import { PrismaService } from '../../prisma/prisma.service';
import type { V1AuthUser } from '../../auth/v1-auth-user';
import { compareRosterOrder } from '../../common/roster-order';
import { isBracketPublished, shouldHideLeagueParticipants, shouldHideParticipantIdentity } from '../../tournaments/tournament-detail.presenter';
import type { GroupStandingSummary } from '../../tournaments/slots/group-rank-preview';
import { loadGroupStandingSummaries } from '../../tournaments/slots/load-group-rank-preview';
import {
  ALL_COMPETITION_KINDS,
  findPublicTournamentOnSurface,
  findTournamentOnSurface,
  TOURNAMENT_KINDS,
} from '../../tournaments/tournament-surface-lookup';
import { bucketLeagueFixtures } from '../../league-matches/league-standings-source';
import { calculateLeagueStandings } from '../../league-matches/league-standings';
import type { LeagueTieBreakCriterion } from '../../league-matches/league-standings';
// 골 이벤트 백필이 복원한 골의 "모르는 값" 판정 -- 대진표 쪽
// (`deriveTournamentFixtureOfficialGoals`)과 공개 기록 쪽이 같은 규칙을 써야 같은 골이
// 화면마다 다르게(0분 vs 표시 없음 / 전반 vs 기타) 보이지 않는다.
import {
  isMinuteUnknown,
  isPeriodUnknown,
  parseTournamentFixtureRevisionGoals,
} from '../../tournaments/tournament-fixture-official-result';
import {
  TournamentStaffAccessService,
  type TournamentStaffResource,
} from '../../tournaments/staff/tournament-staff-access.service';
import { decodeRecordCursor, encodeRecordCursor } from './public-cursor';
import { displayRevisionReason } from './revision-reason-display';
import { isParticipantPubliclyEligible, isRankedRecordHiddenByEligibility, loadParticipantConsentEligibility, type ParticipantConsentEligibility } from './public-consent';
import {
  resolveEndedPeriods,
  resolveLiveClock,
  resolvePeriodBreak,
  type PublicEndedPeriod,
  type PublicGameClock,
  type PublicPeriodBreak,
} from './public-clock';
import { tallyLiveScore } from './public-live-score';
import { resolveTeamFoulPeriod, tallyTeamFouls, teamFoulFromPeriod, type PublicTeamFouls } from './public-team-fouls';
import { resolveTeamFoulThreshold } from '../../tournaments/team-foul-threshold';
import { selectLineupParticipantsWithDraftFallback } from '../core/latest-lineup-participants';
import {
  resolvePublicScorePresentation,
  type PublicScoreValue,
} from './public-score-presentation';
import { isPublicLiveEnabled } from './public-live-flag';
import { parseScore } from './public-score-value';
import { effectivePublicVisibilityMode, isLineupPublished, publicFixtureStatus, resolveResultState } from './public-visibility';
import type { PublicTournamentScheduleQueryDto, TournamentRecordScopeQueryDto } from './dto/public-records-query.dto';
import {
  byUnknownLast,
  isTournamentParticipantNameGatingReverted,
  loadParticipantNameProfiles,
  parseCardColor,
  presentEventAssist,
  resolveParticipantDisplayName,
  resolveParticipantNameEligible,
  resolveParticipantProfileHref,
  type ParticipantNameProfileRow,
} from './participant-name-gating';
import {
  leagueFixtureListOrder,
  leagueFixtureListWhere,
  publicLeagueFixtureListWhere,
} from '../../league-matches/league-fixture-list-source';
import { excludeUnfilledSlotFixturesWhere } from '../../common/competition/unfilled-slot-gate';
import { LEAGUE_TIE_BREAK_ORDER } from '../../league-matches/league-tie-break';
import { leagueWeekCounter } from '../../league-matches/league-week-number';
import { SLOT_LABEL_SELECT, publicFixtureSideLabel } from '../../tournaments/slots/tournament-slot-label';
import { tournamentRoundLabel } from '../../tournaments/tournament-round-label';
import { PUBLIC_COMPETITION_STATUS_WHERE } from '../../tournaments/tournaments-read.query';
import { competitionStagePhase } from '../../tournaments/tournament-stage-rank';
import { extraPeriodMinutes, parseDrawDecider, parseLineupLimits, parseResultPolicy, regularPeriodCount, regularPeriodMinutes } from '../../tournaments/competition-config/competition-config.parse';
import { FORFEIT_REASON_MARKER, resolveIsForfeit } from '../../league-matches/league-forfeit-result';
import { PLACE_SELECT } from '../../places/place-select';
import { toPlaceView, type PlaceView } from '../../places/place-snapshot';

/**
 * A fixture/match this route never returns individually and never lists in
 * the schedule: the bracket has not been published yet, or the game's own
 * `V1GameVisibilityPolicy` resolves to `hidden`. Both collapse to the exact
 * same not-found response so a caller cannot distinguish "does not exist"
 * from "exists but hidden" -- the fail-closed default the todo requires.
 */
const NOT_FOUND = { code: 'TOURNAMENT_MATCH_NOT_FOUND', message: '경기 정보를 찾을 수 없어요.' } as const;
// 리그 대진 공개 기록(getLeagueFixtureRecord)의 404 — 위 NOT_FOUND 와 같은 fail-closed
// 원칙(존재하지 않는 것과 숨겨진 것을 구분해 주지 않는다)을 리그 도메인 코드로 낸다.
const LEAGUE_FIXTURE_NOT_FOUND = { code: 'LEAGUE_FIXTURE_NOT_FOUND', message: '경기 정보를 찾을 수 없어요.' } as const;

type PublicOutcomeRevision = { outcomeReason: string; outcomeNote: string | null; reason: string | null };

/**
 * 공개 응답의 몰수·중단 표시. 리그는 운영자가 쓴 사유 원문(`outcomeNote`)을 공개하지 않고
 * 몰수 판정은 `resolveIsForfeit`(컬럼 + 과거 reason 마커)를 따른다. 일정과 상세가 같은 함수를
 * 지나야 같은 경기가 두 화면에서 다른 사유를 내지 않는다.
 */
function presentPublicOutcome(
  revision: PublicOutcomeRevision,
  scope: 'tournament' | 'league',
): { reason: string; note: string | null } | null {
  if (scope === 'tournament') {
    return revision.outcomeReason !== 'NORMAL' ? { reason: revision.outcomeReason, note: revision.outcomeNote } : null;
  }
  if (revision.outcomeReason !== 'NORMAL') return { reason: revision.outcomeReason, note: null };
  return resolveIsForfeit(revision) ? { reason: 'FORFEIT', note: null } : null;
}

// 리그 도메인(league-match-public.service.ts)과 같은 상한 — 회고 STATS-1은 그 패턴의 복제다.
const PLAYER_RECORDS_LIMIT = 30;
// 어드민 추천 근거는 상위 후보만 필요하다 — 단 컷오프 지점의 동점자는 끊지 않는다(`takeTopWithTies`).
const ADMIN_PLAYER_RECORDS_LIMIT = 10;

/** 값 내림차순 배열의 앞 `limit`개 + 마지막 자리와 같은 값인 동점자 전원. */
function takeTopWithTies<T>(rows: T[], limit: number, valueOf: (row: T) => number): T[] {
  if (rows.length <= limit) return rows;
  const cutoffValue = valueOf(rows[limit - 1]);
  return rows.filter((row, index) => index < limit || valueOf(row) === cutoffValue);
}
type TournamentFixtureStatus = 'scheduled' | 'in_progress' | 'completed' | 'cancelled';

/**
 * 경기 상세 프로젝션이 게임(V1Game)에서 읽는 부분 — 대회 픽스처(getMatch)와 리그 대진
 * (getLeagueFixtureRecord)이 같은 셀렉트를 공유한다. 게임 엔진은 소스 종류
 * (TOURNAMENT_FIXTURE/TEAM_MATCH)와 무관하게 동일한 구조라, 여기서 갈리면 같은 골이
 * 화면마다 다르게 보인다.
 */
const GAME_MATCH_SELECT = {
  id: true,
  state: true,
  visibilityPolicy: { select: { mode: true, lineupAt: true } },
  sides: { select: { id: true, sideKey: true } },
  lineups: {
    select: { id: true, sideId: true, revision: true, state: true, invalidatedAt: true },
  },
  // `userId`는 표시 이름 해석(resolveParticipantDisplayName)이 V1UserProfile을
  // 조인하는 키다 -- 대회 등록 명단 연결용 신원(주석 위 V1GameParticipant.userId
  // 참고)과 동일한 컬럼을 재사용한다.
  participants: {
    select: {
      id: true,
      sideId: true,
      lineupId: true,
      userId: true,
      displayNameSnapshot: true,
      jerseyNumber: true,
      // [P1-d] `position` 은 더 이상 읽지 않는다 — 공개 응답에서 뺐으므로(D4) 여기서
      // 계속 select 하면 안 쓰는 값을 나르는 셈이고, 다음 사람이 "이미 있으니 써도
      // 되겠지" 하고 다시 노출시킬 여지를 남긴다.
    },
  },
  // Task 166: **확정 전(SUBMITTED) 점수**를 관전자에게 보여주려면 확정 포인터만으로는
  // 부족하다 — SUBMITTED 리비전에는 포인터가 없다. 최신 1건만 가져와 그 상태가
  // SUBMITTED 일 때 점수를 쓴다(`resolvePublicScorePresentation`).
  resultRevisions: {
    select: { state: true, score: true },
    orderBy: { revision: 'desc' },
    take: 1,
  },
  currentOfficialRevision: {
    // outcomeReason/outcomeNote — 몰수·중단으로 끝난 경기를 관전자 화면에서 정상 종료와
    // 구분해 보여주기 위한 것. 점수만 내보내면 "왜 그 점수인지"가 공개 기록 어디에도
    // 없어서, 1차 대회에서 문제가 됐던 그 상태가 그대로 남는다.
    select: {
      state: true,
      supersedesId: true,
      officialAt: true,
      score: true,
      goalEvents: true,
      resultParticipants: { select: { participantId: true, sideId: true, cards: true } },
      mvpParticipantId: true,
      outcomeReason: true,
      outcomeNote: true,
      // 리그 몰수(getLeagueFixtureRecord) 전용 — `[LEAGUE_FORFEIT]` 마커 감지에만
      // 쓴다(값 자체를 응답에 그대로 내보내지 않는다). getMatch(대회 경로)는 이 필드를
      // 읽지 않는다 — outcomeReason/outcomeNote 만으로 충분하다(L-F-forfeit-public-exposure).
      reason: true,
    },
  },
  // Lane 1 addition -- see GAME_MATCH_SELECT above.
  // `endedAt`은 끝난 피리어드의 실제 진행 시간(`endedPeriods`) 산출용이다.
  periods: { select: { number: true, state: true, startedAt: true, endedAt: true, pausedTotalMs: true, pausedAt: true } },
  // 정규 피리어드 수(`periodCount`) 산출용 — 연장은 `V1GamePeriod` 행이라 행 수로는 셀 수 없다.
  // `lineup`은 교체 방식(`substitutionMode`) 산출용이다.
  // `result` 는 승부를 가리는 경기의 연장·승부차기 안내(`decider`) 산출용이다.
  // `sportCode` 는 풋살 연장의 팀 파울 누적 판정용이다.
  competitionConfig: { select: { sportCode: true, periods: true, lineup: true, result: true } },
} satisfies Prisma.V1GameSelect;

type GameMatchRow = Prisma.V1GameGetPayload<{ select: typeof GAME_MATCH_SELECT }>;

const CANONICAL_SCHEDULE_SELECT = {
  teamMatchId: true,
  tournamentId: true,
  groupId: true,
  round: true,
  fixtureNumber: true,
  legNumber: true,
  homeRegistrationId: true,
  awayRegistrationId: true,
  displayTitle: true,
  homeDisplayLabel: true,
  awayDisplayLabel: true,
  advancementTargets: {
    where: { source: { teamMatch: { deletedAt: null } } },
    select: { targetSide: true, sourceOutcome: true, source: { select: { round: true, fixtureNumber: true } } },
  },
  group: { select: { name: true, phase: true } },
  homeRegistration: { select: { team: { select: { id: true, name: true } } } },
  awayRegistration: { select: { team: { select: { id: true, name: true } } } },
  teamMatch: {
    select: {
      startAt: true,
      ...PLACE_SELECT,
      status: true,
      fieldId: true,
      homeSlot: { select: SLOT_LABEL_SELECT },
      awaySlot: { select: SLOT_LABEL_SELECT },
      field: { select: { id: true, name: true } },
      videos: { select: { id: true } },
      game: { select: GAME_MATCH_SELECT },
    },
  },
} satisfies Prisma.V1TournamentMatchDetailsSelect;

type CanonicalScheduleRow = Prisma.V1TournamentMatchDetailsGetPayload<{ select: typeof CANONICAL_SCHEDULE_SELECT }>;

/**
 * Everything getSchedule needs to filter, order, cursor and staff-scope every fixture.
 * The heavy CANONICAL_SCHEDULE_SELECT is then read only for the page's ids.
 */
const SCHEDULE_INDEX_SELECT = {
  teamMatchId: true,
  groupId: true,
  round: true,
  fixtureNumber: true,
  legNumber: true,
  teamMatch: {
    select: {
      startAt: true,
      // field.id, not fieldId: the composite (tournamentId, fieldId) relation can be null while fieldId is set.
      field: { select: { id: true } },
      game: { select: { visibilityPolicy: { select: { mode: true } } } },
    },
  },
} satisfies Prisma.V1TournamentMatchDetailsSelect;

type ScheduleIndexRow = {
  id: string;
  round: string;
  fixtureNumber: number;
  legNumber: number;
  groupId: string | null;
  scheduledAt: Date | null;
  fieldId: string | null;
  visibilityMode: V1VisibilityMode;
};

function presentScheduleIndex(
  row: Prisma.V1TournamentMatchDetailsGetPayload<{ select: typeof SCHEDULE_INDEX_SELECT }>,
): ScheduleIndexRow {
  return {
    id: row.teamMatchId,
    round: row.round,
    fixtureNumber: row.fixtureNumber,
    legNumber: row.legNumber,
    groupId: row.groupId,
    scheduledAt: row.teamMatch.startAt,
    fieldId: row.teamMatch.field?.id ?? null,
    visibilityMode: row.teamMatch.game?.visibilityPolicy?.mode ?? 'HIDDEN',
  };
}

/**
 * Normalized schedule row consumed by the public presenter. This is deliberately
 * independent of the retired V1TournamentFixture Prisma payload: tournament
 * schedules are read from MatchDetails → TeamMatch → Game only.
 */
type FixtureScheduleRow = {
  id: string;
  round: string;
  fixtureNumber: number;
  legNumber: number;
  groupId: string | null;
  scheduledAt: Date | null;
  venue: string | null;
  place: PlaceView | null;
  status: TournamentFixtureStatus;
  homeRegistrationId: string | null;
  awayRegistrationId: string | null;
  homeRegistration: CanonicalScheduleRow['homeRegistration'];
  awayRegistration: CanonicalScheduleRow['awayRegistration'];
  group: CanonicalScheduleRow['group'];
  field: CanonicalScheduleRow['teamMatch']['field'];
  displayTitle?: string | null;
  homeDisplayLabel: string | null;
  awayDisplayLabel: string | null;
  homeSourceLabel: string | null;
  awaySourceLabel: string | null;
  homeSlot: CanonicalScheduleRow['teamMatch']['homeSlot'];
  awaySlot: CanonicalScheduleRow['teamMatch']['awaySlot'];
  videos: CanonicalScheduleRow['teamMatch']['videos'];
  game: CanonicalScheduleRow['teamMatch']['game'];
};

function presentCanonicalSchedule(row: CanonicalScheduleRow): FixtureScheduleRow {
  // Resolve from persisted edges, not the filtered/page-sized list: the source
  // can be unscheduled or outside the current round, group, or cursor page.
  const sourceLabel = (side: 'HOME' | 'AWAY'): string | null => {
    const edge = row.advancementTargets?.find((source) => source.targetSide === side);
    return edge
      ? `${tournamentRoundLabel(edge.source.round)} ${edge.source.fixtureNumber}경기 ${edge.sourceOutcome === 'LOSER' ? '패자' : '승자'}`
      : null;
  };
  return {
    id: row.teamMatchId,
    round: row.round,
    fixtureNumber: row.fixtureNumber,
    legNumber: row.legNumber,
    groupId: row.groupId,
    scheduledAt: row.teamMatch.startAt,
    venue: row.teamMatch.field?.name ?? toPlaceView(row.teamMatch)?.name ?? null,
    place: toPlaceView(row.teamMatch),
    status: canonicalFixtureStatus(row.teamMatch.status),
    homeRegistrationId: row.homeRegistrationId,
    awayRegistrationId: row.awayRegistrationId,
    homeRegistration: row.homeRegistration,
    awayRegistration: row.awayRegistration,
    group: row.group,
    field: row.teamMatch.field,
    displayTitle: row.displayTitle ?? null,
    homeDisplayLabel: row.homeDisplayLabel,
    awayDisplayLabel: row.awayDisplayLabel,
    homeSourceLabel: sourceLabel('HOME'),
    awaySourceLabel: sourceLabel('AWAY'),
    homeSlot: row.teamMatch.homeSlot,
    awaySlot: row.teamMatch.awaySlot,
    videos: row.teamMatch.videos,
    game: row.teamMatch.game,
  };
}

type PublicFixtureMatchRow = {
  displayTitle?: string | null;
  id: string;
  tournamentId: string;
  round: string;
  fixtureNumber: number;
  legNumber: number;
  groupId: string | null;
  scheduledAt: Date | null;
  venue: string | null;
  place: PlaceView | null;
  status: TournamentFixtureStatus;
  homeRegistrationId: string | null;
  awayRegistrationId: string | null;
  homeRegistration: { team: { id: string; name: string } } | null;
  awayRegistration: { team: { id: string; name: string } } | null;
  group: { name: string; phase: string } | null;
  fieldId: string | null;
  field: { name: string } | null;
  videos: Array<{ id: string; title: string | null; url: string }>;
  game: GameMatchRow | null;
};

type FixtureMatchRow = PublicFixtureMatchRow;

const CANONICAL_MATCH_SELECT = {
  displayTitle: true,
  teamMatchId: true,
  tournamentId: true,
  groupId: true,
  round: true,
  fixtureNumber: true,
  legNumber: true,
  homeRegistrationId: true,
  awayRegistrationId: true,
  group: { select: { name: true, phase: true } },
  homeRegistration: { select: { team: { select: { id: true, name: true } } } },
  awayRegistration: { select: { team: { select: { id: true, name: true } } } },
  teamMatch: {
    select: {
      startAt: true,
      ...PLACE_SELECT,
      status: true,
      fieldId: true,
      field: { select: { name: true } },
      videos: { select: { id: true, title: true, url: true }, orderBy: { sortOrder: 'asc' } },
      game: { select: GAME_MATCH_SELECT },
    },
  },
} satisfies Prisma.V1TournamentMatchDetailsSelect;

type CanonicalMatchRow = Prisma.V1TournamentMatchDetailsGetPayload<{ select: typeof CANONICAL_MATCH_SELECT }>;

function canonicalFixtureStatus(status: V1TeamMatchStatus): TournamentFixtureStatus {
  switch (status) {
    case 'completed':
      return 'completed';
    case 'cancelled':
    case 'archived':
      return 'cancelled';
    default:
      return 'scheduled';
  }
}

function presentCanonicalMatch(row: CanonicalMatchRow): FixtureMatchRow {
  return {
    displayTitle: row.displayTitle ?? null,
    id: row.teamMatchId,
    tournamentId: row.tournamentId,
    round: row.round,
    fixtureNumber: row.fixtureNumber,
    legNumber: row.legNumber,
    groupId: row.groupId,
    scheduledAt: row.teamMatch.startAt,
    venue: toPlaceView(row.teamMatch)?.name ?? null,
    place: toPlaceView(row.teamMatch),
    status: canonicalFixtureStatus(row.teamMatch.status),
    homeRegistrationId: row.homeRegistrationId,
    awayRegistrationId: row.awayRegistrationId,
    homeRegistration: row.homeRegistration,
    awayRegistration: row.awayRegistration,
    group: row.group,
    fieldId: row.teamMatch.fieldId,
    field: row.teamMatch.field,
    videos: row.teamMatch.videos,
    game: row.teamMatch.game,
  };
}

type EffectiveMode = 'status_only' | 'live' | 'official_only';

/**
 * 일정 카드 요약에 실리는 한 건의 경기 이벤트 -- 골이거나 카드(경고/퇴장)다.
 * `loadScheduleEvents`가 DB 행에서 만들고 `presentScheduleEntry`가 동의(consent)
 * 게이팅을 거쳐 `scorers`/`cards` 두 배열로 갈라 응답에 싣는다. 이름/등번호가
 * 아직 붙어 있지 않은 중간 형태라 `participantId`만 들고 있다.
 */
type ScheduleEventRow = {
  type: 'GOAL' | 'OWN_GOAL' | 'CARD';
  cardColor: 'YELLOW' | 'RED' | null;
  side: 'home' | 'away';
  participantId: string | null;
  playerNameSnapshot: string | null;
  period: number | null;
  clockMs: number | null;
};

// `byUnknownLast`(period/clockMs unknown-last 정렬)는 이제 `./participant-name-gating`가
// 소유한다 -- 백필이 만든 "모른다"는 값을 뒤로 보내는 규칙은 팀 전적의 이벤트 요약도
// 그대로 필요해서 공유 파일로 옮겼다(위 import 참고).

/** 파울 기록에 붙은 페널티킥 시도. 페널티킥이 아닌 파울(과 다른 사건)은 null. */
function penaltyKickOf(payload: Prisma.JsonValue): { kickerParticipantId: string | null; scored: boolean } | null {
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload) || payload.penaltyKick !== true) return null;
  if (typeof payload.scored !== 'boolean') return null;
  return { kickerParticipantId: typeof payload.kickerParticipantId === 'string' ? payload.kickerParticipantId : null, scored: payload.scored };
}

/** 페널티킥으로 넣은 골 — 골 기록의 `payload.penaltyKick`. */
function isPenaltyKickGoal(payload: Prisma.JsonValue): boolean {
  return payload !== null && typeof payload === 'object' && !Array.isArray(payload) && payload.penaltyKick === true;
}

function outParticipantIdOf(payload: Prisma.JsonValue): string | null {
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) return null;
  return typeof payload.outParticipantId === 'string' ? payload.outParticipantId : null;
}

@Injectable()
export class PublicTournamentRecordsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: TournamentStaffAccessService,
  ) {}

  /**
   * 회고 STATS-1: 대회 단위 개인 득점·도움 랭킹. 리그의
   * `league-match-public.service.ts#playerRecords`를 대회 도메인으로 복제한 것 —
   * 공식 리비전의 `V1GameResultParticipant` 집계, 공개동의 게이팅
   * (`isParticipantPubliclyEligible`), 0 기록 제외, 내림차순 LIMIT까지 같은 규칙이다.
   * 다른 점 두 가지만 기록한다:
   * - 대진 미공개(`isBracketPublished` false)면 목록을 비워 내린다 — 이 컨트롤러의
   *   다른 라우트들이 미공개 대진을 숨기는 정책과 같은 축.
   * - 랭킹 행은 정의상 전원이 동의+계정 연결이므로 `profileHref`를 함께 내린다
   *   (#707/#714에서 확립한 "열어도 되는지는 서버가 판단해 내린다" 관례).
   * 몰수·중단 경기는 별도 제외하지 않는다: 운영자가 스코어만 입력한 경기는
   * 참가자 스탯 행 자체가 없어 자연히 집계되지 않는다.
   */
  async getPlayerRecords(tournamentId: string, scope: TournamentRecordScopeQueryDto = {}) {
    const tournament = await findPublicTournamentOnSurface(this.prisma, TOURNAMENT_KINDS, {
      where: { id: tournamentId },
      select: { id: true, bracketPublishedAt: true, bracketPublishScheduledAt: true },
    });
    if (tournament === null) {
      throw new NotFoundException(NOT_FOUND);
    }

    const empty = { tournamentId: tournament.id, goals: [], assists: [], hiddenByEligibility: false };
    if (!isBracketPublished(tournament.bracketPublishedAt, tournament.bracketPublishScheduledAt)) {
      return empty;
    }
    await this.assertCanonicalRecordsReady(tournamentId);

    const publicLiveEnabled = await isPublicLiveEnabled(this.prisma);
    const games = await this.prisma.v1Game.findMany({
      where: {
        currentOfficialRevisionId: { not: null },
        sourceType: 'TEAM_MATCH',
        teamMatch: {
          tournamentId,
          leagueId: null,
          deletedAt: null,
          tournamentDetails: { is: { tournamentId, ...(scope.stageKey || scope.poolKey ? { group: { is: { ...(scope.stageKey ? { stageKey: scope.stageKey } : {}), ...(scope.poolKey ? { poolKey: scope.poolKey } : {}) } } } : {}) } },
        },
      },
      select: { currentOfficialRevisionId: true, visibilityPolicy: { select: { mode: true } } },
    });
    // Lane 가시성 정책을 그대로 적용한다(리뷰 지적) — hidden 경기는 존재 자체가
    // 비공개(fail-closed: 정책 row 없음 = HIDDEN)이고, status_only는 점수도
    // 가리는 모드다(getMatch/presentScheduleEntry의 `mode === 'status_only'
    // ? null` 참조). 어느 쪽이든 그 경기의 득점·도움이 공개 랭킹에 실리면
    // 숨긴 결과가 간접 노출된다.
    const revisionIds = games
      .filter((game) => {
        const mode = effectivePublicVisibilityMode(game.visibilityPolicy?.mode ?? 'HIDDEN', publicLiveEnabled);
        return mode !== 'hidden' && mode !== 'status_only';
      })
      .map((game) => game.currentOfficialRevisionId)
      .filter((id): id is string => id !== null);
    if (revisionIds.length === 0) return empty;

    const allParticipantRows = await this.prisma.v1GameResultParticipant.findMany({
      where: { resultRevisionId: { in: revisionIds } },
      select: {
        participantId: true,
        goals: true,
        assists: true,
        resultRevision: { select: { officialAt: true } },
      },
    });
    // 0골·0도움 행은 최종 응답에서 전부 걸러진다 — 동의 3쿼리·프로필 조회 대상에
    // 넣을 이유가 없다(리뷰 지적). 합산에 0을 더하는 행이라 결과도 동일하다.
    const participantRows = allParticipantRows.filter((row) => row.goals > 0 || row.assists > 0);

    const eligibility = await loadParticipantConsentEligibility(
      this.prisma,
      participantRows.map((row) => row.participantId),
    );
    const totalsByUserId = new Map<string, { goals: number; assists: number }>();
    const profileHrefByUserId = new Map<string, string>();
    let hiddenByEligibility = false;
    for (const row of participantRows) {
      const eligibilityRow = eligibility.get(row.participantId);
      // officialAt null(공식 확정 안 됨)은 동의 판정과 무관한 별개 게이트 — 리그와 동일.
      if (row.resultRevision.officialAt === null) continue;
      if (eligibilityRow === undefined || !isParticipantPubliclyEligible(eligibilityRow)) {
        if (isRankedRecordHiddenByEligibility(row, eligibilityRow)) hiddenByEligibility = true;
        continue;
      }
      const userId = eligibilityRow.linkedUserId!;
      // href는 lane 단일 소스 헬퍼로 생성한다 — 여기서 문자열을 직접 만들면
      // 동의 게이팅·인코딩 규칙이 두 곳으로 갈라진다(리뷰 지적). 이 지점은
      // eligibility를 이미 통과했으므로 반환은 항상 non-null이다.
      profileHrefByUserId.set(userId, resolveParticipantProfileHref(userId, eligibilityRow)!);
      const current = totalsByUserId.get(userId) ?? { goals: 0, assists: 0 };
      current.goals += row.goals;
      current.assists += row.assists;
      totalsByUserId.set(userId, current);
    }

    const userIds = [...totalsByUserId.keys()];
    const users = userIds.length === 0
      ? []
      : await this.prisma.v1User.findMany({
          where: { id: { in: userIds } },
          select: { id: true, profile: { select: { nickname: true, displayName: true, deletedAt: true } } },
        });
    // 탈퇴 처리(admin.service.ts)는 nickname을 `deleted_<8자>` 내부 식별자로 덮고
    // displayName에만 '탈퇴 회원'을 남긴다 — nickname만 쓰면 공개 응답에 식별자가
    // 그대로 노출된다. resolveParticipantDisplayName(participant-name-gating.ts)의
    // 탈퇴 방어와 같은 규칙이다(실명 공개 규칙은 랭킹 표면에 적용하지 않는다 —
    // 리그 랭킹도 nickname 표면이다).
    const nicknameByUserId = new Map(users.map((user) => [
      user.id,
      user.profile === null
        ? null
        : user.profile.deletedAt !== null
          ? user.profile.displayName ?? user.profile.nickname ?? null
          : user.profile.nickname ?? null,
    ]));

    const rows = userIds.map((userId) => ({
      userId,
      nickname: nicknameByUserId.get(userId) ?? null,
      profileHref: profileHrefByUserId.get(userId)!,
      ...totalsByUserId.get(userId)!,
    }));
    return {
      tournamentId: tournament.id,
      goals: rows.filter((row) => row.goals > 0).sort((a, b) => b.goals - a.goals).slice(0, PLAYER_RECORDS_LIMIT),
      assists: rows.filter((row) => row.assists > 0).sort((a, b) => b.assists - a.assists).slice(0, PLAYER_RECORDS_LIMIT),
      hiddenByEligibility,
    };
  }

  /**
   * 회고 STATS-3: 수상 추천 근거용 **어드민 비게이팅** 랭킹. 위 공개 랭킹과 같은
   * 집계(공식 리비전의 V1GameResultParticipant)를 쓰되 공개동의 게이팅을 걸지
   * 않는다 — 동의 게이팅된 공개 랭킹으로 수상자를 고르면 미동의 1위가 조용히
   * 빠져 **틀린 추천**이 되기 때문이다(2026-08-25 A안 확정). 컨트롤러
   * (`AdminTournamentPlayerRecordsController`)가 활성 어드민만 통과시킨다.
   *
   * 공개 랭킹과 달리 **가시성 정책(hidden·status_only) 필터도 걸지 않는다** —
   * 숨김은 관중에 대한 정책이지 운영자에 대한 정책이 아니고, 수상 판단은 실제로
   * 치러진 모든 공식 결과를 근거로 해야 한다.
   *
   * 집계 키: 참가자의 `userId`가 있으면 사용자 단위(경기 간 합산), 없으면
   * 대회 안 정규화 이름 단위 — 계정 미연결 참가자는 이름 스냅샷 외에 게임 간
   * 동일인 판단 근거가 없다(어드민 통계 탭이 이미 같은 폴백을 쓴다). 이름·팀은
   * 마지막으로 본 스냅샷을 쓴다.
   */
  async getPlayerRecordsForAdmin(tournamentId: string, scope: TournamentRecordScopeQueryDto = {}) {
    // 없는 대회 id에 빈 200을 주면 클라이언트 오배선이 "데이터 없음"으로 위장된다
    // (리뷰 지적) — 공개 라우트와 달리 어드민 표면이라 명시적 코드를 쓴다.
    const tournament = await findTournamentOnSurface(this.prisma, TOURNAMENT_KINDS, {
      where: { id: tournamentId },
      select: { id: true },
    });
    if (tournament === null) {
      throw new NotFoundException({ code: 'TOURNAMENT_NOT_FOUND', message: '대회를 찾을 수 없어요.' });
    }
    const empty = { tournamentId, goals: [], assists: [] };
    await this.assertCanonicalRecordsReady(tournamentId);
    const games = await this.prisma.v1Game.findMany({
      where: {
        currentOfficialRevisionId: { not: null },
        sourceType: 'TEAM_MATCH',
        teamMatch: {
          tournamentId,
          leagueId: null,
          deletedAt: null,
          tournamentDetails: { is: { tournamentId, ...(scope.stageKey || scope.poolKey ? { group: { is: { ...(scope.stageKey ? { stageKey: scope.stageKey } : {}), ...(scope.poolKey ? { poolKey: scope.poolKey } : {}) } } } : {}) } },
        },
      },
      select: { currentOfficialRevisionId: true },
    });
    const revisionIds = games
      .map((game) => game.currentOfficialRevisionId)
      .filter((id): id is string => id !== null);
    if (revisionIds.length === 0) return empty;

    const participantRows = await this.prisma.v1GameResultParticipant.findMany({
      where: { resultRevisionId: { in: revisionIds } },
      select: {
        participantId: true,
        goals: true,
        assists: true,
        resultRevision: { select: { officialAt: true } },
      },
    });
    // 0골·0도움 행은 응답에서 전부 걸러진다 — 공개 랭킹과 같은 사전 필터(비용 패리티).
    // "마지막 스냅샷" 갱신이 결정적이 되도록 officialAt(동률이면 participantId)로
    // 정렬한다 — findMany 순서는 무보장이라 그대로 두면 name/team이 실행마다
    // 흔들릴 수 있다(리뷰 지적).
    const officialRows = participantRows
      .filter((row) => row.resultRevision.officialAt !== null && (row.goals > 0 || row.assists > 0))
      .sort(
        (a, b) =>
          a.resultRevision.officialAt!.getTime() - b.resultRevision.officialAt!.getTime() ||
          a.participantId.localeCompare(b.participantId),
      );
    if (officialRows.length === 0) return empty;

    const participants = await this.prisma.v1GameParticipant.findMany({
      where: { id: { in: officialRows.map((row) => row.participantId) } },
      select: { id: true, userId: true, displayNameSnapshot: true, sideId: true },
    });
    const participantById = new Map(participants.map((participant) => [participant.id, participant]));
    const sideIds = [...new Set(participants.map((participant) => participant.sideId))];
    const sides = sideIds.length === 0
      ? []
      : await this.prisma.v1GameSide.findMany({
          where: { id: { in: sideIds } },
          select: { id: true, teamId: true },
        });
    const teamIdBySideId = new Map(sides.map((side) => [side.id, side.teamId]));
    const teamIds = [...new Set(sides.map((side) => side.teamId).filter((id): id is string => id !== null))];
    const teams = teamIds.length === 0
      ? []
      : await this.prisma.v1Team.findMany({ where: { id: { in: teamIds } }, select: { id: true, name: true } });
    const teamNameById = new Map(teams.map((team) => [team.id, team.name]));

    type AdminRecordRow = {
      userId: string | null;
      name: string;
      teamName: string | null;
      goals: number;
      assists: number;
    };
    const totalsByKey = new Map<string, AdminRecordRow>();
    for (const row of officialRows) {
      const participant = participantById.get(row.participantId);
      if (participant === undefined) continue;
      const key = participant.userId !== null
        ? `user:${participant.userId}`
        : `named:${participant.displayNameSnapshot.trim().normalize('NFKC').toLocaleLowerCase('ko-KR')}`;
      const teamId = teamIdBySideId.get(participant.sideId) ?? null;
      const teamName = teamId !== null ? teamNameById.get(teamId) ?? null : null;
      const current = totalsByKey.get(key) ?? {
        userId: participant.userId,
        name: participant.displayNameSnapshot,
        teamName,
        goals: 0,
        assists: 0,
      };
      current.goals += row.goals;
      current.assists += row.assists;
      // 마지막으로 본 스냅샷으로 갱신 — 개명·이적 시 최신 표기를 따른다.
      // teamName도 이름과 똑같이 무조건 대입한다: null 가드를 두면 "마지막
      // 스냅샷이 무팀"인 사실이 이전 팀명으로 가려진다(리뷰 지적).
      current.name = participant.displayNameSnapshot;
      current.teamName = teamName;
      totalsByKey.set(key, current);
    }

    const rows = [...totalsByKey.values()];
    return {
      tournamentId,
      goals: takeTopWithTies(
        rows.filter((row) => row.goals > 0).sort((a, b) => b.goals - a.goals),
        ADMIN_PLAYER_RECORDS_LIMIT,
        (row) => row.goals,
      ),
      assists: takeTopWithTies(
        rows.filter((row) => row.assists > 0).sort((a, b) => b.assists - a.assists),
        ADMIN_PLAYER_RECORDS_LIMIT,
        (row) => row.assists,
      ),
    };
  }

  private async assertCanonicalRecordsReady(tournamentId: string): Promise<void> {
    const unreadyTeamMatch = await this.prisma.v1TeamMatch.findFirst({
      where: {
        tournamentId,
        leagueId: null,
        deletedAt: null,
        OR: [
          { game: { is: null } },
          { game: { is: { sourceType: { not: 'TEAM_MATCH' } } } },
          { tournamentDetails: { is: null } },
          { tournamentDetails: { is: { tournamentId: { not: tournamentId } } } },
        ],
      },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    if (unreadyTeamMatch !== null) {
      throw new ConflictException({
        code: 'TOURNAMENT_MATCH_GAME_MISSING',
        message: '이 대회의 정본 경기 상세 정보를 확인할 수 없어요.',
        details: { teamMatchIds: [unreadyTeamMatch.id] },
      });
    }
  }

  async getSchedule(tournamentId: string, query: PublicTournamentScheduleQueryDto, user?: V1AuthUser) {
    const tournament = await findPublicTournamentOnSurface(this.prisma, ALL_COMPETITION_KINDS, {
      where: {
        id: tournamentId,
        deletedAt: null,
        AND: [PUBLIC_COMPETITION_STATUS_WHERE],
      },
      select: {
        id: true,
        title: true,
        kind: true,
        format: true,
        status: true,
        bracketPublishedAt: true,
        bracketPublishScheduledAt: true,
        showTeamFouls: true,
        teamFoulThreshold: true,
      },
    });
    if (tournament === null) {
      throw new NotFoundException(NOT_FOUND);
    }

    const staffBypass = await this.resolveTournamentStaffBypass(user, tournamentId);
    const hideIdentity = tournament.kind === 'regular_league'
      ? shouldHideLeagueParticipants(tournament.status, staffBypass)
      : shouldHideParticipantIdentity(tournament.status, staffBypass);

    // 거울 행(정규 리그 시즌)은 대회 축 대진(`V1TournamentFixture`)이 **하나도 없다** -- 그
    // 행을 만드는 코드가 전부 `TOURNAMENT_KINDS` 게이트 뒤에 있기 때문이다. 그래서 예전엔
    // 이 조회가 리그를 404 로 막았고, 그 404 하나 때문에 `/tournaments/:id/schedule` 과
    // `/tournaments/:id/bracket` 이 **함께** 죽어 있었다(두 화면이 같은 `ScheduleContent` +
    // `usePublicTournamentSchedule` 을 쓴다).
    //
    // `getOverallStandings` 가 먼저 같은 모양으로 갈렸다 -- 종류로 갈라 **리그 축에서 계산해
    // 대회 축 응답 모양으로** 돌려준다. 여기도 그 패턴을 그대로 따른다.
    //
    // ⚠️ `isLeagueCompetition` 을 쓰지 않는다. 그 헬퍼는 `format === 'league'` 인 **리그 방식
    // 대회**도 true 로 주는데(alpha 실측 62건 중 7건) 그건 진짜 대회고 대회 축 대진을 갖고
    // 있어 기존 경로가 정상 동작한다. 여기서 묻는 것은 *"무엇인가"* 이므로 `kind` 만 본다.
    if (tournament.kind === 'regular_league') {
      return this.leagueSchedule(
        tournament.id,
        tournament.title,
        query,
        hideIdentity,
        tournament.showTeamFouls,
        tournament.teamFoulThreshold,
      );
    }
    const bracketPublished = isBracketPublished(tournament.bracketPublishedAt, tournament.bracketPublishScheduledAt);
    if (!bracketPublished) {
      return {
        tournamentId: tournament.id,
        tournamentTitle: tournament.title,
        bracketPublished: false,
        serverNowMs: Date.now(),
        items: [],
        unscheduled: [],
        standings: [],
        nextCursor: null,
      };
    }

    // 참가팀 공개 정책 통일(fix/v1-publish) -- 모집 중(open)에는 이 대회의 조 편성/
    // 일정 안 팀명도 participantTeams·TournamentsReadService의 groups/fixtures와
    // 동일한 조건으로 가린다("조별일정은 왜 그대로 보이나"가 이 정책 통일의 발단).
    // 이 조회는 특정 fixture 하나가 아니라 대회 전체 일정을 한 번에 내려주므로,
    // 스태프 우회는 fixture/field 단위가 아니라 대회 전체 단위(`{ tournamentId }`)로
    // 판정한다 -- TournamentsReadService.get()과 동일한 스코프 선택.
    const publicLiveEnabled = await isPublicLiveEnabled(this.prisma);
    const limit = query.limit ?? 20;
    const cursor = decodeRecordCursor(query.cursor);

    const scheduleWhere = {
      tournamentId,
      teamMatch: { deletedAt: null, game: { sourceType: 'TEAM_MATCH' } },
    } satisfies Prisma.V1TournamentMatchDetailsWhereInput;
    const indexRows = await this.prisma.v1TournamentMatchDetails.findMany({
      where: scheduleWhere,
      select: SCHEDULE_INDEX_SELECT,
    });
    const allRows = indexRows.map((row) => presentScheduleIndex(row)).filter((row) =>
      (!query.round || row.round === query.round) &&
      (!query.groupId || row.groupId === query.groupId),
    ).filter((row) => effectivePublicVisibilityMode(row.visibilityMode, publicLiveEnabled) !== 'hidden');
    const cursorDate = cursor === null ? null : new Date(cursor.key);
    const scheduledRows = allRows
      .filter((row) => row.scheduledAt !== null)
      .filter((row) =>
        cursorDate === null ||
        row.scheduledAt!.getTime() > cursorDate.getTime() ||
        (row.scheduledAt!.getTime() === cursorDate.getTime() && row.id > cursor!.id),
      )
      .sort((left, right) =>
        left.scheduledAt!.getTime() - right.scheduledAt!.getTime() || left.id.localeCompare(right.id),
      );
    const hasMore = scheduledRows.length > limit;
    const pageIndex = scheduledRows.slice(0, limit);
    const unscheduledIndex = allRows
      .filter((row) => row.scheduledAt === null)
      .sort((left, right) =>
        left.round.localeCompare(right.round) ||
        left.fixtureNumber - right.fixtureNumber ||
        left.legNumber - right.legNumber ||
        left.id.localeCompare(right.id),
      );

    const heavyIds = [...pageIndex, ...unscheduledIndex].map((row) => row.id);
    const [canonicalRows, scopedIdentityFixtureIds] = await Promise.all([
      heavyIds.length === 0
        ? Promise.resolve([])
        : this.prisma.v1TournamentMatchDetails.findMany({
            where: { ...scheduleWhere, teamMatchId: { in: heavyIds } },
            select: CANONICAL_SCHEDULE_SELECT,
          }),
      // A field operator is intentionally denied the tournament-wide staff bypass above, but
      // still needs the names for the exact matches in their field/fixture scope. Resolve that
      // narrower permission per canonical row so the schedule cannot disclose other fixtures.
      this.resolveTournamentFixtureBypassIds(user, tournamentId, allRows, hideIdentity),
    ]);
    // A policy flipped to HIDDEN between the two reads is dropped by presentScheduleEntry.
    const canonicalById = new Map(canonicalRows.map((row) => [row.teamMatchId, presentCanonicalSchedule(row)] as const));
    const pageFixtures = pageIndex.flatMap((row) => canonicalById.get(row.id) ?? []);
    const rawUnscheduled = unscheduledIndex.flatMap((row) => canonicalById.get(row.id) ?? []);

    // Lane 1 fix -- one batched query for every currently-LIVE/PAUSED game on
    // this page (both cursor-paginated and unscheduled), never a per-fixture
    // query. See `loadLiveScores` below.
    // PUBLIC_LIVE 가 꺼져 있으면 effectivePublicVisibilityMode() 가 live 를
    // official_only 로 강등하고, official_only 는 라이브 점수를 내보내지 않는다 —
    // 그런데도 매 요청마다 이벤트를 긁어오면 관전자 트래픽만큼 헛일이 쌓인다.
    const liveScoresPromise = publicLiveEnabled
      ? this.loadLiveScores([...pageFixtures, ...rawUnscheduled])
      : Promise.resolve(new Map<string, GameScore>());

    // 득점자 요약(일정 카드) -- `official_only` 모드는 PUBLIC_LIVE 플래그와
    // 무관하게 항상 노출되므로(effectivePublicVisibilityMode), liveScoreByGameId와
    // 달리 플래그로 게이팅하지 않는다. `status_only`는 presentScheduleEntry가
    // 결과 자체를 숨기므로 거기서 걸러진다.
    const allPageFixtures = [...pageFixtures, ...rawUnscheduled];
    const liveTeamFoulsPromise =
      publicLiveEnabled && tournament.showTeamFouls
        ? this.loadLiveTeamFouls(allPageFixtures, tournament.teamFoulThreshold)
        : Promise.resolve(new Map<string, PublicTeamFouls>());
    const eventsPromise = this.loadScheduleEvents(allPageFixtures);
    const scorerParticipantIds = allPageFixtures.flatMap((fixture) =>
      (fixture.game?.participants ?? []).map((participant) => participant.id),
    );
    // 정책 공개(기본값)에서는 참가자 이름이 동의와 무관하게 항상 보이므로 이 맵을 아예
    // 채울 필요가 없다 -- 관전자 폴링으로 반복 호출되는 경로라 불필요한 조회 두 방을
    // 매 요청마다 던지지 않는다(loadLiveScores의 publicLiveEnabled 게이팅과 같은 이유).
    const consentPromise = isTournamentParticipantNameGatingReverted()
      ? loadParticipantConsentEligibility(this.prisma, scorerParticipantIds)
      : Promise.resolve(new Map<string, ParticipantConsentEligibility>());
    // 위 consentMap과 달리 이건 게이팅하지 않는다 -- "이름이 보이는가"가 아니라 "보이면
    // 어떤 이름인가"를 결정하는 조회라서 정책 공개 기본값에서도 매 요청 필요하다
    // (resolveParticipantDisplayName 위 doc comment 참고).
    const nameProfilesPromise = loadParticipantNameProfiles(
      this.prisma,
      allPageFixtures.flatMap((fixture) => (fixture.game?.participants ?? []).map((participant) => participant.userId)),
    );

    const standingsPromise = this.prisma.v1TournamentStanding.findMany({
      where: { group: { tournamentId } },
      orderBy: [{ group: { sortOrder: 'asc' } }, { group: { name: 'asc' } }, { groupId: 'asc' }, { position: 'asc' }],
      select: {
        groupId: true,
        // 팀명·로고가 hideIdentity로 가려질 때도 행마다 고유한 키가 남아야 한다
        // (teamId가 전부 null이 되면 React key가 충돌한다) — registrationId는 그
        // 재식별 경로가 없는 안전한 안정 키(위 presentSide 주석과 동일 근거).
        registrationId: true,
        points: true,
        wins: true,
        draws: true,
        losses: true,
        goalsFor: true,
        goalsAgainst: true,
        position: true,
        group: { select: { name: true } },
        registration: {
          select: { team: { select: { id: true, name: true, profile: { select: { logoUrl: true } } } } },
        },
      },
    });

    // #374 — 순위 행(V1TournamentStanding)은 첫 결과가 OFFICIAL이 될 때(또는 어드민
    // 재계산 때) 비로소 생긴다. 그래서 경기 기록이 0건인 대회는 위 조회가 빈 배열을
    // 돌려주고, 화면은 순위표 섹션 자체를 감춰 버렸다 — 조 편성은 공개됐는데 어느 팀이
    // 우리 조인지 볼 수 없는 상태. 순위 행이 아직 하나도 없는 조별(phase=group) 조는
    // 편성된 팀을 전 지표 0인 기준선 행으로 내려 준다. 첫 결과가 들어오면 그 조에 실제
    // 순위 행이 생겨 `standings: { none: {} }` 조건에서 빠지므로 기준선은 자동으로 사라진다
    // (재계산은 항상 그 조의 전 팀을 한꺼번에 upsert 하므로 "일부만 집계된" 중간 상태가 없다).
    const baselineGroupsPromise = this.prisma.v1TournamentGroup.findMany({
      where: { tournamentId, phase: 'group', standings: { none: {} } },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        name: true,
        groupTeams: {
          orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
          select: {
            registrationId: true,
            registration: {
              select: { team: { select: { id: true, name: true, profile: { select: { logoUrl: true } } } } },
            },
          },
        },
      },
    });
    // No await between creating the promises above and this join: an early rejection would go unhandled.
    const [liveScoreByGameId, liveTeamFoulsByGameId, eventsByGameId, consentMap, nameProfileByUserId, standings, baselineGroups] =
      await Promise.all([
        liveScoresPromise,
        liveTeamFoulsPromise,
        eventsPromise,
        consentPromise,
        nameProfilesPromise,
        standingsPromise,
        baselineGroupsPromise,
      ]);
    const now = new Date();

    const items = pageFixtures
      .map((fixture) =>
        presentScheduleEntry(
          fixture,
          publicLiveEnabled,
          liveScoreByGameId,
          eventsByGameId,
          consentMap,
          nameProfileByUserId,
          now,
          hideIdentity && !scopedIdentityFixtureIds.has(fixture.id),
          'tournament',
          liveTeamFoulsByGameId,
        ),
      )
      .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

    const unscheduled = rawUnscheduled
      .map((fixture) =>
        presentScheduleEntry(
          fixture,
          publicLiveEnabled,
          liveScoreByGameId,
          eventsByGameId,
          consentMap,
          nameProfileByUserId,
          now,
          hideIdentity && !scopedIdentityFixtureIds.has(fixture.id),
          'tournament',
          liveTeamFoulsByGameId,
        ),
      )
      .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

    const baselineStandings = baselineGroups.flatMap((group) =>
      group.groupTeams.map((groupTeam, index) => ({
        groupId: group.id,
        groupName: group.name,
        registrationId: groupTeam.registrationId,
        teamId: hideIdentity ? null : groupTeam.registration.team.id,
        teamName: hideIdentity ? null : groupTeam.registration.team.name,
        teamLogoUrl: hideIdentity ? null : (groupTeam.registration.team.profile?.logoUrl ?? null),
        // 편성 순서일 뿐 성적 순위가 아니다. 표가 전부 0이면 프론트(TournamentStandingsTable)가
        // 메달 색·진출 강조를 스스로 끄고 "아직 경기 기록이 없어요" 안내를 붙인다.
        position: index + 1,
        sharedRank: null,
        points: 0,
        wins: 0,
        draws: 0,
        losses: 0,
        goalsFor: 0,
        goalsAgainst: 0,
      })),
    );

    // 공동 순위는 예선 조가 있는 대회(조별+결선, 정규리그+N개 토너먼트)에만 있다 — 「순위·대진표」 탭(대회 상세)과 같은 로더라 두 탭이 어긋나지 않는다.
    // 진출 팀은 이 탭이 안 쓰므로 결선 대진 조회를 건너뛰고, 순위 행이 하나도 없으면 로더를 아예 부르지 않는다.
    const groupStandingSummaries =
      (tournament.format === 'group_knockout' || tournament.format === 'league_knockouts') && standings.length > 0
        ? await loadGroupStandingSummaries(this.prisma, tournamentId, { includeQualification: false })
        : new Map<string, GroupStandingSummary>();

    const lastFixture = pageIndex[pageIndex.length - 1];
    const nextCursor: string | null =
      hasMore && lastFixture !== undefined && lastFixture.scheduledAt !== null
        ? encodeRecordCursor({ key: lastFixture.scheduledAt.toISOString(), id: lastFixture.id })
        : null;

    return {
      tournamentId: tournament.id,
      tournamentTitle: tournament.title,
      bracketPublished: true,
      serverNowMs: now.getTime(),
      items,
      unscheduled,
      standings: [
        ...standings.map((standing) => ({
          groupId: standing.groupId,
          groupName: standing.group.name,
          registrationId: standing.registrationId,
          teamId: hideIdentity ? null : standing.registration.team.id,
          teamName: hideIdentity ? null : standing.registration.team.name,
          teamLogoUrl: hideIdentity ? null : (standing.registration.team.profile?.logoUrl ?? null),
          position: standing.position,
          sharedRank: groupStandingSummaries.get(standing.groupId)?.sharedRankByRegistrationId.get(standing.registrationId) ?? null,
          points: standing.points,
          wins: standing.wins,
          draws: standing.draws,
          losses: standing.losses,
          goalsFor: standing.goalsFor,
          goalsAgainst: standing.goalsAgainst,
        })),
        ...baselineStandings,
      ],
      nextCursor,
    };
  }

  /**
   * 정규 리그 시즌(거울 행)의 일정·순위를 **대회 축 응답 모양으로** 돌려준다.
   *
   * `getOverallStandings` 의 `leagueOverallStandings` 와 같은 갈래다 -- 거울에는 대회 축
   * 대진이 없으므로 리그 축에서 만들어 같은 모양에 담는다. 그래야 화면
   * (`ScheduleContent`)이 분기 없이 두 축을 다 그린다.
   *
   * ## 대회 경로와 의도적으로 다른 것 넷
   * - **`bracketPublished: true`.** 리그엔 대진표 공개 개념이 없다. `false` 를 주면
   *   화면이 *"대진표가 아직 공개되지 않았어요"* 를 **영원히** 그린다(`schedule-content.tsx:725`).
   *   여기서 `true` 의 뜻은 *"이 게이트는 리그에 해당 없다"* 다. 이 응답 필드의 소비처는
   *   그 한 곳뿐이고, 어드민 축의 `bracketPublishedAt` 은 **다른 필드**라 영향받지 않는다.
   * - **`unscheduled: []` 는 항상 빈 배열.** `V1TeamMatch.startAt` 이 non-null 이라 리그엔
   *   "시간 미정" 상태가 존재하지 않는다. 빈 배열은 누락이 아니라 **없는 개념** 이다.
   * - **팀명을 가리지 않는다.** `hideIdentity` 는 대회의 모집 중 정책인데 리그 참가팀은
   *   순위표에 항상 공개된다(`getLeagueFixtureRecord` 가 같은 판단을 먼저 했다).
   * - **`standings[]` 에 `registrationId` 를 싣지 않고 `teamId` 를 싣는다.** 리그엔 참가
   *   등록이 없다. 이름과 내용이 갈린 값을 만들지 않는 쪽을 택한 `leagueOverallStandings`
   *   선례를 따른다 -- 프론트는 `#896` 과 같은 유니온으로 받는다.
   *   (대진의 `home`/`away` 는 반대로 `teamId` 를 `registrationId` 자리에 넣는다. 그쪽은
   *   소비처가 **행 식별자** 로만 쓰기 때문이다 -- `toLeagueScheduleRow` 주석 참조.)
   *
   * ## 페이지네이션을 메모리에서 하는 이유
   * 주차 번호는 **리그 전체의 경기 날짜 집합**을 알아야 정해진다(경기가 있는 N번째 달력 주 = N주차).
   * DB 에서 페이지만 잘라 오면 그 집합을 모르므로 2페이지의 첫 경기가 1주차가 된다.
   * 리그 한 시즌의 대진 수는 팀 수의 제곱 규모(수십 건)라 전량 조회가 문제되지 않는다.
   */
  private async leagueSchedule(
    leagueId: string,
    leagueTitle: string,
    query: PublicTournamentScheduleQueryDto,
    hideIdentity: boolean,
    showTeamFouls: boolean,
    teamFoulThreshold: number | null,
  ) {
    const leagueRow = await findPublicTournamentOnSurface(this.prisma, ['regular_league'], {
      where: { id: leagueId, deletedAt: null },
      select: {
        tier: true,
        competitionConfig: { select: { result: true } },
        // 로스터 = confirmed 등록.
        registrations: {
          where: { status: 'confirmed' },
          select: {
            id: true,
            teamId: true,
            team: { select: { name: true, profile: { select: { logoUrl: true } } } },
          },
        },
      },
    });
    const league = leagueRow === null
      ? null
      : { tier: leagueRow.tier, competitionConfig: leagueRow.competitionConfig, teams: leagueRow.registrations };
    if (league === null) {
      throw new NotFoundException(NOT_FOUND);
    }

    const teamMatches = await this.prisma.v1TeamMatch.findMany({
      // 술어는 손으로 적지 않는다 — 같은 질문("이 리그의 대진은 무엇인가")에 답하는
      // 조회가 세 벌이었고 서로 달랐다. 이 파일의 것이 가장 옳아서 그것이 정본이 됐다.
      where: publicLeagueFixtureListWhere(leagueId),
      orderBy: leagueFixtureListOrder(),
      select: LEAGUE_SCHEDULE_SELECT,
    });

    const resolvedTeamMatches = teamMatches.map((fixture) => {
      assertLeagueTeamMatchOperationalInvariant(fixture, leagueId);
      return fixture;
    });

    // 주차 집합은 게이트와 무관한 비삭제 전체다 — 가려진 경기의 경기일도 날짜를 센다. 표시 목록에서 세면
    // 같은 경기가 일정 화면과 경기 상세(resolveLeagueWeekNumber)에서 다른 주차가 된다.
    const weekNumbers = leagueWeekNumbers(await this.loadLeagueSiblingStartAts(leagueId), resolvedTeamMatches);
    const allRows = resolvedTeamMatches.map((fixture, index) =>
      toLeagueScheduleRow(fixture, weekNumbers[index], index + 1),
    );

    // 커서 의미는 대회 경로와 같다(정렬 키 + id 로 동점 처리). 전량이 메모리에 있으므로
    // 같은 비교를 그대로 적용한다.
    const cursor = decodeRecordCursor(query.cursor);
    const remaining =
      cursor === null
        ? allRows
        : allRows.filter((row) => {
            const key = row.scheduledAt.toISOString();
            return key > cursor.key || (key === cursor.key && row.id > cursor.id);
          });
    const limit = query.limit ?? 20;
    const pageRows = remaining.slice(0, limit);
    const hasMore = remaining.length > limit;

    const publicLiveEnabled = await isPublicLiveEnabled(this.prisma);
    const liveScoreByGameId = publicLiveEnabled
      ? await this.loadLiveScores(pageRows)
      : new Map<string, GameScore>();
    const liveTeamFoulsByGameId =
      publicLiveEnabled && showTeamFouls
        ? await this.loadLiveTeamFouls(pageRows, teamFoulThreshold)
        : new Map<string, PublicTeamFouls>();
    const eventsByGameId = await this.loadScheduleEvents(pageRows);
    const scorerParticipantIds = pageRows.flatMap((row) =>
      (row.game?.participants ?? []).map((participant) => participant.id),
    );
    const consentMap = isTournamentParticipantNameGatingReverted()
      ? await loadParticipantConsentEligibility(this.prisma, scorerParticipantIds)
      : new Map<string, ParticipantConsentEligibility>();
    const nameProfileByUserId = await loadParticipantNameProfiles(
      this.prisma,
      pageRows.flatMap((row) => (row.game?.participants ?? []).map((participant) => participant.userId)),
    );
    const now = new Date();

    const items = pageRows
      .map((row) =>
        presentScheduleEntry(
          row,
          publicLiveEnabled,
          liveScoreByGameId,
          eventsByGameId,
          consentMap,
          nameProfileByUserId,
          now,
          hideIdentity,
          'league',
          liveTeamFoulsByGameId,
        ),
      )
      .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
      // 리그 대진의 `registrationId` 자리는 실제로 팀 id 다(`toLeagueScheduleRow`) — 감출 때는 불투명 키로 바꾸고 득점·카드도 뺀다.
      .map((entry) => (hideIdentity
        ? {
            ...entry,
            home: entry.home && { ...entry.home, registrationId: `${entry.fixtureId}:home` },
            away: entry.away && { ...entry.away, registrationId: `${entry.fixtureId}:away` },
            scorers: [],
            cards: [],
          }
        : entry));

    // ── 순위 ────────────────────────────────────────────────────────────────
    // 대진 분류(취소·무효·미확정)는 `bucketLeagueFixtures` 가 한다 -- 리그 자기 순위표와
    // **같은 규칙**이어야 같은 리그가 두 화면에서 다른 순위로 보이지 않는다.
    const revisionIds = teamMatches
      .map((fixture) => fixture.game?.currentOfficialRevisionId ?? null)
      .filter((id): id is string => id !== null);
    const facts =
      revisionIds.length === 0
        ? []
        : await this.prisma.v1GameOfficialFact.findMany({
            where: { revisionId: { in: revisionIds } },
            select: { gameId: true, homeScore: true, awayScore: true, score: true },
          });
    const { confirmed } = bucketLeagueFixtures(
      resolvedTeamMatches,
      new Map(facts.map((fact) => [fact.gameId, fact])),
    );
    const tieBreakOrder = LEAGUE_TIE_BREAK_ORDER;
    const teamNameById = new Map(league.teams.map((entry) => [entry.teamId, entry.team.name]));
    const teamLogoById = new Map(
      league.teams.map((entry) => [entry.teamId, entry.team.profile?.logoUrl ?? null]),
    );
    // 순위표 섹션 제목. 티어가 있으면 그것이 가장 정확한 이름이고(1부/2부), 시리즈에 속하지
    // 않은 단발 리그는 티어가 없어 일반 명칭으로 떨어진다. **빈 문자열을 두지 않는다** --
    // 화면이 제목을 항상 그리므로(`schedule-content.tsx`) 빈 값이면 제목 자리만 남는다.
    const standingsGroupName = league.tier === null ? '리그 순위' : `${league.tier}부`;

    return {
      tournamentId: leagueId,
      tournamentTitle: leagueTitle,
      bracketPublished: true,
      serverNowMs: now.getTime(),
      items,
      unscheduled: [],
      // 참가팀을 감추는 리그는 이름 없는 줄도 내려주지 않는다(통합 순위와 같은 규칙).
      standings: hideIdentity ? [] : calculateLeagueStandings({
        teamIds: league.teams.map((entry) => entry.teamId),
        fixtures: confirmed,
        tieBreakOrder,
        shootoutWinPoints: parseDrawDecider(league.competitionConfig?.result ?? null).shootoutWinPoints,
      }).map((standing) => ({
        groupId: leagueId,
        groupName: standingsGroupName,
        registrationId: undefined,
        teamId: standing.teamId,
        teamName: teamNameById.get(standing.teamId) ?? null,
        teamLogoUrl: teamLogoById.get(standing.teamId) ?? null,
        position: standing.position,
        sharedRank: null,
        points: standing.points,
        wins: standing.wins,
        draws: standing.draws,
        losses: standing.losses,
        goalsFor: standing.goalsFor,
        goalsAgainst: standing.goalsAgainst,
      })),
      nextCursor:
        hasMore && pageRows.length > 0
          ? encodeRecordCursor({
              key: pageRows[pageRows.length - 1].scheduledAt.toISOString(),
              id: pageRows[pageRows.length - 1].id,
            })
          : null,
    };
  }

  async getMatch(tournamentId: string, fixtureId: string, user: V1AuthUser | undefined) {
    const tournament = await findPublicTournamentOnSurface(this.prisma, ALL_COMPETITION_KINDS, {
      where: {
        id: tournamentId,
        deletedAt: null,
        AND: [PUBLIC_COMPETITION_STATUS_WHERE],
      },
      select: { id: true, title: true, kind: true, status: true, bracketPublishedAt: true, bracketPublishScheduledAt: true, teamFoulThreshold: true, showTeamFouls: true },
    });
    if (tournament === null) {
      throw new NotFoundException(NOT_FOUND);
    }
    // The schedule surface intentionally supports regular leagues through the
    // league-shaped branch. The shared detail URL must use the same branch;
    // restricting this lookup to TOURNAMENT_KINDS made every schedule link
    // for a regular league fail closed before its fixture was queried.
    if (tournament.kind === 'regular_league') {
      try {
        return await this.getLeagueFixtureRecord(tournamentId, fixtureId);
      } catch (error) {
        // Both competition families share this URL's public error contract.
        // Normalize only the league projection's not-found result; operational
        // failures must remain visible to the controller/error pipeline.
        if (error instanceof NotFoundException) {
          throw new NotFoundException(NOT_FOUND);
        }
        throw error;
      }
    }
    if (!isBracketPublished(tournament.bracketPublishedAt, tournament.bracketPublishScheduledAt)) {
      throw new NotFoundException(NOT_FOUND);
    }

    const [canonicalFixture, publicLiveEnabled] = await Promise.all([
      this.prisma.v1TournamentMatchDetails.findFirst({
        where: {
          teamMatchId: fixtureId,
          tournamentId,
          teamMatch: { deletedAt: null, game: { sourceType: 'TEAM_MATCH' } },
        },
        select: CANONICAL_MATCH_SELECT,
      }),
      isPublicLiveEnabled(this.prisma),
    ]);
    const fixture: FixtureMatchRow | null = canonicalFixture === null
      ? null
      : presentCanonicalMatch(canonicalFixture);
    if (fixture === null) {
      throw new NotFoundException(NOT_FOUND);
    }

    const policyMode: V1VisibilityMode = fixture.game?.visibilityPolicy?.mode ?? 'HIDDEN';
    const mode = effectivePublicVisibilityMode(policyMode, publicLiveEnabled);
    if (mode === 'hidden') {
      throw new NotFoundException(NOT_FOUND);
    }

    const currentRevisionState = normalizeRevisionState(fixture.game?.currentOfficialRevision?.state);
    const resultState = resolveResultState({
      currentRevisionState,
      supersedesId: fixture.game?.currentOfficialRevision?.supersedesId ?? null,
    });
    const status = publicFixtureStatus({ gameState: fixture.game?.state ?? null, fixtureStatus: fixture.status });

    const officialScore = parseScore(fixture.game?.currentOfficialRevision?.score);
    const officialAt = fixture.game?.currentOfficialRevision?.officialAt ?? null;
    const showOfficialResult = currentRevisionState === 'OFFICIAL' && officialScore !== null && officialAt !== null;
    // Lane 1 fix (관중 라이브 스코어): see `presentScheduleEntry`'s twin comment
    // -- `currentOfficialRevision` alone silently hides the score for the
    // entire duration a tournament fixture is actually being played.
    const liveScorePromise =
      !showOfficialResult && mode === 'live' && status === 'live' && fixture.game !== null
        ? this.computeLiveScore(fixture.game.id, fixture.game.sides)
        : Promise.resolve(null);
    // Task 166: 세 자리(대회 상세·리그 경기·일정 카드)가 같은 삼항식을 복사해 두고
    // 있었다 — 한 곳만 고치면 나머지가 조용히 갈린다. 규칙은
    // `public-score-presentation.ts` 한 곳이 갖는다.
    const submittedScore = parseScore(
      fixture.game?.resultRevisions?.[0]?.state === 'SUBMITTED'
        ? fixture.game.resultRevisions[0].score
        : null,
    );
    const clock: PublicGameClock | null =
      mode === 'live' && !showOfficialResult ? resolveLiveClock(fixture.game?.periods ?? [], new Date()) : null;
    // `clock`과 달리 `status === 'live'` 게이트가 하나 더 필요하다: `resolveLiveClock`은
    // LIVE 피리어드가 없으면 구조적으로 `null`이라 종료된 경기에서 게이트 없이도 값이
    // 생기지 않지만, `resolvePeriodBreak`는 피리어드가 전부 ENDED면 'regulation_ended'를
    // 반환한다 -- 게이트가 없으면 이미 `status === 'ended'`로 끝난 경기 응답에 "정규 시간
    // 종료"가 실려 `liveScore`(위 367행)의 게이트와 계약이 어긋난다.
    const periodBreak: PublicPeriodBreak | null =
      mode === 'live' && !showOfficialResult && status === 'live'
        ? resolvePeriodBreak(fixture.game?.periods ?? [])
        : null;
    // 끝난 피리어드의 실제 진행 시간 — `periodBreak`와 같은 게이트(진행 중 경기에서만). 화면의 퇴장 패널티가 전·후반
    // 경계를 이어 셀 때 설정 길이 대신 쓴다.
    const endedPeriods: PublicEndedPeriod[] | null =
      mode === 'live' && !showOfficialResult && status === 'live'
        ? resolveEndedPeriods(fixture.game?.periods ?? [])
        : null;
    // 라이브 전용 팀 파울 — `periodBreak` 와 같은 게이트라 경기가 끝나면 응답에서 사라진다(기록으로 남기지 않는다).
    // 대회가 관전 화면 표시를 껐으면(`showTeamFouls`) 라이브 중에도 싣지 않는다.
    const teamFoulsPromise =
      tournament.showTeamFouls && mode === 'live' && !showOfficialResult && status === 'live' && fixture.game !== null
        ? this.computeLiveTeamFouls(fixture.game.id, fixture.game.sides, fixture.game.periods, fixture.game.competitionConfig, tournament.teamFoulThreshold)
        : Promise.resolve(null);

    const participantIds = (fixture.game?.participants ?? []).map((participant) => participant.id);
    // **항상 조회한다.** 이름 게이팅(되돌린 상태에서만 동작)에는 안 쓰이지만, 프로필 링크
    // (`resolveParticipantProfileHref`)는 정책 공개 기본값에서도 동의를 확인해야 하기
    // 때문이다 -- 예전처럼 게이팅 플래그로 감싸 두면 기본 운영 설정에서 이 맵이 비어
    // `profileHref` 가 **항상 null** 이 되어 링크가 하나도 생기지 않는다(Copilot 리뷰가
    // 잡은 결함). 배치 조회 1회라 N+1 이 아니고, getMatch 는 단일 경기라 대상도 적다.
    const consentPromise = loadParticipantConsentEligibility(this.prisma, participantIds);
    // 위 consentMap과 달리 이건 게이팅하지 않는다 -- getSchedule과 동일한 이유
    // (resolveParticipantDisplayName 위 doc comment 참고).
    const nameProfilesPromise = loadParticipantNameProfiles(
      this.prisma,
      (fixture.game?.participants ?? []).map((participant) => participant.userId),
    );
    const historyPromise =
      fixture.game === null
        ? Promise.resolve([])
        : this.prisma.v1GameResultRevision.findMany({
            where: { gameId: fixture.game.id, state: { in: ['OFFICIAL', 'VOID'] } },
            orderBy: { revision: 'asc' },
            select: { revision: true, state: true, officialAt: true, reason: true, supersedesId: true },
          });
    // No await between creating the promises above and this join: an early rejection would go unhandled.
    const [liveScore, teamFouls, consentMap, nameProfileByUserId, isStaffBypass, history] = await Promise.all([
      liveScorePromise,
      teamFoulsPromise,
      consentPromise,
      nameProfilesPromise,
      this.resolveStaffBypass(user, tournamentId, fixtureId, fixture.fieldId),
      historyPromise,
    ]);
    const { scoreStatus, score } = resolvePublicScorePresentation({
      mode,
      showOfficialResult,
      officialScore,
      liveScore: liveScoreToPublicScore(liveScore),
      submittedScore,
    });
    // 참가팀 공개 정책 통일(fix/v1-publish) — 이 경기의 home/away 팀명도 모집 중(open)엔
    // 가린다. 이 페이지는 fixture 하나만 다루므로 위에서 이미 계산한 fixture/field
    // 스코프 스태프 우회(isStaffBypass, 참가자 실명 우회와 동일)를 그대로 재사용한다.
    const hideIdentity = shouldHideParticipantIdentity(tournament.status, isStaffBypass);

    const lineup = buildLineup(fixture, mode, consentMap, nameProfileByUserId, isStaffBypass);
    // finding #60: 종료(ended) 직후~공식 확정(officialize) 전 창에서는 위 714-717줄의
    // `liveScore` 게이트가 이미 닫혀 score=null("- : -")을 보여준다. 이벤트 타임라인이
    // status_only 만 게이팅하면 이 창에서 score는 비어 있는데 골 타임라인은 그대로 남아
    // 같은 화면이 서로 모순된 사실을 말한다 — pendingProjection이 식별하는 것과 같은
    // 창이므로 그 조건을 재사용해 이벤트도 함께 가린다.
    const hidePendingOfficialEvents = status === 'ended' && !showOfficialResult;
    const eventsPromise =
      mode === 'status_only' || hidePendingOfficialEvents
        ? Promise.resolve([])
        : this.buildEvents(
            fixture.game?.id ?? null,
            fixture.game?.sides ?? [],
            fixture.game?.participants ?? [],
            fixture.game?.currentOfficialRevision?.state === 'OFFICIAL'
              ? fixture.game.currentOfficialRevision.goalEvents
              : null,
            consentMap,
            nameProfileByUserId,
            isStaffBypass,
            fixture.game?.currentOfficialRevision?.state === 'OFFICIAL'
              ? fixture.game.currentOfficialRevision.resultParticipants : undefined,
          );
    const mvp = buildMvp(fixture, mode, currentRevisionState, consentMap, nameProfileByUserId, isStaffBypass);

    // finding #57: hideIdentity를 넘기지 않으면 이 경기의 home/away는 가려도
    // findNextMatch가 실명을 그대로 돌려줘, 두 팀 중 정의상 하나(이 경기 참가팀)가
    // 즉시 재식별된다 — home/away presentSide(아래 797-798줄)와 같은 스코프를 쓴다.
    const [events, nextMatch] = await Promise.all([
      eventsPromise,
      this.findNextMatch(fixture, hideIdentity, publicLiveEnabled),
    ]);

    return {
      tournamentId: tournament.id,
      tournamentTitle: tournament.title,
      fixtureId: fixture.id,
      gameId: fixture.game?.id ?? null,
      displayTitle: fixture.displayTitle ?? null,
      round: fixture.round,
      fixtureNumber: fixture.fixtureNumber,
      legNumber: fixture.legNumber,
      groupId: fixture.groupId,
      groupName: fixture.group?.name ?? null,
      scheduledAt: fixture.scheduledAt?.toISOString() ?? null,
      venue: fixture.venue,
      place: fixture.place,
      fieldName: fixture.field?.name ?? null,
      home: presentSide(fixture.homeRegistrationId, fixture.homeRegistration, hideIdentity),
      away: presentSide(fixture.awayRegistrationId, fixture.awayRegistration, hideIdentity),
      visibilityMode: mode,
      status,
      resultState,
      scoreStatus,
      score,
      clock,
      periodBreak,
      periodCount: gamePeriodCount(fixture.game),
      periodMinutes: gamePeriodMinutes(fixture.game),
      decider: gameDeciderFormat(fixture.game, fixtureStagePhase(fixture)),
      substitutionMode: gameSubstitutionMode(fixture.game),
      endedPeriods,
      teamFouls,
      lineup,
      events,
      mvp,
      // 몰수·중단 종결 표시. 정상 종료(NORMAL)면 null 이라 기존 화면 계약은 그대로다 —
      // 관전자에게 매번 "정상 종료"라고 말할 이유는 없다. 공식 결과가 공개된 경우에만
      // 내보낸다(showOfficialResult) — 아직 공개 전인 결과의 사유를 미리 흘리면 안 된다.
      // finding #58: `mode !== 'status_only'`를 함께 요구한다 — status_only는 위 723줄
      // `score`를 이미 null로 가리므로(docs/api/domains/public-records.md:285-291의
      // "점수와 사유는 함께 나가거나 함께 빠져야 한다" 불변식), 이 필드만 게이트가
      // 없으면 "- : -"인데 "몰수으로 종료된 경기예요"가 함께 뜨는 자기모순이 생긴다.
      outcome:
        mode !== 'status_only' &&
        showOfficialResult &&
        fixture.game?.currentOfficialRevision != null
          ? presentPublicOutcome(fixture.game.currentOfficialRevision, 'tournament')
          : null,
      pendingProjection: mode === 'live' && resultState === 'pending' && (status === 'live' || status === 'ended'),
      history: history.map((revision) => ({
        revision: revision.revision,
        state: revision.state,
        officialAt: revision.officialAt?.toISOString() ?? null,
        // status_only 공개는 진행 여부·시점만 알린다. correction reason은 운영자 자유
        // 텍스트일 수 있어 점수/선수 기록을 가리는 이 모드에서 함께 공개하면 안 된다.
        reason: mode === 'status_only' ? null : displayRevisionReason(revision.reason),
        isCorrection: revision.supersedesId !== null,
      })),
      videos: fixture.videos.map((video) => ({ id: video.id, title: video.title, url: video.url })),
      nextMatch,
    };
  }

  /**
   * Issue #377 -- a logged-in caller who is this exact fixture's assigned
   * tournament staff (not merely "staff of this tournament somewhere") sees
   * real participant names in `lineup`/`events`/`mvp` below, bypassing the
   * public consent gate the same way the operator's own authenticated
   * lineup/ops-console routes already do (`games.service.ts`'s
   * `listLineups`/`listOperationsLineups` return raw `displayNameSnapshot`
   * with no consent filter at all -- this route is the one PUBLIC surface
   * that still applied that filter even to staff, since `getMatch` never
   * threaded an actor through to the gate at all).
   *
   * Reuses `TournamentStaffAccessService.assertAccess` -- the exact same
   * authority `TournamentFixtureLineupService.authorizeAndResolveGameId`
   * already relies on for the ops lineup routes -- with the identical
   * `{ tournamentId, fixtureId, fieldId }` resource shape, so a
   * `FIELD_OPERATOR` scoped to one field is authorized here if and only if
   * they would also be authorized to read that field's lineup through the
   * ops console. This is deliberately a fixture/field-scoped check, never a
   * tournamentId-only one -- a field operator for Field B must still see
   * `WITHHELD_IDENTITY_LABEL` on a Field A fixture of the same tournament.
   *
   * `assertAccess` never returns a boolean -- it either resolves with a
   * `TournamentStaffPrincipal` (authorized) or throws `ForbiddenException`
   * (`STAFF_SCOPE_DENIED`, its only failure mode). This route is reachable
   * by an anonymous visitor (`OptionalV1AuthGuard`) and by an authenticated
   * fan with no staff assignment at all, so both of those must fall through
   * to the exact same redacted response an anonymous visitor gets -- never
   * a 403. `user === undefined` (anonymous) skips the check entirely rather
   * than calling `assertAccess` with a placeholder id; any other thrown
   * error is not this method's `STAFF_SCOPE_DENIED` denial and is left to
   * propagate (an infra/DB failure must not be silently reinterpreted as
   * "not staff").
   */
  private async resolveStaffBypass(
    user: V1AuthUser | undefined,
    tournamentId: string,
    fixtureId: string,
    fieldId: string | null,
  ): Promise<boolean> {
    if (user === undefined) return false;
    const resource: TournamentStaffResource =
      fieldId === null ? { tournamentId, fixtureId } : { tournamentId, fixtureId, fieldId };
    try {
      await this.access.assertAccess({ userId: user.id, action: 'read', resource });
      return true;
    } catch (error) {
      if (error instanceof ForbiddenException) return false;
      throw error;
    }
  }

  /**
   * 참가팀 공개 정책 통일(fix/v1-publish) -- `getSchedule`용 대회 전역 staff 우회.
   * 특정 fixture/field로만 배정된 FIELD_OPERATOR는 여기서 제외하고, 일정 행별 권한은
   * `resolveTournamentFixtureBypassIds`가 자기 담당 경기만 판정한다.
   */
  private async resolveTournamentStaffBypass(user: V1AuthUser | undefined, tournamentId: string): Promise<boolean> {
    if (user === undefined) return false;
    try {
      await this.access.assertAccess({ userId: user.id, action: 'read', resource: { tournamentId } });
      return true;
    } catch (error) {
      if (error instanceof ForbiddenException) return false;
      throw error;
    }
  }

  private async resolveTournamentFixtureBypassIds(
    user: V1AuthUser | undefined,
    tournamentId: string,
    rows: readonly ScheduleIndexRow[],
    hideIdentity: boolean,
  ): Promise<ReadonlySet<string>> {
    if (!hideIdentity || user === undefined || rows.length === 0) return new Set();

    return this.access.resolveReadableFixtureIds({
      userId: user.id,
      tournamentId,
      fixtures: rows.map((row) => ({ id: row.id, fieldId: row.fieldId })),
    });
  }

  // 참가자 이름 프로필 배치 조회(`loadParticipantNameProfiles`)는 이제
  // `./participant-name-gating`가 소유한다 -- 팀 전적도 같은 조회를 그대로 재사용한다
  // (위 import 참고).

  /**
   * Lane 1 (관중 라이브 스코어) -- one batched `V1GameEvent` query for every
   * fixture on this page whose game is currently `LIVE`/`PAUSED`, never a
   * per-fixture query (a schedule page can list dozens of fixtures; only a
   * handful are ever concurrently live). Fixtures whose game has already
   * ended or hasn't started are skipped entirely -- `presentScheduleEntry`
   * only consults this map while `status === 'live'` anyway, so scoring them
   * here would be wasted work. See `public-live-score.ts`.
   */
  private async loadLiveScores(
    fixtures: readonly FixtureScheduleRow[],
  ): Promise<ReadonlyMap<string, GameScore>> {
    const liveFixtures = fixtures.filter(
      (fixture): fixture is FixtureScheduleRow & { game: NonNullable<FixtureScheduleRow['game']> } =>
        fixture.game !== null && (fixture.game.state === 'LIVE' || fixture.game.state === 'PAUSED'),
    );
    if (liveFixtures.length === 0) return new Map();

    const gameIds = liveFixtures.map((fixture) => fixture.game.id);
    // 스코어 집계에 필요한 건 GOAL 과 "무언가를 되돌린 이벤트" 둘뿐이다
    // (tallyLiveScore 는 reversesEventId 로 취소된 골을 빼고 GOAL 만 센다).
    // 관전자 폴링으로 반복 호출되는 경로라 카드·교체·파울까지 전부 읽으면
    // 그만큼 DB/네트워크 비용이 그대로 쌓인다.
    const events = await this.prisma.v1GameEvent.findMany({
      where: { gameId: { in: gameIds }, OR: [{ type: { in: ['GOAL', 'OWN_GOAL'] } }, { reversesEventId: { not: null } }] },
      select: { id: true, gameId: true, type: true, sideId: true, reversesEventId: true },
    });
    const eventsByGame = new Map<string, typeof events>();
    for (const event of events) {
      const list = eventsByGame.get(event.gameId) ?? [];
      list.push(event);
      eventsByGame.set(event.gameId, list);
    }

    const scores = new Map<string, GameScore>();
    for (const fixture of liveFixtures) {
      const sideKeyById = new Map(fixture.game.sides.map((side) => [side.id, side.sideKey] as const));
      scores.set(fixture.game.id, tallyLiveScore(eventsByGame.get(fixture.game.id) ?? [], sideKeyById));
    }
    return scores;
  }

  /** Batch-loads live-period accumulated team fouls for LIVE/PAUSED fixtures when showTeamFouls is enabled. */
  private async loadLiveTeamFouls(
    fixtures: readonly FixtureScheduleRow[],
    storedThreshold: number | null,
  ): Promise<ReadonlyMap<string, PublicTeamFouls>> {
    const targets: { gameId: string; sides: readonly { id: string; sideKey: 'HOME' | 'AWAY' }[]; periodNumber: number; fromPeriod: number }[] = [];
    for (const fixture of fixtures) {
      if (fixture.game === null || (fixture.game.state !== 'LIVE' && fixture.game.state !== 'PAUSED')) continue;
      if (fixture.game.competitionConfig?.sportCode === 'football') continue;
      const periodNumber = resolveTeamFoulPeriod(fixture.game.periods);
      if (periodNumber === null) continue;
      targets.push({ gameId: fixture.game.id, sides: fixture.game.sides, periodNumber, fromPeriod: teamFoulFromPeriod(periodNumber, fixture.game.competitionConfig) });
    }
    if (targets.length === 0) return new Map();

    const events = await this.prisma.v1GameEvent.findMany({
      where: { gameId: { in: targets.map((t) => t.gameId) }, OR: [{ type: { in: ['FOUL', 'CARD'] } }, { reversesEventId: { not: null } }] },
      select: { id: true, gameId: true, type: true, sideId: true, participantId: true, period: true, sequence: true, reversesEventId: true, payload: true },
    });
    const eventsByGame = new Map<string, typeof events>();
    for (const event of events) {
      const list = eventsByGame.get(event.gameId) ?? [];
      list.push(event);
      eventsByGame.set(event.gameId, list);
    }

    const threshold = resolveTeamFoulThreshold(storedThreshold);
    const foulsByGame = new Map<string, PublicTeamFouls>();
    for (const target of targets) {
      const sideKeyById = new Map(target.sides.map((side) => [side.id, side.sideKey] as const));
      const { home, away } = tallyTeamFouls(eventsByGame.get(target.gameId) ?? [], sideKeyById, target.periodNumber, target.fromPeriod);
      foulsByGame.set(target.gameId, { periodNumber: target.periodNumber, threshold, home, away });
    }
    return foulsByGame;
  }

  /** Single-match twin of `loadLiveScores` above, for `getMatch`'s one fixture. */
  private async computeLiveScore(
    gameId: string,
    sides: readonly { id: string; sideKey: 'HOME' | 'AWAY' }[],
  ): Promise<GameScore> {
    const events = await this.prisma.v1GameEvent.findMany({
      // loadLiveScores 와 같은 이유로 범위를 좁힌다 — 단일 경기 조회라도 관전자
      // 폴링으로 반복 호출된다.
      where: { gameId, OR: [{ type: { in: ['GOAL', 'OWN_GOAL'] } }, { reversesEventId: { not: null } }] },
      select: { id: true, type: true, sideId: true, reversesEventId: true },
    });
    const sideKeyById = new Map(sides.map((side) => [side.id, side.sideKey] as const));
    return tallyLiveScore(events, sideKeyById);
  }

  /**
   * 라이브 경기의 팀 파울(진행 중인 피리어드 기준). 아직 시작한 피리어드가 없으면 null.
   * 기준(`threshold`)은 경기에 고정해 둔 값이 아니라 **지금 대회·리그에 저장된 값**을 읽는다 — 운영 콘솔(`games.service`)과
   * 같아서, 진행 중에 정보 수정으로 바꾼 기준이 다음 폴링부터 바로 바에 반영된다.
   * 관전자 폴링으로 반복 호출되는 경로라 FOUL·CARD 와 "되돌린 이벤트"만 읽는다(`computeLiveScore` 와 같은 이유).
   */
  private async computeLiveTeamFouls(
    gameId: string,
    sides: readonly { id: string; sideKey: 'HOME' | 'AWAY' }[],
    periods: Parameters<typeof resolveTeamFoulPeriod>[0],
    config: Parameters<typeof teamFoulFromPeriod>[1],
    storedThreshold: number | null,
  ): Promise<PublicTeamFouls | null> {
    if (config?.sportCode === 'football') return null;
    const periodNumber = resolveTeamFoulPeriod(periods);
    if (periodNumber === null) return null;
    const events = await this.prisma.v1GameEvent.findMany({
      where: { gameId, OR: [{ type: { in: ['FOUL', 'CARD'] } }, { reversesEventId: { not: null } }] },
      select: { id: true, type: true, sideId: true, participantId: true, period: true, sequence: true, reversesEventId: true, payload: true },
    });
    const sideKeyById = new Map(sides.map((side) => [side.id, side.sideKey] as const));
    const { home, away } = tallyTeamFouls(events, sideKeyById, periodNumber, teamFoulFromPeriod(periodNumber, config));
    return { periodNumber, threshold: resolveTeamFoulThreshold(storedThreshold), home, away };
  }

  private async buildEvents(
    gameId: string | null,
    sides: readonly { id: string; sideKey: 'HOME' | 'AWAY' }[],
    participants: readonly { id: string; sideId: string; userId: string | null; displayNameSnapshot: string; jerseyNumber: number | null }[],
    officialGoalEvents: Prisma.JsonValue | null,
    consentMap: Map<string, ParticipantConsentEligibility>,
    nameProfileByUserId: ReadonlyMap<string, ParticipantNameProfileRow>,
    isStaffBypass: boolean,
    officialParticipants?: readonly { participantId: string; sideId: string; cards: unknown }[],
  ) {
    if (gameId === null) return [];
    const recordedEvents = await this.prisma.v1GameEvent.findMany({
      where: { gameId },
      // 타임라인은 입력(append) 순서가 아니라 경기 시각순이어야 한다 -- sequence 는
      // 서버가 이벤트를 "받은" 순서일 뿐 경기 중 실제 발생 순서와 다를 수 있다
      // (알파 실측: CARD 4건 뒤에 더 이른 시각의 GOAL 이 붙어 나온 사고).
      // sequence 는 동시각(clockMs) tiebreak 용으로만 남긴다.
      orderBy: [{ period: 'asc' }, { clockMs: 'asc' }, { sequence: 'asc' }],
      select: {
        id: true,
        type: true,
        sideId: true,
        participantId: true,
        assistParticipantId: true,
        payload: true,
        period: true,
        clockMs: true,
        reversesEventId: true,
        sequence: true,
        correctsEventId: true,
        receivedAt: true,
      },
    });
    // MD-QA #187: 정정된 사건 시각을 반영하고 시각순을 다시 맞춘다(정정 행 자체는 사건이 아니다).
    const liveEvents = foldEventTimeCorrectionsInMatchOrder(recordedEvents);
    // 접기 전에 "처음 기록 시각"을 챙긴다 — 접은 뒤에는 정정 행이 없다. 공개 화면의 "정정" 표시용이다.
    const timeCorrections = summarizeEventTimeCorrections(recordedEvents);
    // Explicit correction snapshots replace live cards, including deletions.
    const events = officialParticipants === undefined ? liveEvents : [
      ...liveEvents.filter((event) => event.type !== 'CARD'),
      ...resolveResultCardEvents(officialParticipants, liveEvents).map((event) => ({
        id: event.id, type: 'CARD' as const, sideId: event.sideId, participantId: event.participantId,
        assistParticipantId: null, period: event.period ?? 1, clockMs: event.clockMs ?? (event.minute ?? 0) * 60000,
        officialPeriod: event.period ?? null,
        officialClockMs: event.clockMs ?? (event.minute === undefined ? null : event.minute * 60000),
        reversesEventId: null,
        payload: { card: event.card },
      })),
    ];
    const reversedIds = new Set(
      events.map((event) => event.reversesEventId).filter((id): id is string => id !== null),
    );
    const scoringTypes: ReadonlySet<V1GameEventType> = new Set(['GOAL', 'OWN_GOAL', 'CARD']);
    const revisionGoals = parseTournamentFixtureRevisionGoals(officialGoalEvents);
    const participantById = new Map(participants.map((participant) => [participant.id, participant] as const));
    // 홈/원정 매핑을 이 자리에서 서버가 직접 해준다 -- `sideId` 는 클라이언트에서
    // 재구성할 수 없는 내부 id 라서, 라인업(lineup)이 아직 공개되지 않은 경기라도
    // (아래 참고: 이름/등번호가 라인업 게이트와 독립인 것과 같은 이유로) 타임라인을
    // 홈/원정으로 나눠 보여줄 수 있어야 한다.
    const sideKeyById = new Map(sides.map((side) => [side.id, side.sideKey] as const));
    // 공식 스냅샷 골의 `id` 는 종료 시 복사된 `V1GameEvent.id` 라 스냅샷에는 없는 도움을 이벤트
    // 행에서 되찾는다. 운영자가 선수별 합계만 입력한 리그 스냅샷은 id 가 달라 매칭되지 않는다.
    const assistParticipantIdByEventId = new Map(
      events.map((event) => [event.id, event.assistParticipantId] as const),
    );
    const assistCtx = { participantById, consentMap, nameProfileByUserId, isStaffBypass };
    const eventRows = events
      .filter(
        (event) =>
          (scoringTypes.has(event.type) || event.type === 'SUBSTITUTION' || penaltyKickOf(event.payload) !== null) &&
          (!reversedIds.has(event.id) || (officialParticipants !== undefined && event.type === 'CARD')) &&
          // 공식 스냅샷이 있으면 골만 스냅샷에서 다시 만든다.
          (revisionGoals === null || (event.type !== 'GOAL' && event.type !== 'OWN_GOAL')),
      )
      .map((event) => {
        // 페널티킥 시도는 파울 기록에 붙어 있다 — 차는 쪽은 파울한 팀의 상대다.
        const kick = event.type === 'FOUL' ? penaltyKickOf(event.payload) : null;
        const subjectId = kick === null ? event.participantId : kick.kickerParticipantId;
        const sideId = kick === null ? event.sideId : (sides.find((side) => side.id !== event.sideId)?.id ?? event.sideId);
        const consent = subjectId === null ? undefined : consentMap.get(subjectId);
        // 동의(consent) 게이트는 lineup과 정확히 동일하게 적용한다 -- eligible 이
        // false 면 participantId 와 마찬가지로 이름/등번호도 null. `isStaffBypass`
        // (issue #377) 는 이 동의 게이트만 건너뛴다 -- `participant` 조회 자체는
        // 아래에서 그대로 하므로, 라인업 스냅샷에 없는 참가자(`participant` undefined)
        // 라면 스태프 우회가 켜져 있어도 이름을 지어내지 않고 그대로 null 이다.
        const eligible = resolveParticipantNameEligible(isStaffBypass, consent);
        // 이름은 buildLineup 과 동일한 방식(resolveParticipantDisplayName, 2026-08-18
        // 닉네임 기본 + 프로필 토글)으로 뽑되, buildLineup 의 lineupAt(라인업 공개 시각)
        // 게이트는 따르지 않는다 -- 그 게이트는 "경기 전 선발 명단 노출"을 막는 규칙이고,
        // 골/카드 이벤트는 경기가 시작된 뒤에만 발생하므로 득점자를 보여주는 것이 선발
        // 명단을 미리 흘리는 것이 아니다.
        const participant = subjectId === null ? undefined : participantById.get(subjectId);

        return {
          type: kick === null ? event.type : ('PENALTY_KICK' as const),
          cardColor: event.type === 'CARD' ? parseCardColor(event.payload) : null,
          sideId,
          ...(kick === null ? {} : { scored: kick.scored }),
          // 교체의 주어는 들어온 선수다. 나간 선수는 득점자와 같은 동의 규칙으로 따로 싣는다.
          ...(event.type === 'SUBSTITUTION' ? { out: presentEventAssist(outParticipantIdOf(event.payload), assistCtx) } : {}),
          ...(event.type === 'GOAL' && isPenaltyKickGoal(event.payload) ? { penaltyKick: true as const } : {}),
          // `sideId`는 스키마상 nullable(`String?`)이지만 GOAL/CARD 이벤트는 게임
          // 로직상 항상 한쪽 사이드에 귀속되므로 실질적으로는 null이 되지 않는다 --
          // 그래도 타입 안전을 위해 null이면 'away'로 접지(fail-safe)한다.
          side: sideKeyById.get(sideId ?? '') === 'HOME' ? ('home' as const) : ('away' as const),
          participantId: eligible ? subjectId : null,
          participantName: eligible
            ? subjectId === null
              ? null
              : resolveParticipantDisplayName(participant, nameProfileByUserId)
            : null,
          jerseyNumber: eligible ? (participant?.jerseyNumber ?? null) : null,
          profileHref: eligible ? resolveParticipantProfileHref(participant?.userId ?? null, consent) : null,
          assist: event.type === 'GOAL' ? presentEventAssist(event.assistParticipantId, assistCtx) : null,
          // 백필로 복원된 골은 `period: 1`로 저장돼 있지만 그건 컬럼이 non-null이라
          // 어쩔 수 없이 넣은 값이고 레거시 원본엔 전/후반 자체가 없었다 -- 그대로
          // 내보내면 이 타임라인이 `periodLabel(1)`="전반" 헤딩을 붙여 없던 사실을
          // 만든다. null이면 프론트가 이미 "기타" 구간으로 렌더한다.
          period: 'officialPeriod' in event ? event.officialPeriod : isPeriodUnknown(event.payload) ? null : event.period,
          // 백필로 복원된 "분 미상" 골은 `clockMs: 0`으로 저장돼 있으므로 그대로
          // 내보내면 "0:00 득점"이 된다 -- 표식이 있으면 시각을 아예 내리지 않는다
          // (`PublicMatchEvent.clockMs`는 이미 `number | null`이고, 프론트
          // `formatClock`/`isClockAbnormal`도 null을 "표시 없음"으로 다룬다).
          clockMs: 'officialClockMs' in event ? event.officialClockMs : isMinuteUnknown(event.payload) ? null : event.clockMs,
          timeCorrection: timeCorrections.get(event.id) ?? null,
        };
      })
      .sort(byUnknownLast);
    if (revisionGoals === null) return eventRows;
    // 공식 리비전 스냅샷은 분 단위(올림)만 저장하므로, 정정된 정확한 시각(예 9:30)은 접힌 사건 시각에서 되찾는다.
    // 스냅샷 분과 어긋나면(스냅샷이 다른 값으로 확정된 경우) 스냅샷 분을 그대로 쓴다.
    const liveClockById = new Map(liveEvents.map((live) => [live.id, live.clockMs] as const));
    const penaltyGoalIds = new Set(liveEvents.filter((live) => isPenaltyKickGoal(live.payload)).map((live) => live.id));
    const revisionRows = revisionGoals.map((event) => {
      const consent = event.participantId === null ? undefined : consentMap.get(event.participantId);
      const eligible = resolveParticipantNameEligible(isStaffBypass, consent);
      const participant =
        event.participantId === null ? undefined : participantById.get(event.participantId);

      return {
        type: event.ownGoal ? ('OWN_GOAL' as const) : ('GOAL' as const),
        cardColor: null,
        sideId: event.sideId,
        ...(event.id !== undefined && penaltyGoalIds.has(event.id) ? { penaltyKick: true as const } : {}),
        side: sideKeyById.get(event.sideId ?? '') === 'HOME' ? ('home' as const) : ('away' as const),
        participantId: eligible ? event.participantId : null,
        participantName: eligible
          ? event.participantId === null
            ? event.playerNameSnapshot ?? null
            : resolveParticipantDisplayName(participant, nameProfileByUserId)
          : null,
        jerseyNumber: eligible ? (participant?.jerseyNumber ?? null) : null,
        profileHref: eligible ? resolveParticipantProfileHref(participant?.userId ?? null, consent) : null,
        assist: event.ownGoal
          ? null
          : presentEventAssist(assistParticipantIdByEventId.get(event.id), assistCtx),
        period: event.period,
        clockMs:
          event.minute === null
            ? null
            : (() => {
                const live = liveClockById.get(event.id);
                return live !== undefined && Math.ceil(live / 60000) === event.minute ? live : event.minute * 60000;
              })(),
        // 공식 리비전 스냅샷의 골 id 는 종료 시 복사된 사건 id 라 같은 키로 정정 요약을 찾는다.
        timeCorrection: timeCorrections.get(event.id) ?? null,
      };
    });
    return [...eventRows, ...revisionRows].sort(byUnknownLast);
  }

  /**
   * 일정 카드 득점자 요약(D-24 확장) -- 페이지에 실린 모든 픽스처(예정/미정 전부)의
   * GOAL·CARD 이벤트를 한 번에 배치 조회한다. `loadLiveScores`와 같은 이유로 픽스처별
   * 쿼리를 피한다. `official_only`로 이미 끝난 경기도 득점자를 보여줘야 하므로
   * (schema 상 PUBLIC_LIVE 플래그는 LIVE 정책만 강등시킨다 -- `effectivePublicVisibilityMode`
   * 참고) `loadLiveScores`와 달리 이 메서드는 플래그로 게이팅하지 않고 항상 실행한다.
   * 이름/등번호로의 해석과 동의(consent) 게이팅은 호출자(`presentScheduleEntry`)가
   * `getMatch`의 `buildEvents`와 동일한 규칙으로 수행한다 -- 라인업 게이트와
   * 독립이라는 계약도 동일하게 유지된다.
   */
  private async loadScheduleEvents(
    fixtures: readonly FixtureScheduleRow[],
  ): Promise<ReadonlyMap<string, readonly ScheduleEventRow[]>> {
    const fixturesWithGame = fixtures.filter(
      (fixture): fixture is FixtureScheduleRow & { game: NonNullable<FixtureScheduleRow['game']> } =>
        fixture.game !== null,
    );
    if (fixturesWithGame.length === 0) return new Map();

    const gameIds = fixturesWithGame.map((fixture) => fixture.game.id);
    // WHERE 에 type:'GOAL' 을 걸면 안 된다. 취소를 나타내는 행은 GOAL 이 아니라
    // CORRECTION 이고 `reversesEventId` 를 그 CORRECTION 행이 들고 있어서, GOAL 만
    // 읽으면 reversedIds 가 항상 비어 취소된 골이 그대로 남는다(알파 실측: 골 2개인
    // 경기에서 GOAL 4행 중 2행이 CORRECTION 으로 취소됐는데 요약에 4개가 다 떴다).
    // 같은 파일의 buildEvents 는 전체를 읽고 *나중에* 타입을 거르는데, 여기만
    // 쿼리에서 걸러 규칙이 갈라졌던 것이다 — buildEvents 와 같은 순서로 맞춘다.
    const recordedEvents = await this.prisma.v1GameEvent.findMany({
      where: { gameId: { in: gameIds } },
      // buildEvents 와 같은 이유로 시각순 -- sequence 는 tiebreak 용으로만 남긴다.
      orderBy: [{ period: 'asc' }, { clockMs: 'asc' }, { sequence: 'asc' }],
      // `payload`는 백필의 `minuteKnown: false` 표식을 읽기 위한 것 -- buildEvents가
      // 이미 같은 이유로 payload를 읽는다. 빠뜨리면 일정 카드에서만 "0′"가 뜬다.
      select: { id: true, gameId: true, type: true, sideId: true, participantId: true, period: true, clockMs: true, reversesEventId: true, payload: true, sequence: true, correctsEventId: true },
    });
    // MD-QA #187: buildEvents 와 같은 규칙 — 정정 시각을 반영해 시각순을 다시 맞춘다.
    const events = foldEventTimeCorrectionsInMatchOrder(recordedEvents);
    const reversedIds = new Set(
      events.map((event) => event.reversesEventId).filter((id): id is string => id !== null),
    );
    const eventsByGame = new Map<string, typeof events>();
    for (const event of events) {
      // GOAL 과 CARD 만 일정 카드에 실린다 -- `buildEvents`(경기 상세 타임라인)가 고르는
      // 것과 정확히 같은 두 종류다. 취소(CORRECTION) 행은 `reversedIds` 를 만드는 데만
      // 쓰이고 자신은 요약에 들어가지 않는다.
      if (event.type !== 'GOAL' && event.type !== 'OWN_GOAL' && event.type !== 'CARD') continue;
      if (reversedIds.has(event.id)) continue;
      const list = eventsByGame.get(event.gameId) ?? [];
      list.push(event);
      eventsByGame.set(event.gameId, list);
    }

    const result = new Map<string, ScheduleEventRow[]>();
    for (const fixture of fixturesWithGame) {
      const sideKeyById = new Map(fixture.game.sides.map((side) => [side.id, side.sideKey] as const));
      const revisionGoals =
        fixture.game.currentOfficialRevision?.state === 'OFFICIAL'
          ? parseTournamentFixtureRevisionGoals(fixture.game.currentOfficialRevision.goalEvents)
          : null;
      const liveRows = eventsByGame.get(fixture.game.id) ?? [];
      const official = fixture.game.currentOfficialRevision;
      const cardRows: ScheduleEventRow[] = official?.state === 'OFFICIAL'
        ? resolveResultCardEvents(official.resultParticipants ?? [], liveRows).map((event) => ({
          type: 'CARD', cardColor: event.card,
          side: sideKeyById.get(event.sideId) === 'HOME' ? 'home' : 'away',
          participantId: event.participantId, playerNameSnapshot: null,
          period: event.period ?? null, clockMs: event.clockMs ?? (event.minute === undefined ? null : event.minute * 60000),
        })) : [];
      const rows: ScheduleEventRow[] = liveRows
        .filter((event) => official?.state !== 'OFFICIAL' || event.type !== 'CARD')
        .filter((event) => revisionGoals === null || event.type === 'CARD')
        .map((event) => ({
        type:
          event.type === 'CARD'
            ? ('CARD' as const)
            : event.type === 'OWN_GOAL'
              ? ('OWN_GOAL' as const)
              : ('GOAL' as const),
        // 카드 색상은 payload 에만 있다 -- `buildEvents` 와 같은 파서를 쓴다. GOAL 이거나
        // 색을 모르는 과거 payload 면 null 이고, 그때 프론트는 색 대신 중립 카드로 그린다.
        cardColor: event.type === 'CARD' ? parseCardColor(event.payload) : null,
        // sideId nullable 방어(위 buildEvents와 동일한 fail-safe 규칙).
        side: (sideKeyById.get(event.sideId ?? '') === 'HOME' ? 'home' : 'away') as 'home' | 'away',
        participantId: event.participantId,
        playerNameSnapshot: null,
        // buildEvents와 동일한 규칙 -- 백필 복원 골은 전/후반을 모른다.
        period: isPeriodUnknown(event.payload) ? null : event.period,
        // buildEvents와 동일한 규칙 -- 분 미상 골은 시각을 내리지 않는다.
        clockMs: isMinuteUnknown(event.payload) ? null : event.clockMs,
        }));
      rows.push(...cardRows);
      if (revisionGoals !== null) {
        rows.push(
          ...revisionGoals.map((event) => ({
            type: event.ownGoal ? ('OWN_GOAL' as const) : ('GOAL' as const),
            cardColor: null,
            side:
              sideKeyById.get(event.sideId) === 'HOME'
                ? ('home' as const)
                : ('away' as const),
            participantId: event.participantId,
            playerNameSnapshot: event.playerNameSnapshot,
            period: event.period,
            clockMs: event.minute === null ? null : event.minute * 60000,
          })),
        );
      }
      // 여기서는 `byUnknownLast` 로 다시 정렬하지 않는다 -- 일정 카드
      // (`schedule-content.tsx` 의 ScorerSummary)가 이미 `clockMs ?? MAX_SAFE_INTEGER`
      // 로 자기가 정렬하며 모르는 값을 뒤로 보낸다. 서버가 여기서 한 번 더 정렬하면
      // "DB가 준 순서를 그대로 넘긴다"는 이 메서드의 기존 계약만 흔들고(취소·재기록
      // 회귀 스펙이 그 순서를 고정하고 있다) 화면 결과는 달라지지 않는다.
      result.set(fixture.game.id, rows);
    }
    return result;
  }

  /**
   * `hideIdentity`(finding #57) -- 이 경기의 home/away를 가릴 때(모집 중 대회)는
   * 다음 경기의 팀명도 함께 가려야 한다. 쿼리 조건이 이 경기의 registrationId 중
   * 하나를 요구하므로, 반환되는 `next.home`/`next.away` 중 한쪽은 정의상 방금
   * 가린 두 팀 중 하나와 같은 팀이다 -- 가리지 않으면 재식별 경로가 된다.
   */
  private async findNextMatch(fixture: FixtureMatchRow, hideIdentity: boolean, publicLiveEnabled: boolean) {
    if (fixture.scheduledAt === null) return null;
    const registrationIds = [fixture.homeRegistrationId, fixture.awayRegistrationId].filter(
      (id): id is string => id !== null,
    );
    if (registrationIds.length === 0) return null;
    const canonical = await this.prisma.v1TournamentMatchDetails.findMany({
      where: {
        tournamentId: fixture.tournamentId,
        teamMatchId: { not: fixture.id },
        teamMatch: {
          deletedAt: null,
          startAt: { gt: fixture.scheduledAt },
          status: { notIn: ['cancelled', 'archived'] },
          game: { sourceType: 'TEAM_MATCH' },
        },
        OR: [{ homeRegistrationId: { in: registrationIds } }, { awayRegistrationId: { in: registrationIds } }],
      },
      select: {
        teamMatchId: true,
        round: true,
        homeRegistrationId: true,
        awayRegistrationId: true,
        homeRegistration: { select: { team: { select: { id: true, name: true } } } },
        awayRegistration: { select: { team: { select: { id: true, name: true } } } },
        teamMatch: {
          select: {
            startAt: true,
            status: true,
            game: { select: { visibilityPolicy: { select: { mode: true } } } },
          },
        },
      },
    });
    type NextCandidate = {
      id: string;
      round: string;
      scheduledAt: Date;
      homeRegistration: { team: { id: string; name: string } } | null;
      awayRegistration: { team: { id: string; name: string } } | null;
      visibilityMode: V1VisibilityMode;
    };
    const candidates = new Map<string, NextCandidate>();
    for (const row of canonical) {
      if (row.teamMatch.startAt === null) continue;
      if (row.teamMatch.startAt <= fixture.scheduledAt) continue;
      if (row.teamMatch.status === 'cancelled' || row.teamMatch.status === 'archived') continue;
      if (!registrationIds.includes(row.homeRegistrationId ?? '') && !registrationIds.includes(row.awayRegistrationId ?? '')) continue;
      candidates.set(row.teamMatchId, {
        id: row.teamMatchId,
        round: row.round,
        scheduledAt: row.teamMatch.startAt,
        homeRegistration: row.homeRegistration,
        awayRegistration: row.awayRegistration,
        visibilityMode: row.teamMatch.game?.visibilityPolicy?.mode ?? 'HIDDEN',
      });
    }
    const visibleCandidates = [...candidates.values()].filter(
      (candidate) => candidate.visibilityMode !== 'HIDDEN' &&
        effectivePublicVisibilityMode(candidate.visibilityMode, publicLiveEnabled) !== 'hidden',
    );
    const next = visibleCandidates.sort(
      (left, right) => left.scheduledAt.getTime() - right.scheduledAt.getTime() || left.id.localeCompare(right.id),
    )[0] ?? null;
    if (next === null) return null;
    return {
      fixtureId: next.id,
      round: next.round,
      scheduledAt: next.scheduledAt?.toISOString() ?? null,
      home: next.homeRegistration
        ? { teamId: hideIdentity ? null : next.homeRegistration.team.id, teamName: hideIdentity ? null : next.homeRegistration.team.name }
        : null,
      away: next.awayRegistration
        ? { teamId: hideIdentity ? null : next.awayRegistration.team.id, teamName: hideIdentity ? null : next.awayRegistration.team.name }
        : null,
    };
  }

  /**
   * 리그 경기 공개 기록 — `GET /league-matches/:leagueId/fixtures/:teamMatchId/record`.
   *
   * 리그 대진은 생성 즉시 TEAM_MATCH 소스의 V1Game 이 붙는다
   * (league-match-admin.service.ts generateFixtures) — 즉 골·카드 타임라인, 라인업,
   * 공식 리비전, 몰수 사유, MVP 가 대회 픽스처와 **같은 엔진에 이미 저장돼 있다**.
   * 이 메서드는 getMatch 와 동일한 게임 프로젝션을 리그 대진에 적용한다.
   *
   * **응답 필드명은 getMatch(프론트 PublicMatchDetail)와 동일하게 유지한다** — 프론트
   * MatchDetailContent 컴포넌트를 분기 없이 재사용하기 위해서다. 그래서 리그 값이
   * 대회 이름의 자리에 실린다:
   *   - `tournamentId`/`tournamentTitle` ← 리그 id/제목 (컴포넌트는 tournamentId 를
   *     nextMatch 링크에만 쓰는데 리그는 nextMatch=null 이라 잘못된 링크가 생길 수 없다)
   *   - `round` ← 'N주차' 라벨(string 계약 — 대회의 'group'/'semi' 자리),
   *     `groupName` ← null (헤더가 `groupName ?? round` 를 찍으므로 round 가 그대로 보인다)
   * 대회 전용 개념은 리그에 없는 값으로 고정한다: 스태프 실명 우회 없음(리그 운영자는
   * 어드민 화면에서 본다 — 여기 공개 화면은 동의 게이팅 그대로), 참가팀 가리기 없음
   * (리그 참가팀은 순위표에 항상 공개), `nextMatch`/`fieldName` 은 null.
   * `videos` 는 리그 대진 영상 저장소(V1TeamMatchVideo — 어드민이
   * /admin/league-matches/:leagueId/videos 에서 등록)에서 내린다.
   */
  async getLeagueFixtureRecord(leagueId: string, teamMatchId: string) {
    const league = await findPublicTournamentOnSurface(this.prisma, ['regular_league'], {
      where: { id: leagueId, deletedAt: null },
      select: { id: true, title: true, status: true, teamFoulThreshold: true, showTeamFouls: true },
    });
    // 참가팀을 감추는 리그(초안·접수 중)의 경기 기록은 팀·라인업이 본문이라 통째로 내보내지 않는다.
    if (league === null || shouldHideLeagueParticipants(league.status, false)) {
      throw new NotFoundException(LEAGUE_FIXTURE_NOT_FOUND);
    }

    const teamMatch = await this.prisma.v1TeamMatch.findFirst({
      where: { id: teamMatchId, leagueId, deletedAt: null, ...excludeUnfilledSlotFixturesWhere() },
      select: {
        id: true,
        leagueId: true,
        hostTeamId: true,
        approvedApplicantTeamId: true,
        startAt: true,
        ...PLACE_SELECT,
        status: true,
        hostTeam: { select: { id: true, name: true } },
        approvedApplicantTeam: { select: { id: true, name: true } },
        videos: { select: { id: true, title: true, url: true }, orderBy: { sortOrder: 'asc' } },
        field: { select: { name: true } },
        game: { select: GAME_MATCH_SELECT },
      },
    });
    if (teamMatch === null) {
      throw new NotFoundException(LEAGUE_FIXTURE_NOT_FOUND);
    }
    assertLeagueTeamMatchOperationalInvariant(teamMatch, leagueId);

    const publicLiveEnabled = await isPublicLiveEnabled(this.prisma);
    const policyMode: V1VisibilityMode = teamMatch.game?.visibilityPolicy?.mode ?? 'HIDDEN';
    const mode = effectivePublicVisibilityMode(policyMode, publicLiveEnabled);
    if (mode === 'hidden') {
      throw new NotFoundException(LEAGUE_FIXTURE_NOT_FOUND);
    }

    const currentRevisionState = normalizeRevisionState(teamMatch.game?.currentOfficialRevision?.state);
    const resultState = resolveResultState({
      currentRevisionState,
      supersedesId: teamMatch.game?.currentOfficialRevision?.supersedesId ?? null,
    });
    const status = publicTeamMatchStatus(teamMatch.game?.state ?? null, teamMatch.status);

    const officialScore = parseScore(teamMatch.game?.currentOfficialRevision?.score);
    const officialAt = teamMatch.game?.currentOfficialRevision?.officialAt ?? null;
    const showOfficialResult = currentRevisionState === 'OFFICIAL' && officialScore !== null && officialAt !== null;
    // getMatch 의 Lane 1 트윈 — 진행 중(라이브)인 리그 경기의 관중 스코어.
    const liveScore =
      !showOfficialResult && mode === 'live' && status === 'live' && teamMatch.game !== null
        ? await this.computeLiveScore(teamMatch.game.id, teamMatch.game.sides)
        : null;
    // Task 166: 세 자리(대회 상세·리그 경기·일정 카드)가 같은 삼항식을 복사해 두고
    // 있었다 — 한 곳만 고치면 나머지가 조용히 갈린다. 규칙은
    // `public-score-presentation.ts` 한 곳이 갖는다.
    const submittedScore = parseScore(
      teamMatch.game?.resultRevisions?.[0]?.state === 'SUBMITTED'
        ? teamMatch.game.resultRevisions[0].score
        : null,
    );
    const { scoreStatus, score } = resolvePublicScorePresentation({
      mode,
      showOfficialResult,
      officialScore,
      liveScore: liveScoreToPublicScore(liveScore),
      submittedScore,
    });
    const clock: PublicGameClock | null =
      mode === 'live' && !showOfficialResult ? resolveLiveClock(teamMatch.game?.periods ?? [], new Date()) : null;
    // getMatch 와 같은 이유로 status === 'live' 게이트가 하나 더 필요하다 — 그 주석 참고.
    const periodBreak: PublicPeriodBreak | null =
      mode === 'live' && !showOfficialResult && status === 'live'
        ? resolvePeriodBreak(teamMatch.game?.periods ?? [])
        : null;
    // getMatch 의 같은 이름 주석 참고.
    const endedPeriods: PublicEndedPeriod[] | null =
      mode === 'live' && !showOfficialResult && status === 'live'
        ? resolveEndedPeriods(teamMatch.game?.periods ?? [])
        : null;
    // getMatch 의 같은 이름 주석 참고 — 라이브 전용이고 리그가 표시를 껐으면 싣지 않는다.
    const teamFouls =
      league.showTeamFouls && mode === 'live' && !showOfficialResult && status === 'live' && teamMatch.game !== null
        ? await this.computeLiveTeamFouls(teamMatch.game.id, teamMatch.game.sides, teamMatch.game.periods, teamMatch.game.competitionConfig, league.teamFoulThreshold)
        : null;

    const participantIds = (teamMatch.game?.participants ?? []).map((participant) => participant.id);
    // getMatch 와 동일: 프로필 링크의 동의 확인 때문에 항상 조회한다(그쪽 주석 참고).
    const consentMap = await loadParticipantConsentEligibility(this.prisma, participantIds);
    const nameProfileByUserId = await loadParticipantNameProfiles(
      this.prisma,
      (teamMatch.game?.participants ?? []).map((participant) => participant.userId),
    );

    const lineup = buildLineup(
      { game: teamMatch.game, scheduledAt: teamMatch.startAt },
      mode,
      consentMap,
      nameProfileByUserId,
      false,
      true,
    );
    // finding #60: getMatch 와 동일한 창(종료~공식 확정 전)에 대한 트윈 게이트.
    const hidePendingOfficialEvents = status === 'ended' && !showOfficialResult;
    const events =
      mode === 'status_only' || hidePendingOfficialEvents
        ? []
        : await this.buildEvents(
            teamMatch.game?.id ?? null,
            teamMatch.game?.sides ?? [],
            teamMatch.game?.participants ?? [],
            teamMatch.game?.currentOfficialRevision?.state === 'OFFICIAL'
              ? teamMatch.game.currentOfficialRevision.goalEvents
              : null,
            consentMap,
            nameProfileByUserId,
            false,
            teamMatch.game?.currentOfficialRevision?.state === 'OFFICIAL'
              ? teamMatch.game.currentOfficialRevision.resultParticipants : undefined,
          );
    const mvp = buildMvp({ game: teamMatch.game }, mode, currentRevisionState, consentMap, nameProfileByUserId, false);

    const history =
      teamMatch.game === null
        ? []
        : await this.prisma.v1GameResultRevision.findMany({
            where: { gameId: teamMatch.game.id, state: { in: ['OFFICIAL', 'VOID'] } },
            orderBy: { revision: 'asc' },
            select: { revision: true, state: true, officialAt: true, reason: true, supersedesId: true },
          });

    const weekNumber = await this.resolveLeagueWeekNumber(leagueId, teamMatch.startAt);

    return {
      tournamentId: league.id,
      tournamentTitle: league.title,
      fixtureId: teamMatch.id,
      gameId: teamMatch.game?.id ?? null,
      // PublicMatchDetail.round 는 string 계약(대회는 'group'/'semi' 같은 라벨) —
      // 숫자를 그대로 내리면 소비처의 문자열 처리에서 깨진다(Copilot 리뷰 #747).
      round: `${weekNumber}주차`,
      fixtureNumber: 1,
      legNumber: 1,
      groupId: null,
      groupName: null,
      scheduledAt: teamMatch.startAt.toISOString(),
      venue: toPlaceView(teamMatch)?.name ?? null,
      place: toPlaceView(teamMatch),
      fieldName: teamMatch.field?.name ?? null,
      // 리그 대진은 등록(registration) 개념이 없다 — teamId 를 그대로 안정적 id 로 쓴다.
      home: { registrationId: teamMatch.hostTeam.id, teamId: teamMatch.hostTeam.id, teamName: teamMatch.hostTeam.name },
      away: teamMatch.approvedApplicantTeam
        ? {
            registrationId: teamMatch.approvedApplicantTeam.id,
            teamId: teamMatch.approvedApplicantTeam.id,
            teamName: teamMatch.approvedApplicantTeam.name,
          }
        : null,
      visibilityMode: mode,
      status,
      resultState,
      scoreStatus,
      score,
      clock,
      periodBreak,
      periodCount: gamePeriodCount(teamMatch.game),
      periodMinutes: gamePeriodMinutes(teamMatch.game),
      decider: gameDeciderFormat(teamMatch.game, null),
      substitutionMode: gameSubstitutionMode(teamMatch.game),
      endedPeriods,
      teamFouls,
      lineup,
      events,
      mvp,
      // getMatch 와 동일한 게이트 — 공식 결과가 공개된 몰수·중단만 사유를 내보낸다.
      // finding #58: mode !== 'status_only' 도 같은 이유로 함께 요구한다(getMatch 참고).
      outcome:
        mode !== 'status_only' && showOfficialResult && teamMatch.game?.currentOfficialRevision != null
          ? presentPublicOutcome(teamMatch.game.currentOfficialRevision, 'league')
          : null,
      pendingProjection: mode === 'live' && resultState === 'pending' && (status === 'live' || status === 'ended'),
      history: history.map((revision) => {
        // 몰수 사유는 운영자가 쓴 자유 텍스트라 공개하지 않는다 — league-match-forfeit.service
        // 의 명시 계약("읽는 쪽은 boolean 만 만들고 문자열은 버려야 한다"). 마커만 벗겨
        // 원문을 그대로 내보내던 것이 결함이었다: 위 outcome 필드가 몰수 사실(boolean)을
        // 이미 전달하므로, history 에서는 이 리비전의 사유를 통째로 null 로 만든다.
        //
        // `.includes` 여야 한다(`.startsWith` 아님). 정상 결과를 나중에 몰수로 '정정'하면
        // reason 이 `[LEAGUE_RESULT_CORRECTION] [LEAGUE_FORFEIT] <운영자 자유 텍스트>` 가
        // 되어 마커가 맨 앞이 아니다 — startsWith 로는 이 경우가 아래 분기로 떨어져
        // 마커만 벗겨진 운영자 원문이 그대로 공개됐다. 바로 위 outcome.isForfeit 판정이
        // 이미 `.includes` 를 쓰고 있어서 같은 파일 안에서 판정 기준이 어긋나 있었다.
        if (revision.reason?.includes(FORFEIT_REASON_MARKER)) {
          return {
            revision: revision.revision,
            state: revision.state,
            officialAt: revision.officialAt?.toISOString() ?? null,
            reason: null,
            isCorrection: revision.supersedesId !== null,
          };
        }
        return {
          revision: revision.revision,
          state: revision.state,
          officialAt: revision.officialAt?.toISOString() ?? null,
          // 리그 결과 입력·정정 경로의 감사용 코드 마커("[LEAGUE_RESULT_ENTRY] ...")와 어드민
          // 빠른 결과의 "[quick-result]" 는 reason 앞에 붙어 저장된다 — 표시에서만 연속으로
          // 전부 벗긴다(DB 원문은 그대로). 몰수 마커가 섞인 리비전은 위 분기에서 이미 통째로
          // null 이 되므로 여기 오는 것은 공개해도 되는 사유뿐이다.
          reason: displayRevisionReason(revision.reason),
          isCorrection: revision.supersedesId !== null,
        };
      }),
      videos: teamMatch.videos.map((video) => ({ id: video.id, title: video.title, url: video.url })),
      nextMatch: null,
    };
  }

  /** 주차 계산의 형제 집합 — 취소·가려진 경기까지 포함한 비삭제 전체(`leagueFixtureListWhere`, 게이트 없음). */
  private async loadLeagueSiblingStartAts(leagueId: string): Promise<Date[]> {
    const rows = await this.prisma.v1TeamMatch.findMany({ where: leagueFixtureListWhere(leagueId), select: { startAt: true } });
    return rows.map((row) => {
      if (row.startAt === null) {
        throw new InternalServerErrorException({
          code: 'LEAGUE_FIXTURE_INVALID',
          message: '리그 경기의 시작 시간이 없습니다.',
          leagueId,
        });
      }
      return row.startAt;
    });
  }

  /**
   * 주차 라벨 — `league-week-number.ts` 의 단일 규칙(KST 달력 주, 경기가 있는 주만 센다).
   * 리그 상세 화면(league-fixture-detail-client)의 클라이언트 파생과 같은 규칙이다 — 같은 경기가
   * 화면마다 다른 주차로 불리면 안 된다.
   */
  private async resolveLeagueWeekNumber(leagueId: string, startAt: Date): Promise<number> {
    const fixtures = await this.prisma.v1TeamMatch.findMany({
      // 이후 주차의 대진은 이 경기의 순번에 영향을 주지 않는다 — 더 이른 주의 대진은
      // 전부 startAt 이 더 작고, 같은 주의 늦은 대진은 잘려도 그 주 자체가 이 경기로 이미
      // 세어진다. 라이브 폴링(10초)마다 리그 전체를 훑지 않기 위한
      // 범위 축소다(Copilot 리뷰 #747).
      where: { leagueId, deletedAt: null, startAt: { lte: startAt } },
      select: { startAt: true },
    });
    const scheduledFixtures = fixtures.map((fixture): { startAt: Date } => {
      if (fixture.startAt === null) {
        throw new InternalServerErrorException({
          code: 'LEAGUE_FIXTURE_INVALID',
          message: '리그 경기의 시작 시간이 없습니다.',
          leagueId,
        });
      }
      return { startAt: fixture.startAt };
    });
    return leagueWeekCounter(scheduledFixtures.map((fixture) => fixture.startAt))(startAt);
  }
}

/**
 * 팀매치(리그 대진)의 공개 진행 상태 — 취소를 먼저 반영한 뒤 게임 상태를 따른다.
 * 게임이 없을 때의 축만 TournamentFixtureStatus 대신 V1TeamMatchStatus 다.
 * 리그 대진은 생성 즉시 V1Game 이 붙으므로 이 폴백은 방어용이다(pre-Task-6 행 등).
 */
const TEAM_MATCH_STATUS_TO_PUBLIC_STATUS: Record<V1TeamMatchStatus, 'scheduled' | 'live' | 'ended' | 'cancelled'> = {
  recruiting: 'scheduled',
  closed: 'scheduled',
  matched: 'scheduled',
  completed: 'ended',
  cancelled: 'cancelled',
  // 보관(archived)은 끝난 경기의 정리 상태다 — 취소로 보이면 치러진 기록과 모순된다.
  archived: 'ended',
};

function publicTeamMatchStatus(gameState: V1GameState | null, teamMatchStatus: V1TeamMatchStatus) {
  if (gameState !== null) {
    return publicFixtureStatus({
      gameState,
      fixtureStatus: teamMatchStatus === 'cancelled' ? 'cancelled' : 'scheduled',
    });
  }
  return TEAM_MATCH_STATUS_TO_PUBLIC_STATUS[teamMatchStatus] ?? 'scheduled';
}

function normalizeRevisionState(state: V1GameResultRevisionState | undefined): 'OFFICIAL' | 'VOID' | null {
  return state === 'OFFICIAL' || state === 'VOID' ? state : null;
}

// 대회 참가자 이름 공개 정책(2026-08-13 결정 → 2026-08-18 갱신)과 그 판정 함수
// (`isTournamentParticipantNameGatingReverted`/`resolveParticipantNameEligible`/
// `resolveParticipantDisplayName`)은 이제 `./participant-name-gating`가 소유한다 --
// 팀 전적 API(D-24 확장)의 이벤트 요약도 정확히 같은 규칙을 써야 해서 옮겼다
// (그 파일의 doc comment에 전체 정책 문서가 그대로 있다).

/**
 * `hideIdentity`(참가팀 공개 정책 통일, fix/v1-publish) -- true면 어느 팀이 이 경기의
 * home/away인지(teamId/teamName)를 가린다. registrationId는 그대로 남긴다(대회
 * 등록 단위 식별자일 뿐, `/teams/:id` 같은 공개 팀 조회로 실명을 되찾을 수 있는
 * teamId와 달리 그 자체로는 재식별 경로가 없다) -- "이 슬롯에 팀이 배정돼 있다"는
 * 사실 자체는 숨기지 않고, 그 팀이 누구인지만 가린다.
 */
function presentSide(
  registrationId: string | null,
  registration: { team: { id: string; name: string } } | null,
  hideIdentity: boolean,
): { registrationId: string; teamId: string | null; teamName: string | null } | null {
  if (registrationId === null || registration === null) return null;
  return {
    registrationId,
    teamId: hideIdentity ? null : registration.team.id,
    teamName: hideIdentity ? null : registration.team.name,
  };
}

/**
 * 리그 대진 상태 -> 대회 픽스처 상태. **두 enum 을 전부 적는다**(부분 매핑 + 폴백 금지) --
 * 리그 상태가 늘어나면 여기서 컴파일이 깨져야 한다. 폴백을 두면 새 상태가 조용히
 * `scheduled` 로 흘러 화면이 끝난 경기를 예정으로 그린다.
 *
 * `archived` 는 **끝난 경기의 보관** 이므로 `completed` 다 -- `cancelled` 로 보내면 순위에서
 * 빠진 것처럼 읽힌다.
 *
 * 취소 상태는 게임 유무와 무관하게 우선한다. 나머지는 `publicFixtureStatus` 가 게임이
 * 있으면 `gameState` 를 보고, 리그 대진은 **생성 즉시 게임이 붙는다**. 그래도 정확해야 한다 --
 * 게임 생성 전 창이 존재하고, 그 창의 화면이 틀리면 원인을 찾기 어렵다.
 */
const LEAGUE_STATUS_TO_FIXTURE_STATUS: Record<V1TeamMatchStatus, TournamentFixtureStatus> = {
  recruiting: 'scheduled',
  closed: 'scheduled',
  matched: 'scheduled',
  cancelled: 'cancelled',
  completed: 'completed',
  archived: 'completed',
};

/**
 * 리그 대진 조회 select. **게임 부분은 대회와 같은 것을 그대로 쓴다**
 * (`GAME_MATCH_SELECT`) -- 점수/시계/득점자/몰수 표시가 대회와 리그에서
 * 갈리지 않게 하려면 **같은 필드를 읽어 같은 함수에 넣는** 수밖에 없다. 여기서 필드를
 * 손으로 다시 적으면 한쪽만 고쳐지는 날이 온다.
 */
const LEAGUE_SCHEDULE_SELECT = {
  id: true,
  leagueId: true,
  startAt: true,
  ...PLACE_SELECT,
  field: { select: { id: true, name: true } },
  status: true,
  hostTeamId: true,
  approvedApplicantTeamId: true,
  hostTeam: { select: { id: true, name: true } },
  approvedApplicantTeam: { select: { id: true, name: true } },
  videos: { select: { id: true } },
  game: {
    select: {
      ...GAME_MATCH_SELECT,
      // `bucketLeagueFixtures` 가 확정 사실을 찾을 때 쓴다(순위 계산 입력).
      currentOfficialRevisionId: true,
    },
  },
} as const;

type LeagueScheduleRow = Prisma.V1TeamMatchGetPayload<{ select: typeof LEAGUE_SCHEDULE_SELECT }>;

/**
 * 대진마다 주차 번호를 매긴다. **한 번에 계산한다** -- `resolveLeagueWeekNumber` 는 대진
 * 하나마다 쿼리를 던지므로 목록에 쓰면 N+1 이 된다. 규칙은 둘 다 `league-week-number.ts` 하나다
 * (KST 달력 주, 경기가 있는 주만 센다). 프론트의 리그 상세도 같은 규칙을 쓴다 — 규칙이 갈리면
 * **같은 경기가 화면마다 다른 주차로 불린다.**
 *
 * @param siblingStartAts 주차를 세는 날짜 집합 -- 표시 목록이 아니라 비삭제 전체(가려진 경기 포함).
 */
function leagueWeekNumbers(siblingStartAts: readonly Date[], fixtures: readonly { startAt: Date }[]): number[] {
  const weekOf = leagueWeekCounter(siblingStartAts);
  return fixtures.map((fixture) => weekOf(fixture.startAt));
}

/**
 * 리그 대진 -> 대회 일정 행. **어댑터다** -- 변환만 하고 표현은 `presentScheduleEntry` 가
 * 그대로 한다. 점수 공개 게이트, 라이브 스코어 집계, 몰수 표시, 득점자 동의 게이팅이
 * 100 줄쯤 되는데 그걸 리그용으로 복제하면 두 벌이 되고 한쪽만 고쳐진다.
 *
 * 리그에 없는 대회 개념은 값으로 고정한다:
 * - `round` <- 'N주차'. **비울 수 없다** -- `schedule-grouping.ts` 가 `round.startsWith('조별')`
 *   로 단계를 가르고(null 이면 던진다), `groupName` 이 없으면 이 값이 **그룹 제목으로 보인다.**
 * - `groupName`/`groupId` <- null. 그래서 위 `round` 가 제목이 되어 **주차별로 묶인 일정**이
 *   된다 -- 리그에 자연스러운 구획이고, `getLeagueFixtureRecord` 가 이미 쓰는 규약이다.
 * - `legNumber` <- 1, `field` <- canonical TeamMatch field (리그·대회 공통 경기장).
 * - `homeRegistrationId` <- **teamId**. 리그엔 참가 등록이 없어 팀 id 를 안정 식별자로 쓴다 --
 *   `getLeagueFixtureRecord` 의 선례와 같다. 여기서 `registrationId` 는 소비처가 **행을
 *   식별하는 값** 으로만 쓰므로 이름과 내용이 갈리지 않는다(통합 순위 행은 그 값을 나중에
 *   등록 조회에 쓸 수 있어 반대로 판단한다 -- `leagueOverallStandings` 주석).
 *
 * ⚠️ **팀명을 null 로 두지 않는다.** 화면(`schedule-content.tsx:736`)이 팀명 null 을 보고
 * *"팀명이 가려졌다"* 배너를 띄우는데, 대회의 null 은 **가림** 이고 리그의 null 은 **미정**
 * 이라 화면이 둘을 구분하지 못한다. 상대가 아직 없는 대진은 팀명이 null 인 side 가 아니라
 * **side 자체가 null** 이 되므로(아래 `approvedApplicantTeamId === null`) 그 배너를 밟지 않는다.
 */
function toLeagueScheduleRow(
  fixture: ResolvedLeagueTeamMatchOperationalRow<LeagueScheduleRow>,
  weekNumber: number,
  fixtureNumber: number,
) {
  return {
    id: fixture.id,
    round: `${weekNumber}주차`,
    fixtureNumber,
    legNumber: 1,
    groupId: null,
    scheduledAt: fixture.startAt,
    venue: toPlaceView(fixture)?.name ?? null,
    place: toPlaceView(fixture),
    status: LEAGUE_STATUS_TO_FIXTURE_STATUS[fixture.status],
    homeRegistrationId: fixture.hostTeamId,
    awayRegistrationId: fixture.approvedApplicantTeamId,
    homeRegistration: { team: fixture.hostTeam },
    awayRegistration: fixture.approvedApplicantTeam === null ? null : { team: fixture.approvedApplicantTeam },
    group: null,
    field: fixture.field,
    homeDisplayLabel: null,
    awayDisplayLabel: null,
    homeSourceLabel: null,
    awaySourceLabel: null,
    homeSlot: null,
    awaySlot: null,
    videos: fixture.videos,
    game: fixture.game,
  };
}

type LeagueTeamMatchOperationalRow = {
  leagueId: string | null;
  startAt: Date | null;
  hostTeamId: string | null;
  hostTeam: { id: string; name: string } | null;
  approvedApplicantTeamId: string | null;
  approvedApplicantTeam: { id: string; name: string } | null;
};

type ResolvedLeagueTeamMatchOperationalRow<T extends LeagueTeamMatchOperationalRow> = T & {
  leagueId: string;
  startAt: Date;
  hostTeamId: string;
  hostTeam: { id: string; name: string };
};

/**
 * A TeamMatch is nullable because tournament/TBD matches share the table. A regular-league
 * public row has a stronger persisted contract, however: it must be scheduled and have a home
 * team. Prisma cannot infer those facts from the league predicate, so prove them immediately
 * after every league query instead of using assertions or silently dropping malformed rows.
 */
function assertLeagueTeamMatchOperationalInvariant<T extends LeagueTeamMatchOperationalRow>(
  row: T,
  leagueId: string,
): asserts row is ResolvedLeagueTeamMatchOperationalRow<T> {
  if (
    row.leagueId !== leagueId ||
    row.startAt === null ||
    row.hostTeamId === null ||
    row.hostTeam === null ||
    row.hostTeam.id !== row.hostTeamId ||
    (row.approvedApplicantTeamId === null
      ? row.approvedApplicantTeam !== null
      : row.approvedApplicantTeam?.id !== row.approvedApplicantTeamId)
  ) {
    throw new InternalServerErrorException({
      code: 'LEAGUE_FIXTURE_INVALID',
      message: '리그 경기의 필수 운영 정보가 없습니다.',
      leagueId,
      matchId: 'id' in row && typeof row.id === 'string' ? row.id : undefined,
    });
  }
}

/** 경기의 정규 피리어드 수. 경기 레코드가 없거나 설정을 읽을 수 없으면 null — 화면은 지금 동작을 유지한다. */
function gamePeriodCount(game: { competitionConfig?: { periods: Prisma.JsonValue } | null } | null | undefined): number | null {
  return regularPeriodCount(game?.competitionConfig?.periods);
}

/**
 * 경기의 정규 피리어드별 길이(분, 연장 제외). 화면이 "단판 20분"·"전·후반 15분"을 적는 데 쓴다.
 * 경기 레코드가 없거나 길이를 읽을 수 없으면 null — 화면은 그때 경기 방식 줄을 그리지 않는다.
 */
function gamePeriodMinutes(game: { competitionConfig?: { periods: Prisma.JsonValue } | null } | null | undefined): number[] | null {
  return regularPeriodMinutes(game?.competitionConfig?.periods);
}

/** 대회 경기의 단계 — 조 없는 대진은 라운드 이름으로 읽는다(`readTeamMatchKnockoutFacts` 와 같은 기준). */
function fixtureStagePhase(fixture: { group: { phase: string } | null; round: string }): string | null {
  return competitionStagePhase({ phase: fixture.group?.phase as V1TournamentGroupPhase | undefined, round: fixture.round });
}

/**
 * 동점이면 승자를 가리는 경기의 연장 길이·승부차기 인원. 조별리그 경기와 무승부로 끝나는 리그·친선은 null 이다
 * (`readTeamMatchKnockoutFacts` 와 같은 판정 — 결선 단계이거나, 「승부 가리기」를 켠 리그).
 */
function gameDeciderFormat(
  game: { competitionConfig?: { periods: Prisma.JsonValue; result: Prisma.JsonValue } | null } | null | undefined,
  phase: string | null,
): { extraMinutes: number[]; shootoutKicks: number } | null {
  const config = game?.competitionConfig;
  if (!config) return null;
  const applies = phase === null ? parseDrawDecider(config.result).enabled : phase !== 'group';
  if (!applies) return null;
  return { extraMinutes: extraPeriodMinutes(config.periods), shootoutKicks: parseResultPolicy(config.result).initialKicks };
}

/**
 * 경기의 교체 방식. 풋살처럼 교체를 기록하지 않는 롤링 교체면 `'rolling'`, 그 밖에는 `'limited'`.
 * 화면이 "퇴장 뒤 2분 또는 상대 득점까지" 패널티 줄을 켤지 가르는 값이고, 운영 콘솔이 `substitutionPolicy.mode`로
 * 같은 줄을 켜는 것과 같은 설정 키(`lineup.substitutions`)를 같은 파서로 읽는다.
 * 경기 레코드나 설정 스냅샷이 없으면 null — 화면은 그때 패널티 줄을 그리지 않는다(종목을 지어내지 않는다).
 */
function gameSubstitutionMode(
  game: { competitionConfig?: { lineup: Prisma.JsonValue } | null } | null | undefined,
): 'limited' | 'rolling' | null {
  const config = game?.competitionConfig;
  if (config === null || config === undefined) return null;
  return parseLineupLimits(config.lineup).substitutions;
}

function presentScheduleEntry(
  fixture: FixtureScheduleRow,
  publicLiveEnabled: boolean,
  liveScoreByGameId: ReadonlyMap<string, GameScore>,
  eventsByGameId: ReadonlyMap<string, readonly ScheduleEventRow[]>,
  consentMap: Map<string, ParticipantConsentEligibility>,
  nameProfileByUserId: ReadonlyMap<string, ParticipantNameProfileRow>,
  now: Date,
  hideIdentity: boolean,
  scope: 'tournament' | 'league',
  liveTeamFoulsByGameId: ReadonlyMap<string, PublicTeamFouls> = new Map(),
) {
  const policyMode: V1VisibilityMode = fixture.game?.visibilityPolicy?.mode ?? 'HIDDEN';
  const mode = effectivePublicVisibilityMode(policyMode, publicLiveEnabled);
  if (mode === 'hidden') return null;

  const currentRevisionState = normalizeRevisionState(fixture.game?.currentOfficialRevision?.state);
  const officialScore = parseScore(fixture.game?.currentOfficialRevision?.score);
  const showOfficialResult = currentRevisionState === 'OFFICIAL' && officialScore !== null;
  const status = publicFixtureStatus({ gameState: fixture.game?.state ?? null, fixtureStatus: fixture.status });
  // Lane 1 fix (관중 라이브 스코어): while genuinely LIVE and no official
  // revision exists yet, use the GOAL-event tally instead of leaving the score
  // null -- see `public-live-score.ts`'s doc comment for why
  // `currentOfficialRevision` alone silently hid every in-progress score.
  // Gated to `mode === 'live'` only: `official_only` deliberately withholds any
  // numeric score before officialization (frozen visibility matrix).
  const liveScore =
    !showOfficialResult && mode === 'live' && status === 'live' && fixture.game !== null
      ? (liveScoreByGameId.get(fixture.game.id) ?? null)
      : null;
  // getMatch 의 트윈 — 규칙은 `public-score-presentation.ts` 한 곳이 갖는다(Task 166).
  const submittedScore = parseScore(
    fixture.game?.resultRevisions?.[0]?.state === 'SUBMITTED' ? fixture.game.resultRevisions[0].score : null,
  );
  const { scoreStatus, score } = resolvePublicScorePresentation({
    mode,
    showOfficialResult,
    officialScore,
    liveScore: liveScoreToPublicScore(liveScore),
    submittedScore,
  });
  const clock: PublicGameClock | null =
    mode === 'live' && !showOfficialResult ? resolveLiveClock(fixture.game?.periods ?? [], now) : null;
  // `status === 'live'` 게이트가 `clock`보다 하나 더 필요한 이유는 getMatch의 쌍둥이
  // 주석(위)과 동일하다 -- `resolvePeriodBreak`는 피리어드가 전부 ENDED면 값을 반환하므로
  // 게이트 없이는 종료된 경기 카드에도 "정규 시간 종료"가 실린다.
  const periodBreak: PublicPeriodBreak | null =
    mode === 'live' && !showOfficialResult && status === 'live'
      ? resolvePeriodBreak(fixture.game?.periods ?? [])
      : null;

  // 경기 이벤트 요약 -- `status_only`는 결과 자체를 숨기므로 골·카드 요약도 함께 숨긴다.
  // "이름이 보이는가" 게이팅 규칙은 getMatch의 buildEvents와 정확히 동일하다: 동의
  // (consent)가 eligible일 때만 이름을 채우고, 아니면 시간만 남긴다. "보이면 어떤
  // 이름인가"는 resolveParticipantDisplayName(2026-08-18 닉네임 기본 + 프로필 토글)이
  // 정한다.
  // finding #60: getMatch/getLeagueFixtureRecord와 동일한 트윈 게이트 — 종료됐지만
  // 아직 공식 확정 전인 경기는 score가 이미 null(위 clock 게이트 참고)이므로 득점자
  // 요약도 함께 비운다.
  const hidePendingOfficialEvents = status === 'ended' && !showOfficialResult;
  const participantById = new Map((fixture.game?.participants ?? []).map((p) => [p.id, p] as const));
  const summarizedEvents =
    mode === 'status_only' || hidePendingOfficialEvents || fixture.game === null
      ? []
      : (eventsByGameId.get(fixture.game.id) ?? []).map((raw) => {
          const consent = raw.participantId === null ? undefined : consentMap.get(raw.participantId);
          // 일정 카드 이벤트 요약은 스태프 우회가 없는 화면이라 항상 isStaffBypass=false
          // 로 호출한다(되돌린 상태에서도 기존 동작 그대로).
          const eligible = resolveParticipantNameEligible(false, consent);
          const participant = raw.participantId === null ? undefined : participantById.get(raw.participantId);
          return {
            type: raw.type,
            cardColor: raw.cardColor,
            side: raw.side,
            participantName: eligible
              ? raw.participantId === null
                ? raw.playerNameSnapshot ?? null
                : resolveParticipantDisplayName(participant, nameProfileByUserId)
              : null,
            jerseyNumber: eligible ? (participant?.jerseyNumber ?? null) : null,
            period: raw.period,
            clockMs: raw.clockMs,
          };
        });
  // `scorers`는 골만 담는 기존 계약 그대로 유지한다(`type`/`cardColor` 없이) -- 이미
  // 배포된 클라이언트가 이 배열의 length 를 골 수로 읽고 있어 카드가 섞이면 곧장 오독이 된다.
  const scorers = summarizedEvents
    .filter((event) => event.type === 'GOAL' || event.type === 'OWN_GOAL')
    .map(({ type, cardColor: _cardColor, ...goal }) =>
      type === 'OWN_GOAL' ? { ...goal, ownGoal: true as const } : goal,
    );
  const cards = summarizedEvents
    .filter((event) => event.type === 'CARD')
    .map(({ type: _type, ...card }) => card);

  return {
    fixtureId: fixture.id,
    displayTitle: fixture.displayTitle ?? null,
    round: fixture.round,
    fixtureNumber: fixture.fixtureNumber,
    legNumber: fixture.legNumber,
    groupId: fixture.groupId,
    groupName: fixture.group?.name ?? null,
    scheduledAt: fixture.scheduledAt?.toISOString() ?? null,
    venue: fixture.venue,
    place: fixture.place,
    // finding #76: fieldId도 함께 내려준다 -- 위 canonical schedule select의 field.id 참고.
    // 소비처(my-staff-fixtures-client.tsx)가 이제 이 값으로 담당 경기를 매칭한다
    // (이름은 유일하지 않아 동명 필드가 생기면 오배정된다).
    fieldId: fixture.field?.id ?? null,
    fieldName: fixture.field?.name ?? null,
    home: presentSide(fixture.homeRegistrationId, fixture.homeRegistration, hideIdentity),
    away: presentSide(fixture.awayRegistrationId, fixture.awayRegistration, hideIdentity),
    // Shown instead of "TBD" when a side has no team yet; null once a team exists.
    homeSlotLabel: fixture.homeRegistration === null ? publicFixtureSideLabel(fixture.homeSlot, fixture.homeDisplayLabel) ?? fixture.homeSourceLabel : null,
    awaySlotLabel: fixture.awayRegistration === null ? publicFixtureSideLabel(fixture.awaySlot, fixture.awayDisplayLabel) ?? fixture.awaySourceLabel : null,
    visibilityMode: mode as EffectiveMode,
    status,
    resultState: resolveResultState({
      currentRevisionState,
      supersedesId: fixture.game?.currentOfficialRevision?.supersedesId ?? null,
    }),
    scoreStatus,
    score,
    clock,
    periodBreak,
    periodCount: gamePeriodCount(fixture.game),
    periodMinutes: gamePeriodMinutes(fixture.game),
    decider: gameDeciderFormat(fixture.game, fixtureStagePhase(fixture)),
    scorers,
    cards,
    teamFouls:
      mode === 'live' && !showOfficialResult && status === 'live' && fixture.game !== null
        ? (liveTeamFoulsByGameId.get(fixture.game.id) ?? null)
        : null,
    // **이 뷰의 점수 공개 게이트를 그대로 따른다.** outcome 전용 조건을 따로 만들지
    // 않는 이유: 목록이 `0:0` 은 보여주면서 그게 몰수라는 사실만 감추면, 이 필드를
    // 추가한 목적 자체가 무너진다 — 점수와 사유는 함께 나가거나 함께 빠져야 한다.
    // finding #58: 그 "점수 공개 게이트"는 `showOfficialResult` 단독이 아니라 위 1630줄
    // `score`가 실제로 쓰는 `mode === 'status_only' ? null : ...`까지 포함해야 이
    // 주석의 의도가 실제로 지켜진다 — `showOfficialResult`만 보면 status_only 모드에서
    // score=null인데 outcome은 그대로 새는 자기모순이 생겼었다.
    //
    // 알려진 차이: 상세(`getMatch`)의 `showOfficialResult` 는 `officialAt !== null` 까지
    // 요구하지만 이 목록은 요구하지 않는다(이 PR 이전부터 **점수**에 대해 그랬다). 따라서
    // `officialAt` 이 빈 레거시 OFFICIAL 리비전은 목록에만 점수와 사유가 함께 뜬다. 그
    // 게이트 차이를 좁히는 것은 기존 점수 노출 동작을 바꾸는 별개 변경이라 여기서 하지
    // 않는다(`schedule-scorers.spec.ts` 가 현재 동작을 고정한다).
    outcome:
      mode !== 'status_only' &&
      showOfficialResult &&
      fixture.game?.currentOfficialRevision != null
        ? presentPublicOutcome(fixture.game.currentOfficialRevision, scope)
        : null,
    hasVideo: fixture.videos.length > 0,
  };
}

// 대회 픽스처(FixtureMatchRow)와 리그 대진 행이 구조적으로 공유하는 최소 형태 —
// 이 두 빌더는 게임(V1Game) 필드와 킥오프 시각만 읽는다.
function buildLineup(
  fixture: { game: GameMatchRow | null; scheduledAt: Date | null },
  mode: EffectiveMode,
  consentMap: Map<string, ParticipantConsentEligibility>,
  nameProfileByUserId: ReadonlyMap<string, ParticipantNameProfileRow>,
  isStaffBypass: boolean,
  allowAutomaticRoster = false,
) {
  if (fixture.game === null) return null;
  if (mode === 'status_only') return null;
  if (
    mode === 'live' &&
    !isLineupPublished(
      { lineupAt: fixture.game.visibilityPolicy?.lineupAt ?? null, scheduledAt: fixture.scheduledAt },
      new Date(),
    )
  ) {
    return null;
  }

  type ParticipantRow = GameMatchRow['participants'][number];
  // 저장할 때마다 immutable lineup revision과 participant snapshot이 새로
  // 생긴다. 전체 participant를 side로만 묶으면 과거 저장본까지 합쳐지므로,
  // lineups에서 side별 가장 큰 revision의 id 하나만 선택한다. DB 반환 순서에
  // 기대지 않아 조회 옵션이 바뀌어도 최신 저장본 계약을 유지한다.
  //
  // `state`도 함께 걸러야 한다 — 대진이 생성되면 등록 명단 전원을 담은
  // revision 1 DRAFT가 자동으로 깔리고, 팀이 제출을 마치기 전까지는 그게 항상
  // "가장 큰 revision"이다. state를 안 보면 관중에게는 아직 제출되지 않은
  // 초안(등록 선수 전원, 전원 '선발')이 공개 라인업으로 보이고, 팀이 제출 후
  // 라인업을 다시 편집만 하고(저장 → 새 DRAFT) 제출은 누르지 않은 경우에는
  // 그 미제출 편집본이 공식 명단을 덮어써 버린다. 프론트의 "지금 운영 중인
  // 라인업" 정의(operate/lineup-grid.tsx의 latestOperableLineup — SUBMITTED/
  // LOCKED 중 최고 revision)와 동일한 규칙을 여기서도 써야 관중·현장 운영
  // 콘솔이 같은 명단을 본다.
  const OPERABLE_LINEUP_STATES: readonly V1GameLineupState[] = ['SUBMITTED', 'LOCKED'];
  const latestLineupBySide = new Map<string, { id: string; revision: number }>();
  for (const lineup of fixture.game.lineups) {
    if (lineup.invalidatedAt !== null || !OPERABLE_LINEUP_STATES.includes(lineup.state)) continue;
    const current = latestLineupBySide.get(lineup.sideId);
    if (current === undefined || lineup.revision > current.revision) {
      latestLineupBySide.set(lineup.sideId, { id: lineup.id, revision: lineup.revision });
    }
  }

  const automaticRoster = allowAutomaticRoster
    ? new Set(selectLineupParticipantsWithDraftFallback(
        fixture.game.participants,
        fixture.game.lineups.filter((lineup) => lineup.invalidatedAt === null),
      ).map((participant) => participant.id))
    : null;
  const bySide = new Map<string, ParticipantRow[]>();
  for (const participant of fixture.game.participants) {
    if (automaticRoster !== null
      ? !automaticRoster.has(participant.id)
      : latestLineupBySide.get(participant.sideId)?.id !== participant.lineupId) continue;
    const list = bySide.get(participant.sideId) ?? [];
    list.push(participant);
    bySide.set(participant.sideId, list);
  }
  const home = fixture.game.sides.find((side) => side.sideKey === 'HOME') ?? null;
  const away = fixture.game.sides.find((side) => side.sideKey === 'AWAY') ?? null;

  // 저장 순서가 아니라 등번호순으로 내보낸다(뺐다 되돌린 선수가 맨 뒤로 가지 않게). 이름이 가려진 행은
  // 이름 없이 정렬해 숨긴 이름의 순서가 새지 않는다.
  const present = (sideId: string | undefined) =>
    (sideId ? (bySide.get(sideId) ?? []) : []).map((participant) => {
      const consent = consentMap.get(participant.id);
      const eligible = resolveParticipantNameEligible(isStaffBypass, consent);
      return {
        participantId: participant.id,
        displayName: eligible ? resolveParticipantDisplayName(participant, nameProfileByUserId) : null,
        jerseyNumber: participant.jerseyNumber,
        // [P1-d] `position` 을 공개 응답에서 뺐다. D4: 상대 팀과 관중에게는 **등번호와
        // 이름만** 나가고 선발/후보·포지션·좌표는 팀 전술보드 안에 머문다 -- 포지션은
        // 팀이 짜 넣은 전술 정보이지 관전자에게 공개할 사실이 아니다.
        //
        // 새 데이터만으로는 충분하지 않아서 계약에서 뺀다: P1-d 이후 경기는 로스터
        // 스냅샷이 포지션을 안 넣어 저절로 null 이지만, **과거 데이터는 실제 값을 들고
        // 있어 계속 공개된다.** 그리고 필드를 계약에 남겨 두면 나중에 누가 채웠을 때
        // 조용히 새어 나간다.
        //
        // 이 자리에 포지션을 보여주려면 **선수 본인이 선언한 선호 포지션**(D14)을 쓴다 --
        // 그건 공개를 전제로 본인이 정한 값이라 팀의 전술 배치와 성격이 다르다.
        // 두 조건을 **모두** 만족할 때만 링크가 걸린다.
        //   eligible          — 이름이 가려진 사람("비공개 선수")에게 링크를 걸면 안 된다
        //   profileHref !== null — 프로필은 이름보다 강한 노출이라 동의를 직접 본다
        // 이름 게이팅 롤백 스위치가 켜져도 동의 없는 사람의 프로필은 열리지 않는다.
        profileHref: eligible ? resolveParticipantProfileHref(participant.userId, consent) : null,
      };
    }).sort((a, b) => compareRosterOrder(
      { jerseyNumber: a.jerseyNumber, name: a.displayName ?? '', id: a.participantId },
      { jerseyNumber: b.jerseyNumber, name: b.displayName ?? '', id: b.participantId },
    ));

  return { home: present(home?.id), away: present(away?.id) };
}

function buildMvp(
  fixture: { game: GameMatchRow | null },
  mode: EffectiveMode,
  currentRevisionState: 'OFFICIAL' | 'VOID' | null,
  consentMap: Map<string, ParticipantConsentEligibility>,
  nameProfileByUserId: ReadonlyMap<string, ParticipantNameProfileRow>,
  isStaffBypass: boolean,
) {
  if (mode === 'status_only' || currentRevisionState !== 'OFFICIAL') return null;
  const mvpParticipantId = fixture.game?.currentOfficialRevision?.mvpParticipantId ?? null;
  if (mvpParticipantId === null) return null;
  const consent = consentMap.get(mvpParticipantId);
  const eligible = resolveParticipantNameEligible(isStaffBypass, consent);
  if (!eligible) return null;
  const participant = (fixture.game?.participants ?? []).find((row) => row.id === mvpParticipantId);
  if (participant === undefined) return null;
  // participant가 정의돼 있으므로 resolveParticipantDisplayName은 null을 반환하지
  // 않는다(undefined 참가자일 때만 null) -- displayNameSnapshot 폴백은 그 계약을
  // 타입에도 그대로 반영하기 위한 방어일 뿐, 실질적으로는 항상 함수 반환값을 쓴다.
  const displayName = resolveParticipantDisplayName(participant, nameProfileByUserId) ?? participant.displayNameSnapshot;
  return {
    participantId: participant.id,
    displayName,
    profileHref: resolveParticipantProfileHref(participant.userId, consent),
  };
}

/**
 * 공개 응답의 `score`. 정규시간 스코어(`home`/`away`)에 더해, 결선(knockout)에서
 * 승부차기까지 간 경기만 `penalties` 가 채워진다 — 승부차기가 없었던 경기는 항상
 * `null` 이라 소비처가 "필드가 있는데 값이 null" 하나만 보면 된다(키 자체가 사라지는
 * 경우는 없다).
 */
/**
 * 라이브 집계 스코어(`tallyLiveScore`)는 정규시간 GOAL 이벤트만 센다 — 승부차기 킥은
 * `V1GameEvent` 로 아예 기록되지 않으므로(옵션 B, `apps/v1_web/src/lib/penalty-shootout.ts`
 * 의 설계 주석) 진행 중 스코어에는 승부차기가 존재할 수 없다. 그래서 `penalties` 를
 * "아직 모른다"가 아니라 확정적으로 `null` 로 채운다.
 */
function liveScoreToPublicScore(score: GameScore | null): PublicScoreValue | null {
  if (score === null) return null;
  return { home: score.home, away: score.away, penalties: null };
}

// `parseCardColor`도 `./participant-name-gating`가 소유한다(위 import 참고).
