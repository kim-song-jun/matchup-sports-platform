'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { MouseEvent, ReactNode } from 'react';
import { resolveAuthContinuationPath } from '@/lib/session-storage';

/**
 * Leaves an auth flow for `href`, or for the destination the user was heading to before the flow began
 * (and clears it). `href` stays the new-tab / no-JS target.
 */
export function AuthContinuationLink({ className, href, children }: { className: string; href: string; children: ReactNode }) {
  const router = useRouter();
  const onClick = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    router.replace(resolveAuthContinuationPath(href));
  };
  return <Link className={className} href={href} onClick={onClick}>{children}</Link>;
}
