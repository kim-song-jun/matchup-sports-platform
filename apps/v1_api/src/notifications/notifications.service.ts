import { ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, V1CompetitionKind, V1NotificationTargetType } from '@prisma/client';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { V1AuthUser } from '../auth/v1-auth-user';
import { isQuietHour, nightPushAllowed } from '../common/quiet-hours';
import { PrismaService } from '../prisma/prisma.service';
import { PHONE_VERIFICATION_ROUTE } from '../verification/phone-verification-access';
import {
  NotificationsQueryDto,
  ReadAllNotificationsDto,
  UpdateNotificationPreferencesDto,
} from './dto/notifications.dto';
import { REALTIME_NOTIFIER, RealtimeNotifierPort } from './realtime-notifier.port';
import { WebPushService } from './web-push.service';
import type { AlimtalkRequest } from './alimtalk/alimtalk-request';
import { hasMarketingConsent } from '../marketing-consent/marketing-consent-policy';

/** Notification event types emitted by domain services. */
export type NotificationEventType =
  | 'match_application_received'
  | 'match_application_approved'
  | 'match_application_rejected'
  | 'match_cancelled'
  | 'match_closed'
  | 'match_completed'
  | 'match_no_show'
  | 'match_participant_removed'
  | 'match_updated'
  | 'match_proceed_confirmed'
  // 개인 매치 전날 한 번(호스트·확정 참가자). 발송은 jobs/lineup-reminders 워커가 tx 로 직접 쓴다 — targetId 는 matchId.
  | 'match_day_before_reminder'
  | 'team_join_application_received'
  | 'team_join_application_accepted'
  | 'team_join_application_rejected'
  | 'team_match_application_received'
  | 'admin_team_match_application_received'
  | 'team_match_application_withdrawn'
  | 'team_match_application_approved'
  | 'team_match_application_rejected'
  | 'team_match_closed'
  | 'team_match_cancelled'
  | 'team_match_completed'
  | 'team_match_updated'
  | 'tournament_registration_confirmed'
  | 'tournament_registration_waitlisted'
  | 'tournament_registration_cancelled'
  | 'tournament_registration_submitted'
  | 'tournament_record_consent_invite'
  | 'tournament_payment_confirmed'
  | 'tournament_announcement_published'
  | 'tournament_completed_review_request'
  /** 정규리그+N개 토너먼트에서 운영자가 진출팀을 확정했을 때, 진출한 팀의 팀장·매니저에게. */
  | 'tournament_finals_advanced'
  /**
   * 대회 개인 수상자 본인에게 보내는 알림. 1차 대회(2026-08-15~16) 회고
   * "시상식에 딱 1,2,3등 팀만 남음" — 실은 통지 문제였다. 수상자가 저장돼도
   * 본인이 알 방법이 없어서, 자리를 뜬 사람은 자기가 받았다는 사실조차 몰랐다.
   */
  | 'tournament_award_received'
  | 'team_invitation_received'
  | 'team_invitation_accepted'
  // 팀 역할 변경(Task 180 H1-roles): 바뀐 본인에게, 팀장이 바뀌면 나머지 매니저에게도.
  | 'team_manager_assigned'
  | 'team_manager_revoked'
  | 'team_owner_received'
  | 'team_owner_changed'
  // 내보내진 본인에게(이유는 싣지 않는다) — Task 180 H1-removed.
  | 'team_membership_removed'
  // 스스로 나간 멤버를 팀장·매니저에게(H1-left). 팀 채팅의 '나갔어요' 줄은 ChatService.recordSystemLine 이 쓴다.
  | 'team_member_left'
  // 초대한 사람에게(H1-invite-declined). 이유·다시 초대 권유는 싣지 않는다.
  | 'team_invitation_declined'
  // 팀원 모집(2026-12-07): 끝나기 3일 전 연장 안내, 기간·정원·가입 닫힘으로 끝났을 때 팀장·매니저에게.
  // 워커(jobs/team-recruitment)가 직접 쓴다 — targetId 는 teamId, {reason} 은 끝난 이유 문장이다.
  | 'team_recruitment_ending'
  | 'team_recruitment_closed'
  // 결장 기간을 등록했을 때(2026-12-24): 참석으로 답한 일정이 불참으로 바뀐 본인에게, 이미 낸 매치 명단에 그 선수가
  // 있으면 팀장·매니저에게. 워커(jobs/schedule-reminders)가 outbox 로 받아 쓴다 — targetId 는 teamId.
  | 'team_absence_attendance_changed'
  | 'team_absence_lineup_notice'
  // 팀 일정 생성·취소·시간 변경(H1-schedule-*). 워커(jobs/schedule-reminders)가 outbox 로 받아 쓴다 — targetId "${teamId}:${scheduleId}".
  | 'team_schedule_created'
  | 'team_schedule_cancelled'
  | 'team_schedule_changed'
  | 'team_contact_received'
  | 'team_contact_accepted'
  | 'team_contact_declined'
  | 'inquiry_answered'
  // 로그인한 계정에 카카오·Apple 로그인이 연결됐을 때 그 계정에게. 보안 알림이라 알림 설정과 무관하게
  // 연결과 같은 트랜잭션에서 남긴다(createInTransaction — emitNotification 의 설정 확인을 거치지 않는다).
  | 'social_identity_linked'
  // 로그인 수단을 직접 해제했을 때 그 계정에게(POST /auth/identities/unlink). social_identity_linked 와 같이 설정과 무관하게
  // 해제와 같은 트랜잭션에서 남긴다.
  | 'social_identity_unlinked'
  // 운영자가 이 계정의 휴대폰 번호를 해제했을 때 그 계정에게. 보안 알림이라 social_identity_linked 와 같이
  // 설정과 무관하게 해제와 같은 트랜잭션에서 남긴다. 도착지는 번호를 다시 인증하는 화면이다.
  | 'phone_released_by_operator'
  // 로그인한 계정의 이메일(연락·로그인 ID)이 바뀌었을 때 그 계정에게. 보안 알림이라 알림 설정과 무관하게 변경과 같은
  // 트랜잭션에서 남긴다(createInTransaction). 이메일 증명을 거친 변경에만 보내고, 주소는 가려서 싣는다.
  | 'email_changed'
  // 광고성 정보 수신 동의·철회 처리 결과 통지(정보통신망법 제50조 ⑦)와 2년 확인 안내(⑧). 법이 정한 통지라 알림 설정과
  // 무관하게 남긴다(createInTransaction). 광고가 아니므로 「(광고)」를 붙이지 않는다.
  | 'marketing_consent_granted'
  | 'marketing_consent_withdrawn'
  | 'marketing_consent_reconfirm'
  // H3: 팀장·어드민이 팀을 보관(해체)하면 팀원 전원과 가입 신청자에게 한 번 알린다. 도착지는 해체된 팀 페이지.
  | 'team_dissolved'
  // Task 12, reminders lane: fired by the durable worker (jobs/schedule-reminders/schedule-reminder.service.ts)
  // once the reminder's outbox row (inserted by schedule-auto-reminders.ts) is claimed.
  // (P1-4 fix: 'schedule_guest_application_received' — the interactive, GuestRecruitmentService-
  // emitted sibling of these two — was removed from this union entirely. That event's own delivery
  // moved to the same durable-outbox-worker pattern as these two (see
  // guest-recruitment.service.ts's createApplication and schedule-reminder.service.ts's new
  // guestApplicationManagerNotificationHandler), so nothing calls emitNotification*() with it
  // anymore; keeping a permanently-unreachable literal (and its EVENT_TITLES/EVENT_BODIES/
  // preferenceFieldForEvent/targetTypeForEvent entries) around would have been exactly the kind of
  // tech debt this repo's Core Engineering Principle #1 forbids leaving behind.)
  | 'schedule_rsvp_deadline_reminder'
  | 'schedule_guest_recruitment_close_reminder'
  // 대회·리그 경기 일정 알림: 운영자 한 번의 조작으로 경기 일정이 정해지거나 바뀌면 그 경기의 두 팀(팀장·매니저·참가 명단 선수)에게
  // 한 사람당 한 건으로 알린다(tournaments/fixture-schedule-notice.ts). 리그는 targetType 'team_match' + 경기 id,
  // 대회는 'tournament' + "${tournamentId}:${경기 id}" 이고 발송 쪽이 `competitionKind` 로 알려 준다.
  | 'competition_fixture_scheduled'
  | 'competition_fixture_changed'
  // 팀 제외(removeTeam)·대진 단건 취소(cancelFixture)·재생성(regenerateFixtures)으로 예정 대진이 취소되면 관련 팀(들)의
  // owner/manager에게 알린다. 리그 대진은 team-matches.service.ts의 cancel()이 거부하므로(LEAGUE_FIXTURE_HOST_CANCEL_FORBIDDEN)
  // team_match_cancelled 로는 닿지 않는다.
  | 'league_fixture_cancelled'
  // 승격·강등·잔류가 확정된 순간 팀장에게 알린다(league-series-admin.service.ts).
  | 'league_promotion_promoted'
  | 'league_promotion_relegated'
  | 'league_promotion_stayed'
  | 'league_promotion_withdrawn'
  // 독립 리그의 다음 시즌(2026-11-03): 이어진 새 리그가 접수를 시작하면 지난 시즌 확정 팀의 팀장·매니저에게 알린다.
  // targetId 는 새 리그 id 이고, 누르면 그 리그 신청 화면으로 간다(deepLinkForEvent).
  | 'league_next_season_registration_opened'
  // 리그 알림 문구 전용화(2026-08-25): 위 team_match_completed는 일반 팀매치 문구
  // ("팀매치가 완료됐어요. 리뷰를 남겨보세요!")로 고정돼 있어 리그 대진에는 맞지 않는다
  // (리그는 순위에 반영되는 확정 결과지, 리뷰를 남기는 흐름이 아니다 — Task 166 이
  // 이의 경로를 없애면서 "이의 제기 기간" 서술도 함께 정정했다).
  // team-match-completion-notification.service.ts가 leagueId 유무로 갈라 이 타입과
  // team_match_completed 중 하나를 골라 쓴다 — 실제 발송은 그 파일이 outbox tx 안에서
  // 직접 V1Notification을 쓰므로(top of team-match-completion-notification.service.ts
  // 참조) 여기 title/deepLink는 그 문구의 단일 소스다. 본문은 스코어·승패·개인 기록이 받는
  // 사람마다 달라 game-operations/official-result-notice.ts 가 조립한다(Task 180 G7).
  | 'league_team_match_completed'
  // 대회 경기 결과 확정(tournament-fixture-completion-notification.service.ts). targetId 는
  // "${tournamentId}:${teamMatchId}" 복합 — 경기 상세가 2계층 경로라서다.
  | 'tournament_match_completed'
  // 확정된 대회 경기 결과를 어드민이 정정해 다시 확정했을 때(MD-QA #79). 같은 복합 targetId 를 쓰고,
  // 발송은 completed 와 같은 tournament-fixture-completion-notification.service.ts 가 한다.
  | 'tournament_match_result_corrected'
  // 결과 확정·정정 직후 그 팀의 다음 경기에 못 뛰는 선수(출전정지)와 경고 한 장이면 정지인 선수(경고 임박)를 팀장·매니저와
  // 대회 운영진에게 알린다(MD-QA #191). 발송은 game-operations/suspension-notice.service.ts 가 outbox tx 로 직접 쓰고,
  // targetType 'team' · targetId 팀 id · 딥링크는 그 팀의 다음 경기 명단이다.
  | 'player_suspension_notice'
  | 'player_suspension_warning'
  // 경기 전 알림(Task 180 G7): 출전자에게 전날 한 번(대회·리그 팀장·매니저는 기존 "명단 확인"을 받는다),
  // 킥오프 2시간 전에 출전자와 팀장·매니저에게 한 번. 발송은 jobs/lineup-reminders 워커가 tx 로 직접 쓴다.
  // 대회 경기는 targetType 'tournament' + "${tournamentId}:${teamMatchId}", 나머지는 'team_match' + teamMatchId.
  | 'game_day_before_reminder'
  | 'game_kickoff_reminder'
  // 친선 참석명단에 오른 선수에게(H1-lineup-included). 발송은 워커(jobs/lineup-reminders)가 outbox 로 받아 쓴다.
  | 'team_match_lineup_included'
  // 내 기록 연결(claim) 승인 요청 (2026-08-26, attest UI C안): 신청이 들어오면 확인자
  // 후보에게 알린다 — 요청이 24시간 뒤 만료되는데 알림 없이는 확인자가 신청 사실
  // 자체를 알 수 없었다. 소스별로 딥링크·게이트가 달라 두 타입으로 나눈다.
  // 발송은 games/identity-attest-notification.ts 가 tx 안에서 V1Notification 을 직접
  // 쓴다(team-match-completion-notification.service.ts 선례 — GamesModule 이
  // NotificationsServiceModule 을 import 하면 RealtimeModule 경유 순환이 생겨서다).
  // 여기 title/body/deepLink 는 그 문구의 단일 소스다.
  | 'team_match_identity_attest_requested'
  | 'tournament_identity_attest_requested'
  // 만료 통보(2026-08-26): 24시간 안에 아무도 확인하지 않으면 **신청자에게** 알린다.
  // 예전에는 만료가 다음 attest 시도 때에야 기록되는 lazy 처리라, 신청자는 자기 요청이
  // 끝났는지 알 방법이 없었다(화면에서도 조용히 사라진다). 예약 잡
  // (jobs/identity-link/identity-link-expiry.service.ts)이 발송한다.
  | 'team_match_identity_attest_expired'
  | 'tournament_identity_attest_expired'
  // 승인/거절 결정 통보(2026-08-27 감사 결함 수정): attestIdentityLink 가 REQUESTED 를
  // ATTESTED/REJECTED 로 종결해도 신청자에게는 어떤 알림도 나가지 않았다 — 승인함
  // 목록도 `event.userId !== user.id` 로 신청자 본인을 명시적으로 제외해서 신청자가
  // 자기 요청의 결과를 확인할 방법 자체가 없었다. 특히 거절은 만료 잡(위 *_expired)의
  // 대상도 아니라서(종결 이벤트가 이미 있으면 lazy expiry 가 no-op) 완전한 침묵이었다.
  // 발송은 games/identity-attest-notification.ts 가 attestIdentityLink 의 같은 tx 안에서
  // V1Notification 을 직접 쓴다(위 *_requested 와 동일한 이유·패턴).
  | 'team_match_identity_attest_approved'
  | 'tournament_identity_attest_approved'
  | 'team_match_identity_attest_rejected'
  | 'tournament_identity_attest_rejected'
  // 구장 대관(2026-12-29). targetId 는 예약 id 다.
  | 'rental_request_received'
  | 'rental_booking_confirmed'
  | 'rental_booking_withdrawn'
  | 'rental_approved'
  | 'rental_rejected'
  | 'rental_cancelled'
  | 'rental_expired'
  | 'rental_turn'
  | 'rental_overlap';

/** V1NotificationPreference 컬럼 중 이벤트 발송을 게이트하는 필드들. */
type NotificationPrefField = keyof Pick<
  {
    matchEnabled: boolean;
    teamEnabled: boolean;
    teamMatchEnabled: boolean;
    chatEnabled: boolean;
    activityEnabled: boolean;
    importantEnabled: boolean;
    noticeEnabled: boolean;
    marketingEnabled: boolean;
  },
  'matchEnabled' | 'teamEnabled' | 'teamMatchEnabled' | 'activityEnabled' | 'importantEnabled'
>;

/**
 * 밤(KST 21~9시)에는 알림함에만 쌓고 푸시를 보내지 않는 축 — 팀·팀매치 사건 알림(Task 180 H1-night).
 * 아침에 몰아 보내지 않는다. 그 밤이 끝나기 전에 시작하는 일정·경기에 관한 알림만 예외로 밤에도 푸시한다.
 */
const NIGHT_HELD_PREF_FIELDS: ReadonlySet<NotificationPrefField> = new Set(['teamEnabled', 'teamMatchEnabled']);

/** 팀 멤버십이 바뀐 사건 알림(Task 180 H1)과 팀원 모집 알림. targetType 'team' · targetId teamId · 수신 설정 teamEnabled. */
const TEAM_MEMBERSHIP_EVENTS: ReadonlySet<NotificationEventType> = new Set([
  'team_manager_assigned',
  'team_manager_revoked',
  'team_owner_received',
  'team_owner_changed',
  'team_membership_removed',
  'team_member_left',
  'team_invitation_declined',
  'team_recruitment_ending',
  'team_recruitment_closed',
  'team_absence_attendance_changed',
  'team_absence_lineup_notice',
]);

/** targetId 가 "${teamId}:${scheduleId}" 인 일정 알림 — 야간 예외 판정에 일정 시작 시각을 읽는다. */
const SCHEDULE_TARGET_EVENTS: ReadonlySet<NotificationEventType> = new Set([
  'schedule_rsvp_deadline_reminder',
  'schedule_guest_recruitment_close_reminder',
  'team_schedule_created',
  'team_schedule_cancelled',
  'team_schedule_changed',
]);

/** 경기 일정 알림 — 설정 축은 teamMatch 이고, 대상(리그 경기 / 대회 경기)은 발송 쪽이 알려 준다. */
const FIXTURE_SCHEDULE_EVENTS: ReadonlySet<NotificationEventType> = new Set([
  'competition_fixture_scheduled',
  'competition_fixture_changed',
]);

/**
 * 문구 표(EVENT_TITLES·EVENT_BODIES)의 `{name}` 같은 자리에 들어갈 값. 호출부는 값만 넘기고 문장은 표가 정한다.
 * 채우지 못한 자리가 남으면 그 알림은 만들지 않는다(`{team}` 이 사용자에게 보이면 안 된다).
 */
export type NotificationCopyVars = Readonly<
  Partial<Record<'name' | 'team' | 'count' | 'others' | 'title' | 'when' | 'reason' | 'matchup', string>>
>;

export interface NotificationEmitOptions {
  readonly vars?: NotificationCopyVars;
  /** Per-recipient dedupe: stored as `${businessKey}:${userId}`; a repeat emit is skipped. */
  readonly businessKey?: string;
  /** 정규 리그의 신청 알림이면 제목이 '대회' 대신 '리그'로 나간다(`LEAGUE_EVENT_TITLES`). */
  readonly competitionKind?: V1CompetitionKind | null;
  /** 푸시가 어느 기기에도 닿지 않으면 대신 보낼 카카오 알림톡(`AlimtalkService`). */
  readonly alimtalk?: AlimtalkRequest;
}

/** 대회·리그 신청 알림 본문에 넣는 이름. `kind` 가 null 인 옛 행은 대회다. */
export function competitionNounFor(kind: V1CompetitionKind | null | undefined): '대회' | '리그' {
  return kind === V1CompetitionKind.regular_league ? '리그' : '대회';
}

/** 알림 문구에 넣을 사람 이름 — 화면의 멤버 목록과 같은 우선순위(닉네임 → 표시 이름). */
export function notificationPersonName(profile: { nickname: string | null; displayName: string | null } | null | undefined): string {
  return profile?.nickname ?? profile?.displayName ?? '팀원';
}

export function renderNotificationCopy(template: string, vars: NotificationCopyVars = {}): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => {
    const value = vars[key as keyof NotificationCopyVars];
    if (value === undefined) throw new Error(`notification copy var missing: ${key}`);
    return value;
  });
}

/** Preference field in V1NotificationPreference that gates the event type. */
function preferenceFieldForEvent(type: NotificationEventType): NotificationPrefField {
  // 사용자가 직접 접수한 1:1 문의의 답변은 놓치면 안 되는 알림이므로
  // 활동 알림(activityEnabled)이 아니라 중요 알림(importantEnabled)으로 게이트한다.
  if (type === 'inquiry_answered') {
    return 'importantEnabled';
  }
  // 대관은 승인·결제 기한이 10~15분이라 놓치면 예약이 사라진다.
  if (type.startsWith('rental_')) return 'importantEnabled';
  if (type === 'team_dissolved') {
    return 'teamEnabled';
  }
  if (
    type === 'match_application_received' ||
    type === 'match_application_approved' ||
    type === 'match_application_rejected' ||
    type === 'match_cancelled' ||
    type === 'match_closed' ||
    type === 'match_updated' ||
    type === 'match_proceed_confirmed' ||
    type === 'match_day_before_reminder' ||
    type === 'match_completed' ||
    type === 'match_no_show' ||
    type === 'match_participant_removed'
  ) {
    return 'matchEnabled';
  }
  if (TEAM_MEMBERSHIP_EVENTS.has(type)) return 'teamEnabled';
  if (
    type === 'team_join_application_received' ||
    type === 'team_join_application_accepted' ||
    type === 'team_join_application_rejected' ||
    type === 'team_invitation_received' ||
    type === 'team_invitation_accepted' ||
    SCHEDULE_TARGET_EVENTS.has(type) ||
    type === 'team_contact_received' ||
    type === 'team_contact_accepted' ||
    type === 'team_contact_declined'
  ) {
    return 'teamEnabled';
  }
  if (
    type === 'team_match_application_received' ||
    type === 'admin_team_match_application_received' ||
    type === 'team_match_application_withdrawn' ||
    type === 'team_match_application_approved' ||
    type === 'team_match_application_rejected' ||
    type === 'team_match_closed' ||
    type === 'team_match_cancelled' ||
    type === 'team_match_updated' ||
    type === 'team_match_completed' ||
    FIXTURE_SCHEDULE_EVENTS.has(type) ||
    type === 'league_fixture_cancelled' ||
    type === 'league_team_match_completed' ||
    type === 'player_suspension_notice' ||
    type === 'player_suspension_warning' ||
    type === 'game_day_before_reminder' ||
    type === 'game_kickoff_reminder' ||
    type === 'team_match_lineup_included' ||
    type === 'team_match_identity_attest_requested' ||
    type === 'team_match_identity_attest_expired' ||
    type === 'team_match_identity_attest_approved' ||
    type === 'team_match_identity_attest_rejected'
  ) {
    return 'teamMatchEnabled';
  }
  if (
    type === 'tournament_registration_confirmed' ||
    type === 'tournament_registration_waitlisted' ||
    type === 'tournament_registration_cancelled' ||
    type === 'tournament_registration_submitted' ||
    type === 'tournament_record_consent_invite' ||
    type === 'tournament_payment_confirmed' ||
    type === 'tournament_announcement_published' ||
    type === 'tournament_completed_review_request' ||
    type === 'tournament_finals_advanced' ||
    // 수상 알림도 대회 활동이다 — 나머지 대회 알림 7종과 같은 축으로 게이트한다.
    // importantEnabled 는 "놓치면 안 되는 1:1 문의 답변" 전용이라 성격이 다르고,
    // 새 preference 컬럼을 만들면 마이그레이션이 붙는데 그럴 이유가 없다.
    type === 'tournament_award_received' ||
    type === 'tournament_match_completed' ||
    type === 'tournament_match_result_corrected' ||
    // 신원 연결 승인 요청·만료·승인·거절(대회 판)도 대회 활동 축이다.
    type === 'tournament_identity_attest_requested' ||
    type === 'tournament_identity_attest_expired' ||
    type === 'tournament_identity_attest_approved' ||
    type === 'tournament_identity_attest_rejected'
  ) {
    return 'activityEnabled';
  }
  // league_promotion_* — 특정 경기가 아니라 팀의 시즌 소속(승격/강등/잔류) 자체가 바뀌는
  // 이벤트라 teamMatchEnabled가 아니라 team_join/invitation과 같은 teamEnabled로 게이트한다.
  if (
    type === 'league_promotion_promoted' ||
    type === 'league_promotion_relegated' ||
    type === 'league_promotion_stayed' ||
    type === 'league_promotion_withdrawn'
  ) {
    return 'teamEnabled';
  }
  return 'activityEnabled';
}

function targetTypeForEvent(type: NotificationEventType, competitionKind?: V1CompetitionKind | null): V1NotificationTargetType {
  // 대관은 전용 targetType 없이 'system' 으로 두고 목적지는 deepLinkForEvent 가 정한다.
  if (type.startsWith('rental_')) return 'system';
  if (type === 'inquiry_answered') {
    return 'inquiry';
  }
  if (FIXTURE_SCHEDULE_EVENTS.has(type)) {
    return competitionKind === V1CompetitionKind.regular_league ? 'team_match' : 'tournament';
  }
  if (
    type === 'social_identity_linked' ||
    type === 'social_identity_unlinked' ||
    type === 'phone_released_by_operator' ||
    type === 'email_changed' ||
    type === 'marketing_consent_granted' ||
    type === 'marketing_consent_withdrawn' ||
    type === 'marketing_consent_reconfirm'
  ) {
    return 'system';
  }
  if (type === 'team_dissolved') {
    return 'team';
  }
  if (
    type === 'match_application_received' ||
    type === 'match_application_approved' ||
    type === 'match_application_rejected' ||
    type === 'match_cancelled' ||
    type === 'match_closed' ||
    type === 'match_updated' ||
    type === 'match_proceed_confirmed' ||
    type === 'match_day_before_reminder' ||
    type === 'match_completed' ||
    type === 'match_no_show' ||
    type === 'match_participant_removed'
  ) {
    return 'match';
  }
  // team_contact_* — 컨택 = 채팅방(스펙 §1 결정 1). targetId 가 이제 contactId 가 아니라
  // roomId 라 targetType 도 'team' 이 아니라 'chat' 이어야 GET /chat/rooms/:id 로 바로
  // 이어진다(팀 목록/상세 API 는 아래 §3.2 에서 삭제됨). 'team' 분기보다 먼저 검사한다.
  if (
    type === 'team_contact_received' ||
    type === 'team_contact_accepted' ||
    type === 'team_contact_declined'
  ) {
    return 'chat';
  }
  if (
    TEAM_MEMBERSHIP_EVENTS.has(type) ||
    type === 'team_join_application_received' ||
    type === 'team_join_application_accepted' ||
    type === 'team_join_application_rejected' ||
    type === 'team_invitation_received' ||
    type === 'team_invitation_accepted' ||
    type === 'player_suspension_notice' ||
    type === 'player_suspension_warning' ||
    SCHEDULE_TARGET_EVENTS.has(type)
  ) {
    return 'team';
  }
  if (
    type === 'tournament_registration_confirmed' ||
    type === 'tournament_registration_waitlisted' ||
    type === 'tournament_registration_cancelled' ||
    type === 'tournament_registration_submitted' ||
    type === 'tournament_record_consent_invite' ||
    type === 'tournament_payment_confirmed' ||
    type === 'tournament_announcement_published' ||
    type === 'tournament_completed_review_request' ||
    type === 'tournament_finals_advanced' ||
    type === 'tournament_award_received' ||
    type === 'tournament_match_completed' ||
    type === 'tournament_match_result_corrected' ||
    // targetId 는 "${tournamentId}:${fixtureId}" 복합 문자열 — 경기 상세가 2계층 경로라서다.
    // schedule_rsvp_deadline_reminder 의 기존 복합 targetId 선례를 따르고, 딥링크는
    // deepLinkForEvent 에서 명시적으로 파싱한다.
    type === 'tournament_identity_attest_requested' ||
    type === 'tournament_identity_attest_expired' ||
    type === 'tournament_identity_attest_approved' ||
    type === 'tournament_identity_attest_rejected' ||
    type === 'league_next_season_registration_opened'
  ) {
    return 'tournament';
  }
  // league_promotion_* — 새 V1NotificationTargetType 값을 추가하려면 마이그레이션이
  // 필요하다(DB enum). 기존 'team' 타입으로 의미가 충분하다: 승격/강등/잔류는 결국
  // "이 팀의 시즌 소속이 바뀌었다"는 팀 단위 사실이라 team_join/invitation과 같은 부류다.
  // 실제 목적지(리그 상세 페이지)는 deepLinkForEvent에서 targetType과 무관하게
  // 명시적으로 오버라이드한다(team_contact_* 항목의 기존 선례와 동일한 패턴).
  if (
    type === 'league_promotion_promoted' ||
    type === 'league_promotion_relegated' ||
    type === 'league_promotion_stayed' ||
    type === 'league_promotion_withdrawn'
  ) {
    return 'team';
  }
  // league_fixture_cancelled도 여기 fallthrough로 떨어진다 — 팀매치(리그 대진) 취소 이벤트라
  // 'team_match'가 맞다. targetId는 리그당 배치 발송이라 leagueId를 쓴다(특정 team_match id가 아니라
  // 리그 전체를 가리킴 — deepLinkForEvent에서 명시적으로 처리한다).
  // league_team_match_completed(리그 알림 문구 전용화)도 여기로 떨어진다 — 특정
  // 팀매치(경기)에 대한 것이라 같은 이유로 'team_match'이고, targetId 로 teamMatchId 를
  // 그대로 쓴다.
  return 'team_match';
}

/**
 * Maps a notification targetType to its consumer route base. Naive pluralization
 * (`targetType + 's'`) breaks for 'match'/'team_match' → '/matchs'/'/team-matchs',
 * so map explicitly to the real Next.js routes.
 */
const ROUTE_BASE_BY_TARGET_TYPE: Partial<Record<V1NotificationTargetType, string>> = {
  match: '/matches',
  team: '/teams',
  team_match: '/team-matches',
  tournament: '/tournaments',
  inquiry: '/my/inquiries',
};

function deepLinkForTarget(
  targetType: V1NotificationTargetType,
  targetId: string | null,
): string | null {
  if (!targetId) return null;
  const base = ROUTE_BASE_BY_TARGET_TYPE[targetType] ?? `/${targetType.replace(/_/g, '-')}s`;
  return `${base}/${targetId}`;
}

/**
 * 알림 문구·딥링크의 단일 소스 조회 — NotificationsService 를 거치지 않고 자체
 * 트랜잭션 안에서 v1_notifications 에 직접 쓰는 발송 경로(아웃박스 핸들러 등)가
 * 문구를 **복사하지 않고 여기서 읽게** 하기 위해 둔다. 적대 리뷰(2026-08-25)가
 * league_team_match_completed 의 문구가 테이블과 발송 경로에 두 벌로 존재해
 * 조용히 갈라질 수 있음을 지적했다 — 이 헬퍼가 그 두 번째 사본을 없앤다.
 * body 는 호출부가 동적 본문(경기 제목 인용 등)으로 덮는 관례라 기본값만 준다.
 */
export function notificationCopyFor(
  type: NotificationEventType,
  targetType: V1NotificationTargetType,
  targetId: string | null,
  vars?: NotificationCopyVars,
): { title: string; defaultBody: string; deepLink: string | null } {
  return {
    title: renderNotificationCopy(EVENT_TITLES[type], vars),
    defaultBody: renderNotificationCopy(EVENT_BODIES[type], vars),
    deepLink: deepLinkForEvent(type, targetType, targetId),
  };
}

const NOTIFICATION_SETTINGS_ROUTE = '/my/settings/notifications';

/** 초대받은 사람이 수락·거절하는 내 초대함. 초대 도착 알림의 도착지이자, 그 알림을 찾는 열쇠다. */
const TEAM_INVITATION_INBOX_LINK = '/my/invitations';

function deepLinkForEvent(
  type: NotificationEventType,
  targetType: V1NotificationTargetType,
  targetId: string | null,
): string | null {
  if (type.startsWith('rental_')) {
    if (type === 'rental_request_received' || type === 'rental_booking_confirmed' || type === 'rental_booking_withdrawn') return '/rentals/owner';
    return targetId ? `/rentals/bookings/${targetId}` : '/rentals/bookings';
  }
  // 취소된 팀매치는 사용자 상세에서 사라지므로 알림도 존재하는 목록으로 보낸다.
  if (type === 'team_match_cancelled') return '/team-matches';
  if (type === 'admin_team_match_application_received' && targetId) {
    return `/admin/team-matches/${targetId}`;
  }
  if (type === 'team_join_application_received' && targetId) {
    return `/teams/${targetId}/members?tab=requests`;
  }
  if (type === 'team_invitation_declined' && targetId) {
    return `/teams/${targetId}/invite`;
  }
  if (type === 'social_identity_linked' || type === 'social_identity_unlinked' || type === 'email_changed') {
    return '/my/settings';
  }
  if (type === 'phone_released_by_operator') {
    return PHONE_VERIFICATION_ROUTE;
  }
  if (type === 'marketing_consent_granted' || type === 'marketing_consent_withdrawn') {
    return NOTIFICATION_SETTINGS_ROUTE;
  }
  if (type === 'marketing_consent_reconfirm') {
    return `${NOTIFICATION_SETTINGS_ROUTE}?notice=marketing-reconfirm`;
  }
  // 새 팀장·나간 멤버 알림은 멤버 관리(멤버 탭)로 — 나머지 역할 알림은 기본 팀 상세로 간다.
  if ((type === 'team_owner_received' || type === 'team_member_left') && targetId) {
    return `/teams/${targetId}/members`;
  }
  // 초대받은 사람이 수락·거절하는 곳은 팀 상세가 아니라 내 초대함이다. targetId 는 팀 id 그대로다.
  if (type === 'team_invitation_received') {
    return TEAM_INVITATION_INBOX_LINK;
  }
  // team_contact_* — 컨택 = 채팅방(스펙 §1 결정 1). targetId 는 이제 contactId 가 아니라
  // roomId 다(TeamContactsService.notifyTeamManagers 가 roomId 를 넘긴다). targetType 도
  // 'chat' 으로 바뀌었지만 ROUTE_BASE_BY_TARGET_TYPE 에 'chat' 항목이 없어 폴백하면
  // `/${targetType}s` = '/chats' 라는 404 링크가 만들어진다 — 명시적으로 보낸다.
  if (
    (type === 'team_contact_received' ||
      type === 'team_contact_accepted' ||
      type === 'team_contact_declined') &&
    targetId
  ) {
    return `/chat/${targetId}`;
  }
  // 완료 알림은 본문이 "리뷰를 남겨보세요!"인데 링크는 매치 상세로 보내고 있었다 — 그 화면엔
  // 후기 CTA가 없어서 알림을 눌러도 후기를 쓸 수 없는 막다른 길이었다. 작성 화면으로 바로 보낸다.
  if (type === 'match_completed' && targetId) {
    return `/my/reviews/match/${targetId}`;
  }
  if (type === 'team_match_completed' && targetId) {
    return `/my/reviews/team_match/${targetId}`;
  }
  // 진출 알림은 대회 상세가 아니라 진출한 토너먼트의 대진이 보이는 순위·대진표 화면으로 보낸다.
  if (type === 'tournament_finals_advanced' && targetId) {
    return `/tournaments/${targetId}/bracket`;
  }
  // 대회 후기는 상호 후기(/my/reviews)가 아니라 대회별 시상·후기 화면에서 쓴다.
  if (
    (type === 'tournament_completed_review_request' || type === 'tournament_award_received') &&
    targetId
  ) {
    return `/tournaments/${targetId}/awards`;
  }
  // 기록 공개 동의 안내는 대회 상세가 아니라 동의를 실제로 켤 수 있는 화면으로 보낸다 --
  // 대회 상세로 보내면 알림을 눌러도 동의를 켤 방법이 없는 막다른 길이 된다
  // (match_completed 가 같은 이유로 후기 작성 화면으로 가는 것과 같은 판단).
  if (type === 'tournament_record_consent_invite') {
    // 동의를 켤 수 있는 화면으로 보내되, 어느 대회 때문에 왔는지도 실어 보낸다 --
    // 설정 화면은 원래 맥락 없는 토글이라, 알림에서 온 사람에게 "왜 지금 이걸 보고
    // 있는지" 를 설명해 줄 근거가 없으면 그냥 나가버린다. 착지 화면이 이 값으로
    // 대회 이름을 띄운다. targetId 가 없으면 파라미터 없이 기본 화면으로 간다.
    return targetId
      ? `/my/settings/record-consent?from=tournament&tournamentId=${encodeURIComponent(targetId)}`
      : '/my/settings/record-consent';
  }
  // Task 12, reminders lane: targetId is the compound "${teamId}:${scheduleId}" string (see
  // schedule-reminder.service.ts) — parsed only here, never used for authorization anywhere in
  // this service.
  if (SCHEDULE_TARGET_EVENTS.has(type) && targetId) {
    const [teamId, scheduleId] = targetId.split(':');
    if (teamId && scheduleId) {
      return `/teams/${teamId}/schedules/${scheduleId}`;
    }
  }
  // 다음 시즌 신청 안내는 리그 상세가 아니라 곧바로 신청 화면으로 보낸다 — 재참가가 이 알림의 목적이다.
  if (type === 'league_next_season_registration_opened' && targetId) {
    return `/tournaments/${targetId}/apply`;
  }
  // 신원 연결 승인 요청·승인·거절(대회 판): targetId 는 "${tournamentId}:${fixtureId}" 복합 —
  // 승인 카드/내 연결 상태가 실리는 경기 상세로 보낸다(위 schedule 복합 targetId 와 같은 패턴).
  // 팀매치·리그 판(team_match_identity_attest_*)은 기본 /team-matches/:id 로 충분하다 —
  // 리그 대진이면 그 라우트의 서버 redirect 가 리그 경기 상세로 보낸다.
  if (
    (type === 'tournament_identity_attest_requested' ||
      type === 'tournament_identity_attest_expired' ||
      type === 'tournament_identity_attest_approved' ||
      type === 'tournament_identity_attest_rejected' ||
      type === 'tournament_match_completed' ||
      type === 'tournament_match_result_corrected') &&
    targetId
  ) {
    const [tournamentId, fixtureId] = targetId.split(':');
    if (tournamentId && fixtureId) {
      return `/tournaments/${tournamentId}/matches/${fixtureId}`;
    }
  }
  // league_fixture_cancelled/league_promotion_* 는 targetType이 'team_match'/'team'이라
  // ROUTE_BASE_BY_TARGET_TYPE 기본값을 쓰면 각각 /team-matches/{leagueId}, /teams/{leagueId}
  // 로 잘못 라우팅된다(targetId가 team_match/team의 id가 아니라 leagueId이기 때문 —
  // team_contact_* 항목의 기존 선례와 동일한 이유). 리그 상세 화면으로 명시적으로 보낸다.
  if (
    (type === 'league_fixture_cancelled' ||
      type === 'league_promotion_promoted' ||
      type === 'league_promotion_relegated' ||
      type === 'league_promotion_stayed' ||
      type === 'league_promotion_withdrawn') &&
    targetId
  ) {
    return `/tournaments/${targetId}?kind=league`;
  }
  // 리그 알림 문구 전용화(2026-08-25): 결과 확정/이의 접수/이의 처리 4종은 전부 결과
  // 결과 영수증 화면(경기 상세가 아니라 확정된 결과를 보여주는 화면)으로 보낸다 —
  // team-match-completion-notification.service.ts 가 이 문자열을 직접 구성할 때도 같은
  // 목적지를 쓴다(단일 소스 동기화 대상). Task 166 이 이의 알림 4종을 없애 남은 것은
  // 완료 알림 하나다.
  if (type === 'league_team_match_completed' && targetId) {
    return `/team-matches/${targetId}/result`;
  }
  // 경기 전·경기 일정 알림은 받는 사람 누구나 열 수 있는 공개 경기 상세로 보낸다. /team-matches/:id 는 리그 대진이면
  // 리그 경기 상세로 서버 redirect 된다. 대회 경기는 복합 targetId 를 파싱한다(위 신원 연결 알림과 같은 패턴).
  if ((type === 'game_day_before_reminder' || type === 'game_kickoff_reminder' || FIXTURE_SCHEDULE_EVENTS.has(type)) && targetId) {
    if (targetType !== 'tournament') return `/team-matches/${targetId}`;
    const [tournamentId, teamMatchId] = targetId.split(':');
    if (tournamentId && teamMatchId) return `/tournaments/${tournamentId}/matches/${teamMatchId}`;
  }
  return deepLinkForTarget(targetType, targetId);
}

const EVENT_TITLES: Record<NotificationEventType, string> = {
  match_application_received: '매치 신청이 도착했어요',
  match_application_approved: '매치 신청이 승인됐어요',
  match_application_rejected: '매치 신청이 거절됐어요',
  match_cancelled: '매치가 취소됐어요',
  match_closed: '매치 모집이 마감됐어요',
  match_updated: '매치 일정·장소가 변경됐어요',
  match_proceed_confirmed: '매치 진행이 확정됐어요',
  // 발송 경로가 앞에 "8/28 (금) 19:00 " 을 붙인다.
  match_day_before_reminder: '매치가 있어요',
  match_completed: '매치가 완료됐어요. 리뷰를 남겨보세요!',
  match_no_show: '매치 불참으로 기록됐어요',
  match_participant_removed: '매치 참가 승인이 취소됐어요',
  team_join_application_received: '{name}님이 가입을 신청했어요',
  team_join_application_accepted: '팀 가입 신청이 수락됐어요',
  team_join_application_rejected: '팀 가입 신청이 거절됐어요',
  team_contact_received: '새 팀 컨택이 도착했어요',
  team_contact_accepted: '팀 컨택이 수락됐어요',
  team_contact_declined: '팀 컨택이 거절됐어요',
  team_match_application_received: '{name} 팀이 팀매치를 신청했어요',
  admin_team_match_application_received: '새 팀매치 신청이 왔어요',
  team_match_application_withdrawn: '팀매치 신청이 취소됐어요',
  team_match_application_approved: '팀매치 신청이 승인됐어요',
  team_match_application_rejected: '팀매치 신청이 거절됐어요',
  team_match_closed: '팀매치 모집이 마감됐어요',
  team_match_cancelled: '팀매치가 취소됐어요',
  team_match_updated: '팀매치 일정·장소가 변경됐어요',
  team_match_completed: '팀매치가 완료됐어요. 리뷰를 남겨보세요!',
  tournament_completed_review_request: '대회 후기를 남겨 주세요',
  tournament_finals_advanced: '토너먼트에 진출했어요',
  tournament_award_received: '수상을 축하해요! 🏆',
  tournament_registration_confirmed: '대회 참가가 확정됐어요',
  tournament_registration_waitlisted: '대기자 명단에 등록됐어요',
  tournament_registration_cancelled: '대회 참가가 취소됐어요',
  tournament_registration_submitted: '대회 신청이 접수됐어요',
  tournament_record_consent_invite: '내 경기 기록을 공개할까요?',
  tournament_payment_confirmed: '입금이 확인됐어요',
  tournament_announcement_published: '대회 공지가 올라왔어요',
  team_invitation_received: '팀 초대가 도착했어요',
  team_invitation_accepted: '{name}님이 초대를 수락했어요',
  team_manager_assigned: '매니저가 되었어요',
  team_manager_revoked: '매니저에서 멤버로 바뀌었어요',
  team_owner_received: '팀장이 되었어요',
  team_owner_changed: '팀장이 바뀌었어요',
  team_membership_removed: '팀에서 제외됐어요',
  team_member_left: '{name}님이 팀을 나갔어요',
  team_invitation_declined: '{name}님이 초대를 거절했어요',
  team_recruitment_ending: '팀원 모집이 3일 뒤 끝나요',
  team_recruitment_closed: '팀원 모집이 끝났어요',
  team_absence_attendance_changed: '결장 기간이라 불참으로 바뀌었어요',
  team_absence_lineup_notice: '매치 명단에 결장 선수가 있어요',
  team_schedule_created: '새 일정이 올라왔어요',
  team_schedule_cancelled: '일정이 취소됐어요',
  team_schedule_changed: '일정이 바뀌었어요',
  inquiry_answered: '문의에 답변이 등록됐어요',
  social_identity_linked: '로그인 수단이 연결됐어요',
  social_identity_unlinked: '로그인 수단이 해제됐어요',
  phone_released_by_operator: '휴대폰 번호가 해제됐어요',
  email_changed: '계정 이메일이 바뀌었어요',
  marketing_consent_granted: '광고성 정보 수신 동의를 처리했어요',
  marketing_consent_withdrawn: '광고성 정보 수신 동의 철회를 처리했어요',
  marketing_consent_reconfirm: '광고성 정보 수신 동의를 확인해 주세요',
  team_dissolved: '팀이 해체됐어요',
  schedule_rsvp_deadline_reminder: '참석 여부를 알려주세요',
  schedule_guest_recruitment_close_reminder: '용병 모집이 곧 마감돼요',
  competition_fixture_scheduled: '{title} 경기 일정이 정해졌어요',
  competition_fixture_changed: '{title} 경기 일정이 바뀌었어요',
  league_fixture_cancelled: '리그 대진이 취소됐어요',
  league_promotion_promoted: '축하해요! 다음 시즌 상위 리그로 승격했어요',
  league_promotion_relegated: '다음 시즌 하위 리그로 강등됐어요',
  league_promotion_stayed: '다음 시즌에도 같은 리그예요',
  league_promotion_withdrawn: '리그 참가가 종료됐어요',
  league_next_season_registration_opened: '다음 시즌 신청이 열렸어요',
  league_team_match_completed: '경기 결과가 확정됐어요',
  tournament_match_completed: '대회 경기 결과가 확정됐어요',
  tournament_match_result_corrected: '대회 경기 결과가 정정됐어요',
  player_suspension_notice: '다음 경기에 못 뛰는 선수가 있어요',
  player_suspension_warning: '경고 한 장이면 정지인 선수가 있어요',
  // 발송 경로가 앞에 "9/30 (수) 01:10 " 을 붙인다 — 자정을 넘긴 경기가 "내일"로 읽히지 않게 날짜를 쓴다.
  game_day_before_reminder: '경기가 있어요',
  game_kickoff_reminder: '2시간 뒤 경기가 시작돼요',
  team_match_lineup_included: '참석명단에 올랐어요',
  team_match_identity_attest_requested: '기록 연결 승인 요청이 도착했어요',
  tournament_identity_attest_requested: '기록 연결 승인 요청이 도착했어요',
  team_match_identity_attest_expired: '기록 연결 요청이 만료됐어요',
  tournament_identity_attest_expired: '기록 연결 요청이 만료됐어요',
  team_match_identity_attest_approved: '기록 연결이 승인됐어요',
  tournament_identity_attest_approved: '기록 연결이 승인됐어요',
  team_match_identity_attest_rejected: '기록 연결이 거절됐어요',
  tournament_identity_attest_rejected: '기록 연결이 거절됐어요',
  rental_request_received: '대관 요청이 도착했어요',
  rental_booking_confirmed: '대관 예약이 확정됐어요',
  rental_booking_withdrawn: '대관 예약이 취소됐어요',
  rental_approved: '구장이 확인했어요',
  rental_rejected: '대관 요청이 거절됐어요',
  rental_cancelled: '대관 예약이 취소됐어요',
  rental_expired: '대관 신청 시간이 지났어요',
  rental_turn: '대관 차례가 왔어요',
  rental_overlap: '예약한 시간이 겹쳤어요',
};

/** 제목에 '대회'가 들어가는 신청 알림의 정규 리그판. */
const LEAGUE_EVENT_TITLES: Partial<Record<NotificationEventType, string>> = {
  tournament_registration_confirmed: '리그 참가가 확정됐어요',
  tournament_registration_cancelled: '리그 참가가 취소됐어요',
  tournament_registration_submitted: '리그 신청이 접수됐어요',
};

/**
 * 알림 본문(body) 기본값 — 호출부가 body를 넘기지 않아도 항상 title+body 구조를 보장하는 fallback.
 * 문체 규칙: 상태 통보성 이벤트(신청 승인/거절/취소 등 이미 벌어진 일을 알림)는 평서형("~됐어요.")을,
 * 사용자 행동이 필요한 이벤트(입금 확인 대기, 신청 검토, 공지 확인 등)는 청유형("~해주세요."/"~해 보세요.")을
 * 쓴다. 초대한 팀 이름·상대팀명·대회명처럼 의미 있는 변수가 있으면 호출부에서 `"${value}" ...` 형태로
 * 따옴표에 감싸 본문 앞에 삽입한 문자열을 명시적으로 전달해 이 기본값을 오버라이드한다.
 */
const EVENT_BODIES: Record<NotificationEventType, string> = {
  match_application_received: '매치 신청을 확인해 주세요.',
  match_application_approved: '매치 참가가 확정됐어요.',
  match_application_rejected: '매치 신청이 거절됐어요.',
  match_cancelled: '매치가 취소됐어요.',
  match_closed: '모집이 마감되어 대기 중인 신청이 종료됐어요.',
  match_updated: '변경 내용을 확인하고 다시 신청해 주세요.',
  match_proceed_confirmed: '현재 확정 인원으로 진행해요.',
  // matchup = "매치 제목 · 장소"(장소는 있을 때만) — 발송 경로가 채운다.
  match_day_before_reminder: '{matchup}',
  match_completed: '함께한 매치의 리뷰를 남겨보세요.',
  match_no_show: '호스트가 이번 매치를 불참으로 기록했어요.',
  match_participant_removed: '호스트가 참가 승인을 취소했어요.',
  team_join_application_received: '"{team}" · 승인하거나 거절해 주세요.',
  team_join_application_accepted: '팀 가입이 승인됐어요.',
  team_join_application_rejected: '팀 가입 신청이 거절됐어요.',
  team_contact_received: '상대 팀이 보낸 컨택을 확인해 주세요.',
  team_contact_accepted: '이제 상대 팀과 대화할 수 있어요.',
  team_contact_declined: '아쉽지만 이번에는 성사되지 않았어요.',
  team_match_application_received: '"{team}" · 친선 팀매치 · {when} · 승인하거나 거절해 주세요.',
  admin_team_match_application_received: '{name} → {title}',
  team_match_application_withdrawn: '상대팀 신청이 취소됐어요.',
  team_match_application_approved: '팀매치 신청이 승인됐어요.',
  team_match_application_rejected: '팀매치 신청이 거절됐어요.',
  team_match_closed: '모집이 마감되어 대기 중인 신청이 종료됐어요.',
  team_match_cancelled: '팀매치가 취소됐어요.',
  team_match_updated: '변경 내용을 확인하고 다시 신청해 주세요.',
  team_match_completed: '팀매치 리뷰를 남겨보세요.',
  tournament_completed_review_request: '{title}',
  tournament_finals_advanced: '대진표에서 첫 경기를 확인해 보세요.',
  tournament_award_received: '대회 시상 결과가 공개됐어요. 눌러서 확인해 보세요.',
  tournament_registration_confirmed: '대회 참가가 확정됐어요.',
  tournament_registration_waitlisted: '대기자 명단에 등록됐어요.',
  tournament_registration_cancelled: '대회 참가 신청이 취소됐어요.',
  tournament_registration_submitted: '입금 안내를 확인해 주세요.',
  tournament_record_consent_invite: '공개를 켜면 내 출전·득점 기록이 프로필에 표시돼요.',
  tournament_payment_confirmed: '운영진 확정을 기다려 주세요.',
  tournament_announcement_published: '공지를 확인해 보세요.',
  team_invitation_received: '팀 초대를 확인해 보세요.',
  team_invitation_accepted: '"{team}" 멤버가 됐어요.',
  team_manager_assigned: '"{team}" · 가입 신청과 팀 일정을 관리할 수 있어요.',
  team_manager_revoked: '"{team}" · 팀 관리 메뉴는 더 보이지 않아요.',
  team_owner_received: '"{team}" · 팀장을 넘겨받았어요. 멤버 관리와 팀 정보를 바꿀 수 있어요.',
  team_owner_changed: '"{team}" · 새 팀장은 {name}님이에요.',
  // 착지는 권한이 없어도 열리는 공개 팀 상세(기본 경로) — 다시 가입 신청할 수 있다.
  team_membership_removed: '"{team}" · 이 팀의 일정과 채팅은 더 볼 수 없어요.',
  team_member_left: '"{team}" · 지금 멤버는 {count}명이에요.',
  team_invitation_declined: '"{team}" 팀 초대가 거절됐어요.',
  team_recruitment_ending: '"{team}" · 계속 모집하려면 운영 메뉴에서 마감일을 바꿔 주세요.',
  team_recruitment_closed: '"{team}" · {reason}',
  team_absence_attendance_changed: '"{team}" · 결장 기간 {when}에 참석으로 답한 일정 {count}개가 불참으로 바뀌었어요.',
  team_absence_lineup_notice: '"{team}" · {name}님의 결장 기간 {when}에 이미 낸 매치 명단이 {count}개 있어요. 명단은 그대로예요.',
  team_schedule_created: '"{team}" · {title} · {when}. 참석 여부를 알려 주세요.',
  // 취소 사유는 팀장·매니저가 적은 문장 그대로다.
  team_schedule_cancelled: '"{team}" · {title}({when}) · {reason}',
  // {when} 은 바뀐 시각을 "옛 → 새"로 적은 문장이다(워커가 만든다).
  team_schedule_changed: '"{team}" · {title} · {when}. 참석 여부를 다시 확인해 주세요.',
  inquiry_answered: '답변 내용을 확인해 주세요.',
  social_identity_linked: '{name} 로그인이 연결됐어요. 본인이 아니라면 고객센터로 문의해 주세요.',
  social_identity_unlinked: '{name} 로그인이 해제됐어요. 다른 기기는 로그아웃됐어요. 본인이 아니라면 고객센터로 문의해 주세요.',
  phone_released_by_operator: '운영자가 이 계정의 휴대폰 번호를 해제했어요. 계정은 그대로이고, 휴대폰 번호를 다시 인증해 주세요.',
  email_changed: '이메일이 {name}(으)로 바뀌었어요. 본인이 아니라면 고객센터로 문의해 주세요.',
  marketing_consent_granted:
    '팀밋이 {when}에 앱 푸시 광고 수신 동의를 처리했어요. 광고는 밤 9시~아침 9시에는 보내지 않아요. 바꾸려면: 내 정보 › 알림 설정',
  marketing_consent_withdrawn:
    '팀밋이 {when}에 앱 푸시 광고 수신 동의 철회를 처리했어요. 이제 광고 알림을 보내지 않아요. 다시 받으려면: 내 정보 › 알림 설정',
  marketing_consent_reconfirm:
    '{when} 앱 푸시 광고 수신에 동의했어요(보낸 곳: 팀밋). 계속 받으려면 그대로 두면 돼요. 그만 받으려면 내 정보 › 알림 설정에서 끄세요.',
  team_dissolved: '지난 기록은 그대로 남아요.',
  schedule_rsvp_deadline_reminder: '투표 마감 전에 참석 여부를 남겨주세요.',
  schedule_guest_recruitment_close_reminder: '모집 마감 전에 신청 현황을 확인해 주세요.',
  // matchup = "9/30 (수) 01:10 · vs 상대팀 · 장소 · 외 2경기"(없는 값은 빠진다) — 발송 경로가 조립한다.
  competition_fixture_scheduled: '{matchup}',
  competition_fixture_changed: '{matchup}',
  league_fixture_cancelled: '취소된 대진을 확인해 주세요.',
  league_promotion_promoted: '다음 시즌 상위 리그에서 시작해요.',
  league_promotion_relegated: '아쉽지만 다음 시즌은 하위 리그에서 시작해요.',
  league_promotion_stayed: '현재 리그에서 다음 시즌을 계속해요.',
  league_promotion_withdrawn: '이번 시즌을 끝으로 리그 참가가 종료됐어요.',
  league_next_season_registration_opened: '지난 시즌에 함께한 팀이라면 바로 재참가 신청할 수 있어요.',
  league_team_match_completed: '확정된 경기 결과를 확인해 보세요.',
  tournament_match_completed: '확정된 경기 결과를 확인해 보세요.',
  tournament_match_result_corrected: '정정된 경기 결과를 확인해 보세요.',
  player_suspension_notice: '다음 경기 명단에서 자동으로 빠졌어요.',
  player_suspension_warning: '이번 경기에서 경고를 받으면 다음 경기부터 출전정지예요.',
  // matchup = "vs 상대팀 · 장소"(장소는 있을 때만) — 발송 경로가 채운다.
  game_day_before_reminder: '{matchup}.',
  game_kickoff_reminder: '지금 출전 명단에 있어요.',
  // matchup = "vs 상대팀 · 일시 · 장소"(장소는 있을 때만) — 발송 경로가 조립한다.
  team_match_lineup_included: '"{team}" · {matchup}',
  team_match_identity_attest_requested: '경기 명단의 기록 연결 요청을 24시간 안에 확인해 주세요.',
  tournament_identity_attest_requested: '경기 명단의 기록 연결 요청을 24시간 안에 확인해 주세요.',
  team_match_identity_attest_expired: '24시간 안에 확인되지 않아 만료됐어요. 다시 신청할 수 있어요.',
  tournament_identity_attest_expired: '24시간 안에 확인되지 않아 만료됐어요. 다시 신청할 수 있어요.',
  team_match_identity_attest_approved: '연결이 승인됐어요. 내 활동 기록에 이 경기가 표시돼요.',
  tournament_identity_attest_approved: '연결이 승인됐어요. 내 활동 기록에 이 경기가 표시돼요.',
  team_match_identity_attest_rejected: '연결 요청이 거절됐어요. 다시 신청할 수 있어요.',
  tournament_identity_attest_rejected: '연결 요청이 거절됐어요. 다시 신청할 수 있어요.',
  rental_request_received: '시간 안에 승인하거나 거절해 주세요.',
  rental_booking_confirmed: '예약 내용을 확인해 주세요.',
  rental_booking_withdrawn: '비워진 시간을 확인해 주세요.',
  rental_approved: '10분 안에 결제하기를 눌러 주세요.',
  rental_rejected: '다른 시간을 골라 주세요.',
  rental_cancelled: '운영자가 예약을 취소했어요.',
  rental_expired: '필요하면 다시 신청해 주세요.',
  rental_turn: '기다리던 시간이 비었어요. 확인해 주세요.',
  rental_overlap: '구장이 알려 왔어요. 확인해 주세요.',
};

/**
 * 몰림 줄(H1-join-burst)의 두 건 이상 문구. 한 건일 때는 위 표의 문구를 그대로 쓴다.
 * 가입 신청은 지금 남은 대기 건수, 초대 수락은 그 줄을 안 읽은 동안 쌓인 수락 수다.
 */
const BURST_TITLES = {
  team_join_application_received: '가입 신청 {count}건이 기다려요',
  team_invitation_accepted: '{name}님 외 {others}명이 초대를 수락했어요',
} as const satisfies Partial<Record<NotificationEventType, string>>;
const BURST_BODIES = {
  team_join_application_received: '"{team}" · {name}님 외 {others}명 · 승인하거나 거절해 주세요.',
  team_invitation_accepted: '"{team}" 멤버가 됐어요.',
} as const satisfies Partial<Record<NotificationEventType, string>>;

type BurstEvent = keyof typeof BURST_TITLES;

function burstCopy(type: BurstEvent, count: number, team: string, name: string): { title: string; body: string } {
  const vars = { team, name, count: String(count), others: String(count - 1) };
  return count > 1
    ? { title: renderNotificationCopy(BURST_TITLES[type], vars), body: renderNotificationCopy(BURST_BODIES[type], vars) }
    : { title: renderNotificationCopy(EVENT_TITLES[type], vars), body: renderNotificationCopy(EVENT_BODIES[type], vars) };
}

const joinLineKey = (teamId: string, userId: string) => `team-join-pending:${teamId}:${userId}`;
const acceptedLinePrefix = (teamId: string, inviterUserId: string) => `team-invite-accepted:${teamId}:${inviterUserId}:`;

/**
 * 같은 줄을 고치는 요청을 트랜잭션 끝까지 한 줄로 세운다. 줄 키가 요청마다 다를 수 있어(초대 수락) 유니크 제약만으로는
 * 두 요청이 모두 "열린 줄 없음"·"읽은 줄"을 보고 줄이나 푸시를 두 번 만든다. 푸시는 커밋 뒤에 보낸다.
 */
function lockNotificationLine(tx: Prisma.TransactionClient, key: string) {
  return tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
}

export type DeliveredNotification = {
  id: string;
  targetType: V1NotificationTargetType;
  targetId: string | null;
  title: string;
  body: string | null;
  deepLink: string | null;
};
type LineDelivery = { userId: string; notification: DeliveredNotification; push: boolean };

@Injectable()
export class NotificationsService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(REALTIME_NOTIFIER) private readonly realtimeNotifier: RealtimeNotifierPort,
    private readonly webPushService: WebPushService,
    @InjectPinoLogger(NotificationsService.name) private readonly logger: PinoLogger,
  ) {}

  /**
   * Fire-and-forget: creates a V1Notification for userId if the user's preference
   * for this event category is enabled (or no preference row exists → defaults enabled).
   * Notification failures must NEVER propagate to the caller's transaction or response.
   */
  async emitNotification(
    userId: string,
    type: NotificationEventType,
    targetId: string | null,
    body?: string,
    options?: NotificationEmitOptions,
  ): Promise<void> {
    this.dispatch([userId], type, targetId, body, options);
  }

  /**
   * 그 초대의 아직 처리 전인 "팀 초대 도착" 알림 — 사용자·팀이 같고 도착지가 초대함이며 읽지 않은 것 중 초대가 보내진
   * 뒤에 만들어진 것. 초대 행은 다시 초대할 때 재사용되므로(팀·사람당 하나) 보낸 시각으로 옛 초대의 알림을 가른다.
   */
  private pendingTeamInvitationNotifications(userId: string, teamId: string, sentAt: Date) {
    return {
      recipientUserId: userId,
      targetType: 'team' as const,
      targetId: teamId,
      deepLink: TEAM_INVITATION_INBOX_LINK,
      readAt: null,
      createdAt: { gte: sentAt },
    };
  }

  /**
   * 초대를 수락·거절하면 그 초대의 도착 알림을 결과 문구로 바꾸고 읽음 처리한다 — 그대로 두면 눌러서 들어간 초대함이
   * 비어 있다. 수락은 팀 상세, 거절은 공개 팀 상세(같은 주소가 비멤버에게는 공개 화면)로 보낸다.
   * 알림 실패는 이미 끝난 수락·거절을 깨지 않는다.
   */
  async markTeamInvitationHandled(input: {
    userId: string;
    teamId: string;
    teamName: string;
    sentAt: Date;
    result: 'accepted' | 'declined';
  }): Promise<void> {
    const { userId, teamId, teamName, sentAt, result } = input;
    try {
      await this.prisma.v1Notification.updateMany({
        where: this.pendingTeamInvitationNotifications(userId, teamId, sentAt),
        data: {
          readAt: new Date(),
          ...(result === 'accepted'
            ? { title: '팀 초대를 수락했어요', body: `"${teamName}" 멤버가 됐어요.` }
            : { title: '팀 초대를 거절했어요', body: `"${teamName}" 팀 초대를 거절했어요.` }),
          deepLink: `/teams/${teamId}`,
        },
      });
    } catch (err) {
      this.logger.warn({ userId, teamId, err }, '팀 초대 알림 읽음 처리 실패');
    }
  }

  /**
   * 초대가 취소되면 받은 사람의 도착 알림을 "취소됐어요"로 바꾸고 읽음 처리한다. 그대로 두면 눌러서
   * 들어간 내 초대함이 "초대가 없어요"만 말한다. 도착지는 초대함 대신 팀 상세로 옮긴다.
   */
  async markTeamInvitationCancelled(userId: string, teamId: string, teamName: string, sentAt: Date): Promise<void> {
    try {
      await this.prisma.v1Notification.updateMany({
        where: this.pendingTeamInvitationNotifications(userId, teamId, sentAt),
        data: {
          readAt: new Date(),
          title: '팀 초대가 취소됐어요',
          body: `"${teamName}" 팀이 초대를 취소했어요.`,
          deepLink: `/teams/${teamId}`,
        },
      });
    } catch (err) {
      this.logger.warn({ userId, teamId, err }, '팀 초대 취소 알림 갱신 실패');
    }
  }

  /**
   * Emit to multiple users. Each user's preference is checked individually.
   */
  async emitNotificationToMany(
    userIds: string[],
    type: NotificationEventType,
    targetId: string | null,
    body?: string,
    options?: NotificationEmitOptions,
  ): Promise<void> {
    this.dispatch(userIds, type, targetId, body, options);
  }

  /**
   * Fire-and-forget for recipient sets that need a lookup: resolves the userIds
   * then emits, swallowing ALL errors (including the lookup itself) so that the
   * notification side-effect never breaks the caller's already-committed request.
   */
  emitToManyDeferred(
    resolveUserIds: () => Promise<string[]>,
    type: NotificationEventType,
    targetId: string | null,
    body?: string,
    options?: NotificationEmitOptions,
  ): void {
    void (async () => {
      const userIds = await resolveUserIds();
      this.dispatch(userIds, type, targetId, body, options);
    })().catch((e: unknown) => this.logger.warn({ type, err: e }, '알림 발송 실패'));
  }

  /**
   * 가입 신청 알림을 팀·받는 사람마다 한 줄로 유지한다(H1-join-burst). 새 신청(arrival)은 그 줄을 맨 위로 올리고,
   * 읽은 줄이었으면 다시 안 읽음으로 열어 푸시한다 — 안 읽은 동안의 추가분은 문구만 바꾸고 푸시하지 않는다.
   * 처리(recount)는 남은 건수로 문구를 고치고 0건이면 읽음으로 둔다. 실패해도 가입 신청 처리를 깨지 않는다.
   */
  async refreshTeamJoinApplicationsLine(teamId: string, trigger: 'arrival' | 'recount'): Promise<void> {
    try {
      const pushAllowed = trigger === 'arrival' && (await this.pushAllowedNow('team_join_application_received', 'team', teamId));
      const deliveries = await this.prisma.$transaction(async (tx) => {
        await lockNotificationLine(tx, joinLineKey(teamId, ''));
        const team = await tx.v1Team.findUnique({ where: { id: teamId }, select: { name: true } });
        const pendingCount = await tx.v1TeamJoinApplication.count({ where: { teamId, status: 'requested' } });
        const latest = await tx.v1TeamJoinApplication.findFirst({
          where: { teamId, status: 'requested' },
          orderBy: [{ updatedAt: 'desc' }],
          select: { applicantUser: { select: { profile: { select: { nickname: true, displayName: true } } } } },
        });
        const lines: LineDelivery[] = [];
        if (team === null) return lines;
        const lineWhere = { targetType: 'team' as const, targetId: teamId, businessKey: { startsWith: joinLineKey(teamId, '') } };
        if (pendingCount === 0 || latest === null) {
          await tx.v1Notification.updateMany({ where: { ...lineWhere, readAt: null }, data: { readAt: new Date() } });
          return lines;
        }
        const copy = burstCopy('team_join_application_received', pendingCount, team.name, notificationPersonName(latest.applicantUser.profile));
        const managers = await tx.v1TeamMembership.findMany({
          where: { teamId, status: 'active', role: { in: ['owner', 'manager'] } },
          select: { userId: true },
        });
        if (trigger === 'recount') {
          // 지금 팀장·매니저의 줄만 고친다 — 역할을 잃은 사람의 옛 줄에 새 신청자 이름을 싣지 않는다.
          const recipientUserId = { in: managers.map((manager) => manager.userId) };
          await tx.v1Notification.updateMany({ where: { ...lineWhere, recipientUserId }, data: copy });
          return lines;
        }
        const deepLink = deepLinkForEvent('team_join_application_received', 'team', teamId);
        for (const { userId } of managers) {
          if (!(await this.preferenceEnabled(userId, 'teamEnabled', tx))) continue;
          const businessKey = joinLineKey(teamId, userId);
          const existing = await tx.v1Notification.findUnique({ where: { businessKey }, select: { id: true, readAt: true } });
          const notification = existing === null
            ? await tx.v1Notification.create({ data: { businessKey, recipientUserId: userId, targetType: 'team', targetId: teamId, deepLink, ...copy } })
            : await tx.v1Notification.update({ where: { id: existing.id }, data: { ...copy, deepLink, readAt: null, createdAt: new Date() } });
          // 안 읽은 줄에 더해진 신청은 푸시하지 않는다 — 새 줄이거나 읽은 줄을 다시 열 때만.
          lines.push({ userId, notification, push: pushAllowed && existing?.readAt !== null });
        }
        return lines;
      });
      for (const { userId, notification, push } of deliveries) this.deliver(userId, notification, push);
    } catch (err) {
      this.logger.warn({ teamId, trigger, err }, '가입 신청 알림 줄 갱신 실패');
    }
  }

  /**
   * 초대 수락 알림을 초대한 사람·팀마다 한 줄로 모은다(H1-join-burst). 안 읽은 줄이 있으면 그 줄에 더하고(푸시 없음),
   * 없으면 새 줄을 열어 푸시한다. 줄의 키에 첫 수락 시각을 박아 두고 그 뒤의 수락만 센다 — 읽은 뒤의 수락은 새 줄이다.
   */
  async recordTeamInvitationAccepted(input: {
    inviterUserId: string;
    teamId: string;
    invitationId: string;
    acceptedAt: Date;
  }): Promise<void> {
    const { inviterUserId, teamId, invitationId, acceptedAt } = input;
    try {
      if (!(await this.preferenceEnabled(inviterUserId, 'teamEnabled'))) return;
      const pushAllowed = await this.pushAllowedNow('team_invitation_accepted', 'team', teamId);
      const prefix = acceptedLinePrefix(teamId, inviterUserId);
      const delivery = await this.prisma.$transaction(async (tx): Promise<LineDelivery | null> => {
        await lockNotificationLine(tx, prefix);
        const team = await tx.v1Team.findUnique({ where: { id: teamId }, select: { name: true } });
        if (team === null) return null;
        const open = await tx.v1Notification.findFirst({
          where: { recipientUserId: inviterUserId, readAt: null, targetType: 'team', targetId: teamId, businessKey: { startsWith: prefix } },
          orderBy: [{ createdAt: 'desc' }],
          select: { id: true, businessKey: true },
        });
        const invitation = await tx.v1TeamInvitation.findUnique({
          where: { id: invitationId },
          select: { invitedUser: { select: { profile: { select: { nickname: true, displayName: true } } } } },
        });
        // 잠금을 먼저 잡은 쪽이 더 늦게 수락했을 수 있다 — 줄을 연 시각보다 이른 이 수락도 창에 넣는다.
        const openedAtMs = open?.businessKey ? Number(open.businessKey.slice(prefix.length).split(':')[0]) : Infinity;
        const count = await tx.v1TeamInvitation.count({
          where: { teamId, invitedByUserId: inviterUserId, status: 'accepted', respondedAt: { gte: new Date(Math.min(openedAtMs, acceptedAt.getTime())) } },
        });
        const copy = burstCopy('team_invitation_accepted', Math.max(count, 1), team.name, notificationPersonName(invitation?.invitedUser.profile));
        if (open !== null) {
          const notification = await tx.v1Notification.update({ where: { id: open.id }, data: { ...copy, createdAt: new Date() } });
          return { userId: inviterUserId, notification, push: false };
        }
        const notification = await tx.v1Notification.create({ data: {
          businessKey: `${prefix}${acceptedAt.getTime()}:${invitationId}`,
          recipientUserId: inviterUserId,
          targetType: 'team',
          targetId: teamId,
          deepLink: deepLinkForEvent('team_invitation_accepted', 'team', teamId),
          ...copy,
        } });
        return { userId: inviterUserId, notification, push: pushAllowed };
      });
      if (delivery !== null) this.deliver(delivery.userId, delivery.notification, delivery.push);
    } catch (err) {
      this.logger.warn({ teamId, inviterUserId, err }, '초대 수락 알림 줄 갱신 실패');
    }
  }

  private dispatch(
    userIds: readonly string[],
    type: NotificationEventType,
    targetId: string | null,
    body: string | undefined,
    options: NotificationEmitOptions | undefined,
  ): void {
    if (userIds.length === 0) return;
    const message = this.renderMessage(type, targetId, body, options);
    if (message === null) return;
    const { targetType } = message;
    const prefField = preferenceFieldForEvent(type);
    void this.pushAllowedNow(type, targetType, targetId).then((pushAllowed) => {
      for (const userId of userIds) {
        this.createNotificationWithPrefCheck(userId, message, prefField, pushAllowed, options?.businessKey, options?.alimtalk).catch((err: unknown) => {
          this.logger.warn({ userId, targetType, targetId, err }, '알림 생성 실패');
        });
      }
    });
  }

  private renderMessage(
    type: NotificationEventType,
    targetId: string | null,
    body: string | undefined,
    options: NotificationEmitOptions | undefined,
  ): { targetType: V1NotificationTargetType; targetId: string | null; title: string; body: string; deepLink: string | null } | null {
    const targetType = targetTypeForEvent(type, options?.competitionKind);
    try {
      return {
        targetType,
        targetId,
        title: renderNotificationCopy(
          (options?.competitionKind === V1CompetitionKind.regular_league ? LEAGUE_EVENT_TITLES[type] : undefined) ?? EVENT_TITLES[type],
          options?.vars,
        ),
        body: body ?? renderNotificationCopy(EVENT_BODIES[type], options?.vars),
        deepLink: deepLinkForEvent(type, targetType, targetId),
      };
    } catch (err) {
      this.logger.warn({ type, targetId, err }, '알림 문구를 채우지 못해 발송하지 않습니다');
      return null;
    }
  }

  /**
   * 수신 설정과 무관하게 남기는 보안 알림(로그인 수단 연결 등)의 알림함 행을 호출자의 트랜잭션 안에서 만든다 —
   * 보안 사건과 그 기록이 함께 커밋되거나 함께 사라지게 한다. 같은 `businessKey` 행이 이미 있거나 문구를 못 채우면
   * null. 실시간·푸시 전달은 커밋 뒤 `deliverCreated` 로 한다.
   */
  async createInTransaction(
    tx: Prisma.TransactionClient,
    userId: string,
    type: NotificationEventType,
    options?: NotificationEmitOptions,
  ): Promise<DeliveredNotification | null> {
    const message = this.renderMessage(type, null, undefined, options);
    if (message === null) return null;
    const businessKey = options?.businessKey === undefined ? undefined : `${options.businessKey}:${userId}`;
    if (businessKey !== undefined && (await tx.v1Notification.findUnique({ where: { businessKey }, select: { id: true } }))) return null;
    return tx.v1Notification.create({
      data: { recipientUserId: userId, ...message, ...(businessKey === undefined ? {} : { businessKey }) },
    });
  }

  /** `createInTransaction` 로 만든 행을 커밋 뒤에 실시간으로 알리고 푸시한다. 실패해도 던지지 않는다. */
  deliverCreated(userId: string, type: NotificationEventType, notification: DeliveredNotification): void {
    void this.pushAllowedNow(type, notification.targetType, notification.targetId)
      .then((pushAllowed) => this.deliver(userId, notification, pushAllowed))
      .catch((err: unknown) => {
        this.logger.warn({ userId, type, err }, '보안 알림 전달 실패');
      });
  }

  /**
   * 지금 이 알림을 푸시해도 되는가(H1-night). 밤에는 팀·팀매치 사건 알림의 푸시를 보류하되, 그 밤이
   * 끝나기(다음 9시) 전에 시작하는 일정·경기 알림은 보낸다. 시작 시각을 못 읽으면 보류 쪽으로 둔다 —
   * 알림함 기록은 어느 쪽이든 남는다.
   */
  private async pushAllowedNow(
    type: NotificationEventType,
    targetType: V1NotificationTargetType,
    targetId: string | null,
  ): Promise<boolean> {
    const now = new Date();
    if (!NIGHT_HELD_PREF_FIELDS.has(preferenceFieldForEvent(type)) || !isQuietHour(now)) return true;
    try {
      return nightPushAllowed(now, await this.eventStartsAt(type, targetType, targetId));
    } catch (err) {
      this.logger.warn({ type, targetId, err }, '야간 푸시 판정용 시작 시각 조회 실패 — 푸시를 보류합니다');
      return false;
    }
  }

  /** 알림이 가리키는 일정·경기의 시작 시각. 팀매치 알림은 targetId 가 팀매치 id 다(리그 id 를 가리키는 알림은 null). */
  private async eventStartsAt(
    type: NotificationEventType,
    targetType: V1NotificationTargetType,
    targetId: string | null,
  ): Promise<Date | null> {
    if (targetId === null) return null;
    const scheduleId = SCHEDULE_TARGET_EVENTS.has(type) ? targetId.split(':')[1] : undefined;
    if (scheduleId !== undefined) {
      const schedule = await this.prisma.v1TeamSchedule.findUnique({ where: { id: scheduleId }, select: { startAt: true } });
      return schedule?.startAt ?? null;
    }
    // 대회 경기 일정 알림의 targetId 는 "${tournamentId}:${teamMatchId}" 이다.
    const teamMatchId =
      targetType === 'team_match' ? targetId : targetType === 'tournament' && FIXTURE_SCHEDULE_EVENTS.has(type) ? targetId.split(':')[1] : undefined;
    if (teamMatchId === undefined) return null;
    const teamMatch = await this.prisma.v1TeamMatch.findUnique({ where: { id: teamMatchId }, select: { startAt: true } });
    return teamMatch?.startAt ?? null;
  }

  private async createNotificationWithPrefCheck(
    userId: string,
    message: {
      targetType: V1NotificationTargetType;
      targetId: string | null;
      title: string;
      body: string | null;
      deepLink: string | null;
    },
    prefField: NotificationPrefField,
    pushAllowed: boolean,
    businessKey?: string,
    alimtalk?: AlimtalkRequest,
  ): Promise<void> {
    if (!(await this.preferenceEnabled(userId, prefField))) return;
    const recipientKey = businessKey === undefined ? undefined : `${businessKey}:${userId}`;
    if (recipientKey !== undefined && (await this.prisma.v1Notification.findUnique({ where: { businessKey: recipientKey }, select: { id: true } }))) return;
    const notification = await this.prisma.v1Notification.create({
      data: { recipientUserId: userId, ...message, ...(recipientKey === undefined ? {} : { businessKey: recipientKey }) },
    });
    this.deliver(userId, notification, pushAllowed, alimtalk);
  }

  /** 수신 설정 행이 없으면 켜진 것으로 본다. */
  private async preferenceEnabled(
    userId: string,
    prefField: NotificationPrefField,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<boolean> {
    const pref = await db.v1NotificationPreference.findUnique({
      where: { userId },
      select: { [prefField]: true },
    });
    return pref ? (pref as Record<string, boolean>)[prefField] !== false : true;
  }

  /**
   * 이미 저장된 알림 행을 실시간으로 알리고, 허용되면 푸시한다.
   * emitToUser와 sendToUser는 서로 독립적인 채널이다 — 하나가 던져도 다른 하나의 시도는 계속되어야 한다.
   * realtimeNotifier 구현체는 호출 측(HTTP 앱 vs 워커)마다 다르다 — realtime-notifier.port.ts 참조.
   */
  private deliver(userId: string, notification: DeliveredNotification, push: boolean, alimtalk?: AlimtalkRequest): void {
    const { targetType, targetId } = notification;
    try {
      this.realtimeNotifier.emitToUser(userId, 'notification:new', notification);
    } catch (err) {
      this.logger.warn({ userId, targetType, targetId, err }, '실시간 알림 전송 실패');
    }

    if (!push) return;
    void this.webPushService
      .sendToUser(userId, {
        notificationId: notification.id,
        title: notification.title,
        body: notification.body ?? undefined,
        url: notification.deepLink ?? undefined,
        alimtalk,
      })
      .catch((err: unknown) => {
        this.logger.warn({ userId, targetType, targetId, err }, '푸시 알림 발송 실패');
      });
  }

  async list(user: V1AuthUser, query: NotificationsQueryDto) {
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 50);
    const where: Prisma.V1NotificationWhereInput = {
      recipientUserId: user.id,
      ...(query.status === 'read' ? { readAt: { not: null } } : {}),
      ...(query.status === 'unread' || query.status === 'created' ? { readAt: null } : {}),
      ...(query.type ? { targetType: query.type as never } : {}),
    };
    const [items, unreadCount] = await Promise.all([
      this.prisma.v1Notification.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }],
        take: limit + 1,
        ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      }),
      this.prisma.v1Notification.count({ where: { recipientUserId: user.id, readAt: null } }),
    ]);
    const pageItems = items.slice(0, limit);
    const hasNext = items.length > limit;

    return {
      items: pageItems.map((notification) => ({
        notificationId: notification.id,
        type: notification.targetType,
        title: notification.title,
        body: notification.body,
        target: {
          type: notification.targetType,
          id: notification.targetId,
          route: notification.deepLink,
        },
        status: notification.readAt ? 'read' : 'created',
        readAt: notification.readAt,
        mergedCount: notification.mergedCount,
        createdAt: notification.createdAt,
      })),
      unreadCount,
      pageInfo: { nextCursor: hasNext ? pageItems.at(-1)?.id ?? null : null, hasNext },
    };
  }

  async read(user: V1AuthUser, notificationId: string) {
    const notification = await this.prisma.v1Notification.findUnique({ where: { id: notificationId } });
    if (!notification) throw new NotFoundException({ code: 'NOT_FOUND', message: '알림을 찾을 수 없어요.' });
    if (notification.recipientUserId !== user.id) {
      throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: '이 알림에는 접근할 수 없어요.' });
    }
    const readAt = notification.readAt ?? new Date();
    const updated = notification.readAt
      ? notification
      : await this.prisma.v1Notification.update({ where: { id: notification.id }, data: { readAt } });
    return { notificationId: updated.id, status: 'read', readAt: updated.readAt ?? readAt };
  }

  /**
   * Records the first time the user came in by tapping this notification's push; later opens
   * keep that time. Every open reads the notification if it is unread — a re-notification puts
   * an opened row back to unread. Another user's id answers 404 exactly like a missing one, so
   * ids cannot be probed.
   */
  async recordPushOpen(user: V1AuthUser, notificationId: string) {
    const owned = { id: notificationId, recipientUserId: user.id };
    const select = { id: true, targetType: true, pushOpenedAt: true, readAt: true } as const;
    let notification = await this.prisma.v1Notification.findFirst({ where: owned, select });
    if (!notification) throw new NotFoundException({ code: 'NOT_FOUND', message: '알림을 찾을 수 없어요.' });
    if (notification.pushOpenedAt === null) {
      const openedAt = new Date();
      // One write sets both fields, so no caller sees an open without its read. When two taps
      // race only one claims the open; a read that landed in between keeps its own time.
      const claimedUnread = await this.prisma.v1Notification.updateMany({
        where: { ...owned, pushOpenedAt: null, readAt: null },
        data: { pushOpenedAt: openedAt, readAt: openedAt },
      });
      if (claimedUnread.count === 0) {
        await this.prisma.v1Notification.updateMany({ where: { ...owned, pushOpenedAt: null }, data: { pushOpenedAt: openedAt } });
      }
      notification = (await this.prisma.v1Notification.findFirst({ where: owned, select })) ?? notification;
    } else if (notification.readAt === null) {
      await this.prisma.v1Notification.updateMany({ where: { ...owned, readAt: null }, data: { readAt: new Date() } });
      notification = (await this.prisma.v1Notification.findFirst({ where: owned, select })) ?? notification;
    }
    return {
      notificationId: notification.id,
      type: notification.targetType,
      pushOpenedAt: notification.pushOpenedAt,
      readAt: notification.readAt,
    };
  }

  async readAll(user: V1AuthUser, dto: ReadAllNotificationsDto) {
    const readAt = new Date();
    const result = await this.prisma.v1Notification.updateMany({
      where: {
        recipientUserId: user.id,
        readAt: null,
        ...(dto.type ? { targetType: dto.type as never } : {}),
      },
      data: { readAt },
    });
    const unreadCount = await this.prisma.v1Notification.count({
      where: { recipientUserId: user.id, readAt: null },
    });
    return { updatedCount: result.count, readAt, unreadCount };
  }

  async preferences(user: V1AuthUser) {
    const preferences = await this.prisma.v1NotificationPreference.findUnique({
      where: { userId: user.id },
    });
    // Match Prisma defaults without creating a row or touching its updatedAt during a GET.
    return toPreferencesResponse(preferences ?? {
      importantEnabled: true, activityEnabled: true, marketingEnabled: false, updatedAt: new Date(),
    });
  }

  async updatePreferences(user: V1AuthUser, dto: UpdateNotificationPreferencesDto) {
    const preferences = await this.prisma.v1NotificationPreference.upsert({
      where: { userId: user.id },
      update: {
        ...(dto.importantEnabled === undefined ? {} : { importantEnabled: dto.importantEnabled }),
        ...(dto.activityEnabled === undefined ? {} : { activityEnabled: dto.activityEnabled }),
      },
      create: {
        userId: user.id,
        importantEnabled: dto.importantEnabled ?? true,
        activityEnabled: dto.activityEnabled ?? true,
      },
    });
    return toPreferencesResponse(preferences);
  }
}

function toPreferencesResponse(preferences: {
  importantEnabled: boolean;
  activityEnabled: boolean;
  marketingEnabled: boolean;
  marketingConsentedAt?: Date | null;
  updatedAt: Date;
}) {
  return {
    importantEnabled: preferences.importantEnabled,
    activityEnabled: preferences.activityEnabled,
    marketingEnabled: hasMarketingConsent(preferences),
    updatedAt: preferences.updatedAt,
  };
}
