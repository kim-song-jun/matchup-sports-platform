'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { canManageTournamentResults, useTournamentOpsRole } from '@/components/tournament-ops/role-context';
import { resolveTournamentLiveBase } from '@/lib/tournament-live-routes';
import { participantLinkOf, useOperationsTournamentDetail } from '../result-public-view';
import { useOperationsBoardAll } from '../use-operations-board-all';
import { AutoAdvanceCountdown, type AutoAdvanceTarget } from './auto-advance-countdown';
import { findNextFieldFixture, type NextFieldFixture } from './next-field-fixture';

const UNKNOWN_NEXT: NextFieldFixture = { kind: 'unknown' };

interface ConsoleNextStepsProps {
  readonly tournamentId: string;
  readonly fixtureId: string;
  /**
   * 이 화면에서 방금 결과를 확정했다 — 같은 구장의 다음 경기로 자동 이동을 시작한다. 이미 확정돼 있던 경기를 다시 열었을
   * 때는 켜지 않는다(열자마자 화면이 넘어가면 안 된다). 마운트 때 한 번만 읽는다.
   */
  readonly autoAdvance?: boolean;
  /** `autoAdvance` 를 한 번 읽어 간 뒤 부른다 — 고친 결과를 다시 확정해 이 카드가 다시 떠도 자동 이동이 되살아나지 않게. */
  readonly onAutoAdvanceConsumed?: () => void;
  /** 「결과 고치기」 — 콘솔을 떠나지 않고 이 자리에서 고치기 창을 연다. */
  readonly onOpenFix: () => void;
}

/**
 * 결과를 확정한 뒤 콘솔에서 이어 갈 곳 — 순위표, 이 경기의 결과 고치기, 같은 구장의 다음 경기. 확정 뒤 "갈 곳이 없던"
 * 막다른 화면을 없애는 자리라, 결과 확정 카드가 확정 상태일 때만 그 옆에 붙는다.
 *
 * 다음 경기는 운영 보드(담당자 전용 API)에서 찾는다 — 구장·일정·진행 상태가 한곳에 있고 비공개 대회도 읽힌다. 대회/리그
 * 종류와 순위표 링크는 셸이 이미 받아 둔 공개 대회 상세를 재사용한다. 비공개 대회는 그 상세가 404 라 공개 화면 링크
 * 대신 이유를 보이고, 상세를 읽기 전에는 링크도 이유도 두지 않는다.
 */
export function ConsoleNextSteps({ tournamentId, fixtureId, autoAdvance = false, onAutoAdvanceConsumed, onOpenFix }: ConsoleNextStepsProps) {
  const pathname = usePathname();
  const router = useRouter();
  const tournament = useOperationsTournamentDetail(tournamentId);
  const board = useOperationsBoardAll(tournamentId);
  const participant = participantLinkOf(tournament);
  const isLeague = participant.state === 'open' && participant.isLeague;
  const standingsHref = isLeague
    ? `/league-matches/${encodeURIComponent(tournamentId)}`
    : `/tournaments/${encodeURIComponent(tournamentId)}/results`;
  const next = board.data ? findNextFieldFixture(board.data.items, fixtureId) : UNKNOWN_NEXT;
  const base = resolveTournamentLiveBase(pathname, tournamentId);
  const canCorrect = canManageTournamentResults(useTournamentOpsRole());

  const [armed] = useState(autoAdvance);
  const [stopped, setStopped] = useState(false);
  const onConsumedRef = useRef(onAutoAdvanceConsumed);
  onConsumedRef.current = onAutoAdvanceConsumed;
  useEffect(() => {
    if (armed) onConsumedRef.current?.();
  }, [armed]);
  const stop = useCallback(() => setStopped(true), []);
  const advance = useCallback((href: string) => router.push(href), [router]);

  const target: AutoAdvanceTarget | null =
    next.kind === 'next'
      ? { href: `${base}/fixtures/${encodeURIComponent(next.fixtureId)}/operate`, label: next.label, fieldName: next.fieldName }
      : null;
  const counting = armed && !stopped;

  return (
    <>
      {counting && target !== null ? <AutoAdvanceCountdown target={target} onAdvance={advance} onStop={stop} /> : null}
      {armed && stopped ? (
        <p role="status" className="tm-text-caption text-[var(--text-muted)]">
          자동 이동을 멈췄어요.
        </p>
      ) : null}
      {armed && next.kind === 'last' ? (
        <p role="status" className="tm-text-label font-semibold text-[var(--text-strong)]">
          {next.fieldName === null ? '이어서 넘어갈 경기가 없어요.' : `${next.fieldName}에서 이어서 넘어갈 경기가 없어요.`}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        {canCorrect ? (
          <button type="button" className="tm-btn tm-btn-sm tm-btn-outline whitespace-nowrap" onClick={onOpenFix}>
            결과 고치기
          </button>
        ) : null}
        {participant.state === 'open' ? (
          <Link href={standingsHref} className="tm-btn tm-btn-sm tm-btn-outline whitespace-nowrap">
            {isLeague ? '순위표 보기' : '대회 결과 보기'}
          </Link>
        ) : participant.state === 'blocked' ? (
          <p className="text-[length:var(--font-size-label)] text-[var(--text-body)]">{participant.reason}</p>
        ) : null}
        {armed && next.kind === 'last' ? (
          <Link href={`${base}/operations`} className="tm-btn tm-btn-sm tm-btn-neutral whitespace-nowrap">
            운영 보드로
          </Link>
        ) : null}
        {target !== null && !counting ? (
          <Link href={target.href} className="tm-btn tm-btn-sm tm-btn-neutral max-w-full min-w-0">
            <span className="truncate">다음 경기 · {target.label}</span>
          </Link>
        ) : null}
      </div>
    </>
  );
}
