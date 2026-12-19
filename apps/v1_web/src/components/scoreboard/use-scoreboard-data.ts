'use client';

import { useQuery, type Query } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useV1DataSource, type V1DataSource } from '@/components/providers/v1-data-source';
import type {
  PublicScheduleEntry,
  PublicStandingRow,
  PublicTournamentScheduleResponse,
} from '@/components/public-game-records/types';
import { V1ApiError } from '@/lib/api-client';
import { toKstDateString } from '@/lib/kst-calendar';
import type { V1TournamentDetail } from '@/types/api';
import { anchorClock, type ClockAnchor } from './scoreboard-clock';
import { SCOREBOARD_TIMING } from './scoreboard-constants';
import { diffSnapshots, type BoardSnapshot, type ScoreboardEvent } from './scoreboard-events';
import { activeEntries, hasPendingWork } from './scoreboard-model';

export interface ScoreboardSchedule {
  tournamentTitle: string;
  bracketPublished: boolean;
  /** 경기마다 그 경기를 받은 쪽의 시계 기준. 쪽을 차례로 받으므로 뒤 쪽일수록 늦다. */
  clockBases: Record<string, ScheduleClockBasis>;
  /** 취소된 경기까지 그대로 담는다. 판·목록·빈 상태가 쓸 때는 `activeEntries` 를 거친다. */
  entries: PublicScheduleEntry[];
  standings: PublicStandingRow[];
}

/** 한 쪽 응답의 시계 기준 — 요청 왕복의 중간 시각과 그 응답의 서버 시각. */
export interface ScheduleClockBasis {
  fetchedAtMs: number;
  serverNowMs?: number;
}

/** 일정 응답의 쪽을 커서를 따라 모두 받아 합친다. 제목·대진 공개·순위는 쪽마다 같아서 첫 쪽 값을 쓴다. */
export async function fetchScheduleAllPages(
  get: V1DataSource['v1Get'],
  tournamentId: string,
): Promise<ScoreboardSchedule> {
  const path = `/tournaments/${encodeURIComponent(tournamentId)}/schedule`;
  const entries = new Map<string, PublicScheduleEntry>();
  const clockBases: Record<string, ScheduleClockBasis> = {};
  const fetchPage = async (cursor: string | null) => {
    const startedAtMs = Date.now();
    const page = await get<PublicTournamentScheduleResponse>(path, {
      limit: SCOREBOARD_TIMING.schedulePageLimit,
      ...(cursor === null ? {} : { cursor }),
    });
    const rttMs = Math.min(SCOREBOARD_TIMING.maxRttCompensationMs, Math.max(0, Date.now() - startedAtMs));
    const basis: ScheduleClockBasis = {
      fetchedAtMs: startedAtMs + Math.round(rttMs / 2),
      ...(page.serverNowMs !== undefined ? { serverNowMs: page.serverNowMs } : {}),
    };
    for (const entry of [...page.items, ...page.unscheduled]) {
      if (entries.has(entry.fixtureId)) continue;
      entries.set(entry.fixtureId, entry);
      clockBases[entry.fixtureId] = basis;
    }
    return page;
  };

  const first = await fetchPage(null);
  let last = first;
  for (let pages = 1; last.nextCursor !== null && pages < SCOREBOARD_TIMING.scheduleMaxPages; pages += 1) {
    last = await fetchPage(last.nextCursor);
  }

  return {
    tournamentTitle: first.tournamentTitle,
    bracketPublished: first.bracketPublished,
    clockBases,
    entries: [...entries.values()],
    standings: [...first.standings],
  };
}

/** 지금 일정을 얼마나 자주 받아야 하는가 — 진행 중 경기 2초, 진행 중 대회·오늘 할 일 10초, 모두 끝났으면 30초. */
export function schedulePollMs(
  entries: readonly PublicScheduleEntry[],
  nowMs: number,
  tournamentStatus?: string,
): number {
  const active = activeEntries(entries);
  if (active.some((entry) => entry.status === 'live')) return SCOREBOARD_TIMING.liveMatchPollMs;
  if (hasPendingWork(active, toKstDateString(new Date(nowMs))) || tournamentStatus === 'in_progress') {
    return SCOREBOARD_TIMING.livePollMs;
  }
  return SCOREBOARD_TIMING.slowPollMs;
}

function isNotFound(error: unknown): boolean {
  return error instanceof V1ApiError && error.statusCode === 404;
}

export interface ScoreboardData {
  status: 'loading' | 'ready' | 'not_found';
  detail: V1TournamentDetail;
  schedule: ScoreboardSchedule | null;
  lastSuccessAtMs: number | null;
  consecutiveFailures: number;
  offline: boolean;
  /** 끊긴 동안 시계가 멈추는 시각(두 번째 실패 시각). 연결되어 있으면 `null` */
  frozenAtMs: number | null;
  /** 응답 하나를 처리할 때마다 `id` 가 1 늘고 `events` 가 통째로 바뀐다 */
  eventBatch: { id: number; events: ScoreboardEvent[] };
  /** 첫 응답 뒤 끝나는 것을 본 경기의 받은 시각. 첫 응답·25초 넘게 벌어진 응답 전에 끝난 경기는 없다 */
  endedSeenAtMs: ReadonlyMap<string, number>;
  clocks: ReadonlyMap<string, ClockAnchor>;
  /** 띠로 보여 주지 못하고 줄에서 빠진 골의 키를 장부에서 지운다 — 같은 골이 다시 기록되면 새 이벤트로 나오게 한다 */
  forgetEvents(keys: readonly string[]): void;
}

interface Derived {
  eventBatch: ScoreboardData['eventBatch'];
  endedSeenAtMs: ReadonlyMap<string, number>;
  clocks: ReadonlyMap<string, ClockAnchor>;
}

const INITIAL_DERIVED: Derived = {
  eventBatch: { id: 0, events: [] },
  endedSeenAtMs: new Map(),
  clocks: new Map(),
};

const INITIAL_CONNECTION = { failures: 0, frozenAtMs: null as number | null };

function scheduleRefetchInterval(query: Query<ScoreboardSchedule>, tournamentStatus?: string): number {
  const data = query.state.data;
  // 실패 중이거나 아직 받은 적이 없으면 천천히 묻지 않는다 — 끊김을 빨리 알고 빨리 돌아온다.
  if (data === undefined || query.state.status === 'error') return SCOREBOARD_TIMING.livePollMs;
  return schedulePollMs(data.entries, Date.now(), tournamentStatus);
}

/**
 * 전광판이 쓰는 두 공개 응답(일정 · 상세)을 주기로 받고, 응답이 올 때마다 이벤트·끝난 경기·시계를 계산한다.
 * 상세의 첫 값은 서버가 넘긴 `seed` 다. 일정은 서버 HTML 에 싣지 않으므로 첫 응답이 이벤트 비교의 기준이 된다.
 */
export function useScoreboardData(tournamentId: string, seed: V1TournamentDetail): ScoreboardData {
  const { v1Get } = useV1DataSource();

  const detailQuery = useQuery({
    queryKey: ['scoreboard', 'detail', tournamentId],
    queryFn: () => v1Get<V1TournamentDetail>(`/tournaments/${encodeURIComponent(tournamentId)}`),
    initialData: seed,
    staleTime: SCOREBOARD_TIMING.detailPollMs,
    networkMode: 'always',
    retry: false,
    refetchInterval: SCOREBOARD_TIMING.detailPollMs,
    refetchIntervalInBackground: true,
  });

  const detailStatus = detailQuery.data?.status;
  const refetchInterval = useCallback(
    (query: Query<ScoreboardSchedule>) => scheduleRefetchInterval(query, detailStatus),
    [detailStatus],
  );

  const scheduleQuery = useQuery({
    queryKey: ['scoreboard', 'schedule', tournamentId],
    queryFn: () => fetchScheduleAllPages(v1Get, tournamentId),
    // 오프라인이면 요청을 멈추는 기본값으로는 실패가 세어지지 않아 끊김 안내가 나오지 않는다
    networkMode: 'always',
    retry: false,
    refetchInterval,
    refetchIntervalInBackground: true,
  });

  const { data: schedule, dataUpdatedAt, errorUpdatedAt } = scheduleQuery;

  // 실패 수는 일정 받기만 센다. 상세는 보조라 실패해도 마지막 값을 쓴다.
  const [connection, setConnection] = useState(INITIAL_CONNECTION);
  const seenRef = useRef({ dataUpdatedAt: 0, errorUpdatedAt: 0 });
  useEffect(() => {
    const seen = seenRef.current;
    const dataChanged = dataUpdatedAt !== seen.dataUpdatedAt;
    const errorChanged = errorUpdatedAt !== seen.errorUpdatedAt;
    if (!dataChanged && !errorChanged) return;
    seen.dataUpdatedAt = dataUpdatedAt;
    seen.errorUpdatedAt = errorUpdatedAt;
    // 한 렌더에 둘 다 바뀌었으면 나중 일이 이긴다
    if (dataChanged && (!errorChanged || dataUpdatedAt >= errorUpdatedAt)) {
      setConnection(INITIAL_CONNECTION);
      return;
    }
    setConnection((prev) => {
      const failures = prev.failures + 1;
      return {
        failures,
        frozenAtMs: failures === SCOREBOARD_TIMING.offlineAfterFailures ? errorUpdatedAt : prev.frozenAtMs,
      };
    });
  }, [dataUpdatedAt, errorUpdatedAt]);

  // 응답을 처리한 시각을 ref 로 막아 StrictMode 의 효과 두 번 실행에도 한 번만 비교한다.
  const processedAtRef = useRef(0);
  const prevSnapshotRef = useRef<BoardSnapshot | null>(null);
  const ledgerRef = useRef<ReadonlySet<string>>(new Set());
  const batchIdRef = useRef(0);
  const endedSeenRef = useRef<ReadonlyMap<string, number>>(INITIAL_DERIVED.endedSeenAtMs);
  const clocksRef = useRef<ReadonlyMap<string, ClockAnchor>>(INITIAL_DERIVED.clocks);
  const [derived, setDerived] = useState(INITIAL_DERIVED);
  const forgetEvents = useCallback((keys: readonly string[]) => {
    if (!keys.some((key) => ledgerRef.current.has(key))) return;
    const next = new Set(ledgerRef.current);
    for (const key of keys) next.delete(key);
    ledgerRef.current = next;
  }, []);
  useEffect(() => {
    if (schedule === undefined || dataUpdatedAt === processedAtRef.current) return;
    processedAtRef.current = dataUpdatedAt;

    const active = activeEntries(schedule.entries);
    const snapshot: BoardSnapshot = {
      receivedAtMs: dataUpdatedAt,
      entries: new Map(active.map((entry) => [entry.fixtureId, entry])),
    };
    const prev = prevSnapshotRef.current;
    const diff = diffSnapshots(prev, snapshot, ledgerRef.current);
    prevSnapshotRef.current = snapshot;
    ledgerRef.current = diff.ledger;

    // 첫 응답과 오래 벌어진 응답(`diffSnapshots` 가 기준으로만 쓰는 것과 같은 조건)은 끝나는 순간을 본 것이 아니다
    const rebaselined = prev === null || dataUpdatedAt - prev.receivedAtMs > SCOREBOARD_TIMING.rebaselineGapMs;
    const newlyEnded = rebaselined
      ? []
      : active.filter((entry) => {
          const before = prev.entries.get(entry.fixtureId);
          return entry.status === 'ended' && before !== undefined && before.status !== 'ended';
        });
    if (newlyEnded.length > 0) {
      const next = new Map(endedSeenRef.current);
      for (const entry of newlyEnded) next.set(entry.fixtureId, dataUpdatedAt);
      endedSeenRef.current = next;
    }

    const clocks = new Map<string, ClockAnchor>();
    for (const entry of active) {
      const basis = schedule.clockBases[entry.fixtureId];
      const anchor = anchorClock(clocksRef.current.get(entry.fixtureId) ?? null, entry.clock, basis?.fetchedAtMs ?? dataUpdatedAt, basis?.serverNowMs);
      if (anchor !== null) clocks.set(entry.fixtureId, anchor);
    }
    clocksRef.current = clocks;

    batchIdRef.current += 1;
    setDerived({
      eventBatch: { id: batchIdRef.current, events: diff.events },
      endedSeenAtMs: endedSeenRef.current,
      clocks,
    });
  }, [schedule, dataUpdatedAt]);

  const notFound = isNotFound(scheduleQuery.error) || isNotFound(detailQuery.error);
  const status = notFound ? 'not_found' : schedule === undefined ? 'loading' : 'ready';

  return {
    status,
    detail: detailQuery.data,
    // 보류·비공개로 바뀐 뒤에는 마지막 점수를 들고 있지 않는다
    schedule: notFound ? null : (schedule ?? null),
    lastSuccessAtMs: dataUpdatedAt > 0 ? dataUpdatedAt : null,
    consecutiveFailures: connection.failures,
    offline: !notFound && connection.failures >= SCOREBOARD_TIMING.offlineAfterFailures,
    frozenAtMs: notFound ? null : connection.frozenAtMs,
    eventBatch: derived.eventBatch,
    endedSeenAtMs: derived.endedSeenAtMs,
    clocks: derived.clocks,
    forgetEvents,
  };
}
