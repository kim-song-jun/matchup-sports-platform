import { TEAM_RECRUITMENT_SCAN_TYPE, TeamRecruitmentScanService } from './team-recruitment-scan.service';
import { notificationInserts } from '../../../test/helpers/notification-insert-store';

// 낮 12시(KST 21시 전) — 밤 푸시 보류(isQuietHour)에 걸리지 않는 시각.
const NOW = new Date('2026-12-07T03:00:00.000Z');
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const at = (offsetMs: number) => new Date(NOW.getTime() + offsetMs);

const team = (overrides: Record<string, unknown> = {}) => ({
  name: '마포 FC',
  status: 'active',
  deletedAt: null,
  joinPolicy: 'approval_required',
  memberCount: 8,
  profile: { memberGoalCount: 20 },
  ...overrides,
});

describe('TeamRecruitmentScanService.scanHandler', () => {
  beforeEach(() => jest.useFakeTimers().setSystemTime(NOW));
  afterEach(() => jest.useRealTimers());

  function build(rows: Array<Record<string, unknown>>, updated = 1) {
    const tx = {
      v1TeamRecruitment: {
        findMany: jest.fn(async () => rows.map((row, index) => ({ id: `rec-${index}`, teamId: `team-${index}`, reminderSentAt: null, team: team(), ...row }))),
        updateMany: jest.fn(async () => ({ count: updated })),
      },
      v1StatusChangeLog: { create: jest.fn(async () => ({})) },
      v1TeamMembership: {
        findMany: jest.fn(async ({ where }: { where: { teamId: string } }) => [{ userId: `${where.teamId}-owner` }, { userId: `${where.teamId}-manager` }]),
      },
      v1NotificationPreference: { findMany: jest.fn(async () => []) },
      v1Notification: { findMany: jest.fn(async () => []), createManyAndReturn: notificationInserts() },
    };
    const scheduleTx = { v1OutboxEvent: { createMany: jest.fn(async () => ({ count: 1 })) } };
    const prisma = { $transaction: jest.fn(async (fn: (client: unknown) => unknown) => fn(scheduleTx)) };
    const service = new TeamRecruitmentScanService(prisma as never);
    const run = () => service.scanHandler({ afterCommit: [] } as never, tx as never);
    const notifications = () =>
      (tx.v1Notification.createManyAndReturn.mock.calls as unknown as Array<[{ data: Array<Record<string, string>> }]>).flatMap(([arg]) => arg.data);
    return { tx, scheduleTx, run, notifications };
  }

  it('다음 스캔을 10분 슬롯에 먼저 예약한다', async () => {
    const { scheduleTx, run } = build([]);
    await run();
    expect(scheduleTx.v1OutboxEvent.createMany).toHaveBeenCalledWith({
      data: [expect.objectContaining({ type: TEAM_RECRUITMENT_SCAN_TYPE, businessKey: 'team-recruitment-scan:2026-12-07T03:10:00.000Z' })],
      skipDuplicates: true,
    });
  });

  it('기간이 끝난 모집을 닫고 감사 기록을 남기고 팀장·매니저에게 알린다', async () => {
    const endsAt = at(-HOUR);
    const { tx, run, notifications } = build([{ endsAt }]);
    await run();
    expect(tx.v1TeamRecruitment.updateMany).toHaveBeenCalledWith({
      where: { id: 'rec-0', closedAt: null, endsAt },
      data: { closedAt: NOW, closedReason: 'expired' },
    });
    expect(tx.v1StatusChangeLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ targetType: 'team_recruitment', actorType: 'system', reason: 'recruitment_auto_closed_expired' }),
    });
    expect(notifications()).toEqual([
      expect.objectContaining({
        recipientUserId: 'team-0-owner',
        targetType: 'team',
        targetId: 'team-0',
        title: '팀원 모집이 끝났어요',
        body: '"마포 FC" · 30일이 지나 모집이 끝났어요. 운영 메뉴에서 다시 시작할 수 있어요.',
        deepLink: '/teams/team-0',
        businessKey: `team-recruitment-closed:rec-0:${endsAt.toISOString()}:team-0-owner`,
      }),
      expect.objectContaining({ recipientUserId: 'team-0-manager' }),
    ]);
  });

  it('정원이 차면 기간이 남아도 닫고 그 이유로 알린다', async () => {
    const { tx, run, notifications } = build([{ endsAt: at(20 * DAY), team: team({ memberCount: 20 }) }]);
    await run();
    expect(tx.v1TeamRecruitment.updateMany.mock.calls[0]).toEqual([expect.objectContaining({ data: { closedAt: NOW, closedReason: 'team_full' } })]);
    expect(notifications()[0]).toMatchObject({ body: '"마포 FC" · 정원이 다 차서 모집을 끝냈어요.' });
  });

  it('해체된 팀은 조용히 닫는다', async () => {
    const { tx, run } = build([{ endsAt: at(20 * DAY), team: team({ status: 'archived' }) }]);
    await run();
    expect(tx.v1TeamRecruitment.updateMany.mock.calls[0]).toEqual([expect.objectContaining({ data: { closedAt: NOW, closedReason: 'team_archived' } })]);
    expect(tx.v1Notification.createManyAndReturn).not.toHaveBeenCalled();
  });

  it('끝나기 3일 전이면 한 번 연장 안내를 보낸다 — 키에 끝나는 시각이 있어 연장 뒤 다시 안내할 수 있다', async () => {
    const endsAt = at(2 * DAY);
    const { tx, run, notifications } = build([{ endsAt }]);
    await run();
    expect(tx.v1TeamRecruitment.updateMany).toHaveBeenCalledWith({
      where: { id: 'rec-0', closedAt: null, endsAt, reminderSentAt: null },
      data: { reminderSentAt: NOW },
    });
    expect(notifications()[0]).toMatchObject({
      title: '팀원 모집이 3일 뒤 끝나요',
      body: '"마포 FC" · 계속 모집하려면 운영 메뉴에서 30일 연장해 주세요.',
      businessKey: `team-recruitment-ending:rec-0:${endsAt.toISOString()}:team-0-owner`,
    });
  });

  it('운영진이 같은 순간 연장·종료해 행이 바뀌었으면(0건) 알리지 않는다', async () => {
    const { tx, run } = build([{ endsAt: at(-HOUR) }, { endsAt: at(DAY) }], 0);
    await run();
    expect(tx.v1TeamRecruitment.updateMany).toHaveBeenCalledTimes(2);
    expect(tx.v1StatusChangeLog.create).not.toHaveBeenCalled();
    expect(tx.v1Notification.createManyAndReturn).not.toHaveBeenCalled();
  });

  it('기간이 넉넉하거나 이미 안내한 모집은 건드리지 않는다', async () => {
    const { tx, run } = build([{ endsAt: at(20 * DAY) }, { endsAt: at(DAY), reminderSentAt: at(-DAY) }]);
    await run();
    expect(tx.v1TeamRecruitment.updateMany).not.toHaveBeenCalled();
  });
});
