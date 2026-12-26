import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ListLeagueMatchesQueryDto } from './dto/league-match.dto';
import { LeagueMatchPublicService } from './league-match-public.service';

function makeService() {
  const findMany = jest.fn().mockResolvedValue([]);
  const service = new LeagueMatchPublicService({ v1Tournament: { findMany } } as never);
  return { service, findMany };
}

const wheres = (findMany: jest.Mock) => findMany.mock.calls.map(([arg]) => arg.where);

describe('GET /league-matches?query= (public list)', () => {
  it('matches names, venue, address and region case-insensitively in every state group', async () => {
    const { service, findMany } = makeService();
    await service.list({ query: '  Futsal ' } as ListLeagueMatchesQueryDto);

    expect(findMany).toHaveBeenCalled();
    for (const where of wheres(findMany)) {
      expect(where.AND).toEqual([{ OR: [
        { title: { contains: 'Futsal', mode: 'insensitive' } },
        { series: { title: { contains: 'Futsal', mode: 'insensitive' } } },
        { venue: { contains: 'Futsal', mode: 'insensitive' } },
        { venueAddress: { contains: 'Futsal', mode: 'insensitive' } },
        { region: { name: { contains: 'Futsal', mode: 'insensitive' } } },
        { region: { parent: { name: { contains: 'Futsal', mode: 'insensitive' } } } },
      ] }]);
    }
  });

  it('keeps the visibility rules and the team filter next to the text filter', async () => {
    const { service, findMany } = makeService();
    await service.list({ query: '리그', teamId: 'team-1', sportId: 'sport-1' } as ListLeagueMatchesQueryDto);

    for (const where of wheres(findMany)) {
      expect(where).toMatchObject({
        kind: 'regular_league',
        deletedAt: null,
        isPublic: true,
        sportId: 'sport-1',
        registrations: { some: { teamId: 'team-1', status: 'confirmed' } },
      });
      expect(where.AND).toEqual([
        { OR: expect.arrayContaining([{ title: { contains: '리그', mode: 'insensitive' } }]) },
        { status: { notIn: ['draft', 'open'] } },
        { status: { not: 'cancelled' } },
      ]);
    }
  });

  it.each([undefined, '', '   '])('adds no text filter for %j', async (query) => {
    const { service, findMany } = makeService();
    await service.list({ query } as ListLeagueMatchesQueryDto);

    expect(findMany).toHaveBeenCalled();
    for (const where of wheres(findMany)) expect(where).not.toHaveProperty('AND');
  });
});

describe('ListLeagueMatchesQueryDto query', () => {
  const errorsFor = (query: unknown) => validate(plainToInstance(ListLeagueMatchesQueryDto, { query }));

  it('accepts up to 50 characters like the match and team lists', async () => {
    expect(await errorsFor('가'.repeat(50))).toHaveLength(0);
  });

  it.each([['가'.repeat(51)], [42], [{}]])('rejects %p', async (query) => {
    const errors = await errorsFor(query);
    expect(errors.map((error) => error.property)).toEqual(['query']);
  });
});
