'use client';

import { useShellOverride } from './shell-override';

/**
 * Sets where the shell's back button goes when the screen has no in-app origin. A screen whose route-chrome
 * parent is derived from the URL (`/tournaments/:leagueId`) uses it when that parent may not exist.
 *
 * With `title`, the screen also gets the mobile header and the desktop page head — for routes whose chrome
 * row has no header or no title (`/team-matches/:id`), where a 404 would otherwise have no back button.
 */
export function ShellBackFallback({ href, title }: { href: string; title?: string }) {
  useShellOverride(title ? { backHref: href, title, topBar: true, desktopHead: true } : { backHref: href });
  return null;
}
