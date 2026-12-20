/** Mirrors `SendChatMessageDto.content` `@MaxLength(2000)` in the API. */
export const CHAT_MESSAGE_MAX_LENGTH = 2000;
/** The remaining-characters counter appears from this length. */
export const CHAT_MESSAGE_COUNTER_FROM = 1800;

/** Length as the server counts it: the trimmed text that is sent, one per code point (an emoji is 1, not 2). */
export function chatMessageLength(draft: string): number {
  return Array.from(draft.trim()).length;
}
