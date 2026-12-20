import { serverTextLength } from './server-text-length';

/** Cuts text to what the API's MaxLength accepts. Walks code points so a surrogate pair is never split. */
export function clampServerText(value: string, max: number): string {
  if (serverTextLength(value) <= max) return value;
  let kept = '';
  for (const character of value) {
    if (serverTextLength(kept + character) > max) break;
    kept += character;
  }
  return kept;
}
