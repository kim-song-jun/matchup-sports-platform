import 'reflect-metadata';
import { validate } from 'class-validator';
import { IsTimestampWithOffset } from './timestamp-with-offset';

class Probe {
  @IsTimestampWithOffset()
  at!: string;
}

const errorsFor = async (at: unknown) => validate(Object.assign(new Probe(), { at }));

describe('IsTimestampWithOffset', () => {
  it.each(['2026-12-21T09:00:00+09:00', '2026-12-21T00:00Z', '2026-12-21T00:00:00.123456789-05:30'])('accepts %s', async (at) => {
    await expect(errorsFor(at)).resolves.toEqual([]);
  });

  it.each(['2026-W01', '20261221', '2026-12-21', '2026-12-21T09:00:00', '2026-02-30T00:00:00Z', '2026-12-21 09:00:00Z', 20261221, null])('rejects %p', async (at) => {
    await expect(errorsFor(at)).resolves.toHaveLength(1);
  });
});
