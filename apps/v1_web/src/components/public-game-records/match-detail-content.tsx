'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { Card } from '@/components/v1-ui/primitives';
import { MatchVideos } from '@/components/tournaments/match-videos';
import { formatTournamentDateTimeLong } from '@/lib/date-utils';
import { matchOutcomeReasonLabel, toDisplayableOutcomeReason } from '@/lib/match-outcome';
import { pairSecondYellowRed } from '@/lib/second-yellow-red';
import { AbnormalClockBadge } from './abnormal-clock-badge';
import { PresentationIcon } from './card-pair-icon';
import { LiveBadge } from './live-badge';
import {
  fixtureStatusLabel,
  eventPresentation,
  publicCardFacts,
  secondYellowRedPresentation,
  formatClock,
  formatPeriodFormat,
  formatScoreline,
  isClockAbnormal,
  periodLabel,
  isSinglePeriod,
  SINGLE_PERIOD_HEADING,
  presentGameEventParticipantName,
  presentParticipantName,
  resultStateLabel,
} from './format';
import { PenaltyScoreline } from './penalty-scoreline';
import { PublicRedCardPenalty } from './public-red-card-penalty';
import { PublicTeamFoulsRow } from './public-team-fouls';
import { ForfeitRecordsCaption } from './forfeit-records-caption';
import { InlineChevronLink } from './inline-chevron-link';
import { PlaceCard } from '@/components/v1-ui/place-card';
import type { PublicLineupSlot, PublicMatchDetail, PublicMatchEvent } from './types';
import { competitionMatchLabel } from '@/lib/tournament-round-label';

/**
 * 선수 이름을 프로필로 잇는다. **열어도 되는지는 서버가 이미 판단해서** `profileHref` 로
 * 내려주므로(없으면 `null`) 여기서 동의·계정 유무를 다시 따지지 않는다 — 각 선수 링크가
 * 각자 판단하면 언젠가 갈린다.
 */
function ProfileLink({ href, children }: { href: string | null; children: string }) {
  return <InlineChevronLink href={href} label={children} />;
}

function sideLabel(side: PublicMatchDetail['home']): string {
  if (side?.teamName) return side.teamName;
  return side?.registrationId ? '참가팀 비공개' : '미정';
}

/**
 * 스코어보드의 팀 이름. **선수 이름은 프로필로 눌리는데 팀 이름은 아무 데도 못 갔다** —
 * 관전자가 이 경기에서 팀으로 가는 유일한 자리인데 막혀 있었다(alpha 실측).
 *
 * 모집 마감 전에는 서버가 신원을 가려 `teamId` 가 없다. 그때는 `ProfileLink` 와 같은
 * 규칙으로 평문이 된다 — 없는 팀 페이지로 보내지 않는다.
 */
function SideName({ side }: { side: PublicMatchDetail['home'] }) {
  const label = sideLabel(side);
  // `teamId` 만 보면 **`'미정'` 이라는 글자가 팀 페이지로 링크된다** — 두 필드가 각각
  // nullable 이라 id 는 있고 이름만 가려진 조합이 나올 수 있다. 이름이 없으면 링크도 없다.
  if (!side?.teamId || !side.teamName) return <>{label}</>;
  const teamHref = `/teams/${encodeURIComponent(side.teamId)}`;
  return <InlineChevronLink href={teamHref} label={label} chevronSize={16} />;
}

/** `void`/`corrected` states need a visible badge so a stale-looking score is never mistaken for the live truth. */
function ResultStateBadge({ state }: { state: PublicMatchDetail['resultState'] }) {
  if (state === 'pending' || state === 'official') return null;
  const tone = state === 'void' ? 'var(--red700)' : 'var(--blue700)';
  const bg = state === 'void' ? 'var(--red50)' : 'var(--blue50)';
  return (
    // live region 을 쓰지 않는다 — 이 배지는 렌더 후 변하지 않는 정적 텍스트라, role="status"
    // 를 붙이면 스크린리더가 상태 변경으로 오인해 공지한다. 같은 파일의 몰수·중단 배지와
    // 같은 이유이고, `LiveBadge`(경기 시계)처럼 값이 실제로 바뀌는 곳에만 쓴다.
    <span style={{ fontSize: 12, fontWeight: 700, color: tone, background: bg, borderRadius: 'var(--radius-chip)', padding: '3px 8px' }}>
      {resultStateLabel(state)}
    </span>
  );
}

/**
 * 몰수·중단으로 끝난 경기의 표기. 이게 없으면 몰수 0:0 과 실제 0:0 무승부가 관전자
 * 화면에서 **완전히 같아 보인다** — 회고에서 지적된 "왜 그 점수인지 기록 어디에도 없다"가
 * 서버에 사유를 저장해 두고도 그대로 남는 상태다. 운영자가 종료 다이얼로그에서 "사유는
 * 공개 경기 기록에 함께 남는다"는 안내를 읽고 사유를 적으므로, 여기서 보이지 않으면
 * 그 안내 자체가 거짓이 된다.
 *
 * 컬러만으로 구분하지 않는다(WCAG) — 사유 라벨 텍스트가 항상 함께 나온다.
 */
function MatchOutcomeNotice({ outcome }: { outcome: PublicMatchDetail['outcome'] }) {
  const reason = toDisplayableOutcomeReason(outcome?.reason);
  if (outcome === null || reason === null) return null;
  const note = outcome.note?.trim() ?? '';
  return (
    // live region 을 쓰지 않는 이유는 일정 카드의 같은 배지와 동일하다 — 정적 텍스트다.
    <div
      style={{
        marginTop: 12,
        padding: '8px 12px',
        borderRadius: 10,
        background: 'var(--orange50)',
        display: 'flex',
        flexDirection: 'column',
        gap: 4,
        textAlign: 'center',
      }}
    >
      {/* --orange500 텍스트는 이 틴트 배경 위에서 1.97:1 로 WCAG AA 미달이다 —
          --orange700(5.42:1)이 그 결함을 막으려 도입된 토큰이다. */}
      <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--orange700)' }}>
        {matchOutcomeReasonLabel(reason)}으로 종료된 경기예요
      </span>
      {/* 사유가 비어 있으면 빈 줄을 남기지 않는다. 서버가 사유 없는 몰수를 422 로 막지만
          그 규칙이 생기기 전에 종료된 과거 경기는 사유가 없을 수 있다. */}
      {note.length > 0 ? (
        <span style={{ fontSize: 12, color: 'var(--text-body)', wordBreak: 'keep-all' }}>{note}</span>
      ) : null}
    </div>
  );
}

function LineupColumn({ title, slots }: { title: string; slots: readonly PublicLineupSlot[] }) {
  return (
    <div style={{ flex: 1 }}>
      <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-caption)', marginBottom: 8 }}>{title}</div>
      {slots.length === 0 ? (
        <div style={{ fontSize: 12, color: 'var(--text-caption)' }}>명단이 아직 없어요</div>
      ) : (
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
          {slots.map((slot) => (
            <li key={slot.participantId} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
              {slot.jerseyNumber !== null ? (
                <span className="tab-num" style={{ color: 'var(--text-caption)', width: 20 }}>{slot.jerseyNumber}</span>
              ) : null}
              <span style={{ color: 'var(--text-strong)', fontWeight: 600 }}>
                <ProfileLink href={slot.profileHref}>{presentParticipantName(slot.displayName)}</ProfileLink>
              </span>
              {/* [P1-d] 포지션 표시를 걷어냈다 — 공개 응답에서 `position` 이 빠졌다(D4:
                  관중에게는 등번호와 이름만). 포지션은 팀이 짜 넣은 전술 정보라 전술보드
                  안에 머문다. 이 자리에 다시 무언가를 넣는다면 **선수 본인이 선언한 선호
                  포지션**(D14)이어야 한다 — 공개를 전제로 본인이 정한 값이라 성격이 다르다. */}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * 각 이벤트의 `side`/`participantName`/`jerseyNumber`는 전부 서버가 이미 해석해
 * 내려준다(`PublicMatchEvent` 타입 주석 참고) -- 라인업(`lineup`)이 아직 공개되지
 * 않았거나 `status_only`로 `null`인 상황에서도 이벤트 자체는 그대로 나오므로,
 * 예전처럼 `lineup` 슬롯을 참가자 id로 역참조해 이름/사이드를 재구성할 필요가
 * 없다(오히려 그 역참조 방식은 라인업이 없을 때 이름이 사라지는 버그였다).
 * 홈/원정은 스코어 헤더의 좌(홈)/우(원정) 배치를 그대로 이어받아, 시간·아이콘을
 * 가운데 열에 두고 좌우 열에 각 팀의 이벤트만 채우는 2열 타임라인으로 보여준다.
 */
function EventRow({
  event,
  secondYellowRed = false,
}: {
  event: PublicMatchEvent;
  /** 이 레드가 같은 선수의 두 번째 옐로를 흡수한 경고 누적 퇴장이면 true — 겹친 카드 한 줄로 그린다. */
  secondYellowRed?: boolean;
}) {
  const presentation = secondYellowRed ? secondYellowRedPresentation() : eventPresentation(event);
  // 두 열의 바깥쪽 가장자리에 붙는다 -- 홈은 오른쪽(가운데 시각 쪽), 원정은 왼쪽 정렬.
  const alignItems = event.side === 'home' ? 'flex-end' : 'flex-start';
  const assist = event.assist ?? null;
  const content = (
    <span style={{ display: 'inline-flex', flexDirection: 'column', alignItems, gap: 2 }}>
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
        {event.jerseyNumber !== null ? (
          <span className="tab-num" style={{ color: 'var(--text-caption)', fontSize: 12 }}>{event.jerseyNumber}</span>
        ) : null}
        <span style={{ fontWeight: 600, fontSize: 13, color: 'var(--text-strong)' }}>
          <ProfileLink href={event.profileHref}>
            {presentGameEventParticipantName(event.type, event.participantName)}
          </ProfileLink>
        </span>
      </span>
      {event.out ? (
        <span style={{ fontSize: 'var(--font-size-caption)', color: 'var(--text-caption)' }}>
          나감 ·{' '}
          {event.out.jerseyNumber !== null ? <span className="tab-num">{event.out.jerseyNumber} </span> : null}
          <ProfileLink href={event.out.profileHref}>{presentParticipantName(event.out.participantName)}</ProfileLink>
        </span>
      ) : null}
      {assist !== null ? (
        <span style={{ fontSize: 'var(--font-size-caption)', color: 'var(--text-caption)' }}>
          도움 ·{' '}
          {assist.jerseyNumber !== null ? <span className="tab-num">{assist.jerseyNumber} </span> : null}
          <ProfileLink href={assist.profileHref}>{presentParticipantName(assist.participantName)}</ProfileLink>
        </span>
      ) : null}
    </span>
  );
  return (
    <div
      role="listitem"
      style={{ display: 'grid', gridTemplateColumns: '1fr auto 1fr', alignItems: 'center', gap: 8 }}
    >
      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>{event.side === 'home' ? content : null}</div>
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', minWidth: 36 }}>
        <span aria-hidden="true" style={{ fontSize: 14, lineHeight: 1 }}><PresentationIcon presentation={presentation} /></span>
        <span className="sr-only">{presentation.label}</span>
        {presentation.badge ? (
          /* 자책골처럼 아이콘만으로 뜻이 갈리지 않는 이벤트에 붙는 **보이는** 표식.
             `sr-only` 라벨만으로는 화면에서 일반 골과 구분되지 않는다(2026-08-19 alpha 실측:
             관전자에게는 원정 열에 홈 선수 이름이 뜬 일반 골로만 보였다). */
          <span
            style={{
              fontSize: 'var(--font-size-micro)',
              lineHeight: 1.4,
              padding: '0 4px',
              borderRadius: 'var(--radius-tight)',
              fontWeight: 700,
              // 실제 팔레트 토큰을 쓴다 — `--danger-*` 는 이 코드베이스에 없어서
              // 하드코딩 fallback 이 항상 적용되고 있었다(다크모드도 따라오지 않는다).
              color: 'var(--red700)',
              background: 'var(--tint-red)',
            }}
          >
            {presentation.badge}
          </span>
        ) : null}
        {/* [R-T2] min-width:36 컬럼(고정폭 아님) 안 시각 텍스트 — 12로 상향. */}
        <span className="tab-num" style={{ fontSize: 12, color: 'var(--text-caption)' }}>
          {formatClock(event.clockMs)}
          {isClockAbnormal(event.clockMs) ? <AbnormalClockBadge /> : null}
        </span>
        {event.timeCorrection ? (
          /* 기록 시각이 정정된 사건. 색만으로 전하지 않는다 -- "정정" 글자가 항상 함께 나온다. 이전 시각은
             스크린리더에도 읽히도록 sr-only 로 덧붙인다. */
          <span
            className="tm-on-tint"
            style={{
              fontSize: 'var(--font-size-micro)',
              lineHeight: 1.4,
              padding: '0 4px',
              borderRadius: 'var(--radius-tight)',
              fontWeight: 700,
              color: 'var(--blue700)',
              background: 'var(--blue50)',
            }}
          >
            정정
            <span className="sr-only">
              , 처음 기록은 {formatClock(event.timeCorrection.originalClockMs)}
            </span>
          </span>
        ) : null}
      </div>
      <div style={{ display: 'flex', justifyContent: 'flex-start' }}>{event.side === 'away' ? content : null}</div>
    </div>
  );
}

/** 페널티킥 시도 — 성공한 킥은 아래 타임라인의 골이기도 해서 여기서 따로 모아 보여준다. */
function PenaltyKickList({ kicks }: { kicks: readonly PublicMatchEvent[] }) {
  if (kicks.length === 0) return null;
  return (
    <section aria-label="페널티킥" style={{ marginBottom: 16, padding: 12, borderRadius: 'var(--radius-control)', border: '1px solid var(--border)' }}>
      <h3 style={{ margin: '0 0 8px', fontSize: 'var(--font-size-caption)', fontWeight: 700, color: 'var(--text-caption)' }}>페널티킥</h3>
      <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
        {kicks.map((kick, index) => (
          <li key={index} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 'var(--font-size-body-sm)' }}>
            <span className="tab-num" style={{ color: 'var(--text-caption)', minWidth: 32 }}>{formatClock(kick.clockMs)}</span>
            <span style={{ flex: 1, minWidth: 0, color: 'var(--text-strong)', fontWeight: 600, wordBreak: 'break-word' }}>
              {kick.side === 'home' ? '홈' : '원정'} · {kick.jerseyNumber !== null ? `${kick.jerseyNumber} ` : ''}
              <ProfileLink href={kick.profileHref}>{presentParticipantName(kick.participantName)}</ProfileLink>
            </span>
            <span style={{ fontWeight: 700, color: kick.scored ? 'var(--blue700)' : 'var(--text-caption)' }}>
              {kick.scored ? '성공' : '실패'}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function EventsSection({
  events,
  isStatusOnly,
  isForfeit,
  periodCount,
  singleExtra,
}: {
  events: readonly PublicMatchEvent[];
  isStatusOnly: boolean;
  isForfeit: boolean;
  periodCount?: number | null;
  singleExtra?: boolean;
}) {
  if (events.length === 0) {
    // status_only는 "이벤트가 없었다"가 아니라 "이 대회는 진행 상태만 공개해서
    // 애초에 골/카드 기록을 내려주지 않는다" -- 다른 이유(오류·아직 무이벤트)와
    // 섞이면 관전자가 실제로 무득점 경기였다고 오해할 수 있어 문구를 구분한다.
    return (
      <div style={{ fontSize: 12, color: 'var(--text-caption)' }}>
        {isStatusOnly ? '경기 상태만 공개되고 있어요.' : '기록된 이벤트가 없어요'}
      </div>
    );
  }

  // period(전반/후반/...) 별로 묶는다. 서버가 이미 period asc -> clockMs asc 로
  // 정렬해 내려주므로(public-tournament-records.event-order.spec.ts) 버킷
  // 내부 순서는 절대 다시 정렬하지 않고 원본 배열 순서를 그대로 보존한다.
  // period===null(타입상 허용되지만 V1GameEvent.period가 NOT NULL이라 현재
  // 서버 경로로는 발생하지 않음)인 이벤트는 유실시키지 않고 별도 "기타" 구간에
  // 담는다.
  //
  // 같은 선수의 두 번째 옐로와 같은 시각의 레드(경고 누적 퇴장)는 레드 한 줄로 합쳐 보인다(`@/lib/second-yellow-red`).
  // 짝은 **구간을 나누기 전에** 전체 목록에서 찾는다 — 첫 옐로가 전반, 두 번째 옐로·레드가 후반일 수 있다.
  const secondYellowRed = pairSecondYellowRed(events, publicCardFacts);
  const byPeriod = new Map<number, PublicMatchEvent[]>();
  const unknownPeriodEvents: PublicMatchEvent[] = [];
  for (const event of events) {
    if (secondYellowRed.absorbedYellows.has(event) || event.type === 'PENALTY_KICK') continue;
    if (event.period === null) {
      unknownPeriodEvents.push(event);
      continue;
    }
    const bucket = byPeriod.get(event.period) ?? [];
    bucket.push(event);
    byPeriod.set(event.period, bucket);
  }
  const periodNumbers = Array.from(byPeriod.keys()).sort((a, b) => a - b);

  // 단판은 정규 구간이 하나다 — 시간대 없는 기록도 "기타"로 떼지 않고 목록 끝에 합친다.
  // 가를 구간이 없으니 머리말 글자는 그리지 않고 선만 둔다(`hideLabel`) — 이름은 스크린리더용 그룹 이름으로만 남는다.
  // 연장 구간(둘째 이후)은 정규 구간과 가를 이유가 있으니 이름을 단 구간으로 따로 둔다.
  const singleRegularEvents = [...periodNumbers.filter((period) => period < 2).flatMap((period) => byPeriod.get(period)!), ...unknownPeriodEvents];
  const singleExtraGroups = periodNumbers
    .filter((period) => period >= 2)
    .map((period) => ({ id: `match-events-period-${period}`, label: periodLabel(period, periodCount, singleExtra), events: byPeriod.get(period)! }));
  const groups: Array<{ id: string; label: string; hideLabel?: boolean; events: readonly PublicMatchEvent[] }> = isSinglePeriod(periodCount)
    ? [
        ...(singleRegularEvents.length > 0 || singleExtraGroups.length === 0
          ? [{ id: 'match-events-single', label: SINGLE_PERIOD_HEADING, hideLabel: true, events: singleRegularEvents }]
          : []),
        ...singleExtraGroups,
      ]
    : [
        ...periodNumbers.map((period) => ({ id: `match-events-period-${period}`, label: periodLabel(period, periodCount, singleExtra), events: byPeriod.get(period)! })),
        ...(unknownPeriodEvents.length > 0 ? [{ id: 'match-events-period-unknown', label: '기타', events: unknownPeriodEvents }] : []),
      ];

  return (
    <>
      <ForfeitRecordsCaption isForfeit={isForfeit} hasRecords={events.length > 0} variant="detail" />
      <PenaltyKickList kicks={events.filter((event) => event.type === 'PENALTY_KICK')} />
      <div role="list" aria-label="득점·카드" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        {groups.map((group) => (
          <div key={group.id} role="group" aria-labelledby={group.id}>
            {group.hideLabel ? (
              <>
                <span id={group.id} className="sr-only">{group.label}</span>
                <div aria-hidden="true" style={{ height: 1, background: 'var(--border)', marginBottom: 12 }} />
              </>
            ) : (
              <div id={group.id} style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-caption)', marginBottom: 8 }}>
                {group.label}
              </div>
            )}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {group.events.map((event, index) => (
                <EventRow
                  key={`${event.type}-${event.sideId}-${group.id}-${index}`}
                  event={event}
                  secondYellowRed={secondYellowRed.yellowOfRed.has(event)}
                />
              ))}
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

/**
 * MD-QA #187 -- 기록 시각이 정정된 사건을 "기록 시각 정정 · 옐로카드 한달 11′ → 9′" 한 줄로 이력에 올린다.
 * 사건 행이 이미 동의·가림 규칙을 거친 이름을 들고 있어 별도 필드를 만들지 않고 거기서 읽는다.
 */
function timeCorrectionLines(events: readonly PublicMatchEvent[]) {
  return events.flatMap((event, index) => {
    const correction = event.timeCorrection;
    if (!correction || event.clockMs === null) return [];
    return [
      {
        key: `${event.type}-${event.sideId}-${index}`,
        text: `${eventPresentation(event).label} ${presentGameEventParticipantName(event.type, event.participantName)} ${formatClock(correction.originalClockMs)} → ${formatClock(event.clockMs)}`,
        at: correction.correctedAt,
      },
    ];
  });
}

function HistorySection({
  history,
  events,
  isStatusOnly,
}: {
  history: PublicMatchDetail['history'];
  events: readonly PublicMatchEvent[];
  isStatusOnly: boolean;
}) {
  const corrections = isStatusOnly ? [] : timeCorrectionLines(events);
  if (history.length === 0 && corrections.length === 0) return null;
  return (
    <section>
      <h3 className="tm-hub-section-title" style={{ marginBottom: 12 }}>결과 변경 이력</h3>
      <Card pad={0}>
        {corrections.map((line, index) => (
          <div
            key={line.key}
            style={{ padding: '12px 16px', borderTop: index > 0 ? '1px solid var(--grey100)' : 'none' }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 'var(--font-size-label)', color: 'var(--text-strong)' }}>
                <span style={{ fontWeight: 700 }}>기록 시각 정정</span> · {line.text}
              </span>
              <span style={{ fontSize: 'var(--font-size-caption)', color: 'var(--text-caption)', flexShrink: 0 }}>
                {line.at ? formatTournamentDateTimeLong(line.at) : ''}
              </span>
            </div>
          </div>
        ))}
        {history.map((revision, index) => (
          <div
            key={revision.revision}
            style={{ padding: '12px 16px', borderTop: corrections.length + index > 0 ? '1px solid var(--grey100)' : 'none' }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-strong)' }}>
                {revision.state === 'VOID' ? '무효 처리' : revision.isCorrection ? '정정' : '확정'} · {revision.revision}차
              </span>
              {/* [R-T2] 고정폭 없는 인라인 텍스트 — 12로 상향. */}
              <span style={{ fontSize: 12, color: 'var(--text-caption)' }}>
                {revision.officialAt ? formatTournamentDateTimeLong(revision.officialAt) : ''}
              </span>
            </div>
            {revision.reason && !isStatusOnly ? (
              <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--text-caption)' }}>{revision.reason}</p>
            ) : null}
          </div>
        ))}
      </Card>
    </section>
  );
}

export function MatchDetailContent({
  data,
  afterHeader,
  headerAction,
  showInlineStatus = true,
  placeBadge,
}: {
  data: PublicMatchDetail;
  /** 헤더(스코어 카드) 바로 아래 자리 — 참가팀 전용 카드(우리 팀 출전)가 쓴다. */
  afterHeader?: ReactNode;
  /** 헤더 제목 우측 보조 액션(예: 전광판 「전체 화면 보기」). */
  headerAction?: ReactNode;
  /** false 면 일시 줄의 " · 예정" 을 뺀다 — 화면 위에 경기 상태 칩이 이미 있을 때(리그 경기 상세). */
  showInlineStatus?: boolean;
  /** 장소 카드 안에 붙는 보조 표식(예: 리그 "이 경기만 장소가 달라요"). */
  placeBadge?: ReactNode;
}) {
  const isStatusOnly = data.visibilityMode === 'status_only';
  const periodFormat = formatPeriodFormat(data.periodMinutes, data.decider);
  const singleExtra = data.decider?.extraMinutes.length === 1;
  return (
    <div style={{ padding: '16px 20px 40px', display: 'flex', flexDirection: 'column', gap: 20 }}>
      <header>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 8 }}>
          <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-caption)' }}>
            {data.displayTitle || competitionMatchLabel({ groupName: data.groupName, round: data.round, legNumber: data.legNumber })}
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <ResultStateBadge state={data.resultState} />
            {headerAction}
          </div>
        </div>
        <Card pad={16}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <span style={{ flex: 1, minWidth: 0, wordBreak: 'keep-all', overflowWrap: 'anywhere', textAlign: 'right', fontSize: 16, fontWeight: 700, color: 'var(--text-strong)' }}>
              <SideName side={data.home} />
            </span>
            <span
              className="tab-num"
              style={{
                flex: '0 0 84px',
                textAlign: 'center',
                fontSize: 20,
                fontWeight: 800,
                color: 'var(--text-strong)',
                background: 'var(--grey50)',
                borderRadius: 10,
                padding: '8px 0',
              }}
            >
              {formatScoreline(data.score, data.scoreStatus)}
            </span>
            <span style={{ flex: 1, minWidth: 0, wordBreak: 'keep-all', overflowWrap: 'anywhere', textAlign: 'left', fontSize: 16, fontWeight: 700, color: 'var(--text-strong)' }}>
              <SideName side={data.away} />
            </span>
          </div>
          {/* 팀 파울 — 진행 중인 경기에서만(서버가 끝난 경기엔 값을 싣지 않는다). 팀 이름 바로 아래에 같은 열 폭으로 놓는다. */}
          {data.status === 'live' && data.teamFouls ? (
            <PublicTeamFoulsRow
              teamFouls={data.teamFouls}
              periodCount={data.periodCount}
              singleExtra={singleExtra}
              homeName={sideLabel(data.home)}
              awayName={sideLabel(data.away)}
            />
          ) : null}
          {/* 스코어 아래 보조 표기 — 승부차기가 없으면 렌더 없음. */}
          <PenaltyScoreline score={data.score} scoreStatus={data.scoreStatus} fontSize="var(--font-size-caption)" />
          {data.visibilityMode === 'official_only' && data.resultState === 'pending' ? (
            <p
              style={{
                margin: '8px auto 0',
                maxWidth: '28rem',
                fontSize: 'var(--font-size-body-sm)',
                color: 'var(--text-caption)',
                textAlign: 'center',
                wordBreak: 'keep-all',
              }}
            >
              공식 결과가 확정되면 점수와 기록이 공개돼요.
            </p>
          ) : null}
          {/* 몰수·중단 표기는 스코어 바로 아래에 둔다 — 점수를 읽은 다음 눈이 가는 자리이자,
              "이 점수가 정상 경기 결과가 아니다"를 점수와 떼어놓지 않는 유일한 위치다. */}
          <MatchOutcomeNotice outcome={data.outcome} />
          <div
            style={{
              display: 'flex',
              justifyContent: 'center',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 8,
              marginTop: 12,
              fontSize: 12,
              color: 'var(--text-caption)',
            }}
          >
            <span>
              {data.scheduledAt ? formatTournamentDateTimeLong(data.scheduledAt) : '일정 미정'}
              {showInlineStatus && data.status !== 'live' ? ` · ${fixtureStatusLabel(data.status)}` : ''}
              {data.fieldName || data.venue ? ` · ${data.fieldName ?? data.venue}` : ''}
            </span>
            {data.status === 'live' ? <LiveBadge clock={data.clock} periodBreak={data.periodBreak} periodCount={data.periodCount} singleExtra={singleExtra} /> : null}
          </div>
          {/* 퇴장 패널티 — 풋살처럼 교체를 기록하지 않는 종목(`substitutionMode === 'rolling'`)의 진행 중 경기에서만.
              퇴장 뒤 2분 또는 상대 득점까지 남은 시간을 LIVE 배지 바로 아래에 둔다. */}
          {data.status === 'live' && data.substitutionMode === 'rolling' ? (
            <PublicRedCardPenalty
              events={data.events}
              clock={data.clock}
              periodBreak={data.periodBreak}
              periodCount={data.periodCount}
              periodMinutes={data.periodMinutes}
              endedPeriods={data.endedPeriods}
              homeName={sideLabel(data.home)}
              awayName={sideLabel(data.away)}
            />
          ) : null}
          {/* 경기 방식("단판 20분"·"전·후반 15분") — 일시·장소 줄 바로 아래. 길이를 모르는 경기는 null 이라 줄이 없다. */}
          {periodFormat ? (
            <div style={{ marginTop: 4, textAlign: 'center', fontSize: 'var(--font-size-caption)', color: 'var(--text-caption)' }}>{periodFormat}</div>
          ) : null}
          {/* 서버의 pendingProjection 은 진행 중(live)에도 켜진다 — 확정을 "기다리는" 문장은 경기가 끝난 뒤에만 맞다. */}
          {data.pendingProjection && data.status !== 'live' ? (
            <p style={{ margin: '8px 0 0', fontSize: 12, color: 'var(--blue700)', textAlign: 'center' }}>
              경기 결과가 공식 확정을 기다리고 있어요.
            </p>
          ) : null}
          {isStatusOnly ? (
            <p
              style={{
                margin: '8px auto 0',
                maxWidth: '28rem',
                fontSize: 12,
                color: 'var(--text-caption)',
                textAlign: 'center',
                wordBreak: 'keep-all',
                textWrap: 'balance',
              }}
            >
              이 경기는 진행 상태만 공개돼요. 점수와 선수 기록은 공개되지 않아요.
            </p>
          ) : null}
        </Card>
      </header>
      {afterHeader ?? null}

      {data.place ? (
        <section>
          <h3 className="tm-hub-section-title" style={{ marginBottom: 12 }}>장소</h3>
          <Card pad={16}>
            <PlaceCard place={{ ...data.place, name: data.fieldName ?? data.place.name }} badge={placeBadge} />
          </Card>
        </section>
      ) : null}

      {data.mvp ? (
        <Card pad={16}>
          <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-caption)', marginBottom: 4 }}>MVP</div>
          <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--text-strong)' }}>
            <ProfileLink href={data.mvp.profileHref}>{presentParticipantName(data.mvp.displayName)}</ProfileLink>
          </div>
        </Card>
      ) : null}

      {/* 라인업 미공개(null)는 "빈 상태" 가 아니라 "아직 이 정보를 보여줄 시점이
          아님" 이다 -- 킥오프 60분 전부터 공개되는 정상적인 대기 상태를 매번 빈
          카드로 자리 차지하게 두면 관전자가 오류처럼 오인하기 쉽다. status_only
          안내는 이미 헤더 카드에 한 번 나오므로 여기서 또 반복하지 않고, 섹션
          자체를 통째로 생략한다. */}
      {data.lineup ? (
        <section>
          <h3 className="tm-hub-section-title" style={{ marginBottom: 12 }}>라인업</h3>
          <Card pad={16}>
            <div style={{ display: 'flex', gap: 20 }}>
              <LineupColumn title={sideLabel(data.home)} slots={data.lineup.home} />
              <LineupColumn title={sideLabel(data.away)} slots={data.lineup.away} />
            </div>
          </Card>
        </section>
      ) : null}

      {/* [P2] 페이지 제목이 이미 "경기 기록"이다 — 섹션 제목은 실제 내용(골·자책골·
          카드, eventPresentation 참고)을 그대로 말한다. */}
      <section>
        <h3 className="tm-hub-section-title" style={{ marginBottom: 12 }}>득점·카드</h3>
        <Card pad={16}>
          <EventsSection
            events={data.events}
            isStatusOnly={isStatusOnly}
            isForfeit={toDisplayableOutcomeReason(data.outcome?.reason) === 'FORFEIT'}
            periodCount={data.periodCount}
            singleExtra={singleExtra}
          />
        </Card>
      </section>

      {data.videos.length > 0 ? (
        <section>
          <h3 className="tm-hub-section-title" style={{ marginBottom: 12 }}>경기 영상</h3>
          <Card pad={16}>
            <MatchVideos videos={[...data.videos]} matchLabel={`${sideLabel(data.home)} vs ${sideLabel(data.away)}`} />
          </Card>
        </section>
      ) : null}

      <HistorySection history={data.history} events={data.events} isStatusOnly={isStatusOnly} />

      {data.nextMatch ? (
        <Link
          href={`/tournaments/${data.tournamentId}/matches/${data.nextMatch.fixtureId}`}
          className="tm-pressable"
          style={{ textDecoration: 'none' }}
        >
          <Card pad={16}>
            <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-caption)', marginBottom: 4 }}>다음 경기</div>
            <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--text-strong)' }}>
              {data.nextMatch.home?.teamName ?? '미정'} vs {data.nextMatch.away?.teamName ?? '미정'}
            </div>
          </Card>
        </Link>
      ) : null}
    </div>
  );
}
