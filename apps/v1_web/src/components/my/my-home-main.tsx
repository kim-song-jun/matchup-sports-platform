'use client';

import { MyScheduleCalendarCard } from './my-schedule-calendar-card';
import { MyTodoSection, useMyTodoSources } from './my-todo-section';

/**
 * 「지금 처리할 것」과 「내 일정」을 한 번에 드러낸다. 처리할 것은 조회 셋(일정·초대·후기)이 따로 도착하며 줄이 늘고,
 * 그때마다 아래 일정 카드가 밀린다 — 셋이 다 끝나기 전에는 스켈레톤 하나만 두고, 끝나면 둘을 같이 그린다.
 * 일정 카드는 기다리는 동안에도 마운트해 조회를 먼저 시작해 둔다(그리기만 미룬다).
 */
export function MyHomeMain({ phoneVerified }: { phoneVerified?: boolean }) {
  const sources = useMyTodoSources();
  return (
    <>
      {sources.settled ? <MyTodoSection phoneVerified={phoneVerified} sources={sources} /> : <MyHomeMainSkeleton />}
      <MyScheduleCalendarCard reveal={sources.settled} />
    </>
  );
}

/** 프로필이 오기 전과 처리할 것·일정을 기다리는 동안의 자리. 통째로 바꿔 끼우는 자리라 높이를 맞출 필요는 없다 — 밀리는 것은 살아 남는 노드뿐이다. */
export function MyHomeMainSkeleton() {
  return (
    <div className="tm-my-block" aria-busy="true">
      <p className="sr-only" role="status">내 일정을 불러오는 중이에요.</p>
      <div className="tm-my-block-head" aria-hidden="true">
        <div className="tm-skeleton tm-my-block-title-skeleton" />
      </div>
      <div className="tm-my-rows-skeleton" aria-hidden="true">
        {[0, 1].map((index) => <div key={index} className="tm-skeleton tm-my-row-skeleton" />)}
      </div>
    </div>
  );
}

/** 프로필 줄이 오기 전의 자리 — 줄 높이는 `.tm-my-profile-row` 의 min-height 가 정해 바로가기가 밀리지 않는다. */
export function MyProfileRowSkeleton() {
  return (
    <div className="tm-my-profile-row" aria-hidden="true">
      <span className="tm-skeleton tm-my-profile-avatar-skeleton" />
      <span className="tm-my-row-body">
        <span className="tm-skeleton tm-my-profile-name-skeleton" />
        <span className="tm-skeleton tm-my-profile-meta-skeleton" />
      </span>
    </div>
  );
}
