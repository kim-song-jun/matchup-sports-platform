import { PLACE_PENDING_MESSAGE } from '@/components/team-schedules/schedule-place-field';
import { submittedTextLength } from '@/lib/create-form-limits';

/** 서버 MutateTeamDto 의 `@MaxLength` 와 같은 값이어야 한다. 만들기·수정 입력칸이 함께 쓴다. */
export const TEAM_NAME_MAX_LENGTH = 50;
export const TEAM_INTRODUCTION_MAX_LENGTH = 2000;
export const TEAM_ACTIVITY_MEMO_MAX_LENGTH = 500;

export type TeamTextLimitErrors = { name?: string; description?: string; activityMemo?: string; homePlace?: string };

/**
 * 서버가 이모지를 한 글자로 세므로 입력칸은 막지 않고, 넘은 칸의 안내만 돌려준다(저장·다음 단계가 이것으로 막힌다).
 * 서버는 저장할 때 보내는 값(앞뒤 공백을 뗀 값)을 잰다.
 */
export function teamTextLimitErrors(team: { name: string; description: string; activityMemo: string; homePlacePendingText?: string }): TeamTextLimitErrors {
  const errors: TeamTextLimitErrors = {};
  if (submittedTextLength(team.name) > TEAM_NAME_MAX_LENGTH) errors.name = `팀 이름은 ${TEAM_NAME_MAX_LENGTH}자 이내로 적어 주세요`;
  if (submittedTextLength(team.description) > TEAM_INTRODUCTION_MAX_LENGTH) errors.description = `팀 소개는 ${TEAM_INTRODUCTION_MAX_LENGTH}자 이내로 적어 주세요`;
  if (submittedTextLength(team.activityMemo) > TEAM_ACTIVITY_MEMO_MAX_LENGTH) errors.activityMemo = `활동 메모는 ${TEAM_ACTIVITY_MEMO_MAX_LENGTH}자 이내로 적어 주세요`;
  if (team.homePlacePendingText) errors.homePlace = PLACE_PENDING_MESSAGE;
  return errors;
}
