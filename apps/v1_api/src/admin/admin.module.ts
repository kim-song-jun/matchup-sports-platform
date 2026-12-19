import { MemberAccessController } from './member-access.controller';
import { MemberAccessService } from './member-access.service';
import { AdminEntityOperationsController } from './admin-entity-operations.controller';
import { AdminEntityOperationsService } from './admin-entity-operations.service';
import { GamesModule } from '../games/games.module';
import { TeamsModule } from '../teams/teams.module';
import { MemberBracketPreviewController } from './member-bracket-preview.controller';
import { MemberBracketPreviewService } from './member-bracket-preview.service';
import { Module } from '@nestjs/common';
import { KakaoUnlinkModule } from '../auth/kakao-unlink.module';
import { V1AuthGuard } from '../auth/v1-auth.guard';
import { AdminContextModule } from '../common/admin-context.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { RealtimeModule } from '../realtime/realtime.module';
import { AdminController } from './admin.controller';
import { AdminMonitoringController } from './admin-monitoring.controller';
import { AdminOpsController } from './admin-ops.controller';
import { AdminOpsService } from './admin-ops.service';
import { AdminPushHistoryService } from './admin-push-history.service';
import { AdminService } from './admin.service';
import { UploadsModule } from '../uploads/uploads.module';
import { AdminTermsController } from './admin-terms.controller';
import { AdminTermsService } from './admin-terms.service';
import { GuestInquiryPurgeController } from './guest-inquiry-purge.controller';
import { GuestInquiryPurgeService } from './guest-inquiry-purge.service';
import { PushCampaignReader } from './push-campaign-reader';
import { PushCampaignsController } from './push-campaigns.controller';
import { PushCampaignsService } from './push-campaigns.service';

@Module({
  imports: [GamesModule, TeamsModule, AdminContextModule, NotificationsModule, RealtimeModule, UploadsModule, KakaoUnlinkModule],
  controllers: [MemberAccessController, AdminEntityOperationsController, MemberBracketPreviewController, AdminController, AdminMonitoringController, AdminOpsController, AdminTermsController, GuestInquiryPurgeController, PushCampaignsController],
  exports: [MemberAccessService],
  providers: [MemberAccessService, AdminEntityOperationsService, MemberBracketPreviewService, AdminService, AdminOpsService, AdminPushHistoryService, AdminTermsService, GuestInquiryPurgeService, PushCampaignReader, PushCampaignsService, V1AuthGuard],
})
export class AdminModule {}
