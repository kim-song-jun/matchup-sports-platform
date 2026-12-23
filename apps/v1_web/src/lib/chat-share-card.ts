import type { V1ChatShareCard, V1ChatShareKind, V1ChatShareLiveState, V1ClientSettableAttendanceStatus } from '@/types/api';
import { recruitmentGenderLabel } from '@/components/teams/team-recruitment-sheet';
import type { StatusChipModel } from '@/lib/competition-status';
import { formatKstMonthDaySlash, formatTournamentDateTimeShort } from '@/lib/date-utils';
import { DAY_MS, kstMidnightMs, toKstDateString } from '@/lib/kst-calendar';
import { sanitizeRedirectPath } from '@/lib/session-storage';
import { getSportAccent } from '@/lib/v1-sport-accent';
import { chatShareCollapsedLabel, chatShareGuestLabel, chatShareKindLabel, chatShareRsvpNote, chatShareStateLabel, chatShareViewerLabel, isChatShareCollapsedState, playerCardTierLabel, type ChatShareCollapsedState } from '@/lib/v1-status-labels';

/** Mirrors the server's `CHAT_SHARE_KINDS`. */
const CHAT_SHARE_KINDS = ['team_schedule', 'match', 'team_match', 'team', 'team_invite', 'tournament', 'fixture', 'player_card'] as const satisfies readonly V1ChatShareKind[];
// Fails to compile when `V1ChatShareKind` gains a kind the list lacks.
export const CHAT_SHARE_KINDS_LISTED: [Exclude<V1ChatShareKind, (typeof CHAT_SHARE_KINDS)[number]>] extends [never] ? true : never = true;

/** False for a kind a newer server sends: this bundle has no wording or head for it, so the card is not drawn. */
export function isChatShareKind(kind: unknown): kind is V1ChatShareKind {
  return typeof kind === 'string' && (CHAT_SHARE_KINDS as readonly string[]).includes(kind);
}

export type ChatShareFactIcon = 'when' | 'place' | 'sub' | 'people' | 'guest' | 'score' | 'competition' | 'stat';

export type ChatShareFact = { icon: ChatShareFactIcon; text: string };

/** The answer buttons of a team schedule card read in its team's room. */
export type ChatShareRsvpModel = {
  teamId: string;
  scheduleId: string;
  /** The `expectedVersion` of the write: the answer row's version, 0 before the first answer. */
  version: number;
  /** False once the schedule is no longer upcoming or its RSVP deadline has passed: the card then shows the answer only. */
  open: boolean;
  /** The pressed button. A waitlisted answer counts as 참석 (the note says it is waiting). */
  selected: V1ClientSettableAttendanceStatus | null;
  note: string;
};

/** What a chat share card draws. Built from the server's `ChatShareCardView`; the components add no wording of their own. */
export type ChatShareCardModel = {
  kind: V1ChatShareKind;
  kindLabel: string;
  title: string;
  /** Same-origin path; null when the server's route is not one, and the card is then not a link. */
  href: string | null;
  /** Set when the card is one line (closed · cancelled · expired · revoked · unavailable). */
  collapsed: { state: ChatShareCollapsedState; lead: string; title: string | null } | null;
  image: { url: string; shape: 'wide' | 'avatar' } | null;
  /** The sport glyph head's colour source (`getSportAccent`). */
  sport: { code: string; label: string } | null;
  chip: StatusChipModel | null;
  /** One line for the compact row: date and place, else the first fact. */
  summary: string | null;
  deadline: string | null;
  facts: ChatShareFact[];
  /** Fine print under the facts: a player card's numbers are the ones from the day it was shared. */
  caption: string | null;
  tags: string[];
  quote: string | null;
  viewer: string | null;
  cta: string;
  linkLabel: string;
  rsvp: ChatShareRsvpModel | null;
};

const CHIP_BY_STATE: Partial<Record<V1ChatShareLiveState, Pick<StatusChipModel, 'tone' | 'icon'>>> = {
  open: { tone: 'blue', icon: 'live' },
  closing_soon: { tone: 'orange', icon: 'clock' },
  matched: { tone: 'green', icon: 'check' },
  live: { tone: 'blue', icon: 'live' },
  ended: { tone: 'grey', icon: 'check' },
  scheduled: { tone: 'grey', icon: 'clock' },
  dissolved: { tone: 'grey', icon: 'cancel' },
};

/** What a deadline is called per kind; a kind without one (a fixture, a player card) never shows a deadline. */
const DEADLINE_WORDING: Partial<Record<V1ChatShareKind, { lead: string; today: string }>> = {
  team_schedule: { lead: '응답 마감', today: '오늘 마감' },
  match: { lead: '신청 마감', today: '오늘 마감' },
  team_match: { lead: '신청 마감', today: '오늘 마감' },
  team: { lead: '모집 마감', today: '오늘 마감' },
  team_invite: { lead: '초대 만료', today: '오늘 만료' },
  tournament: { lead: '접수 마감', today: '오늘 마감' },
};

/** Kinds whose collapsed card has no list page of its own: the server's `/teams` and `/home` only keep an old bundle's link valid. */
const NO_LIST_PAGE: ReadonlySet<V1ChatShareKind> = new Set(['team_invite', 'player_card']);

/** Past this many days the deadline reads as a date instead of D-n. */
const DEADLINE_DAYS_AS_COUNTDOWN = 14;
const MAX_TAGS = 6;

function deadlineText(kind: V1ChatShareKind, deadlineAt: string | null, now: Date): string | null {
  const wording = DEADLINE_WORDING[kind];
  if (!deadlineAt || !wording) return null;
  const at = Date.parse(deadlineAt);
  if (Number.isNaN(at) || at <= now.getTime()) return null;
  const days = Math.round((kstMidnightMs(toKstDateString(new Date(at))) - kstMidnightMs(toKstDateString(now))) / DAY_MS);
  if (days <= 0) return wording.today;
  if (days <= DEADLINE_DAYS_AS_COUNTDOWN) return `${wording.lead} D-${days}`;
  const date = formatKstMonthDaySlash(deadlineAt);
  return date ? `${wording.lead} ${date}` : null;
}

function chipOf(kind: V1ChatShareKind, state: V1ChatShareLiveState, hasRecruitment: boolean): StatusChipModel | null {
  const label = chatShareStateLabel(kind, state);
  const look = CHIP_BY_STATE[state];
  if (label === null || look === undefined) return null;
  // A team that is simply there has nothing to say; only an open recruitment or a dissolved team is news.
  if (kind === 'team' && state === 'open' && !hasRecruitment) return null;
  return { label, ...look };
}

function ctaOf(view: V1ChatShareCard, state: V1ChatShareLiveState | null): string {
  // Any existing relation (host, applicant, member...) means there is nothing left to apply for, whatever the kind.
  const canApply = (state === 'open' || state === 'closing_soon') && !view.viewer;
  switch (view.kind) {
    case 'match':
    case 'team_match':
      return canApply ? '신청하러 가기' : '자세히 보기';
    case 'team':
      return canApply && (view.live?.recruitment ?? null) !== null ? '가입 신청하러 가기' : '팀 보기';
    case 'team_schedule':
      return '일정 보기';
    case 'team_invite':
      // The route is the invite page, not the team's: a member has nothing to join there, so the button stays neutral.
      return canApply ? '가입 신청하러 가기' : '자세히 보기';
    case 'tournament':
      return canApply ? '참가 신청하러 가기' : '자세히 보기';
    case 'fixture':
      return '경기 보기';
    case 'player_card':
      return '카드 보기';
  }
}

function rsvpOf(view: V1ChatShareCard, state: V1ChatShareLiveState | null): ChatShareRsvpModel | null {
  const rsvp = view.rsvp;
  // `scheduled` is an upcoming schedule; an ended one has `ended` and a cancelled one is a one-line card without buttons.
  if (view.kind !== 'team_schedule' || rsvp === null || (state !== 'scheduled' && state !== 'ended')) return null;
  const response = rsvp.response;
  const open = rsvp.open && state === 'scheduled';
  return {
    teamId: rsvp.teamId,
    scheduleId: view.targetId,
    version: response?.version ?? 0,
    open,
    selected: response === null ? null : response.status === 'WAITLISTED' ? 'GOING' : response.status,
    note: chatShareRsvpNote(response, open ? 'open' : state === 'scheduled' ? 'deadline_passed' : 'over'),
  };
}

/** The icon of the `sub` line: a place for teams, the competition for a fixture, the owning team otherwise. */
const SUB_ICON: Record<V1ChatShareKind, ChatShareFactIcon> = {
  team_schedule: 'sub', match: 'sub', team_match: 'sub', team: 'place', team_invite: 'place', tournament: 'sub', fixture: 'competition', player_card: 'sub',
};

/** `score` is the official result only: the server sends null while a fixture is live. */
function scoreFact(view: V1ChatShareCard): ChatShareFact | null {
  const score = view.live?.score ?? null;
  return score ? { icon: 'score', text: `결과 ${score.home} : ${score.away}` } : null;
}

/** The numbers a player card had when it was shared, in one line; only a card that was read with its overlay has them. */
function playerCardFact(view: V1ChatShareCard): ChatShareFact | null {
  const extra = view.kind === 'player_card' ? view.live?.extra ?? null : null;
  if (!extra) return null;
  const parts = [
    extra.overall === null ? null : `종합 ${extra.overall}`,
    playerCardTierLabel(extra.tier),
    `출전 ${extra.appearances}경기`,
  ].filter((part): part is string => part !== null);
  return { icon: 'stat', text: parts.join(' · ') };
}

function factsOf(view: V1ChatShareCard): ChatShareFact[] {
  const facts: ChatShareFact[] = [];
  const score = scoreFact(view);
  if (score) facts.push(score);
  const when = formatTournamentDateTimeShort(view.startAt);
  if (when) facts.push({ icon: 'when', text: when });
  if (view.place) facts.push({ icon: 'place', text: view.place });
  if (view.sub) facts.push({ icon: SUB_ICON[view.kind], text: view.sub });
  const capacity = view.live?.capacity ?? null;
  if (capacity) {
    const { filled, total } = capacity;
    if (view.kind === 'match') facts.push({ icon: 'people', text: total === null ? `${filled}명 참가` : `${filled}/${total}명 참가` });
    else if (view.kind === 'team') facts.push({ icon: 'people', text: total === null ? `팀원 ${filled}명` : `팀원 ${filled}/${total}명` });
    else if (view.kind === 'tournament') facts.push({ icon: 'people', text: total === null ? `${filled}팀 참가` : `${filled}/${total}팀 참가` });
  }
  const guest = view.live?.guest ?? null;
  if (guest) {
    const closes = guest.state === 'OPEN' ? formatKstMonthDaySlash(guest.closesAt) : null;
    facts.push({ icon: 'guest', text: chatShareGuestLabel(guest.state, guest.slots, closes) });
  }
  const player = playerCardFact(view);
  if (player) facts.push(player);
  return facts;
}

function summaryOf(facts: ChatShareFact[]): string | null {
  const lead = facts.filter((fact) => fact.icon === 'score' || fact.icon === 'when' || fact.icon === 'place').map((fact) => fact.text);
  return lead.length > 0 ? lead.join(' · ') : facts[0]?.text ?? null;
}

function tagsOf(view: V1ChatShareCard): string[] {
  const recruitment = view.live?.recruitment ?? null;
  if (!recruitment) return [];
  const all = [...recruitment.positions, ...recruitment.ageGroups];
  // 모집 성별은 '+N' 으로 접히지 않게 자리를 따로 둔다.
  const gender = recruitment.gender ? [recruitmentGenderLabel(recruitment.gender)] : [];
  const max = MAX_TAGS - gender.length;
  return [...(all.length > max ? [...all.slice(0, max - 1), `+${all.length - (max - 1)}`] : all), ...gender];
}

/**
 * Turns the view into what the card draws. `live` may be null (the room-level snapshot of a socket/POST payload, or a card
 * stored before the overlay existed): the card then carries the snapshot facts only, with a neutral button.
 * `route` and the image path are same-origin only — anything else is dropped instead of being handed to a link or `<img>`.
 */
export function toChatShareCardModel(view: V1ChatShareCard, now: Date = new Date()): ChatShareCardModel {
  const live = view.live ?? null;
  const state = live?.state ?? null;
  const collapsedState = live?.collapsed && isChatShareCollapsedState(live.state) ? live.state : null;
  const href = collapsedState !== null && NO_LIST_PAGE.has(view.kind) ? null : sanitizeRedirectPath(view.route);
  const imagePath = view.image ? sanitizeRedirectPath(view.image.url) : null;
  const sportCode = view.sport?.code ?? null;
  const cta = ctaOf(view, state);
  const facts = factsOf(view);
  const hasRecruitment = (live?.recruitment ?? null) !== null;
  const showsDeadline = state === 'open' || state === 'closing_soon' || (view.kind === 'team_schedule' && state === 'scheduled');

  return {
    kind: view.kind,
    kindLabel: chatShareKindLabel(view.kind),
    title: view.title,
    href,
    collapsed: collapsedState === null ? null : {
      state: collapsedState,
      lead: chatShareCollapsedLabel(view.kind, collapsedState),
      // The generic title of an unavailable card ("볼 수 없는 매치") would only repeat the lead.
      title: collapsedState === 'unavailable' ? null : view.title,
    },
    image: view.image && imagePath ? { url: imagePath, shape: view.image.shape } : null,
    sport: sportCode ? { code: sportCode, label: getSportAccent(sportCode).label } : null,
    chip: state === null ? null : chipOf(view.kind, state, hasRecruitment),
    deadline: showsDeadline ? deadlineText(view.kind, live?.deadlineAt ?? null, now) : null,
    summary: summaryOf(facts),
    facts,
    caption: view.kind === 'player_card' && view.live?.extra ? '공유할 때의 기록이에요' : null,
    tags: tagsOf(view),
    quote: live?.recruitment?.message ?? null,
    viewer: view.viewer ? chatShareViewerLabel(view.viewer.code) : null,
    cta,
    linkLabel: `${cta}, ${view.title}`,
    rsvp: rsvpOf(view, state),
  };
}

/**
 * True when the text is nothing but one address (no spaces, printable ASCII only): the card then stands for the whole
 * message. Words around the address, or a Korean particle glued to it, keep the text bubble above the card.
 */
const ADDRESS_ONLY = /^(?:https?:\/\/|\/)[\x21-\x7e]+$/;
export function isAddressOnlyText(text: string): boolean {
  return ADDRESS_ONLY.test(text.trim());
}
