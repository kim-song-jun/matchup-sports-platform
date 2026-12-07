import { NotFoundException } from '@nestjs/common';
import { Prisma, V1GameSideKey, V1GameSourceType } from '@prisma/client';
import { canonicalGameCommandPayloadHash, GamesService } from '../games/games.service';
import { createTeamMatchScheduleInTx, syncTeamMatchSchedulesBatchInTx } from '../team-schedules/team-schedules.service';
import { kstWeekKey, leagueWeekCounter, leagueWeekOrdinals } from './league-week-number';
import { lockLeagueRowForFixtureTitlesInTx } from './league-fixture-generation-guard';
import { scheduleLeagueResultEntryReminder } from '../jobs/league-reminders/league-result-entry-reminder.service';
import { parseLineupCatalog, regulationMinutes } from '../tournaments/competition-config/competition-config.parse';
import { participantDisplayName } from '../tournaments/participant-display-name';
import type { GameRosterBaseEntry } from '../games/roster/game-roster-computation';
import { toPlaceColumns, type PlaceSnapshot } from '../places/place-snapshot';
import { registerCompetitionPlace } from '../places/competition-field-place';
import { findTournamentOnSurfaceOrThrow } from '../tournaments/tournament-surface-lookup';
import {
  fillLeagueTeamRoster,
  notifyLeagueRosterFillOutcomes,
  type LeagueRosterFillOutcome,
} from './league-roster-autofill';

/** 어드민 팀매치 상세(applications.message)에 그대로 노출되는 문구 — 생성·자리 배정이 같은 값을 쓴다. */
export const LEAGUE_APPLICATION_MESSAGE = '리그 대진 편성';

/**
 * 리그 대진 **한 경기**를 만드는 단일 경로.
 *
 * 자동 생성(라운드로빈 전체)과 수동 추가(운영자가 한 경기씩)가 **같은 함수**를 부른다.
 * 두 경로가 각자 팀매치를 만들면 한쪽에만 부수효과가 빠지는데, 그게 실제로 일어났던 사고다:
 * 리그 대진이 팀 일정을 만들지 않아 참가 팀 캘린더에 리그 경기가 한 건도 안 뜨고, 용병
 * 모집(일정의 자식 리소스)도 못 열고, D-1 리마인더 대상에서도 빠졌었다.
 *
 * ## 한 경기를 만든다는 것은 다섯 가지를 만든다는 뜻이다
 * 1. `V1TeamMatch` — 양 팀이 이미 확정된 `status: 'matched'` 행
 * 2. **양 팀의 팀 일정 2건**(팀이 모두 정해졌을 때만) — "매치가 곧 팀일정" 불변식(team-schedules.service.ts).
 *    일반 팀매치와 달리 호스트 먼저·상대 나중이 아니라 두 팀 것을 여기서 함께 만든다.
 * 3. `V1Game` + 사이드 2개 + **자동 로스터** — 아래 `participants` 주석 참고
 * 4. **승인된 신청서**(원정 팀이 있을 때만) — 재생성한 대진과 처음 생성한 대진이 같은 계약을 갖게 한다
 * 5. **결과 입력 리마인더** — 시작 +24시간에도 결과가 없으면 운영자에게 1회
 *
 * 하나라도 빠지면 화면·알림·정산 중 한 곳이 조용히 비므로, 이 다섯을 각각 단언하는
 * 스펙이 `league-match-admin.service.spec.ts` 에 있다(자동 경로 1건 + 수동 경로 1건).
 * "행 수가 같다" 로 뭉뚱그리지 않는다 — 하나가 빠지고 다른 하나가 두 번 생기면 총계는 같다.
 */
export interface LeagueFixtureCreationInput {
  leagueId: string;
  adminUserId: string;
  sportId: string;
  regionId: string;
  competitionConfigId: string;
  /** 이 경기의 제목. 자동·수동 모두 `leagueFixtureTitle()` 로 만든다. */
  title: string;
  place: PlaceSnapshot;
  startAt: Date | null;
  /** 슬롯 계산이 있을 때만. 없으면 종료 시각을 저장하지 않는다. */
  endAt: Date | null;
  /** null = 아직 팀이 정해지지 않은 사이드(정규 리그 템플릿의 빈 경기). */
  home: LeagueFixtureTeam | null;
  away: LeagueFixtureTeam | null;
  /** 자리(`V1TournamentSlot`) 연결. 팀이 null 이어도 자리 id 는 채운다. */
  homeSlotId?: string | null;
  awaySlotId?: string | null;
  /** 루프 밖에서 한 번만 읽어 내려줄 경기 규칙 스냅샷(피리어드·골키퍼 코드). */
  preloadedConfig?: PreloadedLeagueFixtureConfig;
}

export interface PreloadedLeagueFixtureConfig {
  goalkeeperCode: string;
  regulationMinutes: number | null;
}

export async function loadLeagueFixtureConfig(
  tx: Prisma.TransactionClient,
  competitionConfigId: string,
): Promise<PreloadedLeagueFixtureConfig> {
  const config = await tx.v1CompetitionConfigVersion.findUnique({
    where: { id: competitionConfigId },
    select: { lineup: true, periods: true },
  });
  if (config === null) {
    throw new NotFoundException({ code: 'COMPETITION_CONFIG_NOT_FOUND', message: '경기 규칙을 찾을 수 없어요.' });
  }
  return {
    goalkeeperCode: parseLineupCatalog(config.lineup).positions.find((position) => position.goalkeeper)?.code ?? 'GK',
    regulationMinutes: regulationMinutes(config.periods),
  };
}

type ParticipantProfile = { nickname: string | null; displayName: string | null };

/** 자동 로스터를 만들 만큼의 팀 정보 — `loadTeamsWithMembers` 가 돌려주는 모양. */
export interface LeagueFixtureTeam {
  id: string;
  name: string;
  memberships: Array<{ id: string; userId: string; user: { profile: ParticipantProfile | null } }>;
  /** 제거된 선수를 포함한 등록 행 수. 전원 제거한 등록과 한 번도 등록하지 않은 팀을 구분한다. */
  readonly registeredPlayerCount: number;
  /** 이 리그의 현재 참가 명단(confirmed 신청에서 제외되지 않은 선수). */
  registeredPlayers: Array<{
    id: string;
    userId: string;
    jerseyNumber: number | null;
    goalkeeper?: boolean | null;
    user: { profile: ParticipantProfile | null };
  }>;
}

/**
 * Fixture title, shared by every creation path so the format cannot drift between them:
 * "<league> N주차 M경기".
 *
 * `week` is not stored anywhere: screens derive it from `startAt` (`league-week-number.ts`) and
 * `syncLeagueFixtureWeekTitles` rewrites the stored token at the end of the same transaction.
 * `orderInWeek` is written once at creation and never renumbered when a fixture later moves.
 */
export function leagueFixtureTitle(input: { leagueTitle: string; week: number; orderInWeek: number }): string {
  return `${input.leagueTitle} ${input.week}주차 ${input.orderInWeek}경기`;
}

/**
 * Titles for a batch created together. Week and order both come from the KST calendar week of each
 * start time, so a second day of the same week continues the first day's numbering. Fixtures that
 * share a start time (every game of a round when no `timing` is given) are numbered in input order.
 */
export function leagueFixtureTitles(leagueTitle: string, startAts: readonly Date[]): string[] {
  const weeks = leagueFixtureWeeks(startAts);
  const ordinals = leagueWeekOrdinals(startAts);
  return startAts.map((_, index) =>
    leagueFixtureTitle({ leagueTitle, week: weeks[index], orderInWeek: ordinals[index] }),
  );
}

/** 날짜가 아직 없는 템플릿 대진의 기본 제목 — 라운드 번호와 라운드 내 순번을 붙인다. */
export function leagueTemplateTbdTitles(
  leagueTitle: string,
  fixtures: ReadonlyArray<{ round: number }>,
): string[] {
  const seenByRound = new Map<number, number>();
  return fixtures.map((fixture) => {
    const orderInRound = (seenByRound.get(fixture.round) ?? 0) + 1;
    seenByRound.set(fixture.round, orderInRound);
    return `${leagueTitle} ${fixture.round}라운드 ${orderInRound}경기`;
  });
}

/**
 * The "N주차" of each start time in a batch created together — the `week` in `leagueFixtureTitles`
 * and in the fixture preview response, so a preview can never group games differently than the
 * titles they are created with.
 */
export function leagueFixtureWeeks(startAts: readonly Date[]): number[] {
  const weekOf = leagueWeekCounter(startAts);
  return startAts.map((startAt) => weekOf(startAt));
}

/** The M of an auto title "N주차 M경기"; operator-chosen titles never match. */
const AUTO_TITLE_ORDER = / \d+주차 (\d+)경기$/;

/**
 * Next game number in the calendar week of `startAt`. Counts from the larger of the week's fixture
 * count and its highest auto-title number, so a deleted fixture never causes a repeated number.
 */
export function nextOrderInCalendarWeek(
  siblings: ReadonlyArray<{ startAt: Date; title: string }>,
  startAt: Date,
): number {
  const week = kstWeekKey(startAt);
  const inWeek = siblings.filter((sibling) => kstWeekKey(sibling.startAt) === week);
  const highestUsed = Math.max(0, ...inWeek.map((sibling) => Number(AUTO_TITLE_ORDER.exec(sibling.title)?.[1] ?? 0)));
  return Math.max(inWeek.length, highestUsed) + 1;
}

/** 자동 제목의 맨 끝 주차 토큰 — "<리그명> N주차" 또는 "<리그명> N주차 M경기". 리그명 안의 숫자는 건드리지 않는다. */
const TRAILING_WEEK_TOKEN = / \d+주차(?=( \d+경기)?$)/;

/**
 * 저장된 대진 제목의 "N주차" 를 지금 일정 기준 주차(`league-week-number.ts`)로 다시 맞춘다.
 *
 * 경기를 끼워 넣거나 옮기거나 지우면 뒤 주차가 밀리는데, 제목에는 생성 시점의 주차가 박제돼
 * 있어 목록·카드·콘솔·팀 일정이 보드와 다른 주차를 말했다(알파 1103sj1: 11/15 경기를 끼우자
 * 11/21 경기가 보드는 3주차, 목록은 2주차). 일정이 바뀌는 쓰기 경로가 같은 트랜잭션 끝에서 부른다.
 * 끝에 주차 토큰이 없는 운영자 지정 제목은 그대로 둔다. 팀 일정 제목도 같은 값으로 맞춘다.
 */
export async function syncLeagueFixtureWeekTitles(tx: Prisma.TransactionClient, leagueId: string): Promise<void> {
  // 취소된 대진도 센다 — 주차 규칙의 형제 집합(`deletedAt: null` 만)과 같아야 한다.
  const rows = await tx.v1TeamMatch.findMany({
    where: { leagueId, deletedAt: null },
    select: { id: true, title: true, startAt: true, endAt: true },
  });
  const scheduled = rows.flatMap((row) => (row.startAt === null ? [] : [{ ...row, startAt: row.startAt }]));
  const weekOf = leagueWeekCounter(scheduled.map((row) => row.startAt));
  const changes = scheduled.flatMap((row) => {
    const title = row.title.replace(TRAILING_WEEK_TOKEN, ` ${weekOf(row.startAt)}주차`);
    return title === row.title ? [] : [{ ...row, title }];
  });
  if (changes.length === 0) return;
  // 다른 경기 행을 고치기 전에 리그 행을 기다리지 않고 잡는다 — 교착 대신 재시도 가능한 409(이유는 그 함수 주석).
  await lockLeagueRowForFixtureTitlesInTx(tx, leagueId);
  const matchIdsByTitle = new Map<string, string[]>();
  for (const row of changes) {
    const bucket = matchIdsByTitle.get(row.title);
    if (bucket) bucket.push(row.id);
    else matchIdsByTitle.set(row.title, [row.id]);
  }
  for (const [title, ids] of matchIdsByTitle) {
    await tx.v1TeamMatch.updateMany({ where: { id: { in: ids } }, data: { title } });
  }
  await syncTeamMatchSchedulesBatchInTx(
    tx,
    changes.map((row) => ({ teamMatchId: row.id, title: row.title, startAt: row.startAt, endAt: row.endAt })),
  );
}

export interface LeagueRosterEntry {
  sourceParticipantId: string;
  userId?: string;
  displayNameSnapshot: string;
  jerseyNumber?: number;
  position?: string;
}

/**
 * 한 팀의 경기 명단. 정본 §3 "명단 = 출전자" — 참가 명단이 있으면 그 선수들을 계정과 함께
 * 넣고, 게임 생성·명단 동기화가 ROSTER_ASSERTED 연결을 만든다(대회와 같은 경로).
 *
 * 명단이 없는 팀은 팀원 전원을 **계정 없이** 넣는다. 명단을 내지 않은 팀원 전원을 출전자로
 * 연결하면 뛰지 않은 사람이 상호평가 대상(reviews.service.ts)과 선수 카드 기록에 오르고,
 * "이 선수가 저예요" 신청 목록(연결 없는 참가자만)에서도 빠진다.
 *
 * 대진 생성과 명단 동기화(`games/roster/game-roster-sync.ts`)가 같은 규칙을 쓴다.
 */
export function leagueTeamRosterEntries(team: LeagueFixtureTeam, goalkeeperCode = 'GK'): LeagueRosterEntry[] {
  return leagueTeamRosterBase(team).map((entry) => ({
    sourceParticipantId: entry.sourceParticipantId,
    ...(entry.accountLinked ? { userId: entry.userId } : {}),
    displayNameSnapshot: entry.displayNameSnapshot,
    ...(entry.goalkeeper ? { position: goalkeeperCode } : {}),
    ...(entry.jerseyNumber !== null ? { jerseyNumber: entry.jerseyNumber } : {}),
  }));
}

/**
 * 경기 명단 계산(`games/roster`)의 기준 명단. 폴백 팀원도 멤버십 userId 를 매칭 키로 갖는다 —
 * 조정·결장·출전정지는 userId 로 걸리기 때문이다. 경기 참가자 행에는 `accountLinked` 가
 * false 라 여전히 userId 가 실리지 않는다(위 주석의 이유 그대로).
 */
export function leagueTeamRosterBase(team: LeagueFixtureTeam): GameRosterBaseEntry[] {
  if (team.registeredPlayerCount > 0) {
    return team.registeredPlayers.map((player) => ({
      userId: player.userId,
      accountLinked: true,
      displayNameSnapshot: participantDisplayName(player),
      // 대회와 같다 — 경기 명단의 등번호는 참가 명단 번호다(경기별로 바꾸는 경로는 Task 179 로 없어졌다).
      jerseyNumber: player.jerseyNumber,
      sourceParticipantId: player.id,
      goalkeeper: player.goalkeeper,
    }));
  }
  return team.memberships.map((membership) => ({
    userId: membership.userId,
    accountLinked: false,
    displayNameSnapshot: participantDisplayName(membership),
    jerseyNumber: null,
    sourceParticipantId: membership.id,
  }));
}

function fixtureRoster(team: LeagueFixtureTeam, sideKey: V1GameSideKey, goalkeeperCode: string) {
  return leagueTeamRosterEntries(team, goalkeeperCode).map((entry) => ({ ...entry, sideKey }));
}

/**
 * 대진 생성·명단 동기화가 읽는 팀 정보 — 활성 멤버십과 이 리그의 참가 명단.
 * 명단 없는 확정 신청을 먼저 채운다(`fillEmptyLeagueRosters`). **쓰기 경로 전용이다** — 조회는
 * 부작용 없는 `readLeagueTeamRosters` 를 쓴다.
 */
export async function loadLeagueTeamRosters(
  tx: Prisma.TransactionClient,
  leagueId: string,
  teamIds: string[],
): Promise<Map<string, LeagueFixtureTeam>> {
  await fillEmptyLeagueRosters(tx, leagueId, teamIds);
  return readLeagueTeamRosters(tx, leagueId, teamIds);
}

/**
 * **`V1TournamentPlayer` 행이 아예 없는 confirmed 등록을 즉시 채우고 팀장에게 알린다** (#9,
 * 2026-09-19 QA). 원래는 D10 크론(`league-roster-autoconfirm.service.ts`)만 채웠는데,
 * 대진 생성이 그보다 먼저 일어나면(흔한 운영 순서) 명단 없는 팀이
 * `leagueTeamRosterEntries()`의 계정 없는 폴백을 타고, 그 경기가 크론 전에 시작·종료되면
 * 영영 못 고친다 — `league-roster-autofill.ts` 상단 주석 참고.
 *
 * "비어 있다" 를 **활성 선수(`removedAt: null`) 수** 로 재지 않는다 — 크론과 똑같이 행이 하나도
 * 없는지(`players: { none: {} }`, `removedAt` 무관)로 판정한다. 활성 수로 재면 "한 번
 * 올렸다가 팀장이 전원 뺀 팀" 까지 다시 채워 버리는데, 그건 정책상 자동 채움 대상이
 * 아니다 — 게다가 방금 뺀 그 유저를 그 자리에서 다시 채우려다 유니크 제약에 걸려
 * **선수 삭제 트랜잭션 자체가 롤백된 적**이 있다
 * (당시 `removePlayer` → 명단 동기화 → 이 함수가 같은 트랜잭션이었다. 지금은 워커의 재계산 이벤트).
 */
export async function fillEmptyLeagueRosters(
  tx: Prisma.TransactionClient,
  leagueId: string,
  teamIds: readonly string[],
): Promise<void> {
  const emptyRegistrations = await tx.v1TournamentRegistration.findMany({
    where: { tournamentId: leagueId, teamId: { in: [...teamIds] }, status: 'confirmed', players: { none: {} } },
    // 채우기가 신청 행을 하나씩 잠그므로 id 순으로 돈다.
    orderBy: { id: 'asc' },
    select: { id: true, teamId: true },
  });
  if (emptyRegistrations.length === 0) return;
  const fillOutcomes: LeagueRosterFillOutcome[] = [];
  for (const registration of emptyRegistrations) {
    fillOutcomes.push(await fillLeagueTeamRoster(tx, leagueId, registration));
  }
  // 크론이 자동 채움을 알리는 것과 같은 이유 — 여기서 먼저 채우면 그 등록은 크론의
  // `players: { none: {} }` 대상에서도 빠지니, 여기서 안 알리면 팀장은 영영 통보를 못 받는다.
  const league = await findTournamentOnSurfaceOrThrow(tx, ['regular_league'], {
    where: { id: leagueId },
    select: { title: true },
  });
  await notifyLeagueRosterFillOutcomes(tx, { id: leagueId, title: league.title }, fillOutcomes);
}

/** `loadLeagueTeamRosters` 의 읽기 부분 — DB 를 바꾸지 않는다. 명단 행이 없는 확정 신청 팀은 멤버 폴백이 된다. */
export async function readLeagueTeamRosters(
  tx: Prisma.TransactionClient,
  leagueId: string,
  teamIds: readonly string[],
): Promise<Map<string, LeagueFixtureTeam>> {
  const profile = { select: { profile: { select: { nickname: true, displayName: true } } } } as const;
  const teams = await tx.v1Team.findMany({
    where: { id: { in: [...teamIds] }, status: 'active', deletedAt: null },
    select: {
      id: true,
      name: true,
      memberships: {
        where: { status: 'active' },
        orderBy: { id: 'asc' },
        // userId 는 조정·결장 대조 키로만 쓴다 — 경기 참가자에는 계정 없이 들어간다.
        select: { id: true, userId: true, user: profile },
      },
    },
  });
  const registrations = await tx.v1TournamentRegistration.findMany({
    where: { tournamentId: leagueId, teamId: { in: [...teamIds] }, status: 'confirmed' },
    select: {
      teamId: true,
      _count: { select: { players: true } },
      players: {
        where: { removedAt: null },
        orderBy: { id: 'asc' },
        select: { id: true, userId: true, jerseyNumber: true, goalkeeper: true, user: profile },
      },
    },
  });
  const registrationByTeam = new Map(registrations.map((row) => [row.teamId, row]));
  return new Map(
    teams.map((team) => {
      const registration = registrationByTeam.get(team.id);
      return [team.id, {
        ...team,
        registeredPlayerCount: registration?._count.players ?? 0,
        registeredPlayers: registration?.players ?? [],
      }] as const;
    }),
  );
}

const UNDECIDED_SIDE_NAME = { HOME: '홈 팀 미정', AWAY: '어웨이 팀 미정' } as const;

export async function createLeagueFixture(
  tx: Prisma.TransactionClient,
  games: GamesService,
  input: LeagueFixtureCreationInput,
): Promise<string> {
  const { home, away, title, startAt } = input;
  const resolvedConfig = input.preloadedConfig ?? (await loadLeagueFixtureConfig(tx, input.competitionConfigId));
  // 종료 시각을 안 받았으면(대진 생성에서 경기 시간을 비움·수동 대진 길이 미입력) 시작 + 경기 설정의
  // 정규 시간(연장 제외 피리어드 합계)으로 채운다 — 비워 두면 일정·캘린더가 끝을 모르는 경기가 된다.
  const endAt =
    input.endAt ??
    (startAt === null || resolvedConfig.regulationMinutes === null
      ? null
      : new Date(startAt.getTime() + resolvedConfig.regulationMinutes * 60_000));
  const fieldId = await registerCompetitionPlace(tx, input.leagueId, input.place);

  // ① 팀매치. 리그 대진은 생성 시점에 곧바로 matched 다 — 팀이 비어 있어도 같다(대회 빈 경기와 같은 규칙).
  const teamMatch = await tx.v1TeamMatch.create({
    data: {
      hostTeamId: home?.id ?? null,
      createdByUserId: input.adminUserId,
      sportId: input.sportId,
      regionId: input.regionId,
      title,
      ...toPlaceColumns(input.place),
      fieldId,
      startAt,
      endAt: endAt ?? undefined,
      status: 'matched',
      approvedApplicantTeamId: away?.id ?? null,
      homeSlotId: input.homeSlotId ?? null,
      awaySlotId: input.awaySlotId ?? null,
      competitionConfigVersionId: input.competitionConfigId,
      // A league match is also an official tournament-scoped TeamMatch. Keep
      // the canonical ownership column populated at creation time so audit
      // rows can use the composite (tournamentId, teamMatchId) scope without
      // mutating historical rows from the audit writer.
      tournamentId: input.leagueId,
      leagueId: input.leagueId,
    },
  });

  // ② 양 팀의 팀 일정. 두 팀과 시작 시각이 **모두** 정해졌을 때만 만든다 — 반쪽 경기·날짜 미정 경기는
  //    공개 게이트로 숨겨지며, V1TeamSchedule 은 유효한 시작/종료 시각이 필수다.
  if (home !== null && away !== null && startAt !== null) {
    await createTeamMatchScheduleInTx(tx, home.id, teamMatch.id, title, startAt, endAt);
    await createTeamMatchScheduleInTx(tx, away.id, teamMatch.id, title, startAt, endAt);
  }

  const goalkeeperCode = resolvedConfig.goalkeeperCode;
  // ③ 게임 + 사이드 2개 + 자동 로스터. 팀이 없는 사이드는 참가자 없이 '미정' 이름으로 둔다.
  await games.createFromSourceInTransaction(
    tx,
    {
      sourceType: V1GameSourceType.TEAM_MATCH,
      sourceId: teamMatch.id,
      competitionConfigVersionId: input.competitionConfigId,
      sides: [
        { sideKey: V1GameSideKey.HOME, teamId: home?.id ?? null, displayNameSnapshot: home?.name ?? UNDECIDED_SIDE_NAME.HOME },
        { sideKey: V1GameSideKey.AWAY, teamId: away?.id ?? null, displayNameSnapshot: away?.name ?? UNDECIDED_SIDE_NAME.AWAY },
      ],
      participants: [
        ...(home === null ? [] : fixtureRoster(home, V1GameSideKey.HOME, goalkeeperCode)),
        ...(away === null ? [] : fixtureRoster(away, V1GameSideKey.AWAY, goalkeeperCode)),
      ],
    },
    {
      actor: { actorType: 'USER', actorUserId: input.adminUserId, role: 'platform_ops' },
      expectedVersion: 0,
      durableCommandId: `league-fixture-create:${teamMatch.id}`,
      payloadHash: canonicalGameCommandPayloadHash({ teamMatchId: teamMatch.id, leagueId: input.leagueId }),
    },
  );

  // ④ 승인된 신청서 — 원정 팀이 있을 때만.
  if (away !== null) {
    await tx.v1TeamMatchApplication.create({
      data: {
        teamMatchId: teamMatch.id,
        applicantTeamId: away.id,
        appliedByUserId: input.adminUserId,
        status: 'approved',
        reviewedByUserId: input.adminUserId,
        reviewedAt: new Date(),
        // 자동 생성과 수동 추가가 **같은 함수**를 쓰므로 경로를 단정하지 않는다 —
        // 이 문구는 어드민 화면(팀매치 상세의 applications.message)에 그대로 노출된다.
        message: LEAGUE_APPLICATION_MESSAGE,
      },
    });
  }

  // ⑤ 결과 입력 리마인더. 사용자 확정: 경기 시작 +24시간에도 결과 미입력이면 운영자
  //    리마인더 1회. 시작 시각이 있을 때만 예약하고, updateFixture() 가 시작 시각을 넣거나 바꾸면 새 세대로 스케줄한다.
  if (startAt !== null) {
    await scheduleLeagueResultEntryReminder(tx, { teamMatchId: teamMatch.id, startAt });
  }

  return teamMatch.id;
}
