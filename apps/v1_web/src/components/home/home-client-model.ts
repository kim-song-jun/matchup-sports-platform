import type { V1Home, V1Notice, V1Popup } from '@/types/api';
import type { HomeNotice, HomePopup, HomeViewModel } from './home.types';
import { formatCardDate as formatDate } from '@/lib/date-utils';

export function withoutHomeContent(model: HomeViewModel): HomeViewModel {
  return {
    ...model,
    signedOut: true,
    hasNewNotification: false,
    chatUnreadCount: 0,
    popup: null,
    notices: [],
  };
}

export function toHomeModel(home: V1Home, fallback: HomeViewModel, chatUnreadCount: number): HomeViewModel {
  return {
    ...fallback,
    signedOut: !home.viewer?.authenticated,
    network: false,
    hasNewNotification: (home.notifications?.unreadCount ?? 0) > 0,
    chatUnreadCount,
    teamActivity: home.teamActivity ?? null,
    popup: normalizePopup(home.popup),
    notices: normalizeNotices(home),
  };
}

function normalizePopup(popup: V1Popup | null | undefined): HomePopup | null {
  if (!popup) return null;

  return {
    id: popup.popupId,
    title: popup.title,
    body: popup.body,
    trailing: popup.publishedAt ? formatDate(popup.publishedAt) : '팝업',
    linkUrl: popup.linkUrl,
    linkLabel: popup.linkLabel,
  };
}

function normalizeNotices(home: V1Home) {
  const notices = Array.isArray(home.notices) ? home.notices : [];
  if (notices.length) return notices.map(toHomeNotice);
  return [];
}

function toHomeNotice(notice: V1Notice): HomeNotice {
  return {
    id: notice.noticeId ?? notice.id ?? 'notice',
    title: notice.title,
    summary: notice.category ?? notice.audience ?? '공지',
    trailing: formatDate(notice.publishedAt),
    body: notice.body?.trim() || undefined,
  };
}
