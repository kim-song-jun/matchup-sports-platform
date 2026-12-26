'use client';

import { useEffect, useId, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useShellOverride } from '@/components/v1-ui/shell-override';
import { AppBackLink } from '@/components/v1-ui/app-back-link';
import { AlertTriangleIcon, ChevronLeftIcon } from '@/components/v1-ui/icons';
import { AlertBanner, Card } from '@/components/v1-ui/primitives';
import { useToast } from '@/components/v1-ui/toast';
import { BellOff } from 'lucide-react';
import { useV1PushRegistration } from '@/hooks/use-v1-push-registration';
import { AppInstallGuideSheet } from './app-install-guide-sheet';
import { gaClick } from '@/lib/click-analytics';
import { extractErrorMessage } from '@/lib/error-message';
import { useV1UpdateMarketingConsent } from '@/hooks/use-v1-api';
import { useV1Settings, useV1UpdateSettings } from '@/hooks/use-v1-app-shell';
import { formatKstDotDate, formatKstKoreanDate, formatKstKoreanYearMonth, formatKstTime } from '@/lib/date-utils';
import type { V1Settings } from '@/types/api';
import { ErrorState } from '@/components/v1-ui/primitives';
import { PageSkeleton } from '@/components/v1-ui/page-skeleton';
import { isNativePushAvailable, requestNativePush } from '@/lib/native-push';
import { rememberPushOn } from '@/lib/push-prompt-memory';
import { ToggleStateLabel } from './toggle-state-label';

export function NotificationSettingsPageClient() {
  const idBase = useId();
  const settings = useV1Settings();
  const update = useV1UpdateSettings();
  const updateMarketing = useV1UpdateMarketingConsent();
  const reconfirmNotice = useSearchParams().get('notice') === 'marketing-reconfirm';
  const { showToast, hideToast, toast } = useToast();
  const [marketingError, setMarketingError] = useState<string | null>(null);
  const pushRegistration = useV1PushRegistration();
  const [toggleError, setToggleError] = useState(false);
  const [pushError, setPushError] = useState<string | null>(null);
  const [recoveredNativeSubscription, setRecoveredNativeSubscription] = useState<boolean | null>(null);
  const [installGuideOpen, setInstallGuideOpen] = useState(false);
  // The hook reports 'unsupported' until its mount effect has read the browser, so "this browser cannot
  // receive push" is only true once that effect has run. Both effects flush in one commit and batch.
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);
  const nativePushAvailable = isNativePushAvailable();

  // loading/error 상태에선 테이블 기본값(desktopHead:true)을 쓰고, success 분기만 자기
  // `.tm-desktop-page-head`를 직접 그려 제너릭 데스크톱 헤더를 꺼야 한다(§1.9 표 R3 참조). Hooks 규칙 때문에 이 호출 자체는 조건부 return보다 위,
  // 매 렌더 항상 실행한다.
  useShellOverride({ desktopHead: settings.isError || settings.isLoading || !settings.data ? undefined : false });

  // #12: 설정 로드 실패 시 에러 상태를 명시적으로 표시한다.
  if (settings.isError) {
    return (
      <div className="tm-my-shell">
        <ErrorState message="알림 설정을 불러오지 못했어요. 잠시 후 다시 시도해 주세요." onRetry={() => void settings.refetch()} />
      </div>
    );
  }

  // (원래 이 자리에 동일 조건의 loading 분기가 중복 정의돼 있었다 — 첫 분기가 이미 처리하므로
  // 두 번째는 도달 불가능한 dead code였다. AppChrome 제거 작업으로 이 블록을 다시 쓰는
  // 김에 함께 정리한다, 전역 지침 1.)
  if (settings.isLoading || !settings.data) {
    return (
      <div className="tm-my-shell">
        <p className="sr-only" role="status">알림 설정을 불러오는 중이에요.</p>
        <PageSkeleton variant="list" />
      </div>
    );
  }

  const notifications = settings.data?.notifications;
  const deviceSubscribed = recoveredNativeSubscription ?? pushRegistration.isSubscribed;
  const pushBlocked = pushRegistration.permission === 'denied' && !deviceSubscribed;
  // The server says no push channel exists for the account; a device switched on in this session counts too.
  const alimtalk = settings.data.alimtalk;
  const alimtalkPhone = alimtalk.available && !alimtalk.hasPushDevice && !deviceSubscribed ? alimtalk.maskedPhone : null;

  // 켜는 중에는 토글을 미리 ON 위치로 옮긴다 — 권한 팝업·서비스워커 활성화·서버 저장까지 수 초가 걸려서,
  // 그동안 토글이 그대로면 눌리지 않은 줄 알고 다시 누르게 된다. 다만 '켜짐'이라고 단정하지는 않고
  // 라벨로 진행 중임을 밝힌다 — 실패하면 되돌아간다.
  const recovering = pushBlocked && nativePushAvailable;
  // 휴대폰 설정 화면을 열 수 없는 웹에서는 브라우저 사이트 설정이 유일한 해제 경로다.
  const pushUnblockable = pushBlocked && !nativePushAvailable;
  const showAsOn = deviceSubscribed || pushRegistration.isPending;
  const pushCaptionId = `${idBase}-push-caption`;
  const pushBlockedHintId = `${idBase}-push-blocked`;
  const pushSupported = pushRegistration.permission !== 'unsupported';
  const browserPushUnsupported = mounted && !nativePushAvailable && !pushSupported;
  const pendingKeys = new Set<string>(update.isPending ? Object.keys(update.variables?.notifications ?? {}) : []);

  const togglePush = async () => {
    setPushError(null);
    setRecoveredNativeSubscription(null);
    if (deviceSubscribed) {
      const unsubscribed = await pushRegistration.unsubscribe();
      if (!unsubscribed) {
        setPushError('푸시 알림 해제를 확인하지 못했어요. 잠시 후 다시 시도해 주세요.');
      }
      return;
    }
    const subscribed = await pushRegistration.subscribe();
    if (!subscribed) {
      // 권한은 방금 뜬 팝업의 결과라 클릭 시점 렌더의 pushRegistration.permission은 아직 옛 값이다.
      // 이 블록은 푸시 지원 환경에서만 도달하므로 Notification을 직접 읽는 편이 정확하다.
      const denied = typeof Notification !== 'undefined' && Notification.permission === 'denied';
      setPushError(
        denied
          ? '기기 또는 브라우저에서 알림이 차단돼 있어요. 알림 설정에서 허용한 뒤 다시 시도해 주세요.'
          : '지금은 푸시 알림을 켤 수 없어요. 잠시 후 다시 시도해 주세요.',
      );
    }
  };
  const openNativeNotificationSettings = async () => {
    setPushError(null);
    try {
      const result = await requestNativePush('open-notification-settings');
      setRecoveredNativeSubscription(result.subscribed);
      if (result.subscribed) {
        rememberPushOn();
      } else {
        setPushError('휴대폰 설정에서 Teameet 알림을 허용한 뒤 다시 시도해 주세요.');
      }
    } catch {
      setPushError('기기 알림 설정을 열지 못했어요. 휴대폰 설정에서 Teameet 알림을 직접 허용해 주세요.');
    }
  };
  const items = [
    {
      key: 'games',
      keys: ['matchEnabled', 'teamMatchEnabled', 'activityEnabled'],
      label: '경기·대회',
      sub: '개인 경기, 팀매치, 대회 일정과 결과',
    },
    { key: 'teams', keys: ['teamEnabled'], label: '팀 활동', sub: '가입 신청과 팀 운영 소식' },
    { key: 'chat', keys: ['chatEnabled'], label: '채팅', sub: '참여 중인 경기와 팀의 새 메시지' },
    { key: 'notices', keys: ['noticeEnabled'], label: '서비스 공지', sub: '서비스 운영 공지와 필수 안내' },
  ] as const;

  const toggle = (keys: readonly (keyof V1Settings['notifications'])[]) => {
    if (!notifications) return;
    const enabled = keys.every((key) => notifications[key]);
    const nextNotifications = Object.fromEntries(keys.map((key) => [key, !enabled])) as Partial<
      V1Settings['notifications']
    >;
    setToggleError(false);
    update.mutate(
      { notifications: nextNotifications },
      {
        onError: () => {
          setToggleError(true);
          window.setTimeout(() => setToggleError(false), 3000);
        },
      },
    );
  };

  const marketing = settings.data.marketingConsent;
  // A flag without a consent record is not consent (senders skip it), so it shows as off.
  const marketingOn = marketing.marketingEnabled && marketing.consentedAt !== null;
  // Ad pushes only reach devices with push on; the consent record stays as the reader set it. The hook reports
  // "not subscribed" until the device answers, so the note waits for the real state instead of flashing.
  const deviceStateKnown = recoveredNativeSubscription !== null || pushRegistration.isSubscriptionKnown;
  const marketingPushOff = marketingOn && pushSupported && deviceStateKnown && !deviceSubscribed;
  const marketingNoteId = `${idBase}-marketing-note`;
  const consentDate = formatKstKoreanDate(marketing.consentedAt);
  const consentWhere = marketing.source === 'signup' ? '가입할 때' : '알림 설정에서';
  const showReconfirm = reconfirmNotice && marketingOn;
  const toggleMarketing = () => {
    setMarketingError(null);
    hideToast();
    updateMarketing.mutate(!marketingOn, {
      onSuccess: (result) => {
        const processed = `${formatKstDotDate(result.processedAt)} ${formatKstTime(result.processedAt)}`;
        showToast(`${result.marketingEnabled ? '광고 알림을 켰어요' : '광고 알림을 껐어요'} · 팀밋 · ${processed} 처리`);
      },
      onError: (error) => setMarketingError(extractErrorMessage(error, '광고성 정보 수신 설정을 바꾸지 못했어요. 잠시 후 다시 시도해 주세요.')),
    });
  };

  return (
      <div className="tm-my-shell tm-content-enter">
        <div className="tm-my-settings-desktop">
          <div className="tm-desktop-page-head tm-show-desktop">
            <AppBackLink className="tm-desktop-back" fallbackHref={"/my/settings"}>
              <ChevronLeftIcon size={22} strokeWidth={2.5} />
            </AppBackLink>
            <h1 className="tm-text-heading">알림 설정</h1>
          </div>
          {showReconfirm ? (
            <div className="tm-noti-reconfirm-banner">
              <h2 className="tm-text-body" style={{ fontWeight: 700, color: 'var(--text-strong)' }}>광고성 정보 수신 동의를 확인해 주세요</h2>
              <p className="tm-text-label" style={{ marginTop: 4, lineHeight: 1.6 }}>
                {consentDate} {consentWhere} 앱 푸시 광고 수신에 동의했어요(보낸 곳: 팀밋). 계속 받으려면 그대로 두면 돼요. 그만 받으려면 아래에서 끄세요.
              </p>
            </div>
          ) : null}
          {pushRegistration.permission !== 'unsupported' ? (
            <>
              <div className="tm-card" style={{ padding: 0, marginBottom: 8 }}>
                <button
                  className="tm-my-menu-row tm-pressable tm-noti-toggle-row"
                  onClick={() => void (recovering ? openNativeNotificationSettings() : togglePush())}
                  type="button"
                  role={recovering ? undefined : 'switch'}
                  aria-checked={recovering ? undefined : deviceSubscribed}
                  aria-busy={pushRegistration.isPending}
                  aria-label={recovering ? '휴대폰 알림 켜기' : '푸시 알림 받기'}
                  aria-describedby={pushUnblockable ? `${pushCaptionId} ${pushBlockedHintId}` : pushCaptionId}
                  disabled={pushUnblockable || pushRegistration.isPending}
                  style={{
                    width: '100%',
                    background: 'none',
                    border: 'none',
                    textAlign: 'left',
                    cursor: pushUnblockable ? 'not-allowed' : pushRegistration.isPending ? 'progress' : 'pointer',
                  }}
                >
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="tm-text-body">푸시 알림 받기</div>
                    <div id={pushCaptionId} className="tm-text-caption" style={{ marginTop: 3 }} role="status">
                      {/* 상태별로 다른 문장을 쓴다 — 꺼져 있는데 "받아요"라고 하면 켜진 것으로 읽힌다.
                          푸시 등록은 기기 단위라 그 사실도 켜졌을 때 알려준다. */}
                      {pushRegistration.isPending
                        ? pushRegistration.isSubscribed
                          ? '끄는 중이에요…'
                          : '켜는 중이에요… 알림 권한을 물어보면 허용해 주세요'
                        : recovering
                          ? '눌러서 휴대폰 설정을 열고 Teameet 알림을 허용해 주세요'
                          : pushBlocked
                            ? '브라우저에서 알림이 차단돼 있어요'
                            : deviceSubscribed
                              ? '지금 이 기기에서 받고 있어요. 다른 기기에서는 따로 켜야 해요'
                              : '앱을 닫아도 알려 줘요'}
                    </div>
                  </div>
                  <ToggleStateLabel on={showAsOn} pending={pushRegistration.isPending} />
                  <span
                    className={`tm-toggle ${showAsOn ? 'tm-toggle-on' : ''}`}
                    style={pushUnblockable ? { opacity: 0.5 } : undefined}
                    aria-hidden="true"
                  />
                </button>
              </div>
              {/* 잠긴 줄 안에 넣으면 줄 전체에 걸린 흐림과 비활성 button 의 이름 덮어쓰기 때문에 읽히지도 들리지도 않는다. */}
              {pushUnblockable ? (
                <div id={pushBlockedHintId} style={{ marginBottom: 8 }}>
                  <AlertBanner
                    tone="info"
                    message="브라우저의 사이트 설정(주소창 왼쪽 자물쇠)에서 알림을 허용으로 바꾼 뒤, 이 화면을 새로고침해 주세요."
                  />
                </div>
              ) : null}
            </>
          ) : browserPushUnsupported ? (
            <div className="tm-card tm-noti-unsupported" style={{ marginBottom: 8 }}>
              <div className="tm-noti-unsupported-head">
                <div className="tm-noti-unsupported-icon" aria-hidden="true">
                  <BellOff size={18} strokeWidth={2} />
                </div>
                <div className="tm-noti-unsupported-body">
                  <h2 className="tm-text-body" style={{ fontWeight: 700, color: 'var(--text-strong)' }}>이 브라우저는 푸시를 받을 수 없어요</h2>
                  <p className="tm-text-caption">
                    {alimtalk.available
                      ? '이 브라우저로는 알림이 오지 않아요. 팀밋 앱을 설치하면 이 기기에서도 경기 일정·결과를 바로 받아요.'
                      : '지금은 알림함에서만 볼 수 있어요. 팀밋 앱을 설치하면 경기 일정·결과를 바로 받아요.'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                className="tm-btn tm-btn-md tm-btn-primary tm-btn-block"
                aria-haspopup="dialog"
                onClick={() => setInstallGuideOpen(true)}
                {...gaClick('app_install_guide')}
              >
                앱 설치 안내 보기
              </button>
            </div>
          ) : null}
          {pushError ? (
            <Card pad={16} className="tm-auth-soft-card-warning" style={{ marginBottom: 8 }}>
              <div className="tm-text-label" style={{ color: 'var(--orange700)' }}>푸시 알림을 켜지 못했어요</div>
              <div className="tm-text-caption" style={{ marginTop: 4 }} role="status">{pushError}</div>
            </Card>
          ) : null}
          {alimtalkPhone !== null ? (
            <div style={{ marginTop: 8 }}>
              <AlertBanner
                tone="info"
                message={`푸시를 받을 기기가 없을 때는 경기 전날 안내와 일정 변경을 인증한 번호(${alimtalkPhone})의 카카오톡 알림톡으로 대신 보내 드려요.`}
              />
            </div>
          ) : null}
          <section style={{ marginTop: 16 }}>
            <div className="tm-my-section-label">받을 알림</div>
            {toggleError ? (
              <Card pad={16} className="tm-auth-soft-card-warning" style={{ marginBottom: 8 }}>
                <div className="tm-text-label" style={{ color: 'var(--orange700)' }}>저장하지 못했어요</div>
                <div className="tm-text-caption" style={{ marginTop: 4 }}>잠시 후 다시 시도해 주세요.</div>
              </Card>
            ) : null}
            {/* 저장 필드를 사용자가 이해하는 4개 발송 축으로 묶는다. */}
            <div className="tm-card" style={{ padding: 0 }}>
              {items.map((setting) => {
                const enabled = Boolean(notifications && setting.keys.every((key) => notifications[key]));
                const pending = setting.keys.some((key) => pendingKeys.has(key));
                const labelId = `${idBase}-${setting.key}-label`;
                const subId = `${idBase}-${setting.key}-sub`;
                return (
                  <button
                    key={setting.key}
                    className="tm-my-menu-row tm-pressable tm-noti-toggle-row"
                    onClick={() => toggle(setting.keys)}
                    type="button"
                    disabled={!notifications || update.isPending}
                    role="switch"
                    aria-checked={enabled}
                    aria-busy={pending}
                    aria-labelledby={labelId}
                    aria-describedby={subId}
                    style={{ width: '100%', background: 'none', border: 'none', cursor: pending ? 'progress' : 'pointer', textAlign: 'left' }}
                  >
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div id={labelId} className="tm-text-body">{setting.label}</div>
                      <div id={subId} className="tm-text-caption" style={{ marginTop: 3 }}>{setting.sub}</div>
                    </div>
                    <ToggleStateLabel on={enabled} pending={pending} />
                    <span className={`tm-toggle ${enabled ? 'tm-toggle-on' : ''}`} aria-hidden="true" />
                  </button>
                );
              })}
            </div>
            {/* 꺼져 있을 때의 상태는 맨 위 푸시 스위치가 말한다. */}
            {deviceSubscribed ? (
              <div className="tm-text-caption tm-my-settings-footnote">
                여기서 끈 종류는 알림함과 푸시 알림 모두에서 빠져요.
              </div>
            ) : null}
            {/* 보류는 NotificationsService 를 거치는 팀 활동·팀매치 알림뿐이다. 경기 결과·출전정지·기록 연결은 webPush 를 직접 불러 밤에도 간다. */}
            <div className="tm-text-caption tm-my-settings-footnote">
              밤 9시~아침 9시에는 팀 활동·팀매치 신청·변경 푸시를 보내지 않고 알림함에만 쌓여요. 경기 결과·출전정지·기록 연결 알림과, 그 밤이 끝나기 전에 시작하는 일정·경기 알림은 밤에도 푸시로 보내요.
            </div>
            {alimtalkPhone !== null ? (
              <div className="tm-text-caption tm-my-settings-footnote">
                「경기·대회」를 끄면 카카오톡 알림톡도 오지 않아요.
              </div>
            ) : null}
          </section>
          <section style={{ marginTop: 16 }}>
            <div className="tm-my-section-label">광고성 정보</div>
            {marketingError ? (
              <Card pad={16} className="tm-auth-soft-card-warning" style={{ marginBottom: 8 }}>
                <div className="tm-text-label" style={{ color: 'var(--orange700)' }}>저장하지 못했어요</div>
                <div className="tm-text-caption" style={{ marginTop: 4 }} role="status">{marketingError}</div>
              </Card>
            ) : null}
            <div className="tm-card" style={{ padding: 0 }}>
              <button
                className="tm-my-menu-row tm-pressable tm-noti-toggle-row"
                onClick={toggleMarketing}
                type="button"
                disabled={updateMarketing.isPending}
                role="switch"
                aria-checked={marketingOn}
                aria-busy={updateMarketing.isPending}
                aria-label="광고성 정보 받기"
                aria-describedby={marketingPushOff ? marketingNoteId : undefined}
                style={{ width: '100%', background: 'none', border: 'none', cursor: updateMarketing.isPending ? 'progress' : 'pointer', textAlign: 'left' }}
              >
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="tm-text-body">광고성 정보 받기</div>
                  <div className="tm-text-caption" style={{ marginTop: 3 }}>
                    {!marketingOn
                      ? '대회 접수·이벤트·제휴 혜택 광고를 앱 푸시로 보내요'
                      : showReconfirm && marketing.nextReconfirmDueAt
                        ? `${consentDate} 동의 · 다음 확인 ${formatKstKoreanYearMonth(marketing.nextReconfirmDueAt)}`
                        : `대회 접수·이벤트·제휴 혜택 광고 · ${consentDate} ${consentWhere} 동의했어요`}
                  </div>
                </div>
                <ToggleStateLabel on={marketingOn} pending={updateMarketing.isPending} />
                <span className={`tm-toggle ${marketingOn ? 'tm-toggle-on' : ''}`} aria-hidden="true" />
              </button>
              {marketingPushOff ? (
                <div className="tm-noti-channel-note">
                  <span className="tm-noti-channel-note-icon" aria-hidden="true"><AlertTriangleIcon size={18} /></span>
                  <p id={marketingNoteId} className="tm-text-caption tm-noti-channel-note-text" role="status">
                    이 기기는 푸시가 꺼져 있어 광고 알림도 오지 않아요.
                  </p>
                  {pushUnblockable ? null : (
                    <button
                      type="button"
                      className="tm-btn tm-btn-sm tm-btn-ghost tm-noti-channel-note-action"
                      disabled={pushRegistration.isPending}
                      onClick={() => void (recovering ? openNativeNotificationSettings() : togglePush())}
                    >
                      {pushRegistration.isPending ? '켜는 중' : recovering ? '설정 열기' : '푸시 켜기'}
                    </button>
                  )}
                </div>
              ) : null}
            </div>
            <div className="tm-text-caption tm-my-settings-footnote">
              {showReconfirm
                ? '이 안내는 광고가 아니라 「(광고)」가 붙지 않아요. 2년이 되기 한 달 전에 푸시와 알림함으로 보내요. 철회 방법을 함께 알리므로 아무것도 하지 않으면 동의가 유지돼요.'
                : '광고 알림은 제목 앞에 항상 「(광고)」가 붙고, 밤 9시~아침 9시에는 보내지 않아요. 켜거나 끄면 처리 결과를 알림함으로 알려 드려요. 가입 때 동의하지 않았거나 기존 회원이면 여기서 켤 수 있어요.'}
            </div>
          </section>
        </div>
        {toast}
        {installGuideOpen ? <AppInstallGuideSheet onClose={() => setInstallGuideOpen(false)} /> : null}
      </div>
  );
}
