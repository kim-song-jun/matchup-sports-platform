'use client';

import dynamic from 'next/dynamic';
import { useEffect, useState } from 'react';
import { hasMemberAccessHint } from '@/hooks/use-member-access';
import { hasStoredV1Session } from '@/lib/session-storage';

// Signed-out visitors never reach the mount, so the realtime hook and its chat cache helpers are not downloaded for them.
const NotificationSocketMount = dynamic(
  () => import('./notification-socket-mount').then((module) => module.NotificationSocketMount),
  { ssr: false },
);

export function NotificationSocketBridge() {
  const [hasSessionHint, setHasSessionHint] = useState(false);

  useEffect(() => {
    setHasSessionHint(hasStoredV1Session() && !hasMemberAccessHint());
  }, []);

  return hasSessionHint ? <NotificationSocketMount /> : null;
}
