import { fireEvent, render, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { publicAssetPath } from '@/lib/assets';
import { TEAM_LOGO_PRESETS } from '@/lib/team-logo-presets';
import { resolveNextImageSrc } from '@/test/next-image';
import { TeamAvatar } from './team-avatar';

describe('TeamAvatar', () => {
  it.each(['sm', 'md', 'lg', 'xl'] as const)('uses a neutral team icon at %s without a team identity', (size) => {
    const { container } = render(<TeamAvatar name="팀" size={size} />);
    expect(container.querySelector('svg')).toHaveClass('lucide-users-round');
    expect(container.querySelector('svg rect')).toBeNull();
    expect(container.firstElementChild).toHaveStyle({ background: 'var(--grey150)' });
  });

  it.each([null, '', '   '])('treats %j as an absent logo', (logoUrl) => {
    const { container } = render(<TeamAvatar name="팀" logoUrl={logoUrl} />);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('svg')).toHaveClass('lucide-users-round');
  });

  it('uses the neutral icon when a team identity is unavailable', () => {
    const { container, rerender } = render(<TeamAvatar name="A팀" />);
    const original = container.innerHTML;
    rerender(<TeamAvatar name="B팀" />);
    expect(container.innerHTML).toBe(original);
  });

  it('shows the same bundled local emblem for a real team without a saved logo', () => {
    const { container: first } = render(<TeamAvatar teamId="team-stable-42" name="A팀" logoUrl={null} />);
    const { container: second } = render(<TeamAvatar teamId="team-stable-42" name="A팀 이름 변경" logoUrl={null} />);

    const firstImage = first.querySelector('img');
    const secondImage = second.querySelector('img');
    const firstSource = resolveNextImageSrc(firstImage);

    expect(firstSource).not.toBeNull();
    expect(TEAM_LOGO_PRESETS).toContain(firstSource);
    expect(resolveNextImageSrc(secondImage)).toBe(firstSource);
    expect(firstSource).toMatch(/^\/images\/team-logos\/team-logo-\d{2}\.jpg$/);
  });

  it('shows the uploaded logo only after it loads and uses a solid image surface', async () => {
    const { container } = render(<TeamAvatar teamId="team-1" name="팀" logoUrl="/uploads/logo.png" />);
    const img = container.querySelector('img') as HTMLImageElement;
    expect(resolveNextImageSrc(img)).toBe(publicAssetPath('/uploads/logo.png'));
    expect(container.querySelector('svg')).not.toBeNull();
    fireEvent.load(img);
    await waitFor(() => expect(container.querySelector('svg')).toBeNull());
    expect(img.style.opacity).toBe('1');
    expect(container.firstElementChild).toHaveStyle({ background: 'var(--card-surface)' });
  });

  it('resets the fallback when a loaded logo changes, falls back to the default logo after failure, and clears a removed logo', async () => {
    const { container, rerender } = render(<TeamAvatar teamId="team-1" name="팀" logoUrl="/uploads/first.png" />);
    fireEvent.load(container.querySelector('img') as HTMLImageElement);
    await waitFor(() => expect(container.querySelector('svg')).toBeNull());
    rerender(<TeamAvatar teamId="team-1" name="팀" logoUrl="/uploads/broken.png" />);
    expect(container.querySelector('svg')).toHaveClass('lucide-users-round');
    fireEvent.error(container.querySelector('img') as HTMLImageElement);
    expect(resolveNextImageSrc(container.querySelector('img'))).toMatch(/^\/images\/team-logos\/team-logo-\d{2}\.jpg$/);
    rerender(<TeamAvatar teamId="team-1" name="팀" logoUrl="/uploads/fixed.png" />);
    fireEvent.load(container.querySelector('img') as HTMLImageElement);
    await waitFor(() => expect(container.querySelector('svg')).toBeNull());
    rerender(<TeamAvatar teamId="team-1" name="팀" logoUrl={null} />);
    expect(resolveNextImageSrc(container.querySelector('img'))).toMatch(/^\/images\/team-logos\/team-logo-\d{2}\.jpg$/);
  });

  it('falls back to the same default logo a logo-less team gets when the upload fails to load', () => {
    const { container: noLogo } = render(<TeamAvatar teamId="team-fallback-1" name="팀" logoUrl={null} />);
    const defaultLogo = resolveNextImageSrc(noLogo.querySelector('img'));

    const { container } = render(<TeamAvatar teamId="team-fallback-1" name="팀" logoUrl="/uploads/2026/07/missing-a.jpg" />);
    expect(resolveNextImageSrc(container.querySelector('img'))).toBe('/uploads/2026/07/missing-a.jpg');
    fireEvent.error(container.querySelector('img') as HTMLImageElement);
    expect(resolveNextImageSrc(container.querySelector('img'))).toBe(defaultLogo);
  });

  it('keeps the neutral icon when both the upload and the default logo fail, or there is no team identity', () => {
    const { container } = render(<TeamAvatar teamId="team-fallback-2" name="팀" logoUrl="/uploads/2026/07/missing-b.jpg" />);
    fireEvent.error(container.querySelector('img') as HTMLImageElement);
    fireEvent.error(container.querySelector('img') as HTMLImageElement);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('svg')).toHaveClass('lucide-users-round');

    const { container: anonymous } = render(<TeamAvatar name="팀" logoUrl="/uploads/2026/07/missing-c.jpg" />);
    fireEvent.error(anonymous.querySelector('img') as HTMLImageElement);
    expect(anonymous.querySelector('img')).toBeNull();
    expect(anonymous.querySelector('svg')).toHaveClass('lucide-users-round');
  });

  it('keeps one avatar\'s failure from affecting another avatar that shows the same default logo', () => {
    const { container: logoLess, rerender } = render(<TeamAvatar teamId="team-fallback-3" name="팀" logoUrl={null} />);
    const defaultLogo = resolveNextImageSrc(logoLess.querySelector('img'));

    const { container: broken } = render(<TeamAvatar teamId="team-fallback-3" name="팀" logoUrl="/uploads/2026/07/missing-d.jpg" />);
    fireEvent.error(broken.querySelector('img') as HTMLImageElement);
    expect(resolveNextImageSrc(broken.querySelector('img'))).toBe(defaultLogo);
    fireEvent.error(broken.querySelector('img') as HTMLImageElement);
    expect(broken.querySelector('img')).toBeNull();

    rerender(<TeamAvatar teamId="team-fallback-3" name="팀" logoUrl={null} />);
    expect(resolveNextImageSrc(logoLess.querySelector('img'))).toBe(defaultLogo);
  });

  it('keeps an external logo URL as-is because the optimizer cannot fetch it', () => {
    const { container } = render(<TeamAvatar teamId="team-1" name="팀" logoUrl="https://k.kakaocdn.net/dn/logo.png" />);
    expect(container.querySelector('img')?.getAttribute('src')).toBe('https://k.kakaocdn.net/dn/logo.png');
  });

  it('requests an uploaded logo through the optimizer', () => {
    const { container } = render(<TeamAvatar teamId="team-1" name="팀" logoUrl="/uploads/2026/11/logo.png" />);
    const src = new URL(container.querySelector('img')!.getAttribute('src')!, 'http://localhost');
    expect(src.pathname).toBe('/_next/image');
    expect(src.searchParams.get('url')).toBe('/uploads/2026/11/logo.png');
  });
});
