import { Module } from '@nestjs/common';
import { LoggerModule } from 'nestjs-pino';
import { AdminContextModule } from '../common/admin-context.module';
import { buildPinoHttpOptions } from '../common/logging/pino-http.config';
import { GameOperationFlagsModule } from '../config/game-operation-flags.module';
import { PrismaModule } from '../prisma/prisma.module';
import { UploadsService } from '../uploads/uploads.service';
import { LineupTodoService } from '../team-lineups/lineup-todo.service';
import { WorkerNotificationsModule } from './schedule-reminders/worker-notifications.module';
import {
  V1GameOperationsJobsController,
  V1GameOperationsWorkerController,
} from './v1-game-operations-worker.controller';
import { V1GameOperationsWorkerService } from './v1-game-operations-worker.service';
import { VideoUploadCleanupService } from './video-upload-cleanup.service';
import { StagePlanService } from '../tournaments/stages/stage-plan.service';
import { BracketTemplateService } from '../tournaments/templates/bracket-template.service';
import { GamesService } from '../games/games.service';
import { GameTakeoverService } from '../games/game-takeover.service';
import { TournamentStaffAccessService } from '../tournaments/staff/tournament-staff-access.service';
import { OperationAuditWriterService } from '../common/audit/operation-audit-writer.service';

@Module({
  // LoggerModule.forRoot() is required here (mirrors app.module.ts) because
  // WorkerNotificationsModule (added for Task 12's schedule reminders — see
  // schedule-reminder.service.ts) provides NotificationsService/WebPushService, both of which
  // use nestjs-pino's @InjectPinoLogger; without a registered PinoLogger provider this worker's
  // standalone Nest app would fail to resolve those dependencies at bootstrap.
  //
  // We import WorkerNotificationsModule — NOT notifications-service.module.ts (the HTTP-side
  // declaring module) and NOT the full NotificationsModule: notifications-service.module.ts
  // imports RealtimeModule, which imports GamesModule and pulls in realtime.gateway.ts — a file
  // whose module-load-time `requireProductionFrontendOrigin(process.env.FRONTEND_URL)` check
  // throws when FRONTEND_URL is unset under NODE_ENV=production, which is exactly this worker's
  // alpha container env (deploy/docker-compose.alpha.yml has no FRONTEND_URL). Importing it here
  // would crash-loop the worker and register GamesModule's controllers/gateway on this worker's
  // internal port. WorkerNotificationsModule provides the same NotificationsService/WebPushService
  // pair without importing realtime/ or games/ at all — see that module's docblock.
  //
  // `GameOperationFlagsModule` replaces this module's former direct
  // registration of GameOperationFlagsController/Service (Task 10's refactor
  // on the integration branch); the `exports` list below re-exports it. Both
  // that refactor and the Logger/WorkerNotifications wiring above are
  // load-bearing, so this merge keeps both rather than either side alone.
  imports: [
    PrismaModule,
    AdminContextModule,
    LoggerModule.forRoot({ pinoHttp: buildPinoHttpOptions() }),
    WorkerNotificationsModule,
    GameOperationFlagsModule,
  ],
  controllers: [V1GameOperationsWorkerController, V1GameOperationsJobsController],
  providers: [
    // Standalone services only: importing GamesModule/TournamentsModule would
    // attach HTTP gateways to the worker and require FRONTEND_URL at module load.
    StagePlanService,
    BracketTemplateService,
    GamesService,
    GameTakeoverService,
    TournamentStaffAccessService,
    OperationAuditWriterService,
    V1GameOperationsWorkerService,
    VideoUploadCleanupService,
    // Cleanup needs storage operations, not the public upload HTTP controller.
    UploadsService,
    // 라인업 리마인더 스캔이 쓰는 읽기 전용 서비스. 컨트롤러(LineupTodosController)는
    // HTTP 앱에만 두므로 워커 포트에 새 라우트가 붙지 않는다.
    LineupTodoService,
  ],
  exports: [V1GameOperationsWorkerService, GameOperationFlagsModule],
})
export class V1GameOperationsWorkerModule {}
