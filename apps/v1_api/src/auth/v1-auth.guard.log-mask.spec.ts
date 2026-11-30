import { Logger } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service';
import { V1AuthGuard } from './v1-auth.guard';

describe('V1AuthGuard unauthenticated diagnostics', () => {
  const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

  afterEach(() => warn.mockClear());
  afterAll(() => warn.mockRestore());

  function contextFor(originalUrl: string) {
    const request = { originalUrl, url: originalUrl, method: 'POST', headers: {}, header: () => undefined };
    return { switchToHttp: () => ({ getRequest: () => request }) } as never;
  }

  async function logLineFor(url: string): Promise<string> {
    await expect(new V1AuthGuard({} as PrismaService).canActivate(contextFor(url))).rejects.toThrow();
    return String(warn.mock.calls[0][0]);
  }

  it('does not write the invite token of a signed-out join attempt to the log', async () => {
    const line = await logLineFor('/api/v1/team-invite-links/FAKEINVITETOKEN-abc_123/join-applications');

    expect(line).toContain('path=/api/v1/team-invite-links/[redacted]/join-applications ');
    expect(line).not.toContain('FAKEINVITETOKEN');
  });

  it('keeps the path of an ordinary route and drops its query string', async () => {
    const line = await logLineFor('/api/v1/teams/11111111-2222-3333-4444-555555555555/join?email=a@example.com');

    expect(line).toContain('path=/api/v1/teams/11111111-2222-3333-4444-555555555555/join ');
    expect(line).not.toContain('a@example.com');
  });
});
