import { BadRequestException, ForbiddenException, Injectable, InternalServerErrorException, NotFoundException } from '@nestjs/common';
import { Prisma, V1CompetitionKind, V1GameSourceType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { loadStageView, type StoredStagePlan } from './stages/stage-view';
import { buildPageInfo } from '../common/pagination/page-args';
import type { V1AuthUser } from '../auth/v1-auth-user';
import { TournamentStaffAccessService } from './staff/tournament-staff-access.service';
import { presentTournamentCard } from './tournament-card.presenter';
import { countTournamentList, listTournamentIds } from './tournament-list-query';
import { loadChampionNames, loadCompetitionMatchDates, loadCompetitionMatchDay, loadNextMatches } from './competition-list-matches';
import type { CompetitionListKind } from './tournament-surface';
import { loadCompetitionRegionResolver } from '../places/competition-region';
import {
  isBracketPublished,
  isPubliclyListedRegistration,
  presentTournamentDetail,
  shouldHideLeagueParticipants,
  shouldHideParticipantIdentity,
} from './tournament-detail.presenter';
import { TournamentListQueryDto } from './dto/tournament-read.dto';
import { leagueProgressOf, magicNumberOf } from './league-progress';
import {
  findPublicCompetitionDetail,
  findPublicTournamentOnSurface,
} from './tournament-surface-lookup';
import type { GroupStandingSummary } from './slots/group-rank-preview';
import { loadGroupStandingSummaries } from './slots/load-group-rank-preview';
import { hasTournamentFixtureOfficialResult } from './tournament-fixture-official-result';
import { TOURNAMENT_DETAIL_INCLUDE, TOURNAMENT_LIST_INCLUDE } from './tournaments-read.query';
import { bucketLeagueFixtures, leagueFixtureProgressInput } from '../league-matches/league-standings-source';
import { parseDrawDecider } from './competition-config/competition-config.parse';
import {
  LEAGUE_FIXTURE_FACT_SELECT,
  leagueFixtureListOrder,
  LEAGUE_FIXTURE_LIST_SELECT,
  publicLeagueFixtureListWhere,
  toLeagueFixtureList,
} from '../league-matches/league-fixture-list-source';
import {
  calculateLeagueStandingsWithTieBreakInfo,
  resolveLeagueChampions,
} from '../league-matches/league-standings';
import { LEAGUE_TIE_BREAK_ORDER } from '../league-matches/league-tie-break';
import { findConversionSourceLeague } from '../league-matches/league-season-link';
import { readPublicRostersForRegistrations, type PublicRosterPlayer } from './public-roster';
import { isPublicLiveEnabled } from '../games/public-records/public-live-flag';
import { effectivePublicVisibilityMode } from '../games/public-records/public-visibility';
import { attachHydratedGameRecords, hydrateTournamentGameRecords } from './hydrate-tournament-game-records';

/** `V1CompetitionConfigVersion.tieBreak`(Json)에 담긴 승리 승점 기본값 — 프리셋 전부가 3이다. */
const DEFAULT_WIN_POINTS = 3;

function assertLeagueFixtureListInvariant(row: {
  hostTeamId: string | null;
  startAt: Date | null;
  placeName: string | null;
}): asserts row is typeof row & { hostTeamId: string; startAt: Date; placeName: string } {
  if (row.hostTeamId === null || row.startAt === null || row.placeName === null) {
    throw new InternalServerErrorException({
      code: 'LEAGUE_FIXTURE_INCOMPLETE',
      message: '리그 대진의 팀·일정·장소 정보가 없어 공개 일정에 표시할 수 없어요.',
    });
  }
}

function assertLeagueStandingsInvariant(row: {
  hostTeamId: string | null;
  startAt: Date | null;
}): asserts row is typeof row & { hostTeamId: string; startAt: Date } {
  if (row.hostTeamId === null || row.startAt === null) {
    throw new InternalServerErrorException({
      code: 'LEAGUE_FIXTURE_INCOMPLETE',
      message: '리그 대진의 팀 또는 일정 정보가 없어 순위를 계산할 수 없어요.',
    });
  }
}

/**
 * `getOverallStandings()` 조회 결과 행의 명시적 형태.
 *
 * **주의(2026-08-17)**: `V1TournamentOverallStanding`은 Task 3에서 스키마에 추가한
 * 신규 모델이라, 이 worktree(다른 worktree와 공유하는 `node_modules/.pnpm/@prisma+client`)의
 * 생성된 Prisma client에는 아직 반영돼 있지 않다. `prisma generate`는 모노레포 전체가
 * 공유하는 산출물이라 이 worktree에서 임의로 재생성하면 같은 스키마를 다루는 다른
 * worktree의 타입이 깨진다 — 절대 실행하지 않는다. 그래서 `this.prisma.v1TournamentOverallStanding`
 * 접근 자체는 로컬 tsc에서 계속 타입 오류로 보이는 게 **기대된 상태**이며, CI의
 * "V1 migration replay + drift gate"가 client를 재생성한 뒤 실제로 검증한다. 아래 타입은
 * 그 오류와 무관하게 이 메서드 내부 콜백들이 암시적 `any`로 새지 않게 하려고 별도로
 * 선언한 것이다.
 */
type OverallStandingRow = {
  registrationId: string;
  position: number | null;
  points: number;
  wins: number;
  draws: number;
  losses: number;
  goalsFor: number;
  goalsAgainst: number;
  fairPlayPoints: number;
  recalculatedAt: Date | null;
  registration: { team: { name: string; profile?: { logoUrl: string | null } | null } };
};

type OverallStandingsFixtureRow = {
  homeRegistrationId: string | null;
  awayRegistrationId: string | null;
  teamMatch: { game: { currentOfficialRevision: { state: string } | null } | null } | null;
};

@Injectable()
export class TournamentsReadService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly staffAccess: TournamentStaffAccessService,
  ) {}

  /**
   * 공개 대회 목록.
   * - deletedAt=null + status in (open/closed/in_progress/completed)
   * - 각 카드에 confirmedCount(status=confirmed registration 수) 포함
   * - **두 가지 페이지네이션을 동시에 지원한다**: 모바일 무한 스크롤은 `cursor`,
   *   데스크톱 페이지 번호는 `page`. 둘 다 오면 page 가 이긴다(page=1 포함 — cursor 는 무시).
   *   응답의 `nextCursor`/`hasNext` 는 그대로라 기존 호출자는 영향받지 않는다.
   */
  async list(query: TournamentListQueryDto) {
    const limit = query.limit ?? 20;
    if ((query.dateFrom && query.dateTo && query.dateFrom > query.dateTo)
      || (query.feeMin !== undefined && query.feeMax !== undefined && query.feeMin > query.feeMax)) {
      throw new BadRequestException({ code: 'INVALID_FILTER_RANGE', message: '필터의 시작값은 종료값 이하여야 해요.' });
    }
    const now = new Date();

    // Only page-number requests need the grand total; infinite scroll just needs "is there a next".
    const page = query.page !== undefined && query.page > 0 ? query.page : undefined;
    const wantsPageNumbers = page !== undefined;

    // Filtering, group order and paging all run in the database (`tournament-list-query.ts`); only
    // the page rows (id + resume cursor) come back, and the full rows are loaded for them below.
    const window = await listTournamentIds(this.prisma, query, {
      limit,
      ...(page !== undefined ? { offset: (page - 1) * limit } : { cursor: query.cursor }),
    });
    const counts = wantsPageNumbers || query.withTotal ? await countTournamentList(this.prisma, query) : null;
    const total = counts?.total ?? null;
    const hasNext = window.length > limit;
    const pageWindow = hasNext ? window.slice(0, limit) : window;
    const pageIds = pageWindow.map((row) => row.id);

    const loaded =
      pageIds.length === 0
        ? []
        : await this.prisma.v1Tournament.findMany({
            where: { id: { in: pageIds } },
            include: TOURNAMENT_LIST_INCLUDE,
          });
    const stageById = new Map(pageWindow.map((row) => [row.id, row.stage]));
    const [regionOf, nextMatches, championNames] = await Promise.all([
      loadCompetitionRegionResolver(this.prisma),
      loadNextMatches(this.prisma, pageIds.filter((id) => stageById.get(id) === 'ongoing'), now),
      loadChampionNames(this.prisma, loaded.filter((row) => stageById.get(row.id) === 'completed')),
    ]);
    const byId = new Map(loaded.map((row) => [row.id, row]));
    const pageItems = pageIds.flatMap((id) => byId.get(id) ?? []);

    const nextCursor = hasNext ? (pageWindow.at(-1)?.cursor ?? null) : null;

    return {
      items: pageItems.map((row) => {
        const stage = stageById.get(row.id) ?? null;
        return {
          ...presentTournamentCard(row, now),
          region: regionOf(row),
          stage,
          ...(stage === 'ongoing' ? { nextMatch: nextMatches.get(row.id) ?? null } : {}),
          ...(stage === 'completed' ? { championName: championNames.get(row.id) ?? null } : {}),
        };
      }),
      ...(counts ? { stageCounts: counts.stageCounts } : {}),
      // 페이지 번호를 묻지 않은 요청에는 **예전과 똑같은 두 필드만** 돌려준다. total 을
      // 세지 않았으므로 `total: 0`/`totalPages: 0` 을 실어 보내면 "전체 0건"이라는 거짓말이
      // 되고, 커서 클라이언트가 그 값을 읽기 시작하면 조용히 틀린 화면이 나온다.
      pageInfo: wantsPageNumbers
        ? buildPageInfo({ page, limit, total, hasNext, nextCursor })
        : { nextCursor, hasNext, ...(query.withTotal ? { total } : {}) },
    };
  }

  /** 목록 위 「오늘 경기」 칸. 필터와 무관하게 탭(종류)만 따른다. */
  matchDay(kind: CompetitionListKind = 'all') {
    return loadCompetitionMatchDay(this.prisma, kind, new Date());
  }

  /** 필터 달력에서 경기가 있는 날. */
  async matchDates(month: string, kind: CompetitionListKind = 'all') {
    return { dates: await loadCompetitionMatchDates(this.prisma, kind, month, new Date()) };
  }

  /**
   * 공개 대회 상세.
   * - draft/cancelled는 404(소비자에게 노출 안 함).
   * - groups(+groupTeams 팀명), fixtures(+home/away 팀명, result), standings(position 정렬), announcements(publishedAt!=null) 포함.
   * - `user`가 이 대회의 운영자·스태프(TournamentStaffAccessService)면 모집 중에도
   *   참가팀 식별 정보(팀명·로고)를 그대로 본다 — PR #389(issue #377)가 공개 경기
   *   기록에 스태프 우회를 넣은 것과 동일한 선례.
   */
  async get(tournamentId: string, user?: V1AuthUser) {
    // **문을 여는 자리.** 이 한 줄이 정규 리그 시즌을 `/tournaments/:id` 에 도달하게 한다.
    // 이 PR 의 **마지막 커밋**인 이유: 앞선 커밋들이 상세 응답에 리그 대진을 싣고(②),
    // 대진표 공개 게이트를 리그에서 빼고(③), 화면이 그것을 그리게(④⑤⑥) 만든 뒤에야
    // 열어야 한다. 순서를 뒤집으면 사용자는 404 대신 **빈 껍데기**를 본다 — 사용자가 계속
    // 말하는 "덜 된 것 같다" 가 정확히 그 인상이고, 그러면 우리가 그걸 직접 만드는 것이다.
    // 목록과 **같은 조건**이어야 한다. 목록에만 올리면 카드는 보이는데 누르면 "찾을 수 없어요" 가
    // 뜬다 — 안 보이는 것보다 나쁘다(2026-09-01 실측: draft 리그가 목록 밖인데 `/schedule` 은 200).
    const [row, publicLiveEnabled] = await Promise.all([
      findPublicCompetitionDetail(this.prisma, {
        where: { id: tournamentId },
        include: TOURNAMENT_DETAIL_INCLUDE,
      }),
      isPublicLiveEnabled(this.prisma),
    ]);

    if (!row) {
      throw new NotFoundException({
        code: 'TOURNAMENT_NOT_FOUND',
        message: '대회를 찾을 수 없어요.',
      });
    }

    // 공동 순위·진출 팀은 조별+결선 대회의 공개된 대진표에만 있다 — 그 밖엔 읽지 않는다.
    const now = new Date();
    const bracketPublished = isBracketPublished(row.bracketPublishedAt, row.bracketPublishScheduledAt, now);
    const isLeague = row.kind === V1CompetitionKind.regular_league;

    // No await between creating these promises and the join below: an early rejection would go unhandled.
    const staffBypassPromise = this.resolveStaffBypass(user, tournamentId);
    // 거울 행에는 tournament-match Details가 없다 — 그 행을 만드는 코드가 전부
    // `TOURNAMENT_KINDS` 게이트 뒤에 있다. 그래서 대회 축 대진으로는 **빈 일정**이 나오고,
    // 화면은 "대진표 준비 중" 을 띄운다(진행 중인 리그 시즌에 뜨면 틀린 말이다).
    // 리그 축에서 같은 목록을 만들어 별도 필드로 싣는다.
    // 대진 목록과 `fixtures[].result` 가 **같은 플래그**를 봐야 한 화면 안에서 갈리지 않는다.
    const leagueFixturesPromise = isLeague
      ? this.leagueCompetitionFixtures(tournamentId, publicLiveEnabled)
      : Promise.resolve([]);
    const groupStandingSummariesPromise =
      !isLeague && (row.format === 'group_knockout' || row.format === 'league_knockouts') && bracketPublished
        ? loadGroupStandingSummaries(this.prisma, tournamentId)
        : Promise.resolve(new Map<string, GroupStandingSummary>());
    // 이어진 이전 시즌 — 공개 상세의 '이전 시즌 보기'(데스크톱 레일·모바일 본문 카드, 2026-11-06). 공개된 리그만 싣는다.
    // 독립 리그는 `previousLeagueId` 로 이은 지난 시즌, 리그 체계로 전환해 만든 첫 시즌 티어는 원본 리그다.
    // 다음 시즌은 다음 리그 안내(`GET /league-matches/:id` 의 nextRound·nextSeasonTiers)가 맡는다.
    const previousSeasonPromise = (async () => {
      const linkedPrevious = isLeague && row.previousLeagueId !== null
        ? await findPublicTournamentOnSurface(this.prisma, ['regular_league'], {
            where: { id: row.previousLeagueId, deletedAt: null },
            select: { id: true, title: true },
          })
        : null;
      return linkedPrevious ?? (isLeague ? await findConversionSourceLeague(this.prisma, row) : null);
    })();
    const stagePoolsPromise = row.stagePlan && bracketPublished
      ? loadStageView(this.prisma, tournamentId, row.stagePlan as unknown as StoredStagePlan).then((view) => view.pools)
      : Promise.resolve(undefined);
    const [staffBypass, leagueFixtures, groupStandingSummaries, previousSeason, stagePools] = await Promise.all([
      staffBypassPromise,
      leagueFixturesPromise,
      groupStandingSummariesPromise,
      previousSeasonPromise,
      stagePoolsPromise,
    ]);

    // 공개 명단 — **참가팀 전부를 한 번에** 읽는다(팀마다 물으면 N+1). 명단과 등번호가 같은
    // 테이블이라 **한 쿼리**로 끝난다.
    //
    // **감추는 상태면 아예 묻지 않는다.** 예전엔 기본 조회의 include 가 무조건 명단 행과
    // 닉네임 조인을 읽고 presenter 가 통째로 버렸다 — 숨김 상태에서 안 쓰는 PII 인접 필드를
    // 응답 경로에 싣는 것이라 include 에서 뺐다. 쿼리 수는 그대로다: 숨김 1개, 공개 2개.
    const hideIdentity = isLeague
      ? shouldHideLeagueParticipants(row.status, staffBypass)
      : shouldHideParticipantIdentity(row.status, staffBypass);
    const [rosterByRegistrationId, hydratedByGameId, regionOf] = await Promise.all([
      hideIdentity
        ? Promise.resolve(new Map<string, PublicRosterPlayer[]>())
        : readPublicRostersForRegistrations(
            this.prisma,
            // **화면에 그려지는 등록만** 읽는다. 조회에는 결제 진행 중 3개 상태까지 실리지만
            // presenter 는 `confirmed`/`waitlisted` 두 개만 그린다 — 나머지 명단을 읽으면
            // 이 변경이 없앤 "읽고 버린다" 가 규모만 작아진 채 남는다.
            row.registrations
              .filter((registration) => isPubliclyListedRegistration(registration.status))
              .map((registration) => registration.id),
          ),
      bracketPublished
        ? hydrateTournamentGameRecords(
            this.prisma,
            row.tournamentMatchDetails.flatMap((detail) => {
              const game = detail.teamMatch.game;
              if (!game) return [];
              const mode = effectivePublicVisibilityMode(game.visibilityPolicy?.mode ?? 'HIDDEN', publicLiveEnabled);
              if (!staffBypass && (mode === 'hidden' || mode === 'status_only')) return [];
              return [game];
            }),
          )
        : Promise.resolve(new Map()),
      loadCompetitionRegionResolver(this.prisma),
    ]);
    const stageProgress = stagePools?.map(pool => ({ poolKey: pool.key, assigned: pool.assigned, stale: pool.stale, complete: pool.complete, ...(pool.sixTeam ? { sixTeamBracket: { rounds: pool.sixTeam.rounds, bye: hideIdentity ? null : pool.sixTeam.bye, winners: {}, manual: pool.sixTeam.manual, needsReview: pool.sixTeam.needsReview } } : {}) }));

    const hydratedRow =
      hydratedByGameId.size === 0
        ? row
        : {
            ...row,
            tournamentMatchDetails: row.tournamentMatchDetails.map((detail) =>
              detail.teamMatch.game === null
                ? detail
                : {
                    ...detail,
                    teamMatch: {
                      ...detail.teamMatch,
                      game: attachHydratedGameRecords(detail.teamMatch.game, hydratedByGameId),
                    },
                  },
            ),
          };

    const detail = presentTournamentDetail(hydratedRow, publicLiveEnabled, now, staffBypass, leagueFixtures, rosterByRegistrationId, groupStandingSummaries);
    return {
      ...(stageProgress ? { stageProgress } : {}),
      ...detail,
      region: regionOf(row),
      groups: detail.groups.map(group => {
        const order = !hideIdentity && stagePools?.find(pool => pool.key === group.poolKey)?.confirmedRankRegistrationIds;
        if (!order) return group;
        const positions = new Map(order.map((id, index) => [id, index + 1]));
        const standings = group.standings.map(standing => {
          const position = positions.get(standing.registrationId);
          return position === undefined ? standing : { ...standing, position, sharedRank: null };
        });
        return { ...group, standings: standings.sort((a, b) => (a.position ?? 0) - (b.position ?? 0)) };
      }),
      previousSeason: previousSeason === null ? null : { leagueId: previousSeason.id, title: previousSeason.title },
    };
  }

  /**
   * 거울 행(`kind = 'regular_league'`, id 가 리그 id 와 같다)의 일정 목록.
   *
   * 매핑은 `league-fixture-list-source.ts` 가 한다 — 리그 자기 페이지
   * (`LeagueMatchPublicService.detail()`)와 **같은 함수**를 쓴다. 두 화면이 같은 대진을
   * 서로 다른 모양으로 보여주지 않게 하기 위해서다.
   *
   * ⚠️ 순위 쪽 소스(`league-standings-source.ts`)와 **합치지 않는다.** 그쪽은 "순위에 세는
   * 대진이 무엇인가" 에 답하느라 취소·무효를 카운터로 접고 `teamMatchId`·`startAt`·
   * `placeName` 을 버린다 — 일정은 정확히 그 버린 것들이 필요하고, **취소·무효 대진도
   * 목록에는 보여야 한다**(화면이 "취소됨"·"집계 제외" 로 적는다). 같은 테이블, 다른 질문.
   */
  private async leagueCompetitionFixtures(leagueId: string, publicLiveEnabled: boolean) {
    const fixtures = await this.prisma.v1TeamMatch.findMany({
      where: publicLeagueFixtureListWhere(leagueId),
      orderBy: leagueFixtureListOrder(),
      select: LEAGUE_FIXTURE_LIST_SELECT,
    });

    const revisionIds = fixtures
      .map((fixture) => fixture.game?.currentOfficialRevisionId ?? null)
      .filter((id): id is string => id !== null);
    // 대진 수만큼 반복 조회하지 않는다 — 확정 리비전 id 를 모아 단일 IN 조회로 가져온다.
    const facts =
      revisionIds.length === 0
        ? []
        : await this.prisma.v1GameOfficialFact.findMany({
            where: { revisionId: { in: revisionIds } },
            select: LEAGUE_FIXTURE_FACT_SELECT,
          });

    return toLeagueFixtureList(
      fixtures.map((fixture) => {
        assertLeagueFixtureListInvariant(fixture);
        return fixture;
      }),
      new Map(facts.map((fact) => [fact.gameId, fact])),
      publicLiveEnabled,
    );
  }

  /**
   * 통합(대회 전체) 순위 공개 조회. §6.2.
   * - `V1TournamentOverallStanding`을 position 오름차순으로 조회하고 팀 표시명만 join한다
   *   (PII 금지 — 선수 실명·연락처·생년월일은 절대 포함하지 않는다)
   * - 대회 전체 fixture로 진행률(`leagueProgressOf`)을 계산한다
   * - 팀별 잔여 경기 수를 세어 `magicNumberOf`에 넘긴다
   */
  async getOverallStandings(tournamentId: string, user?: V1AuthUser) {
    // **상세와 같은 조건이어야 한다.** 상세 화면은 이 순위를 **항상 함께** 부른다 — 상세만 열고 여기를
    // 닫으면 화면이 열리자마자 순위 섹션이 에러가 된다(2026-09-01 실측: 예정 리그만 상세·통합순위가 404).
    const tournament = await findPublicCompetitionDetail(this.prisma, {
      where: { id: tournamentId },
      select: {
        id: true,
        kind: true,
        status: true,
        competitionConfig: { select: { tieBreak: true } },
      },
    });

    if (!tournament) {
      throw new NotFoundException({
        code: 'TOURNAMENT_NOT_FOUND',
        message: '대회를 찾을 수 없어요.',
      });
    }

    const staffBypass = await this.resolveStaffBypass(user, tournamentId);
    const hideIdentity = shouldHideParticipantIdentity(tournament.status, staffBypass);

    // 거울 행(정규 리그 시즌)은 조도 대진도 없어 **대회 축 계산으로는 빈 순위표**가 나온다.
    // 404 대신 빈 표를 주는 것이 더 나쁘다 — 에러가 아니라 "아직 순위가 없다" 로 읽힌다.
    // 그래서 종류로 갈라 리그 축에서 같은 모양을 만든다.
    if (tournament.kind === V1CompetitionKind.regular_league) {
      // 리그는 접수 전(초안)·접수 중에 일반 방문자에게 참가팀을 이름 없는 줄까지 통째로 감춘다(운영자·스태프는 예외).
      // 접수를 마감하면(상태가 `closed` 이후) 보인다. 대회와 달리 이름만 가리지 않고 줄 자체를 내려주지 않는다.
      return this.leagueOverallStandings(tournamentId, shouldHideLeagueParticipants(tournament.status, staffBypass), tournament.status === 'completed');
    }

    const [standingRows, fixtures]: [OverallStandingRow[], OverallStandingsFixtureRow[]] = await Promise.all([
      this.prisma.v1TournamentOverallStanding.findMany({
        where: { tournamentId },
        orderBy: { position: 'asc' },
        include: {
          registration: { include: { team: { select: { name: true, profile: { select: { logoUrl: true } } } } } },
        },
      }),
      this.prisma.v1TournamentMatchDetails.findMany({
        where: { tournamentId, teamMatch: { deletedAt: null, game: { sourceType: V1GameSourceType.TEAM_MATCH } } },
        select: {
          homeRegistrationId: true,
          awayRegistrationId: true,
          teamMatch: {
            select: {
              game: {
                select: { currentOfficialRevision: { select: { state: true } } },
              },
            },
          },
        },
      }),
    ]);

    const canonicalFixtures = fixtures.filter(
      (fixture): fixture is (typeof fixture & { teamMatch: NonNullable<typeof fixture.teamMatch> }) =>
        fixture.teamMatch !== null,
    );
    const progress = leagueProgressOf(
      canonicalFixtures.map((fixture) => ({
        hasResult: hasTournamentFixtureOfficialResult(fixture.teamMatch.game),
      })),
    );

    const remainingByRegistration = new Map<string, number>();
    for (const fixture of canonicalFixtures) {
      if (hasTournamentFixtureOfficialResult(fixture.teamMatch.game)) continue;
      for (const registrationId of [fixture.homeRegistrationId, fixture.awayRegistrationId]) {
        if (!registrationId) continue;
        remainingByRegistration.set(registrationId, (remainingByRegistration.get(registrationId) ?? 0) + 1);
      }
    }

    const standings = standingRows.map((row) => ({
      registrationId: row.registrationId,
      teamName: hideIdentity ? null : row.registration.team.name,
      teamLogoUrl: hideIdentity ? null : row.registration.team.profile?.logoUrl ?? null,
      position: row.position,
      points: row.points,
      wins: row.wins,
      draws: row.draws,
      losses: row.losses,
      goalsFor: row.goalsFor,
      goalsAgainst: row.goalsAgainst,
      fairPlayPoints: row.fairPlayPoints,
    }));

    const winPoints = this.resolveWinPoints(tournament.competitionConfig?.tieBreak);
    const magicNumber = magicNumberOf(standings, remainingByRegistration, winPoints);

    const recalculatedAt = standingRows.reduce<Date | null>((latest, row) => {
      if (!row.recalculatedAt) return latest;
      if (!latest || row.recalculatedAt > latest) return row.recalculatedAt;
      return latest;
    }, null);

    return {
      standings,
      progress,
      magicNumber,
      recalculatedAt: recalculatedAt ? recalculatedAt.toISOString() : null,
    };
  }

  /**
   * 거울 행(`kind = 'regular_league'`)의 통합 순위. **리그 축에서 계산해 대회 축 응답 모양으로**
   * 돌려준다 — 같은 화면(`LeagueStandingsTable`)이 두 축을 다 그리게 하기 위해서다.
   *
   * ⚠️ **"이 PR 이 프론트를 안 건드린다" 와 "프론트가 지금 이 응답을 읽을 수 있다" 는 다른
   * 말이다.** 앞은 맞고 뒤는 **아니다** — 아래 `registrationId` 항목 참조. 그 빚은 프론트 PR
   * 이 갚고, **문 PR(상세 조회 `get` 을 넓히는 것)보다 반드시 먼저 머지돼야 한다.**
   *
   * ## 왜 대회 축 계산을 못 쓰나
   * 거울에는 조(`V1TournamentGroup`)도 tournament-match Details도 없다 — 그 행들을 만드는
   * 세 곳이 전부 `TOURNAMENT_KINDS` 게이트 뒤라 거울은 도달하지 않는다. 그래서 기존 경로는
   * **빈 순위표**를 준다. 404 보다 나쁘다: 에러가 아니라 "아직 순위가 없다" 로 읽힌다.
   *
   * ## 모양이 다른 두 필드
   * - `registrationId` — 리그엔 참가 등록 개념이 없어 **생략하고 `teamId` 를 싣는다.** teamId 를
   *   `registrationId` 라는 이름에 담으면 값은 전달되지만 **이름이 내용과 갈린 상태**가 남고,
   *   나중에 그 값으로 등록을 조회하는 코드가 생기는 순간 터진다.
   *   프론트는 `#896` 에서 두 축을 다 읽도록 넓혔다 — `V1LeagueOverallStandingRow` 가
   *   유니온이 되어 `registrationId`(대회) / `teamId`(리그) 중 **하나는 반드시** 있고,
   *   행 key 는 `registrationId ?? teamId` 다. 그 확장이 이 문(상세 조회 게이트)보다 먼저
   *   들어갔다 — 순서가 반대였으면 사용자가 키 겹친 빈 표를 봤다.
   * - `fairPlayPoints` — 리그는 **집계 자체를 하지 않는다.** `0` 은 "감점이 없다" 로 읽히므로
   *   값이 아니라 **부재**로 둔다(optional).
   *
   * ## 진행률의 분모
   * 취소·무효 대진은 분모에서도 빠진다 — 앞으로도 치러지지 않을 경기를 "남은 경기" 로 세면
   * 진행률이 영원히 100% 에 못 닿는다. 그 분류는 `bucketLeagueFixtures` 가 한다.
   */
  private async leagueOverallStandings(leagueId: string, hideIdentity: boolean, isCompleted: boolean) {
    const leagueRow = await findPublicTournamentOnSurface(this.prisma, ['regular_league'], {
      where: { id: leagueId, deletedAt: null },
      select: {
        id: true,
        title: true,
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
    const league = leagueRow === null ? null : { ...leagueRow, teams: leagueRow.registrations };
    if (league === null) {
      throw new NotFoundException({ code: 'TOURNAMENT_NOT_FOUND', message: '대회를 찾을 수 없어요.' });
    }

    const teamMatches = await this.prisma.v1TeamMatch.findMany({
      where: publicLeagueFixtureListWhere(leagueId),
      select: {
        id: true,
        hostTeamId: true,
        approvedApplicantTeamId: true,
        startAt: true,
        status: true,
        // `currentOfficialRevision.state` 가 없으면 무효(VOID)와 미확정이 구분되지 않는다 —
        // 둘 다 fact 가 없기 때문이다. 이 select 가 빠지면 진행률이 조용히 틀린다.
        game: {
          select: {
            id: true,
            currentOfficialRevisionId: true,
            currentOfficialRevision: { select: { state: true } },
          },
        },
      },
    });

    const revisionIds = teamMatches
      .map((teamMatch) => teamMatch.game?.currentOfficialRevisionId ?? null)
      .filter((id): id is string => id !== null);
    const facts =
      revisionIds.length === 0
        ? []
        : await this.prisma.v1GameOfficialFact.findMany({
            where: { revisionId: { in: revisionIds } },
            select: { gameId: true, homeScore: true, awayScore: true, score: true },
          });
    const factByGameId = new Map(facts.map((fact) => [fact.gameId, fact]));

    const validTeamMatches = teamMatches.map((teamMatch) => {
      assertLeagueStandingsInvariant(teamMatch);
      return teamMatch;
    });
    const buckets = bucketLeagueFixtures(validTeamMatches, factByGameId);
    const teamNameById = new Map(league.teams.map((entry) => [entry.teamId, entry.team.name]));
    const teamLogoById = new Map(league.teams.map((entry) => [entry.teamId, entry.team.profile?.logoUrl ?? null]));
    const registrationIdByTeamId = new Map(league.teams.map((entry) => [entry.teamId, entry.id]));
    const tieBreakOrder = LEAGUE_TIE_BREAK_ORDER;
    const { standings: leagueStandings, tieGroups } = calculateLeagueStandingsWithTieBreakInfo({
      teamIds: league.teams.map((entry) => entry.teamId),
      fixtures: buckets.confirmed,
      tieBreakOrder,
      shootoutWinPoints: parseDrawDecider(league.competitionConfig?.result ?? null).shootoutWinPoints,
    });

    // 그룹 B(시즌 결산·시상 화면 감사)와 같은 계산 — league-match-public.service.ts의
    // standings()가 이미 쓰고 있는 것을 거울 행(정규 리그 kind='regular_league')에도
    // 그대로 포팅한다. 대회가 끝나기 전엔 "우승"이 아직 성립하지 않으므로 완료 전에는
    // 항상 빈 배열이다(사용자 확정 2026-08-23). hideIdentity(신원 비공개) 상태에서도
    // 팀 이름을 새어 보내지 않는다.
    const champions =
      !isCompleted || hideIdentity
        ? []
        : resolveLeagueChampions(
            leagueStandings.map((row) => ({
              teamId: row.teamId,
              teamName: teamNameById.get(row.teamId) ?? '',
              teamLogoUrl: teamLogoById.get(row.teamId) ?? null,
            })),
            tieGroups,
          );

    return {
      standings: hideIdentity ? [] : leagueStandings.map((row) => ({
        // `registrationId` 는 **싣지 않는다.** 리그엔 참가 등록 개념이 없다 — teamId 를 그
        // 이름으로 담으면 값을 함께 실어도 **이름이 팀 id 를 담는 상태**가 그대로 남고,
        // 나중에 그 값으로 등록을 조회하는 코드가 생기는 순간 터진다.
        // 공개 league 행은 teamId를 identity로 쓴다. 모집 중 익명 행은 실제 teamId를
        // 숨기고 confirmed registrationId를 opaque row key로만 싣는다.
        teamId: hideIdentity ? null : row.teamId,
        teamName: hideIdentity ? null : teamNameById.get(row.teamId) ?? '',
        teamLogoUrl: hideIdentity ? null : teamLogoById.get(row.teamId) ?? null,
        ...(hideIdentity ? { registrationId: registrationIdByTeamId.get(row.teamId) ?? null } : {}),
        position: row.position,
        points: row.points,
        wins: row.wins,
        draws: row.draws,
        losses: row.losses,
        goalsFor: row.goalsFor,
        goalsAgainst: row.goalsAgainst,
      })),
      progress: leagueProgressOf(leagueFixtureProgressInput(buckets)),
      // 매직넘버는 대회 축의 잔여 경기 계산에 묶여 있다. 리그에 같은 개념을 붙이는 것은
      // 별도 판단이라 여기서 지어내지 않는다.
      magicNumber: null,
      recalculatedAt: null,
      // 그룹 B(시즌 결산·시상 화면 감사)와 감사 H-5 — league-match-public.service.ts의
      // standings()가 이미 계산하는 것을 거울 행에도 그대로 포팅했다. champions는 종료된
      // 대회에만(공동 우승 가능), tieBreakGroups는 tie-break 5단계를 전부 소진하고도
      // 안 갈려 팀ID 사전순 폴백으로 순위가 정해진 팀 그룹(대부분 빈 배열)이다.
      champions,
      tieBreakGroups: hideIdentity
        ? []
        : tieGroups.map((group) => ({
            teamIds: group.teamIds,
            teamNames: group.teamIds.map((teamId) => teamNameById.get(teamId) ?? ''),
          })),
    };
  }

  /**
   * `V1CompetitionConfigVersion.tieBreak`(느슨한 Json)에서 승리 승점만 방어적으로 꺼낸다.
   * 이 조회는 익명 방문자에게도 열려 있는 공개 API라 `validateCompetitionConfig`(관리자
   * mutation 경로 전용, 실패 시 422 예외)를 그대로 재사용하지 않는다 — 형태가 예상과 다르면
   * 예외를 던지는 대신 모든 프리셋의 공통값인 기본 승점으로 조용히 대체한다.
   */
  private resolveWinPoints(tieBreak: Prisma.JsonValue | undefined): number {
    if (typeof tieBreak !== 'object' || tieBreak === null || Array.isArray(tieBreak)) {
      return DEFAULT_WIN_POINTS;
    }
    const points = (tieBreak as Record<string, unknown>).points;
    if (typeof points !== 'object' || points === null || Array.isArray(points)) {
      return DEFAULT_WIN_POINTS;
    }
    const win = (points as Record<string, unknown>).win;
    return typeof win === 'number' ? win : DEFAULT_WIN_POINTS;
  }

  /**
   * 이 대회에 배정된 운영자·스태프(플랫폼 어드민 포함)인지 판정한다 — 대회 전체
   * 단위(`{ tournamentId }`, fixtureId/fieldId 미지정) 읽기 권한으로 확인한다. 이
   * 엔드포인트는 특정 경기 하나가 아니라 대회 전체의 조/픽스처를 한 번에 내려주므로,
   * 특정 fixture/field로 좁게 배정된 FIELD_OPERATOR는(대회 전체를 볼 권한은 아니므로)
   * 자연히 우회 대상에서 제외된다 — decideTournamentStaffAccess의 기존 정책을 그대로
   * 따르는 결과이지 별도로 발명한 로직이 아니다.
   *
   * `assertAccess`는 boolean을 반환하지 않고 허용 시 principal을, 거부 시
   * ForbiddenException(STAFF_SCOPE_DENIED)만 던진다. 이 조회는 익명 방문자에게도
   * 열려 있어야 하므로(OptionalV1AuthGuard) 그 거부를 절대 그대로 전파하지 않고
   * false로 낮춰 masked 응답으로 떨어뜨린다 — 그 외 예외(DB 장애 등)는 "스태프
   * 아님"으로 조용히 재해석하지 않고 그대로 전파한다.
   */
  private async resolveStaffBypass(user: V1AuthUser | undefined, tournamentId: string): Promise<boolean> {
    if (user === undefined) return false;
    try {
      await this.staffAccess.assertAccess({ userId: user.id, action: 'read', resource: { tournamentId } });
      return true;
    } catch (error) {
      if (error instanceof ForbiddenException) return false;
      throw error;
    }
  }
}
