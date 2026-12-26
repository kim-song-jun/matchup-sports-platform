'use client';

import dynamic from 'next/dynamic';
import { useEffect, useState } from 'react';
import { hasMemberAccessHint } from '@/hooks/use-member-access';
import { hasStoredV1Session, V1_SESSION_CHANGE_EVENT } from '@/lib/session-storage';

// Signed-out visitors never reach the mount, so the realtime hook and its chat cache helpers are not downloaded for them.
const NotificationSocketMount = dynamic(
  () => import('./notification-socket-mount').then((module) => module.NotificationSocketMount),
  { ssr: false },
);

export function NotificationSocketBridge() {
  const [hasSessionHint, setHasSessionHint] = useState(false);

  useEffect(() => {
    const sync = () => setHasSessionHint(hasStoredV1Session() && !hasMemberAccessHint());
    sync();
    window.addEventListener(V1_SESSION_CHANGE_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(V1_SESSION_CHANGE_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  return hasSessionHint ? <NotificationSocketMount /> : null;
}
