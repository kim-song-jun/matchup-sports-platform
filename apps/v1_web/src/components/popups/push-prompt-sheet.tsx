'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { CalendarDays, MessageCircle, UserCheck } from 'lucide-react';
import { getPendingSocialSignupRoute } from '@/components/auth/social-signup-access';
import { useNativeAppUpdateGateOpen, useNativeAppUpdateGateSettled } from '@/components/providers/native-app-update-gate';
import { BottomSheet } from '@/components/v1-ui/bottom-sheet';
import { useToast } from '@/components/v1-ui/toast';
import { useV1AuthMe } from '@/hooks/use-v1-app-shell';
import { useV1PushRegistration } from '@/hooks/use-v1-push-registration';
import { trackEvent } from '@/lib/analytics';
import { reportClientError } from '@/lib/client-error-reporter';
import { extractErrorMessage } from '@/lib/error-message';
import { detectNativeShell } from '@/lib/native-bridge';
import { requestNativePush } from '@/lib/native-push';
import {
  decidePushPrompt,
  readPushPromptState,
  rememberPushAccepted,
  rememberPushDeferred,
  rememberPushGuideShown,
  rememberPushOn,
} from '@/lib/push-prompt-memory';
import { hasStoredV1Session } from '@/lib/session-storage';

const HOME_PATH = '/home';

type PromptKind = 'ask' | 'guide';

type Presented = {
  memberId: string;
  kind: PromptKind;
  attempt: number;
  permission: NotificationPermission;
};

function report(error: unknown, message: string, flow: string) {
  reportClientError({ message: extractErrorMessage(error, message), level: 'warn', context: { flow } });
}

type Lookup = { permission: NotificationPermission; kind: PromptKind | null; attempt: number };

function untilPageVisible(): Promise<void> {
  if (document.visibilityState === 'visible') return Promise.resolve();
  return new Promise((resolve) => {
    const check = () => {
      if (document.visibilityState !== 'visible') return;
      document.removeEventListener('visibilitychange', check);
      resolve();
    };
    document.addEventListener('visibilitychange', check);
  });
}

/** A phone that already said yes is registered again (after a sign-out) without any screen. */
async function lookUpPushState(): Promise<Lookup> {
  const current = await requestNativePush('get-push-state');
  const nothing = { permission: current.permission, kind: null, attempt: 0 };
  if (current.subscribed) {
    rememberPushOn();
    return nothing;
  }
  const state = readPushPromptState();
  const decision = decidePushPrompt({ ...current, state, now: Date.now() });
  if (decision === 'silent-register') {
    const registered = await requestNativePush('request-notification-permission');
    if (registered.subscribed) rememberPushOn();
  }
  if (!state || (decision !== 'ask' && decision !== 'guide')) return nothing;
  return { permission: current.permission, kind: decision, attempt: state.deferrals + 1 };
}

export type PushPromptTurn = {
  /** Ads must wait while this is false: the notification ask goes first, and uses up the visit once shown. */
  done: boolean;
  sheet: ReactNode;
};

/**
 * The notification ask of the Android app, on the home screen only. Its turn comes after the app update dialog,
 * the privacy notice and the admin notice; when one of those showed, it rests until the app is opened again.
 */
export function usePushPromptTurn(pathname: string | null, front: {
  privacyDone: boolean;
  privacyShowing: boolean;
  noticeShowing: boolean;
  /** The admin notice lookup finished and left nothing to show. */
  noticeClear: boolean;
}): PushPromptTurn {
  const [android, setAndroid] = useState<boolean | null>(null);
  const [hasSession, setHasSession] = useState<boolean | null>(null);
  useEffect(() => {
    setAndroid(detectNativeShell() === 'android');
    setHasSession(hasStoredV1Session());
  }, [pathname]);

  const authMe = useV1AuthMe({ enabled: android === true && hasSession === true, retry: false });
  const account = hasSession ? authMe.data : undefined;
  const memberId = android && account
    && account.memberAccess !== true
    && account.termsCompliance?.compliant !== false
    && getPendingSocialSignupRoute(account.user.onboardingStatus) === null
    ? account.user.id
    : null;
  const onHome = pathname === HOME_PATH;
  const { subscribe } = useV1PushRegistration({ enabled: memberId !== null });
  const { showToast, toast } = useToast();
  const updateGateOpen = useNativeAppUpdateGateOpen();
  const updateChecked = useNativeAppUpdateGateSettled();

  const lookupKey = memberId ? `${memberId}:${onHome}` : null;
  const [lookup, setLookup] = useState<{ key: string; result: Lookup | null } | null>(null);
  useEffect(() => {
    setLookup(null);
    if (!lookupKey) return;
    let stale = false;
    lookUpPushState().then(
      (result) => { if (!stale) setLookup({ key: lookupKey, result }); },
      (error) => {
        report(error, '앱 알림 상태를 확인하지 못했어요.', 'push-prompt-state');
        if (!stale) setLookup({ key: lookupKey, result: null });
      },
    );
    return () => { stale = true; };
  }, [lookupKey]);
  const result = lookup && lookup.key === lookupKey ? lookup.result : undefined;

  const frontShowing = updateGateOpen || front.privacyShowing || front.noticeShowing;
  const [rested, setRested] = useState(false);
  useEffect(() => {
    if (frontShowing) setRested(true);
  }, [frontShowing]);

  const [presented, setPresented] = useState<Presented | null>(null);
  const [closed, setClosed] = useState(false);
  const kind = result?.kind ?? null;
  const canPresent = onHome && memberId !== null && kind !== null && !presented && !rested && !frontShowing
    && updateChecked && front.privacyDone && front.noticeClear;

  useEffect(() => {
    if (!canPresent || !memberId || !result?.kind) return;
    const { kind: nextKind, attempt, permission } = result;
    if (nextKind === 'guide') rememberPushGuideShown();
    setPresented({ memberId, kind: nextKind, attempt, permission });
    trackEvent('push_prompt_view', { attempt, permission });
  }, [canPresent]);

  const open = presented !== null && !closed && onHome && memberId === presented.memberId && !frontShowing;
  useEffect(() => {
    if (presented && !onHome) setClosed(true);
  }, [presented, onHome]);

  const params = presented ? { attempt: presented.attempt, permission: presented.permission } : undefined;
  const trackResult = (outcome: 'enabled' | 'denied' | 'failed') => trackEvent('push_prompt_result', { ...params, outcome });

  const defer = () => {
    setClosed(true);
    rememberPushDeferred();
    trackEvent('push_prompt_defer', params);
  };

  const showTurnOnHint = (denied: boolean) => showToast(
    denied ? '마이 → 알림 설정에서 언제든 켤 수 있어요' : '지금은 알림을 켜지 못했어요. 마이 → 알림 설정에서 켜 주세요',
    'info',
  );

  const accept = async () => {
    setClosed(true);
    rememberPushAccepted();
    trackEvent('push_prompt_accept', params);
    if (await subscribe()) {
      trackResult('enabled');
      return;
    }
    let denied = false;
    try {
      denied = (await requestNativePush('get-push-state')).permission === 'denied';
    } catch (error) {
      report(error, '앱 알림 상태를 확인하지 못했어요.', 'push-prompt-result');
    }
    trackResult(denied ? 'denied' : 'failed');
    showTurnOnHint(denied);
  };

  const openSettings = async () => {
    setClosed(true);
    rememberPushAccepted();
    trackEvent('push_prompt_open_settings', params);
    try {
      const answer = await requestNativePush('open-notification-settings');
      if (answer.subscribed) {
        rememberPushOn();
        trackEvent('push_subscribe_complete', { channel: 'native_fcm' });
        trackResult('enabled');
        return;
      }
      const denied = answer.permission === 'denied';
      trackResult(denied ? 'denied' : 'failed');
      showTurnOnHint(denied);
    } catch (error) {
      report(error, '휴대폰 알림 설정을 열지 못했어요.', 'push-prompt-settings');
      trackResult('failed');
      // The request can time out while the member is still in the phone's settings, where no toast is seen.
      await untilPageVisible();
      showToast('알림이 켜졌는지 마이 → 알림 설정에서 확인해 주세요', 'info');
    }
  };

  const sessionUnknown = hasSession === null || (hasSession && authMe.isPending);
  const stillDeciding = android === null
    || (android && onHome && (sessionUnknown || (memberId !== null && !rested && (result === undefined || kind !== null))));

  return {
    done: !presented && !stillDeciding,
    sheet: (
      <>
        {open ? (
          <PushPromptSheet
            kind={presented.kind}
            onDefer={defer}
            onConfirm={() => void (presented.kind === 'ask' ? accept() : openSettings())}
          />
        ) : null}
        {toast}
      </>
    ),
  };
}

const COPY = {
  ask: {
    title: '경기 소식을 놓치지 마세요',
    lead: '알림을 켜면 앱을 닫아 두어도 바로 알려 드려요.',
    items: [
      { icon: <UserCheck size={17} />, title: '신청 결과', body: '참가·가입 신청이 승인되면 알려 드려요.' },
      { icon: <CalendarDays size={17} />, title: '경기 일정', body: '경기 전날과 시간·장소가 바뀔 때 알려 드려요.' },
      { icon: <MessageCircle size={17} />, title: '채팅', body: '팀과 경기 채팅에 온 새 메시지를 알려 드려요.' },
    ],
    notes: ['광고 알림은 따로 동의한 경우에만 보내요.', '마이 → 알림 설정에서 언제든 끌 수 있어요.'],
    dismiss: '나중에',
    confirm: '알림 받기',
  },
  guide: {
    title: '휴대폰에서 팀밋 알림이 꺼져 있어요',
    lead: '신청 결과와 경기 일정 변경을 놓칠 수 있어요. 이렇게 켜 주세요.',
    items: [
      { icon: '1', title: '아래 「설정 열기」를 눌러요', body: '휴대폰의 팀밋 알림 설정이 열려요.' },
      { icon: '2', title: '「알림 허용」을 켜요', body: '휴대폰에 따라 이름이 조금 다를 수 있어요.' },
      { icon: '3', title: '팀밋으로 돌아와요', body: '따로 누르지 않아도 알림이 연결돼요.' },
    ],
    notes: ['광고 알림은 따로 동의한 경우에만 보내요.'],
    dismiss: '괜찮아요',
    confirm: '설정 열기',
  },
};

function PushPromptSheet({ kind, onDefer, onConfirm }: { kind: PromptKind; onDefer: () => void; onConfirm: () => void }) {
  const copy = COPY[kind];
  return (
    <BottomSheet open ariaLabel={copy.title} initialFocus="dialog" onClose={onDefer}>
      <div className="tm-filter-sheet-handle" aria-hidden="true" />
      <div className="tm-filter-sheet-head" style={{ marginBottom: 4 }}>
        <p className="tm-text-body-lg" style={{ fontWeight: 700, color: 'var(--text-strong)' }}>{copy.title}</p>
      </div>
      <p className="tm-text-caption mb-4" style={{ color: 'var(--text-caption)' }}>{copy.lead}</p>
      <ul className="m-0 grid list-none gap-3 p-0">
        {copy.items.map((item) => (
          <li key={item.title} className="grid grid-cols-[32px_minmax(0,1fr)] items-start gap-3">
            <span
              aria-hidden="true"
              className="tm-on-tint grid size-8 place-items-center rounded-full text-[length:var(--font-size-label)] font-bold"
              style={{ background: 'var(--surface-soft)', color: 'var(--text-body)' }}
            >
              {item.icon}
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
        ))}
      </ul>
      <p className="tm-text-caption mt-4" style={{ color: 'var(--text-caption)' }}>
        {copy.notes.map((note) => <span key={note} className="block">{note}</span>)}
      </p>
      <div className="mt-5 flex gap-2">
        <button type="button" className="tm-btn tm-btn-lg tm-btn-neutral flex-1" onClick={onDefer}>{copy.dismiss}</button>
        <button type="button" className="tm-btn tm-btn-lg tm-btn-primary flex-[1.6]" onClick={onConfirm}>{copy.confirm}</button>
      </div>
    </BottomSheet>
  );
}
