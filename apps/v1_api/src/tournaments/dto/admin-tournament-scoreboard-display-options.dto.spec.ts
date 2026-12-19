import 'reflect-metadata';
import { createGlobalValidationPipe } from '../../common/global-validation-pipe';
import { CreateTournamentDto, UpdateTournamentDto } from './admin-tournament.dto';

const VALID_CREATE = {
  sportId: 'd8168000-0000-4000-8000-000000000001',
  title: '전광판 설정 테스트 대회',
  teamCount: 8,
};

const VALID_UPDATE = {
  expectedVersion: '2026-12-07T00:00:00.000Z',
};

const pipe = createGlobalValidationPipe();

describe.each([
  ['CreateTournamentDto', CreateTournamentDto, VALID_CREATE],
  ['UpdateTournamentDto', UpdateTournamentDto, VALID_UPDATE],
] as const)('%s scoreboardDisplayOptions through GlobalValidationPipe', (_name, Dto, base) => {
  const parse = (extra: Record<string, unknown>) =>
    pipe.transform({ ...base, ...extra }, { type: 'body', metatype: Dto });

  it('accepts omitted scoreboardDisplayOptions', async () => {
    const parsed = (await parse({})) as { scoreboardDisplayOptions?: unknown };
    expect(parsed.scoreboardDisplayOptions).toBeUndefined();
  });

  it('accepts explicit null (unrestricted default)', async () => {
    const parsed = (await parse({ scoreboardDisplayOptions: null })) as { scoreboardDisplayOptions?: unknown };
    expect(parsed.scoreboardDisplayOptions).toBeNull();
  });

  it('accepts partial and full boolean option objects', async () => {
    await expect(parse({ scoreboardDisplayOptions: { standing: false, fouls: true } })).resolves.toMatchObject({
      scoreboardDisplayOptions: { standing: false, fouls: true },
    });
    await expect(
      parse({
        scoreboardDisplayOptions: {
          standing: false,
          fouls: false,
          cards: true,
          scorers: true,
          clock: false,
        },
      }),
    ).resolves.toMatchObject({
      scoreboardDisplayOptions: {
        standing: false,
        fouls: false,
        cards: true,
        scorers: true,
        clock: false,
      },
    });
  });

  it('rejects unknown keys inside scoreboardDisplayOptions', async () => {
    await expect(
      parse({ scoreboardDisplayOptions: { standing: true, extra: false } }),
    ).rejects.toMatchObject({
      status: 400,
      response: { code: 'VALIDATION_ERROR' },
    });
  });

  it.each(['false', 'true', 0, 1, null, 'on'])(
    'rejects non-boolean nested value %p without implicit coercion',
    async (badValue) => {
      await expect(
        parse({ scoreboardDisplayOptions: { cards: badValue } }),
      ).rejects.toMatchObject({
        status: 400,
        response: { code: 'VALIDATION_ERROR' },
      });
    },
  );

  it.each([[], ['standing'], 'standing', 123, true, false])(
    'rejects non-object scoreboardDisplayOptions value %p',
    async (badRoot) => {
      await expect(parse({ scoreboardDisplayOptions: badRoot })).rejects.toMatchObject({
        status: 400,
        response: { code: 'VALIDATION_ERROR' },
      });
    },
  );
});
