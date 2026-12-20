import { serverTextLength } from '@/lib/server-text-length';

/** Mirrors `SendChatMessageDto.content` `@MaxLength(2000)` in the API. */
export const CHAT_MESSAGE_MAX_LENGTH = 2000;
/** The remaining-characters counter appears from this length. */
export const CHAT_MESSAGE_COUNTER_FROM = 1800;

/** Length of the trimmed text that is sent, counted as the API counts it. */
export function chatMessageLength(draft: string): number {
  return serverTextLength(draft.trim());
}
