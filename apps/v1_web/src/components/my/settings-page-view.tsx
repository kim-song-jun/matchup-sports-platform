import Link from 'next/link';
import { ShieldCheck } from 'lucide-react';
import { LogoutButton } from '@/components/auth/logout-button';
import { buildPhoneVerifyHref } from '@/components/auth/phone-verification/phone-verify-route';
import { ChevronLeftIcon } from '@/components/v1-ui/icons';
import { Card } from '@/components/v1-ui/primitives';
import type { SettingsViewModel } from './my.types';
import { AppBackLink } from '@/components/v1-ui/app-back-link';
import { MenuSection } from './my-menu-section';

export function SettingsPageView({ model }: { model: SettingsViewModel }) {
  // 셸 승격(U36): title은 model.title로 넘어오지만 유일한 호출부(settings-page-client.tsx의
  // SettingsPageClient)가 항상 settingsModel.title='설정' 상수를 그대로 spread하므로
  // 사실상 정적이다 — route-chrome/fragments/my-home.ts에 title:'설정'로 등록했다.
  return (
      <div className="tm-my-shell tm-content-enter">
        <div className="tm-my-settings-desktop">
          {/* Desktop page head */}
          <div className="tm-desktop-page-head tm-show-desktop">
            <AppBackLink className="tm-desktop-back" fallbackHref={"/my"}>
              <ChevronLeftIcon size={22} strokeWidth={2.5} />
            </AppBackLink>
            <h1 className="tm-text-heading">{model.title}</h1>
          </div>
          {model.account ? (
            <section>
              <div className="tm-my-section-label">계정 정보</div>
              <Card pad={16}>
                <InfoRow label="로그인 방식" value={model.account.loginMethod} />
                <InfoRow label="이메일" value={model.account.email} />
                <PhoneInfoRow value={model.account.phone} verified={model.account.phoneVerified} />
                {model.account.canRequestPasswordChange ? (
                  <InfoRow
                    label="비밀번호"
                    value="비밀번호 변경"
                    href="/auth/find-account?mode=reset-password"
                  />
                ) : (
                  <InfoRow label="비밀번호" value={model.account.password} />
                )}
              </Card>
            </section>
          ) : null}
          {model.groups.map((section) => <MenuSection key={section.title} section={section} />)}
          {/* 로그아웃의 유일한 진입점. 파괴 액션이 최강 CTA가 되지 않도록 ghost 텍스트 링크 수준으로 축소 */}
          <div className="tm-my-logout-row">
            <Card pad={16} className="tm-my-logout-card">
              <LogoutButton />
            </Card>
          </div>
        </div>
      </div>
  );
}

/**
 * 계정 설정의 휴대폰 행. 번호만 보여주면 미인증 계정도 정상으로 보이는데, 실제로는 그 상태에서
 * 신청·등록이 전부 막힌다. 상태와 인증 진입점을 같은 자리에 둔다.
 */
function PhoneInfoRow({ value, verified }: { value: string; verified?: boolean }) {
  return (
    <div className="tm-info-row">
      <div className="tm-text-caption">휴대폰</div>
      <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 8 }}>
        {verified === true ? (
          <span className="tm-badge tm-badge-grey" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <ShieldCheck size={12} strokeWidth={2.5} aria-hidden="true" />
            인증 완료
          </span>
        ) : null}
        {verified === false ? (
          <Link className="tm-btn tm-btn-sm tm-btn-primary" href={buildPhoneVerifyHref('/my/settings')}>
            인증하기
          </Link>
        ) : null}
        {/* 번호를 끝에 둬야 다른 행의 값과 오른쪽 끝이 맞는다. */}
        <span className="tm-text-label" style={{ textAlign: 'right' }}>{value}</span>
      </div>
    </div>
  );
}

function InfoRow({ label, value, href }: { label: string; value: string; href?: string }) {
  return (
    <div className="tm-info-row">
      <div className="tm-text-caption">{label}</div>
      {href ? (
        <Link className="tm-btn tm-btn-sm tm-btn-neutral" href={href}>
          {value}
        </Link>
      ) : (
        <div className="tm-text-label" style={{ textAlign: 'right', flex: 1 }}>{value}</div>
      )}
    </div>
  );
}
