import type { ChatShareCardModel } from '@/lib/chat-share-card';
import type { V1ChatRoomTeamContact, V1ChatSharePickableKind } from '@/types/api';
import type { ChatShareRsvpAnswer } from './use-chat-share-rsvp';

export type ChatRoomModel = {
  id: string;
  title: string;
  type: '개인매치' | '팀매치' | '팀' | '팀컨택';
  href: string;
  /** 팀컨택 방의 컨택 상태(표시값). 다른 방 종류는 undefined. */
  contactStatus?: V1ChatRoomTeamContact['status'];
  /** 받는 팀 운영진이 아직 답하지 않은 요청 — 목록에서 "답장 필요" 로 강조한다. */
  contactNeedsReply?: boolean;
  /** 연결된 개인매치가 취소됨 — 목록 제목 옆 '취소됨' 배지. */
  linkedTargetCancelled?: boolean;
  last: string;
  time: string;
  unread: number;
  pinned?: boolean;
  /** 이 방의 알림을 꺼 둠 — 제목 옆 종 아이콘과 회색 안 읽은 숫자로 보인다(숫자는 계속 올라간다). */
  muted?: boolean;
  initials: string;
  avatarUrl?: string;
  /** 고정·알림·나가기 중 하나가 진행 중이면 밀기 버튼을 잠근다. */
  actionPending?: boolean;
  onTogglePin?: () => void;
  onToggleMute?: () => void;
  /** 서버가 나갈 수 있다고 한 방에만 있다 — 없으면 밀기 버튼에 「나가기」를 그리지 않는다. */
  onLeave?: () => void;
};

export type ChatListViewModel = {
  /** count 는 '전체'와 선택된 카테고리에만 있다 — 나머지는 첫 페이지만 세는 값이라 목록과 어긋나 보여 주지 않는다. */
  categories: Array<{
    label: ChatRoomModel['type'] | '전체';
    count?: number;
    /** `count` 보다 방이 더 있다 — 숫자 뒤에 `+` 를 붙인다. */
    hasMore?: boolean;
    active?: boolean;
    onSelect?: () => void;
    /** Analytics attributes for the chip; absent for chips the click registry has no option for. */
    tracking?: Record<string, string>;
  }>;
  pinnedRooms: ChatRoomModel[];
  rooms: ChatRoomModel[];
  /** 위 방들 말고도 방이 더 있다 — 「채팅방」 숫자 뒤에 `+` 를 붙인다. */
  hasMoreRooms?: boolean;
  /** 다음 방 묶음을 받는 「더 보기」. 받을 묶음이 없거나 목록 자체를 읽지 못했으면 없다. */
  loadMore?: { pending: boolean; failed: boolean; onLoad: () => void };
  status?: 'loading' | 'error' | 'ready';
  emptyTitle?: string;
  emptyBody?: string;
  emptyHref?: string;
  onRetry?: () => void;
  /**
   * 팀컨택 필터에서만 존재. 거절·철회·만료로 보관(archived)된 컨택 방을 "종료된 컨택 보기" 로
   * 펼쳐 본다 — 기본 목록에서는 자동으로 치워지므로 이력은 여기서만 닿는다.
   */
  endedContacts?: {
    visible: boolean;
    onToggle: () => void;
    rooms: ChatRoomModel[];
    status: 'loading' | 'error' | 'ready';
    errorMessage?: string;
    onRetry?: () => void;
  };
  /**
   * 끝났고 3일 넘게 조용한 매치 방 묶음(서버 `section=ended`). 위 목록 아래에 접힌 채로 있다가 펼치면 그 방들이 보인다.
   * `count` 는 방을 받기 전에 머리글에 쓰는 개수이고, 0 이면 이 값 자체가 없다.
   */
  endedMatches?: {
    count: number;
    visible: boolean;
    onToggle: () => void;
    rooms: ChatRoomModel[];
    status: 'loading' | 'error' | 'ready';
    errorMessage?: string;
    onRetry?: () => void;
    hasMore: boolean;
    loadingMore: boolean;
    loadMoreFailed: boolean;
    onLoadMore: () => void;
  };
};

/** One row of the share sheet. With `blockedReason` the row cannot be sent to this room and shows the reason instead. */
export type ChatShareCandidate = {
  kind: V1ChatSharePickableKind;
  targetId: string;
  title: string;
  when: string | null;
  sub: string | null;
  blockedReason?: string;
};

/** Share sheet; the four lists load only while it is open. */
export type ChatShareSheetModel = {
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
  status: 'loading' | 'error' | 'ready';
  schedules: ChatShareCandidate[];
  matches: ChatShareCandidate[];
  teamMatches: ChatShareCandidate[];
  teams: ChatShareCandidate[];
  onPick: (candidate: ChatShareCandidate) => void;
  onRetry?: () => void;
};

export type ChatOlderHistoryModel = {
  /** more: 더 있음 · loading: 불러오는 중 · error: 실패(자동으로 다시 부르지 않는다) · start: 처음에 닿음. */
  status: 'more' | 'loading' | 'error' | 'start';
  /** 처음에 닿았을 때의 안내 — 팀 채팅은 입장한 뒤의 대화만 보인다(H2, 서버 visibleFromAt). */
  startNotice: string;
  onLoadOlder: () => void;
};

export type ChatRoomViewModel = {
  onMessageSafety?: (message: { id: string; label: string }) => void;
  onManageBlocked?: () => void;
  /** Room menu rows that need the loaded room: the per-room notification switch and leaving. Absent until the room is loaded. */
  roomMenu?: {
    /** True while this room's notifications are off. */
    muted: boolean;
    onToggleMute: () => void;
    /** Why the last switch change failed; cleared by the next change or `onClose`. */
    muteError?: string;
    /** Absent for a room that cannot be left (team chat). */
    onLeave?: () => void;
    /** The menu was dismissed. */
    onClose: () => void;
  };
  title: string;
  /** typeLabel·linkLabel 은 데스크톱 방 헤더(종류 칩 + 상세 링크)용, sub 는 모바일 연결 카드용이다. linkLabel 이 null 이면 링크가 없다. */
  context: { title: string; sub: string; href: string; typeLabel: string; linkLabel: string | null };
  /** 팀컨택 방이면 상단 컨텍스트 카드 대신 상태 카드를 그린다. */
  teamContact?: V1ChatRoomTeamContact | null;
  /** 상세를 받기 전에 목록 캐시로 팀컨택 방임을 알면, 불러오는 동안 그 상태 카드 크기의 자리를 잡는다. */
  loadingContact?: { withActions: boolean } | null;
  /** 값이 있으면 입력창을 잠그고 이 문구를 placeholder 로 보여준다(수락 전·종료된 컨택). */
  inputLockedMessage?: string;
  /** 값이 있으면 입력창 대신 이 안내를 보이는 읽기 전용 방이다(메시지는 그대로 읽힌다). */
  readOnlyNotice?: string;
  messages: Array<{
    id: string;
    who: 'me' | 'other' | 'system';
    senderId: string;
    label: string;
    body: string;
    sentAt: string;
    unreadCount?: number;
    /** 내가 보낸 텍스트 중 서버가 아직 받지 않은 말풍선 — 보내는 중이거나 전송에 실패한 것. 서버에 있는 메시지에는 없다. */
    delivery?: 'sending' | 'failed';
    /** 실패한 말풍선(`delivery: 'failed'`)에서, 같은 글을 그대로 다시 보내 볼 만한 실패(네트워크·서버·요청 시간·요청량)인가. false 면 입력창으로 되돌려 고친 뒤 보낸다. */
    retryable?: boolean;
    /** 사진 메시지. `imageUrl` 이 null 이면 볼 수 없는 사진(숨김·삭제·업로드 삭제). */
    kind?: 'image' | 'share' | 'file';
    imageUrl?: string | null;
    /** Share card; without it (hidden or deleted) only the body's placeholder text shows. A text message has one when its address became a card. */
    share?: ChatShareCardModel | null;
    /** A text message whose body is only the address its card was made from: the card stands alone, without a text bubble. */
    textIsAddress?: boolean;
    /** 파일 메시지 — 이름·크기·받기 경로(참여자 인증). 없으면(숨김·삭제) body 대체 문구만 보인다. */
    file?: { name: string; sizeLabel: string; href: string } | null;
  }>;
  status?: 'loading' | 'error' | 'ready';
  emptyTitle?: string;
  emptyBody?: string;
  draft?: string;
  sending?: boolean;
  /** 보내기 실패 문구 — 서버·연결 이유가 있으면 그 문장, 없으면 기본 안내. 실패가 없으면 undefined. */
  sendError?: string;
  /** 게이트(휴대폰 인증·활동 정보) 안내 창이 따로 알리는 보내기 실패 — 오류 줄은 비우되 「전송 완료」로 읽히면 안 된다. */
  sendGated?: boolean;
  /** 텍스트 메시지를 서버가 받을 때마다 늘어난다 — 전송 버튼의 「전송 완료」 표시를 한 번씩 띄운다. */
  sentSignal?: number;
  onDraftChange?: (value: string) => void;
  onSend?: () => void;
  /** 전송에 실패한 말풍선(`delivery: 'failed'`)을 같은 내용으로 다시 보낸다 / 지운다 / 입력창으로 되돌린다. */
  onRetryMessage?: (id: string) => void;
  onDiscardMessage?: (id: string) => void;
  onRestoreMessage?: (id: string) => void;
  /** + 패널에서 고른 사진(앨범·카메라). 없으면 + 가 비활성이다. */
  onPickImages?: (files: File[]) => void;
  /** 사진 업로드·전송 중. */
  sendingImages?: boolean;
  /** + 패널의 "파일"에서 고른 문서(Task 181 ③). 없으면 칸이 안 보인다. */
  onPickFile?: (file: File) => void;
  /** 파일 업로드·전송 중. */
  sendingFile?: boolean;
  /** 사진·공유 전송 실패·안내 문구. */
  imageNotice?: string;
  /** The + panel's "공유" tile; without it the tile is hidden. */
  share?: ChatShareSheetModel;
  /** Sends the answer of a team schedule card's 참석·미정·불참 buttons; without it those cards only show the answer. */
  onShareRsvp?: ChatShareRsvpAnswer;
  onRetry?: () => void;
  /** 다시 불러와도 소용없는 막힘(권한 없음)일 때 재시도 대신 돌아갈 곳. */
  errorBack?: { href: string; label: string };
  /** 대화 맨 위 줄 — 이전 대화 불러오기(위로 올리면 자동, 키보드는 버튼)와 처음에 닿았을 때의 안내. 메시지가 없으면 없다. */
  olderHistory?: ChatOlderHistoryModel;
};

export type NotificationModel = {
  id: string;
  /** 원본 알림 타입(예: chat, team_application_accepted). GA 이벤트 파라미터 용도. */
  type: string;
  group: string;
  title: string;
  body: string;
  time: string;
  /** 채팅 알림 한 줄에 합쳐진 메시지가 둘 이상일 때의 꼬리 문구(예: 새 메시지 3개). */
  mergedLabel?: string;
  unread: boolean;
  href: string;
  actionLabel: string;
};

export type NotificationsViewModel = {
  unreadCount: number;
  notifications: NotificationModel[];
  /** API 로딩/에러 상태. 뷰에서 loading/error 분기에 사용 */
  status?: 'loading' | 'error' | 'ready';
  onRetry?: () => void;
  readAllPending?: boolean;
  readAllToastVisible?: boolean;
  /** 모두 읽기·읽음 처리가 실패했을 때 잠깐 띄우는 오류 안내. */
  readErrorVisible?: boolean;
  onReadAll?: () => void;
  /** "더 보기" — my-matches-page-view.tsx MyMatchesPageView 와 동일한 무한 목록 패턴. */
  hasNext?: boolean;
  loadMorePending?: boolean;
  loadMoreError?: boolean;
  onLoadMore?: () => void;
  /** 알림 카드 탭 — 읽음 처리·분석 이벤트만 담당하고, 화면 이동은 onNavigate가 맡는다. */
  onOpen?: (notification: NotificationModel) => void;
  /** 상세 시트의 CTA — 알림 대상 화면으로 이동한다. */
  onNavigate?: (notification: NotificationModel) => void;
  /** 시트가 카드보다 더 보여 줄 글이 없는 카드 탭 — 시트 없이 읽음 처리 → 분석 → 이동까지 한 번에 맡는다(onOpen·onNavigate 는 부르지 않는다). */
  onGo?: (notification: NotificationModel) => void;
};
