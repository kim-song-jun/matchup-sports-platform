'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { AdminPageHeader, AdminUnderlineTabs } from '@/components/admin';
import { IntegrationsView } from './integrations-view';
import { ReviewPolicyView } from './reviews-view';
import { SiteInfoView } from './site-info-view';

type TabKey = 'integrations' | 'reviews' | 'site-info';

const TABS: { key: TabKey; label: string }[] = [
  { key: 'integrations', label: '연동' },
  { key: 'reviews', label: '후기 정책' },
  { key: 'site-info', label: '사업자 정보' },
];

const DESCRIPTIONS: Partial<Record<TabKey, string>> = {
  integrations: '등록하면 대회 현장 안내에 지도와 길찾기가 보여요.',
  reviews: '결과 확정 뒤 후기를 쓸 수 있는 기간이에요. 대회·팀매치 모두에 적용돼요.',
};

const TAB_BODIES: Record<TabKey, () => React.JSX.Element> = {
  integrations: IntegrationsView,
  reviews: ReviewPolicyView,
  'site-info': SiteInfoView,
};

function tabFromQuery(value: string | null): TabKey {
  return TABS.some((tab) => tab.key === value) ? (value as TabKey) : 'integrations';
}

// useSearchParams 는 Suspense 경계를 요구한다(Next.js App Router).
export default function AdminSettingsHubPage() {
  return (
    <Suspense fallback={null}>
      <SettingsHub />
    </Suspense>
  );
}

/**
 * 설정 허브 — 소형 설정 화면(연동·후기 정책·사업자 정보)을 한 입구로 합친다(A안 사용자 확정,
 * 2026-08-25). 하위 URL(/admin/settings/<탭>)은 리다이렉트로 남는다.
 * 문법은 모니터링·리그 허브와 동일(탭 + ?tab= 딥링크 + URL 재동기화).
 */
function SettingsHub() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();

  const [activeTab, setActiveTab] = useState<TabKey>(() => tabFromQuery(searchParams.get('tab')));
  // 뒤로가기/앞으로가기·외부 내비게이션으로 URL 만 바뀐 경우에도 탭을 따라가게 한다 —
  // 클릭은 setActiveTab 이 즉시 처리하므로 이 effect 는 재동기화 전용이다.
  useEffect(() => {
    setActiveTab(tabFromQuery(searchParams.get('tab')));
  }, [searchParams]);

  function handleTabChange(tab: TabKey) {
    setActiveTab(tab);
    router.replace(tab === 'integrations' ? pathname : `${pathname}?tab=${tab}`, { scroll: false });
  }

  const ActiveBody = TAB_BODIES[activeTab];

  return (
    <>
      <AdminPageHeader eyebrow="설정" title="설정" description={DESCRIPTIONS[activeTab]} />

      <AdminUnderlineTabs
        idPrefix="settings"
        ariaLabel="설정 항목"
        items={TABS}
        activeKey={activeTab}
        onChange={handleTabChange}
        className="mb-4"
      />

      <div
        key={activeTab}
        id={`settings-panel-${activeTab}`}
        role="tabpanel"
        aria-labelledby={`settings-tab-${activeTab}`}
      >
        <ActiveBody />
      </div>
    </>
  );
}
