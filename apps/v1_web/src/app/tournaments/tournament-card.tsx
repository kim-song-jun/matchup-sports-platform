'use client';

import Image from 'next/image';
import Link from 'next/link';
import { TournamentTitle } from '@/components/tournaments/tournament-title';
import { TrophyIcon } from '@/components/v1-ui/icons';
import { isOptimizableImagePath, publicAssetPath } from '@/lib/assets';
import { gaClick } from '@/lib/click-analytics';
import type { CompetitionDiscoveryItem } from '@/lib/competition-discovery';
import { formatEntryFee, formatKstTime, formatTournamentDateRangeShort, formatTournamentDateTimeShort } from '@/lib/date-utils';
import { DAY_MS, kstMidnightMs, toKstDateString } from '@/lib/kst-calendar';
import { pendingCapacityLabel, resolveTournamentCapacity, resolveTournamentRegistrationBlock, type TournamentCapacityInput } from '@/lib/tournament-registration-availability';
import { resolveTournamentImage } from '@/lib/tournament-promo';
import { getSportAccent } from '@/lib/v1-sport-accent';
import type { CompetitionStage } from '@/lib/v1-status-labels';
import styles from './tournament-list.module.css';

const PHOTO_PX = 92;
/** 마감 배지는 이 날수부터 보인다. */
const DEADLINE_BADGE_DAYS = 7;
/** 이 비율부터 신청 숫자를 빨갛게 보인다. */
const NEARLY_FULL = 0.8;

const GENDER_LABEL = { male: '남성부', female: '여성부', mixed: '혼성' } as const;

function capacityInput(item: CompetitionDiscoveryItem): TournamentCapacityInput {
  return item.kind === 'regular_league'
    ? { ...item, kind: 'regular_league' }
    : { ...item, kind: 'regular_tournament', teamCount: item.teamCount ?? 0 };
}

/** 줄이 속한 상태. 서버가 정해 준 묶음이 정본이고, 그 값이 없는 응답만 카드 정보로 판단한다. */
export function competitionStageOf(item: CompetitionDiscoveryItem, now: Date = new Date()): CompetitionStage | null {
  if (item.stage !== undefined) return item.stage;
  switch (item.status as string) {
    case 'draft': return 'preparing';
    case 'open': return item.registrationOpen !== false && resolveTournamentRegistrationBlock(capacityInput(item), now) === null ? 'recruiting' : 'recruit_closed';
    case 'closed': return 'recruit_closed';
    case 'in_progress': return 'ongoing';
    case 'completed': return 'completed';
    default: return null;
  }
}

function deadlineBadge(deadlineAt: string | null, now: Date): string | null {
  if (!deadlineAt || !Number.isFinite(Date.parse(deadlineAt))) return null;
  const days = Math.round((kstMidnightMs(toKstDateString(new Date(deadlineAt))) - kstMidnightMs(toKstDateString(now))) / DAY_MS);
  if (days < 0 || days > DEADLINE_BADGE_DAYS) return null;
  return days === 0 ? '오늘 마감' : `마감 D-${days}`;
}

function nextMatchTime(startAt: string, now: Date): string | null {
  return toKstDateString(new Date(startAt)) === toKstDateString(now) ? `오늘 ${formatKstTime(startAt)}` : formatTournamentDateTimeShort(startAt);
}

/** 신청 받는 줄: 참가비 · 신청 팀 수 · 막대(확정은 진하게, 입금대기는 연하게). */
function Applicants({ item }: { item: CompetitionDiscoveryItem }) {
  const { teamCount, confirmedCount, pendingPaymentCount } = resolveTournamentCapacity(capacityInput(item));
  const pending = pendingPaymentCount > 0 ? ` · ${pendingCapacityLabel(item.entryFee === 0)} ${pendingPaymentCount}` : '';
  const count = teamCount === null
    ? `${confirmedCount}팀 참가${pending}`
    : `${confirmedCount}/${teamCount}팀${pending || ' 신청'}`;
  const share = (teams: number) => (teamCount ? Math.min(100, (teams / teamCount) * 100) : 0);
  const confirmedShare = share(confirmedCount);
  const hot = teamCount !== null && teamCount > 0 && (confirmedCount + pendingPaymentCount) / teamCount >= NEARLY_FULL;
  return (
    <>
      <span className={`${styles.foot} tab-num`}>
        <span>{item.entryFeeConfigured === false ? null : item.entryFee === 0 ? formatEntryFee(0) : `팀당 ${formatEntryFee(item.entryFee)}`}</span>
        <span className={hot ? styles.hot : styles.count}>{count}</span>
      </span>
      {/* 숫자가 바로 위에 글로 있어 막대는 읽지 않는다. */}
      {teamCount === null ? null : (
        <span className={styles.bar} aria-hidden="true" data-testid="applicant-bar">
          <span className={styles.barConfirmed} style={{ width: `${confirmedShare}%` }} />
          <span className={styles.barPending} style={{ width: `${Math.min(100 - confirmedShare, share(pendingPaymentCount))}%` }} />
        </span>
      )}
    </>
  );
}

function StageLine({ item, stage, now }: { item: CompetitionDiscoveryItem; stage: CompetitionStage | null; now: Date }) {
  if (stage === 'recruiting') return <Applicants item={item} />;
  const line = (() => {
    if (stage === 'ongoing') {
      const next = item.nextMatch;
      if (!next) return '다음 일정을 정하고 있어요';
      return next.live
        ? <>{next.label} <span className={styles.live}>지금 경기 중</span></>
        : `${next.label} · 다음 경기 ${nextMatchTime(next.startAt, now)}`;
    }
    if (stage === 'recruit_closed') return `${item.confirmedCount}팀 참가 확정`;
    if (stage === 'completed') return item.championName ? `우승 ${item.championName}` : `${item.confirmedCount}팀 참가`;
    return item.entryFeeConfigured === false ? null : item.entryFee === 0 ? formatEntryFee(0) : `팀당 ${formatEntryFee(item.entryFee)}`;
  })();
  return line ? <span className={`${styles.foot} tab-num`}><span>{line}</span></span> : null;
}

/** 대회·리그 목록의 한 줄. 상태는 묶음 제목이 말하므로 줄에는 상태 배지를 붙이지 않는다. */
export function TournamentCard({ item, position }: {
  item: CompetitionDiscoveryItem;
  /** 1-based index in the rendered list, sent with the click label. */
  position?: number;
}) {
  const now = new Date();
  const stage = competitionStageOf(item, now);
  const isLeague = item.kind === 'regular_league';
  const accent = getSportAccent(item.sport.code);
  const ended = stage === 'completed';
  const image = resolveTournamentImage(item, 'cover');
  const period = formatTournamentDateRangeShort(item.scheduledAt, item.scheduledEndAt) ?? '날짜 미정';
  const deadline = stage === 'recruiting' ? deadlineBadge(item.registrationDeadlineAt, now) : null;
  const place = [item.region?.sidoName, item.venue].filter(Boolean).join(' ');
  const meta = [
    item.genderCategory ? GENDER_LABEL[item.genderCategory] : null,
    // 우승팀을 적는 종료 줄은 참가 팀 수를 여기에 둔다. 진행 중도 마지막 줄이 일정이라 같다.
    stage === 'ongoing' || (ended && item.championName) ? `${item.confirmedCount}팀` : null,
    place || null,
  ].filter(Boolean).join(' · ');

  return (
    <div role="listitem" {...gaClick('list_card', { section: 'list', position })}>
      {/* 통합 목록은 리그도 소개·신청 정보가 있는 기존 상세로 연결한다. */}
      <Link className={`${styles.row} tm-pressable${ended ? ` ${styles.ended}` : ''}`} href={`/tournaments/${item.id}`}>
        <span className={styles.photo} aria-hidden="true">
          {image
            ? <Image src={publicAssetPath(image)} alt="" width={PHOTO_PX} height={PHOTO_PX} sizes={`${PHOTO_PX}px`} unoptimized={!isOptimizableImagePath(publicAssetPath(image))} />
            : <TrophyIcon size={34} strokeWidth={1.6} />}
        </span>
        <span className={styles.text}>
          <span className={styles.title}><TournamentTitle title={item.title} /></span>
          <span className={`${styles.when} tab-num`}>
            {/* 기간의 요일은 좁은 폰에서 숨긴다. 그대로 두면 마감 배지가 다음 줄로 밀린다. */}
            <span>{period.includes('~') ? period.split(/( \(.\))/).map((part, i) => (i % 2 ? <span key={i} className={styles.weekday}>{part}</span> : part)) : period}</span>
            <span className={styles.badge} style={ended ? undefined : { background: accent.badgeBg, color: accent.badgeText }}>{accent.label}</span>
            <span className={`${styles.badge} ${styles.kind}`}>{isLeague ? '리그' : '대회'}</span>
            {deadline ? <span className={`${styles.badge} ${styles.deadline}`}>{deadline}</span> : null}
          </span>
          {meta ? <span className={styles.meta}>{meta}</span> : null}
          <StageLine item={item} stage={stage} now={now} />
        </span>
      </Link>
    </div>
  );
}
