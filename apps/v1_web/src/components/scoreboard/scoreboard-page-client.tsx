'use client';

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useForcedTheme } from '@/components/providers/theme-provider';
import type { PublicScheduleEntry } from '@/components/public-game-records/types';
import { toKstDateString } from '@/lib/kst-calendar';
import { scoreboardHref, type ScoreboardDisplayOptions, type ScoreboardMode, type ScoreboardOptionKey, type ScoreboardParams } from '@/lib/scoreboard-route';
import type { V1TournamentDetail } from '@/types/api';
import { ANextStrip, BoardA } from './board-a';
import { BRecentStrip, BoardB } from './board-b';
import { BoardC, CNextStrip } from './board-c';
import { leftPanelState } from './board-c-model';
import { EventBanner } from './event-banner';
import { SCOREBOARD_TIMING } from './scoreboard-constants';
import { ScoreboardEmpty, emptyPlacement, emptyStateFor, type EmptyKind } from './scoreboard-empty';
import { eventsForField, type ScoreboardEvent } from './scoreboard-events';
import { ScoreboardFrame } from './scoreboard-frame';
import {
  activeEntries,
  availableScoreboardOptions,
  bGridLayout,
  boardFields,
  buildFieldList,
  fieldOf,
  headerPlace,
  isFieldPageTarget,
  maskDisabledOptionsForHref,
  nextMatch,
  resolveField,
  scoreboardKindOf,
  todayEntries,
  type ScoreboardScopeDetail,
} from './scoreboard-model';
import { ScoreboardMotionProvider } from './scoreboard-motion';
import styles from './scoreboard.module.css';
import { useAutoRotation } from './use-auto-rotation';
import { useBannerQueue } from './use-banner-queue';
import { useIdleCursor, useKeepAwake, useNow, usePortraitNarrow, usePrefersReducedMotion } from './use-board-env';
import { schedulePollMs, useScoreboardData } from './use-scoreboard-data';

const KEEP_AWAKE_NOTE = '이 브라우저는 화면 켜 두기를 지원하지 않아요 · TV 절전을 꺼 주세요';
const LIVE_SCORES_WITHHELD_NOTE = '진행 중 점수는 경기가 끝나면 나와요';
const AUTO_NOTE = '자동';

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
  seed: V1TournamentDetail & Pick<ScoreboardScopeDetail, 'scoreboardDisplayOptions'>;
  params: ScoreboardParams;
}) {
  // 테마는 주소의 값에서만 정한다 — 사용자의 저장된 테마(useTheme)를 읽지 않는다.
  useForcedTheme(params.theme);

  const nowMs = useNow(1000);
  const data = useScoreboardData(tournamentId, seed);
  const idle = useIdleCursor(SCOREBOARD_TIMING.cursorIdleMs);
  const keepAwake = useKeepAwake();
  const reducedMotion = usePrefersReducedMotion();
  // 세로 무대는 모드 c(기본 모드)에서만 쓴다 — 구장·격자·자동 화면은 TV 비율 무대 그대로다
  const portraitStage = usePortraitNarrow() && params.mode === 'c';
  const loadingShown = useElapsed(SCOREBOARD_TIMING.loadingDelayMs);
  // 쪽·경기를 넘기는 박자의 기준 — 화면을 연 시각
  const [startedAtMs] = useState(() => Date.now());
  const [options, setOptions] = useState<ScoreboardDisplayOptions>(params.options);
  useEffect(() => {
    setOptions(params.options);
  }, [params.options]);

  const kind = scoreboardKindOf(data.detail);
  const todayKst = nowMs > 0 ? toKstDateString(new Date(nowMs)) : '';
  const entries = useMemo(
    () => (data.schedule === null ? [] : activeEntries(data.schedule.entries)),
    [data.schedule],
  );
  const availableOptionKeys = useMemo(
    () =>
      availableScoreboardOptions({
        detail: data.detail,
        standings: data.schedule?.standings,
        entries,
      }),
    [data.detail, data.schedule?.standings, entries],
  );
  const effectiveOptions = useMemo<ScoreboardDisplayOptions>(
    () => ({
      standing: options.standing && availableOptionKeys.includes('standing'),
      fouls: options.fouls && availableOptionKeys.includes('fouls'),
      cards: options.cards && availableOptionKeys.includes('cards'),
      scorers: options.scorers && availableOptionKeys.includes('scorers'),
      clock: options.clock && availableOptionKeys.includes('clock'),
    }),
    [options, availableOptionKeys],
  );
  const handleToggleOption = useCallback(
    (key: ScoreboardOptionKey) => {
      if (!availableOptionKeys.includes(key)) return;
      const next = { ...options, [key]: !options[key] };
      setOptions(next);
      window.history.replaceState(
        null,
        '',
        scoreboardHref(tournamentId, {
          ...params,
          options: maskDisabledOptionsForHref(next, availableOptionKeys),
        }),
      );
    },
    [availableOptionKeys, options, tournamentId, params],
  );
  const todayList = useMemo(() => todayEntries(entries, todayKst), [entries, todayKst]);
  const fieldList = useMemo(() => buildFieldList(entries), [entries]);
  const fieldCount = fieldList.filter(isFieldPageTarget).length;
  // 한 구장 화면의 구장은 오늘이 아니라 받은 경기 전체에서 찾는다 — 구장 TV 주소가 주마다 깨지지 않게
  const resolved = useMemo(() => resolveField(fieldList, params.field), [fieldList, params.field]);

  // B·자동이 그리는 구장은 오늘 경기가 있는 구장이다
  const todayFields = useMemo(() => boardFields(entries, todayKst), [entries, todayKst]);
  const liveFieldIds = useMemo(
    () => todayFields.filter((field) => entries.some((entry) => entry.status === 'live' && entry.fieldId === field.id)).map((field) => field.id),
    [todayFields, entries],
  );
  const fieldNames = useMemo(
    () => new Map(todayFields.flatMap((field) => (field.id === null ? [] : [[field.id, field.name] as const]))),
    [todayFields],
  );
  const autoMode = params.mode === 'auto';
  const rotation = useAutoRotation({
    enabled: autoMode && data.schedule !== null && nowMs > 0,
    bPages: bGridLayout(todayFields.length).pages,
    fieldCount: todayFields.length,
    liveFieldIds,
    fieldNames,
    nowMs,
  });
  const slot = rotation.view;
  // 자동은 지금 칸이 곧 지금 모드다. 한 구장 칸의 구장은 주소가 아니라 그 칸이 정한다
  const boardMode: ScoreboardMode = autoMode ? slot.mode : params.mode;
  const boardField = autoMode
    ? slot.mode === 'a'
      ? (fieldList.find((field) => field.id === slot.fieldId) ?? null)
      : null
    : resolved.field;

  // 띠 — 판의 숫자는 이 줄과 상관없이 늘 최신이다. 한 구장 화면은 그 구장의 이벤트만 줄에 세운다(§10.4)
  const singleField = !autoMode && params.mode === 'a';
  const bannerBatch = useMemo(
    () => ({
      id: data.eventBatch.id,
      events: singleField ? (boardField === null ? [] : eventsForField(data.eventBatch.events, boardField.id)) : data.eventBatch.events,
    }),
    [data.eventBatch, singleField, boardField],
  );
  const fieldOrder = useMemo(() => todayFields.map((field) => field.id), [todayFields]);
  // 모드 C: 왼쪽 「지금 경기」가 다른 경기를 보여 주고 있을 때만 띠가 시작될 때 진행 중인 그 경기로 바꾸고 20초를 다시 센다
  const [focus, setFocus] = useState<{ fixtureId: string; sinceMs: number } | null>(null);
  const { interrupt } = rotation;
  const onBannerStart = useCallback(
    (event: ScoreboardEvent) => {
      // 자동 순환이 화면을 옮기는 길은 `interrupt` 하나뿐이다
      if (autoMode) {
        interrupt(event);
        return;
      }
      if (params.mode !== 'c') return;
      const entry = entries.find((candidate) => candidate.fixtureId === event.fixtureId);
      if (entry?.status !== 'live') return;
      const nowMs = Date.now();
      const left = leftPanelState({ entries, kind, nowMs, todayKst, endedSeenAtMs: data.endedSeenAtMs, startedAtMs, focus });
      if (left.type === 'match' && left.entry.fixtureId === entry.fixtureId) return;
      setFocus({ fixtureId: entry.fixtureId, sinceMs: nowMs });
    },
    [autoMode, interrupt, params.mode, entries, kind, todayKst, data.endedSeenAtMs, startedAtMs, focus],
  );
  const bannerQueue = useBannerQueue(bannerBatch, {
    enabled: data.schedule !== null,
    fieldOrder,
    onStart: onBannerStart,
    onDiscard: (events) => data.forgetEvents(events.map((event) => event.key)),
  });
  const banner = bannerQueue.banner;
  const bannerEntry = banner === null ? undefined : entries.find((entry) => entry.fixtureId === banner.fixtureId);
  const bannerFieldName =
    bannerEntry !== undefined ? fieldOf(bannerEntry).name : banner === null || banner.fieldId === null ? '' : (fieldNames.get(banner.fieldId) ?? '');
  // 구장 격자(모드 B)는 띠가 가리키는 구장이 다른 쪽에 있으면 띠 동안 그 쪽을 보인다(§10.4)
  const bannerPage = useMemo(() => {
    if (autoMode || params.mode !== 'b' || banner === null) return null;
    const index = todayFields.findIndex((field) => field.id === banner.fieldId);
    return index === -1 ? null : Math.floor(index / bGridLayout(todayFields.length).perPage);
  }, [autoMode, params.mode, banner, todayFields]);

  const scheduleEmpty = emptyStateFor({ kind, mode: boardMode, schedule: data.schedule, entries, todayKst, nowMs, fieldCount });
  // 한 구장 화면의 오늘 경기 없음·모두 끝남은 판이 그린다 — 전체 일정이 아니라 그 구장의 다음 경기 날짜와
  // 오늘 마지막 결과(D-d)를 보여야 한다
  const boardOwnsEmpty = (scheduleEmpty === 'no_today' || scheduleEmpty === 'all_done') && singleField && boardField !== null;
  const emptyKind: EmptyKind | null =
    data.status === 'not_found' ? 'private' : data.status === 'loading' || nowMs === 0 ? 'loading' : boardOwnsEmpty ? null : scheduleEmpty;

  // 404 뒤에도 훅은 마지막 시계·끝난 경기 기록을 들고 있다 — 일정이 있을 때만 판에 넘긴다
  let board: ReactNode = null;
  let zone: ReactNode = null;
  if (data.schedule !== null && (emptyKind === null || emptyPlacement(emptyKind, boardMode) === 'left')) {
    if (boardMode === 'c') {
      board = (
        <BoardC
          entries={data.schedule.entries}
          detail={data.detail}
          standings={data.schedule.standings}
          clocks={data.clocks}
          frozenAtMs={data.frozenAtMs}
          endedSeenAtMs={data.endedSeenAtMs}
          todayKst={todayKst}
          focus={focus}
          nowMs={nowMs}
          startedAtMs={startedAtMs}
          options={effectiveOptions}
          portrait={portraitStage}
        />
      );
      zone = <CNextStrip entries={entries} nowMs={nowMs} todayKst={todayKst} />;
    } else if (boardMode === 'a' && boardField !== null) {
      board = (
        <BoardA
          entries={entries}
          field={boardField}
          kind={kind}
          standings={data.schedule.standings}
          options={effectiveOptions}
          clocks={data.clocks}
          nowMs={nowMs}
          frozenAtMs={data.frozenAtMs}
          endedSeenAtMs={data.endedSeenAtMs}
          todayKst={todayKst}
        />
      );
      zone = <ANextStrip entries={entries} field={boardField} nowMs={nowMs} endedSeenAtMs={data.endedSeenAtMs} />;
    } else if (boardMode === 'b') {
      board = (
        <BoardB
          entries={entries}
          kind={kind}
          fields={todayFields}
          standings={data.schedule.standings}
          options={effectiveOptions}
          clocks={data.clocks}
          nowMs={nowMs}
          frozenAtMs={data.frozenAtMs}
          endedSeenAtMs={data.endedSeenAtMs}
          startedAtMs={startedAtMs}
          forcedPage={autoMode ? (slot.mode === 'b' ? slot.page : null) : bannerPage}
        />
      );
      zone = <BRecentStrip entries={entries} endedSeenAtMs={data.endedSeenAtMs} />;
    }
  }
  // 한 구장 화면이 판을 그리는 동안만 그 구장이 머리 줄 장소와 주소 안내의 주인이다
  const shownField = board !== null && boardMode === 'a' ? boardField : null;

  const footerNotes = [
    board === null || !autoMode ? null : rotation.nextLabel === null ? AUTO_NOTE : `${AUTO_NOTE} · 다음: ${rotation.nextLabel}`,
    shownField === null || autoMode ? null : resolved.notice,
    keepAwake === 'active' ? null : KEEP_AWAKE_NOTE,
    data.status === 'ready' && liveScoresWithheld(entries) ? LIVE_SCORES_WITHHELD_NOTE : null,
  ].filter((note) => note !== null);

  return (
    <div className={styles.page} data-sb-mode={params.mode} data-motion={reducedMotion ? 'reduced' : 'full'}>
      <ScoreboardMotionProvider batch={data.eventBatch} enabled={data.schedule !== null} reducedMotion={reducedMotion}>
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
          pollMs={data.schedule === null ? SCOREBOARD_TIMING.livePollMs : schedulePollMs(data.schedule.entries, nowMs, data.detail.status)}
          options={effectiveOptions}
          availableOptionKeys={availableOptionKeys}
          onToggleOption={handleToggleOption}
          zone={zone}
          banner={
            banner === null || data.schedule === null ? null : (
              <EventBanner key={banner.key} event={banner} phase={bannerQueue.phase} fieldName={bannerFieldName} entry={bannerEntry} />
            )
          }
        >
          {board !== null ? (
            board
          ) : emptyKind === null ? (
            <div className={styles.board} data-sb-board={boardMode} />
          ) : emptyKind === 'loading' && !loadingShown ? null : (
            <ScoreboardEmpty kind={emptyKind} next={nextMatch(entries, nowMs)} scoreboardKind={kind} />
          )}
        </ScoreboardFrame>
      </ScoreboardMotionProvider>
    </div>
  );
}
