import { formatTournamentDateTimeShort } from '@/lib/date-utils';
import { DAY_MS, KST_OFFSET_MS, isoToKstDatetimeLocal, kstDatetimeLocalToIso, kstMidnightMs, toKstDateString } from '@/lib/kst-calendar';
import type {
  PushCampaignAudiencePayload,
  PushCampaignItem,
  PushCampaignLastLoginRule,
  PushCampaignStatus,
  PushCampaignWritePayload,
} from '@/types/admin-push-campaign';
import type { V1AdminPushGender, V1AdminPushSendTarget } from '@/types/api';

// ── Quiet hours (KST 21:00–09:00) ────────────────────────────────────────
// The server owns the rule; these only decide which hint the screen shows before the request.
const QUIET_START_HOUR = 21;
const QUIET_END_HOUR = 9;
const HOUR_MS = 60 * 60 * 1000;

function kstHour(at: Date): number {
  return new Date(at.getTime() + KST_OFFSET_MS).getUTCHours();
}

export function isKstQuietHour(at: Date): boolean {
  const hour = kstHour(at);
  return hour >= QUIET_START_HOUR || hour < QUIET_END_HOUR;
}

/** The first 09:00 KST after `at` — this morning when it is still night after midnight, tomorrow morning otherwise. */
export function nextKstNineAm(at: Date): Date {
  const shifted = new Date(at.getTime() + KST_OFFSET_MS);
  const dayOffset = shifted.getUTCHours() < QUIET_END_HOUR ? 0 : 1;
  const midnight = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate() + dayOffset) - KST_OFFSET_MS;
  return new Date(midnight + QUIET_END_HOUR * HOUR_MS);
}

// ── Ad template (mirror of the server's fixed frame, for the live preview only) ─
// Same text as `advertising-message.ts` on the API.
export const AD_TITLE_PREFIX = '(광고) 팀밋 · ';
export const AD_OPT_OUT_NOTICE = '수신거부: 내 정보 › 알림 설정';
const AD_LEADING_PREFIX = /^(?:\(광고\)\s*|팀밋\s*·\s*)+/u;

/** What recipients receive. Ads get the fixed frame, and a "(광고)" or "팀밋 ·" the operator typed is not doubled. */
export function framePushContent(input: { title: string; body: string; isAdvertisement: boolean }): { title: string; body: string | null } {
  const body = input.body.trim();
  if (!input.isAdvertisement) return { title: input.title.trim(), body: body || null };
  const content = input.title.trim().replace(AD_LEADING_PREFIX, '');
  const framedBody = !body ? AD_OPT_OUT_NOTICE : body.endsWith(AD_OPT_OUT_NOTICE) ? body : `${body}\n${AD_OPT_OUT_NOTICE}`;
  return { title: `${AD_TITLE_PREFIX}${content}`, body: framedBody };
}

const AD_EVENT_PATH = /^\/(?:events|tournaments\/campaigns\/[A-Za-z0-9][A-Za-z0-9_-]*)\/?(?:[?#].*)?$/u;

/** Shape check for the inline hint; the server additionally runs its safe-URL check. */
export function isAdEventLinkShape(link: string): boolean {
  return AD_EVENT_PATH.test(link);
}

/** The sent lane's window: the lane count and the cards shown by default both cover exactly this span. */
export const SENT_WINDOW_MS = 7 * DAY_MS;

// ── Board lanes ──────────────────────────────────────────────────────────
export type BoardLaneKey = 'draft' | 'pending' | 'scheduled' | 'done';

export interface BoardLane {
  key: BoardLaneKey;
  title: string;
  /** One list query per status; a lane with several statuses stacks them. */
  statuses: readonly PushCampaignStatus[];
}

export const BOARD_LANES: readonly BoardLane[] = [
  { key: 'draft', title: '초안', statuses: ['draft'] },
  { key: 'pending', title: '승인 대기', statuses: ['pending_approval'] },
  { key: 'scheduled', title: '예약됨', statuses: ['sending', 'scheduled'] },
  { key: 'done', title: '발송됨', statuses: ['sent'] },
];

/** The last lane can switch to the other terminal states so rejected, expired and cancelled sends stay reachable. */
export const DONE_LANE_STATUSES = ['sent', 'rejected', 'expired', 'cancelled'] as const satisfies readonly PushCampaignStatus[];
export type DoneLaneStatus = (typeof DONE_LANE_STATUSES)[number];

// ── Display ──────────────────────────────────────────────────────────────
export function formatCampaignTime(iso: string | null | undefined): string {
  return formatTournamentDateTimeShort(iso) ?? '—';
}

type TimingFields = Pick<PushCampaignItem, 'status' | 'requestedSendAt' | 'scheduledAt' | 'nightDeferred' | 'urgent' | 'sentAt'>;

/** One line saying when the send goes out (or went out). `now` decides whether an immediate request would be pushed to the morning. */
export function sendTimingLabel(item: TimingFields, now: Date): string {
  if (item.status === 'sent') return formatCampaignTime(item.sentAt);
  if (item.status === 'sending') return '지금 보내는 중';
  if (item.status === 'scheduled') {
    return item.nightDeferred ? `${formatCampaignTime(item.scheduledAt)} · 야간이라 미룸` : formatCampaignTime(item.scheduledAt);
  }
  if (item.requestedSendAt) return formatCampaignTime(item.requestedSendAt);
  if (item.urgent) return '승인되면 바로 · 긴급';
  if (item.nightDeferred && item.scheduledAt) return `승인되면 ${formatCampaignTime(item.scheduledAt)}`;
  if (isKstQuietHour(now)) return `승인되면 ${formatCampaignTime(nextKstNineAm(now).toISOString())}`;
  return '승인되면 바로';
}

/** When a send will go out, in plain words — shared by the approver's and the single-send confirmation. */
export function sendPlanText(item: Pick<PushCampaignItem, 'urgent' | 'requestedSendAt'>, now: Date): string {
  if (item.urgent) return '바로 보내요.';
  if (item.requestedSendAt) {
    return Date.parse(item.requestedSendAt) > now.getTime()
      ? `${formatCampaignTime(item.requestedSendAt)}에 보내요.`
      : '보내기로 한 시각이 이미 지났어요. 승인하면 지금 보낼지, 다시 예약할지 물어봐요.';
  }
  if (isKstQuietHour(now)) return `지금은 야간이라 ${formatCampaignTime(nextKstNineAm(now).toISOString())}에 보내요.`;
  return '바로 보내요.';
}

/** Who can release a bulk send: the server lets an owner approve their own non-ad campaign. */
export function approvalWaitText(item: Pick<PushCampaignItem, 'isAdvertisement'>): string {
  return item.isAdvertisement ? '다른 owner 가 승인하면 보내요.' : '다른 owner·ops 가 승인하면 보내요. 최고운영자는 직접 승인할 수 있어요.';
}

/** Confirmation copy for a one-person send (no approval step), shared by the composer and a draft's detail. */
export function singleSendConfirmText(item: Pick<PushCampaignItem, 'urgent' | 'requestedSendAt'>, now: Date): string {
  const intro = item.urgent
    ? '긴급 공지라서 승인 없이 1명에게 보내요. 사유와 함께 기록이 남고, 다른 owner·ops 에게도 알려요.'
    : '승인 없이 1명에게 보내요.';
  return `${intro} ${sendPlanText(item, now)} 10분 안에 같은 내용을 같은 사람에게 또 보내면 한 번만 보내요.`;
}

export function singleSendTitle(recipient: string | null): string {
  return `${recipient ?? '선택한 회원'}님에게 보낼까요?`;
}

export interface AudienceNames {
  sports: ReadonlyMap<string, string>;
  regions: ReadonlyMap<string, string>;
}

type AudienceFields = Pick<
  PushCampaignItem,
  'target' | 'gender' | 'sportIds' | 'regionIds' | 'lastLoginRule' | 'lastLoginDays' | 'joinedFrom' | 'joinedTo' | 'isAdvertisement'
>;

export function lastLoginLabel(rule: PushCampaignLastLoginRule, days: number): string {
  return rule === 'inactive_over' ? `${days}일 넘게 미접속` : `${days}일 안에 접속`;
}

function joinedLabel(from: string | null, to: string | null): string | null {
  const start = from ? toKstDateString(new Date(from)) : null;
  // The stored end is exclusive; show the last day the range still includes.
  const end = to ? toKstDateString(new Date(Date.parse(to) - 1)) : null;
  if (start && end) return `${start}~${end} 가입`;
  if (start) return `${start} 이후 가입`;
  if (end) return `${end}까지 가입`;
  return null;
}

/** "전체 회원 · 축구·풋살 · 서울 · 30일 넘게 미접속" — the recipients in one line. */
export function describeAudience(
  item: AudienceFields & { competitionTitle?: string | null; targetUserName?: string | null },
  names: AudienceNames,
): string {
  const parts: string[] = [];
  if (item.target === 'user') return item.targetUserName ? `${item.targetUserName}님 1명` : '특정 회원 1명';
  parts.push(item.target === 'competition' ? `${item.competitionTitle ?? '대회·리그'} 참가팀` : '전체 회원');
  if (item.isAdvertisement) parts.push('광고 수신 동의 회원');
  if (item.gender) parts.push(item.gender === 'male' ? '남성' : '여성');
  if (item.sportIds.length > 0) parts.push(item.sportIds.map((id) => names.sports.get(id) ?? '종목').join('·'));
  if (item.regionIds.length > 0) parts.push(item.regionIds.map((id) => names.regions.get(id) ?? '지역').join('·'));
  if (item.lastLoginRule && item.lastLoginDays) parts.push(lastLoginLabel(item.lastLoginRule, item.lastLoginDays));
  const joined = joinedLabel(item.joinedFrom, item.joinedTo);
  if (joined) parts.push(joined);
  return parts.join(' · ');
}

/** "열람 174명 · 읽음 190명"; a send the server never tracked (both null) is "열람 기록 없음", not zero. */
export function engagementLabel(opened: number | null, read: number | null): string {
  if (opened === null && read === null) return '열람 기록 없음';
  const people = (count: number | null) => (count === null ? '—' : `${count.toLocaleString()}명`);
  return `열람 ${people(opened)} · 읽음 ${people(read)}`;
}

// ── Composer form ────────────────────────────────────────────────────────
export const TITLE_MAX = 60;
export const BODY_MAX = 200;

export interface PickedEntity {
  id: string;
  label: string;
}

export interface CampaignForm {
  target: V1AdminPushSendTarget;
  user: PickedEntity | null;
  competition: PickedEntity | null;
  gender: V1AdminPushGender | '';
  sportIds: string[];
  regionIds: string[];
  /** `<rule>:<days>` or '' — one select instead of two coupled inputs. */
  lastLogin: string;
  /** KST dates (`YYYY-MM-DD`), both inclusive. */
  joinedFrom: string;
  joinedTo: string;
  title: string;
  body: string;
  deepLink: string;
  isAdvertisement: boolean;
  timing: 'asap' | 'scheduled';
  /** `datetime-local` value, KST wall clock. */
  scheduledAtLocal: string;
  urgent: boolean;
  urgentReason: string;
}

export const EMPTY_CAMPAIGN_FORM: CampaignForm = {
  target: 'broadcast',
  user: null,
  competition: null,
  gender: '',
  sportIds: [],
  regionIds: [],
  lastLogin: '',
  joinedFrom: '',
  joinedTo: '',
  title: '',
  body: '',
  deepLink: '',
  isAdvertisement: false,
  timing: 'asap',
  scheduledAtLocal: '',
  urgent: false,
  urgentReason: '',
};

export const LAST_LOGIN_PRESETS = [
  { value: 'inactive_over:7', label: '7일 넘게 미접속' },
  { value: 'inactive_over:30', label: '30일 넘게 미접속' },
  { value: 'inactive_over:90', label: '90일 넘게 미접속' },
  { value: 'active_within:7', label: '7일 안에 접속' },
  { value: 'active_within:30', label: '30일 안에 접속' },
] as const;

export function parseLastLogin(value: string): { rule: PushCampaignLastLoginRule; days: number } | null {
  const [rule, days] = value.split(':');
  const parsed = Number(days);
  if ((rule !== 'inactive_over' && rule !== 'active_within') || !Number.isInteger(parsed) || parsed < 1) return null;
  return { rule, days: parsed };
}

export function isBulkTarget(target: V1AdminPushSendTarget): boolean {
  return target !== 'user';
}

/** The audience half of the write body — also what the preview endpoint takes. */
export function buildAudiencePayload(form: CampaignForm): PushCampaignAudiencePayload {
  const payload: PushCampaignAudiencePayload = { target: form.target };
  if (form.target === 'user') {
    if (form.user) payload.targetUserId = form.user.id;
    return payload;
  }
  if (form.target === 'competition' && form.competition) payload.competitionId = form.competition.id;
  if (form.gender) payload.gender = form.gender;
  if (form.sportIds.length > 0) payload.sportIds = form.sportIds;
  if (form.regionIds.length > 0) payload.regionIds = form.regionIds;
  const lastLogin = parseLastLogin(form.lastLogin);
  if (lastLogin) {
    payload.lastLoginRule = lastLogin.rule;
    payload.lastLoginDays = lastLogin.days;
  }
  if (form.joinedFrom) payload.joinedFrom = new Date(kstMidnightMs(form.joinedFrom)).toISOString();
  if (form.joinedTo) payload.joinedTo = new Date(kstMidnightMs(form.joinedTo) + DAY_MS).toISOString();
  if (form.isAdvertisement) payload.isAdvertisement = true;
  return payload;
}

/** True once the audience is specific enough to count (a user pick or a competition pick is still missing otherwise). */
export function isAudienceReady(form: CampaignForm): boolean {
  if (form.target === 'user') return form.user !== null;
  if (form.target === 'competition') return form.competition !== null;
  return true;
}

const TEAMEET_ORIGIN = /^(?:https?:)?(?:\/\/)?(?:(?:www|alpha)\.)?teameet\.co\.kr(?=[/?#]|$)/i;
// "tournaments/abc" only misses the slash; a scheme or a dotted first segment means another site.
// Route names are ASCII, so a word like "없음" stays as typed and is flagged instead of becoming a dead link.
const SLASHLESS_PATH = /^[A-Za-z0-9_-]+(?:[/?#]|$)/;

/** Operators paste the address bar; the server only takes an in-app path. Anything else is returned as typed. */
export function toAppPath(value: string): string {
  const link = value.trim();
  const rest = link.replace(TEAMEET_ORIGIN, '');
  if (rest !== link) return rest.startsWith('/') ? rest : `/${rest}`;
  return SLASHLESS_PATH.test(link) ? `/${link}` : link;
}

const FIELD_NAMES: Record<string, string> = {
  title: '제목',
  body: '내용',
  deepLink: '이동 링크',
  requestedSendAt: '예약 시각',
  urgentReason: '긴급 사유',
  targetUserId: '받는 사람',
  competitionId: '대회·리그',
  gender: '성별',
  sportIds: '종목',
  regionIds: '지역',
  lastLoginRule: '마지막 접속',
  lastLoginDays: '마지막 접속',
  joinedFrom: '가입일',
  joinedTo: '가입일',
};

/** Names the fields in a VALIDATION_ERROR `details` list (its own messages are English); null when none is known. */
export function rejectedFieldMessage(details: unknown): string | null {
  if (!Array.isArray(details)) return null;
  const names = new Set(details.flatMap((item: { field?: string } | null) => FIELD_NAMES[item?.field ?? ''] ?? []));
  return names.size > 0 ? `'${[...names].join("', '")}' 칸을 확인해 주세요.` : null;
}

export function buildWritePayload(form: CampaignForm): PushCampaignWritePayload {
  const payload: PushCampaignWritePayload = { ...buildAudiencePayload(form), title: form.title.trim() };
  const body = form.body.trim();
  if (body) payload.body = body;
  const deepLink = toAppPath(form.deepLink);
  if (deepLink) payload.deepLink = deepLink;
  // An urgent send goes out immediately; the server rejects urgent + schedule.
  if (form.urgent) {
    payload.urgentReason = form.urgentReason.trim();
  } else if (form.timing === 'scheduled') {
    const at = kstDatetimeLocalToIso(form.scheduledAtLocal);
    if (at) payload.requestedSendAt = at;
  }
  return payload;
}

type FormSource = Pick<
  PushCampaignItem,
  'target' | 'targetUserId' | 'targetUserName' | 'gender' | 'sportIds' | 'regionIds' | 'lastLoginRule' | 'lastLoginDays' | 'joinedFrom' | 'joinedTo' | 'isAdvertisement' | 'title' | 'requestedSendAt'
> & {
  body: string | null;
  deepLink: string | null;
  urgentReason: string | null;
  competition: { id: string; title: string } | null;
};

export function formFromCampaign(source: FormSource): CampaignForm {
  return {
    target: source.target,
    user: source.targetUserId ? { id: source.targetUserId, label: source.targetUserName ?? '선택한 회원' } : null,
    competition: source.competition ? { id: source.competition.id, label: source.competition.title } : null,
    gender: source.gender ?? '',
    sportIds: source.sportIds,
    regionIds: source.regionIds,
    lastLogin: source.lastLoginRule && source.lastLoginDays ? `${source.lastLoginRule}:${source.lastLoginDays}` : '',
    joinedFrom: source.joinedFrom ? toKstDateString(new Date(source.joinedFrom)) : '',
    joinedTo: source.joinedTo ? toKstDateString(new Date(Date.parse(source.joinedTo) - 1)) : '',
    title: source.title,
    body: source.body ?? '',
    deepLink: source.deepLink ?? '',
    isAdvertisement: source.isAdvertisement,
    timing: source.requestedSendAt ? 'scheduled' : 'asap',
    scheduledAtLocal: isoToKstDatetimeLocal(source.requestedSendAt),
    urgent: source.urgentReason !== null,
    urgentReason: source.urgentReason ?? '',
  };
}

export type CampaignFormErrors = Partial<Record<'title' | 'recipient' | 'schedule' | 'urgentReason' | 'deepLink', string>>;

/** `save` covers draft saves and test sends; `send` adds the checks that only apply when the send is actually requested. */
export type CampaignFormPurpose = 'save' | 'send';

/** Mirrors the server's input rules so the button explains itself; the server stays the authority. */
export function validateCampaignForm(form: CampaignForm, now: Date, purpose: CampaignFormPurpose): CampaignFormErrors {
  const errors: CampaignFormErrors = {};
  if (!form.title.trim()) errors.title = '제목을 적어 주세요.';
  if (form.target === 'user' && !form.user) errors.recipient = '받는 회원을 골라 주세요.';
  if (form.target === 'competition' && !form.competition) errors.recipient = '대회·리그를 골라 주세요.';
  const urgent = form.urgent;
  if (urgent && !form.urgentReason.trim()) errors.urgentReason = '긴급 공지 사유를 적어 주세요.';
  if (purpose === 'send' && form.isAdvertisement && !urgent && form.timing === 'asap' && isKstQuietHour(now)) {
    errors.schedule = '지금은 광고를 보낼 수 없는 시간(21시~다음 날 9시)이에요. 9시~21시 사이로 예약해 주세요.';
  }
  if (!urgent && form.timing === 'scheduled') {
    const at = kstDatetimeLocalToIso(form.scheduledAtLocal);
    if (!at) errors.schedule = '예약 시각을 골라 주세요.';
    else if (new Date(at).getTime() <= now.getTime()) errors.schedule = '예약 시각이 이미 지났어요.';
    else if (isKstQuietHour(new Date(at))) errors.schedule = '예약은 9시~21시(한국 시간) 사이만 고를 수 있어요.';
  }
  const link = toAppPath(form.deepLink);
  if (link && !/^\/(?!\/)[^\\]*$/.test(link)) {
    errors.deepLink = '팀밋 화면 주소만 넣을 수 있어요. 예: /tournaments/123';
  } else if (form.isAdvertisement && link && !isAdEventLinkShape(link)) {
    errors.deepLink = '광고 푸시는 앱 안 이벤트 페이지(/events 또는 /tournaments/campaigns/…)만 연결할 수 있어요.';
  }
  return errors;
}

export function hasFormErrors(errors: CampaignFormErrors): boolean {
  return Object.keys(errors).length > 0;
}
