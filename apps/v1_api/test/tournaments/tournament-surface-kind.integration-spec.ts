import { PrismaService } from '../../src/prisma/prisma.service';
import { AdminService } from '../../src/admin/admin.service';
import { TournamentsReadService } from '../../src/tournaments/tournaments-read.service';
import { TournamentsAdminService } from '../../src/tournaments/tournaments-admin.service';
import { TournamentStaffAccessService } from '../../src/tournaments/staff/tournament-staff-access.service';
import type { TournamentStaffService } from '../../src/tournaments/staff/tournament-staff.service';
import { TournamentOperationsStaffService } from '../../src/tournament-operations/staff/tournament-operations-staff.service';
import { AdminContextService } from '../../src/common/admin-context.service';
import { PublicTournamentRecordsService } from '../../src/games/public-records/public-tournament-records.service';
import { seedCompetitionConfigVersions } from '../../src/tournaments/competition-config/competition-config-backfill';
import type { PrismaClient } from '@prisma/client';
import { seedLeagueOnTournamentAxis } from '../fixtures/league-on-tournament-axis.fixture';

/**
 * **"대회 조회는 대회만 본다" — 누출 회귀 테스트.**
 *
 * 통합(R1) 이후 `v1_tournaments` 는 정규 리그 시즌도 담게 된다(`kind = regular_league`).
 * 이 테스트가 잡는 버그는 **리그 행이 대회 표면으로 새는 것**이다 — 백필(R3)이 실행되면
 * 공개 대회 목록에 리그가 대회 카드로 뜨고, 어드민 목록·상태 탭 카운트·대시보드 KPI 가
 * 함께 오염된다.
 *
 * **필터를 넣었는지가 아니라 안 나오는지를 본다.** 서비스를 실제로 호출해 응답을 확인하며,
 * 세 행을 한 DB 에 함께 심어 매 표면에서 세 케이스를 동시에 검사한다:
 *
 * | 행 | 기대 |
 * |---|---|
 * | `kind = regular_tournament` | 나온다 |
 * | `kind = regular_league` | **안 나온다** |
 * | `kind = null`(R1 이전 행) | **나온다** |
 *
 * 세 번째가 이 테스트의 핵심이다. `TOURNAMENT_SURFACE_KIND` 의 `OR` 을 "단순화"해
 * `{ kind: 'regular_tournament' }` 한 줄로 바꾸면 **R1 이전 대회가 사용자 화면에서
 * 통째로 사라지는데**, 그 순간 이 케이스가 red 가 된다.
 *
 * **어디까지 막는지가 표면마다 다르다 — 그것도 함께 건다.**
 *
 * | 표면 | 리그 |
 * |---|---|
 * | 공개 대회 목록 (기본) | **안 나온다** — `kind` 기본값이 `tournament` 다 |
 * | 공개 대회 목록 (`?kind=league` · `?kind=all`) | **나온다** — API 계약으로만 열려 있고 화면은 아직 안 보낸다 |
 * | 어드민 목록 · 상태 탭 · 대시보드 KPI | **안 나온다** — 여기는 앞으로도 닫힌다 |
 * | 공개 대회 기록 — **일정(`getSchedule`)** | **열린다** (2026-09-01 사용자 확정 B안) |
 * | 공개 대회 기록 — 선수기록·경기단건 | **안 열린다** |
 * | 공개 상세 · 공개 통합 순위 | **열린다** (read-swap 의 목적) |
 *
 * ⚠️ **"공개 목록"과 "어드민 목록"을 한 줄로 묶지 마라.** 둘은 이제 다른 답을 갖는다 —
 * 공개 목록은 파라미터로 열 수 있고 어드민 목록은 못 연다. 묶어서 *"목록은 안 나온다"* 로
 * 적으면 다음 사람이 어드민 목록도 같은 방식으로 열어도 되는 줄 안다.
 *
 * 상세·순위를 연 것은 실수가 아니라 이 개편의 목적이다 — 리그 시즌을 대회 표면에서 볼 수
 * 있게 하는 것. 다만 **열기 전에** 그 화면이 리그 축 데이터로 채워지도록 먼저 만들었다
 * (`leagueFixtures` · 대진표 공개 게이트 제외 · 순위 섹션 게이트). 순서를 뒤집으면
 * 사용자는 404 대신 빈 껍데기를 본다.
 *
 * 목록을 계속 막는 이유는 다르다: 리그는 자기 목록이 따로 있고, 대회 목록에 섞이면 성격이
 * 다른 카드 두 종류가 한 목록에 뜬다.
 */
const ids = {
  adminUserId: '9a000000-0000-4000-8000-000000000001',
  adminId: '9a000000-0000-4000-8000-000000000002',
  sportId: '9a000000-0000-4000-8000-000000000010',
  regionId: '9a000000-0000-4000-8000-000000000012',
  tournament: '9a000000-0000-4000-8000-000000000020',
  league: '9a000000-0000-4000-8000-000000000021',
  legacyNullKind: '9a000000-0000-4000-8000-000000000022',
  /** 예정(draft) 리그 — 사용자에게 보여야 한다. 리그 전용 목록이 지금까지 보여 온 상태다. */
  draftLeague: '9a000000-0000-4000-8000-000000000023',
  /** 준비 중(draft) 대회 — **계속 감춰야 한다**(사용자 명시). 위와 짝이 되는 대조군. */
  draftTournament: '9a000000-0000-4000-8000-000000000024',
  /** 비공개(`isPublic = false`) 대회·리그와 보류 리그 — 공개 상세가 404 를 내야 하는 행이다. */
  privateTournament: '9a000000-0000-4000-8000-000000000025',
  privateLeague: '9a000000-0000-4000-8000-000000000026',
  heldLeague: '9a000000-0000-4000-8000-000000000027',
  /** 위 대회·리그 전부에 배정된 스태프 — `GET /me/tournament-staff` 시험용. */
  staffUserId: '9a000000-0000-4000-8000-000000000003',
  tournamentFixture: '9a000000-0000-4000-8000-000000000030',
  leagueFixture: '9a000000-0000-4000-8000-000000000031',
} as const;

const prisma = new PrismaService();

describe('대회 표면은 정규 리그 시즌을 보여주지 않는다 (real DB)', () => {
  let read: TournamentsReadService;
  let admin: TournamentsAdminService;
  let adminSvc: AdminService;
  let records: PublicTournamentRecordsService;
  let myStaff: TournamentOperationsStaffService;

  beforeAll(async () => {
    if (!process.env.DATABASE_URL) {
      throw new Error('DATABASE_URL is required for this integration verification');
    }
    await prisma.$connect();

    await prisma.v1User.create({
      data: {
        id: ids.adminUserId,
        email: 'surface-kind-admin@example.test',
        accountStatus: 'active',
        onboardingStatus: 'completed',
      },
    });
    await prisma.v1AdminUser.create({
      data: { id: ids.adminId, userId: ids.adminUserId, adminRole: 'owner', status: 'active' },
    });
    await prisma.v1Sport.create({
      data: { id: ids.sportId, code: 'futsal', name: '풋살', sortOrder: 1 },
    });

    // 세 행 모두 **공개 목록에 뜰 수 있는 status** 로 만든다 — status 때문에 빠지면
    // kind 필터가 동작한 것인지 알 수 없다.
    // **대진표를 공개해 둔다.** `getMatch` 는 대회 조회 직후 `isBracketPublished` 게이트를
    // 지나는데, 이 값이 없으면 **대회 id 도 리그 id 도 똑같이 404** 라 kind 필터가 있든 없든
    // 통과하는 무의미한 테스트가 된다(Copilot 리뷰 지적 — 필터를 제거한 변이 실행에서
    // getSchedule·getPlayerRecords·getPlayerRecordsForAdmin 3건만 red 였고 getMatch 는 green 이었다).
    // ⚠️ 그 관측은 **2026-09-01 이전**의 것이다 — 지금은 getSchedule 이 리그에 열려 있어
    // 그 목록에서 빠졌다(아래 전용 케이스). 이 픽스처가 대진표를 공개해 두는 이유 자체는
    // 그대로다: 안 그러면 getMatch 가 kind 와 무관하게 404 라 무의미한 단언이 된다.
    const bracketPublishedAt = new Date('2026-01-01T00:00:00.000Z');
    await prisma.v1Tournament.create({
      data: {
        id: ids.tournament,
        sportId: ids.sportId,
        title: '표면 테스트 대회',
        status: 'in_progress',
        bracketPublishedAt,
      },
    });
    await prisma.v1Tournament.create({
      data: {
        id: ids.league,
        sportId: ids.sportId,
        title: '표면 테스트 리그 시즌',
        status: 'in_progress',
        kind: 'regular_league',
        bracketPublishedAt,
      },
    });
    // 예정 리그와 준비 중 대회 — **같은 `draft` 인데 답이 달라야 한다.**
    // 대회의 draft 는 운영자 준비 중이고, 리그의 draft 는 사용자가 보는 "예정" 이다.
    await prisma.v1Tournament.create({
      data: {
        id: ids.draftLeague,
        sportId: ids.sportId,
        title: '표면 테스트 예정 리그',
        status: 'draft',
        kind: 'regular_league',
      },
    });
    await prisma.v1Tournament.create({
      data: {
        id: ids.draftTournament,
        sportId: ids.sportId,
        title: '표면 테스트 준비중 대회',
        status: 'draft',
        kind: 'regular_tournament',
      },
    });
    // **거울 뒤의 진짜 리그 행을 함께 심는다.** 거울(`v1_tournaments`)만 있고 리그
    // (`v1_leagues`)가 없으면 `getOverallStandings` 가 리그 축 조회에서 못 찾아 던지는데,
    // 그 코드가 표면 게이트의 코드와 **똑같이** `TOURNAMENT_NOT_FOUND` 다 — 즉 게이트를
    // 없애도 이 스펙이 green 으로 남는다(실측: 리그 경로에 PROBE 코드를 심자 red 가 됐다).
    // 리그 행이 있어야 "게이트가 막았다" 와 "리그가 없다" 가 갈린다.
    await prisma.v1Region.create({
      data: { id: ids.regionId, code: 'surface-kind-region', name: '표면테스트권역', level: 1 },
    });
    await seedLeagueOnTournamentAxis(prisma, {
      id: ids.league,
      title: '표면 테스트 리그 시즌',
      sportId: ids.sportId,
      regionId: ids.regionId,
      createdByAdminUserId: ids.adminId,
      state: 'active',
      startsOn: new Date('2026-01-01T00:00:00.000Z'),
      endsOn: new Date('2026-02-01T00:00:00.000Z'),
    });

    // 공개 상세가 404 를 내야 하는 세 행 — 대회·리그 둘 다 비공개와 보류가 같은 답이어야 한다.
    await prisma.v1Tournament.create({
      data: { id: ids.privateTournament, sportId: ids.sportId, title: '표면 테스트 비공개 대회', status: 'in_progress', kind: 'regular_tournament', isPublic: false },
    });
    await prisma.v1Tournament.create({
      data: { id: ids.privateLeague, sportId: ids.sportId, title: '표면 테스트 비공개 리그', status: 'in_progress', kind: 'regular_league', isPublic: false },
    });
    await prisma.v1Tournament.create({
      data: { id: ids.heldLeague, sportId: ids.sportId, title: '표면 테스트 보류 리그', status: 'on_hold', heldFromStatus: 'in_progress', kind: 'regular_league' },
    });

    // R1 이전 행 재현 — DEFAULT 가 채우지 못한 상태를 명시적으로 만든다.
    await prisma.v1Tournament.create({
      data: {
        id: ids.legacyNullKind,
        sportId: ids.sportId,
        title: '표면 테스트 R1 이전 행(kind 없음)',
        status: 'in_progress',
        kind: null,
        bracketPublishedAt,
      },
    });

    // **경기 단건(getMatch)이 대회 id 로는 실제로 열려야** 리그 id 의 404 가 의미를 갖는다.
    // 두 행에 **똑같이** 대진·경기를 심는다 — 차이가 kind 하나뿐이어야 필터를 증명한다.
    // 갓 마이그레이션한 DB 에는 설정 버전 행이 없다 — 운영과 같은 시더를 그대로 부른다
    // (`findFirstOrThrow({status:'ACTIVE'})` 로 기존 행에 기대면 여기서 터진다, 실측).
    await seedCompetitionConfigVersions(prisma as unknown as PrismaClient);
    const competitionConfig = await prisma.v1CompetitionConfigVersion.findFirstOrThrow({
      where: { name: 'futsal-v1', status: 'ACTIVE' },
      orderBy: { version: 'desc' },
    });
    for (const [fixtureId, tournamentId] of [
      [ids.tournamentFixture, ids.tournament],
      [ids.leagueFixture, ids.league],
    ] as ReadonlyArray<readonly [string, string]>) {
      await prisma.v1TeamMatch.create({
        data: {
          id: fixtureId,
          tournamentId,
          sportId: ids.sportId,
          title: `Surface kind canonical match ${fixtureId}`,
          status: 'matched',
          competitionConfigVersionId: competitionConfig.id,
        },
      });
      await prisma.v1TournamentMatchDetails.create({
        data: { teamMatchId: fixtureId, tournamentId, round: 'group', fixtureNumber: 1 },
      });
      const game = await prisma.v1Game.create({
        data: {
          sourceType: 'TEAM_MATCH',
          teamMatchId: fixtureId,
          competitionConfigVersionId: competitionConfig.id,
        },
        select: { id: true },
      });
      // 가시성 정책이 없으면 `?? 'HIDDEN'` 로 떨어져 mode 게이트에서 404 다 — 그러면
      // 대진 게이트를 열어 둔 의미가 없어지고 다시 무의미한 테스트가 된다.
      await prisma.v1GameVisibilityPolicy.create({ data: { gameId: game.id, mode: 'LIVE' } });
    }

    await prisma.v1User.create({
      data: { id: ids.staffUserId, email: 'surface-kind-staff@example.test', accountStatus: 'active', onboardingStatus: 'completed' },
    });
    for (const tournamentId of [
      ids.tournament, ids.league, ids.legacyNullKind, ids.draftLeague, ids.draftTournament,
      ids.privateTournament, ids.privateLeague, ids.heldLeague,
    ]) {
      await prisma.v1TournamentStaffAssignment.create({
        data: { tournamentId, userId: ids.staffUserId, grantedByUserId: ids.adminUserId, role: 'TOURNAMENT_DIRECTOR' },
      });
    }

    read = new TournamentsReadService(prisma, new TournamentStaffAccessService(prisma));
    myStaff = new TournamentOperationsStaffService(prisma, new TournamentStaffAccessService(prisma), {} as TournamentStaffService);
    admin = new TournamentsAdminService(
      prisma,
      new AdminContextService(prisma),
      // list() 는 알림을 쓰지 않는다 — 생성자 시그니처만 채운다.
      undefined as never,
    );
    adminSvc = new AdminService(prisma);
    records = new PublicTournamentRecordsService(prisma, new TournamentStaffAccessService(prisma));
  });

  // 심은 행을 지우지 않는다 — `isolated-integration-environment` 가 **파일마다 DB 를
  // 클론해서 주고 teardown 에서 통째로 DROP** 한다(같은 파일 :38 CREATE ... TEMPLATE,
  // :89 DROP DATABASE). 직접 지우면 쿼리만 늘고, 그 정리가 실패하면 afterAll 에러가
  // 진짜 실패 원인을 가린다.
  afterAll(async () => {
    await prisma.$disconnect();
  });

  // **id 로 찍는 단건 조회도 막아야 한다.** #856 은 목록·집계 6곳만 걸었고 `findUnique({where:{id}})`
  // 계열은 "어드민 가드 뒤라 안전"으로 넘겼는데, 그 판단이 틀렸다 — 가드는 **권한**을 막지
  // **잘못된 id** 를 막지 않는다. 백필(R3)로 리그 id 가 `v1_tournaments` 에 실재하게 되자
  // alpha 에서 `/tournaments/:리그id/schedule` 이 **리그 제목을 실은 200** 을 줬다(실측).
  // ⚠️ **`getSchedule` 은 이 목록에서 의도적으로 빠졌다** — 아래 전용 케이스로 옮겼다.
  // 지운 게 아니라 **계약이 바뀐 것**이다(그 케이스의 doc comment 참조). 나머지 셋은 그대로
  // 막힌다 — 하나가 열렸다고 표면 전체가 열린 것으로 읽지 마라.
  it.each([
    ['getPlayerRecords', (id: string) => records.getPlayerRecords(id)],
    ['getPlayerRecordsForAdmin', (id: string) => records.getPlayerRecordsForAdmin(id)],
    ['getMatch', () => records.getMatch(ids.league, ids.leagueFixture, undefined)],
  ])('공개 대회 기록 %s — 리그 id 로는 열리지 않는다', async (_name, call) => {
    // 코드를 하드코딩하지 않는다 — 이 서비스는 경로마다 다른 코드를 쓴다
    // (`TOURNAMENT_MATCH_NOT_FOUND` / `TOURNAMENT_NOT_FOUND`). 중요한 것은 **404 로 막히는 것**이고,
    // 어떤 코드인지가 아니다. 코드를 추측해 박았다가 이 테스트가 3건 red 였다.
    await expect(call(ids.league)).rejects.toMatchObject({ status: 404 });
  });

  /**
   * **`getSchedule` 만 의도적으로 열었다 — 이 스위트에서 유일하게 뒤집힌 계약이다.**
   *
   * 왜: `/tournaments/:id` 가 통합 축으로 넓어져 리그가 상세를 통과하는데, 화면이 부르는
   * 이 API 만 리그에서 404 라 **`/schedule` 과 `/bracket` 이 둘 다** "경기 정보를 찾을 수
   * 없어요" 만 그렸다(두 화면이 같은 `ScheduleContent` 를 쓴다). 리그 상세의 주 CTA 가
   * 에러 화면으로 가는 상태였다.
   *
   * ⚠️ **"봉쇄가 깨졌다" 로 읽지 마라.** 표면 전체가 아니라 이 한 메서드만 열렸고,
   * `getPlayerRecords`·`getPlayerRecordsForAdmin`·`getMatch` 는 **위 케이스가 계속 막는다.**
   * 되돌리려면 그게 왜 열렸는지부터 보라 — 되돌리는 순간 두 화면이 다시 죽는다.
   *
   * `bracketPublished: true` 는 "대진표가 공개됐다" 가 아니라 **"이 게이트는 리그에 해당
   * 없다"** 는 뜻이다. `false` 를 주면 화면이 "대진표가 아직 공개되지 않았어요" 를 영원히
   * 그린다. 이 픽스처 리그엔 `V1TeamMatch` 가 없어 `items`·`standings` 가 비는 것이 정상이다.
   */
  it('공개 대회 기록 getSchedule — 리그 id 로 열린다 (의도된 예외)', async () => {
    await expect(records.getSchedule(ids.league, {} as never, undefined)).resolves.toMatchObject({
      tournamentId: ids.league,
      tournamentTitle: '표면 테스트 리그 시즌',
      bracketPublished: true,
      unscheduled: [],
    });
  });

  it('같은 경로가 대회 id 와 kind=null 구행에는 여전히 열린다', async () => {
    // 막는 것만 확인하면 **전부 404 로 만들어도 통과**한다. 통과해야 할 것이 통과하는지도 본다.
    await expect(records.getSchedule(ids.tournament, {} as never, undefined)).resolves.toBeDefined();
    await expect(records.getSchedule(ids.legacyNullKind, {} as never, undefined)).resolves.toBeDefined();
    // getMatch 는 대회 조회 뒤에 대진 공개·가시성 게이트가 더 있어, 이 양성 단언이 없으면
    // 위 404 가 **필터 때문인지 게이트 때문인지 구분되지 않는다.**
    // `tournamentTitle` 로 단언한다 — alpha 에서 리그 제목을 실어 나른 필드가 이것이다.
    await expect(records.getMatch(ids.tournament, ids.tournamentFixture, undefined)).resolves.toMatchObject({
      fixtureId: ids.tournamentFixture,
      tournamentTitle: '표면 테스트 대회',
    });
  });

  /**
   * **기본값을 못박는다 — 게이트가 이걸 못 잡는다.**
   *
   * `v1-surface-check` 는 *"어디서 종류를 고르는가"*(`COMPETITION_LIST_SURFACE` 사용처)를
   * 세지 *"무엇을 골랐는가"* 는 안 본다. 즉 기본값을 `'tournament'` → `'all'` 로 바꾸는
   * 한 글자 변경은 **게이트를 그대로 통과한다**(실측). 그건 테스트의 몫이다.
   *
   * 그리고 그게 앞으로 가장 있을 법한 변경이다 — 화면이 두 종류를 그릴 수 있게 되면
   * 기본값을 뒤집는 것이 다음 단계다. 그때 이 단언이 red 가 되어 **의도한 변경임을
   * 밝히게** 만든다.
   */
  it('공개 대회 목록 — 기본값은 대회만. 리그는 빠지고 kind 가 없는 R1 이전 행은 남는다', async () => {
    const res = await read.list({ limit: 100 } as never);
    const listedIds = (res.items as Array<{ id: string }>).map((row) => row.id);

    expect(listedIds).toContain(ids.tournament);
    expect(listedIds).toContain(ids.legacyNullKind);
    expect(listedIds).not.toContain(ids.league);
  });

  /**
   * `kind` 는 **API 계약으로만** 열려 있다 — 화면은 아직 이 파라미터를 보내지 않는다.
   * 세 값이 각각 다른 집합을 내는지 한자리에서 대조한다. 하나만 확인하면 "필터가 걸렸다"와
   * "우연히 같은 답이 나왔다" 를 구분할 수 없다.
   */
  it('kind 파라미터 — 세 값이 각각 다른 집합을 낸다', async () => {
    const idsOf = async (kind?: string) =>
      ((await read.list({ limit: 100, ...(kind ? { kind } : {}) } as never)).items as Array<{
        id: string;
      }>).map((row) => row.id);

    const [dflt, tournament, league, all] = await Promise.all([
      idsOf(),
      idsOf('tournament'),
      idsOf('league'),
      idsOf('all'),
    ]);

    // 기본값 === tournament. 둘이 갈리면 "기본값이 무엇인가" 가 두 답을 갖는다.
    expect(dflt.sort()).toEqual(tournament.sort());

    expect(tournament).toContain(ids.tournament);
    expect(tournament).toContain(ids.legacyNullKind);
    expect(tournament).not.toContain(ids.league);

    // 리그만 — R1 이전 행(kind=null)은 **대회 쪽**이라 여기 없어야 한다.
    expect(league).toContain(ids.league);
    expect(league).not.toContain(ids.tournament);
    expect(league).not.toContain(ids.legacyNullKind);

    // 전체 — 셋 다.
    expect(all).toContain(ids.tournament);
    expect(all).toContain(ids.legacyNullKind);
    expect(all).toContain(ids.league);
  });
  /**
   * **같은 `draft` 인데 종류마다 답이 다르다** — 2026-09-01 사용자 확정(A안).
   *
   * 통합 목록이 리그를 담기 시작하자 **예정 리그가 통째로 사라졌다.** 리그 전용 목록이
   * 지금까지 보여 온 상태인데, 대회 축의 `draft`(운영자 준비 중)와 같은 열에 담겨 있어
   * 함께 걸러졌다(실측: 리그 88건 중 통합 목록 53건 · 빠진 35건이 전부 draft).
   *
   * ⚠️ **대조군이 이 테스트의 절반이다.** 리그만 보면 *"draft 를 통째로 열었다"* 와
   * 구분되지 않는다 — 대회의 draft 가 **계속 안 보이는 것**까지 봐야 게이트가 살아 있다.
   */
  it('예정(draft) 리그는 목록에 보이고, 준비 중 대회는 계속 감춰진다', async () => {
    const idsOf = async (kind?: string) =>
      ((await read.list({ limit: 100, ...(kind ? { kind } : {}) } as never)).items as Array<{
        id: string;
      }>).map((row) => row.id);

    const [dflt, league, all] = await Promise.all([idsOf(), idsOf('league'), idsOf('all')]);

    expect(league).toContain(ids.draftLeague);
    expect(all).toContain(ids.draftLeague);

    // 대조군 — 대회의 draft 는 어느 표면에서도 안 나온다.
    expect(dflt).not.toContain(ids.draftTournament);
    expect(all).not.toContain(ids.draftTournament);
  });

  /**
   * **목록에만 올리면 카드는 보이는데 눌러서 못 연다** — 안 보이는 것보다 나쁘다.
   * 실측(2026-09-01)에서 이미 그 비대칭이 있었다: draft 리그가 목록 밖인데
   * `/schedule` 은 200 이라 경로마다 답이 달랐다.
   */
  it('예정 리그 상세가 열린다 — 목록과 같은 조건이어야 한다', async () => {
    await expect(read.get(ids.draftLeague, undefined as never)).resolves.toMatchObject({
      id: ids.draftLeague,
    });
  });

  it('대조군: 준비 중 대회 상세는 계속 404 다', async () => {
    await expect(read.get(ids.draftTournament, undefined as never)).rejects.toMatchObject({
      status: 404,
    });
  });

  /**
   * **상세는 의도적으로 열려 있다** — 리그 시즌을 대회 표면에서 볼 수 있게 하는 것이
   * read-swap 의 목적이다. 열기 전에 상세 응답이 리그 대진을 싣고(`leagueFixtures`),
   * 대진표 공개 게이트가 리그에 안 걸리고, 화면이 그것을 그리도록 먼저 만들었다 —
   * 순서를 뒤집으면 사용자는 404 대신 빈 껍데기를 본다.
   *
   * **목록은 그대로 닫혀 있다**(위 테스트들). 리그는 자기 목록이 따로 있고, 대회 목록에
   * 섞이면 카드 두 종류가 한 목록에 뜬다.
   */
  it('공개 대회 상세 — 리그 id 로도 열린다(목록은 그대로 닫혀 있다)', async () => {
    await expect(read.get(ids.tournament)).resolves.toEqual(expect.objectContaining({ id: ids.tournament }));
    await expect(read.get(ids.legacyNullKind)).resolves.toEqual(
      expect.objectContaining({ id: ids.legacyNullKind }),
    );
    await expect(read.get(ids.league)).resolves.toEqual(
      expect.objectContaining({ id: ids.league, kind: 'regular_league' }),
    );
  });

  /**
   * **운영자 화면이 공개 상세를 부르지 않아도 되도록 `GET /me/tournament-staff` 가 미리 알려 주는 값.**
   * 값이 공개 상세의 답과 어긋나면 운영 화면이 열리는 화면을 감추거나 404 인 화면을 가리킨다 —
   * 그래서 기대값을 적어 두는 데서 그치지 않고 **대회마다 `get()` 의 404 여부와 직접 대조**한다.
   */
  it('내 담당 대회의 tournamentPublic — 공개 대회·리그와 예정 리그는 true, 준비 중 대회·비공개·보류는 false', async () => {
    const mine = await myStaff.myAssignments(ids.staffUserId);
    const flags = Object.fromEntries(mine.items.map((item) => [item.tournamentId, item.tournamentPublic]));

    expect(flags).toEqual({
      [ids.tournament]: true,
      [ids.legacyNullKind]: true,
      [ids.league]: true,
      [ids.draftLeague]: true,
      [ids.draftTournament]: false,
      [ids.privateTournament]: false,
      [ids.privateLeague]: false,
      [ids.heldLeague]: false,
    });
  });

  it('tournamentPublic 은 대회마다 공개 상세가 열리는지와 같다', async () => {
    const mine = await myStaff.myAssignments(ids.staffUserId);
    expect(mine.items).toHaveLength(8);

    for (const item of mine.items) {
      const opens = await read.get(item.tournamentId).then(
        () => true,
        (error: { status?: number }) => {
          if (error.status === 404) return false;
          throw error;
        },
      );
      expect(item.tournamentPublic).toBe(opens);
    }
  });

  /**
   * **통합 순위만 의도적으로 열려 있다 — 표면에서 유일하게 뚫어 둔 구멍이다.**
   *
   * 거울 행에는 조도 대진도 없어 대회 축 계산으로는 **빈 순위표**가 나온다. 404 보다 나쁘다:
   * 에러가 아니라 "아직 순위가 없다" 로 읽힌다. 그래서 `getOverallStandings` 만
   * `ALL_COMPETITION_KINDS` 로 넓혀 리그 축에서 같은 모양을 만든다
   * (`scripts/tournament-league-allowed-baseline.json` 에 why 와 함께 묶여 있다).
   *
   * 여기서는 **열렸다는 사실**만 본다 — 값의 정확성(승점·진행률·무효 제외)은
   * `tournament-overall-standings-league.integration-spec.ts` 가 실 데이터로 검증한다.
   * 이 리그에는 팀도 대진도 없으므로 빈 순위표가 정상이다.
   */
  it('공개 통합 순위 — 리그 id 로도 열린다', async () => {
    await expect(read.getOverallStandings(ids.league)).resolves.toMatchObject({
      standings: [],
      progress: { total: 0, played: 0, remaining: 0 },
      magicNumber: null,
    });
    // 대조군: 대회 축은 그대로 열려 있다.
    await expect(read.getOverallStandings(ids.tournament)).resolves.toBeDefined();
    // 상세도 열려 있다 — 그건 바로 위 테스트가 단언한다(여기서 중복하지 않는다).
  });

  it('어드민 대회 목록과 상태 탭 카운트가 같은 조건을 본다', async () => {
    const res = await admin.list({ id: ids.adminUserId } as never, { limit: 100 } as never);
    const listedIds = (res.items as Array<{ id: string }>).map((row) => row.id);

    expect(listedIds).toContain(ids.tournament);
    expect(listedIds).toContain(ids.legacyNullKind);
    expect(listedIds).not.toContain(ids.league);

    // facet 이 목록과 어긋나면 탭 숫자가 행 수보다 크게 나온다. 리그 행의 kind 를
    // 잠깐 대회로 바꿔 **정확히 1 늘어나는지**로 확인한다 — 절대값은 다른 시드에
    // 좌우되지만 증분은 이 행 하나만 반영한다.
    const before = (res.summary as { byStatus: Record<string, number> }).byStatus.in_progress ?? 0;
    await prisma.v1Tournament.update({ where: { id: ids.league }, data: { kind: 'regular_tournament' } });
    const after = await admin.list({ id: ids.adminUserId } as never, { limit: 100 } as never);
    await prisma.v1Tournament.update({ where: { id: ids.league }, data: { kind: 'regular_league' } });
    expect((after.summary as { byStatus: Record<string, number> }).byStatus.in_progress).toBe(before + 1);
  });

  it("대시보드 '진행 중 대회' KPI 가 리그를 세지 않는다", async () => {
    const withLeague = await adminSvc.hubInbox({ id: ids.adminUserId } as never);
    const before = (withLeague as { tournamentsInProgress: number }).tournamentsInProgress;

    // 리그 행을 대회로 바꾸면 카운트가 정확히 1 늘어야 한다 — 그래야 이 KPI 가
    // kind 를 실제로 보고 있다는 뜻이다(숫자가 그대로면 필터가 아니라 우연이다).
    await prisma.v1Tournament.update({ where: { id: ids.league }, data: { kind: 'regular_tournament' } });
    const after = await adminSvc.hubInbox({ id: ids.adminUserId } as never);
    await prisma.v1Tournament.update({ where: { id: ids.league }, data: { kind: 'regular_league' } });

    expect((after as { tournamentsInProgress: number }).tournamentsInProgress).toBe(before + 1);
  });
});
