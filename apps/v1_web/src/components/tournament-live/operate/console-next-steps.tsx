'use client';

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { canManageTournamentResults, useTournamentOpsRole } from '@/components/tournament-ops/role-context';
import { resolveTournamentLiveBase } from '@/lib/tournament-live-routes';
import { participantLinkOf, useOperationsTournamentDetail } from '../result-public-view';
import { useOperationsBoardAll } from '../use-operations-board-all';
import { AutoAdvanceCountdown, type AutoAdvanceTarget } from './auto-advance-countdown';
import { findNextFieldFixture, type NextFieldFixture } from './next-field-fixture';

const UNKNOWN_NEXT: NextFieldFixture = { kind: 'unknown' };

/** 자동 이동이 켜진 동안의 화면 단계. `idle` 은 자동 이동을 켜지 않은(이미 확정돼 있던 경기를 연) 경우다. */
type Phase = 'idle' | 'checking' | 'counting' | 'stopped' | 'leaving' | 'last' | 'undecided' | 'failed';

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
  /** 고치기 영역을 접을 때 포커스가 돌아올 「결과 고치기」 버튼. */
  readonly fixButtonRef?: RefObject<HTMLButtonElement | null>;
}

/**
 * 결과를 확정한 뒤 콘솔에서 이어 갈 곳 — 순위표, 이 경기의 결과 고치기, 같은 구장의 다음 경기. 확정 뒤 "갈 곳이 없던"
 * 막다른 화면을 없애는 자리라, 결과 확정 카드가 확정 상태일 때만 그 옆에 붙는다.
 *
 * 다음 경기는 운영 보드(담당자 전용 API)에서 찾는다 — 구장·일정·진행 상태가 한곳에 있고 비공개 대회도 읽힌다. 자동
 * 이동은 **확정 이후에 새로 받은 보드**로만 목적지를 정한다(캐시에 남은 옛 일정으로 엉뚱한 경기에 가지 않게). 대회/리그
 * 종류와 순위표 링크는 셸이 이미 받아 둔 공개 대회 상세를 재사용한다. 비공개 대회는 그 상세가 404 라 공개 화면 링크
 * 대신 이유를 보이고, 상세를 읽기 전에는 링크도 이유도 두지 않는다.
 */
export function ConsoleNextSteps({ tournamentId, fixtureId, autoAdvance = false, onAutoAdvanceConsumed, onOpenFix, fixButtonRef }: ConsoleNextStepsProps) {
  const pathname = usePathname();
  const router = useRouter();
  const tournament = useOperationsTournamentDetail(tournamentId);
  const board = useOperationsBoardAll(tournamentId);
  const participant = participantLinkOf(tournament);
  const isLeague = participant.state === 'open' && participant.isLeague;
  const standingsHref = isLeague
    ? `/league-matches/${encodeURIComponent(tournamentId)}`
    : `/tournaments/${encodeURIComponent(tournamentId)}/results`;
  const base = resolveTournamentLiveBase(pathname, tournamentId);
  const canCorrect = canManageTournamentResults(useTournamentOpsRole());

  const [armed] = useState(autoAdvance);
  const [stopped, setStopped] = useState(false);
  const [leaving, setLeaving] = useState(false);
  // 자동 이동이 켜졌을 때 확정 뒤 새로 받은 보드에서 한 번 정한 "다음". 이후 폴링으로 보드가 바뀌어도 따라가지 않는다.
  const [decided, setDecided] = useState<NextFieldFixture | null>(null);
  const autoAreaRef = useRef<HTMLDivElement>(null);
  const onConsumedRef = useRef(onAutoAdvanceConsumed);
  onConsumedRef.current = onAutoAdvanceConsumed;
  useEffect(() => {
    if (armed) onConsumedRef.current?.();
  }, [armed]);

  const boardSettled = board.isFetchedAfterMount && !board.isFetching;
  const liveNext = board.data ? findNextFieldFixture(board.data.items, fixtureId) : UNKNOWN_NEXT;
  if (armed && decided === null && boardSettled && !board.isError && liveNext.kind !== 'unknown') {
    setDecided(liveNext);
  }
  const next = armed ? (decided ?? UNKNOWN_NEXT) : liveNext;

  let phase: Phase = 'idle';
  if (armed) {
    if (leaving) phase = 'leaving';
    else if (decided === null) {
      if (boardSettled && (board.isError || liveNext.kind === 'unknown')) phase = 'failed';
      else phase = stopped ? 'stopped' : 'checking';
    } else if (decided.kind === 'last') phase = 'last';
    else if (decided.kind === 'next' && !decided.teamsDecided) phase = 'undecided';
    else phase = stopped ? 'stopped' : 'counting';
  }

  const fixtureHref = (id: string) => `${base}/fixtures/${encodeURIComponent(id)}/operate`;
  const target: AutoAdvanceTarget | null =
    next.kind === 'next' && next.teamsDecided ? { href: fixtureHref(next.fixtureId), label: next.label, fieldName: next.fieldName } : null;

  const stop = useCallback(() => setStopped(true), []);
  const leave = useCallback(() => setLeaving(true), []);
  const advance = useCallback(
    (href: string) => {
      setLeaving(true);
      router.push(href);
    },
    [router],
  );

  // 세기 전 "확인 중"과 세는 동안, 이 영역 밖을 누르거나 키를 치면(다른 일을 하려는 것) 저절로 멈춘다.
  const watchingInput = phase === 'checking' || phase === 'counting';
  useEffect(() => {
    if (!watchingInput) return;
    const stopOnOutsideInput = (event: Event) => {
      if (event.target instanceof Node && autoAreaRef.current?.contains(event.target)) return;
      setStopped(true);
    };
    document.addEventListener('pointerdown', stopOnOutsideInput, true);
    document.addEventListener('keydown', stopOnOutsideInput, true);
    return () => {
      document.removeEventListener('pointerdown', stopOnOutsideInput, true);
      document.removeEventListener('keydown', stopOnOutsideInput, true);
    };
  }, [watchingInput]);

  const showManualLink = next.kind === 'next' && phase !== 'counting' && phase !== 'leaving';
  const showBoardLink = phase === 'last' || phase === 'failed';

  return (
    <div className="flex flex-col">
      {/* 읽어 주는 영역은 항상 두고 안의 문장만 바꾼다 — 나중에 생기는 영역은 화면 읽기 프로그램이 알려 주지 못할 수 있다. */}
      <div ref={autoAreaRef} role="status" aria-atomic="false" className="flex flex-col gap-3 not-empty:mb-3">
        {phase === 'checking' ? <p className="tm-text-label text-[var(--text-body)]">다음 경기를 확인하고 있어요.</p> : null}
        {phase === 'counting' && target !== null ? <AutoAdvanceCountdown target={target} onAdvance={advance} onStop={stop} onLeave={leave} /> : null}
        {phase === 'stopped' ? <p className="tm-text-caption text-[var(--text-muted)]">자동 이동을 멈췄어요.</p> : null}
        {phase === 'leaving' ? <p className="tm-text-label text-[var(--text-body)]">다음 경기로 이동하고 있어요.</p> : null}
        {phase === 'last' && next.kind === 'last' ? (
          <p className="tm-text-label font-semibold text-[var(--text-strong)]">
            {next.fieldName === null ? '이어서 넘어갈 경기가 없어요.' : `${next.fieldName}에서 이어서 넘어갈 경기가 없어요.`}
          </p>
        ) : null}
        {phase === 'undecided' ? (
          <p className="tm-text-label text-[var(--text-body)]">다음 경기는 팀이 아직 정해지지 않아 자동으로 넘어가지 않아요.</p>
        ) : null}
        {phase === 'failed' ? <p className="tm-text-label font-semibold text-[var(--text-strong)]">다음 경기를 확인하지 못했어요.</p> : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {canCorrect ? (
          <button ref={fixButtonRef} type="button" className="tm-btn tm-btn-sm tm-btn-outline whitespace-nowrap" onClick={onOpenFix}>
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
        {phase === 'failed' ? (
          <button type="button" className="tm-btn tm-btn-sm tm-btn-outline whitespace-nowrap" onClick={() => void board.refetch()}>
            다시 시도
          </button>
        ) : null}
        {showBoardLink ? (
          <Link href={`${base}/operations`} className="tm-btn tm-btn-sm tm-btn-neutral whitespace-nowrap">
            운영 보드로
          </Link>
        ) : null}
        {showManualLink && next.kind === 'next' ? (
          <Link href={fixtureHref(next.fixtureId)} className="tm-btn tm-btn-sm tm-btn-neutral max-w-full min-w-0">
            <span className="truncate">{next.teamsDecided ? `다음 경기 · ${next.label}` : '다음 경기(팀 미정)'}</span>
          </Link>
        ) : null}
      </div>
    </div>
  );
}
