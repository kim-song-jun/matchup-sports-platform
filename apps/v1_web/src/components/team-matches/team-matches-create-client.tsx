'use client';

import { isSoccerSportCode } from '@/lib/sport-code';
import { focusBelowTopbar } from '@/components/v1-ui/focus-below-topbar';
import { DAY_MS, isoToKstDatetimeLocal, kstDatetimeLocalToIso, kstMidnightMs, toKstDateString } from '@/lib/kst-calendar';

import { useEffect, useMemo, useRef, useState, type SetStateAction } from 'react';
import { useConfirm } from '@/components/v1-ui/confirm-modal';
import { useUnsavedChangesGuard } from '@/components/v1-ui/use-unsaved-changes-guard';
import { useRouter } from 'next/navigation';
import { useBackOrigin } from '@/components/v1-ui/use-back-origin';
import {
  useV1CancelTeamMatch,
  useV1CreateTeamMatch,
  useV1MasterRegions,
  useV1MasterSports,
  useV1MyTeams,
  useV1TeamMatchEdit,
  useV1TeamMatchRuleOptions,
  useV1TeamRecentVenues,
  useV1UpdateTeamMatch,
  useV1UploadImages,
} from '@/hooks/use-v1-api';
import { trackEvent } from '@/lib/analytics';
import { clearExpiringDraft, draftStorageAvailable, readExpiringDraft, writeExpiringDraft } from '@/lib/expiring-draft';
import { extractErrorMessage, extractErrorMessageUnlessGated } from '@/lib/error-message';
import { V1ApiError } from '@/lib/api-client';
import { ErrorState } from '@/components/v1-ui/primitives';
import { PageSkeleton } from '@/components/v1-ui/page-skeleton';
import { readTeamMatchRuleDraft, ruleDraftForOptions, ruleDraftForEdit, ruleDraftMatches, validTeamMatchPeriods, teamMatchEditDraftKey, zeroCostTeamMatchEditDraftKey, readTeamMatchEditDraft } from './team-match-rules-draft';
import { parseCostNote } from './team-match-cost-note';
import { TEAM_MATCH_PERIOD_MINUTES_ERROR } from '@/lib/team-match-periods';
import { parseTeamFoulThresholdInput, TEAM_FOUL_THRESHOLD_ERROR } from '@/lib/team-foul-counter';
import { placeFromEditForm, type PlaceValue } from '@/lib/place';
import { getCreatorProfilePrompt, profileEditHref } from '@/lib/creator-profile';
import { formatTeamMatchLevelRange } from '@/lib/team-match-level-range';
import { toDistrictRegionOptions } from '@/lib/v1-regions';
import { lockedReasonLabel, teamRoleLabel } from '@/lib/v1-status-labels';
import type { V1MyTeam, V1TeamMatchEdit } from '@/types/api';
import { TEAM_MATCH_CANCEL_CONFIRM, teamMatchCancelReasonField } from './team-match-cancel-confirm';
import { TeamMatchCreatePageView } from './team-matches-page';
import type { TeamMatchCreateStep, TeamMatchCreateViewModel } from './team-matches.types';
import { takeRequestedBooking } from './requested-booking';
import { teamMatchStepHref } from './team-matches.routes';
import {
  buildTeamMatchPayloadResult,
  firstIncompleteTeamMatchStep,
  getCompleteTeamMatchSteps,
  getTeamMatchMissingFields,
  getTeamMatchStepErrors,
  normalizeGenderRule,
  toFieldErrorMap,
} from './team-matches.validation';
import { getTeamMatchCreateViewModel } from './team-matches.view-model';

const CREATE_STEP_ORDER: TeamMatchCreateStep[] = ['team', 'sport', 'info', 'condition', 'rules', 'place-time'];
// 진행 표시줄 클릭 이동에서 앞/뒤 판정에 쓴다 — confirm은 필수 필드가 없어
// CREATE_STEP_ORDER(스텝 게이팅 대상)에는 없지만 이동 순서상 마지막 스텝이다.
const FULL_STEP_ORDER: TeamMatchCreateStep[] = [...CREATE_STEP_ORDER, 'confirm'];

const storageKey = 'teameet:v1:team-match-draft:v4';
// v3 는 안 적은 비용을 0 으로 저장했다.
const zeroCostStorageKey = 'teameet:v1:team-match-draft:v3';
const selectionKey = 'teameet:v1:team-match-selection';

type TeamMatchDraft = TeamMatchCreateViewModel['draft'];
type TeamMatchSelection = { teamId: string; sportId: string; regionId: string };

/**
 * The team a team screen asked to create the match for (`?teamId=`). Removed from the address once read so a
 * later refresh restores the persisted selection instead of overriding a team the user picked since.
 */
function takeRequestedTeamId(): string | null {
  const url = new URL(window.location.href);
  const teamId = url.searchParams.get('teamId');
  if (teamId === null) return null;
  url.searchParams.delete('teamId');
  window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
  return teamId || null;
}

export function TeamMatchCreatePageClient({ step }: { step: Exclude<TeamMatchCreateStep, 'edit' | 'edit-rules'> }) {
  const router = useRouter();
  // 마법사에 들어온 화면(origin, 예: 팀 상세) — 첫 단계 취소가 그 화면으로 돌아간다.
  const fromPath = useBackOrigin();
  const { confirm, ConfirmModal } = useConfirm();
  const teams = useV1MyTeams();
  const sports = useV1MasterSports();
  const regions = useV1MasterRegions();
  const createTeamMatch = useV1CreateTeamMatch();
  const createSubmissionRef = useRef(false);
  const uploadImages = useV1UploadImages();
  const [imageUploading, setImageUploading] = useState(false);
  const [draft, setDraft] = usePersistedDraft();
  // 위저드 step이 각각 별도 라우트라 step 이동 시 재마운트된다. 팀/종목/지역 선택을 로컬
  // useState에만 두면 매 step 첫 항목으로 리셋돼(팀 B·풋살 선택→첫 creatable팀·축구로 소실)
  // 잘못된 팀/종목/지역으로 팀매치가 생성된다. draft와 동일하게 localStorage에 영속한다.
  const [selection, setSelection] = useState<TeamMatchSelection>({
    teamId: '',
    sportId: '',
    regionId: '',
  });
  const [selectionHydrated, setSelectionHydrated] = useState(false);
  const [selectionTouched, setSelectionTouched] = useState(false);
  // undefined until read; a ref so a StrictMode effect re-run sees the value the first run already stripped from the URL.
  const requestedTeamIdRef = useRef<string | null | undefined>(undefined);
  const defaultDraftJson = useMemo(() => JSON.stringify(buildDefaultDraft()), []);
  // 마법사 단계는 모두 /team-matches/new 아래 — 단계 사이 이동은 묻지 않는다.
  const { UnsavedChangesModal, confirmLeave } = useUnsavedChangesGuard(
    selectionTouched || JSON.stringify(draft) !== defaultDraftJson,
    { scope: '/team-matches/new', draftSaved: true },
  );
  const [error, setError] = useState<string | null>(null);
  // "다음"/"팀매치 만들기"를 한 번이라도 눌러본 뒤에만 인라인 에러를 보여준다 — 진입하자마자
  // 빈 칸을 전부 orange로 물들이지 않기 위함(스텝별로 별도 라우트라 매 스텝 마운트 시 초기화됨).
  const [attempted, setAttempted] = useState(false);
  const [pendingFocusField, setPendingFocusField] = useState<string | null>(null);
  const myTeams = normalizeMyTeams(teams.data);
  const allMyTeams = myTeams ?? [];
  const creatableTeams = allMyTeams.filter((team) => team.canCreateTeamMatch);
  const regionOptions = toDistrictRegionOptions(regions.data ?? []);

  // 마스터 데이터 준비 후 1회 hydrate: 저장된 선택이 유효하면 우선, 없으면 첫 항목 기본값.
  useEffect(() => {
    if (selectionHydrated || teams.isLoading || !sports.data || regionOptions.length === 0) return;
    // 만료됐거나 깨진 값은 readExpiringDraft가 지우고 null을 준다 → 아래 기본값(첫 팀·첫 지역)
    // 으로 시작한다. 예전에는 만료가 없어 지난번 팀·지역이 새 작성에 그대로 복원됐다.
    const stored = readExpiringDraft<{ teamId?: string; sportId?: string; regionId?: string }>(selectionKey) ?? {};
    // A team's own screen links here with ?teamId=. It wins over the stored selection; one that cannot host
    // a match selects nothing, so Next stays blocked instead of defaulting to a different team.
    if (requestedTeamIdRef.current === undefined) requestedTeamIdRef.current = takeRequestedTeamId();
    const requestedTeamId = requestedTeamIdRef.current;
    const teamId = requestedTeamId
      ? creatableTeams.some((team) => team.teamId === requestedTeamId) ? requestedTeamId : ''
      : stored.teamId && creatableTeams.some((team) => team.teamId === stored.teamId)
        ? stored.teamId
        : creatableTeams[0]?.teamId ?? '';
    const selectedTeam = creatableTeams.find((team) => team.teamId === teamId);
    const sportId = selectedTeam?.sport.sportId ?? '';
    const regionId =
      stored.regionId && regionOptions.some((item) => item.id === stored.regionId)
        ? stored.regionId
        : regionOptions[0]?.id ?? '';
    setSelection({ teamId, sportId, regionId });
    setSelectionHydrated(true);
  }, [teams.isLoading, creatableTeams, sports.data, regionOptions, selectionHydrated]);

  // 선택한 팀이 더 이상 생성 가능 팀이 아니면 첫 creatable 팀으로 교정(원래 가드 보존).
  useEffect(() => {
    if (!selectionHydrated) return;
    const selectedTeam = creatableTeams.find((team) => team.teamId === selection.teamId);
    if (!selectedTeam && selection.teamId) {
      const fallbackTeam = creatableTeams[0];
      setSelection((current) => ({
        ...current,
        teamId: fallbackTeam?.teamId ?? '',
        sportId: fallbackTeam?.sport.sportId ?? '',
      }));
    } else if (selectedTeam && selection.sportId !== selectedTeam.sport.sportId) {
      setSelection((current) => ({ ...current, sportId: selectedTeam.sport.sportId }));
    }
  }, [selectionHydrated, creatableTeams, selection.teamId, selection.sportId]);

  // hydrate 이후 선택 변경을 영속(다음 step 재마운트에서 복원).
  useEffect(() => {
    if (!selectionHydrated) return;
    writeExpiringDraft(selectionKey, selection);
  }, [selection, selectionHydrated]);

  const selectedTeamId = selection.teamId;
  const selectedSportId = selection.sportId;
  const regionId = selection.regionId;
  // #3 1단계: 이 팀이 확정되기 전(team 스텝 hydrate 이전)엔 훅 내부 enabled 게이트로 대기.
  const recentVenues = useV1TeamRecentVenues(selectedTeamId);
  const updateSelection = (updater: (current: TeamMatchSelection) => TeamMatchSelection) => {
    const next = updater(selection);
    if (next.teamId !== selection.teamId || next.sportId !== selection.sportId) {
      setDraft((current) => ({ ...current, rules: undefined }));
    }
    writeExpiringDraft(selectionKey, next);
    setSelection(next);
  };
  const rulesScreen = step === 'rules' || step === 'confirm';
  const ruleOptions = useV1TeamMatchRuleOptions(selectedTeamId, { enabled: selectionHydrated && rulesScreen });
  const ruleDraft = ruleDraftMatches(draft.rules, selectedTeamId, selectedSportId) ? draft.rules : undefined;
  const defaultOnly = ruleOptions.error instanceof V1ApiError && ruleOptions.error.code === 'COMPETITION_PERIODS_UNAVAILABLE';
  useEffect(() => {
    const options = ruleOptions.data;
    if (step !== 'rules' || !ruleOptions.isSuccess || ruleOptions.isFetching || !options
      || options.hostTeamId !== selectedTeamId || options.sportId !== selectedSportId) return;
    if (!ruleDraft || ruleDraft.mode !== 'custom' || ruleDraft.competitionConfigVersionId !== options.competitionConfigVersionId) {
      setDraft((current) => ({ ...current, rules: ruleDraftForOptions(options) }));
    }
  }, [step, ruleOptions.data, ruleOptions.isSuccess, ruleOptions.isFetching, selectedTeamId, selectedSportId, ruleDraft, setDraft]);

  // #1·#2 결정의 공유 소스: 이 ctx로 스텝 게이팅과 최종 제출 결측 필드 안내를 둘 다 계산한다.
  const hasEligibleSelectedTeam = creatableTeams.some((team) => team.teamId === selectedTeamId);
  const validationCtx = { hostTeamId: hasEligibleSelectedTeam ? selectedTeamId : '', sportId: selectedSportId, regionId, draft, requireRules: true };
  const fieldErrors = attempted ? getTeamMatchStepErrors(validationCtx, step) : {};
  const missingFields = attempted && step === 'confirm' ? getTeamMatchMissingFields(validationCtx) : [];
  const completeSteps = getCompleteTeamMatchSteps(validationCtx, CREATE_STEP_ORDER);

  useEffect(() => {
    if (!pendingFocusField) return;
    const el = pendingFocusField === 'grade' || pendingFocusField === 'rules'
      ? document.querySelector<HTMLElement>(`[data-team-match-field="${pendingFocusField}"]`)
      : document.getElementById(`field-${pendingFocusField}`);
    focusBelowTopbar(el);
    setPendingFocusField(null);
  }, [pendingFocusField]);

  // 진행 표시줄 클릭 이동. 뒤로 가는 이동(target <= current)은 항상 허용한다. 앞으로 가는
  // 이동은 target 이전의 모든 스텝을 검증해, 문제가 있으면 target 대신 첫 번째 무효
  // 스텝으로 landing시킨다 — 검증 없이 아무 스텝이나 건너뛸 수 있으면 "다음"을 막는 의미가
  // 없어진다.
  const handleGoToStep = (target: TeamMatchCreateStep) => {
    const targetIndex = FULL_STEP_ORDER.indexOf(target);
    const currentIndex = FULL_STEP_ORDER.indexOf(step);
    if (targetIndex <= currentIndex) {
      router.push(teamMatchStepHref(target));
      return;
    }
    const stepsBeforeTarget = CREATE_STEP_ORDER.slice(0, targetIndex);
    const blockedStep = firstIncompleteTeamMatchStep(validationCtx, stepsBeforeTarget);
    router.push(teamMatchStepHref(blockedStep ?? target));
  };

  const model = buildCreateModel({
    step,
    draft,
    selectedTeamId,
    selectedSportId,
    regionId,
    isLoadingTeams: teams.isLoading,
    teamLoadError: teams.isError ? {
      message: extractErrorMessage(teams.error, '팀 목록을 불러오지 못했어요.'),
      onRetry: () => { void teams.refetch(); },
    } : undefined,
    teams: allMyTeams.map((team) => ({
      id: team.teamId,
      name: team.name,
      sport: team.sport.name,
      members: team.memberCount,
      role: teamRoleLabel(team.role) ?? '멤버',
      disabled: !team.canCreateTeamMatch,
    })),
    sports: sports.data
      ?.filter((sport) => sport.id === creatableTeams.find((team) => team.teamId === selectedTeamId)?.sport.sportId)
      .map((sport) => ({ id: sport.id, name: sport.name })) ?? [],
    regions: regionOptions,
    error,
    fieldErrors,
    missingFields: missingFields.length > 0 ? missingFields : undefined,
    completeSteps,
    recentVenues: recentVenues.data?.items,
    submitting: createTeamMatch.isPending || imageUploading,
    primaryBlocked: rulesScreen && (ruleOptions.isFetching || (!ruleOptions.data && !defaultOnly)
      || (ruleOptions.isError && !(defaultOnly && ruleDraft?.mode === 'default'))),
    rules: {
      periods: ruleDraft?.periods ?? null,
      twoPeriodDefaults: ruleOptions.data?.twoPeriodDefaults,
      loading: ruleOptions.isLoading,
      error: ruleOptions.isError ? extractErrorMessage(ruleOptions.error, '경기 규칙을 불러오지 못했어요.') : null,
      validationError: fieldErrors.rules && ruleDraft?.mode === 'custom' && !validTeamMatchPeriods(ruleDraft.periods)
        ? fieldErrors.rules + '. ' + TEAM_MATCH_PERIOD_MINUTES_ERROR : fieldErrors.rules,
      allowDefaultChoice: defaultOnly,
      defaultSelected: ruleDraft?.mode === 'default',
      onKeepDefault: () => setDraft((current) => ({ ...current, rules: { hostTeamId: selectedTeamId, sportId: selectedSportId,
        competitionConfigVersionId: null, mode: 'default', periods: null, confirmed: false } })),
      retryPending: ruleOptions.isFetching,
      onRetry: () => { void ruleOptions.refetch(); },
      onChange: (periods) => {
        const options = ruleOptions.data;
        if (!options || options.hostTeamId !== selectedTeamId || options.sportId !== selectedSportId) return;
        setDraft((current) => ({ ...current, rules: { ...ruleDraftForOptions(options), periods, confirmed: false } }));
      },
      // 팀 파울은 풋살 규칙이라 축구 친선에는 칸을 두지 않는다.
      teamFoulThreshold: isSoccerSportCode(sports.data?.find((sport) => sport.id === selectedSportId)?.code) ? undefined : {
        value: draft.teamFoulThreshold ?? '',
        error: fieldErrors.teamFoulThreshold,
        onChange: (value) => setDraft((current) => ({ ...current, teamFoulThreshold: value })),
      },
    },
    imageUploading,
    uploadImage: async (file) => {
      setImageUploading(true);
      try {
        const result = await uploadImages.mutateAsync([file]);
        const url = result.urls[0];
        if (!url) throw new Error('이미지를 업로드하지 못했어요.');
        return url;
      } finally {
        setImageUploading(false);
      }
    },
    onSelectTeam: (teamName) => {
      const team = myTeams?.find((item) => item.name === teamName);
      if (team?.canCreateTeamMatch) {
        setSelectionTouched(true);
        updateSelection((current) => ({
          ...current,
          teamId: team.teamId,
          sportId: team.sport.sportId,
        }));
      }
    },
    onSelectSport: (sportName) => {
      const sport = sports.data?.find((item) => item.name === sportName);
      if (!sport) return;
      setSelectionTouched(true);
      updateSelection((current) => ({ ...current, sportId: sport.id }));
    },
    onFieldChange: (field, value) => setDraft((current) => ({ ...current, [field]: value })),
    onRegionChange: (value) => {
      setSelectionTouched(true);
      updateSelection((current) => ({ ...current, regionId: value }));
    },
    onBack: () => {
      if (step !== 'team') {
        router.push(previousHref(step));
        return;
      }
      void confirmLeave().then((leave) => {
        if (leave) router.push(fromPath ?? previousHref(step));
      });
    },
    onGoToStep: handleGoToStep,
    onNext: () => {
      if (step === 'rules') {
        const supported = ruleDraft?.mode === 'custom' && validTeamMatchPeriods(ruleDraft.periods)
          && ruleOptions.data?.competitionConfigVersionId === ruleDraft.competitionConfigVersionId && !ruleOptions.isError;
        const preserveDefault = defaultOnly && ruleDraft?.mode === 'default';
        if (!ruleDraft || (!supported && !preserveDefault) || ruleOptions.isFetching) {
          setAttempted(true);
          setPendingFocusField('rules');
          return;
        }
        // 팀 파울 기준은 선택값이지만 입력했다면 범위 안이어야 다음 단계로 간다.
        if (parseTeamFoulThresholdInput(draft.teamFoulThreshold ?? '') === 'invalid') {
          setAttempted(true);
          setPendingFocusField('teamFoulThreshold');
          return;
        }
        setDraft((current) => ({ ...current, rules: { ...ruleDraft, confirmed: true } }));
        router.push(nextHref(step));
        return;
      }
      // 팀 스텝의 데이터 준비·권한 게이트는 TeamMatchCreatePageView의 disabled CTA와
      // 이 방어 가드가 함께 보장한다. 그 외 스텝은 클릭 시 필수 필드를 로컬 검증한다.
      const errors = getTeamMatchStepErrors(validationCtx, step);
      const firstInvalidField = Object.keys(errors)[0];
      if (firstInvalidField) {
        setAttempted(true);
        setPendingFocusField(firstInvalidField);
        return;
      }
      router.push(nextHref(step));
    },
    onSubmit: () => {
      // 상태가 갱신되기 전 연속 클릭도 같은 저장 요청으로 묶어요.
      if (createSubmissionRef.current || createTeamMatch.isPending || ruleOptions.isFetching || imageUploading) return;
      const ruleCurrent = ruleDraft?.mode === 'custom' && ruleOptions.data?.competitionConfigVersionId === ruleDraft.competitionConfigVersionId
        && !ruleOptions.isError;
      if (!ruleCurrent && !(defaultOnly && ruleDraft?.mode === 'default')) {
        setAttempted(true);
        setError(ruleOptions.isError ? extractErrorMessage(ruleOptions.error, '경기 규칙을 확인해 주세요.') : '경기 규칙을 다시 확인해 주세요.');
        return;
      }
      setError(null);
      const payloadResult = buildTeamMatchPayloadResult(draft, selectedTeamId, selectedSportId, regionId, undefined, true);
      if (payloadResult.missingFields) {
        // #2: 하드코딩된 고정 문구 대신 실제 결측 필드만 지목 — model.form.missingFields로 전달되고
        // ConfirmStep이 각 항목을 해당 스텝 링크와 함께 렌더링한다.
        setAttempted(true);
        return;
      }
      createSubmissionRef.current = true;
      createTeamMatch.mutate(payloadResult.payload, {
        onSuccess: (result) => {
          clearExpiringDraft(storageKey);
          clearExpiringDraft(selectionKey);
          trackEvent('team_match_create_complete', {});
          router.push(result.detailRoute || `/team-matches/${result.teamMatchId}`);
        },
        onError: (err) => {
          createSubmissionRef.current = false;
          const prompt = getCreatorProfilePrompt(err, '팀매치');
          if (prompt) {
            setError(prompt);
            void confirm({
              title: '프로필 정보가 필요해요',
              message: prompt,
              confirmLabel: '프로필 수정',
            }).then(async (ok) => {
              // A saved draft survives the trip to the profile; without storage it would be lost, so ask then.
              if (ok && (draftStorageAvailable() || (await confirmLeave()))) router.push(profileEditHref('/team-matches/new/confirm'));
            });
            return;
          }
          // 안내 창이 따로 뜨는 게이트(휴대폰 인증 등) 오류는 배너에 겹쳐 그리지 않는다(null).
          setError(extractErrorMessageUnlessGated(err, '팀매치를 만들 수 없어요. 다시 시도해 주세요.'));
        },
      });
    },
  });

  return (
    <>
      <TeamMatchCreatePageView model={model} />
      {ConfirmModal}
      {UnsavedChangesModal}
    </>
  );
}

export function TeamMatchEditPageClient({ teamMatchId, rulesStep = false }: { teamMatchId: string; rulesStep?: boolean }) {
  const router = useRouter();
  // 들어온 화면(origin, 보통 상세)이 있으면 취소·저장 뒤 그 화면으로 돌아간다.
  const fromDetail = useBackOrigin();
  const detailHref = fromDetail ?? `/team-matches/${teamMatchId}`;
  const { confirmWithReason, ConfirmModal } = useConfirm();
  const editQuery = useV1TeamMatchEdit(teamMatchId);
  const teams = useV1MyTeams();
  const sports = useV1MasterSports();
  const regions = useV1MasterRegions();
  const updateTeamMatch = useV1UpdateTeamMatch(teamMatchId);
  const editSubmissionRef = useRef(false);
  const cancelTeamMatch = useV1CancelTeamMatch(teamMatchId);
  const uploadImages = useV1UploadImages();
  const [imageUploading, setImageUploading] = useState(false);
  const [draft, setDraft] = useState<TeamMatchDraft>(() => buildDefaultDraft());
  const [selectedTeamId, setSelectedTeamId] = useState('');
  const [selectedSportId, setSelectedSportId] = useState('');
  const [regionId, setRegionId] = useState('');
  const [version, setVersion] = useState('');
  const [error, setError] = useState<string | null>(null);
  // "변경사항 저장"을 한 번이라도 눌러본 뒤에만 인라인 에러를 보여준다(#1과 동일한 UX 원칙).
  const [editAttempted, setEditAttempted] = useState(false);
  const [editTouched, setEditTouched] = useState(false);
  const { UnsavedChangesModal, confirmLeave } = useUnsavedChangesGuard(editTouched,
    { scope: '/team-matches/' + teamMatchId + '/edit', draftSaved: true });
  const [editRulesChanged, setEditRulesChanged] = useState(false);
  const editDraftRef = useRef(draft);
  const editIdentityRef = useRef('');
  const editStorageKey = teamMatchEditDraftKey(teamMatchId);
  const editRuleOptions = useV1TeamMatchRuleOptions(editQuery.data?.form.hostTeamId ?? '',
    { enabled: rulesStep && editQuery.data?.teamMatchId === teamMatchId && editQuery.data.rulesEditable });
  const persistEditDraft = (nextDraft: TeamMatchDraft, nextRegion = regionId, rulesChanged = editRulesChanged, touched = true) => {
    editDraftRef.current = nextDraft;
    setDraft(nextDraft);
    setEditTouched(touched);
    setEditRulesChanged(rulesChanged);
    if (!editQuery.data || editQuery.data.teamMatchId !== teamMatchId || !version) return;
    writeExpiringDraft(editStorageKey, { teamMatchId, version,
      competitionConfigVersionId: editQuery.data.competitionConfigVersionId,
      regionId: nextRegion, draft: nextDraft, rulesChanged, touched });
  };
  const myTeams = normalizeMyTeams(teams.data) ?? [];
  const currentTeam = myTeams.find((team) => team.teamId === editQuery.data?.form.hostTeamId);
  const teamOptions = editQuery.data
    ? [{
        id: editQuery.data.form.hostTeamId,
        name: currentTeam?.name ?? '현재 팀',
        sport: currentTeam?.sport.name ?? '현재 종목',
        members: currentTeam?.memberCount ?? 0,
        role: teamRoleLabel(currentTeam?.role) ?? '매니저',
      }]
    : [];
  const sportOptions = sports.data
    ?.filter((sport) => sport.id === editQuery.data?.form.sportId)
    .map((sport) => ({ id: sport.id, name: sport.name }))
    ?? (editQuery.data ? [{ id: editQuery.data.form.sportId, name: '현재 종목' }] : []);
  const regionOptions = toDistrictRegionOptions(regions.data ?? []);
  const editRegionOptions = regionOptions.length > 0
    ? regionOptions
    : editQuery.data
      ? [{ id: editQuery.data.form.regionId, name: '현재 지역' }]
      : [];

  useEffect(() => {
    const edit = editQuery.data;
    if (!edit || edit.teamMatchId !== teamMatchId) return;
    const identity = edit.teamMatchId + ':' + edit.version + ':' + edit.competitionConfigVersionId;
    if (editIdentityRef.current === identity) return;
    migrateZeroCostEditDraft(edit);
    const stored = readExpiringDraft<unknown>(editStorageKey);
    const restored = readTeamMatchEditDraft(stored, edit);
    if (stored !== null && !restored) clearExpiringDraft(editStorageKey);
    const nextDraft = restored?.draft ?? draftFromTeamMatchEdit(edit);
    editDraftRef.current = nextDraft;
    editIdentityRef.current = identity;
    setDraft(nextDraft);
    setSelectedTeamId(edit.form.hostTeamId);
    setSelectedSportId(edit.form.sportId);
    setRegionId(restored?.regionId ?? edit.form.regionId);
    setVersion(edit.version);
    setEditRulesChanged(restored?.rulesChanged ?? false);
    setEditTouched(restored?.touched ?? false);
  }, [editQuery.data, editStorageKey, teamMatchId]);

  // #2: edit 화면은 스텝 구분이 없는 한 화면이라 getTeamMatchMissingFields 를 그대로
  // 평탄화(toFieldErrorMap)해서 각 CreateField 아래 인라인 에러로 붙인다.
  const editCtx = { hostTeamId: selectedTeamId, sportId: selectedSportId, regionId, draft, existingDeadlineAt: editQuery.data?.form.deadlineAt };
  const editMissingFields = editAttempted ? getTeamMatchMissingFields(editCtx) : [];
  const editFieldErrors = toFieldErrorMap(editMissingFields);
  const savedHalfPeriods = editQuery.data?.teamMatchId === teamMatchId && editQuery.data.rulesEditable
    && editQuery.data.version === version && editQuery.data.form.periods?.length === 2
    && validTeamMatchPeriods(editQuery.data.form.periods) ? editQuery.data.form.periods : null;

  const model = buildCreateModel({
    step: rulesStep ? 'edit-rules' : 'edit',
    draft,
    selectedTeamId,
    selectedSportId,
    regionId,
    teams: teamOptions,
    sports: sportOptions,
    regions: editRegionOptions,
    rules: {
      periods: draft.rules?.periods ?? editQuery.data?.form.periods ?? null,
      twoPeriodDefaults: savedHalfPeriods ?? editRuleOptions.data?.twoPeriodDefaults,
      loading: editRuleOptions.isLoading,
      error: editRuleOptions.isError ? extractErrorMessage(editRuleOptions.error, '경기 규칙을 불러오지 못했어요.') : null,
      validationError: editAttempted && !validTeamMatchPeriods(draft.rules?.periods) ? TEAM_MATCH_PERIOD_MINUTES_ERROR : undefined,
      lockedReason: editQuery.data?.rulesEditable === false ? ruleLockedMessage(editQuery.data.rulesLockedReason) : null,
      retryPending: editRuleOptions.isFetching,
      onRetry: () => { void editRuleOptions.refetch(); },
      onChange: (periods) => {
        if (!editQuery.data?.rulesEditable || !draft.rules) return;
        const rules = { ...draft.rules, periods, confirmed: false };
        const changed = JSON.stringify(periods) !== JSON.stringify(editQuery.data.form.periods);
        persistEditDraft({ ...editDraftRef.current, rules }, regionId, changed);
      },
      // 팀 파울은 풋살 규칙이라 축구 친선에는 칸을 두지 않는다.
      teamFoulThreshold: isSoccerSportCode(sports.data?.find((sport) => sport.id === selectedSportId)?.code) ? undefined : {
        value: draft.teamFoulThreshold ?? '',
        error: editAttempted && parseTeamFoulThresholdInput(draft.teamFoulThreshold ?? '') === 'invalid' ? TEAM_FOUL_THRESHOLD_ERROR : undefined,
        // 경기 시간(periods)과 따로 저장되는 값이라 규칙이 잠겨 있어도 바꿀 수 있다.
        onChange: (value) => persistEditDraft({ ...editDraftRef.current, teamFoulThreshold: value }, regionId, editRulesChanged),
      },
    },
    primaryBlocked: rulesStep && editQuery.data?.rulesEditable === true
      && (editRuleOptions.isFetching || editRuleOptions.isError || !editRuleOptions.data),
    onOpenRules: () => {
      if (!editQuery.data || editQuery.data.teamMatchId !== teamMatchId || !version) return;
      persistEditDraft(editDraftRef.current, regionId, editRulesChanged, editTouched);
      router.push('/team-matches/' + teamMatchId + '/edit/rules');
    },
    error: editQuery.isError ? '수정 권한이 없거나 팀매치를 불러오지 못했어요.' : error,
    lockedReason: editQuery.data?.editable === false
      ? lockedReasonLabel(editQuery.data.lockedReason ?? '')
      : null,
    submitting: editQuery.isLoading || updateTeamMatch.isPending || cancelTeamMatch.isPending || imageUploading,
    imageUploading,
    fieldErrors: editFieldErrors,
    uploadImage: async (file) => {
      setImageUploading(true);
      try {
        const result = await uploadImages.mutateAsync([file]);
        const url = result.urls[0];
        if (!url) throw new Error('이미지를 업로드하지 못했어요.');
        return url;
      } finally {
        setImageUploading(false);
      }
    },
    onSelectTeam: () => undefined,
    onSelectSport: () => undefined,
    onFieldChange: (field, value) => persistEditDraft({ ...editDraftRef.current, [field]: value }),
    onRegionChange: (value) => {
      setRegionId(value);
      persistEditDraft(editDraftRef.current, value);
    },
    onBack: () => {
      if (rulesStep) {
        router.push('/team-matches/' + teamMatchId + '/edit');
        return;
      }
      void confirmLeave().then((leave) => {
        if (leave) router.push(detailHref);
      });
    },
    onNext: () => {
      if (!editQuery.data?.rulesEditable) {
        router.push('/team-matches/' + teamMatchId + '/edit');
        return;
      }
      if (!draft.rules || !validTeamMatchPeriods(draft.rules.periods) || editRuleOptions.isError
        || !editRuleOptions.data || editRuleOptions.data.hostTeamId !== editQuery.data.form.hostTeamId
        || editRuleOptions.data.sportId !== editQuery.data.form.sportId
        || draft.rules.competitionConfigVersionId !== editQuery.data.competitionConfigVersionId || editRuleOptions.isFetching) {
        setEditAttempted(true);
        return;
      }
      persistEditDraft({ ...editDraftRef.current, rules: { ...draft.rules, confirmed: true } });
      router.push('/team-matches/' + teamMatchId + '/edit');
    },
    onSubmit: () => {
      // 상태가 갱신되기 전 연속 클릭도 같은 저장 요청으로 묶어요.
      if (editSubmissionRef.current || updateTeamMatch.isPending || cancelTeamMatch.isPending || imageUploading) return;
      setError(null);
      if (!editQuery.data || editQuery.data.teamMatchId !== teamMatchId || version !== editQuery.data.version
        || (editRulesChanged && !editQuery.data.rulesEditable)) {
        setError('최신 경기 정보와 수정 가능 여부를 확인해 주세요.');
        return;
      }
      const payloadDraft = editRulesChanged ? draft : { ...draft, rules: undefined };
      const payloadResult = buildTeamMatchPayloadResult(payloadDraft, selectedTeamId, selectedSportId, regionId, editQuery.data.form.deadlineAt, false, editQuery.data.form.costNote);
      if (payloadResult.missingFields || !version) {
        // #2: 실제 결측 필드만 지목 — 각 CreateField 아래 인라인 에러로 표시되고,
        // 상단 배너는 몇 개가 비어 있는지만 간단히 안내한다(중복 문구 방지).
        setEditAttempted(true);
        setError(
          payloadResult.missingFields
            ? `${payloadResult.missingFields.length}개 항목을 확인해 주세요.`
            : '수정에 필요한 팀매치 정보를 확인해 주세요.',
        );
        return;
      }
      editSubmissionRef.current = true;
      updateTeamMatch.mutate(
        { ...payloadResult.payload, version },
        {
          onSuccess: (result) => { clearExpiringDraft(editStorageKey); router.push(fromDetail ?? (result.detailRoute || `/team-matches/${teamMatchId}`)); },
          onError: (err) => { editSubmissionRef.current = false; setError(extractErrorMessageUnlessGated(err, '팀매치를 수정할 수 없어요. 다시 시도해 주세요.')); },
        },
      );
    },
    onCancel: async () => {
      if (updateTeamMatch.isPending || cancelTeamMatch.isPending) return;
      // 되돌리는 API가 없는 파괴적 동작 — 신청자 전원이 cancelled_by_host로 넘어가고
      // 알림도 나간다. '변경사항 저장' 바로 아래 붙은 버튼이라 오탭 가능성이 높으므로
      // 확인 없이 즉시 실행하지 않는다.
      const reason = await confirmWithReason({ ...TEAM_MATCH_CANCEL_CONFIRM, tone: 'danger', reason: teamMatchCancelReasonField(editQuery.data?.editable === false) });
      if (reason === null) return;
      setError(null);
      cancelTeamMatch.mutate(
        { reason: reason || null },
        {
          // 취소한 친선 팀매치는 상세가 404 라, 상세 화면의 취소와 같이 목록으로 보낸다.
          onSuccess: () => { clearExpiringDraft(editStorageKey); router.replace('/team-matches'); },
          onError: (err) => setError(extractErrorMessageUnlessGated(err, '팀매치를 취소할 수 없어요. 다시 시도해 주세요.')),
        },
      );
    },
    submitLabel: rulesStep ? editQuery.data?.rulesEditable ? '설정 적용' : '수정 화면으로' : '변경사항 저장',
    backHref: detailHref,
  });

  if (editQuery.isLoading || (!editQuery.data && !editQuery.isError)) return <PageSkeleton variant="form" />;
  if (editQuery.isError || editQuery.data?.teamMatchId !== teamMatchId) {
    return <ErrorState title="팀매치를 불러오지 못했어요" message={extractErrorMessage(editQuery.error, '수정 권한과 경기 정보를 확인해 주세요.')}
      onRetry={() => { void editQuery.refetch(); }} retryPending={editQuery.isFetching} back={{ href: detailHref, label: '경기 상세로' }} />;
  }

  return (
    <>
      <TeamMatchCreatePageView model={model} />
      {ConfirmModal}
      {UnsavedChangesModal}
    </>
  );
}

function buildCreateModel({
  step,
  draft,
  selectedTeamId,
  selectedSportId,
  regionId,
  isLoadingTeams,
  teams,
  sports,
  regions,
  error,
  lockedReason,
  submitting,
  imageUploading,
  uploadImage,
  onSelectTeam,
  onSelectSport,
  onFieldChange,
  onRegionChange,
  onBack,
  onNext,
  onGoToStep,
  onSubmit,
  onCancel,
  submitLabel,
  backHref,
  fieldErrors,
  missingFields,
  completeSteps,
  recentVenues,
  teamLoadError,
  rules,
  onOpenRules,
  primaryBlocked,
}: {
  step: TeamMatchCreateStep;
  draft: TeamMatchDraft;
  selectedTeamId: string;
  selectedSportId: string;
  regionId: string;
  isLoadingTeams?: boolean;
  rules?: TeamMatchCreateViewModel['rules'];
  onOpenRules?: () => void;
  primaryBlocked?: boolean;
  teamLoadError?: { message: string; onRetry: () => void };
  teams: Array<{ id: string; name: string; sport: string; members: number; role: string; disabled?: boolean }>;
  sports: Array<{ id: string; name: string }>;
  regions: Array<{ id: string; name: string; shortName?: string; parentName?: string }>;
  error?: string | null;
  lockedReason?: string | null;
  submitting?: boolean;
  imageUploading?: boolean;
  uploadImage?: (file: File) => Promise<string>;
  onSelectTeam: (teamName: string) => void;
  onSelectSport: (sportName: string) => void;
  onFieldChange: (field: keyof TeamMatchDraft, value: string | number | string[] | PlaceValue | null) => void;
  onRegionChange: (regionId: string) => void;
  onBack: () => void;
  onNext: () => void;
  onGoToStep?: (step: TeamMatchCreateStep) => void;
  onSubmit: () => void;
  onCancel?: () => void;
  submitLabel?: string;
  backHref?: string;
  /** #1·#2: 스텝별 즉시 검증(create)과 결측 필드 안내(create/edit)가 공유하는 필드 → 문구 맵. */
  fieldErrors?: Partial<Record<string, string>>;
  /** #2: confirm(create)/edit 제출 시도에서 실제로 비어 있는 필드 — ConfirmStep 배너가 렌더. */
  missingFields?: NonNullable<TeamMatchCreateViewModel['form']>['missingFields'];
  /** CreateProgress 체크 배지 — 이 스텝들의 필수 필드는 이미 다 채워졌다는 뜻. */
  completeSteps?: TeamMatchCreateStep[];
  /** #3 1단계: 장소 입력창 포커스 시 칩으로 노출할, 이 팀이 호스트로 쓴 최근 장소. */
  recentVenues?: NonNullable<TeamMatchCreateViewModel['form']>['recentVenues'];
}): TeamMatchCreateViewModel {
  const fallback = getTeamMatchCreateViewModel(step);
  const selectedTeam = teams.find((team) => team.id === selectedTeamId);
  const selectedSport = sports.find((sport) => sport.id === selectedSportId);

  return {
    ...fallback,
    backHref,
    rules,
    onOpenRules,
    selectedTeam: selectedTeam?.name ?? '',
    selectedSport: selectedSport?.name ?? '',
    isLoadingTeams,
    teamLoadError,
    teams: teams.map((team) => ({ name: team.name, sport: team.sport, members: team.members, role: team.role, selected: team.id === selectedTeamId, disabled: team.disabled })),
    sports: sports.map((sport) => sport.name),
    draft,
    form: {
      selectedTeamId,
      selectedSportId,
      regionId,
      regions,
      onSelectTeam,
      onSelectSport,
      onFieldChange,
      onRegionChange,
      onBack,
      onNext,
      onGoToStep,
      onSubmit,
      onCancel,
      submitLabel,
      submitting,
      primaryBlocked,
      imageUploading,
      uploadImage,
      error,
      lockedReason,
      fieldErrors,
      missingFields,
      completeSteps,
      recentVenues,
    },
  };
}

/** 장소 필드가 `venue`/`address` 문자열이던 시절의 저장 초안. */
type StoredTeamMatchDraft = Partial<TeamMatchDraft> & { venue?: string; address?: string };

function usePersistedDraft() {
  const [draft, setDraft] = useState<TeamMatchDraft>(() => buildDefaultDraft());
  const draftRef = useRef(draft);

  useEffect(() => {
    // 하루가 지난 드래프트는 readExpiringDraft가 알아서 버린다 — 예전에는 만료가 없어
    // 며칠 전 작성하다 만 내용이 새 팀매치 작성 화면에 그대로 되살아났다.
    migrateZeroCostDraft();
    // 대관 확정 화면에서 왔으면 그 구장·시간이 저장해 둔 초안보다 앞선다.
    const requested = takeRequestedBooking();
    const saved = readExpiringDraft<StoredTeamMatchDraft>(storageKey);
    if (saved === null && !requested) return;
    const stored: StoredTeamMatchDraft = saved ?? {};
    // 저장소의 JSON은 타입 선언과 무관하다. 누락된 예전 필드는 기본값으로 두되,
    // 잘못된 등급은 확인 화면에서도 안전하게 표시하고 재선택 전 저장을 막는다.
    const defaults = buildDefaultDraft();
    const grade = stored.grade === undefined
      ? defaults.grade
      : typeof stored.grade === 'string' ? stored.grade : '등급을 다시 선택해 주세요';
    const { venue: legacyVenue, address: legacyAddress, ...current } = stored;
    const legacyName = legacyVenue?.trim();
    const place = current.place ?? (legacyName ? { kind: 'manual' as const, name: legacyName, address: legacyAddress?.trim() || null } : null);
    const hydrated = normalizeDraftDate({ ...defaults, ...current, place, grade, rules: readTeamMatchRuleDraft(current.rules), ...requested });
    if (requested) writeExpiringDraft(storageKey, hydrated);
    draftRef.current = hydrated;
    setDraft(hydrated);
  }, []);

  const setPersistedDraft = (action: SetStateAction<TeamMatchDraft>) => {
    const next = typeof action === 'function' ? action(draftRef.current) : action;
    // React state updater도 route 이동 뒤로 지연될 수 있으므로 ref에서 즉시 계산·저장한 뒤
    // 화면 상태를 갱신한다. 그래야 마지막 입력 직후 다음 step으로 이동해도 값이 보존된다.
    draftRef.current = next;
    writeExpiringDraft(storageKey, next);
    setDraft(next);
  };

  return [draft, setPersistedDraft] as const;
}

function migrateZeroCostDraft() {
  const stored = readExpiringDraft<StoredTeamMatchDraft>(zeroCostStorageKey);
  if (stored === null) return;
  const unset = stored.cost === 0 && stored.opponentCost === 0;
  writeExpiringDraft(storageKey, unset ? { ...stored, cost: null, opponentCost: null } : stored);
  clearExpiringDraft(zeroCostStorageKey);
}

// 옛 0 이 직접 적은 값인지 알 수 없어 비용만 저장된 매치의 값으로 되돌린다.
function migrateZeroCostEditDraft(edit: V1TeamMatchEdit) {
  const legacyKey = zeroCostTeamMatchEditDraftKey(edit.teamMatchId);
  const stored = readExpiringDraft<{ draft?: Partial<TeamMatchDraft> }>(legacyKey);
  if (stored === null) return;
  writeExpiringDraft(teamMatchEditDraftKey(edit.teamMatchId), {
    ...stored,
    draft: { ...stored.draft, ...parseCostNote(edit.form.costNote) },
  });
  clearExpiringDraft(legacyKey);
}

function buildDefaultDraft(): TeamMatchDraft {
  return {
    ...getTeamMatchCreateViewModel('team').draft,
    date: toKstDateString(new Date(Date.now() + 7 * DAY_MS)),
    startTime: '',
    endTime: '',
  };
}

function normalizeDraftDate(draft: TeamMatchDraft): TeamMatchDraft {
  // 위저드 각 스텝은 별도 라우트라 '이전'만 눌러도 이 컴포넌트가 재마운트되고, 그때마다
  // usePersistedDraft의 useEffect가 이 함수를 다시 태운다. 시작 시간을 아직 입력하지 않은
  // 상태(startTime === '')에서 빈 값을 18:00으로 가정해 판정하면, 저녁 18시 이후에 스텝만
  // 왕복해도 "오늘"이 이미 지난 시각으로 오판돼 사용자가 고른 날짜가 조용히 일주일 뒤로
  // 리셋된다(같은 세션 안의 정상 왕복인데도). 시작 시간이 아직 없으면 시:분이 아니라
  // 날짜(당일 자정 기준) 단위로만 지난 초안인지 판단한다 — 오늘 이후는 전부 유효.
  if (draft.startTime) {
    const startsAt = kstDatetimeLocalToIso(`${draft.date}T${draft.startTime}`);
    if (startsAt && Date.parse(startsAt) > Date.now()) return draft;
  } else {
    // 날짜가 깨졌으면 kstMidnightMs 가 NaN 이라 비교가 거짓이 된다 → 기본값으로 되돌린다.
    if (kstMidnightMs(draft.date) >= kstMidnightMs(toKstDateString(new Date()))) return draft;
  }

  const fallback = buildDefaultDraft();
  return {
    ...draft,
    date: fallback.date,
    startTime: fallback.startTime,
    endDate: '',
    endTime: fallback.endTime,
  };
}

export function draftFromTeamMatchEdit(edit: V1TeamMatchEdit): TeamMatchDraft {
  // 저장된 인스턴트를 KST 벽시계(날짜·시간)로 펼친다.
  const start = isoToKstDatetimeLocal(edit.form.startsAt);
  const end = isoToKstDatetimeLocal(edit.form.endsAt);
  const deadline = isoToKstDatetimeLocal(edit.form.deadlineAt);
  const costs = parseCostNote(edit.form.costNote);
  const hasStructuredConditions =
    Boolean(edit.form.matchFormat) || (edit.form.matchStyle?.length ?? 0) > 0 || Boolean(edit.form.uniformColor);
  // 레거시 폴백: 구조화 컬럼 3종이 전부 비어 있는 미백필 row(예전 rulesText 자유텍스트만
  // 있던 row)만 rulesText를 다시 파싱한다. 백필 CLI 실행 후에는 이 분기를 타지 않는다.
  const legacy = hasStructuredConditions ? null : parseLegacyConditions(edit.form.rulesText);

  return {
    rules: ruleDraftForEdit(edit),
    ...buildDefaultDraft(),
    title: edit.form.title,
    description: edit.form.description ?? '',
    grade: formatTeamMatchLevelRange(edit.form.minLevelCode, edit.form.maxLevelCode) || legacy?.grade || '',
    format: edit.form.matchFormat ?? legacy?.format ?? '',
    style: edit.form.matchStyle?.length ? edit.form.matchStyle : legacy?.style ?? [],
    uniform: edit.form.uniformColor ?? legacy?.uniform ?? '',
    gender: normalizeGenderRule(edit.form.genderRule),
    imageUrl: edit.form.imageUrl ?? '',
    listImageUrl: edit.form.listImageUrl ?? '',
    cost: costs.cost,
    opponentCost: costs.opponentCost,
    place: placeFromEditForm(edit.form),
    date: start.slice(0, 10),
    startTime: start.slice(11, 16),
    endDate: end.slice(0, 10),
    endTime: end.slice(11, 16),
    deadlineDate: deadline.slice(0, 10),
    deadlineTime: deadline.slice(11, 16),
    teamFoulThreshold: edit.form.teamFoulThreshold == null ? '' : String(edit.form.teamFoulThreshold),
  };
}

// buildTeamMatchMutationPayload는 team-matches.validation.ts의 buildTeamMatchPayloadResult로
// 이관됐다(위저드 스텝 게이팅 리팩터, PR #293) — matchFormat/matchStyle/uniformColor 구조화
// 컬럼 기록은 그 함수에 포팅돼 있다. normalizeGenderRule도 같은 파일에서 import해 쓴다
// (defaultGenderRule은 이제 이 파일이 아니라 team-matches.validation.ts가 소유).
// 레거시 폴백 전용: 백필 CLI 실행 전, 구조화 컬럼이 비어 있는 미마이그레이션 row의 rulesText를
// create-client의 예전 [grade, format, style, uniform].filter(Boolean).join(' · ') 관례대로
// 되짚는다.
//
// 그 예전 저장 로직은 filter(Boolean)으로 빈 필드를 건너뛰고 이어붙였다 — 네 필드 중 어느 것이든
// 비워두면 join 결과에서 그냥 빠질 뿐 빈 자리로 남지 않아서, 빈 필드 뒤의 모든 값이 한 칸씩
// 당겨진다. 그래서 세그먼트 개수만으로는 위치를 신뢰할 수 없다 — 예를 들어 'B · 친선 · 파랑'은
// [grade,format,uniform](style을 비움)일 수도, [grade,style,uniform](format을 비움)일 수도 있어
// 구분할 방법이 없다. 원래 4필드가 모두 채워져 있었다는 게 확실한 경우(세그먼트 4개)에만
// [grade, format, style, uniform] 위치 매핑을 신뢰하고, 그 외에는 값을 잃지도 틀린 칸에
// 잘못 배정하지도 않도록 전부 style 배열에 그대로 담는다
// (team-match-conditions-backfill.ts의 동일한 판단 근거 참고 — 서버 백필도 같은 규칙을 쓴다).
function parseLegacyConditions(rulesText?: string | null) {
  const rules = (rulesText ?? '').split(' · ').map((part) => part.trim()).filter(Boolean);
  const fallback = buildDefaultDraft();

  if (rules.length === 4) {
    return {
      grade: rules[0] || fallback.grade,
      format: rules[1] || fallback.format,
      style: rules[2] ? [rules[2]] : fallback.style,
      uniform: rules[3] || fallback.uniform,
    };
  }

  return {
    grade: fallback.grade,
    format: fallback.format,
    style: rules.length ? rules : fallback.style,
    uniform: fallback.uniform,
  };
}

function previousHref(step: TeamMatchCreateStep) {
  if (step === 'team') return '/team-matches';
  if (step === 'sport') return '/team-matches/new/team';
  if (step === 'info') return '/team-matches/new/sport';
  if (step === 'condition') return '/team-matches/new/info';
  if (step === 'rules') return '/team-matches/new/condition';
  if (step === 'place-time') return '/team-matches/new/rules';
  return '/team-matches/new/place-time';
}

function nextHref(step: TeamMatchCreateStep) {
  if (step === 'team') return '/team-matches/new/sport';
  if (step === 'sport') return '/team-matches/new/info';
  if (step === 'info') return '/team-matches/new/condition';
  if (step === 'condition') return '/team-matches/new/rules';
  if (step === 'rules') return '/team-matches/new/place-time';
  return '/team-matches/new/confirm';
}

function normalizeMyTeams(data: ReturnType<typeof useV1MyTeams>['data']): V1MyTeam[] | undefined {
  if (!data) return undefined;
  return 'items' in data ? data.items : data;
}

function ruleLockedMessage(reason: V1TeamMatchEdit['rulesLockedReason']): string {
  if (reason === 'COMPETITION_CONFIG_REQUIRED') return '이 경기의 저장된 규칙을 찾을 수 없어 경기 시간을 바꿀 수 없어요.';
  if (reason === 'COMPETITION_PERIODS_UNAVAILABLE') return '현재 경기 규칙은 이 화면에서 편집할 수 없어요. 저장된 규칙을 유지해요.';
  return '경기가 진행됐거나 보호된 기록이 있어 경기 규칙을 바꿀 수 없어요.';
}
