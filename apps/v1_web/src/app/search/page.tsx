import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SearchExperience } from '@/components/search/search-experience';
import { PageSkeleton } from '@/components/v1-ui/page-skeleton';

export const metadata: Metadata = { title: '검색' };

// 검색어를 `useSearchParams` 로 읽는다 — 정적 HTML 에는 뼈대만 담기고 브라우저가 주소의 검색어로 첫 그림을 그린다.
export default function SearchPage() {
  return (
    <Suspense fallback={<PageSkeleton variant="list" />}>
      <SearchExperience />
    </Suspense>
  );
}
