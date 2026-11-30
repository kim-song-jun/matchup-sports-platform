import Link from 'next/link';
import { AppChrome } from '@/components/v1-ui/shell';
import { ShellBackFallback } from '@/components/v1-ui/shell-back-fallback';

type NotFoundBack = {
  /** Where back goes when the tab has no in-app origin — a list that cannot itself be a 404 for the missing id. */
  href: string;
  /** Header title; omit to keep the route-chrome row's own title and header. */
  title?: string;
};

// activeTab 은 지정하지 않는다 — 404 는 5개 탭 어디에도 속하지 않으므로 활성 탭이 없어야 한다.
// `back` 은 route-chrome 행이 있는 경로(ShellBackFallback)와 없는 경로(AppChrome)를 한 번에 맡는다.
export function NotFoundScreen({ back }: { back?: NotFoundBack }) {
  return (
    <AppChrome title={back?.title ?? ''} backHref={back?.href} desktopHead={Boolean(back?.title)} showNotifications={false}>
      {back ? <ShellBackFallback href={back.href} title={back.title} /> : null}
      <section
        aria-labelledby="not-found-title"
        style={{ padding: '48px 20px', textAlign: 'center', display: 'grid', justifyItems: 'center', gap: 8 }}
      >
        <h1 id="not-found-title" className="tm-text-heading" style={{ margin: 0 }}>
          페이지를 찾을 수 없어요
        </h1>
        <p className="tm-text-body" style={{ margin: 0, color: 'var(--text-muted)' }}>
          주소가 바뀌었거나 삭제된 페이지예요. 아래에서 다시 시작해 주세요.
        </p>
        <div style={{ display: 'grid', gap: 8, width: 'min(100%, 280px)', marginTop: 16 }}>
          <Link className="tm-btn tm-btn-md tm-btn-primary tm-btn-block" href="/home">
            홈으로 가기
          </Link>
          <Link className="tm-btn tm-btn-md tm-btn-neutral tm-btn-block" href="/search">
            검색으로 찾아보기
          </Link>
        </div>
      </section>
    </AppChrome>
  );
}
