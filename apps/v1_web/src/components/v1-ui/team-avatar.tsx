'use client';

import { useState } from 'react';
import Image from 'next/image';
import { isOptimizableImagePath, publicAssetPath } from '@/lib/assets';
import { resolveTeamLogoUrl } from '@/lib/team-logo-presets';
import { AvatarFallback } from './avatar-fallback';

export type TeamAvatarSize = 'sm' | 'md' | 'lg' | 'xl';

const SIZE_MAP: Record<TeamAvatarSize, { px: number; radius: number }> = {
  sm: { px: 28, radius: 8 },
  md: { px: 40, radius: 14 },
  lg: { px: 54, radius: 16 },
  xl: { px: 72, radius: 22 },
};

export interface TeamAvatarProps {
  /** Stable team identity; missing identities keep the neutral icon. */
  teamId?: string | null;
  name: string;
  logoUrl?: string | null;
  size?: TeamAvatarSize;
  className?: string;
}

/** Logo URLs that already failed, so a remounted avatar never requests them again. Cleared on page reload. */
const failedLogoUrls = new Set<string>();

/**
 * Neutral icon until an image arrives. A failed upload falls back to the default logo a logo-less team gets;
 * if that fails too (or there is no teamId) the neutral icon stays.
 * next/image re-assigns `src` after hydration when `onError` is set, so a URL that failed during SSR is requested once more.
 */
function TeamAvatarContent({ teamId, logoUrl, size = 'md', className }: TeamAvatarProps) {
  const { px, radius } = SIZE_MAP[size];
  const requested = resolveTeamLogoUrl({ teamId, logoUrl });
  const defaultLogo = resolveTeamLogoUrl({ teamId, logoUrl: null });
  const candidates = [requested, defaultLogo].filter((candidate, index, all): candidate is string => candidate !== null && all.indexOf(candidate) === index);
  // Tracked per URL so a replaced or removed logo does not inherit the previous image's state.
  const [loadedUrl, setLoadedUrl] = useState<string | null>(null);
  const [, setFailureCount] = useState(0);
  const url = candidates.find((candidate) => !failedLogoUrls.has(candidate)) ?? null;
  const loaded = url !== null && loadedUrl === url;
  return (
    <div
      className={className}
      aria-hidden="true"
      style={{ position: 'relative', width: px, height: px, borderRadius: radius,
        background: loaded ? 'var(--card-surface)' : 'var(--grey150)', color: 'var(--text-muted)',
        flexShrink: 0, overflow: 'hidden', display: 'grid', placeItems: 'center' }}
    >
      {!loaded ? <AvatarFallback kind="team" size={Math.round(px / 2)} /> : null}
      {url ? (
        <Image
          key={url}
          src={publicAssetPath(url)}
          unoptimized={!isOptimizableImagePath(url)}
          alt=""
          width={px}
          height={px}
          loading="lazy"
          onLoad={() => setLoadedUrl(url)}
          onError={() => {
            failedLogoUrls.add(url);
            setFailureCount((count) => count + 1);
          }}
          style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', opacity: loaded ? 1 : 0 }}
        />
      ) : null}
    </div>
  );
}

export function TeamAvatar(props: TeamAvatarProps) {
  const url = resolveTeamLogoUrl({ teamId: props.teamId, logoUrl: props.logoUrl });
  return <TeamAvatarContent key={url || 'empty'} {...props} />;
}
