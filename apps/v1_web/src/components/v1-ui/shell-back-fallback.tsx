'use client';

import { useShellOverride } from './shell-override';

/**
 * Sets where the shell's back button goes when the screen has no in-app origin. A screen whose route-chrome
 * parent is derived from the URL (`/tournaments/:leagueId`) uses it when that parent may not exist.
 */
export function ShellBackFallback({ href }: { href: string }) {
  useShellOverride({ backHref: href });
  return null;
}
