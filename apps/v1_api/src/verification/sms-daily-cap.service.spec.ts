import { HttpException, HttpStatus } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service';
import { SmsDailyCapService } from './sms-daily-cap.service';
import type { SmsEventLogService } from './sms-event-log.service';

/** The counting SQL is covered by sms-daily-cap.integration-spec; this pins what the refused receiver reads. */
describe('SmsDailyCapService refusal', () => {
  it('answers 429 in the receiver’s terms: today is used up, and when it works again', async () => {
    const prisma = {
      $transaction: async (run: (tx: unknown) => Promise<unknown>) => run({ $queryRaw: async () => [] }),
    } as unknown as PrismaService;
    const smsEventLog = { record: jest.fn().mockResolvedValue(undefined) } as unknown as SmsEventLogService;
    const cap = new SmsDailyCapService(prisma, smsEventLog);

    const refusal: unknown = await cap.reserve('01012345678', null).catch((error: unknown) => error);

    expect(refusal).toBeInstanceOf(HttpException);
    expect((refusal as HttpException).getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
    expect((refusal as HttpException).getResponse()).toEqual({
      code: 'SMS_DAILY_LIMIT_EXCEEDED',
      message: '오늘은 인증번호를 더 못 받아요. 자정 뒤에 다시 받아요.',
    });
    expect(smsEventLog.record).toHaveBeenCalledTimes(1);
  });
});
