'use client';

import Link from 'next/link';
import { useId, useRef, useState, type ReactNode } from 'react';
import { Activity, Ban, CalendarDays, Check, Clock, EyeOff, Goal, Lock, MapPin, Trophy, User, UserPlus, Users, XCircle, type LucideIcon } from 'lucide-react';
import { ChevronRightIcon } from '@/components/v1-ui/icons';
import { SportGlyph } from '@/components/v1-ui/sport-glyph';
import { StatusChip } from '@/components/v1-ui/status-chip';
import { AvatarImage } from '@/components/v1-ui/user-avatar';
import { optimizedImageSrc } from '@/lib/assets';
import type { ChatShareCardModel, ChatShareFactIcon, ChatShareRsvpModel } from '@/lib/chat-share-card';
import { getSportAccent } from '@/lib/v1-sport-accent';
import { CHAT_SHARE_RSVP_CHOICES, CHAT_SHARE_RSVP_PENDING_NOTE, chatShareRsvpChoiceLabel, type ChatShareCollapsedState } from '@/lib/v1-status-labels';
import type { ChatShareRsvpAnswer } from './use-chat-share-rsvp';

/** The bubble is 286px wide; the photo is requested at that width. */
const CARD_IMAGE_WIDTH = 286;
const THUMB_SIZE = 56;
const AVATAR_SIZE = 40;

const FACT_ICON: Record<ChatShareFactIcon, LucideIcon> = {
  when: CalendarDays,
  place: MapPin,
  sub: Users,
  people: User,
  guest: UserPlus,
  score: Goal,
  competition: Trophy,
  stat: Activity,
};

const LINE_ICON: Record<ChatShareCollapsedState, LucideIcon> = {
  closed: Lock,
  cancelled: XCircle,
  expired: Clock,
  revoked: Ban,
  unavailable: EyeOff,
};

/**
 * Chat share card: one line when `model.collapsed`, a small row when `compact` (second and later cards from the same
 * sender in a row), the full card otherwise. All wording comes from the model `toChatShareCardModel` builds.
 * `onAnswer` sends the answer of a team schedule card's buttons; without it the card only shows the answer.
 */
export function ChatShareCard({ model, compact = false, onAnswer }: { model: ChatShareCardModel; compact?: boolean; onAnswer?: ChatShareRsvpAnswer }) {
  if (model.collapsed) return <ChatShareCardLine model={model} />;
  return compact ? <ChatShareCardRow model={model} /> : <ChatShareCardFull model={model} onAnswer={onAnswer} />;
}

/** A photo that fails to load (deleted, network) is replaced by the sport glyph head. */
function useCardImage(model: ChatShareCardModel) {
  const [brokenUrl, setBrokenUrl] = useState<string | null>(null);
  const image = model.image !== null && model.image.url !== brokenUrl ? model.image : null;
  return { image, onError: () => setBrokenUrl(model.image?.url ?? null) };
}

function SportTile({ code, size, tile }: { code: string | null; size: number; tile: 'head' | 'thumb' }) {
  const accent = getSportAccent(code ?? '');
  return (
    <span className={`tm-chat-share-tile tm-chat-share-tile-${tile}`} style={{ background: accent.badgeBg, color: accent.badgeText }} aria-hidden="true">
      <SportGlyph code={code} size={size} />
    </span>
  );
}

function ChatShareCardFull({ model, onAnswer }: { model: ChatShareCardModel; onAnswer?: ChatShareRsvpAnswer }) {
  const titleId = useId();
  const { image, onError } = useCardImage(model);
  const sportName = model.sport?.label ?? null;
  const wide = image?.shape === 'wide' ? image : null;
  const hasStatus = model.chip !== null || model.viewer !== null || model.deadline !== null;
  return (
    <article className="tm-chat-share-card" aria-labelledby={titleId}>
      {wide ? (
        // eslint-disable-next-line @next/next/no-img-element -- keeps a plain <img>; only src is shrunk through optimizedImageSrc.
        <img className="tm-chat-share-card-media" src={optimizedImageSrc(wide.url, CARD_IMAGE_WIDTH)} alt="" loading="lazy" onError={onError} />
      ) : null}
      <div className={`tm-chat-share-card-head${wide ? ' tm-chat-share-card-head-over-media' : ''}`}>
        {wide ? null : model.kind === 'player_card' ? (
          // A person has no sport glyph: without a photo the avatar's own person icon stands in.
          <AvatarImage kind="user" imageUrl={image?.url ?? null} size={AVATAR_SIZE} />
        ) : image ? (
          <AvatarImage kind="team" imageUrl={image.url} size={AVATAR_SIZE} radius="var(--radius-control)" />
        ) : (
          <SportTile code={model.sport?.code ?? null} size={20} tile="head" />
        )}
        <span className="tm-chat-share-card-kind">{model.kindLabel}{sportName ? ` · ${sportName}` : ''}</span>
      </div>
      <div className="tm-chat-share-card-body">
        {hasStatus ? (
          <div className="tm-chat-share-card-status">
            {model.chip ? <StatusChip chip={model.chip} /> : null}
            {model.viewer ? <span className="tm-badge tm-badge-sm tm-badge-grey">{model.viewer}</span> : null}
            {model.deadline ? <span className="tm-chat-share-card-deadline">{model.deadline}</span> : null}
          </div>
        ) : null}
        <p id={titleId} className="tm-chat-share-card-title">{model.title}</p>
        {model.tags.length > 0 ? (
          <ul className="tm-chat-share-card-tags" aria-label="모집 조건">
            {model.tags.map((tag) => <li key={tag} className="tm-chat-share-card-tag">{tag}</li>)}
          </ul>
        ) : null}
        {model.quote ? <p className="tm-chat-share-card-quote">“{model.quote}”</p> : null}
        {model.facts.length > 0 ? (
          <ul className="tm-chat-share-card-facts">
            {model.facts.map((fact) => {
              const Icon = FACT_ICON[fact.icon];
              return (
                <li key={`${fact.icon}:${fact.text}`} className={`tm-chat-share-card-fact${fact.icon === 'score' ? ' tm-chat-share-card-fact-score' : ''}`}>
                  <Icon size={14} strokeWidth={2} aria-hidden="true" />
                  <span>{fact.text}</span>
                </li>
              );
            })}
          </ul>
        ) : null}
        {model.caption ? <p className="tm-chat-share-card-caption">{model.caption}</p> : null}
      </div>
      {model.rsvp ? <ChatShareRsvp rsvp={model.rsvp} title={model.title} onAnswer={onAnswer} /> : null}
      {model.href ? (
        <div className="tm-chat-share-card-action">
          {/* The link's ::after covers the whole card; this is the card's only focus stop. */}
          <Link className="tm-btn tm-btn-md tm-btn-outline tm-btn-block tm-chat-share-card-link" href={model.href} aria-label={model.linkLabel}>
            {model.cta}
          </Link>
        </div>
      ) : null}
    </article>
  );
}

/**
 * 참석 · 미정 · 불참. Sits above the card's stretched link, so a tap on a button answers instead of opening the schedule.
 * The buttons stay live while an answer is on its way: `onAnswer` keeps the last tap, and the tapped button shows a spinner.
 */
function ChatShareRsvp({ rsvp, title, onAnswer }: { rsvp: ChatShareRsvpModel; title: string; onAnswer?: ChatShareRsvpAnswer }) {
  const noteId = useId();
  const [pending, setPending] = useState<(typeof CHAT_SHARE_RSVP_CHOICES)[number] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Taps made meanwhile share one result; only the latest tap shows it.
  const latestTap = useRef(0);
  const answer = async (status: (typeof CHAT_SHARE_RSVP_CHOICES)[number]) => {
    if (!onAnswer || status === rsvp.selected) return;
    const tap = ++latestTap.current;
    setPending(status);
    setError(null);
    const message = await onAnswer(rsvp, status);
    if (latestTap.current !== tap) return;
    setPending(null);
    setError(message);
  };
  return (
    <div className="tm-chat-share-card-rsvp">
      {rsvp.open && onAnswer ? (
        <div className="tm-chat-share-card-rsvp-choices" role="group" aria-label={`${title} 참석 응답`} aria-describedby={noteId} aria-busy={pending !== null}>
          {CHAT_SHARE_RSVP_CHOICES.map((status) => {
            const selected = rsvp.selected === status;
            return (
              <button key={status} type="button" className="tm-chat-share-card-rsvp-choice" aria-pressed={selected} onClick={() => void answer(status)}>
                {pending === status
                  ? <span className="tm-spinner" aria-hidden="true" />
                  : selected ? <Check size={14} strokeWidth={2.6} aria-hidden="true" /> : null}
                {chatShareRsvpChoiceLabel(status)}
              </button>
            );
          })}
        </div>
      ) : null}
      <p id={noteId} className="tm-chat-share-card-rsvp-note">{pending === null ? rsvp.note : CHAT_SHARE_RSVP_PENDING_NOTE}</p>
      {error ? <p className="tm-chat-share-card-rsvp-error" role="alert">{error}</p> : null}
    </div>
  );
}

function ChatShareCardRow({ model }: { model: ChatShareCardModel }) {
  const { image, onError } = useCardImage(model);
  const content = (
    <>
      <span className="tm-chat-share-thumb">
        {model.kind === 'player_card' ? (
          <AvatarImage kind="user" imageUrl={image?.url ?? null} size={THUMB_SIZE} radius="var(--radius-control)" />
        ) : image ? (
          // eslint-disable-next-line @next/next/no-img-element -- keeps a plain <img>; only src is shrunk through optimizedImageSrc.
          <img className="tm-chat-share-thumb-img" src={optimizedImageSrc(image.url, THUMB_SIZE)} alt="" loading="lazy" onError={onError} />
        ) : (
          <SportTile code={model.sport?.code ?? null} size={28} tile="thumb" />
        )}
      </span>
      <span className="tm-chat-share-compact-text">
        <span className="tm-chat-share-card-kind">{model.kindLabel}</span>
        <span className="tm-chat-share-compact-title">{model.title}</span>
        {model.summary ? <span className="tm-chat-share-compact-meta">{model.summary}</span> : null}
        {model.chip || model.deadline ? (
          <span className="tm-chat-share-card-status">
            {model.chip ? <StatusChip chip={model.chip} /> : null}
            {model.deadline ? <span className="tm-chat-share-card-deadline">{model.deadline}</span> : null}
          </span>
        ) : null}
      </span>
      {model.href ? <ChevronRightIcon size={16} strokeWidth={2.2} aria-hidden="true" className="tm-chat-share-chevron" /> : <span />}
    </>
  );
  return model.href ? (
    <Link className="tm-chat-share-compact" href={model.href}>{content}</Link>
  ) : (
    <div className="tm-chat-share-compact">{content}</div>
  );
}

function ChatShareCardLine({ model }: { model: ChatShareCardModel }) {
  const line = model.collapsed;
  if (!line) return null;
  const Icon = LINE_ICON[line.state];
  const content: ReactNode = (
    <>
      <Icon size={16} strokeWidth={2.2} aria-hidden="true" />
      <span className="tm-chat-share-line-text">
        <b>{line.lead}</b>{line.title ? ` · ${line.title}` : ''}
      </span>
      {model.href ? <ChevronRightIcon size={16} strokeWidth={2.2} aria-hidden="true" className="tm-chat-share-chevron" /> : <span />}
    </>
  );
  return model.href ? (
    <Link className="tm-chat-share-line" href={model.href}>{content}</Link>
  ) : (
    <div className="tm-chat-share-line">{content}</div>
  );
}
