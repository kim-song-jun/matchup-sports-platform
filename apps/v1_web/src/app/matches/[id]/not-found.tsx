import type { Metadata } from 'next';
import { NotFoundScreen } from '@/components/v1-ui/not-found-screen';
import { buildNoIndexMetadata } from '@/lib/seo';

export const metadata: Metadata = buildNoIndexMetadata('매치를 찾을 수 없어요');

export default function MatchNotFound() {
  return <NotFoundScreen back={{ href: '/matches', title: '매치' }} />;
}
