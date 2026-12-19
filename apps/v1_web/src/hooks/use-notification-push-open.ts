import { useMutation, useQueryClient } from '@tanstack/react-query';
import { trackEvent } from '@/lib/analytics';
import { v1Post } from '@/lib/api-client';
import { v1Keys } from '@/lib/query-keys';
import type { V1NotificationPushOpen } from '@/types/api';

/**
 * Records that a push was opened and sends GA `notification_open` (type only). Kept out of `use-v1-api` because `Providers` mounts its only
 * caller: screen tests that mock `use-v1-api` wholesale still render `Providers`.
 */
export function useRecordNotificationPushOpen() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (notificationId: string) =>
      v1Post<V1NotificationPushOpen>(`/notifications/${encodeURIComponent(notificationId)}/opened`),
    onSuccess: (opened) => {
      trackEvent('notification_open', { type: opened.type });
      queryClient.invalidateQueries({ queryKey: v1Keys.notificationsRoot() });
    },
  });
}
