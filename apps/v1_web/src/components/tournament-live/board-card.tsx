'use client';

import { QueryClientContext } from '@tanstack/react-query';
import { Check, Eye, Pencil, Play, UserPlus } from 'lucide-react';
import { memo, useContext, type ReactNode } from 'react';
import { ScopedLink as Link } from '@/components/providers/navigation-scope';
import { BoardCardStateBadge } from '@/components/tournament-ops/badges';
import { prefetchFixtureOperateConsole } from '@/hooks/use-v1-game-operations';
import { formatPenaltyShootout, readGameResultScore } from '@/lib/game-result-score';
import { resultsHref } from '@/lib/tournament-live-routes';
import { BoardCardMenu } from './board-card-menu';
import type { BoardCard, CardAction, CardActionKind, CardState } from './ops-board-model';

const CARD_SURFACE: Record<CardState, string> = {
  live: 'border-[var(--blue500)] bg-[var(--card-surface)] ring-1 ring-[var(--blue500)]/15',
  'result-pending': 'border-[var(--orange500)] bg-[var(--card-surface)]',
  'result-done': 'border-[var(--list-row-border)] bg-[var(--card-surface)]',
  'result-void': 'border-[var(--tint-red-border)] bg-[var(--card-surface)]',
  scheduled: 'border-[var(--list-row-border)] bg-[var(--card-surface)]',
  cancelled: 'border-[var(--list-row-border)] bg-[var(--card-surface)] opacity-75',
};

const ACTION_ICON: Record<CardActionKind, ReactNode> = {
  console: <Play size={14} aria-hidden="true" />,
  'confirm-result': <Check size={14} aria-hidden="true" />,
  'fix-result': <Pencil size={14} aria-hidden="true" />,
  'view-result': <Eye size={14} aria-hidden="true" />,
  'assign-staff': <UserPlus size={14} aria-hidden="true" />,
};

const ACTION_TONE: Record<CardAction['emphasis'], string> = {
  primary: 'bg-[var(--button-fill-primary)] text-[var(--button-text-primary)] hover:bg-[var(--button-fill-primary-hover)]',
  secondary: 'border border-[var(--border)] bg-[var(--card-surface)] text-[var(--text-strong)] hover:bg-[var(--surface-soft)]',
  warning: 'bg-[var(--orange50)] text-[var(--orange700)] hover:bg-[var(--tint-orange)]',
};

function actionHref(action: CardAction, card: BoardCard, liveBase: string, consoleQuery: string): string {
  switch (action.kind) {
    case 'console':
      return `${liveBase}/fixtures/${encodeURIComponent(card.fixtureId)}/operate${consoleQuery}`;
    case 'confirm-result':
    case 'fix-result':
    case 'view-result':
      return resultsHref(liveBase, card.fixtureId);
    case 'assign-staff':
      return `${liveBase}/staff`;
  }
}

function footerText(card: BoardCard): string {
  if (card.staffMissing) return '구장 담당자가 없어요';
  if (card.isFieldNext) return card.fieldName === null ? '다음 경기' : `${card.fieldName} 다음 경기`;
  return card.subtitle;
}

interface CardActionLinkProps {
  card: BoardCard;
  action: CardAction;
  liveBase: string;
  consoleQuery: string;
}

/** 카드·목록 행이 쓰는 할 일 버튼 하나. 이름에 경기 제목을 붙여 같은 문구끼리 구분한다. */
export function CardActionLink({ card, action, liveBase, consoleQuery, compact = false }: CardActionLinkProps & { compact?: boolean }) {
  const queryClient = useContext(QueryClientContext);
  const isQuietCard = card.state === 'result-done' || card.state === 'cancelled';
  const toneClass = isQuietCard
    ? 'border border-[var(--list-row-border)] bg-[var(--card-surface)] text-[var(--text-body)] hover:bg-[var(--surface-soft)] hover:text-[var(--text-strong)]'
    : ACTION_TONE[action.emphasis];
  const prefetchConsole =
    action.kind === 'console' && queryClient
      ? () =>
          prefetchFixtureOperateConsole(
            queryClient,
            card.item.tournamentId,
            card.fixtureId,
            card.item.gameId,
          )
      : undefined;
  return (
    <Link
      href={actionHref(action, card, liveBase, consoleQuery)}
      aria-label={`${card.title} ${action.label}`}
      onMouseEnter={prefetchConsole}
      onFocus={prefetchConsole}
      className={`${compact ? 'tm-tap-44 min-h-[36px] px-2.5' : 'tm-tap-44 min-h-9 md:min-h-8 md:h-8 px-2.5'} inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg text-[length:var(--font-size-caption)] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2 ${toneClass}`}
    >
      {ACTION_ICON[action.kind]}
      {action.label}
    </Link>
  );
}

interface BoardCardViewProps {
  card: BoardCard;
  liveBase: string;
  consoleQuery: string;
  /** 구장 열이 없는 목록에서 카드가 구장 이름을 직접 알린다. */
  showField?: boolean;
  /** 'calendar': 구글 캘린더형 시간 슬롯 내부 카드, 'dock': 우측 시간 미정 사이드 독 카드, 'list': 일반 목록/모바일 카드 */
  variant?: 'calendar' | 'list' | 'dock';
  onOpenInfo: (card: BoardCard) => void;
  /** 있으면 카드에 「⋯」 메뉴를 둔다. 시간·구장을 저장할 수 있는 사람에게만 넘긴다. */
  onEditFixtureTime?: (card: BoardCard) => void;
}

/** 경기 한 장 — 상태 배지와 할 일 하나. 나머지는 제목을 눌러 여는 경기 정보에서 한다. */
export const BoardCardView = memo(function BoardCardView({ card, liveBase, consoleQuery, showField = false, variant = 'list', onOpenInfo, onEditFixtureTime }: BoardCardViewProps) {
  const { item, action } = card;
  const score = item.currentRevisionState === 'OFFICIAL' ? readGameResultScore(item.currentScore) : null;
  const topLine = [
    card.timeLabel ?? '시간 미정',
    typeof item.fixtureNumber === 'number' ? `${item.fixtureNumber}번 경기` : null,
    showField ? (card.fieldName ?? '구장 미정') : null,
  ]
    .filter((part): part is string => part !== null)
    .join(' · ');
  const text = footerText(card);
  const badge = <BoardCardStateBadge state={card.state} />;

  if (variant === 'calendar' || variant === 'dock') {
    const isCalendar = variant === 'calendar';
    return (
      <article
        aria-label={card.title}
        className={`flex flex-col gap-1 rounded-xl border transition-colors ${
          isCalendar
            ? 'h-full min-h-[102px] justify-between px-2 py-1.5 hover:border-[var(--border-strong)]'
            : 'px-2.5 py-2 hover:border-[var(--blue500)]/50'
        } ${CARD_SURFACE[card.state]}`}
      >
        <div className={`flex min-w-0 items-start justify-between ${isCalendar ? 'gap-1' : 'gap-1.5'}`}>
          <button
            type="button"
            aria-label={`${card.title} 경기 정보`}
            onClick={() => onOpenInfo(card)}
            className="min-w-0 flex-1 rounded-md text-left focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-1"
          >
            <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
              <span className="shrink-0">{badge}</span>
              <span className="truncate text-[length:var(--font-size-micro)] font-medium tabular-nums text-[var(--text-muted)]">
                {topLine}
              </span>
            </span>
            <span className="mt-1 flex min-w-0 items-start gap-1.5">
              <span className="min-w-0 flex-1 line-clamp-2 break-keep text-[length:var(--font-size-caption)] sm:text-[length:var(--font-size-label)] font-bold leading-snug text-[var(--text-strong)]">
                {card.title}
              </span>
              {score ? (
                <span className="inline-flex shrink-0 items-center rounded-md border border-[var(--list-row-border)] bg-[var(--card-surface)] px-1.5 py-0.5 text-[length:var(--font-size-caption)] font-bold tabular-nums text-[var(--text-strong)]">
                  {score.home} : {score.away}
                  {score.penalties ? (
                    <span className="ml-1 text-[length:var(--font-size-micro)] font-normal text-[var(--text-muted)]">
                      {formatPenaltyShootout(score.penalties)}
                    </span>
                  ) : null}
                </span>
              ) : null}
            </span>
          </button>
          {onEditFixtureTime ? <BoardCardMenu card={card} onEditFixtureTime={onEditFixtureTime} /> : null}
        </div>
        {(action !== null || text !== '') ? (
          <div className="flex min-w-0 items-center justify-between gap-1.5">
            {text ? (
              <span
                className={`min-w-0 truncate text-[length:var(--font-size-micro)] leading-snug ${
                  card.staffMissing
                    ? 'rounded-md bg-[var(--tint-orange)] px-1.5 py-0.5 font-semibold text-[var(--orange700)]'
                    : 'text-[var(--text-muted)]'
                }`}
                title={text}
              >
                {text}
              </span>
            ) : (
              <span />
            )}
            {action ? <CardActionLink card={card} action={action} liveBase={liveBase} consoleQuery={consoleQuery} compact /> : null}
          </div>
        ) : null}
      </article>
    );
  }

  return (
    <article
      aria-label={card.title}
      className={`@container rounded-xl border px-3 py-2 ${CARD_SURFACE[card.state]}`}
    >
      <div className="flex flex-col gap-1.5 @lg:flex-row @lg:items-center @lg:justify-between @lg:gap-3">
        {/* ── Main: State badge + match meta/title/score + context pill ─── */}
        <div className="flex min-w-0 flex-1 items-start gap-2 @lg:items-center @lg:gap-2.5">
          <div className="shrink-0 pt-0.5 @lg:pt-0">{badge}</div>
          <button
            type="button"
            aria-label={`${card.title} 경기 정보`}
            onClick={() => onOpenInfo(card)}
            className="flex min-w-0 flex-1 flex-col gap-0.5 rounded-lg text-left @lg:flex-row @lg:items-center @lg:gap-2.5 focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
          >
            <span className="shrink-0 text-[length:var(--font-size-micro)] font-medium tabular-nums text-[var(--text-muted)]">
              {topLine}
            </span>
            <span className="flex min-w-0 items-baseline justify-between gap-2 @lg:flex-1 @lg:justify-start">
              <span className="min-w-0 break-keep break-words text-[length:var(--font-size-body-sm)] font-semibold text-[var(--text-strong)]">
                {card.title}
              </span>
              {score ? (
                <span className="shrink-0 text-[length:var(--font-size-body-sm)] font-bold tabular-nums text-[var(--text-strong)]">
                  {score.home} : {score.away}
                  {score.penalties ? (
                    <span className="ml-1 text-[length:var(--font-size-micro)] font-normal text-[var(--text-muted)]">
                      {formatPenaltyShootout(score.penalties)}
                    </span>
                  ) : null}
                </span>
              ) : null}
            </span>
            {text ? (
              <span
                className={`inline-flex w-fit max-w-full shrink-0 items-center truncate rounded-md px-1.5 py-0.5 text-[length:var(--font-size-micro)] @lg:ml-auto ${
                  card.staffMissing
                    ? 'bg-[var(--tint-orange)] font-semibold text-[var(--orange700)]'
                    : 'text-[var(--text-muted)]'
                }`}
                title={text}
              >
                {text}
              </span>
            ) : null}
          </button>
        </div>

        {/* ── Trailing actions (action link + overflow menu, single row on desktop) */}
        {(action !== null || onEditFixtureTime !== undefined) ? (
          <div
            className={`flex shrink-0 items-center justify-end gap-1.5 @lg:border-t-0 @lg:pt-0 ${
              action ? 'border-t border-[var(--border)]/60 pt-1.5' : ''
            }`}
          >
            {action ? <CardActionLink card={card} action={action} liveBase={liveBase} consoleQuery={consoleQuery} /> : null}
            {onEditFixtureTime ? <BoardCardMenu card={card} onEditFixtureTime={onEditFixtureTime} /> : null}
          </div>
        ) : null}
      </div>
    </article>
  );
});
