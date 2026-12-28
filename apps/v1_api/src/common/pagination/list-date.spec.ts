import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { MatchesQueryDto } from '../../matches/dto/matches-query.dto';
import { TeamMatchesQueryDto } from '../../team-matches/dto/team-matches-query.dto';
import { startsOnWhere } from './list-facets';

describe('목록 date 필터', () => {
  it('KST 하루(전날 15:00Z ~ 당일 15:00Z)로 바꾼다', () => {
    expect(startsOnWhere('2026-12-29')).toEqual({
      startAt: { gte: new Date('2026-12-28T15:00:00.000Z'), lt: new Date('2026-12-29T15:00:00.000Z') },
    });
  });

  it('fromHour 는 그 날의 KST 시각부터로 좁힌다', () => {
    expect(startsOnWhere('2026-12-29', 20).startAt.gte).toEqual(new Date('2026-12-29T11:00:00.000Z'));
  });

  it.each([MatchesQueryDto, TeamMatchesQueryDto])('%p 는 날짜 형식이 아니면 거절한다', (Dto) => {
    const errors = (date: string) => validateSync(plainToInstance(Dto as typeof MatchesQueryDto, { date }));
    expect(errors('2026-12-29')).toHaveLength(0);
    for (const bad of ['2026-02-30', '2026-12-29T00:00:00Z', 'today']) expect(errors(bad)).not.toHaveLength(0);
  });
});
