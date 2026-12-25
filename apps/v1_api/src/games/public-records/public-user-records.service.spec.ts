import { NotFoundException } from '@nestjs/common';
import { PUBLIC_COMPETITION_TEAM_MATCH_WHERE, PUBLIC_COMPETITION_WHERE } from '../../common/competition/competition-visibility';
import { PrismaService } from '../../prisma/prisma.service';
import { PublicUserRecordsService } from './public-user-records.service';

const OWNER_ID = 'user-owner';

/**
 * `loadParticipantConsentEligibility`(public-consent.ts)가 내부적으로
 * `v1ParticipantIdentityLinkCurrent.findMany`을 `where.userId` 아닌
 * `where.participantId`로 다시 호출한다 -- 그래서 이 mock은 두 형태를 args로 구분한다
 * (loadEligibleRows 자신의 `where: { userId }` 조회와 겹치지 않게).
 */
function createFakePrisma(config: {
  links: ReadonlyArray<{ participantId: string; linkId: string; userId: string }>;
  userConsents: ReadonlyArray<{ userId: string; state: 'GRANTED' | 'REVOKED' }>;
  snapshots: ReadonlyArray<{ linkId: string; state: 'GRANTED' | 'REVOKED' }>;
  resultRows: unknown[];
  tournamentAwards?: unknown[];
  viewerConsentState?: 'GRANTED' | 'REVOKED' | null;
  sides?: ReadonlyArray<{
    id: string;
    gameId: string;
    sideKey: 'HOME' | 'AWAY';
    teamId: string | null;
    displayNameSnapshot: string | null;
  }>;
  teamMatches?: ReadonlyArray<{
    id: string;
    leagueId: string | null;
    tournamentId?: string | null;
    deletedAt?: Date | null;
    tournament?: { kind: string } | null;
  }>;
  leagues?: ReadonlyArray<{ id: string; title: string }>;
  tournamentDetails?: ReadonlyArray<{ teamMatchId: string; tournamentId: string; round: string }>;
  tournaments?: ReadonlyArray<{ id: string; title: string }>;
  /** gameId → 공개 정책 mode. 적지 않은 경기는 LIVE, `null` 이면 정책 row 자체가 없다(fail-closed 확인용). */
  policyModes?: Readonly<Record<string, string | null>>;
  teams?: ReadonlyArray<{ id: string; name: string; recordsVisible: boolean; membersVisible?: boolean }>;
  memberships?: ReadonlyArray<{ userId: string; teamId: string; status: 'active' | 'left' }>;
}) {
  /** 서비스가 `where: { id: { in: [...] } }` 로만 조회하므로(N+1 금지 계약) 그 형태를 그대로 흉내낸다. */
  const findManyByIds = <T extends { id: string }>(rows: ReadonlyArray<T>) =>
    jest.fn().mockImplementation((args: { where: { id: { in: readonly string[] } } }) =>
      Promise.resolve(rows.filter((row) => args.where.id.in.includes(row.id))),
    );
  const linkFindMany = jest.fn().mockImplementation((args: { where: Record<string, unknown> }) => {
    if ('userId' in args.where) {
      return Promise.resolve(
        config.links.filter((link) => link.userId === args.where.userId).map((link) => ({ participantId: link.participantId })),
      );
    }
    return Promise.resolve(config.links.map((link) => ({ participantId: link.participantId, linkId: link.linkId, userId: link.userId })));
  });

  return {
    v1User: {
      findFirst: jest.fn().mockResolvedValue({ id: OWNER_ID, profile: { nickname: '테스트유저' } }),
    },
    v1UserRecordConsent: {
      findMany: jest.fn().mockResolvedValue(config.userConsents),
      findUnique: jest.fn().mockResolvedValue(
        config.viewerConsentState === undefined
          ? (config.userConsents.find((consent) => consent.userId === OWNER_ID) ?? null)
          : config.viewerConsentState === null
            ? null
            : { state: config.viewerConsentState },
      ),
    },
    v1ParticipantIdentityLinkCurrent: { findMany: linkFindMany },
    v1ParticipantConsentSnapshot: { findMany: jest.fn().mockResolvedValue(config.snapshots) },
    v1GameResultParticipant: {
      findMany: jest.fn().mockImplementation((args: { where?: { resultRevision?: { game?: { sourceType?: string } } } }) => {
        const sourceType = args.where?.resultRevision?.game?.sourceType;
        return Promise.resolve(
          sourceType === 'TEAM_MATCH'
            ? config.resultRows.filter((row) => (row as { resultRevision?: { game?: { sourceType?: string } } }).resultRevision?.game?.sourceType === sourceType)
            : config.resultRows,
        );
      }),
    },
    v1TournamentAward: { findMany: jest.fn().mockResolvedValue(config.tournamentAwards ?? []) },
    v1GameSide: {
      findMany: jest.fn().mockResolvedValue(
        config.sides ?? [
          { id: 'side-1', gameId: 'game-1', sideKey: 'HOME', teamId: null, displayNameSnapshot: '우리팀' },
        ],
      ),
    },
    v1Team: {
      findMany: jest.fn().mockImplementation((args: { where: { id: { in: readonly string[] } } }) =>
        Promise.resolve((config.teams ?? []).filter((team) => args.where.id.in.includes(team.id))),
      ),
    },
    v1GameVisibilityPolicy: {
      findMany: jest.fn().mockImplementation((args: { where: { gameId: { in: readonly string[] } } }) =>
        Promise.resolve(
          args.where.gameId.in
            .filter((gameId) => config.policyModes?.[gameId] !== null)
            .map((gameId) => ({ gameId, mode: config.policyModes?.[gameId] ?? 'LIVE' })),
        ),
      ),
    },
    v1TeamMembership: {
      findMany: jest.fn().mockImplementation((args: { where: { userId: string; status: string; teamId: { in: readonly string[] } } }) =>
        Promise.resolve(
          (config.memberships ?? [])
            .filter(
              (membership) =>
                membership.userId === args.where.userId &&
                membership.status === args.where.status &&
                args.where.teamId.in.includes(membership.teamId),
            )
            .map((membership) => ({ teamId: membership.teamId })),
        ),
      ),
    },
    // BE-5: 대회 제목과 리그 제목을 같은 테이블에서 읽는다 — `kind` 로 갈린다.
    v1Tournament: {
      findMany: jest.fn(async (args: { where: { kind?: string } }) =>
        args.where.kind === 'regular_league'
          ? findManyByIds(config.leagues ?? [])(args)
          : findManyByIds(config.tournaments ?? [])(args),
      ),
    },
    v1TeamMatch: {
      findMany: findManyByIds(config.teamMatches ?? [{ id: 'team-match-1', leagueId: null, tournamentId: null, deletedAt: null, tournament: null }]),
    },
    v1TournamentMatchDetails: {
      findMany: jest.fn().mockImplementation((args: { where: { teamMatchId: { in: readonly string[] } } }) =>
        Promise.resolve((config.tournamentDetails ?? []).filter((row) => args.where.teamMatchId.in.includes(row.teamMatchId))),
      ),
    },
  } as unknown as PrismaService;
}

function gameResultRow(mvpParticipantId: string | null = null) {
  return {
    id: 'result-1',
    resultRevisionId: 'revision-1',
    participantId: 'participant-1',
    sideId: 'side-1',
    started: true,
    minutesPlayed: 90,
    goals: 1,
    assists: 0,
    cards: { yellow: 0, red: 0 },
    goalkeeper: false,
    resultRevision: {
      id: 'revision-1',
      gameId: 'game-1',
      officialAt: new Date('2026-08-10T00:00:00Z'),
      mvpParticipantId,
      score: { home: 1, away: 0 },
      outcomeReason: 'NORMAL',
      reason: null as string | null,
      game: {
        sourceType: 'TEAM_MATCH',
        tournamentFixtureId: null,
        teamMatchId: 'team-match-1',
        currentOfficialRevisionId: 'revision-1',
      },
    },
  };
}

/**
 * F6 -- 리그/친선/대회를 한 응답에 섞어 넣기 위한 팩토리. `gameResultRow`가 단일 행
 * 고정 id를 쓰고 있어 여러 행을 만들 수 없어서 별도로 둔다.
 */
function sourcedResultRow(input: {
  suffix: string;
  participantId: string;
  teamMatchId?: string | null;
  tournamentFixtureId?: string | null;
}) {
  const isLegacyTournament = (input.tournamentFixtureId ?? null) !== null;
  return {
    id: `result-${input.suffix}`,
    resultRevisionId: `revision-${input.suffix}`,
    participantId: input.participantId,
    sideId: `side-${input.suffix}`,
    started: true,
    minutesPlayed: 90,
    goals: 0,
    assists: 0,
    cards: { yellow: 0, red: 0 },
    goalkeeper: false,
    resultRevision: {
      id: `revision-${input.suffix}`,
      gameId: `game-${input.suffix}`,
      officialAt: new Date('2026-08-10T00:00:00Z'),
      mvpParticipantId: null,
      score: { home: 1, away: 0 },
      outcomeReason: 'NORMAL',
      reason: null as string | null,
      game: {
        sourceType: isLegacyTournament ? 'TOURNAMENT_FIXTURE' : 'TEAM_MATCH',
        tournamentFixtureId: input.tournamentFixtureId ?? null,
        teamMatchId: input.teamMatchId ?? null,
        currentOfficialRevisionId: `revision-${input.suffix}`,
      },
    },
  };
}

function tournamentAwardRow() {
  return {
    id: 'award-1',
    tournamentId: 'tournament-1',
    bracketTrack: 'upper',
    awardType: 'best_playmaker',
    awardLabel: '베스트 플레이메이커',
    iconKey: 'star',
    teamName: '우리팀',
    teamId: null,
    note: '결승전 2도움',
    createdAt: new Date('2026-08-10T00:00:00Z'),
    sortOrder: 0,
    tournament: {
      title: '2026 여름 챔피언십',
      scheduledEndAt: new Date('2026-08-10T00:00:00Z'),
      updatedAt: new Date('2026-08-10T01:00:00Z'),
    },
  };
}

describe('PublicUserRecordsService', () => {
  it('본인 기록에서 매치 MVP와 대회별 실제 수상명을 별도로 집계한다', async () => {
    const prisma = createFakePrisma({
      links: [{ participantId: 'participant-1', linkId: 'link-1', userId: OWNER_ID }],
      userConsents: [],
      snapshots: [],
      resultRows: [gameResultRow('participant-1')],
      tournamentAwards: [tournamentAwardRow()],
      viewerConsentState: null,
    });
    const service = new PublicUserRecordsService(prisma);

    const result = await service.getRecords(OWNER_ID, {}, OWNER_ID);

    expect(prisma.v1GameResultParticipant.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          resultRevision: expect.objectContaining({
            game: expect.objectContaining({
              teamMatch: {
                is: PUBLIC_COMPETITION_TEAM_MATCH_WHERE,
              },
            }),
          }),
        }),
      }),
    );
    expect(prisma.v1TournamentAward.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tournament: { is: PUBLIC_COMPETITION_WHERE },
        }),
      }),
    );
    expect(result.summary).toMatchObject({
      appearances: 1,
      goals: 1,
      mvpCount: 1,
      matchMvpCount: 1,
      tournamentAwardCount: 1,
    });
    expect(result.tournamentAwards).toEqual([
      expect.objectContaining({
        awardLabel: '베스트 플레이메이커',
        tournamentTitle: '2026 여름 챔피언십',
        teamName: '우리팀',
        bracketTrack: 'upper',
      }),
    ]);
  });

  it('행마다 그 경기의 도움 수를 싣고, 합계는 행 도움의 합이다', async () => {
    const withAssists = { ...gameResultRow(), assists: 2 };
    const olderNoAssist = sourcedResultRow({ suffix: 'b', participantId: 'participant-2', teamMatchId: 'team-match-1' });
    olderNoAssist.resultRevision.officialAt = new Date('2026-08-01T00:00:00Z');
    const prisma = createFakePrisma({
      links: [
        { participantId: 'participant-1', linkId: 'link-1', userId: OWNER_ID },
        { participantId: 'participant-2', linkId: 'link-2', userId: OWNER_ID },
      ],
      userConsents: [],
      snapshots: [],
      resultRows: [withAssists, olderNoAssist],
      viewerConsentState: null,
    });
    const service = new PublicUserRecordsService(prisma);

    const result = await service.getRecords(OWNER_ID, {}, OWNER_ID);

    // 두 행의 도움 수가 다르다 -- 행 값을 합계나 0 으로 뭉개면 이 단언이 깨진다.
    expect(result.items.map((item) => [item.id, item.assists])).toEqual([
      ['result-1', 2],
      ['result-b', 0],
    ]);
    expect(result.summary.assists).toBe(2);
  });

  it('몰수 경기 행만 isForfeit 이고, 정상·중단 경기와 섞여도 각 행이 자기 값을 갖는다', async () => {
    const forfeitByColumn = sourcedResultRow({ suffix: 'f1', participantId: 'participant-1', teamMatchId: 'team-match-1' });
    forfeitByColumn.resultRevision.outcomeReason = 'FORFEIT';
    const forfeitByMarker = sourcedResultRow({ suffix: 'f2', participantId: 'participant-2', teamMatchId: 'team-match-1' });
    forfeitByMarker.resultRevision.reason = '[LEAGUE_RESULT_CORRECTION] [LEAGUE_FORFEIT] 사유';
    const normal = sourcedResultRow({ suffix: 'n', participantId: 'participant-3', teamMatchId: 'team-match-1' });
    const abandoned = sourcedResultRow({ suffix: 'a', participantId: 'participant-4', teamMatchId: 'team-match-1' });
    abandoned.resultRevision.outcomeReason = 'ABANDONED';
    const prisma = createFakePrisma({
      links: ['1', '2', '3', '4'].map((n) => ({ participantId: `participant-${n}`, linkId: `link-${n}`, userId: OWNER_ID })),
      userConsents: [],
      snapshots: [],
      resultRows: [forfeitByColumn, forfeitByMarker, normal, abandoned],
      viewerConsentState: null,
    });
    const service = new PublicUserRecordsService(prisma);

    const result = await service.getRecords(OWNER_ID, {}, OWNER_ID);

    expect(Object.fromEntries(result.items.map((item) => [item.id, item.isForfeit]))).toEqual({
      'result-f1': true,
      'result-f2': true,
      'result-n': false,
      'result-a': false,
    });
    // 몰수 표시는 선수 기록을 지우지 않는다 -- 합계는 네 행 모두 센다.
    expect(result.summary.appearances).toBe(4);
    expect(JSON.stringify(result)).not.toContain('사유');
  });

  it('존재하지 않는 사용자는 404를 던진다', async () => {
    const prisma = createFakePrisma({ links: [], userConsents: [], snapshots: [], resultRows: [] });
    (prisma.v1User.findFirst as jest.Mock).mockResolvedValue(null);
    const service = new PublicUserRecordsService(prisma);

    await expect(service.getRecords('missing-user', {})).rejects.toBeInstanceOf(NotFoundException);
  });

  it('탈퇴한 계정(deletedAt/accountStatus != active)은 404를 던져 내부 삭제 식별자가 공개 응답에 노출되지 않는다', async () => {
    // admin.service.ts deleteUser가 profile.nickname을 `deleted_xxxxxxxx`(내부 식별자)로
    // 덮어쓰는데, 계정 상태 게이트가 없으면 이 값이 그대로 응답에 실려 SEO 인덱싱되는
    // 페이지 제목에 노출된다(감사 finding #39). v1User.findFirst 는 `deletedAt: null,
    // accountStatus: 'active'` where 조건에 걸리면 null 을 반환하므로, 여기서는 그
    // 실제 동작을 모사해 서비스가 계정 상태를 실제로 조회 조건에 반영하는지를 검증한다.
    const prisma = createFakePrisma({ links: [], userConsents: [], snapshots: [], resultRows: [] });
    (prisma.v1User.findFirst as jest.Mock).mockImplementation((args: { where: { deletedAt?: unknown; accountStatus?: unknown } }) =>
      Promise.resolve(args.where.deletedAt === null && args.where.accountStatus === 'active' ? null : { id: OWNER_ID }),
    );
    const service = new PublicUserRecordsService(prisma);

    await expect(service.getRecords(OWNER_ID, {})).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.v1User.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ id: OWNER_ID, deletedAt: null, accountStatus: 'active' }) }),
    );
  });

  it('본인 조회는 사용자 단위 동의(GRANTED)가 없어도 신원 연결된 자신의 기록을 볼 수 있다', async () => {
    const prisma = createFakePrisma({
      links: [{ participantId: 'participant-1', linkId: 'link-1', userId: OWNER_ID }],
      userConsents: [], // 동의 행 자체가 없음 -- REVOKED도 아니고 그냥 "응답한 적 없음"
      snapshots: [], // participant 단위 개별 숨김 없음
      resultRows: [gameResultRow()],
      viewerConsentState: null,
    });
    const service = new PublicUserRecordsService(prisma);

    const result = await service.getRecords(OWNER_ID, {}, OWNER_ID);

    expect(result.viewerIsOwner).toBe(true);
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).not.toHaveProperty('isCorrected');
    // 본인 조회이므로 consentGranted가 최상위에 채워진다 -- 동의 행이 없으므로 false.
    expect(result.consentGranted).toBe(false);
  });

  it('본인이어도 participant 단위로 REVOKED 스냅샷을 건 기록은 여전히 숨는다', async () => {
    const prisma = createFakePrisma({
      links: [{ participantId: 'participant-1', linkId: 'link-1', userId: OWNER_ID }],
      userConsents: [{ userId: OWNER_ID, state: 'GRANTED' }], // 사용자 단위 동의는 켜져 있어도
      snapshots: [{ linkId: 'link-1', state: 'REVOKED' }], // 이 참가 기록 하나만 명시적으로 숨김
      resultRows: [gameResultRow()],
      viewerConsentState: 'GRANTED',
    });
    const service = new PublicUserRecordsService(prisma);

    const result = await service.getRecords(OWNER_ID, {}, OWNER_ID);

    expect(result.viewerIsOwner).toBe(true);
    expect(result.items).toHaveLength(0);
    expect(result.consentGranted).toBe(true);
  });

  it('타인이 조회하면 사용자 단위 동의가 없는 한 항상 숨고, 응답에 consentGranted가 실리지 않는다', async () => {
    const prisma = createFakePrisma({
      links: [{ participantId: 'participant-1', linkId: 'link-1', userId: OWNER_ID }],
      userConsents: [], // 동의 없음
      snapshots: [],
      resultRows: [gameResultRow()],
      tournamentAwards: [tournamentAwardRow()],
    });
    const service = new PublicUserRecordsService(prisma);

    const result = await service.getRecords(OWNER_ID, {}, 'someone-else');

    expect(result.viewerIsOwner).toBe(false);
    expect(result.items).toHaveLength(0);
    expect(result.tournamentAwards).toHaveLength(0);
    expect(result.summary.tournamentAwardCount).toBe(0);
    expect('consentGranted' in result).toBe(false);
  });

  it('비로그인 방문자(viewerId undefined)도 타인 취급되어 동의 없는 기록은 숨는다', async () => {
    const prisma = createFakePrisma({
      links: [{ participantId: 'participant-1', linkId: 'link-1', userId: OWNER_ID }],
      userConsents: [],
      snapshots: [],
      resultRows: [gameResultRow()],
    });
    const service = new PublicUserRecordsService(prisma);

    const result = await service.getRecords(OWNER_ID, {}, undefined);

    expect(result.viewerIsOwner).toBe(false);
    expect(result.items).toHaveLength(0);
    expect('consentGranted' in result).toBe(false);
  });

  it('타인이 조회할 때 사용자 단위 동의가 GRANTED고 개별 숨김도 없으면 기록이 보인다', async () => {
    const prisma = createFakePrisma({
      links: [{ participantId: 'participant-1', linkId: 'link-1', userId: OWNER_ID }],
      userConsents: [{ userId: OWNER_ID, state: 'GRANTED' }],
      snapshots: [],
      resultRows: [gameResultRow()],
      tournamentAwards: [tournamentAwardRow()],
    });
    const service = new PublicUserRecordsService(prisma);

    const result = await service.getRecords(OWNER_ID, {}, 'someone-else');

    expect(result.viewerIsOwner).toBe(false);
    expect(result.items).toHaveLength(1);
    expect(result.tournamentAwards).toHaveLength(1);
    expect(result.summary.tournamentAwardCount).toBe(1);
    expect('consentGranted' in result).toBe(false);
  });

  /** 리그·친선·대회 각 1건. Task 166 BE-4 의 세 스펙이 이 픽스처를 공유한다. */
  function threeCategoryPrisma() {
    return createFakePrisma({
      links: [
        { participantId: 'participant-league', linkId: 'link-league', userId: OWNER_ID },
        { participantId: 'participant-friendly', linkId: 'link-friendly', userId: OWNER_ID },
        { participantId: 'participant-tournament', linkId: 'link-tournament', userId: OWNER_ID },
      ],
      userConsents: [{ userId: OWNER_ID, state: 'GRANTED' }],
      snapshots: [],
      resultRows: [
        sourcedResultRow({ suffix: 'league', participantId: 'participant-league', teamMatchId: 'team-match-league' }),
        sourcedResultRow({
          suffix: 'friendly',
          participantId: 'participant-friendly',
          teamMatchId: 'team-match-friendly',
        }),
        sourcedResultRow({
          suffix: 'tournament',
          participantId: 'participant-tournament',
          teamMatchId: 'team-match-tournament',
        }),
      ],
      // 친선 팀매치도 팀매치 행 자체는 존재한다 -- 다른 점은 `leagueId`가 null이라는 것뿐이다.
      teamMatches: [
        { id: 'team-match-league', leagueId: 'league-1', tournamentId: 'league-1', deletedAt: null, tournament: { kind: 'regular_league' } },
        { id: 'team-match-friendly', leagueId: null, tournamentId: null, deletedAt: null, tournament: null },
        { id: 'team-match-tournament', leagueId: null, tournamentId: 'tournament-1', deletedAt: null, tournament: { kind: 'regular_tournament' } },
      ],
      tournamentDetails: [{ teamMatchId: 'team-match-tournament', tournamentId: 'tournament-1', round: '결승' }],
      leagues: [{ id: 'league-1', title: '2026 가을 정규 리그' }],
      tournaments: [{ id: 'tournament-1', title: '2026 여름 챔피언십' }],
      viewerConsentState: 'GRANTED',
    });
  }

  it('리그 대진 행에는 리그 제목이 붙고, 리그가 아닌 친선 팀매치 행에는 붙지 않는다', async () => {
    const prisma = createFakePrisma({
      links: [
        { participantId: 'participant-league', linkId: 'link-league', userId: OWNER_ID },
        { participantId: 'participant-friendly', linkId: 'link-friendly', userId: OWNER_ID },
        { participantId: 'participant-tournament', linkId: 'link-tournament', userId: OWNER_ID },
      ],
      userConsents: [{ userId: OWNER_ID, state: 'GRANTED' }],
      snapshots: [],
      resultRows: [
        sourcedResultRow({ suffix: 'league', participantId: 'participant-league', teamMatchId: 'team-match-league' }),
        sourcedResultRow({
          suffix: 'friendly',
          participantId: 'participant-friendly',
          teamMatchId: 'team-match-friendly',
        }),
        sourcedResultRow({
          suffix: 'tournament',
          participantId: 'participant-tournament',
          teamMatchId: 'team-match-tournament',
        }),
      ],
      // 친선 팀매치도 팀매치 행 자체는 존재한다 -- 다른 점은 `leagueId`가 null이라는 것뿐이다.
      teamMatches: [
        { id: 'team-match-league', leagueId: 'league-1', tournamentId: 'league-1', deletedAt: null, tournament: { kind: 'regular_league' } },
        { id: 'team-match-friendly', leagueId: null, tournamentId: null, deletedAt: null, tournament: null },
        { id: 'team-match-tournament', leagueId: null, tournamentId: 'tournament-1', deletedAt: null, tournament: { kind: 'regular_tournament' } },
      ],
      tournamentDetails: [{ teamMatchId: 'team-match-tournament', tournamentId: 'tournament-1', round: '결승' }],
      leagues: [{ id: 'league-1', title: '2026 가을 정규 리그' }],
      tournaments: [{ id: 'tournament-1', title: '2026 여름 챔피언십' }],
      viewerConsentState: 'GRANTED',
    });
    const service = new PublicUserRecordsService(prisma);

    const result = await service.getRecords(OWNER_ID, {}, 'someone-else');

    const byGameId = new Map(result.items.map((item) => [item.gameId, item]));
    expect(byGameId.get('game-league')).toMatchObject({
      type: 'league',
      leagueId: 'league-1',
      leagueTitle: '2026 가을 정규 리그',
      tournamentId: null,
      tournamentTitle: null,
      teamMatchId: 'team-match-league',
    });
    // 회귀 금지: 리그가 아닌 팀매치는 예전과 똑같이 아무 맥락도 붙지 않는다.
    expect(byGameId.get('game-friendly')).toMatchObject({
      type: 'friendly',
      leagueId: null,
      leagueTitle: null,
      tournamentId: null,
      tournamentTitle: null,
      teamMatchId: 'team-match-friendly',
    });
    // 회귀 금지: 대회 경기는 그대로 대회명을 유지한다.
    expect(byGameId.get('game-tournament')).toMatchObject({
      type: 'tournament',
      leagueId: null,
      leagueTitle: null,
      tournamentId: 'tournament-1',
      tournamentTitle: '2026 여름 챔피언십',
      teamMatchId: 'team-match-tournament',
    });

    // N+1 금지: 팀매치·리그 모두 행 수와 무관하게 단일 IN 조회 1회씩이다.
    expect((prisma.v1TeamMatch.findMany as jest.Mock).mock.calls).toHaveLength(1);
    // BE-5: 대회 제목과 리그 제목이 같은 테이블에서 오므로 이 mock 은 둘을 함께 센다.
    // 재려던 것은 "각각 단일 IN 조회 1회" 이므로 갈래별로 나눠 센다 — 합계만 보면 한쪽이
    // 행마다 도는 회귀를 다른 쪽이 가려 준다.
    const tournamentCalls = (prisma.v1Tournament.findMany as jest.Mock).mock.calls.filter(
      ([args]) => args.where.kind !== 'regular_league',
    );
    const leagueCalls = (prisma.v1Tournament.findMany as jest.Mock).mock.calls.filter(
      ([args]) => args.where.kind === 'regular_league',
    );
    expect(tournamentCalls).toHaveLength(1);
    expect(leagueCalls).toHaveLength(1);
  });

  it('canonical tournament 행은 실제 TeamMatch ID를 공개 응답에 싣는다', async () => {
    const prisma = createFakePrisma({
      links: [{ participantId: 'participant-canonical', linkId: 'link-canonical', userId: OWNER_ID }],
      userConsents: [{ userId: OWNER_ID, state: 'GRANTED' }],
      snapshots: [],
      resultRows: [sourcedResultRow({ suffix: 'canonical', participantId: 'participant-canonical', teamMatchId: 'team-match-canonical' })],
      teamMatches: [{ id: 'team-match-canonical', leagueId: null, tournamentId: 'tournament-1', deletedAt: null, tournament: { kind: 'regular_tournament' } }],
      tournamentDetails: [{ teamMatchId: 'team-match-canonical', tournamentId: 'tournament-1', round: '결승' }],
      tournaments: [{ id: 'tournament-1', title: '2026 여름 챔피언십' }],
      viewerConsentState: 'GRANTED',
    });

    const result = await new PublicUserRecordsService(prisma).getRecords(OWNER_ID, {}, OWNER_ID);

    expect(result.items).toEqual([
      expect.objectContaining({
        tournamentId: 'tournament-1',
        teamMatchId: 'team-match-canonical',
      }),
    ]);
  });

  it('deleted canonical TeamMatch is excluded instead of being classified as friendly', async () => {
    const prisma = createFakePrisma({
      links: [{ participantId: 'participant-deleted', linkId: 'link-deleted', userId: OWNER_ID }],
      userConsents: [{ userId: OWNER_ID, state: 'GRANTED' }],
      snapshots: [],
      resultRows: [sourcedResultRow({ suffix: 'deleted', participantId: 'participant-deleted', teamMatchId: 'team-match-deleted' })],
      teamMatches: [{ id: 'team-match-deleted', leagueId: null, tournamentId: 'tournament-1', deletedAt: new Date(), tournament: { kind: 'regular_tournament' } }],
      tournamentDetails: [{ teamMatchId: 'team-match-deleted', tournamentId: 'tournament-1', round: '결승' }],
      tournaments: [{ id: 'tournament-1', title: '2026 여름 챔피언십' }],
    });

    const result = await new PublicUserRecordsService(prisma).getRecords(OWNER_ID, {}, OWNER_ID);

    expect(result.items).toHaveLength(0);
    expect(result.summary.appearances).toBe(0);
  });

  it('cross-tournament Details cannot reclassify a canonical TeamMatch', async () => {
    const prisma = createFakePrisma({
      links: [{ participantId: 'participant-cross', linkId: 'link-cross', userId: OWNER_ID }],
      userConsents: [{ userId: OWNER_ID, state: 'GRANTED' }],
      snapshots: [],
      resultRows: [sourcedResultRow({ suffix: 'cross', participantId: 'participant-cross', teamMatchId: 'team-match-cross' })],
      teamMatches: [{ id: 'team-match-cross', leagueId: null, tournamentId: 'tournament-1', deletedAt: null, tournament: { kind: 'regular_tournament' } }],
      tournamentDetails: [{ teamMatchId: 'team-match-cross', tournamentId: 'other-tournament', round: '결승' }],
      tournaments: [{ id: 'tournament-1', title: '2026 여름 챔피언십' }],
    });

    const result = await new PublicUserRecordsService(prisma).getRecords(OWNER_ID, {}, OWNER_ID);

    expect(result.items).toHaveLength(0);
    expect(result.summary.appearances).toBe(0);
  });

  it('?type=league 는 리그 행만 돌려준다 — 팀 전적과 같은 우선순위(tournament > league > friendly)', async () => {
    const service = new PublicUserRecordsService(threeCategoryPrisma());
    const result = await service.getRecords(OWNER_ID, { type: 'league' }, 'someone-else');
    expect(result.items.map((item) => item.gameId)).toEqual(['game-league']);
    expect(result.items.every((item) => item.type === 'league')).toBe(true);
  });

  it('?type=friendly 는 리그도 대회도 아닌 행만 돌려준다', async () => {
    const service = new PublicUserRecordsService(threeCategoryPrisma());
    const result = await service.getRecords(OWNER_ID, { type: 'friendly' }, 'someone-else');
    expect(result.items.map((item) => item.gameId)).toEqual(['game-friendly']);
  });

  it('summary.byType 의 합이 전체와 같고, 요약은 필터와 무관하게 전체 기준이다', async () => {
    const service = new PublicUserRecordsService(threeCategoryPrisma());
    const all = await service.getRecords(OWNER_ID, {}, 'someone-else');
    const { byType } = all.summary;
    // 합 == 전체. 한 행이 두 축에 세어지거나 어느 축에도 안 세어지면 여기서 깨진다.
    expect(byType.league.appearances + byType.tournament.appearances + byType.friendly.appearances).toBe(
      all.summary.appearances,
    );
    expect(byType.league.goals + byType.tournament.goals + byType.friendly.goals).toBe(all.summary.goals);
    expect(byType.league.appearances).toBe(1);
    expect(byType.tournament.appearances).toBe(1);
    expect(byType.friendly.appearances).toBe(1);

    // **필터를 걸어도 요약은 그대로다** — 화면이 탭을 바꿀 때 KPI 를 다시 받지 않고
    // byType[탭] 을 읽는 계약(팀 전적과 동일). 여기가 뒤집히면 탭마다 전체 KPI 가 달라진다.
    const filtered = await service.getRecords(OWNER_ID, { type: 'league' }, 'someone-else');
    expect(filtered.summary.appearances).toBe(all.summary.appearances);
    expect(filtered.summary.byType).toEqual(byType);
  });

  it('type 없이 부르면 응답 모양·내용이 그대로다 — 기존 클라이언트 무변경 (회귀)', async () => {
    const service = new PublicUserRecordsService(threeCategoryPrisma());
    const result = await service.getRecords(OWNER_ID, {}, 'someone-else');
    expect(result.items).toHaveLength(3);
    expect(result.summary.appearances).toBe(3);
    // 구 클라이언트 호환 별칭도 그대로 실린다(166 문서 후속에서 정리 예정).
    expect(result.items.every((item) => item.matchType !== undefined)).toBe(true);
  });
  it('legacy-only tournament source is excluded instead of falling through as friendly', async () => {
    const prisma = createFakePrisma({
      links: [{ participantId: 'participant-legacy', linkId: 'link-legacy', userId: OWNER_ID }],
      userConsents: [{ userId: OWNER_ID, state: 'GRANTED' }],
      snapshots: [],
      resultRows: [sourcedResultRow({ suffix: 'legacy', participantId: 'participant-legacy', tournamentFixtureId: 'fixture-legacy' })],
    });

    const result = await new PublicUserRecordsService(prisma).getRecords(OWNER_ID, {}, 'someone-else');

    expect(result.items).toHaveLength(0);
    expect(result.summary.appearances).toBe(0);
    expect(prisma.v1GameResultParticipant.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          resultRevision: expect.objectContaining({
            game: {
              sourceType: 'TEAM_MATCH',
              teamMatch: {
                is: PUBLIC_COMPETITION_TEAM_MATCH_WHERE,
              },
            },
          }),
        }),
      }),
    );
  });


  describe('팀 필터·시즌 목록·팀이 가린 경기 (2026-12-21 마이페이지 팀별 내 기록)', () => {
    const STRANGER = 'viewer-stranger';
    const TEAM_B_MEMBER = 'viewer-team-b-member';

    function withDate<T extends { resultRevision: { officialAt: Date } }>(row: T, iso: string): T {
      return { ...row, resultRevision: { ...row.resultRevision, officialAt: new Date(iso) } };
    }

    /**
     * A: team-a 친선 2026-08-10(공개) · B: team-b 리그 2026-08-12(팀이 기록 공개를 끔) ·
     * C: team-a 친선 2026-08-14(경기 공개 정책 STATUS_ONLY) · D: team-a 친선 2025-06-01(공개).
     */
    function teamScenarioPrisma(overrides: { policyModes?: Record<string, string | null>; membersHiddenTeamIds?: string[] } = {}) {
      const ids = ['a', 'b', 'c', 'd'];
      return createFakePrisma({
        links: ids.map((id) => ({ participantId: `participant-${id}`, linkId: `link-${id}`, userId: OWNER_ID })),
        userConsents: [{ userId: OWNER_ID, state: 'GRANTED' }],
        snapshots: [],
        resultRows: [
          withDate(sourcedResultRow({ suffix: 'a', participantId: 'participant-a', teamMatchId: 'tm-a' }), '2026-08-10T00:00:00Z'),
          withDate(sourcedResultRow({ suffix: 'b', participantId: 'participant-b', teamMatchId: 'tm-b' }), '2026-08-12T00:00:00Z'),
          withDate(sourcedResultRow({ suffix: 'c', participantId: 'participant-c', teamMatchId: 'tm-c' }), '2026-08-14T00:00:00Z'),
          withDate(sourcedResultRow({ suffix: 'd', participantId: 'participant-d', teamMatchId: 'tm-d' }), '2025-06-01T00:00:00Z'),
        ],
        sides: [
          { id: 'side-a', gameId: 'game-a', sideKey: 'HOME', teamId: 'team-a', displayNameSnapshot: null },
          { id: 'side-b', gameId: 'game-b', sideKey: 'HOME', teamId: 'team-b', displayNameSnapshot: null },
          { id: 'side-c', gameId: 'game-c', sideKey: 'HOME', teamId: 'team-a', displayNameSnapshot: null },
          { id: 'side-d', gameId: 'game-d', sideKey: 'HOME', teamId: 'team-a', displayNameSnapshot: null },
        ],
        teamMatches: [
          { id: 'tm-a', leagueId: null, tournamentId: null, deletedAt: null, tournament: null },
          { id: 'tm-b', leagueId: 'league-1', tournamentId: 'league-1', deletedAt: null, tournament: { kind: 'regular_league' } },
          { id: 'tm-c', leagueId: null, tournamentId: null, deletedAt: null, tournament: null },
          { id: 'tm-d', leagueId: null, tournamentId: null, deletedAt: null, tournament: null },
        ],
        leagues: [{ id: 'league-1', title: '2026 서울 리그' }],
        teams: [
          { id: 'team-a', name: 'FC 한강', recordsVisible: true, membersVisible: !overrides.membersHiddenTeamIds?.includes('team-a') },
          { id: 'team-b', name: '수요 풋살회', recordsVisible: false, membersVisible: !overrides.membersHiddenTeamIds?.includes('team-b') },
        ],
        memberships: [
          { userId: OWNER_ID, teamId: 'team-a', status: 'active' },
          { userId: TEAM_B_MEMBER, teamId: 'team-b', status: 'active' },
        ],
        policyModes: { 'game-c': 'STATUS_ONLY', ...overrides.policyModes },
        viewerConsentState: 'GRANTED',
      });
    }

    it('본인에게는 가려진 경기까지 다 보이고, 남에게 안 보이는 줄에 hiddenFromOthersByTeam 이 붙는다', async () => {
      const result = await new PublicUserRecordsService(teamScenarioPrisma()).getRecords(OWNER_ID, {}, OWNER_ID);
      expect(result.items.map((item) => item.gameId).sort()).toEqual(['game-a', 'game-b', 'game-c', 'game-d']);
      const flag = Object.fromEntries(result.items.map((item) => [item.gameId, (item as { hiddenFromOthersByTeam?: boolean }).hiddenFromOthersByTeam]));
      expect(flag).toEqual({ 'game-a': false, 'game-b': true, 'game-c': true, 'game-d': false });
    });

    it('남에게는 팀이 기록 공개를 끈 팀의 경기와 경기 공개 정책이 막은 경기가 빠지고, 가렸다는 표시 필드도 없다', async () => {
      const result = await new PublicUserRecordsService(teamScenarioPrisma()).getRecords(OWNER_ID, {}, STRANGER);
      expect(result.items.map((item) => item.gameId).sort()).toEqual(['game-a', 'game-d']);
      expect(result.items.every((item) => !('hiddenFromOthersByTeam' in item))).toBe(true);
      expect(result.summary.appearances).toBe(2);
      // 가린 경기는 팀 목록·시즌별 경기 수에도 남지 않는다 — 숫자로 존재가 새지 않게.
      expect(result.summary.byTeam.map((team) => team.teamId)).toEqual(['team-a']);
      expect(result.seasonCounts.map((row) => [row.season, row.played])).toEqual([['2026', 1], ['2025', 1]]);
    });

    it('비로그인 조회도 남과 같다', async () => {
      const result = await new PublicUserRecordsService(teamScenarioPrisma()).getRecords(OWNER_ID, {}, undefined);
      expect(result.items.map((item) => item.gameId).sort()).toEqual(['game-a', 'game-d']);
    });

    it('기록 공개를 끈 팀의 활동 멤버는 그 팀 경기를 본다 — 단 경기 공개 정책은 멤버에게도 적용된다', async () => {
      const result = await new PublicUserRecordsService(teamScenarioPrisma()).getRecords(OWNER_ID, {}, TEAM_B_MEMBER);
      expect(result.items.map((item) => item.gameId).sort()).toEqual(['game-a', 'game-b', 'game-d']);
    });

    it('공개 정책 row 가 없는 경기는 남에게 안 보인다(fail-closed)', async () => {
      const result = await new PublicUserRecordsService(teamScenarioPrisma({ policyModes: { 'game-a': null } })).getRecords(OWNER_ID, {}, STRANGER);
      expect(result.items.map((item) => item.gameId)).toEqual(['game-d']);
    });

    it('?teamId 는 목록과 요약을 그 팀으로 좁히되, 팀별 합계는 팀 필터와 무관하게 전부 준다', async () => {
      const result = await new PublicUserRecordsService(teamScenarioPrisma()).getRecords(OWNER_ID, { teamId: 'team-a' }, OWNER_ID);
      expect(result.items.map((item) => item.gameId).sort()).toEqual(['game-a', 'game-c', 'game-d']);
      expect(result.summary.appearances).toBe(3);
      expect(result.summary.byType.friendly.appearances).toBe(3);
      expect(result.summary.byType.league.appearances).toBe(0);
      expect(result.summary.byTeam.map((team) => [team.teamId, team.appearances])).toEqual(
        expect.arrayContaining([['team-a', 3], ['team-b', 1]]),
      );
    });

    it('byTeam 은 팀 이름·지금 멤버 여부·구분별 경기 수를 싣는다', async () => {
      const result = await new PublicUserRecordsService(teamScenarioPrisma()).getRecords(OWNER_ID, {}, OWNER_ID);
      const teamA = result.summary.byTeam.find((team) => team.teamId === 'team-a');
      const teamB = result.summary.byTeam.find((team) => team.teamId === 'team-b');
      expect(teamA).toMatchObject({ teamName: 'FC 한강', currentMember: true, appearances: 3, appearancesByType: { league: 0, tournament: 0, friendly: 3 } });
      expect(teamB).toMatchObject({ teamName: '수요 풋살회', currentMember: false, appearances: 1, appearancesByType: { league: 1, tournament: 0, friendly: 0 } });
    });

    it('멤버 공개를 끈 팀의 currentMember 는 남에게 false 로 내리고, 본인에게는 실제 값을 준다', async () => {
      const prisma = () => teamScenarioPrisma({ membersHiddenTeamIds: ['team-a'] });
      const currentMemberOf = async (viewerId: string | undefined) =>
        (await new PublicUserRecordsService(prisma()).getRecords(OWNER_ID, {}, viewerId)).summary.byTeam.find((team) => team.teamId === 'team-a')?.currentMember;
      expect(await currentMemberOf(OWNER_ID)).toBe(true);
      expect(await currentMemberOf(STRANGER)).toBe(false);
      expect(await currentMemberOf(undefined)).toBe(false);
    });

    it('멤버 공개 팀의 currentMember 는 남에게도 실제 값이다', async () => {
      const result = await new PublicUserRecordsService(teamScenarioPrisma()).getRecords(OWNER_ID, {}, STRANGER);
      expect(result.summary.byTeam.find((team) => team.teamId === 'team-a')?.currentMember).toBe(true);
    });

    it('?season 은 요약을 그 시즌으로 좁히지만 시즌 목록은 줄지 않는다', async () => {
      const result = await new PublicUserRecordsService(teamScenarioPrisma()).getRecords(OWNER_ID, { season: '2025' }, OWNER_ID);
      expect(result.items.map((item) => item.gameId)).toEqual(['game-d']);
      expect(result.summary.appearances).toBe(1);
      expect(result.availableSeasons).toEqual(['2026', '2025']);
      expect(result.seasonCounts.map((row) => [row.season, row.played])).toEqual([['2026', 3], ['2025', 1]]);
      expect(result.summary.byTeam.map((team) => team.teamId)).toEqual(['team-a']);
    });

    it('팀을 고르면 시즌별 경기 수도 그 팀 기준이 되고, 0경기 시즌도 목록에 남는다', async () => {
      const result = await new PublicUserRecordsService(teamScenarioPrisma()).getRecords(OWNER_ID, { teamId: 'team-b' }, OWNER_ID);
      expect(result.seasonCounts.map((row) => [row.season, row.played])).toEqual([['2026', 1], ['2025', 0]]);
      expect(result.seasonCounts[0]?.byType).toEqual({ league: 1, tournament: 0, friendly: 0 });
    });

    it('수상은 수상 당시의 팀 id 로 거르므로 팀이 개명해도 그 팀의 옛 수상이 남는다 — 응답에 teamId 는 싣지 않는다', async () => {
      const prisma = teamScenarioPrisma();
      // team-a 의 지금 이름은 'FC 한강' 이지만 수상 스냅샷은 개명 전 이름이다.
      (prisma.v1TournamentAward.findMany as jest.Mock).mockResolvedValue([
        { ...tournamentAwardRow(), id: 'award-renamed', teamName: '옛 이름 FC', teamId: 'team-a' },
        { ...tournamentAwardRow(), id: 'award-other', teamName: 'FC 한강', teamId: 'team-b' },
      ]);
      const result = await new PublicUserRecordsService(prisma).getRecords(OWNER_ID, { teamId: 'team-a' }, OWNER_ID);
      expect(result.tournamentAwards.map((award) => award.id)).toEqual(['award-renamed']);
      expect(result.tournamentAwards[0]).not.toHaveProperty('teamId');
      expect(result.summary.tournamentAwardCount).toBe(1);
    });

    it('팀 id 가 비어 있는 옛 수상 행은 팀의 지금 이름과 같은 스냅샷일 때만 남는다', async () => {
      const prisma = teamScenarioPrisma();
      (prisma.v1TournamentAward.findMany as jest.Mock).mockResolvedValue([
        { ...tournamentAwardRow(), id: 'legacy-same', teamName: 'FC 한강', teamId: null },
        { ...tournamentAwardRow(), id: 'legacy-other', teamName: '수요 풋살회', teamId: null },
        { ...tournamentAwardRow(), id: 'legacy-none', teamName: null, teamId: null },
      ]);
      const result = await new PublicUserRecordsService(prisma).getRecords(OWNER_ID, { teamId: 'team-a' }, OWNER_ID);
      expect(result.tournamentAwards.map((award) => award.id)).toEqual(['legacy-same']);
    });

    it('팀을 고르지 않으면 팀 id 와 상관없이 수상이 전부 나온다', async () => {
      const prisma = teamScenarioPrisma();
      (prisma.v1TournamentAward.findMany as jest.Mock).mockResolvedValue([
        { ...tournamentAwardRow(), id: 'a1', teamId: 'team-a' },
        { ...tournamentAwardRow(), id: 'a2', teamId: null },
      ]);
      const result = await new PublicUserRecordsService(prisma).getRecords(OWNER_ID, {}, OWNER_ID);
      expect(result.tournamentAwards.map((award) => award.id)).toEqual(['a1', 'a2']);
    });

    it('없는 팀 id 는 에러가 아니라 빈 결과다', async () => {
      const result = await new PublicUserRecordsService(teamScenarioPrisma()).getRecords(OWNER_ID, { teamId: 'team-unknown' }, OWNER_ID);
      expect(result.items).toHaveLength(0);
      expect(result.summary.appearances).toBe(0);
      expect(result.tournamentAwards).toHaveLength(0);
    });

    it('경기·팀 조회는 전체 행을 단일 IN 으로 한 번씩만 읽는다(N+1 금지)', async () => {
      const prisma = teamScenarioPrisma();
      await new PublicUserRecordsService(prisma).getRecords(OWNER_ID, {}, STRANGER);
      expect(prisma.v1GameSide.findMany).toHaveBeenCalledTimes(1);
      expect(prisma.v1GameVisibilityPolicy.findMany).toHaveBeenCalledTimes(1);
      expect(prisma.v1Team.findMany).toHaveBeenCalledTimes(1);
    });
  });


  it('KST 1월 1일 0시를 경계로 시즌 목록·필터·합계·팀별 합계·수상이 같은 해를 가리킨다', async () => {
    const boundary = [
      { suffix: 'before', at: '2026-12-31T14:59:59Z', season: '2026' },
      { suffix: 'after', at: '2026-12-31T15:00:00Z', season: '2027' },
    ];
    const prisma = createFakePrisma({
      links: boundary.map(({ suffix }) => ({ participantId: `participant-${suffix}`, linkId: `link-${suffix}`, userId: OWNER_ID })),
      userConsents: [],
      snapshots: [],
      resultRows: boundary.map(({ suffix, at }) => {
        const row = sourcedResultRow({ suffix, participantId: `participant-${suffix}`, teamMatchId: `team-match-${suffix}` });
        return { ...row, resultRevision: { ...row.resultRevision, officialAt: new Date(at) } };
      }),
      sides: boundary.map(({ suffix }) => ({
        id: `side-${suffix}`,
        gameId: `game-${suffix}`,
        sideKey: 'HOME' as const,
        teamId: 'team-1',
        displayNameSnapshot: '우리팀',
      })),
      teamMatches: boundary.map(({ suffix }) => ({ id: `team-match-${suffix}`, leagueId: null, tournamentId: null, deletedAt: null, tournament: null })),
      teams: [{ id: 'team-1', name: '우리팀', recordsVisible: true }],
      tournamentAwards: boundary.map(({ suffix, at }) => ({
        ...tournamentAwardRow(),
        id: `award-${suffix}`,
        tournament: { title: '연말 대회', scheduledEndAt: new Date(at), updatedAt: new Date(at) },
      })),
    });
    const service = new PublicUserRecordsService(prisma);

    for (const { suffix, season } of boundary) {
      const result = await service.getRecords(OWNER_ID, { season }, OWNER_ID);

      expect(result.availableSeasons).toEqual(['2027', '2026']);
      expect(result.seasonCounts.map((row) => [row.season, row.played])).toEqual([['2027', 1], ['2026', 1]]);
      expect(result.items.map((item) => item.gameId)).toEqual([`game-${suffix}`]);
      expect(result.summary.appearances).toBe(1);
      expect(result.summary.byTeam.map((team) => [team.teamId, team.appearances])).toEqual([['team-1', 1]]);
      expect(result.tournamentAwards.map((award) => award.id)).toEqual([`award-${suffix}`]);
    }
  });
});
