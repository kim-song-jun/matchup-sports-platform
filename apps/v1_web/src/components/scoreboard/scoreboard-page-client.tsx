'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useForcedTheme } from '@/components/providers/theme-provider';
import type { PublicScheduleEntry } from '@/components/public-game-records/types';
import { toKstDateString } from '@/lib/kst-calendar';
import type { ScoreboardParams } from '@/lib/scoreboard-route';
import type { V1TournamentDetail } from '@/types/api';
import { ANextStrip, BoardA } from './board-a';
import { BRecentStrip, BoardB } from './board-b';
import { BoardC, CNextStrip } from './board-c';
import { SCOREBOARD_TIMING } from './scoreboard-constants';
import { ScoreboardEmpty, emptyPlacement, emptyStateFor, type EmptyKind } from './scoreboard-empty';
import { ScoreboardFrame } from './scoreboard-frame';
import {
  activeEntries,
  boardFields,
  buildFieldList,
  headerPlace,
  isFieldPageTarget,
  nextMatch,
  resolveField,
  scoreboardKindOf,
  todayEntries,
} from './scoreboard-model';
import styles from './scoreboard.module.css';
import { useIdleCursor, useKeepAwake, useNow, usePrefersReducedMotion } from './use-board-env';
import { schedulePollMs, useScoreboardData } from './use-scoreboard-data';

const KEEP_AWAKE_NOTE = '이 브라우저는 화면 켜 두기를 지원하지 않아요 · TV 절전을 꺼 주세요';
const LIVE_SCORES_WITHHELD_NOTE = '진행 중 점수는 경기가 끝나면 나와요';

function useElapsed(ms: number): boolean {
  const [elapsed, setElapsed] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => setElapsed(true), ms);
    return () => clearTimeout(id);
  }, [ms]);
  return elapsed;
}

/** 진행 중 경기가 있는데 그 점수가 모두 비공개인가. */
function liveScoresWithheld(entries: readonly PublicScheduleEntry[]): boolean {
  const live = entries.filter((entry) => entry.status === 'live');
  return live.length > 0 && live.every((entry) => entry.scoreStatus === 'unavailable');
}

export function ScoreboardPageClient({
  tournamentId,
  seed,
  params,
}: {
  tournamentId: string;
  seed: V1TournamentDetail;
  params: ScoreboardParams;
}) {
  // 테마는 주소의 값에서만 정한다 — 사용자의 저장된 테마(useTheme)를 읽지 않는다.
  useForcedTheme(params.theme);

  const nowMs = useNow(1000);
  const data = useScoreboardData(tournamentId, seed);
  const idle = useIdleCursor(SCOREBOARD_TIMING.cursorIdleMs);
  const keepAwake = useKeepAwake();
  const reducedMotion = usePrefersReducedMotion();
  const loadingShown = useElapsed(SCOREBOARD_TIMING.loadingDelayMs);
  // 쪽·경기를 넘기는 박자의 기준 — 화면을 연 시각
  const [startedAtMs] = useState(() => Date.now());

  const kind = scoreboardKindOf(data.detail);
  const todayKst = nowMs > 0 ? toKstDateString(new Date(nowMs)) : '';
  const entries = useMemo(
    () => (data.schedule === null ? [] : activeEntries(data.schedule.entries)),
    [data.schedule],
  );
  const todayList = useMemo(() => todayEntries(entries, todayKst), [entries, todayKst]);
  const fieldList = useMemo(() => buildFieldList(entries), [entries]);
  const fieldCount = fieldList.filter(isFieldPageTarget).length;
  // 한 구장 화면의 구장은 오늘이 아니라 받은 경기 전체에서 찾는다 — 구장 TV 주소가 주마다 깨지지 않게
  const resolved = useMemo(() => resolveField(fieldList, params.field), [fieldList, params.field]);

  const emptyKind: EmptyKind | null =
    data.status === 'not_found'
      ? 'private'
      : data.status === 'loading' || nowMs === 0
        ? 'loading'
        : emptyStateFor({ kind, mode: params.mode, schedule: data.schedule, entries, todayKst, nowMs, fieldCount });

  // 404 뒤에도 훅은 마지막 시계·끝난 경기 기록을 들고 있다 — 일정이 있을 때만 판에 넘긴다
  let board: ReactNode = null;
  let zone: ReactNode = null;
  if (data.schedule !== null && (emptyKind === null || emptyPlacement(emptyKind, params.mode) === 'left')) {
    if (params.mode === 'c') {
      board = (
        <BoardC
          entries={data.schedule.entries}
          detail={data.detail}
          standings={data.schedule.standings}
          clocks={data.clocks}
          frozenAtMs={data.frozenAtMs}
          endedSeenAtMs={data.endedSeenAtMs}
          todayKst={todayKst}
          nowMs={nowMs}
          startedAtMs={startedAtMs}
        />
      );
      zone = <CNextStrip entries={entries} nowMs={nowMs} todayKst={todayKst} />;
    } else if (params.mode === 'a' && resolved.field !== null) {
      board = (
        <BoardA
          entries={entries}
          field={resolved.field}
          kind={kind}
          clocks={data.clocks}
          nowMs={nowMs}
          frozenAtMs={data.frozenAtMs}
          endedSeenAtMs={data.endedSeenAtMs}
          todayKst={todayKst}
        />
      );
      zone = <ANextStrip entries={entries} field={resolved.field} nowMs={nowMs} endedSeenAtMs={data.endedSeenAtMs} />;
    } else if (params.mode === 'b') {
      board = (
        <BoardB
          entries={entries}
          kind={kind}
          fields={boardFields(entries, todayKst)}
          clocks={data.clocks}
          nowMs={nowMs}
          frozenAtMs={data.frozenAtMs}
          endedSeenAtMs={data.endedSeenAtMs}
          startedAtMs={startedAtMs}
        />
      );
      zone = <BRecentStrip entries={entries} endedSeenAtMs={data.endedSeenAtMs} />;
    }
  }
  // 한 구장 화면이 판을 그리는 동안만 그 구장이 머리 줄 장소와 주소 안내의 주인이다
  const shownField = board !== null && params.mode === 'a' ? resolved.field : null;

  const footerNotes = [
    shownField === null ? null : resolved.notice,
    keepAwake === 'active' ? null : KEEP_AWAKE_NOTE,
    data.status === 'ready' && liveScoresWithheld(entries) ? LIVE_SCORES_WITHHELD_NOTE : null,
  ].filter((note) => note !== null);

  return (
    <div className={styles.page} data-sb-mode={params.mode} data-motion={reducedMotion ? 'reduced' : 'full'}>
      <ScoreboardFrame
        title={data.detail.title}
        place={
          data.status === 'not_found'
            ? null
            : shownField !== null
              ? shownField.name
              : headerPlace(kind, data.detail, todayList)
        }
        nowMs={nowMs}
        footerNote={footerNotes.length > 0 ? footerNotes.join(' · ') : null}
        offline={data.offline}
        lastSuccessAtMs={data.status === 'not_found' ? null : data.lastSuccessAtMs}
        idle={idle}
        pollMs={schedulePollMs(entries, nowMs)}
        zone={zone}
        banner={null}
      >
        {board !== null ? (
          board
        ) : emptyKind === null ? (
          <div className={styles.board} data-sb-board={params.mode} />
        ) : emptyKind === 'loading' && !loadingShown ? null : (
          <ScoreboardEmpty kind={emptyKind} next={nextMatch(entries, nowMs)} scoreboardKind={kind} />
        )}
      </ScoreboardFrame>
    </div>
  );
}
