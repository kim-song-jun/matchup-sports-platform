import { Module } from '@nestjs/common';
import { NotificationsController } from './notifications.controller';
import { NotificationsServiceModule } from './notifications-service.module';
import { WebPushController } from './web-push.controller';
import { PushDeviceController } from './push-device.controller';

// NotificationsService/WebPushService are declared here (imported + re-exported from
// NotificationsServiceModule) rather than directly in this module's own providers, so that this
// module's HTTP-only surface (NotificationsController, WebPushController, PushDeviceController)
// stays separable from the notification-service pair itself. The standalone
// v1-game-operations-worker (Task 12's schedule reminders) does NOT import this module or
// NotificationsServiceModule — it has its own worker-only declaring module
// (jobs/schedule-reminders/worker-notifications.module.ts) that provides the same
// NotificationsService/WebPushService pair without this module's RealtimeModule/GamesModule
// dependency. See notifications-service.module.ts's docblock for why that split is required.
@Module({
  imports: [NotificationsServiceModule],
  controllers: [NotificationsController, WebPushController, PushDeviceController],
  exports: [NotificationsServiceModule],
})
export class NotificationsModule {}
