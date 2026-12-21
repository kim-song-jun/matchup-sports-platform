'use client';

import { useV1NotificationSocket } from '@/hooks/use-v1-realtime-socket';

export function NotificationSocketMount() {
  useV1NotificationSocket();
  return null;
}
