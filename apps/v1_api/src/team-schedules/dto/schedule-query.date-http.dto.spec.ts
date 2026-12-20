import 'reflect-metadata';
import { createGlobalValidationPipe } from '../../common/global-validation-pipe';
import { MyScheduleQueryDto } from './my-schedule-query.dto';
import { ScheduleListQueryDto } from './team-schedule.dto';

describe.each([
  { name: 'my schedule', metatype: MyScheduleQueryDto },
  { name: 'team schedule list', metatype: ScheduleListQueryDto },
])('$name from/to over the real query pipe', ({ metatype }) => {
  const pipe = createGlobalValidationPipe();

  it.each([
    '2026-12-21T00:00:00Z',
    '2026-12-21T09:00:00+09:00',
    '2026-12-20T15:00:00.000Z',
    '2026-12-21T09:00-05:00',
  ])('accepts the timestamp with an offset %s', async (value) => {
    await expect(pipe.transform({ from: value, to: value }, { type: 'query', metatype })).resolves.toMatchObject({ from: value, to: value });
  });

  // Each of these used to pass IsDateString and reach Prisma as an Invalid Date (500) or be read in the server's zone.
  it.each(['2026-W01', '20261221', '2026-12-21', '2026-12-21T09:00:00', '2026-02-30T00:00:00Z', 'tomorrow'])('rejects %s with a 400', async (value) => {
    await expect(pipe.transform({ from: value }, { type: 'query', metatype })).rejects.toMatchObject({ status: 400 });
    await expect(pipe.transform({ to: value }, { type: 'query', metatype })).rejects.toMatchObject({ status: 400 });
  });
});
