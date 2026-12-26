import type { ReactNode } from 'react';

// proxy.ts 가 검색·AI 로봇 요청을 주소는 그대로 둔 채 이 폴더로 넘긴다. 원래 라우트의 page·layout 을 다시 내보내기만 하고
// loading.tsx 는 두지 않는다 — 두면 본문이 다시 숨은 조각으로 밀린다.
// 원래 page 의 revalidate 는 다시 내보내도 읽히지 않으므로 여기서 요청 시점 렌더를 정한다. 빌드 때 구우면 빈 목록이 나간다.
export const revalidate = 0;

export default function CrawlerHtmlLayout({ children }: { children: ReactNode }) {
  return children;
}
