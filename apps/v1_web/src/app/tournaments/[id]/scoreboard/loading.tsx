import { ScoreboardStageMessage } from '@/components/scoreboard/scoreboard-stage-message';

// 상위 [id]/loading.tsx 의 상세 화면 스켈레톤이 TV 에 비치지 않게 이 세그먼트가 따로 가진다.
export default function ScoreboardLoading() {
  return <ScoreboardStageMessage kind="loading" />;
}
