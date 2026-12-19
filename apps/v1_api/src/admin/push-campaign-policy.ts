import { isQuietHour, quietHoursEndAfter } from '../common/quiet-hours';
import { isSafeAdLinkUrl } from '../ads/ad-link-url';

/** 승인 대기의 수명(Q-expiry=24h). 작성자가 고른 예약 시각이 더 이르면 그때 만료된다. */
export const PUSH_CAMPAIGN_APPROVAL_TTL_MS = 24 * 60 * 60 * 1000;
/** 1명 발송에서 같은 사람·같은 내용을 다시 보내지 않는 창(P22-single=a). */
export const PUSH_CAMPAIGN_SINGLE_DEDUPE_MS = 10 * 60 * 1000;

/**
 * 광고 푸시의 고정 틀(S09). 운영자는 가운데 내용만 쓰고, 「(광고)」 머리와 수신거부 안내는 서버가 붙인다.
 * 문구는 법무 확인 전이다 — 확인 전에는 `isAdTemplateApproved()` 가 false 라 실제 회원에게 나가지 않는다.
 */
export const AD_TITLE_PREFIX = '(광고) 팀밋 · ';
export const AD_OPT_OUT_NOTICE = '수신거부: 내 정보 › 알림 설정에서 광고 알림 끄기';

/** 법무가 고정 틀을 확인했다는 설정. 값이 정확히 'true' 일 때만 열린다(기본은 막힘). */
export function isAdTemplateApproved(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.PUSH_AD_TEMPLATE_APPROVED === 'true';
}

/** 운영자가 앞에 「(광고)」를 직접 붙여도 한 번만 남는다. */
export function frameAdvertisement(title: string, body: string | null): { title: string; body: string } {
  const content = title.replace(/^\s*(\(광고\)\s*)+/u, '').trim();
  return {
    title: `${AD_TITLE_PREFIX}${content}`,
    body: body && body.trim() ? `${body.trim()}\n${AD_OPT_OUT_NOTICE}` : AD_OPT_OUT_NOTICE,
  };
}

/**
 * 광고 푸시가 열 수 있는 앱 안 이벤트 페이지(S11): 대회 모아보기 `/events` 와 대회 소개 `/tournaments/campaigns/<slug>`.
 * 광고 링크의 형식 검사(`isSafeAdLinkUrl`)를 먼저 통과해야 하고, 외부 주소는 받지 않는다.
 */
const AD_EVENT_PATH = /^\/(?:events|tournaments\/campaigns\/[A-Za-z0-9][A-Za-z0-9_-]*)\/?(?:[?#].*)?$/u;

export function isAdEventLink(link: string): boolean {
  return link.startsWith('/') && isSafeAdLinkUrl(link) && AD_EVENT_PATH.test(link);
}

export function approvalExpiresAt(submittedAt: Date, requestedSendAt: Date | null): Date {
  const ttl = new Date(submittedAt.getTime() + PUSH_CAMPAIGN_APPROVAL_TTL_MS);
  return requestedSendAt && requestedSendAt < ttl ? requestedSendAt : ttl;
}

export type CampaignTiming = {
  requestedSendAt: Date | null;
  /** 요청 때 정해 둔 나갈 시각(밤에 「승인되면 바로」로 요청했으면 다음 9시). */
  scheduledAt: Date | null;
  nightDeferred: boolean;
  urgent: boolean;
  advertisement: boolean;
};

export type TimingError = { code: string; message: string; details?: Record<string, string> };
export type SendPlan = { kind: 'send_now' } | { kind: 'schedule'; at: Date; nightDeferred: boolean } | { kind: 'error'; error: TimingError };

const scheduleError = (code: string, message: string): SendPlan => ({ kind: 'error', error: { code, message } });

/** 작성자가 고른 예약 시각 검사 — 지금보다 뒤이고 9~21시(한국 시간) 안이어야 한다. 광고도 같은 창이다(S10). */
export function checkRequestedSendAt(at: Date, now: Date): TimingError | null {
  if (at.getTime() <= now.getTime()) return { code: 'CAMPAIGN_SCHEDULE_IN_PAST', message: '예약 시각이 이미 지났어요.' };
  if (isQuietHour(at)) return { code: 'CAMPAIGN_SCHEDULE_OUT_OF_WINDOW', message: '예약은 9시~21시(한국 시간) 사이만 고를 수 있어요.' };
  return null;
}

function quietHoursPlan(now: Date, advertisement: boolean): SendPlan {
  // S10: 광고는 밤에 나가지도, 밤에 승인해 아침으로 미뤄지지도 않는다. 낮 시간 예약만 남는다.
  if (advertisement) return scheduleError('CAMPAIGN_AD_QUIET_HOURS', '광고는 21시~9시(한국 시간)에 보낼 수 없어요. 9시~21시 사이로 예약해 주세요.');
  return { kind: 'schedule', at: quietHoursEndAfter(now), nightDeferred: true };
}

/** 승인 요청(또는 1명 발송) 때 정하는 나갈 시각. `send_now` 는 「승인되면 바로」다. */
export function planAtSubmit(timing: Pick<CampaignTiming, 'requestedSendAt' | 'urgent' | 'advertisement'>, now: Date): SendPlan {
  if (timing.requestedSendAt) {
    const error = checkRequestedSendAt(timing.requestedSendAt, now);
    return error ? { kind: 'error', error } : { kind: 'schedule', at: timing.requestedSendAt, nightDeferred: false };
  }
  if (timing.urgent || !isQuietHour(now)) return { kind: 'send_now' };
  return quietHoursPlan(now, timing.advertisement);
}

export type LateChoice = { mode: 'now' } | { mode: 'reschedule'; at: Date };

/**
 * 승인하는 순간의 결정(P22-night=a).
 * - 예약 시각이 있으면 그 시각. 이미 지났으면 승인 대기가 그때 만료된 것이다.
 * - 밤에 요청돼 다음 9시로 미뤄 둔 발송인데 승인이 그 뒤로 늦었으면 자동으로 보내지 않고 승인자에게 묻는다(`late`).
 * - 「승인되면 바로」를 밤에 승인하면 다음 9시. 긴급 공지만 밤에도 바로 나간다.
 */
export function planAtApproval(timing: CampaignTiming, now: Date, late?: LateChoice): SendPlan {
  const passed = timing.nightDeferred && timing.scheduledAt !== null && timing.scheduledAt.getTime() <= now.getTime();
  if (late && !passed) return scheduleError('CAMPAIGN_LATE_CHOICE_NOT_NEEDED', '예약 시각이 지나지 않아 다시 정할 필요가 없어요.');
  if (late?.mode === 'reschedule') {
    const error = checkRequestedSendAt(late.at, now);
    return error ? { kind: 'error', error } : { kind: 'schedule', at: late.at, nightDeferred: false };
  }
  if (late?.mode === 'now') return timing.urgent || !isQuietHour(now) ? { kind: 'send_now' } : quietHoursNowError(timing.advertisement);
  if (passed) {
    return {
      kind: 'error',
      error: {
        code: 'CAMPAIGN_SEND_TIME_PASSED',
        message: '예약 시각이 지났어요. 지금 보낼지, 다시 예약할지 골라 주세요.',
        details: { scheduledAt: (timing.scheduledAt as Date).toISOString() },
      },
    };
  }
  if (timing.requestedSendAt) {
    if (timing.requestedSendAt.getTime() <= now.getTime()) return scheduleError('CAMPAIGN_EXPIRED', '예약 시각이 지나 승인 요청이 만료됐어요.');
    return { kind: 'schedule', at: timing.requestedSendAt, nightDeferred: false };
  }
  if (timing.nightDeferred && timing.scheduledAt) return { kind: 'schedule', at: timing.scheduledAt, nightDeferred: true };
  if (timing.urgent || !isQuietHour(now)) return { kind: 'send_now' };
  return quietHoursPlan(now, timing.advertisement);
}

function quietHoursNowError(advertisement: boolean): SendPlan {
  return advertisement
    ? scheduleError('CAMPAIGN_AD_QUIET_HOURS', '광고는 21시~9시(한국 시간)에 보낼 수 없어요. 9시~21시 사이로 예약해 주세요.')
    : scheduleError('CAMPAIGN_QUIET_HOURS', '지금은 21시~9시(한국 시간)라 바로 보낼 수 없어요. 다시 예약해 주세요.');
}
