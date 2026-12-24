'use client';

import { PlacePicker } from '@/components/v1-ui/place-picker';
import { PLACE_PENDING_MESSAGE } from '@/components/team-schedules/schedule-place-field';
import { SCHEDULE_PLACE_NAME_MAX_LENGTH } from '@/lib/place';
import type { TeamFormViewModel } from './teams.types';

/** 팀 만들기·정보 수정이 같이 쓰는 홈구장 칸(선택). */
export function TeamHomePlaceField({ team, form }: { team: TeamFormViewModel['team']; form: TeamFormViewModel['form'] }) {
  return (
    <div>
      <PlacePicker
        label="홈구장 (선택)"
        value={team.homePlace ?? null}
        onChange={(value) => form?.onFieldChange('homePlace', value)}
        onPendingTextChange={(text) => {
          if (text !== (team.homePlacePendingText ?? '')) form?.onFieldChange('homePlacePendingText', text);
        }}
        maxLength={SCHEDULE_PLACE_NAME_MAX_LENGTH}
        manualHint="이름만 저장돼요. 팀 상세에는 지도 링크 없이 이름만 보여요."
      />
      {team.homePlacePendingText ? (
        <div className="tm-text-caption" role="status" style={{ marginTop: 'var(--spacing-2)' }}>{PLACE_PENDING_MESSAGE}</div>
      ) : null}
      {team.homePlace ? (
        <button type="button" className="tm-btn tm-btn-sm tm-btn-neutral" style={{ marginTop: 'var(--spacing-2)' }} onClick={() => form?.onFieldChange('homePlace', null)}>
          홈구장 삭제
        </button>
      ) : (
        <div className="tm-text-caption" style={{ marginTop: 'var(--spacing-2)' }}>정하지 않으면 ‘미정’으로 보여요.</div>
      )}
    </div>
  );
}
