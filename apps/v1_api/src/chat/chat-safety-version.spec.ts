import { chatSafetyVersion, type ChatBlockRow } from './chat-safety-version';

const savedSessionSecret = process.env.V1_SESSION_SECRET;
beforeAll(() => {
  process.env.V1_SESSION_SECRET = 'x'.repeat(48);
});
afterAll(() => {
  if (savedSessionSecret === undefined) delete process.env.V1_SESSION_SECRET;
  else process.env.V1_SESSION_SECRET = savedSessionSecret;
});

describe('chatSafetyVersion', () => {
  const viewer = 'viewer-0000';
  const at = new Date('2026-12-21T03:04:05.678Z');
  const block = (blockerUserId: string, blockedUserId: string, createdAt = at): ChatBlockRow => ({ blockerUserId, blockedUserId, createdAt });
  const blocks = [block(viewer, 'mine-1'), block('other-1', viewer), block('other-2', viewer, new Date(at.getTime() - 1))];

  it('carries no count, time or user id of the blocks', () => {
    const version = chatSafetyVersion(viewer, blocks);
    expect(version).toMatch(/^[A-Za-z0-9_-]{22}$/);
    for (const part of ['3', String(at.getTime()), 'other-1', 'mine-1']) expect(version).not.toContain(part);
  });

  it('changes on any block or unblock, ignores row order, and differs per viewer', () => {
    const version = chatSafetyVersion(viewer, blocks);
    expect(chatSafetyVersion(viewer, [...blocks].reverse())).toBe(version);
    expect(chatSafetyVersion(viewer, blocks.slice(1))).not.toBe(version);
    expect(chatSafetyVersion(viewer, [...blocks, block('other-3', viewer, new Date(0))])).not.toBe(version);
    expect(chatSafetyVersion('viewer-0001', blocks)).not.toBe(version);
  });

  it('tells apart an unblock and a new block made in the same millisecond, which keep the count and the newest time', () => {
    const before = [block('other-1', viewer), block('other-2', viewer)];
    const after = [block('other-1', viewer), block('other-3', viewer)];
    expect(chatSafetyVersion(viewer, after)).not.toBe(chatSafetyVersion(viewer, before));
  });

  it('depends on the server secret, so a viewer cannot compute it', () => {
    const version = chatSafetyVersion(viewer, blocks);
    process.env.V1_SESSION_SECRET = 'y'.repeat(48);
    try {
      expect(chatSafetyVersion(viewer, blocks)).not.toBe(version);
    } finally {
      process.env.V1_SESSION_SECRET = 'x'.repeat(48);
    }
  });
});
