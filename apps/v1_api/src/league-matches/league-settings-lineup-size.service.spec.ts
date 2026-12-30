import { Test } from '@nestjs/testing';
import { AdminContextService } from '../common/admin-context.service';
import { PrismaService } from '../prisma/prisma.service';
import { kindAwareFindFirst } from '../../test/helpers/kind-aware-find-first';
import { FOOTBALL_V1_CONFIG } from '../tournaments/competition-config/competition-config.presets';
import { LineupSizeConfigResolver } from '../tournaments/competition-config/lineup-size-config-resolver';
import { TournamentCompetitionConfig } from '../tournaments/competition-config/tournament-competition-config';
import { leagueMirrorCreateData } from '../tournaments/league-competition-mirror';
import { updateLeagueSettings } from './league-settings';

const user = { id: 'admin-user', email: 'a@example.test', accountStatus: 'active' as const, onboardingStatus: 'completed' as const };
const dto = {
  expectedUpdatedAt: '2026-10-15T00:00:00.000Z', title: '8인제 리그', rulesText: '', regionId: 'district-a',
  startsOn: '2098-01-01T00:00:00.000Z', endsOn: '2098-12-31T00:00:00.000Z', registrationDeadlineAt: null,
};

async function setup(status: string) {
  const row = {
    id: 'league-1', kind: 'regular_league', title: dto.title, rulesText: null, regionId: dto.regionId,
    scheduledAt: new Date(dto.startsOn), scheduledEndAt: new Date(dto.endsOn), registrationDeadlineAt: null,
    plannedFixtureCount: null, maxTeams: null, minPlayers: 1, maxPlayers: null, genderCategory: null,
    updatedAt: new Date(dto.expectedUpdatedAt), status, sport: { name: '축구', code: 'soccer' },
    competitionConfigVersionId: 'cfg-11', competitionConfig: { lineup: FOOTBALL_V1_CONFIG.lineup },
  };
  const db = {
    v1AdminUser: { findUnique: jest.fn().mockResolvedValue({ id: 'admin-1', userId: user.id, status: 'active', adminRole: 'ops', user: { accountStatus: 'active' } }) },
    v1Tournament: {
      findFirst: jest.fn((args: { where?: Record<string, unknown> }) => kindAwareFindFirst(row)(args)),
      update: jest.fn().mockResolvedValue(row),
    },
    v1CompetitionConfigVersion: { findUnique: jest.fn().mockResolvedValue({ ...FOOTBALL_V1_CONFIG, name: 'football-v1' }) },
    v1AdminActionLog: { create: jest.fn().mockResolvedValue({ id: 'audit-1' }) },
    $queryRaw: jest.fn().mockResolvedValue([]),
    $transaction: jest.fn(),
  };
  db.$transaction.mockImplementation((operation: (tx: typeof db) => Promise<unknown>) => operation(db));
  const module = await Test.createTestingModule({ providers: [AdminContextService, { provide: PrismaService, useValue: db }] }).compile();
  return { db, prisma: module.get(PrismaService), admins: module.get(AdminContextService) };
}

describe('리그 출전 인원 변경', () => {
  let resolve: jest.SpyInstance;
  let change: jest.SpyInstance;
  beforeEach(() => {
    resolve = jest.spyOn(LineupSizeConfigResolver.prototype, 'resolveVersionForLineupConfig')
      .mockResolvedValue({ id: 'cfg-8', version: 1, contentHash: 'h' });
    change = jest.spyOn(TournamentCompetitionConfig.prototype, 'changeForLeague')
      .mockResolvedValue({ confirmationRequired: false } as never);
  });
  afterEach(() => jest.restoreAllMocks());

  it('시작 전 리그는 8명 설정 버전으로 바꾼다', async () => {
    const h = await setup('draft');
    await updateLeagueSettings(h.prisma, h.admins, user, 'league-1', { ...dto, lineupMaxPlayers: 8 });
    expect(resolve).toHaveBeenCalledWith(user, 'football', expect.objectContaining({ maxPlayers: 8, baseConfigName: 'football-v1' }));
    expect(change).toHaveBeenCalledWith(h.db, user, 'league-1', { competitionConfigVersionId: 'cfg-8', expectedVersion: dto.expectedUpdatedAt });
  });

  it('교체 방식만 바꿔도 새 설정 버전을 고정한다', async () => {
    const h = await setup('draft');
    await updateLeagueSettings(h.prisma, h.admins, user, 'league-1', { ...dto, substitutionMode: 'rolling' });
    expect(resolve).toHaveBeenCalledWith(user, 'football', expect.objectContaining({ maxPlayers: 11, substitutionMode: 'rolling', maxSubstitutions: null }));
    expect(change).toHaveBeenCalled();
  });

  it('지금 값(11명)을 그대로 보내면 설정을 건드리지 않는다', async () => {
    const h = await setup('in_progress');
    await updateLeagueSettings(h.prisma, h.admins, user, 'league-1', { ...dto, lineupMaxPlayers: 11 });
    expect(resolve).not.toHaveBeenCalled();
  });

  it('시작한 리그는 바꿀 수 없다', async () => {
    const h = await setup('in_progress');
    await expect(updateLeagueSettings(h.prisma, h.admins, user, 'league-1', { ...dto, lineupMaxPlayers: 8 }))
      .rejects.toMatchObject({ response: { code: 'LEAGUE_LINEUP_SIZE_LOCKED' } });
    expect(change).not.toHaveBeenCalled();
    expect(h.db.v1Tournament.update).not.toHaveBeenCalled();
  });

  it('결과가 있어 확인이 필요하면 거부한다', async () => {
    change.mockResolvedValue({ confirmationRequired: true } as never);
    const h = await setup('draft');
    await expect(updateLeagueSettings(h.prisma, h.admins, user, 'league-1', { ...dto, lineupMaxPlayers: 8 }))
      .rejects.toMatchObject({ response: { code: 'LEAGUE_LINEUP_SIZE_LOCKED' } });
  });
});

describe('다음 시즌 승계', () => {
  const source = {
    id: 'next', title: '2시즌', sportId: 's', regionId: 'r', state: 'draft' as const, startsOn: new Date(dto.startsOn),
    endsOn: new Date(dto.endsOn), seriesId: 'series', tier: 1, seasonNo: 2, sportCode: 'soccer', createdAt: new Date(),
  };
  const inherited = { coverImageUrl: null, entryFee: 0, bankName: null, bankAccount: null, bankHolder: null, minPlayers: 1, maxPlayers: null };

  it('지난 시즌의 경기 설정(8인제)을 잇는다', () => {
    expect(leagueMirrorCreateData({ ...source, inherited: { ...inherited, competitionConfigVersionId: 'cfg-8' } }).competitionConfigVersionId).toBe('cfg-8');
  });
});
