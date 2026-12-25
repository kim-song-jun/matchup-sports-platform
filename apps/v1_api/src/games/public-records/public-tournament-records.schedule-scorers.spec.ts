import type { PrismaService } from '../../prisma/prisma.service';
import { TournamentStaffAccessService } from '../../tournaments/staff/tournament-staff-access.service';
import { PublicTournamentRecordsService } from './public-tournament-records.service';

/**
 * 일정 카드 득점자 요약(`getSchedule` -> `PublicScheduleEntry.scorers`) 전용 스펙.
 * `public-tournament-records.service.spec.ts`와 같은 손수 구현 fake-Prisma 패턴을
 * 재사용하되, 그 스펙은 `getMatch`(findFirst 경로)만 다루므로 `getSchedule`이 쓰는
 * `findMany` 경로는 여기서 새로 흉내 낸다.
 */

const TOURNAMENT_ID = 'tournament-1';

/**
 * Most schedule tests use a type-only access stub because they exercise public
 * presentation. The open-tournament staff-scope cases below use the real
 * `TournamentStaffAccessService` policy so a scoped field operator cannot
 * accidentally receive a tournament-wide identity bypass.
 */
const UNUSED_ACCESS_SERVICE = {} as unknown as TournamentStaffAccessService;

type FakeFixture = {
  id: string;
  round: string;
  fixtureNumber: number;
  legNumber: number;
  groupId: null;
  scheduledAt: Date;
  venue: null;
  status: string;
  homeRegistrationId: string;
  awayRegistrationId: string;
  homeRegistration: { team: { id: string; name: string } };
  awayRegistration: { team: { id: string; name: string } };
  group: null;
  field: { id: string; name: string } | null;
  videos: never[];
  game: {
    id: string;
    state: string;
    visibilityPolicy: { mode: string; lineupAt: null };
    currentOfficialRevision: {
      state: string;
      supersedesId: null;
      /** 스키마상 nullable — 레거시/백필 OFFICIAL 리비전은 비어 있을 수 있다. */
      officialAt: Date | null;
      score: unknown;
      goalEvents?: unknown;
      /** 프로덕션 select 가 항상 돌려주는 필드라 fake 도 필수로 둔다 — 생략을 허용하면
       *  `undefined !== 'NORMAL'` 이 참이 되어 정상 경기가 몰수로 오판된다. */
      outcomeReason: 'NORMAL' | 'FORFEIT' | 'ABANDONED';
      outcomeNote: string | null;
    } | null;
    sides: { id: string; sideKey: 'HOME' | 'AWAY' }[];
    periods: { number: number; state: string; startedAt?: Date | null; endedAt?: Date | null; pausedTotalMs?: number; pausedAt?: Date | null }[];
    participants: { id: string; sideId: string; userId: string | null; displayNameSnapshot: string; jerseyNumber: number | null }[];
    /** 경기 설정 스냅샷 — `periodCount`/`periodMinutes` 산출용. 생략하면 설정 없음. */
    competitionConfig?: { periods: unknown } | null;
  } | null;
};

type FakeCanonicalScheduleRow = {
  advancementTargets?: { targetSide: 'HOME' | 'AWAY'; sourceOutcome: 'WINNER' | 'LOSER'; source: { round: string; fixtureNumber: number } }[];
  homeDisplayLabel?: string | null;
  awayDisplayLabel?: string | null;
  teamMatchId: string;
  tournamentId: string;
  groupId: null;
  round: string;
  fixtureNumber: number;
  legNumber: number;
  homeRegistrationId: string | null;
  awayRegistrationId: string | null;
  group: null;
  homeRegistration: { team: { id: string; name: string } } | null;
  awayRegistration: { team: { id: string; name: string } } | null;
  teamMatch: {
    homeSlot?: Record<string, unknown> | null;
    awaySlot?: Record<string, unknown> | null;
    startAt: Date | null;
    placeName: null;
    status: string;
    fieldId: string | null;
    field: { id: string; name: string } | null;
    videos: { id: string }[];
    game: FakeFixture['game'];
  };
};

/** `loadParticipantNameProfiles`가 조회하는 V1UserProfile 투영 -- 스펙 전용 fake 타입. */
type FakeNameProfile = {
  userId: string;
  realName: string | null;
  displayName: string | null;
  nickname: string;
  tournamentRealNameVisible: boolean;
  /**
   * 프로덕션 select 가 항상 돌려주는 필드라 픽스처도 필수로 둔다 -- 생략을 허용하면
   * `undefined !== null` 이 참이 되어 미탈퇴 프로필이 탈퇴로 오판된다.
   */
  deletedAt: Date | null;
};

type FakeGoalEvent = {
  id: string;
  gameId: string;
  // 취소는 GOAL 행이 아니라 CORRECTION 행이 `reversesEventId` 로 가리킨다.
  // fake 가 type 을 안 갖고 있으면 그 구조를 흉내낼 수 없어, 취소된 골이
  // 그대로 남는 실제 버그를 이 스펙이 못 잡는다(알파 실측으로 드러난 사고).
  type: 'GOAL' | 'OWN_GOAL' | 'CARD' | 'FOUL' | 'SUBSTITUTION' | 'CORRECTION';
  sideId: string;
  participantId: string | null;
  period: number | null;
  clockMs: number;
  reversesEventId: string | null;
  /** CARD 이벤트의 색상은 컬럼이 아니라 payload(`{ card: 'YELLOW' | 'RED' }`)에 있다. */
  payload?: unknown;
};

function buildFakePrisma(options: {
  fixtures: FakeFixture[];
  canonicalRows?: FakeCanonicalScheduleRow[];
  consentLinks: { participantId: string; linkId: string; userId: string }[];
  consentSnapshots: { linkId: string; state: 'GRANTED' | 'REVOKED'; effectiveAt: Date }[];
  /**
   * 사용자 단위 공개 동의(Task 24 규칙 재정의, 2026-08-13). 기본값 없음 --
   * `loadParticipantConsentEligibility`가 `consentLinks`에 있는 userId만
   * 조회하므로, 롤백 스위치 테스트처럼 링크가 있는 케이스는 반드시 이 필드도
   * 채워야 eligible로 남는다.
   */
  userConsents?: { userId: string; state: 'GRANTED' | 'REVOKED' }[];
  /**
   * 2026-08-18 대회 실명 표시 정책 -- `loadParticipantNameProfiles`가 in 조회하는
   * V1UserProfile 행. 기본값 빈 배열이라 userId가 있는 참가자라도 프로필이 없으면
   * (매칭 profile row 없음) 스냅샷으로 폴백하는 기존 테스트를 그대로 둔다.
   */
  nameProfiles?: FakeNameProfile[];
  goalEvents: FakeGoalEvent[];
  /**
   * 참가팀 공개 정책 통일(fix/v1-publish) — 기본값 'closed'(hideIdentity 항상
   * false)로 이 파일의 기존(득점자 요약) 테스트를 그대로 둔다. 팀명 숨김 자체를
   * 검증하는 아래 describe 블록만 'open'으로 override한다.
   */
  tournamentStatus?: string;
  tournamentId?: string;
  showTeamFouls?: boolean;
  teamFoulThreshold?: number | null;
}): PrismaService {
  const database = {
    v1Tournament: {
      async findFirst() {
        return {
          id: options.tournamentId ?? TOURNAMENT_ID,
          title: '테스트 대회',
          status: options.tournamentStatus ?? 'closed',
          bracketPublishedAt: new Date('2026-01-01T00:00:00.000Z'),
          bracketPublishScheduledAt: null,
          showTeamFouls: options.showTeamFouls ?? false,
          teamFoulThreshold: options.teamFoulThreshold ?? null,
        };
      },
    },
    // getSchedule 은 순위 행이 아직 없는 조별 조를 찾아 '전 지표 0' 기준선을 만든다(#374).
    // 이 spec 의 관심사는 득점자 요약이라 기준선 대상이 없는 상태(빈 배열)로 둔다.
    v1TournamentGroup: {
      async findMany() {
        return [];
      },
    },
    v1TournamentMatchDetails: {
      async findMany() {
        if (options.canonicalRows !== undefined) return options.canonicalRows;
        return options.fixtures.map((fixture): FakeCanonicalScheduleRow => ({
          teamMatchId: fixture.id,
          tournamentId: options.tournamentId ?? TOURNAMENT_ID,
          groupId: fixture.groupId,
          round: fixture.round,
          fixtureNumber: fixture.fixtureNumber,
          legNumber: fixture.legNumber,
          homeRegistrationId: fixture.homeRegistrationId,
          awayRegistrationId: fixture.awayRegistrationId,
          group: fixture.group,
          homeRegistration: fixture.homeRegistration,
          awayRegistration: fixture.awayRegistration,
          teamMatch: {
            startAt: fixture.scheduledAt,
            placeName: fixture.venue,
            status: fixture.status,
            fieldId: fixture.field?.id ?? null,
            field: fixture.field,
            videos: fixture.videos,
            game: fixture.game,
          },
        }));
      },
    },
    v1TournamentStanding: {
      async findMany() {
        return [];
      },
    },
    v1GameOperationFlag: {
      async findUnique() {
        return { value: 'on' };
      },
    },
    v1ParticipantIdentityLinkCurrent: {
      async findMany() {
        return options.consentLinks;
      },
    },
    v1ParticipantConsentSnapshot: {
      async findMany() {
        return options.consentSnapshots;
      },
    },
    v1UserRecordConsent: {
      async findMany() {
        return options.userConsents ?? [];
      },
    },
    // 2026-08-18 대회 실명 표시 정책 -- 위 v1UserRecordConsent(동의 게이팅)와 달리
    // 게이팅 없이 매 getSchedule 호출마다 조회한다("보이면 어떤 이름인가").
    v1UserProfile: {
      async findMany() {
        return options.nameProfiles ?? [];
      },
    },
    v1GameEvent: {
      async findMany(args: { where: Record<string, unknown> }) {
        // loadLiveTeamFouls 경로
        if ('OR' in args.where && JSON.stringify(args.where).includes('FOUL')) {
          return options.goalEvents.filter(
            (event) => event.type === 'FOUL' || event.type === 'CARD' || event.reversesEventId !== null,
          );
        }
        // loadLiveScores 경로 -- 이 스펙의 관심사가 아니다.
        if ('OR' in args.where) return [];
        // **where 절을 실제로 적용한다.** 예전 fake 는 where 를 무시하고 배열을
        // 통째로 돌려줬는데, 그러면 "쿼리에서 type:'GOAL' 로 걸러 CORRECTION 행을
        // 못 읽는" 종류의 버그를 이 스펙이 절대 못 잡는다(알파에서 실제로 새어나감).
        // Postgres 가 하는 필터링을 fake 도 똑같이 해야 테스트가 계약을 검증한다.
        const wantedType = args.where.type;
        return options.goalEvents.filter(
          (event) => wantedType === undefined || event.type === wantedType,
        );
      },
    },
  };
  return database as unknown as PrismaService;
}

// userId: null(미연동) -- 이 파일의 기존(정책 공개/롤백/취소 등) 테스트는 이름 문자열
// 선택(resolveParticipantDisplayName)이 아니라 "이름이 보이는가"만 다루므로, 스냅샷
// 폴백 경로 그대로 두는 게 맞다. 실명/닉네임 토글 자체는 아래 전용 describe에서 검증한다.
const ELIGIBLE = { id: 'participant-eligible', sideId: 'side-home', userId: null, displayNameSnapshot: '김철수', jerseyNumber: 7 };
const INELIGIBLE = { id: 'participant-ineligible', sideId: 'side-away', userId: null, displayNameSnapshot: '이영희', jerseyNumber: 10 };

function makeFixture(overrides: Partial<FakeFixture>): FakeFixture {
  return {
    id: 'fixture-1',
    round: '결승',
    fixtureNumber: 1,
    legNumber: 1,
    groupId: null,
    scheduledAt: new Date('2026-08-10T04:00:00.000Z'),
    venue: null,
    status: 'in_progress',
    homeRegistrationId: 'reg-home',
    awayRegistrationId: 'reg-away',
    homeRegistration: { team: { id: 'team-home', name: '홈팀' } },
    awayRegistration: { team: { id: 'team-away', name: '원정팀' } },
    group: null,
    field: null,
    videos: [],
    game: {
      id: 'game-1',
      state: 'LIVE',
      visibilityPolicy: { mode: 'LIVE', lineupAt: null },
      currentOfficialRevision: null,
      sides: [
        { id: 'side-home', sideKey: 'HOME' },
        { id: 'side-away', sideKey: 'AWAY' },
      ],
      periods: [],
      participants: [ELIGIBLE, INELIGIBLE],
    },
    ...overrides,
  };
}

describe('PublicTournamentRecordsService.getSchedule -- 일정 카드 득점자 요약', () => {
  it('공식 revision 일정 요약은 게스트 snapshot만 이름으로 쓰고 등록 snapshot은 무시한다', async () => {
    const registered = { ...ELIGIBLE, id: 'registered-schedule', userId: 'user-1', displayNameSnapshot: '등록 스냅샷', jerseyNumber: 8 };
    const guest = { ...INELIGIBLE, id: 'guest-schedule', userId: null, displayNameSnapshot: '라인업 이름', jerseyNumber: 12 };
    const fixture = makeFixture({
      game: {
        ...makeFixture({}).game!,
        participants: [registered, guest],
        currentOfficialRevision: {
          state: 'OFFICIAL', supersedesId: null, officialAt: new Date(), score: { home: 1, away: 1 },
          outcomeReason: 'NORMAL', outcomeNote: null,
          goalEvents: [
            { id: 'registered-schedule-goal', sideId: 'side-home', participantId: registered.id, playerNameSnapshot: '악의적 등록 snapshot', minute: 3, period: 1, ownGoal: false },
            { id: 'guest-schedule-goal', sideId: 'side-away', participantId: null, playerNameSnapshot: '게스트 일정 득점자', minute: 7, period: 1, ownGoal: false },
          ],
        },
      },
    });
    const canonicalFixture: FakeCanonicalScheduleRow = {
      teamMatchId: fixture.id,
      tournamentId: TOURNAMENT_ID,
      groupId: null,
      round: fixture.round,
      fixtureNumber: fixture.fixtureNumber,
      legNumber: fixture.legNumber,
      homeRegistrationId: fixture.homeRegistrationId,
      awayRegistrationId: fixture.awayRegistrationId,
      group: null,
      homeRegistration: fixture.homeRegistration,
      awayRegistration: fixture.awayRegistration,
      teamMatch: {
        startAt: fixture.scheduledAt,
        placeName: null,
        status: 'scheduled',
        fieldId: null,
        field: null,
        videos: [],
        game: fixture.game!,
      },
    };
    const prisma = buildFakePrisma({
      fixtures: [fixture],
      canonicalRows: [canonicalFixture],
      consentLinks: [{ participantId: registered.id, linkId: 'link-schedule', userId: 'user-1' }],
      consentSnapshots: [{ linkId: 'link-schedule', state: 'GRANTED', effectiveAt: new Date('2026-01-01T00:00:00.000Z') }],
      userConsents: [{ userId: 'user-1', state: 'GRANTED' }],
      nameProfiles: [{ userId: 'user-1', realName: '실명', displayName: '레거시', nickname: '등록닉네임', tournamentRealNameVisible: false, deletedAt: null }],
      goalEvents: [],
    });

    const result = await new PublicTournamentRecordsService(prisma, UNUSED_ACCESS_SERVICE).getSchedule(TOURNAMENT_ID, {});

    expect(result.items[0].scorers).toEqual(expect.arrayContaining([
      expect.objectContaining({ participantName: '등록닉네임', jerseyNumber: 8 }),
      expect.objectContaining({ participantName: '게스트 일정 득점자', jerseyNumber: null }),
    ]));
  });

  it('공식 revision 일정 요약의 익명 골은 가짜 이름 없이 participantName 이 null 이다', async () => {
    const registered = { ...ELIGIBLE, id: 'registered-schedule', userId: 'user-1', displayNameSnapshot: '등록 스냅샷', jerseyNumber: 8 };
    const guest = { ...INELIGIBLE, id: 'guest-schedule', userId: null, displayNameSnapshot: '라인업 이름', jerseyNumber: 12 };
    const fixture = makeFixture({
      game: {
        ...makeFixture({}).game!,
        participants: [registered, guest],
        currentOfficialRevision: {
          state: 'OFFICIAL', supersedesId: null, officialAt: new Date(), score: { home: 1, away: 1 },
          outcomeReason: 'NORMAL', outcomeNote: null,
          goalEvents: [
            { id: 'anonymous-schedule-goal', sideId: 'side-home', participantId: null, playerNameSnapshot: null, minute: 3, period: 1, ownGoal: false },
          ],
        },
      },
    });
    const canonicalFixture: FakeCanonicalScheduleRow = {
      teamMatchId: fixture.id,
      tournamentId: TOURNAMENT_ID,
      groupId: null,
      round: fixture.round,
      fixtureNumber: fixture.fixtureNumber,
      legNumber: fixture.legNumber,
      homeRegistrationId: fixture.homeRegistrationId,
      awayRegistrationId: fixture.awayRegistrationId,
      group: null,
      homeRegistration: fixture.homeRegistration,
      awayRegistration: fixture.awayRegistration,
      teamMatch: {
        startAt: fixture.scheduledAt,
        placeName: null,
        status: 'scheduled',
        fieldId: null,
        field: null,
        videos: [],
        game: fixture.game!,
      },
    };
    const prisma = buildFakePrisma({
      fixtures: [fixture],
      canonicalRows: [canonicalFixture],
      consentLinks: [{ participantId: registered.id, linkId: 'link-schedule', userId: 'user-1' }],
      consentSnapshots: [{ linkId: 'link-schedule', state: 'GRANTED', effectiveAt: new Date('2026-01-01T00:00:00.000Z') }],
      userConsents: [{ userId: 'user-1', state: 'GRANTED' }],
      nameProfiles: [{ userId: 'user-1', realName: '실명', displayName: '레거시', nickname: '등록닉네임', tournamentRealNameVisible: false, deletedAt: null }],
      goalEvents: [],
    });

    const result = await new PublicTournamentRecordsService(prisma, UNUSED_ACCESS_SERVICE).getSchedule(TOURNAMENT_ID, {});

    expect(result.items[0].scorers).toEqual([
      expect.objectContaining({ participantName: null, jerseyNumber: null }),
    ]);
  });

  it('정책 변경(2026-08-13): 동의 여부와 무관하게 대회 참가자는 모두 홈/원정과 이름/등번호가 실린다', async () => {
    const prisma = buildFakePrisma({
      fixtures: [makeFixture({})],
      consentLinks: [{ participantId: ELIGIBLE.id, linkId: 'link-1', userId: 'user-1' }],
      consentSnapshots: [{ linkId: 'link-1', state: 'GRANTED', effectiveAt: new Date('2026-01-01T00:00:00.000Z') }],
      goalEvents: [
        { id: 'g1', gameId: 'game-1', type: 'GOAL', sideId: 'side-home', participantId: ELIGIBLE.id, period: 1, clockMs: 600_000, reversesEventId: null },
        { id: 'g2', gameId: 'game-1', type: 'GOAL', sideId: 'side-away', participantId: INELIGIBLE.id, period: 2, clockMs: 2_700_000, reversesEventId: null },
      ],
    });
    const service = new PublicTournamentRecordsService(prisma, UNUSED_ACCESS_SERVICE);

    const result = await service.getSchedule(TOURNAMENT_ID, {});

    expect(result.items).toHaveLength(1);
    // INELIGIBLE(연동/동의 없음)도 이름이 그대로 실린다 -- 대회 참가자는 동의와
    // 무관하게 공개된다(정책 변경). 이전 정책 회귀는 아래 롤백 플래그 테스트로 옮겼다.
    expect(result.items[0].scorers).toEqual([
      { side: 'home', participantName: '김철수', jerseyNumber: 7, period: 1, clockMs: 600_000 },
      { side: 'away', participantName: '이영희', jerseyNumber: 10, period: 2, clockMs: 2_700_000 },
    ]);
  });

  describe.each(['live', 'official'] as const)('%s 자책골 표시', (source) => {
    it.each([
      ['side-home', 'home', INELIGIBLE],
      ['side-away', 'away', ELIGIBLE],
    ] as const)('%s에 점수가 올라가면 그 팀 영역에 선수와 OG를 표시한다', async (sideId, side, player) => {
      const fixture = makeFixture({});
      if (source === 'official') {
        fixture.status = 'completed';
        fixture.game!.state = 'ENDED';
        fixture.game!.currentOfficialRevision = {
          state: 'OFFICIAL', supersedesId: null, officialAt: new Date('2026-08-10T06:00:00Z'),
          score: { home: side === 'home' ? 1 : 0, away: side === 'away' ? 1 : 0 },
          outcomeReason: 'NORMAL', outcomeNote: null,
          goalEvents: [{ id: 'og1', sideId, participantId: player.id, period: 1, minute: 3, ownGoal: true }],
        };
      }
      const prisma = buildFakePrisma({
        fixtures: [fixture], consentLinks: [], consentSnapshots: [],
        goalEvents: source === 'live' ? [
          { id: 'og1', gameId: 'game-1', type: 'OWN_GOAL', sideId, participantId: player.id, period: 1, clockMs: 180_000, reversesEventId: null },
        ] : [],
      });
      const result = await new PublicTournamentRecordsService(prisma, UNUSED_ACCESS_SERVICE).getSchedule(TOURNAMENT_ID, {});
      expect(result.items[0].scorers).toEqual([
        { side, ownGoal: true, participantName: player.displayNameSnapshot, jerseyNumber: player.jerseyNumber, period: 1, clockMs: 180_000 },
      ]);
    });
  });

  it('롤백 스위치(V1_TOURNAMENT_PARTICIPANT_NAMES_CONSENT_GATE=true)를 켜면 동의 게이팅으로 되돌아간다', async () => {
    const CONSENT_GATE_ENV_KEY = 'V1_TOURNAMENT_PARTICIPANT_NAMES_CONSENT_GATE';
    process.env[CONSENT_GATE_ENV_KEY] = 'true';
    try {
      const prisma = buildFakePrisma({
        fixtures: [makeFixture({})],
        consentLinks: [{ participantId: ELIGIBLE.id, linkId: 'link-1', userId: 'user-1' }],
        consentSnapshots: [{ linkId: 'link-1', state: 'GRANTED', effectiveAt: new Date('2026-01-01T00:00:00.000Z') }],
        userConsents: [{ userId: 'user-1', state: 'GRANTED' }],
        goalEvents: [
          { id: 'g1', gameId: 'game-1', type: 'GOAL', sideId: 'side-home', participantId: ELIGIBLE.id, period: 1, clockMs: 600_000, reversesEventId: null },
          { id: 'g2', gameId: 'game-1', type: 'GOAL', sideId: 'side-away', participantId: INELIGIBLE.id, period: 2, clockMs: 2_700_000, reversesEventId: null },
        ],
      });
      const service = new PublicTournamentRecordsService(prisma, UNUSED_ACCESS_SERVICE);

      const result = await service.getSchedule(TOURNAMENT_ID, {});

      expect(result.items[0].scorers).toEqual([
        { side: 'home', participantName: '김철수', jerseyNumber: 7, period: 1, clockMs: 600_000 },
        { side: 'away', participantName: null, jerseyNumber: null, period: 2, clockMs: 2_700_000 },
      ]);
    } finally {
      delete process.env[CONSENT_GATE_ENV_KEY];
    }
  });

  it('취소된(reversesEventId로 되돌려진) 골은 요약에서 빠진다', async () => {
    const prisma = buildFakePrisma({
      fixtures: [makeFixture({})],
      consentLinks: [{ participantId: ELIGIBLE.id, linkId: 'link-1', userId: 'user-1' }],
      consentSnapshots: [{ linkId: 'link-1', state: 'GRANTED', effectiveAt: new Date('2026-01-01T00:00:00.000Z') }],
      goalEvents: [
        { id: 'g1', gameId: 'game-1', type: 'GOAL', sideId: 'side-home', participantId: ELIGIBLE.id, period: 1, clockMs: 600_000, reversesEventId: null },
        // 취소 행은 GOAL 이 아니라 CORRECTION 이다 -- 이게 실제 저장 구조다.
        { id: 'c1', gameId: 'game-1', type: 'CORRECTION', sideId: 'side-home', participantId: ELIGIBLE.id, period: 1, clockMs: 600_000, reversesEventId: 'g1' },
      ],
    });
    const service = new PublicTournamentRecordsService(prisma, UNUSED_ACCESS_SERVICE);

    const result = await service.getSchedule(TOURNAMENT_ID, {});

    // g1 은 c1 에 취소됐고, c1 자신은 GOAL 이 아니므로 득점자가 아니다 -> 빈 배열.
    expect(result.items[0].scorers).toEqual([]);
  });

  // 알파 실측 회귀: 골 2개인 경기에서 둘 다 CORRECTION 으로 취소되고 다시 기록돼
  // GOAL 행이 4개가 됐는데, loadScorers 가 쿼리에서 type:'GOAL' 로 걸러 CORRECTION
  // 행을 아예 안 읽는 바람에 취소 판정이 되지 않아 요약에 4개가 전부 떴다.
  it('취소 후 재기록으로 GOAL 행이 늘어나도, 살아있는 골만 남는다 (알파 실측 회귀)', async () => {
    const prisma = buildFakePrisma({
      fixtures: [makeFixture({})],
      consentLinks: [{ participantId: ELIGIBLE.id, linkId: 'link-1', userId: 'user-1' }],
      consentSnapshots: [{ linkId: 'link-1', state: 'GRANTED', effectiveAt: new Date('2026-01-01T00:00:00.000Z') }],
      goalEvents: [
        { id: 'g1', gameId: 'game-1', type: 'GOAL', sideId: 'side-home', participantId: ELIGIBLE.id, period: 1, clockMs: 645_886, reversesEventId: null },
        { id: 'g5', gameId: 'game-1', type: 'GOAL', sideId: 'side-home', participantId: ELIGIBLE.id, period: 1, clockMs: 27_166_083, reversesEventId: null },
        { id: 'c9', gameId: 'game-1', type: 'CORRECTION', sideId: 'side-home', participantId: ELIGIBLE.id, period: 1, clockMs: 27_166_083, reversesEventId: 'g5' },
        { id: 'c10', gameId: 'game-1', type: 'CORRECTION', sideId: 'side-home', participantId: ELIGIBLE.id, period: 1, clockMs: 645_886, reversesEventId: 'g1' },
        { id: 'g11', gameId: 'game-1', type: 'GOAL', sideId: 'side-home', participantId: ELIGIBLE.id, period: 1, clockMs: 27_166_083, reversesEventId: null },
        { id: 'g12', gameId: 'game-1', type: 'GOAL', sideId: 'side-home', participantId: ELIGIBLE.id, period: 1, clockMs: 645_886, reversesEventId: null },
      ],
    });
    const service = new PublicTournamentRecordsService(prisma, UNUSED_ACCESS_SERVICE);

    const result = await service.getSchedule(TOURNAMENT_ID, {});

    // 살아있는 골은 재기록된 g11/g12 둘뿐 -- 4개가 아니다.
    expect(result.items[0].scorers).toEqual([
      { side: 'home', participantName: '김철수', jerseyNumber: 7, period: 1, clockMs: 27_166_083 },
      { side: 'home', participantName: '김철수', jerseyNumber: 7, period: 1, clockMs: 645_886 },
    ]);
  });

  it('status_only 모드 픽스처는 골이 있어도 요약이 비어 있다', async () => {
    const prisma = buildFakePrisma({
      fixtures: [
        makeFixture({
          game: {
            id: 'game-1',
            state: 'LIVE',
            visibilityPolicy: { mode: 'STATUS_ONLY', lineupAt: null },
            currentOfficialRevision: null,
            sides: [
              { id: 'side-home', sideKey: 'HOME' },
              { id: 'side-away', sideKey: 'AWAY' },
            ],
            periods: [],
            participants: [ELIGIBLE, INELIGIBLE],
          },
        }),
      ],
      consentLinks: [{ participantId: ELIGIBLE.id, linkId: 'link-1', userId: 'user-1' }],
      consentSnapshots: [{ linkId: 'link-1', state: 'GRANTED', effectiveAt: new Date('2026-01-01T00:00:00.000Z') }],
      goalEvents: [
        { id: 'g1', gameId: 'game-1', type: 'GOAL', sideId: 'side-home', participantId: ELIGIBLE.id, period: 1, clockMs: 600_000, reversesEventId: null },
      ],
    });
    const service = new PublicTournamentRecordsService(prisma, UNUSED_ACCESS_SERVICE);

    const result = await service.getSchedule(TOURNAMENT_ID, {});

    expect(result.items[0].scorers).toEqual([]);
  });
});

/**
 * 대회 경기 기록 실명 표시 정책(2026-08-18 사용자 결정) -- "이름이 보이는가"가 아니라
 * "보이면 어떤 이름인가"를 검증한다. 위 describe와 달리 세 경우(토글 ON/OFF/userId 없음)를
 * 각각 참가자 하나로 고정해 goalEvents 하나만 넣는다 -- 정책 자체는 이미 위에서
 * 충분히 커버됐으므로 여기서는 resolveParticipantDisplayName의 표만 못박는다.
 */
describe('PublicTournamentRecordsService.getSchedule -- 대회 경기 기록 실명 표시 정책', () => {
  const LINKED = { id: 'participant-linked', sideId: 'side-home', userId: 'user-linked', displayNameSnapshot: '스냅샷이름', jerseyNumber: 9 };

  function buildLinkedPrisma(nameProfiles: FakeNameProfile[]) {
    return buildFakePrisma({
      fixtures: [
        makeFixture({
          game: {
            id: 'game-1',
            state: 'LIVE',
            visibilityPolicy: { mode: 'LIVE', lineupAt: null },
            currentOfficialRevision: null,
            sides: [
              { id: 'side-home', sideKey: 'HOME' },
              { id: 'side-away', sideKey: 'AWAY' },
            ],
            periods: [],
            participants: [LINKED],
          },
        }),
      ],
      consentLinks: [],
      consentSnapshots: [],
      nameProfiles,
      goalEvents: [
        { id: 'g1', gameId: 'game-1', type: 'GOAL', sideId: 'side-home', participantId: LINKED.id, period: 1, clockMs: 600_000, reversesEventId: null },
      ],
    });
  }

  it('토글 ON: V1UserProfile.realName을 보여준다(닉네임/스냅샷 아님)', async () => {
    const prisma = buildLinkedPrisma([
      { userId: 'user-linked', realName: '홍길동', displayName: '길동이', nickname: '닉네임러', tournamentRealNameVisible: true, deletedAt: null },
    ]);
    const service = new PublicTournamentRecordsService(prisma, UNUSED_ACCESS_SERVICE);

    const result = await service.getSchedule(TOURNAMENT_ID, {});

    expect(result.items[0].scorers[0]).toMatchObject({ participantName: '홍길동' });
  });

  it('토글 OFF(기본값): nickname을 보여준다(실명 아님)', async () => {
    const prisma = buildLinkedPrisma([
      { userId: 'user-linked', realName: '홍길동', displayName: '길동이', nickname: '닉네임러', tournamentRealNameVisible: false, deletedAt: null },
    ]);
    const service = new PublicTournamentRecordsService(prisma, UNUSED_ACCESS_SERVICE);

    const result = await service.getSchedule(TOURNAMENT_ID, {});

    expect(result.items[0].scorers[0]).toMatchObject({ participantName: '닉네임러' });
  });

  // 일정 카드 경로에도 상세 경로와 같은 회귀 방어를 둔다: 실데이터에서는
  // realName 과 displayName 이 **같은 값**(가입 폼의 실명)이라, OFF 분기가
  // displayName 을 조금이라도 우선하면 그 즉시 실명이 공개된다.
  // 근거와 실측은 public-tournament-records.service.ts 의 정책 주석 참고.
  it('실데이터 모양(realName === displayName)에서도 OFF면 실명이 새지 않는다', async () => {
    const prisma = buildLinkedPrisma([
      { userId: 'user-linked', realName: '홍길동', displayName: '홍길동', nickname: '닉네임러', tournamentRealNameVisible: false, deletedAt: null },
    ]);
    const service = new PublicTournamentRecordsService(prisma, UNUSED_ACCESS_SERVICE);

    const result = await service.getSchedule(TOURNAMENT_ID, {});

    expect(result.items[0].scorers[0]).toMatchObject({ participantName: '닉네임러' });
  });

  it('userId는 있지만 매칭되는 V1UserProfile 행이 없으면(예: 온보딩 미완료) 스냅샷으로 폴백한다', async () => {
    const prisma = buildLinkedPrisma([]); // 프로필 없음

    const service = new PublicTournamentRecordsService(prisma, UNUSED_ACCESS_SERVICE);
    const result = await service.getSchedule(TOURNAMENT_ID, {});

    expect(result.items[0].scorers[0]).toMatchObject({ participantName: '스냅샷이름' });
  });
});

/**
 * `v1_game_result_revisions.score` 에는 두 형태가 공존한다 -- 실시간 확정 경로는
 * 평평한 `{home,away}`, 레거시 백필(`game-result-backfill.ts` ScoreSnapshot)은
 * `{regulation:{home,away},...}`. 리더가 평평한 형태만 알아서 백필된 완료 경기
 * 21건이 전부 `scoreStatus:'unavailable'` 로 보였다(알파 실측 회귀).
 *
 * **승부차기 필드 이름도 형태마다 다르다** -- 평평한 형태는 `penalties`(복수),
 * 백필 형태는 `penalty`(단수). 정규 스코어와 똑같은 함정이라(한쪽만 읽으면 그
 * 형태로 저장된 경기에서만 승부차기가 조용히 사라진다) 양쪽을 함께 못박는다.
 */
describe('PublicTournamentRecordsService.getSchedule -- 리비전 score JSON 두 형태', () => {
  function fixtureWithRevisionScore(score: unknown) {
    return makeFixture({
      status: 'completed',
      game: {
        id: 'game-1',
        state: 'ENDED',
        visibilityPolicy: { mode: 'LIVE', lineupAt: null },
        currentOfficialRevision: {
          state: 'OFFICIAL',
          supersedesId: null,
          officialAt: new Date('2026-08-01T00:00:00.000Z'),
          score,
          outcomeReason: 'NORMAL',
          outcomeNote: null,
        },
        sides: [
          { id: 'side-home', sideKey: 'HOME' },
          { id: 'side-away', sideKey: 'AWAY' },
        ],
        periods: [],
        participants: [ELIGIBLE, INELIGIBLE],
      },
    });
  }

  const emptyConsent = { consentLinks: [], consentSnapshots: [], goalEvents: [] };

  it('평평한 형태 {home,away} 를 읽는다 (실시간 확정 경로)', async () => {
    const prisma = buildFakePrisma({ fixtures: [fixtureWithRevisionScore({ home: 2, away: 0 })], ...emptyConsent });
    const result = await new PublicTournamentRecordsService(prisma, UNUSED_ACCESS_SERVICE).getSchedule(TOURNAMENT_ID, {});
    // 승부차기가 없었던 경기도 `penalties` 키 자체는 남는다(null) -- 소비처가
    // "키가 없다"와 "값이 null 이다" 두 경우를 갈라 다룰 필요가 없게 한다.
    expect(result.items[0].score).toEqual({ home: 2, away: 0, penalties: null });
    expect(result.items[0].scoreStatus).toBe('official');
  });

  it('평평한 형태의 penalties(복수) 를 그대로 실어 보낸다', async () => {
    const prisma = buildFakePrisma({
      fixtures: [fixtureWithRevisionScore({ home: 1, away: 1, penalties: { home: 4, away: 3 } })],
      ...emptyConsent,
    });
    const result = await new PublicTournamentRecordsService(prisma, UNUSED_ACCESS_SERVICE).getSchedule(TOURNAMENT_ID, {});
    // 정규시간 스코어는 승부차기로 덮이지 않는다 -- 축구에서 둘은 별개의 값이다.
    expect(result.items[0].score).toEqual({ home: 1, away: 1, penalties: { home: 4, away: 3 } });
  });

  it('중첩 형태 {regulation:{home,away}} 를 읽는다 (레거시 백필 경로)', async () => {
    const prisma = buildFakePrisma({
      fixtures: [
        fixtureWithRevisionScore({
          regulation: { home: 3, away: 0 },
          penalty: null,
          goals: [],
          incomplete: false,
          provenance: 'TOURNAMENT_FIXTURE_RESULT',
        }),
      ],
      ...emptyConsent,
    });
    const result = await new PublicTournamentRecordsService(prisma, UNUSED_ACCESS_SERVICE).getSchedule(TOURNAMENT_ID, {});
    expect(result.items[0].score).toEqual({ home: 3, away: 0, penalties: null });
    expect(result.items[0].scoreStatus).toBe('official');
  });

  it('백필 중첩 형태의 penalty(단수) 도 평평한 형태와 똑같은 모양으로 실린다', async () => {
    const prisma = buildFakePrisma({
      fixtures: [
        fixtureWithRevisionScore({
          regulation: { home: 2, away: 2 },
          penalty: { home: 5, away: 4 },
          goals: [],
          incomplete: false,
          provenance: 'TOURNAMENT_FIXTURE_RESULT',
        }),
      ],
      ...emptyConsent,
    });
    const result = await new PublicTournamentRecordsService(prisma, UNUSED_ACCESS_SERVICE).getSchedule(TOURNAMENT_ID, {});
    // 저장 형태가 달라도 소비처(공개 일정 화면)가 보는 모양은 하나여야 한다.
    expect(result.items[0].score).toEqual({ home: 2, away: 2, penalties: { home: 5, away: 4 } });
  });

  it('regulation 이 null 이면(스코어 미기록) 점수를 지어내지 않는다', async () => {
    const prisma = buildFakePrisma({
      fixtures: [
        fixtureWithRevisionScore({
          regulation: null,
          penalty: null,
          goals: [],
          incomplete: true,
          provenance: 'TEAM_MATCH_COMPLETION_ONLY',
        }),
      ],
      ...emptyConsent,
    });
    const result = await new PublicTournamentRecordsService(prisma, UNUSED_ACCESS_SERVICE).getSchedule(TOURNAMENT_ID, {});
    expect(result.items[0].score).toBeNull();
  });
});

/**
 * 참가팀 공개 정책 통일(fix/v1-publish) -- 사용자가 지적한 "참가팀 공개는 안 됐는데
 * 조별일정은 어떻게 되어있냐"의 실제 발단이 이 엔드포인트(`GET /tournaments/:id/schedule`,
 * 화면상 "경기 일정" 탭/`/schedule` 페이지)다. 대회 전체 일정을 한 번에 내려주므로
 * 스태프 우회는 fixture 단위가 아니라 대회 전체 단위(`{ tournamentId }`)로 판정한다 --
 * tournamentId가 UUID 형태여야 decideTournamentStaffAccess가 통과시키므로, 이 블록만
 * 로컬 UUID를 쓴다(파일 상단의 TOURNAMENT_ID는 다른 스펙과의 호환을 위해 그대로 둔다).
 */
describe('PublicTournamentRecordsService.getSchedule -- 참가팀 공개 정책 통일', () => {
  const SCHEDULE_TOURNAMENT_UUID = 'c3000000-0000-4000-8000-000000000001';

  function buildFakeAccessService(
    assignments: readonly {
      role: 'FIELD_OPERATOR' | 'TOURNAMENT_DIRECTOR' | 'SUPPORT_READONLY';
      fieldId?: string | null;
      fixtureIds?: readonly string[];
    }[],
  ): TournamentStaffAccessService {
    const fakeAccessPrisma = {
      v1AdminUser: { async findUnique() { return null; } },
      v1TeamMatch: { async findMany() { return []; } },
      v1TournamentStaffAssignment: {
        async findMany() {
          return assignments.map((assignment, index) => ({
            id: `assignment-${index}`,
            tournamentId: SCHEDULE_TOURNAMENT_UUID,
            role: assignment.role,
            fieldId: assignment.fieldId ?? null,
            version: 1,
            createdAt: new Date('2026-01-01T00:00:00.000Z'),
            expiresAt: null,
            revokedAt: null,
            fixtureScopes: (assignment.fixtureIds ?? []).map((teamMatchId) => ({ teamMatchId })),
          }));
        },
      },
    };
    return new TournamentStaffAccessService(fakeAccessPrisma as unknown as PrismaService);
  }

  it('모집 중(open)에는 관전자에게 일정 카드의 home/away 팀명이 가려진다 — registrationId는 유지', async () => {
    const prisma = buildFakePrisma({
      fixtures: [makeFixture({})],
      consentLinks: [],
      consentSnapshots: [],
      goalEvents: [],
      tournamentStatus: 'open',
      tournamentId: SCHEDULE_TOURNAMENT_UUID,
    });
    const service = new PublicTournamentRecordsService(prisma, UNUSED_ACCESS_SERVICE);

    const result = await service.getSchedule(SCHEDULE_TOURNAMENT_UUID, {}, undefined);

    expect(result.items[0].home).toEqual({ registrationId: 'reg-home', teamId: null, teamName: null });
    expect(result.items[0].away).toEqual({ registrationId: 'reg-away', teamId: null, teamName: null });
  });

  it('대회 운영진(TOURNAMENT_DIRECTOR)에게는 모집 중에도 일정 카드의 팀명이 그대로 보인다', async () => {
    const prisma = buildFakePrisma({
      fixtures: [makeFixture({})],
      consentLinks: [],
      consentSnapshots: [],
      goalEvents: [],
      tournamentStatus: 'open',
      tournamentId: SCHEDULE_TOURNAMENT_UUID,
    });
    const access = buildFakeAccessService([{ role: 'TOURNAMENT_DIRECTOR' }]);
    const service = new PublicTournamentRecordsService(prisma, access);
    const staffUser = { id: 'staff-1', email: null, accountStatus: 'active' as const, onboardingStatus: 'signup_done' as const };

    const result = await service.getSchedule(SCHEDULE_TOURNAMENT_UUID, {}, staffUser);

    expect(result.items[0].home).toEqual({ registrationId: 'reg-home', teamId: 'team-home', teamName: '홈팀' });
  });

  it.each([
    {
      scope: 'field',
      fieldId: 'field-a',
      fixtureIds: [] as readonly string[],
    },
    {
      scope: 'fixture',
      fieldId: null,
      fixtureIds: ['c3000000-0000-4000-8000-000000000002'] as readonly string[],
    },
  ])('필드 담당자는 모집 중에도 $scope 범위 경기만 팀명이 보이고 다른 경기는 가린다', async ({ fieldId, fixtureIds }) => {
    const assigned = makeFixture({
      id: 'c3000000-0000-4000-8000-000000000002',
      field: { id: 'c3000000-0000-4000-8000-000000000010', name: 'A구장' },
      homeRegistration: { team: { id: 'team-assigned-home', name: '담당 홈팀' } },
      awayRegistration: { team: { id: 'team-assigned-away', name: '담당 원정팀' } },
    });
    const outside = makeFixture({
      id: 'c3000000-0000-4000-8000-000000000003',
      fixtureNumber: 2,
      field: { id: 'c3000000-0000-4000-8000-000000000011', name: 'B구장' },
      homeRegistration: { team: { id: 'team-outside-home', name: '다른 홈팀' } },
      awayRegistration: { team: { id: 'team-outside-away', name: '다른 원정팀' } },
    });
    const prisma = buildFakePrisma({
      fixtures: [assigned, outside],
      consentLinks: [],
      consentSnapshots: [],
      goalEvents: [],
      tournamentStatus: 'open',
      tournamentId: SCHEDULE_TOURNAMENT_UUID,
    });
    const access = buildFakeAccessService([{
      role: 'FIELD_OPERATOR',
      fieldId: fieldId === 'field-a' ? 'c3000000-0000-4000-8000-000000000010' : null,
      fixtureIds,
    }]);
    const service = new PublicTournamentRecordsService(prisma, access);
    const staffUser = { id: 'field-staff-1', email: null, accountStatus: 'active' as const, onboardingStatus: 'signup_done' as const };

    const result = await service.getSchedule(SCHEDULE_TOURNAMENT_UUID, {}, staffUser);

    expect(result.items).toEqual(expect.arrayContaining([
      expect.objectContaining({
        fixtureId: assigned.id,
        home: { registrationId: 'reg-home', teamId: 'team-assigned-home', teamName: '담당 홈팀' },
        away: { registrationId: 'reg-away', teamId: 'team-assigned-away', teamName: '담당 원정팀' },
      }),
      expect.objectContaining({
        fixtureId: outside.id,
        home: { registrationId: 'reg-home', teamId: null, teamName: null },
        away: { registrationId: 'reg-away', teamId: null, teamName: null },
      }),
    ]));
  });

  it('필드 담당자 경기별 팀명 우회는 경기 수만큼 반복 조회하지 않고 요청당 한 번만 권한·소속을 판정한다', async () => {
    const fieldAId = 'c3000000-0000-4000-8000-000000000010';
    const ownFixture = makeFixture({
      id: 'c3000000-0000-4000-8000-000000000002',
      fixtureNumber: 1,
      field: { id: fieldAId, name: 'A구장' },
      homeRegistration: { team: { id: 'team-own', name: '내 팀' } },
      awayRegistration: { team: { id: 'team-other', name: '상대 팀' } },
    });
    const allowedFixture = makeFixture({
      id: 'c3000000-0000-4000-8000-000000000003',
      fixtureNumber: 2,
      field: { id: fieldAId, name: 'A구장' },
      homeRegistration: { team: { id: 'team-a', name: 'A팀' } },
      awayRegistration: { team: { id: 'team-b', name: 'B팀' } },
    });
    const thirdFixture = makeFixture({
      id: 'c3000000-0000-4000-8000-000000000004',
      fixtureNumber: 3,
      field: { id: fieldAId, name: 'A구장' },
      homeRegistration: { team: { id: 'team-c', name: 'C팀' } },
      awayRegistration: { team: { id: 'team-d', name: 'D팀' } },
    });
    const prisma = buildFakePrisma({
      fixtures: [ownFixture, allowedFixture, thirdFixture],
      consentLinks: [],
      consentSnapshots: [],
      goalEvents: [],
      tournamentStatus: 'open',
      tournamentId: SCHEDULE_TOURNAMENT_UUID,
    });
    const adminFindUnique = jest.fn(async () => null);
    const assignmentFindMany = jest.fn(async () => [{
      id: 'assignment-0',
      tournamentId: SCHEDULE_TOURNAMENT_UUID,
      role: 'FIELD_OPERATOR',
      fieldId: fieldAId,
      version: 1,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      expiresAt: null,
      revokedAt: null,
      fixtureScopes: [],
    }]);
    const teamMatchFindMany = jest.fn(async () => [
      { id: ownFixture.id, hostTeamId: 'team-own', approvedApplicantTeamId: null, tournamentDetails: null },
      { id: allowedFixture.id, hostTeamId: 'team-a', approvedApplicantTeamId: null, tournamentDetails: null },
      { id: thirdFixture.id, hostTeamId: 'team-c', approvedApplicantTeamId: null, tournamentDetails: null },
    ]);
    const membershipFindMany = jest.fn(async () => [{ teamId: 'team-own' }]);
    const access = new TournamentStaffAccessService({
      v1AdminUser: { findUnique: adminFindUnique },
      v1TournamentStaffAssignment: { findMany: assignmentFindMany },
      v1TeamMatch: { findMany: teamMatchFindMany },
      v1TeamMembership: { findMany: membershipFindMany },
    } as unknown as PrismaService);
    const service = new PublicTournamentRecordsService(prisma, access);
    const staffUser = { id: 'field-staff-1', email: null, accountStatus: 'active' as const, onboardingStatus: 'signup_done' as const };

    const result = await service.getSchedule(SCHEDULE_TOURNAMENT_UUID, {}, staffUser);

    // 1 call for tournament-wide bypass check + 1 call for fixture batch bypass (not 1 + 3)
    expect(adminFindUnique).toHaveBeenCalledTimes(2);
    expect(assignmentFindMany).toHaveBeenCalledTimes(2);
    expect(teamMatchFindMany).toHaveBeenCalledTimes(1);
    expect(membershipFindMany).toHaveBeenCalledTimes(1);
    expect(result.items).toEqual(expect.arrayContaining([
      expect.objectContaining({
        fixtureId: ownFixture.id,
        home: { registrationId: 'reg-home', teamId: null, teamName: null },
      }),
      expect.objectContaining({
        fixtureId: allowedFixture.id,
        home: { registrationId: 'reg-home', teamId: 'team-a', teamName: 'A팀' },
      }),
      expect.objectContaining({
        fixtureId: thirdFixture.id,
        home: { registrationId: 'reg-home', teamId: 'team-c', teamName: 'C팀' },
      }),
    ]));
  });

  it('모집이 끝나면(closed) 관전자에게도 일정 카드의 팀명이 다시 공개된다', async () => {
    const prisma = buildFakePrisma({
      fixtures: [makeFixture({})],
      consentLinks: [],
      consentSnapshots: [],
      goalEvents: [],
      tournamentStatus: 'closed',
      tournamentId: SCHEDULE_TOURNAMENT_UUID,
    });
    const service = new PublicTournamentRecordsService(prisma, UNUSED_ACCESS_SERVICE);

    const result = await service.getSchedule(SCHEDULE_TOURNAMENT_UUID, {}, undefined);

    expect(result.items[0].home).toEqual({ registrationId: 'reg-home', teamId: 'team-home', teamName: '홈팀' });
  });
});

/**
 * 일정 카드 **카드(경고/퇴장) 요약** 전용. 예전에는 이 요약이 골만 실어서, 같은
 * 경기의 같은 경고가 경기 상세 타임라인에는 나오는데 대회 일정 카드에서는 통째로
 * 사라졌다(오너 지적). 아래 테스트가 그 회귀를 막는다.
 */
describe('PublicTournamentRecordsService.getSchedule -- 일정 카드 카드(경고/퇴장) 요약', () => {
  it('CARD 이벤트가 색상과 함께 cards에 실리고, scorers에는 섞이지 않는다', async () => {
    const prisma = buildFakePrisma({
      fixtures: [makeFixture({})],
      consentLinks: [],
      consentSnapshots: [],
      goalEvents: [
        { id: 'g1', gameId: 'game-1', type: 'GOAL', sideId: 'side-home', participantId: ELIGIBLE.id, period: 1, clockMs: 600_000, reversesEventId: null },
        { id: 'c1', gameId: 'game-1', type: 'CARD', sideId: 'side-away', participantId: INELIGIBLE.id, period: 2, clockMs: 1_500_000, reversesEventId: null, payload: { card: 'YELLOW' } },
        { id: 'c2', gameId: 'game-1', type: 'CARD', sideId: 'side-home', participantId: ELIGIBLE.id, period: 2, clockMs: 1_740_000, reversesEventId: null, payload: { card: 'RED' } },
      ],
    });
    const service = new PublicTournamentRecordsService(prisma, UNUSED_ACCESS_SERVICE);

    const result = await service.getSchedule(TOURNAMENT_ID, {});

    expect(result.items[0].cards).toEqual([
      { side: 'away', cardColor: 'YELLOW', participantName: '이영희', jerseyNumber: 10, period: 2, clockMs: 1_500_000 },
      { side: 'home', cardColor: 'RED', participantName: '김철수', jerseyNumber: 7, period: 2, clockMs: 1_740_000 },
    ]);
    // `scorers`는 골만 담는 기존 계약 그대로 -- 이미 배포된 클라이언트가 이 배열의
    // length를 골 수로 읽고 있어, 카드가 한 건이라도 섞이면 곧장 스코어 오독이 된다.
    expect(result.items[0].scorers).toEqual([
      { side: 'home', participantName: '김철수', jerseyNumber: 7, period: 1, clockMs: 600_000 },
    ]);
  });

  it('색상을 알 수 없는 과거 payload의 카드는 색을 추측하지 않고 cardColor: null로 내려간다', async () => {
    const prisma = buildFakePrisma({
      fixtures: [makeFixture({})],
      consentLinks: [],
      consentSnapshots: [],
      goalEvents: [
        { id: 'c1', gameId: 'game-1', type: 'CARD', sideId: 'side-home', participantId: ELIGIBLE.id, period: 1, clockMs: 300_000, reversesEventId: null },
      ],
    });
    const service = new PublicTournamentRecordsService(prisma, UNUSED_ACCESS_SERVICE);

    const result = await service.getSchedule(TOURNAMENT_ID, {});

    expect(result.items[0].cards).toEqual([
      { side: 'home', cardColor: null, participantName: '김철수', jerseyNumber: 7, period: 1, clockMs: 300_000 },
    ]);
  });

  it('취소된(reversesEventId로 되돌려진) 카드는 요약에서 빠진다', async () => {
    const prisma = buildFakePrisma({
      fixtures: [makeFixture({})],
      consentLinks: [],
      consentSnapshots: [],
      goalEvents: [
        { id: 'c1', gameId: 'game-1', type: 'CARD', sideId: 'side-home', participantId: ELIGIBLE.id, period: 1, clockMs: 300_000, reversesEventId: null, payload: { card: 'YELLOW' } },
        { id: 'x1', gameId: 'game-1', type: 'CORRECTION', sideId: 'side-home', participantId: ELIGIBLE.id, period: 1, clockMs: 300_000, reversesEventId: 'c1' },
      ],
    });
    const service = new PublicTournamentRecordsService(prisma, UNUSED_ACCESS_SERVICE);

    const result = await service.getSchedule(TOURNAMENT_ID, {});

    expect(result.items[0].cards).toEqual([]);
  });
});

/**
 * 일정 목록의 몰수·중단 표기. 경기 상세(getMatch)에만 있던 동안, 목록만 훑는 관전자에게는
 * 몰수 0:0 과 실제 0:0 무승부가 완전히 같아 보였다(alpha 실측: 순위표에 세 팀이 나란히
 * 2점인데 그중 두 경기가 몰수라는 사실이 일정 어디에도 없었다).
 *
 * 이 스펙이 지키는 계약은 **노출 조건이 경기 상세와 같다**는 것이다 — 둘이 갈리면 같은
 * 경기가 목록에서는 몰수인데 상세에서는 아닌(또는 그 반대) 상태가 된다.
 */
describe('getSchedule — 몰수·중단 표기(outcome)', () => {
  const emptyConsent = { consentLinks: [], consentSnapshots: [], goalEvents: [] };

  function fixtureWithOutcome(input: {
    outcomeReason: 'NORMAL' | 'FORFEIT' | 'ABANDONED';
    outcomeNote: string | null;
    revisionState?: string;
    /** 레거시/백필 리비전은 OFFICIAL 인데도 `officialAt` 이 비어 있을 수 있다(스키마상 nullable). */
    officialAt?: Date | null;
  }) {
    return makeFixture({
      status: 'completed',
      game: {
        id: 'game-1',
        state: 'ENDED',
        visibilityPolicy: { mode: 'LIVE', lineupAt: null },
        currentOfficialRevision: {
          state: input.revisionState ?? 'OFFICIAL',
          supersedesId: null,
          officialAt: input.officialAt === undefined ? new Date('2026-08-01T00:00:00.000Z') : input.officialAt,
          score: { home: 0, away: 0 },
          outcomeReason: input.outcomeReason,
          outcomeNote: input.outcomeNote,
        },
        sides: [
          { id: 'side-home', sideKey: 'HOME' },
          { id: 'side-away', sideKey: 'AWAY' },
        ],
        periods: [],
        participants: [],
      },
    });
  }

  it('몰수로 끝난 경기는 사유와 함께 outcome 을 싣는다', async () => {
    const prisma = buildFakePrisma({
      fixtures: [fixtureWithOutcome({ outcomeReason: 'FORFEIT', outcomeNote: '원정팀 미출석' })],
      ...emptyConsent,
    });

    const result = await new PublicTournamentRecordsService(prisma, UNUSED_ACCESS_SERVICE).getSchedule(TOURNAMENT_ID, {});

    expect(result.items[0].outcome).toEqual({ reason: 'FORFEIT', note: '원정팀 미출석' });
    // 점수 계약은 그대로여야 한다 — 몰수여도 기록된 점수는 그대로 확정된다.
    expect(result.items[0].score).toEqual({ home: 0, away: 0, penalties: null });
  });

  it('정상 종료 경기는 outcome 이 null 이다 (기존 계약 불변)', async () => {
    const prisma = buildFakePrisma({
      fixtures: [fixtureWithOutcome({ outcomeReason: 'NORMAL', outcomeNote: null })],
      ...emptyConsent,
    });

    const result = await new PublicTournamentRecordsService(prisma, UNUSED_ACCESS_SERVICE).getSchedule(TOURNAMENT_ID, {});

    expect(result.items[0].outcome).toBeNull();
  });

  it('공식 결과가 아직 공개되지 않았으면 사유를 미리 흘리지 않는다', async () => {
    // 확정 전(SUBMITTED) 리비전 — showOfficialResult 가 false 라 점수도 outcome 도 안 나간다.
    const prisma = buildFakePrisma({
      fixtures: [
        fixtureWithOutcome({ outcomeReason: 'FORFEIT', outcomeNote: '원정팀 미출석', revisionState: 'SUBMITTED' }),
      ],
      ...emptyConsent,
    });

    const result = await new PublicTournamentRecordsService(prisma, UNUSED_ACCESS_SERVICE).getSchedule(TOURNAMENT_ID, {});

    expect(result.items[0].scoreStatus).not.toBe('official');
    expect(result.items[0].outcome).toBeNull();
  });
  /**
   * `officialAt` 이 비어 있는 OFFICIAL 리비전(스키마상 nullable — 레거시/백필 경로)에서
   * 목록과 상세의 공개 게이트가 갈린다: 상세(`getMatch`)의 `showOfficialResult` 는
   * `officialAt !== null` 까지 요구하지만 목록은 요구하지 않는다. **이 차이는 점수에
   * 대해 이 PR 이전부터 존재하던 것**이고, `outcome` 은 각 뷰의 점수 게이트를 그대로
   * 따라간다.
   *
   * outcome 에만 `officialAt` 조건을 더하지 않는 이유(Copilot 리뷰 제안을 그대로 받지
   * 않은 이유): 그렇게 하면 목록이 **`0:0` 은 보여주면서 그게 몰수라는 사실만 감추는**
   * 상태가 된다 — 이 PR 이 없애려던 바로 그 화면이 그 데이터에서 재현된다. 목록 안에서
   * 점수와 사유는 함께 나가거나 함께 빠져야 한다.
   */
  it('officialAt 이 비어도 목록은 점수와 사유를 함께 내보낸다 (한쪽만 감추지 않는다)', async () => {
    const prisma = buildFakePrisma({
      fixtures: [fixtureWithOutcome({ outcomeReason: 'FORFEIT', outcomeNote: '원정팀 미출석', officialAt: null })],
      ...emptyConsent,
    });

    const result = await new PublicTournamentRecordsService(prisma, UNUSED_ACCESS_SERVICE).getSchedule(TOURNAMENT_ID, {});

    // 점수를 내보내는 한 사유도 함께 내보낸다 — 둘의 노출 여부가 갈리면 안 된다.
    expect(result.items[0].scoreStatus).toBe('official');
    expect(result.items[0].outcome).toEqual({ reason: 'FORFEIT', note: '원정팀 미출석' });
  });

});

describe('PublicTournamentRecordsService.getSchedule -- 자리 라벨 (homeSlotLabel / awaySlotLabel)', () => {
  const groupRank = { kind: 'GROUP_RANK', position: 1, group: { name: '4강', phase: 'semi' }, sourceGroup: { name: 'A조' } };
  const entry = { kind: 'ENTRY', position: 2, group: { name: 'A조', phase: 'group' }, sourceGroup: null };

  async function scheduleWith(seed: Partial<FakeCanonicalScheduleRow>, slots: Pick<FakeCanonicalScheduleRow['teamMatch'], 'homeSlot' | 'awaySlot'>) {
    const base = makeFixture({});
    const row: FakeCanonicalScheduleRow = {
      teamMatchId: base.id, tournamentId: TOURNAMENT_ID, groupId: null, round: base.round,
      fixtureNumber: 1, legNumber: 1,
      homeRegistrationId: base.homeRegistrationId, awayRegistrationId: base.awayRegistrationId,
      group: null, homeRegistration: base.homeRegistration, awayRegistration: base.awayRegistration,
      teamMatch: { startAt: base.scheduledAt, placeName: null, status: 'scheduled', fieldId: null, field: null, videos: [], game: base.game, ...slots },
      ...seed,
    };
    const prisma = buildFakePrisma({ fixtures: [base], canonicalRows: [row], consentLinks: [], consentSnapshots: [], goalEvents: [] });
    return new PublicTournamentRecordsService(prisma, UNUSED_ACCESS_SERVICE).getSchedule(TOURNAMENT_ID, {});
  }

  it('팀이 없고 자리가 있는 사이드는 자리 라벨을 낸다 (home/away 는 null 그대로)', async () => {
    const result = await scheduleWith(
      { homeRegistrationId: null, homeRegistration: null, awayRegistrationId: null, awayRegistration: null },
      { homeSlot: groupRank, awaySlot: entry },
    );
    expect(result.items[0]).toMatchObject({ home: null, away: null, homeSlotLabel: 'A조 1위', awaySlotLabel: 'A조 2번' });
  });

  it('팀이 있으면 자리가 연결돼 있어도 라벨은 null 이다 — 한쪽만 비어 있으면 빈 쪽에만 붙는다 (대조군)', async () => {
    const result = await scheduleWith(
      { awayRegistrationId: null, awayRegistration: null },
      { homeSlot: entry, awaySlot: groupRank },
    );
    expect(result.items[0]).toMatchObject({ homeSlotLabel: null, awaySlotLabel: 'A조 1위' });
    expect(result.items[0].home).toMatchObject({ teamName: '홈팀' });
  });

  it('저장된 사이드 문구와 BYE 슬롯 문구를 공개 일정에 반영한다', async () => {
    const result = await scheduleWith(
      { homeRegistrationId: null, homeRegistration: null, awayRegistrationId: null, awayRegistration: null, homeDisplayLabel: '조 1위 중 5위', awayDisplayLabel: '오래된 복사' },
      { homeSlot: groupRank, awaySlot: { ...entry, kind: 'BYE', displayLabel: '직접 정한 부전승' } },
    );
    expect(result.items[0]).toMatchObject({ homeSlotLabel: '조 1위 중 5위', awaySlotLabel: '직접 정한 부전승' });
  });

  it('자리에 연결되지 않은 기존 빈 경기는 라벨이 null 이다', async () => {
    const result = await scheduleWith(
      { homeRegistrationId: null, homeRegistration: null, awayRegistrationId: null, awayRegistration: null },
      { homeSlot: null, awaySlot: null },
    );
    expect(result.items[0]).toMatchObject({ homeSlotLabel: null, awaySlotLabel: null });
  });

  const sources = [
    { targetSide: 'HOME' as const, sourceOutcome: 'WINNER' as const, source: { round: 'semi', fixtureNumber: 1 } },
    { targetSide: 'AWAY' as const, sourceOutcome: 'LOSER' as const, source: { round: '4강', fixtureNumber: 2 } },
  ];
  const unassigned = { homeRegistrationId: null, homeRegistration: null, awayRegistrationId: null, awayRegistration: null };

  it('팀과 슬롯이 없는 결선도 현재 목록에 없는 원천 경기의 승자·패자를 표시한다', async () => {
    const result = await scheduleWith({ ...unassigned, round: 'final', advancementTargets: sources }, { homeSlot: null, awaySlot: null });
    expect(result.items[0]).toMatchObject({ home: null, away: null, homeSlotLabel: '4강 1경기 승자', awaySlotLabel: '4강 2경기 패자' });
  });

  it('시간 미정 결선에도 같은 연결 문구를 반환한다', async () => {
    const base = makeFixture({});
    const result = await scheduleWith({ ...unassigned, advancementTargets: sources,
      teamMatch: { startAt: null, placeName: null, status: 'scheduled', fieldId: null, field: null, videos: [], game: base.game },
    }, {});
    expect(result.items).toHaveLength(0);
    expect(result.unscheduled[0]).toMatchObject({ homeSlotLabel: '4강 1경기 승자', awaySlotLabel: '4강 2경기 패자' });
  });

  it('진출 연결이 있어도 직접 문구와 슬롯 문구를 우선한다', async () => {
    const result = await scheduleWith({ ...unassigned, advancementTargets: sources, homeDisplayLabel: '직접 지정한 결선 자리' }, { homeSlot: null, awaySlot: groupRank });
    expect(result.items[0]).toMatchObject({ homeSlotLabel: '직접 지정한 결선 자리', awaySlotLabel: 'A조 1위' });
  });

  it('배정된 실제 팀은 연결 문구로 대체하지 않는다', async () => {
    const result = await scheduleWith({ advancementTargets: sources }, {});
    expect(result.items[0]).toMatchObject({ home: { teamName: '홈팀' }, homeSlotLabel: null, awaySlotLabel: null });
  });
});

describe('PublicTournamentRecordsService.getSchedule -- periodMinutes (일정 카드의 경기 방식 줄)', () => {
  const period = (code: string, durationMinutes: number, extraTime = false) => ({ code, label: code, durationMinutes, extraTime });
  const entryWith = async (competitionConfig: { periods: unknown } | null) => {
    const fixture = makeFixture({ game: { ...makeFixture({}).game!, competitionConfig } });
    const prisma = buildFakePrisma({ fixtures: [fixture], consentLinks: [], consentSnapshots: [], goalEvents: [] });
    const result = await new PublicTournamentRecordsService(prisma, UNUSED_ACCESS_SERVICE).getSchedule(TOURNAMENT_ID, {});
    return result.items[0];
  };

  it('단판은 길이 하나, 전·후반은 설정 순서대로 둘을 싣고 연장은 뺀다', async () => {
    expect((await entryWith({ periods: [period('FULL', 20)] })).periodMinutes).toEqual([20]);
    expect((await entryWith({ periods: [period('H1', 10), period('H2', 15), period('ET', 5, true)] })).periodMinutes).toEqual([10, 15]);
  });

  it('피리어드 수와 길이는 같은 설정에서 나오므로 개수가 항상 같다', async () => {
    const entry = await entryWith({ periods: [period('H1', 15), period('H2', 15)] });
    expect(entry.periodCount).toBe(2);
    expect(entry.periodMinutes).toHaveLength(entry.periodCount ?? -1);
  });

  it('설정이 없거나 길이를 읽을 수 없으면 null 이다', async () => {
    expect((await entryWith(null)).periodMinutes).toBeNull();
    expect((await entryWith({ periods: { count: 2 } })).periodMinutes).toBeNull();
    expect((await entryWith({ periods: [period('H1', 15), period('H2', 0)] })).periodMinutes).toBeNull();
  });
});

describe('PublicTournamentRecordsService.getSchedule -- teamFouls (라이브 전용 팀 파울)', () => {
  it('showTeamFouls 가 켜지고 LIVE 경기면 현재 피리어드의 팀 파울을 배치 집계해 싣는다', async () => {
    const base = makeFixture({});
    const liveFixture: FakeFixture = {
      ...base,
      status: 'in_progress',
      game: {
        ...base.game!,
        state: 'LIVE',
        visibilityPolicy: { mode: 'LIVE', lineupAt: null },
        periods: [{ number: 2, state: 'LIVE', startedAt: new Date('2026-08-10T04:10:00.000Z') }],
      },
    };
    const foul = (id: string, sideId: string, period: number, reversesEventId: string | null = null): FakeGoalEvent => ({
      id,
      gameId: liveFixture.game!.id,
      type: reversesEventId ? 'CORRECTION' : 'FOUL',
      sideId,
      participantId: null,
      period,
      clockMs: 60_000,
      reversesEventId,
    });
    const prisma = buildFakePrisma({
      fixtures: [liveFixture],
      consentLinks: [],
      consentSnapshots: [],
      goalEvents: [
        foul('f-prev', 'side-home', 1),
        foul('f1', 'side-home', 2),
        foul('f2', 'side-home', 2),
        foul('f3', 'side-away', 2),
        foul('f-rev', 'side-away', 2),
        foul('c-rev', 'side-away', 2, 'f-rev'),
      ],
      showTeamFouls: true,
      teamFoulThreshold: 5,
    });

    const result = await new PublicTournamentRecordsService(prisma, UNUSED_ACCESS_SERVICE).getSchedule(TOURNAMENT_ID, {});
    expect(result.items[0].teamFouls).toEqual({ periodNumber: 2, threshold: 5, home: 2, away: 1 });
  });

  it('showTeamFouls 가 꺼져 있으면 LIVE 경기여도 teamFouls 는 null 이다', async () => {
    const base = makeFixture({});
    const liveFixture: FakeFixture = {
      ...base,
      game: {
        ...base.game!,
        state: 'LIVE',
        visibilityPolicy: { mode: 'LIVE', lineupAt: null },
        periods: [{ number: 1, state: 'LIVE', startedAt: new Date('2026-08-10T04:00:00.000Z') }],
      },
    };
    const prisma = buildFakePrisma({
      fixtures: [liveFixture],
      consentLinks: [],
      consentSnapshots: [],
      goalEvents: [
        { id: 'f1', gameId: liveFixture.game!.id, type: 'FOUL', sideId: 'side-home', participantId: null, period: 1, clockMs: 60_000, reversesEventId: null },
      ],
      showTeamFouls: false,
      teamFoulThreshold: 5,
    });

    const result = await new PublicTournamentRecordsService(prisma, UNUSED_ACCESS_SERVICE).getSchedule(TOURNAMENT_ID, {});
    expect(result.items[0].teamFouls).toBeNull();
  });
});
