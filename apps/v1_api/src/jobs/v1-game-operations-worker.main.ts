import {
  ABSENCE_ATTENDANCE_SCAN_TYPE,
  AbsenceAttendanceScanService,
  scheduleNextAbsenceAttendanceScan,
} from './absence-attendance/absence-attendance-scan.service';
import { ABSENCE_REGISTERED_NOTIFICATION_TYPE } from '../team-schedules/absence-notice';
import { Logger, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NotificationsService } from '../notifications/notifications.service';
import { WebPushService } from '../notifications/web-push.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  INQUIRY_SLACK_NOTIFICATION_TYPE,
  InquirySlackNotifier,
} from '../inquiries/inquiry-slack-notifier';
import {
  LoginAnomalySlackNotifier,
  securityEnvironmentLabel,
} from '../auth/login-security/login-anomaly-slack-notifier';
import { SECURITY_LOGIN_ANOMALY_TYPE } from '../auth/login-security/login-security.policy';
import { EMAIL_DELIVERY_FAILED_TYPE } from '../verification/email/email-delivery-failure';
import { EmailDeliveryFailureSlackNotifier } from '../verification/email/email-delivery-failure-slack-notifier';
import { LineupTodoService } from '../team-lineups/lineup-todo.service';
import { WITHDRAWAL_FINALIZATION_REPORT_TYPE } from '../users/withdrawal-finalization-report';
import { WithdrawalFinalizationSlackNotifier } from '../users/withdrawal-finalization-slack-notifier';
import { LINEUP_INCLUDED_NOTIFICATION_TYPE } from '../team-matches/team-match-lineup.service';
import {
  SCHEDULE_CANCELLED_NOTIFICATION_TYPE,
  SCHEDULE_CHANGED_NOTIFICATION_TYPE,
  SCHEDULE_CREATED_NOTIFICATION_TYPE,
} from '../team-schedules/team-schedules.service';
import {
  INDEXNOW_SUBMIT_SCAN_TYPE,
  IndexNowSubmitService,
  scheduleNextIndexNowScan,
} from './indexnow/indexnow-submit.service';
import {
  LINEUP_REMINDER_SCAN_TYPE,
  LineupReminderService,
  scheduleNextScan,
} from './lineup-reminders/lineup-reminder.service';
import {
  scheduleNextRecruitmentScan,
  TEAM_RECRUITMENT_SCAN_TYPE,
  TeamRecruitmentScanService,
} from './team-recruitment/team-recruitment-scan.service';
import {
  LOGIN_SECURITY_RETENTION_SCAN_TYPE,
  LoginSecurityRetentionService,
  scheduleNextLoginSecurityRetentionScan,
} from './login-security-retention/login-security-retention.service';
import {
  OUTBOX_RETENTION_SCAN_TYPE,
  OutboxRetentionService,
  scheduleNextOutboxRetentionScan,
} from './outbox-retention/outbox-retention.service';
import {
  DAILY_METRICS_ROLLUP_SCAN_TYPE,
  DailyMetricsRollupService,
  scheduleNextDailyMetricsRollup,
} from './daily-metrics/daily-metrics-rollup.service';
import { ScheduleReminderService } from './schedule-reminders/schedule-reminder.service';
import {
  scheduleNextScheduleAutoCompleteScan,
  TEAM_SCHEDULE_AUTO_COMPLETE_SCAN_TYPE,
  TeamScheduleAutoCompleteService,
} from './team-schedule-auto-complete/team-schedule-auto-complete.service';
import {
  scheduleNextNoOpponentScan,
  TEAM_MATCH_NO_OPPONENT_SCAN_TYPE,
  TeamMatchNoOpponentCancelService,
} from './team-match-no-opponent/team-match-no-opponent-cancel.service';
import {
  PUSH_CAMPAIGN_DELIVER_TYPE,
  PUSH_CAMPAIGN_EXPIRE_TYPE,
  PushCampaignDeliveryService,
} from '../admin/push-campaign-delivery';
import {
  CHAT_PUSH_SEND_TYPE,
  CHAT_PUSH_TYPE,
  ChatPushDeliveryService,
} from '../chat/chat-notification-delivery';
import { SmsEventLogService } from '../verification/sms-event-log.service';
import { GabiaSmsSender } from '../verification/sms/gabia-sms-sender';
import { selectSmsSender } from '../verification/sms/sms-sender';
import { SolapiSmsSender } from '../verification/sms/solapi-sms-sender';
import {
  MARKETING_CONSENT_RECONFIRM_TYPE,
  MarketingConsentReconfirmService,
} from './marketing-consent/marketing-consent-reconfirm.service';
import { RentalBookingService } from '../rental/rental-booking.service';
import { RENTAL_EXPIRY_SCAN_TYPE, RentalExpiryScanService, scheduleNextRentalExpiryScan } from './rental-expiry/rental-expiry-scan.service';
import { V1GameOperationsWorkerModule } from './v1-game-operations-worker.module';
import { V1GameOperationsWorkerService } from './v1-game-operations-worker.service';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(V1GameOperationsWorkerModule);
  const worker = app.get(V1GameOperationsWorkerService);
  if (process.env.SLACK_INQUIRY_WEBHOOK_URL?.trim()) {
    const inquirySlack = new InquirySlackNotifier({
      webhookUrl: process.env.SLACK_INQUIRY_WEBHOOK_URL,
      frontendUrl: process.env.FRONTEND_URL,
    });
    worker.registerHandler(INQUIRY_SLACK_NOTIFICATION_TYPE, inquirySlack.handler);
    // Security alerts reuse the inquiry webhook (no separate env); registration follows the same condition.
    const loginAnomalySlack = new LoginAnomalySlackNotifier({
      webhookUrl: process.env.SLACK_INQUIRY_WEBHOOK_URL,
      frontendUrl: process.env.FRONTEND_URL,
      environment: securityEnvironmentLabel(process.env.V1_PUSH_ENVIRONMENT),
    });
    worker.registerHandler(SECURITY_LOGIN_ANOMALY_TYPE, loginAnomalySlack.handler);
    const emailDeliverySlack = new EmailDeliveryFailureSlackNotifier({
      webhookUrl: process.env.SLACK_INQUIRY_WEBHOOK_URL,
      environment: securityEnvironmentLabel(process.env.V1_PUSH_ENVIRONMENT),
    });
    worker.registerHandler(EMAIL_DELIVERY_FAILED_TYPE, emailDeliverySlack.handler);
    const withdrawalFinalizationSlack = new WithdrawalFinalizationSlackNotifier({
      webhookUrl: process.env.SLACK_INQUIRY_WEBHOOK_URL,
      environment: securityEnvironmentLabel(process.env.V1_PUSH_ENVIRONMENT),
    });
    worker.registerHandler(WITHDRAWAL_FINALIZATION_REPORT_TYPE, withdrawalFinalizationSlack.handler);
  } else {
    new Logger('InquirySlackNotifier').warn(
      'SLACK_INQUIRY_WEBHOOK_URL is not configured; inquiry, login-anomaly, email-delivery and withdrawal-finalization Slack outbox events have no handler and retry until POISONED',
    );
  }
  worker.registerDurableAuditHandler('GAME_OPERATION_FLAG_CHANGED');
  worker.registerDurableAuditHandler('GAME_OPERATION_JOB_REQUEUED');
  // GAME_OPERATION_GATE_MODE_CHANGED (simplified-gate on/off toggle) is
  // written by the exact same writeControlEffect() helper as
  // GAME_OPERATION_FLAG_CHANGED above (game-operation-flags.ts) — same
  // audit-row + outbox-row shape, so it gets the identical durable-audit
  // treatment. Outbox-handler cleanup task found this type writing but
  // never claimed (retrying 6x then POISONED, since it's new this session).
  worker.registerDurableAuditHandler('GAME_OPERATION_GATE_MODE_CHANGED');

  // Task 12 reminders lane: reuses this same DB-leased worker (no second scheduler) — see
  // schedule-reminder.service.ts for the handler bodies. WebPushService is passed as the second
  // constructor argument (previously omitted, so worker-originated reminders persisted a durable
  // V1Notification row but never fired a Web Push, unlike the HTTP path) — WorkerNotificationsModule
  // already provides and exports WebPushService for exactly this call site.
  const notifications = app.get(NotificationsService);
  const webPush = app.get(WebPushService);
  const scheduleReminders = new ScheduleReminderService(notifications, webPush);
  worker.registerHandler('SCHEDULE_RSVP_DEADLINE_REMINDER', scheduleReminders.rsvpDeadlineReminderHandler);
  worker.registerHandler(
    'SCHEDULE_GUEST_RECRUITMENT_CLOSE_REMINDER',
    scheduleReminders.guestRecruitmentCloseReminderHandler,
  );
  // P1-4 fix: guest-recruitment.service.ts's createApplication() now records a durable outbox row
  // (business key `guest-application:{applicationId}:manager-notification`) in the same
  // transaction as the application insert, instead of a fire-and-forget NotificationsService call —
  // this handler claims and delivers it.
  worker.registerHandler(
    'SCHEDULE_GUEST_APPLICATION_MANAGER_NOTIFICATION',
    scheduleReminders.guestApplicationManagerNotificationHandler,
  );
  // 일정 생성·취소·시간 변경 알림(Task 180 H1) — team-schedules.service.ts 가 같은 트랜잭션에 넣은 outbox 행.
  worker.registerHandler(SCHEDULE_CREATED_NOTIFICATION_TYPE, scheduleReminders.scheduleCreatedNotificationHandler);
  worker.registerHandler(SCHEDULE_CANCELLED_NOTIFICATION_TYPE, scheduleReminders.scheduleCancelledNotificationHandler);
  worker.registerHandler(SCHEDULE_CHANGED_NOTIFICATION_TYPE, scheduleReminders.scheduleChangedNotificationHandler);
  worker.registerHandler(ABSENCE_REGISTERED_NOTIFICATION_TYPE, scheduleReminders.absenceRegisteredNotificationHandler);

  // 라인업 리마인더 lane. 이벤트가 아니라 "아직 안 한 상태"를 감지해야 하므로 주기
  // 스캔이 필요한데, 두 번째 스케줄러를 들이지 않고 이 워커의 outbox 루프를 그대로
  // 재사용한다 — 스캔 한 번이 끝날 때 다음 스캔을 outbox 행으로 예약하는 방식이다.
  const lineupTodos = app.get(LineupTodoService);
  const prisma = app.get(PrismaService);
  // 2026-08-27 감사 45: prisma를 LineupReminderService에 넘겨, scanHandler가 "다음 스캔
  // 예약"을 스캔 자체와 분리된 독립 트랜잭션으로 먼저 커밋할 수 있게 한다 — 스캔이
  // 실패해도 예약 체인이 함께 롤백되지 않는다(자세한 이유는 그 서비스의 docblock 참조).
  const lineupReminders = new LineupReminderService(lineupTodos, prisma, webPush);
  worker.registerHandler(LINEUP_REMINDER_SCAN_TYPE, lineupReminders.scanHandler);
  // 참석명단 포함 알림(Task 180 H1) — team-match-lineup.service.ts 가 제출 트랜잭션에 넣은 outbox 행.
  worker.registerHandler(LINEUP_INCLUDED_NOTIFICATION_TYPE, lineupReminders.lineupIncludedHandler);
  // 체인의 첫 고리. 이미 예약돼 있으면 슬롯 키가 같아 무시되므로, 워커를 몇 번 재시작해도
  // 스캔이 늘어나지 않는다. 반대로 어떤 이유로 체인이 끊겼더라도 다음 배포 때 되살아난다.
  await prisma.$transaction((tx) => scheduleNextScan(tx, new Date()));

  // 상대 없이 끝난 일반 팀매치 자동 취소(2026-10-21). 라인업 리마인더와 같은 자기 예약 스캔이고, 첫 고리는 여기서 심는다.
  const noOpponentCancel = new TeamMatchNoOpponentCancelService(prisma, webPush);
  worker.registerHandler(TEAM_MATCH_NO_OPPONENT_SCAN_TYPE, noOpponentCancel.scanHandler);
  await prisma.$transaction((tx) => scheduleNextNoOpponentScan(tx, new Date()));

  // 대관 신청의 답·결제 기한 만료(2026-12-29). 같은 자기 예약 스캔이다.
  const rentalExpiry = new RentalExpiryScanService(prisma, new RentalBookingService(prisma, notifications));
  worker.registerHandler(RENTAL_EXPIRY_SCAN_TYPE, rentalExpiry.scanHandler);
  await prisma.$transaction((tx) => scheduleNextRentalExpiryScan(tx, new Date()));

  // 끝난 지 24시간이 지난 「예정」 훈련·모임을 알림 없이 「완료」로 바꾼다(2026-11-23). 같은 자기 예약 스캔이다.
  const scheduleAutoComplete = new TeamScheduleAutoCompleteService(prisma);
  worker.registerHandler(TEAM_SCHEDULE_AUTO_COMPLETE_SCAN_TYPE, scheduleAutoComplete.scanHandler);
  await prisma.$transaction((tx) => scheduleNextScheduleAutoCompleteScan(tx, new Date()));

  // 결장 기간에 새로 걸린 일정의 자동 불참(2026-12-24). 같은 자기 예약 스캔이다.
  const absenceAttendance = new AbsenceAttendanceScanService(prisma);
  worker.registerHandler(ABSENCE_ATTENDANCE_SCAN_TYPE, absenceAttendance.scanHandler);
  await prisma.$transaction((tx) => scheduleNextAbsenceAttendanceScan(tx, new Date()));

  // 팀원 모집 끝남 처리·끝나기 3일 전 연장 안내(2026-12-07). 같은 자기 예약 스캔이다.
  const recruitmentScan = new TeamRecruitmentScanService(prisma, webPush);
  worker.registerHandler(TEAM_RECRUITMENT_SCAN_TYPE, recruitmentScan.scanHandler);
  await prisma.$transaction((tx) => scheduleNextRecruitmentScan(tx, new Date()));

  // 로그인 시도 기록·만료 챌린지 보관 정리(30일/7일). 같은 자기 예약 스캔이다.
  const loginSecurityRetention = new LoginSecurityRetentionService(prisma);
  worker.registerHandler(LOGIN_SECURITY_RETENTION_SCAN_TYPE, loginSecurityRetention.scanHandler);
  await prisma.$transaction((tx) => scheduleNextLoginSecurityRetentionScan(tx, new Date()));

  // 하루 한 번 바뀐 공개 주소를 IndexNow 로 알린다. 운영에서만 켜지고(INDEXNOW_KEY 필요), 같은 자기 예약 스캔이다.
  const indexNowSubmit = new IndexNowSubmitService(prisma, { slackWebhookUrl: process.env.SLACK_INQUIRY_WEBHOOK_URL });
  worker.registerHandler(INDEXNOW_SUBMIT_SCAN_TYPE, indexNowSubmit.scanHandler);
  await prisma.$transaction((tx) => scheduleNextIndexNowScan(tx, new Date()));

  // 어드민 발송 캠페인의 예약·청크 발송과 승인 대기 만료(Task 20261219 P2-2). 일감은 API 가 승인·요청 트랜잭션에 넣는다.
  const pushCampaigns = new PushCampaignDeliveryService(prisma, webPush);
  worker.registerHandler(PUSH_CAMPAIGN_DELIVER_TYPE, pushCampaigns.deliverHandler);
  worker.registerHandler(PUSH_CAMPAIGN_EXPIRE_TYPE, pushCampaigns.expireHandler);

  // 채팅 푸시: 보내는 요청이 메시지와 같은 트랜잭션에 방·창마다 일감 하나를 넣고, 여기서 모아 보낸다(Task 20261220 P5).
  const chatPushes = new ChatPushDeliveryService(prisma, webPush);
  worker.registerHandler(CHAT_PUSH_TYPE, chatPushes.pushHandler);
  worker.registerHandler(CHAT_PUSH_SEND_TYPE, chatPushes.sendHandler);

  // 광고성 정보 수신 동의 2년 확인 안내. 동의할 때 예약된 일감이라 첫 고리를 심지 않는다.
  // 푸시가 한 곳에도 안 닿은 회원은 문자로 보충한다(MARKETING_RECONFIRM_SMS_ENABLED=true 일 때만).
  const smsEventLog = new SmsEventLogService(prisma);
  const marketingReconfirm = new MarketingConsentReconfirmService(
    webPush,
    selectSmsSender<SolapiSmsSender | GabiaSmsSender>(new SolapiSmsSender(smsEventLog), new GabiaSmsSender(smsEventLog)),
  );
  worker.registerHandler(MARKETING_CONSENT_RECONFIRM_TYPE, marketingReconfirm.handler);

  // 30일이 지난 완료 일감 정리(지워도 되는 종류만). 같은 자기 예약 스캔이다.
  const outboxRetention = new OutboxRetentionService(prisma);
  worker.registerHandler(OUTBOX_RETENTION_SCAN_TYPE, outboxRetention.scanHandler);
  await prisma.$transaction((tx) => scheduleNextOutboxRetentionScan(tx, new Date()));

  // 어드민 사용자 지표: KST 00:10 마다 지난 90일 집계를 덮어쓰고 90일 지난 활동 기록을 지운다. 같은 자기 예약 스캔이다.
  const dailyMetricsRollup = new DailyMetricsRollupService(prisma);
  worker.registerHandler(DAILY_METRICS_ROLLUP_SCAN_TYPE, dailyMetricsRollup.scanHandler);
  await prisma.$transaction((tx) => scheduleNextDailyMetricsRollup(tx, new Date()));

  app.setGlobalPrefix('api/v1');
  app.useGlobalPipes(new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: true,
    transformOptions: { enableImplicitConversion: true },
  }));
  app.enableShutdownHooks();
  await app.listen(workerPort());

  try {
    await worker.run();
  } catch (error) {
    await worker.shutdown();
    await app.close();
    throw error;
  }
}

bootstrap().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`v1 game operations worker terminated: ${message}`);
  process.exitCode = 1;
});

function workerPort(): number {
  const value = process.env.WORKER_PORT;
  const port = value === undefined ? 8122 : Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error('WORKER_PORT must be an integer between 1 and 65535');
  }
  return port;
}
