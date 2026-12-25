import type { Metadata } from 'next';
import { NotFoundScreen } from '@/components/v1-ui/not-found-screen';
import { buildNoIndexMetadata } from '@/lib/seo';

export const metadata: Metadata = buildNoIndexMetadata('선수를 찾을 수 없어요');

export default function UserNotFound() {
  return <NotFoundScreen back={{ href: '/teams' }} />;
}
