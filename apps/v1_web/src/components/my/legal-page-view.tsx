import { ChevronLeftIcon } from '@/components/v1-ui/icons';
import { Card, ListItem } from '@/components/v1-ui/primitives';
import type { SettingsViewModel } from './my.types';
import { AppBackLink } from '@/components/v1-ui/app-back-link';

// model prop is intentionally unused — LegalPageView renders static legal content only.
// The prop is kept for backward compatibility with the existing page.tsx caller.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function LegalPageView({ model: _model }: { model: SettingsViewModel }) {
  // 셸 승격(U36): title/activeTab/bottomNav/backHref는 route-chrome/fragments/my-home.ts로 옮겼다(정적).
  return (
      <div className="tm-my-shell tm-content-enter">
        <div className="tm-my-settings-desktop">
          <div className="tm-desktop-page-head tm-show-desktop">
            <AppBackLink className="tm-desktop-back" fallbackHref={"/my/settings"}>
              <ChevronLeftIcon size={22} strokeWidth={2.5} />
            </AppBackLink>
            <h1 className="tm-text-heading">약관 및 정책</h1>
          </div>
          <Card pad={16}>
            <ListItem title="이용약관" trailing="2026.05" href="/terms?document=terms" chev />
            <ListItem title="개인정보 처리방침" trailing="2026.05" href="/terms?document=privacy" chev />
            {/* chevron 만 있고 href 가 없어 눌러도 아무 데도 가지 않았다(2026-09-04 감사). */}
            <ListItem title="위치기반 서비스 약관" trailing="선택" href="/terms?document=location" chev />
          </Card>
        </div>
      </div>
  );
}
