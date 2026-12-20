/** A won amount a user may enter: a non-negative safe integer. */
export function isWonAmount(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

/**
 * Normalizes what a user typed or pasted into an amount field: thousands commas are dropped and leading
 * zeros trimmed. Returns null when the text is not a non-negative integer, so the caller can ignore the edit.
 * '' is valid (the field may be empty).
 */
export function sanitizeWonInput(raw: string): string | null {
  const digits = raw.replace(/,/g, '');
  if (!/^\d*$/.test(digits)) return null;
  const trimmed = digits.replace(/^0+(?=\d)/, '');
  return trimmed === '' || isWonAmount(Number(trimmed)) ? trimmed : null;
}

/** An empty field means 0 won. */
export function wonFromInput(text: string): number {
  return text === '' ? 0 : Number(text);
}
