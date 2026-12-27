import type {
  PublicScheduleEntry,
  PublicSideSummary,
  PublicStandingRow,
} from '@/components/public-game-records/types';
import { formatKstTime, formatTournamentDateMedium } from '@/lib/date-utils';
import { toKstDateString } from '@/lib/kst-calendar';
import { josa } from '@/lib/korean';
import { matchOutcomeReasonLabel, toDisplayableOutcomeReason } from '@/lib/match-outcome';
import { isKnockoutPhase, tournamentRoundLabel } from '@/lib/tournament-round-label';
import type { ScoreboardDisplayOptions, ScoreboardOptionKey } from '@/lib/scoreboard-route';
import type { V1BracketSource, V1TournamentDetail, V1TournamentFixture } from '@/types/api';
import {
  PORTRAIT_NEXT_MATCHES,
  SCOREBOARD_LAYOUT,
  SCOREBOARD_TIMING,
  TV_RIGHT_PANEL_LAYOUT,
  type RightPanelLayout,
} from './scoreboard-constants';

// 이 파일의 목록 함수는 모두 `activeEntries`(취소 제외)를 거친 목록을 받는다.

export type ScoreboardKind = 'tournament' | 'league';

/** `kind` 가 `regular_league` 일 때만 리그다. `null`(옛 대회)과 리그 방식 대회(`regular_tournament`)는 대회. */
export function scoreboardKindOf(detail: Pick<V1TournamentDetail, 'kind'>): ScoreboardKind {
  return detail.kind === 'regular_league' ? 'league' : 'tournament';
}

export function activeEntries(entries: readonly PublicScheduleEntry[]): PublicScheduleEntry[] {
  return entries.filter((entry) => entry.status !== 'cancelled');
}

// ── 시각 ──

function scheduledMs(entry: PublicScheduleEntry): number | null {
  if (!entry.scheduledAt) return null;
  const ms = Date.parse(entry.scheduledAt);
  return Number.isNaN(ms) ? null : ms;
}

export function kstDateOf(entry: PublicScheduleEntry): string | null {
  const ms = scheduledMs(entry);
  return ms === null ? null : toKstDateString(new Date(ms));
}

/** 예정 시각 오름차순, 시각 없는 경기는 뒤, 같으면 경기 번호·id 순. */
export function byTime(a: PublicScheduleEntry, b: PublicScheduleEntry): number {
  const am = scheduledMs(a);
  const bm = scheduledMs(b);
  if (am !== bm) {
    if (am === null) return 1;
    if (bm === null) return -1;
    return am - bm;
  }
  return a.fixtureNumber - b.fixtureNumber || a.fixtureId.localeCompare(b.fixtureId);
}

/** 아직 시작하지 않은 경기 중 예정 시각이 지금 이후이거나, 오늘 예정이라 지연 시작을 기다리는 경기. 지난 날의 옛 예정은 뺀다. */
function isUpcoming(entry: PublicScheduleEntry, nowMs: number): boolean {
  const ms = scheduledMs(entry);
  if (entry.status !== 'scheduled' || ms === null) return false;
  return ms >= nowMs || kstDateOf(entry) === toKstDateString(new Date(nowMs));
}

// ── 구장 ──

export interface ScoreboardField {
  /** `null` 은 구장이 정해지지 않은 경기 묶음 */
  id: string | null;
  name: string;
}

export const UNASSIGNED_FIELD_NAME = '구장 미정';

export function fieldOf(entry: PublicScheduleEntry): ScoreboardField {
  return entry.fieldId === null
    ? { id: null, name: UNASSIGNED_FIELD_NAME }
    : { id: entry.fieldId, name: entry.fieldName ?? UNASSIGNED_FIELD_NAME };
}

function compareFields(a: ScoreboardField, b: ScoreboardField): number {
  if ((a.id === null) !== (b.id === null)) return a.id === null ? 1 : -1;
  return a.name.localeCompare(b.name, 'ko', { numeric: true }) || String(a.id).localeCompare(String(b.id));
}

/** 경기가 있는 구장을 자연 정렬로, 구장 미정은 맨 뒤에 둔다. */
export function buildFieldList(entries: readonly PublicScheduleEntry[]): ScoreboardField[] {
  const fields = new Map<string | null, ScoreboardField>();
  for (const entry of entries) {
    const field = fieldOf(entry);
    if (!fields.has(field.id)) fields.set(field.id, field);
  }
  return [...fields.values()].sort(compareFields);
}

/** B·C·자동이 그리는 구장 — 오늘 경기가 있는 구장만. */
export function boardFields(entries: readonly PublicScheduleEntry[], todayKst: string): ScoreboardField[] {
  return buildFieldList(todayEntries(entries, todayKst));
}

/** 구장 미정은 한 구장 화면(A)의 대상이 아니다. */
export function isFieldPageTarget(field: ScoreboardField): boolean {
  return field.id !== null;
}

/** 주소의 `field` 를 id → 이름 순으로 찾는다. 못 찾으면 첫 구장을 보여 주고 안내 문구를 낸다. */
export function resolveField(
  fields: readonly ScoreboardField[],
  param: string | null,
): { field: ScoreboardField | null; notice: string | null } {
  const targets = fields.filter(isFieldPageTarget);
  const first = targets[0] ?? null;
  const wanted = param?.trim() ?? '';
  if (wanted === '' || first === null) return { field: first, notice: null };
  const found = targets.find((field) => field.id === wanted) ?? targets.find((field) => field.name === wanted);
  if (found !== undefined) return { field: found, notice: null };
  return { field: first, notice: `주소의 구장(${clipForDisplay(wanted)})을 찾지 못해 ${josa(first.name, ['을', '를'])} 보여 줘요` };
}

/** 글자(코드 포인트) 단위로 자르고 잘렸으면 「…」 를 붙인다. */
function clipForDisplay(text: string): string {
  const chars = Array.from(text);
  const max = SCOREBOARD_LAYOUT.fieldParamDisplayMax;
  return chars.length <= max ? text : `${chars.slice(0, max).join('')}…`;
}

export interface FieldNow {
  field: ScoreboardField;
  live: PublicScheduleEntry[];
  recent: PublicScheduleEntry | null;
  next: PublicScheduleEntry[];
}

/** 한 구장의 지금(진행 중) · 방금 끝난 경기(처음 본 뒤 `resultHoldMs` 까지) · 다음 경기들. */
export function fieldNow(
  entries: readonly PublicScheduleEntry[],
  field: ScoreboardField,
  ctx: { nowMs: number; endedSeenAtMs: ReadonlyMap<string, number> },
): FieldNow {
  const mine = entries.filter((entry) => entry.fieldId === field.id);
  const recent = mine
    .flatMap((entry) => {
      const seenAtMs = entry.status === 'ended' ? ctx.endedSeenAtMs.get(entry.fixtureId) : undefined;
      return seenAtMs !== undefined && ctx.nowMs - seenAtMs <= SCOREBOARD_TIMING.resultHoldMs ? [{ entry, seenAtMs }] : [];
    })
    .sort((a, b) => b.seenAtMs - a.seenAtMs || byTime(b.entry, a.entry))[0]?.entry ?? null;
  return {
    field,
    live: mine.filter((entry) => entry.status === 'live').sort(byTime),
    recent,
    next: mine.filter((entry) => isUpcoming(entry, ctx.nowMs)).sort(byTime),
  };
}

// ── 오늘·다음 경기 ──

/** 오늘(한국 날짜)의 경기와, 날짜와 무관하게 진행 중인 경기. */
export function todayEntries(entries: readonly PublicScheduleEntry[], todayKst: string): PublicScheduleEntry[] {
  return entries.filter((entry) => entry.status === 'live' || kstDateOf(entry) === todayKst);
}

/** 오늘 남은 예정 경기를 시각순으로 `limit` 개. */
export function upcomingEntries(
  entries: readonly PublicScheduleEntry[],
  nowMs: number,
  todayKst: string,
  limit: number,
): PublicScheduleEntry[] {
  return entries
    .filter((entry) => isUpcoming(entry, nowMs) && kstDateOf(entry) === todayKst)
    .sort(byTime)
    .slice(0, limit);
}

/** 「다음 경기 12월 6일 (토) 10:00」, 리그는 「다음 경기 4주차 · 12월 6일 (토) 10:00」. 시각을 모르면 `null`. */
export function nextMatchLine(next: PublicScheduleEntry | null, kind: ScoreboardKind): string | null {
  if (next === null || next.scheduledAt === null) return null;
  const date = formatTournamentDateMedium(next.scheduledAt);
  if (date === null) return null;
  const when = `${date} ${formatKstTime(next.scheduledAt)}`;
  return kind === 'league' ? `다음 경기 ${next.round} · ${when}` : `다음 경기 ${when}`;
}

/** 날짜와 상관없이 가장 가까운 예정 경기 — 지금 이후이거나 오늘 지연 시작을 기다리는 경기(R20). 리그 빈 상태가 주차를 붙이려고 경기째 돌려준다. */
export function nextMatch(entries: readonly PublicScheduleEntry[], nowMs: number): PublicScheduleEntry | null {
  return entries.filter((entry) => isUpcoming(entry, nowMs)).sort(byTime)[0] ?? null;
}

/** 10초 주기로 받아야 하는가 — 진행 중 · 오늘 예정 · 결과 확정 대기 중인 경기가 하나라도 있을 때. */
export function hasPendingWork(entries: readonly PublicScheduleEntry[], todayKst: string): boolean {
  return entries.some(
    (entry) =>
      entry.status === 'live' ||
      (entry.status === 'scheduled' && kstDateOf(entry) === todayKst) ||
      (entry.status === 'ended' && entry.resultState === 'pending'),
  );
}

/** 오늘 전 가장 최근 경기일의 경기들(시각순). 리그 「N주차 결과」가 쓴다. */
export function latestPastMatchday(
  entries: readonly PublicScheduleEntry[],
  todayKst: string,
): { round: string; entries: PublicScheduleEntry[] } | null {
  const past = entries.flatMap((entry) => {
    const date = kstDateOf(entry);
    return date !== null && date < todayKst ? [{ entry, date }] : [];
  });
  if (past.length === 0) return null;
  const latest = past.reduce((max, { date }) => (date > max ? date : max), '');
  const matchday = past.filter(({ date }) => date === latest).map(({ entry }) => entry).sort(byTime);
  return { round: matchday[0].round, entries: matchday };
}

// ── 표시 값 ──

function present(value: string | null | undefined): value is string {
  return value != null && value.trim() !== '';
}

/** 아직 팀이 없는 쪽은 `'TBD'`·빈 값으로 올 수 있다. */
function teamLabel(teamName: string | null | undefined, slotLabel: string | null | undefined): string {
  if (present(teamName) && teamName !== 'TBD') return teamName;
  return present(slotLabel) ? slotLabel : '미정';
}

/** 머리 줄 장소 알약. 대회는 상세의 장소, 리그는 오늘 경기의 장소(하나면 이름·여럿이면 개수). */
export function headerPlace(
  kind: ScoreboardKind,
  detail: Pick<V1TournamentDetail, 'venue'>,
  todayList: readonly PublicScheduleEntry[],
): string | null {
  if (kind === 'tournament') return present(detail.venue) ? detail.venue : null;
  const venues = new Set(todayList.map((entry) => entry.venue?.trim()).filter(present));
  if (venues.size === 0) return null;
  return venues.size === 1 ? [...venues][0] : `경기장 ${venues.size}곳`;
}

export function sideName(entry: PublicScheduleEntry, side: 'home' | 'away'): string {
  return side === 'home' ? teamLabel(entry.home?.teamName, entry.homeSlotLabel) : teamLabel(entry.away?.teamName, entry.awaySlotLabel);
}

/** 점수·득점자·카드를 그려도 되는 경기. 비공개 정책이면 점수를 거꾸로 알려 주지 않는다. */
export function isScoreVisible(entry: PublicScheduleEntry): boolean {
  return entry.scoreStatus === 'live' || entry.scoreStatus === 'pending' || entry.scoreStatus === 'official';
}

/** 공개 정책이 허락하는 점수. 비공개 정책이면 응답이 점수를 실어 보내도 `null` — 판은 점수를 이 함수로만 꺼낸다. */
export function visibleScore(entry: PublicScheduleEntry): { home: number; away: number } | null {
  return isScoreVisible(entry) && entry.score !== null ? { home: entry.score.home, away: entry.score.away } : null;
}

/** 몰수·중단 같은 종결 사유 글자. 모르는 값이면 `null`. */
export function outcomeLabel(entry: PublicScheduleEntry): string | null {
  const reason = toDisplayableOutcomeReason(entry.outcome?.reason);
  return reason === null ? null : matchOutcomeReasonLabel(reason);
}

/** 순위 행과 경기 쪽을 맞추는 키(`sideTeamKey` 와 같은 규칙). 리그 행은 `registrationId` 가 없고 `teamId` 가 늘 있다. */
export function standingTeamKey(row: PublicStandingRow): string {
  return row.registrationId === undefined ? row.teamId : (row.teamId ?? row.registrationId);
}

/**
 * 팀 이름이 차지할 폭을 글자 크기의 몇 배로 어림한다 — Pretendard Black(900) 실측 기준.
 * 넓은 대문자(M·W)와 한글은 1em 이상, 일반 대문자는 0.84em, 좁은 글자(I·J·L·i·j·l·f·t)는 좁게 잡아
 * 「FC GWNU」 같은 영문 대문자 팀명이 실제 폭을 넘어 말줄임 잘림되는 일을 막는다.
 */
export function teamNameWidthEm(name: string): number {
  let em = 0;
  for (const char of name) {
    if (char === ' ') em += 0.32;
    else if (/[MW]/.test(char)) em += 1.08;
    else if (/[IJL]/.test(char)) em += 0.45;
    else if (/[A-Z]/.test(char)) em += 0.84;
    else if (/[mw]/.test(char)) em += 0.9;
    else if (/[ijlft]/.test(char)) em += 0.42;
    else if (/[!-~]/.test(char)) em += 0.68;
    else em += 1.04;
  }
  return Math.round(em * 100) / 100;
}

/**
 * 1줄로 고정된 경기 팀 이름 칸에서 글자가 가로로 잘리거나 말줄임되지 않도록 필요한 폭(em).
 */
export function teamNameFitEm(name: string): number {
  const trimmed = name.trim();
  if (trimmed === '') return 1;
  return Math.max(1, teamNameWidthEm(trimmed) * 1.08);
}

/** 한 경기에서 자기 팀 이름은 1줄에 맞추고, 상대 팀이 매우 길더라도 한쪽만 과도하게 크지 않도록 균형 하한(0.65×)을 둔다. */
export function sideTeamFitEm(ownName: string, otherName: string): number {
  return Math.max(teamNameFitEm(ownName), teamNameFitEm(otherName) * 0.65);
}

/** 두 이름을 나란히 두는 폰 세로 진행판에서 두 팀 이름을 같은 크기로 쓰기 위한 폭(em) — 더 긴 이름이 기준이다. */
export function pairTeamFitEm(homeName: string, awayName: string): number {
  return Math.max(teamNameFitEm(homeName), teamNameFitEm(awayName));
}

/**
 * 점수 한 줄(`2 : 1`)이 차지할 폭을 글자 크기의 몇 배로 어림한다 — 숫자 자리마다 0.6, 가운데 구분 0.9(구분 기호와 양옆 틈).
 * 폰 세로의 큰 점수가 두 자리 점수에서 칸 밖으로 나가지 않도록 글자 크기를 줄이는 기준이다.
 */
export function scoreWidthEm(home: number, away: number): number {
  return (String(home).length + String(away).length) * 0.6 + 0.9;
}

export function sideCardCounts(entry: PublicScheduleEntry, side: 'home' | 'away'): { yellow: number; red: number } {
  if (!isScoreVisible(entry)) return { yellow: 0, red: 0 };
  let yellow = 0;
  let red = 0;
  for (const card of entry.cards) {
    if (card.side !== side) continue;
    if (card.cardColor === 'RED') red += 1;
    else if (card.cardColor === 'YELLOW') yellow += 1;
  }
  return { yellow, red };
}

/** 경기 한쪽 팀과 대응되는 순위표를 찾는다. 조 정보가 있으면 같은 조 행을 우선한다. */
export function teamStandingForSide(
  entry: PublicScheduleEntry,
  side: 'home' | 'away',
  standings: readonly PublicStandingRow[],
): PublicStandingRow | null {
  const sideSummary = side === 'home' ? entry.home : entry.away;
  if (sideSummary === null) return null;
  const key = sideTeamKey(sideSummary);
  if (entry.groupId !== null) {
    const exact = standings.find((row) => row.groupId === entry.groupId && standingTeamKey(row) === key);
    if (exact !== undefined) return exact;
  }
  return standings.find((row) => standingTeamKey(row) === key) ?? null;
}

/** 전광판 팀 이름 아래에 띄울 순위 · 승점 · 골득실 요약 문자열. */
export function formatStandingSummary(row: PublicStandingRow, compact = false): string {
  const rank = `${row.sharedRank ?? row.position}위`;
  const diff = row.goalsFor - row.goalsAgainst;
  const diffText = diff > 0 ? `+${diff}` : diff < 0 ? `−${-diff}` : '0';
  return compact ? `${rank} · 득실 ${diffText}` : `${rank} · 승점 ${row.points} · 득실 ${diffText}`;
}

export type StandingsDensity = 'roomy' | 'normal' | 'dense';

/** 순위표 행들의 무게 — 경기 중이 아닌 행은 1, 경기 중인 행은 이름 아래 칩 줄만큼 높아 1 + 가중치. */
export function standingsLoad(rows: number, liveRows: number): number {
  return rows + liveRows * SCOREBOARD_LAYOUT.standingsLiveRowWeight;
}

/** 순위표 글자·행 높이 단계. */
export function standingsDensity(rows: number, liveRows: number): StandingsDensity {
  const load = standingsLoad(rows, liveRows);
  if (load <= SCOREBOARD_LAYOUT.standingsRoomyRows) return 'roomy';
  return load <= SCOREBOARD_LAYOUT.standingsNormalRows ? 'normal' : 'dense';
}

export function sideTeamKey(side: PublicSideSummary): string {
  return side.teamId ?? side.registrationId;
}

/** 지금 경기 중인 팀의 순위 행 맞춤 키 모음 — 행과 경기의 팀은 `teamId ?? registrationId` 로 맞춘다. */
export function liveTeamKeysOf(entries: readonly PublicScheduleEntry[]): Set<string> {
  return new Set(
    entries
      .filter((entry) => entry.status === 'live')
      .flatMap((entry) => [entry.home, entry.away])
      .flatMap((side) => (side === null ? [] : [sideTeamKey(side)])),
  );
}

// ── 구장 격자(B) ──

/** 1곳 1×1 · 2곳 2×1 · 3~4곳 2×2 · 5~6곳 3×2 · 7곳부터는 3×2 쪽으로 나눈다. */
export function bGridLayout(fieldCount: number): { cols: number; rows: number; perPage: number; pages: number } {
  if (fieldCount <= 1) return { cols: 1, rows: 1, perPage: 1, pages: 1 };
  if (fieldCount === 2) return { cols: 2, rows: 1, perPage: 2, pages: 1 };
  if (fieldCount <= 4) return { cols: 2, rows: 2, perPage: 4, pages: 1 };
  return { cols: 3, rows: 2, perPage: 6, pages: Math.ceil(fieldCount / 6) };
}

// ── 오른쪽 판 ──

export interface BracketMatch {
  fixtureId: string;
  home: string;
  away: string;
  score: { home: number; away: number } | null;
  penalties: { home: number; away: number } | null;
  state: 'scheduled' | 'live' | 'ended';
  winner: 'home' | 'away' | null;
  sources?: readonly V1BracketSource[];
}

export interface BracketColumn {
  groupId: string;
  title: string;
  phase?: string;
  matches: BracketMatch[];
}

export interface BracketEdge {
  id: string;
  sourceFixtureId: string;
  targetFixtureId: string;
  side: 'home' | 'away';
  decided: boolean;
}

export type RightPanelPage =
  | {
      kind: 'standings';
      groupId: string;
      title: string;
      rows: PublicStandingRow[];
      /** 이 쪽 위에서부터 몇 줄 아래에 진출선을 그리나. 선이 이 쪽에 없으면 `null` */
      cutAfter: number | null;
      cutLabel: string | null;
    }
  | { kind: 'bracket'; title: string; columns: BracketColumn[] }
  | {
      kind: 'matchday';
      title: string;
      entries: PublicScheduleEntry[];
      /** 그날 경기 전체가 구장 둘 이상을 쓰는가 — 쪽마다 다르게 보이지 않도록 전체로 정한다 */
      fieldColumn: boolean;
    };

export type RightPanelDetail = Pick<V1TournamentDetail, 'kind' | 'status' | 'groups' | 'fixtures'>;

export interface RightPanelInput {
  standings: readonly PublicStandingRow[];
  entries: readonly PublicScheduleEntry[];
  entriesById: ReadonlyMap<string, PublicScheduleEntry>;
  todayKst: string;
}

function chunk<T>(items: readonly T[], size: number): T[][] {
  const pages: T[][] = [];
  for (let start = 0; start < items.length; start += size) pages.push(items.slice(start, start + size));
  return pages;
}

/**
 * 쪽 수를 1, 2, … 로 늘려 가며 `ceil(행 수 / 쪽 수)` 줄씩 자른 모든 쪽의 무게가 쪽 상한 이하가 되는 첫 쪽 수로 나눈다 —
 * 쪽마다 고르게 나뉘어 한 줄만 남은 쪽이 생기지 않는다.
 */
function evenPages(rows: readonly PublicStandingRow[], liveKeys: ReadonlySet<string>, pageLoad: number): PublicStandingRow[][] {
  const fits = (page: readonly PublicStandingRow[]) =>
    standingsLoad(page.length, page.filter((row) => liveKeys.has(standingTeamKey(row))).length) <= pageLoad;
  for (let count = 1; count < rows.length; count += 1) {
    const pages = chunk(rows, Math.ceil(rows.length / count));
    if (pages.every(fits)) return pages;
  }
  return chunk(rows, 1);
}

/** 둘째 쪽부터 제목 끝에 쪽 번호. */
function pageTitle(base: string, pageIndex: number): string {
  return pageIndex === 0 ? base : `${base} ${pageIndex + 1}`;
}

function sortedByPosition(rows: readonly PublicStandingRow[]): PublicStandingRow[] {
  return [...rows].sort((a, b) => a.position - b.position);
}

function winnerOf(
  score: { home: number; away: number } | null,
  penalties: { home: number; away: number } | null,
): 'home' | 'away' | null {
  if (score === null) return null;
  if (score.home !== score.away) return score.home > score.away ? 'home' : 'away';
  if (penalties !== null && penalties.home !== penalties.away) return penalties.home > penalties.away ? 'home' : 'away';
  return null;
}

function bracketSideName(teamName: string | null | undefined): string {
  return !present(teamName) || teamName === 'TBD' ? 'TBD' : teamName;
}

/** 일정 응답이 더 자주 갱신되므로 상태·이름은 일정 쪽 경기를 먼저 보고, 끝난 경기의 점수는 상세의 결과를 먼저 본다. */
function bracketMatch(fixture: V1TournamentFixture, entry: PublicScheduleEntry | undefined): BracketMatch | null {
  const status = entry?.status ?? fixture.liveStatus;
  if (status === 'cancelled') return null;
  const names = entry
    ? { home: bracketSideName(entry.home?.teamName), away: bracketSideName(entry.away?.teamName) }
    : { home: bracketSideName(fixture.homeTeamName), away: bracketSideName(fixture.awayTeamName) };
  const base: Pick<BracketMatch, 'fixtureId' | 'home' | 'away' | 'sources'> = {
    fixtureId: fixture.id,
    ...names,
    ...(fixture.bracketSources && fixture.bracketSources.length > 0 ? { sources: fixture.bracketSources } : {}),
  };
  const published = entry === undefined ? null : visibleScore(entry);
  if (status === 'live') return { ...base, state: 'live', score: published, penalties: null, winner: null };
  const result = fixture.result;
  if (result === null && status !== 'ended') return { ...base, state: 'scheduled', score: null, penalties: null, winner: null };
  const score = result !== null ? { home: result.homeScore, away: result.awayScore } : published;
  const penalties =
    result !== null
      ? result.hasPenalty && result.homePenaltyScore !== null && result.awayPenaltyScore !== null
        ? { home: result.homePenaltyScore, away: result.awayPenaltyScore }
        : null
      : score !== null && entry?.score?.penalties
        ? { home: entry.score.penalties.home, away: entry.score.penalties.away }
        : null;
  return { ...base, state: 'ended', score, penalties, winner: winnerOf(score, penalties) };
}

function standingsPages(
  groupId: string,
  baseTitle: string,
  rows: readonly PublicStandingRow[],
  cut: { after: number; label: string } | null,
  liveKeys: ReadonlySet<string>,
  layout: RightPanelLayout,
): RightPanelPage[] {
  const pages = evenPages(sortedByPosition(rows), liveKeys, layout.standingsPageLoad);
  const pageSize = pages[0]?.length ?? 0;
  return pages.map((pageRows, pageIndex) => {
    const cutAfter = cut === null ? 0 : cut.after - pageIndex * pageSize;
    const hasCut = cut !== null && cutAfter > 0 && cutAfter <= pageRows.length;
    return {
      kind: 'standings' as const,
      groupId,
      title: pageTitle(baseTitle, pageIndex),
      rows: pageRows,
      cutAfter: hasCut ? cutAfter : null,
      cutLabel: hasCut ? cut.label : null,
    };
  });
}

function bySortOrder(a: { sortOrder: number; name: string }, b: { sortOrder: number; name: string }): number {
  return a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'ko', { numeric: true });
}

function tournamentPages(
  detail: RightPanelDetail,
  input: RightPanelInput,
  liveKeys: ReadonlySet<string>,
  layout: RightPanelLayout,
): RightPanelPage[] {
  const groups = [...detail.groups].sort(bySortOrder);
  const knockoutGroups = groups.filter((group) => isKnockoutPhase(group.phase));
  const advanceTarget = knockoutGroups[0] ? tournamentRoundLabel(knockoutGroups[0].phase) : '진출';

  const pages: RightPanelPage[] = [];
  for (const group of groups.filter((g) => !isKnockoutPhase(g.phase))) {
    const rows = input.standings.filter((row) => row.groupId === group.id);
    if (rows.length === 0) continue;
    const advance = group.advanceCount;
    // 전원이 진출하면 가를 선이 없다
    const cut = advance !== null && advance > 0 && advance < rows.length ? { after: advance, label: `${advance}위까지 ${advanceTarget}` } : null;
    pages.push(...standingsPages(group.id, `${group.name} 순위`, rows, cut, liveKeys, layout));
  }

  const columns = knockoutGroups
    .map((group): BracketColumn => ({
      groupId: group.id,
      title: group.name,
      phase: group.phase,
      matches: detail.fixtures
        .filter((fixture) => fixture.groupId === group.id)
        .sort((a, b) => a.fixtureNumber - b.fixtureNumber || a.legNumber - b.legNumber || a.id.localeCompare(b.id))
        .flatMap((fixture) => bracketMatch(fixture, input.entriesById.get(fixture.id)) ?? []),
    }))
    .filter((column) => column.matches.length > 0);
  bracketColumnPages(columns, layout).forEach((pageColumns, pageIndex) => {
    pages.push({ kind: 'bracket', title: pageTitle('결선 대진', pageIndex), columns: pageColumns });
  });
  return pages;
}

/** 한 쪽 안에 나란히 놓인 결선 라운드 칸 사이의 진출선 목록. 명시적 `bracketSources` 를 우선하고 없으면 표준 대진 비율로 추론한다. */
export function bracketPageEdges(columns: readonly BracketColumn[]): BracketEdge[] {
  const edges: BracketEdge[] = [];
  for (let colIdx = 1; colIdx < columns.length; colIdx += 1) {
    const prev = columns[colIdx - 1];
    const curr = columns[colIdx];
    const prevById = new Map(prev.matches.map((match) => [match.fixtureId, match]));
    const explicit: BracketEdge[] = [];
    const seen = new Set<string>();

    for (const target of curr.matches) {
      for (const sourceRef of target.sources ?? []) {
        const source = prevById.get(sourceRef.fixtureId);
        if (source === undefined) continue;
        const side = sourceRef.side === 'HOME' ? 'home' : 'away';
        const id = `${source.fixtureId}:${target.fixtureId}:${side}`;
        if (seen.has(id)) continue;
        seen.add(id);
        explicit.push({
          id,
          sourceFixtureId: source.fixtureId,
          targetFixtureId: target.fixtureId,
          side,
          decided: source.state === 'ended' && source.winner !== null,
        });
      }
    }

    if (explicit.length > 0) {
      edges.push(...explicit);
      continue;
    }

    if (curr.matches.length === 0) continue;
    if (prev.matches.length === curr.matches.length * 2) {
      for (let i = 0; i < curr.matches.length; i += 1) {
        const homeSource = prev.matches[i * 2];
        const awaySource = prev.matches[i * 2 + 1];
        const target = curr.matches[i];
        edges.push(
          {
            id: `${homeSource.fixtureId}:${target.fixtureId}:home`,
            sourceFixtureId: homeSource.fixtureId,
            targetFixtureId: target.fixtureId,
            side: 'home',
            decided: homeSource.state === 'ended' && homeSource.winner !== null,
          },
          {
            id: `${awaySource.fixtureId}:${target.fixtureId}:away`,
            sourceFixtureId: awaySource.fixtureId,
            targetFixtureId: target.fixtureId,
            side: 'away',
            decided: awaySource.state === 'ended' && awaySource.winner !== null,
          },
        );
      }
    } else if (prev.matches.length === curr.matches.length && prev.phase === 'round12') {
      for (let i = 0; i < curr.matches.length; i += 1) {
        const source = prev.matches[i];
        const target = curr.matches[i];
        edges.push({
          id: `${source.fixtureId}:${target.fixtureId}:away`,
          sourceFixtureId: source.fixtureId,
          targetFixtureId: target.fixtureId,
          side: 'away',
          decided: source.state === 'ended' && source.winner !== null,
        });
      }
    }
  }
  return edges;
}

/** 칸을 쪽당 `bracketColumnsPerPage`(TV 4)칸씩 묶고, 한 칸의 경기가 `bracketMatchesPerColumn`(TV 8)개를 넘으면 그 묶음에 쪽을 더해 이어서 보인다. 이어지는 칸 이름 끝에는 쪽 번호. */
function bracketColumnPages(columns: readonly BracketColumn[], layout: RightPanelLayout): BracketColumn[][] {
  const perColumn = layout.bracketMatchesPerColumn;
  return chunk(columns, layout.bracketColumnsPerPage).flatMap((group) => {
    const slices = Math.max(...group.map((column) => Math.ceil(column.matches.length / perColumn)));
    return Array.from({ length: slices }, (_, slice) =>
      group.flatMap((column) => {
        const matches = column.matches.slice(slice * perColumn, (slice + 1) * perColumn);
        return matches.length === 0 ? [] : [{ ...column, title: pageTitle(column.title, slice), matches }];
      }),
    );
  });
}

const LEAGUE_STANDINGS_NAME = '리그 순위';

function leaguePages(
  detail: RightPanelDetail,
  input: RightPanelInput,
  liveKeys: ReadonlySet<string>,
  layout: RightPanelLayout,
): RightPanelPage[] {
  const pages: RightPanelPage[] = [];

  // 리그 상세에는 `groups` 가 없어 순위는 일정 응답의 `groupId` 로 묶는다
  const rowsByGroup = new Map<string, PublicStandingRow[]>();
  for (const row of input.standings) rowsByGroup.set(row.groupId, [...(rowsByGroup.get(row.groupId) ?? []), row]);
  for (const [groupId, rows] of rowsByGroup) {
    const groupName = rows[0].groupName;
    const baseTitle = detail.status === 'completed' ? '최종 순위' : groupName === LEAGUE_STANDINGS_NAME ? groupName : `${groupName} 순위`;
    pages.push(...standingsPages(groupId, baseTitle, rows, null, liveKeys, layout));
  }

  const today = todayEntries(input.entries, input.todayKst);
  const past = today.length === 0 ? latestPastMatchday(input.entries, input.todayKst) : null;
  const matchday = past?.entries ?? [...today].sort(byTime);
  if (matchday.length === 0) return pages;
  const rounds = new Set(matchday.map((entry) => entry.round));
  const baseTitle = past !== null ? `${past.round} 결과` : rounds.size > 1 ? '오늘 경기' : `${matchday[0].round} 경기`;
  const fieldColumn = new Set(matchday.map((entry) => fieldOf(entry).name)).size > 1;
  chunk(matchday, layout.matchdayRowsPerPage).forEach((pageEntries, pageIndex) => {
    pages.push({ kind: 'matchday', title: pageTitle(baseTitle, pageIndex), entries: pageEntries, fieldColumn });
  });
  return pages;
}

/** C 오른쪽 판의 쪽들. 대회는 조 순위 → 결선 대진, 리그는 순위 → 그날 경기. 한 쪽의 양은 `layout`(기본 TV)이 정한다. */
export function rightPanelPages(
  detail: RightPanelDetail,
  input: RightPanelInput,
  layout: RightPanelLayout = TV_RIGHT_PANEL_LAYOUT,
): RightPanelPage[] {
  const liveKeys = liveTeamKeysOf(input.entries);
  return scoreboardKindOf(detail) === 'league'
    ? leaguePages(detail, input, liveKeys, layout)
    : tournamentPages(detail, input, liveKeys, layout);
}

/**
 * 오늘 남은 예정 경기 한 쪽 — 띠 칸의 「다음 일정」을 못 두는 폰 세로 화면에서 오른쪽 판의 쪽으로 보인다.
 * 리그는 이미 그날 경기 쪽이 있어 `pages` 에 그날 경기 쪽이 있으면 더하지 않는다.
 */
export function upcomingMatchdayPage(
  entries: readonly PublicScheduleEntry[],
  nowMs: number,
  todayKst: string,
  existing: readonly RightPanelPage[],
): RightPanelPage | null {
  if (existing.some((page) => page.kind === 'matchday')) return null;
  const upcoming = upcomingEntries(entries, nowMs, todayKst, PORTRAIT_NEXT_MATCHES);
  if (upcoming.length === 0) return null;
  return {
    kind: 'matchday',
    title: '다음 경기',
    entries: upcoming,
    fieldColumn: new Set(upcoming.map((entry) => fieldOf(entry).name)).size > 1,
  };
}

export type ScoreboardScopeDetail = Pick<V1TournamentDetail, 'kind' | 'groups' | 'sport'> & {
  showTeamFouls?: boolean;
  scoreboardDisplayOptions?: Partial<Record<ScoreboardOptionKey, boolean>> | null;
};

/**
 * 대회·리그가 실제로 공개·지원하는 전광판 표시 항목만 남긴다.
 * - 순위·골득실: 순위 행이 있거나 리그 또는 조별리그(비결선 조)가 있을 때(상세 미확보 시 기본 포함).
 * - 팀 파울: 풋살(또는 실제 경기 데이터에 `teamFouls` 가 있을 때), 단 대회 설정이 끄고 실제 데이터도 없으면 제외.
 * - 진행 중·종료 경기의 점수가 모두 비공개(`unavailable`)이거나 전 경기가 `status_only` 면 점수·시계 의존 항목(파울·경고/퇴장·득점자·시계) 제외.
 * - 운영자 설정(`scoreboardDisplayOptions`)에서 `false` 로 끈 항목도 제외한다.
 */
export function availableScoreboardOptions(input: {
  detail?: ScoreboardScopeDetail | null;
  standings?: readonly PublicStandingRow[] | null;
  entries?: readonly PublicScheduleEntry[] | null;
}): ScoreboardOptionKey[] {
  const detail = input.detail ?? null;
  const standings = input.standings ?? null;
  const entries = input.entries ?? null;

  const active = entries ? activeEntries(entries) : [];
  const started = active.filter((entry) => entry.status === 'live' || entry.status === 'ended');
  const scoresWithheld =
    (started.length > 0 && started.every((entry) => entry.scoreStatus === 'unavailable')) ||
    (active.length > 0 && active.every((entry) => entry.visibilityMode === 'status_only'));

  const hasStandings =
    (standings?.length ?? 0) > 0 ||
    (detail !== null
      ? scoreboardKindOf(detail) === 'league' ||
        (Array.isArray(detail.groups) ? detail.groups.some((group) => !isKnockoutPhase(group.phase)) : true)
      : true);

  const hasAnyTeamFouls = active.some((entry) => entry.teamFouls != null);
  const hasLive = active.some((entry) => entry.status === 'live');
  const sportCode = detail?.sport?.code;
  const foulsAllowedBySetting = detail?.showTeamFouls !== false;
  const hasFouls =
    !scoresWithheld &&
    (hasAnyTeamFouls ||
      (foulsAllowedBySetting && (sportCode !== undefined ? sportCode === 'futsal' : !hasLive)));

  const keys: ScoreboardOptionKey[] = [];
  if (hasStandings) keys.push('standing');
  if (hasFouls) keys.push('fouls');
  if (!scoresWithheld) keys.push('cards', 'scorers', 'clock');
  const adminConfig = detail?.scoreboardDisplayOptions ?? null;
  if (adminConfig !== null) {
    return keys.filter((key) => adminConfig[key] !== false);
  }
  return keys;
}

/** 주소 `hide` 파라미터를 만들 때, 허용되지 않은 항목은 `true` 로 두어 불필요한 `?hide=` 가 붙지 않게 한다. */
export function maskDisabledOptionsForHref(
  options: ScoreboardDisplayOptions,
  availableKeys: readonly ScoreboardOptionKey[],
): ScoreboardDisplayOptions {
  return {
    standing: availableKeys.includes('standing') ? options.standing : true,
    fouls: availableKeys.includes('fouls') ? options.fouls : true,
    cards: availableKeys.includes('cards') ? options.cards : true,
    scorers: availableKeys.includes('scorers') ? options.scorers : true,
    clock: availableKeys.includes('clock') ? options.clock : true,
  };
}
