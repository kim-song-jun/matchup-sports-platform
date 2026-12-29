import { V1CompetitionKind } from '@prisma/client';
import { periodsActor, teamMatchPeriodsFixture } from '../../team-matches/team-match-periods.service.fixtures';

describe('TournamentPeriodSettingsService stage overrides', () => {
  it('stores a final-only override and can return it to the tournament default', async () => {
    const fixture = await teamMatchPeriodsFixture();
    const saved = await fixture.tournamentService.update(periodsActor, fixture.tournament.id, {
      expectedVersion: fixture.tournament.updatedAt.toISOString(),
      phase: 'final',
      periods: [{ durationMinutes: 10 }, { durationMinutes: 10 }],
    });

    expect(saved).toMatchObject({
      changed: true,
      kind: 'regular_tournament',
      stageOverrides: [{ phase: 'final', periods: [
        { durationMinutes: 10, label: '전반' },
        { durationMinutes: 10, label: '후반' },
      ] }],
    });
    expect(fixture.tournament.competitionConfigVersionId).toBe(fixture.baseConfig.id);
    expect(fixture.stagePeriodSettings).toHaveLength(1);
    expect(fixture.stagePeriodSettings[0].competitionConfig).toMatchObject({
      events: fixture.baseConfig.events,
      lineup: fixture.baseConfig.lineup,
      result: fixture.baseConfig.result,
      tieBreak: fixture.baseConfig.tieBreak,
      visibility: fixture.baseConfig.visibility,
    });

    const inherited = await fixture.tournamentService.update(periodsActor, fixture.tournament.id, {
      expectedVersion: saved.expectedVersion,
      phase: 'final',
      inheritDefault: true,
    });
    expect(inherited).toMatchObject({ changed: true, stageOverrides: [] });
    expect(fixture.stagePeriodSettings).toHaveLength(0);
    await fixture.module.close();
  });

  it('applies extra time and shoot-out kicks to stage overrides too, keeping their own minutes', async () => {
    const fixture = await teamMatchPeriodsFixture();
    const staged = await fixture.tournamentService.update(periodsActor, fixture.tournament.id, {
      expectedVersion: fixture.tournament.updatedAt.toISOString(),
      phase: 'final',
      periods: [{ durationMinutes: 10 }, { durationMinutes: 10 }],
    });

    const saved = await fixture.tournamentService.update(periodsActor, fixture.tournament.id, {
      expectedVersion: staged.expectedVersion,
      periods: [{ durationMinutes: 20 }, { durationMinutes: 20 }],
      decider: { extraTimeMinutes: [5, 5], shootoutKicks: 5 },
    });

    // 화면의 경기 시간은 정규 피리어드만, 연장·승부차기는 decider 로 내려간다.
    expect(saved).toMatchObject({ decider: { extraTimeMinutes: [5, 5], shootoutKicks: 5 } });
    expect(saved.periods).toHaveLength(2);
    const stageWrite = fixture.prisma.v1TournamentStagePeriodSetting.update.mock.calls.at(-1)![0];
    expect(stageWrite.data.periods).toEqual([
      expect.objectContaining({ durationMinutes: 10, extraTime: false }),
      expect.objectContaining({ durationMinutes: 10, extraTime: false }),
      expect.objectContaining({ label: '연장 전반', extraTime: true }),
      expect.objectContaining({ label: '연장 후반', extraTime: true }),
    ]);
    expect(fixture.configs.get(stageWrite.data.competitionConfigVersionId)!.result).toMatchObject({ penaltyShootout: { initialKicks: 5 } });
    await fixture.module.close();
  });

  it('locks a league\'s shoot-out points once a match was decided by shoot-out', async () => {
    const fixture = await teamMatchPeriodsFixture();
    fixture.tournament.kind = V1CompetitionKind.regular_league;
    Object.assign(fixture.prisma.v1TeamMatch, { count: jest.fn().mockResolvedValue(0) });
    const shootout = { state: 'SUBMITTED', score: { home: 1, away: 1, penalties: { home: 3, away: 2 } } };
    fixture.prisma.v1TeamMatch.findMany.mockResolvedValue([{ game: { currentOfficialRevision: null, resultRevisions: [shootout] } }]);
    const save = (shootoutWinPoints: 2 | 3) => fixture.tournamentService.update(periodsActor, fixture.tournament.id, {
      expectedVersion: fixture.tournament.updatedAt.toISOString(),
      periods: [{ durationMinutes: 20 }, { durationMinutes: 20 }],
      decider: { extraTimeMinutes: [], shootoutKicks: 3, decideDraws: true, shootoutWinPoints },
    });

    await expect(save(3)).rejects.toMatchObject({ response: { code: 'LEAGUE_SHOOTOUT_POINTS_LOCKED' } });
    // 승점이 그대로면 다른 설정은 저장된다.
    await expect(save(2)).resolves.toMatchObject({ changed: true });
    await expect(fixture.tournamentService.get(periodsActor, fixture.tournament.id))
      .resolves.toMatchObject({ decider: { shootoutPointsLocked: true } });

    // 무효 처리한 결과는 순위에 없으니 잠그지 않는다.
    fixture.prisma.v1TeamMatch.findMany.mockResolvedValue([{ game: { currentOfficialRevision: { ...shootout, state: 'VOID' }, resultRevisions: [shootout] } }]);
    await expect(save(3)).resolves.toMatchObject({ decider: { shootoutWinPoints: 3 } });
    await fixture.module.close();
  });

  it('rejects stage overrides for a regular league', async () => {
    const fixture = await teamMatchPeriodsFixture();
    fixture.tournament.kind = V1CompetitionKind.regular_league;
    await expect(fixture.tournamentService.update(periodsActor, fixture.tournament.id, {
      expectedVersion: fixture.tournament.updatedAt.toISOString(),
      phase: 'group',
      periods: [{ durationMinutes: 15 }],
    })).rejects.toMatchObject({ response: { code: 'TOURNAMENT_STAGE_PERIODS_UNSUPPORTED' } });
    await fixture.module.close();
  });
});
