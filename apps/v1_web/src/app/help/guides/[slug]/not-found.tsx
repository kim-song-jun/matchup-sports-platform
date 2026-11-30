import type { Metadata } from 'next';
import { NotFoundScreen } from '@/components/v1-ui/not-found-screen';
import { buildNoIndexMetadata } from '@/lib/seo';

export const metadata: Metadata = buildNoIndexMetadata('이용 가이드를 찾을 수 없어요');

export default function HelpGuideNotFound() {
  return <NotFoundScreen back={{ href: '/help', title: '도움말' }} />;
}
