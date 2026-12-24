'use client';

import { useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Check, X } from 'lucide-react';
import { attendanceStatusLabel, isScheduleStaleConflict, mapScheduleErrorMessageUnlessGated } from '@/components/team-schedules/team-schedules.view-model';
import { useV1SetMyScheduleAttendance } from '@/hooks/use-v1-api';
import { v1Keys } from '@/lib/query-keys';
import type { V1ClientSettableAttendanceStatus, V1TeamScheduleListItem } from '@/types/api';

// Separate module so the /my todo list does not load the whole team calendar for its two answer buttons.
/**
 * 줄 아래 나눔 바 — 같은 무게의 [✓ 참석]·[✕ 불참] 두 칸(2026-12-25 사용자 확정). 자체전 투표 줄도 같이 쓴다.
 * 어느 쪽도 먼저 칠하지 않아 고르기 전에 이미 고른 것처럼 보이지 않는다(2026-12-07). 바가 곧 "응답 전"이라 따로 배지를 두지 않는다.
 */
export function AnswerSplit({ title, disabled, error, onAnswer }: {
  title: string;
  disabled: boolean;
  error: string | null;
  onAnswer: (status: V1ClientSettableAttendanceStatus) => void;
}) {
  const button = (status: V1ClientSettableAttendanceStatus, icon: ReactNode) => (
    <button
      type="button"
      className="tm-btn tm-btn-sm tm-btn-ghost"
      disabled={disabled}
      aria-label={`${title} ${attendanceStatusLabel(status)}`}
      onClick={() => onAnswer(status)}
    >
      {icon}
      {attendanceStatusLabel(status)}
    </button>
  );
  return (
    <>
      <div className="tm-team-cal-split" role="group" aria-label={`${title} 참석 응답`}>
        {button('GOING', <Check size={16} strokeWidth={2.4} aria-hidden="true" />)}
        {button('NOT_GOING', <X size={16} strokeWidth={2.4} aria-hidden="true" />)}
      </div>
      {error ? <p className="tm-text-caption tm-team-cal-answer-error" role="alert">{error}</p> : null}
    </>
  );
}

/** 응답하지 않은 일정의 응답 버튼. 친선도 같은 말(참석·불참)을 쓴다. 응답이 없으니 출석 행 버전은 0 이다. */
export function AnswerButtons({ teamId, schedule, title, compact }: {
  teamId: string;
  schedule: V1TeamScheduleListItem;
  title: string;
  /** 마이 「알림」 — 나눔 바 없이 줄 오른쪽에 [불참][참석] 두 버튼만(2026-12-11 마이 B안). */
  compact?: boolean;
}) {
  const mutation = useV1SetMyScheduleAttendance(teamId, schedule.id);
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const answer = (status: V1ClientSettableAttendanceStatus) => {
    setError(null);
    mutation.mutate(
      { status, expectedVersion: 0 },
      {
        onError: (err) => {
          setError(mapScheduleErrorMessageUnlessGated(err, '응답을 보내지 못했어요. 다시 시도해 주세요.'));
          // 다른 기기에서 먼저 응답해 목록이 낡았으면(버전 충돌 등) 목록을 다시 읽어 줄을 "내 응답"으로 바꾼다 —
          // 그대로 두면 버전 0 으로 같은 실패를 되풀이한다.
          if (isScheduleStaleConflict(err)) {
            void queryClient.invalidateQueries({ queryKey: [...v1Keys.team(teamId), 'schedules'] });
            // 마이페이지 달력은 내 일정(`/me/schedule`)을 읽는다.
            void queryClient.invalidateQueries({ queryKey: [...v1Keys.all, 'me', 'schedule'] });
          }
        },
      },
    );
  };
  if (!compact) return <AnswerSplit title={title} disabled={mutation.isPending} error={error} onAnswer={answer} />;
  const button = (status: V1ClientSettableAttendanceStatus, tone: 'neutral' | 'primary') => (
    <button
      type="button"
      className={`tm-btn tm-btn-sm tm-btn-${tone}`}
      disabled={mutation.isPending}
      aria-label={`${title} ${attendanceStatusLabel(status)}`}
      onClick={() => answer(status)}
    >
      {attendanceStatusLabel(status)}
    </button>
  );
  return (
    <div className="tm-my-answer" role="group" aria-label={`${title} 참석 응답`}>
      {button('NOT_GOING', 'neutral')}
      {button('GOING', 'primary')}
      {error ? <p className="tm-text-caption tm-team-cal-answer-error" role="alert">{error}</p> : null}
    </div>
  );
}
