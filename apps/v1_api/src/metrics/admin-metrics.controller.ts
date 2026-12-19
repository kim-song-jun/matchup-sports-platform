import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../auth/current-user.decorator';
import { V1AuthGuard } from '../auth/v1-auth.guard';
import { V1AuthUser } from '../auth/v1-auth-user';
import { AdminMetricsService } from './admin-metrics.service';
import { AdminMetricsQueryDto } from './dto/admin-metrics-query.dto';

/** GET /admin/metrics — 어드민 사용자 지표(owner·ops). 권한은 서비스가 판정한다. */
@Controller('admin/metrics')
@UseGuards(V1AuthGuard)
export class AdminMetricsController {
  constructor(private readonly metrics: AdminMetricsService) {}

  @Get()
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  getMetrics(@CurrentUser() user: V1AuthUser, @Query() query: AdminMetricsQueryDto) {
    return this.metrics.getMetrics(user.id, query.days);
  }
}
