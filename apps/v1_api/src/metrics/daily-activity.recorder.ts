import { Global, Injectable, Logger, Module } from '@nestjs/common';
import { kstCalendarDate } from '../common/kst-datetime';
import { PrismaService } from '../prisma/prisma.service';

type ActivityWriter = Pick<PrismaService, 'v1UserDailyActivity'>;

/**
 * 인증된 요청을 (회원, KST 날짜) 한 행으로 남긴다. 같은 프로세스에서는 회원당 하루 한 번만 DB 에 쓰고,
 * 서버가 여러 대여도 skipDuplicates 라 행은 하나다. 요청을 기다리게 하지 않으므로 record() 는 실패해도
 * 던지지 않는다 — 기록을 남기고 캐시에서 빼서 다음 요청이 다시 시도하게 한다.
 */
@Injectable()
export class DailyActivityRecorder {
  private readonly logger = new Logger(DailyActivityRecorder.name);
  private cachedDay = '';
  private recorded = new Set<string>();

  constructor(private readonly prisma: ActivityWriter) {}

  async record(userId: string, now: Date = new Date()): Promise<void> {
    const activityDate = kstCalendarDate(now);
    const day = activityDate.toISOString();
    if (day !== this.cachedDay) {
      this.cachedDay = day;
      this.recorded = new Set();
    }
    if (this.recorded.has(userId)) return;
    this.recorded.add(userId);
    try {
      await this.prisma.v1UserDailyActivity.createMany({ data: [{ userId, activityDate }], skipDuplicates: true });
    } catch (error) {
      if (this.cachedDay === day) this.recorded.delete(userId);
      this.logger.warn(`daily activity write failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

/** 프로세스당 캐시 하나를 두려고 전역 모듈로 둔다. 워커 앱은 이 모듈을 싣지 않아 기록하지 않는다. */
@Global()
@Module({
  providers: [{ provide: DailyActivityRecorder, useFactory: (prisma: PrismaService) => new DailyActivityRecorder(prisma), inject: [PrismaService] }],
  exports: [DailyActivityRecorder],
})
export class DailyActivityModule {}
