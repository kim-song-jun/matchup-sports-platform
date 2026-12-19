'use client';

import { usePathname } from 'next/navigation';
import { useEffect } from 'react';
import { hasMemberAccessHint } from '@/hooks/use-member-access';
import { useRecordNotificationPushOpen } from '@/hooks/use-notification-push-open';
import { hasStoredV1Session } from '@/lib/session-storage';

/** The API puts this on push links (`apps/v1_api/src/notifications/push-open-link.ts`). */
export const PUSH_OPEN_QUERY_PARAM = 'nid';

/**
 * Records a push tap once and strips `nid` from the address bar so it does not end up in a
 * shared link or an analytics page view. Mount it before `GoogleAnalytics`: sibling effects
 * run in order, so the address is clean before gtag queues its first page view.
 *
 * Signed-out visits keep `nid` in the login redirect. Sign-in returns by client navigation
 * while this stays mounted, so the check runs again on every route change.
 */
export function PushOpenTracker() {
  const pathname = usePathname();
  const { mutate: recordPushOpen } = useRecordNotificationPushOpen();

  useEffect(() => {
    const url = new URL(window.location.href);
    const notificationId = url.searchParams.get(PUSH_OPEN_QUERY_PARAM);
    if (!notificationId || !hasStoredV1Session() || hasMemberAccessHint()) return;

    url.searchParams.delete(PUSH_OPEN_QUERY_PARAM);
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
    recordPushOpen(notificationId, {
      // Measurement only: a failure must not interrupt the screen the user came to see.
      onError: (error) => console.warn('푸시 열람을 기록하지 못했어요.', error),
    });
  }, [pathname, recordPushOpen]);

  return null;
}
