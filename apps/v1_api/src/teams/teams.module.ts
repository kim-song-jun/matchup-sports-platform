import { Module } from '@nestjs/common';
import { OptionalV1AuthGuard } from '../auth/optional-v1-auth.guard';
import { V1AuthGuard } from '../auth/v1-auth.guard';
import { ChatModule } from '../chat/chat.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { CreatorProfileGuard } from '../profile/creator-profile.guard';
import { TeamDissolutionController } from './team-dissolution.controller';
import { TeamDissolutionService } from './team-dissolution.service';
import { TeamInviteLinksController } from './team-invite-links.controller';
import { TeamRecruitmentController } from './team-recruitment.controller';
import { TeamRecruitmentService } from './team-recruitment.service';
import { TeamInviteLinksService } from './team-invite-links.service';
import { TeamsController } from './teams.controller';
import { TeamsService } from './teams.service';

@Module({
  imports: [NotificationsModule, ChatModule],
  exports: [TeamsService],
  // TeamRecruitmentController 가 앞이어야 'teams/recruiting' 이 'teams/:teamId' 보다 먼저 잡힌다.
  controllers: [TeamRecruitmentController, TeamsController, TeamDissolutionController, TeamInviteLinksController],
  providers: [TeamsService, TeamRecruitmentService, TeamDissolutionService, TeamInviteLinksService, OptionalV1AuthGuard, V1AuthGuard, CreatorProfileGuard],
})
export class TeamsModule {}
