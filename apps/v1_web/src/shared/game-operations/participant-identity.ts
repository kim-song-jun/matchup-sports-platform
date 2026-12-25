import type { GameParticipantIdentity } from '@/types/game-operations';

/**
 * 실명은 대회 운영진에게만 내려온다(`GameLineupParticipant.identity`). 값이 없는 쪽(팀 매니저 등)은
 * 키 자체가 없어서 이 모듈의 함수가 "닉네임만"으로 돌아간다 — 화면이 권한을 따로 판단하지 않는다.
 */

/**
 * 운영 콘솔·결과 화면·어드민의 선수 이름 규칙 하나 — 실명이 있으면 `실명 (닉네임)`, 없으면 닉네임 그대로.
 * 실명과 닉네임이 같아도 두 번 쓴다(2026-10-18 사용자 결정 — 어느 화면이든 같은 모양).
 * 다른 모양의 행(경기 명단 `realName`·어드민 참가 명단)도 `rosterPersonLabel` 을 거쳐 이 함수로 온다.
 */
export function participantIdentityName(participant: {
  readonly displayNameSnapshot: string;
  readonly identity?: Pick<GameParticipantIdentity, 'realName'> | null;
}): string {
  const realName = participant.identity?.realName?.trim();
  return realName ? `${realName} (${participant.displayNameSnapshot})` : participant.displayNameSnapshot;
}
