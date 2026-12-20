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
  });
});
