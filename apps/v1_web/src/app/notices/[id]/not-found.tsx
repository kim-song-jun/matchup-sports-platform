import type { Metadata } from 'next';
import { NotFoundScreen } from '@/components/v1-ui/not-found-screen';
import { buildNoIndexMetadata } from '@/lib/seo';

export const metadata: Metadata = buildNoIndexMetadata('공지사항을 찾을 수 없어요');

export default function NoticeNotFound() {
  return <NotFoundScreen back={{ href: '/notices', title: '공지사항' }} />;
}
