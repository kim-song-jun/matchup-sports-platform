import { MemberAccessGuard } from './auth/member-access.guard';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import { LoggerModule } from 'nestjs-pino';
import { buildPinoHttpOptions } from './common/logging/pino-http.config';
import { UserMutationLoggingInterceptor } from './common/logging/user-mutation-logging.interceptor';
import { V1ThrottlerGuard } from './common/guards/v1-throttler.guard';
import { AllExceptionsFilter } from './common/filters/http-exception.filter';
import { AuthModule } from './auth/auth.module';
import { HealthModule } from './health/health.module';
import { HomeModule } from './home/home.module';
import { InquiriesModule } from './inquiries/inquiries.module';
import { MasterModule } from './master/master.module';
import { MatchesModule } from './matches/matches.module';
import { NoticesModule } from './notices/notices.module';
import { OnboardingModule } from './onboarding/onboarding.module';
import { PopupsModule } from './popups/popups.module';
import { PrismaModule } from './prisma/prisma.module';
import { TeamsModule } from './teams/teams.module';
import { TeamMatchesModule } from './team-matches/team-matches.module';
import { TeamContactsModule } from './team-contacts/team-contacts.module';
import { TeamLineupsModule } from './team-lineups/team-lineups.module';
import { CalendarFeedModule } from './calendar-feed/calendar-feed.module';
import { WidgetModule } from './widget/widget.module';
import { TeamInternalMatchesModule } from './team-internal-matches/team-internal-matches.module';
import { TeamSchedulesModule } from './team-schedules/team-schedules.module';
import { ChatModule } from './chat/chat.module';
import { RealtimeModule } from './realtime/realtime.module';
import { NotificationsModule } from './notifications/notifications.module';
import { ProfileModule } from './profile/profile.module';
import { MarketingConsentModule } from './marketing-consent/marketing-consent.module';
import { AdminModule } from './admin/admin.module';
import { AdsModule } from './ads/ads.module';
import { RentalModule } from './rental/rental.module';
import { WithdrawalFinalizationModule } from './users/withdrawal-finalization.module';
import { SearchModule } from './search/search.module';
import { ReviewsModule } from './reviews/reviews.module';
import { UploadsModule } from './uploads/uploads.module';
import { TournamentsModule } from './tournaments/tournaments.module';
import { VerificationModule } from './verification/verification.module';
import { IntegrationsModule } from './integrations/integrations.module';
import { PlacesModule } from './places/places.module';
import { SiteInfoModule } from './site-info/site-info.module';
import { LogsModule } from './logs/logs.module';
import { ErrorLogsModule } from './error-logs/error-logs.module';
import { DailyActivityModule } from './metrics/daily-activity.recorder';
import { MetricsModule } from './metrics/metrics.module';
import { GamesModule } from './games/games.module';
import { GameOperationFlagsModule } from './config/game-operation-flags.module';
import { TournamentFixtureLineupModule } from './tournament-operations/lineups/tournament-fixture-lineup.module';
import { TournamentOperationsStaffModule } from './tournament-operations/staff/tournament-operations-staff.module';
import { TournamentOperationsBoardModule } from './tournament-operations/board/tournament-operations-board.module';
import { TournamentOperationsFieldsModule } from './tournament-operations/fields/tournament-operations-fields.module';
import { TournamentFixtureVideosModule } from './tournaments/videos/tournament-fixture-videos.module';
import { LeagueMatchModule } from './league-matches/league-match.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    LoggerModule.forRoot({
      pinoHttp: buildPinoHttpOptions(),
    }),
    ThrottlerModule.forRoot({
      throttlers: [{ limit: 1000, ttl: 60_000 }],
    }),
    PrismaModule,
    DailyActivityModule,
    ErrorLogsModule,
    HealthModule,
    AuthModule,
    PopupsModule,
    HomeModule,
    InquiriesModule,
    MatchesModule,
    OnboardingModule,
    MasterModule,
    NoticesModule,
    TeamsModule,
    TeamMatchesModule,
    TeamContactsModule,
    TeamLineupsModule,
    TeamSchedulesModule,
    TeamInternalMatchesModule,
    CalendarFeedModule,
    WidgetModule,
    GamesModule,
    GameOperationFlagsModule,
    ChatModule,
    RealtimeModule,
    NotificationsModule,
    ProfileModule,
    MarketingConsentModule,
    AdminModule,
    AdsModule,
    RentalModule,
    WithdrawalFinalizationModule,
    SearchModule,
    ReviewsModule,
    UploadsModule,
    TournamentsModule,
    LeagueMatchModule,
    VerificationModule,
    IntegrationsModule,
    PlacesModule,
    SiteInfoModule,
    LogsModule,
    MetricsModule,
    TournamentFixtureLineupModule,
    TournamentOperationsStaffModule,
    TournamentOperationsFieldsModule,
    TournamentOperationsBoardModule,
    TournamentFixtureVideosModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: V1ThrottlerGuard },
    { provide: APP_GUARD, useClass: MemberAccessGuard },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    { provide: APP_INTERCEPTOR, useClass: UserMutationLoggingInterceptor },
  ],
})
export class AppModule {}
