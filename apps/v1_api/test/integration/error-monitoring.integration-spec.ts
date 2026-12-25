import { PrismaClient } from '@prisma/client';

describe('error monitoring storage', () => {
  const db = new PrismaClient();
  afterAll(() => db.$disconnect());

  it('preserves the newest 16 request IDs and counts concurrent 5xx occurrences in their event minute', async () => {
    const now = new Date();
    const fingerprint = 'qa-concurrent-error';
    const windowBucket = new Date(Math.floor(now.getTime() / 3_600_000) * 3_600_000);
    const record = (index: number) => {
      const requestSamples = [{ id: 'qa-' + index, at: now.toISOString() }];
      return db.v1ErrorLog.upsert({
        where: { fingerprint_windowBucket: { fingerprint, windowBucket } },
        create: {
          fingerprint, windowBucket, source: 'server', level: 'error', statusCode: 500,
          message: 'QA', requestSamples, firstSeenAt: now, lastSeenAt: now,
          releaseSha: 'first', latestReleaseSha: 'first',
        },
        update: { occurrenceCount: { increment: 1 }, requestSamples, latestReleaseSha: 'second', lastSeenAt: now },
      });
    };
    const first = await record(0);
    await Promise.all(Array.from({ length: 20 }, (_, i) => record(i + 1)));
    const stored = await db.v1ErrorLog.findUniqueOrThrow({ where: { id: first.id } });
    expect(stored.requestSamples).toHaveLength(16);
    expect(stored.minuteCounts).toEqual({ [Math.floor(now.getTime() / 60_000)]: 21 });
    expect(stored).toMatchObject({ occurrenceCount: 21, releaseSha: 'first', latestReleaseSha: 'second' });
    expect(await db.v1ErrorLog.count({
      where: { id: first.id, requestSamples: { array_contains: [{ id: 'qa-0' }] } },
    })).toBe(0);
  });
});
