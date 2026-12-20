/**
 * notifications.service.spec.ts
 *
 * Service-layer contract tests for NotificationsService.
 * Each test asserts real observable behaviour: guard throws, state
 * transition is correct, computed value is right, idempotency holds.
 * No test merely verifies that a mock was called with what we told it to return.
 */
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma, V1CompetitionKind } from '@prisma/client';
import { Test, TestingModule } from '@nestjs/testing';
import { getLoggerToken } from 'nestjs-pino';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService, notificationCopyFor } from './notifications.service';
import { REALTIME_NOTIFIER } from './realtime-notifier.port';
import { WebPushService } from './web-push.service';

const user = {
  id: 'user-1',
  email: 'tester@teameet.v1',
  accountStatus: 'active' as const,
  onboardingStatus: 'completed' as const,
};

it('cancelled team-match notifications link to the list rather than the now-hidden detail', () => {
  expect(notificationCopyFor('team_match_cancelled', 'team_match', 'cancelled-fixture').deepLink).toBe('/team-matches');
});

function makeNotification(overrides: Record<string, unknown> = {}) {
  return {
    id: 'notif-1',
    recipientUserId: 'user-1',
    targetType: 'match' as const,
    targetId: 'match-1',
    title: '매치 신청이 도착했어요',
    body: null,
    deepLink: '/matches/match-1',
    readAt: null,
    createdAt: new Date('2026-06-14T10:00:00Z'),
    updatedAt: new Date('2026-06-14T10:00:00Z'),
    ...overrides,
  };
}

/**
 * Prisma where 를 실제로 평가한다(같음·startsWith·in·gte) — 줄·알림을 고르는 조건이 하나라도 빠지면
 * 다른 팀·다른 사람·다른 초대의 알림을 건드리는데, 호출 인자만 보는 단언으로는 그걸 못 잡는다.
 */
function whereMatches(row: Record<string, unknown>, where: Record<string, unknown>): boolean {
  return Object.entries(where).every(([key, expected]) => {
    const actual = row[key];
    if (expected === null || typeof expected !== 'object' || expected instanceof Date) {
      return actual instanceof Date && expected instanceof Date ? actual.getTime() === expected.getTime() : actual === expected;
    }
    const filter = expected as { startsWith?: string; in?: unknown[]; gte?: Date };
    if (filter.startsWith !== undefined) return typeof actual === 'string' && actual.startsWith(filter.startsWith);
    if (filter.in !== undefined) return filter.in.includes(actual);
    if (filter.gte !== undefined) return actual instanceof Date && actual.getTime() >= filter.gte.getTime();
    throw new Error(`unsupported where filter on ${key}`);
  });
}

describe('NotificationsService', () => {
  let service: NotificationsService;
  let prisma: {
    $transaction: jest.Mock;
    v1NotificationPreference: { findUnique: jest.Mock; upsert: jest.Mock };
    v1Notification: {
      create: jest.Mock;
      findUnique: jest.Mock;
      findFirst: jest.Mock;
      findMany: jest.Mock;
      update: jest.Mock;
      updateMany: jest.Mock;
      count: jest.Mock;
    };
    v1TeamMatch: { findUnique: jest.Mock };
    v1TeamSchedule: { findUnique: jest.Mock };
    v1Team: { findUnique: jest.Mock };
    v1TeamMembership: { findMany: jest.Mock };
    v1TeamJoinApplication: { count: jest.Mock; findFirst: jest.Mock };
    v1TeamInvitation: { count: jest.Mock; findUnique: jest.Mock };
  };

  const realtimeNotifier = { emitToUser: jest.fn() };
  const webPushService = { sendToUser: jest.fn().mockResolvedValue(undefined) };
  const logger = { warn: jest.fn(), error: jest.fn(), info: jest.fn(), debug: jest.fn() };

  beforeEach(async () => {
    prisma = {
      $transaction: jest.fn(),
      v1NotificationPreference: {
        findUnique: jest.fn(),
        upsert: jest.fn(),
      },
      v1Notification: {
        create: jest.fn(),
        findUnique: jest.fn(),
        findFirst: jest.fn(),
        findMany: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
        count: jest.fn().mockResolvedValue(0),
      },
      v1TeamMatch: { findUnique: jest.fn().mockResolvedValue(null) },
      v1TeamSchedule: { findUnique: jest.fn().mockResolvedValue(null) },
      v1Team: { findUnique: jest.fn().mockResolvedValue({ name: '마포 FC' }) },
      v1TeamMembership: { findMany: jest.fn().mockResolvedValue([]) },
      v1TeamJoinApplication: { count: jest.fn(), findFirst: jest.fn() },
      v1TeamInvitation: { count: jest.fn(), findUnique: jest.fn() },
    };
    // 팀·팀매치 알림은 밤에 푸시를 보류한다 — 시각에 따라 결과가 갈리지 않게 한낮(KST 12시)으로 고정한다.
    jest.useFakeTimers({ now: new Date('2026-06-14T03:00:00Z'), doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] });

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        NotificationsService,
        { provide: PrismaService, useValue: prisma },
        { provide: REALTIME_NOTIFIER, useValue: realtimeNotifier },
        { provide: WebPushService, useValue: webPushService },
        { provide: getLoggerToken(NotificationsService.name), useValue: logger },
      ],
    }).compile();

    service = module.get(NotificationsService);
  });

  afterEach(() => {
    jest.clearAllMocks();
    jest.useRealTimers();
  });

  // ─── emitNotification ──────────────────────────────────────────────────────

  it('선호도 row 없을 때 알림을 생성한다 (기본값 활성)', async () => {
    prisma.v1NotificationPreference.findUnique.mockResolvedValue(null); // no pref row
    // 저장한 행을 그대로 돌려준다 — 푸시는 저장된 제목·본문을 싣는다.
    prisma.v1Notification.create.mockImplementation(async ({ data }) => makeNotification(data));

    await service.emitNotification('user-1', 'match_application_received', 'match-1');

    // Must flush the fire-and-forget promise
    await new Promise(setImmediate);

    expect(prisma.v1Notification.create).toHaveBeenCalledTimes(1);
    expect(prisma.v1Notification.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          recipientUserId: 'user-1',
          targetType: 'match',
          targetId: 'match-1',
          title: '매치 신청이 도착했어요',
          deepLink: '/matches/match-1',
        }),
      }),
    );
    expect(webPushService.sendToUser).toHaveBeenCalledWith('user-1', {
      notificationId: 'notif-1',
      title: expect.any(String),
      body: expect.any(String),
      url: '/matches/match-1',
    });
  });

  it('문의 답변 알림을 중요 알림으로 분류하고 canonical 문의 상세 경로로 push fan-out 한다', async () => {
    prisma.v1NotificationPreference.findUnique.mockResolvedValue({ importantEnabled: true });
    prisma.v1Notification.create.mockResolvedValue(
      makeNotification({
        id: 'inquiry-notification-1',
        targetType: 'inquiry',
        targetId: 'inquiry-1',
        title: '문의에 답변이 등록됐어요',
        body: '답변 내용을 확인해 주세요.',
        deepLink: '/my/inquiries/inquiry-1',
      }),
    );

    await service.emitNotification('user-1', 'inquiry_answered', 'inquiry-1');
    await new Promise(setImmediate);

    expect(prisma.v1NotificationPreference.findUnique).toHaveBeenCalledWith({
      where: { userId: 'user-1' },
      select: { importantEnabled: true },
    });
    expect(prisma.v1Notification.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        recipientUserId: 'user-1',
        targetType: 'inquiry',
        targetId: 'inquiry-1',
        deepLink: '/my/inquiries/inquiry-1',
      }),
    });
    expect(webPushService.sendToUser).toHaveBeenCalledWith('user-1', {
      notificationId: 'inquiry-notification-1',
      title: '문의에 답변이 등록됐어요',
      body: '답변 내용을 확인해 주세요.',
      url: '/my/inquiries/inquiry-1',
    });
  });

  it('소셜 연결 보안 알림은 알림 설정과 무관하게 호출자 트랜잭션 안에서 system 타입·설정 화면 딥링크로 만든다', async () => {
    // 모든 알림을 끈 사람에게도 "내 계정에 로그인 수단이 붙었다"는 알림은 남아야 한다.
    prisma.v1NotificationPreference.findUnique.mockResolvedValue({ importantEnabled: false, activityEnabled: false });
    prisma.v1Notification.findUnique.mockResolvedValue(null);
    prisma.v1Notification.create.mockImplementation(async ({ data }) => makeNotification(data));
    const tx = prisma as unknown as Prisma.TransactionClient;

    const created = await service.createInTransaction(tx, 'user-1', 'social_identity_linked', {
      vars: { name: '카카오' },
      businessKey: 'social-link:identity-1',
    });

    expect(created).toMatchObject({ targetType: 'system', deepLink: '/my/settings' });
    expect(prisma.v1Notification.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        recipientUserId: 'user-1',
        businessKey: 'social-link:identity-1:user-1',
        targetType: 'system',
        title: '로그인 수단이 연결됐어요',
        body: '카카오 로그인이 연결됐어요. 본인이 아니라면 고객센터로 문의해 주세요.',
        deepLink: '/my/settings',
      }),
    });
    expect(prisma.v1NotificationPreference.findUnique).not.toHaveBeenCalled();
  });

  it('로그인 수단 해제 보안 알림도 알림 설정과 무관하게 만들고 설정 화면으로 보낸다', async () => {
    prisma.v1NotificationPreference.findUnique.mockResolvedValue({ importantEnabled: false, activityEnabled: false });
    prisma.v1Notification.findUnique.mockResolvedValue(null);
    prisma.v1Notification.create.mockImplementation(async ({ data }) => makeNotification(data));

    const created = await service.createInTransaction(prisma as unknown as Prisma.TransactionClient, 'user-1', 'social_identity_unlinked', {
      vars: { name: '이메일·비밀번호' },
      businessKey: 'login-method-removed:identity-1:3',
    });

    expect(created).toMatchObject({ targetType: 'system', targetId: null, deepLink: '/my/settings' });
    expect(prisma.v1Notification.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        recipientUserId: 'user-1',
        businessKey: 'login-method-removed:identity-1:3:user-1',
        title: '로그인 수단이 해제됐어요',
        body: '이메일·비밀번호 로그인이 해제됐어요. 다른 기기는 로그아웃됐어요. 본인이 아니라면 고객센터로 문의해 주세요.',
      }),
    });
    expect(prisma.v1NotificationPreference.findUnique).not.toHaveBeenCalled();
  });

  it('운영자 번호 해제 알림은 알림 설정과 무관하게 만들고 휴대폰 인증 화면으로 보낸다', async () => {
    prisma.v1NotificationPreference.findUnique.mockResolvedValue({ importantEnabled: false, activityEnabled: false });
    prisma.v1Notification.findUnique.mockResolvedValue(null);
    prisma.v1Notification.create.mockImplementation(async ({ data }) => makeNotification(data));

    const created = await service.createInTransaction(prisma as unknown as Prisma.TransactionClient, 'user-1', 'phone_released_by_operator', {
      businessKey: 'phone-release:log-1',
    });

    expect(created).toMatchObject({ targetType: 'system', targetId: null, deepLink: '/my/phone-verify' });
    expect(prisma.v1Notification.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        recipientUserId: 'user-1',
        businessKey: 'phone-release:log-1:user-1',
        title: '휴대폰 번호가 해제됐어요',
        body: '운영자가 이 계정의 휴대폰 번호를 해제했어요. 계정은 그대로이고, 휴대폰 번호를 다시 인증해 주세요.',
      }),
    });
    expect(prisma.v1NotificationPreference.findUnique).not.toHaveBeenCalled();
  });

  it('이메일 변경 보안 알림은 알림 설정과 무관하게 가린 새 주소를 싣고 설정 화면으로 보낸다', async () => {
    prisma.v1NotificationPreference.findUnique.mockResolvedValue({ importantEnabled: false, activityEnabled: false });
    prisma.v1Notification.create.mockImplementation(async ({ data }) => makeNotification(data));

    const created = await service.createInTransaction(prisma as unknown as Prisma.TransactionClient, 'user-1', 'email_changed', {
      vars: { name: 'ne***@example.com' },
    });

    expect(created).toMatchObject({ targetType: 'system', targetId: null, deepLink: '/my/settings' });
    expect(prisma.v1Notification.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        recipientUserId: 'user-1',
        targetType: 'system',
        title: '계정 이메일이 바뀌었어요',
        body: '이메일이 ne***@example.com(으)로 바뀌었어요. 본인이 아니라면 고객센터로 문의해 주세요.',
        deepLink: '/my/settings',
      }),
    });
    expect(prisma.v1NotificationPreference.findUnique).not.toHaveBeenCalled();
  });

  it('같은 businessKey 의 보안 알림이 이미 있으면 두 번 만들지 않는다', async () => {
    prisma.v1Notification.findUnique.mockResolvedValue({ id: 'existing' });

    const created = await service.createInTransaction(prisma as unknown as Prisma.TransactionClient, 'user-1', 'social_identity_linked', {
      vars: { name: 'Apple' },
      businessKey: 'social-link:identity-1',
    });

    expect(created).toBeNull();
    expect(prisma.v1Notification.create).not.toHaveBeenCalled();
  });

  it('커밋 뒤 전달은 실시간으로 알리고, 전달이 실패해도 던지지 않는다', async () => {
    const notification = makeNotification({ targetType: 'system', targetId: null, deepLink: '/my/settings' });
    realtimeNotifier.emitToUser.mockImplementationOnce(() => {
      throw new Error('socket down');
    });

    expect(() => service.deliverCreated('user-1', 'social_identity_linked', notification)).not.toThrow();
    await new Promise(setImmediate);

    expect(realtimeNotifier.emitToUser).toHaveBeenCalledWith('user-1', 'notification:new', notification);
    expect(webPushService.sendToUser).toHaveBeenCalledWith('user-1', expect.objectContaining({ url: '/my/settings' }));
  });

  it('사용자가 해당 카테고리를 비활성화했을 때 알림 DB row를 생성하지 않는다', async () => {
    // matchEnabled = false → match_application_received must be suppressed
    prisma.v1NotificationPreference.findUnique.mockResolvedValue({ matchEnabled: false });
    prisma.v1Notification.create.mockResolvedValue(makeNotification());

    await service.emitNotification('user-1', 'match_application_received', 'match-1');

    await new Promise(setImmediate);

    expect(prisma.v1Notification.create).not.toHaveBeenCalled();
  });

  it('match_no_show 알림은 매치 알림 설정을 따르고 매치 상세로 연결된다', async () => {
    prisma.v1NotificationPreference.findUnique.mockResolvedValue({ matchEnabled: false });
    await service.emitNotification('user-1', 'match_no_show', 'match-1');
    await new Promise(setImmediate);
    expect(prisma.v1Notification.create).not.toHaveBeenCalled();

    prisma.v1NotificationPreference.findUnique.mockResolvedValue(null);
    prisma.v1Notification.create.mockResolvedValue(makeNotification());
    await service.emitNotification('user-1', 'match_no_show', 'match-1');
    await new Promise(setImmediate);
    expect(prisma.v1Notification.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          targetType: 'match',
          title: '매치 불참으로 기록됐어요',
          deepLink: '/matches/match-1',
        }),
      }),
    );
  });

  it('match_participant_removed 알림은 매치 알림 설정을 따르고 사유가 담긴 본문으로 매치 상세에 연결된다', async () => {
    prisma.v1NotificationPreference.findUnique.mockResolvedValue({ matchEnabled: false });
    await service.emitNotification('user-1', 'match_participant_removed', 'match-1');
    await new Promise(setImmediate);
    expect(prisma.v1Notification.create).not.toHaveBeenCalled();

    prisma.v1NotificationPreference.findUnique.mockResolvedValue(null);
    prisma.v1Notification.create.mockResolvedValue(makeNotification());
    await service.emitNotification('user-1', 'match_participant_removed', 'match-1', '"주말 풋살" 매치 승인이 취소됐어요. 사유: 인원 조정');
    await new Promise(setImmediate);
    expect(prisma.v1Notification.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          targetType: 'match',
          title: '매치 참가 승인이 취소됐어요',
          body: '"주말 풋살" 매치 승인이 취소됐어요. 사유: 인원 조정',
          deepLink: '/matches/match-1',
        }),
      }),
    );
  });

  it('알림 DB 쓰기 실패가 호출자에게 에러를 전파하지 않는다 (fire-and-forget)', async () => {
    // Even when create throws, emitNotification itself must resolve cleanly
    prisma.v1NotificationPreference.findUnique.mockResolvedValue(null);
    prisma.v1Notification.create.mockRejectedValue(new Error('DB connection lost'));

    // Should not throw
    await expect(
      service.emitNotification('user-1', 'match_application_received', 'match-1'),
    ).resolves.toBeUndefined();

    // Let the fire-and-forget promise settle
    await new Promise(setImmediate);

    // create was attempted (the failure was swallowed)
    expect(prisma.v1Notification.create).toHaveBeenCalledTimes(1);
  });

  it('tournament 이벤트는 activityEnabled 선호도 필드를 사용한다', async () => {
    // activityEnabled=false → tournament_registration_confirmed should be suppressed
    prisma.v1NotificationPreference.findUnique.mockResolvedValue({ activityEnabled: false });

    await service.emitNotification('user-1', 'tournament_registration_confirmed', 'tournament-1');
    await new Promise(setImmediate);

    expect(prisma.v1Notification.create).not.toHaveBeenCalled();
  });

  it.each([
    ['tournament_registration_submitted', '리그 신청이 접수됐어요', '대회 신청이 접수됐어요'],
    ['tournament_registration_confirmed', '리그 참가가 확정됐어요', '대회 참가가 확정됐어요'],
    ['tournament_registration_cancelled', '리그 참가가 취소됐어요', '대회 참가가 취소됐어요'],
  ] as const)('%s 제목은 정규 리그 신청에서만 리그로 나간다', async (type, leagueTitle, tournamentTitle) => {
    prisma.v1NotificationPreference.findUnique.mockResolvedValue(null);
    prisma.v1Notification.create.mockResolvedValue(makeNotification());

    await service.emitNotification('user-1', type, 'c-1', '본문', { competitionKind: 'regular_league' });
    await service.emitNotification('user-1', type, 'c-2', '본문', { competitionKind: 'regular_tournament' });
    await service.emitNotification('user-1', type, 'c-3', '본문', { competitionKind: null });
    await service.emitNotification('user-1', type, 'c-4', '본문');
    await new Promise(setImmediate);

    const titles = new Map(
      prisma.v1Notification.create.mock.calls.map(([args]: [{ data: { targetId: string; title: string } }]) => [
        args.data.targetId,
        args.data.title,
      ]),
    );
    expect(titles.get('c-1')).toBe(leagueTitle);
    expect(titles.get('c-2')).toBe(tournamentTitle);
    expect(titles.get('c-3')).toBe(tournamentTitle);
    expect(titles.get('c-4')).toBe(tournamentTitle);
  });

  it('body를 넘기지 않으면 이벤트 기본 body(EVENT_BODIES)로 채워진다', async () => {
    prisma.v1NotificationPreference.findUnique.mockResolvedValue(null);
    prisma.v1Notification.create.mockResolvedValue(makeNotification());

    await service.emitNotification('user-1', 'match_application_received', 'match-1');
    await new Promise(setImmediate);

    expect(prisma.v1Notification.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          body: '매치 신청을 확인해 주세요.',
        }),
      }),
    );
  });

  it('대회 후기 요청 알림은 제목이 부탁을 한 번만 하고 본문 자리에는 대회 이름이 들어간다', async () => {
    prisma.v1NotificationPreference.findUnique.mockResolvedValue(null);
    prisma.v1Notification.create.mockResolvedValue(makeNotification());

    await service.emitNotification('user-1', 'tournament_completed_review_request', 'tour-1', undefined, {
      vars: { title: '봄 풋살 대회' },
    });
    await new Promise(setImmediate);

    expect(prisma.v1Notification.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ title: '대회 후기를 남겨 주세요', body: '봄 풋살 대회' }),
      }),
    );
  });

  it('호출부가 body를 명시하면 기본값 대신 그 값이 저장된다', async () => {
    prisma.v1NotificationPreference.findUnique.mockResolvedValue(null);
    prisma.v1Notification.create.mockResolvedValue(makeNotification());

    await service.emitNotification(
      'user-1',
      'match_application_received',
      'match-1',
      '"주말 풋살 모임" 매치 신청을 확인해 주세요.',
    );
    await new Promise(setImmediate);

    expect(prisma.v1Notification.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          body: '"주말 풋살 모임" 매치 신청을 확인해 주세요.',
        }),
      }),
    );
  });

  it('emits notification:new to the recipient after creating the row', async () => {
    prisma.v1NotificationPreference.findUnique.mockResolvedValue(null);
    prisma.v1Notification.create.mockResolvedValue(makeNotification({ id: 'notif-2' }));

    await service.emitNotification('user-1', 'match_application_received', 'match-1');

    // Must flush the fire-and-forget promise
    await new Promise(setImmediate);

    expect(realtimeNotifier.emitToUser).toHaveBeenCalledWith(
      'user-1',
      'notification:new',
      expect.objectContaining({ id: 'notif-2' }),
    );
  });

  it('알림톡 내용을 받은 알림은 커밋된 알림 행의 푸시에 그대로 넘긴다 — 없는 알림은 넘기지 않는다', async () => {
    prisma.v1NotificationPreference.findUnique.mockResolvedValue(null);
    prisma.v1Notification.create.mockResolvedValue(makeNotification({ id: 'notif-alim' }));
    const alimtalk = { template: 'day_before' as const, prefField: 'matchEnabled' as const, match: '금요일 풋살', when: '12/20 (일) 19:00', place: null };

    await service.emitNotification('user-1', 'match_application_received', 'match-1', undefined, { alimtalk });
    await new Promise(setImmediate);
    expect(webPushService.sendToUser).toHaveBeenCalledWith('user-1', expect.objectContaining({ notificationId: 'notif-alim', alimtalk }));

    webPushService.sendToUser.mockClear();
    await service.emitNotification('user-1', 'match_application_received', 'match-1');
    await new Promise(setImmediate);
    expect(webPushService.sendToUser.mock.calls[0][1].alimtalk).toBeUndefined();
  });

  it('calls WebPushService.sendToUser alongside the socket emit', async () => {
    // Note: the plan's original test used the nonexistent event type 'match_join'
    // and asserted a title ('알림 제목') the service can never produce — title is
    // always looked up from the fixed EVENT_TITLES map (keyed by the real
    // NotificationEventType), never read back off the mocked created row. Using
    // a real event type here and asserting its real EVENT_TITLES value.
    prisma.v1NotificationPreference.findUnique.mockResolvedValue(null);
    prisma.v1Notification.create.mockResolvedValue(makeNotification({ id: 'notif-3' }));

    await service.emitNotification('user-1', 'match_application_received', 'match-1');
    await new Promise(setImmediate);

    expect(webPushService.sendToUser).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ title: '매치 신청이 도착했어요' }),
    );
  });

  it('logs a structured warning (without throwing) when WebPushService.sendToUser rejects', async () => {
    prisma.v1NotificationPreference.findUnique.mockResolvedValue(null);
    prisma.v1Notification.create.mockResolvedValue(makeNotification({ id: 'notif-4' }));
    const pushError = new Error('vapid send failed');
    webPushService.sendToUser.mockRejectedValueOnce(pushError);

    await service.emitNotification('user-1', 'match_application_received', 'match-1');
    await new Promise(setImmediate);

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'user-1', err: pushError }),
      '푸시 알림 발송 실패',
    );
  });

  it('still attempts WebPushService.sendToUser when the realtime notifier throws synchronously', async () => {
    // Isolation contract mirrored from ChatService.sendMessage: a realtime-emit failure
    // must not prevent the independent web-push attempt from being made.
    prisma.v1NotificationPreference.findUnique.mockResolvedValue(null);
    prisma.v1Notification.create.mockResolvedValue(makeNotification({ id: 'notif-5' }));
    const emitError = new Error('socket not connected');
    realtimeNotifier.emitToUser.mockImplementationOnce(() => {
      throw emitError;
    });

    await service.emitNotification('user-1', 'match_application_received', 'match-1');
    await new Promise(setImmediate);

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'user-1', err: emitError }),
      '실시간 알림 전송 실패',
    );
    // The web-push attempt must still have gone through despite the emit failure.
    expect(webPushService.sendToUser).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ title: '매치 신청이 도착했어요' }),
    );
  });

  it('team invitation received notifications deep-link to the invitation inbox, not the team page', async () => {
    prisma.v1NotificationPreference.findUnique.mockResolvedValue(null);
    prisma.v1Notification.create.mockResolvedValue(makeNotification());

    await service.emitNotification('invitee-1', 'team_invitation_received', 'team-1');
    await new Promise(setImmediate);

    expect(prisma.v1Notification.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          recipientUserId: 'invitee-1',
          targetType: 'team',
          targetId: 'team-1',
          deepLink: '/my/invitations',
        }),
      }),
    );
  });

  // 완료 알림의 본문은 "리뷰를 남겨보세요!"인데 링크는 매치 상세(/matches/:id, /team-matches/:id)로
  // 가고 있었다 — 그 화면엔 후기 작성 CTA가 없어 알림을 눌러도 후기를 쓸 수 없었다(막다른 길).
  // 세 완료/종료 알림이 각각 실제로 후기를 쓸 수 있는 화면으로 가는지 고정한다.
  it.each([
    ['match_completed' as const, 'match-1', '/my/reviews/match/match-1'],
    ['team_match_completed' as const, 'tm-1', '/my/reviews/team_match/tm-1'],
    ['tournament_completed_review_request' as const, 'tour-1', '/tournaments/tour-1/awards'],
  ])('%s 알림은 실제 후기 작성 화면으로 딥링크한다', async (type, targetId, expectedDeepLink) => {
    prisma.v1NotificationPreference.findUnique.mockResolvedValue(null);
    prisma.v1Notification.create.mockResolvedValue(makeNotification());

    await service.emitNotification('user-1', type, targetId, undefined, { vars: { title: '봄 풋살 대회' } });
    await new Promise(setImmediate);

    expect(prisma.v1Notification.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ deepLink: expectedDeepLink }),
      }),
    );
  });

  // 리그 결과 확정 알림은 결과 영수증 화면(경기 상세가 아니라 확정 결과를 보여주는
  // 화면)으로 딥링크한다. Task 166 이 이의 알림 4종을 없애 남은 것은 이 하나다.
  it.each([
    ['league_team_match_completed' as const, 'tm-1', '/team-matches/tm-1/result'],
  ])('%s 알림은 결과 영수증 화면으로 딥링크한다', async (type, targetId, expectedDeepLink) => {
    prisma.v1NotificationPreference.findUnique.mockResolvedValue(null);
    prisma.v1Notification.create.mockResolvedValue(makeNotification());

    await service.emitNotification('user-1', type, targetId);
    await new Promise(setImmediate);

    expect(prisma.v1Notification.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ deepLink: expectedDeepLink, targetType: 'team_match' }),
      }),
    );
  });

  // MD-QA #79 — 확정된 대회 경기 결과를 정정하면 보내는 알림. 매핑 함수 셋이 모두 파일 로컬이고 말미 폴백이 있어
  // (targetType → 'team_match', 딥링크 → /team-matches/…, 선호도 → activityEnabled) 분기를 빠뜨리면 조용히 샌다.
  describe('player_suspension_* 알림 매핑', () => {
    it.each([
      ['player_suspension_notice', '다음 경기에 못 뛰는 선수가 있어요'],
      ['player_suspension_warning', '경고 한 장이면 정지인 선수가 있어요'],
    ] as const)("%s 는 팀 알림이고 팀 경기 알림 설정을 따른다", async (type, title) => {
      prisma.v1NotificationPreference.findUnique.mockResolvedValue(null);
      prisma.v1Notification.create.mockResolvedValue(makeNotification());
      await service.emitNotification('user-1', type, 'team-1');
      await new Promise(setImmediate);
      expect(prisma.v1Notification.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ targetType: 'team', targetId: 'team-1', title }) }),
      );

      jest.clearAllMocks();
      prisma.v1NotificationPreference.findUnique.mockResolvedValue({ teamMatchEnabled: false, activityEnabled: true });
      await service.emitNotification('user-1', type, 'team-1');
      await new Promise(setImmediate);
      expect(prisma.v1Notification.create).not.toHaveBeenCalled();
    });
  });

  describe('tournament_match_result_corrected 알림 매핑', () => {
    it("targetType 이 'tournament' 이고 딥링크가 경기 상세로 가며 제목이 '정정'을 말한다", async () => {
      prisma.v1NotificationPreference.findUnique.mockResolvedValue(null);
      prisma.v1Notification.create.mockResolvedValue(makeNotification());

      await service.emitNotification('user-1', 'tournament_match_result_corrected', 'tour-1:fixture-1');
      await new Promise(setImmediate);

      expect(prisma.v1Notification.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            targetType: 'tournament',
            deepLink: '/tournaments/tour-1/matches/fixture-1',
            title: '대회 경기 결과가 정정됐어요',
            body: '정정된 경기 결과를 확인해 보세요.',
          }),
        }),
      );
    });

    it('activityEnabled 를 끈 사용자에게는 발송되지 않는다', async () => {
      prisma.v1NotificationPreference.findUnique.mockResolvedValue({ activityEnabled: false });

      await service.emitNotification('user-1', 'tournament_match_result_corrected', 'tour-1:fixture-1');
      await new Promise(setImmediate);

      expect(prisma.v1Notification.create).not.toHaveBeenCalled();
    });
  });

  describe('competition_fixture_* 경기 일정 알림 매핑', () => {
    const vars = { title: '마포 주말 리그', matchup: '9/30 (수) 01:10 · vs 합정 FC · 상암구장' };
    async function emit(type: 'competition_fixture_scheduled' | 'competition_fixture_changed', targetId: string, competitionKind: V1CompetitionKind) {
      prisma.v1Notification.create.mockResolvedValue(makeNotification());
      await service.emitNotification('user-1', type, targetId, undefined, { vars, competitionKind, businessKey: 'fixture-schedule:c1:digest' });
      await new Promise(setImmediate);
    }

    it('리그 경기는 team_match 대상이고 /team-matches/:id 로 가며, 제목은 리그 이름과 상태, 본문은 일시·상대·장소다', async () => {
      prisma.v1NotificationPreference.findUnique.mockResolvedValue(null);
      await emit('competition_fixture_scheduled', 'fixture-1', V1CompetitionKind.regular_league);

      expect(prisma.v1Notification.create).toHaveBeenCalledWith({
        data: {
          recipientUserId: 'user-1',
          targetType: 'team_match',
          targetId: 'fixture-1',
          title: '마포 주말 리그 경기 일정이 정해졌어요',
          body: '9/30 (수) 01:10 · vs 합정 FC · 상암구장',
          deepLink: '/team-matches/fixture-1',
          businessKey: 'fixture-schedule:c1:digest:user-1',
        },
      });
    });

    it('대회 경기는 tournament 대상이고 "대회:경기" 복합 id 로 경기 상세에 닿는다 — 바뀐 일정은 제목이 바뀌었다고 말한다', async () => {
      prisma.v1NotificationPreference.findUnique.mockResolvedValue(null);
      await emit('competition_fixture_changed', 'tour-1:fixture-1', V1CompetitionKind.regular_tournament);

      expect(prisma.v1Notification.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          targetType: 'tournament',
          targetId: 'tour-1:fixture-1',
          title: '마포 주말 리그 경기 일정이 바뀌었어요',
          deepLink: '/tournaments/tour-1/matches/fixture-1',
        }),
      });
    });

    it('팀 경기 알림 설정(teamMatchEnabled)을 따른다 — 끄면 안 만들고, 다른 축(activityEnabled)만 꺼도 만든다', async () => {
      prisma.v1NotificationPreference.findUnique.mockResolvedValue({ teamMatchEnabled: false, activityEnabled: true });
      await emit('competition_fixture_scheduled', 'fixture-1', V1CompetitionKind.regular_league);
      expect(prisma.v1Notification.create).not.toHaveBeenCalled();

      prisma.v1NotificationPreference.findUnique.mockResolvedValue({ teamMatchEnabled: true, activityEnabled: false });
      await emit('competition_fixture_scheduled', 'fixture-1', V1CompetitionKind.regular_league);
      expect(prisma.v1Notification.create).toHaveBeenCalledTimes(1);
    });

    it('같은 businessKey 가 이미 있는 수신자에게는 다시 보내지 않는다', async () => {
      prisma.v1NotificationPreference.findUnique.mockResolvedValue(null);
      prisma.v1Notification.findUnique.mockResolvedValue({ id: 'existing' });
      await emit('competition_fixture_scheduled', 'fixture-1', V1CompetitionKind.regular_league);

      expect(prisma.v1Notification.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { businessKey: 'fixture-schedule:c1:digest:user-1' } }));
      expect(prisma.v1Notification.create).not.toHaveBeenCalled();
    });

    it('밤에는 대회 경기 알림도 경기 시작 시각(복합 id 의 경기)으로 푸시 여부를 가른다', async () => {
      jest.setSystemTime(new Date('2026-06-14T14:00:00Z')); // KST 23:00
      prisma.v1NotificationPreference.findUnique.mockResolvedValue(null);
      prisma.v1TeamMatch.findUnique.mockResolvedValue({ startAt: new Date('2026-06-14T22:00:00Z') }); // 다음 날 07:00
      await emit('competition_fixture_scheduled', 'tour-1:fixture-1', V1CompetitionKind.regular_tournament);

      expect(prisma.v1TeamMatch.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'fixture-1' } }));
      expect(webPushService.sendToUser).toHaveBeenCalledTimes(1);

      jest.clearAllMocks();
      prisma.v1NotificationPreference.findUnique.mockResolvedValue(null);
      prisma.v1TeamMatch.findUnique.mockResolvedValue({ startAt: new Date('2026-06-15T05:00:00Z') }); // 다음 날 14:00
      await emit('competition_fixture_scheduled', 'tour-1:fixture-1', V1CompetitionKind.regular_tournament);

      expect(prisma.v1Notification.create).toHaveBeenCalledTimes(1);
      expect(webPushService.sendToUser).not.toHaveBeenCalled();
    });
  });

  // team_match_completed(일반 팀매치) 문구·링크는 이 태스크로 인해 한 글자도 바뀌면 안 된다
  // -- 리그 전용 형제 타입을 새로 추가했을 뿐 기존 타입은 그대로다(회귀 고정).
  it('team_match_completed(일반) 문구·링크는 리그 전용 타입 추가 이후에도 그대로다', async () => {
    prisma.v1NotificationPreference.findUnique.mockResolvedValue(null);
    prisma.v1Notification.create.mockResolvedValue(makeNotification());

    await service.emitNotification('user-1', 'team_match_completed', 'tm-1');
    await new Promise(setImmediate);

    expect(prisma.v1Notification.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          title: '팀매치가 완료됐어요. 리뷰를 남겨보세요!',
          body: '팀매치 리뷰를 남겨보세요.',
          deepLink: '/my/reviews/team_match/tm-1',
        }),
      }),
    );
  });

  // ─── tournament_record_consent_invite 딥링크 (Task 154 P0-4·P0-6) ──────────
  //
  // 이 알림은 "동의를 켜 달라"고 요청한다. 그러니 눌렀을 때 **켤 수 있는 화면**에
  // 떨어져야 한다 -- 폴백(ROUTE_BASE_BY_TARGET_TYPE['tournament'])으로 새면
  // /tournaments/{id} 로 가는데 그 화면엔 동의를 켤 방법이 없어 막다른 길이 된다.
  // 대회 id 는 착지 화면이 "어느 대회 때문에 왔는지" 를 설명하는 데 쓴다.

  it('tournament_record_consent_invite: 동의를 켤 수 있는 화면으로 가고 대회 맥락을 함께 싣는다', async () => {
    prisma.v1NotificationPreference.findUnique.mockResolvedValue(null);
    prisma.v1Notification.create.mockResolvedValue(makeNotification());

    await service.emitNotification('user-1', 'tournament_record_consent_invite', 'tour-1');
    await new Promise(setImmediate);

    expect(prisma.v1Notification.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          targetType: 'tournament',
          deepLink: '/my/settings/record-consent?from=tournament&tournamentId=tour-1',
        }),
      }),
    );
  });

  it('tournament_record_consent_invite: targetId 가 없으면 파라미터 없이 기본 화면으로 간다', async () => {
    prisma.v1NotificationPreference.findUnique.mockResolvedValue(null);
    prisma.v1Notification.create.mockResolvedValue(makeNotification());

    await service.emitNotification('user-1', 'tournament_record_consent_invite', null);
    await new Promise(setImmediate);

    expect(prisma.v1Notification.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ deepLink: '/my/settings/record-consent' }),
      }),
    );
  });

  // ─── read ──────────────────────────────────────────────────────────────────

  it('read: 존재하지 않는 알림 → 404', async () => {
    prisma.v1Notification.findUnique.mockResolvedValue(null);

    await expect(service.read(user, 'ghost-id')).rejects.toThrow(NotFoundException);
  });

  it('read: 다른 사용자의 알림 → 403', async () => {
    prisma.v1Notification.findUnique.mockResolvedValue(
      makeNotification({ recipientUserId: 'other-user' }),
    );

    await expect(service.read(user, 'notif-1')).rejects.toThrow(ForbiddenException);
  });

  it('read: 이미 읽은 알림은 update를 다시 호출하지 않는다 (멱등)', async () => {
    const alreadyReadAt = new Date('2026-06-14T11:00:00Z');
    prisma.v1Notification.findUnique.mockResolvedValue(
      makeNotification({ readAt: alreadyReadAt }),
    );

    const result = await service.read(user, 'notif-1');

    expect(result.status).toBe('read');
    expect(result.readAt).toEqual(alreadyReadAt);
    // Must NOT call update for an already-read notification
    expect(prisma.v1Notification.update).not.toHaveBeenCalled();
  });

  it('read: 미읽음 → readAt 기록 후 read 상태 반환', async () => {
    const updatedNotif = makeNotification({ readAt: new Date('2026-06-14T12:00:00Z') });
    prisma.v1Notification.findUnique.mockResolvedValue(makeNotification()); // readAt: null
    prisma.v1Notification.update.mockResolvedValue(updatedNotif);

    const result = await service.read(user, 'notif-1');

    expect(result.status).toBe('read');
    expect(result.readAt).toEqual(updatedNotif.readAt);
    expect(prisma.v1Notification.update).toHaveBeenCalledTimes(1);
  });

  // ─── recordPushOpen ────────────────────────────────────────────────────────

  /** 내 알림과 남의 알림을 함께 두고 findFirst·updateMany 의 where 를 실제로 평가하는 저장소. */
  function pushOpenStore(mine: Record<string, unknown>) {
    const rows: Array<Record<string, unknown>> = [
      makeNotification({ pushOpenedAt: null, ...mine }),
      makeNotification({ id: 'notif-other', recipientUserId: 'other-user', pushOpenedAt: null }),
    ];
    prisma.v1Notification.findFirst.mockImplementation(async ({ where }: { where: Record<string, unknown> }) =>
      rows.find((row) => whereMatches(row, where)) ?? null,
    );
    prisma.v1Notification.updateMany.mockImplementation(
      async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        const matched = rows.filter((row) => whereMatches(row, where));
        for (const row of matched) Object.assign(row, data);
        return { count: matched.length };
      },
    );
    return rows;
  }

  it('recordPushOpen: 내 알림의 첫 열람은 열람 시각을 남기고, 안 읽은 알림이면 읽음도 같은 시각으로 채운다', async () => {
    const rows = pushOpenStore({});

    const result = await service.recordPushOpen(user, 'notif-1');

    expect(result).toEqual({ notificationId: 'notif-1', type: 'match', pushOpenedAt: expect.any(Date), readAt: result.pushOpenedAt });
    expect(rows[1]).toMatchObject({ pushOpenedAt: null, readAt: null });
  });

  it('recordPushOpen: 열람만 있고 읽음이 비어 있는 중간 상태를 남기지 않는다', async () => {
    const rows = pushOpenStore({});
    const states: Array<{ pushOpenedAt: unknown; readAt: unknown }> = [];
    const write = prisma.v1Notification.updateMany.getMockImplementation()!;
    prisma.v1Notification.updateMany.mockImplementation(async (args: never) => {
      const result = await write(args);
      states.push({ pushOpenedAt: rows[0].pushOpenedAt, readAt: rows[0].readAt });
      return result;
    });

    await service.recordPushOpen(user, 'notif-1');

    expect(states.length).toBeGreaterThan(0);
    for (const state of states) expect(state.pushOpenedAt !== null && state.readAt === null).toBe(false);
  });

  it('recordPushOpen: 조회와 쓰기 사이에 다른 요청이 읽음 처리하면 그 읽은 시각을 지킨다', async () => {
    const rows = pushOpenStore({});
    const readElsewhere = new Date('2026-06-14T02:59:00Z');
    const find = prisma.v1Notification.findFirst.getMockImplementation()!;
    prisma.v1Notification.findFirst.mockImplementationOnce(async (args: never) => {
      const snapshot = { ...(await find(args)) };
      rows[0].readAt = readElsewhere;
      return snapshot;
    });

    const result = await service.recordPushOpen(user, 'notif-1');

    expect(result.readAt).toEqual(readElsewhere);
    expect(result.pushOpenedAt).toEqual(new Date('2026-06-14T03:00:00Z'));
  });

  it('recordPushOpen: 이미 읽은 알림은 읽은 시각을 그대로 두고 열람 시각만 남긴다', async () => {
    const readAt = new Date('2026-06-14T01:00:00Z');
    pushOpenStore({ readAt });

    const result = await service.recordPushOpen(user, 'notif-1');

    expect(result.readAt).toEqual(readAt);
    expect(result.pushOpenedAt).toEqual(new Date('2026-06-14T03:00:00Z'));
  });

  it('recordPushOpen: 이미 열고 읽은 알림을 다시 열면 아무것도 바꾸지 않고 처음 기록을 돌려준다(멱등)', async () => {
    const firstOpen = new Date('2026-06-14T02:00:00Z');
    const rows = pushOpenStore({ pushOpenedAt: firstOpen, readAt: firstOpen });

    const result = await service.recordPushOpen(user, 'notif-1');

    expect(result).toMatchObject({ pushOpenedAt: firstOpen, readAt: firstOpen });
    expect(prisma.v1Notification.updateMany).not.toHaveBeenCalled();
    expect(rows[0]).toMatchObject({ pushOpenedAt: firstOpen, readAt: firstOpen });
  });

  it('recordPushOpen: 재알림으로 안 읽음이 된 알림을 다시 열면 읽음만 채우고 처음 열람 시각은 그대로 둔다', async () => {
    const firstOpen = new Date('2026-06-14T02:00:00Z');
    const rows = pushOpenStore({ pushOpenedAt: firstOpen, readAt: null });

    const result = await service.recordPushOpen(user, 'notif-1');

    expect(result).toMatchObject({ pushOpenedAt: firstOpen, readAt: new Date('2026-06-14T03:00:00Z') });
    expect(rows[0]).toMatchObject({ pushOpenedAt: firstOpen, readAt: new Date('2026-06-14T03:00:00Z') });
    expect(rows[1]).toMatchObject({ pushOpenedAt: null, readAt: null });
  });

  it('recordPushOpen: 남의 알림 id 와 없는 id 는 똑같이 404 이고 그 알림은 바뀌지 않는다', async () => {
    const rows = pushOpenStore({});

    await expect(service.recordPushOpen(user, 'notif-other')).rejects.toThrow(NotFoundException);
    await expect(service.recordPushOpen(user, 'ghost-id')).rejects.toThrow(NotFoundException);
    expect(rows[1]).toMatchObject({ pushOpenedAt: null, readAt: null });
    expect(prisma.v1Notification.updateMany).not.toHaveBeenCalled();
  });

  // ─── list ──────────────────────────────────────────────────────────────────

  it('list: limit+1 cursor 패턴 — hasNext=true이면 nextCursor 반환', async () => {
    const limit = 2;
    // Return limit+1 items to signal there is a next page
    const items = [
      makeNotification({ id: 'n1' }),
      makeNotification({ id: 'n2' }),
      makeNotification({ id: 'n3' }), // extra
    ];
    prisma.v1Notification.findMany.mockResolvedValue(items);
    prisma.v1Notification.count.mockResolvedValue(5);

    const result = await service.list(user, { limit });

    expect(result.items).toHaveLength(limit); // only limit items exposed
    expect(result.pageInfo.hasNext).toBe(true);
    expect(result.pageInfo.nextCursor).toBe('n2'); // last item of the page
  });

  it('list: items이 limit 이하면 hasNext=false', async () => {
    prisma.v1Notification.findMany.mockResolvedValue([makeNotification({ id: 'n1' })]);
    prisma.v1Notification.count.mockResolvedValue(0);

    const result = await service.list(user, { limit: 20 });

    expect(result.pageInfo.hasNext).toBe(false);
    expect(result.pageInfo.nextCursor).toBeNull();
  });

  // ─── updatePreferences ─────────────────────────────────────────────────────

  it('preferences returns defaults without creating a row, then reads saved choices without changing them', async () => {
    let stored: Record<string, unknown> | null = null;
    prisma.v1NotificationPreference.findUnique.mockImplementation(async () => stored);
    prisma.v1NotificationPreference.upsert.mockImplementation(async ({ create }) => {
      stored = { ...create, updatedAt: new Date() };
      return stored;
    });
    expect(await service.preferences(user)).toEqual({ importantEnabled: true, activityEnabled: true,
      marketingEnabled: false, updatedAt: new Date() });
    expect(stored).toBeNull();
    const saved = { importantEnabled: false, activityEnabled: false, marketingEnabled: true,
      updatedAt: new Date('2026-01-01T00:00:00Z') };
    stored = { ...saved, marketingConsentedAt: new Date('2025-12-31T00:00:00Z') };
    expect(await service.preferences(user)).toEqual(saved);
    expect(stored).toEqual({ ...saved, marketingConsentedAt: new Date('2025-12-31T00:00:00Z') });
    expect(prisma.v1NotificationPreference.upsert).not.toHaveBeenCalled();
  });

  it('preferences: 동의 기록 없이 켜져만 있던 옛 행은 광고 수신을 꺼짐으로 답한다', async () => {
    prisma.v1NotificationPreference.findUnique.mockResolvedValue({
      importantEnabled: true, activityEnabled: true, marketingEnabled: true, marketingConsentedAt: null,
      updatedAt: new Date('2026-01-01T00:00:00Z'),
    });

    expect(await service.preferences(user)).toMatchObject({ marketingEnabled: false });
  });

  it('updatePreferences: 부분 업데이트 — 전달하지 않은 필드는 update payload에 포함되지 않는다', async () => {
    const existingPref = {
      userId: 'user-1',
      importantEnabled: true,
      activityEnabled: true,
      marketingEnabled: false,
      updatedAt: new Date(),
    };
    prisma.v1NotificationPreference.upsert.mockResolvedValue(existingPref);

    await service.updatePreferences(user, { activityEnabled: false });

    const upsertCall = prisma.v1NotificationPreference.upsert.mock.calls[0][0];
    // Only activityEnabled should be in update (importantEnabled not passed)
    expect(upsertCall.update).toEqual({ activityEnabled: false });
    expect(upsertCall.update).not.toHaveProperty('importantEnabled');
  });

  // ─── team_contact_* mapping (Task 6) ──────────────────────────────────────
  // preferenceFieldForEvent / targetTypeForEvent 는 말미에 폴백 return이 있어 분기를
  // 빠뜨려도 tsc가 안 잡는다(조용히 activityEnabled/team_match로 샌다). deepLinkForEvent도
  // 특례 없이 두면 ROUTE_BASE_BY_TARGET_TYPE['team']='/teams' 로 떨어져 /teams/{id} 라는
  // 404 링크가 만들어진다. 세 함수 모두 파일 로컬이라 직접 import할 수 없으므로,
  // emitNotification이 실제로 prisma.v1Notification.create에 저장하는 데이터로 관측한다.
  describe.each([
    ['team_contact_received' as const, '새 팀 컨택이 도착했어요', '상대 팀이 보낸 컨택을 확인해 주세요.'],
    ['team_contact_accepted' as const, '팀 컨택이 수락됐어요', '이제 상대 팀과 대화할 수 있어요.'],
    ['team_contact_declined' as const, '팀 컨택이 거절됐어요', '아쉽지만 이번에는 성사되지 않았어요.'],
  ])('%s 알림 매핑', (eventType, expectedTitle, expectedBody) => {
    it("targetType 이 'chat' 이고 딥링크가 /chat/{roomId} 로 간다", async () => {
      prisma.v1NotificationPreference.findUnique.mockResolvedValue(null);
      prisma.v1Notification.create.mockResolvedValue(makeNotification());

      await service.emitNotification('user-1', eventType, 'contact-1');
      await new Promise(setImmediate);

      expect(prisma.v1Notification.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            targetType: 'chat',
            deepLink: '/chat/contact-1',
            title: expectedTitle,
            body: expectedBody,
          }),
        }),
      );
    });

    it('teamEnabled 를 끈 사용자에게는 발송되지 않는다', async () => {
      prisma.v1NotificationPreference.findUnique.mockResolvedValue({
        matchEnabled: true,
        teamEnabled: false,
        teamMatchEnabled: true,
        activityEnabled: true,
        importantEnabled: true,
      });

      await service.emitNotification('user-1', eventType, 'contact-1');
      await new Promise(setImmediate);

      expect(prisma.v1Notification.create).not.toHaveBeenCalled();
    });

    it('activityEnabled 만 꺼도 발송된다 — activityEnabled 폴백으로 새지 않았다는 증거', async () => {
      prisma.v1NotificationPreference.findUnique.mockResolvedValue({
        matchEnabled: true,
        teamEnabled: true,
        teamMatchEnabled: true,
        activityEnabled: false,
        importantEnabled: true,
      });
      prisma.v1Notification.create.mockResolvedValue(makeNotification());

      await service.emitNotification('user-1', eventType, 'contact-1');
      await new Promise(setImmediate);

      expect(prisma.v1Notification.create).toHaveBeenCalled();
    });
  });

  // ─── 야간 푸시 보류(H1-night) ─────────────────────────────────────────────

  describe('밤(21~9시)의 팀·팀매치 사건 알림', () => {
    const at = (iso: string) => jest.setSystemTime(new Date(iso));
    async function emitAndFlush(type: Parameters<NotificationsService['emitNotification']>[1], targetId: string) {
      prisma.v1NotificationPreference.findUnique.mockResolvedValue(null);
      prisma.v1Notification.create.mockResolvedValue(makeNotification());
      await service.emitNotification('user-1', type, targetId);
      await new Promise(setImmediate);
    }

    it('밤에는 알림함 행만 만들고 푸시는 보내지 않는다 — 아침에 몰아 보내지도 않는다', async () => {
      at('2026-06-14T14:00:00Z'); // KST 23:00
      await emitAndFlush('team_join_application_accepted', 'team-1');

      expect(prisma.v1Notification.create).toHaveBeenCalledTimes(1);
      expect(realtimeNotifier.emitToUser).toHaveBeenCalledTimes(1);
      expect(webPushService.sendToUser).not.toHaveBeenCalled();
    });

    it('낮에는 같은 알림을 푸시한다', async () => {
      at('2026-06-14T03:00:00Z'); // KST 12:00
      await emitAndFlush('team_join_application_accepted', 'team-1');

      expect(webPushService.sendToUser).toHaveBeenCalledTimes(1);
    });

    it('그 밤이 끝나기(다음 9시) 전에 시작하는 경기 알림은 밤에도 푸시한다', async () => {
      at('2026-06-14T14:00:00Z'); // KST 23:00
      prisma.v1TeamMatch.findUnique.mockResolvedValue({ startAt: new Date('2026-06-14T22:00:00Z') }); // 다음 날 07:00
      await emitAndFlush('team_match_cancelled', 'team-match-1');

      expect(prisma.v1TeamMatch.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'team-match-1' } }));
      expect(webPushService.sendToUser).toHaveBeenCalledTimes(1);
    });

    it('다음 9시 이후에 시작하는 경기 알림은 밤에 푸시하지 않는다', async () => {
      at('2026-06-14T17:30:00Z'); // KST 02:30
      prisma.v1TeamMatch.findUnique.mockResolvedValue({ startAt: new Date('2026-06-15T00:00:00Z') }); // KST 09:00 정각
      await emitAndFlush('team_match_cancelled', 'team-match-1');

      expect(prisma.v1Notification.create).toHaveBeenCalledTimes(1);
      expect(webPushService.sendToUser).not.toHaveBeenCalled();
    });

    it('시작 시각 조회가 실패하면 푸시만 보류하고 알림함 행은 남긴다', async () => {
      at('2026-06-14T14:00:00Z');
      prisma.v1TeamMatch.findUnique.mockRejectedValue(new Error('db down'));
      await emitAndFlush('team_match_cancelled', 'team-match-1');

      expect(prisma.v1Notification.create).toHaveBeenCalledTimes(1);
      expect(webPushService.sendToUser).not.toHaveBeenCalled();
    });

    it('팀·팀매치 밖의 알림(개인 매치)은 밤에도 지금처럼 푸시한다', async () => {
      at('2026-06-14T14:00:00Z');
      await emitAndFlush('match_application_received', 'match-1');

      expect(prisma.v1TeamMatch.findUnique).not.toHaveBeenCalled();
      expect(webPushService.sendToUser).toHaveBeenCalledTimes(1);
    });
  });

  // ─── 몰림 줄(H1-join-burst) ──────────────────────────────────────────────

  describe('가입 신청·초대 수락 몰림 줄', () => {
    type Row = Record<string, unknown> & { id: string; businessKey: string | null; readAt: Date | null; createdAt: Date };
    let rows: Row[];
    let committed: Set<string>;
    let sentBeforeCommit: string[];
    const matches = whereMatches;

    beforeEach(() => {
      rows = [];
      let seq = 0;
      prisma.v1NotificationPreference.findUnique.mockResolvedValue(null);
      // Prisma 처럼 행의 사본을 돌려준다 — 참조를 돌려주면 뒤이은 update 가 앞서 읽은 값을 바꿔 버린다.
      const copy = (row: Row | undefined) => (row === undefined ? null : { ...row });
      prisma.v1Notification.findUnique.mockImplementation(async ({ where }) => copy(rows.find((row) => matches(row, where))));
      prisma.v1Notification.findFirst.mockImplementation(async ({ where }) =>
        copy(rows.filter((row) => matches(row, where)).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0]),
      );
      prisma.v1Notification.create.mockImplementation(async ({ data }) => {
        if (data.businessKey && rows.some((row) => row.businessKey === data.businessKey)) {
          throw new Prisma.PrismaClientKnownRequestError('duplicate', { code: 'P2002', clientVersion: 'test' });
        }
        const row: Row = { id: `n-${++seq}`, businessKey: null, readAt: null, createdAt: new Date(), ...data };
        rows.push(row);
        return copy(row);
      });
      prisma.v1Notification.update.mockImplementation(async ({ where, data }) => copy(Object.assign(rows.find((row) => matches(row, where))!, data)));
      prisma.v1Notification.updateMany.mockImplementation(async ({ where, data }) => {
        const hit = rows.filter((row) => matches(row, where));
        hit.forEach((row) => Object.assign(row, data));
        return { count: hit.length };
      });
      prisma.v1TeamMembership.findMany.mockResolvedValue([{ userId: 'owner-1' }]);

      // Postgres 흉내: 같은 키의 pg_advisory_xact_lock 은 앞 트랜잭션이 끝날 때까지 기다리고, 트랜잭션이 쓴 줄은
      // 콜백이 끝나야 커밋된다. 커밋 전에 실시간 알림·푸시로 나간 줄은 sentBeforeCommit 에 남긴다.
      committed = new Set();
      sentBeforeCommit = [];
      const locks = new Map<string, Promise<void>>();
      prisma.$transaction.mockImplementation(async (work: (tx: unknown) => Promise<unknown>) => {
        const written: string[] = [];
        let release = () => {};
        const track = <T extends { id: string }>(row: T) => {
          written.push(row.id);
          return row;
        };
        const tx = {
          ...prisma,
          $executeRaw: async (_sql: TemplateStringsArray, key: string) => {
            const held = new Promise<void>((resolve) => (release = resolve));
            const before = locks.get(key) ?? Promise.resolve();
            locks.set(key, before.then(() => held));
            await before;
          },
          v1Notification: {
            ...prisma.v1Notification,
            create: async (args: unknown) => track(await prisma.v1Notification.create(args)),
            update: async (args: unknown) => track(await prisma.v1Notification.update(args)),
          },
        };
        try {
          const result = await work(tx);
          written.forEach((id) => committed.add(id));
          return result;
        } finally {
          release();
        }
      });
      realtimeNotifier.emitToUser.mockImplementation((_userId: string, _event: string, notification: { id: string }) => {
        if (!committed.has(notification.id)) sentBeforeCommit.push(notification.id);
      });
      webPushService.sendToUser.mockImplementation(async (_userId: string, payload: { notificationId: string }) => {
        if (!committed.has(payload.notificationId)) sentBeforeCommit.push(payload.notificationId);
      });
    });

    afterEach(() => {
      realtimeNotifier.emitToUser.mockReset();
      webPushService.sendToUser.mockReset();
      webPushService.sendToUser.mockResolvedValue(undefined);
    });

    const pending = (count: number, latestName: string) => {
      prisma.v1TeamJoinApplication.count.mockResolvedValue(count);
      prisma.v1TeamJoinApplication.findFirst.mockResolvedValue(
        count === 0 ? null : { applicantUser: { profile: { nickname: latestName, displayName: null } } },
      );
    };
    const later = () => jest.advanceTimersByTime(60_000);

    it('신청 3건이 몰려도 팀장에게는 한 줄·푸시 1회 — "가입 신청 3건이 기다려요 · 막내님 외 2명"', async () => {
      pending(1, '첫째');
      await service.refreshTeamJoinApplicationsLine('team-1', 'arrival');
      expect(rows[0]).toMatchObject({ title: '첫째님이 가입을 신청했어요', body: '"마포 FC" · 승인하거나 거절해 주세요.' });

      pending(2, '둘째');
      await service.refreshTeamJoinApplicationsLine('team-1', 'arrival');
      pending(3, '막내');
      await service.refreshTeamJoinApplicationsLine('team-1', 'arrival');

      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        recipientUserId: 'owner-1',
        title: '가입 신청 3건이 기다려요',
        body: '"마포 FC" · 막내님 외 2명 · 승인하거나 거절해 주세요.',
        deepLink: '/teams/team-1/members?tab=requests',
        readAt: null,
      });
      expect(webPushService.sendToUser).toHaveBeenCalledTimes(1);
      expect(realtimeNotifier.emitToUser).toHaveBeenCalledTimes(3);
    });

    it('읽은 줄에 새 신청이 오면 같은 줄이 다시 안 읽음이 되어 맨 위로 올라오고 푸시가 다시 간다', async () => {
      pending(1, '첫째');
      await service.refreshTeamJoinApplicationsLine('team-1', 'arrival');
      rows[0].readAt = new Date();
      const firstCreatedAt = rows[0].createdAt;
      later();

      pending(2, '둘째');
      await service.refreshTeamJoinApplicationsLine('team-1', 'arrival');

      expect(rows).toHaveLength(1);
      expect(rows[0].readAt).toBeNull();
      expect(rows[0].createdAt.getTime()).toBeGreaterThan(firstCreatedAt.getTime());
      expect(webPushService.sendToUser).toHaveBeenCalledTimes(2);
    });

    it('처리하면 남은 건수로 문구만 고치고(푸시 없음), 대기가 0 이 되면 읽음 — 다른 팀 줄은 그대로다', async () => {
      pending(3, '막내');
      await service.refreshTeamJoinApplicationsLine('team-1', 'arrival');
      await service.refreshTeamJoinApplicationsLine('team-2', 'arrival');
      jest.mocked(webPushService.sendToUser).mockClear();

      pending(2, '둘째');
      await service.refreshTeamJoinApplicationsLine('team-1', 'recount');
      const team1 = rows.find((row) => row.targetId === 'team-1')!;
      expect(team1).toMatchObject({ title: '가입 신청 2건이 기다려요', readAt: null });

      pending(0, '');
      await service.refreshTeamJoinApplicationsLine('team-1', 'recount');
      expect(team1.readAt).toBeInstanceOf(Date);
      expect(rows.find((row) => row.targetId === 'team-2')).toMatchObject({ title: '가입 신청 3건이 기다려요', readAt: null });
      expect(webPushService.sendToUser).not.toHaveBeenCalled();
    });

    it('처리 뒤 다시 세는 줄은 지금 팀장·매니저 것뿐이다 — 매니저에서 내려온 사람의 옛 줄에는 새 신청자 이름이 실리지 않는다', async () => {
      prisma.v1TeamMembership.findMany.mockResolvedValue([{ userId: 'owner-1' }, { userId: 'manager-2' }]);
      pending(2, '둘째');
      await service.refreshTeamJoinApplicationsLine('team-1', 'arrival');

      prisma.v1TeamMembership.findMany.mockResolvedValue([{ userId: 'owner-1' }]);
      pending(3, '셋째');
      await service.refreshTeamJoinApplicationsLine('team-1', 'recount');

      const lineOf = (userId: string) => rows.find((row) => row.recipientUserId === userId)!;
      expect(lineOf('owner-1').body).toBe('"마포 FC" · 셋째님 외 2명 · 승인하거나 거절해 주세요.');
      expect(lineOf('manager-2').body).toBe('"마포 FC" · 둘째님 외 1명 · 승인하거나 거절해 주세요.');
    });

    it('초대 수락은 안 읽은 동안 한 줄로 모이고("○○님 외 N명"), 읽은 뒤의 수락은 새 줄로 다시 알린다', async () => {
      const accepted: Array<{ respondedAt: Date }> = [];
      prisma.v1TeamInvitation.count.mockImplementation(async ({ where }) =>
        accepted.filter((invitation) => invitation.respondedAt >= where.respondedAt.gte).length,
      );
      const accept = async (id: string, name: string) => {
        later();
        const acceptedAt = new Date();
        accepted.push({ respondedAt: acceptedAt });
        prisma.v1TeamInvitation.findUnique.mockResolvedValue({ invitedUser: { profile: { nickname: name, displayName: null } } });
        await service.recordTeamInvitationAccepted({ inviterUserId: 'owner-1', teamId: 'team-1', invitationId: id, acceptedAt });
      };

      await accept('inv-a', '선수10');
      await accept('inv-b', '선수11');
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ title: '선수11님 외 1명이 초대를 수락했어요', body: '"마포 FC" 멤버가 됐어요.', deepLink: '/teams/team-1' });
      expect(webPushService.sendToUser).toHaveBeenCalledTimes(1);

      rows[0].readAt = new Date();
      await accept('inv-c', '선수12');
      expect(rows).toHaveLength(2);
      expect(rows[1]).toMatchObject({ title: '선수12님이 초대를 수락했어요', readAt: null });
      expect(webPushService.sendToUser).toHaveBeenCalledTimes(2);
    });

    describe('동시에 온 요청', () => {
      const acceptances = (list: Array<{ id: string; name: string; at: string }>) => {
        prisma.v1TeamInvitation.count.mockImplementation(async ({ where }) =>
          list.filter((invitation) => new Date(invitation.at) >= where.respondedAt.gte).length,
        );
        prisma.v1TeamInvitation.findUnique.mockImplementation(async ({ where }) => {
          const nickname = list.find((invitation) => invitation.id === where.id)?.name ?? null;
          return { invitedUser: { profile: { nickname, displayName: null } } };
        });
        return (id: string) => {
          const acceptedAt = new Date(list.find((invitation) => invitation.id === id)!.at);
          return service.recordTeamInvitationAccepted({ inviterUserId: 'owner-1', teamId: 'team-1', invitationId: id, acceptedAt });
        };
      };

      it('초대 수락 두 건이 거의 동시에 와도 초대한 사람에게는 한 줄·푸시 1회이고 두 사람을 모두 센다', async () => {
        const accept = acceptances([
          { id: 'inv-a', name: '선수10', at: '2026-06-14T03:00:00.000Z' },
          { id: 'inv-b', name: '선수11', at: '2026-06-14T03:00:00.004Z' },
        ]);
        await Promise.all([accept('inv-a'), accept('inv-b')]);

        expect(rows).toHaveLength(1);
        expect(rows[0].title).toMatch(/^선수1[01]님 외 1명이 초대를 수락했어요$/);
        expect(webPushService.sendToUser).toHaveBeenCalledTimes(1);
      });

      it('잠금을 먼저 잡은 쪽이 더 늦게 수락한 사람이어도 먼저 수락한 사람까지 센다', async () => {
        const accept = acceptances([
          { id: 'inv-early', name: '선수10', at: '2026-06-14T02:59:59.000Z' },
          { id: 'inv-late', name: '선수11', at: '2026-06-14T03:00:00.000Z' },
        ]);
        await accept('inv-late');
        await accept('inv-early');

        expect(rows).toHaveLength(1);
        expect(rows[0].title).toBe('선수10님 외 1명이 초대를 수락했어요');
      });

      it('읽은 가입 신청 줄에 신청 두 건이 동시에 와도 줄을 다시 여는 푸시는 1회다', async () => {
        pending(1, '첫째');
        await service.refreshTeamJoinApplicationsLine('team-1', 'arrival');
        rows[0].readAt = new Date();
        webPushService.sendToUser.mockClear();

        pending(3, '셋째');
        await Promise.all([
          service.refreshTeamJoinApplicationsLine('team-1', 'arrival'),
          service.refreshTeamJoinApplicationsLine('team-1', 'arrival'),
        ]);

        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({ title: '가입 신청 3건이 기다려요', readAt: null });
        expect(webPushService.sendToUser).toHaveBeenCalledTimes(1);
      });

      it('줄의 실시간 알림·푸시는 그 줄을 쓴 트랜잭션이 커밋된 뒤에 나간다', async () => {
        pending(1, '첫째');
        const accept = acceptances([{ id: 'inv-a', name: '선수10', at: '2026-06-14T03:00:00.000Z' }]);
        await Promise.all([service.refreshTeamJoinApplicationsLine('team-1', 'arrival'), accept('inv-a')]);

        expect(realtimeNotifier.emitToUser).toHaveBeenCalledTimes(2);
        expect(webPushService.sendToUser).toHaveBeenCalledTimes(2);
        expect(sentBeforeCommit).toEqual([]);
      });
    });
  });

  // ─── 팀 사건 알림 문구·착지(H1) ───────────────────────────────────────────

  describe('운영자 팀매치 신청 알림', () => {
    it('제목·본문·어드민 착지와 수신자별 businessKey 로 저장하고, 이미 있으면 다시 만들지 않는다', async () => {
      prisma.v1NotificationPreference.findUnique.mockResolvedValue(null);
      prisma.v1Notification.create.mockResolvedValue(makeNotification());
      prisma.v1Notification.findUnique.mockResolvedValueOnce(null);
      const options = { vars: { name: '합정 유나이티드', title: '토요일 친선전' }, businessKey: 'tm-app-admin:log-1' };
      await service.emitNotificationToMany(['op-1'], 'admin_team_match_application_received', 'tm-1', undefined, options);
      await new Promise(setImmediate);
      expect(prisma.v1Notification.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          recipientUserId: 'op-1', targetType: 'team_match', targetId: 'tm-1',
          title: '새 팀매치 신청이 왔어요', body: '합정 유나이티드 → 토요일 친선전',
          deepLink: '/admin/team-matches/tm-1', businessKey: 'tm-app-admin:log-1:op-1',
        }),
      });

      prisma.v1Notification.create.mockClear();
      prisma.v1Notification.findUnique.mockResolvedValueOnce({ id: 'existing' });
      await service.emitNotificationToMany(['op-1'], 'admin_team_match_application_received', 'tm-1', undefined, options);
      await new Promise(setImmediate);
      expect(prisma.v1Notification.create).not.toHaveBeenCalled();
    });
  });

  describe('팀 사건 알림 문구·착지', () => {
    async function rendered(
      type: Parameters<NotificationsService['emitNotification']>[1],
      targetId: string,
      vars: Record<string, string>,
    ) {
      prisma.v1NotificationPreference.findUnique.mockResolvedValue(null);
      prisma.v1Notification.create.mockResolvedValue(makeNotification());
      await service.emitNotification('user-1', type, targetId, undefined, { vars });
      await new Promise(setImmediate);
      return prisma.v1Notification.create.mock.calls.at(-1)?.[0].data;
    }

    it.each([
      ['team_manager_assigned', {}, '매니저가 되었어요', '"마포 FC" · 가입 신청과 팀 일정을 관리할 수 있어요.', '/teams/team-1'],
      ['team_manager_revoked', {}, '매니저에서 멤버로 바뀌었어요', '"마포 FC" · 팀 관리 메뉴는 더 보이지 않아요.', '/teams/team-1'],
      ['team_owner_received', {}, '팀장이 되었어요', '"마포 FC" · 팀장을 넘겨받았어요. 멤버 관리와 팀 정보를 바꿀 수 있어요.', '/teams/team-1/members'],
      ['team_owner_changed', { name: '새팀장' }, '팀장이 바뀌었어요', '"마포 FC" · 새 팀장은 새팀장님이에요.', '/teams/team-1'],
      ['team_membership_removed', {}, '팀에서 제외됐어요', '"마포 FC" · 이 팀의 일정과 채팅은 더 볼 수 없어요.', '/teams/team-1'],
      ['team_member_left', { name: '선수07', count: '9' }, '선수07님이 팀을 나갔어요', '"마포 FC" · 지금 멤버는 9명이에요.', '/teams/team-1/members'],
      ['team_invitation_declined', { name: '선수17' }, '선수17님이 초대를 거절했어요', '"마포 FC" 팀 초대가 거절됐어요.', '/teams/team-1/members?tab=invitations'],
      ['team_recruitment_ending', {}, '팀원 모집이 3일 뒤 끝나요', '"마포 FC" · 계속 모집하려면 운영 메뉴에서 마감일을 바꿔 주세요.', '/teams/team-1'],
      ['team_recruitment_closed', { reason: '정원이 다 차서 모집을 끝냈어요.' }, '팀원 모집이 끝났어요', '"마포 FC" · 정원이 다 차서 모집을 끝냈어요.', '/teams/team-1'],
    ] as const)('%s', async (type, extra, title, body, deepLink) => {
      const data = await rendered(type, 'team-1', { team: '마포 FC', ...extra });
      expect(data).toMatchObject({ targetType: 'team', targetId: 'team-1', title, body, deepLink });
    });

    it('팀매치 신청 도착은 제목에 신청한 팀, 본문 맨 앞에 우리 팀을 싣고 팀매치 상세로 간다(H1-teammatch-applied)', async () => {
      const data = await rendered('team_match_application_received', 'tm-1', { name: '합정 유나이티드', team: '마포 FC', when: '9/30 (수) 01:10' });
      expect(data).toMatchObject({
        targetType: 'team_match',
        title: '합정 유나이티드 팀이 팀매치를 신청했어요',
        body: '"마포 FC" · 친선 팀매치 · 9/30 (수) 01:10 · 승인하거나 거절해 주세요.',
        deepLink: '/team-matches/tm-1',
      });
    });

    it('문구의 자리를 채우지 못하면 "{team}" 이 보이는 알림을 만들지 않는다', async () => {
      await rendered('team_owner_changed', 'team-1', { team: '마포 FC' });

      expect(prisma.v1Notification.create).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalled();
    });
  });

  // ─── 팀 초대 도착 알림의 후속 처리 ─────────────────────────────────────────

  describe('팀 초대 도착 알림 처리', () => {
    type Row = ReturnType<typeof makeNotification>;
    // 이 초대를 보낸(다시 보낸) 시각. 기본 알림 행은 그 뒤(10:00)에 만들어졌다.
    const SENT_AT = new Date('2026-06-14T09:59:00Z');

    function seed(): Row[] {
      const invite = (id: string, overrides: Record<string, unknown> = {}) =>
        makeNotification({
          id,
          targetType: 'team',
          targetId: 'team-1',
          title: '팀 초대가 도착했어요',
          deepLink: '/my/invitations',
          ...overrides,
        });
      return [
        invite('target'),
        invite('other-team', { targetId: 'team-2' }),
        invite('other-user', { recipientUserId: 'user-2' }),
        invite('already-read', { readAt: new Date('2026-06-14T09:00:00Z') }),
        // 같은 팀이지만 초대가 아닌 알림 — 가입 신청 도착(팀장에게 가는 것)
        invite('join-request', { title: '팀 가입 신청이 도착했어요', deepLink: '/teams/team-1/members?tab=requests' }),
        // 같은 사람·같은 팀의 옛 초대(만료된 채 안 읽음) — 이번 초대가 아니다(W2-V7 대조군).
        invite('older-invitation', { createdAt: new Date('2026-06-01T10:00:00Z') }),
      ];
    }

    function useFakeStore(rows: Row[]) {
      prisma.v1Notification.updateMany.mockImplementation(async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        const matched = rows.filter((row) => whereMatches(row, where));
        matched.forEach((row) => Object.assign(row, data));
        return { count: matched.length };
      });
    }

    const byId = (rows: Row[], id: string) => rows.find((row) => row.id === id)!;
    const handled = (result: 'accepted' | 'declined') =>
      service.markTeamInvitationHandled({ userId: 'user-1', teamId: 'team-1', teamName: '성수 FC', sentAt: SENT_AT, result });

    it('수락하면 그 초대의 도착 알림만 "수락했어요"로 바꿔 읽음 처리하고 팀 상세로 보낸다', async () => {
      const rows = seed();
      useFakeStore(rows);

      await handled('accepted');

      expect(byId(rows, 'target')).toMatchObject({ title: '팀 초대를 수락했어요', body: '"성수 FC" 멤버가 됐어요.', deepLink: '/teams/team-1' });
      expect(byId(rows, 'target').readAt).toBeInstanceOf(Date);
      for (const untouched of ['other-team', 'other-user', 'join-request', 'older-invitation']) {
        expect(byId(rows, untouched).readAt).toBeNull();
      }
      expect(byId(rows, 'older-invitation')).toMatchObject({ title: '팀 초대가 도착했어요', deepLink: '/my/invitations' });
      expect(byId(rows, 'already-read').readAt).toEqual(new Date('2026-06-14T09:00:00Z'));
    });

    it('거절하면 "거절했어요"로 바꾸고 공개 팀 상세로 보낸다', async () => {
      const rows = seed();
      useFakeStore(rows);

      await handled('declined');

      expect(byId(rows, 'target')).toMatchObject({ title: '팀 초대를 거절했어요', body: '"성수 FC" 팀 초대를 거절했어요.', deepLink: '/teams/team-1' });
      expect(byId(rows, 'older-invitation').readAt).toBeNull();
    });

    it('초대 취소는 그 초대의 알림만 "취소됐어요"로 바꾸고 도착지를 팀 상세로 옮긴다 — 옛 초대 알림은 그대로다', async () => {
      const rows = seed();
      useFakeStore(rows);

      await service.markTeamInvitationCancelled('user-1', 'team-1', '성수 FC', SENT_AT);

      const target = byId(rows, 'target');
      expect(target).toMatchObject({
        title: '팀 초대가 취소됐어요',
        body: '"성수 FC" 팀이 초대를 취소했어요.',
        deepLink: '/teams/team-1',
      });
      expect(target.readAt).toBeInstanceOf(Date);
      expect(byId(rows, 'older-invitation')).toMatchObject({ title: '팀 초대가 도착했어요', readAt: null });
      expect(byId(rows, 'other-team').title).toBe('팀 초대가 도착했어요');
      expect(byId(rows, 'join-request').title).toBe('팀 가입 신청이 도착했어요');
      expect(byId(rows, 'join-request').deepLink).toBe('/teams/team-1/members?tab=requests');
    });

    it('알림 갱신이 실패해도 던지지 않고 로그를 남긴다 — 수락·거절·취소 응답을 깨지 않는다', async () => {
      prisma.v1Notification.updateMany.mockRejectedValue(new Error('db down'));

      await expect(handled('accepted')).resolves.toBeUndefined();
      await expect(service.markTeamInvitationCancelled('user-1', 'team-1', '성수 FC', SENT_AT)).resolves.toBeUndefined();

      expect(logger.warn).toHaveBeenCalledTimes(2);
    });
  });
});

it.each(['league_fixture_cancelled', 'league_promotion_promoted', 'league_promotion_relegated', 'league_promotion_stayed', 'league_promotion_withdrawn'] as const)('canonical league detail for %s', (type) => {
  expect(notificationCopyFor(type, 'tournament', 'league-1').deepLink).toBe('/tournaments/league-1?kind=league');
});
