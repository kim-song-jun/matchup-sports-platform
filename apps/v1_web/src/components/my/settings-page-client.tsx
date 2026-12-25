'use client';

import { useV1AuthMe, useV1Settings } from '@/hooks/use-v1-app-shell';
import { SettingsPageView } from './settings-page-view';
import { ErrorState } from '@/components/v1-ui/primitives';
import { settingsModel } from './my.view-model';
import { formatPhone } from '@/shared/lib/format-phone';

function formatLoginMethods(providers: string[]) {
  if (providers.length === 0) return '확인 안 됨';

  const labels = providers.map(formatLoginProvider);

  return labels.join(', ');
}

function formatLoginProvider(provider: string | null | undefined) {
  if (provider === 'kakao') return '카카오 로그인';
  if (provider === 'email') return '이메일 로그인';
  if (provider === 'naver') return '네이버 로그인';
  if (provider === 'apple') return 'Apple 로그인';
  return provider ?? null;
}

function formatAccountEmail(email: string | null, providers: string[]) {
  if (email) return email;
  if (providers.includes('kakao')) return '카카오 계정 이메일 미제공';
  if (providers.includes('apple')) return 'Apple 계정 이메일 미제공';
  return '등록 안 됨';
}

function formatPasswordAvailability(hasPassword: boolean | undefined, providers: string[]) {
  if (hasPassword) return '이메일 계정에서 관리';
  if (providers.includes('kakao')) return '카카오 계정으로 로그인 중';
  if (providers.includes('apple')) return 'Apple 계정으로 로그인 중';
  return '비밀번호 없음';
}

export function SettingsPageClient() {
  const settings = useV1Settings();
  // 계정 설정 응답에는 인증 여부가 없다 — 인증 상태의 단일 출처는 /auth/me 다.
  const authMe = useV1AuthMe();

  if (settings.isError) {
    return <ErrorState message="설정 정보를 불러오지 못했어요. 잠시 후 다시 시도해 주세요." onRetry={() => void settings.refetch()} />;
  }

  const account = settings.data
    ? {
        loginMethod: formatLoginMethods(settings.data.account.providers),
        email: formatAccountEmail(settings.data.account.email, settings.data.account.providers),
        phone: settings.data.account.phone ? formatPhone(settings.data.account.phone) : '등록 안 됨',
        phoneVerified: authMe.data?.verification?.phoneVerified,
        password: formatPasswordAvailability(settings.data.account.hasPassword, settings.data.account.providers),
        canRequestPasswordChange: Boolean(settings.data.account.hasPassword),
      }
    : undefined;

  return <SettingsPageView model={{ ...settingsModel, account }} />;
}
