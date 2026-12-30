import { competitionConfigContentHash } from '../tournaments/competition-config/competition-config';
import { FOOTBALL_V1_CONFIG } from '../tournaments/competition-config/competition-config.presets';
import { resolveTeamMatchCompetitionConfig } from './resolve-team-match-competition-config';

describe('resolveTeamMatchCompetitionConfig', () => {
  function tx(rows: Array<{ id: string } | null>) {
    const findFirst = jest.fn();
    for (const row of rows) findFirst.mockResolvedValueOnce(row);
    return {
      v1Sport: { findFirst: jest.fn().mockResolvedValue({ code: 'football' }) },
      v1CompetitionConfigVersion: { findFirst },
    };
  }

  it('대회에서 쌓은 최신 버전이 아니라 기본 규칙과 내용이 같은 버전을 고른다', async () => {
    const client = tx([{ id: 'canonical' }]);
    await expect(resolveTeamMatchCompetitionConfig(client as never, 'sport-1')).resolves.toEqual({ id: 'canonical' });
    expect(client.v1CompetitionConfigVersion.findFirst).toHaveBeenCalledTimes(1);
    expect(client.v1CompetitionConfigVersion.findFirst.mock.calls[0][0].where).toEqual({
      sportCode: 'football',
      name: 'football-v1',
      status: 'ACTIVE',
      contentHash: competitionConfigContentHash(FOOTBALL_V1_CONFIG),
    });
  });

  it('기본 규칙 행이 아직 없으면 최신 버전으로 잇는다', async () => {
    const client = tx([null, { id: 'latest' }]);
    await expect(resolveTeamMatchCompetitionConfig(client as never, 'sport-1')).resolves.toEqual({ id: 'latest' });
    expect(client.v1CompetitionConfigVersion.findFirst.mock.calls[1][0].orderBy).toEqual({ version: 'desc' });
  });
});
