import type { Prisma } from '@prisma/client';
import { isQuietHour } from '../../common/quiet-hours';
import { notificationCopyFor } from '../../notifications/notifications.service';
import type { WebPushService } from '../../notifications/web-push.service';
import type { PrismaService } from '../../prisma/prisma.service';
import { RECRUITMENT_CLOSED_REASON_COPY, recruitmentScanAction } from '../../teams/team-recruitment';
import type { ReminderRow } from '../lineup-reminders/game-attendee-reminders';
import { deliverReminderRows } from '../lineup-reminders/lineup-reminder.service';
import type { GameOperationClaim, GameOperationHandler } from '../v1-game-operations-worker.service';

export const TEAM_RECRUITMENT_SCAN_TYPE = 'TEAM_RECRUITMENT_SCAN';

const SCAN_INTERVAL_MS = 10 * 60 * 1000;
/** 한 스캔에서 닫거나 알리는 최대 건수. 남은 건은 다음 스캔이 이어서 한다(워커 트랜잭션 시간 한도 안에 끝내려고). */
const SCAN_BATCH_SIZE = 50;

/**
 * 팀원 모집(2026-12-07)의 끝남 처리. 방문자 화면은 읽을 때 판정해 이미 숨기고(teams/team-recruitment.ts), 이 스캔은 뒤따라
 * - 기간이 끝났거나 팀이 정원 마감·가입 닫힘·해체가 된 모집에 closedAt·closedReason 을 남기고 팀장·매니저에게 알리며,
 * - 끝나기 3일 전인 모집에 마감 안내를 한 번 보낸다(운영진이 마감일을 바꾸면 reminderSentAt 이 비어 새 마감에 다시 안내한다).
 * - 시작일이 아직 오지 않은 '모집 예정'도 팀 사정(정원 마감 등)이 생기면 닫는다.
 * 끝나는 시각이 모집마다 달라 예약보다 주기 스캔이 맞다 — 다른 자기 예약 스캔과 같은 모양이다.
 */
export class TeamRecruitmentScanService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly webPush?: WebPushService,
  ) {}

  /** 다음 스캔 예약을 스캔과 다른 트랜잭션으로 먼저 커밋한다 — 스캔이 실패해도 체인이 끊기지 않는다. */
  readonly scanHandler: GameOperationHandler = async (claim, tx) => {
    const now = new Date();
    await this.prisma.$transaction((scheduleTx) => scheduleNextRecruitmentScan(scheduleTx, now));
    // ponytail: 열린 모집 행을 모두 읽어 판정한다. 열린 모집이 수천 개를 넘으면 조건별 쿼리로 나눈다.
    const rows = await tx.v1TeamRecruitment.findMany({
      where: { closedAt: null },
      select: {
        id: true,
        teamId: true,
        startedAt: true,
        endsAt: true,
        reminderSentAt: true,
        team: {
          select: {
            name: true,
            status: true,
            deletedAt: true,
            joinPolicy: true,
            memberCount: true,
            profile: { select: { memberGoalCount: true } },
          },
        },
      },
      orderBy: [{ endsAt: 'asc' }, { id: 'asc' }],
    });
    let handled = 0;
    for (const row of rows) {
      if (handled >= SCAN_BATCH_SIZE) break;
      const action = recruitmentScanAction(row, row.team, now);
      if (action.kind === 'none') continue;
      handled += 1;
      if (action.kind === 'remind') {
        await this.remind(tx, row, now, claim);
      } else {
        await this.close(tx, row, action.reason, action.notify, now, claim);
      }
    }
  };

  private async remind(tx: Prisma.TransactionClient, row: ScanRow, now: Date, claim: GameOperationClaim) {
    // 운영진이 같은 순간 마감일을 바꾸거나 끝냈으면 endsAt·closedAt 이 바뀌어 0건이다 — 그 경우 안내하지 않는다.
    const claimed = await tx.v1TeamRecruitment.updateMany({
      where: { id: row.id, closedAt: null, endsAt: row.endsAt, reminderSentAt: null },
      data: { reminderSentAt: now },
    });
    if (claimed.count === 0) return;
    const rows = await managerRows(tx, row, 'team_recruitment_ending', { team: row.team.name }, `team-recruitment-ending:${row.id}:${row.endsAt.toISOString()}`);
    await deliverReminderRows(tx, rows, { prefField: 'teamEnabled', webPush: this.webPush, claim, push: !isQuietHour(now) });
  }

  private async close(
    tx: Prisma.TransactionClient,
    row: ScanRow,
    reason: 'expired' | 'team_full' | 'join_closed' | 'team_archived',
    notify: boolean,
    now: Date,
    claim: GameOperationClaim,
  ) {
    const closed = await tx.v1TeamRecruitment.updateMany({
      where: { id: row.id, closedAt: null, endsAt: row.endsAt },
      data: { closedAt: now, closedReason: reason },
    });
    if (closed.count === 0) return;
    await tx.v1StatusChangeLog.create({
      data: {
        targetType: 'team_recruitment',
        targetId: row.id,
        fromStatus: 'open',
        toStatus: 'closed',
        actorType: 'system',
        reason: `recruitment_auto_closed_${reason}`,
      },
    });
    if (!notify || reason === 'team_archived') return;
    const rows = await managerRows(
      tx,
      row,
      'team_recruitment_closed',
      { team: row.team.name, reason: RECRUITMENT_CLOSED_REASON_COPY[reason] },
      `team-recruitment-closed:${row.id}:${row.endsAt.toISOString()}`,
    );
    await deliverReminderRows(tx, rows, { prefField: 'teamEnabled', webPush: this.webPush, claim, push: !isQuietHour(now) });
  }
}

type ScanRow = { id: string; teamId: string; endsAt: Date; team: { name: string } };

async function managerRows(
  tx: Prisma.TransactionClient,
  row: ScanRow,
  type: 'team_recruitment_ending' | 'team_recruitment_closed',
  vars: { team: string; reason?: string },
  keyPrefix: string,
): Promise<ReminderRow[]> {
  const copy = notificationCopyFor(type, 'team', row.teamId, vars);
  const managers = await tx.v1TeamMembership.findMany({
    where: { teamId: row.teamId, status: 'active', role: { in: ['owner', 'manager'] } },
    select: { userId: true },
  });
  return managers.map(({ userId }) => ({
    userId,
    targetType: 'team',
    targetId: row.teamId,
    title: copy.title,
    body: copy.defaultBody,
    deepLink: copy.deepLink,
    businessKey: `${keyPrefix}:${userId}`,
  }));
}

/** 다음 스캔을 10분 슬롯 경계에 예약한다. 슬롯 키가 같으면 행이 하나만 생겨 재시도·워커 다중화에도 안전하다. */
export async function scheduleNextRecruitmentScan(tx: Prisma.TransactionClient, now: Date): Promise<void> {
  const nextSlot = new Date(Math.floor(now.getTime() / SCAN_INTERVAL_MS) * SCAN_INTERVAL_MS + SCAN_INTERVAL_MS);
  await tx.v1OutboxEvent.createMany({
    data: [
      {
        businessKey: `team-recruitment-scan:${nextSlot.toISOString()}`,
        aggregateType: 'V1_TEAM',
        aggregateId: 'team-recruitment-scan',
        type: TEAM_RECRUITMENT_SCAN_TYPE,
        payload: { scheduledFor: nextSlot.toISOString() },
        availableAt: nextSlot,
      },
    ],
    skipDuplicates: true,
  });
}
