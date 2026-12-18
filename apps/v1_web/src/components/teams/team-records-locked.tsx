import { Lock } from 'lucide-react';
import { EmptyState } from '@/components/v1-ui/primitives';

/** 서버가 기록 조회를 막을 때 내려주는 도메인 코드(`GET /teams/:id/records`). */
export const TEAM_RECORDS_HIDDEN_CODE = 'TEAM_RECORDS_HIDDEN';

/**
 * 팀이 기록 공개를 껐을 때 팀원이 아닌 사람이 기록 탭·전적 화면을 열면 보이는 안내(2026-12-18 B안).
 * 탭 자체는 그대로 두고(자물쇠도 붙이지 않는다) 여는 순간에만 이 안내가 나온다.
 */
export function TeamRecordsLocked() {
  return (
    <div className="tm-team-records-locked" role="status">
      <EmptyState
        icon={<Lock size={36} strokeWidth={1.5} />}
        title="기록은 팀원에게만 공개돼요"
        sub="팀에 가입하면 팀 기록과 선수 기록을 볼 수 있어요."
      />
    </div>
  );
}
