import type { V1ChatShareCard, V1ChatShareKind, V1ChatShareLiveState } from '@/types/api';
import type { StatusChipModel } from '@/lib/competition-status';
import { formatKstMonthDaySlash, formatTournamentDateTimeShort } from '@/lib/date-utils';
import { DAY_MS, kstMidnightMs, toKstDateString } from '@/lib/kst-calendar';
import { sanitizeRedirectPath } from '@/lib/session-storage';
import { getSportAccent } from '@/lib/v1-sport-accent';
import { chatShareCollapsedLabel, chatShareKindLabel, chatShareStateLabel, chatShareViewerLabel, isChatShareCollapsedState, type ChatShareCollapsedState } from '@/lib/v1-status-labels';

export type ChatShareFactIcon = 'when' | 'place' | 'sub' | 'people' | 'guest';

export type ChatShareFact = { icon: ChatShareFactIcon; text: string };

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
  tags: string[];
  quote: string | null;
  viewer: string | null;
  cta: string;
  linkLabel: string;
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

const DEADLINE_LEAD: Record<V1ChatShareKind, string> = {
  team_schedule: '응답 마감',
  match: '신청 마감',
  team_match: '신청 마감',
  team: '모집 마감',
};

/** Past this many days the deadline reads as a date instead of D-n. */
const DEADLINE_DAYS_AS_COUNTDOWN = 14;
const MAX_TAGS = 6;

const GUEST_FACT: Record<'OPEN' | 'CLOSED' | 'FILLED', (slots: number, closes: string | null) => string> = {
  OPEN: (slots, closes) => `용병 ${slots}자리${closes ? ` · ${closes} 마감` : ''}`,
  FILLED: () => '용병 모집이 찼어요',
  CLOSED: () => '용병 모집이 닫혔어요',
};

function deadlineText(kind: V1ChatShareKind, deadlineAt: string | null, now: Date): string | null {
  if (!deadlineAt) return null;
  const at = Date.parse(deadlineAt);
  if (Number.isNaN(at) || at <= now.getTime()) return null;
  const days = Math.round((kstMidnightMs(toKstDateString(new Date(at))) - kstMidnightMs(toKstDateString(now))) / DAY_MS);
  if (days <= 0) return '오늘 마감';
  if (days <= DEADLINE_DAYS_AS_COUNTDOWN) return `${DEADLINE_LEAD[kind]} D-${days}`;
  const date = formatKstMonthDaySlash(deadlineAt);
  return date ? `${DEADLINE_LEAD[kind]} ${date}` : null;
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
  const joinable = state === 'open' || state === 'closing_soon';
  switch (view.kind) {
    case 'match':
      return joinable && !view.viewer ? '신청하러 가기' : '자세히 보기';
    case 'team_match':
      return joinable ? '신청하러 가기' : '자세히 보기';
    case 'team':
      return joinable && (view.live?.recruitment ?? null) !== null && !view.viewer ? '가입 신청하러 가기' : '팀 보기';
    case 'team_schedule':
      return '일정 보기';
  }
}

function factsOf(view: V1ChatShareCard): ChatShareFact[] {
  const facts: ChatShareFact[] = [];
  const when = formatTournamentDateTimeShort(view.startAt);
  if (when) facts.push({ icon: 'when', text: when });
  if (view.place) facts.push({ icon: 'place', text: view.place });
  if (view.sub) facts.push({ icon: view.kind === 'team' ? 'place' : 'sub', text: view.sub });
  const capacity = view.live?.capacity ?? null;
  if (capacity) {
    const { filled, total } = capacity;
    if (view.kind === 'match') facts.push({ icon: 'people', text: total === null ? `${filled}명 참가` : `${filled}/${total}명 참가` });
    else if (view.kind === 'team') facts.push({ icon: 'people', text: total === null ? `팀원 ${filled}명` : `팀원 ${filled}/${total}명` });
  }
  const guest = view.live?.guest ?? null;
  if (guest) {
    const closes = guest.state === 'OPEN' ? formatKstMonthDaySlash(guest.closesAt) : null;
    facts.push({ icon: 'guest', text: GUEST_FACT[guest.state](guest.slots, closes) });
  }
  return facts;
}

function summaryOf(facts: ChatShareFact[]): string | null {
  const when = facts.filter((fact) => fact.icon === 'when' || fact.icon === 'place').map((fact) => fact.text);
  return when.length > 0 ? when.join(' · ') : facts[0]?.text ?? null;
}

function tagsOf(view: V1ChatShareCard): string[] {
  const recruitment = view.live?.recruitment ?? null;
  if (!recruitment) return [];
  const all = [...recruitment.positions, ...recruitment.ageGroups];
  return all.length > MAX_TAGS ? [...all.slice(0, MAX_TAGS - 1), `+${all.length - (MAX_TAGS - 1)}`] : all;
}

/**
 * Turns the view into what the card draws. `live` may be null (the room-level snapshot of a socket/POST payload, or a card
 * stored before the overlay existed): the card then carries the snapshot facts only, with a neutral button.
 * `route` and the image path are same-origin only — anything else is dropped instead of being handed to a link or `<img>`.
 */
export function toChatShareCardModel(view: V1ChatShareCard, now: Date = new Date()): ChatShareCardModel {
  const live = view.live ?? null;
  const state = live?.state ?? null;
  const href = sanitizeRedirectPath(view.route);
  const collapsedState = live?.collapsed && isChatShareCollapsedState(live.state) ? live.state : null;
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
    tags: tagsOf(view),
    quote: live?.recruitment?.message ?? null,
    viewer: view.viewer ? chatShareViewerLabel(view.viewer.code) : null,
    cta,
    linkLabel: `${cta}, ${view.title}`,
  };
}
