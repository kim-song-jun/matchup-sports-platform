'use client';

import { Suspense } from 'react';
import dynamic from 'next/dynamic';
import { usePathname, useSearchParams } from 'next/navigation';
import { HOME_AD_POPUP_PATH, useNoticeAllowsHomeAd } from '@/components/ads/home-ad-popup-notice-gate';
import { useSessionWaiting } from '@/components/auth/session-wait';
import { HomePopupDialog, isHomePopupHidden } from '@/components/home/home-notice-popup';
import { usePrivacyNoticeTurn } from '@/components/popups/privacy-notice-sheet';
import { usePushPromptTurn } from '@/components/popups/push-prompt-sheet';
import { useV1ActivePopup } from '@/hooks/use-v1-app-shell';
import { isSafePopupTargetPath, resolvePopupTargetScreen } from '@/lib/popup-targets';
import { isScoreboardPath } from '@/lib/scoreboard-route';

// This component mounts on every route, but the ad popup is only for `/home`: its chunk loads when it is first rendered there.
const HomeAdPopup = dynamic(() => import('@/components/ads/home-ad-popup').then((module) => module.HomeAdPopup), { ssr: false });

export function GlobalPopup() {
  const pathname = usePathname();
  // The shell stays mounted while the session is checked; a popup that opens by itself in that window would take
  // focus, lock scroll and push a history entry behind the cover, even for an account about to be redirected.
  const sessionWaiting = useSessionWaiting();
  // TV 전광판은 화면을 가리는 것이 하나도 없어야 한다 — 아래를 마운트하지 않으니 팝업 조회도 나가지 않는다.
  if (sessionWaiting || isScoreboardPath(pathname)) return null;
  return (
    <Suspense fallback={null}>
      <GlobalPopupForLocation />
    </Suspense>
  );
}

function GlobalPopupForLocation() {
  const pathname = usePathname();
  const search = useSearchParams()?.toString() ?? '';
  const screen = resolvePopupTargetScreen(pathname);
  // 정확 경로 타겟(V1Popup.targetPaths)은 화면 단위 타겟보다 우선한다(PopupsService.findActive).
  // 경로를 안 넘기면 같은 화면(예: 대회)에 걸린 팝업 여러 개 중 아무거나 하나가 뜬다.
  // ActivePopupQueryDto 와 같은 조건을 통과하는 경로만 넘겨 400 을 만들지 않는다.
  const targetPath = pathname && isSafePopupTargetPath(pathname) ? pathname : undefined;
  const popupQuery = useV1ActivePopup(screen, targetPath);
  const popup = popupQuery.data?.popup;
  // 광고 팝업은 홈에서만, 공지 조회가 끝나 띄울 공지가 없을 때만 순서가 온다(공지 우선).
  const onHome = pathname === HOME_AD_POPUP_PATH;
  const noticeAllowsAd = useNoticeAllowsHomeAd({ onHome, notice: popupQuery });
  // 순서: 처리방침 변경 안내 → 관리자 공지 → 알림 안내 → 광고. 앞 차례를 고르는 동안·떠 있는 동안 뒤는 기다린다.
  const privacy = usePrivacyNoticeTurn(pathname);
  const noticeShowing = Boolean(popup) && !isHomePopupHidden(popup?.popupId ?? '');
  const pushPrompt = usePushPromptTurn(pathname, {
    privacyDone: privacy.done,
    privacyShowing: privacy.sheet !== null,
    noticeShowing: noticeShowing || popupQuery.isError,
    noticeClear: popupQuery.isSuccess && !popupQuery.isFetching && !noticeShowing,
  });

  return (
    <>
      <HomePopupDialog
        location={pathname ? `${pathname}${search ? `?${search}` : ''}` : pathname}
        popup={privacy.done && popup ? {
          id: popup.popupId,
          title: popup.title,
          body: popup.body,
          content: popup.content,
          trailing: popup.publishedAt
            ? new Date(popup.publishedAt).toLocaleDateString('ko-KR')
            : '팝업',
          linkUrl: popup.linkUrl,
          linkLabel: popup.linkLabel,
        } : null}
      />
      {onHome ? <HomeAdPopup noticeAllowsAd={noticeAllowsAd && privacy.done && pushPrompt.done} /> : null}
      {privacy.sheet}
      {pushPrompt.sheet}
    </>
  );
}
