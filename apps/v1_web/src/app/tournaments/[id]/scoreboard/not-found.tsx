import type { Metadata } from 'next';
import { ScoreboardStageMessage } from '@/components/scoreboard/scoreboard-stage-message';
import { buildNoIndexMetadata } from '@/lib/seo';

export const metadata: Metadata = buildNoIndexMetadata('공개된 대회·리그만 볼 수 있어요');

export default function ScoreboardNotFound() {
  return <ScoreboardStageMessage kind="private" />;
}
