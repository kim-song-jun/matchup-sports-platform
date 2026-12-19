import { Module } from '@nestjs/common';
import { AdminContextModule } from '../common/admin-context.module';
import { AdminMetricsController } from './admin-metrics.controller';
import { AdminMetricsService } from './admin-metrics.service';

@Module({
  imports: [AdminContextModule],
  controllers: [AdminMetricsController],
  providers: [AdminMetricsService],
})
export class MetricsModule {}
