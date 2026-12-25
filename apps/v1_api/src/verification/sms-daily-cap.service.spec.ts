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

  /** `$queryRaw` answers one row per key while it is under its limit; an empty answer means that key is full. */
  function capWithAnswers(answers: Array<Array<{ send_count: number }>>) {
    const queryRaw = jest.fn();
    for (const answer of answers) queryRaw.mockResolvedValueOnce(answer);
    const prisma = {
      $transaction: async (run: (tx: unknown) => Promise<unknown>) => run({ $queryRaw: queryRaw }),
    } as unknown as PrismaService;
    const smsEventLog = { record: jest.fn().mockResolvedValue(undefined) } as unknown as SmsEventLogService;
    return { cap: new SmsDailyCapService(prisma, smsEventLog), smsEventLog };
  }

  it('writes the operator-table detail in Korean for the receiving-number scope', async () => {
    const { cap, smsEventLog } = capWithAnswers([[]]);

    await cap.reserve('01012345678', '203.0.113.7').catch(() => undefined);

    expect(smsEventLog.record).toHaveBeenCalledWith(
      expect.objectContaining({ detail: '휴대폰 · 하루 상한 10통 도달' }),
    );
  });

  it('writes the operator-table detail in Korean for the access-IP scope', async () => {
    const { cap, smsEventLog } = capWithAnswers([[{ send_count: 1 }], []]);

    await cap.reserve('01012345678', '203.0.113.7').catch(() => undefined);

    expect(smsEventLog.record).toHaveBeenCalledWith(
      expect.objectContaining({ detail: 'IP · 하루 상한 50통 도달' }),
    );
  });
});
