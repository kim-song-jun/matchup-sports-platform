'use client';

import { useLeagueResultToast } from '@/components/admin/bracket-canvas/use-league-result-toast';
import { ReasonModal } from '@/components/tournament-result-review/reason-modal';
import { useVoidResultRevision } from '@/hooks/use-tournament-result-review';
import { useV1ResetLeagueFixtures, useSwapLeaguePair, useV1SwapLeagueFixtureSides } from '@/hooks/use-league-fixture-mutations';
import { describeBracketCanvasError } from '@/lib/bracket-canvas-errors';

import Link from 'next/link';
import { useEffect, useId, useMemo, useState } from 'react';
import { AlertTriangle, ChevronDown, Ellipsis, X } from 'lucide-react';
import { AdminDataTable, AdminMatchPhasePill, AdminReasonModal, AdminStatusPill, AdminTableSkeleton, AdminToasts, useAdminToast } from '@/components/admin';
import { EntityPicker, type EntityPickerItem } from '@/components/admin/entity-picker';
import { GateConfirmModal } from '@/components/admin/operation-flag-gate-confirm-modal';
import { ActionSheet, type ActionSheetAction } from '@/components/v1-ui/action-sheet';
import { useConfirm } from '@/components/v1-ui/confirm-modal';
import { useModalA11y } from '@/components/v1-ui/use-modal-a11y';
import {
  useV1AddLeagueTeam,
  useV1AdminLeagueMatch,
  useV1AdminLeagueTeams,
  useV1CreateManualLeagueFixtures,
  useV1AdminTeam,
  useV1CancelLeagueFixture,
  useV1GenerateLeagueFixtures,
  useV1PreviewLeagueFixtures,
  useV1RecordLeagueForfeit,
  useV1RegenerateLeagueFixtures,
  useV1RemoveLeagueTeam,
  useV1Teams,
  useV1UpdateLeagueFixture,
  useV1DeleteLeagueFixture,
} from '@/hooks/use-v1-api';
import { describeLeagueRegistrationWindow } from '@/lib/league-registration-copy';
import { leagueFixtureMatchupLabel } from '@/lib/league-fixture-meta';
import { LeagueManualFixtureModal, nextKickoffTime } from './league-manual-fixture-modal';
import { LeaguePreviousSeasonTeams } from './league-previous-season-teams';
import { LeagueTimeAssignment } from './league-time-assignment';
import { LeagueFixtureScheduleModal, type LeagueFixtureSchedulePatch } from './league-fixture-schedule-modal';
import { useAdminCanWrite } from '@/hooks/use-admin-can-write';
import { useTournamentPeriodSettings } from '@/hooks/use-tournament-period-settings';
import { LeagueNextActionCard } from './league-next-action-card';
import { describeLeaguePeriods, totalPeriodMinutes } from './league-period-defaults';
import { pickLeagueNextAction } from '@/lib/league-next-action';
import { leagueFixtureResultCell } from '@/lib/competition-status';
import { extractErrorMessage } from '@/lib/error-message';
import { josa } from '@/lib/korean';
import { expandWeeklyFixtureDates, WEEKDAY_OPTIONS } from '@/lib/league-fixture-dates';
import { DAY_MS, isoToKstDatetimeLocal, toKstDateString } from '@/lib/kst-calendar';
import { LeagueFixtureDatePicker } from './league-fixture-date-picker';
import { LeagueWeeksPlanField } from './league-weeks-plan-field';
import { resolveFixturePlan, type WeeksPlan } from '@/lib/league-round-robin-plan';
import { formatKstDateShort, formatKstTime, formatKstWeekday } from '@/lib/date-utils';
import {
  DEFAULT_LEAGUE_PLACE_CHOICE,
  isLeaguePlaceChoiceIncomplete,
  LeagueFixturePlaceField,
  leaguePlacePayload,
  type LeaguePlaceChoice,
} from './league-fixture-place-field';
import { PLACE_NAME_MAX_LENGTH } from '@/lib/place';
import { LeagueMobileScheduleBoard } from './league-mobile-schedule-board';
import { BracketCanvasResponsive } from '@/components/admin/bracket-canvas/bracket-canvas-responsive';
import type { RegistrationsLoadState } from '@/components/admin/bracket-canvas/bracket-team-tray';
import { LeagueScheduleBoard } from '@/components/admin/bracket-canvas/league-schedule-board';
import { SegmentedTabs } from '@/components/v1-ui/segmented-tabs';
import { useV1ApplyLeagueTemplate } from '@/hooks/use-v1-bracket-canvas';
import { LeagueTemplateDialog } from './league-template-dialog';
import { buildLeagueMobileRounds, candidatesFromLeagueTeams } from '@/lib/bracket-canvas-mobile-model';
import { buildLeagueBoard, type LeagueBoardColumn } from '@/lib/league-board-model';
import {
  LEAGUE_FIXTURE_CANCEL_HINT,
  LEAGUE_FIXTURE_DELETE_HINT,
  leagueFixtureDeleteBlockedReason,
} from '@/lib/league-fixture-delete';
import {
  computeDailyPlan,
  dayOffsetLabel,
  MAX_GAMES_PER_DAY,
  previewTimingGroups,
  previewWeekCount,
  suggestGamesPerDay,
  type DailyPlan,
} from './league-fixture-timing.view-model';
import type {
  V1GenerateLeagueFixturesPayload,
  V1LeagueFixture,
  V1PreviewLeagueFixture,
  V1PreviewLeagueFixturesResult,
} from '@/types/league-match';

function consoleHref(leagueId: string, teamMatchId: string): string {
  return `/admin/live/${encodeURIComponent(leagueId)}/fixtures/${encodeURIComponent(teamMatchId)}/operate`;
}

/** 양쪽 팀이 모두 정해진 경기만 콘솔·결과·몰수 대상이다. 자리만 있고 팀이 빈 경기는 아직 치를 수 없다. */
function hasBothTeams(fixture: V1LeagueFixture): boolean {
  return fixture.homeTeamId !== null && fixture.awayTeamId !== null;
}

/**
 * 서버가 대진 취소·팀 제외·재생성을 409 LEAGUE_FIXTURE_GAME_IN_PROGRESS 로 막는 조건과 같다 —
 * 아직 취소되지 않은 대진의 경기가 뛰는 중이다. 화면은 같은 조건에서 버튼을 미리 막고 이유를 적는다.
 */
function isFixtureGameInProgress(fixture: V1LeagueFixture): boolean {
  return fixture.status !== 'cancelled' && (fixture.gameState === 'LIVE' || fixture.gameState === 'PAUSED');
}

/**
 * 서버가 팀 바꾸기(FIXTURE_HAS_RESULT)와 템플릿 교체를 막는 조건 — 경기가 시작됐거나
 * 확정(또는 무효) 결과가 있다. 경기 삭제 가능 여부는 `leagueFixtureDeleteBlockedReason` 이 정한다.
 */
function fixtureHasStartedOrResult(fixture: V1LeagueFixture): boolean {
  // 무효 처리된 결과도 서버에서는 확정 리비전 포인터가 남아 있어 같은 취급이다.
  return (
    (fixture.gameState !== null && fixture.gameState !== undefined && fixture.gameState !== 'SCHEDULED') ||
    fixture.resultStage === 'official' ||
    fixture.resultStage === 'voided'
  );
}

function manualFixtureHint(canAdd: boolean, leagueEnded: boolean): string {
  if (leagueEnded) return '끝난 리그에는 경기를 추가할 수 없어요. 먼저 위 ‘상태 변경’에서 진행 중으로 바꿔 주세요.';
  return canAdd
    ? '한 주의 경기를 한 번에 넣거나, 우천 순연·대체 경기를 넣을 때 써요. 주차 칸의 ‘이 주에 경기 추가’는 그 주 날짜로 열려요.'
    : '참가팀이 2팀 이상이어야 경기를 추가할 수 있어요.';
}

// 미리보기·생성(재생성) 버튼은 한 묶음 — 좁은 폭에선 한 줄을 나눠 쓰고, 넓은 폭에선 내용 폭으로 모인다.
const ACTION_ROW_CLASS = 'col-span-full flex gap-2';

const inputClass =
  'h-[44px] rounded-xl border border-[var(--border-strong)] bg-[var(--card-surface)] px-3 text-sm text-[var(--text-strong)] focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20';

export type LeagueFixturesView = 'board' | 'list';

export default function LeagueMatchFixturesClient({
  leagueId,
  initialView = 'board',
}: {
  leagueId: string;
  initialView?: LeagueFixturesView;
}) {
  const { data: series, isPending, isError, error, refetch } = useV1AdminLeagueMatch(leagueId);
  const generateFixtures = useV1GenerateLeagueFixtures(leagueId);
  const updateFixture = useV1UpdateLeagueFixture(leagueId);
  const cancelFixture = useV1CancelLeagueFixture(leagueId);
  const regenerateFixtures = useV1RegenerateLeagueFixtures(leagueId);
  const { data: teamsData, isError: teamsIsError, error: teamsError, refetch: refetchTeams } = useV1AdminLeagueTeams(leagueId);
  const canWrite = useAdminCanWrite();
  const applyTemplate = useV1ApplyLeagueTemplate(leagueId);
  const [view, setView] = useState<LeagueFixturesView>(initialView);
  const [templateOpen, setTemplateOpen] = useState(false);
  const [focusFixtureId, setFocusFixtureId] = useState<string | null>(null);
  // 모바일 보드는 포커스한 경기의 시트를 바로 연다 — 자리에 팀을 넣어야 하는 템플릿 직후에만 쓴다. 수동 추가는 팀이 정해진 경기라 점수 시트가 튀어나오면 연달아 추가하는 흐름이 끊긴다.
  const [mobileFocusFixtureId, setMobileFocusFixtureId] = useState<string | null>(null);
  // 모바일 팀 고르기의 후보는 참가팀 목록(teamsData)에서 오므로 로드 상태도 같은 조회를 따른다.
  const registrationsState: RegistrationsLoadState = {
    status: teamsData !== undefined ? 'success' : teamsIsError ? 'error' : 'pending',
    truncated: false,
    refetchFailed: teamsIsError && teamsData !== undefined,
    error: teamsError,
    onRetry: () => void refetchTeams(),
  };
  const [unscheduled, setUnscheduled] = useState(false);
  const visible = useMemo(() => {
    const rows = series?.fixtures ?? [];
    return unscheduled ? rows.filter(row => !row.startAt || Number.isNaN(Date.parse(row.startAt))) : rows;
  }, [series, unscheduled]);
  const [voidTarget, setVoidTarget] = useState<V1LeagueFixture | null>(null);
  const [firstId, setFirstId] = useState('');
  const swap = useSwapLeaguePair(leagueId);
  const sides = useV1SwapLeagueFixtureSides(leagueId);
  const mobileRounds = useMemo(
    () =>
      series
        ? buildLeagueMobileRounds({
            fixtures: visible,
            slots: series.slots ?? [],
            teamNameById: new Map((teamsData?.teams ?? []).map((team) => [team.teamId, team.name])),
          })
        : [],
    [series, teamsData, visible],
  );
  const mobileCandidates = useMemo(() => candidatesFromLeagueTeams(teamsData?.teams ?? []), [teamsData]);
  // 주차 칸·모바일 주차 머리의 요약과 '이 주에 경기 추가'가 쓰는 주차 칸. 보드와 같은 모델이다.
  const boardWeeks = useMemo(
    () =>
      series
        ? buildLeagueBoard({
            fixtures: visible,
            slots: series.slots ?? [],
            teamNameById: new Map((teamsData?.teams ?? []).map((team) => [team.teamId, team.name])),
          }).columns
        : [],
    [series, teamsData, visible],
  );
  const createManualFixtures = useV1CreateManualLeagueFixtures(leagueId);
  // 경기 추가 창을 어느 날짜·시각으로 열었는지. null 이면 닫혀 있다.
  const [addFixtureTarget, setAddFixtureTarget] = useState<{ date: string; time: string; weekLabel: string | null } | null>(null);
  const recordForfeit = useV1RecordLeagueForfeit(leagueId);
  const { toasts, showToast } = useAdminToast();
  const notifyResult = useLeagueResultToast(leagueId, showToast);
  const resetFixtures = useV1ResetLeagueFixtures(leagueId);
  const { confirm, ConfirmModal: confirmModal } = useConfirm();
  // 대진이 이미 있을 때의 "대진 관리"(재생성) 접이식. 거의 안 쓰는 파괴적 조작이라 기본은 접혀 있다.
  const [manageOpen, setManageOpen] = useState(false);

  // 그룹 B 감사 결함 1: 개설 후 참가팀 추가·제거.
  const addTeam = useV1AddLeagueTeam(leagueId);
  const removeTeam = useV1RemoveLeagueTeam(leagueId);
  const [teamPickerValue, setTeamPickerValue] = useState<EntityPickerItem | null>(null);
  const [teamSearch, setTeamSearch] = useState('');
  const trimmedTeamSearch = teamSearch.trim();
  // series?.sportId — 이 리그와 같은 종목 팀만 후보로 보여준다(생성 폼과 동일 규칙,
  // create()의 "리그 종목과 일치하는 활성 팀만" 규칙을 화면에서도 미리 좁힌다).
  const addTeamCandidatesQuery = useV1Teams(
    trimmedTeamSearch
      ? { query: trimmedTeamSearch, limit: 20 }
      : series?.sportId
        ? { sportId: series.sportId, limit: 20 }
        : { limit: 20 },
  );
  const existingTeamIds = new Set((teamsData?.teams ?? []).map((team) => team.teamId));
  const addTeamCandidates: EntityPickerItem[] = (addTeamCandidatesQuery.data?.items ?? [])
    .filter((team) => !existingTeamIds.has(team.id))
    .map((team) => ({ id: team.id, label: team.name, description: `${team.sportName} · ${team.regionName}` }));

  // 그룹 B 감사 결함 3: 최초 대진 생성/재생성 미리보기(dry-run). generate/regenerate 두
  // 폼이 같은 상태(weeksCount/dayOfWeek/time/placeChoice)를 공유하므로 미리보기 결과도
  // 하나만 두고 어느 폼에서 눌렀는지는 결과 패널을 각 폼 바로 아래 두는 것으로 구분한다.
  const previewFixtures = useV1PreviewLeagueFixtures(leagueId);
  const [previewResult, setPreviewResult] = useState<V1PreviewLeagueFixturesResult | null>(null);

  // 몰수패 처리 모달(R11) — 어느 대진을 처리 중인지만 들고, 팀 이름은 모달이 열릴 때만
  // useV1AdminTeam으로 조회한다(표 전체에 대해 팀마다 조회하지 않는다 — N+1 방지).
  const [forfeitFixture, setForfeitFixture] = useState<V1LeagueFixture | null>(null);
  const forfeitHostTeam = useV1AdminTeam(forfeitFixture?.homeTeamId ?? '');
  const forfeitAwayTeam = useV1AdminTeam(forfeitFixture?.awayTeamId ?? '');
  // 기본은 리그를 만들 때 정한 총 경기 수, 없으면 팀 수로 계산한 단일 라운드로빈(F40) — 옛 고정값 7은
  // 2팀 리그에 같은 대진 7번을 만들었다.
  // 상세가 오기 전에도 훅 순서가 같아야 해서 고른 값만 상태로 들고, 기본값은 상세에서 파생한다.
  const [weeksPlanChoice, setWeeksPlan] = useState<WeeksPlan | null>(null);
  const weeksPlan: WeeksPlan =
    weeksPlanChoice ?? (series?.plannedFixtureCount ? { kind: 'fixtures', count: series.plannedFixtureCount } : { kind: 'single' });
  const timeHintId = useId();
  const [dayOfWeek, setDayOfWeek] = useState<number | ''>('');
  // **날짜 목록이 정본이다.** 요일은 그것을 채우는 편의일 뿐 — 서버는 요일을 모른다.
  const [selectedDates, setSelectedDates] = useState<string[]>([]);
  const [time, setTime] = useState('18:00');
  const [placeChoice, setPlaceChoice] = useState<LeaguePlaceChoice>(DEFAULT_LEAGUE_PLACE_CHOICE);
  // 대진 timing(2026-08-25 사용자 확정: C안 시간창 역산 + B안 계산기·타임라인). 기존 필드처럼
  // 생성·재생성 두 폼이 같은 상태를 공유한다. ''=미입력 — 셋 다 비어 있으면 timing을 아예 안 보내
  // 같은 주차 동시 시각으로 만든다. 경기 시간만 비우면 서버가 경기 설정의 정규 시간(전·후반 합계,
  // 단판이면 그 길이)으로 채운다. 종료 시각은 서버로 가지 않고 하루 경기 수 역산 제안에만 쓴다.
  const [endTime, setEndTime] = useState('');
  const [gameDurationMinutes, setGameDurationMinutes] = useState('');
  // The league's own period settings prefill the duration field. An untouched prefill is not sent:
  // the server resolves the same value, and sending it would switch the fixtures to timed scheduling.
  const [durationTouched, setDurationTouched] = useState(false);
  const periodSettings = useTournamentPeriodSettings(leagueId).data;
  const periodDefaultMinutes = totalPeriodMinutes(periodSettings);
  const periodDefaultHint = describeLeaguePeriods(periodSettings);
  useEffect(() => {
    if (!durationTouched && periodDefaultMinutes !== null) setGameDurationMinutes(String(periodDefaultMinutes));
  }, [durationTouched, periodDefaultMinutes]);
  const handleGameDurationChange = (value: string) => {
    setDurationTouched(true);
    setGameDurationMinutes(value);
  };
  const [breakMinutes, setBreakMinutes] = useState('');
  const [gamesPerDay, setGamesPerDay] = useState('');
  // R12: 취소 확인 대상 대진. null이면 모달을 닫는다.
  const [cancelTarget, setCancelTarget] = useState<V1LeagueFixture | null>(null);
  // 삭제 확인 대상 대진. 취소와 같은 사유 모달을 쓴다.
  const [deleteTarget, setDeleteTarget] = useState<V1LeagueFixture | null>(null);
  const deleteFixture = useV1DeleteLeagueFixture(leagueId);
  // 그룹 B 감사 결함 3: 참가팀 제외 확인 대상. null이면 모달을 닫는다.
  const [removeTarget, setRemoveTarget] = useState<{ teamId: string; teamName: string } | null>(null);
  // R13: 대진 재생성 확인 모달 열림 상태.
  const [regenerateModalOpen, setRegenerateModalOpen] = useState(false);
  // 감사 결함 1: 대진 표의 title은 자동 생성이라 리그 전체가 "N주차"로 똑같이 보인다 —
  // 어느 팀 경기인지는 표에 별도로 없는 teamId를 이름으로 바꿔야 알 수 있다. 행마다
  // useV1AdminTeam을 부르면 훅 규칙 위반 + N+1이라, 리그 참가팀 목록(이미 재생성 카드에
  // 쓰고 있는 teamsData)으로 id -> name 맵을 한 번만 만들어 표 렌더에서 조회한다.
  const teamNameById = new Map((teamsData?.teams ?? []).map((team) => [team.teamId, team.name]));
  // 수동 대진은 홈·어웨이 **둘 다** 골라야 만들 수 있다. 로딩 중(`teamsData === undefined`)도
  // 같은 취급이다 — 그때 열면 피커가 비어 있어 운영자는 "팀이 없는 리그" 로 오해한다.
  const canAddManualFixture = (teamsData?.teams.length ?? 0) >= 2;
  // 대진 표 행의 ⋯ 시트와 일정 수정 모달이 각각 어느 대진을 대상으로 하는지. 표는 읽기 전용이다.
  const [menuFixture, setMenuFixture] = useState<V1LeagueFixture | null>(null);
  const [scheduleFixture, setScheduleFixture] = useState<V1LeagueFixture | null>(null);

  if (isPending) {
    return (
      <div className="animate-pulse">
        <div className="mb-4 h-4 bg-[var(--surface-soft)] rounded-lg w-24" />
        <div className="h-7 bg-[var(--surface-soft)] rounded-lg w-64 mb-2" />
        <div className="h-4 bg-[var(--surface-soft)] rounded-lg w-48 mb-6" />
        <AdminTableSkeleton cols={4} />
      </div>
    );
  }

  if (isError || !series) {
    return (
      <div className="bg-[var(--card-surface)] rounded-2xl border border-[var(--border)] py-10 px-4 flex flex-col items-center gap-3 text-center">
        <p className="text-sm text-[var(--red700)] font-medium">
          {extractErrorMessage(error, '리그 정보를 불러오지 못했어요.')}
        </p>
        <button
          type="button"
          onClick={() => void refetch()}
          className="text-sm text-[var(--blue700)] hover:bg-[var(--blue50)] underline underline-offset-2 min-h-[44px] px-3 rounded transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
        >
          다시 시도하기
        </button>
      </div>
    );
  }

  // 서버는 끝난 리그의 경기 추가·재생성을 409 LEAGUE_ENDED 로 막는다 — 폼을 다 채운 뒤가 아니라 버튼에서 먼저 알린다.
  const leagueEnded = series.state === 'completed';

  // generate/regenerate/preview 세 호출이 전부 같은 폼 상태(weeksCount/dayOfWeek/time/
  // placeChoice)에서 같은 모양의 body를 만든다 — 세 곳에서 조립 규칙이 갈리면(예: 트림 여부)
  // "미리보기는 통과했는데 실제 생성은 다르게 실패"가 생긴다.
  // 서버 DTO가 @IsInt라 '15.5'·'1e2' 같은 값은 400으로 튕긴다 — 정수 문자열만 값으로
  // 인정하고, "비어 있지 않은데 정수가 아님"은 제출 전에 별도로 걸러 안내한다.
  const parseOptionalInt = (value: string): number | null => {
    const trimmed = value.trim();
    return /^\d+$/.test(trimmed) ? Number(trimmed) : null;
  };
  const isInvalidIntInput = (value: string) => value.trim() !== '' && !/^\d+$/.test(value.trim());
  const hasInvalidTimingInput = [gameDurationMinutes, breakMinutes, gamesPerDay].some(isInvalidIntInput);
  const durationValue = parseOptionalInt(gameDurationMinutes);
  const breakValue = parseOptionalInt(breakMinutes);
  const gamesPerDayValue = parseOptionalInt(gamesPerDay);
  const teamCount = series.teamIds.length;
  const gamesPerRound = Math.floor(teamCount / 2);
  // 라운드 수는 서버에 `weeksCount` 로, 필요한 경기 날짜 수(days)는 날짜 고르기·요일 채우기에 쓴다.
  const fixturePlan = resolveFixturePlan(weeksPlan, teamCount, gamesPerDayValue);

  // C안: 시간창(시작~종료)과 경기 시간이 다 있으면 하루 경기 수를 역산해 제안한다.
  // 정수가 아닌 입력이 하나라도 있으면 제안·계산 카드를 아예 숨긴다 — ?? 폴백(휴식 0·한 라운드)으로
  // 계산하면 사용자가 입력한 값과 다른 결과를 "정상 계산"처럼 보여주게 된다.
  const timingSuggestion =
    !hasInvalidTimingInput && dayOfWeek !== '' && time.trim() !== '' && endTime.trim() !== '' && durationValue !== null
      ? suggestGamesPerDay({
          startTime: time,
          endTime,
          gameDurationMinutes: durationValue,
          breakMinutes: breakValue ?? 0,
        })
      : null;
  // teamCount < 2면 제안이 null인 원인이 시간창이 아니라 참가팀 부족이다 — 그때 이 경고를
  // 띄우면 운영자가 엉뚱한 원인(시간창)을 고치게 된다. 팀 부족은 생성 시도 시 서버 422
  // 메시지('리그에 등록된 팀이 2개 미만이에요')가 정확한 원인을 알려준다.
  const showTimingNoFit =
    !hasInvalidTimingInput && teamCount >= 2 &&
    dayOfWeek !== '' && time.trim() !== '' && endTime.trim() !== '' && durationValue !== null && timingSuggestion === null;
  // B안: 현재 폼 값 그대로의 "하루 운영 계산" — 하루 경기 수를 안 채웠으면 서버 기본값(한 라운드)으로 보여준다.
  const dailyPlan =
    !hasInvalidTimingInput && durationValue !== null
      ? computeDailyPlan({
          gameDurationMinutes: durationValue,
          breakMinutes: breakValue ?? 0,
          gamesPerDay: gamesPerDayValue ?? gamesPerRound,
          startTime: dayOfWeek !== '' && time.trim() !== '' ? time : undefined,
        })
      : null;

  // **요일을 날짜 목록으로 전개해서 보낸다.** 서버는 요일을 모른다(Task 164 BE-2) —
  // `schedule` 은 `{ dates, time }` 이고, 요일로 고르는 편의는 화면이 제공한다.
  // 전개 규칙(기준일 = max(리그 시작일, 오늘) · 정확히 weeksCount 개 · 첫 날의 시각이
  // 이미 지났으면 한 주 밀어냄)은 `lib/league-fixture-dates.ts` 가 소유하고 그 테스트가 지킨다.
  //
  // **시작일이 없으면 대진 조작 자체를 잠근다.** 전개 함수는 시작일이 필수라 던지는데,
  // 그걸 오늘로 떨어뜨려 넘기면 다음 달 시작 리그가 이번 주부터 경기를 갖는 **조용히 틀린
  // 대진**이 실제로 생성된다(서버는 과거만 거부한다). 응답에 이 필드가 없는 건 서버가
  // 구버전일 때뿐이므로, 만들지 못하게 막고 새로고침을 안내하는 쪽이 맞다. 표·참가팀·취소는
  // 그대로 쓸 수 있다 — 잠그는 건 생성·미리보기·재생성 세 버튼뿐이다.
  const matchupLabelOf = (fixture: V1LeagueFixture) => leagueFixtureMatchupLabel(fixture, teamNameById);
  // 행 버튼의 접근 가능한 이름. 같은 주차·같은 두 팀이 두 번 붙으면 제목·매치업이 겹치므로 일시까지 넣는다.
  const fixtureNameOf = (fixture: V1LeagueFixture) =>
    `${matchupLabelOf(fixture)} ${formatKstDateShort(fixture.startAt)} ${formatKstTime(fixture.startAt)}`;
  const nextAction = pickLeagueNextAction(series.fixtures);
  const inProgressFixtures = series.fixtures.filter(isFixtureGameInProgress);
  const teamIdsWithGameInProgress = new Set(
    inProgressFixtures.flatMap((fixture) => [fixture.homeTeamId, fixture.awayTeamId]).filter((id): id is string => id !== null),
  );

  /**
   * 행의 ⋯ 시트 항목. 일정 수정·몰수패·취소는 표에서 물러나 여기 모였다. 결과 항목은 **결과가 있는
   * 경기에만** 둔다(F55) — 안 치른 경기에 "결과 정정"을 두면 빈 화면으로 가는 헛걸음이다. 확정된 경기는
   * 정정 화면, 확정 전(제출·초안·정정 요청·무효)은 결과 검토 화면으로 간다.
   */
  const rowActions = (row: V1LeagueFixture): ActionSheetAction[] => {
    const actions: ActionSheetAction[] = [
      {
        key: 'schedule',
        label: '경기 수정',
        description: '팀·경기 이름·일시·구장을 바꿔요',
        onSelect: () => {
          setMenuFixture(null);
          setScheduleFixture(row);
        },
      },
    ];
    const stage = row.resultStage ?? 'not_entered';
    if (hasBothTeams(row) && stage !== 'not_entered') {
      const officialStage = stage === 'official';
      actions.push({
        key: 'result',
        label: officialStage ? '결과 정정' : '결과 검토',
        description: officialStage ? '확정된 결과를 고쳐요' : '제출된 결과를 확인하고 확정해요',
        href: officialStage
          ? `/admin/live/${encodeURIComponent(leagueId)}/records/corrections?fixtureId=${encodeURIComponent(row.teamMatchId)}`
          : `/admin/live/${encodeURIComponent(leagueId)}/result-review?fixtureId=${encodeURIComponent(row.teamMatchId)}`,
      });
    }
    if (canWrite && !leagueEnded && row.status !== 'cancelled' && (row.game?.latestRevision?.state === 'OFFICIAL' || row.game?.latestRevision?.state === 'VOID')) {
      actions.push({
        key: 'void', label: row.game.latestRevision.state === 'VOID' ? '시작 전으로 복구' : '결과 무효',
        destructive: true, onSelect: () => { setMenuFixture(null); setVoidTarget(row); },
      });
    }
    // R11(C-6): 상대팀이 확정된(matched) 대진만 몰수 처리 대상이다.
    if (row.status === 'matched' && hasBothTeams(row)) {
      actions.push({
        key: 'forfeit',
        label: '몰수패 처리',
        description: '불참한 팀과 사유를 남기고 결과를 확정해요',
        destructive: true,
        onSelect: () => {
          setMenuFixture(null);
          setForfeitFixture(row);
        },
      });
    }
    const gameInProgress = isFixtureGameInProgress(row);
    actions.push({
      key: 'cancel',
      label: '대진 취소',
      description: LEAGUE_FIXTURE_CANCEL_HINT,
      destructive: true,
      disabled: gameInProgress,
      disabledReason: gameInProgress ? '경기가 진행 중이에요. 콘솔의 ‘몰수·중단으로 종료’로 먼저 끝내 주세요' : null,
      onSelect: () => {
        setMenuFixture(null);
        setCancelTarget(row);
      },
    });
    // 삭제 = 취소 + 대진표에서 숨김. 시작했거나 결과가 있는 경기는 먼저 취소해야 한다(서버와 같은 규칙).
    const deleteBlockedReason = leagueFixtureDeleteBlockedReason({
      cancelled: row.status === 'cancelled',
      gameState: row.gameState,
      hasResult: row.resultStage === 'official' || row.resultStage === 'voided' || row.game?.latestRevision != null,
    });
    actions.push({
      key: 'delete',
      label: '경기 삭제',
      description: LEAGUE_FIXTURE_DELETE_HINT,
      destructive: true,
      disabled: deleteBlockedReason !== null,
      disabledReason: deleteBlockedReason,
      onSelect: () => {
        setMenuFixture(null);
        setDeleteTarget(row);
      },
    });
    return actions;
  };

  const leagueStartsOnAt = series.startsOn === undefined ? null : new Date(series.startsOn);
  const hasLeagueStartsOn = leagueStartsOnAt !== null && !Number.isNaN(leagueStartsOnAt.getTime());

  // **날짜는 렌더가 아니라 보내는 순간에 계산한다.** 렌더 시점 값을 들고 있으면 운영자가
  // 화면을 열어 둔 채 시각이 지났을 때(예: 금 17:59 에 열어 두고 18:05 에 누름) 이미 지난
  // 날짜를 보내 서버가 422 `LEAGUE_SCHEDULE_DATE_PAST` 로 거부한다 — 운영자는 값을 아무것도
  // 바꾸지 않았는데 갑자기 실패한다. `buildFixtureFormPayload` 는 생성·재생성·미리보기
  // 세 호출이 공유하므로 여기 한 곳만 옮기면 셋 다 클릭 시점 값을 쓴다.
  const buildFixtureFormPayload = (): V1GenerateLeagueFixturesPayload => {
    // **고른 날짜가 있으면 그것을 보낸다.** 달력이 정본이고, 요일 전개는 그 목록을 채우는
    // 수단이다. 둘 다 있을 때 요일을 다시 전개하면 운영자가 지운 날짜가 되살아난다.
    const dates =
      selectedDates.length > 0
        ? selectedDates
        : !hasLeagueStartsOn || dayOfWeek === '' || time.trim() === ''
          ? []
          : expandWeeklyFixtureDates({
              startsOn: series.startsOn,
              dayOfWeek,
              time,
              weeksCount: fixturePlan.days,
              now: new Date(),
            });
    return {
      weeksCount: fixturePlan.rounds,
      // 마지막 라운드를 다 쓰지 않을 때만 서버가 그 수에서 자른다.
      ...(fixturePlan.games < fixturePlan.rounds * gamesPerRound ? { fixtureCount: fixturePlan.games } : {}),
      // **시각이 비면 `schedule` 을 싣지 않는다.** 요일 경로는 위에서 `time` 이 비면
      // `dates` 를 빈 배열로 만들어 자연히 빠졌는데, 달력 경로는 `dates` 가 채워져 있어
      // **빈 `time` 이 그대로 나갔다** — 서버가 `time은 HH:mm 형식이어야 해요` 로 거부한다.
      // 실을지 말지는 두 값이 **함께** 갖춰졌을 때만이다(서버 DTO 가 둘을 한 객체로 받는다).
      ...(dates.length === 0 || time.trim() === '' ? {} : { schedule: { dates, time: time.trim() } }),
      ...leaguePlacePayload(placeChoice),
      ...((!durationTouched || durationValue === null) && breakValue === null && gamesPerDayValue === null
        ? {}
        : {
            timing: {
              ...(!durationTouched || durationValue === null ? {} : { gameDurationMinutes: durationValue }),
              ...(breakValue === null ? {} : { breakMinutes: breakValue }),
              ...(gamesPerDayValue === null ? {} : { gamesPerDay: gamesPerDayValue }),
            },
          }),
    };
  };

  // 정수가 아닌 입력은 제출 전에 차단한다(parseOptionalInt가 null로 만들면 timing이 조용히
  // 누락돼 더 나쁘다). 경기 시간을 비운 채 휴식·하루 경기 수만 채우는 건 정상 — 서버가 기본값을 쓴다.
  const validateTimingInputs = (): boolean => {
    if (isLeaguePlaceChoiceIncomplete(placeChoice)) {
      showToast('다른 장소를 골라 주세요. 기본 장소를 쓰려면 \'기본 장소 사용\'을 선택해 주세요.', 'error');
      return false;
    }
    if (hasInvalidTimingInput) {
      showToast('경기 시간·휴식·하루 경기 수는 정수로만 입력할 수 있어요.', 'error');
      return false;
    }
    // 서버 DTO 범위(@Min/@Max)와 동일한 상한을 제출 전에 안내한다 — number input의
    // min/max 속성은 직접 타이핑을 막지 못한다.
    const inRange = (value: number | null, min: number, max: number) => value === null || (value >= min && value <= max);
    if (!inRange(durationValue, 5, 240) || !inRange(breakValue, 0, 120) || !inRange(gamesPerDayValue, 1, MAX_GAMES_PER_DAY)) {
      showToast(`경기 시간은 5~240분, 휴식은 0~120분, 하루 경기 수는 1~${MAX_GAMES_PER_DAY} 사이로 입력해주세요.`, 'error');
      return false;
    }
    return true;
  };

  // 감사 결함 2: 서버가 응답에 실어 준 경고(현재는 ODD_TEAM_COUNT_BYE 하나)를 성공 메시지에
  // 이어 붙인다 — AdminToast는 success/error 두 톤뿐이라 별도 토스트를 추가로 띄우지 않고,
  // code는 화면이 몰라도 message만으로 안내할 수 있게 서버가 문구까지 준다.
  const appendFixtureWarnings = (message: string, warnings: Array<{ code: string; message: string }>) =>
    warnings.length === 0 ? message : `${message} ${warnings.map((w) => w.message).join(' ')}`;

  const onGenerate = async () => {
    // 요일은 골랐는데 time input(type="time")을 비워 지운 상태로 제출하면 서버가 형식
    // 오류로 400을 내려 사용자는 이유를 모른 채 막힌다 — 제출 전에 여기서 먼저 알려준다.
    if (selectedDates.length > 0 && time.trim() === '') {
      showToast('날짜를 골랐으면 시각도 입력해 주세요.', 'error');
      return false;
    }
    if (dayOfWeek !== '' && time.trim() === '') {
      showToast('요일을 골랐으면 시각도 입력해 주세요.', 'error');
      return;
    }
    if (!validateTimingInputs()) return;
    // 만든 대진은 삭제할 수 없다(경기에 게임·감사 기록이 바로 붙는다). 바로잡으려면 취소하고 다시
    // 만들어야 하므로, 잘못 눌러도 되돌릴 수 있는 척하지 않고 미리 알린다.
    const ok = await confirm({
      title: '라운드로빈 대진을 만들까요?',
      message: '주차·요일·시각을 한 번 더 확인해 주세요. 만든 경기는 나중에 하나씩 고치거나 지울 수 있어요.',
      confirmLabel: '대진 만들기',
    });
    if (!ok) return;
    try {
      const result = await generateFixtures.mutateAsync(buildFixtureFormPayload());
      showToast(appendFixtureWarnings(`대진 ${result.createdCount}경기를 만들었어요.`, result.warnings), 'success');
      setPreviewResult(null);
    } catch (error) {
      showToast(extractErrorMessage(error, '대진을 만들지 못했어요.'), 'error');
    }
  };

  // 감사 결함 3: 최초 생성·재생성 공용 미리보기. DB를 바꾸지 않으므로 실패해도 폼 상태는
  // 그대로 둔다 — generateFixtures가 던지는 것과 같은 검증 오류를 미리 보여주는 것도
  // 미리보기의 역할이라, 여기서도 같은 방식으로 토스트한다.
  const onPreview = async () => {
    if (selectedDates.length > 0 && time.trim() === '') {
      showToast('날짜를 골랐으면 시각도 입력해 주세요.', 'error');
      return false;
    }
    if (dayOfWeek !== '' && time.trim() === '') {
      showToast('요일을 골랐으면 시각도 입력해 주세요.', 'error');
      return;
    }
    if (!validateTimingInputs()) return;
    try {
      const result = await previewFixtures.mutateAsync(buildFixtureFormPayload());
      setPreviewResult(result);
    } catch (error) {
      setPreviewResult(null);
      showToast(extractErrorMessage(error, '미리보기를 만들지 못했어요.'), 'error');
    }
  };

  // 그룹 B 감사 결함 2: 공식 결과가 확정된 대진이 하나라도 있으면 서버는 재생성을
  // 409 LEAGUE_FIXTURES_HAVE_OFFICIAL_RESULTS로 영구 거부한다(regenerateFixtures) — 그런
  // 리그에 팀을 추가하고도 "재생성을 눌러 주세요"라고 안내하면 운영자는 실행 불가능한
  // 액션으로 안내받는다. 서버 응답(hasExistingFixtures)이 아니라 이미 화면이 들고 있는
  // series.fixtures의 resultStage로 직접 판정한다 — detail()이 대진마다 resultStage를
  // 내려주므로 별도 조회 없이 "재생성 가능한가"를 정확히 알 수 있다.
  const leagueHasOfficialResult = series.fixtures.some((fixture) => fixture.resultStage === 'official');
  // 서버는 자리 방식 리그의 기존 「재생성」을 409 LEAGUE_SLOT_FIXTURES_USE_TEMPLATE 로 막는다 — 누르면 실패할 버튼을 미리 잠근다.
  const hasSlotFixtures = (series.slots?.length ?? 0) > 0;

  // 그룹 B 감사 결함 1: 참가팀 추가. EntityPicker의 onChange가 넘기는 item이 null이면
  // (검색 초기화 등) 아무것도 하지 않는다.
  const onAddTeam = (item: EntityPickerItem | null) => {
    if (item === null) return;
    addTeam.mutate(
      { teamId: item.id },
      {
        onSuccess: (result) => {
          setTeamPickerValue(null);
          setTeamSearch('');
          showToast(
            !result.hasExistingFixtures
              ? `${josa(item.label, ['을', '를'])} 추가했어요.`
              : leagueHasOfficialResult
                ? `${josa(item.label, ['을', '를'])} 추가했어요. 다만 이 리그는 이미 확정된 결과가 있어 대진 재생성이 불가능해요 — 이 팀은 순위표에만 표시돼요.`
                : `${josa(item.label, ['을', '를'])} 추가했어요. 대진에 반영하려면 표 아래 "대진 관리"에서 "대진 재생성"을 눌러 주세요.`,
            'success',
          );
        },
        onError: (error) => showToast(extractErrorMessage(error, '팀을 추가하지 못했어요.'), 'error'),
      },
    );
  };

  // 그룹 B 감사 결함 1: 참가팀 제거. 공식 결과가 확정된 대진이 낀 팀은 서버가 409로
  // 거부한다(checkLeagueTeamRemovalAllowed) — 여기서는 그 실패를 토스트로만 알린다.
  // 그룹 B 감사 결함 3: 실제 제거는 확인 모달(onConfirmRemoveTeam)에서만 실행한다 —
  // 이전에는 칩의 X 버튼이 확인 없이 곧바로 이 mutate를 호출해, 옆 팀을 잘못 눌러도
  // 즉시 실제 대진이 취소됐다.
  const onConfirmRemoveTeam = () => {
    if (!removeTarget) return;
    const { teamId, teamName } = removeTarget;
    removeTeam.mutate(teamId, {
      onSuccess: (result) => {
        setRemoveTarget(null);
        showToast(
          result.cancelledFixtureCount > 0
            ? `${josa(teamName, ['을', '를'])} 제외했어요. 관련 대진 ${result.cancelledFixtureCount}경기도 함께 취소됐어요.`
            : `${josa(teamName, ['을', '를'])} 제외했어요.`,
          'success',
        );
      },
      onError: (error) => showToast(extractErrorMessage(error, '팀을 제외하지 못했어요.'), 'error'),
    });
  };

  const onConfirmDelete = (reason: string) => {
    if (!deleteTarget) return;
    deleteFixture.mutate(
      { teamMatchId: deleteTarget.teamMatchId, body: { reason } },
      {
        onSuccess: (result) => {
          setDeleteTarget(null);
          showToast(result.leagueCompleted ? '경기를 삭제했어요. 남은 경기가 없어 리그가 종료 처리됐어요.' : '경기를 삭제했어요.', 'success');
        },
        onError: (error) => showToast(extractErrorMessage(error, '경기를 삭제하지 못했어요.'), 'error'),
      },
    );
  };

  // 경기 수정 모달의 저장. 실패는 모달 안에 남고(입력을 잃지 않는다) 성공하면 토스트로 알린다.
  const onScheduleSubmit = (fixture: V1LeagueFixture) => (patch: LeagueFixtureSchedulePatch) =>
    new Promise<void>((resolve, reject) => {
      updateFixture.mutate(
        { teamMatchId: fixture.teamMatchId, body: patch },
        {
          onSuccess: () => {
            showToast('경기를 저장했어요.', 'success');
            resolve();
          },
          onError: (error) => reject(error),
        },
      );
    });

  // R11(C-6): AdminReasonModal의 "상태" 선택을 "어느 팀이 불참했는지" 선택으로 재사용한다
  // (컴포넌트 재사용 원칙 — 새 모달을 만들지 않는다).
  const onForfeitSubmit = (noShowTeamId: string, reason: string) => {
    if (!forfeitFixture) return;
    recordForfeit.mutate(
      { teamMatchId: forfeitFixture.teamMatchId, body: { noShowTeamId, reason } },
      {
        onSuccess: (result) => {
          setForfeitFixture(null);
          // 감사 결함 2: alreadyProcessed=true라고 항상 성공은 아니다 — 서버는 이미 확정된
          // 몰수를 "다른 팀"으로 정정하려는 요청은 DB를 바꾸지 않고 requestMatchesStored:
          // false로 알려준다(league-lifecycle-rules.ts). 이걸 성공 토스트로 덮으면 운영자가
          // 정정이 반영됐다고 오인한다.
          if (result.alreadyProcessed && result.requestMatchesStored === false) {
            showToast('이미 다른 결과로 확정돼 있어 반영되지 않았어요. 되돌린 뒤 다시 처리해 주세요.', 'error');
            return;
          }
          showToast(
            result.alreadyProcessed ? '이미 몰수 처리된 대진이에요.' : '몰수패로 처리했어요.',
            'success',
          );
        },
        onError: (error) => showToast(extractErrorMessage(error, '몰수 처리에 실패했어요.'), 'error'),
      },
    );
  };


  // R12: 취소는 되돌릴 수 없는 조작이라 GateConfirmModal로 사유를 받은 뒤에만 실행한다.
  const onConfirmCancel = (reason: string) => {
    if (!cancelTarget) return;
    cancelFixture.mutate(
      { teamMatchId: cancelTarget.teamMatchId, body: { reason } },
      {
        onSuccess: (result) => {
          setCancelTarget(null);
          if (result.alreadyProcessed) {
            showToast('이미 취소된 대진이에요.', 'success');
            return;
          }
          // 감사 결함 3: 마지막 미확정 대진을 취소하면 리그가 그 자리에서 completed로
          // 자동 전이한다(leagueCompleted). 대진 하나만 취소한 줄 알았던 운영자가 리그
          // 종료라는 큰 부수효과를 놓치지 않도록 별도 문구로 알린다.
          showToast(
            result.leagueCompleted
              ? '대진을 취소했어요. 남은 대진이 없어 리그가 종료 처리됐어요.'
              : '대진을 취소했어요.',
            'success',
          );
        },
        onError: (error) => showToast(extractErrorMessage(error, '대진을 취소하지 못했어요.'), 'error'),
      },
    );
  };

  // R13: 재생성은 리그의 대진 전체를 교체하는 조작이라 typedChallenge로 이중 확인을 받는다.
  const onConfirmRegenerate = (reason: string) => {
    if (selectedDates.length > 0 && time.trim() === '') {
      showToast('날짜를 골랐으면 시각도 입력해 주세요.', 'error');
      return false;
    }
    if (dayOfWeek !== '' && time.trim() === '') {
      showToast('요일을 골랐으면 시각도 입력해 주세요.', 'error');
      return;
    }
    if (!validateTimingInputs()) return;
    regenerateFixtures.mutate(
      { ...buildFixtureFormPayload(), reason },
      {
        onSuccess: (result) => {
          setRegenerateModalOpen(false);
          setPreviewResult(null);
          showToast(
            appendFixtureWarnings(
              `기존 대진 ${result.cancelledCount}경기를 취소하고 새 대진 ${result.createdCount}경기를 만들었어요.`,
              result.warnings,
            ),
            'success',
          );
        },
        onError: (error) => showToast(extractErrorMessage(error, '대진을 다시 만들지 못했어요.'), 'error'),
      },
    );
  };

  // 경기 추가 창을 여는 두 길(2026-11-03 A안). 시각은 경기 시간(없으면 60분) 간격으로 이어 붙인다.
  const kickoffGapMinutes = periodDefaultMinutes ?? 60;
  // 주차 칸에서: 그 주의 마지막 경기일, 마지막 경기 다음 시각으로 연다 — 같은 날 경기를 이어 넣는 일이 가장 흔하다.
  const openAddFixtureForWeek = (column: LeagueBoardColumn) => {
    if (column.key === 'unscheduled') return openAddFixture();
    const last = isoToKstDatetimeLocal(column.nodes[column.nodes.length - 1].startAt);
    setAddFixtureTarget({ date: last.slice(0, 10), time: nextKickoffTime(last.slice(11, 16), kickoffGapMinutes), weekLabel: `${column.weekNumber}주차` });
  };
  // 주차 밖에서: 마지막 경기일 1주 뒤 그날 첫 경기 시각(다음 주차), 경기가 없으면 리그 시작일 10시로 연다.
  const openAddFixture = () => {
    const starts = series.fixtures.map((fixture) => isoToKstDatetimeLocal(fixture.startAt)).filter(Boolean).sort();
    const lastDay = starts.at(-1)?.slice(0, 10);
    if (lastDay === undefined) {
      setAddFixtureTarget({ date: toKstDateString(leagueStartsOnAt !== null && hasLeagueStartsOn ? leagueStartsOnAt : new Date()), time: '10:00', weekLabel: null });
      return;
    }
    const firstTimeThatDay = starts.find((start) => start.startsWith(lastDay))?.slice(11, 16) ?? '10:00';
    setAddFixtureTarget({ date: toKstDateString(new Date(Date.parse(`${lastDay}T00:00:00+09:00`) + 7 * DAY_MS)), time: firstTimeThatDay, weekLabel: null });
  };

  // 대진이 있든 없든 같은 자리(보드·목록 공통)에 둔다 — 한 경기씩 운영하는 리그는 이게 주 입구라 접이식 안에 숨기면 매번 찾아 들어가야 한다.
  const manualFixtureEntry = (
    <div className="mb-3 flex flex-wrap items-center gap-3">
      <button
        type="button"
        onClick={openAddFixture}
        // **팀을 못 고르는 모달을 열지 않는다.** 홈·어웨이를 골라야 하는데 참가팀이
        // 아직 안 왔거나(로딩) 2팀 미만이면, 열어 봐야 빈 피커 두 개만 보이고 저장은
        // 항상 막힌다 — 빈 약속이다. 그 상태를 버튼 옆에서 먼저 말한다.
        disabled={!canAddManualFixture || leagueEnded}
        className="min-h-[44px] rounded-xl border border-[var(--border)] px-4 text-sm font-semibold text-[var(--text-strong)] disabled:opacity-50"
      >
        경기 추가
      </button>
      <span className="text-xs text-[var(--text-muted)]">
        {manualFixtureHint(canAddManualFixture, leagueEnded)}
      </span>
    </div>
  );

  const allFixturesUnstarted =
    series.fixtures.length > 0 &&
    !series.fixtures.some(
      (fixture) =>
        fixture.status !== 'cancelled' &&
        (fixtureHasStartedOrResult(fixture) ||
          fixture.game?.latestRevision != null ||
          fixture.game?.hasOfficialResult === true ||
          fixture.game?.hasLiveRecords === true),
    );
  const eligible = series.fixtures.filter(row => row.status === 'matched' && row.game?.state === 'SCHEDULED' &&
    !row.game.latestRevision && !row.game.hasLiveRecords && !row.game.hasOfficialResult);
  const first = eligible.find(row => row.teamMatchId === firstId);
  const exchange = async (second?: V1LeagueFixture) => {
    if (!first || swap.isPending || sides.isPending) return;
    const ok = await confirm({
      title: second ? '두 경기의 팀 조합을 교환할까요?' : '홈과 원정을 바꿀까요?',
      message: second
        ? `${fixtureNameOf(first)} ↔ ${fixtureNameOf(second)}. 경기 시간과 구장은 그대로 두고 팀과 연결된 자리를 맞바꿔요. 바뀐 팀의 명단과 전술은 초기화돼요.`
        : fixtureNameOf(first),
      confirmLabel: '교환',
      confirmationText: second ? '팀 조합 교환' : undefined,
    });
    if (!ok) return;
    try {
      if (second) await swap.mutateAsync([first.teamMatchId, second.teamMatchId]);
      else await sides.mutateAsync({ teamMatchId: first.teamMatchId });
      setFirstId('');
      showToast(second ? '팀 조합을 교환했어요.' : '홈과 원정을 바꿨어요.', 'success');
    } catch (error) {
      showToast(describeBracketCanvasError(error, '교환하지 못했어요.'), 'error');
    }
  };
  const onResetFixtures = async () => {
    if (resetFixtures.isPending) return;
    const ok = await confirm({
      title: '일정을 초기화할까요?',
      message: `전체 ${series.fixtures.length}경기와 팀 자리 ${series.slots?.length ?? 0}개를 지워요. 참가팀은 남고 새 경기는 만들지 않아요. 되돌릴 수 없어요.`,
      confirmLabel: '초기화',
      confirmationText: '초기화한다',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await resetFixtures.mutateAsync();
      setUnscheduled(false);
      setScheduleFixture(null);
      setFocusFixtureId(null);
      setMobileFocusFixtureId(null);
      showToast('일정을 초기화했어요.', 'success');
    } catch (error) {
      showToast(describeBracketCanvasError(error, '일정을 초기화하지 못했어요.'), 'error');
    }
  };

  return (
    <LeagueTimeAssignment leagueId={leagueId} fixtures={series.fixtures} canWrite={canWrite && !leagueEnded}
        fixtureName={matchupLabelOf} onEditCourt={setScheduleFixture} refresh={refetch} showToast={showToast}>
    <div className="tm-content-enter">
      <div className="mb-4 flex flex-wrap items-center gap-3">
      <div className="w-full md:max-w-xs">
        <SegmentedTabs
          ariaLabel="대진 보기 방식"
          role="tablist"
          activeId={view}
          onSelect={(id) => setView(id === 'list' ? 'list' : 'board')}
          items={[
            { id: 'board', label: '일정 보드' },
            { id: 'list', label: '목록' },
          ]}
        />
      </div>
        <label className="flex min-h-11 items-center gap-2 text-[length:var(--font-size-body-sm)]">
          <input type="checkbox" checked={unscheduled} onChange={event => setUnscheduled(event.target.checked)} />
          시간 미정 경기만 보기
        </label>
        {view === 'board' && series.fixtures.length > 0 && canWrite ? (
          <button
            type="button"
            className="tm-btn tm-btn-sm tm-btn-outline"
            onClick={() => {
              setView('list');
              setManageOpen(true);
            }}
          >
            팀 편성·재생성 열기
          </button>
        ) : null}
        {canWrite && !leagueEnded && allFixturesUnstarted ? (
          <button
            type="button"
            className="tm-btn tm-btn-sm tm-btn-danger"
            disabled={resetFixtures.isPending}
            onClick={() => void onResetFixtures()}
          >
            일정 초기화
          </button>
        ) : null}
      </div>
      {canWrite && !leagueEnded && eligible.length > 0 && (
        <details className="mb-4">
          <summary className="cursor-pointer py-3 text-[length:var(--font-size-body-sm)] font-semibold">대진 관리 · 팀 조합 교환</summary>
          <p className="mb-3 text-[length:var(--font-size-body-sm)]">전체 일정에서 시작 전이고 결과가 없는 경기를 선택하세요.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <select aria-label="교환할 경기" className="tm-input min-w-0" value={first?.teamMatchId ?? ''} onChange={event => setFirstId(event.target.value)}>
              <option value="">교환할 경기 선택</option>
              {eligible.map(row => <option key={row.teamMatchId} value={row.teamMatchId}>{row.title} · {fixtureNameOf(row)}</option>)}
            </select>
            <button className="tm-btn tm-btn-sm tm-btn-outline" disabled={!first || sides.isPending || swap.isPending} onClick={() => void exchange()}>홈·원정 교환</button>
            <select aria-label="팀 조합을 맞바꿀 경기" className="tm-input min-w-0" disabled={!first || swap.isPending || sides.isPending} value=""
              onChange={event => {
                const other = eligible.find(row => row.teamMatchId === event.target.value);
                if (other) void exchange(other);
              }}>
              <option value="">팀 조합을 맞바꿀 경기 선택</option>
              {eligible.filter(row => row !== first).map(row => <option key={row.teamMatchId} value={row.teamMatchId}>{row.title} · {fixtureNameOf(row)}</option>)}
            </select>
          </div>
        </details>
      )}
      {voidTarget?.game && <LeagueVoidDialog game={voidTarget.game} leagueId={leagueId}
        close={() => setVoidTarget(null)} saved={() => {
          setVoidTarget(null);
          notifyResult('시작 전 경기로 복구했어요.', 'success');
        }} />}
      {unscheduled && visible.length === 0 && <p role="status">시간 미정 경기가 없어요.</p>}
      {view === 'board' && (!unscheduled || visible.length > 0) ? (
        <BracketCanvasResponsive
          wide={
            <LeagueScheduleBoard
              leagueId={leagueId}
              fixtures={visible}
              slots={series.slots ?? []}
              teams={teamsData?.teams}
              canWrite={canWrite}
              showToast={showToast}
              onOpenTemplate={() => setTemplateOpen(true)}
              focusFixtureId={focusFixtureId}
              onEditSchedule={(teamMatchId) =>
                setScheduleFixture(series.fixtures.find((fixture) => fixture.teamMatchId === teamMatchId) ?? null)
              }
              onCancelFixture={(teamMatchId) =>
                setCancelTarget(series.fixtures.find((fixture) => fixture.teamMatchId === teamMatchId) ?? null)
              }
              onDeleteFixture={(teamMatchId) =>
                setDeleteTarget(series.fixtures.find((fixture) => fixture.teamMatchId === teamMatchId) ?? null)
              }
              onShowList={() => setView('list')}
              onAddToWeek={canWrite && !leagueEnded && canAddManualFixture ? openAddFixtureForWeek : undefined}
            />
          }
          narrow={
            <LeagueMobileScheduleBoard
              leagueId={leagueId}
              replaceExisting={series.fixtures.length > 0}
              templateBlockedReason={leagueEnded
                ? '끝난 리그에서는 템플릿으로 경기를 만들 수 없어요.'
                : series.fixtures.some((fixture) => fixture.status !== 'cancelled' && (
                    // 템플릿 교체는 미확정 리비전도 보호하므로 팀 변경 gate와 별도로 확인해요.
                    fixtureHasStartedOrResult(fixture) || fixture.game?.latestRevision != null
                  ))
                  ? '시작했거나 결과가 있는 경기가 있어 템플릿으로 다시 만들 수 없어요.'
                  : null}
              onOpenTemplate={() => setTemplateOpen(true)}
              onEditFixture={(teamMatchId) =>
                setScheduleFixture(series.fixtures.find((fixture) => fixture.teamMatchId === teamMatchId) ?? null)
              }
              onCancelFixture={(teamMatchId) =>
                setCancelTarget(series.fixtures.find((fixture) => fixture.teamMatchId === teamMatchId) ?? null)
              }
              onDeleteFixture={(teamMatchId) =>
                setDeleteTarget(series.fixtures.find((fixture) => fixture.teamMatchId === teamMatchId) ?? null)
              }
              rounds={mobileRounds}
              focusFixtureId={mobileFocusFixtureId}
              slots={series.slots ?? []}
              candidates={mobileCandidates}
              canWrite={canWrite}
              canEditFixture={canWrite && !leagueEnded}
              registrationsState={registrationsState}
              showToast={showToast}
              weeks={boardWeeks}
              teamsKnown={teamsData !== undefined}
              onAddToWeek={canWrite && !leagueEnded && canAddManualFixture ? openAddFixtureForWeek : undefined}
            />
          }
        />
      ) : null}

{series.fixtures.length === 0 ? (
<>
      {/* 참가 신청 관리 — 사용자 A안(FE-3). BE 는 진작에 `open-registration` 을 갖고
          있었는데 **부르는 화면이 없어** 리그는 신청을 열 방법이 API 직접 호출뿐이었다.
          목록은 대회 `RegistrationsTab` 을 그대로 재사용한다 — 어드민 신청 API 는 이미
          리그를 받으므로(`ALL_COMPETITION_KINDS`) 리그 id 를 그대로 넘기면 된다.
          A안 범위는 "신청 열기 + 목록" 이다. 그 밖의 화면을 새로 만들지 않는다. */}
      <LeagueRegistrationSummary
        leagueId={leagueId}
        status={series.lifecycleStatus}
        registrationOpen={series?.registrationOpen ?? false}
        registrationDeadlineAt={series?.registrationDeadlineAt ?? null}
      />

      {/* 그룹 B 감사 결함 1: 개설 후 참가팀 추가·제거. 대진이 이미 있어도 로스터 자체는
          바꿀 수 있다 — 대진표에 반영하려면 아래 "대진 재생성"이 필요하다는 걸 추가 성공
          토스트로 안내한다(onAddTeam). 최소 2팀 규칙은 서버가 최종 판정하지만, 남은 팀이
          2개일 때 제거 버튼을 미리 비활성화해 뻔한 실패 요청을 걸러낸다. */}
      <div className="mb-4 rounded-2xl border border-[var(--border)] bg-[var(--card-surface)] p-4">
        <p className="mb-1 text-sm font-semibold text-[var(--text-strong)]">참가팀 관리</p>
        <p className="mb-3 text-xs text-[var(--text-muted)]">
          팀을 추가하거나 뺄 수 있어요. 대진이 이미 있으면 표 아래 "대진 관리"에서 재생성해야 새 구성이 반영돼요.
        </p>
        <ul className="mb-3 flex flex-wrap gap-2">
          {(teamsData?.teams ?? []).map((team) => (
            <li
              key={team.teamId}
              className="flex min-h-[44px] items-center gap-2 rounded-full bg-[var(--blue50)] px-3 text-sm text-[var(--blue700)]"
            >
              {team.name}
              <button
                type="button"
                aria-label={`${team.name} 제외`}
                disabled={removeTeam.isPending || (teamsData?.teams.length ?? 0) <= 2}
                title={(teamsData?.teams.length ?? 0) <= 2 ? '리그는 팀이 2개 이상이어야 해요' : undefined}
                onClick={() => setRemoveTarget({ teamId: team.teamId, teamName: team.name })}
                className="flex min-h-[44px] min-w-[44px] items-center justify-center disabled:opacity-40"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
        <label htmlFor="league-team-picker" className="mb-1 block text-sm font-medium text-[var(--text-strong)]">
          팀 추가
        </label>
        <EntityPicker
          id="league-team-picker"
          value={teamPickerValue}
          onChange={onAddTeam}
          items={addTeamCandidates}
          onSearch={setTeamSearch}
          showResultsWithoutQuery
          loading={addTeamCandidatesQuery.isFetching || addTeam.isPending}
          placeholder="팀 이름으로 검색"
          emptyText="검색 결과가 없어요"
        />
        {/* 독립 리그의 다음 시즌(2026-11-03) — 지난 시즌 팀을 골라 한 번에 넣는다. */}
        {series.previousSeason ? (
          <LeaguePreviousSeasonTeams
            leagueId={leagueId}
            previousSeason={series.previousSeason}
            currentTeamIds={existingTeamIds}
            disabled={!canWrite || leagueEnded}
            showToast={showToast}
          />
        ) : null}
      </div>

      {manualFixtureEntry}
</>
) : (
<>
{nextAction ? (
<LeagueNextActionCard
  action={nextAction}
  leagueId={leagueId}
  matchupLabel={matchupLabelOf(nextAction.fixture)}
/>
) : null}
{manualFixtureEntry}
</>
)}
      {addFixtureTarget !== null && (
        <LeagueManualFixtureModal
          teams={(teamsData?.teams ?? []).map((team) => ({ id: team.teamId, label: team.name }))}
          fixtures={series.fixtures.map((fixture) => ({
            startAt: fixture.startAt,
            homeTeamId: fixture.homeTeamId,
            awayTeamId: fixture.awayTeamId,
            cancelled: fixture.status === 'cancelled',
          }))}
          initialDate={addFixtureTarget.date}
          initialTime={addFixtureTarget.time}
          weekLabel={addFixtureTarget.weekLabel}
          defaultPlace={series.defaultPlace ?? null}
          recentVenues={series.recentVenues}
          defaultDuration={periodDefaultMinutes === null ? null : { minutes: periodDefaultMinutes, label: periodDefaultHint ?? `${periodDefaultMinutes}분` }}
          isSubmitting={createManualFixtures.isPending}
          onSubmit={async (payloads) => {
            try {
              const created = await createManualFixtures.mutateAsync(payloads);
              // 보던 화면에 머문다 — 다음 주차를 바로 이어서 넣을 수 있게(2026-10-13 모바일 QA). 첫 경기를 짚어 준다.
              setFocusFixtureId(created.teamMatchIds[0] ?? null);
              showToast(`경기 ${created.teamMatchIds.length}개를 만들었어요.`, 'success');
            } catch (error) {
              showToast(extractErrorMessage(error, '경기를 만들지 못했어요.'), 'error');
              throw error;
            }
          }}
          onClose={() => setAddFixtureTarget(null)}
        />
      )}

      {view === 'board' ? null : series.fixtures.length === 0 ? (
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-2 items-start gap-x-3 gap-y-3 md:max-w-3xl md:grid-cols-4">
            <LeagueWeeksPlanField
              inputId="weeks-count"
              inputClassName={inputClass}
              teamCount={teamCount}
              gamesPerDay={gamesPerDayValue}
              plan={weeksPlan}
              plannedFixtureCount={series.plannedFixtureCount}
              onPlanChange={setWeeksPlan}
            />
            <div>
              <label htmlFor="fixture-day-of-week" className="mb-1 block text-sm font-medium text-[var(--text-strong)]">요일</label>
              <select
                id="fixture-day-of-week"
                value={dayOfWeek}
                onChange={(e) => setDayOfWeek(e.target.value === '' ? '' : Number(e.target.value))}
                className={`${inputClass} w-full`}
              >
                <option value="">시작일 그대로</option>
                {WEEKDAY_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="fixture-time" className="mb-1 block text-sm font-medium text-[var(--text-strong)]">시작 시각</label>
              <input
                id="fixture-time"
                type="time"
                value={time}
                onChange={(e) => setTime(e.target.value)}
                // **달력으로 날짜를 골랐으면 요일이 없어도 시각을 넣을 수 있어야 한다.**
                // 예전엔 요일 전용 입력이라 `dayOfWeek === ''` 이면 잠갔는데, 달력 경로에서는
                // 그러면 날짜는 있는데 시각을 넣을 방법이 없어 **영영 제출할 수 없다.**
                disabled={dayOfWeek === '' && selectedDates.length === 0}
                aria-describedby={dayOfWeek === '' && selectedDates.length === 0 ? timeHintId : undefined}
                className={`${inputClass} w-full disabled:opacity-50`}
              />
              {/* 잠긴 칸의 회색 시각이 자리표시처럼 보여 왜 못 바꾸는지 몰랐다(F41) — 여는 방법을 적는다. */}
              {dayOfWeek === '' && selectedDates.length === 0 ? (
                <p id={timeHintId} className="mt-1 min-h-[2.8em] text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
                  요일이나 경기 날짜를 먼저 고르면 바꿀 수 있어요.
                </p>
              ) : null}
            </div>
            <FixtureTimingFields
              idPrefix="fixture"
              dayOfWeekUnset={dayOfWeek === ''}
              endTime={endTime}
              onEndTimeChange={setEndTime}
              gameDurationMinutes={gameDurationMinutes}
              onGameDurationChange={handleGameDurationChange}
              prefilledHint={durationTouched ? null : periodDefaultHint}
              breakMinutes={breakMinutes}
              onBreakMinutesChange={setBreakMinutes}
              gamesPerDay={gamesPerDay}
              gamesPerRound={gamesPerRound}
              onGamesPerDayChange={setGamesPerDay}
            />
            <div className="col-span-full">
              <p className="mb-1 block text-sm font-medium text-[var(--text-strong)]">경기 날짜</p>
              {/* **날짜 목록이 서버로 나가는 값이다.** 위 요일·시각은 이 목록을 한 번에
                  채우는 편의이고, 채운 뒤에는 개별 날짜를 지우거나 더할 수 있다 —
                  명절·구장 사정으로 한 주를 건너뛰는 것이 그래야 표현된다. */}
              <LeagueFixtureDatePicker
                selectedDates={selectedDates}
                onChange={setSelectedDates}
                requiredCount={fixturePlan.days}
                // KST 변환은 `toKstDateString` 한 곳에만 둔다 — 여기서 `+9시간` 을 다시
                // 적으면 이 PR 이 단일화한 규칙이 그 자리에서 갈린다(Copilot 지적).
                today={toKstDateString(new Date())}
                onFillByWeekday={
                  hasLeagueStartsOn && dayOfWeek !== '' && time.trim() !== ''
                    ? () =>
                        setSelectedDates(
                          expandWeeklyFixtureDates({
                            startsOn: series.startsOn,
                            dayOfWeek,
                            time,
                            weeksCount: fixturePlan.days,
                            now: new Date(),
                          }),
                        )
                    : null
                }
                fillDisabledReason={
                  !hasLeagueStartsOn
                    ? '리그 시작일이 없어 요일로 채울 수 없어요.'
                    : '요일과 시각을 고르면 한 번에 채울 수 있어요.'
                }
              />
            </div>
            <LeagueFixturePlaceField
              maxLength={PLACE_NAME_MAX_LENGTH.leagueFixture}
              legend="장소"
              customLabel="다른 장소 사용"
              defaultPlace={series.defaultPlace ?? null}
              recentVenues={series.recentVenues}
              choice={placeChoice}
              onChange={setPlaceChoice}
            />
            {/* 그룹 B 감사 결함 3: 실제 생성 전에 어떤 대진이 만들어질지 먼저 보여준다.
                DB를 바꾸지 않는다 — generateFixtures와 완전히 같은 검증을 통과해야 결과가
                나오므로, 미리보기가 성공했는데 실제 생성이 실패하는 불일치가 없다. */}
            <div className={ACTION_ROW_CLASS}>
              <button
                type="button"
                onClick={onPreview}
                disabled={previewFixtures.isPending || !hasLeagueStartsOn}
                className="min-h-[44px] flex-1 rounded-xl border border-[var(--border-strong)] px-4 text-sm font-semibold text-[var(--text-strong)] disabled:opacity-50 md:flex-none"
              >
                미리보기
              </button>
              <button
                type="button"
                onClick={onGenerate}
                disabled={generateFixtures.isPending || !hasLeagueStartsOn}
                className="min-h-[44px] flex-[1.6] rounded-xl bg-blue-500 px-4 text-sm font-semibold text-white disabled:opacity-50 md:flex-none"
              >
                라운드로빈 대진 생성
              </button>
            </div>
          </div>
          {!hasLeagueStartsOn && <MissingStartsOnNotice />}
          <TimingSuggestionRow
            suggestion={timingSuggestion}
            showNoFit={showTimingNoFit}
            onApply={(games) => setGamesPerDay(String(games))}
          />
          {dailyPlan !== null && <DailyPlanCard plan={dailyPlan} />}
          <FixturePreviewPanel result={previewResult} teamNameById={teamNameById} />
          <p className="text-xs text-[var(--text-muted)]">
            요일·시각을 정하면 매주 그 요일 그 시각으로 채워요. 비워두면 시작일 그대로 매주 반복돼요.
            경기 시간(분)을 넣으면 그날 경기들이 휴식 간격으로 연달아 배치되고, 종료 시각까지 넣으면
            하루 경기 수를 계산해 제안해요. 생성 후 특정 주만 다르면 아래 표에서 개별 수정하면 돼요.
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <AdminDataTable<V1LeagueFixture>
            rows={visible}
            keyExtractor={(row) => row.teamMatchId}
            rowTone={(row) => (row.status === 'cancelled' ? 'danger' : undefined)}
            actionsHeader="운영"
            stickyActions
            // 기본 캡(max-w-[900px])이 카드를 898px 로 묶어 1440 에서도 열이 스크롤 밖으로 밀렸다.
            // 캡을 풀고 표를 카드 폭에 맞춘다. 표는 읽기 전용 일정이라(수정은 행의 ⋯) 열이 넷뿐이다.
            tableMaxWidth="max-w-none"
            fitContainer
            dense
            renderActions={(row) => {
              const canOpenConsole = row.status !== 'cancelled' && hasBothTeams(row);
              return (
                <div className="flex items-center justify-end gap-2">
                  {/* 주 조작은 콘솔 열기 하나다. 콘솔이 종료·결과 확정까지 이어 주므로(Task 180 G6)
                      예전 "결과 입력" 링크(빈 검토 화면으로 가던 헛걸음)는 ⋯ 로 물러났다.
                      취소된 대진과 상대 없는 부전승은 열 콘솔이 없다. */}
                  {canOpenConsole ? (
                    <Link
                      href={consoleHref(leagueId, row.teamMatchId)}
                      aria-label={`${fixtureNameOf(row)} 콘솔 열기`}
                      className="tm-btn tm-btn-sm tm-btn-outline whitespace-nowrap"
                    >
                      콘솔 열기
                    </Link>
                  ) : null}
                  {row.status === 'cancelled' ? (
                    <span className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">취소됨</span>
                  ) : (
                    <button
                      type="button"
                      aria-label={`${fixtureNameOf(row)} 더보기`}
                      aria-haspopup="dialog"
                      onClick={() => setMenuFixture(row)}
                      className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg border border-[var(--border)] text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-soft)] focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
                    >
                      <Ellipsis size={18} aria-hidden="true" />
                    </button>
                  )}
                </div>
              );
            }}
            columns={[
              {
                key: 'title',
                header: '경기',
                className: 'min-w-[8rem]',
                render: (row) => {
                  // 감사 결함 1: title은 "N주차" 자동 생성이라 리그 전체가 똑같이 보인다 —
                  // teamNameById로 실제 매치업을 보여주고, 원래 title(주차 라벨)은 구장과 함께
                  // 보조 텍스트로 남겨 어느 주차·어디인지도 알 수 있게 한다.
                  return (
                    <div className="flex flex-col gap-0.5">
                      <span className="break-keep text-sm font-medium text-[var(--text-strong)]">{matchupLabelOf(row)}</span>
                      <span className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]" title={row.placeAddress ?? undefined}>
                        {row.title} · {row.placeName}
                      </span>
                    </div>
                  );
                },
              },
              // D6(2026-08-24 확정): '결과' 열은 대진 상태와 다른 축이다 — status 는 "대진이 성사됐는가",
              // resultStage 는 "결과가 어디까지 왔는가". 합치면 취소·매칭 같은 대진 자체의 상태가 결과
              // 단계에 가려진다. 취소·결과 전 경기(예정·진행 중)는 결과 단계 대신 경기 단계를 그린다.
              {
                key: 'result',
                header: '결과',
                render: (row) => {
                  const cell = leagueFixtureResultCell(row);
                  if (cell.kind === 'phase') return <AdminMatchPhasePill phase={cell.phase} />;
                  const hasScore = row.homeScore !== null && row.homeScore !== undefined;
                  return (
                    <span className="inline-flex items-center gap-2 whitespace-nowrap">
                      <AdminStatusPill status={`result_${cell.stage}`} />
                      {hasScore ? (
                        <span className="text-sm font-medium tabular-nums text-[var(--text-strong)]">
                          {row.homeScore} : {row.awayScore}
                        </span>
                      ) : null}
                    </span>
                  );
                },
              },
              {
                key: 'startAt',
                header: '일시',
                render: (row) => (
                  <span className="whitespace-nowrap text-[length:var(--font-size-body-sm)] tabular-nums">
                    {row.startAt && Number.isFinite(Date.parse(row.startAt)) ? [formatKstDateShort(row.startAt), formatKstTime(row.startAt)].join(' ') : '시간 미정'}
                  </span>
                ),
              },
            ]}
          />

          {/* 참가 신청 · 참가팀 · 대진 관리 — 리그를 만들 때와 팀 구성이 바뀔 때만 여는 것들을 표 아래
              접이식 한 곳에 모았다. 예전엔 이것들이 대진 표 위에 펼쳐져(재생성은 주황 채움 상자로) 평소 할 일
              (콘솔 열기·결과 확정)보다 눈에 띄었다. */}
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--card-surface)]">
            <button
              type="button"
              onClick={() => setManageOpen((open) => !open)}
              aria-expanded={manageOpen}
              aria-controls="fixture-manage-panel"
              className="flex min-h-[60px] w-full items-center justify-between gap-3 rounded-2xl px-4 py-2 text-left focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
            >
              <span className="min-w-0">
                <span className="block text-[length:var(--font-size-body-sm)] font-semibold text-[var(--text-strong)]">참가 신청 · 참가팀 · 대진 관리</span>
                <span className="block text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
                  리그를 만들 때와 팀 구성이 바뀔 때만 열어요. 일정 수정·몰수패·취소는 각 행의 ⋯ 에 있어요.
                </span>
              </span>
              <span className="inline-flex shrink-0 items-center gap-1 text-[length:var(--font-size-body-sm)] font-semibold text-[var(--text-strong)]">
                {manageOpen ? '닫기' : '열기'}
                <ChevronDown
                  size={18}
                  aria-hidden="true"
                  className={['text-[var(--text-muted)] transition-transform', manageOpen ? 'rotate-180' : ''].join(' ')}
                />
              </span>
            </button>
            {manageOpen ? (
              <div id="fixture-manage-panel" className="px-4 pb-4">
          {/* 참가 신청 관리 — 사용자 A안(FE-3). BE 는 진작에 `open-registration` 을 갖고
              있었는데 **부르는 화면이 없어** 리그는 신청을 열 방법이 API 직접 호출뿐이었다.
              목록은 대회 `RegistrationsTab` 을 그대로 재사용한다 — 어드민 신청 API 는 이미
              리그를 받으므로(`ALL_COMPETITION_KINDS`) 리그 id 를 그대로 넘기면 된다.
              A안 범위는 "신청 열기 + 목록" 이다. 그 밖의 화면을 새로 만들지 않는다. */}
          <LeagueRegistrationSummary
            leagueId={leagueId}
            status={series.lifecycleStatus}
            registrationOpen={series?.registrationOpen ?? false}
            registrationDeadlineAt={series?.registrationDeadlineAt ?? null}
          />

          {/* 그룹 B 감사 결함 1: 개설 후 참가팀 추가·제거. 대진이 이미 있어도 로스터 자체는
              바꿀 수 있다 — 대진표에 반영하려면 아래 "대진 재생성"이 필요하다는 걸 추가 성공
              토스트로 안내한다(onAddTeam). 최소 2팀 규칙은 서버가 최종 판정하지만, 남은 팀이
              2개일 때 제거 버튼을 미리 비활성화해 뻔한 실패 요청을 걸러낸다. */}
          <div className="mb-4 rounded-2xl border border-[var(--border)] bg-[var(--card-surface)] p-4">
            <p className="mb-1 text-sm font-semibold text-[var(--text-strong)]">참가팀 관리</p>
            <p className="mb-3 text-xs text-[var(--text-muted)]">
              팀을 추가하거나 뺄 수 있어요. 대진이 이미 있으면 표 아래 "대진 관리"에서 재생성해야 새 구성이 반영돼요.
            </p>
            <ul className="mb-3 flex flex-wrap gap-2">
              {(teamsData?.teams ?? []).map((team) => (
                <li
                  key={team.teamId}
                  className="flex min-h-[44px] items-center gap-2 rounded-full bg-[var(--blue50)] px-3 text-sm text-[var(--blue700)]"
                >
                  {team.name}
                  <button
                    type="button"
                    aria-label={`${team.name} 제외`}
                    disabled={
                      removeTeam.isPending || (teamsData?.teams.length ?? 0) <= 2 || teamIdsWithGameInProgress.has(team.teamId)
                    }
                    title={
                      (teamsData?.teams.length ?? 0) <= 2
                        ? '리그는 팀이 2개 이상이어야 해요'
                        : teamIdsWithGameInProgress.has(team.teamId)
                          ? '이 팀의 경기가 진행 중이에요'
                          : undefined
                    }
                    onClick={() => setRemoveTarget({ teamId: team.teamId, teamName: team.name })}
                    className="flex min-h-[44px] min-w-[44px] items-center justify-center disabled:opacity-40"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
            {inProgressFixtures.length > 0 ? (
              <p className="mb-3 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
                경기가 진행 중인 팀은 콘솔의 ‘몰수·중단으로 종료’로 경기를 먼저 끝낸 뒤 제외할 수 있어요.
              </p>
            ) : null}
            <label htmlFor="league-team-picker" className="mb-1 block text-sm font-medium text-[var(--text-strong)]">
              팀 추가
            </label>
            <EntityPicker
              id="league-team-picker"
              value={teamPickerValue}
              onChange={onAddTeam}
              items={addTeamCandidates}
              onSearch={setTeamSearch}
              showResultsWithoutQuery
              loading={addTeamCandidatesQuery.isFetching || addTeam.isPending}
              placeholder="팀 이름으로 검색"
              emptyText="검색 결과가 없어요"
            />
            {/* 독립 리그의 다음 시즌(2026-11-03) — 지난 시즌 팀을 골라 한 번에 넣는다. */}
            {series.previousSeason ? (
              <LeaguePreviousSeasonTeams
                leagueId={leagueId}
                previousSeason={series.previousSeason}
                currentTeamIds={existingTeamIds}
                disabled={!canWrite || leagueEnded}
                showToast={showToast}
              />
            ) : null}
          </div>

          {/* 우천 순연 재편성·대체 경기는 대진이 **이미 있는** 리그에서 필요하므로 분기 밖에 둔다. */}
              {/* R13: 대진 재생성 — 기존 대진을 전부 취소하고 같은 팀 로스터로 새로 만드는
                  파괴적 조작이라, 위 생성 폼과 시각 구분되게 amber 톤 카드에 담는다. */}
              <div className="tm-on-tint rounded-2xl border border-[var(--tint-orange-border)] bg-[var(--tint-orange)] p-4">
                <p className="mb-2 text-sm font-semibold text-[var(--orange700)]">대진 재생성</p>
                <p className="mb-3 text-xs text-[var(--text-muted)]">
                  팀 구성이 바뀌었거나 주차·요일을 다시 정해야 하면, 아래 설정으로 기존 대진을 전부
                  취소하고 새로 만들어요. 공식 결과가 확정된 대진이 하나라도 있으면 만들 수 없어요.
                </p>
                <div className="grid grid-cols-2 items-start gap-x-3 gap-y-3 md:max-w-3xl md:grid-cols-4">
                  <LeagueWeeksPlanField
                    inputId="regen-weeks-count"
                    inputClassName={inputClass}
                    teamCount={teamCount}
                    gamesPerDay={gamesPerDayValue}
                    plan={weeksPlan}
                    plannedFixtureCount={series.plannedFixtureCount}
                    onPlanChange={setWeeksPlan}
                  />
                  <div>
                    <label htmlFor="regen-day-of-week" className="mb-1 block text-sm font-medium text-[var(--text-strong)]">요일</label>
                    <select
                      id="regen-day-of-week"
                      value={dayOfWeek}
                      onChange={(e) => setDayOfWeek(e.target.value === '' ? '' : Number(e.target.value))}
                      className={`${inputClass} w-full`}
                    >
                      <option value="">시작일 그대로</option>
                      {WEEKDAY_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>{option.label}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="regen-time" className="mb-1 block text-sm font-medium text-[var(--text-strong)]">시작 시각</label>
                    <input
                      id="regen-time"
                      type="time"
                      value={time}
                      onChange={(e) => setTime(e.target.value)}
                      disabled={dayOfWeek === ''}
                      aria-describedby={dayOfWeek === '' ? `${timeHintId}-regen` : undefined}
                      className={`${inputClass} w-full disabled:opacity-50`}
                    />
                    {dayOfWeek === '' ? (
                      <p id={`${timeHintId}-regen`} className="mt-1 min-h-[2.8em] text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
                        요일을 먼저 고르면 바꿀 수 있어요.
                      </p>
                    ) : null}
                  </div>
                  <FixtureTimingFields
                    idPrefix="regen"
                    dayOfWeekUnset={dayOfWeek === ''}
                    endTime={endTime}
                    onEndTimeChange={setEndTime}
                    gameDurationMinutes={gameDurationMinutes}
                    onGameDurationChange={handleGameDurationChange}
                    prefilledHint={durationTouched ? null : periodDefaultHint}
                    breakMinutes={breakMinutes}
                    onBreakMinutesChange={setBreakMinutes}
                    gamesPerDay={gamesPerDay}
              gamesPerRound={gamesPerRound}
                    onGamesPerDayChange={setGamesPerDay}
                  />
                  <LeagueFixturePlaceField
                    maxLength={PLACE_NAME_MAX_LENGTH.leagueFixture}
                    legend="장소"
                    customLabel="다른 장소 사용"
                    defaultPlace={series.defaultPlace ?? null}
                    recentVenues={series.recentVenues}
                    choice={placeChoice}
                    onChange={setPlaceChoice}
                  />
                  {/* 그룹 B 감사 결함 3: 재생성도 같은 미리보기를 공유한다 — 새 로스터로
                      대진을 다시 계산했을 때 실제로 뭐가 만들어지는지 typedChallenge 확인
                      전에 먼저 보여준다. */}
                  <div className={ACTION_ROW_CLASS}>
                    <button
                      type="button"
                      onClick={onPreview}
                      disabled={previewFixtures.isPending || !hasLeagueStartsOn || leagueEnded}
                      className="min-h-[44px] flex-1 rounded-xl border border-[var(--border-strong)] px-4 text-sm font-semibold text-[var(--text-strong)] disabled:opacity-50 md:flex-none"
                    >
                      미리보기
                    </button>
                    <button
                      type="button"
                      onClick={() => setRegenerateModalOpen(true)}
                      disabled={!hasLeagueStartsOn || inProgressFixtures.length > 0 || hasSlotFixtures || leagueEnded || leagueHasOfficialResult}
                      className="min-h-[44px] flex-[1.6] rounded-xl bg-[var(--button-fill-warning)] px-4 text-sm font-semibold text-white hover:bg-[var(--button-fill-warning-hover)] transition-colors disabled:opacity-50 md:flex-none"
                    >
                      대진 재생성
                    </button>
                  </div>
                </div>
                {!hasLeagueStartsOn && <MissingStartsOnNotice />}
                {leagueEnded ? (
                  <p className="mt-2 text-[length:var(--font-size-body-sm)] text-[var(--orange700)]">
                    {leagueHasOfficialResult
                      ? '끝난 리그라 대진을 다시 만들 수 없어요. 확정된 결과가 있어 진행 중으로 되돌려도 다시 만들 수는 없어요.'
                      : '끝난 리그라 대진을 다시 만들 수 없어요. 먼저 위 ‘상태 변경’에서 진행 중으로 바꿔 주세요.'}
                  </p>
                ) : null}
                {leagueHasOfficialResult && !leagueEnded ? (
                  <p className="mt-2 text-[length:var(--font-size-body-sm)] text-[var(--orange700)]">
                    확정된 결과가 있어 대진을 다시 만들 수 없어요.
                  </p>
                ) : null}
                {inProgressFixtures.length > 0 ? (
                  <p className="mt-2 text-[length:var(--font-size-body-sm)] text-[var(--orange700)]">
                    진행 중인 경기가 있어 대진을 다시 만들 수 없어요. 콘솔의 ‘몰수·중단으로 종료’로 먼저 끝내 주세요.
                  </p>
                ) : null}
                {hasSlotFixtures ? (
                  <p className="mt-2 text-[length:var(--font-size-body-sm)] text-[var(--orange700)]">
                    자리 방식으로 만든 리그는 여기서 다시 만들 수 없어요. 일정 보드의 ‘템플릿으로 다시 만들기’를 써 주세요.
                  </p>
                ) : null}
                <div className="mt-3 flex flex-col gap-3">
                  <TimingSuggestionRow
                    suggestion={timingSuggestion}
                    showNoFit={showTimingNoFit}
                    onApply={(games) => setGamesPerDay(String(games))}
                  />
                  {dailyPlan !== null && <DailyPlanCard plan={dailyPlan} />}
                </div>
                <FixturePreviewPanel result={previewResult} teamNameById={teamNameById} />
              </div>
              </div>
            ) : null}
          </div>
        </div>
      )}

      {/* R11(C-6): 몰수패·부전승 처리 모달 — 되돌리기 어려운 조작이라 사유를 필수로 받는다. */}
      <AdminReasonModal
        open={forfeitFixture !== null}
        title="몰수패 처리"
        statusLabel="불참한 팀"
        statusOptions={
          forfeitFixture && forfeitFixture.homeTeamId !== null
            ? [
                { value: forfeitFixture.homeTeamId, label: `${forfeitHostTeam.data?.name ?? '홈팀'} 불참` },
                ...(forfeitFixture.awayTeamId
                  ? [{ value: forfeitFixture.awayTeamId, label: `${forfeitAwayTeam.data?.name ?? '원정팀'} 불참` }]
                  : []),
              ]
            : []
        }
        onSubmit={onForfeitSubmit}
        onClose={() => setForfeitFixture(null)}
        pending={recordForfeit.isPending}
      />

      <ActionSheet
        open={menuFixture !== null}
        title={menuFixture ? `${matchupLabelOf(menuFixture)} · ${menuFixture.title}` : '경기 더보기'}
        actions={menuFixture ? rowActions(menuFixture) : []}
        onClose={() => setMenuFixture(null)}
      />
      {scheduleFixture ? (
        <LeagueFixtureScheduleModal
          leagueId={leagueId}
          key={scheduleFixture.teamMatchId}
          fixture={scheduleFixture}
          scheduleFixtures={series.fixtures}
          defaultPlace={series.defaultPlace ?? null}
          recentVenues={series.recentVenues}
          matchupLabel={matchupLabelOf(scheduleFixture)}
          teams={teamsData?.teams ?? []}
          teamLockedReason={
            scheduleFixture.homeSlotId || scheduleFixture.awaySlotId
              ? '자리 방식으로 만든 경기는 일정 보드의 자리에서 팀을 바꿔요.'
              : fixtureHasStartedOrResult(scheduleFixture)
                ? '시작했거나 결과가 있는 경기는 팀을 바꿀 수 없어요.'
                : null
          }
          isSubmitting={updateFixture.isPending}
          onSubmit={onScheduleSubmit(scheduleFixture)}
          onPeriodsSaved={() => showToast('경기 방식을 저장했어요.', 'success')}
          onClose={() => setScheduleFixture(null)}
        />
      ) : null}

      {templateOpen ? (
        <LeagueTemplateDialog
          leagueId={leagueId}
          leagueStartsOn={series.startsOn}
          initialTeamCount={Math.min(20, Math.max(3, teamCount))}
          defaultPlace={series.defaultPlace ?? null}
          recentVenues={series.recentVenues ?? []}
          defaultGameMinutes={periodDefaultMinutes}
          replaceExisting={series.fixtures.length > 0}
          isSubmitting={applyTemplate.isPending}
          onSubmit={async (payload) => {
            const result = await applyTemplate.mutateAsync(payload);
            showToast(`빈 경기 ${result.fixtures}개를 만들었어요. 자리에 팀을 넣어 보세요.`, 'success');
            const refreshed = await refetch();
            const firstFixture = refreshed.data?.fixtures.find((fixture) => fixture.status !== 'cancelled');
            if (firstFixture) {
              setFocusFixtureId(firstFixture.teamMatchId);
              setMobileFocusFixtureId(firstFixture.teamMatchId);
              setView('board');
            }
          }}
          onClose={() => setTemplateOpen(false)}
        />
      ) : null}

      <AdminToasts toasts={toasts} />
      {confirmModal}

      <RemoveTeamConfirmModal
        key={removeTarget?.teamId ?? 'remove-team-closed'}
        open={removeTarget !== null}
        pending={removeTeam.isPending}
        teamName={removeTarget?.teamName ?? ''}
        fixtureCount={
          removeTarget
            ? series.fixtures.filter(
                (fixture) =>
                  fixture.status !== 'cancelled' &&
                  (fixture.homeTeamId === removeTarget.teamId || fixture.awayTeamId === removeTarget.teamId),
              ).length
            : 0
        }
        onConfirm={onConfirmRemoveTeam}
        onClose={() => setRemoveTarget(null)}
      />

      <GateConfirmModal
        open={deleteTarget !== null}
        pending={deleteFixture.isPending}
        title="경기를 삭제할까요?"
        description={
          deleteTarget
            ? `"${deleteTarget.title}" 경기를 대진표에서 지워요. 순위 집계에서 빠지고 되돌릴 수 없어요.${deleteTarget.status === 'cancelled' ? '' : ' 두 팀에는 취소 알림이 가요.'}`
            : ''
        }
        confirmLabel="삭제"
        typedChallenge="경기 삭제"
        tone="amber"
        onConfirm={onConfirmDelete}
        onClose={() => setDeleteTarget(null)}
      />

      <GateConfirmModal
        open={cancelTarget !== null}
        pending={cancelFixture.isPending}
        title="대진을 취소할까요?"
        description={
          cancelTarget
            ? `"${cancelTarget.title}" 대진을 취소해요. 순위 집계에서 즉시 제외되고 되돌릴 수 없어요.`
            : ''
        }
        confirmLabel="대진 취소"
        typedChallenge="대진 취소"
        tone="amber"
        onConfirm={onConfirmCancel}
        onClose={() => setCancelTarget(null)}
      />

      {/* R13: 대진 재생성 확인 — 리그의 대진 전체를 교체하는 조작이라 typedChallenge로
          이중 확인을 받는다. */}
      <GateConfirmModal
        open={regenerateModalOpen}
        pending={regenerateFixtures.isPending}
        title="대진을 다시 만들까요?"
        description={`대진 ${series.fixtures.length}경기를 교체하고 새로 만들어요. 옛 경기는 목록에서 숨겨요.${
          teamsData ? ` 참가팀: ${teamsData.teams.map((t) => t.name).join(', ')}.` : ''
        } 공식 결과가 확정된 대진이 있으면 실패해요.`}
        confirmLabel="대진 재생성"
        tone="amber"
        typedChallenge="재생성"
        onConfirm={onConfirmRegenerate}
        onClose={() => setRegenerateModalOpen(false)}
      />
    </div>
    </LeagueTimeAssignment>
  );
}

/** 팀 제외로 예정 경기도 취소될 때만 문구를 확인한다. 팀 제외 API는 사유를 받지 않는다. */
function RemoveTeamConfirmModal({
  open,
  pending,
  teamName,
  fixtureCount,
  onConfirm,
  onClose,
}: {
  open: boolean;
  pending: boolean;
  teamName: string;
  fixtureCount: number;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const [confirmation, setConfirmation] = useState('');
  const canRemove = !pending && (fixtureCount === 0 || confirmation.trim() === '팀 제외');
  const { dialogRef, initialFocusRef, onBackdropClick, mounted, closing } = useModalA11y<HTMLButtonElement>({ open, onClose, pending });
  if (!mounted) return null;
  return (
    <div
      className={`fixed inset-0 z-50 flex items-center justify-center p-4 bg-gray-900/40 backdrop-blur-[2px] tm-modal-scrim${closing ? ' is-closing' : ''}`}
      onClick={onBackdropClick}
    >
      <div
        ref={dialogRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="remove-team-confirm-title"
        aria-describedby="remove-team-confirm-desc"
        className={`bg-[var(--card-surface)] rounded-2xl shadow-[var(--shadow-modal)] w-full max-w-[420px] overflow-hidden tm-modal-panel${closing ? ' is-closing' : ''}`}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-[var(--border)]">
          <h2
            id="remove-team-confirm-title"
            className="text-[length:var(--font-size-body-lg)] font-bold text-[var(--text-strong)] flex items-center gap-2"
          >
            <AlertTriangle size={17} className="text-[var(--orange700)]" aria-hidden="true" />
            {josa(teamName, ['을', '를'])} 제외할까요?
          </h2>
          <button
            type="button"
            onClick={() => !pending && onClose()}
            disabled={pending}
            aria-label="모달 닫기"
            className="flex items-center justify-center w-[44px] h-[44px] rounded-lg text-[var(--text-muted)] hover:bg-[var(--surface-soft)] transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2 disabled:opacity-40"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        <div className="px-5 py-5 flex flex-col gap-4">
          <p
            id="remove-team-confirm-desc"
            className="text-[length:var(--font-size-label)] leading-relaxed rounded-xl border px-4 py-3 text-[var(--orange700)] bg-[var(--tint-orange)] border-[var(--tint-orange-border)]"
          >
            {fixtureCount > 0
              ? `리그 로스터에서 이 팀을 빼요. 이 팀이 낀 예정 대진 ${fixtureCount}경기도 함께 취소돼요. 되돌리려면 팀을 다시 추가하고 대진을 재생성해야 해요.`
              : '리그 로스터에서 이 팀을 빼요.'}
          </p>
          {fixtureCount > 0 && (
            <label>계속하려면 ‘팀 제외’를 입력해 주세요.
              <input className="tm-input" disabled={pending} value={confirmation} onChange={event => setConfirmation(event.target.value)} />
            </label>
          )}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={pending}
              className="min-h-[44px] rounded-xl border border-[var(--border-strong)] px-4 text-sm font-semibold text-[var(--text-strong)] disabled:opacity-50"
            >
              취소
            </button>
            <button
              ref={initialFocusRef}
              type="button"
              onClick={onConfirm}
              disabled={!canRemove}
              className="min-h-[44px] rounded-xl bg-[var(--button-fill-warning)] px-4 text-sm font-semibold text-white hover:bg-[var(--button-fill-warning-hover)] transition-colors disabled:opacity-50"
            >
              {pending ? '제외하는 중…' : '제외'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function formatPreviewDateTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('ko-KR', {
    year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
  });
}

/**
 * 그룹 B 감사 결함 3 — 최초 생성·재생성 공용 미리보기 패널. DB에 아무것도 쓰지 않은
 * 상태에서 "이 설정으로 만들면 이렇게 된다"를 그대로 보여준다. result가 null이면(아직
 * 안 눌렀거나 직전 생성/재생성이 성공해 초기화됐을 때) 아무것도 렌더하지 않는다.
 */
/**
 * 리그 시작일이 응답에 없을 때의 안내. 대진 생성·미리보기·재생성 버튼이 잠긴 이유를 알린다.
 *
 * 서버가 이 필드를 항상 내려주므로 정상 경로에서는 보이지 않는다 — 구버전 API 를 보고 있을 때만
 * 나온다. 그때 **막지 않으면 요일 선택이 조용히 무시된 채 대진이 만들어진다.**
 * `role="alert"` 로 스크린리더에도 알린다(버튼 disabled 만으로는 이유를 알 수 없다).
 */
function MissingStartsOnNotice() {
  return (
    <p role="alert" className="mt-2 text-sm text-[var(--orange700)]">
      리그 시작일 정보를 불러오지 못했어요. 새로고침해 주세요.
    </p>
  );
}

function FixturePreviewPanel({
  result,
  teamNameById,
}: {
  result: V1PreviewLeagueFixturesResult | null;
  teamNameById: Map<string, string>;
}) {
  if (result === null) return null;
  // timing을 보내면 서버가 경기별 matchday/endAt을 채워준다 — 그때는 flat 테이블 대신
  // 매치데이별 타임라인(B안)로 렌더한다. 레거시 응답(필드 없음)은 기존 테이블 유지.
  const isTimingPreview = result.fixtures.some((fixture) => fixture.matchday !== undefined && fixture.endAt != null);
  return (
    <div className="tm-on-tint rounded-2xl border border-[var(--border)] bg-[var(--surface-soft)] p-4">
      <p className="mb-1 text-sm font-semibold text-[var(--text-strong)]">
        미리보기 — {previewWeekCount(result)}주 · {result.fixtureCount}경기 · 기본 장소 &quot;{result.placeName}&quot;
      </p>
      {result.warnings.length > 0 && (
        <div className="mb-3 flex items-start gap-2 rounded-lg bg-[var(--tint-orange)] px-3 py-2 text-xs text-[var(--orange700)]">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{result.warnings.map((w) => w.message).join(' ')}</span>
        </div>
      )}
      {isTimingPreview ? (
        <div className="max-h-80 overflow-y-auto rounded-lg border border-[var(--border)] bg-[var(--card-surface)]">
          {previewTimingGroups(result.fixtures).map((group) => (
            <div key={group.key}>
              <p className="border-t border-[var(--border)] bg-[var(--surface-soft)] px-3 py-2 text-xs font-semibold text-[var(--text-strong)] first:border-t-0">
                {group.heading}
              </p>
              {group.items.map((fixture, index) => (
                <PreviewTimingRow
                  key={`${fixture.round}-${fixture.homeTeamId}-${fixture.awayTeamId}-${index}`}
                  fixture={fixture}
                  teamNameById={teamNameById}
                  showWeekday={group.showWeekday}
                />
              ))}
            </div>
          ))}
        </div>
      ) : (
        <div className="max-h-64 overflow-y-auto rounded-lg border border-[var(--border)]">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 bg-[var(--card-surface)] text-[var(--text-muted)]">
              <tr>
                <th className="px-3 py-2 font-medium">주차</th>
                <th className="px-3 py-2 font-medium">대진</th>
                <th className="px-3 py-2 font-medium">일시</th>
              </tr>
            </thead>
            <tbody>
              {result.fixtures.map((fixture, index) => (
                <tr key={`${fixture.round}-${fixture.homeTeamId}-${fixture.awayTeamId}-${index}`} className="border-t border-[var(--border)]">
                  <td className="px-3 py-2 text-[var(--text-muted)]">{fixture.week ?? fixture.round}주차</td>
                  <td className="px-3 py-2 text-[var(--text-strong)]">
                    {teamNameById.get(fixture.homeTeamId) ?? '홈팀'} vs {teamNameById.get(fixture.awayTeamId) ?? '원정팀'}
                  </td>
                  <td className="px-3 py-2 text-[var(--text-muted)]">{formatPreviewDateTime(fixture.startAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// 한 주가 여러 경기일에 걸치면 시각 앞에 요일을 붙여 어느 날 경기인지 알린다. 390px 에서 줄바꿈되지 않게 칸을 넓힌다.
function PreviewTimingRow({
  fixture,
  teamNameById,
  showWeekday,
}: {
  fixture: V1PreviewLeagueFixture;
  teamNameById: Map<string, string>;
  showWeekday: boolean;
}) {
  const range = `${formatKstTime(fixture.startAt)}~${fixture.endAt != null ? formatKstTime(fixture.endAt) : ''}`;
  const weekday = showWeekday ? formatKstWeekday(fixture.startAt) : null;
  return (
    <div className="flex items-center gap-3 border-t border-[var(--border)] px-3 py-2 text-xs">
      <span
        className={`${weekday !== null ? 'w-[120px]' : 'w-[96px]'} shrink-0 whitespace-nowrap tabular-nums text-[var(--text-muted)]`}
      >
        {weekday !== null ? `${weekday} ${range}` : range}
      </span>
      <span aria-hidden="true" className="h-5 w-[3px] shrink-0 rounded bg-blue-500/60" />
      <span className="text-[var(--text-strong)]">
        {teamNameById.get(fixture.homeTeamId) ?? '홈팀'} vs {teamNameById.get(fixture.awayTeamId) ?? '원정팀'}
      </span>
    </div>
  );
}

// 대진 timing 입력 4종(종료 시각 + 경기 시간·휴식·하루 경기 수). 생성·재생성 두 폼이 같은
// 마크업을 공유한다 — 부모 grid 안에서 fragment 자식들이 그대로 grid 아이템이 된다.
function FixtureTimingFields({
  idPrefix,
  dayOfWeekUnset,
  endTime,
  onEndTimeChange,
  gameDurationMinutes,
  onGameDurationChange,
  prefilledHint,
  breakMinutes,
  onBreakMinutesChange,
  gamesPerDay,
  gamesPerRound,
  onGamesPerDayChange,
}: {
  idPrefix: string;
  dayOfWeekUnset: boolean;
  endTime: string;
  onEndTimeChange: (value: string) => void;
  gameDurationMinutes: string;
  onGameDurationChange: (value: string) => void;
  /** Set while the duration shows the league's period total; null once the operator edits it. */
  prefilledHint: string | null;
  breakMinutes: string;
  onBreakMinutesChange: (value: string) => void;
  gamesPerDay: string;
  /** 칸을 비웠을 때의 하루 경기 수(한 라운드). */
  gamesPerRound: number;
  onGamesPerDayChange: (value: string) => void;
}) {
  return (
    <>
      <div>
        <label htmlFor={`${idPrefix}-end-time`} className="mb-1 block text-sm font-medium text-[var(--text-strong)]">종료 시각</label>
        <input
          id={`${idPrefix}-end-time`}
          type="time"
          value={endTime}
          onChange={(e) => onEndTimeChange(e.target.value)}
          disabled={dayOfWeekUnset}
          aria-describedby={dayOfWeekUnset ? `${idPrefix}-end-time-hint` : undefined}
          className={`${inputClass} w-full disabled:opacity-50`}
        />
        {dayOfWeekUnset ? (
          <p id={`${idPrefix}-end-time-hint`} className="mt-1 min-h-[2.8em] text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
            요일을 먼저 고르면 바꿀 수 있어요.
          </p>
        ) : null}
      </div>
      <div>
        <label htmlFor={`${idPrefix}-game-duration`} className="mb-1 block text-sm font-medium text-[var(--text-strong)]">경기 시간(분)</label>
        <input
          id={`${idPrefix}-game-duration`}
          type="number"
          min={5}
          max={240}
          placeholder="비우면 기본값"
          value={gameDurationMinutes}
          onChange={(e) => onGameDurationChange(e.target.value)}
          aria-describedby={`${idPrefix}-game-duration-hint`}
          className={`${inputClass} w-full`}
        />
        <p id={`${idPrefix}-game-duration-hint`} className="mt-1 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
          {prefilledHint !== null
            ? `이 리그의 피리어드 설정(${prefilledHint})에서 가져왔어요. 바꾸면 이번 대진에만 적용돼요.`
            : '비우면 경기 설정 시간(전·후반 합계, 단판이면 그 길이)으로 채워요.'}
        </p>
      </div>
      <div>
        <label htmlFor={`${idPrefix}-break-minutes`} className="mb-1 block text-sm font-medium text-[var(--text-strong)]">휴식(분)</label>
        <input
          id={`${idPrefix}-break-minutes`}
          type="number"
          min={0}
          max={120}
          placeholder="0"
          value={breakMinutes}
          onChange={(e) => onBreakMinutesChange(e.target.value)}
          className={`${inputClass} w-full`}
        />
      </div>
      <div>
        <label htmlFor={`${idPrefix}-games-per-day`} className="mb-1 block text-sm font-medium text-[var(--text-strong)]">하루 경기 수</label>
        <input
          id={`${idPrefix}-games-per-day`}
          type="number"
          min={1}
          max={MAX_GAMES_PER_DAY}
          placeholder={gamesPerRound > 0 ? String(gamesPerRound) : undefined}
          value={gamesPerDay}
          onChange={(e) => onGamesPerDayChange(e.target.value)}
          aria-describedby={`${idPrefix}-games-per-day-hint`}
          className={`${inputClass} w-full`}
        />
        <p id={`${idPrefix}-games-per-day-hint`} className="mt-1 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
          모든 팀을 합친 하루 경기 수예요. 비우면 하루에 한 라운드({gamesPerRound}경기)를 치러요.
        </p>
      </div>
    </>
  );
}

// C안: 시간창 역산 제안. 제안이 없더라도 "한 라운드도 못 치르는 창"이면 그 사실을 알려준다 —
// 조용히 사라지면 운영자는 왜 제안이 안 뜨는지 알 수 없다.
function TimingSuggestionRow({
  suggestion,
  showNoFit,
  onApply,
}: {
  suggestion: { gamesPerDay: number; plan: DailyPlan } | null;
  showNoFit: boolean;
  onApply: (games: number) => void;
}) {
  if (suggestion === null) {
    if (!showNoFit) return null;
    return (
      <div className="flex items-start gap-2 rounded-lg bg-[var(--tint-orange)] px-3 py-2 text-xs text-[var(--orange700)]">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <span>이 시간창엔 한 경기도 못 치러요. 종료 시각을 늦추거나 경기 시간·휴식을 줄여주세요.</span>
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-dashed border-[var(--tint-blue-border)] px-3 py-2 text-xs text-[var(--text-strong)]">
      <span>
        이 시간창이면 <b>하루 {suggestion.gamesPerDay}경기</b> 가능해요
        {suggestion.plan.lastGameEndTime !== null && (
          <> — {dayOffsetLabel(suggestion.plan.daysLater)}{suggestion.plan.lastGameEndTime} 종료</>
        )}
      </span>
      <button
        type="button"
        onClick={() => onApply(suggestion.gamesPerDay)}
        className="min-h-[36px] rounded-lg border border-[var(--border-strong)] px-3 text-xs font-semibold text-[var(--text-strong)] hover:border-blue-500 hover:text-[var(--blue700)] transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
      >
        이대로 적용
      </button>
    </div>
  );
}

function formatMinutesLabel(totalMinutes: number) {
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes}분`;
  return minutes === 0 ? `${hours}시간` : `${hours}시간 ${minutes}분`;
}

// B안: 하루 운영 계산 카드 — 현재 폼 값이 만들 하루치 스케줄을 입력 즉시 요약한다.
function DailyPlanCard({ plan }: { plan: DailyPlan }) {
  return (
    <div className="tm-on-tint rounded-2xl border border-[var(--tint-blue-border)] bg-[var(--tint-blue)] p-4">
      <p className="mb-2 text-sm font-semibold text-[var(--text-strong)]">하루 운영 계산</p>
      <dl className="flex flex-wrap gap-x-6 gap-y-2">
        <div>
          <dt className="text-xs text-[var(--text-muted)]">하루 총 경기</dt>
          <dd className="m-0 text-lg font-bold tabular-nums text-[var(--blue700)]">{plan.totalGamesPerDay}경기</dd>
        </div>
        {plan.lastGameEndTime !== null && (
          <div>
            <dt className="text-xs text-[var(--text-muted)]">마지막 경기 종료</dt>
            <dd className="m-0 text-lg font-bold tabular-nums text-[var(--blue700)]">
              {dayOffsetLabel(plan.daysLater)}{plan.lastGameEndTime}
            </dd>
          </div>
        )}
        <div>
          <dt className="text-xs text-[var(--text-muted)]">총 소요</dt>
          <dd className="m-0 text-lg font-bold tabular-nums text-[var(--blue700)]">{formatMinutesLabel(plan.totalMinutes)}</dd>
        </div>
      </dl>
    </div>
  );
}

/**
 * 리그 참가 신청 요약 + 관리 화면 입구.
 *
 * 신청 열기 폼과 신청 목록은 **별도 라우트**
 * `/admin/league-matches/:leagueId/registrations`
 * (`registrations/league-registrations-client.tsx`)에 둔다. 이 파일은 이미
 * 1,400줄이 넘고, 목록은 대회 화면의
 * `RegistrationsTab`(`app/admin/tournaments/[id]/registrations-tab.tsx`)을 재사용하는데
 * 그게 훅을 여덟 개 넘게 쓴다 — 여기 인라인으로 넣으면 이 화면의 기존 테스트가 전부 그 훅들을 목킹해야 한다
 * (실제로 30건이 깨졌다). 관심사도 다르다: 여기는 대진, 저기는 신청이다.
 */
function LeagueRegistrationSummary({
  leagueId,
  status,
  registrationOpen,
  registrationDeadlineAt,
}: {
  leagueId: string;
  /** 리그 저장 상태(`lifecycleStatus`) — 닫혀 있으면 이유를 가른다. */
  status: string | undefined;
  registrationOpen: boolean;
  registrationDeadlineAt: string | null;
}) {
  return (
    <div className="mb-4 rounded-2xl border border-[var(--border)] bg-[var(--card-surface)] p-4">
      <div className="mb-1 flex flex-wrap items-center gap-2">
        <p className="text-sm font-semibold text-[var(--text-strong)]">참가 신청</p>
        {registrationOpen ? (
          <span className="tm-badge tm-badge-blue">신청 받는 중</span>
        ) : (
          <span className="tm-badge tm-badge-grey">신청 안 받는 중</span>
        )}
      </div>
      {/* 받는지는 `registrationOpen`, 닫혔다면 그 이유는 저장 상태가 가른다 — 문장 판정은
          `describeLeagueRegistrationWindow` 한 곳에 있다(신청 관리 화면과 같은 말). */}
      <p className="mb-3 text-xs text-[var(--text-muted)]">
        {describeLeagueRegistrationWindow({ status, registrationOpen, registrationDeadlineAt })}
      </p>
      <Link
        href={`/admin/league-matches/${leagueId}/registrations`}
        className="tm-btn tm-btn-sm tm-btn-outline"
        style={{ minHeight: 44 }}
      >
        신청 관리
      </Link>
    </div>
  );
}

function LeagueVoidDialog({ game, leagueId, close, saved }: {
  game: NonNullable<V1LeagueFixture['game']>;
  leagueId: string;
  close: () => void;
  saved: () => void;
}) {
  const mutation = useVoidResultRevision(game.id, leagueId);
  const revision = game.latestRevision;
  if (!revision) return null;
  return <ReasonModal open title={revision.state === 'VOID' ? '시작 전으로 복구할까요?' : '결과를 무효로 처리할까요?'}
    message="공식 결과를 순위에서 빼고 새 예정 경기로 교체해요. 이전 기록은 이력으로 남아요."
    confirmationText="결과 무효" reasonLabel="처리 사유" confirmLabel="시작 전으로 복구" tone="danger"
    submitting={mutation.isPending} errorMessage={mutation.error ? describeBracketCanvasError(mutation.error, '복구하지 못했어요.') : null}
    onCancel={close} onConfirm={reason => mutation.mutate({ revisionId: revision.id, expectedVersion: game.version, reason, resetToScheduled: true }, { onSuccess: saved })} />;
}
