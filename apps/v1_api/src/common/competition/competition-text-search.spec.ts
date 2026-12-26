import { competitionTextSearchSql, competitionTextSearchWhere } from './competition-text-search';

const sqlValues = (text: string) => competitionTextSearchSql(text).values;

describe('competition text search', () => {
  it.each([
    ['%', '\\%'],
    ['_', '\\_'],
    ['\\', '\\\\'],
  ])('takes %s literally in both the SQL and the Prisma shape', (word, escaped) => {
    expect(new Set(sqlValues(word))).toEqual(new Set([`%${escaped}%`]));
    const [{ OR }] = competitionTextSearchWhere(word);
    expect(OR).toContainEqual({ title: { contains: escaped, mode: 'insensitive' } });
    expect(OR).toContainEqual({ region: { parent: { name: { contains: escaped, mode: 'insensitive' } } } });
  });

  it('asks for every word separately', () => {
    expect(competitionTextSearchWhere(' 경기   수원 ')).toHaveLength(2);
    expect(new Set(sqlValues('경기 수원'))).toEqual(new Set(['%경기%', '%수원%']));
    expect(competitionTextSearchSql('경기 수원').sql).toMatch(/\)\)\) AND \(t\.title ILIKE/);
  });

  it('stops at five words', () => {
    expect(competitionTextSearchWhere('1 2 3 4 5 6 7')).toHaveLength(5);
    expect(sqlValues('1 2 3 4 5 6 7')).not.toContain('%6%');
  });

  it.each([
    ['경기도', '경기'],
    ['서울특별시', '서울'],
    ['서울시', '서울'],
  ])('lets %s match addresses and regions written as %s', (word, short) => {
    expect(sqlValues(word)).toEqual(expect.arrayContaining([`${short} %`, short]));
    const [{ OR }] = competitionTextSearchWhere(word);
    expect(OR).toContainEqual({ venueAddress: { startsWith: `${short} `, mode: 'insensitive' } });
    expect(OR).toContainEqual({ region: { parent: { name: short } } });
  });

  it.each(['경기', '광주시', '수원'])('adds no province condition for %s', (word) => {
    expect(new Set(sqlValues(word))).toEqual(new Set([`%${word}%`]));
    expect(competitionTextSearchWhere(word)[0].OR).toHaveLength(6);
  });
});
