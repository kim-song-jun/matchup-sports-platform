'use client';

import { MemberAccessBannerSlot } from '@/components/admin/member-access-banner-slot';

import { type ReactNode, useState } from 'react';
import { ActivityProfileRequiredModal } from '@/components/auth/activity-profile-required-modal';
import { PendingSocialSignupGate } from '@/components/auth/pending-social-signup-gate';
import { PhoneVerificationRequiredModal } from '@/components/auth/phone-verification/phone-verification-required-modal';
import { AnalyticsUserIdBridge } from '@/components/providers/analytics-user-id-bridge';
import { ClientErrorListener } from '@/components/providers/client-error-listener';
import { GoogleAnalytics } from '@/components/providers/google-analytics';
import { getGaMeasurementId } from '@/lib/analytics';
import { GlobalPopup } from '@/components/popups/global-popup';
import { NotificationSocketBridge } from '@/components/providers/notification-socket-bridge';
import { PersistedQueryProvider } from '@/components/providers/persisted-query-provider';
import { PushOpenTracker } from '@/components/providers/push-open-tracker';
import { ThemeProvider } from '@/components/providers/theme-provider';
import { KeyboardViewportBridge } from '@/components/providers/keyboard-viewport-bridge';
import { AppShellFrame } from '@/components/v1-ui/app-shell-frame';
import { MyPhotoProvider } from '@/components/v1-ui/my-photo';
import {
  createV1Persister,
  PERSIST_BUSTER,
  PERSIST_MAX_AGE_MS,
  V1_PERSIST_DEHYDRATE_OPTIONS,
} from '@/lib/query-persist';
import { createV1QueryClient } from '@/lib/query-client';
import { NativeAppSurface } from '@/components/providers/native-app-surface';
import { NativeAppUpdateGate } from '@/components/providers/native-app-update-gate';
import '@/components/providers/native-app-update-gate.css';
import '@/components/admin/member-access.css';

export function Providers({ children }: { children: ReactNode }) {
  const [queryClient] = useState(createV1QueryClient);
  const [persister] = useState(() => createV1Persister());

  return (
    <PersistedQueryProvider
      client={queryClient}
      persistOptions={{
        persister,
        buster: PERSIST_BUSTER,
        maxAge: PERSIST_MAX_AGE_MS,
        // persist 패키지 2종(@tanstack/react-query-persist-client ·
        // query-sync-storage-persister)은 peer 로 @tanstack/react-query ^5.102.8 을
        // 요구한다. package.json 의 범위를 거기에 맞춰 정렬해 두었으므로 query-core 는
        // 한 벌만 설치되고, 이 옵션은 타입 우회 없이 그대로 연결된다 — 범위를 다시
        // 낮추면 query-core 가 두 벌이 되면서 여기서 TS2345 가 난다.
        dehydrateOptions: V1_PERSIST_DEHYDRATE_OPTIONS,
      }}
    >
      <ThemeProvider>
        <KeyboardViewportBridge />
        <NativeAppSurface />
        <NativeAppUpdateGate />
        <ClientErrorListener />
        <NotificationSocketBridge />
        <PushOpenTracker />
        {getGaMeasurementId() && (
          <>
            <GoogleAnalytics />
            <AnalyticsUserIdBridge />
          </>
        )}
        <MemberAccessBannerSlot />
        <PendingSocialSignupGate selfOpening={<GlobalPopup />}>
          <MyPhotoProvider>
            <AppShellFrame>{children}</AppShellFrame>
          </MyPhotoProvider>
          <PhoneVerificationRequiredModal />
          <ActivityProfileRequiredModal />
        </PendingSocialSignupGate>
      </ThemeProvider>
    </PersistedQueryProvider>
  );
}
