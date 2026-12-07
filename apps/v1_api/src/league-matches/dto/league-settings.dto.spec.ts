import { createGlobalValidationPipe } from '../../common/global-validation-pipe';
import { UpdateLeagueSettingsDto } from './league-settings.dto';

const body = { expectedUpdatedAt: '2026-10-13T00:00:00Z', title: '  리그 이름  ', rulesText: '', regionId: 'district', startsOn: '2098-01-01T00:00:00+09:00', endsOn: '2098-12-31T00:00:00+09:00', registrationDeadlineAt: null, plannedFixtureCount: null };
const parse = (input: object) => createGlobalValidationPipe().transform(input, { type: 'body', metatype: UpdateLeagueSettingsDto });
describe('리그 수정 HTTP DTO', () => {
  it('전체 스냅샷의 빈 설명·null 마감을 허용하고 제목 공백을 제거한다', async () => {
    expect(await parse(body)).toMatchObject({ title: '리그 이름', rulesText: '', registrationDeadlineAt: null, plannedFixtureCount: null });
  });
  it('총 경기 수 1~500을 허용한다', async () => {
    expect(await parse({ ...body, plannedFixtureCount: 1 })).toMatchObject({ plannedFixtureCount: 1 });
    expect(await parse({ ...body, plannedFixtureCount: 500 })).toMatchObject({ plannedFixtureCount: 500 });
  });
  it.each(Object.keys(body).filter(key => key !== 'plannedFixtureCount'))('필수 %s 누락을 거절한다', async key => {
    const incomplete = { ...body } as Record<string, unknown>;
    delete incomplete[key];
    await expect(parse(incomplete)).rejects.toThrow();
  });
  it('이전 화면 호환을 위해 총 경기 수가 빠진 요청도 허용한다', async () => {
    const { plannedFixtureCount: _plannedFixtureCount, ...legacyBody } = body;
    await expect(parse(legacyBody)).resolves.toMatchObject({ title: '리그 이름' });
  });
  it.each([{ title: '   ' }, { title: null }, { rulesText: null }, { startsOn: 'wrong' }, { expectedUpdatedAt: 'wrong' }, { regionId: '' }, { registrationDeadlineAt: '' }, { plannedFixtureCount: 0 }, { plannedFixtureCount: 501 }, { plannedFixtureCount: '3' }, { teamCount: 8 }, { uiOnly: true }])('잘못된 필드/화면 전용 필드를 거절한다: %j', async changes => {
    await expect(parse({ ...body, ...changes })).rejects.toThrow();
  });
});

describe('UpdateLeagueSettingsDto team capacity through the HTTP validation pipe', () => {
  it('accepts an omitted team capacity without inventing a limit', async () => {
    const dto = await parse(body);

    expect(dto.maxTeams).toBeUndefined();
  });

  it('preserves explicit null for unlimited team capacity', async () => {
    await expect(parse({ ...body, maxTeams: null })).resolves.toMatchObject({ maxTeams: null });
  });

  it.each([1, 2, 21, 51, 2147483647])('accepts positive integer team capacity %p without a roster or template cap', async (maxTeams) => {
    await expect(parse({ ...body, maxTeams })).resolves.toMatchObject({ maxTeams });
  });

  it.each([0, -1, 1.5, '3', true, false, 2147483648])('rejects invalid team capacity %p without coercion', async (maxTeams) => {
    await expect(parse({ ...body, maxTeams })).rejects.toMatchObject({
      status: 400,
      response: {
        code: 'VALIDATION_ERROR',
        details: expect.arrayContaining([expect.objectContaining({ field: 'maxTeams' })]),
      },
    });
  });
});

describe('UpdateLeagueSettingsDto roster limits through the HTTP validation pipe', () => {
  it('leaves minPlayers and maxPlayers undefined when omitted', async () => {
    const dto = await parse(body);

    expect(dto.minPlayers).toBeUndefined();
    expect(dto.maxPlayers).toBeUndefined();
  });

  it('preserves explicit null for unlimited maxPlayers', async () => {
    await expect(parse({ ...body, minPlayers: 1, maxPlayers: null })).resolves.toMatchObject({
      minPlayers: 1,
      maxPlayers: null,
    });
  });

  it.each([1, 5, 50])('accepts valid integer roster bounds %p', async (count) => {
    await expect(parse({ ...body, minPlayers: count, maxPlayers: count })).resolves.toMatchObject({
      minPlayers: count,
      maxPlayers: count,
    });
  });

  it.each([0, -1, 51, 1.5, '5', true, null])('rejects invalid minPlayers %p', async (minPlayers) => {
    await expect(parse({ ...body, minPlayers })).rejects.toMatchObject({
      status: 400,
      response: {
        code: 'VALIDATION_ERROR',
        details: expect.arrayContaining([expect.objectContaining({ field: 'minPlayers' })]),
      },
    });
  });

  it.each([0, -1, 51, 1.5, '20', false])('rejects invalid maxPlayers %p', async (maxPlayers) => {
    await expect(parse({ ...body, maxPlayers })).rejects.toMatchObject({
      status: 400,
      response: {
        code: 'VALIDATION_ERROR',
        details: expect.arrayContaining([expect.objectContaining({ field: 'maxPlayers' })]),
      },
    });
  });
});

describe('UpdateLeagueSettingsDto scoreboardDisplayOptions through the HTTP validation pipe', () => {
  it('accepts omitted and explicit null scoreboardDisplayOptions', async () => {
    const omitted = await parse(body);
    expect(omitted.scoreboardDisplayOptions).toBeUndefined();
    await expect(parse({ ...body, scoreboardDisplayOptions: null })).resolves.toMatchObject({
      scoreboardDisplayOptions: null,
    });
  });

  it('accepts valid partial and full boolean option objects', async () => {
    await expect(
      parse({ ...body, scoreboardDisplayOptions: { standing: false, clock: false } }),
    ).resolves.toMatchObject({
      scoreboardDisplayOptions: { standing: false, clock: false },
    });
  });

  it('rejects unknown nested keys and non-boolean nested values without coercion', async () => {
    await expect(
      parse({ ...body, scoreboardDisplayOptions: { standing: true, unknownFlag: true } }),
    ).rejects.toMatchObject({ status: 400, response: { code: 'VALIDATION_ERROR' } });

    for (const badValue of ['false', 'true', 0, 1, null]) {
      await expect(
        parse({ ...body, scoreboardDisplayOptions: { fouls: badValue } }),
      ).rejects.toMatchObject({ status: 400, response: { code: 'VALIDATION_ERROR' } });
    }
  });

  it.each([[], 'standing', 123, true])('rejects non-object scoreboardDisplayOptions %p', async (badRoot) => {
    await expect(
      parse({ ...body, scoreboardDisplayOptions: badRoot }),
    ).rejects.toMatchObject({ status: 400, response: { code: 'VALIDATION_ERROR' } });
  });
});
