'use client';

import Link from 'next/link';
import type { CSSProperties, FocusEvent, MouseEvent, PointerEvent, ReactNode } from 'react';
import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown, Bell, BellOff, Check, Download, FileText, LogOut, MoreHorizontal, Pin, Send, Settings } from 'lucide-react';
import { ActionSheet } from '@/components/v1-ui/action-sheet';
import { useShellOverride } from '@/components/v1-ui/shell-override';
import { AppBackLink } from '@/components/v1-ui/app-back-link';
import { useTopmostEscape } from '@/components/v1-ui/use-topmost-escape';
import { EmptyState, ErrorState } from '@/components/v1-ui/primitives';
import { PageSkeleton } from '@/components/v1-ui/page-skeleton';
import { ChatIcon, ChevronLeftIcon, ChevronRightIcon, PlusIcon } from '@/components/v1-ui/icons';
import { optimizedCssUrl, optimizedImageSrc } from '@/lib/assets';
import { gaClick, trackControl } from '@/lib/click-analytics';
import { closeOverlayThenNavigate } from '@/lib/overlay-history';
import { formatChatDate, formatChatTime, shouldShowChatDate } from './chat-message-time';
import { CHAT_MESSAGE_COUNTER_FROM, CHAT_MESSAGE_MAX_LENGTH, chatMessageLength } from './chat-message-limit';
import { ChatImageViewer, ChatPlusPanel, ChatSharePicker, UNAVAILABLE_PHOTO_TEXT } from './chat-plus-panel';
import { ChatShareCard } from './chat-share-card';
import { ChatTextWithLinks } from './chat-text-with-links';
import { NotificationDetailSheet } from './notification-detail-sheet';
import { NotificationTypeIcon, notificationTypeLabel, notificationVisualType } from './notification-visual';
import type { ChatListViewModel, ChatOlderHistoryModel, ChatRoomModel, ChatRoomViewModel, NotificationModel, NotificationsViewModel } from './community.types';
import { useChatThreadScroll } from './use-chat-thread-scroll';
import { useChatThreadVirtual } from './use-chat-thread-virtual';
import { useInfiniteScroll } from '@/hooks/use-infinite-scroll';
import { TeamContactStatusCard, contactStatusLabel } from './team-contact-status-card';

/** `.tm-chat-image` 의 200×200 과 `.tm-chat-avatar` 의 46×46(모바일 42) — globals.css 와 같아야 한다. */
const CHAT_IMAGE_SIZE = 200;
/** Cards from one sender within this window stack as small rows. */
const STACKED_CARD_WINDOW_MS = 5 * 60 * 1000;
const CHAT_AVATAR_SIZE = 46;

export function ChatListPageView({ model }: { model: ChatListViewModel }) {
  // 셸 승격(U34): title/activeTab/bottomNav/backHref/showNotifications 전부 정적이라
  // route-chrome/fragments/community.ts 테이블로 옮겼다 — 이 뷰엔 override가 필요 없다.
  return (
    <>
      <div className="tm-chat-mobile-pane tm-content-enter">
        <ChatListContent model={model} />
      </div>
      <ChatDesktopWorkspace listModel={model} />
    </>
  );
}

function ChatListContent({ model, selectedRoomId }: { model: ChatListViewModel; selectedRoomId?: string }) {
  const ended = model.endedContacts;
  const hasEndedRooms = Boolean(ended?.visible && ended.rooms.length > 0);
  // "종료된 컨택 보기" 가 켜져 있으면 목록이 (아직) 비어 있어도 빈 상태를 띄우지 않는다 — 보관 목록이
  // 로딩 중이거나 0건일 때 "아직 채팅방이 없어요" 가 잠깐 겹쳐 보이던 결함(#992 Copilot).
  const endedVisible = Boolean(ended?.visible);
  const endedMatches = model.endedMatches;
  const hasActiveRooms = model.pinnedRooms.length > 0 || model.rooms.length > 0;
  const hasRooms = hasActiveRooms || endedVisible || Boolean(endedMatches);

  return (
    // 방이 없을 때만 tm-list-empty — 목록이 있는 평소 레이아웃은 그대로 둔다.
    <div className={`tm-chat-list${!hasRooms ? ' tm-list-empty' : ''}`}>
          <div className="tm-sport-chip-row" role="group" aria-label="채팅 카테고리 필터">{model.categories.map((category) => <button key={category.label} className={`tm-chip ${category.active ? 'tm-chip-active' : ''}`} type="button" onClick={category.onSelect} aria-pressed={category.active} {...category.tracking}>{category.label}{category.count === undefined ? '' : ` ${roomCount(category.count, category.hasMore)}`}</button>)}</div>
          {ended ? (
            <div className="tm-chat-ended-toggle">
              <button
                type="button"
                className={`tm-btn tm-btn-sm ${ended.visible ? 'tm-btn-neutral' : 'tm-btn-ghost'}`}
                aria-pressed={ended.visible}
                onClick={ended.onToggle}
              >
                {ended.visible ? '종료된 컨택 숨기기' : '종료된 컨택 보기'}
              </button>
            </div>
          ) : null}
          {model.status === 'loading' ? <PageSkeleton variant="list" /> : null}
          {model.status === 'error' ? (
            <ErrorState
              title={model.emptyTitle ?? '채팅방을 불러오지 못했어요'}
              message={model.emptyBody ?? '잠시 후 다시 시도해 주세요.'}
              onRetry={model.onRetry}
              retryLabel="다시 불러오기"
            />
          ) : model.status !== 'loading' && !hasRooms ? (
            /* [P2 UX 라이팅] cta 능동형 표현 */
            <EmptyState
              fill
              illustration={{ name: 'chat-empty' }}
              title={model.emptyTitle ?? '아직 채팅방이 없어요'}
              sub={model.emptyBody ?? '매치에 참가하거나 팀에 가입하면 채팅방이 열려요.'}
              cta={model.emptyHref ? '매치 찾아보기' : undefined}
              /* window.location.href 는 전체 새로고침이라 앱 셸까지 다시 그린다 — 링크로 SPA 이동한다. */
              ctaHref={model.emptyHref}
              ctaTracking={gaClick('empty_cta')}
            />
          ) : null}
          {hasRooms ? (
            <>
              {/* (1) pinnedRooms가 있을 때만 '고정' 섹션 헤더를 노출한다.
                  pinnedRooms.length === 0이면 빈 "고정 0" 헤더가 불필요하게 렌더되므로 가드. */}
              {model.pinnedRooms.length > 0 ? (
                <ChatSection title={`고정 ${model.pinnedRooms.length}`}>
                  {model.pinnedRooms.map((room, index) => <ChatRoomRow key={room.id} room={room} selected={room.id === selectedRoomId} section="pinned" position={index + 1} />)}
                </ChatSection>
              ) : null}
              {model.rooms.length > 0 || !(endedVisible || endedMatches) ? (
                <ChatSection title={`채팅방 ${roomCount(model.rooms.length, model.hasMoreRooms)}`}>
                  {model.rooms.map((room, index) => <ChatRoomRow key={room.id} room={room} selected={room.id === selectedRoomId} section="list" position={index + 1} />)}
                </ChatSection>
              ) : null}
              {model.loadMore ? <ChatLoadMore {...model.loadMore} /> : null}
              {hasEndedRooms ? (
                <ChatSection title={`종료된 컨택 ${ended!.rooms.length}`}>
                  {ended!.rooms.map((room, index) => <ChatRoomRow key={room.id} room={room} selected={room.id === selectedRoomId} section="ended" position={index + 1} />)}
                </ChatSection>
              ) : null}
            </>
          ) : null}
          {endedMatches && !hasActiveRooms ? (
            <div role="status" className="tm-chat-ended-matches-note">진행 중인 채팅방이 없어요.</div>
          ) : null}
          {endedMatches ? <ChatEndedMatches group={endedMatches} selectedRoomId={selectedRoomId} /> : null}
          {ended?.visible && ended.status === 'loading' ? (
            <section className="tm-chat-section" aria-label="종료된 컨택" aria-busy="true">
              <div className="tm-chat-section-label" aria-hidden="true">종료된 컨택</div>
              <ChatRoomRowsSkeleton />
            </section>
          ) : null}
          {ended?.visible && ended.status === 'error' ? (
              <ErrorState title="종료된 컨택을 불러오지 못했어요" message={ended.errorMessage ?? '잠시 후 다시 시도해 주세요.'} onRetry={ended.onRetry} retryLabel="다시 불러오기" />
          ) : null}
          {ended?.visible && ended.status === 'ready' && ended.rooms.length === 0 ? (
            <div role="status" className="tm-text-caption" style={{ color: 'var(--text-muted)', padding: '4px 16px' }}>종료된 컨택이 없어요.</div>
          ) : null}
    </div>
  );
}

/** 실패한 말풍선이 여럿일 때 어느 글인지 읽히도록 글머리를 이름에 싣는다. */
function failedMessageLabel(body: string): string {
  const letters = Array.from(body.replace(/\s+/g, ' ').trim());
  return `전송하지 못한 메시지: ${letters.slice(0, 20).join('')}${letters.length > 20 ? '…' : ''}`;
}

/** `listModel` 이 null 이면 방 목록이 화면에 없는 폭(폰)이다 — 서버 렌더·하이드레이션 전에 데스크톱 칸이 비어 보이지 않게 스켈레톤만 둔다. */
/**
 * The top row of the thread while older messages remain or failed, and the beginning notice once reached. The
 * button is one element across more/loading/error so keyboard focus survives the state changes; it is visible only
 * when focused until a failure makes it the retry.
 */
function ChatOlderHistoryRow({ older, sentinelRef, onStart }: { older: ChatOlderHistoryModel; sentinelRef: (node: HTMLDivElement | null) => void; onStart: () => void }) {
  const pressedRef = useRef(false);
  const leftFocusedRef = useRef(false);
  // React detaches the ref before removing the node, so this still sees whether the button held focus as it left.
  const buttonRef = useCallback((node: HTMLButtonElement | null) => {
    if (!node) return undefined;
    return () => { leftFocusedRef.current = node.ownerDocument.activeElement === node; };
  }, []);
  const status = older.status;
  useEffect(() => {
    // The button leaves at the beginning, also when the automatic load reached it while a keyboard user sat on it:
    // focus goes to the thread instead of the page, unless it already moved somewhere else.
    if (status !== 'start') return;
    const lost = pressedRef.current || leftFocusedRef.current;
    pressedRef.current = false;
    leftFocusedRef.current = false;
    const active = document.activeElement;
    if (lost && (!active || active === document.body)) onStart();
  }, [status, onStart]);
  if (status === 'start') {
    return (
      <div className="tm-chat-system-message">
        <span>{older.startNotice}</span>
      </div>
    );
  }
  const failed = status === 'error';
  return (
    <div className={`tm-chat-older-row${failed ? ' is-error' : ''}`}>
      {failed ? null : <div ref={sentinelRef} className="tm-chat-older-sentinel" aria-hidden="true" />}
      {failed ? <p role="alert" className="tm-text-caption tm-load-more-error">이전 대화를 불러오지 못했어요</p> : null}
      {status === 'loading' ? (
        <span className="tm-text-caption tm-chat-older-loading">
          <span className="tm-spinner" aria-hidden="true" />
          이전 대화를 불러오는 중이에요
        </span>
      ) : null}
      <button
        ref={buttonRef}
        type="button"
        className={`tm-btn tm-btn-md tm-btn-neutral${failed ? '' : ' tm-chat-older-skip'}`}
        aria-busy={status === 'loading' || undefined}
        onClick={() => {
          if (status === 'loading') return;
          pressedRef.current = true;
          older.onLoadOlder();
        }}
      >
        {failed ? '다시 불러오기' : '이전 대화 불러오기'}
      </button>
    </div>
  );
}

export function ChatRoomPageView({ model, listModel, roomId }: { model: ChatRoomViewModel; listModel: ChatListViewModel | null; roomId: string }) {
  /* [P2 마이크로인터랙션] 전송 완료 순간 체크 애니메이션 — sending true→false 전환 감지 */
  const prevSendingRef = useRef(model.sending);
  const threadRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const plusButtonRef = useRef<HTMLButtonElement>(null);
  const plusPanelId = useId();
  // The pressed button goes away (retry → sending, delete → no bubble), so focus must move, never to body.
  // Only restore lands in the composer: it hands the text there, and on phones focusing it raises the keyboard.
  // Retry and delete go to the next failed bubble's action, else the thread; a disabled composer is never a target.
  const failedAction = (kind: 'restore' | 'retry' | 'discard', action: ((id: string) => void) | undefined, id: string, button: HTMLElement) => {
    const thread = threadRef.current;
    const groups = thread ? [...thread.querySelectorAll('.tm-chat-failed-actions')] : [];
    const from = groups.findIndex((group) => group.contains(button));
    action?.(id);
    requestAnimationFrame(() => {
      const input = inputRef.current;
      if (kind === 'restore' && input && !input.disabled) {
        input.focus();
        return;
      }
      const remaining = threadRef.current ? [...threadRef.current.querySelectorAll('.tm-chat-failed-actions')] : [];
      const next = remaining.slice(Math.max(from, 0)).map((group) => group.querySelector<HTMLButtonElement>('button:not(:disabled)')).find(Boolean);
      (next ?? threadRef.current)?.focus();
    });
  };
  const [justSent, setJustSent] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  // 카카오톡식 + 패널(Task 181 A안)과 사진 전체 화면 보기.
  const [plusOpen, setPlusOpen] = useState(false);
  const [viewerUrl, setViewerUrl] = useState<string | null>(null);
  // Message id → the image URL that failed, so a new URL for the same message is tried again.
  const [failedImages, setFailedImages] = useState<Record<string, string>>({});
  const composerDisabled = model.status !== 'ready' || Boolean(model.inputLockedMessage);
  const plusDisabled = composerDisabled || !model.onPickImages;
  const draftLength = chatMessageLength(model.draft ?? '');
  const overLimit = draftLength > CHAT_MESSAGE_MAX_LENGTH;
  const counterId = useId();

  const older = model.status === 'ready' ? model.olderHistory : undefined;
  // The day each message belongs to, for the floating date while scrolling.
  let currentDay = '';
  const messageDays = model.messages.map((message, index) => {
    if (shouldShowChatDate(message.sentAt, model.messages[index - 1]?.sentAt)) currentDay = formatChatDate(message.sentAt);
    return currentDay;
  });
  // Many loaded messages render as a virtual list; set up before the scroll behaviour so it reads this render's rows.
  const { virtual, rows, items: virtualItems, totalSize, virtualizer, listRef, scrollVirtual } = useChatThreadVirtual({
    threadRef, messages: model.messages, days: messageDays,
  });
  // The list carries its first row's top margin so it collapses with the row above, as in the normal thread.
  const virtualListStart = rows[0]?.kind === 'date' ? ' starts-with-date' : model.messages[0]?.who === 'system' ? ' starts-with-system' : '';
  const scroll = useChatThreadScroll({ threadRef, messages: model.messages, status: model.status ?? 'ready', olderStatus: older?.status, virtual: scrollVirtual });
  // Older pages load about one screen before the top is reached; the keyboard path is the button in the same row.
  const olderSentinelRef = useInfiniteScroll({
    enabled: scroll.armed && older?.status === 'more',
    onReachEnd: () => older?.onLoadOlder(),
    rootMargin: '100% 0px 0px 0px',
    rootRef: threadRef,
  });
  // My own send always lands at the bottom, wherever I was reading.
  const followBottom = scroll.followBottom;
  const sendAndFollow = <A extends unknown[]>(action: ((...args: A) => void) | undefined) =>
    action ? (...args: A) => {
      followBottom();
      action(...args);
    } : undefined;
  // An empty draft sends nothing, so it moves nothing.
  // A refused send (empty or over the limit) stays where the viewer is reading.
  const onSend = model.onSend && model.draft?.trim() && !overLimit ? sendAndFollow(model.onSend) : model.onSend;
  const onPickImages = sendAndFollow(model.onPickImages);
  const onPickFile = sendAndFollow(model.onPickFile);
  const share = model.share ? { ...model.share, onPick: sendAndFollow(model.share.onPick) ?? model.share.onPick } : undefined;

  // 입력칸은 내용만큼 자란다(최대 높이는 CSS 가 막고 그 뒤로는 스크롤). 보내서 비면 한 줄로 돌아온다.
  useLayoutEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.style.height = 'auto';
    // 숨겨진 채로 재면 0 이 나온다 — 그때 0px 로 박으면 다시 보일 때 입력칸이 사라진다.
    if (input.scrollHeight > 0) input.style.height = `${input.scrollHeight}px`;
  }, [model.draft]);

  // 입력이 잠기면(컨택 종료 등) 열린 패널도 닫는다.
  useEffect(() => {
    if (plusDisabled) setPlusOpen(false);
  }, [plusDisabled]);

  useTopmostEscape({
    open: plusOpen,
    onEscape: () => {
      setPlusOpen(false);
      plusButtonRef.current?.focus();
    },
  });

  useEffect(() => {
    if (prevSendingRef.current && !model.sending && !model.sendError && !model.sendGated) {
      setJustSent(true);
      const t = window.setTimeout(() => setJustSent(false), 400);
      return () => window.clearTimeout(t);
    }
    prevSendingRef.current = model.sending;
    return undefined;
  }, [model.sending, model.sendError, model.sendGated]);

  // 텍스트는 서버가 받는 순간(말풍선이 확정될 때) 한 번씩 「전송 완료」를 띄운다.
  useEffect(() => {
    if (!model.sentSignal) return undefined;
    setJustSent(true);
    const t = window.setTimeout(() => setJustSent(false), 400);
    return () => window.clearTimeout(t);
  }, [model.sentSignal]);

  // 셸 승격(U34): 채팅방 제목은 fetch 의존(§1.9 "fetch된 제목" 유형) — 테이블(community.ts)엔
  // 로딩 중 기본값만 있고, 실제 값(model.title — room.data.title 또는 로딩 placeholder)은
  // 여기서 override로 밀어넣는다.
  // 차단 관리는 대화보다 먼저 보일 말이 아니라 방 ⋯ 메뉴에 둔다(F62).
  const onManageBlocked = model.onManageBlocked;
  const roomMenu = model.roomMenu;
  const closeMenu = () => {
    setMenuOpen(false);
    roomMenu?.onClose();
  };
  const roomMenuButton = onManageBlocked ? (
    <button type="button" className="tm-btn tm-btn-icon tm-btn-ghost" aria-label="채팅방 메뉴" aria-haspopup="dialog" onClick={() => setMenuOpen(true)}>
      <MoreHorizontal size={21} strokeWidth={2} aria-hidden="true" />
    </button>
  ) : undefined;
  // 제목이 비면(방을 못 불러옴) 셸 표의 기본 제목을 그대로 쓴다.
  useShellOverride({ title: model.title || undefined, topbarActions: roomMenuButton });

  /** The date line above a message (when its day starts) and the message itself. */
  const messageParts = (index: number) => {
    const message = model.messages[index];
    const prev = model.messages[index - 1];
    const next = model.messages[index + 1];
    const isFirstInGroup = !prev || prev.who !== message.who || prev.senderId !== message.senderId;
    const isLastInGroup = !next || next.who !== message.who || next.senderId !== message.senderId;
    // A date line below ends the block's spacing too (it collapses into the line's margin in normal flow; virtual rows do not collapse).
    const endsBlock = isLastInGroup || Boolean(next && shouldShowChatDate(next.sentAt, message.sentAt));
    const showDate = shouldShowChatDate(message.sentAt, model.messages[index - 1]?.sentAt);
    // A card sent right after the same sender's card is drawn as a small row, so a few cards in a row do not fill the
    // screen. A date line or a pause longer than STACKED_CARD_WINDOW_MS starts a fresh full card.
    const stackedAfterCard = !isFirstInGroup && !showDate && Boolean(prev?.share)
      && Date.parse(message.sentAt) - Date.parse(prev.sentAt) <= STACKED_CARD_WINDOW_MS;
    const dateLabel = showDate ? formatChatDate(message.sentAt) : '';
    const day = messageDays[index];
    const timeLabel = formatChatTime(message.sentAt);
    const nextTimeLabel = next ? formatChatTime(next.sentAt) : '';
    const showTime = Boolean(timeLabel) && (isLastInGroup || nextTimeLabel !== timeLabel);
    const bubbleClass = (head: boolean, extra = '') => `tm-chat-bubble tm-chat-bubble-${message.who} ${head ? 'tm-chat-bubble-head' : 'tm-chat-bubble-grouped'}${message.delivery ? ` tm-chat-bubble-${message.delivery}` : ''}${extra}`;
    // A text message whose address became a card: the text bubble (unless the text is only the address) with the card under it.
    const linkCard = !message.kind && message.share ? message.share : null;
    const imageFailed = message.kind === 'image' && Boolean(message.imageUrl) && failedImages[message.id] === message.imageUrl;

    return {
      divider: dateLabel ? (
        <div className="tm-chat-date-divider" role="separator" aria-label={dateLabel}>
          <span>{dateLabel}</span>
        </div>
      ) : null,
      body: message.who === 'system' ? (
        <div className="tm-chat-system-message" data-chat-item={message.id} data-chat-date={day}>
          <span>{message.body}</span>
        </div>
      ) : (
        <div className={`tm-chat-message-group ${endsBlock ? 'tm-chat-message-group-end' : 'tm-chat-message-group-mid'}`} data-chat-item={message.id} data-chat-date={day}>
          {message.who === 'other' && isFirstInGroup ? <div className="tm-text-micro tm-chat-sender-label">{message.label}</div> : null}
          <div className={`tm-chat-message-row tm-chat-message-row-${message.who} tm-chat-message-line tm-chat-message-line-${message.who}`}>
            {message.delivery === 'sending' ? (
              <div className="tm-chat-message-meta">
                <span className="tm-chat-delivery-state">보내는 중</span>
              </div>
            ) : message.who === 'me' && !message.delivery && (message.unreadCount || showTime) ? (
              <div className="tm-chat-message-meta">
                {message.unreadCount ? <span className="tm-chat-read-count">{message.unreadCount}</span> : null}
                {showTime ? <time dateTime={message.sentAt}>{timeLabel}</time> : null}
              </div>
            ) : null}
            {linkCard ? (
              <div className={`tm-chat-bubble-stack tm-chat-bubble-stack-${message.who}`}>
                {message.textIsAddress ? null : (
                  <div className={bubbleClass(isFirstInGroup)}>
                    <div className="tm-text-body"><ChatTextWithLinks text={message.body} /></div>
                  </div>
                )}
                <div className={bubbleClass(isFirstInGroup && Boolean(message.textIsAddress), ' tm-chat-bubble-share tm-chat-bubble-card')}>
                  <ChatShareCard model={linkCard} compact={stackedAfterCard} onAnswer={model.onShareRsvp} />
                </div>
              </div>
            ) : (
            <div className={bubbleClass(isFirstInGroup, `${message.kind === 'image' && message.imageUrl && !imageFailed ? ' tm-chat-bubble-image' : ''}${message.kind === 'share' && message.share ? ' tm-chat-bubble-share tm-chat-bubble-card' : ''}${message.kind === 'file' && message.file ? ' tm-chat-bubble-share' : ''}`)}>
              {message.kind === 'file' && message.file ? (
                // 참여자 인증 경로로 내려받는다(서버가 attachment 로 보낸다). 공개 URL 은 없다.
                <a className="tm-chat-file-card" href={message.file.href} download={message.file.name} aria-label={`${message.file.name} 파일 받기, ${message.file.sizeLabel}`}>
                  <span className="tm-chat-file-card-icon" aria-hidden="true"><FileText size={20} strokeWidth={2} /></span>
                  <span className="tm-chat-file-card-text">
                    <span className="tm-text-body tm-chat-file-card-name">{message.file.name}</span>
                    <span className="tm-text-caption">{message.file.sizeLabel}</span>
                  </span>
                  <Download size={18} strokeWidth={2.2} aria-hidden="true" className="tm-chat-file-card-download" />
                </a>
              ) : message.kind === 'share' && message.share ? (
                <ChatShareCard model={message.share} compact={stackedAfterCard} onAnswer={model.onShareRsvp} />
              ) : imageFailed ? (
                <div className="tm-text-body">{UNAVAILABLE_PHOTO_TEXT}</div>
              ) : message.kind === 'image' && message.imageUrl ? (
                <button type="button" className="tm-chat-image-button" aria-label="사진 크게 보기" onClick={() => setViewerUrl(message.imageUrl ?? null)}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- <img> 를 유지하고 src 만 optimizedImageSrc 로 줄여 받는다. */}
                  <img src={optimizedImageSrc(message.imageUrl, CHAT_IMAGE_SIZE)} alt="" className="tm-chat-image" loading="lazy" onError={() => setFailedImages((failed) => ({ ...failed, [message.id]: message.imageUrl ?? '' }))} />
                </button>
      ) : (
                <div className="tm-text-body"><ChatTextWithLinks text={message.body} /></div>
              )}
            </div>
            )}
            {message.who === 'other' && showTime ? <time className="tm-chat-message-time" dateTime={message.sentAt}>{timeLabel}</time> : null}
            {message.who === 'other' && model.onMessageSafety ? <button type="button" className="tm-btn tm-btn-icon tm-btn-ghost shrink-0" style={{ minWidth: 44, minHeight: 44 }} aria-label={`${message.label} 메시지 신고·차단`} onClick={() => model.onMessageSafety?.({ id: message.id, label: message.label })}>⋯</button> : null}
          </div>
          {message.delivery === 'failed' ? (
            <div className="tm-chat-failed-actions" role="group" aria-label={failedMessageLabel(message.body)}>
              <span className="tm-text-caption tm-chat-failed-label">전송 실패</span>
              {message.retryable === false ? (
                <button type="button" className="tm-btn tm-btn-sm tm-btn-ghost" onClick={(event) => failedAction('restore', model.onRestoreMessage, message.id, event.currentTarget)}>고쳐서 다시 보내기</button>
      ) : (
                <button type="button" className="tm-btn tm-btn-sm tm-btn-ghost" onClick={(event) => failedAction('retry', model.onRetryMessage, message.id, event.currentTarget)}>다시 보내기</button>
              )}
              <button type="button" className="tm-btn tm-btn-sm tm-btn-ghost" onClick={(event) => failedAction('discard', model.onDiscardMessage, message.id, event.currentTarget)}>삭제</button>
            </div>
          ) : null}
        </div>
      ),
    };
  };

  return (
    <>
      <div className="tm-chat-desktop-workspace tm-content-enter">
        <aside className="tm-chat-desktop-list-pane" aria-label="채팅방 목록">
          <div className="tm-chat-desktop-pane-head">
            <h1 className="tm-text-heading">채팅</h1>
          </div>
          {listModel ? <ChatListContent model={listModel} selectedRoomId={roomId} /> : <PageSkeleton variant="list" />}
        </aside>
        <section className="tm-chat-desktop-thread-pane" aria-label={model.title ? `${model.title} 채팅방` : '채팅방'}>
      {/*
       * Desktop page head: back link + room title.
       * The mobile .tm-topbar (rendered inside AppChrome) is hidden on desktop,
       * so we need this in-content header to preserve navigation.
       * display:contents on mobile → no layout impact; block flex on desktop.
       */}
      <div className="tm-chat-room-desktop-head tm-show-desktop">
        <AppBackLink className="tm-desktop-back" fallbackHref="/chat">
          <ChevronLeftIcon size={22} strokeWidth={2.2} />
        </AppBackLink>
        <div className="tm-chat-room-head-title">
          {model.title ? (
            <h2 className="tm-text-heading">{model.title}</h2>
          ) : model.status === 'loading' ? (
            <div className="tm-skeleton" aria-hidden="true" style={{ width: 160, height: 24, borderRadius: 'var(--radius-chip)' }} />
          ) : (
            <h2 className="tm-text-heading">채팅방</h2>
          )}
          {model.context.title ? (
            <div className="tm-chat-room-head-sub">
              <span className="tm-chat-room-head-chip">{model.context.typeLabel}</span>
              {model.context.linkLabel ? (
                <Link className="tm-chat-room-head-link" href={model.context.href}>
                  {model.context.linkLabel}
                  <ChevronRightIcon size={14} strokeWidth={2.2} />
                </Link>
              ) : null}
            </div>
          ) : null}
        </div>
        {roomMenuButton ? <div className="ml-auto">{roomMenuButton}</div> : null}
      </div>
      <div className="tm-chat-room">
        {model.teamContact || model.context.title ? (
        <div className={`tm-chat-context${model.teamContact ? '' : ' tm-hide-desktop'}`}>
          {model.teamContact ? (
            <TeamContactStatusCard contact={model.teamContact} />
          ) : model.context.title ? (
            <Link className="tm-card tm-chat-context-card" href={model.context.href}>
              <div className="tm-chat-context-icon"><ChatIcon size={20} strokeWidth={2} /></div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="tm-text-body-lg tm-chat-context-title">{model.context.title}</div>
                <div className="tm-text-caption" style={{ marginTop: 3 }}>{model.context.sub}</div>
              </div>
              <ChevronRightIcon size={18} stroke="var(--text-caption)" />
            </Link>
          ) : null}
        </div>
        ) : model.status === 'loading' ? (
          // Holds the context card's place so the thread does not jump when the room arrives.
          model.loadingContact ? <ChatContactCardSkeleton withActions={model.loadingContact.withActions} /> : <ChatContextCardSkeleton />
        ) : null}
        <div className="tm-chat-thread-frame">
        <div
          ref={threadRef}
          role="region"
          aria-label="대화 내용"
          tabIndex={-1}
          className={`tm-chat-thread${model.status !== 'loading' && model.messages.length === 0 ? ' tm-list-empty' : ''}`}
        >
          {older ? <ChatOlderHistoryRow older={older} sentinelRef={olderSentinelRef} onStart={() => threadRef.current?.focus()} /> : null}
          {model.status === 'loading' ? <ChatThreadSkeleton /> : null}
          {model.status === 'error' ? (
            <ErrorState
              title={model.emptyTitle ?? '메시지를 불러오지 못했어요'}
              message={model.emptyBody ?? '잠시 후 다시 시도해 주세요.'}
              onRetry={model.onRetry}
              retryLabel="다시 불러오기"
              back={model.errorBack}
            />
          ) : model.status !== 'loading' && model.messages.length === 0 ? (
            /* [P2 UX 라이팅] 능동형 */
            <EmptyState
              fill
              illustration={{ name: 'chat-empty' }}
              title={model.emptyTitle ?? '아직 메시지가 없어요'}
              sub={model.emptyBody ?? '먼저 인사를 건네 대화를 시작해요.'}
            />
          ) : null}
          {virtual ? (
            <div ref={listRef} className={`tm-chat-virtual-list${virtualListStart}`} style={{ height: totalSize }}>
              {virtualItems.map((item) => {
                const row = rows[item.index];
                const parts = messageParts(row.message);
                return (
                  <div
                    key={item.key}
                    ref={virtualizer.measureElement}
                    data-index={item.index}
                    className={`tm-chat-virtual-row${item.index === 0 ? ' is-first' : ''}`}
                    style={{ transform: `translateY(${item.start - virtualizer.options.scrollMargin}px)` }}
                  >
                    {row.kind === 'date' ? parts.divider : parts.body}
                  </div>
                );
              })}
            </div>
          ) : model.messages.map((message, index) => {
            const parts = messageParts(index);
            return <Fragment key={message.id}>{parts.divider}{parts.body}</Fragment>;
          })}
        </div>
        {scroll.dateChip ? (
          <div className={`tm-chat-date-chip${scroll.dateChip.visible ? ' is-visible' : ''}`} aria-hidden="true">
            <span>{scroll.dateChip.label}</span>
          </div>
        ) : null}
        {scroll.awayFromBottom && model.status === 'ready' ? (
          <button
            type="button"
            className={scroll.newCount > 0 ? 'tm-btn tm-btn-md tm-btn-primary tm-chat-jump' : 'tm-btn tm-btn-icon tm-chat-jump tm-chat-jump-round'}
            aria-label={scroll.newCount > 0 ? undefined : '맨 아래로'}
            onClick={(event) => {
              scroll.jumpToBottom();
              // Keyboard activation (detail 0) continues in the composer; a tap does not raise the phone keyboard.
              if (event.detail !== 0) return;
              const input = inputRef.current;
              (input && !input.disabled ? input : threadRef.current)?.focus();
            }}
          >
            <ArrowDown size={18} strokeWidth={2.2} aria-hidden="true" />
            {scroll.newCount > 0 ? `새 메시지 ${scroll.newCount}개` : null}
          </button>
        ) : null}
        <div className="sr-only" role="status">{scroll.announcement}</div>
        </div>
        {model.sendError ? <div className="tm-text-caption" role="status" style={{ textAlign: 'center', color: 'var(--orange700)', padding: '4px 16px' }}>{model.sendError}</div> : null}
        {model.sendingImages ? <div className="tm-text-caption" role="status" style={{ textAlign: 'center', color: 'var(--text-muted)', padding: '4px 16px' }}>사진을 보내는 중이에요…</div> : null}
        {model.sendingFile ? <div className="tm-text-caption" role="status" style={{ textAlign: 'center', color: 'var(--text-muted)', padding: '4px 16px' }}>파일을 보내는 중이에요…</div> : null}
        {model.imageNotice ? <div className="tm-text-caption" role="status" style={{ textAlign: 'center', color: 'var(--orange700)', padding: '4px 16px' }}>{model.imageNotice}</div> : null}
        {!model.readOnlyNotice && draftLength >= CHAT_MESSAGE_COUNTER_FROM ? (
          <div id={counterId} className="tm-text-caption" role="status" style={{ textAlign: 'center', color: overLimit ? 'var(--orange700)' : 'var(--text-muted)', padding: '4px 16px' }}>
            {overLimit
              ? `${draftLength - CHAT_MESSAGE_MAX_LENGTH}자 넘었어요. 글을 줄이면 보낼 수 있어요.`
              : `남은 ${CHAT_MESSAGE_MAX_LENGTH - draftLength}자`}
          </div>
        ) : null}
        {/* [P2 마이크로인터랙션] justSent: Send → Check 아이콘 + tm-complete-check 애니메이션 (0.4s) */}
        {model.readOnlyNotice ? (
          <p className="tm-chat-readonly-notice tm-text-label" role="note">{model.readOnlyNotice}</p>
        ) : (
        <div className={`tm-chat-inputbar${plusOpen ? ' is-panel-open' : ''}`}>
          {/* + ↔ × — 카카오톡처럼 입력창 아래 패널을 여닫는다. */}
          <button
            ref={plusButtonRef}
            className={`tm-btn tm-btn-icon tm-btn-neutral tm-chat-plus-toggle${plusOpen ? ' is-open' : ''}`}
            type="button"
            aria-label={plusOpen ? '보내기 메뉴 닫기' : '보내기 메뉴 열기'}
            aria-expanded={plusOpen}
            aria-controls={plusPanelId}
            disabled={plusDisabled}
            onClick={() => setPlusOpen((open) => !open)}
          >
            <PlusIcon size={20} strokeWidth={2.2} />
          </button>
          <textarea
            ref={inputRef}
            rows={1}
            className="tm-chat-input-placeholder tm-create-native-input"
            value={model.draft ?? ''}
            onChange={(event) => model.onDraftChange?.(event.target.value)}
            placeholder={model.inputLockedMessage ?? '메시지 입력'}
            aria-label="메시지 입력"
            aria-describedby={draftLength >= CHAT_MESSAGE_COUNTER_FROM ? counterId : undefined}
            disabled={model.status !== 'ready' || Boolean(model.inputLockedMessage)}
            onKeyDown={(event) => {
              // Enter 전송 · Shift+Enter 줄바꿈(카카오톡 PC 와 같다). 한글 조합 중 Enter(isComposing,
              // Safari 는 조합 직후 keyCode 229)는 글자 확정이라 보내지 않는다 — 보내면 마지막 글자가
              // 입력칸에 남거나 두 번 전송된다. 빈 내용·전송 중 차단은 onSend 가 한다.
              if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || event.keyCode === 229) return;
              // 터치 기기(모바일 웹·앱)는 키보드에 Shift 가 없어 Enter 가 유일한 줄바꿈이다 — 카카오톡
              // 모바일처럼 Enter 는 줄바꿈, 전송은 버튼으로 한다.
              if (window.matchMedia?.('(pointer: coarse)').matches) return;
              event.preventDefault();
              onSend?.();
            }}
          />
          <button
            className="tm-btn tm-btn-icon tm-btn-primary"
            type="button"
            aria-label={justSent ? '전송 완료' : '전송'}
            aria-busy={model.sending}
            disabled={!model.onSend || model.sending || model.status !== 'ready' || Boolean(model.inputLockedMessage) || !model.draft?.trim() || overLimit}
            onClick={onSend}
            {...gaClick('chat_send')}
          >
            {model.sending ? '...' : justSent ? (
              <span className="tm-complete-check" aria-hidden="true"><Check size={20} strokeWidth={2.5} /></span>
            ) : (
              <Send size={20} strokeWidth={2.2} />
            )}
          </button>
        </div>
        )}
        {plusOpen && !model.readOnlyNotice && model.onPickImages ? (
          <ChatPlusPanel
            id={plusPanelId}
            disabled={Boolean(model.sendingImages || model.sendingFile)}
            onPickImages={(files) => {
              setPlusOpen(false);
              onPickImages?.(files);
            }}
            onOpenShare={model.share ? () => {
              setPlusOpen(false);
              model.share?.onOpen();
            } : undefined}
            onPickFile={model.onPickFile ? (file) => {
              setPlusOpen(false);
              onPickFile?.(file);
            } : undefined}
          />
        ) : null}
        {share ? <ChatSharePicker share={share} /> : null}
        <ChatImageViewer url={viewerUrl} onClose={() => setViewerUrl(null)} />
      </div>
        </section>
      </div>
      {onManageBlocked ? (
        <ActionSheet
          open={menuOpen}
          title="채팅방 메뉴"
          header={roomMenu?.muteError ? <p role="alert" className="tm-text-caption" style={{ color: 'var(--red700)' }}>{roomMenu.muteError}</p> : undefined}
          onClose={closeMenu}
          actions={[
            ...(roomMenu
              ? [{
                  key: 'mute',
                  label: '이 방 알림 끄기',
                  description: '새 메시지가 와도 알림을 보내지 않아요. 목록엔 그대로 있어요.',
                  checked: roomMenu.muted,
                  onSelect: roomMenu.onToggleMute,
                }]
              : []),
            {
              key: 'manage-blocked',
              label: '채팅 차단 관리',
              description: '차단한 사용자를 확인하고 풀 수 있어요.',
              onSelect: () => {
                closeMenu();
                onManageBlocked();
              },
            },
            ...(roomMenu?.onLeave
              ? [{
                  key: 'leave',
                  label: '채팅방 나가기',
                  description: '목록에서 사라지고 새 메시지를 받지 않아요.',
                  destructive: true,
                  onSelect: () => {
                    closeMenu();
                    roomMenu.onLeave?.();
                  },
                }]
              : []),
          ]}
        />
      ) : null}
    </>
  );
}

function ChatDesktopWorkspace({ listModel }: { listModel: ChatListViewModel }) {
  return (
    <div className="tm-chat-desktop-workspace">
      <aside className="tm-chat-desktop-list-pane" aria-label="채팅방 목록">
        <div className="tm-chat-desktop-pane-head">
          <h1 className="tm-text-heading">채팅</h1>
        </div>
        <ChatListContent model={listModel} />
      </aside>
      <section className="tm-chat-desktop-thread-pane" aria-label="선택한 채팅방">
        <div className="tm-chat-desktop-unselected">
          <div className="tm-chat-desktop-unselected-icon"><ChatIcon size={24} strokeWidth={2} /></div>
          <div className="tm-text-body-lg">채팅방을 선택해 주세요</div>
          <div className="tm-text-caption">왼쪽 목록에서 대화를 선택하면 메시지를 확인할 수 있어요.</div>
        </div>
      </section>
    </div>
  );
}

export function NotificationsPageView({ model }: { model: NotificationsViewModel }) {
  const groups = Array.from(new Set(model.notifications.map((notification) => notification.group)));
  const allRead = model.unreadCount === 0;
  // 카드 탭 → 상세 시트. 시트에는 탭한 시점의 모델을 그대로 담아두므로,
  // 읽음 처리로 목록이 갱신돼도 시트 내용이 흔들리지 않는다.
  const [detail, setDetail] = useState<NotificationModel | null>(null);
  // 셸 승격(U34): title이 ReactNode(안읽음 카운트 뱃지)라 정적 테이블(string)에 못 담고,
  // topbarActions("모두 읽기" 버튼)도 인터랙티브 JSX라 둘 다 override 대상(§1.9 표).
  // activeTab/bottomNav/backHref/showNotifications는 정적이라 community.ts 테이블로 옮겼다.
  useShellOverride({
    title: <span>알림 <span className={`tm-notification-count ${allRead ? 'tm-notification-count-muted' : ''}`}>{model.unreadCount}</span></span>,
    topbarActions: (
      <>
        <NotificationSettingsLink />
        <button
          className="tm-btn tm-btn-sm tm-btn-ghost"
          type="button"
          disabled={allRead || !model.onReadAll || model.readAllPending}
          onClick={model.onReadAll}
          {...gaClick('notification_read_all')}
        >
          {model.readAllPending ? '읽는 중' : '모두 읽기'}
        </button>
      </>
    ),
  });
  return (
    <>
      {/*
       * Desktop column wrapper — display:contents on mobile, centered block on desktop.
       * Also provides the desktop page head (back + title + read-all action)
       * since the mobile topbar is hidden at ≥1024px.
       */}
      <div className="tm-notifications-desktop-wrap tm-content-enter">
        {/* Desktop page head: only visible on desktop (tm-show-desktop) */}
        <div className="tm-notifications-desktop-head tm-show-desktop">
          <AppBackLink className="tm-desktop-back" fallbackHref={"/home"}>
            <ChevronLeftIcon size={22} strokeWidth={2.2} />
          </AppBackLink>
          <div className="tm-notifications-desktop-head-title">
            <h1 className="tm-text-heading" style={{ margin: 0 }}>
              알림{' '}
              <span className={`tm-notification-count ${allRead ? 'tm-notification-count-muted' : ''}`}>
                {model.unreadCount}
              </span>
            </h1>
          </div>
          <div className="tm-notifications-desktop-head-actions">
            <NotificationSettingsLink />
            <button
              className="tm-btn tm-btn-sm tm-btn-ghost"
              type="button"
              disabled={allRead || !model.onReadAll || model.readAllPending}
              onClick={model.onReadAll}
              {...gaClick('notification_read_all')}
            >
              {model.readAllPending ? '읽는 중' : '모두 읽기'}
            </button>
          </div>
        </div>
        <div
          className={`tm-notification-list${model.status !== 'loading' && model.notifications.length === 0 ? ' tm-list-empty' : ''}`}
        >
          {/* 로딩 중에는 EmptyState 노출을 막는다 — ready 이후에만 빈 상태를 판정한다 */}
          {model.status === 'loading' ? (
            <PageSkeleton variant="list" />
          ) : model.status === 'error' ? (
            <ErrorState
              title="알림을 불러오지 못했어요"
              message="잠시 후 다시 시도해 주세요."
              onRetry={model.onRetry}
              retryLabel="다시 불러오기"
            />
          ) : model.notifications.length === 0 ? (
            /* [P2 UX 라이팅] 능동형 */
            <EmptyState
              fill
              illustration={{ name: 'chat-empty' }}
              title="아직 알림이 없어요"
              sub="매치, 팀매치, 채팅에 새 소식이 생기면 여기서 바로 알려드려요."
              cta="매치 둘러보기"
              ctaHref="/matches"
              ctaTracking={gaClick('empty_cta')}
            />
          ) : (
            <>
            {groups.map((group) => {
              const items = model.notifications.filter((notification) => notification.group === group);
              if (items.length === 0) return null;
              const headingId = `notif-group-${group.replace(/\s+/g, '-')}`;
              return (
                <section key={group} className="tm-notification-section" aria-labelledby={headingId}>
                  <div id={headingId} className="tm-text-label">{group}</div>
                  <div className="tm-notification-stack">
                    {items.map((notification) => (
                      <NotificationCard
                        key={notification.id}
                        notification={notification}
                        onOpen={(opened, openSheet) => {
                          if (!openSheet) {
                            model.onGo?.(opened);
                            return;
                          }
                          model.onOpen?.(opened);
                          setDetail(opened);
                        }}
                      />
                    ))}
                  </div>
                </section>
              );
            })}
            {/* Inside the list so it shares the page gutter and sits above the bottom-nav padding. */}
            {model.loadMoreError ? <p role="alert" className="tm-text-caption" style={{ marginBottom: 8 }}>이전 알림을 불러오지 못했어요. 다시 시도해 주세요.</p> : null}
            {model.hasNext ? (
              <button
                type="button"
                className="tm-btn tm-btn-md tm-btn-neutral tm-btn-block"
                disabled={model.loadMorePending}
                onClick={model.onLoadMore}
                {...gaClick('load_more')}
              >
                {model.loadMorePending ? '불러오는 중' : model.loadMoreError ? '다시 불러오기' : '더 보기'}
              </button>
            ) : null}
            </>
          )}
        </div>
      </div>
      <NotificationDetailSheet
        notification={detail}
        onClose={() => setDetail(null)}
        onNavigate={(notification) => {
          void closeOverlayThenNavigate(() => setDetail(null), () => model.onNavigate?.(notification));
        }}
      />
      {model.readAllToastVisible ? <div className="tm-notification-toast" role="status">모든 알림을 읽었어요</div> : null}
      {model.readErrorVisible ? (
        <div className="tm-notification-toast tm-notification-toast-error" role="alert">읽음 처리하지 못했어요. 다시 눌러 주세요</div>
      ) : null}
    </>
  );
}

// Uses the real card classes and text line boxes so its height matches a one-line context card.
function ChatContextCardSkeleton() {
  return (
    <div className="tm-chat-context tm-hide-desktop" aria-hidden="true">
      <div className="tm-card tm-chat-context-card">
        <div className="tm-skeleton" style={{ width: 40, height: 40, borderRadius: 'var(--radius-field)', flex: '0 0 auto' }} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="tm-text-body-lg">
            <span className="tm-skeleton" style={{ display: 'inline-block', width: '45%', height: '1em', verticalAlign: 'middle' }} />
          </div>
          <div className="tm-text-caption" style={{ marginTop: 3 }}>
            <span className="tm-skeleton" style={{ display: 'inline-block', width: '30%', height: '1em', verticalAlign: 'middle' }} />
          </div>
        </div>
      </div>
    </div>
  );
}

// Mirrors TeamContactStatusCard: badge row, sentence, accept/decline or withdraw row while requested, report/block row.
function ChatContactCardSkeleton({ withActions }: { withActions: boolean }) {
  return (
    <div className="tm-chat-context" aria-hidden="true">
      <div className="tm-card tm-chat-contact-card" style={{ display: 'grid', gap: 12 }}>
        <div className="tm-skeleton" style={{ width: 72, height: 24, borderRadius: 'var(--radius-pill)' }} />
        <div className="tm-text-body"><span className="tm-skeleton" style={{ display: 'inline-block', width: '70%', height: '1em', verticalAlign: 'middle' }} /></div>
        {withActions ? <div className="tm-skeleton" style={{ height: 44, borderRadius: 'var(--radius-field)' }} /> : null}
        <div className="tm-skeleton" style={{ width: 88, height: 44, borderRadius: 'var(--radius-field)' }} />
      </div>
    </div>
  );
}

const CHAT_THREAD_SKELETON_ROWS = [
  { who: 'other', width: '58%' },
  { who: 'other', width: '42%' },
  { who: 'me', width: '50%' },
  { who: 'other', width: '66%' },
  { who: 'me', width: '38%' },
] as const;

function ChatThreadSkeleton() {
  return (
    <div aria-hidden="true">
      {CHAT_THREAD_SKELETON_ROWS.map((row, index) => (
        <div key={index} className={`tm-chat-message-row tm-chat-message-row-${row.who}`}>
          <div className="tm-skeleton" style={{ width: row.width, height: 40, borderRadius: 'var(--radius-field)' }} />
        </div>
      ))}
    </div>
  );
}

const ROOM_ROW_SKELETON_COUNT = 3;

/** Placeholders shaped like `ChatRoomRow`, for a group whose header is already on screen while its rooms load. */
function ChatRoomRowsSkeleton() {
  return (
    <div className="tm-chat-card-stack" aria-hidden="true">
      {Array.from({ length: ROOM_ROW_SKELETON_COUNT }, (_, index) => (
        <div key={index} className="tm-chat-row">
          <div className="tm-chat-row-main">
            <div className="tm-skeleton" style={{ width: 46, height: 46, borderRadius: 'var(--radius-container)', flex: '0 0 auto' }} />
            <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div className="tm-skeleton" style={{ width: '55%', height: 16, borderRadius: 'var(--radius-chip)' }} />
              <div className="tm-skeleton" style={{ width: '80%', height: 12, borderRadius: 'var(--radius-tight)' }} />
            </div>
            <div className="tm-skeleton" style={{ width: 36, height: 12, borderRadius: 'var(--radius-tight)', flex: '0 0 auto' }} />
          </div>
        </div>
      ))}
    </div>
  );
}

/** `50+` while the server holds more rooms than the ones read so far. */
const roomCount = (count: number, hasMore?: boolean) => `${count}${hasMore ? '+' : ''}`;

function ChatLoadMore({ pending, failed, onLoad }: NonNullable<ChatListViewModel['loadMore']>) {
  return (
    <div className="tm-chat-load-more">
      {failed ? <p role="alert" className="tm-text-caption tm-load-more-error">다음 목록을 불러오지 못했어요. 다시 시도해 주세요.</p> : null}
      <button type="button" className="tm-btn tm-btn-md tm-btn-neutral tm-btn-block tm-load-more" disabled={pending} onClick={onLoad} {...gaClick('load_more')}>
        {pending ? '불러오는 중…' : failed ? '다시 불러오기' : '더 보기'}
      </button>
    </div>
  );
}

/** Match rooms that are over and quiet: a header with the count and an expand button, the rooms below only when open. */
function ChatEndedMatches({ group, selectedRoomId }: { group: NonNullable<ChatListViewModel['endedMatches']>; selectedRoomId?: string }) {
  const headingId = useId();
  const panelId = useId();
  return (
    <section className="tm-chat-ended-matches" aria-labelledby={headingId} aria-busy={group.visible && group.status === 'loading' ? true : undefined}>
      <div className="tm-chat-ended-matches-head">
        <h2 id={headingId} className="tm-chat-section-label">끝난 매치 {group.count}</h2>
        <button
          type="button"
          className="tm-btn tm-btn-sm tm-btn-ghost"
          aria-expanded={group.visible}
          aria-controls={panelId}
          onClick={group.onToggle}
          {...gaClick('chat_ended_toggle')}
        >
          {group.visible ? '접기' : '펼치기'}
        </button>
      </div>
      <p className="tm-chat-ended-matches-note">경기가 끝나거나 취소된 방이에요. 새 메시지가 오면 위로 올라가요.</p>
      <div id={panelId}>
        {group.visible && group.status === 'loading' ? <ChatRoomRowsSkeleton /> : null}
        {group.visible && group.status === 'error' ? (
          <ErrorState title="끝난 매치를 불러오지 못했어요" message={group.errorMessage ?? '잠시 후 다시 시도해 주세요.'} onRetry={group.onRetry} retryLabel="다시 불러오기" />
        ) : null}
        {group.visible && group.status === 'ready' ? (
          <>
            <div className="tm-chat-card-stack">
              {group.rooms.map((room, index) => <ChatRoomRow key={room.id} room={room} selected={room.id === selectedRoomId} section="ended_matches" position={index + 1} />)}
            </div>
            {group.loadMoreFailed ? (
              <div role="alert" className="tm-chat-ended-more">
                <button type="button" className="tm-btn tm-btn-sm tm-btn-ghost" onClick={group.onLoadMore}>더 불러오지 못했어요. 다시 불러오기</button>
              </div>
            ) : group.hasMore || group.loadingMore ? (
              <div className="tm-chat-ended-more">
                <button type="button" className="tm-btn tm-btn-sm tm-btn-ghost" disabled={group.loadingMore} onClick={group.onLoadMore}>
                  {group.loadingMore ? '불러오는 중이에요' : '더 보기'}
                </button>
              </div>
            ) : null}
          </>
        ) : null}
      </div>
    </section>
  );
}

function ChatSection({ title, children }: { title: string; children: ReactNode }) {
  /* useId(): 다중 인스턴스 렌더 시 id 충돌 방지 (v1-coding-patterns §3) */
  const labelId = useId();
  return (
    <section className="tm-chat-section" aria-labelledby={labelId}>
      <div id={labelId} className="tm-chat-section-label">{title}</div>
      <div className="tm-chat-card-stack">{children}</div>
    </section>
  );
}


/** One swipe action's width; the row slides open by this much per action it has. */
const ROW_ACTION_WIDTH = 72;

function ChatRoomRow({ room, selected = false, section, position }: { room: ChatRoomModel; selected?: boolean; section: 'pinned' | 'list' | 'ended' | 'ended_matches'; position: number }) {
  const [isOpen, setIsOpen] = useState(false);
  const rowRef = useRef<HTMLDivElement>(null);
  const openedByFocusRef = useRef(false);
  const [dragOffset, setDragOffset] = useState(0);
  const startXRef = useRef(0);
  const startYRef = useRef(0);
  const pointerIdRef = useRef<number | null>(null);
  const dragOffsetRef = useRef(0);
  const draggingRef = useRef(false);
  const movedRef = useRef(false);
  const actionWidth = ROW_ACTION_WIDTH * (1 + (room.onToggleMute ? 1 : 0) + (room.onLeave ? 1 : 0));

  const resetPointerGesture = (element: HTMLDivElement) => {
    const pointerId = pointerIdRef.current;
    if (pointerId !== null && element.hasPointerCapture(pointerId)) {
      element.releasePointerCapture(pointerId);
    }
    pointerIdRef.current = null;
    draggingRef.current = false;
    movedRef.current = false;
    dragOffsetRef.current = isOpen ? -actionWidth : 0;
    setDragOffset(0);
  };

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!event.isPrimary || event.button !== 0) return;
    // A release outside this row may be missed before capture; every new primary input starts clean.
    resetPointerGesture(event.currentTarget);
    if (window.matchMedia('(min-width: 1024px)').matches) return;
    if (event.target instanceof Element && event.target.closest('button')) return;
    startXRef.current = event.clientX;
    startYRef.current = event.clientY;
    pointerIdRef.current = event.pointerId;
    draggingRef.current = true;
    const initialOffset = isOpen ? -actionWidth : 0;
    dragOffsetRef.current = initialOffset;
    setDragOffset(initialOffset);
    // Capturing here would retarget an ordinary Link tap to this parent row.
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current || event.pointerId !== pointerIdRef.current) return;
    // Hover after a missed mouse/pen release cannot continue the previous contact's drag.
    if ((event.buttons & 1) === 0) {
      resetPointerGesture(event.currentTarget);
      return;
    }
    const deltaX = event.clientX - startXRef.current;
    const deltaY = event.clientY - startYRef.current;
    if (!movedRef.current) {
      if (Math.max(Math.abs(deltaX), Math.abs(deltaY)) <= 8) return;
      // Lock vertical intent to scrolling; later diagonal movement must not steal it.
      if (Math.abs(deltaY) >= Math.abs(deltaX)) {
        draggingRef.current = false;
        pointerIdRef.current = null;
        return;
      }
      movedRef.current = true;
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    const baseOffset = isOpen ? -actionWidth : 0;
    const nextOffset = Math.max(-actionWidth, Math.min(0, baseOffset + deltaX));
    dragOffsetRef.current = nextOffset;
    setDragOffset(nextOffset);
  };

  const handlePointerEnd = (event: PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current || event.pointerId !== pointerIdRef.current) return;
    draggingRef.current = false;
    pointerIdRef.current = null;
    const deltaX = event.clientX - startXRef.current;
    const cancelled = event.type === 'pointercancel';
    // The distance that opens the row grows with its width, so a wide three-action row is not opened by a small slip.
    const shouldOpen = cancelled || !movedRef.current
      ? isOpen
      : deltaX < -Math.max(16, actionWidth / 6) || (deltaX <= 16 && dragOffsetRef.current < -actionWidth / 2);
    if (cancelled) movedRef.current = false;
    if (movedRef.current) openedByFocusRef.current = false;
    setIsOpen(shouldOpen);
    const settledOffset = shouldOpen ? -actionWidth : 0;
    dragOffsetRef.current = settledOffset;
    setDragOffset(settledOffset);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const handleClick = (event: MouseEvent<HTMLDivElement>) => {
    // Keyboard activation has no pointer gesture, even if a drag emitted no click.
    if (event.detail === 0) {
      movedRef.current = false;
      return;
    }
    if (!movedRef.current) return;
    event.preventDefault();
    event.stopPropagation();
    movedRef.current = false;
  };

  const closeRow = () => {
    openedByFocusRef.current = false;
    setIsOpen(false);
    setDragOffset(0);
    dragOffsetRef.current = 0;
  };

  const runAction = (action?: () => void) => () => {
    closeRow();
    action?.();
  };

  // A keyboard or screen-reader user reaches the buttons by focus, not by swipe: focus slides the row open so the
  // focused button is on screen, and moving focus out of the buttons closes it again.
  const handleActionsFocus = () => {
    if (rowRef.current) rowRef.current.scrollLeft = 0;
    if (isOpen) return;
    openedByFocusRef.current = true;
    setIsOpen(true);
  };

  const handleActionsBlur = (event: FocusEvent<HTMLDivElement>) => {
    if (!openedByFocusRef.current || event.currentTarget.contains(event.relatedTarget)) return;
    closeRow();
  };

  const offset = draggingRef.current ? dragOffset : isOpen ? -actionWidth : 0;
  // A muted room still counts its unread messages, but its row does not call for attention like an unmuted one.
  const emphasized = room.unread > 0 && !room.muted;
  const unreadBadgeClass = `tm-chat-inline-unread ${room.muted ? 'tm-chat-inline-unread-muted' : ''}`;

  return (
    <div ref={rowRef} className={`tm-chat-row ${emphasized ? 'tm-chat-row-unread' : ''} ${selected ? 'tm-chat-row-selected' : ''}`}>
      <div
        className="tm-chat-row-swipe"
        style={{
          transform: `translateX(${offset}px)`,
          transition: draggingRef.current ? 'none' : undefined,
          '--tm-chat-actions-width': `${actionWidth}px`,
        } as CSSProperties}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        onClickCapture={handleClick}
      >
        {/* Tracked in onClick, not by label: the swipe's onClickCapture cancels drag clicks after the document listener already ran. */}
        <Link className="tm-chat-row-main" href={`/chat/${room.id}`} aria-current={selected ? 'page' : undefined} onClick={() => trackControl('chat_room_open', { section, position })}>
          <div className="tm-chat-avatar" style={room.avatarUrl ? { backgroundImage: optimizedCssUrl(room.avatarUrl, CHAT_AVATAR_SIZE) } : undefined}>{room.avatarUrl ? null : room.initials}</div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
              <div className={`tm-text-body-lg tm-chat-row-title ${room.muted ? 'tm-chat-row-title-hug' : ''}`}>{room.title}</div>
              {room.muted ? (
                <span className="tm-chat-muted-icon">
                  <BellOff size={15} strokeWidth={2.1} aria-hidden="true" />
                  <span className="sr-only">알림 꺼짐</span>
                </span>
              ) : null}
              {room.pinned ? <span className="tm-badge tm-badge-blue tm-chat-pinned-badge">고정</span> : null}
              {room.linkedTargetCancelled ? <span className="tm-badge tm-badge-grey">취소됨</span> : null}
              {/* 팀컨택 방: 컨택 상태를 텍스트 배지로 병기한다(컬러만으로 구분 금지). 받는 팀의 미응답 요청은 "답장 필요". */}
              {room.contactNeedsReply ? (
                <span className="tm-badge tm-badge-orange">답장 필요</span>
              ) : room.contactStatus ? (
                <span className="tm-badge tm-badge-grey">{room.contactStatus === 'requested' ? '대기 중' : contactStatusLabel(room.contactStatus)}</span>
              ) : null}
            </div>
            <div className="tm-chat-last-line" style={{ marginTop: 3 }}>
              <span className="tm-chat-room-type">{room.type}</span>
              <span className={`tm-chat-last-message ${emphasized ? 'tm-chat-last-message-unread' : ''}`}>{room.last}</span>
              {/* (2) 모바일: last-line 안에서 배지 노출. 데스크톱에서는 meta 열로 이동하므로 숨긴다. */}
              {room.unread > 0 ? <span className={`${unreadBadgeClass} tm-hide-desktop`} aria-label={`읽지 않은 메시지 ${room.unread}개`}>{room.unread}</span> : null}
            </div>
          </div>
          {/* (2) 데스크톱: 타임스탬프 아래에 배지를 배치. meta 열이 column flex이므로 자연스럽게 적층된다. */}
          <div className="tm-chat-row-meta">
            <div className="tm-text-micro">{room.time}</div>
            {room.unread > 0 ? <span className={`${unreadBadgeClass} tm-show-desktop`} aria-label={`읽지 않은 메시지 ${room.unread}개`}>{room.unread}</span> : null}
          </div>
        </Link>
        <div className="tm-chat-row-actions" role="group" aria-label={`${room.title} 채팅방 작업`} onFocus={handleActionsFocus} onBlur={handleActionsBlur}>
          <button
            className={`tm-chat-row-action ${room.pinned ? 'tm-chat-row-action-active' : ''}`}
            type="button"
            aria-label={room.pinned ? `${room.title} 고정 해제` : `${room.title} 고정`}
            title={room.pinned ? '고정 해제' : '고정'}
            disabled={room.actionPending}
            onClick={runAction(room.onTogglePin)}
            {...gaClick('chat_pin')}
          >
            <Pin size={18} strokeWidth={2.1} />
            <span>{room.pinned ? '고정 해제' : '고정'}</span>
          </button>
          {room.onToggleMute ? (
            <button
              className="tm-chat-row-action tm-chat-row-action-mute tm-chat-row-action-swipe-only"
              type="button"
              aria-label={room.muted ? `${room.title} 알림 켜기` : `${room.title} 알림 끄기`}
              disabled={room.actionPending}
              onClick={runAction(room.onToggleMute)}
              {...gaClick('chat_mute')}
            >
              {room.muted ? <Bell size={18} strokeWidth={2.1} aria-hidden="true" /> : <BellOff size={18} strokeWidth={2.1} aria-hidden="true" />}
              <span>{room.muted ? '알림 켜기' : '알림 끄기'}</span>
            </button>
          ) : null}
          {room.onLeave ? (
            <button
              className="tm-chat-row-action tm-chat-row-action-leave tm-chat-row-action-swipe-only"
              type="button"
              aria-label={`${room.title} 나가기`}
              disabled={room.actionPending}
              onClick={runAction(room.onLeave)}
              {...gaClick('chat_leave')}
            >
              <LogOut size={18} strokeWidth={2.1} aria-hidden="true" />
              <span>나가기</span>
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** Where a notification with no destination falls back to (see normalizeNotificationHref) — the page itself. */
const NO_DESTINATION_HREF = '/notifications';

/**
 * The detail sheet only adds the full body text, so it opens only when the card cuts that text short.
 * Otherwise a tap goes straight to the target. A notification with no destination keeps the sheet:
 * there is nowhere to go, and the sheet is the only place its text is readable.
 */
function opensDetailSheet(notification: NotificationModel, bodyEl: HTMLElement | null): boolean {
  if (notification.href === NO_DESTINATION_HREF) return true;
  const body = notification.body.trim();
  if (body === '' || body === notification.title.trim()) return false;
  // The card clamps the body to 2 lines (line-clamp-2); a 1px slack absorbs sub-pixel rounding.
  return bodyEl !== null && bodyEl.scrollHeight > bodyEl.clientHeight + 1;
}

function NotificationSettingsLink() {
  return (
    <Link
      className="tm-btn tm-btn-icon tm-btn-ghost"
      href="/my/settings/notifications"
      aria-label="알림 설정"
      prefetch={false}
      {...gaClick('notification_settings')}
    >
      <Settings size={21} strokeWidth={2} aria-hidden="true" />
    </Link>
  );
}

/**
 * Opens the detail sheet only when it has more text than the card shows; otherwise goes straight to the
 * target. Which one is decided at tap time from how the card actually rendered, so the button carries no
 * aria-haspopup.
 */
function NotificationCard({ notification, onOpen }: { notification: NotificationModel; onOpen: (notification: NotificationModel, openSheet: boolean) => void }) {
  const visualType = notificationVisualType(notification.type, notification.href);
  return (
    <button
      type="button"
      className={`tm-notification-card ${notification.unread ? 'tm-notification-card-unread' : ''}`}
      onClick={(event) => {
        const bodyEl = event.currentTarget.querySelector<HTMLElement>('[data-notification-body]');
        onOpen(notification, opensDetailSheet(notification, bodyEl));
      }}
    >
      <div className="tm-notification-icon" aria-hidden="true">
        <NotificationTypeIcon type={visualType} size={18} />
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        {/* 종류와 읽음 상태를 아이콘·컬러 외에 텍스트로도 전달 — 컬러만 의존 금지 */}
        <span className="sr-only">
          {notificationTypeLabel(visualType)}
          {notification.unread ? ', 읽지 않음' : ''}
        </span>
        <div className="tm-notification-card-title">
          <span className="tm-text-body-lg">{notification.title}</span>
          {notification.unread ? <span className="tm-notification-dot" aria-hidden="true" /> : null}
        </div>
        <div data-notification-body className="tm-text-caption line-clamp-2" style={{ marginTop: 3 }}>{notification.body}</div>
        <div className="tm-notification-meta">
          {notification.time}
          {notification.mergedLabel ? ` · ${notification.mergedLabel}` : null}
        </div>
      </div>
    </button>
  );
}
