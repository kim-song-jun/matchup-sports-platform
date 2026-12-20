import { applyDecorators } from '@nestjs/common';
import { IsISO8601, Matches } from 'class-validator';

/** A bare date, week date or timestamp without an offset would be read in the server's zone, so the client must state the offset. */
export const TIMESTAMP_WITH_OFFSET = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/;

const MESSAGE = '$property must be an ISO 8601 timestamp with a UTC offset, e.g. 2026-12-21T09:00:00+09:00';

/** A real calendar instant with an explicit offset; `IsDateString` alone also lets week dates and `20261221` through to an Invalid Date. */
export function IsTimestampWithOffset(): PropertyDecorator {
  return applyDecorators(IsISO8601({ strict: true }), Matches(TIMESTAMP_WITH_OFFSET, { message: MESSAGE }));
}
