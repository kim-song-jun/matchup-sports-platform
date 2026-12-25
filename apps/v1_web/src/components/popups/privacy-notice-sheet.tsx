'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { ChartColumn, FileText, Megaphone, MessageCircle, Server, ShieldCheck, type LucideIcon } from 'lucide-react';
import { getPendingSocialSignupRoute } from '@/components/auth/social-signup-access';
import { useNativeAppUpdateGateOpen } from '@/components/providers/native-app-update-gate';
import { BottomSheet } from '@/components/v1-ui/bottom-sheet';
import { useV1AcknowledgePrivacyNotice, useV1AuthMe, useV1PrivacyNotice } from '@/hooks/use-v1-app-shell';
import { formatKstKoreanDate } from '@/lib/date-utils';
import { extractErrorMessage } from '@/lib/error-message';
import { overlayLinkClick } from '@/lib/overlay-history';
import { hasStoredV1Session } from '@/lib/session-storage';
import type { V1PrivacyNotice } from '@/types/api';

export const PRIVACY_POLICY_FULL_TEXT_HREF = '/terms?document=privacy';
const DISMISSED_KEY_PREFIX = 'teameet:v1:privacy-notice:dismissed:';

// Sign-in, signup, terms and operator consoles never carry the notice; it waits for the next app screen.
const EXCLUDED_PATH_PREFIXES = ['/terms', '/login', '/signup', '/onboarding', '/auth', '/callback', '/account-deletion', '/admin', '/tournament-ops'];

const ICONS: Record<string, LucideIcon> = {
  shield: ShieldCheck,
  server: Server,
  message: MessageCircle,
  chart: ChartColumn,
  megaphone: Megaphone,
};

export function isPrivacyNoticeExcludedPath(pathname: string | null) {
  if (!pathname) return true;
  return EXCLUDED_PATH_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

/** One notice for one member: another member signing in on the same tab is asked again. */
function noticeKeyOf(memberId: string, documentId: string) {
  return `${memberId}:${documentId}`;
}

/** Closing without "확인했어요" hides the notice for this visit only (the tab's session); the next visit asks again. */
function readDismissed(noticeKey: string) {
  try {
    return window.sessionStorage.getItem(`${DISMISSED_KEY_PREFIX}${noticeKey}`) === '1';
  } catch (error) {
    console.warn('처리방침 안내를 닫은 기록을 읽지 못했어요.', error);
    return false;
  }
}

function rememberDismissed(noticeKey: string) {
  try {
    window.sessionStorage.setItem(`${DISMISSED_KEY_PREFIX}${noticeKey}`, '1');
  } catch (error) {
    console.warn('처리방침 안내를 닫은 기록을 저장하지 못했어요. 이번 화면에서만 닫아요.', error);
  }
}

export type PrivacyNoticeTurn = {
  /** Notices and ads must wait while this is false: the privacy notice goes first. */
  done: boolean;
  sheet: ReactNode;
};

/**
 * Decides whether the privacy policy change notice shows on this screen and renders it. The server answers
 * "no notice" for members owing a re-consent and for an operator viewing a member's screen.
 */
export function usePrivacyNoticeTurn(pathname: string | null): PrivacyNoticeTurn {
  const [hasSession, setHasSession] = useState<boolean | null>(null);
  useEffect(() => {
    setHasSession(hasStoredV1Session());
  }, [pathname]);
  const authMe = useV1AuthMe({ enabled: hasSession === true, retry: false });
  const updateGateOpen = useNativeAppUpdateGateOpen();
  const account = hasSession ? authMe.data : undefined;
  const excluded = isPrivacyNoticeExcludedPath(pathname);
  const eligible = Boolean(account)
    && account?.termsCompliance?.compliant !== false
    && getPendingSocialSignupRoute(account?.user.onboardingStatus) === null
    && !excluded;
  const query = useV1PrivacyNotice({ enabled: eligible });
  const notice = eligible && account && query.data?.required ? query.data.notice : null;
  const noticeKey = notice && account ? noticeKeyOf(account.user.id, notice.documentId) : null;

  const [dismissedKey, setDismissedKey] = useState<string | null>(null);
  const [checkedKey, setCheckedKey] = useState<string | null>(null);
  useEffect(() => {
    if (!noticeKey) return;
    if (readDismissed(noticeKey)) setDismissedKey(noticeKey);
    setCheckedKey(noticeKey);
  }, [noticeKey]);

  const open = noticeKey !== null
    && checkedKey === noticeKey
    && dismissedKey !== noticeKey
    && !updateGateOpen;

  // Leaving the screen (a tab, a link, back) closes the sheet without a record, for the rest of the visit.
  // The screen it opened on is kept apart from `notice`, which a move to an excluded screen clears in the same render.
  const shownRef = useRef<{ noticeKey: string; pathname: string | null } | null>(null);
  useEffect(() => {
    const shown = shownRef.current;
    if (shown && shown.pathname !== pathname) {
      shownRef.current = null;
      rememberDismissed(shown.noticeKey);
      setDismissedKey(shown.noticeKey);
      return;
    }
    if (!open || !noticeKey) shownRef.current = null;
    else if (!shown) shownRef.current = { noticeKey, pathname };
  }, [noticeKey, open, pathname]);

  const sessionUnknown = hasSession === null || (hasSession && authMe.isPending);
  const lookupPending = eligible && query.isPending;
  const waitingForCheck = noticeKey !== null && checkedKey !== noticeKey;
  const waiting = !excluded && (sessionUnknown || lookupPending || waitingForCheck || open || Boolean(notice && updateGateOpen));

  const dismiss = () => {
    if (!noticeKey) return;
    rememberDismissed(noticeKey);
    setDismissedKey(noticeKey);
  };

  return {
    done: !waiting,
    sheet: open && notice && noticeKey ? (
      <PrivacyNoticeSheet notice={notice} noticeKey={noticeKey} pathname={pathname ?? ''} onDismiss={dismiss} />
    ) : null,
  };
}

function PrivacyNoticeSheet({ notice, noticeKey, pathname, onDismiss }: {
  notice: V1PrivacyNotice;
  noticeKey: string;
  pathname: string;
  onDismiss: () => void;
}) {
  const acknowledge = useV1AcknowledgePrivacyNotice();
  return (
    <BottomSheet
      open
      title="개인정보처리방침이 바뀌었어요"
      onClose={onDismiss}
      pending={acknowledge.isPending}
    >
      <PrivacyNoticeSheetContent
        notice={notice}
        pending={acknowledge.isPending}
        error={acknowledge.isError ? extractErrorMessage(acknowledge.error, '확인 기록을 남기지 못했어요. 잠시 후 다시 눌러 주세요.') : null}
        onAcknowledge={() => acknowledge.mutate(notice.documentId)}
        onOpenFullText={(event) => {
          // The route change closes the sheet; storing first keeps it closed when the member comes back.
          rememberDismissed(noticeKey);
          overlayLinkClick(PRIVACY_POLICY_FULL_TEXT_HREF, pathname, onDismiss)(event);
        }}
      />
    </BottomSheet>
  );
}

export function PrivacyNoticeSheetContent({
  notice,
  pending,
  error,
  onAcknowledge,
  onOpenFullText,
}: {
  notice: V1PrivacyNotice;
  pending: boolean;
  error: string | null;
  onAcknowledge: () => void;
  onOpenFullText: (event: MouseEvent) => void;
}) {
  const effectiveDate = formatKstKoreanDate(notice.effectiveAt);
  const meta = [
    effectiveDate ? `${effectiveDate}부터 적용돼요` : null,
    notice.items.length > 0 ? `바뀐 내용 ${notice.items.length}가지` : null,
  ].filter(Boolean).join(' · ');

  return (
    <>
      {meta ? <p className="tm-text-caption mb-4" style={{ color: 'var(--text-caption)' }}>{meta}</p> : null}
      {notice.items.length > 0 ? (
        <ul className="m-0 grid list-none gap-3 p-0">
          {notice.items.map((item) => {
            const Icon = ICONS[item.icon] ?? FileText;
            return (
              <li key={item.title} className="grid grid-cols-[32px_minmax(0,1fr)] items-start gap-3">
                <span
                  aria-hidden="true"
                  className="tm-on-tint grid size-8 place-items-center rounded-full"
                  style={{ background: 'var(--surface-soft)', color: 'var(--text-body)' }}
                >
                  <Icon size={17} />
                </span>
                <div>
                  <b className="block text-[length:var(--font-size-body-sm)] font-bold leading-5" style={{ color: 'var(--text-strong)' }}>
                    {item.title}
                  </b>
                  <span className="block text-[length:var(--font-size-label)] font-medium leading-5" style={{ color: 'var(--text-body)' }}>
                    {item.body}
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      ) : notice.changeSummary ? (
        <p className="tm-text-label" style={{ color: 'var(--text-body)' }}>{notice.changeSummary}</p>
      ) : null}
      {error ? (
        <p role="alert" className="tm-text-caption mt-4" style={{ color: 'var(--red700)' }}>{error}</p>
      ) : null}
      <div className="mt-5 flex gap-2">
        <Link
          href={PRIVACY_POLICY_FULL_TEXT_HREF}
          className="tm-btn tm-btn-md tm-btn-neutral flex-1"
          onClick={onOpenFullText}
        >
          전문 보기
        </Link>
        <button
          type="button"
          className="tm-btn tm-btn-md tm-btn-primary flex-[1.4]"
          onClick={onAcknowledge}
          disabled={pending}
          aria-busy={pending || undefined}
        >
          확인했어요
        </button>
      </div>
    </>
  );
}
