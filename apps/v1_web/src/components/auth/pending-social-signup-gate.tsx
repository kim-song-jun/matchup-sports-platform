'use client';

import type { ReactNode } from 'react';
import { useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useV1AuthMe } from '@/hooks/use-v1-app-shell';
import { isUnauthenticatedError } from '@/lib/api-client';
import { browserAppRoute } from '@/lib/app-route';
import { isPublicPagePath } from '@/lib/public-page-paths';
import { clearStoredV1SessionAfterAuthLoss } from '@/lib/session-expiry';
import { hasStoredV1Session } from '@/lib/session-storage';
import { disconnectV1Socket } from '@/lib/v1-socket';
import { SessionFallback } from './session-entry-gate';
import { SessionWaitOverlay, SessionWaitProvider, SessionWaitShell } from './session-wait';
import { usePendingEmailLinkOffer } from './use-pending-email-link-offer';
import { usePendingSocialLinkResolver } from './use-pending-social-link-resolver';
import {
  getPendingSocialSignupRoute,
  isPendingSocialSignupRouteAllowed,
} from './social-signup-access';

/** `selfOpening` takes the surfaces that open on their own: they are the only readers of the session wait. */
export function PendingSocialSignupGate({ children, selfOpening }: { children: ReactNode; selfOpening?: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [hasSessionHint, setHasSessionHint] = useState<boolean | null>(null);
  // Sign-out clears the stored hint before the identity cache, and `hasSessionHint` only follows in an effect. Probing in
  // that render would deliver the signed-out failure as the next account's first answer, to every observer already mounted.
  const authMe = useV1AuthMe({ enabled: hasSessionHint === true && hasStoredV1Session(), retry: false });

  useEffect(() => {
    setHasSessionHint(hasStoredV1Session());
  }, [pathname]);

  useEffect(() => {
    if (hasSessionHint !== true) return;
    if (!authMe.isError || authMe.isFetching || !isUnauthenticatedError(authMe.error)) return;

    clearStoredV1SessionAfterAuthLoss('app_gate', authMe.error);
    disconnectV1Socket();
    setHasSessionHint(false);
  }, [authMe.error, authMe.isError, authMe.isFetching, hasSessionHint]);

  const confirmedAccount = hasSessionHint === true ? authMe.data : undefined;
  const socialLink = usePendingSocialLinkResolver(confirmedAccount);
  const { toast: emailLinkToast } = usePendingEmailLinkOffer(confirmedAccount, socialLink.routed);

  const onboardingStatus = authMe.data?.user.onboardingStatus;
  const socialRequiredRoute = getPendingSocialSignupRoute(onboardingStatus);
  const termsRequired = authMe.data?.termsCompliance?.compliant === false;
  const isLoginRoute = pathname === '/login' || pathname.startsWith('/login/');
  const currentMode =
    typeof window === 'undefined'
      ? null
      : new URLSearchParams(window.location.search).get('mode');
  const renewalRoute = termsRequired && pathname !== '/terms' && !isLoginRoute
    ? `/terms?mode=renewal&redirect=${encodeURIComponent(pathname)}`
    : null;
  const requiredRoute = socialRequiredRoute ?? renewalRoute;
  const routeAllowed = socialRequiredRoute
    ? isPendingSocialSignupRouteAllowed(onboardingStatus, pathname, currentMode)
    : !renewalRoute;

  useEffect(() => {
    if (!requiredRoute || routeAllowed) return;
    if (pathname === '/terms' && requiredRoute.startsWith('/terms?')) {
      window.location.replace(browserAppRoute(requiredRoute));
      return;
    }
    router.replace(requiredRoute);
  }, [pathname, requiredRoute, routeAllowed, router]);

  // `children` is the sibling array providers.tsx passes in. A different wrapping shape per branch makes React read the
  // positions differently and remount the whole app shell (form drafts are lost), so every branch except the redirect
  // fallback returns this one shape. While the first answer is pending the shell stays mounted: removing it shifts
  // html/body on desktop and flashes and remounts it on mobile. Self-opening surfaces wait on every page; input is
  // blocked (inert + fixed cover) only outside the public allow-list.
  const renderShell = (waiting: boolean) => {
    const covered = waiting && !isPublicPagePath(pathname);
    return (
      <>
        <SessionWaitShell covered={covered}>
          {children}
          <SessionWaitProvider waiting={waiting}>{selfOpening}</SessionWaitProvider>
        </SessionWaitShell>
        {covered ? <SessionWaitOverlay /> : hasSessionHint === true ? emailLinkToast : null}
      </>
    );
  };
  if (hasSessionHint === null) return renderShell(false);
  // A retry after a failed first answer puts the query back to `pending`; unmounting the children for it makes
  // their own observers ask again on remount, forever. `errorUpdatedAt` lives on the cached query, so
  // clearing the identity cache (sign-out, another account) makes the next first answer wait again.
  const failedBefore = authMe.isPending && authMe.errorUpdatedAt > 0;
  if (!hasSessionHint || authMe.isError || failedBefore) return renderShell(false);
  if (!authMe.isSuccess) return renderShell(true);
  // The answer says this account must finish signup or renew terms: nothing of the shell may stay reachable.
  if (requiredRoute && !routeAllowed) return <SessionFallback />;

  return renderShell(false);
}
