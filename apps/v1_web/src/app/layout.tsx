import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { Providers } from './providers';
import { JsonLd } from '@/components/seo/json-ld';
import { PageTransitionController } from '@/components/v1-ui/page-transition-controller';
import { ReleaseVersionWatcher } from '@/components/v1-ui/release-version-watcher';
import { RouteProgressBar } from '@/components/v1-ui/route-progress';
import { ScrollRestoration } from '@/components/v1-ui/scroll-restoration';
import { NavigationHistoryTracker } from '@/components/v1-ui/navigation-history-tracker';
import { StaticCacheBootstrap } from '@/components/v1-ui/static-cache-bootstrap';
import { publicAssetPath } from '@/lib/assets';
import { buildSiteVerification, getSiteOrigin, SITE_FEED_ALTERNATE_TYPES, SITE_TITLE_TEMPLATE } from '@/lib/seo';
import { fetchPublicSiteInfo } from '@/lib/public-site/site-info';
import { buildSiteIdentityLd } from '@/lib/structured-data';
import { THEME_INIT_SCRIPT } from '@/lib/theme';
import { LIST_REGION_INIT_SCRIPT } from '@/lib/list-region-memory';
import { HOME_LAYOUT_INIT_SCRIPT } from '@/lib/home-layout-init-script';
import { TEAMS_MY_TEAMS_INIT_SCRIPT } from '@/lib/teams-my-teams-hint';
import { TEAMS_RECRUIT_STRIP_INIT_SCRIPT } from '@/lib/teams-recruit-strip-hint';
import './pretendard-variable.css';
import './globals.css';
import './desktop/index.css';

export const metadata: Metadata = {
  metadataBase: new URL(getSiteOrigin()),
  applicationName: 'Teameet',
  title: {
    default: 'Teameet',
    template: SITE_TITLE_TEMPLATE,
  },
  description: '같이 뛸 사람을 한 번에 — 축구·풋살·러닝·수영 매치·팀 플랫폼. 축구·풋살 대회도 열려요.',
  category: 'sports',
  formatDetection: { email: false, address: false, telephone: false },
  alternates: { types: SITE_FEED_ALTERNATE_TYPES },
  verification: buildSiteVerification(),
  icons: {
    icon: [
      { url: publicAssetPath('/favicon.png'), type: 'image/png', sizes: '32x32' },
      { url: publicAssetPath('/brand/icon-192.png'), type: 'image/png', sizes: '192x192' },
      { url: publicAssetPath('/brand/icon-512.png'), type: 'image/png', sizes: '512x512' },
    ],
    apple: [{ url: publicAssetPath('/brand/apple-touch-icon.png'), sizes: '180x180' }],
  },
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: ReactNode;
}>) {
  const siteInfo = await fetchPublicSiteInfo();
  return (
    <html lang="ko" suppressHydrationWarning>
      <head>
        {/* 첫 페인트 전에 .dark 클래스를 동기 적용해 FOUC(테마 깜빡임)를 막는다.
            상수 문자열만 담으므로(외부 입력 없음) XSS 위험이 없다 — src/lib/theme.ts 참고. */}
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
        {/* 홈 불러오는 중 화면이 로그인/손님 모양 중 무엇을 보일지 첫 페인트 전에 정한다(lib/home-layout-hint.ts). 상수 문자열이다. */}
        <script dangerouslySetInnerHTML={{ __html: HOME_LAYOUT_INIT_SCRIPT }} />
        {/* 팀 목록의 모집 줄 자리를 잡을지 첫 페인트 전에 정한다(lib/teams-recruit-strip-hint.ts). 상수 문자열이다. */}
        <script dangerouslySetInnerHTML={{ __html: TEAMS_RECRUIT_STRIP_INIT_SCRIPT }} />
        {/* 팀 목록 맨 위 「내 팀」 줄의 자리를 잡을지 첫 페인트 전에 정한다(lib/teams-my-teams-hint.ts). 상수 문자열이다. */}
        <script dangerouslySetInnerHTML={{ __html: TEAMS_MY_TEAMS_INIT_SCRIPT }} />
        {/* 목록 머리의 내 지역 안내 줄 자리를 잡을지 첫 페인트 전에 정한다(lib/list-region-memory.ts). 상수 문자열이다. */}
        <script dangerouslySetInnerHTML={{ __html: LIST_REGION_INIT_SCRIPT }} />
        {/* Organization·WebSite 엔티티는 사이트 전체에서 여기 한 번만 선언한다 —
            페이지마다 다시 선언하면 같은 실체가 검색엔진 안에서 쪼개진다. 개별 페이지의
            구조화 데이터는 @id로 이 선언을 참조한다(src/lib/structured-data.ts 참고). */}
        <JsonLd data={buildSiteIdentityLd(siteInfo)} />
      </head>
      <body>
        <NavigationHistoryTracker />
        <RouteProgressBar />
        <PageTransitionController />
        <ReleaseVersionWatcher />
        <ScrollRestoration />
        <StaticCacheBootstrap />
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
