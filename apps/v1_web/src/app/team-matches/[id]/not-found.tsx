import type { Metadata } from 'next';
import { NotFoundScreen } from '@/components/v1-ui/not-found-screen';
import { buildNoIndexMetadata } from '@/lib/seo';

export const metadata: Metadata = buildNoIndexMetadata('팀매치를 찾을 수 없어요');

export default function TeamMatchNotFound() {
  return <NotFoundScreen back={{ href: '/team-matches', title: '팀매치' }} />;
}
