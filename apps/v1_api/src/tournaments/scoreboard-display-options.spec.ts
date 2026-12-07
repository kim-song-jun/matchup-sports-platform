import 'reflect-metadata';
import { createGlobalValidationPipe } from '../common/global-validation-pipe';
import {
  DEFAULT_SCOREBOARD_DISPLAY_OPTIONS,
  normalizeScoreboardDisplayOptions,
  SCOREBOARD_DISPLAY_OPTION_KEYS,
  ScoreboardDisplayOptionsDto,
} from './scoreboard-display-options';

const parse = (input: unknown) =>
  createGlobalValidationPipe().transform(input, { type: 'body', metatype: ScoreboardDisplayOptionsDto });

describe('normalizeScoreboardDisplayOptions', () => {
  it('returns null for null, undefined, and non-object inputs', () => {
    expect(normalizeScoreboardDisplayOptions(null)).toBeNull();
    expect(normalizeScoreboardDisplayOptions(undefined)).toBeNull();
    expect(normalizeScoreboardDisplayOptions([])).toBeNull();
    expect(normalizeScoreboardDisplayOptions('standing')).toBeNull();
    expect(normalizeScoreboardDisplayOptions(123)).toBeNull();
    expect(normalizeScoreboardDisplayOptions(true)).toBeNull();
  });

  it('fills omitted valid keys with true and preserves explicit booleans', () => {
    expect(normalizeScoreboardDisplayOptions({})).toEqual(DEFAULT_SCOREBOARD_DISPLAY_OPTIONS);
    expect(normalizeScoreboardDisplayOptions({ standing: false, cards: false })).toEqual({
      standing: false,
      fouls: true,
      cards: false,
      scorers: true,
      clock: true,
    });
  });

  it('strips unknown keys and ignores non-boolean values by defaulting to true', () => {
    expect(
      normalizeScoreboardDisplayOptions({
        standing: false,
        fouls: 'false',
        cards: 0,
        scorers: null,
        clock: false,
        unknownKey: false,
      }),
    ).toEqual({
      standing: false,
      fouls: true,
      cards: true,
      scorers: true,
      clock: false,
    });
  });

  it('keeps the canonical 5 keys in order', () => {
    expect(Object.keys(DEFAULT_SCOREBOARD_DISPLAY_OPTIONS)).toEqual([...SCOREBOARD_DISPLAY_OPTION_KEYS]);
  });
});

describe('ScoreboardDisplayOptionsDto through GlobalValidationPipe', () => {
  it('accepts empty, partial, and full boolean maps', async () => {
    await expect(parse({})).resolves.toEqual({});
    await expect(parse({ standing: false, clock: true })).resolves.toMatchObject({
      standing: false,
      clock: true,
    });
    await expect(
      parse({ standing: false, fouls: false, cards: true, scorers: false, clock: true }),
    ).resolves.toMatchObject({
      standing: false,
      fouls: false,
      cards: true,
      scorers: false,
      clock: true,
    });
  });

  it('rejects unknown keys via forbidNonWhitelisted', async () => {
    await expect(parse({ standing: true, unknownFlag: true })).rejects.toMatchObject({
      status: 400,
      response: { code: 'VALIDATION_ERROR' },
    });
  });

  it.each(['true', 'false', 'on', 0, 1, null, {}, []])(
    'rejects non-boolean value %p without implicit coercion',
    async (badValue) => {
      for (const key of SCOREBOARD_DISPLAY_OPTION_KEYS) {
        await expect(parse({ [key]: badValue })).rejects.toMatchObject({
          status: 400,
          response: {
            code: 'VALIDATION_ERROR',
            details: expect.arrayContaining([expect.objectContaining({ field: key })]),
          },
        });
      }
    },
  );
});
