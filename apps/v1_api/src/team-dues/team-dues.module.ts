import { Module } from '@nestjs/common';
import { V1AuthGuard } from '../auth/v1-auth.guard';
import { TeamDuesController } from './team-dues.controller';
import { TeamDuesService } from './team-dues.service';

@Module({
  controllers: [TeamDuesController],
  providers: [TeamDuesService, V1AuthGuard],
})
export class TeamDuesModule {}
