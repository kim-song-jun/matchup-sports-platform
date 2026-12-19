import type { NotificationsService } from '../../src/notifications/notifications.service';

/** For integration specs that build a bracket/slot/generator service by hand and never read its schedule notices. */
export const noopNotifications = { emitToManyDeferred: () => undefined } as unknown as NotificationsService;
