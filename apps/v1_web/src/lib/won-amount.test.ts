import { describe, expect, it } from 'vitest';
import { isWonAmount, sanitizeWonInput, wonFromInput } from './won-amount';

describe('sanitizeWonInput', () => {
  it.each([
    ['', ''],
    ['0', '0'],
    ['05', '5'],
    ['000', '0'],
    ['50000', '50000'],
    ['1,000', '1000'],
    ['1,000원', '1000'],
    ['₩ 50,000', '50000'],
    ['1 000', '1000'],
    ['\u00a05000\u00a0', '5000'],
    ['원', ''],
  ])('accepts %j as %j', (raw, expected) => {
    expect(sanitizeWonInput(raw)).toBe(expected);
  });

  it.each(['-5000', '₩-5000', '+5', '1.5', '1e3', '만원', '９９'])('rejects %j so a sign, decimal or letter never lands in the field', (raw) => {
    expect(sanitizeWonInput(raw)).toBeNull();
  });

  it('rejects a number too large to hold exactly', () => {
    expect(sanitizeWonInput('9'.repeat(20))).toBeNull();
  });
});

describe('wonFromInput', () => {
  it('reads an empty field as null, not 0 won', () => {
    expect(wonFromInput('')).toBeNull();
    expect(wonFromInput('7000')).toBe(7000);
  });
});

describe('isWonAmount', () => {
  it.each([0, 1, 50000])('accepts %d', (value) => expect(isWonAmount(value)).toBe(true));
  it.each([-1, -5000, 1.5, Number.NaN, Number.POSITIVE_INFINITY])('rejects %d', (value) => expect(isWonAmount(value)).toBe(false));
});
