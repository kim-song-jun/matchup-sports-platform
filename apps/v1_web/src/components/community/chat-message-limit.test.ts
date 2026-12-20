import { describe, expect, it } from 'vitest';
import { CHAT_MESSAGE_MAX_LENGTH, chatMessageLength } from './chat-message-limit';

describe('chatMessageLength', () => {
  it('counts the trimmed text, so spaces around the message do not count against the limit', () => {
    expect(chatMessageLength('  안녕  ')).toBe(2);
    expect(chatMessageLength('   ')).toBe(0);
  });

  it('counts an emoji once, as the API does, not as two UTF-16 units', () => {
    expect('😀'.length).toBe(2);
    expect(chatMessageLength('😀'.repeat(CHAT_MESSAGE_MAX_LENGTH))).toBe(CHAT_MESSAGE_MAX_LENGTH);
    expect(chatMessageLength('😀'.repeat(CHAT_MESSAGE_MAX_LENGTH + 1))).toBe(CHAT_MESSAGE_MAX_LENGTH + 1);
  });

  it('counts a character with a variation selector (❤️) once, like the API validator', () => {
    // class-validator maxLength(…, 2000) accepts '❤️' x 1001 (2002 UTF-16 units) and rejects '😀' x 2001.
    expect('❤️'.length).toBe(2);
    expect(chatMessageLength('❤️'.repeat(1001))).toBe(1001);
    expect(chatMessageLength('☺\uFE0E')).toBe(1);
    expect(chatMessageLength('😀\uFE0F')).toBe(1);
  });
});
