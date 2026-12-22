'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter, useSearchParams } from 'next/navigation';
import { extractErrorMessage, extractErrorMessageUnlessGated, isGloballyHandledError } from '@/lib/error-message';
import { trackEvent } from '@/lib/analytics';
import { gaClick, trackControl } from '@/lib/click-analytics';
import { normalizeNotificationHref } from '@/lib/notification-route';
import { v1Keys } from '@/lib/query-keys';
import { listedRooms } from '@/lib/chat-room-list-cache';
import { getCurrentRedirectPath, getLoginPathForRedirect } from '@/lib/session-storage';
import { clearStoredV1SessionAfterAuthLoss } from '@/lib/session-expiry';
import { isTransientFailure, isUnauthenticatedError } from '@/lib/api-client';
import { replaceDocument } from '@/lib/navigation-history';
import { disconnectV1Socket } from '@/lib/v1-socket';
import { useChatListState, type ChatCategory } from './chat-list-state';
import { ChatSafetyDialog, type ChatSafetyTarget } from './chat-safety-dialog';
import { useConfirm } from '@/components/v1-ui/confirm-modal';
import { useToast } from '@/components/v1-ui/toast';
import { useV1ChatListSocket, useV1ChatRoomSocket } from '@/hooks/use-v1-realtime-socket';
import { useChatReadReceipt } from '@/hooks/use-chat-read-receipt';
import { useChatOutbox } from '@/hooks/use-chat-outbox';
import { isChatRoomMuted, useV1LeaveChatRoom, useV1SetChatRoomMuted } from '@/hooks/use-chat-room-menu';
import { useV1ChatRoomPages } from '@/hooks/use-v1-chat-room-pages';
import { DESKTOP_LIST_MEDIA_QUERY, useMediaQuery } from '@/hooks/use-media-query';
import {
  useV1ChatMessages,
  loadOlderChatMessages,
  useV1ChatRoom,
  useV1ChatRooms,
  useV1NotificationsInfinite,
  useV1ReadAllNotifications,
  useV1ReadNotification,
  useV1SendChatMessage,
  useV1UploadChatFile,
  useV1UploadImages,
  chatMessageFileUrl,
  useV1UpdateChatRoomMe,
} from '@/hooks/use-v1-api';
import type { V1ChatMessage, V1ChatRoom, V1Notification } from '@/types/api';
import type { ChatOutboxEntry } from '@/lib/chat-outbox-store';
import { flattenChatPages } from '@/lib/chat-message-pages';
import { ChatListPageView, ChatRoomPageView, NotificationsPageView } from './community-page';
import { formatChatListTimestamp } from './chat-message-time';
import type { ChatListViewModel, ChatRoomModel, ChatRoomViewModel, ChatShareCandidate, NotificationModel, NotificationsViewModel } from './community.types';
import { useChatShareCandidates } from './use-chat-share-sheet';
import { useChatShareRsvp } from './use-chat-share-rsvp';
import { isAddressOnlyText, isChatShareKind, toChatShareCardModel } from '@/lib/chat-share-card';
import { chatRoomContextSub, chatRoomDestinationLabel, chatRoomTypeLabel } from '@/lib/chat-route';
import { displayInitials } from '@/lib/display-initials';
import { MAX_CHAT_IMAGES, UNAVAILABLE_PHOTO_TEXT, formatFileSize } from './chat-plus-panel';
import { CHAT_MESSAGE_MAX_LENGTH, chatMessageLength } from './chat-message-limit';
import { composerBlockFromSendError, describeChatComposerBlock, describeChatRoomLoadError, pickChatRoomLoadError } from './chat-room-load-error';

const CHAT_AVATARS = {
  개인매치: '/mock/profile/profile-01.svg',
  팀매치: '/mock/profile/profile-03.svg',
  팀: '/mock/profile/profile-02.svg',
  팀컨택: '/mock/profile/profile-02.svg',
} satisfies Record<ChatRoomModel['type'], string>;

export function ChatListPageClient() {
  const { confirm, ConfirmModal } = useConfirm();
  const { showToast, toast } = useToast();
  const model = useChatListPageModel(true, { confirm, notify: (message) => showToast(message, 'info') });

  return <><ChatListPageView model={model} />{ConfirmModal}{toast}</>;
}

const LEAVE_CONFIRM = {
  title: '채팅방에서 나갈까요?',
  message: '목록에서 사라지고 이 방의 새 메시지를 받지 않아요.',
  confirmLabel: '나가기',
  tone: 'danger',
} as const;
const LEAVE_FAILED = '채팅방에서 나가지 못했어요. 잠시 후 다시 시도해 주세요.';
const MUTE_FAILED = '알림 설정을 바꾸지 못했어요. 잠시 후 다시 시도해 주세요.';
const PIN_FAILED = '고정을 바꾸지 못했어요. 잠시 후 다시 시도해 주세요.';

/** What the list's row actions need from the page: a confirm dialog and a place to report a refusal. */
type ChatListRowDialogs = {
  confirm: ReturnType<typeof useConfirm>['confirm'];
  notify: (message: string) => void;
  /** Runs once the server accepted leaving a room, so a page showing that room can move away from it. */
  onLeft?: (roomId: string) => void;
};

const CHAT_LIST_PAGE_SIZE = 50;
const CHAT_CATEGORY_OPTION: Record<ChatCategory, 'all' | 'personal_match' | 'team_match' | 'team' | 'team_contact'> = {
  전체: 'all',
  개인매치: 'personal_match',
  팀매치: 'team_match',
  팀: 'team',
  팀컨택: 'team_contact',
};
const CATEGORY_ROOM_TYPE: Record<Exclude<ChatCategory, '전체'>, V1ChatRoom['roomType']> = {
  개인매치: 'match',
  팀매치: 'team_match',
  팀: 'team',
  팀컨택: 'team_contact',
};

/**
 * `listVisible` 이 false 면 목록이 화면에 없으므로(폰의 채팅방 화면) 목록을 받지 않는다. 소켓은 그대로 붙여 둔다 —
 * 캐시된 목록을 "오래됨"으로 표시만 해서 다음에 목록을 보여 주는 화면이 다시 받게 한다.
 */
function useChatListPageModel(listVisible: boolean, dialogs: ChatListRowDialogs): ChatListViewModel {
  useV1ChatListSocket();
  const searchParams = useSearchParams();
  const categoryParam = searchParams.get('category');
  const { selectedCategory, setSelectedCategory, showEnded, setShowEnded, showEndedMatches, setShowEndedMatches } = useChatListState(categoryParam);
  // 한 번에 50개씩 받고 나머지는 「더 보기」로 잇는다. 카테고리를 고르면 서버 roomType 필터로 다시 받는다 — 첫 페이지를
  // 클라이언트에서 거르면 "받은 컨택 3" 배지를 눌렀는데 목록이 비는 일이 생긴다(최종 리뷰 Important 2).
  // 끝난 매치 방은 아래 접힌 묶음으로 따로 받는다 — 매치 방이 있는 칩(전체·개인매치·팀매치)만 `section: 'active'` 로 받는다.
  const hasEndedGroup = selectedCategory === '전체' || selectedCategory === '개인매치' || selectedCategory === '팀매치';
  const typeFilter = selectedCategory === '전체' ? {} : { roomType: CATEGORY_ROOM_TYPE[selectedCategory] };
  const query = useV1ChatRoomPages({ enabled: listVisible }, { section: 'active' });
  // 비활성 필터는 다른 탭의 변경을 놓칠 수 있어 버튼·URL 재진입 시 다시 조회한다.
  const filteredQuery = useV1ChatRoomPages(
    { enabled: listVisible && selectedCategory !== '전체', staleTime: 0 },
    { ...typeFilter, ...(hasEndedGroup ? { section: 'active' as const } : {}) },
  );
  // 종료된 컨택(archived 방)은 요청했을 때만 받는다 — 기본 목록은 서버가 이미 치운 상태다.
  const endedEnabled = listVisible && selectedCategory === '팀컨택' && showEnded;
  const endedQuery = useV1ChatRooms(
    { enabled: endedEnabled, refetchOnWindowFocus: 'always', staleTime: 0 },
    endedEnabled ? { roomType: 'team_contact', status: 'archived', limit: CHAT_LIST_PAGE_SIZE } : undefined,
  );
  // 화면에 선택된 목록과 펼친 보관 목록의 실패가 실제 재시도 대상을 결정한다.
  // 전체 목록이 성공했어도 카테고리 조회 실패를 ready로 숨기면 오래된 고정 상태가 남는다.
  const activeQuery = selectedCategory === '전체' ? query : filteredQuery;
  const endedMatchCount = hasEndedGroup ? activeQuery.endedCount ?? 0 : 0;
  const endedMatches = useV1ChatRoomPages(
    { enabled: listVisible && showEndedMatches && endedMatchCount > 0, staleTime: 0 },
    { ...typeFilter, section: 'ended' },
  );
  // A failed background refresh keeps the group's rooms already shown; only a read that never succeeded is an error.
  const endedMatchesFailed = endedMatches.isError && !endedMatches.rooms;
  const endedError = endedEnabled && endedQuery.isError;
  const isError = activeQuery.isError;
  const listError = activeQuery.error;
  const updateMe = useV1UpdateChatRoomMe();
  const setMuted = useV1SetChatRoomMuted();
  const leaveRoom = useV1LeaveChatRoom();
  const { confirm, notify, onLeft } = dialogs;
  const reportFailure = (err: unknown, fallback: string) => {
    const reason = extractErrorMessageUnlessGated(err, fallback);
    if (reason) notify(reason);
  };
  const leave = async (roomId: string) => {
    if (!(await confirm(LEAVE_CONFIRM))) return;
    try {
      await leaveRoom.mutateAsync(roomId);
    } catch (err) {
      reportFailure(err, LEAVE_FAILED);
      return;
    }
    onLeft?.(roomId);
  };
  // Pin and mute show at once and go back when the server refuses (the hooks own the undo); the toast says why.
  const toRow = (room: V1ChatRoom): ChatRoomModel => ({
    ...toChatRoomModel(room),
    actionPending:
      (updateMe.isPending && updateMe.variables?.roomId === room.roomId)
      || (setMuted.isPending && setMuted.variables?.roomId === room.roomId)
      || (leaveRoom.isPending && leaveRoom.variables === room.roomId),
    onTogglePin: () => updateMe.mutate({ roomId: room.roomId, pinned: !room.pinned }, { onError: (err) => reportFailure(err, PIN_FAILED) }),
    onToggleMute: () => setMuted.mutate({ roomId: room.roomId, muted: !room.muted }, { onError: (err) => reportFailure(err, MUTE_FAILED) }),
    onLeave: room.canLeave ? () => void leave(room.roomId) : undefined,
  });
  const rooms = query.rooms?.map(toRow) ?? [];
  const categoryRooms = filteredQuery.rooms?.map(toRow);
  // 서버 결과가 없으면 전체 목록의 기존 방을 문맥으로 남긴다. 실패 상태·재시도는 별도로
  // 노출하므로 이 캐시를 선택된 카테고리의 최신 조회 성공으로 표시하지 않는다.
  const visibleRooms =
    selectedCategory === '전체'
      ? rooms
      : categoryRooms
        ?? rooms.filter((room) => room.type === selectedCategory);
  // Rows of the unfiltered list standing in for a category are cut off where that list is.
  const hasMoreRooms = (selectedCategory !== '전체' && categoryRooms ? filteredQuery : query).hasMore;
  const categories: ChatCategory[] = ['전체', '개인매치', '팀매치', '팀', '팀컨택'];
  const isEmpty = visibleRooms.length === 0;
  const model: ChatListViewModel = {
    categories: categories.map((category) => ({
      label: category,
      // '전체' 와 선택된 카테고리(서버 필터 결과)만 센다. 나머지 칩은 받아 둔 방 안에서만 센 값이라
      // 눌렀을 때 숫자가 바뀌어 보이므로 아예 보여 주지 않는다(후속 리뷰 Important 1). 처음 고른 카테고리도
      // 보여 줄 방이 아직 하나도 없으면 0 이 아니라 모르는 것이다.
      count:
        category === '전체'
          ? rooms.length
          : category === selectedCategory && (categoryRooms || !isEmpty)
            ? visibleRooms.length
            : undefined,
      hasMore: category === '전체' ? query.hasMore : hasMoreRooms,
      active: selectedCategory === category,
      onSelect: () => setSelectedCategory(category),
      tracking: gaClick('chat_category', { option: CHAT_CATEGORY_OPTION[category] }),
    })),
    pinnedRooms: visibleRooms.filter((room) => room.pinned),
    rooms: visibleRooms.filter((room) => !room.pinned),
    hasMoreRooms,
    loadMore: activeQuery.hasMore && !isError
      ? { pending: activeQuery.isLoadingMore, failed: activeQuery.loadMoreFailed, onLoad: activeQuery.loadMore }
      : undefined,
    status: isError ? 'error' : query.isPending || (activeQuery.isPending && visibleRooms.length === 0) ? 'loading' : 'ready',
    emptyTitle: isError ? '채팅방을 불러오지 못했어요' : isEmpty ? `${selectedCategory} 채팅방이 없어요` : undefined,
    emptyBody: isError ? extractErrorMessage(listError, '잠시 후 다시 시도해 주세요.') : isEmpty ? '매치에 참가하거나 팀에 가입하면 채팅방이 생겨요.' : undefined,
    emptyHref: isError || selectedCategory === '팀' || selectedCategory === '팀컨택' ? undefined : '/matches',
    onRetry: isError ? () => {
      activeQuery.refetch();
      if (selectedCategory !== '전체' && query.isError) query.refetch();
    } : undefined,
    endedMatches: endedMatchCount > 0
      ? {
          count: endedMatchCount,
          visible: showEndedMatches,
          onToggle: () => setShowEndedMatches((v) => !v),
          rooms: showEndedMatches ? endedMatches.rooms?.map(toRow) ?? [] : [],
          status: !showEndedMatches ? 'ready' : endedMatchesFailed ? 'error' : endedMatches.isPending ? 'loading' : 'ready',
          errorMessage: showEndedMatches && endedMatchesFailed ? extractErrorMessage(endedMatches.error, '잠시 후 다시 시도해 주세요.') : undefined,
          onRetry: endedMatches.refetch,
          hasMore: endedMatches.hasMore,
          loadingMore: endedMatches.isLoadingMore,
          loadMoreFailed: endedMatches.loadMoreFailed,
          onLoadMore: endedMatches.loadMore,
        }
      : undefined,
    endedContacts:
      selectedCategory === '팀컨택'
        ? {
            visible: showEnded,
            onToggle: () => setShowEnded((v) => !v),
            rooms: showEnded ? (endedQuery.data?.items.map(toRow) ?? []) : [],
            status: !showEnded ? 'ready' : endedQuery.isError ? 'error' : endedQuery.isPending ? 'loading' : 'ready',
            errorMessage: endedError ? extractErrorMessage(endedQuery.error, '잠시 후 다시 시도해 주세요.') : undefined,
            onRetry: endedError ? () => { void endedQuery.refetch(); } : undefined,
          }
        : undefined,
  };

  return model;
}

export function ChatRoomPageClient({ roomId }: { roomId: string }) {
  const router = useRouter();
  const [safety, setSafety] = useState<ChatSafetyTarget | 'manage' | null>(null);
  // 실시간 수신. 이 훅은 만들어져 있었지만 **어디에도 마운트되지 않아** 열어 둔 채팅방에
  // 새 메시지가 실시간으로 들어오지 않았다 -- 30초 stale 이 지난 뒤 창 포커스가 바뀔 때만
  // 갱신됐다. 형제 훅(useV1NotificationSocket)은 notification-socket-bridge 로 마운트돼
  // 있는데 이것만 소비처가 없었다.
  useV1ChatRoomSocket(roomId);
  // 방 목록은 데스크톱 분할 화면에서만 보인다 — 폰에서는 목록을 받지 않는다(CSS 로 숨기는 것과 같은 폭).
  const listVisible = useMediaQuery(DESKTOP_LIST_MEDIA_QUERY);
  const { confirm, ConfirmModal } = useConfirm();
  const { showToast, toast } = useToast();
  const listModel = useChatListPageModel(listVisible, {
    confirm,
    notify: (message) => showToast(message, 'info'),
    // Leaving the room that is open here ends this page's room too; leaving another one only changes the list.
    onLeft: (leftRoomId) => { if (leftRoomId === roomId) router.replace('/chat'); },
  });
  const room = useV1ChatRoom(roomId);
  const messages = useV1ChatMessages(roomId);
  const send = useV1SendChatMessage(roomId);
  const setMuted = useV1SetChatRoomMuted();
  const leaveRoom = useV1LeaveChatRoom();
  const [muteError, setMuteError] = useState<string>();
  // Counts menu closings: a mute request that fails after its sheet closed must not leave an alert for the next opening.
  const menuClosings = useRef(0);
  // 채팅 사진은 크기와 무관하게 다시 그려 촬영 위치(EXIF GPS)·기기 정보를 지운다.
  const uploadImages = useV1UploadImages({ stripMetadata: true });
  const [draft, setDraft] = useState('');
  // 실패한 글을 입력창으로 되돌리려는데 쓰던 글과 합치면 한도를 넘을 때의 안내.
  const [restoreNotice, setRestoreNotice] = useState<string>();
  const [sendingImages, setSendingImages] = useState(false);
  const uploadFile = useV1UploadChatFile();
  const [sendingFile, setSendingFile] = useState(false);
  const [imageNotice, setImageNotice] = useState<string | undefined>();
  // Candidates load only while the share sheet is open, not on every room visit.
  const shareCandidates = useChatShareCandidates(room.data?.roomType === 'team' ? room.data.linkedTarget.id : null);
  // Oldest first across every loaded page; the oldest is also the outbox's history boundary.
  const items = useMemo(() => flattenChatPages(messages.data), [messages.data]);
  const serverIds = useMemo(() => ({
    messageIds: new Set(items.map((item) => item.messageId)),
    clientMessageIds: new Set(items.flatMap((item) => (item.mine && item.clientMessageId ? [item.clientMessageId] : []))),
    historyBoundary: items[0] ? { sentAt: items[0].sentAt, messageId: items[0].messageId } : null,
  }), [items]);
  // Text goes out through the outbox: the bubble shows at once and the POST settles it afterwards.
  const outbox = useChatOutbox(roomId, serverIds);
  // Read receipts name server messages only; an unconfirmed bubble has no id the server knows.
  const lastMessageId = items.at(-1)?.messageId ?? null;

  useChatReadReceipt(roomId, lastMessageId);

  const contact = room.data?.teamContact ?? null;
  // 컨택 방은 수락된 뒤에만 대화할 수 있다(서버 TEAM_CONTACT_NOT_ACCEPTED 게이트와 같은 규칙).
  const inputLockedMessage = contact
    ? contact.status === 'requested'
      ? '수락하면 대화할 수 있어요'
      : contact.status !== 'accepted'
        ? '종료된 컨택이에요'
        : undefined
    : undefined;
  // 상세는 옛 매치 쓰기 제한만 대체한다. 네트워크/서버 전송 오류는 해결되지 않았으므로 유지한다.
  const failedTexts = outbox.entries.filter((entry) => entry.status === 'failed');
  const textComposerBlock = failedTexts.reduce<ReturnType<typeof composerBlockFromSendError>>(
    (found, entry) => found ?? composerBlockFromSendError(entry.error), null);
  const sendComposerBlockedRef = useRef(false);
  sendComposerBlockedRef.current = Boolean(composerBlockFromSendError(send.error)) || textComposerBlock !== null;
  const resetSend = send.reset;
  const clearOutboxErrors = outbox.clearErrors;
  useEffect(() => {
    if (!sendComposerBlockedRef.current) return;
    resetSend();
    clearOutboxErrors((error) => composerBlockFromSendError(error) !== null);
  }, [room.dataUpdatedAt, resetSend, clearOutboxErrors]);
  // 서버가 알려 준 막힘, 또는 방금 보내다 409 로 확인된 막힘 — 방은 열어 둔 채 입력창만 안내로 바꾼다.
  const composerBlock = room.data?.composer.blockedReason ?? composerBlockFromSendError(send.error) ?? textComposerBlock;
  const readOnlyNotice = composerBlock ? describeChatComposerBlock(composerBlock) : undefined;
  // A failed older page stays on its own row with a retry; the room itself is still readable. An expired session
  // is the room's failure wherever it shows up, so it still leads to the login.
  const messagesFailed = messages.isError && (!messages.isFetchNextPageError || isUnauthenticatedError(messages.error));
  const isError = room.isError || messagesFailed;
  // 4xx 는 다시 불러와도 같은 답이라 재시도 대신 나갈 길을 준다.
  const loadErrorCause = isError ? pickChatRoomLoadError(room.error, messagesFailed ? messages.error : null) : null;
  const loadError = isError ? describeChatRoomLoadError(loadErrorCause) : null;
  const sessionExpired = isUnauthenticatedError(loadErrorCause);
  // 만료된 세션은 RequireAuth 와 같이 정리하고 로그인으로 보낸다(채팅 레이아웃은 캐시된 /auth/me 로 계속 마운트돼 있다).
  useEffect(() => {
    if (!sessionExpired) return;
    clearStoredV1SessionAfterAuthLoss('chat_room', loadErrorCause);
    disconnectV1Socket();
    replaceDocument(getLoginPathForRedirect(getCurrentRedirectPath()));
  }, [sessionExpired]);
  const isLoading = room.isPending || messages.isPending;
  const queryClient = useQueryClient();
  const answerShareRsvp = useChatShareRsvp(roomId);
  // Only the list cache can tell a team-contact room apart before the detail arrives (e.g. opened from the list).
  const loadingContact = useMemo(() => {
    if (!room.isPending) return null;
    for (const [, data] of queryClient.getQueriesData({ queryKey: v1Keys.chatRooms() })) {
      // Message pages share this key prefix; only a list row carries both fields.
      const cached = listedRooms(data).find((item) => item.roomId === roomId && 'lastMessage' in item);
      if (cached) return cached.teamContact ? { withActions: cached.teamContact.status === 'requested' } : null;
    }
    return null;
  }, [queryClient, roomId, room.isPending]);
  // 말풍선은 실제 메시지를 받아온 뒤에만 그린다 — 불러오는 동안은 스켈레톤만 보인다(예시 대화를 깔면
  // 다른 채팅방의 대화처럼 잠깐 보였다).
  const messageItems = messages.data
    ? [...items.map((message) => toChatMessageModel(message, roomId)), ...outbox.entries.map(toOutboxMessageModel)]
    : [];
  // 보내기 실패 안내. 게이트(휴대폰 인증·활동 정보) 오류는 전역 안내 창이 알려 주므로 그리지 않는다.
  const textFailure = failedTexts.findLast((entry) => !composerBlockFromSendError(entry.error));
  const sendError =
    restoreNotice
      ? restoreNotice
      : textFailure
      ? (extractErrorMessageUnlessGated(textFailure.error, SEND_FAILURE_FALLBACK) ?? undefined)
      : send.isError && !composerBlockFromSendError(send.error)
        ? (extractErrorMessageUnlessGated(send.error, SEND_FAILURE_FALLBACK) ?? undefined)
        : undefined;
  const muted = isChatRoomMuted(room.data?.me.mutedUntil);
  const leave = async () => {
    if (!(await confirm(LEAVE_CONFIRM))) return;
    try {
      await leaveRoom.mutateAsync(roomId);
    } catch (err) {
      // The menu sheet is closed by now, so the failure goes to the toast.
      const reason = extractErrorMessageUnlessGated(err, LEAVE_FAILED);
      if (reason) showToast(reason, 'info');
      return;
    }
    router.replace('/chat');
  };
  const model: ChatRoomViewModel = {
    onShareRsvp: answerShareRsvp,
    onMessageSafety: setSafety,
    onManageBlocked: () => setSafety('manage'),
    roomMenu: room.data
      ? {
          muted,
          onToggleMute: () => {
            if (setMuted.isPending) return;
            const closingsAtStart = menuClosings.current;
            setMuteError(undefined);
            setMuted.mutate({ roomId, muted: !muted }, {
              onError: (err) => {
                const reason = extractErrorMessageUnlessGated(err, MUTE_FAILED);
                if (!reason) return;
                if (menuClosings.current === closingsAtStart) setMuteError(reason);
                else showToast(reason, 'info');
              },
            });
          },
          muteError,
          onLeave: room.data.canLeave ? () => void leave() : undefined,
          onClose: () => {
            menuClosings.current += 1;
            setMuteError(undefined);
          },
        }
      : undefined,
    title: room.data?.title ?? '',
    context: room.data
      ? {
          title: room.data.linkedTarget.title,
          sub: chatRoomContextSub(room.data.roomType),
          typeLabel: chatRoomTypeLabel(room.data.roomType),
          linkLabel: room.data.linkedTarget.route ? chatRoomDestinationLabel(room.data.roomType) : null,
          href: room.data.linkedTarget.route || '/chat',
        }
      : { title: '', sub: '', href: '/chat', typeLabel: '', linkLabel: null },
    teamContact: contact,
    loadingContact,
    // An empty room has no history row, except the team room's notice that earlier talk is hidden from newcomers.
    olderHistory: messages.data && (items.length > 0 || room.data?.roomType === 'team')
      ? {
          status: messages.isFetchingNextPage ? 'loading' : messages.isFetchNextPageError ? 'error' : messages.hasNextPage ? 'more' : 'start',
          startNotice: room.data?.roomType === 'team' ? '들어오기 전 대화는 보이지 않아요' : '대화의 처음이에요',
          onLoadOlder: () => {
            if (!messages.isFetchingNextPage) void loadOlderChatMessages(queryClient, roomId, messages.fetchNextPage);
          },
        }
      : undefined,
    inputLockedMessage,
    readOnlyNotice,
    messages: messageItems,
    status: isLoading ? 'loading' : isError ? 'error' : 'ready',
    emptyTitle: loadError
      ? loadError.title
      : messages.data && items.length === 0
        ? '아직 메시지가 없어요'
        : undefined,
    emptyBody: loadError
      ? loadError.body
      : messages.data && items.length === 0
        ? inputLockedMessage ?? readOnlyNotice ?? '먼저 말을 걸어 대화를 시작해 보세요'
        : undefined,
    draft,
    sending: send.isPending,
    sendError,
    sendGated: send.isError && isGloballyHandledError(send.error),
    sentSignal: outbox.confirmedCount,
    onDraftChange: (value) => {
      setRestoreNotice(undefined);
      setDraft(value);
    },
    // Until the viewer is known there is no sender to file the bubble under, so sending waits (the button stays disabled).
    onSend: outbox.ready ? () => {
      const content = draft.trim();
      if (!content || chatMessageLength(content) > CHAT_MESSAGE_MAX_LENGTH) return;
      // 말풍선이 바로 뜨므로 입력칸도 바로 비운다. 실패하면 그 말풍선에서 다시 보내거나 지운다.
      if (outbox.send(content)) setDraft('');
    } : undefined,
    onRetryMessage: outbox.retry,
    onDiscardMessage: outbox.discard,
    // 다시 보내도 같은 답인 실패(4xx)는 글을 입력창으로 돌려 고치게 한다. 쓰던 글이 있으면 그 뒤에 붙인다.
    onRestoreMessage: (id) => {
      const entry = failedTexts.find((candidate) => candidate.clientId === id);
      if (!entry) return;
      const restored = draft.trim() ? `${draft.trimEnd()}\n${entry.content}` : entry.content;
      if (chatMessageLength(restored) > CHAT_MESSAGE_MAX_LENGTH) {
        setRestoreNotice('쓰던 글과 합치면 너무 길어요. 쓰던 글을 먼저 보내거나 줄인 뒤 다시 눌러 주세요.');
        return;
      }
      setRestoreNotice(undefined);
      setDraft(restored);
      outbox.discard(id);
    },
    // 사진마다 "올리기 → 보내기"를 차례로 한다 — 말풍선이 사진별로 올라가고(카카오톡처럼), 중간에 실패해도
    // 몇 장이 갔는지 정확히 알려 다시 고를 때 앞 사진이 중복되지 않으며, 올리기만 되고 안 보내진 사진이 쌓이지 않는다.
    onPickImages: async (files) => {
      if (sendingImages || files.length === 0) return;
      const picked = files.slice(0, MAX_CHAT_IMAGES);
      setImageNotice(undefined);
      setSendingImages(true);
      let sent = 0;
      try {
        for (const file of picked) {
          const { urls } = await uploadImages.mutateAsync([file]);
          if (!urls[0]) throw new Error('사진을 올리지 못했어요. 다시 시도해 주세요.');
          await send.mutateAsync({ imageUrl: urls[0] });
          sent += 1;
        }
        if (files.length > MAX_CHAT_IMAGES) {
          setImageNotice(`사진은 한 번에 ${MAX_CHAT_IMAGES}장까지 보낼 수 있어요. 앞의 ${MAX_CHAT_IMAGES}장만 보냈어요.`);
        }
      } catch (err) {
        const reason = extractErrorMessageUnlessGated(err, '사진을 보내지 못했어요. 다시 시도해 주세요.');
        if (sent > 0) setImageNotice(`사진 ${picked.length}장 중 ${sent}장만 보냈어요.${reason ? ` ${reason}` : ''}`);
        else if (reason) setImageNotice(reason);
      } finally {
        setSendingImages(false);
      }
    },
    sendingImages,
    // 파일(Task 181 ③): 올리기 → 보내기. 10MB 넘는 파일은 올리기 전에 막는다(서버도 막지만 기다리지 않게).
    onPickFile: async (file: File) => {
      if (sendingFile) return;
      setImageNotice(undefined);
      if (file.size > CHAT_FILE_MAX_BYTES) {
        setImageNotice('파일은 10MB까지 보낼 수 있어요.');
        return;
      }
      setSendingFile(true);
      try {
        const uploaded = await uploadFile.mutateAsync(file);
        await send.mutateAsync({ fileId: uploaded.fileId });
      } catch (err) {
        const reason = extractErrorMessageUnlessGated(err, '파일을 보내지 못했어요. 다시 시도해 주세요.');
        if (reason) setImageNotice(reason);
      } finally {
        setSendingFile(false);
      }
    },
    sendingFile,
    imageNotice,
    share: {
      open: shareCandidates.open,
      onOpen: () => shareCandidates.setOpen(true),
      onClose: () => shareCandidates.setOpen(false),
      status: shareCandidates.status,
      schedules: shareCandidates.schedules,
      matches: shareCandidates.matches,
      teamMatches: shareCandidates.teamMatches,
      teams: shareCandidates.teams,
      onPick: (candidate: ChatShareCandidate) => {
        shareCandidates.setOpen(false);
        setImageNotice(undefined);
        send.mutate(
          { share: { kind: candidate.kind, targetId: candidate.targetId } },
          {
            onError: (err) => {
              const reason = extractErrorMessageUnlessGated(err, '공유하지 못했어요. 다시 시도해 주세요.');
              if (reason) setImageNotice(reason);
            },
          },
        );
      },
      onRetry: shareCandidates.retry,
    },
    errorBack: loadError && !loadError.retryable ? { href: '/chat', label: '채팅 목록으로' } : undefined,
    onRetry: loadError?.retryable
      ? () => {
          room.refetch();
          messages.refetch();
        }
      : undefined,
  };

  return <><ChatRoomPageView model={model} listModel={listVisible ? listModel : null} roomId={roomId} />{safety ? <ChatSafetyDialog roomId={roomId} target={safety === 'manage' ? null : safety} onClose={() => setSafety(null)} /> : null}{ConfirmModal}{toast}</>;
}

export function NotificationsPageClient() {
  const router = useRouter();
  const [readAllToastVisible, setReadAllToastVisible] = useState(false);
  const [readErrorVisible, setReadErrorVisible] = useState(false);
  // Raised by a direct-navigation tap until it fails or this page goes away, so a second tap cannot start a second navigation.
  const leavingRef = useRef(false);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    // A page restored from the back/forward cache keeps its state, including a raised leavingRef.
    const releaseOnRestore = (event: PageTransitionEvent) => {
      if (event.persisted) leavingRef.current = false;
    };
    window.addEventListener('pageshow', releaseOnRestore);
    return () => {
      mountedRef.current = false;
      leavingRef.current = false;
      window.removeEventListener('pageshow', releaseOnRestore);
    };
  }, []);
  // "더 보기" 무한 목록 — useV1MyMatchesInfinite/MyMatchesPageClient 와 동일한 패턴.
  const query = useV1NotificationsInfinite();
  const read = useV1ReadNotification();
  const readAll = useV1ReadAllNotifications();

  const flashReadError = () => {
    setReadErrorVisible(true);
    window.setTimeout(() => setReadErrorVisible(false), 3000);
  };

  // 더 보기 실패는 이미 받은 목록을 지우지 않는다 — 전체 에러는 첫 페이지 실패일 때만.
  const status: NotificationsViewModel['status'] = query.isPending
    ? 'loading'
    : query.isError && !query.data
      ? 'error'
      : 'ready';

  // 로딩·에러 중에는 빈 배열을 유지하되 EmptyState를 노출하지 않는다.
  // ready 상태에서만 실제 알림이 없는지 판정한다. 페이지 경계에서 항목이 겹쳐 올 수 있어
  // (invalidate 후 재조회 등) notificationId 기준으로 중복을 제거한다(my-matches-client.tsx 선례).
  const byId = new Map<string, V1Notification>();
  if (status === 'ready' && query.data) {
    for (const item of query.data.pages.flatMap((page) => page.items)) {
      if (!byId.has(item.notificationId)) byId.set(item.notificationId, item);
    }
  }
  const notifications = [...byId.values()].map(toNotificationModel);

  const model: NotificationsViewModel = {
    status,
    onRetry: query.isError ? () => query.refetch() : undefined,
    // unreadCount는 페이지네이션과 무관한 전체 미읽음 수 — 서버가 매 페이지 응답에 동일하게
    // 채워 준다(첫 페이지 값을 쓴다. "모두 읽음" 후에는 무효화로 모든 페이지가 다시 조회돼 0이 된다).
    unreadCount: typeof query.data?.pages[0]?.unreadCount === 'number' ? query.data.pages[0].unreadCount : 0,
    notifications,
    readAllPending: readAll.isPending,
    readAllToastVisible,
    readErrorVisible,
    onReadAll: () =>
      readAll.mutate(
        {},
        {
          onSuccess: () => {
            setReadAllToastVisible(true);
            window.setTimeout(() => setReadAllToastVisible(false), 2200);
          },
          onError: flashReadError,
        },
      ),
    // 시트를 여는 카드 탭: 읽음 처리·분석만 한다. 이동(onNavigate)은 시트 CTA 가 맡는다.
    onOpen: (notification) => {
      trackEvent('notification_click', { type: notification.type });
      if (notification.unread) read.mutate(notification.id, { onError: flashReadError });
    },
    onNavigate: (notification) => router.push(notification.href),
    onGo: async (notification) => {
      if (leavingRef.current) return;
      leavingRef.current = true;
      trackEvent('notification_click', { type: notification.type });
      trackControl('notification_go');
      const readFailed = notification.unread && (await readOutcome(read.mutateAsync(notification.id))) === 'failed';
      // The reader may have gone elsewhere (tab bar, back) while the read was in flight; do not override that.
      if (!mountedRef.current) return;
      if (readFailed) {
        // Still on this page, so the failure can be shown here and the next tap retries.
        leavingRef.current = false;
        flashReadError();
        return;
      }
      router.push(notification.href);
    },
    hasNext: query.hasNextPage,
    loadMorePending: query.isFetchingNextPage,
    loadMoreError: query.isFetchNextPageError,
    // Same condition as the button's disabled state — a background refetch must not swallow the tap.
    onLoadMore: () => { if (!query.isFetchingNextPage) void query.fetchNextPage(); },
  };

  return <NotificationsPageView model={model} />;
}

/** How long a direct-navigation tap waits for the read request before leaving anyway. */
const READ_WAIT_MS = 300;

/**
 * Callbacks passed to `mutate` are dropped once the page unmounts, and the page is gone as soon as navigation
 * starts, so a failed read can only be reported if it fails while we are still here. Waits briefly:
 * 'failed' keeps the reader on the page, 'ok'/'slow' lets navigation go (a slow read that fails later just
 * leaves the notification unread).
 */
async function readOutcome(read: Promise<unknown>): Promise<'ok' | 'failed' | 'slow'> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const slow = new Promise<'slow'>((resolve) => {
    timer = setTimeout(() => resolve('slow'), READ_WAIT_MS);
  });
  try {
    return await Promise.race([read.then(() => 'ok' as const, () => 'failed' as const), slow]);
  } finally {
    clearTimeout(timer);
  }
}

function toChatRoomModel(room: V1ChatRoom): Omit<ChatRoomModel, 'actionPending' | 'onTogglePin' | 'onToggleMute' | 'onLeave'> {
  const type = chatRoomTypeLabel(room.roomType);
  return {
    id: room.roomId,
    title: room.title,
    type,
    href: room.linkedTarget.route ?? '/chat',
    contactStatus: room.teamContact?.status,
    contactNeedsReply: room.teamContact?.status === 'requested' && room.teamContact.mySide === 'to',
    linkedTargetCancelled: room.linkedTargetCancelled,
    last: room.lastMessage?.contentPreview ?? '아직 메시지가 없어요',
    time: room.lastMessage ? formatChatListTimestamp(room.lastMessage.sentAt) : '',
    unread: room.unreadCount,
    pinned: room.pinned,
    muted: room.muted,
    initials: displayInitials(room.title, { fallback: '채' }),
    avatarUrl: CHAT_AVATARS[type],
  };
}

const SEND_FAILURE_FALLBACK = '메시지를 전송하지 못했어요. 다시 시도해 주세요.';

/** An unconfirmed bubble reads as the viewer's own; a confirmed one waits for the list to take its place. */
function toOutboxMessageModel(entry: ChatOutboxEntry): ChatRoomViewModel['messages'][number] {
  return {
    id: entry.clientId,
    who: 'me',
    senderId: entry.senderUserId ?? 'me',
    label: '나',
    body: entry.content,
    sentAt: entry.sentAt,
    delivery: entry.status === 'sent' ? undefined : entry.status,
    retryable: entry.status === 'failed' ? isRetryableFailure(entry.error) : undefined,
  };
}

/** 같은 글을 다시 보내 볼 만한 실패인가. 막힌 방·게이트 안내는 글이 아니라 바깥에서 풀리므로 원래 동작(다시 보내기)을 둔다. */
function isRetryableFailure(error: unknown): boolean {
  return isTransientFailure(error) || isGloballyHandledError(error) || composerBlockFromSendError(error) !== null;
}
/** 서버 채팅 파일 한도(CHAT_FILE_MAX_BYTES)와 같게. */
const CHAT_FILE_MAX_BYTES = 10 * 1024 * 1024;

function toChatMessageModel(message: V1ChatMessage, roomId: string): ChatRoomViewModel['messages'][number] {
  if (message.messageType === 'system') {
    return {
      id: message.messageId,
      who: 'system',
      senderId: 'system',
      label: '',
      body: message.content ?? '',
      sentAt: message.sentAt,
    };
  }

  // A kind this bundle does not know (a newer server) is left out: the text, or the placeholder body, shows instead.
  const shareCard = message.shareCard && isChatShareKind(message.shareCard.kind) ? message.shareCard : null;

  return {
    id: message.messageId,
    who: message.mine ? 'me' : 'other',
    senderId: message.sender.userId,
    unreadCount: message.mine && message.unreadCount ? message.unreadCount : undefined,
    label: message.mine ? '나' : message.sender.displayName,
    body: message.content ?? '삭제된 메시지예요.',
    sentAt: message.sentAt,
    ...(message.messageType === 'image'
      ? {
          kind: 'image' as const,
          imageUrl: message.imageUrl ?? null,
          // 숨김·삭제면 content 가 null 이라 위 '삭제된 메시지예요.' 가 남고, 업로드만 지워졌으면 이 문구다.
          ...(message.content !== null && !message.imageUrl ? { body: UNAVAILABLE_PHOTO_TEXT } : {}),
        }
      : message.messageType === 'file'
        ? {
            kind: 'file' as const,
            file: message.file
              ? { name: message.file.name, sizeLabel: formatFileSize(message.file.size), href: chatMessageFileUrl(roomId, message.messageId) }
              : null,
          }
      : message.messageType === 'share'
        ? {
            kind: 'share' as const,
            share: shareCard ? toChatShareCardModel(shareCard) : null,
          }
        : shareCard
          ? {
              share: toChatShareCardModel(shareCard),
              ...(message.content !== null && isAddressOnlyText(message.content) ? { textIsAddress: true } : {}),
            }
          : {}),
  };
}

function toNotificationModel(notification: V1Notification): NotificationModel {
  const href = normalizeNotificationHref(notification.target?.route, notification.type);
  return {
    id: notification.notificationId,
    type: notification.type,
    group: formatNotificationGroup(notification.createdAt),
    title: notification.title,
    body: notification.body ?? '',
    time: formatRelative(notification.createdAt),
    ...(notification.mergedCount > 1 ? { mergedLabel: `새 메시지 ${notification.mergedCount}개` } : {}),
    unread: notification.status !== 'read',
    href,
    actionLabel: notification.type === 'chat' ? '채팅 열기' : '보기',
  };
}

function formatNotificationGroup(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const now = new Date();
  if (date.toDateString() === now.toDateString()) return '오늘';

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return '어제';

  return date.toLocaleDateString('ko-KR', { month: 'long', day: 'numeric', weekday: 'short' });
}

function formatRelative(value?: string) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('ko-KR', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
}
