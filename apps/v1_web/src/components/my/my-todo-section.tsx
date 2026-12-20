'use client';

import Link from 'next/link';
import { useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { buildPhoneVerifyHref } from '@/components/auth/phone-verification/phone-verify-route';
import { AnswerButtons } from '@/components/teams/team-schedule-calendar';
import {
  answerableSchedule,
  dayLabel,
  mergeTeamCalendarEntries,
  todayKey,
} from '@/components/teams/team-schedule-calendar.model';
import { usePendingReviewsSummary } from '@/components/tournaments/pending-review-card';
import { LG_UP_MEDIA_QUERY, useMediaQuery } from '@/hooks/use-media-query';
import { useV1MySchedule, useV1ReceivedInvitations } from '@/hooks/use-v1-api';
import { formatKstTime } from '@/lib/date-utils';
import { gaClick } from '@/lib/click-analytics';

/** 처음엔 이만큼만 보이고 나머지는 [N개 더보기]로 제자리에서 펼친다. */
const VISIBLE_ROWS = 3;
/** 참석 응답은 앞으로 이 기간 안의 일정만 묻는다 — 몇 달 치를 미리 만든 팀의 일정이 할 일을 덮지 않게. */
const RSVP_WINDOW_MS = 14 * 86_400_000;
/** 후기는 경기 뒤 7일 안에 쓴다(서버 `review-deadline.ts` 기본값). 순서를 정할 때만 쓴다. */
const REVIEW_WINDOW_MS = 7 * 86_400_000;
const NO_DEADLINE = Number.MAX_SAFE_INTEGER;
const reviewDue = (completedAt: string | null | undefined) =>
  completedAt ? Date.parse(completedAt) + REVIEW_WINDOW_MS : NO_DEADLINE;

/** 조회가 아직 답이 없어도 이만큼 지나면 도착한 것만으로 그린다 — 요청 하나가 멎어도 영역이 비지 않게. */
export const MY_TODO_SETTLE_CAP_MS = 2500;

/**
 * 「지금 처리할 것」이 기대는 조회 셋(일정·초대·후기). 호출 지점을 하나로 둔다 — 호출마다 `now` 가 달라
 * 일정 조회 키(`to`)가 갈라져 같은 요청이 한 번 더 나간다.
 * `settled` 는 셋 모두 답(실패 포함)이 오면 마운트 동안 켜진 채 유지된다(래치) — 실패한 조회가 다시 불러오며 pending 으로
 * 돌아가거나 세션 힌트(`hasStoredV1Session`)가 바뀌어도 스켈레톤이 다시 서지 않는다. 답이 늦어도 상한 뒤에는 켠다.
 */
export function useMyTodoSources() {
  const now = useMemo(() => new Date(), []);
  const schedule = useV1MySchedule({
    from: new Date(`${todayKey(now)}T00:00:00+09:00`).toISOString(),
    // 렌더마다 값이 바뀌지 않게 `now`(고정)에서 계산한다.
    to: new Date(now.getTime() + RSVP_WINDOW_MS).toISOString(),
    status: 'scheduled',
    limit: 100,
  });
  const invitations = useV1ReceivedInvitations();
  const reviews = usePendingReviewsSummary();
  const [latched, setLatched] = useState(false);
  const answered = !schedule.isPending && !invitations.isPending && !reviews.loading;
  // 렌더 중 상태 갱신 — effect 로 미루면 답이 온 렌더가 스켈레톤으로 한 번 더 그려진다.
  if (answered && !latched) setLatched(true);
  useEffect(() => {
    if (latched) return undefined;
    const timer = setTimeout(() => setLatched(true), MY_TODO_SETTLE_CAP_MS);
    return () => clearTimeout(timer);
  }, [latched]);
  return { now, schedule, invitations, reviews, settled: latched };
}

export type MyTodoSources = ReturnType<typeof useMyTodoSources>;

/**
 * 마이페이지 「지금 처리할 것」 — 본인인증, 참석 응답, 남은 후기, 받은 초대를 급한 순으로 모은다.
 * 본인인증(안 하면 신청이 막힌다)이 맨 위, 그다음 마감이 빠른 순, 마감이 없는 초대가 맨 아래.
 * 처리할 것이 하나도 없으면 섹션 자체를 그리지 않는다.
 */
export function MyTodoSection({ phoneVerified, sources }: { phoneVerified?: boolean; sources: MyTodoSources }) {
  const { now, schedule, invitations: invitationQuery, reviews } = sources;
  const invitations = invitationQuery.data?.items ?? [];
  const wide = useMediaQuery(LG_UP_MEDIA_QUERY);
  const { eventRemaining, eventItems, tournamentItems } = reviews;
  const [showAll, setShowAll] = useState(false);
  const titleId = useId();
  const listId = useId();

  const todos: Array<{ due: number; row: ReactNode }> = [];
  if (phoneVerified === false) {
    todos.push({
      due: 0,
      row: (
        <TodoRow
          key="phone"
          option="phone"
          title="휴대폰 본인인증이 필요해요"
          sub="인증해야 대회 신청·팀 활동을 할 수 있어요."
          href={buildPhoneVerifyHref('/my')}
          action="인증하기"
        />
      ),
    });
  }
  const items = schedule.data?.items ?? [];
  for (const entry of mergeTeamCalendarEntries({ schedules: items, games: [], internalMatches: [], now })) {
    const answerable = answerableSchedule(entry, now);
    const item = items.find((row) => row.id === answerable?.id);
    if (!answerable || !item) continue;
    todos.push({
      due: Date.parse(item.rsvpDeadlineAt ?? item.startAt),
      row: (
        <li key={entry.key} className="tm-my-todo-answer">
          <Link className="tm-my-row-body tm-pressable" href={`/teams/${item.teamId}/schedules/${item.id}`}>
            <span className="tm-text-label">{entry.title}</span>
            <span className="tm-text-caption">
              {[item.teamName, entry.dateKey && entry.startAt ? `${dayLabel(entry.dateKey)} ${formatKstTime(entry.startAt)}` : null]
                .filter(Boolean).join(' · ')}
            </span>
          </Link>
          <AnswerButtons teamId={item.teamId} schedule={answerable} title={entry.title} compact />
        </li>
      ),
    });
  }
  if (eventRemaining > 0) {
    todos.push({
      due: Math.min(NO_DEADLINE, ...eventItems.map((item) => reviewDue(item.completedAt))),
      row: <TodoRow key="review" option="review" title="경기 후기가 남아 있어요" sub={`${eventRemaining}건`} href="/my/reviews" action="작성" />,
    });
  }
  const tournament = tournamentItems[0];
  if (tournament) {
    todos.push({
      due: reviewDue(tournament.completedAt),
      row: (
        <TodoRow
          key="tournament-review"
          option="review"
          title="대회 후기가 남아 있어요"
          sub={tournament.tournamentTitle}
          href={`/tournaments/${tournament.tournamentId}/awards`}
          action="작성"
        />
      ),
    });
  }
  if (invitations.length > 0) {
    todos.push({
      due: NO_DEADLINE,
      row: (
        <TodoRow
          key="invitation"
          option="invite"
          title="팀 초대가 왔어요"
          sub={invitations.length > 1 ? `${invitations[0].team.name} 외 ${invitations.length - 1}팀` : invitations[0].team.name}
          href="/my/invitations"
          action="확인"
        />
      ),
    });
  }
  if (todos.length === 0) {
    // 넓은 화면은 이 자리가 윗줄 오른쪽 열이라 비우면 화면이 휑하다. 아직 못 읽었거나 실패했으면 "없다"고 말하지 않는다.
    if (!wide || !schedule.data || !invitationQuery.data) return null;
    return (
      <section className="tm-my-block tm-my-todo" aria-labelledby={titleId}>
        <div className="tm-my-block-head">
          <h2 id={titleId} className="tm-text-body-lg">지금 처리할 것</h2>
        </div>
        <p className="tm-text-caption">지금 처리할 것이 없어요</p>
      </section>
    );
  }
  todos.sort((a, b) => a.due - b.due);
  const hiddenCount = Math.max(0, todos.length - VISIBLE_ROWS);

  return (
    <section className="tm-my-block tm-my-todo" aria-labelledby={titleId}>
      <div className="tm-my-block-head">
        <h2 id={titleId} className="tm-text-body-lg">
          지금 처리할 것 <span className="tab-num" style={{ color: 'var(--blue700)' }}>{todos.length}</span>
        </h2>
      </div>
      <ul id={listId} className="tm-my-rows">
        {(showAll ? todos : todos.slice(0, VISIBLE_ROWS)).map((todo) => todo.row)}
      </ul>
      {hiddenCount > 0 ? (
        <button
          type="button"
          className="tm-btn tm-btn-sm tm-btn-ghost tm-btn-block tm-my-todo-more"
          aria-expanded={showAll}
          aria-controls={listId}
          onClick={() => setShowAll((value) => !value)}
        >
          {showAll ? '접기' : `${hiddenCount}개 더보기`}
          {showAll ? <ChevronUp size={16} aria-hidden="true" /> : <ChevronDown size={16} aria-hidden="true" />}
        </button>
      ) : null}
    </section>
  );
}

function TodoRow({ option, title, sub, href, action }: { option: 'phone' | 'review' | 'invite'; title: string; sub?: string; href: string; action: string }) {
  return (
    <li className="tm-my-row">
      <span className="tm-my-row-body">
        <span className="tm-text-label">{title}</span>
        {sub ? <span className="tm-text-caption">{sub}</span> : null}
      </span>
      <Link className="tm-btn tm-btn-sm tm-btn-neutral" href={href} aria-label={`${title} ${action}`} {...gaClick('my_todo', { option })}>{action}</Link>
    </li>
  );
}
