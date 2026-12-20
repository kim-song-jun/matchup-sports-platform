import type { MatchDetailViewModel } from './matches.types';
import type { V1MatchApiStatus, V1ViewerState } from '@/types/api';
import { formatMonthDay } from '@/lib/date-utils';

/**
 * 순수 로직이라 별도 모듈로 분리 — matches-client.tsx('use client', React Query/Next
 * navigation 의존)에 함께 있으면 단위 테스트가 무거운 클라이언트 엔트리를 함께 로드하게
 * 되어 테스트 격리·번들 경계가 흐려진다(Copilot 리뷰 지적, PR #58).
 */
export function toDetailMode(viewerState: V1ViewerState, status: V1MatchApiStatus): MatchDetailViewModel['mode'] {
  if (viewerState === 'host') return 'mine';
  if (viewerState === 'requested') return 'pending';
  // 취소된 매치는 viewerState 기반 승인 판정보다 우선한다 — cancel()은 이미 승인된 참가자의
  // v1MatchParticipant row만 'cancelled'로 바꾸고 v1MatchApplication.status는 'approved'로 남겨두므로
  // viewerState는 여전히 'approved'/'participant'로 조회된다. 이 분기가 없으면 알림으로는 "매치가
  // 취소됐어요"를 받은 참가자가 상세 화면에서는 초록 '승인 완료' 배지·"참가를 확정했어요. 경기 당일
  // 늦지 않게 도착해 주세요"를 그대로 보게 된다(2026-08-27 감사 m-cancelled-match-detail-mode).
  if (status === 'cancelled') return 'closed';
  if (viewerState === 'approved' || viewerState === 'participant') return 'approved';
  // 참가한 적 없는 뷰어(viewerState:'none')가 마감류 매치를 보는 경우 — 'approved'를 재사용하면
  // 실제 승인 참가자와 동일한 초록 배너("참가를 확정했어요")가 잘못 뜬다(never-applied 뷰어에게
  // 거짓 참가 확정 안내). 별도 'closed' mode로 구분해 중립(회색) 안내로 렌더링한다.
  if (status === 'closed' || status === 'completed' || status === 'expired' || status === 'full' || status === 'in_progress' || status === 'completion_pending' || status === 'on_hold' || status === 'scheduled') return 'closed';
  return 'default';
}

/**
 * 호스트가 내 신청·참가를 끝낸 뒤 본인에게 보여 줄 안내. 상태가 끝난 줄 모르고 경기 당일 나가는 일을 막으려는
 * 것이라 확정 안내(승인 완료 카드)와 같은 자리에 둔다. 매치 자체가 취소됐을 때의 `cancelled_by_host` 는
 * 매치 취소 안내가 이미 말하므로 제외한다.
 */
export function toEndedNotice(
  viewerState: V1ViewerState,
  status: V1MatchApiStatus,
  options: { reason?: string | null; canReapply?: boolean } = {},
): MatchDetailViewModel['endedNotice'] {
  if (viewerState !== 'cancelled_by_host' || status === 'cancelled') return null;
  const reason = options.reason?.trim();
  return {
    title: '호스트가 참가 승인을 취소했어요',
    body: `이제 이 경기의 참가자가 아니에요.${reason ? ` 사유: ${reason}` : ''}${options.canReapply ? ' 다시 참가하고 싶다면 다시 신청해 주세요.' : ''}`,
  };
}

/**
 * 호스트가 신청을 거절한 사람에게 신청 버튼 위에서 거절 사실과 다시 신청할 수 있는지를 알린다. `canReapply` 를
 * 아직 모르면(자격 확인 중) 제목만 보여 줘서 문장이 바뀌어 보이지 않게 한다. 매치 자체가 취소됐으면 매치 취소 안내가 말한다.
 */
export function toRejectedNotice(
  viewerState: V1ViewerState,
  status: V1MatchApiStatus,
  options: { rejectedAt?: string | null; canReapply?: boolean } = {},
): MatchDetailViewModel['rejectedNotice'] {
  if (viewerState !== 'rejected' || status === 'cancelled') return null;
  const day = formatMonthDay(options.rejectedAt);
  const title = day ? `${day} 신청이 거절됐어요` : '신청이 거절됐어요';
  if (options.canReapply === undefined) return { title };
  return {
    title,
    body: options.canReapply ? '다시 신청할 수 있어요. 호스트가 한 번 더 확인해요.' : '지금은 이 매치에 다시 신청할 수 없어요.',
  };
}
