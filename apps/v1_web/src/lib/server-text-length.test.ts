import { describe, expect, it } from 'vitest';
import { serverTextLength } from './server-text-length';

describe('serverTextLength', () => {
  it('counts a surrogate pair once, like class-validator MaxLength', () => {
    expect('😀'.repeat(80).length).toBe(160);
    expect(serverTextLength('😀'.repeat(80))).toBe(80);
  });

  it('counts a character plus its emoji presentation selector once', () => {
    expect('❤️'.repeat(80).length).toBe(160);
    expect(serverTextLength('❤️'.repeat(80))).toBe(80);
  });

  it('leaves plain text alone', () => {
    expect(serverTextLength('')).toBe(0);
    expect(serverTextLength('주말 풋살 abc')).toBe(9);
    expect(serverTextLength('줄\n바꿈')).toBe(4);
  });

  it('counts a lone surrogate as the one unit it is', () => {
    expect(serverTextLength('\uD83D')).toBe(1);
  });
});
