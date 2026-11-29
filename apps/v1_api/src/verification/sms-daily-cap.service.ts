import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import type { Prisma, V1SmsSendCapScope } from '@prisma/client';
import { kstCalendarDate } from '../common/kst-datetime';
import { keyedHash } from '../common/security/keyed-hash';
import { PrismaService } from '../prisma/prisma.service';
import { SMS_EVENT_TYPE, SmsEventLogService } from './sms-event-log.service';

/**
 * 인증번호 문자의 하루(KST 0시 기준) 상한. 운영에서 정상 사용자가 하루에 쓴 최대치(한 번호 5통, 한 IP 2통,
 * 서비스 전체에서 가장 바쁜 1시간 32통)보다 넉넉하게 잡았다. IP 는 통신사·와이파이를 여럿이 나눠 쓰므로 더 넓다.
 */
export const SMS_DAILY_CAP = {
  perPhone: 10,
  perIp: 50,
  retentionMs: 30 * 24 * 60 * 60_000,
} as const;

const PHONE_KEY_PURPOSE = 'teameet:sms-daily-cap:phone-key:v1';
const IP_KEY_PURPOSE = 'teameet:sms-daily-cap:ip-key:v1';

interface SmsSendCapKey {
  scope: V1SmsSendCapScope;
  keyHash: string;
  limit: number;
}

/** 한 통을 센 기록. 발송이 실패하면 `release` 로 되돌린다. */
export interface SmsSendSlot {
  kstDate: Date;
  keys: ReadonlyArray<Pick<SmsSendCapKey, 'scope' | 'keyHash'>>;
}

/** 번호 키를 늘 먼저 둔다 — 모든 요청이 같은 순서로 행을 잠가야 두 요청이 서로를 기다리지 않는다. */
export function smsSendCapKeys(phone: string, ip: string | null | undefined): SmsSendCapKey[] {
  const keys: SmsSendCapKey[] = [
    { scope: 'phone', keyHash: keyedHash(PHONE_KEY_PURPOSE, phone), limit: SMS_DAILY_CAP.perPhone },
  ];
  const trimmedIp = ip?.trim();
  if (trimmedIp) keys.push({ scope: 'ip', keyHash: keyedHash(IP_KEY_PURPOSE, trimmedIp), limit: SMS_DAILY_CAP.perIp });
  return keys;
}

class SmsDailyCapReached extends Error {
  constructor(readonly key: SmsSendCapKey) {
    super(`sms daily cap reached: ${key.scope}`);
  }
}

@Injectable()
export class SmsDailyCapService {
  private readonly logger = new Logger(SmsDailyCapService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly smsEventLog: SmsEventLogService,
  ) {}

  /**
   * 세지 않고, 이미 찬 상한만 거절한다. 호출자가 새 코드로 이전 코드를 무르기 전에 불러, 상한에 걸린 사람이
   * 이미 받은 코드를 그대로 쓰게 한다. 동시 요청까지 막는 판정은 `reserve` 가 한다.
   */
  async assertAvailable(phone: string, ip: string | null | undefined, now = new Date()): Promise<void> {
    const keys = smsSendCapKeys(phone, ip);
    const rows = await this.prisma.v1SmsDailySendCount.findMany({
      where: { kstDate: kstCalendarDate(now), OR: keys.map(({ scope, keyHash }) => ({ scope, keyHash })) },
      select: { scope: true, keyHash: true, sendCount: true },
    });
    const full = keys.find((key) =>
      rows.some((row) => row.scope === key.scope && row.keyHash === key.keyHash && row.sendCount >= key.limit),
    );
    if (full) await this.reject(full, phone);
  }

  /** 모든 키에 한 통씩 원자적으로 센다. 하나라도 차 있으면 아무것도 세지 않고 429 로 거절한다. */
  async reserve(phone: string, ip: string | null | undefined, now = new Date()): Promise<SmsSendSlot> {
    const kstDate = kstCalendarDate(now);
    const dayKey = kstDate.toISOString().slice(0, 10);
    const keys = smsSendCapKeys(phone, ip);
    try {
      await this.prisma.$transaction(async (tx) => {
        for (const key of keys) {
          if (!(await incrementBelowLimit(tx, key, dayKey))) throw new SmsDailyCapReached(key);
        }
      });
    } catch (error) {
      if (error instanceof SmsDailyCapReached) await this.reject(error.key, phone);
      throw error;
    }
    return { kstDate, keys: keys.map(({ scope, keyHash }) => ({ scope, keyHash })) };
  }

  /** 보내지 못한 한 통을 되돌린다. 실패해도 던지지 않는다 — 호출자가 사용자에게 돌려줄 발송 오류를 덮으면 안 된다. */
  async release(slot: SmsSendSlot): Promise<void> {
    try {
      await this.prisma.v1SmsDailySendCount.updateMany({
        where: {
          kstDate: slot.kstDate,
          sendCount: { gt: 0 },
          OR: slot.keys.map(({ scope, keyHash }) => ({ scope, keyHash })),
        },
        data: { sendCount: { decrement: 1 } },
      });
    } catch (error) {
      this.logger.error(
        `문자 하루 상한 셈을 되돌리지 못했어요: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private async reject(key: SmsSendCapKey, phone: string): Promise<never> {
    await this.smsEventLog.record({
      eventType: SMS_EVENT_TYPE.DAILY_LIMIT_EXCEEDED,
      phone,
      detail: `scope=${key.scope} 하루 상한 ${key.limit}통 도달`,
    });
    throw new HttpException(
      {
        code: 'SMS_DAILY_LIMIT_EXCEEDED',
        message: '오늘은 인증번호를 더 보낼 수 없어요. 자정이 지나면 다시 받을 수 있어요.',
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}

/**
 * 상한 아래일 때만 한 통을 더한다. 같은 키의 동시 요청은 ON CONFLICT 가 그 행을 잠근 채 차례로 다시 판정하므로
 * 상한을 넘겨 세지 않는다. 돌려받은 행이 없으면 상한에 닿은 것이다.
 */
async function incrementBelowLimit(tx: Prisma.TransactionClient, key: SmsSendCapKey, dayKey: string): Promise<boolean> {
  const rows = await tx.$queryRaw<Array<{ send_count: number }>>`
    INSERT INTO "v1_sms_daily_send_counts" ("scope", "key_hash", "kst_date", "send_count", "updated_at")
    VALUES (${key.scope}::"V1SmsSendCapScope", ${key.keyHash}, ${dayKey}::date, 1, CURRENT_TIMESTAMP)
    ON CONFLICT ("scope", "key_hash", "kst_date") DO UPDATE
      SET "send_count" = "v1_sms_daily_send_counts"."send_count" + 1, "updated_at" = CURRENT_TIMESTAMP
      WHERE "v1_sms_daily_send_counts"."send_count" < ${key.limit}
    RETURNING "send_count"`;
  return rows.length > 0;
}

/** 보관 기간이 지난 셈을 지운다. 로그인 보안 기록 정리 스캔이 함께 부른다. */
export async function purgeSmsDailySendCounts(tx: Prisma.TransactionClient, now: Date): Promise<number> {
  const purged = await tx.v1SmsDailySendCount.deleteMany({
    where: { kstDate: { lt: kstCalendarDate(new Date(now.getTime() - SMS_DAILY_CAP.retentionMs)) } },
  });
  return purged.count;
}
