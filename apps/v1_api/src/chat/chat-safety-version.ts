import { randomBytes } from 'node:crypto';
import { proofDigest } from '../verification/proof-token';

export type ChatBlockRow = { blockerUserId: string; blockedUserId: string; createdAt: Date };

/**
 * The `safetyVersion` of a messages page: a digest of every block involving the viewer (who blocked whom, when), so
 * any block or unblock changes it. Keyed and per viewer, because the set includes blocks against the viewer — it must
 * not tell them how many people blocked them, or when.
 */
export function chatSafetyVersion(userId: string, blocks: ChatBlockRow[]): string {
  const rows = blocks
    .map((block) => `${block.blockerUserId}>${block.blockedUserId}@${block.createdAt.getTime()}`)
    .sort();
  return proofDigest('chat-safety-version', `${userId}|${rows.join(',')}`).slice(0, 22);
}

/** A version no read ever produced: the blocks kept changing while the page was read, so a client holding pages resets. */
export function unsettledChatSafetyVersion(): string {
  return randomBytes(16).toString('base64url').slice(0, 22);
}
