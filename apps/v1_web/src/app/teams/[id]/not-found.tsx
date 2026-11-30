import type { Metadata } from 'next';
import { NotFoundScreen } from '@/components/v1-ui/not-found-screen';
import { buildNoIndexMetadata } from '@/lib/seo';

export const metadata: Metadata = buildNoIndexMetadata('팀을 찾을 수 없어요');

export default function TeamNotFound() {
  return <NotFoundScreen back={{ href: '/teams', title: '팀 상세' }} />;
}
