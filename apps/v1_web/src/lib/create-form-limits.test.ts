import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MATCH_TEXT_LIMITS, TEAM_MATCH_TEXT_LIMITS } from './create-form-limits';

/** `@MaxLength(n)` of each property of the first DTO declaration that has it. */
function dtoMaxLengths(relativePath: string): Map<string, number> {
  const source = readFileSync(resolve(process.cwd(), '../v1_api/src', relativePath), 'utf8');
  const limits = new Map<string, number>();
  for (const [, length, property] of source.matchAll(/@MaxLength\((\d+)\)\s*\n\s*(\w+)[?!]?:/g)) {
    if (!limits.has(property)) limits.set(property, Number(length));
  }
  return limits;
}

describe('create form limits follow the server DTOs', () => {
  it('match fields', () => {
    const dto = dtoMaxLengths('matches/dto/mutate-match.dto.ts');
    expect(MATCH_TEXT_LIMITS).toEqual({
      title: dto.get('title'),
      description: dto.get('description'),
      rulesText: dto.get('rulesText'),
      costNote: dto.get('costNote'),
    });
  });

  it('team match fields', () => {
    const dto = dtoMaxLengths('team-matches/dto/mutate-team-match.dto.ts');
    expect(TEAM_MATCH_TEXT_LIMITS).toEqual({
      title: dto.get('title'),
      description: dto.get('description'),
    });
  });
});
