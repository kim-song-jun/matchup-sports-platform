import type { Metadata } from 'next';
import { NotFoundScreen } from '@/components/v1-ui/not-found-screen';
import { buildNoIndexMetadata } from '@/lib/seo';

// 전역 404. 이 파일이 없으면 Next.js 기본 화면(영문 "This page could not be found",
// 링크 0개)이 떠서 만료·삭제된 링크로 들어온 사용자가 완전히 갇힌다.
export const metadata: Metadata = buildNoIndexMetadata('페이지를 찾을 수 없어요');

export default function NotFound() {
  return <NotFoundScreen />;
}
