import { serverTextLength } from './server-text-length';

/**
 * Character limits of the match / team-match create forms. Each value mirrors the `@MaxLength` of the
 * same field in apps/v1_api (`mutate-match.dto.ts`, `mutate-team-match.dto.ts`); create-form-limits.test.ts
 * fails when the two drift apart.
 */
export const MATCH_TEXT_LIMITS = {
  title: 80,
  description: 2000,
  rulesText: 2000,
  costNote: 200,
} as const;

export const TEAM_MATCH_TEXT_LIMITS = {
  title: 100,
  description: 2000,
} as const;

/** What the API measures for a submitted text field: the trimmed value, counted like class-validator MaxLength. */
export function submittedTextLength(value: string): number {
  return serverTextLength(value.trim());
}
