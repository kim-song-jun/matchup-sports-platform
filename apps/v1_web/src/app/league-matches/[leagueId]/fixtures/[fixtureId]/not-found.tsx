import type { Metadata } from 'next';
import { NotFoundScreen } from '@/components/v1-ui/not-found-screen';
import { ShellBackFallback } from '@/components/v1-ui/shell-back-fallback';
import { buildNoIndexMetadata } from '@/lib/seo';

export const metadata: Metadata = buildNoIndexMetadata('경기를 찾을 수 없어요');

// 이 화면이 404 인 이유가 주소의 리그가 없어서일 수 있다 — route-chrome 의 기본 상위(`/tournaments/:leagueId`)로 보내면 또 404 다.
// 들어온 화면이 있으면 셸이 그곳으로 보내고, 없을 때만 이 목록으로 간다.
export default function LeagueFixtureNotFound() {
  return (
    <>
      <ShellBackFallback href="/tournaments?kind=league" />
      <NotFoundScreen />
    </>
  );
}
