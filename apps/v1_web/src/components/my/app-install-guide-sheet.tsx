'use client';

import { BottomSheet } from '@/components/v1-ui/bottom-sheet';
import { ANDROID_PLAY_STORE_URL, getMobileAppStoreUrl, IOS_APP_STORE_URL } from '@/lib/app-store-links';

const IOS_DEVICE_UA = /iPhone|iPod|iPad/i;

/**
 * 앱 설치 안내 — 브라우저가 푸시를 받을 수 없을 때(알림 설정) 알림을 받을 수 있는 길을 보여 준다.
 * 시트는 눌렀을 때만 마운트되므로 userAgent 는 렌더 중에 읽어도 서버 렌더와 어긋나지 않는다.
 */
export function AppInstallGuideSheet({ onClose }: { onClose: () => void }) {
  const userAgent = window.navigator.userAgent;
  const deviceStoreUrl = getMobileAppStoreUrl(userAgent);
  const stores = [
    { url: IOS_APP_STORE_URL, label: 'App Store에서 받기' },
    { url: ANDROID_PLAY_STORE_URL, label: 'Google Play에서 받기' },
  ];

  return (
    <BottomSheet open onClose={onClose} title="팀밋 앱 설치 안내">
      <div className="tm-app-install-guide">
        <p className="tm-text-body">앱을 설치하면 닫아 두어도 경기 일정·결과와 채팅 알림이 휴대폰으로 바로 와요.</p>
        <div className="tm-app-install-guide-actions">
          {stores.map((store) => (
            <a
              key={store.url}
              className={`tm-btn tm-btn-md tm-btn-block ${store.url === deviceStoreUrl ? 'tm-btn-primary' : 'tm-btn-neutral'}`}
              href={store.url}
              target="_blank"
              rel="noopener noreferrer"
            >
              {store.label}<span className="sr-only"> (새 창으로 열려요)</span>
            </a>
          ))}
        </div>
        {IOS_DEVICE_UA.test(userAgent) ? (
          <p className="tm-text-caption">
            앱을 설치하지 않아도, 사파리 공유 버튼에서 「홈 화면에 추가」를 한 뒤 그 아이콘으로 열어 푸시 알림을 켜면 받을 수 있어요(iOS 16.4 이상).
          </p>
        ) : null}
      </div>
    </BottomSheet>
  );
}
